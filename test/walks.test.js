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
  routePieces,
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
const { loadNetwork, buildNetwork, routeWalk, computeWalkRoutes, makeConnectorBlocked, toWorld } = require("../scripts/compute-walk-routes.js");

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
  ["a route gap that is not after the first point", "loughton-pub-crawl", (w) => { w.routeGaps = [0]; }, /routeGaps must be/],
  ["route gaps out of order", "loughton-pub-crawl", (w) => { w.routeGaps = [5, 3]; }, /routeGaps must be/],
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
  assert.throws(() => validateWalks(mutated("loughton-pub-crawl", (walk) => { Object.assign(walk.start, { lon: 0.0, lat: 51.74 }); Object.assign(walk.stops[0], { lon: 0.0, lat: 51.74 }); }), OPTIONS), /starts in waltham-abbey, not loughton/);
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

// The veteran tree register by record number: a tree stop (stop.tree) names its tree there.
const REGISTER = new Map();
for (const file of fs.readdirSync(path.join(ROOT, "data/trees")).filter((name) => /^chunk-.*\.json$/.test(name))) {
  for (const tree of JSON.parse(fs.readFileSync(path.join(ROOT, "data/trees", file), "utf8")).trees) REGISTER.set(tree.recordNumber, tree);
}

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
      assert.ok(stop.ref || stop.folkloreId || stop.tree, `${walk.id}: ${stop.name} names no data record`);
      if (stop.tree) continue; // checked against the register below
      const found = dataRecord(stop);
      assert.equal(stop.dataName || stop.name, found.name, `${walk.id}: ${stop.name} does not match its record's name`);
      assert.ok(metres(stop, found) <= STOP_TOLERANCE_METRES, `${walk.id}: ${stop.name} is ${Math.round(metres(stop, found))} m from its record`);
      if (stop.address) assert.equal(stop.address, found.address, `${walk.id}: ${stop.name} address`);
    }
  }
});

test("every stated fact is the data's own wording", () => {
  for (const walk of DOC.walks) {
    for (const stop of walk.stops.filter((s) => s.fact && !s.tree)) {
      const { text } = dataRecord(stop);
      assert.ok(text.includes(stop.fact), `${walk.id}: the fact for ${stop.name} is not in its data record`);
    }
  }
});

test("every tree stop is a tagged, living register tree, at its recorded spot, with its tag in its name", () => {
  const stops = DOC.walks.flatMap((walk) => walk.stops).filter((stop) => stop.tree);
  assert.ok(stops.length >= 8);
  for (const stop of stops) {
    const tree = REGISTER.get(stop.tree);
    assert.ok(tree, `${stop.name}: no register record ${stop.tree}`);
    assert.ok(Number(tree.tagNumber) > 0, `${stop.name} has no tag`);
    assert.doesNotMatch(`${tree.status} ${tree.comments || ""}`, /dead|lost|fallen|felled/i, stop.name);
    assert.ok(stop.name.endsWith(`tag ${tree.tagNumber}`), `${stop.name} does not show tag ${tree.tagNumber}`);
    const at = { lat: tree.location.wgs84.latitude, lon: tree.location.wgs84.longitude };
    assert.ok(metres(stop, at) <= STOP_TOLERANCE_METRES, `${stop.name} is away from its tree`);
    assert.ok(stop.fact.includes(`${tree.girthMetres} m round`), `${stop.name}: the fact does not give the recorded girth`);
  }
});

