// @ts-check
// Three people have agreed where a tree moved to: the map, the Nearby list, search and the tree's page use the new
// position, and the page keeps the register number and listed position. Baselines for "snapshot:" tests are CI's.
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const TARGET = `tree:${FIXTURE_TREE.recordNumber}`;
const LABEL = "Moved, confirmed by 3 people";

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-15T10:00:00Z"));
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
});

const fixturePosition = (page) => page.evaluate((record) => {
  const tree = state.trees.find((t) => String(t.recordNumber) === record);
  return { latitude: tree.latitude, longitude: tree.longitude };
}, FIXTURE_TREE.recordNumber);

// The shared overlay, as the service worker hands it to an open page: confirmed 120 m north of the listed spot.
async function pushConfirmed(page, listed) {
  const moved = { latitude: listed.latitude + 120 / 110540, longitude: listed.longitude };
  const entry = { s: "questioned", st: "MOVED", moved: true, n: 3, t: 1, tlat: listed.latitude, tlon: listed.longitude, lat: moved.latitude, lon: moved.longitude };
  await page.evaluate(({ target, value }) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data: { generatedAt: Date.now(), entries: { [target]: value } } } }));
  }, { target: TARGET, value: entry });
  await expect.poll(async () => (await fixturePosition(page)).latitude).toBeCloseTo(moved.latitude, 6);
  return moved;
}

async function openMovedTree(page) {
  await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  const listed = await fixturePosition(page);
  const moved = await pushConfirmed(page, listed);
  return { listed, moved };
}

