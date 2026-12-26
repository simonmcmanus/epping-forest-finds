#!/usr/bin/env node
"use strict";

/**
 * Everything the homepage's scroll story quotes or draws, from the real data: the figures in its cards (written into
 * index.html) and the files its 3D forest reads once it starts, in assets/home/story/:
 *   grid.json   the places, veteran trees (also by type and by estimated age) and water in a compact grid, for the signs
 *   towns.json  each town's places by filter group, and its public and protected trees, for the filters' figures of a town
 *   walks.json  each walk's name, length, start, route (to within 3 m), stops and badge, the featured walks first. A stop is
 *               [lon, lat, name] and, where there is more to it, { pub: true } or { tells: "one line about it" }, and `trees` are
 *               the veteran trees by the way that pay a coin, [lon, lat, kind, tag number], where the walk passes them
 *   stills.json where the town lies in each of the app's still pictures of one, copied from js/places-town-still.js, so that the
 *               page can end on the very picture that the app begins with
 *   cow-routes.json  the walk to each of the pastures that the forest shows, from the nearest public place that is easily named: { from, line }
 * The walks card itself is written into index.html too: the featured walks on tiles, their stops, and a row of the others.
 * So is the walk that Loughton's card goes on to.
 * `npm run sync:counts` runs it (scripts/sync-homepage-counts.js), and test/home-story.test.js fails when any is stale.
 *
 * Usage:
 *   node scripts/build-home-story.js           # write
 *   node scripts/build-home-story.js --check   # exit 1 when something is out of date
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { buildInventory, loadAppRules, loadPlaces } = require("./report/map-inventory.js");
const { loadMapReach } = require("./lib/map-reach.js");
const { formatCount } = require("./count-datasets.js");
const { notableTrees, townForPoint } = require("../js/towns.js");
/* the app's own rule for what pays a coin on a walk */
const { checkpointEarnsCoin } = require("../js/walks.js");
const { loadNetwork, routeWalk } = require("./compute-walk-routes.js");
/* The one line that the walks card has for a stop, beside the fact in the walks' data that it was written from. A short fact without one is its own line.
   One that has changed since has none until its line is written anew (test/home-story.test.js names it) */
const LINES = new Map(require("./home-walk-lines.json").map(({ fact, line }) => [fact, line]));
const LINE_LENGTH = 80;

const ROOT = path.join(__dirname, "..");
const DIR = "assets/home/story";
const CELL_LAT = 0.001;
const CELL_LON = Number((CELL_LAT / Math.cos((51.65 * Math.PI) / 180)).toFixed(6));
const EXCLUDED_GROUPS = new Set(["events", "walks"]);
const EXCLUDED_KEYS = new Set(["cows"]);
// The kinds of veteran tree the story lights up, by the start of a species name. Anything else is "other".
const KINDS = [["beech", /fagus/], ["oak", /quercus/], ["hornbeam", /carpinus/]];
const AGES = [["under100", 0], ["from100", 100], ["from150", 150], ["over200", 200]];
const TAG = "6664";
// In degrees of latitude: about 2.8 m, so that with the rounding to five places a line is never 3 m from its route.
const ROUTE_TOLERANCE = 0.000025;
// The walks the story puts forward, in the order the owner named them, each with the question that the card asks while it plays. They lead
// walks.json and are the tiles of the walks card.
const ASKS = { "turpins-trail": "More history? Why not try Turpin's trail?", "loughton-pub-trail": "Or how about a scenic pub crawl?" };
const FEATURED = Object.keys(ASKS);
// The walk that sets out from Loughton's card, and what suggests it there.
const FROM_LOUGHTON = "save-the-forest";
const SUGGESTS = "See some history: try the lopping walk";
// So many of a walk's trees at most are seen in a list. Of more there is the number to be seen, and the list for a screen reader.
const TREES_SEEN = 6;
/*
 * The ways to the cows: from where, and to which pasture. `to` is on the open ground where the forest has its herd (places-map/src/meadows.js), and
 * the page's 3D goes the last piece from the path to the cow. A pasture that has none is named by test/home-story.test.js.
 */
const COW_ROUTES = [
  { from: "Loughton station", at: [0.0555, 51.6413], to: [0.0757, 51.6398] },
  { from: "Upshire", at: [0.0468, 51.6905], to: [0.0641, 51.6931] },
];
/*
 * The cell of each walk's badge in assets/home/story/walk-badges.webp, 11 to a row. By id, so that a new walk or a new
 * order can never move another walk's badge; a walk with no badge of its own wears FALLBACK_BADGE.
 */
