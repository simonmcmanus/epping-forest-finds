#!/usr/bin/env python3
"""
Renders the weekly Epping Forest report from a small, structured JSON file
instead of an LLM hand-authoring ~700 lines of HTML (including a giant SVG
map path) from scratch every run. The research and writing still needs a
person or an LLM -- this script only owns turning that content into the
finished page: the map, the stats, the layout and the design system.

Usage:
    python3 scripts/report/render_report.py <report-data.json> [output-path]

If output-path is omitted, writes to
reports/epping-forest-ledger-<report-data date>.html.

See report-data.schema.md (next to this file) for the input format.
"""
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
    from scripts.report import business_links, places, png_icon, png_map, svg_map, template, town_links  # noqa: E402
    from scripts.report.categories import CATEGORY_STYLES, style_for  # noqa: E402
    from scripts.report.jargon_guard import assert_reader_friendly  # noqa: E402
    from scripts.report.text_utils import oxford_comma_join, pluralize_label  # noqa: E402
else:
    from . import business_links, places, png_icon, png_map, svg_map, template, town_links
    from .categories import CATEGORY_STYLES, style_for
    from .jargon_guard import assert_reader_friendly
    from .text_utils import oxford_comma_join, pluralize_label

# Loaded once per render, not per card -- data/business-slugs.json holds 1,500+ entries.
# Resolved on first use, not at import: loading needs the forest outline (it raises without it), and importing this
# module for anything else must not.
_BUSINESS_LINKS = None


def _business_links():
    global _BUSINESS_LINKS
    if _BUSINESS_LINKS is None:
        _BUSINESS_LINKS = business_links.load()
    return _BUSINESS_LINKS

SITE_BASE = "https://www.eppingforestfinds.uk"
DEFAULT_APP_LINK = SITE_BASE + "/app"
LOGO_URL = SITE_BASE + "/data/icons/icon-512.png"
SOCIAL_IMAGE_URL = SITE_BASE + "/assets/home/epping-longhorns-social.jpg"
SOCIAL_IMAGE_ALT = "GPS-collared English Longhorn cattle grazing in Epping Forest."

# The cattle on the report's map are drawn with the app's own cow icon, shrunk
# to pin size and written into the page itself rather than linked. A report is
# read on a phone with no signal, saved for later and forwarded by email, and a
# linked image turns into a broken-image box in all three.
COW_ICON_SOURCE = Path("data") / "icons" / "cow.png"
COW_ICON_SIZE_PX = 64
# Used only when the icon isn't there to read (the report's own tests render
# against a stand-in folder holding just the map data).
COW_ICON_FALLBACK_URL = SITE_BASE + "/data/icons/cow.png"
INVENTORY_ICON_SOURCES = {
    "nature": Path("data") / "icons" / "nature.png",
    "food": Path("data") / "icons" / "food.png",
    "transport": Path("data") / "icons" / "bus.png",
    "history": Path("data") / "icons" / "history.png",
    "locations": Path("data") / "icons" / "pin.png",
    "stories": Path("data") / "icons" / "stories.png",
    "always": Path("data") / "icons" / "gate.png",
    "trees": Path("data") / "icons" / "tree.png",
    "ponds_streams": Path("data") / "icons" / "ponds.png",
    "pubs": Path("data") / "icons" / "beer.png",
    "restaurants": Path("data") / "icons" / "restaurant.png",
    "cafes": Path("data") / "icons" / "cafe.png",
    "shops": Path("data") / "icons" / "shop.png",
    "bus": Path("data") / "icons" / "bus.png",
    "underground": Path("data") / "icons" / "underground.png",
    "national_rail": Path("data") / "icons" / "national-rail.png",
    "parking": Path("data") / "icons" / "landmark-parking.png",
    "historic": Path("data") / "icons" / "historic.png",
    "plaques": Path("data") / "icons" / "blue-plaques.png",
    "monuments": Path("data") / "icons" / "landmark-monument.png",
    "ww2": Path("data") / "icons" / "wwII.png",
    "churches": Path("data") / "icons" / "church.png",
    "education": Path("data") / "icons" / "education.png",
    "medicine": Path("data") / "icons" / "medicine.png",
    "campsites": Path("data") / "icons" / "campsite.png",
    "courts": Path("data") / "icons" / "landmark-museum.png",
    "gyms": Path("data") / "icons" / "walking-large.png",
    "leisure": Path("data") / "icons" / "landmark-picnic.png",
    "legends": Path("data") / "icons" / "ghost.png",
    "literature": Path("data") / "icons" / "literature.png",
    "film_tv": Path("data") / "icons" / "film.png",
    "art": Path("data") / "icons" / "art.png",
    "events": Path("data") / "icons" / "event.png",
}
REPO_ROOT = Path(__file__).resolve().parent.parent.parent
INVENTORY_ICON_SIZE_PX = 64
DEFAULT_ABOUT_NOTE = (
    "A snapshot of the forest and its neighbouring towns at the date above. "
    "Check organisers’ latest details before setting out."
)
AI_DISCLAIMER = (
    "Researched and written automatically by AI, which can get things wrong. "
    "Check the linked sources for details before making a special trip."
)

SECTION_TITLES = {
    "business": ("Shops, cafés, restaurants & pubs", "Local finds and changes around the forest."),
    "road": ("Road closures & access", "Things that might affect getting around the forest."),
    "event": ("Events in the forest", "What's on this week, and what's coming up over the next two months."),
}

