// @ts-check
// Back from a place picked out of an expanded map group returns to that same group, with the same
// framing, so a reader can step through a group's places one after another. The expanded view has
// no URL of its own: the history entry carries the member keys (js/router.js) and Back rebuilds it.
const { test, expect } = require("@playwright/test");
const { browseBesideReader, setup, tapCanvasPoint, waitForFrames, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

// preferSmall: the smallest tappable group, which zooms in far enough on expansion to split into
// single pins that can be tapped on the map.
const FIND_GROUP = (preferSmall) => `(() => {
  // Pointers merge only where they overlap, so a view may hold no group a finger can open yet: zoom in
  // about the centre, step by step as a user pinching would, until one is tappable.
  const scan = () => {
  const dpr = pixelRatio();
  // Only the part of the map a finger reaches: a cluster wholly under the sheet cannot be tapped until the map is panned.
  const rect = bestVisibleCanvasRect();
  const markers = buildMapMarkers(activeIconLookup(), worldToScreen);
  if (${preferSmall === "largest" ? "false" : Boolean(preferSmall)}) markers.sort((a, b) => a.items.length - b.items.length);
  if (${preferSmall === "largest"}) markers.sort((a, b) => b.items.length - a.items.length);
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    // A group small enough to open and, once expanded, to tell apart in the Nearby list.
    if (marker.items.length > ${preferSmall === "largest" ? 200 : 60}) continue;
    // A group with room to hold a smaller one (the nested levels), unless the smallest is wanted.
    if (${preferSmall === "nested"} && marker.items.length < 4) continue;
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    // A spot on the badge's face that opens it: a lone pin drawn over the face takes the taps it
    // covers, so look for one no pin reaches.
    let point = null;
    for (let y = box.top + box.height / 2; y < box.top + box.height && !point; y += 2 * dpr) {
      for (let x = box.left + 4 * dpr; x < box.left + box.width - 4 * dpr; x += 2 * dpr) {
        const spot = { x, y };
        // (A touch within a finger's width of the sheet is the sheet's, not the map's.)
        if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height - 30 * dpr) continue;
        const hit = findClusterHit(spot);
        if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]
          && findHit(spot, screenToWorld(x, y)).type === "none") { point = spot; break; }
      }
    }
    if (point) return { point, count: marker.items.length };
  }
  return null;
  };
  // Zoom a step at a time, about the group a finger would pinch toward (the nearest to the middle that is small enough to
  // open, else the biggest, which splits as it grows), never about an empty middle that no group is near.
  const wanted = ${preferSmall === "nested"} ? 4 : 2;
  for (let step = 0; step < 45; step++) {
    const found = scan();
    if (found) return found;
    // The middle of the part of the map a finger reaches (on a phone the sheet covers the rest).
    const reach = bestVisibleCanvasRect();
    const centre = { x: reach.x + reach.width / 2, y: reach.y + (reach.height - 30 * pixelRatio()) / 2 };
    const groups = buildMapMarkers(activeIconLookup(), worldToScreen).filter((m) => m.items.length >= 2);
    const openable = groups.filter((m) => m.items.length >= wanted && m.items.length <= ${preferSmall === "largest" ? 200 : 60});
    const pool = openable.length ? openable : groups.sort((a, b) => b.items.length - a.items.length).slice(0, 1);
    pool.sort((a, b) => Math.hypot(a.screenPt.x - centre.x, a.screenPt.y - centre.y) - Math.hypot(b.screenPt.x - centre.x, b.screenPt.y - centre.y));
    const world = pool.length ? pool[0].worldPt : screenToWorld(centre.x, centre.y);
    state.viewport.scale *= 1.15;
    for (let i = 0; i < 2; i++) {
      const now = worldToScreen(world);
      state.viewport.tx += centre.x - now.x;
      state.viewport.ty += centre.y - now.y;
    }
    state.emojiScaleAnimated = zoomEmojiScaleTarget();
    resetMarkerGroupMemory();
    settleClusterJoinAnimations();
    draw();
  }
  return null;
})()`;

const GROUP_SUMMARY = () => ({
  expanded: Boolean(state.clusterExpanded),
  keys: state.clusterExpanded
    ? Object.entries(clusterItemsByType(state.clusterExpanded))
      .flatMap(([type, items]) => items.map((item) => `${type}:${SELECTION_ROUTES.find((route) => route.type === type).toKey(item)}`))
      .sort()
    : [],
  radius: state.walkingDistanceMinutes,
  listed: document.querySelectorAll("#inspectorBody .nearest-item").length,
  selected: state.selected ? state.selected.type : null,
  search: window.location.search,
});

async function tapGroupOnMap(page, preferSmall = false) {
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  const target = await page.evaluate(`(() => { stopViewportAnimation(); return ${FIND_GROUP(preferSmall)}; })()`);
  expect(target, "a group badge is on screen at the default view or after zooming in").not.toBeNull();
  await tapCanvasPoint(page, target.point);
  await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(target.count);
  await waitForUiToSettle(page);
}

/** Drills into a sub-group of the expanded group: the same call a tap on a smaller badge makes. Returns its size. */
function drillIntoInnerGroup(page) {
  return page.evaluate(() => {
    const items = state.clusterExpanded.items.slice(0, Math.max(2, Math.ceil(state.clusterExpanded.items.length / 2)));
    const itemsByType = {};
    for (const [type, list] of Object.entries(clusterItemsByType(state.clusterExpanded))) {
      const subset = list.filter((item) => items.includes(item));
      if (subset.length) itemsByType[type] = subset;
    }
    const types = Object.keys(itemsByType);
    focusNearbyOnClusterGroup({ items, itemsByType, itemType: types.length > 1 ? "_mega" : types[0] });
    return items.length;
  });
}

test.describe("Back returns to the expanded group", () => {
  test("a place picked from the list: Back, Forward and the inspector's back arrow all return to the same group", async ({ page }) => {
    await setup(page);
    const realRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    await tapGroupOnMap(page);
    const before = await page.evaluate(GROUP_SUMMARY);
    expect(before.expanded).toBe(true);
    expect(before.radius, "the tap borrowed its own radius").not.toBe(realRadius);
    expect(before.search, "the address bar never carries the borrowed radius").not.toContain(`radius=${before.radius}`);

    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);

    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);

    // Forward re-opens the place; Back returns again.
    await page.goForward();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    expect(await page.evaluate(() => state.clusterExpanded)).toBeNull();
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);

    // Step to the next place in the group using the inspector's own back arrow.
    await page.locator("#inspectorBody .nearest-item").nth(1).click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);

    // Leaving the group later gives back the reader's real radius.
    await page.evaluate(() => exitClusterExpansion());
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(realRadius);
  });

  test("a place selected from the map rather than the list also returns to the group on Back", async ({ page }) => {
    await setup(page);
    await tapGroupOnMap(page, true);
    const before = await page.evaluate(GROUP_SUMMARY);
    const pin = await page.evaluate(() => {
      stopViewportAnimation();
      // The expanded group lands on its ordinary fit, which can still be sub-clusters only (pointers
      // merge only where they overlap). Zoom in about the centre until a single pin stands on its own.
      for (let step = 0; step < 14; step++) {
        const iconSize = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
        for (const single of buildMapMarkers(activeIconLookup(), worldToScreen).filter((marker) => marker.items.length === 1)) {
          const point = { x: single.screenPt.x, y: single.screenPt.y - iconSize * 0.416 };
          const hit = findHit(point, screenToWorld(point.x, point.y));
          // (A touch within a finger's width of the sheet is the sheet's, not the map's.)
          const reach = bestVisibleCanvasRect();
          if (point.x < reach.x || point.x > reach.x + reach.width || point.y < reach.y || point.y > reach.y + reach.height - 30 * pixelRatio()) continue;
          if (!findClusterHit(point) && hit && hit.item === single.items[0]) return point;
        }
        const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 1.4;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        draw();
      }
      return null;
    });
    expect(pin, "the expanded group shows a single pin to tap").not.toBeNull();
    await tapCanvasPoint(page, pin);
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);

    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);
  });

  test("two nested group levels retrace one at a time, ending on the reader's own radius", async ({ page }) => {
    await setup(page);
    const realRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    await tapGroupOnMap(page, "nested");
    const outer = await page.evaluate(GROUP_SUMMARY);
    const innerCount = await drillIntoInnerGroup(page);
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(innerCount);
    const inner = await page.evaluate(GROUP_SUMMARY);
    expect(inner.keys.length).toBe(innerCount);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);

    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(inner);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(outer.keys.length);
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(outer);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes), { message: "the reader's own radius is back" }).toBe(realRadius);
  });
});

