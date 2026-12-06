"""Shared illustration sources, typefaces and printable corner masks."""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / 'assets/brand'
BOOK = BRAND / 'sakura-scriptbook.webp'
FAVICON = BRAND / 'quaengine-favicon.svg'
PLATE = BRAND / 'seaside-platform.webp'
TITLE_FONT = Path('/System/Library/Fonts/Supplemental/STIXTwoText.ttf')
CJK_FONT = Path('/System/Library/Fonts/Supplemental/Songti.ttc')
PAPER = '#fffaf6'
INK = '#40363c'


def scriptbook(size):
    with Image.open(BOOK) as source:
        book = source.convert('RGBA')
    # Center the visible book and bookmark; nearly transparent edge noise is not ink.
    left, top, right, bottom = book.getchannel('A').point(lambda a: 255 if a >= 24 else 0).getbbox()
    side = round(max(right - left, bottom - top) / 0.9)
    x = (left + right - side) // 2
    y = (top + bottom - side) // 2
    return book.crop((x, y, x + side, y + side)).resize((size, size), Image.Resampling.LANCZOS)


def round_corners(image, radius):
    # Bake antialiased corners into the alpha channel for GitHub and browser chrome.
    width, height = image.size
    scale = 4
    mask = Image.new('L', (width * scale, height * scale))
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, mask.width - 1, mask.height - 1), radius=radius * scale, fill=255
    )
    result = image.convert('RGBA')
    alpha = ImageChops.multiply(result.getchannel('A'), mask.resize(image.size, Image.Resampling.LANCZOS))
    result.putalpha(alpha)
    return result
