"""Resolves a Ledger finding's business name to its own /find/<slug>/ page.

Reads data/business-slugs.json (scripts/regenerate-business-slugs.js) -- the
same committed index the live app and scripts/generate-business-pages.js both
read, so this never computes a slug of its own that the other two could
disagree with.

A finding (report-data.schema.md) carries a free-text title and, often, a
coordinate -- never the OSM id the index is keyed by internally, so matching
is necessarily a best-effort name join. A wrong link is worse than no link
(it would send a reader to the wrong business's page), so this stays
conservative: unambiguous name match links immediately; a name shared by
more than one place (a chain) only links when the finding's own coordinate
sits within NEARBY_METRES of exactly one candidate; anything still
ambiguous, or with no coordinate to break the tie, links to nothing.
"""
import json
import re
import sys
from math import asin, atan, ceil, cos, degrees, exp, floor, log, pi, radians, sin, sqrt, tan
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))
from scripts.place_matching import fold_accents  # noqa: E402

SLUGS_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "business-slugs.json"
FOREST_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "epping-forest-land.geojson"
NEARBY_METRES = 75
# The map's reach: the forest outline grown by this margin, held as a grid of cells (MAP_REACH_MARGIN_METRES and
# MAP_REACH_CELL_METRES in js/app.js and scripts/lib/map-reach.js, the same algorithm). A place beyond it has no /find/<slug>/ page, so a report never links to one.
MAP_REACH_MARGIN_METRES = 3500
MAP_REACH_CELL_METRES = 250
EARTH_RADIUS_METRES = 6371000


def _normalize(name):
    return re.sub(r"[^a-z0-9]+", "", fold_accents(name).lower())


def _haversine_metres(lat1, lon1, lat2, lon2):
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    h = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_METRES * asin(min(1, sqrt(h)))


def _mercator_y(lat):
    lat = min(85.0, max(-85.0, lat))
    return -log(tan(pi / 4 + radians(lat) / 2)) * 180 / pi


def round_half_up(value):
    return floor(value + 0.5)


def _lines(value):
    """Every run of [lon, lat] points in a GeoJSON coordinates value."""
    if isinstance(value, list) and value:
        if isinstance(value[0], list) and len(value[0]) >= 2 and isinstance(value[0][0], (int, float)):
            yield value
        elif not isinstance(value[0], (int, float)):
            for item in value:
                yield from _lines(item)


def within_reach_filter(forest_path=FOREST_PATH):
    """(lon, lat) -> bool for the map's reach. Raises if the outline cannot be read: filtering nothing silently
    would link reports to places that have no page."""
    try:
        data = json.loads(Path(forest_path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise RuntimeError(f"map reach needs the forest outline at {forest_path}: {error}") from error
    lines = []
    box = [float("inf"), float("-inf"), float("inf"), float("-inf")]  # min lon, max lon, min y, max y
    for feature in data.get("features", []):
        for ring in _lines((feature.get("geometry") or {}).get("coordinates")):
            line = []
            for lon, lat, *_ in ring:
                y = _mercator_y(lat)
                line.append((lon, y))
                box = [min(box[0], lon), max(box[1], lon), min(box[2], y), max(box[3], y)]
            lines.append(line)
    if box[0] == float("inf"):
        raise RuntimeError(f"map reach: {forest_path} has no coordinates")
    middle_lat = degrees(2 * atan(exp(-((box[2] + box[3]) / 2) * pi / 180)) - pi / 2)
    cell = MAP_REACH_CELL_METRES / (111320 * cos(radians(middle_lat)))
    radius = round_half_up(MAP_REACH_MARGIN_METRES / MAP_REACH_CELL_METRES)
    origin_x = box[0] - (radius + 1) * cell
    origin_y = box[2] - (radius + 1) * cell
    width = ceil((box[1] - box[0]) / cell) + 2 * radius + 3
    height = ceil((box[3] - box[2]) / cell) + 2 * radius + 3
    marked = set()

    def mark(x, y):
        marked.add((floor((y - origin_y) / cell), floor((x - origin_x) / cell)))

    for line in lines:
        if len(line) == 1:
            mark(*line[0])
        for (x0, y0), (x1, y1) in zip(line, line[1:]):
            steps = max(1, ceil(max(abs(x1 - x0), abs(y1 - y0)) / (cell / 2)))
            for step in range(steps + 1):
                mark(x0 + (x1 - x0) * step / steps, y0 + (y1 - y0) * step / steps)
    half = [floor(sqrt(radius * radius - dy * dy)) for dy in range(-radius, radius + 1)]
    reach = [bytearray(width) for _ in range(height)]
    for row, column in marked:
        for dy in range(-radius, radius + 1):
            reach_row = row + dy
            if 0 <= reach_row < height:
                start = max(0, column - half[dy + radius])
                end = min(width, column + half[dy + radius] + 1)
                reach[reach_row][start:end] = b"\x01" * (end - start)

    def within(lon, lat):
        if lon is None or lat is None:
            return True
        row = floor((_mercator_y(lat) - origin_y) / cell)
        column = floor((lon - origin_x) / cell)
        return 0 <= row < height and 0 <= column < width and reach[row][column] == 1

    return within


class BusinessLinks:
    def __init__(self, entries):
        self._by_name = {}
        for entry in entries:
            self._by_name.setdefault(_normalize(entry.get("name")), []).append(entry)

    def _resolve(self, title, lat=None, lon=None):
        candidates = self._by_name.get(_normalize(title))
        if not candidates:
            return None
        if len(candidates) == 1:
            return candidates[0]
        if lat is None or lon is None:
            return None
        close = [
            c for c in candidates
            if c.get("lat") is not None and c.get("lon") is not None
            and _haversine_metres(lat, lon, c["lat"], c["lon"]) <= NEARBY_METRES
        ]
        return close[0] if len(close) == 1 else None

    def url_for(self, title, lat=None, lon=None):
        entry = self._resolve(title, lat, lon)
        return f"/find/{entry['slug']}/" if entry else None

    def subcategory_for(self, title, lat=None, lon=None):
        """The app subcategory key (restaurants, shops, ...) of the resolved
        entry, by the same rule as url_for, or None."""
        entry = self._resolve(title, lat, lon)
        return (entry.get("key") or None) if entry else None


def load(path=SLUGS_PATH, forest_path=FOREST_PATH):
    if not path.exists():
        return BusinessLinks([])
    data = json.loads(path.read_text(encoding="utf-8"))
    within = within_reach_filter(forest_path)
    return BusinessLinks([e for e in data.get("entries", []) if within(e.get("lon"), e.get("lat"))])
