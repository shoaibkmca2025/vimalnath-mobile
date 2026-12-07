"""Render the Shower Enclosure tiles for the Cutlist (8 Dec 2026): premium 3D product renders of the shop's slim
gold-framed enclosures (not frameless) in a white marble bathroom, one per layout.

Every tile has the same front three-quarter view from the right (two-point perspective, so uprights stay upright),
the same room and the same warm ceiling light, framed so the enclosure fills most of the picture:
  - slim brushed champagne-gold frames round every pane; clear glass;
  - fixed panels stand in a gold sill; each door has its own gold frame inside its opening, a long gold pull handle at
    its free edge joined to a towel bar, and no hinges shown; doors are shown shut;
  - Door, Double Door, Fix + Door and Fix + Door + Fix stand between two walls, panels left to right as named;
  - L Type: a fix and the door from the left wall, and the back fix from the end of the door back to the wall;
  - T Type: fix, door, door, fix from wall to wall, and the back fix from between the two doors back to the wall,
    an upside-down T making two compartments, each with its own shower.
The room: white Calacatta-style marble slabs (book-matched), light large-format floor tiles, recessed warm
downlights washing the walls, a gold rain shower and mixer in each compartment, and a gold linear drain.

A small ray tracer in numpy (no 3D software or online service): boxes, cylinders and planes; glass as thin panes that
tint what is behind them and reflect a soft room; soft corner shading and contact shadows. Rendered at 2x, then
downsampled and saved as WebP for Android, iOS and the web.
Run from the repo root: python scripts/render_shower_enclosure.py [name ...]
"""
import math
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "assets", "images", "shower")

RES = 900
SS = 2
N = RES * SS
H_ROOM = 3000  # floor to ceiling, mm
GLASS_TOP = 2000  # top of the frame
POST = 20  # visible width of a fixed profile: wall post, mullion, header
PROFILE = 30  # its depth
HALF = PROFILE / 2
SILL = 22  # a fixed panel's bottom profile
LEAF = 18  # visible width of a door's own frame
LEAF_DEPTH = 24
GAP = 4  # between a door's frame and the opening
PARTITION = 110  # the wall at the right-hand end of an enclosure between two walls

# Front panels left to right as (kind, width in mm, hinge side of a door). "back": where the back fix starts, "end"
# (L) or "middle" (T); "depth": front glass to back wall.
LAYOUTS = {
    "door": {"file": "shower_door_01.webp", "front": [("door", 900, "left")], "back": None, "depth": 900},
    "double-door": {"file": "shower_double_door_02.webp", "front": [("door", 750, "left"), ("door", 750, "right")], "back": None, "depth": 900},
    # Turning on the wall post, the handle beside the fix.
    "fix-door": {"file": "shower_fix_door_03.webp", "front": [("fix", 650, None), ("door", 800, "right")], "back": None, "depth": 900},
    "fix-door-fix": {"file": "shower_fix_door_fix_04.webp", "front": [("fix", 550, None), ("door", 800, "left"), ("fix", 550, None)], "back": None, "depth": 900},
    # Turning on the post beside the fix, closing on the corner where the back fix starts.
    "l-type": {"file": "shower_l_type_05.webp", "front": [("fix", 700, None), ("door", 800, "left")], "back": "end", "depth": 900},
    # Each door turns on the post beside its fix and closes on the back fix between them.
    "t-type": {
        "file": "shower_t_type_06.webp",
        "front": [("fix", 550, None), ("door", 650, "left"), ("door", 650, "right"), ("fix", 550, None)],
        "back": "middle",
        "depth": 1000,
    },
}

AZIMUTH = math.radians(38)  # the camera stands this far round to the right of straight on
ELEVATION = math.radians(20)  # and this far above the enclosure's middle, looking level
TAN_HALF = 0.37  # half the picture's width seen through the lens (about a 50 mm lens on a full frame)
MARGIN = 0.86  # the enclosure fills this much of the picture

