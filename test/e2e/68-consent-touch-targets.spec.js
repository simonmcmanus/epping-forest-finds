// @ts-check
const { test, expect } = require("@playwright/test");
const { mockCowApi, denyGeolocationUnlessGranted } = require("./helpers");

// The first-run consent card is the first thing a phone user taps, so every action on it must meet
// the 44px touch-target minimum and the card must still fit on the smallest supported phones.
test.use({ storageState: { cookies: [], origins: [] } });

// Which questions are already answered decides which card stage the user sees.
async function openConsentCard(page, { locationAllowed = false, analyticsAnswered = false } = {}) {
  await page.addInitScript(({ locationAllowed, analyticsAnswered }) => {
    localStorage.removeItem("ff-cookie-consent");
    localStorage.removeItem("ff-track-v1");
    if (analyticsAnswered) localStorage.setItem("ff-track-v1", "0");
    const originalQuery = navigator.permissions?.query?.bind(navigator.permissions);
    if (originalQuery) {
      navigator.permissions.query = (descriptor) => descriptor && descriptor.name === "geolocation"
        ? Promise.resolve({ state: locationAllowed ? "granted" : "prompt", onchange: null })
        : originalQuery(descriptor);
    }
  }, { locationAllowed, analyticsAnswered });
  await mockCowApi(page);
  await denyGeolocationUnlessGranted(page);
  await page.goto("/nearby");
  await expect(page.locator("#consentBanner")).toBeVisible();
  // The layout viewport really is the narrow phone width, so the measurements below are the real ones.
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()?.width);
}

// The close control bounces in; measure once the entrance animation has finished.
async function settleAnimations(page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
}

// Every visible control in the card's action area, plus the decline/close control (which the map-setup
// layout moves out of the action area), measured as rendered.
async function measureControls(page) {
  await settleAnimations(page);
  return page.locator("#consentBanner").evaluate((card) => {
    const set = new Set([...card.querySelectorAll(".consent-banner-actions button"), card.querySelector("#consentBannerDecline")]);
    return [...set].filter((el) => el && el.getClientRects().length).map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.id, text: (el.textContent || "").trim(), width: r.width, height: r.height, left: r.left, right: r.right };
    });
  });
}

for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }]) {
  const label = `${viewport.width}x${viewport.height}`;

  test.describe(`${label} phone`, () => {
  // A viewport option (not page.setViewportSize) so the mobile layout viewport really is this narrow.
  test.use({ viewport });

  async function expectTargets(page, name) {
    const controls = await measureControls(page);
    console.log(`consent controls (${name}) at ${label}:`, JSON.stringify(controls));
    expect(controls.length).toBeGreaterThan(0);
    for (const c of controls) {
      expect(c.height, `${c.id} "${c.text}" height`).toBeGreaterThanOrEqual(44);
      if (c.id === "consentBannerDecline") expect(c.width, `${c.id} "${c.text}" width`).toBeGreaterThanOrEqual(44);
    }
    return controls;
  }

  test(`first-run consent buttons are at least 44px and fit on a ${label} phone`, async ({ page }) => {
    await openConsentCard(page);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Allow location & cookies");
    await expectTargets(page, "combined");

    // Fit (vertical): raising the buttons must not clip the card's content or push them off screen.
    // Horizontal fit is asserted in the "runs past the right edge" test.
    const fit = await card.evaluate((el, vp) => ({
      clipped: el.scrollHeight > el.clientHeight + 1,
      buttonsInside: [...el.querySelectorAll(".consent-banner-actions button")]
        .filter((b) => b.getClientRects().length)
        .every((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= vp.height; }),
    }), viewport);
    expect(fit.clipped).toBe(false);
    expect(fit.buttonsInside).toBe(true);
  });

  test(`nothing on the first-run consent card runs past the right edge of a ${label} phone`, async ({ page }) => {
    await openConsentCard(page);
    const vw = page.viewportSize().width;
    const within = async (name, { cardFitsContent = true } = {}) => {
      const controls = await measureControls(page);
      expect(controls.length).toBeGreaterThan(0);
      for (const c of controls) {
        expect(c.left, `${name}: ${c.id} "${c.text}" left edge`).toBeGreaterThanOrEqual(0);
        expect(c.right, `${name}: ${c.id} "${c.text}" right edge`).toBeLessThanOrEqual(vw);
        expect(c.height, `${name}: ${c.id} "${c.text}" height`).toBeGreaterThanOrEqual(44);
      }
      const card = await page.locator("#consentBanner").evaluate((el) => ({ right: el.getBoundingClientRect().right, overflow: el.scrollWidth > el.clientWidth + 1 }));
      expect(card.right, `${name}: card right edge`).toBeLessThanOrEqual(vw);
      // The map-setup "×" deliberately overhangs the card's padding by a few px (bigger hit area).
      if (cardFitsContent) expect(card.overflow, `${name}: card content wider than the card`).toBe(false);
    };
    await within("combined");
    await page.locator("#consentBannerAccept").click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Choose what you see");
    await within("map-setup", { cardFitsContent: false });
  });

  test(`location-only consent card actions are at least 44px on a ${label} phone`, async ({ page }) => {
    await openConsentCard(page, { analyticsAnswered: true });
    await expect(page.locator("#consentBannerTitle")).toHaveText("See what's near you");
    const controls = await expectTargets(page, "location");
    expect(controls.map((c) => c.id)).toEqual(expect.arrayContaining(["consentBannerAccept", "consentBannerDecline"]));
  });

  test(`analytics-only consent card actions are at least 44px on a ${label} phone`, async ({ page }) => {
    await openConsentCard(page, { locationAllowed: true });
    await expect(page.locator("#consentBannerTitle")).toHaveText("Help improve the map?");
    await expectTargets(page, "analytics");
  });

  test(`map-setup close control is a 44px target on a ${label} phone`, async ({ page }) => {
    await openConsentCard(page);
    await page.locator("#consentBannerAccept").click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Choose what you see");
    const close = page.getByRole("button", { name: "Dismiss map setup hint" });
    await expect(close).toBeVisible();
    await expect(close).toHaveText("×");
    // The glyph keeps its place in the top-right corner of the card.
    await settleAnimations(page);
    const glyph = await page.locator("#consentBanner").evaluate((card) => {
      const b = card.querySelector("#consentBannerDecline");
      const range = document.createRange();
      range.selectNodeContents(b);
      const g = range.getBoundingClientRect(), c = card.getBoundingClientRect();
      return { top: g.top - c.top, right: c.right - g.right, width: g.width };
    });
    console.log(`map-setup glyph offsets at ${label}:`, JSON.stringify(glyph));
    // Same place as before the hit area grew (glyph 7px from the card top, 10px from its right edge).
    expect(Math.abs(glyph.top - 7)).toBeLessThanOrEqual(1);
    expect(Math.abs(glyph.right - 10)).toBeLessThanOrEqual(1);
    const controls = await expectTargets(page, "map-setup");
    expect(controls.find((c) => c.id === "consentBannerDecline")).toBeTruthy();
  });
  });
}

