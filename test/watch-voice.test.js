"use strict";
// What the Apple Watch says to VoiceOver, and when it says "Further away" (spec/spec-native.md "Apple Watch"):
// native/ios/App/ForestWatch/WalkLogic.swift, compiled with swiftc and run through native/test-watch-voice/main.swift. Set
// SWIFTC to a compiler that is not on PATH.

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

const input = {
  distances: [1, 239.6, 1000, 1240],
  directions: [0, -45, 315, 180, 95],
  places: [{ name: "The Owl", icon: "beer" }, { name: "English Oak", icon: "tree-english-oak" },
    { name: "Old Charlie", icon: "tree-common-beech" }, { name: "Somewhere", icon: "pin" }, { name: "Stop" },
    { name: "Loughton Leisure Centre", icon: "walking-large" }],
  targets: [{ name: "Oak", metres: 240, arrow: -45 }, { name: "The Owl", icon: "beer", metres: 30 },
    { name: "Oak", metres: 60, arrow: 0, coins: "a coin", away: true }],
  rows: [{ name: "The Owl", icon: "beer", metres: 120 }, { name: "Oak", metres: 1, coins: "2 coins" }],
  news: [{ next: "following" }, { previous: "following", next: "following" }, { previous: "following", next: "arrived" }],
  // Closing, walking 12 m back out, closing again by 3 m, walking out again, then on to the next stop.
  walk: [["a", 60], ["a", 50], ["a", 62], ["a", 70], ["a", 66], ["a", 80], ["b", 80]]
    .map(([target, metres]) => ({ target, metres })),
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watch-voice-"));
    const driver = path.join(dir, "driver");
    const watch = path.join(ROOT, "native", "ios", "App", "ForestWatch");
    const sources = [path.join(watch, "WalkLogic.swift"), path.join(watch, "CoinMoment.swift"),
      path.join(ROOT, "native", "test-watch-voice", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify(input) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, () => body());

check("VoiceOver reads distances and directions in words", () => {
  assert.deepEqual(out.distances, ["1 metre", "240 metres", "1 kilometre", "1.2 kilometres"]);
  assert.deepEqual(out.directions, ["ahead", "ahead and left", "ahead and left", "behind", "right"]);
});

check("VoiceOver says what kind of place a picture stands for, unless the name already does", () => {
  assert.deepEqual(out.places, ["The Owl, pub", "English Oak", "Old Charlie, common beech tree", "Somewhere", "Stop",
    "Loughton Leisure Centre"]);
});

check("the arrow, distance and name are read as one sentence", () => {
  assert.deepEqual(out.targets, ["Oak, 240 metres, ahead and left", "The Owl, pub, 30 metres",
    "Oak, 60 metres, ahead, further away, a coin"]);
  assert.deepEqual(out.rows, ["The Owl, pub, 120 metres", "Oak, 1 metre, 2 coins"]);
});

check("a screen is announced when it changes kind, not on first sight or as the distance falls", () => {
  assert.deepEqual(out.news, ["", "", "now arrived"]);
});

check("\"Further away\" holds from the colder tap until the walker closes in again, for that stop only", () => {
  assert.deepEqual(out.walk, [false, false, true, true, false, true, false]);
});
