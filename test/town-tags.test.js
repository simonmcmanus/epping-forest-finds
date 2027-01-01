// The names over the flat places map are those of the 3D forest: the same text, the same station sign and the same point for their
// line. The app cannot import the 3D map's modules, so its table (TOWN_TAGS, js/towns.js) is checked against what they work out.
// Which side each stands on is checked against the live 3D map in test/e2e/84-places-map-labels.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TOWN_TAGS, townTagLines, placeTownTags } = require("../js/towns.js");
const { engine, layout } = require("../scripts/build-places-map.js");

test("each town is named on the flat map with the text, sign and point the 3D forest gives it", async () => {
  const world = await layout();
  const { xy } = await engine("util.js");
  const towns = require("../data/towns.json").towns;
  assert.deepEqual(Object.keys(TOWN_TAGS).sort(), towns.map((town) => town.slug).sort());
  for (const town of world.towns) {
    const tag = TOWN_TAGS[town.slug];
    assert.equal(towns.find((entry) => entry.slug === town.slug).name, town.name);
    const station = world.stations[town.station];
    assert.equal(tag.sign, station ? (station[3] ? "underground" : "overground") : null, `${town.slug}'s sign`);
    const [x, y] = xy(...tag.at);
    const [wantX, wantY] = station ? [station[1], station[2]] : town.c;
    assert.ok(Math.hypot(x - wantX, y - wantY) < 0.5, `${town.slug}'s line leads where the 3D one does`);
  }
});

test("a long town name takes two lines only where there is little room, as in the 3D forest", () => {
  assert.deepEqual(townTagLines("Buckhurst Hill", true), ["Buckhurst", "Hill"]);
  assert.deepEqual(townTagLines("Buckhurst Hill", false), ["Buckhurst Hill"]);
  assert.deepEqual(townTagLines("Chingford", true), ["Chingford"]);
});

const view = { x: 0, y: 0, width: 393, height: 260 };
const options = { margin: 8, gap: 5, clear: 10 };
const tag = (slug, side, y, more = {}) => ({ slug, side, x: 196, y, w: 100, h: 26, ...more });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const rects = (tags, spots) => tags.filter((t) => spots[t.slug]).map((t) => ({ slug: t.slug, ...spots[t.slug], w: t.w, h: t.h }));

test("town names stand in two columns beside the land, north to south, inside the clear map and never overlapping", () => {
  const land = () => [120, 270];
  const tags = [tag("a", "left", 900, { land }), tag("b", "left", 40, { land }), tag("c", "left", 41, { land }), tag("d", "right", -200, { land }), tag("e", "right", 42, { land })];
  const spots = placeTownTags(tags, view, options);
  const all = rects(tags, spots);
  assert.equal(all.length, 5);
  for (const r of all) assert.ok(r.x >= 8 && r.x + r.w <= 385 && r.y >= 8 && r.y + r.h <= 252, `${r.slug} is in the clear map`);
  for (const a of all) for (const b of all) if (a !== b) assert.ok(!overlap(a, b), `${a.slug} over ${b.slug}`);
  assert.equal(spots.b.x, 120 - 10 - 100, "just off the land on the left");
  assert.equal(spots.e.x, 270 + 10, "and on the right");
  assert.ok(spots.b.y < spots.c.y && spots.c.y < spots.a.y);
  assert.equal(placeTownTags([tag("f", "left", 100, { land: () => [2, 390] })], view, options).f.x, 8, "at the edge where the land fills the screen");
});

test("town names keep clear of the reader's dot, and where there is no room the last is left out and never the current one", () => {
  const you = { x: 0, y: 90, w: 200, h: 40 };
  const spots = placeTownTags([tag("a", "left", 110, { x: 100 })], view, { ...options, avoid: [you] });
  assert.ok(!overlap({ ...spots.a, w: 100, h: 26 }, you));
  const tags = [tag("a", "left", 10), tag("b", "left", 20), tag("c", "left", 30, { current: true })];
  const tight = placeTownTags(tags, { ...view, height: 75 }, options);
  assert.deepEqual(Object.keys(tight).sort(), ["a", "c"]);
});

test("floating edge controls move only the town labels they would obscure, inboard without changing the row", () => {
  const land = () => [90, 380];
  const tags = [
    tag("west", "left", 145, { land }),
    tag("epping", "right", 55, { land }),
    tag("theydon-bois", "right", 145, { land }),
    tag("loughton", "right", 205, { land }),
  ];
  const controls = [{ x: 330, y: 119, w: 52, h: 52 }, { x: 330, y: 179, w: 52, h: 52 }];
  const original = placeTownTags(tags, view, options);
  const spots = placeTownTags(tags, view, { ...options, edgeAvoid: controls });
  assert.deepEqual(Object.keys(spots), Object.keys(original));
  assert.deepEqual(spots.west, original.west);
  assert.deepEqual(spots.epping, original.epping);
  for (const name of ["theydon-bois", "loughton"]) {
    assert.equal(spots[name].y, original[name].y);
    assert.ok(spots[name].x < original[name].x, name + " is inboard");
  }
  const shown = rects(tags, spots);
  for (const label of shown) {
    for (const control of controls) assert.ok(!overlap(label, control), label.slug + " clears controls");
    for (const other of shown) if (label !== other) assert.ok(!overlap(label, other), label.slug + " clears " + other.slug);
  }
});
