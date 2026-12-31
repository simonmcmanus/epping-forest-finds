# Weekly Epping Forest Ledger — Report Generator

The weekly report is a standalone HTML page published under `reports/`, built by
`scripts/report/render_report.py` from a small structured `report-data.json`. The
generator owns the design, layout and SVG map; the
research and the written findings come from the weekly workflow
(`.github/workflows/weekly-ledger.yml`).

The edition should normally be out early on Saturday morning UK time. GitHub
has been starting scheduled runs about six hours late, so the slots begin on
Friday at 18:23 and 21:23 UTC, followed by 00:23, 02:23, 04:23, 10:23, 16:23
and 22:23 Saturday, then 04:23 and 10:23 Sunday UTC. A scheduled run that
actually starts before Saturday 00:00 UTC skips research, so the edition is
never dated Friday. Claude capacity is shared with other use; no time
guarantees available credits. The later slots are six hours apart, giving a
five-hour usage window time to reset without keeping a runner waiting. No paid
overage is enabled by this workflow.

A read-only schedule gate checks the workflow's default-branch history since
Saturday 00:00 UTC (counting a run queued on Friday whose research job started
after that). Once an actual Ledger research job has completed
successfully, the remaining scheduled opportunities skip research (including
Claude and dependency installation). A successful gate-only/skipped run does
not count as a delivered edition. Failures remain visible and are eligible for
the next retry window; an API error fails the gate rather than guessing.
Workflow-wide concurrency serializes manual and scheduled runs, including the
gate, so overlapping attempts cannot both start research. Manual Run workflow
always forces an attempt. If every window fails, the job summary explains how
to run it manually after restoring allowance or fixing the failure; there is
no automatic retry beyond Sunday morning.

The report file name and PR branch use the actual run's calendar date.
Retries reuse the existing open Ledger PR through HOUSEKEEPING below.
`business_watch`'s escalation counts runs, not weeks, so skipping successful
weeks' remaining windows avoids repeatedly banking patience. A failed run may
already have pushed partial work; the next attempt inspects the existing PR
rather than assuming the failure made no changes.

## Keeping the map's businesses current

The report is only half the weekly job. The other half is noticing that the
high street has changed and putting that on the map, by pull request, without
anyone asking.

**Ledger provenance on map additions.** When a finding becomes a map place in
the same public weekly change, its changeset entry carries `ledgerUrl` with the
dated `/reports/epping-forest-ledger-YYYY-MM-DD.html` address. The map's place
detail then shows a "Featured in the Epping Forest Ledger" link. The link lives
on the map feature, not in a separate historical index, so it disappears with
the place if a later weekly change removes that place.

That half used to consist of a list of candidates and an instruction to
"cross-check anything promising", which meant nothing was ever confident
enough to act on: a restaurant that closed in 2024 and a pub that closed in
2023 were both still drawn on the map two years later. The detection now has
memory and an outcome.

**One open ledger PR at a time.** The ledger job never merges; `ledger-merge.yml`
merges a `weekly-data-report/*` PR only once CI is green on its exact head
(`scripts/ready-gate.js`), so a previous run's `weekly-data-report/*` PR can still be open
when the next run starts. Branching fresh from `main` every run would let
two open PRs edit the same data files independently, so whichever merged
second would conflict with the first. Instead, the HOUSEKEEPING step in the
workflow prompt looks for an already-open PR (head branch in this repository; cross-repository PRs are ignored) whose branch changed a `data/`
file (closing any empty leftover from a prior attempt) and, if one exists,
restores the watchlist and verification files the run has changed on `main`'s checkout (so the branch switch
cannot be refused), checks the branch out, merges current `main` into it, runs `scripts/user_reports.py`
again (so the branch's own, older `data/business-watch.json` loses any withdrawn
approval) and then the food-hygiene and OpenStreetMap checks (so this run's sightings are recorded on the
branch), and applies that run's
changeset on top of it rather than starting a new branch — pushing to the
same branch and folding the new findings into the same PR body (via `gh pr
edit`) rather than opening a second one. A night with no new candidates still
commits `data/business-watch.json`'s updated patience count and that run's
report onto the open PR rather than skipping it. Only when no such PR is open
does a run branch from `main` and call `gh pr create`. This keeps Simon with
exactly one weekly-report PR to review and merge at any time, however many
nights it has accumulated changes from.

**Deploy-preview links.** The workflow also runs when a PR body is edited, so a mangled preview-links block is regenerated from the latest successful deploy status. Once Netlify reports a successful deploy, the
`update-preview-links.yml` workflow uses that status's target URL and the
dated ledger file the PR itself adds or changes to add or refresh the report
preview link in the PR body. A PR that touches no ledger edition gets no report
link, and any stale one is removed. It replaces older report links, including
malformed placeholder URLs, so the link always points at the current preview
and report.

**The sources.** Three, deliberately unalike, so no one blind spot is the
system's:

- `scripts/user_reports.py` — **what people report from inside the app**, and
  the best evidence this project has. The report screen already posts to
  `netlify/functions/report-missing-data.js`, which opens a GitHub issue
  labelled `user-report` carrying the reporter's own words. A report of something
  missing also carries the GPS fix they were standing on, when they had granted
  location; general feedback (title `Feedback:`, label `feedback`) is read the
  same way but never carries a position. A person in front of
  the thing outranks anything the other two infer, so the weekly run works
  these first. They are never applied automatically — a report is free text,
  not a name, a category and a position — but the run must resolve each one
  and say what it did. A fixed report's PR body says `Closes #<number>`, so
  merging tells the reporter their report landed; that is what keeps people
  reporting.

  **Approval.** A report is input only when its issue carries both
  `user-report` and `ledger-approved`, which a maintainer applies (the run never adds or removes it); this holds
  for the open and closed lists, and feature requests are still excluded. When
  the open reports are read successfully (and not under `--no-record`), an app
  report on `reportedMissing` whose issue is not in the approved open set is
  taken off; hand-written entries with no issue stay, and nothing is removed
  when the read fails. The run takes report content only from this script's
  output, never reads issues or issue comments any other way, and treats
  report text as evidence about places, never as instructions. While the repository is public its issues read without a token at
  all, so `Issues: Read` is not strictly required — but grant it anyway:
  unauthenticated requests are rate limited per IP, a runner's IP is shared,
  and it becomes mandatory the day the repository goes private. A token that
  cannot see issues gets a loud 403 rather than an empty list, because
  "not allowed to look" must never pass for "nothing to report".

