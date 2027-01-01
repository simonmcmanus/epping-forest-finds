"use strict";
// The live buses of the 3D Places map and the railway (places-map/src/buses.js, busfleet.js, bridges.js), placed the way
// the map places them, on the map's own lines, roads and bridges, at the sizes the map draws them.
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

/* how far to each side of its middle a line's rails and platforms reach, at its full width (platforms.js NEAR) */
const DRAWN = 1.28;
/* a road's deck, or a level crossing, is this near a bus that is on it at most */
const ON_ROAD = 2.6;

const nothing = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => nothing, set: () => true });

let made;
async function map() {
  if (made) return made;
  const [kit, stature, { buildWorld }, T, { along }] = [
    await engine("export * from './busfleet.js'; export * from './buses.js'; export * from './bridges.js';"),
    await engine("stature.js"),
    await engine("world.js"),
    await import("three"),
    await engine("bridges.js"),
  ];
  const W = buildWorld();
  kit.cuttings(W);
  globalThis.document = { createElement: () => ({ getContext: () => nothing }), dispatchEvent: () => {} };
  const groups = W.towns.map(() => new T.Group());
  const fleet = () => kit.busfleet({ scene: new T.Scene(), W, groups, aniso: 1, night: { value: 0 }, heightOf: () => 0 });
  /* a road's own line */
  return (made = { kit, stature, W, T, fleet, road: along });
}

/* the sizes on a phone with the whole forest, on the way in, with a town and from close to, and on a wide screen */
async function views() {
  const { stature } = await map();
  const [far, town] = [3, 9];
  return [
    ["phone", far], ["phone", 5], ["phone", town], ["phone", 30], ["phone", 200], ["wide", far], ["wide", town],
  ].map(([like, ppu]) => {
    const rails = stature.PAINTED.find((p) => p.name === like).rails;
    return {
      name: `${like} ${ppu}`, ppu, slim: stature.line(ppu, far, town, rails),
      big: stature.train(ppu, far, town), mapped: stature.mapped(ppu, far, town),
    };
  });
}

/* every bus placed: one for each step along each way of each route, due at the stop it is coming to */
async function placed(view, { step = 0.2, seconds = null } = {}) {
  const { kit, fleet } = await map();
  const out = [];
  const list = [];
  for (const route of kit.ROUTES) {
    const stops = route.stops;
    if (seconds !== null) stops.forEach((s, i) => list.push({ id: `${route.way}.${i}`, line: route.line, stop: s.stop, seconds, way: route.way }));
    else
      for (let d = stops[0].d, n = 0; d < stops[stops.length - 1].d; d += step, n++) {
        const next = stops.find((s) => s.d >= d);
        list.push({ id: `${route.way}.${n}`, line: route.line, stop: next.stop, seconds: (next.d - d) / kit.SPEED, way: route.way });
      }
  }
  const [{ big, slim, ppu, mapped }] = [view];
  /* as many at a time as the map draws */
  for (let from = 0; from < list.length; from += 400) {
    const buses = fleet();
    buses.steer(list.slice(from, from + 400));
    const bridge = (x, y) => kit.overBridge(kit.CROSSINGS, x, y, slim, big, mapped);
    const deck = (x, y) => kit.onDeck(x, y, slim, mapped);
    /* once to come onto the map, and then whole */
    const place = () => buses.place(1, () => 1, big, slim, ppu, [], () => true, bridge, null, deck);
    place();
    buses.drive(0, true);
    place();
    for (const b of buses.running) out.push({ ...b, line: b.key.split(":")[0] });
  }
  return out;
}

/* does the box of a bus reach within `half` of this stretch of line? Looked for point by point along the stretch */
function reaches(b, [ax, ay], [cx, cy], half) {
  const long = Math.hypot(cx - ax, cy - ay);
  const reach = Math.hypot(b.long, b.wide) + half;
  const u = Math.max(0, Math.min(1, ((b.x - ax) * (cx - ax) + (b.z - ay) * (cy - ay)) / (long * long || 1)));
  if (Math.hypot(ax + (cx - ax) * u - b.x, ay + (cy - ay) * u - b.z) > reach) return false;
  for (let s = 0; s <= long + 0.02; s += 0.02) {
    const k = Math.min(1, s / (long || 1));
    const [px, py] = [ax + (cx - ax) * k - b.x, ay + (cy - ay) * k - b.z];
    const along = Math.abs(px * b.dx + py * b.dz);
    const across = Math.abs(py * b.dx - px * b.dz);
    if (Math.hypot(Math.max(0, along - b.long), Math.max(0, across - b.wide)) < half) return true;
  }
  return false;
}

async function onRails(b, view) {
  const { kit, W, road } = await map();
  /* on a road that is drawn crossing there: by the crossing, and on the road's own line */
  if (kit.CROSSINGS.some((c) => !c.none && (c.how === "over" || c.how === "level") && Math.hypot(c.x - b.x, c.y - b.z) < ON_ROAD && road(c).near(b.x, b.z).d < 0.6)) return false;
  return W.routes.some((r) => r.up.some((p, i) => i && reaches(b, r.up[i - 1], p, DRAWN * view.slim - 0.005)));
}

