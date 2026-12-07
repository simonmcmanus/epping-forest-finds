import argparse
import json
import os
import urllib.request
import urllib.parse
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

from geojson_format import write_feature_lines

ROOT = Path.cwd()
DATA = ROOT / "data"
QUERY_PATH = DATA / "local-environment.overpassql"
OVERPASS_JSON_PATH = DATA / "local-environment.overpass.json"
GEOJSON_PATH = DATA / "local-environment.geojson"
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]


def is_area_way(coords):
    return len(coords) >= 4 and coords[0] == coords[-1]


def classify_feature(tags):
    designation = str(tags.get("designation") or "").lower()
    if tags.get("waterway"):
        return "hydrology_line"
    if tags.get("natural") in {"water", "wetland"} or tags.get("water") or tags.get("landuse") == "reservoir":
        return "hydrology_area"
    if tags.get("leisure") == "nature_reserve" or tags.get("boundary") == "protected_area" or "sssi" in designation or "nature reserve" in designation or "ancient woodland" in designation:
        return "nature_designation"
    if tags.get("leisure") in {"park", "common"} or tags.get("natural") in {"grassland", "heath", "scrub"} or tags.get("landuse") in {"meadow", "recreation_ground"}:
        return "open_land"
    if tags.get("leisure") == "garden":
        return "garden"
    if tags.get("railway") in {"rail", "light_rail", "subway", "tram"}:
        return "railway"
    if tags.get("building"):
        return "building"
    return "environment"


def _pt(c):
    return (c["lon"], c["lat"])


def stitch_rings(segments):
    """Join open way segments (lists of [lon, lat]) into closed rings.

    Segments whose endpoints match are joined, reversing as needed. Returns only the
    rings that close (4+ points, first == last); anything left open is dropped.
    """
    pending = [[list(p) for p in seg] for seg in segments if len(seg) >= 2]
    rings = []
    while pending:
        ring = pending.pop(0)
        while ring[0] != ring[-1]:
            for i, seg in enumerate(pending):
                if seg[0] == ring[-1]:
                    ring.extend(seg[1:])
                elif seg[-1] == ring[-1]:
                    ring.extend(list(reversed(seg))[1:])
                elif seg[-1] == ring[0]:
                    ring[:0] = seg[:-1]
                elif seg[0] == ring[0]:
                    ring[:0] = list(reversed(seg))[:-1]
                else:
                    continue
                pending.pop(i)
                break
            else:
                break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring)
    return rings


def multipolygon_polygons(element):
    """Return Polygon coordinate arrays (outer ring first, then holes) for a relation."""
    outer, inner = [], []
    for member in element.get("members") or []:
        geometry = member.get("geometry")
        if member.get("type") != "way" or not isinstance(geometry, list):
            continue
        coords = [[c["lon"], c["lat"]] for c in geometry
                  if isinstance(c.get("lon"), (int, float)) and isinstance(c.get("lat"), (int, float))]
        if member.get("role") == "outer":
            outer.append(coords)
        elif member.get("role") == "inner":
            inner.append(coords)
    outer_rings = stitch_rings(outer)
    inner_rings = stitch_rings(inner)
    polygons = []
    for ring in outer_rings:
        holes = [h for h in inner_rings if point_in_ring(h[0], ring)]
        polygons.append([ring] + holes)
    return polygons


def point_in_ring(point, ring):
    x, y = point
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
    return inside


def way_properties(key, osm_type, element, tags, feature_type):
    return {
        "id": key,
        "osmType": osm_type,
        "osmId": element.get("id"),
        "name": tags.get("name"),
        "featureType": feature_type,
        "designation": tags.get("designation"),
        "waterway": tags.get("waterway"),
        "natural": tags.get("natural"),
        "water": tags.get("water"),
        "landuse": tags.get("landuse"),
        "leisure": tags.get("leisure"),
        "boundary": tags.get("boundary"),
        "railway": tags.get("railway"),
        "height": tags.get("height"),
        "building:levels": tags.get("building:levels"),
        "operator": tags.get("operator"),
        "service": tags.get("service"),
        "usage": tags.get("usage"),
        "gauge": tags.get("gauge"),
        "electrified": tags.get("electrified"),
        "voltage": tags.get("voltage"),
        "frequency": tags.get("frequency"),
    }


_parser = argparse.ArgumentParser()
_parser.add_argument("--input", default=os.environ.get("OVERPASS_INPUT_JSON"),
                     help="read this Overpass JSON file instead of calling Overpass")
_args = _parser.parse_args()

query_text = QUERY_PATH.read_text(encoding="utf-8")
raw = None
last_error = None

if _args.input:
    raw = Path(_args.input).read_text(encoding="utf-8")
    print(f"Read Overpass JSON from {_args.input}")

