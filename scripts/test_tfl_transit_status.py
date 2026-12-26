#!/usr/bin/env python3
"""Unit tests for scripts/report/tfl_transit_status.py. Run: python3 scripts/test_tfl_transit_status.py"""
import contextlib
import io
import json
import os
import sys
import http.client
import socket
import unittest
import urllib.error
from pathlib import Path
from datetime import date
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.report import tfl_transit_status  # noqa: E402
from scripts.report.tfl_transit_status import (  # noqa: E402
    line_status_findings,
    stop_disruption_findings,
)

TEST_LINES = (
    {"id": "central", "label": "Central line"},
    {"id": "weaver", "label": "Weaver line (London Overground)"},
)


def good_service_line(line_id, name):
    return {
        "id": line_id,
        "name": name,
        "lineStatuses": [{"statusSeverity": 10, "statusSeverityDescription": "Good Service"}],
    }


def soon():
    """A validity period a few days from now, so fixtures stay in the window."""
    from datetime import timedelta
    day = tfl_transit_status.london_today() + timedelta(days=5)
    return [{"fromDate": f"{day.isoformat()}T00:30:00Z", "toDate": f"{day.isoformat()}T04:30:00Z"}]


def disrupted_line(line_id, name, severity, severity_description, **disruption_fields):
    status = {
        "statusSeverity": severity,
        "statusSeverityDescription": severity_description,
        "reason": disruption_fields.pop("reason", None),
    }
    status["validityPeriods"] = disruption_fields.pop("validityPeriods", None) or soon()
    if disruption_fields:
        status["disruption"] = disruption_fields
    return {"id": line_id, "name": name, "lineStatuses": [status]}


