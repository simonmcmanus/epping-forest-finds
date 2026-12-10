#!/usr/bin/env python3
"""Unit tests for scripts/report/structured_findings.py. Run: python3 scripts/test_structured_findings.py"""
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.report.structured_findings import (  # noqa: E402
    event_findings,
    notice_findings,
    road_closure_findings,
)


def entry(**overrides):
    base = {
        "title": "Example works",
        "place": "Loughton",
        "body": "Something is happening.",
        "startDate": "2026-01-01",
        "endDate": "2026-12-31",
    }
    base.update(overrides)
    return base


class RoadClosureFindingsTests(unittest.TestCase):
    def test_active_entry_is_included(self):
        findings = road_closure_findings([entry()], date(2026, 6, 1))
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["category"], "road")
        self.assertEqual(findings[0]["status_label"], "Ongoing")

    def test_entry_before_start_date_is_excluded(self):
        findings = road_closure_findings(
            [entry(startDate="2026-11-01")], date(2026, 6, 1)
        )
        self.assertEqual(findings, [])

    def test_entry_after_end_date_is_excluded(self):
        findings = road_closure_findings(
            [entry(endDate="2026-01-31")], date(2026, 6, 1)
        )
        self.assertEqual(findings, [])

    def test_open_ended_entry_with_no_end_date_stays_active(self):
        findings = road_closure_findings(
            [entry(endDate=None)], date(2030, 1, 1)
        )
        self.assertEqual(len(findings), 1)

    def test_partial_dates_round_to_their_start(self):
        # "2026-10" means October 2026, so 1 October counts as active.
        findings = road_closure_findings(
            [entry(startDate="2026-10", endDate="2026-10")], date(2026, 10, 1)
        )
        self.assertEqual(len(findings), 1)

    def test_needs_reverification_appends_a_plain_english_caveat(self):
        findings = road_closure_findings(
            [entry(needsReverification=True)], date(2026, 6, 1)
        )
        self.assertIn("worth checking", findings[0]["body"])

    def test_lon_lat_and_sources_are_carried_through(self):
        findings = road_closure_findings(
            [entry(lon=0.05, lat=51.65, sources=[{"label": "Council", "url": "https://example.com"}])],
            date(2026, 6, 1),
        )
        self.assertEqual(findings[0]["lon"], 0.05)
        self.assertEqual(findings[0]["sources"][0]["label"], "Council")


class NoticeFindingsTests(unittest.TestCase):
    def test_active_notice_is_categorised_as_road_access(self):
        findings = notice_findings([entry(category="facility")], date(2026, 6, 1))
        self.assertEqual(findings[0]["category"], "road")


class EventFindingsTests(unittest.TestCase):
    def _event(self, **overrides):
        base = {"title": "Forest fun run", "place": "High Beach", "body": "A run.", "date": "2026-10-10"}
        base.update(overrides)
        return base

    def test_event_happening_today_is_labelled_this_week(self):
        # No day-specific "Today" label: the report is a static page read on
        # whatever day a reader opens it, not re-rendered to stay current.
        findings = event_findings([self._event()], date(2026, 10, 10))
        self.assertEqual(findings[0]["status_label"], "This week")

    def test_event_within_horizon_is_labelled_coming_up(self):
        findings = event_findings([self._event(date="2026-10-20")], date(2026, 10, 10))
        self.assertEqual(findings[0]["status_label"], "Coming up")
        self.assertEqual(findings[0]["when"], "month")

    def test_event_within_the_week_is_labelled_this_week(self):
        findings = event_findings([self._event(date="2026-10-15")], date(2026, 10, 10))
        self.assertEqual(findings[0]["status_label"], "This week")
        self.assertEqual(findings[0]["when"], "week")

    def test_event_happening_today_is_grouped_with_this_week(self):
        findings = event_findings([self._event()], date(2026, 10, 10))
        self.assertEqual(findings[0]["when"], "week")

    def test_recurring_event_is_grouped_with_coming_up(self):
        findings = event_findings([self._event(date=None)], date(2026, 10, 10))
        self.assertEqual(findings[0]["when"], "month")

    def test_event_beyond_horizon_is_excluded(self):
        findings = event_findings([self._event(date="2026-12-25")], date(2026, 10, 10))
        self.assertEqual(findings, [])

    def test_event_a_month_out_is_within_horizon(self):
        # Planning-ahead window: four weeks out still shows, not just three.
        findings = event_findings([self._event(date="2026-11-07")], date(2026, 10, 10))
        self.assertEqual(findings[0]["status_label"], "Coming up")
        self.assertEqual(findings[0]["when"], "month")

    def test_christmas_market_over_a_month_away_is_included(self):
        findings = event_findings([
            self._event(title="North Chingford Christmas Market", date="2026-12-19")
        ], date(2026, 11, 15))
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["when"], "month")
        self.assertEqual(findings[0]["status_label"], "Coming up")

    def test_sixty_day_boundary_is_inclusive(self):
        findings = event_findings([
            self._event(title="At boundary", date="2027-01-14"),
            self._event(title="Too far away", date="2027-01-15"),
        ], date(2026, 11, 15))
        self.assertEqual([f["title"] for f in findings], ["At boundary"])

    def test_explicit_shorter_horizon_is_respected(self):
        findings = event_findings([
            self._event(date="2026-12-19")
        ], date(2026, 11, 15), horizon_days=30)
        self.assertEqual(findings, [])

    def test_past_event_is_excluded(self):
        findings = event_findings([self._event(date="2026-01-01")], date(2026, 10, 10))
        self.assertEqual(findings, [])

    def test_event_with_no_date_is_labelled_recurring(self):
        findings = event_findings([self._event(date=None)], date(2026, 10, 10))
        self.assertEqual(findings[0]["status_label"], "Recurring")

    def test_in_progress_multi_day_event_is_labelled_this_week(self):
        findings = event_findings(
            [self._event(date="2026-10-08", endDate="2026-10-12")], date(2026, 10, 10)
        )
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["status_label"], "This week")

    def test_multi_day_event_is_still_listed_on_its_last_day(self):
        findings = event_findings(
            [self._event(date="2026-10-08", endDate="2026-10-10")], date(2026, 10, 10)
        )
        self.assertEqual(findings[0]["status_label"], "This week")

    def test_ended_multi_day_event_is_excluded(self):
        findings = event_findings(
            [self._event(date="2026-10-05", endDate="2026-10-09")], date(2026, 10, 10)
        )
        self.assertEqual(findings, [])

    def test_end_date_earlier_than_start_does_not_extend_past_event(self):
        findings = event_findings(
            [self._event(date="2026-10-05", endDate="2026-10-01")], date(2026, 10, 10)
        )
        self.assertEqual(findings, [])

    def test_malformed_end_date_is_ignored(self):
        for bad in ["soon", "2026-10-12T10:00", "2026-13-01"]:
            with self.subTest(endDate=bad):
                future = event_findings(
                    [self._event(date="2026-10-12", endDate=bad)], date(2026, 10, 10)
                )
                self.assertEqual(len(future), 1)
                past = event_findings(
                    [self._event(date="2026-10-08", endDate=bad)], date(2026, 10, 10)
                )
                self.assertEqual(past, [])


if __name__ == "__main__":
    unittest.main()
