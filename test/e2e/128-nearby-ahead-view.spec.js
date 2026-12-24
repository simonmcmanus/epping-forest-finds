// @ts-check
// The ahead view: with a live compass in the forest, Nearby closes in on the (at most five) finds in front of where the phone
// points, with the blue dot low on the visible map, and holds still until the reader really turns or walks.
// js/nearby-ahead.js, alignHeadingUpNavigationViewport (js/app.js), buildNearbyIconLookup (js/renderer.js).
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, tapCanvasPoint } = require("./helpers");

// A dense part of the forest: hundreds of finds inside the default five minute walk.
const FOREST = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: FOREST, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

const aim = (page, heading, beta = 0) => page.evaluate(([h, b]) => {
  window.__aim = { heading: h, beta: b };
  if (window.__aimTimer) return;
  window.__aimTimer = setInterval(() => {
    if (!window.__aim) return;
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
      alpha: (360 - window.__aim.heading) % 360, beta: window.__aim.beta, gamma: 0, absolute: true,
    }));
  }, 50);
}, [heading, beta]);

/** The camera and the map's heading have been still for twenty frames, and no pin is mid-fade. */
const settled = (page) => page.waitForFunction(() => {
  const v = state.viewport;
  const key = [v.scale, v.tx, v.ty, state.compassHeading].map((n) => Number(n).toPrecision(9)).join("|");
  const busy = state.viewportAnimationTo != null || state.headingUpEntryAnim != null || markerGroupingPaused()
    || filterPinTransitionActive() || mapPinFadeInProgress();
  window.__still = key === window.__stillKey && !busy ? (window.__still || 0) + 1 : 0;
  window.__stillKey = key;
  return window.__still >= 20;
}, null, { polling: "raf", timeout: 20_000 });

