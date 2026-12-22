/**
 * Opening the Walks page pulses each walk's badge slightly, one after another down the page, once per open; reduced motion
 * keeps them still. spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function openWalks(page, reducedMotion) {
  await page.emulateMedia({ reducedMotion });
  await skipOnboarding(page);
  await mockCowApi(page);
  // Record every badge's scale on every frame from the first frame the page can run, entirely in the page.
  await page.addInitScript(() => {
    window.__badgeScales = [];
    const scaleOf = (el) => { const m = getComputedStyle(el).transform; return m === "none" ? 1 : Number(m.slice(7, -1).split(",")[0]); };
    const tick = (now) => {
      const badges = [...document.querySelectorAll(".walks-town-group .walk-card-icon, .walk-list .walk-card-icon")].slice(0, 4);
      if (badges.length) window.__badgeScales.push({ now, scales: badges.map(scaleOf) });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await gotoAndWaitForMap(page, "/walks");
  await page.waitForFunction(() => loadedWalks());
  await expect(page.locator(".walk-card-icon").first()).toBeVisible();
}

test("each walk's badge pulses slightly in turn, top to bottom, when the Walks page opens", async ({ page }) => {
  await openWalks(page, "no-preference");
  // Hold every badge's pulse at its midpoint (the swell's peak), so the check does not depend on frame timing.
  const peaks = await page.evaluate(async () => {
    const badges = () => [...document.querySelectorAll(".walk-card-icon")].slice(0, 4);
    const pulseOf = (el) => el.getAnimations().find((a) => a.animationName === "walk-icon-pulse");
    await new Promise((resolve) => { const wait = () => (badges().length === 4 && badges().every(pulseOf) ? resolve() : requestAnimationFrame(wait)); wait(); });
    return badges().map((el) => {
      const a = pulseOf(el);
      const timing = a.effect.getTiming();
      a.pause();
      a.currentTime = timing.delay + timing.duration / 2;
      const m = getComputedStyle(el).transform;
      return { delay: timing.delay, scale: m === "none" ? 1 : Number(m.slice(7, -1).split(",")[0]) };
    });
  });
  for (const peak of peaks) {
    expect(peak.scale, "a slight pulse, not a bounce").toBeGreaterThan(1.02);
    expect(peak.scale, "a slight pulse, not a bounce").toBeLessThan(1.12);
  }
  for (let i = 1; i < peaks.length; i += 1) expect(peaks[i].delay, `badge ${i + 1} pulses after badge ${i}`).toBeGreaterThan(peaks[i - 1].delay);
});

test("under reduced motion the badges stay still when the Walks page opens", async ({ page }) => {
  await openWalks(page, "reduce");
  await waitForUiToSettle(page);
  const frames = await page.evaluate(() => window.__badgeScales);
  const late = frames.filter((f) => f.now - frames[0].now > 700);
  for (const f of late) f.scales.forEach((scale) => expect(scale).toBeCloseTo(1, 2));
});
