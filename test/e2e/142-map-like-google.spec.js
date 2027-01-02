// @ts-check
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, openNearby, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw,
  skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

// The map behaves as people expect from Google Maps: twist to rotate, pinch to zoom everywhere, a north button,
// the pointer button back to you and your compass heading, and nothing moving the map back by itself.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });
const HERE = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: HERE, permissions: ["geolocation"] });
// Screens are pictured out of season: the Christmas robin appears from 24 December to 5 January.
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
// The pins are back and fully drawn after a camera move.
const pinsBack = (page) => page.waitForFunction(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1);

// Two fingers about the middle of the upper map: spread (px) and angle (degrees clockwise) over a few moves.
const fingers = (page, { from = 120, to = 120, turn = 0 } = {}) => page.evaluate(([a, b, deg]) => {
  const canvas = els.canvas;
  const box = canvas.getBoundingClientRect();
  const mid = { x: box.left + box.width / 2, y: box.top + box.height * 0.3 };
  const send = (type, id, spread, angle) => {
    const side = id === 1 ? -0.5 : 0.5;
    const rad = angle * Math.PI / 180;
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7000 + id, pointerType: "touch", isPrimary: id === 1, bubbles: true,
      clientX: mid.x + side * spread * Math.cos(rad), clientY: mid.y + side * spread * Math.sin(rad) }));
  };
  for (const id of [1, 2]) send("pointerdown", id, a, 0);
  for (let i = 1; i <= 8; i++) for (const id of [1, 2]) send("pointermove", id, a + (b - a) * i / 8, deg * i / 8);
  for (const id of [1, 2]) send("pointerup", id, b, deg);
}, [from, to, turn]);

// The compass bearing at the top of the screen, read from where two points of ground are drawn.
const bearingUp = (page) => page.evaluate(() => {
  const here = state.userLocation.point;
  const at = worldToScreenFlat(here);
  const north = worldToScreenFlat({ x: here.x, y: here.y - 100 });
  const onScreen = Math.atan2(north.x - at.x, at.y - north.y) * 180 / Math.PI;
  return Math.round((360 - onScreen) % 360) % 360;
});
const pointer = (page) => page.locator("#recentreMapButton");
const north = (page) => page.getByRole("button", { name: "Face north" });
const userOnScreen = (page) => page.evaluate(() => worldToScreen(state.userLocation.point));

test("a two-finger twist rotates the map and turns compass heading off until the pointer button", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await fingers(page, { turn: 52 });
  await waitForFrames(page, 4);
  // Twisting clockwise by 52 degrees, less the slop, carries the bearing at the top anticlockwise.
  await expect.poll(() => bearingUp(page)).toBe(50);
  await page.evaluate(() => { state.compassHeading = 200; state.compassHeadingTarget = 200; requestDraw(); });
  await waitForFrames(page, 6);
  expect(await bearingUp(page)).toBe(50);
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(200);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
});

test("a twist rotates the map with no compass, and a plain pinch never does", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { from: 100, to: 160, turn: 8 });
  await waitForFrames(page, 4);
  expect(await bearingUp(page)).toBe(0);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
});

const camera = (page) => page.evaluate(() => ({ ...state.viewport }));
const settled = async (page) => {
  await page.waitForFunction(() => !state.viewportAnimationTo && !state.headingUpEntryAnim, null, { timeout: 15000 });
  await waitForUiToSettle(page);
};

