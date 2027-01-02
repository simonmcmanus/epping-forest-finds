// @ts-check
// 3D navigation, a beta switch (spec-data-rendering.md "3D navigation (beta)"): maps are flat, and while navigation is on the 3D
// town shows the way. The journeys use a stand-in engine where it is what the app asks of it that counts, and the real one for
// what the reader sees. Headless Chromium draws in software, so these set window.__placesMap3dForce.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw, steadyConnection, tapCanvasPoint } = require("./helpers");
const FAKE_ENGINE = require("./fixtures/fake-places-map");

const ENGINE = /\/js\/places-map-3d\.js/;
const PUB = { page: "/find/the-plume-of-feathers/", name: "The Plume of Feathers", latitude: 51.655241, longitude: 0.066412 };
const at = (latitude, longitude) => ({ latitude, longitude, accuracy: 5 });
// Down the road from the pub.
const HERE = at(51.654191, 0.064332);
// The first two stops of "Save the forest", and a little way off the first.
const LOPPING_HALL = at(51.645594, 0.053484);
const CHURCHYARD = at(51.65308, 0.06434);
const WALK_START = at(51.6462, 0.0545);
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));

test.use({ geolocation: HERE, permissions: ["geolocation"], deviceScaleFactor: 1 });

const stage = (page) => page.locator("#placesMapStage");
const button = (page) => page.locator("#recentreMapButton");
const modeButton = (page) => page.locator("#mapModeButton");
const offer = (page) => page.getByRole("button", { name: "Navigate in 3D" });
const flat = (page) => page.getByRole("button", { name: "Back to the flat map" });
const calls = (page) => page.evaluate(() => window.__fake3d.calls.slice());
const toggle = (page) => page.getByRole("checkbox", { name: /3D navigation/ });
const mode = (page) => page.evaluate(() => placesMap3d.mode);
const goTo = (page, path) => page.evaluate((href) => navigateInApp(href), path);

async function open(page, path, { engine = "fake", on = true, hold = false, community = true, drawn = false, unseen = false, arrival = null, view = "always" } = {}) {
  // The existing manual-navigation journeys start from an explicitly chosen static 3D look.
  // Fresh Auto and actual one-tap navigation are exercised separately below.
  if (view === "always") await page.addInitScript(() => {
    if (!sessionStorage.getItem("test-3d-choice") && localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0");
    sessionStorage.setItem("test-3d-choice", "1");
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) }));
  await page.addInitScript(([switchedOn, held]) => {
    window.__placesMap3dForce = true;
    if (held) window.__fake3dHold = true;
    // `on: null`: as for someone who has never touched the switch.
    if (switchedOn !== null && localStorage.getItem("ff-3d-nav-v1") === null) localStorage.setItem("ff-3d-nav-v1", switchedOn ? "1" : "0");
  }, [on, hold]);
  // skipOnboarding's stored answer has Community on; someone outside the beta has it off from the start.
  if (!community) await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
  if (engine === "fake") await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
  if (engine === "refused") {
    await page.addInitScript(() => { window.__fake3dRefuse = true; });
    await page.route(ENGINE, async (route) => { await arrival; await route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }); });
  }
  if (engine === "broken") await page.route(ENGINE, (route) => route.abort());
  // Software drawing takes nearly all of a 3D frame; only what looks at the picture draws it.
  if (engine === "real" && !drawn) await page.addInitScript(() => {
    for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
  });
  // The way to what a snapshot looks at is not looked at: until `look` nothing is put on the screen, which is where nearly all of a
  // frame's time goes. What the engine draws aside, to use in later frames, is drawn as ever.
  if (unseen) await page.addInitScript(() => {
    window.__unseen = true;
    for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
      const draw = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args) {
        if (!window.__unseen || this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)) draw.apply(this, args);
      };
    }
  });
  // An engine kept on its way holds up the page's load event.
  await page.goto(path, { waitUntil: arrival ? "domcontentloaded" : "load" });
  await loaded(page);
}
async function loaded(page) {
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
}
const look = (page) => page.evaluate(() => { window.__unseen = false; });
// One frame of a map that has come to rest unseen, on the screen.
const lookNow = async (page) => {
  await look(page);
  const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
  const before = await frames();
  await page.evaluate(() => placesMap3d.map.resize());
  await expect.poll(frames).toBeGreaterThan(before);
};
// The route to what is open, along the paths.
const routed = (page) => page.waitForFunction(() => { ensureRoutingGraph(); const target = selectedCompassTarget(); return Boolean(target) && state.routingGraphReady && !selectedRouteIsFallback(target); }, null, { timeout: 30_000, polling: 100 });
// A place that is opened is looked at close up in 3D. Its walking time chip sets off, on the flat map.
const setOff = async (page) => {
  await page.getByRole("button", { name: /^Start walking there, / }).click();
  await isFlat(page);
};
// An engine that is refused is found out when it arrives, and then 3D is not offered at all. So that the reader can still ask for
// it, it is kept on its way until the function returned here is called, with the reader already set off.
const openPub = async (page, options = {}) => {
  let arrive;
  const refused = options.engine === "refused";
  const arrival = new Promise((done) => { arrive = done; });
  const asked = refused ? page.waitForRequest(ENGINE) : null;
  await open(page, PUB.page, { ...options, arrival });
  await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
  // Set off from the close view where there is one; otherwise once the engine is asked for, or is in and still making it.
  if (refused) await asked;
  else if (options.hold) await page.waitForFunction(() => Boolean(window.__fake3d));
  // `early`: sets off without waiting for the close view, for a test of what comes after it.
  else if (options.engine !== "broken" && !options.early) await closeUp(page);
  await setOff(page);
  await routed(page);
  return arrive;
};
const face = (page, degrees) => page.evaluate((heading) => {
  state.compassHeadingTarget = heading;
  if (!Number.isFinite(state.compassHeading)) state.compassHeading = heading;
  state.compassLastEventAt = performance.now();
  startCompassSmoothing();
}, degrees);
async function walkTo(page, context, where) {
  await context.setGeolocation(where);
  await page.waitForFunction(([latitude, longitude]) => Math.abs(state.rawUserLocation.latitude - latitude) < 1e-6 && Math.abs(state.rawUserLocation.longitude - longitude) < 1e-6, [where.latitude, where.longitude]);
}
// The real engine makes its town in software here: about 5.5 seconds from the tap to the 3D map on an idle machine.
const navigating3d = (page) => expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 30_000 });
const isFlat = (page) => expect(stage(page)).toHaveAttribute("data-mode", "hidden");
// The close view of a place that is only looked at: the 3D map, with no navigation and so no way back to a flat one.
const closeUp = async (page) => {
  await navigating3d(page);
  await expect.poll(() => page.evaluate(() => nav3dOn())).toBe(false);
};
const rested = (page) => page.waitForFunction(() => { const { map } = placesMap3d; return Boolean(map?.state) && map.state.fade === 1 && !map.state.moving && map.state.led; }, null, { timeout: 30_000, polling: 100 });
// A finger or the mouse moves the 3D map.
async function drag(page, isMobile) {
  const [x, y] = [isMobile ? 180 : 640, 170];
  if (isMobile) {
    const touch = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
    await send("touchStart", [{ x, y, id: 0 }]);
    for (let i = 1; i <= 8; i += 1) await send("touchMove", [{ x: x - 12 * i, y: y + 4 * i, id: 0 }]);
    await send("touchEnd", []);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y + 30, { steps: 8 });
    await page.mouse.up();
  }
}
// The walker's mark has finished gliding to its fix.
const glided = (page) => page.waitForFunction(() => !state.locationGlide);
// All that the 3D picture is going to show is painted, and it is at rest.
const painted = async (page, { led = true } = {}) => {
  if (led) await rested(page);
  await page.waitForFunction(() => placesMap3d.map.state.detailed && !placesMap3d.map.state.moving, null, { timeout: 60_000, polling: 100 });
};
// The compass bearing at the top of the flat map.
const bearingUp = (page) => page.evaluate(() => Math.round((360 - navigationMapRotationDegrees()) % 360 + 360) % 360);
const camera = (page) => page.evaluate(() => ({ ...state.viewport }));

test("map controls stay individually tappable and keyboard navigation works on a raised town", async ({ page }) => {
  await open(page, "/places/loughton/", { engine: "real", drawn: true });
  await page.waitForFunction(() => {
    const map = placesMap3d.map;
    return map?.bearing != null && map.state.fade === 1 && !map.state.moving;
  }, null, { timeout: 60_000 });
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  const control = async (id) => {
    const el = page.locator(id);
    await expect(el).toBeVisible();
    expect(await el.evaluate((node) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return width >= 44 && height >= 44 && node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }), id + " receives its own tap").toBe(true);
  };
  await control("#recentreMapButton");
  await control("#northButton");
  await expect(page.locator("#northButton .north-letter")).toHaveText("N");
  await expect.poll(() => page.evaluate(() => {
    const m = new DOMMatrix(getComputedStyle(els.northButton.firstElementChild).transform);
    return Math.abs(shortestCompassDelta(Math.atan2(m.b, m.a) * 180 / Math.PI, placesMap3d.map.bearing));
  })).toBeLessThan(0.6);
  await control("#mapModeButton");
  await control("#mapZoomIn");
  await control("#mapZoomOut");
  await page.locator("#northButton").click();
  await expect.poll(() => page.evaluate(() => Math.abs((placesMap3d.map.bearing + 180) % 360 - 180))).toBeLessThan(0.6);
  await expect(page.locator("#northButton")).toBeHidden();
  const distance = await page.evaluate(() => placesMap3d.map.state.dist);
  await page.locator("#mapZoomIn").click();
  await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist)).toBeLessThan(distance * 0.95);
  await page.waitForFunction(() => !placesMap3d.map.state.moving);
  await control("#walkBackButton");
  await control("#recentreMapButton");
  const centre = await page.evaluate(() => placesMap3d.map.state.at);
  await page.locator(".map-stage").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.evaluate(([x, z]) => Math.hypot(placesMap3d.map.state.at[0] - x, placesMap3d.map.state.at[1] - z), centre)).toBeGreaterThan(0.01);
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  await page.locator("#mapModeButton").click();
  await isFlat(page);
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  await expect(page.locator("#mapModeButton")).toHaveAccessibleName("Show 3D map");
  await control("#mapZoomIn");
  const flatScale = (await camera(page)).scale;
  await page.locator("#mapZoomIn").click();
  await expect.poll(async () => (await camera(page)).scale).toBeGreaterThan(flatScale * 1.1);
  await page.waitForFunction(() => !state.viewportAnimationTo);
  const flatCentre = await camera(page);
  await page.locator(".map-stage").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Math.abs((await camera(page)).tx - flatCentre.tx)).toBeGreaterThan(8);
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  await page.locator("#mapModeButton").click();
  await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 30_000 });
});

