#!/usr/bin/env python3
"""
Shrinks the images the app and website serve, keeping every file name and format.

    pip install Pillow imagequant
    python3 scripts/optimise_images.py

For each PNG in scope (scripts/image-budgets.json) that is not already a palette
PNG of an allowed size, the source is copied to image-originals/<same path>, then
the served file is rewritten: resized to its rule's longest side if larger,
quantised to 256 colours (libimagequant, dithered) and packed at maximum zlib.
A file that would not get smaller and needs no resize is left untouched. The
"responsive" entries are written as square WebP copies of their source.

Run it again after adding or regenerating any image (gen:icons, fit:icons,
render-home-icons, ...). A second run changes nothing. To redo a file from its
original (say its rule was raised), copy it back from image-originals/ first.
"""
import io
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import imagequant
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BUDGETS = json.loads((ROOT / "scripts" / "image-budgets.json").read_text())
ORIGINALS = "image-originals"


def in_scope():
    excluded = [re.compile(pattern) for pattern in BUDGETS["exclude"]]
    for top in BUDGETS["roots"]:
        for path in sorted((ROOT / top).rglob("*.png")):
            rel = path.relative_to(ROOT).as_posix()
            if not any(pattern.search(rel) for pattern in excluded):
                yield rel


def max_side(rel):
    for rule in BUDGETS["rules"]:
        if re.search(rule["match"], rel):
            return rule["max"]
    raise SystemExit(f"no size rule matches {rel}: add one to scripts/image-budgets.json")


def keep_original(rel):
    target = ROOT / ORIGINALS / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / rel, target)


def optimise(rel):
    """Rewrites one served PNG if it needs it. Returns True when it did."""
    path = ROOT / rel
    data = path.read_bytes()
    limit = max_side(rel)
    palette = data[25] == 3  # IHDR colour type
    has_original = (ROOT / ORIGINALS / rel).exists()
    with Image.open(io.BytesIO(data)) as source:
        oversize = max(source.size) > limit
        if palette and not oversize:
            if not has_original:
                keep_original(rel)
            return False
        image = source.convert("RGBA")

    if oversize:
        scale = limit / max(image.size)
        size = tuple(max(1, round(side * scale)) for side in image.size)
        image = image.resize(size, Image.LANCZOS)  # Pillow premultiplies alpha, so no dark fringe
    quantised = imagequant.quantize_pil_image(image, dithering_level=1.0, max_colors=256)
    out = io.BytesIO()
    quantised.save(out, "PNG", optimize=True, compress_level=9)
    out = out.getvalue()

    # A palette file here is an earlier output of this script: never let it replace the true original.
    if not palette or not has_original:
        if not oversize and len(out) >= len(data):
            if has_original:
                keep_original(rel)
            return False
        keep_original(rel)
    path.write_bytes(out)
    return True


def write_responsive(entry):
    changed = 0
    with Image.open(ROOT / entry["source"]) as source:
        image = source.convert("RGB")
    side = min(image.size)
    left, top = (image.width - side) // 2, (image.height - side) // 2
    square = image.crop((left, top, left + side, top + side))
    for output in entry["outputs"]:
        out = io.BytesIO()
        square.resize((output["size"], output["size"]), Image.LANCZOS).save(out, "WEBP", quality=entry["quality"], method=6)
        path = ROOT / output["file"]
        if not path.exists() or path.read_bytes() != out.getvalue():
            path.write_bytes(out.getvalue())
            changed += 1
    return changed


def total_bytes(files):
    return sum((ROOT / rel).stat().st_size for rel in files)


def main():
    files = list(in_scope())
    before = total_bytes(files)
    changed = sum(optimise(rel) for rel in files)
    changed += sum(write_responsive(entry) for entry in BUDGETS["responsive"])
    after = total_bytes(files)
    print(f"{changed} files written; in-scope PNGs {before / 1e6:.2f} MB -> {after / 1e6:.2f} MB")
    if changed:
        # The design system's icon inventory records each PNG's pixel size.
        subprocess.run(["node", "scripts/generate-icon-inventory.js"], cwd=ROOT, check=True)


if __name__ == "__main__":
    sys.exit(main())
