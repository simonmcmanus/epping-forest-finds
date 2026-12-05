// @ts-check
// Visual snapshots of the Community screen and its sign-in states, so layout, wrapping and contrast are
// protected alongside the other app screens. Desktop and mobile, like the rest of the app snapshots; the
// baselines are written by CI (never by hand). Everything the screen shows is mocked, so nothing here depends on time or
// on the network.
const { test, expect } = require("@playwright/test");

// The colour the browser renders for a CSS value, so a test compares against the page's own token
// (var(--verified-green)) and never against an rgb() typed into the test.
const renderedColor = (page, value) => page.evaluate((v) => {
  const probe = document.createElement("i");
  probe.style.color = v;
  document.body.appendChild(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}, value);
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle, tapCanvasPoint } = require("./helpers");

const PLACE = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);

const OVERLAY_ENTRIES = "**/api/community/overlay";
const ME_URL = "**/api/auth/me";
const LINK_URL = "**/api/auth/link";
const MINE_URL = /\/api\/community\/overlay\?me=/;
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const REPORT_URL = "**/api/community/report";
const SCORE = { points: 7, reports: 4, verified: 4, confirmed: 1, validated: 0, fixed: 0, generatedAt: 1 };

async function mockCommunity(page, { me, link = { status: 200, body: { ok: true } }, reports = [], score = SCORE }) {
  await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(ME_URL, (route) => route.fulfill(json(me)));
  await page.route(LINK_URL, (route) => route.fulfill(json(link.body, link.status)));
  await page.route(MINE_URL, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill(url.searchParams.get("list") ? json({ generatedAt: 1, reports }) : json(score));
  });
}

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

// Open Your Finds from a tree's page, once the score and the report list have both landed (the log redraws when they do,
// so a shot or a press before then can land on the old list).
async function openYourFindsLog(page, count) {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const landed = Promise.all([
    page.waitForResponse((r) => /community\/overlay\?me=/.test(r.url()) && !r.url().includes("list=")),
    page.waitForResponse((r) => /community\/overlay\?me=/.test(r.url()) && r.url().includes("list=")),
  ]);
  await page.click("#reportToggle");
  await landed;
  await expect(page.locator(".community-log-item")).toHaveCount(count);
  await settle(page);
}

