import json
import sys
import urllib.request
import urllib.parse
import urllib.error
from datetime import datetime, timezone
from pathlib import Path
import math
from historic_places import in_a_town, is_historic, landmark_category, load_towns
from landmark_corrections import load_corrections, load_left_out, load_included, load_eras, corrected_properties, corrected_coordinates

ROOT = Path.cwd()
DATA = ROOT / "data"
QUERY_PATH = DATA / "local-landmarks.overpassql"
OVERPASS_JSON_PATH = DATA / "local-landmarks.overpass.json"
GEOJSON_PATH = DATA / "local-landmarks.geojson"
FOREST_BOUNDARY_PATH = DATA / "epping-forest-land.geojson"
WALKING_SPEED_M_PER_MIN = 3500 / 60  # 3.5 km/h
MAX_WALK_MINUTES_FROM_BOUNDARY = 8
MAX_TRANSPORT_WALK_MINUTES_FROM_BOUNDARY = 20
MAX_DISTANCE_FROM_BOUNDARY_METRES = WALKING_SPEED_M_PER_MIN * MAX_WALK_MINUTES_FROM_BOUNDARY
MAX_TRANSPORT_DISTANCE_FROM_BOUNDARY_METRES = WALKING_SPEED_M_PER_MIN * MAX_TRANSPORT_WALK_MINUTES_FROM_BOUNDARY
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]

LABELS = {
    "pub": "Pub",
    "bar": "Bar",
    "cafe": "Café",
    "tea": "Tea Hut",
    "restaurant": "Restaurant",
    "parking": "Car Park",
    "toilets": "Toilets",
    "bicycle_parking": "Cycle Parking",
    "bench": "Bench",
    "drinking_water": "Drinking Water",
    "bus_station": "Bus Station",
    "bus_stop": "Bus Stop",
    "taxi": "Taxi",
    "train_station": "Train Station",
    "station": "Train Station",
    "halt": "Rail Halt",
    "tram_stop": "Tram Stop",
    "gate": "Gate",
    "stile": "Stile",
    "kissing_gate": "Kissing Gate",
    "cattle_grid": "Cattle Grid",
    "lift_gate": "Lift Gate",
    "swing_gate": "Swing Gate",
    "cycle_barrier": "Cycle Barrier",
    "entrance": "Entrance",
    "attraction": "Attraction",
    "viewpoint": "Viewpoint",
    "museum": "Museum",
    "picnic_site": "Picnic Site",
    "information": "Information",
    "camp_site": "Camp Site",
    "caravan_site": "Caravan Site",
    "historic": "Historic Site",
    "monument": "Monument",
    "archaeological_site": "Archaeological Site",
    "memorial": "Memorial",
    "ruins": "Ruins",
    "castle": "Castle",
    "convenience": "Convenience Store",
    "supermarket": "Supermarket",
    "grocery": "Grocery Store",
    "general": "General Store",
    "greengrocer": "Greengrocer",
    "butcher": "Butcher",
    "bakery": "Bakery",
    "deli": "Deli",
    "farm": "Farm Shop",
    "pastry": "Pastry Shop",
    "confectionery": "Confectionery",
    "kiosk": "Kiosk",
}

TRANSPORT_CATEGORIES = {
    "bus_station",
    "bus_stop",
    "taxi",
    "train_station",
    "station",
    "halt",
    "tram_stop",
}

def category_label(key: str) -> str:
    if key in LABELS:
        return LABELS[key]
    return (key or "place").replace("_", " ").title()


def category_walk_distance_limit_metres(category: str) -> float:
    if category in TRANSPORT_CATEGORIES:
        return MAX_TRANSPORT_DISTANCE_FROM_BOUNDARY_METRES
    return MAX_DISTANCE_FROM_BOUNDARY_METRES


def polygon_rings(geometry):
    if not geometry:
        return []
    geom_type = geometry.get("type")
    coords = geometry.get("coordinates")
    if not isinstance(coords, list):
        return []
    if geom_type == "Polygon":
        return coords
    if geom_type == "MultiPolygon":
        rings = []
        for polygon in coords:
            if isinstance(polygon, list):
                rings.extend(polygon)
        return rings
    return []


def load_boundary_segments(path):
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    features = data.get("features") if isinstance(data, dict) else []
    if not isinstance(features, list):
        return []
    segments = []
    for feature in features:
        geometry = (feature or {}).get("geometry") or {}
        for ring in polygon_rings(geometry):
            if not isinstance(ring, list) or len(ring) < 2:
                continue
            for i in range(1, len(ring)):
                a = ring[i - 1]
                b = ring[i]
                if isinstance(a, list) and isinstance(b, list) and len(a) >= 2 and len(b) >= 2:
                    segments.append((float(a[0]), float(a[1]), float(b[0]), float(b[1])))
            first = ring[0]
            last = ring[-1]
            if first != last and len(first) >= 2 and len(last) >= 2:
                segments.append((float(last[0]), float(last[1]), float(first[0]), float(first[1])))
    return segments


