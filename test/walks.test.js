"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  WALKS_FILE,
  TRADITION_LABEL,
  walkDistanceKm,
  walkMinutes,
  formatWalkSummary,
  validateWalks,
  loadWalks,
  walksForTown,
  publicWalk,
  serializeWalks,
} = require("../scripts/lib/walks.js");
const { loadTowns, townForPoint, pointInTown } = require("../scripts/lib/towns.js");
const { loadAppRules, loadPlaces } = require("../scripts/report/map-inventory.js");
const { loadNetwork, buildNetwork, routeWalk, computeWalkRoutes } = require("../scripts/compute-walk-routes.js");

const ROOT = path.join(__dirname, "..");
const RULES = loadAppRules();
const TOWNS = loadTowns(ROOT);
const FILE_TEXT = fs.readFileSync(path.join(ROOT, WALKS_FILE), "utf8");
const DOC = JSON.parse(FILE_TEXT);
const iconExists = (name) => Boolean(RULES.ICON_PATHS[name]) && fs.existsSync(path.join(ROOT, RULES.ICON_PATHS[name]));
const OPTIONS = { towns: TOWNS, iconExists };

const clone = (value) => JSON.parse(JSON.stringify(value));
const walkById = (doc, id) => doc.walks.find((walk) => walk.id === id);

/** The shipped file with one change applied to a walk (and a place to hang a stop change). */
function mutated(id, change) {
  const doc = clone(DOC);
  change(walkById(doc, id), doc);
  return doc;
}

const metres = (a, b) => RULES.distanceMetres(a.lat, a.lon, b.lat, b.lon);

// --- Validation ------------------------------------------------------------------------------------

test("the shipped walks file validates and loads", () => {
  assert.doesNotThrow(() => validateWalks(clone(DOC), OPTIONS));
  const walks = loadWalks(ROOT);
  assert.equal(walks.length, DOC.walks.length);
  assert.ok(walks.length >= 10);
});

const GUARDS = [
  ["an unknown town", "loughton-pub-crawl", (w) => { w.town = "narnia"; }, /unknown town/],
  ["a start outside its town", "loughton-pub-crawl", (w) => { w.town = "epping"; }, /starts in loughton, not epping/],
  ["an unknown icon", "loughton-pub-crawl", (w) => { w.icon = "no-such-icon"; }, /no icon file/],
  ["an unknown tag", "loughton-pub-crawl", (w) => { w.tag = "gossip"; }, /tag must be/],
  ["fewer than two stops", "loughton-pub-crawl", (w) => { w.stops = w.stops.slice(0, 1); }, /at least 2 stops/],
  ["a non-finite latitude", "loughton-pub-crawl", (w) => { w.stops[1].lat = Number.NaN; }, /finite numbers/],
  ["coordinates given as text", "loughton-pub-crawl", (w) => { w.stops[1].lon = "0.05"; }, /finite numbers/],
  ["a stop outside the Epping Forest area", "loughton-pub-crawl", (w) => { w.stops[2].lat = 40.7; }, /outside the Epping Forest area/],
  ["swapped latitude and longitude", "loughton-pub-crawl", (w) => { [w.stops[2].lat, w.stops[2].lon] = [w.stops[2].lon, w.stops[2].lat]; }, /outside the Epping Forest area/],
  ["a stop with no name", "loughton-pub-crawl", (w) => { w.stops[2].name = " "; }, /name is required/],
  ["an unknown stop kind", "loughton-pub-crawl", (w) => { w.stops[2].kind = "rumour"; }, /kind must be/],
  ["a tradition stop without its label", "turpins-trail", (w) => { delete w.stops[0].locationNote; }, /tradition stop must carry/],
  ["a tradition stop with a different label", "turpins-trail", (w) => { w.stops[0].locationNote = "approximate"; }, /tradition stop must carry/],
  ["an approximate place without a note", "forest-at-war", (w) => { delete w.stops[0].locationNote; }, /needs a locationNote/],
  ["a start that is not the first stop", "loughton-pub-crawl", (w) => { w.start.lat += 0.001; }, /start must be the first stop/],
  ["coins that are not whole numbers", "loughton-pub-crawl", (w) => { w.coins.perStop = 2.5; }, /coins must be/],
  ["coins missing", "loughton-pub-crawl", (w) => { delete w.coins; }, /coins must be/],
  ["a route with a bad point", "loughton-pub-crawl", (w) => { w.route[3] = [0.05, "x"]; }, /route must be/],
  ["a route with no length", "loughton-pub-crawl", (w) => { delete w.km; }, /needs its km/],
  ["an unknown route quality", "loughton-pub-crawl", (w) => { w.routeQuality = "great"; }, /routeQuality must be/],
  ["a source link that is not https", "turpins-trail", (w) => { w.stops[0].sourceLinks = ["http://example.com"]; }, /https URLs/],
];

