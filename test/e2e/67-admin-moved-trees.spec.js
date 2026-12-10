const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Admin map "Trees in the wrong place" layer: the register spot and where people say the tree really is, joined by a line.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const EMPTY = { type: "FeatureCollection", features: [] };
const json = (route, status, data) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const TRACKS = { locations: [], clicks: [], meta: { storeName: "tracking-test", context: "test", windowDays: 30 } };
const T = Date.parse("2026-10-22T12:00:00Z");
const NEAR = { target: "tree:101", tag: "A101", tlat: 51.66, tlon: 0.04, lat: 51.6615, lon: 0.0425, n: 3, mv: 1, t: T, d: 211 };
const FAR = { target: "tree:202", tag: "B202", tlat: 51.64, tlon: -0.02, lat: 51.645, lon: -0.03, n: 2, mv: 0, t: T - 86400000 * 5, d: 705 };
const MOVED = [NEAR, FAR];
const answer = (moved) => (route) => json(route, 200, { generatedAt: 1, pins: [], unplaced: 0, truncated: 0, moved });

async function openAdmin(page, onReports, { viewport = { width: 1280, height: 800 } } = {}) {
  await skipOnboarding(page);
  await page.setViewportSize(viewport);
  await page.route(/\/data\/(epping-forest-land|epping-buffer-land|local-environment|local-roads|local-paths)\.geojson/, (route) => json(route, 200, EMPTY));
  await page.route(/\/api\/admin\/me/, (route) => json(route, 200, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (route) => json(route, 200, TRACKS));
  await page.route(/\/api\/admin\/reports/, onReports);
  await page.goto("/admin#tracks");
  await expect(page.locator("#adminApp")).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// Page coordinates of a lat/lon on the admin canvas, with the layout and viewport as they are right now.
const pointAt = (page, lat, lon) => page.evaluate(([la, lo]) => {
  const canvas = document.getElementById("adminCanvas");
  const { width, height } = canvasCssSize(canvas);
  const p = latLngToCanvas(la, lo, width, height);
  const r = canvas.getBoundingClientRect();
  return { x: r.left + p.x, y: r.top + p.y, inside: p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height };
}, [lat, lon]);
const midOf = async (page, row) => {
  const a = await pointAt(page, row.tlat, row.tlon);
  const b = await pointAt(page, row.lat, row.lon);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
const toggle = (page) => page.getByRole("button", { name: "Trees in the wrong place" });

test.describe("Admin trees in the wrong place", () => {
  test("is off until switched on, then a tap on a tree's line opens its details, Escape closes them and switching off hides it", async ({ page }) => {
    const calls = [];
    await openAdmin(page, (route) => { calls.push(route.request().headers()["x-requested-with"]); return answer(MOVED)(route); });
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    expect(calls).toHaveLength(0);
    await expect(page.locator(".admin-legend-moved").first()).toBeHidden();

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#adminMovedNote")).toHaveText("2 trees reported in the wrong place.");
    expect(calls).toEqual(["admin"]);
    await expect(page.locator(".admin-legend-moved")).toHaveText([/register spot/i, /confirmed/i, /not confirmed/i]);

    const mid = await midOf(page, NEAR);
    await page.mouse.click(mid.x, mid.y);
    const sheet = page.locator("#adminMovedDetails");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Tree in the wrong place: A101" })).toBeVisible();
    await expect(sheet).toContainText("51.66000, 0.04000");
    await expect(sheet).toContainText("51.66150, 0.04250");
    await expect(sheet).toContainText("211 m");
    await expect(sheet.locator(".admin-click-meta-row", { hasText: "People who reported it moved" })).toContainText("3");
    await expect(sheet.locator(".admin-click-meta-row", { hasText: "Confirmed at the reported spot" })).toContainText("1");
    await expect(sheet).toContainText("22/10/2026");
    await expect(sheet.getByRole("link", { name: "Open the register spot in Maps" })).toHaveAttribute("href", "https://maps.google.com/?q=51.660000,0.040000");
    await expect(sheet.getByRole("link", { name: "Open the reported spot in Maps" })).toHaveAttribute("href", "https://maps.google.com/?q=51.661500,0.042500");
    await expect(sheet.getByRole("link", { name: "View this tree on the public map" })).toHaveAttribute("href", "/nearby#tree=r101");
    await expect(page.locator("#adminMovedDetailsClose")).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page.locator("#adminCanvas")).toBeFocused();

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await page.mouse.click(mid.x, mid.y);
    await expect(sheet).toBeHidden();
  });

  test("the list names the count, orders by distance then by last reported, and opens the same details; closing returns focus to the row", async ({ page }) => {
    await openAdmin(page, answer(MOVED));
    await toggle(page).click();
    await expect(page.locator("#adminMovedListSummary")).toHaveText("Moved trees list (2)");
    await page.click("#adminMovedListSummary");
    const table = page.getByRole("table", { name: "Trees reported in the wrong place" });
    await expect(table.getByRole("columnheader")).toHaveText(["Tree", "Distance", "People", "Confirmed", "Last reported"]);
    await expect(table.getByRole("rowheader")).toHaveText(["B202", "A101"]); // furthest first
    await expect(table.getByRole("row", { name: /B202/ })).toContainText("705 m");

    await page.getByRole("button", { name: "Sorted by distance, furthest first" }).click();
    await expect(table.getByRole("rowheader")).toHaveText(["A101", "B202"]); // newest first
    await expect(page.getByRole("button", { name: "Sorted by last reported, newest first" })).toBeVisible();

    await table.getByRole("button", { name: "B202" }).click();
    await expect(page.locator("#adminMovedDetails")).toContainText("Tree in the wrong place: B202");
    await expect(page.locator("#adminMovedDetails")).toContainText("not yet confirmed");
    await page.keyboard.press("Escape");
    await expect(page.locator("#adminMovedDetails")).toBeHidden();
    await expect(table.getByRole("button", { name: "B202" })).toBeFocused();
  });

  test("Show all on the map brings every register spot and reported spot into view", async ({ page }) => {
    await openAdmin(page, answer(MOVED));
    await toggle(page).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Show all on the map" }).click();
    await expect(page.locator("#adminMovedNotice")).toHaveText("Showing all 2 trees on the map.");
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const [lat, lon] of [[NEAR.tlat, NEAR.tlon], [NEAR.lat, NEAR.lon], [FAR.tlat, FAR.tlon], [FAR.lat, FAR.lon]]) {
      expect((await pointAt(page, lat, lon)).inside).toBe(true);
    }
  });

  test("a tree tapped again after its details are closed opens them again, and never alongside a place report sheet", async ({ page }) => {
    await openAdmin(page, answer(MOVED));
    await toggle(page).click();
    await expect(page.locator("#adminMovedNote")).toHaveText("2 trees reported in the wrong place.");
    const mid = await midOf(page, FAR);
    await page.mouse.click(mid.x, mid.y);
    await expect(page.locator("#adminMovedDetails")).toContainText("B202");
    await page.getByRole("button", { name: /Close moved tree details/ }).click();
    await expect(page.locator("#adminMovedDetails")).toBeHidden();
    await page.mouse.click(mid.x, mid.y);
    await expect(page.locator("#adminMovedDetails")).toBeVisible();
    await expect(page.locator("#adminReportDetails")).toBeHidden();
  });

  test("with nothing reported it says so", async ({ page }) => {
    await openAdmin(page, answer([]));
    await toggle(page).click();
    await expect(page.locator("#adminMovedNote")).toHaveText("No trees reported in the wrong place yet.");
    await expect(page.locator("#adminMovedListBox")).toBeHidden();
    await expect(page.getByRole("button", { name: "Show all on the map" })).toBeHidden();
  });

  test("a failed load says so in words, never the raw answer, and Retry loads the trees", async ({ page }) => {
    let fail = true;
    await openAdmin(page, (route) => (fail ? route.fulfill({ status: 500, contentType: "text/plain", body: "<html>upstream-detail</html>" }) : answer(MOVED)(route)));
    await toggle(page).click();
    await expect(page.locator("#adminMovedNote")).toHaveText("Couldn't load the trees reported in the wrong place.");
    await expect(page.locator("body")).not.toContainText("upstream-detail");
    fail = false;
    await page.click("#adminMovedRetry");
    await expect(page.locator("#adminMovedNote")).toHaveText("2 trees reported in the wrong place.");
    await expect(page.locator("#adminMovedRetry")).toBeHidden();
  });

  test("while loading it says so, and switching off ignores the late answer", async ({ page }) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    await openAdmin(page, async (route) => { await gate; await answer(MOVED)(route); });
    await toggle(page).click();
    await expect(page.locator("#adminMovedNote")).toHaveText("Loading trees reported in the wrong place…");
    await toggle(page).click();
    release();
    await expect(page.locator("#adminMovedNote")).toHaveText("");
    await expect(page.locator("#adminMovedListBox")).toBeHidden();
  });

  test("on a phone, opening a tree from the list folds the list, and the sheet closes with focus back on the list summary", async ({ page }) => {
    await openAdmin(page, answer(MOVED), { viewport: { width: 390, height: 844 } });
    await toggle(page).click();
    await page.click("#adminMovedListSummary");
    await page.getByRole("button", { name: "A101" }).click();
    await expect(page.locator("#adminMovedDetails")).toBeVisible();
    await expect(page.locator("#adminMovedListBox")).not.toHaveAttribute("open", "");
    await page.keyboard.press("Escape");
    await expect(page.locator("#adminMovedListSummary")).toBeFocused();
  });

  test("on a phone both layer toggles, Retry, Show all and the list controls are at least 44px to tap, with the layer on", async ({ page }) => {
    await openAdmin(page, answer(MOVED), { viewport: { width: 390, height: 844 } });
    await toggle(page).click();
    await page.getByRole("button", { name: "Place reports" }).click();
    await expect(page.locator("#adminMovedNote")).toHaveText("2 trees reported in the wrong place.");
    await page.click("#adminMovedListSummary");
    const small = await page.evaluate(() => [...document.querySelectorAll(".admin-map-control, #adminMovedFit, #adminMovedOrder, #adminMovedListSummary, #adminMovedList button")]
      .map((el) => ({ id: el.id || el.textContent.trim(), r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.height < 43.95 || r.width < 43.95))
      .map(({ id, r }) => `${id} ${Math.round(r.width)}x${Math.round(r.height)}`));
    expect(small).toEqual([]);
  });
});
