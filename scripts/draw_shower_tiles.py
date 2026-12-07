"""Draw the Shower Enclosure tiles for the Cutlist (8 Dec 2026), in the shop's first approved style.

Each tile shows the glass from the front with FIX and DOOR written on it, and the plan below. Fixed glass is the
darker blue, standing in its floor channel; each door is the lighter blue in its own opening, hinged (the hinges aren't
drawn), with a handle and towel bar on the side away from its hinge. Panels follow the order of the layout's name:
  Door: one door. Double Door: two doors meeting in the middle. Fix + Door: a fix, then the door.
  Fix + Door + Fix: the door between two fixes.
  L Type: a fix and the door, and the back fix as a side panel from the end of the door back to the wall.
  T Type: fix, door, door, fix, and the back fix from between the two doors back to the wall (an upside-down T). It
  stands behind the post between the doors, so the plan shows it, making two compartments.
The plan, seen from above with the back wall at the top: walls in grey, fixed glass in navy, each door in blue opened
outwards on its hinge with the arc of its swing.
Same palette and background as the other Cutlist tiles. Drawn at 3x and downsampled.
Run from the repo root: python scripts/draw_shower_tiles.py [name ...]
"""
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "assets", "images", "shower", "enclosure")
FONT_PATH = "C:/Windows/Fonts/arialbd.ttf"
if not os.path.exists(FONT_PATH):
    FONT_PATH = os.path.join(ROOT, "node_modules", "@expo-google-fonts", "space-grotesk", "700Bold", "SpaceGrotesk_700Bold.ttf")

SIZE = 900
S = 3  # supersampling
FONT = ImageFont.truetype(FONT_PATH, 30 * S)
NAVY = (21, 35, 70)
GLASS_FRONT = (213, 229, 255)  # doors
GLASS_BACK = (190, 210, 246)  # fixed glass
GLASS_SIDE = (176, 199, 240)  # the L's back fix, going back
SHINE = (236, 243, 255)
BLUE = (37, 99, 235)
SWING = (140, 170, 236)
WALL = (160, 176, 206)
TOP, BOTTOM = (228, 238, 255), (212, 224, 248)

TOP_Y, BOTTOM_Y = 110, 540  # the frame, header to floor
BAR = 14  # header and wall posts
POST = 10  # between two panels
GAP = 5  # around a door, inside its opening
BACK_Y, PLAN_Y = 620, 720  # back wall and front line of the plan
OPEN = math.radians(22)  # doors in the plan
SIDE_DX, SIDE_DY = 140, 44  # the L's back fix in perspective