test("on a walk, \"Back to the walk\" undoes a twist and frames the route again", async ({ page }) => {
  await openNearby(page);
  await page.locator("#exploreToggle").click();
  await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
  await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  await settled(page);
  const framed = await camera(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.getByRole("button", { name: "Back to the walk" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await settled(page);
  await expect(page.getByRole("button", { name: "Back to the walk" })).toBeHidden();
  const back = await camera(page);
  expect(back.scale / framed.scale).toBeCloseTo(1, 1);
  expect(Math.hypot(back.tx - framed.tx, back.ty - framed.ty)).toBeLessThan(8);
  expect(await page.evaluate(() => state.userHeading)).toBeNull();
});

test("on a town, the way back pill undoes a twist", async ({ page }) => {
  await openNearby(page);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
  await settled(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.getByRole("button", { name: "Back to Loughton" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeHidden();
  expect(await page.evaluate(() => state.userHeading)).toBeNull();
});

test("a town chosen from a turned map is framed north-up", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.evaluate(() => chooseTown("loughton"));
  await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
  await expect.poll(() => bearingUp(page)).toBe(0);
});

test("a map turned on Nearby still offers the way back once a town is opened", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await page.getByRole("button", { name: "Back to Loughton" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeHidden();
});

test("on a selected place, the pointer button turns compass heading back on", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await page.locator(".nearest-item").first().click();
  await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
  await settled(page);
  // Orientation and location remain separate while following a route.
  await expect(north(page)).toBeVisible();
  await fingers(page, { turn: 52 });
  await expect(north(page)).toBeVisible();
  await expect(pointer(page)).toBeVisible();
  await pointer(page).click();
  await expect.poll(() => page.evaluate(() => state.userHeading)).toBeNull();
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("a right-drag rotates the map", { tag: "@desktop" }, async ({ page, isMobile }) => {
  test.skip(isMobile, "mouse gesture");
  const box = await openNearby(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + box.width / 2 - 180, box.y + box.height / 3, { steps: 6 });
  await page.mouse.up({ button: "right" });
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("the north button faces north, keeps the place, and leaves compass heading off until the pointer button", async ({ page }) => {
  await openNearby(page);
  await expect(north(page)).toBeHidden();
  await page.evaluate(() => {
    state.compassHeading = 90; state.compassHeadingTarget = 90; state.compassLastEventAt = performance.now();
    alignHeadingUpNavigationViewport({ force: true });
  });
  await expect(north(page)).toBeVisible();
  const before = await userOnScreen(page);
  await north(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Follow phone heading", exact: true })).toBeVisible();
  const after = await userOnScreen(page);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(6);
  await page.evaluate(() => { showCompassCalibrationPrompt(); });
  await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("the compass remains usable facing north, locks orientation independently of GPS and can follow the phone again", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await page.evaluate(() => { state.compassHeading = state.compassHeadingTarget = 0; state.compassLastEventAt = performance.now(); requestDraw(); });
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(north(page)).toBeVisible();
  await expect(page.locator("#northButton .north-letter")).toHaveText("N");
  const before = await userOnScreen(page);
  const url = page.url();
  await north(page).click();
  const follow = page.getByRole("button", { name: "Follow phone heading", exact: true });
  await expect(follow).toBeVisible();
  await page.evaluate(() => { state.compassHeading = state.compassHeadingTarget = 90; state.compassLastEventAt = performance.now(); requestDraw(); });
  await waitForFrames(page, 6);
  expect(await bearingUp(page)).toBe(0);
  expect(await page.evaluate(() => state.userHeading)).toBe(0);
  expect(page.url()).toBe(url);
  expect(Math.hypot((await userOnScreen(page)).x - before.x, (await userOnScreen(page)).y - before.y)).toBeLessThan(6);
  await follow.click();
  await expect.poll(() => bearingUp(page)).toBe(90);
  await expect(north(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const m = new DOMMatrix(getComputedStyle(els.northButton.firstElementChild).transform);
    return Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI);
  })).toBe(-90);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
  expect(page.url()).toBe(url);
});

test("a static flat town's north compass disappears at north and never offers an unavailable phone heading", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
  await openNearby(page, { headingUp: true });
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  await settled(page);
  await expect(page.locator("#northButton")).toBeHidden();
  await fingers(page, { turn: -102 });
  await expect(north(page)).toBeVisible();
  await north(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.locator("#northButton")).toBeHidden();
  await expect(page.getByRole("button", { name: "Follow phone heading" })).toHaveCount(0);
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
});

test("the pointer button leaves a long-pressed spot and returns to you and your compass heading", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await settled(page);
  const before = await userOnScreen(page);
  const spot = await emptySpot(page);
  await touch(page, [["pointerdown", 1, spot.x, spot.y]]);
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
  await touch(page, [["pointerup", 1, spot.x, spot.y]]);
  await settled(page);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "false");
  await pointer(page).click();
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(false);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
  await settled(page);
  await expect.poll(() => bearingUp(page)).toBe(90);
  await expect.poll(async () => { const at = await userOnScreen(page); return Math.hypot(at.x - before.x, at.y - before.y); }).toBeLessThan(8);
});

test.describe("with no position shared", () => {
  test.use({ permissions: [] });

  test("after dragging away from a long-pressed spot, the pointer button returns to that spot", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
    await settled(page);
    await page.evaluate(() => {
      for (const id of ["adventureBanner", "compassCalibrationBanner", "locationInviteBanner", "consentBanner"]) {
        const el = document.getElementById(id);
        if (el) el.hidden = true;
      }
    });
    await settleMapIconsAndDraw(page);
    expect(await page.evaluate(() => hasRealLocation())).toBe(false);
    const spot = await emptySpot(page);
    await touch(page, [["pointerdown", 1, spot.x, spot.y]]);
    await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
    await touch(page, [["pointerup", 1, spot.x, spot.y]]);
    await settled(page);
    const browsed = () => page.evaluate(() => state.nearbyAnchor && worldToScreen(state.nearbyAnchor.point));
    const before = await browsed();
    await touch(page, [["pointerdown", 1, 200, 200], ["pointermove", 1, 150, 160], ["pointermove", 1, 90, 110], ["pointerup", 1, 90, 110]]);
    await expect.poll(async () => { const at = await browsed(); return Math.hypot(at.x - before.x, at.y - before.y); }).toBeGreaterThan(50);
    await pointer(page).click();
    await settled(page);
    expect(await page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
    await expect.poll(async () => { const at = await browsed(); return Math.hypot(at.x - before.x, at.y - before.y); }).toBeLessThan(8);
  });
});

test("a town opened after the north button offers one tap back to compass heading", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await north(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await page.getByRole("button", { name: "Back to Loughton" }).click();
  await expect.poll(() => page.evaluate(() => state.userHeading)).toBeNull();
});

test("the north button hands keyboard focus to the map when it goes", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { turn: -102 });
  await north(page).focus();
  await page.keyboard.press("Enter");
  await expect(north(page)).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.activeElement === els.canvas)).toBe(true);
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("touching the map stops the north button's turn", async ({ page }) => {
    await openNearby(page);
    await fingers(page, { turn: -102 });
    await expect(north(page)).toBeVisible();
    await settled(page);
    // Click, touch at once, then watch every frame for well over the time the turn would take.
    const turns = await page.evaluate(() => new Promise((resolve) => {
      els.northButton.click();
      const box = els.canvas.getBoundingClientRect();
      for (const type of ["pointerdown", "pointerup"]) {
        els.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7009, pointerType: "touch", bubbles: true,
          clientX: box.left + 40, clientY: box.top + 90 }));
      }
      const seen = [];
      const started = performance.now();
      const sample = () => {
        seen.push(Math.round(navigationMapRotationDegrees()));
        if (performance.now() - started < 3 * ANCHORED_DRAG_RETURN_MS || seen.length < 10) requestAnimationFrame(sample);
        else resolve(seen);
      };
      requestAnimationFrame(sample);
    }));
    expect(new Set(turns).size).toBe(1);
    expect(await bearingUp(page)).toBeGreaterThan(45);
  });

  test("a few steps beside the chosen place do not move a map that could not come closer", async ({ page, context }) => {
    await openNearby(page);
    await page.locator(".nearest-item").first().click();
    await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
    await settled(page);
    const place = await page.evaluate(() => ({ latitude: selectedCompassTarget().latitude, longitude: selectedCompassTarget().longitude }));
    const standAt = async (metresNorth) => {
      const latitude = place.latitude + metresNorth / 111320;
      await context.setGeolocation({ latitude, longitude: place.longitude, accuracy: 5 });
      await page.waitForFunction((lat) => Math.abs(state.userLocation.latitude - lat) < 1e-7, latitude);
      await settled(page);
    };
    await standAt(8);
    await page.evaluate(() => ensureUserAndSelectionVisible({ force: true, animate: false }));
    await settled(page);
    const framed = await camera(page);
    await standAt(14);
    await page.waitForFunction(() => !state.locationGlide);
    await waitForFrames(page, 6);
    await settled(page);
    const after = await camera(page);
    expect(after.scale / framed.scale).toBeCloseTo(1, 3);
    expect(Math.hypot(after.tx - framed.tx, after.ty - framed.ty)).toBeLessThan(2);
  });
});

