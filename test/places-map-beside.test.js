"use strict";
// Painted buildings beside the railway on the 3D Places map (places-map/src/beside.js): from every distance none of them is in the way of a train or on a
// platform, and Loughton station stands along its line. The browser journeys are in test/e2e/137-places-map-3d.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");
const webpSize = require("../scripts/lib/webp-size.js");

const DEGREE = Math.PI / 180;
// The turn that the map rests at.
const REST = -0.3;
// Pixels to a map unit with the whole forest and with one town in view, how much of its width the railway has from far off, on a phone and on a laptop.
const SCREENS = { phone: [3.2, 7.8, 0.3], laptop: [5.3, 21.5, 0.245] };
// The forest, half of the way to a town, a town at rest, and nearer: how many times nearer than a town, or how much of the way to it.
const DISTANCES = [["the forest", 0], ["the way to a town", 0.5], ["a town", 1], ["a town from nearer", 2.5], ["its streets", 15]];

let loaded = null;
async function map() {
  loaded ||= (async () => {
    const [beside, stature, { buildWorld }, spots] = await Promise.all(["beside.js", "stature.js", "world.js", "spots.js"].map(engine));
    const W = buildWorld();
    for (const mark of W.marks) {
      const { width, height } = webpSize(fs.readFileSync(path.join(__dirname, `../data/places-map/${mark.id}.webp`)));
      Object.assign(mark, { W: (mark.H * width) / height, rails: beside.sides(W, mark.p, mark.stand) });
    }
    return { W, beside, stature, spots };
  })();
  return loaded;
}

// Where a building stands from this far off and which way its foot lies, as the map has it, and what its line and trains are there.
async function stood(mark, [far, town, rails], step, yaw = REST, side = undefined) {
  const { beside, stature, spots } = await map();
  const near = step <= 1 ? far * (town / far) ** step : town * step;
  const home = side ?? (step >= 1 ? 1 : spots.turn(undefined, near / far, spots.TURNS));
  const at = [0, 1].map((i) => mark.stand[i] + (mark.p[i] - mark.stand[i]) * home);
  const own = mark.along && mark.rails.near.find((line) => line.n === mark.along);
  const turn = own ? beside.turned(own.heading, yaw) : 0;
  const foot = [Math.cos(yaw + turn), -Math.sin(yaw + turn)];
  const half = (mark.W * stature.landmark(near, far, town, mark.life) * (step >= 1 ? 1.12 : 1)) / 2;
  const [slim, big] = [stature.line(near, far, town, rails), stature.train(near, far, town)];
  const lines = mark.rails.over(at) ? mark.rails.far : mark.rails.near;
  return { at, foot, half, slim, big, turn, q: beside.clear(lines, at, foot, half, slim, big) };
}
// How near the middle of any line comes to a building's foot: 0 where it goes through it.
function gap({ W }, q, foot, half) {
  let least = Infinity;
  for (const route of W.routes) {
    for (let i = 1; i < route.p.length; i += 1) {
      const [a, b] = [route.p[i - 1], route.p[i]];
      if (Math.hypot(a[0] - q[0], a[1] - q[1]) > 12) continue;
      for (let k = 0; k <= 4; k += 1) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4];
        const along = Math.max(-half, Math.min(half, (x - q[0]) * foot[0] + (y - q[1]) * foot[1]));
        least = Math.min(least, Math.hypot(q[0] + foot[0] * along - x, q[1] + foot[1] * along - y));
      }
    }
  }
  return least;
}

test("no train runs into a painted building, in any town and from any distance", async () => {
  const all = await map();
  let near = 0;
  for (const [screen, view] of Object.entries(SCREENS)) {
    for (const [from, step] of DISTANCES) {
      for (const mark of all.W.marks) {
        for (const yaw of [REST, REST + 2, REST + 4]) {
          const { q, foot, half, slim, big } = await stood(mark, view, step, yaw);
          // A train takes this much of the ground from the middle of its line: its own track, half its width, and some that is seen between.
          const train = 0.6 * slim + 0.57 * big;
          const free = gap(all, q, foot, half) - train;
          if (free < 3) near += 1;
          assert.ok(free > 0.5 * big, `${mark.id} on a ${screen}, from ${from}, turned ${yaw}: ${free.toFixed(2)} clear`);
        }
      }
    }
  }
  assert.ok(near > 100, "there are buildings beside the railway to look at");
});

