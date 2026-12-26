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

/** The second tap on Delete. One made too soon to count is ignored by the app, so it is tapped until it is taken. */
async function tapAgainToDelete(page) {
  const again = dialog(page).getByRole("button", { name: "Tap again to delete" });
  await expect(async () => {
    if (await again.count()) await again.click({ timeout: 1000 });
    await expect(again).toHaveCount(0, { timeout: 100 });
  }).toPass();
}

/** Arms Delete and confirms it. */
async function confirmDelete(page) {
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await expect(dialog(page).getByRole("button", { name: "Tap again to delete" })).toBeVisible();
  await tapAgainToDelete(page);
}

/** A native shell with the Share and Filesystem plugins; what they were asked is kept in window.__files. */
const inAppThatShares = (page, platform = "ios") => page.addInitScript((os) => {
  window.__files = [];
  window.__shareError = null;
  window.__FORCE_NATIVE_SHIM__ = { platform: os, plugins: {
    Filesystem: {
      writeFile: async (o) => { window.__files.push(["write", o.directory, o.path, o.data.slice(0, 4)]); return { uri: `file:///cache/${o.path}` }; },
      rmdir: async (o) => { window.__files.push(["rmdir", o.directory, o.path]); },
    },
    Share: { share: async (o) => {
      window.__files.push(["share", ...o.files]);
      if (window.__shareError) throw new Error(window.__shareError);
    } },
  } };
  Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
  Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
}, platform);

/** A share sheet that takes files and then fails. */
const failingShare = (page) => page.addInitScript(() => {
  Object.defineProperty(navigator, "canShare", { configurable: true, value: (data) => Boolean(data.files) });
  Object.defineProperty(navigator, "share", { configurable: true, value: async () => { throw new DOMException("no", "DataError"); } });
});

const failReadOne = () => { IDBObjectStore.prototype.get = () => { throw new DOMException("blocked", "UnknownError"); }; };

/** Holds the photo store shut until window.__openStore() is called. */
const holdStore = () => {
  const open = IDBFactory.prototype.open;
  const wait = window.setTimeout.bind(window);
  // The store's own 5s give-up would end the hold.
  window.setTimeout = (fn, ms, ...rest) => (ms === 5000 ? 0 : wait(fn, ms, ...rest));
  const held = [];
  window.__openStore = () => held.splice(0).forEach((go) => go());
  IDBFactory.prototype.open = function (...args) {
    const real = open.apply(this, args);
    if (args[0] !== "ff-tree-photos") return real;
    const proxy = {};
    real.onupgradeneeded = () => { proxy.result = real.result; proxy.onupgradeneeded(); };
    real.onsuccess = () => held.push(() => { proxy.result = real.result; proxy.onsuccess(); });
    return proxy;
  };
};

/** The clock goes in first: it replaces setTimeout, and holdStore has to wrap the replacement. */
async function holdTheStore(page) {
  await page.clock.setFixedTime(OCTOBER);
  await page.addInitScript(holdStore);
}

const historyLength = (page) => page.evaluate(() => history.length);
const onTreePage = async (page) => {
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  expect(page.url()).toContain(TREE);
};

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
  // A double tap only arms the button: the second click is not a confirmation.
  await dialog(page).getByRole("button", { name: "Delete" }).dblclick();
  await expect(dialog(page).getByRole("button", { name: "Tap again to delete" })).toBeVisible();
  expect(await stored(page)).toHaveLength(1);
  await tapAgainToDelete(page);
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
  await confirmDelete(page);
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

