// @ts-check
// Visual snapshots of the Community screen and its sign-in states, so layout, wrapping and contrast are
// protected alongside the other app screens. Desktop and mobile, like the rest of the app snapshots; the
// baselines are written by CI (never by hand). Everything the screen shows is mocked, so nothing here depends on time or
// on the network.
const { test, expect } = require("@playwright/test");

const { expectDimmedPinHeads, setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle, waitForNearbyListStable, tapCanvasPoint, renderedColor, token, transparent, RING_RESTING_OPACITY, RING_BEYOND_RADIUS_OPACITY } = require("./helpers");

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
    await expect(page.locator("#communityAccount")).toContainText("Sign in to take your coins with you");
    await expect(page.locator("#inspectorType")).toHaveText("Checks, coins and new trees");
    // The Your Finds section is always open, with its heading on show.
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-out.png", { fullPage: false });
  });

  test("signed out, signing in is the filled primary button and backing up with a code is a plain, borderless disclosure", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    const signIn = page.getByRole("link", { name: "Sign in to take your coins with you" });
    const backup = page.locator(".community-recover summary");
    await expect(signIn).toBeVisible();
    await expect(backup).toBeVisible();
    const look = async (locator) => locator.evaluate((el) => {
      const own = getComputedStyle(el);
      const box = getComputedStyle(el.closest("details") || el);
      const alpha = Number(/([\d.]+)\)$/.exec(own.backgroundColor)?.[1] ?? 1);
      return { alpha, height: el.getBoundingClientRect().height, border: parseFloat(box.borderTopWidth) + parseFloat(box.borderLeftWidth) };
    });
    const primary = await look(signIn);
    const secondary = await look(backup);
    expect(primary.alpha, "the sign-in button is filled").toBeGreaterThan(0);
    expect(primary.height, "a full-size tap target").toBeGreaterThanOrEqual(44);
    expect(secondary.border, "the disclosure has no box").toBe(0);
    expect(secondary.alpha, "the disclosure has no fill").toBe(0);
  });

  test("snapshot: community screen, a rank kept from before the targets went up", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false }, score: { ...SCORE, points: 11, keptRank: 1 } });
    await setup(page, "/community");
    const hero = page.locator("#communityContributions");
    await expect(hero.locator(".community-rank-points")).toContainText("11 coins");
    await expect(hero.locator(".community-rank-card")).toContainText("Sapling");
    await expect(hero.locator(".community-rank-card")).toContainText("49 coins to Woodward");
    await settle(page);
    await expect(hero).toHaveScreenshot("community-rank-kept.png");
  });

  test("snapshot: community screen, signed out, backup with a code open", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await page.locator(".community-recover summary").click();
    await expect(page.locator("#communityRestoreInput")).toBeVisible();
    await page.locator("#communityRestoreInput").scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-out-backup-open.png", { fullPage: false });
  });

  test("snapshot: community screen, restore code with no reports", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await page.locator(".community-recover summary").click();
    await page.locator("#communityRestoreInput").fill("abcd-efgh-ij01-2345-6789-wxyz");
    await page.locator("[data-action='community-restore']").click();
    await expect(page.locator("#communityRecoveryStatus")).toContainText("No reports found for that code");
    await page.locator("#communityRecoveryStatus").scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-restore-code-unknown.png", { fullPage: false });
  });

  test("snapshot: account card, signed out, in frame", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    const card = page.locator("#communityAccount");
    await expect(card).toContainText("Sign in to take your coins with you");
    await settle(page);
    // The card is shown where the screen opens, with nothing scrolled past it.
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot("community-account-card-signed-out-in-frame.png", { fullPage: false });
  });

  test("snapshot: community screen, no reports yet", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false }, score: { ...SCORE, points: 0, reports: 0, verified: 0, confirmed: 0 } });
    await setup(page, "/community");
    const empty = page.locator("#communityLog .empty-state");
    await expect(empty).toContainText("No reports yet");
    await empty.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(empty).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot("community-no-reports.png", { fullPage: false });
  });

  test("a Community screen with no coins shows the hero coin muted, and in full colour once there are coins", async ({ page }) => {
    const look = () => page.locator(".community-points-big-coin").evaluate((el) => { const c = getComputedStyle(el); return { filter: c.filter, opacity: c.opacity }; });
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false }, score: { ...SCORE, points: 0, verified: 0, confirmed: 0 } });
    await setup(page, "/community");
    await expect(page.locator(".community-rank-points")).toContainText("0 coins");
    expect(await look()).toEqual({ filter: "grayscale(1)", opacity: "0.55" });
  });

  test("a Community screen with coins shows the hero coin in full colour", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator(".community-rank-points")).toContainText("7 coins");
    const big = page.locator(".community-points-big-coin");
    await expect(big).toHaveAttribute("alt", "");
    await expect(big).toHaveAttribute("aria-hidden", "true");
    expect(await big.evaluate((el) => { const c = getComputedStyle(el); return { filter: c.filter, opacity: c.opacity }; })).toEqual({ filter: "none", opacity: "1" });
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
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await expect(page.locator(".community-rank-points")).toContainText("7 coins");
    // One coin icon beside the big score and on every gold chip.
    await expect(page.locator(".community-points-big img.community-points-big-coin")).toHaveCount(1);
    await expect(page.locator(".community-points-big")).toContainText("7");
    await expect(page.locator(".community-log-item .community-points-chip").first().locator("img.community-points-coin")).toHaveCount(1);
    await page.getByRole("heading", { name: /Your Finds/ }).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-history.png", { fullPage: false });
  });

  const WALK_PROGRESS = { "loughton-pub-crawl": { reached: [0, 1], startedAt: 1, completedAt: null }, "save-the-forest": { reached: [0], startedAt: 2, completedAt: 3 } };

  test("the signed-in Community page shows the walks started: stops reached on one, Done on another, nothing before any is started", async ({ page }) => {
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-walks" }, reports: [] });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("[data-hero='walks']")).toBeHidden();
    await page.evaluate((value) => { localStorage.setItem("ff-walk-progress-v1", JSON.stringify(value)); }, WALK_PROGRESS);
    await page.reload();
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks());
    const walks = page.locator("[data-hero='walks']");
    await expect(walks).toContainText("Your walks");
    await expect(walks.locator("[data-walk-progress='loughton-pub-crawl']")).toContainText("2 of 5 stops");
    await expect(walks.locator("[data-walk-progress='save-the-forest']")).toContainText("Done");
    await expect(walks.getByRole("heading", { name: "Your walks" })).toBeVisible();
    await expect(walks.locator("[data-walk-progress='loughton-pub-crawl'] .walk-progress-ring")).toBeVisible();
    await walks.locator("[data-walk-progress='loughton-pub-crawl'] a").click();
    await expect(page).toHaveURL(/\/walks\/loughton-pub-crawl$/);
  });

  test("Your walks counts a curated walk's trees too: a stop and a reached tree of Save the Forest read 2 of 5 stops", async ({ page }) => {
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-walks" }, reports: [] });
    await page.addInitScript(() => {
      localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ "save-the-forest": { reached: [0], startedAt: 2, completedAt: null } }));
      localStorage.setItem("ff-walk-checkpoints-v1", JSON.stringify({ "save-the-forest": ["save-the-forest#1"] }));
    });
    await setup(page, "/community");
    await expect(page.locator("[data-walk-progress='save-the-forest']")).toContainText("2 of 5 stops");
  });

  test("snapshot: community screen, signed in with walk progress", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript((value) => localStorage.setItem("ff-walk-progress-v1", JSON.stringify(value)), WALK_PROGRESS);
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-walks" }, reports: [] });
    await setup(page, "/community");
    await expect(page.locator("[data-hero='walks']")).toContainText("Your walks");
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-walks.png", { fullPage: false });
  });

  test("snapshot: community screen, signed in with a provider picture", async ({ page }) => {
    const PICTURE = "https://pictures.example.test/sam.png";
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.route(PICTURE, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot", picture: PICTURE } });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", PICTURE);
    await expect(page.locator("#communitySignOut")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-picture.png", { fullPage: false });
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

  test("on a narrow phone the coin button never covers a find's outcome", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-pending-01", status: "VERIFIED", ts: now - 60_000 },
      }));
    }, { now: FROZEN_NOW.getTime() });
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    const item = page.locator(".community-log-item").first();
    await expect(item.locator(".community-pill")).toHaveText("Awaiting a second opinion");
    await item.scrollIntoViewIfNeeded();
    const pill = await item.locator(".community-pill").boundingBox();
    const toggle = await item.locator(".community-find-toggle").boundingBox();
    expect(pill.x + pill.width).toBeLessThanOrEqual(toggle.x);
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
    await expect(treeRow.locator("img.community-log-cat-icon")).toBeVisible();
    const placeRow = rows.filter({ hasText: "Bald Faced Stag" });
    await expect(placeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(placeRow.locator("img.community-log-cat-icon")).toBeVisible();
    const feedbackRow = rows.filter({ hasText: "A note" });
    await expect(feedbackRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(feedbackRow.locator("img.community-log-cat-icon")).toHaveCount(0);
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

  test("snapshot: community screen, three finds, check-trees row hidden", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-finds-three")) return;
      localStorage.setItem("seeded-finds-three", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "snap-three-a", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        "tree:2": { id: "snap-three-b", kind: "tree", status: "VERIFIED", ts: now - 120_000 },
        "tree:3": { id: "snap-three-c", kind: "tree", status: "VERIFIED", ts: now - 180_000 },
      }));
    }, { now });
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await expect(page.locator(".community-action-row")).toBeHidden();
    await expect(page.locator(".community-action-row")).toHaveAttribute("hidden", "");
    await expect(page.locator("a.community-intro")).toBeVisible();
    await settle(page);
    await expect(page.locator(".community-actions")).toHaveScreenshot("community-check-trees-hidden.png");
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

  test("a Your Finds tile shows a visible focus ring when its link is reached with Tab", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey }) => {
      if (localStorage.getItem("seeded-focus-ring")) return;
      localStorage.setItem("seeded-focus-ring", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "focus-ring-tree", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}` });
    await mockCommunity(page, { me: { signedIn: false } });
    await openYourFindsLog(page, 1);
    const link = page.locator(".community-log-name a");
    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    const ring = await link.evaluate((a) => {
      const own = getComputedStyle(a);
      const tile = getComputedStyle(a.closest(".community-log-item"));
      const shows = (s) => s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
      return { own: shows(own), tile: shows(tile) };
    });
    expect(ring.own || ring.tile, "the focused link or its tile draws a ring").toBe(true);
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
    await expect.poll(() => pressed.evaluate((el) => getComputedStyle(el, "::before").borderTopColor)).toBe(await token(page, "reported-amber"));
    await expect.poll(() => pressed.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(await transparent(page));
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

  test("snapshot: community screen, Your Finds with an earlier register-paid report beside the newest on the same tree", async ({ page }) => {
    const now = FROZEN_NOW.getTime();
    const target = `tree:${FIXTURE_TREE.recordNumber}`;
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now, treeKey }) => {
      if (localStorage.getItem("seeded-older-paid")) return;
      localStorage.setItem("seeded-older-paid", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ [treeKey]: { id: "snap-newest-0001", kind: "tree", status: "VERIFIED", ts: now - 60_000 } }));
    }, { now, treeKey: target });
    await mockCommunity(page, {
      me: { signedIn: false },
      score: { ...SCORE, points: 12 },
      reports: [
        { id: "snap-newest-0001", kind: "tree", target, status: "VERIFIED", ts: now - 60_000, outcome: "pending", adventurePaid: false, firstPaid: true, confirmPaid: false, superseded: false },
        { id: "snap-older-00001", kind: "tree", target, status: "NOT_HERE", ts: now - 86_400_000 * 3, outcome: "validated", adventurePaid: false, firstPaid: false, confirmPaid: false, superseded: false },
      ],
    });
    await openYourFindsLog(page, 2);
    const older = page.locator(".community-log-item", { hasText: "No tree found here" });
    await older.locator(".community-find-toggle").click();
    await expect(older).toContainText("The City of London register agrees");
    await expect(page.locator(".community-log-item", { hasText: "Verified here" }).locator(".community-find-toggle")).toContainText("+2");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-older-register-paid.png");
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

  test("snapshot: community screen, signed in, account data loading", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" } });
    // The account's score and report list never answer, so the hero and log hold their skeleton for the shot.
    await page.route(MINE_URL, () => new Promise(() => {}));
    // The app gives up on the skeleton after 6 s, which a slow run can reach before the shot: hold that timer.
    await page.addInitScript(() => {
      const realSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = (fn, delay, ...args) => (delay === 6000 ? 0 : realSetTimeout(fn, delay, ...args));
    });
    await setup(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityContributions.is-loading")).toBeVisible();
    await expect(page.locator("#communityLog.is-loading")).toBeVisible();
    await expect(page.locator(".community-empty")).toHaveCount(0);
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-loading.png", { fullPage: false, animations: "disabled" });
  });

  test("snapshot: community screen, signed in, cached view while refreshing", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(({ now }) => {
      // The held sign-in check must not give up (the app's 6 s bound) before the shot is taken.
      AbortSignal.timeout = () => new AbortController().signal;
      localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-snapshot" }));
      localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 7, verified: 4, confirmed: 1, generatedAt: 1 }));
      localStorage.setItem("ff-community-log-v1", JSON.stringify({ "cached-snap-0001": "confirmed" }));
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ "tree:90001": { id: "cached-snap-0001", status: "VERIFIED", ts: now - 3_600_000, name: "Tree 90001", counted: true, remote: true } }));
    }, { now: FROZEN_NOW.getTime() });
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" } });
    // The sign-in check and the account's score never answer: the screen stays on what the device already holds.
    await page.route(ME_URL, () => new Promise(() => {}));
    await page.route(MINE_URL, () => new Promise(() => {}));
    await setup(page, "/community");
    await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("7");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-cached-refreshing.png", { fullPage: false, animations: "disabled" });
  });

  test("snapshot: community screen, signed in, sign-in check failed", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-snapshot" })));
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" } });
    await page.route(ME_URL, (route) => route.fulfill({ status: 500, body: "" }));
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in just now.");
    await expect(page.locator("#communityAccount [data-action='community-identity-retry']")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("community-signed-in-check-failed.png", { fullPage: false, animations: "disabled" });
  });

  test("snapshot: community screen, offline sign out", async ({ page, context }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" } });
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    await context.setOffline(true);
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount")).toContainText("You're offline. Signing out needs an internet connection.");
    await settle(page);
    await expect(page).toHaveScreenshot("community-offline-sign-out.png", { fullPage: false });
  });

  test("snapshot: community screen, offline sign in", async ({ page, context }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await expect(page.locator("#communityContributions")).not.toHaveClass(/is-loading/);
    const signIn = page.locator("#communityAccount").getByRole("link", { name: "Sign in" });
    await expect(signIn).toBeVisible();
    await context.setOffline(true);
    await signIn.click();
    await expect(page.locator("#communityAccount").getByText("Signing in needs an internet connection")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("community-offline-sign-in.png", { fullPage: false });
  });

  test("snapshot: community account, identity check failed", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: true, name: "Sam Walker", account: "acct-snapshot" })));
    await mockCommunity(page, { me: { signedIn: true, name: "Sam Walker", account: "acct-snapshot" } });
    await page.route(ME_URL, (route) => route.fulfill({ status: 500, body: "" }));
    await setup(page, "/community");
    const card = page.locator("#communityAccount");
    await expect(page.locator("#communityContributions")).toContainText("Couldn't check your sign-in just now.");
    await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(card.getByRole("link", { name: "Sign in" })).toBeVisible();
    await settle(page);
    await expect(card).toHaveScreenshot("community-account-identity-failed.png", { animations: "disabled" });
  });

  test("snapshot: community account card, signed out", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    const card = page.locator("#communityAccount");
    await expect(card).toContainText("Sign in to take your coins with you");
    await expect(card.getByRole("link", { name: "Sign in" })).toBeVisible();
    await settle(page);
    await expect(card).toHaveScreenshot("community-account-card-signed-out.png", { animations: "disabled" });
  });

  test("snapshot: community account card, Your Finds loading", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await mockCommunity(page, { me: { signedIn: false } });
    // Who is signed in never answers, as in the full-screen loading snapshot, so the card holds its loading line.
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input && input.url;
        if (url && new URL(url, location.href).pathname === "/api/auth/me") return new Promise(() => {});
        return realFetch(input, init);
      };
    });
    await setup(page, "/community");
    await expect(page.locator("#communityLog.is-loading")).toBeVisible();
    await expect(page.locator("#communityLog .community-skel-rows")).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(0);
    await expect(page.locator("#communityAccount")).toBeVisible();
    // While who is signed in is unknown the card shows its shimmering line and the back-up-with-a-code section, not a Sign in link.
    await expect(page.locator("#communityAccount .community-skel-text")).toBeVisible();
    await expect(page.locator("#communityAccount")).toContainText("Or back up with a code instead");
    await expect(page.locator("#communityAccount").getByRole("link", { name: "Sign in" })).toHaveCount(0);
    await settle(page);
    await expect(page.locator("#communityAccount")).toHaveScreenshot("community-account-card-loading.png", { animations: "disabled" });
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

  test("snapshot: dark, community screen, marks grouped", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openMarks(page, { singles: false });
    expect(await page.evaluate(() => document.documentElement.dataset.theme), "the dark theme is applied").toBe("dark");
    await expect.poll(() => markerSizes(page)).toEqual([6]);
    await expect(page.locator(".community-legend")).toContainText("Added by you");
    await settle(page);
    await expectDimmedPinHeads(page, "the group's pin is drawn on the dark map");
    await expect(page).toHaveScreenshot("dark-community-marks-grouped.png", { fullPage: false });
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
      // A phone shows a group of four plus two lone marks: the Community tap keeps every mark on the map rather than zooming past it.
      const onScreen = markers.every((m) => m.screenPt.x > 0 && m.screenPt.y > 0 && m.screenPt.x < state.canvasLogicalWidth && m.screenPt.y < state.canvasLogicalHeight);
      return markers.length > 1 && markers.every((m) => m.items.length < 6) && onScreen;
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

  // With the walker's location shared the Nearby map shows the walking-radius ring; the Community map must not.
  test.describe("with the user's location shared", () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });
    // Standing among places would add "Visited" flags to the marks counted here.
    test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("ff-visit-log-enabled-v1", "0")));
    test("snapshot: community screen, marks grouped with a location and no walking ring", async ({ page }) => {
      await openMarks(page, { singles: true });
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.userInMapArea);
      await expect.poll(() => markerSizes(page)).toEqual([6, 1, 1]);
      await waitForUiToSettle(page);
      await settle(page);
      await expect(page).toHaveScreenshot("community-marks-with-location-no-ring.png", { fullPage: false });
    });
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
  // The cue is held back for someone with no coins and no reports yet (see the "brand-new person" test); these
  // tests are about a walker who has taken part, so they start with a coin.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("ff-community-score-v1")) { localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 1, verified: 1, confirmed: 0, generatedAt: 1 })); localStorage.setItem("ff-community-score-at-v1", String(Date.now())); }
    });
  });

  const treeKey = `tree:${FIXTURE_TREE.recordNumber}`;
  const mine = (status) => ({ id: "a", status, ts: Date.now() });

  async function standAt(page, lat, lon) {
    await page.evaluate(({ lat, lon }) => {
      state.userLocation = { latitude: lat, longitude: lon, accuracy: 5, isDefault: false };
      state.overviewFilters = [];
      selectOverview();
    }, { lat, lon });
  }

  async function openRow(page, { local = {}, entries = {}, place = false, newWalker = false }) {
    await page.addInitScript(({ local, newWalker }) => {
      if (localStorage.getItem("seeded-clue")) return;
      localStorage.setItem("seeded-clue", "1");
      // A brand-new walker has no stored score either, so nothing counts as a coin or a report yet.
      if (newWalker) localStorage.removeItem("ff-community-score-v1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, { local, newWalker });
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

  test("snapshot: Nearby clue, new walker", async ({ page }) => {
    const row = await openRow(page, { newWalker: true });
    // A brand-new walker (no coins, no reports) sees no "Not checked yet" on the row (E2).
    await expect(row.locator(".nearest-community-slot")).not.toContainText("Not checked yet");
    await shoot(page, row, "nearby-clue-new-walker.png");
  });

  // A row held down, shot as its list slot so the sink around it shows. Motion is on for these, because the pressed row
  // sinks only for visitors who allow it. The pressed styles are switched on in the browser's style engine rather than
  // with a held mouse button: a real press goes to whatever is under the pointer when it lands, so a row that shifted
  // after the pointer was placed was never pressed, however long the test then waited. A real held press on a row is
  // covered by 02-overview and 03-selection.
  async function holdDown(page, row, motion = "no-preference") {
    await page.emulateMedia({ reducedMotion: motion });
    await expect(row).toBeVisible();
    // Data still arriving redraws the list, which would replace the row after it has been marked as pressed.
    await waitForNearbyListStable(page);
    await row.scrollIntoViewIfNeeded();
    await row.evaluate((el) => el.setAttribute("data-held", ""));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-held]" });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover", "active"] });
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
    await expect(row).toHaveCSS("background-color", await token(page, "tile-press-bg"));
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
    return { color: ring.borderTopColor, width: ring.borderTopWidth, ownWidth: getComputedStyle(el).borderTopWidth, opacity: ring.opacity, background: getComputedStyle(el).backgroundColor };
  });

  for (const [label, status, cls, colour] of [["verified", "VERIFIED", /is-verified/, "var(--verified-green)"], ["reported", "NOT_HERE", /is-reported/, "var(--reported-amber)"]]) {
    test(`a ${label} Nearby row beyond the walking radius keeps its ${label === "verified" ? "green" : "amber"} ring, drawn quieter than inside the radius`, async ({ page }) => {
      const { row, inside } = await beyondRadiusRow(page, status);
      await expect(row).toHaveClass(cls);
      const beyond = await ringOf(row);
      const want = await renderedColor(page, colour);
      expect(inside.color).toBe(want);
      expect(Number(inside.opacity), "inside the radius the ring is at its resting strength").toBe(RING_RESTING_OPACITY);
      expect(beyond.color, "beyond it the ring is the same colour").toBe(want);
      expect(beyond.width, "and as thick as inside the radius").toBe(inside.width);
      expect(Number(beyond.opacity), "but quieter, at the beyond-radius strength").toBe(RING_BEYOND_RADIUS_OPACITY);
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
  // The cue is held back for someone with no coins and no reports yet (see the "brand-new person" test); these
  // tests are about a walker who has taken part, so they start with a coin.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("ff-community-score-v1")) { localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 1, verified: 1, confirmed: 0, generatedAt: 1 })); localStorage.setItem("ff-community-score-at-v1", String(Date.now())); }
    });
  });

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

  test("snapshot: Nearby, thank-you line after verifying a tree", async ({ page }) => {
    // Hold the line's 7 s removal timer, so the frame cannot be taken after it has gone.
    await page.addInitScript(() => {
      const real = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => (ms === 7000 ? 0 : real(fn, ms, ...args));
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const row = await rewardRow(page, { status: "VERIFIED", state: "is-just-verified", at: 0 });
    const thanks = page.locator("#inspectorBody #communityThanks");
    await expect(thanks).toHaveText("Verified. Thanks, that's one more checked.");
    await expect(row).not.toHaveClass(/is-just-verified/);
    await settle(page);
    await thanks.scrollIntoViewIfNeeded();
    await expect(thanks).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot("nearby-thanks-after-tree-check.png", { fullPage: false });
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
        // A row that carries the class before its animations exist, or one that is rendered again, must not be left to
        // play out (the class is cleared when the wash ends).
        // It stays armed afterwards too: a live refresh of the list moves the row, which starts its animations afresh.
        row.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = time; });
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

  // Live refreshes of the Nearby list (data arriving, a location fix, the hold ending) rebuild it in place. One that
  // lands during the slide back cuts that slide short, and one that lands during the reward moves the row, which
  // restarts its animations. Either way the row must still play its reward through. The reward lasts about two
  // seconds, so the page records that it played to its end rather than the test looking for it in time.
  async function reportPlaceAndRecordReward(page, arrange) {
    await openPlacePage(page);
    await page.click(".community-check-place .community-or");
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.fill(".community-note-input", "Shutters down since September");
    await page.evaluate((row) => {
      window.__reward = { played: false, cancelled: false };
      const note = (key) => (event) => {
        if (event.animationName === "nearest-wash" && event.target.matches(row)) window.__reward[key] = true;
      };
      document.addEventListener("animationend", note("played"), true);
      document.addEventListener("animationcancel", note("cancelled"), true);
    }, PLACE_ROW);
    await page.evaluate(arrange, PLACE_ROW);
    await page.click("[data-action='community-send-place']");
    await page.waitForFunction(() => window.__reward.played);
  }

  test("the Nearby row still plays its reward when the list refreshes while the screen slides back", async ({ page }) => {
    await reportPlaceAndRecordReward(page, () => {
      const watch = new MutationObserver(() => {
        if (!document.querySelector(".inspector-screen-ghost")) return;
        watch.disconnect();
        selectOverview();
      });
      watch.observe(document.body, { childList: true, subtree: true });
    });
  });

  test("the Nearby row still plays its reward when a location fix refreshes the list mid-reward", async ({ page }) => {
    await reportPlaceAndRecordReward(page, (row) => {
      const refresh = (event) => {
        if (event.animationName !== "nearest-wash" || !event.target.matches(row)) return;
        document.removeEventListener("animationstart", refresh);
        // A few steps on: the distances change, so the list is rebuilt around the same rows.
        const latitude = state.userLocation.latitude + 0.0002;
        const { longitude } = state.userLocation;
        state.userLocation = { ...state.userLocation, latitude, point: projectLonLat(longitude, latitude) };
        selectOverview();
      };
      document.addEventListener("animationstart", refresh);
    });
    // The refresh really did move the row while it was playing; without that this test proves nothing.
    expect(await page.evaluate(() => window.__reward.cancelled)).toBe(true);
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
    const toggle = row.getByRole("button", { name: "+2 coins, English Oak: why?" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row.locator(".community-find-points")).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = row.locator(".community-find-points");
    await expect(panel).toContainText("+2 coins earned so far");
    await expect(panel).toContainText("Verified a tree you stood next to within 10m");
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
    await expect(panel).toContainText("outside the 10m check zone");
    await expect(panel).toContainText("+0");
    await expect(panel).not.toContainText("earned so far");
  });

  test("a keyboard user keeps their place on a find's toggle when the list redraws", async ({ page }) => {
    await seedFinds(page, VERIFIED_CONFIRMED, CONFIRMED_REPORT);
    await openYourFindsLog(page, 2);
    const toggle = rowFor(page, "English Oak").locator(".community-find-toggle");
    await toggle.focus();
    // Opening the find with the keyboard changes what the list shows, so the redraw has something to rebuild.
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const key = await toggle.getAttribute("data-key");
    const old = await toggle.elementHandle();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("outbox:change", { detail: { pending: 0 } })));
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
    await expect(row.getByRole("button", { name: "? coins not known, Tree #900004: why?" })).toBeVisible();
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
    // The three boxes are read in one task. Reading them with separate boundingBox() calls took each at a different
    // instant, so a sheet still easing back (a sub-pixel shift between two reads) made the panel look 0.6px above the
    // toggle although the layout is exact; only their positions relative to each other are the behaviour checked.
    const { toggle, status, panel } = await row.evaluate((el) => {
      const box = (selector) => { const r = el.querySelector(selector).getBoundingClientRect(); return { y: r.y, height: r.height }; };
      return { toggle: box(".community-find-toggle"), status: box(".community-log-status"), panel: box(".community-find-points") };
    });
    expect(toggle.y, "the toggle starts below the status line").toBeGreaterThanOrEqual(status.y + status.height - 0.5);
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
    await expect(rowFor(page, "Tree #900002").locator(".community-find-points")).toContainText(/Can still arrive later.*The City of London register agrees \+10/);
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-rows-expanded-later.png");
  });

  // The server says what it paid per report (firstPaid, confirmPaid, superseded; the app reads them only when all three are there).
  const paidReport = (find, extra) => ({ id: find.value.id, kind: "tree", target: find.key, status: find.value.status, ts: 1, outcome: "pending", firstPaid: false, confirmPaid: false, superseded: false, ...extra });

  test("snapshot: community screen, Your Finds rows expanded with first-check and confirmation coins", async ({ page }) => {
    const finds = [
      { key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-both", kind: "tree", status: "VERIFIED" } },
      { key: "tree:900002", value: { id: "snap-paid-first", kind: "tree", status: "VERIFIED" } },
      { key: "tree:900003", value: { id: "snap-paid-review", kind: "tree", status: "VERIFIED" } },
    ];
    await seedFinds(page, finds, [
      paidReport(finds[0], { outcome: "confirmed", firstPaid: true, confirmPaid: true }),
      paidReport(finds[1], { firstPaid: true }),
      paidReport(finds[2], { outcome: "review", confirmPaid: true }),
    ]);
    await openYourFindsLog(page, 3);
    await openRow(page, rowFor(page, "English Oak"));
    await openRow(page, rowFor(page, "Tree #900002"));
    await openRow(page, rowFor(page, "Tree #900003"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("First to check this tree");
    await expect(rowFor(page, "Tree #900002").locator(".community-find-points")).toContainText("Another person confirms the same tree");
    await expect(rowFor(page, "Tree #900003").locator(".community-find-points")).toContainText("Another person confirmed the same tree");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-rows-expanded-first-check.png");
  });

  test("snapshot: community screen, Your Finds row expanded for a pin-off check", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-pin-off", kind: "tree", status: "VERIFIED_OFFSET" } }];
    await seedFinds(page, finds, [paidReport(finds[0], { firstPaid: true })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak")).toContainText("Verified here, pin a bit off");
    await expect(page.locator("#communityLog")).toContainText("Verified a tree within 30m of its pin");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-pin-off.png");
  });

  test("snapshot: community screen, Your Finds adventure row expanded with first-check coin", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-adventure", kind: "tree", status: "VERIFIED", adventure: true } }];
    await seedFinds(page, finds, [paidReport(finds[0], { adventurePaid: true, firstPaid: true })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("First nearby-tree adventure");
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("First to check this tree");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-adventure-first-check.png");
  });

  test("snapshot: community screen, Your Finds flipped tree row expanded with first-check coin", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-flipped", kind: "tree", status: "NOT_HERE" } }];
    await seedFinds(page, finds, [paidReport(finds[0], { firstPaid: true })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("First to check this tree");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-flipped-first-check.png");
  });

  test("snapshot: community screen, Your Finds far row expanded with an earlier first-check coin", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-far", kind: "tree", status: "VERIFIED", far: true } }];
    await seedFinds(page, finds, [paidReport(finds[0], { firstPaid: true })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("earned nothing itself");
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("First to check this tree");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-far-first-check.png");
  });

  test("snapshot: community screen, Your Finds superseded row expanded", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-superseded", kind: "tree", status: "VERIFIED" } }];
    await seedFinds(page, finds, [paidReport(finds[0], { superseded: true })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("counts instead");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-superseded.png");
  });

  test("snapshot: community screen, Your Finds superseded row expanded after the register agreed", async ({ page }) => {
    const finds = [{ key: `tree:${FIXTURE_TREE.recordNumber}`, value: { id: "snap-paid-superseded-validated", kind: "tree", status: "NOT_HERE" } }];
    await seedFinds(page, finds, [paidReport(finds[0], { superseded: true, outcome: "validated" })]);
    await openYourFindsLog(page, 1);
    await openRow(page, rowFor(page, "English Oak"));
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("this check itself adds no");
    await expect(rowFor(page, "English Oak").locator(".community-find-points")).toContainText("The City of London register agrees");
    await expect(page.locator("#communityLog")).toHaveScreenshot("community-your-finds-row-expanded-superseded-validated.png");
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
    const plural = await page.evaluate(() => POINTS_CURRENCY.plural);
    await expect(rowFor(page, "Bald Faced Stag").locator(".community-find-points")).toContainText(`A place report earns ${plural} only once it is confirmed.`);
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
    await expect(tile).toHaveCSS("background-color", await token(page, "tile-press-bg"));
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
    // Nothing stored on the device: a device holding finds would draw them at once (cache first) rather than show the skeleton.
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

test.describe("Community hero spacing", () => {
  // The box's top, left and right gaps to its first visible content (medal, rank text, points) are equal.
  async function insets(page) {
    return page.evaluate(() => {
      const hero = document.getElementById("communityContributions");
      const box = hero.getBoundingClientRect();
      const visible = [...hero.querySelectorAll(".community-rank-card > *, [data-hero='note']")].filter((el) => {
        const r = el.getBoundingClientRect();
        return !el.hidden && r.width > 0 && r.height > 0;
      });
      // Every part of the rank row (medal, rank text, points) starts at the top inset, not just the tallest one.
      const top = Math.max(...visible.map((el) => el.getBoundingClientRect().top));
      const left = Math.min(...visible.map((el) => el.getBoundingClientRect().left));
      const right = Math.max(...visible.map((el) => el.getBoundingClientRect().right));
      const cs = getComputedStyle(hero);
      return { top: top - box.top - parseFloat(cs.borderTopWidth), left: left - box.left - parseFloat(cs.borderLeftWidth), right: box.right - right - parseFloat(cs.borderRightWidth) };
    });
  }
  for (const state of ["drawn", "loading", "note"]) {
    test(`the hero keeps equal top and side spacing, ${state}`, async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem("ff-community-account-v1", JSON.stringify({ signedIn: false }));
        localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 5, verified: 1, confirmed: 1, generatedAt: 1 }));
      });
      await mockCommunity(page, { me: { signedIn: false } });
      await setup(page, "/community");
      await expect(page.locator("#communityContributions [data-hero='points']")).toHaveText("7");
      if (state !== "drawn") await page.evaluate((s) => communityResetHosts(s === "note" ? "Couldn't check your sign-in just now." : ""), state);
      if (state === "note") {
        const note = await page.evaluate(() => { const n = document.querySelector("#communityContributions [data-hero='note']"); const r = n.getBoundingClientRect(); const h = n.parentElement.getBoundingClientRect(); return { top: r.top - h.top, left: r.left - h.left }; });
          expect(Math.abs(note.top - note.left)).toBeLessThanOrEqual(1);
        return;
      }
      const gap = await insets(page);
      expect(Math.abs(gap.top - gap.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(gap.right - gap.left)).toBeLessThanOrEqual(1);
    });
  }
});

// The tree page's verified chip.
test.describe("Tree verified chip snapshots", () => {
  async function openConfirmedTree(page) {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    await mockCommunity(page, { me: { signedIn: false } });
    // Registered after mockCommunity, so this overlay wins over its empty one.
    await page.route(OVERLAY_ENTRIES, (route) =>
      route.fulfill(json({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 3, t: 1 } } })));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const chip = page.locator(".detail-top-row .community-verified-chip");
    await expect(chip).toHaveAttribute("aria-label", "Verified by 3 people");
    await expect(chip).toContainText("3");
    await settle(page);
    await expect(chip).toBeInViewport({ ratio: 1 });
    return chip;
  }

  test("snapshot: tree detail, verified chip", async ({ page }) => {
    await openConfirmedTree(page);
    await expect(page).toHaveScreenshot("tree-detail-verified-chip.png", { fullPage: false });
  });

  test("snapshot: tree detail, verified chip opened", async ({ page }) => {
    const chip = await openConfirmedTree(page);
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#communityVerifiedDetail")).toBeVisible();
    await expect(page.locator("#communityVerifiedDetail")).toContainText("3 people have confirmed");
    await settle(page);
    await expect(page).toHaveScreenshot("tree-detail-verified-chip-opened.png", { fullPage: false });
  });
});

// What "Restore" answers under "Back up with a code" (js/community.js communityRestore).
test.describe("Recovery code restore result snapshots", () => {
  const OWN_ID = "owndevice0000000000000ab";
  const CODE = "restoredid1234567890abcd";
  const RESTORE_URL = new RegExp(`/api/community/overlay\\?me=${CODE}`);

  async function openBackup(page) {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript((id) => localStorage.setItem("ff-community-device-v1", id), OWN_ID);
    await mockCommunity(page, { me: { signedIn: false } });
    await setup(page, "/community");
    await page.locator(".community-recover summary").click();
    await expect(page.locator("#communityRestoreInput")).toBeVisible();
  }

  async function restore(page, code, message, file) {
    await page.fill("#communityRestoreInput", code);
    await page.click("[data-action='community-restore']");
    const status = page.locator("#communityRecoveryStatus");
    await expect(status).toHaveText(message);
    await page.locator("#communityRestoreInput").blur();
    await settle(page);
    await status.scrollIntoViewIfNeeded();
    await expect(status).toBeInViewport();
    await expect(page).toHaveScreenshot(file, { fullPage: false });
  }

  async function mockRestored(page, reports) {
    await page.route(RESTORE_URL, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list")
      ? { generatedAt: 1, reports }
      : { ...SCORE, points: reports.length ? 12 : 0, reports: reports.length, verified: reports.length })));
  }

  test("snapshot: community screen, recovery code restored", async ({ page }) => {
    await openBackup(page);
    await mockRestored(page, [{ id: "r-old-1", kind: "tree", target: "tree:77", status: "VERIFIED", ts: FROZEN_NOW.getTime() - 86_400_000, outcome: "confirmed" }]);
    await restore(page, CODE, "Restored. 1 report found.", "community-restore-success.png");
  });

  test("snapshot: community screen, recovery code with no reports, nothing changed", async ({ page }) => {
    await openBackup(page);
    await mockRestored(page, []);
    await restore(page, CODE, "No reports found for that code. Check it and try again. Nothing on this device has changed.", "community-restore-code-unchanged.png");
  });

  test("snapshot: community screen, recovery code not recognised", async ({ page }) => {
    await openBackup(page);
    await restore(page, "nonsense!", /doesn't look like a recovery code/, "community-restore-bad-code.png");
  });

  test("snapshot: community screen, recovery code restore offline", async ({ page, context }) => {
    await openBackup(page);
    await context.setOffline(true);
    await restore(page, CODE, "Connect to the internet to restore your progress.", "community-restore-offline.png");
  });

  test("snapshot: community screen, recovery code restore failed", async ({ page }) => {
    await openBackup(page);
    // The request never reaching the server; an error status is not reported as a failure today.
    await page.route(RESTORE_URL, (route) => route.abort());
    await restore(page, CODE, "Couldn't restore right now. Please try again.", "community-restore-failed.png");
  });
});