test("GPS outside a raised town centres the same town panel on the flat renderer", async ({ page }) => {
  await open(page, "/places/epping/", { engine: "real", drawn: true });
  await page.waitForFunction(() => placesMap3d.map?.bearing != null && placesMap3d.map.state.fade === 1 && !placesMap3d.map.state.moving, null, { timeout: 60_000 });
  await expect(page.locator("#inspectorTitle")).toHaveText("Epping");
  const href = page.url();
  const preference = await page.evaluate(() => map3dPreferenceAlways());
  await page.locator("#recentreMapButton").click();
  await isFlat(page);
  await expect(page.locator("#inspectorTitle")).toHaveText("Epping");
  expect(page.url()).toBe(href);
  expect(await page.evaluate(() => map3dPreferenceAlways())).toBe(preference);
  await expect.poll(() => page.evaluate(() => {
    const p = worldToScreen(state.userLocation.point), r = bestVisibleCanvasRect();
    return Math.hypot(p.x - (r.x + r.width / 2), p.y - (r.y + r.height / 2)) / r.width;
  })).toBeLessThan(0.25);
  await expect(page.locator("#mapModeButton")).toBeVisible();
});

test("without a GPS fix the map does not ask until the actual location control is pressed", async ({ page, context }) => {
  await context.clearPermissions();
  await page.addInitScript((here) => {
    localStorage.setItem("ff-location-v1", "declined");
    window.__gpsRequests = 0;
    window.__gpsFix = false;
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      getCurrentPosition(onFix, onError) {
        window.__gpsRequests++;
        if (window.__gpsFix) onFix({ coords: here, timestamp: Date.now() });
        else onError({ code: 1, message: "Permission denied" });
      },
      watchPosition() { return 1; },
      clearWatch() {},
    }});
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (options) => options.name === "geolocation" ? Promise.resolve({ state: "prompt" }) : query(options);
  }, HERE);
  await open(page, "/nearby?show=pubs", { view: "auto", on: null });
  const gps = page.getByRole("button", { name: "Use GPS to show my location" }).and(page.locator("#recentreMapButton"));
  await expect(gps).toBeVisible();
  expect(await page.evaluate(() => window.__gpsRequests)).toBe(0);
  await gps.click();
  await expect.poll(() => page.evaluate(() => window.__gpsRequests)).toBe(1);
  await expect(gps).toBeVisible();
  await expect(page.locator("#inspectorTitle")).toHaveText("Pubs & bars");
  expect(await page.evaluate(() => state.selected)).toBeNull();

  // A subsequent deliberate place tap is still not permission to request GPS.
  // With permission denied, the list is based on the High Beach fallback, not the granted Loughton fix.
  const fallbackPub = "Kings Oak Hotel (2009)";
  await page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: fallbackPub }).first().click();
  await expect(page.locator("#inspectorTitle")).toHaveText(fallbackPub);
  expect(await page.evaluate(() => window.__gpsRequests)).toBe(1);
  const depth = await page.evaluate(() => navDepth());
  await page.evaluate(() => { window.__gpsFix = true; });
  await gps.click();
  await expect.poll(() => page.evaluate(() => window.__gpsRequests)).toBe(2);
  await expect.poll(() => page.evaluate(() => [hasRealLocation(), Boolean(history.state?.ffTapDirections), navDepth(), nav3d.key])).toEqual([true, true, depth, ""]);
  await expect(page.locator("#inspectorTitle")).toHaveText(fallbackPub);
});

test("the Saved for offline notice leaves accessible map controls tappable", async ({ page }) => {
  await open(page, "/nearby?show=pubs", { view: "auto", on: null });
  await page.waitForFunction(() => !els.recentreMapButton.hidden);
  await settleMapIconsAndDraw(page);
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    localStorage.removeItem(OFFLINE_SAVED_TOAST_KEY);
    showOfflineSavedToastOnce();
  });
  const banner = page.locator("#offlineSavedBanner");
  await expect(banner).toBeVisible();
  const overlaps = await page.evaluate(() => {
    const B = document.getElementById("offlineSavedBanner").getBoundingClientRect();
    return ["recentreMapButton", "northButton", "mapModeButton", "mapZoomIn", "mapZoomOut"].flatMap(id => {
      const el = document.getElementById(id), b = el.getBoundingClientRect();
      if (!b.width || !b.height) return [];
      const hit = el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      const overlap = b.left < B.right && B.left < b.right && b.top < B.bottom && B.top < b.bottom;
      return hit && !overlap ? [] : [id];
    });
  });
  expect(overlaps).toEqual([]);
  await banner.locator("button").click();
  await expect(banner).toBeHidden();
});

test.describe("Location tap directions", () => {
  test.beforeEach(async ({ page }) => {
    // The selection and route tests have no dependency on live departure calls.
    await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: { departures: [] } }));
  });
  async function assertPubPointer(page) {
    // Observe the actual overlay paint, for precisely this landmark. The page's own image stays in
    // the heading, distinct from the beer glyph drawn in the pointer on either renderer.
    const sources = () => page.evaluate((href) => {
      const found = [];
      const landmark = drawLandmarkIcon, image = drawPngMapIcon, read = getMapImage;
      let pub = false;
      window.drawLandmarkIcon = function (ctx, place, ...args) { const before = pub; pub = placePagePath(place) === href; try { return landmark(ctx, place, ...args); } finally { pub = before; } };
      window.drawPngMapIcon = function (ctx, src, ...args) { if (pub) found.push(src); return image(ctx, src, ...args); };
      window.getMapImage = function (src) { if (pub && src.includes("/places/")) found.push(src); return read(src); };
      try { drawOverlay(); } finally { window.drawLandmarkIcon = landmark; window.drawPngMapIcon = image; window.getMapImage = read; }
      return [...new Set(found)];
    }, PUB.page);
    await expect.poll(sources, { message: "actual pub pointer uses beer, never its individual building painting" }).toEqual(["data/icons/beer.png"]);
    await expect(page.locator("#inspectorTitleEmoji img").first()).toHaveAttribute("src", /data\/icons\/places\/pub-plume-of-feathers\.webp/);
  }
  async function assertPicked(page, depth, in3d) {
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await expect(page).toHaveURL(new RegExp(PUB.page));
    await expect.poll(() => page.evaluate(() => ({ depth: navDepth(), walking: history.state?.ffWalk, key: nav3d.key, automatic: nav3d.automatic }))).toEqual({ depth: depth + 1, walking: true, key: in3d ? await page.evaluate(() => nav3dKeyOf()) : "", automatic: in3d });
    await routed(page);
    if (in3d) await navigating3d(page);
    else await isFlat(page);
    await expect(page.getByRole("button", { name: /^Start walking there, / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Recentre directions, / })).toBeVisible();
  }
  for (const view of ["auto", "always"]) {
    test(`${view}: tapping a 3D town location starts directions and Back is one step`, async ({ page }) => {
      await open(page, "/places/loughton/nearby/", { view, on: null });
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      await page.waitForFunction(() => canGuideToPlaces());
      const depth = await page.evaluate(() => navDepth());
      // A real renderer supplies this event after hit testing the building. This stand-in
      // exercises that same host entry point (the fake canvas has no real buildings).
      await page.evaluate((link) => window.__fake3d.host.onOpen({ kind: "place", slug: "loughton", link }), PUB.page);
      await assertPicked(page, depth, view === "always");
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/loughton\/nearby\/$/);
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      expect(await page.evaluate(() => nav3d.key)).toBe("");
      await page.goForward();
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      await isFlat(page);
      expect(await page.evaluate(() => nav3d.key)).toBe("");
    });
  }
  for (const back of ["browser", "in-app"]) test(`Auto: tapping Nearby's place row starts 2D directions with phone-driven perspective and ${back} Back restores its category`, async ({ page }) => {
    await open(page, "/nearby?show=pubs", { view: "auto", on: null });
    await page.waitForFunction(() => canGuideToPlaces());
    const depth = await page.evaluate(() => navDepth());
    await page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: PUB.name }).first().click();
    await assertPicked(page, depth, false);
    // The ordinary canvas can still be tilted, independently of the full textured renderer.
    const lift = (beta) => page.evaluate((b) => {
      window.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: null, beta: b, gamma: 0 }));
    }, beta);
    await lift(55);
    await expect.poll(() => page.evaluate(() => state.renderedTiltRotateXDeg)).toBeGreaterThan(55);
    await isFlat(page);
    await routed(page);
    expect(await page.evaluate(() => [nav3d.key, navDepth(), Boolean(history.state?.ffWalk)])).toEqual(["", depth + 1, true]);
    await lift(0);
    await expect.poll(() => page.evaluate(() => state.renderedTiltRotateXDeg)).toBe(0);
    await isFlat(page);
    if (back === "browser") await page.goBack();
    else await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/nearby\?show=pubs$/);
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await expect.poll(() => page.evaluate(() => [...state.overviewFilters])).toEqual(["pubs"]);
    await expect(page.locator("#inspectorTitle")).toContainText("Pubs & bars");
  });
  test("with the phone raised, a 3D town gives way to the flat map already leaning back, not to one seen from overhead", async ({ page }) => {
    await open(page, "/places/loughton/pubs/", { view: "auto", on: null });
    await page.waitForFunction(() => canGuideToPlaces());
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const raise = () => window.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: null, beta: 55, gamma: 0 }));
      raise();
      window.__raised = setInterval(raise, 200);
      window.__tilts = [];
      const sample = () => {
        if (stage.dataset.mode !== "town") window.__tilts.push(tiltRotateXDeg());
        window.__tiltFrame = requestAnimationFrame(sample);
      };
      const stage = document.getElementById("placesMapStage");
      sample();
    });
    await page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: PUB.name }).first().click();
    await isFlat(page);
    await expect.poll(() => page.evaluate(() => state.renderedTiltRotateXDeg)).toBeGreaterThan(45);
    await waitForFrames(page, 10);
    const tilts = await page.evaluate(() => { cancelAnimationFrame(window.__tiltFrame); clearInterval(window.__raised); return window.__tilts; });
    expect(tilts.length).toBeGreaterThan(0);
    expect(Math.min(...tilts), "the camera makes one move: never down to overhead and then back up").toBeGreaterThan(45);
  });
  test("a deliberate Settings change applies to the same active route when returning, without another history step", async ({ page }, testInfo) => {
    await open(page, "/nearby?show=pubs", { view: "auto", on: null });
    await page.waitForFunction(() => canGuideToPlaces());
    const depth = await page.evaluate(() => navDepth());
    const row = page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: PUB.name }).first();
    await expect(row.locator(".nearest-icon img")).toHaveAttribute("src", "data/icons/beer.png");
    await expect(row.locator(".nearest-icon img")).toHaveAttribute("alt", "");
    await expect(row).toContainText(PUB.name);
    await row.click();
    await assertPicked(page, depth, false);
    await assertPubPointer(page);
    if (process.env.FF_NAV_PREVIEW) await page.screenshot({ path: testInfo.outputPath("auto-navigation.png") });
    await page.locator("#settingsToggle").click();
    await page.locator('input[name="settingsMap3d"][value="always"]').check();
    await page.goBack();
    await assertPicked(page, depth, true);
    await assertPubPointer(page);
    await page.locator("#settingsToggle").click();
    await page.locator('input[name="settingsMap3d"][value="auto"]').check();
    await page.goBack();
    await assertPicked(page, depth, false);
    // History traversal away and back is no new permission or request to resume 3D.
    await page.goBack();
    await page.goForward();
    await isFlat(page);
    expect(await page.evaluate(() => nav3d.key)).toBe("");
  });
  test("Always with 3D navigation disabled: tapping a Search result starts flat directions", async ({ page }) => {
    await open(page, "/nearby/search", { view: "always", on: false });
    await page.waitForFunction(() => canGuideToPlaces());
    await page.locator("#mapSearchInput").fill(PUB.name);
    const depth = await page.evaluate(() => navDepth());
    await page.locator('#inspectorBody [data-search-type="landmark"]').filter({ hasText: PUB.name }).first().click();
    await assertPicked(page, depth, false);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby\/search/);
  });
  test("Always: tapping a flat map pin starts 3D navigation", async ({ page }) => {
    await open(page, "/nearby?show=pubs", { view: "always", on: null });
    await page.waitForFunction(() => canGuideToPlaces());
    await waitForUiToSettle(page);
    // Find the actual hit-tested marker, not a synthetic call to the selection handler.
    const pin = await page.evaluate((pagePath) => {
      const item = state.landmarks.find((p) => placePagePath(p) === pagePath);
      if (!item) return null;
      stopViewportAnimation();
      fitToPoints([item.point], false, { animate: false, focusVisibleArea: true });
      draw();
      const size = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED;
      const marker = buildMapMarkers(activeIconLookup(), worldToScreen).find((mark) => mark.items.length === 1 && mark.items[0] === item);
      if (!marker) return null;
      const pt = { x: marker.screenPt.x, y: marker.screenPt.y - size * 0.416 };
      return findHit(pt, screenToWorld(pt.x, pt.y))?.item === item ? pt : null;
    }, PUB.page);
    expect(pin, "actual unclustered pub marker is hit-testable").not.toBeNull();
    const depth = await page.evaluate(() => navDepth());
    await tapCanvasPoint(page, pin);
    await assertPicked(page, depth, true);
  });
  test("a location tapped without a fix shows details and does not ask for location", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "denied");
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (what) => what?.name === "geolocation" ? Promise.resolve({ state: "denied", onchange: null }) : query(what);
      window.__positionAsks = 0;
      navigator.geolocation.getCurrentPosition = () => { window.__positionAsks += 1; };
      navigator.geolocation.watchPosition = () => { window.__positionAsks += 1; return 1; };
    });
    await open(page, "/places/loughton/", { view: "auto", on: null });
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    const before = await page.evaluate(() => window.__positionAsks);
    await page.evaluate((link) => window.__fake3d.host.onOpen({ kind: "place", slug: "loughton", link }), PUB.page);
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await isFlat(page);
    await page.evaluate(() => window.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: null, beta: 55, gamma: 0 })));
    await expect.poll(() => page.evaluate(() => state.tiltBetaSensor)).toBe(55);
    // A pitch reading alone, without a position, cannot tilt the 2D camera.
    expect(await page.evaluate(() => [hasRealLocation(), tiltActive(), state.renderedTiltRotateXDeg, Boolean(history.state?.ffWalk), nav3d.key, window.__positionAsks])).toEqual([false, false, 0, false, "", before]);
    await expect(page.getByRole("button", { name: /Use my location/ })).toBeVisible();
  });
});

