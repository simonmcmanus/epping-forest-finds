"""Shape of the generated environment datasets.

data/local-environment.geojson holds everything the map draws except buildings, with
null-valued properties omitted and coordinates rounded to 6 dp (about 11 cm). Buildings
live in data/local-environment-buildings.geojson (5 dp, only height and building:levels),
which the app loads lazily. Both files are written from the same feature list so a
building is never duplicated between them.

Run as a script, it reshapes an existing local-environment.geojson without calling Overpass.
"""

import json
import sys
from pathlib import Path

from geojson_format import write_feature_lines

ENV_DECIMALS = 6
BUILDING_DECIMALS = 5
BUILDING_PROPERTY_KEYS = ("height", "building:levels")


def round_coordinates(value, decimals):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return round(value, decimals)
    return [round_coordinates(item, decimals) for item in value]


def drop_null_properties(properties):
    return {key: value for key, value in (properties or {}).items() if value is not None}


def _with_geometry(feature, properties, decimals):
    geometry = feature["geometry"]
    out = {"type": "Feature"}
    if "id" in feature:
        out["id"] = feature["id"]
    out["geometry"] = {"type": geometry["type"], "coordinates": round_coordinates(geometry["coordinates"], decimals)}
    out["properties"] = properties
    return out


def environment_feature(feature):
    return _with_geometry(feature, drop_null_properties(feature.get("properties")), ENV_DECIMALS)


def line_feature(feature):
    """First-load road/path shape: null properties omitted, coordinates rounded to 6 dp."""
    return _with_geometry(feature, drop_null_properties(feature.get("properties")), ENV_DECIMALS)


def reshape_line_file(path):
    """Rewrite a roads/paths GeoJSON file in place in the shipped shape, keeping feature order and the header."""
    path = Path(path)
    data = json.loads(path.read_text(encoding="utf-8"))
    header = {key: value for key, value in data.items() if key != "features"}
    features = [line_feature(f) for f in data.get("features", [])]
    write_feature_lines(path, {**header, "features": features})
    return features


def building_feature(feature):
    props = feature.get("properties") or {}
    kept = {key: props[key] for key in BUILDING_PROPERTY_KEYS if props.get(key) is not None}
    return _with_geometry(feature, kept, BUILDING_DECIMALS)


def is_building(feature):
    return (feature.get("properties") or {}).get("featureType") == "building"


def split_features(features):
    """Return (environment_features, building_features) in the shipped shape."""
    environment, buildings = [], []
    for feature in features:
        if is_building(feature):
            buildings.append(building_feature(feature))
        else:
            environment.append(environment_feature(feature))
    return environment, buildings


def write_environment_files(header, features, environment_path, buildings_path):
    environment, buildings = split_features(features)
    write_feature_lines(environment_path, {**header, "features": environment})
    write_feature_lines(buildings_path, {"type": "FeatureCollection", "features": buildings})
    return environment, buildings


def reshape_existing(environment_path):
    """Rewrite an existing environment file in place, dropping its buildings (they are in the buildings file)."""
    path = Path(environment_path)
    data = json.loads(path.read_text(encoding="utf-8"))
    environment, buildings = split_features(data.get("features", []))
    header = {key: value for key, value in data.items() if key != "features"}
    write_feature_lines(path, {**header, "features": environment})
    return environment, buildings


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--lines":
        for name in sys.argv[2:]:
            print(f"{name}: {len(reshape_line_file(name))} features")
        sys.exit(0)
    kept, dropped = reshape_existing(sys.argv[1] if len(sys.argv) > 1 else "data/local-environment.geojson")
    print(f"Kept {len(kept)} environment features; dropped {len(dropped)} buildings")
