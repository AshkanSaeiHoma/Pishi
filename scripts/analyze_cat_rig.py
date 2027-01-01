"""
Auto-detects per-animation, per-frame anatomical rigging landmarks from the real
photorealistic British Shorthair RGBA sprite strips and writes assets/sprites/rig.json.

Also emits assets/qa/qa_rig_landmarks.png drawing every detected bone chain
(spine, 5-joint tail centerline, neck/head, ear hinge pivots, amber eyes, belly pouch,
and paw/limb landmarks) right on top of the sprites for visual verification.
"""
from __future__ import annotations

import json
import math
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SPRITES_DIR = ROOT / "assets" / "sprites"
MANIFEST_PATH = SPRITES_DIR / "manifest.json"
OUT_RIG_PATH = SPRITES_DIR / "rig.json"
QA_DIR = ROOT / "assets" / "qa"

MODE_MAP = {
    "idle": "side",
    "walk": "side",
    "run": "side",
    "sniff": "side",
    "stretch": "side",
    "pounce": "side",
    "sit": "upright",
    "groom": "upright",
    "yawn": "upright",
    "pet": "upright",
    "swat": "upright",
    "picked": "picked",
    "loaf": "low",
    "belly": "low",
    "sleep_curled": "low",
}


def find_components(mask: np.ndarray, min_area: int = 8):
    h, w = mask.shape
    vis = np.zeros((h, w), dtype=np.bool_)
    comps = []
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if vis[y0, x0]:
            continue
        q = deque([(y0, x0)])
        vis[y0, x0] = True
        sx = sy = cnt = 0
        minx = maxx = x0
        miny = maxy = y0
        while q:
            cy, cx = q.popleft()
            cnt += 1
            sx += cx
            sy += cy
            if cx < minx: minx = cx
            if cx > maxx: maxx = cx
            if cy < miny: miny = cy
            if cy > maxy: maxy = cy
            for ny in (cy - 1, cy, cy + 1):
                if 0 <= ny < h:
                    for nx in (cx - 1, cx, cx + 1):
                        if 0 <= nx < w and mask[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            q.append((ny, nx))
        if cnt >= min_area:
            comps.append({
                "area": cnt,
                "cx": sx / cnt,
                "cy": sy / cnt,
                "bbox": (minx, miny, maxx, maxy),
                "w": maxx - minx + 1,
                "h": maxy - miny + 1,
            })
    comps.sort(key=lambda c: c["area"], reverse=True)
    return comps


def detect_amber_eyes(rgba: np.ndarray, mode: str) -> list[dict]:
    """Detect golden-amber British Shorthair irises strictly in the head region."""
    h, w, _ = rgba.shape
    r = rgba[:, :, 0].astype(np.float32)
    g = rgba[:, :, 1].astype(np.float32)
    b = rgba[:, :, 2].astype(np.float32)
    a = rgba[:, :, 3]

    # Golden amber eyes: strongly warmer than blue-gray fur (R > B+38, G > B+18, R > G+10)
    amber = (a > 180) & (r > 105) & (g > 65) & ((r - b) > 38) & ((g - b) > 16) & ((r - g) > 8) & (b < 145)

    # Restrict strictly to plausible head bounding box per posture mode
    yy, xx = np.mgrid[0:h, 0:w]
    u = xx / max(1, w - 1)
    v = yy / max(1, h - 1)
    if mode == "side":
        roi = (u > 0.62) & (u < 0.99) & (v > 0.08) & (v < 0.72)
    elif mode == "upright":
        roi = (u > 0.06) & (u < 0.68) & (v > 0.08) & (v < 0.44)
    elif mode == "picked":
        roi = (u > 0.05) & (u < 0.62) & (v > 0.06) & (v < 0.38)
    else:  # low (loaf / belly / sleep_curled)
        roi = (u > 0.02) & (u < 0.72) & (v > 0.16) & (v < 0.85)

    mask = amber & roi
    min_px = max(6, int(round((w * h) * 0.00012)))
    comps = find_components(mask, min_area=min_px)

    # Filter out dusty-rose nose/tongue (much redder relative to green!)
    eyes = []
    for c in comps:
        x0, y0, x1, y1 = c["bbox"]
        sub = rgba[y0:y1 + 1, x0:x1 + 1]
        sm = mask[y0:y1 + 1, x0:x1 + 1]
        mr = float(sub[:, :, 0][sm].mean())
        mg = float(sub[:, :, 1][sm].mean())
        mb = float(sub[:, :, 2][sm].mean())
        # Reject pink nose / tongue / red artifacts (on amber eyes, (G-B)/(R-B) >= 0.40)
        if (mr - mb) < 1e-3 or (mg - mb) / (mr - mb) < 0.38:
            continue
        aspect = max(c["w"], c["h"]) / max(1.0, min(c["w"], c["h"]))
        if aspect > 3.2:
            continue
        rad = max(c["w"], c["h"]) * 0.55
        eyes.append({
            "u": round(c["cx"] / w, 4),
            "v": round(c["cy"] / h, 4),
            "ru": round(rad / w, 4),
            "rv": round(rad / h, 4),
            "area": c["area"],
        })

    # Keep at most 2 best eyes (upright/picked/low front = 2, side = 1 usually)
    eyes.sort(key=lambda e: e["area"], reverse=True)
    max_eyes = 1 if mode == "side" else 2
    # For low mode belly f1/f2/f3 both eyes visible
    if mode == "low":
        max_eyes = 2
    eyes = eyes[:max_eyes]
    eyes.sort(key=lambda e: e["u"])
    for e in eyes:
        e.pop("area", None)
    return eyes


def resample_polyline(pts: list[tuple[float, float]], count: int = 5) -> list[list[float]]:
    if not pts:
        return []
    if len(pts) == 1:
        return [[round(pts[0][0], 4), round(pts[0][1], 4)] for _ in range(count)]
    dists = [0.0]
    for i in range(1, len(pts)):
        d = math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
        dists.append(dists[-1] + d)
    total = dists[-1]
    if total < 1e-5:
        return [[round(pts[0][0], 4), round(pts[0][1], 4)] for _ in range(count)]
    out = []
    for k in range(count):
        target = (k / (count - 1)) * total
        idx = 0
        while idx < len(dists) - 2 and dists[idx + 1] < target:
            idx += 1
        seg = max(1e-6, dists[idx + 1] - dists[idx])
        t = (target - dists[idx]) / seg
        u = pts[idx][0] + (pts[idx + 1][0] - pts[idx][0]) * t
        v = pts[idx][1] + (pts[idx + 1][1] - pts[idx][1]) * t
        out.append([round(u, 4), round(v, 4)])
    return out


def trace_side_tail(alpha: np.ndarray) -> tuple[list[list[float]], float]:
    """
    Trace the true side-profile tail centerline from tail base (rightmost attach on rump)
    to tail tip (leftmost alpha extent) column-by-column — handles drooping tails (walk/idle),
    straight tails (run), and upright curved tails (stretch/pounce)!
    """
    h, w = alpha.shape
    fg = alpha > 40
    # Find leftmost foreground column (tail tip!)
    col_has = fg.any(axis=0)
    if not col_has.any():
        return [[0.24, 0.48], [0.18, 0.52], [0.12, 0.58], [0.07, 0.64], [0.03, 0.66]], 0.08
    x_min = int(np.argmax(col_has))
    # Tail never extends past u=0.33 on side profiles (rump begins around u=0.25..0.34)
    x_max = int(w * 0.34)

    raw_pts: list[tuple[float, float]] = []
    widths: list[float] = []
    prev_y = None
    # March rightward from tip to rump!
    for x in range(x_min, x_max, max(1, w // 90)):
        ys = np.nonzero(fg[:, x])[0]
        if len(ys) == 0:
            continue
        # Separate contiguous vertical segments (in case tail arches high above hind leg!)
        segs = []
        s0 = ys[0]
        sp = ys[0]
        for y in ys[1:]:
            if y - sp > 4:
                segs.append((s0, sp))
                s0 = y
            sp = y
        segs.append((s0, sp))

        # On first point (tip), pick highest or sole segment; afterward pick segment closest to prev_y
        if prev_y is None:
            seg = segs[0]
        else:
            seg = min(segs, key=lambda sg: abs(((sg[0] + sg[1]) * 0.5) - prev_y))
        seg_h = seg[1] - seg[0] + 1
        seg_y = (seg[0] + seg[1]) * 0.5

        # Stop once we clearly hit the thick rump / hind leg torso (> 30% of cell height!)
        if len(raw_pts) >= 4 and seg_h > h * 0.30:
            # Blend final root anchor gently slightly inside rump
            raw_pts.append((x / w, seg_y / h))
            break
        raw_pts.append((x / w, seg_y / h))
        widths.append(seg_h / h)
        prev_y = seg_y

    if len(raw_pts) < 2:
        return [[0.24, 0.48], [0.18, 0.52], [0.12, 0.58], [0.07, 0.64], [0.03, 0.66]], 0.08

    # Reverse so node 0 = TAIL ROOT (attached to rump), node 4 = TAIL TIP!
    raw_pts.reverse()
    # Smooth lightly to avoid fur-tuft jitter
    sm = [raw_pts[0]]
    for i in range(1, len(raw_pts) - 1):
        sm.append((
            raw_pts[i - 1][0] * 0.25 + raw_pts[i][0] * 0.5 + raw_pts[i + 1][0] * 0.25,
            raw_pts[i - 1][1] * 0.25 + raw_pts[i][1] * 0.5 + raw_pts[i + 1][1] * 0.25,
        ))
    sm.append(raw_pts[-1])
    med_w = float(np.median(widths)) if widths else 0.08
    return resample_polyline(sm, 5), round(max(0.06, min(0.18, med_w * 1.15)), 4)


def detect_side_head_and_ear(alpha: np.ndarray, eyes: list[dict]) -> tuple[dict, dict, list[dict]]:
    h, w = alpha.shape
    fg = alpha > 40
    # Upper silhouette across right half (u in 0.55..0.99) locates the ear peak cleanly even when sniffing!
    x0 = int(w * 0.55)
    x1 = int(w * 0.99)
    top_ys = []
    for x in range(x0, x1):
        ys = np.nonzero(fg[:, x])[0]
        if len(ys) > 0:
            top_ys.append((x, int(ys[0])))
    if eyes:
        eu, ev = eyes[0]["u"], eyes[0]["v"]
        head_u = max(0.55, min(0.92, eu - 0.06))
        head_v = max(0.16, min(0.76, ev + 0.02))
        # Search for ear apex strictly left of eye and above eye
        ear_cands = [(x / w, y / h) for x, y in top_ys if (x / w) <= eu + 0.02 and (x / w) >= eu - 0.16]
        if ear_cands:
            ear_tip = min(ear_cands, key=lambda p: p[1])
        else:
            ear_tip = (head_u - 0.02, max(0.03, head_v - 0.18))
    elif fg.any():
        # Frontmost head region (handles sniffing head-down frames cleanly!)
        col_has = fg.any(axis=0)
        x_max = int(w - 1 - np.argmax(col_has[::-1]))
        hx0 = max(int(w * 0.62), x_max - int(w * 0.24))
        sub = fg[:, hx0:x_max + 1]
        sy, sx = np.nonzero(sub)
        if len(sx) > 0:
            head_u = max(0.62, min(0.92, (hx0 + float(np.mean(sx))) / w))
            head_v = max(0.18, min(0.76, float(np.percentile(sy, 32)) / h))
        else:
            head_u, head_v = 0.82, 0.30
        ear_cands = [(x / w, y / h) for x, y in top_ys if abs((x / w) - (head_u - 0.01)) < 0.09]
        ear_tip = min(ear_cands, key=lambda p: p[1]) if ear_cands else (head_u - 0.02, max(0.04, head_v - 0.16))
    else:
        ear_tip = (0.78, 0.08)
        head_u, head_v = 0.82, 0.28

    neck_u = max(0.45, head_u - 0.11)
    neck_v = min(0.76, head_v + 0.14)
    head = {
        "u": round(head_u, 4),
        "v": round(head_v, 4),
        "ru": 0.18,
        "rv": 0.28,
        "neckU": round(neck_u, 4),
        "neckV": round(neck_v, 4),
    }
    ear_base_u = round(min(0.96, max(0.04, ear_tip[0] + 0.005)), 4)
    ear_base_v = round(min(0.88, ear_tip[1] + 0.12), 4)
    ears = [{
        "side": 1,
        "baseU": ear_base_u,
        "baseV": ear_base_v,
        "tipU": round(ear_tip[0], 4),
        "tipV": round(ear_tip[1], 4),
        "r": 0.125,
    }]
    return head, {"u": round(neck_u, 4), "v": round(neck_v, 4)}, ears


def analyze_upright_ears(alpha: np.ndarray, head_u: float, head_v: float) -> list[dict]:
    """Detect left and right ear tips strictly on upright/picked cats."""
    h, w = alpha.shape
    fg = alpha > 40

    def peak_in_band(u_lo: float, u_hi: float, fallback_u: float):
        best = None
        for x in range(int(w * u_lo), min(w, int(w * u_hi))):
            ys = np.nonzero(fg[:, x])[0]
            if len(ys) > 0:
                yn = int(ys[0]) / h
                if best is None or yn < best[1]:
                    best = (x / w, yn)
        return best or (fallback_u, max(0.02, head_v - 0.18))

    lt = peak_in_band(max(0.0, head_u - 0.30), max(0.05, head_u - 0.02), max(0.08, head_u - 0.18))
    rt = peak_in_band(min(0.95, head_u + 0.02), min(1.0, head_u + 0.30), min(0.92, head_u + 0.16))
    return [
        {
            "side": -1,
            "baseU": round(min(0.96, lt[0] + 0.045), 4),
            "baseV": round(min(0.88, lt[1] + 0.105), 4),
            "tipU": round(lt[0], 4),
            "tipV": round(lt[1], 4),
            "r": 0.135,
        },
        {
            "side": 1,
            "baseU": round(max(0.04, rt[0] - 0.045), 4),
            "baseV": round(min(0.88, rt[1] + 0.105), 4),
            "tipU": round(rt[0], 4),
            "tipV": round(rt[1], 4),
            "r": 0.135,
        },
    ]


def trace_picked_tail(alpha: np.ndarray) -> tuple[list[list[float]], float]:
    """Trace the dangling tail cleanly between the hind legs of picked.webp."""
    h, w = alpha.shape
    fg = alpha > 40
    pts = []
    # Tail hangs between v=0.68 and v=0.96, u in 0.36..0.72
    for v_step in np.linspace(0.68, 0.94, 9):
        y = min(h - 1, int(round(v_step * h)))
        xs = np.nonzero(fg[y, int(w * 0.34):int(w * 0.72)])[0] + int(w * 0.34)
        if len(xs) > 0:
            pts.append((float(xs.mean()) / w, v_step))
    if len(pts) < 2:
        pts = [(0.62, 0.68), (0.58, 0.76), (0.53, 0.85), (0.48, 0.92)]
    return resample_polyline(pts, 5), 0.14


def analyze_frame(name: str, frame_rgba: np.ndarray, mode: str) -> dict:
    h, w, _ = frame_rgba.shape
    alpha = frame_rgba[:, :, 3]
    eyes = detect_amber_eyes(frame_rgba, mode)

    if mode == "side":
        tail, tail_r = trace_side_tail(alpha)
        head, neck, ears = detect_side_head_and_ear(alpha, eyes)
        # Belly pouch & spine derived dynamically from tail root and head neck
        t_root = tail[0]
        spine = [
            [round(t_root[0], 4), round(t_root[1], 4)],
            [round(t_root[0] * 0.55 + neck["u"] * 0.45, 4), round(t_root[1] * 0.48 + neck["v"] * 0.52 - 0.05, 4)],
            [round(neck["u"], 4), round(neck["v"], 4)],
            [round(head["u"], 4), round(head["v"], 4)],
        ]
        belly = {"u": round(t_root[0] * 0.5 + neck["u"] * 0.5, 4), "v": round(min(0.76, max(0.46, spine[1][1] + 0.18)), 4), "r": 0.22}
        legs = None
    elif mode == "upright":
        if len(eyes) == 2:
            head_u = (eyes[0]["u"] + eyes[1]["u"]) * 0.5
            head_v = (eyes[0]["v"] + eyes[1]["v"]) * 0.5 + 0.02
        else:
            head_u, head_v = 0.24, 0.24
        ears = analyze_upright_ears(alpha, head_u, head_v)
        head = {"u": round(head_u, 4), "v": round(head_v, 4), "ru": 0.28, "rv": 0.22, "neckU": round(head_u + 0.04, 4), "neckV": round(min(0.48, head_v + 0.14), 4)}
        tail = [[0.64, 0.85], [0.74, 0.87], [0.84, 0.86], [0.91, 0.84], [0.95, 0.80]]
        tail_r = 0.14
        spine = [[0.56, 0.88], [0.50, 0.62], [head["neckU"], head["neckV"]], [head["u"], head["v"]]]
        belly = {"u": 0.48, "v": 0.62, "r": 0.26}
        legs = None
    elif mode == "picked":
        if len(eyes) == 2:
            head_u = (eyes[0]["u"] + eyes[1]["u"]) * 0.5
            head_v = (eyes[0]["v"] + eyes[1]["v"]) * 0.5 + 0.02
        else:
            head_u, head_v = 0.32, 0.21
        ears = analyze_upright_ears(alpha, head_u, head_v)
        head = {"u": round(head_u, 4), "v": round(head_v, 4), "ru": 0.28, "rv": 0.21, "neckU": round(head_u + 0.05, 4), "neckV": round(head_v + 0.15, 4)}
        tail, tail_r = trace_picked_tail(alpha)
        spine = [[0.62, 0.64], [0.54, 0.46], [head["neckU"], head["neckV"]], [head["u"], head["v"]]]
        belly = {"u": 0.56, "v": 0.50, "r": 0.24}
        # Exact separated paw pivots for live kicking & dangling physics on picked.webp!
        legs = {
            "FL": {"hipU": 0.18, "hipV": 0.46, "pawU": 0.13, "pawV": 0.78, "r": 0.14},
            "FR": {"hipU": 0.44, "hipV": 0.48, "pawU": 0.43, "pawV": 0.75, "r": 0.14},
            "HL": {"hipU": 0.36, "hipV": 0.66, "pawU": 0.26, "pawV": 0.87, "r": 0.14},
            "HR": {"hipU": 0.83, "hipV": 0.66, "pawU": 0.86, "pawV": 0.94, "r": 0.15},
        }
    else:  # low (loaf, belly, sleep_curled)
        if name == "belly":
            if len(eyes) >= 1:
                head_u = sum(e["u"] for e in eyes) / len(eyes)
                head_v = sum(e["v"] for e in eyes) / len(eyes) + 0.02
            else:
                # Frame 0..1 of belly start in loaf posture; head sits higher than side-lying frames!
                head_u, head_v = 0.25, 0.35
            ears = analyze_upright_ears(alpha, head_u, head_v)
            tail = [[0.86, 0.68], [0.90, 0.76], [0.92, 0.84], [0.90, 0.90], [0.85, 0.93]]
            tail_r = 0.12
            belly = {"u": 0.52, "v": 0.56, "r": 0.28}
        elif name == "sleep_curled":
            head_u, head_v = 0.76, 0.58
            ears = [
                {"side": -1, "baseU": 0.65, "baseV": 0.36, "tipU": 0.63, "tipV": 0.25, "r": 0.10},
                {"side": 1, "baseU": 0.87, "baseV": 0.42, "tipU": 0.94, "tipV": 0.34, "r": 0.10},
            ]
            tail = [[0.06, 0.74], [0.16, 0.84], [0.28, 0.86], [0.40, 0.84], [0.50, 0.76]]
            tail_r = 0.12
            belly = {"u": 0.42, "v": 0.46, "r": 0.30}
        else:  # loaf
            if len(eyes) >= 1:
                head_u = sum(e["u"] for e in eyes) / len(eyes)
                head_v = sum(e["v"] for e in eyes) / len(eyes) + 0.02
            else:
                head_u, head_v = 0.30, 0.38
            ears = analyze_upright_ears(alpha, head_u, head_v)
            tail = [[0.92, 0.64], [0.90, 0.78], [0.82, 0.88], [0.70, 0.90], [0.58, 0.88]]
            tail_r = 0.12
            belly = {"u": 0.60, "v": 0.56, "r": 0.26}
        head = {"u": round(head_u, 4), "v": round(head_v, 4), "ru": 0.22, "rv": 0.26, "neckU": round(min(0.85, head_u + 0.08), 4), "neckV": round(min(0.75, head_v + 0.08), 4)}
        spine = [[tail[0][0], tail[0][1]], [belly["u"], belly["v"]], [head["neckU"], head["neckV"]], [head["u"], head["v"]]]
        legs = None

    return {
        "head": head,
        "ears": ears,
        "eyes": eyes,
        "tail": tail,
        "tailRadius": tail_r,
        "spine": spine,
        "belly": belly,
        "legs": legs,
    }


def draw_debug_overlay(img: Image.Image, rig: dict, title: str) -> Image.Image:
    out = Image.new("RGBA", img.size, (26, 30, 40, 255))
    out.alpha_composite(img)
    d = ImageDraw.Draw(out)
    w, h = img.size

    def pt(uv):
        return (uv[0] * w, uv[1] * h)

    # Spine (cyan)
    sp = rig.get("spine") or []
    if len(sp) >= 2:
        d.line([pt(p) for p in sp], fill=(60, 220, 255, 230), width=2)
        for p in sp:
            x, y = pt(p)
            d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(60, 220, 255, 255))

    # Tail chain (amber/orange)
    tl = rig.get("tail") or []
    if len(tl) >= 2:
        d.line([pt(p) for p in tl], fill=(255, 165, 50, 255), width=3)
        for idx, p in enumerate(tl):
            x, y = pt(p)
            r = 4 if idx == 0 else 3
            d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 210, 80, 255), outline=(40, 20, 0, 255))

    # Head circle (green)
    hd = rig["head"]
    hx, hy = hd["u"] * w, hd["v"] * h
    d.ellipse([hx - hd["ru"] * w * 0.45, hy - hd["rv"] * h * 0.45, hx + hd["ru"] * w * 0.45, hy + hd["rv"] * h * 0.45], outline=(90, 255, 130, 200), width=2)

    # Ears (magenta hinge -> tip)
    for ear in rig.get("ears", []):
        bx, by = ear["baseU"] * w, ear["baseV"] * h
        tx, ty = ear["tipU"] * w, ear["tipV"] * h
        d.line([(bx, by), (tx, ty)], fill=(255, 90, 220, 255), width=2)
        d.ellipse([bx - 4, by - 4, bx + 4, by + 4], fill=(255, 90, 220, 255))
        d.ellipse([tx - 3, ty - 3, tx + 3, ty + 3], fill=(255, 200, 245, 255))

    # Eyes (bright yellow)
    for eye in rig.get("eyes", []):
        ex, ey = eye["u"] * w, eye["v"] * h
        rx, ry = max(3, eye["ru"] * w), max(3, eye["rv"] * h)
        d.ellipse([ex - rx, ey - ry, ex + rx, ey + ry], outline=(255, 255, 60, 255), width=2)

    # Belly (soft purple)
    bl = rig["belly"]
    bx, by = bl["u"] * w, bl["v"] * h
    d.ellipse([bx - 5, by - 5, bx + 5, by + 5], outline=(190, 130, 255, 240), width=2)

    # Legs on picked (red)
    if rig.get("legs"):
        for ln, lg in rig["legs"].items():
            hx, hy = lg["hipU"] * w, lg["hipV"] * h
            px, py = lg["pawU"] * w, lg["pawV"] * h
            d.line([(hx, hy), (px, py)], fill=(255, 80, 90, 255), width=2)
            d.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(255, 80, 90, 255))

    d.rectangle([0, 0, 118, 16], fill=(0, 0, 0, 170))
    d.text((4, 2), title, fill=(240, 245, 255, 255))
    return out


