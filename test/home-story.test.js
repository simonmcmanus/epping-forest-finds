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
  assert.match(text(stop("food")), new RegExp(`${sub.restaurants} restaurants ${sub.cafes} cafés ${sub.pubs} pubs and bars`));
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
  assert.equal(sum(ages), number(/the ([\d,]+) trunks/));
});

test("ages are the app's own estimate, and move on only with the year they are reckoned in", () => {
  const tree = { latinName: "Quercus robur", girthMetres: 4.65, dateGpsd: "2008-03-27" };
  assert.equal(story.ageEstimator(2026)(tree), story.ageEstimator(2025)(tree) + 1);
  assert.equal(story.ageEstimator(2026)({ latinName: "Quercus robur", girthMetres: 0 }), null);
});

test("each walk wears its own badge, whatever order the walks come in and whatever is added", () => {
  const walks = json("assets/home/story/walks.json");
  const source = ["data/walks.json", "data/walks-trails.json"].flatMap((file) => json(file).walks);
  assert.deepEqual(walks.map((w) => w.id), source.map((w) => w.id));
  for (const walk of walks) assert.equal(walk.badge, story.BADGE_CELLS[walk.id] ?? story.FALLBACK_BADGE, walk.id);
  const cells = Object.values(story.BADGE_CELLS);
  assert.equal(new Set(cells).size, cells.length, "no two walks share a cell");
  const strip = stop("walks");
  for (const walk of walks) {
    assert.match(strip, new RegExp(`<li data-walk="${walk.id}"[^>]*><i class="walk-badge" style="--col:${walk.badge % 11};--row:${Math.floor(walk.badge / 11)}">`));
  }
});

test("a walk's simplified route keeps its ends and its corners", () => {
  const line = [[0, 51], [0.001, 51], [0.002, 51], [0.002, 51.002]];
  assert.deepEqual(story.simplify(line), [[0, 51], [0.002, 51], [0.002, 51.002]]);
});

test("the story's files stay small", () => {
  for (const [file, limit] of [["grid.json", 60000], ["walks.json", 40000], ["towns.json", 8000]]) {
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
