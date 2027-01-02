#!/usr/bin/env python3
"""
Unit tests for scripts/apply_weekly_changeset.py.

Run with:  python3 -m unittest scripts.test_apply_weekly_changeset -v
       or:  python3 scripts/test_apply_weekly_changeset.py
"""
import copy
import json
import io
from contextlib import redirect_stdout, redirect_stderr
import sys
import unittest
import tempfile
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import apply_weekly_changeset as awc  # noqa: E402

# A simple 1km x 1km square boundary centred near Loughton, in plain lon/lat,
# small enough that distance-to-boundary is easy to reason about by hand.
SQUARE_BOUNDARY = {
    "type": "FeatureCollection",
    "features": [{
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[
                [0.050, 51.645], [0.065, 51.645], [0.065, 51.655],
                [0.050, 51.655], [0.050, 51.645],
            ]],
        },
        "properties": {},
    }],
}


def make_master(features=None):
    return {"type": "FeatureCollection", "features": features or []}


def make_existing_feature(name, lon=0.057, lat=51.650, category="pub"):
    return {
        "type": "Feature",
        "id": f"node/{abs(hash(name)) % 10**8}",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {
            "id": f"node/{abs(hash(name)) % 10**8}", "osmType": "node",
            "osmId": abs(hash(name)) % 10**8, "name": name, "category": category,
            "categoryLabel": "Pub", "amenity": category, "shop": None,
            "distanceToForestBoundaryMetres": 100.0,
            "distanceLimitFromForestBoundaryMetres": 466.7,
        },
    }


class TestBuildFeature(unittest.TestCase):
    def setUp(self):
        self.segments, self.ref_lat_rad = awc.load_boundary_segments(SQUARE_BOUNDARY)

    def test_builds_expected_schema(self):
        entry = {"name": "The Hair of the Dog", "category": "pub", "lon": 0.057, "lat": 51.652}
        feature = awc.build_feature(entry, self.segments, self.ref_lat_rad)
        self.assertEqual(feature["type"], "Feature")
        self.assertEqual(feature["geometry"], {"type": "Point", "coordinates": [0.057, 51.652]})
        props = feature["properties"]
        self.assertEqual(set(props.keys()), set(awc.PROPERTY_KEYS))
        self.assertEqual(props["name"], "The Hair of the Dog")
        self.assertEqual(props["category"], "pub")
        self.assertEqual(props["amenity"], "pub")
        self.assertIsNone(props["shop"])
        self.assertEqual(props["categoryLabel"], "Pub")
        self.assertEqual(props["osmType"], "manual")
        self.assertIsNone(props["osmId"])
        self.assertEqual(props["id"], "manual/the-hair-of-the-dog")

    def test_shop_category_sets_shop_not_amenity(self):
        entry = {"name": "Test Bakery", "category": "bakery", "lon": 0.057, "lat": 51.652}
        feature = awc.build_feature(entry, self.segments, self.ref_lat_rad)
        self.assertEqual(feature["properties"]["shop"], "bakery")
        self.assertIsNone(feature["properties"]["amenity"])

    def test_unknown_category_rejected(self):
        entry = {"name": "Mystery Spot", "category": "haunted_house", "lon": 0.057, "lat": 51.652}
        with self.assertRaises(ValueError):
            awc.build_feature(entry, self.segments, self.ref_lat_rad)

    def test_distance_to_boundary_is_zero_on_the_line(self):
        # A point sitting exactly on the square's western edge.
        entry = {"name": "On The Line", "category": "cafe", "lon": 0.050, "lat": 51.650}
        feature = awc.build_feature(entry, self.segments, self.ref_lat_rad)
        self.assertAlmostEqual(feature["properties"]["distanceToForestBoundaryMetres"], 0.0, delta=1.0)

    def test_explicit_osm_ids_are_preserved(self):
        entry = {"name": "Known Pub", "category": "pub", "lon": 0.057, "lat": 51.652, "osmType": "node", "osmId": 999}
        feature = awc.build_feature(entry, self.segments, self.ref_lat_rad)
        self.assertEqual(feature["properties"]["osmType"], "node")
        self.assertEqual(feature["properties"]["osmId"], 999)
        self.assertEqual(feature["id"], "manual/known-pub")  # id is independent of osmId unless entry sets "id" too

    def test_ledger_url_is_kept_on_a_new_place(self):
        entry = {
            "name": "Ledger café", "category": "cafe", "lon": 0.057, "lat": 51.652,
            "ledgerUrl": "/reports/epping-forest-ledger-2026-10-17.html",
        }
        feature = awc.build_feature(entry, self.segments, self.ref_lat_rad)
        self.assertEqual(feature["properties"]["ledgerUrl"], entry["ledgerUrl"])