# Sections that always appear, even with nothing to report, each with the line
# shown when the week turned up nothing. A missing section reads as "we forgot
# to look"; an explicit "nothing this week" reads as "we looked".
EMPTY_SECTION_NOTES = {
    "business": ("Nothing to report this week", "No business updates are included in this edition."),
    "road": ("No closures to report this week", "No new access updates are included in this edition. Check local travel notices before setting out."),
    "event": ("No events listed this week", "No events are included in this edition. Check organisers’ listings for upcoming dates."),
}

# Anchor names in the published page. Kept as they were so links people have
# already shared into a past report still land in the right place.
SECTION_IDS = {"business": "businesses", "road": "road", "event": "event"}

BUSINESS_CATEGORIES = {"opening", "closing"}


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_map_inventory(repo_root):
    """Counts of everything the app can draw, grouped the way the app's own
    Filter screen groups them.

    Delegated to scripts/report/map-inventory.js because a place's group is
    decided by the app's classification rules, which are written in
    JavaScript and shared with the app itself. Re-stating those rules here
    would let the report's numbers drift away from what the map shows -- the
    exact problem this section exists to fix.
    """
    script = Path(__file__).resolve().parent / "map-inventory.js"
    result = subprocess.run(
        ["node", str(script), "--root", str(repo_root)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)


def compute_food_stats(food_geojson):
    """Turns the raw food/shop map data into a plain-English count line,
    e.g. "687 places to eat, drink and shop, including 211 restaurants, ..."
    Computed here so the report-data JSON never has to carry (and risk
    getting out of sync with) point counts by hand."""
    features = food_geojson.get("features", [])
    counts = {}
    for feature in features:
        props = feature.get("properties") or {}
        label = props.get("categoryLabel") or props.get("category") or "Other"
        counts[label] = counts.get(label, 0) + 1
    ordered = sorted(counts.items(), key=lambda kv: kv[1], reverse=True)
    return {"total": len(features), "by_label": ordered}


def food_stats_sentence(stats):
    if not stats["total"]:
        return ""
    parts = []
    for label, count in stats["by_label"]:
        word = label if count == 1 else pluralize_label(label)
        parts.append(f"{count} {word.lower()}")
    return (
        f"There are currently {stats['total']} places to eat, drink and shop around the "
        f"forest, including {oxford_comma_join(parts)}."
    )


def escape(value):
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


# Lines whose planned closures share one card, and the name that card's title uses.
GROUPED_LINES = {"central": "Central line", "weaver": "Weaver line (London Overground)"}

LINE_PREFIX = re.compile(r"^\s*(?:CENTRAL LINE|WEAVER LINE|LONDON UNDERGROUND):\s*")
# The sentence tfl_transit_status.describe_dates writes into a body: dates or ranges, "; " between them,
# then perhaps "; and N more". Only that sentence matches, so words after it are never taken with it.
_DAY = r"\d{1,2} [A-Z][a-z]{2} \d{4}"
_PERIOD = rf"{_DAY}(?: to {_DAY})?"
DATES_SENTENCE = re.compile(rf"\s*\bDates: (?P<periods>{_PERIOD}(?:; {_PERIOD})*)(?P<more>; and \d+ more)?\.")
FIRST_DATE = re.compile(rf"\bDates: (?P<first>{_DAY})")
MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)


def _closure_start(finding):
    """The first date in the body's "Dates:" sentence; undated closures go last."""
    match = FIRST_DATE.search(finding.get("body", ""))
    if match:
        try:
            return datetime.strptime(match.group("first"), "%d %b %Y")
        except ValueError:
            pass
    return datetime.max


def _period_end(period):
    """The last day of one date or range; None if it is not a real date."""
    try:
        return datetime.strptime(period.split(" to ")[-1], "%d %b %Y")
    except ValueError:
        return None


def _names_day(text, date):
    """True if the text names this day number with its month ("26 December") or a weekday ("Sunday 3")."""
    month = MONTHS[date.month - 1]
    names = rf"(?:{month}|{month[:3]}{'|Sept' if month == 'September' else ''})"
    others = "|".join(m for m in MONTHS if m != month)
    day = rf"{date.day}(?:st|nd|rd|th)?"
    return bool(re.search(
        rf"\b{day} (?:of )?{names}\b|\b{names} {day}\b"
        rf"|\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day {day}\b(?! (?:{others})\b)",
        text,
    ))


def _closure_text(finding):
    text = LINE_PREFIX.sub("", finding.get("body", ""), count=1).strip()
    dates = DATES_SENTENCE.search(text)
    # The sentence goes only when it says no more than one date or range that the text already names:
    # its start day, and its end day too unless it ends the next day (an overnight closure).
    if dates and not dates["more"] and ";" not in dates["periods"]:
        rest = (text[:dates.start()] + text[dates.end():]).strip()
        start = _closure_start(finding)
        end = _period_end(dates["periods"])
        if (start != datetime.max and end and _names_day(rest, start)
                and ((end - start).days <= 1 or _names_day(rest, end))):
            text = rest
    return f"Strike: {text}" if finding.get("status_label") == "Strike" else text


def _grouped_card(line, items):
    items = sorted(items, key=_closure_start)
    points, sources = [], []
    for item in items:
        own = [{"lon": item["lon"], "lat": item["lat"]}] if item.get("lon") is not None and item.get("lat") is not None else []
        listed = item.get("points")
        for point in own + (listed if isinstance(listed, list) else []):
            if point not in points:
                points.append(point)
        for source in item.get("sources") or []:
            if source.get("url") not in [s.get("url") for s in sources]:
                sources.append(source)
    card = {
        "category": "road",
        "title": f"{GROUPED_LINES[line]}: {len(items)} planned closures",
        "line": line,
        "closures": [_closure_text(item) for item in items],
        "sources": sources,
    }
    if points:
        card["points"] = points
    if any(item.get("status_label") == "Strike" for item in items):
        card["status_label"] = "Strike"
    return card