test("a pinch on Nearby zooms the map and leaves the walking distance alone", async ({ page }) => {
  await openNearby(page);
  const before = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));
  await fingers(page, { from: 100, to: 200 });
  await waitForFrames(page, 4);
  const after = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));
  expect(after.scale).toBeGreaterThan(before.scale * 1.5);
  expect(after.minutes).toBe(before.minutes);
});

test("a nudged map stays where it was left however far the walker goes", async ({ page, context }) => {
  await page.clock.install();
  await openNearby(page, { headingUp: true });
  await fingers(page, { from: 100, to: 130 });
  await expect(pointer(page)).toBeVisible();
  await page.clock.runFor(15000);
  for (const step of [1, 2, 3]) {
    const y = await page.evaluate(() => state.userLocation.point.y);
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.0006 * step });
    await expect.poll(async () => { await page.clock.runFor(1000); return page.evaluate(() => state.userLocation.point.y); }).not.toBe(y);
  }
  await page.clock.runFor(3000);
  await expect(pointer(page)).toBeVisible();
});

test("snapshot: nearby map rotated by hand, with the north and pointer buttons", { tag: "@desktop" }, async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await openNearby(page);
  await page.evaluate(() => { beginFreePan(); setUserHeading(60); schedulePanSettle(); });
  await expect(north(page)).toBeVisible();
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "false");
  await pinsBack(page);
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("nearby-rotated-by-hand.png");
});