test.describe("Back onto an expanded group from other screens", () => {
  for (const [name, open] of [
    ["Search", () => openSearchScreen()],
    ["Filters", () => openFiltersScreen()],
  ]) {
    test(`Back from ${name} restores the group with that screen closed, and nothing drops it afterwards`, async ({ page }) => {
      await setup(page);
      await tapGroupOnMap(page);
      const before = await page.evaluate(GROUP_SUMMARY);
      await page.evaluate(open);
      await expect.poll(() => page.evaluate(() => state.searchScreenOpen || state.filterScreenOpen)).toBe(true);
      await page.goBack();
      await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(before.keys.length);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.searchScreenOpen || state.filterScreenOpen || mapSetupModalActive())).toBe(false);
      expect(await page.evaluate(GROUP_SUMMARY), "same members, radius, list and address bar").toEqual(before);

      // Forward lands on the screen again, with the group closed behind it.
      await page.goForward();
      await expect.poll(() => page.evaluate(() => state.searchScreenOpen || state.filterScreenOpen)).toBe(true);
      expect(await page.evaluate(() => state.clusterExpanded)).toBeNull();
    });
  }

  test("a group left by dragging the map is not re-expanded by Back from a place picked afterwards", async ({ page }) => {
    await setup(page);
    const realRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    await tapGroupOnMap(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 4;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 20, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    await waitForUiToSettle(page);
    const afterDrag = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(afterDrag, "the real radius is back").toBe(realRadius);

    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(realRadius);
  });
});

