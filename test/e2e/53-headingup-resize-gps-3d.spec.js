// @ts-check
// In 3D: the compass arriving, a window resize / on-screen keyboard, and a GPS fix landing mid-move each
// leave the camera on the framing the same state reaches any other way, with one move at most and no snap.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames, waitForCameraStill } = require("./helpers");

const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

async function enter3d(page, { heading = 0 } = {}) {
  await page.evaluate((h) => {
    state.map3dEnabled = true;
    state.compassHeadingTarget = h;
    state.compassHeading = h;
    state.renderedNavigationHeading = h;
    state.aheadHeldUp = true; // what a reading at this pitch sets (noteAheadPitch)
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  }, heading);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "3D tilt is on").toBe(true);
}

async function startTrace(page) {
  await page.evaluate(() => {
    window.__frames = [];
    window.__moveCount = 0;
    if (!window.__moveWrapped) {
      window.__moveWrapped = true;
      const original = window.moveCamera;
      // A camera move is a call that starts a tween or visibly changes the framing. moveCamera also reports a
      // request for the framing the camera already has ("snapped" with the viewport within half a pixel, which
      // a deferred refit makes once a busy page lets the first move land before its queued refit runs): nothing
      // moves, so it is not counted. Which calls queue up behind a move depends on frame timing, not on the user.
      window.moveCamera = function (...args) {
        const before = { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
        const result = original.apply(this, args);
        const stayed = result === "snapped" && Math.abs(state.viewport.scale / before.scale - 1) < 1e-6
          && Math.abs(state.viewport.tx - before.tx) < 0.5 && Math.abs(state.viewport.ty - before.ty) < 0.5;
        if (result !== "ignored" && !stayed) window.__moveCount += 1;
        return result;
      };
    }
    // clock: the frame's own timestamp, which camera tweens ease by; a busy page runs the callback well after it.
    const sample = (clock = performance.now()) => {
      window.__frames.push({
        clock, heading: state.renderedNavigationHeading, t: performance.now(),
        origin: (() => { const o = rawWorldToScreen(cameraOriginPoint()); return { x: o.x, y: o.y }; })(),
        live: state.compassHeading, easing: state.headingUpEntryAnim != null, rotation: navigationMapRotationDegrees(),
        ease: state.headingUpEntryAnim ? { from: state.headingUpEntryAnim.from, startTime: state.headingUpEntryAnim.startTime, duration: state.headingUpEntryAnim.duration } : null,
        scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty,
        tween: state.viewportAnimationTo != null,
        tw: state.viewportAnimationTo ? { fs: state.viewportAnimationFrom ? state.viewportAnimationFrom.scale : state.viewport.scale, ts: state.viewportAnimationTo.scale, dur: state.viewportAnimationDuration, st: state.viewportAnimationStartTime } : null,
      });
      window.__traceRaf = requestAnimationFrame(sample);
    };
    sample();
  });
}

async function stopTrace(page) {
  return page.evaluate(() => {
    cancelAnimationFrame(window.__traceRaf);
    return { frames: window.__frames, moves: window.__moveCount };
  });
}

const view = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));

function expectSame(a, b, label) {
  expect(Math.abs(a.scale - b.scale) / b.scale, `${label}: scale`).toBeLessThan(0.01);
  expect(Math.abs(a.tx - b.tx), `${label}: tx`).toBeLessThan(2);
  expect(Math.abs(a.ty - b.ty), `${label}: ty`).toBeLessThan(2);
}

/** The framing the current state has when fitted directly, with no animation. */
function directFraming(page) {
  return page.evaluate(() => {
    alignHeadingUpNavigationViewport({ force: true, animate: false });
    return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
  });
}

const PLACE_ROW = "#inspectorBody [data-overview-type]:not([data-overview-type=cow])[data-overview-key]";

async function selectPlace(page) {
  const row = page.locator(PLACE_ROW).first();
  await expect(row).toBeVisible();
  await row.click();
  await page.waitForFunction(() => Boolean(state.selected));
}

/** Puts the map north-up (no trusted heading yet), as it is before the compass finishes calibrating. */
async function goNorthUp(page) {
  await page.evaluate(() => {
    state.compassHeadingTarget = NaN;
    state.compassHeading = NaN;
    state.renderedNavigationHeading = null;
    state.headingUpEntryAnim = null;
    // The camera the map has on its own before a heading: fitted for the tilt, as the compass loop keeps it.
    alignHeadingUpNavigationViewport({ force: true, animate: false });
    requestDraw();
  });
  await waitForUiToSettle(page);
}

/** In the page: the compass finishes calibrating on `h`, as completeCompassCalibration does. */
function compassCalibrates(h) {
  state.compassHeadingTarget = h;
  state.compassHeading = h;
  state.compassLastEventAt = performance.now();
  startCompassSmoothing();
  requestDraw();
}

const trustHeading = (page, heading) => page.evaluate(compassCalibrates, heading);

/**
 * For what has to happen while something brief is still going on (a camera move, an ease): the app is watched and acted
 * on inside the page. Noticing from the test and acting in a second round trip let a slow machine finish the move in
 * between. Each step is `[when, ...[action, argument]]`: on the first frame `when` holds, its actions run in that same
 * frame, then the next step is watched for. Every function runs in the page, so it can use no test-side variable.
 * Returns a function that waits for the last step to have run.
 */
async function armInPage(page, ...steps) {
  const source = steps.map(([when, ...actions]) => {
    const calls = actions.map(([action, arg]) => `(${action})(${JSON.stringify(arg ?? null)});`).join(" ");
    return `[${when}, () => { ${calls} }]`;
  });
  await page.evaluate(`(() => {
    const steps = [${source.join(", ")}];
    window.__stepsLeft = steps.length;
    const watch = () => {
      const [when, run] = steps[steps.length - window.__stepsLeft];
      if (when()) { run(); window.__stepsLeft -= 1; }
      if (window.__stepsLeft > 0) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  })()`);
  return () => page.waitForFunction(() => window.__stepsLeft === 0, null, { timeout: 5000 * steps.length });
}

const selectionMoveInFlight = () => state.selected != null && state.viewportAnimationTo != null;
const losingHeadingBelow100 = () => state.headingUpEntryAnim != null && state.renderedNavigationHeading < 100;

const landedHeading = (page) => page.waitForFunction(
  () => Number.isFinite(state.renderedNavigationHeading) && state.headingUpEntryAnim == null,
  null, { polling: "raf", timeout: 10000 },
);

/**
 * The drawn heading never jumps: between two frames it moves at most 0.5 degrees per millisecond (a half turn
 * in about a second is the fastest the entry ease goes), so a slow frame on a busy 3D draw is not mistaken for
 * a snap, while a one-frame jump to the heading is.
 */
function expectSmoothTurn(frames, label, from = 0) {
  const drawn = frames.filter((f) => Number.isFinite(f.heading));
  expect(drawn.length, `${label}: the map was drawn at a heading`).toBeGreaterThan(0);
  let previous = { heading: from, t: drawn[0].t - 16 };
  let previousGap = 16;
  for (const f of drawn) {
    const step = Math.abs(((f.heading - previous.heading + 540) % 360) - 180);
    const allowed = Math.max(8, 0.5 * (f.t - previous.t + previousGap));
    expect(step, `${label}: no jump between frames (${previous.heading.toFixed(1)} to ${f.heading.toFixed(1)})`).toBeLessThanOrEqual(allowed);
    previousGap = f.t - previous.t;
    previous = f;
  }
  return drawn.map((f) => f.heading);
}

test("the first compass heading of the session turns the map in smoothly instead of jumping to it", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await startTrace(page);
  await trustHeading(page, 130);
  await landedHeading(page);
  await waitForFrames(page, 4);
  await waitForUiToSettle(page);
  const { frames, moves } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "first heading");
  expect(new Set(shown.map((h) => Math.round(h))).size, "it passes through several intermediate headings").toBeGreaterThan(5);
  for (let i = 1; i < shown.length; i += 1) expect(shown[i], "the turn never doubles back").toBeGreaterThanOrEqual(shown[i - 1] - 0.01);
  expect(Math.abs(shown[shown.length - 1] - 130), "lands on the live heading").toBeLessThan(1);
  expect(moves, "at most one camera move").toBeLessThanOrEqual(1);
  // The heading takes the map from the ring in to the finds ahead: one geometric zoom on the smootherstep, whose quickest
  // moment covers 1.875 of its way per duration. A frame may carry that much and a tenth more, never the whole zoom.
  const easeMs = await page.evaluate(() => AHEAD_VIEW_EASE_MS);
  const travel = Math.abs(Math.log(frames[frames.length - 1].scale / frames[0].scale));
  const from = frames[0].origin;
  const to = frames[frames.length - 1].origin;
  const slide = Math.hypot(to.x - from.x, to.y - from.y);
  expect(travel, "the map closes in on the finds ahead").toBeGreaterThan(0.2);
  for (let i = 1; i < frames.length; i += 1) {
    const gap = frames[i].t - frames[i - 1].t;
    // The sample may be taken before or after its frame's draw, so a step can span the frame before as well.
    const spans = gap + (i > 1 ? frames[i - 1].t - frames[i - 2].t : gap);
    const share = Math.min(0.9, 1.1 * 1.875 * spans / easeMs);
    expect(Math.abs(Math.log(frames[i].scale / frames[i - 1].scale)), `the zoom does not jump as the heading arrives (${gap.toFixed(0)}ms frame)`)
      .toBeLessThan(travel * share + 0.001);
    expect(Math.hypot(frames[i].origin.x - frames[i - 1].origin.x, frames[i].origin.y - frames[i - 1].origin.y),
      "the You marker's pivot does not jump as the heading arrives").toBeLessThan(slide * share + 1);
  }
});