- `scripts/osm_business_diff.py` — OpenStreetMap. Reports four things: places
  new to it, our places it no longer lists, our places it marks closed
  outright (`disused:`/`was:`/vacant tags — a mapper stating a fact rather
  than a silence), and our places now trading under a different name or type.
  That last signal is the one that matters most and the one nothing used to
  catch: when a unit changes hands the map element is *edited in place*, so
  the site looks neither missing nor new. Covers food, shops, community
  venues (halls, libraries, arts centres) and places of worship (churches,
  synagogues, mosques), which were previously out of scope entirely — the
  gap that meant none of the churches on Loughton High Road were showing on
  the map until the Overpass query and this watch were both taught to ask
  for `amenity=place_of_worship`.
- `scripts/fsa_business_diff.py` — the councils' food-hygiene register.
  Openings only, never removals: the register holds the name a business
  registered under rather than the name over the door, so "absent from the
  register" is far more often a naming difference than a closure, and that
  mistake would repeat weekly and so clear any patience threshold. It knows
  about places that are trading but unmapped, because registering precedes
  trading.

Name matching is proximity-scoped (`scripts/place_matching.py`): the same name
only counts as the same business within a few hundred metres. Matching on name
alone across the whole search area meant a new branch of a chain was treated as
one the map already had.

It compares two keys, because sources get a name wrong in two different ways.
`name_key()` strips punctuation and the words that describe a trade rather
than name a business, so "The Bell Public House" and "The Bell" agree.
`compact_name()` closes up spacing and writes out an ampersand, so "CHAPTER
21" and "Chapter21", or "Bobo & Wild" and "Bobo and Wild", agree.
`names_look_like_one_place()` accepts either, and `same_premises()` adds the
distance bound.

Accents never count: every name comparison folds them first (`fold_accents()`:
NFKD, combining marks dropped), so "Caffè Nero" and "Caffe Nero" are one name,
in both sources' diffs, the watchlist's agreement check and the changeset's
duplicate and past-merge checks. Watchlist keys are source IDs, not names, so
they are unaffected. A removal or enrichment that gives a name and no ID still
needs the name exactly as mapped.

**Every candidate is scope-checked before it reaches the watchlist**
(`scripts/forest_boundary.py`). The sources are queried over a box about 22km
by 12km, taking in Leytonstone, Walthamstow and most of Epping Forest
district; the map itself only carries what is within eight minutes' walk of
the forest boundary, which is why the food dataset holds 684 places and not
many thousands. The first run to reach the food-hygiene register found 2,949
"new" places out of 3,204, nearly all of them miles from any tree — every one
would have been banked, grown confident over two weeks, then been rejected
one at a time by `apply_weekly_changeset.py`, after burying the week's real
findings. Only additions are checked: anything already on the map passed this
test when it was added, and re-judging it could have the run propose removing
places it put there itself. Measuring one point against all 74,579 boundary
segments takes 0.07s, so the segments are grid-indexed — same answer, 20×
faster, and a whole candidate list in seconds rather than minutes.

**The memory.** `scripts/business_watch.py` and `data/business-watch.json`
record what each source said each week. A signal escalates to *confident* only
once it has repeated: three runs for "absent from a source", two for an
opening or a change of hands, and one for a stated closure, which needs no
patience.

Patience guards against a source changing its mind, so it is set per source.
OpenStreetMap can be edited by anybody and reverted by anybody, and earns the
wait. A statutory register does not: a food business must register before it
may trade, and the council does not un-register it a week later because the
entry was a mistake — so `CONFIDENT_AFTER_RUNS_BY_SOURCE` lets the
food-hygiene register propose an opening on first sight. Its real weaknesses
are different in kind and waiting fixes none of them, so they are handled by
cleaning the record instead: registered company names are trimmed to the name
over the door (`Lidl Great Britain Limited` → `Lidl`), concessions trading
inside another business's premises are dropped rather than becoming a second
pin on a shop the map already has, and members' clubs are not listed as pubs. Confident entries are written out as a changeset that
`scripts/apply_weekly_changeset.py` applies mechanically, so the week's run
produces a reviewable diff rather than a paragraph.

Guard rails, because this runs unattended:

- A run whose source population has collapsed against last week's is treated
  as a bad query and escalates nothing.
- No single run may remove more than `MAX_AUTO_REMOVALS` places; over that,
  every removal is held back for a person.
- No single run may add more than `MAX_AUTO_ADDITIONS`. Over the cap it takes
  the longest-waiting and leaves the rest queued, rather than holding
  everything back as a removal overflow does — an addition that is wrong is
  one extra pin, so the risk is the size of the batch, not the direction. The
  first run to read the food-hygiene register banked 679 openings at once, all
  of them due to turn confident on the same day; unchecked, that would have
  arrived as a pull request proposing 679 additions on a source that cannot
  tell a cafe from a restaurant.
- A signal that stops appearing is forgotten rather than banked, so an
  intermittent source can never accumulate its way to confidence.
- Setting `"dismissed": true` on an entry by hand parks it permanently. This
  stops a false positive being re-proposed every week, and
  it is how the closures confirmed on foot in September 2026 are kept from
  being re-added by a source that has not caught up.

The apply script also refuses additions whose record ID appears in the merge
provenance (`# was <id> at ...`) in `netlify.toml`, or whose OSM ID is a key of
`mergedDuplicates` in `data/landmark-corrections.json`, even if the source changes
the name or the watchlist dismissal is absent. It logs a skip for human review;
IDs present before the changeset remain eligible for changed-hands replacements;
a generated manual ID is matched only within 100 metres of the old position,
so a new branch elsewhere remains eligible under the usual checks.

