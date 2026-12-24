// @ts-check
// "Your photos" on a veteran tree's page: line the trunk up, keep the photo on this phone, match it on a later visit, share or
// delete it (spec/spec.md "Tree photos"). The camera is a drawn stand-in: getUserMedia answers with a canvas stream.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw, waitForFrames } = require("./helpers");

const TREE = "r20647"; // a Common Beech
const TREE_HASH = `/nearby#tree=${TREE}`;
const OTHER_HASH = "/nearby#tree=r20646";
const OCTOBER = new Date("2026-10-12T11:00:00Z");
const DECEMBER = new Date("2026-12-24T11:00:00Z");
const EMPTY = "Line the trunk up with an outline, then come back another season and match it.";

const section = (page) => page.locator("#inspectorBody .tree-photos");
const dialog = (page) => page.locator("dialog.tree-camera");
const shutter = (page) => page.getByRole("button", { name: "Take photo", exact: true });
const thumbs = (page) => section(page).locator(".tree-photo");
const liveTracks = (page) => page.evaluate(() => window.__cam.tracks.filter((t) => t.readyState === "live").length);

/** A camera that draws a tree, with red stripes down both outer edges to show what a crop kept. */
async function fakeCamera(page) {
  await page.addInitScript(() => {
    const cam = { tracks: [], mode: "ok", season: "summer", pending: [] };
    window.__cam = cam;
    const stream = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 1200;
      const g = canvas.getContext("2d");
      const paint = () => {
        g.fillStyle = "#cfdde0";
        g.fillRect(0, 0, 1600, 1200);
        g.fillStyle = cam.season === "autumn" ? "#a8702e" : "#5e8550";
        for (const [x, y, r] of [[600, 300, 230], [850, 220, 260], [1050, 330, 220], [760, 420, 200]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
        g.fillStyle = "#6f7f4a";
        g.fillRect(0, 1000, 1600, 200);
        g.fillStyle = "#6b5a4a";
        g.fillRect(700, 400, 200, 660);
        g.fillStyle = "#ff0000";
        g.fillRect(0, 0, 80, 1200);
        g.fillRect(1520, 0, 80, 1200);
      };
      paint();
      const out = canvas.captureStream(10);
      const timer = setInterval(() => (out.getTracks()[0].readyState === "live" ? paint() : clearInterval(timer)), 100);
      cam.tracks.push(...out.getTracks());
      return out;
    };
    const media = navigator.mediaDevices || {};
    if (!navigator.mediaDevices) Object.defineProperty(navigator, "mediaDevices", { value: media });
    media.getUserMedia = () => {
      if (cam.mode === "denied") return Promise.reject(new DOMException("refused", "NotAllowedError"));
      if (cam.mode === "late") return new Promise((resolve) => cam.pending.push(() => resolve(stream())));
      return Promise.resolve(stream());
    };
  });
}

/** A phone whose share sheet takes files; what was shared is kept in window.__shared. */
const fileSharing = (page) => page.addInitScript(() => {
  window.__shared = [];
  Object.defineProperty(navigator, "canShare", { configurable: true, value: (data) => Boolean(data.files) });
  Object.defineProperty(navigator, "share", { configurable: true, value: async (data) => { window.__shared.push(data.files.map((f) => [f.name, f.type])); } });
});

const inAndroidApp = (page) => page.addInitScript(() => {
  window.__FORCE_NATIVE_SHIM__ = { platform: "android", plugins: {} };
  Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
});

const failDeletes = () => {
  IDBObjectStore.prototype.delete = () => { throw new DOMException("blocked", "UnknownError"); };
};

async function choosePicture(page, buffer) {
  const chooser = page.waitForEvent("filechooser");
  await dialog(page).getByRole("button", { name: "Use your phone's camera" }).click();
  await (await chooser).setFiles({ name: "tree.jpg", mimeType: "image/jpeg", buffer });
}

async function openTree(page, path = TREE_HASH, at = OCTOBER) {
  await page.clock.setFixedTime(at);
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  await setup(page, path);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await expect(section(page)).toBeVisible();
}

async function openCamera(page) {
  await section(page).getByRole("button", { name: /^Take (a photo of this tree|another)$/ }).click();
  await expect(dialog(page)).toBeVisible();
}

async function takeAndKeep(page) {
  const before = await thumbs(page).count();
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(before + 1);
}

/** The stored photos, with each JPEG's bytes read back as text and its pixel size. */
const stored = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open("ff-tree-photos");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains("photos")) { db.close(); resolve([]); return; }
    const all = db.transaction("photos").objectStore("photos").getAll();
    all.onsuccess = async () => {
      db.close();
      resolve(await Promise.all(all.result.map(async (r) => {
        const bitmap = await createImageBitmap(r.blob);
        const bytes = new Uint8Array(await r.blob.arrayBuffer());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const g = canvas.getContext("2d");
        g.drawImage(bitmap, 0, 0);
        return {
          tree: r.tree, type: r.blob.type, width: bitmap.width, height: bitmap.height,
          text: Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
          leftPixel: Array.from(g.getImageData(4, bitmap.height / 2, 1, 1).data),
        };
      })));
    };
  };
}));

