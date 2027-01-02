#!/usr/bin/env python3
"""
Unit tests for scripts/report/render_report.py.

Run with:  python3 scripts/test_render_report.py
"""
import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.report import render_report as rr, town_links  # noqa: E402

REAL_COW_ICON = Path(__file__).resolve().parent.parent / "data" / "icons" / "cow.png"

TINY_FOREST_GEOJSON = {
    "type": "FeatureCollection",
    "features": [{
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[
                [0.02, 51.60], [0.06, 51.60], [0.06, 51.64], [0.02, 51.64], [0.02, 51.60],
            ]],
        },
        "properties": {},
    }],
}


def make_food_geojson(entries):
    """entries: list of (categoryLabel) strings, one feature per entry."""
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [0.05, 51.62]},
                "properties": {"categoryLabel": label},
            }
            for label in entries
        ],
    }


def make_repo_root(tmp_path, food_entries):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "epping-forest-land.geojson").write_text(json.dumps(TINY_FOREST_GEOJSON))
    (data_dir / "local-landmarks-food.geojson").write_text(json.dumps(make_food_geojson(food_entries)))
    return tmp_path


BASE_REPORT_DATA = {
    "date": "2026-09-03",
    "date_display": "Wednesday, 3 September 2026",
    "findings": [
        {
            "category": "opening",
            "title": "The Hair of the Dog",
            "place": "Loughton",
            "status_label": "New",
            "body": "A new pub has opened.",
            "lon": 0.0537,
            "lat": 51.6421,
            "sources": [{"label": "Tripadvisor", "url": "https://example.com/a"}],
        },
        {
            "category": "closing",
            "title": "Zizzi",
            "place": "Loughton",
            "status_label": "Closed",
            "body": "This branch has closed.",
            "lon": 0.0530,
            "lat": 51.6415,
            "sources": [],
        },
        {
            "category": "road",
            "title": "Bakers Lane",
            "place": "Epping",
            "status_label": "Closing soon",
            "body": "Closing for resurfacing.",
            "lon": 0.06,
            "lat": 51.63,
            "sources": [],
        },
        {
            "category": "event",
            "title": "Skylark Event",
            "place": "Wanstead Flats",
            "status_label": "Sat",
            "body": "A free event.",
            "lon": 0.03,
            "lat": 51.61,
            "sources": [],
        },
    ],
}


class ComputeFoodStatsTests(unittest.TestCase):
    def test_counts_by_label(self):
        geojson = make_food_geojson(["Pub", "Pub", "Café"])
        stats = rr.compute_food_stats(geojson)
        self.assertEqual(stats["total"], 3)
        self.assertIn(("Pub", 2), stats["by_label"])
        self.assertIn(("Café", 1), stats["by_label"])

    def test_empty_geojson(self):
        stats = rr.compute_food_stats({"features": []})
        self.assertEqual(stats["total"], 0)
        self.assertEqual(stats["by_label"], [])


class FoodStatsSentenceTests(unittest.TestCase):
    def test_singular_count_uses_singular_label(self):
        stats = {"total": 1, "by_label": [("Farm Shop", 1)]}
        sentence = rr.food_stats_sentence(stats)
        self.assertIn("1 farm shop", sentence)
        self.assertNotIn("1 farm shops", sentence)

    def test_plural_count_uses_plural_label(self):
        stats = {"total": 3, "by_label": [("Pub", 3)]}
        sentence = rr.food_stats_sentence(stats)
        self.assertIn("3 pubs", sentence)

    def test_empty_stats_gives_empty_sentence(self):
        self.assertEqual(rr.food_stats_sentence({"total": 0, "by_label": []}), "")


