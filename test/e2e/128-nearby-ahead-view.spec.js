// @ts-check
// The ahead view: with a live compass in the forest, Nearby closes in on the (at most five) finds in front of where the phone
// points, with the blue dot low on the visible map, and holds still until the reader really turns or walks.
// js/nearby-ahead.js, alignHeadingUpNavigationViewport (js/app.js), buildNearbyIconLookup (js/renderer.js).
const { test, expect } = require("@playwright/test");
const { goNearbyOpen, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, tapCanvasPoint, longPressCanvasPoint } = require("./helpers");

// A dense part of the forest: hundreds of finds inside the default five minute walk.
const FOREST = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: FOREST, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

const aim = (page, heading, beta = 40) => page.evaluate(([h, b]) => {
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
  // The heading is compared to a millionth of a degree: turning to north it closes on 0, where nine significant figures
  // go on changing long after anything on screen has stopped.
  const key = [v.scale, v.tx, v.ty].map((n) => Number(n).toPrecision(9)).concat(Number(state.compassHeading).toFixed(6)).join("|");
  const busy = state.viewportAnimationTo != null || state.headingUpEntryAnim != null || markerGroupingPaused()
    || filterPinTransitionActive() || mapPinFadeInProgress();
  window.__still = key === window.__stillKey && !busy ? (window.__still || 0) + 1 : 0;
  window.__stillKey = key;
  return window.__still >= 20;
}, null, { polling: "raf", timeout: 20_000 });

