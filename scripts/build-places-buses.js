#!/usr/bin/env node
"use strict";
// Chooses the bus routes of the 3D Places map and writes their lines and stops to places-map/data/bus-routes.json, from
// TfL's public API (spec-data-rendering.md, "3D Places map", "Live buses"). Then run `npm run build:places-map`.
//
//   node scripts/build-places-buses.js
//   node scripts/build-places-buses.js --names   only the stop names again, leaving the routes and lines as they are
//   node scripts/build-places-buses.js --cut leyton leytonstone
//                                                after those towns' outlines have changed: the lines in the file that run on
//                                                them are cut into towns again, with nothing asked of TfL
//   node scripts/build-places-buses.js --station the day routes that call at Leytonstone station, near it, and the stops to ask
//                                                TfL about: places-map/data/station-buses.json, which only the homepage's
//                                                bundle has, in place of the other file (spec-marketing.md §5)
//
// The candidates are the day routes with a stop near a town's centre, but for night and school routes. Each town that any of
// them serves gets the one with the most kilometres on its land, and the rest of the COUNT places go to those with the most
// on the forest's land that reach at least two towns. TfL's route lines already follow the streets. Only what lies on a
// town's land is kept, since the map has nothing else to draw a bus on.

const fs = require("node:fs");
const path = require("node:path");
const { layout } = require("./build-places-map.js");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "places-map/data/bus-routes.json");
const STATION_OUTPUT = path.join(ROOT, "places-map/data/station-buses.json");
const API = "https://api.tfl.gov.uk";
// TfL answers one request for the arrivals of all of them: more routes make that answer larger for a phone.
const COUNT = 10;
const RADIUS = 2500;
// As coordinates are in the engine: a map unit is a thousandth of a degree of latitude, about 111 m.
const KX = Math.cos((51.65 * Math.PI) / 180);
const xy = (lon, lat) => [(lon - 0.035) * KX * 1000, (51.64 - lat) * 1000];
const STEP = 0.25;
// how far past a town's border a line is still on it, so that neighbours' pieces meet
const EDGE = 0.3;
const SIMPLE = 0.07;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function get(url) {
  for (let tries = 0; ; tries++) {
    // without a key TfL allows 50 requests a minute
    await wait(1300);
    const response = await fetch(API + url);
    if (response.ok) return response.json();
    if (tries > 3 || response.status === 404) throw new Error(`${response.status} from ${url}`);
    await wait(20000);
  }
}

const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const onSegment = (p, a, b) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return { u, far: apart(p, [a[0] + dx * u, a[1] + dy * u]) };
};
function simpler(p, by) {
  if (p.length < 3) return p;
  let [far, at] = [0, 0];
  for (let i = 1; i < p.length - 1; i++) {
    const d = onSegment(p[i], p[0], p[p.length - 1]).far;
    if (d > far) [far, at] = [d, i];
  }
  return far <= by ? [p[0], p[p.length - 1]] : [...simpler(p.slice(0, at + 1), by).slice(0, -1), ...simpler(p.slice(at), by)];
}
function inPoly([x, y], p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = p[i], [c, d] = p[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
  }
  return inside;
}
const townAt = (towns, p) =>
  towns.find((t) => inPoly(p, t.poly)) || towns.find((t) => t.poly.some((a, i) => onSegment(p, a, t.poly[(i + 1) % t.poly.length]).far < EDGE));

// how far along a line each of its points is
const lengths = (line) => line.reduce((far, p, i) => [...far, i ? far[i - 1] + apart(line[i - 1], p) : 0], []);

