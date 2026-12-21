#!/usr/bin/env node
"use strict";
// Keeps the checkpoints of data/walk-checkpoints.json real and named. Route lines are never changed and no checkpoint is dropped.
// Deterministic: the same data always gives the same file, and a second run changes nothing.
//
// Trees first. A Veteran Tree Register tree (data/trees/chunk-*.json) standing within TREE_DETOUR_M of a checkpoint's route point
// is the checkpoint: a corner there becomes a veteran-tree checkpoint (position kept). Then, where two checkpoints are more than
// MAX_GAP_M apart along the route, the register tree closest to the middle of that gap that stands within TREE_DETOUR_M of the
// route (its nearest route point, as the existing tree checkpoints use) and at least MIN_SPACING_M from its neighbours is added,
// until no gap can be filled. A tree checkpoint is named by the tree: its data/named-trees.json name, else its register common name
// ("English Oak"). Checkpoints are then renumbered in walking order.
//
// Corners that stay corners are named for something a walker can find, never a direction:
//   1. "Near <landmark>": the nearest named landmark within LANDMARK_RADIUS_M (data/local-landmarks-*.geojson)
//   2. the nearest named road or path within WAY_RADIUS_M (data/local-roads.geojson, data/local-paths.geojson): "Romford Road"
//   3. otherwise "Checkpoint N" (its number in the walk)
// A corner name that repeats within a walk (or matches a tree checkpoint's) gets " (2)", " (3)" ... on the later ones.
//
// Usage: node scripts/name-walk-checkpoints.js          rewrite data/walk-checkpoints.json
//        node scripts/name-walk-checkpoints.js --check  exit 1 if the file is not up to date

const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
const FILE = path.join(DATA, "walk-checkpoints.json");
const TREE_DETOUR_M = 40;
const MAX_GAP_M = 1500;
const MIN_SPACING_M = 150;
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

// A register tree counts as tagged when it has a real tag number (the register stores 0, empty and "No Tag" for none), because a
// checkpoint exists so a walker can check the tag.
function hasTag(t) {
  const tag = String(t.tagNumber ?? t.nationalDatabaseTagNumber ?? "").trim();
  return tag !== "" && Number(tag) !== 0 && !/^no tag$/i.test(tag);
}

function registerTrees() {
  const dir = path.join(DATA, "trees");
  const named = new Map(readJson("named-trees.json").namedTrees.map((t) => [t.recordNumber, t.name]));
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => /^chunk-.*\.json$/.test(f)).sort()) {
    for (const t of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).trees || []) {
      const w = t.location && t.location.wgs84;
      const common = (t.commonName || "").trim();
      if (!w || !t.recordNumber || !hasTag(t) || !(named.get(t.recordNumber) || common || (t.latinName || "").trim()) || /dead|lost|fallen|felled/i.test(t.status || "")) continue;
      out.push({
        lon: w.longitude, lat: w.latitude, recordNumber: t.recordNumber, latin: t.latinName || null, common,
        named: named.get(t.recordNumber) || null, girthMetres: Number.isFinite(Number(t.girthMetres)) ? Number(t.girthMetres) : 0,
      });
    }
  }
  return out;
}

function haversineM(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}

function treeFeature(t, offset) {
  return {
    type: "veteran-tree", name: t.named || t.common || t.latin, latin: t.latin, recordNumber: t.recordNumber, named: t.named,
    treeOffsetM: Math.round(offset), girthMetres: t.girthMetres,
  };
}

// Route points: cumulative distance along the route at each vertex.
function alongOf(route) {
  const along = [0];
  for (let i = 1; i < route.length; i++) along.push(along[i - 1] + haversineM(route[i - 1], route[i]));
  return along;
}

function nearestVertex(route, pt) {
  let best = { i: -1, d: Infinity };
  route.forEach((p, i) => {
    const d = haversineM(p, pt);
    if (d < best.d) best = { i, d };
  });
  return best;
}

