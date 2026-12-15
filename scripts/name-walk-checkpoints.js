#!/usr/bin/env node
"use strict";
// Gives every corner checkpoint in data/walk-checkpoints.json a short, honest name from data already in this repo.
// Veteran-tree and other checkpoints are left as they are. Deterministic: the same data always gives the same names.
//
// Naming order for a corner:
//   1. the nearest named landmark within LANDMARK_RADIUS_M (data/local-landmarks-*.geojson): "Near The Bald Faced Stag"
//   2. the nearest named road or path within WAY_RADIUS_M (data/local-roads.geojson, data/local-paths.geojson),
//      with the turn from the route line: "Left turn at Hainault Road"
//   3. otherwise the turn and the distance walked: "Left turn after 1.2 km"
// A name that repeats within a walk gets " (2)", " (3)" ... on the later ones. Nothing is invented: no history, no guessed place.
//
// Usage: node scripts/name-walk-checkpoints.js          rewrite data/walk-checkpoints.json
//        node scripts/name-walk-checkpoints.js --check  exit 1 if the file is not up to date

const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
const FILE = path.join(DATA, "walk-checkpoints.json");
const LANDMARK_RADIUS_M = 60;
const WAY_RADIUS_M = 15;
const SHARP_TURN_DEG = 130;
const M_PER_DEG = 111320;

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
}

function toXY(p, lat0) {
  return [p[0] * M_PER_DEG * Math.cos((lat0 * Math.PI) / 180), p[1] * M_PER_DEG];
}

function pointToSegmentM(p, a, b) {
  const lat0 = p[1];
  const [px, py] = toXY(p, lat0);
  const [ax, ay] = toXY(a, lat0);
  const [bx, by] = toXY(b, lat0);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function namedFeatures(files) {
  const out = [];
  for (const file of files) {
    for (const f of readJson(file).features) {
      const name = f.properties && typeof f.properties.name === "string" ? f.properties.name.trim() : "";
      if (name) out.push({ name, geometry: f.geometry });
    }
  }
  return out;
}

function nearestWithin(point, features, radius) {
  let best = null;
  for (const f of features) {
    let d = Infinity;
    if (f.geometry.type === "Point") {
      d = pointToSegmentM(point, f.geometry.coordinates, f.geometry.coordinates);
    } else if (f.geometry.type === "LineString") {
      const c = f.geometry.coordinates;
      for (let i = 1; i < c.length; i++) d = Math.min(d, pointToSegmentM(point, c[i - 1], c[i]));
    }
    if (d <= radius && (!best || d < best.d || (d === best.d && f.name < best.name))) best = { name: f.name, d };
  }
  return best && best.name;
}

// Left or right, and whether it is sharp, from the route line at the checkpoint (the checkpoint is one of its vertices).
function turnOf(route, cp) {
  let i = route.findIndex((p) => Math.abs(p[0] - cp.lon) < 1e-9 && Math.abs(p[1] - cp.lat) < 1e-9);
  if (i < 1 || i > route.length - 2) return null;
  const [ax, ay] = toXY(route[i - 1], cp.lat);
  const [bx, by] = toXY(route[i], cp.lat);
  const [cx, cy] = toXY(route[i + 1], cp.lat);
  const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
  if (!cross) return null;
  return cross > 0 ? "Left" : "Right";
}

function distancePhrase(alongM) {
  return alongM < 1000 ? `${Math.max(10, Math.round(alongM / 10) * 10)} m` : `${(alongM / 1000).toFixed(1)} km`;
}

function turnWord(side, turnDeg) {
  if (!side) return "Turn";
  return `${turnDeg >= SHARP_TURN_DEG ? "Sharp " + side.toLowerCase() : side} turn`;
}

function buildNames(doc, routes, landmarks, ways) {
  const taken = new Map();
  for (const cp of doc.checkpoints) {
    if (!cp.feature || cp.feature.type !== "corner") continue;
    const point = [cp.lon, cp.lat];
    const turn = turnWord(routes[cp.walk] ? turnOf(routes[cp.walk], cp) : null, cp.feature.turnDeg);
    const landmark = nearestWithin(point, landmarks, LANDMARK_RADIUS_M);
    let name;
    if (landmark) name = `Near ${landmark}`;
    else {
      const way = nearestWithin(point, ways, WAY_RADIUS_M);
      name = way ? `${turn} at ${way}` : `${turn} after ${distancePhrase(cp.alongM)}`;
    }
    const key = `${cp.walk}|${name}`;
    const seen = (taken.get(key) || 0) + 1;
    taken.set(key, seen);
    cp.feature.name = seen > 1 ? `${name} (${seen})` : name;
  }
  return doc;
}

function run() {
  const doc = readJson("walk-checkpoints.json");
  const routes = {};
  for (const w of [...readJson("walks.json").walks, ...readJson("walks-trails.json").walks]) if (Array.isArray(w.route)) routes[w.id] = w.route;
  const landmarks = namedFeatures(fs.readdirSync(DATA).filter((f) => /^local-landmarks-.*\.geojson$/.test(f)).sort());
  const ways = namedFeatures(["local-roads.geojson", "local-paths.geojson"]);
  for (const cp of doc.checkpoints) if (cp.feature && cp.feature.type === "corner") delete cp.feature.name;
  const next = JSON.stringify(buildNames(doc, routes, landmarks, ways), null, 1) + "\n";
  const current = fs.readFileSync(FILE, "utf8");
  if (process.argv.includes("--check")) {
    if (next !== current) {
      console.error("data/walk-checkpoints.json corner names are out of date: run node scripts/name-walk-checkpoints.js");
      process.exit(1);
    }
    return;
  }
  fs.writeFileSync(FILE, next);
  console.log("Named the corner checkpoints in data/walk-checkpoints.json");
}

if (require.main === module) run();
module.exports = { buildNames, turnOf, distancePhrase };
