/**
 * data/boot-places.json is the committed, pre-normalised first-screen places file (scripts/generate-boot-places.js).
 * Like data/business-slugs.json it goes stale when the landmark, folklore or business data changes and nobody
 * regenerates it, so the committed file is held to a fresh in-memory rebuild. Behaviour of the page built from it is
 * covered in test/e2e/83-boot-places.spec.js.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const { buildBootPlaces, serializeBootPlaces, OUTPUT_PATH } = require("../scripts/generate-boot-places.js");

test("the committed data/boot-places.json matches a fresh rebuild from the current data", () => {
  const committed = fs.readFileSync(OUTPUT_PATH, "utf8");
  assert.equal(
    committed,
    serializeBootPlaces(buildBootPlaces()),
    "data/boot-places.json is stale -- run `npm run regen:boot-places` and commit the result"
  );
});

test("every place in the boot file has an id, a category, and coordinates", () => {
  const { places, count } = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
  assert.equal(places.length, count);
  for (const place of places) {
    assert.ok(place.id && place.category, `${place.id} has an id and a category`);
    assert.ok(Array.isArray(place.categoryTags), `${place.id} has its category tags`);
    assert.ok(Number.isFinite(place.latitude) && Number.isFinite(place.longitude), `${place.id} has coordinates`);
    assert.equal(Math.round(place.latitude * 1e6) / 1e6, place.latitude, `${place.id} latitude is rounded to 6 places`);
  }
});

test("the same source data always produces the same file", () => {
  assert.equal(serializeBootPlaces(buildBootPlaces()), serializeBootPlaces(buildBootPlaces()));
});

// A change to place data that regenerates business-slugs.json but not the boot file arrives with a failing `npm test`
// (the weekly ledger PR did exactly that). The commands that write the boot file's inputs must write it too.
test("every command that regenerates the place data also regenerates the boot places file", () => {
  const path = require("node:path");
  const { scripts } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  const expand = (name) => String(scripts[name] || "").replace(/npm run ([\w:-]+)/g, (_, inner) => expand(inner));
  for (const name of ["regen:landmarks", "regen:landmarks:js", "regen:business-slugs"]) {
    assert.match(expand(name), /generate-boot-places\.js/, `${name} regenerates the boot places file`);
  }
});

test("the weekly ledger run regenerates and commits the boot places file with the other generated place data", () => {
  const path = require("node:path");
  const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "weekly-ledger.yml"), "utf8");
  const regen = workflow.indexOf("node scripts/regenerate-business-slugs.js");
  assert.ok(regen > -1);
  assert.ok(workflow.indexOf("node scripts/generate-boot-places.js", regen) > regen, "runs the generator after business slugs");
  assert.match(workflow, /git add[\s\S]{0,400}data\/boot-places\.json/, "commits the regenerated file");
});