/**
 * The compass heading is lost for real: the sensor has gone stale and the walker has moved since the app was
 * backgrounded, so recoverStalledCompass drops it (the same path as a relocation).
 */
function headingGoesStale() {
  clearInterval(window.__keepCompassFresh);
  const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
  state.compassLastEventAt = staleAt;
  state.orientationLastEventAt = staleAt;
  state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };
  recoverStalledCompass();
  requestDraw();
}

const loseHeading = (page) => page.evaluate(headingGoesStale);

/**
 * Counts time in frames: from here performance.now() advances 64 ms per animation frame (about 16 frames to a second's ease), whatever each frame costs.
 * The headings ease runs on the wall clock (its duration is a second of the user's time), and a 3D frame is slow
 * enough that a starved CI runner draws only three or four frames inside that second, so counting how many distinct
 * headings were drawn would measure the machine. On the frame clock the same ease is always sampled at 64 ms steps,
 * and the smoothness assertions below still read the drawn headings of the real ease.
 */
function useFrameClock(page) {
  return page.evaluate(() => {
    let now = performance.now();
    performance.now = () => now;
    const tick = () => { now += 64; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}

/**
 * Counts time in drawn map frames: from here performance.now() advances 64 ms for each frame the app draws, and
 * not at all between them. useFrameClock still moves with the browser's animation frames, so a starved 3D draw
 * that lands several browser frames after the heading was lost finds the ease already well under way (the cone
 * nearly faded before its second sampled frame). Here the first frames drawn after the loss are always the first
 * 64 ms steps of the ease, however slow the machine. expectSmoothTurn allows a turn in proportion to the time between
 * frames, and expectAlphaSteps a fade, so a test that judges the moment a heading returns asks for `fine` steps there:
 * from the share `fineFrom` of the ease out until five frames into the ease back. The rest keeps the longer step, because
 * every step is a whole map draw.
 */
function useDrawClock(page, { fine = 64, fineFrom = 0 } = {}) {
  return page.evaluate((opts) => {
    let now = performance.now();
    performance.now = () => now;
    const step = () => {
      const anim = state.headingUpEntryAnim;
      if (!anim) return 64;
      const elapsed = now - anim.startTime;
      const judged = anim.exit ? elapsed >= opts.fineFrom * anim.duration : elapsed < 5 * opts.fine;
      return judged ? opts.fine : 64;
    };
    const drawn = window.draw;
    window.draw = function (...args) { now += step(); return drawn.apply(this, args); };
  }, { fine, fineFrom });
}

/**
 * Counts time in animation frames for a camera move: performance.now() and the timestamp each frame callback gets (what
 * moveCamera eases by) both advance 32 ms per frame, and only while there are frames left to run (runMoveFrames). With
 * none left the move holds where it is, so what the test does "mid-move" is mid-move however long its message takes.
 * releaseMove hands both back to the real clock, from where they stand.
 */
function useMoveClock(page) {
  return page.evaluate(() => {
    const realNow = performance.now.bind(performance);
    const realFrame = window.requestAnimationFrame.bind(window);
    let now = realNow();
    let behind = null; // once released: how far this clock trails the real one
    window.__moveFramesLeft = 0;
    performance.now = () => (behind == null ? now : Math.max(now, realNow() - behind));
    window.requestAnimationFrame = (callback) => realFrame((timestamp) => callback(behind == null ? now : Math.max(now, timestamp - behind)));
    window.__releaseMove = () => { behind = realNow() - now; };
    const tick = () => {
      if (behind != null) return;
      if (window.__moveFramesLeft > 0) { now += 32; window.__moveFramesLeft -= 1; }
      realFrame(tick);
    };
    realFrame(tick);
  });
}

/** Lets the held move run `count` more frames, then holds it again. */
async function runMoveFrames(page, count) {
  await page.evaluate((n) => { window.__moveFramesLeft = n; }, count);
  await page.waitForFunction(() => window.__moveFramesLeft === 0, null, { polling: "raf" });
}

const releaseMove = (page) => page.evaluate(() => window.__releaseMove());

/** Starts a 1200 ms move onto the Nearby framing `target` from a wider one, as a returning refit does. Under useMoveClock it waits there for runMoveFrames. */
function startHeldMove(page, target) {
  return page.evaluate((t) => {
    state.viewport.scale = t.scale * 0.6;
    state.viewport.tx = t.tx + 120;
    state.viewport.ty = t.ty + 90;
    ensureOverviewTargetsVisible({ animate: true, durationMs: 1200, force: true });
  }, target);
}

/** A GPS fix `north` degrees of latitude up from the start, resolved once the app has taken it in. */
async function deliverFix(page, context, north) {
  const latitude = FOREST_LOCATION.latitude + north;
  await context.setGeolocation({ latitude, longitude: FOREST_LOCATION.longitude, accuracy: 10 });
  await page.waitForFunction((lat) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - lat) < 1e-7, latitude, { polling: "raf" });
}

const backToNorthUp = (page) => page.waitForFunction(
  () => state.renderedNavigationHeading == null && state.headingUpEntryAnim == null && !Number.isFinite(state.compassHeading),
  null, { polling: "raf", timeout: 10000 },
);

test("losing the compass heading eases the map back to north-up instead of snapping to it", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 130 });
  await useFrameClock(page);
  await startTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const { frames } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "heading lost", 130);
  expect(new Set(shown.map((h) => Math.round(h))).size, "it passes through several intermediate headings").toBeGreaterThan(5);
  for (let i = 1; i < shown.length; i += 1) expect(shown[i], "the turn back never doubles back").toBeLessThanOrEqual(shown[i - 1] + 0.01);
  // The last drawn heading is the frame before landing (its heading is null). A starved frame can leave it several
  // degrees from north, but no further than the ease could still cover (smootherstep: at most 1.875 of the turn per
  // ease length) over the measured gap to the landing frame, plus two frames of slack.
  const lastDrawn = frames.filter((f) => Number.isFinite(f.heading)).pop();
  const landing = frames.find((f) => f.t > lastDrawn.t && !Number.isFinite(f.heading));
  expect(landing, "a landing frame was sampled").toBeTruthy();
  const turn = Math.abs(wrap180(lastDrawn.ease ? lastDrawn.ease.from : 130));
  const duration = lastDrawn.ease ? lastDrawn.ease.duration : 1;
  const left = Math.abs(wrap180(lastDrawn.heading));
  expect(left, "lands on north: no early landing with a jump").toBeLessThanOrEqual(1.875 * turn * (landing.t - lastDrawn.t + 32) / duration + 1);
  const eased = frames.filter((f) => Number.isFinite(f.heading) && f.easing && f.live == null);
  expect(eased.length, "the map was drawn easing out").toBeGreaterThan(3);
  for (const f of eased) {
    const angle = Math.abs(((f.rotation + f.heading + 540) % 360) - 180);
    expect(angle, "the projection rotates by the drawn heading while it eases out").toBeLessThan(0.01);
  }
  expect(await page.evaluate(() => navigationMapRotationDegrees()), "north-up once landed").toBe(0);
  expect(await page.evaluate(() => state.headingUpEntryAnim), "nothing is left animating").toBeNull();
});

test("with reduced motion losing the compass heading turns the map north-up with no spin", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setup(page, "/nearby");
  await enter3d(page, { heading: 130 });
  await startTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const { frames } = await stopTrace(page);
  for (const f of frames.filter((fr) => Number.isFinite(fr.heading))) expect(Math.abs(f.heading - 130), "never turns through other headings").toBeLessThan(1);
});

test("a heading returning while the map eases back to north-up carries on from the drawn heading to the new one", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 130 });
  await useDrawClock(page, { fine: 32, fineFrom: 0.3 });
  await startTrace(page);
  const returned = await armInPage(page, [losingHeadingBelow100, [compassCalibrates, 40]]);
  await loseHeading(page);
  await returned();
  await landedHeading(page);
  await waitForFrames(page, 4);
  const { frames } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "heading back mid-ease", 130);
  expect(Math.abs(shown[shown.length - 1] - 40), "lands on the new live heading").toBeLessThan(1);
  expect(Math.min(...shown), "it never went on to north").toBeGreaterThan(20);
});

test("with a place selected, losing the heading eases the map to north-up with the camera gliding, no zoom or pivot jump", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 70 });
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await startTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const { frames } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "selected, heading lost", 70);
  expect(new Set(shown.map((h) => Math.round(h))).size, "it passes through several intermediate headings").toBeGreaterThan(5);
  expectNoSnap(frames);
});

test("on a flat map losing the heading mid-turn eases out from the heading on screen, not from the last drawn one", async ({ page }) => {
  await setup(page, "/nearby");
  await page.evaluate(() => {
    state.map3dEnabled = false;
    state.compassHeadingTarget = 130;
    state.compassHeading = 130;
    state.renderedNavigationHeading = 130;
    state.headingUpEntryAnim = null;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  });
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "flat map").toBe(false);
  // A fast turn: the live heading has run 40 degrees ahead of the last draw, and the canvas is spun to it by CSS.
  await page.evaluate(() => {
    state.compassHeadingTarget = 170;
    state.compassHeading = 170;
    updateHeadingUpCanvasRotationTransform();
    window.__spun = els.canvas.style.transform;
  });
  expect(await page.evaluate(() => window.__spun), "the canvas is spun toward the live heading").toContain("rotate(");
  const firstShown = await page.evaluate(() => {
    clearInterval(window.__keepCompassFresh);
    dropCompassHeading();
    prepareCanvasForDraw();
    return state.renderedNavigationHeading;
  });
  expect(Math.abs(firstShown - 170), "the first frame out is at the heading that was on screen").toBeLessThan(3);
});


