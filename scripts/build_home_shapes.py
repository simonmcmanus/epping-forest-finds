#!/usr/bin/env python3
"""The homepage's own copies of the 3D map's shape sheets, at half their size.

The homepage's forest (places-map/src/story/near.js) stands the app's 3D shapes and platforms at its stops,
where they are seen from much further off than in the app. Every sheet of data/places-map/shaped/ and platforms/
has a copy in assets/home/shapes/, by rule and not by a list, and from.json says which sheet each was made from:
test/image-budget.test.js fails when one is missing, left over or behind. Only what has changed is made again.

    python3 scripts/build_home_shapes.py
"""
import hashlib
import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FROM = ROOT / "data/places-map"
TO = ROOT / "assets/home/shapes"
KINDS = ("shaped", "platforms")
QUALITY = 74


def half(sheet):
    """Half as large. What is clear keeps the colour of what is beside it, so that no dark line comes round the edges."""
    whole = sheet.convert("RGBA").convert("RGBa")
    size = tuple(max(1, round(side / 2)) for side in sheet.size)
    small = whole.resize(size, Image.LANCZOS).convert("RGBA")
    under = small.copy()
    for step in (64, 16, 4):
        wash = whole.resize([max(1, side // step) for side in size], Image.BOX).resize(size, Image.BILINEAR).convert("RGBA")
        solid = Image.merge("RGBA", (*wash.split()[:3], Image.new("L", size, 255)))
        under = solid if step == 64 else Image.composite(solid, under, wash.split()[3].point(lambda a: 255 if a > 8 else 0))
    alpha = small.split()[3]
    colours = Image.composite(small.convert("RGB"), under.convert("RGB"), alpha.point(lambda a: 255 if a > 8 else 0))
    return Image.merge("RGBA", (*colours.split(), alpha))


def main():
    record = TO / "from.json"
    known = json.loads(record.read_text()) if record.exists() else {}
    made = {}
    for kind in KINDS:
        (TO / kind).mkdir(parents=True, exist_ok=True)
        for sheet in sorted((FROM / kind).glob("*.webp")):
            name = f"{kind}/{sheet.name}"
            made[name] = hashlib.sha256(sheet.read_bytes()).hexdigest()[:16]
            target = TO / name
            budget = min(64000, int(sheet.stat().st_size * 0.75))
            if known.get(name) != made[name] or not target.exists() or target.stat().st_size > budget:
                image = half(Image.open(sheet))
                for quality in range(QUALITY, 7, -6):
                    image.save(target, "WEBP", quality=quality, alpha_quality=80, method=6, exact=True)
                    if target.stat().st_size <= budget:
                        break
        for old in (TO / kind).glob("*.webp"):
            if f"{kind}/{old.name}" not in made:
                old.unlink()
    record.write_text(json.dumps(made, indent=0) + "\n")
    print(f"{len(made)} sheets, {sum((TO / name).stat().st_size for name in made) // 1024} KB")


if __name__ == "__main__":
    main()
