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


IMPORTERS = [('python3', 'regenerate_local_landmarks.py'), ('node', 'regenerate-local-landmarks.js')]


def write_area(data):
    """A small forest triangle at 0.05 and one town square well over walking distance to its east."""
    data.mkdir()
    (data / 'local-landmarks.overpassql').write_text('unused cached query')
    (data / 'epping-forest-land.geojson').write_text(json.dumps({'features': [{
        'geometry': {'type': 'Polygon', 'coordinates': [[[0.05, 51.65], [0.051, 51.65], [0.051, 51.651], [0.05, 51.65]]]}
    }]}))
    (data / 'towns.json').write_text(json.dumps({'towns': [{
        'slug': 'testtown', 'bounds': [0.19, 51.69, 0.21, 51.71],
        'border': [[0.19, 51.69], [0.21, 51.69], [0.21, 51.71], [0.19, 51.71], [0.19, 51.69]],
    }]}))


def regenerate(root, executable, script, elements, files=None):
    write_area(root / 'data')
    for filename, body in (files or {}).items():
        (root / 'data' / filename).write_text(json.dumps(body))
    (root / 'data' / 'local-landmarks.overpass.json').write_text(json.dumps({'elements': elements}))
    run = subprocess.run([executable, str(ROOT / 'scripts' / script), '--use-cache'], cwd=root, capture_output=True, text=True, timeout=15)
    if run.returncode != 0:
        raise AssertionError(run.stderr)
    features = json.loads((root / 'data' / 'local-landmarks.geojson').read_text())['features']
    return {f['properties']['name']: f['properties'] for f in features}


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
                (data / 'towns.json').write_text(json.dumps({'towns': []}))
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

    def test_historic_places_inside_a_town_are_kept_however_far_from_the_forest(self):
        in_town, outside = (0.2, 51.7), (0.4, 51.7)
        kept = {
            'memorial': {'historic': 'memorial'},
            'obelisk': {'historic': 'monument'},
            'coal post': {'historic': 'boundary_stone'},
            'listed building': {'historic': 'building', 'heritage': '2'},
            'heritage only': {'heritage': '2'},
            'sculpture': {'historic': 'monument', 'tourism': 'artwork'},
            'fountain': {'amenity': 'fountain'},
            'memorial fountain': {'amenity': 'fountain', 'historic': 'memorial'},
            'old fountain': {'amenity': 'fountain', 'historic': 'yes'},
            'historic fountain': {'amenity': 'fountain', 'historic': 'fountain'},
            'dry historic fountain': {'historic': 'fountain'},
            'ruin attraction': {'tourism': 'attraction', 'historic': 'ruins'},
            'memorial museum': {'tourism': 'museum', 'historic': 'memorial'},
            'monument viewpoint': {'tourism': 'viewpoint', 'historic': 'monument'},
        }
        dropped = {
            'ordinary building': {'historic': 'yes'},
            'historic pub': {'amenity': 'pub', 'historic': 'building', 'heritage': '2'},
            'bench': {'amenity': 'bench'},
            'tap': {'amenity': 'fountain', 'drinking_water': 'yes'},
            'splash pad': {'amenity': 'fountain', 'fountain': 'splash_pad'},
            'listed shop': {'shop': 'bakery', 'historic': 'building', 'heritage': '2'},
            'historic shop': {'shop': 'butcher', 'historic': 'memorial'},
            'plain attraction': {'tourism': 'attraction'},
        }
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                elements = [{'type': 'node', 'id': i, 'lon': in_town[0], 'lat': in_town[1], 'tags': {**tags, 'name': name}}
                            for i, (name, tags) in enumerate({**kept, **dropped}.items(), 1)]
                elements.append({'type': 'node', 'id': 100, 'lon': outside[0], 'lat': outside[1], 'tags': {'historic': 'memorial', 'name': 'out of town'}})
                elements.append({'type': 'node', 'id': 101, 'lon': 0.05, 'lat': 51.65, 'tags': {'amenity': 'fountain', 'drinking_water': 'yes', 'name': 'forest tap'}})
                places = regenerate(Path(directory), executable, script, elements)
                self.assertEqual(sorted(places), sorted([*kept, 'forest tap']))
                self.assertEqual((places['fountain']['category'], places['fountain']['categoryLabel']), ('historic', 'Fountain'))
                self.assertEqual(places['memorial fountain']['category'], 'memorial')
                for name in ('old fountain', 'historic fountain', 'dry historic fountain'):
                    self.assertEqual((places[name]['category'], places[name]['categoryLabel']), ('historic', 'Fountain'), name)
                self.assertEqual([places[n]['category'] for n in ('ruin attraction', 'memorial museum', 'monument viewpoint')], ['attraction', 'museum', 'viewpoint'])
                self.assertEqual(places['sculpture']['category'], 'monument')
                self.assertEqual(places['forest tap']['category'], 'drinking_water')

    def test_the_forest_distance_filter_keeps_historic_places_inside_a_town(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_area(root / 'data')
            features = [{'geometry': {'type': 'Point', 'coordinates': [0.2, 51.7]}, 'properties': {'name': name, 'category': category, 'historic': historic}}
                        for name, category, historic in [('memorial', 'memorial', 'memorial'), ('pub', 'pub', None)]]
            (root / 'data' / 'local-landmarks.geojson').write_text(json.dumps({'features': features}))
            run = subprocess.run([sys.executable, str(ROOT / 'scripts' / 'filter_landmarks_by_forest_boundary.py')], cwd=root, capture_output=True, text=True, timeout=15)
            self.assertEqual(run.returncode, 0, run.stderr)
            kept = json.loads((root / 'data' / 'local-landmarks.geojson').read_text())['features']
            self.assertEqual([f['properties']['name'] for f in kept], ['memorial'])

    def test_places_left_out_on_review_stay_out(self):
        elements = [{'type': 'node', 'id': i, 'lon': 0.2, 'lat': 51.7, 'tags': {'historic': 'memorial', 'name': name}}
                    for i, name in [(1, 'kept'), (2, 'left out')]]
        corrections = {'corrections': {}, 'excluded': {'node/2': {'source': 'https://example.org', 'verifiedOn': '2026-12-26', 'reason': 'unidentifiable'}}}
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements, {'landmark-corrections.json': corrections})
                self.assertEqual(list(places), ['kept'])

    def test_a_place_included_on_review_is_kept_however_far_from_the_forest_and_towns(self):
        far = (0.4, 51.7)
        elements = [{'type': 'node', 'id': i, 'lon': far[0], 'lat': far[1], 'tags': {'historic': 'memorial', 'name': name}}
                    for i, name in [(1, 'included'), (2, 'not listed')]]
        note = {'source': 'https://example.org', 'verifiedOn': '2026-12-27', 'reason': 'approved'}
        corrections = {'corrections': {}, 'included': {'node/1': note}}
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements, {'landmark-corrections.json': corrections})
                self.assertEqual(list(places), ['included'])
                self.assertGreater(places['included']['distanceToForestBoundaryMetres'], 466.7)
        with self.subTest(importer='filter'), tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_area(root / 'data')
            (root / 'data' / 'landmark-corrections.json').write_text(json.dumps(corrections))
            master = root / 'data' / 'local-landmarks.geojson'
            master.write_text(json.dumps({'features': [
                {'geometry': {'type': 'Point', 'coordinates': list(far)},
                 'properties': {'id': f'node/{i}', 'category': 'memorial', 'distanceToForestBoundaryMetres': 999.0}} for i in (1, 2)]}))
            run = subprocess.run([sys.executable, str(ROOT / 'scripts' / 'filter_landmarks_by_forest_boundary.py')], cwd=root, capture_output=True, text=True, timeout=15)
            self.assertEqual(run.returncode, 0, run.stderr)
            kept = json.loads(master.read_text())['features']
            self.assertEqual([f['properties']['id'] for f in kept], ['node/1'])
            self.assertEqual(kept[0]['properties']['distanceToForestBoundaryMetres'], 999.0)

    def test_a_researched_era_survives_regeneration(self):
        era = {'year': 1922, 'basis': 'b', 'source': 'https://example.org', 'verifiedOn': '2026-12-26'}
        corrected = {**era, 'year': 1923}
        elements = [{'type': 'node', 'id': i, 'lon': 0.2, 'lat': 51.7, 'tags': {'historic': 'memorial', 'name': name}}
                    for i, name in [(1, 'researched'), (2, 'corrected'), (3, 'new')]]
        files = {
            'local-landmarks-historic.geojson': {'features': [
                {'geometry': {'type': 'Point', 'coordinates': [0.2, 51.7]}, 'properties': {'id': f'node/{i}', 'era': era}} for i in (1, 2)]},
            'landmark-corrections.json': {'corrections': {'node/2': {'properties': {'era': corrected}}}},
        }
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements, files)
                self.assertEqual(places['researched'].get('era'), era)
                self.assertEqual(places['corrected'].get('era'), corrected)
                self.assertNotIn('era', places['new'])

    def test_the_stored_distance_is_to_the_nearest_edge_of_the_forest(self):
        point = (0.05, 51.653)  # within walking distance of the first edge measured, but nearer a later one
        elements = [{'type': 'node', 'id': 1, 'lon': point[0], 'lat': point[1], 'tags': {'amenity': 'bench', 'name': 'bench'}}]
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements)
                self.assertEqual(places['bench']['distanceToForestBoundaryMetres'], expected_distance(point))
        with self.subTest(importer='filter'), tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_area(root / 'data')
            master = root / 'data' / 'local-landmarks.geojson'
            master.write_text(json.dumps({'features': [{'geometry': {'type': 'Point', 'coordinates': list(point)}, 'properties': {'category': 'bench'}}]}))
            run = subprocess.run([sys.executable, str(ROOT / 'scripts' / 'filter_landmarks_by_forest_boundary.py')], cwd=root, capture_output=True, text=True, timeout=15)
            self.assertEqual(run.returncode, 0, run.stderr)
            stored = json.loads(master.read_text())['features'][0]['properties']['distanceToForestBoundaryMetres']
            self.assertAlmostEqual(stored, expected_distance(point), delta=1)

    def test_transport_is_kept_twenty_minutes_from_the_forest(self):
        stop = (0.0508, 51.6582)  # about 800 m: beyond the 8-minute walk, within the 20-minute one
        elements = [{'type': 'node', 'id': i, 'lon': stop[0], 'lat': stop[1], 'tags': {**tags, 'name': name}}
                    for i, (name, tags) in enumerate([('stop', {'highway': 'bus_stop'}), ('bench', {'amenity': 'bench'})], 1)]
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements)
                self.assertEqual(list(places), ['stop'])
                self.assertEqual(places['stop']['distanceLimitFromForestBoundaryMetres'], 1166.7)

    def test_the_query_looks_for_historic_places_across_every_town(self):
        query = (ROOT / 'data' / 'local-landmarks.overpassql').read_text()
        towns = json.loads((ROOT / 'data' / 'towns.json').read_text())['towns']
        for selector in ('nwr["historic"]', 'nwr["heritage"]', 'nwr["amenity"="fountain"]'):
            line = next(line for line in query.splitlines() if line.strip().startswith(selector + '('))
            south, west, north, east = map(float, line.strip()[len(selector) + 1:-2].split(','))
            for town in towns:
                town_west, town_south, town_east, town_north = town['bounds']
                with self.subTest(selector=selector, town=town['slug']):
                    self.assertTrue(west <= town_west and south <= town_south and east >= town_east and north >= town_north)

    def test_hand_added_places_survive_regeneration(self):
        manual = {'type': 'Feature', 'id': 'manual/obelisk', 'geometry': {'type': 'Point', 'coordinates': [0.2, 51.7]},
                  'properties': {'id': 'manual/obelisk', 'osmType': 'manual', 'name': 'by hand', 'category': 'monument'}}
        elements = [{'type': 'node', 'id': 1, 'lon': 0.2, 'lat': 51.7, 'tags': {'historic': 'memorial', 'name': 'from OSM'}}]
        for executable, script in IMPORTERS:
            with self.subTest(importer=script), tempfile.TemporaryDirectory() as directory:
                places = regenerate(Path(directory), executable, script, elements, {'local-landmarks-historic.geojson': {'features': [manual]}})
                self.assertEqual(sorted(places), ['by hand', 'from OSM'])

    def test_the_forest_distance_filter_allows_transport_twenty_minutes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_area(root / 'data')
            features = [{'geometry': {'type': 'Point', 'coordinates': [0.0508, 51.6582]}, 'properties': {'name': name, 'category': name}}
                        for name in ('bus_stop', 'bench')]
            master = root / 'data' / 'local-landmarks.geojson'
            master.write_text(json.dumps({'features': features}))
            run = subprocess.run([sys.executable, str(ROOT / 'scripts' / 'filter_landmarks_by_forest_boundary.py')], cwd=root, capture_output=True, text=True, timeout=15)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual([f['properties']['name'] for f in json.loads(master.read_text())['features']], ['bus_stop'])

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
