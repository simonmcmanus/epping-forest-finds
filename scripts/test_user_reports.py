#!/usr/bin/env python3
"""Unit tests for scripts/user_reports.py. Run: python3 scripts/test_user_reports.py"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts import business_watch as bw  # noqa: E402
from scripts import user_reports as ur  # noqa: E402


def issue(number=77, title="Missing map data: Tree 04406 is missing", body=None,
          labels=("missing-data", "user-report", "ledger-approved"), created="2026-09-18T07:52:06Z",
          closed=None):
    # The shape netlify/functions/report-missing-data.js actually writes.
    if body is None:
        body = (
            "## Report\n"
            "Tree 04406 is missing\n"
            "\n"
            "## Metadata\n"
            "- Type: missing-data\n"
            "- App version: forest-finds-v274\n"
            "- Page URL: https://www.eppingforestfinds.uk/app\n"
            "- User agent: Mozilla/5.0\n"
            "- Reported location: 51.6486863, 0.056709\n"
            "- Google Maps: https://maps.google.com/?q=51.6486863,0.056709\n"
        )
    result = {
        "number": number,
        "title": title,
        "body": body,
        "labels": [{"name": n} for n in labels],
        "created_at": created,
        "html_url": f"https://github.com/simonmcmanus/epping-forest-finds/issues/{number}",
    }
    if closed is not None:
        result["closed_at"] = closed
    return result


class SelectionTests(unittest.TestCase):
    def test_a_map_data_report_is_picked_up(self):
        self.assertTrue(ur.is_map_data_report(issue()))

    def test_a_feature_request_is_not_map_data(self):
        # Somebody asking the app to do something is not somebody telling us
        # the map is wrong.
        self.assertFalse(ur.is_map_data_report(issue(labels=("feature-request", "user-report"))))

    def test_an_issue_without_the_report_label_is_ignored(self):
        self.assertFalse(ur.is_map_data_report(issue(labels=("bug",))))

    def test_a_pull_request_is_not_a_report(self):
        pr = issue()
        pr["pull_request"] = {"url": "..."}
        self.assertFalse(ur.is_map_data_report(pr))

    def test_labels_given_as_plain_strings_still_work(self):
        self.assertTrue(ur.is_map_data_report(issue(labels=("missing-data", "user-report", "ledger-approved"))))

    def test_a_report_needs_both_the_report_label_and_the_approval_label(self):
        self.assertFalse(ur.is_map_data_report(issue(labels=("missing-data", "user-report"))))
        self.assertFalse(ur.is_map_data_report(issue(labels=("ledger-approved",))))


class ParseTests(unittest.TestCase):
    def test_the_position_the_reporter_was_standing_on_is_read(self):
        # This is what makes a report better evidence than any other source:
        # somebody was there, and the app recorded where.
        parsed = ur.parse_report(issue())
        self.assertAlmostEqual(parsed["lat"], 51.6486863)
        self.assertAlmostEqual(parsed["lon"], 0.056709)

    def test_the_title_keeps_the_report_not_the_prefix(self):
        self.assertEqual(ur.parse_report(issue())["name"], "Tree 04406 is missing")

    def test_general_feedback_is_still_read_and_named_without_its_prefix(self):
        feedback = issue(title="Feedback: The Bell has closed", labels=("feedback", "user-report", "ledger-approved"))
        self.assertTrue(ur.is_map_data_report(feedback))
        self.assertEqual(ur.parse_report(feedback)["name"], "The Bell has closed")

    def test_the_reporters_own_words_are_kept_and_the_plumbing_is_not(self):
        parsed = ur.parse_report(issue())
        self.assertEqual(parsed["note"], "Tree 04406 is missing")
        self.assertNotIn("User agent", parsed["note"])
        self.assertNotIn("App version", parsed["note"])

    def test_a_report_sent_without_location_still_parses(self):
        body = "## Report\nThe Bell has closed\n\n## Metadata\n- Type: missing-data\n"
        parsed = ur.parse_report(issue(body=body))
        self.assertNotIn("lat", parsed)
        self.assertEqual(parsed["note"], "The Bell has closed")

    def test_the_issue_number_and_link_are_carried_so_it_can_be_closed(self):
        parsed = ur.parse_report(issue(number=77))
        self.assertEqual(parsed["issue"], 77)
        self.assertIn("/issues/77", parsed["url"])
        self.assertEqual(parsed["reportedOn"], "2026-09-18")

    def test_a_multi_line_report_keeps_all_of_it(self):
        body = "## Report\nWildwood has closed.\nLoaded has closed too.\n\n## Metadata\n- Type: missing-data\n"
        self.assertEqual(ur.parse_report(issue(body=body))["note"], "Wildwood has closed.\nLoaded has closed too.")


class AuthenticationTests(unittest.TestCase):
    """A zero must never be able to mean "could not look". That is the one
    failure that passes for a quiet week, because no reports and no permission
    produce the same empty list everywhere downstream."""

    def setUp(self):
        self.saved = {k: os.environ.get(k) for k in ("GITHUB_TOKEN", "GH_TOKEN")}
        for key in self.saved:
            os.environ.pop(key, None)

    def tearDown(self):
        for key, value in self.saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def test_a_run_without_a_token_says_so(self):
        self.assertFalse(ur.is_authenticated())

    def test_either_token_name_counts(self):
        for key in ("GITHUB_TOKEN", "GH_TOKEN"):
            os.environ[key] = "x"
            self.assertTrue(ur.is_authenticated())
            del os.environ[key]

    def test_a_token_is_sent_as_a_bearer_when_there_is_one(self):
        os.environ["GH_TOKEN"] = "secret"
        self.assertEqual(ur._auth_headers()["Authorization"], "Bearer secret")

    def test_no_authorization_header_is_sent_without_a_token(self):
        # The repository is public, so this still works -- it just reads
        # against the shared unauthenticated rate limit.
        self.assertNotIn("Authorization", ur._auth_headers())


class MergeTests(unittest.TestCase):
    def test_a_new_report_is_added_to_the_watchlist(self):
        ledger = bw.empty_ledger()
        added = ur.merge_into_ledger(ledger, [ur.parse_report(issue(number=77))])
        self.assertEqual(len(added), 1)
        self.assertEqual(bw.reported_missing(ledger)[0]["issue"], 77)

    def test_the_same_report_is_not_listed_twice(self):
        ledger = bw.empty_ledger()
        report = ur.parse_report(issue(number=77))
        ur.merge_into_ledger(ledger, [report])
        ur.merge_into_ledger(ledger, [report])
        self.assertEqual(len(bw.reported_missing(ledger)), 1)

    def test_entries_written_by_hand_are_left_alone(self):
        # The hand-written ones have no issue number behind them, and losing
        # them would drop what somebody took the trouble to record.
        ledger = bw.empty_ledger()
        ledger["reportedMissing"] = [{"name": "Lopping Hall", "settlement": "Loughton"}]
        ur.merge_into_ledger(ledger, [ur.parse_report(issue(number=77))])
        names = [e.get("name") for e in bw.reported_missing(ledger)]
        self.assertIn("Lopping Hall", names)
        self.assertIn("Tree 04406 is missing", names)

    def test_a_report_is_never_dropped_by_a_run_that_does_not_see_it(self):
        # It leaves the list when somebody has dealt with it, not because a
        # query came back short.
        ledger = bw.empty_ledger()
        ur.merge_into_ledger(ledger, [ur.parse_report(issue(number=77))])
        ur.merge_into_ledger(ledger, [])
        self.assertEqual(len(bw.reported_missing(ledger)), 1)

    def test_reports_survive_a_watchlist_run(self):
        ledger = bw.empty_ledger()
        ur.merge_into_ledger(ledger, [ur.parse_report(issue(number=77))])
        bw.record_run(ledger, [], "2026-09-21", sources={"osm"})
        self.assertEqual(len(bw.reported_missing(ledger)), 1)


class RunTests(unittest.TestCase):
    """One whole run, with GitHub's answers faked."""

    def run_script(self, open_issues=None, closed_issues=(), ledger_entries=(), extra=(), error=None):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "watch.json"
            ledger = bw.empty_ledger()
            ledger["reportedMissing"] = list(ledger_entries)
            bw.save_ledger(ledger, str(path))
            out = io.StringIO()
            argv = ["user_reports.py", "--ledger", str(path), *extra]
            open_fetch = mock.Mock(return_value=list(open_issues or []), side_effect=error)
            with mock.patch.object(sys, "argv", argv), \
                    mock.patch.object(ur, "fetch_open_reports", open_fetch), \
                    mock.patch.object(ur, "fetch_closed_reports", return_value=list(closed_issues)), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                if error:
                    with self.assertRaises(SystemExit):
                        ur.main()
                else:
                    ur.main()
            result = json.loads(out.getvalue()) if out.getvalue() else None
            return result, bw.reported_missing(bw.load_ledger(str(path)))

    def entry(self, number):
        return ur.parse_report(issue(number=number))

    def test_only_approved_reports_are_output_open_and_closed(self):
        unapproved = ("missing-data", "user-report")
        closed = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        result, entries = self.run_script(
            open_issues=[issue(number=1), issue(number=2, labels=unapproved)],
            closed_issues=[issue(number=3, closed=closed), issue(number=4, closed=closed, labels=unapproved)],
            extra=["--closed-since-days", "7"],
        )
        self.assertEqual([r["issue"] for r in result["open_reports"]], [1])
        self.assertEqual([r["issue"] for r in result["closed_reports"]], [3])
        self.assertEqual([e["issue"] for e in entries], [1])

    def test_listed_app_reports_without_current_approval_are_dropped(self):
        by_hand = {"name": "Lopping Hall", "settlement": "Loughton"}
        _, entries = self.run_script(
            open_issues=[issue(number=1), issue(number=2, labels=("user-report",))],
            ledger_entries=[by_hand, self.entry(1), self.entry(2), self.entry(3)],
        )
        self.assertEqual([e.get("issue") for e in entries], [None, 1])

    def test_nothing_is_dropped_when_the_open_reports_cannot_be_read(self):
        _, entries = self.run_script(ledger_entries=[self.entry(3)], error=urllib.error.URLError("down"))
        self.assertEqual([e["issue"] for e in entries], [3])

    def test_no_record_leaves_the_list_as_it_was(self):
        _, entries = self.run_script(open_issues=[], ledger_entries=[self.entry(3)], extra=["--no-record"])
        self.assertEqual([e["issue"] for e in entries], [3])


