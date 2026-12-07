"""Render the Shower Cubicle tiles for the Cutlist in 3D, in the style of the shop's sample photo (8 Dec 2026): slim
gold 16 × 35 frames, clear glass, warm onyx walls. One tile per layout, same 900 px square as the other Cutlist tiles.

The doors are hinged, not sliding: each door leaf has its own frame, turns on the post beside it, has a pull handle at
its free edge joined to a towel bar across the door (as in the shop's sample), and is drawn a little open, outwards,
so its swing reads at a glance (the shop asked for no hinges). Fixed panels
stand on a sill. Every tile uses the same light and room. Cubicles between two walls are seen almost straight on, so the panels read
left to right in the order of the layout's name; the L layouts are seen from the right, so the back fix shows.

A small ray tracer in numpy (no 3D software needed): axis-aligned walls, boxes and cylinders (turned about a hinge
for an open door), glass as thin planes that tint what is behind them and reflect a soft room, soft corner shading
and contact shadows on the floor. Rendered at 2x and downsampled.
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
POST = 22  # visible width of a fixed profile: wall post, mullion, header, sill
PROFILE = 35  # depth of a fixed profile
LEAF = 18  # visible width of a door leaf's profile
LEAF_DEPTH = 30
WING = 120  # the cubicle's walls stand this far in front of the glass
OPEN_ONE = np.radians(22)  # a single door, a little open
OPEN_PAIR = np.radians(18)  # each of a pair of doors

# Front panels left to right: (kind, width in mm, hinge side for a door). "back" is the depth of the back fix (the side
# panel of an L layout, at the right-hand end), or 0 for a cubicle between two walls.
LAYOUTS = {
    "door": {"front": [("door", 900, "left")], "back": 0},
    "double-door": {"front": [("door", 750, "left"), ("door", 750, "right")], "back": 0},
    "fix-door": {"front": [("fix", 650, None), ("door", 800, "right")], "back": 0},
    "fix-door-fix": {"front": [("fix", 550, None), ("door", 800, "left"), ("fix", 550, None)], "back": 0},
    # Turning on the post beside the fix, so the open door doesn't hide the fix from the side view.
    "l-fix-door": {"front": [("fix", 650, None), ("door", 800, "left")], "back": 900},
    "l-fix-door-door-fix": {"front": [("fix", 500, None), ("door", 650, "left"), ("door", 650, "right"), ("fix", 500, None)], "back": 900},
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
    """Warm white onyx with a few soft gold veins. Less detail on surfaces seen edge-on, where fine veins would break
    up into speckles."""
    u = u / scale + offset
    v = v / scale
    # Ridged noise draws crack-like lines: a few soft gold veins and a fine web of paler ones.
    big = 1 - np.abs(2 * fbm(u / 1100 + 3, v / 1100 - 5, 4) - 1)
    small = 1 - np.abs(2 * fbm(u / 380 - 11, v / 380 + 23, 4) - 1)
    vein = np.exp(-(1 - big) * 75)
    web = np.exp(-(1 - small) * 90)
    cloud = fbm(u / 1500 + 5, v / 1500 + 3)
    base = np.stack([0.985 - 0.025 * cloud, 0.968 - 0.035 * cloud, 0.935 - 0.055 * cloud], -1)
    gold = (np.clip(0.45 * vein, 0, 0.45) * detail)[..., None]
    pale = (np.clip(0.22 * web, 0, 0.22) * detail)[..., None]
    colour = base * (1 - gold) + np.array([0.83, 0.68, 0.50], np.float32) * gold
    return colour * (1 - pale) + np.array([0.87, 0.83, 0.77], np.float32) * pale


def normalize(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def turn(v, phi):
    """Turns about the vertical axis: +x towards +z for a positive angle."""
    c, s = np.cos(phi), np.sin(phi)
    out = np.array(v, np.float32, copy=True)
    out[..., 0] = v[..., 0] * c - v[..., 2] * s
    out[..., 2] = v[..., 0] * s + v[..., 2] * c
    return out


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


HIT = {"rect": hit_rect, "box": hit_box, "cyl": hit_cylinder}


# ---------- the scene ----------

def build(layout):
    """Walls, glass, frames and fittings for one layout. x runs left to right, y up, z towards the camera; the back
    wall is at z = 0 and the front glass at z = depth."""
    front = layout["front"]
    width = sum(w for _, w, _ in front)
    corner = layout["back"] > 0
    depth = layout["back"] if corner else 1000
    far = 2600
    opaque, glass, shadows = [], [], []

    def add(kind, args, material, rot=None):
        opaque.append((kind, args, material, rot))

    def box(lo, hi, material="gold", rot=None):
        add("box", (lo, hi), material, rot)

    def cylinder(axis, centre, radius, lo, hi, material="gold", rot=None):
        add("cyl", (axis, centre, radius, lo, hi), material, rot)

    # Room: floor, ceiling, back wall, far side walls, and the cubicle's own walls (both sides, or the left for an L).
    add("rect", (1, 0, (-far, 0), (width + far, depth + 5000)), "floor")
    add("rect", (1, H_ROOM, (-far, 0), (width + far, depth + 5000)), "ceiling")
    add("rect", (2, 0, (-far, 0), (width + far, H_ROOM)), "wall")
    add("rect", (0, -far, (0, 0), (H_ROOM, depth + 5000)), "wall")
    add("rect", (0, width + far, (0, 0), (H_ROOM, depth + 5000)), "wall")
    box((-far, 0, 0), (0, H_ROOM, depth + WING), "wall")
    if not corner:
        box((width, 0, 0), (width + far, H_ROOM, depth + WING), "wall")

    z, half = depth, PROFILE / 2
    # The front's fixed frame: a header across the top and a post at the walls and between panels.
    edges = np.cumsum([0] + [w for _, w, _ in front]).tolist()

    def post(i):
        if i == 0:
            return 0, POST
        if i == len(edges) - 1:
            return width - POST, width
        return edges[i] - POST / 2, edges[i] + POST / 2

    box((0, GLASS_TOP - POST, z - half), (width, GLASS_TOP, z + half))
    for i in range(len(edges)):
        a, b = post(i)
        box((a, 8, z - half), (b, GLASS_TOP - POST, z + half))
        shadows.append(((a, z), (b, z)))

    for k, (kind, _, hinge) in enumerate(front):
        x0, x1 = post(k)[1], post(k + 1)[0]
        if kind == "fix":
            box((x0, 8, z - half), (x1, 8 + POST, z + half))
            glass.append((2, z, (x0, 8 + POST), (x1, GLASS_TOP - POST), None))
            shadows.append(((x0, z), (x1, z)))
            continue
        # A door leaf, turning on the post beside it and open outwards about the post's outer face.
        a0, a1 = x0 + 3, x1 - 3
        y0, y1 = 14, GLASS_TOP - POST - 3
        hinge_x = a0 if hinge == "left" else a1
        pair = sum(1 for kind_, _, _ in front if kind_ == "door") == 2
        angle = OPEN_PAIR if pair else OPEN_ONE
        rot = (angle if hinge == "left" else -angle, hinge_x, z + LEAF_DEPTH / 2)
        hd = LEAF_DEPTH / 2
        box((a0, y0, z - hd), (a0 + LEAF, y1, z + hd), rot=rot)
        box((a1 - LEAF, y0, z - hd), (a1, y1, z + hd), rot=rot)
        box((a0, y1 - LEAF, z - hd), (a1, y1, z + hd), rot=rot)
        box((a0, y0, z - hd), (a1, y0 + LEAF, z + hd), rot=rot)
        glass.append((2, z, (a0 + LEAF / 2, y0 + LEAF / 2), (a1 - LEAF / 2, y1 - LEAF / 2), rot))
        # A short pull handle at the free edge, on the outside, joined to a towel bar running across the door towards
        # the turning edge, as in the shop's sample.
        free = a1 - 80 if hinge == "left" else a0 + 80
        out = z + hd + 44
        cylinder(1, (free, out), 12, 860, 1240, rot=rot)
        for y in (890, 1210):
            cylinder(2, (free, y), 8, z + hd, out, rot=rot)
        bar_end = free - (a1 - a0) * 0.6 if hinge == "left" else free + (a1 - a0) * 0.6
        cylinder(0, (1050, out), 10, min(free, bar_end), max(free, bar_end), rot=rot)
        cylinder(2, (bar_end, 1050), 8, z + hd, out, rot=rot)
        swing = turn(np.array([(a1 if hinge == "left" else a0) - hinge_x, 0, 0], np.float32), rot[0])
        shadows.append(((hinge_x, z), (hinge_x + swing[0], z + swing[2])))

    if corner:
        # The back fix: the side panel from the corner back to the wall, in line with the last post.
        xr = width - POST / 2
        box((xr - half, GLASS_TOP - POST, 0), (xr + half, GLASS_TOP, depth))
        box((xr - half, 8, 0), (xr + half, GLASS_TOP - POST, POST))
        box((xr - half, 8, POST), (xr + half, 8 + POST, depth - half))
        box((xr - half, 8, depth - half), (xr + half, GLASS_TOP, depth + half))
        glass.append((0, xr, (8 + POST, POST), (GLASS_TOP - POST, depth - half), None))
        shadows.append(((xr, 0), (xr, depth)))

    # Rain shower on the back wall.
    hx = min(width * 0.32, 520)
    cylinder(2, (hx, 2010), 13, 0, 330, "chrome")
    cylinder(1, (hx, 330), 115, 1975, 2000, "chrome")

    # Almost straight on between two walls, so the panels read left to right as named; from the right for an L, so the
    # back fix shows. Far enough back to fit the whole cubicle.
    target = np.array([width / 2, 1020, depth * 0.5], np.float32)
    dist = max(3200, width * 0.9 + 1650)
    azimuth = np.radians(28 if corner else 10)
    camera = target + np.array([dist * np.sin(azimuth), 340, dist * np.cos(azimuth)], np.float32)
    return {"opaque": opaque, "glass": glass, "shadows": shadows, "camera": camera, "target": target, "width": width, "depth": depth, "corner": corner}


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
        term = 1 - 0.22 * np.exp(-distance / 240)
        apply = distance > 3
        if region is not None:
            apply &= region
        ao = np.where(apply, ao * term, ao)
    return ao


def contact_shadow(P, scene):
    """Soft shadows on the floor along the frames, the sills and under each open door."""
    shade = np.ones(len(P), np.float32)
    point = P[:, [0, 2]]
    for start, end in scene["shadows"]:
        a, b = np.array(start, np.float32), np.array(end, np.float32)
        ab = b - a
        t = np.clip(((point - a) @ ab) / max(float(ab @ ab), 1e-6), 0, 1)
        d = np.linalg.norm(point - (a + t[:, None] * ab), axis=1)
        shade *= (1 - 0.32 * np.exp(-d / 70)) * (1 - 0.1 * np.exp(-d / 320))
    return shade


def lighting(P, n, scene):
    diffuse = np.clip(n @ KEY, 0, 1)
    lamp = np.array([scene["width"] / 2, H_ROOM - 60, scene["depth"] * 0.5], np.float32)
    to_lamp = lamp - P
    dist2 = (to_lamp ** 2).sum(1)
    lamp_term = np.clip((n * to_lamp).sum(1) / np.sqrt(dist2), 0, 1) * 1.8e6 / (dist2 + 1.5e6)
    return (0.62 + 0.2 * diffuse + 0.34 * lamp_term)[:, None]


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
        return colour * light * ao
    if material == "floor":
        colour = marble(x * 1.4 + 4000, z * 1.4, scale=1.4, detail=0.6 * np.clip(np.abs(D[:, 1]) / 0.2, 0, 1))
        # A linear drain along the back wall.
        drain = (x > width * 0.2) & (x < width * 0.8) & (z > 60) & (z < 125)
        slots = np.floor(x / 14) % 2 == 0
        colour = np.where(drain[:, None], np.where(slots[:, None], 0.45, 0.64) * np.array([1, 1, 1.03], np.float32), colour)
        return colour * light * ao * contact_shadow(P, scene)[:, None]
    if material == "ceiling":
        colour = np.full((len(P), 3), 0.95, np.float32)
        for sx, sz in [(width / 2, depth / 2), (width / 2, depth + 1500)]:
            d2 = (x - sx) ** 2 + (z - sz) ** 2
            colour = np.where((d2 < 70 ** 2)[:, None], 1.6, colour)
            colour = colour + (np.exp(-d2 / (260 ** 2)) * 0.12)[:, None]
        return colour * (0.62 + 0.2 * ao)
    view = -D
    if material == "gold":
        albedo = np.array([0.84, 0.64, 0.40], np.float32)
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

    # Rays in each open door's own frame, so the door can be traced as if it were shut.
    frames = {}

    def local(rot):
        if rot is None:
            return O, D
        if rot not in frames:
            phi, px_, pz_ = rot
            pivot = np.array([px_, 0, pz_], np.float32)
            frames[rot] = (pivot + turn(O - pivot, -phi), turn(D, -phi))
        return frames[rot]

    best = np.full(len(D), np.inf, np.float32)
    which = np.full(len(D), -1, np.int32)
    normals = np.zeros((len(D), 3), np.float32)
    for k, (kind, args, _, rot) in enumerate(scene["opaque"]):
        o, d = local(rot)
        t, normal = HIT[kind](o, d, *args)
        closer = np.nonzero(t < best)[0]
        if len(closer):
            best[closer] = t[closer]
            which[closer] = k
            normals[closer] = normal(closer) if rot is None else turn(normal(closer), rot[0])

    image = np.full((len(D), 3), 0.9, np.float32)
    P = O + D * best[:, None]
    materials = [m for _, _, m, _ in scene["opaque"]]
    for material in sorted(set(materials)):
        ids = [k for k, m in enumerate(materials) if m == material]
        idx = np.nonzero(np.isin(which, ids))[0]
        if len(idx):
            image[idx] = shade(material, P[idx], normals[idx], D[idx], scene)

    # Glass: tints what is behind it, reflects a soft room more at a slant, with a faint diagonal sheen.
    for axis, value, lo, hi, rot in scene["glass"]:
        o, d = local(rot)
        t, _ = hit_rect(o, d, axis, value, lo, hi)
        idx = np.nonzero(t < best)[0]
        if not len(idx):
            continue
        cos = np.abs(d[idx, axis])
        fresnel = 0.05 + 0.6 * (1 - cos) ** 5
        hit = o + d[idx] * t[idx, None]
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
        path = f"assets/images/shower/hinged/{name}.jpg"
        render(name).save(path, quality=90, subsampling=0)
        print(path)
