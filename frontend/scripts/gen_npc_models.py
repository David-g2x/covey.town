"""Builds the AI Town Guide's sprite atlas: six recolors of the 16x32 Misa frames.

Usage (from the repository root; needs Pillow):
  python frontend/scripts/gen_npc_models.py [preview.png]

Reads  frontend/public/assets/atlas/tuxemon-misa/*.png (Misa's frames at 16x32)
Writes frontend/public/assets/npc/npc-atlas.png + npc-atlas.json

The output is a Phaser "JSON hash" atlas with one row of 16x32 cells per character model, in
NpcAppearanceID picker order. Each Misa frame `misa-<rest>` becomes `<appearanceID>-<rest>`,
e.g. `cozy-guide-male-front-walk.000`. Frames are trimmed to their opaque pixels, like
TexturePacker does, so the town-creation form can show the `-front` frames without empty
margins. The game draws the frames at 2x, the size of the 32x64 player frames. The optional
preview is every frame at 8x, for checking the result by eye.
"""
import glob
import json
import os
import sys
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'public', 'assets'))
SRC_DIR = os.path.join(ROOT, 'atlas', 'tuxemon-misa')
OUT_DIR = os.path.join(ROOT, 'npc')
OUT_PNG = os.path.join(OUT_DIR, 'npc-atlas.png')
OUT_JSON = os.path.join(OUT_DIR, 'npc-atlas.json')

CELL_W, CELL_H = 16, 32
TRANSPARENT = (0, 0, 0, 0)
OUTLINE = (0, 0, 0)

# Misa's palette, by role (lightest first)
HAIR = [(243, 235, 141), (195, 179, 41), (126, 109, 17)]
SKIN = [(255, 209, 173), (246, 182, 138), (218, 138, 104)]
OUTFIT = [(255, 247, 255), (243, 243, 243), (215, 215, 215), (177, 177, 177), (123, 123, 123)]
# Band, highlight, cups. Every model keeps Misa's navy headphones, so these are never recolored.
# Her eyes are (78, 108, 169), a different blue, which no model changes either.
HEADPHONES = [(48, 40, 64), (168, 168, 192), (88, 112, 181)]
BOOTS = [(112, 56, 56)]

# Short hair, side and back views: hair this many rows or more below the top of the head is cut.
# Misa's bangs and the hair over her ears end above this line; her long locks hang below it.
SHORT_HAIR_CUT = 11
# Outfit pixels less than this many rows below the top of the head are the shirt; the rest are the skirt or legs. `top` palettes recolor only the shirt.
WAIST = 15


def model(appearance, hair=None, skin=None, outfit=None, top=None, headphones=None, boots=None,
          short=False):
    return dict(appearance=appearance, hair=hair, skin=skin, outfit=outfit, top=top,
                headphones=headphones, boots=boots, short=short)


# The male models' shirt, as in the Figma: charcoal over Misa's light grey legs. Not black, so it still stands out from the outline.
CHARCOAL_TOP = [(74, 80, 96), (68, 74, 90), (60, 64, 80), (48, 52, 66), (40, 42, 54)]
# Both Tech Friend models have teal hair
TECH_FRIEND_HAIR = [(150, 236, 220), (64, 184, 170), (26, 120, 112)]
MODELS = [
    model('sky-explorer-male', short=True, top=CHARCOAL_TOP),
    model('cozy-guide-male', short=True, hair=[(176, 112, 64), (128, 74, 38), (84, 46, 22)],
          skin=[(236, 186, 140), (214, 152, 104), (176, 112, 72)], top=CHARCOAL_TOP),
    model('tech-friend-male', short=True, hair=TECH_FRIEND_HAIR, top=CHARCOAL_TOP),
    model('sky-explorer-female'),  # Misa as she is
    model('cozy-guide-female', hair=[(196, 128, 76), (150, 90, 48), (100, 58, 28)],
          skin=[(240, 194, 150), (222, 160, 112), (184, 118, 78)],
          outfit=[(255, 236, 214), (246, 222, 196), (226, 196, 164), (196, 160, 124),
                  (150, 116, 86)]),
    model('tech-friend-female', hair=TECH_FRIEND_HAIR),
]


def load_misa_frames():
    """Returns {frame name: 16x32 RGBA image}"""
    frames = {}
    for path in glob.glob(os.path.join(SRC_DIR, 'misa-*.png')):
        img = Image.open(path).convert('RGBA')
        assert img.size == (CELL_W, CELL_H), path
        frames[os.path.splitext(os.path.basename(path))[0]] = img
    return frames