def group_line_closures(findings):
    """One card for each grouped line with two or more road findings, in the place of its first."""
    groups = {}
    for f in findings:
        if f.get("category") == "road" and f.get("line") in GROUPED_LINES:
            groups.setdefault(f["line"], []).append(f)
    result, done = [], set()
    for f in findings:
        line = f.get("line") if f.get("category") == "road" else None
        if len(groups.get(line, [])) < 2:
            result.append(f)
        elif line not in done:
            done.add(line)
            result.append(_grouped_card(line, groups[line]))
    return result


def normalize_findings(report_data):
    """Returns (findings, grazing_finding_or_None) with sequential map
    numbers assigned in the order the page and email display them: events
    ("This week" before "Coming up"), then businesses, then road/access, then
    the grazing update last (only if it changed and has a
    location worth pinning)."""
    raw = list(report_data.get("findings", []))
    grazing = report_data.get("grazing")

    subgroup_order = {key: i for i, (key, _) in enumerate(EVENT_SUBGROUPS)}

    def reading_order(f):
        category = f.get("category")
        if category == "event":
            # An event with no (or an unknown) "when" shows under "This week".
            return (0, subgroup_order.get(f.get("when"), 0))
        return ({"opening": 1, "closing": 1, "road": 2, "grazing": 3}.get(category, 9), 0)

    raw.sort(key=reading_order)
    raw = group_line_closures(raw)

    grazing_finding = None
    if grazing and grazing.get("moved") and grazing.get("lon") is not None and grazing.get("lat") is not None:
        grazing_finding = {
            "category": "grazing",
            "title": "Where the cattle are grazing",
            "place": grazing.get("place", ""),
            "status_label": "Moved this week",
            "body": grazing.get("body", ""),
            "lon": grazing.get("lon"),
            "lat": grazing.get("lat"),
            "sources": grazing.get("sources", []),
        }
        raw.append(grazing_finding)

    numbered = []
    n = 1
    for finding in raw:
        item = dict(finding)
        item["number"] = n
        numbered.append(item)
        n += 1

    return numbered, grazing_finding


def render_stat_strip(findings, food_total, grazing):
    def count(category):
        return sum(1 for f in findings if f.get("category") == category)

    stats = [
        # Deliberately specific: this is the food/drink/shop dataset only,
        # not everything on the map. The whole-map total lives in the
        # "What's on the map" section below.
        (str(food_total), "Places to eat, drink & shop"),
        (str(count("opening")), "Local finds", "good"),
        (str(count("closing")), "Closure updates", "critical"),
        (str(count("road")), "Road & access changes", "warning"),
        (str(count("event")), "Upcoming events", "event"),
    ]
    if grazing is not None:
        moved = grazing.get("moved")
        stats.append((("Moved" if moved else "Unchanged"), "Cattle grazing area", "grazing" if moved else None))

    cells = []
    for stat in stats:
        value, label = stat[0], stat[1]
        css_class = stat[2] if len(stat) > 2 and stat[2] else None
        class_attr = f' {css_class}' if css_class else ""
        cells.append(f'<div class="stat"><div class="n mono{class_attr}">{escape(value)}</div><div class="lbl">{escape(label)}</div></div>')
    strip_class = "stat-strip cols-6" if len(stats) == 6 else "stat-strip"
    return f'<div class="{strip_class}">{"".join(cells)}</div>'


def inventory_icon_uri(repo_root, key):
    source = INVENTORY_ICON_SOURCES.get(key)
    if source is None:
        return ""
    icon = Path(repo_root) / source if repo_root else None
    if icon and icon.exists():
        return png_icon.icon_data_uri(icon, INVENTORY_ICON_SIZE_PX)
    return f'{SITE_BASE}/{source.as_posix()}'


def render_inventory_section(inventory, repo_root=None):
    """The running "what's on the map" total and its breakdown.

    Every number here comes from the map data itself, so the breakdown always
    adds up to the headline total and always matches what someone filtering in
    the app would actually see.
    """
    if not inventory or not inventory.get("total"):
        return ""

    def fmt(n):
        return f"{n:,}"

    group_blocks = []
    for group in inventory.get("groups", []):
        icon = inventory_icon_uri(repo_root, group.get("key"))
        icon_html = f'<img class="inventory-icon" src="{icon}" alt="">' if icon else ""
        rows = ""
        for sub in group.get("subfilters", []):
            sub_icon = inventory_icon_uri(repo_root, sub.get("key"))
            sub_icon_html = f'<img class="inventory-subicon" src="{sub_icon}" alt="">' if sub_icon else ""
            rows += (
                f'<li><span>{sub_icon_html}{escape(sub["label"])}</span>'
                f'<span class="c">{fmt(sub["count"])}</span></li>'
            )
        group_blocks.append(
            '<div class="inventory-group">'
            f'<div class="grp"><span>{icon_html}{escape(group["label"])}</span>'
            f'<span class="c">{fmt(group["count"])}</span></div>'
            f'<ul>{rows}</ul></div>'
        )

    always = inventory.get("alwaysShown") or {}
    if always.get("count"):
        icon = inventory_icon_uri(repo_root, "always")
        icon_html = f'<img class="inventory-icon" src="{icon}" alt="">' if icon else ""
        group_blocks.append(
            '<div class="inventory-group full">'
            f'<div class="grp"><span>{icon_html}{escape(always["label"])}</span>'
            f'<span class="c">{fmt(always["count"])}</span></div>'
            '<ul><li><span>Always shown, whatever you have filtered</span></li></ul>'
            '</div>'
        )

    groups_html = "".join(group_blocks)
    return (
        '<section>\n'
        '  <h2 class="section-title">What\'s on the map</h2>\n'
        '  <p class="section-sub">Everything the app can show you, counted and grouped '
        'exactly the way the app\'s own filters group it.</p>\n'
        '  <div class="inventory-card">\n'
        '    <div class="inventory-head">\n'
        f'      <span class="n">{fmt(inventory["total"])}</span>\n'
        '      <span class="lbl">things you can find on the map today</span>\n'
        '    </div>\n'
        f'    <div class="inventory-groups">{groups_html}</div>\n'
        '  </div>\n'
        '  <p class="section-sub" style="margin-top:14px;">The forest\'s grazing cattle are '
        'tracked live rather than stored with the map, so they are not part of this count. '
        'Neither are the roads, paths and water drawn underneath everything else.</p>\n'
        '</section>\n'
    )


