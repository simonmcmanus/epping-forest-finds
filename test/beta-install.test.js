"use strict";
// The install step of the beta welcome (spec/spec-community.md "Beta hand-off notices"): which of the
// three states (Chromium prompt, iOS instructions, nothing) a device gets.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "beta-notices.js"), "utf8"), context);
const mode = (env) => vm.runInContext("betaInstallMode", context)(env);

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15";

test("a captured install prompt offers the install button", () => {
  assert.equal(mode({ hasPrompt: true, userAgent: "Chrome" }), "prompt");
});

test("iPhone and iPad Safari get the Add to Home Screen instructions", () => {
  assert.equal(mode({ userAgent: IPHONE }), "ios");
  assert.equal(mode({ userAgent: MAC, platform: "MacIntel", maxTouchPoints: 5 }), "ios");
});

test("Safari on a Mac without a touch screen gets nothing", () => {
  assert.equal(mode({ userAgent: MAC, platform: "MacIntel", maxTouchPoints: 0 }), "none");
});

test("Firefox desktop, with no prompt, gets nothing", () => {
  assert.equal(mode({ userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0" }), "none");
});

test("an installed app or the native shell gets nothing, even with a prompt or on iOS", () => {
  assert.equal(mode({ hasPrompt: true, standalone: true }), "none");
  assert.equal(mode({ userAgent: IPHONE, standalone: true }), "none");
  assert.equal(mode({ hasPrompt: true, isNative: true }), "none");
  assert.equal(mode({ userAgent: IPHONE, isNative: true }), "none");
});