for (const [label, id, change, message] of GUARDS) {
  test(`validation rejects ${label}`, () => {
    assert.doesNotThrow(() => validateWalks(clone(DOC), OPTIONS), "the unmutated file must pass");
    assert.throws(() => validateWalks(mutated(id, change), OPTIONS), message);
  });
}

// A point in two borders belongs to the first town in file order (townForPoint), the rule the counts use, so a
// walk declared in the later town is rejected even though the point is inside that town's border too.
test("a walk whose start lies in two borders belongs to the first town, and is rejected under the later one", () => {
  const first = TOWNS.find((town) => town.slug === "loughton");
  const later = TOWNS.find((town) => town.slug === "high-beach");
  let shared = null;
  for (let lon = later.bounds[0]; lon <= later.bounds[2] && !shared; lon += 0.0005) {
    for (let lat = later.bounds[1]; lat <= later.bounds[3]; lat += 0.0005) {
      if (pointInTown(first, lon, lat) && pointInTown(later, lon, lat)) { shared = { lon, lat }; break; }
    }
  }
  assert.ok(shared, "Loughton's border and the High Beach circle overlap");
  const move = (town) => (walk) => {
    walk.town = town;
    Object.assign(walk.start, shared);
    Object.assign(walk.stops[0], shared);
    delete walk.route;
    delete walk.km;
  };
  assert.throws(() => validateWalks(mutated("loughton-pub-crawl", move("high-beach")), OPTIONS), /starts in loughton, not high-beach/);
  assert.doesNotThrow(() => validateWalks(mutated("loughton-pub-crawl", move("loughton")), OPTIONS));
  assert.throws(() => validateWalks(mutated("loughton-pub-crawl", (walk) => { Object.assign(walk.start, { lon: 0.0, lat: 51.74 }); Object.assign(walk.stops[0], { lon: 0.0, lat: 51.74 }); }), OPTIONS), /starts in epping, not loughton/);
});

test("validation rejects a duplicate walk id", () => {
  const doc = clone(DOC);
  doc.walks[1].id = doc.walks[0].id;
  assert.throws(() => validateWalks(doc, OPTIONS), /duplicate id/);
});

test("validation rejects a wrong version and an empty list", () => {
  assert.throws(() => validateWalks({ ...clone(DOC), version: 2 }, OPTIONS), /version must be 1/);
  assert.throws(() => validateWalks({ version: 1, walks: [] }, OPTIONS), /non-empty/);
});

