from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]  # the project folder above site/
OUT = ROOT / "site/public/app"
logo = Image.open(ROOT / "logo_4k/GhostEntertainment_logo_4K_transparent.png").convert("RGBA")
logo = logo.crop(logo.getbbox())
font_path = "C:/Windows/Fonts/bahnschrift.ttf"

def icon(size, width_frac, out, label=True):
    im = Image.new("RGBA", (size, size), (5, 5, 6, 255))
    w = int(size * width_frac)
    lg = logo.resize((w, int(logo.height * w / logo.width)), Image.LANCZOS)
    y = int(size * (0.44 if label else 0.5) - lg.height / 2)
    im.alpha_composite(lg, ((size - w) // 2, y))
    if label:
        d = ImageDraw.Draw(im)
        f = ImageFont.truetype(font_path, max(10, int(size * 0.085)))
        try: f.set_variation_by_name("Bold")
        except Exception: pass
        txt = "STAFF"
        sp = int(size * 0.03)
        widths = [d.textlength(c, font=f) for c in txt]
        total = sum(widths) + sp * (len(txt) - 1)
        x = (size - total) / 2
        ty = y + lg.height + int(size * 0.07)
        for c, cw in zip(txt, widths):
            d.text((x, ty), c, font=f, fill=(255, 122, 26, 255)); x += cw + sp
    im.convert("RGB").save(OUT / out, optimize=True)
    print(out)

icon(180, 0.86, "apple-touch-icon.png")
icon(192, 0.86, "icon-192.png")
icon(512, 0.86, "icon-512.png")
icon(512, 0.64, "icon-maskable-512.png")   # Android masks to a circle: keep it inside the safe zone
icon(1024, 0.86, "icon-1024.png")
