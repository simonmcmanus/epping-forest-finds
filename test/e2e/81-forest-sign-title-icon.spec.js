// @ts-check
// The forest-wide panels (Nearby, Places and Walks) wear the City of London's sign as their title icon,
// not the nearby pin. Town sheets keep their own town sign (spec/spec-icons.md "Town icons").
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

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
  }
});