async function open(page) {
  await skipOnboarding(page);
  await page.addInitScript(() => {
    localStorage.setItem("ff-motion-v1", "declined");
    // This suite measures the tilted geometry as well as the flat ahead view.
    if (localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0");
  });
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

async function openAhead(page, heading = 90, beta = 40) {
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

/** Every frame from now on is 32 ms after the last, whatever the machine is doing: a move is judged by its steps, not by how
 * long a loaded machine took over them. Animation frames are told the same time as performance.now(). */
const useFrameClock = (page) => page.evaluate(() => {
  if (window.__frameClock) return;
  window.__frameClock = true;
  let now = performance.now();
  const nextFrame = window.requestAnimationFrame.bind(window);
  performance.now = () => now;
  const tick = () => { now += 32; nextFrame(tick); };
  nextFrame(tick);
  window.requestAnimationFrame = (callback) => nextFrame(() => callback(now));
});

/** Records the camera each frame, on the frame clock, until stopped. */
const record = async (page) => {
  await useFrameClock(page);
  await page.evaluate(() => {
    window.__frames = [];
    const tick = () => {
      const at = rawWorldToScreen(state.userLocation.point);
      window.__frames.push({ scale: state.viewport.scale, x: at.x / pixelRatio(), y: at.y / pixelRatio(), moving: state.viewportAnimationTo != null });
      window.__recorder = requestAnimationFrame(tick);
    };
    tick();
  });
};
const recorded = (page) => page.evaluate(() => { cancelAnimationFrame(window.__recorder); return window.__frames; });

/** A cut, or an ease that starts from the wrong place, is one step far bigger than the steps on both sides of it. In an ease no
 * step is, wherever in it a frame falls. Judged on the frame clock, for the zoom and for the dot's place on the map. */
function expectEased(frames, label) {
  expect(frames.length, `${label}: frames were recorded`).toBeGreaterThan(10);
  const steps = frames.slice(1).map((frame, i) => ({
    zoom: Math.abs(Math.log(frame.scale / frames[i].scale)), px: Math.hypot(frame.x - frames[i].x, frame.y - frames[i].y),
  }));
  const beside = (i, key) => Math.max(i > 0 ? steps[i - 1][key] : 0, i + 1 < steps.length ? steps[i + 1][key] : 0);
  steps.forEach((step, i) => {
    expect(step.zoom, `${label}: zoom step at frame ${i + 1}`).toBeLessThan(0.05 + beside(i, "zoom") * 1.6);
    expect(step.px, `${label}: step of the dot, in px, at frame ${i + 1}`).toBeLessThan(12 + beside(i, "px") * 1.6);
  });
}

/** Does `then` ("back" to Nearby, or "aim": the compass starts to report) in the page, on the frame the next camera move is
 * `share` of the way there: a round trip to the test would miss it. Call before starting that move, and await after. */
const midMove = (page, share, then) => page.evaluate(([part, what]) => {
  window.__mid = new Promise((done) => {
    const wait = () => {
      const start = state.viewportAnimationTo != null ? state.viewportAnimationStartTime : null;
      if (start == null || performance.now() - start < state.viewportAnimationDuration * part) { requestAnimationFrame(wait); return; }
      window.__midFrame = window.__frames.length;
      if (what === "back") goToNearby();
      else window.__aim = { heading: 90, beta: 40 };
      done();
    };
    requestAnimationFrame(wait);
  });
}, [share, then]);
const midMoveReached = (page) => page.evaluate(() => window.__mid);

for (const beta of [30, 40, 60]) {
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
  });
}

// At home the pointer button stays on the map, pressed while the map follows the reader.
async function expectFollowing(page) {
  const button = page.locator("#recentreMapButton");
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-pressed", "true");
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

test.describe("where the finds one way are much farther off than the other", () => {
  test.use({ geolocation: { latitude: 51.68, longitude: 0.06, accuracy: 10 } });

  test("turning to the far ones zooms the map out, and back again in, each in one eased move", async ({ page }) => {
    await openAhead(page, 120, 30);
    for (const [heading, way] of [[270, -1], [120, 1]]) {
      await record(page);
      await aim(page, heading, 30);
      await page.waitForFunction((h) => Math.abs(shortestCompassDelta(state.compassHeading, h)) < 1, heading);
      await settled(page);
      const frames = await recorded(page);
      expect(way * Math.log(frames.at(-1).scale / frames[0].scale), "sanity: the zoom changes a lot").toBeGreaterThan(1);
      expectEased(frames, `turning to ${heading}`);
      const steps = frames.slice(1).map((f, i) => f.scale - frames[i].scale).filter((d) => Math.abs(d) > 1e-6);
      expect(steps.every((d) => d * way > 0), "the zoom goes one way only").toBe(true);
      expectAheadView(await look(page));
    }
  });
});

/** Turns the aimed phone steadily, 3 degrees every 50 ms (60 degrees a second). */
const keepTurning = (page) => page.evaluate(() => {
  window.__turnTimer = setInterval(() => { window.__aim.heading = (window.__aim.heading + 3) % 360; }, 50);
});

test("while the phone turns in 3D the pins are painted once a frame, not twice", async ({ page }) => {
  await openAhead(page);
  await keepTurning(page);
  const paints = await page.evaluate(() => new Promise((done) => {
    const byFrame = new Map();
    const paint = window.paintOverlay;
    // One timeline reading per rendered frame, whichever animation callback paints.
    window.paintOverlay = () => {
      const frame = document.timeline.currentTime;
      byFrame.set(frame, (byFrame.get(frame) || 0) + 1);
      paint();
    };
    let frames = 0;
    const count = () => {
      if (++frames < 60) return requestAnimationFrame(count);
      window.paintOverlay = paint;
      done({ painted: byFrame.size, twice: [...byFrame.values()].filter((count) => count > 1).length, tilted: tiltActive() });
    };
    requestAnimationFrame(count);
  }));
  expect(paints.tilted, "the map is in 3D").toBe(true);
  expect(paints.painted, "the pins still follow the turn").toBeGreaterThan(30);
  // A location fix or a turn that has nearly eased out may add a paint to an odd frame.
  expect(paints.twice, "frames that painted the pins twice").toBeLessThanOrEqual(paints.painted / 10);
});

test("a find that comes onto the map as the phone turns is fully there within a fifth of a second", async ({ page }) => {
  await openAhead(page);
  await useFrameClock(page);
  await page.evaluate(() => {
    const paint = window.drawItemPin;
    const swap = window.beginAheadPinTransition;
    window.__entered = new Map(); // item -> when the view chose it, and every paint of it since
    window.beginAheadPinTransition = (previous, next) => {
      for (const type of MARKER_TYPES) {
        for (const item of next[type] || []) {
          if (!(previous[type] || new Set()).has(item)) window.__entered.set(item, { at: performance.now(), seen: [] });
        }
      }
      swap(previous, next);
    };
    window.drawItemPin = (ctx, type, item, ...rest) => {
      window.__entered.get(item)?.seen.push({ at: performance.now(), alpha: ctx.globalAlpha });
      return paint(ctx, type, item, ...rest);
    };
  });
  await aim(page, 180);
  await page.waitForFunction(() => Math.abs(shortestCompassDelta(state.compassHeading, 180)) < 0.5);
  await page.evaluate(() => { window.__still = 0; });
  await settled(page);
  const fades = await page.evaluate(() => [...window.__entered.values()]
    // Those on the canvas as they are chosen: one still off it has faded in unseen.
    .filter(({ at, seen }) => seen.length && seen[0].at - at <= 64)
    .map(({ at, seen }) => seen.find((paint) => paint.alpha >= seen[seen.length - 1].alpha - 0.01).at - at));
  expect(fades.length, "turning brings new finds onto the map").toBeGreaterThan(0);
  expect(Math.max(...fades), "milliseconds from being chosen to full strength").toBeLessThanOrEqual(200);
});

test("the heading cone stays within half the map's width in the ahead view, and is its usual size held flat", async ({ page }) => {
  await openAhead(page);
  // The cone is the overlay's gradient that starts a twentieth of the way out.
  const cone = () => page.evaluate(() => {
    const make = CanvasRenderingContext2D.prototype.createRadialGradient;
    let radius = null;
    CanvasRenderingContext2D.prototype.createRadialGradient = function (...args) {
      if (this.canvas === els.overlayCanvas && Math.abs(args[2] - args[5] * 0.05) < 1e-6) radius = args[5];
      return make.apply(this, args);
    };
    drawOverlay();
    CanvasRenderingContext2D.prototype.createRadialGradient = make;
    const at = worldToScreenForOverlay(state.userLocation.point);
    return { radius, half: bestVisibleCanvasRect().width / 2, metres80: radarRadiusForMetres(at, 80, worldToScreenForOverlay) };
  });
  const ahead = await cone();
  expect(ahead.metres80, "80 m is wider than half the map at this zoom").toBeGreaterThan(ahead.half * 1.2);
  expect(ahead.radius).toBeLessThanOrEqual(ahead.half * 1.02);
  expect(ahead.radius).toBeGreaterThan(ahead.half * 0.9);
  await aim(page, 90, 0);
  await page.waitForFunction(() => !state.aheadView && !state.aheadTransition && !aheadConeEasing());
  await settled(page);
  const flat = await cone();
  expect(flat.radius).toBeCloseTo(flat.metres80, 3);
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
  await openAhead(page, 90, 40);
  const lone = await page.evaluate(() => {
    const marker = mapMarkersToPaint(worldToScreenForOverlay, true).find((m) => m.items.length === 1);
    const p = worldToScreenForOverlay(marker.items[0].point);
    return { x: p.x, y: p.y - 20 * pixelRatio(), type: marker.itemType };
  });
  await tapCanvasPoint(page, { x: lone.x, y: lone.y });
  await expect.poll(() => page.evaluate(() => state.selected && state.selected.type)).toBe(lone.type);
  await goNearbyOpen(page);
  await settled(page);
  expectAheadView(await look(page));
});

test.describe("where the finds ahead stand a few metres apart", () => {
  test.use({ geolocation: { latitude: 51.63, longitude: 0.02, accuracy: 10 } });

  test("each find is a pin of its own, and a tap on any part of one that shows opens that find", async ({ page }) => {
    test.setTimeout(120_000);
    await openAhead(page, 0, 40);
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
      await goNearbyOpen(page);
      await settled(page);
      expect((await look(page)).names, "the same finds are ahead again").toEqual(view.names);
    }
    expect(seen).toEqual(view.pins.map((pin) => pin.name));
  });

  test("the pins take their smaller size as the view opens, leave a selection at it, and ease back with the ring", async ({ page }) => {
    await open(page);
    await useFrameClock(page);
    await page.evaluate(() => {
      window.__sizes = [];
      const tick = () => {
        window.__badges = (window.__badges || 0) + _drawnMarkerSpecs.filter((spec) => spec.count > 1).length;
        const drawn = _drawnMarkerSpecs.filter((spec) => spec.count === 1).map((spec) => spec.scale / mapEmojiScale());
        if (drawn.length) window.__sizes.push({ size: Math.max(...drawn) });
        requestAnimationFrame(tick);
      };
      tick();
    });
    const sizes = () => page.evaluate(() => window.__sizes.splice(0));
    const expectNoJump = (list, label) => {
      for (let i = 1; i < list.length; i += 1) {
        // Arriving pins have a small pop of their own (5%), so a step has to be more than that and the ease's own.
        expect(Math.abs(list[i].size - list[i - 1].size), `${label}: size change at frame ${i}`).toBeLessThan(0.12);
      }
    };
    await aim(page, 0, 40);
    await page.waitForFunction(() => Number.isFinite(state.compassHeading));
    await settled(page);
    const opening = await sizes();
    expectNoJump(opening, "opening");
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
  await openAhead(page, 90, 40);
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
  await expectFollowing(page);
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
  // Taken hold of in the page, on a frame part-way through the ease: a round trip to the test could miss it.
  await page.waitForFunction(() => {
    if (!state.aheadTransition || state.aheadTransition.anchorOnly || aheadTransitionProgress() <= 0.05) return false;
    window.__caughtAt = aheadTransitionProgress();
    const canvas = document.getElementById("mapCanvas");
    const box = canvas.getBoundingClientRect();
    const send = (type, y) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 41, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true, clientX: box.left + 200, clientY: box.top + y,
    }));
    send("pointerdown", 150);
    for (const y of [160, 170, 180]) send("pointermove", y);
    window.__letGo = () => send("pointerup", 180);
    return true;
  }, null, { polling: "raf" });
  expect(await page.evaluate(() => window.__caughtAt), "sanity: the map was still closing in").toBeLessThan(1);
  const horizon = () => page.evaluate(() => ({ y: tiltHorizonCanvasY(), pitch: tiltRotateXDeg(), panned: state.freePan }));
  const held = await horizon();
  expect(held.panned).toBe(true);
  await waitForFrames(page, 40);
  const later = await horizon();
  expect(Math.abs(later.pitch - held.pitch), "sanity: the phone is held still").toBeLessThan(0.5);
  expect(Math.abs(later.y - held.y)).toBeLessThan(1);
  await page.evaluate(() => window.__letGo());
  await page.getByRole("button", { name: "Recentre map" }).click();
  await settled(page);
  expectAheadView(await look(page));
});

