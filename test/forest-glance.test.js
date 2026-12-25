"use strict";
// Warmer or colder and the coin line on the Apple Watch card (spec/spec-native.md "The card on Apple Watch"): native/ios/App/App/ForestGlance.swift,
// compiled with swiftc and run through native/test-glance/main.swift. Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

// Runs of fixes on one card: each is [target, metres to it, speed in m/s], or null for no usable fix.
const to = (metres, speed = 1.4, target = "a") => [target, metres, speed];
const trends = {
  approaching: [to(200), to(195), to(191), to(190), to(186), to(179), to(175)],
  leaving: [to(200), to(209), to(210), to(215), to(221)],
  turningBack: [to(200), to(188), to(195), to(197), to(198.5)],
  // Walking straight at it, the GPS wobbling by a few metres each way.
  straight: [to(200), to(188), to(192), to(181), to(186), to(175), to(179), to(167), to(171), to(160)],
  noise: [to(200), to(206), to(193), to(209), to(191)],
  standing: [to(200), to(188), to(176, 0.4), to(176, 0), to(176, -1)],
  slowButMoving: [to(200), to(190, 0.5)],
  slowStops: [to(200), to(196, 0.2), to(192, 1), to(189, 1)],
  newTarget: [to(200), to(180), to(90, 1.4, "b"), to(79, 1.4, "b")],
  lostFix: [to(200), to(180), null, to(150), to(139)],
};
const cards = [{ face: "way", distance: "1.4km", name: "Hunting Lodge", trend: "colder" }, { face: "finished" }];

// Each nearby tree as the controller asks about it: what a verify pays (absent for none) and whether it is within 10 m.
const earns = [{ atTree: false }, { atTree: true }, { pays: 0, atTree: false }, { pays: 1, atTree: false }, { pays: 1, atTree: true }, { pays: 2, atTree: false }, { pays: 2, atTree: true }];

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forest-glance-"));
    const driver = path.join(dir, "driver");
    const sources = [path.join(ROOT, "native", "ios", "App", "App", "ForestGlance.swift"), path.join(ROOT, "native", "test-glance", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ trends, cards, earns }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, () => body());

const [W, C, N] = ["warmer", "colder", null];
const words = (name) => out.trends[name].map((word) => (word === "none" ? N : word));

check("walking closer says warmer once 10 m have been gained, and keeps saying it", () => {
  assert.deepEqual(words("approaching"), [N, N, N, W, W, W, W]);
});

check("walking away says colder once 10 m have been lost", () => {
  assert.deepEqual(words("leaving"), [N, N, C, C, C]);
});

check("turning back changes the word only after 10 m the other way", () => {
  assert.deepEqual(words("turningBack"), [N, W, W, W, C]);
});

check("a straight walk with a wobbling GPS does not flicker", () => {
  assert.deepEqual(words("straight"), [N, W, W, W, W, W, W, W, W, W]);
});

check("less than 10 m either way is GPS noise and says nothing", () => {
  assert.deepEqual(words("noise"), [N, N, N, N, N]);
});

check("standing still, or with no speed, says neither", () => {
  assert.deepEqual(words("standing"), [N, W, N, N, N]);
  assert.deepEqual(words("slowButMoving"), [N, W]);
  assert.deepEqual(words("slowStops"), [N, N, N, W]);
});

check("a new target, or a lost fix, starts again from neither", () => {
  assert.deepEqual(words("newTarget"), [N, W, N, W]);
  assert.deepEqual(words("lostFix"), [N, W, N, N, W]);
});

check("a card with only some of its fields is read", () => {
  assert.deepEqual(out.cards, cards);
});

check("a nearby tree's coin line names what a verify pays, and there is none where it pays nothing", () => {
  assert.deepEqual(out.notes, [
    null, null, null,
    "Verify to earn a coin", "Verify the tree to earn a coin",
    "Verify to earn 2 coins", "Verify the tree to earn 2 coins",
  ]);
});
