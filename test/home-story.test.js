"use strict";
// The homepage story's figures and files are generated (scripts/build-home-story.js): nothing in them is typed, and a
// reader never meets a stale one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const story = require("../scripts/build-home-story.js");
const { buildInventory } = require("../scripts/report/map-inventory.js");
const { formatCount, readCounts } = require("../scripts/count-datasets.js");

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
  assert.match(text(stop("trees")), new RegExp(`${formatCount(readCounts(ROOT).veteranTrees)} on record`));
  assert.match(text(stop("filters")), new RegExp(`${formatCount(inventory.total)} places and features`));
});

test("the trees by type add up to the register, and by age to the measured trunks", () => {
  const html = text(stop("trees"));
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

test("a town's card has the same six figures as the town's own page", (t) => {
  const figures = ownFigures(t);
  for (const town of ["woodford", "loughton"]) {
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

test("each walk wears its own badge, whatever order the walks come in and whatever is added", () => {
  const walks = json("assets/home/story/walks.json");
  const source = ["data/walks.json", "data/walks-trails.json"].flatMap((file) => json(file).walks);
  assert.deepEqual(walks.map((w) => w.id).sort(), source.map((w) => w.id).sort());
  for (const walk of walks) assert.equal(walk.badge, story.BADGE_CELLS[walk.id] ?? story.FALLBACK_BADGE, walk.id);
  const cells = Object.values(story.BADGE_CELLS);
  assert.equal(new Set(cells).size, cells.length, "no two walks share a cell");
  const card = stop("walks");
  for (const walk of walks) {
    assert.match(card, new RegExp(`<li data-walk="${walk.id}"[^>]*><div[^>]*><i class="walk-badge" style="--col:${walk.badge % 11};--row:${Math.floor(walk.badge / 11)}">`));
  }
});

const FEATURED = ["turpins-trail", "loughton-pub-trail"];
const sourceWalks = () => ["data/walks.json", "data/walks-trails.json"].flatMap((file) => json(file).walks);

test("the Turpin walk and the pub trail lead the walks, and the rest keep their order", () => {
  const others = sourceWalks().map((w) => w.id).filter((id) => !FEATURED.includes(id));
  assert.deepEqual(json("assets/home/story/walks.json").map((w) => w.id), [...FEATURED, ...others]);
});

test("the walks card has the featured two on tiles, each with its question, with their stops, the others in a row, and the length of each that is known", () => {
  const walks = json("assets/home/story/walks.json");
  const said = (html) => [...html.matchAll(/<li data-walk="([^"]+)".*?<\/li>/g)].map(([li, id]) => [id, text(li).trim().replace(" ,", ",")]);
  const [, tiles, ways, others] = /(<ul class="facts walk-tiles"[\s\S]*?<\/ul>)\s*(<div class="walk-ways">[\s\S]*?<\/div>\s*<\/div>)\s*(<div class="walk-more"[\s\S]*?<\/ul>)/.exec(stop("walks"));
  const km = (w, before) => (w.km ? `${before}${w.km.toFixed(1)} km` : "");
  const plain = (name) => name.replace(/&/g, "&amp;");
  const pays = ({ trees = [] }) => (trees.length ? ` +${trees.length} ${trees.length === 1 ? "1 coin" : `${trees.length} coins`} to win` : "");
  assert.deepEqual([...tiles.matchAll(/data-ask="(.*?)"/g)].map((m) => m[1]), ["More history? Why not try Turpin's trail?", "Or how about a scenic pub crawl?"]);
  assert.deepEqual(said(tiles), walks.slice(0, 2).map((w) => [w.id, `${plain(w.name)}${km(w, " ")}${pays(w)}`]));
  assert.deepEqual(said(others), walks.slice(2).map((w) => [w.id, `${plain(w.name)}${km(w, ", ")}${pays(w)}`]));
  const lists = [...ways.matchAll(/<ol [\s\S]*?<\/ol>/g)].map(([list]) => [...list.matchAll(/<span class="stop-name">(.*?)<\/span>/g)].map((m) => m[1]));
  assert.deepEqual(lists, walks.slice(0, 2).map((w) => w.stops.map((s) => s[2]).filter((name, i, all) => all.indexOf(name) === i)), "a round has the stop that it comes back to once");
  const names = [...ways.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map(([, name]) => text(name).trim());
  assert.deepEqual(names, walks.slice(0, 2).map((w, i) => `${plain(w.name)}${km(w, " ")}${i === 1 ? " round" : ""}`), "each under its name and length");
  assert.match(others, new RegExp(`aria-label="The other ${walks.length - 2} walks"`));
});

test("each walk has in the card the colour that the forest draws it in", () => {
  const drawn = /COLOURS = \[(.*?)\]/.exec(read("places-map/src/story/walk-lines.js"))[1].match(/#\w{6}/g);
  const shown = [...stop("walks").matchAll(/<li data-walk="[^"]+" style="--walk:(#\w{6})"[^>]*>/g)].map((m) => m[1]);
  assert.equal(shown.length, json("assets/home/story/walks.json").length);
  shown.forEach((colour, n) => assert.equal(colour, drawn[n % drawn.length]));
});

test("where each walk sets out is named", () => {
  const source = new Map(sourceWalks().map((w) => [w.id, w.start.name]));
  for (const walk of json("assets/home/story/walks.json")) assert.equal(walk.from, source.get(walk.id), walk.id);
});

test("a featured walk that leaves the data stops the build, by name", (t) => {
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "story-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, "data"));
  for (const file of ["data/walks.json", "data/walks-trails.json"]) {
    const walks = json(file).walks.filter((w) => w.id !== "loughton-pub-trail");
    fs.writeFileSync(path.join(root, file), JSON.stringify({ walks }));
  }
  assert.throws(() => story.buildWalks(root), /features the walk "loughton-pub-trail"/);
});

test("each walk's line stays within 3 m of its real route", () => {
  const { walkRoutePieces } = require("../js/walks.js");
  const metres = 111195;
  const k = Math.cos((51.65 * Math.PI) / 180);
  const xy = ([lon, lat]) => [lon * k * metres, lat * metres];
  const away = (p, a, b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };
  const source = new Map(sourceWalks().map((w) => [w.id, w]));
  for (const walk of json("assets/home/story/walks.json")) {
    const real = walkRoutePieces(source.get(walk.id)).sort((a, b) => b.length - a.length)[0] || [];
    const line = walk.line.map(xy);
    let worst = 0;
    for (const point of real) {
      const p = xy(point);
      worst = Math.max(worst, Math.min(...line.map((a, i) => away(p, a, line[i + 1] || a))));
    }
    assert.ok(worst <= 3, `${walk.id}: ${worst.toFixed(1)} m`);
  }
});

test("the featured walks name their stops in walking order, where the data puts them", () => {
  const source = new Map(json("data/walks.json").walks.map((w) => [w.id, w]));
  const walks = json("assets/home/story/walks.json");
  for (const id of FEATURED) {
    const expected = source.get(id).stops.map((s) => [Number(s.lon.toFixed(5)), Number(s.lat.toFixed(5)), s.name]);
    assert.deepEqual(walks.find((w) => w.id === id).stops.map((s) => s.slice(0, 3)), expected, id);
  }
});

test("every stop with a fact in the walks' data has one short line about it, written from that fact as it stands", () => {
  const walks = new Map(json("assets/home/story/walks.json").map((w) => [w.id, w]));
  const facts = new Set();
  for (const { id, stops = [] } of sourceWalks()) {
    if (stops.length < 2) continue;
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

test("the pubs of the pub walks are marked for the map, and nothing else is", () => {
  const pubs = Object.fromEntries(json("assets/home/story/walks.json").map((w) => [w.id, (w.stops || []).filter((s) => s[3]?.pub).map((s) => s[2])]).filter(([, names]) => names.length));
  assert.deepEqual(pubs["loughton-pub-trail"], ["The Victoria Tavern", "Gardeners Arms", "The Foresters Arms", "Robin Hood", "The Hollybush"]);
  assert.deepEqual(Object.keys(pubs).sort(), sourceWalks().filter((w) => w.tag === "pubs").map((w) => w.id).sort());
  const stations = Object.values(pubs).flat().filter((name) => /station$/.test(name));
  assert.deepEqual(stations, []);
});

test("Loughton's card names the walk that sets out there, with its length, badge and colour", () => {
  const walks = json("assets/home/story/walks.json");
  const walk = walks.find((w) => w.id === "save-the-forest");
  const [line, colour] = /<p class="walk-here" data-walk-here aria-hidden="true" style="--walk:(#\w{6})">.*?<\/p>/.exec(stop("loughton"));
  assert.equal(text(line).trim().replace(" ,", ","), `Walk from here: ${walk.name}, ${walk.km.toFixed(1)} km`);
  assert.ok(line.includes(`--col:${walk.badge % 11};--row:${Math.floor(walk.badge / 11)}`));
  assert.ok(stop("walks").includes(`<li data-walk="save-the-forest" style="--walk:${colour}">`));
});

test("each walk has the trees by it that the app pays a coin for, and no other, in walking order, and the page says how many there are", () => {
  const { checkpointEarnsCoin } = require("../js/walks.js");
  const { checkpoints } = json("data/walk-checkpoints.json");
  const walks = json("assets/home/story/walks.json");
  for (const walk of walks) {
    const paid = checkpoints.filter((cp) => cp.walk === walk.id && checkpointEarnsCoin(cp)).sort((a, b) => a.order - b.order);
    assert.deepEqual((walk.trees || []).map(([lon, lat, , tag]) => [lon, lat, tag]), paid.map((cp) => [Number(cp.lon.toFixed(5)), Number(cp.lat.toFixed(5)), cp.feature.recordNumber]), walk.id);
  }
  const trees = (html) => [...html.matchAll(/<ul class="coin-trees[^>]*>(.*?)<\/ul>/g)].map(([, list]) => [...list.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]));
  assert.deepEqual(trees(stop("loughton")), [["English oak, tag 7163", "Common beech, tag 18197"]]);
  assert.match(text(stop("loughton")), /2 coins to win/);
  assert.deepEqual(trees(stop("walks")), walks.slice(0, 2).map((w) => w.trees.map(([, , kind, tag]) => `${kind}, tag ${tag}`)));
});

test("a walk's simplified route keeps its ends and its corners", () => {
  const line = [[0, 51], [0.001, 51], [0.002, 51], [0.002, 51.002]];
  assert.deepEqual(story.simplify(line), [[0, 51], [0.002, 51], [0.002, 51.002]]);
});

test("the story's files stay small", () => {
  for (const [file, limit] of [["grid.json", 60000], ["walks.json", 60000], ["towns.json", 8000]]) {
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