// Synthetic fingers at given fractions of the map: each step is [type, id, x, y] in CSS px from the map's top left.
const touch = (page, steps) => page.evaluate((list) => {
  const box = els.canvas.getBoundingClientRect();
  for (const [type, id, x, y] of list) {
    els.canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7000 + id, pointerType: "touch", isPrimary: id === 1, bubbles: true,
      clientX: box.left + x, clientY: box.top + y }));
  }
}, steps);
const tapSteps = (x, y, id = 1) => [["pointerdown", id, x, y], ["pointerup", id, x, y]];

// A spot of the upper map where a tap would open nothing: no pin, group, label or the reader's own dot.
const emptySpot = (page) => page.evaluate(() => {
  const box = els.canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio;
  const pins = ["tree", "town-tree", "addedtree", "cow", "landmark", "water", "environment", "path"];
  for (let y = 80; y < box.height * 0.45; y += 17) {
    for (let x = 60; x < box.width - 60; x += 17) {
      const at = { x: x * ratio, y: y * ratio };
      const near = [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].map(([dx, dy]) => ({ x: at.x + dx * ratio, y: at.y + dy * ratio }));
      if (near.every((p) => !findClusterHit(p) && !userLocationHit(p) && !pins.includes(findHit(p, screenToWorld(p.x, p.y)).type)
        && !pins.includes(findMapLabelHit(p)?.type))) return { x, y };
    }
  }
  return null;
});
// The tap is behind us: any press it left running (a long press) or waiting for (a second tap) has had its time.
const tapHasPassed = (page) => page.waitForFunction(() => performance.now() - state.lastGroundTap.at > LONG_PRESS_MS);
const view = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty,
  anchor: Boolean(state.nearbyAnchor), selected: state.selected?.type || null, path: location.pathname }));
const ready = async (page) => {
  await openNearby(page);
  await settled(page);
  await settleMapIconsAndDraw(page);
};

test("the map is not shaded outside the walking distance, however small that distance is", async ({ page }) => {
  await ready(page);
  // The ground alone, drawn with a 1 minute and then a 60 minute walking distance, same camera. The distance changes which
  // pins and groups show, each group with a faint patch under it, so those are left out of both drawings.
  const { differing, mean, colours } = await page.evaluate(() => {
    window.drawMapMarkers = () => {};
    const ground = (minutes) => {
      state.walkingDistanceMinutes = minutes;
      draw();
      return els.canvas.getContext("2d").getImageData(0, 0, els.canvas.width, els.canvas.height).data;
    };
    const small = ground(1);
    const large = ground(60);
    let count = 0, sum = 0;
    const seen = new Set();
    for (let i = 0; i < small.length; i += 4) {
      const by = Math.abs(small[i] + small[i + 1] + small[i + 2] - large[i] - large[i + 1] - large[i + 2]) / 3;
      if (by > 2) count += 1;
      sum += by;
      if (small[i + 3] === 255) seen.add((small[i] << 16) | (small[i + 1] << 8) | small[i + 2]);
    }
    return { differing: count / (small.length / 4), mean: sum / (small.length / 4), colours: seen.size };
  });
  // Two blank canvases would also match.
  expect(colours, "colours of opaque ground drawn").toBeGreaterThan(8);
  expect(differing, "share of the ground that changes with the walking distance").toBeLessThan(0.02);
  expect(mean, "mean change in the ground's brightness, of 255").toBeLessThan(0.5);
});

