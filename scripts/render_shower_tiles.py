"""Render the Shower Cubicle tiles for the Cutlist in 3D, in the style of the shop's sample photo (8 Dec 2026): slim
gold 16 × 35 frames, clear glass, onyx-marble walls and floor with a dark inlay border, a towel-bar handle on each door,
a lit niche and a rain shower. One tile per layout, same 900 px square as the other Cutlist tiles.

A small ray tracer in numpy (no 3D software needed): axis-aligned walls, boxes and cylinders, glass as thin planes
that tint what is behind them and reflect a soft room, and soft corner shading. Rendered at 2x and downsampled.
Run from the repo root: python scripts/render_shower_tiles.py [name ...]
"""
import sys

import numpy as np
from PIL import Image

RES = 900
SS = 2
N = RES * SS
H_ROOM = 2400  # floor to ceiling, mm
GLASS_TOP = 2050
PROFILE_FACE = 20  # visible width of a frame profile
PROFILE_DEPTH = 35
WING = 120  # the cubicle's walls stand this far in front of the glass

# Front panels left to right (kind, width in mm); "back" is the depth of the back fix at the right-hand end, or 0
# for a cubicle between two walls.
LAYOUTS = {
    "door": {"front": [("door", 900)], "back": 0},
    "double-door": {"front": [("door", 750), ("door", 750)], "back": 0},
    "fix-door": {"front": [("fix", 650), ("door", 800)], "back": 0},
    "fix-door-fix": {"front": [("fix", 550), ("door", 800), ("fix", 550)], "back": 0},
    "l-fix-door": {"front": [("fix", 650), ("door", 800)], "back": 900},
    "l-fix-door-door-fix": {"front": [("fix", 500), ("door", 650), ("door", 650), ("fix", 500)], "back": 900},
}

rng = np.random.default_rng(7)
GRID = rng.random((256, 256)).astype(np.float32)


def vnoise(x, y):
    xi, yi = np.floor(x), np.floor(y)
    fx, fy = x - xi, y - yi
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    xi, yi = xi.astype(np.int64) & 255, yi.astype(np.int64) & 255
    x1, y1 = (xi + 1) & 255, (yi + 1) & 255
    top = GRID[yi, xi] * (1 - fx) + GRID[yi, x1] * fx
    bottom = GRID[y1, xi] * (1 - fx) + GRID[y1, x1] * fx
    return top * (1 - fy) + bottom * fy


def fbm(x, y, octaves=5):
    total, amp, freq = 0.0, 0.5, 1.0
    for i in range(octaves):
        total = total + amp * vnoise(x * freq + i * 17.3, y * freq - i * 9.1)
        amp, freq = amp * 0.5, freq * 2.03
    return total


def marble(u, v, offset=0.0, scale=1.0, detail=1.0):
    """Warm white onyx with soft gold veins, like the sample's walls. Less detail on surfaces seen edge-on, where fine
    veins would break up into speckles."""
    u = u / scale + offset
    v = v / scale
    # Ridged noise draws crack-like lines: a few soft gold veins and a fine web of paler ones, as in onyx.
    big = 1 - np.abs(2 * fbm(u / 1100 + 3, v / 1100 - 5, 4) - 1)
    small = 1 - np.abs(2 * fbm(u / 380 - 11, v / 380 + 23, 4) - 1)
    vein = np.exp(-(1 - big) * 75)
    web = np.exp(-(1 - small) * 90)
    cloud = fbm(u / 1500 + 5, v / 1500 + 3)
    base = np.stack([0.985 - 0.03 * cloud, 0.965 - 0.045 * cloud, 0.925 - 0.07 * cloud], -1)
    gold = (np.clip(0.62 * vein, 0, 0.6) * detail)[..., None]
    pale = (np.clip(0.35 * web, 0, 0.35) * detail)[..., None]
    colour = base * (1 - gold) + np.array([0.82, 0.66, 0.47], np.float32) * gold
    return colour * (1 - pale) + np.array([0.86, 0.82, 0.76], np.float32) * pale


