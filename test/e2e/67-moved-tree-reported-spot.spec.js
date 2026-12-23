// @ts-check
// A tree people say has moved: the tree's page shows where they say it is beside the official record, a walker at
// that spot can verify it there (+10 coins), and the Nearby list offers it where people say it is. The overlay and the
// report endpoint are mocked at the network boundary; the walker's position is moved with the browser's geolocation.
// Baselines for the "snapshot:" tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const OVERLAY_URL = "**/api/community/overlay";
const REPORT_URL = "**/api/community/report";
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const TARGET = `tree:${FIXTURE_TREE.recordNumber}`;
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FROZEN_NOW);
  await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
});

// The fixture tree's own position, and a reported spot 120 m north of it.
async function movedSpots(page) {
  const listed = await page.evaluate((record) => {
    const tree = state.trees.find((t) => String(t.recordNumber) === record);
    return { latitude: tree.latitude, longitude: tree.longitude };
  }, FIXTURE_TREE.recordNumber);
  return { listed, reported: { latitude: listed.latitude + 120 / 110540, longitude: listed.longitude } };
}

// The shared overlay as the service worker hands it to an open page.
async function pushMoved(page, spots, extra = {}) {
  const entry = { s: "questioned", st: "MOVED", n: 2, t: 1, tlat: spots.listed.latitude, tlon: spots.listed.longitude, lat: spots.reported.latitude, lon: spots.reported.longitude, ...extra };
  await page.evaluate(({ target, value }) => {
    const data = { generatedAt: Date.now(), entries: { [target]: value } };
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data } }));
  }, { target: TARGET, value: entry });
}

async function walkTo(page, context, at, accuracy = 8) {
  await context.setGeolocation({ latitude: at.latitude, longitude: at.longitude, accuracy });
}

// A point `metres` north of another.
const northOf = (at, metres) => ({ latitude: at.latitude + metres / 110540, longitude: at.longitude });

async function openMovedTree(page, context, walkerAt, accuracy = 8) {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const spots = await movedSpots(page);
  await walkTo(page, context, walkerAt === "reported" ? spots.reported : spots.listed, accuracy);
  await pushMoved(page, spots);
  await expect(page.locator(".community-moved")).toBeVisible();
  return spots;
}