test("the Android app promises no outline, offers the phone's own camera at once, and no share button that would do nothing", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await expect(section(page)).toContainText("Take a photo of this tree and keep it here.");
  await expect(section(page)).toContainText("Photos stay on this phone.");
  await expect(section(page)).not.toContainText("outline");
  await openCamera(page);
  await expect(dialog(page).getByRole("alert")).toContainText("The live camera is not available in this app");
  await expect(dialog(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(await page.evaluate(() => window.__cam.tracks.length)).toBe(0);
  await choosePicture(page, await exifJpeg(page));
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await thumbs(page).first().click();
  await expect(dialog(page)).toContainText("This app cannot share photos yet.");
  await expect(dialog(page).getByRole("button", { name: "Share" })).toHaveCount(0);
  await expect(dialog(page).getByRole("link")).toHaveCount(0);
});

test("Back closes only the camera, keep or retake, or a photo, and stays on the tree page with nothing left behind", { tag: "@desktop" }, async ({ page }) => {
  await openTree(page);
  const back = async () => {
    await page.goBack();
    await expect(dialog(page)).toHaveCount(0);
    await onTreePage(page);
    await expect.poll(() => liveTracks(page)).toBe(0);
  };
  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  await back();
  await openCamera(page);
  await shutter(page).click();
  await expect(dialog(page).getByRole("button", { name: "Keep photo" })).toBeVisible();
  await back();
  expect(await stored(page)).toEqual([]);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await back();
  // Cancel, Close and keeping step back off their own entry, so the next Back is not spent on it.
  const length = await historyLength(page);
  const marked = () => page.evaluate(() => Boolean(history.state?.treePhoto));
  for (const [open, button] of [[() => openCamera(page), "Cancel"], [() => thumbs(page).first().click(), "Close"]]) {
    await open();
    expect(await marked()).toBe(true);
    await dialog(page).getByRole("button", { name: button }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(marked).toBe(false);
    await onTreePage(page);
  }
  await takeAndKeep(page);
  await expect.poll(marked).toBe(false);
  expect(await historyLength(page)).toBeLessThanOrEqual(length);
});

test("moving to another tree closes the camera and turns it off", async ({ page }) => {
  await openTree(page, OTHER_HASH);
  await page.evaluate((hash) => { location.hash = hash; }, `#tree=${TREE}`);
  await expect(section(page)).toHaveAttribute("data-tree-photos", /20647/);
  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  await page.evaluate((hash) => { location.hash = hash; }, "#tree=r20646");
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => liveTracks(page)).toBe(0);
  // The camera's own history entry is not left behind: each Back changes the tree on screen.
  await page.goBack();
  await expect(section(page)).toHaveAttribute("data-tree-photos", /20647/);
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.treePhoto))).toBe(false);
  await page.goBack();
  await expect(section(page)).toHaveAttribute("data-tree-photos", /20646/);
});

