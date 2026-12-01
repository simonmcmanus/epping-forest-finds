// @ts-check
// BDD: a searcher who cannot find what they want can say it is missing, from the Search screen itself.
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const HERE = { latitude: 51.66512345678, longitude: 0.04512345678, accuracy: 10 };
const QUERY = "oak cafe zzqx";
const toggle = (page) => page.locator("#mapSearchResults").getByRole("button", { name: "Something missing from here?" });

async function captureReports(page) {
  /** @type {any[]} */
  const sent = [];
  await page.route("**/.netlify/functions/report-missing-data", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  return sent;
}

async function searchForNothing(page) {
  await setup(page, "/nearby/search");
  await page.fill("#mapSearchInput", QUERY);
  await expect(page.locator("#mapSearchResults")).toContainText("Nothing on the map matches");
  await expect(toggle(page)).toBeVisible();
}

const pickPlace = (page) => page.getByRole("radio", { name: "Place" }).check();
const send = (page) => page.getByRole("button", { name: "Send report" }).click();
const panelStatus = (page) => page.locator(".nearby-missing .report-status");

test.describe("Search: something missing from here, without a location", () => {
  test("a searcher reports a missing place with no location permission", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await expect(page.getByRole("dialog", { name: "Report missing" })).toBeVisible();
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveValue(QUERY);
    await pickPlace(page);
    await expect(page.locator(".nearby-missing-location")).toContainText("You don't need to be there");
    await send(page);
    await expect(panelStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].reportType).toBe("missing-from-nearby");
    expect(sent[0].location).toBeUndefined();
    expect(sent[0].locationContext).toEqual({ type: "search", name: QUERY });
    expect(sent[0].details).toContain(`searched for “${QUERY}”`);
  });

  test("a Tree report from Search still refuses without a location", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await expect(page.getByRole("radio", { name: "Tree" })).toBeChecked();
    await page.getByLabel("Tag number").fill("11383");
    await send(page);
    await expect(panelStatus(page)).toContainText(/accurate location/i);
    await page.waitForTimeout(300);
    expect(sent).toHaveLength(0);
  });

  test("Close returns focus to the Search control, and typing meanwhile keeps the pre-filled text", async ({ page }) => {
    await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveValue(QUERY);
    await page.evaluate(() => {
      state.searchQuery = "something else entirely";
      renderSearchResults();
    });
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveValue(QUERY);
    await page.getByRole("dialog", { name: "Report missing" }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });
});

test.describe("Search: something missing from here, with a location", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("the location is attached when there is a good fix", async ({ page }) => {
    const sent = await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await pickPlace(page);
    await expect(page.locator(".nearby-missing-location")).toContainText(/include your current location, accurate to about 10 m/);
    await send(page);
    await expect(panelStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].location.latitude).toBeCloseTo(51.665123, 5);
    expect(sent[0].location.longitude).toBeCloseTo(0.045123, 5);
    expect(sent[0].locationContext.type).toBe("search");
  });
});

// Baselines are written by CI, never by hand. The report endpoint is mocked and the fix is fixed.
const NOW = new Date("2026-06-13T11:00:00Z");
async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Search missing snapshots", () => {
  test("snapshot: search no results, something missing", async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await captureReports(page);
    await searchForNothing(page);
    await page.locator("#mapSearchInput").blur();
    await settle(page);
    await expect(page).toHaveScreenshot("search-no-results-missing.png", { fullPage: false });
  });

  test("snapshot: search missing form, no location", async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await captureReports(page);
    await searchForNothing(page);
    await toggle(page).click();
    await pickPlace(page);
    await expect(page.locator(".nearby-missing-location")).toContainText("You don't need to be there");
    await settle(page);
    await expect(page).toHaveScreenshot("search-missing-form-no-location.png", { fullPage: false });
  });
});
