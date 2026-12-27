// @ts-check
// The 3D map saved for offline (spec-data-rendering.md "The 3D map saved for offline"): saved in the background while 3D
// navigation is on, said under its switch in Settings, and enough to open the 3D map cold with no signal. The states use a
// stand-in worker and a short list of files; the saving itself and the cold start use the real worker and the real files.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.654191, longitude: 0.064332, accuracy: 5 }, deviceScaleFactor: 1 });

const line = (page) => page.locator("#settingsOffline3dText");
const button = (page) => page.locator("#settingsOffline3dButton");
const toggle = (page) => page.getByRole("checkbox", { name: /3D navigation/ });
const stage = (page) => page.locator("#placesMapStage");
const asked = (page) => page.evaluate(() => window.__worker.asked.slice());

async function prepare(page, { on = true } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((switchedOn) => {
    window.__placesMap3dForce = true;
    if (switchedOn && localStorage.getItem("ff-3d-nav-v1") === null) localStorage.setItem("ff-3d-nav-v1", "1");
    // Software drawing takes nearly all of a 3D frame, and nothing here looks at the picture.
    for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
  }, on);
}
async function loaded(page) {
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
}

// A worker that keeps what it is asked to, or does not (`answer`: "ok", "fail", "full"). `hold` keeps those files waiting.
// The list is one of two files: 45% of it, then the rest.
async function standIn(page, { on = true, answer = "ok", hold = "" } = {}) {
  await prepare(page, { on });
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/data/places-map/offline.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ engine: {}, shared: { "data/places-map/first.webp": 4500000, "data/places-map/second.webp": 5500000 }, phone: {}, wide: {}, route: [] }) }));
  await page.addInitScript(([said, held]) => {
    const worker = window.__worker = { asked: [], answer: said, hold: held, waiting: [] };
    const keep = async (url, port) => {
      if (worker.answer === "ok") await (await caches.open("stand-in-3d")).put(url, new Response("kept"));
      port.postMessage(worker.answer === "ok" ? { ok: true } : { ok: false, full: worker.answer === "full" });
    };
    worker.release = () => { worker.hold = ""; for (const [url, port] of worker.waiting.splice(0)) keep(url, port); };
    Object.defineProperty(navigator.serviceWorker, "controller", {
      configurable: true,
      get: () => ({ postMessage: ({ type, url }, ports) => {
        if (type !== "SAVE_FILE") return;
        worker.asked.push(new URL(url).pathname);
        if (worker.hold && url.includes(worker.hold)) worker.waiting.push([url, ports[0]]);
        else keep(url, ports[0]);
      } }),
    });
  }, [answer, hold]);
}
async function openSettings(page) {
  await page.goto("/settings");
  await loaded(page);
  await page.locator("#settingsNav3dRow").scrollIntoViewIfNeeded();
}

test("saving starts by itself once the app is at rest, with 3D navigation on", async ({ page }) => {
  await standIn(page);
  await page.goto("/nearby");
  await loaded(page);
  await expect.poll(() => asked(page), { timeout: 20_000 }).toEqual(["/data/places-map/first.webp", "/data/places-map/second.webp"]);
});

test("nothing is saved with 3D navigation off, until it is switched on", async ({ page }) => {
  await standIn(page, { on: false });
  await openSettings(page);
  await page.waitForTimeout(8000);
  expect(await asked(page)).toEqual([]);
  await expect(page.locator("#settingsOffline3d")).toBeHidden();
  await toggle(page).check();
  await expect(line(page)).toHaveText("Ready offline", { timeout: 20_000 });
  expect(await asked(page)).toHaveLength(2);
});

test("Save now saves at once, the line follows it, and Settings looks again each time it is opened", async ({ page }) => {
  await standIn(page, { hold: "second" });
  await openSettings(page);
  await expect(line(page)).toHaveText("Not saved yet. About 10 MB.");
  await button(page).click();
  await expect(line(page)).toHaveText("Saving for offline, 45%");
  await expect(button(page)).toBeHidden();
  await expect(line(page)).toBeFocused();
  await expect(page.locator("#settingsOffline3dSay")).toHaveText("Saving for offline");
  await page.evaluate(() => window.__worker.release());
  await expect(line(page)).toHaveText("Ready offline");
  await expect(page.locator("#settingsOffline3dSay")).toHaveText("Ready offline");
  await page.evaluate(async () => (await caches.open("stand-in-3d")).delete(new URL("./data/places-map/second.webp", document.baseURI).href));
  await page.evaluate(() => navigateInApp("/nearby"));
  await page.evaluate(() => navigateInApp("/settings"));
  await expect(line(page)).toHaveText("Not saved yet. About 6 MB.");
});

