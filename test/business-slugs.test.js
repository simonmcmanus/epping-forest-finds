/**
 * data/business-slugs.json is committed (not build-time output -- see its own header comment
 * and .gitignore) because the live app, the Ledger renderer and the page generator all read it
 * directly. That means it can go stale the same way the homepage's counts can: a landmark regen
 * or a weekly business-watch merge changes the underlying data but nobody remembers to also run
 * `npm run regen:business-slugs`. This test holds the committed file to a fresh rebuild of it,
 * the same drift-detection pattern as test/home-counts.test.js.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { buildIndex, buildPlaqueIndex, buildPlaqueSlugIndex, slugify, dedupeSlugs, outwardPostcode, OUTPUT_PATH, PLAQUE_OUTPUT_PATH } = require("../scripts/regenerate-business-slugs.js");

test("the committed data/business-slugs.json matches a fresh rebuild from the current data", () => {
  const committed = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"));
  const fresh = buildIndex();
  assert.deepEqual(
    committed.entries,
    fresh.entries,
    "data/business-slugs.json is stale -- run `npm run regen:business-slugs` and commit the result"
  );
});

test("the committed data/plaque-slugs.json matches a fresh rebuild from the current data", () => {
  const committed = JSON.parse(fs.readFileSync(PLAQUE_OUTPUT_PATH, "utf8"));
  assert.deepEqual(
    committed.entries,
    buildPlaqueSlugIndex().entries,
    "data/plaque-slugs.json is stale -- run `npm run regen:business-slugs` and commit the result"
  );
});

test("the browser plaque index carries only what the app needs to link a plaque to its page", () => {
  const committed = JSON.parse(fs.readFileSync(PLAQUE_OUTPUT_PATH, "utf8"));
  for (const entry of committed.entries) assert.deepEqual(Object.keys(entry).sort(), ["id", "name", "slug"]);
  assert.ok(fs.statSync(PLAQUE_OUTPUT_PATH).size < 20000, "the index the app downloads at boot stays small");
});

test("every plaque on the map gets one page entry slugged by its subject alone, and the business index holds no plaque", () => {
  const plaques = buildPlaqueIndex().entries;
  assert.ok(plaques.length >= 68, "every folklore plaque has a page entry");
  const ken = plaques.find((entry) => entry.name === "Blue Plaque: Ken Campbell");
  assert.equal(ken.slug, "ken-campbell");
  assert.equal(ken.plaque.subject, "Ken Campbell");
  assert.equal(ken.plaque.town, "Loughton");
  assert.match(ken.plaque.inscription, /Ken Campbell lived here/);
  for (const plaque of plaques) assert.doesNotMatch(plaque.slug, /plaque/, `${plaque.slug} leaves out the Blue Plaque prefix`);
  assert.equal(new Set(plaques.map((entry) => entry.slug)).size, plaques.length, "plaque slugs are unique");
  // A plaque linked to an OSM node is one place, so it has one entry, not one per record.
  assert.deepEqual(plaques.filter((entry) => /^(node|way|relation)\//.test(entry.id)), [], "the bare OSM node of a reviewed plaque link gets no page of its own");
  assert.deepEqual(buildIndex().entries.filter((entry) => entry.key === "plaques" || entry.plaque), [], "plaques are never indexed under /find/");
});

test("two plaques for one subject are told apart by postcode, then id", () => {
  const items = [
    { slugName: "Jane Doe", name: "Blue Plaque: Jane Doe", address: "1 High St, Loughton IG10 1AA", id: "folklore-1" },
    { slugName: "Jane Doe", name: "Blue Plaque: Jane Doe", address: "2 Low St, Epping CM16 4BB", id: "folklore-2" },
  ];
  assert.deepEqual(dedupeSlugs(items).map((item) => item.slug).sort(), ["jane-doe-cm16", "jane-doe-ig10"]);
});

test("slugify lowercases, hyphenates and strips punctuation", () => {
  assert.equal(slugify("The Forresters"), "the-forresters");
  assert.equal(slugify("A&S Grocers"), "a-and-s-grocers");
  assert.equal(slugify("Caffè Nero"), "caff-nero");
});

test("outwardPostcode reads the outward code from a UK address", () => {
  assert.equal(outwardPostcode("45-47 Station Road, London E4 7BJ"), "E4");
  assert.equal(outwardPostcode("275 High Street, Epping CM16 4DA"), "CM16");
  assert.equal(outwardPostcode(null), null);
  assert.equal(outwardPostcode("High Street, Epping"), null);
});

test("dedupeSlugs gives distinct items their plain slug", () => {
  const result = dedupeSlugs([{ name: "The Forresters", address: null, id: "node/1" }]);
  assert.equal(result[0].slug, "the-forresters");
});

test("dedupeSlugs disambiguates a name collision by postcode when that's unique per branch", () => {
  const result = dedupeSlugs([
    { name: "Costa", address: "1 High St, London E4 1AA", id: "node/1" },
    { name: "Costa", address: "2 High St, London E11 2BB", id: "node/2" },
  ]);
  assert.deepEqual(result.map((r) => r.slug).sort(), ["costa-e11", "costa-e4"]);
});

test("dedupeSlugs falls back to a numeric suffix when nothing else disambiguates", () => {
  const result = dedupeSlugs([
    { name: "Boots", address: "Boots, Leytonstone, London, E11 1HQ", id: "manual/boots" },
    { name: "Boots", address: "Boots, Wanstead, London, E11 2AE", id: "manual/boots" },
  ]);
  const slugs = result.map((r) => r.slug).sort();
  assert.deepEqual(slugs, ["boots", "boots-2"]);
});

test("no two entries in the real index ever share a slug", () => {
  const { entries } = buildIndex();
  const seen = new Set();
  for (const entry of entries) {
    assert.ok(!seen.has(entry.slug), `duplicate slug "${entry.slug}"`);
    seen.add(entry.slug);
  }
});

test("every entry belongs to the confirmed /find/ scope (food, locations and dog walks), never trees/transport/history/stories", () => {
  const { entries } = buildIndex();
  const allowedGroups = new Set(["food", "locations"]);
  for (const entry of entries) {
    // Dog walks are the one Nature category whose places are individual spots with their own page.
    assert.ok(allowedGroups.has(entry.groupKey) || entry.key === "dog_walks", `"${entry.name}" (${entry.key}) is in group "${entry.groupKey}", outside scope`);
  }
});

test("no entry is unnamed -- a place with no name is skipped rather than given an empty slug", () => {
  const { entries } = buildIndex();
  for (const entry of entries) {
    assert.ok(entry.name && entry.name.trim().length > 0);
  }
});

test("a folklore-sourced entry gets real coordinates, not null -- normalizeFolkloreLocations returns latitude/longitude, not lat/lon", () => {
  const { entries } = buildIndex();
  const folkloreEntries = entries.filter((e) => String(e.id).startsWith("folklore-"));
  assert.ok(folkloreEntries.length > 0, "the real data has at least one folklore-sourced business entry");
  for (const entry of folkloreEntries) {
    assert.ok(Number.isFinite(entry.lat) && Number.isFinite(entry.lon), `"${entry.name}" has no coordinates`);
  }
});

test("openingHours, summary and verifiedAt are carried through when the source data has them", () => {
  const { entries } = buildIndex();
  assert.ok(entries.some((e) => e.openingHours), "at least one real entry has opening hours");
  assert.ok(entries.some((e) => e.summary), "at least one real entry has a folklore summary");
  assert.ok(entries.some((e) => e.verifiedAt), "at least one real entry has a verification date");
});

test("curated pub history facts carry their figure, public source and portrait metadata", () => {
  const pubs = buildIndex().entries.filter((entry) => entry.key === "pubs" && entry.royal);
  assert.ok(pubs.length >= 19);
  for (const entry of pubs) {
    assert.ok(entry.royal.fact.includes(entry.royal.figure), entry.name);
    assert.ok(Array.isArray(entry.royal.sources) && entry.royal.sources.length > 0, `${entry.name} needs public sources`);
    for (const source of entry.royal.sources) {
      assert.ok(typeof source.label === "string" && source.label.trim(), `${entry.name} source needs a label`);
      assert.match(source.url, /^https:\/\/\S+$/, `${entry.name} needs a public https source url`);
    }
    if (entry.royal.icon === "monarch-oliver-cromwell") assert.equal(entry.royal.monarch, undefined, `${entry.name} is in the Commonwealth so names no monarch`);
    else if (String(entry.royal.icon).startsWith("monarch-")) assert.ok(entry.royal.monarch, `${entry.name} has a portrait so names a monarch`);
    else {
      assert.equal(entry.royal.icon, "history", entry.name);
      assert.equal(entry.royal.monarch, undefined, `${entry.name} has no reign so names no monarch`);
    }
  }
});