// The comparisons a tree stop's fact may make, recomputed from the register (living, tagged trees of the same species).
test("every comparison in a tree stop's fact holds in the register", () => {
  const living = [...REGISTER.values()].filter((tree) => Number(tree.tagNumber) > 0 && !/dead|lost|fallen|felled/i.test(tree.status || ""));
  const WORDS = { "widest": 0, "third widest": 2, "fifth widest": 4 };
  let checked = 0;
  for (const stop of DOC.walks.flatMap((walk) => walk.stops).filter((s) => s.tree)) {
    const tree = REGISTER.get(stop.tree);
    const peers = living.filter((other) => other.commonName === tree.commonName);
    const wider = peers.filter((other) => other.girthMetres > tree.girthMetres).length;
    const median = peers.map((other) => other.girthMetres).sort((a, b) => a - b)[Math.floor(peers.length / 2)];
    const rank = /the (widest|third widest|fifth widest) tagged/.exec(stop.fact);
    if (rank) { assert.equal(wider, WORDS[rank[1]], stop.name); checked += 1; }
    if (stop.fact.includes("Only six tagged")) { assert.equal(wider, 6, stop.name); checked += 1; }
    if (stop.fact.includes("20 widest")) { assert.ok(wider < 20, stop.name); checked += 1; }
    const times = /more than (twice|two and a half times) the girth/.exec(stop.fact);
    if (times) { assert.ok(tree.girthMetres > median * (times[1] === "twice" ? 2 : 2.5), stop.name); checked += 1; }
  }
  assert.equal(checked, 7);
});

test("the veteran tree walk comes back to its start without listing it twice", () => {
  const walk = walkById(DOC, "veteran-tree-walk");
  const [first] = walk.stops;
  assert.equal(walk.stops.filter((stop) => metres(stop, first) < 75).length, 1, "no second stop on the start, which a phone would tick on leaving it");
  const end = walk.route.at(-1);
  assert.ok(metres(first, { lon: end[0], lat: end[1] }) <= STOP_TOLERANCE_METRES, "the route leads back to the car park");
});

test("a looping walk is routed back to its first stop", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const stops = [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652)];
  const there = routeWalk({ stops }, network);
  const round = routeWalk({ loop: true, stops }, network);
  assert.deepEqual(round.route.at(-1), [0.05, 51.65]);
  assert.ok(Math.abs(round.km - there.km * 2) <= 0.01, `${round.km} km is there and back`);
});

test("validation rejects the same tree as two stops", () => {
  assert.throws(() => validateWalks(mutated("veteran-tree-walk", (w) => { w.stops[2].tree = w.stops[1].tree; }), OPTIONS), /only once/);
  assert.throws(() => validateWalks(mutated("veteran-tree-walk", (w) => { w.stops[1].tree = "4694"; }), OPTIONS), /record number/);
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
  for (const walk of DOC.walks.filter((entry) => entry.route)) {
    const route = walk.route.map(([lon, lat]) => ({ lat, lon }));
    assert.ok(metres(route[0], walk.stops[0]) <= STOP_TOLERANCE_METRES, `${walk.id} starts away from its first stop`);
    const finish = walk.loop ? walk.stops[0] : walk.stops[walk.stops.length - 1];
    assert.ok(metres(route[route.length - 1], finish) <= STOP_TOLERANCE_METRES, `${walk.id} ends away from its finish`);
    for (const stop of walk.stops) {
      assert.ok(route.some((point) => metres(point, stop) <= STOP_TOLERANCE_METRES), `${walk.id} misses ${stop.name}`);
    }
  }
});

test("a walk's km is its route's length, and a route is never shorter than the straight line", () => {
  for (const walk of DOC.walks.filter((entry) => entry.route)) {
    const drawnKm = routePieces(walk.route, walk.routeGaps).reduce((sum, piece) => sum + walkDistanceKm(piece), 0);
    assert.ok(Math.abs(walk.km - drawnKm) <= 0.01, `${walk.id}: km ${walk.km} does not match its drawn route`);
    if (walk.routeGaps) continue; // a gap is a leg left undrawn, so the length is no longer comparable with every leg
    const legs = walk.loop ? [...walk.stops, walk.stops[0]] : walk.stops;
    const straight = legs.slice(1).reduce((sum, stop, i) => sum + metres(legs[i], stop), 0) / 1000;
    assert.ok(walk.km >= straight - 0.02, `${walk.id}: route shorter than the straight line`);
    assert.ok(walk.km <= straight * 2, `${walk.id}: route more than twice the straight line`);
  }
});

