// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, denyGeolocationUnlessGranted } = require("./helpers");

// playwright.config.js pre-grants cookie consent for every other spec (see its `use.storageState`
// comment) so the banner never interferes with unrelated tests. This file is the one place that
// deliberately starts from an undecided state to exercise the banner itself.
test.use({ storageState: { cookies: [], origins: [] } });

/** The notice shows the page's own logo (the homepage's top-left oak, or the app's logo elsewhere): drawn, loaded, and byte-for-byte the same file. */
async function expectOakLogo(page, logo) {
  // The compact phone banner (max-width 480px) drops the logo to leave the page visible above it.
  const compact = (page.viewportSize()?.width ?? 1280) <= 480;
  if (compact) await expect(logo).toBeHidden();
  else await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const bytesOf = async (src) => (await page.request.get(new URL(src, page.url()).href)).body();
  const logoBytes = await bytesOf(await logo.evaluate((img) => img.src));
  // The homepage shows its own copy of the oak; every other page shows the app's logo file.
  const onHomepage = new URL(page.url()).pathname === "/";
  let expectedSrc = "/data/icons/trees/logo.png";
  if (onHomepage) {
    const homepage = await page.context().newPage();
    await homepage.goto("/");
    expectedSrc = await homepage.locator(".brand-mark").evaluate((img) => img.src);
    await homepage.close();
  }
  expect(logoBytes.equals(await bytesOf(expectedSrc))).toBe(true);
}

