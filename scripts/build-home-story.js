#!/usr/bin/env node
"use strict";

/**
 * Everything the homepage's scroll story quotes or draws, from the real data: the figures in its cards (written into
 * index.html) and the files its 3D forest reads once it starts, in assets/home/story/:
 *   grid.json   the places, veteran trees (also by type and by estimated age) and water in a compact grid, for the signs
 *   towns.json  each town's places by filter group, and its public and protected trees, for the filters' figures of a town
 *   walks.json  the lines that the forest draws, in the order of STORY_WALKS: { id, stops, line } for each of the walks that go by (to within 3 m, and round the ponds as they are drawn).
 *               All else of the walks is in index.html
 *   stills.json where the town lies in each of the app's still pictures of one, copied from js/places-town-still.js, so that the
 *               page can end on the very picture that the app begins with
 *   cow-routes.json  the walk to each of the pastures that the forest shows, all from the same station: { from, line, metres }
 *   veteran-walk.json  the line of the walk that the veteran trees are met on (ROUND), round from its start to that again
 *   sights.json  the walk from Woodford's station to the first of the landmarks on its card, and from that on to the next: { from, legs: [{ to, metres, line }, ...] }
 * The panel of each walk that the page puts forward is written into index.html too, all four on the walks card.
 * So are the walk round the veteran trees and those trees, from the register, and what is said of each has to be true there, and the tree that is looked up at Loughton (`lookedUp`) with
 * those that light up round it (`litUp`). Where the first stands is written into places-map/src/constants.js for the forest, which is then built anew (`npm run build:places-map`).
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
const { loadNetwork, routeWalk, areaRings, roundPonds } = require("./compute-walk-routes.js");
/* The one line that a walk's panel has for a stop, beside the fact in the walks' data that it was written from. A short fact without one is its own line.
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
// In degrees of latitude: about 2.8 m, so that with the rounding to five places a line is never 3 m from its route.
const ROUTE_TOLERANCE = 0.000025;
// The walks the story puts forward, in the order that the forest has them in and gives each its colour, each with what its panel says there is to see on it, which its own stops bear out.
const ABOUT = {
  "save-the-forest": "The loppers who helped save it, and an Iron Age fort.",
  "turpins-trail": "Dick Turpin's legends, on a trail from the King's Oak.",
  "loughton-pub-trail": "Five Loughton pubs in one loop from the station.",
  "royal-hunting-forest": "Past Henry VIII's hunting lodge to Connaught Water.",
};
const STORY_WALKS = Object.keys(ABOUT);
// What the map calls each stop of these as their lines come there, by its name in the walks data, in no more than so many characters. A station has no sign, only its pin.
const SHORT = {
  "save-the-forest": { "Lopping Hall": "Lopping Hall", "St John's churchyard: Willingale plaque": "Willingale plaque", "Loughton Camp": "Loughton Camp" },
  "turpins-trail": { "King's Oak": "King's Oak", "Thomas Morris shooting spot": "Morris shooting", "Turpin's Cave tradition": "Turpin's Cave", "Loughton Camp": "Loughton Camp", "Kate's Cellar": "Kate's Cellar" },
  "loughton-pub-trail": { "The Victoria Tavern": "Victoria Tavern", "Gardeners Arms": "Gardeners Arms", "The Foresters Arms": "Foresters Arms", "Robin Hood": "Robin Hood", "The Hollybush": "The Hollybush" },
  "royal-hunting-forest": { "The Royal Forest": "The Royal Forest", "Queen Elizabeth's Hunting Lodge": "Hunting Lodge", "Connaught Water": "Connaught Water" },
};
const NAME_LONG = 18;
// As they go by on the walks card, and after them comes the one that is picked (ROUND): the order with the shortest way for the camera from Loughton to that, which test/home-story.test.js
// works out from where they lie. It is the only place that has it.
const FEATURED = ["royal-hunting-forest", "loughton-pub-trail", "save-the-forest", "turpins-trail"];
// A walk that had a stop of its own is still found by the name of that in an old link.
const NAMES = { "royal-hunting-forest": "chingford" };
/* The walk that is picked from them, one of the app's own: the reader is taken round it to meet the veteran trees. What its card says of it */
const ROUND = "veteran-tree-walk";
const ROUND_ABOUT = "Eight great old pollards: hornbeams, beeches and oaks.";
/*
 * The veteran trees that the page introduces after the tagged one, by their tags: all of those on that walk, in its order. All else of them is the register's.
 * `claim`: what is said of its girth among the living trees of its kind that have a tag and a girth, and `first` and `last` the places among them, the
 * widest first, for which that is true. The build fails where it is not any more. `told`: the camera comes to rest there and the card tells of it, and it goes by the others.
 * The two beeches after the seventh widest are not told of, as the oak stands right in front of them there.
 */
const MEET = [
  { tag: "4694", kind: "hornbeam", claim: "One of the widest tagged hornbeams on our record", first: 1, last: 20, told: true },
  { tag: "2686", kind: "hornbeam", claim: "One of the widest tagged hornbeams on our record", first: 1, last: 20 },
  { tag: "20870", kind: "beech", claim: "The seventh widest tagged beech on our record", first: 7, last: 7, told: true },
  { tag: "4959", kind: "beech", claim: "The fifth widest tagged beech on our record", first: 5, last: 5 },
  { tag: "4951", kind: "beech", claim: "The third widest tagged beech on our record", first: 3, last: 3 },
  { tag: "20863", kind: "oak", claim: "The widest tagged oak on our record", first: 1, last: 1, told: true },
  { tag: "6664", kind: "oak" },
  { tag: "2981", kind: "beech" },
];
/*
 * The ways to the cows, all from the same station so that they can be compared, and to which pasture. `to` is on the open ground where the forest has its herd
 * (places-map/src/meadows.js), and the page's 3D goes the last piece from the path to the cow. Where that is another field than the herd's own, which is just off the
 * 3D land, `own` is in the pasture itself, and `metres` is how long the way to that is. A pasture that has none is named by test/home-story.test.js.
 */
