"use strict";
// The homepage map's geometry and its decision about what the visitor is looking at. The map is a control, so
// these are the rules behind every count it shows: what is in view, whether that is the whole forest or one
// town, and how far the visitor can zoom or pan.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const TOWNS = require(path.join(__dirname, "..", "data", "towns.json")).towns;
const GRID = require(path.join(__dirname, "..", "assets", "home", "place-grid.json"));
const { countInBounds } = require("../assets/home/place-grid-count.js");
const map = require("../assets/home/town-map.js");

const laid = map.layoutTowns(TOWNS);
const REGION = map.regionOf(900, 600);
const town = (slug) => laid.towns.find((t) => t.slug === slug);

// The view that fits the whole forest, and the limits a visitor has in the region.
function limitsFor(region) {
  const home = map.fitBox(laid.box, region, 1);
  return { home, kmin: home.k, kmax: home.k * 12 };
}

test("every town is drawn inside the frame with its name anchor inside the frame, north up", () => {
  assert.deepEqual(laid.towns.map((t) => t.slug), TOWNS.map((t) => t.slug));
  for (const t of laid.towns) {
    assert.ok(t.points.length >= 3 && t.points.length <= 260, `${t.slug}: ${t.points.length} points`);
    for (const [x, y] of t.points.concat([t.at])) {
      assert.ok(x >= 0 && x <= laid.width && y >= 0 && y <= laid.height, `${t.slug} at ${x},${y}`);
    }
  }
  assert.ok(town("epping").at[1] < town("leytonstone").at[1]);
  assert.ok(town("epping").at[0] > town("leytonstone").at[0]);
});

test("the forest's land is projected with the towns, so it lines up under them", () => {
  const rings = require(path.join(__dirname, "..", "data", "forest-outline.json")).polygons;
  const withForest = map.layoutTowns(TOWNS, rings);
  assert.ok(withForest.forest.length > 10);
  assert.deepEqual(withForest.towns.map((t) => t.points), laid.towns.map((t) => t.points));
  assert.deepEqual(laid.forest, []);
});

test("the visible rectangle of a view converts back to the latitude and longitude it shows", () => {
  const view = map.fitBox(laid.box, REGION, 1);
  const bounds = map.boundsOf(laid, map.visibleRect(view, REGION));
  assert.ok(bounds.north > bounds.south && bounds.east > bounds.west);
  // Every town's centre is inside the forest's bounds.
  for (const t of TOWNS) {
    assert.ok(t.centre.lat > bounds.south && t.centre.lat < bounds.north, `${t.slug} lat`);
    assert.ok(t.centre.lon > bounds.west && t.centre.lon < bounds.east, `${t.slug} lon`);
  }
  // Zooming in on the middle shrinks the bounds around the same centre.
  const closer = map.viewAround(map.centreOf(view, REGION), view.k * 2, REGION);
  const inner = map.boundsOf(laid, map.visibleRect(closer, REGION));
  assert.ok(inner.north < bounds.north && inner.south > bounds.south && inner.west > bounds.west && inner.east < bounds.east);
  assert.ok(Math.abs((inner.north - inner.south) * 2 - (bounds.north - bounds.south)) < 1e-9);
});

test("the whole forest in view is the forest, one town filling the view is that town, anything else is part of the forest", () => {
  const home = map.fitBox(laid.box, REGION, 1);
  assert.equal(map.decide(laid, map.visibleRect(home, REGION)).mode, "forest");
  for (const t of laid.towns) {
    const fitted = map.fitBox(t.bbox, REGION, 0.9);
    const decision = map.decide(laid, map.visibleRect(fitted, REGION));
    assert.notEqual(decision.mode, "forest", t.slug);
    // A town that clearly leads its neighbours in the frame is the town; one wedged between bigger ones is part of the forest.
    if (["epping", "chingford", "wanstead", "high-beach", "buckhurst-hill"].includes(t.slug)) assert.deepEqual([decision.mode, decision.slug], ["town", t.slug], t.slug);
  }
  assert.equal(map.decide(laid, map.visibleRect(map.fitBox(town("loughton").bbox, REGION, 0.9), REGION)).slug, "loughton");
  // Half the forest, between towns: not a town, not the forest.
  const half = map.viewAround([laid.width / 2, laid.height / 2], map.fitBox(laid.box, REGION, 1).k * 1.8, REGION);
  const decision = map.decide(laid, map.visibleRect(half, REGION));
  assert.equal(decision.mode, "view");
  assert.ok(decision.towns.length >= 2);
});

