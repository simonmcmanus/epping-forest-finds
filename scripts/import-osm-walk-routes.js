#!/usr/bin/env node
"use strict";
// Imports real route lines from OpenStreetMap relations into data/walks-trails.json, and the publisher links from the
// walk package's source-assets file as `sourceAssets`. Usage (the package files live on the owner's walk-data branch):
//
//   node scripts/import-osm-walk-routes.js <osm-routes.geojson> <source-assets.json>
//
// Each relation's members are joined end to end into one line, simplified to about 6 m (Douglas-Peucker) and rounded to
// 5 decimals. The Essex Way relation runs 130 km to Stratford St Mary, so only its first stretch from Epping is kept
// (a long line would break the map framing for a town view); the walk says so in `distanceText`. Publisher leaflets,
// guides and GPX files are linked only, never copied. Re-running on the same inputs gives the same file.

const fs = require("node:fs");
const path = require("node:path");
const { loadAppRules } = require("./report/map-inventory.js");
const { loadTowns, townForPoint } = require("./lib/towns.js");

const FILE = path.join(__dirname, "..", "data", "walks-trails.json");
const TOLERANCE_METRES = 6;
const ESSEX_WAY_KEEP_KM = 12;
const ESSEX_WAY_FULL_KM = 130;
const REUSE_STATUS = "link-only";
const KIND_LABELS = {
  "leaflet-pdf": "Publisher leaflet (PDF)",
  "guide-pdf": "Publisher guide (PDF)",
  "route-guide-pdf": "Publisher guide (PDF)",
  "written-guide-pdf": "Publisher guide (PDF)",
  "gpx-download-page": "GPX download page",
};
const REPLACED = new Set(["epping-forest-big-walk", "london-loop-section-19", "london-loop-section-20", "essex-way-epping-start"]);

const { distanceMetres } = loadAppRules();
const dist = (a, b) => distanceMetres(a[1], a[0], b[1], b[0]);

/** Joins disconnected members into one line: always continue from the nearest unused end, reversing a member if needed. */
function chain(parts) {
  const rest = parts.map((part) => part.slice());
  // Start from the member whose far end is furthest from every other member's ends: the west or south tip of the route.
  let startIndex = 0;
  let best = -1;
  rest.forEach((part, i) => {
    for (const end of [part[0], part[part.length - 1]]) {
      const nearest = Math.min(...rest.flatMap((other, j) => (j === i ? [] : [dist(end, other[0]), dist(end, other[other.length - 1])])));
      if (nearest > best) { best = nearest; startIndex = i; }
    }
  });
  let line = rest.splice(startIndex, 1)[0];
  // Orient the first member so its unconnected end comes first.
  const head = line[0];
  const tail = line[line.length - 1];
  const gap = (end) => Math.min(...rest.flatMap((other) => [dist(end, other[0]), dist(end, other[other.length - 1])]));
  if (rest.length && gap(head) < gap(tail)) line = line.reverse();
  while (rest.length) {
    const end = line[line.length - 1];
    let pick = 0;
    let reverse = false;
    let nearest = Infinity;
    rest.forEach((part, i) => {
      const a = dist(end, part[0]);
      const b = dist(end, part[part.length - 1]);
      if (a < nearest) { nearest = a; pick = i; reverse = false; }
      if (b < nearest) { nearest = b; pick = i; reverse = true; }
    });
    const next = rest.splice(pick, 1)[0];
    if (reverse) next.reverse();
    // A member that only doubles back over the line adds nothing; the nearest-end rule above already ordered the rest.
    line = line.concat(next);
  }
  return line;
}