LAMP = np.array([1.0, 0.89, 0.74], np.float32)  # warm white downlights
AMBIENT = np.array([0.99, 0.965, 0.93], np.float32)

rng = np.random.default_rng(11)
GRID = rng.random((256, 256)).astype(np.float32)


# ---------- noise and materials ----------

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


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


SLAB = 1200  # marble slabs, floor to ceiling, book-matched in pairs


def marble(u, v, seed, detail=1.0):
    """White Calacatta-style marble: a warm white ground with soft clouds, a few bold grey-taupe veins that wander and
    fade, and a web of fine ones. u runs across the wall, v up it, both in mm. Slabs are book-matched: each pair mirrors
    across its joint, and every pair has its own stone."""
    slab = np.floor(u / SLAB)
    local = u - slab * SLAB
    mirrored = np.where(slab % 2 == 1, SLAB - local, local)
    pair = np.floor(slab / 2)
    s = seed * 31.7 + pair * 13.1
    x, y = mirrored, v
    warp = fbm(x / 1100 + s, y / 1100 - s, 5)
    warp2 = fbm(x / 380 - 3.3 + s, y / 380 + 7.7, 4)
    t = (x * 0.35 + y * 0.94) / 950 + 1.35 * warp + 0.32 * warp2
    sharp = 10 + 22 * fbm(x / 600 + s + 2, y / 600 - 8, 3)  # veins swell and thin along their length
    bold = (1 - np.abs(np.sin(t * np.pi))) ** sharp
    fade = smoothstep(0.36, 0.62, fbm(x / 1500 + s + 9, y / 1500 - 4, 3))
    t2 = (x * 0.62 + y * 0.78) / 330 + 1.1 * fbm(x / 520 + s + 5, y / 520 - 2, 4) + 0.25 * fbm(x / 120 + s, y / 120, 3)
    fine = (1 - np.abs(np.sin(t2 * np.pi))) ** 46 * smoothstep(0.4, 0.7, fbm(x / 900 - s, y / 900 + 6, 3))
    cloud = fbm(x / 1300 + s - 4, y / 1300 + 2, 4)
    ground = np.stack([0.975 - 0.03 * cloud, 0.955 - 0.035 * cloud, 0.915 - 0.045 * cloud], -1)
    tone = fbm(x / 2000 + s + 1, y / 2000, 2)[..., None]
    vein_colour = np.array([0.56, 0.53, 0.50], np.float32) * (1 - tone) + np.array([0.74, 0.63, 0.48], np.float32) * tone
    bold_amount = (0.85 * bold * (0.25 + 0.75 * fade) * detail)[..., None]
    fine_amount = (0.35 * fine * detail)[..., None]
    colour = ground * (1 - bold_amount) + vein_colour * bold_amount
    colour = colour * (1 - fine_amount) + np.array([0.72, 0.70, 0.68], np.float32) * fine_amount
    # The joint between slabs: a hairline.
    joint = np.minimum(local, SLAB - local)
    return colour * (1 - 0.18 * np.exp(-((joint / 1.6) ** 2)))[..., None]


TILE = 900  # floor tiles, mm


def floor_tiles(x, z, detail=1.0):
    """Light warm-grey porcelain in 900 mm squares, a faint stone texture and fine pale grout."""
    shade = fbm(x / 700 + 40, z / 700 - 20, 4)
    speck = vnoise(x / 9, z / 9)
    tile_tone = vnoise(np.floor(x / TILE) * 3.1 + 0.5, np.floor(z / TILE) * 2.7 + 0.5)
    base = 0.83 + 0.025 * shade + 0.012 * tile_tone + 0.012 * (speck - 0.5) * detail
    colour = np.stack([base * 1.0, base * 0.985, base * 0.955], -1)
    gx = np.abs(((x + TILE / 2) % TILE) - TILE / 2)
    gz = np.abs(((z + TILE / 2) % TILE) - TILE / 2)
    grout = np.exp(-((np.minimum(gx, gz) / 1.4) ** 2)) * detail
    return colour * (1 - 0.12 * grout)[..., None]


