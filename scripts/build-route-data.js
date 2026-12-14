"use strict";

/* Build reusable route records from attributed OpenStreetMap relations.
 * Publisher-only walks are emitted with an empty route and a permission note.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const WALKS_DIR = path.join(ROOT, "data", "walks");
const OUTPUT = path.join(WALKS_DIR, "route-data.json");
const SPACING_METRES = 35;
const OSM_LICENCE = "ODbL 1.0; © OpenStreetMap contributors";

const NO_ROUTE_IDS = [
  "nazeing-country-walk",
  "roydon-country-walk",
  "sheering-country-walk",
  "moreton-magdalen-laver-country-walk",
  "ongar-to-moreton-country-walk",
  "epping-theydon-country-walk",
  "theydon-bois-country-walk",
  "chigwell-country-walk",
  "abridge-country-walk",
  "lambourne-country-walk",
  "greensted-country-walk",
  "discovering-britain-chingford-plain-walk",
  "green-link-walk-section-1",
  "trxo-epping-forest-from-chingford",
  "waltham-abbey-gardens-dragonfly-sanctuary-cornmill-meadows",
  "lee-valley-wild-fowl-walk",
  "brambly-hedge-trail",
  "forest-way",
  "beech-trail-legacy",
];

const STOPS = {
  manorPark: { name: "Manor Park station", lat: 51.5526022, lng: 0.0466015 },
  wansteadFlats: { name: "Wanstead Flats", lat: 51.5590923, lng: 0.0330112 },
  perchPond: { name: "Perch Pond", lat: 51.5653317, lng: 0.0469254 },
  leytonstone: { name: "Leytonstone station", lat: 51.5688065, lng: 0.0091252 },
  highamsPark: { name: "Highams Park station", lat: 51.6083308, lng: -0.0000983 },
  chingford: { name: "Chingford station", lat: 51.6330874, lng: 0.0098171 },
  highBeach: { name: "High Beach", lat: 51.6656129, lng: 0.0396133 },
  bellCommon: { name: "Bell Common", lat: 51.6927741, lng: 0.1057101 },
  greatWaltham: { name: "Great Waltham", lat: 51.7937081, lng: 0.4567737 },
};

function haversineKm(a, b) {
  const earthRadius = 6371.0088;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const dLat = lat2 - lat1;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return (2 * earthRadius * Math.asin(Math.sqrt(x)));
}

function distanceToTarget(point, target) {
  const latScale = 111.32;
  const lngScale = 111.32 * Math.cos((target[1] * Math.PI) / 180);
  return Math.hypot((point[0] - target[0]) * lngScale, (point[1] - target[1]) * latScale);
}

function featureSegments(feature) {
  return feature.geometry.type === "MultiLineString" ? feature.geometry.coordinates : [feature.geometry.coordinates];
}

function joinBigWalkSegments(feature) {
  // The relation contains two duplicate connector fragments and six usable
  // ordered components. One 112 m relation gap is joined with a foot-routed
  // OSM path, rather than a straight line.
  const segments = featureSegments(feature);
  const osmFootConnector = [
    [0.09253, 51.689054],
    [0.092702, 51.689057],
    [0.092894, 51.68906],
    [0.093004, 51.689067],
    [0.093076, 51.689063],
    [0.093378, 51.689051],
    [0.093589, 51.689025],
    [0.09377, 51.688956],
    [0.093814, 51.688924],
    [0.093946, 51.688838],
    [0.094039, 51.688823],
    [0.094124, 51.688836],
  ];
  return [segments[0], segments[1], osmFootConnector, segments[2], segments[6], segments[3], segments[4]];
}

function totalLength(segments) {
  return segments.reduce((total, segment) => total + segment.slice(1).reduce((sum, point, index) => sum + haversineKm(segment[index], point), 0), 0);
}

function nearestPosition(segments, target) {
  let best = { distance: Infinity, segment: 0, index: 0 };
  segments.forEach((segment, segmentIndex) => {
    segment.forEach((point, index) => {
      const distance = distanceToTarget(point, target);
      if (distance < best.distance) best = { distance, segment: segmentIndex, index };
    });
  });
  return best;
}

function sliceSegments(segments, start, end) {
  const output = [];
  for (let segmentIndex = start.segment; segmentIndex <= end.segment; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    const from = segmentIndex === start.segment ? start.index : 0;
    const to = segmentIndex === end.segment ? end.index : segment.length - 1;
    if (to >= from) output.push(segment.slice(from, to + 1));
  }
  return output.filter((point, index) => index === 0 || point[0] !== output[index - 1][0] || point[1] !== output[index - 1][1]);
}

function resample(segments) {
  const output = [];
  for (const segment of segments) {
    if (!segment.length) continue;
    if (!output.length || output.at(-1)[0] !== segment[0][1] || output.at(-1)[1] !== segment[0][0]) {
      output.push([Number(segment[0][1].toFixed(6)), Number(segment[0][0].toFixed(6))]);
    }
    let carry = 0;
    for (let index = 1; index < segment.length; index += 1) {
      const from = segment[index - 1];
      const to = segment[index];
      const lengthKm = haversineKm(from, to);
      if (!lengthKm) continue;
      let travelled = SPACING_METRES / 1000 - carry;
      while (travelled <= lengthKm) {
        const fraction = travelled / lengthKm;
        output.push([
          Number((from[1] + (to[1] - from[1]) * fraction).toFixed(6)),
          Number((from[0] + (to[0] - from[0]) * fraction).toFixed(6)),
        ]);
        travelled += SPACING_METRES / 1000;
      }
      carry = lengthKm - (travelled - SPACING_METRES / 1000);
      if (carry < 0) carry = 0;
    }
    const last = segment.at(-1);
    const lastPoint = [Number(last[1].toFixed(6)), Number(last[0].toFixed(6))];
    const previous = output.at(-1);
    if (!previous || previous[0] !== lastPoint[0] || previous[1] !== lastPoint[1]) output.push(lastPoint);
  }
  return output.filter((point, index) => index === 0 || point[0] !== output[index - 1][0] || point[1] !== output[index - 1][1]);
}

function stopList(...stops) {
  return stops.map((stop) => ({ name: stop.name, lat: stop.lat, lng: stop.lng }));
}

function openRoute(id, km, source, segments, stops) {
  return {
    id,
    km: Number(km.toFixed(3)),
    source,
    licence: OSM_LICENCE,
    route: resample(segments),
    stops: stopList(...stops),
  };
}

function publisherOnly(id, additionalById) {
  const walk = additionalById.get(id);
  return {
    id,
    km: null,
    source: walk.sourceUrls.join(" | "),
    licence: "Publisher route/leaflet; no reusable route licence identified — ask the publisher for permission before copying.",
    route: [],
    stops: [],
  };
}

function main() {
  const additional = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "additional-walks.json"), "utf8"));
  const additionalById = new Map(additional.walks.map((walk) => [walk.id, walk]));
  const osm = JSON.parse(fs.readFileSync(path.join(WALKS_DIR, "osm-routes.geojson"), "utf8"));
  const osmById = new Map(osm.features.map((feature) => [feature.id, feature]));

  const bigWalkSegments = joinBigWalkSegments(osmById.get("epping-forest-big-walk"));
  const bigWalkLength = totalLength(bigWalkSegments);
  const leytonstone = [STOPS.leytonstone.lng, STOPS.leytonstone.lat];
  const highamsPark = [STOPS.highamsPark.lng, STOPS.highamsPark.lat];
  const chingford = [STOPS.chingford.lng, STOPS.chingford.lat];
  const highBeach = [STOPS.highBeach.lng, STOPS.highBeach.lat];
  const bellCommon = [STOPS.bellCommon.lng, STOPS.bellCommon.lat];

  const sectionEnds = [leytonstone, highamsPark, chingford, highBeach, bellCommon].map((target) => nearestPosition(bigWalkSegments, target));
  const sectionStarts = [{ segment: 0, index: 0 }, ...sectionEnds.slice(0, -1)];
  const sections = [
    ["big-walk-section-1", "Big Walk Section 1: Manor Park to Leytonstone", [STOPS.manorPark, STOPS.wansteadFlats, STOPS.perchPond, STOPS.leytonstone]],
    ["big-walk-section-2", "Big Walk Section 2: Leytonstone to Highams Park", [STOPS.leytonstone, STOPS.highamsPark]],
    ["big-walk-section-3", "Big Walk Section 3: Highams Park to Chingford", [STOPS.highamsPark, STOPS.chingford]],
    ["big-walk-section-4", "Big Walk Section 4: Chingford to High Beach", [STOPS.chingford, STOPS.highBeach]],
    ["big-walk-section-5", "Big Walk Section 5: High Beach to Epping", [STOPS.highBeach, STOPS.bellCommon]],
  ];

  const records = [
    openRoute(
      "epping-forest-big-walk",
      bigWalkLength,
      "OSM relation 3518713: https://www.openstreetmap.org/relation/3518713; 119 m OSM foot-routed connector fills a mapped relation gap",
      bigWalkSegments,
      [STOPS.manorPark, STOPS.wansteadFlats, STOPS.perchPond, STOPS.leytonstone, STOPS.highamsPark, STOPS.chingford, STOPS.highBeach, STOPS.bellCommon],
    ),
    ...sections.map(([id, name, stops], index) => {
      const segments = sliceSegments(bigWalkSegments, sectionStarts[index], sectionEnds[index]);
      return openRoute(id, totalLength(segments), `OSM relation 3518713: https://www.openstreetmap.org/relation/3518713 (section clip; one OSM foot-routed connector fills a mapped relation gap)`, segments, stops);
    }),
  ];

  const wansteadSegments = sliceSegments(bigWalkSegments, { segment: 0, index: 0 }, sectionEnds[0]);
  records.push(openRoute(
    "wanstead-flats-at-war",
    totalLength(wansteadSegments),
    "OSM relation 3518713: https://www.openstreetmap.org/relation/3518713 (real mapped path through Wanstead Flats)",
    wansteadSegments,
    [STOPS.manorPark, STOPS.wansteadFlats, STOPS.perchPond, STOPS.leytonstone],
  ));

  const essexFeature = osmById.get("essex-way-epping-start");
  const essexSegments = featureSegments(essexFeature);
  const greatWalthamPosition = nearestPosition(essexSegments.slice(0, 1), [STOPS.greatWaltham.lng, STOPS.greatWaltham.lat]);
  const essexToGreatWaltham = sliceSegments(essexSegments.slice(0, 1), { segment: 0, index: 0 }, greatWalthamPosition);
  const essexStart = essexToGreatWaltham[0][0];
  const essexEnd = essexToGreatWaltham.at(-1).at(-1);
  records.push(openRoute(
    "essex-way-epping-start",
    totalLength(essexToGreatWaltham),
    "OSM relation 68615: https://www.openstreetmap.org/relation/68615 (Epping to Great Waltham section)",
    essexToGreatWaltham,
    [
      { name: "Epping", lat: essexStart[1], lng: essexStart[0] },
      { name: "Great Waltham", lat: essexEnd[1], lng: essexEnd[0] },
    ],
  ));

  records.push(...NO_ROUTE_IDS.map((id) => publisherOnly(id, additionalById)));
  records.sort((a, b) => a.id.localeCompare(b.id));

  fs.writeFileSync(OUTPUT, `${JSON.stringify(records, null, 2)}\n`);
  console.log(`Wrote ${records.length} route records to ${OUTPUT}`);
  console.log(`Big Walk OSM length: ${bigWalkLength.toFixed(3)} km`);
  console.log(`Epping–Great Waltham Essex Way length: ${totalLength(essexToGreatWaltham).toFixed(3)} km`);
}

main();
