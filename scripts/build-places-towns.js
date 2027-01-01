#!/usr/bin/env node
"use strict";
// Makes the close-up detail of each town on the 3D Places map, data/places-map/towns/<slug>.bin: its streets, every
// building's footprint, its parks, pitches, allotments and car parks, and its trees, packed small. places-map/src/detail.js
// reads it back when a town is gone into. test/places-map-towns.test.js checks the two against each other.
//
//   node scripts/build-places-towns.js                   all the towns, from the app's data and places-map/data/osm-towns.json.gz
//   node scripts/build-places-towns.js loughton          only that one
//   node scripts/build-places-towns.js --fetch           asks OpenStreetMap (Overpass) for that second file again first
//   node scripts/build-places-towns.js --fetch leyton    asks only for what lies on that town: the rest of the file stays as it is
//   node scripts/build-places-towns.js --shops           takes where the app's own shops and cafés are from its places again first
//
// Streets, paths, streams, parks, woods and the recorded trees (with OpenStreetMap's own, where the borough data ends, and the trees
// and kinds that the district's preservation orders give, scripts/fetch-protected-trees.js) are the app's own data. Buildings, pitches, allotments,
// churchyards, school grounds and car parks are OpenStreetMap's, which the app credits, and so is all of it west of where the
// app's own maps stop, in Walthamstow and Leyton. Garden, hedge and street trees,
// and those that fill the woods between the recorded ones, are made up, and so are the houses of the few residential
// streets that have none in OpenStreetMap (they are counted below as made up).

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { engine, layout } = require("./build-places-map.js");
const { AWAY } = require("./build-tree-rows.js");
const { crowns, fetchCrowns, landsOf } = require("./build-places-crowns.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "data/places-map/towns");
const EXTRA = path.join(ROOT, "places-map/data/osm-towns.json.gz");
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", file), "utf8"));
// the rows of trees that people know, tree by tree (scripts/build-tree-rows.js)
const ROWS = path.join(ROOT, "places-map/data/tree-rows.json");

// ---- the map's own units: a thousandth of a degree of latitude, about 111 m (places-map/src/util.js) ----
const KX = Math.cos((51.65 * Math.PI) / 180);
const xy = ([lon, lat]) => [(lon - 0.035) * KX * 1000, (51.64 - lat) * 1000];
const METRE = 1 / 111.2;

// ---- what each thing is, as a number in the file. Kept in step with places-map/src/detail.js ----
const WAYS = { motorway: 0, primary: 1, secondary: 2, tertiary: 3, residential: 4, service: 5, path: 6, stream: 7 };
const WAY_OF = {
  motorway: 0, motorway_link: 1, trunk: 1, trunk_link: 1, primary: 1, primary_link: 1, secondary: 2, secondary_link: 2, tertiary: 3, tertiary_link: 3,
  residential: 4, unclassified: 4, living_street: 4, road: 4, pedestrian: 4, service: 5,
};
const AREAS = { farmland: 0, grass: 1, park: 2, garden: 3, scrub: 4, meadow: 5, allotments: 6, churchyard: 7, school: 8, golf: 9, wood: 10, parking: 11, pitch: 12, playground: 13, heath: 14, green: 15, wetland: 16 };
/* a pitch whose sport OpenStreetMap says is a kind of its own from 32 on, two to a sport, the second with a hard surface (places-map/src/pitches.js) */
const SPORT = 32;
const SPORTS = ["cricket", "football", "rugby", "tennis", "basketball", "netball", "multi", "bowls", "hockey", "athletics"];
const SAID = { cricket: "cricket", soccer: "football", "five-a-side": "football", rugby: "rugby", rugby_union: "rugby", rugby_league: "rugby", tennis: "tennis", basketball: "basketball", netball: "netball", multi: "multi", bowls: "bowls", field_hockey: "hockey", athletics: "athletics", running: "athletics" };
const HARD = /^(asphalt|concrete|acrylic|hard|tartan|paved|rubber|clay|artificial_clay|tarmac)$/;
const isPitch = (kind) => kind === AREAS.pitch || kind >= SPORT;
/* OpenStreetMap's sports, each as [sport, hard surface, whole ground, [lon, lat, dlon, dlat, ...]] */
const OSM_SPORTS = path.join(ROOT, "places-map/data/osm-sports.json");
const KIND = { house: 0, shop: 1, works: 2, hall: 3 };
// OpenStreetMap often says no more of a building on a high street than that it is one. A shop, café, bar or restaurant that
// the app itself lists inside it makes it a shop. The app's list changes every week and the towns' files need not, so where
// they are is kept in a file of its own, and `--shops` takes it from the app's places again
const SHOPS = path.join(ROOT, "places-map/data/shops.json");
const SELLS = new Set(["restaurant", "convenience", "deli", "cafe", "pastry", "bakery", "supermarket", "bar", "butcher", "greengrocer", "confectionery", "chemist", "dry_cleaning"]);
// OpenStreetMap's own trees on the Essex side: [lon, lat, latin name or ""], in hundred-thousandths of a degree
const OSM_TREES = path.join(ROOT, "places-map/data/osm-trees.json");
// The trees that Epping Forest District Council protects on the Essex side, and their kinds (scripts/fetch-protected-trees.js)
const PROTECTED = path.join(ROOT, "places-map/data/protected-trees.json");
// OpenStreetMap's rows of trees and its needle-leaved woods, each as [lon, lat, dlon, dlat, ...]
const OSM_LINES = path.join(ROOT, "places-map/data/osm-tree-lines.json");
const TREES = ["beech", "oak", "hornbeam", "holly", "birch", "lime", "plane", "ash", "cherry", "hawthorn", "maple", "rowan"];
// How far a tree of a row stands from the middle of the road beside it at least, by the kind of road
const CLEAR = [0.22, 0.165, 0.14, 0.12, 0.105, 0.05];
const FRONT = [2.4, 1.5];
// half a street as it is drawn from close to, and a little: where a recorded tree that stood in it goes to (WIDE, stature.js)
const KERB = [0.147, 0.08, 0.07, 0.062, 0.05, 0.032];
// from the nearest all of a row's trees are there: the page asks for this much between them then (rowGap, stature.js), and a little more
const LINED = 0.188;
/* No tree stands in water. A stream as it is drawn from close to, its bank included (WIDE of stature.js, and the 0.03 of its bank,
   streets.js). A tree is kept SHY of any water, so that it is dry where the file has it too, rounded to a hundredth of a map unit */
const STREAM = 0.026;
const SHY = 0.012;
/* One that is in water goes to the nearest dry place with room for it, this far past the water's edge at most and no further from where
   it was than FURTHEST (the widest river is 27 m), and that far from any other tree. Where there is none it is left out */
const PAST = 6 * METRE;
const FURTHEST = 22 * METRE;
const ELBOW = 3 * METRE;
// real trees outside the woods are there from far off only with this much room, which keeps the look of a town from there
const FAR = 0.5;

/* what of the line `p` lies outside every one of `rings`: its pieces, cut to within a few metres of their edges */
function outside(p, rings) {
  const pieces = [];
  let piece = [], last = null;
  const on = (q) => rings.some((ring) => inPoly(...q, ring));
  const done = () => {
    if (last && piece[piece.length - 1] !== last) piece.push(last);
    if (piece.length > 1) pieces.push(piece);
    [piece, last] = [[], null];
  };
  for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[Math.max(0, i - 1)], p[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.04));
    for (let k = i ? 1 : n; k <= n; k++) {
      const q = k === n ? b : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (on(q)) done();
      else {
        if (!piece.length || k === n) piece.push(q);
        last = q;
      }
    }
  }
  done();
  return pieces;
}

// ---- shapes ----
const rnd = (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
const boxOf = (p) => p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]);
const area = (p) => p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y; }, 0) / 2;
function centre(p) {
  const a = area(p);
  if (Math.abs(a) < 1e-9) return p[0];
  const c = [0, 0];
  p.forEach(([x, y], i) => { const [u, v] = p[(i + 1) % p.length]; const k = x * v - u * y; c[0] += (x + u) * k; c[1] += (y + v) * k; });
  return [c[0] / (6 * a), c[1] / (6 * a)];
}
function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = p[i], [d, e] = p[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c;
  }
  return c;
}
// Which of many rings hold a point. Only those whose box it is in, found by the square it is in, are gone round, in the order of the list
class Rings {
  constructor(rings, cell = 0.5) {
    this.cell = cell;
    this.map = new Map();
    for (const p of rings) {
      const box = boxOf(p), ring = { p, box };
      for (let i = Math.floor(box[0] / cell); i <= Math.floor(box[2] / cell); i++)
        for (let j = Math.floor(box[1] / cell); j <= Math.floor(box[3] / cell); j++) {
          const k = keyOf(i, j), l = this.map.get(k);
          l ? l.push(ring) : this.map.set(k, [ring]);
        }
    }
  }
  find(x, y) {
    const list = this.map.get(keyOf(Math.floor(x / this.cell), Math.floor(y / this.cell)));
    if (list) for (const { p, box } of list) if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && inPoly(x, y, p)) return p;
    return undefined;
  }
  has(x, y) { return this.find(x, y) !== undefined; }
}
const keyOf = (i, j) => (i + 32768) * 65536 + (j + 32768);
// the nearest point to a place on a line through `p`, round again to its start if `closed`: the first of those as near
function nearestAlong(x, y, p, closed) {
  let best = null, least = Infinity;
  for (let i = 0; i < (closed ? p.length : p.length - 1); i++) {
    const q = nearestOn(x, y, p[i], p[(i + 1) % p.length]);
    const d = Math.hypot(q[0] - x, q[1] - y);
    if (d < least) [best, least] = [q, d];
  }
  return best;
}
// what is asked of the same thing by every town is worked out once
const once = (of) => { const was = new WeakMap(); return (o) => { let v = was.get(o); if (v === undefined) was.set(o, (v = of(o))); return v; }; };
const boxedOnce = once(boxOf);
const centreOnce = once(centre);
function nearestOn(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [a[0] + dx * u, a[1] + dy * u];
}
// Douglas-Peucker
function simpler(p, gap) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const todo = [[0, p.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop();
    let far = gap, at = 0;
    for (let k = i + 1; k < j; k++) {
      const q = nearestOn(...p[k], p[i], p[j]);
      const d = Math.hypot(p[k][0] - q[0], p[k][1] - q[1]);
      if (d > far) [far, at] = [d, k];
    }
    if (at) { keep[at] = 1; todo.push([i, at], [at, j]); }
  }
  return p.filter((_, i) => keep[i]);
}
const open = (r) => (r.length > 2 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 1e-6 ? r.slice(0, -1) : r);
function simplerRing(r, gap) {
  if (r.length < 5) return r;
  // from the two corners furthest apart, so neither is lost
  let far = 0;
  r.forEach((q, i) => { if (Math.hypot(q[0] - r[0][0], q[1] - r[0][1]) > Math.hypot(r[far][0] - r[0][0], r[far][1] - r[0][1])) far = i; });
  return [...simpler(r.slice(0, far + 1), gap).slice(0, -1), ...simpler([...r.slice(far), r[0]], gap).slice(0, -1)];
}
// the smallest rectangle round a footprint: its middle, long side, short side and the way the long side lies
function rectangle(p) {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  const hull = [...half(s), ...half(s.reverse())];
  let best = null;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const an = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const [c, d] = [Math.cos(an), Math.sin(an)];
    const box = boxOf(hull.map(([x, y]) => [x * c + y * d, y * c - x * d]));
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    if (best && best.size <= w * h) return;
    const [u, v] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    best = { size: w * h, at: [u * c - v * d, u * d + v * c], long: Math.max(w, h), short: Math.min(w, h), an: w >= h ? an : an + Math.PI / 2 };
  });
  return best;
}