def normalize(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


KEY_DIR = np.array([0.35, 0.42, 0.84], np.float32) / np.linalg.norm([0.35, 0.42, 0.84])


def env(R):
    """The soft room seen in a reflection: bright warm ceiling above, marble walls, the floor below, a broad soft light
    over the camera's shoulder and the darker far side of the room, so each face of a profile catches it differently."""
    up = np.clip(R[:, 1], -1, 1)[:, None]
    wall = np.array([0.80, 0.77, 0.73], np.float32)
    ceiling = np.array([1.1, 1.04, 0.95], np.float32)
    floor = np.array([0.62, 0.59, 0.55], np.float32)
    colour = np.where(up > 0, wall * (1 - up) + ceiling * up, wall * (1 + up) + floor * (-up))
    key = np.clip(R @ KEY_DIR, 0, 1)
    soft = (key ** 6 * 0.55 + key ** 40 * 0.6)[:, None]
    dark = (np.clip(-R[:, 0], 0, 1) ** 2 * 0.28)[:, None]
    return colour * (1 - dark) + soft * np.array([1.0, 0.96, 0.9], np.float32)


# ---------- geometry: each returns (t, normals(local idx)) for rays D from origin O ----------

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
    t1, t2 = (np.array(lo, np.float32) - O) * inv, (np.array(hi, np.float32) - O) * inv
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


def bounds(prim):
    """The primitive's axis-aligned bounding box, for culling rays that can't reach it."""
    kind = prim["kind"]
    if kind == "box":
        return np.array(prim["lo"], np.float32), np.array(prim["hi"], np.float32)
    if kind == "rect":
        axis, value, lo, hi = prim["axis"], prim["value"], prim["lo"], prim["hi"]
        others = [i for i in range(3) if i != axis]
        a, b = np.zeros(3, np.float32), np.zeros(3, np.float32)
        a[axis] = b[axis] = value
        a[others[0]], b[others[0]] = lo[0], hi[0]
        a[others[1]], b[others[1]] = lo[1], hi[1]
        return a, b
    axis, (c1, c2), r, lo, hi = prim["axis"], prim["centre"], prim["radius"], prim["lo"], prim["hi"]
    others = [i for i in range(3) if i != axis]
    a, b = np.zeros(3, np.float32), np.zeros(3, np.float32)
    a[axis], b[axis] = lo, hi
    a[others[0]], b[others[0]] = c1 - r, c1 + r
    a[others[1]], b[others[1]] = c2 - r, c2 + r
    return a, b


def hit(prim, O, D):
    kind = prim["kind"]
    if kind == "box":
        return hit_box(O, D, prim["lo"], prim["hi"])
    if kind == "rect":
        return hit_rect(O, D, prim["axis"], prim["value"], prim["lo"], prim["hi"])
    return hit_cylinder(O, D, prim["axis"], prim["centre"], prim["radius"], prim["lo"], prim["hi"])


# ---------- the scene ----------

def build(layout):
    """Room, frames, glass and fittings for one layout. x runs left to right, y up, z towards the camera; the back
    wall is at z = 0, the left wall at x = 0 and the front glass at z = depth."""
    front = layout["front"]
    width = sum(w for _, w, _ in front)
    depth = layout["depth"]
    back = layout["back"]
    between_walls = back != "end"
    z = depth
    opaque, glass, shadows = [], [], []

    def box(lo, hi, material="gold"):
        lo, hi = np.array(lo, np.float32), np.array(hi, np.float32)
        opaque.append({"kind": "box", "lo": lo, "hi": hi, "material": material, "grain": int(np.argmax(hi - lo))})

    def cylinder(axis, centre, radius, lo, hi, material="gold"):
        opaque.append({"kind": "cyl", "axis": axis, "centre": centre, "radius": radius, "lo": lo, "hi": hi, "material": material, "grain": axis})

    def rect(axis, value, lo, hi, material):
        opaque.append({"kind": "rect", "axis": axis, "value": value, "lo": lo, "hi": hi, "material": material, "grain": 0})

    # Room: floor, ceiling, back wall, the left wall, a far right wall, and a wall at the right-hand end of an
    # enclosure between two walls.
    far = width + 5000
    rect(1, 0, (-10, -10), (far, depth + 9000), "floor")
    rect(1, H_ROOM, (-10, -10), (far, depth + 9000), "ceiling")
    rect(2, 0, (-10, 0), (far, H_ROOM), "wall")
    rect(0, 0, (0, -10), (H_ROOM, depth + 9000), "wall")
    rect(0, far, (0, -10), (H_ROOM, depth + 9000), "wall")
    if between_walls:
        box((width, 0, 0), (width + PARTITION, H_ROOM, z + HALF), "wall")

    edges = np.cumsum([0] + [w for _, w, _ in front]).tolist()

    def post(i):
        if i == 0:
            return 0, POST
        if i == len(edges) - 1:
            return width - POST, width
        return edges[i] - POST / 2, edges[i] + POST / 2

    # The front's frame: a header across the top, a post at each wall and one between each two panels.
    box((0, GLASS_TOP - POST, z - HALF), (width, GLASS_TOP, z + HALF))
    for i in range(len(edges)):
        a, b = post(i)
        box((a, 0, z - HALF), (b, GLASS_TOP - POST, z + HALF))
    shadows.append(((0, z), (width, z), 1.0))

    handles = []
    for k, (kind, _, hinge) in enumerate(front):
        x0, x1 = post(k)[1], post(k + 1)[0]
        if kind == "fix":
            box((x0, 0, z - HALF), (x1, SILL, z + HALF))
            glass.append({"axis": 2, "value": z, "lo": (x0, SILL), "hi": (x1, GLASS_TOP - POST)})
            continue
        # A door in its own frame, a hairline inside the opening, clear of the floor.
        a0, a1 = x0 + GAP, x1 - GAP
        y0, y1 = 12, GLASS_TOP - POST - GAP
        hd = LEAF_DEPTH / 2
        box((a0, y0, z - hd), (a0 + LEAF, y1, z + hd))
        box((a1 - LEAF, y0, z - hd), (a1, y1, z + hd))
        box((a0, y1 - LEAF, z - hd), (a1, y1, z + hd))
        box((a0, y0, z - hd), (a1, y0 + LEAF, z + hd))
        glass.append({"axis": 2, "value": z, "lo": (a0 + LEAF / 2, y0 + LEAF / 2), "hi": (a1 - LEAF / 2, y1 - LEAF / 2)})
        # A long pull handle at the free edge, on the outside, joined to a towel bar running across the door towards
        # the hinge side.
        free = a1 - 120 if hinge == "left" else a0 + 120
        out = z + hd + 48
        cylinder(1, (free, out), 11, 780, 1320)
        for y in (830, 1270):
            cylinder(2, (free, y), 7, z + hd, out)
        bar_end = free - (a1 - a0) * 0.58 if hinge == "left" else free + (a1 - a0) * 0.58
        cylinder(0, (1050, out), 9.5, min(free, bar_end), max(free, bar_end))
        cylinder(2, (bar_end, 1050), 7, z + hd, out)
        handles.append(((min(free, bar_end), out), (max(free, bar_end), out)))

    # The back fix, framed like the front: from the end of the door (L) or from between the doors (T) back to the wall.
    if back:
        xb = width - POST / 2 if back == "end" else edges[len(front) // 2]
        box((xb - HALF, GLASS_TOP - POST, 0), (xb + HALF, GLASS_TOP, z - HALF))
        box((xb - HALF, 0, 0), (xb + HALF, GLASS_TOP - POST, POST))
        box((xb - HALF, 0, POST), (xb + HALF, SILL, z - HALF))
        glass.append({"axis": 0, "value": xb, "lo": (SILL, POST), "hi": (GLASS_TOP - POST, z - HALF)})
        shadows.append(((xb, 0), (xb, z), 1.0))

    # A shower in each compartment: rain head on an arm from the back wall, a mixer below, a linear drain.
    if back == "middle":
        rooms = [(0, edges[2]), (edges[2], width)]
    else:
        rooms = [(0, width)]
    lamps = []
    drains = []
    for r0, r1 in rooms:
        cx = (r0 + r1) / 2
        cylinder(2, (cx, 2180), 11, 0, 380)
        cylinder(1, (cx, 380), 13, 2120, 2180)
        cylinder(1, (cx, 380), 125, 2104, 2122)
        cylinder(2, (cx, 1120), 62, 0, 12)
        cylinder(2, (cx, 1120), 9, 12, 70)
        cylinder(0, (1120, 70), 7, cx - 2, cx + 70)
        drains.append((r0 + 90, r1 - 90))
        lamps.append((np.array([cx, H_ROOM - 2, 330], np.float32), 2.3, (50, 26)))
    # Downlights over the room in front of the enclosure.
    count = max(1, round(width / 1100))
    for i in range(count):
        lamps.append((np.array([width * (i + 0.5) / count, H_ROOM - 2, z + 1150], np.float32), 2.1, (62, 20)))
    if not between_walls:
        lamps.append((np.array([width + 900, H_ROOM - 2, z * 0.5], np.float32), 2.1, (62, 20)))

    # What the camera frames: the enclosure (with its back fix), handles included.
    z_min = 0 if back else z - HALF
    box_lo = np.array([0, 0, z_min], np.float32)
    box_hi = np.array([width + (0 if back else 0), GLASS_TOP, z + 80], np.float32)
    return {
        "opaque": opaque,
        "glass": glass,
        "shadows": shadows,
        "handles": handles,
        "lamps": lamps,
        "drains": drains,
        "width": width,
        "depth": depth,
        "between_walls": between_walls,
        "frame": (box_lo, box_hi),
    }


# ---------- camera ----------

def camera_for(scene):
    """Same angle for every layout; the distance gives about a 50 mm lens, and the lens is shifted so the enclosure
    sits in the middle with uprights kept upright."""
    lo, hi = scene["frame"]
    corners = np.array([[x, y, zz] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for zz in (lo[2], hi[2])], np.float32)
    target = (lo + hi) / 2
    heading = np.array([math.sin(AZIMUTH), 0, math.cos(AZIMUTH)], np.float32)
    forward = -heading
    right = normalize(np.cross(forward, np.array([0, 1, 0], np.float32)))
    up = np.array([0, 1, 0], np.float32)

    def project(dist):
        eye = target + heading * dist * math.cos(ELEVATION) + up * dist * math.sin(ELEVATION)
        rel = corners - eye
        zc = rel @ forward
        return eye, rel @ right / zc, rel @ up / zc

    lo_d, hi_d = 1500.0, 30000.0
    for _ in range(60):
        mid = (lo_d + hi_d) / 2
        _, xs, ys = project(mid)
        half = max(xs.max() - xs.min(), ys.max() - ys.min()) / 2
        if half / MARGIN > TAN_HALF:
            lo_d = mid
        else:
            hi_d = mid
    eye, xs, ys = project(hi_d)
    centre = np.array([(xs.max() + xs.min()) / 2, (ys.max() + ys.min()) / 2], np.float32)
    scale = max(xs.max() - xs.min(), ys.max() - ys.min()) / 2 / MARGIN
    return {"eye": eye.astype(np.float32), "forward": forward, "right": right, "up": up, "centre": centre, "scale": scale}


def screen_rect(prim, cam):
    """The pixels a primitive can cover, from its bounding box; everything when part of it is behind the camera."""
    lo, hi = bounds(prim)
    corners = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])], np.float32)
    rel = corners - cam["eye"]
    zc = rel @ cam["forward"]
    if (zc < 1).any():
        return 0, N, 0, N
    u = ((rel @ cam["right"]) / zc - cam["centre"][0]) / cam["scale"]
    v = ((rel @ cam["up"]) / zc - cam["centre"][1]) / cam["scale"]
    x0 = int(np.floor((u.min() + 1) / 2 * N)) - 2
    x1 = int(np.ceil((u.max() + 1) / 2 * N)) + 2
    y0 = int(np.floor((1 - v.max()) / 2 * N)) - 2
    y1 = int(np.ceil((1 - v.min()) / 2 * N)) + 2
    return max(0, y0), min(N, y1), max(0, x0), min(N, x1)