class LineStatusFindingsTests(unittest.TestCase):
    def test_good_service_produces_no_finding(self):
        lines_json = [
            good_service_line("central", "Central"),
            good_service_line("weaver", "Weaver"),
        ]
        self.assertEqual(line_status_findings(lines_json, TEST_LINES), [])

    def test_disrupted_line_becomes_a_finding(self):
        lines_json = [
            disrupted_line(
                "central", "Central", 5, "Part Closure",
                description="No service between Epping and Loughton for engineering works.",
                validityPeriods=[
                    {"fromDate": "2027-01-09T00:30:00Z", "toDate": "2027-01-10T04:30:00Z"},
                    {"fromDate": "2027-01-16T00:30:00Z", "toDate": "2027-01-16T04:30:00Z"},
                ],
            ),
        ]
        findings = line_status_findings(lines_json, TEST_LINES, today=date(2026, 12, 12))
        self.assertEqual(len(findings), 1)
        finding = findings[0]
        self.assertEqual(finding["category"], "road")
        self.assertEqual(finding["place"], "Central line")
        self.assertEqual(finding["status_label"], "Part Closure")
        self.assertIn("Epping and Loughton", finding["body"])
        self.assertIn("Dates: 9 Jan 2027 to 10 Jan 2027; 16 Jan 2027.", finding["body"])
        self.assertEqual(finding["sources"][0]["label"], "TfL service status")

    def test_live_delays_are_not_reported(self):
        live = [
            disrupted_line("central", "Central", 6, "Severe Delays", description="Signal failure at Debden."),
            disrupted_line("central", "Central", 9, "Minor Delays", reason="Train cancellations."),
        ]
        self.assertEqual(line_status_findings(live, TEST_LINES), [])

    def test_strike_is_reported_as_a_strike_with_its_dates(self):
        lines_json = [disrupted_line(
            "central", "Central", 3, "Part Suspended",
            description="No service on the Central line because of strike action.",
            validityPeriods=[{"fromDate": "2027-02-02T00:00:00Z", "toDate": "2027-02-04T23:59:00Z"}],
        )]
        finding = line_status_findings(lines_json, TEST_LINES, today=date(2027, 1, 20))[0]
        self.assertEqual(finding["status_label"], "Strike")
        self.assertIn("Dates: 2 Feb 2027 to 4 Feb 2027.", finding["body"])

    def test_a_delay_that_mentions_a_strike_is_reported(self):
        lines_json = [disrupted_line("weaver", "Weaver", 6, "Severe Delays", reason="Industrial action.")]
        self.assertEqual(line_status_findings(lines_json, TEST_LINES)[0]["status_label"], "Strike")

    def test_adjacent_periods_merge_and_long_lists_are_capped(self):
        periods = [{"fromDate": f"2027-03-{d:02d}T00:00:00Z", "toDate": f"2027-03-{d:02d}T04:00:00Z"} for d in (1, 2)]
        periods += [{"fromDate": f"2027-04-{d:02d}T00:00:00Z", "toDate": f"2027-04-{d:02d}T04:00:00Z"} for d in range(3, 30, 3)]
        lines_json = [disrupted_line("central", "Central", 4, "Planned Closure", description="Works.", validityPeriods=periods)]
        body = line_status_findings(lines_json, TEST_LINES, today=date(2027, 2, 25))[0]["body"]
        self.assertIn("1 Mar 2027 to 2 Mar 2027;", body)
        self.assertIn("and 3 more.", body)

    def test_no_day_relative_wording(self):
        lines_json = [disrupted_line("central", "Central", 4, "Planned Closure", description="Works.",
                                     validityPeriods=[{"fromDate": "2027-03-01T00:00:00Z", "toDate": "2027-03-01T04:00:00Z"}])]
        body = line_status_findings(lines_json, TEST_LINES, today=date(2027, 2, 20))[0]["body"].lower()
        self.assertNotIn("today", body)
        self.assertNotIn("tomorrow", body)

    def test_live_suspension_is_not_reported(self):
        lines_json = [disrupted_line("central", "Central", 3, "Part Suspended", description="Person on the track at Debden.")]
        self.assertEqual(line_status_findings(lines_json, TEST_LINES), [])

    def test_bird_strike_is_not_a_strike(self):
        lines_json = [disrupted_line("central", "Central", 6, "Severe Delays", reason="Bird strike on a train at Loughton.")]
        self.assertEqual(line_status_findings(lines_json, TEST_LINES), [])

    def test_open_ended_and_finished_periods_are_dropped(self):
        lines_json = [disrupted_line("central", "Central", 5, "Part Closure", description="Works.", validityPeriods=[
            {"fromDate": "2027-01-09T00:30:00Z"},
            {"fromDate": "2026-12-01T00:30:00Z", "toDate": "2026-12-02T04:30:00Z"},
            {"fromDate": "2027-01-16T00:30:00Z", "toDate": "2027-01-16T04:30:00Z"},
        ])]
        body = line_status_findings(lines_json, TEST_LINES, today=date(2026, 12, 12))[0]["body"]
        self.assertEqual(body, "Works. Dates: 16 Jan 2027.")

    def test_summer_time_end_date_uses_london_day(self):
        lines_json = [disrupted_line("central", "Central", 5, "Part Closure", description="Works.", validityPeriods=[
            {"fromDate": "2027-07-03T23:30:00Z", "toDate": "2027-07-04T23:00:00Z"},
        ])]
        # Both timestamps are already the next London day in BST.
        body = line_status_findings(lines_json, TEST_LINES, today=date(2027, 6, 20))[0]["body"]
        self.assertIn("Dates: 4 Jul 2027 to 5 Jul 2027.", body)

    def test_tfl_day_relative_wording_is_replaced(self):
        lines_json = [disrupted_line("central", "Central", 5, "Part Closure", description="No service from tomorrow evening.",
                                     validityPeriods=[{"fromDate": "2027-03-01T00:00:00Z", "toDate": "2027-03-01T04:00:00Z"}])]
        body = line_status_findings(lines_json, TEST_LINES, today=date(2027, 2, 20))[0]["body"].lower()
        self.assertNotIn("tomorrow", body)
        self.assertIn("1 mar 2027", body)

    def test_status_without_an_upcoming_dated_window_is_not_reported(self):
        today = date(2026, 12, 12)
        for periods in (
            [{"fromDate": "2026-01-01T00:00:00Z", "toDate": "2026-01-02T00:00:00Z"}],  # over
            [{"fromDate": "2027-01-09T00:30:00Z"}],  # open-ended
            [{"fromDate": "2027-06-01T00:00:00Z", "toDate": "2027-06-02T00:00:00Z"}],  # beyond horizon
            [{"fromDate": "not a date", "toDate": "also not"}],  # unparseable
        ):
            line = disrupted_line("central", "Central", 4, "Planned Closure", description="Works.")
            line["lineStatuses"][0]["validityPeriods"] = periods
            self.assertEqual(line_status_findings([line], TEST_LINES, today=today), [], periods)
        line = disrupted_line("central", "Central", 4, "Planned Closure", description="Works.")
        del line["lineStatuses"][0]["validityPeriods"]
        self.assertEqual(line_status_findings([line], TEST_LINES, today=today), [])

    def test_falls_back_to_reason_when_no_disruption_description(self):
        lines_json = [disrupted_line("weaver", "Weaver", 6, "Part Closure", reason="Planned engineering works.")]
        findings = line_status_findings(lines_json, TEST_LINES)
        self.assertTrue(findings[0]["body"].startswith("Planned engineering works. Dates: "))

    def test_unlisted_line_falls_back_to_its_own_name(self):
        lines_json = [disrupted_line("central", "Central", 5, "Part Closure", reason="Signal failure.")]
        findings = line_status_findings(lines_json, lines=())
        self.assertEqual(findings[0]["place"], "Central")

    def test_multiple_statuses_on_one_line_each_produce_a_finding(self):
        lines_json = [{
            "id": "central",
            "name": "Central",
            "lineStatuses": [
                {"statusSeverity": 4, "statusSeverityDescription": "Planned Closure", "reason": "Early closure.", "validityPeriods": soon()},
                {"statusSeverity": 6, "statusSeverityDescription": "Part Closure", "reason": "Planned closure.", "validityPeriods": soon()},
            ],
        }]
        findings = line_status_findings(lines_json, TEST_LINES)
        self.assertEqual(len(findings), 2)

    def test_line_status_request_looks_ahead_not_at_the_live_board(self):
        with mock.patch.object(tfl_transit_status, "_get_json", return_value=[]) as get_json:
            tfl_transit_status.fetch_line_statuses(today=date(2027, 1, 1))
        self.assertTrue(get_json.call_args[0][0].endswith("/Status/2027-01-01/to/2027-03-02?detail=true"))

    def test_line_status_request_asks_only_for_central_and_weaver(self):
        with mock.patch.object(tfl_transit_status, "_get_json", return_value=[]) as get_json:
            tfl_transit_status.fetch_line_statuses()
        url = get_json.call_args[0][0]
        self.assertIn("/Line/central,weaver/Status", url)
        self.assertRegex(url, r"/Status/\d{4}-\d{2}-\d{2}/to/\d{4}-\d{2}-\d{2}\?detail=true$")
        self.assertNotIn("elizabeth", url)