test("no walk is longer than a two-hour outing, and the Haunted forest stays on the High Beach side", () => {
  for (const walk of DOC.walks.filter((entry) => entry.route)) {
    assert.ok(walkMinutes(walk.km) <= 120, `${walk.id} is ${walk.km} km (${walkMinutes(walk.km)} min)`);
  }
  const names = (id) => walkById(DOC, id).stops.map((stop) => stop.name);
  assert.ok(!names("haunted-forest").includes("Connaught Water"), "Connaught Water is a long leg from Wake Arms");
  assert.equal(names("haunted-forest").at(-1), "Wake Arms");
  assert.ok(names("royal-hunting-forest").includes("Connaught Water"), "the royal walk keeps Connaught Water");
});

test("the Loughton pub crawl comes out at about 1.2 km, with no leg left undrawn", () => {
  const crawl = walkById(DOC, "loughton-pub-crawl");
  assert.ok(Math.abs(crawl.km - 1.2) <= 0.05, `got ${crawl.km} km`);
  assert.equal(crawl.routeGaps, undefined);
});

// The roads and paths the app routes on, as segments, and whether a drawn segment lies along one of them.
let mappedWayCache = null;
function onMappedWay(a, b) {
  if (!mappedWayCache) {
    mappedWayCache = [];
    for (const file of ["data/local-roads.geojson", "data/local-paths.geojson"]) {
      for (const feature of JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8")).features) {
        const geometry = feature.geometry;
        const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : [];
        for (const line of lines) for (let i = 1; i < line.length; i += 1) mappedWayCache.push([line[i - 1], line[i]]);
      }
    }
  }
  const distanceToEdge = ([lon, lat], [p, q]) => {
    const k = 111320 * Math.cos((lat * Math.PI) / 180);
    const [px, py, ax, ay, bx, by] = [lon * k, lat * 111320, p[0] * k, p[1] * 111320, q[0] * k, q[1] * 111320];
    const dx = bx - ax;
    const dy = by - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  };
  return mappedWayCache.some((edge) => [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]].every((point) => distanceToEdge(point, edge) < 0.6));
}

test("a walk never draws a made-up line: every long drawn segment lies along a mapped road or path", () => {
  for (const walk of DOC.walks.filter((entry) => entry.route)) {
    for (const piece of routePieces(walk.route, walk.routeGaps)) {
      for (let i = 1; i < piece.length; i += 1) {
        const [a, b] = [{ lon: piece[i - 1][0], lat: piece[i - 1][1] }, { lon: piece[i][0], lat: piece[i][1] }];
        if (metres(a, b) > 120) assert.ok(onMappedWay(piece[i - 1], piece[i]), `${walk.id}: a ${Math.round(metres(a, b))} m segment is not on any mapped road or path`);
      }
    }
  }
});

test("no walk's drawn route crosses a building unless that stretch is a mapped path", () => {
  const blocked = makeConnectorBlocked(JSON.parse(fs.readFileSync(path.join(ROOT, "data/local-environment-buildings.geojson"), "utf8")));
  for (const walk of DOC.walks.filter((entry) => entry.route)) {
    for (const piece of routePieces(walk.route, walk.routeGaps)) {
      for (let i = 1; i < piece.length; i += 1) {
        if (blocked(toWorld(piece[i - 1]), toWorld(piece[i]))) {
          assert.ok(onMappedWay(piece[i - 1], piece[i]), `${walk.id}: segment ${i} at ${piece[i - 1]} -> ${piece[i]} cuts through a building and is not a mapped path`);
        }
      }
    }
  }
});