const BADGE_CELLS = Object.fromEntries([
  "save-the-forest", "royal-hunting-forest", "turpins-trail", "haunted-forest", "boudica-and-the-hillforts", "forest-at-war",
  "loughton-pub-crawl", "epping-pub-crawl", "buckhurst-hill-pub-crawl", "chingford-pub-crawl", "loughton-pub-trail",
  "pollard-trees-trail", "lodge-and-connaught-water", "forest-edge-ponds", "chingford-cafe-stroll", "turpin-in-the-suburbs",
  "wanstead-flats-at-war", "golden-hill-trail", "warlies-park-trail", "chestnut-trail", "gifford-wood-trail", "holly-trail",
  "hornbeam-trail", "lime-trail", "oak-trail", "rowan-trail", "willow-trail", "nazeing-country-walk", "roydon-country-walk",
  "sheering-country-walk", "moreton-magdalen-laver-country-walk", "ongar-to-moreton-country-walk",
  "discovering-britain-chingford-plain-walk", "green-link-walk-section-1", "trxo-epping-forest-from-chingford",
  "epping-forest-big-walk", "big-walk-section-1", "big-walk-section-2", "big-walk-section-3", "big-walk-section-4",
  "big-walk-section-5", "london-loop-section-19", "london-loop-section-20", "epping-theydon-country-walk",
  "theydon-bois-country-walk", "chigwell-country-walk", "abridge-country-walk", "lambourne-country-walk",
  "waltham-abbey-gardens-dragonfly-sanctuary-cornmill-meadows", "lee-valley-wild-fowl-walk", "brambly-hedge-trail",
  "greensted-country-walk", "essex-way-epping-start", "forest-way", "beech-trail-legacy",
].map((id, cell) => [id, cell]));
const FALLBACK_BADGE = 24;

const read = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

/* ---------- ages, by the app's own estimate ---------- */
/**
 * js/app.js's estimateTreeAgeFromGirth, run as if it were the middle of `year`. The estimate grows with the date, so the
 * committed figures name the year they were reckoned in (towns.json `agesIn`) and only a rebuild moves them on.
 */
function ageEstimator(year, root = ROOT) {
  const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
  const source = (name) => {
    const start = app.indexOf(`function ${name}(`);
    if (start < 0) throw new Error(`js/app.js has no ${name}`);
    return app.slice(start, app.indexOf("\n}", start) + 2);
  };
  const firstYear = /const TREE_GPS_FIRST_YEAR = (\d+);/.exec(app)[1];
  const context = vm.createContext({});
  vm.runInContext(
    `const Real = Date; Date = class extends Real { constructor(...a) { super(...(a.length ? a : [${year}, 6, 1])); } };
     Date.UTC = Real.UTC; const TREE_GPS_FIRST_YEAR = ${firstYear};
     ${source("parseLooseDate")}\n${source("growthModelForTree")}\n${source("estimateTreeAgeFromGirth")}`,
    context,
  );
  return (tree) => {
    const text = context.estimateTreeAgeFromGirth(tree);
    return text ? Number(/~(\d+)/.exec(text)[1]) : null;
  };
}