class StopDisruptionFindingsTests(unittest.TestCase):
    def test_no_disruptions_produces_no_findings(self):
        self.assertEqual(stop_disruption_findings([]), [])
        self.assertEqual(stop_disruption_findings(None), [])

    def test_disruption_names_its_affected_stops(self):
        disruptions_json = [{
            "description": "Stop closed while a bus shelter is repaired.",
            "closureText": "closed",
            "affectedStops": [{"commonName": "Loughton Station"}],
        }]
        findings = stop_disruption_findings(disruptions_json)
        self.assertEqual(len(findings), 1)
        finding = findings[0]
        self.assertEqual(finding["category"], "road")
        self.assertEqual(finding["place"], "Loughton Station")
        self.assertEqual(finding["status_label"], "closed")
        self.assertIn("bus shelter", finding["body"])

    def test_multiple_affected_stops_are_combined_and_deduplicated(self):
        disruptions_json = [{
            "description": "Diversion in place.",
            "affectedStops": [
                {"commonName": "Chingford Station"},
                {"commonName": "Chingford Station"},
                {"commonName": "Larkshall Road"},
            ],
        }]
        findings = stop_disruption_findings(disruptions_json)
        self.assertEqual(findings[0]["place"], "Chingford Station, Larkshall Road")

    def test_disruption_with_no_named_stop_falls_back_to_the_area(self):
        findings = stop_disruption_findings([{"description": "A stop is suspended nearby."}])
        self.assertEqual(findings[0]["place"], "Epping Forest area")


