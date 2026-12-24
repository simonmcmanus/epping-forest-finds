"use strict";
// The one or two lines told on arriving somewhere (js/arrival-story.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { plaqueArrivalStory, treeArrivalStory, walkStopArrivalStory } = require("../js/arrival-story.js");

test("a plaque tells its inscription, else its story", () => {
  assert.equal(plaqueArrivalStory({ plaqueDetails: { inscription: "Poet George Barker was born here" }, folkloreSummary: "Other." }), "Poet George Barker was born here.");
  assert.equal(plaqueArrivalStory({ plaqueDetails: { inscription: null }, folkloreSummary: "Lived here." }), "Lived here.");
  assert.equal(plaqueArrivalStory({}), "");
});

test("a long story is cut after a whole sentence, not after an initial", () => {
  const long = `Short-story writer W. W. Jacobs lived near this site with St. John’s close by. ${"He wrote many more stories over the years that followed ".repeat(3)}`;
  assert.equal(plaqueArrivalStory({ folkloreSummary: long }), "Short-story writer W. W. Jacobs lived near this site with St. John’s close by.");
});

test("a long story with no sentence end is cut at a word, with an ellipsis", () => {
  const story = plaqueArrivalStory({ folkloreSummary: "lanterns ".repeat(40) });
  assert.ok(story.length <= 141, `${story.length}`);
  assert.match(story, /^(lanterns )*lanterns…$/);
});

test("a named tree tells the first sentence of its history", () => {
  const named = { historicalSignificance: ["It was first known as the Cuckoo Oak. It was renamed later.", "More."] };
  assert.equal(treeArrivalStory({ treeForm: "Veteran Pollard", girthMetres: 6 }, named), "It was first known as the Cuckoo Oak.");
  assert.equal(treeArrivalStory({}, { name: "Bedford's Oak", ...named }), "Bedford's Oak. It was first known as the Cuckoo Oak.");
  assert.equal(treeArrivalStory({}, { name: "Bedford's Oak", historicalSignificance: ["Bedford's Oak was named for a duke."] }), "Bedford's Oak was named for a duke.");
  const long = treeArrivalStory({}, { name: "Bedford's Oak", historicalSignificance: [`It was ${"very ".repeat(40)}old.`] });
  assert.ok(long.startsWith("Bedford's Oak. It was very") && long.length <= 141, long);
});

test("a veteran tree tells its form and girth, and how many people reach round a big one", () => {
  assert.equal(treeArrivalStory({ treeForm: "Veteran_Pollard", girthMetres: 3.7 }), "A pollard, 3.7 m round. It takes 2 or 3 people to reach round it.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran _ Multistem_pollard", girthMetres: "7.1" }), "A multistem pollard, 7.1 m round. It takes 4 or 5 people to reach round it.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran Coppice", girthMetres: 2.9 }), "A coppice, 2.9 m round.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran Pollard", girthMetres: 0 }), "A pollard.");
  assert.equal(treeArrivalStory({ treeForm: null, girthMetres: 2 }), "A veteran tree, 2 m round.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran", girthMetres: "" }), "");
});

test("a walk stop says nothing when any part of its confidence is low", () => {
  assert.equal(walkStopArrivalStory({ fact: "Built in 1883.", confidence: "high for plaque, low for folklore claim" }), "");
  assert.equal(walkStopArrivalStory({ fact: "Boudica fought here.", confidence: "low" }), "");
  assert.equal(walkStopArrivalStory({ fact: "Boudica fought here.", confidence: "Low-medium" }), "");
  assert.equal(walkStopArrivalStory({ fact: "Built in 1883.", confidence: "high, see below" }), "Built in 1883.");
  assert.equal(walkStopArrivalStory({ fact: "Built in 1883." }), "Built in 1883.");
  assert.equal(walkStopArrivalStory({}), "");
});

test("a walk stop's legend is told only when the whole of it fits", () => {
  const legend = "Local legend says cars here roll uphill. This is usually treated as an optical illusion.";
  assert.equal(walkStopArrivalStory({ fact: legend, confidence: "medium" }), legend);
  const long = `Local legend says cars here roll uphill, and drivers have told of it for a great many years. ${"It is usually treated as an optical illusion. ".repeat(2)}`;
  assert.equal(walkStopArrivalStory({ fact: long, confidence: "medium" }), "");
  const tradition = `Visitor sources link this spot with a highwayman. ${"They do not agree on where he stood. ".repeat(3)}`;
  assert.equal(walkStopArrivalStory({ fact: tradition, kind: "tradition" }), "");
  // Plain history may still be shortened.
  assert.notEqual(walkStopArrivalStory({ fact: "The hall was built for the town after the loss of lopping rights. ".repeat(3), kind: "place" }), "");
});

test("a tree under a metre round is told without its girth", () => {
  assert.equal(treeArrivalStory({ treeForm: "Veteran Pollard", girthMetres: 0.4 }), "A pollard.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran Pollard", girthMetres: 0.97 }), "A pollard.");
  assert.equal(treeArrivalStory({ treeForm: "Veteran Pollard", girthMetres: 1 }), "A pollard, 1 m round.");
  assert.equal(treeArrivalStory({ treeForm: null, girthMetres: 0.4 }), "");
});

test("a long story is not cut down to a first sentence that says next to nothing", () => {
  const story = plaqueArrivalStory({ folkloreSummary: `Royal Gunpowder Mills. ${"Powder ".repeat(30)}` });
  assert.ok(story.startsWith("Royal Gunpowder Mills. Powder"), story);
  assert.ok(story.endsWith("Powder…") && story.length <= 140, story);
});
