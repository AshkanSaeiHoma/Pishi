"""
Processes raw chroma-keyed British Shorthair sprites into crisp, despill-cleaned,
baseline-aligned RGBA PNG sprite strips + manifest.json + visual QA contact sheets.
"""
import json
import os
import sys
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matte import chroma_key_rgba, split_grid_cells, frame_metrics

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "assets", "raw")
OUT = os.path.join(ROOT, "assets", "sprites")
QA = os.path.join(ROOT, "assets", "qa")

os.makedirs(OUT, exist_ok=True)
os.makedirs(QA, exist_ok=True)


def save_strip_and_meta(
    name: str,
    frames: list[Image.Image],
    logical_height: float,
    fps: float,
    loop: bool = True,
    y_offsets_frac: list[float] | None = None,
    shadow_width_frac: float = 0.72,
    anchor_bottom_alpha: int = 72,
    max_frame_height: int = 460,
    align_mode: str = "centroid",  # "centroid" | "box_center" | "hind_baseline"
    scale_to_median_height: bool = True,
    ref_height_idx: int | None = None,
    pad: int = 10,
):
    """
    Align all frames in a sequence onto a single uniform cell canvas with baseline-locked paws
    and save as a horizontal PNG sprite strip. Returns manifest metadata dict.
    """
    metrics = []
    heights = []
    for f in frames:
        bbox, cx = frame_metrics(f, alpha_thresh=anchor_bottom_alpha)
        x0, y0, x1, y1 = bbox
        fh = max(1, y1 - y0)
        fw = max(1, x1 - x0)
        heights.append(fh)
        metrics.append((bbox, cx, fw, fh))

    med_h = float(heights[ref_height_idx]) if (ref_height_idx is not None and 0 <= ref_height_idx < len(heights)) else float(np.median(heights))
    # Cap height gently so huge 1024px stills aren't unnecessarily bloated in VRAM,
    # while keeping >1.5x supersampling for 1080p/1440p/HiDPI desktops.
    work_scale = min(1.0, max_frame_height / med_h) if med_h > max_frame_height else 1.0

    # Align frames tightly inside uniform cell size
    processed_crops = []
    left_extents = []
    right_extents = []
    top_extents = []
    bottom_extents = []

    for idx, (f, ((x0, y0, x1, y1), cx, fw, fh)) in enumerate(zip(frames, metrics)):
        crop = f.crop((x0, y0, x1, y1))
        # Subtle per-frame scale correction ONLY if requested (never distort crouch/leap height!)
        sc = work_scale
        if scale_to_median_height and abs(fh - med_h) / med_h > 0.015:
            # Clamp to modest correction so pose height variation stays natural
            ratio = np.clip(med_h / fh, 0.94, 1.06)
            sc *= float(ratio)
        nw = max(1, int(round(crop.width * sc)))
        nh = max(1, int(round(crop.height * sc)))
        if nw != crop.width or nh != crop.height:
            crop = crop.resize((nw, nh), Image.Resampling.LANCZOS)

        if align_mode == "centroid":
            anchor_x_in_crop = (cx - x0) * sc
        elif align_mode == "bottom_centroid":
            # Lock X anchor to the planted lower body/paws so raised paws or head tilts
            # never slide the sitting paws sideways across the taskbar!
            ca = np.array(crop)[:, :, 3]
            by0 = int(ca.shape[0] * 0.62)
            bys, bxs = np.nonzero(ca[by0:, :] > anchor_bottom_alpha)
            anchor_x_in_crop = float(bxs.mean()) if len(bxs) > 10 else nw * 0.5
        else:
            anchor_x_in_crop = nw * 0.5

        y_lift = 0.0
        if y_offsets_frac and idx < len(y_offsets_frac):
            y_lift = y_offsets_frac[idx] * (med_h * work_scale)

        left_extents.append(anchor_x_in_crop)
        right_extents.append(nw - anchor_x_in_crop)
        top_extents.append(nh + y_lift)
        bottom_extents.append(max(0.0, -y_lift))
        processed_crops.append((crop, anchor_x_in_crop, y_lift))

    anchor_x = int(np.ceil(max(left_extents))) + pad
    right_span = int(np.ceil(max(right_extents))) + pad
    cell_w = anchor_x + right_span
    anchor_y = int(np.ceil(max(top_extents))) + pad
    cell_h = anchor_y + int(np.ceil(max(bottom_extents))) + pad

    strip = Image.new("RGBA", (cell_w * len(processed_crops), cell_h), (0, 0, 0, 0))
    for idx, (crop, ax_in, y_lift) in enumerate(processed_crops):
        dx = idx * cell_w + int(round(anchor_x - ax_in))
        dy = int(round(anchor_y - crop.height - y_lift))
        strip.alpha_composite(crop, (dx, dy))

    out_path = os.path.join(OUT, f"{name}.webp")
    strip.save(out_path, "WEBP", lossless=True, method=6)

    # Logical scale derived from median cat pixel height so all states match real-world cat size!
    px_per_logical_h = med_h * work_scale
    logical_scale = logical_height / px_per_logical_h

    meta = {
        "file": f"../assets/sprites/{name}.webp",
        "frameCount": len(processed_crops),
        "cellWidth": cell_w,
        "cellHeight": cell_h,
        "anchorX": anchor_x,
        "anchorY": anchor_y,
        "logicalWidth": round(cell_w * logical_scale, 2),
        "logicalHeight": round(cell_h * logical_scale, 2),
        "logicalAnchorX": round(anchor_x * logical_scale, 2),
        "logicalAnchorY": round(anchor_y * logical_scale, 2),
        "catBodyHeight": round(logical_height, 2),
        "fps": fps,
        "loop": loop,
        "shadowWidth": round((cell_w - 2 * pad) * logical_scale * shadow_width_frac, 2),
        "rawMedianHeight": round(med_h, 1),
        "workScale": round(work_scale, 3),
    }
    print(f"  [OK] {name}: {len(processed_crops)} frames, cell={cell_w}x{cell_h}, bodyH={logical_height:.0f} logical")
    return meta, strip, cell_w, cell_h, anchor_x, anchor_y


