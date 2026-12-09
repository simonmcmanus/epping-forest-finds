const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Screen-state snapshots for the admin map's Place reports layer. Admin is desktop only (this file is not in the
// mobile project's testMatch). Baselines are written by CI, never by hand. Everything is fixed: empty base layers,
// fictional pins and times, UTC.

test.use({ timezoneId: "UTC", locale: "en-GB", viewport: { width: 1280, height: 800 } });

const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const T = Date.parse("2026-10-22T12:00:00Z");
const PINS = [
  { key: "place:id:node/1", lat: 51.66, lon: 0.04, status: "questioned", st: "CLOSED", outcome: "accepted", n: 2, t: T },
  { key: "place:id:node/2", lat: 51.64, lon: 0.0, status: "reported", st: "DETAILS_CHANGED", outcome: "pending", n: 1, t: T - 3600000 },
  { key: "place:id:node/3", lat: 51.68, lon: -0.03, status: "conflict", st: "RENAMED", outcome: "conflicting", n: 2, t: T - 7200000 },
];

async function openAdmin(page, onReports, { roads = null } = {}) {
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date("2026-10-22T13:00:00Z"));
  await page.route(/\/data\/(epping-forest-land|epping-buffer-land|local-environment|local-roads|local-paths)\.geojson/, (route) => json(route, 200, EMPTY));
  if (roads) await page.route(/\/data\/local-roads\.geojson/, roads);
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/admin\/reports/, onReports);
  await page.goto("/admin#tracks");
  await expect(page.locator("#adminApp")).toBeVisible();
}

// The map is settled when the entrance fade and every transition have finished and the canvas has painted twice.
async function settled(page) {
  await expect.poll(() => page.evaluate(() => {
    const running = document.getAnimations().filter((a) => a.playState === "running" || a.pending).length;
    return running === 0 && getComputedStyle(document.getElementById("adminApp")).opacity === "1";
  })).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const toggleOn = (page) => page.getByRole("button", { name: "Place reports" }).click();
const loaded = (route) => json(route, 200, { generatedAt: 1, pins: PINS, unplaced: 0, truncated: 0 });
const MAP = (page) => page.locator(".admin-map-area");

test.describe("Admin map place reports snapshots", () => {
  test("snapshot: admin map, place reports loaded", async ({ page }) => {
    await openAdmin(page, loaded);
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toHaveText("3 places with reports shown.");
    await expect(page.locator(".admin-legend-report").first()).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-loaded.png");
  });

  test("snapshot: admin map, place report details open", async ({ page }) => {
    await openAdmin(page, loaded);
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toHaveText("3 places with reports shown.");
    await page.click("#adminReportsListSummary");
    await page.getByRole("button", { name: /Questioned: Closed/ }).click();
    await expect(page.locator("#adminReportDetails")).toContainText("Place report: Questioned");
    await expect(page.locator("#adminReportDetails")).toContainText("22/10/2026");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-report-details.png");
  });

  test("snapshot: admin map, place list open", async ({ page }) => {
    await openAdmin(page, loaded);
    await toggleOn(page);
    await page.click("#adminReportsListSummary");
    await expect(page.locator("#adminReportsList button")).toHaveCount(3);
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-list.png");
  });

  test("snapshot: admin map, place reports loading", async ({ page }) => {
    await openAdmin(page, () => new Promise(() => {}));
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toHaveText("Loading place reports…");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-loading.png");
  });

  test("snapshot: admin map, place reports failed with Retry", async ({ page }) => {
    await openAdmin(page, (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "x" }));
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toHaveText("Couldn't load place reports.");
    await expect(page.locator("#adminReportsRetry")).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-failed.png");
  });

  test("snapshot: admin map, place reports empty", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [], unplaced: 0, truncated: 0 }));
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toHaveText("No place reports yet.");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-empty.png");
  });

  test("snapshot: admin map, place reports some places unplaced", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: PINS, unplaced: 2, truncated: 0 }));
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toContainText("2 other places have reports but no known position.");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-unplaced.png");
  });

  test("snapshot: admin map, place reports truncated", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: PINS, unplaced: 0, truncated: 7 }));
    await toggleOn(page);
    await expect(page.locator("#adminReportsNote")).toContainText("Showing the most recent 3; 7 older not shown.");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-truncated.png");
  });

  test("snapshot: admin map, place reports off", async ({ page }) => {
    await openAdmin(page, () => { throw new Error("the reports endpoint must not be called while the layer is off"); });
    await expect(page.getByRole("button", { name: "Place reports" })).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".admin-legend-report").first()).toBeHidden();
    await expect(page.locator("#adminReportsNote")).toHaveText("");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-place-reports-off.png");
  });

  test("snapshot: admin map, layer note failed with Retry", async ({ page }) => {
    await openAdmin(page, loaded, { roads: (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "x" }) });
    await expect(page.locator("#adminLayerStatus")).toHaveText("Couldn't load the roads layer.");
    await expect(page.locator("#adminLayerNote .admin-layer-retry")).toBeVisible();
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-layer-note-failed.png");
  });

  test("snapshot: admin map, layer note loading", async ({ page }) => {
    await openAdmin(page, loaded, { roads: () => new Promise(() => {}) });
    await expect(page.locator("#adminLayerStatus")).toHaveText("Loading roads...");
    await settled(page);
    await expect(MAP(page)).toHaveScreenshot("admin-map-layer-note-loading.png");
  });
});
