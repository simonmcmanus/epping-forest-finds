"""Regenerate from cached source data: plaque details and corrections must survive."""
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
from landmark_corrections import corrected_coordinates, load_merged_duplicates  # noqa: E402


def expected_distance(point):
    """Metres from the point to the nearest test-polygon edge, rounded to 0.1 m (same projection as the importers)."""
    corners = [(0.05, 51.65), (0.051, 51.65), (0.051, 51.651), (0.05, 51.65)]
    ref = math.radians((51.65 + 51.65 + 51.651 + 51.651 + 51.65 + 51.65) / 6)
    xy = lambda lon, lat: (lon * 111320 * math.cos(ref), lat * 110574)
    px, py = xy(*point)
    best = float('inf')
    for (lon1, lat1), (lon2, lat2) in zip(corners, corners[1:]):
        ax, ay = xy(lon1, lat1)
        bx, by = xy(lon2, lat2)
        length = (bx - ax) ** 2 + (by - ay) ** 2
        t = 0 if length <= 1e-12 else max(0, min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length))
        best = min(best, math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)))
    return round(best, 1)


class LandmarkRegenerationTests(unittest.TestCase):
    def test_both_importers_preserve_plaque_tags_and_reapply_verified_corrections(self):
        for executable, script in [('python3', 'regenerate_local_landmarks.py'), ('node', 'regenerate-local-landmarks.js')]:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                data = root / 'data'
                data.mkdir()
                (data / 'local-landmarks.overpassql').write_text('unused cached query')
                (data / 'epping-forest-land.geojson').write_text(json.dumps({'features': [{
                    'geometry': {'type': 'Polygon', 'coordinates': [[[0.05, 51.65], [0.051, 51.65], [0.051, 51.651], [0.05, 51.65]]]}
                }]}))
                (data / 'landmark-corrections.json').write_text(json.dumps({'corrections': {
                    'node/1': {'properties': {'memorial': 'blue_plaque', 'aliasIds': ['folklore-1']}, 'source': 'https://example.org/survey', 'verifiedOn': '2026-10-31',
                                'coordinates': [0.0505, 51.6505], 'coordinatesReason': 'OSM point is on the wrong building'}
                }, 'mergedDuplicates': {'node/5': {'mergedInto': 'node/1', 'source': 'https://example.org/survey', 'verifiedOn': '2026-12-20'}}}))
                tags = [
                    {'historic': 'memorial'},
                    {'historic': 'memorial', 'memorial': 'plaque', 'colour': 'blue'},
                    {'historic': 'memorial', 'memorial:type': 'plaque', 'colour': 'bronze'},
                    {'historic': 'memorial', 'memorial': 'statue', 'colour': 'blue'},
                ]
                (data / 'local-landmarks.overpass.json').write_text(json.dumps({'elements': [
                    {'type': 'node', 'id': i + 1, 'lon': 0.05, 'lat': 51.65, 'tags': tag} for i, tag in enumerate(tags + [{'historic': 'memorial'}])
                ]}))
                for _ in range(2):
                    run = subprocess.run([executable, str(ROOT / 'scripts' / script), '--use-cache'], cwd=root, capture_output=True, text=True, timeout=15)
                    self.assertEqual(run.returncode, 0, run.stderr)
                    places = {f['id']: f['properties'] for f in json.loads((data / 'local-landmarks.geojson').read_text())['features']}
                    self.assertEqual(places['node/1']['categoryLabel'], 'Blue plaque')
                    coordinates = {f['id']: f['geometry']['coordinates'] for f in json.loads((data / 'local-landmarks.geojson').read_text())['features']}
                    self.assertEqual(coordinates['node/1'], [0.0505, 51.6505])
                    self.assertEqual(coordinates['node/2'], [0.05, 51.65])
                    self.assertEqual(places['node/2']['distanceToForestBoundaryMetres'], 0.0)
                    self.assertEqual(places['node/1']['distanceToForestBoundaryMetres'], expected_distance([0.0505, 51.6505]))
                    self.assertEqual(places['node/1']['aliasIds'], ['folklore-1'])
                    self.assertEqual(places['node/2']['category'], 'plaque')
                    self.assertEqual(places['node/2']['colour'], 'blue')
                    self.assertEqual(places['node/3']['categoryLabel'], 'Plaque')
                    self.assertEqual(places['node/3']['memorial:type'], 'plaque')
                    self.assertEqual(places['node/4']['category'], 'memorial')
                    self.assertEqual(places['node/1']['historic'], 'memorial')
                    self.assertNotIn('node/5', places, 'a merged duplicate must not return on refresh')
                    (data / 'local-landmarks.geojson').write_text('{}')

    def test_malformed_or_implausible_coordinate_overrides_keep_the_osm_point(self):
        osm = [0.057, 51.65]
        bad = [['0.0505', '51.6505'], [True, False], [float('nan'), 51.65], [float('inf'), 51.65], [0.0505], [0.05, 51.65, 1],
               [181, 51.65], [0.05, 91], [51.65, 0.057], [0.057, 51.68], '0.05,51.65', {'lon': 0.05}, None]
        for override in bad:
            with self.subTest(override=override):
                self.assertEqual(corrected_coordinates('node/1', osm, {'node/1': {'coordinates': override}}), osm)
        good = {'node/1': {'coordinates': [0.0575, 51.6505], 'coordinatesSource': 'https://example.org'}}
        self.assertEqual(corrected_coordinates('node/1', osm, good), [0.0575, 51.6505])

    def test_a_null_or_missing_merged_duplicates_list_is_treated_as_empty(self):
        for body in ({'corrections': {}, 'mergedDuplicates': None}, {'corrections': {}}):
            with self.subTest(body=body), tempfile.TemporaryDirectory() as directory:
                (Path(directory) / 'landmark-corrections.json').write_text(json.dumps(body))
                self.assertEqual(load_merged_duplicates(Path(directory)), {})


if __name__ == '__main__':
    unittest.main()