/* ---------- the data ---------- */
function collect(root, year) {
  const rules = loadAppRules();
  const groups = {};
  const keys = [];
  for (const group of rules.FILTER_GROUPS) {
    if (EXCLUDED_GROUPS.has(group.key)) continue;
    for (const sub of group.subfilters) {
      if (EXCLUDED_KEYS.has(sub.key)) continue;
      keys.push(sub.key);
      groups[sub.key] = group.key;
    }
  }
  const at = (key, lon, lat) => ({ key, lon: Number(lon), lat: Number(lat) });
  const items = loadPlaces(rules, root).map((p) => at(rules.placeLabelFilterKey(p) || "always", p.longitude, p.latitude));
  const environment = read(root, "data/local-environment.geojson");
  const reach = loadMapReach(root);
  for (const water of rules.extractWaterFeatures(environment.features || [])) {
    if (reach(water.longitude, water.latitude)) items.push(at("ponds_streams", water.longitude, water.latitude));
  }
  const trees = read(root, "data/trees/index.json").chunks.flatMap((chunk) => read(root, chunk.url).trees);
  const age = ageEstimator(year, root);
  const kinds = [];
  const counts = { beech: 0, oak: 0, hornbeam: 0, other: 0, under100: 0, from100: 0, from150: 0, over200: 0, measured: 0 };
  for (const tree of trees) {
    const species = `${tree.latinName || ""} ${tree.commonName || ""}`.toLowerCase();
    const kind = KINDS.find(([, pattern]) => pattern.test(species))?.[0] || "other";
    const years = age(tree);
    const band = years === null ? null : AGES.findLast(([, from]) => years >= from)[0];
    counts[kind]++;
    if (band) { counts[band]++; counts.measured++; }
    const point = tree.location?.wgs84;
    if (!point) continue;
    items.push(at("trees", point.longitude, point.latitude));
    for (const extra of [kind, band]) if (extra) kinds.push(at(extra, point.longitude, point.latitude));
  }
  const tagged = trees.find((tree) => tree.tagNumber === TAG);
  if (!tagged) throw new Error(`The register has no tree with tag ${TAG}`);
  return { rules, keys, groups, items, kinds, counts, tagged, taggedAge: age(tagged) };
}

const placed = (i) => Number.isFinite(i.lat) && Number.isFinite(i.lon) && !(i.lat === 0 && i.lon === 0);

/** Each key's non-empty cells, as [cellIndexDelta, count, ...]. Tree kinds are keys of their own, in no filter group. */
function buildGrid({ keys, groups, items, kinds }) {
  const all = [...items.filter((i) => i.key !== "always"), ...kinds].filter(placed);
  const round = (n) => Number(n.toFixed(6));
  const south = round(Math.min(...all.map((i) => i.lat)));
  const west = round(Math.min(...all.map((i) => i.lon)));
  const cols = Math.floor((Math.max(...all.map((i) => i.lon)) - west) / CELL_LON) + 1;
  const perKey = new Map([...keys, ...KINDS.map(([k]) => k), "other", ...AGES.map(([k]) => k)].map((k) => [k, new Map()]));
  for (const item of all) {
    const index = Math.floor((item.lat - south) / CELL_LAT) * cols + Math.floor((item.lon - west) / CELL_LON);
    const cells = perKey.get(item.key);
    cells.set(index, (cells.get(index) || 0) + 1);
  }
  const cells = {};
  for (const [key, found] of perKey) {
    let previous = 0;
    cells[key] = [...found].sort((a, b) => a[0] - b[0]).flatMap(([index, count]) => {
      const delta = index - previous;
      previous = index;
      return [delta, count];
    });
  }
  return { bounds: { south, west }, cellLat: CELL_LAT, cellLon: CELL_LON, cols, groups, cells };
}

/**
 * Every town's places, veteran trees and water, in total and by filter group, by the app's own town borders. Its public
 * trees (`ordinary`) and `protected` ones are in none of these, as they are in none of the whole forest's figures.
 */
function buildTowns(root, { groups, items }) {
  const towns = read(root, "data/towns.json").towns;
  const townTrees = read(root, "data/town-trees/index.json").towns;
  const out = Object.fromEntries(towns.map((t) => [t.slug, { name: t.name, total: 0, groups: {}, keys: {}, ...townTrees[t.slug] }]));
  for (const item of items) {
    const town = townForPoint(towns, item.lon, item.lat);
    if (!town) continue;
    const found = out[town.slug];
    found.total++;
    if (item.key === "always") continue;
    found.keys[item.key] = (found.keys[item.key] || 0) + 1;
    found.groups[groups[item.key]] = (found.groups[groups[item.key]] || 0) + 1;
  }
  return out;
}

/* ---------- the walks ---------- */
/** Douglas-Peucker, in degrees of latitude. */
function simplify(points, tolerance = ROUTE_TOLERANCE) {
  if (points.length < 3) return points;
  const k = Math.cos((51.65 * Math.PI) / 180);
  const [a, b] = [points[0], points[points.length - 1]];
  const [dx, dy] = [(b[0] - a[0]) * k, b[1] - a[1]];
  const length = dx * dx + dy * dy;
  let worst = 0;
  let split = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = [(points[i][0] - a[0]) * k, points[i][1] - a[1]];
    const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
    const d = Math.hypot(px - dx * t, py - dy * t);
    if (d > worst) { worst = d; split = i; }
  }
  if (worst <= tolerance) return [a, b];
  return [...simplify(points.slice(0, split + 1), tolerance).slice(0, -1), ...simplify(points.slice(split), tolerance)];
}

