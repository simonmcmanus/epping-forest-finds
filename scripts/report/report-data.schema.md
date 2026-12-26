# Weekly report data format

Input to `scripts/report/render_report.py`. This is the *only* thing the
weekly research step needs to produce -- the script owns the map, the CSS,
the layout and the point-count stats.

Write every piece of prose here in plain English, as if explaining it to a
neighbour who has never seen this project's code and never will: no file
names, OSM node/way ids, branch names, git/PR/CI talk, and nothing about how
the report itself is produced. Notes about the run belong in the write-up on
the weekly change, where the person reviewing it will look -- the page is for
a reader who only wants to know what is going on in Epping Forest. The
renderer refuses to write the report if any of that slips in (see
`jargon_guard.py`).

Write for publication after the report and accompanying changes are merged.
Review status belongs in the PR, never the newsletter. Lead with the place,
the news and its practical relevance, not how it was discovered. Established
businesses newly listed are local finds, not new openings. Keep uncertainty
about real-world facts explicit. Do not invent dates or visitor advice.

The page is rendered once and published as a static file -- it is never
re-rendered to stay current, so a reader may open it days or weeks after it
was written. Don't write "today", "tomorrow" or other day-relative wording
into `intro`, a finding's `body` or `status_label`: it reads as true only on
the day the report was generated. "This week" is fine (true for the whole
edition); otherwise name the actual date.

The "written by AI, tell us if it is wrong" note and the advert for the app
are added by the renderer itself -- never write either by hand.

```jsonc
{
  // Required.
  "date": "2026-09-03",                       // YYYY-MM-DD, used in the output filename
  "date_display": "Wednesday, 3 September 2026",

  // Optional. Shown inside the green heading panel beside the photo, if given.
  "intro": "Briefly say what was found, what changed, and which topics have no updates. No generic introduction.",

  // Optional. Defaults to the 8 coverage settlements (see places.py).
  "coverage_area": ["Loughton", "Chingford", "..."],

  // Optional. Overrides the default app address (https://www.eppingforestfinds.uk/app).
  // Also decides where the "report a mistake" link at the foot of the page points.
  "app_link": "https://www.eppingforestfinds.uk/app",

  // Optional. Overrides the default "About this report" paragraph. A
  // reader-facing note about coverage, not a status report on the tooling --
  // leave it out when there is nothing a reader would want to know.
  "about_note": "...",

  // One entry per business/road/event finding. Order doesn't matter --
  // the renderer groups and numbers them.
  "findings": [
    {
      "category": "opening",   // "opening" | "closing" | "road" | "event"
      "title": "The Hair of the Dog",
      "place": "Loughton",                  // short location line
      "status_label": "Already trading",   // short badge text
      "body": "One or two plain-English sentences. No jargon.",
      "lon": 0.0573766, "lat": 51.6521913,  // optional -- omit for "no pin"
      // optional -- several pins for one card, all carrying the card's number.
      // Points off the map get no pin. Works alongside lon/lat.
      "points": [{"lon": 0.1139, "lat": 51.6937}],
      // optional -- "central" | "elizabeth" | "weaver" | "bus": small icon by the
      // card title. Anything else (or absent) shows no icon.
      // Two or more "road" findings on "central" (or on "weaver") are rendered as
      // one "N planned closures" card listing each body by its "Dates:" start.
      "line": "central",
      // optional -- an app subcategory key (e.g. "restaurants", "shops", "pubs",
      // "events"; any key with an icon in INVENTORY_ICON_SOURCES) for the icon by
      // the card title. Absent: opening/closing cards resolve their business in
      // data/business-slugs.json like the link does, event cards show "events",
      // others none. Wins over resolution; unknown keys show no icon; a card
      // with "line" shows the line icon instead.
      "subcategory": "restaurants",
      "sources": [{"label": "Tripadvisor", "url": "https://..."}],
      // "event" findings only, optional: "week" (happening within the next
      // 7 days) or "month" (further out, or recurring with no next date
      // confirmed). Groups the Events section into "This week" and "Coming
      // up in the next two months" so a future event doesn't read as this
      // week's news. Omit it only for "week" -- that's the default.
      "when": "week"
    }
  ],

  // Optional. The cattle/grazing update (see scripts/cow_boundary_tracker.py,
  // which produces this shape directly).
  "grazing": {
    "moved": true,
    "place": "High Beach",
    "body": "The cattle have moved to a new paddock near High Beach.",
    "lon": 0.0247, "lat": 51.6580,
    "sources": []
  }
}
```

Usage:

```
python3 scripts/report/render_report.py <report-data.json> [output-path]
```

The attached statistics strip computes its counts from the findings and food
dataset; never put counts into the intro by hand. Keep the intro and
findings focused on useful local news, not the volume of map updates.

## Road, access and event findings

`scripts/report/structured_findings.py` reads `data/road-closures.json`,
`data/forest-notices.json` and `data/forest-events.json` and prints a JSON
list of findings already in this shape -- a standing roadworks project or a
dated event that is still within its own recorded dates, so it keeps showing
up every week it's genuinely true rather than only the week a web search
happened to resurface it:

```
python3 scripts/report/structured_findings.py --as-of 2026-10-10
```

`scripts/report/tfl_transit_status.py` prints findings in the same shape from
a live check instead of a hand-researched file: the Central line, the Weaver
line (London Overground's Chingford branch), and bus stop disruptions around
the coverage settlements. No arguments. `TFL_APP_KEY` is optional but
recommended (unauthenticated calls from shared GitHub runner IPs got HTTP 403
in ledger runs #54 and #56; whether the key fixes that is not yet confirmed):

```
python3 scripts/report/tfl_transit_status.py
```

Most weeks this prints `[]` -- good service and no disrupted stops is the
common case, not a failure.

Repeated identical disruptions (TfL returns one per affected stop or repeated status) are collapsed to one finding.

Each section (line status, bus stop lookup, stop disruptions) fails soft. If
one cannot be fetched the script prints `TfL check failed: <section> (HTTP
<status>)` to stderr, still prints the other sections' findings, and exits 0
so stdout stays a valid JSON list. An empty `[]` together with a "TfL check
failed" line means the check did not run, not that service is good: say so in
the pull request body and set `about_note` to a plain-English note that rail and
bus disruption information was not available (check TfL before travelling).

Extend `report-data.json`'s `"findings"` array with its output before adding
anything the week's own research turned up -- it's a floor, not a
replacement for that research. An entry from these files that is uncertain
(`needsReverification` in the source file) already carries a plain-English
caveat in its `"body"`; don't strip that out.