test.describe("3D navigation", () => {
  test("is on under 3D view for everyone who never touched it, goes with 3D view, and stays off once switched off @desktop", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "__FF_DEV_TOOLS_ALLOWED__", { value: false, writable: false }));
    await open(page, "/settings", { on: null, community: false, view: "auto" });
    await expect(toggle(page)).toBeChecked();
    await expect(page.locator("#settingsNav3dRow")).not.toContainText("Beta");
    await page.locator('input[name="settingsMap3d"][value="off"]').check();
    await expect(toggle(page)).toBeHidden();
    await page.locator('input[name="settingsMap3d"][value="auto"]').check();
    await toggle(page).click();
    await page.reload();
    await loaded(page);
    await expect(toggle(page)).not.toBeChecked();
  });

  test("starting to walk to a place goes to 3D with no setting touched", async ({ page }) => {
    await open(page, PUB.page, { on: null });
    await closeUp(page);
    await page.getByRole("button", { name: /^Start walking there, / }).click();
    await routed(page);
    await offer(page).click();
    await navigating3d(page);
    await expect(flat(page)).toBeVisible();
  });

  test("on a connection that saves data there is no 3D and the map stays flat, with the switch there to save it for later", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true, effectiveType: "4g" } }));
    await open(page, "/settings", { on: null });
    await expect(toggle(page)).toBeChecked();
    await expect(page.getByRole("button", { name: "Save now" })).toBeVisible();
    await goTo(page, PUB.page);
    await routed(page);
    await expect(offer(page)).toHaveCount(0);
    await isFlat(page);
  });

  test("with the switch off a place opened from a raised town is looked at close up, and walked to on the flat map with the usual pointer button", async ({ page }) => {
    await open(page, "/places/loughton/", { on: false });
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await goTo(page, PUB.page);
    await closeUp(page);
    await setOff(page);
    await routed(page);
    await expect(button(page)).toHaveAttribute("aria-label", "Recentre map");
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
    // The close look is the only visit: nothing navigates in 3D.
    expect((await calls(page)).filter((call) => call.startsWith("visit:"))).toEqual([`visit:${PUB.page}`]);
  });

  test("a place's page is flat with 3D offered, one tap goes into 3D and one comes back, by name and from the keyboard @desktop", async ({ page }) => {
    await openPub(page);
    await isFlat(page);
    await expect(offer(page)).toHaveText("3D");
    await expect(modeButton(page)).not.toHaveAttribute("aria-pressed", /.*/);
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
    const size = await modeButton(page).boundingBox();
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
    await modeButton(page).focus();
    await page.keyboard.press("Enter");
    await navigating3d(page);
    expect((await calls(page)).at(-1)).toBe(`visit:${PUB.page}`);
    await expect(flat(page)).toHaveText("2D");
    await expect(flat(page)).toBeFocused();
    await expect(page.locator("#walkBackButton")).toBeHidden();
    await page.keyboard.press("Enter");
    await isFlat(page);
    await expect(offer(page)).toBeFocused();
  });

  test("a reload is flat, and another place is not navigated to", async ({ page }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    await page.reload();
    await loaded(page);
    await routed(page);
    await isFlat(page);
    await offer(page).click();
    await navigating3d(page);
    await goTo(page, "/find/gunmakers-arms/");
    await closeUp(page);
    await setOff(page);
    await expect(offer(page)).toBeVisible();
  });

  test("Settings and Search opened over it and closed again leave it in 3D", async ({ page }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    await page.getByRole("link", { name: "Settings" }).or(page.getByRole("button", { name: "Settings" })).first().click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await page.goBack();
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await navigating3d(page);
    await expect(flat(page)).toBeVisible();
  });

  test("turned off in Settings it is gone, and the place is flat again", async ({ page }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    await goTo(page, "/settings");
    await toggle(page).click();
    await page.goBack();
    await isFlat(page);
    await expect(button(page)).toHaveAttribute("aria-label", "Recentre map");
  });

  test("while 3D is made ready the flat map stays usable and the button is busy, and choosing another place cancels it", async ({ page }) => {
    await openPub(page, { hold: true });
    await offer(page).click();
    await expect(modeButton(page)).toHaveAttribute("aria-busy", "true");
    await expect(modeButton(page).locator(".walk-chip-spinner")).toBeVisible();
    await isFlat(page);
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    // The engine is in and making the town when the reader goes elsewhere.
    await page.waitForFunction(() => Boolean(window.__fake3d));
    await goTo(page, "/find/gunmakers-arms/");
    await expect(modeButton(page)).not.toHaveAttribute("aria-busy", /.*/);
    await page.evaluate(() => window.__fake3d.finish());
    await waitForFrames(page, 10);
    // The other place is only looked at: the wait did not turn into navigation to it.
    await closeUp(page);
    await setOff(page);
    await expect(offer(page)).toBeVisible();
  });

  test("once made ready it goes into 3D in one move", async ({ page }) => {
    await openPub(page, { hold: true });
    await offer(page).click();
    await expect(modeButton(page)).toHaveAttribute("aria-busy", "true");
    await page.waitForFunction(() => Boolean(window.__fake3d));
    await page.evaluate(() => window.__fake3d.finish());
    await navigating3d(page);
    expect(await calls(page)).toEqual(["enter:loughton", `visit:${PUB.page}`]);
  });

  test("when the 3D map does not load the map stays flat, says so once, and can be tried again @desktop", async ({ page }) => {
    await openPub(page, { engine: "broken" });
    await offer(page).click();
    const notice = page.getByRole("alert").filter({ hasText: "The 3D map didn't load" });
    await expect(notice).toHaveText(/Tap 3D to try again/);
    await expect(notice).toHaveCount(1);
    await isFlat(page);
    await expect(offer(page)).toBeVisible();
    // The notice leaves the button free to be tapped.
    await page.unroute(ENGINE);
    await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
    await offer(page).click();
    await expect(notice).toHaveCount(0);
    await navigating3d(page);
  });

  test("a walk stop off every town's land is not offered in 3D", async ({ page, context }) => {
    // The second stop of this walk is out in the forest, beyond the towns' land.
    await open(page, "/walks/boudica-and-the-hillforts");
    await page.locator('#inspectorBody [data-walk-stop="1"]').click();
    await routed(page);
    await expect(button(page)).toHaveAttribute("aria-pressed", "true");
    await expect(offer(page)).toHaveCount(0);
  });

  test("starting a walk goes into 3D, stays there from stop to stop, and is flat again on the finish card", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest");
    await page.locator("[data-walk-start]").first().click();
    await navigating3d(page);
    expect(await mode(page)).toBe("place:loughton:walkstop:save-the-forest:0");
    await expect(flat(page)).toBeVisible();
    for (const [index, where] of [LOPPING_HALL, CHURCHYARD, at(51.6588, 0.049211)].entries()) {
      if (index) {
        await page.locator("[data-walk-next]").first().click();
        await expect.poll(() => mode(page)).toBe(`place:loughton:walkstop:save-the-forest:${index}`);
        expect((await calls(page)).at(-1)).toBe("visit:undefined");
      }
      await walkTo(page, context, where);
      await page.locator("[data-walk-reach]").click();
      if (index < 2) await navigating3d(page);
    }
    await expect(page.locator(".walk-complete-title")).toBeVisible();
    await isFlat(page);
    await expect(flat(page)).toHaveCount(0);
  });

  test("a stop opened from the list is flat, with 3D offered, and leaving a walk turns it off", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest");
    await page.locator('#inspectorBody [data-walk-stop="0"]').click();
    await isFlat(page);
    await offer(page).click();
    await navigating3d(page);
    await goTo(page, PUB.page);
    await closeUp(page);
    await goTo(page, "/walks/save-the-forest#stop-1");
    await isFlat(page);
    await expect(offer(page)).toBeVisible();
  });
});

