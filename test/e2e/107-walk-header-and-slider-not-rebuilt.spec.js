/**
 * Stepping between the stages of a walk (a stop walk or a trail) never rebuilds the walk header (title, kicker, icon, back)
 * or the stage slider: the same nodes stay, nothing in them is re-inserted, and only the marker slides. spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const WALKS = {
  "a stop walk (pub crawl)": { path: "/walks/buckhurst-hill-pub-crawl", step: (page) => page.getByRole("button", { name: "Next stop" }) },
  "a trail walk": { path: "/walks/golden-hill-trail", checkpoint: true, step: (page) => page.locator(".walk-segment").nth(2) },
};

for (const [name, walk] of Object.entries(WALKS)) test(`snapshot-free: the walk header and slider are not re-rendered between stages of ${name}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, walk.path);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  if (walk.checkpoint) await page.locator('[data-walk-checkpoint="2"]').first().click();
  else await page.getByRole("button", { name: "Start the walk" }).click();
  await expect(page.locator(".walk-segments")).toBeVisible();
  await waitForUiToSettle(page);

  await page.evaluate(() => {
    const header = document.querySelector("#inspectorBody").closest(".inspector-screen").querySelector(".inspector-title-section");
    const slider = document.querySelector(".walk-segments-row, .walk-segments");
    header.dataset.keep = "1";
    slider.dataset.keep = "1";
    window.__changes = [];
    const watch = (label, node) => new MutationObserver((records) => records.forEach((r) => {
      if (r.type === "childList") window.__changes.push(`${label}: childList on ${r.target.id || r.target.className}`);
      if (r.type === "characterData") window.__changes.push(`${label}: text changed`);
    })).observe(node, { childList: true, subtree: true, characterData: true });
    watch("header", header);
    watch("slider", slider);
  });
  await walk.step(page).click();
  await page.waitForTimeout(700);
  const result = await page.evaluate(() => ({
    header: Boolean(document.querySelector(".inspector-title-section").dataset.keep === "1"),
    slider: document.querySelector(".walk-segments-row, .walk-segments").dataset.keep === "1",
    changes: window.__changes,
  }));
  expect(result.slider, "the same slider node").toBe(true);
  expect(result.header, "the same header node").toBe(true);
  expect(result.changes, "nothing in the header or slider was re-inserted").toEqual([]);
});
