// @ts-check
// The 3D map saved for offline (spec-data-rendering.md "The 3D map saved for offline"): the base set saved in the background
// while 3D view is on, so that moving about the map does not wait for the signal, and the whole map while 3D navigation is on,
// said under its switch in Settings, and enough to open the 3D map cold with no signal. The states use a stand-in worker and a
// short list of files; the saving itself and the cold start use the real worker and the real files.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, steadyConnection, slowedConnection } = require("./helpers");
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));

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
    if (switchedOn !== null && localStorage.getItem("ff-3d-nav-v1") === null) localStorage.setItem("ff-3d-nav-v1", switchedOn ? "1" : "0");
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
  await page.route("**/data/places-map/offline.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ engine: {}, files: { "data/places-map/first.webp": 4500000, "data/places-map/second.webp": 5500000 }, base: { all: ["data/places-map/first.webp"], phone: [], wide: [] }, route: [] }) }));
  await page.addInitScript(([said, held]) => {
    const worker = window.__worker = { asked: [], answer: said, hold: held, waiting: [] };
    const keep = async (url, port) => {
      if (worker.answer === "ok") await (await caches.open(`forest-finds-data-${DATA_CACHE_VERSION}`)).put(url, new Response("kept"));
      port.postMessage(worker.answer === "ok" ? { ok: true } : { ok: false, full: worker.answer === "full" });
    };
    worker.release = () => { worker.hold = ""; for (const [url, port] of worker.waiting.splice(0)) keep(url, port); };
    Object.defineProperty(navigator.serviceWorker, "controller", {
      configurable: true,
      get: () => ({ postMessage: ({ type, url }, ports) => {
        // The app's own offline data is all saved: the base set waits for that.
        if (type === "SAVE_STATUS") setOfflineSaveStatus({ cached: 1, total: 1, complete: true });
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

test("navigation on by default does not by itself save the whole map", async ({ page }) => {
  await standIn(page, { on: null });
  await page.clock.install();
  await openSettings(page);
  await page.clock.runFor(20_000);
  await expect.poll(() => asked(page)).toEqual(["/data/places-map/first.webp"]);
  await expect(toggle(page)).toBeChecked();
  await expect(button(page)).toHaveText("Save now");
});

test("with 3D view on and 3D navigation off, only the base set is saved, and the rest once navigation is switched on", async ({ page }) => {
  await standIn(page, { on: false });
  await page.clock.install();
  await openSettings(page);
  // Well past the wait for the app to be at rest.
  await page.clock.runFor(20_000);
  await expect.poll(() => asked(page)).toEqual(["/data/places-map/first.webp"]);
  await expect(page.locator("#settingsOffline3d")).toBeHidden();
  await toggle(page).check();
  await expect(line(page)).toHaveText("Ready offline", { timeout: 20_000 });
  expect(await asked(page)).toHaveLength(2);
});

for (const [when, setUp] of [
  ["with 3D view off", () => localStorage.setItem("ff-3d-off-v1", "1")],
  ["while saving data", () => Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ saveData: true, effectiveType: "4g" }) })],
  ["on a slow connection", () => Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ effectiveType: "3g" }) })],
]) {
  test(`nothing is saved ${when}`, async ({ page }) => {
    await standIn(page, { on: false });
    await page.addInitScript(setUp);
    await page.clock.install();
    await page.goto("/nearby");
    await loaded(page);
    // Well past the wait for the app to be at rest.
    await page.clock.runFor(20_000);
    expect(await asked(page)).toEqual([]);
  });
}

