/**
 * A walk stop shows its distance as the place screen does (distance, time, walking icon) beside the stop badge, shows what else its
 * data says (address, sources), a coin-earning checkpoint says so before it is reached, and a checkpoint ticks by itself within
 * 10 m with the reward animation (still, under reduced motion), once. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function open(page, context, path, { fix = null } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  if (fix) {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(fix);
  }
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
}

const STOP_FIX = { latitude: 51.6415, longitude: 0.078, accuracy: 10 };

test.describe("walk stop screen", () => {
  test("the distance sits beside the stop badge with the walking icon, like the place screen's chip", async ({ page, context }) => {
    await open(page, context, "/walks/save-the-forest", { fix: STOP_FIX });
    await page.waitForFunction(() => hasRealLocation());
    await page.locator("[data-walk-stop='1']").click();
    const chip = page.locator(".walk-stop-head .walk-stop-heading .walk-chip");
    await expect(chip).toBeVisible();
    await expect(chip.locator(".walk-icon")).toBeVisible();
    await expect(chip.locator(".walk-chip-values")).toHaveText(/\d.* · .*min/);
    const badge = await page.locator(".walk-stop-head .walk-stop-badge").boundingBox();
    const box = await chip.boundingBox();
    expect(box.x, "the chip is to the right of the badge").toBeGreaterThan(badge.x + badge.width - 1);
    expect(box.y, "and level with it, not on a row below").toBeLessThan(badge.y + badge.height);
  });

  test("a stop shows its address and sources when its data has them", async ({ page, context }) => {
    await open(page, context, "/walks/save-the-forest");
    await page.locator("[data-walk-stop='0']").click();
    await expect(page.locator(".walk-stop-panel .walk-stop-address")).toContainText("Lopping Hall");
    await expect(page.locator(".walk-stop-panel .sources-block a").first()).toHaveAttribute("href", /^https:\/\//);
  });

  test("snapshot: walk stop with the distance chip beside the badge", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, context, "/walks/save-the-forest", { fix: STOP_FIX });
    await page.waitForFunction(() => hasRealLocation());
    await page.locator("[data-walk-stop='0']").click();
    await expect(page.locator(".walk-stop-head .walk-chip .walk-icon")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-stop-distance-chip.png");
  });
});

test.describe("walk checkpoint coin and automatic tick", () => {
  async function openTree(page, context) {
    await open(page, context, "/walks/golden-hill-trail");
    await page.locator("[data-walk-checkpoint='4']").first().click();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await waitForUiToSettle(page);
  }
  const fixAt = (page, metresNorth) => page.evaluate((metres) => {
    const cp = checkpointsFor("golden-hill-trail", walkCheckpointsData).find((item) => item.order === 4);
    const lat = cp.lat + metres / 111320;
    state.rawUserLocation = { accuracy: 5, receivedAt: Date.now(), latitude: lat, longitude: cp.lon };
    tickOpenWalkCheckpoints(lat, cp.lon);
  }, metresNorth);

  for (const walkId of ["save-the-forest", "golden-hill-trail"]) {
    test(`in the stop list of ${walkId} the coin and +1 sit bare, with no chip background or border behind them`, async ({ page, context }) => {
      await open(page, context, `/walks/${walkId}`);
      const reward = page.locator(".walk-stop-row .walk-checkpoint-reward").first();
      await expect(reward).toBeVisible();
      await expect(reward).toContainText("+1");
      await expect(reward.getByRole("img", { name: "Coin pending" })).toBeVisible();
      const look = await reward.evaluate((el) => { const s = getComputedStyle(el); return { background: s.backgroundColor, borderWidth: parseFloat(s.borderTopWidth), borderStyle: s.borderTopStyle }; });
      expect(look.background, "no chip fill").toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
      expect(look.borderWidth === 0 || look.borderStyle === "none", "no chip border").toBe(true);
    });
  }

  test("a coin-earning checkpoint shows the coin it will earn before it is reached", async ({ page, context }) => {
    await openTree(page, context);
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward").getByRole("img", { name: "Coin pending" })).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel").getByRole("img", { name: "Coin earned" })).toHaveCount(0);
  });

  test("within 10 m the tick and its reward play by themselves; 15 m away nothing happens; and it does not fire twice", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, context);
    await fixAt(page, 15);
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-check")).toHaveCount(0);
    await fixAt(page, 8);
    const marker = page.locator(".walk-checkpoint-panel .walk-stop-badge");
    await expect(marker).toHaveClass(/is-just-reached/);
    await expect(marker.locator(".walk-stop-check")).toBeVisible();
    // Reaching the checkpoint pays nothing: the coin stays available until the tree is verified.
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toContainText("+1");
    await expect(page.getByRole("img", { name: "Coin earned" })).toHaveCount(0);
    await expect(marker).not.toHaveClass(/is-just-reached/, { timeout: 5000 }); // the celebration ends
    await fixAt(page, 3);
    await expect(marker, "the same checkpoint does not celebrate again").not.toHaveClass(/is-just-reached/);
    expect(await page.evaluate(() => (readWalkCheckpoints()["golden-hill-trail"] || []).filter((id) => id === "golden-hill-trail#4").length)).toBe(1);
  });

  test("under reduced motion the tick shows at once with no animation", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, context);
    await fixAt(page, 5);
    const check = page.locator(".walk-checkpoint-panel .walk-stop-badge .walk-stop-check");
    await expect(check).toBeVisible();
    expect(await check.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-reward-burst")).toBeHidden();
  });

  test("snapshot: checkpoint panel, a coin-earning tree before it is reached", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, context);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-coin-to-earn.png");
  });

  test("snapshot: checkpoint just reached, the tick celebration (motion reduced, so the settled state)", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, context);
    await fixAt(page, 4);
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-just-reached.png");
  });
});
