/**
 * The Veteran tree walk at High Beach: its stops are real register trees, shown by tag number, each opening the tree's own page
 * and paying one coin once its tree is verified. spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");
const WALKS = require("../../data/walks.json").walks;

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const WALK = WALKS.find((walk) => walk.id === "pollard-trees-trail");
const TREES = WALK.stops.filter((stop) => stop.tree);
// Tag 4951, the third widest tagged beech.
const BEECH_INDEX = WALK.stops.findIndex((stop) => stop.tree === 21070);
const BEECH = WALK.stops[BEECH_INDEX];

async function openWalkPage(page, hash = "") {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${WALK.id}${hash}`);
  await page.waitForFunction(() => loadedWalks() && state.trees.length);
  await waitForUiToSettle(page);
}

const panel = (page) => page.locator(".walk-stop-panel");

test("the veteran tree walk lists each tree once by its tag, with one coin to earn for each", async ({ page }) => {
  await openWalkPage(page);
  await expect(page.locator("#inspectorTitle")).toHaveText("Veteran tree walk");
  const rows = page.locator(".walk-stops-section .walk-stop-row");
  await expect(rows).toHaveCount(WALK.stops.length);
  await expect(rows.locator(".walk-stop-name")).toHaveText(WALK.stops.map((stop) => stop.name));
  await expect(rows.locator(".walk-checkpoint-reward")).toHaveCount(TREES.length);
  await expect(page.locator(".walk-stats .walk-coins-badge")).toContainText(`+${TREES.length}`);
  await expect(page.locator(".walk-checkpoints")).toHaveCount(0);
});

test("a tree stop opens that tree's page, and Back returns to the stop", async ({ page }) => {
  await openWalkPage(page);
  await page.locator(`[data-walk-stop="${BEECH_INDEX}"]`).click();
  await expect(panel(page).locator(".walk-stop-title")).toHaveText(BEECH.name);
  await expect(panel(page).locator(".walk-fact")).toContainText("third widest tagged beech");
  await panel(page).getByRole("link", { name: /Open this tree/ }).click();
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await expect(page.locator("#inspectorBody .tree-detail")).toContainText("4951");
  await page.goBack();
  await expect(panel(page).locator(".walk-stop-title")).toHaveText(BEECH.name);
});

test.describe("standing at a tree stop", () => {
  test.use({ geolocation: { latitude: BEECH.lat, longitude: BEECH.lon, accuracy: 5 }, permissions: ["geolocation"] });

  test("checking in pays nothing; verifying the tree earns its one coin", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await panel(page).getByRole("button", { name: /I'm here/ }).click();
    await expect(panel(page).locator("[data-walk-next]")).toBeVisible();
    await expect(panel(page).getByRole("img", { name: "Coin earned" })).toHaveCount(0);
    await panel(page).locator('[data-community-target^="tree:"] .community-verify').click();
    await expect(panel(page).locator(".walk-stop-head").getByRole("img", { name: "Coin earned" })).toBeVisible();
    await page.locator("[data-walk-end]").click();
    await expect(page.locator(".walk-stats .walk-coins-badge")).toContainText(`1 of ${TREES.length}`);
  });

  test("snapshot: veteran tree walk, a tree stop with its Verify card", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await expect(panel(page).locator(".community-verify")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: /I'm here/ })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-tree-stop-near.png");
  });
});

test("snapshot: veteran tree walk, a tree stop whose coin is earned", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-community-local-v1", JSON.stringify({ [`tree:${BEECH.tree}`]: { id: "r1", status: "VERIFIED", ts: 1 } })]);
  await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
  await expect(panel(page).locator(".walk-stop-head").getByRole("img", { name: "Coin earned" })).toBeVisible();
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("walk-tree-stop-coin-earned.png");
});

test("snapshot: veteran tree walk, the walk page", async ({ page }) => {
  await openWalkPage(page);
  await expect(page.locator(".walk-stops-section .walk-checkpoint-reward")).toHaveCount(TREES.length);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("walk-veteran-trees.png");
});