def cut_front_hair_short(img):
    """Front views: drops the long side locks (rows 22-25, the outer three columns on each side)
    and closes the silhouette with an outline next to the collar"""
    px = img.load()
    for y in range(22, 26):
        for x in list(range(0, 4)) + list(range(12, 16)):
            r, g, b, a = px[x, y]
            if a and ((r, g, b) in HAIR or (r, g, b) == OUTLINE):
                px[x, y] = TRANSPARENT
        for x in (3, 12):
            if px[x, y][3] == 0:
                px[x, y] = OUTLINE + (255,)


def neighbors4(x, y):
    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
        if 0 <= nx < CELL_W and 0 <= ny < CELL_H:
            yield nx, ny


def cut_hair_short(img):
    """Removes the hair below SHORT_HAIR_CUT and closes the outline around what is left"""
    px = img.load()
    rgb = lambda x, y: px[x, y][:3]
    opaque = lambda x, y: px[x, y][3] > 0
    top = next(y for y in range(CELL_H) if any(opaque(x, y) for x in range(CELL_W)))
    cut = top + SHORT_HAIR_CUT
    below = [(x, y) for y in range(cut, CELL_H) for x in range(CELL_W)]

    # The long locks, plus any outline that only borders them
    removed = {p for p in below if opaque(*p) and rgb(*p) in HAIR}
    changed = True
    while changed:
        changed = False
        for p in below:
            if p in removed or not opaque(*p) or rgb(*p) != OUTLINE:
                continue
            if not any(opaque(*n) and n not in removed and rgb(*n) != OUTLINE
                       for n in neighbors4(*p)):
                removed.add(p)
                changed = True
    for p in removed:
        px[p] = TRANSPARENT

    # Hair that covered the body (the back view) leaves holes; fill them with the shirt's shadow
    outside, stack = set(), [(x, y) for x in range(CELL_W) for y in (0, CELL_H - 1)]
    stack += [(x, y) for y in range(CELL_H) for x in (0, CELL_W - 1)]
    while stack:
        p = stack.pop()
        if p in outside or opaque(*p):
            continue
        outside.add(p)
        stack.extend(neighbors4(*p))
    for p in removed:
        if p not in outside:
            px[p] = OUTFIT[3] + (255,)

    # Outline the new edge
    for p in removed:
        if not opaque(*p) and any(opaque(*n) and rgb(*n) != OUTLINE for n in neighbors4(*p)):
            px[p] = OUTLINE + (255,)


def recolor(img, m):
    swaps = {}
    for role, base in (('hair', HAIR), ('skin', SKIN), ('outfit', OUTFIT),
                       ('headphones', HEADPHONES), ('boots', BOOTS)):
        if m[role]:
            swaps.update(zip(base, m[role]))
    shirt = dict(zip(OUTFIT, m['top'])) if m['top'] else {}
    px = img.load()
    top = img.getbbox()[1]
    for y in range(CELL_H):
        for x in range(CELL_W):
            r, g, b, a = px[x, y]
            if not a:
                continue
            if y < top + WAIST and (r, g, b) in shirt:
                px[x, y] = shirt[(r, g, b)] + (a,)
            elif (r, g, b) in swaps:
                px[x, y] = swaps[(r, g, b)] + (a,)


def main():
    preview_path = sys.argv[1] if len(sys.argv) > 1 else None
    misa = load_misa_frames()
    names = sorted(misa)
    sheet = Image.new('RGBA', (CELL_W * len(names), CELL_H * len(MODELS)), TRANSPARENT)
    frames = {}
    for row, m in enumerate(MODELS):
        for col, name in enumerate(names):
            img = misa[name].copy()
            if m['short']:
                if name.startswith('misa-front'):
                    cut_front_hair_short(img)
                else:
                    cut_hair_short(img)
            recolor(img, m)
            x0, y0 = col * CELL_W, row * CELL_H
            sheet.paste(img, (x0, y0))
            left, top, right, bottom = img.getbbox()
            frames[m['appearance'] + name[len('misa'):]] = {
                'frame': {'x': x0 + left, 'y': y0 + top, 'w': right - left, 'h': bottom - top},
                'rotated': False,
                'trimmed': True,
                'spriteSourceSize': {'x': left, 'y': top, 'w': right - left, 'h': bottom - top},
                'sourceSize': {'w': CELL_W, 'h': CELL_H},
            }
    os.makedirs(OUT_DIR, exist_ok=True)
    sheet.save(OUT_PNG, optimize=True)
    with open(OUT_JSON, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({
            'frames': frames,
            'meta': {
                'app': 'frontend/scripts/gen_npc_models.py',
                'image': 'npc-atlas.png',
                'format': 'RGBA8888',
                'size': {'w': sheet.width, 'h': sheet.height},
                'scale': '1',
            },
        }, f, indent=2)
        f.write('\n')
    if preview_path:
        sheet.resize((sheet.width * 8, sheet.height * 8), Image.NEAREST).save(preview_path)
    print(f'{len(frames)} frames, {sheet.width}x{sheet.height}')


main()