/** A 400x300 JPEG carrying an EXIF block: turn-me-90-degrees, a description and a GPS directory. */
async function exifJpeg(page) {
  const plain = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 300;
    const g = canvas.getContext("2d");
    g.fillStyle = "#5e8550";
    g.fillRect(0, 0, 400, 300);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }), "base64");
  const tiff = Buffer.alloc(8 + 2 + 3 * 12 + 4 + 2 + 12 + 4 + 16);
  tiff.write("MM\0*", 0, "latin1");
  tiff.writeUInt32BE(8, 4);
  const entry = (at, tag, type, count, value) => {
    tiff.writeUInt16BE(tag, at);
    tiff.writeUInt16BE(type, at + 2);
    tiff.writeUInt32BE(count, at + 4);
    tiff.writeUInt32BE(value >>> 0, at + 8);
  };
  const gpsAt = 8 + 2 + 3 * 12 + 4;
  const textAt = gpsAt + 2 + 12 + 4;
  tiff.writeUInt16BE(3, 8);
  entry(10, 0x010e, 2, 16, textAt); // ImageDescription
  entry(22, 0x0112, 3, 1, 6 << 16); // Orientation: rotate 90 degrees
  entry(34, 0x8825, 4, 1, gpsAt); // GPS directory
  tiff.writeUInt16BE(1, gpsAt);
  entry(gpsAt + 2, 0x0001, 2, 2, 0x4e000000); // latitude ref "N"
  tiff.write("SECRET-LOCATION\0", textAt, "latin1");
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([plain.subarray(0, 2), head, body, plain.subarray(2)]);
}

test.beforeEach(async ({ page }) => { await fakeCamera(page); });

test("a tree with no photo offers to take one, and the camera shows an outline to line the trunk up with", { tag: "@desktop" }, async ({ page }) => {
  await openTree(page);
  await expect(section(page)).toContainText(EMPTY);
  await expect(section(page)).toContainText("Photos stay on this phone.");
  // After the visit stamp, before "How to identify".
  expect(await page.locator("#inspectorBody .tree-detail").evaluate((article) => {
    const at = (selector) => [...article.children].indexOf(article.querySelector(`:scope > ${selector}`));
    return at(".visit-stamp-slot") < at(".tree-photos") && at(".tree-photos") < at(".tree-guide");
  })).toBe(true);
  await openCamera(page);
  await expect(dialog(page).getByRole("heading")).toHaveText("Common Beech");
  await expect(dialog(page)).toContainText("Stand back until the trunk fits between the lines");
  await expect(dialog(page).locator(".tree-camera-outline")).toBeVisible();
  await expect(dialog(page).locator(".tree-camera-ghost")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: /old/ })).toHaveCount(0);
});

