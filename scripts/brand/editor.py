#!/usr/bin/env python3
"""Export the Editor's continuous-corner desktop icon."""
from io import BytesIO
from PIL import Image, ImageChops, ImageDraw, ImageFilter

from artwork import BRAND, INK, scriptbook
from resvg_py import svg_to_bytes

ICON_SIZE = 1024
TILE_INSET = 100
TILE_SIZE = ICON_SIZE - 2 * TILE_INSET


def squircle_mask(scale):
    """Continuous-corner silhouette for the flattened macOS PNG/ICNS export.

    Match the 824/1024 footprint of macOS app icons. Three cubic segments
    ease each corner into its straight edges, unlike a circular rounded rect.
    Keep this geometry portable; do not depend on installed system artwork.
    """
    radius = TILE_SIZE * 0.225
    corner = [
        (1.528665, 0),
        (1.088493, 0), (0.868407, 0), (0.631494, 0.074911),
        (0.372823, 0.169060), (0.169060, 0.372823), (0.074911, 0.631494),
        (0, 0.868407), (0, 1.088493), (0, 1.528665),
    ]
    arc = []
    for start in (0, 3, 6):
        controls = corner[start:start + 4]
        for step in range(65):
            t = step / 64
            weights = ((1 - t) ** 3, 3 * (1 - t) ** 2 * t,
                       3 * (1 - t) * t ** 2, t ** 3)
            arc.append(tuple(radius * sum(p[axis] * w for p, w in zip(controls, weights))
                             for axis in (0, 1)))
    points = []
    for turn in range(4):
        for x, y in arc:
            for _ in range(turn):
                x, y = y, TILE_SIZE - x
            points.append(((x + TILE_INSET) * scale, (y + TILE_INSET) * scale))
    mask = Image.new('L', (ICON_SIZE * scale, ICON_SIZE * scale))
    ImageDraw.Draw(mask).polygon(points, fill=255)
    return mask


def export_editor():
    scale = 2
    mask = squircle_mask(scale)
    tile_px = TILE_SIZE * scale
    art = Image.new('RGBA', (tile_px, tile_px), '#e8a2bf')
    book = scriptbook(round(tile_px * 0.91))
    art.alpha_composite(book, (round(tile_px * 0.018), round(tile_px * 0.022)))

    # The cream pencil crosses the lower right page edge, leaving the blossom visible.
    pencil = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
      <g transform="translate(65 111) rotate(-48)" stroke-linejoin="round">
        <path d="m0 0 15-7h46q4 0 4 4v6q0 4-4 4H15Z"
              fill="#f5c69f" stroke="#713d54" stroke-width="2.4"/>
        <path d="M15-7h37V7H15l2-7Z" fill="#fff6e6"/>
        <path d="M17 1h35v6H15Z" fill="#e9beca"/>
        <path d="M50-7h6V7h-6Z" fill="#ac5478"/>
        <path d="M56-7h5q4 0 4 4v6q0 4-4 4h-5Z" fill="#e579a2"/>
        <path d="m0 0 6-3 1 5Z" fill="#713d54"/>
      </g>
    </svg>"""
    nib = svg_to_bytes(svg_string=pencil, width=tile_px, skip_system_fonts=True)
    art.alpha_composite(Image.open(BytesIO(nib)).convert('RGBA'))

    tile = Image.new('RGBA', mask.size)
    tile.paste(art, (TILE_INSET * scale, TILE_INSET * scale))
    tile.putalpha(mask)
    edge = Image.new('RGBA', mask.size, '#c888a4')
    edge.putalpha(ImageChops.subtract(mask, mask.filter(ImageFilter.MinFilter(2 * scale + 1))))
    tile.alpha_composite(edge)
    shadow = Image.new('RGBA', mask.size, INK)
    shadow.putalpha(mask.filter(ImageFilter.GaussianBlur(8 * scale)).point(lambda a: a * 0.18))
    canvas = Image.new('RGBA', mask.size)
    canvas.alpha_composite(shadow, (0, 5 * scale))
    canvas.alpha_composite(tile)
    canvas.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS).save(BRAND / 'quaeditor-icon.png', optimize=True)


if __name__ == '__main__':
    export_editor()
