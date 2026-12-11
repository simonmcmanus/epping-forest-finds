import unittest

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


if __name__ == "__main__":
    unittest.main()