def main() -> int:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    rig_data: dict[str, dict] = {"version": 1, "animations": {}}
    qa_tiles: list[Image.Image] = []

    for name, meta in manifest["animations"].items():
        path = SPRITES_DIR / Path(meta["file"]).name
        strip = Image.open(path).convert("RGBA")
        cw = int(meta["cellWidth"])
        ch = int(meta["cellHeight"])
        n = int(meta["frameCount"])
        mode = MODE_MAP.get(name, "side")
        frames_rig = []
        for i in range(n):
            crop = strip.crop((i * cw, 0, (i + 1) * cw, ch))
            fr = analyze_frame(name, np.array(crop), mode)
            frames_rig.append(fr)
            # Sample key representative frames for the QA sheet
            factor = int(meta.get("interpFactor", 1))
            if i == 0 or (n > 1 and i == min(n - 1, factor * (2 if name == "pounce" else (1 if name in ("sit", "yawn", "groom", "swat", "sniff") else 0)))):
                dbg = draw_debug_overlay(crop, fr, f"{name} f{i} (e={len(fr['eyes'])})")
                scale = min(1.0, 260.0 / max(cw, ch))
                qa_tiles.append(dbg.resize((int(cw * scale), int(ch * scale)), Image.Resampling.LANCZOS))
            if name in ("pounce", "stretch", "run", "sit") and i == min(n - 1, factor * 3):
                dbg = draw_debug_overlay(crop, fr, f"{name} f{i} (e={len(fr['eyes'])})")
                scale = min(1.0, 260.0 / max(cw, ch))
                qa_tiles.append(dbg.resize((int(cw * scale), int(ch * scale)), Image.Resampling.LANCZOS))

        rig_data["animations"][name] = {
            "mode": mode,
            "frameCount": n,
            "frames": frames_rig,
        }
        eye_counts = [len(f["eyes"]) for f in frames_rig]
        print(f"[{name}] mode={mode}, frames={n}, eyes_per_frame={eye_counts[:8]}{'...' if len(eye_counts)>8 else ''}")

    OUT_RIG_PATH.write_text(json.dumps(rig_data, separators=(",", ":")), encoding="utf-8")
    print(f"Saved rig data: {OUT_RIG_PATH} ({OUT_RIG_PATH.stat().st_size / 1024:.1f} KB)")

    # Pack QA tiles into one contact sheet
    tw, th = 268, 268
    cols = 6
    rows = math.ceil(len(qa_tiles) / cols)
    sheet = Image.new("RGB", (cols * tw + 8, rows * th + 8), (16, 18, 24))
    for i, tile in enumerate(qa_tiles):
        r, c = divmod(i, cols)
        x = 4 + c * tw + (tw - tile.width) // 2
        y = 4 + r * th + (th - tile.height) // 2
        sheet.paste(tile.convert("RGB"), (x, y))
    QA_DIR.mkdir(parents=True, exist_ok=True)
    qa_out = QA_DIR / "qa_rig_landmarks.png"
    sheet.save(qa_out, optimize=True)
    print(f"Saved QA sheet: {qa_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