test("loadWalks rejects an edited file and loads it again once fixed", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "walks-"));
  try {
    fs.mkdirSync(path.join(root, "data"));
    fs.copyFileSync(path.join(ROOT, "data/towns.json"), path.join(root, "data/towns.json"));
    fs.symlinkSync(path.join(ROOT, "data/icons"), path.join(root, "data/icons"));
    fs.writeFileSync(path.join(root, WALKS_FILE), JSON.stringify(mutated("turpins-trail", (w) => { w.icon = "missing-icon"; })));
    assert.throws(() => loadWalks(root), /no icon file/);
    fs.writeFileSync(path.join(root, WALKS_FILE), JSON.stringify(DOC));
    assert.equal(loadWalks(root).length, DOC.walks.length);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// --- Walks starting in a town ------------------------------------------------------------------------

test("walksForTown lists every walk that passes through the town, in file order", () => {
  const walks = loadWalks(ROOT);
  const loughton = walksForTown(walks, "loughton").map((w) => w.id);
  assert.deepEqual(loughton.filter((id) => id.includes("pub-crawl")), ["loughton-pub-crawl"]);
  assert.ok(loughton.includes("save-the-forest"));
  assert.ok(loughton.includes("loughton-pub-trail"));
  assert.ok(!loughton.includes("chingford-pub-crawl"));
  assert.deepEqual(walksForTown(walks, "chingford").map((w) => w.id).filter((id) => id.includes("pub-crawl")), ["chingford-pub-crawl"]);
  assert.ok(walksForTown(walks, "high-beach").length >= 2, "the High Beach walks belong to High Beach");
  // A walk that crosses a town boundary is listed under both towns.
  const crossing = walks.find((walk) => walk.towns.length > 1);
  assert.ok(crossing, "some walk crosses a town boundary");
  for (const slug of crossing.towns) assert.ok(walksForTown(walks, slug).includes(crossing), `${crossing.id} is listed under ${slug}`);
});

test("every walk's towns lead with the town it starts in (or is nearest) and only name towns its stops or route enter", () => {
  const walks = loadWalks(ROOT);
  for (const walk of walks) {
    assert.equal(walk.towns[0], walk.town, `${walk.id} lists its own town first`);
    for (const slug of walk.towns.slice(1)) {
      const town = TOWNS.find((t) => t.slug === slug);
      const entered = [...walk.stops.map((s) => [s.lon, s.lat]), ...walk.route].some(([lon, lat]) => (townForPoint(TOWNS, lon, lat) || {}).slug === town.slug);
      assert.ok(entered, `${walk.id} says it passes through ${slug}`);
    }
  }
});

// --- Distance and time ---------------------------------------------------------------------------------

test("a route's distance is its length on the ground", () => {
  assert.equal(walkDistanceKm([]), 0);
  assert.equal(walkDistanceKm([[0.05, 51.65]]), 0);
  // 0.01 degrees of latitude is about 1.11 km.
  assert.ok(Math.abs(walkDistanceKm([[0.05, 51.65], [0.05, 51.66]]) - 1.112) < 0.005);
  // A bend costs the extra leg.
  const bent = walkDistanceKm([[0.05, 51.65], [0.05, 51.66], [0.06, 51.66]]);
  assert.ok(bent > walkDistanceKm([[0.05, 51.65], [0.06, 51.66]]));
});

test("walking time uses the app's own walking pace (5 km an hour)", () => {
  assert.equal(walkMinutes(5), 60);
  assert.equal(walkMinutes(1.14), 14);
  assert.equal(walkMinutes(0.01), 1, "a walk is never zero minutes");
  assert.equal(walkMinutes(0), 0);
  // The same pace as the app's walking-distance slider: N minutes covers walkingDistanceToMetres(N).
  assert.equal(walkMinutes(RULES.walkingDistanceToMetres(30) / 1000), 30);
});

test("a walk's length and time read as one line", () => {
  assert.equal(formatWalkSummary(3.5), "3.5 km · 42 min");
  assert.equal(formatWalkSummary(1.14), "1.1 km · 14 min");
});

// --- Every stop is real --------------------------------------------------------------------------------

const LANDMARK_FILES = fs.readdirSync(path.join(ROOT, "data")).filter((name) => /^local-landmarks-.*\.geojson$/.test(name));
const LANDMARKS = new Map();
for (const file of LANDMARK_FILES) {
  for (const feature of JSON.parse(fs.readFileSync(path.join(ROOT, "data", file), "utf8")).features) {
    if (feature.geometry && feature.geometry.type === "Point") LANDMARKS.set(feature.properties.id, feature);
  }
}
const FOLKLORE = JSON.parse(fs.readFileSync(path.join(ROOT, "data/epping_forest_folklore_locations.json"), "utf8")).locations;
const folkloreRecord = (key) => FOLKLORE.find((record) => record.id === key || record.name === key);
const folkloreText = (record) => [record.folklore_summary, record.story, record.summary, record.historic_context].filter(Boolean).join(" ");
const folkloreCoordinates = (record) => ({
  lat: record.coordinates.lat ?? record.coordinates.latitude,
  lon: record.coordinates.lng ?? record.coordinates.longitude ?? record.coordinates.lon,
});
const STOP_TOLERANCE_METRES = 5;

function dataRecord(stop) {
  if (stop.ref) {
    const feature = LANDMARKS.get(stop.ref);
    assert.ok(feature, `${stop.name}: no landmark ${stop.ref} in data/local-landmarks-*.geojson`);
    return {
      name: feature.properties.name,
      address: feature.properties.address,
      lat: feature.geometry.coordinates[1],
      lon: feature.geometry.coordinates[0],
      text: "",
    };
  }
  const record = folkloreRecord(stop.folkloreId);
  assert.ok(record, `${stop.name}: no folklore record "${stop.folkloreId}"`);
  return { name: record.name, address: record.address, ...folkloreCoordinates(record), text: folkloreText(record), record };
}

test("every stop is a real place in data/**, by name and by coordinates", () => {
  for (const walk of DOC.walks) {
    for (const stop of walk.stops) {
      assert.ok(stop.ref || stop.folkloreId, `${walk.id}: ${stop.name} names no data record`);
      const found = dataRecord(stop);
      assert.equal(stop.dataName || stop.name, found.name, `${walk.id}: ${stop.name} does not match its record's name`);
      assert.ok(metres(stop, found) <= STOP_TOLERANCE_METRES, `${walk.id}: ${stop.name} is ${Math.round(metres(stop, found))} m from its record`);
      if (stop.address) assert.equal(stop.address, found.address, `${walk.id}: ${stop.name} address`);
    }
  }
});

test("every stated fact is the data's own wording", () => {
  for (const walk of DOC.walks) {
    for (const stop of walk.stops.filter((s) => s.fact)) {
      const { text } = dataRecord(stop);
      assert.ok(text.includes(stop.fact), `${walk.id}: the fact for ${stop.name} is not in its data record`);
    }
  }
});

test("a stop with an approximate location in the data says so, and traditions say it in the set words", () => {
  for (const walk of DOC.walks) {
    for (const stop of walk.stops.filter((s) => s.folkloreId)) {
      const { record } = dataRecord(stop);
      const accuracy = String(record.coordinates.accuracy || "");
      if (/approx|rough|forest-wide/i.test(accuracy)) {
        assert.ok(stop.locationNote, `${walk.id}: ${stop.name} is approximate in the data but not labelled`);
      }
      if (stop.kind === "tradition") assert.equal(stop.locationNote, TRADITION_LABEL);
      if (/^folklore \/|ghost story/i.test(record.type || "")) {
        assert.equal(stop.kind, "tradition", `${walk.id}: ${stop.name} is folklore in the data and must be a tradition stop`);
      }
    }
  }
});

test("the pub crawls visit real pubs and a real station", () => {
  const places = new Map(loadPlaces(RULES, ROOT).map((place) => [place.id, place]));
  const crawls = DOC.walks.filter((walk) => walk.tag === "pubs");
  assert.deepEqual([...new Set(crawls.map((walk) => walk.town))].sort(), ["buckhurst-hill", "chingford", "epping", "loughton"]);
  for (const walk of crawls) {
    // The Loughton pub trail is a round trip: it ends at the station it started from.
    const loop = walk.stops.length > 2 && walk.stops[walk.stops.length - 1].ref === walk.stops[0].ref;
    const [station, ...pubs] = loop ? walk.stops.slice(0, -1) : walk.stops;
    assert.equal(LANDMARKS.get(station.ref).properties.category, "station", `${walk.id} starts at a station`);
    assert.ok(pubs.length >= 3 && pubs.length <= (loop ? 6 : 4), `${walk.id} has ${pubs.length} pubs`);
    for (const pub of pubs) {
      const place = places.get(pub.ref);
      assert.ok(place, `${pub.name} is not on the map`);
      // The Robin Hood is mapped as a restaurant in our data (reported for the data-curator); the owner's trail names it as a pub.
      if (pub.ref !== "way/884703062") assert.equal(RULES.placeLabelFilterKey(place), "pubs", `${pub.name} is not a pub in the app's own classification`);
      assert.ok(metres(pub, station) <= (loop ? 2600 : 1200), `${pub.name} is more than 1.2 km from the station`);
    }
  }
});

test("the Boudica walk calls the Boudica link a legend", () => {
  const walk = walkById(DOC, "boudica-and-the-hillforts");
  assert.match(walk.note, /legend/i);
  const ambresbury = walk.stops.find((stop) => stop.name === "Ambresbury Banks");
  assert.match(ambresbury.fact, /legend/i);
  assert.match(ambresbury.fact, /no supporting evidence/);
});

// --- Coins stay out of public pages ---------------------------------------------------------------------

test("coins are in the file for the app, and the public accessor leaves them out", () => {
  const walks = loadWalks(ROOT);
  for (const walk of walks) {
    assert.deepEqual(Object.keys(walk.coins).sort(), ["completion", "perStop"], `${walk.id} keeps its coins in the file`);
    const before = JSON.stringify(walk);
    const shown = publicWalk(walk);
    assert.equal(JSON.stringify(walk), before, "publicWalk does not change the walk");
    assert.equal("coins" in shown, false);
    assert.doesNotMatch(JSON.stringify(shown), /coin/i, `${walk.id} leaks coins to a public page`);
    assert.equal(shown.stops.length, walk.stops.length);
    assert.equal(shown.title, walk.title);
    assert.deepEqual(shown.route, walk.route);
  }
});

test("the public accessor strips coins wherever they sit", () => {
  const shown = publicWalk({ id: "x", coins: { perStop: 1 }, stops: [{ name: "a", coins: 5 }] });
  assert.deepEqual(shown, { id: "x", stops: [{ name: "a" }] });
});

// --- Routes ---------------------------------------------------------------------------------------------

test("every route starts at the first stop, ends at the last and passes every stop", () => {
  for (const walk of DOC.walks) {
    const route = walk.route.map(([lon, lat]) => ({ lat, lon }));
    assert.ok(metres(route[0], walk.stops[0]) <= STOP_TOLERANCE_METRES, `${walk.id} starts away from its first stop`);
    assert.ok(metres(route[route.length - 1], walk.stops[walk.stops.length - 1]) <= STOP_TOLERANCE_METRES, `${walk.id} ends away from its last stop`);
    for (const stop of walk.stops) {
      assert.ok(route.some((point) => metres(point, stop) <= STOP_TOLERANCE_METRES), `${walk.id} misses ${stop.name}`);
    }
  }
});

test("a walk's km is its route's length, and a route is never shorter than the straight line", () => {
  for (const walk of DOC.walks) {
    assert.ok(Math.abs(walk.km - walkDistanceKm(walk.route)) <= 0.01, `${walk.id}: km ${walk.km} does not match its route`);
    const straight = walk.stops.slice(1).reduce((sum, stop, i) => sum + metres(walk.stops[i], stop), 0) / 1000;
    assert.ok(walk.km >= straight - 0.02, `${walk.id}: route shorter than the straight line`);
    assert.ok(walk.km <= straight * 2, `${walk.id}: route more than twice the straight line`);
  }
});

test("no walk is longer than a two-hour outing, and the Haunted forest stays on the High Beach side", () => {
  for (const walk of DOC.walks) {
    assert.ok(walkMinutes(walk.km) <= 120, `${walk.id} is ${walk.km} km (${walkMinutes(walk.km)} min)`);
  }
  const names = (id) => walkById(DOC, id).stops.map((stop) => stop.name);
  assert.ok(!names("haunted-forest").includes("Connaught Water"), "Connaught Water is a long leg from Wake Arms");
  assert.equal(names("haunted-forest").at(-1), "Wake Arms");
  assert.ok(names("royal-hunting-forest").includes("Connaught Water"), "the royal walk keeps Connaught Water");
});

test("the Loughton pub crawl comes out at about 1.14 km", () => {
  const crawl = walkById(DOC, "loughton-pub-crawl");
  assert.ok(Math.abs(crawl.km - 1.14) <= 0.05, `got ${crawl.km} km`);
  assert.equal(crawl.routeQuality, undefined);
});

test("a route that had to cut a corner says it is approximate", () => {
  for (const walk of DOC.walks) {
    assert.ok(walk.routeQuality === undefined || walk.routeQuality === "straight-leg");
  }
});

test("the file is the stable format and regenerating the routes leaves it unchanged", () => {
  assert.equal(serializeWalks(DOC), FILE_TEXT, "serializeWalks reproduces the file");
  const regenerated = computeWalkRoutes(clone(DOC), loadNetwork(ROOT));
  assert.equal(serializeWalks(regenerated), FILE_TEXT, "node scripts/compute-walk-routes.js changes nothing");
});

// A small network: a road north from A, then east to B. C is off the network entirely.
const NETWORK_ROADS = {
  features: [{
    type: "Feature",
    properties: { highway: "residential" },
    geometry: { type: "LineString", coordinates: [[0.05, 51.65], [0.05, 51.652], [0.052, 51.652]] },
  }],
};
const NETWORK_PATHS = { features: [] };
const stopAt = (name, lon, lat) => ({ name, lon, lat });

test("a route follows the roads between two stops", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const walk = { stops: [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652)] };
  const { route, km, routeQuality } = routeWalk(walk, network);
  assert.equal(routeQuality, undefined);
  assert.deepEqual(route[0], [0.05, 51.65]);
  assert.deepEqual(route[route.length - 1], [0.052, 51.652]);
  assert.ok(route.some(([lon, lat]) => lon === 0.05 && lat === 51.652), "goes round the corner");
  const straightKm = metres(walk.stops[0], walk.stops[1]) / 1000;
  assert.ok(km > straightKm + 0.05, "longer than the straight line, because it follows the road");
});

test("a leg with no walk on the network falls back to a straight line and says so", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const walk = { stops: [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652), stopAt("C", 0.09, 51.7)] };
  const { route, km, routeQuality } = routeWalk(walk, network);
  assert.equal(routeQuality, "straight-leg");
  assert.deepEqual(route[route.length - 1], [0.09, 51.7]);
  assert.deepEqual(route[route.length - 2], [0.052, 51.652], "the straight leg runs from B to C");
  assert.ok(km > 0);
});

test("recomputing routes drops a stale straight-leg flag and is repeatable", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const doc = {
    version: 1,
    walks: [{ id: "w", routeQuality: "straight-leg", stops: [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652)] }],
  };
  const once = computeWalkRoutes(doc, network);
  assert.equal("routeQuality" in once.walks[0], false);
  assert.deepEqual(computeWalkRoutes(once, network), once);
});
