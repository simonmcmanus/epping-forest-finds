// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, mockEventsApi, gotoAndWaitForMap, skipOnboarding, mockCowApi, waitForFrames } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

// startsAt/endsAt are relative to the real clock at test time -- a fixed date would drift out
// of "live" the moment this suite is run on a day other than when it was written.
function liveEventFixture(overrides = {}) {
  const now = Date.now();
  return {
    id: "live-fair",
    name: "Autumn Forest Fair",
    description: "Stalls and a guided walk.",
    lat: FOREST_LOCATION.latitude,
    lon: FOREST_LOCATION.longitude,
    startsAt: new Date(now - 60 * 60 * 1000).toISOString(),
    endsAt: new Date(now + 60 * 60 * 1000).toISOString(),
    sourceUrl: "https://example.com/autumn-fair",
    ...overrides,
  };
}

// The app checks for a nearby event only when a GPS fix arrives, and the emulated one can arrive before the events
// data does (a real phone just gets another). So wait for the event, then run the check the next fix would.
async function nextFixWithEventsLoaded(page) {
  await page.waitForFunction(() => state.landmarks.some(isEventCategory));
  await page.evaluate(() => checkEventProximityAlert(state.userLocation.latitude, state.userLocation.longitude));
}

// Read once, never retried: a retrying toHaveCount(0) can simply wait for a wrong cue to time out and go (CI allows
// 20 s, the cue lasts 15 s).
async function expectNoCueNow(page) {
  expect(await page.locator(".nearest-cue").count()).toBe(0);
}

// For an event that was never cued: nothing has marked it as pointed at either.
async function expectNeverAlerted(page) {
  await expectNoCueNow(page);
  expect(await page.evaluate(() => state.eventNearbyAlertedIds.size)).toBe(0);
}