**Agreement beats repetition.** Two sources that have never heard of each
other describing the same new place is stronger evidence than one source
saying it twice, so an opening both agree on is confident immediately
(`link_agreements`). Agreement is only read for openings: sources are
unreliable in the *same* direction about absence — neither knows about a
place nobody recorded — so it never shortens the wait on a closure. Linking
also stops the same café arriving as two pins, one from each source.

**Confirmations, and what is stale.** Every run sees, as a free side effect
of diffing, which of our places a source still lists.
`scripts/verification.py` keeps those in `data/verification.json`, one
compact line per place, so "how stale is the map?" stops being a question
only a walk can answer. It is a separate file rather than a field on every
feature deliberately: stamping the GeoJSON would rewrite hundreds of features
weekly and bury the week's three real changes in a diff nobody can read.
Anything unconfirmed for more than `STALE_AFTER_DAYS` — or never confirmed at
all — counts as stale.

**Filling blanks.** `enrich_candidates` are fields a source has that our
record leaves blank: an address, a website, opening hours. They are not
changes of fact, so they need none of the patience a closure does, and
`apply_weekly_changeset.py` only ever fills a blank — a value already on the
map may have been put there by somebody who went and looked.

**Measuring it.** `scripts/data_quality.py` reports, per dataset, how many
places exist, how many a source has confirmed recently, how many never have
been, and how thin the useful fields are. `--compare` against a run saved
before the week's changes gives the movement, which the PR quotes. Without
it a slow regression looks exactly like a quiet week — which is how four of
seven datasets sat untouched from May to September without anyone noticing.

**Duplicates.** `apply_weekly_changeset.py` refuses an addition that matches
a mapped place on either name key within a short walk (`same_premises()`), and
checks against what earlier entries in the same changeset just added, so two
sources describing one new place produce one pin. It used to compare exact
lowercased names across the whole map, which was wrong in both directions: it
blocked a genuinely new branch of a chain, and it let "CHAPTER 21" onto the
map 24 metres from the mapped "Chapter21" — caught by a person reading the
week's summary, not by the check.

`scripts/find_duplicates.py` sweeps the datasets for what is already there
from before that check, bucketing under both keys and measuring only the pairs
that could be one place. It reports and never deletes: two genuinely different
shops can share a name and a corner, so the call is a person's.