const LOUGHTON = { name: "Loughton station", at: [0.0555, 51.6413] };
const COWS_FROM = LOUGHTON;
/* first the made-up herd by the tagged tree (MADE_HERD, places-map/src/constants.js): the nearest, and the one that the reader walks to */
const COW_ROUTES = [{ to: [0.05492, 51.65303] }, { to: [0.0757, 51.6398] }, { to: [0.0641, 51.6931], own: [0.0755, 51.69] }];
/* The station that each walk is walked to from, by the walk's id. One with none here sets out from a station itself (test/home-story.test.js) */
const WALK_WAYS = { "turpins-trail": LOUGHTON, "save-the-forest": LOUGHTON, [ROUND]: LOUGHTON };
/* and the reader comes to that by train: `of` is what the page calls its line */
const WALK_TRAINS = {
  "royal-hunting-forest": { station: "Chingford", of: "London Overground" },
};
/*
 * The tree that is looked up at Loughton is the widest of the living English oaks (which the forest has a large painting of) that stand within `near` metres of the station and `inside` or more
 * within the forest's own land, where no house hides them, have a tag that no other tree has, and took root, by their girth, well within a reign that the page has a plaque of: `sure` years from
 * either end of it.
 * With it as many light up as make `all`: the widest living trees with a tag of their own that are within `far` metres of the station, none nearer to another than `apart`, so that there is
 * room for their marks (the forest leaves out those that have none on a small screen). The map is seen from the south there, at a slant, so what lies between two of them to the north counts for `slant` of its length.
 */
const LOOK_UP = { near: 1400, inside: 60, sure: 10, all: 10, far: 2100, apart: 420, slant: 0.7 };
/* The walk that is shown at Woodford, from its station to one landmark after the other, by their names in the forest (places-map/src/monuments.js, which has where they stand) */
const SIGHT_WALK = { from: { name: "Woodford station", at: [0.03402, 51.60681] }, to: ["churchill", "church-all-saints"] };
/* The cell of each walk's badge in assets/home/story/walk-badges.webp, where they are in a row, by id. The haunted forest's is in the sign-up's picture */
const BADGE_CELLS = Object.fromEntries(["save-the-forest", "royal-hunting-forest", "turpins-trail", "haunted-forest", "loughton-pub-trail", ROUND].map((id, cell) => [id, cell]));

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
const bandOf = (years) => (years === null ? null : AGES.findLast(([, from]) => years >= from)[0]);
/** a species as it is written in a sentence */
const speciesOf = (tree) => tree.commonName[0] + tree.commonName.slice(1).toLowerCase();

/** The trees that the page introduces, with what the register has of them. */
function meet(trees, kindOf, age) {
  const living = trees.filter((tree) => /^alive$/i.test(tree.status || "") && Number(tree.tagNumber) > 0 && Number(tree.girthMetres) > 0);
  return MEET.map(({ tag, kind, claim, first = 1, last = Infinity, told = false }) => {
    const [tree, ...more] = living.filter((one) => one.tagNumber === tag);
    if (!tree || more.length) throw new Error(`The page introduces the veteran tree with tag ${tag}, and the register has ${tree ? "more than one" : "no living one with a girth"}`);
    const place = living.filter((one) => kindOf(one) === kind && Number(one.girthMetres) > Number(tree.girthMetres)).length + 1;
    if (kindOf(tree) !== kind || place < first || place > last) throw new Error(`Tag ${tag} is not "${claim || kind}" any more: it is number ${place} of ${kindOf(tree)}`);
    const { longitude, latitude } = tree.location.wgs84;
    const years = age(tree);
    const round = `${Number(tree.girthMetres).toFixed(2)}\u00a0m round, about ${years}\u00a0years old.`;
    return { tag, kind, told, band: bandOf(years), at: [longitude, latitude].map((n) => Number(n.toFixed(6))), name: speciesOf(tree), tells: claim ? `${claim}: ${round}` : round };
  });
}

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
  const kindOf = (tree) => {
    const species = `${tree.latinName || ""} ${tree.commonName || ""}`.toLowerCase();
    return KINDS.find(([, pattern]) => pattern.test(species))?.[0] || "other";
  };
  const kinds = [];
  const counts = { beech: 0, oak: 0, hornbeam: 0, other: 0, under100: 0, from100: 0, from150: 0, over200: 0, measured: 0 };
  for (const tree of trees) {
    const kind = kindOf(tree);
    const years = age(tree);
    const band = bandOf(years);
    counts[kind]++;
    if (band) { counts[band]++; counts.measured++; }
    const point = tree.location?.wgs84;
    if (!point) continue;
    items.push(at("trees", point.longitude, point.latitude));
    for (const extra of [kind, band]) if (extra) kinds.push(at(extra, point.longitude, point.latitude));
  }
  const tagged = lookedUp(trees, age, year, read(root, "data/epping-forest-land.geojson"));
  return { rules, keys, groups, items, kinds, counts, tagged, taggedAge: age(tagged), lit: litUp(trees, tagged), withTag: taggedTrees(trees), veterans: meet(trees, kindOf, age) };
}