/** Per-frame drawn camera basis: the You marker, the destination, the tilt's ground pivot, its perspective distance and the zoom. */
async function startBasisTrace(page) {
  await page.evaluate(() => {
    // Every frame is 16 ms after the last: performance.now() and the timestamp frame callbacks get (what moveCamera eases
    // by) advance with the frames, whatever each one costs. On the wall clock a slow 3D draw left a sample holding the
    // tween's state from some 70 ms before the time it was stamped with, so the allowance below was worked out for the
    // wrong stretch of the ease and a smooth frame read as a jump.
    if (!window.__frameClock) {
      window.__frameClock = true;
      let now = performance.now();
      const nextFrame = window.requestAnimationFrame.bind(window);
      performance.now = () => now;
      const tick = () => { now += 16; nextFrame(tick); };
      nextFrame(tick);
      window.requestAnimationFrame = (callback) => nextFrame(() => callback(now));
    }
    window.__basis = [];
    const sample = (clock = performance.now()) => {
      const cam = tiltProjection();
      const u = worldToScreen(state.userLocation.point);
      const target = selectedCompassTarget();
      // Between the heading arriving and the draw that sets the drawn heading nothing has been drawn yet: not a frame.
      const undrawn = headingUpActive() && state.renderedNavigationHeading == null;
      const d = target && target.point && !undrawn ? worldToScreen(target.point) : null;
      window.__basis.push({
        clock, t: performance.now(), easing: state.headingUpEntryAnim != null, heading: state.renderedNavigationHeading,
        user: { x: u.x, y: u.y }, dest: d ? { x: d.x, y: d.y } : null,
        tween: state.viewportAnimationTo != null,
        tw: state.viewportAnimationTo ? { fs: state.viewportAnimationFrom ? state.viewportAnimationFrom.scale : state.viewport.scale, ts: state.viewportAnimationTo.scale, dur: state.viewportAnimationDuration, st: state.viewportAnimationStartTime } : null,
        pivot: cam ? { x: cam.originX, y: cam.originY } : null, perspective: cam ? cam.perspectivePx : null,
        scale: state.viewport.scale,
      });
      window.__basisRaf = requestAnimationFrame(sample);
    };
    sample();
  });
}

const stopBasisTrace = (page) => page.evaluate(() => { cancelAnimationFrame(window.__basisRaf); return window.__basis; });

const cubicInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

/**
 * What a running camera tween may move in one step, from the tween's own travel and clock: its ease (cubic in-out,
 * moveCamera) is walked over the span of frame timestamps (`clock`, the time the tween runs on) the step covers, so a smooth late frame of a 40x zoom passes while a
 * 15% blip near the start of the same tween does not. `pos(frame)` is the screen position being judged. The span runs
 * from two frames back (a tween ticks on its own frame callback, which may run after the sampler's, so a sample can
 * trail it by a frame) to just after this frame. Returns a function giving { zoom, pivot } allowances for step i, or
 * null when no tween is running at that step.
 */
function tweenAllowances(frames, pos) {
  const segments = new Map();
  const keyOf = (tw) => `${tw.fs}|${tw.ts}|${tw.dur}`;
  frames.forEach((f, i) => {
    if (!f.tw) return;
    const key = keyOf(f.tw);
    let seg = segments.get(key);
    if (!seg) { seg = { first: i, last: i, st: null, from: f.tw.fs, to: f.tw.ts, dur: Math.max(1, f.tw.dur) }; segments.set(key, seg); }
    seg.last = i;
    if (seg.st == null && f.tw.st != null) seg.st = f.tw.st;
  });
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const seg of segments.values()) {
    seg.zoomTravel = Math.abs(Math.log(seg.to / seg.from));
    seg.pivotTravel = dist(pos(frames[Math.max(0, seg.first - 1)]), pos(frames[Math.min(frames.length - 1, seg.last + 1)]));
  }
  const allowanceFor = (i, seg) => {
    const st = seg.st == null ? frames[seg.first].clock : seg.st;
    const t0 = frames[Math.max(0, i - 2)].clock - 16;
    const t1 = frames[i].clock + 8;
    const pLo = Math.min(1, Math.max(0, (t0 - st) / seg.dur));
    const pHi = Math.min(1, Math.max(0, (t1 - st) / seg.dur));
    const share = cubicInOut(pHi) - cubicInOut(pLo);
    const span = pHi - pLo;
    // The 0.9 and 0.5 spans allow for the cinematic arc's shallow pull-back, which is not part of the straight travel.
    return { zoom: 0.02 + 1.5 * (seg.zoomTravel * share + 0.9 * span), pivot: 25 + 1.5 * seg.pivotTravel * (share + 0.5 * span) };
  };
  return (i) => {
    const tw = frames[i].tw || frames[i - 1].tw;
    if (!tw) return null;
    const own = allowanceFor(i, segments.get(keyOf(tw)));
    const before = frames[i - 1].tw;
    if (!before || keyOf(before) === keyOf(tw)) return own;
    // One tween landed and the next began between these two samples (a late frame under load), so the step carries the
    // first one's remaining travel as well as the second one's start.
    const landed = allowanceFor(i, segments.get(keyOf(before)));
    return { zoom: landed.zoom + own.zoom, pivot: landed.pivot + own.pivot };
  };
}

/**
 * No sampled quantity jumps between two frames. The perspective distance may only move as fast as the basis ease
 * (a smootherstep of the swing the trace shows, over at least 400 ms), stretched by the longer of this frame's and
 * the previous one's time; with a margin that still catches a 4% step at ordinary frame times. Outside a camera tween
 * the camera does not move, so the pivot, zoom and marker only follow the turn; inside one, each moves at most as the
 * tween's own ease allows.
 */
function expectNoBasisStep(frames) {
  const hop = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const perspectives = frames.map((f) => f.perspective).filter(Boolean);
  const range = perspectives.length ? Math.max(...perspectives) / Math.min(...perspectives) - 1 : 0;
  const userAllowance = tweenAllowances(frames, (f) => f.user);
  const pivotAllowance = tweenAllowances(frames, (f) => f.pivot || f.user);
  for (let i = 1; i < frames.length; i += 1) {
    const gap = Math.max(1, frames[i].t - frames[i - 1].t);
    const gapEff = Math.max(gap, i > 1 ? frames[i - 1].t - frames[i - 2].t : 0);
    const prev = frames[i - 1];
    const f = frames[i];
    if (f.perspective && prev.perspective) expect(Math.abs(f.perspective / prev.perspective - 1), "the tilt's perspective glides").toBeLessThan(0.01 + (1.3 * range * 1.875 * gapEff) / 400);
    const user = userAllowance(i);
    if (user) {
      expect(Math.abs(Math.log(f.scale / prev.scale)), "the zoom stays within the tween's own ease").toBeLessThan(user.zoom);
      expect(hop(f.user, prev.user), "the You marker stays within the tween's own ease").toBeLessThan(user.pivot);
      if (f.pivot && prev.pivot) expect(hop(f.pivot, prev.pivot), "the ground pivot stays within the tween's own ease").toBeLessThan(pivotAllowance(i).pivot);
      continue;
    }
    expect(Math.abs(f.scale / prev.scale - 1), "the zoom glides").toBeLessThan(Math.max(0.03, 0.002 * gap));
    expect(hop(f.user, prev.user), "the You marker glides").toBeLessThan(Math.max(30, 0.3 * gap));
    if (f.pivot && prev.pivot) expect(hop(f.pivot, prev.pivot), "the ground pivot glides").toBeLessThan(Math.max(30, 0.3 * gap));
  }
}

/**
 * The camera only ever moves by an eased tween here, so: (1) a frame that moves the zoom or the You marker by more
 * than a sliver while no tween was running (this frame or the one before, which carries its landing step) is a snap;
 * (2) no tween frame moves further than that tween's own ease (its travel and clock) allows. Judging frame against neighbouring frames instead flags a frame that merely came late
 * under load, since a tween's step is proportional to the time the frame took.
 */
function expectNoSnap(frames) {
  const gapOf = (i) => Math.max(1, frames[i].t - frames[i - 1].t, i > 1 ? frames[i - 1].t - frames[i - 2].t : 0);
  const step = (i) => Math.abs(frames[i].scale / frames[i - 1].scale - 1);
  const hop = (k) => Math.hypot(frames[k].origin.x - frames[k - 1].origin.x, frames[k].origin.y - frames[k - 1].origin.y);
  const allowance = tweenAllowances(frames, (f) => f.origin);
  for (let i = 1; i < frames.length; i += 1) {
    const tween = allowance(i);
    if (tween) {
      expect(Math.abs(Math.log(frames[i].scale / frames[i - 1].scale)), "a tween frame zooms no further than the tween's own ease allows").toBeLessThan(tween.zoom);
      expect(hop(i), "a tween frame moves the pivot no further than the tween's own ease allows").toBeLessThan(tween.pivot);
    } else {
      const gap = gapOf(i);
      expect(step(i), "the zoom is never snapped").toBeLessThan(Math.max(0.03, 0.002 * gap));
      expect(hop(i), "the You marker's pivot is never snapped").toBeLessThan(Math.max(30, 0.3 * gap));
    }
  }
}

/** Keeps sampling for a second and a bit after the move (by the clock, not by frames: a busy page draws fewer of them). */
async function sampleStillFor(page, ms = 1200) {
  await page.evaluate((m) => { window.__stillFrom = performance.now(); window.__stillMs = m; }, ms);
  await page.waitForFunction(() => performance.now() - window.__stillFrom > window.__stillMs, null, { polling: "raf", timeout: 15000 });
}