test("in the generated file a walk with no route has no length, and a walk with gaps lists them as route indexes inside the route", () => {
  const unrouted = DOC.walks.filter((w) => !w.route && !w.routeKind);
  for (const walk of unrouted) {
    assert.equal(walk.km, undefined, `${walk.id}: no made-up length`);
    assert.equal(walk.routeGaps, undefined, `${walk.id}: no gaps without a route`);
  }
  for (const walk of DOC.walks.filter((w) => w.routeGaps)) {
    assert.ok(walk.route, `${walk.id}: gaps need a route`);
    assert.equal(routePieces(walk.route, walk.routeGaps).length >= 1, true, `${walk.id}: something is still drawn`);
  }
});

test("routePieces breaks the route at each gap, for a mid-route gap and an end gap alike", () => {
  const route = [[0, 51], [0.001, 51], [0.002, 51], [0.003, 51], [0.004, 51]];
  assert.deepEqual(routePieces(route, [2]), [route.slice(0, 2), route.slice(2)], "a leg left undrawn in the middle");
  assert.deepEqual(routePieces(route, [4]), [route.slice(0, 4)], "an end gap leaves a lone point, which draws nothing");
  assert.deepEqual(routePieces(route, undefined), [route]);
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

test("a leg with no walk on the network is left undrawn, never a straight line, and is not counted in the km", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const walk = { stops: [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652), stopAt("C", 0.09, 51.7)] };
  const { route, routeGaps, km } = routeWalk(walk, network);
  assert.deepEqual(route[route.length - 1], [0.09, 51.7]);
  assert.deepEqual(route[route.length - 2], [0.052, 51.652], "the route jumps from B to C");
  assert.deepEqual(routeGaps, [route.length - 1], "the jump to C is a gap");
  assert.ok(routePieces(route, routeGaps).every((piece) => !piece.some(([lon]) => lon === 0.09)), "no drawn piece reaches C");
  const roadOnlyKm = walkDistanceKm(route.slice(0, -1));
  assert.equal(km, Number(roadOnlyKm.toFixed(2)), "km is the drawn road only");
});

test("a walk whose every leg has no walk has no route and no km", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const walk = { stops: [stopAt("C", 0.09, 51.7), stopAt("D", 0.1, 51.71)] };
  const result = routeWalk(walk, network);
  assert.equal(result.route, undefined);
  assert.equal(result.km, undefined);
  const doc = computeWalkRoutes({ version: 1, walks: [{ id: "w", route: [[0.09, 51.7], [0.1, 51.71]], km: 1, stops: walk.stops }] }, network);
  assert.equal("route" in doc.walks[0], false, "a stale route is dropped too");
  assert.equal("km" in doc.walks[0], false);
});

test("recomputing routes drops stale gaps and is repeatable", () => {
  const network = buildNetwork(NETWORK_ROADS, NETWORK_PATHS);
  const doc = {
    version: 1,
    walks: [{ id: "w", routeGaps: [3], stops: [stopAt("A", 0.05, 51.65), stopAt("B", 0.052, 51.652)] }],
  };
  const once = computeWalkRoutes(doc, network);
  assert.equal("routeGaps" in once.walks[0], false);
  assert.deepEqual(computeWalkRoutes(once, network), once);
});

// A house sits between a stop and the road: its connector must not go through it. A second road runs past the far side.
const HOUSE = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[0.0498, 51.6498], [0.0502, 51.6498], [0.0502, 51.6502], [0.0498, 51.6502], [0.0498, 51.6498]]] } }] };
const NEARBY_ROADS = {
  features: [
    { type: "Feature", properties: { highway: "residential" }, geometry: { type: "LineString", coordinates: [[0.0505, 51.648], [0.0505, 51.652]] } },
    { type: "Feature", properties: { highway: "residential" }, geometry: { type: "LineString", coordinates: [[0.0495, 51.646], [0.0495, 51.6498], [0.0485, 51.6498]] } },
  ],
};

