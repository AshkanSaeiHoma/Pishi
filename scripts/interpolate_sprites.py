"""
Local GPU-accelerated optical-flow frame interpolation for photorealistic sprite strips
using portable rife-ncnn-vulkan (zero API cost, zero PyTorch/CUDA wheel issues).

Key quality features:
- Always reads from untouched source strips (--src-dir) so re-runs never double-interpolate.
- Edge-dilates RGB into transparent regions before RIFE so fur edges & white whiskers
  never pick up dark/halo fringes during optical warping.
- Pads frames cleanly to multiples of 32 (edge-replicate) for artifact-free RIFE inference.
- Interpolates RGB (edge-dilated) and grayscale Alpha independently (or via green-screen
  composite + scripts/matte.py chroma_key_rgba when --alpha-mode green).
- Wraps last frame -> first frame seamlessly for looping clips (walk, run, groom, pet).
- Enforces WebGL2-safe strip width (<= 8192 px) and preserves exact keyframe timestamps
  via baseFrameCount / baseFps / interpFactor / interpLoop metadata in manifest.json.
- Emits dark + light QA contact sheets marking original keyframes vs interpolated frames.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SPRITES_DIR = ROOT / "assets" / "sprites"
MANIFEST_PATH = SPRITES_DIR / "manifest.json"
QA_DIR = ROOT / "assets" / "qa"
DEFAULT_RIFE_DIR = Path(os.environ.get("LOCALAPPDATA", "")) / "rife-ncnn-vulkan"

MODEL_PRIORITY = [
    "rife-v4.26-large",
    "rife-v4.26",
    "rife-v4.25-heavy",
    "rife-v4.25",
    "rife-v4.25-lite",
    "rife-v4.24",
    "rife-v4.22",
    "rife-v4.22-lite",
    "rife-v4.20",
    "rife-v4.18",
    "rife-v4.17",
    "rife-v4.15",
    "rife-v4.14",
    "rife-v4.13",
    "rife-v4.10",
    "rife-v4.9",
    "rife-v4.6",
    "rife-v4",
]

# Recommended defaults keeping every strip strictly <= 8192 px wide
DEFAULT_PLAN: dict[str, tuple[int, bool]] = {
    "walk": (3, True),      # 7 -> 21f (6804 px)
    "run": (3, True),       # 6 -> 18f (7830 px)
    "pounce": (3, False),   # 6 -> 16f (7200 px)
    "stretch": (3, False),  # 6 -> 16f (7552 px)
    "groom": (4, True),     # 4 -> 16f (5936 px)
    "yawn": (4, False),     # 4 -> 13f (4394 px)
    "pet": (4, True),       # 4 -> 16f (6128 px)
    "swat": (3, False),     # 4 -> 10f (4430 px)
    "sniff": (4, False),    # 4 -> 13f (6877 px)
    "belly": (3, False),    # 4 -> 10f (4910 px)
}

MAX_STRIP_WIDTH = 8192


def find_rife_exe(rife_dir: Path) -> Path:
    if not rife_dir.exists():
        raise FileNotFoundError(f"RIFE directory not found: {rife_dir}")
    hits = sorted(rife_dir.rglob("rife-ncnn-vulkan.exe"))
    if not hits:
        raise FileNotFoundError(f"rife-ncnn-vulkan.exe not found inside {rife_dir}")
    return hits[0]


def find_best_model(rife_exe: Path, requested: str | None) -> Path:
    base = rife_exe.parent
    candidates = [p for p in base.iterdir() if p.is_dir() and p.name.startswith("rife")]
    if not candidates:
        candidates = [p for p in base.rglob("rife*") if p.is_dir() and any(p.glob("*.bin"))]
    if requested:
        for p in candidates:
            if p.name.lower() == requested.lower():
                return p
        req_path = Path(requested)
        if req_path.is_dir():
            return req_path
        raise FileNotFoundError(
            f"Requested model '{requested}' not found. Available: {[p.name for p in candidates]}"
        )
    by_name = {p.name.lower(): p for p in candidates}
    for pref in MODEL_PRIORITY:
        if pref.lower() in by_name and any(by_name[pref.lower()].glob("*.bin")):
            return by_name[pref.lower()]
    # Fallback: pick highest v4.x folder with .bin weights
    valid = [p for p in candidates if any(p.glob("*.bin"))]
    if not valid:
        raise FileNotFoundError(f"No RIFE model folders with .bin weights found under {base}")
    valid.sort(key=lambda p: p.name, reverse=True)
    return valid[0]


def dilate_rgb_edges(rgba: np.ndarray, alpha_thresh: int = 24, passes: int = 28) -> np.ndarray:
    """
    Propagate foreground RGB outward into transparent pixels via fast masked 4+4 neighbor
    averaging so optical flow never samples black/garbage pixels around fur and whiskers.
    """
    rgb = rgba[:, :, :3].astype(np.float32).copy()
    valid = rgba[:, :, 3] >= alpha_thresh
    if not valid.any():
        return rgb.astype(np.uint8)
    offsets = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]
    for _ in range(passes):
        missing = ~valid
        if not missing.any():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(valid.shape, dtype=np.float32)
        for dy, dx in offsets:
            sv = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            sr = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            # Prevent wrap-around across borders
            if dy > 0:
                sv[:dy, :] = False
            elif dy < 0:
                sv[dy:, :] = False
            if dx > 0:
                sv[:, :dx] = False
            elif dx < 0:
                sv[:, dx:] = False
            m = sv & missing
            acc[m] += sr[m]
            cnt[m] += 1.0
        fill = cnt > 0
        if not fill.any():
            break
        rgb[fill] = acc[fill] / cnt[fill, None]
        valid[fill] = True
    return np.clip(rgb, 0, 255).round().astype(np.uint8)


def pad_to_mult32(arr: np.ndarray) -> tuple[np.ndarray, int, int]:
    h, w = arr.shape[:2]
    ph = (32 - (h % 32)) % 32
    pw = (32 - (w % 32)) % 32
    if ph == 0 and pw == 0:
        return arr, h, w
    pad_spec = ((0, ph), (0, pw), (0, 0)) if arr.ndim == 3 else ((0, ph), (0, pw))
    return np.pad(arr, pad_spec, mode="edge"), h, w


def run_rife_pair(
    rife_exe: Path,
    model_dir: Path,
    img0: np.ndarray,
    img1: np.ndarray,
    timestep: float,
    tmp_dir: Path,
    tag: str,
) -> np.ndarray:
    p0, orig_h, orig_w = pad_to_mult32(img0)
    p1, _, _ = pad_to_mult32(img1)
    f0 = tmp_dir / f"{tag}_0.png"
    f1 = tmp_dir / f"{tag}_1.png"
    fo = tmp_dir / f"{tag}_o.png"
    Image.fromarray(p0, mode="RGB").save(f0)
    Image.fromarray(p1, mode="RGB").save(f1)
    cmd = [
        str(rife_exe),
        "-0", str(f0),
        "-1", str(f1),
        "-o", str(fo),
        "-s", f"{timestep:.6f}",
        "-m", str(model_dir),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, cwd=str(rife_exe.parent))
    if res.returncode != 0 or not fo.exists():
        raise RuntimeError(
            f"RIFE failed ({res.returncode}) on {tag} t={timestep:.3f}:\n"
            f"CMD: {' '.join(cmd)}\nSTDERR: {res.stderr}\nSTDOUT: {res.stdout}"
        )
    out = np.array(Image.open(fo).convert("RGB"))[:orig_h, :orig_w]
    return out


def clean_interpolated_rgba(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    out_a = alpha.copy()
    out_a[out_a < 10] = 0
    out_a[out_a > 242] = 255
    out_rgb = rgb.copy()
    out_rgb[out_a == 0] = 0
    return np.dstack([out_rgb, out_a]).astype(np.uint8)


def interpolate_pair_rgba(
    rife_exe: Path,
    model_dir: Path,
    a0: np.ndarray,
    a1: np.ndarray,
    timestep: float,
    tmp_dir: Path,
    tag: str,
    alpha_mode: str,
) -> np.ndarray:
    if alpha_mode == "green":
        sys.path.insert(0, str(ROOT / "scripts"))
        from matte import chroma_key_rgba

        def comp_green(arr: np.ndarray) -> np.ndarray:
            al = arr[:, :, 3:4].astype(np.float32) / 255.0
            bg = np.array([[[0.0, 255.0, 0.0]]], dtype=np.float32)
            out = arr[:, :, :3].astype(np.float32) * al + bg * (1.0 - al)
            return np.clip(out, 0, 255).round().astype(np.uint8)

        g0 = comp_green(a0)
        g1 = comp_green(a1)
        go = run_rife_pair(rife_exe, model_dir, g0, g1, timestep, tmp_dir, f"{tag}_g")
        keyed = chroma_key_rgba(Image.fromarray(go, mode="RGB"), clean_specks=20)
        return np.array(keyed)

    # Default 'separate': edge-dilated RGB + independent grayscale Alpha mask
    rgb0 = dilate_rgb_edges(a0)
    rgb1 = dilate_rgb_edges(a1)
    al0 = np.repeat(a0[:, :, 3:4], 3, axis=2)
    al1 = np.repeat(a1[:, :, 3:4], 3, axis=2)

    out_rgb = run_rife_pair(rife_exe, model_dir, rgb0, rgb1, timestep, tmp_dir, f"{tag}_rgb")
    out_al3 = run_rife_pair(rife_exe, model_dir, al0, al1, timestep, tmp_dir, f"{tag}_a")
    out_a = out_al3[:, :, 0]
    return clean_interpolated_rgba(out_rgb, out_a)


def slice_strip(strip_path: Path, frame_count: int, cell_w: int, cell_h: int) -> list[np.ndarray]:
    img = Image.open(strip_path).convert("RGBA")
    expected_w = frame_count * cell_w
    if img.width < expected_w or img.height < cell_h:
        raise ValueError(
            f"{strip_path.name}: size {img.size} smaller than expected ({expected_w}x{cell_h})"
        )
    frames: list[np.ndarray] = []
    for i in range(frame_count):
        box = (i * cell_w, 0, (i + 1) * cell_w, cell_h)
        frames.append(np.array(img.crop(box)))
    return frames


def save_qa_sheet(
    name: str,
    frames: list[np.ndarray],
    is_orig: list[bool],
    out_path: Path,
) -> None:
    if not frames:
        return
    ch, cw = frames[0].shape[:2]
    n = len(frames)
    cols = min(6, max(4, math.ceil(math.sqrt(n * 1.4))))
    rows = math.ceil(n / cols)
    # Downscale cell slightly if huge so sheet stays readable and quick to load
    scale = min(1.0, 260.0 / max(cw, ch))
    tw = max(1, int(round(cw * scale)))
    th = max(1, int(round(ch * scale)))
    pad = 8
    header = 28

    panel_w = cols * (tw + pad) + pad
    panel_h = rows * (th + pad) + pad
    canvas = Image.new("RGBA", (panel_w, header + panel_h * 2 + 10), (18, 20, 26, 255))
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (pad, 7),
        f"{name}: {n} frames (orig={sum(is_orig)}, interp={n - sum(is_orig)})  [TOP=dark bg, BOT=light bg, CYAN=orig]",
        fill=(230, 236, 245, 255),
    )

    for band, bg_col in enumerate([(31, 36, 48, 255), (230, 233, 238, 255)]):
        by0 = header + band * (panel_h + 10)
        draw.rectangle([0, by0, panel_w, by0 + panel_h], fill=bg_col)
        for i, fr in enumerate(frames):
            r = i // cols
            c = i % cols
            x0 = pad + c * (tw + pad)
            y0 = by0 + pad + r * (th + pad)
            thumb = Image.fromarray(fr, mode="RGBA").resize((tw, th), Image.Resampling.LANCZOS)
            canvas.alpha_composite(thumb, (x0, y0))
            border_col = (56, 210, 235, 255) if is_orig[i] else (235, 175, 70, 140)
            draw.rectangle([x0, y0, x0 + tw - 1, y0 + th - 1], outline=border_col, width=2 if is_orig[i] else 1)
            lbl_bg = (16, 24, 34, 210)
            draw.rectangle([x0 + 2, y0 + 2, x0 + 36, y0 + 16], fill=lbl_bg)
            tag = f"{i}{'*' if is_orig[i] else ''}"
            draw.text((x0 + 5, y0 + 3), tag, fill=(140, 235, 250, 255) if is_orig[i] else (255, 210, 120, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_path, optimize=True)


def process_animation(
    name: str,
    meta_orig: dict,
    src_dir: Path,
    dst_dir: Path,
    rife_exe: Path,
    model_dir: Path,
    factor: int,
    loop: bool,
    alpha_mode: str,
    dry_run: bool,
) -> dict:
    src_path = src_dir / Path(meta_orig["file"]).name
    if not src_path.exists():
        raise FileNotFoundError(f"Source sprite missing: {src_path}")

    base_n = int(meta_orig.get("baseFrameCount", meta_orig["frameCount"]))
    base_fps = float(meta_orig.get("baseFps", meta_orig["fps"]))
    cell_w = int(meta_orig["cellWidth"])
    cell_h = int(meta_orig["cellHeight"])
    frames_in = slice_strip(src_path, base_n, cell_w, cell_h)

    if factor <= 1 or base_n <= 1:
        print(f"  [skip] {name}: factor={factor}, base_n={base_n}")
        return dict(meta_orig)

    pairs = base_n if loop else (base_n - 1)
    expected_out_n = pairs * factor if loop else (pairs * factor + 1)
    t0 = time.time()
    print(f"[{name}] {base_n}f -> {expected_out_n}f (factor={factor}x, loop={loop}, cell={cell_w}x{cell_h}, width={expected_out_n * cell_w}px)")

    out_frames: list[np.ndarray] = []
    is_orig: list[bool] = []
    with tempfile.TemporaryDirectory(prefix=f"rife_{name}_") as td:
        tmp_dir = Path(td)
        for i in range(pairs):
            a0 = frames_in[i]
            a1 = frames_in[(i + 1) % base_n]
            out_frames.append(a0)
            is_orig.append(True)
            for s in range(1, factor):
                ts = s / float(factor)
                interp = interpolate_pair_rgba(
                    rife_exe, model_dir, a0, a1, ts, tmp_dir,
                    f"{i}_{s}", alpha_mode,
                )
                out_frames.append(interp)
                is_orig.append(False)
        if not loop:
            out_frames.append(frames_in[-1])
            is_orig.append(True)

    # Cap total strip width strictly <= MAX_STRIP_WIDTH for WebGL2 compatibility
    out_n = len(out_frames)
    scale = 1.0
    if out_n * cell_w > MAX_STRIP_WIDTH:
        scale = MAX_STRIP_WIDTH / float(out_n * cell_w)
        new_cw = int(math.floor(cell_w * scale))
        new_ch = max(1, int(round(cell_h * (new_cw / float(cell_w)))))
        scale = new_cw / float(cell_w)
        print(f"  [downscale] {cell_w}x{cell_h} -> {new_cw}x{new_ch} (scale={scale:.3f}) to fit <= {MAX_STRIP_WIDTH}px")
        out_frames = [
            np.array(Image.fromarray(f, mode="RGBA").resize((new_cw, new_ch), Image.Resampling.LANCZOS))
            for f in out_frames
        ]
        cell_w, cell_h = new_cw, new_ch

    # Save QA contact sheet always
    qa_path = QA_DIR / f"qa_interp_{name}.png"
    save_qa_sheet(name, out_frames, is_orig, qa_path)
    elapsed = time.time() - t0

    new_meta = dict(meta_orig)
    new_meta["frameCount"] = out_n
    new_meta["fps"] = round(base_fps * factor, 3)
    new_meta["baseFrameCount"] = base_n
    new_meta["baseFps"] = base_fps
    new_meta["interpFactor"] = factor
    new_meta["interpLoop"] = bool(loop)
    if scale != 1.0:
        new_meta["cellWidth"] = cell_w
        new_meta["cellHeight"] = cell_h
        new_meta["anchorX"] = int(round(meta_orig["anchorX"] * scale))
        new_meta["anchorY"] = int(round(meta_orig["anchorY"] * scale))

    if not dry_run:
        strip = np.concatenate(out_frames, axis=1)
        out_webp = dst_dir / Path(meta_orig["file"]).name
        Image.fromarray(strip, mode="RGBA").save(
            out_webp,
            format="WEBP",
            quality=94,
            alpha_quality=100,
            method=5,
        )
        kb = out_webp.stat().st_size / 1024.0
        print(f"  [saved] {out_webp.name}: {out_n}f, {out_n * cell_w}x{cell_h}, {kb:.0f} KB, fps {base_fps}->{new_meta['fps']}, {elapsed:.1f}s | QA: {qa_path.name}")
    else:
        print(f"  [dry-run] QA emitted: {qa_path.name} ({elapsed:.1f}s)")

    return new_meta


def main() -> int:
    parser = argparse.ArgumentParser(description="Interpolate cat sprite strips using portable rife-ncnn-vulkan")
    parser.add_argument("--anims", nargs="*", help="Subset of animations to process (default: all in plan)")
    parser.add_argument("--factor", type=int, help="Override interpolation factor (2, 3, or 4)")
    parser.add_argument("--rife-dir", type=Path, default=DEFAULT_RIFE_DIR)
    parser.add_argument("--model", type=str, default=None, help="Explicit RIFE model folder name")
    parser.add_argument("--src-dir", type=Path, required=True, help="Directory containing untouched original sprite WebPs + manifest.json")
    parser.add_argument("--alpha-mode", choices=["separate", "green"], default="separate")
    parser.add_argument("--dry-run", action="store_true", help="Only emit QA contact sheets without overwriting assets/sprites")
    args = parser.parse_args()

    rife_exe = find_rife_exe(args.rife_dir)
    model_dir = find_best_model(rife_exe, args.model)
    print(f"Using RIFE: {rife_exe}")
    print(f"Using model: {model_dir.name}")

    orig_manifest_path = args.src_dir / "manifest.json"
    orig_manifest = json.loads(orig_manifest_path.read_text(encoding="utf-8"))
    live_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    targets = args.anims if args.anims else list(DEFAULT_PLAN.keys())
    for name in targets:
        if name not in orig_manifest["animations"]:
            raise KeyError(f"Unknown animation: {name}")
        if name in DEFAULT_PLAN:
            plan_factor, plan_loop = DEFAULT_PLAN[name]
        else:
            plan_factor, plan_loop = 2, bool(orig_manifest["animations"][name].get("loop", False))
        factor = args.factor if args.factor else plan_factor
        updated = process_animation(
            name=name,
            meta_orig=orig_manifest["animations"][name],
            src_dir=args.src_dir,
            dst_dir=SPRITES_DIR,
            rife_exe=rife_exe,
            model_dir=model_dir,
            factor=factor,
            loop=plan_loop,
            alpha_mode=args.alpha_mode,
            dry_run=args.dry_run,
        )
        if not args.dry_run:
            live_manifest["animations"][name] = updated

    if not args.dry_run:
        MANIFEST_PATH.write_text(json.dumps(live_manifest, indent=2) + "\n", encoding="utf-8")
        print(f"Updated manifest: {MANIFEST_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