test("a two-finger pinch zooms the map, not the walking radius", async ({ page }) => {
  await openAhead(page, 90, 40);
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

/** Turns the phone to `heading` and waits for the map on screen to have turned with it. */
async function expectMapTurnsTo(page, heading) {
  await aim(page, heading, 40);
  await expect.poll(() => page.evaluate((to) => Math.round(Math.abs(shortestCompassDelta(-navigationMapRotationDegrees(), to))), heading),
    { message: `the map turns to ${heading} degrees`, timeout: 10_000 }).toBeLessThanOrEqual(2);
}

for (const safari of [false, true]) {
  test(`two fingers resting on the map${safari ? ", with Safari's gesture events," : ""} do not stop it turning with the phone`, async ({ page }) => {
    await openAhead(page, 90, 40);
    await page.evaluate(async (gestures) => {
      const canvas = document.getElementById("mapCanvas");
      const box = canvas.getBoundingClientRect();
      const send = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: "touch", isPrimary: id === 41, bubbles: true, cancelable: true, clientX: box.left + x, clientY: box.top + 120,
      }));
      const gesture = (type, scale) => gestures && canvas.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        scale, clientX: box.left + 160, clientY: box.top + 120,
      }));
      send("pointerdown", 41, 60);
      send("pointerdown", 42, 260);
      gesture("gesturestart", 1);
      // A hand holding a phone is never quite still, and one finger leaves before the other.
      send("pointermove", 41, 62);
      send("pointermove", 42, 257);
      gesture("gesturechange", 0.975);
      gesture("gestureend", 0.975);
      // Resting, not a two-finger tap: the hand stays on the glass a while.
      await new Promise((resolve) => setTimeout(resolve, 600));
      send("pointerup", 41, 62);
      send("pointermove", 42, 254);
      send("pointerup", 42, 254);
    }, safari);
    await expectMapTurnsTo(page, 220);
    await expectFollowing(page);
    await expectMapTurnsTo(page, 330);
  });
}