def save_qa_sheet(name: str, strip: Image.Image, cell_w: int, cell_h: int, count: int, anchor_y: int):
    """Save visual inspection sheet showing frames on dark, light, and checkerboard backgrounds."""
    scale = min(1.0, 260.0 / max(cell_w, cell_h))
    tw = max(1, int(round(cell_w * scale)))
    th = max(1, int(round(cell_h * scale)))
    cols = min(4, count)
    rows_per_bg = int(np.ceil(count / cols))
    bgs = [("dark", (28, 32, 42)), ("light", (245, 246, 248))]

    canvas = Image.new("RGB", (cols * tw, rows_per_bg * th * len(bgs)), (40, 40, 40))
    draw = ImageDraw.Draw(canvas)

    for bi, (label, color) in enumerate(bgs):
        y_base = bi * rows_per_bg * th
        draw.rectangle([0, y_base, canvas.width, y_base + rows_per_bg * th], fill=color)
        for i in range(count):
            frame = strip.crop((i * cell_w, 0, (i + 1) * cell_w, cell_h)).resize((tw, th), Image.Resampling.LANCZOS)
            r = i // cols
            c = i % cols
            px = c * tw
            py = y_base + r * th
            canvas.paste(frame, (px, py), frame)
            # Draw subtle red baseline mark at anchor_y to confirm paws align!
            ay = py + int(round(anchor_y * scale))
            draw.line([(px + 6, ay), (px + tw - 6, ay)], fill=(255, 80, 80), width=1)
            draw.text((px + 4, py + 3), f"{i}", fill=(255, 220, 60) if label == "dark" else (20, 20, 20))

    canvas.save(os.path.join(QA, f"qa_{name}.png"))


