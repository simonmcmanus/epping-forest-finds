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
      await expect(img).toHaveAttribute("src", /epping-forest-sign-no-post\.png/);
      await expect.poll(() => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).naturalWidth)).toBeGreaterThan(0);
    });

    test(`the ${label} panel's Epping Forest board is drawn at the old sign's board scale and is not stretched`, async ({ page }) => {
      await setup(page, path);
      const img = page.locator("#inspectorTitleEmoji img.title-board").first();
      await expect(img).toBeVisible();
      await expect.poll(() => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).naturalWidth)).toBeGreaterThan(0);
      const m = await img.evaluate((el) => {
        const i = /** @type {HTMLImageElement} */ (el);
        const b = i.getBoundingClientRect();
        return { w: b.width, h: b.height, nw: i.naturalWidth, nh: i.naturalHeight, fit: getComputedStyle(i).objectFit };
      });
      // 75px wide at the 84px header size: the board's artwork (154 of 256px) is 45px, as it was on the posted sign.
      expect(Math.round(m.w), "the image is drawn at the old board's scale, not enlarged to the 84px box").toBe(75);
      expect(Math.abs(m.w / m.h - m.nw / m.nh), "the rendered aspect ratio matches the file's").toBeLessThan(0.01);
      expect(m.fit).toBe("contain");
    });
  }
});