// A yes-or-no picture of the town, five and a half metres to a square, to ask what is at a point
class Mask {
  constructor([x0, y0, x1, y1], cell = 0.05) {
    Object.assign(this, { x0, y0, cell, w: Math.ceil((x1 - x0) / cell) + 1, h: Math.ceil((y1 - y0) / cell) + 1 });
    this.on = new Uint8Array(this.w * this.h);
  }
  at(x, y) {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((y - this.y0) / this.cell);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? 0 : this.on[j * this.w + i];
  }
  fill(ring, value = 1) {
    const b = boxOf(ring);
    for (let j = Math.max(0, Math.floor((b[1] - this.y0) / this.cell)); j <= Math.min(this.h - 1, (b[3] - this.y0) / this.cell); j++) {
      const y = this.y0 + (j + 0.5) * this.cell;
      const cuts = [];
      ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length]; if (ay > y !== by > y) cuts.push(ax + ((bx - ax) * (y - ay)) / (by - ay)); });
      cuts.sort((p, q) => p - q);
      for (let k = 0; k + 1 < cuts.length; k += 2)
        for (let i = Math.max(0, Math.round((cuts[k] - this.x0) / this.cell)); i < Math.min(this.w, Math.round((cuts[k + 1] - this.x0) / this.cell)); i++) this.on[j * this.w + i] = value;
    }
  }
  line(p, wide, value = 1) {
    const r = Math.ceil(wide / this.cell);
    for (let k = 1; k < p.length; k++) {
      const [a, b] = [p[k - 1], p[k]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / this.cell));
      for (let s = 0; s <= n; s++) {
        const x = a[0] + ((b[0] - a[0]) * s) / n, y = a[1] + ((b[1] - a[1]) * s) / n;
        const ci = Math.floor((x - this.x0) / this.cell), cj = Math.floor((y - this.y0) / this.cell);
        for (let j = Math.max(0, cj - r); j <= Math.min(this.h - 1, cj + r); j++)
          for (let i = Math.max(0, ci - r); i <= Math.min(this.w - 1, ci + r); i++)
            if (Math.hypot(this.x0 + (i + 0.5) * this.cell - x, this.y0 + (j + 0.5) * this.cell - y) <= wide) this.on[j * this.w + i] = value;
      }
    }
  }
}

// points by the square they are in, to find those near one
class Near {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  add(x, y, v) { const k = keyOf(Math.floor(x / this.cell), Math.floor(y / this.cell)); const l = this.map.get(k); l ? l.push(v) : this.map.set(k, [v]); }
  by(x, y, r) {
    const n = Math.ceil(r / this.cell), i0 = Math.floor(x / this.cell), j0 = Math.floor(y / this.cell);
    const out = [];
    for (let i = i0 - n; i <= i0 + n; i++) for (let j = j0 - n; j <= j0 + n; j++) {
      const l = this.map.get(keyOf(i, j));
      if (l) for (let k = 0; k < l.length; k++) out.push(l[k]);
    }
    return out;
  }
}

// Houses that share a wall, as in a terrace or a pair, stand as one: up to so long, and only where they make a box together
const TERRACE = 0.24;
function joined(homes) {
  const near = new Near(0.1);
  const corners = (h) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => [h.x + (Math.cos(h.an) * u * h.long - Math.sin(h.an) * v * h.short) / 2, h.y + (Math.sin(h.an) * u * h.long + Math.cos(h.an) * v * h.short) / 2]);
  const together = (a, b) => {
    const [c, s] = [Math.cos(a.an), Math.sin(a.an)];
    const box = boxOf([...corners(a), ...corners(b)].map(([x, y]) => [x * c + y * s, y * c - x * s]));
    const [u, v, cu, cv] = [box[2] - box[0], box[3] - box[1], (box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    if (Math.max(u, v) > TERRACE || u * v > 1.14 * (a.long * a.short + b.long * b.short)) return null;
    return { ...a, x: cu * c - cv * s, y: cu * s + cv * c, long: Math.max(u, v), short: Math.min(u, v), an: u >= v ? a.an : a.an + Math.PI / 2, levels: Math.max(a.levels, b.levels), size: a.size + b.size, spare: (u * v) / (a.long * a.short + b.long * b.short) };
  };
  for (const h of homes) near.add(h.x, h.y, h);
  const out = [];
  for (const first of homes) {
    if (first.gone) continue;
    let h = first;
    first.gone = true;
    for (let more = true; more; ) {
      let best = null;
      for (const o of near.by(h.x, h.y, TERRACE)) {
        if (o.gone || o.kind !== h.kind || Math.hypot(o.x - h.x, o.y - h.y) > TERRACE * 0.7) continue;
        const both = together(h, o);
        if (both && (!best || both.spare < best.both.spare)) best = { o, both };
      }
      more = !!best;
      if (best) { best.o.gone = true; h = best.both; }
    }
    out.push(h);
  }
  return out;
}

// How far apart things have to be before each one is shown: `gap` is large for the few that are there from far off, evenly
// spread, and small for the many that fill in between them from nearer. The first of the list are asked first.
const WIDEST = 1.6;
const NARROWEST = 0.05;
function spread(list, widest = WIDEST, least = NARROWEST) {
  const taken = [];
  let left = list;
  for (let gap = widest; gap > least; gap *= 0.88) {
    const grid = new Near(gap);
    for (const q of taken) grid.add(q.x, q.y, q);
    const rest = [];
    for (const q of left) {
      let free = true;
      for (const o of grid.by(q.x, q.y, gap)) if (Math.hypot(o.x - q.x, o.y - q.y) < gap) { free = false; break; }
      if (!free) { rest.push(q); continue; }
      q.gap = gap;
      taken.push(q);
      grid.add(q.x, q.y, q);
    }
    left = rest;
  }
  for (const q of left) q.gap = NARROWEST;
  return [...taken, ...left];
}
const gapByte = (gap) => Math.max(0, Math.min(255, Math.round(Math.log(gap / 0.04) * 64)));

// ---- what there is to go by ----
const linesOf = (g) => (g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : g.type === "Polygon" ? g.coordinates.slice(0, 1) : []);
const ringsOf = (g) => (g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]) : []);

// the nearest of those within `far` of a place that `may` be taken
const nearest = (near, [x, y], far, may) => [...near.by(x, y, far)].reduce((best, c) => { const d = Math.hypot(c.p[0] - x, c.p[1] - y); return d < best.d && may(c) ? { d, c } : best; }, { d: far, c: null }).c;

/* What a preservation order says of the trees of which only a position is known and no kind (`loose`: OpenStreetMap's and the crowns of the
   map of trees), and the trees it has that nothing else does. A tree of an order by itself is a real one: a recorded tree within 6 m is that
   tree already, else a loose one within 8 m is it and takes its kind, else it is new. Then every loose tree inside a group of one kind takes that kind;
   where groups lie in one another the smallest says. No place is made up for a tree of a group */
