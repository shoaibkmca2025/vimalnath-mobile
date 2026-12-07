"""Draw the Shower Cubicle tiles for the Cutlist (the layouts the shop asked for, 8 Dec 2026).

Each tile shows the glass from the front, fixed panels behind and sliding doors in front of them, with FIX and DOOR
marked on the glass, and the floor plan below: the walls in grey, fixed glass in navy, doors in blue on their own
track in front. L layouts draw the back fix as a side panel receding to the wall. Same palette, background and size
as the Sliding Folding tiles (draw_folding_tiles.py). Drawn at 3x and downsampled for clean edges.
Run from the repo root: python scripts/draw_shower_tiles.py
"""
from PIL import Image, ImageDraw, ImageFont

SIZE = 900
S = 3  # supersampling
NAVY = (21, 35, 70)
GLASS_FRONT = (213, 229, 255)
GLASS_BACK = (190, 210, 246)
GLASS_SIDE = (176, 199, 240)
SHINE = (236, 243, 255)
BLUE = (37, 99, 235)
WALL = (160, 176, 206)
TOP, BOTTOM = (228, 238, 255), (212, 224, 248)

TOP_Y, BOTTOM_Y = 150, 590  # glass, top track to floor
BAR = 14  # top track
OVERLAP = 34  # how far a door runs over the fixed panel beside it
DOOR_DROP = 10  # doors hang a little below the fixed glass line
PLAN_Y = 800  # front line of the plan
BACK_Y = 690  # back wall in the plan
FONT = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 30 * S)

# Panels left to right along the front. "side" adds the back fix, receding from the right-hand end to the wall.
# Keyed by file name under assets/images/shower/.
LAYOUTS = {
    "door": {"front": ["door"], "side": False, "span": (230, 670)},
    "double-door": {"front": ["door", "door"], "side": False, "span": (130, 770)},
    "config-01": {"front": ["fix", "door"], "side": False, "span": (150, 750)},
    "config-02": {"front": ["fix", "door", "fix"], "side": False, "span": (120, 780)},
    "config-03": {"front": ["fix", "door"], "side": True, "span": (110, 640)},
    "config-04": {"front": ["fix", "door", "door", "fix"], "side": True, "span": (50, 700)},
}
SIDE_DX, SIDE_DY = 140, 44  # the back fix in perspective


def px(*values):
    return [round(v * S) for v in values]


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


def pane(draw, box, fill, outline_width):
    x0, y0, x1, y1 = box
    draw.rectangle(px(*box), fill=fill)
    a, b = x0 + (x1 - x0) * 0.16, x0 + (x1 - x0) * 0.3
    draw.polygon([tuple(px(*p)) for p in [(a + 10, y0 + 30), (b + 10, y0 + 30), (b - 8, y1 - 30), (a - 8, y1 - 30)]], fill=SHINE)
    draw.rectangle(px(*box), outline=NAVY, width=outline_width * S)


def front_slots(layout):
    """Where each front panel sits: fixed panels share the width, doors overlap the panels either side."""
    left, right = layout["span"]
    panels = layout["front"]
    width = (right - left) / len(panels)
    slots = []
    for i, kind in enumerate(panels):
        x0, x1 = left + width * i, left + width * (i + 1)
        # A door runs over the fixed panels beside it; two doors meet edge to edge.
        if kind == "door":
            if i > 0 and panels[i - 1] == "fix":
                x0 -= OVERLAP
            if i < len(panels) - 1 and panels[i + 1] == "fix":
                x1 += OVERLAP
        slots.append((kind, x0, x1))
    return slots


