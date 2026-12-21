// Every place id the app resolves (map pins, selection, /find/ links, corrections) must name exactly one place.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DATA = path.join(__dirname, "..", "data");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));

function landmarkIds() {
  const entries = [];
  for (const file of fs.readdirSync(DATA).filter((name) => /^local-landmarks-.+\.geojson$/.test(name)).sort()) {
    for (const feature of readJson(file).features) {
      entries.push({ id: feature.properties?.id ?? feature.id, where: file });
    }
  }
  return entries;
}

function duplicates(entries) {
  const byId = new Map();
  for (const { id, where } of entries) byId.set(id, [...(byId.get(id) || []), where]);
  return [...byId].filter(([, wheres]) => wheres.length > 1).map(([id, wheres]) => `${id} (${wheres.join(", ")})`);
}

test("every landmark feature has an id", () => {
  assert.deepEqual(landmarkIds().filter(({ id }) => !id || typeof id !== "string"), []);
});

test("every landmark id is unique across all landmark source files", () => {
  assert.deepEqual(duplicates(landmarkIds()), []);
});

test("a feature's top-level id matches its properties id", () => {
  for (const file of fs.readdirSync(DATA).filter((name) => /^local-landmarks-.+\.geojson$/.test(name))) {
    for (const feature of readJson(file).features) {
      if (feature.id !== undefined) assert.equal(feature.id, feature.properties.id, `${file}: ${feature.properties.name}`);
    }
  }
});