test.describe("A tree confirmed as moved", () => {
  test("its page says who confirmed it and keeps the register number and listed position", async ({ page }) => {
    const { listed, moved } = await openMovedTree(page);
    const block = page.locator(".community-moved-confirmed");
    await expect(block).toContainText(LABEL);
    await expect(block).toContainText(`Listed position: ${listed.latitude.toFixed(5)}, ${listed.longitude.toFixed(5)}`);
    await expect(block).toContainText(`Register record ${FIXTURE_TREE.recordNumber}. The official record is unchanged.`);
    await expect(page.locator("#inspectorBody")).not.toContainText("Questioned by the community");
    // Open in Maps (and with it directions) goes to where the tree was found.
    await expect(page.locator(".detail-top-row").getByRole("link", { name: "Open in Maps" })).toHaveAttribute("href", new RegExp(`q=${moved.latitude.toFixed(6)}`));
  });

  test("the Nearby distance, search and the route use the new position, and the listed one returns if the move is withdrawn", async ({ page, context }) => {
    await setup(page, "/nearby");
    const listed = await fixturePosition(page);
    const moved = await pushConfirmed(page, listed);
    await context.setGeolocation({ ...moved, accuracy: 8 });
    await page.waitForFunction((lat) => Math.abs((state.userLocation || {}).latitude - lat) < 1e-5, moved.latitude);
    const found = await page.evaluate((record) => {
      const entry = ensureSearchIndex().find((e) => e.type === "tree" && String(e.item.recordNumber) === record);
      const near = nearestTreesTo(state.userLocation.latitude, state.userLocation.longitude, 1)[0];
      return { searchLatitude: entry.item.latitude, nearest: String(near.tree.recordNumber), metres: near.metres };
    }, FIXTURE_TREE.recordNumber);
    expect(found.searchLatitude).toBeCloseTo(moved.latitude, 6);
    expect(found.nearest).toBe(FIXTURE_TREE.recordNumber);
    expect(found.metres).toBeLessThan(5);
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data: { generatedAt: Date.now(), entries: {} } } })));
    await expect.poll(async () => (await fixturePosition(page)).latitude).toBeCloseTo(listed.latitude, 6);
  });

  test("snapshot: tree page, moved and confirmed by the community", async ({ page }) => {
    await openMovedTree(page);
    await expect(page.locator(".community-moved-confirmed")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("community-moved-confirmed-page.png", { fullPage: false });
  });

  test("snapshot: map, a tree drawn at its confirmed new position with its label", async ({ page, context }) => {
    await setup(page, "/nearby");
    const moved = await pushConfirmed(page, await fixturePosition(page));
    // Standing a few steps east, so the You marker does not cover the pin.
    await context.setGeolocation({ ...moved, longitude: moved.longitude + 0.0004, accuracy: 8 });
    await page.waitForFunction((lat) => Math.abs((state.userLocation || {}).latitude - lat) < 1e-5, moved.latitude);
    await waitForUiToSettle(page);
    // Frame the listed and new spots, then zoom until the label shows (the move is clear on screen).
    const framed = await page.evaluate(() => {
      const [move] = communityConfirmedMoves;
      stopViewportAnimation();
      fitToPoints([move.listedPoint, move.point], false, { focusVisibleArea: true, assumeInspectorOpen: true, padding: 60 });
      const gap = () => {
        const a = worldToScreen(move.listedPoint);
        const b = worldToScreen(move.point);
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const alone = () => buildActiveMapMarkers(worldToScreen).some((m) => m.items.length === 1 && m.items[0] === move.tree);
      for (let step = 0; step < 60 && (gap() < 60 * pixelRatio() || !alone()); step += 1) {
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 1.15;
        for (let i = 0; i < 2; i += 1) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
      }
      requestDraw();
      return gap() >= 34 * pixelRatio() && alone();
    });
    expect(framed).toBe(true);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("community-moved-confirmed-map.png", { fullPage: false });
  });

  test("your own problem report still shows on a moved tree", async ({ page }) => {
    await openMovedTree(page);
    await page.evaluate((target) => {
      communityWriteLocal({ ...communityReadLocal(), [target]: { id: "report-own-1", status: "NOT_HERE", ts: Date.now() } });
      communityRefreshStatusSlots();
    }, TARGET);
    await expect(page.getByRole("button", { name: "You reported a problem with this tree" })).toBeVisible();
  });

  test("no adventure reward is offered for a moved tree", async ({ page }) => {
    await openMovedTree(page);
    const result = await page.evaluate((target) => {
      localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target, startedAt: Date.now() }));
      const offered = treeAdventureTarget();
      return { active: treeAdventureTargetIsActive(target), offered: offered && offered.target };
    }, TARGET);
    expect(result.active).toBe(false);
    expect(result.offered).not.toBe(TARGET);
  });

  test("a walk checkpoint for a moved tree is where its check card says the tree is", async ({ page }) => {
    await setup(page, "/walks/save-the-forest");
    await page.waitForFunction(() => walkCheckpointsData && state.trees.length);
    const before = await page.evaluate(() => {
      const cp = checkpointsFor("save-the-forest", walkCheckpointsData).find((item) => item.feature.recordNumber != null);
      const tree = state.trees.find((t) => String(t.recordNumber) === String(cp.feature.recordNumber));
      return { order: cp.order, lat: cp.lat, record: String(tree.recordNumber), latitude: tree.latitude, longitude: tree.longitude };
    });
    const read = () => page.evaluate((order) => checkpointsFor("save-the-forest", walkCheckpointsData).find((item) => item.order === order).lat, before.order);
    const push = (entries) => page.evaluate((value) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data: { generatedAt: Date.now(), entries: value } } })), entries);
    const lat = before.latitude + 60 / 110540;
    await push({ [`tree:${before.record}`]: { s: "questioned", st: "MOVED", moved: true, n: 3, t: 1, tlat: before.latitude, tlon: before.longitude, lat, lon: before.longitude } });
    await expect.poll(read).toBeCloseTo(lat, 6);
    await push({});
    await expect.poll(read).toBeCloseTo(before.lat, 6);
  });

  for (const [screen, open, field] of [
    ["Search", () => openSearchScreen(), "#inspectorBody input"],
    ["Filters", () => openFiltersScreen(), "#onboardingOverlay"],
  ]) {
    test(`a move arriving while ${screen} is open over the tree leaves ${screen} in place`, async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      const listed = await fixturePosition(page);
      await page.evaluate(open);
      await expect(page.locator(field).first()).toBeVisible();
      await pushConfirmed(page, listed);
      await waitForUiToSettle(page);
      await expect(page.locator(field).first()).toBeVisible();
    });
  }
});