test("the map still turns with the phone while the sheet is pulled right up over it, and once it is down again", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 393, height: 780 });
  await openAhead(page, 90, 40);
  const box = await page.locator("#inspectorDragHandle").boundingBox();
  const x = box.x + box.width / 2;
  const home = box.y + box.height / 2;
  const drag = async (from, to) => {
    await page.mouse.move(x, from);
    await page.mouse.down();
    await page.mouse.move(x, to, { steps: 8 });
    await page.mouse.up();
  };
  await drag(home, 20);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => bestVisibleCanvasRect().height / pixelRatio()), "sanity: only a strip of map is left").toBeLessThan(40);
  await expectMapTurnsTo(page, 200);
  await expectMapTurnsTo(page, 300);
  const raised = await page.locator("#inspectorDragHandle").boundingBox();
  await drag(raised.y + raised.height / 2, home);
  await expectMapTurnsTo(page, 90);
  await settled(page);
  expectAheadView(await look(page));
  expect(errors, "every frame was drawn").toEqual([]);
});

test("a long press on open ground browses that spot, and Use my location returns to the finds ahead", async ({ page }) => {
  await openAhead(page, 90, 40);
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
  await longPressCanvasPoint(page, ground);
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
  await settled(page);
  expectEased(await recorded(page), "browsing away");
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
  // The frame the map gets to north on, noted here: recording goes on during a round trip to the test.
  window.__northFrame = null;
  const north = () => {
    if (state.renderedNavigationHeading == null && !Number.isFinite(state.compassHeading)) window.__northFrame = window.__frames.length;
    else requestAnimationFrame(north);
  };
  north();
});

for (const beta of [30, 60]) {
  test(`losing the compass for a moment turns the map to north but keeps its zoom and the dot low, phone pitched at ${beta}`, async ({ page }) => {
    await openAhead(page, 90, beta);
    const home = await look(page);
    await record(page);
    await loseHeading(page);
    await page.waitForFunction(() => window.__northFrame != null, null, { timeout: 20_000 });
    expect(await page.evaluate(() => window.__northFrame), "north-up in under two seconds of frames").toBeLessThan(62);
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
  // The ring at the pitch the phone is held at, before there is a compass.
  await page.evaluate(() => {
    window.__pitchOnly = setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: null, beta: 40, gamma: 0 })), 50);
  });
  await page.waitForFunction(() => Math.abs(state.tiltBetaSmoothed - 40) < 0.1);
  await settled(page);
  const ring = await look(page);
  await page.evaluate(() => clearInterval(window.__pitchOnly));
  await aim(page, 90, 40);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  await record(page);
  await loseHeading(page);
  await page.waitForFunction(() => !state.aheadView, null, { timeout: 15000 });
  await waitForUiToSettle(page);
  await settled(page);
  const frames = await recorded(page);
  expectEased(frames, "easing out to the ring");
  const back = frames.slice(1).map((f, i) => f.scale / frames[i].scale - 1).filter((step) => step > 1e-9);
  expect(back, "the zoom only ever goes out").toEqual([]);
  const fit = await page.evaluate(() => { alignHeadingUpNavigationViewport({ force: true, animate: false }); return state.viewport.scale; });
  expect(Math.abs(frames.at(-1).scale / fit - 1), "the zoom rests on the ring's own fit").toBeLessThan(1e-6);
  const view = await look(page);
  expect(Math.abs(view.scale / ring.scale - 1), "the framing Nearby has without a compass").toBeLessThan(0.03);
  expect(view.pins.length).toBeGreaterThan(5);
  expect(await page.evaluate(() => state.aheadTransition), "no change of view is left running").toBeNull();
});

test("opening a panel while the map is closing in leaves nothing running behind it, and Nearby comes back to the finds ahead", async ({ page }) => {
  await open(page);
  await aim(page, 90, 40);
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
  await aim(page, bearing, 40);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  expectAheadView(await look(page));
});

test("without a compass Nearby keeps its ring view", async ({ page }) => {
  await open(page);
  const view = await look(page);
  expect(view.pins.length).toBeGreaterThan(5);
  const box = await page.locator("#mapCanvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 120);
  const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
  const scale = await page.evaluate(() => state.viewport.scale);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeLessThan(scale);
  expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(minutes);
});

// Loughton is near enough for the reader to stay on the map; from Epping they are far off it.
for (const away of ["a find", "Loughton", "Epping"]) {
  test(`going to ${away} and straight back, before the map has got there, is smooth all the way`, async ({ page }) => {
    await openAhead(page, 90, 40);
    await page.waitForFunction(() => loadedTowns());
    await record(page);
    await midMove(page, 0.4, "back");
    if (away !== "a find") await page.evaluate((slug) => chooseTown(slug), away.toLowerCase());
    else {
      const pin = (await look(page)).pins.sort((a, b) => b.y - a.y)[0];
      const dpr = await page.evaluate(() => pixelRatio());
      await tapCanvasPoint(page, { x: pin.x * dpr, y: (pin.y - 18) * dpr });
      await page.waitForFunction(() => Boolean(state.selected));
    }
    await midMoveReached(page);
    await page.waitForFunction(() => state.aheadView);
    await settled(page);
    const frames = await recorded(page);
    expectEased(frames, "back");
    expectAheadView(await look(page));
  });
}

test("the compass reporting while the map is still on its way back from a town is smooth all the way", async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => loadedTowns());
  await page.evaluate(() => chooseTown("loughton"));
  await settled(page);
  await record(page);
  await aim(page, 0, 40);
  await page.evaluate(() => { window.__aim = null; });
  await midMove(page, 0.3, "aim");
  await goNearbyOpen(page);
  await midMoveReached(page);
  await page.waitForFunction(() => state.aheadView);
  await settled(page);
  const frames = await recorded(page);
  const landed = frames.findIndex((f, i) => i > 0 && frames[i - 1].moving && !f.moving);
  expect(await page.evaluate(() => window.__midFrame), "sanity: the heading came mid-move").toBeLessThan(landed);
  expectEased(frames, "back, and closing in on the finds ahead");
  expectAheadView(await look(page));
});