function protect(loose, recorded, orders) {
  const known = new Near(0.1);
  const nearBy = (near, [x, y], r, of) => [...near.by(x, y, r)].filter((q) => Math.hypot(of(q)[0] - x, of(q)[1] - y) < r);
  for (const p of recorded) known.add(...p, p);
  const bare = new Near(0.1);
  for (const t of loose) bare.add(...t.p, t);
  const added = [];
  for (const [lon, lat, latin] of orders.trees) {
    const p = xy([lon / 1e5, lat / 1e5]);
    if (nearBy(known, p, 6 * METRE, (q) => q).length) continue;
    const there = nearest(bare, p, 8 * METRE, (t) => !t.latin);
    if (there) Object.assign(there, { latin, by: "single" });
    else added.push({ p, latin, by: "single" });
    known.add(...p, p);
  }
  const groups = orders.groups.map(([latin, flat]) => { const p = pairs(flat).map(xy); return { latin, p, box: boxOf(p), size: Math.abs(area(p)) }; }).sort((a, b) => a.size - b.size);
  for (const t of loose) {
    if (t.latin) continue;
    const [x, y] = t.p;
    const group = groups.find(({ p, box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && inPoly(x, y, p));
    if (group) Object.assign(t, { latin: group.latin, by: "group" });
  }
  return added;
}

let shared = null;
async function sources() {
  if (shared) return shared;
  const map = await layout();
  const { MARKS, LOCALS } = await engine("monuments.js");
  // Local models explicitly replacing the source OSM buildings must not also have generic scenery.
  map.replaced = LOCALS.filter((m) => m.replaceFootprint).flatMap((m) => [[m.x, m.y], ...(m.replaceAlso || [])].map(xy));
  map.spots = MARKS.map((m) => xy([m.x, m.y]));
  // one that is wide and low has its front clear of trees: this far to either side of its middle and before it, as it is seen (YAW)
  map.fronts = MARKS.filter((m) => m.wide).map((m) => xy([m.x, m.y]));
  const ponds = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/water.json"), "utf8"));
  map.water = ponds.map((v) => v.o);
  map.islands = ponds.flatMap((v) => v.h);
  map.rivers = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/rivers.json"), "utf8"));
  const ways = [];
  const add = (kind, name, line) => ways.push({ kind, name, p: line.map(xy) });
  for (const f of read("local-roads.geojson").features) {
    const kind = WAY_OF[f.properties.highway];
    if (kind !== undefined) for (const l of linesOf(f.geometry)) add(kind, f.properties.name || "", l);
  }
  for (const f of read("local-paths.geojson").features) for (const l of linesOf(f.geometry)) add(WAYS.path, "", l);
  const areas = [];
  const lies = (kind, ring) => ring.length > 3 && areas.push({ kind, p: open(ring.map(xy)) });
  for (const f of read("local-environment.geojson").features) {
    const { leisure, landuse, natural, waterway } = f.properties;
    if (waterway && ["river", "stream", "ditch", "drain", "canal"].includes(waterway)) for (const l of linesOf(f.geometry)) add(WAYS.stream, waterway === "river" ? "river" : "", l);
    const kind = { park: "park", common: "park", garden: "garden" }[leisure] || { recreation_ground: "park", meadow: "meadow" }[landuse] || { scrub: "scrub", grassland: "meadow", heath: "heath", wetland: "wetland" }[natural];
    if (kind) for (const r of ringsOf(f.geometry)) lies(AREAS[kind], r);
  }
  const extra = JSON.parse(zlib.gunzipSync(fs.readFileSync(EXTRA)));
  for (const [kind, flat] of extra.areas) lies(AREAS[kind], pairs(flat));
  sports(areas, JSON.parse(fs.readFileSync(OSM_SPORTS)));
  for (const [kind, name, flat] of extra.ways || []) add(kind, name, pairs(flat));
  const trees = fs.readdirSync(path.join(ROOT, "data/trees")).filter((f) => /^chunk-/.test(f)).flatMap((f) => read(`trees/${f}`).trees.map((t) => ({ p: xy([t.location.wgs84.longitude, t.location.wgs84.latitude]), latin: t.latinName || "", veteran: true })))
    .concat(fs.readdirSync(path.join(ROOT, "data/town-trees")).flatMap((f) => read(`town-trees/${f}`).trees || []).map((t) => ({ p: xy([t.lon, t.lat]), latin: t.species?.latin || "", street: true, tall: parseFloat(t.attributes?.heightM) || 0, age: t.attributes?.ageCategory || "" })));
  const { rows: lined, single } = JSON.parse(fs.readFileSync(ROWS, "utf8"));
  trees.push(...single.at.map((at) => ({ p: xy(at), latin: "", kind: TREES.indexOf(single.kind) })));
  const rows = lined.map((r) => ({ kind: TREES.indexOf(r.kind), p: r.at.map(xy) }));
  // OpenStreetMap's, but for those that are the same tree as a recorded one: within 6 m of it
  const known = new Near(0.1);
  for (const t of trees) if (t.p.every(Number.isFinite)) known.add(...t.p, t.p);
  for (const r of rows) for (const p of r.p) known.add(...p, p);
  const recorded = trees.filter((t) => t.p.every(Number.isFinite)).map((t) => t.p).concat(rows.flatMap((r) => r.p));
  const loose = [];
  for (const [lon, lat, latin] of JSON.parse(fs.readFileSync(OSM_TREES, "utf8"))) {
    const p = xy([lon / 1e5, lat / 1e5]);
    if ([...known.by(...p, 0.06)].some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 6 * METRE)) continue;
    const t = latin ? { p, latin } : { p, latin, loose: true };
    trees.push(t);
    (latin ? recorded : loose).push(latin ? p : t);
  }
  // every tree of the map of trees outside woods (scripts/build-places-crowns.js), and OpenStreetMap's rows and conifers
  const lidar = crowns().map(([x, y, tall, wide]) => ({ p: [x, y], tall, wide }));
  const osm = JSON.parse(fs.readFileSync(OSM_LINES, "utf8"));
  const [osmRows, conifers] = [osm.rows, osm.conifers].map((l) => l.map((flat) => pairs(flat).map(xy)));
  /* OpenStreetMap's trees with no kind, and the crowns that no recorded tree is, go by the orders; a recorded tree of another source is left as it is */
  const orders = JSON.parse(fs.readFileSync(PROTECTED, "utf8"));
  const unclaimed = new Set(lidar);
  const crownsBy = new Near(0.1);
  for (const c of lidar) crownsBy.add(...c.p, c);
  for (const t of trees) if (!t.loose && t.p.every(Number.isFinite)) unclaimed.delete(nearest(crownsBy, t.p, 8 * METRE, (c) => unclaimed.has(c)));
  trees.push(...protect([...loose, ...unclaimed], recorded, orders));
  const sells = JSON.parse(fs.readFileSync(SHOPS, "utf8")).map(([lon, lat]) => xy([lon / 1e5, lat / 1e5]));
  const held = { water: new Rings(map.water), islands: new Rings(map.islands), conifers: new Rings(conifers) };
  shared = { held, map, ways, areas, trees, rows, sells, lidar, osmRows, conifers, protected: orders, buildings: extra.buildings.map(([kind, levels, flat]) => ({ kind, levels, p: open(pairs(flat).map(xy)) })) };
  return shared;
}
function takeShops() {
  const at = read("boot-places.json").places.filter((p) => SELLS.has(p.category)).map((p) => [p.longitude, p.latitude].map((v) => Math.round(v * 1e5)));
  fs.writeFileSync(SHOPS, `${JSON.stringify(at.sort((a, b) => a[0] - b[0] || a[1] - b[1]))}\n`);
}
// [lon, lat, dlon, dlat, ...] in hundred-thousandths of a degree
function pairs(flat) {
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; out.push([x / 1e5, y / 1e5]); }
  return out;
}
// The painted kind that each genus looks most like. Null for one that is not said or not known
const LOOKS = {
  beech: "fagus nothofagus",
  oak: "quercus castanea juglans",
  hornbeam: "carpinus corylus ostrya alnus ulmus zelkova celtis amelanchier sambucus malus pyrus mespilus morus parrotia",
  holly: "ilex taxus chamaecyparis pinus cedrus thuja cupressus cuprocyparis hesperocyparis juniperus picea abies larix sequoia sequoiadendron metasequoia taxodium cryptomeria calocedrus pseudotsuga platycladus araucaria laurus ligustrum arbutus olea buxus",
  birch: "betula robinia gleditsia salix populus laburnum eucalyptus ailanthus koelreuteria syringa",
  lime: "tilia aesculus catalpa paulownia davidia cercidiphyllum cercis",
  plane: "platanus liquidambar liriodendron",
  ash: "fraxinus",
  cherry: "prunus",
  hawthorn: "crataegus",
  maple: "acer",
  rowan: "sorbus",
};
const GENUS = new Map(Object.entries(LOOKS).flatMap(([kind, all]) => all.split(" ").map((g) => [g, TREES.indexOf(kind)])));
const kindOf = (latin) => GENUS.get(latin.toLowerCase().split(/\s+/)[0]) ?? null;
// 0 to 3, the largest first: how large a recorded tree is, by its height in metres, or else by its age
const sizeOf = ({ tall, age }) => (tall ? (tall < 5 ? 3 : tall < 9 ? 2 : tall < 13 ? 1 : 0) : /^Young/.test(age) ? 3 : /^Early/.test(age) ? 2 : 0);