// On a short screen (a phone on its side, or a small window with the keyboard up) the cards must stay
// inside it and scroll within themselves, so the buttons and the close control remain reachable.
for (const viewport of [{ width: 568, height: 320 }, { width: 320, height: 240 }]) {
  const label = `${viewport.width}x${viewport.height}`;

  test.describe(`${label} short screen`, () => {
    test.use({ viewport });

    // The card never taller than the screen, and a control scrolled into view lies inside both.
    async function expectReachable(page, selectors) {
      const heights = await page.locator("#consentBanner").evaluate((el) => ({ card: el.getBoundingClientRect().height, screen: window.innerHeight }));
      expect(heights.card).toBeLessThanOrEqual(heights.screen);
      for (const selector of selectors) {
        const control = page.locator(selector);
        await control.scrollIntoViewIfNeeded();
        const inside = await control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const card = document.getElementById("consentBanner").getBoundingClientRect();
          return r.top >= card.top - 1 && r.bottom <= card.bottom + 1 && r.top >= 0 && r.bottom <= window.innerHeight;
        });
        expect(inside, `${selector} reachable inside the card on screen`).toBe(true);
        expect((await control.boundingBox()).height, selector).toBeGreaterThanOrEqual(44);
      }
    }

    test(`the map-setup hint card fits a ${label} screen and its close control and card stay reachable`, async ({ page }) => {
      await openConsentCard(page);
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Choose what you see");
      await settleAnimations(page);
      await expectReachable(page, ["#consentBannerDecline"]);
    });

    test(`the first-run consent card fits a ${label} screen and its buttons stay reachable`, async ({ page }) => {
      await openConsentCard(page);
      await expectReachable(page, ["#consentBannerDecline", "#consentBannerAccept"]);
    });
  });
}

// Large text on a small phone (the first two have text at 300%): the card still fits and scrolls inside itself.
test.describe("320x568 phone with text at 300%", () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: false, hasTouch: false });

  test("the first-run consent card fits the screen and its buttons stay reachable", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem("ff-cookie-consent");
      localStorage.removeItem("ff-track-v1");
    });
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = "300%"; });
    await settleAnimations(page);
    const heights = await page.locator("#consentBanner").evaluate((el) => ({ card: el.getBoundingClientRect().height, screen: window.innerHeight }));
    expect(heights.card).toBeLessThanOrEqual(heights.screen);
    for (const selector of ["#consentBannerDecline", "#consentBannerAccept"]) {
      const control = page.locator(selector);
      await control.scrollIntoViewIfNeeded();
      const inside = await control.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const card = document.getElementById("consentBanner").getBoundingClientRect();
        return r.top >= card.top - 1 && r.bottom <= card.bottom + 1 && r.top >= 0 && r.bottom <= window.innerHeight;
      });
      expect(inside, `${selector} reachable inside the card on screen`).toBe(true);
      expect((await control.boundingBox()).height, selector).toBeGreaterThanOrEqual(44);
    }
  });
});