test("the compass reporting while the map is still tilting up closes in at once, and smoothly", async ({ page }) => {
  await open(page);
  await page.evaluate(() => navigateInApp("/settings"));
  await page.waitForFunction(() => secondaryScreenActive());
  await settled(page);
  await record(page);
  await aim(page, 90, 62);
  await page.evaluate(() => { window.__aim = null; });
  // The phone comes up as the reader goes back to Nearby, and the first heading arrives as that move lands.
  await page.evaluate(() => {
    const wait = () => {
      if (state.viewportAnimationTo != null || secondaryScreenActive() || window.__frames.length < 5) { requestAnimationFrame(wait); return; }
      window.__tiltLeft = 62 - state.tiltBetaSmoothed;
      window.__aim = { heading: 90, beta: 62 };
    };
    state.tiltBetaSensor = state.tiltBetaTarget = 62;
    startCompassSmoothing();
    goToNearby();
    requestAnimationFrame(wait);
  });
  await page.waitForFunction(() => state.aheadView);
  await settled(page);
  expect(await page.evaluate(() => window.__tiltLeft), "sanity: the map had far to tilt yet").toBeGreaterThan(5);
  expectEased(await recorded(page), "closing in");
  expectAheadView(await look(page));
});

test("coming back from a town with the phone raised chooses the finds once and lands the zoom once", async ({ page }) => {
  await openAhead(page, 90, 62);
  await page.waitForFunction(() => loadedTowns());
  await page.evaluate(() => chooseTown("loughton"));
  await page.waitForFunction(() => tiltRotateXDeg() === 0);
  await settled(page);
  await useFrameClock(page);
  await page.evaluate(() => {
    window.__shown = [];
    const tick = () => {
      if (state.aheadView) window.__shown.push({
        names: aheadChoice().finds.map((f) => String(f.point.item.recordNumber || f.point.item.id || f.point.item.name)).sort().join(),
        scale: state.viewport.scale, moving: state.viewportAnimationTo != null, tilting: tiltBetaInMotion(),
      });
      requestAnimationFrame(tick);
    };
    tick();
  });
  await goNearbyOpen(page);
  await page.waitForFunction(() => state.aheadView);
  await settled(page);
  const shown = await page.evaluate(() => window.__shown);
  expect(shown.some((f) => f.tilting), "sanity: the map tilts up on the way").toBe(true);
  expect([...new Set(shown.map((f) => f.names))], "the same finds from the first frame to the last").toHaveLength(1);
  const landing = shown.findLastIndex((f) => f.moving) + 1;
  expect(landing).toBeGreaterThan(1);
  expect(new Set(shown.slice(landing).map((f) => f.scale)).size, "no second zoom once the move has landed").toBe(1);
  expectAheadView(await look(page));
});

/** Points the phone from now on, on the frame clock and once a frame: `play` gives { heading, beta } for the time in ms since
 * it began. */
const move = async (page, play) => {
  await useFrameClock(page);
  await page.evaluate((source) => {
    window.__aim = null;
    const at = new Function(`return (${source})`)();
    const run = window.__move = {};
    const from = performance.now();
    const tick = () => {
      if (window.__move !== run) return;
      const { heading, beta } = at(performance.now() - from);
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: (360 - heading + 360) % 360, beta, gamma: 0, absolute: true }));
      requestAnimationFrame(tick);
    };
    tick();
  }, play.toString());
};

for (const [way, play] of [
  ["still being raised", (t) => ({ heading: 90 + (Math.floor(t / 64) % 2) * 12, beta: 40 + Math.min(22, Math.max(0, t - 400) * 0.04) })],
  ["raised, then lowered again", (t) => ({ heading: 90 + (Math.floor(t / 64) % 2) * 12, beta: 62 - Math.min(40, Math.max(0, t - 300) * 0.05) })],
]) {
  test(`coming back from a town while the compass calibrates, the phone ${way}: the zoom has no step`, async ({ page }) => {
    await open(page);
    await page.waitForFunction(() => loadedTowns());
    await page.evaluate(() => chooseTown("loughton"));
    await settled(page);
    await record(page);
    await move(page, play);
    // A GPS fix comes part-way through the move, and is followed once that has landed.
    await page.evaluate(() => {
      const wait = () => {
        if (state.viewportAnimationTo == null) { requestAnimationFrame(wait); return; }
        alignHeadingUpNavigationViewport({ gpsFollow: true });
        window.__fixed = true;
      };
      requestAnimationFrame(wait);
    });
    await goNearbyOpen(page);
    await page.waitForFunction(() => window.__fixed);
    await page.waitForFunction(() => state.viewportAnimationTo == null && !pendingNearbyRefitOptions && !state.landingTiltFit && !tiltBetaInMotion());
    await waitForFrames(page, 10);
    expect(await page.evaluate(() => state.compassHeading), "sanity: no heading is trusted yet").toBeNull();
    expectEased(await recorded(page), "coming back");
  });
}

