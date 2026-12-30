"use strict";
/**
 * What each still picture of the 3D Places map was drawn from, as a short hash: places-map/data/still-stamps.json has it for the time the
 * picture was drawn (scripts/render-places-map-stills.js, render-places-map-ground.js), and `stale` says which have other data by now.
 * test/places-map-stills.test.js fails with their names and the commands that draw them again.
 *
 * Only data counts: where things lie, their pictures, shapes and platforms, each town's file and the painted ground. A town's stills have
 * what stands on that town, the whole forest's its main buildings, stations and ground. How the engine draws all that is not in it: after
 * a change of its look they are drawn again by hand (spec/spec-data-rendering.md, "When a still picture is old").
 *
 * What the owner changes in data/places-map/buildings.json is a second hash after a full stop: that file says no picture has to be drawn
 * for it, so such a one is old to `stale` and does not fail the test.
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { allShapes, bundle, engine, shapeFiles, OUTPUT, SHAPE_FILES } = require("../build-places-map.js");
const { told } = require("./home-sights.js");

const ROOT = path.join(__dirname, "../..");
const PICTURES = path.join(ROOT, "data/places-map");
const FILE = path.join(ROOT, "places-map/data/still-stamps.json");
const SCREENS = ["phone", "wide", "tall"];
const THEMES = ["light", "dark"];
// A town's two pictures, and what is measured of it for a finger and a mouse (js/places-town-still.js).
const SHAPES = ["phone", "wide"];
const HANDS = ["finger", "mouse"];
// The painted ground that is under each screen's forest: a phone's is under 800 wide (`phone`, places-map/src/map.js).
const GROUND = { phone: "phone", wide: "wide", tall: "wide" };
const HOW = "npm run picture:places-map -- stale";

const hash = (of, long = 12) => createHash("sha256").update(typeof of === "string" || Buffer.isBuffer(of) ? of : JSON.stringify(of)).digest("hex").slice(0, long);

// The value that is written out in the built engine from `from` on. The layout takes seconds to work out, and the built engine has it, as the
// very one that the pictures are drawn with; test/places-map-bundle.test.js sees that it is what the sources make.
function literal(text, from) {
  let [depth, quote] = [0, ""];
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = "";
    } else if (/["'`]/.test(c)) quote = c;
    else if (c === "{" || c === "[") depth += 1;
    else if ((c === "}" || c === "]") && !(depth -= 1)) return new Function(`return ${text.slice(from, i + 1)}`)();
  }
  throw new Error("the built engine ends inside its layout");
}
function built() {
  const text = fs.readFileSync(OUTPUT, "utf8");
  const layouts = [...text.matchAll(/\{towns:\[\{slug:"/g)];
  const far = [...text.matchAll(/"[A-Za-z0-9+/=]{20000,}"/g)];
  if (layouts.length !== 1 || far.length !== 1) throw new Error("the layout is not found in js/places-map-3d.js as it was: see scripts/lib/places-map-stamps.js");
  return { layout: literal(text, layouts[0].index), far: hash(far[0][0]) };
}

// All that the stamps go by. A test changes some of it and sees which of them do.
async function gather() {
  const data = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data", `${name}.json`), "utf8"));
  const { MARKS, STOOD, standsOverForest, HEADED } = await engine("export { MARKS, STOOD, standsOverForest } from './monuments.js'; export { default as HEADED } from 'places-map:shapes';");
  const faces = await allShapes();
  // where one is and what kind it is, without its words
  const where = ({ id, x, y, t, k, pic, wide, small }) => ({ id, x, y, t, k, pic: pic || id, wide, small });
  const files = fs.readdirSync(PICTURES, { recursive: true }).map((file) => file.split(path.sep).join("/")).filter((file) => /\.(webp|bin)$/.test(file) && !/^(still|waking)\//.test(file));
  const { sizes, buildings } = JSON.parse(fs.readFileSync(path.join(PICTURES, "buildings.json"), "utf8"));
  return {
    ...built(),
    marks: MARKS.map((m) => ({ ...where(m), over: standsOverForest(m) })),
    locals: STOOD.map(where),
    shapes: Object.fromEntries(Object.entries(HEADED).map(([id, shape]) => [id, hash({ ...shape, faces: faces[id].faces })])),
    pictures: Object.fromEntries(files.map((file) => [file, hash(fs.readFileSync(path.join(PICTURES, file)))])),
    told: told(),
    platforms: data("platforms"), spots: data("spots"), panes: data("panes"), bushes: data("bushes"), crossings: data("rail-crossings"), water: data("water"), rivers: data("rivers"),
    owner: { sizes, buildings: Object.fromEntries(buildings.map(({ id, name, ...row }) => [id, row])) },
  };
}

const box = (flat) => [0, 1].flatMap((k) => { const v = flat.filter((_, i) => i % 2 === k); return [Math.min(...v), Math.max(...v)]; });
const meets = (a, b) => a[0] <= b[1] && a[1] >= b[0] && a[2] <= b[3] && a[3] >= b[2];

// Every stamp, by the picture's name without its ending. `ground-*` are data/places-map/ground/.
function stampsOf(d) {
  const { layout, pictures, spots, shapes, owner } = d;
  const each = (names) => names.map((name) => [name, pictures[name]]).filter(([, is]) => is);
  const adjusted = (ids) => hash([owner.sizes, ids.map((id) => owner.buildings[id])], 6);
  const made = {};
  const { water, rivers } = d;
  for (const name of new Set(Object.values(GROUND))) {
    made[`ground-${name}`] = hash([each([...layout.towns.map((t) => `towns/${t.slug}.bin`), "trees.webp", "close/fronts.webp"]), layout.towns, layout.routes, layout.forest, layout.greens, water, rivers]);
  }
  for (const screen of SCREENS) {
    const ground = pictures[`ground/${GROUND[screen]}.webp`];
    const land = hash([ground, layout.towns, layout.routes, rivers, each(["edge/cliff.webp", "london.webp"])]);
    const forest = hash([land, layout, d.far, water, each(["trees.webp", "bushes.webp", "close/fronts.webp"]),
      d.marks.map((m) => [m, spots[m.id], d.bushes[m.id], d.panes[m.id], each([`${m.id}.webp`]), ...(m.over ? [shapes[m.id], each([`shaped/${m.id}.webp`])] : [])])].map((of) => (of === layout ? { ...layout, locals: 0 } : of)));
    for (const theme of THEMES) {
      made[`land-${screen}-${theme}`] = land;
      made[`forest-${screen}-${theme}`] = `${forest}.${adjusted(d.marks.map((m) => m.id))}`;
    }
  }
  layout.towns.forEach((town, i) => {
    const at = box(town.poly);
    const here = (flat) => meets(at, box(flat));
    const stand = [...d.marks, ...d.locals].filter((m) => m.t === town.slug);
    const lines = layout.routes.flatMap((r) => r.runs.filter(([t]) => t === i).map(([, from, n]) => [r.n, r.k, r.trains, r.high, r.under, r.p.slice(2 * from, 2 * (from + n))]));
    const stamp = `${hash([
      { ...town, name: 0, station: 0 }, layout.trees[i], lines, layout.stations.filter((s) => s[4] === i), layout.greens.filter((rings) => rings.some(here)), layout.forest.filter(here),
      water.filter((v) => here(v.o.flat())), rivers.filter((v) => here(v.p.flat())), d.crossings.filter(([slug]) => slug === town.slug),
      each([`towns/${town.slug}.bin`, "trees.webp", "close/trees.webp", "bushes.webp", "close/fronts.webp", "edge/cliff.webp"]),
      stand.map((m) => [m, layout.marks[m.id] || layout.locals[m.id], spots[m.id], shapes[m.id], d.platforms[m.id], d.bushes[m.id], d.panes[m.id], each([`${m.pic}.webp`, `close/${m.pic}.webp`, `shaped/${m.id}.webp`, `platforms/${m.id}.webp`])]),
    ])}.${adjusted(stand.map((m) => m.id))}`;
    for (const shape of SHAPES) for (const theme of THEMES) made[`town-${town.slug}-${shape}-${theme}`] = stamp;
    for (const hand of HANDS) made[`town-${town.slug}-${hand}`] = stamp;
  });
  // The rows of the homepage's card have a picture of the 3D shape by itself (home-sights.js).
  for (const id of d.told) if (shapes[id]) made[`sight-${id}`] = hash([shapes[id], pictures[`shaped/${id}.webp`]]);
  return made;
}
const stamps = async () => stampsOf(await gather());

const drawn = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {});
// Those that were drawn from something else than there is `now`. `owner`: with those that only the owner's own sizes and places have changed.
function stale(now, then = drawn(), { owner = true } = {}) {
  const same = (stamp = "") => (owner ? stamp : stamp.split(".")[0]);
  return Object.keys(now).filter((name) => same(now[name]) !== same(then[name]));
}
// Notes that these have been drawn, from what there was when that began. Only their lines change: another run may be drawing the others.
function drew(names, from) {
  const all = { ...drawn(), ...Object.fromEntries(names.map((name) => [name, from[name]])) };
  const rows = Object.keys(from).filter((name) => all[name]).map((name) => ` ${JSON.stringify(name)}: ${JSON.stringify(all[name])}`);
  fs.writeFileSync(FILE, `{\n${rows.join(",\n")}\n}\n`);
}
// The pictures are drawn with the built engine, so it has to be what the data makes by now, or they would be noted as drawn from what is not in them.
async function current() {
  const files = await shapeFiles();
  const same = Object.entries(files).every(([name, text]) => fs.existsSync(path.join(SHAPE_FILES, name)) && fs.readFileSync(path.join(SHAPE_FILES, name), "utf8") === text);
  if (!same || fs.readFileSync(OUTPUT, "utf8") !== (await bundle())) throw new Error("the built map is out of date: npm run build:places-map");
}
// What to run for these and no others, in that order: the forest lies on the painted ground, so that comes first.
function commands(names) {
  const ground = names.filter((name) => name.startsWith("ground-")).map((name) => name.slice(7));
  const own = new Set(names.filter((name) => !name.startsWith("ground-")).map((name) => (name.startsWith("town-") ? `town ${name.split("-").slice(1).join("-").replace(/-(phone|wide)-(light|dark)$|-(finger|mouse)$/, "")}` : name.replace(/-(light|dark)$/, "").replace("-", " "))));
  return [
    ...(ground.length ? [`npm run ground:places-map -- ${ground.join(" ")}`] : []),
    ...(ground.length || own.size ? [`${HOW}${own.size ? `      (the same as, one by one: ${[...own].map((words) => `-- ${words}`).join(", ")})` : ""}`] : []),
  ];
}

module.exports = { commands, current, drawn, drew, gather, stale, stamps, stampsOf, FILE };