for endpoint in ([] if raw is not None else OVERPASS_URLS):
    try:
        request = urllib.request.Request(
            endpoint,
            data=query_text.encode("utf-8"),
            headers={"Content-Type": "text/plain; charset=utf-8"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read().decode("utf-8")
            print(f"Fetched from {endpoint} via POST")
            break
    except urllib.error.HTTPError as error:
        last_error = error
        try:
            encoded = urllib.parse.urlencode({"data": query_text})
            with urllib.request.urlopen(f"{endpoint}?{encoded}", timeout=120) as response:
                raw = response.read().decode("utf-8")
                print(f"Fetched from {endpoint} via GET")
                break
        except Exception as inner_error:
            last_error = inner_error
            continue
    except Exception as error:
        last_error = error
        continue

if raw is None:
    raise RuntimeError(f"Failed to fetch Overpass data: {last_error}")

OVERPASS_JSON_PATH.write_text(raw, encoding="utf-8")
parsed = json.loads(raw)

features = []
seen = set()
for element in parsed.get("elements", []):
    if element.get("type") == "node":
        tags = element.get("tags") or {}
        name = tags.get("name")
        lon, lat = element.get("lon"), element.get("lat")
        if tags.get("place") != "locality" or not name or not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
            continue
        key = f"node/{element.get('id')}"
        if key in seen:
            continue
        seen.add(key)
        features.append({
            "type": "Feature",
            "id": key,
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {
                "id": key,
                "osmType": "node",
                "osmId": element.get("id"),
                "name": name,
                "featureType": "named_locality",
            },
        })
        continue

    if element.get("type") == "relation":
        tags = element.get("tags") or {}
        if tags.get("type") != "multipolygon":
            continue
        feature_type = classify_feature(tags)
        for index, polygon in enumerate(multipolygon_polygons(element)):
            key = f"relation/{element.get('id')}"
            if index:
                key = f"{key}/{index}"
            if key in seen:
                continue
            seen.add(key)
            features.append({
                "type": "Feature",
                "id": key,
                "geometry": {"type": "Polygon", "coordinates": polygon},
                "properties": way_properties(key, "relation", element, tags, feature_type),
            })
        continue

    if element.get("type") != "way":
        continue

    tags = element.get("tags") or {}
    if not tags:
        # Every way the query filters match has a tag; an untagged way is only ever a relation member.
        continue
    geometry = element.get("geometry") if isinstance(element.get("geometry"), list) else None
    if not geometry or len(geometry) < 2:
        continue

    coords = []
    for c in geometry:
        lon = c.get("lon")
        lat = c.get("lat")
        if isinstance(lon, (int, float)) and isinstance(lat, (int, float)):
            coords.append([lon, lat])
    if len(coords) < 2:
        continue

    key = f"way/{element.get('id')}"
    if key in seen:
        continue
    seen.add(key)

    feature_type = classify_feature(tags)
    geometry_type = "Polygon" if is_area_way(coords) else "LineString"
    geometry_value = [coords] if geometry_type == "Polygon" else coords

    features.append({
        "type": "Feature",
        "id": key,
        "geometry": {
            "type": geometry_type,
            "coordinates": geometry_value,
        },
        "properties": {
            "id": key,
            "osmType": "way",
            "osmId": element.get("id"),
            "name": tags.get("name"),
            "featureType": feature_type,
            "designation": tags.get("designation"),
            "waterway": tags.get("waterway"),
            "natural": tags.get("natural"),
            "water": tags.get("water"),
            "landuse": tags.get("landuse"),
            "leisure": tags.get("leisure"),
            "boundary": tags.get("boundary"),
            "railway": tags.get("railway"),
            # Retained for building features so the 3D-buildings extrusion view (see
            # js/normalize.js: estimateBuildingHeightMetres) can use a real OSM height over
            # its footprint-area fallback whenever it's tagged. Harmless no-ops for every
            # other feature type, which just carry these through as null.
            "height": tags.get("height"),
            "building:levels": tags.get("building:levels"),
            "operator": tags.get("operator"),
            "service": tags.get("service"),
            "usage": tags.get("usage"),
            "gauge": tags.get("gauge"),
            "electrified": tags.get("electrified"),
            "voltage": tags.get("voltage"),
            "frequency": tags.get("frequency"),
        },
    })

geojson = {
    "type": "FeatureCollection",
    "name": "Epping Forest hydrology and nature designations",
    "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    "source": {
        "name": "OpenStreetMap via Overpass API",
        "license": "Open Data Commons Open Database License (ODbL)",
        "queryFile": "data/local-environment.overpassql",
        "bbox": [-0.035, 51.595, 0.145, 51.745],
    },
    "features": features,
}

write_feature_lines(GEOJSON_PATH, geojson)

counts = {}
for feature in features:
    key = feature["properties"].get("featureType") or "environment"
    counts[key] = counts.get(key, 0) + 1

print(f"Wrote {len(features)} environment features")
for key in sorted(counts, key=lambda k: counts[k], reverse=True):
    print(f"{key}: {counts[key]}")