test.describe("3D navigation repairs", () => {
  test("a tap on the waiting button cancels, and the map stays flat", async ({ page }) => {
    await openPub(page, { hold: true });
    await offer(page).click();
    await page.waitForFunction(() => Boolean(window.__fake3d));
    await page.getByRole("button", { name: "Loading 3D, tap to cancel" }).click();
    await page.evaluate(() => window.__fake3d.finish());
    await waitForFrames(page, 10);
    await isFlat(page);
    await expect(offer(page)).toBeVisible();
  });

  test("a screen reader is told when a started walk turns 3D on, and when the map is flat again", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest");
    await page.locator("[data-walk-start]").first().click();
    await navigating3d(page);
    await expect(page.locator("#aheadHintStatus")).toHaveText("3D map showing");
    await flat(page).click();
    await expect(page.locator("#aheadHintStatus")).toHaveText("Flat map");
  });

  test("Flat with the panel minimised frames for the panel as it is, so the flat map moves once", async ({ page }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    await page.evaluate(() => setInspectorMinimized(true));
    await waitForUiToSettle(page);
    await flat(page).click();
    await isFlat(page);
    await waitForUiToSettle(page);
    const framed = await camera(page);
    // The app's own framing of the way for this panel, as the next fix would make it: there is nothing left to move.
    await page.evaluate(() => ensureUserAndSelectionVisible({ force: true, animate: false }));
    const again = await camera(page);
    expect(again.scale / framed.scale).toBeCloseTo(1, 2);
    expect(Math.hypot(again.tx - framed.tx, again.ty - framed.ty)).toBeLessThan(4);
  });

  test("the failure notice leaves the pointer and north buttons usable", async ({ page }) => {
    await openPub(page, { engine: "broken" });
    await offer(page).click();
    const notice = page.locator("#nav3dNotice");
    await expect(notice).toBeVisible();
    // The reader moves a map that the compass has turned, which brings the north button.
    await face(page, 90);
    await page.evaluate(() => { beginFreePan(); requestDraw(); });
    await expect(page.locator("#northButton")).toBeVisible();
    for (const id of ["#recentreMapButton", "#northButton"]) {
      const [under, over] = [await page.locator(id).boundingBox(), await notice.boundingBox()];
      expect(under.y + under.height <= over.y || over.y + over.height <= under.y || under.x + under.width <= over.x || over.x + over.width <= under.x, id).toBe(true);
    }
    await page.locator("#northButton").click();
  });

  test("the notice says nothing of trying again where 3D cannot be made, and goes with the page", async ({ page }) => {
    const arrive = await openPub(page, { engine: "refused" });
    await offer(page).click();
    arrive();
    await expect(page.locator("#nav3dNotice")).toContainText("staying flat.");
    await expect(page.locator("#nav3dNotice")).not.toContainText("try again");
    await goTo(page, "/nearby");
    await expect(page.locator("#nav3dNotice")).toHaveCount(0);
  });

  test("the pointer button does not look for its side again while the reader is turning the map in 3D", async ({ page }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    const looks = await page.evaluate(() => new Promise((done) => {
      const real = window.routeDrawnUnder;
      let count = 0;
      window.routeDrawnUnder = (box) => { count += 1; return real(box); };
      let frame = 0;
      const turn = () => {
        state.compassHeading = (frame * 12) % 360;
        syncLocationButton();
        if ((frame += 1) < 90) requestAnimationFrame(turn);
        else done(count);
      };
      turn();
    }));
    expect(looks).toBeLessThanOrEqual(4);
  });
});

