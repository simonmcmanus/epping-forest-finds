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
// Coin stops. Every walk with a route (data/walks.json and data/walks-trails.json; a start-only walk has no route) is then topped up
// to about one coin-earning tree checkpoint per 20 minutes of walking (WALK_M_PER_MIN, the app's 5 km/h): target = max(1, round(route
// metres / COIN_STOP_M)), counting the tree checkpoints it has; none is ever removed and a walk at or over its target gets none. A new
// coin stop is a tagged register tree (not "almost dead" in its comments) that stands within COIN_TREE_M (15 m, by true point-to-segment
// distance to the route line) of the route, so no detour; the checkpoint sits on the nearest route point and has coinStop: true. The
// first goes near the route's point farthest from its start (within FAR_WINDOW_M along the route), so people finish the walk; the rest
// take one equal slice each of the route between END_MARGIN_M from either end, never within COIN_SPACING_M of another tree checkpoint.
// Within a slice the tree is the most interesting: a data/named-trees.json tree, then the largest girth, then the nearest to the route,
// then the lowest record number. A walk with no such tree gets none (the tree distance is never stretched). The 40 m gap-fill above
// runs only for walks that had checkpoints before this pass (no coinStop on them); a walk given only coin stops keeps the tight rule.
// The per-walk report goes to $COIN_STOPS_REPORT (default none).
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
// A tree checkpoint whose tree has no tag cannot be verified: it is swapped for the nearest tagged tree within this detour.
const TAGGED_DETOUR_M = 60;
const MAX_GAP_M = 1500;
const MIN_SPACING_M = 150;
const LANDMARK_RADIUS_M = 150;
const WAY_RADIUS_M = 40;
const M_PER_DEG = 111320;
const COIN_TREE_M = 15;
const WALK_M_PER_MIN = 5000 / 60;
const COIN_STOP_M = 20 * WALK_M_PER_MIN;
const COIN_SPACING_M = 300;
const END_MARGIN_M = 150;
const FAR_WINDOW_M = 400;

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
      const common = (t.commonName || "").trim();
      // Only a tagged tree can be verified, so only a tagged tree is a checkpoint (not null, empty, "0" or "No Tag").
      const tag = t.tagNumber == null ? "" : String(t.tagNumber).trim();
      if (!tag || Number(tag) === 0 || /^no\s*tag/i.test(tag)) continue;
      if (!w || !t.recordNumber || !(named.get(t.recordNumber) || common) || /dead|lost|fallen|felled/i.test(t.status || "")) continue;
      out.push({
        tag, almostDead: /almost dead/i.test(t.comments || ""),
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
    type: "veteran-tree", name: t.named || t.common, latin: t.latin, recordNumber: t.recordNumber, named: t.named,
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

// The turn (degrees, 0-180) of the route at a vertex, from the bearings of the segments either side.
function turnAt(route, i) {
  const a = route[Math.max(0, i - 1)];
  const b = route[i];
  const c = route[Math.min(route.length - 1, i + 1)];
  const bearing = (p, q) => Math.atan2((q[0] - p[0]) * Math.cos((p[1] * Math.PI) / 180), q[1] - p[1]);
  let d = Math.abs(((bearing(b, c) - bearing(a, b)) * 180) / Math.PI) % 360;
  if (d > 180) d = 360 - d;
  return Math.round(d);
}

function addTreeCheckpoints(doc, routes, trees, legacyWalks) {
  const walks = [...new Set(doc.checkpoints.map((cp) => cp.walk))];
  const out = [];
  for (const walk of walks) {
    const route = routes[walk];
    const list = doc.checkpoints.filter((cp) => cp.walk === walk).sort((a, b) => a.order - b.order);
    if (!route || !legacyWalks.has(walk)) {
      out.push(...list);
      continue;
    }
    const along = alongOf(route);
    const bbox = route.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
    const pad = 0.002;
    // Trees near the route, each with the route vertex nearest to it (the checkpoint's position) and the detour to the tree.
    const near = [];
    const wide = [];
    for (const t of trees) {
      if (t.lon < bbox[0] - pad || t.lon > bbox[2] + pad || t.lat < bbox[1] - pad || t.lat > bbox[3] + pad) continue;
      const v = nearestVertex(route, [t.lon, t.lat]);
      if (v.d <= TAGGED_DETOUR_M) wide.push({ t, i: v.i, d: v.d, along: along[v.i] });
      if (v.d <= TREE_DETOUR_M) near.push({ t, i: v.i, d: v.d, along: along[v.i] });
    }
    const used = new Set(list.filter((cp) => cp.feature.recordNumber).map((cp) => cp.feature.recordNumber));
    // A tree checkpoint whose tree is not a tagged register tree (so cannot be verified) takes the nearest tagged tree beside the
    // route nearby, else it falls back to a corner where the walker passes.
    const taggedIds = new Set(trees.map((t) => t.recordNumber));
    for (const cp of list) {
      if (cp.feature.type !== "veteran-tree" || taggedIds.has(cp.feature.recordNumber)) continue;
      const here = nearestVertex(route, [cp.lon, cp.lat]).i;
      const c = wide
        .filter((n) => !used.has(n.t.recordNumber) && Math.abs(n.along - along[here]) <= MAX_GAP_M)
        .sort((a, b) => a.d - b.d || a.t.recordNumber - b.t.recordNumber)[0];
      if (c) {
        used.add(c.t.recordNumber);
        cp.lat = route[c.i][1];
        cp.lon = route[c.i][0];
        cp.alongM = Math.round(c.along);
        cp.feature = treeFeature(c.t, c.d);
      } else {
        cp.feature = { type: "corner", turnDeg: turnAt(route, here) };
      }
    }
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

// The nearest point of a route to a tree, by true point-to-segment distance: { d metres, point [lon, lat], along metres }.
function projectOnRoute(route, along, p) {
  let best = null;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    const b = route[i];
    const [px, py] = toXY(p, p[1]);
    const [ax, ay] = toXY(a, p[1]);
    const [bx, by] = toXY(b, p[1]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (!best || d < best.d) {
      const point = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      best = { d, point, along: along[i - 1] + haversineM(a, point) };
    }
  }
  return best;
}

// The most interesting tree first: named, then the largest girth, then the nearest the route, then the lowest record number.
const byInterest = (a, b) => (b.t.named ? 1 : 0) - (a.t.named ? 1 : 0) || b.t.girthMetres - a.t.girthMetres || a.d - b.d || a.t.recordNumber - b.t.recordNumber;

function addCoinStops(doc, walks, trees, report) {
  const byWalk = new Map();
  for (const cp of doc.checkpoints) {
    if (!byWalk.has(cp.walk)) byWalk.set(cp.walk, []);
    byWalk.get(cp.walk).push(cp);
  }
  const out = [];
  const walkIds = new Set(walks.map((w) => w.id));
  for (const walk of walks) {
    const route = walk.route;
    const list = (byWalk.get(walk.id) || []).sort((a, b) => a.order - b.order);
    const along = alongOf(route);
    const total = along[along.length - 1];
    const trees0 = list.filter((cp) => cp.feature.type === "veteran-tree");
    const target = Math.max(1, Math.round(total / COIN_STOP_M));
    const need = Math.max(0, target - trees0.length);
    const row = { walk, km: total / 1000, minutes: total / WALK_M_PER_MIN, target, existing: trees0.length, added: [], nearest: null };
    report.push(row);
    const used = new Set(trees0.map((cp) => cp.feature.recordNumber));
    const bbox = route.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
    const pad = 0.003;
    const cands = [];
    let nearest = Infinity;
    for (const t of trees) {
      if (t.almostDead || used.has(t.recordNumber)) continue;
      if (t.lon < bbox[0] - pad || t.lon > bbox[2] + pad || t.lat < bbox[1] - pad || t.lat > bbox[3] + pad) continue;
      const pr = projectOnRoute(route, along, [t.lon, t.lat]);
      nearest = Math.min(nearest, pr.d);
      if (pr.d <= COIN_TREE_M) cands.push({ t, d: pr.d, point: pr.point, along: pr.along });
    }
    row.nearest = need && !cands.length ? nearest : null;
    const chosen = list.filter((cp) => cp.feature.type === "veteran-tree").map((cp) => cp.alongM);
    const eligible = (c) => c.along >= END_MARGIN_M && c.along <= total - END_MARGIN_M && chosen.every((a) => Math.abs(a - c.along) >= COIN_SPACING_M);
    const picks = [];
    const take = (c) => {
      if (!c) return;
      chosen.push(c.along);
      used.add(c.t.recordNumber);
      picks.push(c);
    };
    if (need) {
      let far = 0;
      route.forEach((p, i) => {
        if (haversineM(route[0], p) > haversineM(route[0], route[far])) far = i;
      });
      const farCand = cands.filter((c) => eligible(c) && Math.abs(c.along - along[far]) <= FAR_WINDOW_M).sort(byInterest)[0];
      take(farCand);
      const room = total - 2 * END_MARGIN_M;
      for (let k = 0; k < need && picks.length < need; k++) {
        const lo = END_MARGIN_M + (room * k) / need;
        const hi = END_MARGIN_M + (room * (k + 1)) / need;
        if (farCand && farCand.along >= lo && farCand.along < hi) continue;
        take(cands.filter((c) => !used.has(c.t.recordNumber) && eligible(c) && c.along >= lo && c.along < hi).sort(byInterest)[0]);
      }
      while (picks.length < need) {
        const c = cands.filter((x) => !used.has(x.t.recordNumber) && eligible(x)).sort(byInterest)[0];
        if (!c) break;
        take(c);
      }
    }
    for (const c of picks) {
      list.push({
        walk: walk.id, order: 0, lat: Math.round(c.point[1] * 1e6) / 1e6, lon: Math.round(c.point[0] * 1e6) / 1e6, alongM: Math.round(c.along),
        coinStop: true, feature: treeFeature(c.t, c.d),
      });
      row.added.push({ cp: list[list.length - 1], tag: c.t.tag, d: c.d, along: c.along });
    }
    list.sort((a, b) => a.alongM - b.alongM || a.order - b.order);
    list.forEach((cp, i) => (cp.order = i + 1));
    out.push(...list);
    byWalk.delete(walk.id);
  }
  for (const [id, list] of byWalk) if (!walkIds.has(id)) out.push(...list);
  doc.checkpoints = out;
}

function reportMarkdown(report) {
  const lines = ["# Coin stops report", "", `Tree within ${COIN_TREE_M} m of the route; about one per ${Math.round(COIN_STOP_M)} m (20 min).`, "",
    "| Walk | km | min | target | existing trees | added |", "|---|---|---|---|---|---|"];
  for (const r of report) lines.push(`| ${r.walk.id} | ${r.km.toFixed(1)} | ${Math.round(r.minutes)} | ${r.target} | ${r.existing} | ${r.added.length} |`);
  lines.push("", "## Added stops", "", "| Walk | Tree | Record | Tag | Girth m | From route m | Along m |", "|---|---|---|---|---|---|---|");
  for (const r of report) for (const a of r.added) {
    const f = a.cp.feature;
    lines.push(`| ${r.walk.id} | ${f.name}${f.named ? "" : ` (${f.latin || ""})`} | ${f.recordNumber} | ${a.tag} | ${f.girthMetres || 0} | ${a.d.toFixed(1)} | ${Math.round(a.along)} |`);
  }
  lines.push("", "## Walks with no coin stop (below target, no tagged tree within the distance)", "", "| Walk | km | target | existing | nearest tagged tree m |", "|---|---|---|---|---|");
  for (const r of report) if (r.existing + r.added.length === 0) lines.push(`| ${r.walk.id} | ${r.km.toFixed(1)} | ${r.target} | ${r.existing} | ${Number.isFinite(r.nearest) && r.nearest !== null ? r.nearest.toFixed(0) : "none nearby"} |`);
  lines.push("", "## Walks short of target", "", "| Walk | target | has |", "|---|---|---|");
  for (const r of report) if (r.existing + r.added.length > 0 && r.existing + r.added.length < r.target) lines.push(`| ${r.walk.id} | ${r.target} | ${r.existing + r.added.length} |`);
  return lines.join("\n") + "\n";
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

function run() {
  const doc = readJson("walk-checkpoints.json");
  const trees = registerTrees();
  const landmarks = namedFeatures(fs.readdirSync(DATA).filter((f) => /^local-landmarks-.*\.geojson$/.test(f)).sort());
  const ways = namedFeatures(["local-roads.geojson", "local-paths.geojson"]);
  const routes = {};
  const allWalks = [...readJson("walks.json").walks, ...readJson("walks-trails.json").walks].filter((w) => Array.isArray(w.route) && w.route.length > 1);
  for (const w of allWalks) routes[w.id] = w.route;
  // The 40 m gap-fill is only for the walks whose checkpoints existed before the coin-stop pass (some checkpoint without coinStop).
  // A walk given only coin stops (a curated walk, or a trail walk that had none) keeps the tight rule.
  const legacy = new Set(doc.checkpoints.filter((cp) => !cp.coinStop).map((cp) => cp.walk));
  addTreeCheckpoints(doc, routes, trees, legacy);
  const report = [];
  addCoinStops(doc, allWalks, trees, report);
  if (process.env.COIN_STOPS_REPORT) fs.writeFileSync(process.env.COIN_STOPS_REPORT, reportMarkdown(report));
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
