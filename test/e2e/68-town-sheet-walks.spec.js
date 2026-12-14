/**
 * The in-app town context: /nearby?town=<slug> (the town sheet with the Walks chip), the walk cards and their progress
 * ring, the "Part of <Town>" and "On the <walk>" rows on a place, and the town picker.
 * spec/spec-data-rendering.md "Town sheet and Walks", spec/spec-marketing.md section 6.8.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const SHEET_TITLE = "#inspectorTitle";

async function open(page, urlPath, { progress = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (progress) {
    await page.addInitScript((value) => localStorage.setItem("ff-walk-progress-v1", JSON.stringify(value)), progress);
  }
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

async function openCarpenters(page) {
  await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
}

test.describe("town sheet and walks", () => {
  test("/nearby?town=loughton shows the town sheet with the Walks chip on and the walk cards", async ({ page }) => {
    await open(page, "/nearby?town=loughton");
    await expect(page.locator(SHEET_TITLE)).toHaveText("Loughton");
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("Walks starting here");
    await expect(page.locator('#inspectorBody .rail-ico[data-rail-key="walks"]')).toHaveClass(/is-on/);
    const titles = await page.locator("#inspectorBody .walk-card-title").allTextContents();
    expect(titles).toContain("Loughton pub crawl");
    expect(titles).not.toContain("Epping pub crawl");
    await expect(page.locator("#inspectorBody .walk-card-meta").first()).toHaveText(/^\d+ stops · [\d.]+ km · about (\d+ min|\d+ hr)/);
    await expect(page.locator("#inspectorBody .walk-progress-none").first()).toHaveText("Not started");
    await expect(page.getByRole("link", { name: "Town page" })).toHaveAttribute("href", "/towns/loughton/");
    await expect(page).toHaveURL(/\/nearby\?town=loughton$/);
  });

  test.describe("with a location", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });

  test("the town sheet opens at about half the screen, with the header, rail and first walk card in view, and grows when a filter is tapped", async ({ page }) => {
    for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
      await page.setViewportSize(size);
      await open(page, "/nearby?town=loughton");
      // The first-run location card makes the sheet shorter by design (34%); this is the sheet once it is out of the way.
      await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
      const sheet = page.locator("#inspector");
      await expect(sheet).toBeVisible();
      if (size.width > 760) continue;
      const fraction = async () => (await sheet.evaluate((el) => el.getBoundingClientRect().height)) / size.height;
      await expect.poll(fraction, `${size.width}x${size.height}: about half the screen`).toBeGreaterThan(0.4);
      expect(await fraction()).toBeLessThan(0.6);
      const within = async (locator) => {
        const box = await locator.boundingBox();
        const frame = await sheet.boundingBox();
        expect(box, "visible").not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(frame.y - 0.5);
        expect(box.y + Math.min(box.height, 24), "at least the top of it is inside the sheet").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
      };
      await within(page.locator(SHEET_TITLE));
      await within(page.locator("#inspectorBody .filter-rail"));
      await within(page.locator("#inspectorBody .walk-card").first());
      const before = await sheet.evaluate((el) => el.getBoundingClientRect().height);
      await page.locator('#inspectorBody .rail-ico[data-rail-key="food"]').click();
      await expect.poll(() => sheet.evaluate((el) => el.getBoundingClientRect().height), "tapping a filter grows the sheet").toBeGreaterThan(before + 20);
    }
  });
  });

  test("an unknown or malformed ?town= is ignored: ordinary Nearby", async ({ page }) => {
    for (const slug of ["atlantis", "../etc"]) {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page, `/nearby?town=${slug}`);
      await page.waitForFunction(() => loadedTowns());
      await waitForUiToSettle(page);
      await expect(page.locator(SHEET_TITLE)).toHaveText("Nearby");
      await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    }
  });

  test("a walk card's progress ring reads the stored progress", async ({ page }) => {
    await open(page, "/nearby?town=loughton", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    const card = page.locator('#inspectorBody .walk-card[data-walk-id="loughton-pub-crawl"]');
    await expect(card.locator(".walk-progress-text")).toHaveText("1/5");
    await expect(card.locator(".walk-progress-ring")).toHaveAttribute("aria-label", "1 of 5 stops reached");
  });

  test("a town with no walks says so and offers the town page and the picker", async ({ page }) => {
    await open(page, "/nearby?town=theydon-bois");
    await expect(page.locator("#inspectorBody .nearby-walks .empty")).toHaveText("No walks start in Theydon Bois yet.");
    await expect(page.getByRole("link", { name: "Theydon Bois town page" })).toHaveAttribute("href", "/towns/theydon-bois/");
    await expect(page.getByRole("button", { name: "Choose another town" })).toBeVisible();
  });

  test("a place inside a town links to the town page, and a walk stop links to its walk", async ({ page }) => {
    await open(page, "/nearby?town=loughton");
    await openCarpenters(page);
    await expect(page.locator(".place-part-of")).toContainText("Part of");
    await expect(page.locator(".place-part-of")).toContainText("Loughton");
    await expect(page.locator(".place-part-of")).toHaveAttribute("href", "/towns/loughton/");
    await expect(page.locator(".place-walk-row")).toContainText("On the Loughton pub crawl");
    await expect(page.locator(".place-walk-row")).toContainText(/Stop 4 of 5/);
    await expect(page.locator(".place-detail").getByRole("button", { name: /^(save|bookmark|favourite)/i })).toHaveCount(0);
    await Promise.all([page.waitForURL("**/towns/loughton/"), page.locator(".place-part-of").click()]);
  });

  test("the town picker selects a town, updates the address and returns focus", async ({ page }) => {
    await open(page, "/nearby?town=loughton");
    const opener = page.locator("#inspectorTitle .town-sheet-name");
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Choose a town" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.click();
    await dialog.locator(".town-picker-chip", { hasText: "Epping" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(SHEET_TITLE)).toHaveText("Epping");
    await expect(page).toHaveURL(/\/nearby\?town=epping$/);
    await expect(page.locator("#inspectorBody .walk-card-title")).toContainText(["Epping pub crawl"]);
  });

  test("snapshot: app on load with a town, Loughton walks", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby?town=loughton");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-sheet-loughton-walks.png");
  });

  test("snapshot: walks list with progress, Loughton", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby?town=loughton", { progress: { "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
    await expect(page.locator(".walk-progress-ring")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-progress-loughton.png");
  });

  test("snapshot: walks list empty, Theydon Bois", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby?town=theydon-bois");
    await expect(page.locator("#inspectorBody .nearby-walks .empty")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-list-empty-theydon-bois.png");
  });

  test("snapshot: town picker", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby?town=loughton");
    await page.locator("#inspectorTitle .town-sheet-name").click();
    await expect(page.getByRole("dialog", { name: "Choose a town" })).toBeVisible();
    await expect(page).toHaveScreenshot("town-picker.png");
  });

  test("snapshot: place screen, part of town and on a walk", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby?town=loughton");
    await openCarpenters(page);
    await expect(page.locator(".place-part-of")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-screen-part-of-loughton.png");
  });
});