const lineOf = (fact) => LINES.get(fact) ?? (fact?.length <= LINE_LENGTH ? fact : undefined);

/** Which stops are pubs: those that the map has as one, and on a pub walk any other place to eat and drink that it calls at. */
function pubFinder(root) {
  const rules = loadAppRules();
  const food = new Set(rules.FILTER_GROUPS.find((g) => g.key === "food").subfilters.map((s) => s.key));
  const keys = new Map(loadPlaces(rules, root).map((p) => [p.id, rules.placeLabelFilterKey(p)]));
  return (walk, stop) => keys.get(stop.ref) === "pubs" || (walk.tag === "pubs" && food.has(keys.get(stop.ref)));
}

/** The trees by each walk that pay a coin once they have been checked, in walking order, where the walk passes them. */
function coinTrees(root) {
  const { checkpoints } = read(root, "data/walk-checkpoints.json");
  const kind = (name) => name[0] + name.slice(1).toLowerCase();
  return (id) => checkpoints.filter((cp) => cp.walk === id && checkpointEarnsCoin(cp)).sort((a, b) => a.order - b.order)
    .map(({ lon, lat, feature }) => [Number(lon.toFixed(5)), Number(lat.toFixed(5)), kind(feature.name), feature.recordNumber]);
}

function buildWalks(root) {
  const { walkRoutePieces } = require("../js/walks.js");
  const all = ["data/walks.json", "data/walks-trails.json"].flatMap((file) => read(root, file).walks);
  const featured = FEATURED.map((id) => {
    const walk = all.find((w) => w.id === id);
    if (!walk) throw new Error(`The homepage features the walk "${id}", which is not in the walks data`);
    return walk;
  });
  const walks = [...featured, ...all.filter((w) => !FEATURED.includes(w.id))];
  const five = (n) => Number(n.toFixed(5));
  const isPub = pubFinder(root);
  const treesOf = coinTrees(root);
  const more = (walk, stop) => {
    const tells = lineOf(stop.fact);
    return isPub(walk, stop) ? [{ pub: true }] : tells ? [{ tells }] : [];
  };
  return walks.map((walk) => {
    const trees = treesOf(walk.id);
    // A leg with no walkable route is a gap, never a straight line: the longest piece stands for the walk.
    const line = walkRoutePieces(walk).sort((a, b) => b.length - a.length)[0] || [];
    return {
      id: walk.id,
      // A note to the editors inside a title is not part of the walk's name.
      name: walk.title.replace(/\s*\([^)]*verify before publishing[^)]*\)/i, ""),
      km: walk.km ?? null,
      from: walk.start.name,
      at: [walk.start.lon, walk.start.lat],
      line: simplify(line).map(([lon, lat]) => [five(lon), five(lat)]),
      badge: BADGE_CELLS[walk.id] ?? FALLBACK_BADGE,
      // One stop is only the start, which `at` has already.
      ...(walk.stops?.length > 1 ? { stops: walk.stops.map((s) => [five(s.lon), five(s.lat), s.name, ...more(walk, s)]) } : {}),
      ...(trees.length ? { trees } : {}),
    };
  });
}

/** The app's own walking routes to the pastures (js/routing.js over the local paths and roads). */
function buildCowRoutes(root) {
  const network = loadNetwork(root);
  return COW_ROUTES.map(({ from, at, to }) => {
    const { route, routeGaps } = routeWalk({ stops: [at, to].map(([lon, lat]) => ({ lon, lat })) }, network);
    if (!route || routeGaps) throw new Error(`There is no walking route to the cows from ${from}`);
    return { from, line: simplify(route) };
  });
}

