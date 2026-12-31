"""
Cinema-grade green-screen chroma key + despill + edge-recovery matting module
for photorealistic blue-gray British Shorthair fur and fine white whiskers.
"""
from collections import deque
import numpy as np
from PIL import Image


def estimate_bg_rgb(arr: np.ndarray) -> np.ndarray:
    """Estimate background RGB from median of corner patches."""
    h, w, _ = arr.shape
    p = max(8, min(24, h // 20, w // 20))
    corners = np.concatenate([
        arr[:p, :p].reshape(-1, 3),
        arr[:p, -p:].reshape(-1, 3),
        arr[-p:, :p].reshape(-1, 3),
        arr[-p:, -p:].reshape(-1, 3),
    ], axis=0)
    return np.median(corners, axis=0).astype(np.float32)


def chroma_key_rgba(
    img: Image.Image,
    low_diff: float = 16.0,
    bg_cut: float = 205.0,
    despill_strength: float = 1.0,
    clean_specks: int = 35,
    gamma: float = 1.0,
) -> Image.Image:
    """
    Color-difference chroma keying with background subtraction & neutral despill.
    Preserves soft velvety blue-gray fur edges and thin white whiskers with zero green halo.
    """
    rgb = np.array(img.convert("RGB"), dtype=np.float32)
    bg = estimate_bg_rgb(rgb)
    bg_r, bg_g, bg_b = float(bg[0]), float(bg[1]), float(bg[2])
    bg_max_rb = max(bg_r, bg_b)
    bg_diff = max(120.0, bg_g - bg_max_rb)

    r = rgb[:, :, 0]
    g = rgb[:, :, 1]
    b = rgb[:, :, 2]

    max_rb = np.maximum(r, b)
    g_diff = g - max_rb

    # Color-difference matte (preserves bright semi-transparent white whiskers!)
    raw_alpha = 1.0 - (g_diff - low_diff) / (bg_diff - low_diff)
    alpha = np.clip(raw_alpha, 0.0, 1.0)

    # Extra luminance check: protect bright neutral pixels (whiskers) slightly
    # while crushing pure saturated green JPEG compression noise.
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    whiteness = np.minimum(r, b)
    # In pure green background, min(R, B) is very low (< 35). On white whiskers blended with green,
    # min(R, B) rises proportionally to whisker opacity!
    pure_bg = (g_diff > bg_cut) & (whiteness < 28.0)
    alpha[pure_bg] = 0.0

    # Gentle cleanup of faint background haze (g_diff high and very low whiteness)
    haze = (g_diff > 155.0) & (whiteness < 22.0)
    alpha[haze] = 0.0

    if gamma != 1.0:
        alpha = np.where(alpha > 0, np.power(alpha, gamma), 0.0)

    # Smooth low-end alpha floor to avoid invisible compression dust
    alpha = np.where(alpha < 0.035, 0.0, alpha)

    # True color-difference despill & foreground un-premultiplication on edge pixels
    fg_r = r.copy()
    fg_g = g.copy()
    fg_b = b.copy()

    edge_mask = (alpha > 0.035) & (alpha < 0.995)
    safe_a = np.maximum(alpha, 0.18)

    # Subtract green background bleed proportional to (1 - alpha)
    unmix_r = (r - (1.0 - alpha) * bg_r) / safe_a
    unmix_g = (g - (1.0 - alpha) * bg_g) / safe_a
    unmix_b = (b - (1.0 - alpha) * bg_b) / safe_a

    # Neutralize outer halo: bright neutral pixels are whiskers (protect!),
    # darker mid-tone edge pixels are fur blending into green (darken gently to eliminate white rim!)
    is_whisker = (whiteness > 135.0) & (g_diff < 165.0)
    fg_r[edge_mask] = np.clip(unmix_r[edge_mask], 0.0, 255.0)
    fg_g[edge_mask] = np.clip(unmix_g[edge_mask], 0.0, 255.0)
    fg_b[edge_mask] = np.clip(unmix_b[edge_mask], 0.0, 255.0)

    # Pull back slight JPEG bright-green unmix overshoot on non-whisker fur edges
    fur_edge = edge_mask & (~is_whisker) & (alpha < 0.88)
    edge_darken = 0.72 + 0.28 * np.clip(alpha / 0.88, 0.0, 1.0)
    fg_r[fur_edge] *= edge_darken[fur_edge]
    fg_g[fur_edge] *= edge_darken[fur_edge]
    fg_b[fur_edge] *= edge_darken[fur_edge]

    # Crisp S-curve alpha tightening on non-whisker fur silhouette!
    # Turns thick 3-4px ghostly translucent JPEG-bleed fringes into a clean ~1px anti-aliased edge
    # while keeping delicate white whiskers soft and visible.
    fur_tight = np.clip((alpha - 0.28) / (0.68 - 0.28), 0.0, 1.0)
    fur_tight = fur_tight * fur_tight * (3.0 - 2.0 * fur_tight)
    alpha_adj = np.where(is_whisker, alpha, fur_tight)
    alpha_adj = np.where(alpha_adj < 0.05, 0.0, alpha_adj)

    # Despill: blue-gray fur, amber eyes, dusty-rose nose, and white whiskers NEVER have G > max(R, B) + 4
    avg_rb = 0.5 * (fg_r + fg_b)
    cap_g = np.maximum(fg_r, fg_b) + 1.5
    spill = np.maximum(0.0, fg_g - cap_g)
    fg_g = fg_g - spill * despill_strength

    # Subtle neutral recovery where spill was strong (removes faint magenta/cyan shifts on edges)
    strong_spill = spill > 6.0
    mix = np.clip((spill - 6.0) / 36.0, 0.0, 0.62) * despill_strength
    fg_g[strong_spill] = fg_g[strong_spill] * (1.0 - mix[strong_spill]) + avg_rb[strong_spill] * mix[strong_spill]

    out_alpha = (alpha_adj * 255.0).round().astype(np.uint8)
    if clean_specks > 0:
        out_alpha = remove_tiny_components(out_alpha, min_area=clean_specks, keep_near_px=28)

    # Solidify any faintly keyed interior body pixels (e.g. fur crevices / mouth / paw shadows)
    # while keeping outer anti-aliased fur/whiskers AND transparent gaps between legs untouched!
    out_alpha = solidify_interior_alpha(out_alpha)

    rgba = np.stack([
        np.clip(fg_r, 0, 255).round().astype(np.uint8),
        np.clip(fg_g, 0, 255).round().astype(np.uint8),
        np.clip(fg_b, 0, 255).round().astype(np.uint8),
        out_alpha,
    ], axis=-1)
    return Image.fromarray(rgba, mode="RGBA")


def solidify_interior_alpha(alpha: np.ndarray) -> np.ndarray:
    """Force deep interior pixels (surrounded by non-background cat pixels) to full 255 opacity."""
    h, w = alpha.shape
    solid_mask = alpha > 45
    # Distance-safe 3px erosion using padded boolean ANDs (super fast vectorized NumPy!)
    pad = np.pad(solid_mask, 3, mode="constant", constant_values=False)
    interior = np.ones((h, w), dtype=np.bool_)
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            interior &= pad[3 + dy:3 + dy + h, 3 + dx:3 + dx + w]
    out = alpha.copy()
    out[interior] = 255
    # Also snap near-opaque pixels (>= 230) to 255 so fur core never shows faint desktop bleed
    out[out >= 230] = 255
    return out


def remove_tiny_components(alpha: np.ndarray, min_area: int = 35, keep_near_px: int = 28) -> np.ndarray:
    """Remove tiny isolated noise blobs far from the main body while preserving thin whiskers near face."""
    h, w = alpha.shape
    mask = alpha > 24
    visited = np.zeros((h, w), dtype=np.bool_)
    comps = []

    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        q = deque([(y0, x0)])
        visited[y0, x0] = True
        pixels = []
        minx = maxx = x0
        miny = maxy = y0
        while q:
            cy, cx = q.popleft()
            pixels.append((cy, cx))
            if cx < minx: minx = cx
            if cx > maxx: maxx = cx
            if cy < miny: miny = cy
            if cy > maxy: maxy = cy
            for ny in (cy - 1, cy, cy + 1):
                if 0 <= ny < h:
                    for nx in (cx - 1, cx, cx + 1):
                        if 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            q.append((ny, nx))
        comps.append((len(pixels), minx, miny, maxx, maxy, pixels))

    if not comps:
        return alpha

    comps.sort(key=lambda c: c[0], reverse=True)
    main_area = comps[0][0]
    _, mx0, my0, mx1, my1, _ = comps[0]

    out = alpha.copy()
    for area, x0, y0, x1, y1, pixels in comps[1:]:
        if area >= max(min_area, int(main_area * 0.002)):
            continue
        # Keep tiny detached whisker segments close to the main body bbox
        if keep_near_px > 0:
            near = (
                x1 >= mx0 - keep_near_px and x0 <= mx1 + keep_near_px
                and y1 >= my0 - keep_near_px and y0 <= my1 + keep_near_px
            )
            if near and area >= 6:
                continue
        for py, px in pixels:
            out[py, px] = 0
    return out


def split_grid_cells(rgba: Image.Image, cols: int, rows: int) -> list[Image.Image]:
    """
    Split a sprite sheet into rows x cols frames using valley projection on alpha,
    so slightly off-grid AI sheets slice cleanly with zero clipped tails or paws.
    """
    arr = np.array(rgba)
    alpha = arr[:, :, 3]
    h, w = alpha.shape

    def find_splits(profile: np.ndarray, count: int) -> list[int]:
        length = len(profile)
        splits = [0]
        for i in range(1, count):
            expected = int(round(length * i / count))
            search = max(12, int(length / (count * 3.8)))
            lo = max(splits[-1] + 20, expected - search)
            hi = min(length - 20, expected + search)
            window = profile[lo:hi]
            # Prefer minimum alpha density, tie-break closest to expected
            min_val = window.min()
            candidates = np.where(window <= min_val + max(1.0, min_val * 0.1))[0] + lo
            best = int(candidates[np.argmin(np.abs(candidates - expected))])
            splits.append(best)
        splits.append(length)
        return splits

    row_profile = (alpha > 24).sum(axis=1).astype(np.float32)
    row_cuts = find_splits(row_profile, rows)

    frames = []
    for r in range(rows):
        ry0, ry1 = row_cuts[r], row_cuts[r + 1]
        row_alpha = alpha[ry0:ry1, :]
        col_profile = (row_alpha > 24).sum(axis=0).astype(np.float32)
        col_cuts = find_splits(col_profile, cols)
        for c in range(cols):
            cx0, cx1 = col_cuts[c], col_cuts[c + 1]
            cell = rgba.crop((cx0, ry0, cx1, ry1))
            # Remove any edge sliver leaked from neighboring frame
            cell_arr = np.array(cell)
            cell_arr[:, :, 3] = keep_largest_component(cell_arr[:, :, 3], keep_near_px=26)
            frames.append(Image.fromarray(cell_arr, mode="RGBA"))
    return frames


def keep_largest_component(alpha: np.ndarray, keep_near_px: int = 26) -> np.ndarray:
    """Keep the main cat silhouette + close whisker segments, discarding neighbor edge leaks."""
    h, w = alpha.shape
    mask = alpha > 24
    visited = np.zeros((h, w), dtype=np.bool_)
    comps = []

    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        q = deque([(y0, x0)])
        visited[y0, x0] = True
        pixels = []
        minx = maxx = x0
        miny = maxy = y0
        while q:
            cy, cx = q.popleft()
            pixels.append((cy, cx))
            if cx < minx: minx = cx
            if cx > maxx: maxx = cx
            if cy < miny: miny = cy
            if cy > maxy: maxy = cy
            for ny in (cy - 1, cy, cy + 1):
                if 0 <= ny < h:
                    for nx in (cx - 1, cx, cx + 1):
                        if 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                            visited[ny, nx] = True
                            q.append((ny, nx))
        comps.append((len(pixels), minx, miny, maxx, maxy, pixels))

    if not comps:
        return alpha
    comps.sort(key=lambda c: c[0], reverse=True)
    main_area, mx0, my0, mx1, my1, _ = comps[0]
    out = alpha.copy()
    for area, x0, y0, x1, y1, pixels in comps[1:]:
        # Keep large legitimate parts (rare detached paw tip) or close whisker segments
        is_close = (
            x1 >= mx0 - keep_near_px and x0 <= mx1 + keep_near_px
            and y1 >= my0 - keep_near_px and y0 <= my1 + keep_near_px
        )
        touches_border = (x0 <= 2 or y0 <= 2 or x1 >= w - 3 or y1 >= h - 3)
        if (area >= main_area * 0.03 and not touches_border) or (is_close and not touches_border and area >= 4):
            continue
        for py, px in pixels:
            out[py, px] = 0
    return out


def frame_metrics(rgba: Image.Image, alpha_thresh: int = 40):
    """Return tight bbox (x0, y0, x1, y1) and horizontal mass centroid."""
    alpha = np.array(rgba)[:, :, 3]
    ys, xs = np.nonzero(alpha > alpha_thresh)
    if len(xs) == 0:
        return (0, 0, rgba.width, rgba.height), rgba.width / 2.0
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cx = float(xs.mean())
    return (x0, y0, x1, y1), cx
