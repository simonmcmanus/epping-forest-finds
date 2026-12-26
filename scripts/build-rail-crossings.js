#!/usr/bin/env node
"use strict";
// Where the streets and paths of the towns meet the railway, and which is on top, in places-map/data/rail-crossings.json.
// The places are where a town's own way meets the line as the map draws it (which is smoother than the real one). Which
// is on top is OpenStreetMap's bridge and tunnel tags: where it says nothing, nothing is claimed.
//
//   node scripts/build-rail-crossings.js <folder of OpenStreetMap answers>     writes the file
//
// The folder holds Overpass answers over 51.55,-0.062,51.724,0.14 ("out geom tags;"): bridges.json way["bridge"]["highway"],
// railb.json way["railway"~"^(rail|subway|light_rail)$"], tun.json way["tunnel"]["highway"] and
// level.json node["railway"~"^(level_crossing|crossing)$"].

const fs = require("node:fs");
const path = require("node:path");
const { sources, xy } = require("./build-places-towns.js");

const ROOT = path.join(__dirname, "..");
const FILE = path.join(ROOT, "places-map/data/rail-crossings.json");
const cross = (a, b, c, d) => {
  const [r, s] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]];
  const k = r[0] * s[1] - r[1] * s[0];
  if (!k) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / k;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / k;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  const sin = Math.abs(k) / Math.hypot(...r) / Math.hypot(...s);
  return { q: [a[0] + r[0] * t, a[1] + r[1] * t], dir: r.map((v) => v / Math.hypot(...r)), sin };
};
const hits = (p, q) => p.slice(1).flatMap((b, i) => q.slice(1).map((d, j) => cross(p[i], b, q[j], d)).filter(Boolean));
const away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const offLine = (q, p) => Math.min(...p.slice(1).map((b, i) => {
  const a = p[i], d = [b[0] - a[0], b[1] - a[1]];
  const u = Math.max(0, Math.min(1, ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
  return away(q, [a[0] + d[0] * u, a[1] + d[1] * u]);
}));
const FOOT = /^(footway|path|cycleway|bridleway|steps|track)$/;

// a town's ways as they are in its file: [kind, points]
function waysOf(slug) {
  const f = fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`));
  const [x0, y0, unit] = [4, 8, 12].map((i) => f.readFloatLE(i));
  const [homes, trees, shapes, , ways, , areas] = Array.from({ length: 8 }, (_, i) => f.readUInt32LE(16 + i * 4));
  let at = 48;
  const two = () => { at += 2; return f.readUInt16LE(at - 2); };
  const spots = (n) => Array.from({ length: n }, () => [x0 + two() * unit, y0 + two() * unit]);
  const lines = (n) => Array.from({ length: n }, two).map(spots);
  spots(homes);
  spots(trees);
  const [, way] = [shapes, ways, areas].map(lines);
  at += 7 * homes + 2 * trees + shapes;
  return way.map((p, i) => [f[at + i], p]);
}

async function crossings(folder) {
  const answer = (file) => JSON.parse(fs.readFileSync(path.join(folder, file))).elements;
  const line = (w) => w.geometry.map((q) => xy([q.lon, q.lat]));
  const on = (w, tag) => w.tags[tag] && w.tags[tag] !== "no";
  const rails = answer("railb.json").map((w) => ({ tags: w.tags, p: line(w) }));
  const open = rails.filter((r) => !on(r, "tunnel"));
  const sunk = rails.filter((r) => on(r, "tunnel"));
  // what OpenStreetMap says is on top, and where
  const said = [];
  for (const w of answer("bridges.json").filter((w) => on(w, "bridge"))) {
    for (const r of open) {
      if (Number(r.tags.layer || 0) >= Number(w.tags.layer || 1)) continue;
      for (const h of hits(line(w), r.p)) said.push({ how: FOOT.test(w.tags.highway) ? "foot" : "over", q: h.q, name: w.tags.name || "" });
    }
  }
  for (const w of answer("tun.json").filter((w) => on(w, "tunnel"))) for (const r of open) for (const h of hits(line(w), r.p)) said.push({ how: "under", q: h.q, name: w.tags.name || "" });
  for (const n of answer("level.json")) said.push({ how: "level", q: xy([n.lon, n.lat]), name: "" });
  const bridges = open.filter((r) => on(r, "bridge"));

  const { map } = await sources();
  const routes = map.routes.map((r) => Array.from({ length: r.p.length / 2 }, (_, k) => [r.p[2 * k], r.p[2 * k + 1]]));
  const found = [];
  for (const { slug } of map.towns) {
    for (const [kind, p] of waysOf(slug)) {
      if (kind > 6) continue;
      for (const route of routes) {
        for (const h of hits(p, route)) {
          if (found.some((o) => o.kind === kind && away(o.q, h.q) < 0.45)) continue;
          // under the ground here: nothing of it meets the street
          const deep = sunk.some((r) => offLine(h.q, r.p) < 1.2) && !open.some((r) => offLine(h.q, r.p) < 0.5);
          const near = (list, far) => list.map((o) => ({ ...o, d: away(o.q, h.q) })).filter((o) => o.d < far).sort((a, b) => a.d - b.d)[0];
          const under = bridges.flatMap((r) => hits(p, r.p).map((c) => ({ how: "under", q: c.q, name: "" })));
          const pool = [...said.filter((o) => (kind === 6 ? o.how !== "over" : o.how !== "foot")), ...under];
          const is = deep ? null : near(pool, kind === 6 ? 0.7 : 1.2);
          found.push({ town: slug, kind, q: h.q, dir: h.dir, sin: h.sin, how: deep ? "tunnel" : is?.how || "unsaid", name: is?.name || "", d: is?.d || 0 });
        }
      }
    }
  }
  // one bridge for one road: of the places that claim the same one, the nearest to it
  const kept = [];
  for (const c of [...found].sort((a, b) => a.d - b.d)) {
    if (c.how === "over" && kept.some((o) => o.how === "over" && o.kind === c.kind && o.name === c.name && away(o.q, c.q) < 1.6)) continue;
    kept.push(c);
  }
  return found.filter((c) => kept.includes(c));
}

module.exports = { crossings, FILE };

if (require.main === module) {
  crossings(process.argv[2]).then((list) => {
    const n = (v) => Math.round(v * 100) / 100;
    // [town, how, kind of way, x, y, which way the way runs, how many times longer the crossing is for its slant, name]
    const rows = list.map((c) => [c.town, c.how, c.kind, n(c.q[0]), n(c.q[1]), n(c.dir[0]), n(c.dir[1]), n(Math.min(2.2, 1 / c.sin)), c.name]);
    fs.writeFileSync(FILE, `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
    const count = {};
    for (const [town, how] of rows) (count[town] ||= {})[how] = (count[town][how] || 0) + 1;
    console.log(rows.length, count);
  });
}
