#!/usr/bin/env python3
"""
Draws the Ledger email's map picture for an edition that was published without one.

Editions published before the picture existed have no `<edition>-map.png`, so the
email for them (and for the newest one, if it predates the picture) silently left
the map out. This reads the numbered pins straight off the edition's own page,
so the picture matches the page's map exactly, and draws them with the same code
that normal publishing uses (png_map.render_pins_png).

Usage:  python3 scripts/report/backfill_map_png.py reports/epping-forest-ledger-YYYY-MM-DD.html
Writes reports/epping-forest-ledger-YYYY-MM-DD-map.png beside the page. Standard library only.
"""
import html
import json
import re
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
    from scripts.report import png_map  # noqa: E402
    from scripts.report.categories import CATEGORY_STYLES  # noqa: E402
else:
    from . import png_map
    from .categories import CATEGORY_STYLES

COW_ICON_SOURCE = Path("data") / "icons" / "cow.png"
_CATEGORY_BY_VAR = {style["css_var"]: category for category, style in CATEGORY_STYLES.items()}

class BackfillError(Exception):
    """The edition page or repo cannot yield a trustworthy map picture."""


_PIN = re.compile(
    r'<circle class="pin-ring" cx="(?P<x>[-\d.]+)" cy="(?P<y>[-\d.]+)"[^>]*?fill:var\((?P<var>--[\w-]+)\)[^>]*/>'
    r'\s*<text class="pin-num"[^>]*>(?P<n>[^<]*)</text>'
    r'|<path class="cow-pin-body" d="[^"]*?L (?P<cx>[-\d.]+),(?P<cy>[-\d.]+) Z"'
)


def pins_from_edition(page_html):
    """The map's pins in page order: dicts of {number, category, x, y} in SVG units."""
    map_section = re.search(r'<section id="map">([\s\S]*?)</section>', page_html)
    if not map_section:
        raise BackfillError('the page has no <section id="map">, so there is no map to draw')
    pins = []
    for m in _PIN.finditer(map_section.group(1)):
        if m.group("cx"):
            pins.append({"number": "", "category": "grazing", "x": float(m.group("cx")), "y": float(m.group("cy"))})
        else:
            category = _CATEGORY_BY_VAR.get(m.group("var"), "event")
            pins.append({"number": html.unescape(m.group("n")).strip(), "category": category,
                         "x": float(m.group("x")), "y": float(m.group("y"))})
    return pins


def map_png_for_edition(page_html, repo_root):
    repo_root = Path(repo_root)
    pins = pins_from_edition(page_html)
    if any(p["category"] == "grazing" for p in pins) and not (repo_root / COW_ICON_SOURCE).is_file():
        raise BackfillError(f"{COW_ICON_SOURCE} is missing, so the cow pins cannot be drawn")
    forest = json.loads((repo_root / "data" / "epping-forest-land.geojson").read_text(encoding="utf-8"))
    return png_map.render_pins_png(forest, pins, cow_icon_path=repo_root / COW_ICON_SOURCE)


def backfill(edition_path, repo_root):
    edition_path = Path(edition_path)
    out = edition_path.with_name(edition_path.stem + "-map.png")
    out.write_bytes(map_png_for_edition(edition_path.read_text(encoding="utf-8"), repo_root))
    return out


def main():
    if len(sys.argv) != 2:
        print("Usage: backfill_map_png.py <reports/epping-forest-ledger-YYYY-MM-DD.html>", file=sys.stderr)
        return 2
    root = Path(__file__).resolve().parent.parent.parent
    try:
        print(f"wrote {backfill(sys.argv[1], root)}")
    except BackfillError as err:
        print(f"error: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
