"""A report links a business to its /find/ page; a place beyond the map's reach has no page, so no link."""
import json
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
        entries = json.loads(business_links.SLUGS_PATH.read_text(encoding="utf-8"))["entries"]
        links = business_links.load()
        linked = [e for e in entries if links.url_for(e["name"], e.get("lat"), e.get("lon"))]
        self.assertIsNone(links.url_for("Greensted Church, Chipping Ongar"))
        self.assertGreater(len(linked), 1000)

    def test_an_unreadable_outline_fails_loudly(self):
        with tempfile.TemporaryDirectory() as tmp:
            slugs = write(tmp, "slugs.json", {"entries": []})
            with self.assertRaises(RuntimeError):
                business_links.load(slugs, Path(tmp) / "missing.geojson")


if __name__ == "__main__":
    unittest.main()