// The line as points at most STEP apart, each with how far along it is and which town it is on
function walk(line, towns, far = lengths(line)) {
  const out = [];
  line.forEach((b, i) => {
    const a = line[i - 1] || b;
    const from = i ? far[i - 1] : far[i];
    const parts = Math.max(1, Math.ceil(apart(a, b) / STEP));
    for (let k = i ? 1 : parts; k <= parts; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts];
      out.push({ p, d: from + ((far[i] - from) * k) / parts, town: townAt(towns, p)?.slug || null });
    }
  });
  return out;
}
// The stretches on town land, each on one town: { t, a, p }, `a` being how far along the route it starts. Whole numbers of
// a tenth of a map unit, about 11 m
function pieces(points) {
  const out = [];
  let run = null;
  const close = () => {
    if (run && run.p.length > 1) out.push({ t: run.t, a: Math.round(run.a * 10), p: simpler(run.p, SIMPLE).flatMap((q) => q.map((v) => Math.round(v * 10))) });
    run = null;
  };
  for (const { p, d, town } of points) {
    if (run && run.t !== town) {
      // the point where it crosses is shared, so that two towns' stretches meet
      if (town) run.p.push(p);
      close();
    }
    if (!town) continue;
    run ||= { t: town, a: d, p: [] };
    run.p.push(p);
  }
  close();
  return out;
}

// A way's stretches that run on `slugs`, cut into towns again. Stretches that meet are one line again first, and every point
// keeps how far along the route the map reckons it to be (places-map/src/buses.js), so the stops stay where they were.
function recut(stretches, towns, slugs) {
  const lines = [];
  for (const piece of stretches) {
    const points = [], far = [];
    for (let k = 0; k < piece.p.length; k += 2) {
      const p = [piece.p[k] / 10, piece.p[k + 1] / 10];
      far.push(k ? far[far.length - 1] + apart(points[points.length - 1], p) : piece.a / 10);
      points.push(p);
    }
    const line = lines[lines.length - 1];
    if (line && !apart(line.points[line.points.length - 1], points[0])) {
      line.points.push(...points.slice(1));
      line.far.splice(-1, 1, ...far);
      line.stretches.push(piece);
    } else lines.push({ points, far, stretches: [piece] });
  }
  return lines.flatMap(({ points, far, stretches: was }) => (was.some(({ t }) => slugs.includes(t)) ? pieces(walk(points, towns, far)) : was));
}

// Where each stop is along the line, going forwards only: routes can pass the same place twice
function stopsAlong(points, stops) {
  let from = 0;
  return stops.map(({ id, at }) => {
    let best = from, far = Infinity;
    for (let i = from; i < points.length; i++) {
      const d = apart(points[i].p, at);
      if (d < far) [far, best] = [d, i];
      else if (far < 0.6 && points[i].d - points[best].d > 6) break;
    }
    from = best;
    return [id, Math.round(points[best].d * 10)];
  });
}

// What the panel calls each stop (js/transit.js): TfL's own name for it.
const stopsOf = (sequence) => sequence.stopPointSequences.flatMap((s) => s.stopPoint);
function nameStops(names, routes, stops) {
  const wanted = new Set(Object.values(routes).flatMap((ways) => ways.flatMap((way) => way.stops.map(([id]) => id))));
  for (const { id, name } of stops) if (wanted.has(id) && name) names[id] = name.replace(/\s+/g, " ").trim();
}

async function direction(id, way, towns) {
  const sequence = await get(`/Line/${id}/Route/Sequence/${way}`);
  const order = sequence.orderedLineRoutes?.[0]?.naptanIds;
  const line = sequence.lineStrings?.[0];
  if (!order || !line) return null;
  const known = new Map(stopsOf(sequence).map((s) => [s.id, xy(s.lon, s.lat)]));
  const stops = order.filter((stop) => known.has(stop)).map((stop) => ({ id: stop, at: known.get(stop) }));
  // TfL can give more than one line for a direction, each a variant of the way: the one that passes the stops best is it
  const parts = JSON.parse(line).map((part) => part.map(([lon, lat]) => xy(lon, lat)));
  const miss = (part) => stops.reduce((sum, { at }) => sum + Math.min(...part.slice(1).map((b, i) => onSegment(at, part[i], b).far)), 0);
  const best = parts.map((part) => [miss(part), part]).sort((a, b) => a[0] - b[0])[0][1];
  const points = walk(simpler(best, SIMPLE), towns);
  return {
    points,
    named: stopsOf(sequence),
    stops: stopsAlong(points, stops),
    pieces: pieces(points),
  };
}

