// @ts-check
// The forest-wide panels (Nearby, Places and Walks) wear the City of London's sign as their title icon,
// not the nearby pin. Town sheets keep their own town sign (spec/spec-icons.md "Town icons").
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");
const { openPlacesList } = require("./helpers");

const TITLE_IMG = "#inspectorTitleEmoji img.title-icon";

test.describe("forest-wide panel title icon", () => {
  for (const [label, path] of [["Nearby", "/nearby"], ["Places", "/places/"], ["Walks", "/walks"]]) {
    test(`the ${label} panel shows the Epping Forest sign as its title icon`, async ({ page }) => {
      await setup(page, path);
      const img = page.locator(TITLE_IMG).first();
      await expect(img).toBeVisible();
      await expect(img).toHaveAttribute("src", /epping-forest-sign\.png/);
      await expect.poll(() => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).naturalWidth)).toBeGreaterThan(0);
    });

    test(`the ${label} panel's Epping Forest sign is the 84px header sign size`, async ({ page }) => {
      await setup(page, path);
      // /places/ arrives folded, with the sign at its small size.
      if (path === "/places/") await openPlacesList(page);
      const img = page.locator("#inspectorTitleEmoji img.title-sign").first();
      await expect(img).toBeVisible();
      await expect.poll(async () => Math.round((await img.boundingBox())?.width || 0)).toBe(84);
      expect(Math.round((await img.boundingBox())?.height || 0)).toBe(84);
    });
  }
});
