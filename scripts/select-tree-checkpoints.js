#!/usr/bin/env node
"use strict";
// Picks the verifiable tree checkpoints of every trail walk (data/walk-checkpoints.json) so a walk can earn points by
// verifying trees on its route. A verifiable tree checkpoint is a Veteran Tree Register tree standing within MAX_DETOUR_M of the
// route, at the route point nearest it, and at least MIN_SPACING_M from the previous one measured along the route (about 20 minutes
// at 80 m/min). Per walk it keeps the already-used trees first (their checkpoint ids stay stable), then the most trees that fit, then named trees
// and the largest girth. It adds only facts of the register record: `tag` ("T-<record number>"), `info`, and `points`.
// Walks that no tree fits keep their checkpoints as they are. Deterministic; run scripts/name-walk-checkpoints.js after it.
//
// Usage: node scripts/select-tree-checkpoints.js          rewrite data/walk-checkpoints.json
//        node scripts/select-tree-checkpoints.js --report  print per walk counts and along distances, write nothing

const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data");
const FILE = path.join(DATA, "walk-checkpoints.json");
const MAX_DETOUR_M = 30;
const MIN_SPACING_M = 1600;
const TREE_POINTS = 10;

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));

function haversineM(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}

function registerTrees() {
  const dir = path.join(DATA, "trees");
  const named = new Map(readJson("named-trees.json").namedTrees.map((t) => [t.recordNumber, t.name]));
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => /^chunk-.*\.json$/.test(f)).sort()) {
    for (const t of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).trees || []) {
      const w = t.location && t.location.wgs84;
      const common = (t.commonName || "").trim();
      const name = named.get(t.recordNumber) || common;
      if (!w || !Number.isFinite(w.longitude) || !t.recordNumber || !/^[A-Za-z][A-Za-z '’-]*$/.test(name) || /dead|lost|fallen|felled/i.test(t.status || "")) continue;
      out.push({
        lon: w.longitude, lat: w.latitude, recordNumber: t.recordNumber, latin: (t.latinName || "").trim() || null, common,
        named: named.get(t.recordNumber) || null, girthMetres: Number.isFinite(Number(t.girthMetres)) ? Number(t.girthMetres) : 0,
      });
    }
  }
  return out;
}

function treeInfo(t) {
  const name = t.named || t.common;
  return `${name}${t.latin ? ` (${t.latin})` : ""}${t.girthMetres > 0 ? `, girth ${t.girthMetres} m` : ""}.`;
}

function candidatesFor(route, trees, existing) {
  const along = [0];
  for (let i = 1; i < route.length; i++) along.push(along[i - 1] + haversineM(route[i - 1], route[i]));
  const bbox = route.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
  const pad = 0.001;
  const out = [];
  for (const t of trees) {
    if (t.lon < bbox[0] - pad || t.lon > bbox[2] + pad || t.lat < bbox[1] - pad || t.lat > bbox[3] + pad) continue;
    let best = { i: -1, d: Infinity };
    route.forEach((p, i) => {
      const d = haversineM(p, [t.lon, t.lat]);
      if (d < best.d) best = { i, d };
    });
    if (best.d > MAX_DETOUR_M) continue;
    const keep = existing.has(t.recordNumber) ? 1 : 0;
    const score = (t.named ? 100 : 0) + t.girthMetres * 10 - best.d / 100;
    out.push({ t, i: best.i, d: best.d, along: along[best.i], score, keep });
  }
  return out.sort((a, b) => a.along - b.along || b.score - a.score || a.t.recordNumber - b.t.recordNumber);
}

// Most already-used trees kept (their checkpoint ids stay stable), then most trees at least MIN_SPACING_M apart along the
// route, then the higher total score.
const better = (a, b) => a.keep - b.keep || a.count - b.count || a.score - b.score;
function choose(cands) {
  const best = [];
  cands.forEach((c, k) => {
    let prev = null;
    for (let j = 0; j < k; j++) {
      if (c.along - cands[j].along < MIN_SPACING_M) continue;
      if (prev === null || better(best[j], best[prev]) > 0) prev = j;
    }
    const base = prev === null ? { keep: 0, count: 0, score: 0 } : best[prev];
    best[k] = { prev, keep: base.keep + c.keep, count: base.count + 1, score: base.score + c.score };
  });
  let end = null;
  best.forEach((b, k) => {
    if (end === null || better(b, best[end]) > 0) end = k;
  });
  const picked = [];
  for (let k = end; k !== null && k !== undefined; k = best[k].prev) picked.unshift(cands[k]);
  return picked;
}

function run() {
  const doc = readJson("walk-checkpoints.json");
  const trees = registerTrees();
  const report = [];
  const out = [];
  const walks = readJson("walks-trails.json").walks;
  const known = new Set(doc.checkpoints.map((cp) => cp.walk));
  for (const w of walks) {
    const list = doc.checkpoints.filter((cp) => cp.walk === w.id).sort((a, b) => a.order - b.order);
    const existing = new Set(list.filter((cp) => cp.feature.recordNumber && cp.feature.treeOffsetM <= MAX_DETOUR_M).map((cp) => cp.feature.recordNumber));
    const cands = Array.isArray(w.route) ? candidatesFor(w.route, trees, existing) : [];
    const picked = choose(cands);
    report.push({ walk: w.id, trees: picked.map((c) => Math.round(c.along)), nearby: [...new Set(cands.map((c) => Math.round(c.along / 100) * 100))] });
    for (const c of picked) {
      const feature = {
        type: "veteran-tree", name: c.t.named || c.t.common, latin: c.t.latin, recordNumber: c.t.recordNumber, named: c.t.named,
        treeOffsetM: Math.round(c.d), girthMetres: c.t.girthMetres, tag: `T-${c.t.recordNumber}`, info: treeInfo(c.t), points: TREE_POINTS,
      };
      const have = list.find((cp) => cp.feature.recordNumber === c.t.recordNumber);
      if (have) have.feature = feature;
      else list.push({ walk: w.id, order: 0, lat: w.route[c.i][1], lon: w.route[c.i][0], alongM: Math.round(c.along), feature });
    }
    list.sort((a, b) => a.alongM - b.alongM || a.order - b.order);
    list.forEach((cp, i) => (cp.order = i + 1));
    if (list.length || known.has(w.id)) out.push(...list);
    else if (picked.length) out.push(...list);
  }
  doc.checkpoints = out;
  if (process.argv.includes("--report")) {
    for (const r of report) console.log(r.walk, r.trees.length, r.trees.join(","), "| trees within 30m detour at along (rounded 100m):", r.nearby.join(","));
    return;
  }
  fs.writeFileSync(FILE, JSON.stringify(doc, null, 1) + "\n");
}

if (require.main === module) run();
module.exports = { choose, MIN_SPACING_M, MAX_DETOUR_M };
