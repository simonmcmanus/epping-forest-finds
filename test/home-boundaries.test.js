"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");

test("marketing assets are kept in a cache of their own, never the app's", async () => {
  const handlers = {};
  const opened = new Set();
  const cache = { match: async () => new Response("saved"), put: async () => {} };
  const context = vm.createContext({
    URL,
    Response,
    fetch: async () => new Response("new"),
    self: {
      location: new URL("https://example.test/sw.js"),
      addEventListener: (name, handler) => { handlers[name] = handler; },
    },
    caches: { keys: async () => ["forest-finds-home"], open: async (name) => { opened.add(name); return cache; } },
  });
  context.importScripts = (...scripts) => {
    for (const script of scripts) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, script.replace(/^\.\//, "")), "utf8"), context);
    }
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), context);
  for (const filename of fs.readdirSync(path.join(ROOT, "assets/home"))) {
    let answer;
    handlers.fetch({
      request: { url: `https://example.test/assets/home/${filename}?v=next`, method: "GET", mode: "cors" },
      respondWith(response) { answer = response; },
      waitUntil() {},
    });
    assert.equal(await (await answer).text(), "saved");
  }
  assert.deepEqual([...opened], ["forest-finds-home"]);
  assert.equal(vm.runInContext('APP_SHELL.some(url => url.includes("assets/home/"))', context), false);
});

test("the app entry point does not depend on marketing assets", () => {
  const html = fs.readFileSync(path.join(ROOT, "app.html"), "utf8");
  assert.doesNotMatch(html, /(?:src|href)=["'][^"']*assets\/home\//);
});

test("the homepage keeps a no-script Ledger route while its latest preview stays marketing-owned", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const script = fs.readFileSync(path.join(ROOT, "assets", "home", "home.js"), "utf8");
  assert.match(html, /id="latestLedgerLink" href="\/reports\/"/);
  assert.match(html, /<a class="more ledger-archive-link" href="\/reports\/"/);
  assert.doesNotMatch(script, /\/(?:js|css|data)\//);
});

// The one approved exception (spec/spec-marketing.md §5): the story's 3D forest is the map's own pictures, and the still
// that stands in for it. Never the app's code or styles. The story also fetches two of the app's files ahead, only for the
// browser's cache to have them when the reader goes on to the app: the one that holds its release, and its 3D engine at that
// release. They are named here because nothing else may be, and neither runs on the page (test/e2e/18-homepage-story.spec.js).
const AHEAD = { "assets/home/story.js": ["/js/app-cache-version.js", "/js/places-map-3d.js"] };
test("the homepage borrows nothing from the app but the 3D map's pictures, and the engine it fetches ahead for the app", () => {
  for (const file of ["index.html", "assets/home/story.js", "assets/home/story.css", "assets/home/home.js", "assets/home/home.css"]) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const borrowed = source.match(/["'`(\s]\/?(?:js|css|data)\/[\w./-]*/g) || [];
    assert.deepEqual(borrowed.map((found) => found.slice(1)).filter((found) => !found.startsWith("/data/places-map/")), AHEAD[file] || [], file);
  }
});
