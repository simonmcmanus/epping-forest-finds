// @ts-check
// Picking a place inside an expanded group moves the camera at once and hides the group's other
// members: only the picked place stays on the map.
// Places picked from outside a group are unchanged (the move still waits for the pins' exit fade).
const { test, expect } = require("@playwright/test");
const { setup, tapCanvasPoint, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

// A place's identity on the page. `id` alone is not it: thousands of untagged trees carry id "0" (see treeHashKey),
// so two different trees share one, and a check by id mistakes one for the other. Trees go by record number.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__itemKey = (item) => (item == null ? undefined
      : item.recordNumber != null && item.recordNumber !== "" ? `tree-${item.recordNumber}` : item.id ?? item.name
        // A place with neither (a cow) goes by the key its own route gives it.
        ?? SELECTION_ROUTES.map((route) => { try { return route.toKey(item); } catch { return undefined; } }).find((key) => key != null));
  });
});

const FIND_SMALL_GROUP = `(() => {
  // Pointers merge only where they overlap, so the default view is one big cluster. Zoom in about the
  // centre, step by step, to a camera where a small group is on screen. Its members may not separate
  // within the zoom ceiling: a tap then narrows to them with the ordinary fit.
  const scan = () => {
  const dpr = pixelRatio();
  const markers = buildMapMarkers(activeIconLookup(), worldToScreen).sort((a, b) => a.items.length - b.items.length);
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    // The Nearby list also shows at most state.nearestItemsCount rows, which these tests count against
    // the group, so take the smallest group within that cap.
    if (marker.items.length > state.nearestItemsCount) continue;
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    // A spot on the badge's face that opens it: a lone pin drawn over the face takes the taps it covers,
    // so look for one no pin reaches.
    let point = null;
    for (let y = box.top + box.height / 2; y < box.top + box.height && !point; y += 2 * dpr) {
      for (let x = box.left + 4 * dpr; x < box.left + box.width - 4 * dpr; x += 2 * dpr) {
        const spot = { x, y };
        const hit = findClusterHit(spot);
        if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]
          && findHit(spot, screenToWorld(x, y)).type === "none") { point = spot; break; }
      }
    }
    if (point) return { point, count: marker.items.length };
  }
  return null;
  };
  for (let step = 0; step < 14; step++) {
    const found = scan();
    if (found) return found;
    const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
    const world = screenToWorld(centre.x, centre.y);
    state.viewport.scale *= 1.3;
    for (let i = 0; i < 2; i++) {
      const now = worldToScreen(world);
      state.viewport.tx += centre.x - now.x;
      state.viewport.ty += centre.y - now.y;
    }
    state.emojiScaleAnimated = zoomEmojiScaleTarget();
    settleClusterJoinAnimations();
    draw();
  }
  return null;
})()`;

async function expandSmallGroup(page, { largest = false } = {}) {
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  // A new fix is glided to, not jumped to, and the Nearby set (so the groups) follows the position on the
  // way. Settling does not cover that glide: a group counted during it can lose a member before the tap.
  await page.waitForFunction(() => state.locationGlide == null);
  await waitForUiToSettle(page);
  let find = FIND_SMALL_GROUP;
  if (largest) find = find.replace("a.items.length - b.items.length", "b.items.length - a.items.length");
  const target = await page.evaluate(`(() => { stopViewportAnimation(); return ${find}; })()`);
  expect(target, "a group badge small enough to tap apart is on screen at the default view or after zooming in").not.toBeNull();
  await tapCanvasPoint(page, target.point);
  await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(target.count);
  await waitForUiToSettle(page);
  return target.count;
}

/**
 * The first selection starts the lazy routing-graph build, and its completion deliberately refits
 * the camera (refitSelectionAfterRoutingGraphReady, js/app.js). Wait for it before a tap whose
 * camera moves are counted, so a late build is not mistaken for a second move of that tap.
 */
async function waitForRoutingGraph(page) {
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 20_000 });
  await waitForUiToSettle(page);
}

/**
 * Records every camera move and the alpha each pin is drawn at, from now on. Unless `control` is false it
 * first proves the hook sees a known draw (the caller must be on a state where pins are painted), then clears.
 */