test("in the app a photo is shared as a file through the phone's share sheet, and a cancelled share says nothing", async ({ page }) => {
  await inAppThatShares(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  const share = dialog(page).getByRole("button", { name: "Share" });
  const asked = () => page.evaluate(() => window.__files);
  await share.click();
  await expect.poll(async () => (await asked()).filter((c) => c[0] === "share")).toEqual([["share", "file:///cache/shared-files/common-beech-2026-10-12.jpg"]]);
  // The last shared copy is removed before the next is written; the bytes are a JPEG in the cache directory.
  expect((await asked()).slice(0, 2)).toEqual([["rmdir", "CACHE", "shared-files"], ["write", "CACHE", "shared-files/common-beech-2026-10-12.jpg", "/9j/"]]);
  await page.evaluate(() => { window.__files = []; window.__shareError = "Share canceled"; });
  await share.click();
  await expect.poll(async () => (await asked()).map((c) => c[0])).toEqual(["rmdir", "write", "share", "rmdir"]);
  await expect(dialog(page)).not.toContainText("Could not share");
  await page.evaluate(() => { window.__shareError = "boom"; });
  await share.click();
  await expect(dialog(page)).toContainText("Could not share that photo.");
  await expect(share).toBeVisible();
  await page.evaluate(() => { window.__files = []; });
  await confirmDelete(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(await asked()).toEqual([["rmdir", "CACHE", "shared-files"]]);
});

test("a share that fails says so and offers a download, with the note about that copy", { tag: "@desktop" }, async ({ page }) => {
  await failingShare(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await dialog(page).getByRole("button", { name: "Share" }).click();
  await expect(dialog(page)).toContainText("Could not share that photo. The downloaded copy carries no location.");
  await expect(dialog(page)).not.toContainText("The shared copy");
  await expect(dialog(page).getByRole("link", { name: "Download" })).toBeFocused();
});

test("a photo that cannot be opened is said so", async ({ page }) => {
  await page.addInitScript(failReadOne);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).getByRole("alert")).toContainText("This photo could not be opened");
});

test("a camera that stops while a photo is being decided on is started again for a retake", async ({ page }) => {
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await expect(dialog(page).getByRole("button", { name: "Keep photo" })).toBeVisible();
  await page.evaluate(() => window.__cam.tracks.forEach((t) => { t.stop(); t.dispatchEvent(new Event("ended")); }));
  await dialog(page).getByRole("button", { name: "Retake" }).click();
  await expect.poll(() => liveTracks(page)).toBe(1);
  await expect(shutter(page)).toBeEnabled();
});

test("before the phone's photos are read the section claims nothing, and keeps its height", async ({ page }) => {
  await holdTheStore(page);
  await openTree(page);
  await expect(section(page).getByText(EMPTY)).toBeHidden();
  const height = () => section(page).evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  await page.evaluate(() => window.__openStore());
  await expect(section(page).getByText(EMPTY)).toBeVisible();
  expect(Math.abs((await height()) - before)).toBeLessThan(1);
});

test("at 320px with text at twice the size, the camera's controls do not overlap or clip and its message can be read from the top", async ({ page }) => {
  await fileSharing(page);
  await openTree(page);
  await takeAndKeep(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  const clipped = () => dialog(page).locator(".tree-camera-bar > *").evaluateAll((all) => all.filter((el) => {
    const r = el.getBoundingClientRect();
    const bar = el.parentElement.getBoundingClientRect();
    return el.scrollWidth > el.clientWidth + 1 || r.top < bar.top - 1 || r.bottom > bar.bottom + 1 || r.left < 0 || r.right > innerWidth + 1;
  }).map((el) => el.textContent || el.className));
  await openCamera(page);
  await expect(dialog(page).locator(".tree-camera-toggle")).toBeVisible();
  const toggle = await dialog(page).locator(".tree-camera-toggle").boundingBox();
  const round = await shutter(page).boundingBox();
  expect(toggle.x + toggle.width).toBeLessThan(round.x);
  expect(await clipped()).toEqual([]);
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await thumbs(page).first().click();
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await expect(dialog(page).getByRole("button", { name: "Tap again to delete" })).toBeVisible();
  expect(await clipped()).toEqual([]);
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await page.evaluate(() => { window.__cam.mode = "denied"; });
  await openCamera(page);
  const message = dialog(page).locator(".tree-camera-message");
  await expect(message).toBeVisible();
  expect(await message.evaluate((el) => {
    el.scrollTop = 0;
    return el.firstElementChild.getBoundingClientRect().top - el.getBoundingClientRect().top;
  })).toBeGreaterThanOrEqual(0);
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
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }));
  await page.addInitScript(failWrites);
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("The photo could not be saved");
  await expect(dialog(page).getByRole("img", { name: "The photo you just took" })).toBeVisible();
  await expect(dialog(page).getByRole("alert").locator("a, button")).toHaveCount(1);
  await expect(dialog(page).getByRole("button", { name: "Try again" })).toBeFocused();
  await expect(dialog(page).getByRole("button", { name: "Retake" })).toBeEnabled();
  await page.evaluate(() => { window.__fail = false; });
  await dialog(page).getByRole("button", { name: "Try again" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(1);
});

/** Holds every save back until window.__commit() is called. */
const holdSaves = () => {
  const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, "oncomplete");
  const held = [];
  window.__commit = () => held.splice(0).forEach((go) => go());
  window.__held = () => held.length;
  Object.defineProperty(IDBTransaction.prototype, "oncomplete", { ...done, set(handler) {
    done.set.call(this, this.mode === "readwrite" ? (event) => held.push(() => handler.call(this, event)) : handler);
  } });
};