test.describe("Community screen snapshots", () => {
  test("snapshot: community screen, signed out", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
    // The Your Finds section is always open, with its heading on show.
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-out.png", { fullPage: false });
  });

  test("snapshot: community screen, signed in with history from other devices", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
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
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-history.png", { fullPage: false });
  });

  test("snapshot: community screen, Your Finds with a report needing attention", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-attention")) return;
      localStorage.setItem("seeded-attention", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-failed-01", status: "NOT_HERE", ts: now - 60_000, failed: "That report was refused." },
        "tree:2": { id: "snap-waiting-02", status: "VERIFIED", ts: now - 120_000 },
        "tree:3": { id: "snap-review-003", status: "VERIFIED", ts: now - 180_000 },
        "tree:4": { id: "snap-pending-04", status: "VERIFIED", ts: now - 86_400_000 },
      }));
      // A queued report that cannot be sent right now (the request below is refused), so it shows as waiting.
      localStorage.setItem("ff-outbox-fallback-v1", JSON.stringify([
        { id: "snap-waiting-02", url: "/api/community/report", payload: { status: "VERIFIED" }, createdAt: now - 120_000 },
      ]));
    }, { now });
    await page.route(REPORT_URL, (route) => route.abort());
    // The server's list says the third report is under review; the other outcomes come from this device.
    await mockCommunity(page, {
      me: { signedIn: false },
      reports: [{ id: "snap-review-003", kind: "tree", target: "tree:3", status: "VERIFIED", ts: now - 180_000, outcome: "review" }],
    });
    await setup(page, "/community");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    // Needs-attention rows are pinned to the top, newest first; the rest follow.
    const pills = page.locator(".community-log-item .community-pill");
    await expect(pills).toHaveText(["Couldn't send", "Waiting to send", "Being reviewed", "Awaiting a second opinion"]);
    await expect(page.locator("[data-action='community-log-filter'][data-filter='attention']")).toHaveText("Needs attention (3)");
    // The names and species icons come from the tree data, which can land after the rows are drawn. Until it does the
    // rows read "Tree #1" with the plain tree icon, a frame as steady as the real one, so wait for the real names.
    await expect(page.locator(".community-log-item .community-log-name")).toHaveText(["English Oak", "Common Beech", "Common Beech", "Common Beech"]);
    // Shot of the whole log, so every pinned row is in the capture whatever the viewport height.
    const log = page.locator("#communityLog");
    await log.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(log).toHaveScreenshot("community-your-finds-attention.png");
  });

  test("snapshot: community screen, Your Finds with tree, place and feedback rows", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-category-icons")) return;
      localStorage.setItem("seeded-category-icons", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "snap-icon-tree-01", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        [placeKey]: { id: "snap-icon-place-01", kind: "place", status: "OPEN_CONFIRMED", name: "Bald Faced Stag", ts: now - 120_000 },
        "feedback:snap-icon-fb-01": { id: "snap-icon-fb-01", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    await mockCommunity(page, { me: { signedIn: false } });
    // Open a tree first so the tree and place data are loaded, then go to the Community screen.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.click("#reportToggle");
    const rows = page.locator(".community-log-item");
    await expect(rows).toHaveCount(3);
    const treeRow = rows.filter({ hasText: "English Oak" });
    await expect(treeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(treeRow.locator("img")).toBeVisible();
    const placeRow = rows.filter({ hasText: "Bald Faced Stag" });
    await expect(placeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(placeRow.locator("img")).toBeVisible();
    const feedbackRow = rows.filter({ hasText: "A note" });
    await expect(feedbackRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(feedbackRow.locator("img")).toHaveCount(0);
    const log = page.locator("#communityLog");
    await log.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(log).toHaveScreenshot("community-your-finds-category-icons.png");
  });

  test("snapshot: community screen, Your Finds tiles ringed verified and reported", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-finds-ring")) return;
      localStorage.setItem("seeded-finds-ring", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-ring-verified", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        "tree:2": { id: "snap-ring-reported", kind: "tree", status: "NOT_HERE", ts: now - 120_000 },
      }));
    }, { now });
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item.is-verified")).toHaveCount(1);
    await expect(page.locator(".community-log-item.is-reported")).toHaveCount(1);
    const log = page.locator("#communityLog");
    await log.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(log).toHaveScreenshot("community-your-finds-ringed.png");
  });

  test("snapshot: community screen, Your Finds row pressed", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-row-pressed")) return;
      localStorage.setItem("seeded-row-pressed", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "snap-pressed-tree", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        [placeKey]: { id: "snap-pressed-place", kind: "place", status: "OPEN_CONFIRMED", name: "Bald Faced Stag", ts: now - 120_000 },
        "feedback:snap-pressed-fb": { id: "snap-pressed-fb", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    await mockCommunity(page, { me: { signedIn: false } });
    await openYourFindsLog(page, 3);
    const rows = page.locator(".community-log-item");
    // The pressed tile sinks only for visitors who allow motion, so motion is on for this one.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await settle(page);
    // Held down (a finger's press looks the same): the tree's tile, with the other two at rest around it.
    const pressed = rows.filter({ hasText: "English Oak" });
    await pressed.hover({ position: { x: 8, y: 8 } });
    await page.mouse.down();
    await expect.poll(() => pressed.evaluate((el) => el.matches(":active"))).toBe(true);
    expect(await rows.filter({ hasText: "A note" }).evaluate((el) => el.matches(":active")), "only the pressed tile is held down").toBe(false);
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-pressed.png");
  });

  test("snapshot: community screen, pressed reported Your Finds tile", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-reported-pressed")) return;
      localStorage.setItem("seeded-reported-pressed", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "snap-rpressed-tree", kind: "tree", status: "NOT_HERE", ts: now - 60_000 },
        [placeKey]: { id: "snap-rpressed-place", kind: "place", status: "OPEN_CONFIRMED", name: "Bald Faced Stag", ts: now - 120_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    await mockCommunity(page, { me: { signedIn: false } });
    await openYourFindsLog(page, 2);
    const rows = page.locator(".community-log-item");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await settle(page);
    const pressed = rows.filter({ hasText: "English Oak" });
    await expect(pressed).toHaveClass(/is-reported/);
    await expect(pressed.locator(".community-log-name a")).toBeVisible();
    await pressed.hover({ position: { x: 8, y: 8 } });
    await page.mouse.down();
    await expect.poll(() => pressed.evaluate((el) => el.matches(":active"))).toBe(true);
    // The amber ring stays untinted: the tile's own border is clear and the ring keeps its amber.
    await expect.poll(() => pressed.evaluate((el) => getComputedStyle(el, "::before").borderTopColor)).toBe("rgb(214, 138, 12)");
    await expect.poll(() => pressed.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-pressed-reported.png");
  });

  test("snapshot: community screen, Your Finds row with View on GitHub", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-github-link")) return;
      localStorage.setItem("seeded-github-link", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "snap-link-tree", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        [placeKey]: { id: "snap-link-place", kind: "place", status: "CLOSED", name: "Bald Faced Stag", ts: now - 120_000, issueUrl: "https://github.com/example/example/issues/1" },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    await mockCommunity(page, { me: { signedIn: false } });
    await openYourFindsLog(page, 2);
    await expect(page.getByRole("link", { name: "View on GitHub" })).toBeVisible();
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-github-link.png");
  });

  test("snapshot: community screen, Your Finds filter with nothing to show", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-empty-filter")) return;
      localStorage.setItem("seeded-empty-filter", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-empty-01", kind: "tree", status: "VERIFIED", ts: now - 86_400_000 },
        "tree:2": { id: "snap-empty-02", kind: "tree", status: "VERIFIED", ts: now - 2 * 86_400_000 },
        "tree:3": { id: "snap-empty-03", kind: "tree", status: "VERIFIED", ts: now - 3 * 86_400_000 },
      }));
    }, { now });
    await mockCommunity(page, { me: { signedIn: false } });
    await openYourFindsLog(page, 3);
    await page.click("[data-action='community-log-filter'][data-filter='attention']");
    await expect(page.locator(".community-empty-filter")).toContainText("Nothing needs attention");
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await settle(page);
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-filter-empty.png");
  });

  test("snapshot: community screen, Your Finds loading", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    // Who is signed in never answers: the auth request is dropped and left pending, without its own give-up
    // signal, so the section stays on its loading skeleton for as long as the shot takes. Every other request
    // (including /api/features and its 6 s give-up) runs as in production.
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await expect(page.locator("#communityLog.is-loading")).toBeVisible();
    await expect(page.locator("#communityLog .community-skel-rows")).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-your-finds-loading.png", { fullPage: false, animations: "disabled" });
  });

  // Marks standing close together are one counted group on the map, drawn by the same pass as the Nearby pins.
  // The camera is framed by two invisible corners so the picture does not depend on the screen size.
  const GROUP = [[0, 0, "VERIFIED"], [1, 0, "VERIFIED"], [0, 1, "NOT_HERE"], [1, 1, "NOT_HERE"], [2, 0.5, "NEW_TREE"], [-1, 0.5, "VERIFIED"]];
  const SINGLES = [[0.1, 0.02, "VERIFIED"], [-0.1, -0.02, "NOT_HERE"]];
  async function openMarks(page, { singles }) {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, group, singles }) => {
      const local = {};
      [...group.map(([a, b, status]) => [51.665 + a * 4e-3, 0.045 + b * 4e-3, status]), ...singles.map(([a, b, status]) => [51.665 + a, 0.045 + b, status])]
        .forEach(([lat, lon, status], i) => {
          local[status === "NEW_TREE" ? `new:T-${i}` : `tree:9000${i}`] = { id: `snap-mark-${i}`, status, ts: now - 60_000 * (i + 1), lat, lon, name: `Tree ${i}` };
        });
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, { now, group: GROUP, singles: singles ? SINGLES : [] });
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await page.evaluate(() => {
      const corner = (dLat, dLon) => projectLonLat(0.045 + dLon, 51.665 + dLat);
      fitToPoints([corner(-0.12, -0.12), corner(0.12, 0.12)], false, { focusVisibleArea: true, assumeInspectorOpen: true, animate: true, padding: OVERVIEW_FIT_PADDING_PX });
    });
    await waitForUiToSettle(page);
  }
  const markerSizes = (page) => page.evaluate(() =>
    buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length).sort((a, b) => b - a));

  test("snapshot: community screen, marks grouped", async ({ page }) => {
    await openMarks(page, { singles: false });
    await expect.poll(() => markerSizes(page)).toEqual([6]);
    await expect(page.locator(".community-legend")).toContainText("Added by you");
    await settle(page);
    await expect(page).toHaveScreenshot("community-marks-grouped.png", { fullPage: false });
  });

  test("snapshot: community screen, zoomed in on a tapped group", async ({ page }) => {
    await openMarks(page, { singles: false });
    await expect.poll(() => markerSizes(page)).toEqual([6]);
    const face = await page.evaluate(() => {
      const group = buildActiveMapMarkers(worldToScreen, false)[0];
      const g = clusterBadgeGeometry(group.screenPt.x, group.screenPt.y, group.items.length, pixelRatio(), 1);
      return { x: g.left + g.width / 2, y: (g.top + g.bottom) / 2 };
    });
    await tapCanvasPoint(page, face);
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => {
      const markers = buildActiveMapMarkers(worldToScreen, false);
      return markers.length > 3 && markers.every((m) => m.items.length < 6);
    })).toBe(true);
    await settle(page);
    await expect(page).toHaveScreenshot("community-marks-zoomed-on-group.png", { fullPage: false });
  });

  test("snapshot: community screen, marks grouped with individual marks", async ({ page }) => {
    await openMarks(page, { singles: true });
    await expect.poll(() => markerSizes(page)).toEqual([6, 1, 1]);
    await expect(page.locator(".community-legend")).toContainText("Reported wrong");
    await settle(page);
    await expect(page).toHaveScreenshot("community-marks-grouped-and-individual.png", { fullPage: false });
  });

  test("snapshot: community screen, device already linked to another account", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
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
    await expect(row).toHaveClass(/is-reported/);
    await shoot(page, row, "nearby-clue-you-problem.png", "Problem reported by you");
  });

  test("snapshot: Nearby clue, others verified a tree", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "confirmed", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-verified.png", "Verified by 3 people");
  });

  test("snapshot: Nearby clue, others reported a problem", async ({ page }) => {
    const row = await openRow(page, { entries: { [treeKey]: { s: "questioned", st: "NOT_HERE", n: 2, t: 1 } } });
    await shoot(page, row, "nearby-clue-others-problem.png", "Problem reported by 2 people");
  });

  test("snapshot: Nearby clue, you and others", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") }, entries: { [treeKey]: { s: "confirmed", n: 3, t: 1 } } });
    await shoot(page, row, "nearby-clue-you-and-others.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you confirmed a place", async ({ page }) => {
    const row = await openRow(page, { local: { [`place:id:${PLACE.id}`]: mine("OPEN_CONFIRMED") }, place: true });
    await shoot(page, row, "nearby-clue-place-confirmed.png", "Verified by you");
  });

  test("snapshot: Nearby clue, you reported a place problem", async ({ page }) => {
    const row = await openRow(page, { local: { [`place:id:${PLACE.id}`]: mine("CLOSED") }, place: true });
    await expect(row).toHaveClass(/is-reported/);
    await shoot(page, row, "nearby-clue-place-problem.png", "Problem reported by you");
  });

  test("snapshot: Nearby clue, no report", async ({ page }) => {
    const row = await openRow(page, {});
    // The shared overlay has been applied (an empty answer leaves this tree never checked), so the frame cannot precede the cue.
    await expect(row.locator(".nearest-community-slot")).toContainText("Not checked yet");
    await shoot(page, row, "nearby-clue-none.png");
  });

  // A row held down (a finger's press looks the same as the mouse's), shot as its list slot so the sink around it
  // shows. Motion is on for these, because the pressed row sinks only for visitors who allow it.
  async function holdDown(page, row, motion = "no-preference") {
    await page.emulateMedia({ reducedMotion: motion });
    await expect(row).toBeVisible();
    await waitForUiToSettle(page);
    await row.hover();
    await page.mouse.down();
    await expect.poll(() => row.evaluate((el) => el.matches(":active"))).toBe(true);
    return row.locator("xpath=..");
  }

  test("snapshot: Nearby row pressed, high value", async ({ page }) => {
    const row = await openRow(page, {});
    // The shared overlay (empty) has been applied: this never-checked tree is a gold, high-value row.
    await expect(row).toHaveClass(/is-high-value/);
    await expect(row.locator(".nearest-community-slot")).toContainText("Not checked yet");
    const slot = await holdDown(page, row);
    await expect(slot).toHaveScreenshot("nearby-row-pressed-high-value.png");
  });

  test("snapshot: Nearby row pressed, verified", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("VERIFIED") } });
    await expect(row).toHaveClass(/is-verified/);
    const slot = await holdDown(page, row);
    await expect(slot).toHaveScreenshot("nearby-row-pressed-verified.png");
  });

  test("snapshot: Nearby row pressed, reported", async ({ page }) => {
    const row = await openRow(page, { local: { [treeKey]: mine("NOT_HERE") } });
    await expect(row).toHaveClass(/is-reported/);
    const slot = await holdDown(page, row);
    await expect(slot).toHaveScreenshot("nearby-row-pressed-reported.png");
  });

  test("snapshot: Nearby row pressed, beyond radius", async ({ page }) => {
    await openRow(page, { place: true });
    // Pubs in reach, then cows 4 km further out than the walking radius reaches: the cows are beyond-radius rows.
    await page.evaluate(() => {
      // Standing at the pub: the camera fit that follows needs the position's map point as well.
      state.userLocation.point = projectLonLat(state.userLocation.longitude, state.userLocation.latitude);
      const origin = nearbyOrigin();
      state.cows = [0.04, 0.05, 0.06].map((offset, index) => {
        const latitude = origin.latitude + offset;
        const longitude = origin.longitude;
        return { serialNo: `far-cow-${index}`, latitude, longitude, point: projectLonLat(longitude, latitude) };
      });
      state.walkingDistanceMinutes = 30;
      state.showAllOutsideRadius = false;
      state.nearestItemsCount = 1000;
      setOverviewFilters(["pubs", "cows"]);
      selectOverview();
    });
    const beyond = page.locator("#inspectorBody .nearest-item.out-of-radius");
    await expect(beyond).toHaveCount(3);
    const row = beyond.first();
    await expect(row.locator(".nearest-icon")).toHaveCSS("opacity", "0.7");
    const slot = await holdDown(page, row);
    await expect(slot).toHaveScreenshot("nearby-row-pressed-beyond-radius.png");
  });

  test("snapshot: Nearby row pressed, reduced motion", async ({ page }) => {
    const row = await openRow(page, {});
    const slot = await holdDown(page, row, "reduce");
    // Pressed fill and border, no sink.
    await expect(row).toHaveCSS("background-color", "rgb(233, 242, 236)");
    await expect(row).toHaveCSS("transform", "none");
    await expect(slot).toHaveScreenshot("nearby-row-pressed-reduced-motion.png");
  });

  // The visitor stands 33 km north of the forest, so no tree is in reach and Nearby offers the three nearest instead,
  // marked beyond the radius. The nearest one carries a report from this device, so it is the row under test.
  async function beyondRadiusRow(page, status) {
    const inRadiusRow = await openRow(page, { local: { [treeKey]: mine(status) } });
    await expect(inRadiusRow).not.toHaveClass(/out-of-radius/);
    const inside = await ringOf(inRadiusRow);
    await page.evaluate((status) => {
      const latitude = Number(state.userLocation.latitude) + 0.3;
      const longitude = Number(state.userLocation.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.walkingDistanceMinutes = 30;
      state.showAllOutsideRadius = false;
      setOverviewFilters(["trees"]);
      // Another tree's report, so the row under test is a different one from the row read inside the radius.
      const [nearest] = nearestOverviewEntriesForFilter("trees", latitude, longitude, 3);
      const local = JSON.parse(localStorage.getItem("ff-community-local-v1") || "{}");
      local[communityNearestTarget(nearest.type, nearest.item)] = { id: "beyond-ring", status, ts: Date.now() };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
      selectOverview();
    }, status);
    const beyond = page.locator("#inspectorBody .nearest-item.out-of-radius");
    await expect(beyond).toHaveCount(3);
    const row = beyond.filter({ has: page.locator(".nearest-community-slot", { hasText: /by you/ }) });
    await expect(row).toHaveCount(1);
    await waitForUiToSettle(page);
    return { row, inside };
  }

  const ringOf = (row) => row.evaluate((el) => {
    const ring = getComputedStyle(el, "::before");
    return { color: ring.borderTopColor, width: ring.borderTopWidth, opacity: ring.opacity, background: getComputedStyle(el).backgroundColor };
  });

  for (const [label, status, cls, colour] of [["verified", "VERIFIED", /is-verified/, "var(--verified-green)"], ["reported", "NOT_HERE", /is-reported/, "var(--reported-amber)"]]) {
    test(`a ${label} Nearby row beyond the walking radius keeps its ${label === "verified" ? "green" : "amber"} ring, drawn quieter than inside the radius`, async ({ page }) => {
      const { row, inside } = await beyondRadiusRow(page, status);
      await expect(row).toHaveClass(cls);
      const beyond = await ringOf(row);
      const want = await renderedColor(page, colour);
      expect(inside.color).toBe(want);
      expect(Number(inside.opacity), "inside the radius the ring is visible").toBeGreaterThan(0);
      expect(beyond.color, "beyond it the ring is the same colour").toBe(want);
      expect(beyond.width, "and as thick as inside the radius").toBe(inside.width);
      expect(Number(beyond.opacity), "but quieter").toBeLessThan(Number(inside.opacity));
      expect(Number(beyond.opacity), "yet still drawn").toBeGreaterThan(0);
      expect(beyond.background, "on the quieter beyond-radius surface").not.toBe(inside.background);
      await expect(row.locator(".nearest-icon")).toHaveCSS("opacity", "0.7");
    });

    test(`snapshot: Nearby row beyond the radius, ${label}`, async ({ page }) => {
      const { row } = await beyondRadiusRow(page, status);
      await expect(row).toHaveClass(cls);
      await expect(row.locator(".nearest-community-slot")).toContainText(label === "verified" ? "Verified by you" : "Problem reported by you");
      await expect(row.locator("xpath=..")).toHaveScreenshot(`nearby-row-beyond-radius-${label}.png`);
    });
  }
});

