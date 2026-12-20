"use strict";
// The Town row is one component: no .town-row rule may take a colour from the place panel's --place-control, or the
// crest slot turns dark only inside place and tree panels. Browser check: test/e2e/68b-town-row-consistency.spec.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("no .town-row rule uses the place panel's --place-control", () => {
  const css = fs.readFileSync(path.join(__dirname, "../css/inspector.css"), "utf8");
  const offenders = css.split("\n").filter((line) => line.includes(".town-row") && line.includes("--place-control"));
  assert.deepEqual(offenders, []);
});