test("a tap on empty map moves nothing, and a long press there moves the browse spot", async ({ page }) => {
  await ready(page);
  const spot = await emptySpot(page);
  const before = await view(page);
  await touch(page, tapSteps(spot.x, spot.y));
  await tapHasPassed(page);
  expect(await view(page)).toEqual(before);
  await touch(page, [["pointerdown", 1, spot.x, spot.y]]);
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
  await touch(page, [["pointerup", 1, spot.x, spot.y]]);
});

test("a tap on empty map leaves a selected place selected", async ({ page }) => {
  await ready(page);
  await page.locator(".nearest-item").first().click();
  await page.waitForFunction(() => hasRealSelection());
  await settled(page);
  const spot = await emptySpot(page);
  const before = await view(page);
  await touch(page, tapSteps(spot.x, spot.y));
  await tapHasPassed(page);
  expect(await view(page)).toEqual(before);
});

test("a double tap zooms in about the point and a two-finger tap zooms out", async ({ page }) => {
  await ready(page);
  const spot = await emptySpot(page);
  const before = await view(page);
  await touch(page, [...tapSteps(spot.x, spot.y), ...tapSteps(spot.x, spot.y)]);
  await expect.poll(async () => (await view(page)).scale / before.scale).toBeCloseTo(2, 1);
  expect((await view(page)).anchor).toBe(false);
  await touch(page, [["pointerdown", 1, spot.x - 30, spot.y], ["pointerdown", 2, spot.x + 30, spot.y],
    ["pointerup", 1, spot.x - 30, spot.y], ["pointerup", 2, spot.x + 30, spot.y]]);
  await expect.poll(async () => (await view(page)).scale / before.scale).toBeCloseTo(1, 1);
});

test("a double tap held and dragged down zooms in, and dragged up zooms out", async ({ page }) => {
  await ready(page);
  const spot = await emptySpot(page);
  for (const [dy, ratio] of [[120, 1.8], [-120, 0.55]]) {
    const before = await view(page);
    await touch(page, [...tapSteps(spot.x, spot.y), ["pointerdown", 1, spot.x, spot.y],
      ["pointermove", 1, spot.x, spot.y + dy / 10], ["pointermove", 1, spot.x, spot.y + dy], ["pointerup", 1, spot.x, spot.y + dy]]);
    const got = (await view(page)).scale / before.scale;
    if (dy > 0) expect(got).toBeGreaterThan(ratio);
    else expect(got).toBeLessThan(ratio);
    await settled(page);
    await page.waitForFunction(() => !state.lastGroundTap || performance.now() - state.lastGroundTap.at > DOUBLE_TAP_MS);
  }
});

test("a double tap drag the browser takes away ends, and the pins come back", async ({ page }) => {
  await ready(page);
  const spot = await emptySpot(page);
  await touch(page, [...tapSteps(spot.x, spot.y), ["pointerdown", 1, spot.x, spot.y],
    ["pointermove", 1, spot.x, spot.y + 12], ["pointermove", 1, spot.x, spot.y + 120]]);
  expect(await page.evaluate(() => markerGroupingPaused()), "paused while the finger drags").toBe(true);
  await touch(page, [["lostpointercapture", 1, spot.x, spot.y + 120]]);
  await expect.poll(() => page.evaluate(() => markerGroupingPaused())).toBe(false);
});

test("two fingers slid up the map do not pan it", async ({ page }) => {
  await ready(page);
  const before = await view(page);
  const steps = [["pointerdown", 1, 120, 250], ["pointerdown", 2, 220, 250]];
  for (let i = 1; i <= 10; i++) steps.push(["pointermove", 1, 120, 250 - i * 12], ["pointermove", 2, 220, 250 - i * 12]);
  steps.push(["pointerup", 1, 120, 130], ["pointerup", 2, 220, 130]);
  await touch(page, steps);
  await waitForFrames(page, 4);
  expect(await view(page)).toEqual(before);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
});

