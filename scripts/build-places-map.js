#!/usr/bin/env node
"use strict";
// Bundles the 3D Places map (places-map/src) into the one classic script the app loads, js/places-map-3d.js, and the one
// the homepage loads, assets/home/forest-3d.js, which tells its story over the same map.
// Run `npm run build:places-map` after changing anything in places-map/, a picture's size or a town's outline in data/towns.json and
// commit both: the app, the service worker and the native bundle all take the committed file.
// test/places-map-bundle.test.js fails when it is out of date.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const webpSize = require("./lib/webp-size.js");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "js/places-map-3d.js");
// The homepage's own copy of the map, which has its story in it (places-map/src/story/). The app never loads it.
const HOME_OUTPUT = path.join(ROOT, "assets/home/forest-3d.js");

const PICTURES = path.join(ROOT, "data/places-map");
// Every file of the 3D map that the app can ask for, with its size, for saving it all for offline (js/places-map-offline.js).
const OFFLINE_OUTPUT = path.join(PICTURES, "offline.json");

// The 3D shapes of the painted buildings (scripts/build-pub-shapes.js). The bundles have their sizes; their faces, which are
// most of them, are in a file for each town that the map fetches when it wants them (places-map/src/shaped.js), but for those
// that stand over the whole forest (places-map/src/monuments.js), which the bundles keep.
const SHAPES = path.join(ROOT, "places-map/data/shapes.json");
// The homepage's own size of the shapes' pictures (scripts/build_home_shapes.py).
const HOME_SHAPES = path.join(ROOT, "assets/home/shapes");
const SHAPE_FILES = path.join(PICTURES, "shapes");
const readShapes = () => JSON.parse(fs.readFileSync(SHAPES, "utf8"));

// The ids of those, and each building's town.
async function placed() {
  const { LOCALS, MARKS, standsOverForest } = await engine("monuments.js");
  return { kept: new Set(MARKS.filter(standsOverForest).map((m) => m.id)), towns: new Map([...MARKS, ...LOCALS].map((m) => [m.id, m.t])) };
}

// The towns' files of faces, by name, one building to a line.
async function shapeFiles() {
  const { kept, towns } = await placed();
  const files = {};
  for (const [id, { faces }] of Object.entries(readShapes())) {
    if (kept.has(id)) continue;
    const town = towns.get(id);
    if (!town) throw new Error(`${id} has a 3D shape and is in no town`);
    (files[`${town}.json`] ||= []).push(`${JSON.stringify(id)}:${JSON.stringify(faces)}`);
  }
  return Object.fromEntries(Object.entries(files).map(([name, lines]) => [name, `{\n${lines.join(",\n")}\n}\n`]));
}

const slugs = () => JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((t) => t.slug);

// The towns come from the app's own data, so a new town has land here as soon as the bundle is rebuilt.
const townsPlugin = {
  name: "places-map-towns",
  setup(build) {
    build.onResolve({ filter: /^places-map:towns$/ }, () => ({ path: "towns", namespace: "places-map-towns" }));
    build.onLoad({ filter: /.*/, namespace: "places-map-towns" }, () => {
      const { towns } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8"));
      return { contents: JSON.stringify(towns.map(({ slug, name, centre, border }) => ({ slug, name, centre, border }))), loader: "json" };
    });
  },
};

// What is worked out from the data takes seconds and is the same every time, so it is kept for as long as this runs: both bundles want it, and so
// does each of the engine's files that a test runs.
const kept = new Map();
const once = (name, make) => {
  if (!kept.has(name)) kept.set(name, make().then(JSON.stringify));
  return kept.get(name);
};