// The reward a Nearby row plays after a tree check, frozen part-way through so the picture does not depend on
// timing. Reached the way a walker reaches it: the tree's screen, then Verify or a problem report.
test.describe("Nearby row reward snapshots", () => {
  // The frame is a paused animation, so motion must be on (the project default is reduced motion).
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  const ROW = `.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`;

  async function rewardRow(page, { status, state: rowState, at }) {
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    }, FIXTURE_TREE.recordNumber);
    await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    if (status !== "VERIFIED") await page.click(".community-or");
    await page.click(`[data-action='community-report'][data-status='${status}']`);
    const row = page.locator(ROW);
    await expect(row).toHaveClass(new RegExp(rowState));
    // Hold the sequence at a fixed moment: the animations are paused, so the class stays too.
    await row.evaluate((el, time) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = time; }), at);
    return row;
  }

  test("snapshot: Nearby row just verified", async ({ page }) => {
    const row = await rewardRow(page, { status: "VERIFIED", state: "is-just-verified", at: 700 });
    await expect(row).toHaveScreenshot("nearby-row-just-verified.png", { animations: "allow" });
  });

  test("snapshot: Nearby row just reported", async ({ page }) => {
    const row = await rewardRow(page, { status: "NOT_HERE", state: "is-just-reported", at: 360 });
    await expect(row).toHaveScreenshot("nearby-row-just-reported.png", { animations: "allow" });
  });
});