test.describe("A group left in place stays left", () => {
  async function leaveBy(page, how) {
    if (how === "wheel") {
      const box = await page.locator("#mapCanvas").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4);
      await page.mouse.wheel(0, -300);
    } else if (how === "slider") {
      await page.evaluate(() => applyWalkingRadiusChange(12, { animate: false }));
    } else {
      const box = await page.locator("#mapCanvas").boundingBox();
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 4;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 60, cy + 20, { steps: 6 });
      await page.mouse.up();
    }
    await expect.poll(() => page.evaluate(() => Boolean(state.clusterExpanded))).toBe(false);
    await page.waitForFunction(() => state.wheelRadiusSettleTimer == null);
    await waitForUiToSettle(page);
  }

  for (const how of ["wheel", "slider", "drag"]) {
    test(`after a ${how}, Back from a picked place and then Forward onto that entry both show the plain view`, { tag: how === "wheel" ? "@desktop" : [] }, async ({ page }) => {
      await setup(page);
      await tapGroupOnMap(page);
      await leaveBy(page, how);
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
      await waitForUiToSettle(page);
      // The radius in force when the reader left the view. Read after the pick has settled: a wheel
      // gesture's own radius easing can still be landing when leaveBy returns.
      const left = await page.evaluate(() => state.walkingDistanceMinutes);
      await page.goBack();
      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => Boolean(state.clusterExpanded)), "Back: plain view").toBe(false);
      expect(await page.evaluate(() => state.walkingDistanceMinutes), "Back: the reader's radius").toBe(left);
      // Back past the group's entry, then Forward onto it.
      await page.goBack();
      await waitForUiToSettle(page);
      await page.goForward();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => Boolean(state.clusterExpanded)), "Forward: plain view").toBe(false);
      expect(await page.evaluate(() => state.walkingDistanceMinutes), "Forward: the reader's radius").toBe(left);
    });
  }
});

