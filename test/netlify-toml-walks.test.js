"use strict";
// What netlify.toml ships for the walks paths: the list and a walk's own URL /walks/<id>/ are the app shell (walks are a beta
// feature: no generated page), and none is indexed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
const froms = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"/g)].map((match) => match[1]);

test("netlify.toml rewrites /walks to the app shell", () => {
  assert.ok(froms.includes("/walks"));
});

test("netlify.toml serves /walks/<id> and /walks/<id>/ as the app shell, where the beta guard decides", () => {
  assert.ok(froms.includes("/walks/:id") && froms.includes("/walks/:id/"));
});

test("every walks URL is noindex: the list, each walk and a town's walks tab", () => {
  const noindexed = [...toml.matchAll(/\[\[headers\]\]\s+for = "([^"]+)"\s+\[headers\.values\]\s+X-Robots-Tag = "noindex"/g)].map((match) => match[1]);
  for (const pattern of ["/walks", "/walks/*", "/places/*/walks/"]) assert.ok(noindexed.includes(pattern), `${pattern} is noindex`);
});

test("the old pollard trail address redirects to the veteran tree walk, ahead of the app-shell rewrite", () => {
  const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)];
  for (const from of ["/walks/pollard-trees-trail", "/walks/pollard-trees-trail/"]) {
    assert.deepEqual(rules.find((match) => match[1] === from)?.slice(2), ["/walks/veteran-tree-walk", "301"], from);
    assert.ok(froms.indexOf(from) < froms.indexOf("/walks/:id"), "the first matching rule wins");
  }
});

test("netlify.toml permanently redirects the old /towns URLs to /places", () => {
  const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)];
  const rule = (from) => rules.find((match) => match[1] === from);
  assert.deepEqual(rule("/towns/*").slice(2), ["/places/:splat", "301"]);
  assert.deepEqual(rule("/towns").slice(2), ["/places/", "301"]);
});

test("a trail sign's address /sign/<id> redirects to the walk as a sign arrival, with and without a trailing slash", () => {
  const rules = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)];
  for (const from of ["/sign/:id", "/sign/:id/"]) {
    assert.deepEqual(rules.find((match) => match[1] === from)?.slice(2), ["/walks/:id?from=sign", "302"], from);
  }
});
