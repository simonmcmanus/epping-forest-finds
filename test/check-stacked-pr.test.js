/**
 * The stacked-PR guard (scripts/check-stacked-pr.js): a PR whose head contains another open PR's
 * head commit is stacked on it and must be rebased onto main instead.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { findStackedOn } = require("../scripts/check-stacked-pr.js");

// History: base <- a <- b <- c. Ancestry is "appears earlier in the chain".
const chain = ["base", "a", "b", "c"];
const isAncestor = (ancestor, descendant) => chain.indexOf(ancestor) <= chain.indexOf(descendant);

test("a PR with no other open PRs is not stacked", () => {
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: [], isAncestor }), []);
});

test("a PR containing another open PR's head is reported as stacked on it", () => {
  const others = [{ number: 7, headSha: "a" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor }), [7]);
});

test("an unrelated open PR head is ignored", () => {
  const unrelated = (ancestor, descendant) => ancestor === descendant;
  const others = [{ number: 7, headSha: "z" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor: unrelated }), []);
});

test("the PR's own entry and heads equal to the base are ignored", () => {
  const others = [{ number: 5, headSha: "c" }, { number: 8, headSha: "base" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor }), []);
});

test("every stacked-on PR is listed", () => {
  const others = [{ number: 7, headSha: "a" }, { number: 9, headSha: "b" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor }), [7, 9]);
});