/**
 * Once the camera and the turn have stopped, the drawn basis has stopped too: the You marker and the destination sit
 * where they will stay (the perspective distance must not keep easing after the move it accompanies has landed).
 */
function expectStableOnceStill(frames, label) {
  let lastMoving = -1;
  frames.forEach((f, i) => { if (f.tween || f.easing) lastMoving = i; });
  expect(lastMoving, `${label}: there was a move`).toBeGreaterThanOrEqual(0);
  const final = frames[frames.length - 1];
  expect(final.t - frames[lastMoving].t, `${label}: sampled well past the end of the move`).toBeGreaterThan(500);
  for (let i = lastMoving + 3; i < frames.length; i += 1) {
    if (frames[i].perspective && final.perspective) expect(Math.abs(frames[i].perspective / final.perspective - 1), `${label}: the tilt's perspective has stopped`).toBeLessThan(0.005);
    if (!frames[i].dest || !final.dest) continue;
    expect(Math.hypot(frames[i].user.x - final.user.x, frames[i].user.y - final.user.y), `${label}: the You marker has stopped`).toBeLessThan(2);
    expect(Math.hypot(frames[i].dest.x - final.dest.x, frames[i].dest.y - final.dest.y), `${label}: the destination has stopped`).toBeLessThan(2);
  }
}

/**
 * Selected place, heading lost: besides the rotation, the camera basis the heading fed (the tilt's perspective
 * distance, the focus anchor, the pivot) must ease with it. Samples the drawn positions of the You marker and
 * the destination, the tilt's ground pivot, its perspective distance and the zoom each frame.
 */
for (const [where, beta] of [["ahead", 25], ["ahead", 85], ["behind", 25], ["behind", 85]]) {
  test(`with a place selected ${where} of you at a ${beta} degree phone pitch in 3D, losing the heading moves the camera in one continuous ease, with no single-frame step`, async ({ page }) => {
    await setup(page, "/nearby");
    await enter3d(page, { heading: 70 });
    await page.evaluate((b) => { state.tiltBetaTarget = b; state.tiltBetaSmoothed = b; requestDraw(); }, beta);
    await page.evaluate(() => { ensureRoutingGraph(); });
    await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
    await selectPlace(page);
    await waitForUiToSettle(page);
    await waitForCameraStill(page);
    // Turn to face the destination (or away from it), then let the camera settle on that framing.
    await page.evaluate((behind) => {
      const o = state.userLocation.point;
      const t = selectedCompassTarget().point;
      const bearing = (Math.atan2(t.x - o.x, -(t.y - o.y)) * 180) / Math.PI;
      const h = (bearing + (behind ? 180 : 0) + 360) % 360;
      state.compassHeadingTarget = h;
      state.compassHeading = h;
      state.renderedNavigationHeading = h;
      state.headingUpEntryAnim = null;
      alignHeadingUpNavigationViewport({ force: true, animate: false });
      requestDraw();
    }, where === "behind");
    await waitForUiToSettle(page);
    await waitForCameraStill(page);
    await startBasisTrace(page);
    await loseHeading(page);
    await backToNorthUp(page);
    await waitForFrames(page, 6);
    await waitForUiToSettle(page);
    await waitForCameraStill(page);
    await sampleStillFor(page);
    const frames = await stopBasisTrace(page);
    expect(frames.filter((f) => f.easing).length, "the map eased out over several frames").toBeGreaterThan(3);
    expectNoBasisStep(frames);
    expectStableOnceStill(frames, "exit");
  });
}

test("with a place selected in 3D, the heading returning mid-way through the ease back to north-up carries the camera on with no single-frame step", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 70 });
  await page.evaluate((b) => { state.tiltBetaTarget = b; state.tiltBetaSmoothed = b; requestDraw(); }, 25);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await startBasisTrace(page);
  const returned = await armInPage(page, [
    () => state.headingUpEntryAnim != null && state.headingUpEntryAnim.exit && state.renderedNavigationHeading < 50,
    [compassCalibrates, 70],
  ]);
  await loseHeading(page);
  await returned();
  await landedHeading(page);
  await waitForFrames(page, 6);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await sampleStillFor(page);
  const frames = await stopBasisTrace(page);
  expect(frames.filter((f) => f.easing).length, "the map eased over several frames").toBeGreaterThan(5);
  expectNoBasisStep(frames);
  expectStableOnceStill(frames, "heading back mid-exit");
});

/** Once, this share of the way through the move, a frame callback busy-waits 200 ms, so those queued behind it run long after their timestamp. */
function stallDuringMove(page, share) {
  return page.evaluate((at) => {
    window.__moveStalled = false;
    const stall = () => {
      const [start, duration] = state.viewportAnimationTo
        ? [state.viewportAnimationStartTime, state.viewportAnimationDuration]
        : [state.headingUpEntryAnim?.startTime, state.headingUpEntryAnim?.duration];
      if (start != null && performance.now() - start >= at * duration) {
        const until = performance.now() + 200;
        while (performance.now() < until);
        window.__moveStalled = true;
        return;
      }
      requestAnimationFrame(stall);
    };
    requestAnimationFrame(stall);
  }, share);
}

for (const [idleMs, firstHeading, stallShare] of [[0, 130], [1500, 130], [0, 8], [0, 130, 0.45]]) {
test(`with a place selected and the phone already tilted${idleMs ? ` and the map idle for ${idleMs} ms` : ""}${firstHeading < 20 ? ", and a short first turn" : ""}${stallShare ? ", on a machine that stalls mid-move" : ""}, the first compass heading carries the camera basis in with no single-frame step`, async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await page.evaluate((b) => { state.tiltBetaTarget = b; state.tiltBetaSmoothed = b; requestDraw(); }, 25);
  await goNorthUp(page);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  if (idleMs) {
    await page.evaluate((ms) => { window.__idleFrom = performance.now(); window.__idleMs = ms; }, idleMs);
    await page.waitForFunction(() => performance.now() - window.__idleFrom > window.__idleMs, null, { polling: "raf", timeout: 10000 });
  }
  if (stallShare) await stallDuringMove(page, stallShare); // before the trace, so its sample runs after the stall
  await startBasisTrace(page);
  await page.evaluate(() => { window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50); });
  await trustHeading(page, firstHeading);
  await landedHeading(page);
  await waitForFrames(page, 6);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await sampleStillFor(page);
  const frames = await stopBasisTrace(page);
  if (stallShare) expect(await page.evaluate(() => window.__moveStalled), "the machine stalled mid-move").toBe(true);
  expect(frames.filter((f) => f.easing).length, "the map eased in over several frames").toBeGreaterThan(5);
  expectNoBasisStep(frames);
  expectStableOnceStill(frames, "entry");
});
}

test("selecting a place with the heading live in 3D leaves the marker and the destination still once the camera has landed", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 70 });
  await page.evaluate((b) => { state.tiltBetaTarget = b; state.tiltBetaSmoothed = b; requestDraw(); }, 25);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await waitForUiToSettle(page);
  await startBasisTrace(page);
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await sampleStillFor(page);
  const frames = await stopBasisTrace(page);
  expect(frames.filter((f) => f.tween).length, "the camera tweened to the place").toBeGreaterThan(3);
  expectStableOnceStill(frames, "selection");
});

test("a short turn back to north-up with a place selected leaves the marker and the destination still as soon as the turn has landed", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 12 });
  await page.evaluate((b) => { state.tiltBetaTarget = b; state.tiltBetaSmoothed = b; requestDraw(); }, 25);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await startBasisTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await sampleStillFor(page);
  const frames = await stopBasisTrace(page);
  expectNoBasisStep(frames);
  expectStableOnceStill(frames, "short exit");
});

test("a compass turn during the entry ease is followed and the ease lands on the live heading without a final step", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await startTrace(page);
  // The user keeps turning while the map is still easing in: the compass filter carries the live heading on.
  const turned = await armInPage(page, [
    () => state.headingUpEntryAnim != null && performance.now() - state.headingUpEntryAnim.startTime >= 250,
    [() => { state.compassHeadingTarget = 130; state.compassLastEventAt = performance.now(); }],
  ]);
  await trustHeading(page, 100);
  await turned();
  await landedHeading(page);
  await waitForFrames(page, 4);
  const { frames } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "turning mid-ease");
  const drawn = frames.filter((f) => Number.isFinite(f.heading));
  const landedAt = drawn.findIndex((f) => !f.easing);
  expect(landedAt, "the ease ended").toBeGreaterThan(0);
  // From the frame the ease ends the drawn heading is the live one, as of the draw: it did not land on a stale
  // target and then step. The compass filter (startCompassSmoothing) and the draw (requestDraw) are each one
  // requestAnimationFrame chain, so each runs once per frame and the live heading moves at most one tick between
  // a draw and the trace's sample of it: the drawn heading is the live heading of this sample or of the one
  // before. (Measured over 214 post-landing samples in 50 runs at --workers=2 on 2 CPUs: 126 matched this sample, 88 the one before, none older.)
  const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  for (let i = landedAt; i < drawn.length; i += 1) {
    const matches = angle(drawn[i].heading, drawn[i].live) < 0.05 || angle(drawn[i].heading, drawn[i - 1].live) < 0.05;
    expect(matches, `drawn heading is the live heading once landed (${drawn[i].heading.toFixed(2)}, live ${drawn[i].live.toFixed(2)})`).toBe(true);
  }
  // The ease is driven by the clock, not by frames, so a slow frame near the end legitimately lands the part of
  // the turn the clock says is left (a fixed degrees-per-millisecond rate does not model that). What the landing
  // frame must not do is add a step on top: it covers at most the distance the smootherstep curve had left
  // after the last time that is certain to precede the previous frame's draw (the sample three back: a sample
  // may be taken before its frame's draw, so it can still show the draw of the frame before), plus the
  // live heading's own motion over the frame.
  const easeAt = (p) => p * p * p * (p * (p * 6 - 15) + 10);
  const anim = drawn[landedAt - 1].ease;
  expect(landedAt, "the map eased through several frames before landing").toBeGreaterThanOrEqual(3);
  expect(drawn[landedAt - 1].t - anim.startTime, "the ease ran for most of its duration before landing").toBeGreaterThan(0.5 * anim.duration);
  const certainlyBefore = drawn[Math.max(0, landedAt - 3)].t;
  const progress = Math.min(1, Math.max(0, (certainlyBefore - anim.startTime) / anim.duration));
  const turn = Math.abs(((drawn[landedAt].heading - anim.from + 540) % 360) - 180);
  const step = Math.abs(((drawn[landedAt].heading - drawn[landedAt - 1].heading + 540) % 360) - 180);
  expect(step, "no step as the ease ends beyond what the ease had left").toBeLessThan(turn * (1 - easeAt(progress)) + 1.5);
});

