"""Link-preview image (1200x630) for iMessage, WhatsApp, Instagram DMs and the like: the real flyer on the
left, the facts a friend needs on the right. Run from site/: python scripts/make_og.py"""
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BG, TEXT, MUTED, ACCENT, VIOLET = (5, 5, 6), (245, 245, 246), (163, 163, 173), (255, 122, 26), (177, 124, 255)
FONT = r"C:\Windows\Fonts\bahnschrift.ttf"


def font(size, style):
    f = ImageFont.truetype(FONT, size)
    f.set_variation_by_name(style)
    return f


img = Image.new("RGB", (W, H), BG)
flyer = Image.open("public/assets/flyer.webp").convert("RGB").crop((36, 28, 1028, 1444))  # trim the white print border
fh = H - 60
fw = round(flyer.width * fh / flyer.height)
corners = Image.new("L", (fw, fh), 0)
ImageDraw.Draw(corners).rounded_rectangle((0, 0, fw - 1, fh - 1), radius=18, fill=255)
img.paste(flyer.resize((fw, fh), Image.LANCZOS), (30, 30), corners)

d = ImageDraw.Draw(img)
x = 30 + fw + 56
y = 74
d.text((x, y), "GHOST ENTERTAINMENT PRESENTS", font=font(22, "SemiBold Condensed"), fill=MUTED)
y += 46
title = font(92, "Bold Condensed")
d.text((x, y), "TRICKS", font=title, fill=ACCENT)
y += 86
d.text((x, y), "OR TREATS", font=title, fill=VIOLET)
y += 124
for line, f, col in (("SAT OCT 31 · 11PM TILL LATE", font(40, "SemiBold Condensed"), TEXT),
                     ("3735 King St, Windsor", font(34, "Regular"), TEXT),
                     ("$10 girls · $15 guys · $250 best costume", font(30, "Regular"), MUTED)):
    d.text((x, y), line, font=f, fill=col)
    y += 54
y += 18
btn = font(30, "Bold Condensed")
label = "TICKETS: GHOSTENTERTAINMENT.CA"
tw = d.textlength(label, font=btn)
d.rounded_rectangle((x, y, x + tw + 48, y + 58), radius=29, fill=ACCENT)
d.text((x + 24, y + 12), label, font=btn, fill=(11, 11, 13))
img.save("public/media/og-tricks-or-treats.jpg", quality=88, optimize=True)
print("saved", img.size)