// ---- one town ----
/* `noYards`: as it would be with no yard beside its line, for a test */
async function town(slug, { noYards = false } = {}) {
  const { map, ways, areas, trees, rows, buildings, sells, lidar, osmRows, held } = await sources();
  const t = map.towns.find((o) => o.slug === slug);
  const i = map.towns.indexOf(t);
  const poly = [];
  for (let k = 0; k < t.poly.length; k += 2) poly.push([t.poly[k], t.poly[k + 1]]);
  const box = boxOf(poly);
  const reach = [box[0] - 0.4, box[1] - 0.4, box[2] + 0.4, box[3] + 0.4];
  const meets = (b) => b[2] > reach[0] && b[0] < reach[2] && b[3] > reach[1] && b[1] < reach[3];
  const land = new Mask(reach);
  land.fill(poly);
  const edge = new Mask(reach);
  edge.line([...poly, poly[0]], 0.12);
  /* a house stands well back from the edge of the land: from far off it is drawn larger than it is, and would hang over */
  const brink = new Mask(reach);
  // along a border with another town the land goes on, so it stands back only as far as a garden does
  const others = new Set(map.towns.filter((o) => o !== t).flatMap((o) => Array.from({ length: o.poly.length / 2 }, (_, k) => `${o.poly[k * 2]},${o.poly[k * 2 + 1]}`)));
  poly.forEach((q, k) => { const next = poly[(k + 1) % poly.length]; brink.line([q, next], others.has(`${q}`) && others.has(`${next}`) ? 0.22 : 0.34); });
  const near = new Mask(reach);
  near.fill(poly);
  near.line([...poly, poly[0]], 0.3);

  // the ways that are on it, cut where they leave it
  const lines = [];
  for (const w of ways) {
    if (!meets(boxedOnce(w.p))) continue;
    let run = [];
    const done = () => { if (run.length > 1) lines.push({ kind: w.kind, name: w.name, p: simpler(run, w.kind < 5 ? 0.012 : 0.022) }); run = []; };
    w.p.forEach((q, k) => {
      const a = w.p[k - 1];
      if (a) {
        const n = Math.ceil(Math.hypot(q[0] - a[0], q[1] - a[1]) / 0.25);
        for (let s = 1; s < n; s++) { const m = [a[0] + ((q[0] - a[0]) * s) / n, a[1] + ((q[1] - a[1]) * s) / n]; near.at(...m) ? run.push(m) : done(); }
      }
      near.at(...q) ? run.push(q) : done();
    });
    done();
  }
  lines.sort((a, b) => a.kind - b.kind);
  const streets = new Near(0.5);
  for (const w of lines) {
    if (w.kind > 5) continue;
    for (let k = 1; k < w.p.length; k++) {
      const [a, b] = [w.p[k - 1], w.p[k]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.4));
      for (let s = 0; s < n; s++) streets.add(a[0] + ((b[0] - a[0]) * (s + 0.5)) / n, a[1] + ((b[1] - a[1]) * (s + 0.5)) / n, { a, b, kind: w.kind });
    }
  }
  const street = (x, y, far, most = 4) => {
    let best = null;
    for (const s of streets.by(x, y, far)) {
      if (s.kind > most) continue;
      const q = nearestOn(x, y, s.a, s.b);
      const d = Math.hypot(x - q[0], y - q[1]);
      if (d < far && (!best || d < best.d)) best = { d, q, kind: s.kind };
    }
    return best;
  };

  // the railway, which is smoother on this map than it is
  /* none of it where it is under the ground (`under`, shapes.js): the streets, houses and trees over a tunnel are as they are */
  const rails = map.routes.map((r) => {
    const p = [];
    for (let k = 0, along = 0; k < r.p.length; k += 2) {
      if (k) along += Math.hypot(r.p[k] - r.p[k - 2], r.p[k + 1] - r.p[k - 1]);
      if (along >= (r.under || 0)) p.push([r.p[k], r.p[k + 1]]);
    }
    return p;
  });
  const line = new Mask(reach);
  for (const p of rails) line.line(p, 0.1);
  /* and the land that the yards beside it take (sidings.js): no house, larger building, tree or pitch stands on one. Each is taken out once
     everything has been spread out, so that nothing else of the town moves for it */
  const { buildWorld } = await engine("world.js");
  const sidings = noYards ? [] : (await engine("sidings.js")).clearings(buildWorld());
  const onSidings = (p) => sidings.some((ring) => p.some((q) => inPoly(...q, ring)) || ring.some((q) => inPoly(...q, p)));

  // its buildings: a box with a pitched roof for a house or a terrace, the real outline for one that is large and no box
  const marks = map.spots.filter((p) => inPoly(...p, poly));
  const replaced = (map.replaced || []).filter((p) => inPoly(...p, poly));
  const shops = new Near(0.5);
  for (const p of sells) if (meets([...p, ...p])) shops.add(...p, p);
  const homes = [], shapes = [];
  for (const b of buildings) {
    const c = centreOnce(b.p);
    if (!land.at(...c) || brink.at(...c) || line.at(...c)) continue;
    const size = Math.abs(area(b.p)) / METRE ** 2;
    if (size < 26 || (b.kind === "shed" && size < 60)) continue;
    if (marks.some((m) => Math.hypot(m[0] - c[0], m[1] - c[1]) < 0.17)) continue;
    if (replaced.some((p) => inPoly(...p, b.p))) continue;
    const r = rectangle(b.p);
    const full = size / (r.size / METRE ** 2);
    const kind = KIND[b.kind] ?? ([...shops.by(...c, Math.hypot(r.long, r.short) / 2 + 0.01)].some((p) => inPoly(...p, b.p)) ? KIND.shop : size > 900 ? KIND.works : KIND.house);
    if (size > 420 && (full < 0.8 || size > 1500)) {
      if (!onSidings(b.p)) shapes.push({ kind, levels: b.levels, p: simplerRing(b.p, 0.012), c });
      continue;
    }
    // an L or a T keeps its area, not its reach
    const k = Math.sqrt(Math.max(0.5, full));
    homes.push({ x: r.at[0], y: r.at[1], long: r.long * (r.long > 2 * r.short ? 1 : k), short: r.short * k, an: r.an, kind, levels: b.levels, size });
  }
  // a few streets have no houses in OpenStreetMap yet: they get some of their own, all alike, where nothing is for 100 m
  const stand = new Near(1), open = new Mask(reach);
  for (const h of homes) stand.add(h.x, h.y, h);
  for (const o of shapes) stand.add(...o.c, o);
  for (const a of areas) if (a.kind !== AREAS.grass && meets(boxedOnce(a.p))) open.fill(a.p);
  for (const r of map.forest) { const p = []; for (let k = 0; k < r.length; k += 2) p.push([r[k], r[k + 1]]); if (meets(boxOf(p))) open.fill(p); }
  const drawnUp = [];
  for (const w of lines) {
    if (w.kind !== WAYS.residential) continue;
    let left = 0.09;
    for (let k = 1; k < w.p.length; k++) {
      const [a, b] = [w.p[k - 1], w.p[k]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), [u, v] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      for (; left < l; left += 0.125)
        for (const side of [-1, 1]) {
          const [x, y] = [a[0] + u * left - v * side * 0.15, a[1] + v * left + u * side * 0.15];
          if (!land.at(x, y) || brink.at(x, y) || line.at(x, y) || open.at(x, y) || street(x, y, 0.13, 5)) continue;
          const real = [...stand.by(x, y, 1)].some((o) => Math.hypot((o.x ?? o.c[0]) - x, (o.y ?? o.c[1]) - y) < 0.9);
          // a lane by itself has none because there are none
          const built = [...streets.by(x, y, 1)].filter((o) => o.kind === WAYS.residential && Math.hypot((o.a[0] + o.b[0]) / 2 - x, (o.a[1] + o.b[1]) / 2 - y) < 1.2).length > 13;
          if (!real && built && !drawnUp.some((o) => Math.hypot(o.x - x, o.y - y) < 0.12)) drawnUp.push({ x, y, long: 0.088 + rnd(x, y) * 0.03, short: 0.074, an: Math.atan2(v, u), kind: KIND.house, levels: 0, size: 90, made: true });
        }
      left -= l;
    }
  }
  const order = [...joined(homes), ...drawnUp].map((h) => [h.size > 260 ? 0 : 1, rnd(h.x, h.y), h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((v) => v[2]);
  const spaced = spread(order).filter((h) => !onSidings([[h.x, h.y]]));
  for (const h of spaced) {
    const s = street(h.x, h.y, 0.55);
    h.from = s ? Math.atan2(h.y - s.q[1], h.x - s.q[0]) : 0;
    h.off = s ? s.d : 0.55;
    h.road = s ? Math.max(1, s.kind) : WAYS.residential;
  }

  // open land, the largest first so that what lies on it is on top
  const fields = areas.filter((a) => meets(boxedOnce(a.p)) && a.p.some((q) => land.at(...q))).map((a) => ({ ...a, p: simplerRing(a.p, 0.02), size: Math.abs(area(a.p)) })).filter((a) => a.p.length > 2 && a.size > 0.0016);
  const rank = (a) => (a.ground ? 1.5 : a.kind >= AREAS.parking ? 2 : a.kind === AREAS.wood ? 1 : 0);
  fields.sort((a, b) => rank(a) - rank(b) || b.size - a.size);

  /* nor a pitch or a car park on a yard */
  for (let i = fields.length - 1; i >= 0; i--) if ((isPitch(fields[i].kind) || fields[i].kind === AREAS.parking) && onSidings(fields[i].p)) fields.splice(i, 1);

  /* no street or path but a main road runs through a yard: it ends at its edge, and goes on past it */
  for (let i = lines.length - 1; i >= 0; i--) {
    const w = lines[i];
    if (w.kind <= WAYS.tertiary || w.kind === WAYS.stream || !onSidings(w.p)) continue;
    const pieces = outside(w.p, sidings);
    lines.splice(i, 1, ...pieces.map((p) => ({ ...w, p })));
  }

  // ---- its trees ----
  const wood = new Mask(reach);
  for (const r of map.forest) { const p = []; for (let k = 0; k < r.length; k += 2) p.push([r[k], r[k + 1]]); if (meets(boxOf(p))) wood.fill(p); }
  for (const a of fields) if (a.kind === AREAS.wood) wood.fill(a.p);
  for (const a of fields) if (a.kind === AREAS.heath || a.kind === AREAS.meadow) wood.fill(a.p, 0);
  const taken = new Mask(reach);
  for (const w of lines) if (w.kind < 6) taken.line(w.p, [0.17, 0.12, 0.1, 0.09, 0.075, 0.045][w.kind]);
  for (const w of lines) if (w.kind === WAYS.path) taken.line(w.p, 0.03);
  for (const p of rails) taken.line(p, 0.16);
  /* of a whole cricket ground, only its square and what is round that: trees stand along its edge */
  for (const a of fields) if (isPitch(a.kind) || a.kind === AREAS.parking || a.kind === AREAS.allotments) taken.fill(a.ground ? drawnTo(a.p, 0.4) : a.p);
  for (const v of map.water) taken.fill(v);
  for (const v of map.rivers) taken.line(v.p, v.w / 2 + 0.04);
  for (const b of [...shapes.map((s) => s.p)]) taken.fill(b);
  for (const h of spaced) {
    const [c, s, l, w] = [Math.cos(h.an), Math.sin(h.an), h.long / 2, h.short / 2];
    taken.fill([[l, w], [-l, w], [-l, -w], [l, -w]].map(([u, v]) => [h.x + u * c - v * s, h.y + u * s + v * c]));
  }
  const { YAW, AGAINST } = await engine("constants.js");
  const before = (x, y) => map.fronts.some(([a, b]) => { const [u, v] = [x - a, y - b], [X, Y] = [u * Math.cos(YAW) - v * Math.sin(YAW), u * Math.sin(YAW) + v * Math.cos(YAW)]; return Math.abs(X) < FRONT[0] && Y > -0.1 && Y < FRONT[1]; });
  /* Every recorded tree on its land that is not in water is drawn where it is recorded. One that would stand in a street as that is drawn from close to goes out to
     its kerb, and one inside a house as that is drawn to its nearest side */
  const walls = new Near(0.5);
  for (const h of spaced) walls.add(h.x, h.y, h);
  const offRoad = ([x, y]) => {
    const s = street(x, y, KERB[0], WAYS.service);
    if (!s) return null;
    // the one it is furthest into
    let worst = null;
    for (const w of streets.by(x, y, KERB[0])) {
      const q = nearestOn(x, y, w.a, w.b);
      const [d, into] = [Math.hypot(x - q[0], y - q[1]), KERB[w.kind] - Math.hypot(x - q[0], y - q[1])];
      if (into > 0.001 && (!worst || into > worst.into)) worst = { into, d, q, w };
    }
    if (!worst) return null;
    const { d, q, w } = worst, far = KERB[w.kind] + 0.001;
    const [u, v] = d > 1e-6 ? [(x - q[0]) / d, (y - q[1]) / d] : [(w.a[1] - w.b[1]) / Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), (w.b[0] - w.a[0]) / Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])];
    return [q[0] + u * far, q[1] + v * far];
  };
  /* each house as it stands, with its reach, so that one too far off is passed over at once */
  const turned = once((h) => { const [l, w] = [h.long / 2 + 0.008, h.short / 2 + 0.008]; return { c: Math.cos(h.an), n: Math.sin(h.an), l, w, reach: l * l + w * w + 1e-9 }; });
  const larger = new Rings(shapes.map((o) => o.p));
  const outOfDoors = ([x, y]) => {
    for (const h of walls.by(x, y, 0.3)) {
      const { c, n, l, w, reach } = turned(h);
      const dx = x - h.x, dy = y - h.y;
      if (dx * dx + dy * dy > reach) continue;
      const u = dx * c + dy * n, v = dy * c - dx * n;
      if (Math.abs(u) >= l || Math.abs(v) >= w) continue;
      const [a, b] = l - Math.abs(u) < w - Math.abs(v) ? [(u < 0 ? -1 : 1) * (l + 0.001), v] : [u, (v < 0 ? -1 : 1) * (w + 0.001)];
      return [h.x + a * c - b * n, h.y + a * n + b * c];
    }
    const p = larger.find(x, y);
    if (!p) return null;
    const q = nearestAlong(x, y, p, true);
    const d = Math.hypot(q[0] - x, q[1] - y) || 1;
    return [q[0] + ((q[0] - x) / d) * 0.008, q[1] + ((q[1] - y) / d) * 0.008];
  };
  const stoodAt = (p) => {
    let q = p;
    for (let i = 0; i < 3; i++) { q = outOfDoors(q) || q; q = offRoad(q) || q; }
    return q;
  };
  // where there is water: inside a pond, or within SHY of its shore or of a river or stream
  const shores = new Near(0.2);
  const shore = (p, wide) => {
    for (let k = 1; k < p.length; k++) {
      const [a, b] = [p[k - 1], p[k]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2));
      const at = (s) => [a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n];
      for (let s = 0; s < n; s++) shores.add(...at(s + 0.5), { a: at(s), b: at(s + 1), wide });
    }
  };
  for (const v of [...map.water, ...map.islands]) shore([...v, v[0]], SHY);
  for (const v of map.rivers) shore(v.p, v.w / 2 + SHY);
  for (const w of lines) if (w.kind === WAYS.stream) shore(w.p, STREAM + SHY);
  const wet = (x, y) => (held.water.has(x, y) && !held.islands.has(x, y)) || shores.by(x, y, 0.25).some(({ a, b, wide }) => { const q = nearestOn(x, y, a, b); return Math.hypot(q[0] - x, q[1] - y) < wide; });
  // the nearest dry place to one in the water, where it would be on no road, railway or house, and against no other tree
  const stands = new Near(0.1);
  const soak = { moved: 0, left: 0 };
  const ashore = ([x, y]) => {
    for (let d = 0.005, edge = 0; d <= Math.min(FURTHEST, edge ? edge + PAST : FURTHEST); d += 0.005)
      for (let k = 0; k < 32; k++) {
        const q = [x + Math.cos((k * Math.PI) / 16) * d, y + Math.sin((k * Math.PI) / 16) * d];
        if (wet(...q)) continue;
        edge ||= d;
        if (!land.at(...q) || line.at(...q) || before(...q) || offRoad(q) || outOfDoors(q) || stands.by(...q, ELBOW).some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < ELBOW)) continue;
        soak.moved++;
        stands.add(...q, q);
        return q;
      }
    soak.left++;
    return null;
  };
  // The rows that people know come first, and nothing takes their place. Each tree stands clear of the road beside it, as wide as that is drawn
  // with the town in view, and every second one is there from however far off and the rest
  // from nearer, so that a row is evenly spaced at every distance
  const built = new Mask(reach);
  for (const v of map.water) { built.fill(v); built.line([...v, v[0]], 0.14); }
  for (const b of shapes) built.fill(b.p);
  for (const h of spaced) built.line([[-0.5, 0], [0.5, 0]].map(([u]) => [h.x + Math.cos(h.an) * h.long * u, h.y + Math.sin(h.an) * h.long * u]), h.short / 2 + 0.03);
  const rowed = rows.flatMap(({ p, kind }) => {
    const stood = (x, y) => land.at(x, y) && !edge.at(x, y) && !street(x, y, 0.06, WAYS.service) && !built.at(x, y);
    const placed = p.map(([x, y]) => {
      const s = street(x, y, 0.3, WAYS.service);
      const clear = s ? CLEAR[s.kind] : 0;
      if (!s || s.d >= clear) return [x, y];
      /* where a house or a lane is in its way there, it stands a little nearer to the road, between the two */
      const at = [1, 0.9, 0.8, 0.72].map((k) => Math.max(s.d, clear * k)).map((d) => [s.q[0] + ((x - s.q[0]) * d) / s.d, s.q[1] + ((y - s.q[1]) * d) / s.d]);
      return at.find((q) => stood(...q)) || at[0];
    });
    const [a, b] = [placed[0], placed.at(-1)];
    const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
    /* those of a row that runs away from us stand further apart (scripts/build-tree-rows.js), and are no larger for it */
    const apart = Math.max(LINED, far / (placed.length - 1) / (1 + (AWAY * Math.abs(b[1] - a[1])) / far));
    const middle = placed.length >> 1;
    const up = placed.map(([x, y], k) => {
      if (!stood(x, y)) return null;
      const at = wet(x, y) ? ashore([x, y]) : [x, y];
      return at && { x: at[0], y: at[1], kind, row: true, wood: false, real: true, gap: apart * ((k - middle) % 2 ? 1 : 2) };
    });
    /* one or two by themselves are no row */
    return up.filter((q, k) => q && [0, 1, 2].some((n) => [0, 1, 2].every((m) => up[k - n + m])));
  });
  // no other tree stands in a row or against it, and on a green with rows there are none but those that are known
  const beside = new Near(0.5);
  for (const q of rowed) beside.add(q.x, q.y, q);
  const bare = new Mask(reach);
  for (const a of fields) if (a.kind === AREAS.green && rowed.some((q) => inPoly(q.x, q.y, a.p))) bare.fill(a.p);
  const free = (x, y) => !before(x, y) && land.at(x, y) && !edge.at(x, y) && !taken.at(x, y) && ![...beside.by(x, y, AGAINST)].some((q) => Math.hypot(q.x - x, q.y - y) < AGAINST);
  /* and one that stands by itself on a green leaves the pond beside it in view */
  const pond = new Mask(reach);
  for (const v of map.water) pond.line([...v, v[0]], 0.45);
  const beyond = ([x, y]) => [...beside.by(x, y, 0.06)].some((r) => Math.hypot(r.x - x, r.y - y) < 0.25);
  const recorded = trees.filter((q) => q.p.every(Number.isFinite) && land.at(...q.p) && !(q.kind !== undefined && pond.at(...q.p)) && !beyond(q.p));
  /* a recorded tree and a crown of the map within 8 m of it are one tree: where it is recorded, what it is recorded as, and as tall as the crown */
  const onLand = lidar.filter((c) => land.at(...c.p) && !beyond(c.p));
  const crownsBy = new Near(0.1);
  for (const c of onLand) crownsBy.add(...c.p, c);
  const one = new Set();
  const known = recorded.map((q) => {
    /* two trees that orders know by themselves are two trees */
    const crown = nearest(crownsBy, q.p, 8 * METRE, (c) => !one.has(c) && !(q.by === "single" && c.by === "single"));
    if (crown) one.add(crown);
    /* one of which only the position was known takes what an order says of its crown, and of the two an order for one tree says more */
    const said = q.loose && crown?.latin && (!q.latin || (q.by !== "single" && crown.by === "single")) ? crown : q;
    const [x, y] = stoodAt(q.p);
    return { x, y, at: q.p, kind: q.kind ?? kindOf(said.latin), by: said.by, size: sizeOf(crown ? { tall: crown.tall } : q), tall: crown?.tall || q.tall || 0, wood: !!wood.at(x, y), real: true, veteran: !!q.veteran };
  });
  // one of which no kind is said takes that of a neighbour
  const mix = new Near(2);
  for (const q of known) if (q.kind !== null) mix.add(q.x, q.y, q);
  const like = (x, y, k) => { const l = [...mix.by(x, y, 1)]; return l.length > 5 ? l[Math.floor(k * l.length)].kind : [0, 1, 1, 2, 2, 4, 5][Math.floor(k * 7)]; };
  for (const q of known) if (q.kind === null) q.kind = like(q.x, q.y, rnd(q.x, q.y));
  const needled = (x, y) => held.conifers.has(x, y);
  /* the other crowns are trees where they stand, of the kind that an order says or of no known kind. None is on a road, a railway or water, or in a house: it goes to the kerb
     or the wall, and where there is no room for it there it is left out */
  const lost = { road: 0, house: 0, rail: 0, water: 0 };
  /* a crown that is well out over water is no tree to move: what stands at the very edge goes ashore below, with the recorded ones */
  const afloat = new Mask(reach);
  for (const v of map.water) afloat.fill(v);
  for (const v of map.rivers) afloat.line(v.p, v.w / 2);
  for (const w of lines) if (w.kind === WAYS.stream) afloat.line(w.p, 0.02);
  const crowned = (p, tall, { latin, by } = {}) => {
    let [x, y] = stoodAt(p);
    const why = before(x, y) || !land.at(x, y) ? "house" : line.at(x, y) ? "rail" : afloat.at(x, y) ? "water" : outOfDoors([x, y]) || Math.hypot(x - p[0], y - p[1]) > 12 * METRE ? "house" : offRoad([x, y]) ? "road" : "";
    if (why) return void lost[why]++;
    /* a small one of no known kind is a hawthorn or a cherry to look at */
    const k = rnd(x, y);
    const kind = kindOf(latin || "") ?? (needled(x, y) ? TREES.indexOf("holly") : tall < 6 ? ["hawthorn", "cherry", "cherry", "hawthorn", "lime"].map((v) => TREES.indexOf(v))[Math.floor(k * 5)] : like(x, y, k));
    if (kindOf(latin || "") !== null) mix.add(x, y, { x, y, kind });
    known.push({ x, y, at: p, by, kind, size: sizeOf({ tall }), tall, wood: !!wood.at(x, y), real: true });
  };
  /* those that an order names first, so that the others can take after them */
  for (const c of onLand.filter((c) => !one.has(c)).sort((a, b) => !a.latin - !b.latin)) crowned(c.p, c.tall, c);
  /* OpenStreetMap's rows of trees, a tree every 8 m where neither a record nor a crown has one */
  const stoodBy = new Near(0.5);
  for (const q of known) stoodBy.add(q.x, q.y, q);
  const taken8 = (x, y) => [...stoodBy.by(x, y, 8 * METRE)].some((q) => Math.hypot(q.x - x, q.y - y) < 8 * METRE);
  for (const p of osmRows)
    for (let k = 1; k < p.length; k++) {
      const [a, b] = [p[k - 1], p[k]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let d = 4 * METRE; d < l; d += 8 * METRE) {
        const x = a[0] + ((b[0] - a[0]) * d) / l, y = a[1] + ((b[1] - a[1]) * d) / l;
        if (!land.at(x, y) || beyond([x, y]) || taken8(x, y)) continue;
        const was = known.length;
        crowned([x, y], 7);
        if (known.length > was) stoodBy.add(known[was].x, known[was].y, known[was]);
      }
    }
  /* those that are in water go ashore now that all the others have their places, or are left out */
  for (const q of [...rowed, ...known]) if (!wet(q.x, q.y)) stands.add(q.x, q.y, [q.x, q.y]);
  const dried = known.filter((q) => {
    if (!wet(q.x, q.y)) return true;
    const at = ashore([q.x, q.y]);
    if (at) Object.assign(q, { x: at[0], y: at[1], wood: !!wood.at(...at) });
    return !!at;
  });
  const planted = [];
  const room = (x, y) => free(x, y) && !bare.at(x, y) && ![...stoodBy.by(x, y, 0.25)].some((q) => Math.hypot(q.x - x, q.y - y) < 0.25);
  const plant = (x, y, kind) => {
    if (!room(x, y)) return;
    const at = wet(x, y) ? ashore([x, y]) : [x, y];
    if (!at) return;
    if (room(...at)) return void planted.push({ x: at[0], y: at[1], kind, wood: !!wood.at(...at) });
    soak.moved--;
    soak.left++;
  };
  // the woods, which the map of trees leaves out, filled between the recorded trees
  const STEP = 0.31;
  for (let y = box[1], n = 0; y < box[3]; y += STEP * 0.86, n++)
    for (let x = box[0] + ((n % 2) * STEP) / 2; x < box[2]; x += STEP) {
      const a = x + (rnd(x, y) - 0.5) * STEP * 0.7, b = y + (rnd(y, x) - 0.5) * STEP * 0.7;
      if (wood.at(a, b)) plant(a, b, needled(a, b) ? TREES.indexOf("holly") : like(a, b, rnd(a, b)));
    }
  // the nearest that the page ever comes asks for .25 between them, and for twice that outside the woods (treeGap, stature.js)
  const all = spread([...dried.filter((q) => free(q.x, q.y)).sort((a, b) => a.size - b.size || rnd(a.x, a.y) - rnd(b.x, b.y)), ...planted], 1.6, 0.24).filter((q) => q.gap > (q.wood ? 0.25 : FAR));

  // the main roads are to be seen from far off, so a tree that would stand over one then is not there until there is room
  for (const q of all) {
    const s = street(q.x, q.y, 1.6, WAYS.tertiary);
    if (s && s.kind > 0) q.gap = Math.min(q.gap, Math.max(q.wood ? 0.3 : 0.6, (s.d * (q.wood ? 1 : 2)) / (q.y > s.q[1] ? 1.9 : 1.1)));
  }
  all.push(...rowed);
  for (let i = all.length - 1; i >= 0; i--) if (onSidings([[all[i].x, all[i].y]])) all.splice(i, 1);
  all.sort((a, b) => b.gap * (b.wood ? 2 : 1) - a.gap * (a.wood ? 2 : 1));
  /* and the real ones that there is no room for from further off, which are there from close to: a block of their own at the end of the file */
  const there = new Set(all);
  /* but none on a yard's tracks, which are drawn wider than they are */
  const close = dried.filter((q) => !there.has(q) && !onSidings([[q.x, q.y]]));
  // Veteran-register locations are places, not decorative 3D scenery. Keep them in the
  // source and spacing/deduplication pass above, so a matching lidar crown or another
  // decorative tree is not drawn instead; omit them from both rendered zoom layers.
  const scenery = (list) => list.filter((q) => !q.veteran);
  const treesFar = scenery(all), treesClose = scenery(close);
  return { slug, i, box: reach, homes: spaced, shapes, ways: lines, areas: fields, trees: treesFar, close: treesClose, lost, soak,
    real: scenery(dried).length + rowed.length, veteransOmitted: { far: all.length - treesFar.length, close: close.length - treesClose.length } };
}