test("a chosen town is the town whatever is in view, and a shown town is kept a little longer as it leaves the frame", () => {
  const home = map.fitBox(laid.box, REGION, 1);
  assert.deepEqual(
    [map.decide(laid, map.visibleRect(home, REGION), { pinned: "epping" }).mode, map.decide(laid, map.visibleRect(home, REGION), { pinned: "epping" }).slug],
    ["town", "epping"]
  );
  // Zooming in on a town, less and less of it is in view until it no longer fills the frame.
  for (const t of ["loughton", "epping", "wanstead"].map(town)) {
    const fitted = map.fitBox(t.bbox, REGION, 0.9);
    const lostAt = (previous) => {
      for (let k = fitted.k * 1.5; k < fitted.k * 5; k *= 1.01) {
        const rect = map.visibleRect(map.viewAround(map.centreOf(fitted, REGION), k, REGION), REGION);
        if (map.decide(laid, rect, { previous }).slug !== t.slug) return k;
      }
      return assert.fail(`${t.slug} is never lost`);
    };
    assert.ok(lostAt("town") > lostAt("view"), `${t.slug}, once shown, is kept further in`);
  }
});

test("counts follow the view: zoomed in never has more than the forest, and the whole forest is exactly the forest's figure", () => {
  const home = map.fitBox(laid.box, REGION, 1);
  const forest = countInBounds(GRID, { south: -90, west: -180, north: 90, east: 180 });
  let previous = forest.total;
  for (let k = home.k * 1.5; k < home.k * 10; k *= 1.5) {
    const rect = map.visibleRect(map.viewAround(map.centreOf(home, REGION), k, REGION), REGION);
    const counted = countInBounds(GRID, map.boundsOf(laid, rect));
    assert.ok(counted.total <= previous, `${k}: ${counted.total} <= ${previous}`);
    // Sub-categories add up to their group, and the groups to the total.
    for (const group of Object.keys(counted.byGroup)) {
      const sum = Object.keys(counted.byKey).filter((key) => GRID.groups[key] === group).reduce((a, key) => a + counted.byKey[key], 0);
      assert.equal(sum, counted.byGroup[group], group);
    }
    previous = counted.total;
  }
  assert.ok(previous < forest.total);
});

test("zoom is clamped: never out past the forest, never in past a town, and the forest cannot be lost", () => {
  const limits = limitsFor(REGION);
  const out = map.clampView({ k: limits.kmin * 0.3, tx: 500, ty: -500 }, limits, laid.box, REGION);
  assert.deepEqual(out, limits.home);
  const near = map.clampView({ k: limits.kmax * 5, tx: 0, ty: 0 }, limits, laid.box, REGION);
  assert.ok(Math.abs(near.k - limits.kmax) < 1e-9);
  // Dragged far away, the view's centre stays within (a little beyond) the forest's box.
  const lost = map.clampView({ k: limits.kmin * 4, tx: -1e6, ty: 1e6 }, limits, laid.box, REGION);
  const c = map.centreOf(lost, REGION);
  const slack = REGION.w / lost.k * 0.15;
  assert.ok(c[0] >= laid.box[0] - slack && c[0] <= laid.box[2] + slack, "x");
  assert.ok(c[1] >= laid.box[1] - slack && c[1] <= laid.box[3] + slack, "y");
  // Zoomed out by a hair is still home, so the whole forest is a stable state.
  const hair = map.clampView({ k: limits.kmin * 1.001, tx: 3, ty: 3 }, limits, laid.box, REGION);
  assert.deepEqual(hair, limits.home);
});

test("a town can be centred to fill the view with room to spare, whatever the frame's shape", () => {
  for (const region of [map.regionOf(900, 600), map.regionOf(360, 420, { r: 12, l: 12 }), map.regionOf(320, 416)]) {
    for (const t of laid.towns) {
      const view = map.fitBox(t.bbox, region, 0.9);
      const [x0, y0, x1, y1] = map.visibleRect(view, region);
      assert.ok(x0 <= t.bbox[0] && x1 >= t.bbox[2] && y0 <= t.bbox[1] && y1 >= t.bbox[3], `${t.slug} fits`);
    }
  }
});

test("estimated counts are rounded honestly", () => {
  assert.equal(map.approx(4893), 4900);
  assert.equal(map.approx(187), 190);
  assert.equal(map.approx(41), 41);
});