def render_sources_line(sources):
    if not sources:
        return ""
    links = ", ".join(f'<a href="{escape(s["url"])}">{escape(s["label"])}</a>' for s in sources if s.get("url"))
    if not links:
        return ""
    label = "Source" if len(sources) == 1 else "Sources"
    return f'<p class="src">{label}: {links}</p>'


def is_pinned(finding, projection=None):
    """One rule for chip, count, side list and drawn pins: the finding has a
    spot on the map `projection` (the default map when None)."""
    return bool(svg_map.located_points(finding, projection))


# Small decorative marks beside a transport card's title; the title itself
# names the line. Central and Weaver are roundels (ring and bar) on a white
# disc so the ring never blends into the coloured pin chip beside it, the
# Elizabeth line is a solid purple tile with a white stripe, buses a red bus.
# The rail roundel colours are TfL brand colours and are intentionally not
# report tokens; the bus takes --status-critical via currentColor (.line-bus).
LINE_ICONS = {
    "central": (
        '<svg viewBox="0 0 24 24" width="22" height="22" focusable="false">'
        '<circle cx="12" cy="12" r="11.4" fill="#fff" stroke="currentColor" stroke-opacity=".35" stroke-width="1"/>'
        '<circle cx="12" cy="12" r="8.2" fill="none" stroke="#E32017" stroke-width="3.2"/>'
        '<rect x="2" y="9.6" width="20" height="4.8" fill="#0019A8"/></svg>'
    ),
    "elizabeth": (
        '<svg viewBox="0 0 24 24" width="22" height="22" focusable="false">'
        '<rect x="2" y="2" width="20" height="20" rx="5" fill="#6950A1"/>'
        '<rect x="5.5" y="10" width="13" height="4" rx="1" fill="#fff"/></svg>'
    ),
    "weaver": (
        '<svg viewBox="0 0 24 24" width="22" height="22" focusable="false">'
        '<circle cx="12" cy="12" r="11.4" fill="#fff" stroke="currentColor" stroke-opacity=".35" stroke-width="1"/>'
        '<circle cx="12" cy="12" r="8.2" fill="none" stroke="#EE7C0E" stroke-width="3.2"/>'
        '<rect x="2" y="9.6" width="20" height="4.8" fill="#0019A8"/></svg>'
    ),
    "bus": (
        '<svg viewBox="0 0 24 24" width="22" height="22" focusable="false">'
        '<rect x="3.5" y="3" width="17" height="15" rx="3" fill="currentColor"/>'
        '<rect x="6" y="6" width="12" height="5" rx="1" fill="#fff"/>'
        '<circle cx="8" cy="15" r="1.4" fill="#fff"/><circle cx="16" cy="15" r="1.4" fill="#fff"/>'
        '<rect x="5.5" y="18" width="3" height="3" fill="currentColor"/><rect x="15.5" y="18" width="3" height="3" fill="currentColor"/></svg>'
    ),
}


def line_icon_html(line):
    icon = LINE_ICONS.get(line) if isinstance(line, str) else None
    if not icon:
        return ""
    return f'<span class="line-icon line-{line}" aria-hidden="true">{icon}</span>'


def subcategory_key(finding):
    """The app subcategory a card's icon comes from, or None. An explicit
    "subcategory" wins (only keys with a known icon count); otherwise events
    default to "events" and openings/closings resolve their business by the
    same rule as the link. Notices and road closures have none."""
    explicit = finding.get("subcategory")
    if explicit is not None:
        return explicit if isinstance(explicit, str) and explicit in INVENTORY_ICON_SOURCES else None
    category = finding.get("category")
    if category == "event":
        return "events"
    if category in BUSINESS_CATEGORIES:
        key = _business_links().subcategory_for(finding.get("title"), finding.get("lat"), finding.get("lon"))
        return key if key in INVENTORY_ICON_SOURCES else None
    return None


def subcategory_icon_html(finding):
    if finding.get("line"):
        return ""
    key = subcategory_key(finding)
    uri = inventory_icon_uri(REPO_ROOT, key) if key else ""
    return f'<img class="card-subicon" src="{uri}" alt="">' if uri else ""