test("with a place selected before the first heading, the first heading turns the map and moves the camera as one eased move", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await page.evaluate(() => { ensureRoutingGraph(); });
  // The real route is known before the selection (as in the live-compass selection test), so its late arrival
  // is not a second camera move.
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  expect(await page.evaluate(() => state.renderedNavigationHeading), "no heading drawn yet").toBeNull();
  await startTrace(page);
  await trustHeading(page, 130);
  await landedHeading(page);
  await waitForFrames(page, 4);
  await waitForCameraStill(page);
  const { frames, moves } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "selected first heading");
  expect(new Set(shown.map((h) => Math.round(h))).size, "it passes through several intermediate headings").toBeGreaterThan(5);
  expect(Math.abs(shown[shown.length - 1] - 130), "lands on the live heading").toBeLessThan(1);
  expect(moves, "at most one camera move").toBeLessThanOrEqual(1);
  expectNoSnap(frames);
});

test("a first heading arriving while the selection's camera move is still running turns the map and refits without a zoom or pivot jump", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await startTrace(page);
  // The compass calibrates while the selection's tween is in flight.
  const calibrated = await armInPage(page, [selectionMoveInFlight, [compassCalibrates, 130]]);
  await selectPlace(page);
  await calibrated();
  await landedHeading(page);
  await waitForFrames(page, 4);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const { frames, moves } = await stopTrace(page);
  const shown = expectSmoothTurn(frames, "heading during the selection move");
  expect(Math.abs(shown[shown.length - 1] - 130), "lands on the live heading").toBeLessThan(1);
  expect(moves, "the selection move and one refit at most").toBeLessThanOrEqual(2);
  expectNoSnap(frames);
});

/** In the page, during a camera move: holds the compass loop off the fit and lets the sensor go quiet as the move lands. */
function quietOnceMoveLands() {
  state.compassViewportAlignmentAt = Infinity;
  const quietOnceLanded = () => {
    if (state.viewportAnimationTo != null) { requestAnimationFrame(quietOnceLanded); return; }
    clearInterval(window.__keepCompassFresh);
    state.compassLastEventAt = performance.now() - 60000;
    state.compassViewportAlignmentAt = performance.now() + 5000;
  };
  // Asked for in a later task, so it queues behind the move's own next frame and sees the landing in the frame it happens.
  setTimeout(() => requestAnimationFrame(quietOnceLanded), 0);
}

test("the sensor going quiet as the selection's camera move lands still fits the map to the heading in one eased move, with no zoom or pivot jump", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await startTrace(page);
  // The compass calibrates mid-move; the loop is held off the fit (as a slow sensor leaves it) until the move
  // lands, and the sensor goes quiet in that same frame, so the loop's settle call is the first align after it.
  const calibrated = await armInPage(page, [selectionMoveInFlight, [quietOnceMoveLands], [compassCalibrates, 130]]);
  await selectPlace(page);
  await calibrated();
  await landedHeading(page);
  await page.waitForFunction(() => state.compassLastEventAt < performance.now() - 30000, null, { polling: "raf", timeout: 10000 });
  await waitForFrames(page, 8);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const { frames } = await stopTrace(page);
  expect(await page.evaluate(() => state.headingUpEntryFitPending), "the pending fit was used").toBe(false);
  expectNoSnap(frames);
  expectSame(await view(page), await directFraming(page), "lands on the direct selected framing");
});

test("with reduced motion the first compass heading shows the map at that heading with no spin", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setup(page, "/nearby");
  await enter3d(page);
  await goNorthUp(page);
  await startTrace(page);
  await trustHeading(page, 130);
  await landedHeading(page);
  await waitForFrames(page, 6);
  const { frames } = await stopTrace(page);
  const shown = frames.map((f) => f.heading).filter((h) => Number.isFinite(h));
  expect(shown.length, "the map was drawn at a heading").toBeGreaterThan(0);
  for (const h of shown) expect(Math.abs(h - 130), "never turns through other headings").toBeLessThan(1);
});

test("a later compass arrival turns the map in and moves the camera at most once, landing on the Nearby framing", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page);
  await page.evaluate(() => {
    state.compassHeadingTarget = NaN;
    state.compassHeading = NaN;
    state.renderedNavigationHeading = null;
  });
  await waitForUiToSettle(page);
  await startTrace(page);
  await page.evaluate(() => {
    state.compassHeadingTarget = 130;
    state.compassHeading = 130;
    state.compassLastEventAt = performance.now();
    startCompassSmoothing();
    requestDraw();
  });
  await waitForFrames(page, 10);
  await waitForCameraStill(page);
  const { moves } = await stopTrace(page);
  expect(moves, "at most one camera move").toBeLessThanOrEqual(1);
  const landed = await view(page);
  expectSame(landed, await directFraming(page), "lands on the direct Nearby framing");
});

test("selecting a place with the compass live is one camera move that lands on the direct framing", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 70 });
  await page.evaluate(() => { ensureRoutingGraph(); });
  // The real route is known before the selection, as it is for any later selection in a session.
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await startTrace(page);
  await selectPlace(page);
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const { moves } = await stopTrace(page);
  expect(moves, "one camera move for the selection").toBeLessThanOrEqual(1);
  const landed = await view(page);
  expectSame(landed, await directFraming(page), "lands on the direct selected framing");
});

test("resizing the window in 3D refits in one eased move and does not fall back to the whole-forest fit", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await startTrace(page);
  await page.setViewportSize({ width: 1000, height: 640 });
  await waitForFrames(page, 4);
  await waitForCameraStill(page);
  const { frames, moves } = await stopTrace(page);
  expect(moves, "one eased move to the new size").toBe(1);
  expect(await page.evaluate(() => state.viewportAnimationTo != null), "no animation running").toBe(false);
  const landed = await view(page);
  const base = await page.evaluate(() => state.baseFitScale);
  expect(landed.scale, "not the whole-forest fit").toBeGreaterThan(base * 1.5);
  expectSame(landed, await directFraming(page), "matches the framing fitted directly at the new size");
  expect(frames.length).toBeGreaterThan(0);
});

test("resizing with a place selected in 3D refits in one eased move", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await selectPlace(page);
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  await startTrace(page);
  await page.setViewportSize({ width: 1000, height: 640 });
  await waitForFrames(page, 4);
  await waitForCameraStill(page);
  const { moves } = await stopTrace(page);
  expect(moves, "one eased move to the new size").toBe(1);
  expect(await page.evaluate(() => state.viewportAnimationTo != null), "no animation running").toBe(false);
  const landed = await view(page);
  expectSame(landed, await directFraming(page), "matches the framing fitted directly at the new size");
});

test("a GPS fix arriving mid-move neither restarts nor snaps the move, and the camera lands on the right framing", async ({ page, context }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await waitForUiToSettle(page);
  const target = await directFraming(page);
  await useMoveClock(page);
  await startHeldMove(page, target);
  await startTrace(page);
  await runMoveFrames(page, 12);
  const flightBefore = await page.evaluate(() => state.viewportAnimationTo);
  await deliverFix(page, context, 0.0004);
  await runMoveFrames(page, 3);
  const flightAfter = await page.evaluate(() => state.viewportAnimationTo);
  expect(flightAfter, "the move was still in flight when the fix landed").not.toBeNull();
  expect(flightAfter, "the fix does not restart the move").toEqual(flightBefore);
  await releaseMove(page);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const { frames, moves } = await stopTrace(page);
  expect(moves, "exactly one follow-up ease once the first has landed").toBe(1);
  // No snap: the scale never steps by more than a fifth of the whole travel in one frame (a 1200 ms cubic ease peaks near 0.0025 of the travel per ms, so a frame that came late carries more).
  // The zoom is geometric, so the travel and its steps are measured in log scale.
  const travel = Math.abs(Math.log(1 / 0.6));
  for (let i = 1; i < frames.length; i += 1) {
    // The tween ticks on its own frame callback, which may run after the sampler's in the same frame, so the sample
    // can trail it by a frame: the time a step spans is the longer of this frame's and the previous one's.
    const gap = Math.max(frames[i].t - frames[i - 1].t, i > 1 ? frames[i - 1].t - frames[i - 2].t : 0);
    expect(Math.abs(Math.log(frames[i].scale / frames[i - 1].scale)), "no per-frame snap").toBeLessThan(travel * Math.max(0.2, 0.004 * gap));
  }
  expectSame(await view(page), await directFraming(page), "lands on the framing reached without the interruption");
});