test.describe("Cookie consent banner", () => {
  test("no work-in-progress notice is shown on public pages or in the app", async ({ page }) => {
    await page.goto("/terms.html");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.getByText("still a work in progress")).toHaveCount(0);

    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/nearby");
    await expect(page.locator("#loadingOverlay")).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText("still a work in progress")).toHaveCount(0);
  });

  test("the short /report link opens the app feedback screen", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/report");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Feedback");
  });

  test("is shown on first visit to the homepage, and Accept hides it and persists", async ({ page }) => {
    await page.goto("/");
    const banner = page.locator("#cookieConsentBanner");
    await expect(banner).toBeVisible();
    await expectOakLogo(page, banner.locator("img.cookie-consent-logo"));
    await banner.locator('[data-action="accept"]').click();
    await expect(banner).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("ff-cookie-consent"))).toBe("granted");

    await page.reload();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
  });

  test("on first visit the banner leaves the hero's sign-up button visible and says the map asks separately", async ({ page }) => {
    await page.goto("/");
    const banner = page.locator("#cookieConsentBanner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("If you accept, the map will still ask you separately.");
    const cta = page.locator(".hero").getByRole("link", { name: "Keep me in the loop" });
    for (const size of [null, { width: 390, height: 664 }]) {
      if (size) await page.setViewportSize(size);
      await expect(banner).toBeVisible();
      const [ctaBox, bannerBox] = await Promise.all([cta.boundingBox(), banner.boundingBox()]);
      expect(ctaBox.y).toBeGreaterThanOrEqual(0);
      expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(bannerBox.y);
      // The "Already invited?" line below it may sit under the banner: the shared section tabs above
      // the hero push it down, and it scrolls into view. Only the sign-up button must stay clear.
    }
  });

  test("snapshot: homepage hero on first visit with cookie banner", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    await expect.poll(() => page.locator(".hero img").first().evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    await expect(page).toHaveScreenshot("homepage-hero-first-visit-cookie-banner.png");
  });

  test("the Decline button's border has at least 3:1 contrast against its white background", async ({ page }) => {
    await page.goto("/");
    const decline = page.locator('#cookieConsentBanner [data-action="decline"]');
    await expect(decline).toBeVisible();
    const { border, background, width } = await decline.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopColor, background: s.backgroundColor, width: parseFloat(s.borderTopWidth) };
    });
    expect(width).toBeGreaterThan(0);
    const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const [br, bg, bb, ba = 1] = parse(border);
    const [wr, wg, wb] = parse(background);
    // Composite a translucent border over the button's background, as it renders.
    const eff = [br, bg, bb].map((v, i) => v * ba + [wr, wg, wb][i] * (1 - ba));
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = lum(eff), b = lum([wr, wg, wb]);
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(3);
  });

  test("banner buttons are easy to tap: at least 44px tall and spaced apart", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    const banner = page.locator("#cookieConsentBanner");
    await expect(banner).toBeVisible();
    const accept = await banner.locator('[data-action="accept"]').boundingBox();
    const decline = await banner.locator('[data-action="decline"]').boundingBox();
    expect(accept.height).toBeGreaterThanOrEqual(44);
    expect(decline.height).toBeGreaterThanOrEqual(44);
    const gap = Math.max(accept.x - (decline.x + decline.width), decline.x - (accept.x + accept.width));
    expect(gap).toBeGreaterThanOrEqual(12);
  });

  test("Decline hides the banner, persists, and does not grant analytics storage", async ({ page }) => {
    await page.goto("/");
    const banner = page.locator("#cookieConsentBanner");
    await expect(banner).toBeVisible();
    await banner.locator('[data-action="decline"]').click();
    await expect(banner).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("ff-cookie-consent"))).toBe("denied");

    await page.reload();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
  });

  test("a cookie choice made on the homepage is not asked again by a cookie banner in the app", async ({ page }) => {
    await page.goto("/");
    await page.locator("#cookieConsentBanner [data-action=\"accept\"]").click();

    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/nearby");
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
  });

  test("terms.html offers a 'Manage cookie preferences' control that reopens the banner", async ({ page }) => {
    await page.goto("/terms.html");
    await expectOakLogo(page, page.locator("#cookieConsentBanner img.cookie-consent-logo"));
    await page.locator("#cookieConsentBanner [data-action=\"accept\"]").click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();

    await page.locator("#manageCookiePreferencesBtn").click();
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
  });

  test("Google's analytics script is not requested before consent, and loads once Accept is tapped", async ({ page }) => {
    const requests = [];
    await page.route("**/www.googletagmanager.com/**", (route) => {
      requests.push(route.request().url());
      return route.fulfill({ contentType: "text/javascript", body: "" });
    });
    await page.goto("/");
    const banner = page.locator("#cookieConsentBanner");
    await expect(banner).toBeVisible();
    // Not even a cookieless ping: nothing goes to Google before an answer.
    expect(requests).toEqual([]);
    await banner.locator('[data-action="accept"]').click();
    await expect.poll(() => requests.length).toBe(1);
  });

  test("declining removes Google Analytics cookies already on the device, and never loads Google's script", async ({ page, context }) => {
    const requests = [];
    await page.route("**/www.googletagmanager.com/**", (route) => {
      requests.push(route.request().url());
      return route.fulfill({ contentType: "text/javascript", body: "" });
    });
    await page.goto("/");
    await page.evaluate(() => { document.cookie = "_ga=GA1.1.123.456; path=/"; document.cookie = "_ga_M9NL06G2JB=GS1.1; path=/"; });
    await page.locator('#cookieConsentBanner [data-action="decline"]').click();
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names.filter((name) => name.startsWith("_ga"))).toEqual([]);
    expect(requests).toEqual([]);
  });
});