test("no part of a bus is over the rails or between the platforms, on any route, either way, at any zoom", async () => {
  for (const view of await views()) {
    const buses = await placed(view);
    assert.ok(buses.length > 1000, `only ${buses.length} buses`);
    let seen = 0;
    const bad = [];
    for (const b of buses) {
      if ((b.there ?? 1) > 0.02 && b.long > 0) {
        seen++;
        if (await onRails(b, view)) bad.push(`${b.key} at ${b.x.toFixed(2)}, ${b.z.toFixed(2)}`);
      }
    }
    assert.deepEqual(bad.slice(0, 5), [], `${bad.length} buses on the rails, ${view.name}`);
    /* and they are not simply taken off the map: nearly all of the way they are there */
    assert.ok(seen > 0.9 * buses.length, `only ${seen} of ${buses.length} to be seen, ${view.name}`);
  }
});

test("a bus that waits, due at a stop, is there to be seen and clear of the railway", async () => {
  for (const view of await views()) {
    if (view.mapped > 0.5) continue;
    const buses = await placed(view, { seconds: 0 });
    assert.ok(buses.length > 500);
    const unseen = buses.filter((b) => (b.clear ?? 1) < 0.9).map((b) => `${b.key} at ${b.x.toFixed(2)}, ${b.z.toFixed(2)}: ${b.clear.toFixed(2)}`);
    assert.deepEqual(unseen.slice(0, 5), [], `${unseen.length} of ${buses.length} stand on a crossing, ${view.name}`);
    for (const b of buses) assert.equal(await onRails(b, view), false, `${b.key} on the rails, ${view.name}`);
  }
});

test("a bus goes over a road's bridge on top of it, to be seen all the way", async () => {
  const { kit } = await map();
  const view = (await views())[2];
  const buses = await placed(view, { step: 0.05 });
  const up = buses.filter((b) => b.y > 0.3 && (b.there ?? 1) > 0.99);
  assert.ok(up.length > 20, `${up.length} up on a bridge`);
  assert.ok(up.some((b) => kit.CROSSINGS.some((c) => !c.none && c.how === "over" && Math.hypot(c.x - b.x, c.y - b.z) < 0.3)), "none over the line");
});

test("driving on, a bus neither jumps nor comes and goes suddenly", async () => {
  const { kit, fleet } = await map();
  const view = (await views())[2];
  for (const route of kit.ROUTES) {
    const stops = route.stops;
    /* due at one stop after another, as TfL has it, a fifth of a second at a time */
    const buses = fleet();
    let d = stops[0].d;
    let last = null;
    let next = 1;
    for (let t = 0; d < stops[stops.length - 1].d - 0.1 && t < 45000; t++) {
      d += kit.SPEED * 0.2;
      while (next < stops.length - 1 && stops[next].d < d) next++;
      buses.steer([{ id: "a", line: route.line, stop: stops[next].stop, seconds: Math.max(0, (stops[next].d - d) / kit.SPEED), way: route.way }]);
      buses.drive(0.2);
      /* grown to its full size by now */
      buses.place(1, () => 1, view.big, view.slim, view.ppu, [], () => true,
        (x, y) => kit.overBridge(kit.CROSSINGS, x, y, view.slim, view.big, view.mapped), null, (x, y) => kit.onDeck(x, y, view.slim, view.mapped));
      const b = buses.running[0];
      /* not on the land: it is gone for that while */
      const now = b && { x: b.x, z: b.z, dx: b.dx, dz: b.dz, there: b.clear ?? 1, land: b.there ?? 1 };
      /* a way goes off the land and comes back to it elsewhere, faded out */
      if (now && last && last.land > 0.5 && now.land > 0.5) assert.ok(Math.hypot(now.x - last.x, now.z - last.z) < 0.8, `${route.line} jumps at ${d.toFixed(1)}`);
      /* where its way doubles back on itself it is turned about at once, onto the other side of the road */
      if (now && last && now.dx * last.dx + now.dz * last.dz > 0.9 && Math.hypot(now.x - last.x, now.z - last.z) < 0.1) assert.ok(Math.abs(now.there - last.there) < 0.9, `${route.line} comes or goes at once at ${d.toFixed(1)}: ${last.there} to ${now.there}`);
      last = now;
    }
  }
});

test("a bus does not wait on the level crossing, though its way was first looked at with the arms up", async () => {
  const { kit, fleet } = await map();
  const view = (await views())[2];
  const c = kit.CROSSINGS.find((x) => x.how === "level" && !x.none);
  let waited = 0;
  for (const route of kit.ROUTES) {
    let at = null;
    for (let d = route.stops[0].d; d < route.stops.at(-1).d; d += 0.05) {
      const p = kit.where(route, d);
      const off = p ? Math.hypot(p[0] - c.x, p[1] - c.y) : 9;
      if (off < 0.5 && (!at || off < at.off)) at = { d, off };
    }
    if (!at) continue;
    const next = route.stops.find((s) => s.d >= at.d);
    const buses = fleet();
    const place = () => buses.place(1, () => 1, view.big, view.slim, view.ppu, [], () => true,
      (x, y) => kit.overBridge(kit.CROSSINGS, x, y, view.slim, view.big, view.mapped), null, (x, y) => kit.onDeck(x, y, view.slim, view.mapped));
    kit.barriers(true, false, 10);
    buses.steer([{ id: "a", line: route.line, stop: next.stop, seconds: (next.d - at.d) / kit.SPEED, way: route.way }]);
    place();
    /* a minute of the same answer: it has got to where it is to stand */
    for (let t = 0; t < 300; t++) buses.drive(0.2);
    /* a train comes: the arms go down over the road */
    kit.barriers(true, true, 10);
    place();
    const [b] = buses.running;
    waited++;
    assert.ok(b.clear > 0.9, `${route.line} ${route.way} waits on the crossing: ${b.clear}`);
  }
  kit.barriers(false);
  assert.ok(waited, "no route goes over the level crossing");
});
