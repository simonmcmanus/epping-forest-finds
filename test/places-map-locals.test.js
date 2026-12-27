// The painted pubs, churches and landmarks of a town that stands by itself: each on its real place, beside its road and not in it,
// large enough to stand out, with only what would hide it cleared (scripts/settle-places-map.js, places-map/src/frontage.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");

const ROOT = path.join(__dirname, "..");
const METRE = 1 / 111.2;
const read = (file) => fs.readFileSync(path.join(ROOT, file));

/* the map as it is built, with data/places-map/buildings.json, every building of a town where it stands */
async function raised() {
  const [{ buildWorld }, { adjust, parse, seat }, { roads }, { distLine }, { kerb }, { xy }, frontage, stature] = await Promise.all(
    ["world.js", "buildings.js", "heading.js", "util.js", "stature.js", "util.js", "frontage.js", "stature.js"].map(engine));
  const own = parse(JSON.parse(read("data/places-map/buildings.json")));
  const W = buildWorld();
  adjust(W, own);
  for (const m of W.locals) seat(W, m);
  const all = [...W.marks, ...W.locals].filter((m) => m.town);
  const ways = roads(all.map((m) => m.id), (slug) => read(`data/places-map/towns/${slug}.bin`), 3);
  return { W, all, own, ways, distLine, kerb, xy, frontage, stature };
}

test("in a raised town every painted pub, church and landmark stands within 60 m of its real place, but for one that is on the rails or the edge of the land there", async () => {
  const { W, all, own, xy, frontage } = await raised();
  const far = all.map((m) => {
    const [x, y] = xy(m.x, m.y);
    const { east = 0, north = 0 } = own.get(m.id) || {};
    const real = [x + east * METRE, y - north * METRE];
    const { land, rails } = frontage.fits(W, m, real);
    return [m.id, Math.round(Math.hypot(m.p[0] - real[0], m.p[1] - real[1]) / METRE), land && rails];
  }).filter(([, metres, fitted]) => metres > (fitted ? 60 : 220));
  assert.deepEqual(far, []);
});

test("in a raised town no building stands on the railway, so that the trains run clear of it", async () => {
  const { W, all, frontage } = await raised();
  assert.deepEqual(all.filter((m) => !frontage.fits(W, m, m.p).rails).map((m) => m.id), [], "npm run settle:places-map draws each smaller, or moves it a little");
});

test("in a raised town every building stands on its town's land, and none hangs over the edge", async () => {
  const { W, all, frontage } = await raised();
  assert.deepEqual(all.filter((m) => !frontage.fits(W, m, m.p).land).map((m) => m.id), [], "npm run settle:places-map draws each smaller, or moves it inland");
});

test("a church that is far wider than it is high is drawn smaller for it, so that it is not the largest thing in its town", async () => {
  const { all, frontage } = await raised();
  /* of the full size for its height */
  const drawn = (id) => all.find((o) => o.id === id).raise;
  assert.ok(drawn("church-trinity-loughton") < 0.65, `Trinity, three times as wide as high: ${drawn("church-trinity-loughton")}`);
  assert.ok(drawn("church-theydon-baptist") < 0.85, `Theydon Bois Baptist: ${drawn("church-theydon-baptist")}`);
});

test("in a raised town no painted building stands centred on a road: it is beside it", async () => {
  const { all, ways, distLine, kerb } = await raised();
  /* the carriageways, motorway to residential, as wide as a phone paints them with a town in view */
  const centred = all.filter((m) => ways[m.id].some(([kind, ax, ay, bx, by]) => kind <= 4 && distLine(...m.p, [[ax, ay], [bx, by]], true) < kerb(8.5, kind))).map((m) => m.id);
  assert.deepEqual(centred, [], "npm run settle:places-map steps each off its road again");
});

test("a painted pub in a raised town is drawn large enough to stand out, and a main church no smaller than a pub", async () => {
  const { all, frontage } = await raised();
  /* how tall its painting or shape is with its town in view, in map units of about 111 m; a house is about 0.1 */
  const tall = (m) => frontage.townSize(m, m.scale);
  const pubs = all.filter((m) => m.local && m.k === "pub");
  assert.deepEqual(pubs.filter((m) => tall(m) < 1.2).map((m) => m.id), []);
  const usual = pubs.map(tall).sort((a, b) => a - b)[pubs.length >> 1];
  assert.ok(usual >= 2.2, `the middle pub is ${usual.toFixed(2)} tall`);
  assert.deepEqual(all.filter((m) => !m.local && m.k === "church" && tall(m) < usual).map((m) => m.id), []);
});

test("a raised town's building clears what is under it and close before it, and nothing beside or behind it", async () => {
  const { all, frontage } = await raised();
  const { YAW } = await engine("constants.js");
  const m = all.find((o) => o.id === "pub-gunmakers-arms");
  const hides = frontage.screens(m, m.p);
  /* so far to the right of it and towards whoever looks */
  const at = (right, nearer) => [m.p[0] + right * Math.cos(YAW) + nearer * Math.sin(YAW), m.p[1] - right * Math.sin(YAW) + nearer * Math.cos(YAW)];
  const size = frontage.townSize(m, m.scale);
  assert.ok(hides(...at(0, 0)), "under its middle");
  assert.ok(!hides(...at(3 * size, 0), 0.45), "well to one side");
  assert.ok(!hides(...at(0, -3 * size), 0.25), "well behind");
  assert.ok(!hides(...at(0, 3 * size), 0.45), "well in front");
});