/* Says of each pitch what sport it is, by where its middle is. A cricket ground that has no cricket pitch mapped on it
   is one itself */
function sports(areas, said) {
  const middle = (p) => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  const of = said.map(([sport, hard, ground, flat]) => ({ kind: SPORT + SPORTS.indexOf(sport) * 2 + hard, sport, ground, p: open(pairs(flat).map(xy)) }));
  const by = new Near(1);
  for (const a of areas) if (a.kind === AREAS.pitch) by.add(...middle(a.p), a);
  for (const s of of.filter((s) => !s.ground)) {
    const [x, y] = middle(s.p);
    for (const a of by.by(x, y, 0.1)) if (Math.hypot(middle(a.p)[0] - x, middle(a.p)[1] - y) < 8 * METRE) a.kind = s.kind;
  }
  for (const s of of.filter((s) => s.ground && s.sport === "cricket")) {
    if (of.some((o) => !o.ground && o.sport === "cricket" && inPoly(...middle(o.p), s.p))) continue;
    areas.push({ kind: s.kind, p: s.p, ground: true });
  }
}
const drawnTo = (p, k) => { const [x, y] = [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]; return p.map((q) => [x + (q[0] - x) * k, y + (q[1] - y) * k]); };

// ---- the file: a header, then two-byte numbers, then one-byte ones ----
const MAGIC = 0x32544650; // "PFT2"
function pack(d) {
  const [x0, y0, x1, y1] = d.box;
  const unit = Math.max(x1 - x0, y1 - y0) / 65535;
  const at = ([x, y]) => [Math.max(0, Math.min(65535, Math.round((x - x0) / unit))), Math.max(0, Math.min(65535, Math.round((y - y0) / unit)))];
  const many = (list) => list.flatMap((o) => o.p.flatMap(at));
  const wide = [
    d.homes.flatMap((h) => at([h.x, h.y])),
    d.trees.flatMap((q) => at([q.x, q.y])),
    ...[d.shapes, d.ways, d.areas].flatMap((l) => [l.map((o) => o.p.length), many(l)]),
  ];
  const turn = (an, whole) => Math.round((((an % whole) + whole) % whole) / whole * 256) & 255;
  const metres = (v, k) => Math.max(1, Math.min(255, Math.round(v / METRE / k)));
  const is = (q) => q.kind | (q.wood ? 16 : 0) | (q.row ? 32 : q.real ? 128 | (q.size << 5) : 0);
  const thin = [
    ...d.homes.flatMap((h) => [metres(h.long, 0.5), metres(h.short, 0.5), turn(h.an, Math.PI), gapByte(h.gap), turn(h.from, Math.PI * 2), Math.min(255, Math.round(h.off * 400)), h.kind | (Math.min(7, h.levels || 0) << 2) | ((h.road - 1) << 5)]),
    ...d.trees.flatMap((q) => [is(q), gapByte(q.gap)]),
    ...d.shapes.map((o) => o.kind | (Math.min(7, o.levels || 0) << 3)),
    ...d.ways.map((o) => o.kind),
    ...d.areas.map((o) => o.kind),
  ];
  const counts = [d.homes.length, d.trees.length, d.shapes.length, wide[3].length / 2, d.ways.length, wide[5].length / 2, d.areas.length, wide[7].length / 2];
  const two = Uint16Array.from(wide.flat());
  const head = Buffer.alloc(4 + 12 + counts.length * 4);
  head.writeUInt32LE(MAGIC, 0);
  [x0, y0, unit].forEach((v, k) => head.writeFloatLE(v, 4 + k * 4));
  counts.forEach((v, k) => head.writeUInt32LE(v, 16 + k * 4));
  return Buffer.concat([head, Buffer.from(two.buffer), Buffer.from(thin), packClose(d.close, [x0, y0, x1, y1], is)]);
}

