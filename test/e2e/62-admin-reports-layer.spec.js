const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin map Reports layer (issue 600 part 2): off by default, fetched when first switched on, one pin per place, tap for details.

const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const PIN = { key: "place:id:node/42", lat: 51.66, lon: 0.04, status: "questioned", st: "CLOSED", outcome: "accepted", n: 2, t: Date.parse("2026-10-22T12:00:00Z") };

async function openAdmin(page, onReports) {
  await skipOnboarding(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(/\/data\/(epping-forest-land|epping-buffer-land|local-environment|local-roads|local-paths)\.geojson/, (route) => json(route, 200, EMPTY));
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/admin\/reports/, onReports);
  await page.goto("/admin");
  await expect(page.locator("#adminApp")).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function pinPoint(page) {
  return page.evaluate((pin) => {
    const canvas = document.getElementById("adminCanvas");
    const { width, height } = canvasCssSize(canvas);
    const p = latLngToCanvas(pin.lat, pin.lon, width, height);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, PIN);
}

test.describe("Admin Reports layer", () => {
  test("is off until switched on, then shows a pin whose details open on tap, and switching off hides it", async ({ page }) => {
    const calls = [];
    await openAdmin(page, (route) => { calls.push(route.request().headers()["x-requested-with"]); return json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 2 }); });
    const toggle = page.getByRole("button", { name: "Reports" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(calls).toHaveLength(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#adminReportsNote")).toContainText("1 place with reports shown. 2 other places have reports but no known position.");
    expect(calls).toEqual(["admin"]);

    await page.mouse.click(...Object.values(await pinPoint(page)));
    const details = page.locator("#adminReportDetails");
    await expect(details).toBeVisible();
    await expect(details).toContainText("Questioned");
    await expect(details).toContainText("Closed");
    await expect(details).toContainText("Accepted");
    await expect(details).toContainText("2");
    await expect(details).toContainText("2 other places have reports but no known position");

    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.mouse.click(...Object.values(await pinPoint(page)));
    await expect(details).toBeHidden();
  });

  test("a failed load says so in words, never the raw answer, and Retry loads the pins", async ({ page }) => {
    let fail = true;
    await openAdmin(page, (route) => (fail
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "<html>upstream-detail</html>" })
      : json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 })));
    await page.getByRole("button", { name: "Reports" }).click();
    await expect(page.locator("#adminReportsNote")).toHaveText("Couldn't load place reports.");
    await expect(page.locator("body")).not.toContainText("upstream-detail");
    fail = false;
    await page.click("#adminReportsRetry");
    await expect(page.locator("#adminReportsNote")).toContainText("1 place with reports shown.");
  });
});
