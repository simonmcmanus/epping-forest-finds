const { test, expect } = require("@playwright/test");
const { skipOnboarding } = require("./helpers");

// Searches (Places page) and Feature use (Overview) in the admin, populated and empty. Mocked at the network edge with a
// fixed clock, so the figures and the screenshots never move. The summaries themselves are unit-tested in tracker.test.js.

test.use({ timezoneId: "UTC", locale: "en-GB" });

const NOW = "2026-10-22T13:00:00Z";
const META = { storeName: "tracking-test", context: "test", windowDays: 30 };
const ev = (type, uid, extra) => ({ type, uid, ts: "2026-10-21T10:00:00Z", ...extra });
const ACTIVITY = {
  locations: [ev("location", "aaaaaaaa-1", { lat: 51.65, lng: 0.04 })],
  clicks: [ev("click", "aaaaaaaa-1", { itemType: "tree", itemId: "12", itemName: "English Oak", targetLat: 51.66, targetLng: 0.05 })],
  navigation: [],
  meta: META,
};
const USAGE = {
  ...ACTIVITY,
  searches: [
    ev("search", "aaaaaaaa-1", { query: "oak", resultCount: 30 }),
    ev("search_pick", "aaaaaaaa-1", { query: "oak", itemType: "tree", itemId: "12" }),
    ev("search", "bbbbbbbb-2", { query: "oak", resultCount: 30 }),
    ev("search", "bbbbbbbb-2", { query: "hollow beech", resultCount: 0 }),
  ],
  tags: [
    ev("tag", "aaaaaaaa-1", { tagNumber: "99999", matched: false }),
    ev("tag", "bbbbbbbb-2", { tagNumber: "99999", matched: false }),
    ev("tag", "aaaaaaaa-1", { tagNumber: "1234", matched: true }),
  ],
  features: [
    ev("feature", "aaaaaaaa-1", { feature: "view", value: "Walks" }),
    ev("feature", "bbbbbbbb-2", { feature: "view", value: "Walks" }),
    ev("feature", "aaaaaaaa-1", { feature: "3d", value: "on" }),
  ],
};
const json = (route, data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

async function open(page, testInfo, hash, tracks) {
  await page.setViewportSize(testInfo.project.name === "mobile" ? { width: 393, height: 2600 } : { width: 1280, height: 1800 });
  await skipOnboarding(page);
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/\/api\/admin\/me/, (r) => json(r, { signedIn: true, name: "Test Admin" }));
  await page.route(/\/api\/admin\/tracks/, (r) => json(r, tracks));
  await page.route(/\/api\/beta\/codes/, (r) => json(r, { codes: [] }));
  await page.goto(`/admin#${hash}`);
}

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test.describe("Admin searches and feature use", () => {
  test("snapshot: admin searches, what was searched and what was not picked", async ({ page }, testInfo) => {
    await open(page, testInfo, "places", USAGE);
    const top = page.locator("#adminPlaces .admin-searches tbody tr");
    await expect(top).toHaveCount(2);
    await expect(top.nth(0)).toHaveText("oak212");
    const missed = page.locator("#adminPlaces .admin-searches-missed tbody tr");
    await expect(missed).toHaveCount(1);
    await expect(missed).toHaveText("hollow beech1None1");
    await expect(page.locator("#adminPlaces .admin-tags-missed tbody tr")).toHaveText(["9999922"]);
    await expect(page.locator("#adminPlaces .admin-tags tbody tr")).toHaveText(["999992No2", "12341Yes1"]);
    await settle(page);
    await expect(page).toHaveScreenshot("admin-searches-populated.png");
  });

  test("snapshot: admin searches, none recorded", async ({ page }, testInfo) => {
    await open(page, testInfo, "places", ACTIVITY);
    await expect(page.locator("#adminPlaces .admin-searches .nav-empty")).toHaveText("No searches recorded in this time frame.");
    await expect(page.locator("#adminPlaces .admin-tags-missed .nav-empty")).toHaveText("No tree tags searched in this time frame.");
    await settle(page);
    await expect(page).toHaveScreenshot("admin-searches-empty.png");
  });

  test("snapshot: admin feature use, features used", async ({ page }, testInfo) => {
    await open(page, testInfo, "overview", USAGE);
    const rows = page.locator("#adminOverview .admin-features tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveText("View openedWalks22");
    await expect(rows.nth(1)).toHaveText("3D mapon11");
    await settle(page);
    await expect(page.locator("#adminOverview .admin-features")).toHaveScreenshot("admin-features-populated.png");
  });

  test("snapshot: admin feature use, none recorded", async ({ page }, testInfo) => {
    await open(page, testInfo, "overview", ACTIVITY);
    await expect(page.locator("#adminOverview .admin-features .nav-empty")).toHaveText("No feature use recorded in this time frame.");
    await settle(page);
    await expect(page.locator("#adminOverview .admin-features")).toHaveScreenshot("admin-features-empty.png");
  });
});