# Panels left to right as (kind, hinge side of a door); "span" is where the frame stands; "back" is where a back fix
# starts: "end" (L) or "middle" (T).
LAYOUTS = {
    "door": {"front": [("door", "left")], "span": (285, 615), "back": None},
    "double-door": {"front": [("door", "left"), ("door", "right")], "span": (180, 720), "back": None},
    # Turning on the wall post, the handle beside the fix.
    "fix-door": {"front": [("fix", None), ("door", "right")], "span": (170, 730), "back": None},
    "fix-door-fix": {"front": [("fix", None), ("door", "left"), ("fix", None)], "span": (135, 765), "back": None},
    # Turning on the post beside the fix, closing on the corner where the back fix starts.
    "l-type": {"front": [("fix", None), ("door", "left")], "span": (130, 620), "back": "end"},
    # Each door turns on the post beside its fix and closes on the back fix between them.
    "t-type": {"front": [("fix", None), ("door", "left"), ("door", "right"), ("fix", None)], "span": (75, 825), "back": "middle"},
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


def label(draw, text, cx, y):
    width = draw.textlength(text, font=FONT) / S
    draw.text(tuple(px(cx - width / 2, y)), text, font=FONT, fill=NAVY)


def pane(draw, box, fill, outline):
    """A pane of glass with a slanted shine and its frame."""
    x0, y0, x1, y1 = box
    draw.rectangle(px(*box), fill=fill)
    a, b = x0 + (x1 - x0) * 0.16, x0 + (x1 - x0) * 0.3
    draw.polygon(points((a + 10, y0 + 30), (b + 10, y0 + 30), (b - 8, y1 - 30), (a - 8, y1 - 30)), fill=SHINE)
    draw.rectangle(px(*box), outline=NAVY, width=outline * S)


def draw_tile(name):
    layout = LAYOUTS[name]
    img = background()
    draw = ImageDraw.Draw(img)
    left, right = layout["span"]
    front = layout["front"]
    width = (right - left) / len(front)
    edges = [left + width * i for i in range(len(front) + 1)]
    glass_top = TOP_Y + BAR
    side = layout["back"] == "end"

    # The L's back fix first, behind the corner post: a side panel going back to the wall.
    if side:
        quad = [(right, glass_top), (right + SIDE_DX, glass_top - SIDE_DY), (right + SIDE_DX, BOTTOM_Y - SIDE_DY), (right, BOTTOM_Y)]
        draw.polygon(points(*quad), fill=GLASS_SIDE, outline=NAVY, width=5 * S)
        draw.polygon(points((right, TOP_Y), (right + SIDE_DX, TOP_Y - SIDE_DY), (right + SIDE_DX, TOP_Y - SIDE_DY + BAR), (right, TOP_Y + BAR)), fill=NAVY)
        label(draw, "FIX", right + SIDE_DX / 2, BOTTOM_Y - 80 - SIDE_DY / 2)

    for i, (kind, hinge) in enumerate(front):
        x0 = edges[i] + (0 if i == 0 else POST / 2)
        x1 = edges[i + 1] - (0 if i == len(front) - 1 else POST / 2)
        if kind == "fix":
            pane(draw, (x0, glass_top, x1, BOTTOM_Y), GLASS_BACK, 5)
            draw.rectangle(px(x0, BOTTOM_Y - 9, x1, BOTTOM_Y), fill=NAVY)  # floor channel
            label(draw, "FIX", (x0 + x1) / 2, BOTTOM_Y - 80)
            continue
        # A door in its own opening, clear of the posts and the floor.
        d0, d1 = x0 + GAP, x1 - GAP
        pane(draw, (d0, glass_top + GAP, d1, BOTTOM_Y - 8), GLASS_FRONT, 6)
        # Handle on the edge away from the hinge, joined to a towel bar running towards the hinge.
        hx = d1 - 30 if hinge == "left" else d0 + 30
        hy = (glass_top + BOTTOM_Y) / 2
        bar_end = hx - (d1 - d0) * 0.5 if hinge == "left" else hx + (d1 - d0) * 0.5
        draw.rounded_rectangle(px(min(hx, bar_end), hy - 5, max(hx, bar_end), hy + 5), radius=5 * S, fill=NAVY)
        draw.ellipse(px(bar_end - 8, hy - 8, bar_end + 8, hy + 8), fill=NAVY)
        draw.rounded_rectangle(px(hx - 6, hy - 46, hx + 6, hy + 46), radius=6 * S, fill=NAVY)
        label(draw, "DOOR", (d0 + d1) / 2, BOTTOM_Y - 92)

    # The frame: header across the top, a post at each wall, and one between each two panels.
    draw.rectangle(px(left - 12, TOP_Y, right + (5 if side else 12), TOP_Y + BAR), fill=NAVY)
    draw.rectangle(px(left - 12, TOP_Y, left, BOTTOM_Y), fill=NAVY)
    if side:
        draw.rectangle(px(right - 5, TOP_Y, right + 5, BOTTOM_Y), fill=NAVY)  # corner post
    else:
        draw.rectangle(px(right, TOP_Y, right + 12, BOTTOM_Y), fill=NAVY)
    for x in edges[1:-1]:
        draw.rectangle(px(x - POST / 2, TOP_Y, x + POST / 2, BOTTOM_Y), fill=NAVY)

    # Plan: walls, the back fix, then the front glass; each door opened outwards on its hinge.
    plan_right = right + SIDE_DX if side else right + 12
    draw.line(px(left - 12, BACK_Y, plan_right, BACK_Y), fill=WALL, width=12 * S)
    draw.line(px(left - 6, BACK_Y - 6, left - 6, PLAN_Y + 22), fill=WALL, width=12 * S)
    if not side:
        draw.line(px(right + 6, BACK_Y - 6, right + 6, PLAN_Y + 22), fill=WALL, width=12 * S)
    if layout["back"]:
        bx = right if side else edges[len(front) // 2]
        draw.line(px(bx, BACK_Y + 6, bx, PLAN_Y), fill=NAVY, width=9 * S)
        draw.ellipse(px(bx - 9, PLAN_Y - 9, bx + 9, PLAN_Y + 9), fill=NAVY)
    for i, (kind, hinge) in enumerate(front):
        x0, x1 = edges[i], edges[i + 1]
        if kind == "fix":
            draw.line(px(x0, PLAN_Y, x1, PLAN_Y), fill=NAVY, width=9 * S)
            continue
        length = x1 - x0
        if hinge == "left":
            pivot, start, end = (x0, PLAN_Y), 0, OPEN
        else:
            pivot, start, end = (x1, PLAN_Y), math.pi - OPEN, math.pi
        arc = [(pivot[0] + length * math.cos(start + (end - start) * k / 32), pivot[1] + length * math.sin(start + (end - start) * k / 32)) for k in range(33)]
        draw.line(points(*arc), fill=SWING, width=3 * S)
        tip = arc[-1] if hinge == "left" else arc[0]
        draw.line(points(pivot, tip), fill=BLUE, width=9 * S)
        draw.ellipse(px(pivot[0] - 7, pivot[1] - 7, pivot[0] + 7, pivot[1] + 7), fill=NAVY)

    return img.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name in sys.argv[1:] or LAYOUTS:
        path = os.path.join(OUT, f"{name}.jpg")
        draw_tile(name).save(path, quality=92, subsampling=0)
        print(os.path.relpath(path, ROOT))