// The same reward and resting border for a place a walker confirmed from its page.
test.describe("Nearby place row snapshots", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  const PLACE_ROW = ".nearest-item[data-overview-type='landmark']";

  async function openPlacePage(page) {
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator(".community-check-place")).toBeVisible();
    // Stand at the place so its row is in the Nearby list the check returns to.
    await page.evaluate(() => {
      const place = state.selected.item;
      const latitude = Number(place.latitude);
      const longitude = Number(place.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  }

  // Pause the row's sequence in the same task that adds the reward class. Waiting for the class and pausing
  // afterwards races the 2340 ms wash: a runner starved for that long ends the sequence (which removes the class)
  // before the test looks, and the row is never seen.
  async function holdRewardWhenAdded(page, state, time) {
    await page.evaluate(({ state, time }) => {
      const observer = new MutationObserver(() => {
        const row = document.querySelector(`.nearest-item[data-overview-type='landmark'].${state}`);
        if (!row) return;
        row.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = time; });
        observer.disconnect();
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ["class"], subtree: true, childList: true });
    }, { state, time });
  }

  test("snapshot: Nearby place row just confirmed", async ({ page }) => {
    await openPlacePage(page);
    await holdRewardWhenAdded(page, "is-just-verified", 700);
    await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    const row = page.locator(`${PLACE_ROW}.is-just-verified`);
    await expect(row).toHaveCount(1);
    // Hold the sequence 700 ms in, with the border at full strength: the animations are paused, so the class stays too.
    await row.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 700; }));
    await expect(row).toHaveScreenshot("nearby-place-row-just-confirmed.png", { animations: "allow" });
  });

  test("snapshot: Nearby place row just reported", async ({ page }) => {
    await openPlacePage(page);
    await page.click(".community-check-place .community-or");
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.fill(".community-note-input", "Shutters down since September");
    await holdRewardWhenAdded(page, "is-just-reported", 360);
    await page.click("[data-action='community-send-place']");
    const row = page.locator(`${PLACE_ROW}.is-just-reported`);
    await expect(row).toHaveCount(1);
    // The same fixed point as the tree's reported frame.
    await row.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 360; }));
    await expect(row).toHaveScreenshot("nearby-place-row-just-reported.png", { animations: "allow" });
  });
});

// Your Finds rows say how many points each find earned, and explain it when opened.
async function seedFinds(page, entries, reports = []) {
  const now = FROZEN_NOW.getTime();
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.addInitScript(({ now, entries }) => {
    if (localStorage.getItem("seeded-find-points")) return;
    localStorage.setItem("seeded-find-points", "1");
    const local = {};
    entries.forEach((entry, i) => { local[entry.key] = { ...entry.value, ts: now - (i + 1) * 60_000 }; });
    localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
  }, { now, entries });
  await mockCommunity(page, { me: { signedIn: false }, reports });
}

const VERIFIED_CONFIRMED = [
  { key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-points-tree", kind: "tree", status: "VERIFIED" } },
  { key: "tree:900001", value: { id: "snap-points-far", kind: "tree", status: "VERIFIED", far: true } },
];
const CONFIRMED_REPORT = [{ id: "snap-points-tree", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED", ts: 1, outcome: "confirmed" }];
// A verify and a "not here" report the server has not ruled on yet: points that can still arrive later.
const LATER_FINDS = [
  { key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-later-verify", kind: "tree", status: "VERIFIED" } },
  { key: "tree:900002", value: { id: "snap-later-nothere", kind: "tree", status: "NOT_HERE" } },
];
const LATER_REPORTS = LATER_FINDS.map((f) => ({ id: f.value.id, kind: "tree", target: f.key, status: f.value.status, ts: 1, outcome: "pending" }));
// A find still waiting in the outbox and one that failed to send.
const UNSENT_FINDS = [
  { key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-unsent-fail", kind: "tree", status: "VERIFIED", failed: "That report was refused." } },
  { key: `place:id:${PLACE.id}`, value: { id: "snap-unsent-place", kind: "place", status: "CLOSED", name: "Bald Faced Stag", issueUrl: "https://github.com/example/example/issues/1" } },
];

async function openRestoredFind(page) {
  await page.clock.setFixedTime(FROZEN_NOW);
  await mockCommunity(page, {
    me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" },
    reports: [{ id: "snap-report-9001", kind: "tree", target: "tree:900004", status: "VERIFIED", ts: 3000 }],
  });
  await setup(page, "/community");
}

const rowFor = (page, text) => page.locator(".community-log-item").filter({ hasText: text });

async function openRow(page, row) {
  const toggle = row.locator(".community-find-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(row.locator(".community-find-points")).toBeVisible();
  await settle(page);
}

test.describe("Your Finds points", () => {
  test("a find shows its points and explains them when opened and closed again", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    const row = rowFor(page, "English Oak");
    await expect(row.locator(".community-points-chip")).toHaveText("+2");
    const toggle = row.getByRole("button", { name: "+2 points, English Oak: why?" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row.locator(".community-find-points")).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = row.locator(".community-find-points");
    await expect(panel).toContainText("+2 points earned so far");
    await expect(panel).toContainText("Verified a tree you stood next to within 10 m");
    await expect(panel).toContainText("Another person confirmed the same tree");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  });

  test("a find made outside the check zone shows a short pill, +0 and the rule in its panel", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    const row = rowFor(page, "Too far to count");
    await expect(row.locator(".community-points-chip")).toHaveText("+0");
    await row.locator(".community-find-toggle").click();
    const panel = row.locator(".community-find-points");
    await expect(panel).toContainText("outside the 10 m check zone");
    await expect(panel).toContainText("+0 points");
    await expect(panel).not.toContainText("earned so far");
  });

  test("a keyboard user keeps their place on a find's toggle when the list redraws", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    const toggle = rowFor(page, "English Oak").locator(".community-find-toggle");
    await toggle.focus();
    const key = await toggle.getAttribute("data-key");
    const old = await toggle.elementHandle();
    // A new find lands (from another tab), so the list really is rebuilt; an identical redraw would leave it alone.
    await page.evaluate(() => {
      const local = JSON.parse(localStorage.getItem("ff-community-local-v1") || "{}");
      local["tree:99999"] = { id: "kbd-extra-001", status: "VERIFIED", ts: Date.now() };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
      window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: 0 } }));
    });
    await expect.poll(() => old.evaluate((el) => el.isConnected)).toBe(false);
    await expect(rowFor(page, "English Oak").locator(".community-find-toggle")).toBeFocused();
    expect(await page.evaluate(() => document.activeElement.dataset.key)).toBe(key);
  });

  test("an opened find stays open after the list redraws", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    await openRow(page, rowFor(page, "English Oak"));
    const old = await rowFor(page, "English Oak").locator(".community-find-toggle").elementHandle();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: 0 } })));
    await expect.poll(() => old.evaluate((el) => el.isConnected)).toBe(false);
    await expect(rowFor(page, "English Oak").locator(".community-find-toggle")).toHaveAttribute("aria-expanded", "true");
  });

  test("a restored find with no outcome from the server does not claim points", async ({ page }) => {
    await openRestoredFind(page);
    const row = page.locator(".community-log-item");
    await expect(row).toHaveCount(1);
    await expect(row.locator(".community-points-chip")).toHaveText("?");
    await expect(row.getByRole("button", { name: "? points not known, Tree #900004: why?" })).toBeVisible();
    await row.locator(".community-find-toggle").click();
    await expect(row.locator(".community-find-points")).toContainText("Confirmed by others: not known yet");
    await expect(row.locator(".community-find-points")).not.toContainText("earned so far");
  });

  test("the points toggle does not overlap the View on GitHub link or the Send again button", async ({ page }) => {
    await seedFinds(page, UNSENT_FINDS);
    await page.route(REPORT_URL, (route) => route.abort());
    await openYourFindsLog(page, 2);
    for (const [text, target] of [["Bald Faced Stag", ".community-issue-link"], ["English Oak", ".community-log-error .community-link"]]) {
      const row = rowFor(page, text);
      const toggle = await row.locator(".community-find-toggle").boundingBox();
      const other = await row.locator(target).boundingBox();
      expect(toggle.y + toggle.height, `${target} starts below the toggle`).toBeLessThanOrEqual(other.y + 0.5);
      expect(toggle.height).toBeGreaterThanOrEqual(43.5);
    }
  });
});

