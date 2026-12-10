// @ts-check
// Contrast, focus and touch-target regressions (issue #996): small controls keep a 44px hit area and the
// map legend labels read in the ink colour.
const { test, expect } = require("@playwright/test");
const { setup, token, waitForUiToSettle } = require("./helpers");

test.describe("Touch targets and legend contrast", () => {
  test("the compass calibration banner's dismiss button has a 44px hit area", async ({ page }) => {
    await setup(page);
    await page.evaluate(() => showCompassCalibrationPrompt());
    const dismiss = page.locator("#compassCalibrationBannerDismiss");
    await expect(dismiss).toBeVisible();
    const box = await dismiss.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test("the first-run card's close button has a 44px hit area", async ({ page }) => {
    await setup(page);
    await page.locator("#filterToggle").click();
    const close = page.locator("#onboardingOverlay .onboarding-close");
    await expect(close).toBeVisible();
    const box = await close.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test("the legend labels use the ink colour, not the layer colour", async ({ page }) => {
    await setup(page);
    const ink = await token(page, "ink");
    const colours = await page.locator(".legend span").evaluateAll((spans) => spans.map((s) => getComputedStyle(s).color));
    expect(colours.length).toBeGreaterThan(10);
    for (const colour of colours) expect(colour).toBe(ink);
  });

  test.describe("on a phone-sized screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the sheet's drag handle can be grabbed 12px beyond its 20px strip and shows a ring on Tab", async ({ page }) => {
    await setup(page);
    await waitForUiToSettle(page);
    const handle = page.locator("#inspectorDragHandle");
    const box = await handle.boundingBox();
    expect(box.height).toBeLessThanOrEqual(20.5);
    const x = box.x + box.width / 2;
    // The sheet clips above its top edge, so the extra hit area runs below the strip, into the heading box.
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x, y: box.y + 20 + 20 });
    expect(hit).toBe("inspectorDragHandle");
    const above = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x, y: box.y + 60 });
    expect(above).not.toBe("inspectorDragHandle");

    await handle.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(handle).toBeFocused();
    const ring = await handle.evaluate((el) => { const s = getComputedStyle(el); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; });
    expect(ring.style).not.toBe("none");
    expect(ring.width).toBeGreaterThanOrEqual(2);
  });

  test("the drag handle reports the sheet's real height from the first render", async ({ page }) => {
    // A very short screen caps the sheet below its usual 50%, so a stored default of 50 would be wrong.
    await page.setViewportSize({ width: 390, height: 150 });
    await setup(page);
    await waitForUiToSettle(page);
    const handle = page.locator("#inspectorDragHandle");
    const real = await page.evaluate(() => {
      const sheet = document.getElementById("inspector").getBoundingClientRect();
      return Math.round(sheet.height / document.getElementById("inspector").offsetParent.getBoundingClientRect().height * 100);
    });
    const now = Number(await handle.getAttribute("aria-valuenow"));
    expect(Math.abs(now - real)).toBeLessThanOrEqual(1);
  });

  test("the Map setup button takes taps over its whole box, including its top edge under the drag handle's grab area", async ({ page }) => {
    await setup(page);
    await waitForUiToSettle(page);
    const toggle = page.locator("#filterToggle");
    await expect(toggle).toBeVisible();
    const box = await toggle.boundingBox();
    const cx = box.x + box.width / 2;
    for (const y of [box.y + 2, box.y + box.height / 2]) {
      const hit = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return !!el && !!el.closest("#filterToggle");
      }, { x: cx, y });
      expect(hit, `the toggle receives a tap at y=${Math.round(y)}`).toBe(true);
    }
    await page.mouse.click(cx, box.y + 2);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
  });

  test("the Community sign-out button takes taps over its whole box, including its top edge under the drag handle's grab area", async ({ page }) => {
    await page.route("**/api/community/overlay**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-sam" }) }));
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, "/community");
    await waitForUiToSettle(page);
    const signOut = page.locator("#communitySignOut");
    await expect(signOut).toBeVisible();
    const box = await signOut.boundingBox();
    const cx = box.x + box.width / 2;
    const hit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return !!el && !!el.closest("#communitySignOut");
    }, { x: cx, y: box.y + 2 });
    expect(hit, "sign-out receives a tap just inside its top edge").toBe(true);
  });
  });
});
