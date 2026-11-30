// @ts-check
// TEMPORARY DIAGNOSTIC (to be reverted). Reproduces the steps of 52-screens-inspector-3d:129 and
// 53-headingup-resize-gps-3d:176, records every call that could change state.viewport.scale (with callers) and every
// scale change, and ends by throwing the recorder log so the Playwright report prints it. It fails by design.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

/** Installs the recorder: wrapped functions, a per-frame scale watcher, and window.__diag. */
async function diagInstall(page) {
  await page.evaluate(() => {
    if (window.__diagInstalled) return;
    window.__diagInstalled = true;
    window.__diag = [];
    window.__diagRect = { calls: {}, last: {} };
    window.__origRect = window.bestVisibleCanvasRect;
    const t0 = performance.now();
    const round = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : n);
    const summarise = (value) => {
      if (value == null || typeof value === "boolean") return value;
      if (typeof value === "number") return round(value);
      if (typeof value === "string") return value.slice(0, 40);
      if (Array.isArray(value)) return `[array ${value.length}]`;
      if (typeof value === "function") return "[fn]";
      if (typeof value === "object") {
        if (value.nodeType) return "[node]";
        const out = {};
        for (const key of Object.keys(value).slice(0, 14)) {
          const v = value[key];
          out[key] = typeof v === "number" ? round(v) : typeof v === "object" && v ? (Array.isArray(v) ? `[array ${v.length}]` : "[obj]") : typeof v === "function" ? "[fn]" : v;
        }
        return out;
      }
      return String(value);
    };
    const callers = () => {
      const lines = (new Error().stack || "").split("\n").slice(3, 8);
      return lines.map((line) => {
        const m = line.match(/at (?:async )?([^\s(]+)/);
        return m ? m[1].replace(/^Object\./, "") : "?";
      }).slice(0, 4).join(" < ");
    };
    const push = (entry) => {
      const last = window.__diag[window.__diag.length - 1];
      const key = JSON.stringify({ ...entry, t: 0, n: 0 });
      if (last && last.key === key) { last.n += 1; return; }
      if (window.__diag.length >= 400) return;
      window.__diag.push({ ...entry, t: round(performance.now() - t0), n: 1, key });
    };
    const names = [
      "alignHeadingUpNavigationViewport", "ensureOverviewTargetsVisible", "fitToPoints", "moveCamera",
      "centerViewportOnPointsKeepScale", "refitSelectionAfterRoutingGraphReady", "resolveHeadingUpTargetScale",
      "setInspectorMinimized", "ensureUserAndSelectionVisible",
    ];
    for (const name of names) {
      const original = window[name];
      if (typeof original !== "function") continue;
      window[name] = function wrapped(...args) {
        const before = state.viewport.scale;
        const result = original.apply(this, args);
        push({
          fn: name,
          args: args.slice(0, 3).map(summarise),
          result: typeof result === "number" ? round(result) : typeof result === "boolean" || typeof result === "string" ? result : undefined,
          before: round(before), after: round(state.viewport.scale),
          from: callers(),
        });
        return result;
      };
    }
    // bestVisibleCanvasRect is called every frame: only its result changing is worth a timeline entry.
    if (typeof window.bestVisibleCanvasRect === "function") {
      window.bestVisibleCanvasRect = function rectWrapped(...args) {
        const result = window.__origRect.apply(this, args);
        const argKey = JSON.stringify(args.map(summarise));
        const who = callers();
        const bucket = window.__diagRect.calls;
        bucket[who] = (bucket[who] || 0) + 1;
        const sig = `${round(result.x)}|${round(result.y)}|${round(result.width)}|${round(result.height)}`;
        if (window.__diagRect.last[argKey] !== sig) {
          window.__diagRect.last[argKey] = sig;
          push({ fn: "bestVisibleCanvasRect", args: [argKey], result: sig, from: who });
        }
        return result;
      };
    }
    let previous = state.viewport.scale;
    const watch = () => {
      const now = state.viewport.scale;
      if (Math.abs(now - previous) / previous > 0.002) {
        push({
          fn: "SCALE", before: round(previous), after: round(now),
          easing: state.headingUpScaleEasing, anim: state.viewportAnimationFrame != null,
          animTo: state.viewportAnimationTo ? round(state.viewportAnimationTo.scale) : null,
          selTrans: typeof selectionCameraTransitionActive === "function" ? selectionCameraTransitionActive() : null,
          selNav: typeof selectedNavigationHeadingUpActive === "function" ? selectedNavigationHeadingUpActive() : null,
          minimized: els.inspector.classList.contains("minimized"),
          hOpen: round(window.__origRect({ assumeInspectorOpen: true }).height),
          hNow: round(window.__origRect({}).height),
          compassFresh: state.compassLastEventAt != null ? round(performance.now() - state.compassLastEventAt) : null,
          graph: state.routingGraphReady === true,
        });
        previous = now;
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
}

async function diagMark(page, label) {
  await page.evaluate((text) => {
    window.__diag.push({ fn: `MARK ${text}`, t: Math.round(performance.now()), n: 1, key: `mark-${text}` });
    window.__diagMarkIndex = window.__diag.length - 1;
  }, label);
}

/** Throws the log (from 30 entries before the last mark, onward), kept under about 60 KB. */
async function diagThrow(page, extra) {
  const dump = await page.evaluate(() => {
    const from = Math.max(0, (window.__diagMarkIndex ?? 0) - 30);
    return {
      entries: window.__diag.slice(from).map(({ key, ...rest }) => rest),
      rectCallers: window.__diagRect.calls,
      scale: state.viewport.scale,
      flags: {
        off: state.nearbyAutoZoomOff, ratio: state.nearbyZoomRatio, dataLanded: state.nearbyDataLanded,
        adoptionDone: state.nearbyInitialAdoptionDone, fitScale: state.nearbyFitScale,
        graph: state.routingGraphReady === true, minimized: els.inspector.classList.contains("minimized"),
        selected: state.selected && state.selected.type, tilt: tiltActive(),
        cows: state.cows.length, trees: state.trees.length,
        innerSize: [window.innerWidth, window.innerHeight], dpr: window.devicePixelRatio,
      },
    };
  });
  let text = JSON.stringify({ ...extra, ...dump });
  while (text.length > 60000 && dump.entries.length > 20) {
    dump.entries.splice(Math.floor(dump.entries.length / 2), 1);
    text = JSON.stringify({ ...extra, ...dump });
  }
  throw new Error(`DIAG ${text}`);
}

async function hold3d(page) {
  await page.evaluate(() => {
    state.map3dEnabled = true;
    state.compassHeadingTarget = 0;
    state.compassHeading = 0;
    state.renderedNavigationHeading = 0;
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  });
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "3D tilt is on").toBe(true);
}

async function countMoves(page) {
  await page.evaluate(() => {
    window.__moveCount = 0;
    if (!window.__moveWrapped) {
      window.__moveWrapped = true;
      const original = window.moveCamera;
      window.moveCamera = function (...args) { window.__moveCount += 1; return original.apply(this, args); };
    }
  });
}

const view = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));

test("DIAG 52:129 minimising the inspector in 3D with a place selected", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "diagnostic is desktop only");
  await setup(page, "/nearby");
  await hold3d(page);
  const row = page.locator("#inspectorBody [data-overview-type]:not([data-overview-type=cow])[data-overview-key]").first();
  await expect(row).toBeVisible();
  await row.click();
  await page.waitForFunction(() => Boolean(state.selected));
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await waitForUiToSettle(page);
  const open = await view(page);
  await countMoves(page);
  await diagInstall(page);
  await diagMark(page, "before minimise");
  await page.evaluate(() => setInspectorMinimized(true));
  await waitForUiToSettle(page);
  await waitForFrames(page, 20);
  const afterFrames = await view(page);
  await diagMark(page, "after 20 frames");
  await page.waitForTimeout(3000); // real time, not frames
  const afterWait = await view(page);
  const moveCount = await page.evaluate(() => window.__moveCount);
  await diagThrow(page, { test: "52:129", open, afterFrames, afterWait, moves: moveCount, scaleRatioAfterFrames: afterFrames.scale / open.scale, scaleRatioAfterWait: afterWait.scale / open.scale });
});