def bus_disruption(text, stop_name="Chigwell Station", **extra):
    return {"description": text, "closureText": "Closed", "affectedStops": [{"commonName": stop_name}], **extra}


class DuplicateCollapseTests(unittest.TestCase):
    def test_repeated_identical_line_statuses_collapse_to_one(self):
        line = disrupted_line("central", "Central", 5, "Part Closure", description="Planned works.")
        line["lineStatuses"] = line["lineStatuses"] * 4
        found = line_status_findings([line], TEST_LINES)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["title"], "Central line: Part Closure")

    def test_three_identical_bus_stop_disruptions_collapse_to_one(self):
        text = "Bus stop closed until 19:00 Tuesday 24 November due to sewer works at High Road, Chigwell"
        found = stop_disruption_findings([{"description": text, "closureText": "Closed"} for _ in range(3)])
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["body"], text)

    def test_whitespace_only_differences_collapse(self):
        found = stop_disruption_findings([bus_disruption("Stop  closed."), bus_disruption("Stop closed. ")])
        self.assertEqual(len(found), 1)

    def test_same_title_different_bodies_are_both_kept_in_order(self):
        found = stop_disruption_findings([
            {"description": "Closed for sewer works.", "closureText": "Closed"},
            {"description": "Closed for resurfacing.", "closureText": "Closed"},
            {"description": "Closed for sewer works.", "closureText": "Closed"},
        ])
        self.assertEqual([f["title"] for f in found], ["Bus stop disruption: Epping Forest area"] * 2)
        self.assertEqual([f["body"] for f in found], ["Closed for sewer works.", "Closed for resurfacing."])

    def test_collapsed_copies_keep_every_map_point(self):
        a = bus_disruption("Closed.", affectedStops=[{"commonName": "X", "lat": 51.6, "lon": 0.1}])
        b = bus_disruption("Closed.", affectedStops=[{"commonName": "X", "lat": 51.7, "lon": 0.2}])
        found = stop_disruption_findings([a, b])
        self.assertEqual(len(found), 1)
        self.assertEqual(len(found[0]["points"]), 2)

    def test_healthy_and_empty_cases_stay_empty(self):
        self.assertEqual(stop_disruption_findings([]), [])
        self.assertEqual(stop_disruption_findings(None), [])
        self.assertEqual(line_status_findings([good_service_line("central", "Central")], TEST_LINES), [])

    def test_collect_collapses_across_sections_and_still_reports_failure(self):
        line = disrupted_line("central", "Central", 5, "Part Closure", description="Planned works.")
        twin = tfl_transit_status.line_status_findings([line], TEST_LINES)[0]
        with mock.patch.object(tfl_transit_status, "fetch_line_statuses", return_value=[]), \
             mock.patch.object(tfl_transit_status, "line_status_findings", return_value=[twin, dict(twin)]), \
             mock.patch.object(tfl_transit_status, "fetch_bus_stop_ids", side_effect=urllib.error.URLError("x")):
            findings, failures = tfl_transit_status.collect_with_failures()
        self.assertEqual(len(findings), 1)
        self.assertEqual(len(failures), 1)
        self.assertIn("bus stop lookup", failures[0])