test("the dot keeps to its place while the reader walks on as the map finishes tilting", async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => loadedTowns());
  await page.evaluate(() => chooseTown("loughton"));
  await settled(page);
  await record(page);
  await move(page, (t) => ({ heading: 90 + (Math.floor(t / 64) % 2) * 12, beta: 62 }));
  // Two metres a frame, from the frame the move back has landed on.
  await page.evaluate(() => {
    window.__walk = [];
    const step = 2 / metresPerWorldUnit(state.userLocation.latitude);
    let landed = false;
    const tick = () => {
      if (state.viewportAnimationTo != null) landed = true;
      else if (landed && window.__walk.length < 25) {
        const at = rawWorldToScreen(state.userLocation.point);
        window.__walk.push({ x: at.x / pixelRatio(), y: at.y / pixelRatio(), short: 62 - state.tiltBetaSmoothed });
        state.userLocation = { ...state.userLocation, point: { ...state.userLocation.point, x: state.userLocation.point.x + step } };
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await goNearbyOpen(page);
  await page.waitForFunction(() => window.__walk.length === 25);
  const walk = await page.evaluate(() => window.__walk);
  expect(walk[0].short, "sanity: the map has not finished tilting").toBeGreaterThan(1);
  for (const at of walk.slice(1)) expect(Math.hypot(at.x - walk[0].x, at.y - walk[0].y), "how far the dot has drifted, in px").toBeLessThan(1.5);
});

test("lifting a flat phone and laying it down again keeps every find on the map in every frame", async ({ page }) => {
  await openAhead(page, 90, 0);
  await move(page, (t) => ({ heading: 90, beta: t < 300 ? 0 : t < 3500 ? 60 : 0 }));
  await page.evaluate(() => {
    window.__off = [];
    let chosen = new Map();
    window.__pitches = [];
    const tick = () => {
      const rect = bestVisibleCanvasRect();
      window.__pitches.push(state.tiltBetaSmoothed);
      const before = chosen;
      chosen = new Map();
      for (const { point } of aheadViewActive() ? aheadChoice().finds : []) {
        const p = (tiltActive() ? worldToScreenForOverlayTilted : worldToScreenForOverlay)(point.item.point);
        const off = p.x < rect.x || p.x > rect.x + rect.width || p.y < rect.y || p.y > rect.y + rect.height;
        const frames = (before.get(point.item) || 0) + 1;
        chosen.set(point.item, frames);
        // A find new to the map as it eases to a new choice has a few frames, while it fades in, to come onto it.
        if (off && frames > 4) {
          window.__off.push({ frame: window.__pitches.length, pitch: state.tiltBetaSmoothed, x: (p.x - rect.x) / rect.width, y: (p.y - rect.y) / rect.height });
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  await page.waitForFunction(() => Math.max(...window.__pitches) > 59 && window.__pitches.at(-1) < 0.1);
  await settled(page);
  expect(await page.evaluate(() => window.__off)).toEqual([]);
  await expectRingView(page);
});

test.describe("the framing changing while the map is still closing in", () => {
  // The finds to the west are much farther off than those to the south-east.
  test.use({ geolocation: { latitude: 51.68, longitude: 0.06, accuracy: 10 } });

  for (const share of [0.4, 0.9]) {
    test(`turning to far finds ${share * 100}% of the way there carries on without a step`, async ({ page }) => {
      await open(page);
      await record(page);
      await page.evaluate((part) => {
        window.__turnAt = part;
        window.__heading = () => {
          if (window.__turned == null && state.aheadTransition && aheadTransitionProgress() > window.__turnAt) window.__turned = aheadTransitionProgress();
          return window.__turned == null ? 120 : 270;
        };
      }, share);
      await move(page, () => ({ heading: window.__heading(), beta: 40 }));
      await page.waitForFunction(() => window.__turned != null && Math.abs(shortestCompassDelta(state.compassHeading, 270)) < 1);
      await settled(page);
      expect(await page.evaluate(() => window.__turned), "sanity: the map was still closing in").toBeLessThan(1);
      expectEased(await recorded(page), "closing in, then turning");
      expect(await page.evaluate(() => state.aheadTransition), "no change of view is left running").toBeNull();
      expectAheadView(await look(page));
    });
  }

  test("turning a quarter round while the map closes in is smooth all the way", async ({ page }) => {
    await open(page);
    await record(page);
    await move(page, (t) => ({ heading: 180 + 90 * Math.min(1, Math.max(0, t - 200) / 800), beta: 40 }));
    await page.waitForFunction(() => Math.abs(shortestCompassDelta(state.compassHeading, 270)) < 1);
    await settled(page);
    expectEased(await recorded(page), "closing in while turning");
    expectAheadView(await look(page));
  });

  test("the map still tilting up as it closes in on a find straight ahead has no step in its zoom", async ({ page }) => {
    await open(page);
    await record(page);
    await page.evaluate(() => {
      state.tiltBetaSensor = state.tiltBetaTarget = 50;
      startCompassSmoothing();
      const tick = () => {
        // The first heading comes as the map starts up, so the pitch gets near its own late in the ease.
        if (window.__drawnPitch == null && state.tiltBetaSmoothed >= 5) window.__drawnPitch = state.tiltBetaSmoothed;
        if (window.__drawnPitch != null) {
          window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: 225, beta: 50, gamma: 0, absolute: true }));
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
    await page.waitForFunction(() => state.aheadView);
    const ahead = await page.evaluate(() => Math.max(...aheadChoice().finds.map(({ point }) => {
      const dx = point.x - state.userLocation.point.x;
      const dy = point.y - state.userLocation.point.y;
      // Forward is south-east, 135 degrees, and y runs south.
      return dx + dy > 10 * Math.abs(dx - dy) ? Math.hypot(dx, dy) * metresPerWorldUnit(state.userLocation.latitude) : 0;
    })));
    expect(ahead, "sanity: a find lies straight ahead, 60 m off or more").toBeGreaterThan(60);
    await settled(page);
    expect(await page.evaluate(() => window.__drawnPitch), "sanity: the map had far to tilt yet").toBeLessThan(30);
    const frames = await recorded(page);
    // The zoom is fast here, so a step hides among big ones: each is also held close to the two beside it.
    const zooms = frames.slice(1).map((f, i) => Math.log(f.scale / frames[i].scale));
    const kinks = zooms.slice(1, -1).map((z, i) => Math.abs(z - (zooms[i] + zooms[i + 2]) / 2));
    expect(Math.max(...kinks), "the zoom's speed never jumps").toBeLessThan(0.06);
    expectEased(frames, "closing in while tilting");
    expectAheadView(await look(page));
  });
});

test("raising the sheet while the map is still closing in never leaves the dot behind it", async ({ page }) => {
  await open(page);
  await useFrameClock(page);
  await page.evaluate(() => {
    window.__sheet = [];
    const handle = document.getElementById("inspectorDragHandle");
    const canvas = document.getElementById("mapCanvas");
    const box = handle.getBoundingClientRect();
    const send = (type, up) => handle.dispatchEvent(new PointerEvent(type, {
      pointerId: 51, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + 10 - up,
    }));
    let raised = null;
    const tick = () => {
      const dot = canvas.getBoundingClientRect().top + rawWorldToScreen(state.userLocation.point).y / pixelRatio();
      if (raised != null) window.__sheet.push({ clear: document.getElementById("inspector").getBoundingClientRect().top - dot, raised });
      const change = state.aheadTransition;
      if (raised == null && change && change.startedAt != null && performance.now() - change.startedAt >= change.durationMs * 0.8) {
        window.__raisedAt = (performance.now() - change.startedAt) / change.durationMs;
        send("pointerdown", 0);
        raised = 0;
      }
      // Up 100px in ten frames, held there under the finger for a second and a half, then let go.
      if (raised != null && raised < 100) { raised += 10; send("pointermove", raised); }
      if (window.__sheet.length === 56) send("pointerup", raised);
      requestAnimationFrame(tick);
    };
    tick();
  });
  await aim(page, 90, 40);
  await page.waitForFunction(() => window.__sheet.length > 70);
  await settled(page);
  expect(await page.evaluate(() => window.__raisedAt), "sanity: the map was still closing in").toBeLessThan(1);
  const sheet = await page.evaluate(() => window.__sheet);
  expect(Math.min(...sheet.map((f) => f.clear)), "how far the dot stays above the sheet, in px").toBeGreaterThan(0);
  expect(Math.min(...sheet.slice(12).map((f) => f.clear)), "the dot's halo is clear of the raised sheet").toBeGreaterThanOrEqual(33 - 0.5);
  expectAheadView(await look(page));
});

test("a phone that bobs as its reader walks changes neither the finds nor the zoom", async ({ page }) => {
  await openAhead(page, 90, 45);
  await move(page, (t) => ({ heading: 90, beta: 45 + 5 * Math.sin(t / 1000 * 2 * Math.PI * 2) }));
  await page.evaluate(() => {
    window.__bob = [];
    const from = performance.now();
    const tick = () => {
      window.__bob.push({ t: performance.now() - from, id: aheadChoice().id, scale: state.viewport.scale, phone: state.tiltBetaTarget });
      requestAnimationFrame(tick);
    };
    tick();
  });
  await page.waitForFunction(() => window.__bob.at(-1).t > 5000);
  const bob = await page.evaluate(() => window.__bob);
  expect(Math.max(...bob.map((f) => f.phone)) - Math.min(...bob.map((f) => f.phone)), "sanity: the phone bobs").toBeGreaterThan(9);
  const later = bob.filter((f) => f.t > 1000);
  expect(new Set(later.map((f) => f.id)).size, "one choice").toBe(1);
  expect(new Set(later.map((f) => f.scale)).size, "one zoom").toBe(1);
});

test("the 3D camera does not jump as the map sets off back from a flat map with the phone raised", async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => loadedTowns());
  await page.evaluate(() => openTownPicker(null));
  await settled(page);
  await useFrameClock(page);
  const horizon = await page.evaluate(() => {
    state.map3dEnabled = true;
    state.compassHeading = state.compassHeadingTarget = 90;
    state.compassLastEventAt = performance.now();
    state.aheadHeldUp = true;
    state.tiltBetaTarget = 62;
    state.tiltBetaSmoothed = 25;
    const before = tiltPerspectivePx();
    closeTownPicker();
    goToInitialView();
    return { before, after: tiltPerspectivePx(), changing: Boolean(state.aheadTransition) };
  });
  expect(horizon.changing, "sanity: the map is on its way to the finds ahead").toBe(true);
  expect(Math.abs(horizon.after / horizon.before - 1)).toBeLessThan(0.01);
});

test.describe("at the edge of the forest", () => {
  test.use({ geolocation: { latitude: 51.7235, longitude: 0.118, accuracy: 10 } });

  test("turning on the spot with nothing ahead does not go through the whole forest again", async ({ page }) => {
    await open(page);
    const work = await page.evaluate(() => {
      state.compassHeading = state.compassHeadingTarget = 60;
      const original = window.nearestFitPointForEntry;
      let measured = 0;
      window.nearestFitPointForEntry = (...args) => { measured += 1; return original(...args); };
      syncAheadView();
      const first = aheadChoice();
      const ring = first.source.length;
      const all = state.trees.length;
      const count = () => { const n = measured; measured = 0; return n; };
      count();
      state.compassHeadingTarget = 75;
      state.compassLastEventAt = -Infinity;
      const second = aheadChoice();
      return { chosenAgain: second.id !== first.id, beyond: first.beyond, none: !first.finds.length, ring, all, turning: count() };
    });
    expect(work.chosenAgain).toBe(true);
    expect(work.turning).toBeLessThan(work.ring + 200);
  });
});

/** The ordinary Nearby map: the ring drawn and the dot in the middle of the visible map. */
async function expectRingView(page) {
  const view = await look(page);
  expect(await page.evaluate(() => aheadViewActive())).toBe(false);
  const middle = (view.map.top + view.map.bottom) / 2;
  expect(Math.abs(view.dot.y - middle), "the dot is back in the middle").toBeLessThan((view.map.bottom - view.map.top) * 0.12);
  await expect(page.locator("#aheadHint")).toBeHidden();
  return view;
}

/** Holds the phone at a pitch and waits for the app to have read it and come to rest. */
async function hold(page, beta, heading = 90) {
  await aim(page, heading, beta);
  await page.waitForFunction((b) => Math.abs(state.tiltBetaSensor - b) < 1, beta);
  await waitForFrames(page, 5);
  await settled(page);
}

test("a phone held flat keeps the ordinary Nearby view, the dot in the middle", async ({ page }) => {
  await openAhead(page, 90, 0);
  await expectRingView(page);
});

test("raising the phone brings the finds ahead, and holding it flat again goes back, each in one eased move", async ({ page }) => {
  await openAhead(page, 90, 0);
  const flat = await expectRingView(page);
  await record(page);
  await hold(page, 45);
  expectEased(await recorded(page), "raising the phone");
  expectAheadView(await look(page));
  await record(page);
  await hold(page, 0);
  expectEased(await recorded(page), "lowering the phone");
  const back = await expectRingView(page);
  expect(back.scale / flat.scale).toBeCloseTo(1, 2);
});

test("a phone wavering between 16 and 24 degrees stays in whichever view it was in", async ({ page }) => {
  await openAhead(page, 90, 0);
  for (const beta of [24, 16, 24]) {
    await hold(page, beta);
    expect(await page.evaluate(() => aheadViewActive()), `from flat, at ${beta}`).toBe(false);
  }
  await hold(page, 40);
  for (const beta of [24, 16, 24, 16]) {
    await hold(page, beta);
    expect(await page.evaluate(() => aheadViewActive()), `from held up, at ${beta}`).toBe(true);
  }
});

test("with the 3D view switched off the phone's own pitch still changes the view", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
  await openAhead(page, 90, 0);
  await expectRingView(page);
  await hold(page, 45);
  expect(await page.evaluate(() => tiltActive())).toBe(false);
  expectAheadView(await look(page));
  await hold(page, 0);
  await expectRingView(page);
});

test("lowering the phone and raising it again half way is smooth all the way", async ({ page }) => {
  await openAhead(page, 90, 40);
  await record(page);
  await aim(page, 90, 0);
  await page.waitForFunction(() => state.aheadTransition && aheadTransitionProgress() > 0.4);
  await hold(page, 40);
  expectEased(await recorded(page), "reversing mid-ease");
  expectAheadView(await look(page));
});

test("with reduced motion the view changes as the phone is raised and lowered", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAhead(page, 90, 0);
  await expectRingView(page);
  await hold(page, 45);
  expectAheadView(await look(page));
  await hold(page, 0);
  await expectRingView(page);
});

test("snapshot: nearby with a live compass and the phone held flat", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await openAhead(page, 90, 0);
  await expectRingView(page);
  await expect(page).toHaveScreenshot("nearby-ahead-held-flat.png");
});

for (const sheet of ["default", "minimised", "raised"]) {
  test(`with a notch and home indicator the dot and the finds stay clear of them, the sheet ${sheet}`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      // What the native shell injects for a phone's status bar and home indicator.
      document.documentElement.style.setProperty("--safe-area-inset-top", "59px");
      document.documentElement.style.setProperty("--safe-area-inset-bottom", "34px");
      resizeCanvas();
    });
    if (sheet === "minimised") await page.evaluate(() => setInspectorMinimized(true));
    if (sheet === "raised") {
      await page.locator("#inspectorDragHandle").focus();
      for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowUp");
    }
    await waitForUiToSettle(page);
    await hold(page, 45);
    const view = await look(page);
    const boxes = await page.evaluate(() => ({
      canvas: document.getElementById("mapCanvas").getBoundingClientRect().top,
      covered: Math.min(...["#inspector", ".inspector-actions"].map((s) => document.querySelector(s).getBoundingClientRect().top)),
    }));
    const dot = view.dot.y + boxes.canvas;
    expect(dot - 21, "the dot's halo is below the status bar").toBeGreaterThanOrEqual(59);
    expect(dot + 21, "and above the sheet and the bottom bar").toBeLessThanOrEqual(boxes.covered);
    // Room for a pin's head above its point: a quarter of the clear map at most, where the sheet leaves little of it.
    const headRoom = Math.min(30, (boxes.covered - 59) / 4);
    expect(view.pins.length).toBeGreaterThan(0);
    for (const pin of view.pins) {
      expect(pin.y + boxes.canvas, `${pin.name} is below the status bar`).toBeGreaterThanOrEqual(59 + headRoom - 1);
      expect(pin.y + boxes.canvas, `${pin.name} is above the sheet`).toBeLessThan(boxes.covered);
    }
  });
}