const spotOf = ({ location: { wgs84: { longitude, latitude } } }) => [longitude, latitude];
/** The living trees with a girth and a tag that no other has, each with how far it is from Loughton's station. */
function ownTags(trees) {
  const times = new Map();
  for (const { tagNumber } of trees) times.set(tagNumber, (times.get(tagNumber) || 0) + 1);
  return trees.filter((tree) => /^alive$/i.test(tree.status || "") && Number(tree.tagNumber) > 0 && times.get(tree.tagNumber) === 1 && Number(tree.girthMetres) > 0 && tree.location?.wgs84?.latitude)
    .map((tree) => ({ tree, far: metresApart(LOUGHTON.at, spotOf(tree)) }))
    .sort((a, b) => b.tree.girthMetres - a.tree.girthMetres || a.far - b.far);
}
/** How many metres a place is inside the City of London's own outline of the forest, or none where it is outside. */
function insideForest({ features }, [x, y]) {
  const wood = features.flatMap(({ geometry: { type, coordinates } }) => (type === "MultiPolygon" ? coordinates : [coordinates]))
    .find((rings) => rings.every((ring, hole) => ring.reduce((is, [bx, by], i) => {
      const [ax, ay] = ring[(i || ring.length) - 1];
      return (by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx ? !is : is;
    }, false) === !hole));
  const wide = Math.cos((51.65 * Math.PI) / 180);
  const toEdge = (ring) => Math.min(...ring.slice(1).map(([bx, by], i) => {
    const [ax, ay] = ring[i];
    const [dx, dy] = [(bx - ax) * wide, by - ay];
    const along = Math.min(1, Math.max(0, ((x - ax) * wide * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return metresApart([ax + (bx - ax) * along, ay + (by - ay) * along], [x, y]);
  }));
  return wood ? Math.min(...wood.map(toEdge)) : 0;
}
function lookedUp(trees, age, year, land) {
  const reigns = ({ from, to }, rooted) => rooted >= from + LOOK_UP.sure && rooted <= to - LOOK_UP.sure;
  const found = ownTags(trees).find(({ tree, far }) => far <= LOOK_UP.near && tree.commonName === "English Oak" && REIGNS.some((reign) => reigns(reign, year - age(tree))) && insideForest(land, spotOf(tree)) >= LOOK_UP.inside);
  if (!found) throw new Error("No tagged oak near Loughton's station can be looked up on the page");
  return found.tree;
}
function litUp(trees, tagged) {
  const lit = [spotOf(tagged)];
  const clear = ([x, y]) => lit.every(([a, b]) => metresApart([a, 51.65 + (b - 51.65) * LOOK_UP.slant], [x, 51.65 + (y - 51.65) * LOOK_UP.slant]) >= LOOK_UP.apart);
  for (const { tree, far } of ownTags(trees)) if (lit.length < LOOK_UP.all && far <= LOOK_UP.far && clear(spotOf(tree))) lit.push(spotOf(tree));
  return lit.map((at) => at.map((n) => Number(n.toFixed(5))));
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

/*
 * The forest draws its ponds as they are in places-map/data/water.json, small ones a good deal larger than they are so that they can be seen
 * (scripts/build-places-land.js), and a walk that passes such a pond would lie across it. So each line that it draws goes round those: `CLEAR` metres
 * off the drawn shore, about as much as half of the line's own width there, wherever it is nearer than `TOUCH`, and it leaves its path `EASE` metres before that and after, to bend gently. The way round one may be `LONGEST` times as long.
 */
const CLEAR = 22;
const TOUCH = 12;
const EASE = 40;
const LONGEST = 4;
function drawnPonds(root) {
  const k = Math.cos((51.65 * Math.PI) / 180);
  const lonLat = ([x, y]) => [x / 1000 / k + 0.035, 51.64 - y / 1000]; // the forest's own units: places-map/src/util.js
  const water = read(root, "places-map/data/water.json");
  return areaRings(water.map(({ o, h }) => ({ geometry: { type: "Polygon", coordinates: [o, ...h].map((ring) => ring.map(lonLat)) } })));
}
/** A route as the forest draws it: with fewer points, and off the water, both as it is and as it is drawn. */
const lineMaker = (root, { ponds, bridges }) => {
  const drawn = drawnPonds(root);
  return (route) => roundPonds(roundPonds(simplify(route), ponds, undefined, bridges), drawn, { clear: CLEAR, touch: TOUCH, ease: EASE, deepest: Infinity, longest: LONGEST });
};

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

const allWalks = (root) => ["data/walks.json", "data/walks-trails.json"].flatMap((file) => read(root, file).walks);

/** How many metres the app's own walking route is from a station to a place, and to where a walk sets out. */
const metresApart = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((51.65 * Math.PI) / 180), a[1] - b[1]) * 111320;
const wayToWalk = (id, { lon, lat }, network) => wayFrom(WALK_WAYS[id], [lon, lat], network);
function wayFrom({ name: from, at }, [lon, lat], network) {
  const { route, routeGaps } = routeWalk({ stops: [{ lon: at[0], lat: at[1] }, { lon, lat }] }, network);
  if (!route || routeGaps) throw new Error(`There is no walking route from ${from} to ${lon}, ${lat}`);
  const metres = route.slice(1).reduce((sum, [x, y], i) => sum + network.distanceMetresFn(route[i][1], route[i][0], y, x), 0);
  return { from, metres: Math.round(metres) };
}

/** What the page says of each of its walks, from the data as it stands: its stops with a line about each that has one, and the trees by the way that pay a coin, [lon, lat, kind, tag number]. */
function walkFacts(root = ROOT) {
  const all = allWalks(root);
  const walks = STORY_WALKS.map((id) => {
    const walk = all.find((w) => w.id === id);
    if (!walk) throw new Error(`The homepage tells of the walk "${id}", which is not in the walks data`);
    return walk;
  });
  const five = (n) => Number(n.toFixed(5));
  const isPub = pubFinder(root);
  const treesOf = coinTrees(root);
  const more = (walk, stop) => {
    const tells = lineOf(stop.fact);
    return isPub(walk, stop) ? [{ pub: true }] : tells ? [{ tells }] : [];
  };
  return walks.map((walk) => {
    const trees = treesOf(walk.id);
    return {
      id: walk.id,
      // A note to the editors inside a title is not part of the walk's name.
      name: walk.title.replace(/\s*\([^)]*verify before publishing[^)]*\)/i, ""),
      km: walk.km ?? null,
      from: walk.start.name,
      ...(walk.stops?.length > 1 ? { stops: walk.stops.map((s) => [five(s.lon), five(s.lat), s.name, ...more(walk, s)]) } : {}),
      ...(trees.length ? { trees } : {}),
      ...(WALK_TRAINS[walk.id] ? { train: WALK_TRAINS[walk.id] } : {}),
    };
  });
}

/** Those with the line of each and how it is come to. */
function buildWalks(root) {
  const { walkRoutePieces } = require("../js/walks.js");
  const facts = walkFacts(root);
  const all = new Map(allWalks(root).map((walk) => [walk.id, walk]));
  const network = loadNetwork(root);
  const drawnLine = lineMaker(root, network);
  return facts.map((walk) => {
    const source = all.get(walk.id);
    // A leg with no walkable route is a gap, never a straight line: the longest piece stands for the walk.
    const line = walkRoutePieces(source).sort((a, b) => b.length - a.length)[0] || [];
    return {
      ...walk,
      line: drawnLine(line).map((point) => point.map((n) => Number(n.toFixed(5)))),
      ...(WALK_WAYS[walk.id] ? { way: wayToWalk(walk.id, source.start, network) } : {}),
    };
  });
}
/** The short name of each of a walk's own stops, or null for a station. All of them are there, none too long, and none of a stop that the walk no longer has. */
function shortNames({ id, stops }) {
  const left = new Map(Object.entries(SHORT[id]));
  const names = ownStops({ stops }).map(([, , name]) => {
    if (/ station$/.test(name)) return null;
    const short = left.get(name);
    if (!short || short.length > NAME_LONG) throw new Error(`The stop "${name}" of the walk "${id}" needs a short name of up to ${NAME_LONG} characters in SHORT (scripts/build-home-story.js)`);
    left.delete(name);
    return short;
  });
  if (left.size) throw new Error(`The walk "${id}" has no stop "${[...left.keys()].join('", "')}" (SHORT, scripts/build-home-story.js)`);
  return names;
}
/** What the forest needs of them: the line of each, and the places of its stops, each with its short name. */
const drawnWalks = (walks) => walks.map((w) => ({ id: w.id, stops: ownStops(w).map(([lon, lat], i) => [lon, lat, ...(shortNames(w)[i] ? [shortNames(w)[i]] : [])]), line: w.line }));

/** The app's own walking routes to the pastures (js/routing.js over the local paths and roads). */
function buildCowRoutes(root) {
  const network = loadNetwork(root);
  const drawnLine = lineMaker(root, network);
  const { name: from, at } = COWS_FROM;
  const way = (to) => {
    const { route, routeGaps, km } = routeWalk({ stops: [at, to].map(([lon, lat]) => ({ lon, lat })) }, network);
    if (!route || routeGaps) throw new Error(`There is no walking route from ${from} to the cows at ${to}`);
    return { line: drawnLine(route), metres: Math.round(km * 1000) };
  };
  return COW_ROUTES.map(({ to, own }) => ({ from, line: way(to).line, ...(own ? { metres: way(own).metres } : {}) }));
}

/**
 * The walk round the veteran trees: its line as the forest draws it. The trees that the page introduces have to be those of the walk, in its order.
 */
function buildRound(root) {
  const { walkRoutePieces } = require("../js/walks.js");
  const walk = allWalks(root).find(({ id }) => id === ROUND);
  const trees = walk?.stops.filter(({ tree }) => tree) || [];
  const tags = trees.map(({ name }) => /tag (\d+)$/.exec(name)?.[1]).join();
  const pieces = walk ? walkRoutePieces(walk) : [];
  if (!walk?.loop || pieces.length !== 1 || tags !== MEET.map(({ tag }) => tag).join()) throw new Error(`The homepage goes round the walk "${ROUND}" by the trees ${MEET.map(({ tag }) => tag)}, and the walks data has ${tags || "none of that"}`);
  const network = loadNetwork(root);
  const line = lineMaker(root, network)(pieces[0]).map((point) => point.map((n) => Number(n.toFixed(5))));
  return { name: walk.title, km: walk.km, line, way: wayToWalk(ROUND, walk.start, network) };
}

/** The app's own walking route from Woodford's station to each of the landmarks on its card in turn. */
function buildSights(root) {
  const network = loadNetwork(root);
  const drawnLine = lineMaker(root, network);
  const drawn = fs.readFileSync(path.join(root, "places-map/src/monuments.js"), "utf8");
  let { name, at } = SIGHT_WALK.from;
  const legs = SIGHT_WALK.to.map((id) => {
    const found = new RegExp(`id: '${id}',[^}]*?x: ([\\d.-]+),\\s*y: ([\\d.-]+),`).exec(drawn);
    if (!found) throw new Error(`places-map/src/monuments.js has no "${id}"`);
    const to = [Number(found[1]), Number(found[2])];
    const { route, routeGaps } = routeWalk({ stops: [at, to].map(([lon, lat]) => ({ lon, lat })) }, network);
    if (!route || routeGaps) throw new Error(`There is no walking route from ${name} to "${id}"`);
    [name, at] = [id, to];
    const metres = route.slice(1).reduce((sum, [x, y], i) => sum + network.distanceMetresFn(route[i][1], route[i][0], y, x), 0);
    return { to: id, metres: Math.round(metres), line: drawnLine(route) };
  });
  return { from: SIGHT_WALK.from.name, legs };
}

/** What each landmark's row says of the walk to it, in the words of the walks' own panels. */
const sightWords = ({ legs }) => Object.fromEntries(legs.map(({ to, metres }, i) => [`walk-${to}`, `${onFoot(metres).takes} ${i ? "further on" : "walk from the station"}`]));

/* ---------- the figures in the page ---------- */
const escapeHtml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const NUMBERS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
function figures(root, data, towns) {
  const inventory = buildInventory(root);
  const sub = Object.fromEntries(inventory.groups.flatMap((g) => g.subfilters.map((s) => [s.key, s.count])));
  const group = Object.fromEntries(inventory.groups.map((g) => [g.key, g.count]));
  const townList = read(root, "data/towns.json").towns;
  const out = {
    total: inventory.total,
    ...Object.fromEntries(Object.entries(sub).map(([k, v]) => [`key-${k}`, v])),
    ...Object.fromEntries(Object.entries(group).map(([k, v]) => [`group-${k}`, v])),
    towns: townList.length,
    walks: allWalks(root).length,
    "walks-here": NUMBERS[FEATURED.length + 1],
    "tagged-trees": data.withTag,
    ...Object.fromEntries(Object.entries(data.counts).map(([k, v]) => [`tree-${k}`, v])),
  };
  const { woodford } = towns;
  for (const k of ["pubs", "cafes", "restaurants", "shops"]) out[`woodford-${k}`] = woodford.keys[k] || 0;
  // The town page's own sum: its public and protected trees as well as the veteran ones.
  out["woodford-trees"] = notableTrees({ veteran: townList.find((town) => town.slug === "woodford").treeCount, ordinary: woodford.ordinary, protected: woodford.protected }).count;
  out["woodford-history"] = woodford.groups.history || 0;
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, typeof v === "string" ? v : formatCount(v)]));
}