def render_card(finding):
    style = style_for(finding.get("category"))
    css_class = style["css_class"]
    if not is_pinned(finding):
        chip = ""
    elif finding.get("category") == "grazing":
        chip = cow_marker_html("pin-chip")
    else:
        chip = f'<span class="pin-chip {css_class}">{finding["number"]}</span>'
    status = finding.get("status_label")
    status_html = f'<span class="status-label {css_class}">{escape(status)}</span>' if status else ""
    place_html = f'<p class="addr">{escape(finding["place"])}</p>' if finding.get("place") else ""
    body_html = f'<p>{escape(finding.get("body", ""))}</p>' if finding.get("body") else ""
    if finding.get("closures"):
        items = "".join(f"<li>{escape(text)}</li>" for text in finding["closures"])
        body_html = f'<ul class="closures">{items}</ul>'
    sources_html = render_sources_line(finding.get("sources"))
    title = escape(finding.get("title", ""))
    # Links a business mention to its own /find/<slug>/ page wherever the name resolves
    # unambiguously (business_links.py) -- the same link a map tap or a category listing gives it.
    link_url = business_links_url(finding)
    title_html = f'<a href="{escape(link_url)}">{title}</a>' if link_url else title
    return (
        f'<div class="card {css_class}">'
        f'<div class="card-head">{chip}{line_icon_html(finding.get("line"))}{subcategory_icon_html(finding)}<h3>{title_html}</h3>{status_html}</div>'
        f'{place_html}{body_html}{sources_html}'
        f'</div>'
    )


def business_links_url(finding):
    return _business_links().url_for(finding.get("title"), finding.get("lat"), finding.get("lon"))


def render_empty_card(section_key):
    heading, body = EMPTY_SECTION_NOTES[section_key]
    return (
        '<div class="card empty">'
        f'<div class="card-head"><h3>{escape(heading)}</h3></div>'
        f'<p>{escape(body)}</p></div>'
    )



# Events carry an optional "when" field ("week" or "month") saying which
# subgroup they belong under. Absent (older or hand-written entries with no
# opinion on it) defaults to "week" -- today's flat-list behaviour.
EVENT_SUBGROUPS = [("week", "This week"), ("month", "Coming up in the next two months")]


def render_event_body(items):
    """Events split into "This week" / "Coming up in the next two months", so a
    reader can tell the two apart instead of the whole planning window reading as
    "this week". A subgroup heading is only shown when it has something in
    it; an event with no "when" opinion defaults into "This week"."""
    groups = {key: [] for key, _ in EVENT_SUBGROUPS}
    for item in items:
        when = item.get("when")
        groups[when if when in groups else "week"].append(item)

    blocks = []
    for key, heading in EVENT_SUBGROUPS:
        group_items = groups.get(key, [])
        if not group_items:
            continue
        cards = "".join(render_card(f) for f in group_items)
        blocks.append(
            f'<h3 class="event-subgroup-title">{escape(heading)}</h3>'
            f'<div class="cards">{cards}</div>'
        )
    return "".join(blocks)


def render_section(section_key, items):
    """A report section. Always rendered, even with nothing in it -- a reader
    who sees no "Events" heading at all can't tell whether the forest was
    quiet or whether nobody looked."""
    title, subtitle = SECTION_TITLES[section_key]
    if not items:
        body = f'<div class="cards">{render_empty_card(section_key)}</div>'
    elif section_key == "event":
        body = render_event_body(items)
    else:
        body = f'<div class="cards">{"".join(render_card(f) for f in items)}</div>'
    return (
        f'<section id="{SECTION_IDS[section_key]}"><h2 class="section-title">{escape(title)}</h2>'
        f'<p class="section-sub">{escape(subtitle)}</p>'
        f'{body}</section>'
    )


def render_business_section(findings):
    return render_section("business", [f for f in findings if f.get("category") in BUSINESS_CATEGORIES])


def render_category_section(section_key, category, findings):
    return render_section(section_key, [f for f in findings if f.get("category") == category])


def render_grazing_section(grazing):
    if not grazing:
        return ""
    moved = grazing.get("moved")
    css_class = "grazing" if moved else ""
    status = "Moved this week" if moved else "No change this week"
    place = grazing.get("place", "")
    body = grazing.get("body", "")
    place_html = f'<p class="addr">{escape(place)}</p>' if place else ""
    body_html = f'<p>{escape(body)}</p>' if body else ""
    sources_html = render_sources_line(grazing.get("sources"))
    card = (
        f'<div class="card {css_class}">'
        f'<div class="card-head">{cow_marker_html("pin-chip")}<h3>Where the cattle are grazing</h3><span class="status-label {css_class or "event"}">{escape(status)}</span></div>'
        f'{place_html}{body_html}{sources_html}'
        f'</div>'
    )
    return (
        '<section id="grazing"><h2 class="section-title">The forest\'s grazing cattle</h2>'
        '<p class="section-sub">Epping Forest\'s conservation-grazing cattle move around the forest through the year.</p>'
        f'<div class="cards">{card}</div></section>'
    )


def cow_icon_uri(repo_root):
    """The app's cow icon, shrunk to pin size and ready to inline. Falls back
    to the icon's address on the site if this checkout hasn't got it."""
    icon = Path(repo_root) / COW_ICON_SOURCE
    if not icon.exists():
        return COW_ICON_FALLBACK_URL
    return png_icon.icon_data_uri(icon, COW_ICON_SIZE_PX)