test("the total for part of the forest is rounded, but never below a category beside it nor above the forest's", () => {
  assert.equal(map.aboutTotal(4893, { nature: 4000, food: 893 }, 31800), 4900);
  assert.equal(map.aboutTotal(1449, { nature: 1449, food: 0 }, 31800), 1500);
  assert.equal(map.aboutTotal(144, { food: 144 }, 31800), 150);
  assert.equal(map.aboutTotal(41, { food: 41 }, 31800), 41);
  assert.equal(map.aboutTotal(31790, { nature: 25000 }, 31750), 31750);
  // Every view of the real grid, right down to one small enough to be nearly all trees.
  const forest = countInBounds(GRID, { south: -90, west: -180, north: 90, east: 180 });
  const home = map.fitBox(laid.box, REGION, 1);
  for (const t of laid.towns) {
    for (let k = home.k; k < home.k * 14; k *= 1.07) {
      const seen = countInBounds(GRID, map.boundsOf(laid, map.visibleRect(map.viewAround(t.at, k, REGION), REGION)));
      const total = map.aboutTotal(seen.total, seen.byGroup, forest.total);
      assert.ok(total <= forest.total && total >= Math.max(...Object.values(seen.byGroup)), `${t.slug} at ${k}: ${total} of ${JSON.stringify(seen.byGroup)}`);
    }
  }
});

test("every category has its forest-wide /nearby/<slug>/ page, and the facilities go to Nearby, the town's own in a town", () => {
  assert.equal(map.categoryHref("ponds_streams"), "/nearby/ponds-streams/");
  assert.equal(map.categoryHref("film_tv"), "/nearby/film-tv/");
  assert.equal(map.categoryHref("nature"), "/nearby/nature/");
  assert.equal(map.facilitiesHref(""), "/nearby");
  assert.equal(map.facilitiesHref("wanstead"), "/places/wanstead/nearby/");
});

test("ctaFor: the category's own page across the forest; in a town its page there, or the town when it has none", () => {
  const loughton = { slug: "loughton", name: "Loughton", pages: { pubs: "/places/loughton/pubs/" } };
  assert.deepEqual(map.ctaFor("food", "Food", null), { text: "See Food in the app", href: "/nearby/food/" });
  assert.deepEqual(map.ctaFor("film_tv", "Film & TV", null), { text: "See Film & TV in the app", href: "/nearby/film-tv/" });
  assert.deepEqual(map.ctaFor("pubs", "Pubs & bars", loughton), { text: "See Pubs & bars in Loughton", href: "/places/loughton/pubs/" });
  assert.deepEqual(map.ctaFor("trees", "Trees", loughton), { text: "Open Loughton in the app", href: "/places/loughton/" });
});

test("every category and sub-category the grid counts has its own words, singular for one", () => {
  const keys = GRID.keys.filter((key) => key !== "always");
  for (const key of new Set(keys.concat(keys.map((k) => GRID.groups[k])))) assert.ok(map.WORDS[key], `words for ${key}`);
  assert.equal(map.wordsFor("campsites", 1), "campsite");
  assert.equal(map.wordsFor("campsites", 0), "campsites");
  assert.equal(map.wordsFor("food", 2), "places to eat, drink and shop");
});

test("the dots: one per occupied cell, inside its cell, the same every time, bigger for more places, and in the right town", () => {
  const dots = map.dotsFor(GRID, laid);
  assert.deepEqual(map.dotsFor(GRID, laid), dots);
  assert.equal(dots.always, undefined);
  for (const key of GRID.keys.filter((k) => k !== "always")) {
    assert.equal(dots[key].x.length, GRID.cells[key].length / 2, key);
    let index = 0;
    const cells = new Map();
    for (let i = 0; i < GRID.cells[key].length; i += 2) cells.set(index += GRID.cells[key][i], GRID.cells[key][i + 1]);
    for (let i = 0; i < dots[key].x.length; i++) {
      const at = map.boundsOf(laid, [dots[key].x[i], dots[key].y[i], dots[key].x[i], dots[key].y[i]]);
      const col = Math.floor((at.west - GRID.bounds.west) / GRID.cellLon), row = Math.floor((at.south - GRID.bounds.south) / GRID.cellLat);
      assert.ok(cells.has(row * GRID.cols + col), `${key} dot ${i} is in an occupied cell`);
    }
  }
  // A category lights every cell any of its sub-categories is in, once.
  const foodCells = new Set();
  for (const key of GRID.keys.filter((k) => GRID.groups[k] === "food")) { let index = 0; for (let i = 0; i < GRID.cells[key].length; i += 2) foodCells.add(index += GRID.cells[key][i]); }
  assert.equal(dots.food.x.length, foodCells.size);
  assert.ok(Math.min(...dots.trees.r) >= 1.5 && Math.max(...dots.trees.r) <= 4 && Math.max(...dots.trees.r) > Math.min(...dots.trees.r));
  // Loughton's pubs are in Loughton, and some of the forest's are in no town.
  const loughton = laid.towns.findIndex((t) => t.slug === "loughton");
  assert.ok(dots.pubs.town.includes(loughton));
  assert.ok(dots.pubs.town.includes(-1));
  assert.ok(map.inPolygon(...town("loughton").at, town("loughton").points));
  assert.ok(!map.inPolygon(0, 0, town("loughton").points));
});