test("no train runs into a building on either of its places as it goes from one to the other", async () => {
  const all = await map();
  for (const [screen, view] of Object.entries(SCREENS)) {
    // From where the way out has it back in its clearing to where the way in has it on its real place.
    const at = (times) => Math.log(times) / Math.log(view[1] / view[0]);
    for (const i of [0, 1]) {
      for (const mark of all.W.marks) {
        // One that a railway pushes far does it from nearer (map.js).
        const pushes = await Promise.all(Array.from({ length: 24 }, (_, k) => all.spots.TURNS[0] * 1.06 ** k).map(async (near) => {
          const { half, slim, big } = await stood(mark, view, at(near), REST, 1);
          return [near, all.beside.pushed(mark.rails.near, mark.p, half, slim, big)];
        }));
        const times = (mark.k === "station" ? all.spots.TURNS : all.spots.turns((near) => pushes.findLast(([v]) => v <= near + 1e-6)[1]))[i];
        const step = at(times);
        for (const side of [0, 1]) {
          const { q, foot, half, slim, big } = await stood(mark, view, step, REST, side);
          assert.ok(gap(all, q, foot, half) - 0.6 * slim - 0.57 * big > 0.5 * big, `${mark.id} on a ${screen}, ${times} times nearer, ${side ? "on its real place" : "in its clearing"}`);
        }
      }
    }
  }
});

test("a building that is clear of the railway stands where it did, and the others move no further than they have to", async () => {
  const all = await map();
  const moved = new Set();
  for (const view of Object.values(SCREENS)) {
    for (const [from, step] of DISTANCES) {
      for (const mark of all.W.marks) {
        const { at, q, foot, half, slim, big } = await stood(mark, view, step);
        const by = Math.hypot(q[0] - at[0], q[1] - at[1]);
        if (from === "the forest") assert.equal(by, 0, `${mark.id} stands where it is planned in the forest`);
        if (!by) continue;
        moved.add(mark.id);
        // A tenth less and it would be in the way.
        const less = [0, 1].map((i) => at[i] + (q[i] - at[i]) * 0.9);
        const lines = mark.rails.over(at) ? mark.rails.far : mark.rails.near;
        assert.ok(lines.some((line) => all.beside.free(line, less, foot, half, slim, big) < 0), `${mark.id} from ${from}`);
      }
    }
  }
  assert.deepEqual([...moved].sort(), ["ancient-house", "church-leytonstone", "church-walthamstow", "engine-house", "leyton-town-hall", "station-loughton"]);
});

test("Loughton station lies along its line and turns with the land, never far from facing the reader and never in a jump", async () => {
  const { W, beside } = await map();
  const { heading } = beside.sides(W, W.marks.find((mark) => mark.id === "station-loughton").p, [0, 0]).near.find((line) => line.n === "main");
  // Seen with the line straight across the page it stands just along it, and a little turn of the map leaves it so.
  for (const turn of [-20, -10, 0, 10, 20]) assert.ok(Math.abs(beside.turned(heading, heading - turn * DEGREE) - turn * DEGREE) < 1e-9, `${turn} degrees`);
  // As the map rests its right end, where the line goes away from us, is further off.
  assert.ok(beside.turned(heading, REST) > 20 * DEGREE);
  let was = beside.turned(heading, 0);
  for (let i = 1; i <= 720; i += 1) {
    const now = beside.turned(heading, (i / 2) * DEGREE);
    assert.ok(Math.abs(now) < 41 * DEGREE);
    assert.ok(Math.abs(now - was) < 2.5 * DEGREE, `at ${i / 2} degrees`);
    was = now;
  }
});