test("in 3D, after a GPS glide that lands during a camera move, the camera matches a forced fit on the final position", async ({ page, context }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await waitForUiToSettle(page);
  const target = await directFraming(page);
  await useMoveClock(page);
  await startHeldMove(page, target);
  await runMoveFrames(page, 12);
  // About 12 m due north, delivered while the move is in flight.
  await deliverFix(page, context, 0.00011);
  expect(await page.evaluate(() => state.viewportAnimationTo != null), "the move was still in flight when the fix landed").toBe(true);
  await releaseMove(page);
  await page.waitForFunction((lat) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - lat) < 1e-7
    && state.locationGlide == null && state.viewportAnimationTo == null
    && Math.abs(state.userLocation.latitude - lat) < 1e-6, FOREST_LOCATION.latitude + 0.00011, { timeout: 15000 });
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const landed = await view(page);
  const fitted = await directFraming(page);
  expect(Math.abs(landed.ty - fitted.ty), "ty matches a forced fit").toBeLessThan(1);
  expect(Math.abs(landed.tx - fitted.tx), "tx matches a forced fit").toBeLessThan(1);
  expect(Math.abs(landed.scale - fitted.scale) / fitted.scale, "scale matches a forced fit").toBeLessThan(0.005);
});

test("a GPS fix mid-move then Settings opening before the move lands leaves the map still under Settings", async ({ page, context }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await waitForUiToSettle(page);
  const target = await directFraming(page);
  await useMoveClock(page);
  await startHeldMove(page, target);
  await runMoveFrames(page, 8);
  const fixBefore = await page.evaluate(() => state.userLocation.latitude);
  await deliverFix(page, context, 0.0004);
  await runMoveFrames(page, 3);
  expect(await page.evaluate(() => state.userLocation.latitude), "the walker has moved").not.toBe(fixBefore);
  expect(await page.evaluate(() => state.viewportAnimationTo != null), "the move is still in flight as Settings opens").toBe(true);
  await page.evaluate(() => { state.selected = { type: "settings" }; });
  await releaseMove(page);
  await waitForCameraStill(page);
  const landed = await view(page);
  await startTrace(page);
  await waitForFrames(page, 40);
  const { moves } = await stopTrace(page);
  expect(moves, "no follow-up move under Settings").toBe(0);
  expectSame(await view(page), landed, "map holds under Settings");
  expectSame(landed, target, "the first move still landed on its own target");
});

test("resizing while Report is open leaves the camera still", async ({ page }) => {
  await setup(page, "/nearby");
  await enter3d(page, { heading: 20 });
  await page.click("#reportToggle");
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const before = await view(page);
  await startTrace(page);
  await page.setViewportSize({ width: 1000, height: 640 });
  await waitForFrames(page, 20);
  const { moves } = await stopTrace(page);
  expect(moves, "no move").toBe(0);
  expectSame(await view(page), before, "camera holds under Report");
});

// The heading chrome follows the ease back to north-up (#944): the compass arrow, the Nearby list arrows and the
// radar cone turn and fade with the map instead of snapping to their north-up look when the heading is lost.

/** A flat heading-up map at `heading`, on Nearby (a place selected when `selected`). */
async function flatHeadingUp(page, { heading = 130, selected = false } = {}) {
  await setup(page, "/nearby");
  await page.evaluate((h) => {
    state.map3dEnabled = false;
    state.compassHeadingTarget = h;
    state.compassHeading = h;
    state.renderedNavigationHeading = h;
    state.headingUpEntryAnim = null;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
    startCompassSmoothing();
    requestDraw();
  }, heading);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "flat map").toBe(false);
  if (selected) await selectPlace(page);
  await waitForUiToSettle(page);
}

/** Samples, once per frame, the drawn heading, the chrome arrows' rotation and the radar cone as it was painted. */
async function startChromeTrace(page) {
  await page.evaluate(() => {
    window.__chrome = [];
    window.__chromeRow = null;
    window.__cone = null;
    window.__cone3d = null;
    if (!window.__coneHooked) {
      window.__coneHooked = true;
      const proto = CanvasRenderingContext2D.prototype;
      const arc = proto.arc;
      const stroke = proto.stroke;
      let lastArc = null;
      proto.arc = function (...args) { lastArc = args; return arc.apply(this, args); };
      // The tilted cone is a projected path filled with a gradient: its bearing is the apex to its middle point.
      const moveTo = proto.moveTo;
      const lineTo = proto.lineTo;
      const fill = proto.fill;
      const beginPath = proto.beginPath;
      let path = [];
      proto.beginPath = function (...args) { path = []; return beginPath.apply(this, args); };
      proto.moveTo = function (x, y) { path.push({ x, y }); return moveTo.call(this, x, y); };
      proto.lineTo = function (x, y) { path.push({ x, y }); return lineTo.call(this, x, y); };
      proto.fill = function (...args) {
        if (typeof this.fillStyle === "object" && path.length === 30) {
          const apex = path[0];
          const tip = path[1 + Math.floor((path.length - 2) / 2)];
          window.__cone3d = { at: performance.now(), alpha: this.globalAlpha, bearing: Math.atan2(tip.x - apex.x, -(tip.y - apex.y)) * 180 / Math.PI };
        }
        return fill.apply(this, args);
      };
      proto.stroke = function (...args) {
        // The cone: a 48 degree outer arc with the strongest of the three blue bands.
        if (lastArc && Math.abs((lastArc[4] - lastArc[3]) * 180 / Math.PI - 48) < 0.01
            && Math.abs(parseFloat(String(this.strokeStyle).split(",")[3]) - 0.58) < 0.001) {
          window.__cone = { at: performance.now(), live: state.compassHeading, rh: state.renderedNavigationHeading, alpha: this.globalAlpha, start: lastArc[3] * 180 / Math.PI };
        }
        return stroke.apply(this, args);
      };
    }
    const angleOf = (el) => {
      if (!el || el.hidden) return null;
      const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || "");
      return m ? Number(m[1]) : null;
    };
    const sample = () => {
      // One row's arrow, followed by its place: the list can re-order when the heading changes.
      if (!window.__chromeRow) {
        const first = document.querySelector("#inspectorBody .nearest-arrow[data-item-lat]:not([hidden])");
        if (first) window.__chromeRow = `[data-item-lat="${first.dataset.itemLat}"][data-item-lon="${first.dataset.itemLon}"]`;
      }
      const list = window.__chromeRow ? document.querySelector(`#inspectorBody .nearest-arrow${window.__chromeRow}`) : null;
      window.__chrome.push({
        t: performance.now(),
        heading: state.renderedNavigationHeading,
        live: state.compassHeading,
        easing: state.headingUpEntryAnim != null,
        animMs: state.headingUpEntryAnim ? state.headingUpEntryAnim.duration : null,
        compass: angleOf(els.compassArrow),
        list: angleOf(list),
        cone: window.__cone,
        cone3d: window.__cone3d,
      });
      window.__cone = null;
      window.__cone3d = null;
      window.__chromeRaf = requestAnimationFrame(sample);
    };
    sample();
  });
}

const stopChromeTrace = (page) => page.evaluate(() => {
  cancelAnimationFrame(window.__chromeRaf);
  return window.__chrome;
});


/** The arrow stays on the same bearing relative to the drawn map: angle + drawn heading is the north-up bearing. */
function expectArrowFollowsMap(frames, key, label) {
  const eased = frames.filter((f) => f.easing && Number.isFinite(f.heading) && f[key] != null);
  expect(eased.length, `${label}: sampled while the map eases`).toBeGreaterThan(5);
  const landed = frames.filter((f) => !f.easing && f.live == null && f[key] != null).pop();
  expect(landed, `${label}: sampled after landing`).toBeTruthy();
  for (const f of eased) {
    expect(Math.abs(wrap180(f[key] + f.heading - landed[key])), `${label}: turns with the map (arrow ${f[key].toFixed(1)}, map ${f.heading.toFixed(1)})`).toBeLessThan(1.5);
  }
  // No step beyond what the map itself turned between the same two frames (a starved frame moves the map a long
  // way too; the arrow must move exactly as far, never ahead of it).
  const turning = frames.filter((f) => f[key] != null && (f.easing || f.live == null));
  const mapAt = (f) => (Number.isFinite(f.heading) ? f.heading : 0);
  for (let i = 1; i < turning.length; i += 1) {
    expect(Math.abs(wrap180(turning[i][key] - turning[i - 1][key])), `${label}: no step between frames`)
      .toBeLessThanOrEqual(Math.abs(wrap180(mapAt(turning[i]) - mapAt(turning[i - 1]))) + 1.5);
  }
  expect(Math.abs(wrap180(landed[key] - (frames.filter((f) => f[key] != null).pop())[key])), `${label}: lands exactly`).toBeLessThan(0.01);
  return landed[key];
}

test("when the heading is lost the Nearby list arrows turn with the map back to north-up instead of snapping", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page);
  await startChromeTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  const northUp = expectArrowFollowsMap(frames, "list", "list arrow");
  const before = frames.find((f) => f.list != null);
  expect(Math.abs(wrap180(northUp - before.list)), "the arrow does turn between the heading and north-up").toBeGreaterThan(10);
});

test("when the heading is lost the selected place's compass arrow turns with the map back to north-up instead of snapping", async ({ page }) => {
  await flatHeadingUp(page, { selected: true });
  await useDrawClock(page);
  await startChromeTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  expectArrowFollowsMap(frames, "compass", "compass arrow");
});