async function open(page) {
  await skipOnboarding(page);
  await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    for (const id of ["adventureBanner", "compassCalibrationBanner", "locationInviteBanner", "consentBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
}

async function openAhead(page, heading = 90, beta = 0) {
  await open(page);
  await aim(page, heading, beta);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
}

/** What the reader sees: pins as painted, the dot, and the part of the map the sheet leaves, in CSS pixels. */
const look = (page) => page.evaluate(() => {
  const dpr = pixelRatio();
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : headingUpActive() ? worldToScreenForOverlay : worldToScreen;
  const css = (p) => ({ x: p.x / dpr, y: p.y / dpr });
  const rect = bestVisibleCanvasRect();
  const markers = mapMarkersToPaint(toScreen, true);
  return {
    map: { left: rect.x / dpr, top: rect.y / dpr, right: (rect.x + rect.width) / dpr, bottom: (rect.y + rect.height) / dpr },
    dot: css(toScreen(state.userLocation.point)),
    pins: markers.flatMap((m) => m.items.map((item) => ({
      name: String(item.recordNumber || item.id || item.serialNo || item.name), ...css(toScreen(item.point)),
      metres: Math.hypot(item.point.x - state.userLocation.point.x, item.point.y - state.userLocation.point.y)
        * metresPerWorldUnit(state.userLocation.latitude),
    }))),
    groups: markers.map((m) => m.items.length),
    names: markers.flatMap((m) => m.items.map((item) => String(item.recordNumber || item.id || item.serialNo || item.name))).sort(),
    ring: walkingRingOpacity() * walkingRingRadiusOpacity() * walkingRingAheadOpacity(),
    scale: state.viewport.scale,
    metresAhead: (rect.height / 2) / state.viewport.scale * metresPerWorldUnit(state.userLocation.latitude),
  };
});

function expectAheadView(view) {
  expect(view.pins.length, "at least one find is shown").toBeGreaterThan(0);
  expect(view.pins.length, "never more than five finds").toBeLessThanOrEqual(5);
  const height = view.map.bottom - view.map.top;
  expect(view.dot.y, "the dot is in the bottom quarter of the visible map").toBeGreaterThan(view.map.top + height * 0.75);
  // The halo reaches 21px from the dot at this zoom, and stays 12px clear of the sheet.
  expect(view.map.bottom - view.dot.y, "the dot's halo is clear of the sheet").toBeGreaterThanOrEqual(33 - 0.5);
  for (const pin of view.pins) {
    expect(pin.x, `${pin.name} is inside the map`).toBeGreaterThan(view.map.left);
    expect(pin.x, `${pin.name} is inside the map`).toBeLessThan(view.map.right);
    expect(pin.y, `${pin.name} is inside the map`).toBeGreaterThan(view.map.top + 44);
    expect(pin.y, `${pin.name} is inside the map`).toBeLessThan(view.map.bottom);
  }
}

/** Records the camera each frame until stopped. */
const record = (page) => page.evaluate(() => {
  window.__frames = [];
  const tick = () => {
    const at = rawWorldToScreen(state.userLocation.point);
    window.__frames.push({ t: performance.now(), scale: state.viewport.scale, x: at.x / pixelRatio(), y: at.y / pixelRatio() });
    window.__recorder = requestAnimationFrame(tick);
  };
  tick();
});
const recorded = (page) => page.evaluate(() => { cancelAnimationFrame(window.__recorder); return window.__frames; });

/** A cut puts the whole zoom change in one frame. An eased one spreads it: no frame takes more than its time allows. */
function expectEased(frames, label) {
  const logs = frames.map((frame) => Math.log(frame.scale));
  const total = Math.max(...logs) - Math.min(...logs);
  if (total < 0.05) return;
  for (let i = 1; i < frames.length; i += 1) {
    const dt = frames[i].t - frames[i - 1].t;
    // The quickest move in the app (a browse slide) covers at most a hundredth of its way in a millisecond.
    expect(Math.abs(logs[i] - logs[i - 1]) / total, `${label}: share of the zoom in one ${dt.toFixed(0)}ms frame`).toBeLessThan(0.25 + dt / 100);
  }
}

for (const beta of [0, 30, 60]) {
  test(`phone pitched at ${beta} degrees: up to five finds ahead, no big clusters, the dot low, no ring`, async ({ page }) => {
    await open(page);
    const ring = await look(page);
    expect(ring.pins.length, "the spot is dense: the ring holds far more than five finds").toBeGreaterThan(100);
    await record(page);
    await aim(page, 90, beta);
    await page.waitForFunction(() => Number.isFinite(state.compassHeading));
    await settled(page);
    expectEased(await recorded(page), "the compass arriving");
    const view = await look(page);
    expectAheadView(view);
    expect(view.pins.length).toBe(5);
    expect(view.scale / ring.scale, "the map has closed in").toBeGreaterThan(2);
    expect(view.ring, "the walking ring is not drawn").toBe(0);
  });
}

test("on a short map the dot's halo still clears the sheet and every find fits", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await openAhead(page, 180, 40);
  expectAheadView(await look(page));
});

test("a jittering compass moves neither the zoom nor the finds", async ({ page }) => {
  await openAhead(page, 90, 30);
  const before = await look(page);
  await page.evaluate(() => {
    let i = 0;
    window.__jitter = setInterval(() => { window.__aim.heading = 90 + [3, -3, 2, -2, 0, 3, -1][i % 7]; i += 1; }, 60);
  });
  await record(page);
  await waitForFrames(page, 120);
  const frames = await recorded(page);
  await page.evaluate(() => clearInterval(window.__jitter));
  expect(new Set(frames.map((f) => f.scale)).size, "the zoom never changed").toBe(1);
  expect((await look(page)).names).toEqual(before.names);
});

test("turning right round swaps the finds for the ones now ahead, with one eased move", async ({ page }) => {
  await openAhead(page, 90, 30);
  const before = await look(page);
  await record(page);
  await aim(page, 270, 30);
  await page.waitForFunction(() => Math.abs(shortestCompassDelta(state.compassHeading, 270)) < 1);
  await settled(page);
  const frames = await recorded(page);
  expectEased(frames, "turning round");
  const deltas = frames.slice(1).map((f, i) => f.scale - frames[i].scale).filter((d) => Math.abs(d) > 1e-6);
  expect(deltas.every((d) => d > 0) || deltas.every((d) => d < 0), "the zoom goes one way only").toBe(true);
  const after = await look(page);
  expectAheadView(after);
  // A find a few steps away is in front of the reader whichever way they face; every other find is a new one.
  const beyondReach = (view) => view.pins.filter((pin) => pin.metres > 16).map((pin) => pin.name);
  expect(beyondReach(before).length).toBeGreaterThan(0);
  expect(beyondReach(after).length).toBeGreaterThan(0);
  expect(beyondReach(after).filter((name) => before.names.includes(name))).toEqual([]);
});

test("walking on: the finds follow and the zoom stays eased", async ({ page, context }) => {
  await openAhead(page, 0, 30);
  await record(page);
  for (let i = 1; i <= 4; i += 1) {
    await context.setGeolocation({ ...FOREST, latitude: FOREST.latitude + i * 0.00015 });
    await page.waitForFunction((lat) => Math.abs(state.userLocation.latitude - lat) < 0.00006, FOREST.latitude + i * 0.00015);
  }
  await settled(page);
  expectEased(await recorded(page), "walking");
  expectAheadView(await look(page));
});

test("tapping a find opens it, and coming back returns to the finds ahead", async ({ page }) => {
  await openAhead(page, 90, 0);
  const lone = await page.evaluate(() => {
    const marker = mapMarkersToPaint(worldToScreenForOverlay, true).find((m) => m.items.length === 1);
    const p = worldToScreenForOverlay(marker.items[0].point);
    return { x: p.x, y: p.y - 20 * pixelRatio(), type: marker.itemType };
  });
  await tapCanvasPoint(page, { x: lone.x, y: lone.y });
  await expect.poll(() => page.evaluate(() => state.selected && state.selected.type)).toBe(lone.type);
  await page.click("#nearbyToggle");
  await settled(page);
  expectAheadView(await look(page));
});

test.describe("where the finds ahead stand a few metres apart", () => {
  test.use({ geolocation: { latitude: 51.63, longitude: 0.02, accuracy: 10 } });

  test("each find is a pin of its own, and a tap on any part of one that shows opens that find", async ({ page }) => {
    test.setTimeout(120_000);
    await openAhead(page, 0, 0);
    const view = await look(page);
    expectAheadView(view);
    expect(view.groups, "five pins, no badge").toEqual([1, 1, 1, 1, 1]);
    // Faces do cover each other here: the pins are the size the reader sees, 36px wide and 30px tall above their pointers.
    const covered = view.pins.filter((a) => view.pins.some((b) => b.y > a.y && b.y - a.y < 30 && Math.abs(b.x - a.x) < 36));
    expect(covered.length, "some pins are partly behind another").toBeGreaterThan(0);
    const seen = [];
    for (const pin of view.pins) {
      // A point on the pin's face that no pin in front of it covers.
      const face = (p) => ({ left: p.x - 17, right: p.x + 17, top: p.y - 34, bottom: p.y - 6 });
      const front = view.pins.filter((other) => other !== pin && other.y > pin.y).map(face);
      const mine = face(pin);
      let at = null;
      for (let y = mine.top; y <= mine.bottom && !at; y += 2) for (let x = mine.left; x <= mine.right && !at; x += 2) {
        if (!front.some((f) => x >= f.left - 2 && x <= f.right + 2 && y >= f.top - 2 && y <= f.bottom + 2)) at = { x, y };
      }
      expect(at, `${pin.name} shows somewhere`).not.toBeNull();
      const dpr = await page.evaluate(() => pixelRatio());
      await tapCanvasPoint(page, { x: at.x * dpr, y: at.y * dpr });
      await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
      seen.push(await page.evaluate(() => { const i = state.selected.item; return String(i.recordNumber || i.id || i.serialNo || i.name); }));
      await page.click("#nearbyToggle");
      await settled(page);
      expect((await look(page)).names, "the same finds are ahead again").toEqual(view.names);
    }
    expect(seen).toEqual(view.pins.map((pin) => pin.name));
  });

  test("the pins ease to their smaller size as the view opens, leave a selection at it, and ease back with the ring", async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      window.__sizes = [];
      const tick = () => {
        window.__badges = (window.__badges || 0) + _drawnMarkerSpecs.filter((spec) => spec.count > 1).length;
        const drawn = _drawnMarkerSpecs.filter((spec) => spec.count === 1).map((spec) => spec.scale / mapEmojiScale());
        if (drawn.length) window.__sizes.push({ t: performance.now(), size: Math.max(...drawn) });
        requestAnimationFrame(tick);
      };
      tick();
    });
    const sizes = () => page.evaluate(() => window.__sizes.splice(0));
    const expectNoJump = (list, label) => {
      for (let i = 1; i < list.length; i += 1) {
        const dt = list[i].t - list[i - 1].t;
        // Arriving pins have a small pop of their own (5%), so a step has to be more than that and than a frame allows.
        expect(Math.abs(list[i].size - list[i - 1].size), `${label}: size change in one ${dt.toFixed(0)}ms frame`).toBeLessThan(0.08 + dt * 0.003);
      }
    };
    await aim(page, 0, 0);
    await page.waitForFunction(() => Number.isFinite(state.compassHeading));
    await settled(page);
    const opening = await sizes();
    expectNoJump(opening, "opening");
    expect(opening[0].size).toBeCloseTo(1, 1);
    expect(opening.at(-1).size, "smaller, and still readable").toBeCloseTo(0.72, 2);
    // The pins left behind by a tap go as they were: the same size, and not gathered into a badge on their way out.
    await page.evaluate(() => { window.__badges = 0; });
    const pin = (await look(page)).pins.sort((a, b) => b.y - a.y)[0];
    const dpr = await page.evaluate(() => pixelRatio());
    await tapCanvasPoint(page, { x: pin.x * dpr, y: (pin.y - 18) * dpr });
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await page.click("#nearbyToggle");
    await settled(page);
    for (const { size } of await sizes()) expect(size).toBeLessThan(0.72 * 1.06);
    expect(await page.evaluate(() => window.__badges)).toBe(0);
    // Settings shows the ring, whose pins are the usual size.
    await page.click("#settingsToggle");
    await settled(page);
    const leaving = await sizes();
    expectNoJump(leaving, "leaving");
    expect(leaving.at(-1).size).toBeCloseTo(1, 1);
  });
});