def draw_tile(name):
    layout = LAYOUTS[name]
    img = background()
    draw = ImageDraw.Draw(img)
    left, right = layout["span"]
    slots = front_slots(layout)
    glass_top = TOP_Y + BAR

    # The back fix first: it sits behind the front glass, receding to the wall.
    if layout["side"]:
        quad = [(right, glass_top), (right + SIDE_DX, glass_top - SIDE_DY), (right + SIDE_DX, BOTTOM_Y - SIDE_DY), (right, BOTTOM_Y)]
        draw.polygon([tuple(px(*p)) for p in quad], fill=GLASS_SIDE, outline=NAVY, width=5 * S)
        draw.polygon([tuple(px(*p)) for p in [(right, TOP_Y), (right + SIDE_DX, TOP_Y - SIDE_DY), (right + SIDE_DX, TOP_Y - SIDE_DY + BAR), (right, TOP_Y + BAR)]], fill=NAVY)
        label(draw, "FIX", right + SIDE_DX / 2, (glass_top + BOTTOM_Y) / 2 - SIDE_DY / 2 + 120)

    # Fixed glass behind, standing in its floor channel; then the doors in front, hanging from rollers on the track.
    for kind, x0, x1 in slots:
        if kind == "fix":
            pane(draw, (x0, glass_top, x1, BOTTOM_Y), GLASS_BACK, 5)
            draw.rectangle(px(x0, BOTTOM_Y - 8, x1, BOTTOM_Y), fill=NAVY)
            label(draw, "FIX", (x0 + x1) / 2, BOTTOM_Y - 80)
    for index, (kind, x0, x1) in enumerate(slots):
        if kind != "door":
            continue
        pane(draw, (x0, glass_top + 4, x1, BOTTOM_Y - DOOR_DROP), GLASS_FRONT, 7)
        for rx in (x0 + 30, x1 - 30):
            draw.ellipse(px(rx - 9, glass_top - 4, rx + 9, glass_top + 14), fill=NAVY)
        # Two doors meet at their handles; otherwise the handle is on the edge away from the fixed panel the door
        # slides over, in the middle of a door between two fixed panels.
        before = slots[index - 1][0] if index > 0 else "wall"
        after = slots[index + 1][0] if index < len(slots) - 1 else "wall"
        if after == "door" or (before == "fix" and after != "fix"):
            hx = x1 - 34
        elif before == "door" or after == "fix" and before != "fix":
            hx = x0 + 34
        elif before == "fix":
            hx = (x0 + x1) / 2
        else:
            hx = x0 + 34
        hy = (glass_top + BOTTOM_Y) / 2
        draw.rounded_rectangle(px(hx - 6, hy - 46, hx + 6, hy + 46), radius=6 * S, fill=NAVY)
        label(draw, "DOOR", (x0 + x1) / 2, BOTTOM_Y - 92)

    # Top track across the front, with wall profiles where glass meets a wall.
    draw.rectangle(px(left - 6, TOP_Y, right + 6, TOP_Y + BAR), fill=NAVY)
    draw.rectangle(px(left - 12, TOP_Y, left, BOTTOM_Y), fill=NAVY)
    if not layout["side"]:
        draw.rectangle(px(right, TOP_Y, right + 12, BOTTOM_Y), fill=NAVY)
    else:
        draw.rectangle(px(right - 5, TOP_Y, right + 5, BOTTOM_Y), fill=NAVY)  # corner post

    # Plan: walls, fixed glass on the back line, doors on the line in front of it.
    plan_right = right + (SIDE_DX if layout["side"] else 0)
    draw.line(px(left - 12, BACK_Y, plan_right + 12, BACK_Y), fill=WALL, width=12 * S)
    draw.line(px(left - 6, BACK_Y, left - 6, PLAN_Y + 20), fill=WALL, width=12 * S)
    if not layout["side"]:
        draw.line(px(right + 6, BACK_Y, right + 6, PLAN_Y + 20), fill=WALL, width=12 * S)
    for kind, x0, x1 in slots:
        if kind == "fix":
            draw.line(px(x0, PLAN_Y, x1, PLAN_Y), fill=NAVY, width=9 * S)
    for kind, x0, x1 in slots:
        if kind == "door":
            draw.line(px(x0, PLAN_Y + 20, x1, PLAN_Y + 20), fill=BLUE, width=9 * S)
    if layout["side"]:
        draw.line(px(right, PLAN_Y + 4, right, BACK_Y + 6), fill=NAVY, width=9 * S)
        draw.ellipse(px(right - 9, PLAN_Y - 9, right + 9, PLAN_Y + 9), fill=NAVY)

    return img.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    for name in LAYOUTS:
        path = f"assets/images/shower/{name}.jpg"
        draw_tile(name).save(path, quality=92, subsampling=0)
        print(path)