test.describe("Rapid history steps", () => {
  test("Back, Forward, Back in one task ends on a screen that matches its entry, with every selection hold released", async ({ page }) => {
    await setup(page);
    await tapGroupOnMap(page);
    const before = await page.evaluate(GROUP_SUMMARY);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      const transition = state.selectionTransition;
      let held = transition.mapHeld;
      window.__holds = { started: 0, released: 0 };
      Object.defineProperty(transition, "mapHeld", {
        configurable: true,
        get() { return held; },
        set(next) {
          if (next && !held) window.__holds.started += 1;
          if (!next && held) window.__holds.released += 1;
          held = next;
        },
      });
      history.back();
      history.forward();
      history.back();
    });
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    // The browser resolves the three queued traversals itself; whichever entry it lands on, the
    // screen must describe that entry: the group exactly when the entry carries one.
    const landed = await page.evaluate(() => ({
      entryHasGroup: Boolean(history.state && history.state.forestNearbyAnchor && history.state.forestNearbyAnchor.cluster),
      expanded: Boolean(state.clusterExpanded),
      selected: state.selected,
    }));
    expect(landed.selected).toBeNull();
    expect(landed.expanded).toBe(landed.entryHasGroup);
    if (landed.entryHasGroup) expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);
    const holds = await page.evaluate(() => ({ ...window.__holds, held: state.selectionTransition.mapHeld }));
    expect(holds.held).toBe(false);
    expect(holds.released, "every hold that started was released exactly once").toBe(holds.started);
  });
});

test.describe("Back before the place's exit fade has finished (motion enabled)", () => {
  async function trace(page) {
    await page.evaluate(() => {
      window.__moves = [];
      const orig = window.moveCamera;
      window.moveCamera = function (target) {
        window.__moves.push({ toScale: target.scale });
        return orig.apply(this, arguments);
      };
    });
  }

  for (const headingUp of [false, true]) {
    test(`makes one camera move and releases the selection hold${headingUp ? " with the phone held up" : ""}`, async ({ page }) => {
      await setup(page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      if (headingUp) {
        await page.evaluate(() => {
          state.compassHeadingTarget = 40;
          state.compassHeading = 40;
          state.renderedNavigationHeading = 40;
          window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
          state.compassLastEventAt = performance.now();
        });
        await browseBesideReader(page);
      }
      await tapGroupOnMap(page);
      const before = await page.evaluate(GROUP_SUMMARY);
      await trace(page);
      // Pick the place and press Back in the same task: the place's camera move is still waiting
      // out the pins' exit fade, so the hold is pending whatever the runner's speed.
      const pending = await page.evaluate(() => {
        document.querySelector("#inspectorBody .nearest-item").click();
        const held = state.selectionTransition.mapHeld;
        // Moves made before the browser even delivers the Back (a slow runner can outlast the
        // fade) belong to the place, not to Back: only count from the moment popstate fires.
        const restore = window.restoreNearbyAnchorFromHistory;
        window.restoreNearbyAnchorFromHistory = function () {
          window.__moves = [];
          window.restoreNearbyAnchorFromHistory = restore;
          return restore.apply(this, arguments);
        };
        // Registered after the app's own handler, so it reads the state that handler left behind.
        window.addEventListener("popstate", () => {
          window.__afterBack = { mapHeld: state.selectionTransition.mapHeld, token: state.selectionMapTransitionToken };
        }, { once: true });
        history.back();
        return held;
      });
      expect(pending, "the place's hold was pending when Back was pressed").toBe(true);
      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      await waitForUiToSettle(page);
      // Let any stale selection timer that would still fire have its chance.
      await page.evaluate(() => new Promise((resolve) => {
        const until = performance.now() + SELECTION_MARKER_EXIT_MS + SELECTION_MARKER_EXIT_MAX_STAGGER_MS + 200;
        const tick = () => (performance.now() >= until ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }));
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => window.__afterBack), "the hold is released by Back itself, not left to the settle loop")
        .toEqual({ mapHeld: false, token: null });
      const state2 = await page.evaluate(() => ({
        mapHeld: state.selectionTransition.mapHeld,
        viewportPending: state.selectionTransition.viewportPending,
        token: state.selectionMapTransitionToken,
        moves: window.__moves.length,
      }));
      expect(state2.mapHeld).toBe(false);
      expect(state2.viewportPending).toBe(false);
      expect(state2.token).toBeNull();
      expect(state2.moves, "one ease to the group, none to the abandoned place").toBe(1);
      expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);
    });
  }
});

