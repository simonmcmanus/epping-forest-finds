/**
 * When the Nearby list has no match inside the walking radius but the chosen type has matches outside it, the list
 * says so, counts the ones just outside it, and offers a button that widens the radius to bring those in
 * (spec/spec-data-rendering.md, "Nearby list: outside your search area").
 */
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

const STATE = "#inspectorBody .nearby-outside-area";

// A one-minute ring around High Beach holds no pub, but pubs sit a few minutes away.
async function pubsOutsideTheRing(page) {
  await page.evaluate(() => {
    setOverviewFilters(["pubs"]);
    applyWalkingRadiusChange(1);
  });
  await waitForUiToSettle(page);
}

// The only cow is about 11 km north of the reader, well past the hour's walk the radius stops at.
async function cowsPastTheWidestRadius(page) {
  await page.evaluate(() => {
    const { latitude, longitude } = state.userLocation;
    state.cows = [{ ...state.cows[0], latitude: latitude + 0.1, longitude, point: projectLonLat(longitude, latitude + 0.1) }];
    setOverviewFilters(["cows"]);
    applyWalkingRadiusChange(10);
  });
  await waitForUiToSettle(page);
}

test.describe("Nearby: outside your search area", () => {
  test.beforeEach(async ({ page }) => { await setup(page); });

  test("counts the matches just outside the search area, and the button brings in that many", async ({ page }) => {
    await pubsOutsideTheRing(page);
    const block = page.locator(STATE);
    await expect(block).toBeVisible();
    await expect(block).toContainText(/^No pubs and bars found nearby\./);
    const text = await block.locator("p").innerText();
    const [, count] = /(\d+) (?:pub or bar is|pubs and bars are) just outside your search area\.$/.exec(text) || [];
    expect(Number(count), text).toBeGreaterThan(0);
    const button = block.getByRole("button", { name: /^Search \d+ min$/ });
    await expect(button).toBeVisible();
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await button.click();
    await waitForUiToSettle(page);
    await expect(page.locator(STATE)).toHaveCount(0);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBeGreaterThan(1);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(0);
    // The heading counts what the wider radius holds: the number the sentence promised.
    await expect(page.locator("#inspectorType")).toContainText(new RegExp(`^${count} Pubs and bars around`));
  });

  test("matches past the widest walking radius give their distance, with no Search button that would find nothing", async ({ page }) => {
    await cowsPastTheWidestRadius(page);
    const block = page.locator(STATE);
    await expect(block).toHaveText(/^No cows found nearby\. The closest is 11(\.\d)?\s?km away, outside your search area\.$/i);
    await expect(block.getByRole("button")).toHaveCount(0);
  });

  test("a list with matches inside the radius shows no outside-your-search-area state", async ({ page }) => {
    await page.evaluate(() => { setOverviewFilters(["pubs"]); applyWalkingRadiusChange(30); });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator(STATE)).toHaveCount(0);
  });

  test("snapshot: nearby list with matches only outside the search area", async ({ page }) => {
    await pubsOutsideTheRing(page);
    await expect(page.locator(STATE)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-outside-search-area.png");
  });

  test("snapshot: nearby list with matches only past the widest walking radius", async ({ page }) => {
    await cowsPastTheWidestRadius(page);
    await expect(page.locator(STATE)).toContainText("The closest is");
    await expect(page.locator(STATE).getByRole("button")).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-past-widest-radius.png");
  });
});
