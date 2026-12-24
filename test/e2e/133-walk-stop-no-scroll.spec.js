/**
 * At a walk stop on a phone, everything the walker needs is on screen: the sheet does not scroll.
 * spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const SHOTS = process.env.WALK_PANEL_SHOTS || "";
// iPhone sizes with their safe-area insets (status bar, home indicator).
const PHONES = [
  { width: 375, height: 667, top: 20, bottom: 0 },
  { width: 390, height: 844, top: 47, bottom: 34 },
  { width: 430, height: 932, top: 59, bottom: 34 },
];
// What cannot fit with the map still showing: a small phone, the longest fact on a mid-size one, and a tree with its register facts.
const tooMuch = (phone, state) => phone.width < 390 || state.checkpoint || (phone.width < 430 && state.name === "long-fact");
const STATES = [
  { name: "not-reached", walk: "save-the-forest", stop: 0 },
  { name: "in-range", walk: "save-the-forest", stop: 0, stand: true },
  { name: "reward", walk: "save-the-forest", stop: 0, stand: true, checkIn: true },
  { name: "last-stop", walk: "save-the-forest", stop: 2, stand: true },
  { name: "long-fact", walk: "haunted-forest", stop: 1, stand: true },
  { name: "long-fact-reached", walk: "pollard-trees-trail", stop: 2, stand: true, checkIn: true },
  { name: "long-name", walk: "wanstead-flats-at-war", stop: 1, stand: true },
  { name: "tree-checkpoint", walk: "save-the-forest", checkpoint: true },
];

async function openState(page, phone, state) {
  await page.setViewportSize({ width: phone.width, height: phone.height });
  // The insets reach the page as the native shell injects them (css/base.css --safe-top, --safe-bottom).
  await page.addInitScript(({ top, bottom }) => document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.style.setProperty("--safe-area-inset-top", `${top}px`);
    document.documentElement.style.setProperty("--safe-area-inset-bottom", `${bottom}px`);
  }), phone);
  await skipOnboarding(page);
  await mockCowApi(page);
  // The location and cookie questions are already answered: the sheet keeps its resting height under that card.
  await page.addInitScript(() => { localStorage.setItem("ff-location-v1", "declined"); localStorage.setItem("ff-track-v1", "0"); localStorage.setItem("ff-motion-v1", "declined"); });
  await gotoAndWaitForMap(page, `/walks/${state.walk}`);
  await page.waitForFunction(() => loadedTowns() && loadedWalks() && walkScreen());
  await waitForUiToSettle(page);
  if (state.checkpoint) await page.locator(".walk-stops-section [data-walk-checkpoint]").first().click();
  else await page.evaluate((index) => walkSelectStop(index), state.stop);
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  if (state.stand) {
    const at = await page.evaluate(() => { const s = walkScreen(); const stop = loadedWalkById(s.walkId).stops[s.stopIndex]; return { latitude: stop.lat, longitude: stop.lon }; });
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ ...at, accuracy: 5 });
    await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((p) => { applyLocationFix(p); resolve(); }, resolve, { maximumAge: 0 })));
    await expect(page.getByRole("button", { name: /I'm here/ })).toBeVisible();
  }
  if (state.checkIn) {
    await page.getByRole("button", { name: /I'm here/ }).click();
    await expect(page.locator(".walk-stop-panel [data-walk-next]")).toBeVisible();
  }
  await waitForUiToSettle(page);
}

const measure = (page) => page.evaluate(() => {
  const scroller = document.querySelector("#inspector .inspector-scroll");
  const sheet = document.getElementById("inspector").getBoundingClientRect();
  const panel = document.querySelector(".walk-stop-panel");
  const fact = panel.querySelector(".walk-fact");
  return {
    overflow: scroller.scrollHeight - scroller.clientHeight,
    scroll: scroller.scrollHeight, client: scroller.clientHeight,
    factOverflow: fact ? fact.scrollHeight - fact.clientHeight : 0,
    sheet: Math.round(sheet.height), sheetTop: Math.round(sheet.top),
  };
});

test.describe("walk stop panel fits the phone", () => {
  for (const phone of PHONES) {
    for (const state of STATES) {
      test(`the walk stop panel does not scroll: ${state.name} at ${phone.width}x${phone.height}`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
        await openState(page, phone, state);
        if (SHOTS) {
          await page.waitForTimeout(1200);
          await page.screenshot({ path: `${SHOTS}/${state.name}-${phone.width}x${phone.height}.png` });
        }
        if (tooMuch(phone, state)) {
          // More than the screen holds beside the map: the sheet scrolls, and its last line can still be reached (nothing is clipped).
          await page.locator(".walk-stop-panel").evaluate((el) => { el.closest(".inspector-scroll").scrollTop = 1e6; });
          await expect.poll(() => page.locator(".walk-stop-panel").evaluate((el) => el.getBoundingClientRect().bottom - el.closest(".inspector-scroll").getBoundingClientRect().bottom)).toBeLessThanOrEqual(0.5);
        } else {
          await expect.poll(async () => (await measure(page)).overflow, { message: "the sheet's content fits" }).toBeLessThanOrEqual(0);
        }
        expect((await measure(page)).factOverflow, "the whole fact shows").toBeLessThanOrEqual(1);
        expect((await measure(page)).sheetTop, "the map still shows above the sheet").toBeGreaterThanOrEqual(phone.top + 24);
      });
    }
  }
});
