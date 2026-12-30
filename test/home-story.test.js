"use strict";
// The homepage story's figures and files are generated (scripts/build-home-story.js): nothing in them is typed, and a
// reader never meets a stale one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const story = require("../scripts/build-home-story.js");
const { engine } = require("../scripts/build-places-map.js");
const { buildInventory } = require("../scripts/report/map-inventory.js");
const { formatCount, readCounts } = require("../scripts/count-datasets.js");
const { loadNetwork, routeWalk } = require("../scripts/compute-walk-routes.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const json = (file) => JSON.parse(read(file));
const page = () => read("index.html");
const text = (html) => html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const stop = (name) => new RegExp(`<section class="stop[^"]*" data-stop="${name}"[\\s\\S]*?</section>`).exec(page())[0];

test("the story's figures and files match the data", () => {
  assert.deepEqual(story.sync({ check: true }).stale, [], "run npm run sync:counts");
});

test("a hand-typed or stale figure in a stop is put back", () => {
  const built = story.build(ROOT, json("assets/home/story/towns.json").agesIn);
  const stale = page().replace(/(data-fig="key-pubs">)[\d,]+/, "$19,999").replace(/(data-bar="over200" style="--h:)\d+/, "$199");
  assert.notEqual(stale, page());
  assert.equal(story.updatePage(stale, built.page), page());
});

test("the stops quote the map's own counts", () => {
  const inventory = buildInventory(ROOT);
  const sub = Object.fromEntries(inventory.groups.flatMap((g) => g.subfilters.map((s) => [s.key, formatCount(s.count)])));
  // Food counts all that the page its button opens has, and so do the signs on the map.
  const food = inventory.groups.find((g) => g.key === "food").count;
  assert.match(text(stop("food")), new RegExp(`${formatCount(food)} places for food and drink ${sub.restaurants} restaurants ${sub.cafes} cafés ${sub.pubs} pubs and bars ${sub.shops} shops`));
  const { cells, groups } = json("assets/home/story/grid.json");
  const signed = Object.keys(cells).filter((key) => groups[key] === "food").flatMap((key) => cells[key].filter((_, i) => i % 2));
  assert.equal(signed.reduce((a, b) => a + b, 0), food);
  assert.match(text(stop("history")), new RegExp(`${sub.historic} historic sites ${sub.plaques} plaques`));
  assert.match(text(stop("nature")), new RegExp(`${formatCount(readCounts(ROOT).veteranTrees)} veteran trees`));
  assert.match(text(stop("filters")), new RegExp(`${formatCount(inventory.total)} places and features`));
});

test("the trees by type add up to the register, and by age to the measured trunks", () => {
  const html = text(stop("nature"));
  const number = (pattern) => Number(pattern.exec(html)[1].replace(/,/g, ""));
  const kinds = ["beeches", "oaks", "hornbeams", "others"].map((label) => number(new RegExp(`([\\d,]+) ${label}`)));
  const ages = ["under 100", "100 to 149", "150 to 199", "200 or more"].map((label) => number(new RegExp(`([\\d,]+) ${label}`)));
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  assert.equal(sum(kinds), readCounts(ROOT).veteranTrees);
  assert.equal(sum(ages), number(/the girth of ([\d,]+) trunks/));
});

/* the figures on the towns' own pages, as the build writes those */
function ownFigures(t) {
  const { generateTownHubPages } = require("../scripts/generate-find-pages.js");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "story-"));
  t.after(() => {
    fs.unlinkSync(path.join(root, "data"));
    fs.rmSync(root, { recursive: true });
  });
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(root, "app.html"));
  fs.symlinkSync(path.join(ROOT, "data"), path.join(root, "data"));
  generateTownHubPages(root);
  return (town) => {
    const own = fs.readFileSync(path.join(root, "places", town, "index.html"), "utf8");
    return [...own.matchAll(/class="town-stat-count">([^<]+)<\/strong> <span class="town-stat-label">([^<]+)</g)].map(([, n, label]) => `${n} ${label}`);
  };
}

test("Woodford's card has the same six figures as the town's own page", (t) => {
  const figures = ownFigures(t);
  for (const town of ["woodford"]) {
    const card = [...stop(town).matchAll(/<strong data-fig="[\w-]+">([^<]+)<\/strong><span>([^<]+)</g)].map(([, n, label]) => `${n} ${label}`);
    assert.equal(card.length, 6, town);
    assert.deepEqual(card.map((line) => line.replace("pubs and bars", "pubs")).sort(), figures(town).sort(), town);
  }
});

test("the trees that the filters stop names for a town, the veteran ones and those of its streets and parks, are as many as on the town's own page", (t) => {
  const figures = ownFigures(t);
  const towns = Object.entries(json("assets/home/story/towns.json").towns);
  assert.equal(towns.length, 12);
  for (const [slug, town] of towns) {
    const own = figures(slug).find((line) => / notable trees?$/.test(line)) || "0";
    assert.equal(formatCount((town.keys.trees || 0) + (town.ordinary || 0) + (town.protected || 0)), own.split(" ")[0], slug);
  }
});