// One test for each heading, so that each has the whole of its time for one turn. Facing east the finds are ahead and
// there is nothing aside to point to.
for (const [heading, aside] of [[90, false], [180, true], [270, true], [0, true]]) {
  test(`with large text on a narrow phone the pill for what is aside never covers the pointer or north buttons, heading ${heading}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openAhead(page);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await aim(page, heading);
    await settled(page);
    // The pill looks back for a clear spot, then fades across to it: wait until it has judged this pose and landed.
    await page.waitForFunction(() => _aside.spotTimer == null && !_aside.moving && _aside.hideTimer == null
      && (!_aside.shown || (_aside.judgedPose?.id === aheadChoice()?.id
        && Math.abs(shortestCompassDelta(_aside.judgedPose.heading, chromeHeading())) < 4)));
    const found = await page.evaluate(() => {
      const hint = els.aheadHint.getBoundingClientRect();
      if (getComputedStyle(els.aheadHint).visibility === "hidden" || !els.aheadHint.classList.contains("is-shown")) return null;
      return [els.recentreMapButton, els.northButton].filter((b) => !b.hidden).map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.id, over: hint.left < r.right && r.left < hint.right && hint.top < r.bottom && r.top < hint.bottom };
      });
    });
    expect(found !== null, "the pill showed").toBe(aside);
    expect((found || []).filter((b) => b.over)).toEqual([]);
  });
}
