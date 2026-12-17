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

    test(`the ${label} panel's board keeps the posted sign's top inset and the subtitle ends at the board's foot`, async ({ page }) => {
      await setup(page, path);
      const img = page.locator("#inspectorTitleEmoji img.title-board").first();
      await expect(img).toBeVisible();
      await expect.poll(() => img.evaluate((el) => /** @type {HTMLImageElement} */ (el).naturalWidth)).toBeGreaterThan(0);
      const m = await img.evaluate((el) => {
        const i = /** @type {HTMLImageElement} */ (el);
        // Where the artwork really sits in the file: the bounding box of its visible pixels.
        const c = document.createElement("canvas");
        c.width = i.naturalWidth; c.height = i.naturalHeight;
        const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
        ctx.drawImage(i, 0, 0);
        const px = ctx.getImageData(0, 0, c.width, c.height).data;
        let top = c.height, bottom = 0;
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (px[(y * c.width + x) * 4 + 3] > 20) { top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
        const head = /** @type {Element} */ (i.closest(".inspector-title-section")).getBoundingClientRect();
        const b = i.getBoundingClientRect();
        const type = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) #inspectorType");
        const sub = type && type.getClientRects().length ? type.getBoundingClientRect() : null;
        const k = b.height / c.height;
        return { artTop: b.top + top * k - head.top, artBottom: b.top + bottom * k - head.top, subBottom: sub ? sub.bottom - head.top : null };
      });
      // The posted sign's artwork began 8px (header padding) + 20/256 of 84px = 14.6px below the header's top.
      expect(Math.abs(m.artTop - 14.6), "the board's artwork starts where the posted sign's did").toBeLessThanOrEqual(1);
      if (m.subBottom != null) expect(Math.abs(m.subBottom - m.artBottom), "the subtitle's bottom meets the board's bottom").toBeLessThanOrEqual(1);
    });
  }
});
