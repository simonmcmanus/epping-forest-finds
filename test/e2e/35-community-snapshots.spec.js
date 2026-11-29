// @ts-check
// Visual snapshots of the Community screen and its sign-in states, so layout, wrapping and contrast are
// protected alongside the other app screens. Desktop and mobile, like the rest of the app snapshots; the
// baselines are written by CI (never by hand). Everything the screen shows is mocked, so nothing here depends on time or
// on the network.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const PLACE = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);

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

// Every Nearby row clue state, shown as the clue's own row so the name, the clue and the row layout all show.
test.describe("Nearby row clue snapshots", () => {
  const treeKey = `tree:${FIXTURE_TREE.recordNumber}`;
  const mine = (status) => ({ id: "a", status, ts: Date.now() });

  async function standAt(page, lat, lon) {
    await page.evaluate(({ lat, lon }) => {
      state.userLocation = { latitude: lat, longitude: lon, accuracy: 5, isDefault: false };
      state.overviewFilters = [];
      selectOverview();
    }, { lat, lon });
  }

  async function openRow(page, { local = {}, entries = {}, place = false }) {
    await page.addInitScript((local) => {
      if (localStorage.getItem("seeded-clue")) return;
      localStorage.setItem("seeded-clue", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, local);
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries })));
    await setup(page, "/nearby");
    if (place) {
      await standAt(page, PLACE.lat, PLACE.lon);
      return page.locator(`.nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);
    }
    const at = await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      return { lat: Number(tree.latitude), lon: Number(tree.longitude) };
    }, FIXTURE_TREE.recordNumber);
    await standAt(page, at.lat, at.lon);
    return page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`);
  }

  async function shoot(page, row, name, expected) {
    await expect(row).toBeVisible();
    if (expected) await expect(row.locator(".nearest-community-slot")).toContainText(expected);
    await waitForUiToSettle(page);
    await expect(row).toHaveScreenshot(name);
  }

  test("snapshot: Nearby clue, you verified a tree", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") } });
    await shoot(page, row, "nearby-clue-you-verified.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you reported a problem", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("NOT_HERE") } });
    await shoot(page, row, "nearby-clue-you-problem.png", "Problem reported by you");
  });

  test("snapshot: Nearby clue, others verified a tree", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "verified", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-verified.png", "Verified by 3 people");
  });

  test("snapshot: Nearby clue, others reported a problem", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "questioned", st: "NOT_HERE", n: 2, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-problem.png", "Problem reported by 2 people");
  });

  test("snapshot: Nearby clue, you and others", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") }, entries: { [treeKey]: { s: "verified", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-you-and-others.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you confirmed a place", async ({ page }) => {
    const row = await openRow(page, { local: { [`place:id:${PLACE.id}`]: mine("OPEN_CONFIRMED") }, place: true });
    await shoot(page, row, "nearby-clue-place-confirmed.png", "Verified by you");
  });

  test("snapshot: Nearby clue, no report", async ({ page }) => {
    const row = await openRow(page, {});
    await shoot(page, row, "nearby-clue-none.png");
  });
});