test("a kept photo is the part of the camera picture that was framed, is listed with its date, survives a reload and belongs to that tree only", { tag: "@desktop" }, async ({ page }) => {
  await openTree(page);
  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  const view = await dialog(page).locator("video").boundingBox();
  await shutter(page).click();
  await expect(dialog(page).getByRole("img", { name: "The photo you just took" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => liveTracks(page)).toBe(0);
  await expect(thumbs(page)).toHaveText(["12 October 2026"]);
  await expect(section(page).getByRole("button", { name: "Take another" })).toBeFocused();
  await expect(section(page)).toContainText("Tap a photo to share or delete it.");

  const [photo] = await stored(page);
  expect(photo.type).toBe("image/jpeg");
  expect(Math.max(photo.width, photo.height)).toBeLessThanOrEqual(1600);
  expect(photo.width / photo.height).toBeCloseTo(view.width / view.height, 1);
  // The 1600x1200 picture filled the view, so its red edges were cut off a view narrower than 4:3, as they were on screen.
  if (view.width / view.height < 1.2) expect(photo.leftPixel[0] > 200 && photo.leftPixel[1] < 60).toBe(false);

  await page.reload();
  await expect(thumbs(page)).toHaveText(["12 October 2026"]);
  await page.goto(OTHER_HASH);
  await expect(section(page)).toContainText(EMPTY);
});

test("on the next visit the last photo is faded over the live view and can be hidden", async ({ page }) => {
  await openTree(page);
  await takeAndKeep(page);
  await page.clock.setFixedTime(DECEMBER);
  await openCamera(page);
  const ghost = dialog(page).locator(".tree-camera-ghost");
  await expect(ghost).toBeVisible();
  expect(await ghost.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.6);
  await expect(dialog(page)).toContainText("Match your photo from 12 October");
  await dialog(page).getByRole("button", { name: "Hide old" }).click();
  await expect(ghost).toBeHidden();
  await dialog(page).getByRole("button", { name: "Show old" }).click();
  await expect(ghost).toBeVisible();
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(thumbs(page)).toHaveText(["12 October 2026", "24 December 2026"]);
});

test("retake keeps nothing, and the camera is off after Cancel, Escape, Back or the page being hidden", async ({ page }) => {
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Retake" }).click();
  await expect(shutter(page)).toBeEnabled();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => liveTracks(page)).toBe(0);
  await expect(section(page).getByRole("button", { name: "Take a photo of this tree" })).toBeFocused();
  expect(await stored(page)).toEqual([]);

  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => liveTracks(page)).toBe(0);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();

  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  const hide = (state) => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await hide("hidden");
  await expect.poll(() => liveTracks(page)).toBe(0);
  await hide("visible");
  await expect.poll(() => liveTracks(page)).toBe(1);
  await expect(shutter(page)).toBeEnabled();

  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => liveTracks(page)).toBe(0);
});

test("a camera that answers after the screen was closed is turned straight off", async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "late"; });
  await openCamera(page);
  await expect(dialog(page)).toContainText("Starting the camera");
  await expect(shutter(page)).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.__cam.pending.forEach((answer) => answer()));
  await expect.poll(() => page.evaluate(() => window.__cam.tracks.length)).toBe(1);
  await expect.poll(() => liveTracks(page)).toBe(0);
});

test("a repaint of the tree page keeps the section, the camera and its photo", async ({ page }) => {
  await openTree(page);
  await takeAndKeep(page);
  await openCamera(page);
  await page.evaluate(() => showTreeDetails(state.selected.item, null, "Tree record"));
  await waitForFrames(page, 3);
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => liveTracks(page)).toBe(1);
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(thumbs(page)).toHaveCount(1);
});

test("an open photo is shared as a file, and deleted only on a second tap", { tag: "@desktop" }, async ({ page }) => {
  await fileSharing(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).getByRole("heading")).toHaveText("12 October 2026");
  await expect(dialog(page)).toContainText("The shared copy carries no location.");
  await dialog(page).getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.evaluate(() => window.__shared)).toEqual([[["common-beech-2026-10-12.jpg", "image/jpeg"]]]);
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  expect(await stored(page)).toHaveLength(1);
  await dialog(page).getByRole("button", { name: "Tap again to delete" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(section(page)).toContainText(EMPTY);
  expect(await stored(page)).toEqual([]);
});

