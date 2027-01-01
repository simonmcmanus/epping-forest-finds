/**
 * Walks do not wait on location: the Walks list shows with location unset or declined, no system prompt is raised by
 * opening it, and Back from a walk lands on the Walks list (never "No nearby places found").
 * spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

// A profile that has answered nothing about location, whose geolocation requests are counted and then refused.
async function stubDeclinedLocation(page) {
  await page.addInitScript(() => {
    window.__forestFindsGeolocationStubbed = true;
    window.__locationRequests = 0;
    navigator.geolocation.getCurrentPosition = (success, error) => {
      window.__locationRequests += 1;
      setTimeout(() => error({ code: 1, PERMISSION_DENIED: 1, message: "User denied Geolocation" }), 0);
    };
    navigator.geolocation.watchPosition = (success, error) => {
      window.__locationRequests += 1;
      setTimeout(() => error && error({ code: 1, PERMISSION_DENIED: 1, message: "User denied Geolocation" }), 0);
      return 1;
    };
    navigator.geolocation.clearWatch = () => {};
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state: "prompt" }) : query(d));
  });
}

async function open(page, urlPath) {
  page.on("pageerror", (e) => console.log("ERR:", e.message));
  await skipOnboarding(page);
  await stubDeclinedLocation(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
}

const walkCards = (page) => page.locator("#inspectorBody .walk-card");

test.describe("walks without a location", () => {
  test("the Walks page lists walks with location declined, and opening it raises no location request", async ({ page }) => {
    await open(page, "/walks");
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
    expect(await page.evaluate(() => window.__locationRequests)).toBe(0);
  });

  test("opening Walks from Nearby lists the walks at once with location declined", async ({ page }) => {
    await open(page, "/nearby");
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
  });

  test("Back from a walk opened on the Walks page returns to the Walks list", async ({ page }) => {
    await open(page, "/walks");
    await walkCards(page).first().click();
    await expect(page).toHaveURL(/\/walks\/[^/]+/);
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
  });

  test("Back from a walk reached by a direct link lands on the Walks list", async ({ page }) => {
    await open(page, "/walks/golden-hill-trail");
    await page.locator("#inspectorBack").click();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
  });
});

test.describe("Back from a walk", () => {
  test("opened from Explore via Nearby, Back returns to the Walks list", async ({ page }) => {
    await open(page, "/nearby");
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
    await expect(walkCards(page).first()).toBeVisible();
    await walkCards(page).first().click();
    await expect(page).toHaveURL(/\/walks\/[^/]+/);
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
  });

  test("a render of Nearby while the walks file is still arriving does not replace the walk's address, so Back lands on the Walks list", async ({ page }) => {
    await skipOnboarding(page);
    await stubDeclinedLocation(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walks*.json", async (route) => { await held; await route.continue(); });
    await page.goto("/walks/golden-hill-trail");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    // The cow refresh, a location answer or a radius change redraws Nearby while the walk is on its way.
    await page.evaluate(() => selectOverview());
    expect(new URL(page.url()).pathname).toBe("/walks/golden-hill-trail");
    release();
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorTitle")).toContainText("Golden Hill Trail");
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(walkCards(page).first()).toBeVisible();
    await expect(page.getByText("No nearby places found.")).toHaveCount(0);
  });
});