test("the wide town hall of Walthamstow has nothing in front of it with the whole forest in view, and has come up to its neighbours from close to", async () => {
  const { W, stature } = await map();
  const hall = W.marks.find((mark) => mark.id === "walthamstow-town-hall");
  // In the plane of the picture: `X` across it and `Y` down it, from the foot of each.
  const before = W.marks.filter((mark) => mark.v.Y > hall.v.Y && Math.abs(mark.v.X - hall.v.X) < (mark.W + hall.W) * 0.45);
  for (const mark of before) assert.ok(mark.v.Y - mark.H > hall.v.Y - 0.2, `${mark.id} reaches up to its foot at most`);
  const { town } = hall;
  const [far, one] = [5.3, 21.5];
  const gallery = W.marks.find((mark) => mark.id === "william-morris-gallery");
  const wide = (mark, near) => mark.W * stature.landmark(near, far, one, mark.life);
  assert.equal(town.slug, "walthamstow");
  assert.ok(wide(hall, one * 5) > wide(gallery, one * 5) * 1.8, "it is a much larger building than the gallery");
});

test("with Walthamstow at rest its town hall is seen whole, from its clock tower to both wings, on a phone and on a laptop", async () => {
  const { W, stature } = await map();
  const { S } = await engine("settings.js");
  for (const [screen, view] of Object.entries(SCREENS)) {
    const [far, town] = view;
    // Each as it is seen: to the right, how far down the picture its foot is, and how far up from there it reaches.
    const seen = async (mark) => {
      const { q, half } = await stood(mark, view, 1);
      const [co, si] = [Math.cos(REST), Math.sin(REST)];
      return { x: q[0] * co - q[1] * si, y: (q[0] * si + q[1] * co) * Math.sin(S.tilt), half, up: mark.H * stature.landmark(town, far, town, mark.life) * 1.12 * Math.cos(S.tilt) };
    };
    const hall = await seen(W.marks.find((mark) => mark.id === "walthamstow-town-hall"));
    for (const mark of W.marks.filter((other) => other.town.slug === "walthamstow" && other.id !== "walthamstow-town-hall")) {
      const it = await seen(mark);
      // The bushes at the hall's two ends are the outer twentieth of its painting.
      const beside = Math.abs(it.x - hall.x) > it.half + hall.half * 0.93;
      assert.ok(beside || it.y < hall.y || it.y - it.up > hall.y, `${mark.id} stands in front of the hall on a ${screen}: ${[Math.abs(it.x - hall.x) - it.half - hall.half * 0.93, it.y - it.up - hall.y].map((v) => v.toFixed(2))}`);
    }
  }
});

