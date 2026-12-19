/**
 * The places built from data/boot-places.json must equal the places the source files produce (js/loader.js), record for
 * record, and the boot file must still verify against the data in the native app, whose bundled copies are re-serialised
 * (native/scripts/sync-www.js). Page-level behaviour is covered in test/e2e/83-boot-places.spec.js.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const { SOURCE_FILES, OUTPUT_PATH } = require("../scripts/generate-boot-places.js");
const { compactJson } = require("../native/scripts/sync-www.js");

function loadLoader() {
  const context = {
    console, projectLonLat: () => ({ x: 0, y: 0 }), crypto: globalThis.crypto, TextEncoder, TextDecoder,
    window: { addEventListener() {} }, document: { addEventListener() {} },
  };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js", "js/loader.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  return vm.runInContext(
    "({ reconcileLinkedLandmarks, businessForPlace, normalizeOsmLandmarks, normalizeFolklorePlaces, normalizeEventLocations, bootPlacesAreCurrent, pageSlugFields, businessIndexEntries })",
    context
  );
}

const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const boot = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));

// What the source path of js/loader.js ends with: every landmark file, then folklore, reconciled, then business metadata.
function placesFromSources(loader) {
  const businessById = new Map();
  for (const entry of loader.businessIndexEntries(JSON.parse(read("data/business-slugs.json")), JSON.parse(read("data/plaque-slugs.json")))) businessById.set(entry.id, entry);
  const businessFor = (place) => loader.businessForPlace(businessById, place);
  const sources = [];
  for (const file of SOURCE_FILES.filter((f) => /local-landmarks-.*\.geojson$/.test(f))) {
    sources.push(...loader.normalizeOsmLandmarks(JSON.parse(read(file)), businessFor));
  }
  sources.push(...loader.normalizeFolklorePlaces(JSON.parse(read("data/epping_forest_folklore_locations.json")), businessFor));
  return loader.reconcileLinkedLandmarks(sources).map((place) => {
    const business = businessFor(place);
    return business
      ? { ...place, ...loader.pageSlugFields(business), verifiedAt: business.verifiedAt || null, businessAddress: business.address || null, royal: business.royal || place.royal || null }
      : place;
  });
}

// What the generator deliberately leaves out of a record (scripts/generate-boot-places.js): the projected point the page
// recomputes, OSM bookkeeping nothing reads, and null/undefined properties (absent reads the same as null).
const DROPPED_KEYS = ["point", "osmType", "distanceToForestBoundaryMetres", "distanceLimitFromForestBoundaryMetres"];
const round6 = (value) => Math.round(value * 1e6) / 1e6;

test("the boot file holds every place the source files produce, with the same full record", () => {
  const fromSources = placesFromSources(loadLoader());
  assert.equal(boot.places.length, fromSources.length);
  for (let i = 0; i < fromSources.length; i += 1) {
    const expected = {};
    for (const [key, value] of Object.entries(fromSources[i])) {
      if (DROPPED_KEYS.includes(key) || value === null || value === undefined) continue;
      expected[key] = key === "latitude" || key === "longitude" ? round6(value) : value;
    }
    assert.deepEqual(boot.places[i], JSON.parse(JSON.stringify(expected)), `place ${i} (${fromSources[i].id})`);
  }
});

test("events added after the boot places read the same as events reconciled with them", () => {
  const loader = loadLoader();
  const events = loader.normalizeEventLocations(JSON.parse(read("data/events.json")), Date.parse("2020-01-01T00:00:00Z"));
  events.push(...loader.normalizeEventLocations({ events: [{ id: "event-probe", name: "Probe", lat: 51.65, lon: 0.05, startsAt: new Date(Date.now() + 86400000).toISOString() }] }));
  assert.ok(events.length > 0);
  const places = placesFromSources(loader);
  assert.deepEqual(
    JSON.parse(JSON.stringify(loader.reconcileLinkedLandmarks(places.concat(events)))),
    JSON.parse(JSON.stringify(places.concat(events))),
    "no event id is a place's link target, so reconciling changes nothing"
  );
});

function fetcherFor(textOf) {
  return async (url) => {
    const bytes = new TextEncoder().encode(textOf(url));
    return { ok: true, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
}

test("the boot file verifies against the data files as the website serves them", async () => {
  assert.equal(await loadLoader().bootPlacesAreCurrent(boot, fetcherFor(read)), true);
});

test("the boot file still verifies against the data files as the native app bundles them (re-serialised, coordinates rounded)", async () => {
  const bundled = (file) => compactJson(read(file), file.endsWith(".geojson"));
  const differs = SOURCE_FILES.filter((file) => bundled(file) !== read(file));
  assert.ok(differs.length > 0, "the bundled copies are not byte-identical to the sources");
  assert.equal(await loadLoader().bootPlacesAreCurrent(boot, fetcherFor(bundled)), true);
});

test("the boot file is stale when a data file's content changes, in either form", async () => {
  const loader = loadLoader();
  const edited = (file) => {
    const text = read(file);
    return file === "data/business-slugs.json" ? text.replace(/"slug":\s*"/, '"slug": "x') : text;
  };
  assert.equal(await loader.bootPlacesAreCurrent(boot, fetcherFor(edited)), false);
  const editedBundled = (file) => compactJson(edited(file), file.endsWith(".geojson"));
  assert.equal(await loader.bootPlacesAreCurrent(boot, fetcherFor(editedBundled)), false);
});
