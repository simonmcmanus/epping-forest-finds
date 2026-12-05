/**
 * The stacked-PR guard (scripts/check-stacked-pr.js): a PR whose head contains another open PR's
 * head commit is stacked on it and must be rebased onto main instead.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { findStackedOn } = require("../scripts/check-stacked-pr.js");
const cli = path.join(__dirname, "..", "scripts", "check-stacked-pr.js");
const prsFile = prs => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stacked-")), "prs.json");
  fs.writeFileSync(file, JSON.stringify(prs));
  return file;
};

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

test("an open head that is already in main is not reported, but one only in this branch is", () => {
  // main = base, m (m is an ancestor of base); this branch = base <- a <- b <- c.
  const history = { m: ["m"], base: ["m", "base"], a: ["m", "base", "a"], c: ["m", "base", "a", "b", "c"] };
  const anc = (ancestor, descendant) => (history[descendant] || [descendant]).includes(ancestor);
  const others = [{ number: 7, headSha: "m" }, { number: 9, headSha: "a" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor: anc }), [9]);
});

test("a duplicate PR sharing this PR's head commit is reported as sharing the head, not stacked on", () => {
  const others = [{ number: 8, headSha: "c" }];
  assert.deepEqual(findStackedOn({ number: 5, headSha: "c", baseSha: "base", otherOpenHeads: others, isAncestor }), [8]);
  const r = spawnSync(process.execPath, [cli, "--number", "5", "--head", "c", "--base", "base", "--prs", prsFile([{ number: 8, headRefOid: "c" }])], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /#8 shares this PR's head commit/);
  assert.doesNotMatch(r.stdout, /stacked on open PR #8/);
});

test("a failed fetch of another open PR head makes the check unavailable (exit 2), never a silent pass", () => {
  const r = spawnSync(process.execPath, [cli, "--number", "5", "--head", "c", "--base", "base", "--prs", prsFile([]), "--fetch-failed", "7 9"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr + r.stdout, /unavailable.*#7.*#9/s);
});

test("stacking still exits 1 even when some fetches failed", () => {
  const r = spawnSync(process.execPath, [cli, "--number", "5", "--head", "c", "--base", "base", "--prs", prsFile([{ number: 8, headRefOid: "c" }]), "--fetch-failed", "7"], { encoding: "utf8" });
  assert.equal(r.status, 1);
});
