import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from environment_data import round_coordinates, split_features

ENV_PROPS = {"id": "way/1", "name": "Pond", "featureType": "hydrology_area", "waterway": None, "height": None}


def feature(fid, feature_type, props=None, coords=None):
    properties = {"id": fid, "featureType": feature_type, "name": None, "height": None, "building:levels": None, "railway": None}
    properties.update(props or {})
    return {"type": "Feature", "id": fid, "geometry": {"type": "Polygon", "coordinates": coords or [[[0.1234567, 51.1234567], [0.2234567, 51.1234567], [0.1234567, 51.2234567], [0.1234567, 51.1234567]]]}, "properties": properties}


class SplitFeaturesTest(unittest.TestCase):
    def test_buildings_go_only_to_the_buildings_list(self):
        env, buildings = split_features([feature("way/1", "hydrology_area"), feature("way/2", "building")])
        self.assertEqual([f["id"] for f in env], ["way/1"])
        self.assertEqual([f["id"] for f in buildings], ["way/2"])

    def test_environment_features_drop_null_properties_and_round_to_6dp(self):
        env, _ = split_features([feature("way/1", "hydrology_area", {"name": "Pond"})])
        self.assertEqual(env[0]["properties"], {"id": "way/1", "featureType": "hydrology_area", "name": "Pond"})
        self.assertEqual(env[0]["geometry"]["coordinates"][0][0], [0.123457, 51.123457])

    def test_buildings_keep_only_height_and_levels_at_5dp(self):
        _, buildings = split_features([feature("way/2", "building", {"building:levels": "2", "name": "Hall"})])
        self.assertEqual(buildings[0]["properties"], {"building:levels": "2"})
        self.assertEqual(buildings[0]["geometry"]["coordinates"][0][0], [0.12346, 51.12346])

    def test_points_and_lines_are_rounded(self):
        self.assertEqual(round_coordinates([0.1234567, 51.7654321], 6), [0.123457, 51.765432])
        self.assertEqual(round_coordinates([[1.0000004, 2.0], [3.5, 4.5]], 6), [[1.0, 2.0], [3.5, 4.5]])


class AddRelationsTest(unittest.TestCase):
    def test_relations_are_added_after_what_is_there_without_drawing_water_twice(self):
        def way(i, first, nodes):
            return {"type": "way", "id": i, "nodes": [first + n for n in nodes]}

        def square(first, lon, lat):
            return [{"type": "node", "id": first + n, "lon": lon + x, "lat": lat + y}
                    for n, (x, y) in enumerate([(0, 0), (0.01, 0), (0.01, 0.01), (0, 0.01)])]

        def lake(i, ref):
            return {"type": "relation", "id": i, "tags": {"type": "multipolygon", "natural": "water"},
                    "members": [{"type": "way", "ref": ref, "role": "outer"}]}

        elements = [lake(900, 1), lake(901, 2), lake(902, 3),
                    way(1, 10, [0, 1, 2, 3, 0]), way(2, 20, [0, 1, 2, 3, 0]), way(3, 30, [0, 1, 2, 3, 0]),
                    *square(10, 0.05, 51.6), *square(20, 0.07, 51.6), *square(30, 0.5, 52.0)]
        there = {"type": "Feature", "id": "way/2", "geometry": {"type": "Point", "coordinates": [0.07, 51.6]},
                 "properties": {"id": "way/2", "featureType": "hydrology_area"}}
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            data.mkdir()
            target = data / "local-environment.geojson"
            target.write_text(json.dumps({"type": "FeatureCollection", "generatedAt": "then", "features": [there]}))
            source = Path(tmp) / "rel.json"
            source.write_text(json.dumps({"elements": elements}))
            script = Path(__file__).with_name("regenerate_local_environment.py")
            for _ in range(2):
                subprocess.run([sys.executable, str(script), "--add-relations", str(source)], cwd=tmp, check=True, capture_output=True)
            out = json.loads(target.read_text())
            self.assertEqual(out["generatedAt"], "then")
            self.assertEqual([f["id"] for f in out["features"]], ["way/2", "relation/900"])
            self.assertEqual(sorted(p.name for p in data.iterdir()), ["local-environment.geojson"])


if __name__ == "__main__":
    unittest.main()
