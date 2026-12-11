#!/usr/bin/env python3
"""
Unit tests for scripts/report/png_map.py: the static map image used in the Ledger email.

Run with:  python3 scripts/test_png_map.py
"""
import math
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.report import backfill_map_png, png_icon, png_map, render_report, ttf_glyphs  # noqa: E402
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

    def test_it_is_a_png_at_the_current_scale_of_the_svg_size(self):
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

    def test_labels_have_soft_anti_aliased_edges(self):
        bg, ink = png_map.BACKGROUND, png_map.INK_SOFT
        canvas = png_map.Canvas(80, 40, bg)
        canvas.text(40, 20, "EPPING", png_map.LABEL_EM, ink)
        w, h, rgba = png_icon.load_rgba(canvas.to_png())
        reds = {rgba[i * 4] for i in range(w * h)}
        between = [r for r in reds if min(bg[0], ink[0]) + 8 < r < max(bg[0], ink[0]) - 8]
        self.assertIn(ink[0], reds, "the label is drawn in full ink")
        self.assertGreaterEqual(len(between), 3, "label edges blend smoothly from background to ink")

    def test_pin_numbers_stay_legible_on_the_pin_disc(self):
        canvas = png_map.Canvas(60, 60, png_map.WHITE)
        canvas.circle(30, 30, 24, png_map.CATEGORY_RGB["closing"])
        canvas.text(30, 30, "12", png_map.LABEL_EM, png_map.WHITE)
        w, h, rgba = png_icon.load_rgba(canvas.to_png())
        px = {tuple(rgba[(y * w + x) * 4:(y * w + x) * 4 + 3]) for y in range(20, 40) for x in range(15, 45)}
        self.assertIn(png_map.WHITE, px, "digits are solid white")
        self.assertIn(png_map.CATEGORY_RGB["closing"], px, "disc colour remains around the digits")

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