test("when the heading is lost the radar cone fades out with the map's turn instead of vanishing on the first frame", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page);
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  expect(frames.some((f) => f.live != null && f.cone), "the cone is painted while the heading is live").toBe(true);
  const eased = frames.filter((f) => f.easing && Number.isFinite(f.heading));
  expect(eased.length, "sampled while the map eases").toBeGreaterThan(5);
  const cones = eased.filter((f) => f.cone && f.cone.alpha > 0.001);
  expect(cones.length, "the cone is still painted through most of the ease").toBeGreaterThan(eased.length * 0.6);
  expect(eased[1].cone.alpha, "still nearly full strength on the first frames after the loss").toBeGreaterThan(0.9);
  for (let i = 1; i < cones.length; i += 1) {
    expect(cones[i].cone.alpha, "it only fades").toBeLessThanOrEqual(cones[i - 1].cone.alpha + 0.001);
    // The cone keeps pointing along the bearing it faced, so on the turning map it turns with it.
    expect(Math.abs(wrap180(cones[i].cone.start + 24 + 90 + cones[i].heading - (cones[0].cone.start + 24 + 90 + cones[0].heading))), "it turns with the map").toBeLessThan(1.5);
  }
  expect(frames[frames.length - 1].cone, "gone once the map is north-up").toBeNull();
});

test("with reduced motion losing the heading snaps the arrows and the radar cone, with no ease", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await flatHeadingUp(page, { selected: false });
  await startChromeTrace(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  // The trace reads a cone once per frame, so a cone painted just before the loss can be read by the first frame
  // after it. A cone stamped with a live heading when it was painted is not a cone painted after the loss.
  const lost = frames.filter((f) => f.live == null);
  expect(lost.length).toBeGreaterThan(0);
  const paintedAfterLoss = lost.filter((f, i) => !(i === 0 && f.cone && f.cone.live != null));
  // The failure message carries every frame's list-arrow value (V live, L lost), so a CI failure shows where the arrow was.
  const listValues = JSON.stringify(frames.map((f) => [f.live == null ? "L" : "V", f.list == null ? null : Math.round(f.list)]));
  expect(new Set(lost.filter((f) => f.list != null).map((f) => Math.round(f.list))).size, `the list arrow is only ever north-up (frames ${listValues})`).toBe(1);
  expect(paintedAfterLoss.every((f) => f.cone == null), "no cone fades out").toBe(true);
});

test("with reduced motion the Nearby list arrows point north-up the moment the heading is lost", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await flatHeadingUp(page);
  // Read in the same task as the loss, so no later list redraw or GPS fix can turn the arrows for it.
  const offBy = await page.evaluate(() => {
    const arrows = [...document.querySelectorAll("#inspectorBody .nearest-arrow[data-item-lat]")];
    clearInterval(window.__keepCompassFresh);
    const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
    state.compassLastEventAt = staleAt;
    state.orientationLastEventAt = staleAt;
    state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };
    recoverStalledCompass();
    const { latitude, longitude } = state.userLocation;
    return arrows.map((arrow) => {
      const drawn = Number(/rotate\((-?[\d.]+)deg\)/.exec(arrow.style.transform)[1]);
      const bearing = bearingDegrees(latitude, longitude, Number(arrow.dataset.itemLat), Number(arrow.dataset.itemLon));
      return Math.abs(shortestCompassDelta(drawn, bearing));
    });
  });
  expect(offBy.length).toBeGreaterThan(0);
  expect(Math.max(...offBy), "degrees away from north-up").toBeLessThan(0.5);
});

for (const selected of [false, true]) {
  const which = selected ? "the selected place's compass arrow points" : "the Nearby list arrows point";
  test(`with reduced motion in 3D ${which} north-up the moment the heading is lost`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, "/nearby");
    await enter3d(page, { heading: 130 });
    if (selected) await selectPlace(page);
    await waitForUiToSettle(page);
    // Read in the same task as the loss, so no later redraw can finish turning the arrows for it.
    const offBy = await page.evaluate((isSelected) => {
      clearInterval(window.__keepCompassFresh);
      const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
      state.compassLastEventAt = staleAt;
      state.orientationLastEventAt = staleAt;
      state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };
      recoverStalledCompass();
      const spin = (transform) => Number(/rotate\((-?[\d.]+)deg\)/.exec(transform)[1]);
      const { latitude, longitude } = state.userLocation;
      const target = isSelected ? selectedCompassTarget() : null;
      const arrows = isSelected
        ? [{ el: document.querySelector(".title-compass-arrow"), lat: target.latitude, lon: target.longitude, point: target.point }]
        : [...document.querySelectorAll("#inspectorBody .nearest-arrow[data-item-lat]")].map((el) => {
          const lat = Number(el.dataset.itemLat);
          const lon = Number(el.dataset.itemLon);
          return { el, lat, lon, point: projectLonLat(lon, lat) };
        });
      return arrows.map(({ el, lat, lon, point }) => {
        const northUp = directionArrowAngleForWorldPoint(point, bearingDegrees(latitude, longitude, lat, lon));
        return Math.abs(shortestCompassDelta(spin(el.style.transform), spin(directionArrowTransform(northUp))));
      });
    }, selected);
    expect(await page.evaluate(() => tiltActive()), "still tilted").toBe(true);
    expect(offBy.length).toBeGreaterThan(0);
    expect(Math.max(...offBy), "degrees away from north-up").toBeLessThan(0.5);
  });
}

test("a heading returning while the chrome eases back to north-up carries the arrows and the cone on without a step", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page, { fine: 32, fineFrom: 0.3 });
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  const returned = await armInPage(page, [losingHeadingBelow100, [compassCalibrates, 40]]);
  await loseHeading(page);
  await returned();
  await landedHeading(page);
  await waitForFrames(page, 4);
  const frames = await stopChromeTrace(page);
  const turning = frames.filter((f) => f.list != null && Number.isFinite(f.heading));
  for (let i = 1; i < turning.length; i += 1) {
    expect(Math.abs(wrap180(turning[i].list - turning[i - 1].list)), "the list arrow never steps ahead of the map")
      .toBeLessThanOrEqual(Math.abs(wrap180(turning[i].heading - turning[i - 1].heading)) + 1.5);
  }
  const cones = frames.filter((f) => f.cone);
  const swap = cones.findIndex((f, i) => i > 0 && f.live != null && cones[i - 1].live == null);
  expect(swap, "the cone was painted before and after the heading returned").toBeGreaterThan(0);
  expectAlphaSteps(cones.map((f) => ({ ...f, a: f.cone.alpha, at: f.cone.at })), "cone across the return");
  expect(cones[cones.length - 1].cone.alpha, "the cone is back at full strength").toBeGreaterThan(0.99);
});

/**
 * The cone's strength moves along the ease (smootherstep: at most 1.875 of its travel per ease length), so between
 * two samples it can change by at most that share of the whole 0..1, over the ease's own duration and the gap
 * between the frames (measured between the two paints, with two frames of slack). Never a step.
 */
function expectAlphaSteps(frames, label, slackMs = 32) {
  for (let i = 1; i < frames.length; i += 1) {
    const dur = frames[i].animMs || frames[i - 1].animMs;
    if (!dur) continue;
    const gap = frames[i].at - frames[i - 1].at + slackMs;
    expect(Math.abs(frames[i].a - frames[i - 1].a), `${label}: strength never steps (${frames[i - 1].a.toFixed(2)} to ${frames[i].a.toFixed(2)})`)
      .toBeLessThanOrEqual(1.875 * gap / dur + 0.02);
  }
}

/** A 3D map at `heading` with the tilted cone painted, the trace running, then the heading lost. */
async function tiltedChromeTrace(page, heading) {
  await setup(page, "/nearby");
  await enter3d(page, { heading });
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
}

test("in 3D losing the heading turns the radar cone with the map and fades it out, gone once north-up", async ({ page }) => {
  await tiltedChromeTrace(page, 130);
  await useDrawClock(page);
  await loseHeading(page);
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  expect(frames.some((f) => f.live != null && f.cone3d), "the tilted cone is painted while the heading is live").toBe(true);
  const eased = frames.filter((f) => f.easing && Number.isFinite(f.heading));
  expect(eased.length, "sampled while the map eases").toBeGreaterThan(5);
  expect(eased[1].cone3d.alpha, "nearly full strength on the first frames after the loss").toBeGreaterThan(0.9);
  const cones = eased.filter((f) => f.cone3d);
  expect(cones.length, "painted through most of the ease").toBeGreaterThan(eased.length * 0.6);
  for (let i = 1; i < cones.length; i += 1) {
    expect(cones[i].cone3d.alpha, "it only fades").toBeLessThanOrEqual(cones[i - 1].cone3d.alpha + 0.001);
    // Perspective can stretch a screen bearing, so allow twice the map's own turn between the same two frames.
    expect(Math.abs(wrap180(cones[i].cone3d.bearing - cones[i - 1].cone3d.bearing)), "no step ahead of the map's turn")
      .toBeLessThanOrEqual(2 * Math.abs(wrap180(cones[i].heading - cones[i - 1].heading)) + 3);
  }
  expect(Math.abs(wrap180(cones[0].cone3d.bearing)), "it starts pointing ahead").toBeLessThan(15);
  expect(Math.abs(wrap180(cones[cones.length - 1].cone3d.bearing)), "it has turned away with the map").toBeGreaterThan(30);
  expect(frames[frames.length - 1].cone3d, "gone once the map is north-up").toBeNull();
});

