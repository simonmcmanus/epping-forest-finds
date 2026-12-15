"use strict";
// What netlify.toml ships for the walks paths today. /walks/<id> has no rewrite yet (pending the owner's decision), so the
// shared-walk-link expectation is recorded as a known gap (todo), not asserted as shipped.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
const froms = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"/g)].map((match) => match[1]);

test("netlify.toml rewrites /walks to the app shell", () => {
  assert.ok(froms.includes("/walks"));
});

test("netlify.toml rewrites /walks/<id> to the app shell", { todo: "known gap: the /walks/* rule awaits the owner's authorisation" }, () => {
  assert.ok(froms.includes("/walks/*"));
});
