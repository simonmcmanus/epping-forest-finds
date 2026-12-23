/**
 * The numbered stop marker (the wooden stump) is already drawn the moment a walk screen is shown again: going back from a stop,
 * or on to the next one, never shows an empty gap where the marker loads. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

// Watches every stop marker picture that is put on the page and records whether it was drawable at the moment it was inserted.
async function watchMarkers(page) {
  await page.evaluate(() => {
    window.__markers = [];
    const note = (img) => window.__markers.push({ ready: img.complete && img.naturalWidth > 0, src: img.getAttribute("src") });
    new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach((n) => {
      if (n.nodeType !== 1) return;
      (n.matches("img") ? [n] : Array.from(n.querySelectorAll("img"))).filter((img) => img.closest(".walk-stop-num")).forEach(note);
    }))).observe(document.body, { childList: true, subtree: true });
  });
}

test.use({ viewport: { width: 393, height: 520 } });

test("going back to a walk shows its stop markers at once, with no empty gap", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/loughton-pub-trail");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await expect(page.locator(".walk-stop-num img").first()).toBeVisible();
  // On CI's Chromium any Playwright route disables the browser cache, so an img re-created after this point would read
  // complete=false even though the real browser draws it at once. Drop the routes now the screen has settled.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.context().unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Start the walk" }).click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await waitForUiToSettle(page);
  await watchMarkers(page);
  await page.locator("[data-walk-back], .walk-end").first().click();
  await expect(page.locator(".walk-stop-item .walk-stop-num img").first()).toBeVisible();
  const markers = await page.evaluate(() => window.__markers);
  expect(markers.length, "the stop list markers were drawn again").toBeGreaterThan(0);
  expect(markers.filter((m) => !m.ready), "every marker was ready the moment it appeared").toEqual([]);
});