async function startTrace(page, { control = true } = {}) {
  await page.evaluate(() => {
    window.__moves = [];
    window.__pins = [];
    window.__faces = [];
    window.__draws = 0;
    if (window.__traceInstalled) return;
    window.__traceInstalled = true;
    const move = window.moveCamera;
    window.moveCamera = function (target) {
      window.__moves.push({ toScale: target.scale, restarting: state.viewportAnimationTo != null });
      return move.apply(this, arguments);
    };
    const drawFrame = window.draw;
    window.draw = function () {
      window.__draws += 1;
      return drawFrame.apply(this, arguments);
    };
    const draw = window.drawItemPin;
    window.drawItemPin = function (ctx, type, item) {
      window.__pins.push({ id: __itemKey(item), alpha: ctx.globalAlpha });
      return draw.apply(this, arguments);
    };
    const drawFace = window.drawClusterMarker;
    window.drawClusterMarker = function (ctx) {
      window.__faces.push({ alpha: ctx.globalAlpha });
      return drawFace.apply(this, arguments);
    };
  });
  // Positive control: on this state pins are visible, so a forced draw must reach the hook. An empty
  // trace later then means nothing drew, not that the app paints through a reference the hook missed.
  if (!control) return;
  await page.evaluate(() => requestDraw());
  await expect.poll(() => page.evaluate(() => window.__pins.length + window.__faces.length), "the pin trace records a known draw").toBeGreaterThan(0);
  await page.evaluate(() => { window.__moves = []; window.__pins = []; window.__faces = []; window.__draws = 0; });
}



