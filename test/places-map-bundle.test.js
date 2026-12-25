"use strict";
// The 3D Places map ships as one generated file. These check the shipped product hangs together: the committed file is
// what the sources build, the pictures it asks for are there, and every town the app lists has land on it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const { bundle, OUTPUT } = require("../scripts/build-places-map.js");

test("the committed 3D Places map is what its sources and the towns data build", async () => {
  assert.ok(fs.readFileSync(OUTPUT, "utf8") === (await bundle()), "out of date: run npm run build:places-map and commit js/places-map-3d.js");
});

test("every picture the 3D Places map loads is served, and none is left over", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  assert.deepEqual([...context.api.PICTURES].sort(), fs.readdirSync(path.join(ROOT, "data/places-map"), { recursive: true }).filter((file) => file !== "close" && !/^(still|towns)/.test(file)).sort());
});

test("the app has a still picture of the forest for each kind of screen in each theme, with every town in its place", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(path.join(ROOT, "js/places-map.js"), "utf8")};globalThis.stills = PLACES_MAP_STILLS;`, context);
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug).sort();
  const files = Object.keys(context.stills).flatMap((kind) => ["dark", "light"].map((theme) => `forest-${kind}-${theme}.webp`));
  assert.deepEqual(fs.readdirSync(path.join(ROOT, "data/places-map/still")).sort(), files.sort());
  for (const [kind, still] of Object.entries(context.stills)) {
    assert.deepEqual(Object.keys(still.towns).sort(), towns, `${kind}: run npm run picture:places-map`);
    for (const theme of ["light", "dark"]) assert.ok(still[theme].seed.length < 1000, `${kind} ${theme}: ${still[theme].seed.length} characters of seed`);
  }
});

test("every town the app lists has land on the 3D Places map", () => {
  const context = vm.createContext({ console });
  vm.runInContext(`${fs.readFileSync(OUTPUT, "utf8")};globalThis.api = PlacesMap3d;`, context);
  const towns = JSON.parse(fs.readFileSync(path.join(ROOT, "data/towns.json"), "utf8")).towns.map((town) => town.slug);
  assert.deepEqual([...context.api.landed()].sort(), towns.sort());
});