def cow_marker_html(class_name):
    """The app's cow icon in the app's white map-pin surround, for the report's
    HTML (legend, the list beside the map, the cattle card). The icon itself is
    carried once by the page's own `--cow-icon` rule rather than repeated on
    every marker; the map SVG draws the same thing in SVG -- see
    svg_map.build_pins_markup."""
    return f'<span class="{class_name} cow-marker" aria-hidden="true"></span>'


def render_map_legend():
    items = []
    for category, style in CATEGORY_STYLES.items():
        if category == "grazing":
            marker = cow_marker_html("legend-dot")
        else:
            marker = f'<span class="legend-dot" style="background:var({style["css_var"]})"></span>'
        items.append(f'<div class="legend-item">{marker}{escape(style["label"])}</div>')
    return f'<div class="legend">{"".join(items)}</div>'


def render_map_side_list(findings, projection=None):
    items = []
    for f in findings:
        if not is_pinned(f, projection):
            continue
        style = style_for(f.get("category"))
        css_class = style["css_class"]
        if f.get("category") == "grazing":
            badge = cow_marker_html("badge")
        else:
            badge = (
                f'<span class="badge{" " + css_class if css_class else ""}" '
                f'style="background:var({style["css_var"]})">{f["number"]}</span>'
            )
        items.append(
            f'<div class="find-mini">{badge}'
            f'<div class="txt"><strong>{escape(f.get("title",""))}</strong><span>{escape(f.get("place",""))}</span></div></div>'
        )
    return "".join(items)


def summary_line(findings):
    """Says what this week's findings are: places found and added, places reported closed,
    road or access notices, events. Each part is counted from the findings' own category."""
    if not findings:
        return "Nothing needed a pin on the map this week."
    counts = {}
    for f in findings:
        counts[f.get("category")] = counts.get(f.get("category"), 0) + 1
    def plural(n, one, many):
        return f"{n} {one if n == 1 else many}"
    parts = []
    if counts.get("opening"):
        n = counts["opening"]
        parts.append("Found 1 new place and added it to the map" if n == 1
                     else f"Found {n} new places and added them to the map")
    if counts.get("closing"):
        parts.append(f"{plural(counts['closing'], 'place', 'places')} reported closed")
    if counts.get("road"):
        parts.append(plural(counts["road"], "road or access notice", "road or access notices"))
    if counts.get("event"):
        parts.append(plural(counts["event"], "event", "events"))
    other = sum(n for k, n in counts.items() if k not in ("opening", "closing", "road", "event"))
    if other:
        parts.append(plural(other, "other update", "other updates"))
    return "This week: " + "; ".join(parts) + ". Full detail is below the map."


def render_map_section(forest_geojson, findings, cow_icon, projection=None):
    pinned = [f for f in findings if is_pinned(f, projection)]
    svg = svg_map.render_map_svg(forest_geojson, pinned, projection=projection, cow_icon_url=cow_icon)
    legend = render_map_legend()
    side_list = render_map_side_list(findings, projection)
    count_line = summary_line(pinned)
    return f'''<section id="map">
    <h2 class="section-title">This week on the map</h2>
    <p class="section-sub">Find the places mentioned in this edition. The outline includes the forest and its neighbouring towns.</p>
    <div class="map-card">
      <div class="map-svg-holder">
        {svg}
        {legend}
      </div>
      <div class="map-side">
        <p>{escape(count_line)}</p>
        {side_list}
      </div>
    </div>
  </section>'''


def render_brand_header():
    return '''<a class="skip-link" href="#main">Skip to content</a>
<nav class="site-head" aria-label="Main navigation">
  <a class="brand" href="/"><img src="/assets/home/map-icons/oak.png" alt="" width="44" height="44"><span>Epping Forest Finds</span></a>
  <a href="/reports/">All editions</a>
</nav>'''


def render_hero_photo():
    return '''<figure class="hero-photo"><picture><source type="image/webp" srcset="/assets/home/epping-longhorns-480.webp 480w, /assets/home/epping-longhorns-768.webp 768w, /assets/home/epping-longhorns-960.webp 960w, /assets/home/epping-longhorns-1280.webp 1280w, /assets/home/epping-longhorns-1600.webp 1600w" sizes="(min-width: 1040px) 451px, (max-width: 650px) calc(100vw - 48px), calc((100vw - 48px) / 2.2)"><img src="/assets/home/epping-longhorns.jpg" width="1600" height="1200" fetchpriority="high" alt="English Longhorn cattle grazing in Epping Forest."></picture></figure>'''


def render_newsletter_signup():
    return f'''<section id="newsletter" class="newsletter">
    <img src="/assets/home/ledger.png" alt="" width="80" height="80" loading="lazy">
    <div><h2 class="section-title">A little closer to the forest</h2>
    <p>Local discoveries, things to do and updates for your next visit. You do not need the app to enjoy the Ledger.</p>
    <p>Want the weekly Ledger by email? Tick the box when you sign up.</p>
    <a class="app-link" href="{SITE_BASE}/#signup">Get updates →</a></div>
  </section>'''


def site_page(app_link, path):
    """A page on the same origin as app_link, so a custom one (a staging site, say) is respected."""
    base = app_link.rstrip('/')
    if base.endswith('/app'):
        base = base[: -len('/app')]
    return base + path


def render_app_promo(app_link, inventory):
    return f'''<section id="app" class="app-promo">
    <h2 class="section-title">Take the forest with you</h2>
    <p>Epping Forest Finds is a free map for your next walk: find nearby cafés,
    ancient trees, paths and places to pause.</p>
    <p><strong>Works with no signal.</strong> Load the map before you leave.
    Cattle positions update when you are online; offline you see the last saved locations.</p>
    <p class="promo-cta"><a class="app-link" href="{escape(site_page(app_link, '/nearby'))}">Open the map →</a></p>
    <p class="promo-foot">The map is free to use, with no account needed. Add it to your phone’s home screen.</p>
  </section>'''


