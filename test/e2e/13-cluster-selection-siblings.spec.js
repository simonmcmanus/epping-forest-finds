// @ts-check
// Picking a place inside an expanded group should read as choosing one of the group: the camera
// moves at once and the group's other members stay on the map, dimmed, and can be stepped through.
// Places picked from outside a group are unchanged (the move still waits for the pins' exit fade).
const { test, expect } = require("@playwright/test");
const { setup, holdRingFraming, tapCanvasPoint, waitForUiToSettle, installBadgeTappableProbe } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

// A place's identity on the page. `id` alone is not it: thousands of untagged trees carry id "0" (see treeHashKey),
// so two different trees share one, and a check by id mistakes one for the other. Trees go by record number.
test.beforeEach(async ({ page }) => {
  await installBadgeTappableProbe(page);
  await page.addInitScript(() => {
    window.__itemKey = (item) => (item == null ? undefined
      : item.recordNumber != null && item.recordNumber !== "" ? `tree-${item.recordNumber}` : item.id ?? item.name);
  });
});

// These specs are about groups. The default Nearby frame draws the nearest five as numbered dots, never in a badge, so
// each starts from the zoomed-out view where group members collide into badges (holdRingFraming).
const setupOnRing = async (page) => { await setup(page); await holdRingFraming(page); };

const FIND_SMALL_GROUP = `(() => {
  const dpr = pixelRatio();
  const markers = buildMapMarkers(activeIconLookup(), worldToScreen).sort((a, b) => a.items.length - b.items.length);
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    // A group's members are only a footprint apart, so the smallest ones can be a few metres apart:
    // fitting the camera to them stops at its zoom ceiling (state.baseFitScale * 220) with the
    // members still touching, and a sibling could not be tapped apart from the selected pin. The
    // Nearby list also shows at most state.nearestItemsCount rows, which these tests count against
    // the group. Take the smallest group within that cap whose members, at the ceiling, stand at
    // least __MIN_APART__ of a face width apart (about a pin's width, so their pins are separate
    // targets). Tests that tap a sibling ask for a wider spread and no row cap (spread: true).
    if (marker.items.length > __MAX_ROWS__) continue;
    const xs = marker.items.map((item) => item.point.x), ys = marker.items.map((item) => item.point.y);
    const apart = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * state.baseFitScale * 220;
    if (apart < __MIN_APART__ * markerCollisionBox(dpr).width) continue;
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    // A spot on the badge's face that opens it: a lone pin drawn over the face takes the taps it covers,
    // so look for one no pin reaches.
    let point = null;
    for (let y = box.top + box.height / 2; y < box.top + box.height && !point; y += 2 * dpr) {
      for (let x = box.left + 4 * dpr; x < box.left + box.width - 4 * dpr; x += 2 * dpr) {
        const spot = { x, y };
        if (!window.__badgeIsTappable(box, spot)) continue; // a badge under the sheet or off the visible map takes no tap
        const hit = findClusterHit(spot);
        if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]
          && findHit(spot, screenToWorld(x, y)).type === "none") { point = spot; break; }
      }
    }
    if (point) return { point, count: marker.items.length };
  }
  return null;
})()`;