function simplify(points, toleranceMetres) {
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const lat0 = (points[0][1] * Math.PI) / 180;
  const xy = points.map(([lon, lat]) => [lon * 111320 * Math.cos(lat0), lat * 110540]);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1;
    let farDist = toleranceMetres;
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    for (let i = a + 1; i < b; i += 1) {
      const t = len2 ? Math.max(0, Math.min(1, ((xy[i][0] - ax) * (bx - ax) + (xy[i][1] - ay) * (by - ay)) / len2)) : 0;
      const d = Math.hypot(xy[i][0] - (ax + t * (bx - ax)), xy[i][1] - (ay + t * (by - ay)));
      if (d > farDist) { far = i; farDist = d; }
    }
    if (far > -1) { keep[far] = true; stack.push([a, far], [far, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

const round = (points) => points.map(([lon, lat]) => [Number(lon.toFixed(5)), Number(lat.toFixed(5))]).filter((p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);

function lengthKm(points) {
  let metres = 0;
  for (let i = 1; i < points.length; i += 1) metres += dist(points[i - 1], points[i]);
  return metres / 1000;
}

function clipToKm(points, km) {
  let metres = 0;
  for (let i = 1; i < points.length; i += 1) {
    metres += dist(points[i - 1], points[i]);
    if (metres >= km * 1000) return points.slice(0, i + 1);
  }
  return points;
}

/** The longest member of a MultiLineString, or the line itself for a LineString. */
function longestLine(geometry) {
  if (geometry.type === "LineString") return geometry.coordinates;
  return geometry.coordinates.reduce((a, b) => (b.length > a.length ? b : a));
}

/**
 * The line a relation's geometry gives before it is simplified. A LineString is used as it is; a MultiLineString's members
 * are chained end to end. The Essex Way keeps only its first ESSEX_WAY_KEEP_KM: from a LineString, its start; from a
 * MultiLineString, its longest member. Any other geometry is an error, not a silent empty route.
 */
function routeLineFor(id, geometry) {
  const type = geometry && geometry.type;
  if (type !== "LineString" && type !== "MultiLineString") throw new Error(`${id}: expected a LineString or MultiLineString, got ${type}`);
  if (id === "essex-way-epping-start") {
    const line = longestLine(geometry);
    return clipToKm(line, ESSEX_WAY_KEEP_KM);
  }
  return type === "LineString" ? geometry.coordinates : chain(geometry.coordinates);
}

function main(geojsonPath, assetsPath) {
  const doc = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const features = JSON.parse(fs.readFileSync(geojsonPath, "utf8")).features;
  const assets = JSON.parse(fs.readFileSync(assetsPath, "utf8")).assets;
  const towns = loadTowns();
  const byId = new Map(doc.walks.map((walk) => [walk.id, walk]));

  for (const feature of features) {
    const id = feature.id;
    const walk = byId.get(id);
    if (!walk || !REPLACED.has(id)) throw new Error(`no walk for feature ${id}`);
    const line = routeLineFor(id, feature.geometry);
    const route = round(simplify(line, TOLERANCE_METRES));
    const relation = feature.properties.osmRelation;
    const entering = [walk.town];
    for (const [lon, lat] of [[walk.start.lon, walk.start.lat], ...route]) {
      const town = townForPoint(towns, lon, lat);
      if (town && !entering.includes(town.slug)) entering.push(town.slug);
    }
    const links = [...new Set([...walk.attribution.sourceLinks, `https://www.openstreetmap.org/relation/${relation}`])];
    walk.towns = entering;
    walk.routeKind = "osm";
    walk.geometryStatus = "Route from OpenStreetMap (ODbL), simplified";
    walk.osmRelation = relation;
    walk.attribution = {
      text: `Route from OpenStreetMap, ODbL (relation ${relation}), simplified. © OpenStreetMap contributors. Walk details: ${walk.group || "the route's publisher"}.`,
      sourceLinks: links,
    };
    if (id === "essex-way-epping-start") {
      delete walk.km;
      walk.distanceText = `First ${ESSEX_WAY_KEEP_KM} km shown (the Essex Way is ${ESSEX_WAY_FULL_KM} km from Epping to Stratford St Mary)`;
      walk.routeNote = `Only the first ${ESSEX_WAY_KEEP_KM} km from Epping is drawn. Follow the source for the rest of the route.`;
    } else if (!walk.km) {
      walk.km = Number(lengthKm(route).toFixed(1));
    }
    walk.route = route;
    console.log(id, `${route.length} points`, `${lengthKm(route).toFixed(1)} km`, walk.towns.join(","));
  }

  for (const asset of assets) {
    if (!/^https:\/\//.test(asset.url)) throw new Error(`not https: ${asset.url}`);
    const label = KIND_LABELS[asset.assetType];
    if (!label) throw new Error(`unknown asset type ${asset.assetType}`);
    for (const id of asset.walkIds) {
      const walk = byId.get(id);
      if (!walk) { console.warn(`source asset for unknown walk ${id}`); continue; }
      (walk.sourceAssets = walk.sourceAssets || []).push({ label, url: asset.url, kind: asset.assetType, reuseStatus: REUSE_STATUS });
    }
  }
  // Deterministic: a walk's assets are written once, in file order, however often this runs.
  for (const walk of doc.walks) if (walk.sourceAssets) walk.sourceAssets = walk.sourceAssets.filter((a, i, all) => all.findIndex((b) => b.url === a.url) === i);
  fs.writeFileSync(FILE, `${JSON.stringify(doc)}\n`);
}

module.exports = { longestLine, clipToKm, routeLineFor, chain, simplify, main };

if (require.main === module) {
  if (process.argv.length < 4) {
    console.error("Usage: node scripts/import-osm-walk-routes.js <osm-routes.geojson> <source-assets.json>");
    process.exit(1);
  }
  main(path.resolve(process.argv[2]), path.resolve(process.argv[3]));
}
