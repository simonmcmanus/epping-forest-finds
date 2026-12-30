"use strict";
// data/walks-trails.json: the official City of London trails with real route lines, and the start-marker-only walks.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const DOC = JSON.parse(fs.readFileSync(path.join(ROOT, "data/walks-trails.json"), "utf8"));
const TOWNS = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => t.slug);
const ICONS = require("../scripts/report/map-inventory.js").loadAppRules().ICON_PATHS;

test("every trail walk is well-formed: a start, a known town and icon, and credit for where its route comes from", () => {
  assert.ok(DOC.walks.length >= 30);
  const ids = new Set();
  for (const walk of DOC.walks) {
    assert.ok(!ids.has(walk.id), `${walk.id} is duplicated`);
    ids.add(walk.id);
    assert.ok(TOWNS.includes(walk.town), `${walk.id} town`);
    assert.equal(walk.towns[0], walk.town);
    assert.ok(walk.towns.every((slug) => TOWNS.includes(slug)));
    assert.ok(ICONS[walk.icon] && fs.existsSync(path.join(ROOT, ICONS[walk.icon])), `${walk.id} icon ${walk.icon}`);
    assert.ok(Number.isFinite(walk.start.lat) && Number.isFinite(walk.start.lon));
    assert.equal(walk.stops.length, 1, "a trail has its start as its one stop");
    assert.deepEqual([walk.coins.perStop, walk.coins.completion], [0, 0], "trails earn no coins");
    assert.ok(walk.attribution && walk.attribution.text && walk.attribution.sourceLinks.every((url) => /^https:\/\//.test(url)));
    assert.ok(["Easy", "Moderate", "Challenging"].includes(walk.difficulty));
  }
});

test("the ten official trails carry a real, simplified route line; the others show no route line and say so", () => {
  const official = DOC.walks.filter((w) => w.routeKind === "official");
  assert.equal(official.length, 10);
  for (const walk of official) {
    assert.ok(walk.route.length >= 20 && walk.route.length <= 150, `${walk.id}: ${walk.route.length} points`);
    assert.match(walk.attribution.text, /City of London Corporation/);
    assert.match(walk.attribution.text, /OpenStreetMap/);
  }
  for (const walk of DOC.walks.filter((w) => w.routeKind === "start-only")) {
    assert.equal(walk.route, undefined, `${walk.id} has no invented route`);
    assert.equal(walk.geometryStatus, "Route approximate / see source");
  }
  assert.ok(fs.statSync(path.join(ROOT, "data/walks-trails.json")).size < 80 * 1024, "the trails file stays small");
});

test("a trail with a route line is listed only under the towns that route enters", () => {
  const { townForPoint, loadTowns } = require("../scripts/lib/towns.js");
  const towns = loadTowns(ROOT);
  for (const walk of DOC.walks.filter((w) => w.route)) {
    const entered = new Set(walk.route.map(([lon, lat]) => (townForPoint(towns, lon, lat) || {}).slug));
    assert.deepEqual(walk.towns.slice(1).filter((slug) => !entered.has(slug)), [], walk.id);
  }
});

test("the four OpenStreetMap walks have a real route line, ODbL credit shown in the walk, and a sensible map frame", () => {
  const osm = DOC.walks.filter((w) => w.routeKind === "osm");
  assert.deepEqual(osm.map((w) => w.id).sort(), ["epping-forest-big-walk", "essex-way-epping-start", "london-loop-section-19", "london-loop-section-20"]);
  const { distanceMetres } = require("../scripts/report/map-inventory.js").loadAppRules();
  const walksLib = require("../js/walks.js");
  for (const walk of osm) {
    assert.ok(walk.route.length >= 50 && walk.route.length <= 400, `${walk.id}: ${walk.route.length} points`);
    assert.match(walk.attribution.text, /OpenStreetMap/);
    assert.match(walk.attribution.text, /ODbL/);
    assert.ok(walk.attribution.sourceLinks.some((url) => /^https:\/\/www\.openstreetmap\.org\/relation\/\d+$/.test(url)), `${walk.id} links its relation`);
    assert.ok(walk.towns.includes(walk.town));
    let metres = 0;
    for (let i = 1; i < walk.route.length; i += 1) {
      const [a, b] = [walk.route[i - 1], walk.route[i]];
      const step = distanceMetres(a[1], a[0], b[1], b[0]);
      assert.ok(step < 1500, `${walk.id} has no jump across the map`);
      metres += step;
    }
    assert.ok(metres / 1000 < 30, `${walk.id} stays within a town view`);
    const html = walksLib.trailWalkMarkup(walk, (text) => String(text));
    assert.match(html, /Route from OpenStreetMap, ODbL/, `${walk.id} shows the credit in the walk detail`);
  }
  const essex = osm.find((w) => w.id === "essex-way-epping-start");
  assert.match(essex.distanceText, /First 12 km/);
  assert.match(essex.distanceText, /130 km/);
});

test("replaced start-only entries are gone, and walks with publisher material link to it without copying it", () => {
  assert.equal(DOC.walks.filter((w) => w.id === "essex-way-epping-start" && w.routeKind === "start-only").length, 0);
  const withAssets = DOC.walks.filter((w) => w.sourceAssets);
  assert.ok(withAssets.length >= 15);
  const walksLib = require("../js/walks.js");
  for (const walk of withAssets) {
    for (const asset of walk.sourceAssets) {
      assert.match(asset.url, /^https:\/\//, `${walk.id} asset link`);
      assert.ok(["Publisher leaflet (PDF)", "Publisher guide (PDF)", "GPX download page"].includes(asset.label));
      assert.equal(asset.reuseStatus, "link-only");
      assert.ok(asset.kind);
    }
    const html = walksLib.trailWalkMarkup(walk, (text) => String(text));
    for (const asset of walk.sourceAssets) assert.ok(html.includes(`href="${asset.url}"`), `${walk.id} shows ${asset.label}`);
    assert.match(html, /class="sources-block"/, `${walk.id} lists its links in the shared Sources block`);
    assert.doesNotMatch(html, /walk-trail-assets|walk-trail-source/);
    assert.match(html, /Link only; owned by the publisher/);
  }
  const gpx = DOC.walks.find((w) => w.id === "trxo-epping-forest-from-chingford");
  assert.equal(gpx.sourceAssets[0].label, "GPX download page");
  assert.equal(JSON.stringify(DOC).includes(".gpx"), false, "no GPX file is copied in");
});

// Trails do not fit validateWalks (it wants two or more stops), so their own shape is checked here. Points outside the
// forest's SANITY_BOUNDS are deliberate for exactly these walks and no others.
const { SANITY_BOUNDS } = require("../scripts/lib/walks.js");
const inBounds = (lon, lat) => lon >= SANITY_BOUNDS.west && lon <= SANITY_BOUNDS.east && lat >= SANITY_BOUNDS.south && lat <= SANITY_BOUNDS.north;
const DISTANT_STARTS = new Set(["roydon-country-walk", "sheering-country-walk", "moreton-magdalen-laver-country-walk", "ongar-to-moreton-country-walk", "greensted-country-walk"]);
const LONG_ROUTES = new Set(["essex-way-epping-start", "london-loop-section-20"]);

test("every trail has valid coordinates, a route that starts at its start, and clean https links; only the listed walks leave the forest's bounds", () => {
  for (const walk of DOC.walks) {
    const { lon, lat } = walk.start;
    assert.equal(inBounds(lon, lat) || DISTANT_STARTS.has(walk.id), true, `${walk.id}: start (${lat}, ${lon}) is outside the forest and not a listed distant start`);
    if (DISTANT_STARTS.has(walk.id)) assert.equal(inBounds(lon, lat), false, `${walk.id} is listed as distant but is inside the forest`);
    assert.deepEqual([walk.stops[0].lon, walk.stops[0].lat], [lon, lat], `${walk.id}: its one stop is its start`);
    if (walk.route) {
      assert.ok(walk.route.length >= 2, `${walk.id} route`);
      for (const [rlon, rlat] of walk.route) assert.ok(Number.isFinite(rlon) && Number.isFinite(rlat), `${walk.id}: route point is a number`);
      if (walk.routeKind === "official") assert.ok(Math.abs(walk.route[0][0] - lon) < 0.001 && Math.abs(walk.route[0][1] - lat) < 0.001, `${walk.id}: the route begins at the start`);
      const outside = walk.route.filter(([rlon, rlat]) => !inBounds(rlon, rlat)).length;
      if (!LONG_ROUTES.has(walk.id)) assert.equal(outside, 0, `${walk.id}: ${outside} route points outside the forest`);
    }
    const urls = [...walk.attribution.sourceLinks, ...(walk.sourceAssets || []).map((a) => a.url)];
    for (const url of urls) {
      assert.doesNotThrow(() => new URL(url), `${walk.id}: ${url} is a URL`);
      assert.match(url, /^https:\/\//);
      assert.doesNotMatch(url, /-p\d+[A-Za-z]/, `${walk.id}: ${url} has junk after its product id`);
    }
  }
});

test("no two trail walks point at the same publisher page, and every Visit Epping Forest link ends in a clean product id", () => {
  const owner = new Map();
  for (const walk of DOC.walks) {
    for (const url of walk.attribution.sourceLinks) {
      if (!/visiteppingforest\.org\/things-to-do\//.test(url)) continue;
      const product = /-(p\d+)$/.exec(url);
      assert.ok(product, `${walk.id}: ${url} ends in a product id and nothing else`);
      assert.ok(!owner.has(product[1]) || owner.get(product[1]) === walk.id, `${walk.id} and ${owner.get(product[1])} both link ${product[1]}: one of them points at the wrong page`);
      owner.set(product[1], walk.id);
    }
  }
});

test("every walk shows its own responsive badge images and keeps them offline", () => {
  const CLASSIC = JSON.parse(fs.readFileSync(path.join(ROOT, "data/walks.json"), "utf8")).walks;
  for (const walk of [...DOC.walks, ...CLASSIC]) {
    assert.equal(walk.icon, `walk-badge-${walk.id}`, `${walk.id} uses its badge icon`);
    assert.equal(ICONS[walk.icon], `data/icons/walk-badges/${walk.id}.png`, `${walk.id} badge is registered`);
    assert.ok(fs.existsSync(path.join(ROOT, "data/icons/walk-badges", `${walk.id}.png`)), `${walk.id} badge file exists`);
    for (const size of [96, 192, 384]) {
      const file = `${walk.id}-${size}.png`;
      assert.ok(fs.existsSync(path.join(ROOT, "data/icons/walk-badges", file)), `${file} exists`);
    }
  }
});

test("validateWalks checks the trails file too: the shipped trails pass, and each kind of broken trail is named", () => {
  const { validateWalks } = require("../scripts/lib/walks.js");
  const RULES = require("../scripts/report/map-inventory.js").loadAppRules();
  const { loadTowns } = require("../scripts/lib/towns.js");
  const options = { trails: true, towns: loadTowns(ROOT), iconExists: (name) => Boolean(RULES.ICON_PATHS[name]) && fs.existsSync(path.join(ROOT, RULES.ICON_PATHS[name])) };
  assert.doesNotThrow(() => validateWalks(JSON.parse(JSON.stringify(DOC)), options));
  const broken = (id, change) => { const doc = JSON.parse(JSON.stringify(DOC)); change(doc.walks.find((w) => w.id === id), doc); return doc; };
  const start = DOC.walks.find((w) => w.routeKind === "start-only").id;
  const official = DOC.walks.find((w) => w.routeKind === "official").id;
  assert.throws(() => validateWalks(broken(start, (w) => { w.routeKind = "gps"; }), options), /routeKind/);
  assert.throws(() => validateWalks(broken(start, (w) => { w.attribution.sourceLinks = ["http://example.com/x"]; }), options), /https/);
  assert.throws(() => validateWalks(broken(start, (w) => { delete w.attribution; }), options), /attribution/);
  assert.throws(() => validateWalks(broken(start, (w) => { w.route = [[0, 51.7], [0.01, 51.7]]; }), options), /start-only/);
  assert.throws(() => validateWalks(broken(official, (w) => { w.route[3] = [10, 10]; }), options), /route must be/);
  assert.throws(() => validateWalks(broken(start, (w) => { w.coins = { perStop: 1, completion: 0 }; }), options), /earn no coins/);
  assert.throws(() => validateWalks(broken(start, (w) => { w.stops.push({ ...w.stops[0] }); }), options), /one stop/);
  const twice = broken(start, (w, doc) => { const other = doc.walks.find((x) => x.id !== w.id && x.routeKind === "start-only"); other.attribution.sourceLinks = w.attribution.sourceLinks.slice(); });
  assert.throws(() => validateWalks(twice, options), /same source page/);
});

test("the OpenStreetMap route importer can be required without running, and joins a single LineString as well as a MultiLineString", () => {
  const before = fs.readFileSync(path.join(ROOT, "data/walks-trails.json"), "utf8");
  const { routeLineFor } = require("../scripts/import-osm-walk-routes.js");
  assert.equal(fs.readFileSync(path.join(ROOT, "data/walks-trails.json"), "utf8"), before, "requiring it writes nothing");
  const single = [[0.1, 51.7], [0.11, 51.7], [0.12, 51.7]];
  assert.deepEqual(routeLineFor("london-loop-section-19", { type: "LineString", coordinates: single }), single);
  const long = [[0.1, 51.7], [0.2, 51.7], [0.3, 51.7]];
  assert.deepEqual(routeLineFor("essex-way-epping-start", { type: "LineString", coordinates: long }).length >= 2, true, "the Essex Way clip works on a LineString");
  assert.deepEqual(routeLineFor("essex-way-epping-start", { type: "MultiLineString", coordinates: [[[0.1, 51.7], [0.11, 51.7]], long] })[0], [0.1, 51.7]);
  const joined = routeLineFor("london-loop-section-19", { type: "MultiLineString", coordinates: [[[0.1, 51.7], [0.11, 51.7]], [[0.12, 51.7], [0.11, 51.7]]] });
  assert.equal(joined.length, 4, "the members are chained into one line");
  assert.throws(() => routeLineFor("london-loop-section-19", { type: "Point", coordinates: [0, 51] }), /LineString/);
});

test("walk page: no technical blob above the stops; the credit and Sources come last in the panel", () => {
  const walksLib = require("../js/walks.js");
  const esc = (text) => String(text);
  const walk = DOC.walks.find((w) => w.id === "epping-forest-big-walk") || DOC.walks.find((w) => w.routeKind === "osm");
  const html = walksLib.walkDetailMarkup({
    walk, progress: { status: "not-started", reached: [], count: 0, total: walk.stops.length }, summary: "", stats: [],
    checkpointsHtml: '<section class="walk-checkpoints">CHECKPOINTS</section>', nearbyHtml: '<section class="nearby">NEARBY</section>', partOfHtml: '<section class="part-of">PARTOF</section>',
  }, esc);
  assert.doesNotMatch(html, /Starts at/);
  assert.doesNotMatch(html, /walk-trail-start|walk-trail-status/);
  assert.doesNotMatch(html, /Route from OpenStreetMap \(ODbL\), simplified/);
  const credit = html.indexOf(walk.attribution.text);
  const sources = html.indexOf('class="sources-block"');
  assert.ok(credit > html.indexOf("PARTOF"), "the OSM credit sits after every other section");
  assert.ok(sources > html.indexOf("PARTOF") && sources > html.indexOf("NEARBY") && sources > html.indexOf("CHECKPOINTS"), "Sources sit after every other section");
  assert.equal(html.slice(sources).includes("PARTOF"), false, "nothing follows Sources");
});

// Runs the app's loader (js/loader.js) with a walks file that has no walk in it and no trail file, and counts the reads.
async function trailReadsWithAnEmptyWalkList(walks) {
  const vm = require("node:vm");
  let trailReads = 0;
  const context = vm.createContext({
    console,
    // No request is timed out, and only the walks files ever answer: the rest of the load stays in flight.
    setTimeout: () => 0,
    clearTimeout: () => {},
    navigator: { maxTouchPoints: 0, userAgent: "node" },
    window: { addEventListener: () => {}, location: { pathname: "/nearby" } },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    state: { overviewFilters: [], landmarks: [], trees: [] },
    WALKS_URL: "data/walks.json",
    WALK_TRAILS_URL: "data/walks-trails.json",
    fetch: (url) => new Promise((resolve) => {
      if (url === "data/walks-trails.json") {
        trailReads += 1;
        // Answered on a later turn of the event loop, and no longer answered once a loop is plain.
        if (trailReads < 20) setImmediate(() => resolve({ ok: false }));
      } else if (url === "data/walks.json") {
        setImmediate(() => resolve({ ok: true, json: async () => ({ walks }) }));
      }
    }),
  });
  for (const file of ["js/walks.js", "js/loader.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  // Everything the walks path calls outside these two files does nothing here.
  for (const name of ["refreshOpenSearchResults", "requestDraw", "notifyInteractiveDataChange", "walkLinkPending", "launchRouteStillToApply", "walkIdFromPath"]) {
    context[name] = () => false;
  }
  context.WALKS_FILTER_KEY = "walks";
  context.TREE_URL = context.TREE_ENRICHED_URL = context.TREE_CHUNK_INDEX_URL = context.NAMED_TREES_URL = context.TOWNS_URL = "data/unanswered.json";
  // The walks start before anything this context leaves undefined further down loadMapData.
  vm.runInContext("loadMapData().catch(() => {})", context);
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  return trailReads;
}

test("a walks file with no usable walk and no trail file is read again once, not over and over", async () => {
  for (const walks of [[], [{ id: "broken" }]]) {
    const trailReads = await trailReadsWithAnEmptyWalkList(walks);
    assert.equal(trailReads, 2, `the first read and one retry for ${JSON.stringify(walks)}`);
  }
});