class NormalizeFindingsTests(unittest.TestCase):
    def test_numbers_assigned_sequentially(self):
        findings, grazing = rr.normalize_findings(BASE_REPORT_DATA)
        self.assertEqual([f["number"] for f in findings], list(range(1, len(findings) + 1)))

    def test_events_ordered_before_businesses_then_road(self):
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        categories_in_order = [f["category"] for f in findings]
        self.assertLess(categories_in_order.index("event"), categories_in_order.index("opening"))
        self.assertLess(categories_in_order.index("closing"), categories_in_order.index("road"))

    def test_event_listed_after_a_business_still_gets_number_one(self):
        business = {"category": "opening", "title": "New Cafe", "place": "Epping", "status_label": "New",
                    "body": "Opened.", "lon": 0.05, "lat": 51.62, "sources": []}
        event = {"category": "event", "title": "Forest Fair", "place": "Loughton", "status_label": "Sat",
                 "body": "A fair.", "lon": 0.04, "lat": 51.61, "sources": []}
        data = {"date": "2026-11-22", "findings": [business, event]}
        findings, _ = rr.normalize_findings(data)
        numbers = {f["title"]: f["number"] for f in findings}
        self.assertEqual(numbers, {"Forest Fair": 1, "New Cafe": 2})
        with tempfile.TemporaryDirectory() as tmp:
            html = rr.render_report(data, make_repo_root(Path(tmp), ["Pub"]))
        self.assertLess(html.index('id="event"'), html.index('id="businesses"'))
        self.assertLess(html.index('id="businesses"'), html.index('id="road"'))

    def test_event_numbers_follow_the_this_week_then_coming_up_groups(self):
        def event(title, when):
            return {"category": "event", "title": title, "place": "Epping", "status_label": "Soon",
                    "body": "An event.", "lon": 0.05, "lat": 51.62, "when": when, "sources": []}
        data = {"date": "2026-11-22", "findings": [event("Later Show", "month"), event("Now Show", "week")]}
        numbers = {f["title"]: f["number"] for f in rr.normalize_findings(data)[0]}
        self.assertLess(numbers["Now Show"], numbers["Later Show"])
        with tempfile.TemporaryDirectory() as tmp:
            html = rr.render_report(data, make_repo_root(Path(tmp), ["Pub"]))
        self.assertLess(html.index("This week</h3>"), html.index("Coming up in the next two months</h3>"))
        self.assertLess(html.index("Now Show"), html.index("Later Show"))

    def test_map_png_pins_use_the_same_numbers_as_the_page_chips(self):
        from scripts.report import png_map
        business = {"category": "opening", "title": "New Cafe", "place": "Epping", "status_label": "New",
                    "body": "Opened.", "lon": 0.05, "lat": 51.62, "sources": []}
        event = {"category": "event", "title": "Forest Fair", "place": "Loughton", "status_label": "Sat",
                 "body": "A fair.", "lon": 0.04, "lat": 51.61, "sources": []}
        data = {"date": "2026-11-22", "findings": [business, event]}
        captured = []
        original = png_map.render_map_png

        def spy(geojson, findings, *args, **kwargs):
            captured.extend((f["title"], f["number"]) for f in findings)
            return original(geojson, findings, *args, **kwargs)

        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(data, root)
            png_map.render_map_png = spy
            try:
                rr.render_map_image(data, root)
            finally:
                png_map.render_map_png = original
        self.assertEqual(captured, [("Forest Fair", 1), ("New Cafe", 2)])
        import re
        chips = re.findall(r'pin-chip [^"]*">(\d+)</span>.*?<h3>(?:<a[^>]*>)?([^<]+)', html, re.S)
        self.assertEqual([(t, int(n)) for n, t in chips], captured)

    def test_grazing_added_only_when_moved_with_coords(self):
        data = dict(BASE_REPORT_DATA)
        data["grazing"] = {"moved": True, "lon": 0.05, "lat": 51.62, "place": "High Beach", "body": "Moved."}
        findings, grazing_finding = rr.normalize_findings(data)
        self.assertIsNotNone(grazing_finding)
        self.assertEqual(findings[-1]["category"], "grazing")

    def test_grazing_not_added_when_unmoved(self):
        data = dict(BASE_REPORT_DATA)
        data["grazing"] = {"moved": False, "lon": 0.05, "lat": 51.62, "place": "High Beach", "body": "Same spot."}
        findings, grazing_finding = rr.normalize_findings(data)
        self.assertIsNone(grazing_finding)
        self.assertNotIn("grazing", [f["category"] for f in findings])

    def test_grazing_not_added_when_missing_coords(self):
        data = dict(BASE_REPORT_DATA)
        data["grazing"] = {"moved": True, "place": "High Beach", "body": "Moved but no pin."}
        findings, grazing_finding = rr.normalize_findings(data)
        self.assertIsNone(grazing_finding)


class RenderStatStripTests(unittest.TestCase):
    def test_no_grazing_uses_five_columns(self):
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        html = rr.render_stat_strip(findings, 100, None)
        self.assertNotIn("cols-6", html)

    def test_grazing_uses_six_columns(self):
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        html = rr.render_stat_strip(findings, 100, {"moved": True})
        self.assertIn("cols-6", html)


SAMPLE_INVENTORY = {
    "generatedAt": "2026-09-14",
    "total": 1130,
    "groups": [
        {
            "key": "food",
            "label": "Food",
            "count": 30,
            "subfilters": [
                {"key": "pubs", "label": "Pubs & bars", "count": 10},
                {"key": "cafes", "label": "Cafés", "count": 20},
            ],
        },
        {
            "key": "nature",
            "label": "Nature",
            "count": 1000,
            "subfilters": [{"key": "trees", "label": "Trees", "count": 1000}],
        },
    ],
    "alwaysShown": {"label": "Gates, benches & other facilities", "count": 100},
}


class RenderInventorySectionTests(unittest.TestCase):
    def test_shows_the_whole_map_total_not_just_one_dataset(self):
        html = rr.render_inventory_section(SAMPLE_INVENTORY)
        self.assertIn("1,130", html)
        self.assertIn("things you can find on the map today", html)

    def test_breaks_the_total_down_by_the_apps_own_filter_groups(self):
        html = rr.render_inventory_section(SAMPLE_INVENTORY)
        for label in ("Food", "Nature", "Pubs &amp; bars", "Cafés", "Trees"):
            self.assertIn(label, html)

    def test_uses_the_apps_category_icons_for_groups_and_facilities(self):
        html = rr.render_inventory_section(SAMPLE_INVENTORY)
        self.assertEqual(html.count('class="inventory-icon"'), 3)
        self.assertEqual(html.count('class="inventory-subicon"'), 3)
        self.assertIn("/data/icons/food.png", html)
        self.assertIn("/data/icons/nature.png", html)
        self.assertIn("/data/icons/gate.png", html)
        self.assertIn("/data/icons/beer.png", html)
        self.assertIn("/data/icons/cafe.png", html)
        self.assertIn("/data/icons/tree.png", html)

    def test_counts_the_always_shown_features_that_have_no_filter(self):
        html = rr.render_inventory_section(SAMPLE_INVENTORY)
        self.assertIn("Gates, benches &amp; other facilities", html)
        self.assertIn("100", html)

    def test_says_the_cattle_are_tracked_live_rather_than_counted(self):
        html = rr.render_inventory_section(SAMPLE_INVENTORY)
        self.assertIn("tracked live", html)

    def test_omitted_entirely_when_no_inventory_is_available(self):
        self.assertEqual(rr.render_inventory_section(None), "")
        self.assertEqual(rr.render_inventory_section({"total": 0, "groups": []}), "")


class StatStripLabellingTests(unittest.TestCase):
    def test_food_count_is_labelled_as_food_not_as_the_whole_map(self):
        """The old "Places on the map" label read as a total for everything
        the app draws, when it only ever counted the food/drink/shop data."""
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        html = rr.render_stat_strip(findings, 689, None)
        self.assertIn("Places to eat, drink &amp; shop", html)
        self.assertNotIn("Places on the map", html)


