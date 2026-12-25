"use strict";
// The coin-earned moment on the Apple Watch (spec/spec-native.md "Apple Watch"): when it happens, from the snapshots the
// iPhone really builds (walkSnapshotOf, js/walks.js). native/ios/App/ForestWatch/{WalkLogic,CoinMoment}.swift, compiled
// with swiftc and run through native/test-watch/main.swift. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { walkSnapshotOf } = require("../js/walks.js");

const ROOT = path.join(__dirname, "..");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

const NOW = 1_800_000_000_000;
const snap = (earned, { walkId = "royal", total = 3, at = NOW, openedAt = 0, brought = 0 } = {}) => ({
  ...walkSnapshotOf({ id: walkId, title: "Royal forest", stops: [{ name: "The Lodge", lat: 51.634, lon: 0.016 }] },
    { reached: [], completedAt: null }, { coins: { earned, total, brought }, now: at }),
  openedAt,
});
const got = (earned, options) => ({ snapshot: snap(earned, options) });

const walks = {
  earning: [got(0), got(1), got(1), got(3)],
  firstSight: [got(2)],
  decrease: [got(2), got(1), got(2)],
  otherWalk: [got(0), got(2, { walkId: "lodge" }), got(3)],
  otherWalkWithoutCoins: [got(1), got(0, { walkId: "lodge", total: 0 }), got(2)],
  treesNotLoaded: [got(2), got(0, { total: 0 }), got(2)],
  firstSightNotLoaded: [got(0, { total: 0 }), got(2)],
  relaunched: [got(1), { relaunch: true, ...got(2) }],
  oldNews: [got(0), { snapshot: snap(1), nowMs: NOW + 121_000 }, got(1)],
  lateButRecent: [got(0), { snapshot: snap(1), nowMs: NOW + 120_000 }],
  ended: [got(0), { end: true, ...got(1) }],
  // Another device's verifies arrive (a sign-in or restore), then one is made here, then one of theirs is checked again.
  broughtOver: [got(0), got(2, { brought: 2 }), got(3, { brought: 2 }), got(3, { brought: 1 })],
};

const reward = (extra = {}) => ({ coins: 1, walkId: "royal", shownWalkId: "royal", earnedAt: NOW, shownAt: NOW, ...extra });
const rewards = {
  one: reward(),
  shownLate: reward({ shownAt: NOW + 120_000 }),
  shownTooLate: reward({ shownAt: NOW + 120_001 }),
  walkChanged: reward({ shownWalkId: "lodge" }),
  twoWaiting: reward({ previous: { walkId: "royal", coins: 1, earnedAt: NOW - 30_000 } }),
  staleWaiting: reward({ previous: { walkId: "royal", coins: 1, earnedAt: NOW - 121_000 } }),
  otherWalkWaiting: reward({ previous: { walkId: "lodge", coins: 1, earnedAt: NOW } }),
};

// Followed for 12 hours from the walk itself: a coin sent later carries `activeAt`, when the walk was last sent.
const HOUR = 60 * 60 * 1000;
const stale = {
  recent: { snapshot: snap(0), nowMs: NOW + 11 * HOUR },
  old: { snapshot: snap(0), nowMs: NOW + 13 * HOUR },
  coinOnly: { snapshot: { ...snap(1, { at: NOW + 11 * HOUR }), activeAt: NOW }, nowMs: NOW + 13 * HOUR },
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-coins-"));
    const driver = path.join(dir, "driver");
    const watch = path.join(ROOT, "native", "ios", "App", "ForestWatch");
    const sources = [path.join(watch, "WalkLogic.swift"), path.join(watch, "CoinMoment.swift"), path.join(ROOT, "native", "test-watch", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ walks, rewards, stale, taps: [0, 1999, 2000] }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, () => body());

check("coins earned on the walk are celebrated once each, by how many are new", () => {
  assert.deepEqual(out.walks.earning, [0, 1, 0, 2]);
  assert.deepEqual(out.walks.relaunched, [0, 1]);
});

check("nothing is celebrated on first sight, on a walk change or on a decrease", () => {
  assert.deepEqual(out.walks.firstSight, [0]);
  assert.deepEqual(out.walks.decrease, [0, 0, 1]);
  assert.deepEqual(out.walks.otherWalk, [0, 0, 0]);
  assert.deepEqual(out.walks.otherWalkWithoutCoins, [0, 0, 0]);
});

check("an iPhone that has not yet loaded the coin trees does not make coins look newly earned", () => {
  assert.deepEqual(out.walks.treesNotLoaded, [0, 0, 0]);
  assert.deepEqual(out.walks.firstSightNotLoaded, [0, 0]);
});

check("coins earned more than two minutes before the Watch hears of them are dropped, as are those on an ended walk", () => {
  assert.deepEqual(out.walks.oldNews, [0, 0, 0]);
  assert.deepEqual(out.walks.lateButRecent, [0, 1]);
  assert.deepEqual(out.walks.ended, [0, 0]);
});

check("a moment missed with the screen off is shown within two minutes, for the same walk only", () => {
  assert.equal(out.rewards.shownLate.canShow, true);
  assert.equal(out.rewards.shownTooLate.canShow, false);
  assert.equal(out.rewards.walkChanged.canShow, false);
  assert.equal(out.rewards.twoWaiting.coins, 2);
  assert.equal(out.rewards.staleWaiting.coins, 1);
  assert.equal(out.rewards.otherWalkWaiting.coins, 1);
});

check("coins brought over from another device are not celebrated, and one earned here after them is", () => {
  assert.deepEqual(out.walks.broughtOver, [0, 0, 1, 0]);
});

check("VoiceOver says how many coins were earned", () => {
  assert.equal(out.rewards.one.label, "1 coin earned");
  assert.equal(out.rewards.twoWaiting.label, "2 coins earned");
});

check("the wrist is not tapped again within two seconds of another tap", () => {
  assert.deepEqual(out.taps, [false, false, true]);
});

check("a coin sent for a walk does not keep the Watch following it any longer", () => {
  assert.deepEqual(out.stale, { recent: false, old: true, coinOnly: true });
});