// Who was on the throne when a tree probably took root: the reigns the tagged tree's plaque can show.
const REIGNS = [{ from: 1837, to: 1901, monarch: "Queen Victoria" }];

/** The tagged tree's record, in the words the card shows and in the sentence a screen reader gets, and how far it is on foot from the station (`metres`). */
function tagRecord({ tagged, taggedAge }, year, metres) {
  const TAG = tagged.tagNumber;
  const rooted = Math.round((year - taggedAge) / 10) * 10;
  const reign = REIGNS.find((r) => year - taggedAge >= r.from && year - taggedAge <= r.to);
  const species = tagged.commonName.replace(/ Oak$/, " oak");
  const girth = `${Number(tagged.girthMetres).toFixed(2)} m`;
  // A tree that was cut back again and again has put on girth more slowly than the estimate allows for.
  const older = /pollard/i.test(tagged.treeForm) ? "A pollard can be far older." : "";
  return {
    "tag-number": TAG,
    "tag-species": species,
    "tag-girth": girth,
    "tag-age": `about ${taggedAge}`,
    "tag-reign": `${reign.monarch} was on the throne when this tree took root`,
    "tag-rooted": `Around ${rooted}, going by its girth.`,
    "tag-older": older,
    "tag-here": `This one is ${/^(8|11|18)\b/.test(onFoot(metres).takes) ? "an" : "a"} ${Number.parseInt(onFoot(metres).takes, 10)}-minute walk from ${LOUGHTON.name}.`,
    "tag-spoken": `Tag ${TAG} is an ${species}, a ${tagged.treeForm.toLowerCase()}, ${tagged.status.toLowerCase()}. It is ${Number(tagged.girthMetres).toFixed(2)} metres round and about ${taggedAge} years old. By its girth it took root around ${rooted}, when ${reign.monarch} was on the throne. ${older}`.trim(),
  };
}

