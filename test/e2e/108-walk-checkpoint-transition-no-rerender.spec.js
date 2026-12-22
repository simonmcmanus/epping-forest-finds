/**
 * Transition test: stepping between checkpoints of the Epping Forest Big Walk (the step arrows or the stage slider) leaves the walk header
 * and the whole progress/slider row untouched: no node is inserted or removed and no text changes, only the marker slides.
 * spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test("walk checkpoint transition: the header and slider row are not re-rendered between checkpoints of the Big Walk", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/epping-forest-big-walk");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator('[data-walk-checkpoint="2"]').first().click();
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
    // Bars that are not the one being left or the one being entered (checkpoints 2 and 3) are not written to at all.
    new MutationObserver((records) => records.forEach((r) => {
      const bar = r.target.closest && r.target.closest(".walk-segment");
      if (bar && !["2", "3"].includes(bar.dataset.walkCheckpoint)) window.__changes.push(`slider: bar ${r.attributeName} rewritten`);
    })).observe(slider, { attributes: true, subtree: true });
  });
  const stepAndCheck = async (action) => {
    await action();
    await page.waitForTimeout(700);
    return page.evaluate(() => ({
      header: document.querySelector(".inspector-title-section").dataset.keep === "1",
      slider: document.querySelector(".walk-segments-row, .walk-segments").dataset.keep === "1",
      changes: window.__changes.splice(0),
    }));
  };
  const forward = await stepAndCheck(() => page.locator(".walk-segment").nth(2).click());
  const back = await stepAndCheck(() => page.locator(".walk-segment").nth(1).click());
  for (const result of [forward, back]) {
    expect(result.slider, "the same slider node").toBe(true);
    expect(result.header, "the same header node").toBe(true);
    expect(result.changes, "nothing in the header or slider was re-inserted, and bars not changing stage were not rewritten").toEqual([]);
  }
});
