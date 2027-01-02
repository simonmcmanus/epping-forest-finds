// @ts-check
// Resizing the panel reframes the map: what was framed is framed again in the map still visible, in one eased move.
// spec/spec-data-rendering.md "The panel and the map".
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, dragMapFrom } = require("./helpers");

test.use({ geolocation: { latitude: 51.6640, longitude: 0.0370, accuracy: 6 }, permissions: ["geolocation"] });

const HEADING = 130;

// A reader who has declined location: every request is refused, so the app has no fix.
async function declineLocation(page) {
  await page.context().clearPermissions();
  await page.addInitScript(() => {
    window.__forestFindsGeolocationStubbed = true;
    const refuse = (_ok, error) => { if (error) setTimeout(() => error({ code: 1, PERMISSION_DENIED: 1, message: "User denied Geolocation" }), 0); return 1; };
    navigator.geolocation.getCurrentPosition = refuse;
    navigator.geolocation.watchPosition = refuse;
    navigator.geolocation.clearWatch = () => {};
    localStorage.setItem("ff-location-v1", "declined");
  });
}

// The Walks page is a beta: turn it on.
async function enableWalks(page) {
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
}

async function open(page, path, { compass = false, pitch = 0, motion = "reduce", flat = false, walks = false } = {}) {
  await page.emulateMedia({ reducedMotion: /** @type {any} */ (motion) });
  await skipOnboarding(page);
  await page.addInitScript(({ flat: off }) => {
    localStorage.setItem("ff-track-v1", "0");
    localStorage.setItem("ff-motion-v1", "declined");
    localStorage.setItem("ff-3d-off-v1", off ? "1" : "0"); // compare Off and explicit Always geometry
  }, { flat });
  if (compass) {
    await page.addInitScript(({ alpha, beta }) => {
      if (window.top !== window) return;
      setInterval(() => window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha, beta, gamma: 0, absolute: true })), 60);
    }, { alpha: 360 - HEADING, beta: pitch });
  }
  await mockCowApi(page);
  if (walks) await enableWalks(page);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => Boolean(state.userLocation));
  if (compass) await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading)), { timeout: 20000 }).toBe(HEADING);
  if (await page.evaluate(() => Boolean(selectedCompassTarget()))) await page.waitForFunction(() => state.routingGraphReady, null, { timeout: 30000 });
  await settle(page);
}

async function settle(page) {
  await page.waitForFunction(() => !state.viewportAnimationTo && !state.headingUpEntryAnim && !state.headingUpScaleEasing);
  await waitForUiToSettle(page);
}

async function dragSheetTo(page, fraction) {
  const handle = page.locator("#inspectorDragHandle");
  const box = await handle.boundingBox();
  if (!box) throw new Error("no drag handle");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("no viewport");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, viewport.height * fraction, { steps: 4 });
  await page.mouse.up();
}

/** Where the things the screen frames are drawn, against the map no panel or bar covers, in CSS px. */
const geometry = (page) => page.evaluate(() => {
  const ratio = pixelRatio();
  const canvas = els.canvas.getBoundingClientRect();
  const panel = els.inspector.getBoundingClientRect();
  const view = { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom };
  if (panel.width > canvas.width * 0.8) view.bottom = panel.top;
  else if (panel.left > canvas.width / 2) view.right = panel.left;
  else view.left = panel.right;
  const screen = state.selected && state.selected.type === "walk" ? walkScreen() : null;
  const scope = townFrameScope();
  let points;
  if (screen && !screen.navTarget) {
    const walk = loadedWalkById(screen.walkId);
    points = walk.stops.map((stop) => projectLonLat(stop.lon, stop.lat));
  } else if (selectedCompassTarget()) points = [state.userLocation.point, selectedCompassTarget().point];
  else if (state.townChoosing) points = allTownsFitPoints();
  else if (walksPageSurvey()) points = nearbyCameraFitPoints();
  else if (scope) points = townFitPoints(scope);
  else if (state.searchScreenOpen) points = state.searchHighlightResults.map((r) => searchResultPoint(r.type, r.item));
  else points = [state.userLocation.point, ...walkingRadiusCirclePoints(64, true)];
  const at = points.map((p) => worldToScreen(p)).map((p) => ({ x: p.x / ratio + canvas.left, y: p.y / ratio + canvas.top }));
  const xs = at.map((p) => p.x);
  const ys = at.map((p) => p.y);
  return {
    view,
    outside: at.filter((p) => p.x < view.left || p.x > view.right || p.y < view.top || p.y > view.bottom).length,
    top: Math.min(...ys),
    middle: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 },
    scale: state.viewport.scale,
  };
});

