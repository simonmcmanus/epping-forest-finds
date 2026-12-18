// @ts-check
// Opening a place from the Nearby list and coming back must not re-create the list's icons: a fresh <img> decodes
// again and flashes blank even when the same picture was already on screen.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

test.describe("Nearby list icons", () => {
  test("the same icons stay in the Nearby list after opening a place and going back", async ({ page }) => {
    await setup(page, "/nearby");
    const rows = page.locator("#inspectorBody .nearest-item");
    await expect(rows.first()).toBeVisible();
    const marked = await page.evaluate(() => {
      const imgs = document.querySelectorAll("#inspectorBody .nearest-list img");
      imgs.forEach((img) => { /** @type {any} */ (img).__seen = true; });
      return imgs.length;
    });
    expect(marked).toBeGreaterThan(0);

    await rows.first().click();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest");
    await page.locator("#inspectorBack").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(rows.first()).toBeVisible();

    const kept = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-list img")]
      .filter((img) => /** @type {any} */ (img).__seen).length);
    expect(kept).toBe(marked);
  });
});