/* ---------- the figures in the page ---------- */
const escapeHtml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function figures(root, data, towns, walks) {
  const inventory = buildInventory(root);
  const sub = Object.fromEntries(inventory.groups.flatMap((g) => g.subfilters.map((s) => [s.key, s.count])));
  const group = Object.fromEntries(inventory.groups.map((g) => [g.key, g.count]));
  const townList = read(root, "data/towns.json").towns;
  const out = {
    total: inventory.total,
    ...Object.fromEntries(Object.entries(sub).map(([k, v]) => [`key-${k}`, v])),
    ...Object.fromEntries(Object.entries(group).map(([k, v]) => [`group-${k}`, v])),
    towns: townList.length,
    walks: walks.length,
    ...Object.fromEntries(Object.entries(data.counts).map(([k, v]) => [`tree-${k}`, v])),
  };
  for (const slug of ["woodford", "loughton"]) {
    const t = towns[slug];
    for (const k of ["pubs", "cafes", "restaurants", "shops"]) out[`${slug}-${k}`] = t.keys[k] || 0;
    // The town page's own sum: its public and protected trees as well as the veteran ones.
    out[`${slug}-trees`] = notableTrees({ veteran: townList.find((town) => town.slug === slug).treeCount, ordinary: t.ordinary, protected: t.protected }).count;
    out[`${slug}-history`] = t.groups.history || 0;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, formatCount(v)]));
}

// Who was on the throne when a tree probably took root: the reigns the tagged tree's plaque can show.
const REIGNS = [{ from: 1837, to: 1901, monarch: "Queen Victoria" }];

/** The tagged tree's record, in the words the card shows and in the sentence a screen reader gets. */
function tagRecord({ tagged, taggedAge }, year) {
  const rooted = Math.round((year - taggedAge) / 10) * 10;
  const reign = REIGNS.find((r) => year - taggedAge >= r.from && year - taggedAge <= r.to);
  if (!reign) throw new Error(`Tag ${TAG} would now date from outside the reign its card shows`);
  const species = tagged.commonName.replace(/ Oak$/, " oak");
  const girth = `${Number(tagged.girthMetres).toFixed(2)} m`;
  // A tree that was cut back again and again has put on girth more slowly than the estimate allows for.
  const older = /pollard/i.test(tagged.treeForm) ? "A pollard can be far older." : "";
  return {
    "tag-species": species,
    "tag-girth": girth,
    "tag-age": `about ${taggedAge}`,
    "tag-reign": `${reign.monarch} was on the throne`,
    "tag-rooted": `By its girth it took root around ${rooted}.`,
    "tag-older": older,
    "tag-spoken": `Tag ${TAG} is an ${species}, a ${tagged.treeForm.toLowerCase()}, ${tagged.status.toLowerCase()}. It is ${Number(tagged.girthMetres).toFixed(2)} metres round and about ${taggedAge} years old. By its girth it took root around ${rooted}, when ${reign.monarch} was on the throne. ${older}`.trim(),
  };
}

/** The colours that the forest draws the walks in, by their place in the list: the engine's own, so card and map always agree. */
function walkColours() {
  const found = /COLOURS = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(ROOT, "places-map/src/story/walk-lines.js"), "utf8"));
  if (!found) throw new Error("places-map/src/story/walk-lines.js has no COLOURS");
  return found[1].match(/#\w{6}/g);
}

/** A walk's badge, by its cell in the sheet of them. */
const badge = (w) => `<i class="walk-badge" style="--col:${w.badge % 11};--row:${Math.floor(w.badge / 11)}"></i>`;

/** A stop in the list: its name, and its line for a screen reader and on paper. story.js makes those of the other walks in the same way. */
const stopItem = ([, , name, { pub, tells } = {}]) => `<li${pub ? ' class="pub"' : ""}><span class="stop-name">${escapeHtml(name)}</span>${tells ? `<span class="tells">. ${escapeHtml(tells)}</span>` : ""}</li>`;

/** What a walk earns: a coin for each of its trees that is checked, in signs and, for a screen reader, in words. */
const pays = ({ trees = [] }) => (trees.length ? ` <span class="pays"><img src="${DIR}/coin-front.webp" width="20" height="20" loading="lazy" alt=""><b aria-hidden="true">+${trees.length}</b><span class="visually-hidden">${trees.length === 1 ? "1 coin" : `${trees.length} coins`} to win</span></span>` : "");

/** The trees that pay, under a walk's stops. story.js tells of each as the walk comes to it, and makes the lists of the other walks in the same way. */
function treeList({ trees = [] }) {
  if (!trees.length) return [];
  const [these, each] = trees.length === 1 ? ["this tree", "it"] : ["these trees", "each"];
  const many = trees.length > TREES_SEEN;
  return [
    `    <p class="trees-say">${many ? `${trees.length} trees by the way have a coin for you.` : `Check ${these} by the way and win a coin for ${each}:`}</p>`,
    `    <ul class="coin-trees${many ? " visually-hidden" : ""}">${trees.map(([, , kind, tag]) => `<li>${escapeHtml(kind)}, tag ${tag}</li>`).join(" ")}</ul>`,
  ];
}

