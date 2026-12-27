#!/usr/bin/env node
"use strict";
// Adds what lies on a new town to the shapes that the whole 3D Places map is drawn from, in places-map/data:
//
//   water.json            its lakes, ponds and reservoirs, with their islands
//   rivers.json           the rivers and canals, as lines
//   woods-and-rails.json  its woods (`woods`) and the railways (`lines`): the forest's own land and the Central line are the app's
//   tree-kinds.json       how many trees of each kind the app knows, for each square of 220 m
//
//   node scripts/build-places-land.js walthamstow leyton waltham-abbey
//   node scripts/build-places-land.js --water    only water.json, every lake and pond it has again at its real size, shape and place
//   node scripts/build-places-land.js --kinds    only tree-kinds.json, all of it, for when the kinds that are painted change
//
// Water, woods and railways are asked of OpenStreetMap (Overpass), which the app credits. What lies on the towns that are not
// named stays exactly as it is. Then run npm run build:places-map and node scripts/build-places-towns.js.

const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("./build-places-map.js");
const { ask, area, boxOf, inPoly, simpler, simplerRing, xy } = require("./build-places-towns.js");

const ROOT = path.join(__dirname, "..");
const file = (name) => path.join(ROOT, "places-map/data", name);
const read = (name) => (fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name), "utf8")) : null);
const write = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value));
const KX = xy([1.035, 0])[0] / 1000;
const lonlat = ([x, y]) => [x / KX / 1000 + 0.035, 51.64 - y / 1000];
const cut = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
const ring = (points) => points.map((p) => p.map((v) => cut(v, 2)));
const middle = (p) => { const b = boxOf(p); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
const long = (p) => p.reduce((l, q, i) => l + (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

// Lakes and ponds are drawn at their real size, shape and place: what is smaller than this is not drawn
const LEAST = 0.03;
const WOOD = 2.5;
// not lakes: the rivers are lines, and nobody goes to see a sewage works
// the round pond in front of Waltham Forest Town Hall, longitude and latitude: the building's own painting has it, with its fountain
const PAINTED_POND = [-0.0135, 51.59081];
const NOT_LAKES = /^(river|canal|wastewater|basin|lock|stream|drain|ditch|moat|stream_pool)$/;
// how wide a river is drawn, in map units, by name
const WIDTH = [[/navigation/i, 0.2], [/river le|horsemill/i, 0.24]];

// ways end to end, as rings
function joined(ways) {
  const left = ways.map((w) => [...w]);
  const rings = [];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (left.length) {
    let r = left.shift();
    while (!same(r[0], r[r.length - 1])) {
      const i = left.findIndex((w) => same(w[0], r[r.length - 1]) || same(w[w.length - 1], r[r.length - 1]));
      if (i < 0) break;
      const [w] = left.splice(i, 1);
      r = r.concat((same(w[0], r[r.length - 1]) ? w : w.reverse()).slice(1));
    }
    rings.push(r);
  }
  return rings;
}
const points = (geometry) => (geometry || []).map((q) => [q.lon, q.lat]);
// an element as outer rings, each with its islands
function shapesOf(e) {
  if (e.type === "way") return [{ o: points(e.geometry), h: [] }];
  const of = (role) => joined((e.members || []).filter((m) => m.type === "way" && (m.role || "outer") === role && m.geometry).map((m) => points(m.geometry)));
  const inner = of("inner");
  return of("outer").map((o) => ({ o, h: inner.filter((q) => inPoly(...q[0], o)) }));
}
const boxQuery = ([w, s, e, n]) => `(${[s, w, n, e].map((v) => v.toFixed(5))})`;

// the trees that the app knows by kind, for each square of two map units
const GENUS = { Fagus: 0, Quercus: 1, Carpinus: 2, Ilex: 3, Betula: 4, Tilia: 5, Platanus: 6, Fraxinus: 7, Prunus: 8, Crataegus: 9, Acer: 10, Sorbus: 11 };
const ENGLISH = { beech: 0, oak: 1, hornbeam: 2, holly: 3, birch: 4, lime: 5, plane: 6, ash: 7, cherry: 8, hawthorn: 9, maple: 10, sycamore: 10, rowan: 11 };
function treeKinds(wanted) {
  const cells = {};
  const data = (dir) => fs.readdirSync(path.join(ROOT, "data", dir)).filter((f) => /^chunk-/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", dir, f), "utf8")).trees);
  const add = (lon, lat, latin, english) => {
    const kind = GENUS[latin.split(" ")[0]] ?? (latin ? undefined : english.toLowerCase().split(/[\s-]+/).map((w) => ENGLISH[w]).find((k) => k !== undefined));
    if (kind === undefined || !lon) return;
    const [x, y] = xy([lon, lat]);
    if (!wanted(x, y)) return;
    (cells[`${Math.floor(x / 2)},${Math.floor(y / 2)}`] ||= Array(Object.keys(GENUS).length).fill(0))[kind]++;
  };
  for (const t of data("trees")) add(t.location.wgs84.longitude, t.location.wgs84.latitude, t.latinName || "", t.commonName || "");
  for (const t of data("town-trees")) add(t.lon, t.lat, t.species?.latin || "", t.species?.common || "");
  return cells;
}

// The way from one place to another along the tracks: the shortest, where one of another name counts for five times its length
function along(ways, { from, to, by }) {
  const links = new Map();
  const at = new Map();
  const key = (p) => p.join();
  for (const e of ways) {
    if (e.tags.service) continue;
    const own = by.test(e.tags.name || "") ? 1 : 5;
    const p = points(e.geometry);
    p.forEach((q, i) => {
      at.set(key(q), q);
      if (!i) return;
      const [a, b, d] = [key(p[i - 1]), key(q), own * Math.hypot(...xy(q).map((v, k) => v - xy(p[i - 1])[k]))];
      for (const [u, v] of [[a, b], [b, a]]) (links.get(u) || links.set(u, []).get(u)).push([v, d]);
    });
  }
  const nearest = (p) => [...at.keys()].reduce((best, k) => { const d = Math.hypot(...xy(at.get(k)).map((v, i) => v - xy(p)[i])); return d < best[0] ? [d, k] : best; }, [1e9, ""])[1];
  const [start, end] = [nearest(from), nearest(to)];
  const far = new Map([[start, 0]]), back = new Map(), todo = [[0, start]];
  while (todo.length) {
    todo.sort((a, b) => b[0] - a[0]);
    const [d, k] = todo.pop();
    if (k === end) break;
    if (d > far.get(k)) continue;
    for (const [next, step] of links.get(k) || []) if (d + step < (far.get(next) ?? 1e9)) { far.set(next, d + step); back.set(next, k); todo.push([d + step, next]); }
  }
  if (!back.has(end)) throw new Error(`no track from ${from} to ${to}`);
  const out = [];
  for (let k = end; k; k = back.get(k)) out.push(at.get(k));
  return out.reverse();
}
// The Overground's lines through Walthamstow and Leyton, on from where the app's own data stops
const LINES = [
  { n: "chingford", from: [-0.01997, 51.58291], to: [-0.05703, 51.5614], by: /Chingford Branch|Lea Valley Lines/ },
  { n: "barking", from: [-0.07206, 51.58034], to: [0.03407, 51.5502], by: /Gospel Oak to Barking/ },
];

/* The rivers once those of `boxes` have been asked for again: what was had before stays wherever it is outside them and the new
   lines of its name do not run, from one point before to one after */
function remade(old, fresh, boxes) {
  const asked = ([x, y]) => boxes.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d);
  const drawn = (n, q) => fresh.some((r) => r.n === n && r.p.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.1));
  const rest = old.flatMap((v) => {
    const gone = v.p.map((q) => asked(q) || drawn(v.n, q));
    const runs = [[]];
    v.p.forEach((q, i) => {
      if (!gone[i] || gone[i - 1] === false || gone[i + 1] === false) runs.at(-1).push(q);
      else if (runs.at(-1).length) runs.push([]);
    });
    return runs.filter((p) => p.length > 1).map((p) => ({ ...v, p }));
  });
  return [...rest, ...fresh];
}

// OpenStreetMap's water as lakes and ponds, each as it is
function lakesOf(elements, least = LEAST) {
  const painted = xy(PAINTED_POND);
  const lakes = [];
  for (const e of elements) {
    if (NOT_LAKES.test(e.tags?.water || "") || e.tags?.covered === "yes") continue;
    for (const { o, h } of shapesOf(e)) {
      const p = o.map(xy);
      const size = Math.abs(area(p));
      const c = middle(p);
      if (size < least || Math.hypot(c[0] - painted[0], c[1] - painted[1]) < 0.3) continue;
      const drawn = (q) => ring(simplerRing(q.slice(0, -1), 0.012));
      const shut = (q) => [...q, q[0]];
      lakes.push({ n: e.tags.name || null, o: shut(drawn(p)), h: h.map((q) => q.map(xy)).filter((q) => Math.abs(area(q)) > 0.004).map((q) => shut(drawn(q))), r: cut(Math.sqrt(size / Math.PI), 2) });
    }
  }
  return lakes;
}

/* The lakes and ponds that are had, each with its shape as `fresh` has it: the one whose middle is nearest its own (a pond that was
   once drawn larger was made so about its middle). One that is not found stays as it is, and is named. */
function reshaped(old, fresh) {
  const left = new Set(fresh);
  const lost = [];
  const water = old.map((v) => {
    const [x, y] = middle(v.o);
    let best = null;
    for (const f of left) {
      const [a, b] = middle(f.o);
      const d = Math.hypot(a - x, b - y) + (f.n === v.n ? 0 : 0.05);
      if (d < (best?.d ?? 0.2)) best = { f, d };
    }
    if (!best) return lost.push(v), v;
    left.delete(best.f);
    return { ...best.f, n: v.n };
  });
  return { water: water.sort((a, b) => a.r - b.r), lost };
}

async function waterAgain() {
  const old = read("water.json");
  const b = boxOf(old.flatMap((v) => v.o));
  const [[w, n], [e, s]] = [lonlat([b[0] - 1, b[1] - 1]), lonlat([b[2] + 1, b[3] + 1])];
  const parts = ['way["natural"="water"]', 'relation["natural"="water"]', 'way["landuse"="reservoir"]'];
  const found = await ask(`[out:json][timeout:170];(${parts.map((p) => p + boxQuery([w, s, e, n])).join(";")};);out geom;`);
  const { water, lost } = reshaped(old, lakesOf(found, 0.001));
  write("water.json", water);
  console.log(`${water.length} lakes and ponds, ${lost.length} not found: ${JSON.stringify(lost.map((v) => ({ n: v.n, r: v.r, at: middle(v.o) })))}`);
}

async function main(only) {
  // only the kinds of trees, every square again from the app's own tree data: nothing is asked of OpenStreetMap
  if (only.includes("--kinds")) return write("tree-kinds.json", { cells: treeKinds(() => true) });
  if (only.includes("--water")) return waterAgain();
  // the towns' outlines as the map draws them (places-map/src/shapes.js)
  const { borders } = await engine("borders.js");
  const { towns } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8"));
  const outlines = borders(towns.map((t) => t.border.map(xy)));
  const land = towns.map((t, i) => ({ slug: t.slug, poly: outlines[i] })).map((t) => ({ ...t, box: boxOf(t.poly) }));
  const asked = land.filter((t) => only.includes(t.slug));
  const on = (list) => ([x, y]) => list.some((t) => x > t.box[0] && x < t.box[2] && y > t.box[1] && y < t.box[3] && inPoly(x, y, t.poly));
  const [mine, any] = [on(asked), on(land)];
  const found = { water: new Map(), rivers: new Map(), woods: new Map() };
  for (const t of asked) {
    const [[w, n], [e, s]] = [lonlat([t.box[0] - 1, t.box[1] - 1]), lonlat([t.box[2] + 1, t.box[3] + 1])];
    const of = (parts) => ask(`[out:json][timeout:170];(${parts.map((p) => p + boxQuery([w, s, e, n])).join(";")};);out geom;`);
    for (const [what, parts] of [
      ["water", ['way["natural"="water"]', 'relation["natural"="water"]', 'way["landuse"="reservoir"]']],
      ["rivers", ['way["waterway"~"^(river|canal)$"]']],
      ["woods", ['way["natural"="wood"]', 'relation["natural"="wood"]', 'way["landuse"="forest"]', 'relation["landuse"="forest"]']],
    ]) for (const o of await of(parts)) found[what].set(`${o.type}${o.id}`, o);
  }

  // lakes: on this land at all
  const lakes = lakesOf(found.water.values()).filter((v) => v.o.some(mine));
  const water = [...read("water.json").filter((v) => !mine(middle(v.o)) && !v.o.some(mine)), ...lakes.sort((a, b) => a.r - b.r)];
  write("water.json", water);

  // rivers: pieces of one name end to end, on or beside this land
  const beside = (p) => asked.some((t) => p[0] > t.box[0] - 1 && p[0] < t.box[2] + 1 && p[1] > t.box[1] - 1 && p[1] < t.box[3] + 1);
  const byName = new Map();
  for (const e of found.rivers.values()) {
    if (e.tags.tunnel === "yes" || e.tags.tunnel === "culvert") continue;
    const p = points(e.geometry).map(xy);
    if (!p.some(beside)) continue;
    const name = e.tags.name || "";
    (byName.get(name) || byName.set(name, []).get(name)).push(p);
  }
  const rivers = [...byName].flatMap(([n, list]) => joined(list).filter((p) => long(p) > 1.5).map((p) => ({ n, w: WIDTH.find(([is]) => is.test(n))?.[1] || 0.09, p: ring(simpler(p, 0.02)) })));
  write("rivers.json", remade(read("rivers.json") || [], rivers, asked.map(({ box: [a, b, c, d] }) => [a - 1, b - 1, c + 1, d + 1])));

  // woods that are large enough to be seen from far off, and railways
  const kept = read("woods-and-rails.json");
  const forest = kept.forest.map((r) => r.map(xy));
  const woods = [];
  for (const e of found.woods.values())
    for (const { o } of shapesOf(e)) {
      const p = o.map(xy);
      if (Math.abs(area(p)) < WOOD || !p.some(mine) || forest.some((r) => inPoly(...middle(p), r))) continue;
      woods.push(simplerRing(p.slice(0, -1), 0.03).map((q) => lonlat(q).map((v) => cut(v, 5))));
    }
  const b = boxOf(land.flatMap((t) => t.poly));
  const [[w, n], [e, s]] = [lonlat([b[0] - 10, b[1]]), lonlat([b[2], b[3] + 10])];
  const tracks = await ask(`[out:json][timeout:170];way["railway"~"^(rail|light_rail)$"]${boxQuery([w, s, e, n])};out geom tags;`);
  const lines = LINES.map((l) => ({ n: l.n, p: simpler(along(tracks, l).map(xy), 0.015).map((q) => lonlat(q).map((v) => cut(v, 5))) }));
  write("woods-and-rails.json", { ...kept, woods: [...(kept.woods || []).filter((r) => !r.map(xy).some(mine)), ...woods], lines });

  const kinds = read("tree-kinds.json");
  const cells = treeKinds((x, y) => mine([x, y]) || (!any([x, y]) && beside([x, y])));
  for (const [k, v] of Object.entries(cells)) kinds.cells[k] ||= v;
  write("tree-kinds.json", kinds);
  console.log(`${lakes.length} lakes and ponds, ${rivers.length} rivers, ${woods.length} woods, ${lines.map((l) => `${l.n} (${l.p.length} points)`).join(", ")}, ${Object.keys(cells).length} squares of trees`);
}

module.exports = { remade, lakesOf, reshaped };
if (require.main === module) main(process.argv.slice(2)).catch((error) => { console.error(error); process.exitCode = 1; });
