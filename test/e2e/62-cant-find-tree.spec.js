// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay";
const REPORT_URL = "**/api/community/report";
const TREE_HASH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const PROMPT = "#inspectorBody .community-missing";
const MINUTE = 60 * 1000;

test.beforeEach(async ({ page }) => {
  await page.route(OVERLAY_URL, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
});

// The page's clock, moved on by hand so a three-minute search takes no real time.
async function installClock(page) {
  await page.evaluate(() => {
    const realNow = Date.now.bind(Date);
    window.__skew = 0;
    Date.now = () => realNow() + window.__skew;
  });
}

async function wait(page, ms) {
  await page.evaluate((by) => { window.__skew += by; }, ms);
}

// A fix `metres` due north of the open tree, taken up by the app before this returns.
async function fixAt(page, context, metres) {
  const spot = await page.evaluate((m) => ({
    latitude: state.selected.item.latitude + m / 111320,
    longitude: state.selected.item.longitude,
    accuracy: 5,
  }), metres);
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, spot);
}

test.describe("Can't find this tree", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 5 }, permissions: ["geolocation"], viewport: { width: 390, height: 844 } });

  test("after three minutes looking near the tree, the walker is offered a missing report that pre-selects No tree", async ({ page, context }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, TREE_HASH);
    await installClock(page);

    await fixAt(page, context, 30);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await wait(page, 2 * MINUTE);
    await fixAt(page, context, 31);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await wait(page, 70 * 1000);
    await fixAt(page, context, 29);

    const prompt = page.locator(PROMPT);
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole("heading", { name: "Can't find this tree?" })).toBeVisible();
    // It is announced politely and does not take focus.
    await expect(page.locator("#inspectorBody .community-missing-slot")).toHaveAttribute("aria-live", "polite");
    expect(await page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest(".community-missing")))).toBe(false);
    const missing = prompt.getByRole("button", { name: "Report it missing" });
    const keep = prompt.getByRole("button", { name: "Keep looking" });
    expect((await missing.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect((await keep.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Nothing is sent just by asking.
    expect(posted).toHaveLength(0);

    await missing.click();
    const check = page.locator("#inspectorBody .community-check");
    const noTree = check.locator("[data-action='community-report'][data-status='NOT_HERE']");
    await expect(noTree).toBeVisible();
    await expect(noTree).toHaveClass(/is-chosen/);
    await expect(check.locator(".community-range")).toContainText(/points from this check/);
    expect(posted).toHaveLength(0);

    await noTree.click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "NOT_HERE" });
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("Keep looking hides the prompt for the rest of the session", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await wait(page, 3 * MINUTE + 5000);
    await fixAt(page, context, 28);
    await expect(page.locator(PROMPT)).toBeVisible();
    await page.getByRole("button", { name: "Keep looking" }).click();
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await wait(page, 5 * MINUTE);
    await fixAt(page, context, 27);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("walking out of the search area starts the three minutes again", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await wait(page, 2 * MINUTE);
    await fixAt(page, context, 90);
    await wait(page, MINUTE);
    await fixAt(page, context, 30);
    await wait(page, 2 * MINUTE);
    await fixAt(page, context, 30);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("a tree that has already been checked on this device is not offered", async ({ page, context }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, TREE_HASH);
    await installClock(page);
    await page.evaluate((rn) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ [`tree:${rn}`]: { status: "VERIFIED", at: Date.now() } }));
    }, FIXTURE_TREE.recordNumber);
    await fixAt(page, context, 30);
    await wait(page, 4 * MINUTE);
    await fixAt(page, context, 30);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("the dwell on one tree does not carry over to another", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await wait(page, 2 * MINUTE);
    await fixAt(page, context, 30);
    // Pick a different tree and stand 30 m from it.
    await page.evaluate((rn) => {
      const other = state.trees.find((t) => String(t.recordNumber ?? t.id) !== rn);
      location.hash = `#tree=r${other.recordNumber}`;
    }, FIXTURE_TREE.recordNumber);
    await page.waitForFunction((rn) => state.selected && state.selected.type === "tree" && String(state.selected.item.recordNumber) !== rn, FIXTURE_TREE.recordNumber);
    await wait(page, 2 * MINUTE);
    await fixAt(page, context, 30);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });
});