test.describe("Back from Filters onto a group with the phone held up (motion enabled)", () => {
  test("makes one camera move and leaves no pins held", async ({ page }) => {
    await setup(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      state.compassHeadingTarget = 40;
      state.compassHeading = 40;
      state.renderedNavigationHeading = 40;
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      state.compassLastEventAt = performance.now();
    });
    await browseBesideReader(page);
    await tapGroupOnMap(page);
    const before = await page.evaluate(GROUP_SUMMARY);
    await page.evaluate(() => openFiltersScreen());
    await expect.poll(() => page.evaluate(() => state.filterScreenOpen)).toBe(true);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__moves = [];
      const orig = window.moveCamera;
      window.moveCamera = function (target) {
        window.__moves.push({ toScale: target.scale });
        return orig.apply(this, arguments);
      };
      const restore = window.restoreNearbyAnchorFromHistory;
      window.restoreNearbyAnchorFromHistory = function () {
        window.__moves = [];
        window.restoreNearbyAnchorFromHistory = restore;
        return restore.apply(this, arguments);
      };
      history.back();
    });
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(before.keys.length);
    await waitForUiToSettle(page);
    const after = await page.evaluate(() => ({ moves: window.__moves.length, held: state.selectionTransition.mapHeld, token: state.selectionMapTransitionToken }));
    expect(after.moves, "one ease").toBe(1);
    expect(after.held).toBe(false);
    expect(after.token).toBeNull();
    expect(await page.evaluate(GROUP_SUMMARY)).toEqual(before);
  });
});

test.describe("Back from a place picked inside nested groups", () => {
  test("two quick Back presses end on the outer group with its radius and the reader's own radius to give back", async ({ page }) => {
    await setup(page);
    const realRadius = await page.evaluate(() => state.walkingDistanceMinutes);
    // A group that really nests: the 150 trees nearest the reader (within the history snapshot's member limit), whose
    // nearest half is a smaller group of its own. The same call a tap on its badge makes.
    await page.evaluate(() => {
      const u = nearbyOrigin() && projectLonLat(nearbyOrigin().longitude, nearbyOrigin().latitude);
      const items = [...buildNearbyIconLookup().tree]
        .sort((a, b) => Math.hypot(a.point.x - u.x, a.point.y - u.y) - Math.hypot(b.point.x - u.x, b.point.y - u.y)).slice(0, 150);
      focusNearbyOnClusterGroup({ items, itemsByType: { tree: items }, itemType: "tree" });
    });
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(150);
    await waitForUiToSettle(page);
    const outer = await page.evaluate(GROUP_SUMMARY);
    const outerPre = await page.evaluate(() => state.preClusterWalkingDistanceMinutes);
    await drillIntoInnerGroup(page);
    await waitForUiToSettle(page);
    const inner = await page.evaluate(GROUP_SUMMARY);
    expect(inner.radius, "the inner group borrowed a radius of its own").not.toBe(outer.radius);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);

    // Both presses land in one task, before the first has been applied.
    await page.evaluate(() => { history.back(); history.back(); });
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length ?? 0)).toBe(outer.keys.length);
    await waitForUiToSettle(page);
    expect(await page.evaluate(GROUP_SUMMARY), "the outer group, its radius and its list").toEqual(outer);
    expect(await page.evaluate(() => state.preClusterWalkingDistanceMinutes), "the radius it will give back").toBe(outerPre);
    expect(await page.evaluate(() => state.selectionCluster)).toBeNull();
    await page.evaluate(() => exitClusterExpansion());
    expect(await page.evaluate(() => state.walkingDistanceMinutes), "leaving the group gives back the reader's own radius").toBe(realRadius);
  });
});

