#!/usr/bin/env python3
"""Fit the approved eight whole-body walk poses into one on-demand WebP atlas.

Run from the repository with Pillow installed:
    python3 scripts/generate-walking-motion.py
The source sheet stays unmodified in image-originals. This is animation art,
not a ninth map icon: do not run the static-icon generator over the source.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "image-originals/data/icons/motion/walking-detail-sprite-v1.png"
OUTPUT = ROOT / "data/icons/motion/walking-detail-sprite-v1.webp"
COLS, ROWS = 4, 2
ART_SIZE = 256
FRAME_SIZE = 192
CONTACT_Y = 243
FIGURE_HEIGHT = 230


def build():
    """Use the exact approved grid order, one scale, and a fixed contact line."""
    with Image.open(SOURCE) as source:
        sheet = source.convert("RGBA")
    width, height = sheet.size
    cells, bounds = [], []
    for i in range(COLS * ROWS):
        c, r = i % COLS, i // COLS
        cell = sheet.crop((round(c * width / COLS), round(r * height / ROWS),
                           round((c + 1) * width / COLS), round((r + 1) * height / ROWS)))
        box = cell.getchannel("A").point(lambda alpha: 255 if alpha >= 32 else 0).getbbox()
        if not box:
            raise ValueError(f"Empty walking pose {i + 1}")
        cells.append(cell)
        bounds.append(box)
    # Match the proposed cycle exactly at 256px, then downsample to the
    # on-wire frame size. No per-frame stretching or individual zoom.
    scale = FIGURE_HEIGHT / max(b[3] - b[1] for b in bounds)
    atlas = Image.new("RGBA", (COLS * FRAME_SIZE, ROWS * FRAME_SIZE))
    for i, (cell, box) in enumerate(zip(cells, bounds)):
        size = (round(cell.width * scale), round(cell.height * scale))
        art = cell.resize(size, Image.Resampling.LANCZOS)
        fitted = Image.new("RGBA", (ART_SIZE, ART_SIZE))
        fitted.paste(art, ((ART_SIZE - art.width) // 2, CONTACT_Y - round(box[3] * scale)))
        tile = fitted.resize((FRAME_SIZE, FRAME_SIZE), Image.Resampling.LANCZOS)
        atlas.paste(tile, ((i % COLS) * FRAME_SIZE, (i // COLS) * FRAME_SIZE))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(OUTPUT, "WEBP", quality=88, method=6)
    print(f"{OUTPUT.relative_to(ROOT)}: {atlas.width}x{atlas.height}, {OUTPUT.stat().st_size} bytes")


if __name__ == "__main__":
    build()
