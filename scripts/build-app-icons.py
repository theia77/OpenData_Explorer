# Draws the installed app's icons (public/icons/icon-*.png) from the mark in public/icons/mark.svg:
# ascending bars in a lens, dark on the yellow tile. Needs Pillow. Run: python scripts/build-app-icons.py
from pathlib import Path
from PIL import Image, ImageDraw

YELLOW = (242, 200, 17, 255)
INK = (37, 36, 35, 255)
OUT = Path(__file__).resolve().parent.parent / 'public' / 'icons'
SS = 4  # drawn this many times larger, then scaled down, for smooth edges


def glyph(d: ImageDraw.ImageDraw, ox: float, oy: float, u: float) -> None:
    """The lens and bars, on the mark's 32-unit grid, with its origin at (ox, oy) and u pixels to a unit."""
    p = lambda x, y: (ox + x * u, oy + y * u)
    r, w = 8.2, 2.6
    d.ellipse([*p(14 - r - w / 2, 14 - r - w / 2), *p(14 + r + w / 2, 14 + r + w / 2)], fill=INK)
    d.ellipse([*p(14 - r + w / 2, 14 - r + w / 2), *p(14 + r - w / 2, 14 + r - w / 2)], fill=YELLOW)
    d.line([p(20.2, 20.2), p(25.4, 25.4)], fill=INK, width=round(3.4 * u))
    for cx, cy in (p(20.2, 20.2), p(25.4, 25.4)):  # round caps
        h = 1.7 * u
        d.ellipse([cx - h, cy - h, cx + h, cy + h], fill=INK)
    for x, y, h in ((9.9, 14.6, 4.4), (12.8, 11.8, 7.2), (15.7, 9.2, 9.8)):
        d.rounded_rectangle([*p(x, y), *p(x + 2.4, y + h)], radius=0.6 * u, fill=INK)


def icon(size: int, maskable: bool) -> Image.Image:
    big = size * SS
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        # Full-bleed tile; the glyph stays inside the middle 80% that every launcher shows.
        d.rectangle([0, 0, big, big], fill=YELLOW)
        u = big * 0.62 / 32
        off = (big - 32 * u) / 2
        glyph(d, off, off, u)
    else:
        u = big / 32
        d.rounded_rectangle([0, 0, big - 1, big - 1], radius=8 * u, fill=YELLOW)
        glyph(d, 0, 0, u)
    return img.resize((size, size), Image.LANCZOS)


icon(192, False).save(OUT / 'icon-192.png')
icon(512, False).save(OUT / 'icon-512.png')
icon(512, True).save(OUT / 'icon-maskable-512.png')
print('icons written to', OUT)