test.describe("The Nearby list after Back from a place picked in a group", () => {
  // Decision: Back rebuilds the group's Nearby list from scratch (as every Back to a Nearby view does), so it
  // opens at the top with nothing focused. Nothing records or restores a scroll offset or a focused row, and
  // nothing leaves focus on a row that no longer exists.
  test("opens at the top with focus released, not stranded on a removed row", async ({ page }) => {
    await setup(page);
    await tapGroupOnMap(page, "largest");
    const scroller = () => page.evaluate(() => {
      const el = document.querySelector("#inspectorBody").closest(".inspector-scroll");
      return { top: el.scrollTop, scrollable: el.scrollHeight > el.clientHeight + 2 };
    });
    const row = page.locator("#inspectorBody .nearest-item").last();
    await row.scrollIntoViewIfNeeded();
    await page.evaluate(() => { document.querySelector("#inspectorBody").closest(".inspector-scroll").scrollTop = 60; });
    await row.focus();
    const scrolled = await scroller();
    expect(scrolled.scrollable, "the group list is taller than the panel, so a scroll offset is meaningful").toBe(true);
    expect(scrolled.top).toBeGreaterThan(0);
    await row.click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    expect((await scroller()).top, "a fresh list, at the top").toBe(0);
    const focus = await page.evaluate(() => ({
      connected: document.activeElement?.isConnected ?? false,
      onRow: Boolean(document.activeElement?.closest?.("#inspectorBody .nearest-item")),
    }));
    expect(focus.connected, "focus is never left on a removed element").toBe(true);
    expect(focus.onRow, "no row keeps focus from before the pick").toBe(false);
  });
});

test.describe("Back after a deliberate camera arc with the phone held up (motion enabled)", () => {
  test("the restore is not mistaken for the arc already in flight, and lands on the group's own framing", async ({ page }) => {
    await setup(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      state.compassHeadingTarget = 40;
      state.compassHeading = 40;
      state.renderedNavigationHeading = 40;
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      state.compassLastEventAt = performance.now();
    });
    await browseBesideReader(page);
    await tapGroupOnMap(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
    await page.evaluate(() => {
      window.__moves = [];
      const orig = window.moveCamera;
      window.moveCamera = function (target, ms, cb, opts) {
        const outcome = orig.apply(this, arguments);
        window.__moves.push({ deliberate: Boolean(opts && opts.deliberate), outcome: outcome ?? null, toScale: target.scale });
        return outcome;
      };
    });
    // Watch every frame for the arc from before the pick, and press Back in the very task that sees it in
    // flight. Polling from the test process can step over a short arc entirely on a loaded runner, so Back
    // would never land mid-arc.
    await page.evaluate(() => {
      const restore = window.restoreNearbyAnchorFromHistory;
      window.__arcAtBack = new Promise((resolve) => {
        const watch = () => {
          if (state.viewportAnimationTo == null || !window.__moves.some((move) => move.deliberate)) { requestAnimationFrame(watch); return; }
          const moves = window.__moves.slice();
          window.restoreNearbyAnchorFromHistory = function () {
            window.__moves = [];
            window.restoreNearbyAnchorFromHistory = restore;
            return restore.apply(this, arguments);
          };
          history.back();
          resolve(moves);
        };
        watch();
      });
    });
    await page.locator("#inspectorBody .nearest-item").first().click();
    const arc = await page.evaluate(() => window.__arcAtBack);
    expect(arc.some((move) => move.deliberate), "the pick made a deliberate move").toBe(true);
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null)).toBe(true);
    const after = await page.evaluate(() => ({ viewport: { ...state.viewport }, moves: window.__moves }));
    expect(after.moves.length, "Back moved the camera").toBeGreaterThan(0);
    expect(after.moves.map((move) => move.outcome), "no restore move was dropped as a repeat of the arc").not.toContain("ignored");
    expect(after.viewport.scale / before.scale, "back on the group's own framing").toBeGreaterThan(0.98);
    expect(after.viewport.scale / before.scale).toBeLessThan(1.02);
  });
});


