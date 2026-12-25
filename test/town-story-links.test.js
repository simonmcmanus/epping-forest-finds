"use strict";
// A place named in a town's story is a link: the place's own address, so the live app moves the map to it
// (js/nav.js follows in-app links) and a reader without JavaScript still gets a real link.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir } = require("./helpers/make-temp-dir");

const { generateTownHubPages } = require("../scripts/generate-find-pages.js");
const { loadTowns, validateTowns } = require("../scripts/lib/towns.js");
const { loadAppRules, loadPlaces } = require("../scripts/report/map-inventory.js");
const ROOT = path.join(__dirname, "..");

function hubHtml(slug) {
  const dir = makeTempDir("efi-story-links-");
  fs.copyFileSync(path.join(ROOT, "app.html"), path.join(dir, "app.html"));
  fs.cpSync(path.join(ROOT, "data"), path.join(dir, "data"), { recursive: true });
  try {
    generateTownHubPages(dir);
    return fs.readFileSync(path.join(dir, "places", slug, "index.html"), "utf8");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("Chingford's story links Queen Elizabeth's Hunting Lodge to the place on the map", () => {
  const html = hubHtml("chingford");
  assert.match(html, /<a class="town-story-link" href="\/nearby\/#place=id%3Aqueen-elizabeths-hunting-lodge">Queen Elizabeth&#39;s Hunting Lodge<\/a>/);
});

test("a story's text is unchanged by its links, and every linked place exists in the place data", () => {
  const towns = loadTowns(ROOT);
  const ids = new Set(loadPlaces(loadAppRules(), ROOT).map((place) => String(place.id)));
  let linked = 0;
  for (const town of towns) {
    for (const link of (town.story && town.story.links) || []) {
      linked += 1;
      assert.ok(town.story.text.includes(link.text), `${town.slug}: "${link.text}" is in the story`);
      assert.ok(ids.has(link.id), `${town.slug}: ${link.id} is a real place`);
    }
  }
  assert.ok(linked >= 3, "the towns that name places link them");
});

test("a story link naming a place that does not exist is rejected", () => {
  const towns = loadTowns(ROOT);
  const doc = JSON.parse(JSON.stringify({ version: 1, towns }));
  doc.towns[0].story.links = [{ text: doc.towns[0].story.text.slice(0, 8), id: "no/such-place" }];
  assert.throws(() => validateTowns(doc, { placeIds: new Set(["way/1"]) }), /no\/such-place/);
  doc.towns[0].story.links = [{ text: "not in the story", id: "way/1" }];
  assert.throws(() => validateTowns(doc, { placeIds: new Set(["way/1"]) }), /not in the story|text/);
});