test("the pointer button is always on Nearby: pressed while following, one tap back after a pan", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await expect(pointer(page)).toBeVisible();
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
  await fingers(page, { from: 100, to: 180 });
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "false");
  await pointer(page).click();
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => bearingUp(page)).toBe(90);
  await expect(pointer(page)).toBeVisible();
});

test("tapping the pointer button while following frames the map again", async ({ page }) => {
  await openNearby(page);
  const framed = await camera(page);
  await page.evaluate(() => { state.viewport.scale *= 2; requestDraw(); });
  await pointer(page).click();
  await expect.poll(async () => (await camera(page)).scale / framed.scale).toBeCloseTo(1, 1);
});

test("following a route, the pointer button stays on the map", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await page.locator(".nearest-item").first().click();
  await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
  await settled(page);
  await expect(pointer(page)).toBeVisible();
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
});

// Which corner it takes is worked out from the whole route and the page's layout, too much to do in every frame.
test("while a route is followed, the pointer button's corner is chosen a few times a second and ends clear of the route", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await page.locator(".nearest-item").first().click();
  await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
  await settled(page);
  await expect(pointer(page)).toBeVisible();
  // The button starts in its own corner with the route run under it, so there is a corner to choose.
  const under = await page.evaluate(() => {
    const button = els.recentreMapButton;
    button.classList.remove("is-other-side");
    const box = button.getBoundingClientRect();
    const stage = els.mapStage.getBoundingClientRect();
    const middle = { x: box.left - stage.left + box.width / 2, y: box.top - stage.top + box.height / 2 };
    const way = selectedRoutePoints(selectedCompassTarget()).map(worldToScreen);
    const half = way[Math.floor(way.length / 2)];
    state.viewport.tx += middle.x * pixelRatio() - half.x;
    state.viewport.ty += middle.y * pixelRatio() - half.y;
    return routeDrawnUnder({ left: middle.x - 2, right: middle.x + 2, top: middle.y - 2, bottom: middle.y + 2 });
  });
  expect(under, "the route runs under the button").toBe(true);
  const run = await page.evaluate(async () => {
    const choose = window.chooseLocationButtonSide;
    const under = window.routeDrawnUnder;
    let checks = 0;
    const batches = [];
    window.routeDrawnUnder = (...args) => { checks += 1; return under(...args); };
    window.chooseLocationButtonSide = (...args) => {
      const before = checks;
      const at = performance.now();
      const value = choose(...args);
      batches.push({ at, checks: checks - before });
      return value;
    };
    const startedAt = performance.now();
    for (let frame = 0; frame < 90; frame += 1) {
      state.viewport.tx += frame % 2 ? 1 : -1;
      requestDraw();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const seconds = (performance.now() - startedAt) / 1000;
    window.routeDrawnUnder = under;
    window.chooseLocationButtonSide = choose;
    return { batches, seconds };
  });
  const checked = run.batches.filter((batch) => batch.checks > 0);
  expect(checked.length, "a route-clear arrangement is looked at").toBeGreaterThan(0);
  // One arrangement decision four times a second (plus the boundary choice), with at most
  // seven scored arrangements of five buttons each. Do not confuse per-box checks with decisions.
  expect(run.batches.length).toBeLessThanOrEqual(Math.ceil(run.seconds * 4 + 1));
  expect(Math.max(...run.batches.map((batch) => batch.checks))).toBeLessThanOrEqual(7 * 5);
  await expect.poll(() => page.evaluate(() => {
    const box = els.recentreMapButton.getBoundingClientRect();
    const stage = els.mapStage.getBoundingClientRect();
    return routeDrawnUnder({ left: box.left - stage.left, right: box.right - stage.left, top: box.top - stage.top, bottom: box.bottom - stage.top });
  })).toBe(false);
});

for (const [name, open, pill] of [
  ["a walk", async (page) => {
    await page.locator("#exploreToggle").click();
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  }, "Back to the walk"],
  ["a town", async (page) => {
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
  }, "Back to Loughton"],
]) {
  test(`on ${name}, the pointer button shows your position and the separate way back pill stays clear of it`, async ({ page }) => {
    await openNearby(page);
    await open(page);
    await settled(page);
    const button = page.getByRole("button", { name: "Show my location" });
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await settled(page);
    await expect(page.getByRole("button", { name: pill })).toBeVisible();
    await expect(pointer(page)).toBeVisible();
    const [gps, back] = await Promise.all([pointer(page).boundingBox(), page.getByRole("button", { name: pill }).boundingBox()]);
    expect(gps.x + gps.width <= back.x || back.x + back.width <= gps.x || gps.y + gps.height <= back.y || back.y + back.height <= gps.y).toBe(true);
    const you = await userOnScreen(page);
    const box = await page.evaluate(() => bestVisibleCanvasRect());
    expect(Math.hypot(you.x - (box.x + box.width / 2), you.y - (box.y + box.height / 2))).toBeLessThan(box.width * 0.2);
  });
}