// A pinch takes the camera over from an open group, as the wheel, a double tap and a drag do.
test.describe("Fingers on an open group", () => {
  // Steady readings, as a phone reports them (Chrome reports the heading as 360 minus alpha).
  const compass = (page, heading) => page.evaluate(async (deg) => {
    for (let i = 0; i < 40; i += 1) {
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 360 - deg, beta: 0, gamma: 0, absolute: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  }, heading);
  const touch = (page, type, spread) => page.evaluate(([kind, width]) => {
    const box = els.canvas.getBoundingClientRect();
    for (const id of [1, 2]) {
      els.canvas.dispatchEvent(new PointerEvent(kind, { pointerId: 7000 + id, pointerType: "touch", isPrimary: id === 1, bubbles: true,
        clientX: box.left + box.width / 2 + (id === 1 ? -0.5 : 0.5) * width, clientY: box.top + box.height * 0.3 }));
    }
  }, [type, spread]);
  const scale = (page) => page.evaluate(() => state.viewport.scale);

  async function openGroupWithCompass(page) {
    await setup(page);
    await tapGroupOnMap(page);
    await compass(page, 90);
    await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading))).toBe(90);
    await waitForUiToSettle(page);
  }

  test("a pinch leaves the group and its zoom holds as the phone turns and the reader walks", async ({ page, context }) => {
    await openGroupWithCompass(page);
    await touch(page, "pointerdown", 100);
    for (let width = 110; width <= 200; width += 15) await touch(page, "pointermove", width);
    await touch(page, "pointerup", 200);
    await waitForUiToSettle(page);
    const pinched = await scale(page);

    await compass(page, 150);
    await context.setGeolocation({ latitude: 51.6653, longitude: 0.045, accuracy: 10 });
    await expect.poll(() => page.evaluate(() => state.userLocation.latitude)).toBeCloseTo(51.6653, 5);
    await waitForFrames(page, 6);
    await waitForUiToSettle(page);
    expect(await scale(page) / pinched).toBeCloseTo(1, 3);
    expect(await page.evaluate(() => state.clusterExpanded)).toBeNull();
  });

  test("two fingers resting on the map do not leave the group", async ({ page }) => {
    await openGroupWithCompass(page);
    await touch(page, "pointerdown", 100);
    await touch(page, "pointermove", 102);
    // Held for longer than a two-finger tap.
    await page.waitForFunction(() => state.twoFingerTap && performance.now() - state.twoFingerTap.at > DOUBLE_TAP_MS);
    await touch(page, "pointerup", 102);
    await waitForFrames(page, 4);
    expect(await page.evaluate(() => Boolean(state.clusterExpanded))).toBe(true);
  });
});
