// Walking up to the place whose screen is open: its pin hops with a ripple and a burst of leaves, then the visit stamp lands
// (spec/spec-data-rendering.md, "Arrival celebration").
// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, waitForFrames } = require("./helpers");
const businessIndex = require("../../data/business-slugs.json");

const PLACE = businessIndex.entries.find((e) => e.key === "pubs" && e.lat != null);
const PLACE_HASH = `/nearby#place=id:${PLACE.id}`;
const FAR = { latitude: PLACE.lat + 400 / 111320, longitude: PLACE.lon, accuracy: 5 };
const LINE = "#inspectorBody [data-live-field='visit-log']";
const PILL = "#inspectorBody [data-live-field='distance']";
const HERE = /^Here\s*$/;

test.use({ geolocation: FAR, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/community/overlay", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
  await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
});

// Records, frame by frame from before the walk, what the walker could see: the pin lifting off the ground and how long the stamp's ring is held back.
async function watch(page) {
  await page.evaluate(() => {
    const seen = window.__seen = { maxLift: 0, stampDelay: null };
    const tick = () => {
      const lift = state.selected ? arrivalPinLiftFor(state.selected.item) : 0;
      seen.maxLift = Math.max(seen.maxLift, lift);
      const ring = document.querySelector("#inspectorBody .is-arriving .visit-stamp-ring");
      if (ring && seen.stampDelay === null) seen.stampDelay = parseFloat(getComputedStyle(ring).animationDelay);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function walkTo(page, context, metres) {
  const spot = { latitude: PLACE.lat + metres / 111320, longitude: PLACE.lon, accuracy: 5 };
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, spot);
}

test("walking up to the open place hops its pin, and holds the visit stamp back until it has hopped", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await setup(page, PLACE_HASH);
  await page.waitForFunction(() => state.rawUserLocation);
  await watch(page);
  await walkTo(page, context, 3);
  await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
  await expect.poll(() => page.evaluate(() => window.__seen.stampDelay)).not.toBeNull();
  await expect.poll(() => page.evaluate(() => arrivalPulseActive())).toBe(false);
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.maxLift).toBeGreaterThan(5);
  expect(seen.stampDelay).toBeGreaterThan(0);
});

test("the pill reads 'Here' for a place on the same fix that stamps the visit, not before", async ({ page, context }) => {
  await setup(page, PLACE_HASH);
  await page.waitForFunction(() => state.rawUserLocation);
  await walkTo(page, context, 25);
  await expect(page.locator(PILL)).not.toHaveText(HERE);
  await expect(page.locator(LINE)).toBeHidden();
  await walkTo(page, context, 13);
  await expect(page.locator(PILL)).toHaveText(HERE);
  await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
});

test("with reduced motion the pin stays still and the stamp is simply there", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setup(page, PLACE_HASH);
  await page.waitForFunction(() => state.rawUserLocation);
  await watch(page);
  await walkTo(page, context, 3);
  await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
  await expect(page.locator(`${LINE} .visit-stamp-ring`)).toHaveCSS("animation-name", "none");
  await waitForFrames(page, 3);
  expect(await page.evaluate(() => ({ lift: window.__seen.maxLift, running: arrivalPulseActive() }))).toEqual({ lift: 0, running: false });
});
