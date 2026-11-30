const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin map Reports layer (issue 600): one pin per place with community reports, tap for details, nothing silent on failure.

const BOUNDS = { minLat: 51.595, maxLat: 51.730, minLng: -0.110, maxLng: 0.155 };
const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const at = (min) => new Date(Date.parse("2026-10-22T12:00:00Z") + min * 60000).toISOString();
const tracks = () => ({
  locations: [[51.640, 0.000], [51.650, 0.020]].map(([lat, lng], i) => ({ type: "location", uid: "aaaaaaaa-1111", ts: at(i), lat, lng, heading: 0, navTarget: null })),
  clicks: [],
  meta: { storeName: "tracking-test", context: "test", windowDays: 30 },
});
const FOREST = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[BOUNDS.minLng, BOUNDS.minLat], [BOUNDS.maxLng, BOUNDS.minLat], [BOUNDS.maxLng, BOUNDS.maxLat], [BOUNDS.minLng, BOUNDS.maxLat], [BOUNDS.minLng, BOUNDS.minLat]]] } }] };
const PIN = { lat: 51.700, lon: 0.03, status: "CLOSED", outcome: "accepted", reports: 2, date: "2026-10-20" };
const FILES = ["epping-forest-land", "epping-buffer-land", "local-environment", "local-roads", "local-paths"];

async function openAdmin(page, reports) {
  await skipOnboarding(page);
  for (const file of FILES) await page.route(new RegExp(`/data/${file}\\.geojson`), (route) => json(route, 200, file === "epping-forest-land" ? FOREST : EMPTY));
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, tracks()));
  await page.route(/\/api\/community\/overlay\?admin=reports/, reports);
  await page.goto("/admin");
  await expect(page.locator("#adminApp")).toBeVisible();
  await expect(page.locator(".admin-user-item")).not.toHaveCount(0);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function canvasPoint(page, lat, lng) {
  return page.evaluate(([la, ln, bounds]) => {
    const rect = document.getElementById("adminCanvas").getBoundingClientRect();
    const saved = JSON.parse(localStorage.getItem("ff-admin-map-viewport") || "null") || { zoom: 1, panX: 0, panY: 0 };
    const mercY = (v) => -Math.log(Math.tan(Math.PI / 4 + (v * Math.PI / 180) / 2)) * 180 / Math.PI;
    const minX = bounds.minLng; const maxX = bounds.maxLng; const minY = mercY(bounds.maxLat); const maxY = mercY(bounds.minLat);
    const w = rect.width; const h = rect.height;
    const pad = Math.max(18, Math.min(w, h) * 0.045);
    const base = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxY - minY));
    const bx = (w - (maxX - minX) * base) / 2 + (ln - minX) * base;
    const by = (h - (maxY - minY) * base) / 2 + (mercY(la) - minY) * base;
    return { x: rect.left + w / 2 + saved.panX + saved.zoom * (bx - w / 2), y: rect.top + h / 2 + saved.panY + saved.zoom * (by - h / 2) };
  }, [lat, lng, BOUNDS]);
}

test.describe("Admin map: community reports layer", () => {
  test("the Reports toggle draws a pin per place, says how many were left off, and a tap shows the report details", async ({ page }) => {
    await openAdmin(page, (route) => json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 3 }));
    await expect(page.locator("#adminReportsNote")).toBeHidden();
    await page.getByRole("button", { name: "Reports" }).click();
    await expect(page.getByRole("button", { name: "Reports" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#adminReportsStatus")).toHaveText("1 place with community reports. 3 left off: no known position.");
    const p = await canvasPoint(page, PIN.lat, PIN.lon);
    await page.mouse.click(p.x, p.y);
    const sheet = page.getByRole("region", { name: "Tap details" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("Closed");
    await expect(sheet).toContainText("Accepted");
    await expect(sheet).toContainText("2");
    await page.getByRole("button", { name: "Reports" }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator("#adminReportsNote")).toBeHidden();
  });

  test("when the reports cannot be loaded the note says so and Retry fetches them again", async ({ page }) => {
    let calls = 0;
    await openAdmin(page, (route) => { calls += 1; return calls === 1 ? json(route, 500, { error: "boom" }) : json(route, 200, { generatedAt: 1, pins: [PIN], unplaced: 0 }); });
    await page.getByRole("button", { name: "Reports" }).click();
    await expect(page.locator("#adminReportsStatus")).toHaveText("Couldn't load community reports.");
    await page.locator("#adminReportsRetry").click();
    await expect(page.locator("#adminReportsStatus")).toHaveText("1 place with community reports.");
    await expect(page.locator("#adminReportsRetry")).toBeHidden();
  });
});
