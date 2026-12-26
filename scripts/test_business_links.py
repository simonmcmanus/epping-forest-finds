"""A report links a business to its /find/ page; a place beyond the map's reach has no page, so no link."""
import json
import shutil
import subprocess
import re
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "report"))
import business_links  # noqa: E402

FOREST = {
    "type": "FeatureCollection",
    "features": [{"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[[0, 51.6], [0.1, 51.6], [0.1, 51.7], [0, 51.7], [0, 51.6]]]}}],
}


def write(directory, name, data):
    path = Path(directory) / name
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


class BusinessLinksAccentTest(unittest.TestCase):
    def test_a_name_typed_without_its_accent_links_to_the_accented_page_and_back(self):
        links = business_links.BusinessLinks([
            {"slug": "caffe-nero", "name": "Caff\u00e8 Nero"},
            {"slug": "plain-italian", "name": "Plain Italian"},
        ])
        self.assertEqual(links.url_for("Caffe Nero"), "/find/caffe-nero/")
        self.assertEqual(links.url_for("Pl\u00e1in Italian"), "/find/plain-italian/")

    def test_two_places_differing_only_by_accent_link_only_when_the_coordinate_picks_one(self):
        links = business_links.BusinessLinks([
            {"slug": "station-accented", "name": "Station Caf\u00e9", "lat": 51.61, "lon": 0.0},
            {"slug": "station-plain", "name": "Station Cafe", "lat": 51.63, "lon": 0.0},
        ])
        for title in ("Station Cafe", "Station Caf\u00e9"):
            self.assertIsNone(links.url_for(title))
            self.assertEqual(links.url_for(title, 51.61, 0.0), "/find/station-accented/")
            self.assertEqual(links.url_for(title, 51.63, 0.0), "/find/station-plain/")


class BusinessLinksReachTest(unittest.TestCase):
    def test_a_place_beyond_the_reach_gets_no_link_and_one_inside_does(self):
        with tempfile.TemporaryDirectory() as tmp:
            slugs = write(tmp, "slugs.json", {"entries": [
                {"slug": "near-cafe", "name": "Near Cafe", "lat": 51.65, "lon": 0.05},
                {"slug": "far-church", "name": "Far Church", "lat": 51.65, "lon": 0.5},
            ]})
            forest = write(tmp, "forest.geojson", FOREST)
            links = business_links.load(slugs, forest)
            self.assertEqual(links.url_for("Near Cafe"), "/find/near-cafe/")
            self.assertIsNone(links.url_for("Far Church"))

    def test_the_real_data_drops_exactly_the_places_the_build_drops(self):
        # The JS page build (scripts/lib/map-reach.js) is the other copy of the reach: the places it drops must be the
        # ones dropped here, whichever they are.
        if shutil.which("node") is None:
            self.skipTest("node is not available")
        root = Path(__file__).resolve().parent.parent
        script = "const k=new Set(require('./scripts/generate-business-pages.js').loadBusinessIndex().map(e=>e.slug));" \
                 "const all=require('./data/business-slugs.json').entries;" \
                 "console.log(JSON.stringify(all.filter(e=>!k.has(e.slug)).map(e=>e.slug)))"
        built = json.loads(subprocess.run(["node", "-e", script], cwd=root, check=True, capture_output=True, text=True).stdout)
        entries = json.loads(business_links.SLUGS_PATH.read_text(encoding="utf-8"))["entries"]
        within = business_links.within_reach_filter()
        dropped = {e["slug"] for e in entries if not within(e.get("lon"), e.get("lat"))}
        self.assertTrue(dropped, "the shipped data has a place beyond the reach, so the filter is exercised")
        self.assertEqual(dropped, set(built))

    def test_the_margin_matches_the_page_builds(self):
        source = (Path(__file__).resolve().parent / "lib" / "map-reach.js").read_text(encoding="utf-8")
        match = re.search(r"MAP_REACH_MARGIN_METRES\s*=\s*(\d+)", source)
        self.assertIsNotNone(match)
        self.assertEqual(business_links.MAP_REACH_MARGIN_METRES, int(match.group(1)))

    def test_the_report_renderer_imports_without_the_outline_and_fails_when_it_links(self):
        import importlib
        from unittest import mock
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
        from scripts.report import business_links as links_module, render_report
        try:
            with mock.patch.object(links_module, "load", side_effect=RuntimeError("no outline")):
                importlib.reload(render_report)  # must not raise at import
                with self.assertRaises(RuntimeError):
                    render_report.business_links_url({"title": "Anything"})
        finally:
            importlib.reload(render_report)


    def test_an_unreadable_outline_fails_loudly(self):
        with tempfile.TemporaryDirectory() as tmp:
            slugs = write(tmp, "slugs.json", {"entries": []})
            with self.assertRaises(RuntimeError):
                business_links.load(slugs, Path(tmp) / "missing.geojson")

if __name__ == "__main__":
    unittest.main()