test.describe("Events", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  // The list shows one cue at a time, and on a first visit here the tree adventure or the tree nudge competes for it
  // with the event. These specs are about the event cue: the reader has met the adventure and turned nudges off.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      localStorage.setItem("ff-community-nudges-off-v1", "1");
    });
  });

  test("Events is on by default and a live event opens with its date range and source link", async ({ page }) => {
    await mockEventsApi(page, [liveEventFixture()]);
    await setup(page);

    await expect.poll(() => page.evaluate(() => isSubfilterActive("events"))).toBe(true);

    const eventId = await page.evaluate(() => state.landmarks.find((p) => isEventCategory(p))?.id);
    expect(eventId).toBeTruthy();

    await page.evaluate((id) => {
      const place = state.landmarks.find((p) => isEventCategory(p) && p.id === id);
      focusOverviewItem("landmark", placeHashKey(place));
    }, eventId);

    await expect(page.locator("#inspectorTitle")).toHaveText("Autumn Forest Fair");
    await expect(page.locator("#inspectorType")).toHaveText("Happening now");
    await expect(page.locator("#inspectorBody")).toContainText("example.com");
  });

  test("a live event within the walking radius is pointed at on its own row in the Nearby list, with no overlay, and the row still opens the event", async ({ page }) => {
    await mockEventsApi(page, [liveEventFixture()]);
    await setup(page);
    await nextFixWithEventsLoaded(page);

    const row = page.locator("#inspectorBody .nearest-item.is-cue", { hasText: "Autumn Forest Fair" });
    await expect(row).toBeVisible();
    await expect(row.locator(".nearest-cue")).toContainText(/On now, \d+ min walk/);
    // Nothing else on screen announces it: the old banner is gone.
    await expect(page.locator("#eventNearbyBanner")).toHaveCount(0);

    await row.click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Autumn Forest Fair");
  });

  test("the cued row eases in, stays put while the cue is shown, and is removed when the cue ends", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mockEventsApi(page, [liveEventFixture()]);
    await setup(page);
    await nextFixWithEventsLoaded(page);
    const row = page.locator("#inspectorBody .nearest-item.is-cue", { hasText: "Autumn Forest Fair" });
    await expect(row).toBeVisible();
    const cue = row.locator(".nearest-cue");
    await expect(cue).toBeVisible();
    await expect(cue).toContainText(/On now, \d+ min walk/);
    // The cue eases in: it reaches full opacity.
    await expect.poll(() => cue.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    expect(Number(await cue.evaluate((el) => getComputedStyle(el).fontWeight)), "the cue line is bold, not small print").toBeGreaterThanOrEqual(700);
    // The cue never moves the row.
    const top = await row.evaluate((el) => el.getBoundingClientRect().top);
    await waitForFrames(page, 30);
    expect(await row.evaluate((el) => el.getBoundingClientRect().top)).toBe(top);
    // It leaves with the cue: the row stays in the list, the cue is removed once it has faded out.
    await page.evaluate(() => nearbyCueClear());
    await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-cue")).toHaveCount(0);
    const plain = page.locator("#inspectorBody .nearest-item", { hasText: "Autumn Forest Fair" });
    await expect(plain).toBeVisible();
    await expect.poll(() => plain.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });

  test("with reduced motion the cued row keeps its emphasis but does not animate", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockEventsApi(page, [liveEventFixture()]);
    await setup(page);
    await nextFixWithEventsLoaded(page);
    const row = page.locator("#inspectorBody .nearest-item.is-cue", { hasText: "Autumn Forest Fair" });
    await expect(row).toBeVisible();
    expect(await row.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await row.locator(".nearest-cue").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await row.evaluate((el) => getComputedStyle(el).boxShadow), "the static gold edge is still there").toContain("inset");
  });

  test("the event is pointed at once: the cue goes by itself and does not come back for the same event", async ({ page }) => {
    await mockEventsApi(page, [liveEventFixture()]);
    await setup(page);
    await nextFixWithEventsLoaded(page);

    await expect(page.locator("#inspectorBody .nearest-cue")).toHaveCount(1);
    await page.evaluate(() => nearbyCueClear());
    await expect(page.locator("#inspectorBody .nearest-cue")).toHaveCount(0);
    // More GPS fixes for the same event in range: still nothing.
    await page.evaluate(() => { checkEventProximityAlert(state.userLocation.latitude, state.userLocation.longitude); selectOverview(); });
    await waitForFrames(page, 20);
    await expectNoCueNow(page);
  });

  test("away from the Nearby list the event is not announced at all, and is pointed at when the list is back", async ({ page }) => {
    await mockEventsApi(page, [liveEventFixture()]);
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/settings");
    await nextFixWithEventsLoaded(page);
    await waitForFrames(page, 30);
    await expect(page.locator("#eventNearbyBanner")).toHaveCount(0);
    await expectNeverAlerted(page);

    await page.click("#nearbyToggle");
    await expect(page.locator("#inspectorBody .nearest-item", { hasText: "Autumn Forest Fair" })).toBeVisible();
    // The next GPS fix (the app gets one every few seconds) finds the list on screen.
    await page.evaluate(() => checkEventProximityAlert(state.userLocation.latitude, state.userLocation.longitude));
    await expect(page.locator("#inspectorBody .nearest-item.is-cue", { hasText: "Autumn Forest Fair" })).toBeVisible();
  });

  test("an upcoming (not yet live) event is never pointed at in the Nearby list", async ({ page }) => {
    const now = Date.now();
    await mockEventsApi(page, [liveEventFixture({
      id: "future-fair",
      startsAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      endsAt: new Date(now + 28 * 60 * 60 * 1000).toISOString(),
    })]);
    await setup(page);

    await nextFixWithEventsLoaded(page);
    await waitForFrames(page, 30);
    await expectNeverAlerted(page);
  });

  test("turning off the Events filter stops the event cue from showing", async ({ page }) => {
    await skipOnboarding(page);
    // A filter set that excludes "events" must be in place for the very first GPS fix -- set
    // via the same localStorage key the app itself restores from on boot (js/app.js reads
    // forest-finds-filter-state-v1), rather than patching state.overviewFilters afterwards,
    // which would be too late for the fix that already fired during boot.
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-filter-state-v1", JSON.stringify({ filters: ["trees"], expandedGroups: [] }));
    });
    await mockCowApi(page);
    await mockEventsApi(page, [liveEventFixture()]);
    await gotoAndWaitForMap(page);
    await nextFixWithEventsLoaded(page);

    await waitForFrames(page, 30);
    await expectNeverAlerted(page);
  });
});
