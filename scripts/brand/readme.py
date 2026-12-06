"""Set the localized book jackets from the original, unlettered illustration."""
import argparse

from PIL import Image, ImageDraw, ImageFont, ImageOps

from artwork import BRAND, CJK_FONT, INK, PAPER, PLATE, TITLE_FONT, round_corners, scriptbook


def jacket(plate, size, *, chinese=False, dark=False, title_font=TITLE_FONT, cjk_font=CJK_FONT):
    width, height = size
    panel = round(width * 0.40)
    margin = round(width * 0.035)
    stock, ink = ("#30232e", PAPER) if dark else ("#fff0f4", INK)
    secondary = "#e2bdcb" if dark else "#815467"
    cover = Image.new("RGB", size, stock)
    still = ImageOps.fit(plate, (width - panel, height), Image.Resampling.LANCZOS, centering=(0.62, 0.52))
    cover.paste(still, (panel, 0))

    mark = scriptbook(round(height * 0.23))
    cover.paste(mark, (margin, round(height * 0.088)), mark)

    draw = ImageDraw.Draw(cover)
    available = panel - 2 * margin
    # Size by the actual supplied typeface, including the Q descender.
    specimen = ImageFont.truetype(str(title_font), 100)
    title = ImageFont.truetype(str(title_font), int(100 * available / specimen.getlength("QuaEngine")))
    draw.text((margin - 2, round(height * 0.61)), "QuaEngine", font=title, anchor="ls", fill=ink)
    descriptor = "视觉小说引擎" if chinese else "Visual novel engine"
    face = cjk_font if chinese else title_font
    subtitle = ImageFont.truetype(str(face), round(height * 0.061))
    draw.text((margin, round(height * 0.736)), descriptor, font=subtitle, anchor="ls", fill=ink)

    rule_y = round(height * 0.835)
    draw.line((margin, rule_y, panel - margin, rule_y), fill=secondary, width=1)
    colophon = ImageFont.truetype(str(title_font), round(height * 0.042))
    draw.text((margin, round(height * 0.917)), "QuaScript   /   TypeScript", font=colophon, anchor="ls", fill=secondary)
    return cover


def save_print(image, destination):
    # The limited ink palette keeps the print texture and makes the PNGs small.
    print_colors = image.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    round_corners(print_colors, round(image.height * 0.085)).save(destination, optimize=True)


def export_readme(plate, title_font, cjk_font):
    for chinese, prefix in [(False, ""), (True, "zh-")]:
        for dark, mode in [(False, "light"), (True, "dark")]:
            cover = jacket(plate, (1600, 600), chinese=chinese, dark=dark, title_font=title_font, cjk_font=cjk_font)
            save_print(cover, BRAND / f"quaengine-readme-{prefix}{mode}.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--font", default=TITLE_FONT, help="Local title typeface.")
    parser.add_argument("--font-cjk", default=CJK_FONT, help="Local Chinese typeface.")
    args = parser.parse_args()
    with Image.open(PLATE) as original:
        export_readme(original, args.font, args.font_cjk)
