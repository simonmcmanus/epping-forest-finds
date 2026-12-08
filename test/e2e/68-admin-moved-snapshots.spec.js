const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Screen-state snapshots for the admin map's "Trees in the wrong place" layer, on a desktop window and on a phone-sized one
// (admin runs in the desktop project only, so the phone layout is a viewport here). Baselines are written by CI, never by hand.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const T = Date.parse("2026-10-22T12:00:00Z");
const MOVED = [
  { target: "tree:101", tag: "A101", tlat: 51.66, tlon: 0.04, lat: 51.6615, lon: 0.0425, n: 3, mv: 1, t: T, d: 211 },
  { target: "tree:202", tag: "B202", tlat: 51.64, tlon: -0.02, lat: 51.645, lon: -0.03, n: 2, mv: 0, t: T - 86400000 * 5, d: 705 },
  { target: "tree:303", tag: "", tlat: 51.68, tlon: 0.0, lat: 51.678, lon: 0.012, n: 1, mv: 0, t: T - 86400000 * 9, d: 340 },
];
const answer = (moved) => (route) => json(route, 200, { generatedAt: 1, pins: [], unplaced: 0, truncated: 0, moved });
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } };

async function openAdmin(page, viewport, onReports) {
  await skipOnboarding(page);
  await page.setViewportSize(viewport);
  await page.clock.setFixedTime(new Date("2026-10-22T13:00:00Z"));
  await page.route(/\/data\/(epping-forest-land|epping-buffer-land|local-environment|local-roads|local-paths)\.geojson/, (route) => json(route, 200, EMPTY));
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/admin\/reports/, onReports);
  await page.goto("/admin#tracks");
  await expect(page.locator("#adminApp")).toBeVisible();
}

async function settled(page) {
  await expect.poll(() => page.evaluate(() => {
    const running = document.getAnimations().filter((a) => a.playState === "running" || a.pending).length;
    return running === 0 && getComputedStyle(document.getElementById("adminApp")).opacity === "1";
  })).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const toggleOn = (page) => page.getByRole("button", { name: "Trees in the wrong place" }).click();
const MAP = (page) => page.locator(".admin-map-area");

for (const [size, viewport] of Object.entries(VIEWPORTS)) {
  test.describe(`Admin map trees in the wrong place snapshots (${size})`, () => {
    test(`snapshot: admin map, trees in the wrong place loaded, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, answer(MOVED));
      await toggleOn(page);
      await expect(page.locator("#adminMovedNote")).toHaveText("3 trees reported in the wrong place.");
      await page.getByRole("button", { name: "Show all on the map" }).click();
      await expect(page.locator("#adminMovedNotice")).toHaveText("Showing all 3 trees on the map.");
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-loaded-${size}.png`);
    });

    test(`snapshot: admin map, trees in the wrong place list open, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, answer(MOVED));
      await toggleOn(page);
      await page.click("#adminMovedListSummary");
      await expect(page.getByRole("table", { name: "Trees reported in the wrong place" }).getByRole("row")).toHaveCount(4);
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-list-${size}.png`);
    });

    test(`snapshot: admin map, trees in the wrong place details open, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, answer(MOVED));
      await toggleOn(page);
      await page.click("#adminMovedListSummary");
      await page.getByRole("button", { name: "A101" }).click();
      await expect(page.locator("#adminMovedDetails")).toContainText("Tree in the wrong place: A101");
      await expect(page.locator("#adminMovedDetails")).toContainText("22/10/2026");
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-details-${size}.png`);
    });

    test(`snapshot: admin map, trees in the wrong place loading, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, () => new Promise(() => {}));
      await toggleOn(page);
      await expect(page.locator("#adminMovedNote")).toHaveText("Loading trees reported in the wrong place…");
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-loading-${size}.png`);
    });

    test(`snapshot: admin map, trees in the wrong place empty, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, answer([]));
      await toggleOn(page);
      await expect(page.locator("#adminMovedNote")).toHaveText("No trees reported in the wrong place yet.");
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-empty-${size}.png`);
    });

    test(`snapshot: admin map, trees in the wrong place failed with Retry, ${size}`, async ({ page }) => {
      await openAdmin(page, viewport, (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "x" }));
      await toggleOn(page);
      await expect(page.locator("#adminMovedNote")).toHaveText("Couldn't load the trees reported in the wrong place.");
      await expect(page.locator("#adminMovedRetry")).toBeVisible();
      await settled(page);
      await expect(MAP(page)).toHaveScreenshot(`admin-map-moved-trees-failed-${size}.png`);
    });
  });
}