const lengthOf = (w) => `${w.km.toFixed(1)} km`;
// One that ends where it begins has that stop once, as it has one pin on the map.
const isRound = (w) => w.stops.length > 2 && w.stops[0].join() === w.stops.at(-1).join();
/** A walk told in the page: what leads its stops, the stops, the line of the stop or tree that it has come to, and its trees. */
const wayOf = (w, colour, head, on = "") => [
  `  <div class="walk-way${on}" data-way="${escapeHtml(w.id)}" style="--walk:${colour}">`,
  ...head.map((line) => `    ${line}`),
  `    <ol aria-labelledby="way-${escapeHtml(w.id)}">${w.stops.slice(0, isRound(w) ? -1 : undefined).map(stopItem).join(" ")}</ol>`,
  // where story.js puts what there is to tell of what the walk has come to
  ...(w.trees || w.stops.some((s) => s[3]?.tells) ? ['    <p class="told" aria-hidden="true"></p>'] : []),
  ...treeList(w),
  "  </div>",
];
const inCard = (lines, by = "          ") => lines.map((line) => `\n${by}${line}`).join("");

/** The walk that Loughton's card goes on to: its name on one line under the figures, and then all of it in their place. */
function walkHere(walks) {
  const n = walks.findIndex((w) => w.id === FROM_LOUGHTON);
  if (n < 0) throw new Error(`Loughton's card names the walk "${FROM_LOUGHTON}", which is not in the walks data`);
  const colours = walkColours();
  const colour = colours[n % colours.length];
  const w = walks[n];
  const named = `<strong>${escapeHtml(w.name)}</strong>, ${lengthOf(w)}`;
  return {
    line: ` aria-hidden="true" style="--walk:${colour}">${badge(w)}<span>Walk from here: ${named}</span>`,
    way: inCard([
      '<div class="walk-ways">',
      ...wayOf(w, colour, [
        `<h3 id="way-${escapeHtml(w.id)}">${SUGGESTS}</h3>`,
        `<p class="walk-named">${badge(w)}<span>${named}</span>${pays(w)} <span class="beta">Beta</span></p>`,
      ], " here"),
      "</div>",
    ], "              "),
  };
}

/** The walks card: a tile for each featured walk, the stops of those, and the others in a row of badges. */
function walkCard(walks) {
  const colours = walkColours();
  const colour = (w) => colours[walks.indexOf(w) % colours.length];
  const item = (w, box, words) => `<li data-walk="${escapeHtml(w.id)}" style="--walk:${colour(w)}"${ASKS[w.id] ? ` data-ask="${escapeHtml(ASKS[w.id])}"` : ""}><${box}>${badge(w)}${words}</div></li>`;
  const named = (w, before) => `<strong>${escapeHtml(w.name)}</strong>${w.km ? `${before}<span class="long">${lengthOf(w)}</span>` : ""}${pays(w)}`;
  const [tiles, others] = [walks.slice(0, FEATURED.length), walks.slice(FEATURED.length)];
  // The walk's name leads its stops.
  const way = (w) => wayOf(w, colour(w), [`<h3 id="way-${escapeHtml(w.id)}">${escapeHtml(w.name)}${w.km ? ` <span>${lengthOf(w)}${isRound(w) ? " round" : ""}</span>` : ""}</h3>`]);
  return inCard([
    `<ul class="facts walk-tiles" style="--n:${tiles.length}">`,
    ...tiles.map((w) => `  ${item(w, 'div class="fact"', `<span class="tile-words">${named(w, " ")}</span>`)}`),
    "</ul>",
    '<div class="walk-ways">',
    ...tiles.flatMap(way),
    "</div>",
    `<div class="walk-more" role="toolbar" aria-label="The other ${others.length} walks">`,
    "  <ul>",
    ...others.map((w) => `    ${item(w, "div", `<span class="badge-name">${named(w, ", ")}</span>`)}`),
    "  </ul>",
    "</div>",
  ]);
}

