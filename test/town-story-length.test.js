"use strict";
// The About tab's story is short reading text: Woodford's (36 words) is the model, and no town may run past 40 words.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadTowns } = require("../scripts/lib/towns.js");

const MAX_STORY_WORDS = 40;
const TOWNS = loadTowns(path.join(__dirname, ".."));
const words = (text) => String(text).trim().split(/\s+/).filter(Boolean).length;

test(`every town's About story is at most ${MAX_STORY_WORDS} words`, () => {
  for (const town of TOWNS.filter((t) => t.story && t.story.text)) {
    assert.ok(words(town.story.text) <= MAX_STORY_WORDS, `${town.slug}'s story is ${words(town.story.text)} words; the About story limit is ${MAX_STORY_WORDS} words (Woodford's 36 is the model), so trim it in data/towns.json`);
  }
});

test("every story link names text that is still in its story, so each link shows", () => {
  for (const town of TOWNS.filter((t) => t.story && t.story.text)) {
    for (const link of town.story.links || []) {
      assert.ok(town.story.text.includes(link.text), `${town.slug}'s story link "${link.text}" is no longer in its story text`);
    }
  }
});