test("a wheel or drag looks around freely, leaves the walking radius alone, and Recentre comes back", async ({ page }) => {
  await openAhead(page, 90, 0);
  const home = await look(page);
  const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
  const box = await page.locator("#mapCanvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 120);
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 300);
  const recentre = page.getByRole("button", { name: "Recentre map" });
  await expect(recentre).toBeVisible();
  await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeLessThan(home.scale * 0.5);
  await expect.poll(async () => (await look(page)).pins.length, { message: "zoomed out, the map shows everything around" }).toBeGreaterThan(5);
  expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(minutes);
  await recentre.click();
  await settled(page);
  await expect(recentre).toBeHidden();
  const back = await look(page);
  expectAheadView(back);
  expect(back.names).toEqual(home.names);
  expect(Math.abs(back.scale / home.scale - 1)).toBeLessThan(0.02);
});

test("taking hold of the map while it is still closing in keeps the 3D horizon still under the finger", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { state.map3dEnabled = true; });
  // The phone is already held up, its pitch at rest, when the compass reports.
  await page.evaluate(() => { state.tiltBetaTarget = state.tiltBetaSmoothed = 65; });
  await aim(page, 90, 65);
  await page.waitForFunction(() => state.aheadTransition && aheadTransitionProgress() > 0.05);
  const box = await page.locator("#mapCanvas").boundingBox();
  await page.mouse.move(box.x + 200, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 180, { steps: 3 });
  const horizon = () => page.evaluate(() => ({ y: tiltHorizonCanvasY(), pitch: tiltRotateXDeg(), panned: state.freePan }));
  const held = await horizon();
  expect(held.panned).toBe(true);
  await waitForFrames(page, 40);
  const later = await horizon();
  expect(Math.abs(later.pitch - held.pitch), "sanity: the phone is held still").toBeLessThan(0.5);
  expect(Math.abs(later.y - held.y)).toBeLessThan(1);
  await page.mouse.up();
  await page.getByRole("button", { name: "Recentre map" }).click();
  await settled(page);
  expectAheadView(await look(page));
});