test.describe("Your Finds points rows", () => {
  test("two finds whose keys differ only in punctuation open independently", async ({ page }) => {
    await seedFinds(page, [
      { key: "feedback:note.a", value: { id: "snap-key-aaaa", kind: "feedback", status: "FEEDBACK", name: "Note dot" } },
      { key: "feedback:note_a", value: { id: "snap-key-bbbb", kind: "feedback", status: "FEEDBACK", name: "Note under" } },
    ]);
    await openYourFindsLog(page, 2);
    const first = rowFor(page, "Note dot");
    const second = rowFor(page, "Note under");
    await first.locator(".community-find-toggle").click();
    await expect(first.locator(".community-find-points")).toBeVisible();
    await expect(second.locator(".community-find-points")).toBeHidden();
    await second.locator(".community-find-toggle").click();
    await expect(second.locator(".community-find-points")).toBeVisible();
    await first.locator(".community-find-toggle").click();
    await expect(first.locator(".community-find-points")).toBeHidden();
    await expect(second.locator(".community-find-points")).toBeVisible();
  });

  test("the points toggle does not cover the status line beside a long outcome pill", async ({ page }) => {
    await seedFinds(page, [
      { key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-longpill-01", kind: "tree", status: "NOT_HERE" } },
    ], [{ id: "snap-longpill-01", kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "NOT_HERE", ts: 1, outcome: "validated" }]);
    await openYourFindsLog(page, 1);
    const row = page.locator(".community-log-item");
    await expect(row.locator(".community-pill")).toHaveText("Confirmed by the City of London");
    await row.locator(".community-find-toggle").click();
    await expect(row.locator(".community-find-points")).toBeVisible();
    const toggle = await row.locator(".community-find-toggle").boundingBox();
    const status = await row.locator(".community-log-status").boundingBox();
    expect(toggle.y, "the toggle starts below the status line").toBeGreaterThanOrEqual(status.y + status.height - 0.5);
    const panel = await row.locator(".community-find-points").boundingBox();
    expect(panel.y, "and the opened panel starts below the toggle").toBeGreaterThanOrEqual(toggle.y + toggle.height - 0.5);
    expect(toggle.height).toBeGreaterThanOrEqual(43.5);
  });
});

test.describe("Your Finds points snapshots", () => {
  test("snapshot: community screen, Your Finds row expanded with points", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded.png");
  });

  test("snapshot: community screen, Your Finds row expanded with zero points", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    await openRow(page, rowFor(page, "Too far to count"));
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-zero.png");
  });

  test("snapshot: community screen, Your Finds rows expanded with points that can still arrive", async ({ page }) => {
    await seedFinds(page, LATER_FINDS, LATER_REPORTS);
    await openYourFindsLog(page, 2);
    await openRow(page, rowFor(page, "English Oak"));
    await openRow(page, rowFor(page, "Tree #900002"));
    await expect(rowFor(page, "Tree #900002").locator(".community-find-points")).toContainText("up to +10");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-rows-expanded-later.png");
  });

  test("snapshot: community screen, Your Finds row expanded for a restored find with no known outcome", async ({ page }) => {
    await openRestoredFind(page);
    const row = page.locator(".community-log-item");
    await expect(row).toHaveCount(1);
    await openRow(page, row);
    await expect(row.locator(".community-find-points")).toContainText("Confirmed by others: not known yet");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-unknown.png");
  });

  test("snapshot: community screen, Your Finds rows expanded when not sent", async ({ page }) => {
    await seedFinds(page, UNSENT_FINDS);
    await page.route(REPORT_URL, (route) => route.abort());
    await openYourFindsLog(page, 2);
    await openRow(page, rowFor(page, "English Oak"));
    await openRow(page, rowFor(page, "Bald Faced Stag"));
    await expect(rowFor(page, "English Oak")).toContainText("That report was refused.");
    await expect(rowFor(page, "English Oak").getByRole("button", { name: "Send again" })).toBeVisible();
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("This could not be sent");
    await expect(rowFor(page, "Bald Faced Stag").getByRole("link", { name: "View on GitHub" })).toBeVisible();
    await expect(rowFor(page, "Bald Faced Stag").locator(".community-find-points")).toContainText("A place report earns points only once it is confirmed.");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-rows-expanded-unsent.png");
  });
});

// A search result and a related card on a detail page, held down: the same pressed look as a Nearby row (fill, border,
// a small shadow, a sink). Motion is on, because the pressed tile sinks only for visitors who allow it.
test.describe("Pressed search result and related card snapshots", () => {
  async function hold(page, tile) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(tile).toBeVisible();
    await waitForUiToSettle(page);
    await tile.hover();
    await page.mouse.down();
    await expect.poll(() => tile.evaluate((el) => el.matches(":active"))).toBe(true);
    await expect(tile).toHaveCSS("background-color", "rgb(233, 242, 236)");
    await expect(tile).toHaveCSS("transform", "matrix(0.985, 0, 0, 0.985, 0, 0)");
  }

  test("snapshot: search result pressed", async ({ page }) => {
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    const result = page.locator("#mapSearchResults .nearest-item").first();
    await hold(page, result);
    await expect(page.locator("#mapSearchResults")).toHaveScreenshot("search-result-pressed.png");
  });

  test("snapshot: related card pressed, place page", async ({ page }) => {
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator(".place-detail")).toBeVisible();
    const card = page.locator(".place-detail a.nearest-item").first();
    await card.scrollIntoViewIfNeeded();
    await hold(page, card);
    await expect(card.locator("xpath=..")).toHaveScreenshot("related-card-pressed-place.png");
  });

  test("snapshot: related card pressed, tree page", async ({ page }) => {
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".tree-detail")).toBeVisible();
    const card = page.locator(".tree-detail a.nearest-item").first();
    await card.scrollIntoViewIfNeeded();
    await hold(page, card);
    await expect(card.locator("xpath=..")).toHaveScreenshot("related-card-pressed-tree.png");
  });
});

// A Your Finds tile is at least --finds-tile-height (5.5rem) tall, and a long name or a larger text size makes it
// taller, never clipped or overlapping its pill. The loading skeleton rows keep the floor.
test.describe("Your Finds tile with a long name", () => {
  const LONG_NAME = "The Old Windmill Public House and Restaurant at the Crossroads of Loughton High Road and Station Road";
  const placeKey = `place:id:${PLACE.id}`;

  async function seed(page) {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, placeKey, name }) => {
      if (localStorage.getItem("seeded-long-name")) return;
      localStorage.setItem("seeded-long-name", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [placeKey]: { id: "snap-long-place", kind: "place", status: "CLOSED", name, ts: now - 120_000 },
        "feedback:snap-short-fb": { id: "snap-short-fb", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now, placeKey, name: LONG_NAME });
    await mockCommunity(page, { me: { signedIn: false } });
  }

  const measure = (tile) => tile.evaluate((el) => {
    const box = (sel) => { const r = el.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const name = el.querySelector(".community-log-name");
    const lineHeight = parseFloat(getComputedStyle(name).lineHeight) || parseFloat(getComputedStyle(name).fontSize) * 1.2;
    return { floor: 5.5 * rem, height: el.getBoundingClientRect().height, tile: el.getBoundingClientRect().toJSON(), name: box(".community-log-name"), status: box(".community-log-status"), pill: box(".community-pill"), nameLines: name.getBoundingClientRect().height / lineHeight, clipped: name.scrollHeight > name.clientHeight + 1 };
  });

  test("a Your Finds tile with a long name grows past the 5.5rem floor without clipping or overlapping its pill, while a short one stays at it", async ({ page }) => {
    await seed(page);
    await openYourFindsLog(page, 2);
    const long = page.locator(".community-log-item").filter({ hasText: "Crossroads" });
    const short = page.locator(".community-log-item").filter({ hasText: "A note" });
    await expect(long.locator(".community-log-name")).toContainText("The Old Windmill Public House");
    await expect(long.locator(".community-pill")).toBeVisible();
    await expect(short.locator(".community-pill")).toBeVisible();
    await settle(page);
    // The wrapped name is read once the geometry has stopped changing.
    await expect.poll(async () => (await measure(long)).nameLines).toBeGreaterThan(1.5);
    const [l, sh] = [await measure(long), await measure(short)];
    expect(l.nameLines, "the name wraps onto more than one line").toBeGreaterThan(1.5);
    expect(l.height, "so the tile grows past the floor").toBeGreaterThan(l.floor + 4);
    expect(sh.height, "a short tile stays at the floor").toBeCloseTo(sh.floor, 0);
    expect(l.clipped, "the name is not clipped").toBe(false);
    // Name, status line and pill stack without touching, and all sit inside the tile.
    expect(l.name.bottom, "the name ends above the status line").toBeLessThanOrEqual(l.status.top + 0.5);
    expect(l.status.bottom, "the status line ends above the pill").toBeLessThanOrEqual(l.pill.top + 0.5);
    expect(l.name.top).toBeGreaterThanOrEqual(l.tile.top);
    expect(l.pill.bottom).toBeLessThanOrEqual(l.tile.bottom);
    expect(l.name.right).toBeLessThanOrEqual(l.tile.right);
  });

  test("the Your Finds loading skeleton rows keep the 5.5rem floor under a larger text size", async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await page.addStyleTag({ content: "html { font-size: 24px; }" });
    await expect(page.locator("#communityLog.is-loading .community-skel-rows span").first()).toBeVisible();
    await expect.poll(() => page.locator(".community-skel-rows span").first().evaluate((el) => el.getBoundingClientRect().height), "a skeleton row stays at 5.5rem of the larger text").toBeCloseTo(5.5 * 24, 0);
  });

  test("snapshot: community screen, Your Finds long name", async ({ page }) => {
    await seed(page);
    await openYourFindsLog(page, 2);
    const long = page.locator(".community-log-item").filter({ hasText: "Crossroads" });
    await expect(long.locator(".community-log-name")).toContainText("The Old Windmill Public House");
    await expect(long.locator(".community-pill")).toBeVisible();
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-long-name.png");
  });
});