async function expandSmallGroup(page, { largest = false, spread = false } = {}) {
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  let find = FIND_SMALL_GROUP
    .replace("__MAX_ROWS__", spread ? "Infinity" : "state.nearestItemsCount")
    .replaceAll("__MIN_APART__", spread ? "1.1" : "0.7");
  if (largest) find = find.replace("a.items.length - b.items.length", "b.items.length - a.items.length");
  const target = await page.evaluate(`(() => { stopViewportAnimation(); return ${find}; })()`);
  expect(target, "a group badge is on screen at the default view").not.toBeNull();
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

/** Records every camera move and the alpha each pin is drawn at, from now on. */
async function startTrace(page) {
  await page.evaluate(() => {
    window.__moves = [];
    window.__pins = [];
    if (window.__traceInstalled) return;
    window.__traceInstalled = true;
    const move = window.moveCamera;
    window.moveCamera = function (target) {
      window.__moves.push({ toScale: target.scale, restarting: state.viewportAnimationTo != null });
      return move.apply(this, arguments);
    };
    const draw = window.drawItemPin;
    window.drawItemPin = function (ctx, type, item) {
      window.__pins.push({ id: __itemKey(item), alpha: ctx.globalAlpha });
      return draw.apply(this, arguments);
    };
  });
}


/** A lone dimmed sibling's pin, with the whole group framed above the sheet and clear of its tap margin. */
async function findTappableSibling(page) {
  return page.evaluate(() => {
    const items = Object.values(clusterItemsByType(selectionClusterGroup())).flat();
    fitToPoints(items.map((item) => item.point), false, { animate: false, focusVisibleArea: true, assumeInspectorOpen: true });
    stopViewportAnimation();
    requestDraw();
    const size = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
    for (const marker of buildActiveMapMarkers(worldToScreen)) {
      if (marker.items.length !== 1) continue;
      const point = { x: marker.screenPt.x, y: marker.screenPt.y - size * 0.416 };
      const hit = findHit(point, screenToWorld(point.x, point.y));
      const stage = (els.mapStage || els.canvas).getBoundingClientRect();
      const clientX = stage.left + (point.x - state.canvasInsetX) / pixelRatio();
      const clientY = stage.top + (point.y - state.canvasInsetY) / pixelRatio();
      const panel = els.inspector.getBoundingClientRect();
      const m = PANEL_EDGE_TAP_MARGIN_PX;
      const besidePanel = clientY > panel.top - m && clientY < panel.bottom + m && clientX > panel.left - m && clientX < panel.right + m;
      if (!besidePanel && hit.item === marker.items[0] && hit.item !== state.selected.item) return { point, id: __itemKey(hit.item) };
    }
    return null;
  });
}
const selectedId = () => __itemKey(state.selected?.item);

test.describe("A place picked from an expanded group", () => {
  test("starts its camera move at once, where a place picked from outside a group still waits", async ({ page }) => {
    await setupOnRing(page);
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
    await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld)).toBe(false);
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
    test(`the group's other members stay on the map dimmed, and leave with Back or an outside pick (${motion} motion)`, async ({ page }) => {
      await setupOnRing(page);
      await page.emulateMedia({ reducedMotion: /** @type {any} */ (motion) });
      const count = await expandSmallGroup(page);
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
      // The first selection's lazy routing-graph build refits the camera when it lands; wait for it and for
      // the selection's own map hold to end, so the sampled frames are drawn from the settled selection.
      await waitForRoutingGraph(page);
      await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld)).toBe(false);
      await startTrace(page);
      await page.evaluate(() => requestDraw());
      await expect.poll(() => page.evaluate(() => window.__pins.length)).toBeGreaterThan(0);
      const shown = await page.evaluate(() => ({
        selected: __itemKey(state.selected.item),
        group: Object.values(clusterItemsByType(state.selectionCluster)).flat().map((item) => __itemKey(item)),
        pins: window.__pins,
        total: Object.values(clusterItemsByType(state.selectionCluster)).flat().length,
      }));
      expect(shown.total).toBe(count);
      for (const pin of shown.pins) {
        expect(pin.alpha, "siblings are dimmed").toBeLessThan(0.6);
        expect(pin.id, "the selected place is not drawn as a sibling").not.toBe(shown.selected);
        expect(shown.group).toContain(pin.id);
      }

      // Back returns to the group (part of the cluster's own restore); the dimmed siblings are gone.
      await page.goBack();
      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
      expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);

      // A place outside the group ends the context too.
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => state.selectionCluster != null)).toBe(true);
      await waitForUiToSettle(page);
      await page.evaluate(() => navigateInApp("/find/onest/"));
      await page.waitForFunction(() => state.selected?.item?.name === "Onest");
      expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => [...Object.values(activeIconLookup()).flatMap((set) => [...set])].length)).toBe(0);
    });
  }

  test("tapping a dimmed sibling steps to it with the group kept, in one continuous move; the selected pin keeps its own taps", async ({ page }) => {
    await setupOnRing(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expandSmallGroup(page, { spread: true });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selectionCluster != null)).toBe(true);
    await waitForUiToSettle(page);
    await waitForRoutingGraph(page);

    // Bring the whole group into view the way a reader would zoom out, then pick a lone sibling pin to tap.
    const pin = await page.evaluate(() => {
      const items = Object.values(clusterItemsByType(state.selectionCluster)).flat();
      fitToPoints(items.map((item) => item.point), false, { animate: false, focusVisibleArea: true, assumeInspectorOpen: true });
      stopViewportAnimation();
      requestDraw();
      const size = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
      for (const marker of buildActiveMapMarkers(worldToScreen)) {
        if (marker.items.length !== 1) continue;
        const point = { x: marker.screenPt.x, y: marker.screenPt.y - size * 0.416 };
        const hit = findHit(point, screenToWorld(point.x, point.y));
        const stage = (els.mapStage || els.canvas).getBoundingClientRect();
        const clientX = stage.left + (point.x - state.canvasInsetX) / pixelRatio();
        const clientY = stage.top + (point.y - state.canvasInsetY) / pixelRatio();
        const panel = els.inspector.getBoundingClientRect();
        const besidePanel = clientY > panel.top - PANEL_EDGE_TAP_MARGIN_PX && clientY < panel.bottom + PANEL_EDGE_TAP_MARGIN_PX
          && clientX > panel.left - PANEL_EDGE_TAP_MARGIN_PX && clientX < panel.right + PANEL_EDGE_TAP_MARGIN_PX;
        if (!besidePanel && hit.item === marker.items[0] && hit.item !== state.selected.item) return { point, id: __itemKey(hit.item) };
      }
      return null;
    });
    expect(pin, "a lone dimmed sibling is on screen and tappable").not.toBeNull();
    const group = await page.evaluate(() => state.selectionCluster);
    expect(group).not.toBeNull();
    await startTrace(page);
    await tapCanvasPoint(page, pin.point);
    await expect.poll(() => page.evaluate(() => __itemKey(state.selected?.item))).toBe(pin.id);
    await waitForUiToSettle(page);
    const after = await page.evaluate(() => ({
      keptGroup: state.selectionCluster != null,
      moves: window.__moves,
      siblings: Object.values(activeIconLookup()).flatMap((set) => [...set]).length,
    }));
    expect(after.keptGroup).toBe(true);
    expect(after.siblings, "the previous place is now one of the dimmed siblings").toBeGreaterThan(0);
    expect(after.moves, "one move, not retargeted").toHaveLength(1);
    expect(after.moves[0].restarting).toBe(false);

    // A sibling standing exactly on the selected place's pin never takes the tap from it.
    const kept = await page.evaluate(() => {
      const selected = state.selected.item;
      const other = Object.values(activeIconLookup()).flatMap((set) => [...set])[0];
      const original = other.point;
      other.point = { ...selected.point };
      const size = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
      const at = worldToScreen(selected.point);
      const point = { x: at.x, y: at.y - size * 0.416 };
      const hit = findHit(point, screenToWorld(point.x, point.y));
      other.point = original;
      return hit.item === selected;
    });
    expect(kept).toBe(true);
  });

  test("siblings follow the group's captured membership: a Nearby filter that excludes them does not remove them", async ({ page }) => {
    await setupOnRing(page);
    await expandSmallGroup(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    const lookupSize = () => page.evaluate(() => Object.values(activeIconLookup()).reduce((n, set) => n + set.size, 0));
    const before = await lookupSize();
    expect(before).toBeGreaterThan(0);
    const expected = await page.evaluate(() => Object.values(clusterItemsByType(selectionClusterGroup())).flat()
      .filter((item) => item !== state.selected.item).map((item) => __itemKey(item)).sort());
    // The route a reader takes: Map setup, then apply a filter set that covers neither the picked place's nor the sibling's kind.
    const after = await page.evaluate(() => {
      openFiltersScreen();
      applyStagedFilterSet(["events"]);
      updateFilterUi();
      return { selected: state.selected?.type ?? null, grouped: selectionClusterGroup() != null };
    });
    await waitForUiToSettle(page);
    expect(after.selected, "opening Map setup and applying filters leaves the selection in place").not.toBeNull();
    expect(after.grouped, "so the group context stays with it").toBe(true);
    expect(await lookupSize(), "the siblings are the group's captured members, whatever the filter says").toBe(before);
    expect(await page.evaluate(() => Object.values(activeIconLookup()).flatMap((set) => [...set]).map((item) => __itemKey(item)).sort()))
      .toEqual(expected);
    // Leaving the selection removes them, nothing stale remains.
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
    expect(await page.evaluate(() => activeIconLookup() === buildNearbyIconLookup())).toBe(true);
  });

  test("History: each pick from the group pushes one entry; Back from a sibling returns to the previous place (group context gone), Back again to the group", async ({ page }) => {
    await setupOnRing(page);
    await expandSmallGroup(page);
    const depth = () => page.evaluate(() => history.length);
    const start = await depth();
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    const first = await page.evaluate(() => __itemKey(state.selected.item));
    expect(await depth(), "picking from the group pushes one entry").toBe(start + 1);
    await page.evaluate(() => {
      const sibling = Object.values(activeIconLookup()).flatMap((set) => [...set])[0];
      const type = Object.keys(activeIconLookup()).find((key) => activeIconLookup()[key].has?.(sibling));
      const key = SELECTION_ROUTES.find((route) => route.type === type).toKey(sibling);
      focusOverviewItem(type, key);
    });
    await waitForUiToSettle(page);
    const second = await page.evaluate(() => __itemKey(state.selected.item));
    expect(second).not.toBe(first);
    expect(await depth(), "stepping to a sibling pushes one more entry").toBe(start + 2);

    await page.goBack();
    await expect.poll(() => page.evaluate(() => __itemKey(state.selected?.item))).toBe(first);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.selectionCluster), "the previous place reopens as a plain selection: its group context is not in history").toBeNull();
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded)), "the group itself is restored").toBe(true);
  });

  test("dimmed siblings are drawn on the overlay canvas, still dimmed, with the phone held up and tilted", async ({ page }) => {
    await setupOnRing(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expandSmallGroup(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    await page.evaluate(async () => {
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 55; state.tiltBetaSmoothed = 55;
      window.__overlayPins = [];
      const draw = window.drawItemPin;
      window.drawItemPin = function (ctx) {
        window.__overlayPins.push({ overlay: ctx.canvas === els.overlayCanvas, alpha: ctx.globalAlpha });
        return draw.apply(this, arguments);
      };
      stopViewportAnimation();
      requestDraw();
    });
    await expect.poll(() => page.evaluate(() => tiltActive())).toBe(true);
    await page.evaluate(() => { window.__overlayPins.length = 0; drawOverlay(); });
    const pins = await page.evaluate(() => { clearInterval(window.__keepCompassFresh); return window.__overlayPins; });
    expect(pins.length, "siblings are drawn in the tilted view").toBeGreaterThan(0);
    for (const pin of pins) {
      expect(pin.overlay).toBe(true);
      expect(pin.alpha).toBeLessThanOrEqual(0.45);
    }
  });

  test("a real tap on a dimmed sibling pushes one plain history entry, keeps the group, and is one continuous move", async ({ page }) => {
    await setupOnRing(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expandSmallGroup(page, { spread: true });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    await waitForRoutingGraph(page);
    const first = await page.evaluate(selectedId);
    const pin = await findTappableSibling(page);
    expect(pin, "a lone dimmed sibling is on screen and tappable").not.toBeNull();
    const entries = await page.evaluate(() => history.length);
    await startTrace(page);
    await tapCanvasPoint(page, pin.point);
    await expect.poll(() => page.evaluate(selectedId)).toBe(pin.id);
    await waitForUiToSettle(page);
    const after = await page.evaluate((firstId) => ({
      entries: history.length,
      clusterInEntry: Boolean(history.state?.[NEARBY_ANCHOR_KEY]?.cluster),
      grouped: selectionClusterGroup() != null,
      siblingIds: Object.values(activeIconLookup()).flatMap((set) => [...set]).map((item) => __itemKey(item)),
      firstId,
      moves: window.__moves,
    }), first);
    expect(after.entries, "one entry for the tapped sibling").toBe(entries + 1);
    expect(after.clusterInEntry, "a plain entry: the group is not recorded in it").toBe(false);
    expect(after.grouped).toBe(true);
    expect(after.siblingIds, "the previous place is now a dimmed sibling").toContain(first);
    expect(after.moves, "one continuous move").toHaveLength(1);
    expect(after.moves[0].restarting).toBe(false);
  });

  test("Back straight after a pick from the group redirects to the group in one move, with nothing held", async ({ page }) => {
    await setupOnRing(page);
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

  test("the inspector's back arrow, with the panel minimised first, removes the siblings and leaves nothing stale drawn", async ({ page }) => {
    await setupOnRing(page);
    await expandSmallGroup(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
    await waitForUiToSettle(page);
    await page.evaluate(() => setInspectorMinimized(true));
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => selectionClusterGroup() != null), "minimising the panel keeps the siblings").toBe(true);
    await page.evaluate(() => { setInspectorMinimized(false); });
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    // The restored group's pins fade back in on the wall clock after Back; sample once that has finished,
    // so an alpha below 1 can only be a dimmed sibling and never a pin still fading in.
    await expect.poll(() => page.evaluate(() => mapPinFadeOpacity())).toBe(1);
    await page.waitForFunction(() => !markerGroupingPaused()); // and Back's refit has stopped pausing the pins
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
  const rows = page.locator("#inspectorBody .nearest-item");
  await (options && options.lastRow ? rows.last() : rows.first()).click();
  await expect.poll(() => page.evaluate(() => selectionClusterGroup() != null)).toBe(true);
  await waitForUiToSettle(page);
  return count;
}

/** Holds the phone up and tilted, the way the existing tilted-sibling test does. */
async function holdPhoneTilted(page, beta = 55) {
  await page.evaluate(async (b) => {
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    state.tiltBetaTarget = b; state.tiltBetaSmoothed = b;
    stopViewportAnimation();
    requestDraw();
  }, beta);
  await expect.poll(() => page.evaluate(() => tiltActive())).toBe(true);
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
  for (const [how, leave] of Object.entries(LEAVES)) {
    test(`${how} leaves no group record behind`, async ({ page }) => {
      await setupOnRing(page);
      await pickFromGroup(page);
      expect(await rawRecord(page), "the record exists while the place is selected").not.toBeNull();
      await leave(page);
      await expect.poll(() => page.evaluate(() => hasRealSelection())).toBe(false);
      await waitForUiToSettle(page);
      expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
    });
  }

  test("the place's own 'everything within a walk' button leaves no group record behind", async ({ page }) => {
    await setupOnRing(page);
    await pickFromGroup(page);
    const button = page.locator("#inspectorBody [data-nearby-walk-minutes], #inspectorBody button:has-text('min walk')").first();
    await expect(button, "the selected place offers its walk-radius button").toBeVisible();
    await button.click();
    await expect.poll(() => page.evaluate(() => hasRealSelection())).toBe(false);
    await waitForUiToSettle(page);
    expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
  });

  test("tapping a group badge while a group place is selected leaves no group record behind", async ({ page }) => {
    await setupOnRing(page);
    await pickFromGroup(page, { largest: true, lastRow: true }); // the farthest member, so its pin is not under the siblings' badge
    // The pick's camera move and the routing graph's refit (a late one starts a move of its own) must be over, and grouping running
    // again, before the search: it reads the markers the grouping builds, which are none while a move has it paused.
    await waitForRoutingGraph(page);
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !markerGroupingPaused());
    // Zoom out about the group's own centre, held at the middle of the visible map, so the siblings and the rest of the map regroup
    // into a badge wherever the pick left the camera; then tap one like a reader would.
    const badge = await page.evaluate(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      const points = Object.values(clusterItemsByType(selectionClusterGroup())).flat().map((item) => item.point);
      const centre = { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length };
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const focus = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      let scale = state.viewport.scale;
      for (const factor of [1, ...Array(14).fill(0.8)]) {
        scale *= factor;
        state.viewport.scale = scale;
        state.viewport.tx = focus.x - centre.x * scale;
        state.viewport.ty = focus.y - centre.y * scale;
        resetMarkerGroupMemory();
        requestDraw();
        draw();
        for (const marker of buildActiveMapMarkers(worldToScreen)) {
          if (marker.items.length < 2) continue;
          const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
          // A spot on the badge's face that opens it: a lone pin drawn over the face takes the taps it covers, so look for one no pin reaches.
          for (let y = box.top + box.height / 2; y < box.top + box.height; y += 2 * dpr) {
            for (let x = box.left + 4 * dpr; x < box.left + box.width - 4 * dpr; x += 2 * dpr) {
              const point = { x, y };
              if (!window.__badgeIsTappable(box, point)) continue;
              const hit = findClusterHit(point);
              if (hit && hit.items[0] === marker.items[0] && findHit(point, screenToWorld(x, y)).type === "none") return { point, count: marker.items.length };
            }
          }
        }
      }
      return null;
    });
    expect(badge, "a group badge is on screen once zoomed out").not.toBeNull();
    await tapCanvasPoint(page, badge.point);
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.selected)).toBeNull();
    expect(await rawRecord(page) ? "a record is left behind" : null).toBeNull();
  });

  test("the group context is validated on every read: it follows the selection, not the record", async ({ page }) => {
    await setupOnRing(page);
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

test.describe("Dimmed siblings with the phone held up and tilted", () => {
  test("draw on the overlay every frame, dimmed, without popping, and above the route line", async ({ page }) => {
    await setupOnRing(page);
    // Trees only: a landmark in the picked group that the Nearby filter excludes is drawn at the filter's opacity (0), not the
    // siblings' 0.45, and which group the zoomed-out view offers first depends on the nearby places. This test is about the dimming.
    await page.evaluate(() => { setOverviewFilters(["trees"], { persist: false }); selectOverview(); });
    await waitForUiToSettle(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await pickFromGroup(page, { spread: true });
    await holdPhoneTilted(page);
    await page.evaluate(() => {
      window.__frames = [];
      window.__routeOnOverlay = 0;
      window.__routeOnMain = 0;
      let current = null;
      const draw = window.drawItemPin;
      window.drawItemPin = function (ctx, type, item) {
        if (current) current.pins.push({ id: __itemKey(item), overlay: ctx.canvas === els.overlayCanvas, alpha: ctx.globalAlpha });
        return draw.apply(this, arguments);
      };
      const route = window.drawSelectedRoute;
      window.drawSelectedRoute = function (ctx) {
        if (ctx.canvas === els.overlayCanvas) window.__routeOnOverlay += 1; else window.__routeOnMain += 1;
        return route.apply(this, arguments);
      };
      window.__sample = async (n) => {
        for (let i = 0; i < n; i += 1) {
          current = { pins: [], hiddenByTilt: pinsHiddenBySelection(true) };
          requestDraw();
          drawOverlay();
          window.__frames.push(current);
          current = null;
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
      };
    });
    await page.evaluate(() => window.__sample(40));
    const result = await page.evaluate(() => {
      clearInterval(window.__keepCompassFresh);
      return { frames: window.__frames, routeOnOverlay: window.__routeOnOverlay };
    });
    const overlayIds = result.frames.map((frame) => frame.pins.filter((pin) => pin.overlay).map((pin) => pin.id).sort().join("|"));
    expect(overlayIds[0], "siblings are drawn in the first sampled frame").not.toBe("");
    expect(new Set(overlayIds).size, "the same siblings are drawn in every frame: none pops in or out").toBe(1);
    expect(result.frames.every((frame) => frame.hiddenByTilt), "the tilted navigation view hides ordinary pins, so only the sibling bypass draws these").toBe(true);
    for (const frame of result.frames) {
      for (const pin of frame.pins) {
        expect(pin.overlay).toBe(true);
        expect(pin.alpha, "dimmed, never faded in or out").toBeCloseTo(0.45, 2);
      }
    }
    // The route is a terrain-layer line; the pins are on the overlay above it, so a sibling can never be painted under it.
    expect(result.routeOnOverlay, "the route line is never drawn on the overlay the pins use").toBe(0);
  });
});

test.describe("Back onto a group that changed", () => {
  test("a group that lost a member falls back to the plain anchor view, with nothing dimmed left", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await setupOnRing(page);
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
    await expect.poll(() => page.evaluate(() => window.__pins.length)).toBeGreaterThan(0);
    for (const pin of await page.evaluate(() => window.__pins)) expect(pin.alpha, "no stale dimming").toBeGreaterThan(0.45);
    expect(errors).toEqual([]);
  });
});

test.describe("Dimmed siblings are not results", () => {
  test("neither the Nearby list nor search results gain the group's dimmed siblings", async ({ page }) => {
    await setupOnRing(page);
    const count = await pickFromGroup(page);
    const members = await page.evaluate(() => Object.entries(clusterItemsByType(selectionClusterGroup()))
      .flatMap(([type, items]) => items.map((item) => `${type}:${SELECTION_ROUTES.find((r) => r.type === type).toKey(item)}`)));
    expect(members).toHaveLength(count);

    // Search replaces the place, so the dimmed siblings give way to the results' own map pins.
    const siblingItems = await page.evaluate(() => {
      window.__siblingItems = Object.values(selectionSiblingLookup()).flatMap((set) => [...set]);
      return window.__siblingItems.length;
    });
    expect(siblingItems, "the siblings are on the map before Search opens").toBe(count - 1);
    const searchRows = async () => {
      await page.locator("#searchToggle").click();
      await expect.poll(() => page.evaluate(() => state.searchScreenOpen)).toBe(true);
      await page.locator("#mapSearchInput").fill("road");
      await expect.poll(() => page.evaluate(() => state.searchHighlightResults.length)).toBeGreaterThan(0);
      return page.evaluate(() => ({
        rows: [...document.querySelectorAll("#mapSearchResults [data-search-type][data-search-key]")]
          .map((el) => `${el.getAttribute("data-search-type")}:${el.getAttribute("data-search-key")}`),
        sibling: selectionSiblingLookup(),
      }));
    };
    const withGroupBehind = await searchRows();
    expect(withGroupBehind.rows.length, "the search lists its own matches").toBeGreaterThan(0);
    expect(withGroupBehind.sibling, "no dimmed siblings once Search has replaced the place").toBeNull();
    // The same query from plain Nearby, with no group ever involved, lists exactly the same rows.
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.searchScreenOpen)).toBe(false);
    await waitForUiToSettle(page);
    const plain = await searchRows();
    expect(withGroupBehind.rows, "the group's siblings add and remove no search result").toEqual(plain.rows);
  });

  test("the Nearby list after Back is exactly the group", async ({ page }) => {
    await setupOnRing(page);
    const count = await pickFromGroup(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    const listed = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody [data-overview-type][data-overview-key]")]
      .map((el) => `${el.getAttribute("data-overview-type")}:${el.getAttribute("data-overview-key")}`).sort());
    const members = await page.evaluate(() => Object.entries(clusterItemsByType(state.clusterExpanded))
      .flatMap(([type, items]) => items.map((item) => `${type}:${SELECTION_ROUTES.find((r) => r.type === type).toKey(item)}`)).sort());
    expect(listed, "one row per group member: no extra row for a dimmed sibling").toEqual(members);
    expect(listed).toHaveLength(count);
  });
});

