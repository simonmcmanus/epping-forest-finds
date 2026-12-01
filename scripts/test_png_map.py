#!/usr/bin/env python3
"""
Unit tests for scripts/report/png_map.py: the static map image used in the Ledger email.

Run with:  python3 scripts/test_png_map.py
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.report import png_icon, png_map, render_report  # noqa: E402
from scripts.report.geo import MapProjection  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SQUARE = {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": {
    "type": "Polygon", "coordinates": [[[0.02, 51.60], [0.06, 51.60], [0.06, 51.64], [0.02, 51.64], [0.02, 51.60]]]}}]}


def pixel(png, x, y):
    w, h, rgba = png_icon.load_rgba(png)
    i = (y * w + x) * 4
    return tuple(rgba[i:i + 4])


class MapPngTests(unittest.TestCase):
    def setUp(self):
        self.proj = MapProjection()
        self.finding = {"number": 3, "category": "road", "lon": 0.04, "lat": 51.62, "title": "x"}

    def test_it_is_a_png_at_twice_the_svg_size(self):
        png = png_map.render_map_png(SQUARE, [self.finding], projection=self.proj)
        w, h, _ = png_icon.load_rgba(png)
        self.assertEqual(w, self.proj.width * png_map.SCALE)
        self.assertEqual(h, round(self.proj.height * png_map.SCALE))

    def test_forest_is_green_and_pin_uses_the_category_colour(self):
        png = png_map.render_map_png(SQUARE, [self.finding], projection=self.proj)
        px, py = self.proj.project(0.03, 51.61)
        inside = pixel(png, int(px * png_map.SCALE), int(py * png_map.SCALE))
        outside = pixel(png, 5, 5)
        self.assertLess(inside[0], outside[0], "forest area is darker than the background")
        self.assertGreater(inside[1], inside[0], "forest area is green")
        cx, cy = self.proj.project(0.04, 51.62)
        pin = pixel(png, int(cx * png_map.SCALE) - 9, int(cy * png_map.SCALE) - 9)
        self.assertEqual(pin[:3], (0xfa, 0xb2, 0x19), "road pins are the warning colour")

    def test_no_pins_still_renders(self):
        png = png_map.render_map_png(SQUARE, [], projection=self.proj)
        self.assertTrue(png.startswith(b"\x89PNG"))

    def test_real_forest_renders_small_enough_for_email(self):
        data = render_report.load_json(ROOT / "data" / "epping-forest-land.geojson")
        png = png_map.render_map_png(data, [self.finding], projection=self.proj)
        self.assertLess(len(png), 400_000)

    def test_write_report_publishes_the_map_next_to_the_edition(self):
        sample = render_report.load_json(ROOT / "scripts/report/fixtures/sample-report-data.json")
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "reports" / "epping-forest-ledger-2026-01-01.html"
            render_report.write_report(sample, ROOT, out)
            self.assertTrue((Path(d) / "reports" / "epping-forest-ledger-2026-01-01-map.png").exists())


if __name__ == "__main__":
    unittest.main()
