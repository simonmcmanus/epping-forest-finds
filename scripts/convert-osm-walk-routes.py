#!/usr/bin/env python3
"""Convert downloaded OpenStreetMap route relations to attributed GeoJSON.

The input files are the XML returned by /api/0.6/relation/<id>/full. The
resulting coordinates are ODbL-derived OpenStreetMap data and must retain the
attribution and licence metadata written below.
"""

import argparse
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path


ATTRIBUTION = "© OpenStreetMap contributors"
LICENSE = "Open Database License (ODbL) 1.0"


def parse_relation(source: Path, relation_id: int):
    root = ET.parse(source).getroot()
    nodes = {
        element.attrib["id"]: [
            float(element.attrib["lon"]),
            float(element.attrib["lat"]),
        ]
        for element in root.findall("node")
    }
    ways = {}
    for element in root.findall("way"):
        refs = [node.attrib["ref"] for node in element.findall("nd")]
        if refs:
            ways[element.attrib["id"]] = refs

    relations = {}
    for element in root.findall("relation"):
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in element.findall("tag")}
        members = [
            (member.attrib["type"], member.attrib["ref"])
            for member in element.findall("member")
        ]
        relations[element.attrib["id"]] = (tags, members)

    tags, members = relations[str(relation_id)]
    segments = []
    for member_type, member_ref in members:
        if member_type != "way" or member_ref not in ways:
            continue
        coordinates = [nodes[node_ref] for node_ref in ways[member_ref] if node_ref in nodes]
        if len(coordinates) >= 2:
            segments.append(coordinates)

    # Relation members are normally ordered, but some OSM relations contain
    # reversed ways. Orient each segment to meet the previous one where possible.
    ordered = []
    for segment in segments:
        if not ordered:
            ordered.append(segment)
            continue
        previous = ordered[-1][-1]
        if distance_squared(previous, segment[-1]) < distance_squared(previous, segment[0]):
            segment = list(reversed(segment))
        ordered.append(segment)

    lines = []
    current = []
    for segment in ordered:
        if not current:
            current = segment[:]
            continue
        if distance_squared(current[-1], segment[0]) < 1e-12:
            current.extend(segment[1:])
        else:
            lines.append(current)
            current = segment[:]
    if current:
        lines.append(current)

    geometry = {"type": "LineString", "coordinates": lines[0]}
    if len(lines) > 1:
        geometry = {"type": "MultiLineString", "coordinates": lines}

    return tags, geometry, len(segments), len(nodes)


def distance_squared(first, second):
    return (first[0] - second[0]) ** 2 + (first[1] - second[1]) ** 2


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "route",
        nargs="+",
        metavar="ID=PATH=FEATURE_ID",
        help="OSM relation id, downloaded XML path, and output feature id",
    )
    args = parser.parse_args()

    features = []
    for specification in args.route:
        relation_id, source_path, feature_id = specification.split("=", 2)
        tags, geometry, segment_count, node_count = parse_relation(Path(source_path), int(relation_id))
        features.append(
            {
                "type": "Feature",
                "id": feature_id,
                "geometry": geometry,
                "properties": {
                    "name": tags.get("name"),
                    "osmRelation": int(relation_id),
                    "source": f"https://www.openstreetmap.org/relation/{relation_id}",
                    "sourceLicense": LICENSE,
                    "attribution": ATTRIBUTION,
                    "memberWayCount": segment_count,
                    "nodeCount": node_count,
                },
            }
        )

    result = {
        "type": "FeatureCollection",
        "name": "Epping Forest walk route geometry from OpenStreetMap relations",
        "metadata": {
            "coordinateOrder": "[longitude, latitude]",
            "license": LICENSE,
            "attribution": ATTRIBUTION,
            "source": "https://www.openstreetmap.org/copyright",
        },
        "features": features,
    }
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(features)} route features to {args.output}")


if __name__ == "__main__":
    main()