test("snapshot: nearby map following you, the pointer button pressed", { tag: "@desktop" }, async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await openNearby(page);
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "true");
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("nearby-following-pointer.png");
});

// `read` in the page before `act` and on every frame (16ms) of `ms` after it. The page's clock is held and stepped by hand, so a stalled
// runner cannot skip the frames part-way through a move. The test installs the clock before the page loads.
const onSteppedClock = async (page, act, read, ms) => {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  const seen = [await page.evaluate(read)];
  await page.evaluate(act);
  for (let t = 0; t < ms; t += 16) {
    await page.clock.runFor(16);
    seen.push(await page.evaluate(read));
  }
  await page.clock.resume();
  return seen;
};
const bearingFrames = (page, act) => onSteppedClock(page, act, () => Math.round(-navigationMapRotationDegrees() + 360) % 360, 2000);
// One continuous turn from a quarter turn to north: no big step, never back the way it came.
const expectEasedNorth = (turns) => {
  const offNorth = turns.map((t) => Math.min(t, 360 - t));
  expect(offNorth[0]).toBeGreaterThan(60);
  expect(offNorth.at(-1)).toBe(0);
  // Frames part-way round show it turned rather than jumped (a slow frame may skip some of the way).
  expect(offNorth.filter((t) => t > 2 && t < 88).length).toBeGreaterThan(0);
  offNorth.slice(1).forEach((t, i) => expect(t).toBeLessThanOrEqual(offNorth[i]));
};

test.describe("turning back with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("opening another screen from a turned map eases it round to north", async ({ page }) => {
    await page.clock.install();
    await openNearby(page);
    await fingers(page, { turn: -102 });
    await expect.poll(() => bearingUp(page)).toBe(90);
    await settled(page);
    expectEasedNorth(await bearingFrames(page, () => navigateInApp("/settings")));
  });

  test("the way back pill eases a turned map round to north", async ({ page }) => {
    await page.clock.install();
    await openNearby(page);
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
    await settled(page);
    await fingers(page, { turn: -102 });
    await expect.poll(() => bearingUp(page)).toBe(90);
    await settled(page);
    expectEasedNorth(await bearingFrames(page, () => document.getElementById("walkBackButton").click()));
  });
});

test.describe("turned map on a walk with no position shared", () => {
  test.use({ permissions: [] });

  test("opening a stop from a turned walk map shows the stop", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/walks/save-the-forest", { suppressAdventure: true });
    await page.waitForFunction(() => loadedWalks());
    await settled(page);
    for (const stopIndex of [0, 1]) {
      await fingers(page, { turn: -172 });
      await expect.poll(() => bearingUp2(page)).toBeGreaterThan(100);
      await page.evaluate((i) => setWalkView({ stopIndex: i }), stopIndex);
      await settled(page);
      await expect.poll(() => page.evaluate((i) => {
        const stop = loadedWalkById(walkScreen().walkId).stops[i];
        const at = worldToScreen(projectLonLat(stop.lon, stop.lat));
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        return at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height;
      }, stopIndex)).toBe(true);
    }
  });
});
test("stepping from one unreached walk stop to the next on a turned map turns it north and shows the stop", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/save-the-forest", { suppressAdventure: true });
  await page.waitForFunction(() => loadedWalks() && state.userLocation);
  await settled(page);
  await page.evaluate(() => setWalkView({ stopIndex: 0 }));
  await page.waitForFunction(() => walkScreen().navTarget && state.routingGraphReady);
  await settled(page);
  for (const [step, stopIndex] of [[() => page.getByRole("button", { name: "Next stop" }).click(), 1],
    [() => page.locator("[data-walk-segment='2']").click(), 2]]) {
    await fingers(page, { turn: -172 });
    await expect.poll(() => bearingUp2(page)).toBeGreaterThan(100);
    await step();
    await page.waitForFunction((i) => walkScreen().stopIndex === i, stopIndex);
    await settled(page);
    await expect.poll(() => bearingUp2(page)).toBe(0);
    await expect.poll(() => stopOnScreen(page, stopIndex)).toBe(true);
  }
});

