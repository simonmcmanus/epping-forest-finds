/**
 * The foot of a walk's screen: other walks nearby (nearest first, never this walk) and a "Show all walks" link back to the
 * walks list. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const WALK = "golden-hill-trail";

async function openWalk(page) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${WALK}`);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await expect(page.locator(".walk-detail")).toBeVisible();
}

test.describe("walk screen: other walks and the way back to the list", () => {
  test("the walk ends with other walks nearby, never this walk, and then a Show all walks link", async ({ page }) => {
    await openWalk(page);
    const section = page.locator(".walk-detail .walk-other-walks");
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByRole("heading", { name: "Other walks nearby" })).toBeVisible();
    const cards = section.locator(".walk-card");
    expect(await cards.count()).toBeGreaterThan(0);
    expect(await cards.count()).toBeLessThanOrEqual(3);
    await expect(section.locator(`.walk-card[data-walk-id="${WALK}"]`)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Show all walks" })).toBeVisible();
    const order = await page.evaluate(() => {
      const detail = document.querySelector(".walk-detail");
      const other = detail.querySelector(".walk-other-walks");
      const link = detail.querySelector("[data-all-walks]");
      return { linkAfterList: Boolean(other.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING), lastIsLink: detail.lastElementChild === link.closest(".list-cta") };
    });
    expect(order.linkAfterList, "the link comes after the list").toBe(true);
    expect(order.lastIsLink, "the link is the very bottom of the walk").toBe(true);
  });

  test("tapping another walk nearby opens that walk", async ({ page }) => {
    await openWalk(page);
    const first = page.locator(".walk-detail .walk-other-walks .walk-card").first();
    const id = await first.getAttribute("data-walk-id");
    await first.scrollIntoViewIfNeeded();
    await first.click();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(new RegExp(`/walks/${id}`));
    await expect(page.locator(".walk-detail")).toBeVisible();
  });

  test("Show all walks opens the walks list", async ({ page }) => {
    await openWalk(page);
    const link = page.getByRole("link", { name: "Show all walks" });
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
  });

  test("snapshot: walk screen scrolled to Other walks nearby and Show all walks", async ({ page }) => {
    await openWalk(page);
    await page.getByRole("link", { name: "Show all walks" }).scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-other-walks.png");
  });
});