test.describe("A place picked from an expanded group", () => {
  test("starts its camera move at once, where a place picked from outside a group still waits", async ({ page }) => {
    await setup(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    // Outside any group: the move waits out the outgoing pins' fade, so no camera move has started in the click's own task.
    await startTrace(page);
    const outside = await page.evaluate(() => {
      document.querySelector("#inspectorBody .nearest-item").click();
      return { moves: window.__moves.length, pending: state.selectionTransition.mapHeld };
    });
    expect(outside, "a place picked from the plain list waits for the exit fade").toEqual({ moves: 0, pending: true });
    // The hold lasts until the camera tween lands, which can be a full zoom journey from the Nearby ring.
    const holdBudgetMs = 5000 + await page.evaluate(() => ZOOM_JOURNEY_MAX_MS);
    await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld), { timeout: holdBudgetMs }).toBe(false);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);

    await expandSmallGroup(page);
    await startTrace(page);
    const inside = await page.evaluate(() => {
      document.querySelector("#inspectorBody .nearest-item").click();
      return { moves: window.__moves.length, pending: state.selectionTransition.mapHeld };
    });
    expect(inside, "a place picked from an expanded group moves the camera in the same task").toEqual({ moves: 1, pending: true });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__moves), "one continuous move, never retargeted").toEqual([expect.objectContaining({ restarting: false })]);
  });

  for (const motion of ["no-preference", "reduce"]) {
    test(`the group's other members are not drawn, and the group returns with Back (${motion} motion)`, async ({ page }) => {
      await setup(page);
      await page.emulateMedia({ reducedMotion: /** @type {any} */ (motion) });
      const count = await expandSmallGroup(page);
      // Positive control while the group's pins are on the map: the hook must record them, so the empty
      // trace asserted after the pick means nothing drew rather than that the hook was missed.
      await startTrace(page);
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
      // The first selection's lazy routing-graph build refits the camera when it lands; wait for it and for
      // the selection's own map hold to end, so the sampled frames are drawn from the settled selection.
      await waitForRoutingGraph(page);
      await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld)).toBe(false);
      await startTrace(page, { control: false });
      await page.evaluate(() => requestDraw());
      await waitForRoutingGraph(page);
      await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld)).toBe(false);
      await expect.poll(() => page.evaluate(() => window.__draws), "a frame was drawn after the trace started").toBeGreaterThan(0);
      await waitForUiToSettle(page);
      const shown = await page.evaluate(() => ({
        total: Object.values(clusterItemsByType(state.selectionCluster)).flat().length,
        pins: window.__pins.map((pin) => pin.id),
        iconLookup: Object.values(activeIconLookup()).flatMap((set) => [...set]).length,
      }));
      expect(shown.total).toBe(count);
      expect(shown.pins, "no pin of the group is drawn by the map pass, not even faintly").toEqual([]);
      expect(shown.iconLookup, "nothing else is on the map to see or tap").toBe(0);

      // Back returns to the group.
      await page.goBack();
      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
      expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);

      // A place outside the group ends the context too.
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => state.selectionCluster != null)).toBe(true);
      await waitForUiToSettle(page);
      await page.evaluate(() => navigateInApp("/find/hillside-tandoori/"));
      await page.waitForFunction(() => state.selected?.item?.name === "Hillside Tandoori");
      expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => [...Object.values(activeIconLookup()).flatMap((set) => [...set])].length)).toBe(0);
    });
  }

  test("History: each pick from the group pushes one entry; Back from a sibling returns to the previous place (group context gone), Back again to the group", async ({ page }) => {
    await setup(page);
    await expandSmallGroup(page);
    const depth = () => page.evaluate(() => history.length);
    const start = await depth();
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    const first = await page.evaluate(() => __itemKey(state.selected.item));
    expect(await depth(), "picking from the group pushes one entry").toBe(start + 1);
    await page.evaluate(() => {
      const group = selectionClusterGroup();
      const sibling = Object.values(clusterItemsByType(group)).flat().find((item) => item !== state.selected.item);
      const type = Object.keys(clusterItemsByType(group)).find((key) => clusterItemsByType(group)[key].includes(sibling));
      const key = SELECTION_ROUTES.find((route) => route.type === type).toKey(sibling);
      focusOverviewItem(type, key);
    });
    await waitForUiToSettle(page);
    const second = await page.evaluate(() => __itemKey(state.selected.item));
    expect(second).not.toBe(first);
    expect(await depth(), "picking another member pushes one more entry").toBe(start + 2);

    await page.goBack();
    await expect.poll(() => page.evaluate(() => __itemKey(state.selected?.item))).toBe(first);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.selectionCluster), "the previous place reopens as a plain selection: its group context is not in history").toBeNull();
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded)), "the group itself is restored").toBe(true);
  });

  test("Back straight after a pick from the group redirects to the group in one move, with nothing held", async ({ page }) => {
    await setup(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const count = await expandSmallGroup(page);
    await startTrace(page);
    await page.evaluate(() => {
      document.querySelector("#inspectorBody .nearest-item").click();
      const restore = window.restoreNearbyAnchorFromHistory;
      window.restoreNearbyAnchorFromHistory = function () {
        window.__moves = [];
        window.restoreNearbyAnchorFromHistory = restore;
        return restore.apply(this, arguments);
      };
      history.back();
    });
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    const end = await page.evaluate(() => ({
      mapHeld: state.selectionTransition.mapHeld,
      grouped: selectionClusterGroup() != null,
      expanded: state.clusterExpanded?.items.length ?? null,
      moves: window.__moves.length,
    }));
    expect(end.mapHeld).toBe(false);
    expect(end.grouped).toBe(false);
    expect(end.expanded, "the group is restored").toBe(count);
    expect(end.moves, "one redirected move").toBe(1);
  });

  test("the inspector's back arrow, with the panel minimised first, restores the group and leaves nothing stale drawn", async ({ page }) => {
    await setup(page);
    await expandSmallGroup(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    await page.evaluate(() => setInspectorMinimized(true));
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => selectionClusterGroup() != null), "minimising the panel keeps the group context").toBe(true);
    await page.evaluate(() => { setInspectorMinimized(false); });
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    // The restored group's pins fade back in on the wall clock after Back; sample once that has finished,
    // so a pin still fading in is not mistaken for a leftover.
    await expect.poll(() => page.evaluate(() => mapPinFadeOpacity())).toBe(1);
    await startTrace(page);
    await page.evaluate(() => { requestDraw(); });
    await expect.poll(() => page.evaluate(() => window.__pins.length)).toBeGreaterThan(0);
    const end = await page.evaluate(() => ({
      grouped: selectionClusterGroup() != null,
      plain: activeIconLookup() === buildNearbyIconLookup(),
      alphas: window.__pins.map((pin) => pin.alpha),
    }));
    expect(end.grouped).toBe(false);
    expect(end.plain, "the map is the restored group's own lookup").toBe(true);
    for (const alpha of end.alphas) expect(alpha, "nothing dimmed is left drawn").toBeGreaterThan(0.45);
  });
});

/** Expands the smallest group, picks its first listed place and waits until the group context is live. */
async function pickFromGroup(page, options) {
  const count = await expandSmallGroup(page, options);
  await page.locator("#inspectorBody .nearest-item").first().click();
  await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
  await waitForUiToSettle(page);
  return count;
}