test("while a photo is being saved it cannot be retaken, and focus stays on Keep", async ({ page }) => {
  await page.addInitScript(holdSaves);
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  const keep = dialog(page).getByRole("button", { name: "Keep photo" });
  await keep.click();
  await expect(dialog(page).getByRole("button", { name: "Retake" })).toBeDisabled();
  await expect(keep).toBeFocused();
  await page.waitForFunction(() => window.__held() > 0);
  await page.evaluate(() => window.__commit());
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

test("keeping a photo and deleting it are each announced", async ({ page }) => {
  await fileSharing(page);
  await openTree(page);
  const announced = page.locator("body > [data-photo-status]");
  await takeAndKeep(page);
  await expect(announced).toHaveText("Photo saved");
  await thumbs(page).first().click();
  await dialog(page).getByRole("button", { name: "Delete" }).click();
  await tapAgainToDelete(page);
  await expect(announced).toHaveText("Photo deleted");
});

test("snapshot: tree photos, section empty", async ({ page }) => {
  await openTree(page);
  await expect(section(page)).toContainText(EMPTY);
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
  await page.addInitScript(() => Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined }));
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
  await confirmDelete(page);
  await expect(dialog(page)).toContainText("could not be deleted");
  await snap(page, "viewer-delete-failure");
});

test("snapshot: tree photos, viewer in an app that cannot share", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await openCamera(page);
  await choosePicture(page, await exifJpeg(page));
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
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

test("snapshot: tree photos, section being read", async ({ page }) => {
  await holdTheStore(page);
  await openTree(page);
  await showSection(page);
  await snap(page, "section-reading", { map: true });
});

test("snapshot: tree photos, section in the Android app", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await expect(section(page)).toContainText("Take a photo of this tree and keep it here.");
  await showSection(page);
  await snap(page, "section-android", { map: true });
});

test("snapshot: tree photos, photo could not be opened", async ({ page }) => {
  await fileSharing(page);
  await page.addInitScript(failReadOne);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await expect(dialog(page).getByRole("alert")).toContainText("could not be opened");
  await snap(page, "viewer-unreadable");
});

test("snapshot: tree photos, camera with the last photo hidden", async ({ page }) => {
  await openTree(page);
  await takeAndKeep(page);
  await openCamera(page);
  await expect(shutter(page)).toBeEnabled();
  await dialog(page).getByRole("button", { name: "Hide old" }).click();
  await expect(dialog(page).locator(".tree-camera-ghost")).toBeHidden();
  await snap(page, "camera-ghost-hidden");
});

for (const [snapshot, errorName, title] of [["camera-none", "NotFoundError", "No camera can be used here"], ["camera-did-not-start", "NotReadableError", "The camera did not start"]]) {
  test(`snapshot: tree photos, ${snapshot}`, async ({ page }) => {
    await openTree(page);
    await page.evaluate((name) => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", name)); }, errorName);
    await openCamera(page);
    await expect(dialog(page).getByRole("alert")).toContainText(title);
    await snap(page, snapshot);
  });
}

test("snapshot: tree photos, camera in the Android app", async ({ page }) => {
  await inAndroidApp(page);
  await openTree(page);
  await openCamera(page);
  await expect(dialog(page).getByRole("alert")).toContainText("not available in this app");
  await snap(page, "camera-android");
});

test("snapshot: tree photos, save failure with share sheet", async ({ page }) => {
  await fileSharing(page);
  await page.addInitScript(failWrites);
  await openTree(page);
  await openCamera(page);
  await shutter(page).click();
  await dialog(page).getByRole("button", { name: "Keep photo" }).click();
  await expect(dialog(page).getByRole("alert").getByRole("button", { name: "Share" })).toBeVisible();
  await snap(page, "save-failure-share");
});

test("snapshot: tree photos, share failed", async ({ page }) => {
  await failingShare(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await dialog(page).getByRole("button", { name: "Share" }).click();
  await expect(dialog(page)).toContainText("Could not share that photo.");
  await page.evaluate(() => document.activeElement?.blur());
  await snap(page, "viewer-share-failed");
});

test("snapshot: tree photos, share failed in the app", async ({ page }) => {
  await inAppThatShares(page);
  await openTree(page);
  await takeAndKeep(page);
  await thumbs(page).first().click();
  await page.evaluate(() => { window.__shareError = "boom"; });
  await dialog(page).getByRole("button", { name: "Share" }).click();
  await expect(dialog(page)).toContainText("Could not share that photo.");
  await page.evaluate(() => document.activeElement?.blur());
  await snap(page, "viewer-share-failed-app");
});
