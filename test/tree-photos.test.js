"use strict";

// The pure rules behind a veteran tree's "Your photos" (js/tree-photos.js, spec/spec.md "Tree photos"). The camera,
// the screens and the device store are driven in test/e2e/125-tree-photos.spec.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const photos = require("../js/tree-photos.js");

test("a saved photo is the middle of the camera picture that filled the view", () => {
  // A landscape camera picture in a portrait view loses its sides, not its top or bottom.
  assert.deepEqual(photos.treePhotoCropRect(1920, 1080, 390, 520), { x: 555, y: 0, width: 810, height: 1080 });
  // A tall camera picture in a wider view loses its top and bottom.
  assert.deepEqual(photos.treePhotoCropRect(1080, 1920, 400, 400), { x: 0, y: 420, width: 1080, height: 1080 });
});

test("a stored photo's long edge is capped and a smaller one is not enlarged", () => {
  assert.deepEqual(photos.treePhotoFitSize(4032, 3024, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(photos.treePhotoFitSize(3024, 4032, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(photos.treePhotoFitSize(800, 600, 1600), { width: 800, height: 600 });
});

test("photos are listed oldest first", () => {
  const list = [{ id: "c", takenAt: 30 }, { id: "a", takenAt: 10 }, { id: "b", takenAt: 20 }];
  assert.deepEqual(photos.treePhotosOldestFirst(list).map((p) => p.id), ["a", "b", "c"]);
});

test("the match hint names the day, and the year only when it is not this year", () => {
  const now = new Date(2026, 11, 24).getTime();
  assert.equal(photos.treePhotoHintDate(new Date(2026, 9, 12).getTime(), now), "12 October");
  assert.equal(photos.treePhotoHintDate(new Date(2025, 9, 12).getTime(), now), "12 October 2025");
  assert.equal(photos.treePhotoDateText(new Date(2026, 9, 12).getTime()), "12 October 2026");
});

test("a shared photo is named after the tree and the day", () => {
  assert.equal(photos.treePhotoFileName("King's Oak (pollard)", new Date(2026, 0, 5).getTime()), "king-s-oak-pollard-2026-01-05.jpg");
  assert.equal(photos.treePhotoFileName("", new Date(2026, 0, 5).getTime()), "tree-2026-01-05.jpg");
});

test("a photo is shared where the phone can share files, downloaded in a browser that cannot, and neither in the app", () => {
  const file = { name: "a.jpg" };
  const sharing = { share() {}, canShare: (data) => data.files[0] === file };
  assert.equal(photos.treePhotoShareWay(sharing, file, false), "share");
  assert.equal(photos.treePhotoShareWay(sharing, file, true), "share");
  assert.equal(photos.treePhotoShareWay({}, file, false), "download");
  assert.equal(photos.treePhotoShareWay({ share() {}, canShare: () => false }, file, false), "download");
  assert.equal(photos.treePhotoShareWay({ share() {} }, file, false), "download");
  assert.equal(photos.treePhotoShareWay({}, file, true), "none");
  // In the app, its own share plugin takes the file, whatever the WebView offers.
  assert.equal(photos.treePhotoShareWay(sharing, file, true, true), "app");
  assert.equal(photos.treePhotoShareWay({}, file, false, true), "download");
});

test("a camera problem is said plainly, with how to allow it when it was refused", () => {
  const denied = photos.treePhotoCameraProblem({ name: "NotAllowedError" }, {});
  assert.match(denied.title, /camera is not allowed/i);
  assert.match(denied.text, /browser's settings for this site/);
  assert.match(photos.treePhotoCameraProblem({ name: "NotAllowedError" }, { native: true, platform: "ios" }).text, /phone's Settings/);
  // The Android app cannot be given the camera, so it is not told to change a setting.
  assert.doesNotMatch(photos.treePhotoCameraProblem({ name: "NotAllowedError" }, { native: true, platform: "android" }).text, /Settings/);
  assert.match(photos.treePhotoCameraProblem({ name: "NotFoundError" }, {}).title, /no camera/i);
  assert.match(photos.treePhotoCameraProblem({ name: "NotReadableError" }, {}).title, /did not start/i);
});
