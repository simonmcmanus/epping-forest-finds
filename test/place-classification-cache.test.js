/**
 * Which filters a place belongs to is asked for every place, for every filter, on every redraw and list scan, so
 * js/categories.js remembers the parts of the answer that only depend on a place's own fields. Remembering must
 * never change an answer: this holds every real place in data/ to the original, uncached rules, for every filter,
 * and checks that a corrected or reloaded place is classified afresh.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { loadPlaces } = require("../scripts/report/map-inventory.js");

const ROOT = path.join(__dirname, "..");

function loadRules() {
  const context = { console, projectLonLat: () => null };
  vm.createContext(context);
  for (const file of ["js/categories.js", "js/normalize.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  return context;
}

// The rules as they were before any remembering: the oracle the cached ones are compared against.
const UNCACHED_RULES = `
  function osmPlaqueKind(place) {
    if (!place) return null;
    const kinds = [place.memorial, place["memorial:type"], place.historic, place.category].map(normalizeTag);
    if (kinds.includes("blue_plaque")) return "blue_plaque";
    if (!kinds.includes("plaque")) return null;
    return normalizeTag(place.colour) === "blue" ? "blue_plaque" : "plaque";
  }
  function hasPlaceTag(place, tag) {
    if (!place) return false;
    const normalized = normalizeTag(tag);
    return Array.isArray(place.categoryTags) && place.categoryTags.includes(normalized);
  }
  function matchesPlaceFilter(place, filterKey) { return computePlaceFilterMatch(place, filterKey); }
`;

function classify(context, places, keys) {
  context.__places = places;
  context.__keys = keys;
  return vm.runInContext(
    "__places.map((place) => __keys.filter((key) => matchesPlaceFilter(place, key)).join('|') + '#' + (osmPlaqueKind(place) || ''))",
    context,
  );
}

function filterKeys(context) {
  return Array.from(vm.runInContext("PLACE_FILTER_KEYS", context));
}

test("every real place is in the same filters with remembered classification as with the original rules", () => {
  const rules = loadRules();
  const reference = loadRules();
  const places = loadPlaces(rules, ROOT);
  assert.ok(places.length > 1000, "the real place data loaded");
  const keys = filterKeys(rules);
  assert.ok(keys.length > 20);

  const original = classify((vm.runInContext(UNCACHED_RULES, reference), reference), places, keys);
  const first = classify(rules, places, keys);
  const second = classify(rules, places, keys);
  assert.deepEqual(first, original);
  assert.deepEqual(second, original);
  assert.ok(first.some((entry) => entry.includes("plaques")), "plaques are present, so the plaque rules were exercised");
  assert.ok(first.some((entry) => entry.endsWith("#blue_plaque")), "blue plaques are present");
});

test("a place corrected after it was classified is classified afresh", () => {
  const rules = loadRules();
  const place = { name: "Test", category: "plaque", colour: "green", categoryTags: ["plaque", "history", "a", "b", "c", "d", "e"] };
  rules.__place = place;
  const kind = () => vm.runInContext("osmPlaqueKind(__place)", rules);
  const blue = () => vm.runInContext("matchesPlaceFilter(__place, 'blue_plaques')", rules);
  const tag = (name) => vm.runInContext(`hasPlaceTag(__place, ${JSON.stringify(name)})`, rules);

  assert.equal(kind(), "plaque");
  assert.equal(blue(), false);
  place.colour = "blue";
  assert.equal(kind(), "blue_plaque");
  assert.equal(blue(), true);
  place.category = "pub";
  assert.equal(kind(), null);

  const theatre = () => vm.runInContext("matchesPlaceFilter(__place, 'theatre')", rules);
  assert.equal(theatre(), false);
  place.categoryTags.push("theatre");
  assert.equal(theatre(), true, "a filter result is not served from before the tag was added");
  place.name = "Tube Station";
  place.category = "station";
  const underground = () => vm.runInContext("matchesPlaceFilter(__place, 'underground')", rules);
  assert.equal(underground(), true);
  place.name = "Somewhere";
  assert.equal(underground(), false, "a renamed place is classified by its new name");

  assert.equal(tag("late_tag"), false);
  place.categoryTags.push("late_tag");
  assert.equal(tag("late_tag"), true, "a tag added to the same list is found");
  place.categoryTags = ["fresh"];
  assert.equal(tag("late_tag"), false, "a replaced list is read, not the old one");
  assert.equal(tag("fresh"), true);
});

test("a place's plaque kind is worked out once, not once per filter", () => {
  const rules = loadRules();
  rules.__place = { name: "Plate", category: "plaque", memorial: "plaque", colour: "blue" };
  rules.__count = 0;
  vm.runInContext("const __normalizeTag = normalizeTag; normalizeTag = function (value) { __count += 1; return __normalizeTag(value); };", rules);
  vm.runInContext("for (const key of PLACE_FILTER_KEYS) matchesPlaceFilter(__place, key);", rules);
  const first = rules.__count;
  vm.runInContext("for (let i = 0; i < 5; i += 1) for (const key of PLACE_FILTER_KEYS) matchesPlaceFilter(__place, key);", rules);
  // Only the tag names the rules look up are normalised again, never the place's own plaque fields.
  assert.ok(first > 0);
  assert.ok((rules.__count - first) / 5 < first / 2, `${first} normalisations on the first pass, ${(rules.__count - first) / 5} on each later one`);
});