# ---------- shading ----------

def occlusion(P, scene):
    """Soft darkening into corners: walls, floor and ceiling, and round the wall at the end of the enclosure."""
    width, depth = scene["width"], scene["depth"]
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    planes = [(y, None, 0.34, 240), (H_ROOM - y, None, 0.2, 260), (z, None, 0.3, 300), (x, x >= 0, 0.3, 300)]
    if scene["between_walls"]:
        wall_end = depth + HALF
        planes += [
            (width - x, (x <= width) & (z < wall_end), 0.24, 240),
            (x - width - PARTITION, (x >= width + PARTITION) & (z < wall_end), 0.24, 240),
            (z - wall_end, (z >= wall_end) & (x > width - 200) & (x < width + PARTITION + 200), 0.12, 120),
        ]
    ao = np.ones(len(P), np.float32)
    for distance, region, strength, reach in planes:
        distance = np.abs(distance)
        term = 1 - strength * np.exp(-distance / reach)
        apply = distance > 2
        if region is not None:
            apply &= region
        ao = np.where(apply, ao * term, ao)
    return ao


def contact_shadow(P, scene):
    """Soft shadows on the floor along the frames and under the handles."""
    shade = np.ones(len(P), np.float32)
    point = P[:, [0, 2]]
    segments = [(a, b, s, 55, 0.42) for a, b, s in scene["shadows"]] + [(a, b, 1.0, 140, 0.1) for a, b in scene["handles"]]
    for start, end, strength, reach, amount in segments:
        a, b = np.array(start, np.float32), np.array(end, np.float32)
        ab = b - a
        t = np.clip(((point - a) @ ab) / max(float(ab @ ab), 1e-6), 0, 1)
        d = np.linalg.norm(point - (a + t[:, None] * ab), axis=1)
        shade *= (1 - amount * strength * np.exp(-d / reach)) * (1 - 0.08 * strength * np.exp(-d / 420))
    return shade


