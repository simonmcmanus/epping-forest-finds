// @ts-check
// The slide-out ghost of the previous screen must not restyle the incoming screen's header: the
// header rules for a place or find detail apply only to the screen that holds that detail.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

// Motion stays on: the ghost only exists when the panel slides.
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

test("the incoming Nearby header keeps its own spacing on the first frame of the slide from a place", async ({ page }) => {
  await setup(page, "/nearby");
  const items = page.locator("#inspectorBody .nearest-item");
  await expect(items.first()).toBeVisible();
  const header = ".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section";
  const padTop = () => page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).paddingTop, header);
  const nearbyPad = await padTop();

  await items.first().click();
  await expect(page.locator("#inspectorBody .place-detail, #inspectorBody .tree-detail").first()).toBeVisible();
  await waitForUiToSettle(page);
  await page.evaluate((sel) => {
    window.__firstFramePad = null;
    new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => {
        if (n instanceof HTMLElement && n.classList.contains("inspector-screen-ghost") && window.__firstFramePad === null) {
          window.__firstFramePad = getComputedStyle(document.querySelector(sel)).paddingTop;
        }
      });
    }).observe(document.querySelector(".inspector-scroll"), { childList: true });
  }, header);

  await page.locator("#nearbyToggle").click();
  await expect(items.first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__firstFramePad)).not.toBeNull();
  expect(await page.evaluate(() => window.__firstFramePad)).toBe(nearbyPad);
});
