// @ts-check
// Opening a veteran tree's page plays a short opening, once: growth rings draw out behind the species picture, the picture unfurls,
// the direction arrow swings like a compass needle onto its bearing, the cards rise in turn and a timeline of the landmarks the
// tree has probably lived through draws itself. A tree with no age estimate has no timeline.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const OLD_OAK = "r21527"; // girth recorded: old enough for dated landmarks
const NO_GIRTH_OAK = "r17338"; // no girth recorded, so no age estimate

// The opening's own animations still playing on the tree page and its header (the history badge's CSS ones are older and separate).
const running = (page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.constructor === Animation && a.playState === "running" && a.effect?.target?.closest?.("#inspectorTitleEmoji, #compassArrow, .tree-detail"))
  .map((a) => ({ target: a.effect.target.id || a.effect.target.getAttribute("class"), endsMs: a.effect.getComputedTiming().endTime })));

test.beforeEach(async ({ page }) => {
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("opening a tree plays a short opening once, and nothing loops or blocks taps", async ({ page }) => {
    await setup(page, "/nearby");
    await page.waitForFunction((key) => !!findTreeByHashKey(key), OLD_OAK);
    await page.evaluate((key) => { location.hash = `tree=${key}`; }, OLD_OAK);
    await expect(page.locator("#inspectorTitleEmoji .tree-rings")).toBeVisible();
    const started = await running(page);
    const targets = started.map((a) => a.target).join(" | ");
    expect(targets).toContain("inspectorTitleEmoji");
    expect(targets).toContain("tree-ring");
    expect(targets).toContain("tree-timeline-line");
    expect(targets).toContain("tree-summary");
    for (const animation of started) expect(animation.endsMs, `${animation.target} is short and does not loop`).toBeLessThanOrEqual(1700);
    // Mid-opening the Share control is already there to tap.
    await page.locator("#inspectorBody .tree-detail .detail-top-actions button").last().click({ trial: true });
    await expect.poll(() => running(page)).toEqual([]);
    // The same tree drawn again does not replay.
    await page.evaluate(() => showTreeDetails(state.selected.item, null, "Tree record"));
    expect(await running(page)).toEqual([]);
    // Leaving and coming back is a new opening.
    await page.evaluate(() => { location.hash = ""; });
    await expect(page.locator("#inspectorBody article.tree-detail")).toHaveCount(0);
    await page.evaluate((key) => { location.hash = `tree=${key}`; }, OLD_OAK);
    await expect.poll(async () => (await running(page)).length).toBeGreaterThan(0);
  });

  test.describe("with a location", () => {
    test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6228, longitude: 0.0300 } });

    test("the direction arrow swings like a compass needle and settles on the tree's bearing", async ({ page }) => {
      await setup(page, `/nearby#tree=${OLD_OAK}`);
      const arrow = page.locator("#compassArrow");
      await expect(arrow).toBeVisible();
      await expect.poll(() => arrow.evaluate((el) => el.getAnimations().some((a) => a.playState === "running" && a.effect.getKeyframes().some((frame) => "rotate" in frame)))).toBe(true);
      // The swing is an offset on top of the heading transform, so live heading updates still steer the arrow.
      await expect.poll(() => arrow.evaluate((el) => el.getAnimations().length)).toBe(0);
      expect(await arrow.evaluate((el) => getComputedStyle(el).rotate)).toBe("none");
      expect(await arrow.evaluate((el) => el.style.transform)).toMatch(/rotate/);
    });
  });
});

test("with reduced motion the finished page shows at once", async ({ page }) => {
  await setup(page, `/nearby#tree=${OLD_OAK}`);
  await expect(page.getByRole("heading", { name: /^Probably older than / })).toBeVisible();
  await expect(page.locator("#inspectorTitleEmoji .tree-rings")).toBeVisible();
  expect(await running(page)).toEqual([]);
});

test("snapshot: veteran tree with a timeline of landmarks", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, `/nearby#tree=${OLD_OAK}`);
  const timeline = page.locator("#inspectorBody .tree-timeline");
  await timeline.scrollIntoViewIfNeeded();
  await expect(timeline).toBeInViewport();
  await expect(page).toHaveScreenshot("tree-timeline.png");
});

test("snapshot: veteran tree with no age estimate has no timeline", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, `/nearby#tree=${NO_GIRTH_OAK}`);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await expect(page.locator("#inspectorBody .tree-timeline")).toHaveCount(0);
  await expect(page).toHaveScreenshot("tree-no-age-estimate.png");
});
