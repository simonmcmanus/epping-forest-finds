/**
 * A place page's walking chip says "No walking route" on one line from the first frame it shows that text: it
 * never wraps under the check and share controls and then snaps back. spec/spec-data-rendering.md "Selected Detail Content".
 */
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

test.use({ geolocation: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 }, permissions: ["geolocation"] });

test("a place page's 'No walking route' chip never wraps onto a second line before it settles", async ({ page }) => {
  // The only road in the data is far from the walker and the place, so the graph comes ready with no route.
  await page.route("**/data/local-roads.geojson*", (route) => route.fulfill({
    json: { type: "FeatureCollection", features: [{ type: "Feature", properties: { highway: "residential", name: "Distant fixture road" }, geometry: { type: "LineString", coordinates: [[0.0450, 51.6800], [0.0460, 51.6800]] } }] },
  }));
  await page.route("**/data/local-paths.geojson*", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [] } }));
  await setup(page, "/nearby");
  const key = await page.evaluate(() => {
    const place = state.landmarks.find((p) => p.latitude != null && p.name && Math.abs(p.latitude - 51.66) < 0.03 && Math.abs(p.longitude - 0.045) < 0.05);
    return placeHashKey(place);
  });
  // Record, on every frame, whether the chip with the text sits on the same line as the row's controls.
  await page.evaluate(() => {
    window.__wrapFrames = 0;
    window.__seenText = 0;
    const tick = () => {
      const chip = [...document.querySelectorAll("#inspectorBody .detail-top-row .walk-chip")].find((el) => /No walking route/.test(el.textContent));
      const actions = document.querySelector("#inspectorBody .detail-top-row .detail-top-actions");
      if (chip && actions) {
        window.__seenText += 1;
        const wrapped = actions.getBoundingClientRect().top >= chip.getBoundingClientRect().bottom - 0.5;
        if (wrapped) window.__wrapFrames += 1;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.evaluate((hash) => { location.hash = `place=${hash}`; }, key);
  await page.waitForFunction(() => state.routingGraphReady === true, undefined, { timeout: 20_000 });
  await expect(page.locator('#inspectorBody [data-live-field="distance"]').first()).toContainText("No walking route");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  // And it stays on that line once settled.
  const row = await page.evaluate(() => { const c = document.querySelector("#inspectorBody .detail-top-row .walk-chip"), a = document.querySelector("#inspectorBody .detail-top-actions"); return a.getBoundingClientRect().top < c.getBoundingClientRect().bottom; });
  expect(row, "chip and controls share one line").toBe(true);
  const result = await page.evaluate(() => ({ seen: window.__seenText, wrapped: window.__wrapFrames }));
  expect(result.seen, "the chip text was painted").toBeGreaterThan(0);
  expect(result.wrapped, "frames where the chip sat on its own line").toBe(0);
});
