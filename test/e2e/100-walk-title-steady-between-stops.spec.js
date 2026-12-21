/**
 * Moving between stops of a walk leaves the walk's title (the sheet heading) exactly where it is and the size it is:
 * only the stop's own panel changes. spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const WAYS = {
  "the next-stop arrow": (page, phase) => phase === "step" && page.getByRole("button", { name: "Next stop" }).click(),
  "a progress bar": (page, phase) => phase === "step" && page.locator("[data-walk-segment='2']").click(),
  "the Next: button once a stop is reached": async (page, phase) => {
    if (phase === "step") return page.getByRole("button", { name: /^Next: / }).click();
    const at = await page.evaluate(() => { const screen = walkScreen(); const stop = loadedWalkById(screen.walkId).stops[screen.stopIndex]; return { latitude: stop.lat, longitude: stop.lon }; });
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ ...at, accuracy: 5 });
    await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => { applyLocationFix(position); resolve(); }, resolve, { maximumAge: 0 })));
    await page.getByRole("button", { name: /I'm here/ }).click();
    await waitForUiToSettle(page);
  },
};

for (const [way, step] of Object.entries(WAYS)) test(`the walk's title does not move or resize when stepping between stops with ${way}`, async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.locator('#inspectorBody .walk-card[data-walk-id="save-the-forest"]').click();
  await page.getByRole("button", { name: "Start the walk" }).click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await waitForUiToSettle(page);

  await step(page, "prepare");
  const title = page.locator("#inspectorTitle");
  const before = await title.boundingBox();
  const beforeStop = await page.locator(".walk-stop-panel .walk-stop-title").innerText();

  // Record the title's box on every frame through the step, so a jump that settles back is still caught.
  await page.evaluate(() => {
    window.__titleBoxes = [];
    const el = document.getElementById("inspectorTitle");
    const tick = () => {
      const r = el.getBoundingClientRect();
      window.__titleBoxes.push([r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(","));
      window.__titleRaf = requestAnimationFrame(tick);
    };
    tick();
  });
  await step(page, "step");
  await expect(page.locator(".walk-stop-panel .walk-stop-title")).not.toHaveText(beforeStop);
  await page.waitForTimeout(700);
  const boxes = await page.evaluate(() => { cancelAnimationFrame(window.__titleRaf); return window.__titleBoxes; });

  const after = await title.boundingBox();
  expect(after).toEqual(before);
  expect([...new Set(boxes)], "the title's box on every frame").toEqual([`${before.x},${before.y},${before.width},${before.height}`.replace(/(\d+\.\d{2,})/g, (m) => String(Math.round(m * 10) / 10))]);
});

test("the stage slider stays in place between checkpoints and its marker slides across", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/golden-hill-trail");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator('[data-walk-checkpoint="2"]').first().click();
  await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
  await waitForUiToSettle(page);

  await page.evaluate(() => {
    window.__strip = document.querySelector(".walk-segments");
    window.__frames = [];
    const tick = () => {
      const strip = document.querySelector(".walk-segments");
      const marker = strip && strip.querySelector(".walk-segments-marker");
      window.__frames.push({ same: strip === window.__strip, slid: Boolean(marker && marker.getAnimations().some((a) => a.effect.getKeyframes().some((k) => k.transform && k.transform !== "none"))) });
      window.__raf = requestAnimationFrame(tick);
    };
    tick();
  });
  await page.locator(".walk-segment").nth(2).click();
  await page.waitForTimeout(700);
  await expect(page.locator(".walk-segment.is-here")).toHaveAttribute("data-walk-checkpoint", "3");
  const frames = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames; });
  expect(frames.every((f) => f.same), "the same slider node on every frame").toBe(true);
  expect(frames.some((f) => f.slid), "the marker slides with a transform").toBe(true);
});