class FontTests(unittest.TestCase):
    """Map text is set in the committed Liberation Sans, read and drawn with the standard library only."""

    def test_the_font_file_is_committed_with_its_licence(self):
        self.assertTrue((ROOT / "assets/fonts/LiberationSans-Regular.ttf").exists())
        self.assertIn("SIL OPEN FONT LICENSE", (ROOT / "assets/fonts/OFL.txt").read_text())

    def test_the_reader_gives_sensible_advance_widths(self):
        font = ttf_glyphs.TrueTypeFont.load(png_map.FONT_PATH)
        self.assertGreater(font.advance("A"), 0)
        self.assertGreater(font.advance("W"), font.advance("I"), "wide letters advance further than narrow ones")
        self.assertGreater(font.advance(" "), 0)
        self.assertGreater(len(font.outline("A")), 1, "A has an outer contour and a counter")

    def test_text_has_solid_ink_and_anti_aliased_edges_inside_its_box(self):
        bg, ink = png_map.BACKGROUND, png_map.INK_SOFT
        canvas = png_map.Canvas(240, 80, bg)
        canvas.text(120, 40, "EPPING", png_map.LABEL_EM, ink)
        width, cap = png_map.text_size("EPPING", png_map.LABEL_EM)
        w, h, rgba = png_icon.load_rgba(canvas.to_png())
        inked = [(i % w, i // w) for i in range(w * h) if tuple(rgba[i * 4:i * 4 + 3]) != bg]
        solid = [p for p in inked if tuple(rgba[(p[1] * w + p[0]) * 4:(p[1] * w + p[0]) * 4 + 3]) == ink]
        self.assertGreater(len(solid), 100, "strokes have fully inked pixels")
        self.assertGreater(len(inked) - len(solid), 100, "edges are blended, not hard")
        xs, ys = [p[0] for p in inked], [p[1] for p in inked]
        self.assertGreaterEqual(min(xs), 120 - width / 2 - 2)
        self.assertLessEqual(max(xs), 120 + width / 2 + 2)
        self.assertGreaterEqual(min(ys), 40 - cap / 2 - 2)
        self.assertLessEqual(max(ys), 40 + cap / 2 + 2, "capitals sit on the baseline, nothing hangs below")

    def test_round_letters_are_curved_not_blocky(self):
        canvas = png_map.Canvas(60, 60, png_map.WHITE)
        canvas.text(30, 30, "O", 40, (0, 0, 0))
        w, h, rgba = png_icon.load_rgba(canvas.to_png())
        greys = {rgba[i * 4] for i in range(w * h)}
        self.assertGreater(len(greys), 12, "a round letter has many grey levels along its edge")


class PlacementTests(unittest.TestCase):
    """Town labels and pins keep clear of each other; pins stay attached to their point."""

    def setUp(self):
        self.proj = MapProjection()
        from scripts.report.places import TOWNS
        town = next(t for t in TOWNS if t["name"] == "Waltham Abbey")
        self.tx, self.ty = self.proj.project(town["lon"], town["lat"])
        # a pin whose default disc sits right on the town's default label (below its dot)
        self.pins = [{"number": 3, "category": "event", "x": self.tx, "y": self.ty + 12},
                     {"number": 4, "category": "road", "x": self.tx, "y": self.ty + 12}]

    def ink_pixels(self, png):
        w, h, rgba = png_icon.load_rgba(png)
        sc = png_map.SCALE
        x0, x1 = int((self.tx - 60) * sc), int((self.tx + 60) * sc)
        y0, y1 = int((self.ty - 24) * sc), int((self.ty + 24) * sc)
        return sum(1 for y in range(y0, y1) for x in range(x0, x1)
                   if tuple(rgba[(y * w + x) * 4:(y * w + x) * 4 + 3]) == png_map.INK_SOFT)

    def test_a_pin_does_not_hide_the_town_label(self):
        bare = self.ink_pixels(png_map.render_pins_png(SQUARE, [], projection=self.proj))
        with_pins = self.ink_pixels(png_map.render_pins_png(SQUARE, self.pins, projection=self.proj))
        self.assertGreater(with_pins, bare * 0.95, "the whole Waltham Abbey label is still visible")

    def test_no_pin_disc_overlaps_a_label_and_stacked_pins_are_pulled_apart(self):
        layout = png_map.layout_map(self.proj, self.pins)
        self.assertEqual(len(layout["pins"]), 2)
        for pin in layout["pins"]:
            for label in layout["labels"]:
                self.assertFalse(png_map.discs_touch_box(pin["cx"], pin["cy"], pin["radius"], label["box"]),
                                 f"pin {pin['number']} covers {label['name']}")
        a, b = layout["pins"]
        self.assertGreaterEqual(math.hypot(a["cx"] - b["cx"], a["cy"] - b["cy"]), png_map.PIN_SEPARATION * png_map.SCALE - 1e-6, "numbers of stacked pins stay readable")

    def test_moved_pins_stay_close_to_their_point_and_get_a_leader(self):
        layout = png_map.layout_map(self.proj, self.pins)
        moved = 0
        for pin in layout["pins"]:
            drift = math.hypot(pin["cx"] - pin["x"], pin["cy"] - pin["y"]) / png_map.SCALE
            self.assertLessEqual(drift, png_map.PIN_NUDGE_MAX + 1e-6)
            moved += drift > 0.5
        self.assertGreaterEqual(moved, 1, "two pins on one point cannot both stay put")

    def test_placement_is_deterministic(self):
        self.assertEqual(png_map.layout_map(self.proj, self.pins), png_map.layout_map(self.proj, self.pins))

    def test_the_real_edition_layout_has_no_pin_over_a_label(self):
        page = (ROOT / "reports/epping-forest-ledger-2026-12-06.html")
        if not page.exists():
            self.skipTest("edition page not in checkout")
        pins = backfill_map_png.pins_from_edition(page.read_text(encoding="utf-8"))
        layout = png_map.layout_map(self.proj, pins, cow_icon=True)
        for pin in layout["pins"]:
            for label in layout["labels"]:
                self.assertFalse(png_map.discs_touch_box(pin["cx"], pin["cy"], pin["radius"], label["box"]),
                                 f"pin {pin['number']} covers {label['name']}")


class PinSpacingTests(unittest.TestCase):
    """Pin discs never overlap each other, and a moved pin stays attached to its point."""

    def setUp(self):
        self.proj = MapProjection()
        x1, y1 = self.proj.search_area_corners()[0]
        x2, y2 = self.proj.search_area_corners()[2]
        self.mid = ((x1 + x2) / 2, (y1 + y2) / 2)
        self.bounds = (x1 * png_map.SCALE, y1 * png_map.SCALE, x2 * png_map.SCALE, y2 * png_map.SCALE)

    def test_two_pins_closer_than_two_disc_radii_do_not_overlap_and_stay_within_the_cap(self):
        mx, my = self.mid
        pins = [{"number": 6, "category": "event", "x": mx, "y": my},
                {"number": 11, "category": "event", "x": mx + 8, "y": my}]
        layout = png_map.layout_map(self.proj, pins)
        a, b = layout["pins"]
        gap = math.hypot(a["cx"] - b["cx"], a["cy"] - b["cy"])
        self.assertGreater(gap, a["radius"] + b["radius"], "pin discs do not overlap")
        for pin in layout["pins"]:
            drift = math.hypot(pin["cx"] - pin["x"], pin["cy"] - pin["y"]) / png_map.SCALE
            self.assertLessEqual(drift, png_map.PIN_NUDGE_MAX + 1e-6)

    def test_a_pin_at_the_edge_of_the_search_area_is_placed_fully_inside_it(self):
        mx, my = self.mid
        left = self.bounds[0] / png_map.SCALE
        pins = [{"number": 1, "category": "event", "x": left, "y": my}]
        pin = png_map.layout_map(self.proj, pins)["pins"][0]
        r = pin["radius"]
        self.assertGreaterEqual(pin["cx"] - r, self.bounds[0] - 1e-6)
        self.assertLessEqual(pin["cx"] + r, self.bounds[2] + 1e-6)
        self.assertGreaterEqual(pin["cy"] - r, self.bounds[1] - 1e-6)
        self.assertLessEqual(pin["cy"] + r, self.bounds[3] + 1e-6)
        self.assertLessEqual(math.hypot(pin["cx"] - pin["px"], pin["cy"] - pin["py"]) / png_map.SCALE,
                             png_map.PIN_NUDGE_MAX + 1e-6)


class KerningTests(unittest.TestCase):
    def setUp(self):
        self.font = ttf_glyphs.TrueTypeFont.load(png_map.FONT_PATH)

    def test_known_pairs_tighten(self):
        for pair in ("AV", "LT", "TA"):
            self.assertLess(self.font.kerning(pair[0], pair[1]), 0, pair)
        self.assertEqual(self.font.kerning("E", "E"), 0)

    def test_set_text_is_narrower_than_the_sum_of_its_advances(self):
        width, _ = png_map.text_size("AV", 100)
        plain = (self.font.advance("A") + self.font.advance("V")) * 100 / self.font.units_per_em
        self.assertLess(width, plain)

    def test_a_font_without_a_kern_table_is_set_with_no_kerning(self):
        font = ttf_glyphs.TrueTypeFont(png_map.FONT_PATH.read_bytes())  # a private copy, not the shared cached font
        self.assertLess(font.kerning("A", "V"), 0)
        font.tables.pop("kern")
        font._kern = None
        self.assertEqual(font.kerning("A", "V"), 0)


class CanvasTextTests(unittest.TestCase):
    def test_a_label_running_past_the_right_edge_is_clipped_not_wrapped(self):
        bg, ink = png_map.BACKGROUND, png_map.INK_SOFT
        wide = png_map.Canvas(60, 40, bg)
        wide.text(70, 20, "EPPING", png_map.LABEL_EM, ink)
        self.assertEqual(len(wide.px), 60 * 40 * 3)
        reference = png_map.Canvas(200, 40, bg)
        reference.text(70, 20, "EPPING", png_map.LABEL_EM, ink)
        for y in range(40):
            self.assertEqual(bytes(wide.px[y * 60 * 3:(y + 1) * 60 * 3]),
                             bytes(reference.px[y * 200 * 3:y * 200 * 3 + 60 * 3]), f"row {y}")
        # nothing wrapped onto the left edge
        self.assertTrue(all(tuple(wide.px[(y * 60) * 3:(y * 60) * 3 + 3]) == bg for y in range(40)))

    def test_a_label_off_every_edge_does_not_raise(self):
        canvas = png_map.Canvas(30, 30, png_map.BACKGROUND)
        for cx, cy in ((-20, 15), (50, 15), (15, -5), (15, 40)):
            canvas.text(cx, cy, "WALTHAM", png_map.LABEL_EM, png_map.INK_SOFT)
        self.assertEqual(len(canvas.px), 30 * 30 * 3)


class GlyphCacheTests(unittest.TestCase):
    def test_the_same_label_twice_gives_identical_bytes_and_the_repeat_is_not_slower(self):
        import time
        runs = []
        for _ in range(2):
            canvas = png_map.Canvas(500, 80, png_map.BACKGROUND)
            t0 = time.perf_counter()
            canvas.text(250, 40, "WALTHAM ABBEY", 37, png_map.INK_SOFT)  # an em size no other test uses
            runs.append((time.perf_counter() - t0, bytes(canvas.px)))
        self.assertEqual(runs[0][1], runs[1][1])
        self.assertLess(runs[1][0], runs[0][0] * 0.8, "a repeated label reuses cached glyph shapes")

    def test_the_font_is_parsed_once_per_file_and_glyphs_are_kept_for_reuse(self):
        self.assertIs(ttf_glyphs.TrueTypeFont.load(png_map.FONT_PATH), ttf_glyphs.TrueTypeFont.load(png_map.FONT_PATH))
        canvas = png_map.Canvas(300, 60, png_map.BACKGROUND)
        canvas.text(150, 30, "LOUGHTON", png_map.LABEL_EM, png_map.INK_SOFT)
        held = ttf_glyphs.cache_sizes()[1]
        self.assertGreaterEqual(held, 6)
        canvas.text(150, 30, "LOUGHTON", png_map.LABEL_EM, png_map.INK_SOFT)
        self.assertEqual(ttf_glyphs.cache_sizes()[1], held, "a repeated label adds nothing new")


class BackfillTests(unittest.TestCase):
    """An edition published without its map picture gets one that matches the page's own map."""

    def setUp(self):
        self.sample = render_report.load_json(ROOT / "scripts/report/fixtures/sample-report-data.json")
        self.page = render_report.render_report(self.sample, ROOT)

    def test_the_picture_has_the_numbered_pins_in_the_colours_the_page_shows(self):
        pins = backfill_map_png.pins_from_edition(self.page)
        findings, _ = render_report.normalize_findings(self.sample)
        numbers = sorted(str(f["number"]) for f in findings if render_report.is_pinned(f) and f["category"] != "grazing")
        self.assertGreater(len(numbers), 0)
        self.assertEqual(sorted(p["number"] for p in pins if p["category"] != "grazing"), numbers)
        png = backfill_map_png.map_png_for_edition(self.page, ROOT)
        for pin in png_map.layout_map(MapProjection(), pins)["pins"]:
            if pin["category"] == "grazing":
                continue
            colour = png_map.CATEGORY_RGB[pin["category"]]
            got = pixel(png, int(pin["cx"]) - 20, int(pin["cy"]))
            self.assertEqual(got[:3], colour, f"pin {pin['number']} colour")

    def test_the_picture_matches_the_one_publishing_draws(self):
        published = render_report.render_map_image(self.sample, ROOT)
        self.assertEqual(backfill_map_png.map_png_for_edition(self.page, ROOT), published)

    def test_it_writes_the_picture_beside_the_page(self):
        with tempfile.TemporaryDirectory() as d:
            page = Path(d) / "epping-forest-ledger-2026-01-01.html"
            page.write_text(self.page, encoding="utf-8")
            out = backfill_map_png.backfill(page, ROOT)
            self.assertEqual(out.name, "epping-forest-ledger-2026-01-01-map.png")
            self.assertTrue(out.read_bytes().startswith(b"\x89PNG"))

    def test_a_page_without_a_map_section_fails_and_writes_no_picture(self):
        with tempfile.TemporaryDirectory() as d:
            page = Path(d) / "epping-forest-ledger-2026-01-01.html"
            page.write_text("<html><body><p>No map here</p></body></html>", encoding="utf-8")
            with self.assertRaises(backfill_map_png.BackfillError):
                backfill_map_png.backfill(page, ROOT)
            self.assertEqual(list(Path(d).glob("*.png")), [])
            result = subprocess.run([sys.executable, str(ROOT / "scripts/report/backfill_map_png.py"), str(page)],
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("map", result.stderr)
            self.assertEqual(list(Path(d).glob("*.png")), [])

    def test_a_missing_cow_icon_fails_instead_of_drawing_blank_dots(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "data").mkdir()
            shutil.copy(ROOT / "data/epping-forest-land.geojson", Path(d) / "data")
            self.assertIn("grazing", [p["category"] for p in backfill_map_png.pins_from_edition(self.page)])
            with self.assertRaises(backfill_map_png.BackfillError):
                backfill_map_png.map_png_for_edition(self.page, d)


if __name__ == "__main__":
    unittest.main()
