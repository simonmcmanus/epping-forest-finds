// The pubs and churches of a town that stands by itself (places-map/src/locals.js): none of them hangs over its land's edge.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");

const ROOT = path.join(__dirname, "..");
/* drawn with its town in view at this much of its height (stature.js `landmark`, map.js TOWN_POP), a shape at this much of that (shaped.js) */
const RAISED = 0.34 * 1.12;
const SHAPE = 0.82;

/* every few metres round a box of `wide` by `deep` about `at`, turned by `turn` */
function round([x, y], wide, deep, turn) {
  const [co, si] = [Math.cos(turn), Math.sin(turn)];
  const out = [];
  for (let i = 0; i <= 20; i++) {
    const k = i / 20 - 0.5;
    for (const [a, b] of [[k * wide, -deep / 2], [k * wide, deep / 2], [-wide / 2, k * deep], [wide / 2, k * deep]]) out.push([x + a * co + b * si, y + b * co - a * si]);
  }
  return out;
}

test("in a town that stands by itself no pub or church hangs over the edge of its land, from far or from near", async () => {
  const [{ buildWorld }, { YAW }, { inPoly, distLine }, { headings }, { sides, grown }, { S }, { adjust, parse }] = await Promise.all(
    ["world.js", "constants.js", "util.js", "heading.js", "beside.js", "settings.js", "buildings.js"].map(engine));
  const shapes = require("../places-map/data/shapes.json");
  const faced = headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(ROOT, `data/places-map/towns/${slug}.bin`)));
  const W = buildWorld();
  /* as data/places-map/buildings.json moves and sizes them: a 3D shape stands on its real place, and is kept on the land by its line */
  adjust(W, parse(JSON.parse(fs.readFileSync(path.join(ROOT, "data/places-map/buildings.json"), "utf8"))));
  const off = (town, at) => !inPoly(...at, town.poly) || distLine(...at, town.poly, true) < 0.05;
  const hanging = [];
  for (const m of W.locals) {
    const high = m.H * RAISED * m.scale;
    /* where it is drawn with its town in view: off the railway and its trains, which have 0.45 of their width there (map.js `stood`) */
    const beside = sides(W, m.p, m.stand);
    const half = (m.H * m.scale * 0.34 * m.shape) / 2;
    const { q } = grown(beside.over(m.stand) ? beside.far : beside.near, m.stand, [Math.cos(YAW), -Math.sin(YAW)], half, 1.12, S.hoverOne, 0.45, 0.45);
    /* its painting faces the camera */
    const foot = round(q, high * m.shape, 0, YAW);
    const shape = shapes[m.id];
    if (shape) foot.push(...round(q, shape.wide * high * SHAPE, shape.deep * high * SHAPE, (faced[m.id] * Math.PI) / 180));
    if (foot.some((at) => off(m.town, at))) hanging.push(m.id);
    if (off(m.town, m.p)) hanging.push(`${m.id} (from near)`);
  }
  assert.deepEqual(hanging, []);
});