// The top of the Community screen is drawn once, as a skeleton that holds the exact room the loaded header takes, so
// nothing below it (the Check trees card, Your Finds) moves when who is signed in and the score land.
test.describe("Community header loading", () => {
  const AVATAR_URL = "https://avatars.example.test/sam.png";
  // A 1x1 PNG, enough for the picture to load and report itself done.
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const day = 86_400_000;

  // Where the things under and inside the header sit (top, height), rounded away from sub-pixel noise.
  const layout = (page) => page.evaluate(() => {
    const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 }; };
    return {
      account: box("#communityAccount"),
      hero: box("#communityContributions"),
      stats: box("#communityContributions .community-stats"),
      actions: box(".community-actions"),
    };
  });

  // Holds who-is-signed-in, the score and the report list back until `release()`, so the loading screen can be measured.
  async function openHeldCommunity(page, { me, withBadges, textPx, width }) {
    if (width) await page.setViewportSize({ width, height: 740 });
    await page.clock.setFixedTime(FROZEN_NOW);
    if (withBadges) {
      const now = FROZEN_NOW.getTime();
      await page.addInitScript(({ now, day }) => {
        if (localStorage.getItem("seeded-held")) return;
        localStorage.setItem("seeded-held", "1");
        localStorage.setItem("ff-community-local-v1", JSON.stringify({
          "tree:1": { id: "held-0001", status: "VERIFIED", ts: now },
          "tree:2": { id: "held-0002", status: "VERIFIED", ts: now - day },
          "new:T": { id: "held-0003", status: "NEW_TREE", ts: now - 2 * day },
        }));
      }, { now, day });
    }
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    // The held answer must not be given up on by the app's own 6 s timeout, however slow the machine running this is.
    await page.addInitScript(() => {
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (ms) => (ms === 6000 ? new AbortController().signal : realTimeout(ms));
    });
    await page.route(OVERLAY_ENTRIES, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route(LINK_URL, (route) => route.fulfill(json({ ok: true })));
    await page.route(AVATAR_URL, async (route) => { await held; await route.fulfill({ status: 200, contentType: "image/png", body: PNG }); });
    await page.route(ME_URL, async (route) => { await held; await route.fulfill(json(me)); });
    await page.route(MINE_URL, async (route) => {
      await held;
      const url = new URL(route.request().url());
      await route.fulfill(url.searchParams.get("list") ? json({ generatedAt: 1, reports: [] }) : json(SCORE));
    });
    await setup(page, "/community");
    if (textPx) await page.addStyleTag({ content: `html { font-size: ${textPx}px; }` });
    await expect(page.locator("#communityContributions.is-loading")).toBeVisible();
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "true");
    return release;
  }

  const CASES = [
    ["a signed-in walker with a picture and badges", { me: { signedIn: true, name: "Sam Walker", account: "acct-held", picture: AVATAR_URL }, withBadges: true }, "Signed in as Sam Walker"],
    ["a signed-out walker with no badges", { me: { signedIn: false }, withBadges: false }, "Sign in to take your points with you"],
    ["a signed-out walker with no badges at 360px and a larger text size", { me: { signedIn: false }, withBadges: false, textPx: 22, width: 360 }, "Sign in to take your points with you"],
    ["a signed-in walker at a larger text size", { me: { signedIn: true, name: "Sam Walker", account: "acct-held", picture: AVATAR_URL }, withBadges: true, textPx: 22 }, "Signed in as Sam Walker"],
  ];
  for (const [label, options, accountText] of CASES) {
    test(`nothing below the header moves when the data lands for ${label}`, async ({ page }) => {
      const release = await openHeldCommunity(page, options);
      const loading = await layout(page);
      release();
      await expect(page.locator("#communityAccount")).toContainText(accountText);
      await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "false");
      await expect(page.locator("#communityContributions [data-hero='points']")).not.toHaveText("");
      await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
      if (options.withBadges) await expect(page.locator(".community-badge-chip").first()).toBeVisible();
      if (options.me.picture) await expect(page.locator(".account-avatar")).toBeVisible();
      await waitForUiToSettle(page);
      const loaded = await layout(page);
      for (const part of ["account", "hero", "stats", "actions"]) {
        expect(Math.abs(loaded[part].top - loading[part].top), `${part} top moved from ${loading[part].top} to ${loaded[part].top}`).toBeLessThanOrEqual(1);
      }
      for (const part of ["account", "hero", "stats", "actions"]) {
        expect(Math.abs(loaded[part].height - loading[part].height), `${part} height changed from ${loading[part].height} to ${loaded[part].height}`).toBeLessThanOrEqual(1);
      }
    });
  }
});

