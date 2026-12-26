#!/usr/bin/env python3
"""The painted cut edge of the land of the 3D Places map, data/places-map/edge/cliff.webp.

Made from two source strips (4096x1024, clear above and below) that are kept in the branch
codex/church-landmark-tree-map-icons:

    python3 scripts/build_places_edge.py [folder with ground-cliff.png and ground-cliff-2.png]

One 1024x512 picture: the strip that repeats in its top half and the rare one, with the big root, under it. The colours are
kept multiplied by the transparency (the shader divides them out again), so that the smaller copies of it have no pale or
dark halo. How it lies on the wall is in `EDGE` (places-map/src/constants.js): CUT, ROW and PAD here and there must agree.
Needs Pillow. Weight: places3dEdge in scripts/image-budgets.json.
"""
import io
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRANCH = "origin/codex/church-landmark-tree-map-icons:assets/towns/landmarks/"
OUT = ROOT / "data/places-map/edge/cliff.webp"
# What is cut from each source (the rows from the tips of the ferns to the last crumb at the foot), and where it goes.
CUT = (45, 965)
SIZE = (1024, 512)
ROW, PAD = 230, 13


def read(folder, name):
    if folder:
        return (Path(folder) / name).read_bytes()
    return subprocess.run(["git", "show", BRANCH + name], cwd=ROOT, check=True, capture_output=True).stdout


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else None
    most = json.loads((ROOT / "scripts/image-budgets.json").read_text())["places3dEdge"]["maxFileBytes"]
    atlas = Image.new("RGBA", SIZE, (0, 0, 0, 0))
    for i, name in enumerate(("ground-cliff.png", "ground-cliff-2.png")):
        source = Image.open(io.BytesIO(read(folder, name))).convert("RGBA").convert("RGBa")
        small = source.resize((SIZE[0], ROW), Image.LANCZOS, box=(0, CUT[0], source.width, CUT[1]))
        atlas.paste(Image.frombytes("RGBA", small.size, small.tobytes()), (0, SIZE[1] // 2 * i + PAD))
    for quality in range(86, 40, -2):
        out = io.BytesIO()
        atlas.save(out, "WEBP", quality=quality, alpha_quality=60, method=6, exact=True)
        if out.tell() <= most:
            break
    else:
        sys.exit("cliff.webp cannot be made small enough")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(out.getvalue())
    print(f"cliff.webp: {SIZE[0]}x{SIZE[1]}, {out.tell()} bytes at quality {quality}")


if __name__ == "__main__":
    main()
