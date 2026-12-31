#!/usr/bin/env python3
"""
Shrinks the images the app and website serve, keeping every file name and format.

    pip install Pillow imagequant
    python3 scripts/optimise_images.py

scripts/image-manifest.json records the sha256 of each in-scope PNG as this
script left it. A served file that does not match is new art: it is copied to
image-originals/<same path> (replacing any older original) and then, unless it is
already a palette PNG of an allowed size, rewritten: resized to its rule's
longest side if larger, quantised to 256 colours (libimagequant, dithered) and
packed at maximum zlib. A file that would not get smaller and needs no resize is
left untouched. The one exception: a palette PNG with no matching entry may be
this script's own output if it is smaller than its original and the same shape,
or the same size as an original that is not a palette PNG, so the run stops and
asks which it is. The "responsive" entries are written as square WebP copies of
their source.

Run it again after adding or regenerating any image (gen:icons, fit:icons,
render-home-icons, ...), and commit the manifest with the images. A second run
changes nothing. To redo a file from its original (say its rule was raised), copy
it back from image-originals/ first.
"""
import hashlib
import io
import json
import re
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUDGETS = json.loads((ROOT / "scripts" / "image-budgets.json").read_text())
ORIGINALS = "image-originals"
MANIFEST = "scripts/image-manifest.json"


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


def digest(data):
    return hashlib.sha256(data).hexdigest()


def keep_original(rel):
    target = ROOT / ORIGINALS / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes((ROOT / rel).read_bytes())


def may_be_own_copy(data, original):
    """True when the served palette PNG could be this script's output from the original: a smaller resize
    of the same shape, or a quantised copy of a non-palette original at the same size."""
    full = original.read_bytes()
    width, height = struct.unpack(">II", data[16:24])
    full_width, full_height = struct.unpack(">II", full[16:24])
    if (width, height) == (full_width, full_height):
        return full[25] != 3
    scale = max(width, height) / max(full_width, full_height)
    return scale < 1 and abs(full_width * scale - width) <= 1 and abs(full_height * scale - height) <= 1


def shrink(data, limit, *, max_colors=256, dithering_level=1.0):
    """The PNG bytes resized to fit the limit (if larger) and quantised to a palette."""
    import imagequant  # imported here so that a run with nothing to rewrite needs neither library
    from PIL import Image

    with Image.open(io.BytesIO(data)) as source:
        image = source.convert("RGBA")
    if max(image.size) > limit:
        scale = limit / max(image.size)
        size = tuple(max(1, round(side * scale)) for side in image.size)
        image = image.resize(size, Image.LANCZOS)  # Pillow premultiplies alpha, so no dark fringe
    quantised = imagequant.quantize_pil_image(image, dithering_level=dithering_level, max_colors=max_colors)
    out = io.BytesIO()
    quantised.save(out, "PNG", optimize=True, compress_level=9)
    return out.getvalue()


def optimise(rel, manifest):
    """Rewrites one served PNG if it needs it and records it. Returns True when it did."""
    path = ROOT / rel
    data = path.read_bytes()
    limit = max_side(rel)
    new_art = manifest.get(rel) != digest(data)
    oversize = max(struct.unpack(">II", data[16:24])) > limit  # IHDR width and height
    palette = data[25] == 3  # IHDR colour type
    original = ROOT / ORIGINALS / rel
    # A stale or missing entry (an interrupted run, say) makes our own output look like new art.
    if new_art and palette and original.exists() and may_be_own_copy(data, original):
        raise SystemExit(
            f"{rel} is not in {MANIFEST} but looks like an optimised copy of {ORIGINALS}/{rel}, so nothing "
            f"was overwritten. To keep the original, copy {ORIGINALS}/{rel} over {rel}. If {rel} really "
            f"is new art, delete {ORIGINALS}/{rel}. Then run this again."
        )
    if not oversize:
        if not new_art:
            return False
        if palette:
            keep_original(rel)
            manifest[rel] = digest(data)
            return False

    # Our own output that is now too big (a lowered rule) is redone from the full-size original.
    source = original.read_bytes() if not new_art and original.exists() else data
    palette_override = next((entry for entry in BUDGETS.get("paletteOverrides", [])
                             if re.search(entry["match"], rel)), None)
    out = (shrink(source, limit, max_colors=palette_override["maxColors"],
                  dithering_level=palette_override["dithering"])
           if palette_override else shrink(source, limit))
    if not oversize and len(out) >= len(data):
        if original.exists():
            keep_original(rel)
        manifest[rel] = digest(data)
        return False
    if new_art or not original.exists():
        keep_original(rel)  # before the served file is overwritten
    path.write_bytes(out)
    manifest[rel] = digest(out)
    return True


def write_responsive(entry):
    from PIL import Image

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
    manifest_path = ROOT / MANIFEST
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    try:
        changed = sum(optimise(rel, manifest) for rel in files)
    finally:
        # Written even when a file fails, so the files already rewritten are not taken for new art.
        entries = {rel: manifest[rel] for rel in sorted(files) if rel in manifest}
        manifest_path.write_text(json.dumps(entries, indent=2) + "\n")
    changed += sum(write_responsive(entry) for entry in BUDGETS["responsive"])
    after = total_bytes(files)
    print(f"{changed} files written; in-scope PNGs {before / 1e6:.2f} MB -> {after / 1e6:.2f} MB")
    if changed:
        # The design system's icon inventory records each PNG's pixel size.
        subprocess.run(["node", "scripts/generate-icon-inventory.js"], cwd=ROOT, check=True)


if __name__ == "__main__":
    sys.exit(main())
