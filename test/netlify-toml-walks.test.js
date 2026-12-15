"use strict";
// What netlify.toml ships for the walks paths: the list, and a walk's own page /walks/<id>/ (generated; the rewrite to the app
// shell is only the fallback when no file exists). The owner authorised the walk pages.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
const froms = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"/g)].map((match) => match[1]);

test("netlify.toml rewrites /walks to the app shell", () => {
  assert.ok(froms.includes("/walks"));
});

test("netlify.toml serves /walks/<id> and /walks/<id>/ (the generated page, or the app shell as fallback)", () => {
  assert.ok(froms.includes("/walks/:id") && froms.includes("/walks/:id/"));
});

test("a walk's own page is public: not noindex, and not on the alpha gate's path list", () => {
  const noindexed = [...toml.matchAll(/\[\[headers\]\]\s+for = "([^"]+)"\s+\[headers\.values\]\s+X-Robots-Tag = "noindex"/g)].map((match) => match[1]);
  assert.ok(noindexed.includes("/walks"));
  assert.ok(!noindexed.some((pattern) => pattern.startsWith("/walks/") && !pattern.startsWith("/walks/*/")), "no noindex rule for /walks/<id>/");
  const gate = fs.readFileSync(path.join(__dirname, "..", "netlify", "edge-functions", "alpha-gate.js"), "utf8");
  assert.ok(!/\/walks\/:|\/walks\/\*/.test(gate), "the gate does not cover /walks/<id>");
});

test("netlify.toml permanently redirects the old /towns URLs to /places", () => {
  const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)];
  const rule = (from) => rules.find((match) => match[1] === from);
  assert.deepEqual(rule("/towns/*").slice(2), ["/places/:splat", "301"]);
  assert.deepEqual(rule("/towns").slice(2), ["/places/", "301"]);
});
