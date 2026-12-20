"use strict";
// The OSM route importer: loading it must not run it, and a single LineString relation must work like a MultiLineString.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const script = path.join(__dirname, "..", "scripts", "import-osm-walk-routes.js");

test("requiring the importer does not run it or touch the data file", () => {
  const out = execFileSync(process.execPath, ["-e", `const m = require(${JSON.stringify(script)}); console.log(typeof m.longestLine)`], { encoding: "utf8" });
  assert.equal(out.trim(), "function");
});

test("the longest line of a relation is the line itself for a LineString and the longest member for a MultiLineString", () => {
  const { longestLine } = require(script);
  const line = [[0, 51.6], [0.01, 51.61], [0.02, 51.62]];
  assert.deepEqual(longestLine({ type: "LineString", coordinates: line }), line);
  const short = [[0, 51.6], [0.01, 51.6]];
  assert.deepEqual(longestLine({ type: "MultiLineString", coordinates: [short, line] }), line);
});