async function expectFramed(page, label, { centred = true } = {}) {
  await settle(page);
  await expect.poll(async () => (await geometry(page)).outside, { message: `${label}: framed things outside the visible map` }).toBe(0);
  const g = await geometry(page);
  expect(g.scale, `${label}: the map is not flipped`).toBeGreaterThan(0);
  if (!centred) return;
  const height = g.view.bottom - g.view.top;
  expect(Math.abs(g.middle.y - (g.view.top + g.view.bottom) / 2), `${label}: centred in the visible map`).toBeLessThan(height * 0.2 + 8);
}

const PAGES = [
  { name: "a walk", path: "/walks/turpins-trail" },
  { name: "a place and its route", path: "/find/lidl/" },
  { name: "a town", path: "/places/loughton/", centred: false },
  { name: "a town category", path: "/places/loughton/pubs/", centred: false },
  { name: "settings", path: "/settings", centred: false },
  { name: "search matches", path: "/nearby/search?q=oak", centred: false },
  { name: "Nearby and its walking ring", path: "/nearby", centred: false },
  { name: "Report and its walking ring", path: "/settings", report: true, centred: false },
  { name: "the all-walks map", path: "/walks", walks: true, tallest: false, centred: false },
  // The towns and all-walks maps keep their fill-the-screen floor, so the sliver left at the tallest cannot hold every town.
  { name: "the towns chooser", path: "/places/", tallest: false, centred: false },
];