def to_local_xy(lon, lat, ref_lat_rad):
    x = lon * 111320.0 * math.cos(ref_lat_rad)
    y = lat * 110574.0
    return x, y


def point_to_segment_distance_m(px, py, ax, ay, bx, by):
    abx = bx - ax
    aby = by - ay
    length_sq = abx * abx + aby * aby
    if length_sq <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * abx + (py - ay) * aby) / length_sq
    t = max(0.0, min(1.0, t))
    cx = ax + t * abx
    cy = ay + t * aby
    return math.hypot(px - cx, py - cy)


GRID_CELL_M = 500.0


def project_segments(segments, ref_lat_rad):
    projected = []
    for lon1, lat1, lon2, lat2 in segments:
        ax, ay = to_local_xy(lon1, lat1, ref_lat_rad)
        bx, by = to_local_xy(lon2, lat2, ref_lat_rad)
        projected.append((ax, ay, bx, by))
    return projected


def grid_segments(projected_segments):
    """Buckets each segment into every cell its extent touches, so a lookup measures only nearby ones."""
    cells = {}
    for segment in projected_segments:
        ax, ay, bx, by = segment
        for gx in range(math.floor(min(ax, bx) / GRID_CELL_M), math.floor(max(ax, bx) / GRID_CELL_M) + 1):
            for gy in range(math.floor(min(ay, by) / GRID_CELL_M), math.floor(max(ay, by) / GRID_CELL_M) + 1):
                cells.setdefault((gx, gy), []).append(segment)
    return cells


def nearest_boundary_distance_m(lon, lat, grid, ref_lat_rad):
    """Metres to the nearest boundary segment, searching outwards ring by ring until nothing closer can remain."""
    px, py = to_local_xy(lon, lat, ref_lat_rad)
    cx, cy = math.floor(px / GRID_CELL_M), math.floor(py / GRID_CELL_M)
    last_ring = max(max(abs(x - cx), abs(y - cy)) for x, y in grid)
    best = float("inf")
    for ring in range(last_ring + 1):
        for dx in range(-ring, ring + 1):
            for dy in (range(-ring, ring + 1) if abs(dx) == ring else (-ring, ring)):
                for ax, ay, bx, by in grid.get((cx + dx, cy + dy), ()):
                    best = min(best, point_to_segment_distance_m(px, py, ax, ay, bx, by))
        if best <= ring * GRID_CELL_M:
            break
    return best


use_cache = "--use-cache" in sys.argv

if use_cache and OVERPASS_JSON_PATH.exists():
    print(f"Using cached Overpass data from {OVERPASS_JSON_PATH}")
    raw = OVERPASS_JSON_PATH.read_text(encoding="utf-8")
else:
    query_text = QUERY_PATH.read_text(encoding="utf-8")
    raw = None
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
boundary_segments = load_boundary_segments(FOREST_BOUNDARY_PATH)
if not boundary_segments:
    raise RuntimeError(f"No usable boundary segments in {FOREST_BOUNDARY_PATH}")

lat_values = [seg[1] for seg in boundary_segments] + [seg[3] for seg in boundary_segments]
ref_lat_rad = math.radians(sum(lat_values) / max(1, len(lat_values)))
boundary_grid = grid_segments(project_segments(boundary_segments, ref_lat_rad))