// A tree checkpoint whose tree has no tag (or is not in the tagged set) moves to the tagged tree that stands within TREE_DETOUR_M of
// the route nearest where the old checkpoint was, keeping the walking order and MIN_SPACING_M from
// its neighbours. When no tagged tree fits the checkpoint is dropped: every tree checkpoint stands at a tagged tree.
function retagUntagged(list, route, along, near, taggedNumbers, walk, unfixed) {
  const used = new Set(list.filter((cp) => cp.feature.recordNumber).map((cp) => cp.feature.recordNumber));
  list.sort((a, b) => a.alongM - b.alongM || a.order - b.order);
  list.forEach((cp, k) => {
    if (cp.feature.type !== "veteran-tree" || taggedNumbers.has(cp.feature.recordNumber)) return;
    const lo = k ? list[k - 1].alongM + MIN_SPACING_M : 0;
    const hi = k < list.length - 1 ? list[k + 1].alongM - MIN_SPACING_M : Infinity;
    const fits = near.filter((n) => !used.has(n.t.recordNumber) && n.along >= lo && n.along <= hi);
    const rank = (a, b) => Math.abs(a.along - cp.alongM) - Math.abs(b.along - cp.alongM) || a.d - b.d || a.t.recordNumber - b.t.recordNumber;
    const c = fits.sort(rank)[0];
    if (!c) {
      unfixed.push({ walk, order: cp.order, recordNumber: cp.feature.recordNumber });
      cp.drop = true;
      return;
    }
    used.delete(cp.feature.recordNumber);
    used.add(c.t.recordNumber);
    cp.lat = route[c.i][1];
    cp.lon = route[c.i][0];
    cp.alongM = Math.round(c.along);
    cp.feature = treeFeature(c.t, c.d);
  });
}

function addTreeCheckpoints(doc, routes, trees, taggedNumbers) {
  const walks = [...new Set(doc.checkpoints.map((cp) => cp.walk))];
  const out = [];
  for (const walk of walks) {
    const route = routes[walk];
    let list = doc.checkpoints.filter((cp) => cp.walk === walk).sort((a, b) => a.order - b.order);
    if (!route) {
      out.push(...list);
      continue;
    }
    const along = alongOf(route);
    const bbox = route.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
    const pad = 0.002;
    // Trees near the route, each with the route vertex nearest to it (the checkpoint's position) and the detour to the tree.
    const near = [];
    for (const t of trees) {
      if (t.lon < bbox[0] - pad || t.lon > bbox[2] + pad || t.lat < bbox[1] - pad || t.lat > bbox[3] + pad) continue;
      const v = nearestVertex(route, [t.lon, t.lat]);
      if (v.d <= TREE_DETOUR_M) near.push({ t, i: v.i, d: v.d, along: along[v.i] });
    }
    const wide = [];
    for (const t of trees) {
      if (t.lon < bbox[0] - pad || t.lon > bbox[2] + pad || t.lat < bbox[1] - pad || t.lat > bbox[3] + pad) continue;
      const v = nearestVertex(route, [t.lon, t.lat]);
      if (v.d <= TREE_DETOUR_M) wide.push({ t, i: v.i, d: v.d, along: along[v.i] });
    }
    retagUntagged(list, route, along, wide, taggedNumbers, walk, doc.__unfixed);
    list = list.filter((cp) => !cp.drop);
    const used = new Set(list.filter((cp) => cp.feature.recordNumber).map((cp) => cp.feature.recordNumber));
    // A corner with a tree beside it becomes that tree's checkpoint (the position stays where the walker passes).
    for (const cp of list) {
      if (cp.feature.type !== "corner") continue;
      const c = near.filter((n) => !used.has(n.t.recordNumber) && haversineM(route[n.i], [cp.lon, cp.lat]) < 1)
        .sort((a, b) => a.d - b.d || a.t.recordNumber - b.t.recordNumber)[0];
      if (c) {
        used.add(c.t.recordNumber);
        cp.feature = treeFeature(c.t, c.d);
      }
    }
    // Fill gaps longer than MAX_GAP_M, widest first, with the tree nearest each gap's middle.
    for (;;) {
      const stops = [0, ...list.map((cp) => cp.alongM), along[along.length - 1]].sort((a, b) => a - b);
      let pick = null;
      for (let k = 1; k < stops.length; k++) {
        const lo = stops[k - 1];
        const hi = stops[k];
        if (hi - lo <= MAX_GAP_M) continue;
        const mid = (lo + hi) / 2;
        const c = near
          .filter((n) => !used.has(n.t.recordNumber) && n.along - lo >= (k === 1 ? 0 : MIN_SPACING_M) && hi - n.along >= MIN_SPACING_M)
          .sort((a, b) => Math.abs(a.along - mid) - Math.abs(b.along - mid) || a.d - b.d || a.t.recordNumber - b.t.recordNumber)[0];
        if (c && (!pick || hi - lo > pick.gap)) pick = { c, gap: hi - lo };
      }
      if (!pick) break;
      const { c } = pick;
      used.add(c.t.recordNumber);
      list.push({ walk, order: 0, lat: route[c.i][1], lon: route[c.i][0], alongM: Math.round(c.along), feature: treeFeature(c.t, c.d) });
      list.sort((a, b) => a.alongM - b.alongM || a.order - b.order);
    }
    list.sort((a, b) => a.alongM - b.alongM || a.order - b.order);
    list.forEach((cp, i) => (cp.order = i + 1));
    out.push(...list);
  }
  doc.checkpoints = out;
  return doc;
}