test.describe("A tree people say has moved", () => {
  test("its page explains it, shows the two spots and asks a walker far from the reported spot to walk there", async ({ page, context }) => {
    await openMovedTree(page, context, "listed");
    const block = page.locator(".community-moved");
    await expect(block).toContainText("Questioned by the community");
    await expect(block).toContainText("People say this tree is at a different place from where the register has it.");
    await expect(block).toContainText("The official record is unchanged.");
    await expect(block).toContainText("2 people have reported it");
    const figure = block.getByRole("img", { name: "Where people say this tree is" });
    await expect(figure).toBeVisible();
    await expect(block.getByRole("button", { name: "See the reported spot" })).toBeVisible();
    await expect(block.getByRole("link", { name: "Open in Maps" })).toBeVisible();
    const verify = block.getByRole("button", { name: /Verify the new location/ });
    await expect(verify).toContainText("+10");
    await expect(verify).toHaveAttribute("aria-disabled", "true");
    await expect(block.locator("[data-moved-guide]")).toContainText(/Walk to the reported spot to verify it, \d+m away/);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
  });

  test("a walker at the reported spot can verify it, and the report names the listed spot and their own fix", async ({ page, context }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill(json({ ok: true }));
    });
    const spots = await openMovedTree(page, context, "reported");
    const block = page.locator(".community-moved");
    await expect(block.locator("[data-moved-guide]")).toContainText("You're at the reported spot. You can verify it now.");
    const verify = block.getByRole("button", { name: /Verify the new location/ });
    await expect(verify).not.toHaveAttribute("aria-disabled", "true");
    await verify.click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ kind: "tree", target: TARGET, status: "MOVED_CONFIRMED", accuracy: 8 });
    expect(posted[0].targetLat).toBeCloseTo(spots.listed.latitude, 5);
    expect(posted[0].targetLon).toBeCloseTo(spots.listed.longitude, 5);
    expect(posted[0].lat).toBeCloseTo(spots.reported.latitude, 4);
    expect(posted[0].lon).toBeCloseTo(spots.reported.longitude, 4);
    expect(posted[0].newLat).toBeUndefined();
    // The saved report shows in Your Finds, as the other checks do.
    const local = await page.evaluate(() => communityReadLocal());
    expect(local[`moved-confirm:${TARGET}`].status).toBe("MOVED_CONFIRMED");
  });

  test("tapping the action while still walking there sends nothing and repeats the guidance", async ({ page, context }) => {
    let sent = 0;
    await page.route(REPORT_URL, (route) => { sent += 1; return route.fulfill(json({ ok: true })); });
    await openMovedTree(page, context, "listed");
    const guide = page.locator("[data-moved-guide]");
    await expect(guide).toHaveAttribute("aria-live", "polite");
    await page.locator(".community-moved-verify-btn").click({ force: true });
    await expect(guide).toContainText("Walk to the reported spot to verify it");
    expect(sent).toBe(0);
  });

  test("the Nearby list stops offering the tree once the walker has confirmed it", async ({ page, context }) => {
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await openMovedTree(page, context, "reported");
    await page.locator(".community-moved-verify-btn").click();
    await expect(page.locator(".nearest-item").first()).toBeVisible();
    await expect(page.locator(".nearest-item.is-moved-offer")).toHaveCount(0);
    await expect(page.getByText("Reported here")).toHaveCount(0);
  });

  test("the Nearby list offers it where people say it is, with Reported here and the +10 coins", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots);
    const row = page.locator(".nearest-item.is-moved-offer");
    await expect(row).toBeVisible();
    await expect(row).toContainText("Reported here");
    await expect(row).toContainText("+10");
    await expect(row.getByRole("img", { name: "earn 10 coins" })).toBeVisible();
  });

  test("beyond 10 m the Nearby row only says how far the reported spot is, with no prize", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, northOf(spots.reported, 30));
    await pushMoved(page, spots);
    const row = page.locator(".nearest-item", { hasText: /Reported spot, \d+m away/ });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("+10");
    await expect(page.locator(".nearest-item.is-moved-offer")).toHaveCount(0);
  });

  test("when two confirmations have already counted the block drops the coins but still lets a walker confirm", async ({ page, context }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots, { mv: 2 });
    const block = page.locator(".community-moved");
    await expect(block).toContainText("2 people have confirmed it at the reported spot");
    const verify = block.getByRole("button", { name: /Verify the new location/ });
    await expect(verify).toBeVisible();
    await expect(verify).not.toHaveAttribute("aria-disabled", "true");
    await expect(verify).not.toContainText("+10");
    await expect(block).toContainText("The first places for coins are taken. Your check still helps.");
  });

  test("snapshot: tree page, moved by the community, walker far from the reported spot", async ({ page, context }) => {
    await openMovedTree(page, context, "listed");
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-moved-far.png", { fullPage: false });
  });

  test("snapshot: tree page, moved by the community, walker at the reported spot", async ({ page, context }) => {
    await openMovedTree(page, context, "reported");
    await expect(page.locator("[data-moved-guide]")).toContainText("You're at the reported spot");
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-moved-at-spot.png", { fullPage: false });
  });

  test("snapshot: nearby, a moved tree offered at its reported spot", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots);
    await expect(page.locator(".nearest-item.is-moved-offer")).toBeVisible();
    await page.locator(".nearest-item.is-moved-offer").evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-moved-offer.png", { fullPage: false });
  });
});