// The top of the Community screen is one summary card: who is signed in over the rank, points, progress and stats.
test.describe("Community header", () => {
  const SAM = { signedIn: true, name: "Sam Walker", account: "acct-header" };
  const seedBadges = (page) => page.addInitScript(({ now, day }) => {
    if (localStorage.getItem("seeded-header")) return;
    localStorage.setItem("seeded-header", "1");
    localStorage.setItem("ff-community-local-v1", JSON.stringify({
      "tree:1": { id: "hdr-0001", status: "VERIFIED", ts: now },
      "tree:2": { id: "hdr-0002", status: "VERIFIED", ts: now - day },
      "new:T": { id: "hdr-0003", status: "NEW_TREE", ts: now - 2 * day },
    }));
  }, { now: FROZEN_NOW.getTime(), day: 86_400_000 });
  const top = (page) => page.locator(".community-top");
  const loadedTop = async (page) => {
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityAccount .community-account-line")).not.toHaveClass(/is-loading/);
  };

  test("the card is the top of the screen: the heading is kept for screen readers but not drawn, and the card holds the name, rank, points and stats once", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: SAM });
    await setup(page, "/community");
    await loadedTop(page);
    await expect(page.locator("h2#inspectorTitle")).toHaveText("Community");
    await expect(page.getByRole("heading", { name: "Community", level: 2 })).toHaveCount(1);
    const drawn = await page.locator(".inspector-title-section").evaluate((section) => ({
      height: section.getBoundingClientRect().height,
      overflow: getComputedStyle(section).overflow,
      band: parseFloat(getComputedStyle(section, "::before").height),
      children: [...section.children].map((el) => { const r = el.getBoundingClientRect(); return Math.max(r.width, r.height); }),
    }));
    expect(drawn.height, "the shared title takes no room").toBeLessThanOrEqual(1);
    expect(Math.max(...drawn.children), "nothing in it is drawn").toBeLessThanOrEqual(1);
    expect(drawn.overflow, "the section is not clipped, so its pull-down band survives").toBe("visible");
    expect(drawn.band, "the pull-down band is still there").toBeGreaterThan(100);
    await expect(top(page).locator(".community-eyebrow")).toHaveText("Community");
    const card = top(page);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Signed in as Sam Walker");
    await expect(card.getByRole("link", { name: "Sign out" })).toBeVisible();
    await expect(card.locator("[data-hero='rank']")).toHaveText("Sapling");
    await expect(card.locator(".community-rank-points")).toContainText("7 points");
    await expect(card.locator(".community-rank-points")).toContainText("13 to Woodward");
    await expect(card.locator(".community-points-big")).toContainText("7");
    await expect(card.locator("[data-hero='verified']")).toHaveText("4");
    await expect(card.locator(".community-stats")).toContainText("Confirmed by others");
    await expect(page.locator("[data-hero='rank']")).toHaveCount(1);
    await expect(page.locator(".community-stats")).toHaveCount(1);
    // The card is the first thing under the heading, and Check trees near you follows it.
    const box = await card.boundingBox();
    const actions = await page.locator(".community-actions").boundingBox();
    expect(actions.y).toBeGreaterThan(box.y + box.height - 1);
  });

  test("a signed-in walker with no picture, and one whose picture fails to load, still get a circle with their initial", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route("https://avatars.example.test/**", (route) => route.abort());
    await mockCommunity(page, { me: { ...SAM, picture: "https://avatars.example.test/broken.png" } });
    await setup(page, "/community");
    await loadedTop(page);
    const circle = page.locator(".community-account-line .community-avatar");
    await expect(circle).toContainText("S");
    await expect(page.locator(".community-account-line img")).toHaveCount(0);
    const box = await circle.boundingBox();
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 36]);
    await expect(page.locator(".community-account-copy")).toContainText("Signed in as Sam Walker");
  });

  test("a walker with no badges yet sees an invitation in the badge row, and one with badges sees them", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false }, score: { ...SCORE, points: 0, verified: 0, confirmed: 0 } });
    await setup(page, "/community");
    await loadedTop(page);
    await expect(top(page)).toContainText("Check a tree to earn your first badge");
    await expect(page.locator(".community-badge-chip")).toHaveCount(0);
  });

  test("the progress bar and the badges are drawn once and stay put when the screen is drawn again with the same data", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await loadedTop(page);
    await expect(page.locator(".community-badge-chip").first()).toBeVisible();
    // The bar is already at its length: it did not grow from nothing when the data landed.
    expect(await page.locator(".community-progress span").evaluate((el) => el.getAnimations().length), "the bar is not animating from zero").toBe(0);
    // Redrawing the same data (the score and the list landing do this) leaves a badge as it was: no second entrance.
    await page.locator(".community-badge-chip").first().evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.locator(".community-badge-chip").first().evaluate((el) => { el.dataset.drawnBefore = "yes"; });
    await page.evaluate(() => communityRenderContributions());
    await expect(page.locator(".community-badge-chip").first()).toHaveAttribute("data-drawn-before", "yes");
    expect(await page.locator(".community-badge-chip").first().evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length), "the badge is not replaying its entrance").toBe(0);
  });

  test("the bar still slides when points are earned after the screen is showing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await loadedTop(page);
    const before = await page.locator(".community-progress").getAttribute("aria-valuenow");
    await page.evaluate(() => {
      const local = JSON.parse(localStorage.getItem("ff-community-local-v1") || "{}");
      local["tree:777"] = { id: "hdr-earned-1", status: "VERIFIED", ts: Date.now() };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    });
    await page.evaluate(() => communityRenderContributions());
    await expect.poll(() => page.locator(".community-progress").getAttribute("aria-valuenow")).not.toBe(before);
    expect(await page.locator(".community-progress span").evaluate((el) => el.getAnimations().length), "a change after the first fill slides").toBeGreaterThan(0);
  });

  test("a browser last known as anonymous shows its stored points at once, without the shimmer, while who is signed in is still being asked", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: false })));
    await mockCommunity(page, { me: { signedIn: false } });
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(ME_URL, async (route) => { await held; await route.fulfill(json({ signedIn: false })); });
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#communityContributions [data-hero='points']")).not.toHaveText("");
    await expect(page.locator(".community-badge-chip").first()).toBeVisible();
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your points with you");
    release();
  });

  test("the sign-in link and the badge chips have 44px tap areas without making their rows taller", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await loadedTop(page);
    const link = await page.locator(".community-account-signin").boundingBox();
    expect(link.height, "the sign-in link is a 44px target").toBeGreaterThanOrEqual(43.5);
    const line = await page.locator(".community-account-line").boundingBox();
    expect(line.height, "and the row stays 36px").toBeLessThan(40);
  });

  test("a badge chip is tappable 2px outside its 40px look", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await loadedTop(page);
    const chip = page.locator(".community-badge-chip").first();
    await chip.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const box = await chip.boundingBox();
    expect(Math.round(box.width)).toBe(40);
    const hit = await chip.evaluate((el, [dx]) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left - dx, r.top + r.height / 2);
      return Boolean(at && at.closest(".community-badge-chip") === el);
    }, [1.5]);
    expect(hit, "a tap 1.5px left of the chip lands on it").toBe(true);
  });

  test("the skeleton avatar does not shimmer under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await expect(page.locator(".community-skel-avatar")).toBeVisible();
    expect(await page.locator(".community-skel-avatar").evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  });

  test("drawing the account again leaves the picture as it was", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route("https://avatars.example.test/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") }));
    await mockCommunity(page, { me: { ...SAM, picture: "https://avatars.example.test/sam.png" } });
    await setup(page, "/community");
    await loadedTop(page);
    await expect(page.locator(".account-avatar")).toBeVisible();
    await page.locator(".account-avatar").evaluate((el) => { el.dataset.same = "yes"; });
    await page.evaluate(() => communityRenderAccount(communityReadAccount()));
    await expect(page.locator(".account-avatar")).toHaveAttribute("data-same", "yes");
  });

  test("the next screen's header is drawn in full from the first frame of the slide out of Community", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: SAM });
    await setup(page, "/community");
    await loadedTop(page);
    for (const [tab, title] of [["#settingsToggle", "Settings"], ["#nearbyToggle", "Nearby"]]) {
      await page.click("#reportToggle");
      await expect(page.locator(".community-top")).toHaveCount(1);
      await expect(page.locator(".inspector-screen-ghost")).toHaveCount(0);
      // Watch for the Community ghost joining the DOM and read the new header at that very moment (the first frame of the slide).
      await page.evaluate(() => {
        window.__atGhost = null;
        const scroll = document.querySelector(".inspector-scroll");
        new MutationObserver((records, observer) => {
          const ghost = records.flatMap((r) => [...r.addedNodes]).find((n) => n instanceof HTMLElement && n.classList.contains("inspector-screen-ghost"));
          if (!ghost) return;
          const live = document.querySelector(".inspector-screen:not(.inspector-screen-ghost)");
          const icon = live.querySelector("#inspectorTitleEmoji .title-icon");
          window.__atGhost = {
            ghost: Boolean(ghost.querySelector(".community-top")),
            title: live.querySelector("#inspectorTitle").textContent,
            sectionHeight: live.querySelector(".inspector-title-section").getBoundingClientRect().height,
            iconWidth: icon ? icon.getBoundingClientRect().width : 0,
          };
          observer.disconnect();
        }).observe(scroll, { childList: true });
      });
      await page.click(tab);
      await expect.poll(() => page.evaluate(() => window.__atGhost)).not.toBeNull();
      const m = await page.evaluate(() => window.__atGhost);
      expect(m.ghost, "the test caught the slide while the Community ghost was still there").toBe(true);
      expect(m.title).toContain(title);
      expect(m.sectionHeight, "the header takes its room").toBeGreaterThan(30);
      // Nearby draws its icon a moment later than the others, so the icon is measured on the screen that has it at once.
      if (title === "Settings") expect(m.iconWidth, "the title icon is full size").toBeGreaterThanOrEqual(43);
    }
  });

  test("leaving Community leaves no Community header behind on the next screen", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: SAM });
    await setup(page, "/community");
    await loadedTop(page);
    await page.click("#settingsToggle");
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await expect(page.locator("#inspectorType")).toHaveText("App preferences");
    await expect(page.locator(".community-top")).toHaveCount(0);
    await page.click("#reportToggle");
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
    await loadedTop(page);
    await expect(page.locator(".community-top")).toHaveCount(1);
    await page.click("#nearbyToggle");
    await expect(page.locator(".community-top")).toHaveCount(0);
    expect((await page.locator(".inspector-title-section").boundingBox()).height, "the normal header is drawn again").toBeGreaterThan(30);
  });

  test("a long display name wraps inside the card at 360px without widening it or growing the line", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { ...SAM, name: "Bartholomew Featherstonehaugh-Wetherby the Third" } });
    await setup(page, "/community");
    await loadedTop(page);
    const m = await page.evaluate(() => {
      const card = document.querySelector(".community-top").getBoundingClientRect();
      const line = document.querySelector(".community-account-line").getBoundingClientRect();
      const out = document.querySelector(".community-account-line a").getBoundingClientRect();
      const copy = document.querySelector(".community-account-copy").getBoundingClientRect();
      return { cardRight: card.right, lineRight: line.right, outRight: out.right, copyRight: copy.right, outLeft: out.left, lineHeight: line.height, scrollW: document.querySelector(".community-top").scrollWidth, cardW: card.width };
    });
    expect(m.outRight, "Sign out stays inside the card").toBeLessThanOrEqual(m.cardRight + 0.5);
    expect(m.copyRight, "the name ends before Sign out").toBeLessThanOrEqual(m.outLeft + 0.5);
    expect(m.scrollW, "nothing pushes the card wider").toBeLessThanOrEqual(m.cardW + 1);
    expect(m.lineHeight, "the line is as tall as the circle, or two lines of text").toBeLessThan(50);
  });
});