class EventsSectionTests(unittest.TestCase):
    """A reader shouldn't have to guess whether a quiet week means "nothing
    on" or "nobody looked"."""

    def test_events_section_still_appears_when_there_are_no_events(self):
        findings, _ = rr.normalize_findings({"findings": []})
        html = rr.render_category_section("event", "event", findings)
        self.assertIn("Events in the forest", html)
        self.assertIn("No events listed this week", html)

    def test_road_section_still_appears_when_there_are_no_closures(self):
        findings, _ = rr.normalize_findings({"findings": []})
        html = rr.render_category_section("road", "road", findings)
        self.assertIn("Road closures &amp; access", html)
        self.assertIn("No closures to report this week", html)

    def test_events_section_lists_the_events_when_there_are_some(self):
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        html = rr.render_category_section("event", "event", findings)
        self.assertIn("Skylark Event", html)
        self.assertNotIn("No events listed this week", html)

    def test_event_with_no_when_defaults_to_this_week(self):
        # BASE_REPORT_DATA's "Skylark Event" has no "when" field.
        findings, _ = rr.normalize_findings(BASE_REPORT_DATA)
        html = rr.render_category_section("event", "event", findings)
        self.assertIn("This week", html)
        self.assertNotIn("Coming up in the next two months", html)

    def test_events_split_into_week_and_month_subgroups(self):
        data = {"findings": [
            {"category": "event", "title": "Near", "place": "Loughton", "status_label": "This week", "body": "x", "when": "week"},
            {"category": "event", "title": "Far", "place": "Epping", "status_label": "Coming up", "body": "y", "when": "month"},
        ]}
        findings, _ = rr.normalize_findings(data)
        html = rr.render_category_section("event", "event", findings)
        self.assertIn("This week", html)
        self.assertIn("Coming up in the next two months", html)
        self.assertLess(html.index("Near"), html.index("Coming up in the next two months"))
        self.assertLess(html.index("Coming up in the next two months"), html.index("Far"))


class CowIconTests(unittest.TestCase):
    """Cattle are shown with the app's own cow icon, not a numbered dot."""

    GRAZING = {
        "category": "grazing",
        "title": "Where the cattle are grazing",
        "place": "High Beach",
        "number": 5,
        "lon": 0.0247,
        "lat": 51.6580,
    }

    ICON = "data:image/png;base64,AAAA"

    def test_map_pin_for_cattle_uses_the_cow_icon(self):
        svg = rr.svg_map.build_pins_markup(
            [self.GRAZING], rr.svg_map.MapProjection(), cow_icon_url=self.ICON
        )
        self.assertIn(self.ICON, svg)
        self.assertIn("cow-pin-body", svg)
        self.assertNotIn("pin-num", svg)

    def test_other_findings_keep_their_numbered_dot(self):
        finding = {"category": "opening", "title": "A pub", "number": 1, "lon": 0.05, "lat": 51.62}
        svg = rr.svg_map.build_pins_markup(
            [finding], rr.svg_map.MapProjection(), cow_icon_url=self.ICON
        )
        self.assertIn("pin-num", svg)
        self.assertNotIn(self.ICON, svg)

    def test_legend_shows_a_cow_for_the_cattle_category(self):
        html = rr.render_map_legend()
        self.assertIn("cow-marker", html)
        self.assertIn("Cattle grazing", html)

    def test_list_beside_the_map_shows_a_cow_for_the_cattle_entry(self):
        html = rr.render_map_side_list([self.GRAZING])
        self.assertIn("cow-marker", html)
        self.assertNotIn(">5<", html)

    def test_the_icon_travels_with_the_page_rather_than_being_linked(self):
        """A report is read with no signal, saved and emailed on -- a linked
        image is a broken-image box in all three."""
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            icons = root / "data" / "icons"
            icons.mkdir(parents=True, exist_ok=True)
            shutil.copy(REAL_COW_ICON, icons / "cow.png")
            data = json.loads(json.dumps(BASE_REPORT_DATA))
            data["grazing"] = {"moved": True, "lon": 0.05, "lat": 51.62,
                               "place": "High Beach", "body": "Moved."}
            html = rr.render_report(data, root)
            self.assertIn("--cow-icon:url(\"data:image/png;base64,", html)
            self.assertNotIn("/data/icons/cow.png", html)

    def test_falls_back_to_the_icons_address_when_it_cannot_be_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(rr.cow_icon_uri(Path(tmp)), rr.COW_ICON_FALLBACK_URL)


