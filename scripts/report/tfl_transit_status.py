#!/usr/bin/env python3
"""
Check of Transport for London's own published *forward* status for the two rail
lines serving the forest's coverage settlements -- the Central line (Epping,
Theydon Bois, Debden, Loughton) and the Weaver line, London Overground's name
for the Chingford branch -- plus bus stop disruptions around those same
settlements. For the rail lines it reports planned engineering works and
strikes in the next LOOKAHEAD_DAYS days, each with its dates, rather than
whatever the live status board says this minute: the report is published as a
static page and read days later, so a "Minor Delays" reading would already be
wrong. A planned Central line closure that only affects
stations from Tottenham Court Road westwards is left out. Turns the result into report-data.json "findings", the same shape
scripts/report/structured_findings.py produces.

Unlike data/road-closures.json, data/forest-notices.json and
data/forest-events.json, this needs no hand-researched file: Transport for
London's own feed *is* the authoritative record of planned works and
strikes, so this queries it fresh every run instead of keeping a watchlist.
Most weeks the rail lines have no dated planned works or strikes in the next
LOOKAHEAD_DAYS days and no stop has a live disruption, which is correct and
reported as no findings -- the report's
existing empty-section wording covers that, the same as an empty week for
road closures or events. See spec/spec-weekly-report.md.

Network: Transport for London's own public transport data feed
(api.tfl.gov.uk). A key is optional but recommended: the weekly ledger runs
from shared GitHub runner IPs and TfL answered some of those unauthenticated
calls with HTTP 403. An optional TFL_APP_KEY environment variable is sent as
app_key; it changes nothing about the data returned -- see .env.example.

Each section (line status, bus stop lookup, stop disruptions) fails soft: if
one cannot be fetched a "TfL check failed: <section> (<reason>)" line goes to
stderr, the other sections' findings are still printed, and the exit code
stays 0. A failed section is NOT "no disruption" -- callers must read stderr.

Usage:
    python3 scripts/report/tfl_transit_status.py

Prints a JSON list of findings to stdout, ready to extend
report-data.json's "findings" array -- the same contract as
structured_findings.py.
"""
import http.client
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
    from scripts.report.places import TOWNS  # noqa: E402
else:
    from .places import TOWNS

BASE_URL = "https://api.tfl.gov.uk"
REQUEST_TIMEOUT_S = 20
USER_AGENT = "epping-forest-finds-ledger/1.0 (+https://github.com/simonmcmanus/epping-forest-finds)"

# The two lines that actually serve the forest's own stations. Chingford is
# served by London Overground's "Weaver" line, not Greater Anglia -- an
# earlier data/road-closures.json sourceNotes entry guessed Greater Anglia;
# a live stop lookup on 2026-10-11 showed that was wrong.
LINES = (
    {"id": "central", "label": "Central line"},
    {"id": "weaver", "label": "Weaver line (London Overground)"},
)

# Mirrors scripts/report/places.py's coverage towns -- there is no single
# "stops near Epping Forest" lookup, so this scans a radius around each town
# the report already covers and checks every bus stop found there.
STOP_SCAN_RADIUS_M = 500
GOOD_SERVICE_SEVERITY = 10

# How far ahead planned works and strikes are reported -- the same horizon the
# report uses for dated events.
LOOKAHEAD_DAYS = 60

# TfL severity codes that mean planned (not live) disruption on their own:
# Closed, Planned Closure, Part Closure, Part Closed, Not Running. Suspended (2),
# Part Suspended (3) and Service Closed (20) are also used for live incidents
# and out-of-hours status, and delays (6, 7, 9) are live readings, so those only
# count when the text says planned works or a strike.
PLANNED_SEVERITIES = frozenset({1, 4, 5, 11, 16})
DELAY_SEVERITIES = frozenset({6, 7, 9})
STRIKE_WORDS = re.compile(r"\b(strike action|industrial action|walk-?outs?)\b", re.I)
PLANNED_WORDS = re.compile(r"\b(planned (?:closure|works?|engineering)|engineering works?|track(?:work| renewal))\b", re.I)
DAY_RELATIVE = re.compile(r"\b(today|tomorrow|tonight|yesterday|this (?:morning|afternoon|evening))\b", re.I)
LONDON = ZoneInfo("Europe/London")