test.describe("phone", () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the panel is a bottom sheet on a phone");
    await page.setViewportSize({ width: 390, height: 844 });
  });

  for (const { name, path, centred, report, walks, tallest = true } of PAGES) {
    test(`${name} stays in view as the panel is dragged and stepped by keyboard`, async ({ page }) => {
      await open(page, path, { walks });
      if (report) {
        await page.evaluate(() => openReportModal());
        await expect(page.locator("#reportDetails")).toBeVisible();
        await settle(page);
      }
      if (walks) expect(await page.evaluate(() => walksPageSurvey()), "on the all-walks page").toBe(true);
      await expectFramed(page, "opened", { centred });
      await dragSheetTo(page, 0.12);
      await expectFramed(page, "dragged tall", { centred });
      await dragSheetTo(page, 0.9);
      await expectFramed(page, "dragged short", { centred });
      await page.locator("#inspectorDragHandle").press("End");
      if (tallest) await expectFramed(page, "keyboard tallest", { centred: false });
      await page.locator("#inspectorDragHandle").press("Home");
      await expectFramed(page, "keyboard shortest", { centred });
    });
  }

  for (const view of [{ label: "in 3D", pitch: 62 }, { label: "heading-up and flat", pitch: 0 }]) {
    test(`a selected place and its route stay in view as the panel is dragged, ${view.label}`, async ({ page }) => {
      await open(page, "/find/lidl/", { compass: true, pitch: view.pitch });
      await dragSheetTo(page, 0.3);
      await expectFramed(page, "dragged tall", { centred: false });
      await dragSheetTo(page, 0.9);
      await expectFramed(page, "dragged short", { centred: false });
      await page.locator("#inspectorDragHandle").press("End");
      await expectFramed(page, "keyboard tallest", { centred: false });
    });
  }

  test("a place stays in view with the 3D view turned off", async ({ page }) => {
    await open(page, "/find/lidl/", { flat: true });
    await dragSheetTo(page, 0.12);
    await expectFramed(page, "dragged tall", { centred: false });
  });

  test("the current walk stop and its pin are inside the strip of map above the taller sheet", async ({ page }) => {
    await open(page, "/walks/turpins-trail");
    await page.evaluate(() => walkSelectStop(0));
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await expectFramed(page, "at a stop", { centred: false });
    // The stop's pin stands above its point: leave room for it under the top of the screen.
    expect((await geometry(page)).top).toBeGreaterThan(28);
  });

  test("a walk stop without location keeps every stop in the strip of map below the status bar", async ({ page }) => {
    await declineLocation(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-track-v1", "0");
      localStorage.setItem("ff-motion-v1", "declined");
      document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--safe-area-inset-top", "47px"));
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/walks/turpins-trail");
    await page.evaluate(() => walkSelectStop(0));
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await expectFramed(page, "at a stop", { centred: false });
    await expect(page.locator("#inspector")).toHaveClass(/is-walk-stop/);
    expect((await geometry(page)).view.bottom, "the stop sheet covers the lower half of the screen").toBeLessThan(page.viewportSize().height / 2);
    expect((await geometry(page)).top, "below the status bar").toBeGreaterThan(47);
  });

  test("a town without location stays in view as the panel is dragged", async ({ page }) => {
    await declineLocation(page);
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => Boolean(townFrameScope()));
    await settle(page);
    await dragSheetTo(page, 0.12);
    await expectFramed(page, "dragged tall", { centred: false });
    await dragSheetTo(page, 0.9);
    await expectFramed(page, "dragged short", { centred: false });
  });

  test("the all-walks page survives a panel drag with no location while the towns cannot be loaded", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/data/towns.json*", (route) => route.abort());
    await declineLocation(page);
    await skipOnboarding(page);
    await mockCowApi(page);
    await enableWalks(page);
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => walksPageSurvey() && !loadedTowns());
    // The moment before any location, real or stand-in, has arrived.
    await page.evaluate(() => { state.userLocation = null; });
    await waitForUiToSettle(page);
    await dragSheetTo(page, 0.12);
    await settle(page);
    await dragSheetTo(page, 0.9);
    await settle(page);
    expect(errors).toEqual([]);
  });

  test("a place opened from a town map moved by hand is framed when the panel is resized", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await dragMapFrom(page, { x: 195, y: 160 }, { x: 300, y: 250 }, { steps: 4 });
    await page.mouse.move(300, 250);
    await settle(page);
    await expect(page.locator("#walkBackButton")).toBeVisible();
    await page.locator("#inspector .nearest-list a, #inspector .nearest-list button").first().click();
    await page.waitForFunction(() => Boolean(selectedCompassTarget()) && state.routingGraphReady, null, { timeout: 30000 });
    await settle(page);
    expect(await page.evaluate(() => townFrameScope()?.town.slug), "still in the town").toBe("loughton");
    await dragSheetTo(page, 0.12);
    await expectFramed(page, "dragged tall", { centred: false });
    await dragSheetTo(page, 0.9);
    await expectFramed(page, "dragged short", { centred: false });
  });

  for (const { name, path, located, noFix } of [
    { name: "a town map", path: "/places/loughton/", located: true },
    { name: "a town map without location", path: "/places/loughton/", located: false },
    { name: "a place with no fix yet", path: "/find/lidl/", located: false, noFix: true },
  ]) {
    test(`${name} moved by hand, then rotated, follows the panel again`, async ({ page }) => {
      if (located) await open(page, path);
      else {
        await declineLocation(page);
        await page.addInitScript(() => {
          localStorage.setItem("ff-track-v1", "0");
          localStorage.setItem("ff-motion-v1", "declined");
        });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await skipOnboarding(page);
        await mockCowApi(page);
        await gotoAndWaitForMap(page, path);
        await page.waitForFunction(() => Boolean(townFrameScope() || selectedCompassTarget()));
        await settle(page);
        // The moment before any location, real or stand-in, has arrived.
        if (noFix) await page.evaluate(() => { state.userLocation = null; });
      }
      await dragMapFrom(page, { x: 195, y: 160 }, { x: 300, y: 250 }, { steps: 4 });
      await page.mouse.move(300, 250);
      await settle(page);
      await expect(page.locator("#walkBackButton")).toBeVisible();

      await page.setViewportSize({ width: 844, height: 390 });
      await settle(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await settle(page);
      await expect(page.locator("#walkBackButton")).toBeHidden();

      for (const [fraction, label] of /** @type {const} */ ([[0.12, "dragged tall"], [0.9, "dragged short"]])) {
        await dragSheetTo(page, fraction);
        if (path.startsWith("/places/")) await expectFramed(page, label, { centred: false });
        else {
          await settle(page);
          await expect.poll(() => page.evaluate(() => {
            const at = worldToScreen(selectedCompassTarget().point);
            const x = at.x / pixelRatio(), y = at.y / pixelRatio() + els.canvas.getBoundingClientRect().top;
            return x > 0 && x < window.innerWidth && y > 0 && y < els.inspector.getBoundingClientRect().top;
          }), { message: `${label}: the place is in the visible map` }).toBe(true);
        }
      }
    });
  }

  test("a map moved by hand stays where it was put when the panel is resized", async ({ page }) => {
    await open(page, "/walks/turpins-trail");
    await dragMapFrom(page, { x: 195, y: 160 }, { x: 225, y: 180 }, { steps: 4 });
    await page.mouse.move(225, 180);
    await settle(page);
    const camera = () => page.evaluate(() => ({ ...state.viewport }));
    const before = await camera();
    await dragSheetTo(page, 0.3);
    await settle(page);
    const after = await camera();
    expect(after.scale).toBeCloseTo(before.scale, 6);
    expect(Math.hypot(after.tx - before.tx, after.ty - before.ty)).toBeLessThan(4);
  });

  for (const { name, path, walks } of [
    { name: "the all-walks map", path: "/walks", walks: true },
    { name: "a category landing", path: "/nearby/trees" },
    { name: "the towns chooser", path: "/places/" },
    { name: "a place", path: "/find/lidl/" },
  ]) {
    test(`without location, ${name} moved by hand stays where it was put when the panel is resized`, async ({ page }) => {
      await declineLocation(page);
      await page.addInitScript(() => {
        localStorage.setItem("ff-track-v1", "0");
        localStorage.setItem("ff-motion-v1", "declined");
      });
      await skipOnboarding(page);
      await mockCowApi(page);
      if (walks) await enableWalks(page);
      await gotoAndWaitForMap(page, path);
      await page.waitForFunction(() => Boolean(walksPageSurvey() || categoryLandingSurvey() || state.townChoosing || selectedCompassTarget()));
      await settle(page);
      await dragMapFrom(page, { x: 195, y: 160 }, { x: 235, y: 190 }, { steps: 4 });
      await page.mouse.move(235, 190);
      await settle(page);
      const camera = () => page.evaluate(() => ({ ...state.viewport }));
      const before = await camera();
      for (const fraction of [0.3, 0.9]) {
        await dragSheetTo(page, fraction);
        await settle(page);
        const after = await camera();
        expect(after.scale).toBeCloseTo(before.scale, 6);
        expect(Math.hypot(after.tx - before.tx, after.ty - before.ty)).toBeLessThan(4);
      }
    });
  }

  for (const { name, reframe } of [
    { name: "opened again", reframe: (page) => page.evaluate(() => openWalksPage()) },
    { name: "framed again by a rotation", reframe: (page) => page.setViewportSize({ width: 430, height: 844 }) },
  ]) {
    for (const located of [true, false]) {
      test(`the all-walks map moved by hand, then ${name}, follows the panel again, ${located ? "with" : "without"} location`, async ({ page }) => {
        if (located) {
          await open(page, "/walks", { walks: true });
        } else {
          await declineLocation(page);
          await skipOnboarding(page);
          await mockCowApi(page);
          await enableWalks(page);
          await gotoAndWaitForMap(page, "/walks");
          await page.waitForFunction(() => walksPageSurvey() && Boolean(loadedTowns()));
          await settle(page);
        }
        await page.mouse.move(195, 160);
        await page.mouse.down();
        await page.mouse.move(235, 190, { steps: 4 });
        await page.mouse.up();
        await settle(page);
        await reframe(page);
        await settle(page);
        for (const fraction of [0.3, 0.9]) {
          const before = await page.evaluate(() => ({ ...state.viewport }));
          await dragSheetTo(page, fraction);
          await settle(page);
          await expect.poll(async () => page.evaluate((was) => Math.hypot(state.viewport.tx - was.tx, state.viewport.ty - was.ty), before), { message: "the map follows the panel" }).toBeGreaterThan(4);
        }
      });
    }
  }

  /** Counts the times the map is framed again for the sheet, and keeps the handle's pointer for the tests that take it away. */
  async function watchSheet(page) {
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.sheetRefits = 0;
      const original = w.reframeForSheet;
      w.reframeForSheet = (...args) => { w.sheetRefits += 1; return original(...args); };
      els.inspectorDragHandle.addEventListener("pointerdown", (event) => { w.sheetPointer = event.pointerId; });
    });
  }
  const sheetRefits = (page) => page.evaluate(() => /** @type {any} */ (window).sheetRefits);

  /** Drags the handle to `fraction` of the screen and keeps hold of it. */
  async function holdSheetAt(page, fraction) {
    const box = await page.locator("#inspectorDragHandle").boundingBox();
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, page.viewportSize().height * fraction, { steps: 4 });
    return x;
  }

  const sheetHeight = (page) => page.evaluate(() => els.inspector.getBoundingClientRect().height);

  test("releasing the sheet frames the map once", async ({ page }) => {
    await open(page, "/find/lidl/");
    await watchSheet(page);
    await holdSheetAt(page, 0.3);
    await page.mouse.up();
    await expectFramed(page, "released", { centred: false });
    expect(await sheetRefits(page)).toBe(1);
  });

  // iOS can swallow the release of a finger on the handle. The sheet stayed held: the map no longer followed the compass
  // and the handle kept resizing under the next pointer.
  for (const { how, lose } of [
    { how: "the handle loses the pointer", lose: (page) => page.evaluate(() => els.inspectorDragHandle.releasePointerCapture(/** @type {any} */ (window).sheetPointer)) },
    { how: "another app takes over", lose: (page) => page.evaluate(() => window.dispatchEvent(new Event("blur"))) },
    { how: "the page is put away", lose: (page) => page.evaluate(() => window.dispatchEvent(new Event("pagehide"))) },
    {
      how: "the screen is hidden",
      lose: (page) => page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        delete (/** @type {any} */ (document)).visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
      }),
    },
    {
      how: "the next press lands on the map",
      lose: (page) => page.evaluate(() => {
        const box = els.canvas.getBoundingClientRect();
        for (const type of ["pointerdown", "pointercancel"]) {
          els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: 91, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, clientX: box.left + 30, clientY: box.top + 90,
          }));
        }
      }),
    },
  ]) {
    test(`a sheet whose release is lost is let go when ${how}`, async ({ page }) => {
      await open(page, "/find/lidl/");
      await watchSheet(page);
      const x = await holdSheetAt(page, 0.3);
      expect(await page.evaluate(() => state.inspectorDragging), "held").toBe(true);

      await lose(page);
      // Lost capture is only reported with the next pointer event; this one is off the handle.
      await page.mouse.move(x, 20);

      await expect(page.locator("#inspectorDragHandle")).not.toHaveClass(/dragging/);
      await expect(page.locator("#inspector")).not.toHaveClass(/is-dragging/);
      expect(await page.evaluate(() => state.inspectorDragging)).toBe(false);
      const height = await sheetHeight(page);
      await page.mouse.move(x, page.viewportSize().height * 0.6, { steps: 4 });
      expect(await sheetHeight(page), "the sheet no longer follows the pointer").toBeCloseTo(height, 0);
      expect(await sheetRefits(page)).toBe(1);
    });
  }

  test("a tap on the map that lets go of a held sheet still frames the map for the new height, with motion on", async ({ page }) => {
    await open(page, "/find/lidl/", { motion: "no-preference" });
    // A tap that picks nothing, so no framing of its own follows it.
    await page.evaluate(() => { /** @type {any} */ (window).handleMapClick = () => {}; });
    await holdSheetAt(page, 0.18);
    await page.evaluate(() => {
      const box = els.canvas.getBoundingClientRect();
      for (const type of ["pointerdown", "pointerup"]) {
        els.canvas.dispatchEvent(new PointerEvent(type, {
          pointerId: 91, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, clientX: box.left + 30, clientY: box.top + 90,
        }));
      }
    });
    await expectFramed(page, "after the tap");
  });

  // The tap is read against the map as it is on screen, before the map is framed again for the sheet.
  for (const motion of ["reduce", "no-preference"]) {
    test(`a tap on a pin that lets go of a held sheet opens that place, with motion ${motion === "reduce" ? "reduced" : "on"}`, async ({ page }) => {
      await open(page, "/nearby/search?q=pub", { motion });
      await page.waitForFunction(() => state.searchHighlightResults.length > 0 &&
        searchCameraFitTimer === null && searchCameraAppliedKey === searchCameraFitKey &&
        state.viewportAnimationTo == null);
      await holdSheetAt(page, 0.78);
      const pin = await page.evaluate(() => {
        const ratio = pixelRatio();
        const canvas = els.canvas.getBoundingClientRect();
        const sheetTop = els.inspector.getBoundingClientRect().top;
        // Search deliberately paints its current bounded set even while normal grouping is paused.
        // Pick an actual singleton from the same paint path the reader can see, before the held
        // sheet releases; the old buildActiveMapMarkers() returns [] throughout this pause.
        const { toScreen, tilted } = pinProjection();
        const painted = builtMarkersToPaint(toScreen, tilted);
        for (const marker of painted) {
          if (marker.items.length !== 1 || marker.itemType !== "landmark") continue;
          const screen = { x: marker.screenPt.x, y: marker.screenPt.y - 14 * ratio };
          const x = screen.x / ratio + canvas.left;
          const y = screen.y / ratio + canvas.top;
          // The actual DOM hit target is the clearance test; Search has no fixed top overlay here.
          if (x < canvas.left || x > canvas.right || y < canvas.top || y > sheetTop - 14) continue;
          if (document.elementFromPoint(x, y) !== els.canvas || userLocationHit(screen)) continue;
          if (painted.some(other => other.items.length > 1 &&
            clusterBadgeContains(screen, other.screenPt.x, other.screenPt.y, other.items.length, ratio, 1))) continue;
          // A pointer over the visible exact result must select it on release, not a fresh hit
          // calculated after the sheet has already reframed the camera.
          if (!state.searchHighlightResults.some(r => r.type === "landmark" && r.item === marker.items[0])) continue;
          /** @type {any} */ (window).tappedPlace = marker.items[0];
          return { x, y };
        }
        return null;
      });
      expect(pin, "a lone pin is painted clear of the sheet").not.toBeNull();

      await page.evaluate(({ x, y }) => {
        for (const type of ["pointerdown", "pointerup"]) {
          els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: 91, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y,
          }));
        }
      }, pin);

      expect(await page.evaluate(() => Boolean(state.selected) && state.selected.item === /** @type {any} */ (window).tappedPlace), "the tapped place opened").toBe(true);
      await expect(page.locator("#inspectorDragHandle")).not.toHaveClass(/dragging/);
      await expectFramed(page, "after the tap", { centred: false });
    });
  }

  test("a sheet let go because the page lost focus eases the map, and lands it at once if the page is then hidden", async ({ page }) => {
    await open(page, "/find/lidl/", { motion: "no-preference" });
    await holdSheetAt(page, 0.18);
    // An iOS call banner or Control Centre: the page is blurred but still on screen.
    // Blur and hide in one evaluate: the eased move runs on real time and could otherwise land in between.
    const { eased, landed } = await page.evaluate(() => {
      const before = state.viewport.scale;
      window.dispatchEvent(new Event("blur"));
      const eased = { moving: state.viewportAnimationTo != null, jumped: state.viewport.scale !== before };
      const target = state.viewportAnimationTo?.scale;
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      delete (/** @type {any} */ (document)).visibilityState;
      return { eased, landed: { moving: state.viewportAnimationTo != null, short: Math.abs(state.viewport.scale / target - 1) } };
    });
    expect(eased, "the map moves there over frames rather than snapping").toEqual({ moving: true, jumped: false });
    expect(landed.moving, "no move is left in flight on a hidden page").toBe(false);
    expect(landed.short).toBeLessThan(0.001);
    await expectFramed(page, "back on the page");
  });

  test("the walk is reframed in one eased move when the drag is released", async ({ page }) => {
    await open(page, "/walks/turpins-trail", { motion: "no-preference" });
    await page.clock.install();
    await page.evaluate(() => {
      const scales = [];
      const original = window.prepareCanvasForDraw;
      window.prepareCanvasForDraw = function (...args) { original.apply(this, args); scales.push(state.viewport.scale); };
      /** @type {any} */ (window).__scales = scales;
    });
    await dragSheetTo(page, 0.12);
    for (let i = 0; i < 80; i += 1) await page.clock.runFor(16);
    const scales = await page.evaluate(() => /** @type {any} */ (window).__scales);
    const steps = scales.slice(1).map((s, i) => Math.log(s / scales[i])).filter((d) => Math.abs(d) > 1e-6);
    expect(steps.length, "an eased move takes many frames").toBeGreaterThan(8);
    const total = Math.abs(steps.reduce((sum, d) => sum + d, 0));
    expect(Math.max(...steps.map(Math.abs)), "no single frame snaps").toBeLessThan(total * 0.35);
  });
});

test("search matches stay in view when the window is resized", { tag: "@desktop" }, async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a phone keyboard changes the height alone and never moves the map");
  await open(page, "/nearby/search?q=oak");
  await page.setViewportSize({ width: 900, height: 700 });
  await expectFramed(page, "narrower window", { centred: false });
});