test("a save cut off by losing the signal says how far it got, and goes on when the signal is back", async ({ page, context }) => {
  await standIn(page, { hold: "second" });
  await openSettings(page);
  await button(page).click();
  await expect(line(page)).toHaveText("Saving for offline, 45%");
  await context.setOffline(true);
  await expect(line(page)).toHaveText("No connection. 45% saved.");
  await page.evaluate(() => { window.__worker.waiting.splice(0).forEach(([, port]) => port.postMessage({ ok: false })); });
  await expect(line(page)).toHaveText("No connection. 45% saved.");
  await page.evaluate(() => { window.__worker.hold = ""; });
  await context.setOffline(false);
  await expect(line(page)).toHaveText("Ready offline", { timeout: 20_000 });
  expect((await asked(page)).filter((file) => file.endsWith("first.webp"))).toHaveLength(1);
});

test("a save that fails, or a phone with no room, says so and can be tried again", async ({ page }) => {
  await standIn(page, { answer: "fail" });
  await openSettings(page);
  await button(page).click();
  await expect(line(page)).toHaveText("Couldn't finish saving.");
  await page.evaluate(() => { window.__worker.answer = "full"; });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(line(page)).toHaveText("Not enough space on this phone to save it.");
  await page.evaluate(() => { window.__worker.answer = "ok"; });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(line(page)).toHaveText("Ready offline");
});

const SNAPSHOTS = [
  ["not saved yet", "missing", {}, async () => {}, "Not saved yet. About 10 MB."],
  ["saving", "saving", { hold: "second" }, async (page) => button(page).click(), "Saving for offline, 45%"],
  ["ready", "ready", {}, async (page) => button(page).click(), "Ready offline"],
  ["no connection", "offline", { hold: "second" }, async (page, context) => { await button(page).click(); await expect(line(page)).toHaveText("Saving for offline, 45%"); await context.setOffline(true); }, "No connection. 45% saved."],
  ["could not finish", "failed", { answer: "fail" }, async (page) => button(page).click(), "Couldn't finish saving."],
  ["no room", "full", { answer: "full" }, async (page) => button(page).click(), "Not enough space on this phone to save it."],
];
for (const [name, file, options, act, text] of SNAPSHOTS) {
  test(`snapshot: the 3D map saved for offline, ${name}`, async ({ page, context }) => {
    await standIn(page, options);
    // Only what is pressed here saves: the background save would race the picture.
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ effectiveType: "3g" }) }));
    await openSettings(page);
    await expect(line(page)).toHaveText("Not saved yet. About 10 MB.");
    await act(page, context);
    await expect(line(page)).toHaveText(text);
    await waitForUiToSettle(page);
    await page.locator("#settingsNav3dRow").evaluate((row) => row.scrollIntoView({ block: "center" }));
    await expect(page.locator("#settingsNav3dRow")).toHaveScreenshot(`settings-offline-3d-${file}.png`);
  });
}

test.describe("with the real worker and files", () => {
  test.use({ serviceWorkers: "allow" });
  const rested = (page) => page.waitForFunction(() => { const { map } = placesMap3d; return Boolean(map?.state) && map.state.fade === 1 && !map.state.moving; }, null, { timeout: 40_000, polling: 100 });

  // A first visit with the switch on, left until the 3D map and the app's own data are all saved.
  async function saved(page) {
    await prepare(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    await loaded(page);
    await page.evaluate(() => new Promise((resolve) => {
      navigator.serviceWorker.addEventListener("message", (event) => { if (event.data?.type === "DATA_SYNC_COMPLETE") resolve(); });
      navigator.serviceWorker.controller.postMessage({ type: "SYNC_DATA", requestId: "save-3d" });
    }));
    await page.waitForFunction(() => offline3d.phase === "ready", null, { timeout: 60_000, polling: 250 });
  }

  // The app opened afresh with no signal, at `path`, in a town that has never been opened in 3D.
  async function cold(page, context, path) {
    await context.setOffline(true);
    const fresh = await context.newPage();
    await prepare(fresh);
    const lost = [];
    fresh.on("requestfailed", (request) => { if (/places-map/.test(request.url())) lost.push(request.url()); });
    await fresh.goto(path);
    await loaded(fresh);
    return { fresh, lost };
  }

  for (const [name, path, act, mode] of [
    ["the way to a place", "/find/the-plume-of-feathers/", (page) => page.getByRole("button", { name: "Navigate in 3D" }).click(), "place"],
    ["a walk's start", "/walks/save-the-forest", (page) => page.locator("[data-walk-start]").first().click(), "place"],
    ["High Beach", "/places/high-beach/", async () => {}, "town"],
  ]) {
    test(`${name} is shown in 3D when the app is opened with no signal`, async ({ page, context }) => {
      test.setTimeout(150_000);
      await saved(page);
      await page.close();
      const { fresh, lost } = await cold(page, context, path);
      await act(fresh);
      await expect(stage(fresh)).toHaveAttribute("data-mode", mode, { timeout: 40_000 });
      await rested(fresh);
      await expect(fresh.locator("#nav3dNotice")).toHaveCount(0);
      expect(lost).toEqual([]);
    });
  }
});
