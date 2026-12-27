#!/usr/bin/env node
"use strict";
// Bundles the 3D Places map (places-map/src) into the one classic script the app loads, js/places-map-3d.js, and the one
// the homepage loads, assets/home/forest-3d.js, which tells its story over the same map.
// Run `npm run build:places-map` after changing anything in places-map/, a picture's size or a town's outline in data/towns.json and
// commit both: the app, the service worker and the native bundle all take the committed file.
// test/places-map-bundle.test.js fails when it is out of date.

const fs = require("node:fs");
const path = require("node:path");
const webpSize = require("./lib/webp-size.js");

const ROOT = path.join(__dirname, "..");
const OUTPUT = path.join(ROOT, "js/places-map-3d.js");
// The homepage's own copy of the map, which has its story in it (places-map/src/story/). The app never loads it.
const HOME_OUTPUT = path.join(ROOT, "assets/home/forest-3d.js");

const PICTURES = path.join(ROOT, "data/places-map");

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
    build.onResolve({ filter: /^places-map:(layout|pictures|forest|fields|shapes|roads)$/ }, ({ path: name }) => ({ path: name.split(":")[1], namespace: "places-map" }));
    build.onLoad({ filter: /.*/, namespace: "places-map" }, async ({ path: name }) => {
      if (name === "layout") return { contents: await once(name, layout), loader: "json" };
      // Every town from far off, cut from the files it has from near.
      if (name === "forest") return { contents: await once(name, async () => (await require("./build-places-towns.js").forest(slugs())).toString("base64")), loader: "json" };
      // The open ground of the pastures that are known, from the same files.
      if (name === "fields") return { contents: await once(name, async () => (await engine("fields.js")).fields((slug) => fs.readFileSync(path.join(PICTURES, `towns/${slug}.bin`)))), loader: "json" };
      // The 3D shapes of the pubs that have elevation pictures (scripts/build-pub-shapes.js), each turned to its nearest road.
      if (name === "shapes") return { contents: await once(name, async () => {
        const shapes = JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/shapes.json"), "utf8"));
        const heading = (await engine("heading.js")).headings(Object.keys(shapes), (slug) => fs.readFileSync(path.join(PICTURES, `towns/${slug}.bin`)));
        /* a church says itself how it is turned (lib/church-shape.js) */
        return Object.fromEntries(Object.entries(shapes).map(([id, shape]) => [id, { ...shape, heading: shape.heading ?? heading[id] }]));
      }), loader: "json" };
      // The streets round each of those pubs, for where its shape stands (places-map/src/frontage.js).
      if (name === "roads") return { contents: await once(name, async () => {
        const ids = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "places-map/data/shapes.json"), "utf8")));
        return (await engine("heading.js")).roads(ids, (slug) => fs.readFileSync(path.join(PICTURES, `towns/${slug}.bin`)));
      }), loader: "json" };
      // Each picture's size, so the map can be laid out before any of them has arrived. A landmark whose picture is not there yet
      // is left out of the map (places-map/src/monuments.js).
      // Those in local/ (the pubs and churches of a raised town, build-local-pictures.js) are known by their folder too.
      const sizes = ["", "local/"].flatMap((folder) => fs.readdirSync(path.join(PICTURES, folder)).filter((file) => file.endsWith(".webp")).sort().map((file) => {
        const { width, height } = webpSize(fs.readFileSync(path.join(PICTURES, folder, file)));
        return [folder + path.basename(file, ".webp"), [width, height]];
      }));
      return { contents: JSON.stringify(Object.fromEntries(sizes)), loader: "json" };
    });
  },
};

// `places-map:story`: the homepage's story, or for the app (and for the files run here) a stand-in that does nothing.
const storyPlugin = (home) => ({
  name: "places-map-story",
  setup(build) {
    build.onResolve({ filter: /^places-map:story$/ }, () => ({ path: path.join(ROOT, "places-map/src/story", home ? "story.js" : "quiet.js") }));
  },
});

// One of the engine's own files, run here.
// `file` may also be a few lines of `export ... from`, for tests that need two files to share what they hold.
async function engine(file) {
  const { build } = require("esbuild");
  const result = await build({
    ...(file.startsWith("export ") ? { stdin: { contents: file, resolveDir: path.join(ROOT, "places-map/src") } } : { entryPoints: [path.join(ROOT, "places-map/src", file)] }),
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    plugins: [townsPlugin, mapPlugin, storyPlugin(false)],
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
// Where every tree, house, building and line goes is worked out here (places-map/src/layout.js), not on the phone.
const layout = async () => (await engine("layout.js")).layout();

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

module.exports = { bundle, engine, inBrowser, layout, OUTPUT, HOME_OUTPUT };

if (require.main === module) {
  Promise.all([[OUTPUT, false], [HOME_OUTPUT, true]].map(async ([file, home]) => {
    const text = await bundle({ home });
    fs.writeFileSync(file, text);
    console.log(`${path.relative(ROOT, file)}: ${Math.round(text.length / 1024)} KB`);
  })).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