test("a building that grows under the pointer moves evenly from where it stands, and never goes over to the other side of a line", async () => {
  const all = await map();
  const MOST = 2.1875;
  const wrong = [];
  for (const [screen, view] of Object.entries(SCREENS)) {
    const [far, town, rails] = view;
    for (const near of [far, far * 1.3, town]) {
      for (const mark of all.W.marks) {
        for (let turn = 0; turn < 12; turn += 1) {
          const { at, foot, half: full, slim, big, q: was } = await stood(mark, view, 0, REST + (turn * Math.PI) / 6);
          const half = (full * all.stature.landmark(near, far, town, mark.life)) / all.stature.landmark(far, far, town, mark.life);
          const lines = mark.rails.over(at) ? mark.rails.far : mark.rails.near;
          const go = (by) => all.beside.grown(lines, at, foot, half, by, MOST, slim, big).q;
          const rest = go(1);
          const sides = lines.map((line) => all.beside.away(line, ...rest) >= 0);
          let last = rest;
          let jump = 0;
          let over = false;
          for (let i = 1; i <= 60; i += 1) {
            const q = go(1 + ((MOST - 1) * i) / 60);
            jump = Math.max(jump, Math.hypot(q[0] - last[0], q[1] - last[1]));
            over ||= lines.some((line, n) => all.beside.away(line, ...q) >= 0 !== sides[n]);
            last = q;
          }
          const moved = Math.hypot(last[0] - rest[0], last[1] - rest[1]);
          if (over || jump > moved / 60 + 1e-6 || moved > 1.6 * half * (MOST - 1) + 1e-6) wrong.push(`${mark.id} ${screen} ${near} turn ${turn}: ${[over, jump, moved]}`);
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 8), [], `${wrong.length} wrong`);
});

test("close to, a building comes down evenly with the zoom to its size among the houses, and is as large as ever from a town or further", async () => {
  const { W, stature } = await map();
  for (const [screen, [far, town]] of Object.entries(SCREENS)) {
    for (const mark of W.marks) {
      const at = (ppu) => stature.among(ppu, far, town, mark.W, mark.k, mark.life, mark.small);
      for (const ppu of [far, (far + town) / 2, town]) assert.equal(at(ppu), stature.landmark(ppu, far, town, mark.life, mark.small), `${mark.id} ${screen}`);
      let was = at(town);
      for (let ppu = town * 1.02; ppu < town * 30; ppu *= 1.02) {
        const now = at(ppu);
        assert.ok(now <= was + 1e-12 && now > was * 0.94, `${mark.id} ${screen} at ${ppu}: ${was} then ${now}`);
        was = now;
      }
      // Its picture at the nearest views: about as wide as the real building, and never under 44 pixels.
      for (const times of [10, 20]) {
        const wide = mark.W * at(town * times);
        const real = mark.k === "church" ? 0.32 : null;
        assert.ok(wide * town * times >= Math.min(43.9, mark.W * stature.landmark(town * times, far, town, mark.life, mark.small) * town * times - 0.1), `${mark.id} ${screen}: ${wide * town * times}px`);
        if (real) assert.ok(wide < Math.max(1.3 * real, 45 / (town * times)), `${mark.id} ${screen}: ${wide} units`);
      }
    }
  }
});

test("in a raised town the stations' platforms lie along their line, beside the rails and on both sides of them", async () => {
  const [{ buildWorld }, { sites, geometry, bend, drawn, SHOWN, BIG, LIP }, { CAR, YAW }] = await Promise.all(["world.js", "platforms.js", "constants.js"].map(engine));
  const W = buildWorld();
  const shaped = sites(W);
  // Every source surface station has its own measured track segment. Some
  // actual platforms straddle a town boundary; the visible portions are
  // clipped instead of making them move to another street.
  const surveyed=require("../places-map/data/station-sites.json");
  const expected=[...Object.entries(surveyed).filter(([,s])=>s.platformCentre).map(([id])=>id),"station-theydon-bois"];
  assert.deepEqual([...new Set(shaped.map(p=>p.id))].sort(),expected.sort());
  // and one across the line from it, but where another line's trains run there
  const both = shaped.filter((p) => p.near).map((p) => p.id);
  assert.ok(both.length >= 12 && both.includes("station-epping") && both.includes("station-loughton"), both.join());
  const off = (route, [x, y]) =>
    Math.min(...route.p.slice(1).map((b, i) => {
      const a = route.p[i];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - a[0] - dx * k, y - a[1] - dy * k);
    }));
  // how far from the middle of a line its trains reach, with the line at its full width
  const trains = CAR.lane + (CAR.W * CAR.K) / 2;
  for (const site of shaped) {
    const g = geometry(site, 0);
    const [position, mid] = [g.attributes.position.array, g.attributes.mid.array];
    assert.ok(position.length > 0, site.id);
    // with its town in view, and from as near as the line gets
    for (const slim of [SHOWN, 0.2, 0.13, 0.09, 0.058].filter(v=>site.maxSlim==null||v<=site.maxSlim)) {
      let along = [];
      bend(g, site, slim);
      for (let i = 0; i < position.length; i += 3) {
        const q = [position[i], position[i + 2]];
        for (const route of W.routes) assert.ok(off(route, q) >= trains * slim, `${site.id} is in the way of the ${route.n} line's trains: ${off(route, q) / slim}`);
        along.push((q[0] - site.at[0]) * site.t[0] + (q[1] - site.at[1]) * site.t[1]);
      }
      // bent as its line is: its front is as far from the line's middle at its ends as in the middle
      const front = Array.from({ length: 25 }, (_, k) => off(site.r, drawn(site, (k / 24 - 0.5) * site.shape.long, LIP, slim)));
      assert.ok(Math.max(...front) - Math.min(...front) < 0.02 * Math.max(slim, BIG) + 0.01 * slim, `${site.id} has an uneven gap at ${slim}: ${Math.min(...front) / slim} to ${Math.max(...front) / slim}`);
      assert.ok(Math.abs(Math.min(...front) - LIP * slim - (site.sideShift||0)) < 0.05 * slim, `${site.id} stands ${Math.min(...front) / slim} from its line at ${slim}`);
      const long = Math.max(...along) - Math.min(...along);
      assert.ok(site.alongScale ? long > 0.1 : long > 2 * trains * slim, `${site.id} is long along its line: ${long / slim}`);
      // from close to it is still long enough to be made out beside its station
      assert.ok(site.alongScale ? long > 0.1 : long > 0.4, `${site.id} is only ${long.toFixed(2)} long`);
    }
    const [a, b] = [W.where(site.r, site.s - site.half), W.where(site.r, site.s + site.half)];
    const parallel = Math.abs(((b[0] - a[0]) * site.t[0] + (b[1] - a[1]) * site.t[1]) / Math.hypot(b[0] - a[0], b[1] - a[1]));
    assert.ok(parallel > 0.999, `${site.id} lies along its line`);
    assert.ok(site.n[0] * Math.sin(YAW) + site.n[1] * Math.cos(YAW) < 0 !== !!site.near, `${site.id} is on its own side of the line`);
    // the station's own building, there from close up, stands by it: behind it, or at one end of it, never before it
    const spot = require("../places-map/data/spots.json")[site.id];
    const { wide, deep } = require("../places-map/data/shapes.json")[site.id];
    const [x, y] = [spot[0] - site.on[0], spot[1] - site.on[1]];
    const out = x * site.n[0] + y * site.n[1];
    const along = Math.abs(x * site.t[0] + y * site.t[1]);
    /* (but where the drawn line ends first, as far along it as it goes) */
    const ends = site.r.runs.some((run) => run.t === site.town && [run.a + site.half, run.b - site.half].some((s) => Math.abs(s - site.s) < 1e-6));
    if (!site.alongScale && !ends) assert.ok(along <= (site.half / SHOWN) * BIG + Math.max(wide, deep) * 0.75 * spot[6], `${site.id} is ${along.toFixed(2)} along the line from its building`);
    if (site.id === "station-theydon-bois") {
      // This surveyed physical-width station is beside the actual platforms,
      // not shifted away just to avoid a camera-side overlap.
      const centre = (await engine("station-footbridges.js")).THEYDON_PLATFORM_CENTRE;
      const { xy } = await engine("util.js");
      assert.ok(Math.hypot(...site.at.map((v,i)=>v-xy(...centre)[i]))<0.03, "surviving footbridge lands on its actual platform pair");
      assert.ok(Math.abs(out)>=LIP*.058+(2.03-LIP)*BIG, "station model centre is outside its actual platform");
    } else if (!site.alongScale && (site.near ? out > 0 : out < 0)) assert.ok(along >= (site.half / SHOWN) * BIG + (Math.min(wide, deep) / 2) * spot[6], `${site.id} is clear of its building`);
    // the line beside all of it is drawn when its town is raised
    assert.ok(site.r.runs.some((run) => run.t === site.town && run.a <= site.s - site.half + 1e-6 && run.b >= site.s + site.half - 1e-6), site.id);
  }
});