// What the engine asks for by name: the layout, the towns from far off, and the pictures there are.
const mapPlugin = {
  name: "places-map",
  setup(build) {
    build.onResolve({ filter: /^places-map:(layout|pictures|forest|fields|shapes|weights)$/ }, ({ path: name }) => ({ path: name.split(":")[1], namespace: "places-map" }));
    build.onLoad({ filter: /.*/, namespace: "places-map" }, async ({ path: name }) => {
      if (name === "layout") return { contents: await once(name, layout), loader: "json" };
      // Every town from far off, cut from the files it has from near.
      if (name === "forest") return { contents: await once(name, async () => (await require("./build-places-towns.js").forest(slugs())).toString("base64")), loader: "json" };
      // The open ground of the pastures that are known, from the same files.
      if (name === "fields") return { contents: await once(name, async () => (await engine("fields.js")).fields((slug) => fs.readFileSync(path.join(PICTURES, `towns/${slug}.bin`)))), loader: "json" };
      // The 3D shapes of the pubs that have elevation pictures, each turned to its nearest road, and without their faces where a town's file has them.
      if (name === "shapes") return { contents: await once(name, async () => {
        const shapes = await allShapes();
        const heading = (await engine("heading.js")).headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(PICTURES, `towns/${slug}.bin`)));
        const { kept } = await placed();
        /* a church says itself how it is turned (lib/church-shape.js). A fountain has no faces here: the engine models them (fountains.js) */
        return Object.fromEntries(Object.entries(shapes).map(([id, { faces, ...shape }]) => [id, { ...shape, ...(kept.has(id) && { faces }), heading: shape.heading ?? heading[id] }]));
      }), loader: "json" };
      // What the files weigh that the homepage's story chooses from (story/near.js), in bytes: the shapes' pictures, the other buildings' paintings, and each town's faces, which are sent compressed.
      if (name === "weights") return { contents: JSON.stringify(Object.fromEntries([
        ...[[HOME_SHAPES, "shaped/"], [PICTURES, "local/"]].flatMap(([from, folder]) => fs.readdirSync(path.join(from, folder)).filter((file) => file.endsWith(".webp")).sort().map((file) => [folder + path.basename(file, ".webp"), fs.statSync(path.join(from, folder, file)).size])),
        ...fs.readdirSync(SHAPE_FILES).sort().map((file) => [`shapes/${path.basename(file, ".json")}`, require("node:zlib").gzipSync(fs.readFileSync(path.join(SHAPE_FILES, file))).length]),
      ])), loader: "json" };
      // Each picture's size, so the map can be laid out before any of them has arrived. A landmark whose picture is not there yet
      // is left out of the map (places-map/src/monuments.js).
      // Those in local/ (the pubs and churches of a raised town, build-local-pictures.js) are known by their folder too.
      const sizes = ["", "local/", "far/"].filter((folder) => fs.existsSync(path.join(PICTURES, folder))).flatMap((folder) => fs.readdirSync(path.join(PICTURES, folder)).filter((file) => file.endsWith(".webp")).sort().map((file) => {
        const { width, height } = webpSize(fs.readFileSync(path.join(PICTURES, folder, file)));
        return [folder + path.basename(file, ".webp"), [width, height]];
      }));
      return { contents: JSON.stringify(Object.fromEntries(sizes)), loader: "json" };
    });
  },
};

// `places-map:story`: the homepage's story, or for the app (and for the files run here) a stand-in that does nothing. The homepage has the buses of
// one station (scripts/build-places-buses.js --station) and never the app's routes, so its bundle takes that file in place of theirs.
const storyPlugin = (home) => ({
  name: "places-map-story",
  setup(build) {
    build.onResolve({ filter: /^places-map:story$/ }, () => ({ path: path.join(ROOT, "places-map/src/story", home ? "story.js" : "quiet.js") }));
    if (home) build.onResolve({ filter: /\/bus-routes\.json$/ }, () => ({ path: path.join(ROOT, "places-map/data/station-buses.json") }));
  },
});

