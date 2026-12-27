import argparse
import json
import os
import sys
import urllib.request
import urllib.parse
import urllib.error
from datetime import datetime, timezone
from pathlib import Path

from environment_data import environment_feature, is_building, write_environment_files
from geojson_format import write_feature_lines

ROOT = Path.cwd()
DATA = ROOT / "data"
QUERY_PATH = DATA / "local-environment.overpassql"
RELATIONS_QUERY_PATH = DATA / "local-environment-relations.overpassql"
OVERPASS_RELATIONS_JSON_PATH = DATA / "local-environment-relations.overpass.json"
OVERPASS_JSON_PATH = DATA / "local-environment.overpass.json"
GEOJSON_PATH = DATA / "local-environment.geojson"
BUILDINGS_GEOJSON_PATH = DATA / "local-environment-buildings.geojson"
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


def multipolygon_polygons(element, ways_by_id, nodes_by_id):
    """Return Polygon coordinate arrays (outer ring first, then holes) for a relation.

    Member ways are resolved by id from the relation response and are only used to assemble rings.
    """
    outer, inner = [], []
    for member in element.get("members") or []:
        way = ways_by_id.get(member.get("ref")) if member.get("type") == "way" else None
        if not way:
            continue
        coords = [nodes_by_id[n] for n in way.get("nodes") or [] if n in nodes_by_id]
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


# The area both queries ask for (data/local-environment*.overpassql): south, west, north, east.
QUERY_BBOX = (51.545, -0.035, 51.745, 0.145)


def in_query_area(ring):
    south, west, north, east = QUERY_BBOX
    return any(west <= lon <= east and south <= lat <= north for lon, lat in ring)


def relation_features(elements, seen):
    """Features of the multipolygon relations in an Overpass response whose ids are not in `seen`.

    Features come only from relation elements. Member ways and nodes in the response are lookup
    tables for ring assembly and are never emitted.
    """
    ways_by_id = {e["id"]: e for e in elements if e.get("type") == "way"}
    nodes_by_id = {e["id"]: [e["lon"], e["lat"]] for e in elements
                   if e.get("type") == "node"
                   and isinstance(e.get("lon"), (int, float)) and isinstance(e.get("lat"), (int, float))}
    features = []
    for element in elements:
        if element.get("type") != "relation":
            continue
        tags = element.get("tags") or {}
        if tags.get("type") != "multipolygon":
            continue
        feature_type = classify_feature(tags)
        for index, polygon in enumerate(multipolygon_polygons(element, ways_by_id, nodes_by_id)):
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
    return features


def add_relations(input_file):
    """Add the relations of an Overpass JSON file to the environment file that is there.

    The header and the features already there stay as they are. Left out: a relation that is
    there already, one whose outline is there as a way (the same area twice) and one with no
    point of its outline in the queried area.
    """
    data = json.loads(GEOJSON_PATH.read_text(encoding="utf-8"))
    elements = json.loads(Path(input_file).read_text(encoding="utf-8")).get("elements", [])
    present = {f.get("id") for f in data["features"]}
    there_as_way = {
        f"relation/{e.get('id')}" for e in elements if e.get("type") == "relation"
        for m in e.get("members") or []
        if m.get("role") == "outer" and f"way/{m.get('ref')}" in present
    }
    added = [
        environment_feature(f) for f in relation_features(elements, set(present))
        if not is_building(f)
        and f"relation/{f['properties']['osmId']}" not in there_as_way
        and in_query_area(f["geometry"]["coordinates"][0])
    ]
    header = {key: value for key, value in data.items() if key != "features"}
    write_feature_lines(GEOJSON_PATH, {**header, "features": data["features"] + added})
    print(f"Added {len(added)} relation features to {GEOJSON_PATH.name}")


_parser = argparse.ArgumentParser()
_parser.add_argument("--input-ways", default=os.environ.get("OVERPASS_INPUT_WAYS_JSON"),
                     help="read this Overpass JSON file for the way query instead of calling Overpass")
_parser.add_argument("--input-relations", default=os.environ.get("OVERPASS_INPUT_RELATIONS_JSON"),
                     help="read this Overpass JSON file for the relation query instead of calling Overpass")


_parser.add_argument("--add-relations", metavar="FILE",
                     help="add the relations of this Overpass JSON file to the data as it is; no way query, nothing fetched")
_args = _parser.parse_args()

if _args.add_relations:
    add_relations(_args.add_relations)
    sys.exit(0)


def fetch_overpass(query_path, input_file):
    if input_file:
        print(f"Read Overpass JSON from {input_file}")
        return Path(input_file).read_text(encoding="utf-8")
    query_text = query_path.read_text(encoding="utf-8")
    last_error = None
    for endpoint in OVERPASS_URLS:
        try:
            request = urllib.request.Request(
                endpoint,
                data=query_text.encode("utf-8"),
                headers={"Content-Type": "text/plain; charset=utf-8"},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=120) as response:
                print(f"Fetched {query_path.name} from {endpoint} via POST")
                return response.read().decode("utf-8")
        except urllib.error.HTTPError as error:
            last_error = error
            try:
                encoded = urllib.parse.urlencode({"data": query_text})
                with urllib.request.urlopen(f"{endpoint}?{encoded}", timeout=120) as response:
                    print(f"Fetched {query_path.name} from {endpoint} via GET")
                    return response.read().decode("utf-8")
            except Exception as inner_error:
                last_error = inner_error
                continue
        except Exception as error:
            last_error = error
            continue
    raise RuntimeError(f"Failed to fetch Overpass data for {query_path.name}: {last_error}")


raw = fetch_overpass(QUERY_PATH, _args.input_ways)
raw_relations = fetch_overpass(RELATIONS_QUERY_PATH, _args.input_relations)

OVERPASS_JSON_PATH.write_text(raw, encoding="utf-8")
OVERPASS_RELATIONS_JSON_PATH.write_text(raw_relations, encoding="utf-8")
parsed = json.loads(raw)
parsed_relations = json.loads(raw_relations)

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

features.extend(relation_features(parsed_relations.get("elements", []), seen))

geojson = {
    "type": "FeatureCollection",
    "name": "Epping Forest hydrology and nature designations",
    "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    "source": {
        "name": "OpenStreetMap via Overpass API",
        "license": "Open Data Commons Open Database License (ODbL)",
        "queryFile": "data/local-environment.overpassql",
        "relationsQueryFile": "data/local-environment-relations.overpassql",
        "bbox": [-0.035, 51.595, 0.145, 51.745],
    },
    "features": features,
}

header = {key: value for key, value in geojson.items() if key != "features"}
write_environment_files(header, features, GEOJSON_PATH, BUILDINGS_GEOJSON_PATH)

counts = {}
for feature in features:
    key = feature["properties"].get("featureType") or "environment"
    counts[key] = counts.get(key, 0) + 1

print(f"Wrote {len(features)} environment features")
for key in sorted(counts, key=lambda k: counts[k], reverse=True):
    print(f"{key}: {counts[key]}")