test.describe("3D navigation on the real 3D map", () => {
  const you = (page) => page.evaluate(() => placesMap3d.map.state.you.foot);
  const yaw = (page) => page.evaluate(() => placesMap3d.map.state.yaw);
  const around = (angle) => Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
  const onRoute = (page) => page.evaluate(() => { const box = els.recentreMapButton.getBoundingClientRect(); const stageBox = els.mapStage.getBoundingClientRect(); return routeDrawnUnder({ left: box.left - stageBox.left, right: box.right - stageBox.left, top: box.top - stageBox.top, bottom: box.bottom - stageBox.top }); });
  test("laid flat it looks straight down on the way, and lifted it leans back, as the Nearby map does", async ({ page }) => {
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await rested(page);
    const held = async (beta) => {
      await page.evaluate((value) => {
        clearInterval(window.__sensor);
        window.__sensor = setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: null, beta: value, gamma: 0 })), 50);
      }, beta);
      let was = NaN;
      await expect.poll(async () => {
        const now = await page.evaluate(() => [placesMap3d.map.lens.lean, tiltRotateXDeg()]);
        const still = Math.abs(now[0] - was[0]) < 0.001 && Math.abs(now[1] - was[1]) < 0.1;
        was = now;
        return still;
      }, { intervals: [500], timeout: 20_000 }).toBe(true);
      return was;
    };
    const [flatDepth, flatNearby] = await held(2);
    const [liftedDepth, liftedNearby] = await held(60);
    // The Nearby map leans further back as the phone is lifted; the 3D way does the same.
    expect(liftedNearby).toBeGreaterThan(flatNearby + 30);
    expect(flatDepth).toBeGreaterThan(0.95);
    expect(liftedDepth).toBeLessThan(flatDepth - 0.2);
  });

  test("follows the walker and the phone, comes back to the route after a drag, and leaves the flat map following with no jump @desktop", async ({ page, context, isMobile }) => {
    await openPub(page, { engine: "real" });
    await face(page, 90);
    await offer(page).click();
    await rested(page);
    // Its side is chosen once the reader has been facing one way for a moment.
    await expect.poll(() => onRoute(page)).toBe(false);
    await expect.poll(async () => around(await yaw(page) + Math.PI / 2)).toBeLessThan(0.05);
    await face(page, 180);
    await expect.poll(async () => around(await yaw(page) + Math.PI)).toBeLessThan(0.05);
    // Even when already facing due north, the compass is available to lock north without stopping the route.
    await face(page, 0);
    await expect.poll(() => page.evaluate(() => Math.abs(shortestCompassDelta(placesMap3d.map.bearing, 0)))).toBeLessThan(0.2);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.canFollowHeading)).toBe(true);
    await expect(page.getByRole("button", { name: "Face north", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Face north" }).click();
    await face(page, 180);
    await expect.poll(() => page.evaluate(() => Math.abs(shortestCompassDelta(state.compassHeading, 180)))).toBeLessThan(1);
    await expect.poll(async () => around(await yaw(page))).toBeLessThan(0.05);
    expect(await page.evaluate(() => [placesMap3d.map.northLocked, placesMap3d.map.state.led, Boolean(nav3d.key)])).toEqual([true, true, true]);
    await page.getByRole("button", { name: "Follow phone heading" }).click();
    await expect.poll(async () => around(await yaw(page) + Math.PI)).toBeLessThan(0.05);
    expect(await page.evaluate(() => placesMap3d.map.state.led)).toBe(true);
    const before = await you(page);
    const ground = await page.evaluate(([latitude, longitude]) => placesMap3d.map.place(longitude, latitude), [PUB.latitude, PUB.longitude]);
    await walkTo(page, context, at(51.6547, 0.0653));
    await expect.poll(async () => {
      const pub = await page.evaluate(([latitude, longitude]) => placesMap3d.map.place(longitude, latitude), [PUB.latitude, PUB.longitude]);
      return Math.hypot(pub[0] - ground[0], pub[1] - ground[1]);
    }).toBeGreaterThan(3);
    expect(before).toBeTruthy();

    await drag(page, isMobile);
    const back = page.getByRole("button", { name: "Back to route" });
    await expect(back).toBeVisible();
    await expect(page.locator("#walkBackButton")).toBeVisible();
    await expect(button(page)).toBeVisible();
    await back.click();
    await expect(flat(page)).toBeVisible();

    // The flat map follows the walker's mark as it glides: wait for that before looking for a jump.
    await glided(page);
    await flat(page).click();
    await isFlat(page);
    await expect.poll(() => bearingUp(page)).toBe(180);
    await expect(offer(page)).toBeVisible();
    expect(await page.evaluate(() => [state.freePan, state.userHeading])).toEqual([false, null]);
    const framed = await camera(page);
    await waitForUiToSettle(page);
    const later = await camera(page);
    expect(later.scale / framed.scale).toBeCloseTo(1, 1);
    expect(Math.hypot(later.tx - framed.tx, later.ty - framed.ty)).toBeLessThan(12);
  });

  // Every frame from here on: what the app has on the 3D map, its picture's fade and how far off its camera is. And how that
  // picture and the app stood whenever it was entered again.
  const watch = (page) => page.evaluate(() => {
    window.__frames = [];
    window.__entries = [];
    const { map } = placesMap3d;
    const enter = map.enter.bind(map);
    map.enter = (where) => { window.__entries.push({ app: placesMap3d.mode, fade: map.state.fade }); return enter(where); };
    const step = () => {
      const seen = placesMap3d.map?.state;
      if (seen) window.__frames.push({ app: placesMap3d.mode, fade: seen.fade, dist: seen.dist });
      if (window.__watch) requestAnimationFrame(step);
    };
    window.__watch = true;
    requestAnimationFrame(step);
  });
  const watched = (page) => page.evaluate(() => { window.__watch = false; return { frames: window.__frames, entries: window.__entries }; });

  for (const compass of [false, true]) {
    test(`with motion, leaving and coming straight back goes out once and comes in once, ${compass ? "turned to the compass" : "north up"} @desktop`, async ({ page }) => {
      await openPub(page, { engine: "real" });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      if (compass) await face(page, 90);
      await offer(page).click();
      await rested(page);
      const there = await page.evaluate(() => placesMap3d.map.state.dist);
      await watch(page);
      const busy = await page.evaluate(() => new Promise((done) => {
        document.getElementById("mapModeButton").click();
        let n = 0;
        const frame = () => {
          if ((n += 1) < 3) requestAnimationFrame(frame);
          else { document.getElementById("mapModeButton").click(); done(document.getElementById("mapModeButton").getAttribute("aria-busy")); }
        };
        requestAnimationFrame(frame);
      }));
      expect(busy).toBe("true");
      await navigating3d(page);
      await rested(page);
      const { frames, entries } = await watched(page);
      // Out of the place, then into it again.
      const left = frames.findIndex((frame) => !frame.app.startsWith("place:"));
      const back = frames.findIndex((frame, i) => i > left && frame.app.startsWith("place:"));
      expect(left, "it leaves").toBeGreaterThanOrEqual(0);
      expect(back).toBeGreaterThan(left);
      const [out, within] = [frames.slice(left, back), frames.slice(back)];
      expect(within.filter((frame) => !frame.app.startsWith("place:")), "and comes in once").toEqual([]);
      const pairs = (list) => list.slice(1).map((now, i) => [now, list[i]]);
      expect(pairs(out).filter(([now, was]) => now.fade > was.fade), "no blink on the way out").toEqual([]);
      expect(pairs(out).filter(([now, was]) => now.dist > was.dist * 1.01), "no rise on the way out").toEqual([]);
      // Entered once, and not before the way out was over: faded right off, or landed as the flat map.
      expect(entries.map((entry) => entry.app), "from the flat map").toEqual(["hidden"]);
      if (compass) expect(entries[0].fade, "faded right off").toBe(0);
      expect(pairs(within).filter(([now, was]) => now.fade < was.fade), "it only fades in").toEqual([]);
      const finalDistance = await page.evaluate(() => placesMap3d.map.state.dist);
      // The old whole-town starting shot always zoomed in. The actual flat route can be closer
      // than the 3D framing, so require the same unbroken move toward the real endpoint in either direction.
      const firstDistance = within[0].dist;
      const nearer = finalDistance <= firstDistance;
      expect(pairs(within).filter(([now, was]) => nearer ? now.dist > was.dist * 1.01 : now.dist < was.dist / 1.01), "one move toward the final framing").toEqual([]);
      expect(within.filter(frame => frame.dist < Math.min(firstDistance, finalDistance) / 1.01 || frame.dist > Math.max(firstDistance, finalDistance) * 1.01), "no overshoot or intermediate wider shot").toEqual([]);
      expect(finalDistance / there).toBeCloseTo(1, 1);
    });
  }

  // The owner's file stands the painted pub far from the real one here: it cannot be what the way goes to.
  test("a pub whose painted building stands far off keeps its pin where the way ends @desktop", async ({ page }) => {
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-plume-of-feathers", eastMetres: 200 }] } }));
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await rested(page);
    await page.waitForFunction((link) => placesMap3d.map.monuments("loughton").some((mark) => mark.link === link), PUB.page, { timeout: 30_000 });
    await rested(page);
    // How much is painted over the map in the head of a pin that points at the pub's real place.
    const pin = () => page.evaluate(([latitude, longitude]) => {
      const [x, y] = placesMap3d.map.place(longitude, latitude);
      const over = document.getElementById("overlayCanvas");
      const by = over.width / over.getBoundingClientRect().width;
      const { data } = over.getContext("2d").getImageData((x - 10) * by, (y - 38) * by, 20 * by, 24 * by);
      return data.filter((value, i) => i % 4 === 3 && value > 200).length / (data.length / 4);
    }, [PUB.latitude, PUB.longitude]);
    await expect.poll(pin).toBeGreaterThan(0.5);
  });

  test("a tap on the button while the 3D map is still going leaves the flat map", async ({ page }) => {
    await openPub(page, { engine: "real" });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await offer(page).click();
    await rested(page);
    await page.evaluate(() => { for (let i = 0; i < 3; i += 1) document.getElementById("mapModeButton").click(); });
    await isFlat(page);
    await waitForUiToSettle(page);
    await isFlat(page);
    await expect(offer(page)).toBeVisible();
  });

  test("after a check-in it goes on following the walker and the phone", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest", { engine: "real" });
    await page.locator("[data-walk-start]").first().click();
    await rested(page);
    await walkTo(page, context, LOPPING_HALL);
    await page.locator("[data-walk-reach]").click();
    await glided(page);
    await rested(page);
    const you = () => page.evaluate(() => placesMap3d.map.state.you.foot);
    const yaw = () => page.evaluate(() => placesMap3d.map.state.yaw);
    const ground = () => page.evaluate(() => placesMap3d.map.place(0.0534841, 51.645594));
    await face(page, 90);
    await expect.poll(async () => Math.abs(await yaw() + Math.PI / 2)).toBeLessThan(0.05);
    const before = await ground();
    await walkTo(page, context, at(51.6466, 0.0556));
    await expect.poll(async () => { const now = await ground(); return Math.hypot(now[0] - before[0], now[1] - before[1]); }).toBeGreaterThan(10);
    expect(await you()).toBeTruthy();
  });

  test("with reduced motion the camera is at the way at once", async ({ page }) => {
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await navigating3d(page);
    await rested(page);
    const there = await page.evaluate(() => placesMap3d.map.state.dist);
    await waitForFrames(page, 10);
    expect(await page.evaluate(() => placesMap3d.map.state.dist)).toBe(there);
  });
});

