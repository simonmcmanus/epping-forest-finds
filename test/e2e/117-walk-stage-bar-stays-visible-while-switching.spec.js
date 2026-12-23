/**
 * Tapping another stage of a walk slides the stop's content, and the progress bar stays on screen the whole time: nothing of the
 * outgoing copy paints over it. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true });

test("tapping another stage keeps the progress bar uncovered while the stop slides", async ({ page }) => {
  // The suite runs with reduced motion on; the slide only exists with it off.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ "save-the-forest": { reached: [0, 1], startedAt: 1, completedAt: null } })));
  await gotoAndWaitForMap(page, "/walks/save-the-forest");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator("#inspectorBody .walk-btn-primary").first().click();
  await waitForUiToSettle(page);
  await expect(page.locator(".walk-stop-panel .walk-segment")).toHaveCount(5); // the merged journey: 3 stops and 2 coin trees
  await page.evaluate(() => {
    window.__barCovered = false;
    window.__sawGhost = false;
    const check = () => {
      const bar = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .walk-segments");
      const ghost = document.querySelector(".inspector-screen-ghost");
      if (bar && ghost) {
        window.__sawGhost = true;
        const r = bar.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        // Anything of the outgoing copy that is drawn at the bar's centre with a fill hides the bar.
        for (const el of [ghost, ...ghost.querySelectorAll("*")]) {
          const cs = getComputedStyle(el);
          const b = el.getBoundingClientRect();
          const alpha = cs.backgroundColor.startsWith("rgba") ? parseFloat(cs.backgroundColor.split(",").pop()) : 1;
          if (cs.visibility === "hidden" || alpha === 0) continue;
          if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) window.__barCovered = true;
        }
      }
      requestAnimationFrame(check);
    };
    check();
  });
  await page.locator(".walk-stop-panel .walk-segment").nth(1).click();
  await expect(page).toHaveURL(/#stop-2$/);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => window.__sawGhost), "the outgoing copy was on screen during the switch").toBe(true);
  expect(await page.evaluate(() => window.__barCovered), "the progress bar was never covered").toBe(false);
});