def lights(P, n, view, scene, shininess=0.0):
    """Warm downlights (each a wide cone, so they wash the walls in soft scallops) and the room's ambient light.
    Returns the light falling on each point, and a specular term for metal."""
    E = np.tile(AMBIENT * 0.66, (len(P), 1))
    spec = np.zeros(len(P), np.float32)
    for position, power, (outer, inner) in scene["lamps"]:
        L = position - P
        d2 = (L ** 2).sum(1) / 1e6  # m²
        Ld = L / np.sqrt(d2 * 1e6)[:, None]
        spot = smoothstep(math.cos(math.radians(outer)), math.cos(math.radians(inner)), Ld[:, 1])
        fall = power * spot / (d2 + 0.35)
        E += LAMP * (np.clip((n * Ld).sum(1), 0, 1) * fall)[:, None]
        if shininess:
            h = normalize(Ld + view)
            spec += np.clip((n * h).sum(1), 0, 1) ** shininess * fall
    return E, spec


def shade(material, P, n, D, grain, scene):
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    view = -D
    ao = occlusion(P, scene)[:, None]
    if material == "wall":
        side = np.abs(n[:, 0]) > 0.5
        u = np.where(side, z, x)
        seed = np.where(side, np.where(x > scene["width"] / 2, 3.0, 2.0), np.where(np.abs(n[:, 1]) > 0.5, 5.0, 1.0))
        edge_on = np.clip(np.abs((n * D).sum(1)) / 0.3, 0, 1)
        colour = marble(u, y, seed, detail=edge_on)
        E, spec = lights(P, n, view, scene, shininess=24)
        # Polished stone: a faint sheen of the lights.
        return colour * E * ao + (0.05 * spec)[:, None] * LAMP
    if material == "floor":
        detail = np.clip(np.abs(D[:, 1]) / 0.15, 0, 1)
        colour = floor_tiles(x, z, detail)
        for d0, d1 in scene["drains"]:
            drain = (x > d0) & (x < d1) & (z > 70) & (z < 140)
            slot = (np.floor(x / 12) % 2 == 0) & (z > 82) & (z < 128)
            gold = np.where(slot[:, None], np.array([0.42, 0.34, 0.22], np.float32), np.array([0.80, 0.66, 0.45], np.float32))
            colour = np.where(drain[:, None], gold, colour)
        E, spec = lights(P, n, view, scene, shininess=40)
        return colour * E * ao * contact_shadow(P, scene)[:, None] + (0.06 * spec)[:, None] * LAMP
    if material == "ceiling":
        colour = np.full((len(P), 3), 0.9, np.float32) * AMBIENT
        for position, _, _ in scene["lamps"]:
            d2 = (x - position[0]) ** 2 + (z - position[2]) ** 2
            ring = (d2 < 52 ** 2) & (d2 > 40 ** 2)
            colour = np.where((d2 <= 40 ** 2)[:, None], np.array([1.9, 1.75, 1.5], np.float32), colour)
            colour = np.where(ring[:, None], 0.8, colour)
            colour = colour + (np.exp(-d2 / (300 ** 2)) * 0.14)[:, None] * LAMP
        return colour * (0.7 + 0.3 * ao)
    if material == "gold":
        # Brushed champagne gold: mostly a warm reflection of the room, a fine grain along the profile, soft highlights.
        albedo = np.array([0.86, 0.71, 0.47], np.float32)
        R = D - 2 * (D * n).sum(1, keepdims=True) * n
        E, spec = lights(P, n, view, scene, shininess=70)
        along = np.take_along_axis(P, grain[:, None], 1)[:, 0]
        across = P.sum(1) - along
        brushed = 1 + 0.09 * (vnoise(across / 0.6, along / 70) - 0.5)
        colour = albedo * (0.12 * E + 0.72 * env(R)) * brushed[:, None]
        return colour * (0.6 + 0.4 * ao) + (0.5 * spec)[:, None] * np.array([1.0, 0.9, 0.72], np.float32)
    raise ValueError(material)