def render_ai_note(app_link, date_display):
    """The "this was written by AI, tell us if it is wrong" note, with a link
    straight into the app's own report-a-problem screen, pre-filled so we know
    which week it came from."""
    subject = f"Mistake in the Epping Forest Ledger for {date_display}" if date_display else "Mistake in the Epping Forest Ledger"
    # The Report screen has its own real path now (/report), not a #report= hash on /app --
    # /app itself is a bare redirect with nothing to carry a hash through to. Same origin as
    # app_link, so a custom one (a staging site, say) is still respected.
    deep_link = f"{site_page(app_link, '/feedback')}#report={quote(subject, safe='')}"
    return (
        '<aside class="ai-note">'
        '<h4>Written by AI — please tell us if it is wrong</h4>'
        f'<p>{escape(AI_DISCLAIMER)}</p>'
        f'<p>If you spot a mistake, <a href="{escape(deep_link)}">report it here</a> — '
        'this opens a short form in the app.</p>'
        '</aside>'
    )


def render_about_note(report_data):
    text = report_data.get("about_note") or DEFAULT_ABOUT_NOTE
    return f'<div class="about-note">{escape(text)}</div>'


DESCRIPTION_MAX = 160


def meta_description(report_data, findings, coverage_area, date_display):
    """A one-line summary for search results and link previews. Built from
    the week's own numbers so every report reads differently -- a page whose
    description never changes is a page search engines treat as boilerplate."""
    counts = {}
    for f in findings:
        counts[f.get("category")] = counts.get(f.get("category"), 0) + 1
    parts = []
    for category, singular, plural in (
        ("opening", "local find", "local finds"),
        ("closing", "closure", "closures"),
        ("road", "road or access change", "road and access changes"),
        ("event", "event", "events"),
    ):
        n = counts.get(category, 0)
        if n:
            parts.append(f"{n} {singular if n == 1 else plural}")
    listed = list(coverage_area)

    def name_towns(shown):
        rest = len(listed) - shown
        if rest <= 0:
            return oxford_comma_join(listed)
        words = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")
        count = words[rest - 1] if rest <= len(words) else str(rest)
        return oxford_comma_join(listed[:shown] + [f"{count} other {'town' if rest == 1 else 'towns'}"])

    summary = oxford_comma_join(parts) if parts else "no changes of note"
    lead = f"Epping Forest news for {date_display}: " if date_display else "Epping Forest news: "
    # Search results cut at about 160 characters: add the standing tail only when it fits, else
    # name fewer towns, and as a last resort stop at a whole word.
    tail = (
        " Shops, pubs and cafés opening and closing, road closures, events, and where "
        "the forest's grazing cattle have moved to."
    )
    sentences = [f"{lead}{summary} around {name_towns(shown)}." for shown in (4, 3, 2, 1)]
    for text in [sentences[0] + tail] + sentences:
        if len(text) <= DESCRIPTION_MAX:
            return text
    return sentences[-1][:DESCRIPTION_MAX].rsplit(" ", 1)[0].rstrip(" ,:;.") + "…"


def render_head(*, title, description, canonical_url, date, date_display, coverage_area):
    """Head tags. Kept deliberately small: a title, a description, a canonical
    address, link-preview tags, and one block of structured data describing
    the report as a news article about Epping Forest -- enough for a search
    engine to index the page properly without padding the page itself."""
    structured = {
        "@context": "https://schema.org",
        "@type": "NewsArticle",
        "headline": title,
        "description": description,
        "datePublished": date,
        "dateModified": date,
        "inLanguage": "en-GB",
        "url": canonical_url,
        "isAccessibleForFree": True,
        "author": {"@type": "Organization", "name": "Epping Forest Finds", "url": SITE_BASE + "/"},
        "publisher": {
            "@type": "Organization",
            "name": "Epping Forest Finds",
            "url": SITE_BASE + "/",
            "logo": {"@type": "ImageObject", "url": LOGO_URL},
        },
        "about": [{"@type": "Place", "name": name} for name in ["Epping Forest"] + list(coverage_area)],
        "isPartOf": {
            "@type": "CreativeWorkSeries",
            "name": "Epping Forest Ledger",
            "url": f"{SITE_BASE}/reports/",
        },
    }
    keywords = ", ".join(
        [f"Epping Forest {w}" for w in ("news", "road closures", "events", "pubs", "walks")]
        + [f"{town} news" for town in coverage_area]
    )
    return f'''<title>{escape(title)}</title>
<!-- Google tag (gtag.js) -->
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){{dataLayer.push(arguments);}}
  gtag('consent', 'default', {{ analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }});
  gtag('js', new Date());

  gtag('config', 'G-M9NL06G2JB', {{ allow_google_signals: false, allow_ad_personalization_signals: false }});
</script>
<script src="/cookie-consent.js" defer></script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="{escape(description)}">
<meta name="keywords" content="{escape(keywords)}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<link rel="canonical" href="{escape(canonical_url)}">
<link rel="icon" href="{SITE_BASE}/data/icons/trees/logo.png" type="image/png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Epping Forest Finds">
<meta property="og:locale" content="en_GB">
<meta property="og:title" content="{escape(title)}">
<meta property="og:description" content="{escape(description)}">
<meta property="og:url" content="{escape(canonical_url)}">
<meta property="og:image" content="{SOCIAL_IMAGE_URL}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{SOCIAL_IMAGE_ALT}">
<meta property="article:published_time" content="{escape(date)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{escape(title)}">
<meta name="twitter:description" content="{escape(description)}">
<meta name="twitter:image" content="{SOCIAL_IMAGE_URL}">
<meta name="twitter:image:alt" content="{SOCIAL_IMAGE_ALT}">
<script type="application/ld+json">
{json.dumps(structured, ensure_ascii=False, indent=2)}
</script>'''