// One of the engine's own files, run here.
// `file` may also be a few lines of `export ... from`, for tests that need two files to share what they hold.
// `home`: with the homepage's story and its station's buses.
async function engine(file, { home = false } = {}) {
  const { build } = require("esbuild");
  const result = await build({
    ...(file.startsWith("export ") ? { stdin: { contents: file, resolveDir: path.join(ROOT, "places-map/src") } } : { entryPoints: [path.join(ROOT, "places-map/src", file)] }),
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    plugins: [townsPlugin, mapPlugin, storyPlugin(home)],
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
// The 3D shapes of the pubs and churches, and the measures of the modelled drinking fountains.
const allShapes = async () => ({
  ...readShapes(),
  ...(await engine("fountains.js")).measures(),
});
// Where every tree, house, building and line goes is worked out here (places-map/src/layout.js), not on the phone.
const layout = async () => (await engine("layout.js")).layout();

// The base set, saved for everyone whose 3D view is on: what the forest and a raised town start on, with every town's file. It goes
// by the pictures that the built engine names, at their usual size, and only one width of the painted ground: `phone` or `wide`.
function baseList(files) {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const named = [...context.api.PICTURES];
  const listed = (names) => names.map((name) => `data/places-map/${name}`).filter((file) => file in files);
  const far = new Set(named.filter((name) => name.startsWith("far/")).map((name) => name.slice(4)));
  const usual = named.filter((name) => !name.startsWith("ground/") && !far.has(name) && (!name.startsWith("close/") || name === "close/fronts.webp"));
  const base = { all: listed([...slugs().map((slug) => `towns/${slug}.bin`), "buildings.json", ...usual]) };
  for (const name of named.filter((name) => name.startsWith("ground/"))) base[path.basename(name, ".webp")] = listed([name]);
  return base;
}

// The paintings of the pubs and churches that stand on no town's land (`t`) are only icons in the app, and waking/ is the
// homepage's alone: the app's engine never asks for either. Both widths' ground and still pictures are saved: a phone turned
// on its side draws as a wide screen does.
function offlineList() {
  const unstood = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/locals.json"), "utf8")).filter((m) => !m.t).map((m) => `${m.id}.webp`));
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
  const list = { engine: {}, files: {} };
  const add = (into, file) => { into[path.relative(ROOT, file).split(path.sep).join("/")] = fs.statSync(file).size; };
  add(list.engine, OUTPUT);
  for (const file of walk(PICTURES).sort()) {
    const name = path.relative(PICTURES, file).split(path.sep).join("/");
    if (name === "offline.json" || name.startsWith("waking/") || (/^(close\/)?local\//.test(name) && unstood.has(path.basename(name)))) continue;
    add(list.files, file);
  }
  list.base = baseList(list.files);
  // Whose faces each town's file has, by their sheets, for an update to fetch those that a device's sheets want (sw.js).
  list.faces = Object.fromEntries(Object.keys(list.files).filter((file) => file.startsWith("data/places-map/shapes/"))
    .map((file) => [file, Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"))).map((id) => `data/places-map/shaped/${id}.webp`)]));
  // What the flat map needs as well, for a way along the paths and for a walk, without signal. The app has most of it already,
  // and these change with the data, so they have no sizes here.
  list.route = ["data/towns.json", "data/forest-outline.json", "data/local-paths.geojson", "data/local-roads.geojson", "data/walks.json", "data/walks-trails.json", "data/walk-checkpoints.json"];
  return `${JSON.stringify(list, null, 1)}\n`;
}

async function bundle({ home = false } = {}) {
  const { build } = require("esbuild");
  const result = await build({
    entryPoints: [path.join(ROOT, "places-map/src/index.js")],
    absWorkingDir: ROOT,
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    globalName: home ? "HomeForest3d" : "PlacesMap3d",
    target: "es2020",
    legalComments: "inline",
    banner: { js: "// Generated by scripts/build-places-map.js from places-map/src. Do not edit." },
    plugins: [mapPlugin, storyPlugin(home)],
  });
  return result.outputFiles[0].text;
}

// One of the engine's own files as a script for a page, for what is drawn on a computer (scripts/render-places-map-ground.js).
async function inBrowser(file, globalName) {
  const { build } = require("esbuild");
  const result = await build({ entryPoints: [path.join(ROOT, "places-map/src", file)], absWorkingDir: ROOT, bundle: true, write: false, format: "iife", globalName, plugins: [mapPlugin, storyPlugin(false)] });
  return result.outputFiles[0].text;
}

module.exports = { allShapes, bundle, engine, inBrowser, layout, offlineList, shapeFiles, OUTPUT, HOME_OUTPUT, OFFLINE_OUTPUT, SHAPE_FILES };

if (require.main === module) {
  const faces = shapeFiles().then((files) => {
    fs.rmSync(SHAPE_FILES, { recursive: true, force: true });
    fs.mkdirSync(SHAPE_FILES);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(SHAPE_FILES, name), text);
  });
  Promise.all([faces, ...[[OUTPUT, false], [HOME_OUTPUT, true]].map(async ([file, home]) => {
    const text = await bundle({ home });
    fs.writeFileSync(file, text);
    console.log(`${path.relative(ROOT, file)}: ${Math.round(text.length / 1024)} KB`);
  })]).then(() => fs.writeFileSync(OFFLINE_OUTPUT, offlineList())).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