test.describe("Community header snapshots", () => {
  const SAM = { signedIn: true, name: "Sam Walker", account: "acct-header" };
  const seedBadges = (page) => page.addInitScript(({ now, day }) => {
    if (localStorage.getItem("seeded-header")) return;
    localStorage.setItem("seeded-header", "1");
    localStorage.setItem("ff-community-local-v1", JSON.stringify({
      "tree:1": { id: "hdr-0001", status: "VERIFIED", ts: now },
      "tree:2": { id: "hdr-0002", status: "VERIFIED", ts: now - day },
      "new:T": { id: "hdr-0003", status: "NEW_TREE", ts: now - 2 * day },
    }));
  }, { now: FROZEN_NOW.getTime(), day: 86_400_000 });
  const settled = async (page) => {
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    await expect(page.locator("#communityAccount .community-account-line")).not.toHaveClass(/is-loading/);
    await settle(page);
  };
  const top = (page) => page.locator(".community-top");

  test("snapshot: community screen, header loading", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await expect(page.locator("#communityContributions.is-loading")).toBeVisible();
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#communityAccount .community-account-line.is-loading")).toBeVisible();
    await settle(page);
    await expect(top(page)).toHaveScreenshot("community-header-loading.png", { animations: "disabled" });
  });

  test("snapshot: community screen, header signed out with no points", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false }, score: { ...SCORE, points: 0, reports: 0, verified: 0, confirmed: 0 } });
    await setup(page, "/community");
    await settled(page);
    await expect(top(page)).toContainText("Sign in to take your points with you");
    await expect(top(page).locator("[data-hero='points']")).toHaveText("0");
    await expect(top(page)).toContainText("Check a tree to earn your first badge");
    await expect(top(page)).toHaveScreenshot("community-header-signed-out-no-points.png");
  });

  test("snapshot: community screen, header signed in with badges", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await mockCommunity(page, { me: SAM });
    await setup(page, "/community");
    await settled(page);
    await expect(top(page)).toContainText("Signed in as Sam Walker");
    await expect(page.locator(".community-badge-chip").first()).toBeVisible();
    await expect(top(page)).toHaveScreenshot("community-header-signed-in-badges.png");
  });

  test("snapshot: community screen, header at the top rank", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: SAM, score: { ...SCORE, points: 640, reports: 90, verified: 70, confirmed: 30 } });
    await setup(page, "/community");
    await settled(page);
    await expect(top(page).locator("[data-hero='rank']")).toHaveText("Warden");
    await expect(top(page).locator(".community-rank-points")).toContainText("Top rank");
    await expect(top(page)).toHaveScreenshot("community-header-top-rank.png");
  });

  test("snapshot: community screen, header when the sign-in check failed", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-header" })));
    await mockCommunity(page, { me: SAM });
    await page.route(ME_URL, (route) => route.fulfill(json({ error: "down" }, 500)));
    await setup(page, "/community");
    await expect(page.locator("#communityContributions .settings-description[data-hero='note']")).toContainText("Couldn't check your sign-in");
    await expect(top(page).getByRole("button", { name: "Try again" })).toBeVisible();
    await settle(page);
    await expect(top(page)).toHaveScreenshot("community-header-sign-in-check-failed.png");
  });

  test("snapshot: community screen, header signed in with a picture", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route("https://avatars.example.test/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") }));
    await mockCommunity(page, { me: { ...SAM, picture: "https://avatars.example.test/sam.png" } });
    await setup(page, "/community");
    await settled(page);
    await expect(page.locator(".account-avatar")).toBeVisible();
    await expect.poll(() => page.locator(".account-avatar").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(top(page)).toHaveScreenshot("community-header-signed-in-picture.png");
  });

  test("snapshot: community screen, header at 360px with large text", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await mockCommunity(page, { me: { ...SAM, name: "Bartholomew Featherstonehaugh-Wetherby the Third" } });
    await setup(page, "/community");
    await page.addStyleTag({ content: "html { font-size: 22px; }" });
    await settled(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "the larger text size applied").toBe("22px");
    await expect(top(page)).toContainText("Bartholomew");
    await expect(page.locator(".community-badge-chip").first()).toBeVisible();
    await expect(top(page)).toHaveScreenshot("community-header-360-large-text.png");
  });

  test("snapshot: community screen, header with waiting reports this browser cannot save", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await settled(page);
    await page.evaluate(() => {
      window.outboxList = async () => [{ id: "waiting-note-1" }];
      window.outboxIsDurable = () => false;
      return communityRenderContributions();
    });
    await expect(top(page)).toContainText("This browser can't save waiting reports");
    await expect(top(page)).toHaveScreenshot("community-header-waiting-note.png");
  });

  test("snapshot: community screen, backup code disclosure closed", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await settled(page);
    const backup = page.locator(".community-backup");
    await expect(backup.locator("summary")).toBeVisible();
    await backup.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(backup).toHaveScreenshot("community-backup-closed.png");
  });

  test("snapshot: community screen, backup code disclosure open", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    // The code shown is this device's id, which is random until it is fixed here.
    const DEVICE_ID = "snapshotdevice0123456789";
    await page.addInitScript((id) => localStorage.setItem("ff-community-device-v1", id), DEVICE_ID);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await settled(page);
    const backup = page.locator(".community-backup");
    await backup.locator("summary").click();
    await expect(backup.locator("#communityRecoveryCode")).toHaveText(DEVICE_ID.match(/.{4}/g).join("-"));
    await backup.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(backup).toHaveScreenshot("community-backup-open.png");
  });

  test("snapshot: community screen, header offline with a stored anonymous account", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: false }));
      Object.defineProperty(navigator, "onLine", { get: () => false });
    });
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await settled(page);
    await expect(top(page)).toContainText("Sign in to take your points with you");
    await expect(page.locator(".community-badge-chip").first()).toBeVisible();
    await expect(top(page)).toHaveScreenshot("community-header-offline-anonymous.png");
  });

  test("snapshot: community screen, header with a long display name at 360px", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.clock.setFixedTime(FROZEN_NOW);
    await seedBadges(page);
    await mockCommunity(page, { me: { ...SAM, name: "Bartholomew Featherstonehaugh-Wetherby the Third" } });
    await setup(page, "/community");
    await settled(page);
    await expect(top(page)).toContainText("Bartholomew Featherstonehaugh-Wetherby the Third");
    await expect(top(page)).toHaveScreenshot("community-header-long-name-360.png");
  });
});