/** The colours that the forest draws the walks in, by their place in the list: the engine's own, so card and map always agree. */
function walkColours() {
  const found = /COLOURS = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(ROOT, "places-map/src/story/walk-lines.js"), "utf8"));
  if (!found) throw new Error("places-map/src/story/walk-lines.js has no COLOURS");
  return found[1].match(/#\w{6}/g);
}
/** and that of the walk round the old trees, which is none of those */
const roundColour = () => /AGED = '(#\w{6})'/.exec(fs.readFileSync(path.join(ROOT, "places-map/src/story/walk-lines.js"), "utf8"))[1];

/** One of the app's own functions, as its script has it. */
function appSource(file, name) {
  const js = fs.readFileSync(path.join(ROOT, "js", file), "utf8");
  const start = js.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`js/${file} has no ${name}`);
  return js.slice(start, js.indexOf("\n}", start) + 2);
}

/** How many trees of the register have a tag that can be looked up, by the app's own rule, in whole thousands. */
function taggedTrees(trees) {
  const isTagged = vm.runInNewContext(`${appSource("normalize.js", "treeTagLabel")}\n${appSource("normalize.js", "treeIsTagged")}\n;treeIsTagged`);
  return Math.floor(trees.filter(isTagged).length / 1000) * 1000;
}

/** A distance and the time that it takes on foot, in the app's own words: formatDistance in js/normalize.js and walkTimeStr in js/inspector.js. */
function onFoot(metres) {
  const [far, takes] = vm.runInNewContext(`${appSource("normalize.js", "formatDistance")}\n${appSource("inspector.js", "walkTimeStr")}\n;[formatDistance(${metres}), walkTimeStr(${metres})]`);
  return { far, takes: takes.replace("~", "") };
}

/** How the walk's start is reached from the station.  */
const wayThere = ({ way, train }) => {
  if (train) return [`      <p class="walk-from"><strong>By train to ${escapeHtml(train.station)} station</strong>, <span>${escapeHtml(train.of)}</span></p>`];
  if (!way) return [];
  const { far, takes } = onFoot(way.metres);
  return [`      <p class="walk-from"><strong>${takes} walk from ${escapeHtml(way.from)}</strong>, <span>${far}</span></p>`];
};

/** A walk's badge, by its cell in the sheet of them. */
const badge = (w) => `<i class="walk-badge" style="--col:${BADGE_CELLS[w.id]}"></i>`;