test("a two-finger pinch zooms the map, not the walking radius", async ({ page }) => {
  await openAhead(page, 90, 0);
  const home = await look(page);
  const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
  await page.evaluate(() => {
    const canvas = document.getElementById("mapCanvas");
    const box = canvas.getBoundingClientRect();
    const send = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: "touch", isPrimary: id === 31, bubbles: true, cancelable: true, clientX: box.left + x, clientY: box.top + 120,
    }));
    send("pointerdown", 31, 60);
    send("pointerdown", 32, 260);
    for (let i = 1; i <= 8; i += 1) { send("pointermove", 31, 60 + i * 9); send("pointermove", 32, 260 - i * 9); }
    send("pointerup", 31, 132);
    send("pointerup", 32, 188);
  });
  expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(minutes);
  expect(await page.evaluate(() => state.viewport.scale)).toBeLessThan(home.scale * 0.5);
  await page.getByRole("button", { name: "Recentre map" }).click();
  await settled(page);
  expect((await look(page)).names).toEqual(home.names);
});

test("tapping open ground browses that spot with its ring, and Use my location returns to the finds ahead", async ({ page }) => {
  await openAhead(page, 90, 0);
  const ground = await page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    for (let y = 0.15; y < 0.8; y += 0.05) for (let x = 0.1; x < 0.95; x += 0.05) {
      const p = { x: rect.x + rect.width * x, y: rect.y + rect.height * y };
      if (!findClusterHit(p) && findHit(p, screenToWorld(p.x, p.y)).type === "none") return p;
    }
    return null;
  });
  expect(ground, "there is open ground between the pins").not.toBeNull();
  await record(page);
  await tapCanvasPoint(page, ground);
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
  await settled(page);
  expectEased(await recorded(page), "browsing away");
  expect((await look(page)).ring, "the ring is drawn around the browsed spot").toBe(1);
  await page.getByRole("button", { name: "Use my location" }).click();
  await settled(page);
  expectAheadView(await look(page));
});