test("ages are the app's own estimate, and move on only with the year they are reckoned in", () => {
  const tree = { latinName: "Quercus robur", girthMetres: 4.65, dateGpsd: "2008-03-27" };
  assert.equal(story.ageEstimator(2026)(tree), story.ageEstimator(2025)(tree) + 1);
  assert.equal(story.ageEstimator(2026)({ latinName: "Quercus robur", girthMetres: 0 }), null);
});

test("the oak that is looked up beside the herd is the same tree on the card, on the map and in the register, a living veteran with a tag that no other tree has, near the station", async () => {
  const { TAGGED } = await import("../places-map/src/constants.js");
  const card = stop("tag");
  assert.match(card, new RegExp(`data-fig="tag-number">${TAGGED.number}<`));
  const found = json("data/trees/index.json").chunks.flatMap(({ url }) => json(url.replace(/^\//, "")).trees).filter((tree) => tree.tagNumber === TAGGED.number);
  assert.equal(found.length, 1);
  const [{ status, commonName, treeForm, girthMetres, location: { wgs84: { longitude, latitude } } }] = found;
  assert.deepEqual([status, commonName, treeForm], ["Alive", "English Oak", "Veteran Pollard"]);
  assert.ok(card.includes(`${Number(girthMetres).toFixed(2)} m<`), "with its own girth");
  assert.ok(Math.abs(TAGGED.lon - longitude) < 1e-6 && Math.abs(TAGGED.lat - latitude) < 1e-6, "it stands where the register has it");
  const network = loadNetwork(ROOT);
  const { route } = routeWalk({ stops: [{ lon: 0.0555, lat: 51.6413 }, { lon: longitude, lat: latitude }] }, network);
  const metres = route.slice(1).reduce((sum, [x, y], i) => sum + network.distanceMetresFn(route[i][1], route[i][0], y, x), 0);
  assert.ok(metres < 2500, `it is ${metres} m from the station`);
});

test("the card says how many trees have a tag to look up, by the app's own rule for that and in whole thousands, and not how many there are", () => {
  const app = read("js/normalize.js");
  const isTagged = new Function(`${["treeTagLabel", "treeIsTagged"].map((name) => app.slice(app.indexOf(`function ${name}(`), app.indexOf("\n}", app.indexOf(`function ${name}(`)) + 2)).join("\n")}\nreturn treeIsTagged;`)();
  const tagged = register().filter(isTagged).length;
  const said = Number(/<span data-fig="tagged-trees">([\d,]+)<\/span> trees all over the forest have a tag\./.exec(stop("tag"))[1].replace(",", ""));
  assert.ok(said % 1000 === 0 && said <= tagged && tagged < said + 1000, `${said} of ${tagged}`);
  assert.ok(tagged < readCounts(ROOT).veteranTrees);
});

test("the trees round Loughton that the forest is given with it are in the register too, alive and with tags of their own", () => {
  const lit = /data-lit="([^"]+)"/.exec(stop("tag"))[1].split(" ");
  const trees = register();
  const times = new Map();
  for (const { tagNumber } of trees) times.set(tagNumber, (times.get(tagNumber) || 0) + 1);
  const own = new Map(trees.filter(({ status, tagNumber }) => /^alive$/i.test(status || "") && Number(tagNumber) > 0 && times.get(tagNumber) === 1)
    .map(({ tagNumber, location: { wgs84: { longitude, latitude } } }) => [[longitude, latitude].map((n) => Number(n.toFixed(5))).join(), tagNumber]));
  assert.ok(lit.length >= 5, `${lit.length} trees`);
  assert.deepEqual(lit.filter((at) => !own.has(at)), []);
  assert.equal(own.get(lit[0]), /data-fig="tag-number">(\d+)</.exec(stop("tag"))[1], "the first is the one that is looked up");
});

test("the train comes to Loughton for the cows, then come the tree beside them and the walks, each once, and every address that they have had leads to its own part", () => {
  const html = page();
  const names = [...html.matchAll(/<section class="stop[^"]*" data-stop="([\w-]+)"/g)].map(([, name]) => name);
  assert.deepEqual(names.slice(names.indexOf("woodford")), ["woodford", "cows", "tag", "walks", "trees", "filters", "news"]);
  for (const [name, ids] of [["cows", ["loughton", "cows"]], ["tag", ["tag", "buckhurst"]], ["walks", ["walks"]]]) for (const id of ids) assert.match(stop(name), new RegExp(` id="${id}"`), `#${id}`);
  const [cows, tree] = ["cows", "tag"].map((name) => text(stop(name)));
  assert.match(cows, /Want to find the cows\?/);
  assert.match(cows, /Go into Loughton/);
  assert.match(tree, /Find a tree, earn a coin/);
  assert.doesNotMatch(tree, /Knighton|Buckhurst|Go into Loughton/);
  assert.doesNotMatch(cows + tree, /-minute walk|\blive\b|right now/i, "the way is on the cows' rows, and they are not said to be live");
});

test("a page that is built in a later year agrees with itself about how old the trees are", () => {
  const { agesIn } = json("assets/home/story/towns.json");
  const number = (text) => Number(text.replace(/,/g, ""));
  const under = [];
  for (const year of [agesIn, agesIn + 1, agesIn + 5]) {
    const { page: { text: said, veterans }, files } = story.build(ROOT, year);
    assert.equal(JSON.parse(files["assets/home/story/towns.json"]).agesIn, year);
    const { cells } = JSON.parse(files["assets/home/story/grid.json"]);
    const bands = ["under100", "from100", "from150", "over200"];
    for (const band of bands) assert.equal(cells[band].filter((_, i) => i % 2).reduce((a, b) => a + b, 0), number(said[`tree-${band}`]), `${year}: the signs of ${band} count what the card says`);
    assert.equal(bands.reduce((all, band) => all + number(said[`tree-${band}`]), 0), number(said["tree-measured"]), `${year}: every measured trunk has an age`);
    under.push(number(said["tree-under100"]));
    const age = number(/\d+/.exec(said["tag-age"])[0]);
    const rooted = Math.round((year - age) / 10) * 10;
    assert.ok(said["tag-rooted"].startsWith(`Around ${rooted},`) && said["tag-spoken"].includes(`about ${age} years old. By its girth it took root around ${rooted}, when ${said["tag-reign"].replace(" on the throne when this tree took root", "")}`), `${year}: ${said["tag-spoken"]}`);
    assert.ok(year - age >= 1837 && year - age <= 1901, "Victoria's reign");
    for (const { band, tells } of veterans) {
      const old = Number(/about (\d+)/.exec(tells)[1]);
      assert.equal(band, old >= 200 ? "over200" : old >= 150 ? "from150" : old >= 100 ? "from100" : "under100", `${year}: ${tells}`);
    }
  }
  assert.ok(under[0] > under[1] && under[1] > under[2], "and the trees do grow older");
});

// The register as the generator reads it, and the trees that the page introduces from it.
const register = () => json("data/trees/index.json").chunks.flatMap((chunk) => json(chunk.url).trees);
const introduced = () => [...stop("trees").matchAll(/<li data-tag="(\d+)" data-at="([\d.]+),([\d.]+)" data-kind="(\w+)" data-age="(\w+)"(?: data-told)?><strong>([^<]+)<\/strong> <span class="its-tag">([^<]+)<\/span><p>([^<]+)<\/p>/g)].map(([, tag, lon, lat, kind, band, name, label, tells]) => ({ tag, at: [Number(lon), Number(lat)], kind, band, name, label, tells }));

test("the eight veteran trees that the page introduces are those of the app's own walk round them, in its order, and are living, tagged trees of the register, each with its own species, place, girth, age and age group", () => {
  const trees = register();
  const age = story.ageEstimator(json("assets/home/story/towns.json").agesIn);
  assert.deepEqual(introduced().map(({ tag, kind, name }) => [tag, kind, name]), [["4694", "hornbeam", "Hornbeam"], ["2686", "hornbeam", "Hornbeam"], ["20870", "beech", "Common beech"], ["4959", "beech", "Common beech"], ["4951", "beech", "Common beech"], ["20863", "oak", "English oak"], ["6664", "oak", "English oak"], ["2981", "beech", "Common beech"]]);
  const walk = json("data/walks.json").walks.find(({ id }) => id === "veteran-tree-walk");
  assert.deepEqual(introduced().map(({ tag }) => tag), walk.stops.filter(({ tree }) => tree).map(({ name }) => name.split("tag ")[1]));
  for (const { tag, at, band, name, label, tells } of introduced()) {
    const [tree, ...more] = trees.filter((one) => one.tagNumber === tag);
    assert.equal(more.length, 0, tag);
    assert.equal(tree.status, "Alive");
    assert.equal(tree.commonName.toLowerCase(), name.toLowerCase());
    assert.equal(label, `Tag ${tag}`);
    const { longitude, latitude } = tree.location.wgs84;
    assert.ok(Math.abs(at[0] - longitude) < 1e-6 && Math.abs(at[1] - latitude) < 1e-6, `${tag} stands where the register has it`);
    assert.ok(`: ${tells}`.endsWith(`: ${tree.girthMetres.toFixed(2)}\u00a0m round, about ${age(tree)}\u00a0years old.`), tells);
    assert.equal(band, age(tree) >= 200 ? "over200" : "from150");
  }
});

test("what the page says of the girth of each of them is true of the living trees of its kind that have a tag", () => {
  const living = register().filter((one) => one.status === "Alive" && Number(one.tagNumber) > 0 && one.girthMetres > 0);
  const widest = (genus) => living.filter((one) => one.latinName?.startsWith(genus)).sort((a, b) => b.girthMetres - a.girthMetres).map((one) => one.tagNumber);
  const said = Object.fromEntries(introduced().map(({ tag, tells }) => [tag, tells.split(":")[0]]));
  for (const [i, nth] of [[2, "third"], [4, "fifth"], [6, "seventh"]]) assert.equal(said[widest("Fagus")[i]], `The ${nth} widest tagged beech on our record`);
  assert.equal(said[widest("Quercus")[0]], "The widest tagged oak on our record");
  for (const tag of ["4694", "2686"]) {
    assert.equal(said[tag], "One of the widest tagged hornbeams on our record");
    assert.ok(widest("Carpinus").indexOf(tag) < 20);
  }
  for (const tag of ["6664", "2981"]) assert.match(said[tag], /^\d\.\d\d\sm round, about/, "nothing more is said of these");
});

test("a veteran tree that has died, has gone from the register or is no longer what the page says of it stops the build, by its tag", () => {
  const tree = (tagNumber, latinName, girthMetres, more = {}) => ({ tagNumber, latinName, commonName: "A Tree", girthMetres, status: "Alive", location: { wgs84: { longitude: 0.04, latitude: 51.66 } }, ...more });
  const beeches = [["1", 14], ["2", 13], ["4951", 12], ["3", 11], ["4959", 10], ["5", 9], ["20870", 8], ["2981", 7]].map(([tag, girth]) => tree(tag, "Fagus sylvatica", girth));
  const all = [...beeches, tree("20863", "Quercus robur", 5), tree("6664", "Quercus robur", 4.5), tree("2686", "Carpinus betulus", 3.9), tree("4694", "Carpinus betulus", 4)];
  const kindOf = ({ latinName }) => ({ F: "beech", Q: "oak", C: "hornbeam" })[latinName[0]];
  const meet = (list) => story.meet(list, kindOf, () => 170);
  const but = (tag, more) => all.map((one) => (one.tagNumber === tag ? { ...one, ...more } : one));
  assert.deepEqual(meet(all).map(({ tag, band }) => [tag, band]), ["4694", "2686", "20870", "4959", "4951", "20863", "6664", "2981"].map((tag) => [tag, "from150"]));
  assert.throws(() => meet(all.slice(0, -1)), /tag 4694/);
  assert.throws(() => meet(but("20863", { status: "Dead" })), /tag 20863/);
  assert.throws(() => meet(but("2981", { girthMetres: 0 })), /tag 2981/);
  assert.throws(() => meet([...all, tree("9", "Quercus robur", 5.5)]), /Tag 20863 is not "The widest tagged oak/);
  assert.throws(() => meet(but("1", { status: "Dead" })), /Tag 20870 is not "The seventh widest/);
  /* neither a dead tree nor one with no tag on it counts */
  assert.equal(meet([...all, tree("4", "Quercus robur", 9, { status: "Dead" }), tree("0", "Quercus robur", 9)]).length, 8);
});

test("the walk round the veteran trees is on the page as the app has it, with its badge, its length, a coin for each tree and a colour of its own", async () => {
  const walk = json("data/walks.json").walks.find(({ id }) => id === "veteran-tree-walk");
  const { AGED, COLOURS } = await import("../places-map/src/story/walk-lines.js");
  const card = stop("trees");
  assert.match(card, new RegExp(`class="tree-walk" style="--walk:${AGED}"`));
  assert.ok(!COLOURS.includes(AGED));
  assert.match(card, new RegExp(`<i class="walk-badge" style="--col:${story.BADGE_CELLS[walk.id]}">`));
  assert.match(card, new RegExp(`<h3>${walk.title}</h3><p><span class="long">${walk.km.toFixed(1)} km round, 8 trees</span>[^\\n]*\\+8<`));
  const { line } = json("assets/home/story/veteran-walk.json");
  assert.deepEqual(line[0], line.at(-1), "it comes back to where it set out");
  /* the card tells of three, and shows the coins of all */
  assert.equal([...card.matchAll(/ data-told>/g)].length, 3);
});

// in the order in which the page has them
const { FEATURED } = story;
const sourceWalks = () => ["data/walks.json", "data/walks-trails.json"].flatMap((file) => json(file).walks);
let built;
const storyWalks = () => (built ||= story.buildWalks(ROOT));
// the panels on a card, by the walk that each is of
const panels = (html) => new Map([...html.matchAll(/<div class="walk-way" data-way="([^"]+)"[\s\S]*?<\/ol>[\s\S]*?\n +<\/div>\n +<\/div>/g)].map(([panel, id]) => [id, panel]));
const told = () => panels(stop("walks"));

test("the walks go by in the order with the shortest way for the camera, from Loughton through all of them to the one that is picked", () => {
  const middle = (line) => [0, 1].map((i) => (Math.min(...line.map((p) => p[i])) + Math.max(...line.map((p) => p[i]))) / 2);
  const [start, end] = [[0.0555, 51.6413], middle(json("assets/home/story/veteran-walk.json").line)];
  const places = storyWalks().map(({ id, line }) => ({ id, at: middle(line) }));
  const orders = (all) => (all.length ? all.flatMap((one) => orders(all.filter((o) => o !== one)).map((rest) => [one, ...rest])) : [[]]);
  const far = ([a, b], [c, d]) => Math.hypot((a - c) * Math.cos((51.65 * Math.PI) / 180), b - d);
  const way = (order) => [...order.map(({ at }) => at), end].reduce(([sum, from], to) => [sum + far(from, to), to], [0, start])[0];
  const [best] = orders(places).sort((a, b) => way(a) - way(b));
  assert.deepEqual([...FEATURED], best.map(({ id }) => id));
  const colours = new Set([...stop("walks").matchAll(/data-n="(\d+)"/g)].map(([, n]) => n));
  assert.equal(colours.size, FEATURED.length, "and each still has its own place, and so its colour, on the map");
});

test("the walks card has its five walks and no other, with the veteran tree walk for the last, says how many, and #chingford is the walk from there", () => {
  assert.deepEqual(storyWalks().map((w) => w.id), ["save-the-forest", "turpins-trail", "loughton-pub-trail", "royal-hunting-forest"]);
  const ways = [...stop("walks").matchAll(/data-way="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ways, [...FEATURED, "veteran-tree-walk"]);
  assert.deepEqual([...told().keys()], FEATURED, "and all but the last with their stops, as that is told of at the next");
  assert.match(text(stop("walks")).replace(/\s+/g, " "), new RegExp(`How about a walk\\? \\d+ walks to explore\\. Here are ${["no", "one", "two", "three", "four", "five", "six"][ways.length]} \\.`));
  assert.deepEqual([...told()].filter(([, panel]) => /^[^>]* id="chingford"/.test(panel)).map(([id]) => id), ["royal-hunting-forest"]);
  for (const [id, panel] of told()) assert.equal(storyWalks()[Number(/data-n="(\d+)"/.exec(panel)[1])].id, id, "its place among the walks of the forest");
  assert.equal(text(stop("walks")).match(/(\d+) walks to explore/)[1], String(sourceWalks().length), "and it counts them all");
});

test("each walk has its badge, its own name, a line on what there is to see on it, its length and number of stops, and what it earns on its panel", () => {
  const said = [...told()].map(([, panel]) => text(panel.slice(0, panel.indexOf('<div class="walk-list">'))).trim());
  assert.deepEqual(said, [
    "A royal hunting forest Past Henry VIII's hunting lodge to Connaught Water. 1.7 km, 4 stops +1 1 coin to win Beta",
    "Loughton pub trail Five Loughton pubs in one loop from the station. 7.4 km round, 6 stops +4 4 coins to win Beta",
    "Save the forest The loppers who helped save it, and an Iron Age fort. 3.1 km, 3 stops +2 2 coins to win Beta",
    "Turpin's trail Dick Turpin's legends, on a trail from the King's Oak. 2.1 km, 5 stops +1 1 coin to win Beta",
  ]);
  const cells = Object.values(story.BADGE_CELLS);
  assert.equal(new Set(cells).size, cells.length, "no two walks share a badge");
  for (const walk of storyWalks()) {
    assert.ok(!("badge" in walk), `${walk.id}: the map draws no badge, so it is not told of any`);
    if (told().has(walk.id)) assert.match(told().get(walk.id), new RegExp(`<i class="walk-badge" style="--col:${story.BADGE_CELLS[walk.id]}">`));
  }
});

test("each walk has on its panel the colour that the forest draws it in", async () => {
  const { COLOURS } = await engine("story/walk-lines.js");
  for (const [id, panel] of told()) assert.equal(/style="--walk:(#\w{6})"/.exec(panel)[1], COLOURS[storyWalks().findIndex((w) => w.id === id)], id);
});

test("the veteran tree walk has its badge, name, what there is to see, length, trees and coins on the walks card, as at its own stop, in the brown of its line, and the way there from Loughton as the app has it", async () => {
  const { AGED } = await engine("story/walk-lines.js");
  const [, panel] = /(<div class="walk-way" data-way="veteran-tree-walk"[\s\S]*?\n {12}<\/div>)/.exec(stop("walks"));
  assert.equal(/style="--walk:(#\w{6})"/.exec(panel)[1], AGED);
  assert.equal(text(panel).replace(/\s+/g, " ").trim(), "Veteran tree walk Eight great old pollards: hornbeams, beeches and oaks. 3.0 km round, 8 trees +8 8 coins to win Beta 38 min walk from Loughton station , 3.2km");
  const named = (html) => /<i class="walk-badge"[^>]*>|<span class="long">[^<]*<\/span>/g[Symbol.match](html);
  assert.deepEqual(named(panel), named(stop("trees")));
  const { metres, from } = story.buildRound(ROOT).way;
  assert.deepEqual([from, Math.round(metres / 100)], ["Loughton station", 32]);
  const [{ line }, long] = [json("assets/home/story/veteran-walk.json"), ([a, b], [c, d]) => Math.hypot((a - c) * 69000, (b - d) * 111195)];
  assert.ok(metres > long([0.0555, 51.6413], line[0]), "no straight line");
});

test("the homepage's visit stamp is the app's own, what it says and how it looks, and is out of date as soon as the app's changes", () => {
  const app = require("../js/visit-log.js");
  const [script, styles] = [read("assets/home/story.js"), read("assets/home/story.css")];
  const own = /\/\* app element: visit stamp[^\n]*\n([\s\S]*?)\/\* app element: end/.exec(script)[1];
  const stamp = new Function(`${own}\nreturn { visitStampHtml, visitStampText };`)();
  for (const [count, how] of [[1, {}], [1, { from: 0, arrival: true }], [2, { from: 1, arrival: true }], [12, {}]]) {
    assert.equal(stamp.visitStampHtml(count, null, how), app.visitStampHtml(count, null, how));
    assert.deepEqual(stamp.visitStampText(count), app.visitStampText(count));
  }
  const files = ["js/visit-log.js", "css/inspector.css", "css/base.css", "assets/home/home.css"];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "stamp-"));
  const taken = (change) => {
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), change(read(file), file));
    }
    return story.updateElements(root, script, styles);
  };
  assert.deepEqual(taken((text) => text), { script, styles }, "as it is now");
  assert.notEqual(taken((text) => text.replace("<small>Visits</small>", "<small>Been</small>")).script, script);
  assert.notEqual(taken((text) => text.replace("@keyframes visit-stamp-slam {", "@keyframes visit-stamp-slam { 1% { opacity: 0; }")).styles, styles);
  assert.notEqual(taken((text, file) => (file === "css/base.css" ? text.replace("--accent: #2e3a46", "--accent: #123456") : text)).styles, styles);
  assert.throws(() => taken((text) => text.replace("function visitWelcomeText(", "function another(")), /visitWelcomeText/);
  /* what would come here only in part, or with more than the stamp, stops the build */
  const more = (css) => (text) => `${text}\n${css}\n`;
  for (const [file, change, says] of [
    ["css/inspector.css", (text) => text.replaceAll("visit-stamp", "visit-mark"), /has no rule of it/],
    ["css/base.css", more(".visit-stamp { color: red; }"), /css\/base\.css has rules of it too/],
    ["css/base.css", more(".stamp-foot { color: red; }"), /no rule of \.stamp-foot is copied/, (js) => js.replace('class="visit-stamp-copy"', 'class="visit-stamp-copy stamp-foot"')],
    ["css/base.css", more(".is-late { color: red; }"), /no rule of \.is-late is copied/, (js) => js.replace('" is-arriving"', '" is-arriving is-late"')],
    ["css/inspector.css", (text) => text.replaceAll("visit-stamp-slam", "slam"), /movement slam is not copied/],
    ["css/inspector.css", more(".visit-stamp { color: var(--nowhere); }"), /has no --nowhere/],
    ["css/inspector.css", more(':root[data-theme="dark"] .visit-stamp { color: red; }'), /light and dark/],
    ["css/inspector.css", more("@media print { .visit-stamp { color: red; } .tree-detail { color: red; } }"), /\.tree-detail is in one @media/],
  ].map(([file, css, says, js = (text) => text]) => [file, (text, at) => (at === file ? css(text) : at === "js/visit-log.js" ? js(text) : text), says])) {
    assert.throws(() => taken(change), says, `${file}: ${says}`);
  }
});

test("the forest is handed the lines that it draws and the places of the stops on them, each with a short name but for a station, a walk's end not again where it is its start, and nothing else of the walks", () => {
  const names = {
    "royal-hunting-forest": ["Chingford station", "The Royal Forest", "Hunting Lodge", "Connaught Water"],
    "loughton-pub-trail": ["Loughton station", "Victoria Tavern", "Gardeners Arms", "Foresters Arms", "Robin Hood", "The Hollybush"],
    "save-the-forest": ["Lopping Hall", "Willingale plaque", "Loughton Camp"],
    "turpins-trail": ["King's Oak", "Morris shooting", "Turpin's Cave", "Loughton Camp", "Kate's Cellar"],
  };
  const places = (id, stops) => stops.map(([lon, lat]) => [lon, lat]).filter((at, i, all) => !i || i < all.length - 1 || at.join() !== all[0].join()).map((at, i) => (/ station$/.test(names[id][i]) ? at : [...at, names[id][i]]));
  const drawn = json("assets/home/story/walks.json");
  assert.deepEqual(drawn, JSON.parse(JSON.stringify(storyWalks().map(({ id, stops, line }) => ({ id, stops: places(id, stops), line })))));
  for (const [id, panel] of told()) assert.equal(Number(/data-names="(\d+)"/.exec(panel)[1]), drawn.find((w) => w.id === id).stops.filter(([, , name]) => name).length, `${id}: the page knows how many it has`);
});

test("the build stops where a stop of a walk has no short name for the map, or a name is of a stop that has gone", () => {
  const walk = storyWalks().find(({ id }) => id === "save-the-forest");
  const other = (change) => ({ ...walk, stops: change(structuredClone(walk.stops)) });
  assert.deepEqual(story.shortNames(walk), ["Lopping Hall", "Willingale plaque", "Loughton Camp"]);
  assert.throws(() => story.shortNames(other((stops) => { stops[1][2] = "Another plaque"; return stops; })), /"Another plaque".*needs a short name of up to 18 characters/);
  assert.throws(() => story.shortNames(other((stops) => stops.slice(1))), /has no stop "Lopping Hall"/);
});

test("where each walk sets out is named", () => {
  const source = new Map(sourceWalks().map((w) => [w.id, w.start.name]));
  for (const walk of storyWalks()) assert.equal(walk.from, source.get(walk.id), walk.id);
});

test("each walk has the walking way to its start from its station, no straight line and as long as the page says, or the train to the station that it sets out from", () => {
  const app = new Function(`${["normalize.js", "inspector.js"].map((file, i) => {
    const js = read(`js/${file}`);
    const start = js.indexOf(["function formatDistance(", "function walkTimeStr("][i]);
    return js.slice(start, js.indexOf("\n}", start) + 2);
  }).join("\n")}\nreturn (m) => [walkTimeStr(m).replace("~", ""), formatDistance(m)];`)();
  const long = (line) => line.slice(1).reduce((sum, [lon, lat], i) => sum + Math.hypot((lon - line[i][0]) * 69000, (lat - line[i][1]) * 111195), 0);
  const said = Object.fromEntries([...page().matchAll(/data-way="([\w-]+)"[\s\S]*?<\/ol>/g)].map(([html, id]) => [id, /<p class="walk-from[^"]*">(.*?)<\/p>/.exec(html)?.[1]]));
  for (const { id, from, line: [at], way, train } of storyWalks()) {
    if (/ station$/.test(from)) {
      assert.equal(way, undefined, `${id} sets out from ${from}`);
      /* the reader is at Loughton's already, and comes to another by train */
      if (from === "Loughton station") {
        assert.deepEqual([train, said[id]], [undefined, undefined], id);
        continue;
      }
      assert.equal(from, `${train.station} station`);
      const line = json("data/station-lines.json").lines.find(({ stations }) => stations.some(({ name }) => name === train.station));
      assert.equal(train.of, line?.name || "London Overground", `${id}: the line that its station is on`);
      assert.equal(text(said[id]).trim().replace(" ,", ","), `By train to ${from}, ${train.of}`);
      continue;
    }
    assert.equal(train, undefined, `${id} is walked to`);
    assert.equal(way?.from, "Loughton station", id);
    assert.ok(way.metres > long([[0.0555, 51.6413], at]), `${id}: no straight line`);
    const [takes, far] = app(way.metres);
    assert.equal(text(said[id]).trim().replace(" ,", ","), `${takes} walk from Loughton station, ${far}`);
  }
});

test("the walk at Woodford goes from the station to the statue and on to the church by real paths, and each row says how long its part takes", () => {
  const { from, legs } = json("assets/home/story/sights.json");
  assert.equal(from, "Woodford station");
  const long = (line) => line.slice(1).reduce((sum, [lon, lat], i) => sum + Math.hypot((lon - line[i][0]) * 69000, (lat - line[i][1]) * 111195), 0);
  const places = [[0.03402, 51.60681], [0.01919, 51.60403], [0.02635, 51.6142]];
  assert.deepEqual(legs.map(({ to }) => to), [...page().matchAll(/data-sight="([\w-]+)"/g)].map(([, id]) => id));
  for (const [i, { to, metres, line }] of legs.entries()) {
    assert.ok(long([places[i], line[0]]) < 30 && long([line.at(-1), places[i + 1]]) < 30, `${to}: from the one before to its own place`);
    assert.ok(Math.abs(long(line) - metres) < metres * 0.02, `${to}: ${metres} m, and its line is ${long(line)}`);
    assert.ok(metres > long([places[i], places[i + 1]]), `${to}: no straight line`);
    const said = new RegExp(`data-fig="walk-${to}">([^<]+)<`).exec(page())[1];
    assert.equal(said, `${Math.round(metres / (5000 / 60))} min ${i ? "further on" : "walk from the station"}`);
  }
});

test("a featured walk that leaves the data stops the build, by name", (t) => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "story-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, "data"));
  for (const file of ["data/walks.json", "data/walks-trails.json"]) {
    const walks = json(file).walks.filter((w) => w.id !== "loughton-pub-trail");
    fs.writeFileSync(path.join(root, file), JSON.stringify({ walks }));
  }
  assert.throws(() => story.buildWalks(root), /tells of the walk "loughton-pub-trail"/);
});

test("each walk's line stays within 3 m of its real route, but beside a pond, which is drawn larger than it is", () => {
  const ponds = json("places-map/data/water.json").map(({ o }) => o.map(([x, y]) => [x / 1000 / Math.cos((51.65 * Math.PI) / 180) + 0.035, 51.64 - y / 1000]));
  const { walkRoutePieces } = require("../js/walks.js");
  const metres = 111195;
  const k = Math.cos((51.65 * Math.PI) / 180);
  const xy = ([lon, lat]) => [lon * k * metres, lat * metres];
  const away = (p, a, b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };
  const shores = ponds.map((o) => o.map(xy));
  const crossings = (o, [x, y]) => o.filter(([a, b], i) => i && (b > y) !== (o[i - 1][1] > y) && x < ((o[i - 1][0] - a) * (y - b)) / (o[i - 1][1] - b) + a).length;
  const source = new Map(sourceWalks().map((w) => [w.id, w]));
  for (const walk of storyWalks()) {
    const real = walkRoutePieces(source.get(walk.id)).sort((a, b) => b.length - a.length)[0] || [];
    const line = walk.line.map(xy);
    let worst = 0;
    for (const point of real) {
      const p = xy(point);
      if (shores.some((o) => o.some((a, i) => i && away(p, o[i - 1], a) < 80) || crossings(o, p) % 2)) continue;
      worst = Math.max(worst, Math.min(...line.map((a, i) => away(p, a, line[i + 1] || a))));
    }
    assert.ok(worst <= 3, `${walk.id}: ${worst.toFixed(1)} m`);
  }
});

test("the featured walks name their stops in walking order, where the data puts them", () => {
  const source = new Map(json("data/walks.json").walks.map((w) => [w.id, w]));
  const walks = storyWalks();
  for (const id of FEATURED) {
    const expected = source.get(id).stops.map((s) => [Number(s.lon.toFixed(5)), Number(s.lat.toFixed(5)), s.name]);
    assert.deepEqual(walks.find((w) => w.id === id).stops.map((s) => s.slice(0, 3)), expected, id);
  }
});

test("every stop with a fact in the walks' data has one short line about it, written from that fact as it stands", () => {
  const walks = new Map(storyWalks().map((w) => [w.id, w]));
  const facts = new Set();
  for (const { id, stops = [] } of sourceWalks()) {
    if (!walks.has(id)) continue;
    stops.forEach((stop, i) => {
      const { tells } = walks.get(id).stops[i][3] || {};
      if (!stop.fact) return assert.equal(tells, undefined, `${id}: ${stop.name} has a line and no fact`);
      facts.add(stop.fact);
      assert.ok(tells, `${id}: write a line for ${stop.name} from its fact, in scripts/home-walk-lines.json`);
      assert.ok(tells.length <= 80 && !/\u2014/.test(tells), `${id}: ${tells}`);
      assert.equal(tells, story.lineOf(stop.fact));
    });
  }
  for (const { fact, line } of json("scripts/home-walk-lines.json")) assert.ok(facts.has(fact), `"${line}" is written from a fact that has changed or gone`);
  assert.equal(story.lineOf(`${"An Iron Age hillfort. ".repeat(5)}`), undefined, "a long fact with no line of its own has none");
});

test("the pubs of the pub walks are marked, and nothing else is", () => {
  const pubs = Object.fromEntries(storyWalks().map((w) => [w.id, (w.stops || []).filter((s) => s[3]?.pub).map((s) => s[2])]).filter(([, names]) => names.length));
  assert.deepEqual(pubs["loughton-pub-trail"], ["The Victoria Tavern", "Gardeners Arms", "The Foresters Arms", "Robin Hood", "The Hollybush"]);
  assert.deepEqual(Object.keys(pubs).sort(), ["loughton-pub-trail"]);
  const stations = Object.values(pubs).flat().filter((name) => /station$/.test(name));
  assert.deepEqual(stations, []);
});

test("each walk has the trees by it that the app pays a coin for, and no other, in walking order, and the page says how many there are", () => {
  const { checkpointEarnsCoin } = require("../js/walks.js");
  const { checkpoints } = json("data/walk-checkpoints.json");
  const walks = storyWalks();
  for (const walk of walks) {
    const paid = checkpoints.filter((cp) => cp.walk === walk.id && checkpointEarnsCoin(cp)).sort((a, b) => a.order - b.order);
    assert.deepEqual((walk.trees || []).map(([lon, lat, , tag]) => [lon, lat, tag]), paid.map((cp) => [Number(cp.lon.toFixed(5)), Number(cp.lat.toFixed(5)), cp.feature.recordNumber]), walk.id);
  }
  const trees = (html) => [...html.matchAll(/<ul class="coin-trees[^>]*>(.*?)<\/ul>/g)].map(([, list]) => [...list.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1]));
  assert.deepEqual(trees(stop("walks")), FEATURED.map((id) => walks.find((w) => w.id === id)).map((w) => w.trees.map(([, , kind, tag]) => `${kind}, tag ${tag}`)));
});

test("a walk's simplified route keeps its ends and its corners", () => {
  const line = [[0, 51], [0.001, 51], [0.002, 51], [0.002, 51.002]];
  assert.deepEqual(story.simplify(line), [[0, 51], [0.002, 51], [0.002, 51.002]]);
});

test("the story's files stay small", () => {
  for (const [file, limit] of [["grid.json", 60000], ["walks.json", 8000], ["towns.json", 8000]]) {
    assert.ok(fs.statSync(path.join(ROOT, "assets/home/story", file)).size < limit, file);
  }
});

test("the homepage asks once, for the beta waiting list, in the words the endpoint records", () => {
  const { CONSENT_WORDING } = require("../netlify/functions/subscribe.js");
  const html = page();
  assert.equal(html.match(/<form /g).length, 1);
  assert.ok(html.includes(`<p class="signup-intro" id="signupConsent">${CONSENT_WORDING}</p>`));
  assert.match(CONSENT_WORDING, /beta waiting list.*news about the app.*weekly Epping Forest Ledger/);
  assert.match(read("terms.html"), /“Join the waiting list” button/);
});
