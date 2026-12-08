// @ts-check
const { test, expect } = require("@playwright/test");
const { mockCowApi } = require("./helpers");

// The first-run consent card is the first thing a phone user taps, so its actions must meet the
// 44px touch-target minimum and the card must still fit on the smallest supported phones.
test.use({ storageState: { cookies: [], origins: [] } });

for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }]) {
  test(`first-run consent buttons are at least 44px tall and fit on a ${viewport.width}x${viewport.height} phone`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.removeItem("ff-cookie-consent");
      localStorage.removeItem("ff-track-v1");
      const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
      if (originalQuery) {
        navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
          ? Promise.resolve({ state: "prompt", onchange: null })
          : originalQuery(descriptor);
      }
    });
    await page.goto("/nearby");
    const card = page.locator("#consentBanner");
    await expect(card).toBeVisible();

    const buttons = card.locator(".consent-banner-actions .button:visible");
    expect(await buttons.count()).toBeGreaterThan(0);
    const heights = await buttons.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    console.log(`consent button heights at ${viewport.width}x${viewport.height}:`, heights);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);

    // Fit (vertical): raising the buttons must not clip the card's content or push them off screen.
    // Horizontal overflow of the long accept label at 320px is separate, pre-existing, and not asserted here.
    const fit = await card.evaluate((el, vp) => ({
      clipped: el.scrollHeight > el.clientHeight + 1,
      buttonsInside: [...el.querySelectorAll(".consent-banner-actions .button")]
        .filter((b) => b.getClientRects().length)
        .every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= vp.height; }),
    }), viewport);
    expect(fit.clipped).toBe(false);
    expect(fit.buttonsInside).toBe(true);
  });
}