class FindingCoordinatesTests(unittest.TestCase):
    STOPS = [
        {"commonName": "Epping", "lat": 51.6937, "lon": 0.1139},
        {"commonName": "Theydon Bois", "lat": 51.6717, "lon": 0.1033},
    ]

    def test_stop_disruption_pins_at_its_affected_stops(self):
        finding = stop_disruption_findings([{"description": "Closed.", "affectedStops": self.STOPS}])[0]
        self.assertEqual(finding["line"], "bus")
        self.assertEqual(finding["points"], [{"lon": 0.1139, "lat": 51.6937}, {"lon": 0.1033, "lat": 51.6717}])

    def test_duplicate_and_unusable_coordinates_are_dropped(self):
        stops = self.STOPS + [
            {"commonName": "Epping again", "lat": 51.6937, "lon": 0.1139},
            {"commonName": "No coords"},
            {"commonName": "Text", "lat": "51.6", "lon": "0.1"},
            {"commonName": "NaN", "lat": float("nan"), "lon": 0.1},
            {"commonName": "Inf", "lat": 51.6, "lon": float("inf")},
            {"commonName": "Bool", "lat": True, "lon": False},
        ]
        finding = stop_disruption_findings([{"description": "x", "affectedStops": stops}])[0]
        self.assertEqual(len(finding["points"]), 2)

    def test_no_coordinates_means_no_points(self):
        finding = stop_disruption_findings([{"description": "x", "affectedStops": [{"commonName": "A"}]}])[0]
        self.assertNotIn("points", finding)

    def test_line_disruption_pins_at_its_affected_stops_and_names_its_line(self):
        payload = [disrupted_line("central", "Central", 5, "Part Closure",
                                  description="Signal failure.", affectedStops=self.STOPS)]
        finding = line_status_findings(payload, TEST_LINES)[0]
        self.assertEqual(finding["line"], "central")
        self.assertEqual(len(finding["points"]), 2)

    def test_line_disruption_without_stop_coordinates_has_no_points(self):
        payload = [disrupted_line("weaver", "Weaver", 5, "Part Closure", description="x")]
        finding = line_status_findings(payload, TEST_LINES)[0]
        self.assertEqual(finding["line"], "weaver")
        self.assertNotIn("points", finding)

    def test_a_numeric_affected_stops_value_gives_a_finding_with_no_points(self):
        stop = stop_disruption_findings([{"description": "x", "affectedStops": 7}])[0]
        self.assertNotIn("points", stop)
        payload = [disrupted_line("weaver", "Weaver", 5, "Part Closure", description="x", affectedStops=7)]
        line = line_status_findings(payload, TEST_LINES)[0]
        self.assertEqual(line["line"], "weaver")
        self.assertNotIn("points", line)


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def read(self):
        return json.dumps(self.payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def http_403(url):
    return urllib.error.HTTPError(url, 403, "Forbidden", {}, None)


DISRUPTED_CENTRAL = [{
    "id": "central", "name": "Central",
    "lineStatuses": [{"statusSeverity": 5, "statusSeverityDescription": "Part Closure", "reason": "Planned engineering works.", "validityPeriods": soon()}],
}]
STOP_LOOKUP = {"stopPoints": [{"id": "490000001"}]}
STOP_DISRUPTION = [{"description": "Stop closed.", "affectedStops": [{"commonName": "Loughton Station"}]}]


def fake_network(line=None, lookup=STOP_LOOKUP, disruption=STOP_DISRUPTION, seen=None):
    """Stands in for urlopen. A section given an Exception instance fails."""
    def urlopen(request, timeout=None):
        url = request.full_url
        if seen is not None:
            seen.append(request)
        if "/Line/" in url:
            payload = line
        elif "/Disruption" in url:
            payload = disruption
        else:
            payload = lookup
        if isinstance(payload, Exception):
            raise payload
        return FakeResponse(payload)
    return urlopen


def run_main(urlopen, env=None):
    out, err = io.StringIO(), io.StringIO()
    with mock.patch.dict(os.environ, env or {}, clear=False), \
            mock.patch("urllib.request.urlopen", urlopen), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        tfl_transit_status.main()
    return json.loads(out.getvalue()), err.getvalue()


class CentralLineStretchTests(unittest.TestCase):
    """Only Central closures reaching the forest end into Tottenham Court Road are reported."""

    def reported(self, text, severity=4, line_id="central"):
        lines_json = [disrupted_line(line_id, line_id, severity, "Planned Closure", description=text)]
        return len(line_status_findings(lines_json, TEST_LINES)) == 1

    def test_closures_wholly_west_of_tottenham_court_road_are_left_out(self):
        bus = (" Replacement bus service CL1 operates between Marble Arch and Ealing Broadway via "
               "Lancaster Gate, Queensway, Notting Hill Gate, Holland Park, Shepherds Bush and White City.")
        for text in (
            "CENTRAL LINE: Boxing Day, 26 December, no service between White City and Ealing Broadway / "
            "Northolt. Replacement bus services operate.",
            "LONDON UNDERGROUND: Sunday 3 January, between 0215 and 0445, no service between Marble Arch "
            "and Ealing Broadway." + bus,
            "Sunday 31 January, from 0445, no service between White City and Ealing Broadway / West Ruislip. "
            "Replacement bus services operate.",
            "Saturday 30 January, all day, and until 0215 Sunday 31 January, no service between Northolt and "
            "West Ruislip. Replacement bus service CL2 operates between Northolt and Hillingdon (for "
            "Metropolitan line) via South Ruislip, Ruislip Gardens, West Ruislip and Ickenham (Long Lane, "
            "for Metropolitan line).",
            "Bank Holiday Monday 31 May, no service between Northolt and West Ruislip.",
            "No service between Tottenham Court Road and Shepherd\u2019s Bush due to engineering works.",
            "No service between Shepherd's Bush and Oxford Circus.",
            "No service between Bond Street and Notting Hill Gate. No service between North Acton and "
            "West Ruislip. Replacement buses operate between White City and Liverpool Street.",
        ):
            with self.subTest(text=text):
                self.assertFalse(self.reported(text))

    def test_closures_that_can_affect_the_forest_end_are_kept(self):
        for text in (
            "CENTRAL LINE: Christmas Day, 25 December, no service on any line. Services resume on Boxing Day.",
            "No service between Liverpool Street and White City. Replacement buses operate.",
            "No service between Leytonstone and Epping. Replacement buses operate.",
            "No service between Leytonstone and Newbury Park / Woodford via Hainault.",
            "No service between Woodford and Hainault. Replacement buses operate.",
            "No service between Holborn and Marble Arch.",
            "No service between Bank and Marble Arch.",
            "No service between White City and Ealing Broadway, and between Stratford and Epping.",
            "No service between White City and Ealing Broadway and between Stratford and Epping.",
            "No service between White City and Ealing Broadway. No service between Debden and Epping.",
            "No service between White City and Ealing Broadway. Also no trains between Debden and Epping.",
            "No service between White City and Ealing Broadway. Leytonstone to Epping is also closed.",
            "No service between White City and Ealing Broadway / Epping.",
            "No service between White City and Somewhere New.",
            "No service from White City to Ealing Broadway.",
            "Replacement buses operate, with no service between White City and Ealing Broadway and Epping.",
            "No service between White City and West Ruislip. A reduced service operates on the rest of the line.",
            "No service between White City and West Ruislip. The rest of the line is closed from 2200.",
            "No service between White City and West Ruislip. No trains east of Tottenham Court Road.",
            "No service between White City and West Ruislip. St. Paul's station is closed.",
            "Replacement buses operate as trains will not run on the whole line.",
            "No service between White City and West Ruislip. Replacement buses operate as trains will not "
            "run on the whole line.",
            "No service between White City and West Ruislip. Replacement buses operate from 2200 as the line "
            "stops at Leytonstone.",
            "Part closure for engineering works.",
        ):
            with self.subTest(text=text):
                self.assertTrue(self.reported(text))

    def test_west_london_strikes_are_kept(self):
        self.assertTrue(self.reported("No service between White City and Ealing Broadway due to strike action.", 3))

    def test_the_weaver_line_is_not_filtered(self):
        self.assertTrue(self.reported("No service between White City and Ealing Broadway.", line_id="weaver"))


class FailSoftTests(unittest.TestCase):
    def test_line_status_403_still_returns_bus_stop_findings_and_reports_failure(self):
        findings, stderr = run_main(fake_network(line=http_403("https://api.tfl.gov.uk/Line/x")))
        self.assertEqual([f["place"] for f in findings], ["Loughton Station"])
        self.assertIn("TfL check failed: line status (HTTP 403)", stderr)

    def test_bus_stop_failure_still_returns_line_findings_and_reports_failure(self):
        findings, stderr = run_main(fake_network(
            line=DISRUPTED_CENTRAL, lookup=urllib.error.URLError("connection refused")))
        self.assertEqual([f["place"] for f in findings], ["Central line"])
        self.assertIn("TfL check failed: bus stop lookup", stderr)

    def test_all_sections_failing_prints_empty_list_and_names_each_failure(self):
        err = http_403("u")
        findings, stderr = run_main(fake_network(line=err, lookup=err))
        self.assertEqual(findings, [])
        self.assertIn("line status (HTTP 403)", stderr)
        self.assertIn("bus stop lookup (HTTP 403)", stderr)

    def test_healthy_run_reports_no_failure(self):
        findings, stderr = run_main(fake_network(line=DISRUPTED_CENTRAL))
        self.assertEqual(len(findings), 2)
        self.assertEqual(stderr, "")


class RequestHeaderTests(unittest.TestCase):
    def requests_for(self, key):
        seen = []
        env = {"TFL_APP_KEY": key} if key is not None else {}
        with mock.patch.dict(os.environ, env, clear=False):
            if key is None:
                os.environ.pop("TFL_APP_KEY", None)
            run_main(fake_network(line=[], seen=seen))
        return seen

    def test_requests_carry_a_descriptive_user_agent(self):
        requests = self.requests_for(None)
        self.assertTrue(requests)
        for request in requests:
            self.assertIn("epping-forest-finds", request.get_header("User-agent"))
            self.assertEqual(request.get_header("Accept"), "application/json")

    def test_app_key_sent_only_when_non_blank(self):
        for blank in (None, "", "   "):
            for request in self.requests_for(blank):
                self.assertNotIn("app_key", request.full_url)
        for request in self.requests_for(" abc123 "):
            self.assertIn("app_key=abc123", request.full_url)


class FailureDescriptionTests(unittest.TestCase):
    def test_stop_disruptions_only_failure_keeps_line_findings(self):
        findings, stderr = run_main(fake_network(
            line=DISRUPTED_CENTRAL, disruption=http_403("u")))
        self.assertEqual([f["place"] for f in findings], ["Central line"])
        self.assertIn("TfL check failed: stop disruptions (HTTP 403)", stderr)

    def test_timeout_is_described_as_timed_out(self):
        _, stderr = run_main(fake_network(line=socket.timeout("slow")))
        self.assertIn("TfL check failed: line status (timed out)", stderr)

    def test_invalid_json_is_described_plainly(self):
        def urlopen(request, timeout=None):
            response = FakeResponse(None)
            response.read = lambda: b"<html>not json</html>"
            return response
        findings, stderr = run_main(urlopen)
        self.assertEqual(findings, [])
        self.assertIn("line status (unexpected response)", stderr)
        self.assertNotIn("<html>", stderr)

    def test_no_disruption_request_after_bus_stop_lookup_failure(self):
        seen = []
        run_main(fake_network(line=[], lookup=http_403("u"), seen=seen))
        self.assertTrue(seen)
        self.assertFalse([r for r in seen if "/Disruption" in r.full_url])

    def test_error_output_never_leaks_key_or_url(self):
        secret = "s3cr3t-key-123"
        url = "https://api.tfl.gov.uk/Line/central,weaver/Status?app_key=" + secret
        for line, lookup in (
            (http_403(url), urllib.error.URLError(f"cannot reach {url}")),
            (urllib.error.URLError(f"cannot reach {url}"), http.client.IncompleteRead(secret.encode())),
        ):
            _, stderr = run_main(fake_network(line=line, lookup=lookup), env={"TFL_APP_KEY": secret})
            self.assertIn("TfL check failed", stderr)
            self.assertNotIn(secret, stderr)
            self.assertNotIn("http", stderr.lower().replace("(http 403)", ""))
            self.assertNotIn("api.tfl.gov.uk", stderr)

    def test_wrong_shape_200_responses_exit_cleanly_with_failure_lines(self):
        error_body = {"$type": "Tfl.Api.Presentation.Entities.ApiError", "message": "nope"}
        findings, stderr = run_main(fake_network(line=error_body, lookup=[1, 2], disruption=error_body))
        self.assertEqual(findings, [])
        self.assertIn("line status (unexpected response)", stderr)
        self.assertIn("bus stop lookup (unexpected response)", stderr)
        # a dict where a list of disruptions is expected
        findings, stderr = run_main(fake_network(line=[], disruption=error_body))
        self.assertEqual(findings, [])
        self.assertIn("stop disruptions (unexpected response)", stderr)

    def test_incomplete_read_is_caught(self):
        _, stderr = run_main(fake_network(line=http.client.IncompleteRead(b"x")))
        self.assertIn("TfL check failed: line status (unexpected response)", stderr)


class PartialResultTests(unittest.TestCase):
    def test_one_failing_town_keeps_other_towns_stops_and_names_the_town(self):
        first_town = tfl_transit_status.TOWNS[0]
        seen = []

        def urlopen(request, timeout=None):
            url = request.full_url
            seen.append(url)
            if "/Line/" in url:
                return FakeResponse([])
            if "/Disruption" in url:
                return FakeResponse(STOP_DISRUPTION)
            if f"lat={first_town['lat']}&" in url:
                raise http_403(url)
            return FakeResponse(STOP_LOOKUP)

        findings, stderr = run_main(urlopen)
        self.assertEqual([f["place"] for f in findings], ["Loughton Station"])
        self.assertIn(f"bus stop lookup for {first_town['name']} (HTTP 403)", stderr)
        self.assertEqual(stderr.count("TfL check failed"), 1)
        self.assertTrue([u for u in seen if "/Disruption" in u])

    def test_one_failing_disruption_batch_keeps_other_batches(self):
        many = {"stopPoints": [{"id": f"49{n:07d}"} for n in range(25)]}
        calls = []

        def urlopen(request, timeout=None):
            url = request.full_url
            if "/Line/" in url:
                return FakeResponse([])
            if "/Disruption" in url:
                calls.append(url)
                if len(calls) == 1:
                    raise http_403(url)
                return FakeResponse(STOP_DISRUPTION)
            return FakeResponse(many)

        findings, stderr = run_main(urlopen)
        self.assertGreaterEqual(len(calls), 2)
        self.assertEqual(len(findings), len(calls) - 1)
        self.assertIn("stop disruptions batch 1 of", stderr)
        self.assertIn("(HTTP 403)", stderr)


if __name__ == "__main__":
    unittest.main()
