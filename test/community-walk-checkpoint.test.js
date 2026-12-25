"use strict";

// A veteran-tree checkpoint on a walk page offers the same Verify card as the tree's own page (same button, same points).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const LISTED = { recordNumber: 4242, latitude: 51.6500, longitude: 0.0400 };
let WALKER = { latitude: 51.6500, longitude: 0.0400 };

function loadCommunity({ fix, at }) {
  if (at) WALKER = at;
  const storage = new Map([["ff-features-v1", JSON.stringify({ community: true })]]);
  const outbox = [];
  const noop = () => {};
  const document = {
    body: null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: noop,
    createElement: () => ({ setAttribute: noop, appendChild: noop }),
    activeElement: null,
  };
  const context = {
    console,
    crypto: require("node:crypto").webcrypto,
    document,
    window: { addEventListener: noop, matchMedia: () => ({ matches: true }) },
    navigator: { onLine: false },
    localStorage: {
      getItem: (key) => storage.get(String(key)) ?? null,
      setItem: (key, value) => storage.set(String(key), String(value)),
      removeItem: (key) => storage.delete(String(key)),
    },
    state: fix ? { userLocation: { ...WALKER, accuracy: fix.accuracy, isDefault: false } } : { userLocation: { latitude: 51.65, longitude: 0.04, isDefault: true } },
    outboxAdd: async (item) => { outbox.push(item); },
    outboxFlush: noop,
    setTimeout: () => 0,
    clearTimeout: noop,
    AbortSignal,
    Date, Math, Number, String, JSON, Map, Set, Promise, Object, Array, Boolean, Error,
  };
  context.hasRealLocation = () => Boolean(context.state.userLocation) && !context.state.userLocation.isDefault;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/normalize.js", "js/points-currency.js", "js/community.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  const widgetSends = [];
  context.widgetStateChanged = () => widgetSends.push(Object.keys(context.communityReadLocal()));
  vm.runInContext("globalThis.__api = { communityTreeCheckHtml, communityWriteLocal };", context);
  return { api: context.__api, outbox, widgetSends };
}


function text(html) {
  return html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#039;/g, "'").replace(/\s+/g, " ");
}

// Metres of latitude to degrees.
const north = (m) => ({ latitude: LISTED.latitude + m / 111320, longitude: LISTED.longitude });

test("a walker at the tree of a veteran-tree checkpoint sees the Verify button, ready to use", () => {
  const { api } = loadCommunity({ fix: { accuracy: 6 }, at: north(4) });
  const html = api.communityTreeCheckHtml(LISTED);
  assert.match(html, /<button[^>]*class="community-verify[^"]*"[^>]*data-status="VERIFIED"/, "the same Verify button the tree page has");
  assert.ok(!/class="community-verify[^>]*aria-disabled/.test(html), "ready to press");
  assert.match(html, /data-community-target="tree:4242"/, "it verifies the register tree");
  assert.match(text(html), /You're at the tree/);
});

test("a walker still on the route, away from the tree, is told to walk to the tree to verify", () => {
  const { api } = loadCommunity({ fix: { accuracy: 6 }, at: north(30) });
  const html = api.communityTreeCheckHtml(LISTED);
  assert.match(html, /community-verify/, "the Verify button is there");
  assert.match(text(html), /Walk within 10m/, "and says how close to get");
  assert.ok(!/You're within 10m of this tree/.test(text(html)));
});

test("with no location the checkpoint still offers the tree's Verify card and says to walk to the tree", () => {
  const { api } = loadCommunity({ fix: null });
  const html = api.communityTreeCheckHtml(LISTED);
  assert.match(html, /community-verify/);
  assert.match(text(html), /Walk within 10m|Turn on location/);
});

test("a tree with no position gives no card", () => {
  const { api } = loadCommunity({ fix: null });
  assert.equal(api.communityTreeCheckHtml({ recordNumber: 1 }), "");
});

test("a walker at the tree of a checkpoint sees no button that does nothing, only the working Verify button", () => {
  const { api } = loadCommunity({ fix: { accuracy: 6 }, at: north(4) });
  const html = api.communityTreeCheckHtml(LISTED);
  assert.ok(!/data-action="community-goto-check"/.test(html), "no pointer button: a walk page has no tree card to scroll to");
  assert.ok(!/community-placeholder/.test(html));
  assert.match(html, /<button[^>]*class="community-verify[^"]*"[^>]*data-status="VERIFIED"/);
  assert.ok(!/class="community-verify[^>]*aria-disabled/.test(html), "Verify is enabled");
});

test("far from the tree, the checkpoint says to walk within 10 m, then press Verify to earn the coins", () => {
  const { api } = loadCommunity({ fix: { accuracy: 6 }, at: north(30) });
  assert.match(text(api.communityTreeCheckHtml(LISTED)), /Walk within 10m to tick it, then press Verify for the coins/);
});

test("within 10 m and not yet verified, the checkpoint tells the walker to press Verify for the coins", () => {
  const { api } = loadCommunity({ fix: { accuracy: 6 }, at: north(4) });
  const shown = text(api.communityTreeCheckHtml(LISTED));
  assert.match(shown, /Within 10m\. Press Verify for the coins\./);
  assert.ok(!/Walk within 10m to verify/.test(shown));
});

test("the iPhone widget is told as soon as a tree goes into the reports log", () => {
  const { api, widgetSends } = loadCommunity({ fix: { accuracy: 6 } });
  api.communityWriteLocal({ "tree:4242": { status: "VERIFIED" } });
  assert.deepEqual(widgetSends.at(-1), ["tree:4242"]);
});
