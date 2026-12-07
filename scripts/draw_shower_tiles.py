"""Draw the Shower Cubicle tiles for the Cutlist, in the same flat style as the Sliding and Folding tiles (8 Dec 2026).

Each tile shows the front of the cubicle to scale, so every fix and door is its real width and all doors are the same
height: navy frame, light blue glass with a soft glare, an F on every fixed panel. A door has its own frame inside the
opening, a pull handle joined to a towel bar, and the dashed V that marks a hinged door on a drawing (its point is on
the hinge side); the hinges themselves aren't drawn. An L type also shows its back fix going back from the end of
the door (a T type's is hidden behind the glass, so the plan shows it).

Below is the plan, seen from above with the back wall at the top: walls in grey-blue, fixes in navy, each door in blue,
opened outwards on its hinge with the arc of its swing.
  alcove: front glass from wall to wall.
  l: front glass from the left wall; the back fix runs from the end of the door back to the wall.
  t: front glass from wall to wall; the back fix runs from between the two doors back to the wall (an upside-down T),
     making two compartments, each with a fix and a door.

Same palette and background as the other Cutlist tiles. Drawn at 3x and downsampled.
Run from the repo root: python scripts/draw_shower_tiles.py [name ...]
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
FONT = os.path.join(ROOT, "node_modules", "@expo-google-fonts", "space-grotesk", "700Bold", "SpaceGrotesk_700Bold.ttf")
OUT = os.path.join(ROOT, "assets", "images", "shower", "tiles")

SIZE = 900
S = 3  # supersampling
NAVY = (21, 35, 70)
GLASS = (213, 229, 255)
GLASS_BACK = (190, 210, 246)  # a panel going back, as on the folding tiles
SHINE = (236, 243, 255)
BLUE = (37, 99, 235)
SWING = (118, 152, 230)  # the dashed V and the swing arc
WALL = (160, 180, 222)
TOP, BOTTOM = (228, 238, 255), (212, 224, 248)

GLASS_HEIGHT = 2050  # mm
SCALE = 0.24  # px per mm in the elevation
PLAN_SCALE = SCALE * 0.6
BAR = 12  # outer frame: header, sill, wall posts
MULLION = 10  # post between two panels
LEAF = 7  # a door's own frame
GAP = 4  # between a door and the frame around it
RECEDE = 0.5 * math.cos(math.radians(45))  # depth drawn at half scale, going up and to the right
OPEN = math.radians(30)  # doors in the plan
PLAN_GAP = 54  # between the elevation and the plan
WALL_THICKNESS = 12
PLAN_LINE = 8

# Front panels left to right: (kind, width in mm, hinge side for a door).
LAYOUTS = {
    "door": {"front": [("door", 900, "left")], "shape": "alcove", "depth": 900},
    "double-door": {"front": [("door", 750, "left"), ("door", 750, "right")], "shape": "alcove", "depth": 900},
    "fix-door": {"front": [("fix", 650, None), ("door", 800, "right")], "shape": "alcove", "depth": 900},
    "fix-door-fix": {"front": [("fix", 550, None), ("door", 800, "left"), ("fix", 550, None)], "shape": "alcove", "depth": 900},
    # The door turns on the post beside the fix and closes on the back fix.
    "l-type": {"front": [("fix", 650, None), ("door", 800, "left")], "shape": "l", "depth": 900},
    # Each door turns on the post beside its fix and closes on the back fix between them.
    "t-type": {"front": [("fix", 500, None), ("door", 650, "left"), ("door", 650, "right"), ("fix", 500, None)], "shape": "t", "depth": 1000},
}


def px(*values):
    return [round(v * S) for v in values]


def points(*pairs):
    return [tuple(px(*pair)) for pair in pairs]


def background():
    img = Image.new("RGB", (SIZE * S, SIZE * S))
    draw = ImageDraw.Draw(img)
    for y in range(SIZE * S):
        t = y / (SIZE * S - 1)
        draw.line([(0, y), (SIZE * S, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)))
    return img


def dashed(draw, a, b, colour, width, dash=13, space=9):
    length = math.dist(a, b)
    steps = max(1, int(length // (dash + space)))
    for i in range(steps + 1):
        t0 = i * (dash + space) / length
        t1 = min(1, t0 + dash / length)
        if t0 >= 1:
            break
        p = (a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0)
        q = (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)
        draw.line(points(p, q), fill=colour, width=width * S)


def dashed_arc(draw, centre, radius, start, end, colour, width, dash=0.13, space=0.09):
    """An arc from angle start to end (radians, clockwise on screen from 3 o'clock), in dashes."""
    a = start
    while a < end:
        b = min(end, a + dash)
        steps = 8
        arc = [(centre[0] + radius * math.cos(a + (b - a) * k / steps), centre[1] + radius * math.sin(a + (b - a) * k / steps)) for k in range(steps + 1)]
        draw.line(points(*arc), fill=colour, width=width * S)
        a = b + space


def glare(draw, quad, fill):
    """A soft diagonal reflection across a pane given as (top left, top right, bottom right, bottom left)."""
    (x0, y0), (x1, y1), _, (_, y3) = quad
    w = x1 - x0
    lean = (y1 - y0) / w if w else 0  # a pane going back slopes

    def at(f, top):
        x = x0 + w * f
        return (x, (y0 if top else y3) + lean * w * f)

    draw.polygon(points(at(0.22, True), at(0.44, True), at(0.24, False), at(0.04, False)), fill=fill)


def label(draw, centre, pane_width, size=112):
    font = ImageFont.truetype(FONT, round(min(size, pane_width * 0.9) * S))
    draw.text(tuple(px(*centre)), "F", font=font, fill=NAVY, anchor="mm")


def draw_tile(layout):
    front, shape, depth = layout["front"], layout["shape"], layout["depth"]
    width = sum(w for _, w, _ in front)
    W, H = width * SCALE, GLASS_HEIGHT * SCALE
    edges = [sum(w for _, w, _ in front[:k]) * SCALE for k in range(len(front) + 1)]
    recede = depth * SCALE * RECEDE  # how far the back fix goes right and up
    back_at = {"alcove": None, "l": len(front), "t": 2}[shape]  # the front edge the back fix starts from
    side = shape == "l"  # a back fix that shows beside the front

    # Centre the drawing: the elevation (with the back fix of an L to its right) above the plan.
    door_widths = [w for kind, w, _ in front if kind == "door"]
    plan_depth = depth * PLAN_SCALE
    swing = max(door_widths) * PLAN_SCALE * math.sin(OPEN)
    above = recede if side else 0
    total_height = above + H + PLAN_GAP + WALL_THICKNESS + plan_depth + swing
    ey = (SIZE - total_height) / 2 + above
    ex = (SIZE - W - (recede if side else 0)) / 2

    img = background()
    behind = ImageDraw.Draw(img)

    # The back fix of an L, behind the front's last post: a panel going back, in the same frame.
    if side:
        x = ex + edges[back_at] - BAR / 2

        def at(t, y):
            return (x + t * recede, y - t * recede)

        outer = [at(0, ey), at(1, ey), at(1, ey + H), at(0, ey + H)]
        behind.polygon(points(*outer), fill=NAVY)
        t0 = BAR * 0.8 / recede
        inner = [at(t0, ey + BAR), at(1 - t0, ey + BAR), at(1 - t0, ey + H - BAR), at(t0, ey + H - BAR)]
        behind.polygon(points(*inner), fill=GLASS_BACK)
        glare(behind, inner, GLASS)
        label(behind, at(0.5, ey + H / 2), recede * 0.9, size=80)

    draw = behind
    draw.rectangle(px(ex, ey, ex + W, ey + H), fill=NAVY)
    fittings = []
    for k, (kind, _, hinge) in enumerate(front):
        x0 = ex + edges[k] + (BAR if k == 0 else MULLION / 2)
        x1 = ex + edges[k + 1] - (BAR if k == len(front) - 1 else MULLION / 2)
        y0, y1 = ey + BAR, ey + H - BAR
        if kind == "fix":
            draw.rectangle(px(x0, y0, x1, y1), fill=GLASS)
            glare(draw, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], SHINE)
            fittings.append(("label", ((x0 + x1) / 2, (y0 + y1) / 2), x1 - x0))
            continue
        # A door: its own frame inside the opening, with a hairline gap around it.
        draw.rectangle(px(x0, y0, x1, y1), fill=TOP)
        a0, a1, b0, b1 = x0 + GAP, x1 - GAP, y0 + GAP, y1 - GAP
        draw.rectangle(px(a0, b0, a1, b1), fill=NAVY)
        g0, g1, h0, h1 = a0 + LEAF, a1 - LEAF, b0 + LEAF, b1 - LEAF
        draw.rectangle(px(g0, h0, g1, h1), fill=GLASS)
        glare(draw, [(g0, h0), (g1, h0), (g1, h1), (g0, h1)], SHINE)
        fittings.append(("door", (g0, h0, g1, h1), hinge))

    for kind, where, extra in fittings:
        if kind == "label":
            label(draw, where, extra)
            continue
        g0, h0, g1, h1 = where
        hinge = extra
        hinge_x, free_x = (g0, g1) if hinge == "left" else (g1, g0)
        # Dashed V: from the free edge's corners to the middle of the hinge side.
        middle = (hinge_x, (h0 + h1) / 2)
        dashed(draw, (free_x, h0), middle, SWING, 3)
        dashed(draw, (free_x, h1), middle, SWING, 3)
        # Pull handle at the free edge, joined to a towel bar running towards the hinge.
        hx = free_x - 24 if hinge == "left" else free_x + 24
        hy = ey + H * 0.53
        bar_end = hx - (g1 - g0) * 0.55 if hinge == "left" else hx + (g1 - g0) * 0.55
        draw.rounded_rectangle(px(min(hx, bar_end), hy - 4.5, max(hx, bar_end), hy + 4.5), radius=4.5 * S, fill=NAVY)
        draw.ellipse(px(bar_end - 7, hy - 7, bar_end + 7, hy + 7), fill=NAVY)
        draw.rounded_rectangle(px(hx - 5.5, hy - 50, hx + 5.5, hy + 50), radius=5.5 * S, fill=NAVY)

    # The plan, centred under the front: walls, then the glass.
    pw = width * PLAN_SCALE
    px0 = ex + W / 2 - pw / 2
    back_y = ey + H + PLAN_GAP + WALL_THICKNESS
    front_y = back_y + plan_depth
    pedges = [e / SCALE * PLAN_SCALE for e in edges]
    open_right = shape == "l"
    draw.rectangle(px(px0 - WALL_THICKNESS, back_y - WALL_THICKNESS, px0 + pw + (34 if open_right else WALL_THICKNESS), back_y), fill=WALL)
    draw.rectangle(px(px0 - WALL_THICKNESS, back_y - WALL_THICKNESS, px0, front_y + 4), fill=WALL)
    if not open_right:
        draw.rectangle(px(px0 + pw, back_y - WALL_THICKNESS, px0 + pw + WALL_THICKNESS, front_y + 4), fill=WALL)
    if back_at is not None:
        bx = px0 + pedges[back_at]
        draw.line(points((bx, back_y), (bx, front_y)), fill=NAVY, width=PLAN_LINE * S)
    for k, (kind, _, hinge) in enumerate(front):
        x0, x1 = px0 + pedges[k], px0 + pedges[k + 1]
        if kind == "fix":
            draw.line(points((x0, front_y), (x1, front_y)), fill=NAVY, width=PLAN_LINE * S)
            continue
        length = x1 - x0
        if hinge == "left":
            centre, start, end = (x0, front_y), 0, OPEN
        else:
            centre, start, end = (x1, front_y), math.pi - OPEN, math.pi
        dashed_arc(draw, centre, length, start, end, SWING, 3)
        tip_angle = end if hinge == "left" else start
        tip = (centre[0] + length * math.cos(tip_angle), centre[1] + length * math.sin(tip_angle))
        draw.line(points(centre, tip), fill=BLUE, width=PLAN_LINE * S)
    # Posts where panels meet, and at the ends.
    for e in pedges:
        x = px0 + e
        draw.rectangle(px(x - 5, front_y - 5, x + 5, front_y + 5), fill=NAVY)

    return img.convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name in sys.argv[1:] or LAYOUTS:
        path = os.path.join(OUT, f"{name}.jpg")
        draw_tile(LAYOUTS[name]).save(path, quality=92, subsampling=0)
        print(os.path.relpath(path, ROOT))
