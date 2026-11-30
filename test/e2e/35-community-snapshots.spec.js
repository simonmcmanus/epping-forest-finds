// @ts-check
// Visual snapshots of the Community screen and its sign-in states, so layout, wrapping and contrast are
// protected alongside the other app screens. Desktop and mobile, like the rest of the app snapshots; the
// baselines are written by CI (never by hand). Everything the screen shows is mocked, so nothing here depends on time or
// on the network.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const OVERLAY_ENTRIES = "**/api/community/overlay";
const ME_URL = "**/api/auth/me";
const LINK_URL = "**/api/auth/link";
const MINE_URL = /\/api\/community\/overlay\?me=/;
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const SCORE = { points: 7, reports: 4, verified: 4, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };

async function mockCommunity(page, { me, link = { status: 200, body: { ok: true } }, reports = [] }) {
  await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(ME_URL, (route) => route.fulfill(json(me)));
  await page.route(LINK_URL, (route) => route.fulfill(json(link.body, link.status)));
  await page.route(MINE_URL, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill(url.searchParams.get("list") ? json({ generatedAt: 1, reports }) : json(SCORE));
  });
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("Community screen snapshots", () => {
  test("snapshot: community screen, signed out", async ({ page }) => {
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
    // Reports sit in a disclosure that starts collapsed, so its summary row is what shows.
    await expect(page.locator("#communityReportsDetails > summary")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-out.png", { fullPage: false });
  });

  test("snapshot: community screen, signed in with history from other devices", async ({ page }) => {
    await mockCommunity(page, {
      me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" },
      reports: [
        { id: "snap-report-0001", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 3000, outcome: "confirmed" },
        { id: "snap-report-0002", kind: "tree", target: null, tagNumber: "T-4242", status: "NEW_TREE", ts: 2000, lat: 51.66, lon: 0.04, outcome: "pending" },
        { id: "snap-report-0003", kind: "place", target: "place:id:node/77", status: "CLOSED", ts: 1000, outcome: "confirmed" },
      ],
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Signed in as Sam Walker");
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await expect(page.locator(".community-rank-points")).toContainText("7 points");
    await page.locator(".community-stats").scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-history.png", { fullPage: false });
  });

  test("snapshot: community screen, device already linked to another account", async ({ page }) => {
    await mockCommunity(page, {
      me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" },
      link: { status: 409, body: { error: "This device is already linked to another account." } },
    });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("already linked to another account");
    await settle(page);
    await expect(page).toHaveScreenshot("community-link-conflict.png", { fullPage: false });
  });
});

test.describe("Tree check snapshots after a close verify", () => {
  const REPORT_URL = "**/api/community/report";
  const POSITION_URL = "**/api/community/position";

  // The same near-tree setup as the verification spec: put the person on the fixture tree with a given fix accuracy.
  async function verifyBesideTree(page, accuracy) {
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(POSITION_URL, (route) => route.fulfill(json({ ok: true })));
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate(([rn, acc]) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      state.userLocation = { latitude: tree.lat ?? tree.latitude, longitude: tree.lon ?? tree.longitude, accuracy: acc, isDefault: false };
    }, [FIXTURE_TREE.recordNumber, accuracy]);
    await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
  }

  test("snapshot: tree check, verify question after a close verify", async ({ page }) => {
    await verifyBesideTree(page, 5);
    await expect(page.locator(".community-position")).toContainText("Are you as close to this tree as you can get?");
    await expect(page.locator("[data-action='community-position-yes']")).toBeVisible();
    await expect(page.locator("[data-action='community-position-no']")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("community-tree-question.png", { fullPage: false });
  });

  test("snapshot: tree check, thanks after saying yes", async ({ page }) => {
    await verifyBesideTree(page, 5);
    await page.click("[data-action='community-position-yes']");
    await expect(page.locator(".community-position")).toContainText("Thanks, noted.");
    await settle(page);
    await expect(page).toHaveScreenshot("community-tree-thanks.png", { fullPage: false });
  });

  test("snapshot: tree check, poor fix note after saying yes", async ({ page }) => {
    await verifyBesideTree(page, 5);
    await page.evaluate(() => { state.userLocation = { ...state.userLocation, accuracy: 45 }; });
    await page.click("[data-action='community-position-yes']");
    await expect(page.locator(".community-position-status")).toContainText("You're not close enough, or the signal is weak.");
    await settle(page);
    await expect(page).toHaveScreenshot("community-tree-poor-fix.png", { fullPage: false });
  });
});