test.describe("A moved tree: more states", () => {
  const settle = async (page) => { await waitForUiToSettle(page); await settleMapIconsAndDraw(page); };
  const SCORE = { points: 10, reports: 1, verified: 0, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 };
  const LOCAL_KEY = "ff-community-local-v1";
  const confirmedLocal = (extra = {}) => ({ [`moved-confirm:${TARGET}`]: { ...extra, id: "local-moved-confirmed", status: "MOVED_CONFIRMED", ts: new Date("2026-06-15T09:00:00Z").getTime() } });

  test("snapshot: tree page, moved by the community, walker with a coarse GPS fix", async ({ page, context }) => {
    await openMovedTree(page, context, "reported", 60);
    await expect(page.locator("[data-moved-guide]")).toContainText("GPS is only accurate to 60m. Step into the open and wait a moment.");
    await expect(page.locator(".community-moved-verify-btn")).toHaveAttribute("aria-disabled", "true");
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settle(page);
    await expect(page).toHaveScreenshot("tree-moved-coarse-fix.png", { fullPage: false });
  });

  test("snapshot: tree page, moved by the community, already confirmed by this walker", async ({ page, context }) => {
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCAL_KEY, JSON.stringify(confirmedLocal())]);
    await openMovedTree(page, context, "reported");
    await expect(page.locator(".community-moved-reported")).toContainText("You reported: I can see it at the reported spot");
    await expect(page.locator(".community-moved-verify-btn")).toHaveCount(0);
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settle(page);
    await expect(page).toHaveScreenshot("tree-moved-already-confirmed.png", { fullPage: false });
  });

  test("snapshot: nearby, after confirming a moved tree", async ({ page, context }) => {
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await openMovedTree(page, context, "reported");
    // Record the thank-you line the moment it is drawn: a later list refresh takes it away again.
    await page.evaluate(() => {
      new MutationObserver(() => {
        const line = document.getElementById("communityThanks");
        if (line && line.textContent && line.getClientRects().length) window.__thanksShown = line.textContent;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.locator(".community-moved-verify-btn").click();
    await expect.poll(() => page.evaluate(() => window.__thanksShown)).toBe("Verified. Thanks, that's one more checked.");
    await expect(page.locator("#communityAnnounce")).toHaveText("Verified. Thanks, that's one more checked.");
    await expect(page.locator(".nearest-item").first()).toBeVisible();
    await expect(page.locator(".nearest-item.is-moved-offer")).toHaveCount(0);
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-after-moved-confirm.png", { fullPage: false });
  });

  test("snapshot: nearby, a moved tree beyond 10 m shows only the distance", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, northOf(spots.reported, 30));
    await pushMoved(page, spots);
    await expect(page.locator(".nearest-item", { hasText: /Reported spot, \d+m away/ })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-moved-neutral.png", { fullPage: false });
  });

  test("snapshot: tree page, moved by the community, coins already taken", async ({ page, context }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots, { mv: 2 });
    await expect(page.locator(".community-moved-taken")).toContainText("The first places for coins are taken. Your check still helps.");
    const button = page.locator(".community-moved-verify-btn");
    await expect(button).not.toContainText("+10");
    await expect(button).not.toHaveAttribute("aria-disabled", "true");
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await settle(page);
    await expect(page).toHaveScreenshot("tree-moved-coins-taken.png", { fullPage: false });
  });

  test("snapshot: nearby, standing on a reported spot whose coins are taken", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, northOf(spots.reported, 5));
    await pushMoved(page, spots, { mv: 2 });
    const row = page.locator(".nearest-item", { hasText: "At the reported spot" });
    await expect(row).toBeVisible();
    await expect(row).not.toContainText("+10");
    await expect(page.locator(".nearest-item.is-moved-offer")).toHaveCount(0);
    await row.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-moved-coins-taken.png", { fullPage: false });
  });

  test("snapshot: community screen, Your Finds row for a confirmation counted without coins", async ({ page }) => {
    const local = confirmedLocal();
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCAL_KEY, JSON.stringify(local)]);
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list")
      ? { generatedAt: 1, reports: [{ id: "local-moved-confirmed", status: "MOVED_CONFIRMED", kind: "tree", target: TARGET, ts: new Date("2026-06-15T09:00:00Z").getTime(), outcome: "counted" }] }
      : { ...SCORE, points: 0 })));
    await setup(page, "/community");
    const row = page.locator(".community-log-item");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Counted, no coins");
    await row.locator(".community-find-toggle").click();
    await expect(row).toContainText("Counted. The first places for coins were already taken, so no coins.");
    await expect(row).not.toContainText("+10");
    await row.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await settle(page);
    await expect(page).toHaveScreenshot("community-moved-counted-row.png", { fullPage: false });
  });

  test("Your Finds says a confirmation was counted without coins, and why", async ({ page }) => {
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCAL_KEY, JSON.stringify(confirmedLocal())]);
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list")
      ? { generatedAt: 1, reports: [{ id: "local-moved-confirmed", status: "MOVED_CONFIRMED", kind: "tree", target: TARGET, ts: new Date("2026-06-15T09:00:00Z").getTime(), outcome: "counted" }] }
      : { ...SCORE, points: 0 })));
    await setup(page, "/community");
    const row = page.locator(".community-log-item");
    await expect(row).toHaveCount(1);
    await expect(row.locator(".community-pill")).toHaveText("Counted, no coins");
    await row.locator(".community-find-toggle").click();
    await expect(row).toContainText("Counted. The first places for coins were already taken, so no coins.");
    await expect(row).not.toContainText("+10");
  });

  test("a walker's verify and confirmation of the same tree both show in Your Finds", async ({ page }) => {
    const local = { ...confirmedLocal(), [TARGET]: { id: "local-verify", status: "VERIFIED", ts: new Date("2026-06-15T08:00:00Z").getTime() } };
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCAL_KEY, JSON.stringify(local)]);
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 1, reports: [] } : SCORE)));
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(2);
    await expect(page.locator(".community-log-item", { hasText: "I can see it at the reported spot" })).toHaveCount(1);
  });

  test("snapshot: map, a moved tree's Reported here marker and its label", async ({ page, context }) => {
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await walkTo(page, context, spots.reported);
    await pushMoved(page, spots);
    await expect(page.locator(".nearest-item.is-moved-offer")).toBeVisible();
    // Frame both spots closely enough that the label is drawn (the dashed line longer than the disc).
    const framed = await page.evaluate(() => {
      const [moved] = communityMovedReports();
      stopViewportAnimation();
      fitToPoints([moved.listedPoint, moved.point], false, { focusVisibleArea: true, assumeInspectorOpen: true, padding: 60 });
      const gap = () => {
        const a = worldToScreen(moved.listedPoint);
        const b = worldToScreen(moved.point);
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      // Zoom about the middle of the visible map until the dashed line is clearly longer than the disc.
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      for (let step = 0; step < 40 && gap() < 60 * pixelRatio() && state.viewport.scale < 1e9; step += 1) {
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 1.15;
        for (let i = 0; i < 2; i += 1) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
      }
      requestDraw();
      return gap() >= 34 * pixelRatio();
    });
    expect(framed, "the two spots are far enough apart on screen for the label").toBe(true);
    await settle(page);
    await expect(page).toHaveScreenshot("map-moved-reported-here.png", { fullPage: false });
  });

  test("snapshot: community screen, a moved tree's Reported here mark", async ({ page, context }) => {
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 1, reports: [] } : SCORE)));
    await setup(page, "/nearby");
    const spots = await movedSpots(page);
    await pushMoved(page, spots);
    await page.click("#reportToggle");
    await expect(page.locator(".community-legend")).toContainText("Reported here");
    await settle(page);
    await expect(page).toHaveScreenshot("community-moved-mark.png", { fullPage: false });
  });

  test("snapshot: community screen, Your Finds row for a confirmation at a reported spot", async ({ page }) => {
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [LOCAL_KEY, JSON.stringify(confirmedLocal())]);
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 1, reports: [] } : SCORE)));
    await setup(page, "/community");
    const row = page.locator(".community-log-item");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("I can see it at the reported spot");
    await expect(row).toContainText("Waiting to be checked");
    await expect(row).not.toContainText("Awaiting a second opinion");
    await row.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await settle(page);
    await expect(page).toHaveScreenshot("community-moved-confirmed-row.png", { fullPage: false });
  });
});

test.describe("A moved tree: no location", () => {
  test.use({ permissions: [] });

  test("snapshot: tree page, moved by the community, location off", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const spots = await movedSpots(page);
    await pushMoved(page, spots);
    await expect(page.locator("[data-moved-guide]")).toContainText("Turn on location, then walk to the reported spot to verify it.");
    await page.locator(".community-moved").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-moved-no-location.png", { fullPage: false });
  });
});