/** A stop in the list: its name, and what there is to tell of it. */
const stopItem = ([, , name, { pub, tells } = {}]) => `<li${pub ? ' class="pub"' : ""}><span class="stop-name">${escapeHtml(name)}</span>${tells ? `<span class="tells">. ${escapeHtml(tells)}</span>` : ""}</li>`;

/** What a walk earns: a coin for each of its trees that is checked, in signs and, for a screen reader, in words. */
const pays = ({ trees = [] }) => (trees.length ? ` <span class="pays"><img src="${DIR}/coin-front.webp" width="20" height="20" loading="lazy" alt=""><b aria-hidden="true">+${trees.length}</b><span class="visually-hidden">${trees.length === 1 ? "1 coin" : `${trees.length} coins`} to win</span></span>` : "");

/** The trees that pay, after a walk's stops. */
function treeList(w) {
  const { trees = [] } = w;
  if (!trees.length) return [];
  const [these, each] = trees.length === 1 ? ["this tree", "it"] : ["these trees", "each"];
  return [
    `      <p class="trees-say">Check ${these} by the way and win a coin for ${each}:</p>`,
    `      <ul class="coin-trees">${trees.map(([, , kind, tag]) => `<li>${escapeHtml(kind)}, tag ${tag}</li>`).join(" ")}</ul>`,
  ];
}

const about = (what) => `<p class="walk-about">${escapeHtml(what)}</p>`;
const lengthOf = (w) => `${w.km.toFixed(1)} km`;
// One that ends where it begins has that stop once, as it has one pin on the map.
const isRound = (w) => w.stops.length > 2 && w.stops[0].join() === w.stops.at(-1).join();
const ownStops = (w) => w.stops.slice(0, isRound(w) ? -1 : undefined);
/**
 * All that the page has of a walk: its badge with its name, what there is to see on it, its length, stops and what it earns, and its stops and trees in a list. All but the list goes by on its card
 * (story.js), and all of it is for a screen reader and on paper. `n` is its place in walks.json.
 */
function wayOf(walks, w) {
  const colours = walkColours();
  const n = walks.indexOf(w);
  const stops = ownStops(w);
  return [
    `  <div class="walk-way" data-way="${escapeHtml(w.id)}"${NAMES[w.id] ? ` id="${NAMES[w.id]}"` : ""} data-n="${n}" data-names="${shortNames(w).filter(Boolean).length}" style="--walk:${colours[n % colours.length]}">`,
    `    <div class="walk-named">${badge(w)}<div><h3 id="way-${escapeHtml(w.id)}">${escapeHtml(w.name)}</h3>${about(ABOUT[w.id])}<p><span class="long">${lengthOf(w)}${isRound(w) ? " round" : ""}, ${stops.length} stops</span>${pays(w)} <span class="beta">Beta</span></p></div></div>`,
    '    <div class="walk-list">',
    ...wayThere(w),
    `      <ol aria-labelledby="way-${escapeHtml(w.id)}">${stops.map(stopItem).join(" ")}</ol>`,
    ...treeList(w),
    "    </div>",
    "  </div>",
  ];
}
const inCard = (lines, by = "          ") => lines.map((line) => `\n${by}${line}`).join("");

const lengthRound = ({ km }, veterans) => `<p><span class="long">${lengthOf({ km })} round, ${veterans.length} trees</span>${pays({ trees: veterans })} <span class="beta">Beta</span></p>`;
/** The one that is picked, whose trees are all told of at the next stop. The forest has its line by itself (veteran-walk.json). */
const roundWay = (veterans, round) => [
  `  <div class="walk-way" data-way="${ROUND}" style="--walk:${roundColour()}">`,
  `    <div class="walk-named">${badge({ id: ROUND })}<div><h3 id="way-${ROUND}">${escapeHtml(round.name)}</h3>${about(ROUND_ABOUT)}${lengthRound(round, veterans)}</div></div>`,
  '    <div class="walk-list">',
  ...wayThere(round),
  "    </div>",
  "  </div>",
];

/** The walks card, with a panel for each of the walks that go by there. */
const walkCard = (walks, veterans, round) => inCard(['<div class="walk-ways">', ...FEATURED.flatMap((id) => wayOf(walks, walks.find((w) => w.id === id))), ...roundWay(veterans, round), "</div>"]);

/**
 * The walk round the veteran trees, with its badge, name and length and what it earns, and its trees one under another. story.js tells of those that have `data-told` as
 * each is checked, and tells the map where all of them are.
 */
const meetList = (veterans, { name: walk, km }) => inCard([
  `<div class="tree-walk" style="--walk:${roundColour()}">`,
  `  <div class="walk-named">${badge({ id: ROUND })}<div><h3>${escapeHtml(walk)}</h3>${lengthRound({ km }, veterans)}</div></div>`,
  '  <ul class="veterans">',
  ...veterans.map(({ tag, kind, told, band, at, name, tells }) => `    <li data-tag="${tag}" data-at="${at}" data-kind="${kind}" data-age="${band}"${told ? " data-told" : ""}><strong>${escapeHtml(name)}</strong> <span class="its-tag">Tag ${tag}</span><p>${escapeHtml(tells)}</p></li>`),
  "  </ul>",
  "</div>",
]);

