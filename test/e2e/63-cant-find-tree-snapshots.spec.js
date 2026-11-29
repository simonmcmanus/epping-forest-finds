// @ts-check
// Visual snapshots of the two states the "Can't find this tree?" search adds to the tree detail: the
// prompt after three minutes near the tree, and the tree check after "Report it missing" with No tree
// pre-selected. Desktop and mobile; baselines are written by CI (never by hand). The three-minute search
// is walked with the page clock moved on by hand (as in spec 62), and both endpoints are mocked.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay";
const REPORT_URL = "**/api/community/report";
const TREE_HASH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const PROMPT = "#inspectorBody .community-missing";
const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

test.beforeEach(async ({ page }) => {
  await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
});

// The page's clock, moved on by hand; the app's own long (three-minute) timer is held and run by wait().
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

async function stayNear(page, context, count) {
  for (let i = 0; i < count; i += 1) {
    await wait(page, 50 * 1000);
    await fixAt(page, context, 28 + (i % 5));
  }
}

// The veteran-tree nudge can sit over the sheet during the walk; close it by hand and require it gone.
async function dismissNudge(page) {
  const nudge = page.locator("#communityNudge");
  if (await nudge.count()) await nudge.locator(".community-nudge-close").click();
  await expect(nudge).toHaveCount(0);
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

async function walkToPrompt(page, context) {
  await setup(page, TREE_HASH);
  await installClock(page);
  await fixAt(page, context, 30);
  await stayNear(page, context, 4);
  const prompt = page.locator(PROMPT);
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole("heading", { name: "Can't find this tree?" })).toBeVisible();
  return prompt;
}

test.describe("Can't find this tree snapshots", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 5 }, permissions: ["geolocation"] });

  test("snapshot: tree detail, can't-find prompt", async ({ page, context }) => {
    await walkToPrompt(page, context);
    await dismissNudge(page);
    await settle(page);
    await expect(page).toHaveScreenshot("cant-find-tree-prompt.png", { fullPage: false });
  });

  test("snapshot: tree check, No tree pre-selected", async ({ page, context }) => {
    const prompt = await walkToPrompt(page, context);
    await prompt.getByRole("button", { name: "Report it missing" }).click();
    const check = page.locator("#inspectorBody .community-check");
    await expect(check.locator(".community-preselect-note")).toBeVisible();
    await expect(check.getByText("Tap No tree to send your report.")).toBeVisible();
    await expect(check.locator("[data-action='community-report'][data-status='NOT_HERE']")).toHaveClass(/is-chosen/);
    await expect(check).not.toHaveClass(/community-highlight/);
    await dismissNudge(page);
    // The send line sits below the choices; bring it into the frame so the screenshot shows it.
    await check.locator(".community-preselect-note").scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("cant-find-tree-no-tree-preselected.png", { fullPage: false });
  });
});