def normalize(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


# ---------- geometry: each returns (t, normals(idx)) for rays from one origin ----------

def hit_rect(O, D, axis, value, lo, hi):
    o1, o2 = [i for i in range(3) if i != axis]
    with np.errstate(divide="ignore", invalid="ignore"):
        t = (value - O[axis]) / D[:, axis]
    p1 = O[o1] + t * D[:, o1]
    p2 = O[o2] + t * D[:, o2]
    ok = (t > 1e-3) & (p1 >= lo[0]) & (p1 <= hi[0]) & (p2 >= lo[1]) & (p2 <= hi[1])
    t = np.where(ok, t, np.inf)

    def normals(idx):
        n = np.zeros((len(idx), 3), np.float32)
        n[:, axis] = -np.sign(D[idx, axis])
        return n

    return t, normals


def hit_box(O, D, lo, hi):
    with np.errstate(divide="ignore", invalid="ignore"):
        inv = 1.0 / np.where(np.abs(D) < 1e-9, 1e-9, D)
    t1, t2 = (np.array(lo) - O) * inv, (np.array(hi) - O) * inv
    near = np.minimum(t1, t2)
    tmin, tmax = near.max(1), np.maximum(t1, t2).min(1)
    t = np.where((tmax >= tmin) & (tmin > 1e-3), tmin, np.inf)

    def normals(idx):
        axis = near[idx].argmax(1)
        n = np.zeros((len(idx), 3), np.float32)
        n[np.arange(len(idx)), axis] = -np.sign(D[idx, axis])
        return n

    return t, normals


def hit_cylinder(O, D, axis, centre, radius, lo, hi):
    o1, o2 = [i for i in range(3) if i != axis]
    ox, oy = O[o1] - centre[0], O[o2] - centre[1]
    dx, dy = D[:, o1], D[:, o2]
    a = dx * dx + dy * dy
    b = 2 * (ox * dx + oy * dy)
    c = ox * ox + oy * oy - radius * radius
    disc = b * b - 4 * a * c
    with np.errstate(divide="ignore", invalid="ignore"):
        t_side = (-b - np.sqrt(np.maximum(disc, 0))) / (2 * a)
    along = O[axis] + t_side * D[:, axis]
    t_side = np.where((disc >= 0) & (t_side > 1e-3) & (along >= lo) & (along <= hi), t_side, np.inf)
    t = t_side
    for cap in (lo, hi):
        with np.errstate(divide="ignore", invalid="ignore"):
            tc = (cap - O[axis]) / D[:, axis]
        px, py = ox + tc * dx, oy + tc * dy
        t = np.minimum(t, np.where((tc > 1e-3) & (px * px + py * py <= radius * radius), tc, np.inf))

    def normals(idx):
        n = np.zeros((len(idx), 3), np.float32)
        side = t[idx] == t_side[idx]
        p1 = O[o1] + t[idx] * D[idx, o1] - centre[0]
        p2 = O[o2] + t[idx] * D[idx, o2] - centre[1]
        n[side, o1], n[side, o2] = p1[side] / radius, p2[side] / radius
        n[~side, axis] = -np.sign(D[idx[~side], axis])
        return n

    return t, normals


# ---------- the scene ----------

def build(layout):
    """Walls, glass, frames and fittings for one layout. x runs left to right, y up, z towards the camera; the back
    wall is at z = 0 and the front glass at z = depth."""
    front = layout["front"]
    width = sum(w for _, w in front)
    back = layout["back"]
    corner = back > 0
    depth = back if corner else 1000
    far = 2600
    opaque, glass = [], []

    def rect(axis, value, lo, hi, material):
        opaque.append(("rect", (axis, value, lo, hi), material))

    def box(lo, hi, material):
        opaque.append(("box", (lo, hi), material))

    def cylinder(axis, centre, radius, lo, hi, material):
        opaque.append(("cyl", (axis, centre, radius, lo, hi), material))

    # Room: floor, ceiling, back wall, far side walls.
    rect(1, 0, (-far, 0), (width + far, depth + 5000), "floor")
    rect(1, H_ROOM, (-far, 0), (width + far, depth + 5000), "ceiling")
    rect(2, 0, (-far, 0), (width + far, H_ROOM), "wall")
    rect(0, -far, (0, 0), (H_ROOM, depth + 5000), "wall")
    rect(0, width + far, (0, 0), (H_ROOM, depth + 5000), "wall")
    # The cubicle's walls: on both sides between walls, on the left only for a corner (L) cubicle.
    box((-far, 0, 0), (0, H_ROOM, depth + WING), "wall")
    if not corner:
        box((width, 0, 0), (width + far, H_ROOM, depth + WING), "wall")

    def panel(axis, value, a0, a1, kind):
        """A framed glass panel in the plane axis = value (0: x, 2: z), running a0..a1 along the other horizontal axis."""
        along = 2 if axis == 0 else 0
        half = PROFILE_DEPTH / 2

        def frame(b0, b1, y0, y1):
            lo, hi = [0.0] * 3, [0.0] * 3
            lo[axis], hi[axis] = value - half, value + half
            lo[along], hi[along] = b0, b1
            lo[1], hi[1] = y0, y1
            box(tuple(lo), tuple(hi), "gold")

        ybot = 8
        frame(a0, a0 + PROFILE_FACE, ybot, GLASS_TOP)
        frame(a1 - PROFILE_FACE, a1, ybot, GLASS_TOP)
        frame(a0, a1, GLASS_TOP - PROFILE_FACE, GLASS_TOP)
        frame(a0, a1, ybot, ybot + PROFILE_FACE)
        lo, hi = [0.0, 0.0], [0.0, 0.0]
        order = [i for i in range(3) if i != axis]
        bounds = {along: (a0, a1), 1: (ybot, GLASS_TOP)}
        lo = (bounds[order[0]][0], bounds[order[1]][0])
        hi = (bounds[order[0]][1], bounds[order[1]][1])
        glass.append((axis, value, lo, hi))
        if kind == "door" and axis == 2:
            # A towel-bar handle across the door, on the outside, as in the sample.
            y, z = 1080, value + half + 45
            x0, x1 = a0 + (a1 - a0) * 0.16, a1 - (a1 - a0) * 0.16
            cylinder(0, (y, z), 11, x0 - 15, x1 + 15, "gold")
            for x in (x0, x1):
                cylinder(2, (x, y), 8, value + half, z, "gold")

    x = 0
    for kind, w in front:
        panel(2, depth, x, x + w, kind)
        x += w
    if corner:
        panel(0, width, 0, depth, "fix")
        box((width - PROFILE_DEPTH / 2, 8, depth - PROFILE_DEPTH / 2), (width + PROFILE_DEPTH / 2, GLASS_TOP, depth + PROFILE_DEPTH / 2), "gold")

    # Rain shower on the back wall, and a hand shower rail on the left wall.
    hx = min(width * 0.32, 520)
    cylinder(2, (hx, 2010), 13, 0, 330, "chrome")
    cylinder(1, (hx, 330), 115, 1975, 2000, "chrome")
    cylinder(1, (40, depth * 0.35), 9, 700, 1650, "chrome")

    # From the right for an L, far enough round that the back fix shows however wide the front is.
    side = max(1500, width * 0.95) if corner else 420
    camera = np.array([width / 2 + side, 1380, depth + max(2750, width * 1.3)], np.float32)
    target = np.array([width / 2 + (260 if corner else 0), 1040, depth * 0.45], np.float32)
    return {"opaque": opaque, "glass": glass, "camera": camera, "target": target, "width": width, "depth": depth, "corner": corner}


# ---------- shading ----------

KEY = normalize(np.array([-0.3, 0.85, 0.45], np.float32))


def ambient_occlusion(P, scene):
    width, depth, corner = scene["width"], scene["depth"], scene["corner"]
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    planes = [
        (y, None),
        (H_ROOM - y, None),
        (z, None),
        (x, (z < depth + WING) & (x >= 0)),  # left cubicle wall, inside
        (z - (depth + WING), x < 0),  # its front face
    ]
    if not corner:
        planes += [(width - x, (z < depth + WING) & (x <= width)), (z - (depth + WING), x > width)]
    ao = np.ones(len(P), np.float32)
    for distance, region in planes:
        distance = np.abs(distance)
        term = 1 - 0.24 * np.exp(-distance / 240)
        apply = distance > 3
        if region is not None:
            apply &= region
        ao = np.where(apply, ao * term, ao)
    return ao


def lighting(P, n, scene):
    diffuse = np.clip(n @ KEY, 0, 1)
    lamp = np.array([scene["width"] / 2, H_ROOM - 60, scene["depth"] * 0.5], np.float32)
    to_lamp = lamp - P
    dist2 = (to_lamp ** 2).sum(1)
    lamp_term = np.clip((n * to_lamp).sum(1) / np.sqrt(dist2), 0, 1) * 1.8e6 / (dist2 + 1.5e6)
    return (0.6 + 0.22 * diffuse + 0.36 * lamp_term)[:, None]


def shade(material, P, n, D, scene):
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    width, depth = scene["width"], scene["depth"]
    ao = ambient_occlusion(P, scene)[:, None]
    light = lighting(P, n, scene)
    if material == "wall":
        # Each wall gets its own slice of the marble, so neighbouring walls don't repeat.
        u = np.where(np.abs(n[:, 0]) > 0.5, z + 3000 * np.sign(x - width / 2), x)
        edge_on = np.clip(np.abs((n * D).sum(1)) / 0.35, 0, 1)
        colour = marble(u, y, offset=np.where(np.abs(n[:, 2]) > 0.5, 0, 900), detail=edge_on)
        # A lit niche in the back wall, glowing along its floor.
        niche = (np.abs(n[:, 2]) > 0.5) & (z < 1) & (x > width * 0.45) & (x < width * 0.45 + 520) & (y > 930) & (y < 1190)
        # Recessed: shadow under its top, warm LED light rising from its floor.
        inner = colour * 0.88 + (np.exp(-(y - 935) / 90) * 0.32)[:, None] * np.array([1.0, 0.92, 0.75], np.float32)
        inner = inner * (1 - 0.35 * np.exp(-(1190 - y) / 25))[:, None]
        colour = np.where(niche[:, None], inner, colour)
        strip = niche & (y < 945)
        colour = np.where(strip[:, None], np.array([1.3, 1.22, 1.05], np.float32), colour)
        return colour * light * ao
    if material == "floor":
        colour = marble(x * 1.4 + 4000, z * 1.4, scale=1.4, detail=np.clip(np.abs(D[:, 1]) / 0.2, 0, 1))
        inside = (x > 0) & (x < width) & (z > 0) & (z < depth)
        edge = np.minimum(np.minimum(x, width - x), np.minimum(z, depth - z))
        band = inside & (edge > 150) & (edge < 195)
        colour = np.where(band[:, None], np.array([0.22, 0.22, 0.24], np.float32) + 0.06 * colour, colour)
        drain = (x > width * 0.2) & (x < width * 0.8) & (z > 60) & (z < 125)
        slots = (np.floor(x / 14) % 2 == 0)
        colour = np.where(drain[:, None], np.where(slots[:, None], 0.42, 0.62) * np.array([1, 1, 1.03], np.float32), colour)
        return colour * light * ao
    if material == "ceiling":
        colour = np.full((len(P), 3), 0.95, np.float32)
        spots = [(width / 2, depth / 2), (width / 2, depth + 1500)]
        for sx, sz in spots:
            d2 = (x - sx) ** 2 + (z - sz) ** 2
            colour = np.where((d2 < 70 ** 2)[:, None], 1.6, colour)
            colour = colour + (np.exp(-d2 / (260 ** 2)) * 0.12)[:, None]
        return colour * (0.62 + 0.2 * ao)
    view = -D
    if material == "gold":
        albedo = np.array([0.80, 0.60, 0.37], np.float32)
        half = normalize(KEY + view)
        spec = np.clip((n * half).sum(1), 0, 1) ** 40 * 0.7
        reflect = view - 2 * (view * n).sum(1, keepdims=True) * n
        env = 0.55 + 0.45 * np.clip(-reflect[:, 1], -1, 1)
        colour = albedo * (0.3 + 0.45 * np.clip(n @ KEY, 0, 1) + 0.3 * env)[:, None] + spec[:, None] * np.array([1.0, 0.9, 0.75], np.float32)
        return colour * ao
    if material == "chrome":
        reflect = view - 2 * (view * n).sum(1, keepdims=True) * n
        env = 0.5 + 0.45 * np.clip(-reflect[:, 1], -1, 1)
        half = normalize(KEY + view)
        spec = np.clip((n * half).sum(1), 0, 1) ** 60
        return (np.array([0.78, 0.79, 0.82], np.float32) * env[:, None] + 0.12 + spec[:, None]) * ao
    raise ValueError(material)


def render(name):
    scene = build(LAYOUTS[name])
    O = scene["camera"]
    forward = normalize(scene["target"] - O)
    right = normalize(np.cross(forward, np.array([0, 1, 0], np.float32)))
    up = np.cross(right, forward)
    s = np.tan(np.radians(50) / 2)
    ys, xs = np.mgrid[0:N, 0:N].astype(np.float32)
    px = ((xs + 0.5) / N * 2 - 1) * s
    py = (1 - (ys + 0.5) / N * 2) * s
    D = normalize(forward + px[..., None] * right + py[..., None] * up).reshape(-1, 3).astype(np.float32)

    best = np.full(len(D), np.inf, np.float32)
    which = np.full(len(D), -1, np.int32)
    normals = np.zeros((len(D), 3), np.float32)
    for k, (kind, args, _) in enumerate(scene["opaque"]):
        if kind == "rect":
            t, normal = hit_rect(O, D, *args)
        elif kind == "box":
            t, normal = hit_box(O, D, *args)
        else:
            t, normal = hit_cylinder(O, D, *args)
        closer = np.nonzero(t < best)[0]
        if len(closer):
            best[closer] = t[closer]
            which[closer] = k
            normals[closer] = normal(closer)

    image = np.full((len(D), 3), 0.9, np.float32)
    P = O + D * best[:, None]
    materials = [m for _, _, m in scene["opaque"]]
    for material in sorted(set(materials)):
        ids = [k for k, m in enumerate(materials) if m == material]
        idx = np.nonzero(np.isin(which, ids))[0]
        if len(idx):
            image[idx] = shade(material, P[idx], normals[idx], D[idx], scene)

    # Glass: tints what is behind it, reflects a soft room more at a slant, with a faint diagonal sheen.
    for axis, value, lo, hi in scene["glass"]:
        t, _ = hit_rect(O, D, axis, value, lo, hi)
        idx = np.nonzero(t < best)[0]
        if not len(idx):
            continue
        cos = np.abs(D[idx, axis])
        fresnel = 0.05 + 0.6 * (1 - cos) ** 5
        hit = O + D[idx] * t[idx, None]
        along = hit[:, 2] if axis == 0 else hit[:, 0]
        streak = np.exp(-(((along - hit[:, 1] * 0.35) % 900) - 250) ** 2 / (2 * 70 ** 2)) * 0.1
        reflection = (0.88 + 0.06 * D[idx, 1:2]) * np.array([1.0, 1.0, 1.02], np.float32)
        image[idx] = image[idx] * (1 - fresnel[:, None]) * np.array([0.95, 0.975, 0.97], np.float32) + reflection * fresnel[:, None] + streak[:, None]

    image = image.reshape(N, N, 3)
    # Gentle vignette and tone curve.
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / N - 0.5
    image *= (1 - 0.18 * (xx * xx + yy * yy) * 2)[..., None]
    image = np.clip(image, 0, None)
    image = image / (1 + 0.1 * image) * 1.08
    out = Image.fromarray((np.clip(image, 0, 1) ** (1 / 1.08) * 255).astype(np.uint8))
    return out.resize((RES, RES), Image.LANCZOS)


if __name__ == "__main__":
    for name in sys.argv[1:] or LAYOUTS:
        path = f"assets/images/shower/3d/{name}.jpg"
        render(name).save(path, quality=90, subsampling=0)
        print(path)