test.describe("cookie banner and keyboard focus", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  for (const textSize of [100, 200]) {
    test(`keyboard focus is never hidden behind the cookie banner at ${textSize}% text size`, async ({ page }) => {
      await page.goto("/");
      await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}%`; }, textSize);
      const banner = page.locator("#cookieConsentBanner");
      await expect(banner).toBeVisible();
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press("Tab");
        // Both rectangles are read in one pass, in the same coordinate space.
        const covered = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body || el.closest("#cookieConsentBanner")) return null;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return null;
          const box = document.getElementById("cookieConsentBanner").getBoundingClientRect();
          // Any overlap counts, not only a control fully inside the banner.
          // A control taller than the room above the banner cannot be cleared by any scrolling.
          if (r.height > box.top) return null;
          const hidden = r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
          return { hidden, name: el.outerHTML.slice(0, 60), top: r.top, bannerTop: box.top };
        });
        if (!covered) continue;
        expect(covered.hidden, `focused ${covered.name} at y=${covered.top} hidden under banner at y=${covered.bannerTop}`).toBe(false);
      }
    });
  }

  test("the cookie banner is a labelled region reached early in the tab order", async ({ page }) => {
    await page.goto("/");
    const region = page.getByRole("region", { name: "Cookie consent" });
    await expect(region).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Cookie consent" })).toHaveCount(0);
    expect(await region.getAttribute("aria-live")).toBeNull();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement.closest("#cookieConsentBanner"))).toBe(true);
    // Not modal: focus is not moved into it on load.
    await page.goto("/");
    expect(await page.evaluate(() => !!document.activeElement.closest("#cookieConsentBanner"))).toBe(false);
  });

  test("the skip link stays the first tab stop on the homepage while the banner shows", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  });

  test("the banner's reserved space adds no sideways scrolling at 200% text size", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
    // The homepage can already be wider than a phone at 200% text; the banner must add nothing to it.
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const withBanner = await sideways();
    await page.evaluate(() => document.querySelector('#cookieConsentBanner [data-action="decline"]').click());
    expect(withBanner).toBeLessThanOrEqual(await sideways());
  });

  for (const [label, action] of [["Accept", "accept"], ["Decline", "decline"]]) {
    test(`${label} clears the space the banner reserved at the bottom of the page`, async ({ page }) => {
      await page.goto("/");
      await expect(page.locator("#cookieConsentBanner")).toBeVisible();
      const reserved = () => page.evaluate(() => ({
        padding: document.documentElement.style.paddingBottom,
        scrollPadding: document.documentElement.style.scrollPaddingBottom,
      }));
      const during = await reserved();
      expect(during.padding).not.toBe("");
      expect(during.scrollPadding).not.toBe("");
      await page.locator(`#cookieConsentBanner [data-action="${action}"]`).click();
      await expect(page.locator("#cookieConsentBanner")).toBeHidden();
      expect(await reserved()).toEqual({ padding: "", scrollPadding: "" });
    });
  }

  test("the page's own bottom padding and scroll padding are back after the banner is dismissed", async ({ page }) => {
    const own = [37, 41].map((n) => `${n}px`);
    // Part of the served page, so they are there before the banner script runs.
    await page.route("**/terms.html", async (route) => {
      const response = await route.fetch();
      const html = (await response.text()).replace("<html", `<html style="padding-bottom:${own[0]};scroll-padding-bottom:${own[1]}"`);
      await route.fulfill({ response, body: html });
    });
    await page.goto("/terms.html");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    const values = () => page.evaluate(() => [document.documentElement.style.paddingBottom, document.documentElement.style.scrollPaddingBottom]);
    expect(await values()).not.toEqual(own);
    await page.locator('#cookieConsentBanner [data-action="decline"]').click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    expect(await values()).toEqual(own);
  });

  test("Manage cookie preferences pressed while the first-load banner shows returns focus to that button", async ({ page }) => {
    await page.goto("/terms.html");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    const opener = page.locator("#manageCookiePreferencesBtn");
    await opener.focus();
    await opener.press("Enter");
    await expect(page.getByRole("region", { name: "Cookie consent" })).toBeFocused();
    await page.locator('#cookieConsentBanner [data-action="decline"]').click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("dismissing the first-load banner on the terms page lands on its main content, not the top of the page", async ({ page }) => {
    await page.goto("/terms.html");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    await page.locator('#cookieConsentBanner [data-action="accept"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("dismissing the first-load banner on a page without main lands on its heading", async ({ page }) => {
    await page.goto("/admin.html");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    await page.locator('#cookieConsentBanner [data-action="accept"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    expect(await page.evaluate(() => document.activeElement && document.activeElement.tagName)).toBe("H1");
  });

  test("keyboard dismissal on the reports index shows no focus ring around the main content", async ({ page }) => {
    await page.goto("/reports/");
    await expect(page.locator("#cookieConsentBanner")).toBeVisible();
    await page.locator('#cookieConsentBanner [data-action="accept"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    const main = page.locator("main");
    await expect(main).toBeFocused();
    expect(await main.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  });

  test("recording a choice with no banner showing leaves the page's own bottom padding alone", async ({ page }) => {
    await page.goto("/");
    await page.locator('#cookieConsentBanner [data-action="accept"]').click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    // The page's own values, set by something other than the banner, survive a choice recorded elsewhere.
    const own = await page.evaluate(() => {
      const root = document.documentElement;
      root.style.paddingBottom = "37px";
      root.style.scrollPaddingBottom = "41px";
      const before = [root.style.paddingBottom, root.style.scrollPaddingBottom];
      window.ForestFindsCookieConsent.set(false);
      return { before, after: [root.style.paddingBottom, root.style.scrollPaddingBottom] };
    });
    expect(own.after).toEqual(own.before);
  });

  test("reopening from Manage cookie preferences moves focus to the banner, and dismissing returns it to the button", async ({ page }) => {
    await page.goto("/terms.html");
    // First-load display never takes focus.
    expect(await page.evaluate(() => !!document.activeElement.closest("#cookieConsentBanner"))).toBe(false);
    await page.locator('#cookieConsentBanner [data-action="decline"]').click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();

    const opener = page.locator("#manageCookiePreferencesBtn");
    await opener.focus();
    await opener.click();
    await expect(page.getByRole("region", { name: "Cookie consent" })).toBeFocused();
    await page.locator('#cookieConsentBanner [data-action="accept"]').click();
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("dismissing the first-load banner moves focus to the page's main content, not the top of the page", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement.closest("#cookieConsentBanner"))).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.locator("#cookieConsentBanner")).toBeHidden();
    await expect(page.locator("main")).toBeFocused();
  });
});

// The first two have text at 300%; the last two are what 320x568 and 568x320 screens become with
// the browser zoomed to 300%, since a zoomed page shrinks its CSS pixel viewport.
for (const [viewport, textSize, how] of [
  [{ width: 320, height: 568 }, "300%", "text at 300%"],
  [{ width: 568, height: 320 }, "300%", "text at 300%"],
  [{ width: 107, height: 189 }, "100%", "the browser zoomed to 300%"],
  [{ width: 189, height: 107 }, "100%", "the browser zoomed to 300%"],
]) {
  test.describe(`cookie banner at ${viewport.width}x${viewport.height} with ${how}`, () => {
    // Plain viewport sizing: on an emulated phone the homepage's own sideways overflow at 300% text
    // makes the browser zoom out, so the page is no longer the 320px or 568px the test names.
    test.use({ viewport, isMobile: false, hasTouch: false });

    test("the banner fits the screen, its buttons can be reached, and no focused control is covered", async ({ page }) => {
      await page.goto("/");
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, textSize);
      const banner = page.locator("#cookieConsentBanner");
      await expect(banner).toBeVisible();
      // Measured in page pixels: a phone zooms out when text at 300% makes the page wider than the screen.
      const fits = () => page.evaluate(() => {
        const rect = document.getElementById("cookieConsentBanner").getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: window.innerHeight };
      });
      const box = await fits();
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(box.height);
      // Taller than the screen allows means it scrolls inside itself, so the button is still reachable.
      const accept = banner.locator('[data-action="accept"]');
      await accept.scrollIntoViewIfNeeded();
      const reach = await accept.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const b = document.getElementById("cookieConsentBanner").getBoundingClientRect();
        return r.top >= b.top && r.bottom <= b.bottom + 1 && b.bottom <= window.innerHeight;
      });
      expect(reach).toBe(true);

      const covered = () => page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el.closest("#cookieConsentBanner")) return null;
        const r = el.getBoundingClientRect();
        const b = document.getElementById("cookieConsentBanner").getBoundingClientRect();
        if (r.height > b.top) return null;
        return r.width && r.height && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top
          ? el.outerHTML.slice(0, 60) : null;
      });
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        expect(await covered(), "focused control hidden under the banner").toBeNull();
      }
      // The last focusable thing on the page can still be scrolled clear of the banner.
      await page.evaluate(() => {
        const all = [...document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])")]
          .filter((el) => !el.closest("#cookieConsentBanner") && el.getClientRects().length);
        all[all.length - 1].focus();
      });
      expect(await covered(), "last focusable control hidden under the banner").toBeNull();
    });
  });
}