test("in 3D a heading returning mid-exit carries the radar cone on without a step", async ({ page }) => {
  await tiltedChromeTrace(page, 130);
  const returned = await armInPage(page, [losingHeadingBelow100, [compassCalibrates, 40]]);
  await loseHeading(page);
  await returned();
  await landedHeading(page);
  await waitForFrames(page, 4);
  const frames = await stopChromeTrace(page);
  const cones = frames.filter((f) => f.cone3d);
  const swap = cones.findIndex((f, i) => i > 0 && f.live != null && cones[i - 1].live == null);
  expect(swap, "painted before and after the return").toBeGreaterThan(0);
  expectAlphaSteps(cones.map((f) => ({ ...f, a: f.cone3d.alpha, at: f.cone3d.at })), "3D cone across the return");
  expect(Math.abs(wrap180(cones[swap].cone3d.bearing - cones[swap - 1].cone3d.bearing)), "bearing carries on across the return")
    .toBeLessThanOrEqual(2 * Math.abs(wrap180(cones[swap].heading - cones[swap - 1].heading)) + 3);
  expect(cones[cones.length - 1].cone3d.alpha, "back at full strength").toBeGreaterThan(0.99);
});

test("a heading returning within half a degree of the drawn one still brings the cone back without a step", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page, { fine: 16, fineFrom: 0.4 });
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  // The heading comes back exactly where the map is drawn, so no turn is needed.
  const returned = await armInPage(page, [
    () => state.headingUpEntryAnim != null && state.radarConeAlpha < 0.6,
    [() => {
      const h = state.renderedNavigationHeading;
      state.compassHeadingTarget = h;
      state.compassHeading = h;
      state.compassLastEventAt = performance.now();
      startCompassSmoothing();
      requestDraw();
    }],
  ]);
  await loseHeading(page);
  await returned();
  await landedHeading(page);
  await waitForFrames(page, 4);
  const frames = await stopChromeTrace(page);
  const cones = frames.filter((f) => f.cone);
  expect(Math.min(...cones.map((f) => f.cone.alpha)), "the cone had half faded when the heading returned").toBeLessThan(0.6);
  expectAlphaSteps(cones.map((f) => ({ ...f, a: f.cone.alpha, at: f.cone.at })), "cone after a near-exact return");
  expect(cones[cones.length - 1].cone.alpha, "back at full strength").toBeGreaterThan(0.99);
});

const northUpBearingOf = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || "");
  return m ? Number(m[1]) : null;
}, selector);

test("a free pan during the ease back to north-up lands the arrows on their north-up bearings with the map", async ({ page }) => {
  await flatHeadingUp(page);
  const panned = await armInPage(page, [losingHeadingBelow100, [() => { beginFreePan(); requestDraw(); }]]);
  await loseHeading(page);
  await panned();
  await waitForFrames(page, 3);
  const shown = await page.evaluate(() => {
    const arrow = document.querySelector("#inspectorBody .nearest-arrow[data-item-lat]:not([hidden])");
    const m = /rotate\((-?[\d.]+)deg\)/.exec(arrow.style.transform);
    const bearing = bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, Number(arrow.dataset.itemLat), Number(arrow.dataset.itemLon));
    return { angle: Number(m[1]), bearing, heading: state.renderedNavigationHeading };
  });
  expect(shown.heading, "the map is north-up").toBeNull();
  expect(Math.abs(wrap180(shown.angle - shown.bearing)), "the arrow is on its north-up bearing a few frames after the map snapped").toBeLessThan(0.5);
});

test("losing the heading right after a fast turn starts the cone where it was shown, with no step on the first frame out", async ({ page }) => {
  await flatHeadingUp(page);
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  // The live heading has run 40 degrees ahead of the last draw and the map canvas is spun to it by CSS.
  await page.evaluate(() => {
    clearInterval(window.__keepCompassFresh);
    state.compassHeadingTarget = 170;
    state.compassHeading = 170;
    updateHeadingUpCanvasRotationTransform();
    const staleAt = performance.now() - (COMPASS_STALE_MS + 1000);
    state.compassLastEventAt = staleAt;
    state.orientationLastEventAt = staleAt;
    state.backgroundedUserLocation = { latitude: state.userLocation.latitude - 0.0018, longitude: state.userLocation.longitude };
    recoverStalledCompass();
    requestDraw();
  });
  await backToNorthUp(page);
  await waitForFrames(page, 4);
  const frames = await stopChromeTrace(page);
  const first = frames.filter((f) => f.easing && f.cone).slice(0, 3);
  expect(first.length, "the cone is painted on the first frames out").toBeGreaterThan(0);
  for (const f of first) {
    // It faces the way the map was turned to (170), which is straight ahead on a map drawn at about that heading.
    expect(Math.abs(wrap180(f.cone.start + 24 + 90 + f.heading - 170)), "the cone keeps facing the heading that was on screen").toBeLessThan(4);
  }
});

test("turning 3D off during the ease back to north-up swaps the cone to the flat one without a step", async ({ page }) => {
  await tiltedChromeTrace(page, 130);
  // The ease moves on per frame drawn, and 3D is turned off in the page on the frame that finds the map part-way round.
  await useDrawClock(page);
  const flattened = await armInPage(page, [
    losingHeadingBelow100,
    [() => { state.map3dEnabled = false; state.tiltBetaTarget = 0; state.tiltBetaSmoothed = 0; requestDraw(); }],
  ]);
  await loseHeading(page);
  await flattened();
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  const painted = frames.filter((f) => f.easing && (f.cone || f.cone3d)).map((f) => ({ ...f, a: (f.cone || f.cone3d).alpha, at: (f.cone || f.cone3d).at }));
  expect(painted.some((f) => f.cone3d) && painted.some((f) => f.cone), "both painters showed the cone during the ease").toBe(true);
  expectAlphaSteps(painted, "cone swapping painters");
  for (let i = 1; i < painted.length; i += 1) expect(painted[i].a, "it only fades").toBeLessThanOrEqual(painted[i - 1].a + 0.001);
  expect(frames[frames.length - 1].cone, "gone once north-up").toBeNull();
  expect(frames[frames.length - 1].cone3d, "gone once north-up").toBeNull();
});

test("selecting a place during the ease back to north-up settles the arrows and the cone cleanly", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page);
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  await expect(page.locator(PLACE_ROW).first()).toBeVisible();
  const selected = await armInPage(page, [losingHeadingBelow100, [(row) => { document.querySelector(row).click(); }, PLACE_ROW]]);
  await loseHeading(page);
  await selected();
  await page.waitForFunction(() => Boolean(state.selected));
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  expect(frames[frames.length - 1].cone, "the cone is gone once north-up").toBeNull();
  const expected = await page.evaluate(() => {
    const t = selectedCompassTarget();
    return ((bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, t.latitude, t.longitude) % 360) + 360) % 360;
  });
  const angle = await northUpBearingOf(page, "#compassArrow");
  expect(Math.abs(wrap180(angle - expected)), "the compass arrow points along the bearing to the place").toBeLessThan(0.5);
});

test("losing the heading, regaining it and losing it again keeps the cone and arrows continuous", async ({ page }) => {
  await flatHeadingUp(page);
  await useDrawClock(page, { fine: 32 });
  await startChromeTrace(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 3);
  const lostAgain = await armInPage(page,
    [losingHeadingBelow100, [compassCalibrates, 40]],
    [() => state.headingUpEntryAnim != null && state.headingUpEntryAnim.fromExit && state.renderedNavigationHeading < 80, [headingGoesStale]]);
  await loseHeading(page);
  await lostAgain();
  await backToNorthUp(page);
  await waitForFrames(page, 6);
  const frames = await stopChromeTrace(page);
  expect(frames.some((f) => f.easing && f.live === 40), "the heading came back part-way before it was lost again").toBe(true);
  const turning = frames.filter((f) => f.list != null && Number.isFinite(f.heading));
  for (let i = 1; i < turning.length; i += 1) {
    expect(Math.abs(wrap180(turning[i].list - turning[i - 1].list)), "the list arrow never steps ahead of the map")
      .toBeLessThanOrEqual(Math.abs(wrap180(turning[i].heading - turning[i - 1].heading)) + 1.5);
  }
  const cones = frames.filter((f) => f.cone && f.live == null || f.cone && f.easing);
  expectAlphaSteps(cones.map((f) => ({ ...f, a: f.cone.alpha, at: f.cone.at })), "cone through loss, return and loss");
  // The bearing the cone faces in the world (its screen bearing plus the drawn heading) moves along the ease, at
  // most a half turn's smootherstep slope (1.875 of 180 degrees per ease length), never in a step.
  const world = (f) => f.cone.start + 24 + 90 + f.cone.rh;
  for (let i = 1; i < cones.length; i += 1) {
    const dur = cones[i].animMs || cones[i - 1].animMs;
    if (!dur) continue;
    const gap = cones[i].cone.at - cones[i - 1].cone.at + 32;
    expect(Math.abs(wrap180(world(cones[i]) - world(cones[i - 1]))), "the cone's bearing never steps").toBeLessThanOrEqual(180 * 1.875 * gap / dur + 1);
  }
  expect(frames[frames.length - 1].cone, "gone once north-up").toBeNull();
});

test("with the phone tilted but no compass heading yet, no radar cone is drawn", async ({ page }) => {
  await tiltedChromeTrace(page, 130);
  await goNorthUp(page);
  await page.evaluate(() => requestDraw());
  await waitForFrames(page, 8);
  const frames = await stopChromeTrace(page);
  expect(await page.evaluate(() => tiltActive()), "still tilted").toBe(true);
  // (a frame painted just before the heading went is still in the first sample)
  const lostAt = frames.find((f) => !Number.isFinite(f.live) && !f.easing).t;
  const after = frames.filter((f) => !Number.isFinite(f.live) && !f.easing && f.t > lostAt + 60);
  expect(after.length, "sampled without a heading").toBeGreaterThan(3);
  expect(after.every((f) => !f.cone3d && !f.cone), "no cone without a heading").toBe(true);
});