/** The sensor went stale while the reader moved on: the app drops the heading (recoverStalledCompass). */
const loseHeading = (page) => page.evaluate(() => {
  window.__aim = null;
  state.compassLastEventAt = performance.now() - COMPASS_STALE_MS - 1000;
  state.orientationLastEventAt = state.compassLastEventAt;
  state.backgroundedUserLocation = { ...state.userLocation, latitude: state.userLocation.latitude + 0.003 };
  recoverStalledCompass();
});

for (const beta of [0, 60]) {
  test(`losing the compass for a moment turns the map to north but keeps its zoom and the dot low, phone pitched at ${beta}`, async ({ page }) => {
    await openAhead(page, 90, beta);
    const home = await look(page);
    await record(page);
    await loseHeading(page);
    await page.waitForFunction(() => state.renderedNavigationHeading == null && !Number.isFinite(state.compassHeading), null, { timeout: 5000 });
    await expect(page.locator("#aheadHint"), "nothing says left or right without a heading").toBeHidden();
    await aim(page, 200, beta);
    await page.waitForFunction(() => Number.isFinite(state.compassHeading));
    const frames = await recorded(page);
    expect(Math.max(...frames.map((f) => Math.abs(f.scale / home.scale - 1))), "the zoom holds").toBeLessThan(1e-6);
    expect(Math.max(...frames.map((f) => Math.hypot(f.x - frames[0].x, f.y - frames[0].y))), "the dot holds").toBeLessThan(1);
    await settled(page);
    expectAheadView(await look(page));
  });
}

test("losing the compass for good eases the map out to the ring", async ({ page }) => {
  await open(page);
  const ring = await look(page);
  await aim(page, 90, 0);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  await record(page);
  await loseHeading(page);
  await page.waitForFunction(() => !state.aheadView, null, { timeout: 15000 });
  await waitForUiToSettle(page);
  await settled(page);
  expectEased(await recorded(page), "easing out to the ring");
  const view = await look(page);
  expect(view.ring, "the walking ring is drawn again").toBe(1);
  expect(Math.abs(view.scale / ring.scale - 1), "the framing Nearby has without a compass").toBeLessThan(0.03);
  expect(view.pins.length).toBeGreaterThan(5);
  expect(await page.evaluate(() => state.aheadTransition), "no change of view is left running").toBeNull();
});

test("opening a panel while the map is closing in leaves nothing running behind it, and Nearby comes back to the finds ahead", async ({ page }) => {
  await open(page);
  await aim(page, 90, 0);
  await page.waitForFunction(() => state.aheadTransition != null && aheadTransitionProgress() > 0.1);
  await page.evaluate(() => navigateInApp("/settings"));
  await page.waitForFunction(() => secondaryScreenActive() && !state.aheadView && !state.aheadTransition && !state.headingUpScaleEasing, null, { timeout: 5000 });
  await page.evaluate(() => navigateInApp("/nearby"));
  await page.waitForFunction(() => state.aheadView && !secondaryScreenActive());
  await settled(page);
  expectAheadView(await look(page));
});

test("with nothing ahead inside the walk, the map zooms out to the nearest find beyond it", async ({ page }) => {
  await open(page);
  // Pubs only, facing the way whose nearest pub is outside the five minute ring but still on the map.
  const bearing = await page.evaluate(() => {
    setOverviewFilters(["pubs"], { persist: false });
    const { latitude, longitude } = state.userLocation;
    const pubs = nearestOverviewEntriesForFilter("pubs", latitude, longitude, Infinity)
      .map((e) => ({ metres: e.metres, bearing: bearingDegrees(latitude, longitude, e.item.latitude, e.item.longitude) }));
    for (let h = 0; h < 360; h += 15) {
      const ahead = pubs.filter((p) => Math.abs(shortestCompassDelta(h, p.bearing)) < 70);
      if (ahead.length && ahead[0].metres > 700 && ahead[0].metres < 4000) return h;
    }
    return null;
  });
  expect(bearing).not.toBeNull();
  await aim(page, bearing, 0);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  expectAheadView(await look(page));
});

test("without a compass Nearby keeps its ring view", async ({ page }) => {
  await open(page);
  const view = await look(page);
  expect(view.ring).toBe(1);
  expect(view.pins.length).toBeGreaterThan(5);
  const box = await page.locator("#mapCanvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 120);
  const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes)).toBeGreaterThan(minutes);
});
