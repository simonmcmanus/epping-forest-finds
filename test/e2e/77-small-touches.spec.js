// @ts-check
// Small touches (spec/spec-data-rendering.md "Cow card", "Nearby sunset line"): the cow card opens with one warm line, and
// Nearby shows a quiet sunset line in the last two hours of light. Time is controlled with page.clock and the zone is fixed
// to the Forest's own. The screenshot baselines are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

test.use({ timezoneId: "Europe/London" });

// Sunset at the Forest on 21 December is 3:52pm GMT.
const AFTERNOON = (/** @type {string} */ hhmm) => new Date(`2026-12-21T${hhmm}:00Z`);
const SUNSET_LINE = "#inspectorBody .nearby-sunset";

async function openAt(page, time, { theme = null, install = false } = {}) {
  if (install) await page.clock.install({ time });
  else await page.clock.setFixedTime(time);
  if (theme) await page.addInitScript((t) => { localStorage.setItem("ff-theme", t); }, theme);
  await setup(page, "/nearby");
}

async function openCow(page) {
  await page.clock.setFixedTime(AFTERNOON("10:00"));
  await setup(page, "/nearby");
  await page.waitForFunction(() => typeof state !== "undefined" && state.cows && state.cows.length > 0);
  await page.evaluate(() => {
    const cow = state.cows[0];
    state.selected = { type: "cow", item: cow };
    showCowDetails(cow, null);
  });
  const card = page.locator("#inspectorBody .place-detail--cow");
  await expect(card).toBeVisible();
  return card;
}

test.describe("Cow card", () => {
  test("a cow's card opens with a warm line above its facts", async ({ page }) => {
    const card = await openCow(page);
    const line = card.locator(".cow-warm-line");
    await expect(line).toHaveText("The Forest's longhorns are grazing here.");
    const lineBox = await line.boundingBox();
    const factsBox = await card.locator("dl").first().boundingBox();
    expect(lineBox && factsBox && lineBox.y < factsBox.y).toBeTruthy();
    await expect(card).toContainText("E2E-001");
    await expect(card).toContainText("Nofence open data");
  });

  test("snapshot: cow card with the warm line", async ({ page }) => {
    const card = await openCow(page);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("cow-card-warm-line.png");
  });
});

test.describe("Nearby sunset line", () => {
  test("in the last two hours of light Nearby says when the sun sets and how long is left", async ({ page }) => {
    await openAt(page, AFTERNOON("14:32"));
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 1 hour 20 minutes of light left.");
  });

  test("under an hour it counts in minutes, to the nearest five", async ({ page }) => {
    await openAt(page, AFTERNOON("15:12"));
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 40 minutes of light left.");
  });

  test("the line sits after the list, so the first results are not pushed down", async ({ page }) => {
    await openAt(page, AFTERNOON("14:32"));
    await page.evaluate(() => {
      const spot = projectLonLat(0.0637, 51.656);
      state.userLocation = { latitude: 51.656, longitude: 0.0637, accuracy: 5, isDefault: false, point: spot };
      selectOverview();
    });
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toBeVisible();
    const order = await page.evaluate(() => {
      const list = document.querySelector("#inspectorBody .nearest-list");
      const note = document.querySelector("#inspectorBody .nearby-sunset");
      const footer = document.querySelector("#inspectorBody .nearby-missing-footer");
      const after = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { afterList: after(list, note), beforeFooter: after(note, footer) };
    });
    expect(order).toEqual({ afterList: true, beforeFooter: true });
  });

  test("more than two hours before sunset there is no line", async ({ page }) => {
    await openAt(page, AFTERNOON("13:30"));
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  test("after sunset there is no line", async ({ page }) => {
    await openAt(page, AFTERNOON("16:10"));
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  test("the line appears, counts down and goes as the minutes pass", async ({ page }) => {
    await openAt(page, AFTERNOON("13:50"), { install: true });
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
    await page.clock.runFor(30 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 1 hour 30 minutes of light left.");
    await page.clock.runFor(60 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 30 minutes of light left.");
    await page.clock.runFor(35 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: Nearby sunset line${theme === "dark" ? " (dark)" : ""}`, async ({ page }) => {
      await openAt(page, AFTERNOON("14:32"), { theme });
      const line = page.locator(SUNSET_LINE);
      await expect(line).toBeVisible();
      if (theme === "dark") await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
      await waitForUiToSettle(page);
      await expect(line).toHaveScreenshot(`nearby-sunset-line${theme === "dark" ? "-dark" : ""}.png`);
    });
  }
});
