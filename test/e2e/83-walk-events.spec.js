/**
 * Walk events (spec/spec.md "Walk events"): reaching stops queues walk_start, walk_stage and walk_complete with only the
 * walk id and progress, once per completion, and nothing without usage-analytics consent.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const FOREST = "save-the-forest";

async function openForestWalk(page, { consent }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route(/\/api\/track/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.addInitScript((on) => { localStorage.setItem("ff-track-v1", on ? "1" : "0"); }, consent);
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(`#inspectorBody .walk-card[data-walk-id="${FOREST}"]`).click();
  await page.getByRole("button", { name: "Start the walk" }).click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
}

async function reachCurrentStop(page) {
  const at = await page.evaluate(() => {
    const screen = walkScreen();
    const stop = loadedWalkById(screen.walkId).stops[screen.stopIndex];
    return { latitude: stop.lat, longitude: stop.lon };
  });
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ ...at, accuracy: 5 });
  await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => { applyLocationFix(position); resolve(); }, resolve, { maximumAge: 0 })));
  await page.getByRole("button", { name: /I'm here/ }).click();
}

const walkEvents = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("ff-track-queue") || "[]").filter((e) => e.type.startsWith("walk_")).map(({ type, walkId, stageIndex, stageCount, ...rest }) => ({ type, walkId, stageIndex, stageCount, extra: Object.keys(rest).sort() })));

test.describe("walk events", () => {
  test("reaching every stop queues one start, a stage per stop and one complete, and no position", async ({ page }) => {
    await openForestWalk(page, { consent: true });
    await reachCurrentStop(page);
    await expect.poll(() => walkEvents(page)).toEqual([
      { type: "walk_open", walkId: FOREST, extra: ["source", "ts", "uid"] },
      { type: "walk_start", walkId: FOREST, stageIndex: 0, stageCount: 3, extra: ["ts", "uid"] },
      { type: "walk_stage", walkId: FOREST, stageIndex: 0, stageCount: 3, extra: ["ts", "uid"] },
    ]);
    await page.evaluate(() => walkSelectStop(1));
    await reachCurrentStop(page);
    await page.evaluate(() => walkSelectStop(2));
    await reachCurrentStop(page);
    const events = await walkEvents(page);
    expect(events.map((e) => e.type)).toEqual(["walk_open", "walk_start", "walk_stage", "walk_stage", "walk_stage", "walk_complete"]);
    expect(events.at(-1)).toMatchObject({ walkId: FOREST, stageIndex: 2, stageCount: 3 });
    // Reaching an already reached stop again adds nothing.
    await page.evaluate(() => walkReachCurrentStop());
    expect((await walkEvents(page)).map((e) => e.type)).toEqual(events.map((e) => e.type));
  });

  test("without usage-analytics consent nothing is queued for a walk", async ({ page }) => {
    await openForestWalk(page, { consent: false });
    await reachCurrentStop(page);
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    expect(await walkEvents(page)).toEqual([]);
  });
});

const queued = (page, type) => page.evaluate((t) => JSON.parse(localStorage.getItem("ff-track-queue") || "[]").filter((e) => e.type === t), type);
const views = async (page) => (await queued(page, "feature")).filter((e) => e.feature === "view").map((e) => e.value);

test.describe("view and link recording", () => {
  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route(/\/api\/track/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await page.addInitScript(() => localStorage.setItem("ff-track-v1", "1"));
  });

  test("Nearby, Walks, Back and Walks again are each recorded as a view", async ({ page }) => {
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => loadedWalks() && walksEnabled());
    await expect.poll(() => views(page)).toEqual(["Nearby"]);
    await page.evaluate(() => openWalksPage());
    await expect.poll(() => views(page)).toEqual(["Nearby", "Walks"]);
    await page.goBack();
    await expect.poll(() => views(page)).toEqual(["Nearby", "Walks", "Nearby"]);
    await page.goForward();
    await expect.poll(() => views(page)).toEqual(["Nearby", "Walks", "Nearby", "Walks"]);
  });

  test("a walk link whose walks arrive after boot is still recorded as opened from a link", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/walks\.json/, async (route) => { await held; await route.continue(); });
    await page.goto(`/walks/${FOREST}`);
    await page.waitForFunction(() => !routerBooting);
    release();
    await expect.poll(async () => (await queued(page, "walk_open")).map((e) => [e.walkId, e.source])).toEqual([[FOREST, "link"]]);
  });
});