class TestApplyChangeset(unittest.TestCase):
    def setUp(self):
        self.segments, self.ref_lat_rad = awc.load_boundary_segments(SQUARE_BOUNDARY)

    def test_add_appends_new_feature(self):
        master = make_master()
        changeset = {"add": [{"name": "The Hair of the Dog", "category": "pub", "lon": 0.057, "lat": 51.652}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(master["features"]), 1)
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(log["added"][0]["name"], "The Hair of the Dog")
        self.assertEqual(log["skipped"], [])

    def test_add_refuses_a_previously_merged_record_even_with_a_new_name(self):
        for identity in ({"id": "node/123"}, {"osmType": "node", "osmId": 123},
                         {"id": "manual/renamed-counter", "osmType": "node", "osmId": 123}):
            with self.subTest(identity=identity), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "netlify.toml").write_text(
                    '# was node/123 at 51.652,0.057\n[[redirects]]\n'
                    '  from = "/find/old-shop/"\n  to = "/find/canonical-shop/"\n  status = 301\n'
                )
                master = make_master([make_existing_feature("Canonical shop")])
                entry = {"name": "Renamed counter", "category": "butcher",
                         "lon": 0.057, "lat": 51.652, **identity}
                with patch.object(awc, "ROOT", root):
                    log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
                self.assertEqual(len(master["features"]), 1)
                self.assertEqual(log["added"], [])
                self.assertIn("previously merged", log["skipped"][0]["reason"])

    def test_add_refuses_an_osm_id_listed_in_merged_duplicates(self):
        for identity in ({"id": "way/452993163"}, {"osmType": "way", "osmId": 452993163}):
            with self.subTest(identity=identity), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "netlify.toml").write_text("")
                (root / "data").mkdir()
                (root / "data" / "landmark-corrections.json").write_text(json.dumps({
                    "mergedDuplicates": {"way/452993163": {"mergedInto": "manual/johnstons-cafe"}},
                }))
                master = make_master()
                entry = {"name": "Johnston's", "category": "cafe",
                         "lon": 0.057, "lat": 51.652, **identity}
                with patch.object(awc, "ROOT", root):
                    log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
                self.assertEqual(master["features"], [])
                self.assertEqual(log["added"], [])
                self.assertIn("previously merged", log["skipped"][0]["reason"])

    def test_add_refuses_a_merged_manual_id_generated_from_the_name(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "netlify.toml").write_text('# was manual/old-shop at 51.652,0.057\n')
            master = make_master()
            entry = {"name": "Old Shop", "category": "convenience", "lon": 0.057, "lat": 51.652}
            with patch.object(awc, "ROOT", root):
                log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
            self.assertEqual(master["features"], [])
            self.assertEqual(len(log["skipped"]), 1)

    def test_an_accent_does_not_bring_back_a_merged_manual_place(self):
        for merged, typed in (("caffè-nero", "Caffe Nero"), ("caffe-nero", "Caffè Nero")):
            with self.subTest(typed=typed), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                (root / "netlify.toml").write_text(f"# was manual/{merged} at 51.652,0.057\n")
                master = make_master()
                entry = {"name": typed, "category": "cafe", "lon": 0.057, "lat": 51.652}
                with patch.object(awc, "ROOT", root):
                    log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
                self.assertEqual(master["features"], [])
                self.assertIn("previously merged", log["skipped"][0]["reason"])

    def test_a_different_osm_branch_can_reuse_a_previously_merged_name(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "netlify.toml").write_text('# was manual/old-shop at 51.646,0.051\n')
            master = make_master()
            entry = {"name": "Old Shop", "category": "convenience", "lon": 0.064, "lat": 51.654,
                     "osmType": "node", "osmId": 999}
            with patch.object(awc, "ROOT", root):
                log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
            self.assertEqual(len(log["added"]), 1)
            self.assertEqual(log["skipped"], [])

    def test_a_live_renamed_osm_record_can_be_replaced_when_it_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "netlify.toml").write_text('# was node/123 at 51.652,0.057\n')
            existing = make_existing_feature("Canonical shop")
            existing["id"] = existing["properties"]["id"] = "node/123"
            existing["properties"].update(osmType="node", osmId=123)
            master = make_master([existing])
            entry = {"name": "New operator", "category": "convenience", "lon": 0.057, "lat": 51.652,
                     "osmType": "node", "osmId": 123}
            with patch.object(awc, "ROOT", root):
                log = awc.apply_changeset(master, {"remove": [{"id": "node/123"}], "add": [entry]},
                                          self.segments, self.ref_lat_rad)
            self.assertEqual(len(master["features"]), 1)
            self.assertEqual(master["features"][0]["properties"]["name"], "New operator")
            self.assertEqual(len(log["added"]), 1)

    def test_merge_history_does_not_block_a_different_osm_record(self):
        master = make_master()
        entry = {"id": "node/999999999999", "name": "1 Stop Halal at Tesco",
                 "category": "butcher", "lon": 0.057, "lat": 51.652}
        log = awc.apply_changeset(master, {"add": [entry]}, self.segments, self.ref_lat_rad)
        self.assertEqual(len(log["added"]), 1)

    def test_add_skips_case_insensitive_duplicate(self):
        master = make_master([make_existing_feature("The Hair Of The Dog")])
        changeset = {"add": [{"name": "the hair of the dog", "category": "pub", "lon": 0.057, "lat": 51.652}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(master["features"]), 1)  # unchanged
        self.assertEqual(log["added"], [])
        self.assertEqual(len(log["skipped"]), 1)
        self.assertIn("duplicate", log["skipped"][0]["reason"])

    def test_add_skips_a_name_typed_differently_on_the_same_corner(self):
        # Real, and the reason the check is not an exact string compare:
        # "CHAPTER 21" arrived 24 metres from the mapped "Chapter21" and only
        # a person reading the week's summary spotted it.
        master = make_master([make_existing_feature("Chapter21", lon=0.0570, lat=51.6520)])
        changeset = {"add": [{"name": "CHAPTER 21", "category": "restaurant", "lon": 0.0572, "lat": 51.6520}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(master["features"]), 1)  # unchanged
        self.assertEqual(log["added"], [])
        self.assertIn("Chapter21", log["skipped"][0]["reason"])

    def test_add_skips_a_name_described_differently_on_the_same_corner(self):
        master = make_master([make_existing_feature("The Bell", lon=0.0570, lat=51.6520)])
        changeset = {"add": [{"name": "The Bell Public House", "category": "pub", "lon": 0.0571, "lat": 51.6521}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(log["added"], [])
        self.assertEqual(len(log["skipped"]), 1)

    def test_add_allows_a_new_branch_of_a_chain_elsewhere(self):
        # The other half of the same bug: matching on the name alone, anywhere
        # on the map, kept a genuinely new branch off it forever.
        master = make_master([make_existing_feature("Costa", lon=0.0510, lat=51.6460, category="cafe")])
        changeset = {"add": [{"name": "Costa", "category": "cafe", "lon": 0.0640, "lat": 51.6540}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(log["skipped"], [])

    def test_a_new_place_with_a_name_already_used_as_an_id_gets_a_unique_id(self):
        # "Village Indiya" exists in Epping's data with the id manual/village-indiya;
        # a second branch of the same name in Loughton is a different place and must
        # not share that id, or redirects and corrections meant for one reach the other.
        master = make_master()
        master["features"].append({
            "type": "Feature", "id": "manual/village-indiya",
            "geometry": {"type": "Point", "coordinates": [0.020, 51.652]},
            "properties": {"id": "manual/village-indiya", "name": "Village Indiya", "category": "restaurant"},
        })
        changeset = {"add": [{"name": "Village Indiya", "category": "restaurant", "lon": 0.057, "lat": 51.652}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        ids = [f["id"] for f in master["features"]]
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(len(ids), len(set(ids)), f"duplicate ids: {ids}")
        self.assertNotEqual(log["added"][0]["id"], "manual/village-indiya")
        self.assertEqual(master["features"][-1]["properties"]["id"], master["features"][-1]["id"])

    def test_add_skips_a_duplicate_of_something_added_in_the_same_run(self):
        # Two sources describing one new place in one week -- the register's
        # spelling and OpenStreetMap's.
        master = make_master()
        changeset = {"add": [
            {"name": "Bobo & Wild", "category": "cafe", "lon": 0.057, "lat": 51.652},
            {"name": "Bobo and Wild", "category": "cafe", "lon": 0.0571, "lat": 51.6521},
        ]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(len(log["skipped"]), 1)

    def test_add_skips_point_far_outside_forest(self):
        master = make_master()
        # ~50km east - nowhere near the square boundary.
        changeset = {"add": [{"name": "Far Away Cafe", "category": "cafe", "lon": 0.75, "lat": 51.650}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(master["features"], [])
        self.assertEqual(len(log["skipped"]), 1)
        self.assertIn("forest boundary", log["skipped"][0]["reason"])

    def test_remove_by_name(self):
        master = make_master([make_existing_feature("Morrisons Cafe")])
        changeset = {"remove": [{"name": "Morrisons Cafe", "reason": "reported closed"}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(master["features"], [])
        self.assertEqual(len(log["removed"]), 1)

    def test_remove_by_id_takes_precedence_over_name(self):
        feature = make_existing_feature("Morrisons Cafe")
        master = make_master([feature])
        changeset = {"remove": [{"id": feature["id"], "reason": "reported closed"}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(master["features"], [])
        self.assertEqual(len(log["removed"]), 1)

    def test_remove_skips_when_no_match(self):
        master = make_master([make_existing_feature("Still Open Cafe")])
        changeset = {"remove": [{"name": "Nonexistent Cafe", "reason": "reported closed"}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(master["features"]), 1)  # unchanged
        self.assertEqual(log["removed"], [])
        self.assertEqual(len(log["skipped"]), 1)

    def test_does_not_mutate_input_changeset(self):
        master = make_master()
        changeset = {"add": [{"name": "The Hair of the Dog", "category": "pub", "lon": 0.057, "lat": 51.652}]}
        changeset_copy = copy.deepcopy(changeset)
        awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(changeset, changeset_copy)


class EnrichTests(unittest.TestCase):
    """Filling in blanks. The transport dataset carries twelve addresses
    across 1,106 places, so a pin is often all there is -- and a pin with no
    address is much less use standing on a high street, and much harder to
    match against any other source."""

    def setUp(self):
        self.segments, self.ref_lat_rad = awc.load_boundary_segments(SQUARE_BOUNDARY)

    def apply(self, feature, fields):
        master = make_master([feature])
        changeset = {"enrich": [{"id": feature["id"], "name": feature["properties"]["name"], "fields": fields}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        return master["features"][0]["properties"], log

    def test_a_blank_field_is_filled(self):
        feature = make_existing_feature("A Cafe")
        feature["properties"]["address"] = None
        props, log = self.apply(feature, {"address": "1 High Road"})
        self.assertEqual(props["address"], "1 High Road")
        self.assertEqual(len(log["enriched"]), 1)

    def test_a_value_already_there_is_never_overwritten(self):
        # It may have been put there by somebody who went and looked, and the
        # source may simply be older, or wrong.
        feature = make_existing_feature("A Cafe")
        feature["properties"]["address"] = "Checked on foot, 2 High Road"
        props, log = self.apply(feature, {"address": "1 High Road"})
        self.assertEqual(props["address"], "Checked on foot, 2 High Road")
        self.assertEqual(log["enriched"], [])

    def test_opening_hours_can_be_filled_in(self):
        feature = make_existing_feature("A Cafe")
        props, _ = self.apply(feature, {"openingHours": "Mo-Su 09:00-17:00"})
        self.assertEqual(props["openingHours"], "Mo-Su 09:00-17:00")

    def test_an_empty_value_does_not_blank_anything(self):
        feature = make_existing_feature("A Cafe")
        feature["properties"]["address"] = "1 High Road"
        props, _ = self.apply(feature, {"address": None, "website": ""})
        self.assertEqual(props["address"], "1 High Road")

    def test_enriching_something_not_on_the_map_is_reported_not_ignored(self):
        master = make_master([make_existing_feature("A Cafe")])
        changeset = {"enrich": [{"name": "Nowhere", "fields": {"address": "x"}}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(log["enriched"], [])
        self.assertEqual(len(log["skipped"]), 1)

    def test_enrichment_does_not_change_how_many_places_there_are(self):
        master = make_master([make_existing_feature("A Cafe")])
        changeset = {"enrich": [{"name": "A Cafe", "fields": {"address": "1 High Road"}}]}
        awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(master["features"]), 1)


class VenueCategoryTests(unittest.TestCase):
    """A hall, library or arts centre is not food, so it was not something a
    weekly change could ever add -- the run only knew how to touch the food
    file."""

    def setUp(self):
        self.segments, self.ref_lat_rad = awc.load_boundary_segments(SQUARE_BOUNDARY)

    def test_a_public_hall_is_a_category_that_can_be_added(self):
        master = make_master()
        changeset = {"add": [{"name": "Lopping Hall", "category": "public_hall", "lon": 0.057, "lat": 51.650}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(master["features"][0]["properties"]["categoryLabel"], "Public Hall")
        self.assertEqual(master["features"][0]["properties"]["amenity"], "public_hall")

    def test_an_unknown_category_is_still_refused(self):
        master = make_master()
        changeset = {"add": [{"name": "Somewhere", "category": "nightclub", "lon": 0.057, "lat": 51.650}]}
        with self.assertRaises(ValueError):
            awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)

    def test_a_place_of_worship_is_a_category_that_can_be_added(self):
        # Churches on Loughton High Road were missing from the map entirely
        # because nothing watched for amenity=place_of_worship; the weekly
        # run must be able to add one, not just the original regen.
        master = make_master()
        changeset = {"add": [{"name": "Loughton Baptist Church", "category": "place_of_worship",
                               "lon": 0.0505, "lat": 51.6442}]}
        log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
        self.assertEqual(len(log["added"]), 1)
        self.assertEqual(master["features"][0]["properties"]["amenity"], "place_of_worship")


    def test_a_court_gym_or_leisure_place_can_be_added(self):
        for category, label in (("court", "Court"), ("gym", "Gym"), ("leisure", "Leisure")):
            with self.subTest(category=category):
                master = make_master()
                changeset = {"add": [{"name": f"New {label}", "category": category, "lon": 0.057, "lat": 51.650}]}
                log = awc.apply_changeset(master, changeset, self.segments, self.ref_lat_rad)
                self.assertEqual(len(log["added"]), 1)
                self.assertEqual(master["features"][0]["properties"]["categoryLabel"], label)
                self.assertEqual(master["features"][0]["properties"]["amenity"], category)
                self.assertEqual(awc.file_for_category(category), awc.MISC_FILE)


class FileRoutingTests(unittest.TestCase):
    """With no master file to re-split from (the unattended path), each entry
    has to be written to the split file it belongs in."""

    def test_cli_replaces_a_live_renamed_record_across_split_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            food, misc = root / "food.json", root / "misc.json"
            boundary, changes = root / "boundary.json", root / "changes.json"
            existing = make_existing_feature("Old shop")
            existing["id"] = existing["properties"]["id"] = "node/123"
            existing["properties"].update(osmType="node", osmId=123)
            food.write_text(json.dumps(make_master([existing])))
            misc.write_text(json.dumps(make_master()))
            boundary.write_text(json.dumps(SQUARE_BOUNDARY))
            (root / "netlify.toml").write_text('# was node/123 at 51.652,0.057\n')
            changes.write_text(json.dumps({"remove": [{"id": "node/123"}], "add": [{
                "id": "node/123", "osmType": "node", "osmId": 123, "name": "New hall",
                "category": "public_hall", "lon": 0.057, "lat": 51.652}]}))
            with patch.multiple(awc, ROOT=root, FOOD_FILE=food, MISC_FILE=misc,
                                MASTER_FILE=root / "absent.json", FOREST_BOUNDARY_FILE=boundary), \
                    patch.object(sys, "argv", ["apply_weekly_changeset.py", str(changes)]), \
                    redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                awc.main()
            self.assertEqual(json.loads(food.read_text())["features"], [])
            written = json.loads(misc.read_text())["features"]
            self.assertEqual(len(written), 1)
            self.assertEqual(written[0]["properties"]["name"], "New hall")

    def test_food_and_venues_go_to_different_files(self):
        self.assertEqual(awc.file_for_category("cafe"), awc.FOOD_FILE)
        self.assertEqual(awc.file_for_category("public_hall"), awc.MISC_FILE)
        self.assertEqual(awc.file_for_category("place_of_worship"), awc.MISC_FILE)

    def test_a_removal_is_routed_to_whichever_file_holds_it(self):
        datasets = {
            awc.FOOD_FILE: {"features": [make_existing_feature("A Cafe")]},
            awc.MISC_FILE: {"features": [make_existing_feature("Lopping Hall")]},
        }
        self.assertEqual(awc.file_holding({"name": "Lopping Hall"}, datasets), awc.MISC_FILE)
        self.assertEqual(awc.file_holding({"name": "A Cafe"}, datasets), awc.FOOD_FILE)

    def test_a_removal_matching_nothing_is_left_to_be_reported_as_skipped(self):
        # It must not vanish quietly: a removal that matched nowhere is a
        # finding somebody should look at.
        datasets = {awc.FOOD_FILE: {"features": []}, awc.MISC_FILE: {"features": []}}
        self.assertIsNone(awc.file_holding({"name": "Nowhere"}, datasets))
        routed = awc.split_changeset_by_file({"remove": [{"name": "Nowhere"}]}, datasets)
        self.assertEqual(len(routed[awc.FOOD_FILE]["remove"]), 1)

    def test_additions_are_split_by_category(self):
        datasets = {awc.FOOD_FILE: {"features": []}, awc.MISC_FILE: {"features": []}}
        routed = awc.split_changeset_by_file({
            "add": [
                {"name": "A Cafe", "category": "cafe"},
                {"name": "Lopping Hall", "category": "public_hall"},
            ],
        }, datasets)
        self.assertEqual([e["name"] for e in routed[awc.FOOD_FILE]["add"]], ["A Cafe"])
        self.assertEqual([e["name"] for e in routed[awc.MISC_FILE]["add"]], ["Lopping Hall"])


if __name__ == "__main__":
    unittest.main()