class AppPromoTests(unittest.TestCase):
    def test_promo_sells_the_app_rather_than_just_linking_to_it(self):
        html = rr.render_app_promo("https://www.eppingforestfinds.uk/app", {"total": 1130})
        self.assertIn("Works with no signal", html)
        self.assertNotIn("early access", html.lower())
        self.assertIn("Open the map →", html)
        self.assertIn("free to use, with no account needed", html)
        self.assertIn('href="https://www.eppingforestfinds.uk/nearby"', html)

    def test_promo_copes_without_an_inventory_total(self):
        html = rr.render_app_promo("https://www.eppingforestfinds.uk/app", None)
        self.assertIn("free map for your next walk", html)

    def test_report_defaults_to_the_app_route(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(BASE_REPORT_DATA, root)
            self.assertIn('href="https://www.eppingforestfinds.uk/nearby"', html)

    def test_promo_sits_after_the_weeks_news_not_in_the_masthead(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(BASE_REPORT_DATA, root)
            self.assertLess(html.index('id="businesses"'), html.index('id="app"'))
            self.assertLess(html.index("</header>"), html.index('id="app"'))


class AiNoteTests(unittest.TestCase):
    def test_says_plainly_that_it_was_written_by_ai_and_may_be_wrong(self):
        html = rr.render_ai_note("https://www.eppingforestfinds.uk/app", "Monday, 15 September 2026")
        self.assertIn("automatically by AI", html)
        self.assertIn("can get things wrong", html)

    def test_links_into_the_apps_own_report_screen_naming_this_report(self):
        html = rr.render_ai_note("https://www.eppingforestfinds.uk/app", "Monday, 15 September 2026")
        self.assertIn("https://www.eppingforestfinds.uk/feedback#report=", html)
        self.assertIn("Monday%2C%2015%20September%202026", html)

    def test_is_the_last_thing_on_the_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(BASE_REPORT_DATA, root)
            self.assertLess(html.index('class="about-note"'), html.index('class="ai-note"'))


class SearchEngineTests(unittest.TestCase):
    """The report is a way for people to find the app, so each page has to be
    indexable and describe itself honestly -- without padding the page."""

    def render(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub", "Café"])
            return rr.render_report(BASE_REPORT_DATA, root)

    def test_title_names_the_week(self):
        self.assertIn("<title>Epping Forest Ledger — Wednesday, 3 September 2026</title>", self.render())

    def test_has_a_description_built_from_this_weeks_findings(self):
        html = self.render()
        self.assertIn('<meta name="description"', html)
        self.assertIn("1 local find", html)

    def test_description_lists_no_changes_when_the_week_was_quiet(self):
        text = rr.meta_description({}, [], ["Loughton"], "Monday, 15 September 2026")
        self.assertIn("no changes of note", text)

    def test_description_fits_a_search_snippet_and_ends_a_sentence(self):
        findings = [{"category": c} for c in ["opening"] * 12 + ["closing"] * 3 + ["road"] * 19 + ["event"] * 11]
        towns = ["Loughton", "Chingford", "Buckhurst Hill", "Chigwell", "Theydon Bois", "Epping", "Woodford Green", "Waltham Abbey"]
        text = rr.meta_description({}, findings, towns, "Wednesday, 23 September 2026")
        self.assertLessEqual(len(text), 160)
        self.assertRegex(text, r"(\.|…)$")
        self.assertIn("12 local finds", text)

    def test_description_counts_the_unnamed_towns_in_words(self):
        towns = ["Loughton", "Chingford", "Buckhurst Hill", "Chigwell", "Theydon Bois", "Epping", "Woodford Green", "Waltham Abbey"]
        text = rr.meta_description({}, [{"category": "road"}], towns, "Saturday, 10 October 2026")
        self.assertIn(" around Loughton, Chingford, Buckhurst Hill, Chigwell, and four other towns.", text)

    def test_description_counts_a_single_unnamed_town_in_the_singular(self):
        towns = ["Loughton", "Chingford", "Buckhurst Hill", "Chigwell", "Epping"]
        text = rr.meta_description({}, [], towns, "Saturday, 10 October 2026")
        self.assertIn("Buckhurst Hill, Chigwell, and one other town.", text)

    def test_has_a_canonical_address_on_the_official_domain(self):
        self.assertIn(
            '<link rel="canonical" href="https://www.eppingforestfinds.uk/reports/'
            'epping-forest-ledger-2026-09-03.html">',
            self.render(),
        )

    def test_is_open_to_search_engines(self):
        self.assertIn('content="index, follow', self.render())

    def test_has_link_preview_and_structured_data(self):
        html = self.render()
        self.assertIn('property="og:title"', html)
        self.assertIn('"@type": "NewsArticle"', html)


class RenderReportEndToEndTests(unittest.TestCase):
    def test_smoke_renders_valid_looking_html(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub", "Café", "Café"])
            html = rr.render_report(BASE_REPORT_DATA, root)
            self.assertTrue(html.strip().startswith("<!doctype html>"))
            self.assertIn("<svg", html)
            self.assertIn("https://www.eppingforestfinds.uk", html)
            self.assertIn("The Hair of the Dog", html)

    def test_fonts_are_self_hosted_files_that_exist_with_no_third_party_host(self):
        import re
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(BASE_REPORT_DATA, root)
        self.assertNotIn("fonts.googleapis.com", html)
        self.assertNotIn("fonts.gstatic.com", html)
        self.assertNotIn("Fraunces", html)
        repo = Path(__file__).resolve().parent.parent
        files = set(re.findall(r'/assets/home/fonts/[\w.-]+\.woff2', html))
        self.assertEqual(
            {Path(f).name for f in files},
            {"RobotoSlab-latin-var.woff2", "PublicSans-latin-var.woff2"},
        )
        for f in files:
            self.assertTrue((repo / f.lstrip("/")).is_file(), f)

    def test_newsletter_leads_with_map_before_details_and_uses_homepage_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            html = rr.render_report(BASE_REPORT_DATA, root)
            self.assertLess(html.index('id="map"'), html.index('id="businesses"'))
            self.assertLess(html.index('id="map"'), html.index('id="newsletter"'))
            self.assertIn('class="stat-strip', html)
            self.assertLess(html.index('class="stat-strip'), html.index("</header>"))
            self.assertGreater(html.index('footer class="coverage"'), html.index('id="app"'))
            self.assertNotIn(">What's on the map</h2>", html)
            self.assertIn('/assets/home/epping-longhorns.jpg', html)
            self.assertIn('<source type="image/webp"', html)
            for width in (480, 768, 960, 1280, 1600):
                self.assertIn(f'/assets/home/epping-longhorns-{width}.webp {width}w', html)
            self.assertIn('fetchpriority="high"', rr.render_hero_photo())
            self.assertIn('<p>Want the weekly Ledger by email? Tick the box when you sign up.</p>', html)
            self.assertIn('/#signup">Get updates →</a>', html)
            self.assertNotIn('early tester', html)
            self.assertNotIn('Keep me in the loop', html)
            self.assertNotIn('for weekly Ledger updates when they launch', html)
            self.assertNotIn('You will need early access', html)
            self.assertIn('report it here', html)

    def test_jargon_in_finding_body_blocks_render(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            data = json.loads(json.dumps(BASE_REPORT_DATA))  # deep copy
            data["findings"][0]["body"] = "Removed way/450058980 from data/local-landmarks-food.geojson."
            with self.assertRaises(ValueError):
                rr.render_report(data, root)

    def test_write_report_creates_file_named_by_date(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_repo_root(Path(tmp), ["Pub"])
            path = rr.write_report(BASE_REPORT_DATA, root)
            self.assertTrue(path.exists())
            self.assertEqual(path.name, "epping-forest-ledger-2026-09-03.html")


class TownLinkTests(unittest.TestCase):
    """A reader who sees a town named in the Ledger can tap through to its town page."""

    def link(self, fragment):
        return town_links.link_towns(f"<html><body>{fragment}</body></html>")[len("<html><body>"):-len("</body></html>")]

    def linked(self, fragment):
        return re.findall(r'<a href="/places/([\w-]+)/"[^>]*>([^<]*)</a>', self.link(fragment))

    def test_rendered_report_links_towns_in_intro_address_body_side_list_and_footer(self):
        data = dict(BASE_REPORT_DATA, intro="News from Woodford Green.", coverage_area=["Loughton", "Chingford"])
        data["findings"] = [dict(data["findings"][0], body="Now open in Buckhurst Hill.")]
        with tempfile.TemporaryDirectory() as tmp:
            html = rr.render_report(data, make_repo_root(Path(tmp), ["Pub"]))
        self.assertRegex(html, r'<p class="banner">News from <a href="/places/woodford/"[^>]*>Woodford Green</a>')
        self.assertIn('<p class="addr"><a href="/places/loughton/">Loughton</a></p>', html)
        self.assertIn('<p>Now open in <a href="/places/buckhurst-hill/">Buckhurst Hill</a>.</p>', html)
        self.assertIn('<span><a href="/places/loughton/">Loughton</a></span>', html)
        self.assertIn('<a href="/places/chingford/">Chingford</a></footer>', html)

    def test_names_that_include_a_district_word_link_as_a_whole_phrase(self):
        self.assertEqual(self.linked("<p>In South Woodford.</p>"), [("woodford", "South Woodford")])
        self.assertEqual(self.linked("<p>In North Chingford.</p>"), [("chingford", "North Chingford")])
        self.assertEqual(self.linked("<p>Near High Beech.</p><p>Near High Beach.</p>"),
                         [("high-beach", "High Beech"), ("high-beach", "High Beach")])

    def test_a_high_street_or_possessive_still_links_the_town(self):
        self.assertEqual(self.linked("<p>Loughton High Street.</p><p>Leytonstone High Road.</p><p>Epping's lanes.</p>"),
                         [("loughton", "Loughton"), ("leytonstone", "Leytonstone"), ("epping", "Epping")])

    def test_names_that_are_not_the_town_are_left_alone(self):
        for text in ("Epping Forest's cattle", "the Epping forest edge", "Epping Upland", "Epping Forest District",
                     "Woodford New Road", "Chingford Road", "Chingford road", "Epping New Road", "Loughton Way",
                     "Woodford Avenue", "Wanstead Flats", "Woodford Bridge", "Woodford Super Store",
                     "Chingford Mount Road", "Woodford Memorial Hall", "Epping Bean", "Woodford Green Cricket Club",
                     "Eppingham", "high-beech-loughton", "example.org/Loughton"):
            with self.subTest(text=text):
                self.assertEqual(self.linked(f"<p>{text}</p>"), [])

    def test_only_the_first_mention_of_a_town_in_each_paragraph_is_linked(self):
        self.assertEqual(self.linked("<p>Loughton and Woodford Green, South Woodford, Loughton.</p><p>Loughton.</p>"),
                         [("loughton", "Loughton"), ("woodford", "Woodford Green"), ("loughton", "Loughton")])

    def test_headings_links_controls_code_and_promos_are_left_alone(self):
        for fragment in ('<h2>Loughton</h2>', '<a href="/x">Loughton</a>', '<button>Loughton</button>',
                         '<figure><figcaption>Loughton</figcaption></figure>', '<svg><text>Loughton</text></svg>',
                         '<script>var a = "<p>Loughton</p>";</script>', '<style>.a{content:"Loughton"}</style>',
                         '<img alt="Loughton > Epping">', '<!-- <p>Loughton</p> -->', '<form><p>Loughton</p></form>',
                         '<section id="app"><p>Loughton</p></section>',
                         '<section id="newsletter"><p>Loughton</p></section>',
                         '<div class="txt"><strong>Loughton Fair</strong><strong>Loughton</strong></div>'):
            with self.subTest(fragment=fragment):
                self.assertEqual(self.link(fragment), fragment)

    def test_running_it_twice_changes_nothing_more(self):
        once = self.link("<p>Loughton, then Loughton again, and Epping.</p>")
        self.assertEqual(self.link(once), once)

    def test_every_published_edition_has_its_town_links_and_nothing_else_would_change(self):
        for path in sorted((Path(__file__).resolve().parent.parent / "reports").glob("epping-forest-ledger-*.html")):
            with self.subTest(edition=path.name):
                html = path.read_bytes().decode("utf-8")
                self.assertIn('href="/places/', html)
                self.assertEqual(town_links.link_towns(html), html)


def render_findings(findings):
    with tempfile.TemporaryDirectory() as tmp:
        root = make_repo_root(Path(tmp), ["Pub"])
        return rr.render_report({"date": "2026-11-22", "findings": findings}, root)


def transit(line=None, **extra):
    finding = {"category": "road", "title": "Transit thing", "place": "Epping",
               "status_label": "Delays", "body": "Delays.", "sources": []}
    if line:
        finding["line"] = line
    finding.update(extra)
    return finding


def map_pin_count(html):
    return html.count('class="pin-num"')


def icon_of(html):
    """The decorative line icon the reader sees beside a card title, or None."""
    import re
    match = re.search(r'<span class="line-icon[^"]*" aria-hidden="true">(.*?)</span>', html, re.S)
    return match.group(1) if match else None


class LineIconTests(unittest.TestCase):
    def test_each_line_has_its_own_distinct_icon(self):
        icons = {line: icon_of(rr.render_card(dict(transit(line), number=1)))
                 for line in ("central", "elizabeth", "weaver", "bus")}
        for line, icon in icons.items():
            self.assertTrue(icon, line)
        self.assertEqual(len(set(icons.values())), 4)

    def test_icons_use_the_tfl_colours(self):
        card = lambda line: rr.render_card(dict(transit(line), number=1)).upper()
        self.assertIn("#E32017", card("central"))
        self.assertIn("#6950A1", card("elizabeth"))
        self.assertIn("#EE7C0E", card("weaver"))

    def test_unknown_or_missing_line_shows_no_icon(self):
        self.assertIsNone(icon_of(rr.render_card(dict(transit(), number=1))))
        self.assertIsNone(icon_of(rr.render_card(dict(transit("dlr"), number=1))))


class SubcategoryIconTests(unittest.TestCase):
    """Cards for places matching an app subcategory wear that subcategory's icon."""
    STUB = [
        {"slug": "fiana", "name": "Fiana", "key": "restaurants", "groupKey": "food"},
        {"slug": "express", "name": "The Avenue Express", "key": "shops", "groupKey": "locations"},
    ]

    def setUp(self):
        self._saved = rr._BUSINESS_LINKS
        rr._BUSINESS_LINKS = rr.business_links.BusinessLinks(self.STUB)

    def tearDown(self):
        rr._BUSINESS_LINKS = self._saved

    def subicon(self, finding):
        import re
        html = rr.render_card(dict(finding, number=1))
        match = re.search(r'<img class="card-subicon" src="([^"]*)" alt="">', html)
        return match.group(1) if match else None

    def business(self, title, **extra):
        return dict({"category": "opening", "title": title, "place": "Epping",
                     "status_label": "Open", "body": "Now open.", "sources": []}, **extra)

    def uri(self, key):
        return rr.inventory_icon_uri(rr.REPO_ROOT, key)

    def test_restaurant_card_shows_the_restaurant_icon(self):
        icon = self.subicon(self.business("Fiana"))
        self.assertTrue(icon)
        self.assertEqual(icon, self.uri("restaurants"))

    def test_shop_card_shows_the_shop_icon_and_differs_from_restaurant(self):
        icon = self.subicon(self.business("The Avenue Express"))
        self.assertEqual(icon, self.uri("shops"))
        self.assertNotEqual(icon, self.uri("restaurants"))

    def test_unresolved_name_shows_no_subcategory_icon(self):
        self.assertIsNone(self.subicon(self.business("Nowhere Cafe")))

    def test_event_card_shows_the_events_icon(self):
        event = {"category": "event", "title": "Fun day", "place": "Epping",
                 "status_label": "Sat", "body": "x", "sources": []}
        self.assertEqual(self.subicon(event), self.uri("events"))
        self.assertTrue(self.uri("events"))

    def test_explicit_subcategory_wins_over_resolution(self):
        self.assertEqual(self.subicon(self.business("Fiana", subcategory="pubs")), self.uri("pubs"))

    def test_explicit_subcategory_overrides_the_event_default(self):
        event = {"category": "event", "title": "Quiz", "place": "Epping",
                 "status_label": "Sat", "body": "x", "sources": [], "subcategory": "pubs"}
        self.assertEqual(self.subicon(event), self.uri("pubs"))

    def test_unknown_explicit_subcategory_shows_no_icon(self):
        self.assertIsNone(self.subicon(self.business("Fiana", subcategory="spaceships")))

    def test_line_icon_wins_over_subcategory_icon(self):
        html = rr.render_card(dict(self.business("Fiana", line="central"), number=1))
        self.assertIn('class="line-icon', html)
        self.assertNotIn("card-subicon", html)

    def test_notices_and_road_closures_get_no_subcategory_icon(self):
        self.assertIsNone(self.subicon(transit(title="Fiana")))

    def test_chain_resolves_by_nearest_branch(self):
        rr._BUSINESS_LINKS = rr.business_links.BusinessLinks([
            {"slug": "a", "name": "Chain", "key": "cafes", "lat": 51.6, "lon": 0.1},
            {"slug": "b", "name": "Chain", "key": "shops", "lat": 51.7, "lon": 0.2},
        ])
        icon = self.subicon(self.business("Chain", lat=51.7, lon=0.2))
        self.assertEqual(icon, self.uri("shops"))
        self.assertIsNone(self.subicon(self.business("Chain")))


class PointsPinTests(unittest.TestCase):
    INSIDE_A = {"lon": 0.05, "lat": 51.62}
    INSIDE_B = {"lon": 0.03, "lat": 51.66}
    OUTSIDE = {"lon": -1.5, "lat": 52.9}

    def test_finding_with_several_points_pins_each_with_its_number(self):
        html = render_findings([transit("central", points=[self.INSIDE_A, self.INSIDE_B])])
        self.assertEqual(map_pin_count(html), 2)
        self.assertIn('<span class="pin-chip', html)
        self.assertIn("1 road or access notice", html)

    def test_points_outside_the_map_get_no_pin_and_no_chip(self):
        html = render_findings([transit("central", points=[self.OUTSIDE])])
        self.assertEqual(map_pin_count(html), 0)
        self.assertNotIn('<span class="pin-chip', html)
        self.assertIn("Transit thing", html)
        self.assertIn("Nothing needed a pin on the map this week", html)

    def test_only_the_points_inside_the_map_are_drawn(self):
        html = render_findings([transit(points=[self.OUTSIDE, self.INSIDE_A])])
        self.assertEqual(map_pin_count(html), 1)

    def test_findings_without_points_or_position_are_not_pinned(self):
        html = render_findings([transit("weaver", points=[])])
        self.assertEqual(map_pin_count(html), 0)
        self.assertNotIn('<span class="pin-chip', html)

    def test_junk_points_are_ignored(self):
        html = render_findings([transit(points=[{"lon": "x", "lat": None}, "nope", {"lon": float("nan"), "lat": 51.6}])])
        self.assertEqual(map_pin_count(html), 0)

    def test_top_level_position_still_pins_and_counts_once(self):
        html = render_findings([transit(lon=0.05, lat=51.62), transit(points=[self.INSIDE_A, self.INSIDE_B])])
        self.assertEqual(map_pin_count(html), 3)
        self.assertIn("2 road or access notices", html)
        self.assertNotIn("things to know", html)

    def test_the_summary_says_what_was_found_added_closed_and_disrupted(self):
        html = rr.render_map_section(
            {"type": "FeatureCollection", "features": []},
            [dict(transit(lon=0.05, lat=51.62), category="opening", number=1),
             dict(transit(lon=0.05, lat=51.62), category="closing", number=2),
             dict(transit(lon=0.05, lat=51.62), category="road", number=3)],
            cow_icon="",
        )
        self.assertIn("Found 1 new place and added it to the map", html)
        self.assertIn("1 place reported closed", html)
        self.assertIn("1 road or access notice", html)

    def test_the_side_list_lists_a_multi_point_finding_once(self):
        html = rr.render_map_side_list([dict(transit(points=[self.INSIDE_A, self.INSIDE_B]), number=1)])
        self.assertEqual(html.count('class="find-mini"'), 1)


class RobustPointsTests(unittest.TestCase):
    def test_numeric_points_value_is_treated_as_no_points(self):
        html = render_findings([transit("central", points=5)])
        self.assertIn("Transit thing", html)
        self.assertEqual(map_pin_count(html), 0)
        self.assertNotIn('<span class="pin-chip', html)

    def test_bool_and_non_finite_points_are_not_drawn(self):
        html = render_findings([transit(points=[{"lon": True, "lat": False}, {"lon": float("inf"), "lat": 51.6}])])
        self.assertEqual(map_pin_count(html), 0)

    def test_a_repeated_point_is_drawn_once(self):
        spot = {"lon": 0.05, "lat": 51.62}
        html = render_findings([transit(points=[spot, dict(spot)])])
        self.assertEqual(map_pin_count(html), 1)

    def test_off_canvas_finding_is_left_out_of_the_side_list(self):
        inside = dict(transit(title="Inside thing", points=[{"lon": 0.05, "lat": 51.62}]), number=1)
        outside = dict(transit(title="Outside thing", points=[{"lon": -1.5, "lat": 52.9}]), number=2)
        html = rr.render_map_side_list([inside, outside])
        self.assertIn("Inside thing", html)
        self.assertNotIn("Outside thing", html)


class MapProjectionConsistencyTests(unittest.TestCase):
    def test_count_side_list_and_pins_agree_for_a_custom_projection(self):
        from scripts.report.geo import MapProjection
        # A small map around Epping only: the default-map spot at Loughton is off this canvas.
        small = MapProjection(bbox={"south": 51.68, "north": 51.70, "west": 0.10, "east": 0.13})
        finding = dict(transit(title="Loughton thing", points=[{"lon": 0.05, "lat": 51.64}]), number=1)
        geojson = {"type": "FeatureCollection", "features": []}
        html = rr.render_map_section(geojson, [finding], None, projection=small)
        self.assertEqual(map_pin_count(html), 0)
        self.assertIn("Nothing needed a pin on the map this week", html)
        self.assertNotIn("Loughton thing", html)


class SharePreviewAndHeadingTests(unittest.TestCase):
    def render(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo_root = make_repo_root(Path(tmp), ["Pub"])
            icons = repo_root / "data" / "icons"
            icons.mkdir()
            shutil.copy(REAL_COW_ICON, icons / "cow.png")
            return rr.render_report(BASE_REPORT_DATA, repo_root)

    def test_a_shared_edition_previews_the_wide_longhorn_photograph(self):
        html = self.render()
        card = "https://www.eppingforestfinds.uk/assets/home/epping-longhorns-social.jpg"
        self.assertIn(f'<meta property="og:image" content="{card}">', html)
        self.assertIn(f'<meta name="twitter:image" content="{card}">', html)
        self.assertIn('<meta property="og:image:width" content="1200">', html)
        self.assertIn('<meta property="og:image:height" content="630">', html)
        self.assertIn('<meta property="og:image:alt" content="GPS-collared English Longhorn cattle grazing in Epping Forest.">', html)

    def test_the_heading_names_the_publication_and_the_date(self):
        heading = re.search(r"<h1[^>]*>(.*?)</h1>", self.render(), re.S).group(1)
        self.assertEqual(re.sub(r"<[^>]+>", "", heading), "Epping Forest Ledger, Wednesday, 3 September 2026")


def closure(body, line="central", **extra):
    label = "Central line" if line == "central" else "Weaver line (London Overground)"
    finding = {"category": "road", "title": f"{label}: Part Closure", "place": label, "status_label": "Part Closure",
               "body": body, "line": line,
               "sources": [{"label": "TfL service status", "url": "https://tfl.gov.uk/tube-dlr-overground/status/"}]}
    finding.update(extra)
    return finding


def road_cards(html):
    road = re.search(r'<section id="road">(.*?)</section>', html, re.S).group(1)
    return road.split('<div class="card ')[1:]


def closure_items(card):
    return [re.sub(r"<[^>]+>", "", item) for item in re.findall(r"<li>(.*?)</li>", card, re.S)]


class GroupedClosureTests(unittest.TestCase):
    LATER = "CENTRAL LINE: Sunday 31 January, no service between A and B. Dates: 31 Jan 2027 to 1 Feb 2027."
    SOONER = "LONDON UNDERGROUND: Christmas Day, 25 December, no service on any line. Dates: 25 Dec 2026."

    def test_a_lines_closures_share_one_card_listed_by_start_date(self):
        cards = road_cards(render_findings([closure(self.LATER), closure(self.SOONER)]))
        self.assertEqual(len(cards), 1)
        self.assertIn("<h3>Central line: 2 planned closures</h3>", cards[0])
        self.assertNotIn('class="addr"', cards[0])
        self.assertNotIn("status-label", cards[0])
        self.assertEqual(cards[0].count('class="src"'), 1)
        self.assertEqual(cards[0].count("tube-dlr-overground/status/"), 1)
        self.assertEqual(closure_items(cards[0]), [
            "Christmas Day, 25 December, no service on any line.",
            "Sunday 31 January, no service between A and B.",
        ])

    def test_dates_stay_when_the_text_names_no_day(self):
        html = render_findings([
            closure("Weaver line (London Overground): planned engineering works. Dates: 9 Jan 2027.", "weaver"),
            closure("WEAVER LINE: Reduced service on Sundays. Dates: 16 Jan 2027.", "weaver"),
        ])
        card, = road_cards(html)
        self.assertIn("Weaver line (London Overground): 2 planned closures", card)
        self.assertEqual(closure_items(card), [
            "Weaver line (London Overground): planned engineering works. Dates: 9 Jan 2027.",
            "Reduced service on Sundays. Dates: 16 Jan 2027.",
        ])

    def test_a_strike_in_the_group_is_called_out(self):
        card, = road_cards(render_findings([
            closure(self.LATER),
            closure("CENTRAL LINE: Strike action on 4 March. Dates: 4 Mar 2027.", status_label="Strike"),
        ]))
        self.assertIn('<span class="status-label warning">Strike</span>', card)
        self.assertEqual(closure_items(card)[1], "Strike: Strike action on 4 March.")

    def test_the_grouped_card_counts_once_everywhere_and_keeps_every_pin(self):
        html = render_findings([
            closure(self.LATER, points=[{"lon": 0.07, "lat": 51.65}]),
            closure(self.SOONER, points=[{"lon": 0.11, "lat": 51.69}, {"lon": 0.07, "lat": 51.65}]),
            transit(title="Car park hours"),
        ])
        self.assertIn('<div class="n mono warning">2</div>', html)
        self.assertIn("2 road and access changes", html)
        self.assertEqual(map_pin_count(html), 2)
        self.assertEqual(len(re.findall(r'class="find-mini"', html)), 1)
        self.assertEqual(html.count('<span class="pin-chip warning">1</span>'), 1)

    def test_single_closures_and_bus_stops_keep_their_own_cards(self):
        cards = road_cards(render_findings([
            closure(self.LATER),
            closure("WEAVER LINE: Sunday 24 January. Dates: 24 Jan 2027.", "weaver"),
            transit("bus", title="Bus stop disruption: A"),
            transit("bus", title="Bus stop disruption: B"),
        ]))
        self.assertEqual(len(cards), 4)
        self.assertIn("CENTRAL LINE: Sunday 31 January, no service between A and B. Dates:", cards[0])
        self.assertIn('class="addr"', cards[0])

    def grouped_items(self, *bodies):
        card, = road_cards(render_findings([closure(body) for body in bodies]))
        return closure_items(card)

    def test_dates_stay_when_they_say_more_than_the_text_does(self):
        kept = [
            "Sunday 3 January, no service between A and B. Dates: 3 Jan 2027; 10 Jan 2027.",
            "Sunday 4 January, no service. Dates: 4 Jan 2027; 11 Jan 2027; and 3 more.",
            "Until the end of March, no service at weekends. Dates: 9 Jan 2027 to 28 Mar 2027.",
            "Sunday 17 January and later, no service. Dates: 16 Jan 2027.",
        ]
        self.assertEqual(self.grouped_items(*kept), [kept[0], kept[1], kept[2], kept[3]])

    def test_dates_go_when_the_text_already_names_the_start_day(self):
        self.assertEqual(self.grouped_items(
            "Sunday 3, no service. Dates: 3 Jan 2027.",
            "Boxing Day, 26 December, no service. Dates: 26 Dec 2026 to 27 Dec 2026.",
        ), ["Boxing Day, 26 December, no service.", "Sunday 3, no service."])

    def test_a_long_ranges_end_date_stays_unless_the_text_names_the_end_day(self):
        weeks = "Sunday 3 January, no service at weekends. Dates: 3 Jan 2027 to 20 Feb 2027."
        two_days = "Monday 21 and Tuesday 22 December, no late trains. Dates: 21 Dec 2026 to 23 Dec 2026."
        named = "Sunday 24 January to Tuesday 26 January, no service. Dates: 24 Jan 2027 to 26 Jan 2027."
        self.assertEqual(self.grouped_items(weeks, named, two_days), [
            two_days, weeks, "Sunday 24 January to Tuesday 26 January, no service.",
        ])

    def test_words_after_the_dates_sentence_are_never_lost(self):
        self.assertEqual(self.grouped_items(
            "Sunday 3 January, no service. Dates: 3 Jan 2027. Buses replace trains.",
            "Engineering works. Dates: 9 Jan 2027. Check before travelling.",
        ), [
            "Sunday 3 January, no service. Buses replace trains.",
            "Engineering works. Dates: 9 Jan 2027. Check before travelling.",
        ])

    def test_a_points_value_that_is_not_a_list_counts_as_no_points(self):
        html = render_findings([
            closure(self.LATER, points=5),
            closure(self.SOONER, points={"lon": 0.07, "lat": 51.65}),
        ])
        card, = road_cards(html)
        self.assertIn("2 planned closures", card)
        self.assertEqual(map_pin_count(html), 0)


if __name__ == "__main__":
    unittest.main()
