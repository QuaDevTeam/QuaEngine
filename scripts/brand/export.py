#!/usr/bin/env python3
"""Export the project identity and, optionally, the QuaDevTeam portrait."""
import argparse
import base64
import shutil
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from resvg_py import svg_to_bytes

from artwork import BRAND, CJK_FONT, FAVICON, PLATE, ROOT, TITLE_FONT, round_corners, scriptbook
from editor import export_editor
from readme import export_readme, jacket, save_print


def svg_wrapper(destination, png, label, *, thumbnail=None):
    # Legacy SVG image URLs must work without resolving an external sibling.
    with Image.open(png) as image:
        if thumbnail:
            image.thumbnail((thumbnail, thumbnail), Image.Resampling.LANCZOS)
            data = BytesIO()
            image.save(data, format="PNG", optimize=True)
            payload = data.getvalue()
        else:
            payload = png.read_bytes()
        width, height = image.size
    encoded = base64.b64encode(payload).decode("ascii")
    destination.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" role="img" aria-label="{label}">'
        f'<image href="data:image/png;base64,{encoded}" width="{width}" height="{height}"/></svg>\n'
    )


def export_team(font_path):
    with Image.open(BRAND / "mascot.png") as source:
        portrait = source.convert("RGB")
    if portrait.size != (1024, 1024):
        raise ValueError("Expected the 1024 × 1024 QuaDevTeam portrait")
    portrait.save(BRAND / "quadevteam-icon.png", optimize=True)
    portrait.resize((640, 640), Image.Resampling.LANCZOS).save(BRAND / "mascot.webp", quality=90)

    org = Image.new("RGB", (960, 320), "#fffaf6")
    mask = Image.new("L", (280, 280))
    ImageDraw.Draw(mask).ellipse((0, 0, 279, 279), fill=255)
    org.paste(portrait.resize(mask.size, Image.Resampling.LANCZOS), (20, 20), mask)
    draw = ImageDraw.Draw(org)
    size = 84
    while ImageFont.truetype(str(font_path), size).getlength("QuaDevTeam") > 580:
        size -= 1
    draw.text((336, 99), "QuaDevTeam", font=ImageFont.truetype(str(font_path), size), fill="#40363c")
    draw.text((340, 203), "The team behind QuaEngine", font=ImageFont.truetype(str(font_path), 25), fill="#85717b")
    org.save(BRAND / "quadevteam-logo.png", optimize=True)
    svg_wrapper(BRAND / "quadevteam-icon.svg", BRAND / "quadevteam-icon.png", "QuaDevTeam chibi identity", thumbnail=512)
    for name in ("quadevteam-logo.svg", "quadevteam-logo-dark.svg"):
        svg_wrapper(BRAND / name, BRAND / "quadevteam-logo.png", "QuaDevTeam chibi identity")


def project_icon(size):
    icon = Image.new("RGBA", (size, size), "#ffe5ee")
    book = scriptbook(round(size * 0.92))
    inset = (size - book.width) // 2
    icon.alpha_composite(book, (inset, inset))
    return round_corners(icon, round(size * 28 / 128))


def export_project(title_font, cjk_font):
    project_icon(1024).save(BRAND / "quaengine-icon.png", optimize=True)
    project_icon(96).save(BRAND / "avatar-96.webp", lossless=True)
    png = svg_to_bytes(svg_path=str(FAVICON), width=64, skip_system_fonts=True)
    Image.open(BytesIO(png)).save(BRAND / "quaengine-favicon.png", optimize=True)
    svg_wrapper(BRAND / "quaengine-icon.svg", BRAND / "quaengine-icon.png", "QuaEngine sakura scriptbook", thumbnail=512)
    export_editor()

    starter = ROOT / "packages/build/create-qua-game/templates/visual-novel-vue/assets/app"
    small = project_icon(512)
    for directory in (ROOT / "demo/public", starter):
        small.save(directory / "icon.png", optimize=True)
        shutil.copyfile(BRAND / "quaengine-favicon.png", directory / "favicon.png")
        shutil.copyfile(FAVICON, directory / "favicon.svg")
    svg_wrapper(starter / "icon.svg", starter / "icon.png", "QuaEngine sakura scriptbook")

    with Image.open(PLATE) as plate:
        export_readme(plate, title_font, cjk_font)
        scene = plate.resize((900, 600), Image.Resampling.LANCZOS)
        round_corners(scene, round(scene.height * 0.085)).save(BRAND / "seaside-platform-900.webp", quality=85, method=6)
        banner = jacket(plate, (1280, 640), title_font=title_font)
        save_print(banner, BRAND / "quaengine-banner.png")
        social = jacket(plate, (1200, 600), title_font=title_font)
        save_print(social, BRAND / "quaengine-social.png")
    svg_wrapper(BRAND / "quaengine-social.svg", BRAND / "quaengine-social.png", "QuaEngine visual novel engine")
    for mode, name in [("light", "quaengine-logo.svg"), ("dark", "quaengine-logo-dark.svg")]:
        svg_wrapper(BRAND / name, BRAND / f"quaengine-readme-{mode}.png", "QuaEngine visual novel engine")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--title-font", type=Path, default=TITLE_FONT, help="Local title typeface.")
    parser.add_argument("--font-cjk", type=Path, default=CJK_FONT, help="Local Chinese typeface.")
    parser.add_argument("--font", "--team-font", dest="team_font", type=Path, help="Also regenerate the organization wordmark with this font.")
    args = parser.parse_args()
    export_project(args.title_font, args.font_cjk)
    if args.team_font:
        export_team(args.team_font)
