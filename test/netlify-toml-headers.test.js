"use strict";
// The security headers netlify.toml sends: every path gets them, and the path-specific header blocks still apply.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const toml = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
const blocks = [...toml.matchAll(/^\[\[headers\]\]\s+for = "([^"]+)"\s+\[headers\.values\]\n((?:[ \t]+.*\n?)+)/gm)].map((match) => ({
  pattern: new RegExp(`^${match[1].replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`),
  values: Object.fromEntries([...match[2].matchAll(/([\w-]+) = "([^"]*)"/g)].map((value) => [value[1], value[2]])),
}));
/** Netlify applies every block whose pattern matches the path. */
const headersFor = (url) => Object.assign({}, ...blocks.filter((block) => block.pattern.test(url)).map((block) => block.values));

const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

test("every path is sent without type sniffing, without cross-origin framing and with a trimmed referrer", () => {
  for (const url of ["/", "/nearby", "/terms.html", "/admin", "/design-system/stage.html", "/sw.js", "/data/manifest.json", "/walks/a/", "/js/app.js"]) {
    const sent = headersFor(url);
    for (const [name, value] of Object.entries(SECURITY)) assert.equal(sent[name], value, `${url}: ${name}`);
  }
});

test("the path-specific caching, indexing and cross-origin headers still apply alongside them", () => {
  assert.equal(headersFor("/sw.js")["Cache-Control"], "no-cache");
  assert.equal(headersFor("/walks/a/")["X-Robots-Tag"], "noindex");
  assert.equal(headersFor("/data/manifest.json")["Access-Control-Allow-Origin"], "*");
  assert.equal(headersFor("/data/manifest.json")["Cache-Control"], "no-cache");
});
