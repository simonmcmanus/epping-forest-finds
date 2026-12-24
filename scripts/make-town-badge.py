#!/usr/bin/env python3
"""Builds a town badge master from a drawn scene, inside the frame the other town badges share.

  python3 scripts/make-town-badge.py <slug>

Only for towns without supplied art (Forest Gate & Manor Park): a town with no scene file is left alone.
Reads scripts/badge-scenes/<slug>.svg (viewBox 0 0 512 768; draw to the edges, the frame
crops it) and writes data/icons/src/town-<slug>-badge.png. The frame's pixels and outline come from
the Chingford master, so every badge is the same shape. Then run
`node scripts/generate-map-icons.js <slug>-badge`, `python3 scripts/optimise_images.py` and
`node scripts/generate-icon-inventory.js`. Needs Pillow and Playwright's Chromium.
"""
import io
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/icons/src"
FRAME_MASTER = SRC / "town-chingford-badge.png"
FRAME_WIDTH = 22  # px of green and cream border at 512 wide

RENDER = """
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
  const page = await browser.newPage({ viewport: { width: 512, height: 768 } });
  const svg = require("fs").readFileSync(process.argv[1], "utf8");
  await page.setContent(`<style>body{margin:0}svg{display:block;width:512px;height:768px}</style>${svg}`);
  process.stdout.write(await page.screenshot());
  await browser.close();
})();
"""


def main(slug):
    scene_path = ROOT / "scripts/badge-scenes" / f"{slug}.svg"
    if not scene_path.exists():
        sys.exit(f"no drawn scene for {slug}: its badge master is supplied art and is not rebuilt here")
    png = subprocess.run(["node", "-e", RENDER, str(scene_path)], check=True, capture_output=True, cwd=ROOT).stdout
    scene = Image.open(io.BytesIO(png)).convert("RGBA")
    frame = Image.open(FRAME_MASTER).convert("RGBA")
    # Mirror the left half over the right: the Chingford picture's branch reaches into its right-hand border.
    half = frame.width // 2
    frame.paste(frame.crop((0, 0, half, frame.height)).transpose(Image.Transpose.FLIP_LEFT_RIGHT), (half, 0))
    outline = frame.getchannel("A")
    inner = outline.point(lambda a: 255 if a > 127 else 0).filter(ImageFilter.MinFilter(FRAME_WIDTH * 2 + 1))
    inner = inner.filter(ImageFilter.GaussianBlur(0.7))
    badge = Image.composite(scene, frame, inner)
    badge.putalpha(ImageChops.lighter(outline, inner))
    badge.save(SRC / f"town-{slug}-badge.png")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
