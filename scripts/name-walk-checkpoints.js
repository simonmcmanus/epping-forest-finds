#!/usr/bin/env node
"use strict";
// Gives every corner checkpoint in data/walk-checkpoints.json a short, honest name for something a walker can find there,
// from data already in this repo. Veteran-tree and other checkpoints are left as they are. Deterministic: same data, same names.
// No directions are ever put in a name.
//
// Naming order for a corner:
//   1. the nearest Veteran Tree Register tree within TREE_RADIUS_M (data/trees/chunk-*.json): the tree's name from
//      data/named-trees.json when it has one ("Bedford's Oak"), otherwise its register common name ("English Oak")
//   2. the nearest named landmark within LANDMARK_RADIUS_M (data/local-landmarks-*.geojson): "Near The Bull"
//   3. the nearest named road or path within WAY_RADIUS_M (data/local-roads.geojson, data/local-paths.geojson): "Romford Road"
//   4. otherwise the plain label "Checkpoint 4" (its number in the walk)
// A name that repeats within a walk (or matches a tree checkpoint's) gets " (2)", " (3)" ... on the later ones.
//
// Usage: node scripts/name-walk-checkpoints.js          rewrite data/walk-checkpoints.json
//        node scripts/name-walk-checkpoints.js --check  exit 1 if the file is not up to date

const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
const FILE = path.join(DATA, "walk-checkpoints.json");
const TREE_RADIUS_M = 60;
const LANDMARK_RADIUS_M = 150;
const WAY_RADIUS_M = 40;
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

function registerTrees() {
  const dir = path.join(DATA, "trees");
  const named = new Map(readJson("named-trees.json").namedTrees.map((t) => [t.recordNumber, t.name]));
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => /^chunk-.*\.json$/.test(f)).sort()) {
    for (const t of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).trees || []) {
      const w = t.location && t.location.wgs84;
      const name = named.get(t.recordNumber) || (t.commonName || "").trim();
      if (!w || !name || /dead|lost|fallen|felled/i.test(t.status || "")) continue;
      out.push({ name, geometry: { type: "Point", coordinates: [w.longitude, w.latitude] } });
    }
  }
  return out;
}

function buildNames(doc, trees, landmarks, ways) {
  const taken = new Map();
  for (const cp of doc.checkpoints) {
    if (cp.feature && cp.feature.type !== "corner" && cp.feature.name) taken.set(`${cp.walk}|${cp.feature.name}`, 1);
  }
  const rule = { tree: 0, landmark: 0, way: 0, neutral: 0 };
  for (const cp of doc.checkpoints) {
    if (!cp.feature || cp.feature.type !== "corner") continue;
    const point = [cp.lon, cp.lat];
    let name = nearestWithin(point, trees, TREE_RADIUS_M);
    if (name) rule.tree++;
    else if ((name = nearestWithin(point, landmarks, LANDMARK_RADIUS_M))) {
      name = `Near ${name}`;
      rule.landmark++;
    } else if ((name = nearestWithin(point, ways, WAY_RADIUS_M))) rule.way++;
    else {
      name = `Checkpoint ${cp.order}`;
      rule.neutral++;
    }
    const key = `${cp.walk}|${name}`;
    const seen = (taken.get(key) || 0) + 1;
    taken.set(key, seen);
    cp.feature.name = seen > 1 ? `${name} (${seen})` : name;
  }
  doc.__rules = rule;
  return doc;
}

function stripRules(doc) {
  if (process.env.NAME_RULES) console.error(JSON.stringify(doc.__rules));
  delete doc.__rules;
  return doc;
}

function run() {
  const doc = readJson("walk-checkpoints.json");
  const trees = registerTrees();
  const landmarks = namedFeatures(fs.readdirSync(DATA).filter((f) => /^local-landmarks-.*\.geojson$/.test(f)).sort());
  const ways = namedFeatures(["local-roads.geojson", "local-paths.geojson"]);
  for (const cp of doc.checkpoints) if (cp.feature && cp.feature.type === "corner") delete cp.feature.name;
  const next = JSON.stringify(stripRules(buildNames(doc, trees, landmarks, ways)), null, 1) + "\n";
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
module.exports = { buildNames };