function choose(candidates, count) {
  const chosen = new Set();
  const townsOf = (c) => Object.keys(c.km);
  const total = (c) => Object.values(c.km).reduce((a, b) => a + b, 0);
  const slugs = [...new Set(candidates.flatMap(townsOf))];
  for (const slug of slugs) {
    if ([...chosen].some((c) => c.km[slug] > 1)) continue;
    const best = candidates.filter((c) => c.km[slug] > 1).sort((a, b) => b.km[slug] - a.km[slug] || a.id.localeCompare(b.id))[0];
    if (best && chosen.size < count) chosen.add(best);
  }
  for (const c of [...candidates].sort((a, b) => total(b) - total(a))) if (chosen.size < count && townsOf(c).length > 1) chosen.add(c);
  return [...chosen].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

// The homepage's station. `NEAR` metres round it are searched for the stops that are named after it, and the lines are kept `REACH` map units
// round it, about 2 km. A bus leaves the station's lists as it sets off, so of each way one stop further on is asked about too, which lists it until it is
// there: `ON` says between how far and how far from the station, a little over what the homepage's camera sees of the land.
const STATION = { lat: 51.568324, lon: 0.008194, named: /^Leytonstone St(atio)?n\b/ };
const NEAR = 350, REACH = 18, ON = [6, 10];
const dayRoute = (id) => !/^n\d/.test(id) && !/^6\d\d$/.test(id);

async function stationOnly() {
  const middle = xy(STATION.lon, STATION.lat);
  const towns = await outlines();
  const { stopPoints } = await get(`/StopPoint?lat=${STATION.lat}&lon=${STATION.lon}&radius=${NEAR}&stopTypes=NaptanPublicBusCoachTram&modes=bus`);
  const own = stopPoints.filter((s) => STATION.named.test(s.commonName)).map((s) => ({ id: s.naptanId, lines: s.lines.map((l) => l.id).filter(dayRoute) })).filter((s) => s.lines.length);
  const order = [...new Set(own.flatMap((s) => s.lines))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const stops = own.map((s) => s.id).sort();
  const routes = {}, leaving = [];
  for (const id of order) {
    routes[id] = [];
    for (const way of ["inbound", "outbound"]) {
      const made = await direction(id, way, towns);
      if (!made) throw new Error(`No ${way} line for ${id}`);
      const near = made.points.map((q) => (apart(q.p, middle) < REACH ? q : { ...q, town: null }));
      const close = (d) => near.some((q) => q.town && Math.abs(q.d - d / 10) < 0.5);
      const last = made.stops.length - 1;
      const kept = pieces(near);
      // the simpler line is a little shorter than the street, and a bus that ends its way here is to stay on it until it has faded
      const { a, p } = kept[kept.length - 1];
      let end = a;
      for (let k = 2; k < p.length; k += 2) end += apart([p[k], p[k + 1]], [p[k - 2], p[k - 1]]);
      if (made.stops[last][1] - end < 10) made.stops[last][1] = Math.min(made.stops[last][1], Math.floor(end));
      // its first and last stop stay, wherever they are: the map goes by them (places-map/src/buses.js)
      routes[id].push({ stops: made.stops.filter(([, d], i) => !i || i === last || close(d)), pieces: kept });
      let at = made.stops.findLastIndex(([stop]) => stops.includes(stop));
      if (at < 0) {
        // this way passes the station with a stop of another name, which is asked about for the buses that come to it
        const off = made.stops.map(([, d]) => apart(made.points.reduce((a, b) => (Math.abs(b.d - d / 10) < Math.abs(a.d - d / 10) ? b : a)).p, middle));
        at = off.indexOf(Math.min(...off));
        leaving.push([made.stops[at][0]]);
      }
      const spot = (d) => made.points.reduce((a, b) => (Math.abs(b.d - d / 10) < Math.abs(a.d - d / 10) ? b : a)).p;
      const on = made.stops.slice(at + 1).map(([stop, d]) => [stop, apart(spot(d), middle)]).filter(([, far]) => far > ON[0]);
      const within = on.slice(0, Math.max(1, on.findIndex(([, far]) => far > ON[1])));
      if (at < last) leaving.push(within.map(([stop]) => stop));
    }
  }
  // the fewest stops that every way out passes one of
  const beyond = [];
  for (let left = leaving.filter((l) => l.length); left.length; left = left.filter((l) => !l.includes(beyond[beyond.length - 1]))) {
    const count = (stop) => left.filter((l) => l.includes(stop)).length;
    beyond.push([...new Set(left.flat())].sort((a, b) => count(b) - count(a) || a.localeCompare(b))[0]);
  }
  write({ order, routes, names: {}, stops, beyond }, STATION_OUTPUT);
  console.log(`${order.join(", ")}; asks about ${stops.join(", ")} and ${beyond.join(", ")}`);
}

// every town's outline as the map draws it
async function outlines() {
  const { towns } = await layout();
  return towns.map((t) => ({ slug: t.slug, poly: Array.from({ length: t.poly.length / 2 }, (_, i) => [t.poly[2 * i], t.poly[2 * i + 1]]) }));
}

async function main() {
  const towns = await outlines();
  const centres = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns;
  const ids = new Set();
  for (const { centre } of centres) {
    const { stopPoints } = await get(`/StopPoint?lat=${centre.lat}&lon=${centre.lon}&radius=${RADIUS}&stopTypes=NaptanPublicBusCoachTram&modes=bus`);
    for (const stop of stopPoints) for (const { id } of stop.lines) ids.add(id);
  }
  // not night routes, and not the school routes, which TfL numbers from 600
  const day = [...ids].filter(dayRoute).sort();
  console.log(`${day.length} candidates`);
  const candidates = [];
  for (const id of day) {
    const directions = [];
    for (const way of ["inbound", "outbound"]) {
      const made = await direction(id, way, towns).catch((error) => console.warn(error.message));
      if (made) directions.push(made);
    }
    if (!directions.length) continue;
    // a route's kilometres on each town, one way
    const km = {};
    const { points } = directions[0];
    points.forEach((q, i) => { if (i && q.town) km[q.town] = (km[q.town] || 0) + (q.d - points[i - 1].d) * 0.111; });
    for (const slug of Object.keys(km)) if (km[slug] < 0.5) delete km[slug];
    candidates.push({ id, km, directions });
  }
  const chosen = choose(candidates, COUNT);
  for (const c of chosen) console.log(c.id, Object.entries(c.km).map(([t, k]) => `${t} ${k.toFixed(1)}`).join(", "));
  const routes = Object.fromEntries(chosen.map((c) => [c.id, c.directions.map(({ stops, pieces: p }) => ({ stops, pieces: p }))]));
  const ordered = chosen.map((c) => c.id);
  const names = {};
  nameStops(names, routes, chosen.flatMap((c) => c.directions.flatMap((d) => d.named)));
  write({ order: ordered, routes, names });
}

function write(data, output = OUTPUT) {
  const text = JSON.stringify(data);
  fs.writeFileSync(output, text);
  console.log(`${path.relative(ROOT, output)}: ${(text.length / 1024).toFixed(1)} KB`);
}

async function namesOnly() {
  const data = JSON.parse(fs.readFileSync(OUTPUT, "utf8"));
  const names = {};
  for (const id of data.order) {
    for (const way of ["inbound", "outbound"]) nameStops(names, data.routes, stopsOf(await get(`/Line/${id}/Route/Sequence/${way}`)));
  }
  write({ order: data.order, routes: data.routes, names });
}

async function cutOnly() {
  const slugs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const towns = await outlines();
  if (!slugs.length || slugs.some((slug) => !towns.some((t) => t.slug === slug))) throw new Error("Which towns' outlines have changed?");
  const data = JSON.parse(fs.readFileSync(OUTPUT, "utf8"));
  for (const way of Object.values(data.routes).flat()) way.pieces = recut(way.pieces, towns, slugs);
  write(data);
}

(process.argv.includes("--station") ? stationOnly : process.argv.includes("--cut") ? cutOnly : process.argv.includes("--names") ? namesOnly : main)().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
