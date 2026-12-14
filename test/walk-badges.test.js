"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROOT = path.join(__dirname, "..");
const badgeRoot = path.join(ROOT, "work", "community-icon-assets", "walk-badges");

test("walk badge pack has one transparent PNG per collected walk", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(badgeRoot, "manifest.json"), "utf8"));
  assert.equal(manifest.count, 39);
  assert.equal(manifest.badges.length, 39);
  assert.equal(manifest.format, "png");
  assert.equal(manifest.silhouette, "tall rounded hexagon");
  assert.equal(manifest.rim, "silver");
  assert.deepEqual(manifest.sharedElements, ["walkable path", "plain wooden trail signpost"]);

  for (const badge of manifest.badges) {
    const file = path.join(badgeRoot, badge.file);
    assert.ok(fs.existsSync(file), badge.id);
    const signature = fs.readFileSync(file).subarray(0, 8);
    assert.deepEqual([...signature], [137, 80, 78, 71, 13, 10, 26, 10], badge.id);
    assert.match(badge.file, /^rendered\/.+\.png$/, badge.id);
    assert.ok(badge.metadata.highlights.length || badge.metadata.landmarks.length, badge.id);
  }
});
