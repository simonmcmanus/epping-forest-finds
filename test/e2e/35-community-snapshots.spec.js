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
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const REPORT_URL = "**/api/community/report";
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

  for (const [label, status, cls, colour] of [["verified", "VERIFIED", /is-verified/, "rgb(47, 121, 83)"], ["reported", "NOT_HERE", /is-reported/, "rgb(214, 138, 12)"]]) {
    test(`a ${label} Nearby row beyond the walking radius keeps its ${label === "verified" ? "green" : "amber"} ring, drawn quieter than inside the radius`, async ({ page }) => {
      const { row, inside } = await beyondRadiusRow(page, status);
      await expect(row).toHaveClass(cls);
      const beyond = await ringOf(row);
      expect(inside.color).toBe(colour);
      expect(inside.opacity, "inside the radius the ring is at full resting strength").toBe("0.55");
      expect(beyond.color, "beyond it the ring is the same colour").toBe(colour);
      expect(beyond.width).toBe("2px");
      expect(beyond.opacity, "but quieter").toBe("0.4675");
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
  test.use({ reducedMotion: "no-preference" });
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
  test.use({ reducedMotion: "no-preference" });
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

  test("snapshot: Nearby place row just confirmed", async ({ page }) => {
    await openPlacePage(page);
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
    await page.click("[data-action='community-send-place']");
    const row = page.locator(`${PLACE_ROW}.is-just-reported`);
    await expect(row).toHaveCount(1);
    // The same fixed point as the tree's reported frame.
    await row.evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 360; }));
    await expect(row).toHaveScreenshot("nearby-place-row-just-reported.png", { animations: "allow" });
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