def render(name):
    scene = build(LAYOUTS[name])
    cam = camera_for(scene)
    O = cam["eye"]
    ys, xs = np.mgrid[0:N, 0:N].astype(np.float32)
    u = (xs + 0.5) / N * 2 - 1
    v = 1 - (ys + 0.5) / N * 2
    sx = cam["centre"][0] + u * cam["scale"]
    sy = cam["centre"][1] + v * cam["scale"]
    D = normalize(cam["forward"] + sx[..., None] * cam["right"] + sy[..., None] * cam["up"]).reshape(-1, 3).astype(np.float32)
    pixels = np.arange(N * N).reshape(N, N)

    best = np.full(len(D), np.inf, np.float32)
    which = np.full(len(D), -1, np.int32)
    normals = np.zeros((len(D), 3), np.float32)
    for k, prim in enumerate(scene["opaque"]):
        y0, y1, x0, x1 = screen_rect(prim, cam)
        if y1 <= y0 or x1 <= x0:
            continue
        idx = pixels[y0:y1, x0:x1].ravel()
        t, normal = hit(prim, O, D[idx])
        closer = np.nonzero(t < best[idx])[0]
        if len(closer):
            g = idx[closer]
            best[g] = t[closer]
            which[g] = k
            normals[g] = normal(closer)

    image = np.full((len(D), 3), 0.9, np.float32)
    P = O + D * best[:, None]
    materials = [prim["material"] for prim in scene["opaque"]]
    grains = np.array([prim["grain"] for prim in scene["opaque"]], np.int64)
    for material in sorted(set(materials)):
        ids = [k for k, m in enumerate(materials) if m == material]
        idx = np.nonzero(np.isin(which, ids))[0]
        if len(idx):
            image[idx] = shade(material, P[idx], normals[idx], D[idx], grains[which[idx]], scene)

    # Glass, furthest first: a faint green-grey tint on what is behind it, a soft reflection of the room that grows at a
    # slant, and a gentle diagonal sheen, so it reads as glass and stays clear.
    def distance(pane):
        centre = np.zeros(3, np.float32)
        others = [i for i in range(3) if i != pane["axis"]]
        centre[pane["axis"]] = pane["value"]
        centre[others[0]] = (pane["lo"][0] + pane["hi"][0]) / 2
        centre[others[1]] = (pane["lo"][1] + pane["hi"][1]) / 2
        return float(np.linalg.norm(centre - O))

    for pane in sorted(scene["glass"], key=distance, reverse=True):
        prim = {"kind": "rect", **pane}
        y0, y1, x0, x1 = screen_rect(prim, cam)
        if y1 <= y0 or x1 <= x0:
            continue
        idx = pixels[y0:y1, x0:x1].ravel()
        t, normal = hit_rect(O, D[idx], pane["axis"], pane["value"], pane["lo"], pane["hi"])
        local = np.nonzero(t < best[idx])[0]
        if not len(local):
            continue
        g = idx[local]
        d = D[g]
        n = normal(local)
        cos = np.abs(d[:, pane["axis"]])
        fresnel = (0.07 + 0.93 * (1 - cos) ** 4)[:, None]
        R = d - 2 * (d * n).sum(1, keepdims=True) * n
        hit_point = O + d * t[local, None]
        along = hit_point[:, 2] if pane["axis"] == 0 else hit_point[:, 0]
        band = ((along * 0.8 - hit_point[:, 1] * 0.45) % 1700) - 520
        sheen = (0.075 * np.exp(-(band ** 2) / (2 * 170 ** 2)) + 0.04 * np.exp(-((band - 360) ** 2) / (2 * 55 ** 2)))[:, None]
        # Seen at a slant the light crosses more glass, so the green-grey tint deepens: a panel seen edge-on reads.
        tint = np.array([0.94, 0.956, 0.95], np.float32) ** (1 / np.maximum(cos, 0.2))[:, None] ** 0.9
        image[g] = image[g] * tint * (1 - fresnel) + env(R) * fresnel + sheen * np.array([1.0, 0.99, 0.96], np.float32)

    image = image.reshape(N, N, 3)
    # Exposure, a soft filmic curve and a very light vignette.
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / N - 0.5
    image *= (1 - 0.14 * (xx * xx + yy * yy) * 2)[..., None]
    image = np.clip(image * 1.0, 0, None)
    image = image * (1 + image / 6.0) / (1 + image)
    image = np.clip(image * 1.68, 0, 1) ** (1 / 1.04)
    image = image * 0.68 + (3 * image ** 2 - 2 * image ** 3) * 0.32
    out = Image.fromarray((image * 255 + 0.5).astype(np.uint8))
    return out.resize((RES, RES), Image.LANCZOS)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name in sys.argv[1:] or LAYOUTS:
        path = os.path.join(OUT, LAYOUTS[name]["file"])
        render(name).save(path, "WEBP", quality=86, method=6)
        print(os.path.relpath(path, ROOT), f"{os.path.getsize(path) // 1024} KB")