/** Puts every figure into the page. A figure is marked in the markup: data-fig names what an element's text is. */
function updatePage(html, { text, bars, walks, lit, veterans, round }) {
  let out = html.replace(/(<(\w+)[^<>]*\sdata-fig="([\w-]+)"[^<>]*>)[^<]*(<\/\2>)/g, (whole, open, tag, key, close) => {
    if (!(key in text)) throw new Error(`index.html asks for an unknown figure "${key}"`);
    return `${open}${escapeHtml(text[key])}${close}`;
  });
  out = out.replace(/(data-bar="([\w-]+)" style="--h:)\d+%/g, (whole, open, key) => `${open}${bars[key]}%`);
  out = out.replace(/(<!-- story:walks:start -->)[\s\S]*?(\n[ \t]*<!-- story:walks:end -->)/, (whole, start, end) => `${start}${walkCard(walks, veterans, round)}${end}`);
  out = out.replace(/(<!-- story:veterans:start -->)[\s\S]*?(\n[ \t]*<!-- story:veterans:end -->)/, (whole, start, end) => `${start}${meetList(veterans, round)}${end}`);
  return out.replace(/(<section class="stop" data-stop="loughton" data-lit=")[^"]*/, (whole, open) => `${open}${lit.join(" ")}`);
}

/** The app's own numbers of the towns' still pictures. Its script does nothing more where there is no page. */
const buildStills = (root) => vm.runInNewContext(`${fs.readFileSync(path.join(root, "js/places-town-still.js"), "utf8")}
;JSON.stringify({ fills: PLACES_TOWN_STILL_FILLS, pins: PLACES_TOWN_STILL_PINS, phone: PLACES_TOWN_STILL_PHONE, towns: PLACES_TOWN_STILLS })`);

function build(root = ROOT, year = new Date().getFullYear()) {
  const data = collect(root, year);
  const towns = buildTowns(root, data);
  const walks = buildWalks(root);
  const sights = buildSights(root);
  const round = buildRound(root);
  const top = Math.max(...AGES.map(([k]) => data.counts[k]));
  const { metres } = wayFrom(LOUGHTON, spotOf(data.tagged), loadNetwork(root));
  const page = {
    text: { ...figures(root, data, towns), ...tagRecord(data, year, metres), ...sightWords(sights) },
    bars: Object.fromEntries(AGES.map(([k]) => [k, Math.max(6, Math.round((100 * data.counts[k]) / top))])),
    walks,
    veterans: data.veterans,
    round,
    lit: data.lit,
    tagged: { number: data.tagged.tagNumber, at: spotOf(data.tagged) },
  };
  const files = {
    [`${DIR}/grid.json`]: `${JSON.stringify(buildGrid(data))}\n`,
    [`${DIR}/towns.json`]: `${JSON.stringify({ agesIn: year, towns })}\n`,
    [`${DIR}/walks.json`]: `${JSON.stringify(drawnWalks(walks))}\n`,
    [`${DIR}/cow-routes.json`]: `${JSON.stringify(buildCowRoutes(root))}\n`,
    [`${DIR}/veteran-walk.json`]: `${JSON.stringify({ line: round.line })}\n`,
    [`${DIR}/sights.json`]: `${JSON.stringify(sights)}\n`,
    [`${DIR}/stills.json`]: `${buildStills(root)}\n`,
  };
  return { page, files };
}

/**
 * Where the land is in each still picture of the whole forest, into the page's script as the app has it. They change whenever the pictures are drawn
 * anew, and with older ones the opening jumps as the 3D takes over.
 */
function updateLies(script, app) {
  const forest = app.slice(app.indexOf("const PLACES_MAP_STILLS"));
  const lies = ["phone", "tall", "wide"].map((shape) => {
    const [, boxes] = new RegExp(`\\n    ${shape}: \\{\\s+size: [^\\n]*?boxes: (\\[\\[.*?\\]\\])`).exec(forest);
    return `    ${shape}: ${boxes.replace(/,/g, ", ")},\n`;
  });
  const block = /( *const LIES = \{\n)[^}]*(  \};\n)/;
  if (!block.test(script)) throw new Error("assets/home/story.js has no LIES to write");
  return script.replace(block, (all, head, foot) => head + lies.join("") + foot);
}

/** Where the tree that is looked up stands, into the forest's own numbers. */
function updateTagged(constants, { number, at: [lon, lat] }) {
  const line = /(export const TAGGED = \{ number: ')\d+(', lon: )[\d.-]+(, lat: )[\d.-]+/;
  if (!line.test(constants)) throw new Error("places-map/src/constants.js has no TAGGED to write");
  return constants.replace(line, (all, ...parts) => `${parts[0]}${number}${parts[1]}${lon}${parts[2]}${lat}`);
}

/**
 * What the story shows of the app: the app's own elements, taken from its source, so that the homepage loads nothing of the app and is still never behind it.
 * An element is named by its functions and by the name that all of its rules and movements have, with those of the app's tokens that the homepage has none of its own for.
 * It stands between `app element: <name>` and `app element: end` in story.js and in story.css. `without`: classes of it that the story shows nothing of.
 */
const APP_ELEMENTS = {
  "visit stamp": {
    script: ["js/visit-log.js", ["visitFirstWhen", "visitStampText", "visitWelcomeText", "visitStampHtml"]],
    styles: ["css/inspector.css", "visit-stamp"],
    tokens: ["--accent", "--panel-heading-font", "--panel-heading-weight"],
    without: ["sr-only"],
  },
};
function appFunction(source, name) {
  const [found] = new RegExp(`^function ${name}\\([\\s\\S]*?^}$`, "m").exec(source) || [];
  if (!found) throw new Error(`the app has no function ${name}`);
  return found;
}
/* each rule of a style sheet, a whole @media or @keyframes for one, without the comments. */
function topRules(css) {
  const all = [];
  let [depth, from] = [0, 0];
  for (const { 0: part, index } of css.matchAll(/\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'|[{}]/g)) {
    if (part.startsWith("/*") && !depth) from = index + part.length;
    if (part === "{") depth += 1;
    if (part !== "}" || (depth -= 1)) continue;
    all.push(css.slice(from, index + 1).trim());
    from = index + 1;
  }
  return all;
}
function appToken(rules, name) {
  const [light, dark] = [":root", ':root[data-theme="dark"]'].map((of) => rules.filter((rule) => rule.startsWith(`${of} {`)).map((rule) => new RegExp(`${name}: ([^;]+);`).exec(rule)?.[1]).find(Boolean));
  if (!light) throw new Error(`the app has no token ${name}`);
  return { light: `${name}: ${light};`, dark: dark && `${name}: ${dark};` };
}
function between(text, name, inside) {
  const block = new RegExp(`(/\\* app element: ${name}[^\\n]*\\n)[\\s\\S]*?( *\\/\\* app element: end)`);
  if (!block.test(text)) throw new Error(`the story has no place for the app's ${name}`);
  return text.replace(block, (all, head, foot) => `${head}${inside}\n${foot}`);
}
/* The build stops where the copy would not be all of the element, or would say more than of the element: `made` is its functions, `rules` its rules with the name `mark`, `styles` the homepage's own */
function checkElement(root, { of: { styles: [sheet, mark], without }, made, rules, lent, styles }) {
  const stop = (why) => { throw new Error(`the app's ${mark}: ${why}`); };
  const has = (text, name) => new RegExp(`${name}(?![\\w-])`).test(text);
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const sheets = fs.readdirSync(path.join(root, "css")).filter((file) => file.endsWith(".css")).map((file) => `css/${file}`);
  const app = sheets.map(read).join("\n");
  const copy = rules.join("\n");
  if (!rules.length) stop(`${sheet} has no rule of it`);
  for (const file of sheets) if (file !== sheet && read(file).includes(mark)) stop(`${file} has rules of it too`);
  /* a class may be written out, or be a word that is put in */
  const classes = [...made.matchAll(/class="((?:[^"$]|\$\{[^}]*\})*)"/g)].flatMap(([, names]) => [names.replace(/\$\{[^}]*\}/g, " "), ...[...names.matchAll(/"([^"]*)"/g)].map(([, name]) => name)].join(" ").match(/[\w-]+/g) || []);
  for (const name of classes) if (!without.includes(name) && has(app, `\\.${name}`) && !has(copy, `\\.${name}`)) stop(`no rule of .${name} is copied`);
  const moves = (copy.match(/animation(?:-name)?:[^;}]+/g) || []).join(" ");
  for (const [, name] of app.matchAll(/@keyframes ([\w-]+)/g)) if (has(moves, `[\\s,:]${name}`) && !has(copy, `@keyframes ${name}`)) stop(`its movement ${name} is not copied`);
  const roots = [read("assets/home/home.css"), styles].flatMap(topRules).filter((rule) => /^:root\s*\{/.test(rule)).join("\n");
  for (const [, name] of copy.matchAll(/var\((--[\w-]+)/g)) if (!has(`${lent}\n${copy}\n${roots}`, `[\\s{;]${name}(?=:)`)) stop(`the homepage has no ${name}`);
  if (copy.includes("data-theme")) stop("a rule of it is for the app's own switch of light and dark, which the homepage has not");
  const known = [mark, ...classes.map((name) => `.${name}`)];
  for (const rule of rules.filter((one) => one.startsWith("@media"))) {
    for (const inner of topRules(rule.slice(rule.indexOf("{") + 1, -1))) {
      const selector = inner.slice(0, inner.indexOf("{")).trim();
      if (!known.some((name) => selector.includes(name))) stop(`${selector} is in one @media with it, and not of it`);
    }
  }
}
function updateElements(root, script, styles) {
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const base = topRules(read("css/base.css"));
  for (const [name, of] of Object.entries(APP_ELEMENTS)) {
    const [file, functions] = of.script;
    const made = functions.map((fn) => appFunction(read(file), fn)).join("\n");
    script = between(script, name, made);
    const [sheet, mark] = of.styles;
    const tokens = of.tokens.map((token) => appToken(base, token));
    const dark = tokens.map((token) => token.dark).filter(Boolean);
    const lent = [
      `.${mark}-slot { ${tokens.map((token) => token.light).join(" ")} }`,
      ...(dark.length ? [`@media screen and (prefers-color-scheme: dark) { .${mark}-slot { ${dark.join(" ")} } }`] : []),
    ].join("\n");
    const rules = topRules(read(sheet)).filter((rule) => rule.includes(mark));
    checkElement(root, { of, made, rules, lent, styles });
    styles = between(styles, name, [lent, ...rules].join("\n"));
  }
  return { script, styles };
}

/** Writes index.html's figures and the story's files, or with check only names what differs. Returns the stale files. */
function sync({ check = false, root = ROOT } = {}) {
  const townsFile = path.join(root, DIR, "towns.json");
  // A check holds the committed figures to the data, not to today's date.
  const year = check && fs.existsSync(townsFile) ? JSON.parse(fs.readFileSync(townsFile, "utf8")).agesIn : new Date().getFullYear();
  const { page, files } = build(root, year);
  const [script, styles, constants] = ["assets/home/story.js", "assets/home/story.css", "places-map/src/constants.js"];
  const taken = updateElements(root, ...[script, styles].map((file) => fs.readFileSync(path.join(root, file), "utf8")));
  const wanted = {
    ...files,
    "index.html": updatePage(fs.readFileSync(path.join(root, "index.html"), "utf8"), page),
    [script]: updateLies(taken.script, fs.readFileSync(path.join(root, "js/places-map.js"), "utf8")),
    [styles]: taken.styles,
    [constants]: updateTagged(fs.readFileSync(path.join(root, constants), "utf8"), page.tagged),
  };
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

module.exports = { lineOf, sync, updateElements, build, updatePage, simplify, ageEstimator, buildWalks, walkFacts, BADGE_CELLS, FEATURED, STORY_WALKS, ABOUT, meet, MEET, ROUND, buildRound, shortNames };

if (require.main === module) {
  const check = process.argv.includes("--check");
  const { stale } = sync({ check });
  if (stale.length && check) {
    console.error(`Out of date: ${stale.join(", ")}. Run: node scripts/build-home-story.js`);
    process.exit(1);
  }
  console.log(stale.length ? `Updated: ${stale.join(", ")}` : "The homepage story already matches the data.");
}