test("on a slow connection Settings still offers Save now, and once saved the 3D map is used on that connection", async ({ page }) => {
  await standIn(page);
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { configurable: true, get: () => ({ effectiveType: "3g" }) }));
  await openSettings(page);
  await expect(line(page)).toHaveText("Not saved yet. About 10 MB.");
  await button(page).click();
  await expect(line(page)).toHaveText("Ready offline");
  await page.waitForFunction(() => localStorage.getItem("ff-3d-saved"));
  await page.reload();
  await loaded(page);
  expect(await page.evaluate(() => placesMapShows())).toBe(true);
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
  // The look the app takes by itself once at rest is over, or it would save the file again as soon as it is gone.
  await page.waitForFunction(() => !offline3d.timer && !offline3d.running);
  await page.evaluate(async () => (await caches.open(`forest-finds-data-${DATA_CACHE_VERSION}`)).delete(new URL("./data/places-map/second.webp", document.baseURI).href));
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
    await page.addInitScript(slowedConnection);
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

  // A first visit with the switch on, on a phone held upright, left until Settings' line would say "Ready offline": nothing
  // else is asked of the app, so that is enough by itself.
  async function saved(page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await prepare(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    await loaded(page);
    await page.waitForFunction(() => offline3d.phase === "ready", null, { timeout: 60_000, polling: 250 });
  }

  // The app opened afresh with no signal, at `path`, in a town that has never been opened in 3D.
  async function cold(page, context, path, viewport = { width: 390, height: 844 }) {
    await context.setOffline(true);
    const fresh = await context.newPage();
    await fresh.setViewportSize(viewport);
    await prepare(fresh);
    const lost = [];
    fresh.on("requestfailed", (request) => { if (/places-map/.test(request.url())) lost.push(request.url()); });
    await fresh.goto(path);
    await loaded(fresh);
    return { fresh, lost };
  }

  // The towns that stand with their own streets and houses, which come from the town's own file.
  const withStreets = (page) => page.evaluate(() => placesMap3d.map.state.streets.map((town) => town.slug));

  for (const [name, path, act, mode, viewport, streets] of [
    ["the way to a place", "/find/the-plume-of-feathers/", async (page) => {
      // The page opens looking at the place: the walking chip sets off, and from the flat map 3D navigation is one tap.
      await page.locator('#inspectorBody :is([data-action="start-walking"], [data-action="walk-from-my-location"])').first().click();
      await page.getByRole("button", { name: "Navigate in 3D" }).click();
    }, "place"],
    ["a walk's start", "/walks/save-the-forest", (page) => page.locator("[data-walk-start]").first().click(), "place"],
    // Saved upright, opened on its side: the wide ground and still pictures are saved too.
    ["High Beach, with the phone turned on its side,", "/places/high-beach/", async () => {}, "town", { width: 844, height: 390 }, "high-beach"],
  ]) {
    test(`${name} is shown in 3D when the app is opened with no signal`, async ({ page, context }) => {
      test.setTimeout(150_000);
      await saved(page);
      await page.close();
      const { fresh, lost } = await cold(page, context, path, viewport);
      await act(fresh);
      await expect(stage(fresh)).toHaveAttribute("data-mode", mode, { timeout: 40_000 });
      await rested(fresh);
      if (streets) await expect.poll(() => withStreets(fresh), "its own streets, from the saved file").toContain(streets);
      await expect(fresh.locator("#nav3dNotice")).toHaveCount(0);
      expect(lost).toEqual([]);
    });
  }

  test("a town's 3D buildings stand as shapes when the app is opened with no signal", async ({ page, context }) => {
    test.setTimeout(150_000);
    await saved(page);
    await page.close();
    const { fresh, lost } = await cold(page, context, "/places/high-beach/");
    await rested(fresh);
    await expect.poll(() => fresh.evaluate(() => Boolean(placesMap3d.map.spots().find((spot) => spot.id === "pub-the-owl")?.shape)), { timeout: 40_000 }).toBe(true);
    expect(lost).toEqual([]);
  });

  // What the caches hold of the 3D map, by its path under data/places-map/.
  const keptFiles = (page) => page.evaluate(async () => {
    const found = [];
    for (const name of await caches.keys()) for (const { url } of await (await caches.open(name)).keys()) found.push(new URL(url).pathname);
    return found.filter((file) => file.startsWith("/data/places-map/")).map((file) => file.slice("/data/places-map/".length));
  });

  test("with 3D navigation off the base set is kept, every town answers with no signal, and switching it on saves the rest", async ({ page, context }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await prepare(page, { on: false });
    await page.goto("/nearby");
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    await loaded(page);
    const list = await page.evaluate(() => fetch("/data/places-map/offline.json").then((answer) => answer.json()));
    const base = [...list.base.all, ...list.base.phone].map((file) => file.slice("data/places-map/".length));
    await expect.poll(async () => { const kept = await keptFiles(page); return base.filter((file) => !kept.includes(file)); }, { timeout: 60_000 }).toEqual([]);
    expect((await keptFiles(page)).filter((file) => /^(local|shapes)\/|^shaped\/(?!station-|historic-bancrofts-school)|^close\/(?!fronts)|^ground\/wide/.test(file))).toEqual([]);
    await context.setOffline(true);
    const towns = base.filter((file) => file.startsWith("towns/"));
    expect(towns).toHaveLength(12);
    expect(await page.evaluate((files) => Promise.all(files.map((file) => fetch(`./data/places-map/${file}`).then((answer) => answer.ok, () => false))), towns)).toEqual(towns.map(() => true));
    await page.evaluate(() => navigateInApp("/places/high-beach/"));
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 40_000 });
    await rested(page);
    await context.setOffline(false);
    await page.evaluate(() => navigateInApp("/settings"));
    await toggle(page).check();
    await expect(line(page)).toHaveText("Ready offline", { timeout: 60_000 });
  });

  // That it is the saved files which show it: without the town's own, it stands only as it is from far off, with no streets
  // of its own (spec "A file that cannot be had leaves the town as it is from far off").
  test("a town whose file was not saved stands as from far off, without its own streets, with no signal", async ({ page, context }) => {
    test.setTimeout(150_000);
    await saved(page);
    expect(await page.evaluate(async () => (await caches.open(`forest-finds-data-${DATA_CACHE_VERSION}`)).delete(new URL("./data/places-map/towns/high-beach.bin", document.baseURI).href))).toBe(true);
    // The browser's own cache is not what is being tested: only the worker's.
    await page.close();
    const { fresh, lost } = await cold(page, context, "/places/high-beach/");
    await expect.poll(() => lost.filter((url) => url.endsWith("towns/high-beach.bin")).length, { timeout: 40_000 }).toBeGreaterThan(0);
    // The town is up once the map has given its file up: it is not waited for again while the town is looked at.
    await expect(stage(fresh)).toHaveAttribute("data-mode", "town", { timeout: 40_000 });
    await rested(fresh);
    expect(await withStreets(fresh)).not.toContain("high-beach");
  });
});
