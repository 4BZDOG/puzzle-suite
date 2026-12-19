"""Draw the site's icons and share card into static/ (dev only, not part of the build).

    python3 tools/seo-images.py

Ported from maths-suite. Re-run after changing the brand colour or wording,
then commit the PNGs. Needs Pillow and the Inter font (falls back to DejaVu Sans).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / 'static'
TEAL = (13, 110, 110)        # --primary-fill, #0d6e6e
TEAL_DARK = (9, 77, 77)
WHITE = (255, 255, 255)
MINT = (191, 235, 230)
INK = (20, 32, 30)           # --text-main

# The favicon's puzzle piece on a 32-unit grid (same shape as static/favicon.svg):
# a body from (8,12) to (24,25) with round knobs (r 3) on its top, right and bottom.
BODY = (8, 12, 24, 25)
KNOBS = [(16, 12), (24, 20), (16, 25)]
KNOB_R = 3


def font(weight, size):
    for p in (f'/usr/share/fonts/opentype/inter/Inter-{weight}.otf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def mark(size, pad=0, radius=7 / 32):
    """The app icon: rounded teal square with the white puzzle piece."""
    s = 4  # supersample, then shrink for smooth edges
    big = size * s
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    inner = big - 2 * pad * s
    off = pad * s
    d.rounded_rectangle([off, off, off + inner - 1, off + inner - 1],
                        radius=int(inner * radius), fill=TEAL)
    k = inner / 32
    x0, y0, x1, y1 = BODY
    d.rectangle([off + x0 * k, off + y0 * k, off + x1 * k, off + y1 * k], fill=WHITE)
    for cx, cy in KNOBS:
        d.ellipse([off + (cx - KNOB_R) * k, off + (cy - KNOB_R) * k,
                   off + (cx + KNOB_R) * k, off + (cy + KNOB_R) * k], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def icons():
    mark(48).save(OUT / 'favicon-48.png')
    mark(192).save(OUT / 'icon-192.png')
    mark(512).save(OUT / 'icon-512.png')
    # Apple touch icon: full-bleed square (iOS rounds the corners itself).
    apple = mark(180, radius=0)
    bg = Image.new('RGB', (180, 180), TEAL)
    bg.paste(apple, (0, 0), apple)
    bg.save(OUT / 'apple-touch-icon.png')


# A small word search for the share card. PLANET (row 3) is circled; STAR, MOON,
# ORBIT and COMET hide in the other rows.
GRID = ['STARKQ',
        'MOONEU',
        'PLANET',
        'CXVLBR',
        'ORBITZ',
        'WCOMET']
ACROSS = [(2, c) for c in range(6)]


def share_card():
    W, H = 1200, 630
    img = Image.new('RGB', (W, H), TEAL)
    d = ImageDraw.Draw(img)
    d.rectangle([0, H - 120, W, H], fill=TEAL_DARK)

    d.rounded_rectangle([80, 92, 80 + 132, 92 + 132], radius=30, fill=WHITE)
    inner = mark(116)
    img.paste(inner, (88, 100), inner)

    d.text((250, 100), 'Puzzle Suite', font=font('Bold', 88), fill=WHITE)
    d.text((254, 204), 'Free vocabulary puzzle maker', font=font('Medium', 40), fill=MINT)

    lines = ['Word search, crossword and word scramble',
             'Vocabulary notes and answer keys',
             'Print-ready PDF from your own word list']
    y = 300
    for ln in lines:
        d.ellipse([86, y + 17, 100, y + 31], fill=MINT)
        d.text((122, y), ln, font=font('SemiBold', 32), fill=WHITE)
        y += 60

    # The word search tile on the right.
    cell, gx, gy = 42, 900, 262
    d.rounded_rectangle([gx - 18, gy - 18, gx + 6 * cell + 18, gy + 6 * cell + 18], radius=18, fill=WHITE)
    r = ACROSS[0][0]
    d.rounded_rectangle([gx + 2, gy + r * cell + 4, gx + 6 * cell - 2, gy + (r + 1) * cell - 4],
                        radius=18, fill=MINT)
    f = font('Bold', 26)
    for ri, row in enumerate(GRID):
        for ci, ch in enumerate(row):
            bx = d.textbbox((0, 0), ch, font=f)
            tw, th = bx[2] - bx[0], bx[3] - bx[1]
            d.text((gx + ci * cell + (cell - tw) / 2 - bx[0], gy + ri * cell + (cell - th) / 2 - bx[1]),
                   ch, font=f, fill=INK)

    d.text((80, H - 84), 'Printable vocabulary worksheets for teachers, in a few clicks',
           font=font('Medium', 34), fill=MINT)
    img.save(OUT / 'og-image.png', optimize=True)


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    icons()
    share_card()
    print('wrote', ', '.join(sorted(p.name for p in OUT.glob('*.png'))))
