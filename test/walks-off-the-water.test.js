"use strict";
// No walk that the app or the homepage puts forward goes through a pond (js/routing.js, "Water"; scripts/compute-walk-routes.js; scripts/build-home-story.js).
// Measured here by itself, in steps of half a metre along each line, and not by the code that takes the lines round the water.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const json = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", file), "utf8"));

const LON = 111320 * Math.cos((51.65 * Math.PI) / 180);
const LAT = 111320;
const metres = ([lon, lat]) => [lon * LON, lat * LAT];
/* what may be in the water: the path and the shore are to within a stride */
const WET = 2;
/* These have bridges */
const RUNNING = /^(river|canal|lock|stream|ditch|drain|moat)$/;

const area = (name, polygon) => {
  const rings = polygon.map((ring) => ring.map(metres));
  const [xs, ys] = [0, 1].map((k) => rings[0].map((p) => p[k]));
  return { name, rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
};
const ponds = json("data/local-environment.geojson").features
  .filter(({ properties: p }) => p.natural === "water" && !RUNNING.test(p.water || ""))
  .flatMap(({ properties: p, geometry: g }) => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []).map((polygon) => area(p.name || p.id, polygon)));
/* The forest's own units are thousandths of a degree of latitude from 0.035, 51.64 (places-map/src/util.js) */
const lonLat = ([x, y]) => [x / 1000 / Math.cos((51.65 * Math.PI) / 180) + 0.035, 51.64 - y / 1000];
const drawn = json("places-map/data/water.json").map(({ n, r, o, h }) => ({ ...area(`${n || "a pond"} as it is drawn`, [o, ...h].map((ring) => ring.map(lonLat))), lake: r > (n ? 0.6 : 0.34) }));
/* The smallest are drawn larger than they are, and the others true to size: the app's own data lacks most of the largest lakes */
ponds.push(...drawn.filter(({ lake }) => lake));

const inside = (ring, [x, y]) => {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [[ax, ay], [bx, by]] = [ring[i], ring[j]];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
};
/** What a line has in the water, as "pond: metres". `gaps` are the indices that begin a new piece. */
function wet(line, waters, gaps = []) {
  const found = new Map();
  const points = line.map(metres);
  for (let i = 1; i < points.length; i += 1) {
    if (gaps.includes(i)) continue;
    const [a, b] = [points[i - 1], points[i]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(long * 2));
    for (const { name, rings, box } of waters) {
      if (Math.max(a[0], b[0]) < box[0] || Math.min(a[0], b[0]) > box[2] || Math.max(a[1], b[1]) < box[1] || Math.min(a[1], b[1]) > box[3]) continue;
      for (let k = 0; k < steps; k += 1) {
        const p = [0, 1].map((n) => a[n] + ((b[n] - a[n]) * (k + 0.5)) / steps);
        if (inside(rings[0], p) && !rings.slice(1).some((island) => inside(island, p))) found.set(name, (found.get(name) || 0) + long / steps);
      }
    }
  }
  return [...found].filter(([, m]) => m > WET).map(([name, m]) => `${name}: ${Math.round(m)} m`);
}
const dry = (lines, waters) => assert.deepEqual(lines.flatMap(([id, line, gaps]) => wet(line, waters, gaps).map((pond) => `${id} through ${pond}`)), []);

test("the measure finds a line that goes through a pond, and none beside it or on its island", () => {
  const square = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]].map(([x, y]) => [x / LON, y / LAT]);
  const pond = [area("a pond", [square(0, 100), square(40, 60)])];
  const line = (...points) => points.map(([x, y]) => [x / LON, y / LAT]);
  assert.deepEqual(wet(line([-50, 20], [150, 20]), pond), ["a pond: 100 m"]);
  assert.deepEqual(wet(line([-50, 50], [150, 50]), pond), ["a pond: 80 m"]);
  assert.deepEqual(wet(line([-50, -1], [150, -1]), pond), []);
  assert.deepEqual(wet(line([-50, 20], [150, 20]), pond, [1]), [], "a leg that is not drawn");
});

test("the paths that the map carries over standing water as bridges stay as they are mapped", () => {
  const { loadNetwork, roundPonds, largeLakes } = require("../scripts/compute-walk-routes.js");
  const { ponds: known, bridges } = loadNetwork();
  assert.ok(largeLakes().length > 20 && bridges.length >= 10);
  const over = ["data/local-paths.geojson", "data/local-roads.geojson"].flatMap((file) => json(file).features)
    .filter(({ properties, geometry }) => properties.bridge && wet(geometry.coordinates, ponds).length);
  assert.ok(over.length >= 8, `${over.length} bridges over ponds and lakes`);
  for (const { id, geometry: { coordinates: line } } of over) assert.equal(roundPonds(line, known, undefined, bridges), line, id);
  assert.ok(over.some(({ geometry: { coordinates: line } }) => roundPonds(line, known) !== line), "and some would be moved if nothing were known of the bridges");
});

test("no walk of the app goes through a pond", () => {
  const lines = [];
  for (const file of ["data/walks.json", "data/walks-trails.json"]) {
    const walks = json(file).walks.filter(({ route }) => route);
    assert.ok(walks.length > 10, file);
    lines.push(...walks.map(({ id, route, routeGaps }) => [id, route, routeGaps]));
  }
  dry(lines, ponds);
});

test("no walk of the homepage, nor the way to the wood or to the cows, goes through a pond as it is or as the forest draws it", () => {
  const walks = json("assets/home/story/walks.json");
  const lines = [...walks.filter(({ line }) => line).map(({ id, line }) => [id, line]),
    ["the walk round the veteran trees", json("assets/home/story/veteran-walk.json").line],
    ...json("assets/home/story/cow-routes.json").map(({ line }, i) => [`the way to the cows, ${i + 1}`, line]),
    ...json("assets/home/story/sights.json").legs.map(({ to, line }) => [`the walk to ${to}`, line])];
  assert.ok(lines.length >= 7);
  dry(lines, ponds);
  dry(lines, drawn);
});