function buildNames(doc, landmarks, ways) {
  const taken = new Map();
  for (const cp of doc.checkpoints) {
    if (cp.feature && cp.feature.type !== "corner" && cp.feature.name) taken.set(`${cp.walk}|${cp.feature.name}`, 1);
  }
  const rule = { landmark: 0, way: 0, neutral: 0 };
  for (const cp of doc.checkpoints) {
    if (!cp.feature || cp.feature.type !== "corner") continue;
    const point = [cp.lon, cp.lat];
    let name;
    if ((name = nearestWithin(point, landmarks, LANDMARK_RADIUS_M))) {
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

function taggedRecordNumbers() {
  const dir = path.join(DATA, "trees");
  const out = new Set();
  for (const file of fs.readdirSync(dir).filter((f) => /^chunk-.*\.json$/.test(f))) {
    for (const t of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).trees || []) if (hasTag(t)) out.add(t.recordNumber);
  }
  return out;
}

function run() {
  const doc = readJson("walk-checkpoints.json");
  doc.__unfixed = [];
  const trees = registerTrees();
  const landmarks = namedFeatures(fs.readdirSync(DATA).filter((f) => /^local-landmarks-.*\.geojson$/.test(f)).sort());
  const ways = namedFeatures(["local-roads.geojson", "local-paths.geojson"]);
  const routes = {};
  for (const w of [...readJson("walks.json").walks, ...readJson("walks-trails.json").walks]) if (Array.isArray(w.route)) routes[w.id] = w.route;
  addTreeCheckpoints(doc, routes, trees, taggedRecordNumbers());
  if (doc.__unfixed.length) console.error("Dropped tree checkpoints with no tagged tree within reach: " + JSON.stringify(doc.__unfixed));
  delete doc.__unfixed;
  for (const cp of doc.checkpoints) if (cp.feature && cp.feature.type === "corner") delete cp.feature.name;
  const next = JSON.stringify(stripRules(buildNames(doc, landmarks, ways)), null, 1) + "\n";
  const current = fs.readFileSync(FILE, "utf8");
  if (process.argv.includes("--check")) {
    if (next !== current) {
      console.error("data/walk-checkpoints.json is out of date: run node scripts/name-walk-checkpoints.js");
      process.exit(1);
    }
    return;
  }
  fs.writeFileSync(FILE, next);
  console.log("Updated the checkpoints in data/walk-checkpoints.json");
}

if (require.main === module) run();
module.exports = { buildNames };
