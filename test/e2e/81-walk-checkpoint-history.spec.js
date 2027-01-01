/**
 * A tree checkpoint on a walk is a place in the walk like a stop: opening one writes /walks/<id>#checkpoint-<order> with its own history
 * entry, so Back returns to the walk (not the Walks list), Forward reopens the tree, and a reload or shared link reopens it.
 * spec/spec.md "Walks beta", spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, tapCanvasPoint, waitForUiToSettle } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function openApp(page, urlPath) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedWalks() && typeof walkCheckpointsData !== "undefined");
  await waitForUiToSettle(page);
}

const treeRow = (page, number) => page.locator(".walk-stops-section .walk-stop-item").nth(number - 1).locator("[data-walk-checkpoint]");
const pathAndHash = (page) => page.evaluate(() => `${location.pathname}${location.hash}`);

test.describe("walk checkpoint history", () => {
  test("Nearby > Walks > a walk > a tree: Back returns to the walk, Forward to the tree, reload reopens it", async ({ page }) => {
    await openApp(page, "/nearby");
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
    await expect(page).toHaveURL(/\/walks$/);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .walk-card", { hasText: "Save the forest" }).first().click();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
    await page.waitForFunction(() => walkCheckpointsData);
    await waitForUiToSettle(page);
    await treeRow(page, 3).click();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest#checkpoint-\d+$/);
    const withTree = await pathAndHash(page);

    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
    await expect(page.locator(".walk-stops-section .walk-stop-row")).toHaveCount(5);
    await expect(page.locator(".walk-detail")).toBeVisible();

    await page.goForward();
    await waitForUiToSettle(page);
    expect(await pathAndHash(page)).toBe(withTree);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();

    await page.reload();
    // The walk and the tree show before boot ends, and a step tapped during boot replaces the reloaded entry instead of
    // adding one, so the next tap waits for boot to finish (as gotoAndWaitForMap does for a fresh load).
    await page.waitForFunction(() => typeof routerBooting !== "undefined" && routerBooting === false);
    await page.waitForFunction(() => loadedWalks() && walkCheckpointsData);
    await waitForUiToSettle(page);
    expect(await pathAndHash(page)).toBe(withTree);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();

    // The same walk's real stop already behaved this way: a stop after the tree is its own entry, Back goes to the tree.
    await page.locator(".walk-checkpoint-panel [data-walk-step='-1']").click();
    await expect(page).toHaveURL(/#stop-2$/);
    await page.goBack();
    await waitForUiToSettle(page);
    expect(await pathAndHash(page)).toBe(withTree);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();

    // Back past the tree and the walk reaches the Walks list.
    await page.goBack();
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks$/);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
  });

  test("the numbered tree pin on the map and the next arrow write the checkpoint hash", async ({ page }) => {
    await openApp(page, "/walks/save-the-forest");
    await page.waitForFunction(() => walkCheckpointsData);
    const point = await page.evaluate(() => {
      const walk = loadedWalkById("save-the-forest");
      const list = checkpointsFor(walk.id, walkCheckpointsData);
      const tree = list.find((cp) => walkJourneyOf(walk, list).some((item) => item.kind === "checkpoint" && item.cp === cp));
      const p = worldToScreen(projectLonLat(tree.lon, tree.lat));
      return { x: p.x, y: p.y };
    });
    await tapCanvasPoint(page, point);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest#checkpoint-\d+$/);
    const first = await pathAndHash(page);
    await page.locator(".walk-checkpoint-panel [data-walk-step='1']").click();
    await waitForUiToSettle(page);
    const second = await pathAndHash(page);
    expect(second).toMatch(/#checkpoint-\d+$/);
    expect(second).not.toBe(first);
    await page.goBack();
    await waitForUiToSettle(page);
    expect(await pathAndHash(page)).toBe(first);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
  });

  test("'All checkpoints' leaves the tree for the walk with its own entry, and Back returns to the tree", async ({ page }) => {
    await openApp(page, "/walks/golden-hill-trail");
    await page.waitForFunction(() => walkCheckpointsData);
    await waitForUiToSettle(page);
    await page.locator('[data-walk-checkpoint="4"]').first().click();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail#checkpoint-4$/);
    await page.locator(".walk-checkpoint-panel button", { hasText: "All checkpoints" }).first().click();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail$/);
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail#checkpoint-4$/);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail$/);
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
  });

  test("a shared link to a tree opens its panel", async ({ page }) => {
    await openApp(page, "/walks/golden-hill-trail#checkpoint-4");
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page).toHaveURL(/#checkpoint-4$/);
  });

  test("a stale tree number in the link is the walk itself", async ({ page }) => {
    await openApp(page, "/walks/golden-hill-trail#checkpoint-999");
    await expect(page.locator(".walk-detail")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail$/);
  });

  test("a trail walk's tree: Forward adds no extra history entry", async ({ page }) => {
    await openApp(page, "/walks/golden-hill-trail");
    await page.waitForFunction(() => walkCheckpointsData);
    await waitForUiToSettle(page);
    await page.locator('[data-walk-checkpoint="4"]').first().click();
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail#checkpoint-4$/);
    const length = await page.evaluate(() => history.length);
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail$/);
    await expect(page.locator(".walk-detail")).toBeVisible();
    await page.goForward();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail#checkpoint-4$/);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(length);
  });

  test("Back or Forward onto a tree the walk lacks drops the stale hash from the address bar", async ({ page }) => {
    await openApp(page, "/walks");
    await page.waitForFunction(() => walkCheckpointsData);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    // A history entry with a tree number the walk does not have, reached by Back from the Walks list (not a fresh load).
    await page.evaluate(() => {
      history.pushState(history.state, "", "/walks/golden-hill-trail#checkpoint-999");
      history.pushState(history.state, "", "/walks");
    });
    await page.goBack();
    await waitForUiToSettle(page);
    await expect(page.locator(".walk-detail")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel")).toHaveCount(0);
    await expect(page).toHaveURL(/\/walks\/golden-hill-trail$/);
  });
});
