#!/usr/bin/env node
"use strict";
/**
 * The stabling and turnback sidings beside the lines of the 3D Places map, from OpenStreetMap:
 *
 *   node scripts/build-places-sidings.js [overpass-answer.json]
 *
 * Asks Overpass for every siding, yard and spur track round the map (or reads an answer already had), joins those that lie together
 * into one yard each, and keeps those over the ground, on a town's land and by a drawn line. For each it writes the two ends along the
 * line (`from`, where its points are, and `to`), a point amid it, and how many tracks lie side by side there, into
 * places-map/data/sidings.json. places-map/src/sidings.js lays them out. Run `npm run build:places-map` after it, and
 * `node scripts/build-places-towns.js <town>` for each town that it names.
 */
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");

const OUT = path.join(__dirname, "../places-map/data/sidings.json");
const QUERY = '[out:json][timeout:90];way["railway"~"^(rail|subway)$"]["service"~"^(siding|yard|spur)$"](51.555,-0.05,51.71,0.13);out tags geom;';
/* metres: ends nearer than this are of one yard; a yard is at least this long, all its tracks together */
const JOINED = 90;
const LEAST = 150;
/* map units: a yard further than this from every drawn line is not one of its own */
const BY = 4;

async function ask() {
  const answer = await fetch("https://maps.mail.ru/osm/tools/overpass/api/interpreter", { method: "POST", headers: { "User-Agent": "map-build/1.0" }, body: new URLSearchParams({ data: QUERY }) });
  if (!answer.ok) throw new Error(`Overpass answered ${answer.status}`);
  return answer.json();
}
const metres = (a, b) => Math.hypot((a.lon - b.lon) * 69000, (a.lat - b.lat) * 111000);

async function main() {
  const [from] = process.argv.slice(2);
  const { elements } = from ? JSON.parse(fs.readFileSync(from, "utf8")) : await ask();
  const [{ buildWorld }, { xy }] = await Promise.all([engine("world.js"), engine("util.js")]);
  const W = buildWorld();
  const ways = elements.filter((w) => !w.tags.tunnel && w.tags.location !== "underground");
  /* the yards: ways with any point of one near any point of another */
  const yards = [];
  for (const w of ways) {
    const near = yards.filter((y) => y.some((o) => o.geometry.some((a) => w.geometry.some((b) => metres(a, b) < JOINED))));
    for (const y of near) yards.splice(yards.indexOf(y), 1);
    yards.push([w, ...near.flat()]);
  }
  const out = [];
  for (const yard of yards) {
    const points = yard.flatMap((w) => w.geometry);
    const long = yard.reduce((sum, w) => sum + w.geometry.slice(1).reduce((s, b, i) => s + metres(w.geometry[i], b), 0), 0);
    const amid = [points.reduce((s, p) => s + p.lon, 0) / points.length, points.reduce((s, p) => s + p.lat, 0) / points.length];
    const at = xy(...amid);
    /* a yard that lies across a border is the town's that any of it is on */
    const town = W.townOf(at) || points.map((p) => W.townOf(xy(p.lon, p.lat))).find(Boolean);
    if (long < LEAST || !town) continue;
    const kind = yard.some((w) => w.tags.railway === "subway") ? "central" : "over";
    let line = null;
    for (const r of W.routes.filter((r) => r.trains && r.k === kind))
      for (let d = r.under; d <= r.len; d += 0.25) {
        const p = W.where(r, d);
        const far = Math.hypot(p[0] - at[0], p[1] - at[1]);
        if (far < BY && (!line || far < line.far)) line = { r, d, far };
      }
    if (!line) continue;
    /* along the line and out from it, near the yard */
    const { r } = line;
    const of = (q) => {
      const p = xy(q.lon, q.lat);
      let best = null;
      for (let d = Math.max(0, line.d - 15); d <= Math.min(r.len, line.d + 15); d += 0.05) {
        const c = W.where(r, d);
        const far = Math.hypot(p[0] - c[0], p[1] - c[1]);
        if (!best || far < best.far) best = { d, far };
      }
      return { ...best, q };
    };
    const laid = yard.map((w) => w.geometry.map(of));
    const all = laid.flat().sort((a, b) => a.d - b.d);
    const [low, high] = [all[0], all[all.length - 1]];
    /* how many tracks a line across it meets, at the most */
    let roads = 1;
    for (let d = low.d; d <= high.d; d += 0.2) roads = Math.max(roads, laid.filter((p) => p.some((a, i) => i && (a.d - d) * (p[i - 1].d - d) <= 0)).length);
    /* its points are at the end where it comes nearest to the running line */
    const tenth = (high.d - low.d) / 8;
    const reach = (end) => Math.min(...all.filter((a) => Math.abs(a.d - end) <= tenth).map((a) => a.far));
    const ends = reach(low.d) <= reach(high.d) ? [low, high] : [high, low];
    /* one that lies on past the end of its drawn line (Epping's) has nowhere here to be drawn beside */
    if (high.d - low.d < 1) continue;
    const cut = (q) => [+q.lon.toFixed(5), +q.lat.toFixed(5)];
    const station = [...W.stations].sort((a, b) => Math.hypot(a.p[0] - at[0], a.p[1] - at[1]) - Math.hypot(b.p[0] - at[0], b.p[1] - at[1]))[0];
    const name = yard.map((w) => w.tags.name).find((n) => n && /Sidings/i.test(n)) || `${station.n} sidings`;
    out.push({ name, town: town.slug, line: r.n, from: cut(ends[0].q), to: cut(ends[1].q), amid: amid.map((v) => +v.toFixed(5)), roads });
  }
  out.sort((a, b) => a.name.localeCompare(b.name) || a.from[1] - b.from[1]);
  fs.writeFileSync(OUT, `[\n${out.map((y) => ` ${JSON.stringify(y)}`).join(",\n")}\n]\n`);
  console.log(out.map((y) => `${y.town}: ${y.name}, ${y.roads} tracks on the ${y.line} line`).join("\n"));
}

main().catch((error) => { console.error(error); process.exit(1); });