test.describe("3D navigation screens", () => {
  const settingsRow = async (page, on) => {
    await open(page, "/settings", { on });
    await toggle(page).scrollIntoViewIfNeeded();
    await expect(toggle(page)).toBeChecked({ checked: on });
    await settleMapIconsAndDraw(page);
  };
  test("snapshot: settings, 3D navigation off", async ({ page }) => {
    await settingsRow(page, false);
    await expect(page).toHaveScreenshot("3d-nav-settings-off.png");
  });
  test("snapshot: settings, 3D navigation on", async ({ page }) => {
    await settingsRow(page, true);
    await expect(page).toHaveScreenshot("3d-nav-settings-on.png");
  });
  test("snapshot: a place, 3D offered", async ({ page }) => {
    await openPub(page);
    await expect(offer(page)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-offer.png");
  });
  test("snapshot: a place, 3D being made ready", async ({ page }) => {
    await openPub(page, { hold: true });
    await offer(page).click();
    await expect(modeButton(page)).toHaveAttribute("aria-busy", "true");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-waiting.png");
  });
  test("snapshot: a place, 3D failed to load", async ({ page }) => {
    await openPub(page, { engine: "broken" });
    await offer(page).click();
    await expect(page.getByRole("alert").filter({ hasText: "The 3D map didn't load" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-failed.png");
  });
  const drawnPlace = async (page) => {
    // Nothing is put on the screen while the way is set out: then one frame of where that has come to.
    await openPub(page, { engine: "real", drawn: true, unseen: true, early: true });
    await offer(page).click();
    await painted(page);
    await lookNow(page);
    await painted(page);
    await waitForUiToSettle(page);
  };
  test("snapshot: a place, 3D cannot be made", async ({ page }) => {
    const arrive = await openPub(page, { engine: "refused" });
    await offer(page).click();
    arrive();
    await expect(page.locator("#nav3dNotice")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-refused.png");
  });
  test("snapshot: a place, 3D offered in the dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openPub(page);
    await expect(offer(page)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-offer-dark.png");
  });
  test("snapshot: navigating in 3D to a place in the dark", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await drawnPlace(page);
    await expect(flat(page)).toBeVisible();
    await expect(page).toHaveScreenshot("3d-nav-place-dark.png");
  });
  test("snapshot: a walker out of range, 3D navigation to be stopped", async ({ page, context }) => {
    await openPub(page);
    await offer(page).click();
    await navigating3d(page);
    // 900 m from any town's land, and still on the app's map.
    await walkTo(page, context, at(51.698, 0.082));
    await isFlat(page);
    await glided(page);
    await expect(page.getByRole("button", { name: "Stop 3D navigation" })).toHaveText("2D");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("3d-nav-stop.png");
  });
  test("snapshot: navigating in 3D to a place", async ({ page }) => {
    await drawnPlace(page);
    await expect(flat(page)).toBeVisible();
    await expect(page).toHaveScreenshot("3d-nav-place.png");
  });
  test("snapshot: navigating in 3D, moved away from the route", async ({ page, isMobile }) => {
    // Nothing is put on the screen until the hand takes the map: what is looked at is where it is left.
    await openPub(page, { engine: "real", drawn: true, unseen: true, early: true });
    await offer(page).click();
    await painted(page);
    await look(page);
    await drag(page, isMobile);
    await expect(page.getByRole("button", { name: "Back to route" })).toBeVisible();
    // A map that a hand has moved is no longer led.
    await painted(page, { led: false });
    await expect(page).toHaveScreenshot("3d-nav-moved-away.png");
  });
  test("snapshot: navigating in 3D to a walk stop", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest", { engine: "real", drawn: true, unseen: true });
    await page.locator("[data-walk-start]").first().click();
    await painted(page);
    await routed(page);
    // Nothing is put on the screen while the town is made and the way is set out: then one frame of where that has come to.
    await lookNow(page);
    await painted(page);
    await waitForUiToSettle(page);
    await expect(flat(page)).toBeVisible();
    await expect(page).toHaveScreenshot("3d-nav-walk-stop.png");
  });
  test("snapshot: navigating in 3D, a walk stop reached", async ({ page, context }) => {
    await context.setGeolocation(WALK_START);
    await open(page, "/walks/save-the-forest", { engine: "real", drawn: true, unseen: true });
    await page.locator("[data-walk-start]").first().click();
    // Unseen while the town is made. The walk to the stop is drawn: where the camera comes to rest goes by the frames it was led in.
    await rested(page);
    await lookNow(page);
    await walkTo(page, context, LOPPING_HALL);
    await page.locator("[data-walk-reach]").click();
    await glided(page);
    await painted(page);
    await waitForUiToSettle(page);
    await expect(flat(page)).toBeVisible();
    await expect(page).toHaveScreenshot("3d-nav-walk-reached.png");
  });
});

// Software drawing is stubbed out: what is counted is how often the map asks to be drawn.
test.describe("what 3D navigation costs, and the trees round the walker", () => {
  const frames = (page, ms) => page.evaluate((time) => new Promise((done) => {
    let [drawn, frame] = [0, false];
    const names = ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"];
    const was = names.map((name) => WebGL2RenderingContext.prototype[name]);
    names.forEach((name) => { WebGL2RenderingContext.prototype[name] = () => { frame = true; }; });
    const from = performance.now();
    const tick = () => {
      if (frame) drawn += 1;
      frame = false;
      if (performance.now() - from < time) return requestAnimationFrame(tick);
      names.forEach((name, i) => { WebGL2RenderingContext.prototype[name] = was[i]; });
      done((drawn * 1000) / (performance.now() - from));
    };
    requestAnimationFrame(tick);
  }), ms);
  const trees = (page) => page.evaluate(() => placesMap3d.map.state.trees);

  test("the forest's trees are all gone once the town is come near to, and back as it is backed out of", async ({ page }) => {
    await open(page, "/places/loughton/", { engine: "real", on: false });
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 60_000 });
    await expect.poll(async () => (await trees(page))?.thin, { timeout: 60_000 }).toBe(0);
    await page.mouse.move(120, 160);
    const wheel = async (by, until) => expect.poll(async () => { await page.mouse.wheel(0, by); return until(await trees(page)); }, { timeout: 60_000 }).toBe(true);
    await wheel(-200, ({ thin }) => thin === 1);
    await wheel(200, ({ thin }) => thin === 0);
  });

  // Which paintings of the ground close to were made while the way was shown, with the trees left off them.
  const led = async (page) => (await trees(page)).grounds.filter(Boolean).length;
  test("the forest's trees are all gone while the way is shown in 3D, and back once it ends, on the ground too", async ({ page }) => {
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await rested(page);
    await expect.poll(async () => (await trees(page)).thin, { timeout: 30_000 }).toBe(1);
    await expect.poll(() => led(page), { timeout: 30_000, message: "the ground is painted without them" }).toBeGreaterThan(0);
    // From the place to its town, raised as it was.
    await page.evaluate(() => handleOpenPath(`/places/${placesMapSlug(placesMap3d.mode)}/`));
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 30_000 });
    await expect.poll(async () => (await trees(page)).thin, { timeout: 30_000 }).toBe(0);
    await expect.poll(() => led(page), { timeout: 30_000, message: "and is painted with them again" }).toBe(0);
  });

  test("the trees are all gone too while the way is shown from another town", async ({ page, context }) => {
    await context.setGeolocation(at(51.6335, 0.0095));
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await rested(page);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.up), { timeout: 30_000 }).toBeNull();
    await expect.poll(async () => (await trees(page)).thin, { timeout: 30_000 }).toBe(1);
  });

  test("navigating draws at most about thirty frames a second, rests when the walker is still, and starts again as they walk on", async ({ page, context }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPub(page, { engine: "real" });
    await offer(page).click();
    await rested(page);
    await expect.poll(() => frames(page, 2000), { timeout: 40_000, message: "nothing is drawn while all is still" }).toBe(0);
    const walking = frames(page, 3000);
    for (let i = 1; i <= 3; i += 1) {
      await page.waitForTimeout(800);
      await context.setGeolocation(at(HERE.latitude + i * 0.00006, HERE.longitude + i * 0.0001));
    }
    const rate = await walking;
    expect(rate, "it is drawn as they walk").toBeGreaterThan(5);
    expect(rate, "and no oftener than about thirty times a second").toBeLessThan(36);
  });
});

test.describe("Camera handoff continuity", () => {
  // Use the actual renderer and real route, with movement enabled. Sampling three fixed landmarks says
  // where the two pictures disagree, independently of their different illustration styles.
  const watchGround = page => page.evaluate((points) => {
    window.__handoffTrace = [];
    window.__handoffStart = performance.now();
    window.__handoffRunning = true;
    const sample = () => {
      if (!window.__handoffRunning) return;
      const s = placesMap3d;
      const stage = document.getElementById("placesMapStage");
      const canvas = stage.querySelector("canvas");
      const fade = canvas && canvas.style.visibility !== "hidden" && stage.dataset.mode !== "hidden" ? Number(canvas.style.opacity || "0") : 0;
      const still = stage.querySelector(".places-map-still img.is-there");
      const dpr = pixelRatio();
      const flat = points.map(([lon, lat]) => { const p = worldToScreen(projectLonLat(lon, lat)); return [p.x / dpr, p.y / dpr]; });
      const lens = s.map && s.mode !== "hidden" ? s.map.lens : null;
      const raised = s.map && fade > 0 ? points.map(([lon, lat]) => s.map.place(lon, lat)) : null;
      window.__handoffTrace.push({
        t: performance.now() - window.__handoffStart, mode: stage.dataset.mode, fade, melted: s.map?.melted || 0,
        flat, raised, yaw: lens?.yaw, scale: lens?.scale,
        heading: navigationMapRotationDegrees(), flatScale: state.viewport.scale,
        moving: Boolean(state.viewportAnimationFrame), cover: placesMapCovering(),
        backCanvas: (els.canvas.width > 0 && els.canvas.height > 0 && getComputedStyle(els.canvas).visibility !== "hidden") || Boolean(still?.naturalWidth),
      });
      requestAnimationFrame(sample);
    };
    sample();
  }, [[HERE.longitude, HERE.latitude], [PUB.longitude, PUB.latitude], [PUB.longitude - 0.0007, PUB.latitude + 0.0002]]);
  const stopWatching = page => page.evaluate(() => { window.__handoffRunning = false; return window.__handoffTrace; });
  const error = (f) => Math.max(...f.flat.map((p, i) => Math.hypot(p[0] - f.raised[i][0], p[1] - f.raised[i][1])));
  const ratio = (f) => Math.hypot(f.raised[0][0] - f.raised[1][0], f.raised[0][1] - f.raised[1][1]) / Math.hypot(f.flat[0][0] - f.flat[1][0], f.flat[0][1] - f.flat[1][1]);
  const valid = f => f.raised && f.raised.every(p => p && p.every(Number.isFinite));
  const summary = frames => {
    const overlap = frames.filter(f => valid(f) && f.fade > 0 && (f.fade < 1 || f.mode === "falling"));
    const steps = frames.slice(1).flatMap((f, i) => {
      const prev = frames[i];
      if (!valid(prev) || !valid(f) || prev.mode !== f.mode) return [];
      return f.raised.map((p, k) => Math.hypot(p[0] - prev.raised[k][0], p[1] - prev.raised[k][1]));
    });
    return {
      frames: frames.length, maxGroundStep: Math.max(0, ...steps), blankFrames: frames.filter(f => !f.backCanvas && (!f.raised || !f.fade)).length,
      first: overlap[0] && { t: overlap[0].t, mode: overlap[0].mode, fade: overlap[0].fade, melted: overlap[0].melted, error: error(overlap[0]), ratio: ratio(overlap[0]) },
      last: overlap.at(-1) && { t: overlap.at(-1).t, mode: overlap.at(-1).mode, fade: overlap.at(-1).fade, melted: overlap.at(-1).melted, error: error(overlap.at(-1)), ratio: ratio(overlap.at(-1)) },
      final: frames.at(-1) && { t: frames.at(-1).t, mode: frames.at(-1).mode, fade: frames.at(-1).fade, error: valid(frames.at(-1)) ? error(frames.at(-1)) : null, ratio: valid(frames.at(-1)) ? ratio(frames.at(-1)) : null },
      worstFrameMs: Math.max(...frames.slice(1).map((f, i) => f.t - frames[i].t))
    };
  };
  for (const { compass, delayed } of [{ compass: false, delayed: false }, { compass: true, delayed: false }, { compass: false, delayed: true }]) {
    test(`navigation stays on the same ground as it changes renderer, ${compass ? "heading-up" : delayed ? "north-up with a delayed first frame @desktop" : "north-up @desktop"}`, async ({ page }, testInfo) => {
      test.setTimeout(240_000);
      await page.route("**/.netlify/functions/transport-departures?**", route => route.fulfill({ json: { departures: [] } }));
      await open(page, "/places/loughton/pubs/", { engine: "real", drawn: Boolean(process.env.FF_HANDOFF_DRAWN), view: "auto" });
      await page.waitForFunction(() => canGuideToPlaces());
      await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 90_000 });
      await page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && !placesMap3d.map.state.moving, null, { timeout: 90_000 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await waitForUiToSettle(page);
      if (compass) {
        await face(page, 90);
        await page.evaluate(() => {
          window.__handoffCompass = setInterval(() => {
            state.compassLastEventAt = performance.now();
            state.compassHeadingTarget = 90;
            startCompassSmoothing();
          }, 500);
        });
      }
      if (process.env.FF_HANDOFF_DRAWN) await page.screenshot({ path: testInfo.outputPath("town-before.png") });
      await watchGround(page);
      await page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: PUB.name }).first().click();
      await routed(page);
      await isFlat(page);
      if (compass) await expect.poll(() => bearingUp(page)).toBe(90);
      const townOut = await stopWatching(page);
      // Project the landed 2D map after it is really uncovered, not the frozen 2D
      // frame below the 3D canvas. Heading-up cannot jump to its live bearing after
      // the fall already seemed to land.
      {
        const last3d = townOut.findLast(f => valid(f) && f.fade > 0);
        const uncovered = townOut.filter(f => f.mode === "hidden" && !f.fade);
        expect(last3d).toBeTruthy();
        expect(uncovered.length).toBeGreaterThan(0);
        for (const frame of uncovered) {
          const displacement = Math.max(...frame.flat.map((p, i) => Math.hypot(p[0] - last3d.raised[i][0], p[1] - last3d.raised[i][1])));
          expect(displacement, "no final heading jump after the 3D ground has landed").toBeLessThan(40);
        }
      }
      await waitForUiToSettle(page);
      await page.waitForFunction(() => state.viewportAnimationFrame == null && state.headingUpEntryAnim == null);
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      await expect(offer(page)).toBeVisible();
      const before = await page.evaluate(() => ({ depth: navDepth(), key: nav3dKeyOf(), target: selectedCompassTarget().point, fix: state.userLocation.point }));
      if (process.env.FF_HANDOFF_DRAWN) await page.screenshot({ path: testInfo.outputPath("before-flat.png") });
      if (delayed) await page.evaluate(() => {
        // Busy main-thread work between the actual flat-camera seed and the
        // renderer's next frame is what reproduced the hosted regression.
        const map = placesMap3d.map;
        const enter = map.enter;
        map.enter = function(options) {
          const result = enter.call(this, options);
          if (options.fromFlat) {
            const until = performance.now() + 220;
            while (performance.now() < until) {}
            window.__handoffDelayApplied = true;
          }
          return result;
        };
      });
      await watchGround(page);
      await offer(page).click();
      await navigating3d(page);
      await rested(page);
      const into = await stopWatching(page);
      if (delayed) {
        expect(await page.evaluate(() => window.__handoffDelayApplied)).toBe(true);
        expect(summary(into).worstFrameMs).toBeGreaterThan(120);
      }
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      if (process.env.FF_HANDOFF_DRAWN) await page.screenshot({ path: testInfo.outputPath("settled-3d.png") });
      await watchGround(page);
      await flat(page).click();
      await isFlat(page);
      await waitForUiToSettle(page);
      const out = await stopWatching(page);
      await expect(offer(page)).toBeVisible();
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      expect(await page.evaluate(() => ({ depth: navDepth(), key: nav3dKeyOf(), target: selectedCompassTarget().point, fix: state.userLocation.point }))).toEqual(before);
      if (process.env.FF_HANDOFF_DRAWN) await page.screenshot({ path: testInfo.outputPath("after-flat.png") });
      await watchGround(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
      await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 90_000 });
      await page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && !placesMap3d.map.state.moving, null, { timeout: 90_000 });
      const townBack = await stopWatching(page);
      const beforeTown = townOut.find(f => valid(f) && f.mode === "town");
      const afterTown = townBack.findLast(f => valid(f) && f.mode === "town");
      expect(beforeTown).toBeTruthy();
      expect(afterTown).toBeTruthy();
      expect(Math.max(...beforeTown.raised.map((p, i) => Math.hypot(p[0] - afterTown.raised[i][0], p[1] - afterTown.raised[i][1]))), "Back finishes at the same whole-town framing").toBeLessThan(4);
      // The selected pub is on screen in both endpoint framings. It must not
      // swing far down behind the panel and then back out as the ground rises.
      if (testInfo.project.name === "mobile") for (const [name, samples] of [["selection", townOut], ["Back", townBack]]) {
        const points = samples.flatMap(f => valid(f) && f.fade > 0 ? [f.raised[1]] : [f.flat[1]]);
        const low = Math.min(points[0][1], points.at(-1)[1]), high = Math.max(points[0][1], points.at(-1)[1]);
        const overshoot = Math.max(0, ...points.map(p => Math.max(low - p[1], p[1] - high)));
        expect(overshoot, name + ": no large ground-anchor reversal").toBeLessThan(compass ? 60 : 12);
      }
      expect(await page.evaluate(() => nav3d.key)).toBe("");
      if (process.env.FF_HANDOFF_DRAWN) await page.screenshot({ path: testInfo.outputPath("town-back.png") });
      const result = { townOut: summary(townOut), into: summary(into), out: summary(out), townBack: summary(townBack) };
      if (process.env.FF_HANDOFF_TRACE || process.env.FF_HANDOFF_DRAWN) {
        require("node:fs").writeFileSync(testInfo.outputPath("handoff-samples.json"), JSON.stringify({ townOut, into, out, townBack }));
        console.log("HANDOFF", testInfo.project.name, compass ? "headed" : "north", JSON.stringify(result));
      }
      expect(Object.values(result).map(r => r.blankFrames), "the previous map remains visible through every handoff").toEqual([0, 0, 0, 0]);
      // At the first visible 3D frame, the same three ground points are still on the same scale and near their
      // flat positions, not far away in a view of the whole town. The last visible frame on return meets the flat map.
      expect(result.into.first, "the moving entry is observable").toBeTruthy();
      expect(result.into.first.error, "no intermediate whole-town framing").toBeLessThan(40);
      expect(result.into.first.ratio).toBeGreaterThan(0.8);
      expect(result.into.first.ratio).toBeLessThan(1.2);
      expect(result.out.last, "the departing renderer is observable").toBeTruthy();
      expect(result.out.last.error, "return aligns with the visible flat route").toBeLessThan(35);
      expect(result.out.last.ratio).toBeGreaterThan(0.8);
      expect(result.out.last.ratio).toBeLessThan(1.2);
      expect(result.out.maxGroundStep, "the close route must not kick up through the camera").toBeLessThan(page.viewportSize().width * 0.35);
    });
  }
});