test("a browser that cannot share files is offered a download instead", { tag: "@desktop" }, async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }));
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).getByRole("button", { name: "Share" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await dialog(page).getByRole("link", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("common-beech-2026-10-12.jpg");
});

test("a refused camera says how to allow it, and the phone's own camera photo is stored without its EXIF or location", { tag: "@desktop" }, async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  await expect(dialog(page).getByRole("alert")).toContainText("The camera is not allowed");
  await expect(dialog(page)).toContainText("turn Camera on");
  await expect(dialog(page).locator(".tree-camera-outline")).toHaveCount(0);
  const input = dialog(page).locator("input[type=file]");
  await expect(input).toHaveAttribute("capture", "environment");
  await expect(input).toHaveAttribute("accept", "image/*");
  const fixture = await exifJpeg(page);
  expect(fixture.toString("latin1")).toContain("SECRET-LOCATION");
  await choosePicture(page, fixture);
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(thumbs(page)).toHaveCount(1);
  const [photo] = await stored(page);
  // Turned as the EXIF asked, then saved with no EXIF block at all.
  expect([photo.width, photo.height]).toEqual([300, 400]);
  expect(photo.text).not.toContain("Exif");
  expect(photo.text).not.toContain("SECRET-LOCATION");
});

test("a picture that cannot be read, and a photo that cannot be deleted, are said so", async ({ page }) => {
  await page.addInitScript(failDeletes);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await dialog(page).getByRole("button", { name: "Tap again to delete" }).click();
  await expect(dialog(page)).toContainText("The photo could not be deleted. Try again.");
  await expect(dialog(page).getByRole("button", { name: "Delete" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(thumbs(page)).toHaveCount(1);

  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  await choosePicture(page, Buffer.from("not a picture"));
  await expect(dialog(page).getByRole("alert")).toContainText("That picture could not be read");
  await expect(dialog(page).getByRole("button", { name: "Keep photo" })).toHaveCount(0);
});

test("the Android app offers the phone's own camera, and no share button that would do nothing", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  await expect(dialog(page).getByRole("alert")).toContainText("The live camera is not available in this app");
  await choosePicture(page, await exifJpeg(page));
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await thumbs(page).first().click();
  await expect(dialog(page)).toContainText("This app cannot share photos yet.");
  await expect(dialog(page).getByRole("button", { name: "Share" })).toHaveCount(0);
  await expect(dialog(page).getByRole("link")).toHaveCount(0);
});

const failWrites = () => {
  const add = IDBObjectStore.prototype.add;
  window.__fail = true;
  IDBObjectStore.prototype.add = function (...args) {
    if (window.__fail && this.name === "photos") throw new DOMException("full", "QuotaExceededError");
    return add.apply(this, args);
  };
};

test("a photo the phone cannot store stays on screen, to save a copy or try again", async ({ page }) => {
  await page.addInitScript(failWrites);
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("The photo could not be saved");
  await expect(dialog(page).getByRole("img", { name: "The photo you just took" })).toBeVisible();
  await expect(dialog(page).getByRole("alert").locator("a, button")).toHaveCount(1);
  await page.evaluate(() => { window.__fail = false; });
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(1);
});

test("refreshing the app keeps the photos, and the full reset removes them", async ({ page }) => {
  await openTree(page);
  await takeAndKeep(page);
  await page.goto("/nearby?nuke=true");
  await page.waitForURL((url) => !url.search.includes("nuke") && !url.pathname.includes("nuke"));
  // A fresh load, not a hash change on the page the reset landed on.
  await page.goto("about:blank");
  await page.goto(TREE_HASH);
  await expect(thumbs(page)).toHaveCount(1);
  await page.goto("/nearby?nuke=all");
  await page.waitForURL((url) => !url.search.includes("nuke") && !url.pathname.includes("nuke"));
  expect(await stored(page)).toEqual([]);
});

// --- Snapshots: every state of the section, the camera and a photo ---

async function snap(page, name, { map = false } = {}) {
  await page.mouse.move(0, 0);
  await waitForUiToSettle(page);
  if (map) await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot(`tree-photos-${name}.png`, { fullPage: false });
}

/** Brings the whole section into view in the sheet. */
async function showSection(page) {
  await section(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
}

async function seedTwo(page) {
  await openTree(page);
  await page.evaluate(() => { window.__cam.season = "autumn"; });
  await takeAndKeep(page);
  await page.clock.setFixedTime(DECEMBER);
  await page.evaluate(() => { window.__cam.season = "summer"; });
  await takeAndKeep(page);
}

test("snapshot: tree photos, section empty", async ({ page }) => {
  await openTree(page);
  await showSection(page);
  await snap(page, "section-empty", { map: true });
});

test("snapshot: tree photos, section with photos", async ({ page }) => {
  await seedTwo(page);
  await showSection(page);
  await page.evaluate(() => document.activeElement?.blur());
  await snap(page, "section-photos", { map: true });
});

test("snapshot: tree photos, section cannot read photos", async ({ page }) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException("blocked", "SecurityError"); }; });
  await openTree(page);
  await expect(section(page)).toContainText("Your photos could not be read from this phone.");
  await showSection(page);
  await snap(page, "section-unreadable", { map: true });
});