# /StopPoint/{ids}/Disruption itself rejects the request (HTTP 400) past a
# certain number of comma-joined ids -- confirmed live on 2026-10-11: 22 ids
# succeeds, 23 fails regardless of which ones or their order, and the two
# towns scanned here already turn up more than 22 stops between them. There
# is no documented limit to code against, so this batches conservatively
# rather than assuming 22 holds forever.
STOP_IDS_PER_REQUEST = 20

STATUS_SOURCE = {"label": "TfL service status", "url": "https://tfl.gov.uk/tube-dlr-overground/status/"}
STOP_SOURCE = {"label": "TfL service status", "url": "https://tfl.gov.uk/status-updates/"}


def _get_json(url):
    key = (os.environ.get("TFL_APP_KEY") or "").strip()
    if key:
        url = f"{url}{'&' if '?' in url else '?'}app_key={urllib.parse.quote(key)}"
    request = urllib.request.Request(
        url,
        headers={"accept": "application/json", "User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:
        return json.loads(response.read().decode("utf-8"))


def _expect(payload, kind):
    if not isinstance(payload, kind):
        raise ValueError("unexpected response shape")
    return payload


def fetch_line_statuses(lines=LINES, today=None):
    """Status for the next LOOKAHEAD_DAYS days, not the live board: TfL's
    date-range endpoint lists planned works and strikes with validity dates."""
    ids = ",".join(line["id"] for line in lines)
    start = today or london_today()
    end = start + timedelta(days=LOOKAHEAD_DAYS)
    return _expect(
        _get_json(f"{BASE_URL}/Line/{ids}/Status/{start.isoformat()}/to/{end.isoformat()}?detail=true"),
        list,
    )


def fetch_bus_stop_ids(towns=TOWNS, radius_m=STOP_SCAN_RADIUS_M, failures=None):
    """With `failures` (a list), a town whose search fails is reported there
    and the other towns' stops are kept; if every town failed the first error
    is raised so the whole section counts as failed. Without it, any error
    propagates."""
    ids = set()
    errors = []
    for town in towns:
        try:
            data = _expect(_get_json(
                f"{BASE_URL}/StopPoint?lat={town['lat']}&lon={town['lon']}"
                f"&stopTypes=NaptanPublicBusCoachTram&radius={radius_m}"
            ), dict)
            for stop in _expect(data.get("stopPoints", []), list):
                if stop.get("id"):
                    ids.add(stop["id"])
        except FETCH_ERRORS as error:
            if failures is None:
                raise
            errors.append((town, error))
    if errors and len(errors) == len(towns):
        raise errors[0][1]
    for town, error in errors:
        failures.append(f"bus stop lookup for {town.get('name', 'one town')} ({_describe_failure(error)})")
    return sorted(ids)


def fetch_stop_disruptions(stop_ids, batch_size=STOP_IDS_PER_REQUEST, failures=None):
    """Same partial-results rule as fetch_bus_stop_ids, per batch of stops."""
    disruptions = []
    errors = []
    starts = list(range(0, len(stop_ids), batch_size))
    for number, start in enumerate(starts, 1):
        batch = stop_ids[start:start + batch_size]
        try:
            disruptions += _expect(_get_json(f"{BASE_URL}/StopPoint/{','.join(batch)}/Disruption"), list)
        except FETCH_ERRORS as error:
            if failures is None:
                raise
            errors.append((number, error))
    if errors and len(errors) == len(starts):
        raise errors[0][1]
    for number, error in errors:
        failures.append(f"stop disruptions batch {number} of {len(starts)} ({_describe_failure(error)})")
    return disruptions


# ---- pure transforms: no network, covered by scripts/test_tfl_transit_status.py ----


# Line ids the report draws an icon for (see render_report.LINE_ICONS).
ICON_LINE_IDS = ("central", "weaver")


def _stop_points(stops):
    """`{"lon", "lat"}` for each affected stop with numeric, finite, distinct
    coordinates. A stop without them is skipped: no coordinates means no pin,
    which is correct, not an error."""
    points = []
    for stop in _stops_list(stops):
        if not isinstance(stop, dict):
            continue
        lat, lon = stop.get("lat"), stop.get("lon")
        if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
                   for v in (lat, lon)):
            continue
        point = {"lon": lon, "lat": lat}
        if point not in points:
            points.append(point)
    return points


def _identity(finding):
    squash = lambda v: " ".join(str(v or "").split())
    return tuple(squash(finding.get(k)) for k in ("category", "title", "place", "status_label", "body"))


def dedupe_findings(findings):
    """Collapse findings a reader would see as the same card (same category,
    title, place, status label and body, ignoring whitespace), keeping first-seen
    order. TfL repeats a disruption once per affected stop or repeated status.
    Map points of the collapsed copies are kept, so no pin is lost. Returns new
    findings; the input is not modified."""
    seen = {}
    result = []
    for finding in findings:
        key = _identity(finding)
        if key not in seen:
            copy = dict(finding)
            if "points" in copy:
                copy["points"] = list(copy["points"])
            seen[key] = copy
            result.append(copy)
            continue
        kept = seen[key]
        for point in finding.get("points", []):
            if point not in kept.setdefault("points", []):
                kept["points"].append(point)
    return result


def _status_text(status):
    disruption = status.get("disruption") or {}
    return " ".join(str(v) for v in (
        status.get("reason"), disruption.get("description"), disruption.get("summary"),
    ) if v)


def classify_status(status):
    """"strike", "planned" or None. None is a live reading (delays, a signal
    failure) that will be stale by the time the report is read, so it is not
    reported."""
    if status.get("statusSeverity") == GOOD_SERVICE_SEVERITY:
        return None
    text = _status_text(status)
    if STRIKE_WORDS.search(text):
        return "strike"
    severity = status.get("statusSeverity")
    if severity in PLANNED_SEVERITIES:
        return "planned"
    if PLANNED_WORDS.search(text):
        return "planned"
    return None


# The Central line is reported only where it can affect the journey from the
# forest end into Tottenham Court Road. These are that station and every one
# west of it, spelt without apostrophes (see _plain).
CENTRAL_WEST = (
    "tottenham court road", "oxford circus", "bond street", "marble arch",
    "lancaster gate", "queensway", "notting hill gate", "holland park",
    "shepherds bush", "white city", "east acton", "north acton", "west acton",
    "ealing broadway", "hanger lane", "perivale", "greenford", "northolt",
    "south ruislip", "ruislip gardens", "west ruislip",
)
_WEST = "(?:" + "|".join(CENTRAL_WEST) + r")\b"
_WEST_ENDS = rf"{_WEST}(?: ?/ ?{_WEST})*"
# An allow-list: a closure is dropped only when every sentence of its text is
# one of the two shapes below. Anything else keeps it.
# Each repeated part must end in a space, so matching cannot backtrack badly.
_LEAD_WORD = (
    r"(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day"
    r"|january|february|march|april|may|june|july|august|september|october|november|december"
    r"|christmas (?:day|eve)|boxing day|new years (?:day|eve)|bank holiday"
    r"|all day|each (?:day|evening|night)|and|until|from|between|after|before"
    r"|\d{4}|\d{1,2}(?:st|nd|rd|th)?)"
)
# "[date and times,] no service between X and Y / Z [due to engineering works]."
WEST_CLOSURE = re.compile(
    r"(?:(?:central line|london underground): )?"
    rf"(?:{_LEAD_WORD},? )*"
    rf"no service between {_WEST_ENDS} and {_WEST_ENDS}"
    r"(?: (?:due to|for|because of) (?:planned )?(?:engineering|track|trackwork|signalling)"
    r"(?: (?:works?|improvements?|replacement|renewal|upgrades?))*)?"
    r" ?\.?"
)
# "Replacement bus service CL1 operates [between X and Y via ...]." Where the
# buses run says nothing about where trains do not.
REPLACEMENT_BUS = re.compile(
    r"replacement bus(?:es| services?(?: [a-z]{0,3}\d+)?) operates?"
    r"(?: (?:between|via|from) [^.;:!?]*)?\.?"
)
NOT_JUST_BUSES = re.compile(
    r"\b(?:no|not|nor|none|trains?|clos\w*|shut|suspend\w*|whole|entire"
    r"|as|while|because|when|where|stops|unavailable|only|instead)\b"
)


def _plain(text):
    text = " ".join(re.sub("['\u2018\u2019`]", "", str(text)).lower().split())
    # The full stop in "St. Paul's" does not end a sentence.
    return re.sub(r"\bst\. ", "st ", text)


def closes_only_west_of_tcr(text):
    """True only if the wording clearly closes stretches wholly between
    Tottenham Court Road and the western ends of the Central line. Anything
    else, including wording not recognised here, is False."""
    closures = 0
    for sentence in re.split(r"(?<=\.) ", _plain(text)):
        if WEST_CLOSURE.fullmatch(sentence):
            closures += 1
        elif not REPLACEMENT_BUS.fullmatch(sentence) or NOT_JUST_BUSES.search(sentence):
            return False
    return closures > 0


def _day(value):
    """A TfL timestamp ("2027-01-09T00:30:00Z") as its London calendar date, or
    None. A timestamp with no zone is read as London time already."""
    text = str(value or "")
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is not None:
        moment = moment.astimezone(LONDON)
    return moment.date()


def _fmt(day):
    return f"{day.day} {day.strftime('%b %Y')}"


MAX_LISTED_PERIODS = 6


def london_today():
    return datetime.now(LONDON).date()


def validity_periods(status, today=None):
    """Sorted, merged (start, end) London dates from the status's
    validityPeriods, inside the look-ahead window. A period with no end date is
    dropped (an open-ended reading is not a planned date), as is one already
    over."""
    today = today or london_today()
    periods = []
    for period in status.get("validityPeriods") or []:
        if not isinstance(period, dict):
            continue
        start, end = _day(period.get("fromDate")), _day(period.get("toDate"))
        if start and end and end >= start and end >= today and start <= today + timedelta(days=LOOKAHEAD_DAYS):
            periods.append((start, end))
    periods.sort()
    merged = []
    for start, end in periods:
        if merged and start <= merged[-1][1] + timedelta(days=1):
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def describe_dates(periods):
    """Plain-English dates, naming real dates and never "today"/"tomorrow"."""
    if not periods:
        return ""
    shown = [_fmt(a) if a == b else f"{_fmt(a)} to {_fmt(b)}" for a, b in periods[:MAX_LISTED_PERIODS]]
    extra = len(periods) - len(shown)
    text = "; ".join(shown) + (f"; and {extra} more" if extra > 0 else "")
    return f"Dates: {text}."


def line_status_findings(lines_json, lines=LINES, today=None):
    """`lines_json` is the /Line/{ids}/Status/{from}/to/{to} response. Only
    planned engineering works and strikes are reported, each with its dates.
    Good service and live delays produce no finding -- most weeks that is
    every line, which is correct, not a gap."""
    labels = {line["id"]: line["label"] for line in lines}
    findings = []
    for line in lines_json or []:
        label = labels.get(line.get("id"), line.get("name") or line.get("id"))
        for status in line.get("lineStatuses", []):
            kind = classify_status(status)
            if kind is None:
                continue
            if (kind == "planned" and line.get("id") == "central"
                    and closes_only_west_of_tcr(_status_text(status))):
                continue
            severity_label = "Strike" if kind == "strike" else (
                status.get("statusSeverityDescription") or "Planned works")
            disruption = status.get("disruption") or {}
            body = (
                disruption.get("description")
                or disruption.get("summary")
                or status.get("reason")
                or ""
            )
            # TfL's own wording is relative to the day it was written ("from
            # tomorrow"); the dates below say it properly, so drop that text.
            if not body or DAY_RELATIVE.search(body):
                body = f"{label}: {'strike action' if kind == 'strike' else 'planned engineering works'}."
            periods = validity_periods(status, today)
            if not periods:
                # No upcoming dated window (undated, open-ended, already over
                # or beyond the look-ahead): nothing a reader can plan around.
                continue
            dates = describe_dates(periods)
            if dates:
                body = f"{body.rstrip()} {dates}"
            finding = {
                "category": "road",
                "title": f"{label}: {severity_label}",
                "place": label,
                "status_label": severity_label,
                "body": body,
                "sources": [STATUS_SOURCE],
            }
            if line.get("id") in ICON_LINE_IDS:
                finding["line"] = line["id"]
            # TfL lists the stops a disruption affects on the disruption itself.
            points = _stop_points(_stops_list(disruption.get("affectedStops")) + _stops_list(status.get("affectedStops")))
            if points:
                finding["points"] = points
            findings.append(finding)
    return dedupe_findings(findings)


def _stops_list(value):
    """affectedStops as a list; anything else the API sends means no stops."""
    return list(value) if isinstance(value, list) else []


def stop_disruption_findings(disruptions_json):
    """`disruptions_json` is the /StopPoint/{ids}/Disruption response: a flat
    list of disruptions, each naming the stop(s) it affects."""
    findings = []
    for disruption in disruptions_json or []:
        stop_names = sorted({
            stop.get("commonName")
            for stop in _stops_list(disruption.get("affectedStops"))
            if isinstance(stop, dict) and stop.get("commonName")
        })
        place = ", ".join(stop_names) if stop_names else "Epping Forest area"
        status_label = disruption.get("closureText") or disruption.get("categoryDescription") or "Disrupted"
        body = (
            disruption.get("description")
            or disruption.get("closureText")
            or disruption.get("summary")
            or f"{place}: bus stop disruption."
        )
        finding = {
            "category": "road",
            "title": f"Bus stop disruption: {place}",
            "place": place,
            "status_label": status_label,
            "body": body,
            "line": "bus",
            "sources": [STOP_SOURCE],
        }
        points = _stop_points(disruption.get("affectedStops"))
        if points:
            finding["points"] = points
        findings.append(finding)
    return dedupe_findings(findings)


# Everything a section can plausibly raise: network/HTTP errors, timeouts,
# bad JSON, a payload of the wrong shape, and truncated reads.
FETCH_ERRORS = (
    urllib.error.URLError, TimeoutError, OSError, ValueError,
    AttributeError, KeyError, TypeError, http.client.HTTPException,
)


def _describe_failure(error):
    """A fixed plain string only -- never the URL, app key or response body,
    all of which can end up in exception text."""
    if isinstance(error, urllib.error.HTTPError):
        return f"HTTP {error.code}"
    if isinstance(error, TimeoutError) or isinstance(getattr(error, "reason", None), TimeoutError):
        return "timed out"
    if isinstance(error, (urllib.error.URLError, OSError)):
        return "network error"
    return "unexpected response"


def collect_with_failures():
    """Returns (findings, failures). `failures` is a list of
    "<section> (<reason>)" strings, one per section (or part of one) that
    could not be fetched. A failed section contributes no findings, but that
    is not the same as "no disruption"."""
    findings = []
    failures = []

    try:
        findings += line_status_findings(fetch_line_statuses())
    except FETCH_ERRORS as error:
        failures.append(f"line status ({_describe_failure(error)})")

    try:
        stop_ids = fetch_bus_stop_ids(failures=failures)
    except FETCH_ERRORS as error:
        stop_ids = None
        failures.append(f"bus stop lookup ({_describe_failure(error)})")

    if stop_ids is not None:
        try:
            findings += stop_disruption_findings(fetch_stop_disruptions(stop_ids, failures=failures))
        except FETCH_ERRORS as error:
            failures.append(f"stop disruptions ({_describe_failure(error)})")

    return dedupe_findings(findings), failures


def collect():
    return collect_with_failures()[0]


def main():
    findings, failures = collect_with_failures()
    for failure in failures:
        print(f"TfL check failed: {failure}", file=sys.stderr)
    json.dump(findings, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