corrections = load_corrections(DATA)
left_out = load_left_out(DATA)
eras = load_eras(DATA)
included = load_included(DATA)
towns = load_towns(DATA)
features = []
for element in parsed.get("elements", []):
    if f"{element.get('type')}/{element.get('id')}" in left_out:
        continue
    tags = element.get("tags", {})
    lon = element.get("lon")
    lat = element.get("lat")
    if lon is None or lat is None:
        center = element.get("center") or {}
        lon = center.get("lon")
        lat = center.get("lat")

    if not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)):
        continue

    # Prioritize shop tags for shop features
    shop_tag = tags.get("shop")
    category = (
        shop_tag if shop_tag else
        tags.get("amenity")
        or tags.get("barrier")
        or ("entrance" if tags.get("entrance") else None)
        or tags.get("highway")
        or tags.get("railway")
        or tags.get("tourism")
        or tags.get("historic")
        or ("historic" if tags.get("heritage") else None)
        or "place"
    )
    chosen = landmark_category(category, tags)
    if chosen is None:
        continue
    category, label = chosen
    address = ", ".join(
        part for part in [
            " ".join(p for p in [tags.get("addr:housenumber"), tags.get("addr:street")] if p),
            " ".join(p for p in [tags.get("addr:city"), tags.get("addr:postcode")] if p),
        ]
        if part
    ) or None

    distance_limit_m = category_walk_distance_limit_metres(category)
    boundary_distance_m = nearest_boundary_distance_m(lon, lat, boundary_grid, ref_lat_rad)
    is_within_limit = boundary_distance_m <= distance_limit_m
    town_exempt = is_historic({"category": category, "historic": tags.get("historic"), "heritage": tags.get("heritage")}) and in_a_town(towns, lon, lat)
    if not is_within_limit and not town_exempt and f"{element.get('type')}/{element.get('id')}" not in included:
        continue

    features.append({
        "type": "Feature",
        "id": f"{element.get('type')}/{element.get('id')}",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {
            "id": f"{element.get('type')}/{element.get('id')}",
            "osmType": element.get("type"),
            "osmId": element.get("id"),
            "name": tags.get("name"),
            "category": category,
            "categoryLabel": label or category_label(category),
            "amenity": tags.get("amenity"),
            "shop": tags.get("shop"),
            "highway": tags.get("highway"),
            "tourism": tags.get("tourism"),
            "historic": tags.get("historic"),
            **{key: tags[key] for key in ("memorial", "memorial:type", "colour") if key in tags},
            "railway": tags.get("railway"),
            "barrier": tags.get("barrier"),
            "entrance": tags.get("entrance"),
            "heritage": tags.get("heritage"),
            "website": tags.get("website") or tags.get("contact:website"),
            "phone": tags.get("phone") or tags.get("contact:phone"),
            "address": address,
            "distanceToForestBoundaryMetres": round(boundary_distance_m, 1),
            "distanceLimitFromForestBoundaryMetres": round(distance_limit_m, 1),
        },
    })

for feature in features:
    if feature["id"] in eras:
        feature["properties"]["era"] = eras[feature["id"]]
    feature["properties"] = corrected_properties(feature["properties"], {}, corrections)
    osm_coordinates = feature["geometry"]["coordinates"]
    feature["geometry"]["coordinates"] = corrected_coordinates(feature["properties"]["id"], osm_coordinates, corrections)
    # Inclusion used the OSM position above; the stored distance describes the final point.
    if feature["geometry"]["coordinates"] is not osm_coordinates:
        lon, lat = feature["geometry"]["coordinates"]
        feature["properties"]["distanceToForestBoundaryMetres"] = round(nearest_boundary_distance_m(lon, lat, boundary_grid, ref_lat_rad), 1)

known_ids = {feature["properties"]["id"] for feature in features}
preserved_manual_count = 0
for split_file in sorted(DATA.glob("local-landmarks-*.geojson")):
    split_data = json.loads(split_file.read_text(encoding="utf-8"))
    for feature in split_data.get("features", []):
        properties = feature.get("properties", {})
        feature_id = properties.get("id")
        # A "manual/..." id means this feature was added by hand (a weekly-ledger
        # changeset, a one-off fix) rather than fetched from Overpass, so it will
        # never reappear in `elements` above however the query changes. Carrying
        # it forward here is what stops a full regen from silently discarding
        # every such entry the next time split_landmarks.py re-derives the split
        # files from this master -- see spec/spec-weekly-report.md.
        if properties.get("osmType") == "manual" and feature_id not in known_ids:
            features.append(feature)
            known_ids.add(feature_id)
            preserved_manual_count += 1
if preserved_manual_count:
    print(f"Preserved {preserved_manual_count} manually-added feature(s) not sourced from Overpass")

geojson = {
    "type": "FeatureCollection",
    "name": "Local landmarks around Epping Forest",
    "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    "source": {
        "name": "OpenStreetMap via Overpass API",
        "license": "Open Data Commons Open Database License (ODbL)",
        "queryFile": "data/local-landmarks.overpassql",
        "bbox": [-0.035, 51.595, 0.145, 51.745],
        "distanceFilter": {
            "maxMinutesFromForestBoundary": MAX_WALK_MINUTES_FROM_BOUNDARY,
            "maxMinutesFromForestBoundaryTransport": MAX_TRANSPORT_WALK_MINUTES_FROM_BOUNDARY,
            "walkingSpeedMPerMin": WALKING_SPEED_M_PER_MIN,
            "maxDistanceMetres": round(MAX_DISTANCE_FROM_BOUNDARY_METRES, 1),
            "maxDistanceMetresTransport": round(MAX_TRANSPORT_DISTANCE_FROM_BOUNDARY_METRES, 1),
            "boundaryFile": "data/epping-forest-land.geojson",
        },
    },
    "features": features,
}

GEOJSON_PATH.write_text(json.dumps(geojson, indent=2) + "\n", encoding="utf-8")

counts = {}
for feature in features:
    key = feature["properties"].get("category") or "unknown"
    counts[key] = counts.get(key, 0) + 1

print(f"Wrote {len(features)} features")
for key in sorted(counts, key=lambda k: counts[k], reverse=True):
    print(f"{key}: {counts[key]}")