def _find_two_eye_blobs(mask: np.ndarray):
    """Find the two largest connected amber eye blobs (avoids stray ear/nose highlights)."""
    from collections import deque
    h, w = mask.shape
    vis = np.zeros((h, w), dtype=np.bool_)
    blobs = []
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if vis[y0, x0]:
            continue
        q = deque([(y0, x0)])
        vis[y0, x0] = True
        pxs, pys = [], []
        while q:
            cy, cx = q.popleft()
            pxs.append(cx)
            pys.append(cy)
            for ny in (cy - 1, cy, cy + 1):
                if 0 <= ny < h:
                    for nx in (cx - 1, cx, cx + 1):
                        if 0 <= nx < w and mask[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            q.append((ny, nx))
        area = len(pxs)
        if area >= 60:
            blobs.append((area, np.array(pxs), np.array(pys)))
    blobs.sort(key=lambda b: b[0], reverse=True)
    if len(blobs) < 2:
        return None
    two = sorted(blobs[:2], key=lambda b: b[1].mean())
    result = []
    for _, pxs, pys in two:
        result.append((
            float(pxs.mean()), float(pys.mean()),
            float(pxs.max() - pxs.min()) + 1.0,
            float(pys.max() - pys.min()) + 1.0,
        ))
    return result


def make_sleeping_loaf(loaf_rgba: Image.Image, closed_rgba: Image.Image, sit_open_rgba: Image.Image | None = None) -> Image.Image:
    """
    Create a photorealistic sleeping loaf pose by cleanly grafting the closed peaceful eyelids
    from sit_eyes_closed onto cat_loaf (generous crop, exact blob detection, seamless feather + color match).
    """
    loaf = np.array(loaf_rgba).astype(np.float32)
    closed = np.array(closed_rgba).astype(np.float32)

    lh, lw, _ = loaf.shape
    head = loaf[: int(lh * 0.54), : int(lw * 0.56)]
    a_h = head[:, :, 3] > 200
    amber = (head[:, :, 0] - head[:, :, 2] > 38) & (head[:, :, 0] > 95) & (head[:, :, 1] > 60) & a_h

    loaf_eyes = _find_two_eye_blobs(amber)
    if not loaf_eyes:
        print("  [WARN] Could not auto-detect two golden eye blobs in loaf")
        return loaf_rgba.copy()
    (l_cx, l_cy, l_w, l_h), (r_cx, r_cy, r_w, r_h) = loaf_eyes
    loaf_eye_dist = np.hypot(r_cx - l_cx, r_cy - l_cy)
    print(f"  [INFO] Loaf eyes: L=({l_cx:.1f},{l_cy:.1f}) {l_w:.0f}x{l_h:.0f}, R=({r_cx:.1f},{r_cy:.1f}) {r_w:.0f}x{r_h:.0f}, dist={loaf_eye_dist:.1f}")

    if sit_open_rgba is None:
        sit_open_rgba = chroma_key_rgba(Image.open(os.path.join(RAW, "cat_master_sit.jpg")), clean_specks=35)
    sit_open = np.array(sit_open_rgba).astype(np.float32)
    sh, sw, _ = sit_open.shape
    s_head = sit_open[: int(sh * 0.48), : int(sw * 0.65)]
    sa_h = s_head[:, :, 3] > 200
    s_amber = (s_head[:, :, 0] - s_head[:, :, 2] > 42) & (s_head[:, :, 0] > 95) & (s_head[:, :, 1] > 60) & sa_h
    sit_eyes = _find_two_eye_blobs(s_amber)
    if not sit_eyes:
        print("  [WARN] Could not detect sit eye blobs")
        return loaf_rgba.copy()
    (sl_cx, sl_cy, sl_w, sl_h), (sr_cx, sr_cy, sr_w, sr_h) = sit_eyes
    sit_eye_dist = np.hypot(sr_cx - sl_cx, sr_cy - sl_cy)
    print(f"  [INFO] Sit eyes:  L=({sl_cx:.1f},{sl_cy:.1f}), R=({sr_cx:.1f},{sr_cy:.1f}), dist={sit_eye_dist:.1f}")

    # Scale each eye individually slightly to match eye width/distance naturally
    scale = loaf_eye_dist / sit_eye_dist
    ang_loaf = np.degrees(np.arctan2(r_cy - l_cy, r_cx - l_cx))
    ang_sit = np.degrees(np.arctan2(sr_cy - sl_cy, sr_cx - sl_cx))
    rot_deg = ang_loaf - ang_sit

    out = loaf.copy()
    closed_rgb = closed[:, :, :3]
    for (lcx, lcy, lw_e, lh_e), (scx, scy) in [
        ((l_cx, l_cy, l_w, l_h), (sl_cx, sl_cy)),
        ((r_cx, r_cy, r_w, r_h), (sr_cx, sr_cy)),
    ]:
        # Generous crop margin well outside the feathered ellipse -> ZERO rectangular seams!
        rx = max(38.0, lw_e * 1.15)
        ry = max(25.0, lh_e * 1.25)
        sr_x = int(np.ceil((rx * 1.55) / scale))
        sr_y = int(np.ceil((ry * 1.65) / scale))
        sx0 = max(0, int(round(scx)) - sr_x)
        sy0 = max(0, int(round(scy)) - sr_y)
        sx1 = min(sw, int(round(scx)) + sr_x)
        sy1 = min(sh, int(round(scy)) + sr_y)

        # Slightly widen horizontal aspect of source patch to fit loaf's eye shape completely
        sx_scale = scale * 1.10
        sy_scale = scale * 1.00
        patch_pil = Image.fromarray(closed_rgb[sy0:sy1, sx0:sx1].astype(np.uint8), mode="RGB")
        pw = max(1, int(round((sx1 - sx0) * sx_scale)))
        ph = max(1, int(round((sy1 - sy0) * sy_scale)))
        patch_pil = patch_pil.resize((pw, ph), Image.Resampling.LANCZOS).rotate(-rot_deg, resample=Image.Resampling.BICUBIC, expand=False)
        patch = np.array(patch_pil).astype(np.float32)

        dx0 = int(round(lcx - pw / 2))
        dy0 = int(round(lcy - ph / 2))
        px0 = max(0, -dx0)
        py0 = max(0, -dy0)
        px1 = min(pw, lw - dx0)
        py1 = min(ph, lh - dy0)
        tx0, ty0 = dx0 + px0, dy0 + py0
        tx1, ty1 = dx0 + px1, dy0 + py1
        patch = patch[py0:py1, px0:px1]

        yy, xx = np.mgrid[ty0:ty1, tx0:tx1]
        # Elliptical distance (slightly smaller than crop so alpha hits 0 well inside patch bounds)
        dist = np.sqrt(((xx - lcx) / rx) ** 2 + ((yy - lcy) / ry) ** 2)
        mask = np.clip((1.0 - dist) / 0.42, 0.0, 1.0)
        mask = mask * mask * (3.0 - 2.0 * mask)

        # Color-match patch fur to surrounding loaf eyelid/brow ring
        ring = (dist > 0.65) & (dist < 1.05)
        if ring.sum() > 25:
            src_med = np.median(patch[ring], axis=0)
            dst_med = np.median(out[ty0:ty1, tx0:tx1, :3][ring], axis=0)
            shift = np.clip(dst_med - src_med, -30.0, 30.0)
            patch = np.clip(patch + shift, 0.0, 255.0)

        m3 = mask[:, :, None]
        blended = out[ty0:ty1, tx0:tx1, :3] * (1.0 - m3) + patch * m3
        # Neutralize any tiny residual amber iris corner peeking near the outer lid crease
        inner_eye = (dist < 0.82) & ((blended[:, :, 0] - blended[:, :, 2]) > 14.0)
        if inner_eye.any():
            luma_e = (0.299 * blended[:, :, 0] + 0.587 * blended[:, :, 1] + 0.114 * blended[:, :, 2])
            for c_idx, tint in enumerate((0.97, 0.98, 1.02)):
                blended[:, :, c_idx] = np.where(
                    inner_eye,
                    blended[:, :, c_idx] * 0.20 + np.clip(luma_e * 0.82 * tint, 0, 255) * 0.80,
                    blended[:, :, c_idx],
                )
        out[ty0:ty1, tx0:tx1, :3] = blended

    return Image.fromarray(np.clip(out, 0, 255).round().astype(np.uint8), mode="RGBA")


def create_tray_icon(sit_rgba: Image.Image):
    """Crop adorable centered headshot of our British Shorthair for Windows system tray."""
    bbox, _ = frame_metrics(sit_rgba, alpha_thresh=40)
    x0, y0, x1, y1 = bbox
    w = x1 - x0
    h = y1 - y0
    # Head region sits in top ~46% and slightly left-of-center on front-3/4 sit pose
    hx0 = max(0, x0 - int(w * 0.02))
    hx1 = min(sit_rgba.width, x0 + int(w * 0.64))
    hy0 = max(0, y0 - int(h * 0.02))
    hy1 = min(sit_rgba.height, y0 + int(h * 0.50))
    head = sit_rgba.crop((hx0, hy0, hx1, hy1))
    # Pad to square
    side = max(head.width, head.height)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.alpha_composite(head, ((side - head.width) // 2, (side - head.height) // 2))
    sq.resize((128, 128), Image.Resampling.LANCZOS).save(os.path.join(ROOT, "assets", "tray-icon.png"))
    print("  [OK] tray-icon.png created")


def main():
    print("Processing photorealistic British Shorthair sprite assets...")
    manifest = {
        "version": 1,
        "breed": "British Shorthair (Blue-Gray, Golden Eyes)",
        "baseUnitPx": 180,  # Displayed standing body height at scale=1.0 (logical DIP px)
        "animations": {},
    }

    # --- 1. STANDING IDLE (master profile, facing RIGHT) ---
    print("\n[1] idle (master profile)")
    idle_rgba = chroma_key_rgba(Image.open(os.path.join(RAW, "cat_master_profile.jpg")), clean_specks=35)
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "idle", [idle_rgba], logical_height=180.0, fps=1, loop=True,
        shadow_width_frac=0.72, max_frame_height=420,
    )
    manifest["animations"]["idle"] = meta
    save_qa_sheet("idle", strip, cw, ch, 1, ay)

    # --- 2. WALK CYCLE (4x2 sheet -> drop unused frame 4 => smooth 7 frames, facing RIGHT) ---
    print("\n[2] walk (7 frames, dropped unused frame 4)")
    walk_sheet = chroma_key_rgba(Image.open(os.path.join(RAW, "sheet_walk.jpg")), clean_specks=25)
    walk_raw_frames = split_grid_cells(walk_sheet, cols=4, rows=2)
    walk_frames = [walk_raw_frames[i] for i in (0, 1, 2, 3, 5, 6, 7)]
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "walk", walk_frames, logical_height=176.0, fps=7.8, loop=True,
        shadow_width_frac=0.70, max_frame_height=340, align_mode="centroid",
        scale_to_median_height=False, ref_height_idx=0,
    )
    manifest["animations"]["walk"] = meta
    save_qa_sheet("walk", strip, cw, ch, len(walk_frames), ay)

    # --- 3. RUN / BOUND CYCLE (3x2 = 6 frames, facing RIGHT) ---
    print("\n[3] run (3x2 = 6 frames)")
    run_sheet = chroma_key_rgba(Image.open(os.path.join(RAW, "sheet_run.jpg")), clean_specks=25)
    run_frames = split_grid_cells(run_sheet, cols=3, rows=2)
    # Frame 2 (top-right, index 2) is full mid-air extension leap -> lift slightly off floor!
    # Frame 4 (bottom-center, index 4) is tucked passing mid-stride -> tiny gentle lift!
    run_lifts = [0.0, 0.02, 0.22, 0.0, 0.06, 0.0]
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "run", run_frames, logical_height=168.0, fps=10.5, loop=True,
        y_offsets_frac=run_lifts, shadow_width_frac=0.66, max_frame_height=340,
        align_mode="centroid", scale_to_median_height=False,
    )
    manifest["animations"]["run"] = meta
    save_qa_sheet("run", strip, cw, ch, 6, ay)

    # --- 4. SIT + HALF + CLOSED + HEAD_TURN + ANGRY_GLARE (pixel-locked master sit edits!) ---
    print("\n[4] sit + sit_half + sit_closed + sit_look + sit_angry_glare")
    sit_open = chroma_key_rgba(Image.open(os.path.join(RAW, "cat_master_sit.jpg")), clean_specks=35)
    sit_half = chroma_key_rgba(Image.open(os.path.join(RAW, "sit_eyes_half.jpg")), clean_specks=35)
    sit_closed = chroma_key_rgba(Image.open(os.path.join(RAW, "sit_eyes_closed.jpg")), clean_specks=35)
    sit_look = chroma_key_rgba(Image.open(os.path.join(RAW, "sit_head_turn.jpg")), clean_specks=35)
    sit_frames = [sit_open, sit_half, sit_closed, sit_look]
    angry_path = os.path.join(RAW, "sit_angry_glare.jpg")
    if os.path.exists(angry_path):
        sit_frames.append(chroma_key_rgba(Image.open(angry_path), clean_specks=35))

    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "sit", sit_frames,
        logical_height=208.0, fps=1, loop=False,
        shadow_width_frac=0.80, max_frame_height=460,
        align_mode="box_center", scale_to_median_height=False,
    )
    manifest["animations"]["sit"] = meta
    save_qa_sheet("sit", strip, cw, ch, len(sit_frames), ay)

    # --- 5. GROOM / LICK PAW (2x2 = 4 frames) ---
    print("\n[5] groom (2x2 = 4 frames)")
    groom_sheet = chroma_key_rgba(Image.open(os.path.join(RAW, "sheet_groom.jpg")), clean_specks=25)
    groom_frames = split_grid_cells(groom_sheet, cols=2, rows=2)
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "groom", groom_frames, logical_height=208.0, fps=2.2, loop=True,
        shadow_width_frac=0.80, max_frame_height=420,
        align_mode="centroid", scale_to_median_height=True,
    )
    manifest["animations"]["groom"] = meta
    save_qa_sheet("groom", strip, cw, ch, 4, ay)

    # --- 6. YAWN (2x2 = 4 frames) ---
    print("\n[6] yawn (2x2 = 4 frames)")
    yawn_sheet = chroma_key_rgba(Image.open(os.path.join(RAW, "sheet_yawn.jpg")), clean_specks=25)
    yawn_frames = split_grid_cells(yawn_sheet, cols=2, rows=2)
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "yawn", yawn_frames, logical_height=208.0, fps=2.4, loop=False,
        shadow_width_frac=0.80, max_frame_height=420,
        align_mode="centroid", scale_to_median_height=True,
    )
    manifest["animations"]["yawn"] = meta
    save_qa_sheet("yawn", strip, cw, ch, 4, ay)

    # --- 7. LOAF / REST + SLEEPING LOAF (closed eyes composite!) ---
    print("\n[7] loaf & sleep (composite closed eyes)")
    loaf_rgba = chroma_key_rgba(Image.open(os.path.join(RAW, "cat_loaf.jpg")), clean_specks=35)
    sleep_rgba = make_sleeping_loaf(loaf_rgba, sit_closed, sit_open)
    # Save strip [0=loaf eyes sleepy half-open, 1=sleep eyes peacefully closed]
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "loaf", [loaf_rgba, sleep_rgba], logical_height=154.0, fps=1, loop=False,
        shadow_width_frac=0.90, max_frame_height=420,
        align_mode="box_center", scale_to_median_height=False,
    )
    manifest["animations"]["loaf"] = meta
    save_qa_sheet("loaf", strip, cw, ch, 2, ay)

    # Save full-size sleep QA zoom on head so we can verify eyelid composite pixel-by-pixel!
    sleep_bbox, _ = frame_metrics(sleep_rgba)
    head_zoom = sleep_rgba.crop((sleep_bbox[0], sleep_bbox[1], sleep_bbox[0] + int((sleep_bbox[2] - sleep_bbox[0]) * 0.56), sleep_bbox[1] + int((sleep_bbox[3] - sleep_bbox[1]) * 0.62)))
    hz_bg = Image.new("RGB", head_zoom.size, (32, 36, 46))
    hz_bg.paste(head_zoom, (0, 0), head_zoom)
    hz_bg.save(os.path.join(QA, "qa_sleep_head_zoom.png"))

    # --- 8. PICKED UP / DANGLING ---
    print("\n[8] picked (dangling mid-air)")
    picked_rgba = chroma_key_rgba(Image.open(os.path.join(RAW, "cat_picked_up.jpg")), clean_specks=35)
    meta, strip, cw, ch, ax, ay = save_strip_and_meta(
        "picked", [picked_rgba], logical_height=218.0, fps=1, loop=True,
        shadow_width_frac=0.0, max_frame_height=440,
    )
    manifest["animations"]["picked"] = meta
    save_qa_sheet("picked", strip, cw, ch, 1, ay)

    # --- Optional / bonus animations: stretch, sleep_curled, pet, swat ---
    stretch_path = os.path.join(RAW, "sheet_stretch.jpg")
    if os.path.exists(stretch_path):
        print("\n[9] stretch (3x2 = 6 frames)")
        st_sheet = chroma_key_rgba(Image.open(stretch_path), clean_specks=25)
        st_frames = split_grid_cells(st_sheet, cols=3, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "stretch", st_frames, logical_height=176.0, fps=1.55, loop=False,
            shadow_width_frac=0.76, max_frame_height=340,
            align_mode="centroid", scale_to_median_height=False, ref_height_idx=0,
        )
        manifest["animations"]["stretch"] = meta
        save_qa_sheet("stretch", strip, cw, ch, 6, ay)

    curled_path = os.path.join(RAW, "cat_sleep.jpg")
    if os.path.exists(curled_path):
        print("\n[10] sleep_curled (curled sleeping ball)")
        sl_rgba = chroma_key_rgba(Image.open(curled_path), clean_specks=35)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "sleep_curled", [sl_rgba], logical_height=144.0, fps=1, loop=True,
            shadow_width_frac=0.88, max_frame_height=420,
        )
        manifest["animations"]["sleep_curled"] = meta
        save_qa_sheet("sleep_curled", strip, cw, ch, 1, ay)

    pet_path = os.path.join(RAW, "sheet_pet.jpg")
    if os.path.exists(pet_path):
        print("\n[11] pet (2x2 = 4 blissful petting frames)")
        pet_sheet = chroma_key_rgba(Image.open(pet_path), clean_specks=25)
        pet_frames = split_grid_cells(pet_sheet, cols=2, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "pet", pet_frames, logical_height=208.0, fps=1.35, loop=True,
            shadow_width_frac=0.80, max_frame_height=420,
            align_mode="bottom_centroid", scale_to_median_height=False, ref_height_idx=3,
        )
        manifest["animations"]["pet"] = meta
        save_qa_sheet("pet", strip, cw, ch, 4, ay)

    swat_path = os.path.join(RAW, "sheet_swat.jpg")
    if os.path.exists(swat_path):
        print("\n[12] swat (2x2 = 4 angry glare/hiss/windup/swat frames)")
        swat_sheet = chroma_key_rgba(Image.open(swat_path), clean_specks=25)
        swat_frames = split_grid_cells(swat_sheet, cols=2, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "swat", swat_frames, logical_height=208.0, fps=3.0, loop=False,
            shadow_width_frac=0.80, max_frame_height=420,
            align_mode="bottom_centroid", scale_to_median_height=False, ref_height_idx=0,
        )
        manifest["animations"]["swat"] = meta
        save_qa_sheet("swat", strip, cw, ch, 4, ay)

    sniff_path = os.path.join(RAW, "sheet_sniff.jpg")
    if os.path.exists(sniff_path):
        print("\n[13] sniff (2x2 = 4 curious ground-sniff frames)")
        sn_sheet = chroma_key_rgba(Image.open(sniff_path), clean_specks=25)
        sn_frames = split_grid_cells(sn_sheet, cols=2, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "sniff", sn_frames, logical_height=178.0, fps=1.6, loop=False,
            shadow_width_frac=0.72, max_frame_height=380,
            align_mode="bottom_centroid", scale_to_median_height=False, ref_height_idx=0,
        )
        manifest["animations"]["sniff"] = meta
        save_qa_sheet("sniff", strip, cw, ch, 4, ay)

    pounce_path = os.path.join(RAW, "sheet_stalk_pounce.jpg")
    if os.path.exists(pounce_path):
        print("\n[14] pounce (3x2 = 6 stalk/butt-wiggle/pounce frames)")
        po_sheet = chroma_key_rgba(Image.open(pounce_path), clean_specks=25)
        po_frames = split_grid_cells(po_sheet, cols=3, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "pounce", po_frames, logical_height=180.0, fps=3.0, loop=False,
            y_offsets_frac=[0.0, 0.0, 0.05, 0.22, 0.0, 0.0],
            shadow_width_frac=0.74, max_frame_height=360,
            align_mode="centroid", scale_to_median_height=False, ref_height_idx=5,
        )
        manifest["animations"]["pounce"] = meta
        save_qa_sheet("pounce", strip, cw, ch, 6, ay)

    belly_path = os.path.join(RAW, "sheet_belly_roll.jpg")
    if os.path.exists(belly_path):
        print("\n[15] belly (2x2 = 4 flop/belly-up bunny-paws frames)")
        be_sheet = chroma_key_rgba(Image.open(belly_path), clean_specks=25)
        be_frames = split_grid_cells(be_sheet, cols=2, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "belly", be_frames, logical_height=154.0, fps=1.1, loop=False,
            shadow_width_frac=0.90, max_frame_height=420,
            align_mode="centroid", scale_to_median_height=False, ref_height_idx=0,
        )
        manifest["animations"]["belly"] = meta
        save_qa_sheet("belly", strip, cw, ch, 4, ay)

    # Optional future drop-ins when image quota resets
    sit_tr_path = os.path.join(RAW, "sheet_sit_transition.jpg")
    if os.path.exists(sit_tr_path):
        print("\n[BONUS] sit_transition (3x2 = 6 frames)")
        tr_sheet = chroma_key_rgba(Image.open(sit_tr_path), clean_specks=25)
        tr_frames = split_grid_cells(tr_sheet, cols=3, rows=2)
        meta, strip, cw, ch, ax, ay = save_strip_and_meta(
            "sit_transition", tr_frames, logical_height=186.0, fps=5.0, loop=False,
            shadow_width_frac=0.74, max_frame_height=380,
            align_mode="bottom_centroid", scale_to_median_height=False, ref_height_idx=0,
        )
        manifest["animations"]["sit_transition"] = meta
        save_qa_sheet("sit_transition", strip, cw, ch, 6, ay)

    # --- Tray Icon ---
    create_tray_icon(sit_open)

    # Save manifest
    manifest_path = os.path.join(OUT, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    print(f"\nSaved manifest -> {manifest_path}")


if __name__ == "__main__":
    main()