/** Puts every figure into the page. A figure is marked in the markup: data-fig names what an element's text is. */
function updatePage(html, { text, bars, walks, trees }) {
  let out = html.replace(/(<(\w+)[^<>]*\sdata-fig="([\w-]+)"[^<>]*>)[^<]*(<\/\2>)/g, (whole, open, tag, key, close) => {
    if (!(key in text)) throw new Error(`index.html asks for an unknown figure "${key}"`);
    return `${open}${escapeHtml(text[key])}${close}`;
  });
  out = out.replace(/(data-bar="([\w-]+)" style="--h:)\d+%/g, (whole, open, key) => `${open}${bars[key]}%`);
  out = out.replace(/(<!-- story:walks:start -->)[\s\S]*?(\n[ \t]*<!-- story:walks:end -->)/, (whole, start, end) => `${start}${walkCard(walks)}${end}`);
  const here = walkHere(walks);
  out = out.replace(/(<p class="walk-here" data-walk-here)[^>]*>[\s\S]*?(<\/p>)/, (whole, start, end) => `${start}${here.line}${end}`);
  out = out.replace(/(<!-- story:walk-here:start -->)[\s\S]*?(\n[ \t]*<!-- story:walk-here:end -->)/, (whole, start, end) => `${start}${here.way}${end}`);
  return out.replace(/(data-town-line="loughton">)[^<]*(<)/, `$1${escapeHtml(trees.loughtonLine)}$2`);
}

/** The app's own numbers of the towns' still pictures. Its script does nothing more where there is no page. */
const buildStills = (root) => vm.runInNewContext(`${fs.readFileSync(path.join(root, "js/places-town-still.js"), "utf8")}
;JSON.stringify({ fills: PLACES_TOWN_STILL_FILLS, pins: PLACES_TOWN_STILL_PINS, phone: PLACES_TOWN_STILL_PHONE, towns: PLACES_TOWN_STILLS })`);

function build(root = ROOT, year = new Date().getFullYear()) {
  const data = collect(root, year);
  const towns = buildTowns(root, data);
  const walks = buildWalks(root);
  const top = Math.max(...AGES.map(([k]) => data.counts[k]));
  const loughtonShare = (towns.loughton.keys.trees || 0) / (data.counts.beech + data.counts.oak + data.counts.hornbeam + data.counts.other);
  const page = {
    text: { ...figures(root, data, towns, walks), ...tagRecord(data, year) },
    bars: Object.fromEntries(AGES.map(([k]) => [k, Math.max(6, Math.round((100 * data.counts[k]) / top))])),
    walks,
    trees: { loughtonLine: loughtonShare >= 0.47 && loughtonShare <= 0.55 ? "Half the veteran trees on record are here." : "Many of the veteran trees on record are here." },
  };
  const files = {
    [`${DIR}/grid.json`]: `${JSON.stringify(buildGrid(data))}\n`,
    [`${DIR}/towns.json`]: `${JSON.stringify({ agesIn: year, towns })}\n`,
    [`${DIR}/walks.json`]: `${JSON.stringify(walks)}\n`,
    [`${DIR}/cow-routes.json`]: `${JSON.stringify(buildCowRoutes(root))}\n`,
    [`${DIR}/stills.json`]: `${buildStills(root)}\n`,
  };
  return { page, files };
}

/** Writes index.html's figures and the story's files, or with check only names what differs. Returns the stale files. */
function sync({ check = false, root = ROOT } = {}) {
  const townsFile = path.join(root, DIR, "towns.json");
  // A check holds the committed figures to the data, not to today's date.
  const year = check && fs.existsSync(townsFile) ? JSON.parse(fs.readFileSync(townsFile, "utf8")).agesIn : new Date().getFullYear();
  const { page, files } = build(root, year);
  const wanted = { ...files, "index.html": updatePage(fs.readFileSync(path.join(root, "index.html"), "utf8"), page) };
  const stale = [];
  for (const [file, content] of Object.entries(wanted)) {
    const full = path.join(root, file);
    if (fs.existsSync(full) && fs.readFileSync(full, "utf8") === content) continue;
    stale.push(file);
    if (!check) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
  }
  return { stale };
}

module.exports = { lineOf, sync, build, updatePage, simplify, ageEstimator, buildWalks, BADGE_CELLS, FALLBACK_BADGE, FEATURED, ASKS };

if (require.main === module) {
  const check = process.argv.includes("--check");
  const { stale } = sync({ check });
  if (stale.length && check) {
    console.error(`Out of date: ${stale.join(", ")}. Run: node scripts/build-home-story.js`);
    process.exit(1);
  }
  console.log(stale.length ? `Updated: ${stale.join(", ")}` : "The homepage story already matches the data.");
}