test.describe("The group record ends with the selection", () => {
  // The raw field is read on purpose: selectionClusterGroup() already hides a stale record, and the point
  // here is that no stale record is left behind to be revived by a later pick of one of its members.
  const rawRecord = (page) => page.evaluate(() => state.selectionCluster);

  const LEAVES = {
    "opening Settings": (page) => page.locator("#settingsToggle").click(),
    "opening Community": (page) => page.locator("#reportToggle").click(),
    "opening Feedback": (page) => page.evaluate(() => openReportModal()),
    "opening Search": (page) => page.locator("#searchToggle").click(),
    "a location fix replacing the stand-in position": (page) => page.evaluate(() =>
      applyLocationFix({ coords: { latitude: 51.666, longitude: 0.046, accuracy: 10 } })),
    "following a shared Nearby-point link": (page) => page.evaluate(() => navigateInApp("/nearby?near=51.66,0.04")),
  };
  // One app start per batch: after each way of leaving, the reader is put back on the plain Nearby screen and
  // picks from a group again. The link and the location fix move the map's anchor, so they come last.
  for (const [title, hows] of [
    ["opening Settings, Community, Feedback or the walk button leaves no group record behind", ["opening Settings", "opening Community", "opening Feedback"]],
    ["opening Search, a location fix or a Nearby-point link leaves no group record behind", ["opening Search", "a location fix replacing the stand-in position", "following a shared Nearby-point link"]],
  ]) {
    test(title, async ({ page }) => {
      await setup(page);
      for (const [index, how] of hows.entries()) {
        await test.step(`${how} leaves no group record behind`, async () => {
          if (index > 0) {
            await page.evaluate(() => goToInitialView());
            await waitForUiToSettle(page);
          }
          await pickFromGroup(page);
          expect(await rawRecord(page), "the record exists while the place is selected").not.toBeNull();
          await LEAVES[how](page);
          await expect.poll(() => page.evaluate(() => hasRealSelection())).toBe(false);
          await waitForUiToSettle(page);
          expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
        });
      }
      if (!hows.includes("opening Settings")) return;
      await test.step("the place's own 'everything within a walk' button leaves no group record behind", async () => {
        await page.evaluate(() => goToInitialView());
        await waitForUiToSettle(page);
        await pickFromGroup(page);
        const button = page.locator("#inspectorBody [data-nearby-walk-minutes], #inspectorBody button:has-text('min walk')").first();
        await expect(button, "the selected place offers its walk-radius button").toBeVisible();
        await button.click();
        await expect.poll(() => page.evaluate(() => hasRealSelection())).toBe(false);
        await waitForUiToSettle(page);
        expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
      });
    });
  }

  test("zooming out while a group place is selected draws no group badge, and Back leaves no group record behind", async ({ page }) => {
    await setup(page);
    const count = await expandSmallGroup(page, { largest: true });
    expect(count, "the picked group has other members that would regroup into a badge").toBeGreaterThan(1);
    // Positive control: with the group expanded and nothing selected, the same zoom factors (1, 0.5, 0.25, 0.12 of the starting scale) do draw markers.
    const control = await page.evaluate(() => {
      stopViewportAnimation();
      const before = state.viewport.scale;
      const counts = [];
      for (const factor of [1, 0.5, 0.25, 0.12]) {
        state.viewport.scale = before * factor;
        requestDraw();
        draw();
        counts.push(buildActiveMapMarkers(worldToScreen).length);
      }
      state.viewport.scale = before;
      return counts;
    });
    expect(Math.max(...control), "markers are drawn at these zoom levels before a pick").toBeGreaterThan(0);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    const drawn = await page.evaluate(() => {
      stopViewportAnimation();
      const out = [];
      const start = state.viewport.scale;
      for (const factor of [1, 0.5, 0.25, 0.12]) {
        state.viewport.scale = start * factor;
        requestDraw();
        draw();
        const markers = buildActiveMapMarkers(worldToScreen);
        const dpr = pixelRatio();
        let tappable = 0;
        for (const marker of markers) {
          const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, Math.max(marker.items.length, 2), dpr);
          if (findClusterHit({ x: box.left + 8 * dpr, y: box.top + box.height / 2 })) tappable += 1;
        }
        out.push({ markers: markers.length, tappable });
      }
      return out;
    });
    expect(drawn, "no marker or group badge is drawn at any zoom level").toEqual(
      [1, 2, 3, 4].map(() => ({ markers: 0, tappable: 0 })));
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
  });

  test("the group context is validated on every read: it follows the selection, not the record", async ({ page }) => {
    await setup(page);
    await pickFromGroup(page);
    const result = await page.evaluate(() => {
      const group = state.selectionCluster;
      const member = state.selected;
      const outsider = { type: "landmark", item: { name: "Not in the group", point: { x: 0, y: 0 } } };
      const read = () => selectionClusterGroup() === group;
      const out = { member: read() };
      state.selected = outsider; out.outsider = read();
      state.selected = member; out.memberAgain = read();
      state.selected = { type: "settings", item: null }; out.settings = read();
      state.selected = member; out.memberThird = read();
      state.selected = null; out.none = read();
      state.selected = member;
      return out;
    });
    expect(result).toEqual({ member: true, outsider: false, memberAgain: true, settings: false, memberThird: true, none: false });
  });
});