test("a connector across a house is refused and the route starts from the road that can be reached", () => {
  const blocked = makeConnectorBlocked(HOUSE);
  assert.equal(blocked(toWorld([0.0494, 51.65]), toWorld([0.0506, 51.65])), true, "straight through the house");
  assert.equal(blocked(toWorld([0.0498, 51.65]), toWorld([0.0494, 51.65])), false, "a stop at its own wall is not held against it");
  assert.equal(blocked(toWorld([0.0499, 51.65]), toWorld([0.0494, 51.65])), false, "a stop inside the house leaves it");
  // A stop inside its own house is exempt, so the walk starts outside it: the nearest road (east) is across the house, a
  // longer road (west, joined by a road along the south) is reachable. Only the guard sends the route the long way round.
  const road = (coordinates) => ({ type: "Feature", properties: { highway: "residential" }, geometry: { type: "LineString", coordinates } });
  const acrossRoads = { features: [road([[0.0504, 51.6485], [0.0504, 51.652]]), road([[0.0488, 51.6485], [0.0504, 51.6485]]), road([[0.0488, 51.6485], [0.0488, 51.652]])] };
  const walk = { stops: [stopAt("West of house", 0.0497, 51.65), stopAt("East road", 0.0504, 51.649)] };
  const open = routeWalk(walk, { ...buildNetwork(acrossRoads, NETWORK_PATHS), connectorBlocked: null });
  const guarded = routeWalk(walk, { ...buildNetwork(acrossRoads, NETWORK_PATHS), connectorBlocked: blocked });
  assert.ok(open.route, "without the guard it walks across anyway");
  assert.ok(guarded.route, "the walk still gets a route, starting from the road that can be reached");
  assert.notDeepEqual(guarded.route, open.route, "the guard changes the route");
  for (let i = 1; i < guarded.route.length; i += 1) {
    const [a, b] = [guarded.route[i - 1], guarded.route[i]];
    assert.equal(blocked(toWorld(a), toWorld(b)), false, `segment ${i} goes through the house`);
  }
  assert.ok(open.route.some((_, i) => i && blocked(toWorld(open.route[i - 1]), toWorld(open.route[i]))), "fixture: the unguarded route does cross the house");
});

test("a pin 0.1m outside its own building leaves it, but a walker 1.5m outside is not walked through it", () => {
  const blocked = makeConnectorBlocked(HOUSE);
  const [west] = HOUSE.features[0].geometry.coordinates[0].map(([lon]) => lon).sort((a, b) => a - b);
  const metre = 1 / (111320 * Math.cos(51.65 * Math.PI / 180));
  const east = toWorld([0.0510, 51.65]);
  assert.equal(blocked(toWorld([west - 0.1 * metre, 51.65]), east), false, "a pin 0.1m outside its own wall reaches the far side, as in the app");
  assert.equal(blocked(toWorld([west - 1.5 * metre, 51.65]), east), true, "a walker 1.5m outside is not routed through the house");
});

test("a stop whose only nearby road is behind a house has no route to it, rather than a line through the house", () => {
  const blocked = makeConnectorBlocked(HOUSE);
  const walk = { stops: [stopAt("Garden", 0.0494, 51.6501), stopAt("Far road", 0.0508, 51.651)] };
  const roads = { features: [NEARBY_ROADS.features[0]] };
  const guarded = routeWalk(walk, { ...buildNetwork(roads, NETWORK_PATHS), connectorBlocked: blocked });
  assert.equal(guarded.route, undefined);
  const open = routeWalk(walk, { ...buildNetwork(roads, NETWORK_PATHS), connectorBlocked: null });
  assert.ok(open.route, "without the guard the connector crosses the house");
});

test("every curated walk tells the reader it was generated by AI and to take care", () => {
  const walksLib = require("../js/walks.js");
  const { walks } = require("../data/walks.json");
  assert.ok(walks.length > 0);
  for (const walk of walks) {
    const credit = walksLib.trailCreditMarkup(walk, (text) => String(text));
    assert.match(credit, /Please take care: this walk was generated by AI/, `${walk.id} carries the care note`);
  }
});
