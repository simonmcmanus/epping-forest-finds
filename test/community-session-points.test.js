"use strict";

// Community account and points behaviour in js/community.js that does not need a browser: a hanging
// device-link request, the score left behind after sign-out, and the provisional points figure.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadCommunity({ fetch } = {}) {
  const storage = new Map([["ff-features-v1", JSON.stringify({ community: true })]]);
  const noop = () => {};
  const context = {
    console,
    crypto: require("node:crypto").webcrypto,
    document: { body: null, querySelectorAll: () => [], getElementById: () => null, addEventListener: noop, createElement: () => ({ setAttribute: noop, appendChild: noop }), activeElement: null },
    window: { addEventListener: noop, matchMedia: () => ({ matches: true }) },
    navigator: { onLine: true },
    localStorage: {
      getItem: (key) => storage.get(String(key)) ?? null,
      setItem: (key, value) => storage.set(String(key), String(value)),
      removeItem: (key) => storage.delete(String(key)),
    },
    state: { userLocation: { latitude: 51.65, longitude: 0.04, isDefault: true } },
    outboxAdd: async () => {},
    outboxFlush: noop,
    setTimeout,
    clearTimeout,
    fetch,
    // A short stand-in for the six second timeout, so the test does not wait for it.
    AbortSignal: { timeout: (ms) => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("signal timed out", "TimeoutError")), 30); return c.signal; } },
    Date, Math, Number, String, JSON, Map, Set, Promise, Object, Array, Boolean, Error,
  };
  context.hasRealLocation = () => Boolean(context.state.userLocation) && !context.state.userLocation.isDefault;
  context.globalThis = context;
  vm.createContext(context);
  for (const file of ["js/shared.js", "js/normalize.js", "js/points-currency.js", "js/community.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context, { filename: file });
  }
  return { context, storage };
}

test("a device link request that never answers still ends as a failed link", async () => {
  // Honours the abort signal like a real fetch; with no signal it would hang forever.
  const hanging = (url, options) => new Promise((resolve, reject) => {
    if (options && options.signal) options.signal.addEventListener("abort", () => reject(options.signal.reason));
  });
  const { context } = loadCommunity({ fetch: hanging });
  const settled = await Promise.race([
    context.communityPostLink("device-1_padpadpadpadpadpadpadpad").then((result) => ({ result }), (error) => ({ error })),
    new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 500)),
  ]);
  assert.ok(!settled.hung, "the link request settles instead of hanging");
  assert.equal(settled.error, undefined, "an aborted link does not throw");
  assert.equal(settled.result.ok, false);
});

test("signing out leaves no points score behind for the next visitor on this browser", () => {
  const { context, storage } = loadCommunity();
  storage.set("ff-community-score-v1", JSON.stringify({ points: 120, verified: 40, confirmed: 3, generatedAt: 5 }));
  storage.set("ff-community-score-at-v1", String(Date.now()));
  assert.equal(context.communityReadScore().points, 120);
  context.communityClearRemoteEntries();
  assert.equal(context.communityReadScore(), null);
  assert.equal(storage.has("ff-community-score-at-v1"), false);
});

test("the provisional header figure for an unconfirmed adventure check is one verify point", () => {
  const { context } = loadCommunity();
  const local = { a: { id: "a", status: "VERIFIED", adventure: true, ts: 10 } };
  assert.equal(context.communityPendingScore(local, 0).points, 1);
  const plain = { b: { id: "b", status: "VERIFIED", ts: 10 } };
  assert.equal(context.communityPendingScore(plain, 0).points, 1);
});