test.describe("Back onto a group that changed", () => {
  test("a group that lost a member falls back to the plain anchor view, with nothing hidden left over", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await setup(page);
    await pickFromGroup(page);
    // One of the group's other members stops existing in the loaded data (what a data refresh can do).
    const gone = await page.evaluate(() => {
      const picked = state.selected.item;
      const group = state.selectionCluster;
      for (const [type, items] of Object.entries(clusterItemsByType(group))) {
        const other = items.find((item) => item !== picked);
        if (!other) continue;
        const route = SELECTION_ROUTES.find((entry) => entry.type === type);
        const lostKey = route.toKey(other);
        const find = route.find;
        route.find = (key) => (key === lostKey ? null : find(key));
        window.__restoreRoute = () => { route.find = find; };
        return { type, key: lostKey };
      }
      return null;
    });
    expect(gone, "the group has another member to lose").not.toBeNull();
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    const end = await page.evaluate(() => ({
      expanded: Boolean(state.clusterExpanded),
      record: state.selectionCluster ? "left behind" : null,
      anchored: state.nearbyAnchor != null,
      plain: activeIconLookup() === buildNearbyIconLookup(),
    }));
    expect(end).toEqual({ expanded: false, record: null, anchored: true, plain: true });
    await startTrace(page);
    await page.evaluate(() => requestDraw());
    // Pointers merge only where they overlap, so the plain view can be all group faces and no lone pin.
    await expect.poll(() => page.evaluate(() => window.__pins.length + window.__faces.length)).toBeGreaterThan(0);
    for (const pin of await page.evaluate(() => [...window.__pins, ...window.__faces])) expect(pin.alpha, "no stale dimming").toBeGreaterThan(0.45);
    expect(errors).toEqual([]);
  });
});

test.describe("Hidden group members are not results", () => {
  test("neither the Nearby list nor search results change for the group's hidden members", async ({ page }) => {
    await setup(page);
    const count = await pickFromGroup(page);
    const members = await page.evaluate(() => Object.entries(clusterItemsByType(selectionClusterGroup()))
      .flatMap(([type, items]) => items.map((item) => `${type}:${SELECTION_ROUTES.find((r) => r.type === type).toKey(item)}`)));
    expect(members).toHaveLength(count);

    // Search replaces the place; the group's members are hidden before it opens and add nothing to its results.
    expect(await page.evaluate(() => Object.values(activeIconLookup()).flatMap((set) => [...set]).length), "no group member is on the map before Search opens").toBe(0);
    const searchRows = async () => {
      await page.locator("#searchToggle").click();
      await expect.poll(() => page.evaluate(() => state.searchScreenOpen)).toBe(true);
      await page.locator("#mapSearchInput").fill("road");
      await expect.poll(() => page.evaluate(() => state.searchHighlightResults.length)).toBeGreaterThan(0);
      return page.evaluate(() => ({
        rows: [...document.querySelectorAll("#mapSearchResults [data-search-type][data-search-key]")]
          .map((el) => `${el.getAttribute("data-search-type")}:${el.getAttribute("data-search-key")}`),
        grouped: selectionClusterGroup() != null,
      }));
    };
    const withGroupBehind = await searchRows();
    expect(withGroupBehind.rows.length, "the search lists its own matches").toBeGreaterThan(0);
    expect(withGroupBehind.grouped, "no group context once Search has replaced the place").toBe(false);
    // The same query from plain Nearby, with no group ever involved, lists exactly the same rows.
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.searchScreenOpen)).toBe(false);
    await waitForUiToSettle(page);
    const plain = await searchRows();
    expect(withGroupBehind.rows, "the group's siblings add and remove no search result").toEqual(plain.rows);
  });

  test("the Nearby list after Back is exactly the group", async ({ page }) => {
    await setup(page);
    const count = await pickFromGroup(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    const listed = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody [data-overview-type][data-overview-key]")]
      .map((el) => `${el.getAttribute("data-overview-type")}:${el.getAttribute("data-overview-key")}`).sort());
    const members = await page.evaluate(() => Object.entries(clusterItemsByType(state.clusterExpanded))
      .flatMap(([type, items]) => items.map((item) => `${type}:${SELECTION_ROUTES.find((r) => r.type === type).toKey(item)}`)).sort());
    expect(listed, "one row per group member: no extra row for a hidden member").toEqual(members);
    expect(listed).toHaveLength(count);
  });
});