// The phone is raised while walking. Use projected ground and panel positions rather than
// illustration pixels, and the actual reader interaction path (no direct router calls).
test.describe("Raised-phone camera continuity", () => {
  const sampleGround = page => page.evaluate(points => {
    window.__routeAuditFrames = [];
    window.__routeAuditAt = performance.now();
    window.__routeAuditRunning = true;
    const snap = () => {
      if (!window.__routeAuditRunning) return;
      const s = placesMap3d, stage = document.getElementById("placesMapStage");
      const canvas = stage.querySelector("canvas");
      const fade = canvas && canvas.style.visibility !== "hidden" && stage.dataset.mode !== "hidden" ? Number(canvas.style.opacity || "0") : 0;
      const dpr = pixelRatio();
      const flat = points.map(([lon, lat]) => { const at = worldToScreen(projectLonLat(lon, lat)); return [at.x / dpr, at.y / dpr]; });
      const raised = s.map && fade > 0 ? points.map(([lon, lat]) => s.map.place(lon, lat)) : null;
      const box = selector => { const at = document.querySelector(selector).getBoundingClientRect(); return [at.x, at.y, at.width, at.height]; };
      const nav = box(".inspector-actions"), panel = box("#inspector");
      const lens = s.map?.lens;
      window.__routeAuditFrames.push({ t: performance.now() - window.__routeAuditAt, mode: stage.dataset.mode, fade, p: s.map?.state?.p, moving: Boolean(state.viewportAnimationFrame), cover: placesMapCovering(),
        flat, raised, heading: navigationMapRotationDegrees(), tilt: tiltRotateXDeg(), beta: state.tiltBetaSmoothed, scale: state.viewport.scale, yaw: lens?.yaw, pitch: s.map?.state?.pitch,
        panel, nav, gap: nav[1] - panel[1] - panel[3], backCanvas: els.canvas.width > 0 && els.canvas.height > 0 && getComputedStyle(els.canvas).visibility !== "hidden" });
      requestAnimationFrame(snap);
    };
    snap();
  }, [[HERE.longitude, HERE.latitude], [PUB.longitude, PUB.latitude], [PUB.longitude - 0.0007, PUB.latitude + 0.0002]]);
  const collect = page => page.evaluate(() => { window.__routeAuditRunning = false; return window.__routeAuditFrames; });
  const still3d = page => page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && !placesMap3d.map.state.moving, null, { timeout: 90_000 });
  const stillFlat = async page => { await isFlat(page); await waitForUiToSettle(page); await page.waitForFunction(() => state.viewportAnimationFrame == null && state.headingUpEntryAnim == null); };
  const tap = (locator, mobile) => mobile ? locator.tap() : locator.click();
  for (const beta of [55]) {
    test("a raised-phone route stays continuous from selection through both modes and Back", async ({ page, isMobile }, testInfo) => {
      test.setTimeout(240_000);
      await page.route("**/.netlify/functions/transport-departures?**", route => route.fulfill({ json: { departures: [] } }));
      await open(page, "/places/loughton/pubs/", { engine: "real", drawn: Boolean(process.env.FF_HANDOFF_DRAWN), view: "auto" });
      await page.waitForFunction(() => canGuideToPlaces());
      await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 90_000 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(value => {
        const orient = () => window.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: null, beta: value, gamma: 0 }));
        orient(); window.__auditOrient = setInterval(orient, 500);
      }, beta);
      await still3d(page);
      const frames = {};
      const saveAudit = () => require("node:fs").writeFileSync(testInfo.outputPath("route-journey-frames.json"), JSON.stringify(frames));
      const row = page.locator('#inspectorBody [data-overview-type="landmark"]').filter({ hasText: PUB.name }).first();
      await expect(row).toBeVisible();
      await sampleGround(page); await tap(row, isMobile); await routed(page); await stillFlat(page);
      if (beta) { await expect.poll(() => page.evaluate(() => tiltRotateXDeg())).toBeGreaterThan(45); await page.waitForFunction(() => !tiltBetaInMotion()); }
      await waitForUiToSettle(page); frames.select = await collect(page); saveAudit();
      const routeState = () => page.evaluate(() => ({ depth: navDepth(), key: nav3dKeyOf(), target: selectedCompassTarget().point, fix: state.userLocation.point }));
      const before = await routeState();
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      await sampleGround(page); await tap(offer(page), isMobile); await navigating3d(page); await rested(page); frames.manualIn = await collect(page); saveAudit();
      await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
      await sampleGround(page); await tap(flat(page), isMobile); await stillFlat(page); frames.manualOut = await collect(page); saveAudit();
      expect(await routeState()).toEqual(before);
      await sampleGround(page); await page.waitForTimeout(500); frames.noOp = await collect(page); saveAudit();
      await sampleGround(page); await tap(page.locator("#inspectorBack"), isMobile); await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/); await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 90_000 }); await still3d(page); frames.back = await collect(page); saveAudit();
      await page.evaluate(() => clearInterval(window.__auditOrient));
      require("node:fs").writeFileSync(testInfo.outputPath("route-journey-frames.json"), JSON.stringify(frames));
      const usable = s => s.raised && s.raised.every(p => p && p.every(Number.isFinite));
      const error = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
      const projected = s => s.fade > 0 && usable(s) ? s.raised : s.flat;
      for (const [path, samples] of Object.entries(frames)) {
        expect(samples.filter(s => !s.backCanvas && (!s.fade || !usable(s))), path + ": no frame with neither map visible").toHaveLength(0);
        // All three points are within this route's intended scene. A camera
        // going through the land must not lose those points behind itself.
        expect(samples.filter(s => s.fade > 0 && s.mode !== "leaving" && !usable(s)), path + ": route ground remains in front of the camera").toHaveLength(0);
        if (isMobile) {
          const gap = samples[0].gap;
          expect(Math.max(...samples.map(s => Math.abs(s.gap - gap))), path + ": panel and nav keep their gap").toBeLessThan(2);
        }
      }
      const lastFalling = frames.select.findLast(s => usable(s) && s.fade > 0);
      const firstFlat = frames.select.find(s => s.mode === "hidden" && !s.fade);
      const firstIn = frames.manualIn.find(s => usable(s) && s.fade > 0);
      const lastOut = frames.manualOut.findLast(s => usable(s) && s.fade > 0);
      const firstBack = frames.back.findIndex(s => usable(s) && s.fade > 0);
      expect(lastFalling && firstFlat && firstIn && lastOut && firstBack > 0).toBeTruthy();
      expect(error(lastFalling.raised, firstFlat.flat), "selection lands into the flat camera without jumping to the phone tilt").toBeLessThan(40);
      expect(error(firstIn.raised, firstIn.flat), "manual 3D first visible projection matches the tilted map").toBeLessThan(40);
      expect(error(lastOut.raised, lastOut.flat), "manual flat last visible projection matches the tilted map").toBeLessThan(35);
      expect(error(frames.back[firstBack].raised, frames.back[firstBack - 1].flat), "Back begins with the actual previously drawn tilted camera").toBeLessThan(40);
      expect(error(frames.select[0].raised, frames.back.at(-1).raised), "the whole town ends at the same framing").toBeLessThan(4);
      expect(Math.max(...frames.noOp.map(s => error(projected(s), projected(frames.noOp[0])))), "nothing moves without another interaction").toBeLessThan(1);
      if (isMobile) for (const name of ["select", "back"]) {
        const points = frames[name].map(s => projected(s)[1]);
        const low = Math.min(points[0][1], points.at(-1)[1]), high = Math.max(points[0][1], points.at(-1)[1]);
        expect(Math.max(0, ...points.map(p => Math.max(low - p[1], p[1] - high))), name + ": no large overshoot beyond the endpoint ground").toBeLessThan(60);
      }
    });
  }
});