test("snapshot: tree photos, camera first photo", async ({ page }) => {
  await openTree(page);
  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  await snap(page, "camera-first");
});

test("snapshot: tree photos, camera with the last photo faded", async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.season = "autumn"; });
  await takeAndKeep(page);
  await page.clock.setFixedTime(DECEMBER);
  await page.evaluate(() => { window.__cam.season = "summer"; });
  await openCamera(page);
  await expect(dialog(page).locator(".tree-camera-ghost")).toBeVisible();
  await expect(shutter(page)).toBeEnabled();
  await snap(page, "camera-ghost");
});

test("snapshot: tree photos, keep or retake", async ({ page }) => {
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await expect(dialog(page).getByRole("button", { name: "Keep photo" })).toBeVisible();
  await snap(page, "keep");
});

test("snapshot: tree photos, camera starting", async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "late"; });
  await openCamera(page);
  await expect(dialog(page)).toContainText("Starting the camera");
  await snap(page, "camera-starting");
});

test("snapshot: tree photos, viewer", async ({ page }) => {
  await fileSharing(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).locator(".tree-camera-picture")).toBeVisible();
  await snap(page, "viewer");
});

test("snapshot: tree photos, viewer delete confirm", async ({ page }) => {
  await fileSharing(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).locator(".tree-camera-picture")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await expect(dialog(page).getByRole("button", { name: "Tap again to delete" })).toBeVisible();
  await snap(page, "viewer-delete");
});

test("snapshot: tree photos, camera unavailable", async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await snap(page, "camera-unavailable");
});

test("snapshot: tree photos, save failure", async ({ page }) => {
  await page.addInitScript(failWrites);
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page).getByRole("alert")).toBeVisible();
  await snap(page, "save-failure");
});

test("snapshot: tree photos, viewer download", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }));
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).getByRole("link", { name: "Download" })).toBeVisible();
  await snap(page, "viewer-download");
});

test("snapshot: tree photos, viewer delete failure", async ({ page }) => {
  await fileSharing(page);
  await page.addInitScript(failDeletes);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).locator(".tree-camera-picture")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await dialog(page).getByRole("button", { name: "Tap again to delete" }).click();
  await expect(dialog(page)).toContainText("could not be deleted");
  await snap(page, "viewer-delete-failure");
});

test("snapshot: tree photos, viewer in an app that cannot share", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page)).toContainText("This app cannot share photos yet.");
  await snap(page, "viewer-no-share");
});

test("snapshot: tree photos, picture unreadable", async ({ page }) => {
  await openTree(page);
  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  await choosePicture(page, Buffer.from("not a picture"));
  await expect(dialog(page).getByRole("alert")).toContainText("could not be read");
  await snap(page, "picture-unreadable");
});

test("snapshot: tree photos, section with photos dark", async ({ page }) => {
  await seedTwo(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await showSection(page);
  await page.evaluate(() => document.activeElement?.blur());
  await snap(page, "section-photos-dark", { map: true });
});
