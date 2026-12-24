"use strict";
// The arrow and coin line on the Apple Watch card (spec/spec-native.md "The card on Apple Watch"): native/ios/App/App/ForestGlance.swift,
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

const HERE = { fromLat: 51.65, fromLon: 0.05 };
const TO = {
  north: { toLat: 51.66, toLon: 0.05 },
  east: { toLat: 51.65, toLon: 0.066 },
  south: { toLat: 51.64, toLon: 0.05 },
  west: { toLat: 51.65, toLon: 0.034 },
};
const still = { speed: 0, course: -1, courseAccuracy: -1 };
const walking = (course, extra = {}) => ({ speed: 1.4, course, courseAccuracy: 10, ...extra });
const fix = (to, motion) => ({ ...HERE, ...TO[to], ...motion });

const arrows = {
  stillNorth: fix("north", still),
  stillWest: fix("west", still),
  stillSouth: fix("south", still),
  walkingAtIt: fix("east", walking(90)),
  walkingPastOnRight: fix("east", walking(50)),
  walkingAwayToLeft: fix("west", walking(90)),
  acrossNorth: fix("north", walking(350)),
  jitterLow: fix("east", walking(52)),
  jitterHigh: fix("east", walking(47)),
  slow: fix("east", walking(50, { speed: 0.4 })),
  justMoving: fix("east", walking(50, { speed: 0.5 })),
  noCourse: fix("east", walking(-1)),
  noCourseAccuracy: fix("east", walking(50, { courseAccuracy: -1 })),
  vagueCourse: fix("east", walking(50, { courseAccuracy: 90 })),
};
const heading = (degrees, northUp) => ({ degrees, northUp });
const directions = [heading(-45, true), heading(180, true), heading(0, false), heading(45, false), heading(90, false), heading(-90, false), heading(180, false), heading(-15, false)];
const cards = [{ face: "way", distance: "1.4km", name: "Hunting Lodge", arrow: -45, northUp: true }, { face: "finished" }];

// Each nearby tree as the controller asks about it: what a verify pays (absent for none) and whether it is within 10 m.
const earns = [{ atTree: false }, { atTree: true }, { pays: 0, atTree: false }, { pays: 1, atTree: false }, { pays: 1, atTree: true }, { pays: 2, atTree: false }, { pays: 2, atTree: true }];

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forest-glance-"));
    const driver = path.join(dir, "driver");
    const sources = [path.join(ROOT, "native", "ios", "App", "App", "ForestGlance.swift"), path.join(ROOT, "native", "test-glance", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ arrows, directions, cards, earns }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, () => body());

check("standing still, up is north and the arrow is the bearing to the place", () => {
  assert.deepEqual(out.arrows.stillNorth, heading(0, true));
  assert.deepEqual(out.arrows.stillWest, heading(-90, true));
  assert.deepEqual(out.arrows.stillSouth, heading(180, true));
});

check("walking, up is the way you are walking", () => {
  assert.deepEqual(out.arrows.walkingAtIt, heading(0, false));
  assert.deepEqual(out.arrows.walkingPastOnRight, heading(45, false));
  assert.deepEqual(out.arrows.walkingAwayToLeft, heading(180, false));
  assert.deepEqual(out.arrows.acrossNorth, heading(15, false));
});

check("a few degrees of GPS jitter leaves the arrow where it was", () => {
  assert.deepEqual(out.arrows.jitterLow, out.arrows.jitterHigh);
});

check("without a course to trust, the arrow is drawn north-up", () => {
  for (const name of ["slow", "noCourse", "noCourseAccuracy", "vagueCourse"]) assert.deepEqual(out.arrows[name], heading(90, true), name);
  assert.equal(out.arrows.justMoving.northUp, false);
});

check("VoiceOver names the arrow's direction", () => {
  assert.deepEqual(out.directions, ["north-west", "south", "ahead", "ahead to the right", "to the right", "to the left", "behind", "ahead"]);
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