// Leaving a 3D view for a screen with the flat map: the flat map is where it is going before it shows, and the 3D camera
// goes to the same view as it fades (spec-data-rendering.md "Into the 2D map and out of it").
test.describe("leaving 3D", () => {
  const routes = [
    { to: "Nearby", from: "/places/loughton/", leave: (page) => goTo(page, "/nearby") },
    { to: "Search", from: "/places/loughton/", leave: (page) => goTo(page, "/nearby/search") },
    { to: "Nearby from a place looked at", from: PUB.page, leave: (page) => goTo(page, "/nearby") },
  ];
  for (const { to, from, leave } of routes) {
    test(`for ${to}, the flat map stands still under the fading 3D one, which goes to meet it`, async ({ page }) => {
      await open(page, from, { on: false });
      await expect(stage(page)).toHaveAttribute("data-mode", from === PUB.page ? "place" : "town", { timeout: 30_000 });
      await page.waitForFunction(() => canGuideToPlaces() && state.viewportAnimationFrame == null && placesMapCovering() && !placesMapStanding());
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => {
        window.__under = [];
        const stage = document.getElementById("placesMapStage");
        const was = stage.dataset.mode;
        const sample = () => {
          if (stage.dataset.mode !== was) window.__under.push([state.viewport.scale, state.viewport.tx, state.viewport.ty]);
          window.__underFrame = requestAnimationFrame(sample);
        };
        sample();
      });
      await leave(page);
      await isFlat(page);
      await waitForUiToSettle(page);
      await page.waitForFunction(() => state.viewportAnimationFrame == null);
      const { under, hides, flat } = await page.evaluate(() => {
        cancelAnimationFrame(window.__underFrame);
        return { under: window.__under, hides: window.__fake3d.hides, flat: placesMapHandoffViewport() };
      });
      expect(under.length).toBeGreaterThan(0);
      const last = under.at(-1);
      for (const [scale, tx, ty] of under) {
        expect(scale / last[0], "the flat map does not zoom once it can be seen").toBeCloseTo(1, 2);
        expect(Math.hypot(tx - last[1], ty - last[2]), "or slide").toBeLessThan(3);
      }
      const { toFlat } = hides.at(-1);
      expect(toFlat, "the 3D camera is sent to the view that is landed on").toBeTruthy();
      expect(toFlat.scale / flat.scale).toBeCloseTo(1, 2);
      expect(Math.hypot(toFlat.tx - flat.tx, toFlat.ty - flat.ty)).toBeLessThan(3);
    });
  }
});

// The gold town boundary of the flat map is on the 3D one too (spec-data-rendering.md "3D Places map").
test.describe("the gold boundary on the 3D map", () => {
  // How much of the stage is in the theme's gold, as the flat map draws its town boundary.
  const goldPixels = async (page, [r, g, b], tolerance) => {
    const picture = (await page.locator("#placesMapStage").screenshot()).toString("base64");
    return page.evaluate(async ({ picture, want, tolerance }) => {
      const image = await createImageBitmap(await (await fetch("data:image/png;base64," + picture)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let found = 0;
      for (let i = 0; i < data.length; i += 4) if (want.every((channel, k) => Math.abs(data[i + k] - channel) <= tolerance)) found += 1;
      return found;
    }, { picture, want: [r, g, b], tolerance });
  };
  for (const { theme, gold } of [{ theme: "light", gold: [134, 102, 12] }, { theme: "dark", gold: [226, 188, 84] }]) {
    test(`a raised town is edged in the flat map's gold in the ${theme} theme`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await open(page, "/places/loughton/", { engine: "real", drawn: true });
      await page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && placesMap3d.map.state.detailed && !placesMap3d.map.state.moving, null, { timeout: 120_000, polling: 200 });
      await waitForFrames(page, 3);
      await expect.poll(() => goldPixels(page, gold, 16), { timeout: 60_000 }).toBeGreaterThan(500);
    });
  }
});

test("turning 3D view off fades the 3D map away rather than cutting it off", async ({ page }) => {
  await open(page, "/places/loughton/", { engine: "real", view: "auto" });
  await page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && !placesMap3d.map.state.moving && !placesMapStanding(), null, { timeout: 60_000, polling: 100 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const seen = await page.evaluate(() => new Promise((done) => {
    const stage = document.getElementById("placesMapStage");
    const canvas = stage.querySelector("canvas");
    const opacities = [];
    const sample = () => {
      if (!canvas.isConnected) return done(opacities);
      opacities.push(getComputedStyle(canvas).visibility === "hidden" ? 0 : Number(getComputedStyle(canvas).opacity));
      requestAnimationFrame(sample);
    };
    sample();
    setMap3dPreference(false);
  }));
  expect(seen.filter((opacity) => opacity > 0.02 && opacity < 0.98).length, "frames part of the way faded").toBeGreaterThan(1);
  await isFlat(page);
  await expect(stage(page).locator("canvas")).toHaveCount(0);
});

// Back into 3D from a 2D map that is turned to the compass or leans back with a raised phone: one move. The flat map does
// not first turn or lie down by itself, and the 3D camera begins just as that map was seen.
test.describe("back into 3D from a turned or leaning map", () => {
  const turned = async (page) => {
    await face(page, 90);
    await page.evaluate(() => { window.__facing = setInterval(() => { state.compassLastEventAt = performance.now(); state.compassHeadingTarget = 90; startCompassSmoothing(); }, 250); });
    await expect.poll(() => bearingUp(page)).toBe(90);
  };
  const raised = async (page) => {
    await page.evaluate(() => {
      const raise = () => window.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: null, beta: 55, gamma: 0 }));
      raise();
      window.__facing = setInterval(raise, 250);
    });
    await expect.poll(() => page.evaluate(() => state.renderedTiltRotateXDeg)).toBeGreaterThan(45);
    await page.waitForFunction(() => !tiltBetaInMotion());
  };
  for (const { to, path } of [{ to: "the forest", path: "/places/" }, { to: "a town", path: "/places/loughton/" }]) for (const [how, move] of [["turned", turned], ["raised", raised]]) {
    test(`to ${to}, with the phone ${how}, the 3D map takes over the flat one as it stands`, async ({ page }) => {
      test.setTimeout(240_000);
      await open(page, path, { engine: "real", view: "auto" });
      const settled = () => page.waitForFunction(() => placesMap3d.map?.state.fade === 1 && !placesMap3d.map.state.moving && !placesMapStanding(), null, { timeout: 120_000, polling: 100 });
      await settled();
      await goTo(page, "/nearby");
      await isFlat(page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await move(page);
      await page.waitForFunction(() => state.viewportAnimationFrame == null && state.headingUpEntryAnim == null);
      await page.evaluate((points) => {
        const stage = document.getElementById("placesMapStage");
        let flat = null, first = null;
        window.__join = null;
        const sample = () => {
          const s = placesMap3d, canvas = stage.querySelector("canvas");
          const fade = canvas.style.visibility !== "hidden" && stage.dataset.mode !== "hidden" ? Number(canvas.style.opacity || "0") : 0;
          const apart = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
          if (!fade) {
            flat = points.map(([lon, lat]) => { const p = worldToScreen(projectLonLat(lon, lat)); return [p.x / pixelRatio(), p.y / pixelRatio()]; });
            first = first || flat;
          } else {
            const raised = points.map(([lon, lat]) => s.map.place(lon, lat));
            window.__join = { join: apart(flat, raised), moved: apart(first, flat) };
            return;
          }
          requestAnimationFrame(sample);
        };
        sample();
      }, [[HERE.longitude, HERE.latitude], [PUB.longitude, PUB.latitude]]);
      await goTo(page, path);
      await page.waitForFunction(() => window.__join !== null, null, { timeout: 90_000 });
      const { join, moved } = await page.evaluate(() => window.__join);
      expect(moved, "the flat map does not move first").toBeLessThan(12);
      expect(join, "pixels between the two maps' ground as one gives way to the other").toBeLessThan(12);
      await page.evaluate(() => clearInterval(window.__facing));
    });
  }
});
