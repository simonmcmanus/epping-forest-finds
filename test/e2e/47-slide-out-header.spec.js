// @ts-check
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, setup, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

const PLACE = { route: "/nearby#place=id:slide-fixture-pub", name: "Slide fixture pub" };
const placeFixture = {
  type: "FeatureCollection",
  features: [{
    type: "Feature",
    geometry: { type: "Point", coordinates: [0.04, 51.66] },
    properties: { id: "slide-fixture-pub", name: PLACE.name, category: "pub", categoryLabel: "Pub" },
  }],
};

// Computed look of the live (incoming) screen's header: what the user sees.
const readHeader = () => {
  const live = document.querySelector(".inspector-scroll > .inspector-screen:not(.inspector-screen-ghost)");
  const section = live && live.querySelector(".inspector-title-section");
  const h2 = section && section.querySelector("h2");
  if (!section || !h2) return null;
  const s = getComputedStyle(section);
  return {
    background: s.backgroundColor,
    paddingTop: s.paddingTop,
    paddingBottom: s.paddingBottom,
    gap: s.gap,
    borderBottom: s.borderBottomColor,
    h2Size: getComputedStyle(h2).fontSize,
  };
};

test.describe("Screen slide-out header", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.route("**/data/local-landmarks-food.geojson", route => route.fulfill({ json: placeFixture }));
    await page.addInitScript(`window.__readHeader = ${readHeader.toString()};`);
  });

  for (const [label, route, selector] of [
    ["a tree record", `/nearby#tree=${FIXTURE_TREE.hashKey}`, ".tree-detail"],
    ["a place record", PLACE.route, ".place-detail"],
    ["the Nearby list with its filter rail", "/nearby", ".filter-rail"],
  ]) {
    test(`leaving ${label} keeps the incoming Settings header in its own styling while the old screen slides out`, async ({ page }) => {
      await setup(page, route);
      await expect(page.locator(selector).first()).toBeVisible();
      await waitForUiToSettle(page);
      // Settled Settings header as the reference look.
      await page.click("#settingsToggle");
      await waitForUiToSettle(page);
      const settled = await page.evaluate(readHeader);
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await page.goto(route);
      await expect(page.locator(selector).first()).toBeVisible();
      await waitForUiToSettle(page);
      // Sample when the ghost is attached (the observer runs before it is removed), so the check
      // does not depend on how many frames the machine manages to paint during the slide.
      await page.evaluate(() => {
        window.__samples = [];
        window.__ghostObserver = new MutationObserver(() => {
          if (document.querySelector(".inspector-screen-ghost")) window.__samples.push(window.__readHeader());
        });
        window.__ghostObserver.observe(document.querySelector(".inspector-scroll"), { childList: true });
      });
      await page.click("#settingsToggle");
      await page.waitForFunction(() => window.__samples.length >= 1);
      const samples = await page.evaluate(() => { window.__ghostObserver.disconnect(); return window.__samples; });
      expect(samples.length).toBeGreaterThanOrEqual(1);
      for (const sample of samples) expect(sample).toEqual(settled);
    });
  }

  for (const [label, route, selector] of [
    ["a tree record", `/nearby#tree=${FIXTURE_TREE.hashKey}`, ".tree-detail"],
    ["a place record", PLACE.route, ".place-detail"],
  ]) {
    test(`leaving ${label} for Nearby gives the sheet's grip strip the Nearby colour as the slide-out starts`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "the grip strip exists on the phone sheet only");
      await setup(page, "/nearby");
      await expect(page.locator(".filter-rail").first()).toBeVisible();
      await waitForUiToSettle(page);
      const grip = () => {
        const inspector = document.querySelector(".inspector");
        return inspector ? getComputedStyle(inspector, "::before").backgroundColor : null;
      };
      const nearbyGrip = await page.evaluate(grip);
      await page.goto(route);
      await expect(page.locator(selector).first()).toBeVisible();
      await waitForUiToSettle(page);
      const detailGrip = await page.evaluate(grip);
      expect(detailGrip).not.toBe(nearbyGrip);
      await page.evaluate(`(() => {
        const grip = ${grip.toString()};
        window.__gripSamples = [];
        window.__gripObserver = new MutationObserver(() => {
          if (document.querySelector(".inspector-screen-ghost")) window.__gripSamples.push(grip());
        });
        window.__gripObserver.observe(document.querySelector(".inspector-scroll"), { childList: true });
      })()`);
      await page.click("#nearbyToggle");
      await page.waitForFunction(() => window.__gripSamples.length >= 1);
      const samples = await page.evaluate(() => { window.__gripObserver.disconnect(); return window.__gripSamples; });
      for (const sample of samples) expect(sample).toBe(nearbyGrip);
    });
  }
});