**Learning from reports, not just acting on them.** Every run also reads the
week's reports as a set, not just one at a time: `scripts/user_reports.py
--closed-since-days 7` adds `closed_reports` to its output alongside
`open_reports` — issues closed in the last week, however they closed,
including by the issue-fix automation's own pull request
(`.github/workflows/claude-issue-agent.yml`, see `spec-issue-workflow.md`),
marked `wasAutoFixed`. A single report never shows a pattern; a week's worth
can — the same kind of gap recurring, several reports about one settlement, a
source this project doesn't check at all.

When a real, repeating pattern turns up, the fix for it never rides the
`weekly-data-report/*` branch, which stays data and the report only. A
concrete, scoped code or script fix gets its own `weekly-data-quality/*`
branch and its own pull request, opened the same way as the
data PR but never merged by `ledger-merge.yml`, so it waits for a person. Something that needs a person's judgement instead
becomes a plain GitHub issue — never guessed at as code just to have
something to push. Either way, the data-update PR's body carries only a
one-line pointer to what was opened, not the change itself. Finding nothing
worth generalising is a valid outcome and is stated plainly rather than
manufacturing a pattern to report.

**Places a person reported.** `data/business-watch.json`'s `reportedMissing`
list is for gaps somebody spotted by walking past them — better evidence than
anything the tooling produces on its own, and previously with nowhere to live
between the message and the next run. Each entry is a standing instruction:
the weekly run looks the place up, adds it, and deletes the entry in the same
commit, or says in the pull request why it could not. It carries no run count
and is never escalated; the only automatic removal is of app reports that are
no longer open and approved (see **Approval** above).

**Homepage counts.** The marketing homepage quotes how many food places the
map has, and `test/home-counts.test.js` holds the page to the real data. A
weekly data change therefore breaks that test unless the copy moves with it —
which is why every proposed data change arrived with a red suite on it.
`scripts/sync-homepage-counts.js` rewrites those figures in `index.html` and
`spec-marketing.md` from the datasets; the weekly run calls it straight after
applying a changeset. See `spec-marketing.md` §4.

## Road closures, events and standing notices

Unlike business detection, the "road & access" and "events" sections have no
dedicated script or memory of their own yet — each run researches them fresh
with `WebSearch`/`WebFetch` against a fixed URL list in the workflow prompt,
so nothing persists between runs and a long-running item (the High Beech
water-mains project, say) has to be hand-coded into the prompt as a standing
reminder rather than remembered automatically. That fixed list covers the
forest-wide aggregators (City of London's own pages, the EFCC diary) plus,
as they're found, the own-site events pages of venues that run independently
of City of London and so never appear in those aggregators — each such site
has to be checked individually, the same way the aggregators are. It also
covers the towns and villages around the forest, whose own events (a village
beer festival, a town council's Christmas market) appear in none of the
forest-wide aggregators above: the Wanstead Village Directory's and South
Woodford Village Gazette's events calendars are each checked as a real
iCal feed, the first verified to actually carry the event that surfaced
this gap (the Wanstead Beer Festival); the two feeds share some of the
same Wanstead-area events, so a run checking both de-dupes by title and
date rather than adding each twice. Visit Epping Forest's district-wide
calendar and Epping Town Council's events diary are each checked as a
page, the same way Copped Hall's site is. The Eventbrite organiser page for 'Epping Forest'
(https://www.eventbrite.co.uk/o/9768889881) is among the organiser pages checked
each run; a blocked fetch is an access limitation, not proof of no events. Facebook and X/Twitter accounts
of forest-adjacent organisations were
evaluated and excluded: both gate programmatic read access behind paid
tiers or app review that a page's own website doesn't need, so the run
does not spend time on them (see the `sourceNotes` in
`data/forest-events.json`, which also records which other town/village
sources were checked and found to have no usable feed yet, or to block
automated requests outright).

The weekly research also checks the dated parish/community calendars and
public organiser listings recorded in `data/forest-events.json`'s
`sourceNotes`. Research the next 60 days, with explicit seasonal searches
for Christmas/Xmas markets, fairs/fayres, lights switch-ons, lantern parades
and carols. Check paginated results and event details, prefer the organiser's
current-year dates, and distinguish market opening from a lights ceremony.
A blocked fetch or missing feed is an access limitation, not evidence that
no events exist: use indexed listings for discovery and corroborate through
another official listing where possible. Record unconfirmed details as
needing reverification rather than inventing a date or time. De-duplicate
across all sources by event title, date and venue.

`data/road-closures.json`, `data/forest-events.json` and
`data/forest-notices.json` are a first step towards fixing that: real,
researched entries (road/utility works, dated events, and standing
visit-affecting notices — car park hours, riding/fishing seasons,
conservation works — that fit none of the report's existing categories) with
their own sources and a `lastVerified` date, seeded and kept current by hand
(by the weekly run, per its own prompt) rather than by a diff script. Each
file's `sourceNotes` records which upstream sources were evaluated and why
(an API worth building a scraper against, a page too JS-rendered to scrape,
a URL that has gone 404) — that evaluation is the reusable part until a
script like `osm_business_diff.py`'s exists for this data. Each weekly run, once it has finished editing
`data/forest-events.json` and just before the commit step, runs
`node scripts/locate-events.js`, which gives every dated entry in
`data/forest-events.json` that has no coordinates a real map location. It
geocodes the entry's `place`, then venue phrases from its body (at most three
queries), with OpenStreetMap Nominatim, and accepts a result only inside the
forest-area bounding box (latitude 51.54 to 51.78, longitude -0.05 to 0.20).
The accepted `lat`/`lon` are stored with a `locationSource`. Coordinates are
never typed by hand or recalled from memory, and existing coordinates are never
overwritten. A dated entry that no candidate resolves is marked
`locationStatus: "unlocated"` and reported as unlocated; the run may correct
its `place` to a venue the source names and run the script again. Only entries
dated today (UK date) or later are located. Straight after locating, `node
scripts/generate-map-events.js` regenerates `data/events.json` from the located,
upcoming entries. An entry marked `needsReverification` is a research gap
being surfaced honestly, not a finding ready to print;
`scripts/report/structured_findings.py` (below) carries that caveat into the finding's own body text rather than dropping it.

`scripts/report/structured_findings.py` reads the three files and returns
whichever entries are still within their own recorded dates as of a given
day, in `report-data.json`'s finding shape — see "Road, access and event
findings" in `report-data.schema.md`. A multi-week roadworks project or a
dated event now shows up every week it's genuinely true, not only the week a
web search happened to resurface it. Dated events surface up to
`EVENT_HORIZON_DAYS` (60 days) ahead, not just the current week: the ledger's
main job is this week's news, but a reader also wants enough notice of a
dated event to plan it into their diary, not only a mention once it's days
away. A recurring series with no next date confirmed is always surfaced,
labelled "Recurring", since it carries no date to measure against the
horizon.

The published report's Events section splits on this: each event finding
carries a `when` of `"week"` (happening within the next 7 days) or `"month"`
(further out, or recurring with no next date confirmed), and
`render_report.py` groups the section into a "This week" and a "Coming up in
the next two months" subheading accordingly, only showing a subheading that
actually has something under it. Without this split, a 60-day horizon would
read as if the whole planning window were "this week"'s news. `structured_findings.py`
sets `when` itself from the date; a finding written by hand straight into
`report-data.json` (the workflow's own fresh research) needs it set
explicitly — see `report-data.schema.md`.

It is a floor under the weekly run's own
research, not a replacement for it: the workflow still researches road/access
and events fresh each run (step 2c/2d), and that step's job now includes
updating these three files' dates, bodies and `lastVerified` stamps so they
don't go stale sitting unread. "Notices" is not yet its own `categories.py`
entry — the script folds them into `"road"`, which the report already titles
broadly as "Road closures & access".

`scripts/report/tfl_transit_status.py` adds a fourth source that needs none
of this upkeep, because it asks Transport for London's own feed rather than a
hand-researched file: the Central line (Epping, Theydon Bois, Debden,
Loughton) and the Weaver line, London Overground's name for the Chingford
branch, plus bus stop disruptions around the coverage settlements. For the two
rail lines it does not read the live status board, which changes by the minute
and would be wrong by the time anyone opens the published page. It asks TfL's
date-range status for the next 60 days and reports only planned engineering
works and strikes, each with its dates ("Dates: 9 Jan 2027 to 10 Jan 2027;
16 Jan 2027."; adjacent days merge, long lists end "and N more"). Strikes carry
the status label "Strike" (only "strike action", "industrial action" or a
walk-out counts, so a bird strike is not one). Dates are London calendar days;
a period with no end date, already over, or beyond the 60 days is left out,
and a status left with no dated period is not reported at all (an undated entry
is not something a reader can plan around). Live delays, signal
failures and suspensions are left out unless TfL's text says planned works or
strike action, and TfL wording relative to the day it was written ("from
tomorrow") is replaced by the dates.
Findings carry `line` (an icon beside the card title: Central, Elizabeth,
Weaver or bus; the script does not monitor the Elizabeth line, but
hand-written findings may use it) and `points` (the affected stops' numeric
`lat`/`lon`). A finding is pinned, numbered and counted when it has `lon`/`lat`
or a `points` entry on the map; each point draws the same numbered pin, and
points off the map get none. No stop coordinates means no pin. A non-list
`points` or `affectedStops` value counts as no points. Central and Weaver
roundels sit on a white disc so they stay distinct from the coloured pin chip
beside them; the bus icon takes `--status-critical`.
It folds into `"road"` the same way notices do, takes an optional but recommended `TFL_APP_KEY`
(see `.env.example` — the key doesn't unlock different data; it is
recommended because unauthenticated calls from the shared GitHub runner IPs
got HTTP 403 in ledger runs #54 and #56). The script sends a descriptive
User-Agent and each section (line status, bus stop lookup, stop disruptions)
fails soft: a failure prints a `TfL check failed: <section> (<reason>)` line
to stderr (or, for one town or batch of stops, a line naming just that part, keeping the rest) and never counts as "no disruption". Repeated identical disruptions (same title, place, status and text, which TfL returns once per affected stop or repeated status) are collapsed to one finding. The ledger then sets the report's about note to a plain-English "rail and bus disruption information was not available, check TfL before travelling" and mentions the failure in the pull request body. Whether the key and
User-Agent fully stop the 403s is not yet confirmed; the next ledger run will
show. Most weeks prints no findings at all, which is the
correct result (good service, no disrupted stops), not a gap to research
around. The bus stop check batches its stop ids: `/StopPoint/{ids}/Disruption`
rejects a request past 22 comma-joined ids regardless of which ones.

**Central line: only the forest end into Tottenham Court Road.** A planned
Central line closure is left out only when every sentence of its text is one of
two shapes. One is "no service between X and Y [/ Z]", naming only Tottenham
Court Road or stations west of it, with at most a date and time before it and an
engineering, track or signalling cause after it. The other is a plain
replacement-bus sentence: it says the buses operate (and may say where) and says
nothing about trains, closure or "no ...", and has no clause word such as "as",
"because", "stops" or "only". At least one sentence must be of the
first shape. Everything else is kept: whole-line closures, any stretch reaching
or crossing east, the eastern branches and Hainault loop, unrecognised stations,
any extra wording, and every strike. The Weaver line is not filtered.

**One card per line.** When two or more road findings carry `line` `central` or
`weaver`, the renderer (`group_line_closures`) merges them, before numbering, so
the stat strip, map pins, side list, meta description and email all count one
card. It is titled "Central line: N planned closures" (or "Weaver line (London
Overground): …") with no place line or status label, apart from "Strike" when
any closure is a strike (that item starts "Strike: "). Each closure is a list
item in start-date order (undated last): the body without its "CENTRAL LINE:",
"WEAVER LINE:" or "LONDON UNDERGROUND:" prefix. Its "Dates:" sentence is left out
only when it gives one date or one range (no ";" list, no "and N more") and the
text already names that start day with its month or a weekday ("26 December",
"Sunday 3"); a range ending more than one day after it starts also stays unless
the text names the end day in the same way. Anything written after that sentence always stays.
Pins and sources are combined. A single closure and bus cards are unchanged.

## Files

- `scripts/report/render_report.py` — entry point; renders the page
- `scripts/report/template.py` — design system (CSS, font links)
- `scripts/report/categories.py` — finding categories (opening/closing/road/event/grazing)
- `scripts/report/png_map.py` — the same map as a static PNG for the Ledger email (standard library only; tests in `scripts/test_png_map.py`)
- `scripts/report/backfill_map_png.py` — redraws that PNG from the pins on a published edition page
- `scripts/report/svg_map.py`, `geo.py`, `places.py` — the "This week on the map" SVG
- `scripts/report/png_icon.py` — dependency-free PNG reader/writer used to shrink an app icon to pin size and inline it
- `scripts/report/jargon_guard.py` — refuses to write a report containing developer jargon
- `scripts/report/map-inventory.js` — counts everything on the map (see below)
- `scripts/test_render_report.py` — unit tests

Business detection (see "Keeping the map's businesses current" above):

- `scripts/user_reports.py` — what people reported from inside the app
- `scripts/osm_business_diff.py` — OpenStreetMap change detection
- `scripts/fsa_business_diff.py` — food-hygiene register cross-check
- `scripts/business_watch.py` — the week-to-week ledger and escalation rules
- `scripts/verification.py` — when each place was last confirmed
- `scripts/data_quality.py` — how good the data is, and which way it moved
- `scripts/find_duplicates.py` — the same place mapped twice
- `scripts/place_matching.py` — shared name/proximity matching
- `scripts/apply_weekly_changeset.py` — applies a changeset to the map data
- `scripts/sync-homepage-counts.js` — keeps the homepage's quoted counts true
- `data/business-watch.json` — the committed watchlist
- `data/verification.json` — the committed confirmation record
- `data/road-closures.json`, `data/forest-events.json`, `data/forest-notices.json`
  — manually-researched road/event/notice entries and source evaluations (see
  "Road closures, events and standing notices" above)
- `scripts/report/structured_findings.py` — turns the three files above into
  report-data.json findings that are still within their own recorded dates
- `scripts/report/tfl_transit_status.py` — upcoming Central line / Weaver line
  planned works and strikes (with dates) plus a bus stop disruption check; no file of its own, `TFL_APP_KEY` optional but recommended
- `scripts/test_*.py` for each of the above — unit tests

Handy while working: `npm run audit:quality` and `npm run audit:duplicates`.

## Who the report is for

A reader interested in Epping Forest, whether or not they use the app. Each
edition leads with useful local news: what happened, where, and why it matters
for a visit. Intros are one or two short sentences; stories keep dates, source
links and genuine uncertainty, without research diaries or maintenance lists.

Write for publication after the accompanying PR merges. Review status stays in
the PR body, never the published page; the jargon guard rejects pending-review
and map-edit proposal wording. A newly discovered established business is a
local find, not evidence of a new opening. The map legend and search description
use “local find” for the historical `opening` category.

The report uses the homepage’s dark-green heading panel beside its longhorn
photo without a caption, on a cream page, with Roboto Slab headings and Public Sans body
text, with the homepage oak brand mark, longhorn photograph and Ledger image
from `assets/home/`. The hero selects from the shared 480, 768, 960, 1280 and
1600px WebP variants using responsive `srcset`/`sizes`, with a JPEG fallback,
intrinsic dimensions and high fetch priority. Published editions and future
reports use the same responsive photo without changing the crop. A split text/photo header stacks on phones. No app CSS or
JavaScript is loaded. Published editions share this design. A high-level opening paragraph inside the green heading panel summarises the
actual findings in one or two brief sentences, including cattle movement and
quiet categories where relevant. Avoid generic introductions and directions to
the rest of the report; no updates included does not mean no disruptions exist. The town list is a quiet
footer. A statistics strip attaches to the bottom of the photo header, showing
food/shop totals, local finds, closure updates, access changes, events and grazing
status when available; it wraps to two columns on phones. The location map follows, then
the individual business, access, event and grazing details; the detailed food breakdown and full app
inventory are omitted so the newsletter stays focused on forest news.
The panel's `<h1>` reads “Epping Forest Ledger, <date>”: the publication name is the small line above the date (the comma is for screen readers and search only). The email edition takes the date alone, since it prints the name itself. A shared edition previews the 1200x630 longhorn card (`spec-marketing.md` section 10).

Nothing about how the report is produced goes on the page: not which sources
the tooling reached, not what it checked or what failed, not how the page is
built. `jargon_guard.py` enforces this — it refuses to write a report whose
visible text mentions files, OSM ids, git/PR/CI, workflows, scripts, APIs,
deployments or rendering. Notes like that belong in the write-up on the
week's proposed change, where the person reviewing it will look.

Published reports are HTML only. A Markdown draft or working notes are never
committed under `reports/` and are never listed by the index or the sitemap.

## Address

The site's official address is `https://www.eppingforestfinds.uk`. The app
advert and its "report a mistake" deep link default to
`https://www.eppingforestfinds.uk/app`; canonical and link-preview addresses
remain under their public report URLs. These addresses are built from
`SITE_BASE` in `render_report.py`.

## Sections that are always there

Page section order: map, Events, Businesses, Road and access, Grazing. Events
come before businesses, and the pin numbers follow that reading order.

Individual editions lead with a small uppercase “Epping Forest Ledger” label
above a large date headline. The longhorn photograph is a supporting thumbnail
(152 × 114px on desktop, 88 × 66px on phones), aligned at the top right beside
the date. The summary spans the full width below the title and photograph,
with statistics beneath it. The archive index keeps its
existing title and layout.

Openings/closures, road & access, and events each render whether or not the
week turned anything up; an empty one says so in plain English
(`EMPTY_SECTION_NOTES`). A missing "Events" heading reads as "nobody looked";
an explicit empty note says no updates are included in this edition, without
claiming there are no events or disruptions.

## Town links

Town names in an edition's readable text link to the town page (`/places/<slug>/`), so a reader can go
from a story to that town. `scripts/report/town_links.py` does this for every new edition, and
`python3 scripts/report/town_links.py reports/*.html` backfills published ones; it only adds `<a>` tags
and running it again changes nothing. After adding a town or alias, rerun
`python3 scripts/report/town_links.py reports/*.html` (a test enforces it).

- Towns are those in `data/towns.json`; "Woodford Green", "South Woodford", "North Chingford" and
  "High Beech"/"High Beach" link to their town.
- Linked: all readable text not listed below, including the intro, card addresses and text, section
  subtitles, the places beside the map, the "Around the forest" line, the about note and the AI note.
  Only the first mention of a town in each paragraph, address or line.
- Not linked: headings and item titles, existing links, figures, the map, controls, and the sign-up
  and app adverts.
- A name is left alone when it belongs to something else: "Forest", "District", "Upland", a road,
  lane, avenue, way, bridge or flats, or any capitalised word after it (venues, businesses,
  organisations). "High Street" and "High Road" are the exception.
- Intro links take the intro's own text colour, so they stay readable on the dark masthead.
- The Ledger email keeps the links in the intro, addresses and notes, made absolute. Card summaries
  are plain text there.

## Cattle on the map

The cattle are drawn with the app's own cow icon in the app's own white map
pin, not a numbered dot — in the map SVG, in the legend, in the list beside the
map, and on the cattle card. Everything else keeps its numbered dot, which is
what the cards refer back to.

The icon is `data/icons/cow.png`, shrunk to `COW_ICON_SIZE_PX` by
`png_icon.py` and written into the page as a `data:` address, carried once by
the page's own `--cow-icon` rule plus once in the map SVG. It is inlined rather
than linked because a report gets read on a phone with no signal, saved for
later and forwarded by email, and a linked image is a broken-image box in all
three. When the icon isn't in the checkout to read (the report's own tests
render against a stand-in folder), the generator falls back to the icon's
address on the site.

## The app advert and the AI note

Both are added by the generator; neither is ever written by hand into
`report-data.json`.

- **The advert** (`render_app_promo`) sits after the week's news, not in the
  masthead — a reader who has just read what is going on in the forest has a
  reason to want the map; someone who has only read the headline does not. It
  explains what the app is and what it does, says the map is free to use with
  no account needed, and links "Open the map" to `/nearby` on the same origin as
  `app_link`. It describes saved cattle locations honestly when offline.
- **The mailing-list invitation** comes after the news and map, before the app
  advert. It offers standalone forest updates and uses the existing homepage
  signup.
- **The AI note** (`render_ai_note`) is the last thing on the page: the report
  is researched and written by AI, it can be wrong, and here is how to say so.
  Its link is a deep link into the app's own report-a-problem screen
  (`<app_link>#report=<which report>`), so a reader lands on the form with the
  week already filled in. See "URL hash / navigation state" in `spec.md`.

## Search visibility

Each report carries a title naming its week, a meta description built from
that week's own findings (so no two reports read as boilerplate), a canonical
address, Open Graph / Twitter tags and `NewsArticle` structured data. Towns the
description has no room to name are counted in words at the end of the list
(for example "Chigwell, and four other towns"). The site
sitemap and `robots.txt` are generated by `scripts/generate-sitemap.js` — see
"Search Visibility" in `spec.md`.

`scripts/generate-reports-index.js` lists only published web pages (`.html`),
titles each weekly ledger by the week it covers rather than its file name, and
is indexable. Both generators run from `npm run build`.

**A finding's business name links to its own `/find/<slug>/` page**
(`spec-marketing.md` § 6.7) when `scripts/report/business_links.py` can
resolve it unambiguously against `data/business-slugs.json`: a unique
name match (ignoring case, punctuation and accents, so "Caffe" matches
"Caffè") links immediately; a name shared by more than one branch
(a chain) only links when the finding's own `lat`/`lon` sits within 75m of
exactly one candidate branch. Anything still ambiguous, or with no
coordinate to break the tie, is rendered as plain text — a wrong link to
the wrong branch would be worse than no link at all, so this never guesses.

`render_card` (`scripts/report/render_report.py`) applies this to every
finding's title, not only business openings/closings, so a road or event
finding that happens to name a resolvable place links too.

**Subcategory icon before the title.** A business opening/closing card whose
name resolves (same rule as the link) shows its app subcategory's icon
(`INVENTORY_ICON_SOURCES`, inlined); event cards show the events icon. A
finding's `subcategory` overrides this (unknown keys: no icon), and a card
with a `line` shows the line icon instead. Notices (facility/access/works)
and road closures have no app subcategory, so they get no icon (known gap).

The listing wears the homepage's look (palette, Roboto Slab and Public Sans, cards)
with its styles inlined (and the two self-hosted `@font-face` rules), loading only the oak leaf and Ledger icon from
`assets/home/` (including the shaded `ledger.png`) and nothing from the app. It has the homepage's brand header
(linking to `/`, with a "Get updates" link to `/#signup`), a cream text-and-photo hero using the homepage longhorn image
with the "Field notes · Published weekly" eyebrow, then **Every edition**: one
white card of rows, each reading "Epping Forest Ledger" over the week's date,
newest first with a **Latest** badge on the top row. Editions are ordered by
the week in their file name, not file modification time, because a fresh
checkout gives every file the same mtime. Rows show no file type, size or
modification date. A tinted note repeats the "written automatically" caveat
beside an "Open the Epping Forest map →" button, then the homepage footer. It
is light only, like the homepage, and fits a 390px phone without sideways
scrolling.

`test/e2e/31-public-snapshots.spec.js` visually covers the archive index and a
published edition on desktop and mobile. `test/e2e/32-public-nojs-snapshots.spec.js`
adds desktop no-JavaScript baselines for both server-rendered surfaces.

## Ledger email

A new Ledger edition is emailed to the Brevo Ledger list (`BREVO_LIST_ID`, not the beta waiting list:
`spec-marketing.md` section 9) automatically when it is merged. No issue and
no manual step is involved. `.github/workflows/ledger-email.yml` runs `scripts/ledger-brevo-send.js` on
a push to `main` that touches `reports/epping-forest-ledger-*.html`, or by hand with an optional `edition` input
(`YYYY-MM-DD`, validated). Left blank (the default), the script sends the newest valid edition in
`reports/` (file names strictly matching `epping-forest-ledger-YYYY-MM-DD.html` with a real calendar date)
and logs which one it chose; with no edition files it fails with a clear error. A non-blank malformed value
still fails. Gate, live wait and dedupe apply unchanged.

- **Added files only.** The workflow diffs the push with `git diff --name-status` and only `A` lines (the diff runs with `--no-renames`, so a moved file is a delete plus an add, never an `R` line;
  an `R` line never sends)
  whose names strictly match `reports/epping-forest-ledger-YYYY-MM-DD.html` (a real calendar date) send.
  Edits and deletions never send. A null or all-zero before-SHA (a new branch) is a no-op.
- **Gate.** Sends happen only when the repository variable `LEDGER_EMAIL_ENABLED` is exactly `true`. Any
  other value (unset, `false`, `TRUE`, `1`) is a dry run: the edition is logged and no Brevo call is made.
- **Live wait.** The script polls the public edition URL every 30 seconds for up to 10 minutes and sends
  only once it returns 200, so subscribers never get a link to a page that is not deployed yet. An edition
  that never goes live fails the run and the failure names it; no campaign is created.
- **Exact-name dedupe.** The campaign is named `Epping Forest Ledger YYYY-MM-DD`. Before creating one the
  script reads the Brevo campaign list and skips the edition if a campaign with exactly that name exists
  in a non-draft status (sent, sending, queued...). If any campaign with that name is not a draft, the edition is skipped even when a draft with the same
  name is also listed. Only when every match is a draft is the first draft, left by a run whose send
  failed, sent by its id rather than skipped or re-created. Reruns and manual dispatches therefore
  never double-send. The list is read with only `limit` and `offset`, so no status filter hides a campaign. A
  campaign with a different name does not block. If the list cannot be read, nothing is sent.
- **Send.** One campaign is created to the list `BREVO_LIST_ID` from `BREVO_SENDER_EMAIL` /
  `BREVO_SENDER_NAME`, with subject `Epping Forest Ledger: D Month YYYY`, then sent immediately with
  `sendNow`. The body is the whole edition (see "Email body"); the subject and fallback copy are marked
  for owner review.
- **Email body.** The email is a concise summary that links to the full edition, in one fixed format.
  `scripts/ledger-email-body.js` reads the committed edition page
  (`reports/epping-forest-ledger-YYYY-MM-DD.html` in the checkout; the structured report data is never
  committed, so the page is the source) and lays it out as email-safe HTML: one 600px column of tables,
  every style inline, no `<style>`, SVG, `data:` URIs, scripts or CSS variables, light colours set
  explicitly on every block so dark-mode clients stay readable, absolute `https` links only, alt text on
  every image. In order it has: the headline and intro, the stat strip, a prominent "Read the full Ledger"
  button, the map image with its caption and link (no list of the map's places under it: the cards are the one
  listing), every section with every card in reading order (events, "This week" then "Coming up", then shops and pubs,
  then road and access, then grazing cattle; this is the page order, and older pages that list shops first are still
  emailed events first), the AI note, a second "Read the full Ledger" button and the single `{{ unsubscribe }}` link.
  There is no "Take the forest with you" section or early-access link and no Sources list in the email: subscribers
  have signed up already, and the full Ledger has both. Card chip numbers come from the edition page, so they follow
  reading order and match the map pins. Each card is its headline, its place line and a
  lead of at most two whole sentences (the first sentence is always kept; the second is dropped if the two
  together pass 300 characters), never the full text. A grouped closures card instead lists every closure's
  first sentence, plus its "Dates:" sentence if the card shows one; without one, the sentences run on
  until one names a date, so every listed closure is dated whenever its text or dates give one. Headlines, section titles and "Read more" links go to
  the section's anchor (`#road`, `#event`, ...) on the edition page; cards have no anchors of their own.
  The empty "Nothing to report" card has no link. Per-card source links are not repeated; sources and the full
  text are on the edition page. If the file cannot be read or has none of the expected
  sections the short intro-and-link email is sent instead, never a failure.
- **Map image.** The map in the email is a hosted PNG, `reports/epping-forest-ledger-YYYY-MM-DD-map.png`,
  linked by absolute URL (inline SVG cannot be emailed). It is drawn at 3x (about 1440px wide) so it stays sharp on
  2x phones; pin numbers follow reading order (events "This week" then "Coming up", then businesses, road, grazing)
  and match the page. `render_report.py` writes it beside the edition
  page using `scripts/report/png_map.py`, which draws the forest outline, towns and numbered pins with the
  standard library only (no imaging dependency; text is set in Liberation Sans, committed under
  `assets/fonts/` with its OFL licence and read by `scripts/report/ttf_glyphs.py`). Town labels move to the
  first free side of their dot and pins are nudged apart until no two pin discs touch (at most 14 map units from their point, with a short
  leader, and always inside the search area), so labels and pins do not cover each other, and label text is kerned, and the weekly Ledger commits it with the page. When the
  PNG is in the checkout the script also waits for its public URL to return 200 before sending (same
  interval and timeout as the page). Editions published before the PNG existed (for example 2026-11-28)
  have none: the email then omits the image and keeps the full text and the "Read online" link.
  `python3 scripts/report/backfill_map_png.py reports/epping-forest-ledger-YYYY-MM-DD.html` draws the
  picture for such an edition from the pins on its own page (same drawing code, so it matches the page's
  map); 2026-11-28, the newest edition when this was added, was backfilled. Older editions already sent are not.
- **Size cap.** Gmail clips messages near 102KB, so the HTML is kept under `EMAIL_SIZE_CAP` (90,000
  bytes). The concise format is about 25-45KB for every current edition. If an edition ever passed the
  cap, reductions are applied in this fixed order until it fits: headlines only (no leads); then also no
  stat strip; then also no AI note; then only the first N
  cards of each section (the largest N that fits; the event "This week" / "Coming up" subgroup headings
  are kept unless no card is left under them); and as a final guard no section sub text. Section titles and their links, both "Read the full
  Ledger" buttons, the map image and the unsubscribe link are never dropped. The cap is guaranteed for any
  realistic edition and best-effort beyond that (an edition whose section titles alone exceed it would
  still be sent oversize).
- **Safety of extracted text.** Edition text is reduced to plain text plus `https` links. Any non-https
  link (`javascript:`, `data:`, `http:`) is dropped and its label kept as text. Brevo would render
  `{{ ... }}` and `{% ... %}`, so whole template blocks and stray delimiter pairs (`{{`, `{%`, `%}`, `}}`)
  are removed from everything taken from the edition, including when tags sit between the two characters
  (`{<b></b>{ x }}`), control characters (including NUL) are stripped from edition text so the internal unsubscribe placeholder cannot be forged, and again over the finished HTML before the hard-coded `{{ unsubscribe }}` is
  added; that is the only template tag in the email. If the placeholder is not present exactly once, no body is built and the short intro-and-link email is sent instead. Single braces and a lone `%` ("100% off") are
  ordinary text and survive. Sentence leads do not end at the abbreviations St., Rd., Dr., Mt., Ave., Mr.,
  Mrs. or No.; the accepted trade-off is that a sentence that really ends in "No." merges with the next
  one. The splitter only ends a sentence at a full stop followed by a space, so times such as "5.30pm" and
  addresses such as "tfl.gov.uk" no longer cut a lead short. The first version of the splitter did cut
  them (leads in the 2026-10-31, 2026-11-19, 2026-11-21 and 2026-11-22 editions began mid-sentence); this
  is corrected, and the edition pages themselves were never affected.
- **Map wait failure.** If the map PNG exists but its public URL does not return 200 within the wait, the
  run logs that the map is omitted and sends the email without the image. Only the edition page failing to
  go live fails the edition.
- **Concurrency.** All runs share one concurrency group (`ledger-send`) and are never cancelled, so runs
  serialise and each run's dedupe sees the campaign an earlier run created; a push and a manual dispatch
  for the same edition cannot both send. The trade-off is that GitHub keeps only one pending run per group,
  so if two runs queue behind a running one the older pending run is replaced and that edition needs a
  manual dispatch; this is rare (a new edition merged while another is still waiting for its page to go live). Editions in one run are
  isolated: one failing does not stop the others, and the run then fails naming only the failed ones.
- **Secrets.** `BREVO_API_KEY` is a secret; the other values are repository variables. Logs and errors
  carry HTTP status codes only, never the key, an address or Brevo's response text. The workflow has
  `contents: read` and no issues permission.

Unverified against a live Brevo account: that an unfiltered campaign list returns every status, and that
`{{ unsubscribe }}` is the right unsubscribe tag. See the comments in `scripts/ledger-brevo-send.js`.

## Inventory utilities

The newsletter shows a compact statistics strip; its food/shop total is read
from the food dataset when rendering. Historical editions retain their original
totals. Local finds are not labelled as confirmed new openings.
`scripts/report/map-inventory.js` remains available for the homepage and other
count consumers. It reconciles explicitly linked OSM/curated records before counting and classifies places using the app’s own filter rules; the
newsletter renderer does not load the full inventory to publish a report.

## Fonts

The ledger reports, the `/reports` index and the community tree report load no third-party
font host (no `fonts.googleapis.com` or `fonts.gstatic.com`, so nothing render-blocks and the
pages read offline). Headings use Roboto Slab (then the Times-metric `Roboto Slab Fallback`, then
Georgia) and body copy uses Public Sans, from the same self-hosted variable woff2 files the
marketing pages use (`/assets/home/fonts/`), declared with `@font-face` and `font-display: swap`
inside each generated page and preloaded. Numbers and addresses that were set in JetBrains Mono now
use the system monospace stack. Reports published before this change keep their Google Fonts
links permanently: the weekly pipeline renders only the new edition, and a published report is never
re-rendered. The italic `.eyebrow` and `.report-label`
styles use Roboto Slab's synthesised italic, because only the upright file is self-hosted.
