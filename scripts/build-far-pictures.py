#!/usr/bin/env python3
"""Build only optional distant landmark WebPs from the larger existing runtime painting.
Original art and both standard and close paintings are never rewritten.
A low tier is kept only when it is smaller and preserves the same crop/aspect.
"""
import hashlib
import json
from io import BytesIO
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent / "data/places-map"
OUT = ROOT / "far"
RECORD = ROOT.parent.parent / "places-map/data/far-pictures.json"
HEIGHT = 256
ART = {"trees.webp", "cows.webp", "bushes.webp", "london.webp"}


def generate():
    OUT.mkdir(exist_ok=True)
    made = {}
    for normal in sorted(ROOT.glob("*.webp")):
        if normal.name in ART:
            continue
        close = ROOT / "close" / normal.name
        if not close.exists():
            continue
        with Image.open(normal) as existing, Image.open(close) as source:
            w, h = existing.size
            if h <= HEIGHT or abs((source.width / source.height) / (w / h) - 1) > .01:
                continue
            size = (round(w * HEIGHT / h), HEIGHT)
            # Premultiplied alpha preserves anti-aliased silhouettes. Keep RGB and alpha
            # detail on the newly resampled image; never reduce its opacity precision.
            whole = source.convert("RGBA").convert("RGBa")
            image = whole.resize(size, Image.Resampling.LANCZOS).convert("RGBA")
            # Colour the clear pixels from their neighbour (as the homepage's
            # shape-sheet generator does) so mipmaps never make a dark fringe.
            under = image.copy()
            for step in (64, 16, 4):
                wash = whole.resize([max(1, side // step) for side in size], Image.Resampling.BOX).resize(size, Image.Resampling.BILINEAR).convert("RGBA")
                solid = Image.merge("RGBA", (*wash.split()[:3], Image.new("L", size, 255)))
                under = solid if step == 64 else Image.composite(solid, under, wash.getchannel("A").point(lambda a: 255 if a > 8 else 0))
            alpha = image.getchannel("A")
            colour = Image.composite(image.convert("RGB"), under.convert("RGB"), alpha.point(lambda a: 255 if a > 8 else 0))
            image = Image.merge("RGBA", (*colour.split(), alpha))
            out = BytesIO()
            image.save(out, "WEBP", quality=80, alpha_quality=100, method=6, exact=True)
            encoded = out.getvalue()
            if len(encoded) >= normal.stat().st_size:
                continue
            (OUT / normal.name).write_bytes(encoded)
            made[normal.name] = {"normal": hashlib.sha256(normal.read_bytes()).hexdigest(), "close": hashlib.sha256(close.read_bytes()).hexdigest(), "far": hashlib.sha256(encoded).hexdigest()}
    for old in OUT.glob("*.webp"):
        if old.name not in made:
            old.unlink()
    RECORD.write_text(json.dumps(made, indent=2) + "\n")
    print(f"{len(made)} distant pictures, {sum((OUT / n).stat().st_size for n in made)} bytes")


if __name__ == "__main__":
    generate()
