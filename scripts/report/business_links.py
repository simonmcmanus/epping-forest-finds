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
from math import asin, atan, cos, degrees, exp, log, pi, radians, sin, sqrt, tan
from pathlib import Path

SLUGS_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "business-slugs.json"
FOREST_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "epping-forest-land.geojson"
NEARBY_METRES = 75
# The map's reach: the forest outline's bounds grown by this margin (MAP_REACH_MARGIN_METRES in js/app.js and
# scripts/lib/map-reach.js). A place beyond it has no /find/<slug>/ page, so a report never links to one.
MAP_REACH_MARGIN_METRES = 5000
EARTH_RADIUS_METRES = 6371000


def _normalize(name):
    return re.sub(r"[^a-z0-9]+", "", (name or "").lower())


def _haversine_metres(lat1, lon1, lat2, lon2):
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    h = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_METRES * asin(min(1, sqrt(h)))


def _mercator_y(lat):
    lat = min(85.0, max(-85.0, lat))
    return -log(tan(pi / 4 + radians(lat) / 2)) * 180 / pi


def _coordinates(value):
    if isinstance(value, list):
        if len(value) >= 2 and isinstance(value[0], (int, float)) and isinstance(value[1], (int, float)):
            yield value
        else:
            for item in value:
                yield from _coordinates(item)


def within_reach_filter(forest_path=FOREST_PATH):
    """(lon, lat) -> bool for the map's reach. Raises if the outline cannot be read: filtering nothing silently
    would link reports to places that have no page."""
    try:
        data = json.loads(Path(forest_path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise RuntimeError(f"map reach needs the forest outline at {forest_path}: {error}") from error
    lons, ys = [], []
    for feature in data.get("features", []):
        for lon, lat, *_ in _coordinates((feature.get("geometry") or {}).get("coordinates")):
            lons.append(lon)
            ys.append(_mercator_y(lat))
    if not lons:
        raise RuntimeError(f"map reach: {forest_path} has no coordinates")
    middle_lat = degrees(2 * atan(exp(-((min(ys) + max(ys)) / 2) * pi / 180)) - pi / 2)
    by = MAP_REACH_MARGIN_METRES / (111320 * cos(radians(middle_lat)))

    min_lon, max_lon = min(lons) - by, max(lons) + by
    min_y, max_y = min(ys) - by, max(ys) + by

    def within(lon, lat):
        if lon is None or lat is None:
            return True
        return min_lon <= lon <= max_lon and min_y <= _mercator_y(lat) <= max_y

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