class PaginationTests(unittest.TestCase):
    def test_every_page_of_open_reports_is_read(self):
        pages = [[issue(number=n) for n in range(100)], [issue(number=100)]]

        def answer(request, timeout):
            page = int(request.full_url.rsplit("&page=", 1)[1])
            return contextlib.closing(io.BytesIO(json.dumps(pages[page - 1]).encode()))

        with mock.patch.object(ur.urllib.request, "urlopen", answer):
            self.assertEqual(len(ur.fetch_open_reports("o/r")), 101)


class ClosedReportTests(unittest.TestCase):
    """The weekly ledger reviews reports closed this week for a pattern that
    no single report shows -- but only ever for things that actually closed
    recently, and only as information, never folded back into the watchlist."""

    def test_an_issue_closed_today_is_within_seven_days(self):
        now = datetime(2026, 9, 25, tzinfo=timezone.utc)
        closed_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.assertTrue(ur.closed_within(issue(closed=closed_at), since_days=7, now=now))

    def test_an_issue_closed_eight_days_ago_is_not_within_seven_days(self):
        now = datetime(2026, 9, 25, tzinfo=timezone.utc)
        closed_at = (now - timedelta(days=8)).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.assertFalse(ur.closed_within(issue(closed=closed_at), since_days=7, now=now))

    def test_an_issue_still_open_is_never_within_the_window(self):
        self.assertFalse(ur.closed_within(issue(closed=None), since_days=30))

    def test_a_parsed_closed_report_carries_when_it_closed(self):
        parsed = ur.parse_report(issue(closed="2026-09-24T10:00:00Z"))
        self.assertEqual(parsed["closedAt"], "2026-09-24")

    def test_a_parsed_closed_report_says_whether_it_was_auto_fixed(self):
        by_hand = ur.parse_report(issue(closed="2026-09-24T10:00:00Z", labels=("user-report",)))
        self.assertFalse(by_hand["wasAutoFixed"])
        auto_fixed = ur.parse_report(issue(closed="2026-09-24T10:00:00Z", labels=("user-report", "claude")))
        self.assertTrue(auto_fixed["wasAutoFixed"])

    def test_an_open_reports_parse_carries_no_closed_fields(self):
        parsed = ur.parse_report(issue())
        self.assertNotIn("closedAt", parsed)
        self.assertNotIn("wasAutoFixed", parsed)


if __name__ == "__main__":
    unittest.main()