const stopOnScreen = (page, stopIndex) => page.evaluate((i) => {
  const stop = loadedWalkById(walkScreen().walkId).stops[i];
  const at = worldToScreen(projectLonLat(stop.lon, stop.lat));
  const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  return at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height;
}, stopIndex);
const bearingUp2 = (page) => page.evaluate(() => Math.round(360 - navigationMapRotationDegrees()) % 360);

test.describe("leaving a long-pressed spot with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  for (const panned of [false, true]) {
    test(`the pointer button brings you back in one smooth move${panned ? " after looking around the spot" : ""}`, async ({ page }) => {
      await page.clock.install();
      await openNearby(page, { headingUp: true });
      await settled(page);
      const spot = await emptySpot(page);
      await touch(page, [["pointerdown", 1, spot.x, spot.y]]);
      await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
      await touch(page, [["pointerup", 1, spot.x, spot.y]]);
      await settled(page);
      if (panned) {
        await touch(page, [["pointerdown", 1, 200, 200], ["pointermove", 1, 160, 170], ["pointermove", 1, 100, 130], ["pointerup", 1, 100, 130]]);
        await settled(page);
      }
      // Where the reader is drawn all through the move back.
      const path = await onSteppedClock(page, () => els.recentreMapButton.click(), () => worldToScreen(state.userLocation.point), 2500);
      const gap = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
      const [from, end] = [path[0], path.at(-1)];
      expect(gap(from, end)).toBeGreaterThan(50);
      // Every frame is on the way from where they were drawn to where they land: no overshoot and no jump aside.
      const strays = path.map((p, i) => [i, Math.round(gap(p, from) + gap(p, end) - gap(from, end))]).filter(([, extra]) => extra > 30);
      expect(strays, "[frame, px off the way]").toEqual([]);
    });
  }
});

test("snapshot: nearby places near a long-pressed spot, the pointer button unpressed", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await ready(page);
  const spot = await emptySpot(page);
  await touch(page, [["pointerdown", 1, spot.x, spot.y]]);
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
  await touch(page, [["pointerup", 1, spot.x, spot.y]]);
  await settled(page);
  await expect(page.getByText("Showing places near your chosen spot").first()).toBeVisible();
  await expect(pointer(page)).toHaveAttribute("aria-pressed", "false");
  await pinsBack(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("nearby-long-pressed-spot.png");
});

// Desktop keeps its one corner beside the side panel, so only a phone moves the button.
test("snapshot: following a route that runs under the pointer button, the button in the other corner", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout only");
  await page.clock.setFixedTime(FIXED_NOW);
  await openNearby(page);
  await page.evaluate(() => navigateInApp("/find/hillside-tandoori/"));
  await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
  await settled(page);
  // Facing 60 degrees left of the place lays the walk up and to the right, under the button's usual corner.
  await page.evaluate(() => {
    const to = selectedCompassTarget().point;
    const from = state.userLocation.point;
    const heading = (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180 / Math.PI - 60 + 720) % 360;
    state.compassHeading = state.compassHeadingTarget = state.renderedNavigationHeading = heading;
    state.compassLastEventAt = performance.now();
    alignHeadingUpNavigationViewport({ force: true, animate: false });
    requestDraw();
  });
  await expect(pointer(page)).toHaveClass(/is-other-side/);
  await settled(page);
  await pinsBack(page);
  await settleMapIconsAndDraw(page);
  await expect(pointer(page)).toHaveClass(/is-other-side/);
  await expect(page).toHaveScreenshot("route-pointer-other-side.png");
});

test("snapshot: a walk rotated by hand, with the way back and north buttons", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await openNearby(page);
  await page.evaluate(() => navigateInApp("/walks/save-the-forest"));
  await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  await settled(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
  await expect(north(page)).toBeVisible();
  await settled(page);
  await pinsBack(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("walk-rotated-by-hand.png");
});

test("snapshot: a town rotated by hand, with the way back and north buttons", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  await openNearby(page);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
  await settled(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeVisible();
  await expect(north(page)).toBeVisible();
  await settled(page);
  await pinsBack(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("town-rotated-by-hand.png");
});
