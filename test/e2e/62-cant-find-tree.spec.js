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

// The page's clock, moved on by hand so a three-minute search takes no real time. Long timers (the app's
// own three-minute one) are held back and run by wait() once the moved-on clock reaches them.
async function installClock(page) {
  await page.evaluate(() => {
    const realNow = Date.now.bind(Date);
    const realSet = window.setTimeout.bind(window);
    const realClear = window.clearTimeout.bind(window);
    window.__skew = 0;
    window.__held = new Map();
    let next = 1e9;
    Date.now = () => realNow() + window.__skew;
    window.setTimeout = (fn, delay, ...args) => {
      if (!(delay >= 30000)) return realSet(fn, delay, ...args);
      next += 1;
      window.__held.set(next, { fn: () => fn(...args), due: Date.now() + delay });
      return next;
    };
    window.clearTimeout = (id) => { if (window.__held.has(id)) window.__held.delete(id); else realClear(id); };
    window.__runDue = () => {
      for (const [id, t] of [...window.__held]) {
        if (t.due <= Date.now()) { window.__held.delete(id); t.fn(); }
      }
    };
  });
}

async function wait(page, ms) {
  await page.evaluate((by) => { window.__skew += by; window.__runDue(); }, ms);
}

// A fix `metres` due north of the open tree, taken up by the app before this returns.
async function fixAt(page, context, metres, accuracy = 5) {
  const before = await page.evaluate(() => (state.rawUserLocation && state.rawUserLocation.receivedAt) || 0);
  const spot = await page.evaluate(({ m, a }) => ({
    latitude: state.selected.item.latitude + m / 111320,
    longitude: state.selected.item.longitude,
    accuracy: a,
  }), { m: metres, a: accuracy });
  await context.setGeolocation(spot);
  await page.waitForFunction(({ s, b }) => state.rawUserLocation && state.rawUserLocation.receivedAt !== b && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, { s: spot, b: before });
}

// Fixes every 50 s (inside the gap allowed between fixes) for `count` steps, 28 to 32 m out.
async function stayNear(page, context, count, accuracy = 5) {
  for (let i = 0; i < count; i += 1) {
    await wait(page, 50 * 1000);
    await fixAt(page, context, 28 + (i % 5), accuracy);
  }
}

// Two animation frames after the last fix, so "no card" is judged once the app has had its turn.
async function settle(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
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
    await stayNear(page, context, 3);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 1);

    const prompt = page.locator(PROMPT);
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole("heading", { name: "Can't find this tree?" })).toBeVisible();
    await expect(prompt).toContainText("Your report counts for points within 10 m of the tree.");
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
    const sendLine = check.getByText("Tap No tree to send your report.");
    await expect(sendLine).toBeVisible();
    expect(posted).toHaveLength(0);

    await noTree.click();
    await expect.poll(() => posted.length).toBe(1);
    await expect(sendLine).toHaveCount(0);
    expect(posted[0]).toMatchObject({ kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "NOT_HERE" });
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("Keep looking hides the prompt for the rest of the session and keeps focus inside the tree detail", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await wait(page, 50 * 1000);
    await fixAt(page, context, 29);
    await stayNear(page, context, 3);
    await expect(page.locator(PROMPT)).toBeVisible();
    const keep = page.getByRole("button", { name: "Keep looking" });
    await keep.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(PROMPT)).toHaveCount(0);
    const focus = await page.evaluate(() => ({ body: document.activeElement === document.body, inDetail: Boolean(document.activeElement && document.activeElement.closest(".tree-detail")) }));
    expect(focus).toEqual({ body: false, inDetail: true });
    await wait(page, 5 * MINUTE);
    await fixAt(page, context, 27);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("walking out of the search area starts the three minutes again", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    await wait(page, 50 * 1000);
    await fixAt(page, context, 90);
    await wait(page, 30 * 1000);
    await fixAt(page, context, 30);
    await stayNear(page, context, 3);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 1);
    await expect(page.locator(PROMPT)).toBeVisible();
  });

  test("a gap with no fixes restarts the three minutes", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    await wait(page, 90 * 1000);
    await fixAt(page, context, 29);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 2);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 2);
    await expect(page.locator(PROMPT)).toBeVisible();
  });

  test("when fixes stop, the prompt is not shown on the timer alone", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    // Nothing arrives from here on; the app's own timer for the rest of the three minutes runs.
    await wait(page, 81 * 1000);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await wait(page, 5 * MINUTE);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("with fixes still coming every 50 seconds, the same walk does get the prompt at three minutes", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 2);
    await expect(page.locator(PROMPT)).toBeVisible();
  });

  test("the prompt arrives on its own timer when the last fix is recent", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    await wait(page, 25 * 1000);
    await fixAt(page, context, 29);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    // 125 s counted; the rest runs out 55 s later with no new fix, still inside the minute.
    await wait(page, 56 * 1000);
    await expect(page.locator(PROMPT)).toBeVisible();
  });

  test("fixes with poor accuracy do not start the search clock", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30, 120);
    await stayNear(page, context, 5, 120);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await fixAt(page, context, 30);
    await stayNear(page, context, 3);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 1);
    await expect(page.locator(PROMPT)).toBeVisible();
  });

  test("answering the check while the prompt shows clears the prompt at once", async ({ page, context }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 4);
    await expect(page.locator(PROMPT)).toBeVisible();
    await page.locator("#inspectorBody .community-verify").click();
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Report it missing" })).toHaveCount(0);
  });

  test("a tree that has already been checked on this device is not offered", async ({ page, context }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, TREE_HASH);
    await installClock(page);
    await page.evaluate((rn) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ [`tree:${rn}`]: { status: "VERIFIED", at: Date.now() } }));
    }, FIXTURE_TREE.recordNumber);
    await fixAt(page, context, 30);
    await stayNear(page, context, 5);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
  });

  test("the dwell on one tree does not carry over to another", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await installClock(page);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    // Pick a different tree and stand 30 m from it.
    await page.evaluate((rn) => {
      const other = state.trees.find((t) => String(t.recordNumber ?? t.id) !== rn);
      location.hash = `#tree=r${other.recordNumber}`;
    }, FIXTURE_TREE.recordNumber);
    await page.waitForFunction((rn) => state.selected && state.selected.type === "tree" && String(state.selected.item.recordNumber) !== rn, FIXTURE_TREE.recordNumber);
    await fixAt(page, context, 30);
    await stayNear(page, context, 2);
    await settle(page);
    await expect(page.locator(PROMPT)).toHaveCount(0);
    await stayNear(page, context, 2);
    await expect(page.locator(PROMPT)).toBeVisible();
  });
});