def render_sources_footer(findings, grazing):
    seen = {}
    for f in findings:
        for s in f.get("sources", []) or []:
            if s.get("url") and s["url"] not in seen:
                seen[s["url"]] = s.get("label", s["url"])
    if grazing:
        for s in grazing.get("sources", []) or []:
            if s.get("url") and s["url"] not in seen:
                seen[s["url"]] = s.get("label", s["url"])
    if not seen:
        return ""
    items = "".join(f'<li><a href="{escape(url)}">{escape(label)}</a></li>' for url, label in seen.items())
    return f'<footer class="sources"><h4>Sources used in this report</h4><ul>{items}</ul></footer>'


def render_report(report_data, repo_root):
    repo_root = Path(repo_root)
    forest_geojson = load_json(repo_root / "data" / "epping-forest-land.geojson")
    food_stats = compute_food_stats(load_json(repo_root / "data" / "local-landmarks-food.geojson"))
    cow_icon = cow_icon_uri(repo_root)

    findings, grazing_pin = normalize_findings(report_data)
    grazing = report_data.get("grazing")

    date_display = report_data.get("date_display") or report_data.get("date", "")
    coverage_area = report_data.get("coverage_area") or [t["name"] for t in places.TOWNS]
    intro = report_data.get("intro", "")
    app_link = report_data.get("app_link") or DEFAULT_APP_LINK

    stat_strip = render_stat_strip(findings, food_stats["total"], grazing)
    map_section = render_map_section(forest_geojson, findings, cow_icon)
    business_section = render_business_section(findings)
    road_section = render_category_section("road", "road", findings)
    event_section = render_category_section("event", "event", findings)
    grazing_section = render_grazing_section(grazing)
    app_promo = render_app_promo(app_link, None)
    about_note = render_about_note(report_data)
    ai_note = render_ai_note(app_link, date_display)
    sources_footer = render_sources_footer(findings, grazing)

    title = f"Epping Forest Ledger — {date_display}" if date_display else "Epping Forest Ledger"
    description = meta_description(report_data, findings, coverage_area, date_display)
    canonical_url = f"{SITE_BASE}/reports/epping-forest-ledger-{report_data.get('date', '')}.html"
    head = render_head(
        title=title,
        description=description,
        canonical_url=canonical_url,
        date=report_data.get("date", ""),
        date_display=date_display,
        coverage_area=coverage_area,
    )

    banner_html = f'<p class="banner">{escape(intro)}</p>' if intro else ""

    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
{head}
{template.FONT_LINKS}
<style>
{template.REPORT_CSS}
:root{{--cow-icon:url("{cow_icon}");}}
</style>
</head>
<body>
{render_brand_header()}
<header class="masthead">
  <div class="inner">
    <h1 class="title"><span class="ledger-name">Epping Forest Ledger</span><span class="visually-hidden">, </span>{escape(date_display)}</h1>
  </div>
  {render_hero_photo()}
  {banner_html}
  {stat_strip}
</header>

<main class="wrap" id="main">

  {map_section}

  {event_section}

  {business_section}

  {road_section}

  {grazing_section}

  {render_newsletter_signup()}

  {app_promo}

  {about_note}

  {sources_footer}

  <footer class="coverage"><strong>Around the forest</strong><br>{escape(" · ".join(coverage_area))}</footer>

  {ai_note}

</main>
</body>
</html>
'''
    html = town_links.link_towns(html)
    assert_reader_friendly(html)
    return html


def default_output_path(repo_root, report_data):
    date = report_data.get("date") or "undated"
    return Path(repo_root) / "reports" / f"epping-forest-ledger-{date}.html"


def render_map_image(report_data, repo_root):
    """The map as a static PNG (bytes) for the Ledger email; same pins as the page's SVG map."""
    repo_root = Path(repo_root)
    forest_geojson = load_json(repo_root / "data" / "epping-forest-land.geojson")
    findings, _ = normalize_findings(report_data)
    pinned = [f for f in findings if is_pinned(f)]
    return png_map.render_map_png(forest_geojson, pinned, cow_icon_path=repo_root / COW_ICON_SOURCE)


def write_report(report_data, repo_root, out_path=None):
    """Writes the edition page and, beside it, `<edition>-map.png` for the Ledger email."""
    html = render_report(report_data, repo_root)
    out_path = Path(out_path) if out_path else default_output_path(repo_root, report_data)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    out_path.with_name(out_path.stem + "-map.png").write_bytes(render_map_image(report_data, repo_root))
    return out_path


def main():
    if len(sys.argv) not in (2, 3):
        print("Usage: render_report.py <report-data.json> [output-path]", file=sys.stderr)
        sys.exit(1)
    report_data = load_json(sys.argv[1])
    repo_root = Path(__file__).resolve().parent.parent.parent
    out_path = sys.argv[2] if len(sys.argv) == 3 else None
    path = write_report(report_data, repo_root, out_path)
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()