test("DIAG 53:176 resizing with a place selected in 3D", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "diagnostic is desktop only");
  await setup(page, "/nearby");
  await page.evaluate(() => {
    state.map3dEnabled = true;
    state.compassHeadingTarget = 20;
    state.compassHeading = 20;
    state.renderedNavigationHeading = 20;
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  });
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "3D tilt is on").toBe(true);
  const row = page.locator("#inspectorBody [data-overview-type]:not([data-overview-type=cow])[data-overview-key]").first();
  await expect(row).toBeVisible();
  await row.click();
  await page.waitForFunction(() => Boolean(state.selected));
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await waitForUiToSettle(page);
  await countMoves(page);
  await diagInstall(page);
  await diagMark(page, "before resize");
  const before = await view(page);
  await page.setViewportSize({ width: 1000, height: 640 });
  await waitForFrames(page, 4);
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = `${v.scale.toFixed(5)}|${v.tx.toFixed(1)}|${v.ty.toFixed(1)}`;
    if (window.__stillKey === key && state.viewportAnimationTo == null) window.__stillRuns = (window.__stillRuns || 0) + 1;
    else { window.__stillKey = key; window.__stillRuns = 0; }
    return window.__stillRuns >= 20;
  }, null, { polling: "raf", timeout: 15000 });
  const landed = await view(page);
  await diagMark(page, "before directFraming");
  const direct = await page.evaluate(() => {
    alignHeadingUpNavigationViewport({ force: true, animate: false });
    return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
  });
  await page.waitForTimeout(3000); // real time, not frames
  const afterWait = await view(page);
  const moveCount = await page.evaluate(() => window.__moveCount);
  await diagThrow(page, { test: "53:176", before, landed, direct, afterWait, moves: moveCount, landedVsDirect: Math.abs(landed.scale - direct.scale) / direct.scale });
});