/* The trees that are there from close to only, three bytes each: how many, the squares across and down, how many in each square, and for
   each tree where in its square it is, a hundredth of a map unit to a step, and what it is. Kept in step with places-map/src/detail.js */
const SQUARE = 2.56;
function packClose(list, [x0, y0, x1, y1], is) {
  const [across, down] = [Math.ceil((x1 - x0) / SQUARE) + 1, Math.ceil((y1 - y0) / SQUARE) + 1];
  const squares = Array.from({ length: across * down }, () => []);
  for (const q of list) {
    const [a, b] = [Math.round((q.x - x0) * 100), Math.round((q.y - y0) * 100)];
    squares[(b >> 8) * across + (a >> 8)].push([b & 255, a & 255, is(q)]);
  }
  const head = Buffer.alloc(8 + squares.length * 2);
  head.writeUInt32LE(list.length, 0);
  head.writeUInt16LE(across, 4);
  head.writeUInt16LE(down, 6);
  squares.forEach((l, k) => head.writeUInt16LE(l.length, 8 + k * 2));
  return Buffer.concat([head, Buffer.from(squares.flatMap((l) => l.sort((p, q) => p[0] - q[0] || p[1] - q[1]).flatMap(([b, a, what]) => [a, b, what])))]);
}

// ---- asking OpenStreetMap ----
const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
async function ask(query) {
  let last = "";
  for (let round = 0; round < 4; round++) {
    for (const url of SERVERS) {
      try {
        const answer = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), headers: { "User-Agent": "places-map-build/1.0" } });
        if (answer.ok) {
          const { elements, remark } = await answer.json();
          // What ran out of time or memory is answered with a part of it, and a note that says so.
          if (!/runtime error/i.test(remark || "")) return elements;
          last = remark;
        }
      } catch { /* the next one */ }
      await new Promise((done) => setTimeout(done, 5000));
    }
  }
  throw new Error(`OpenStreetMap did not answer${last && ` in full: ${last}`}`);
}
const AREA_TAGS = [
  ["natural", { wood: "wood" }],
  ["leisure", { pitch: "pitch", golf_course: "golf", playground: "playground", track: "pitch" }],
  ["amenity", { parking: "parking", school: "school", college: "school", grave_yard: "churchyard" }],
  ["landuse", { allotments: "allotments", cemetery: "churchyard", churchyard: "churchyard", farmland: "farmland", orchard: "allotments", grass: "grass", village_green: "green", forest: "wood" }],
  ["golf", { green: "pitch" }],
];
const BUILDING = {
  shed: /^(garage|garages|shed|carport|greenhouse|roof|hut|service|kiosk|toilets)$/,
  shop: /^(retail|commercial|shop|supermarket|office|pub|hotel|mixed)$/,
  works: /^(industrial|warehouse|hangar|manufacture|depot|train_station|sports_centre|sports_hall)$/,
  hall: /^(school|college|university|church|chapel|hospital|public|civic|library|hall|community_centre|kindergarten|mosque|synagogue|temple|cathedral)$/,
};
// The app's own roads, paths, streams and parks were asked for as far west as this. What lies wholly beyond it comes from here too
const APP_WEST = -0.035;
const PATHS = /^(path|footway|cycleway|track|bridleway)$/;
const STREAMS = /^(river|stream|ditch|drain|canal)$/;
const OPEN_TAGS = [
  ["leisure", { park: "park", common: "park", garden: "garden" }],
  ["landuse", { recreation_ground: "park", meadow: "meadow" }],
  ["natural", { scrub: "scrub", grassland: "meadow", heath: "heath", wetland: "wetland" }],
];
const cut = (p) => { let was = [0, 0]; return p.flatMap(([lon, lat]) => { const q = [Math.round(lon * 1e5), Math.round(lat * 1e5)]; const d = [q[0] - was[0], q[1] - was[1]]; was = q; return d; }); };
const meet = (a, b) => a[2] > b[0] && a[0] < b[2] && a[3] > b[1] && a[1] < b[3];
// Only what lies on or beside these towns (all of them, if not said), in whole hundred-thousandths of a degree from one point to the next
async function reduce(elements, boxes) {
  boxes ||= (await outlines()).map((t) => t.box);
  const buildings = [], areas = [], ways = [];
  for (const e of elements) {
    if (e.type !== "way" || !e.geometry || e.geometry.length < 2) continue;
    const p = e.geometry.map((q) => [q.lon, q.lat]);
    const b = boxOf(p.map(xy));
    if (!boxes.some((o) => meet(b, o))) continue;
    const beyond = Math.max(...p.map((q) => q[0])) < APP_WEST;
    const { highway, waterway, footway } = e.tags;
    if (highway || (waterway && !e.tags.natural)) {
      const kind = STREAMS.test(waterway) ? WAYS.stream : PATHS.test(highway) ? WAYS.path : WAY_OF[highway];
      if (beyond && kind !== undefined && !/^(sidewalk|crossing)$/.test(footway) && e.tags.tunnel !== "yes" && e.tags.tunnel !== "culvert") ways.push([kind, waterway === "river" ? "river" : kind < WAYS.path ? e.tags.name || "" : "", cut(p)]);
      continue;
    }
    if (p.length < 4) continue;
    if (e.tags.building) {
      const kind = Object.keys(BUILDING).find((k) => BUILDING[k].test(e.tags.building)) || (e.tags.shop ? "shop" : "");
      buildings.push([kind, Math.round(Number(e.tags["building:levels"]) || 0), cut(p)]);
      continue;
    }
    for (const [tag, kinds] of beyond ? [...OPEN_TAGS, ...AREA_TAGS] : AREA_TAGS) if (kinds[e.tags[tag]]) { areas.push([kinds[e.tags[tag]], cut(p)]); break; }
  }
  return { buildings, areas, ways };
}
// each town's name and the box round its land
async function outlines() {
  return (await layout()).towns.map((t) => ({ slug: t.slug, box: boxOf(Array.from({ length: t.poly.length / 2 }, (_, k) => [t.poly[k * 2], t.poly[k * 2 + 1]])) }));
}
async function fetchExtra(only = []) {
  const all = await outlines();
  const asked = only.length ? all.filter((t) => only.includes(t.slug)) : all;
  const found = new Map();
  for (const { slug, box } of asked) {
    const lonlat = ([x, y]) => [x / KX / 1000 + 0.035, 51.64 - y / 1000];
    const [[w, n], [e, s]] = [lonlat([box[0] - 0.5, box[1] - 0.5]), lonlat([box[2] + 0.5, box[3] + 0.5])];
    const of = (parts, east = e) => `[out:json][timeout:170];(${parts.map((p) => `way${p}(${[s, w, n, east].map((v) => v.toFixed(5))});`).join("")});out geom tags;`;
    const tagged = (list) => list.map(([tag, kinds]) => `["${tag}"~"^(${Object.keys(kinds).join("|")})$"]`);
    const queries = [of(tagged(AREA_TAGS)), of(['["building"]'])];
    if (w < APP_WEST) queries.push(of([...tagged(OPEN_TAGS), '["highway"]', '["waterway"]'], APP_WEST));
    for (const q of queries) for (const o of await ask(q)) found.set(o.id, o);
    console.log(`${slug}: ${found.size} things from OpenStreetMap so far`);
  }
  if (!only.length) {
    await fetchTrees();
    await fetchLines();
    await fetchSports();
    await fetchCrowns(await landsOf());
  }
  const fresh = await reduce([...found.values()], asked.map((t) => t.box));
  if (!only.length) return save(fresh);
  // what lies on or beside another town stays exactly as it was
  const others = all.filter((t) => !only.includes(t.slug)).map((t) => t.box);
  const theirs = (flat) => { const b = boxOf(pairs(flat).map(xy)); return others.some((o) => meet(b, o)); };
  const old = JSON.parse(zlib.gunzipSync(fs.readFileSync(EXTRA)));
  const flatOf = (v) => v[v.length - 1];
  save(Object.fromEntries(["buildings", "areas", "ways"].map((k) => [k, [...(old[k] || []).filter((v) => theirs(flatOf(v))), ...fresh[k].filter((v) => !theirs(flatOf(v)))]])));
}
/* the single trees of the Essex side, where the borough's records end: one gentle question */
async function fetchTrees() {
  const answer = await fetch(SERVERS[2], { method: "POST", body: new URLSearchParams({ data: '[out:json][timeout:60];node["natural"="tree"](51.612,0.0,51.75,0.17);out;' }), headers: { "User-Agent": "places-map-build/1.0" } });
  if (!answer.ok) throw new Error(`OpenStreetMap did not answer for its trees: ${answer.status}`);
  const rows = (await answer.json()).elements.map(({ lon, lat, tags = {} }) => [Math.round(lon * 1e5), Math.round(lat * 1e5), tags.species || tags.taxon || tags.genus || ""]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  fs.writeFileSync(OSM_TREES, `${JSON.stringify(rows)}\n`);
}
/* its rows of trees and its needle-leaved woods: one gentle question too */
async function fetchLines() {
  const b = "51.5505,-0.0616,51.7234,0.1392";
  const q = `[out:json][timeout:120];(way["natural"="tree_row"](${b});way["natural"="wood"]["leaf_type"="needleleaved"](${b});way["landuse"="forest"]["leaf_type"="needleleaved"](${b}););out geom tags;`;
  const answer = await fetch(SERVERS[2], { method: "POST", body: new URLSearchParams({ data: q }), headers: { "User-Agent": "places-map-build/1.0" } });
  if (!answer.ok) throw new Error(`OpenStreetMap did not answer for its rows of trees: ${answer.status}`);
  saveLines((await answer.json()).elements);
}
function saveLines(elements) {
  const of = (test) => elements.filter((e) => e.type === "way" && e.geometry && test(e.tags || {})).map((e) => cut(e.geometry.map((q) => [q.lon, q.lat])));
  fs.writeFileSync(OSM_LINES, `${JSON.stringify({ rows: of((t) => t.natural === "tree_row"), conifers: of((t) => t.leaf_type === "needleleaved" && (t.natural === "wood" || t.landuse === "forest")) })}\n`);
}
/* the sports of its pitches, and the grounds that are said to be for one: one gentle question */
async function fetchSports() {
  const b = "51.5505,-0.0616,51.7234,0.1392";
  const q = `[out:json][timeout:90];(way["leisure"~"^(pitch|track)$"](${b});way["sport"](${b}););out tags geom;`;
  const answer = await fetch(SERVERS[2], { method: "POST", body: new URLSearchParams({ data: q }), headers: { "User-Agent": "places-map-build/1.0" } });
  if (!answer.ok) throw new Error(`OpenStreetMap did not answer for its sports: ${answer.status}`);
  saveSports((await answer.json()).elements);
}
function saveSports(elements) {
  const rows = [];
  for (const e of elements) {
    const t = e.tags || {};
    const sport = SAID[String(t.sport).split(";")[0]];
    const ground = t.leisure !== "pitch" && t.leisure !== "track";
    if (!sport || e.type !== "way" || !e.geometry || e.geometry.length < 4 || (ground && !/^(recreation_ground|sports_centre)$/.test(t.landuse || t.leisure))) continue;
    /* a track is only one where it goes all the way round */
    const [a, z] = [e.geometry[0], e.geometry.at(-1)];
    if (a.lat !== z.lat || a.lon !== z.lon) continue;
    rows.push([sport, HARD.test(t.surface) ? 1 : 0, ground ? 1 : 0, cut(e.geometry.map((q) => [q.lon, q.lat]))]);
  }
  fs.writeFileSync(OSM_SPORTS, `${JSON.stringify(rows)}\n`);
}
const save = (extra) => fs.writeFileSync(EXTRA, zlib.gzipSync(JSON.stringify(extra), { level: 9 }));

// ---- all the towns from far off: one small piece for the whole forest, cut from the files above ----
// It holds the first forest trees of each file and a few of its open land, just where they are there, and how tall each is from far off
// (places-map/src/woods.js): they stand live on the painting of the land, which has all the houses and small trees (npm run
// ground:places-map). Its streets and land are simplified, and the ground people have built on is a grid.
// It goes into the bundle (scripts/build-places-map.js): the first painting of the ground needs it, and it can never fail to come.
const SKETCH = { tall: 160, line: 0.12, small: 0.24, land: 0.2, least: 0.8, cell: 0.33, step: 0.05 };
const SKETCHED = ["farmland", "grass", "park", "golf", "wood", "pitch", "churchyard", "heath", "school", "allotments", "meadow", "wetland", "scrub", "green"];
const areaOf = (p) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
function sketch(file, stands) {
  const [x0, y0, unit] = [4, 8, 12].map((i) => file.readFloatLE(i));
  const [homes, trees, shapes, shapePoints, ways, wayPoints, areas, areaPoints] = Array.from({ length: 8 }, (_, i) => file.readUInt32LE(16 + i * 4));
  let at = 48;
  const two = () => { at += 2; return file.readUInt16LE(at - 2); };
  const spot = () => [two(), two()];
  const spots = (n) => Array.from({ length: n }, spot);
  const place = ([a, b]) => [a * unit, b * unit];
  const lines = (n) => Array.from({ length: n }, two).map((many) => spots(many).map(place));
  const [homeAt, treeAt] = [spots(homes), spots(trees)];
  const [shape, way, area] = [shapes, ways, areas].map(lines);
  const bytes = (n) => { at += n; return file.subarray(at - n, at); };
  const homeIs = Array.from({ length: homes }, () => bytes(7));
  const treeIs = Array.from({ length: trees }, () => bytes(2));
  bytes(shapes);
  const [wayIs, areaIs] = [ways, areas].map((n) => bytes(n));
  const out = [];
  const u8 = (...v) => out.push(Buffer.from(v));
  const u16 = (...v) => out.push(Buffer.from(Uint16Array.from(v).buffer));

  out.push(file.subarray(4, 16));
  u16(stands.length);
  u16(...stands.flatMap(({ i }) => treeAt[i]));
  for (let k = 0; k < 2; k++) u8(...stands.map(({ i }) => treeIs[i][k]));
  u8(...stands.map(({ tall }) => Math.min(255, Math.round(tall * SKETCH.tall))));

  // lines a step at a time: a kind, how many points, where the first is, and how far on each of the others is
  const { step } = SKETCH;
  const flat = (list) => {
    u16(list.length);
    for (const { kind, p } of list) {
      const q = p.map(([a, b]) => [Math.round(a / step), Math.round(b / step)]);
      const run = [q[0]];
      for (const [a, b] of q.slice(1)) {
        const [c, d] = run.at(-1);
        const n = Math.ceil(Math.max(Math.abs(a - c), Math.abs(b - d)) / 127) || 1;
        for (let k = 1; k <= n; k++) run.push([Math.round(c + ((a - c) * k) / n), Math.round(d + ((b - d) * k) / n)]);
      }
      if (run.length > 255) throw new Error("A line of more than 255 points from far off");
      u8(kind, run.length);
      u16(...run[0].map((v) => v & 65535));
      u8(...run.slice(1).flatMap(([a, b], k) => [(a - run[k][0]) & 255, (b - run[k][1]) & 255]));
    }
  };
  flat(runOn(way.map((p, i) => ({ kind: wayIs[i], p })).filter((w) => w.kind < 5))
    .map((w) => ({ kind: w.kind, p: simpler(w.p, w.kind < 4 ? SKETCH.line : SKETCH.small) }))
    .filter((w) => w.kind < 4 || Math.hypot(w.p[0][0] - w.p.at(-1)[0], w.p[0][1] - w.p.at(-1)[1]) > SKETCH.least));
  const land = SKETCHED.map((k) => AREAS[k]);
  /* from far off a pitch is a pitch, whatever is played on it */
  const plain = (kind) => (kind >= SPORT ? AREAS.pitch : kind);
  flat(area.map((p, i) => ({ kind: plain(areaIs[i]), p })).filter((a) => land.includes(a.kind) && areaOf(a.p) > (a.kind === AREAS.farmland || a.kind === AREAS.grass ? 0.8 : a.kind === AREAS.green ? 0.1 : 0.3))
    .map((a) => ({ kind: a.kind, p: simplerRing(a.p, SKETCH.land) })).filter((a) => a.p.length > 2));

  // where there are houses, their gardens or larger buildings: a grid, eight places to a byte
  const { cell } = SKETCH;
  const all = [...homeAt.map(place), ...shape.flat()];
  const [across, down] = [0, 1].map((k) => Math.ceil(Math.max(0, ...all.map((q) => q[k])) / cell) + 2);
  const much = new Float32Array(across * down);
  homeAt.forEach((q, i) => {
    const [a, b] = place(q);
    const [from, off] = [(homeIs[i][4] / 128) * Math.PI, homeIs[i][5] / 400];
    const wide = Math.min(0.5, Math.max(homeIs[i][0] * 0.5 * METRE, 0.1)) / 2 + 0.02;
    for (let u = -Math.min(off, 0.16); u < 0.24; u += 0.05)
      for (let v = -wide; v <= wide; v += 0.05) much[Math.floor((b + Math.sin(from) * u + Math.cos(from) * v) / cell) * across + Math.floor((a + Math.cos(from) * u - Math.sin(from) * v) / cell)] += 0.0025;
  });
  for (const p of shape) { const b = boxOf(p); for (let v = b[1]; v < b[3]; v += 0.05) for (let u = b[0]; u < b[2]; u += 0.05) if (inPoly(u, v, p)) much[Math.floor(v / cell) * across + Math.floor(u / cell)] += 0.0025; }
  const grid = Buffer.alloc(Math.ceil((across * down) / 8));
  much.forEach((v, i) => { if (v > cell * cell * 0.32) grid[i >> 3] |= 1 << (i & 7); });
  u16(across, down);
  out.push(grid);
  return Buffer.concat(out);
}
// ways of a kind that go on from one another are one line
function runOn(list) {
  const key = (k, [a, b]) => `${k},${a.toFixed(3)},${b.toFixed(3)}`;
  const ends = new Map();
  const out = new Set(list.map((w) => ({ ...w, p: w.p.slice() })));
  const put = (w) => { for (const q of [w.p[0], w.p.at(-1)]) { const k = key(w.kind, q); ends.set(k, [...(ends.get(k) || []), w]); } };
  out.forEach(put);
  for (const [k, two] of ends) {
    const live = [...new Set(two)].filter((w) => out.has(w) && [w.p[0], w.p.at(-1)].some((q) => key(w.kind, q) === k));
    if (live.length !== 2) continue;
    const [a, b] = live;
    if (key(a.kind, a.p.at(-1)) !== k) a.p.reverse();
    if (key(b.kind, b.p[0]) !== k) b.p.reverse();
    a.p.push(...b.p.slice(1));
    out.delete(b);
    const far = key(a.kind, a.p.at(-1));
    ends.set(far, [...(ends.get(far) || []).filter((w) => w !== b), a]);
  }
  return [...out];
}
/* the whole forest: each town's piece after how long it is, in the order of data/towns.json */
async function forest(slugs) {
  const file = (slug) => fs.readFileSync(path.join(OUT, `${slug}.bin`));
  const stands = (await engine("woods.js")).woods(file);
  return Buffer.concat(slugs.flatMap((slug) => {
    const piece = sketch(file(slug), stands(slug));
    const long = Buffer.alloc(4);
    long.writeUInt32LE(piece.length);
    return [long, piece];
  }));
}

module.exports = { SPORT, SPORTS, saveSports, saveLines, town, pack, protect, kindOf, reduce, save, sources, ask, area, boxOf, inPoly, simpler, simplerRing, xy, sketch, forest, WAYS, AREAS, KIND, TREES };

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const only = args.filter((a) => !a.startsWith("--"));
    if (args.includes("--fetch")) await fetchExtra(only);
    if (args.includes("--shops")) takeShops();
    fs.mkdirSync(OUT, { recursive: true });
    for (const { slug } of (await sources()).map.towns) {
      if (only.length && !only.includes(slug)) continue;
      const d = await town(slug);
      const file = pack(d);
      fs.writeFileSync(path.join(OUT, `${slug}.bin`), file);
      console.log(`${slug}: ${Math.round(file.length / 1024)} KB (${Math.round(zlib.gzipSync(file).length / 1024)} KB gzipped), ${d.homes.length} houses (${d.homes.filter((h) => h.made).length} of them made up), ${d.shapes.length} larger buildings, ${d.ways.length} ways, ${d.areas.length} areas, ${d.trees.length} trees from far off and ${d.close.length} more from close to, ${d.real} of them real, left out ${JSON.stringify(d.lost)}, off the water ${d.soak.moved} moved and ${d.soak.left} left out`);
    }
  })().catch((error) => { console.error(error); process.exitCode = 1; });
}
