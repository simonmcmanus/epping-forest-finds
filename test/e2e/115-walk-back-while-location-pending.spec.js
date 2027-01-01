/**
 * Going Back to Walks while the phone is still working out where it is lists the walks at once: the list never waits on the
 * location lookup, and "No nearby" is never shown while it is pending. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

// A phone whose permission is granted but whose position never arrives (a slow GPS fix): neither callback is ever called.
async function stubPendingLocation(page) {
  await page.addInitScript(() => {
    window.__forestFindsGeolocationStubbed = true;
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
    navigator.geolocation.clearWatch = () => {};
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => (d && d.name === "geolocation" ? Promise.resolve({ state: "granted", addEventListener() {}, removeEventListener() {} }) : query(d));
    localStorage.setItem("ff-location-v1", "granted");
  });
}

const STARTS = {
  "the Walks page": async (page) => { await gotoAndWaitForMap(page, "/walks"); },
  "Explore from Nearby, then Walks": async (page) => {
    await gotoAndWaitForMap(page, "/nearby");
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
  },
  "a walk's own link": async (page) => { await gotoAndWaitForMap(page, "/walks/save-the-forest"); },
};

for (const [start, openStart] of Object.entries(STARTS)) for (const how of ["the Walks pill", "the browser Back button", "the header arrow"]) {
  // A walk opened from its own link has no earlier page of the app: the browser Back button would leave the app.
  if (start === "a walk's own link" && how === "the browser Back button") continue;
  test(`from ${start}, Back from a walk with ${how} shows the walks while location is still pending`, async ({ page }) => {
    await skipOnboarding(page);
    await stubPendingLocation(page);
    await mockCowApi(page);
    await openStart(page);
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    if (start !== "a walk's own link") await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__emptySeen = false;
      const check = () => { if (/No nearby/.test(document.body.innerText)) window.__emptySeen = true; };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    if (how === "the browser Back button") await page.goBack();
    else if (how === "the Walks pill") await page.locator(".panel-header .town-crumb-link").first().click();
    else await page.locator("#inspectorBack").click();
    await expect(page.locator(".walk-card").first()).toBeVisible({ timeout: 1500 });
    expect(await page.evaluate(() => window.__emptySeen), "no empty state flashed").toBe(false);
    await expect(page.getByText(/No nearby/)).toHaveCount(0);
  });
}
