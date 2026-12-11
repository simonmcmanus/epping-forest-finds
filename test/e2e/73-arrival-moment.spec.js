// Walking to a selected tree or place is rewarded: "You've found it" appears once the real fix is within
// reach (a tree's 10m, the same reach as verifying it), "You're here" when the walker was already standing
// there, and it stays through GPS wobble. The check card stops saying "you're near" under it and, before
// arrival, says what the check is worth rather than "0 stars". A tree old enough carries one line of history
// (spec/spec-data-rendering.md, "Tree Details" and "Selection & Highlight").
// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay";
const TREE_HASH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const TREE_SPOT = { latitude: 51.6437884, longitude: 0.0236671 };
const LINE = "#inspectorBody .arrival-line";
const FAR_FIX = { latitude: TREE_SPOT.latitude + 150 / 111320, longitude: TREE_SPOT.longitude, accuracy: 5 };

test.beforeEach(async ({ page }) => {
  await page.route(OVERLAY_URL, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { "tree:17338": { s: "confirmed", n: 2, t: 1 } } }) }));
  await page.route("**/api/community/report", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
});

// Puts the walker `metres` due north of the tree and waits for the app to take the fix.
async function walkTo(page, context, metres, accuracy = 5) {
  const spot = { latitude: TREE_SPOT.latitude + metres / 111320, longitude: TREE_SPOT.longitude, accuracy };
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
}

test.describe("walking up to a selected tree", () => {
  test.use({ geolocation: FAR_FIX, permissions: ["geolocation"] });

  test("walking to a selected tree shows 'You've found it' once you are within 10m", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator(LINE)).toBeHidden();
    await walkTo(page, context, 12);
    await expect(page.locator(LINE)).toBeHidden();
    await walkTo(page, context, 6);
    await expect(page.locator(LINE)).toHaveText("You've found it");
    await expect(page.locator(LINE)).toHaveAttribute("role", "status");
    await expect(page.locator(LINE)).toHaveAttribute("aria-live", "polite");
  });

  test("the check card is ready to verify at that moment without repeating 'you're near' beneath the line", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "approaching");
    await walkTo(page, context, 6);
    await expect(page.locator(LINE)).toHaveText("You've found it");
    await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "near");
    await expect(page.locator("#inspectorBody .community-range")).not.toContainText(/within 10m of this tree|Within 10m/);
    await expect(page.locator("#inspectorBody .community-verify:visible")).toBeVisible();
  });

  test("the line stays through GPS wobble and goes once you walk well away", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await walkTo(page, context, 6);
    await expect(page.locator(LINE)).toHaveText("You've found it");
    await walkTo(page, context, 13);
    await expect(page.locator(LINE)).toHaveText("You've found it");
    await walkTo(page, context, 20);
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("a tree you are still far from says what the check is worth, never 0 stars", async ({ page }) => {
    await setup(page, TREE_HASH);
    const range = page.locator("#inspectorBody .community-range");
    await expect(range).toContainText("Worth 2 stars when you're within 10m");
    await expect(range).not.toContainText("0 stars");
    await expect(range).toContainText("Walk within 10m to verify");
  });

  test("snapshot: tree check card, far state says what arriving is worth", async ({ page }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator("#inspectorBody .community-range")).toContainText("Worth 2 stars when you're within 10m");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-check-far-worth.png", { fullPage: false });
  });

  test("snapshot: tree detail, you've found it", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await walkTo(page, context, 6);
    await expect(page.locator(LINE)).toHaveText("You've found it");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-found-it.png", { fullPage: false });
  });
});

test.describe("selecting a tree you already stand at", () => {
  test.use({ geolocation: { ...TREE_SPOT, accuracy: 5 }, permissions: ["geolocation"] });

  test("shows 'You're here'", async ({ page }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator(LINE)).toHaveText("You're here");
  });

  test("snapshot: tree detail, you're here", async ({ page }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator(LINE)).toHaveText("You're here");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-youre-here.png", { fullPage: false });
  });
});

test.describe("a tree old enough for a line of history", () => {
  test.use({ geolocation: undefined, permissions: [] });

  async function openOldTree(page) {
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await setup(page, TREE_HASH);
    await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 8 }, null, "Tree record"));
  }

  test("names the nearest event after it began growing", async ({ page }) => {
    await openOldTree(page);
    await expect(page.locator("#inspectorBody .tree-history")).toHaveText("Probably already growing when the Battle of Trafalgar was fought in 1805.");
  });

  test("a tree with no age estimate has no history line", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await setup(page, TREE_HASH);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("#inspectorBody .tree-history")).toHaveCount(0);
  });

  test("snapshot: tree detail, with a line of history", async ({ page }) => {
    await openOldTree(page);
    await expect(page.locator("#inspectorBody .tree-history")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-history-line.png", { fullPage: false });
  });
});
