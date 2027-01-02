// @ts-check
// The 3D Places map (js/places-map.js with js/places-map-3d.js): on /places/ its towns spring up out of flat land, a tap raises a town by itself, the
// town's own map views fall out of it into the 2D map, and wherever it cannot run the 2D towns map is the map. Headless
// Chromium draws in software, which gets the 2D map, so these set window.__placesMap3dForce. The journeys use a stand-in
// engine (what the app shows and asks of it); the snapshots use the real one.
const fs = require("fs");
const path = require("path");
const webpSize = require("../../scripts/lib/webp-size.js");
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw, steadyConnection, slowedConnection: slowConnection } = require("./helpers");

const ENGINE = /\/js\/places-map-3d\.js/;

// Draws nothing but its own canvas. A click on it is a tap on Loughton in the forest, and on its trees in the town.
// With window.__fake3dHold nothing is ready until __fake3d.finish(). The screen named in window.__fake3dFails cannot be made.
const FAKE_ENGINE = `window.PlacesMap3d = { create: async (host) => {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  let made;
  const making = new Promise((done) => { made = done; });
  let ready = !window.__fake3dHold;
  const fake = window.__fake3d = { calls: [], trains: [], buses: [], host, monuments: [], hit: null, tapped: null, finish() { ready = true; made(true); } };
  let town = null;
  // With fake.coming the picture is on its way in and does not cover yet. With window.__fake3dOnly only screens that begin so are made.
  const show = (on) => { canvas.style.pointerEvents = on ? "auto" : "none"; canvas.style.opacity = on ? "1" : "0"; map.covering = on && !fake.coming; };
  canvas.addEventListener("click", () => (town ? host.onOpen({ slug: town, ...fake.tapped }) : host.onTown("loughton", { x: 1, y: 1 })));
  const map = {
    covering: false,
    slugs: loadedTowns().map((town) => town.slug),
    has: (part) => part !== window.__fake3dFails && (ready || Boolean(window.__fake3dOnly && part.startsWith(window.__fake3dOnly))),
    prepare: (part) => part === window.__fake3dFails ? Promise.reject(new Error("a file did not come")) : (ready ? Promise.resolve(true) : making),
    monuments: () => fake.monuments,
    async open({ animate }) { fake.calls.push("open:" + animate); town = null; show(true); return true; },
    async enter(where) { fake.calls.push("enter:" + where.slug); town = where.slug; show(true); return true; },
    async drop({ link }) { fake.calls.push("drop:" + (link || "")); town = null; show(false); return true; },
    async visit({ links, cow }) { fake.calls.push("visit:" + (cow || links[0])); show(true); return true; },
    async leave() { fake.calls.push("leave"); town = null; show(true); return true; },
    async hide() { fake.calls.push("hide"); town = null; show(false); return true; },
    home() { fake.calls.push("home"); return true; },
    place: () => [180, 160], cow: () => null, nearer: () => false, hop() {}, choose() {},
    flat: (places) => Float64Array.from(places.flat()), spread: (at, out) => out.fill(160), ahead: null,
    lens: { key: "here", scale: 8, lean: 0.7, nearer: 10, at: [0, 0], moving: false, spread: (at, out) => out.fill(160) },
    springs: (slugs) => slugs.map(() => ({ at: [180, 160], up: true })),
    live(list) { fake.trains.push(list.map((train) => train.station)); },
    buses(list) { fake.buses.push(list.map((bus) => bus.line)); },
    hit: () => fake.hit,
    hover() {}, point() {}, mapDrawn() {}, fresh() {}, resize() {},
    destroy() { fake.calls.push("destroy"); canvas.remove(); },
  };
  return map;
} };`;

// The visit to a place in 3D is kept for navigation and switched off (js/places-map.js): the tests of it switch it on.
const navigateIn3d = () => { window.__placesMap3dNavigate = true; };
const stage = (page) => page.locator("#placesMapStage");
const calls = (page) => page.evaluate(() => window.__fake3d.calls.slice());

// Drawing in software takes nearly all of the time of a 3D frame, and most of these tests read where everything is, how large and how much of it is
// there, never the picture. For them the engine does all of its work but the last step, the drawing itself. What looks at the picture asks for it: with
// `drawn` from the start, or with startDrawing just before the frames it looks at.
const leaveOutDrawing = () => {
  for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function drawIfAsked(...what) { if (window.__drawing) draw.apply(this, what); };
  }
};
const startDrawing = (page) => page.evaluate(() => { window.__drawing = true; });
// For a picture that is a long while being made: until `putOnScreen` nothing is put on the screen, which is where nearly all of a frame's time goes, and
// the making shares it with every frame. What the engine draws aside, to use in later frames, is drawn as ever.
const nothingOnScreen = () => {
  window.__unseen = true;
  for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...what) { if (!window.__unseen || this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)) draw.apply(this, what); };
  }
};
const putOnScreen = (page) => page.evaluate(() => { window.__unseen = false; });
// And one frame of a map that has come to rest so: nothing else would draw it again.
const showNow = async (page) => {
  await putOnScreen(page);
  const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
  const before = await frames();
  await page.evaluate(() => placesMap3d.map.resize());
  await expect.poll(frames).toBeGreaterThan(before);
};

// One that says 4G. Left alone, Chromium guesses from how long requests take, and on a busy machine guesses lower, when buses are not asked for.
const fastConnection = () => { Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, effectiveType: "4g", addEventListener: () => {} }) }); };

// Nothing has been asked of this reader yet (once: a reload keeps what they answered). Counts the position requests.
function neverAsked() {
  if (!sessionStorage.getItem("test-asked")) {
    sessionStorage.setItem("test-asked", "1");
    for (const key of ["ff-cookie-consent", "ff-track-v1", "ff-location-v1"]) localStorage.removeItem(key);
  }
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (what) => (what && what.name === "geolocation" ? Promise.resolve({ state: "prompt", onchange: null }) : query(what));
  window.__positionAsks = 0;
  const get = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
  navigator.geolocation.getCurrentPosition = (...args) => { window.__positionAsks += 1; get(...args); };
}

// `until`: a page whose engine is held back never finishes loading.
async function open(page, path, { engine = "fake", force = true, motion = false, hold = false, until = "load", drawn = false, asks = false, unseen = false, auto = false } = {}) {
  // Existing scene and camera journeys exercise the explicitly chosen Always view; Auto has its own cases below.
  if (!auto) await page.addInitScript(() => {
    if (!sessionStorage.getItem("test-3d-choice") && localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0");
    sessionStorage.setItem("test-3d-choice", "1");
  });
  await skipOnboarding(page);
  if (asks) await page.addInitScript(neverAsked);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  if (motion) await page.emulateMedia({ reducedMotion: "no-preference" });
  if (force) await page.addInitScript(() => { window.__placesMap3dForce = true; });
  if (hold) await page.addInitScript(() => { window.__fake3dHold = true; });
  if (engine === "fake") await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
  if (engine === "broken") await page.route(ENGINE, (route) => route.abort());
  if (engine === "real" && !drawn) await page.addInitScript(leaveOutDrawing);
  if (unseen) await page.addInitScript(nothingOnScreen);
  await page.goto(path, { waitUntil: until });
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  // The places with a page of their own that stand on a town's land.
  await page.evaluate(() => { window.placesOf = (slug) => state.landmarks.filter((place) => place.findSlug && townForPoint(loadedTowns(), place.longitude, place.latitude)?.slug === slug); });
  // The first-visit cards float over the map; these journeys are about the map under them.
  if (!asks) await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
}

// The engine makes the map after the page has loaded, and on a slow machine well after: waited for before anything is read off it.
const mapThere = (page) => page.waitForFunction(() => Boolean(placesMap3d.map));

// The stand-in engine can be as late, and is waited for before it is told that all is ready.
const finishEngine = async (page) => {
  await page.waitForFunction(() => window.__fake3d);
  await page.evaluate(() => window.__fake3d.finish());
};

const townName = (page, slug) => page.evaluate((wanted) => loadedTownBySlug(wanted).name, slug);

async function expectTownPage(page, slug) {
  await expect(page).toHaveURL(new RegExp(`/places/${slug}/$`));
  await expect(page.locator("#inspectorTitle")).toHaveText(await townName(page, slug));
  await expect(stage(page)).toHaveAttribute("data-mode", "town");
}

async function expectForest(page) {
  await expect(page).toHaveURL(/\/places\/$/);
  await expect(page.locator("[data-forest-panel]")).toHaveCount(1);
  await expect(stage(page)).toHaveAttribute("data-mode", "forest");
}

// The part of the map no panel covers: what a finger on the forest or the town lands on.
const onTheMap = (page) => ({ x: page.viewportSize().width > 900 ? page.viewportSize().width / 2 : 180, y: 160 });
const elementAt = (page, point) => page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  return el.closest("#placesMapStage") ? "3d" : el.id;
}, point);
const tapMap = (page) => page.mouse.click(onTheMap(page).x, onTheMap(page).y);
// The town section tabs are distinct from the global navigation; e.g. both have a Nearby link.
const tab = (page, name) => page.locator("#inspectorBody .town-tabs").getByRole("link", { name, exact: true });
// The list of places, up from a phone's peek if that is where it is.
async function placesList(page) {
  if (await page.locator("#inspector.minimized").count()) await page.locator("#inspectorDragHandle").click();
  await expect(page.locator("[data-forest-panel]")).toBeVisible();
}
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));
// These are of the 3D map with 3D navigation switched off; it is on by default (143-3d-navigation.spec.js).
test.beforeEach(({ page }) => page.addInitScript(() => { if (localStorage.getItem("ff-3d-nav-v1") === null) localStorage.setItem("ff-3d-nav-v1", "0"); }));

test.describe("Auto 3D view", () => {
  test("forest and town overviews stay 3D, a tapped place is flat with its panel, Back returns to town", async ({ page }) => {
    await open(page, "/places/loughton/nearby/", { auto: true });
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    expect(await page.evaluate(() => map3dPreferenceMode())).toBe("auto");
    const link = await page.evaluate(() => {
      const item = placesOf("loughton")[0];
      const link = placePagePath(item);
      window.__fake3d.tapped = { kind: "place", link };
      return link;
    });
    await tapMap(page);
    await expect(page).toHaveURL(new RegExp(link));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Loughton");
    expect((await calls(page)).some((call) => call.startsWith("visit:"))).toBe(false);
    await page.goBack();
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.locator("#settingsToggle").click();
    await expect(page.locator('input[name="settingsMap3d"][value="auto"]')).toBeChecked();
    await page.locator('input[name="settingsMap3d"][value="off"]').check();
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.locator('input[name="settingsMap3d"][value="always"]').check();
    await page.goBack();
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.evaluate((href) => navigateInApp(href), link);
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
  });
});

test("Always: a physical tap on a real WebGL pub starts 3D directions in the same history step @desktop", async ({ page, context, isMobile }, testInfo) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.654191, longitude: 0.064332, accuracy: 5 });
  await page.addInitScript(() => localStorage.setItem("ff-3d-nav-v1", "1"));
  await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: { departures: [] } }));
  await openReal(page, "/places/loughton/");
  await page.waitForFunction(() => canGuideToPlaces() && nav3dEnabled());
  const link = "/find/the-plume-of-feathers/";
  const hit = () => page.evaluate((wanted) => {
    const map = placesMap3d.map;
    const spot = map.spots().find((s) => s.link === wanted && s.seen && s.pop > 0.95);
    if (!spot) return null;
    const { at, top } = spot;
    const tall = at[1] - top[1];
    for (const up of [0.5, 0.3, 0.7, 0.15, 0.85]) for (const side of [0, -0.25, 0.25, -0.4, 0.4]) {
      const x = at[0] + side * tall, y = at[1] - up * tall;
      if (document.elementFromPoint(x, y)?.matches(".places-map-3d-scene") && map.hit(x, y)?.link === wanted) return [x, y];
    }
    return null;
  }, link);
  await expect.poll(hit, { timeout: 30000, message: "the pub is visible and the actual WebGL hit test reaches it" }).not.toBeNull();
  const depth = await page.evaluate(() => navDepth());
  const point = await hit();
  await (isMobile ? page.touchscreen.tap(...point) : page.mouse.click(...point));
  await expect(page).toHaveURL(new RegExp(link));
  await expect(page.locator("#inspectorTitle")).toHaveText("The Plume of Feathers");
  await expect(page.locator("#inspectorTitleEmoji img").first()).toHaveAttribute("src", /data\/icons\/places\/pub-plume-of-feathers\.webp/);
  await expect(stage(page)).toHaveAttribute("data-mode", "place");
  expect(await page.evaluate(() => [navDepth(), Boolean(history.state?.ffWalk), nav3d.automatic, placesMapGuides()])).toEqual([depth + 1, true, true, true]);
  await page.waitForFunction(() => { ensureRoutingGraph(); return state.routingGraphReady && !selectedRouteIsFallback(selectedCompassTarget()); }, null, { timeout: 30000 });
  await expect(page.getByRole("button", { name: /^Recentre directions, / })).toBeVisible();
  if (process.env.FF_NAV_PREVIEW) {
    await startDrawing(page);
    await page.evaluate(() => placesMap3d.map.resize());
    await waitForFrames(page, 4);
    await page.screenshot({ path: testInfo.outputPath("always-navigation.png") });
  }
  await page.goBack();
  await expectTownPage(page, "loughton");
  expect(await page.evaluate(() => nav3d.key)).toBe("");
});

test("a real raised WebGL town's pub pointer stays a beer glyph when its model is unavailable, including after a singleton reveal @desktop", async ({ page, context, isMobile }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.654191, longitude: 0.064332, accuracy: 5 });
  await page.addInitScript(() => localStorage.setItem("ff-3d-nav-v1", "1"));
  await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: { departures: [] } }));
  await noPaintedPubs(page); // only 3D model pictures; the independent inspector art is untouched
  await openReal(page, "/places/loughton/pubs/");
  await page.waitForFunction(() => canGuideToPlaces() && nav3dEnabled());
  const link = "/find/the-plume-of-feathers/";
  const single = async () => (await pinsOf(page)).find((pin) => pin.count === 1 && pin.link === link && pin.seen && pin.free);
  for (let step = 0; step < 5 && !(await single()); step++) {
    await page.evaluate(() => placesMap3d.map.nearer([[0.066412, 51.655241]]));
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    await waitForUiToSettle(page);
  }
  await expect.poll(single, { message: "the pub reappears as a singleton on the real 3D town" }).toBeTruthy();
  const sources = () => page.evaluate((wanted) => {
    const found = [];
    const landmark = drawLandmarkIcon, png = drawPngMapIcon, get = getMapImage;
    let pub = false;
    window.drawLandmarkIcon = function (ctx, place, ...args) { const before = pub; pub = placePagePath(place) === wanted; try { return landmark(ctx, place, ...args); } finally { pub = before; } };
    window.drawPngMapIcon = function (ctx, src, ...args) { if (pub) found.push(src); return png(ctx, src, ...args); };
    window.getMapImage = function (src) { if (pub && src.includes("/places/")) found.push(src); return get(src); };
    try { drawOverlay(); } finally { window.drawLandmarkIcon = landmark; window.drawPngMapIcon = png; window.getMapImage = get; }
    return [...new Set(found)];
  }, link);
  await expect.poll(sources).toEqual(["data/icons/beer.png"]);
  const pin = await single();
  await (isMobile ? page.touchscreen.tap(...pin.face) : page.mouse.click(...pin.face));
  await expect(page).toHaveURL(new RegExp(link));
  await expect(stage(page)).toHaveAttribute("data-mode", "place");
  await expect(page.locator("#inspectorTitleEmoji img").first()).toHaveAttribute("src", /data\/icons\/places\/pub-plume-of-feathers\.webp/);
  await expect.poll(sources, { message: "the selected fallback pointer still draws beer on the real 3D map" }).toEqual(["data/icons/beer.png"]);
});

test.describe("The 3D Places map", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test("/places/ shows the forest over the map, and a tap on a town opens its page in 3D @desktop", async ({ page }) => {
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    expect((await calls(page))[0]).toBe("open:true");
    expect(await elementAt(page, onTheMap(page))).toBe("3d");
    await tapMap(page);
    await expectTownPage(page, "loughton");
    expect((await calls(page)).at(-1)).toBe("enter:loughton");
    // The town is still the 3D map's to touch.
    expect(await elementAt(page, onTheMap(page))).toBe("3d");
  });

  test("Back, Forward, the Places tab and Escape move between the forest and a town @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    expect((await calls(page))[0]).toBe("open:false");
    // The list is the same way in.
    await placesList(page);
    await page.locator('[data-forest-town="epping"]').click();
    await expectTownPage(page, "epping");
    await page.goBack();
    await expectForest(page);
    expect((await calls(page)).slice(-2)).toEqual(["enter:epping", "leave"]);
    await page.goForward();
    await expectTownPage(page, "epping");
    expect((await calls(page)).at(-1)).toBe("enter:epping");
    await page.locator("#inspectorBack").click();
    await expectForest(page);
    expect((await calls(page)).at(-1)).toBe("leave");
    await page.goForward();
    await expectTownPage(page, "epping");
    // The town's own name in the header chooses another place: the Places view, from a town.
    await page.locator("#inspectorTitle button.town-sheet-name").click();
    await expectForest(page);
    expect((await calls(page)).at(-1)).toBe("leave");
    await page.keyboard.press("Escape");
    await expectTownPage(page, "epping");
  });

  test("a town's Nearby tab and its trees stay on the raised town, its Walks fall into the 2D map, and Back goes all the way to the forest @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await tapMap(page);
    await expectTownPage(page, "loughton");
    // Nearby with everything showing: the raised town stays as it is, under the reader's hand, and has the pins of all of it.
    const held = await elementAt(page, onTheMap(page));
    expect(held).not.toBe("mapCanvas");
    await tab(page, "Nearby").click();
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/$/);
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    expect((await calls(page)).at(-1)).toBe("enter:loughton");
    expect(await elementAt(page, onTheMap(page))).toBe(held);
    await page.goBack();
    await expectTownPage(page, "loughton");
    await expect(stage(page)).not.toHaveAttribute("data-pins", "");
    // And so it does for its trees.
    await page.locator('#inspectorBody a[data-town-chip="trees"]').click();
    await expect(page).toHaveURL(/show=trees/);
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    expect((await calls(page)).at(-1)).toBe("enter:loughton");
    await page.goBack();
    await expectTownPage(page, "loughton");
    // Walks are lines on the ground: the 2D map, and nothing stands over it.
    await tab(page, "Walks").click();
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    expect((await calls(page)).at(-1)).toBe("drop:");
    await page.goBack();
    await expectTownPage(page, "loughton");
    await page.goBack();
    await expectForest(page);
    expect((await calls(page)).slice(1)).toEqual(["enter:loughton", "drop:", "enter:loughton", "leave"]);
  });

  test("a town page loaded directly comes up in 3D, gives way to Search and Walks, and stays behind Settings @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    expect(await calls(page)).toEqual(["enter:loughton"]);
    await page.locator("#searchToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Search");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.goBack();
    await expectTownPage(page, "loughton");
    expect(await calls(page)).toEqual(["enter:loughton", "hide", "enter:loughton"]);
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await expect(stage(page)).toBeVisible();
    await page.goBack();
    await expectTownPage(page, "loughton");
    expect(await calls(page)).toEqual(["enter:loughton", "hide", "enter:loughton"]);
    await tab(page, "Walks").click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\//);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(stage(page)).toBeHidden();
    expect(await calls(page)).toEqual(["enter:loughton", "hide", "enter:loughton", "drop:"]);
  });

  for (const [what, use] of [
    ["the map is moved", async (page) => {
      const { x, y } = onTheMap(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y + 30, { steps: 4 });
      await page.mouse.up();
    }],
    ["the panel is scrolled", async (page) => { await page.locator(".inspector-scroll").evaluate((el) => { el.scrollTop = 120; }); }],
  ]) {
    test(`a directly opened town page is a picture of the raised town until that is made, also when ${what} meanwhile, and never the 2D map @desktop`, async ({ page }) => {
      await open(page, "/places/loughton/", { hold: true });
      await page.waitForFunction(() => window.__fake3d);
      const picture = page.locator('.places-map-still img[src*="/town-loughton-"]');
      const standsThere = async () => {
        await expect(stage(page)).toHaveAttribute("data-mode", "still");
        await expect(picture).toHaveCount(1);
        await expect(picture).toBeVisible();
        expect(await elementAt(page, onTheMap(page))).toBe("3d");
        expect(await calls(page)).toEqual([]);
      };
      await standsThere();
      await use(page);
      await waitForFrames(page, 20);
      await standsThere();
      await expect(page).toHaveURL(/\/places\/loughton\/$/);
      await finishEngine(page);
      await expectTownPage(page, "loughton");
      await expect(picture).toHaveCount(0);
      await tab(page, "Nearby").click();
      await expect(stage(page)).toHaveAttribute("data-pins", "");
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      await page.goBack();
      await expectTownPage(page, "loughton");
      expect(new Set(await calls(page))).toEqual(new Set(["enter:loughton"]));
    });
  }

  test("a tap on a raised town opens what it is on @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    await waitForUiToSettle(page);
    const { link, serial } = await page.evaluate(() => ({ link: placePagePath(placesOf("loughton")[0]), serial: state.cows[0].serialNo }));
    // A place or a real cow on the town's land keeps the town.
    for (const [tapped, url, to] of [
      [{ kind: "place", link }, new RegExp(link), ["place", `visit:${link}`]],
      [{ kind: "cow", serial }, new RegExp(`#cow=${serial}`), ["place", `visit:${serial}`]],
      [{ kind: "trees" }, /\/places\/loughton\/nearby\/\?show=trees/, ["town", "enter:loughton"]],
    ]) {
      await page.evaluate((what) => { window.__fake3d.tapped = what; }, tapped);
      await tapMap(page);
      await expect(page).toHaveURL(url);
      await expect(stage(page)).toHaveAttribute("data-mode", to[0]);
      expect((await calls(page)).at(-1)).toBe(to[1]);
      await page.goBack();
      await expectTownPage(page, "loughton");
    }
  });

  test("a town's Nearby tab opened by its own address comes up in 3D, and a tap on a building there goes down to it and back @desktop", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    expect(await calls(page)).toEqual(["enter:loughton"]);
    await waitForUiToSettle(page);
    const link = await page.evaluate(() => {
      const path = placePagePath(placesOf("loughton")[0]);
      window.__fake3d.tapped = { kind: "place", link: path };
      return path;
    });
    await tapMap(page);
    await expect(page).toHaveURL(new RegExp(link));
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    expect((await calls(page)).at(-1)).toBe(`visit:${link}`);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    expect((await calls(page)).at(-1)).toBe("enter:loughton");
  });

  test("turning 3D view off in Settings leaves the 2D map", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await page.locator("#settingsToggle").click();
    await page.locator('input[name="settingsMap3d"][value="off"]').check();
    await expect.poll(() => calls(page)).toContain("destroy");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(stage(page).locator("canvas")).toHaveCount(0);
  });

  for (const [why, options] of [["its script does not download", { engine: "broken" }], ["the device draws in software", { force: false }]]) {
    test(`the 2D towns map carries on when ${why} @desktop`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const asked = [];
      page.on("request", (request) => { if (ENGINE.test(request.url())) asked.push(request.url()); });
      await open(page, "/places/", options);
      if (options.engine === "broken") await expect.poll(() => asked.length).toBe(1);
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await placesList(page);
      await page.locator('[data-forest-town="loughton"]').click();
      await expect(page).toHaveURL(/\/places\/loughton\//);
      await expect(page.locator("#inspectorTitle")).toHaveText(await townName(page, "loughton"));
      if (options.force === false) expect(asked).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
});

// The engine comes on top of the 2D map only where the connection and the device are good enough for it.
test.describe("The 3D Places map, only where it can be afforded", () => {
  const profiles = [
    ["a slow connection", false, () => Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, effectiveType: "3g", addEventListener: () => {} }) })],
    ["a phone with little memory", false, () => Object.defineProperty(Navigator.prototype, "deviceMemory", { get: () => 2 })],
    ["a fast connection and a capable phone", true, () => {
      Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, effectiveType: "4g", addEventListener: () => {} }) });
      Object.defineProperty(Navigator.prototype, "deviceMemory", { get: () => 8 });
    }],
  ];
  for (const [who, threeD, profile] of profiles) {
    test(`/places/ on ${who} ${threeD ? "loads the 3D forest" : "stays the 2D towns map, and the 3D engine is not asked for"}`, async ({ page }) => {
      let asked = 0;
      page.on("request", (request) => { if (ENGINE.test(request.url())) asked += 1; });
      await page.addInitScript(profile);
      await open(page, "/places/");
      await placesList(page);
      if (threeD) {
        await expect(stage(page)).toHaveAttribute("data-mode", "forest");
        expect(asked).toBeGreaterThan(0);
        return;
      }
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await expect(page.locator(".places-map-still")).toHaveCount(0);
      await expect(page.locator("#mapCanvas")).toBeVisible();
      await waitForUiToSettle(page);
      expect(asked).toBe(0);
    });
  }
});

// A phone's sheet on /places/: down to one line wherever the 3D map is going to be used.
test.describe("A town's chosen places on the flat map", () => {
  test("Wanstead's cafes are gone in on until they stand as three groups or more, and the way back is to the whole town", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/wanstead/", { engine: "fake", force: false });
    const scale = () => page.evaluate(() => state.viewport.scale);
    const resting = () => expect.poll(() => page.evaluate(() => !state.viewportAnimationTo && state.viewportAnimationFrame == null)).toBe(true);
    await resting();
    const whole = await scale();
    await page.locator('#inspectorBody a[href="/places/wanstead/cafes/"]').first().click();
    const groups = () => page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      return buildActiveMapMarkers(worldToScreen, false)
        .filter(({ screenPt: at }) => at.x >= rect.x && at.x <= rect.x + rect.width && at.y >= rect.y && at.y <= rect.y + rect.height).length;
    });
    await expect.poll(groups).toBeGreaterThanOrEqual(3);
    await resting();
    expect(await scale()).toBeGreaterThan(whole * 1.2);
    // Panned away and back: the whole town.
    await page.mouse.move(195, 200);
    await page.mouse.down();
    await page.mouse.move(100, 120, { steps: 5 });
    await page.mouse.up();
    const back = page.locator("#walkBackButton");
    await expect(back).toHaveAccessibleName("Back to Wanstead");
    await back.click();
    // All of the town's box is in the map the sheet leaves.
    await expect.poll(() => page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      return townFitPoints(townFrameScope()).map((point) => worldToScreen(point))
        .every(({ x, y }) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height);
    })).toBe(true);
  });
});

test.describe("The 3D Places map's live trains", () => {
  test("TfL is asked while the forest is in 3D, and not once the 2D map is showing @desktop", async ({ page }) => {
    let asked = 0;
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      asked++;
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "application/json",
        body: JSON.stringify([{ vehicleId: "001", stationName: "Leytonstone Underground Station", timeToStation: 60, platformName: "Westbound - Platform 1", timestamp: new Date().toISOString() }]),
      });
    });
    await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    await expect.poll(() => page.evaluate(() => window.__fake3d.trains.at(-1))).toEqual(["Leytonstone"]);
    // The Walks page, which is the 2D map: a phone's forest has its tabs folded away.
    await page.evaluate(() => navigateInApp("/walks"));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect.poll(() => page.evaluate(() => window.__fake3d.trains.at(-1))).toEqual([]);
    expect(asked).toBe(1);
  });

  test("TfL is asked about buses while the forest is in 3D, and they go once the 2D map is showing @desktop", async ({ page }) => {
    let asked = 0;
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      asked++;
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "application/json",
        body: JSON.stringify([{ vehicleId: "LX1", lineId: "20", naptanId: "1500IM1055", timeToStation: 60, direction: "inbound", timestamp: new Date().toISOString() }]),
      });
    });
    await page.addInitScript(() => { window.__ffLiveBusesOn = true; });
    await page.addInitScript(fastConnection);
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    await expect.poll(() => page.evaluate(() => window.__fake3d.buses.at(-1))).toEqual(["20"]);
    await page.evaluate(() => navigateInApp("/walks"));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect.poll(() => page.evaluate(() => window.__fake3d.buses.at(-1))).toEqual([]);
    expect(asked).toBe(1);
  });
});

test.describe("The 3D Places map's sheet on a phone", () => {
  const sheet = (page) => page.evaluate(() => {
    const { height } = els.inspector.getBoundingClientRect();
    return Math.round((height / window.innerHeight) * 100);
  });
  const PEEK = 20;
  const HALF = 50;
  const handle = (page) => page.locator("#inspectorDragHandle");
  async function drag(page, to) {
    const box = await handle(page).boundingBox();
    const y = box.y + 8;
    await page.mouse.move(195, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(195, y + ((to - y) * i) / 8);
    await page.mouse.up();
  }

  test("it is down to one line from the start, with the 2D map framed above it, and stays so if the 3D map never comes", async ({ page }) => {
    await open(page, "/places/", { engine: "broken" });
    expect(await sheet(page)).toBeLessThan(PEEK);
    await expect(page.locator("#inspectorTitle")).toBeInViewport({ ratio: 1 });
    const above = await page.evaluate(() => {
      const top = els.inspector.getBoundingClientRect().top;
      const points = allTownsFitPoints().map((point) => worldToScreen(point)).map((at) => at.y / pixelRatio());
      return { lowest: Math.max(...points), highest: Math.min(...points), top };
    });
    expect(above.lowest).toBeLessThanOrEqual(above.top);
    expect(above.lowest).toBeGreaterThan(above.top * 0.75);
    // The script has failed, and nothing stands in for a map that is not coming.
    await page.waitForFunction(() => placesMap3d.noScript && !document.querySelector(".places-map-still, .map-wait-pill"));
    await waitForFrames(page, 10);
    expect(await sheet(page)).toBeLessThan(PEEK);
  });

  for (const [why, options, prepare] of [
    ["the device draws in software", { force: false }, null],
    ["3D view is off", {}, () => localStorage.setItem("ff-3d-off-v1", "1")],
  ]) {
    test(`it is folded to its title and tabs too where ${why}`, async ({ page }) => {
      if (prepare) await page.addInitScript(prepare);
      await open(page, "/places/", options);
      await expect(page.locator("[data-forest-panel]")).toBeHidden();
      await expect(page.locator("#nearbyToggle")).toBeInViewport({ ratio: 1 });
      expect(await sheet(page)).toBeLessThan(PEEK);
    });
  }

  test("the list comes up by a pull, a tap and the keyboard, and goes back down", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    const list = page.locator("[data-forest-panel]");
    await expect(list).toBeHidden();
    await expect(page.getByRole("button", { name: "Show the list of places" })).toHaveAttribute("aria-expanded", "false");
    await drag(page, 180);
    await expect(list).toBeVisible();
    expect(await sheet(page)).toBeGreaterThan(HALF);
    await expect(page.getByRole("separator", { name: "Drag to resize panel" })).toHaveAttribute("aria-valuenow", /^[5-8]\d$/);
    await drag(page, page.viewportSize().height - 70);
    await expect(list).toBeHidden();
    await expect.poll(() => sheet(page)).toBeLessThan(PEEK);
    // A tap anywhere on the line that is left.
    const line = await page.locator("#inspectorTitle").boundingBox();
    await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
    await expect(list).toBeVisible();
    await drag(page, page.viewportSize().height - 70);
    await expect(list).toBeHidden();
    await handle(page).focus();
    await page.keyboard.press("Enter");
    await expect(list).toBeVisible();
    for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowDown");
    await expect(list).toBeHidden();
    await page.keyboard.press("ArrowUp");
    await expect(list).toBeVisible();
  });

  test("a town opens at the usual height, and Places comes back from it folded", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await tapMap(page);
    await expectTownPage(page, "loughton");
    await expect.poll(() => sheet(page)).toBe(HALF);
    await page.goBack();
    await expectForest(page);
    await expect.poll(() => sheet(page)).toBeLessThan(PEEK);
    await drag(page, 180);
    const pulled = await sheet(page);
    expect(pulled).toBeGreaterThan(HALF);
    await page.locator('[data-forest-town="loughton"]').click();
    await expectTownPage(page, "loughton");
    await expect.poll(() => sheet(page)).toBe(HALF);
    await page.goBack();
    await expectForest(page);
    // Coming back folds it again, however it was left.
    await expect.poll(() => sheet(page)).toBeLessThan(PEEK);
  });

  test("any other screen has its usual sheet, and Places starts again from its peek after it", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    for (const toggle of ["#searchToggle", "#settingsToggle"]) {
      await drag(page, 180);
      await expect(page.locator("[data-forest-panel]")).toBeVisible();
      await page.locator(toggle).click();
      await expect(page.locator("#inspectorTitle")).toHaveText(toggle === "#searchToggle" ? /Search/ : "Settings");
      await expect.poll(() => sheet(page)).toBe(HALF);
      await page.evaluate(() => navigateInApp("/nearby"));
      await expect.poll(() => sheet(page)).toBe(HALF);
      await page.evaluate(() => navigateInApp("/places/"));
      await expectForest(page);
      await expect.poll(() => sheet(page)).toBeLessThan(PEEK);
    }
  });
});

// The panel down to its title and section tabs, clear of the nav bar.
async function expectFolded(page, when) {
  await expect(page.locator("#inspector"), when).toHaveClass(/(^| )minimized( |$)/);
  await expect(page.locator("#inspectorTitle"), when).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const tabs = els.inspector.querySelector(".town-tabs");
    const lowest = Math.max(box(els.inspectorTitle).bottom, tabs ? box(tabs).bottom : 0);
    return box(els.inspector).height < 180 && lowest <= box(els.inspector).bottom + 1 && box(els.inspector).bottom <= box(els.inspectorActions).top;
  }), when).toBe(true);
}
const foldButton = (page) => page.getByRole("button", { name: "Show or hide the panel" });

test.describe("Explore and the panel's fold button on a phone", () => {
  const exploreFrom = async (page, when, get) => {
    await get();
    await page.locator("#exploreToggle").click();
    await expectFolded(page, when);
    await expect(page.locator("#inspectorTitle"), when).toHaveText("Epping Forest Finds");
  };
  const go = (page, path) => () => page.evaluate((to) => navigateInApp(to), path);
  const search = (page) => async () => {
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("oak");
    await expect(page.locator("#inspectorTitle")).toHaveText("Search");
  };

  for (const [map, options] of [["3D", {}], ["flat", { force: false }]]) {
    test(`Explore always ends with the panel folded to its title and tabs, with the ${map} map`, async ({ page }) => {
      test.setTimeout(120000);
      await open(page, "/places/", options);
      await exploreFrom(page, "from Search over Places, with a query typed", search(page));
      await exploreFrom(page, "from Settings over Places", async () => {
        await page.locator("#settingsToggle").click();
        await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
      });
      await exploreFrom(page, "from Community over Places", async () => {
        await page.locator("#reportToggle").click();
        await expect(page.locator("#inspectorTitle")).not.toHaveText("Epping Forest Finds");
      });
      await exploreFrom(page, "from a town", go(page, "/places/loughton/"));
      await exploreFrom(page, "from Nearby with the panel open", go(page, "/nearby"));
      await exploreFrom(page, "from Walks", go(page, "/walks"));
      await exploreFrom(page, "from a place", () => page.evaluate(() => navigateInApp(`/find/${state.landmarks.find((place) => place.findSlug).findSlug}/`)));
      await exploreFrom(page, "from Search over Nearby", async () => { await go(page, "/nearby")(); await search(page)(); });
      // On Explore already, with the panel open.
      await page.locator("#inspectorDragHandle").click();
      await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
      await exploreFrom(page, "from Explore itself, open", async () => {});
      await exploreFrom(page, "from Explore itself, folded", async () => {});
    });

    test(`choosing a section tab on the folded panel opens it, with the ${map} map`, async ({ page }) => {
      await open(page, "/places/", options);
      for (const name of ["Nearby", "Walks"]) {
        await page.locator("#exploreToggle").click();
        await expectFolded(page, name);
        if (name === "Nearby") await page.locator("#nearbyToggle").click();
        else await page.locator("#inspectorBody .town-tabs").getByRole("link", { name }).click();
        await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
      }
    });
  }

  test("the fold button folds the panel and opens it again, on the forest, a town and a place", async ({ page }) => {
    await open(page, "/places/loughton/", { force: false });
    for (const path of ["/places/loughton/", "/places/", "/nearby", "place"]) {
      await page.evaluate((to) => navigateInApp(to === "place" ? `/find/${state.landmarks.find((place) => place.findSlug).findSlug}/` : to), path);
      if (path === "/places/") await placesList(page);
      const fold = foldButton(page);
      await expect(fold, path).toHaveAttribute("aria-expanded", "true");
      const box = await fold.boundingBox();
      expect(Math.min(box.width, box.height), path).toBeGreaterThanOrEqual(44);
      await fold.click();
      await expect(fold, path).toHaveAttribute("aria-expanded", "false");
      await expectFolded(page, path);
      await fold.press("Enter");
      await expect(fold, path).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator("#inspector"), path).not.toHaveClass(/minimized/);
    }
  });

  for (const width of [320, 430]) {
    test(`the fold button keeps clear of the header's title and breadcrumb at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await open(page, "/places/buckhurst-hill/", { force: false });
      for (const path of ["/places/buckhurst-hill/", "/walks", "/community", "place"]) {
        await page.evaluate((to) => navigateInApp(to === "place" ? `/find/${state.landmarks.filter((place) => place.findSlug).sort((a, b) => b.name.length - a.name.length)[0].findSlug}/` : to), path);
        await expect(foldButton(page)).toBeVisible();
        await expect.poll(() => page.evaluate(() => {
          const button = els.inspectorFold.getBoundingClientRect();
          // The chevron itself, and what is written in the header.
          const glyph = els.inspectorFold.querySelector("svg").getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(els.inspectorTitle);
          const written = [...range.getClientRects()].filter((line) => line.width);
          const controls = [...els.inspector.querySelectorAll(".panel-header :is(a, button)")].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
          const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          return { title: written.filter((r) => meets(r, glyph)).length, controls: controls.filter((r) => meets(r, button)).length };
        }), path).toEqual({ title: 0, controls: 0 });
      }
    });
  }

  test("Explore leaves Search on a desktop, where the panel never folds and has no fold button @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "a panel beside the map");
    await open(page, "/places/");
    await search(page)();
    await page.locator("#exploreToggle").click();
    await expectForest(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    await expect(page.locator("#inspectorFold")).toBeHidden();
  });

  test("snapshot: a town's panel folded by its button", async ({ page, isMobile }) => {
    test.skip(!isMobile, "only a phone's sheet folds");
    await open(page, "/places/loughton/", { force: false });
    await foldButton(page).click();
    await expectFolded(page);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot("panel-folded-town.png");
  });
});

const SPOTS = require("../../places-map/data/spots.json");

const CALMER = new Set(require("../../data/places-map/buildings.json").buildings.filter((b) => b.bounce < 1).map((b) => b.id));
// How many towns the app has, all of them with land.
const TOWNS = 12;
// `key` of the map's state once it has stood unchanged through so many frames. They are counted and not timed, so that a device that draws slowly
// does not pass for one that has finished. `drawn`: only frames that the map itself drew count, for while it goes on drawing, and none with a
// painting of the ground close to being made: on a slow device a coarse one stands through many frames while the finer one is painted. Otherwise it is
// frames of the page, once the map says that what is in view is as fine as it gets.
const unchanged = async (page, key, { drawn = false, frames = 90 } = {}) => {
  await page.evaluate(() => { delete window.__unchanged; });
  const handle = await page.waitForFunction(([key, drawn, frames]) => {
    const { state } = placesMap3d.map;
    const was = window.__unchanged;
    const same = was?.value === state[key] && (drawn ? state[key] > 0 && !state.painting : state.detailed && !state.moving);
    const more = !drawn || was?.frame !== state.frames;
    window.__unchanged = { value: state[key], frame: state.frames, seen: same ? was.seen + Number(more) : 0 };
    return window.__unchanged.seen >= frames && { value: state[key] };
  }, [key, drawn, frames], { timeout: 30000 });
  return (await handle.jsonValue()).value;
};
// The real engine, once the screen's own picture is showing and nothing in it is on its way anywhere. A category's page and a
// town's Nearby tab are the raised town, with pins.
const modeOf = (path) => {
  const [, , slug] = path.split("/");
  return !slug ? "forest" : `town:${slug}`;
};
const settled = (page, path) => page.waitForFunction((wanted) => {
  const { mode, map } = placesMap3d;
  return mode === wanted && !state.viewportAnimationTo && map.state.fade === 1 && !map.state.moving;
}, modeOf(path));

async function openReal(page, path, { drawn = false, asks = false, unseen = false } = {}) {
  await open(page, path, { engine: "real", drawn, asks, unseen });
  await settled(page, path);
  // Its pins are the app's: they are all there once the places are.
  if (path.endsWith("/nearby/")) await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}
// The part of the screen that is clear of the panel, the nav and the top edge, in CSS pixels.
const clearPart = () => {
  const { width, height } = placesMapStage().getBoundingClientRect();
  const { left, top, right, bottom } = placesMap3d.insets;
  return [left, top, width - right, height - bottom];
};
// A real finger drag towards the actual shared border (or the near point towards a station-only neighbour), accounting for
// the camera's yaw and pitch. Do not use a test-only camera move: this must be achievable from a phone's map at rest.
const panToTownEdge = async (page, slug, { tries = 4, requireHint = true } = {}) => {
  const touch = await page.context().newCDPSession(page);
  const offered = () => page.locator(".places-next-town.is-there").evaluateAll((nodes) => nodes.map((n) => n.dataset.town));
  const from = await page.evaluate(() => placesMap3d.map.state.up);
  const url = page.url();
  const before = await page.evaluate(() => placesMap3d.map.state.at);
  for (let i = 0; i < tries; i++) {
    const found = await page.evaluate(({ slug, from }) => {
      const a = loadedTownBySlug(from), b = loadedTownBySlug(slug);
      const keys = new Set(b.border.map((p) => p.join(",")));
      const shared = a.border.filter((p) => keys.has(p.join(",")));
      const goal = shared.length ? [0, 1].map((k) => shared.reduce((sum, p) => sum + p[k], 0) / shared.length) : [b.centre.lon, b.centre.lat];
      const points = shared.length ? shared : a.border;
      const d = (p) => Math.hypot((p[0] - goal[0]) * 0.62, p[1] - goal[1]);
      const edge = points.reduce((best, p) => d(p) < d(best) ? p : best);
      const stage = placesMapStage().getBoundingClientRect();
      const panel = els.inspector?.getBoundingClientRect();
      const { left, top, right, bottom } = placesMap3d.insets;
      const x = (left + stage.width - right) / 2;
      const y = (top + Math.min(stage.height - bottom, panel?.top - stage.y || stage.height)) / 2;
      const w = stage.width - right - left, h = 2 * (y - top);
      const at = placesMap3d.map.place(...edge);
      if (!at) return null;
      const dx = at[0] - x, dy = at[1] - y, long = Math.hypot(dx, dy);
      if (!(long > 5) || w < 120 || h < 70) return null;
      const [ux, uy] = [dx / long, dy / long];
      const reach = Math.min(ux ? w * 0.37 / Math.abs(ux) : Infinity, uy ? h * 0.37 / Math.abs(uy) : Infinity);
      return { x: stage.x + x + ux * reach * 0.65, y: stage.y + y + uy * reach * 0.65, dx: -ux * reach * 1.65, dy: -uy * reach * 1.65 };
    }, { slug, from });
    if (!found) break;
    const move = (type, part) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: found.x + found.dx * part, y: found.y + found.dy * part, id: 0 }] });
    await move("touchStart", 0);
    for (let j = 1; j <= 12; j++) { await move("touchMove", j / 12); await waitForFrames(page, 1); }
    await move("touchEnd", 1);
    await page.waitForFunction(() => !placesMap3d.map.state.moving, null, { timeout: 30_000 });
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => placesMap3d.map.state.up)).toBe(from);
    const shown = await offered();
    expect(shown.every((s) => s === slug), "only the direction the finger explored is offered").toBe(true);
    if (shown.length) break;
  }
  const after = await page.evaluate(() => placesMap3d.map.state.at);
  expect(Math.hypot(after[0] - before[0], after[1] - before[1]), "the overview has actually stayed panned").toBeGreaterThan(0.1);
  const share = await page.evaluate(`(() => {
    const ring = placesMap3d.map.state.land[0], [left, top, right, bottom] = (${clearPart})();
    const stage = placesMapStage().getBoundingClientRect();
    const edge = Math.min(bottom, document.getElementById("inspector").getBoundingClientRect().top - stage.y);
    let inside = 0;
    for (let x = 0; x < 24; x++) for (let y = 0; y < 16; y++) {
      const at = [left + (x + 0.5) * (right - left) / 24, top + (y + 0.5) * (edge - top) / 16];
      if ((${within})(at, ring)) inside++;
    }
    return inside / (24 * 16);
  })()`);
  expect(share, "a substantial part of the map still shows the current town").toBeGreaterThan(0.35);
  if (requireHint) await expect.poll(offered).toEqual([slug]);
  await touch.detach();
};
const within = ([x, y], ring) => ring.reduce((odd, [ax, ay], i) => {
  const [bx, by] = ring[(i + ring.length - 1) % ring.length];
  return (ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd;
}, false);
// Neighbours on their real places may overlap: a click on a part of this one that no other is in front of.
const clickShown = async (page, id) => {
  const { at, top } = await page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
  const tall = at[1] - top[1];
  for (const up of [0.5, 0.75, 0.25, 0.9, 0.1, 1.1]) {
    for (const side of [0, -0.3, 0.3, -0.6, 0.6, -0.9, 0.9, -1.2, 1.2]) {
      const [x, y] = [at[0] + side * tall, at[1] - up * tall];
      // From off the land each time: the building under the pointer is held through a shift of a few pixels.
      await page.mouse.move(2, 2);
      await page.mouse.move(x, y);
      await waitForFrames(page, 3);
      if (await page.evaluate(({ id, x, y }) => placesMap3d.map.state.over.mark === id && document.elementFromPoint(x, y)?.matches(".places-map-3d-scene"), { id, x, y })) return page.mouse.click(x, y);
    }
  }
  throw new Error(`nothing of ${id} can be clicked`);
};
// Zooms in about a building that the town's own view holds back, until it stands there.
const comeToSee = async (page, id) => {
  const spot = () => page.evaluate((wanted) => placesMap3d.map.spots().find((one) => one.id === wanted), id);
  await expect.poll(async () => (await spot()).veiled).toBe(true);
  for (let turn = 0; turn < 40 && (await spot()).veiled; turn++) {
    const at = await spot().then(one => one.at);
    // Wheel at the building itself if the real scene is unobstructed. Otherwise use the
    // nearest clear point on the outward side of it: zooming about that point draws the
    // building inward, away from the controls, instead of sending it off the screen.
    const anchor = await page.evaluate(([x, y]) => {
      const scene = (px, py) => document.elementFromPoint(px, py)?.matches(".places-map-3d-scene");
      if (scene(x, y)) return [x, y];
      const box = placesMapStage().getBoundingClientRect();
      const { left, top, right, bottom } = placesMap3d.insets;
      const mid = [box.left + (left + box.width - right) / 2, box.top + (top + box.height - bottom) / 2];
      const candidates = [];
      for (const r of [12, 24, 40, 56, 80, 112, 160]) {
        for (let t = 0; t < 16; t++) {
          const dx = r * Math.cos(t * Math.PI / 8), dy = r * Math.sin(t * Math.PI / 8);
          if (scene(x + dx, y + dy)) candidates.push({ p: [x + dx, y + dy], r, inward: dx * (x - mid[0]) + dy * (y - mid[1]) });
        }
        const outward = candidates.filter(one => one.inward >= 0).sort((a, b) => b.inward - a.inward);
        if (outward.length) return outward[0].p;
      }
      return candidates.sort((a, b) => a.r - b.r)[0]?.p || null;
    }, at);
    expect(anchor, "a real map point to wheel over").not.toBeNull();
    await page.mouse.move(...anchor);
    await page.mouse.wheel(0, -200);
    await waitForFrames(page, 6);
  }
  await expect.poll(async () => { const now = await spot(); return !now.veiled && now.pop > 0.95; }).toBe(true);
};
const chooseReal = async (page, slug) => {
  await page.evaluate((town) => chooseTown(town), slug);
  await settled(page, `/places/${slug}/`);
};

// On a phone a town comes closer, with some of its land's rim and of the country beside it off the sides and under the sheet, where no pixel of them
// can be looked at. A screen this wide has the town as a laptop does, all of it in the clear part.
const seeAllRound = async (page) => {
  if (page.viewportSize().width < 600) await page.setViewportSize({ width: 600, height: 960 });
};

// The phone's sensor, saying over and over how it is held, as a phone's does. `window.__beta` null: it says nothing.
async function holdPhone(page, beta) {
  await page.evaluate((value) => {
    // Observe the real spring passed to the renderer, without changing its readings or motion.
    // Equal camera samples can otherwise report "settled" before a delayed sensor event arrives.
    const map = placesMap3d.map;
    if (window.__watchedSway !== map) {
      const sway = map.sway;
      map.sway = function (follow) {
        return sway.call(this, (...args) => {
          const reading = follow(...args);
          window.__swayReading = reading;
          return reading;
        });
      };
      window.__watchedSway = map;
      window.__swayReading = null;
    }
    window.__beta = value;
    const send = () => window.__beta !== null && window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: null, beta: window.__beta, gamma: 0 }));
    window.__sensor ||= setInterval(send, 50);
    send();
  }, beta);
  if (beta !== null) await page.waitForFunction((value) => {
    const reading = window.__swayReading;
    return state.tiltBetaSensor === value && reading?.[1] === tiltLiftShare(value) && reading[2] === false;
  }, beta, { timeout: 20_000 });
}
// How much of its depth the land keeps (1 is straight down on it), once the view has stopped going after the phone.
async function looksDown(page) {
  let was = NaN;
  await expect.poll(async () => {
    const now = await page.evaluate(() => placesMap3d.map.lens.lean);
    const still = Math.abs(now - was) < 0.001;
    was = now;
    return still;
  }, { intervals: [400], timeout: 20_000 }).toBe(true);
  return was;
}
// How far the raised town's painted buildings, or all the forest's land, go past the clear part, as a share of it.
const pastClear = (page) => page.evaluate(`(() => {
  const { land, up } = placesMap3d.map.state;
  const all = up ? placesMap3d.map.spots().filter((spot) => spot.t === up).flatMap((spot) => [spot.at, spot.top]) : land.flat();
  const [left, top, right, bottom] = (${clearPart})();
  return Math.max(0, ...all.map(([x, y]) => Math.max((left - x) / (right - left), (x - right) / (right - left), (top - y) / (bottom - top), (y - bottom) / (bottom - top))));
})()`);

test.describe("The 3D Places map as the phone is tilted", () => {
  test.use({ deviceScaleFactor: 1 });

  test("laid flat the forest, a town and a place are looked straight down on, and lifted they lean back as they were", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a desktop's mouse says it is no phone");
    test.setTimeout(150_000);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openReal(page, "/places/");
    const overThe = async (what) => {
      const resting = await looksDown(page);
      const past = await pastClear(page);
      await holdPhone(page, 70);
      // Held as a phone is held, nothing has changed.
      expect(Math.abs((await looksDown(page)) - resting), `${what}, held up`).toBeLessThan(0.01);
      await holdPhone(page, 0);
      const flat = await looksDown(page);
      expect(flat, `${what}, flat`).toBeGreaterThan(0.95);
      expect(await pastClear(page), `${what}, still all in the clear part`).toBeLessThanOrEqual(past + 0.02);
      await holdPhone(page, 30);
      const between = await looksDown(page);
      expect(between, `${what}, half lifted`).toBeLessThan(flat - 0.02);
      expect(between, `${what}, half lifted`).toBeGreaterThan(resting + 0.02);
      await holdPhone(page, 70);
      expect(Math.abs((await looksDown(page)) - resting), `${what}, lifted again`).toBeLessThan(0.01);
      await holdPhone(page, null);
    };
    await overThe("the forest");
    await chooseReal(page, "loughton");
    await overThe("a town");
    await page.evaluate(() => navigateInApp(placePagePath(placesOf("loughton")[0])));
    await expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 30_000 });
    await overThe("a place");
  });
});

// One pixel to a CSS pixel here and wherever what is looked at is a place, a size or an address: the app's own 2D map is painted in software too. The
// snapshots, day and night and the sharp displays have the device's own.
test.describe("The 3D Places map, real engine", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  test("beside the map the panel is full and the whole forest stands in the middle of the part it leaves clear @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "on a phone the panel is under the map");
    await openReal(page, "/places/");
    const { land, room, tall } = await page.evaluate(`(() => {
      const all = placesMap3d.map.state.land.flat();
      const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
      return { land: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], room: (${clearPart})(), tall: els.inspector.getBoundingClientRect().height / window.innerHeight };
    })()`);
    expect(tall).toBeGreaterThan(0.75);
    expect(land[0]).toBeGreaterThanOrEqual(room[0]);
    expect(land[1]).toBeGreaterThanOrEqual(room[1]);
    expect(land[2]).toBeLessThanOrEqual(room[2]);
    expect(land[3]).toBeLessThanOrEqual(room[3]);
    expect(Math.abs((land[0] + land[2]) - (room[0] + room[2])) / 2).toBeLessThan((room[2] - room[0]) * 0.1);
    expect((land[3] - land[1]) / (room[3] - room[1])).toBeGreaterThan(0.5);
  });

  // On a phone a town comes closer: the rim of its land may go a little off, never its painted buildings or its middle.
  test("a town stands clear of the panel, all twelve of them: all of it on a wide screen, and on a phone closer, with its buildings and its middle in @desktop", async ({ page, isMobile }) => {
    await openReal(page, "/places/");
    const slugs = await page.evaluate(() => placesMap3d.map.slugs);
    expect(slugs).toHaveLength(TOWNS);
    let all = 0;
    for (const slug of slugs) {
      await chooseReal(page, slug);
      const { land, marks, room } = await page.evaluate(`(() => {
        const { land, up } = placesMap3d.map.state;
        const of = (all) => all.length ? [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))] : null;
        const marks = placesMap3d.map.spots().filter((spot) => spot.t === up).flatMap((spot) => [spot.at, spot.top]);
        return { land: of(land.flat()), marks: of(marks), room: (${clearPart})() };
      })()`);
      const [wide, high] = [room[2] - room[0], room[3] - room[1]];
      // How far over each side of the clear part a box may go.
      const inside = (box, over, what) => {
        expect(box[0], `${slug}, ${what}, left`).toBeGreaterThanOrEqual(room[0] - over * wide);
        expect(box[1], `${slug}, ${what}, top`).toBeGreaterThanOrEqual(room[1] - over * high);
        expect(box[2], `${slug}, ${what}, right`).toBeLessThanOrEqual(room[2] + over * wide);
        expect(box[3], `${slug}, ${what}, bottom`).toBeLessThanOrEqual(room[3] + over * high);
      };
      if (marks) inside(marks, 0, "buildings");
      // On a phone the town stands from the top of the map and the foot of its land goes behind the panel, down to the foot of the screen at most.
      if (isMobile) {
        expect(land[0], `${slug}, land, left`).toBeGreaterThanOrEqual(room[0] - 0.12 * wide);
        expect(land[1], `${slug}, land, top`).toBeGreaterThanOrEqual(room[1] - 0.12 * high);
        expect(land[2], `${slug}, land, right`).toBeLessThanOrEqual(room[2] + 0.12 * wide);
        expect(land[3], `${slug}, land, bottom`).toBeLessThanOrEqual(page.viewportSize().height);
      } else inside(land, 0, "land");
      const filled = Math.max((land[2] - land[0]) / wide, (land[3] - land[1]) / high);
      // And it fills what there is, one way or the other (the cliff at its foot is not measured).
      expect(filled, slug).toBeGreaterThan(isMobile ? 0.72 : 0.6);
      all += filled;
      expect((land[0] + land[2]) / 2, `${slug}, middle across`).toBeGreaterThan(room[0] + wide * 0.3);
      expect((land[0] + land[2]) / 2, `${slug}, middle across`).toBeLessThan(room[2] - wide * 0.3);
      // The others have gone.
      expect(await page.evaluate(() => placesMap3d.map.state.towns.filter((town) => town.there > 0).map((town) => town.slug))).toEqual([slug]);
    }
    // A fifth closer on a phone than a view with all of each town in, which fills about three quarters on the whole.
    if (isMobile) expect(all / slugs.length).toBeGreaterThan(0.78);
  });

  // The share of the clear part of the map that is the blue of water.
  const water = async (page) => {
    const [left, top, right, bottom] = await page.evaluate(`(${clearPart})()`);
    const shot = await page.screenshot({ clip: { x: left, y: top, width: right - left, height: bottom - top } });
    return page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let blue = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 2] > data[i] + 45 && data[i + 2] > data[i + 1] + 8) blue += 1;
      return blue / (data.length / 4);
    }, shot.toString("base64"));
  };
  for (const [slug, seen, least] of [["walthamstow", "the reservoirs", 0.02], ["leyton", "the river on the marshes", 0.0001], ["waltham-abbey", "the lakes along the Lea", 0.003]]) {
    test(`a tap on ${slug}'s land opens it in 3D, with its own streets and ${seen} @desktop`, async ({ page }) => {
      await openReal(page, "/places/", { drawn: true });
      const at = await page.evaluate((wanted) => {
        const { centre } = loadedTownBySlug(wanted);
        return placesMap3d.map.lies([[centre.lon, centre.lat]]).at[0];
      }, slug);
      await page.mouse.click(...at);
      await expectTownPage(page, slug);
      await settled(page, `/places/${slug}/`);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.streets.map(({ slug: town, there }) => [town, Math.round(there * 100)]))).toEqual([[slug, 100]]);
      expect(await water(page)).toBeGreaterThan(least);
    });
  }

  // The pixels of the page in a box round each of these places, as the names and their pointers leave it, this many pixels to each side.
  const pixelsRound = async (page, places, side) => {
    await page.addStyleTag({ content: ".places-map-3d-names { visibility: hidden }" });
    const shot = await page.screenshot({ scale: "css" });
    return page.evaluate(async ([png, all, half]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      return all.map(([x, y]) => {
        const [left, top] = [Math.round(x) - half, Math.round(y) - half];
        const { data } = context.getImageData(left, top, half * 2 + 1, half * 2 + 1);
        return Array.from({ length: data.length / 4 }, (_, n) => ({ at: [left + (n % (half * 2 + 1)), top + Math.floor(n / (half * 2 + 1))], rgb: [...data.slice(n * 4, n * 4 + 3)] }));
      });
    }, [shot.toString("base64"), places, side]);
  };
  // What is over the edge of the land at each end of a line: the pixels round it that are clear of the land, of its cut side and of its foot, and
  // are not the country, which is always greener than it is red, in the shade as well. `straightOn`: a raised town's cut side can be higher on the
  // screen than what is looked at, so there it is the open country that the line would come to first if it went straight on.
  const overTheEdge = async (page, { straightOn = false } = {}) => {
    const { ends, land, foot, ppu } = await page.evaluate(() => placesMap3d.map.state);
    const side = Math.min(straightOn ? 24 : 60, Math.round(7 * ppu));
    // Trees stand on the land up to its edge, no taller than this against its cut side (`TREETOP` and `DEPTH`, places-map/src/map.js).
    const rings = land.flatMap((ring, n) => [...(straightOn ? [-0.6] : []), 0, 0.5, 1].map((share) => ring.map(([x, y], i) => [x, y + (foot[n][i][1] - y) * share])));
    const middles = ends.map(([gone, whole]) => {
      const [dx, dy] = [gone[0] - whole[0], gone[1] - whole[1]].map((d) => d / apart(gone, whole));
      let far = 0;
      while (straightOn && [0, 6, 12].some((more) => rings.some((ring) => within([gone[0] + dx * (far + more), gone[1] + dy * (far + more)], ring)))) far += 1;
      return [gone[0] + dx * far, gone[1] + dy * far];
    });
    const boxes = await pixelsRound(page, middles, side);
    return boxes.map((box, n) => {
      const [x, y] = middles[n];
      const near = rings.filter((ring) => ring.some(([a, b]) => Math.abs(a - x) < side * 4 && Math.abs(b - y) < side * 4));
      const clear = box.filter(({ at: [a, b] }) => [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].every(([dx, dy]) => !near.some((ring) => within([a + dx, b + dy], ring))));
      return { clear: clear.length, over: clear.filter(({ rgb: [r, g] }) => r > g).length };
    });
  };
  // How much of a small box at each of these places is a railway as it is seen from far off: a warm grey, neither the green of the land nor the white of
  // a road nor the red of a roof.
  const railway = async (page, places) => (await pixelsRound(page, places, 3)).map((box) => box.filter(({ rgb: [r, g, b] }) => r >= g - 1 && r - b > 6 && r - b < 60 && r > 60 && r < 185).length / box.length);
  test("where a line leaves the map it is whole to the edge of the land, with no cloud, and no words are written there but the towns' names @desktop", async ({ page, isMobile }) => {
    // Every word that is written on a canvas of the page's map.
    await page.addInitScript(() => {
      window.__written = [];
      for (const how of ["fillText", "strokeText"]) {
        const write = CanvasRenderingContext2D.prototype[how];
        CanvasRenderingContext2D.prototype[how] = function (text, ...at) {
          if (this.canvas.closest?.("#placesMapStage")) window.__written.push(text);
          return write.call(this, text, ...at);
        };
      }
    });
    await openReal(page, "/places/", { drawn: true });
    if (isMobile) await expect.poll(() => page.evaluate(() => placesMap3d.map.state.names.filter((name) => name.shown === 1).length)).toBe(12);
    expect(await page.evaluate(() => window.__written), "words on the map besides the names, which are painted apart").toEqual([]);
    const edges = await overTheEdge(page);
    // Not the branch by Wanstead: it is under the ground, so it does not reach the edge.
    expect(edges).toHaveLength(5);
    expect(edges.reduce((sum, { clear }) => sum + clear, 0)).toBeGreaterThan(400);
  });

  test("a town's panel takes nothing out of the map above it", async ({ page }) => {
    await seeAllRound(page);
    await openReal(page, "/places/epping/", { drawn: true });
    await page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
    // Clear of the panel and of the shadow it casts.
    const height = Math.floor((await page.locator("#inspector").boundingBox()).y) - 60;
    // The whole page as it is painted, with the panel and then with it out of sight, though still where it was.
    const picture = () => page.screenshot({ scale: "css" }).then((shot) => shot.toString("base64"));
    const withPanel = await picture();
    await page.addStyleTag({ content: "#inspector { visibility: hidden !important; }" });
    const differ = await page.evaluate(async ([a, b, rows]) => {
      const [one, other] = await Promise.all([a, b].map(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, rows).data;
      }));
      return one.reduce((count, value, i) => count + (Math.abs(value - other[i]) > 8), 0);
    }, [withPanel, await picture(), height]);
    expect(differ).toBe(0);
  });

  test("where the land of a raised town cuts a line it is whole up to the edge and gone just past it @desktop", async ({ page }) => {
    await seeAllRound(page);
    await openReal(page, "/places/epping/", { drawn: true });
    // At Epping's own station, where the line begins, it stops as it is: it leaves the land once.
    for (const [slug, cuts] of [["epping", 1], ["theydon-bois", 2]]) {
      if (slug !== "epping") await chooseReal(page, slug);
      // The town is at rest before its ground is in full: the lines are read off the finished picture.
      await page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
      const { ends } = await page.evaluate(() => placesMap3d.map.state);
      expect(ends, slug).toHaveLength(cuts);
      for (const { clear, over } of await overTheEdge(page, { straightOn: true })) { expect(clear, slug).toBeGreaterThan(200); expect(over, slug).toBe(0); }
      // A little way inside the edge, and as far past it as the line takes to go three times over.
      const along = (share) => ends.map(([gone, edge]) => [0, 1].map((k) => edge[k] + (gone[k] - edge[k]) * share));
      for (const share of await railway(page, along(-1.5))) expect(share, `${slug}, just inside the edge`).toBeGreaterThan(0.5);
      for (const share of await railway(page, along(3))) expect(share, `${slug}, past the edge`).toBeLessThan(0.2);
    }
  });

  // How tall a town's buildings are against its land.
  const height = (page, slug) => page.evaluate((town) => Math.max(...placesMap3d.map.spots().filter((spot) => spot.t === town).map(({ at, top }) => at[1] - top[1])) / placesMap3d.map.state.ppu, slug);

  test("a town that is opened gets its own streets and houses, and its landmarks stand among them at half their height or less @desktop", async ({ page, isMobile }) => {
    const asked = [];
    page.on("request", (request) => { if (/\/places-map\/(towns\/|close\/fronts)/.test(request.url())) asked.push(new URL(request.url()).pathname); });
    // On a phone the painted pubs stand close round the hall, and a tap beside it is on one of them. This is about the landmark, so they stay away.
    await noPaintedPubs(page);
    // Nothing is made ahead here: what is asked for is what opening this town takes.
    await page.addInitScript(slowConnection);
    await openReal(page, "/places/");
    const giant = await height(page, "loughton");
    expect(asked, "nothing of any town is fetched for the forest").toEqual([]);
    await chooseReal(page, "loughton");
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.streets.map(({ slug, there }) => [slug, Math.round(there * 100)]))).toEqual([["loughton", 100]]);
    expect(asked, "its houses are too small here for the painted fronts").toEqual(["/data/places-map/towns/loughton.bin"]);
    const land = () => page.evaluate(() => { const { land: rings, ppu } = placesMap3d.map.state; const [xs, ys] = [0, 1].map((k) => rings.flat().map((p) => p[k])); return { ppu, wide: Math.max(...xs) - Math.min(...xs), high: Math.max(...ys) - Math.min(...ys) }; });
    // None is a giant over its town.
    const whole = await land();
    expect(((await height(page, "loughton")) * whole.ppu) / whole.high).toBeLessThan(0.18);
    // A small phone's sheet, and the room for pins above the town, leave too little height for it to be as wide as the screen. It is looked at as wide as that.
    if (isMobile) {
      const hall = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
      for (let i = 0; i < 20 && (await land()).wide < page.viewportSize().width * 0.92; i += 1) { await comeIn(page, hall, 1); await waitForFrames(page, 3); }
    }
    const now = (await height(page, "loughton")) / giant;
    // A little less than a fifth at the least: it is drawn smaller so that what stands behind it shows.
    expect(now).toBeGreaterThan(0.15);
    expect(now).toBeLessThan(0.55);
    if (isMobile) { await pill(page).click(); await settled(page, "/places/loughton/"); }
    // Small as it is, a finger that is a little beside it still finds it.
    const { at, top, link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall"));
    await page.mouse.click(at[0] + 13, (at[1] + top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(link));
  });

  test("a building is drawn moved and resized as data/places-map/buildings.json says, and as usual without that file", async ({ page }) => {
    const spots = async (own) => {
      await page.unroute("**/places-map/buildings.json");
      await page.route("**/places-map/buildings.json", (route) => (own ? route.fulfill({ json: { buildings: [{ id: "lopping-hall", ...own }] } }) : route.abort()));
      await openReal(page, "/places/loughton/");
      return page.evaluate(() => {
        const all = placesMap3d.map.spots();
        const [hall, church] = ["lopping-hall", "church-loughton"].map((id) => all.find((spot) => spot.id === id));
        const tall = (spot) => spot.at[1] - spot.top[1];
        return { place: hall.true, size: tall(hall) / tall(church), right: hall.at[0] - church.at[0] };
      });
    };
    const usual = await spots(null);
    const own = await spots({ scale: 2, eastMetres: 333.6, northMetres: 0 });
    expect(own.place[0] - usual.place[0], "three map units east").toBeCloseTo(3, 2);
    expect(own.place[1] - usual.place[1], "and no further north or south").toBeCloseTo(0, 2);
    expect(own.right, "and so further to the right on the screen").toBeGreaterThan(usual.right + 5);
    expect(own.size / usual.size, "twice as large").toBeGreaterThan(1.7);
  });

  test("a slow data/places-map/buildings.json does not hold the map up, and its buildings are moved and resized when it comes", async ({ page }) => {
    let send;
    const held = new Promise((done) => { send = done; });
    await page.route("**/places-map/buildings.json", async (route) => { await held; await route.fulfill({ json: { buildings: [{ id: "lopping-hall", scale: 2, eastMetres: 333.6 }] } }); });
    await page.clock.install();
    await openReal(page, "/places/loughton/");
    const east = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").true[0]);
    const before = await east();
    // Longer than the three seconds it used to be given up after.
    await page.clock.fastForward(3500);
    send();
    await expect.poll(async () => (await east()) - before).toBeCloseTo(3, 2);
  });

  test("the live town still lies under its still picture when the owner has moved and enlarged its buildings", async ({ page }) => {
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: ["lopping-hall", "church-loughton", "station-loughton"].map((id) => ({ id, scale: 3, eastMetres: 1500, northMetres: 1500 })) } }));
    await openReal(page, "/places/loughton/");
    const off = await page.evaluate(() => {
      const [left, , right, bottom, land] = placesMap3d.map.lies([]).town;
      const still = placesMapStillTownBox("loughton");
      return Math.max(...[[left, still.x + still.land[0]], [land, still.y + still.land[1]], [right, still.x + still.land[2]], [bottom, still.y + still.land[3]]].map(([a, b]) => Math.abs(a - b)));
    });
    expect(off).toBeLessThan(1);
  });

  test("on a phone every town is seen with its far edge at the top of the map and its painted buildings above the panel", async ({ page }) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openReal(page, "/places/loughton/");
    const seen = await page.evaluate(async () => {
      const out = {};
      for (const { slug } of loadedTowns()) {
        await placesMap3d.map.prepare(`town:${slug}`);
        placesMap3d.map.enter({ slug, animate: false });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const { town: [, , , , land], painted } = placesMap3d.map.lies([]);
        const { area: { y, h } } = placesMapStillArea();
        out[slug] = { over: land - y, under: painted[3] - (y + h) };
      }
      return out;
    });
    for (const [slug, { over, under }] of Object.entries(seen)) {
      expect(over, `${slug}: nothing over its land`).toBeLessThan(45);
      expect(under, `${slug}: a building behind the panel`).toBeLessThanOrEqual(0.5);
    }
  });

  test("Wanstead's pubs are gone in on in one move until they stand as three groups or more, a tap breaks a group up, and the way back is to the whole town", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/wanstead/", { engine: "real", motion: true });
    await settled(page, "/places/wanstead/");
    const view = () => page.evaluate(() => placesMap3d.map.state.dist);
    const rest = () => expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving), { timeout: 30000 }).toBe(false);
    await rest();
    const whole = await view();
    await page.evaluate(() => {
      window.__far = [placesMap3d.map.state.dist];
      const each = () => { window.__far.push(placesMap3d.map.state.dist); if (window.__far.length < 600) requestAnimationFrame(each); };
      requestAnimationFrame(each);
    });
    await page.locator('#inspectorBody a[href="/places/wanstead/pubs/"]').first().click();
    const groups = () => page.evaluate(() => {
      const dpr = pixelRatio();
      const { insets } = placesMap3d;
      return placesMap3d.painted.map(({ screenPt, items }) => ({ x: screenPt.x / dpr, y: screenPt.y / dpr, count: items.length }))
        .filter(({ x, y }) => x > 0 && x < window.innerWidth && y > insets.top && y < window.innerHeight - insets.bottom);
    });
    await expect.poll(async () => (await groups()).length, { timeout: 30000 }).toBeGreaterThanOrEqual(3);
    await rest();
    const near = await view();
    expect(near).toBeLessThan(whole * 0.8);
    // In, and only in: it does not go anywhere else first, nor set off again once it has come to rest.
    const far = await page.evaluate(() => window.__far);
    far.slice(1).forEach((now, i) => expect(now).toBeLessThan(far[i] * 1.02));
    const arrived = far.findIndex((now) => Math.abs(now / near - 1) < 0.001);
    far.slice(arrived).forEach((now) => expect(now / near).toBeCloseTo(1, 2));

    const [group] = (await groups()).sort((a, b) => b.count - a.count);
    expect(group.count).toBeGreaterThan(1);
    const members = await page.evaluate(({ x, y }) => {
      const dpr = pixelRatio();
      const hit = placesMap3d.painted.find(({ screenPt }) => Math.hypot(screenPt.x / dpr - x, screenPt.y / dpr - y) < 1);
      window.__tapped = new Set(hit.items);
      return hit.items.length;
    }, group);
    await page.mouse.click(group.x, group.y - 28);
    await expect.poll(async () => (await view()) / near, { timeout: 30000 }).toBeLessThan(0.9);
    await rest();
    const parts = await page.evaluate(() => placesMapParts(crowdField(activeIconLookup(), placesMap3d.map.flat), placesMap3d.map.lens, window.__tapped));
    expect(parts).toBeGreaterThanOrEqual(Math.min(3, members));

    await page.getByRole("button", { name: /Back to Wanstead/ }).click();
    await expect.poll(async () => Math.abs((await view()) / whole - 1), { timeout: 30000 }).toBeLessThan(0.01);
  });

  test("a town whose streets cannot be fetched opens as it is seen from far off, and its buildings still open their pages", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/places-map/towns/*.bin", (route) => route.abort());
    await openReal(page, "/places/loughton/");
    expect(await page.evaluate(() => placesMap3d.map.state.streets)).toEqual([]);
    const { link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall"));
    // The Hollybush stands before the middle of Lopping Hall: it is tapped where it shows.
    await clickShown(page, "lopping-hall");
    await expect(page).toHaveURL(new RegExp(link));
    expect(errors).toEqual([]);
  });

  test("in a raised town its trees and its buildings open their pages, and its open ground does nothing @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    const point = (kind) => page.evaluate(`(() => {
      const [left, top, right, bottom] = (${clearPart})();
      for (let y = top; y < bottom; y += 7) for (let x = left; x < right; x += 7) {
        // All round it too, so that a tap is not on an edge.
        const box = placesMapStage().getBoundingClientRect();
        // And not under one of the buttons over the map.
        if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([dx, dy]) => (placesMap3d.map.hit(x + dx, y + dy) || {}).kind === "${kind}" && !document.elementFromPoint(box.left + x + dx, box.top + y + dy)?.closest("button"))) return { x, y, link: placesMap3d.map.hit(x, y).link };
      }
      return null;
    })()`);
    const land = await point("land");
    await page.mouse.click(land.x, land.y);
    await waitForFrames(page, 10);
    await expectTownPage(page, "loughton");
    const building = await point("place");
    await page.mouse.click(building.x, building.y);
    await expect(page).toHaveURL(new RegExp(building.link));
    await page.goBack();
    await settled(page, "/places/loughton/");
    const trees = await point("trees");
    await page.mouse.click(trees.x, trees.y);
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/\?show=trees/);
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
  });

  // The painted pubs and churches that only a raised town has (places-map/data/locals.json): those of a town, and what was asked for of them.
  const locals = (slug) => JSON.parse(fs.readFileSync(path.join(__dirname, "../../places-map/data/locals.json"), "utf8")).filter((place) => place.t === slug);
  const paintings = (page) => {
    const asked = [];
    page.on("request", (request) => { const file = /\/data\/places-map\/(?:close\/)?local\/([a-z0-9-]+)\.webp/.exec(request.url()); if (file) asked.push(file[1]); });
    return asked;
  };
  // Those of the town that stand there now, grown to their size.
  const stood = (page, slug) => page.evaluate((ids) => placesMap3d.map.spots().filter((spot) => ids.includes(spot.id) && spot.seen && spot.pop > 0.95).map((spot) => spot.id).sort(), locals(slug).map((place) => place.id));

  // Those that should be standing and are not. A station is not one of them while it stays away for the line that is drawn over its place.
  const missing = (page, slug) => page.evaluate((wanted) => {
    const spots = placesMap3d.map.spots();
    return wanted.filter(({ id, k }) => {
      const spot = spots.find((one) => one.id === id);
      return !spot || !((spot.seen && spot.pop > 0.95) || (k === "station" && spot.veiled));
    }).map(({ id }) => id);
  }, locals(slug).map(({ id, k }) => ({ id, k })));

  test("a raised town has its painted pubs, fetched only once it stands, and the whole forest has none of them", async ({ page }) => {
    const asked = paintings(page);
    await openReal(page, "/places/");
    await page.waitForFunction(() => placesMap3d.map.has("forest"));
    const everywhere = () => page.evaluate(() => placesMap3d.map.spots().filter((spot) => spot.id.startsWith("pub-") && spot.id !== "pub-kings-oak").map((spot) => spot.id));
    expect(await everywhere()).toEqual([]);
    expect(asked, "nothing of them is fetched for the forest").toEqual([]);
    await chooseReal(page, "loughton");
    const own = locals("loughton").map((place) => place.id).sort();
    expect(own.length).toBeGreaterThan(8);
    await expect.poll(() => missing(page, "loughton")).toEqual([]);
    expect([...new Set(asked)].sort(), "only the raised town's").toEqual(own);
    // A tap on one opens its page. Its neighbours on their real places overlap it: it is tapped where it shows.
    const { link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-gunmakers-arms"));
    await clickShown(page, "pub-gunmakers-arms");
    await expect(page).toHaveURL(new RegExp(link));
    await goTo(page, "/places/");
    await settled(page, "/places/");
    await expect.poll(everywhere).toEqual([]);
  });

  test("painted pubs and churches of a raised town stand clear, with only what would hide them taken away", async ({ page }) => {
    await openReal(page, "/places/loughton/", { drawn: true });
    const own = locals("loughton").map((place) => place.id).sort();
    await expect.poll(() => missing(page, "loughton")).toEqual([]);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.built("loughton").length)).toBeGreaterThan(1000);
    // Houses and trees under and just before them go.
    const { homes, large } = await page.evaluate(() => placesMap3d.map.taken("loughton"));
    expect(homes + large).toBeGreaterThan(own.length);
    // And so it is in the picture: drawn by themselves, the houses have less of them than they would with no room made.
    expect(await page.evaluate(() => placesMap3d.map.cleared("loughton", "homes")), "houses left out of the picture").toBeGreaterThan(0);
    // What stands on the screen, against the same town with its pubs and churches shrunk to nearly nothing, which clears next to no room.
    const standing = () => page.evaluate(() => placesMap3d.map.built("loughton").map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`));
    const kept = new Set(await standing());
    const sized = await page.evaluate((ids) => placesMap3d.map.spots().filter((spot) => ids.includes(spot.id)).map(({ at, top }) => ({ at, tall: at[1] - top[1] })), own);
    // The owner's other lines stay as they are, so that nothing else of the town is moved or resized between the two.
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/places-map/buildings.json"), "utf8"));
    const lines = new Map(file.buildings.map((line) => [line.id, line]));
    for (const id of own) lines.set(id, { ...lines.get(id), id, scale: 0.01 });
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { ...file, buildings: [...lines.values()] } }));
    await openReal(page, "/places/loughton/");
    await expect.poll(() => missing(page, "loughton")).toEqual([]);
    await expect.poll(async () => (await standing()).length).toBeGreaterThan(1000);
    const all = await standing();
    const gone = all.filter((point) => !kept.has(point)).map((point) => point.split(",").map(Number));
    expect(gone.length).toBeGreaterThan(own.length);
    expect(gone.length, "nearly all of the town stays").toBeLessThan(all.length / 5);
    // And each that went stood by one of them: no further from its middle than twice its height on the screen.
    expect(gone.filter(([x, y]) => !sized.some(({ at, tall }) => Math.hypot(x - at[0], y - (at[1] - tall / 2)) < tall * 2))).toEqual([]);
  });

  test("a raised town's houses come back to the plots its pubs and churches no longer cover from close to, and clear again from further off", async ({ page }) => {
    // Nothing here looks at the picture: it is never put on the screen.
    await openReal(page, "/places/loughton/", { drawn: true, unseen: true });
    const own = locals("loughton").map((place) => place.id).sort();
    await expect.poll(() => missing(page, "loughton")).toEqual([]);
    const still = () => expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    const away = async () => (await page.evaluate(() => placesMap3d.map.taken("loughton")))?.now || 0;
    await expect.poll(away).toBeGreaterThan(own.length);
    await still();
    const rest = await away();
    const wheel = async (by) => {
      for (let i = 0; i < 9; i++) {
        const { at } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-gunmakers-arms"));
        await page.mouse.move(at[0], at[1] - 5);
        await page.mouse.wheel(0, by);
        // With reduced motion a notch is taken at once, so two frames draw it: every further one costs a slow machine dear.
        await waitForFrames(page, 2);
      }
      await still();
    };
    await wheel(-200);
    await expect.poll(away, "most of the room made for the large size is built on again").toBeLessThan(rest / 2);
    await wheel(200);
    await expect.poll(away).toBeGreaterThan(rest * 0.8);
  });

  test("a painted pub stands in for its own pin on its town, and keeps its pin where its picture cannot be fetched", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const pinned = (link) => page.evaluate((wanted) => Boolean(placesMap3d.marks && placesMap3d.marks.has(wanted)), link);
    await openReal(page, "/places/loughton/nearby/");
    await expect.poll(() => pinned("/find/gunmakers-arms/")).toBe(true);
    await page.route("**/places-map/**/local/*.webp*", (route) => route.abort());
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    await settled(page, "/places/loughton/nearby/");
    await expect.poll(() => page.evaluate(() => placesMap3d.map.spots().filter((spot) => spot.seen).map((spot) => spot.id))).toContain("lopping-hall");
    await waitForUiToSettle(page);
    expect(await stood(page, "loughton"), "no hole where one would be, and nothing of it drawn").toEqual([]);
    expect(await pinned("/find/gunmakers-arms/")).toBe(false);
    expect(await pinned("/nearby#place=id:manual/lopping-hall")).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a pub with pictures of its front, side and back stands as a shape turned to its road, and as its painting where those do not come", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const oak = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-theydon-oak"));
    const there = () => expect.poll(async () => { const spot = await oak(); return Boolean(spot && spot.seen && spot.pop > 0.95); }).toBe(true);
    const turnedBy = (turnDegrees) => page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-theydon-oak", turnDegrees }] } }));
    await turnedBy(0);
    await openReal(page, "/places/theydon-bois/");
    await there();
    const { shape } = await oak();
    expect(shape, "drawn as a shape").not.toBeNull();
    // Turned by the owner's line, it stands that much further round, and a tap on it still opens its page.
    await turnedBy(90);
    await openReal(page, "/places/theydon-bois/");
    await there();
    const turned = await oak();
    expect((shape.heading - turned.shape.heading + 360) % 360).toBe(90);
    await page.mouse.click((turned.at[0] + turned.top[0]) / 2, (turned.at[1] + turned.top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(turned.link));
    // Without its sheet it is the painting, as every other pub is.
    await page.route("**/places-map/shaped/*.webp*", (route) => route.abort());
    await openReal(page, "/places/theydon-bois/");
    await there();
    expect((await oak()).shape).toBeNull();
    expect(errors).toEqual([]);
  });

  test("a town whose shapes' file does not come keeps the paintings, with no error, and its buildings stand as shapes once it is asked for again", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const oak = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-theydon-oak"));
    const there = () => expect.poll(async () => { const spot = await oak(); return Boolean(spot && spot.seen && spot.pop > 0.95); }).toBe(true);
    const asked = [];
    page.on("request", (request) => { if (request.url().includes("/places-map/shapes/")) asked.push(new URL(request.url()).pathname); });
    await page.route("**/places-map/shapes/*.json", (route) => route.abort());
    await openReal(page, "/places/theydon-bois/");
    await there();
    expect((await oak()).shape, "the painting").toBeNull();
    expect([...new Set(asked)]).toEqual(["/data/places-map/shapes/theydon-bois.json"]);
    await page.unroute("**/places-map/shapes/*.json");
    await page.evaluate(() => navigateInApp("/places/"));
    await expect.poll(async () => Boolean(await oak()), { timeout: 20_000 }).toBe(false);
    await page.evaluate(() => navigateInApp("/places/theydon-bois/"));
    await expect.poll(async () => Boolean((await oak())?.shape), { timeout: 30_000 }).toBe(true);
    expect(errors).toEqual([]);
  });

  test("the decorative sheep paddock is visible only on a close Loughton 3D view", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    expect(await page.evaluate(() => placesMap3d.map.state.paddock)).toBe(false);
    const centre = [0.063, 51.655455];
    for (let i = 0; i < 8; i++) {
      if (await page.evaluate(() => placesMap3d.map.state.paddock)) break;
      await page.evaluate(at => placesMap3d.map.nearer([at]), centre);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    }
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.paddock)).toBe(true);
    // Scenery is neither a Nearby place nor a tacked-on 3D monument.
    expect(await page.evaluate(() => placesMap3d.map.spots().some(s => /paddock|jacob-sheep/.test(s.id)))).toBe(false);
    await page.evaluate(() => placesMap3d.map.home({whole:true}));
    await expect.poll(() => page.evaluate(() => !placesMap3d.map.state.moving && !placesMap3d.map.state.paddock)).toBe(true);
  });

  test("the local cab drives on a close Loughton view, and respects reduced motion", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    expect(await page.evaluate(() => placesMap3d.map.state.localCab)).toBeNull();
    const centre = [0.06313, 51.6573];
    for (let i=0;i<8;i++){
      if(await page.evaluate(()=>!!placesMap3d.map.state.localCab)) break;
      await page.evaluate(at=>placesMap3d.map.nearer([at]),centre);
      await expect.poll(()=>page.evaluate(()=>placesMap3d.map.state.moving)).toBe(false);
    }
    await expect.poll(()=>page.evaluate(()=>!!placesMap3d.map.state.localCab)).toBe(true);
    const initial=await page.evaluate(()=>placesMap3d.map.state.localCab.at);
    // Nothing is drawn by itself at rest then: each touch of the map has it draw again, and the cab is where it was.
    const frames=()=>page.evaluate(()=>placesMap3d.map.state.frames);
    for(let i=0;i<6;i++){
      const before=await frames();
      await page.evaluate(()=>placesMap3d.map.choose(null));
      await expect.poll(frames).toBeGreaterThan(before);
    }
    expect(await page.evaluate(()=>placesMap3d.map.state.localCab.at)).toEqual(initial);
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.mouse.move(30,30);
    await expect.poll(()=>page.evaluate(at=>{placesMap3d.map.choose(null);return Math.hypot(...placesMap3d.map.state.localCab.at.map((v,i)=>v-at[i]));},initial)).toBeGreaterThan(.001);
    await expect.poll(()=>page.evaluate(()=>Boolean(placesMap3d.map.state.localCab?.cleaning)), {timeout:20000}).toBe(true);
    expect(await page.evaluate(()=>placesMap3d.map.spots().some(s=>/local-black-cab/.test(s.id)))).toBe(false);
  });

  test("the sheep paddock's shadows are there as soon as it is", async ({ page }) => {
    // Shadows are drawn on a square picture of their own, and only when something on the land has changed: was that done with the paddock there?
    await page.addInitScript(() => {
      for (const name of ["drawElements", "drawArrays"]) {
        const draw = WebGL2RenderingContext.prototype[name];
        WebGL2RenderingContext.prototype[name] = function (...what) {
          const [, , wide, high] = this.getParameter(this.VIEWPORT);
          if (!window.__shadowed && wide === high && wide >= 2048 && typeof placesMap3d === "object" && placesMap3d.map?.state.paddock) window.__shadowed = true;
          draw.apply(this, what);
        };
      }
    });
    await openReal(page, "/places/loughton/", { drawn: true });
    const paddock = () => page.evaluate(() => placesMap3d.map.state.paddock);
    for (let i = 0; i < 10 && !(await paddock()); i++) {
      await page.evaluate(() => placesMap3d.map.nearer([[0.06300, 51.65547]]));
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    }
    await expect.poll(paddock).toBe(true);
    await expect.poll(() => page.evaluate(() => Boolean(window.__shadowed))).toBe(true);
  });

  test("Loughton station never exceeds its surveyed shape throughout the forest, town and closer zooms @desktop", async ({ page }) => {
    test.setTimeout(120_000);
    const asked = [];
    page.on("request", (request) => { if (request.url().includes("/places-map/shapes/")) asked.push(new URL(request.url()).pathname); });
    const limit = [32.25, 44.25, 10.5];
    const measure = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "station-loughton")?.metres);
    const check = async (exact = false) => {
      await expect.poll(measure).not.toBeUndefined();
      (await measure()).forEach((m, i) => {
        expect(m).toBeGreaterThan(0);
        expect(m).toBeLessThanOrEqual(limit[i] + .02);
        if (exact) expect(Math.abs(m - limit[i])).toBeLessThan(.02);
      });
    };
    await openReal(page, "/places/", { drawn: true });
    expect(asked).toEqual([]);
    await check();
    await goTo(page, "/places/loughton/");
    await settled(page, "/places/loughton/");
    await check(true);
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => placesMap3d.map.nearer([[0.05515, 51.6416]]));
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
      await check(true);
    }
    const owner = require("../../data/places-map/buildings.json");
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: {
      ...owner, buildings: owner.buildings.map((row) => row.id === "station-loughton" ? { ...row, overviewScale: 5, scale: 5 } : row),
    } }));
    await openReal(page, "/places/", { drawn: true });
    await check();
  });

  test("on a place's own page its building keeps the size it has among the others, and the camera comes nearer, so that it does not spread over the road", async ({ page }) => {
    const spot = () => page.evaluate(() => ({ ...placesMap3d.map.spots().find((one) => one.id === "pub-plume-of-feathers"), moving: placesMap3d.map.state.moving }));
    // How tall it is with its town in view.
    await openReal(page, "/places/loughton/");
    await expect.poll(async () => (await spot()).pop).toBeGreaterThan(1);
    const among = await spot();
    await goTo(page, "/find/the-plume-of-feathers/");
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    await expect.poll(async () => { const now = await spot(); return !now.moving && now.pop > 1; }).toBe(true);
    const { pop, at, top } = await spot();
    // 1.12 is its size in any raised town, and a quarter more while a mouse is on it: never more than that for being the place that is open.
    expect(pop, "no larger on the land than the others").toBeLessThan(1.12 * 1.25 + 0.01);
    // The owner sizes each building (buildings.json): what the page does is come nearer, up to 1.8 times on a phone.
    expect((at[1] - top[1]) / (among.at[1] - among.top[1]), "and nearer, to be looked at").toBeGreaterThan(1.4);
  });

  test("on a place's own page the roads round its building are drawn as wide as for that view, not as wide as they were on the way there", async ({ page }) => {
    // Drawn, so that the way there takes frames as it does on a phone, and the ground is painted while the camera is on it.
    await openReal(page, "/places/loughton/", { drawn: true });
    // With the camera flying there, as it does unless the reader asks for less motion.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await goTo(page, "/find/the-hollybush/");
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    const now = () => page.evaluate(() => placesMap3d.map.state);
    await expect.poll(async () => { const { moving, detailed, near } = await now(); return !moving && detailed && near > 0; }, { timeout: 30000 }).toBe(true);
    const { ppu, nearRoads } = await now();
    // Roads are drawn wider the fewer pixels there are to a map unit, up to 40 or so, from where on they are their own width.
    expect(nearRoads, "the painting's roads are those of this view").toBeGreaterThan(Math.min(ppu, 40) * 0.85);
  });

  // The historic drinking fountains have no painting: each is modelled by the engine (places-map/src/fountains.js).
  const spotOf = (page, id) => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
  const stoodUp = (page, id) => expect.poll(async () => { const spot = await spotOf(page, id); return Boolean(spot && spot.seen && spot.shape && spot.pop > 0.95); }).toBe(true);
  const tapOn = async (page, id) => {
    const { at, top } = await spotOf(page, id);
    await page.mouse.click((at[0] + top[0]) / 2, (at[1] + top[1]) / 2);
  };

  test("the drinking fountain by Lopping Hall stands on raised Loughton, in front of the hall, and the whole forest has no fountain", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    await stoodUp(page, "fountain-loughton");
    // It has no page of its own. The tap is its own and not the hall's behind it, which would open the hall's page.
    await tapOn(page, "fountain-loughton");
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await openReal(page, "/places/");
    expect(await page.evaluate(() => placesMap3d.map.spots().filter((spot) => spot.id.startsWith("fountain-") && spot.seen).length)).toBe(0);
  });

  for (const [town, id, link] of [
    ["wanstead", "fountain-fry", "/nearby#place=id:node/10018641866"],
    ["wanstead", "fountain-snaresbrook", "/nearby#place=id:way/1069430785"],
    ["wanstead", "fountain-wanstead", "/nearby#place=id:node/4313670399"],
    ["leytonstone", "fountain-leytonstone", "/nearby#place=id:node/608688087"],
  ]) {
    test(`${id} stands on raised ${town} and opens its place when tapped`, async ({ page }) => {
      await openReal(page, `/places/${town}/`);
      await stoodUp(page, id);
      await tapOn(page, id);
      await expect.poll(() => decodeURIComponent(page.url())).toContain(link);
      await expect(page.locator("#inspectorTitle")).toBeVisible();
    });
  }

  test.describe("on a sharp screen", () => {
    // Where a picture is drawn with more dots than the small one of it has.
    test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

    test("from close to, a town with a drinking fountain still has its larger pictures drawn @desktop", async ({ page }) => {
      const large = [];
      page.on("request", (request) => { if (/\/places-map\/close\/local\//.test(request.url())) large.push(request.url()); });
      await openReal(page, "/places/chingford/");
      await stoodUp(page, "fountain-chingford");
      // In on a painted church of the town, as far as the wheel goes.
      await expect.poll(async () => {
        const { at } = await spotOf(page, "church-north-chingford-methodist-church");
        await page.mouse.move(at[0], at[1]);
        await page.mouse.wheel(0, -600);
        return large.length;
      }, { intervals: [3000], timeout: 40000 }).toBeGreaterThan(0);
      await stoodUp(page, "fountain-chingford");
    });
  });

  test("the drinking fountain on Rangers Road stands on raised Chingford", async ({ page }) => {
    await openReal(page, "/places/chingford/");
    await stoodUp(page, "fountain-chingford");
  });

  test("a main church with pictures of its front, side and back stands as a shape on its raised town, and as its painting with the whole forest in view", async ({ page }) => {
    const church = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "church-high-beach"));
    await openReal(page, "/places/high-beach/");
    await expect.poll(async () => Boolean((await church())?.shape)).toBe(true);
    await goTo(page, "/places/");
    await settled(page, "/places/");
    await expect.poll(async () => { const spot = await church(); return spot.seen && spot.shape === null; }).toBe(true);
  });

  for (const [id, town] of [["church-all-saints", "woodford"], ["church-loughton", "loughton"], ["church-theydon-bois", "theydon-bois"], ["church-buckhurst-hill", "buckhurst-hill"], ["church-walthamstow", "walthamstow"], ["church-leyton", "leyton"]]) {
    test(`${id} stands as a shape of its pictures on raised ${town}, and as its painting with the whole forest in view`, async ({ page }) => {
      const church = () => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
      await openReal(page, `/places/${town}/`);
      await expect.poll(async () => Boolean((await church())?.shape)).toBe(true);
      await goTo(page, "/places/");
      await settled(page, "/places/");
      await expect.poll(async () => { const spot = await church(); return spot.seen && spot.shape === null; }).toBe(true);
    });
  }

  // Its real place is beside the railway, where a tap may be on a train: the tap is tried on the other churches.
  test("St Barnabas and St James stands as a shape of its pictures on raised Walthamstow", async ({ page }) => {
    await openReal(page, "/places/walthamstow/");
    await expect.poll(async () => page.evaluate(() => Boolean(placesMap3d.map.spots().find((spot) => spot.id === "church-st-barnabas-st-james")?.shape))).toBe(true);
  });

  test("St Thomas of Canterbury stands as a shape on raised Woodford, smaller than All Saints there, and opens its page", async ({ page }) => {
    const spot = (id) => page.evaluate((wanted) => placesMap3d.map.spots().find((one) => one.id === wanted), id);
    await openReal(page, "/places/woodford/");
    await expect.poll(async () => Boolean((await spot("church-st-thomas-woodford"))?.shape)).toBe(true);
    await expect.poll(async () => Boolean((await spot("church-all-saints"))?.shape)).toBe(true);
    await expect.poll(async () => { const [small, main] = [await spot("church-st-thomas-woodford"), await spot("church-all-saints")]; return (small.at[1] - small.top[1]) / (main.at[1] - main.top[1]); }).toBeLessThan(0.95);
    const { link } = await spot("church-st-thomas-woodford");
    await clickShown(page, "church-st-thomas-woodford");
    await expect(page).toHaveURL(new RegExp(link));
  });

  // The same landmarks still each get a real shape, hover/tap and destination assertion.
  // A bounded group shares the town's initial load, then returns to its settled whole-town
  // view between locations. Keep at least one cold entry for each town and keep groups small
  // enough for the ordinary test timeout; named steps retain per-landmark diagnostics.
  // Independent declared destinations (local records and the eight main landmarks).
  // A rendered mark with a wrong-but-valid link must not pass merely by navigating
  // to that wrong link; these are the exact locations the fixture promises.
  const expectedLandmarkLinks = new Map([
    ...require("../../places-map/data/locals.json").map(({ id, link }) => [id, link]),
    ["church-epping", "/find/st-john-the-baptist-cm16/"],
    ["church-leytonstone", "/find/st-john-the-baptist-leytonstone/"],
    ["church-wanstead", "/find/st-mary-the-virgin-e11/"],
    ["church-waltham-abbey", "/find/waltham-abbey-church-church-of-the-holy-cross-and-st-lawrence/"],
    ["church-all-saints", "/find/all-saints-woodford-wells/"],
    ["church-chingford", "/find/all-saints-the-old-church/"],
    ["ancient-house", "/nearby#place=id:manual/the-ancient-house"],
    ["abbey-gateway", "/nearby#place=id:manual/abbey-gateway"],
  ]);
  const landmarkBatches = new Map();
  for (const [id, town, named] of [["church-loughton-baptist", "loughton", "Loughton"], ["church-st-mary-loughton", "loughton", "Loughton"], ["church-loughton-methodist", "loughton", "Loughton"], ["church-woodford-methodist", "woodford", "Woodford"], ["church-theydon-baptist", "theydon-bois", "Theydon Bois"], ["church-trinity-loughton", "loughton", "Loughton"], ["church-midnight-chapel", "waltham-abbey", "Waltham Abbey"], ["church-buckhurst-hill-baptist", "buckhurst-hill", "Buckhurst Hill"], ["church-st-elisabeth", "buckhurst-hill", "Buckhurst Hill"], ["church-st-james-urc", "buckhurst-hill", "Buckhurst Hill"], ["church-st-stephen-buckhurst-hill", "buckhurst-hill", "Buckhurst Hill"], ["church-immaculate-conception", "epping", "Epping"], ["church-epping-friends", "epping", "Epping"], ["church-gilwell-synagogue", "high-beach", "High Beach"], ["church-epping", "epping", "Epping"], ["church-leytonstone", "leytonstone", "Leytonstone"], ["church-wanstead", "wanstead", "Wanstead"], ["church-winchester-road-methodist-church", "chingford", "Chingford"], ["church-united-free", "chingford", "Chingford"], ["church-waltham-abbey", "waltham-abbey", "Waltham Abbey"], ["church-all-saints", "woodford", "Woodford"], ["church-chingford", "chingford", "Chingford"], ["church-st-peter-s-and-st-paul-s", "chingford", "Chingford"], ["church-epping-urc-church", "epping", "Epping"], ["church-christ-church", "wanstead", "Wanstead"], ["church-wanstead-united-reformed-church", "wanstead", "Wanstead"], ["church-wanstead-baptist-church", "wanstead", "Wanstead"], ["church-hermon-hill-methodist-church", "wanstead", "Wanstead"], ["church-st-peter-in-the-forest", "walthamstow", "Walthamstow"], ["church-st-edmund-of-canterbury", "loughton", "Loughton"], ["church-holy-trinity-with-st-augustine", "leytonstone", "Leytonstone"], ["church-leytonstone-methodist-church", "leytonstone", "Leytonstone"], ["church-st-andrew-s-church", "leytonstone", "Leytonstone"], ["church-saint-thomas-upshire", "high-beach", "High Beach"], ["church-all-saints-church-of-england-highams-park", "chingford", "Chingford"], ["church-aldersbrook-baptist-church", "wanstead", "Wanstead"], ["church-cann-hall-methodist-church", "leytonstone", "Leytonstone"], ["church-double-edge-church", "walthamstow", "Walthamstow"], ["church-gospel-generation", "leytonstone", "Leytonstone"], ["church-grove-hill-evangelical-church", "woodford", "Woodford"], ["church-international-pentecostal-city-mission", "leytonstone", "Leytonstone"], ["church-moreia-leytonstone", "leytonstone", "Leytonstone"], ["church-our-lady-and-st-george", "walthamstow", "Walthamstow"], ["church-our-lady-of-lourdes-church", "wanstead", "Wanstead"], ["church-saint-anne-line-roman-catholic-church", "woodford", "Woodford"], ["church-salway-evangelical-church", "woodford", "Woodford"], ["church-shern-hall-methodist-church", "walthamstow", "Walthamstow"], ["church-st-gabriel-s-church", "wanstead", "Wanstead"], ["church-st-margaret-with-saint-columba", "leytonstone", "Leytonstone"], ["church-the-cornerstone-st-catherine-and-st-paul", "leytonstone", "Leytonstone"], ["church-the-salvation-army", "leytonstone", "Leytonstone"], ["church-wesleyan-christian-centre", "leytonstone", "Leytonstone"], ["church-woodford-spiritualist-church", "woodford", "Woodford"], ["church-cann-hall-masjid", "leytonstone", "Leytonstone"], ["church-leytonstone-mosque", "leytonstone", "Leytonstone"], ["church-qurani-murkuz", "woodford", "Woodford"], ["church-shree-nathji-sanatan", "leytonstone", "Leytonstone"], ["church-sukkat-shalom-reform-synagogue", "wanstead", "Wanstead"], ["church-wanstead-quaker-meeting-house", "wanstead", "Wanstead"], ["church-epping-forest-community-church", "loughton", "Loughton"], ["church-forest-hall", "loughton", "Loughton"], ["church-kings-road-baptist-church-chingford", "chingford", "Chingford"], ["church-north-chingford-methodist-church", "chingford", "Chingford"], ["church-our-lady-of-grace-and-st-teresa", "chingford", "Chingford"], ["church-saint-andrew", "chingford", "Chingford"], ["church-sewardstone-evangelical-church", "chingford", "Chingford"], ["church-st-anne-s", "chingford", "Chingford"], ["church-roman-catholic-chapel", "high-beach", "High Beach"], ["church-gilwell-mosque", "high-beach", "High Beach"], ["ancient-house", "walthamstow", "Walthamstow"], ["pub-raglan", "walthamstow", "Walthamstow"], ["pub-linkside-lawn-tennis-club", "wanstead", "Wanstead"], ["abbey-gateway", "waltham-abbey", "Waltham Abbey"]]) {
    if (!landmarkBatches.has(town)) landmarkBatches.set(town, {named, ids: []});
    landmarkBatches.get(town).ids.push(id);
  }
  for (const [town, {named, ids}] of landmarkBatches) {
    for (let start = 0; start < ids.length; start += 4) {
      const group = ids.slice(start, start + 4);
      test(`shapes and their place pages on raised ${named}: ${group.join(", ")}`, async ({ page }) => {
        const townPath = `/places/${town}/`;
        await openReal(page, townPath);
        for (const [index, id] of group.entries()) {
          await test.step(id, async () => {
            if (index) {
              // A visit after the previous place starts again on the whole town's map,
              // including the same initial visibility of landmarks held back by the railway.
              await page.goBack();
              await expect(page).toHaveURL(new RegExp(townPath + "$"));
              await settled(page, townPath);
              await waitForUiToSettle(page);
            }
            const church = () => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
            await expect.poll(async () => Boolean((await church())?.shape), { message: id + " has a drawn shape" }).toBe(true);
            const { link } = await church();
            const expectedLink = expectedLandmarkLinks.get(id);
            expect(expectedLink, id + " has a declared fixture destination").toEqual(expect.any(String));
            expect(expectedLink, id + " has a nonempty fixture destination").not.toBe("");
            expect(link, id + " opens its declared location, not another one").toBe(expectedLink);
            // One on its real place by a line is held back until the town is near enough for it to be clear of the line as that is drawn.
            if (SPOTS[id]?.[3] > 0) await comeToSee(page, id);
            await clickShown(page, id);
            await expect(page).toHaveURL(new RegExp(link));
          });
        }
      });
    }
  }

  test("a building springs and squashes as it comes up by its bounce in data/places-map/buildings.json, and holds still at 0", async ({ page }) => {
    // How far past its size the Theydon Oak springs as its town comes up, and how far from its shape it is squashed or stretched.
    const comesUp = async (bounce) => {
      await page.unroute("**/places-map/buildings.json");
      await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-theydon-oak", bounce }] } }));
      await open(page, "/places/", { engine: "real", motion: true });
      await settled(page, "/places/");
      await page.evaluate(() => {
        const seen = (window.__oak = { most: 0, squash: 0, rest: 0 });
        const look = () => {
          const spot = placesMap3d.map.spots().find((s) => s.id === "pub-theydon-oak");
          if (spot?.shape) Object.assign(seen, { most: Math.max(seen.most, spot.pop), squash: Math.max(seen.squash, Math.abs(spot.stretch - 1)), rest: spot.pop });
          requestAnimationFrame(look);
        };
        look();
        chooseTown("theydon-bois");
      });
      // At rest with its town in view it is 1.12 of its size.
      await page.waitForFunction(() => window.__oak.rest === 1.12);
      return page.evaluate(() => window.__oak);
    };
    const lively = await comesUp(1);
    expect(lively.most, "past its size and back").toBeGreaterThan(1.2);
    expect(lively.squash, "stretched and squashed on the way").toBeGreaterThan(0.05);
    const still = await comesUp(0);
    expect(still.most).toBeLessThan(1.13);
    expect(still.squash).toBeLessThan(0.001);
  });

  test("a pub drawn as a 3D shape hops while its town's church is still hopping, not once the town has landed", async ({ page }) => {
    const [asked, come] = [[], []];
    page.on("request", (request) => asked.push(request.url()));
    page.on("requestfinished", (request) => come.push(request.url()));
    const all = (urls) => ["local/pub-hollybush-loughton", "shaped/pub-hollybush-loughton", "bushes"].every((name) => urls.some((url) => url.includes(`/places-map/${name}.webp`)));
    await page.clock.install();
    await open(page, "/places/", { engine: "real", motion: true });
    await settled(page, "/places/");
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    await page.evaluate(() => chooseTown("loughton"));
    // The map's time goes a frame at a time, and stands while the pub's pictures are on their way: what is measured is how soon it is made once
    // they are here, not how fast they came to this machine.
    const frameUntil = (seen) => expect.poll(async () => { await page.clock.runFor(16); return seen(); }, { intervals: [1] }).toBeTruthy();
    await frameUntil(() => all(asked));
    await expect.poll(() => all(come)).toBe(true);
    let church = null;
    await frameUntil(async () => (church = await page.evaluate(() => {
      const [pub, of] = ["pub-hollybush-loughton", "church-loughton"].map((id) => placesMap3d.map.spots().find((s) => s.id === id));
      return pub?.shape && pub.pop > 0 ? of.pop : null;
    })));
    // With the town at rest it is 1.12 of its size.
    expect(church).not.toBe(1.12);
  });

  test("a pub whose line in data/places-map/buildings.json says shape false is drawn as its painting, and its sheet is not asked for", async ({ page }) => {
    const sheets = [];
    page.on("request", (request) => { if (request.url().includes("/places-map/shaped/pub-theydon-oak")) sheets.push(request.url()); });
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-theydon-oak", shape: false }] } }));
    await openReal(page, "/places/theydon-bois/");
    const oak = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-theydon-oak"));
    await expect.poll(async () => { const spot = await oak(); return Boolean(spot && spot.seen && spot.pop > 0.95); }).toBe(true);
    const spot = await oak();
    expect(spot.shape, "drawn flat").toBeNull();
    expect(sheets).toEqual([]);
    await page.mouse.click((spot.at[0] + spot.top[0]) / 2, (spot.at[1] + spot.top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(spot.link));
  });

  test("a pub with a 3D shape keeps the point of its foot by its road on the same ground with its town in view and from close to, and grows about it", async ({ page }) => {
    await openReal(page, "/places/woodford/");
    // Beside the railway, which pushes a painted pub about as it is come nearer to.
    const pub = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-the-george"));
        await expect.poll(async () => (await pub())?.pop || 0).toBeGreaterThan(0.95);
    const far = await pub();
    for (let i = 0; i < 5; i++) {
      const { at } = await pub();
      await page.mouse.move(at[0], at[1] - 5);
      await page.mouse.wheel(0, -200);
      await waitForFrames(page, 20);
    }
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    const near = await pub();
    for (const k of [0, 1]) expect(near.anchor[k]).toBeCloseTo(far.anchor[k], 1);
    // It is smaller on the land from near, so its front is nearer its middle.
    const back = (spot) => Math.hypot(spot.on[0] - spot.front[0], spot.on[1] - spot.front[1]);
    expect(back(near)).toBeLessThan(back(far) - 0.05);
  });

  // Every frame of where Bancroft's School is drawn on the land, from the forest until its town stands and it has grown.
  test("Bancroft's School comes to its road without a jump as its town rises", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openReal(page, "/places/");
    const steps = await page.evaluate(() => new Promise((done) => {
      const seen = [];
      let quiet = 0;
      const look = () => {
        const school = placesMap3d.map.spots().find((spot) => spot.id === "historic-bancrofts-school");
        const last = seen.at(-1);
        if (school && school.pop > 0.05) {
          seen.push(school.on);
          quiet = last && Math.hypot(school.on[0] - last[0], school.on[1] - last[1]) < 1e-4 ? quiet + 1 : 0;
        }
        if (quiet > 30) return done(seen.slice(1).map((on, i) => Math.hypot(on[0] - seen[i][0], on[1] - seen[i][1])));
        requestAnimationFrame(look);
      };
      chooseTown("woodford");
      requestAnimationFrame(look);
    }));
    const moved = steps.reduce((sum, step) => sum + step, 0);
    // No one frame takes it a large part of the way (a metre is 0.009).
    expect(Math.max(...steps)).toBeLessThan(Math.max(0.05, moved * 0.4));
  });

  // Where the engine draws them: the point of its foot that each grows about, and the school's front, which keeps to its road.
  test("a town's churches and pubs grow about the same point of the land, and Bancroft's School's front stays by its road", async ({ page }) => {
    await openReal(page, "/places/woodford/");
    const ids = ["pub-the-castle-woodford", "pub-the-george", "historic-bancrofts-school"];
    const drawn = () => page.evaluate((wanted) => wanted.map((id) => placesMap3d.map.spots().find((spot) => spot.id === id)), ids);
    await expect.poll(async () => (await drawn()).every((spot) => spot && spot.pop > 0.95)).toBe(true);
    const far = await drawn();
    for (let i = 0; i < 5; i++) {
      const { at } = (await drawn())[2];
      await page.mouse.move(at[0], at[1] - 5);
      await page.mouse.wheel(0, -200);
      await waitForFrames(page, 20);
    }
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    const near = await drawn();
    for (const i of [0, 1]) for (const k of [0, 1]) expect(near[i].anchor[k], ids[i]).toBeCloseTo(far[i].anchor[k], 1);
    // The school's front goes only towards its road or back from it, as the road is painted narrower, never along it.
    const [was, is] = [far[2], near[2]];
    const out = [was.front[0] - was.on[0], was.front[1] - was.on[1]].map((v) => v / Math.hypot(was.front[0] - was.on[0], was.front[1] - was.on[1]));
    const step = [is.front[0] - was.front[0], is.front[1] - was.front[1]];
    const towards = step[0] * out[0] + step[1] * out[1];
    expect(Math.hypot(step[0] - out[0] * towards, step[1] - out[1] * towards), "along the road").toBeLessThan(0.03);
    expect(Math.abs(towards), "to and from the road").toBeLessThan(0.4);
  });

  test("a raised town's pubs are as large as data/places-map/buildings.json says at rest and from close to, and larger again when pointed at @desktop", async ({ page }) => {
    const id = "pub-theydon-oak";
    const oak = () => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
    const still = () => expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    const tall = async () => { const spot = await oak(); return spot.at[1] - spot.top[1]; };
    const sizes = async (own) => {
      await page.unroute("**/places-map/buildings.json");
      await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { sizes: own, buildings: [] } }));
      await openReal(page, "/places/theydon-bois/");
      // Up, and grown to what it rests at.
      await expect.poll(async () => (await oak())?.pop || 0).toBeCloseTo(1.12, 2);
      await still();
      const rest = await tall();
      // On it, clear of the pub next door.
      const on = await page.evaluate((wanted) => {
        const { at, top, link } = placesMap3d.map.spots().find((spot) => spot.id === wanted);
        const [tall, mid] = [at[1] - top[1], at[0]];
        for (const up of [0.5, 0.3, 0.7, 0.15, 0.85]) for (const side of [0, -0.25, 0.25, -0.4, 0.4]) {
          const [x, y] = [mid + side * tall, at[1] - up * tall];
          if (placesMap3d.map.hit(x, y)?.link === link) return [x, y];
        }
        return null;
      }, id);
      await page.mouse.move(on[0], on[1]);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.over.mark)).toBe(id);
      await still();
      const pointed = await tall();
      await page.mouse.move(2, 2);
      for (let i = 0; i < 9; i++) {
        const spot = await oak();
        await page.mouse.move(spot.at[0], spot.at[1] - 5);
        await page.mouse.wheel(0, -200);
        await waitForFrames(page, 20);
      }
      await page.mouse.move(2, 2);
      await still();
      return { rest, pointed, near: await tall() };
    };
    const usual = await sizes({ zoomedOut: 1, closeUp: 1 });
    expect(usual.pointed / usual.rest, "a quarter larger when pointed at").toBeCloseTo(1.25, 1);
    const own = await sizes({ zoomedOut: 1.4, closeUp: 1.8 });
    expect(own.rest / usual.rest, "with its town in view").toBeCloseTo(1.4, 1);
    expect(own.near / usual.near, "and from close to").toBeCloseTo(1.8, 1);
  });

  test("a church with no page of its own stays on the town's page when it is tapped", async ({ page }) => {
    await openReal(page, "/places/woodford/");
    const { at, top, link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "st-marys-woodford" || spot.link === "/places/woodford/"));
    expect(link).toBe("/places/woodford/");
    await page.mouse.click((at[0] + top[0]) / 2, (at[1] + top[1]) / 2);
    await waitForFrames(page, 10);
    await expectTownPage(page, "woodford");
  });

  test("on a town's Nearby tab nothing of the 3D town is drawn over a pin or a cluster @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/nearby/");
    // Every one that is in sight has its whole face painted, on the layer that lies over the 3D picture, and still has once the town has moved.
    const pins = () => page.evaluate(() => {
      const over = getComputedStyle(els.overlayCanvas);
      const paper = els.overlayCanvas.getContext("2d");
      const boxes = placesMapPinBoxes().filter((box) => box.x > 0 && box.y > placesMap3d.insets.top && box.x + box.w < innerWidth - placesMap3d.insets.right && box.y + box.h < innerHeight - placesMap3d.insets.bottom);
      const faces = boxes.map(({ x, y, w, h }) => [0.3, 0.5].every((k) => paper.getImageData(Math.round((x + w * k) * pixelRatio()), Math.round((y + h * 0.5) * pixelRatio()), 1, 1).data[3] > 200));
      // The floating controls intentionally stand over the map. Inspect the first underlying map layer, even beneath one
      // of those controls, rather than mistaking a zoom button for a 3D building obscuring a pin.
      els.overlayCanvas.style.pointerEvents = "auto";
      const floating = "#recentreMapButton, #northButton, #mapZoomControls, #mapModeButton, #walkBackButton";
      const onTop = boxes.every(({ x, y, w, h }) => {
        const top = document.elementsFromPoint(x + w * 0.5, y + h * 0.5).find((el) => !el.closest(floating));
        return top === els.overlayCanvas || Boolean(top?.closest(".places-next-town"));
      });
      els.overlayCanvas.style.pointerEvents = "";
      return { over: onTop && over.visibility === "visible" && over.opacity === "1", some: faces.length > 3, whole: faces.every(Boolean) };
    });
    await expect.poll(pins).toEqual({ over: true, some: true, whole: true });
    await page.evaluate(() => { const [first] = placesMap3d.painted; placesMap3d.map.nearer(first.items.map(({ longitude, latitude }) => [longitude, latitude])); });
    await settled(page, "/places/loughton/nearby/");
    await expect.poll(pins).toEqual({ over: true, some: true, whole: true });
  });

  test("a monument stands in for its own pin, and every monument with a page matches its place @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/nearby/");
    const unmatched = await page.evaluate(() => placesMap3d.map.slugs.flatMap((slug) => placesMap3d.map.monuments(slug)).filter(({ link }) => {
      const place = state.landmarks.find((item) => [placePagePath(item), item.findSlug && `/find/${item.findSlug}/`, `/nearby#place=${placeHashKey(item)}`].includes(link));
      if (!place) return true;
      const before = placesMap3d.marks;
      placesMap3d.marks = new Set([link]);
      const left = placesMapPins([{ items: [place] }]).length;
      placesMap3d.marks = before;
      return left !== 0;
    }).map(({ id, link }) => `${id} ${link}`));
    // Bancroft's School has no page of its own, nor has the fountain by Lopping Hall or Loughton's cricket pavilion: each opens its town.
    expect(unmatched.sort()).toEqual(["fountain-loughton /places/loughton/", "historic-bancrofts-school /places/woodford/", "historic-loughton-cricket-pavilion /places/loughton/"]);
    // Close up, where the church would have a pin to itself.
    await page.evaluate(() => {
      const { longitude, latitude } = state.landmarks.find((item) => item.findSlug === "st-john-the-baptist-ig10");
      placesMap3d.map.nearer([[longitude, latitude]]);
    });
    await settled(page, "/places/loughton/nearby/");
    const lone = () => page.evaluate(() => {
      const slug = "st-john-the-baptist-ig10";
      const alone = (markers) => markers.some((marker) => marker.items.length === 1 && marker.items[0].findSlug === slug);
      return { grouped: alone(buildActiveMapMarkers(placesMapToScreen, true)), painted: alone(mapMarkersToPaint(placesMapToScreen, true)) };
    });
    await expect.poll(lone).toEqual({ grouped: true, painted: false });
  });

  for (const [where, path] of [["the forest", "/places/"], ["a raised town", "/places/loughton/"], ["a raised town with its pins", "/places/loughton/nearby/"]]) {
    test(`with reduced motion ${where} is drawn once and then left alone`, async ({ page }) => {
      const pictures = new Set();
      page.on("request", (request) => { const picture = /\/data\/places-map\/(?:local\/)?([a-z0-9-]+)\.webp/.exec(request.url()); if (picture) pictures.add(picture[1]); });
      await openReal(page, path);
      const drawn = () => page.evaluate(() => placesMap3d.map.state.frames);
      // The forest at rest makes a few towns ready, and is drawn as each is made: that comes to an end, and then nothing more is drawn.
      if (path === "/places/") await expect.poll(() => page.evaluate(() => placesMap3d.map.state.streets.length), { timeout: 30000 }).toBe(page.viewportSize().width > 900 ? 4 : 3);
      const before = await unchanged(page, "frames");
      await waitForFrames(page, 60);
      expect(await drawn()).toBe(before);
      if (path !== "/places/") {
        // The forest is not made behind it: only this town's own pictures were asked for.
        expect(await page.evaluate(() => placesMap3d.map.has("forest"))).toBe(false);
        // A drinking fountain is modelled: it has no picture to ask for.
        const own = await page.evaluate(() => placesMap3d.map.monuments("loughton").map(({ id }) => id).filter((id) => !id.startsWith("fountain-")));
        // A station that is not shown from this far (the line is over its place) may have its picture fetched ahead, and no other may.
        const veiled = await page.evaluate(() => placesMap3d.map.spots().filter((spot) => spot.t === "loughton" && spot.veiled && spot.id.startsWith("station-")).map((spot) => spot.id));
        expect([...pictures].filter((name) => !veiled.includes(name)).sort()).toEqual(["bushes", "cows", "trees", ...own].sort());
        return;
      }
      // Until something changes: it is seen from nearer.
      await page.mouse.move(180, 300);
      await page.mouse.wheel(0, -200);
      await expect.poll(drawn).toBeGreaterThan(before);
    });
  }

  test("a raised town with its pins carries on while a forest asked for just before it is still being made", async ({ page }) => {
    await openReal(page, "/places/loughton/nearby/");
    await page.evaluate(async () => {
      const { map } = placesMap3d;
      const now = performance.now.bind(performance);
      let slow = 0;
      performance.now = () => now() + (slow += 7);
      let made = false;
      map.prepare("forest").then(() => { made = true; }, () => { made = true; });
      // As on a slow phone: every piece of the work takes its full time, and a frame is drawn after each.
      while (!made && placesMap3d.map) {
        map.resize();
        await new Promise((next) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = next;
          port2.postMessage(0);
        });
      }
    });
    expect(await page.evaluate(() => [placesMap3d.failed, placesMap3d.mode, placesMap3d.map.has("forest")])).toEqual([false, "town:loughton", true]);
  });

  test("a Central line station's name carries its red ring and blue bar @desktop", async ({ page }) => {
    await openReal(page, "/places/");
    // With a mouse the name comes when the town is pointed at; on a phone it is there already.
    const at = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
    await page.mouse.move(at[0], at[1] - 8);
    const colours = () => page.evaluate(() => {
      const canvas = document.querySelector(".places-map-3d-names");
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      const near = (i, [r, g, b]) => data[i + 3] === 255 && Math.abs(data[i] - r) < 6 && Math.abs(data[i + 1] - g) < 6 && Math.abs(data[i + 2] - b) < 6;
      let red = 0;
      let blue = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (near(i, [220, 36, 31])) red += 1;
        if (near(i, [0, 25, 168])) blue += 1;
      }
      return { ring: red > 60, bar: blue > 60 };
    });
    await expect.poll(colours).toEqual({ ring: true, bar: true });
  });
});

// Nothing can be pointed at with a finger, so the towns' names are always there.
test.describe("The 3D Places map's names on a touch screen", () => {
  test.use({ deviceScaleFactor: 1 });

  const names = (page) => page.evaluate(`(() => {
    const { names, land } = placesMap3d.map.state;
    return { names: names.filter((name) => name.shown > 0.98), coming: names.filter((name) => name.shown > 0 && name.shown <= 0.98).length, land, room: (${clearPart})() };
  })()`);
  const over = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
  // Every name that is there is easy to read, on clear country, and by itself.
  function expectClean({ names: placed, land, room }) {
    placed.forEach(({ slug, box, size }, i) => {
      expect(size, `${slug}, size`).toBeGreaterThanOrEqual(12);
      expect(box[0], `${slug}, left`).toBeGreaterThanOrEqual(room[0]);
      expect(box[1], `${slug}, top`).toBeGreaterThanOrEqual(room[1]);
      expect(box[0] + box[2], `${slug}, right`).toBeLessThanOrEqual(room[2]);
      expect(box[1] + box[3], `${slug}, bottom`).toBeLessThanOrEqual(room[3]);
      for (const other of placed.slice(i + 1)) expect(over(box, other.box), `${slug} over ${other.slug}`).toBe(false);
      for (let u = 0; u <= 1; u += 0.1) for (let v = 0; v <= 1; v += 0.25) {
        const at = [box[0] + box[2] * u, box[1] + box[3] * v];
        expect(land.some((ring) => within(at, ring)), `${slug} on the land at ${at}`).toBe(false);
      }
    });
  }
  const allThere = (page) => expect.poll(async () => (await names(page)).names.length, { timeout: 15000 }).toBe(TOWNS);
  // Which two pointers cross on their way from the names to the towns, if any do.
  const crossed = (placed) => {
    const turn = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return placed.flatMap((a, i) => placed.slice(i + 1).filter((b) => turn(...a.line, b.line[0]) !== turn(...a.line, b.line[1]) && turn(...b.line, a.line[0]) !== turn(...b.line, a.line[1])).map((b) => `${a.slug} over ${b.slug}`));
  };

  for (const [device, viewport] of [["a phone", { width: 390, height: 844 }], ["a small phone", { width: 375, height: 667 }], ["a narrow phone", { width: 360, height: 740 }], ["a tablet", { width: 820, height: 1180 }]]) {
    test.describe(device, () => {
      test.use({ viewport });
      test(`all twelve are beside the land, clear of each other and of the panel, and no pointer crosses another, on ${device}`, async ({ page }) => {
        await openReal(page, "/places/");
        await allThere(page);
        const now = await names(page);
        expectClean(now);
        expect(crossed(now.names)).toEqual([]);
      });
    });
  }

  test("a tap on a name, or a finger's width round it, opens the town", async ({ page }) => {
    await openReal(page, "/places/");
    await allThere(page);
    const { names: placed } = await names(page);
    const { slug, box } = placed.find((name) => name.slug === "epping");
    await page.touchscreen.tap(box[0] + box[2] / 2, box[1] + box[3] / 2 - 20);
    await expectTownPage(page, slug);
  });

  test("with the list pulled half way up the ones that still have room stay, and none is over anything", async ({ page }) => {
    await openReal(page, "/places/");
    await page.locator("#inspectorDragHandle").press("Enter");
    await expect(page.locator("[data-forest-panel]")).toBeVisible();
    await expect.poll(async () => { const { names: placed, coming, room } = await names(page); return placed.length > 4 && !coming && room[3] < page.viewportSize().height * 0.6; }, { timeout: 15000 }).toBe(true);
    expectClean(await names(page));
  });
});

// The same page by day and at night, nothing in it having moved: so what is painted in a place does not count, only the light on it.
test.describe("The 3D Places map by day and at night", () => {
  // Of each box of the page: how light it is, how light the middle one of its dots is (its walls, with no lit window), the lightest grey or white in it (its three colours, the least of them first), and the share of it that is red.
  async function light(page, boxes) {
    const shot = await page.screenshot();
    return page.evaluate(async ([png, list]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const scale = image.width / innerWidth;
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      return list.map((box) => {
        const { data } = context.getImageData(...box.map((v) => Math.round(v * scale)));
        const all = [];
        for (let i = 0; i < data.length; i += 4) all.push([...data.slice(i, i + 3)]);
        const lights = all.map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b).sort((a, b) => a - b);
        const sum = lights.reduce((total, one) => total + one, 0);
        const pale = all.map((rgb) => rgb.toSorted((a, b) => a - b)).sort((a, b) => b[0] - a[0]);
        return { much: sum / all.length, walls: lights[lights.length >> 1], white: pale[Math.floor(pale.length * 0.05)], red: all.filter(([r, g]) => r > 90 && r > g * 1.6).length / all.length };
      });
    }, [shot.toString("base64"), boxes]);
  }
  async function dayAndNight(page, boxes) {
    const seen = [];
    for (const theme of ["light", "dark"]) {
      await page.evaluate((choice) => ForestFindsTheme.set(choice), theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await waitForUiToSettle(page);
      await waitForFrames(page, 10);
      seen.push(await light(page, boxes));
    }
    return boxes.map((_, i) => ({ day: seen[0][i], night: seen[1][i] }));
  }
  const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
  const kept = (list) => mean(list.map(({ day, night }) => night.much / day.much));
  const forest = async (page) => {
    await openReal(page, "/places/", { drawn: true });
    await page.addStyleTag({ content: ".places-map-3d-names { visibility: hidden }" });
    return page.evaluate(() => ({ ...placesMap3d.map.state, spots: placesMap3d.map.spots().filter((spot) => spot.seen) }));
  };

  test("at night a building stands out a little from what is round it, with two thirds of its daylight, and the ground at its foot is no lighter than anywhere", async ({ page }) => {
    const { spots, land, ppu } = await forest(page);
    expect(spots.length).toBeGreaterThan(9);
    const scale = await page.evaluate(() => Math.round(innerWidth * devicePixelRatio) / innerWidth);
    const bodySamples = spots.map((spot) => {
      const { at, top } = spot, high = at[1] - top[1];
      return { spot, box: [at[0] - high * 0.2, at[1] - high * 0.6, high * 0.4, high * 0.52] };
    }).filter(({ spot, box }) => {
      const [width, height] = box.slice(2).map((v) => Math.round(v * scale));
      if (width > 0 && height > 0) return true;
      // Loughton station is deliberately tiny in the forest overview; a subpixel body has
      // no wall colour to sample. Keep its ground sample and include its body at any size
      // where it really has pixels. Any other collapsed landmark is a regression.
      expect(spot.id, `unmeasurable body region for ${spot.id}: ${width} × ${height} device pixels`).toBe("station-loughton");
      expect(box[2]).toBeGreaterThan(0);
      expect(box[3]).toBeGreaterThan(0);
      test.info().annotations.push({ type: "subpixel body", description: `${spot.id}: ${width} × ${height} device pixels; ground still sampled` });
      return false;
    });
    expect(bodySamples.length).toBeGreaterThan(9);
    const body = bodySamples.map(({ box }) => box);
    // One map unit in front of each, and eight to either side, where that is on the land and clear of the other buildings.
    const ground = ([x, y]) => [x - ppu, y - ppu * 0.4, ppu * 2, ppu * 0.8];
    const foot = spots.map(({ at }) => [at[0], at[1] + ppu]);
    const clear = ([x, y]) => spots.every(({ at }) => Math.hypot(at[0] - x, at[1] - y) > ppu * 5) && land.some((ring) => within([x, y], ring));
    const away = spots.flatMap(({ at }) => [-8, 8].map((far) => [at[0] + far * ppu, at[1] + ppu])).filter(clear);
    expect(away.length).toBeGreaterThan(5);
    const seen = await dayAndNight(page, [...body, ...foot.map(ground), ...away.map(ground)]);
    const split = bodySamples.length, footEnd = split + spots.length;
    const [buildings, feet, others] = [seen.slice(0, split), seen.slice(split, footEnd), seen.slice(footEnd)];
    expect(buildings.length).toBe(bodySamples.length);
    expect(feet.length).toBe(spots.length);
    expect(others.length).toBe(away.length);
    test.info().annotations.push({ type: "measured regions", description: `${buildings.length} building bodies, ${feet.length} feet, ${others.length} background regions` });
    expect(kept(buildings)).toBeGreaterThan(0.6);
    expect(kept(buildings)).toBeLessThan(0.74);
    // Each measurable building, including Loughton station whenever its body has pixels.
    buildings.forEach(({ day, night }, i) => expect(night.walls / day.walls, bodySamples[i].spot.id).toBeLessThan(0.9));
    const over = mean(buildings.map(({ night }) => night.much)) / mean(others.map(({ night }) => night.much));
    expect(over).toBeGreaterThan(1.15);
    expect(over).toBeLessThan(1.5);
    expect(kept(feet)).toBeLessThan(kept(others) * 1.08);
  });

  test("a train is white and red by day, and silver white and red at night", async ({ page }) => {
    // With the forest on a phone the red of a front is a handful of pixels, which a fraction of a pixel in where a train stands changes by a third.
    await seeAllRound(page);
    const { carriages: all, ends, ppu } = await forest(page);
    // Those that are wholly there: one that is on its way out at the end of a line has the land showing through it.
    const carriages = all.filter((at) => ends.every(([out, whole]) => apart(at, out) > apart(whole, out) + ppu));
    expect(carriages.length).toBeGreaterThan(5);
    const seen = await dayAndNight(page, carriages.map(([x, y]) => [x - ppu * 1.2, y - ppu * 1.3, ppu * 2.4, ppu * 1.6]));
    // Some of the carriages are in the shade or partly covered, and say nothing of the paint: it is judged by the lighter half
    // by day, and by those same carriages at night. Each of them, shaded or not, keeps its share of its daylight below.
    const lit = seen.toSorted((a, b) => b.day.white[0] - a.day.white[0]).slice(0, Math.ceil(seen.length / 2));
    const white = (time) => [0, 2].map((i) => mean(lit.map((carriage) => carriage[time].white[i])));
    expect(white("day")[0]).toBeGreaterThan(212);
    const [least, most] = white("night");
    expect(least).toBeGreaterThan(145);
    expect(most - least).toBeLessThan(18);
    for (const { day, night } of seen) expect(night.much / day.much).toBeGreaterThan(0.5);
    // The front of a train on the Central line, and its doors.
    for (const time of ["day", "night"]) expect(Math.max(...seen.map((carriage) => carriage[time].red)), time).toBeGreaterThan(0.04);
  });
});

// The real engine with movement on, a frame at a time. The page's clock stands still between frames, so every one of them
// can be looked at, and a slow software renderer sees the same frames as a phone.
const FRAME = 50;
const look = (page) => page.evaluate(() => {
  const { map, mode } = placesMap3d;
  const canvas = document.querySelector(".places-map-3d-scene");
  const marks = map.spots().filter((spot) => spot.seen).map(({ id, pop }) => [id, pop]);
  const { land, names, carriages, ...now } = map.state;
  return {
    ...now,
    there: Object.fromEntries(now.towns.map((town) => [town.slug, town.there])),
    high: Object.fromEntries(now.towns.map((town) => [town.slug, town.y])),
    mode, covering: map.covering, stage: placesMapStage().dataset.mode, opacity: Number(canvas.style.opacity), marks: Object.fromEntries(marks), scale: state.viewport.scale,
  };
});
// Every frame of what follows until `done`, one look each.
async function film(page, done, most = 90, ms = FRAME) {
  const seen = [];
  for (let i = 0; i < most; i += 1) {
    await page.clock.fastForward(ms);
    seen.push(await look(page));
    if (done(seen.at(-1))) return seen;
  }
  throw new Error(`still going after ${most} frames: ${JSON.stringify(seen.at(-1))}`);
}
// The camera has landed: the number of the first of these frames from which it stays where it ends up. `moving` says more than
// that, as the bushes it has passed may bounce on once it is there, so no camera is timed by it. `of` adds what else has to be at rest.
const cameraOf = ({ dist, pitch, yaw, at }) => [dist, pitch, yaw, ...at];
function landed(frames, of = cameraOf) {
  const end = of(frames.at(-1));
  const there = (frame) => of(frame).every((value, i) => Math.abs(value - end[i]) <= 0.002 * Math.max(1, Math.abs(end[i])));
  let first = frames.length - 1;
  while (first > 0 && there(frames[first - 1])) first -= 1;
  return first;
}
// As long as anything a mouse does on the forest takes to come to rest.
async function second(page) {
  for (let i = 0; i < 60; i += 1) await page.clock.fastForward(17);
}
const raised = (town) => (at) => at.mode === `town:${town}` && at.up === town && at.slug === null && !at.moving;
const onForest = (at) => at.mode === "forest" && at.up === null && at.slug === null && at.fade === 1 && !at.moving;
// The camera is down at a place in the raised town.
const atPlace = (town) => (at) => at.stage === "place" && at.up === town && at.visiting && !at.moving;
const gone = (at) => at.stage === "hidden";
const remember = (page) => page.evaluate(() => { window.__sameMap = placesMap3d.map; });
const sameMap = (page) => page.evaluate(() => window.__sameMap === placesMap3d.map);
// The camera goes a little at a time and no town comes or goes at a stroke.
function expectNoCut(frames, allowed = {}) {
  frames.slice(1).forEach((now, i) => {
    const was = frames[i];
    if (!now.slug && !was.slug) expect(Math.abs(Math.log(now.dist / was.dist)), `the camera: ${frames.map((at) => Math.round(at.dist))}`).toBeLessThan(allowed.camera || 0.2);
    for (const town of Object.keys(now.there)) expect(Math.abs(now.there[town] - was.there[town]), `${town}: ${frames.map((at) => at.there[town].toFixed(2))}`).toBeLessThan(0.6);
  });
}

// The app with the real engine still on its way, until `arrive`: what that will find can be set first.
async function openHeld(page, path, { drawn = false } = {}) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  let arrive;
  const held = new Promise((done) => { arrive = done; });
  await page.route(ENGINE, async (route) => { await held; await route.continue(); });
  await open(page, path, { engine: "real", motion: true, until: "domcontentloaded", drawn });
  return { errors, arrive };
}
async function openMoving(page, path, { made = null, drawn = false } = {}) {
  const { errors, arrive } = await openHeld(page, path, { drawn });
  // The opening has tests of its own; here the forest is simply there, as on any later visit.
  await page.evaluate(() => { placesMap3d.opened = true; });
  arrive();
  await settled(page, path);
  if (path.endsWith("/nearby/")) await expect(page.locator("#loadingOverlay")).toBeHidden();
  // A raised town's painted pubs come up once it stands: it is all there when they have, and have come to rest.
  if (!page.noPaintedPubs && /^\/places\/[a-z-]+\//.test(path)) await page.waitForFunction(() => {
    const [kind, slug] = placesMap3d.mode.split(":");
    if (kind !== "town") return true;
    const spots = placesMap3d.map.spots().filter((spot) => spot.t === slug && !spot.veiled);
    // The last of a spring is too little to be drawn for: it has come to rest when no size changes any more.
    const sizes = spots.map((spot) => spot.pop).join();
    const same = sizes === window.__sizes;
    window.__sizes = sizes;
    return same && spots.some((spot) => spot.id.startsWith("pub-")) && spots.every((spot) => spot.pop > 1.1) && !placesMap3d.map.state.moving;
  }, null, { polling: 100 });
  if (made) await page.evaluate((screen) => placesMap3d.map.prepare(screen), made);
  // Far enough on that a busy machine is not past it before it is asked for.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await remember(page);
  return errors;
}
// A desktop window no larger than a long journey needs: every pixel of every frame is drawn by this machine's processor.
const smallWindow = async (page) => { if (page.viewportSize().width > 920) await page.setViewportSize({ width: 920, height: 560 }); };
async function tapTown(page, monument = "lopping-hall") {
  const at = await page.evaluate((id) => placesMap3d.map.spots().find((spot) => spot.id === id).at, monument);
  await page.mouse.click(at[0], at[1] - 8);
}
const back = (page) => page.evaluate(() => new Promise((done) => { window.addEventListener("popstate", () => done(), { once: true }); history.back(); }));
const forward = (page) => page.evaluate(() => new Promise((done) => { window.addEventListener("popstate", () => done(), { once: true }); history.forward(); }));
const goTo = (page, path) => page.evaluate((href) => navigateInApp(href), path);

// The camera in the reader's hands: right in on the detail, about on it, and out again.
const spotsOf = (page) => page.evaluate(() => Object.fromEntries(placesMap3d.map.spots().map(({ id, t, link, at, top }) => [id, { t, link, at, top }])));
const pill = (page) => page.locator("#walkBackButton");
// Real fingers: each step is where they all are, a frame apart.
async function fingers(page, steps, { frame = 17 } = {}) {
  const touch = await page.context().newCDPSession(page);
  const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await send("touchStart", steps[0]);
  for (const step of steps.slice(1)) {
    await send("touchMove", step);
    if (frame) await page.clock.fastForward(frame);
  }
  await send("touchEnd", []);
}
const along = (from, to, n = 10) => Array.from({ length: n + 1 }, (_, i) => from.map(([x, y], k) => [x + ((to[k][0] - x) * i) / n, y + ((to[k][1] - y) * i) / n]));
// Sent together, so that however slowly this machine draws they are as quick as a hand.
async function twoTaps(page, [x, y]) {
  const touch = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
  await Promise.all([0, 1].flatMap(() => [send("touchStart", [{ x, y, id: 0 }]), send("touchEnd", [])]));
}
async function comeIn(page, [x, y], turns = 3) {
  await page.mouse.move(x, y);
  for (let i = 0; i < turns; i += 1) await page.mouse.wheel(0, -240);
}
// How tall a building stands on the screen.
const tall = ({ at, top }) => at[1] - top[1];
const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test.describe("The 3D Places map in the reader's hands", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  // The houses seen from far off are the first of those seen from near, so there is never a moment without any, and none is
  // swapped for others: each draws in as its neighbours come up between.
  test("a town has its houses in every frame of the way in and of the way back, more of them and closer together the nearer it is", async ({ page }) => {
    const errors = await openMoving(page, "/places/", { made: "forest" });
    const frames = async (n, over) => {
      const seen = [];
      for (let i = 0; i < n; i += 1) {
        await page.clock.fastForward(17);
        seen.push(await page.evaluate(() => {
          const { towns, streets, moving } = placesMap3d.map.state;
          const mine = (town) => town.slug === "loughton";
          return { ...towns.find(mine), all: streets.find(mine)?.there === 1, moving };
        }));
        if (over(seen.at(-1))) break;
      }
      return seen;
    };
    await tapTown(page);
    const inward = await frames(300, (now) => now.all);
    // From far off they are painted on the land. The live ones come in just as far apart as those are, and stay.
    expect(inward[0].painted).toBe(true);
    const painted = inward[0].apart;
    const first = inward.findIndex((now) => !now.painted);
    expect(first).toBeGreaterThan(0);
    expect(inward[first].houses).toBeGreaterThan(400);
    expect(inward[first].apart / painted).toBeGreaterThan(0.95);
    inward.slice(1).forEach((now, i) => {
      if (i + 1 > first) expect(now.houses, `frame ${i + 1}`).toBeGreaterThanOrEqual(inward[i].houses);
      expect(now.apart, `frame ${i + 1}`).toBeLessThanOrEqual(inward[i].apart);
      expect(now.apart / inward[i].apart, `frame ${i + 1}: from ${inward[i].apart} to ${now.apart}`).toBeGreaterThan(0.85);
    });
    // From nearer still, once the camera has landed, there are more of them between.
    await frames(300, (now) => !now.moving);
    await comeIn(page, (await spotsOf(page))["lopping-hall"].at, 8);
    const nearer = await frames(300, (now) => !now.moving && now.houses > inward.at(-1).houses);
    expect(nearer.at(-1).houses).toBeGreaterThan(inward.at(-1).houses * 1.5);
    nearer.slice(1).forEach((now, i) => expect(now.houses, `frame ${i + 1} nearer`).toBeGreaterThanOrEqual(nearer[i].houses));
    await page.evaluate(() => history.back());
    const outward = await frames(300, (now) => !now.moving);
    expect(outward.at(-1)).toMatchObject({ painted: true, apart: painted });
    outward.forEach((now, i) => {
      expect(now.apart, `frame ${i + 1} back`).toBeLessThanOrEqual(painted);
      expect(now.painted || now.houses >= inward[first].houses, `frame ${i + 1} back`).toBe(true);
    });
    expect(errors).toEqual([]);
  });

  // They must not be waited for with nothing changing on the screen.
  test("a town that is tapped has its streets coming up before the camera has landed on it @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/", { made: "forest" });
    await tapTown(page);
    const seen = [];
    for (let i = 0; i < 260; i += 1) {
      await page.clock.fastForward(17);
      seen.push(await page.evaluate(() => {
        const { state } = placesMap3d.map;
        return { up: state.up, dist: state.dist, there: state.streets.find((town) => town.slug === "loughton")?.there || 0 };
      }));
      if (seen.at(-1).there === 1) break;
    }
    const inward = seen.filter((at) => at.up === "loughton");
    // The first frame that shows the camera where it stays.
    const landed = inward.findIndex((at) => Math.abs(at.dist - inward.at(-1).dist) < 0.01);
    expect(landed).toBeGreaterThan(20);
    expect(inward[5].there, "the town is seen from far off as it springs up").toBe(0);
    expect(inward[landed].there, `${inward.map((at) => at.there.toFixed(2))}`).toBeGreaterThan(0.4);
    expect(inward.at(-1).there).toBe(1);
    inward.slice(1).forEach((at, i) => expect(at.there).toBeGreaterThanOrEqual(inward[i].there));
    expect(errors).toEqual([]);
  });

  test("a press on a town that turns into a drag leaves none of it being made", async ({ page }) => {
    // Nothing is made ahead here: a rest after the drag would bring that, whatever was pressed.
    await page.addInitScript(slowConnection);
    const errors = await openMoving(page, "/places/", { made: "forest" });
    const [x, y] = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
    await fingers(page, along([[x, y - 8]], [[x + 90, y + 60]]));
    for (let i = 0; i < 90; i += 1) await page.clock.fastForward(17);
    expect(await page.evaluate(() => [placesMap3d.map.state.up, placesMap3d.map.state.streets])).toEqual([null, []]);
    expect(errors).toEqual([]);
  });

  test("the streets of a town that is opened by its link come up once, and stay up @desktop", async ({ page }) => {
    const { errors, arrive } = await openHeld(page, "/places/loughton/");
    await page.evaluate(() => {
      window.__up = [];
      const see = () => {
        const town = placesMap3d.map?.state.streets?.[0];
        if (town) window.__up.push(town.there);
        requestAnimationFrame(see);
      };
      see();
    });
    arrive();
    await settled(page, "/places/loughton/");
    // Until the finer ground is all there too: it may be painted only after the town has come up.
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.sharp), { timeout: 20000 }).toBe(1);
    await expect.poll(() => page.evaluate(() => window.__up.at(-1)), { timeout: 20000 }).toBe(1);
    const fell = await page.evaluate(() => window.__up.filter((there, i) => i && there < window.__up[i - 1] - 0.01));
    expect(fell).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a pinch comes right in between the fingers, one finger moves the map, and the pill goes back to all of it", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await expect(pill(page)).toBeHidden();
    const whole = await look(page);
    // From the feet of two buildings, one either side of the middle, to twice as far apart.
    const before = await spotsOf(page);
    const [a, b] = [before["church-chingford"].at, before["church-buckhurst-hill"].at];
    const centre = middle(a, b);
    const wide = (k) => [a, b].map((p) => [centre[0] + (p[0] - centre[0]) * k, centre[1] + (p[1] - centre[1]) * k]);
    await fingers(page, along([a, b], wide(2), 12));
    const after = await spotsOf(page);
    const [c, d] = [after["church-chingford"].at, after["church-buckhurst-hill"].at];
    expect(apart(middle(c, d), centre), "still between the fingers").toBeLessThan(24);
    expect(apart(c, d) / apart(a, b)).toBeGreaterThan(1.7);
    await film(page, (at) => !at.moving, 200);

    // Again and again, down to the streets: the land under a finger is a few houses, and a building is among them, no giant.
    for (let i = 0; i < 4; i += 1) {
      const [x, y] = (await spotsOf(page))["church-buckhurst-hill"].at;
      await fingers(page, along([[x - 25, y - 8], [x + 25, y - 8]], [[x - 100, y - 8], [x + 100, y - 8]], 8));
      await film(page, (at) => !at.moving, 200);
    }
    const near = await spotsOf(page);
    expect((await look(page)).ppu).toBeGreaterThan(100);
    expect(tall(near["church-buckhurst-hill"])).toBeGreaterThan(40);
    expect(tall(near["church-buckhurst-hill"])).toBeLessThan(page.viewportSize().height * 0.25);
    // It is only looked at: no town has opened, and the sheet has not been pulled.
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator("#inspector")).toHaveClass(/minimized/);

    // What is under a finger goes with it, and the map glides on when that lets go.
    const from = (await spotsOf(page))["church-buckhurst-hill"].at;
    await fingers(page, along([[200, 420]], [[120, 330]], 10));
    const held = (await spotsOf(page))["church-buckhurst-hill"].at;
    expect(from[0] - held[0]).toBeGreaterThan(50);
    expect(from[1] - held[1]).toBeGreaterThan(40);
    await film(page, (at) => !at.moving, 200);
    expect(held[0] - (await spotsOf(page))["church-buckhurst-hill"].at[0]).toBeGreaterThan(10);

    await expect(pill(page)).toHaveText("Whole forest");
    await pill(page).click();
    const frames = await film(page, (at) => !at.moving, 200);
    expect((landed(frames) + 1) * FRAME, `the camera: ${frames.map((at) => Math.round(at.dist))}`).toBeLessThan(1000);
    expect(frames.at(-1).dist).toBeCloseTo(whole.dist, 0);
    await expect(pill(page)).toBeHidden();
    await expect(page).toHaveURL(/\/places\/$/);
    expect(errors).toEqual([]);
  });

  // What the 3D map's canvas holds is thrown away once it has been shown, unless it is asked for like this.
  const keepPicture = () => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function context(kind, options) { return getContext.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options); };
  };
  // Keeps the last picture of the 3D map, under `name`.
  const shoot = (page, name) => page.evaluate((as) => {
    const scene = document.querySelector(".places-map-3d-scene");
    const copy = Object.assign(document.createElement("canvas"), { width: scene.width, height: scene.height });
    const context = copy.getContext("2d");
    context.drawImage(scene, 0, 0);
    (window.__shots ||= {})[as] = context.getImageData(0, 0, copy.width, copy.height);
  }, name);
  // How many colours a picture has well behind the panel, where `panel` was when it was asked: one alone where nothing was painted.
  const behind = (page, name, panel) => page.evaluate(([as, box]) => {
    const { data, width, height } = window.__shots[as];
    const stage = placesMapStage().getBoundingClientRect();
    const colours = new Set();
    for (let y = Math.ceil(box.top - stage.top) + 40; y < Math.min(height, box.bottom - stage.top - 40); y += 3) {
      for (let x = Math.ceil(box.left - stage.left) + 40; x < Math.min(width, box.right - stage.left - 40); x += 3) colours.add(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4).join());
    }
    return colours.size;
  }, [name, panel]);
  const panelBox = (page) => page.evaluate(() => { const { left, top, right, bottom } = els.inspector.getBoundingClientRect(); return { left, top, right, bottom }; });
  const frames = async (page, n) => { for (let i = 0; i < n; i += 1) await page.clock.fastForward(17); };
  // Zoomed well into Loughton, and at rest.
  async function inLoughton(page, { unseen = false } = {}) {
    await page.addInitScript(keepPicture);
    // `unseen`, for a test that looks at the picture only once it has taken hold of the map: the way there is not put on the screen.
    if (unseen) await page.addInitScript(nothingOnScreen);
    await openMoving(page, "/places/loughton/", { drawn: true });
    await comeIn(page, [196, 220], 4);
    await film(page, (at) => !at.moving, 200);
    if (unseen) await putOnScreen(page);
  }

  test("while a phone's map is panned nothing is painted behind the panel, the rest of the picture is as ever, and at rest it is all there", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the panel lies over the foot of a phone's map");
    await inLoughton(page);
    // With nothing moving on it by itself, two pictures of one view are the same.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await frames(page, 4);
    const panel = await panelBox(page);
    await page.mouse.move(196, 200);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(196 - i * 8, 200 + i * 3);
      await frames(page, 1);
    }
    await frames(page, 4);
    await shoot(page, "panned");
    // The same view, painted all over, as it is while the panel is being pulled.
    await page.evaluate(() => { state.inspectorDragging = true; });
    await frames(page, 2);
    await shoot(page, "whole");
    await page.evaluate(() => { state.inspectorDragging = false; });
    await frames(page, 2);
    expect(await behind(page, "whole", panel)).toBeGreaterThan(20);
    expect(await behind(page, "panned", panel)).toBe(1);
    const changed = await page.evaluate((box) => {
      const [a, b] = [window.__shots.panned, window.__shots.whole];
      const stage = placesMapStage().getBoundingClientRect();
      let count = 0;
      for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
        if (x >= box.left - stage.left && x < box.right - stage.left && y >= box.top - stage.top && y < box.bottom - stage.top) continue;
        const i = (y * a.width + x) * 4;
        if ([0, 1, 2, 3].some((k) => a.data[i + k] !== b.data[i + k])) count += 1;
      }
      return count;
    }, panel);
    expect(changed, "pixels in sight that differ").toBe(0);
    await page.mouse.up();
    await frames(page, 30);
    await shoot(page, "rest");
    expect(await behind(page, "rest", panel)).toBeGreaterThan(20);
  });

  test("a panel pulled down while the map still glides shows no hole", async ({ page, isMobile }) => {
    test.skip(!isMobile, "only a phone's panel is pulled");
    await inLoughton(page, { unseen: true });
    const panel = await panelBox(page);
    await page.mouse.move(280, 180);
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(280 - i * 30, 180 + i * 8);
      await frames(page, 1);
    }
    await page.mouse.up();
    await frames(page, 2);
    await shoot(page, "gliding");
    expect(await behind(page, "gliding", panel)).toBe(1);
    await page.mouse.move(196, panel.top + 12);
    await page.mouse.down();
    await page.mouse.move(196, panel.top + 150, { steps: 4 });
    await frames(page, 1);
    expect((await look(page)).moving, "still gliding").toBe(true);
    await shoot(page, "pulled");
    expect(await behind(page, "pulled", panel)).toBeGreaterThan(20);
    await page.mouse.up();
  });

  // A slow phone's next frame can be a long while off, and the last one has a hole where the panel was.
  test("a panel that moves while the map still glides has the map painted where it was at once, without waiting for a frame", async ({ page, isMobile }) => {
    test.skip(!isMobile, "only a phone's panel lies over the foot of the map");
    await inLoughton(page, { unseen: true });
    const panel = await panelBox(page);
    await page.mouse.move(280, 180);
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(280 - i * 30, 180 + i * 8);
      await frames(page, 1);
    }
    await page.mouse.up();
    await frames(page, 2);
    await shoot(page, "gliding");
    expect(await behind(page, "gliding", panel)).toBe(1);
    // The clock stands, so no frame is due.
    await page.evaluate(() => { els.inspector.style.visibility = "hidden"; });
    await shoot(page, "gone");
    expect(await behind(page, "gone", panel)).toBeGreaterThan(20);
  });

  test("the shadows at the feet of the buildings in view are there again after a pan away and back", async ({ page }) => {
    await page.addInitScript(keepPicture);
    await openMoving(page, "/places/loughton/", { drawn: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await frames(page, 30);
    // Those that stand on the town and are on the screen, and how many of their shadows are drawn.
    const standing = () => page.evaluate(() => {
      const { width, height } = placesMapStage().getBoundingClientRect();
      const inSight = placesMap3d.map.spots().filter((spot) => spot.seen && spot.pop > 0 && spot.at[0] > 0 && spot.at[0] < width && spot.at[1] > 0 && spot.at[1] < height);
      return { buildings: inSight.length, shadows: placesMap3d.map.state.shadows };
    });
    const first = await standing();
    expect(first.buildings).toBeGreaterThan(3);
    expect(first.shadows).toBeGreaterThanOrEqual(first.buildings);
    await shoot(page, "first");
    await comeIn(page, [40, 200], 6);
    await frames(page, 30);
    for (let drag = 0; drag < 3; drag += 1) {
      await page.mouse.move(330, 260);
      await page.mouse.down();
      await page.mouse.move(60, 120, { steps: 6 });
      await frames(page, 2);
      await page.mouse.up();
      await frames(page, 10);
    }
    expect((await standing()).shadows, "only those that can show").toBeLessThan(first.shadows);
    await pill(page).click();
    await film(page, (at) => !at.moving, 200);
    await frames(page, 30);
    expect(await standing()).toEqual(first);
  });

  test("two fingers turn the map, and going up or down together tilt it", async ({ page }) => {
    await openMoving(page, "/places/");
    await comeIn(page, [195, 320]);
    await film(page, (at) => !at.moving, 200);
    const start = await look(page);
    const round = Array.from({ length: 13 }, (_, i) => [[0, 1], [Math.PI, 1]].map(([turn]) => [195 + Math.cos(turn + i * 0.07) * 90, 320 + Math.sin(turn + i * 0.07) * 90]));
    await fingers(page, round);
    await film(page, (at) => !at.moving, 200);
    const turned = await look(page);
    // The way the fingers went round, and about as far.
    expect(turned.yaw - start.yaw).toBeGreaterThan(0.5);
    expect(Math.abs(turned.dist / start.dist - 1)).toBeLessThan(0.15);
    await fingers(page, along([[130, 420], [260, 420]], [[130, 320], [260, 320]], 10));
    await film(page, (at) => !at.moving, 200);
    const tilted = await look(page);
    expect(turned.pitch - tilted.pitch).toBeGreaterThan(0.2);
    expect(tilted.yaw).toBeCloseTo(turned.yaw, 2);
  });

  test("a tap answers at once and then opens its town, and two quick ones come nearer and open nothing", async ({ page }) => {
    await openMoving(page, "/places/");
    const { at } = (await spotsOf(page))["lopping-hall"];
    const spot = [at[0], at[1] - 8];
    const before = await look(page);
    await twoTaps(page, spot);
    const frames = await film(page, (now) => !now.moving, 200);
    expect(frames.at(-1).dist).toBeLessThan(before.dist * 0.6);
    // Nearer to that very place.
    expect(apart((await spotsOf(page))["lopping-hall"].at, at)).toBeLessThan(60);
    await page.clock.fastForward(1000);
    await expect(page).toHaveURL(/\/places\/$/);

    const { at: now } = (await spotsOf(page))["lopping-hall"];
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: now[0] - 60, y: now[1] + 6, id: 0 }] });
    const { high } = await look(page);
    await page.clock.fastForward(50);
    expect(Object.entries((await look(page)).high).filter(([town, y]) => y < high[town] - 0.05).length, "a town is pressed down in the first frames").toBe(1);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.clock.fastForward(300);
    await expect(page).toHaveURL(/\/places\/[a-z-]+\/$/);
  });

  test("seen from close to, a building opens its own page, and Back is to the same view of it @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    const { link } = (await spotsOf(page))["lopping-hall"];
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, [at[0], at[1] - 8]);
    await film(page, (now) => !now.moving, 200);
    await expect(page).toHaveURL(/\/places\/$/);
    // With the mouse on nothing, as it is after Back: a town rises a little under it.
    await page.evaluate(() => document.querySelector(".places-map-3d-scene").dispatchEvent(new PointerEvent("pointerleave")));
    await second(page);
    const seen = await look(page);
    const near = (await spotsOf(page))["lopping-hall"];
    await page.mouse.click(near.at[0], (near.at[1] + near.top[1]) / 2);
    // Its page opens with the camera coming down to look at it close to, with no fall into the 2D map.
    const down = await film(page, atPlace("loughton"), 200);
    expect(page.url()).toContain(link);
    expect(down.map((frame) => frame.stage)).not.toContain("falling");
    expect(down.at(-1).covering).toBe(true);
    expect(down.at(-1).dist).toBeLessThan(seen.dist * 0.6);
    await expect(pill(page)).toBeHidden();
    await back(page);
    const frames = await film(page, onForest, 200);
    // The way out is as long as from close to to the whole forest.
    expectNoCut(frames.filter((frame) => frame.slug === null), { camera: 0.35 });
    expect(frames.at(-1).dist).toBeCloseTo(seen.dist, 0);
    expect(apart((await spotsOf(page))["lopping-hall"].at, near.at)).toBeLessThan(3);
    await expect(pill(page)).toHaveText("Whole forest");
    expect(errors).toEqual([]);
  });

  test("Back from a place opened from close to the forest is to that view, also by way of its town, and from the town to all of it @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    const whole = await look(page);
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, [at[0], at[1] - 8]);
    await film(page, (now) => !now.moving, 200);
    const near = (await spotsOf(page))["lopping-hall"];
    const left = await look(page);
    expect(left.dist).toBeLessThan(whole.dist * 0.8);
    await page.mouse.click(near.at[0], (near.at[1] + near.top[1]) / 2);
    await film(page, atPlace("loughton"), 200);
    await goTo(page, "/places/loughton/");
    await film(page, raised("loughton"), 200);
    await back(page);
    await film(page, atPlace("loughton"), 200);
    await back(page);
    await film(page, onForest, 200);
    expect((await look(page)).dist).toBeCloseTo(left.dist, 0);
    // From the town on to the forest there is nothing to go back to.
    await page.goForward();
    await film(page, atPlace("loughton"), 200);
    await goTo(page, "/places/loughton/");
    await film(page, raised("loughton"), 200);
    await goTo(page, "/places/");
    await film(page, onForest, 200);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
  });

  test("a panel that changes size on the way back up out of the 2D map leaves the reader's view of the forest as it was @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, [at[0], at[1] - 8]);
    await film(page, (now) => !now.moving, 200);
    const left = await look(page);
    // As a tap on the forest that opens a screen of the 2D map.
    await page.evaluate(() => { placesMap3d.tap = { slug: "loughton" }; });
    await goTo(page, "/places/loughton/walks");
    await film(page, gone, 200);
    await goTo(page, "/places/");
    for (let i = 0; i < 4; i += 1) await page.clock.fastForward(FRAME);
    expect(await page.evaluate(() => placesMap3d.map.state.back)).toBe(true);
    await page.evaluate(() => placesMap3d.map.resize());
    await film(page, onForest, 200);
    await second(page);
    expect((await look(page)).dist).toBeCloseTo(left.dist, 0);
  });

  test("on a place's own page its building stands in the middle of the clear part of the screen, tall as it is drawn there @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "on a phone the panel is under the map: the test of the clear part above it covers that");
    await openMoving(page, "/places/loughton/");
    await film(page, raised("loughton"), 200);
    const { link } = (await spotsOf(page))["church-loughton"];
    await goTo(page, link);
    await film(page, atPlace("loughton"), 200);
    await second(page);
    const church = (await spotsOf(page))["church-loughton"];
    // The panel is beside the map here, so all of its height is clear.
    expect(Math.abs((church.at[1] + church.top[1]) / 2 - page.viewportSize().height / 2)).toBeLessThan(12);
  });

  test("Explore, tapped at a place that was opened from close to the forest, shows all of the forest again @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    const whole = await look(page);
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, [at[0], at[1] - 8]);
    await film(page, (now) => !now.moving, 200);
    const near = (await spotsOf(page))["lopping-hall"];
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.8);
    await page.mouse.click(near.at[0], (near.at[1] + near.top[1]) / 2);
    await film(page, atPlace("loughton"), 200);
    await page.locator("#exploreToggle").click();
    await film(page, onForest, 200);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
    await expect(pill(page)).toBeHidden();
  });

  test("a wheel comes nearer to what is under the pointer, a drag moves it, and with Shift turns it, and no town opens @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    const whole = await look(page);
    const pub = (await spotsOf(page))["pub-kings-oak"];
    // Its own middle, clear of the church in front of it.
    const at = middle(pub.at, pub.top);
    // The town it is in rises a little under the mouse first.
    await page.mouse.move(at[0], at[1]);
    await second(page);
    await comeIn(page, at, 4);
    await film(page, (now) => !now.moving, 200);
    // From far off it stands in a clearing a mile from where it is, and from here in its place: the map went with it.
    const near = (await spotsOf(page))["pub-kings-oak"];
    expect(apart(near.at, at), "it is still under the pointer").toBeLessThan(16);
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.4);

    await page.mouse.down();
    await page.mouse.move(at[0] + 8, at[1] + 6);
    await page.clock.fastForward(17);
    const [x0, y0] = (await spotsOf(page))["pub-kings-oak"].at;
    await page.mouse.move(at[0] + 98, at[1] + 66);
    await page.clock.fastForward(17);
    const [x1, y1] = (await spotsOf(page))["pub-kings-oak"].at;
    // It keeps under the hand, to the pixel.
    expect(Math.abs(x1 - x0 - 90)).toBeLessThan(3);
    expect(Math.abs(y1 - y0 - 60)).toBeLessThan(3);
    await page.mouse.up();
    await film(page, (now) => !now.moving, 200);

    const { yaw } = await look(page);
    await page.keyboard.down("Shift");
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) {
      await page.mouse.move(at[0] + 98 - i * 20, at[1] + 66);
      await page.clock.fastForward(17);
    }
    await page.mouse.up();
    await page.keyboard.up("Shift");
    expect(Math.abs((await look(page)).yaw - yaw)).toBeGreaterThan(0.4);

    // As far in as it goes, and still only looking.
    for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -240);
    await film(page, (now) => !now.moving, 200);
    const { room, dist } = await look(page);
    expect(dist).toBeCloseTo(room[0], 0);
    await expect(page).toHaveURL(/\/places\/$/);
    // And as far out: the whole of it, as it was.
    for (let i = 0; i < 16; i += 1) await page.mouse.wheel(0, 240);
    await film(page, (now) => !now.moving, 200);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
  });

  test("a town that the mouse has left sinks back level with the land round it, and never under it @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "a mouse");
    await openMoving(page, "/places/");
    const { at, top } = (await spotsOf(page))["church-leyton"];
    await page.mouse.move(...middle(at, top));
    await second(page);
    const high = () => page.evaluate(() => placesMap3d.map.state.towns.find(({ slug }) => slug === "leyton").y);
    expect(await high()).toBeGreaterThan(3);
    await page.mouse.move(6, 300);
    const seen = [];
    for (let i = 0; i < 60; i += 1) {
      await page.clock.fastForward(17);
      seen.push(await high());
    }
    expect(Math.min(...seen)).toBeGreaterThan(-0.01);
    // In half a second or so, and it does not come up again.
    expect(seen[35]).toBeLessThan(0.05);
    seen.slice(1).forEach((y, i) => expect(y).toBeLessThanOrEqual(seen[i] + 0.001));
  });

  test("with a wheel in and out no building slides over the land: it goes down where it stands and springs up on its other place @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "a wheel");
    await smallWindow(page);
    await openMoving(page, "/places/");
    const whole = await spotsOf(page);
    const buildings = () => page.evaluate(() => placesMap3d.map.spots().map(({ id, on, clearing, true: real, pop }) => ({ id, pop, apart: Math.hypot(clearing[0] - real[0], clearing[1] - real[1]), off: [clearing, real].map((p) => Math.hypot(on[0] - p[0], on[1] - p[1])) })));
    for (const [turns, by, end] of [[4, -240, 1], [10, 240, 0]]) {
      await page.mouse.move(...middle(whole["church-chingford"].at, whole["church-woodford"].at));
      const seen = [await buildings()];
      for (let i = 0; i < 90; i += 1) {
        if (i < turns) await page.mouse.wheel(0, by);
        await page.clock.fastForward(17);
        seen.push(await buildings());
      }
      const far = seen[0].filter(({ apart: long }) => long > 8).map(({ id }) => id);
      expect(far.length).toBeGreaterThan(5);
      for (const name of far) {
        const own = seen.map((all) => all.find(({ id }) => id === name));
        const there = own.filter(({ pop }) => pop > 0.01);
        expect(Math.max(...there.map(({ off }) => Math.min(...off))), `${name} on its way`).toBeLessThan(4);
        const sides = there.map(({ off }) => (off[1] < off[0] ? 1 : 0));
        expect(sides.filter((side, k) => k && side !== sides[k - 1]), name).toEqual([end]);
        // Under a sixth of a second with next to nothing of it, and all of it at the end.
        expect(own.filter(({ pop }) => pop < 0.2).length, name).toBeLessThan(10);
        expect(own.at(-1).pop, name).toBeCloseTo(1, 1);
      }
    }
  });

  // Safari on a Mac tells of a trackpad's pinch in three events of its own, with how far it has gone since it began.
  async function trackpad(page, [x, y], steps) {
    const send = (type, [scale, rotation = 0]) => page.evaluate(([name, at, scale1, rotation1]) => {
      const event = new Event(name, { bubbles: true, cancelable: true });
      document.elementFromPoint(...at).dispatchEvent(Object.assign(event, { clientX: at[0], clientY: at[1], scale: scale1, rotation: rotation1 }));
      return event.defaultPrevented;
    }, [type, [x, y], scale, rotation]);
    const kept = [await send("gesturestart", [1])];
    const seen = [];
    for (const step of steps) {
      kept.push(await send("gesturechange", step));
      await page.clock.fastForward(17);
      seen.push(await look(page));
    }
    kept.push(await send("gestureend", steps.at(-1)));
    expect(kept.every(Boolean), "the page itself does not zoom").toBe(true);
    return seen;
  }
  const upTo = (scale, rotation = 0, n = 8) => Array.from({ length: n }, (_, i) => [1 + ((scale - 1) * (i + 1)) / n, (rotation * (i + 1)) / n]);

  for (const [where, path, id] of [["the forest", "/places/", "pub-kings-oak"], ["a raised town", "/places/loughton/", "lopping-hall"]]) {
    test(`a trackpad's pinch in Safari comes nearer to what is under the pointer on ${where}, and turns it once past a small angle @desktop`, async ({ page }) => {
      const errors = await openMoving(page, path);
      const whole = await look(page);
      const { at, top } = (await spotsOf(page))[id];
      const spot = middle(at, top);
      const seen = await trackpad(page, spot, upTo(1.6, 4));
      // As much nearer as the fingers have gone apart, evenly, and not turned by a hand that is only not quite steady.
      expect(whole.dist / seen.at(-1).dist).toBeCloseTo(1.6, 1);
      seen.slice(1).forEach((now, i) => expect(now.dist).toBeLessThan(seen[i].dist));
      expect(seen.at(-1).yaw).toBeCloseTo(whole.yaw, 3);
      expect(apart((await spotsOf(page))[id].at, at), "it is still under the pointer").toBeLessThan(40);
      const turned = await trackpad(page, spot, upTo(1.02, 40));
      expect(turned.at(-1).yaw - seen.at(-1).yaw).toBeGreaterThan(0.4);
      expect((await look(page)).slug).toBe(whole.slug);
      expect(errors).toEqual([]);
    });
  }

  test("a trackpad's pinch in Safari goes no nearer than fingers do, and out past all of the forest it is all there again @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    const whole = await look(page);
    const { x, y } = onTheMap(page);
    await trackpad(page, [x, y], upTo(100, 0, 5));
    await film(page, (now) => !now.moving, 200);
    const { dist, room } = await look(page);
    expect(dist).toBeCloseTo(room[0], 0);
    for (let i = 0; i < 3; i += 1) await trackpad(page, [x, y], upTo(0.1, 0, 5));
    await film(page, (now) => !now.moving, 200);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
  });

  test("a phone sends Safari's pinch beside its fingers, and it counts once", async ({ page }) => {
    await openMoving(page, "/places/");
    const steps = along([[180, 300], [210, 300]], [[150, 300], [240, 300]], 8);
    const pinched = async (safari) => {
      const touch = await page.context().newCDPSession(page);
      const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      const tell = (type, scale) => safari && page.evaluate(([name, scale1]) => document.elementFromPoint(195, 300).dispatchEvent(Object.assign(new Event(name, { bubbles: true, cancelable: true }), { clientX: 195, clientY: 300, scale: scale1, rotation: 0 })), [type, scale]);
      await send("touchStart", steps[0]);
      await tell("gesturestart", 1);
      for (const step of steps.slice(1)) {
        await send("touchMove", step);
        await tell("gesturechange", (step[1][0] - step[0][0]) / 30);
        await page.clock.fastForward(17);
      }
      // the fingers' last move can reach the page a frame later than it was sent
      for (let i = 0; i < 4; i += 1) await page.clock.fastForward(17);
      const { dist } = await look(page);
      await send("touchEnd", []);
      await tell("gesturechange", 3.4);
      await tell("gestureend", 3.4);
      await film(page, (now) => !now.moving, 200);
      const rested = await look(page);
      await page.evaluate(() => { placesMap3d.map.home(); });
      await film(page, (now) => !now.moving, 200);
      return [dist, rested.dist];
    };
    const [alone, beside] = [await pinched(false), await pinched(true)];
    expect(beside[0] / alone[0]).toBeCloseTo(1, 1);
    expect(beside[1] / alone[1]).toBeCloseTo(1, 0);
  });

  test("a map pushed off the edge of the land comes back to it", async ({ page }) => {
    await openMoving(page, "/places/");
    await comeIn(page, [180, 300], 4);
    await film(page, (at) => !at.moving, 200);
    for (let i = 0; i < 8; i += 1) await fingers(page, along([[330, 300]], [[40, 300]], 5));
    await film(page, (at) => !at.moving, 300);
    // There is land in the clear part of the screen.
    const { land, room } = await page.evaluate(`(() => ({ land: placesMap3d.map.state.land, room: (${clearPart})() }))()`);
    expect(land.flat().some(([x, y]) => x > room[0] && x < room[2] && y > room[1] && y < room[3])).toBe(true);
  });

  test("a raised town can be come right in on and moved about in, but not away from, with a way back to all of it @desktop", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    const whole = await look(page);
    const { x, y } = onTheMap(page);
    await comeIn(page, [x, y], 5);
    await film(page, (at) => !at.moving, 200);
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.6);
    for (let i = 0; i < 6; i += 1) {
      await page.mouse.move(x + 90, y);
      await page.mouse.down();
      for (const step of [40, -10, -60, -110]) { await page.mouse.move(x + step, y); await page.clock.fastForward(17); }
      await page.mouse.up();
    }
    await film(page, (at) => !at.moving, 300);
    const { land, room } = await page.evaluate(`(() => ({ land: placesMap3d.map.state.land, room: (${clearPart})() }))()`);
    const inside = land.flat().filter(([px, py]) => px > room[0] && px < room[2] && py > room[1] && py < room[3]);
    expect(inside.length + (within([(room[0] + room[2]) / 2, (room[1] + room[3]) / 2], land[0]) ? 1 : 0)).toBeGreaterThan(0);
    await expectTownPage(page, "loughton");
    await expect(pill(page)).toHaveText("Back to Loughton");
    await pill(page).click();
    await film(page, (at) => !at.moving, 200);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
    await expect(pill(page)).toBeHidden();
  });

  test("from close to, the names are those of the towns in sight, clear of each other, the pill and the panel", async ({ page }) => {
    await openMoving(page, "/places/");
    for (const spot of [[200, 300], [120, 420], [250, 200]]) {
      await comeIn(page, spot, 2);
      await film(page, (at) => !at.moving, 200);
      for (let i = 0; i < 12; i += 1) await page.clock.fastForward(50);
      const seen = await page.evaluate(`(() => {
        const { names, land } = placesMap3d.map.state;
        const { left, top, width, height } = els.walkBackButton.getBoundingClientRect();
        return { names: names.filter((name) => name.shown > 0.98), slugs: placesMap3d.map.slugs, land, pill: [left, top, width, height], room: (${clearPart})() };
      })()`);
      const over = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
      expect(seen.names.length).toBeGreaterThan(0);
      seen.names.forEach(({ slug, box }, i) => {
        for (const other of seen.names.slice(i + 1)) expect(over(box, other.box), `${slug} over ${other.slug}`).toBe(false);
        expect(over(box, seen.pill), `${slug} over the pill`).toBe(false);
        expect(box[0], slug).toBeGreaterThanOrEqual(seen.room[0]);
        expect(box[0] + box[2], slug).toBeLessThanOrEqual(seen.room[2]);
        expect(box[1] + box[3], slug).toBeLessThanOrEqual(seen.room[3]);
        const ring = seen.land[seen.slugs.indexOf(slug)];
        const [w, h] = [seen.room[2], seen.room[3]];
        expect(ring.some(([x, y]) => x > 0 && x < w && y > 0 && y < h) || within([w / 2, h / 2], ring), `${slug} is in sight`).toBe(true);
      });
    }
  });

  test("a panel that opens over the whole forest takes it along, and offers no way back to it", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    const whole = await look(page);
    const line = await page.locator("#inspectorTitle").boundingBox();
    await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
    const frames = await film(page, (at) => !at.moving && at.dist > whole.dist * 1.2, 200);
    expect(frames.filter((at) => at.away)).toEqual([]);
    await expect(pill(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the ground is painted close to on the way in, before the view rests, and finer once it does @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    await comeIn(page, (await spotsOf(page))["lopping-hall"].at, 8);
    const frames = await film(page, (now) => !now.moving, 200, 17);
    expect(frames.some((now) => now.moving && now.near > 0)).toBe(true);
    await page.clock.resume();
    await page.waitForFunction(() => placesMap3d.map.state.near > 25 && placesMap3d.map.state.detailed);
  });
});

// The ground that is painted from close to, while the map is moved.
// How many times something is handed to the graphics card, or made smaller there, over so many frames.
const handedToCard = (page, frames = 60) => page.evaluate((wait) => new Promise((done) => {
  const card = WebGL2RenderingContext.prototype;
  const was = { texSubImage2D: card.texSubImage2D, generateMipmap: card.generateMipmap };
  let many = 0;
  for (const name of Object.keys(was)) card[name] = function counted(...what) { many += 1; return was[name].apply(this, what); };
  let seen = 0;
  requestAnimationFrame(function tick() {
    if (++seen < wait) return void requestAnimationFrame(tick);
    Object.assign(card, was);
    done(many);
  });
}), frames);

test.describe("The 3D Places map while it is being zoomed", () => {
  test.use({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

  // Two fingers on the middle of the clear part, `from` pixels apart and drawn to `to`. They are left there until lifted.
  async function pinch(page, from, to, steps = 12, between = () => waitForFrames(page, 2)) {
    const [left, top, right, bottom] = await page.evaluate(clearPart);
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    const touch = await page.context().newCDPSession(page);
    const send = (type, apart) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: apart === undefined ? [] : [{ x: x - apart / 2, y, id: 0 }, { x: x + apart / 2, y, id: 1 }] });
    await send("touchStart", from);
    for (let step = 1; step <= steps; step += 1) {
      await send("touchMove", from * (to / from) ** (step / steps));
      await between();
    }
    return () => send("touchEnd");
  }
  const atRest = (page) => page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
  const open = async (page) => {
    await openReal(page, "/places/loughton/");
    await atRest(page);
  };

  test("while two fingers hold a town drawn near, its ground is painted close to as it will stay once they are lifted", async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => placesMap3d.map.state.near)).toBe(0);
    const lift = await pinch(page, 30, 300);
    // Painted, and nothing finer or coarser in its place through many pictures.
    const held = await unchanged(page, "near", { drawn: true });
    await lift();
    await expect.poll(() => handedToCard(page), { timeout: 20000 }).toBe(0);
    expect(await page.evaluate(() => placesMap3d.map.state.near)).toBeCloseTo(held, 0);
  });

  test("drawn near and straight out again, a town comes to rest with nothing more being painted", async ({ page }) => {
    await open(page);
    const before = await look(page);
    await (await pinch(page, 30, 300, 6))();
    await page.waitForFunction((was) => placesMap3d.map.state.dist < was * 0.7, before.dist);
    const [left, top, right, bottom] = await page.evaluate(clearPart);
    await page.mouse.move((left + right) / 2, (top + bottom) / 2);
    for (let turn = 0; turn < 8; turn += 1) await page.mouse.wheel(0, 780);
    await atRest(page);
    await expect.poll(async () => (await look(page)).dist).toBeGreaterThan(before.dist * 0.9);
    await expect.poll(() => handedToCard(page), { timeout: 20000 }).toBe(0);
  });

  // A frame at a time, so that every step on the way is there to be seen.
  test("while two fingers draw a town nearer, its ground is painted finer and finer under them", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    const seen = [];
    const lift = await pinch(page, 30, 300, 48, async () => {
      for (let frame = 0; frame < 3; frame += 1) {
        await page.clock.fastForward(17);
        seen.push((await look(page)).near);
      }
    });
    // In turn: one, then a finer, then a finer still.
    const painted = [...new Set(seen.filter((near) => near > 0))];
    expect(painted.length).toBeGreaterThan(2);
    expect(Math.max(...painted)).toBeGreaterThan(painted[0] * 2);
    await lift();
  });


  test("zooms that stop short of what was being painted for them leave no pictures behind on the graphics card", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    const [left, top, right, bottom] = await page.evaluate(clearPart);
    const frames = async (many) => {
      for (let frame = 0; frame < many; frame += 1) await page.clock.fastForward(17);
    };
    // Drawn near quickly and stopped dead, held, let go, and all the way out again.
    const leftBehind = async () => {
      const lift = await pinch(page, 40, 200, 6, () => frames(1));
      await frames(60);
      await lift();
      await page.mouse.move((left + right) / 2, (top + bottom) / 2);
      for (let turn = 0; turn < 10; turn += 1) await page.mouse.wheel(0, 780);
      await film(page, (now) => !now.moving && now.detailed && now.near === 0, 300, 50);
      return (await look(page)).textures;
    };
    const before = (await look(page)).textures;
    for (let i = 0; i < 2; i += 1) await leftBehind();
    expect(await leftBehind()).toBeLessThanOrEqual(before);
  });
});

test.describe("The 3D Places map moved about from close to", () => {
  const rested = (page) => page.waitForFunction(() => { const { detailed, moving, near } = placesMap3d.map.state; return detailed && !moving && near > 0; });
  // Over the middle of the clear part, a turn of the wheel at a time, each from where the last one came to rest.
  async function closeOver(page, wheels = 5) {
    // Drawing in software is so slow that the map would take the device for one that cannot keep up: a picture is drawn when it is taken.
    await openReal(page, "/places/loughton/");
    const [left, top, right, bottom] = await page.evaluate(clearPart);
    const at = [(left + right) / 2, (top + bottom) / 2];
    await page.mouse.move(...at);
    for (let turns = 0; turns < wheels; turns += 1) {
      const { dist } = await look(page);
      await page.mouse.wheel(0, -780);
      await page.waitForFunction((was) => { const { dist: is, moving } = placesMap3d.map.state; return is <= was && !moving; }, dist);
    }
    await rested(page);
    // The upper part of it: a large building stands at the foot, whose size is not the ground's.
    return { at, across: (right - left) * 0.6, clip: { x: left, y: top, width: right - left, height: (bottom - top) * 0.65 } };
  }
  async function drag(page, [x, y], dx) {
    await page.mouse.move(x - dx / 2, y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(x - dx / 2 + (dx * step) / 8, y);
      await waitForFrames(page, 1);
    }
  }
  // A long drag, and the finger stays down: the map has not rested since.
  async function dragAndHold(page, [x, y], dx) {
    await page.mouse.move(x - dx / 2, y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(x - dx / 2 + (dx * step) / 8, y);
      await waitForFrames(page, 1);
    }
    await page.waitForFunction(() => placesMap3d.map.state.closeShare > 0.99, undefined, { timeout: 20000 });
  }

  test("after a long drag close up the roads in view are sharp before the finger is lifted, and a zoom paints them finer", async ({ page }) => {
    const { at, across } = await closeOver(page);
    expect(await page.evaluate(() => placesMap3d.map.state.closeShare)).toBeGreaterThan(0.99);
    await dragAndHold(page, at, -across);
    await page.mouse.up();
    await rested(page);
    const scale = await page.evaluate(() => placesMap3d.map.state.near);
    await page.mouse.wheel(0, -780);
    await page.waitForFunction((was) => placesMap3d.map.state.near > was * 1.05, scale);
  });

  test("four long drags in a row end with the roads in view sharp, and with the finger held still nothing more is painted", async ({ page }) => {
    const { at, across } = await closeOver(page);
    for (let i = 0; i < 3; i += 1) {
      await drag(page, at, -across);
      await page.mouse.up();
    }
    await dragAndHold(page, at, -across);
    await waitForFrames(page, 90);
    expect(await handedToCard(page), "while the finger is still").toBe(0);
    await page.mouse.up();
    await rested(page);
    await waitForFrames(page, 72);
    expect(await handedToCard(page), "at rest").toBe(0);
    expect(await page.evaluate(() => placesMap3d.map.state.paintedOn), "painted on, not only made whole").toBeGreaterThan(0);
  });

  test("where the graphics card refuses a painting it is not asked again while the map rests, only after another move", async ({ page }) => {
    const { at, across } = await closeOver(page);
    await page.evaluate(() => {
      const card = WebGL2RenderingContext.prototype;
      const { texSubImage2D } = card;
      window.__refused = 0;
      card.texSubImage2D = function refuse(...what) {
        if (!(what[what.length - 1] instanceof HTMLCanvasElement)) return texSubImage2D.apply(this, what);
        window.__refused += 1;
        throw new Error("refused");
      };
    });
    const refused = () => page.evaluate(() => window.__refused);
    const move = async (dx) => {
      await drag(page, at, dx);
      await page.mouse.up();
      await page.waitForFunction(() => !placesMap3d.map.state.moving);
    };
    await move(-across);
    await expect.poll(refused).toBeGreaterThan(0);
    // A whole second with nothing handed to the card: it has stopped asking.
    await expect.poll(() => handedToCard(page), { message: "not while it rests" }).toBe(0);
    const once = await refused();
    await move(across);
    await expect.poll(refused, { message: "after another move" }).toBeGreaterThan(once);
  });

  test("a view whose painting was refused is painted when the reader comes back to it", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    // The first painting from close to is refused, and the card takes all the others.
    await page.evaluate(() => {
      const card = WebGL2RenderingContext.prototype;
      const { texSubImage2D } = card;
      window.__refused = 0;
      card.texSubImage2D = function refuseOnce(...what) {
        if (!(what[what.length - 1] instanceof HTMLCanvasElement)) return texSubImage2D.apply(this, what);
        card.texSubImage2D = texSubImage2D;
        window.__refused += 1;
        throw new Error("refused");
      };
    });
    const [left, top, right, bottom] = await page.evaluate(clearPart);
    const at = [(left + right) / 2, (top + bottom) / 2];
    const across = (right - left) * 0.6;
    await page.mouse.move(...at);
    for (let turns = 0; turns < 5; turns += 1) {
      const { dist } = await look(page);
      await page.mouse.wheel(0, -780);
      await page.waitForFunction((was) => { const { dist: is, moving } = placesMap3d.map.state; return is <= was && !moving; }, dist);
    }
    await expect.poll(() => page.evaluate(() => window.__refused)).toBe(1);
    for (const dx of [-across, across]) {
      await drag(page, at, dx);
      await page.mouse.up();
      await page.waitForFunction(() => !placesMap3d.map.state.moving);
    }
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.near)).toBeGreaterThan(0);
  });

  test.describe("on a screen large and fine enough for a second, finer painting of what is looked at", () => {
    test.use({ viewport: { width: 799, height: 1400 }, deviceScaleFactor: 2 });
    // Near to, the view is at its flattest, and the middle of it is well under half of what is in sight.
    test("a turn of the wheel to the nearest there is has that one painted once, not thrown away and painted again", async ({ page }) => {
      // The map's frames are told a time that can be made to pass slowly: the way there then lasts long enough to paint on it.
      await page.addInitScript(() => {
        const next = window.requestAnimationFrame.bind(window);
        let [last, told] = [0, 0];
        window.requestAnimationFrame = (work) => next((time) => {
          if (time > last) [told, last] = [told + (time - last) * (window.slowed || 1), time];
          work(told);
        });
      });
      await openReal(page, "/places/loughton/");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const [left, top, right, bottom] = await page.evaluate(clearPart);
      await page.mouse.move((left + right) / 2, (top + bottom) / 2);
      await page.evaluate(() => { window.slowed = 0.04; });
      for (let turn = 0; turn < 8; turn += 1) await page.mouse.wheel(0, -780);
      await page.waitForFunction(() => { const { detailed, moving, nearest } = placesMap3d.map.state; return detailed && !moving && nearest > 0; }, undefined, { timeout: 60000 });
      await expect.poll(() => handedToCard(page), { timeout: 20000 }).toBe(0);
      expect(await page.evaluate(() => placesMap3d.map.state.middlePaintings)).toBe(1);
    });

    test("after a pan that one is there again, and then nothing more is painted", async ({ page }) => {
      const { at, across } = await closeOver(page, 7);
      await page.waitForFunction(() => placesMap3d.map.state.nearest > 0 && placesMap3d.map.state.detailed);
      const before = await page.evaluate(() => placesMap3d.map.state.finestShare);
      expect(before).toBeGreaterThan(0.2);
      await drag(page, at, -across);
      await waitForFrames(page, 12);
      await page.mouse.up();
      await rested(page);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.finestShare), { timeout: 20000 }).toBeGreaterThan(before - 0.1);
      await waitForFrames(page, 72);
      expect(await handedToCard(page, 90)).toBe(0);
    });
  });

  test("the ground after a pan away and back, painted a strip at a time, is as it was painted all at once", async ({ page }) => {
    const { at, across, clip } = await closeOver(page);
    // Nothing is pointed at, and the last frame has been drawn.
    const picture = async () => {
      await page.mouse.move(2, 2);
      await rested(page);
      await page.evaluate(() => { window.__drawing = true; placesMap3d.map.resize(); });
      const shot = await page.screenshot({ clip });
      await page.evaluate(() => { window.__drawing = false; });
      return shot.toString("base64");
    };
    const first = await picture();
    const from = await page.evaluate(() => placesMap3d.map.state.at);
    for (const dx of [-across, -across, across, across]) {
      await dragAndHold(page, at, dx);
      await page.mouse.up();
      await rested(page);
    }
    expect(await page.evaluate(() => placesMap3d.map.state.paintedOn), "painted on a strip at a time").toBeGreaterThan(0);
    const to = await page.evaluate(() => placesMap3d.map.state.at);
    expect(Math.hypot(to[0] - from[0], to[1] - from[1]), "back where it began").toBeLessThan(0.02);
    // The share of the pixels that are plainly another colour.
    const other = await page.evaluate(async (pictures) => {
      const [a, b] = await Promise.all(pictures.map(async (data) => {
        const shot = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(shot.width, shot.height);
        const g = canvas.getContext("2d");
        g.drawImage(shot, 0, 0);
        return g.getImageData(0, 0, shot.width, shot.height).data;
      }));
      let many = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 48) many += 1;
      return many / (a.length / 4);
    }, [first, await picture()]);
    expect(other).toBeLessThan(0.002);
  });
});

test.describe("The 3D Places map's opening", () => {
  test.use({ deviceScaleFactor: 1 });
  // One frame of it. `edge`: west, north, east and south of all the land on the screen, and `free` the part of the screen it has.
  const frame = (page) => page.evaluate(() => {
    const { map, insets } = placesMap3d;
    const now = map.state;
    const all = now.land.flat();
    const { width, height } = placesMapStage().getBoundingClientRect();
    return {
      t: now.opening, moving: now.moving, dist: now.dist, rest: now.room[1], pitch: now.pitch, yaw: now.yaw, at: now.at, up: now.up,
      there: Object.fromEntries(now.towns.map((town) => [town.slug, town.there])),
      high: Object.fromEntries(now.towns.map((town) => [town.slug, town.y])),
      marks: Object.fromEntries(map.spots().map(({ id, t, pop, seen }) => [id, { town: t, pop: seen ? pop : 0 }])),
      names: now.names.length, trains: now.carriages.length,
      edge: [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))],
      free: [insets.left, insets.top, width - insets.right, height - insets.bottom],
    };
  });
  // It, from its first frame to where everything is at rest, with all of the forest there and the clock standing still. The live map is
  // all there, over its still picture, from frame 0 on.
  // `asked`: the frames begin with the one drawn as the opening is asked for, not with the first once the picture is all there.
  async function opening(page, until = (now) => !now.moving, { asked = false } = {}) {
    const errors = await openMoving(page, "/places/");
    await page.evaluate(() => { placesMap3d.map.open({ animate: true }); });
    if (!asked) await film(page, (at) => at.fade === 1);
    const frames = [await frame(page)];
    while (!until(frames.at(-1))) {
      await page.clock.fastForward(FRAME);
      frames.push(await frame(page));
      expect(frames.length).toBeLessThan(100);
    }
    return { errors, frames };
  }
  // How far north the middle of each town is, in kilometres.
  const northings = (page) => page.evaluate(() => loadedTowns().map(({ slug, bounds: [, s, , n] }) => [slug, ((s + n) / 2) * 111.2]));
  const LYING = -4.9;
  // The names are always there where nothing can be pointed at. With a mouse only the one that is pointed at is.
  const named = (page) => page.evaluate(() => !window.matchMedia("(hover: hover) and (pointer: fine)").matches);

  test("the whole forest lies flat under the camera, and then town after town springs up out of it, from the south to the north, with its landmarks after it and the names last @desktop", async ({ page }) => {
    const { errors, frames } = await opening(page);
    const [first, last] = [frames[0], frames.at(-1)];
    const seconds = (i) => (i * FRAME) / 1000;
    // Like a map: from straight above with north at the top, every town level with the country, and nothing standing on any of them.
    expect(first.pitch).toBeCloseTo(Math.PI / 2, 2);
    expect(first.yaw).toBeCloseTo(0, 2);
    expect(Object.values(first.there)).toEqual(Array(TOWNS).fill(0));
    for (const [slug, y] of Object.entries(first.high)) expect(y, slug).toBeLessThan(LYING);
    expect(Object.values(first.marks).filter((mark) => mark.pop > 0)).toEqual([]);
    expect([first.names, first.trains]).toEqual([0, 0]);
    // All of it is in view in every frame, and never from nearer than it rests at.
    for (const { edge, free, dist, t } of frames) {
      const about = `at ${t}: ${edge.map(Math.round)} in ${free.map(Math.round)}`;
      expect(edge[0], about).toBeGreaterThan(free[0]);
      expect(edge[1], about).toBeGreaterThan(free[1]);
      expect(edge[2], about).toBeLessThan(free[2]);
      expect(edge[3], about).toBeLessThan(free[3]);
      expect(dist, about).toBeGreaterThan(last.dist * 0.9999);
      expect(dist, about).toBeLessThan(last.dist * 1.45);
    }
    // One town after the other, the first at once and three quarters of a second between that and the last. Each goes past its height, and back to it.
    const starts = (await northings(page)).map(([slug, north]) => ({ slug, north, at: frames.findIndex((now) => now.there[slug] > 0) }));
    const order = starts.map(({ slug, north, at }) => `${slug} ${north.toFixed(1)}: ${at}`).join();
    for (const a of starts) for (const b of starts) if (b.north - a.north > 1) expect(b.at, `${a.slug}, ${b.slug} in ${order}`).toBeGreaterThan(a.at);
    const begun = starts.map(({ at }) => at).sort((a, b) => a - b);
    expect(new Set(begun).size, order).toBeGreaterThan(TOWNS - 3);
    expect(seconds(begun[0])).toBeLessThanOrEqual(0.25);
    expect(seconds(begun.at(-1) - begun[0]), order).toBeGreaterThan(0.6);
    expect(seconds(begun.at(-1) - begun[0]), order).toBeLessThan(1);
    for (const slug of Object.keys(first.high)) {
      const high = frames.map((at) => at.high[slug]);
      expect(Math.max(...high), `${slug}: ${high.map((y) => y.toFixed(1))}`).toBeGreaterThan(0.6);
      expect(high.at(-1), slug).toBeCloseTo(0, 2);
      expect(last.there[slug], slug).toBe(1);
    }
    // Its landmarks hop up a fifth of a second after it and more, past their size and back.
    for (const [id, { town }] of Object.entries(first.marks)) {
      const pops = frames.map((at) => at.marks[id].pop);
      const after = seconds(pops.findIndex((pop) => pop > 0) - frames.findIndex((at) => at.there[town] > 0));
      expect(after, id).toBeGreaterThanOrEqual(0.15);
      expect(after, id).toBeLessThan(0.6);
      // A few buildings are given little bounce (data/places-map/buildings.json), and hardly go past their size.
      expect(Math.max(...pops), id).toBeGreaterThan(CALMER.has(id) ? 1 : 1.12);
      expect(pops.at(-1), id).toBeCloseTo(1, 2);
    }
    // Trains when every town is up, and the names after everything else.
    const all = frames.findIndex((at) => Object.values(at.there).every((there) => there > 0.9));
    expect(frames.findIndex((at) => at.trains > 0)).toBeGreaterThanOrEqual(all);
    if (await named(page)) {
      const come = frames.findIndex((at) => at.names > 0);
      expect(come).toBeGreaterThan(all);
      for (const [id, { pop }] of Object.entries(frames[come].marks)) expect(pop, id).toBeGreaterThan(0.8);
      expect(last.names).toBe(TOWNS);
    } else expect(Math.max(...frames.map((at) => at.names))).toBe(0);
    // All of it takes 2.3 seconds, and what still settles after that is at rest within another half: the camera, the towns and their
    // landmarks. The bushes at the foot of the buildings may tremble on a little longer, so they are not timed.
    const over = seconds(frames.findIndex((at) => at.t === null));
    expect(over).toBeGreaterThan(2.1);
    expect(over).toBeLessThan(2.45);
    const rests = landed(frames, (now) => [...cameraOf(now), ...Object.values(now.high), ...Object.values(now.marks).map(({ pop }) => pop)]);
    expect(seconds(rests + 1)).toBeLessThan(over + 0.55);
    expect(last.dist).toBeCloseTo(last.rest, 1);
    await expect(pill(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the camera leans down in one smooth movement, with no stop and no jerk in it", async ({ page }) => {
    const { errors, frames } = await opening(page, undefined, { asked: true });
    // The first of them is from before the camera has set off (`OPENING.camera`), so the first step measured is its first.
    expect(frames[0].t).toBeLessThan(0.05);
    const speed = frames.slice(1).map((at, i) => {
      const was = frames[i];
      return Math.hypot(at.at[0] - was.at[0], at.at[1] - was.at[1]) / was.dist + Math.abs(Math.log(at.dist / was.dist)) + Math.abs(at.pitch - was.pitch) + Math.abs(at.yaw - was.yaw);
    });
    const about = `a frame: ${speed.map((v) => v.toFixed(3)).join()}`;
    // Lower, further round and nearer with every frame, never back.
    frames.slice(1).forEach((at, i) => {
      expect(at.pitch, about).toBeLessThan(frames[i].pitch + 1e-6);
      expect(at.yaw, about).toBeLessThan(frames[i].yaw + 1e-6);
      expect(at.dist, about).toBeLessThan(frames[i].dist + 1e-6);
    });
    // Up to speed, and down again, once.
    const top = speed.indexOf(Math.max(...speed));
    speed.slice(1).forEach((v, i) => expect(i + 1 <= top ? v - speed[i] : speed[i] - v, about).toBeGreaterThan(-0.002));
    speed.slice(1).forEach((v, i) => expect(Math.abs(v - speed[i]), about).toBeLessThan(0.008));
    expect(speed[top], about).toBeLessThan(0.05);
    expect(speed[0], about).toBeLessThan(0.006);
    expect(errors).toEqual([]);
  });

  // What takes the camera over, and what the first frame after that is let differ by: the finger's own few pixels, or a wheel's first step.
  for (const how of ["a finger", "a tap", "a wheel"]) {
    test(`${how} takes over from where it has got to, what still lies flat is up at once, and nothing opens${how === "a finger" ? "" : " @desktop"}`, async ({ page }) => {
      const { errors, frames } = await opening(page, (now) => now.t > 0.5);
      const before = frames.at(-1);
      // Some towns are up, and some are not.
      expect(Object.values(before.there).filter((there) => there > 0.5).length).toBeGreaterThan(1);
      expect(Object.values(before.there).filter((there) => there === 0).length).toBeGreaterThan(3);
      const { x } = onTheMap(page);
      if (how === "a finger") await fingers(page, along([[200, 260]], [[200, 300]], 6), { frame: 8 });
      else {
        await page.mouse.move(x, 260);
        if (how === "a tap") { await page.mouse.down(); await page.mouse.up(); } else await page.mouse.wheel(0, -60);
        await page.clock.fastForward(17);
      }
      const after = await frame(page);
      expect(after.t).toBeNull();
      expect(Math.abs(Math.log(after.dist / before.dist))).toBeLessThan(0.08);
      expect(Math.abs(after.pitch - before.pitch)).toBeLessThan(0.02);
      expect(Math.abs(after.yaw - before.yaw)).toBeLessThan(0.02);
      expect(Math.hypot(after.at[0] - before.at[0], after.at[1] - before.at[1])).toBeLessThan(before.dist * 0.06);
      // Within 0.3 seconds of being touched.
      for (let i = 0; i < 15; i += 1) await page.clock.fastForward(17);
      const soon = await frame(page);
      for (const [slug, there] of Object.entries(soon.there)) expect(there, slug).toBeGreaterThan(0.85);
      for (const [slug, y] of Object.entries(soon.high)) expect(y, slug).toBeGreaterThan(-1);
      // A mouse left on a town would lift it and its landmarks.
      if (!(await named(page))) await page.mouse.move(2, 2);
      await film(page, (at) => !at.moving);
      const rested = await frame(page);
      expect(Object.values(rested.there)).toEqual(Array(TOWNS).fill(1));
      expect(Object.values(rested.marks).every((mark) => Math.abs(mark.pop - 1) < 0.01)).toBe(true);
      if (await named(page)) expect(rested.names).toBeGreaterThan(0);
      expect(rested.up).toBeNull();
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(stage(page)).toHaveAttribute("data-mode", "forest");
      // It is no way in: from here there is one back to how it rests, if it is not there already.
      if (await pill(page).isVisible()) await pill(page).click();
      await film(page, onForest);
      const home = await frame(page);
      expect(home.dist).toBeCloseTo(home.rest, 1);
      expect(home.pitch).toBeLessThan(1.1);
      expect(errors).toEqual([]);
    });
  }

  test("a landmark whose picture comes late springs up by itself when it is there", async ({ page }) => {
    let arrive;
    const held = new Promise((done) => { arrive = done; });
    await page.route(/\/data\/places-map\/(?:far\/)?church-epping\.webp/, async (route) => { await held; await route.continue(); });
    const { errors, arrive: engine } = await openHeld(page, "/places/");
    engine();
    const church = async () => (await frame(page)).marks["church-epping"].pop;
    await page.waitForFunction(() => placesMap3d.map && placesMap3d.map.state.fade === 1 && placesMap3d.map.state.opening === null, null, { timeout: 60000 });
    expect(await church()).toBe(0);
    const others = Object.entries((await frame(page)).marks).filter(([id]) => id !== "church-epping");
    expect(others.every(([, mark]) => mark.pop > 0.9)).toBe(true);
    arrive();
    await expect.poll(church, { timeout: 30000 }).toBeGreaterThan(0.95);
    expect(errors).toEqual([]);
  });

  test("with reduced motion the whole forest is simply there", async ({ page }) => {
    await openReal(page, "/places/");
    const now = await frame(page);
    expect(now.t).toBeNull();
    expect(now.dist).toBeCloseTo(now.rest, 1);
    expect(Object.values(now.there)).toEqual(Array(TOWNS).fill(1));
    expect(now.names).toBe(TOWNS);
  });
});

test.describe("The 3D Places map, moving", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  test("a tapped town springs up as the camera goes in on it, and the others drop away from it, the nearest first @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    // The larger its buildings, the longer their last bounce is still seen: up to 4 seconds here.
    const frames = await film(page, raised("loughton"), 120, 34);
    await expectTownPage(page, "loughton");
    // It goes past where it comes to rest, and back.
    const high = frames.map((at) => at.high.loughton);
    expect(Math.max(...high)).toBeGreaterThan(high.at(-1) * 1.1);
    expect(frames.every((at) => at.there.loughton === 1 && at.opacity === 1 && at.covering)).toBe(true);
    // Buckhurst Hill is next to it, and Leytonstone is at the other end of the forest.
    const went = (slug) => frames.findIndex((at) => at.there[slug] < 0.5);
    expect(went("buckhurst-hill")).toBeGreaterThan(0);
    expect(went("leytonstone")).toBeGreaterThan(went("buckhurst-hill"));
    expect(Object.values(frames.at(-1).there).filter(Boolean)).toHaveLength(1);
    expect(frames.at(-1).dist).toBeLessThan(frames[0].dist * 0.75);
    expectNoCut(frames);
    expect(errors).toEqual([]);
  });

  // Low, scattered decorative groves stand on painted woodland, and still ripple as the camera approaches.
  test("from far off the woods stand in low scattered groves, a tap sends a ripple through them, and as the town comes into view other trees fill in @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/", { made: "forest" });
    const wood = () => page.evaluate(() => ({ ppu: placesMap3d.map.state.ppu, there: placesMap3d.map.state.streets.find(({ slug }) => slug === "loughton")?.there || 0, moving: placesMap3d.map.state.moving, trees: placesMap3d.map.woods("loughton") }));
    const middle1 = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const first = (now) => now.trees.filter((tree) => tree.first);
    const rest = await wood();
    // The former overview had over 200 first trees. The low-grove treatment keeps roughly a quarter before path/water clearance,
    // with a median crown smaller than the previous 1.75/2.1 map units. They must still be present and visible.
    expect(first(rest).length).toBeGreaterThanOrEqual(20);
    expect(first(rest).length).toBeLessThanOrEqual(60);
    const height = middle1(first(rest).map((tree) => tree.high));
    const pixels = middle1(first(rest).map((tree) => tree.tall));
    expect(height).toBeGreaterThan(0.5);
    expect(height).toBeLessThan(isMobile ? 2.1 : 1.75);
    expect(pixels).toBeGreaterThan(2);
    expect(pixels).toBeLessThan(isMobile ? 5 : 6.5);
    const all = await page.evaluate(() => placesMap3d.map.slugs.reduce((sum, slug) => sum + placesMap3d.map.woods(slug).length, 0));
    expect(all).toBeLessThan(isMobile ? 3000 : 5000);

    const spot = await page.evaluate(() => placesMap3d.map.spots().find(({ id }) => id === "lopping-hall"));
    await tapTown(page);
    const frames = [];
    for (let i = 0; i < 48; i += 1) {
      await page.clock.fastForward(17);
      frames.push(await wood());
    }
    // Each tree against its own height at rest, and how far all of them have drawn in by then, as the camera comes nearer: most of them stretch
    // well past that, those near the tap before those far from it.
    const heights = frames.map((now) => new Map(now.trees.map((tree) => [tree.from.join(), tree.high])));
    const share = (now, tree) => (now.get(tree.from.join()) || 0) / tree.high;
    const drawn = heights.map((now) => middle1(first(rest).map((tree) => share(now, tree))));
    const stretched = first(rest)
      .map((tree) => ({ far: Math.hypot(tree.at[0] - spot.at[0], tree.at[1] - spot.at[1]), way: heights.map((now, i) => share(now, tree) / drawn[i]) }))
      .map(({ far, way }) => ({ far, most: Math.max(...way), when: way.indexOf(Math.max(...way)) }))
      .sort((p, q) => p.far - q.far);
    const lively = stretched.filter((tree) => tree.most > 1.3);
    expect(lively.length, `of ${stretched.length}, by ${middle1(stretched.map((tree) => tree.most))}`).toBeGreaterThan(stretched.length * 0.6);
    const third = Math.floor(lively.length / 3);
    const when = (list) => list.reduce((sum, tree) => sum + tree.when, 0) / list.length;
    expect(when(lively.slice(-third))).toBeGreaterThan(when(lively.slice(0, third)) + 2);

    // On the way in, preserve the grove positions across the coarse-to-fine transition. The smaller crowns below the draw
    // threshold can disappear, so keep at least four fifths of the first trees while the town's other trees come up.
    let now = frames.at(-1);
    for (let i = 0; i < 200 && (now.moving || now.there < 1); i += 1) {
      await page.clock.fastForward(34);
      now = await wood();
      const positions = new Set(first(now).map((tree) => tree.from.join()));
      expect(first(rest).filter((tree) => positions.has(tree.from.join())).length, `at ${now.ppu.toFixed(1)} pixels to a unit`).toBeGreaterThanOrEqual(first(rest).length * 0.8);
    }
    expect(now.there).toBe(1);
    // A phone settles at about 8 CSS pixels per map unit, rather than the desktop's 18. The detail threshold
    // is a function of that scale, not the town transition. Bring both views to a comparable detail level.
    if (isMobile) {
      const { width, height } = page.viewportSize();
      const x = width / 2, y = height * 0.25;
      await fingers(page, along([[x - 35, y], [x + 35, y]], [[x - 90, y], [x + 90, y]], 8));
      await film(page, (at) => !at.moving, 200);
      now = await wood();
      expect(now.ppu).toBeGreaterThanOrEqual(17);
      expect(now.there).toBe(1);
      expect(now.moving).toBe(false);
      expect((await look(page)).mode).toBe("town:loughton");
    }
    expect(now.trees.length).toBeGreaterThan(rest.trees.length * 2);
    const others = middle1(now.trees.filter((tree) => !tree.first).map((tree) => tree.high));
    expect(middle1(first(now).map((tree) => tree.high)) / others).toBeLessThan(1.45);
    expect(errors).toEqual([]);
  });

  test("Back straight after a tap returns to the forest @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    const frames = await film(page, (at) => at.up === "loughton" && Object.values(at.there).some((there) => there < 0.6));
    await back(page);
    frames.push(...await film(page, onForest));
    await expectForest(page);
    expect(Object.values(frames.at(-1).there)).toEqual(Array(TOWNS).fill(1));
    expectNoCut(frames);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("Forward on the way back, and another town chosen after that, carry on from where the move is", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    const frames = await film(page, raised("loughton"));
    await back(page);
    frames.push(...await film(page, (at) => at.up === null && Object.values(at.there).filter((there) => there > 0.3).length > 3));
    await forward(page);
    frames.push(...await film(page, (at) => at.up === "loughton", 5));
    await page.clock.fastForward(FRAME);
    await back(page);
    await film(page, (at) => at.up === null, 5);
    await page.evaluate(() => chooseTown("epping"));
    const last = await film(page, raised("epping"));
    expectNoCut(frames);
    expectNoCut(last);
    await expectTownPage(page, "epping");
    expect(errors).toEqual([]);
  });

  test("from forest to town to its map and all the way back, one 3D map carries every move @desktop", async ({ page }) => {
    await smallWindow(page);
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    // The way in has tests of its own, frame by frame.
    await film(page, raised("loughton"), 90, 2 * FRAME);
    // It falls into the app's own map, which is there under it the whole way.
    await goTo(page, "/places/loughton/walks/");
    const down = await film(page, gone);
    const p = down.filter((at) => at.slug === "loughton" && !at.clear).map((at) => at.p);
    expect(p.length).toBeGreaterThan(4);
    p.slice(1).forEach((now, i) => expect(now, p.join()).toBeGreaterThan(p[i]));
    expect(down.slice(0, -1).every((at) => at.opacity === 1)).toBe(true);
    // Its buildings go with it.
    expect(down.filter((at) => at.slug === "loughton").at(-1).marks["lopping-hall"] || 0).toBeLessThan(0.1);
    await back(page);
    const up = await film(page, raised("loughton"));
    const rising = up.filter((at) => at.slug === "loughton").map((at) => at.p);
    expect(rising.length).toBeGreaterThan(4);
    rising.slice(1).forEach((now, i) => expect(now, rising.join()).toBeLessThan(rising[i]));
    await expectTownPage(page, "loughton");
    await back(page);
    const home = await film(page, onForest);
    expectNoCut(home);
    await expectForest(page);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  // The share of the clear part of the map that is one flat colour: 0 where every bit of it has something to see.
  const plain = async (page) => {
    const [left, top, right, bottom] = await page.evaluate(`(${clearPart})()`);
    const shot = await page.screenshot({ clip: { x: left, y: top, width: right - left, height: bottom - top } });
    return page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      let flat = 0;
      let all = 0;
      for (let y = 0; y < height - 16; y += 8) for (let x = 0; x < width - 16; x += 8) {
        const i = (y * width + x) * 4;
        const differs = [8, 16].some((d) => [i + d * 4, i + d * width * 4].some((j) => Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) > 9));
        all += 1;
        if (!differs) flat += 1;
      }
      return flat / all;
    }, shot.toString("base64"));
  };
  for (const [from, path, prepare] of [
    ["a town in 3D", "/places/loughton/", null],
    ["a town with its pins", "/places/loughton/nearby/", null],
    ["a town's map", "/places/loughton/nearby/", async (page) => { await goTo(page, "/places/loughton/walks/"); await film(page, gone); }],
    ["a place on the 2D map", "/places/loughton/nearby/", async (page) => { await goTo(page, "/places/loughton/walks/"); await film(page, gone); await goTo(page, "/find/st-john-the-baptist-ig10/"); await second(page); }],
    ["a place in the 3D town", "/places/loughton/", async (page) => { await goTo(page, "/find/st-john-the-baptist-ig10/"); await film(page, atPlace("loughton")); }],
  ]) {
    test(`Places comes back up out of ${from} at once: the camera pulls away and the towns spring up from the first frames, and no frame is left plain`, async ({ page }) => {
      const errors = await openMoving(page, path, { made: "forest" });
      if (prepare) await prepare(page);
      await startDrawing(page);
      await page.evaluate(() => navigateInApp("/places/"));
      const frames = [];
      const share = [];
      while (!frames.length || !onForest(frames.at(-1))) {
        await page.clock.fastForward(FRAME);
        frames.push(await look(page));
        // Every one of them until the camera is there, and then every third and the last: a picture takes longer than the frame that is in it.
        const { dist, room } = frames.at(-1);
        if (dist < room[1] * 0.98 || frames.length % 3 === 0 || onForest(frames.at(-1))) share.push(await plain(page));
        expect(frames.length).toBeLessThan(60);
      }
      expect(frames.every((at) => at.opacity === 1 && at.mode === "forest")).toBe(true);
      // Away in the second frame, and as good as there in 0.8 of a second.
      expect(frames[1].dist).toBeGreaterThan(frames[0].dist * 1.02);
      expect(frames[Math.ceil(900 / FRAME)].dist).toBeGreaterThan(frames.at(-1).dist * 0.98);
      // Everything within a fifth of a second, the nearest first, and past its size before it settles.
      const up = (id, from) => frames.findIndex((at) => (at.marks[id] || 0) > from);
      expect(up("church-buckhurst-hill", 0.3) * FRAME).toBeLessThan(200);
      expect(up("temple", 0.3) * FRAME).toBeLessThan(400);
      expect(up("temple", 0.3)).toBeGreaterThanOrEqual(up("church-buckhurst-hill", 0.3));
      expect(Math.max(...frames.map((at) => at.marks["church-buckhurst-hill"] || 0))).toBeGreaterThan(1.1);
      // The country round the whole forest is half of the picture, and it is never plainer than that on the way there.
      expect(Math.max(...share), share.map((now) => now.toFixed(2)).join()).toBeLessThan(0.55);
      expect(await sameMap(page)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test("a building opened from a town's Nearby tab is gone down to with no fade, its town's pins going at once, and Back brings them back as it lands", async ({ page }) => {
    await openMoving(page, "/places/loughton/nearby/");
    await settle(page);
    const link = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").link);
    const pins = () => page.evaluate(() => (placesMapPinned() ? placesMap3d.painted.filter(({ screenPt }) => (placesMapPinDrop(screenPt) || { alpha: 1 }).alpha > 0.5).length : 0));
    const before = await pins();
    expect(before).toBeGreaterThan(3);
    await goTo(page, link);
    const down = await film(page, atPlace("loughton"));
    expect(down.every((frame) => frame.opacity === 1 && frame.covering && frame.up === "loughton")).toBe(true);
    expect(await pins()).toBe(0);
    await back(page);
    const seen = [];
    for (let i = 0; i < 90 && !(seen.length && raised("loughton")(seen.at(-1).at)); i += 1) {
      await page.clock.fastForward(FRAME);
      seen.push({ at: await look(page), pins: await pins() });
    }
    expect(seen.every(({ at }) => at.opacity === 1 && at.up === "loughton")).toBe(true);
    // None until the camera has gone most of the way back, and all of them there soon after it has landed. The way is the
    // camera's: the bushes it passes may still be bouncing once it is there.
    const [from, to] = [down.at(-1).dist, seen.at(-1).at.dist];
    const early = seen.filter(({ at }) => (at.dist - from) / (to - from) < 0.8);
    expect(early.length).toBeGreaterThan(8);
    expect(early.every((one) => one.pins === 0), seen.map((one) => `${one.pins}:${Math.round(one.at.dist)}`).join()).toBe(true);
    await settle(page);
    expect(await pins()).toBe(before);
    expect(await sameMap(page)).toBe(true);
  });

  test("a town page opened by itself is the town's still picture first, with the page whole, and the live town comes in over it at rest", async ({ page }) => {
    await page.addInitScript(() => {
      window.__seen = [];
      const watch = () => {
        requestAnimationFrame(watch);
        if (typeof placesMap3d === "undefined" || !placesMap3d.map) return;
        const { p, up, slug, moving } = placesMap3d.map.state;
        const picture = document.querySelector(".places-map-still img");
        window.__seen.push({ mode: placesMapStage().dataset.mode || "hidden", picture: picture ? picture.src : null, p, up, slug, moving, title: els.inspectorTitle.textContent });
      };
      requestAnimationFrame(watch);
    });
    await open(page, "/places/loughton/", { engine: "real", motion: true });
    await settled(page, "/places/loughton/");
    const seen = await page.evaluate(() => window.__seen);
    const first = seen.findIndex((at) => at.mode === "town");
    // The page was whole, with that picture, before the live town was there.
    expect(first).toBeGreaterThan(0);
    expect(seen.slice(0, first).filter((at) => at.mode !== "still" || !/\/town-loughton-/.test(at.picture) || at.title !== "Loughton")).toEqual([]);
    // It is there as it stays: raised, with the picture under it as it comes, and never on its way out of the 2D map.
    const live = seen.slice(first);
    expect(live[0].picture).toMatch(/\/town-loughton-/);
    expect(live.filter((at) => at.mode !== "town" || at.up !== "loughton" || at.slug !== null || at.p !== live.at(-1).p)).toEqual([]);
    expect(live.at(-1).picture).toBeNull();
    // Nothing behind it.
    expect(await page.evaluate(() => placesMap3d.map.has("forest"))).toBe(false);
  });

  test("leaving the forest for Nearby fades to the 2D map already there, with the 3D camera going to meet it", async ({ page }) => {
    await openMoving(page, "/places/");
    const before = await look(page);
    await goTo(page, "/nearby");
    const frames = await film(page, (at) => gone(at) && at.scale !== before.scale);
    const fading = frames.filter((at) => at.opacity > 0 && at.opacity < 1);
    expect(fading.length).toBeGreaterThan(2);
    // The 2D map is seen in one place only: where it ends up.
    fading.forEach((at) => expect(at.scale / frames.at(-1).scale).toBeCloseTo(1, 2));
    // And the 3D camera comes down towards it all the way.
    fading.slice(1).forEach((at, i) => expect(at.dist).toBeLessThanOrEqual(fading[i].dist));
    expect(fading.at(-1).dist).toBeLessThan(before.dist / 2);
  });

  test("the trains of a raised town fade as they cross the edge of its land, and stop at the station where it begins", async ({ page }) => {
    await openMoving(page, "/places/epping/");
    let [seen, crossed] = [0, 0];
    for (let i = 0; i < 150; i += 1) {
      // The reader is still here, so the trains go on.
      if (i % 50 === 0) await page.keyboard.press("Shift");
      await page.clock.fastForward(100);
      const { carriages, ends, ppu, land } = await page.evaluate(() => placesMap3d.map.state);
      seen += carriages.length;
      expect(ends).toHaveLength(1);
      const [[gone, whole]] = ends;
      const long = Math.hypot(whole[0] - gone[0], whole[1] - gone[1]);
      const out = [(gone[0] - whole[0]) / long, (gone[1] - whole[1]) / long];
      for (const [x, y] of carriages) {
        const [past, over] = [gone, whole].map((end) => (x - end[0]) * out[0] + (y - end[1]) * out[1]);
        // One that is on its way over the edge goes as soon as all of it is past where its line is gone, half a carriage on.
        expect(past / ppu, `carriage at ${Math.round(x)},${Math.round(y)}`).toBeLessThan(3.2);
        if (within([x, y], land[0])) continue;
        crossed += 1;
        // Off the land it is only past the edge that its line crosses, to the pixel, where it fades as it goes: never short of it, nor off to one side.
        expect(over, `carriage at ${Math.round(x)},${Math.round(y)} is past the edge`).toBeGreaterThan(-1);
        expect(Math.abs((x - whole[0]) * out[1] - (y - whole[1]) * out[0]) / ppu, `carriage at ${Math.round(x)},${Math.round(y)} is on the line's way`).toBeLessThan(1.5);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(crossed).toBeGreaterThan(0);
  });

  test("a neighbour opened from a raised town rises as that one drops, or has its picture there until its land is made, with never the 2D map between", async ({ page }) => {
    await openMoving(page, "/places/loughton/", { made: "town:epping" });
    await page.evaluate(() => chooseTown("epping"));
    const frames = await film(page, raised("epping"));
    expect(frames.some((at) => at.there.loughton > 0 && at.there.loughton < 1 && at.there.epping > 0)).toBe(true);
    expect(frames.every((at) => at.opacity === 1), frames.map((at) => at.opacity).join()).toBe(true);
    expect(frames.at(-1).there.loughton).toBe(0);
    await expectTownPage(page, "epping");
    await page.evaluate(() => chooseTown("chingford"));
    const seen = [];
    for (let i = 0; i < 90 && !(seen.at(-1)?.mode === "town:chingford" && !seen.at(-1).picture); i += 1) {
      await page.clock.fastForward(FRAME);
      seen.push(await page.evaluate(() => ({ covers: placesMapCovering(), mode: placesMap3d.mode, picture: /town-([a-z-]+)-(?:phone|wide)/.exec([...document.querySelectorAll(".places-map-still img")].at(-1)?.src || "")?.[1] || null })));
    }
    expect(seen.every((at) => at.covers), JSON.stringify(seen)).toBe(true);
    expect(seen[0]).toMatchObject({ mode: "hidden", picture: "chingford" });
    await page.clock.resume();
    await settled(page, "/places/chingford/");
    await expectTownPage(page, "chingford");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    expect(await sameMap(page)).toBe(true);
  });

  test("from one town's Nearby tab to the next's the towns change places in every frame, and the pins are the new town's", async ({ page }) => {
    await openMoving(page, "/places/loughton/nearby/", { made: "town:epping" });
    await goTo(page, "/places/epping/nearby/");
    const changed = (at) => at.mode === "town:epping" && at.up === "epping" && at.there.epping === 1 && at.there.loughton === 0 && at.high.loughton < 0;
    const frames = await film(page, changed, 120, 17);
    expect(frames.every((at) => at.opacity === 1)).toBe(true);
    frames.slice(1).forEach((now, i) => expect(now.frames, frames.map((at) => at.frames).join()).toBeGreaterThan(frames[i].frames));
    // Its painted pubs come up once it stands.
    await rest(page, raised("epping"));
    await settle(page);
    const pins = await pinsOf(page);
    expectOnTheirPlaces(pins);
    expect(places(pins) + await standingFor(page, SCOPE)).toBe(await page.evaluate(() => townScopePlaces(townCategoryScope()).length));
    expect(await page.evaluate(() => placesMap3d.painted.flatMap(({ items }) => items).every((item) => pointInTown(loadedTownBySlug("epping"), item.longitude, item.latitude)))).toBe(true);
  });

  test("a phone that cannot keep up draws less finely, from the end of the move it struggled with", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    // Each frame takes it 40 ms while there is anything to draw, and its display's own 17 when there is not.
    const frames = await film(page, raised("loughton"), 120, 40);
    expect(frames.slice(0, -1).every((at) => at.fine === 0)).toBe(true);
    const after = await film(page, (at) => at.fine > 0, 20, 17);
    expect(after.at(-1).fine).toBe(1);
  });

  test("a phone in Low Power Mode, which shows 30 frames a second of anything, keeps its quality", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, raised("loughton"), 120, 33);
    for (let i = 0; i < 20; i += 1) await page.clock.fastForward(33);
    expect((await look(page)).fine).toBe(0);
  });

  test("live buses keep going however long nothing is touched, while their tab is in view, and the rest of the map still sleeps", async ({ page, isMobile }) => {
    await openMoving(page, "/places/");
    const frames = async (n) => { for (let i = 0; i < n; i += 1) await page.clock.fastForward(100); };
    const places = () => page.evaluate(() => placesMap3d.map.state.buses);
    const trains = () => page.evaluate(() => placesMap3d.map.state.carriages);
    // Longer than the two minutes after which the map sleeps, with no word from TfL: are the buses still going after it?
    const movesAfterAWhile = async (what = places) => {
      await page.clock.fastForward(130000);
      await frames(10);
      const was = await what();
      await frames(30);
      return JSON.stringify(await what()) !== JSON.stringify(was);
    };
    // Live arrivals, due far enough off that they are still on their way at the end.
    await page.evaluate(() => placesMap3d.map.buses(["150042005002", "150042005006", "150042005010", "150042006003"].map((stop, i) => ({ id: `LX${i}`, line: "20", stop, seconds: 300, way: 0 }))));
    await frames(10);
    expect(await movesAfterAWhile(), "with no bus picked").toBe(true);
    expect(await movesAfterAWhile(trains), "the made-up trains, asleep").toBe(false);
    // A touch wakes it.
    await page.keyboard.press("Shift");
    await frames(10);
    const spot = await page.evaluate(() => {
      const { buses, names } = placesMap3d.map.state;
      const named = ([x, y]) => names.some(({ box }) => box && x > box[0] - 8 && x < box[0] + box[2] + 8 && y > box[1] - 8 && y < box[1] + box[3] + 8);
      return buses.map(([x, y]) => [x, y - 2]).find((at) => !named(at) && document.elementFromPoint(...at)?.matches(".places-map-3d-scene") && placesMap3d.map.hit(...at)?.kind === "bus") || null;
    });
    expect(spot).not.toBeNull();
    await (isMobile ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
    await frames(10);
    expect(await page.evaluate(() => placesMap3d.map.state.picked)).toMatch(/^20:LX/);
    expect(await movesAfterAWhile(), "with a bus picked").toBe(true);
    expect(await movesAfterAWhile(trains), "the trains, while a bus is watched").toBe(true);
    await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
    expect(await movesAfterAWhile(), "with its tab out of view").toBe(false);
  });

  test("a phone that draws only a few frames a second moves a live bus as fast as a quick one", async ({ page }) => {
    await openMoving(page, "/places/");
    await page.evaluate(() => {
      const stop = placesMap3d.map.busStops("20", ["150042005006"], 0).filter((other) => other.at).at(-1);
      placesMap3d.map.buses([{ id: "LX1", line: "20", stop: stop.stop, seconds: stop.d / 0.09, way: 0 }]);
    });
    const reached = () => page.evaluate(() => placesMap3d.map.busReached("20:LX1"));
    await page.clock.fastForward(1000);
    const was = await reached();
    // Twenty seconds at four frames a second: about 18 km an hour is 0.9 of a map unit in that time.
    for (let i = 0; i < 80; i += 1) await page.clock.fastForward(250);
    expect((await reached()) - was).toBeGreaterThan(0.8);
  });

  test("a forest that is let go of glides to a stop in every frame the display has", async ({ page }) => {
    await openMoving(page, "/places/");
    await comeIn(page, [180, 300]);
    await film(page, (at) => !at.moving);
    await page.mouse.move(60, 300);
    await page.mouse.down();
    for (const x of [90, 120, 150, 180]) {
      await page.mouse.move(x, 300);
      await page.clock.fastForward(17);
    }
    await page.mouse.up();
    const frames = [];
    for (let i = 0; i < 20; i += 1) {
      await page.clock.fastForward(17);
      frames.push((await look(page)).frames);
    }
    frames.slice(1).forEach((now, i) => expect(now, frames.join()).toBeGreaterThan(frames[i]));
  });

  test("the forest stops under a panel pulled right up, and goes on when it comes down", async ({ page }) => {
    await openMoving(page, "/places/");
    const drag = async (to) => {
      const { y } = await page.locator("#inspector").boundingBox();
      await page.mouse.move(195, y + 12);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) await page.mouse.move(195, y + 12 + ((to - y - 12) * i) / 8);
      await page.mouse.up();
    };
    // Within a third of a second.
    const drawing = async () => {
      const { frames } = await look(page);
      for (let i = 0; i < 20; i += 1) await page.clock.fastForward(17);
      return (await look(page)).frames > frames;
    };
    expect(await drawing()).toBe(true);
    await drag(30);
    // The panel is measured within half a second, and then the picture goes along with it, which takes longer the more of it is covered.
    for (let i = 0; i < 10; i += 1) await page.clock.fastForward(FRAME);
    await film(page, (at) => !at.moving, 200);
    for (let i = 0; i < 10; i += 1) await page.clock.fastForward(FRAME);
    expect(await drawing()).toBe(false);
    await drag(400);
    expect(await drawing()).toBe(true);
  });

  test("at rest a raised town draws half the display's frames, with pins on it or not, and its pins are not painted again for them", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    // A third of a second of a 60 a second display.
    const drawn = async () => {
      const before = (await look(page)).frames;
      for (let i = 0; i < 20; i += 1) await page.clock.fastForward(1000 / 60);
      return (await look(page)).frames - before;
    };
    await page.clock.fastForward(5000);
    const standing = await drawn();
    expect(standing).toBeGreaterThanOrEqual(8);
    expect(standing).toBeLessThanOrEqual(12);
    await goTo(page, "/places/loughton/nearby/");
    // Its painted buildings hop once as they are chosen.
    for (let i = 0; i < 60; i += 1) await page.clock.fastForward(FRAME);
    await page.evaluate(() => {
      window.__paints = 0;
      const was = drawRaisedTownPins;
      window.drawRaisedTownPins = (...args) => { window.__paints += 1; return was(...args); };
    });
    const withPins = await drawn();
    expect(withPins).toBeGreaterThanOrEqual(8);
    expect(withPins).toBeLessThanOrEqual(12);
    expect(await page.evaluate(() => window.__paints)).toBeLessThan(3);
  });

  for (const [where, path] of [["the forest", "/places/"], ["a raised town", "/places/loughton/"], ["a raised town with its pins", "/places/loughton/nearby/"]]) {
    test(`cows that arrive after ${where} is up take the places of the ones drawn before them, with nothing made again`, async ({ page }) => {
      await openMoving(page, path);
      const { mode } = await look(page);
      const real = (at) => at.herds.filter((count) => count > 0).length;
      const there = real(await look(page));
      expect(there).toBeGreaterThan(0);
      await page.evaluate(() => { window.__cows = state.cows; state.cows = []; requestDraw(); });
      await film(page, (at) => real(at) === 0, 200);
      await page.evaluate(() => { state.cows = window.__cows; requestDraw(); });
      const frames = await film(page, (at) => real(at) === there, 200);
      expect(frames.every((at) => at.opacity === 1 && at.mode === mode)).toBe(true);
      expect(await sameMap(page)).toBe(true);
    });
  }

  for (const [what, path] of [["the forest", "/places/"], ["a raised town", "/places/loughton/"]]) {
    test(`a panel that opens or closes takes ${what} with it, with no jump`, async ({ page }) => {
      await openMoving(page, path);
      // A raised town on a phone stands from the top of the map whatever the panel does, so it is the foot of its land that shows it moving.
      const place = () => page.evaluate((town) => {
        if (!town) return placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at;
        const land = placesMap3d.map.state.land.flat();
        return [Math.max(...land.map((at) => at[0])), Math.max(...land.map((at) => at[1]))];
      }, path !== "/places/");
      const small = await page.evaluate(() => els.inspector.classList.contains("minimized"));
      for (const minimized of [!small, small]) {
        const steps = [await place()];
        await page.evaluate((wanted) => setInspectorMinimized(wanted), minimized);
        // The panel makes its own way there in real time.
        await page.waitForFunction(() => !els.inspector.getAnimations().some((animation) => animation.playState === "running"));
        for (let i = 0; i < 90; i += 1) {
          await page.clock.fastForward(17);
          steps.push(await place());
        }
        const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        const whole = far(steps[0], steps.at(-1));
        expect(whole, `minimized: ${minimized}`).toBeGreaterThan(20);
        expect(Math.max(...steps.slice(1).map((at, i) => far(at, steps[i]))), `minimized: ${minimized}, of ${whole}`).toBeLessThan(whole * 0.25);
      }
    });
  }

  test("a forest come back to after a while on a town's map gets its sharp ground little by little", async ({ page }) => {
    await openMoving(page, "/places/");
    expect((await look(page)).sharp).toBe(1);
    await tapTown(page);
    await film(page, raised("loughton"));
    await goTo(page, "/places/loughton/walks/");
    await film(page, gone);
    // Long enough for it to have been let go of.
    await page.clock.fastForward(16000);
    await back(page);
    await film(page, raised("loughton"));
    await back(page);
    const frames = await film(page, (at) => onForest(at) && at.sharp === 1, 400);
    expect(frames.filter((at) => at.up === null && at.sharp > 0 && at.sharp < 1).length).toBeGreaterThan(3);
  });
});

// Two pixels to a CSS pixel, so there is a finer picture to step down from. That is slow to draw in software, so the screen is small.
test.describe("The 3D Places map from close to on a sharp display", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 390, height: 600 } });

  // The large pictures it asks for, in order.
  const largeOnes = (page) => {
    const asked = [];
    page.on("request", (request) => { const picture = /\/data\/places-map\/close\/([a-z-]+)\.webp/.exec(request.url()); if (picture) asked.push(picture[1]); });
    return asked;
  };
  const restsWithin = (page, dist) => page.waitForFunction((most) => { const { state } = placesMap3d.map; return state.dist < most && !state.moving && state.detailed; }, dist);

  test("a town's own trees and buildings are drawn no larger than their pictures however near it is seen, so no larger one is fetched, and the painted fronts of its streets are, once, when it is come close to", async ({ page }) => {
    const asked = largeOnes(page);
    await openMoving(page, "/places/");
    expect(asked).toEqual([]);
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, at, 20);
    await film(page, (now) => !now.moving, 200, 17);
    await page.clock.resume();
    await restsWithin(page, 30);
    expect(await page.evaluate(() => placesMap3d.map.state.streets.find((town) => town.slug === "loughton").there)).toBeCloseTo(1);
    // The houses are tall enough for doors and windows here, and those are all that is fetched, however near it is seen.
    await expect.poll(() => asked).toEqual(["fronts"]);
    await comeIn(page, at, 6);
    await restsWithin(page, 10);
    expect(asked).toEqual(["fronts"]);
  });

  test("the few trees that a town has where its own cannot be fetched have their large picture once it rests right by them, and a building that is drawn no larger than its own does not", async ({ page }) => {
    const asked = largeOnes(page);
    await page.route("**/places-map/towns/*.bin", (route) => route.abort());
    await openMoving(page, "/places/");
    expect(asked).toEqual([]);
    const { at } = (await spotsOf(page))["lopping-hall"];
    await comeIn(page, at, 18);
    await film(page, (now) => !now.moving, 200, 17);
    await page.clock.resume();
    await restsWithin(page, 30);
    expect(asked).toEqual([]);
    await comeIn(page, at, 6);
    await restsWithin(page, 10);
    expect(asked).toEqual(["trees"]);
  });
});

test.describe("The 3D Places map, moving on a sharp display", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 390, height: 600 } });

  test("the step to a plainer picture leaves the forest and the names on it in every frame", async ({ page }) => {
    // What a canvas holds is thrown away once it has been shown, unless it is asked for like this.
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function context(kind, options) { return getContext.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options); };
    });
    await openMoving(page, "/places/", { drawn: true });
    // Turned by the open country beside it, so that no town is pointed at, at 60 ms a frame.
    await page.mouse.move(12, 120);
    await page.mouse.down();
    for (let i = 0; i < 16; i += 1) {
      await page.mouse.move(12 + i * 4, 120);
      await page.clock.fastForward(60);
    }
    await page.mouse.up();
    await film(page, (at) => !at.moving, 120, 60);
    const painted = () => page.evaluate(() => {
      const share = (canvas) => {
        const small = Object.assign(document.createElement("canvas"), { width: 100, height: 100 });
        const context = small.getContext("2d");
        context.drawImage(canvas, 0, 0, 100, 100);
        const { data } = context.getImageData(0, 0, 100, 100);
        let filled = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) filled += 1;
        return filled;
      };
      const scene = document.querySelector(".places-map-3d-scene");
      return { fine: placesMap3d.map.state.fine, width: scene.width, scene: share(scene), names: share(document.querySelector(".places-map-3d-names")) };
    });
    // The names come back once the forest is still.
    const before = await painted();
    expect(before.fine).toBe(0);
    expect(before.names).toBeGreaterThan(0);
    const seen = [];
    for (let i = 0; i < 20; i += 1) {
      await page.clock.fastForward(17);
      seen.push(await painted());
    }
    expect(seen.at(-1).fine).toBe(1);
    expect(seen.at(-1).width).toBeLessThan(before.width);
    expect(seen.filter((at) => at.scene < 9000 || at.names === 0)).toEqual([]);
  });
});

// What stands in for the 3D forest until it is there: a still picture of it, never the 2D towns map.
test.describe("The 3D Places map's still picture", () => {
  test.use({ deviceScaleFactor: 1 });
  const PLACE = "/find/st-john-the-baptist-ig10/";
  // Counts, from the page's very first frame, those of /places/ in which the 2D towns map can be seen.
  const watch = (page) => page.addInitScript(() => {
    window.__towns2d = 0;
    // Every move of the still picture, also one that is over before a busy machine has looked.
    window.__moves = [];
    const { animate } = Element.prototype;
    Element.prototype.animate = function noted(...what) { const move = animate.apply(this, what); if (this.closest(".places-map-still")) window.__moves.push(move); return move; };
    let holds = "";
    const solid = (el) => Boolean(el) && Number(getComputedStyle(el).opacity) > 0.99 && getComputedStyle(el).visibility === "visible";
    const each = () => {
      requestAnimationFrame(each);
      if (typeof placesMap3d === "undefined" || typeof state === "undefined") return;
      if (!window.__watched) {
        window.__watched = true;
        const drew = window.placesMapDrew;
        window.placesMapDrew = () => { if (placesMap3d.forced || !placesMapCovering()) holds = state.townChoosing && !state.selected ? "towns" : "other"; drew(); };
      }
      const covered = solid(document.querySelector(".places-map-still")) || Boolean(placesMap3d.map && placesMap3d.map.covering && solid(document.querySelector(".places-map-3d-scene")));
      if (window.location.pathname === "/places/" && holds === "towns" && !covered) window.__towns2d += 1;
    };
    requestAnimationFrame(each);
  });
  const towns2d = (page) => page.evaluate(() => window.__towns2d);
  const picture = (page) => page.locator(".places-map-still");
  // Which it is: "land", flat and from straight above, or "forest", with every town standing.
  // One that comes over another is on top of it until it has covered it.
  const shows = (page) => picture(page).last().locator("img").evaluate((img) => /still\/([a-z]+)-/.exec(img.src)[1]);
  // The real engine, on its way until `arrive`.
  async function openWaiting(page, path, { motion = true } = {}) {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let arrive;
    const held = new Promise((done) => { arrive = done; });
    await page.route(ENGINE, async (route) => { await held; await route.continue(); });
    await watch(page);
    await open(page, path, { engine: "real", motion, until: "domcontentloaded" });
    return { errors, arrive };
  }
  // How long the move that is on takes, and how much nearer it begins.
  const way = (page) => page.evaluate(() => {
    // Not the trees and the light that wait on it: they go on until the 3D map comes.
    const still = [...document.querySelectorAll(".places-map-still")].at(-1);
    const moves = [...new Set([...window.__moves.filter((move) => still.contains(move.effect.target)), ...still.getAnimations({ subtree: true })])].filter((move) => !move.effect.target.closest(".places-map-waking"));
    const from = moves.map((move) => /scale\(([\d.]+)\)/.exec(move.effect.getKeyframes()[0].transform || "")).find(Boolean);
    return { ms: Math.max(0, ...moves.map((move) => move.effect.getComputedTiming().endTime)), from: from ? Number(from[1]) : 1 };
  });
  const theForest = async (page) => {
    await settled(page, "/places/");
    await expect(picture(page)).toHaveCount(0);
  };
  const allOf = (page) => page.waitForFunction(() => placesMap3d.map && placesMap3d.map.has("forest"));

  // What the next tests count, shown to count: without the 3D map the 2D towns map is what is seen.
  test("without the 3D map the 2D towns map is seen, and is counted", async ({ page }) => {
    await watch(page);
    await open(page, "/places/", { engine: "broken", motion: true });
    await expect.poll(() => towns2d(page)).toBeGreaterThan(0);
  });

  test("on a first visit it is there from the start, a tap on it opens the town, and the 2D towns map never shows", async ({ page }) => {
    const { errors, arrive } = await openWaiting(page, "/places/");
    await expect(picture(page)).toBeVisible();
    expect(await shows(page)).toBe("land");
    await expect.poll(() => picture(page).locator("img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    const at = await page.evaluate(() => placesMapStillTown(placesMap3d.still, "epping"));
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(/\/places\/epping\/$/);
    // The picture of that town comes over it, and on the way back that of the forest, with every town standing.
    const over = picture(page).last().locator("img");
    await expect(over).toHaveAttribute("src", /\/town-epping-/);
    await goTo(page, "/places/");
    await expect(over).toHaveAttribute("src", /\/forest-/);
    await expect(over).toBeVisible();
    arrive();
    await theForest(page);
    // It was in use before the 3D map came, which is simply there then.
    expect(await page.evaluate(() => placesMap3d.map.state.opening)).toBeNull();
    expect(await towns2d(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  // The forest waking up: what is over that picture while the 3D map is on its way.
  const clumps = (page) => page.locator(".places-map-clump");
  const words = (page) => page.locator("#placesMapStage").getByRole("status");
  const solidly = (locator) => locator.evaluate((el) => Number(getComputedStyle(el).opacity));
  const arrived = (page) => page.locator(".map-wait-bar").evaluate((bar) => new DOMMatrix(getComputedStyle(bar, "::before").transform).a);

  test("while the 3D map is on its way trees come up where its towns will and a pill says so, with how much has arrived, and all of that goes as the towns spring up @desktop", async ({ page }) => {
    const { errors, arrive } = await openWaiting(page, "/places/");
    await expect(clumps(page)).toHaveCount(TOWNS);
    // Each stands on the middle of a town.
    const off = await page.evaluate(() => {
      const box = placesMapStage().getBoundingClientRect();
      const feet = [...document.querySelectorAll(".places-map-clump")].map((el) => ({ x: el.offsetLeft + placesMap3d.still.x + el.offsetWidth / 2, y: el.offsetTop + placesMap3d.still.y + el.offsetHeight * 0.88 }));
      return loadedTowns().map(({ slug }) => { const at = placesMapStillTown(placesMap3d.still, slug); return Math.min(...feet.map((foot) => Math.hypot(foot.x - at.x, foot.y - at.y))) / box.height; });
    });
    expect(Math.max(...off)).toBeLessThan(0.01);
    await expect(words(page)).toHaveText("Growing the forest");
    await expect.poll(() => solidly(words(page))).toBe(1);
    // Clear of the sheet or the panel.
    const [pillBox, panel] = [await words(page).boundingBox(), await page.locator("#inspector").boundingBox()];
    expect(pillBox.y + pillBox.height < panel.y || pillBox.x + pillBox.width < panel.x).toBe(true);
    // The pictures have arrived and the script has not.
    await expect.poll(() => arrived(page)).toBeGreaterThan(0.55);
    expect(await arrived(page)).toBeLessThan(0.8);
    arrive();
    await theForest(page);
    await expect(clumps(page)).toHaveCount(0);
    await expect(words(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("on a slow connection the words say so and point to the list, which works meanwhile, and a town that is opened from it has its own words until it is there", async ({ page }) => {
    await page.clock.install();
    const { errors, arrive } = await openWaiting(page, "/places/");
    await expect(words(page)).toHaveText("Growing the forest");
    await page.clock.fastForward(8000);
    await expect(words(page)).toHaveText("Slow signal, but it's growing. The list of places is ready");
    await placesList(page);
    await page.locator("[data-forest-panel]").getByText("Epping", { exact: true }).click();
    await expect(page).toHaveURL(/\/places\/epping\/$/);
    // The town is there as a picture, and nothing is said of the forest any more. Only a town that takes seconds more says so.
    await expect(picture(page)).toHaveCount(1);
    await expect(picture(page).locator("img")).toHaveAttribute("src", /\/town-epping-/);
    await expect(words(page).filter({ hasText: /forest|signal/ })).toHaveCount(0);
    await page.clock.fastForward(3000);
    await expect(words(page)).toHaveText("Growing Epping");
    await expect.poll(() => solidly(words(page))).toBe(1);
    // And not a word is left once the town itself is there.
    arrive();
    await settled(page, "/places/epping/");
    await expect(picture(page)).toHaveCount(0);
    await expect(words(page)).toHaveCount(0);
    await page.clock.fastForward(20000);
    await expect(words(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("with reduced motion only the words are there: no trees that move and no light", async ({ page }) => {
    const { errors } = await openWaiting(page, "/places/", { motion: false });
    await expect(words(page)).toHaveText("Growing the forest");
    await expect(page.locator(".places-map-waking")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a few seconds after another screen has opened, what Places begins on is fetched ahead, and not again when it is opened", async ({ page }) => {
    const asked = [];
    // The connection is a good one, whatever the browser makes of the answers of a busy machine.
    await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", saveData: false, addEventListener() {} } }));
    page.on("request", (request) => { const hit = /\/data\/places-map\/((?:ground|still)\/[\w-]+|trees|cows)\.webp/.exec(request.url()); if (hit) asked.push(hit[1]); });
    await page.clock.install();
    await watch(page);
    await open(page, "/nearby", { engine: "real", motion: true });
    expect(asked).toEqual([]);
    await expect.poll(async () => { await page.clock.fastForward(5000); return asked.length; }, { timeout: 30000 }).toBeGreaterThanOrEqual(4);
    await expect.poll(() => page.evaluate(() => placesMap3d.here), { timeout: 15000 }).toBeGreaterThan(0.5);
    await goTo(page, "/places/");
    await theForest(page);
    for (const name of ["ground/phone", "trees", "cows"]) expect(asked.filter((is) => is === name), name).toHaveLength(1);
  });

  for (const [from, path, on] of [["a town's page", "/places/loughton/", null], ["a town's Nearby tab", "/places/loughton/nearby/", null], ["a place", PLACE, null], ["Nearby", "/nearby", 1]]) {
    test(`straight after ${from} was opened by a link, Places is there at once and the 2D towns map never shows`, async ({ page }) => {
      const { errors, arrive } = await openWaiting(page, path);
      await goTo(page, "/places/");
      await expect(picture(page).last()).toBeVisible();
      const { ms, from: near } = await way(page);
      expect(ms).toBeLessThanOrEqual(800);
      // Only a reader who starts at Places, or comes from no town, sees the towns grow.
      expect(await shows(page)).toBe(on ? "land" : "forest");
      // Out of the town, or the place in it, that was there; Nearby is wherever the reader is.
      if (on) expect(near).toBe(on);
      else expect(near).toBeGreaterThan(1.3);
      arrive();
      await theForest(page);
      expect(await towns2d(page)).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  test("the 3D map is kept for minutes, small and still, and after it has gone Places is there at once all the same", async ({ page }) => {
    await watch(page);
    const errors = await openMoving(page, "/places/loughton/nearby/", { made: "forest" });
    // The walks are lines on the 2D map, which is alone there.
    const flat = "/places/loughton/walks/";
    await goTo(page, flat);
    await film(page, gone);
    // The map's own two, and not the small painted names on the buttons to the next towns.
    const canvas = () => page.evaluate(() => [...document.querySelectorAll("#placesMapStage > canvas")].map(({ width, height }) => width * height));
    await page.clock.fastForward(16000);
    expect(await canvas()).toEqual([1, 1]);
    const { frames } = await look(page);
    await page.clock.fastForward(60000);
    expect((await look(page)).frames).toBe(frames);
    // Come back to now, it is the same map, whole again in the first frame.
    await goTo(page, "/places/");
    await page.clock.fastForward(FRAME);
    expect(await look(page)).toMatchObject({ mode: "forest", opacity: 1, covering: true });
    expect(Math.min(...(await canvas()))).toBeGreaterThan(100000);
    await film(page, onForest);
    expect(await sameMap(page)).toBe(true);
    await goTo(page, flat);
    await film(page, gone);
    await page.clock.fastForward("11:00");
    expect(await page.evaluate(() => placesMap3d.map)).toBeNull();
    await goTo(page, "/places/");
    await expect(picture(page)).toBeVisible();
    expect((await way(page)).ms).toBeLessThanOrEqual(800);
    await page.clock.resume();
    await theForest(page);
    expect(await towns2d(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("Back within a second of a town being opened, over and over, never shows the 2D towns map", async ({ page }) => {
    const { errors, arrive } = await openWaiting(page, "/places/");
    for (const wait of [30, 250, 700]) {
      await page.evaluate(() => chooseTown("loughton"));
      await page.waitForTimeout(wait);
      await back(page);
      await expect(picture(page)).toHaveCount(1);
      if (wait === 250) arrive();
    }
    await theForest(page);
    expect(await towns2d(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  const lose = (page) => page.evaluate(() => { document.querySelector(".places-map-3d-scene").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext(); });
  const seen = (page, is) => page.evaluate((visibility) => {
    Object.defineProperty(document, "visibilityState", { value: visibility, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, is);
  test("a phone that takes the 3D picture away in the background, again and again, comes back to the forest", async ({ page }) => {
    await watch(page);
    await openReal(page, "/places/");
    for (let i = 0; i < 3; i += 1) {
      await remember(page);
      await seen(page, "hidden");
      // Under the 3D map already, before the phone takes that.
      await expect(picture(page)).toHaveCount(1);
      await lose(page);
      await seen(page, "visible");
      await expect(picture(page)).toBeVisible();
      await page.waitForFunction(() => placesMap3d.map && placesMap3d.map !== window.__sameMap);
      await theForest(page);
    }
    // Away for a moment and nothing taken: it is the same map, and the picture under it goes.
    await remember(page);
    await seen(page, "hidden");
    await seen(page, "visible");
    await expect(picture(page)).toHaveCount(0, { timeout: 8000 });
    expect(await sameMap(page)).toBe(true);
    expect(await towns2d(page)).toBe(0);
  });

  test("a device that loses the 3D picture twice in a row while it is looked at keeps the 2D towns map", async ({ page }) => {
    await openReal(page, "/places/");
    await lose(page);
    await expect(picture(page)).toBeVisible();
    await page.waitForFunction(() => placesMap3d.map);
    await theForest(page);
    await lose(page);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(picture(page)).toHaveCount(0);
    expect(await page.evaluate(() => placesMapCovering())).toBe(false);
  });

  test("with reduced motion it is simply there, and so is the town after it", async ({ page }) => {
    const { arrive } = await openWaiting(page, "/places/loughton/", { motion: false });
    await goTo(page, "/places/");
    await expect(picture(page)).toBeVisible();
    expect(await shows(page)).toBe("forest");
    expect((await way(page)).ms).toBe(0);
    await page.evaluate(() => chooseTown("epping"));
    await expect(picture(page)).toHaveCount(1);
    await expect(picture(page).locator("img")).toHaveAttribute("src", /\/town-epping-/);
    await expect(picture(page)).toHaveClass(/is-up/);
    expect((await way(page)).ms).toBe(0);
    arrive();
    await settled(page, "/places/epping/");
    await expect(picture(page)).toHaveCount(0);
    await goTo(page, "/places/");
    await theForest(page);
    expect(await towns2d(page)).toBe(0);
  });

  for (const [device, options] of [["a phone", { viewport: { width: 390, height: 844 } }], ["a small phone", { viewport: { width: 375, height: 667 } }], ["a tablet", { viewport: { width: 820, height: 1180 } }], ["a computer", { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false }]]) {
    test.describe(device, () => {
      test.use(options);
      test(`the 3D map comes in exactly over it on ${device}, in every town`, async ({ page }) => {
        const { arrive } = await openWaiting(page, "/places/", { motion: false });
        const still = await page.evaluate(() => loadedTowns().map((town) => placesMapStillTown(placesMap3d.still, town.slug)));
        arrive();
        await theForest(page);
        const live = await page.evaluate(() => placesMap3d.map.lies(loadedTowns().map(({ bounds: [w, s, e, n] }) => [(w + e) / 2, (s + n) / 2])).at);
        expect(still).toHaveLength(TOWNS);
        // As good as nothing: a tablet's picture is the largest.
        const least = Math.max(4, page.viewportSize().height * 0.005);
        still.forEach((at, i) => expect(apart([at.x, at.y], live[i]), `town ${i}`).toBeLessThan(least));
      });

      test(`the opening begins exactly where the flat land before it lies on ${device}, and that is the only still picture downloaded`, async ({ page }) => {
        const asked = new Set();
        page.on("request", (request) => { if (request.url().includes("/places-map/still/")) asked.add(new URL(request.url()).pathname.split("/").at(-1).split("-")[0]); });
        const { arrive } = await openWaiting(page, "/places/");
        await expect(picture(page)).toBeVisible();
        const still = await page.evaluate(() => loadedTowns().map((town) => placesMapStillTown(placesMap3d.still, town.slug)));
        // The first frame of the live map, while it is still coming in over the picture.
        await page.evaluate(() => {
          const middles = loadedTowns().map(({ bounds: [w, s, e, n] }) => [(w + e) / 2, (s + n) / 2]);
          const look = new MutationObserver(() => {
            if (!placesMap3d.map || placesMap3d.mode !== "forest") return;
            look.disconnect();
            window.__first = { opening: placesMap3d.map.state.opening, at: placesMap3d.map.lies(middles).at, under: Boolean(placesMap3d.still) };
          });
          look.observe(placesMapStage(), { attributes: true });
        });
        arrive();
        const first = await (await page.waitForFunction(() => window.__first)).jsonValue();
        expect([first.opening, first.under]).toEqual([0, true]);
        expect(still).toHaveLength(TOWNS);
        still.forEach((at, i) => expect(apart([at.x, at.y], first.at[i]), `town ${i}`).toBeLessThan(2));
        await theForest(page);
        expect([...asked]).toEqual(["land"]);
      });
    });
  }

  test("Settings retains the forest, but Search over Places uses the flat map of its actual results @desktop", async ({ page }) => {
    await watch(page);
    await openReal(page, "/places/");
    await remember(page);
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    expect(await towns2d(page)).toBe(0);
    await page.locator("#searchToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Search");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.locator("#mapSearchInput").fill("gunmakers");
    await expect(page.locator("#mapSearchResults li").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => [...activeIconLookup().landmark].map((item) => item.name))).toContain("Gunmakers Arms");
    expect(await page.evaluate(() => placesMapCovering())).toBe(false);
    expect(await sameMap(page)).toBe(true);
  });
});

// A category, or some of the filters, on a town: the raised town stays and has the app's own pins of those places on it.
// What is painted there: each pin or group, where its tip is, where the engine has that place now, and whether there is a face
// over that spot on the canvas that the pins are drawn on.
const PINS = `(() => {
  const dpr = pixelRatio();
  const paper = els.overlayCanvas.getContext("2d");
  const [left, top, right, bottom] = (${clearPart})();
  return placesMap3d.painted.map(({ items, screenPt, worldPt }) => {
    const at = [screenPt.x / dpr, screenPt.y / dpr];
    const of = items.find((item) => item.point === worldPt);
    const face = [at[0], at[1] - 25];
    const seen = face[0] > left && face[0] < right && face[1] > top && at[1] < bottom;
    // The pixel that a point is in: rounded up, one in the last half pixel of the screen would be read beside it, where there is nothing.
    // For a finger: with the pill that leads back not beside it.
    const free = seen && [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].every(([x, y]) => document.elementFromPoint(face[0] + x, face[1] + y)?.matches(".places-map-3d-scene"));
    return { count: items.length, at, place: placesMap3d.map.place(of.longitude, of.latitude), seen, free, face, link: placePagePath(of), address: placePagePath(of) || placesMapLinks(of)[2],
      painted: seen ? paper.getImageData(Math.floor(face[0] * dpr), Math.floor(face[1] * dpr), 1, 1).data[3] : null };
  });
})()`;
const pinsOf = (page) => page.evaluate(PINS);
const places = (pins) => pins.reduce((sum, pin) => sum + pin.count, 0);
// How many of `list` (an expression the page works out) have no pin of their own or in a group, and have their painted building on the raised
// town instead. Any that has neither counts for nothing here, so the sum with the pins falls short of the list.
const standingFor = (page, list) => page.evaluate(`(() => {
  const links = new Set(placesMap3d.map.monuments(placesMapSlug(placesMap3d.mode)).map((mark) => mark.link));
  // By the address that every place has: one with no page of its own has no page path.
  const own = (item) => placesMapLinks(item)[2];
  const pinnedNow = new Set(placesMap3d.painted.flatMap((marker) => marker.items.map(own)));
  return Array.from(${list}).filter((item) => !pinnedNow.has(own(item)) && placesMapLinks(item).some((link) => links.has(link))).length;
})()`);
const SCOPE = "townScopePlaces(townCategoryScope())";
const LOOKUP = "activeIconLookup().landmark";
// The painted pubs of the raised towns do not come, so that every one of them keeps its pin.
const noPaintedPubs = (page) => { page.noPaintedPubs = true; return page.route("**/places-map/**/local/*.webp*", (route) => route.abort()); };
function expectOnTheirPlaces(pins, when = "") {
  expect(pins.length, when).toBeGreaterThan(0);
  for (const { at, place, seen, painted } of pins) {
    if (place) expect(apart(at, place), when).toBeLessThan(1);
    if (seen) expect(painted, `${when} a face over ${at.map(Math.round)}`).toBeGreaterThan(200);
  }
}
// Long enough for the pins to be grouped again and to drop into place.
async function settle(page) {
  for (let i = 0; i < 16; i += 1) await page.clock.fastForward(FRAME);
}
// Until the camera rests on what is wanted, and then the pins with it.
const pinned = (town, path) => (at) => raised(town)(at) && at.path === path;
const lookPinned = async (page) => ({ ...(await look(page)), path: new URL(page.url()).pathname });
async function rest(page, done, most = 120) {
  for (let i = 0; i < most; i += 1) {
    await page.clock.fastForward(FRAME);
    if (done(await lookPinned(page))) { await settle(page); return; }
  }
  throw new Error(`still going: ${JSON.stringify(await lookPinned(page))}`);
}

test.describe("The 3D Places map with a category's pins", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  test("choosing pubs stays on the 3D town with a pin on each of their places, another category changes the pins, and Back takes them away @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    const before = await look(page);
    const bare = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").anchor);
    await page.locator('#inspectorBody a[href="/places/loughton/pubs/"]').first().click();
    // It never goes anywhere: no frame of a fall into the 2D map.
    for (let i = 0; i < 12; i += 1) {
      await page.clock.fastForward(FRAME);
      const now = await look(page);
      expect([now.stage, now.slug, now.opacity]).toEqual(["town", null, 1]);
      // Nearer only as far as has them stand as three groups or pins, and never further off.
      expect(now.dist).toBeLessThan(before.dist + 0.5);
    }
    await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
    const pubs = await pinsOf(page);
    expectOnTheirPlaces(pubs);
    // Each pub has a pin, or is painted there and stands for itself.
    const all = await page.evaluate(() => townScopePlaces(townCategoryScope()).length);
    const painted = await standingFor(page, SCOPE);
    expect(painted).toBeGreaterThan(0);
    expect(places(pubs) + painted).toBe(all);
    await expect(page.locator("#inspector")).toContainText(`${all} pubs`);
    // The hall's building stands where it did (it grows about a point of its foot, so its middle goes with the zoom). A building stands off its own place only as far as it has to, to be off the main roads
    // (never 500 m), so the nearest of the town's are just where their places are.
    expect(apart(await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").anchor), bare)).toBeLessThan(0.02);
    const { most, off } = await page.evaluate(() => ({
      most: (500 / 111.2) * placesMap3d.map.state.ppu,
      off: placesMap3d.map.spots().filter((spot) => spot.seen && spot.t === "loughton").flatMap((spot) => state.landmarks
        .filter((item) => placesMapLinks(item).includes(spot.link)).map(({ longitude, latitude }) => {
          const [x, y] = placesMap3d.map.place(longitude, latitude);
          return Math.hypot(x - spot.at[0], y - spot.at[1]);
        })),
    }));
    expect(off.length).toBeGreaterThan(2);
    expect(Math.max(...off)).toBeLessThan(most);
    expect(Math.min(...off)).toBeLessThan(6);

    await goTo(page, "/places/loughton/cafes/");
    await settle(page);
    const cafes = await pinsOf(page);
    expectOnTheirPlaces(cafes);
    await expect(page.locator("#inspector")).toContainText(`${places(cafes)} cafés`);
    expect(places(cafes)).not.toBe(all);
    await back(page);
    await back(page);
    await settle(page);
    await expectTownPage(page, "loughton");
    expect(await look(page)).toMatchObject({ stage: "town", up: "loughton" });
    expect(await page.evaluate(() => {
      const { width, height } = els.overlayCanvas;
      const shows = getComputedStyle(els.overlayCanvas).zIndex > getComputedStyle(placesMapStage()).zIndex;
      return shows && els.overlayCanvas.getContext("2d").getImageData(0, 0, width, height).data.some((value) => value);
    }), "no pin is left over the town").toBe(false);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  // Groups change when the map has come twice as near, or has come to rest: the new ones come up where they belong while the old ones go.
  // Looks at one frame after another. Every pin is on its place in each of them; one that is not wholly there has just come, is more there in every
  // frame, and is all there within 0.2 of a second; and in the frame in which it comes, those it takes over from are still there, on their places.
  function pinWatch(page) {
    const coming = new Map();
    let before = [];
    let changes = 0;
    return {
      changes: () => changes,
      async look(when) {
        const { pins, left, now } = await page.evaluate(`(() => {
          const dpr = pixelRatio();
          const [left, top, right, bottom] = (${clearPart})();
          const paper = els.overlayCanvas.getContext("2d");
          return { pins: ${PINS}, now: performance.now(), left: (window.__stood || []).map(([lon, lat]) => placesMap3d.map.place(lon, lat)).filter((at) => at && at[0] > left && at[0] < right && at[1] - 25 > top && at[1] < bottom)
            .map((at) => ({ at, painted: paper.getImageData(Math.floor(at[0] * dpr), Math.floor((at[1] - 25) * dpr), 1, 1).data[3] })),
            next: (window.__stood = placesMap3d.painted.map(({ items, worldPt }) => { const of = items.find((item) => item.point === worldPt); return [of.longitude, of.latitude]; })) };
        })()`);
        expect(pins.length, when).toBeGreaterThan(0);
        const is = ({ link, count }) => `${link} ${count}`;
        const fresh = before.length ? pins.filter((pin) => !before.includes(is(pin))) : [];
        if (fresh.some((pin) => pin.seen && pin.painted <= 200)) {
          changes += 1;
          for (const { at, painted } of left) expect(painted, `${when}: what stood at ${at.map(Math.round)} has not gone yet`).toBeGreaterThan(200);
        }
        for (const pin of fresh) coming.set(is(pin), { since: now, painted: -1 });
        for (const pin of pins) {
          if (pin.place) expect(apart(pin.at, pin.place), when).toBeLessThan(1);
          if (!pin.seen || pin.painted > 200) continue;
          const was = coming.get(is(pin));
          expect(was, `${when}: a face over ${pin.at.map(Math.round)}, which was there before`).toBeTruthy();
          expect(now - was.since, `${when}: the face over ${pin.at.map(Math.round)} is long in coming`).toBeLessThan(200);
          expect(pin.painted, `${when}: more of the face over ${pin.at.map(Math.round)}`).toBeGreaterThan(was.painted);
          was.painted = pin.painted;
        }
        before = pins.map(is);
      },
    };
  }

  test("the pins stay on their places in every frame of a pinch, a turn and the glide after it, and keep their size", async ({ page }) => {
    await openMoving(page, "/places/loughton/pubs/");
    await settle(page);
    const watched = pinWatch(page);
    await watched.look("before");
    expectOnTheirPlaces(await pinsOf(page), "before");
    // About the largest group, so that pins stay in view as it comes near: most of the pubs stand as buildings, with no pin.
    const [x, y] = (await pinsOf(page)).filter((pin) => pin.seen).sort((one, other) => other.count - one.count)[0].face;
    const touch = await page.context().newCDPSession(page);
    const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
    const start = await look(page);
    await send("touchStart", [[x - 30, y], [x + 30, y]]);
    for (let i = 1; i <= 8; i += 1) {
      // Not much further apart than twice: the town has gone in on its pubs already, and pins are only for those with no building.
      await send("touchMove", [[x - 30 - i * 2.5, y - i * 2], [x + 30 + i * 2.5, y + i * 2]]);
      await page.clock.fastForward(17);
      await watched.look(`step ${i}`);
    }
    await send("touchEnd", []);
    for (let i = 0; i < 30; i += 1) { await page.clock.fastForward(17); await watched.look(`glide ${i}`); }
    await settle(page);
    expectOnTheirPlaces(await pinsOf(page), "at rest");
    // Once as it came twice as near, and once more at most as it came to rest.
    expect(watched.changes()).toBeLessThanOrEqual(2);
    const now = await look(page);
    expect(now.dist).toBeLessThan(start.dist * 0.7);
    expect(Math.abs(now.yaw - start.yaw)).toBeGreaterThan(0.1);
    // Every pub that is in sight has its pin or is in a group, and none is in two.
    const { missing, twice, inSight } = await page.evaluate(() => {
      const { width, height } = placesMapStage().getBoundingClientRect();
      const shown = placesMap3d.painted.flatMap(({ items }) => items.map(placePagePath));
      const painted = new Set(placesMap3d.map.monuments("loughton").map((mark) => mark.link));
      const seen = townScopePlaces(townCategoryScope()).filter((item) => { const at = placesMap3d.map.place(item.longitude, item.latitude); return at && at[0] > 0 && at[0] < width && at[1] > 0 && at[1] < height; }).map((item) => ({ page: placePagePath(item), painted: placesMapLinks(item).some((link) => painted.has(link)) }));
      // A painted one stands for itself unless it is in a group.
      return { missing: seen.filter(({ page, painted }) => !painted && !shown.includes(page)).map(({ page }) => page), twice: shown.length - new Set(shown).size, inSight: seen.length };
    });
    expect(inSight).toBeGreaterThan(2);
    expect(missing).toEqual([]);
    expect(twice).toBe(0);
    await expect(pill(page)).toHaveText("Back to Loughton");
  });

  test("a tap on a group of pins comes nearer until it parts, one on a pin opens that place, and Back shows all of the town with its pins @desktop", async ({ page, isMobile }) => {
    // Cafés have no paintings, so every one of them has a pin.
    const errors = await openMoving(page, "/places/loughton/cafes/");
    const press = ([x, y]) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    const comeNearer = async (pins) => {
      await press(pins.filter((pin) => pin.count > 1 && pin.free).sort((a, b) => b.count - a.count)[0].face);
      await rest(page, (at) => !at.moving);
      return pinsOf(page);
    };
    const all = await pinsOf(page);
    const whole = await look(page);
    let near = await comeNearer(all);
    expectOnTheirPlaces(near);
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.7);
    expect(near.length).toBeGreaterThan(all.length);
    expect(near.filter((pin) => pin.seen).length, "it is come nearer to, not past").toBeGreaterThan(1);
    await expect(page).toHaveURL(/\/places\/loughton\/cafes\/$/);

    const alone = (pin) => pin.count === 1 && pin.free;
    for (let i = 0; i < 3 && !near.some(alone); i += 1) near = await comeNearer(near);
    const one = near.find(alone);
    await press(one.face);
    await film(page, atPlace("loughton"), 200);
    // Its own page, or for a place with none the address that opens it on Nearby.
    const opened = new URL(page.url());
    expect(decodeURIComponent(one.address.startsWith("/nearby#") ? opened.pathname + opened.hash : opened.pathname)).toBe(decodeURIComponent(one.address));
    await back(page);
    await rest(page, pinned("loughton", "/places/loughton/cafes/"));
    // All of the town again, grouped as when it was first seen.
    const framed = ({ at, dist }) => [...at, dist].map((value) => Number(value.toFixed(2)));
    expect(framed(await look(page))).toEqual(framed(whole));
    const again = await pinsOf(page);
    expectOnTheirPlaces(again);
    const where = (pins) => pins.map(({ count, link, at }) => [count, link, ...at.map(Math.round)]);
    expect(where(again)).toEqual(where(all));
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a mouse on a pin has a hand, and no building grows under it @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "a phone has no pointer to rest on a pin");
    await openMoving(page, "/places/loughton/pubs/");
    const hand = () => page.evaluate(() => document.querySelector(".places-map-3d-scene").style.cursor);
    // The buildings spring up with their town, and are still a hair off their size when it has stopped.
    await settle(page);
    const { marks } = await look(page);
    expect(Math.max(...Object.values(marks)), "no building is grown").toBeLessThanOrEqual(1.12);
    const pin = (await pinsOf(page)).find((one) => one.free);
    await page.mouse.move(...pin.face);
    await settle(page);
    expect(await hand()).toBe("pointer");
    expect((await look(page)).marks).toEqual(marks);
    const [left, top] = await page.evaluate(clearPart);
    await page.mouse.move(left + 4, top + 4);
    await settle(page);
    expect(await hand()).not.toBe("pointer");
  });


  test("on a town's Nearby tab some of the filters are the 3D town with their pins @desktop", async ({ page }) => {
    await openMoving(page, "/places/loughton/nearby/");
    const choose = (keys) => page.evaluate((chosen) => setOverviewFilters(chosen || everythingFilterKeys(), { persist: false }), keys);
    await choose(["plaques", "churches"]);
    await rest(page, raised("loughton"));
    const some = await pinsOf(page);
    expectOnTheirPlaces(some);
    // The church and the hall that are painted stand for themselves, unless they are in a group.
    const stands = await page.evaluate(() => {
      const links = new Set(placesMap3d.map.monuments("loughton").map((mark) => mark.link));
      const grouped = new Set(placesMap3d.painted.flatMap((marker) => marker.items));
      return Array.from(activeIconLookup().landmark).filter((item) => !grouped.has(item)).map((item) => placesMapLinks(item).some((link) => links.has(link)));
    });
    expect(stands.every(Boolean), "whatever has no pin has its building").toBe(true);
    expect(places(some) + stands.length).toBe(await page.evaluate(() => activeIconLookup().landmark.size));
  });

  test("a category's own address comes up in 3D with its pins, and where 3D does not run it is the 2D map with them @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/pubs/");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    expectOnTheirPlaces(await pinsOf(page));
    const flat = await page.context().newPage();
    await open(flat, "/places/loughton/pubs/", { force: false });
    await expect(stage(flat)).toHaveAttribute("data-mode", "hidden");
    await waitForUiToSettle(flat);
    expect(await flat.evaluate(() => mapMarkersToPaint(worldToScreen, false).reduce((sum, marker) => sum + marker.items.length, 0))).toBe(await flat.evaluate(() => townScopePlaces(townCategoryScope()).length));
    await flat.close();
  });
});

// A place opened from the raised town: the camera goes down to it in the streets, and Back is to where the reader was.
test.describe("The 3D Places map with a place open", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  const PUB = { page: "/find/gunmakers-arms/", name: "Gunmakers Arms" };
  const eye = ({ at, dist, yaw, pitch }) => [...at, dist, yaw, pitch].map((value) => Number(value.toFixed(2)));
  // Where the place that is open is on the screen, the clear part of the map, and whether its pin's face is painted there.
  const open3d = (page) => page.evaluate(`(() => {
    const { longitude, latitude } = state.selected.item;
    const [x, y] = placesMap3d.map.place(longitude, latitude);
    const [left, top, right, bottom] = (${clearPart})();
    const dpr = pixelRatio();
    const { data } = els.overlayCanvas.getContext("2d").getImageData(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
    const inked = (px, py) => data[(Math.round(py * dpr) * els.overlayCanvas.width + Math.round(px * dpr)) * 4 + 3] > 200;
    let marks = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 200) marks += 1;
    return { at: [x, y], middle: [(left + right) / 2, (top + bottom) / 2], box: [left, top, right, bottom], face: inked(x, y - 25), marks: marks / dpr ** 2, metres: ((right - left) / placesMap3d.map.state.ppu) * 111 };
  })()`);
  const press = (page, isMobile, [x, y]) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  // It stays the 3D town in every frame, with nothing of the 2D map.
  function expectAlways3d(frames, stages) {
    for (const at of frames) expect([stages.includes(at.stage), at.opacity, at.covering, at.slug], at.stage).toEqual([true, 1, true, null]);
  }

  // The painted building of a pub of the raised town, by its page.
  const building = async (page, link) => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.link === wanted && spot.seen), link);
  // Down at it: it is its own marker, in the middle of the clear part, and no pin is left.
  async function expectDownAtBuilding(page, link) {
    // Nothing of the pins' canvas is over the town, or nothing is painted on it.
    const pinInk = async () => ((await page.evaluate(() => getComputedStyle(els.overlayCanvas).zIndex > getComputedStyle(placesMapStage()).zIndex)) ? (await open3d(page)).marks : 0);
    await expect.poll(pinInk, { message: "no pin" }).toBe(0);
    const { at, top } = await building(page, link);
    const there = await open3d(page);
    expect(apart(middle(at, top), there.middle)).toBeLessThan(40);
    return { at, top, there };
  }

  test("a pub tapped on the 3D town has its page with the camera down at it in its street, and Back shows all of the town with its pins @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await settle(page);
    const whole = await look(page);
    const pins = await pinsOf(page);
    // The pub is moved out from under the way back to the whole town, in the corner.
    const part = await page.evaluate(clearPart);
    const [x, y] = [(part[0] + part[2]) / 2, (part[1] + part[3]) / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 6; step += 1) {
      await page.mouse.move(x - step * 6, y + step * 6);
      await page.clock.fastForward(FRAME);
    }
    // Held still before it is let go, so that it does not glide on.
    for (let i = 0; i < 6; i += 1) { await page.mouse.move(x - 36, y + 36); await page.clock.fastForward(FRAME); }
    await page.mouse.up();
    await page.mouse.move(2, 2);
    await second(page);
    await settle(page);
    const pub = await building(page, PUB.page);
    await press(page, isMobile, middle(pub.at, pub.top));
    const down = await film(page, atPlace("loughton"));
    expectAlways3d(down, ["town", "place"]);
    const arrived = down.findIndex((now) => eye(now).join() === eye(down.at(-1)).join());
    expect((arrived + 1) * FRAME, "one move of less than a second").toBeLessThan(1300);
    down.slice(1).forEach((now, i) => expect(now.dist, "nearer all the way").toBeLessThanOrEqual(down[i].dist + 0.01));
    await expect(page).toHaveURL(new RegExp(pub.link));
    await expect(page.locator("#inspectorType")).toHaveText("Pub");
    await settle(page);
    const { at, top, there } = await expectDownAtBuilding(page, pub.link);
    const tall = (at[1] - top[1]) / (there.box[3] - there.box[1]);
    expect(tall, "large in the clear part").toBeGreaterThan(0.28);
    expect(tall, "and all of it in sight").toBeLessThan(0.6);
    // Tapped again it opens nothing more.
    const still = await look(page);
    await press(page, isMobile, middle(at, top));
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(still));
    await expect(page).toHaveURL(new RegExp(pub.link));

    await back(page);
    expectAlways3d(await film(page, raised("loughton")), ["town", "place"]);
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(whole));
    await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
    const again = await pinsOf(page);
    expectOnTheirPlaces(again);
    expect(again.map((pin) => pin.count).sort()).toEqual(pins.map((pin) => pin.count).sort());
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a pub opened from the list is gone down to from wherever the reader has got to, and Back shows all of the town again @desktop", async ({ page }) => {
    await openMoving(page, "/places/loughton/pubs/");
    await film(page, (at) => !at.moving);
    const whole = await look(page);
    // With a filter on, the fit for the chosen places may be nearer than all of the town, and then it offers the way out to that.
    const offered = await pill(page).isVisible();
    const { x, y } = onTheMap(page);
    await page.mouse.move(x, y + 40);
    await page.mouse.wheel(0, -260);
    await film(page, (at) => !at.moving);
    await expect(pill(page)).toHaveText("Back to Loughton");
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.9);
    await page.locator("#inspectorBody").getByText(PUB.name, { exact: true }).first().click();
    expectAlways3d(await film(page, atPlace("loughton")), ["town", "place"]);
    await settle(page);
    const { there } = await expectDownAtBuilding(page, PUB.page);
    await expect(pill(page)).toBeHidden();
    // Moved away from, there is the way back to it that the 2D map has.
    await page.mouse.move(x, y + 40);
    await page.mouse.wheel(0, 200);
    await film(page, (at) => !at.moving);
    await expect(pill(page)).toHaveText("Back to the place");
    await pill(page).click();
    await film(page, atPlace("loughton"));
    expect(apart((await open3d(page)).at, there.at)).toBeLessThan(1);
    await back(page);
    await film(page, raised("loughton"));
    await film(page, (at) => !at.moving);
    expect(eye(await look(page))).toEqual(eye(whole));
    await expect(pill(page)).toBeVisible({ visible: offered });
  });

  test("a painted building is its own marker: all of it is seen, it hops when it is reached, and there is no pin @desktop", async ({ page, isMobile }) => {
    await openMoving(page, "/places/loughton/");
    const town = await look(page);
    // One that is stood at its own place: one that is stood farther off leaves the place its pin.
    const hall = (await spotsOf(page))["pub-gardeners-arms"];
    await press(page, isMobile, middle(hall.at, hall.top));
    const down = await film(page, atPlace("loughton"));
    expectAlways3d(down, ["town", "place"]);
    expect(page.url()).toContain(hall.link);
    const rests = down.at(-1).marks["pub-gardeners-arms"];
    expect(Math.max(...down.map((at) => at.marks["pub-gardeners-arms"])), "a hop").toBeGreaterThan(rests * 1.04);
    // Not under the mouse, which would have it larger still.
    await page.mouse.move(2, 2);
    await settle(page);
    await second(page);
    const { at, top } = (await spotsOf(page))["pub-gardeners-arms"];
    const there = await open3d(page);
    expect(there.marks).toBe(0);
    expect(top[1]).toBeGreaterThan(there.box[1]);
    expect(at[1]).toBeLessThan(there.box[3]);
    expect(at[1] - top[1], "large enough to look at").toBeGreaterThan(30);
    expect(apart(middle(at, top), there.middle)).toBeLessThan(30);
    await back(page);
    await film(page, raised("loughton"));
    expect(eye(await look(page))).toEqual(eye(town));
  });

  test("from one place to another close by the camera goes along the ground, and Back goes the same way, to the town in the end @desktop", async ({ page }) => {
    await openMoving(page, "/places/loughton/pubs/");
    const town = await look(page);
    await goTo(page, "/find/hair-of-the-dog/");
    await film(page, atPlace("loughton"));
    const first = await look(page);
    await page.locator('#inspectorBody a[href="/plaques/arthur-bacot/"]').click();
    const along = await film(page, atPlace("loughton"));
    expectAlways3d(along, ["place"]);
    expect(Math.max(...along.map((at) => at.dist)), "never further off").toBeLessThan(first.dist * 1.1);
    await expect(page.locator("#inspectorTitle")).toHaveText("Arthur Bacot");
    const there = await open3d(page);
    expect([there.face, apart(there.at, there.middle) < 40]).toEqual([true, true]);
    await back(page);
    await film(page, atPlace("loughton"));
    expect(eye(await look(page))).toEqual(eye(first));
    await back(page);
    await film(page, raised("loughton"));
    expect(eye(await look(page))).toEqual(eye(town));
  });

  test("with reduced motion the camera is at the place at once, and back at once", async ({ page }) => {
    await openReal(page, "/places/loughton/pubs/");
    await expect.poll(async () => Boolean(await building(page, PUB.page))).toBe(true);
    const town = await look(page);
    await goTo(page, PUB.page);
    await waitForFrames(page, 4);
    const there = await look(page);
    expect(atPlace("loughton")(there)).toBe(true);
    await expectDownAtBuilding(page, PUB.page);
    await back(page);
    await waitForFrames(page, 4);
    expect(eye(await look(page))).toEqual(eye(town));
  });

  test("open ground with a place open moves Nearby there on the 2D map, as a tap on that map does @desktop", async ({ page, isMobile }) => {
    await openMoving(page, "/places/loughton/pubs/");
    await goTo(page, PUB.page);
    await film(page, atPlace("loughton"));
    const { at } = await open3d(page);
    const ground = await page.evaluate(([x, y]) => {
      for (let r = 60; r < 260; r += 10) for (let a = 0; a < 6; a += 0.4) {
        const [px, py] = [x + Math.cos(a) * r, y + Math.sin(a) * r];
        if (document.elementFromPoint(px, py)?.matches(".places-map-3d-scene") && placesMap3d.map.hit(px, py)?.kind === "land") return [px, py];
      }
      return null;
    }, at);
    await press(page, isMobile, ground);
    await film(page, gone, 200);
    await expect(page).toHaveURL(/\/nearby(\?radius=\d+)?#near=51\.6/);
    // Where it was tapped: a short way from the pub.
    expect(await page.evaluate(() => { const pub = state.landmarks.find((place) => place.findSlug === "gunmakers-arms"); return distanceMetres(pub.latitude, pub.longitude, state.nearbyAnchor.latitude, state.nearbyAnchor.longitude); })).toBeLessThan(250);
  });

  test("a place on any town's land is looked at in 3D: from that town or another, by its own address, after a reload and from the Walks; off every town it is the 2D map @desktop", async ({ page }) => {
    const mode = (is) => expect(stage(page)).toHaveAttribute("data-mode", is, { timeout: 40000 });
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    const [here, there, out] = await page.evaluate(() => [placesOf("loughton")[0], placesOf("epping")[0],
      state.landmarks.find((place) => !loadedTowns().some((town) => pointInTown(town, place.longitude, place.latitude)))].map((place) => placePagePath(place)));
    await goTo(page, here);
    await mode("place");
    expect((await calls(page)).at(-1)).toBe(`visit:${here}`);
    await goTo(page, there);
    await mode("place");
    await goTo(page, out);
    await mode("hidden");
    await back(page);
    await mode("place");
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    await mode("place");
    await goTo(page, "/places/loughton/walks/");
    await mode("hidden");
    await goTo(page, here);
    await mode("place");
  });
});

// TfL's answer for a bus of route 20 and a Central line train, each with so long to each stop.
const tflArrivals = (vehicle, line, stops, more = {}) => stops.map(([naptanId, stationName, timeToStation]) => ({
  vehicleId: vehicle, lineId: line, lineName: line, naptanId, stationName, timeToStation, direction: "inbound",
  timestamp: new Date().toISOString(), ...more,
}));
const BUS_20 = [["150042005006", "Goldingham Avenue", 20], ["150042005010", "Colebrook Lane", 200], ["150042006003", "Chandler Road", 420]];
async function answerBuses(page, more = {}) {
  await page.addInitScript(() => { window.__ffLiveBusesOn = true; });
  await page.addInitScript(fastConnection);
  await page.route("https://api.tfl.gov.uk/Line/20,**", (route) => route.fulfill({ json: tflArrivals("LX1", "20", BUS_20, { destinationName: "Debden", ...more }) }));
}
// Puts that bus on the map, as the poller would with movement on, and taps one that is in sight.
async function tapBus(page, isMobile) {
  await page.evaluate((stops) => placesMap3d.map.buses(stops.map((stop, i) => ({ id: `LX${i + 1}`, line: "20", stop, seconds: 60, way: 0 }))), ["150042005006", "150042005010", "150042006003", "150042005002"]);
  await expect.poll(() => page.evaluate(() => placesMap3d.map.state.buses.length)).toBeGreaterThan(0);
  const spot = await page.waitForFunction(() => {
    const { buses, names } = placesMap3d.map.state;
    const named = ([x, y]) => names.some(({ box }) => box && x > box[0] - 8 && x < box[0] + box[2] + 8 && y > box[1] - 8 && y < box[1] + box[3] + 8);
    return buses.map(([x, y]) => [x, y - 2]).find((at) => !named(at) && document.elementFromPoint(...at)?.matches(".places-map-3d-scene") && placesMap3d.map.hit(...at)?.key === "20:LX1") || null;
  }).then((found) => found.jsonValue());
  await (isMobile ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
}

// Whether the app's location pointer stands on a stop of the picked bus's way: how much of the pixels just above the stop's
// place on the screen the canvas over the 3D map has painted, from 0 to 1.
const pointerAt = (page, name) => page.evaluate((stop) => {
  const { at } = placesMap3d.map.busStops("20", ["150042005006"], 0).find((other) => other.name === stop);
  const KX = Math.cos((51.65 * Math.PI) / 180);
  const spot = placesMap3d.map.place(at[0] / (KX * 1000) + 0.035, 51.64 - at[1] / 1000);
  const stage = document.querySelector(".places-map-stage");
  const canvas = els.overlayCanvas;
  if (!spot || !stage.hasAttribute("data-pins")) return 0;
  const from = stage.getBoundingClientRect();
  const to = canvas.getBoundingClientRect();
  const scale = canvas.width / to.width;
  const [x, y] = [spot[0] + from.left - to.left, spot[1] + from.top - to.top];
  const { data } = canvas.getContext("2d").getImageData(Math.round((x - 5) * scale), Math.round((y - 24) * scale), Math.round(10 * scale), Math.round(14 * scale));
  let painted = 0;
  for (let i = 3; i < data.length; i += 4) painted += data[i] > 200 ? 1 : 0;
  return painted / (data.length / 4);
}, name);

// A slow phone: the next frame comes well after the tap, by when the panel it opened has changed what the map has room for.
test("on a slow phone a tapped bus leaves the forest fitted above its panel, with no way back to offer", async ({ page, isMobile }) => {
  await answerBuses(page);
  await openReal(page, "/places/");
  const far = () => page.evaluate(() => Math.round(placesMap3d.map.state.dist));
  const before = await far();
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (draw) => setTimeout(() => frame(draw), 400);
  });
  await tapBus(page, isMobile);
  await expect(page.locator(".transit-screen .transit-title")).toHaveText("Bus 20");
  // A phone's sheet takes half the screen for the bus, so the whole forest is seen from further off.
  if (isMobile) await expect.poll(far).toBeGreaterThan(before * 1.3);
  await page.waitForFunction(() => !placesMap3d.map.state.moving);
  expect(await page.evaluate(() => placesMap3d.map.state.away)).toBe(false);
  await expect(page.getByRole("button", { name: "Whole forest" })).toHaveCount(0);
});

test("a stop tapped in a bus's list is marked with a location pointer, until another stop or the bus is closed", async ({ page, isMobile }) => {
  await answerBuses(page);
  await openReal(page, "/places/loughton/", { drawn: true });
  await tapBus(page, isMobile);
  const panel = page.locator(".transit-screen");
  const press = (locator) => locator.evaluate((button) => button.click());
  const pick = (name) => press(panel.locator(".departure-go", { hasText: name }));
  await expect(panel.locator(".departure-go", { hasText: "Colebrook Lane" })).toBeAttached();
  await pick("Colebrook Lane");
  await expect.poll(() => pointerAt(page, "Colebrook Lane")).toBeGreaterThan(0.8);
  // Back on the bus, the stop that was looked at is still marked.
  await press(panel.getByRole("button", { name: "Back" }));
  await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
  await expect.poll(() => pointerAt(page, "Colebrook Lane")).toBeGreaterThan(0.8);
  // Another stop takes the pointer with it.
  await pick("Chandler Road");
  await expect.poll(() => pointerAt(page, "Chandler Road")).toBeGreaterThan(0.8);
  await expect.poll(() => pointerAt(page, "Colebrook Lane")).toBeLessThan(0.8);
  await press(panel.getByRole("button", { name: "Back" }));
  await press(panel.getByRole("button", { name: "Close" }));
  await expect(panel).toHaveCount(0);
  await expect.poll(() => pointerAt(page, "Chandler Road")).toBeLessThan(0.8);
});

for (const theme of ["light", "dark"]) {
  test.describe(`The 3D Places map, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
    });
    const suffix = theme === "dark" ? "-dark" : "";
    // The forest and a raised town are the engine's own picture; the app's loading strip comes and goes with data they do not draw from.
    async function openStill(page, path, { unseen = false } = {}) {
      await openReal(page, path, { drawn: true, unseen });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      const town = /^\/places\/([a-z-]+)\//.exec(path)?.[1];
      // Its painted pubs and churches come once it stands: all of them are there before the picture is taken.
      if (town) await expect.poll(() => page.evaluate((slug) => placesMap3d.map.monuments(slug).length, town)).toBeGreaterThan(2);
      if (town) await expect.poll(() => page.evaluate((slug) => { const ids = placesMap3d.map.monuments(slug).map((mark) => mark.id); return placesMap3d.map.spots().filter((spot) => ids.includes(spot.id)).every((spot) => spot.pop > 0.99); }, town)).toBe(true);
      await drawnOut(page);
    }
    // No new frame for half a second.
    async function drawnOut(page) {
      const still = () => page.evaluate(() => placesMap3d.map.state.frames);
      let before = -1;
      await expect.poll(async () => { const was = before; before = await still(); return before === was; }, { intervals: [500] }).toBe(true);
    }

    // Trees where the towns will come up, and the words: the forest waking up.
    test(`snapshot: the flat land that the opening begins with, while the 3D map is on its way, ${theme}`, async ({ page }) => {
      await page.route(ENGINE, () => {});
      await open(page, "/places/", { engine: "real", motion: true, until: "domcontentloaded" });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await expect.poll(() => page.locator(".places-map-still img").evaluate((img) => /land-/.test(img.src) && img.complete && img.naturalWidth > 0)).toBe(true);
      await expect(page.locator(".places-map-waking.is-there")).toHaveCount(1);
      await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing the forest");
      await expect.poll(() => page.evaluate(() => placesMap3d.here)).toBeGreaterThan(0.5);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-land${suffix}.png`);
    });

    test(`snapshot: the words for a slow connection while the 3D map is on its way, ${theme}`, async ({ page }) => {
      await page.route(ENGINE, () => {});
      await page.clock.install();
      await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await expect.poll(() => page.locator(".places-map-still img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
      await page.clock.fastForward(8000);
      await expect(page.locator(".map-wait-pill")).toContainText("Slow signal");
      await expect.poll(() => page.evaluate(() => placesMap3d.here)).toBeGreaterThan(0.5);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-slow${suffix}.png`);
    });

    test(`snapshot: the still picture of the forest while the 3D map is on its way, ${theme}`, async ({ page }) => {
      await page.route(ENGINE, () => {});
      await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await expect.poll(() => page.locator(".places-map-still img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
      await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing the forest");
      await expect.poll(() => page.evaluate(() => placesMap3d.here)).toBeGreaterThan(0.5);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-still${suffix}.png`);
    });

    // On a phone it is the whole screen, with every town named and the list down at its peek.
    test(`snapshot: the whole forest in 3D, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/");
      await expect(page).toHaveScreenshot(`places-3d-forest${suffix}.png`);
    });

    test(`snapshot: the 3D forest above the list pulled up, ${theme}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "the list pulled up is a phone's sheet");
      await openStill(page, "/places/");
      await placesList(page);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.names.filter((name) => name.shown > 0.98).length), { timeout: 15000 }).toBeGreaterThan(4);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-forest-list${suffix}.png`);
    });

    test(`snapshot: the 3D forest seen from close to, ${theme}`, async ({ page }) => {
      // The way in is not put on the screen: then one frame of where it has come to.
      await openStill(page, "/places/", { unseen: true });
      // Near enough for the ground to be painted finer than all of the forest is. A turn of the wheel at a time, each from
      // where the last one came to rest: how many of them share a frame would shift the picture by part of a pixel.
      await page.mouse.move(...(await spotsOf(page))["church-buckhurst-hill"].at);
      for (let turns = page.viewportSize().width > 760 ? 3 : 5; turns; turns -= 1) {
        const { dist } = await look(page);
        await page.mouse.wheel(0, -780);
        await page.waitForFunction((was) => { const { dist: is, moving } = placesMap3d.map.state; return is < was && !moving; }, dist);
      }
      await expect(pill(page)).toBeVisible();
      await page.waitForFunction(() => { const { detailed, moving, away } = placesMap3d.map.state; return away && !moving && detailed; });
      expect(await page.evaluate(() => placesMap3d.map.state.near)).toBeGreaterThan(0);
      // Off the map, where it points at nothing.
      const title = await page.locator("#inspectorTitle").boundingBox();
      await page.mouse.move(title.x + 20, title.y + 10);
      await showNow(page);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-forest-close${suffix}.png`);
    });

    // A live bus, put on the map as TfL's answer would put it, and tapped. With reduced motion it stands where it was put.
    test(`snapshot: a tapped bus and the route it will take, on the 3D forest, ${theme}`, async ({ page, isMobile }) => {
      await openStill(page, "/places/");
      await page.evaluate(() => placesMap3d.map.buses(["150042005002", "150042005006", "150042005010", "150042006003"].map((stop, i) => ({ id: `LX${i}`, line: "20", stop, seconds: 60, way: 0 }))));
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.buses.length)).toBeGreaterThan(0);
      // One that is in sight, with no panel or town's name over it.
      const spot = await page.evaluate(() => {
        const { buses, names } = placesMap3d.map.state;
        const named = ([x, y]) => names.some(({ box }) => box && x > box[0] - 8 && x < box[0] + box[2] + 8 && y > box[1] - 8 && y < box[1] + box[3] + 8);
        return buses.map(([x, y]) => [x, y - 2]).find((at) => !named(at) && document.elementFromPoint(...at)?.matches(".places-map-3d-scene") && placesMap3d.map.hit(...at)?.kind === "bus") || null;
      });
      expect(spot).not.toBeNull();
      const picked = () => page.evaluate(() => placesMap3d.map.state.picked);
      const press = (at) => (isMobile ? page.touchscreen.tap(...at) : page.mouse.click(...at));
      await press(spot);
      await expect.poll(picked).toMatch(/^20:LX/);
      const note = page.getByText(/estimated from TfL arrival times.*not GPS. It can lag/);
      await expect(page.locator(".transit-screen").getByText(/estimated from TfL arrival times.*not GPS. It can lag/)).toBeVisible();
      // In the panel alone: nothing over the map says it.
      await expect(note).toHaveCount(1);
      // Off the map, so that the pointer points at nothing. The bus's panel is where the screen was.
      const title = await page.locator(".transit-title").boundingBox();
      await page.mouse.move(title.x + 20, title.y + 10);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-bus-route${suffix}.png`);
      // A mouse pointing back at it leaves it where it is: the town under it does not rise and carry it away.
      if (!isMobile) {
        await page.mouse.move(...spot);
        await drawnOut(page);
        expect(await page.evaluate((at) => placesMap3d.map.hit(...at)?.kind, spot)).toBe("bus");
      }
      // The same bus again lets it go, and the town under it was not opened.
      await page.waitForTimeout(400);
      // Where it is now: on a phone the bus's taller panel has the forest move up into what is left of the screen.
      let again = null;
      await expect.poll(async () => (again = await page.evaluate(() => {
        const { buses, picked: key, moving } = placesMap3d.map.state;
        if (moving) return null;
        const near = [0, -3, 3, -6, 6];
        return buses.flatMap(([x, y]) => near.flatMap((dx) => near.map((dy) => [x + dx, y - 2 + dy])))
          .find((at) => placesMap3d.map.hit(...at)?.key === key && document.elementFromPoint(...at)?.matches(".places-map-3d-scene")) || null;
      }))).not.toBeNull();
      await press(again);
      await expect.poll(picked).toBeNull();
      await expect(page.locator(".map-wait-pill")).toHaveCount(0);
      await expect(page).toHaveURL(/\/places\/$/);
    });

    test(`snapshot: a tapped bus's panel with its destination, stops and position note, ${theme}`, async ({ page, isMobile }) => {
      await answerBuses(page);
      await openStill(page, "/places/");
      await tapBus(page, isMobile);
      const panel = page.locator(".transit-screen");
      await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
      await expect(panel.locator(".type")).toHaveText("To Debden");
      await expect(panel.locator(".departure-item", { hasText: "Colebrook Lane" })).toContainText("3 min");
      // The stops the bus has been to are not listed: the first is the one it is due at.
      await expect(panel.locator(".departure-item").first()).toContainText("Goldingham Avenue");
      expect(await panel.locator(".departure-item").count()).toBeGreaterThan(5);
      await expect(panel.getByText(/Bus position estimated.*not GPS/)).toBeInViewport();
      await expect(page.getByText(/Bus position estimated/)).toHaveCount(1);
      await expect(page.locator(".map-wait-pill")).toHaveCount(0);
      const title = await panel.locator(".transit-title").boundingBox();
      await page.mouse.move(title.x + 20, title.y + 10);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-bus-panel${suffix}.png`);
    });

    test(`snapshot: back on a bus's panel, the stop picked from its list still has its pointer, ${theme}`, async ({ page, isMobile }) => {
      await answerBuses(page);
      await openStill(page, "/places/loughton/");
      await tapBus(page, isMobile);
      const panel = page.locator(".transit-screen");
      const stop = panel.locator(".departure-go", { hasText: "Colebrook Lane" });
      await expect(stop).toBeAttached();
      await stop.evaluate((button) => button.click());
      await expect(panel.locator(".transit-title")).toHaveText("Colebrook Lane");
      await panel.getByRole("button", { name: "Back" }).evaluate((button) => button.click());
      await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
      await expect.poll(() => pointerAt(page, "Colebrook Lane")).toBeGreaterThan(0.8);
      await drawnOut(page);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-stop-pointer${suffix}.png`);
    });

    test(`snapshot: a stop picked from a bus's list, with the buses due there, ${theme}`, async ({ page, isMobile }) => {
      // A fixed time on TfL's answer, so the time of day in the picture is the same on every run.
      await answerBuses(page, { timestamp: "2026-12-28T10:00:00.000Z" });
      // Only the picture needs the map on the screen: drawn in software, each frame of it holds up the panel's presses.
      await openStill(page, "/places/", { unseen: true });
      await tapBus(page, isMobile);
      const panel = page.locator(".transit-screen");
      const stop = panel.locator(".departure-go", { hasText: "Colebrook Lane" });
      await expect(stop).toBeAttached();
      const before = await page.evaluate(() => placesMap3d.map.state.dist);
      // On a phone the sheet rests at its peek: its list is reached by the keyboard as well as by a finger.
      await stop.evaluate((button) => button.click());
      await expect(panel.locator(".transit-title")).toHaveText("Colebrook Lane");
      const departure = panel.locator(".departure-go");
      await expect(departure).toHaveText(/20\s*Debden\s*10:03 · 3 min/);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist)).toBeLessThan(before);
      expect(await page.evaluate(() => placesMap3d.map.state.picked)).toBe("20:LX1");
      await page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
      await putOnScreen(page);
      const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
      const before1 = await frames();
      await page.evaluate(() => placesMap3d.map.choose(null));
      await expect.poll(frames).toBeGreaterThan(before1);
      await waitForUiToSettle(page);
      // The stop's title alone is the peek state, not the advertised departure screen.
      // Use the reader's fold control and ensure the actual departure row is fully visible.
      if (isMobile && await page.locator("#inspectorFold").getAttribute("aria-expanded") === "false") {
        await page.locator("#inspectorFold").click();
      }
      await page.waitForFunction(() => !placesMap3d.map.state.moving);
      await waitForUiToSettle(page);
      await expect(departure).toBeInViewport({ ratio: 1 });
      await panel.locator(".transit-title").focus();
      await page.keyboard.press("Shift");
      await expect(panel.locator(".transit-title")).toBeFocused();
      // The last frame is held: the buses are followed by the time of day, so a frame is drawn again now and then for as long as they show.
      await page.evaluate(() => { const [ask, held] = [window.requestAnimationFrame, []]; window.requestAnimationFrame = (run) => held.push(run); window.__go = () => { window.requestAnimationFrame = ask; held.forEach((run) => ask.call(window, run)); }; });
      // The ring round the heading, which has the focus, is clear of the button beside it.
      const [title, back] = [await panel.locator(".transit-title").boundingBox(), await panel.getByRole("button", { name: "Back" }).boundingBox()];
      expect(title.x + title.width).toBeLessThanOrEqual(back.x);
      await expect(page).toHaveScreenshot(`places-3d-stop-panel${suffix}.png`);
      await page.evaluate(() => { window.__unseen = true; window.__go(); });
      // Back to the bus, and Close to the screen that was under it.
      await panel.getByRole("button", { name: "Back" }).evaluate((button) => button.click());
      await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
      await panel.getByRole("button", { name: "Close" }).evaluate((button) => button.click());
      await expect(panel).toHaveCount(0);
      await expect(page.locator("#inspectorTitle")).toBeAttached();
      await expect(page.locator("#inspector")).not.toHaveClass(/is-transit/);
    });

    test(`snapshot: a tapped train's panel with its destination, ${theme}`, async ({ page, isMobile }) => {
      await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
      await page.route("https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals", (route) => route.fulfill({ json: tflArrivals("T1", "central",
        [["940GZZLULGN", "Loughton Underground Station", 0], ["940GZZLUDBN", "Debden Underground Station", 180]],
        { towards: "Epping", platformName: "Eastbound - Platform 2" }) }));
      // With movement, as a real train is only where it is said to be on a map whose trains move.
      await open(page, "/places/", { engine: "real", drawn: true, motion: true });
      await settled(page, "/places/");
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      // One of its carriages once it has come to rest at the station.
      const spot = await page.waitForFunction(() => {
        const found = placesMap3d.map.state.carriages.find((at) => document.elementFromPoint(...at)?.matches(".places-map-3d-scene") && placesMap3d.map.hit(...at)?.kind === "train");
        const still = found && window.__train && Math.hypot(found[0] - window.__train[0], found[1] - window.__train[1]) < 1;
        window.__train = found;
        return still ? found : null;
      }, null, { timeout: 60000, polling: 500 }).then((found) => found.jsonValue());
      await (isMobile ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
      const panel = page.locator(".transit-screen");
      await expect(panel.locator(".transit-title")).toHaveText("Central line");
      await expect(panel.locator(".type")).toHaveText("To Epping");
      await expect(panel.locator(".departure-item")).toHaveText([/Loughton\s*Due/, /Debden\s*3 min/]);
      // The panel alone: the map behind it is on the move.
      await waitForUiToSettle(page);
      // The last frame is held: software drawing of a moving map leaves too little time for the picture.
      await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
      await expect(page.locator("#inspector")).toHaveScreenshot(`places-3d-train-panel${suffix}.png`);
    });

    test(`snapshot: a town raised by itself in 3D, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/loughton/");
      await expect(page).toHaveScreenshot(`places-3d-town${suffix}.png`);
    });

    test(`snapshot: a raised town with the way on to the next town, under the mouse or the keyboard, ${theme}`, async ({ page, isMobile }) => {
      await openStill(page, "/places/loughton/");
      if (isMobile) await panToTownEdge(page, "theydon-bois");
      const next = page.locator(".places-next-town.is-there").first();
      await next.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(next).toBeFocused();
      await drawnOut(page);
      await expect(page).toHaveScreenshot(`places-3d-town-next${suffix}.png`);
    });

    // Wanstead station's line is in tunnel: the station stands with no track by it.
    for (const slug of ["leytonstone", "leyton", "wanstead"]) {
      test(`snapshot: ${slug} raised by itself in 3D, ${theme}`, async ({ page }) => {
        await openStill(page, `/places/${slug}/`);
        await expect(page).toHaveScreenshot(`places-3d-town-${slug}${suffix}.png`);
      });
    }

    // The town with the most of them: its painted pubs and churches, its two buildings of the whole forest and its drinking fountain.
    test(`snapshot: a town raised with its painted pubs and churches, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/chingford/");
      await expect.poll(() => page.evaluate(() => placesMap3d.map.monuments("chingford").length)).toBe(28);
      await drawnOut(page);
      await expect(page).toHaveScreenshot(`places-3d-town-pubs${suffix}.png`);
    });

    test(`snapshot: a town's pubs on the 3D town, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/loughton/pubs/");
      await expect.poll(() => page.evaluate(() => placesMap3d.painted.length)).toBeGreaterThan(0);
      await expect(page).toHaveScreenshot(`places-3d-town-pins${suffix}.png`);
    });

    // Opened from the town, which stays: with its pin, and with a painted building for one.
    for (const [what, path, name] of [["a pub", "/find/gunmakers-arms/", "place"], ["a painted building", "/nearby#place=id:manual/lopping-hall", "place-building"]]) {
      test(`snapshot: ${what} opened on the 3D town with 3D navigation on, ${theme}`, async ({ page }) => {
        // the 3D visit to a place is switched off in the app, and kept for navigation in 3D
        await page.addInitScript(navigateIn3d);
        await openStill(page, "/places/loughton/pubs/");
        await goTo(page, path);
        await page.waitForFunction(() => { const { visiting, detailed, moving, near } = placesMap3d.map.state; return visiting && !moving && detailed && near > 0; });
        await waitForUiToSettle(page);
        await expect(page).toHaveScreenshot(`places-3d-${name}${suffix}.png`);
      });
    }

    test(`snapshot: a town with everything on it, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/loughton/nearby/");
      await expect.poll(() => page.evaluate(() => placesMap3d.painted.reduce((sum, { items }) => sum + items.length, 0) === activeIconLookup().landmark.size)).toBe(true);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-town-everything${suffix}.png`);
    });
  });
}

test.describe("The 3D Places map, small things", () => {
  test.use({ deviceScaleFactor: 1 });

  test("the trees of the wait stay where they stand as the live map comes, and each goes into the ground once its own town springs up", async ({ page }) => {
    await page.clock.install();
    let arrive;
    const held = new Promise((done) => { arrive = done; });
    await page.route(ENGINE, async (route) => { await held; await route.continue(); });
    await open(page, "/places/", { engine: "real", motion: true, until: "domcontentloaded" });
    await expect(page.locator(".places-map-waking.is-there .places-map-clump")).toHaveCount(TOWNS);
    // Where the foot of each is, how large it is, and whether its town is up yet: by the town whose middle it stood on.
    const stand = () => page.evaluate(() => {
      const { map, still, mode } = placesMap3d;
      const box = placesMapStage().getBoundingClientRect();
      window.__stood ||= Object.keys(PLACES_MAP_STILLS.land[still.kind].towns).map((slug) => ({ slug, ...placesMapStillTown(still, slug) }));
      const { opening = null, towns = [] } = mode === "forest" ? map.state : {};
      return { opening, mode, trees: [...document.querySelectorAll(".places-map-clump")].map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const foot = [x - box.x + width / 2, y - box.y + height * 0.88];
        el.town ||= window.__stood.reduce((a, b) => (Math.hypot(b.x - foot[0], b.y - foot[1]) < Math.hypot(a.x - foot[0], a.y - foot[1]) ? b : a)).slug;
        const town = towns.find(({ slug }) => slug === el.town);
        return { town: el.town, foot, width, lies: town ? town.y : null, seen: getComputedStyle(el).visibility === "visible" };
      }) };
    });
    // Every one of them has come up.
    await expect.poll(async () => Math.min(...(await stand()).trees.map(({ width }) => width))).toBeGreaterThan(15);
    const before = await stand();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    arrive();
    await page.waitForFunction(() => window.PlacesMap3d);
    let now = before;
    for (let i = 0; i < 2000 && now.mode !== "forest"; i += 1) { await page.clock.fastForward(4); now = await stand(); }
    const flat = now.trees[0].lies;
    let least = TOWNS;
    for (let i = 0; i < 40 && now.opening !== null; i += 1) {
      const waiting = now.trees.filter(({ lies }) => lies === flat);
      least = Math.min(least, waiting.length);
      // Where nothing has come up yet all of them are there, as large as they were, and none has jumped.
      expect(waiting.every(({ seen, width }) => seen && width > 15), JSON.stringify(waiting)).toBe(true);
      if (now.opening < 0.13) expect(waiting).toHaveLength(TOWNS);
      if (now.opening < 0.13) for (const [k, { foot }] of now.trees.entries()) expect(Math.hypot(foot[0] - before.trees[k].foot[0], foot[1] - before.trees[k].foot[1]), now.trees[k].town).toBeLessThan(4);
      await page.clock.fastForward(FRAME);
      now = await stand();
    }
    expect(least).toBe(0);
    // They go down by the browser's own clock.
    await expect.poll(async () => { await page.clock.fastForward(FRAME); return page.locator(".places-map-clump").count(); }).toBe(0);
  });
});

// The way from a raised town into the app's own 2D map, read off the screen a frame at a time.
test.describe("The 3D town turns into the 2D map", () => {
  test.use({ deviceScaleFactor: 1 });

  // Places on the ground, spread over the map as the 2D camera, which is there already, is going to show it.
  const spread = (page) => page.evaluate((clear) => {
    const [left, top, right, bottom] = new Function(`return (${clear})()`)();
    const dpr = pixelRatio();
    const places = [];
    for (let i = 0; i < 12; i += 1) for (let j = 0; j < 12; j += 1) {
      const { longitude, latitude } = unprojectPoint(screenToWorld((left + 14 + ((right - left - 28) * i) / 11) * dpr, (top + 14 + ((bottom - top - 28) * j) / 11) * dpr));
      places.push([longitude, latitude]);
    }
    return places;
  }, clearPart.toString());
  // The screen now: the colour of each of those places (null for one that is out of sight), as the middle of a small patch of it, and how even that is.
  const colours = async (page, places) => {
    const clip = await page.evaluate((clear) => { const [x, y, right, bottom] = new Function(`return (${clear})()`)(); return { x, y, width: right - x, height: bottom - y }; }, clearPart.toString());
    const shot = await page.screenshot({ clip });
    return page.evaluate(async ({ png, places, clip }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      const k = image.width / clip.width;
      return places.map(([lon, lat]) => {
        const [x, y] = placesMap3d.map.place(lon, lat) || [-1, -1];
        if (x < clip.x + 6 || y < clip.y + 6 || x > clip.x + clip.width - 6 || y > clip.y + clip.height - 6) return null;
        const size = Math.round(9 * k);
        const { data } = context.getImageData(Math.round((x - clip.x) * k - size / 2), Math.round((y - clip.y) * k - size / 2), size, size);
        const channel = [0, 1, 2].map((c) => Array.from({ length: size * size }, (_, i) => data[i * 4 + c]).sort((a, b) => a - b));
        return { colour: channel.map((all) => all[all.length >> 1]), rough: Math.max(...channel.map((all) => all[Math.floor(all.length * 0.9)] - all[Math.floor(all.length * 0.1)])) };
      });
    }, { png: shot.toString("base64"), places, clip });
  };
  // How much of the screen has a pin on it that stands over the 3D picture, by its strength.
  const upright = (page) => page.evaluate(() => {
    const { width, height } = els.overlayCanvas;
    if (getComputedStyle(placesMapStage()).zIndex !== "0") return 0;
    const { data } = els.overlayCanvas.getContext("2d").getImageData(0, 0, width, height);
    let sum = 0;
    for (let i = 3; i < data.length; i += 16) sum += data[i];
    return sum / 255 / (data.length / 16);
  });
  // What goes this way today, a walk or a cow, brings one pin or none. It is the same way for everything, so here the town's trees are
  // sent on it, with all of their groups. No way a reader has shows this: 3D view off takes the picture away with no way down.
  const openFlat = (page) => page.evaluate(() => { PLACES_MAP_FLAT.add("trees"); document.querySelector('#inspectorBody a[data-town-chip="trees"]').click(); });
  const middleOf = (list, share = 0.5) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];
  // How much of the clear part of the map, or of the pins on it, differs between two pictures of it.
  const differs = (page, [a, b], { pins = false } = {}) => page.evaluate(async ({ pictures, pins }) => {
    let wide;
    const [one, two] = await Promise.all(pictures.map(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      wide = image.width;
      return context.getImageData(0, 0, image.width, image.height).data;
    }));
    const { insets } = placesMap3d;
    const k = wide / (placesMapStage().getBoundingClientRect().width - insets.left - insets.right);
    // The middle of each pin, with its picture on it.
    const boxes = pins ? placesMapPinBoxes().map(({ x, y, w, h }) => [x + w * 0.3 - insets.left, y + h * 0.35 - insets.top, x + w * 0.6 - insets.left, y + h * 0.65 - insets.top].map((v) => v * k)) : null;
    let other = 0;
    let all = 0;
    for (let i = 0; i < one.length; i += 4) {
      const [x, y] = [(i / 4) % wide, Math.floor(i / 4 / wide)];
      if (boxes && !boxes.some((box) => x > box[0] && y > box[1] && x < box[2] && y < box[3])) continue;
      all += 1;
      if (Math.abs(one[i] - two[i]) + Math.abs(one[i + 1] - two[i + 1]) + Math.abs(one[i + 2] - two[i + 2]) > 60) other += 1;
    }
    return other / all;
  }, { pictures: [a, b].map((shot) => shot.toString("base64")), pins });
  const picture = async (page) => {
    const [x, y, right, bottom] = await page.evaluate(`(${clearPart})()`);
    return page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } });
  };

  for (const theme of ["light", "dark"]) {
    test(`the painted land turns into the 2D map everywhere at once, and only then come the pins, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      const errors = await openMoving(page, "/places/loughton/");
      await startDrawing(page);
      await openFlat(page);
      await page.clock.fastForward(FRAME);
      const places = await spread(page);
      const frames = [];
      for (let i = 0; i < 40; i += 1) {
        const at = await look(page);
        frames.push({ p: at.p, stage: at.stage, pins: await upright(page), seen: await colours(page, places) });
        if (gone(at)) break;
        await page.clock.fastForward(FRAME);
      }
      await second(page);
      // No pin stands on these places at the end, nor just above them where they drop from.
      const boxes = await page.evaluate(() => placesMapPinBoxes());
      const last = await colours(page, places);
      const where = await page.evaluate((all) => all.map(([lon, lat]) => placesMap3d.map.place(lon, lat)), places);
      const clear = where.map((at) => at && !boxes.some((box) => at[0] > box.x - 12 && at[0] < box.x + box.w + 12 && at[1] > box.y - 40 && at[1] < box.y + box.h + 12));
      const falling = frames.filter((at) => at.stage === "falling");
      // The last frame in which all of it is still painted.
      const painted = falling.findLast((at) => at.p <= 0.3);
      // Of each place that is one plain colour on either: how far it has gone from the one to the other.
      const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
      const plain = places.map((_, i) => i).filter((i) => clear[i] && last[i] && painted.seen[i] && last[i].rough < 14 && painted.seen[i].rough < 60 && far(last[i].colour, painted.seen[i].colour) > 45);
      expect(plain.length).toBeGreaterThan(20);
      const turned = falling.filter((at) => at.p > 0.3).map((at) => {
        const share = plain.filter((i) => at.seen[i]).map((i) => {
          const [from, to, now] = [painted.seen[i].colour, last[i].colour, at.seen[i].colour];
          return to.reduce((sum, v, c) => sum + (v - from[c]) * (now[c] - from[c]), 0) / far(to, from) ** 2;
        });
        return { p: at.p, pins: at.pins, least: middleOf(share, 0.1), half: middleOf(share), most: middleOf(share, 0.9) };
      });
      const said = JSON.stringify(turned.map((at) => Object.values(at).map((v) => Number(v.toFixed(3)))));
      // No part of the town is the plain map while another is still painted.
      for (const at of turned) expect(at.most - at.least, said).toBeLessThan(0.4);
      // It takes several frames, and never turns back.
      expect(turned.filter((at) => at.half > 0.1 && at.half < 0.9).length, said).toBeGreaterThan(2);
      turned.slice(1).forEach((at, i) => expect(at.half, said).toBeGreaterThan(turned[i].half - 0.06));
      // The pins come when the paint is going, and are all there at the end.
      const all = turned.at(-1).pins;
      expect(all, said).toBeGreaterThan(0.01);
      expect(turned.find((at) => at.pins > all * 0.1).half, said).toBeGreaterThan(0.35);
      expect(turned.at(-1).half, said).toBeGreaterThan(0.9);
      expect(errors).toEqual([]);
    });
  }

  test("the 2D map is there within 0.8 of a second of the tap, its pins upright where they stay, and no other pin is seen after", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await startDrawing(page);
    await openFlat(page);
    let shots = [];
    let bare;
    let time = 0;
    for (; time < 2000; time += 40) {
      await page.clock.fastForward(40);
      const at = await look(page);
      if (gone(at)) break;
      if (at.p < 0.85) continue;
      shots = [...shots.slice(-1), await picture(page)];
      // What lies on the ground under them.
      await page.evaluate(() => { els.overlayCanvas.style.visibility = "hidden"; });
      bare = await picture(page);
      await page.evaluate(() => { els.overlayCanvas.style.visibility = ""; });
    }
    expect(time).toBeLessThanOrEqual(800);
    const after = [];
    for (let i = 0; i < 8; i += 1) { after.push(await picture(page)); await page.clock.fastForward(40); }
    await second(page);
    const last = await picture(page);
    // Five groups of trees, each a card with its point down: they cover a good part of the map, and all of that is off the ground.
    const cards = await differs(page, [bare, last]);
    expect(cards).toBeGreaterThan(0.03);
    // The last frame of the way down is the 2D map as it stays, pins and all, and so is every one after that.
    for (const shot of [shots.at(-1), ...after]) expect(await differs(page, [shot, last])).toBeLessThan(cards * 0.25);
    expect(errors).toEqual([]);
  });

  test("a finger on the map during the way down has the 2D map under it at once", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await startDrawing(page);
    await openFlat(page);
    await film(page, (at) => at.stage === "falling" && at.p > 0.2);
    const { x, y } = onTheMap(page);
    const before = await page.evaluate(() => state.viewport.tx);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.clock.fastForward(17);
    await page.clock.fastForward(17);
    const now = await look(page);
    expect(now.stage).toBe("hidden");
    // With all of its pins: they are as they stay. (The country round the town gets its colours back under a finger.) Then the map goes with the finger.
    const first = await picture(page);
    for (let i = 0; i < 6; i += 1) await page.clock.fastForward(FRAME);
    expect(await page.evaluate(() => placesMap3d.painted.length)).toBeGreaterThan(3);
    expect(await differs(page, [first, await picture(page)], { pins: true })).toBeLessThan(0.05);
    await page.mouse.move(x + 40, y, { steps: 4 });
    await page.clock.fastForward(34);
    expect(Math.abs(await page.evaluate(() => state.viewport.tx) - before)).toBeGreaterThan(20);
    await page.mouse.up();
    expect(errors).toEqual([]);
  });

  test("a town whose map was landed on with a finger still comes up again", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await goTo(page, "/places/loughton/walks/");
    await film(page, (at) => at.p > 0.2 && !at.clear);
    await page.mouse.move(onTheMap(page).x, onTheMap(page).y);
    await page.mouse.wheel(0, -60);
    await film(page, gone, 3, 17);
    await second(page);
    await goTo(page, "/places/loughton/");
    // Its buildings come up one after another, 70 ms apart, and the last of Loughton's many rests some three seconds in.
    await film(page, raised("loughton"), 100);
    expect(errors).toEqual([]);
  });
});

// Settings and Feedback keep 3D behind them; Search uses its own flat results map.
test.describe("A raised town behind Settings", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const PANELS = [
    [(page) => page.locator("#settingsToggle").click(), "Settings"],
    [(page) => page.evaluate(() => navigateInApp("/feedback")), "Feedback"],
  ];

  test("Settings and Feedback leave a raised town as it is, by itself, with pins and with a place open @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    const place = await page.evaluate(() => placePagePath(placesOf("loughton")[0]));
    for (const [path, mode] of [["/places/loughton/", "town"], ["/places/loughton/pubs/", "town"], [place, "place"]]) {
      await page.evaluate((to) => { if (window.location.pathname !== to) navigateInApp(to); }, path);
      await expect(stage(page)).toHaveAttribute("data-mode", mode);
      await waitForFrames(page, 5);
      const before = await calls(page);
      for (const [show, title] of PANELS) {
        await show(page);
        await expect(page.locator("#inspectorTitle")).toHaveText(title);
        await expect(page).not.toHaveURL(new RegExp(`${path}$`));
        await waitForFrames(page, 5);
        await expect(stage(page)).toHaveAttribute("data-mode", mode);
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await waitForFrames(page, 5);
        await expect(stage(page)).toHaveAttribute("data-mode", mode);
      }
      expect(await calls(page), path).toEqual(before);
    }
    // Search has a map of its own, even from a selected 3D place.
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("gunmakers");
    await expect(page.locator("#mapSearchResults li").first()).toBeVisible();
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect.poll(() => page.evaluate(() => [...activeIconLookup().landmark].map((item) => item.name))).toContain("Gunmakers Arms");
  });

  test("the pins of a town stay on it behind Settings, go with it, and open their places from there", async ({ page }) => {
    await openReal(page, "/places/theydon-bois/cafes/");
    await settle(page);
    const before = await pinsOf(page);
    expectOnTheirPlaces(before);
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await waitForFrames(page, 10);
    const behind = await pinsOf(page);
    expectOnTheirPlaces(behind, "behind Settings");
    expect(behind.map((pin) => pin.at.map(Math.round))).toEqual(before.map((pin) => pin.at.map(Math.round)));
    // The town can still be come nearer to, and they go with it.
    const one = behind.findIndex((pin) => pin.count === 1 && pin.free);
    expect(one, "a pin of one place that a finger can get at").toBeGreaterThan(-1);
    const dist = () => page.evaluate(() => placesMap3d.map.state.dist);
    const far = await dist();
    await page.mouse.move(behind[one].at[0] + 70, behind[one].at[1]);
    await page.mouse.wheel(0, -240);
    await expect.poll(dist).toBeLessThan(far * 0.9);
    await settled(page, "/places/theydon-bois/cafes/");
    await waitForFrames(page, 5);
    const moved = await pinsOf(page);
    expectOnTheirPlaces(moved, "moved");
    expect(Math.max(...moved.map((pin, i) => apart(pin.at, before[i].at)))).toBeGreaterThan(5);
    await page.mouse.click(...moved[one].face);
    await expect(page).toHaveURL(new RegExp(`${moved[one].link}$`));
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
  });
});

// Loughton has 12,506 trees: they have their pins on the raised town like any other places, and a tree's page stays there too.
test.describe("The 3D Places map with a town's trees", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  const TREES = "/places/loughton/nearby/";
  const eye = ({ at, dist, yaw, pitch }) => [...at, dist, yaw, pitch].map((value) => Number(value.toFixed(2)));
  const press = (page, isMobile, [x, y]) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const groups = (pins) => pins.filter((pin) => pin.count > 1 && pin.free).sort((a, b) => b.count - a.count);
  const biggest = (pins) => groups(pins)[0];
  // From the town's page by its Trees tile. How many it says there are.
  async function openTrees(page) {
    const tile = page.locator('#inspectorBody a[data-town-chip="trees"]');
    const count = Number((await tile.locator("strong").innerText()).replace(/\D/g, ""));
    await tile.evaluate((link) => link.click());
    const frames = await film(page, (at) => at.mode === "town:loughton" && !at.moving, 1);
    await settle(page);
    return { count, frames };
  }
  // No face of a group, nor a pin, lies over another.
  const covered = (page) => page.evaluate(() => {
    const at = placesMap3d.painted.map(({ screenPt, items }) => markerPaintedRects(screenPt.x, screenPt.y, items.length, pixelRatio(), items.length > 1 ? 1 : mapEmojiScale()));
    const over = (a, b) => a.some((p) => b.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3));
    return at.flatMap((one, i) => at.slice(i + 1).filter((other) => over(one, other))).length;
  });

  test("the Trees tile leaves the 3D town where it is and puts all of its trees on it, in groups of which none covers another @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/loughton/");
    const before = await look(page);
    const { count } = await openTrees(page);
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/\?show=trees$/);
    const now = await look(page);
    expect([now.mode, now.covering, now.slug]).toEqual(["town:loughton", true, null]);
    expect(eye(now)).toEqual(eye(before));
    const pins = await pinsOf(page);
    expectOnTheirPlaces(pins);
    expect(count).toBeGreaterThan(10000);
    expect(places(pins)).toBe(count);
    // A phone shows the town about 270px wide, and its trees are down one side of it: there is room for three faces
    // of them there. A laptop shows it nearly three times as wide.
    expect(pins.length).toBeGreaterThanOrEqual(isMobile ? 3 : 12);
    expect(pins.length).toBeLessThan(40);
    expect(await covered(page)).toBe(0);
    // Every face is all there to be seen: on the screen, and not under the panel.
    const hidden = await page.evaluate(() => {
      const room = bestVisibleCanvasRect();
      return placesMap3d.painted.flatMap(({ screenPt, items }) => markerPaintedRects(screenPt.x, screenPt.y, items.length, pixelRatio(), items.length > 1 ? 1 : mapEmojiScale()))
        .filter((box) => box.left < room.x - 1 || box.top < room.y - 1 || box.right > room.x + room.width + 1 || box.bottom > room.y + room.height + 1);
    });
    expect(hidden).toEqual([]);
    await back(page);
    await rest(page, pinned("loughton", "/places/loughton/"));
    expect(await page.evaluate(() => placesMapStage().hasAttribute("data-pins"))).toBe(false);
    expect(errors).toEqual([]);
  });

  test("a tap on a group of trees goes a good way in until it parts, down to single trees; one of those has its page on the flat map, and Back shows all of the town @desktop", async ({ page, isMobile }) => {
    test.slow(); // down into the wood, to a tree and back, frame by frame
    const errors = await openMoving(page, "/places/loughton/");
    await openTrees(page);
    let pins = await pinsOf(page);
    const lone = (pin) => pin.count === 1 && pin.free;
    // Thousands of them: two or three times nearer, to where most of them are.
    const [whole, most] = [await look(page), biggest(pins)];
    await press(page, isMobile, most.face);
    await rest(page, (at) => !at.moving);
    pins = await pinsOf(page);
    expect(whole.dist / (await look(page)).dist).toBeGreaterThan(2);
    expect(whole.dist / (await look(page)).dist).toBeLessThan(3.2);
    expect(pins.filter((pin) => pin.seen).length, "it has parted").toBeGreaterThan(4);
    expect(Math.max(...pins.filter((pin) => pin.seen).map((pin) => pin.count))).toBeLessThan(most.count / 3);
    expectOnTheirPlaces(pins);
    expect(await covered(page)).toBe(0);
    // And on, by way of small groups at the edge of the wood, to trees that stand alone.
    for (let taps = 0; taps < 3 && !pins.some(lone); taps += 1) {
      const was = await look(page);
      await press(page, isMobile, groups(pins).at(-1).face);
      await rest(page, (at) => !at.moving);
      pins = await pinsOf(page);
      expect((await look(page)).mode).toBe("town:loughton");
      expect((await look(page)).dist).toBeLessThan(was.dist * 0.95);
      expectOnTheirPlaces(pins);
      expect(await covered(page)).toBe(0);
    }
    expect((await look(page)).dist).toBeLessThan(whole.dist * 0.5);
    const tree = pins.find(lone);
    await press(page, isMobile, tree.face);
    await film(page, gone);
    expect(await page.evaluate(() => state.selected.type)).toBe("tree");
    await expect(page).toHaveURL(/#tree=/);
    await back(page);
    await film(page, raised("loughton"));
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(whole));
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a tree in the list is on the flat map, and so is another from there, and Back leads back to all of the town @desktop", async ({ page }) => {
    test.slow(); // down and up again, frame by frame
    const errors = await openMoving(page, "/places/loughton/");
    await openTrees(page);
    const town = await look(page);
    await page.locator('#inspectorBody [data-overview-type="tree"]').first().evaluate((row) => row.click());
    await film(page, gone);
    const first = new URL(page.url()).hash;
    expect(first).toMatch(/^#tree=/);
    const other = await page.evaluate(() => `r${state.trees.find((tree) => tree !== state.selected.item && tree.recordNumber).recordNumber}`);
    await goTo(page, `/nearby#tree=${other}`);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await back(page);
    await expect.poll(() => new URL(page.url()).hash).toBe(first);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await back(page);
    await film(page, raised("loughton"));
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(town));
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a finger that moves the town takes the groups of trees along as they are, and they are grouped afresh once it is still, those that stay in their places", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await openTrees(page);
    await press(page, true, biggest(await pinsOf(page)).face);
    await rest(page, (at) => !at.moving);
    const { x, y } = onTheMap(page);
    const names = () => page.evaluate(() => placesMap3d.painted.map((marker) => `${marker.worldPt.x},${marker.worldPt.y}:${marker.items.length}`));
    const before = await names();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, at) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1], id: 0 }] : [] });
    await touch("touchStart", [x, y]);
    for (let i = 1; i <= 8; i += 1) {
      await touch("touchMove", [x + i * 12, y + i * 5]);
      await page.clock.fastForward(FRAME);
      // Those with the middle of their face on the screen, not on its very edge.
      const { width } = page.viewportSize();
      expectOnTheirPlaces((await pinsOf(page)).filter((pin) => pin.face[0] > 4 && pin.face[0] < width - 4), `frame ${i}`);
      expect(await names(), "the same groups under the finger").toEqual(before);
    }
    await touch("touchEnd");
    await rest(page, (at) => !at.moving);
    const after = await names();
    expect(after).not.toEqual(before);
    // What is in the middle of the screen before and after is the same groups, with the same numbers.
    expect(after.filter((name) => before.includes(name)).length).toBeGreaterThan(before.length / 3);
    expect(await covered(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: a town's trees on the 3D town, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await openReal(page, "/places/loughton/", { drawn: true });
      // Use the real Trees tile (as in the journey above). A synthesized
      // query-only navigation left Everything selected even though the URL changed.
      await page.locator('#inspectorBody a[data-town-chip="trees"]').evaluate((tile) => tile.click());
      await expect(page).toHaveURL(/\/places\/loughton\/nearby\/\?show=trees$/);
      await expect.poll(() => page.evaluate(() => townCategoryScope()?.filterKeys)).toEqual(["trees"]);
      await expect(page.locator('#inspectorBody [data-overview-type="tree"]').first()).toBeVisible();
      await expect(page.locator("#loadingOverlay")).toBeHidden();
      // A group count alone is also true of the previous Everything frame.
      // Wait for the real tree-only marker set, including veteran-tree records.
      await expect.poll(() => page.evaluate(() => {
        const trees = new Set([...state.trees, ...state.townTrees]);
        const items = placesMap3d.painted.flatMap((marker) => marker.items);
        return placesMap3d.painted.length > 3 && items.every((item) => trees.has(item)) && items.some((item) => item.recordNumber);
      })).toBe(true);
      await page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
      await waitForUiToSettle(page);
      const pins = await pinsOf(page);
      expectOnTheirPlaces(pins);
      expect(pins.some((pin) => pin.seen && pin.painted > 200), "tree pins are actually painted in the visible canvas").toBe(true);
      await expect(page).toHaveScreenshot(`places-3d-town-trees${theme === "dark" ? "-dark" : ""}.png`);
    });
  }
});

// A place opened from the raised town by a reader who is given directions to it: the 3D town shows them the way as the 2D map does.
test.describe("The 3D Places map shows the way to a place", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const PUB = { page: "/find/the-plume-of-feathers/", name: "The Plume of Feathers", latitude: 51.655241, longitude: 0.066412 };
  // So many metres from it, in a direction from north.
  const off = (metres, degrees) => {
    const turn = (degrees * Math.PI) / 180;
    return { latitude: PUB.latitude + (Math.cos(turn) * metres) / 111195, longitude: PUB.longitude + (Math.sin(turn) * metres) / (111195 * Math.cos((PUB.latitude * Math.PI) / 180)), accuracy: 5 };
  };
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: off(250, 270) });

  // Where everything is on the screen now: the reader, the route as it is drawn, the pub, and the part of the map that is clear.
  const way = (page) => page.evaluate(`(() => {
    const { map } = placesMap3d;
    const at = (point) => { const { longitude, latitude } = unprojectPoint(point); return map.place(longitude, latitude); };
    // A painted building that stands for the pub is its marker, a little way off the pin's place where the road is there. One
    // that is stood far off (off) does not: the pub has its pin.
    const far = map.monuments("loughton").filter((mark) => mark.off).map((mark) => mark.id);
    const stands = map.spots().find((spot) => spot.seen && !far.includes(spot.id) && placesMapLinks(state.selected.item).includes(spot.link));
    const { away, moving, dist, yaw, led } = map.state;
    return {
      you: map.place(state.userLocation.longitude, state.userLocation.latitude), pub: map.place(state.selected.item.longitude, state.selected.item.latitude),
      line: placesMapRoute(selectedRoutePoints(selectedCompassTarget())).flat().map(at), routed: !selectedRouteIsFallback(selectedCompassTarget()),
      mark: stands ? [stands.at, stands.top] : null, box: (${clearPart})(), away, moving, dist, yaw, led, heading: state.compassHeading,
    };
  })()`);
  // "You" and a pin stand about 50 pixels over their points. A painted building is seen from its foot to its top, and no pin with it.
  function expectInView({ you, pub, mark, line, box: [left, top, right, bottom] }, what, by = 1) {
    const inside = ([x, y], tall) => x > left - by && x < right + by && y < bottom + by && y - tall > top - by;
    const seen = mark ? inside(pub, 0) && mark.every((point) => inside(point, 0)) : inside(pub, 48);
    expect({ you: inside(you, 50), pub: seen, line: line.every((point) => inside(point, 0)) }, `${what}: ${JSON.stringify({ you, pub, mark, box: [left, top, right, bottom] })}`).toEqual({ you: true, pub: true, line: true });
  }
  // The phone is turned: the app's own smoothing takes it from there.
  const face = (page, degrees) => page.evaluate((to) => {
    state.compassHeadingTarget = to;
    if (!Number.isFinite(state.compassHeading)) state.compassHeading = to;
    state.compassLastEventAt = performance.now();
    startCompassSmoothing();
  }, degrees);
  const still = async (page, heading, frames = 60, ms = 33) => {
    for (let i = 0; i < frames; i += 1) {
      if (heading !== undefined) await face(page, heading);
      await page.clock.fastForward(ms);
    }
  };
  async function openWay(page, { heading, path = "/places/loughton/pubs/" } = {}) {
    const errors = await openMoving(page, path);
    // On a busy machine some of what the route needs is still to come. The network of paths is put together in some eighty pieces, and each of
    // them waits for the clock to go on.
    await expect.poll(async () => {
      for (let i = 0; i < 20; i += 1) await page.clock.fastForward(5);
      return page.evaluate(() => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && Boolean(state.buildingsLoaded); });
    }, { timeout: 30000 }).toBe(true);
    if (heading !== undefined) await face(page, heading);
    await goTo(page, PUB.page);
    await still(page, heading);
    return errors;
  }

  test("80, 250 and 900 metres from a pub, the reader, all of the way and the pub are in the clear part of the map @desktop", async ({ page, context, isMobile }) => {
    const errors = await openWay(page);
    const seen = [];
    for (const [metres, from] of [[250, 270], [80, 200], [900, 225]]) {
      await context.setGeolocation(off(metres, from));
      await page.waitForFunction(([latitude]) => Math.abs(state.rawUserLocation.latitude - latitude) < 1e-6, [off(metres, from).latitude]);
      await still(page, undefined, 60, 50);
      const now = await way(page);
      expect(now.routed, "a real route").toBe(true);
      expectInView(now, `${metres} m`);
      expect(now.away).toBe(false);
      seen.push(now);
    }
    // The nearer the reader is, the nearer it is seen, but never so near that the street is not.
    expect(seen[1].dist).toBeLessThanOrEqual(seen[0].dist);
    expect(seen[2].dist).toBeGreaterThan(seen[0].dist * (isMobile ? 1.5 : 1.05));
    expect(errors).toEqual([]);
  });

  test("the town turns round the reader with the phone: a full circle leaves them where they are on the screen, with all of the way in view and nothing coming or going", async ({ page }) => {
    const errors = await openWay(page, { heading: 90 });
    const start = await way(page);
    expectInView(start, "at first");
    expect(Math.abs(start.yaw + Math.PI / 2), "what is ahead is at the top").toBeLessThan(0.02);
    const [left, , right] = start.box;
    const frames = [];
    for (let i = 1; i <= 240; i += 1) {
      await face(page, (90 + i * 3) % 360);
      await page.clock.fastForward(50);
      const now = await way(page);
      expectInView(now, `turned by ${i * 3}`, 8);
      expect(Math.abs(now.you[0] - (left + right) / 2), `across, turned by ${i * 3}`).toBeLessThan(3);
      frames.push(now);
    }
    const range = (list, of) => Math.max(...list.map(of)) - Math.min(...list.map(of));
    // Once they have turned away from where they first looked it goes a little further off, once, and then nothing but the turn changes.
    const steady = frames.slice(60);
    expect(range(steady, ({ you }) => you[1])).toBeLessThan(4);
    expect(range(steady, ({ dist }) => Math.log(dist))).toBeLessThan(0.02);
    expect(frames.every((now, i) => !i || now.dist > frames[i - 1].dist - 0.02), "never in and out").toBe(true);
    expect(errors).toEqual([]);
  });

  test("it follows a reader who walks to the pub: \"You\" glides, all of the way stays in view, and it comes nearer in the end without going back and forth", async ({ page, context }) => {
    const errors = await openWay(page, { heading: 90 });
    const frames = [];
    const start = await way(page);
    // Along the way itself, 14 metres a fix and a fix a second.
    const steps = await page.evaluate(() => {
      const route = selectedRoutePoints(selectedCompassTarget()).map(unprojectPoint);
      const out = [];
      let left = 14;
      for (let i = 1; i < route.length && out.length < 28; i += 1) {
        const [a, b] = [route[i - 1], route[i]];
        const long = distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude);
        for (let at = left; at <= long && out.length < 28; at += 14) out.push({ latitude: a.latitude + ((b.latitude - a.latitude) * at) / long, longitude: a.longitude + ((b.longitude - a.longitude) * at) / long, accuracy: 5 });
        left = 14 - ((long - left) % 14);
      }
      return out;
    });
    for (const step of steps) {
      await context.setGeolocation(step);
      await page.waitForFunction((latitude) => Math.abs(state.rawUserLocation.latitude - latitude) < 1e-6, step.latitude);
      for (let i = 0; i < 12; i += 1) {
        await face(page, 90);
        await page.clock.fastForward(84);
        const now = await way(page);
        expectInView(now, `after ${frames.length} frames`, 8);
        frames.push(now);
      }
    }
    const [left, , right] = start.box;
    for (const now of frames) expect(Math.abs(now.you[0] - (left + right) / 2)).toBeLessThan(5);
    // Nothing jumps: the pub moves over the screen by a few pixels in a twelfth of a second at most.
    frames.slice(1).forEach((now, i) => expect(apart(now.pub, frames[i].pub), `frame ${i}`).toBeLessThan(18));
    const farthest = Math.max(...frames.map(({ dist }) => dist));
    expect(farthest).toBeLessThan(start.dist * 1.35);
    expect(frames.at(-1).dist, `${frames.filter((_, i) => i % 12 === 0).map(({ dist }) => Math.round(dist * 10) / 10)}`).toBeLessThan(farthest * 0.9);
    expect(errors).toEqual([]);
  });

  test("a drag takes the map: it neither turns nor follows until the pill brings it back", async ({ page, context }) => {
    const errors = await openWay(page, { heading: 90 });
    await expect(pill(page)).toBeHidden();
    const { x, y } = onTheMap(page);
    await fingers(page, along([[x, y]], [[x - 90, y + 30]]));
    await still(page, 90, 60);
    await expect(pill(page)).toBeVisible();
    const held = await way(page);
    expect(held.led).toBe(false);
    await still(page, 180, 40);
    const turned = await way(page);
    expect(turned.yaw).toBeCloseTo(held.yaw, 3);
    expect(apart(turned.pub, held.pub)).toBeLessThan(2);
    // One tap, one move, to where it would be by now: turned to the south.
    await pill(page).click();
    const frames = [];
    for (let i = 0; i < 40; i += 1) {
      await face(page, 180);
      await page.clock.fastForward(33);
      frames.push(await way(page));
    }
    const there = frames.at(-1);
    expect(there.led).toBe(true);
    expect(Math.abs(Math.sin((there.yaw + Math.PI) / 2)), "the south is ahead").toBeLessThan(0.01);
    expectInView(there, "back");
    await expect(pill(page)).toBeHidden();

    // Nothing brings it back by itself, as on the 2D map: not time, and not walking on.
    await fingers(page, along([[x, y]], [[x + 80, y + 20]]));
    await still(page, 180, 12);
    await expect(pill(page)).toBeVisible();
    await still(page, 180, 44, 250);
    for (const metres of [215, 205, 195]) {
      await context.setGeolocation(off(metres, 270));
      await page.waitForFunction((longitude) => Math.abs(state.rawUserLocation.longitude - longitude) < 1e-6, off(metres, 270).longitude);
      await still(page, 180, 30);
    }
    await expect(pill(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a finger that only rests on the map holds it for that long and does not take it, and with the phone lying still nothing moves", async ({ page }) => {
    await openWay(page, { heading: 90 });
    // On its building, or its pin where it has none: a tap there does nothing else.
    const { pub, mark: [at, top] = [pub, [pub[0], pub[1] - 50]] } = await way(page);
    const [x, y] = [(at[0] + top[0]) / 2, (at[1] + top[1]) / 2];
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 0 }] });
    await still(page, 90, 6);
    const under = await way(page);
    await still(page, 110, 30);
    expect((await way(page)).yaw, "held").toBeCloseTo(under.yaw, 3);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await still(page, 110, 60);
    const now = await way(page);
    expect(Math.abs(now.yaw + (110 * Math.PI) / 180)).toBeLessThan(0.02);
    expect([now.led, now.away, now.moving]).toEqual([true, false, false]);
    await expect(pill(page)).toBeHidden();
  });

  test("a reader who is not on this town's land has the whole forest round it, with themselves, all of the way and the place in view, and it turns with them", async ({ page, context }) => {
    // In Buckhurst Hill, two kilometres and more to the south. Loughton was opened by its own address: the rest of the forest comes when it is made.
    await context.setGeolocation({ latitude: 51.6262, longitude: 0.0466, accuracy: 5 });
    const errors = await openWay(page, { heading: 0 });
    await page.waitForFunction(() => placesMap3d.map.has("forest"), null, { polling: 100 });
    await still(page, 0, 60);
    for (const heading of [0, 90]) {
      await still(page, heading, 60);
      const now = await way(page);
      expect(now.routed, "a real route").toBe(true);
      expectInView(now, `turned to ${heading}`);
      expect(Math.abs(Math.sin((now.yaw + (heading * Math.PI) / 180) / 2))).toBeLessThan(0.01);
      expect(await page.evaluate(() => placesMap3d.map.state.towns.every(({ there }) => there === 1)), "every town is there").toBe(true);
    }
    expect(errors).toEqual([]);
  });

  test("with reduced motion the view cuts to the way, and turns with the phone all the same", async ({ page }) => {
    await openReal(page, "/places/loughton/pubs/");
    await page.waitForFunction(() => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && state.buildingsLoaded; });
    const town = await page.evaluate(() => placesMap3d.map.state.dist);
    await goTo(page, PUB.page);
    await page.waitForFunction(() => placesMap3d.map.state.led);
    const cut = await way(page);
    expect(cut.dist, "no way there").toBeLessThan(town / 2);
    expectInView(cut, "at once");
    await face(page, 90);
    await expect.poll(async () => Math.abs((await way(page)).yaw + Math.PI / 2)).toBeLessThan(0.02);
    expectInView(await way(page), "turned");
  });

  test("with reduced motion no frame is drawn while neither the reader nor the phone moves, and the next turn is there at once", async ({ page }) => {
    await openReal(page, "/places/loughton/pubs/");
    await page.waitForFunction(() => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && state.buildingsLoaded; });
    await goTo(page, PUB.page);
    await page.waitForFunction(() => placesMap3d.map.state.led);
    const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
    let before = -1;
    await expect.poll(async () => { const was = before; before = await frames(); return before - was; }, { intervals: [700] }).toBe(0);
    await face(page, 90);
    await expect.poll(async () => Math.abs((await way(page)).yaw + Math.PI / 2)).toBeLessThan(0.02);
    expect(await frames()).toBeGreaterThan(before);
  });
});

test.describe("You on the 3D map", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });
  // The Plume of Feathers in Loughton with the reader down the road from it, as a phone in the street has it.
  const PUB = "/find/the-plume-of-feathers/";
  const DOWN_THE_ROAD = [51.654191, 0.064332];
  const you = (page) => page.evaluate(() => placesMap3d.map.state.you);
  // A fix, as the phone gives it, and which way it faces (null: not known).
  const stand = (page, [latitude, longitude]) => page.evaluate((coords) => {
    applyLocationFix({ coords: { accuracy: 6, speed: null, ...coords } }, { preserveSelection: true });
    requestDraw();
  }, { latitude, longitude });
  const face = (page, degrees) => page.evaluate((heading) => { state.compassHeading = heading; state.compassHeadingTarget = heading; }, degrees);
  // How far round from `a` to `b`, either way.
  const between = (a, b) => Math.abs(((((a - b + 180) % 360) + 360) % 360) - 180);
  // From one place to another on the screen, in degrees from straight up.
  const onScreen = (page, from, to) => page.evaluate(([a, b]) => {
    const [p, q] = [a, b].map(([latitude, longitude]) => placesMap3d.map.place(longitude, latitude));
    return (Math.atan2(q[0] - p[0], p[1] - q[1]) * 180) / Math.PI;
  }, [from, to]);
  // Two fingers going round each other by so many degrees.
  async function turnBy(page, degrees, [x, y] = [195, 170]) {
    await fingers(page, Array.from({ length: 13 }, (_, i) => {
      const a = ((degrees * i) / 12) * (Math.PI / 180);
      const [dx, dy] = [Math.cos(a) * 70, Math.sin(a) * 70];
      return [[x - dx, y - dy], [x + dx, y + dy]];
    }));
    await rest(page, (at) => !at.moving);
  }
  async function openPub(page, spot = DOWN_THE_ROAD) {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await stand(page, spot);
    await settle(page);
    return errors;
  }

  test("the marker is as large as a pin from the whole town to its nearest streets, with its foot where the reader is", async ({ page }) => {
    const errors = await openPub(page);
    const expectOfAPin = async (when) => {
      const { bubble, foot } = await you(page);
      expect(bubble[2], when).toBeGreaterThanOrEqual(44);
      expect(bubble[2], when).toBeLessThanOrEqual(50);
      const at = await page.evaluate(([latitude, longitude]) => placesMap3d.map.place(longitude, latitude), DOWN_THE_ROAD);
      expect(apart(foot, at), when).toBeLessThan(1);
    };
    await expectOfAPin("the whole town");
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    await expectOfAPin("the pub");
    // Right in, with two fingers.
    for (let i = 0; i < 4; i += 1) {
      await fingers(page, along([[165, 170], [225, 170]], [[75, 170], [315, 170]], 8));
      await rest(page, (at) => !at.moving);
    }
    const { dist, room } = await look(page);
    expect(dist, "as near as it goes").toBeLessThan(room[0] * 1.02);
    await expectOfAPin("the nearest view");
    expect(errors).toEqual([]);
  });

  test("while the phone's compass is known a cone on the ground points the way it faces, however the map is turned", async ({ page }) => {
    const errors = await openPub(page);
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    expect((await you(page)).cone, "no compass yet").toBeNull();
    for (const [heading, turn] of [[60, 0], [60, 70], [200, 0], [310, -120]]) {
      await face(page, heading);
      if (turn) await turnBy(page, turn);
      await settle(page);
      const { cone } = await you(page);
      const a = (heading * Math.PI) / 180;
      const ahead = [DOWN_THE_ROAD[0] + Math.cos(a) * 1e-5, DOWN_THE_ROAD[1] + (Math.sin(a) * 1e-5) / Math.cos((51.65 * Math.PI) / 180)];
      expect(cone.there).toBe(1);
      expect(between(cone.points, await onScreen(page, DOWN_THE_ROAD, ahead)), `facing ${heading}`).toBeLessThan(3);
    }
    // It goes softly once the heading is lost.
    await face(page, null);
    await page.clock.fastForward(FRAME * 4);
    await page.clock.fastForward(FRAME);
    const { cone } = await you(page);
    expect(cone.there).toBeGreaterThan(0);
    expect(cone.there).toBeLessThan(1);
    await settle(page);
    expect((await you(page)).cone).toBeNull();
    expect(errors).toEqual([]);
  });

  test("beside the pin of the place that is open the marker is only its dot, and it has its bubble again further off", async ({ page }) => {
    const at = [51.65527, 0.0665];
    // A pub whose painting does not come has its pin.
    await noPaintedPubs(page);
    const errors = await openPub(page, at);
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    await settle(page);
    const close = await you(page);
    expect(close.bubble).toBeNull();
    expect(close.foot[0]).toBeGreaterThan(0);
    await stand(page, DOWN_THE_ROAD);
    await settle(page);
    expect((await you(page)).bubble[2]).toBeGreaterThan(44);
    expect(errors).toEqual([]);
  });

  test("beside the painted building of the pub that is open, which has no pin, the marker keeps its bubble", async ({ page }) => {
    const errors = await openPub(page, [51.65527, 0.0665]);
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    await settle(page);
    expect((await you(page)).bubble).not.toBeNull();
    expect(errors).toEqual([]);
  });

  test("a step of the reader's is a glide over the ground, not a jump, and the marker stands where the app has them in every frame", async ({ page }) => {
    const errors = await openPub(page);
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    await settle(page);
    const to = [DOWN_THE_ROAD[0] + 0.00018, DOWN_THE_ROAD[1] + 0.0002];
    // How far it still is, in metres, and how far the marker is from where the map has the app's own position, in pixels: the one it has now
    // or, as that may have moved on since the map was drawn, the one before.
    const now = () => page.evaluate(([latitude, longitude]) => {
      const { userLocation } = state;
      const { map } = placesMap3d;
      const { foot } = map.state.you;
      const off = Math.min(...[userLocation, window.__stood || userLocation].map((from) => {
        const at = map.place(from.longitude, from.latitude);
        return Math.hypot(foot[0] - at[0], foot[1] - at[1]);
      }));
      window.__stood = userLocation;
      return { left: distanceMetres(userLocation.latitude, userLocation.longitude, latitude, longitude), off };
    }, to);
    const way = (await now()).left;
    expect(way).toBeGreaterThan(20);
    await stand(page, to);
    const seen = [];
    for (let i = 0; i < 150; i += 1) {
      await page.clock.fastForward(FRAME);
      seen.push(await now());
    }
    expect(seen.at(-1).left).toBeLessThan(way * 0.05);
    [way, ...seen.map(({ left }) => left)].forEach((left, i, all) => expect((all[i - 1] ?? left) - left, `frame ${i}`).toBeLessThan(way * 0.2));
    seen.forEach(({ off }, i) => expect(off, `frame ${i}`).toBeLessThan(3));
    expect(errors).toEqual([]);
  });

  test("the pill back says the route where one is shown, and the place where there is none", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    const away = async () => {
      await fingers(page, along([[200, 200]], [[120, 120]], 10));
      await rest(page, (at) => !at.moving);
      return page.locator("#walkBackButton").innerText();
    };
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    expect((await away()).trim()).toBe("Back to the place");
    await back(page);
    await film(page, raised("loughton"));
    await stand(page, DOWN_THE_ROAD);
    await page.waitForFunction(() => state.routingGraphReady);
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    expect((await away()).trim()).toBe("Back to route");
    expect(errors).toEqual([]);
  });

  test("a building that comes or goes just as the reader leaves a place leaves the page sound", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    // The map tells the app of such a building at any moment: here, after the place is let go and before the map has followed.
    await page.evaluate(() => {
      navigateInApp("/places/loughton/");
      placesMapMonuments();
    });
    await film(page, raised("loughton"));
    expect(errors).toEqual([]);
  });

  test("a tap on a building of a raised town opens its page with no wait, as a pin does", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    // A church that nothing stands before.
    const { at, top, link } = (await spotsOf(page))["church-loughton"];
    // The page's clock stands still: anything that waits for a second tap is not there yet.
    await page.touchscreen.tap(at[0], (at[1] + top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(link), { timeout: 5000 });
    expect(errors).toEqual([]);
  });

  test("the panel's arrow points where the place is on the 3D town, and turns with it", async ({ page }) => {
    const errors = await openPub(page);
    const arrow = () => page.evaluate(() => {
      const { a, b } = new DOMMatrix(getComputedStyle(document.querySelector("#compassArrow")).transform);
      return (Math.atan2(b, a) * 180) / Math.PI;
    });
    await goTo(page, PUB);
    await film(page, atPlace("loughton"));
    const pub = await page.evaluate(() => [state.selected.item.latitude, state.selected.item.longitude]);
    const seen = [];
    for (const turn of [0, 80, 110]) {
      if (turn) await turnBy(page, turn);
      await settle(page);
      const wanted = await onScreen(page, DOWN_THE_ROAD, pub);
      expect(between(await arrow(), wanted), `turned by ${turn}`).toBeLessThan(4);
      seen.push(wanted);
    }
    expect(between(seen[0], seen[1])).toBeGreaterThan(30);
    expect(between(seen[1], seen[2])).toBeGreaterThan(30);
    expect(errors).toEqual([]);
  });
});

// A town's Nearby tab, with everything on or only some of it: the raised town stays where it is, and all of it has pins there.
test.describe("The 3D Places map with a town's Nearby tab", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  const NEARBY = "/places/loughton/nearby/";
  const eye = ({ at, dist, yaw, pitch }) => [...at, dist, yaw, pitch].map((value) => Number(value.toFixed(2)));
  const press = (page, isMobile, [x, y]) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const grouped = (pins) => pins.filter((pin) => pin.count > 1 && pin.free).sort((a, b) => b.count - a.count);
  const alone = (pin) => pin.count === 1 && pin.free;
  const choose = (page, keys) => page.evaluate((chosen) => setOverviewFilters(chosen || everythingFilterKeys(), { persist: false }), keys);
  // What is painted on the town now: each group or pin by its place and its number, and how strongly it shows.
  const names = (page) => page.evaluate(() => {
    if (!placesMapPinned()) return [];
    return placesMap3d.painted.filter(({ screenPt }) => { const drop = placesMapPinDrop(screenPt); return !drop || drop.alpha > 0; }).map(({ worldPt, items }) => `${worldPt.x},${worldPt.y}:${items.length}`).sort();
  });
  // Everything that has no pin has a painted building of its own.
  const missing = (page) => page.evaluate(() => {
    const links = new Set(placesMap3d.map.monuments("loughton").map((mark) => mark.link));
    const on = new Set(placesMap3d.painted.flatMap(({ items }) => items));
    const without = MARKER_LOOKUP_TYPES.flatMap((type) => [...(activeIconLookup()[type] || [])]).filter((item) => !on.has(item));
    return { built: without.filter((item) => placesMapLinks(item).some((link) => links.has(link))).length, lost: without.filter((item) => !placesMapLinks(item).some((link) => links.has(link))).length };
  });

  test("the tab leaves the 3D town exactly where it is and drops the pins of everything on it, in groups that add up; a chip off stays there, and back on About they go @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    const before = await look(page);
    await tab(page, "Nearby").evaluate((link) => link.click());
    // Not a frame of a fall into the 2D map, nor of any move at all.
    for (let i = 0; i < 24; i += 1) {
      await page.clock.fastForward(FRAME);
      const now = await look(page);
      expect([now.mode, now.slug, now.opacity, now.covering, eye(now).join()]).toEqual(["town:loughton", null, 1, true, eye(before).join()]);
    }
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/$/);
    const all = await pinsOf(page);
    expectOnTheirPlaces(all);
    const listed = await page.evaluate(() => townScopePlaces(townCategoryScope()).length);
    expect(listed).toBeGreaterThan(300);
    const { built, lost } = await missing(page);
    expect(lost).toBe(0);
    expect(places(all) + built).toBe(listed);
    // Groups of several kinds of place have the face for that.
    expect(await page.evaluate(() => placesMap3d.painted.filter((marker) => marker.items.length > 1 && clusterPreviewEntries(marker).length > 1).length)).toBeGreaterThan(2);
    // One chip off, and then a few of them left: the same town, with the pins of just those. None of what goes is seen as a pin of its own.
    const faces = () => page.evaluate(() => {
      const { data } = els.overlayCanvas.getContext("2d").getImageData(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
      let marks = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 20) marks += 1;
      return marks;
    });
    for (const keys of [await page.evaluate(() => everythingFilterKeys().filter((key) => key !== "bus")), ["pubs", "plaques", "ponds_streams"]]) {
      const was = await faces();
      await choose(page, keys);
      const during = [];
      for (let i = 0; i < 16; i += 1) { await page.clock.fastForward(FRAME); during.push(await faces()); }
      expect(Math.max(...during), `${was}: ${during}`).toBeLessThan((was + during.at(-1)) * 1.1);
      // With few enough chosen the camera goes where three or more groups or pins of them stand in sight; of very many the town stays whole.
      const few = await page.evaluate(() => townScopePlaces(townCategoryScope()).length <= PLACES_MAP_FEW);
      // Its camera comes to rest, and then the pins with it.
      if (few) { await film(page, (frame) => !frame.moving); await settle(page); }
      const now = await look(page);
      expect([now.mode, now.covering]).toEqual(["town:loughton", true]);
      const pins = await pinsOf(page);
      expectOnTheirPlaces(pins);
      if (few) expect(pins.filter((pin) => pin.seen).length).toBeGreaterThanOrEqual(3);
      else expect(eye(now)).toEqual(eye(before));
      expect((await missing(page)).lost).toBe(0);
    }
    expect(places(await pinsOf(page))).toBeLessThan(places(all));
    await goTo(page, "/places/loughton/");
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(before));
    expect(await page.evaluate(() => placesMapStage().hasAttribute("data-pins"))).toBe(false);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a tap on a mixed group comes nearer until it parts, a place from there opens in 3D, and Back shows all of the town again with its first groups @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, NEARBY);
    await settle(page);
    let pins = await pinsOf(page);
    const [whole, first] = [await look(page), await names(page)];
    const most = grouped(pins)[0];
    expect(most.count).toBeGreaterThan(20);
    for (let taps = 0; taps < 4 && (taps < 1 || !pins.some(alone)); taps += 1) {
      const was = await look(page);
      const one = grouped(pins)[0];
      await press(page, isMobile, one.face);
      await rest(page, (at) => !at.moving);
      const now = await look(page);
      expect(now.mode).toBe("town:loughton");
      expect(now.dist).toBeLessThan(was.dist * 0.95);
      pins = await pinsOf(page);
      expectOnTheirPlaces(pins);
      const seen = pins.filter((pin) => pin.seen);
      expect(seen.length, "it has parted").toBeGreaterThan(1);
      expect(Math.max(...seen.map((pin) => pin.count))).toBeLessThan(one.count);
    }
    await press(page, isMobile, pins.find(alone).face);
    for (const at of await film(page, atPlace("loughton"))) expect([at.opacity, at.covering, at.slug]).toEqual([1, true, null]);
    expect(await page.evaluate(() => state.selected.type)).toBe("landmark");
    await back(page);
    await rest(page, pinned("loughton", NEARBY));
    expect(eye(await look(page))).toEqual(eye(whole));
    expect(await names(page)).toEqual(first);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("on one flight the groups change once: the old ones go as it sets off, and the new ones come as it lands and stay @desktop", async ({ page, isMobile }) => {
    await openMoving(page, NEARBY);
    await settle(page);
    const before = await names(page);
    await press(page, isMobile, grouped(await pinsOf(page))[0].face);
    const [seen, flight] = [[], []];
    for (let i = 0; i < 80 && !(seen.length > 5 && !flight.at(-1).moving); i += 1) {
      await page.clock.fastForward(17);
      seen.push(await names(page));
      flight.push(await look(page));
    }
    await settle(page);
    const after = await names(page);
    expect(after).not.toEqual(before);
    // At any time what is there is some of the old ones, or all of the new ones.
    const said = seen.map((now) => now.length).join();
    const [of] = [(some, all) => some.every((name) => all.includes(name))];
    for (const now of seen) expect(of(now, before) || JSON.stringify(now) === JSON.stringify(after), said).toBe(true);
    const changes = seen.filter((now, i) => i && JSON.stringify(now) !== JSON.stringify(seen[i - 1])).length;
    expect(changes, said).toBeLessThanOrEqual(2);
    // The new ones come in the last third of the way, and nothing changes once it has landed.
    const come = seen.findIndex((now) => JSON.stringify(now) === JSON.stringify(after));
    const down = landed(flight);
    expect(come, `${said}; down at ${down}`).toBeGreaterThan((down * 2) / 3);
    expect(come, `${said}; down at ${down}`).toBeLessThanOrEqual(down + 1);
  });

  test("under a finger the groups hold, those of the land that comes into sight join them, and they are made anew when the map is twice as near", async ({ page }) => {
    await openMoving(page, NEARBY);
    await settle(page);
    const { x, y } = onTheMap(page);
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
    const before = await names(page);
    await send("touchStart", [[x - 30, y], [x + 30, y]]);
    let last = before;
    const start = await look(page);
    const held = [];
    for (let i = 1; i <= 30; i += 1) {
      await send("touchMove", [[x - 30 - i * 2.5, y], [x + 30 + i * 2.5, y]]);
      await page.clock.fastForward(17);
      const now = await names(page);
      const near = start.dist / (await look(page)).dist;
      if (near < 1.8) { expect(before.every((name) => now.includes(name)), `${near.toFixed(2)} times nearer`).toBe(true); held.push(near); }
      last = now;
    }
    expect(held.length).toBeGreaterThan(5);
    expect(start.dist / (await look(page)).dist).toBeGreaterThan(2.2);
    for (let i = 0; i < 4; i += 1) await page.clock.fastForward(17);
    last = await names(page);
    expect(last, "made anew").not.toEqual(before);
    await send("touchEnd", []);
    await rest(page, (at) => !at.moving);
    expectOnTheirPlaces(await pinsOf(page));
  });

  test("walks or trails alone are the 2D map, and with other places beside them those have their pins on the 3D town @desktop", async ({ page }) => {
    const errors = await openMoving(page, NEARBY);
    await settle(page);
    await choose(page, ["walks", "pubs"]);
    await settle(page);
    expect((await look(page)).mode).toBe("town:loughton");
    const pins = await pinsOf(page);
    expect(places(pins) + await standingFor(page, LOOKUP)).toBe(await page.evaluate(() => activeIconLookup().landmark.size));
    await choose(page, ["walks"]);
    await film(page, gone);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    expect(await page.evaluate(() => placesMap3d.map.covering)).toBe(false);
    await choose(page, null);
    await rest(page, raised("loughton"));
    expectOnTheirPlaces(await pinsOf(page));
    expect(errors).toEqual([]);
  });

  test("every raised town has room above its land for a group of pins, so none that comes on to it is cut off @desktop", async ({ page }) => {
    await openReal(page, "/places/");
    for (const slug of await page.evaluate(() => placesMap3d.map.slugs)) {
      await chooseReal(page, slug);
      const above = await page.evaluate(() => Math.min(...placesMap3d.map.state.land.flat().map((at) => at[1])) - placesMap3d.insets.top);
      // A phone's town stands from the top of the map, with only the room for the pins over it.
      expect(above, slug).toBeGreaterThan(page.viewportSize().width < 600 ? 28 : 52);
    }
  });
});

// From the 2D map, another page or a link into a town: one move, at once, and never through the flat map (js/places-map.js, "The still picture").
test.describe("A town comes up at once", () => {
  test.use({ deviceScaleFactor: 1 });
  // The moves of the page itself, on the test's own clock like everything else.
  const stepped = (page) => page.addInitScript(() => {
    const animate = Element.prototype.animate;
    const all = new Set();
    Element.prototype.animate = function stepped(...what) { const move = animate.apply(this, what); move.pause(); all.add(move); return move; };
    window.__step = (ms) => {
      for (const move of all) {
        const end = move.effect.getComputedTiming().endTime;
        const at = Math.min(end, Number(move.currentTime || 0) + ms);
        if (at >= end) { all.delete(move); move.finish(); } else move.currentTime = at;
      }
    };
  });
  // How often the 2D map is painted from now on, but for the view that was there: that may be painted once more in the frame in which the town begins to come up over it.
  const countFlat = (page) => page.evaluate(() => {
    const view = () => JSON.stringify(state.viewport);
    const left = view();
    window.__flat = 0;
    const drew = window.placesMapDrew;
    window.placesMapDrew = () => { if (!placesMapCovering() && (window.__flat || view() !== left)) window.__flat += 1; drew(); };
  });
  const flat = (page) => page.evaluate(() => window.__flat);
  // Where the town is on the screen, and whether anything of the 2D map can still be seen or used.
  const at = (page) => page.evaluate(() => {
    const picture = document.querySelector(".places-map-still-picture");
    const { map, still } = placesMap3d;
    const box = picture ? picture.getBoundingClientRect() : null;
    const live = map && placesMap3d.mode !== "hidden" ? map.lies([]).town : null;
    return { covers: placesMapCovering(), still: Boolean(still) && still.slug, box: live && !still ? live.slice(0, 4).map((v) => Math.round(v * 10) / 10) : box && [box.x, box.y, box.width, box.height].map((v) => Math.round(v * 10) / 10) };
  });

  test("a town opened from Nearby for the first time springs up from the first frame, out of where it lies on that map, which is never seen at it @desktop", async ({ page }) => {
    await stepped(page);
    const { errors, arrive } = await openHeld(page, "/nearby");
    await settle(page);
    // A finger on the link has its picture on the way.
    await page.evaluate(() => placesMapAheadTown("loughton"));
    await page.waitForFunction(() => [...placesMap3d.stills.values()].every((image) => image.complete));
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await countFlat(page);
    await goTo(page, "/places/loughton/");
    const frames = [];
    for (let i = 0; i < 33; i += 1) {
      await page.clock.fastForward(20);
      await page.evaluate(() => window.__step(20));
      frames.push(await at(page));
    }
    expect(frames.every((frame) => frame.covers && frame.still === "loughton"), JSON.stringify(frames)).toBe(true);
    const moves = frames.slice(1, 27).map((frame, i) => frame.box.join() !== frames[i].box.join());
    expect(moves.every(Boolean), frames.map((frame) => frame.box.join()).join(" | ")).toBe(true);
    // From nearly flat, past its height and back to it.
    const tall = frames.map((frame) => frame.box[3]);
    expect(tall[0]).toBeLessThan(tall.at(-1) * 0.6);
    expect(Math.max(...tall)).toBeGreaterThan(tall.at(-1) * 1.08);
    expect(frames.at(-1).box).toEqual(frames.at(-2).box);
    // The live town takes its place.
    arrive();
    await page.clock.resume();
    await expect.poll(() => page.evaluate(() => { window.__step(100); return placesMap3d.mode === "town:loughton" && !placesMap3d.still; }), { timeout: 30000 }).toBe(true);
    expect(await flat(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("a town that is made leaps up at once while the 2D map is still on its way somewhere: there in 0.6 of a second, well past its height and back", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    await goTo(page, "/nearby");
    await film(page, gone);
    await page.evaluate(() => { placesMap3d.fingers.add(99); });
    await countFlat(page);
    await goTo(page, "/places/loughton/");
    const frames = [];
    for (let i = 0; i < 30; i += 1) { await page.clock.fastForward(40); frames.push(await look(page)); }
    expect(frames.every((frame) => frame.covering && frame.mode === "town:loughton")).toBe(true);
    const far = frames.map((frame) => frame.dist);
    const end = far.at(-1);
    far.slice(1, 12).forEach((now, i) => expect(now, far.map(Math.round).join()).not.toBe(far[i]));
    expect(Math.abs(far[Math.round(600 / 40)] / end - 1)).toBeLessThan(0.01);
    const high = frames.map((frame) => frame.high.loughton);
    expect(Math.max(...high), high.map((y) => y.toFixed(1)).join()).toBeGreaterThan(high.at(-1) * 1.3);
    expect(Math.max(...frames.map((frame) => frame.marks["lopping-hall"] || 0))).toBeGreaterThan(1.3);
    expect(await flat(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  for (const path of ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/pubs/"]) {
    test(`${path} opened by itself begins with the picture of the town, and the 2D map is never painted`, async ({ page }) => {
      await page.addInitScript(() => {
        window.__shown = 0;
        const each = () => {
          requestAnimationFrame(each);
          if (typeof placesMap3d === "undefined" || typeof state === "undefined" || !els.canvas) return;
          if (!window.__watched) {
            window.__watched = true;
            const drew = window.placesMapDrew;
            window.placesMapDrew = () => { if (placesMap3d.forced || !placesMapCovering()) window.__shown += 1; drew(); };
          }
        };
        requestAnimationFrame(each);
      });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let arrive;
      const held = new Promise((done) => { arrive = done; });
      await page.route(ENGINE, async (route) => { await held; await route.continue(); });
      await open(page, path, { engine: "real", motion: true, until: "domcontentloaded" });
      const picture = page.locator(".places-map-still.is-up img");
      await expect(picture).toBeVisible();
      expect(await picture.evaluate((img) => /town-loughton-(phone|wide)-light/.test(img.src))).toBe(true);
      arrive();
      await settled(page, path);
      await expect(page.locator(".places-map-still")).toHaveCount(0);
      expect(await page.evaluate(() => window.__shown)).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  for (const [device, options] of [["a phone", { viewport: { width: 390, height: 844 } }], ["a small phone", { viewport: { width: 360, height: 740 } }], ["a large phone", { viewport: { width: 430, height: 932 } }], ["a tablet", { viewport: { width: 820, height: 1180 } }], ["a large tablet", { viewport: { width: 1024, height: 1366 } }], ["a computer", { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false }], ["a large computer", { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false }]]) {
    test.describe(device, () => {
      test.use(options);
      test(`the live town lies within a pixel of its picture on ${device}`, async ({ page }) => {
        await openReal(page, "/places/loughton/");
        const off = await page.evaluate(async () => {
          const worst = {};
          for (const slug of ["loughton", "leytonstone", "theydon-bois", "buckhurst-hill"]) {
            await placesMap3d.map.prepare(`town:${slug}`);
            placesMap3d.map.enter({ slug, animate: false });
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            const [left, , right, bottom, land] = placesMap3d.map.lies([]).town;
            const still = placesMapStillTownBox(slug);
            worst[slug] = Math.max(...[[left, still.x + still.land[0]], [land, still.y + still.land[1]], [right, still.x + still.land[2]], [bottom, still.y + still.land[3]]].map(([a, b]) => Math.abs(a - b)));
          }
          return worst;
        });
        for (const [slug, by] of Object.entries(off)) expect(by, slug).toBeLessThan(1);
      });
    });
  }

  test("while the picture of a town is up, Settings leaves it there, another town takes its place, and the forest and the 2D map can be gone back to @desktop", async ({ page }) => {
    await open(page, "/places/loughton/", { hold: true, motion: true });
    const still = () => page.evaluate(() => placesMapStanding() && (placesMap3d.still.slug || placesMap3d.still.of));
    await expect.poll(still).toBe("loughton");
    await page.locator("#settingsToggle").click();
    await waitForFrames(page, 5);
    expect(await still()).toBe("loughton");
    await page.goBack();
    await expect.poll(still).toBe("loughton");
    await page.evaluate(() => chooseTown("epping"));
    await expect.poll(still).toBe("epping");
    await expect(page.locator(".places-map-still")).toHaveCount(1);
    await goTo(page, "/places/");
    await expect.poll(still).toBe("forest");
    await page.evaluate(() => chooseTown("epping"));
    await expect.poll(still).toBe("epping");
    await goTo(page, "/nearby");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    expect(await page.evaluate(() => placesMapCovering())).toBe(false);
    await goTo(page, "/places/epping/");
    await expect.poll(still).toBe("epping");
    await finishEngine(page);
    await expectTownPage(page, "epping");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
  });

  test("a device whose 3D map does not come after all has the 2D map in the place of the picture", async ({ page }) => {
    await open(page, "/places/loughton/", { engine: "broken", motion: true });
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    expect(await page.evaluate(() => placesMapCovering())).toBe(false);
  });
});

test.describe("The edge of a raised town from close to", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  // How high the cut side of the land is in the clear part of the map, in pixels: the most of it, or null where there is none. Looked at all along the
  // outline; what is behind the camera has its foot over its top.
  const edgeOf = (page) => page.evaluate(`(() => {
    const [left, top, right, bottom] = (${clearPart})();
    const { land: [ring], foot: [foot] } = placesMap3d.map.state;
    const high = ring.flatMap(([x, y], i) => {
      const j = (i + 1) % ring.length;
      const [a, b] = [foot[i][1] - y, foot[j][1] - ring[j][1]];
      if (a <= 0 || b <= 0) return [];
      return Array.from({ length: 24 }, (_, k) => k / 24).flatMap((u) => {
        const at = [x + (ring[j][0] - x) * u, y + (ring[j][1] - y) * u];
        return at[0] > left && at[0] < right && at[1] > top && at[1] < bottom ? [a + (b - a) * u] : [];
      });
    });
    return high.length ? Math.max(...high) : null;
  })()`);
  // Places all over the raised town's land, a third of a map unit apart: those inside its outline while all of it is in view.
  const chart = (page, slug) => page.evaluate(`(() => {
    const within = ${within.toString()};
    const [west, south, east, north] = loadedTownBySlug(${JSON.stringify(slug)}).bounds;
    const [across, down] = [0.00054, 0.00033];
    const all = Array.from({ length: Math.ceil((north - south) / down + 20) }, (_, j) => Array.from({ length: Math.ceil((east - west) / across + 20) }, (__, i) => [west + (i - 10) * across, south + (j - 10) * down])).flat();
    const { map } = placesMap3d;
    const [ring] = map.state.land;
    const at = map.lies(all).at;
    window.__land = all.filter((_, i) => within(at[i], ring));
  })()`);
  // How much of the clear part of the map is the town's land, in 12 by 12 cells, and whether all of its middle is.
  const landIn = (page) => page.evaluate(`(() => {
    const [left, top, right, bottom] = (${clearPart})();
    const N = 12;
    const cells = new Set();
    for (const [x, y] of placesMap3d.map.lies(window.__land).at) if (x > left && x < right && y > top && y < bottom) cells.add(Math.floor(((y - top) / (bottom - top)) * N) * N + Math.floor(((x - left) / (right - left)) * N));
    return { share: cells.size / N ** 2, middle: [5, 6].every((y) => [5, 6].every((x) => cells.has(y * N + x))) };
  })()`);
  // Nearer by a wheel over a point of the clear part, a frame at a time.
  async function closer(page, [x, y], times, each = null) {
    await page.mouse.move(x, y);
    const from = (await look(page)).dist;
    for (let i = 0; i < 80 && from / (await look(page)).dist < times; i += 1) {
      await page.mouse.wheel(0, -60);
      await page.clock.fastForward(FRAME);
      await each?.();
    }
    for (let i = 0; i < 30; i += 1) await page.clock.fastForward(FRAME);
  }
  // Hard, again and again, and then until it is at rest.
  async function drag(page, at, by, [dx, dy], times) {
    for (let i = 0; i < times; i += 1) {
      await page.mouse.move(at[0] - dx * by, at[1] - dy * by);
      await page.mouse.down();
      for (let k = 1; k <= 4; k += 1) { await page.mouse.move(at[0] + dx * by * (k / 2 - 1), at[1] + dy * by * (k / 2 - 1)); await page.clock.fastForward(FRAME); }
      await page.mouse.up();
      for (let k = 0; k < 8; k += 1) await page.clock.fastForward(FRAME);
    }
    await film(page, (now) => !now.moving, 80);
  }
  const middleOf = async (page) => { const [left, top, right, bottom] = await page.evaluate(`(${clearPart})()`); return { at: [(left + right) / 2, (top + bottom) / 2], half: Math.min(right - left, bottom - top) / 2 }; };
  async function raise(page, slug) {
    const errors = await openMoving(page, "/places/");
    await goTo(page, `/places/${slug}/`);
    await film(page, raised(slug));
    await second(page);
    return errors;
  }

  test("all of the cut earth is seen with the town at rest, and from close to a thin lip of it that never jumps @desktop", async ({ page, isMobile }) => {
    const errors = await raise(page, "loughton");
    const { at, half } = await middleOf(page);
    const rest = await edgeOf(page);
    expect(rest).toBeGreaterThan(isMobile ? 16 : 50);
    const start = await look(page);
    const seen = [{ nearer: 1, edge: rest }];
    // Near the southern edge, which is what stays in view.
    await closer(page, [at[0], at[1] + half * 0.5], 2.5, async () => {
      const edge = await edgeOf(page);
      if (edge !== null) seen.push({ nearer: start.dist / (await look(page)).dist, edge });
    });
    const said = seen.map(({ nearer, edge }) => `${nearer.toFixed(1)}: ${edge.toFixed(0)}`).join(", ");
    expect(seen.length, said).toBeGreaterThan(5);
    seen.slice(1).forEach(({ edge }, i) => expect(Math.abs(edge - seen[i].edge), said).toBeLessThan(isMobile ? 9 : 16));
    // The southern edge again and again, nearer each time.
    for (const times of [1.05, 1.8, 2.6]) {
      await closer(page, at, times);
      await drag(page, at, half * 0.7, [0, -1], 6);
      const edge = await edgeOf(page);
      expect(edge, `${(start.dist / (await look(page)).dist).toFixed(1)} times nearer`).toBeGreaterThan(18);
      expect(edge, `${(start.dist / (await look(page)).dist).toFixed(1)} times nearer`).toBeLessThan(35);
    }
    // And all of it again from where the town rests.
    await pill(page).click();
    await film(page, raised("loughton"));
    await second(page);
    expect(await edgeOf(page)).toBeCloseTo(rest, 0);
    expect(errors).toEqual([]);
  });

  test("dragged hard in every direction from close to, the middle of the map is still the town's land, and most of the rest is @desktop", async ({ page, isMobile }) => {
    const errors = await raise(page, "loughton");
    const { at, half } = await middleOf(page);
    await chart(page, "loughton");
    await closer(page, at, 3);
    // Zooming alone does not request mobile edge exploration: the ordinary close view still keeps most land in view.
    const beforePan = await landIn(page);
    expect(beforePan.middle).toBe(true);
    expect(beforePan.share).toBeGreaterThan(0.7);
    for (const [name, dx, dy] of [["south", 0, -1], ["east", -1, 0], ["north", 0, 1], ["west", 1, 0], ["south-west", 1, -1]]) {
      await drag(page, at, half * 0.7, [dx, dy], 5);
      const there = await look(page);
      const land = await landIn(page);
      expect(land.middle, name).toBe(true);
      // Only the phone's deliberate manual edge pan may show the adjacent rim while keeping a substantial majority
      // of the town and its middle. Desktop panning retains the original >70% containment.
      expect(there.up, name).toBe("loughton");
      await expect(page).toHaveURL(/\/places\/loughton\/$/);
      expect(land.share, name).toBeGreaterThan(isMobile ? 0.55 : 0.7);
      // It has come to rest there: nothing pulls it on.
      for (let i = 0; i < 10; i += 1) await page.clock.fastForward(FRAME);
      expect((await look(page)).at, name).toEqual(there.at);
    }
    expect(errors).toEqual([]);
  });

  test("a place by the edge of the land opens in the middle of the map all the same, and two fingers that only rest there do not move it", async ({ page }) => {
    const errors = await raise(page, "loughton");
    const place = await page.evaluate(() => {
      const [ring] = placesMap3d.map.state.land;
      const off = ([x, y]) => Math.min(...ring.map(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length];
        const u = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
        return Math.hypot(ax + (bx - ax) * u - x, ay + (by - ay) * u - y);
      }));
      const all = placesOf("loughton").map(({ findSlug, longitude, latitude }) => ({ findSlug, longitude, latitude, off: off(placesMap3d.map.place(longitude, latitude)) }));
      return all.sort((a, b) => a.off - b.off)[0];
    });
    expect(place.off, "it is by the edge").toBeLessThan(4);
    await goTo(page, `/find/${place.findSlug}/`);
    await film(page, atPlace("loughton"));
    const { at } = await middleOf(page);
    const where = () => page.evaluate(({ longitude, latitude }) => placesMap3d.map.place(longitude, latitude), place);
    // Looked at close to, its painted building stands in the middle: the foot of it, where the place is, half its height below.
    // Its building is what is looked at, and may stand a little along its road from the place itself (spots.json).
    const [x, y] = await page.evaluate((slug) => placesMap3d.map.spots().find((spot) => spot.link.includes(slug))?.at, place.findSlug) || await where();
    const [, top, , bottom] = await page.evaluate(`(${clearPart})()`);
    expect(Math.abs(x - at[0])).toBeLessThan(4);
    expect(y - at[1]).toBeGreaterThan(-4);
    expect(y - at[1]).toBeLessThan((bottom - top) * 0.2);
    const still = await look(page);
    await fingers(page, Array.from({ length: 12 }, () => [[at[0] - 60, at[1] - 40], [at[0] + 60, at[1] - 40]]));
    await second(page);
    const now = await look(page);
    expect([now.at, now.dist, now.visiting]).toEqual([still.at, still.dist, true]);
    expect(errors).toEqual([]);
  });
});

// On a laptop the list of towns stands beside the map: pointing at a town in it is pointing at the town.
async function openList(page) {
  await expect(page.locator(".forest-about [data-forest-town]").first()).toBeVisible();
  await settle(page);
}

test.describe("The 3D Places map, a town pointed at in the list", () => {
  test.use({ deviceScaleFactor: 1 });
  const row = (page, slug) => page.locator(`.forest-about [data-forest-town="${slug}"]`);
  // How high each town stands that is not flat on the ground.
  const heights = (page) => page.evaluate(() => Object.fromEntries(placesMap3d.map.state.towns.filter((town) => Math.abs(town.y) > 0.4).map((town) => [town.slug, Math.round(town.y * 10) / 10])));
  const risen = async (page) => Object.keys(await heights(page));
  const moveOn = async (page, ms) => { for (let i = 0; i < ms / 50; i += 1) await page.clock.fastForward(50); };

  test("the town whose row the mouse is on rises as it does under the mouse on the map, and comes down when that leaves @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "there is nothing to point with on a phone");
    const errors = await openMoving(page, "/places/");
    await openList(page);
    // On the map itself first, for how far that lifts it, and that its name comes.
    const at = await page.evaluate(() => { const { centre } = loadedTownBySlug("epping"); return placesMap3d.map.place(centre.lon, centre.lat); });
    await page.mouse.move(...at);
    await moveOn(page, 1500);
    const { epping } = await heights(page);
    expect(epping).toBeGreaterThan(3);
    const named = (await page.evaluate(() => placesMap3d.map.state.names)).length;
    await page.mouse.move(4, 300);
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual([]);

    await row(page, "epping").hover();
    await moveOn(page, 1500);
    expect(Object.keys(await heights(page))).toEqual(["epping"]);
    expect((await heights(page)).epping).toBeCloseTo(epping, 1);
    expect((await page.evaluate(() => placesMap3d.map.state.names)).length).toBe(named);

    // Over the gap between two rows it stays up, and the next row's town takes its place.
    const [above, below] = [await row(page, "epping").boundingBox(), await row(page, "buckhurst-hill").boundingBox()];
    await page.mouse.move(above.x + above.width / 2, (above.y + above.height + below.y) / 2);
    await moveOn(page, 100);
    expect((await heights(page)).epping).toBeGreaterThan(epping * 0.9);
    await row(page, "buckhurst-hill").hover();
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual(["buckhurst-hill"]);

    // The mouse on the map wins, and off both of them nothing is up.
    await page.mouse.move(...at, { steps: 4 });
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual(["epping"]);
    await row(page, "buckhurst-hill").hover();
    await moveOn(page, 1500);
    await page.mouse.move(4, 300);
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("the keyboard's focus on a row lifts its town too, and a click takes that town on up without letting it down @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "there is nothing to point with on a phone");
    const errors = await openMoving(page, "/places/");
    await openList(page);
    await row(page, "loughton").focus();
    await page.keyboard.press("Tab");
    const second = await page.evaluate(() => document.activeElement.dataset.forestTown);
    expect(second).toBeTruthy();
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual([second]);

    await row(page, "loughton").hover();
    await moveOn(page, 1500);
    const { loughton } = await heights(page);
    await page.mouse.down();
    await page.mouse.up();
    let least = Infinity;
    for (let i = 0; i < 200 && !raised("loughton")(await look(page)); i += 1) {
      await page.clock.fastForward(50);
      least = Math.min(least, (await heights(page)).loughton || 0);
    }
    expect(raised("loughton")(await look(page))).toBe(true);
    expect(least).toBeGreaterThan(loughton * 0.9);
    // On the town's own page a row is a neighbour's, and nothing happens on the map for it.
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    const stands = await heights(page);
    await page.locator(".town-neighbour").first().hover();
    await moveOn(page, 1000);
    expect(await heights(page)).toEqual(stands);
    expect(errors).toEqual([]);
  });
});

test.describe("The 3D Places map, rows of trees", () => {
  test.use({ deviceScaleFactor: 1 });

  test("a double row of trees stands along the road across Theydon Bois' green, with the whole town in view and from close to", async ({ page }) => {
    await openReal(page, "/places/theydon-bois/");
    // The two ends of the road, in degrees and in the map's own units.
    const ends = [[0.09612, 51.67108], [0.09965, 51.67175]];
    const rows = () => page.evaluate((road) => {
      const [a, b] = road.map(([lon, lat]) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000]);
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const at = ([x, y]) => [((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / long, ((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / long];
      const near = placesMap3d.map.woods("theydon-bois").map(({ from, high, tall }) => ({ along: at(from)[0], off: at(from)[1], high, tall })).filter((q) => q.along > 0 && q.along < long);
      const beside = near.filter((q) => Math.abs(q.off) < 0.2).sort((p, q) => p.along - q.along);
      return { long, onRoad: beside.filter((q) => Math.abs(q.off) < 0.06).length, against: near.filter((q) => Math.abs(q.off) >= 0.2 && Math.abs(q.off) < 0.45).length, sides: [-1, 1].map((side) => beside.filter((q) => Math.sign(q.off) === side)) };
    }, ends);
    const ppu = () => page.evaluate(() => placesMap3d.map.state.ppu);
    // `apart`: how much of the way to the next tree a crown may take at most.
    const expectRows = async (least, apart, alone = true) => {
      const { long, onRoad, against, sides } = await rows();
      expect(onRoad).toBe(0);
      // From close to, the recorded trees of the green are there too.
      if (alone) expect(against).toBe(0);
      for (const side of sides) {
        expect(side.length).toBeGreaterThanOrEqual(least);
        const steps = side.slice(1).map((q, i) => q.along - side[i].along);
        expect(Math.max(...steps)).toBeLessThan(Math.min(...steps) * 1.25);
        expect(side.at(-1).along - side[0].along).toBeGreaterThan(long / 2);
        const tall = side.map((q) => q.high);
        expect(Math.max(...tall)).toBeLessThan(Math.min(...tall) * 1.2);
        // A crown is three quarters as wide as its tree is tall.
        expect(Math.max(...tall) * 0.75).toBeLessThan(Math.min(...steps) * apart);
      }
      return { trees: Math.min(...sides.map((side) => side.length)), tall: Math.min(...sides.flat().map((q) => q.high)) };
    };
    // From far off they are few and large, so that the avenue is noticed: the crowns may just touch, and each is still told from the next.
    const whole = await expectRows(4, 1.15);
    const from = await ppu();
    for (let i = 0; i < 40 && (await ppu()) < Math.max(150, from * 4); i += 1) {
      const [x, y] = await page.evaluate((spot) => placesMap3d.map.lies([spot]).at[0], [0.0979, 51.6714]);
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, -120);
      await settled(page, "/places/theydon-bois/");
    }
    expect(await ppu()).toBeGreaterThan(from * 3);
    // From near all of them are there, smaller, with a gap between each and the next.
    const near = await expectRows(8, 1, false);
    expect(near.trees).toBeGreaterThan(whole.trees);
    expect(near.tall).toBeLessThan(whole.tall * 0.75);
  });
});

test.describe("The 3D Places map, the name of a town that is left", () => {
  test.use({ deviceScaleFactor: 1 });
  // The pill of a town's name while the town is pointed at, and of one that is only there.
  const PILLS = { light: { pointed: [31, 74, 40], plain: [255, 254, 250] }, dark: { pointed: [226, 188, 84], plain: [24, 29, 35] } };
  // Each name as it is painted now. `strong`: how much of it is there. `look`: the colour of its pill, from 0 plain to 1 pointed at. `large`: how
  // many pixels it takes. Most of what is inside a name is its pill, so the middle one of all of them is always that.
  const named = (page, colours) => page.evaluate(({ pointed, plain }) => {
    const canvas = document.querySelector(".places-map-3d-names");
    const read = (x, y, w, h) => { const { data } = canvas.getContext("2d").getImageData(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); return Array.from({ length: data.length / 4 }, (_, i) => data.subarray(i * 4, i * 4 + 4)); };
    const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];
    const way = pointed.map((c, i) => c - plain[i]);
    const whole = way.reduce((sum, c) => sum + c * c, 0);
    return Object.fromEntries(placesMap3d.map.state.names.map(({ slug, box: [x, y, w, h] }) => {
      const inside = read(x, y, w, h);
      const strong = middle(inside.map((dot) => dot[3]));
      const look = middle(inside.filter((dot) => Math.abs(dot[3] - strong) <= 2 + strong * 0.05).map((dot) => way.reduce((sum, c, k) => sum + c * (dot[k] - plain[k]), 0) / whole));
      const large = read(x - w * 0.1, y - h * 0.1, w * 1.2, h * 1.2).filter((dot) => dot[3] >= strong * 0.9).length;
      return [slug, { look, large, strong: strong / 255 }];
      // Of less than this there is no telling the colour.
    }).filter(([, { strong }]) => strong > 0.05));
  }, colours);
  // What is painted in every frame of so long.
  async function watch(page, colours, ms = 700) {
    const frames = [];
    for (let t = 0; t < ms; t += 17) {
      await page.clock.fastForward(17);
      frames.push(await named(page, colours));
    }
    return frames;
  }
  const seenOf = (frames, slug) => frames.map((names) => names[slug]).filter(Boolean);

  for (const theme of ["light", "dark"]) {
    test(`with a mouse it goes as it was, in the colours and the size of a town that is pointed at, in the ${theme} @desktop`, async ({ page, isMobile }) => {
      test.skip(isMobile, "there is nothing to point with on a phone");
      await page.emulateMedia({ colorScheme: theme });
      const errors = await openMoving(page, "/places/");
    await openList(page);
      const colours = PILLS[theme];
      const at = (slug) => page.evaluate((wanted) => { const { centre } = loadedTownBySlug(wanted); return placesMap3d.map.place(centre.lon, centre.lat); }, slug);
      const [epping, loughton] = [await at("epping"), await at("loughton")];
      const away = () => page.mouse.move(4, 300);
      const pointAt = async (spot) => { await page.mouse.move(...spot); return (await watch(page, colours, 900)); };
      const there = (await pointAt(epping)).at(-1).epping;
      expect(there.look).toBeGreaterThan(0.9);
      expect(there.strong).toBe(1);

      // Every frame from when the pointer leaves until there is nothing of it.
      const goes = (frames, slug) => {
        const seen = seenOf(frames, slug);
        expect(seen.length, `${slug}: frames in which it fades`).toBeGreaterThan(4);
        expect(seen.filter(({ strong }) => strong < 0.9).length, `${slug}: it fades`).toBeGreaterThan(2);
        expect(frames.at(-1)[slug], `${slug}: gone in the end`).toBeUndefined();
        for (const { look, strong } of seen) expect(look, `${slug}: the colour of its pill with ${strong} of it there`).toBeGreaterThan(0.8);
        return seen;
      };
      await away();
      for (const { large, strong } of goes(await watch(page, colours), "epping")) expect(large / there.large, `its size with ${strong} of it there`).toBeGreaterThan(0.9);

      // From one town straight to the next: the one goes, the other comes, and neither is ever plain.
      await pointAt(epping);
      await page.mouse.move(...loughton);
      const change = await watch(page, colours);
      goes(change, "epping");
      for (const { look } of seenOf(change, "loughton")) expect(look, "the next town's name as it comes").toBeGreaterThan(0.8);
      expect(change.at(-1).loughton.strong).toBe(1);

      // Back on a town whose name is still going: it comes back as it went.
      await away();
      const start = await watch(page, colours, 80);
      expect(start.at(-1).loughton.strong).toBeLessThan(0.9);
      await page.mouse.move(...loughton);
      const again = await watch(page, colours);
      for (const { look } of [...seenOf(start, "loughton"), ...seenOf(again, "loughton")]) expect(look, "a name that comes back").toBeGreaterThan(0.8);
      expect(again.at(-1).loughton.strong).toBe(1);
      await away();
      goes(await watch(page, colours), "loughton");

      // And the same from the list of towns.
      await page.locator('.forest-about [data-forest-town="epping"]').hover();
      expect((await watch(page, colours, 900)).at(-1).epping.look).toBeGreaterThan(0.9);
      await away();
      goes(await watch(page, colours), "epping");
      expect(errors).toEqual([]);
    });
  }

  test("on a phone, where it stays, it turns back softly once the finger has gone on to move the map", async ({ page, isMobile }) => {
    test.skip(!isMobile, "with a mouse the names come and go");
    const errors = await openMoving(page, "/places/");
    await settle(page);
    const colours = PILLS.light;
    await expect.poll(async () => { await page.clock.fastForward(100); return (await named(page, colours)).loughton?.strong; }).toBe(1);
    expect((await named(page, colours)).loughton.look).toBeLessThan(0.1);
    const [x, y, w, h] = await page.evaluate(() => placesMap3d.map.state.names.find(({ slug }) => slug === "loughton").box);
    const touch = await page.context().newCDPSession(page);
    const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py]) => ({ x: px, y: py, id: 0 })) });
    await send("touchStart", [[x + w / 2, y + h / 2]]);
    const held = await watch(page, colours, 300);
    expect(held.at(-1).loughton.look).toBeGreaterThan(0.9);
    await send("touchMove", [[x + w / 2, y + h / 2 + 14]]);
    const looks = [held.at(-1), ...(await watch(page, colours, 900))].map((names) => names.loughton.look);
    await send("touchEnd", []);
    expect(looks.at(-1)).toBeLessThan(0.1);
    looks.slice(1).forEach((look, i) => expect(looks[i] - look, `frame ${i + 1} of the way back`).toBeLessThan(0.4));
    expect(errors).toEqual([]);
  });
});

test.describe("The seams between the towns", () => {
  test.use({ deviceScaleFactor: 1 });

  // What the page shows along a straight line of the land, one colour for each pixel of the page.
  const colours = async (page, line) => {
    const shot = await page.screenshot({ scale: "css" });
    return page.evaluate(async ([png, ends]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      const [[ax, ay], [bx, by]] = placesMap3d.map.lies(ends).at;
      const n = Math.round(Math.hypot(bx - ax, by - ay));
      return Array.from({ length: n + 1 }, (_, i) => [...context.getImageData(Math.round(ax + ((bx - ax) * i) / n), Math.round(ay + ((by - ay) * i) / n), 1, 1).data].slice(0, 3));
    }, [shot.toString("base64"), line]);
  };
  // The longest stretch of it, within 4 pixels of the border in its middle, that is much darker than the whole line is: in pixels.
  const darkest = (line) => {
    const light = line.map(([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1);
    const usual = [...light].sort((a, b) => a - b)[Math.floor(light.length * 0.6)];
    const middle = Math.floor(light.length / 2);
    return light.slice(middle - 4, middle + 5).reduce(([most, now], v) => (v < usual * 0.72 ? [Math.max(most, now + 1), now + 1] : [most, 0]), [0, 0])[0];
  };

  test("where two towns meet there is one thin line and no ditch, and a road goes straight on over it", async ({ page }) => {
    // Wanstead and Woodford: over a road, and over the grass beside it.
    const road = [[0.02013, 51.58443], [0.02086, 51.58637]];
    const grass = [[0.02522, 51.58415], [0.02651, 51.58599]];
    await openReal(page, "/places/");
    await page.addStyleTag({ content: ".places-map-3d-names { visibility: hidden }" });
    const [x, y] = await page.evaluate((at) => placesMap3d.map.lies([at]).at[0], [0.0225, 51.5852]);
    await page.mouse.move(x, y);
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => placesMap3d.map.state.ppu > 5.5 && !placesMap3d.map.state.moving);
    // The town under the mouse rises: away from the land all of them lie level.
    await page.mouse.move(page.viewportSize().width - 100, 40);
    await page.waitForFunction(() => placesMap3d.map.state.towns.every((town) => Math.abs(town.y) < 0.001) && !placesMap3d.map.state.moving);
    await startDrawing(page);
    // The map is at rest, and draws nothing until something asks it to: the app's word of no buses does. Until then there is no line there at all.
    await page.evaluate(() => placesMap3d.map.buses([]));
    for (const [what, line] of Object.entries({ road, grass })) {
      await expect(async () => {
        const seen = await colours(page, line);
        const wide = darkest(seen);
        expect(wide, `${what}: ${seen.map(String).join(" ")}`).toBeGreaterThan(0);
        expect(wide, `${what}: ${seen.map(String).join(" ")}`).toBeLessThanOrEqual(3);
      }).toPass({ timeout: 15000 });
    }
  });
});

// A place that is open in 3D while the reader is far from its town.
test.describe("The 3D Places map shows the way to a place that is far away", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const LIBRARY = "/plaques/leyton-library/";
  // Loughton station, the next town, and the fields to the east that are on the app's map but on no town's land.
  const LOUGHTON = { latitude: 51.6417, longitude: 0.0555, accuracy: 5 };
  const LEYTONSTONE = { latitude: 51.5683, longitude: 0.0083, accuracy: 5 };
  const FIELDS = { latitude: 51.617, longitude: 0.117, accuracy: 5 };
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: LOUGHTON });

  const far = (page) => page.evaluate(`(() => {
    const { map } = placesMap3d;
    const dpr = pixelRatio();
    const { up, towns, dist, away, moving, you, names } = map.state;
    const points = placesMapGuides() ? placesMapRoute(selectedRoutePoints(selectedCompassTarget())).flat() : [];
    return {
      up, dist, away, moving, you: you && you.foot, names: names.length, there: towns.filter(({ there }) => there === 1).length, all: towns.length,
      pin: state.selected ? map.place(state.selected.item.longitude, state.selected.item.latitude) : null,
      line: points.map(placesMapToScreen).map(({ x, y }) => [x / dpr, y / dpr]), box: (${clearPart})(),
      // How much of the clear part's width the land takes.
      land: (() => { const xs = map.state.land.flat().map(([x]) => x); return Math.max(...xs) - Math.min(...xs); })(),
    };
  })()`);
  const go = async (page, ms = 3000) => { for (let i = 0; i < ms / 50; i += 1) await page.clock.fastForward(50); };
  function expectInView({ you, pin, line, box: [left, top, right, bottom] }, what) {
    const inside = ([x, y], tall) => x > left - 1 && x < right + 1 && y < bottom + 1 && y - tall > top - 1;
    expect({ you: Boolean(you) && inside(you, 50), pin: inside(pin, 48), line: line.length > 1 && line.every((point) => inside(point, 0)) }, `${what}: ${JSON.stringify({ you, pin, box: [left, top, right, bottom] })}`).toEqual({ you: true, pin: true, line: true });
  }
  // Places first, and from there into Leyton. What the route needs comes once another screen than Places is open.
  async function openLeyton(page) {
    const errors = await openMoving(page, "/places/");
    await goTo(page, "/places/leyton/");
    await expect.poll(async () => {
      await go(page, 500);
      return page.evaluate(() => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && Boolean(state.buildingsLoaded); });
    }, { timeout: 30000 }).toBe(true);
    await go(page);
    return errors;
  }
  test("a town that the reader walks into over its border has its streets, as one that is opened does", async ({ page, context }) => {
    const errors = await openMoving(page, "/places/");
    // Only the fix is waited for: Places holds the roads and paths that a route would need (test/e2e/150-places-3d-flat-layers.spec.js).
    await expect.poll(async () => {
      await go(page, 500);
      return page.evaluate(() => hasRealLocation());
    }, { timeout: 30000 }).toBe(true);
    // On to a place in a town while that is still rising, from far off: the others come up round it before it has landed.
    await goTo(page, "/places/leyton/");
    await go(page, 200);
    await goTo(page, LIBRARY);
    await go(page, 5000);
    expect((await far(page)).up).toBeNull();
    // Three hundred metres into Leyton over its border with Leytonstone, as in the test of that border below.
    const at = await page.evaluate(() => {
      const [leyton, other] = ["leyton", "leytonstone"].map(loadedTownBySlug);
      const latitude = 51.5662;
      let lon = -0.012;
      while (lon < 0.028 && !(!pointInTown(leyton, lon, latitude) && pointInTown(other, lon, latitude) && pointInTown(leyton, lon - 2e-5, latitude))) lon += 1e-5;
      return { latitude, longitude: lon - 300 / (111320 * Math.cos((latitude * Math.PI) / 180)), accuracy: 5 };
    });
    await context.setGeolocation(at);
    await page.evaluate((coords) => {
      applyLocationFix({ coords: { speed: null, ...coords } }, { preserveSelection: true });
      requestDraw();
    }, at);
    await go(page, 5000);
    expect((await far(page)).up).toBe("leyton");
    await expect.poll(async () => { await go(page, 300); return page.evaluate(() => placesMap3d.map.state.streets.map(({ slug }) => slug)); }).toContain("leyton");
    expect(errors).toEqual([]);
  });

  async function openLibrary(page) {
    const errors = await openLeyton(page);
    const town = await far(page);
    expect(town.up).toBe("leyton");
    await goTo(page, LIBRARY);
    await go(page);
    return { errors, town };
  }

  test("from Loughton, from the next town and from off the land, the reader, all of the way and the place are in the clear part of the map, with every town there @desktop", async ({ page, context }) => {
    const { errors } = await openLibrary(page);
    const seen = [];
    for (const [at, name] of [[LOUGHTON, "Loughton"], [LEYTONSTONE, "Leytonstone"], [FIELDS, "the fields"]]) {
      await context.setGeolocation(at);
      await page.waitForFunction(({ latitude }) => Math.abs(state.rawUserLocation.latitude - latitude) < 1e-6, at);
      await go(page, 4000);
      const now = await far(page);
      expectInView(now, name);
      expect({ up: now.up, there: now.there, away: now.away, names: now.names }, name).toEqual({ up: null, there: now.all, away: false, names: 0 });
      seen.push(now);
    }
    expect(seen[1].dist, "nearer for a reader who is nearer").toBeLessThan(seen[0].dist / 2);
    expect(seen[2].land, "the land is no speck").toBeGreaterThan((seen[2].box[2] - seen[2].box[0]) * 0.4);
    await expect(pill(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("the camera draws out in one movement as the other towns come up, never over the 2D map, and Back is the same back to the town as it was", async ({ page }) => {
    const errors = await openLeyton(page);
    const frames = async () => {
      const seen = [];
      for (let i = 0; i < 40; i += 1) {
        await page.clock.fastForward(33);
        seen.push(await page.evaluate(() => { const { dist, fade, clear, p } = placesMap3d.map.state; return { dist, covering: placesMap3d.map.covering, fade, clear, p }; }));
      }
      return seen;
    };
    const town = await far(page);
    await goTo(page, LIBRARY);
    const out = await frames();
    await go(page);
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL(/\/places\/leyton\/$/);
    const back = await frames();
    await go(page);
    for (const { covering, fade, p } of [...out, ...back]) expect({ covering, fade, p }).toEqual({ covering: true, fade: 1, p: 0 });
    out.slice(1).forEach(({ dist }, i) => expect(dist, `frame ${i + 1} of the way there`).toBeGreaterThan(out[i].dist * 0.99));
    back.slice(1).forEach(({ dist }, i) => expect(dist, `frame ${i + 1} of the way back`).toBeLessThan(back[i].dist * 1.01));
    const now = await far(page);
    expect(now.up).toBe("leyton");
    expect(now.there).toBe(1);
    expect(Math.abs(now.dist - town.dist)).toBeLessThan(0.5);
    expect(errors).toEqual([]);
  });

  test("a hand can go down to the houses round the place, and the way-back pill brings all of the way back", async ({ page }) => {
    const { errors } = await openLibrary(page);
    const before = await far(page);
    const { x, y } = await page.evaluate(() => { const { left, top } = placesMapStage().getBoundingClientRect(); const [px, py] = placesMap3d.map.place(state.selected.item.longitude, state.selected.item.latitude); return { x: left + px, y: top + py }; });
    // As a trackpad's pinch comes: with a finger's worth each frame.
    for (let i = 0; i < 24; i += 1) {
      await page.evaluate(([clientX, clientY]) => document.querySelector("#placesMapStage canvas").dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX, clientY, deltaY: -30, ctrlKey: true })), [x, y]);
      await page.clock.fastForward(33);
    }
    await go(page, 1500);
    const near = await far(page);
    expect(near.dist).toBeLessThan(before.dist / 15);
    await expect(pill(page)).toBeVisible();
    await expect(pill(page)).toContainText("Back to route");
    await pill(page).click();
    await go(page);
    const now = await far(page);
    expectInView(now, "back");
    expect(Math.abs(now.dist / before.dist - 1)).toBeLessThan(0.05);
    expect(errors).toEqual([]);
  });

  test("a reader at the border of the town does not send the map back and forth: it changes once they are well past it", async ({ page, context }) => {
    const { errors } = await openLibrary(page);
    // Points on one line over the border between Leyton and Leytonstone, so many metres past it: more is further into Leytonstone.
    const at = await page.evaluate(() => {
      const [leyton, other] = ["leyton", "leytonstone"].map(loadedTownBySlug);
      const spots = [];
      for (let k = 0; k < 4000; k += 1) spots.push(-0.012 + k * 1e-5);
      const latitude = 51.5662;
      const crossing = spots.find((lon) => !pointInTown(leyton, lon, latitude) && pointInTown(other, lon, latitude) && pointInTown(leyton, lon - 2e-5, latitude));
      return { latitude, crossing };
    });
    expect(at.crossing, "the border is there").toBeTruthy();
    const walk = async (metres) => {
      const longitude = at.crossing + metres / (111320 * Math.cos((at.latitude * Math.PI) / 180));
      // The browser says so too, or it would have them back in Loughton with its next fix.
      await context.setGeolocation({ latitude: at.latitude, longitude, accuracy: 5 });
      await page.evaluate((coords) => {
        applyLocationFix({ coords: { accuracy: 5, speed: null, ...coords } }, { preserveSelection: true });
        requestDraw();
      }, { latitude: at.latitude, longitude });
      await go(page, 1300);
      return (await far(page)).there;
    };
    const { all } = await far(page);
    expect(await walk(300)).toBe(all);
    expect([await walk(20), await walk(-20), await walk(20)], "to and fro over it").toEqual([all, all, all]);
    expect(await walk(-300), "in the town").toBe(1);
    expect([await walk(20), await walk(-20)], "to and fro over it").toEqual([1, 1]);
    expect(await walk(300), "out of it").toBe(all);
  });
});

test.describe("The 3D Places map, straight from the homepage's forest", () => {
  // This device's own graphics are not forced here, so by itself it gets the 2D map. The homepage's note that its 3D forest was up counts instead.
  test("a town chosen there comes up in 3D with no 2D map first, once: the next visit finds out about the device by itself @desktop", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // How often the 2D map is painted where it can be seen.
    await page.addInitScript(() => {
      window.__shown = 0;
      const wait = () => {
        if (typeof placesMap3d === "undefined" || typeof state === "undefined" || !els.canvas) { requestAnimationFrame(wait); return; }
        const drew = window.placesMapDrew;
        window.placesMapDrew = () => { if (!placesMapCovering()) window.__shown += 1; drew(); };
      };
      requestAnimationFrame(wait);
    });
    const shown = () => page.evaluate(() => window.__shown);
    await page.goto("/css/base.css");
    await page.evaluate(() => sessionStorage.setItem("ff-from-forest", "loughton"));
    await open(page, "/places/loughton/", { force: false, motion: true, hold: true });
    await expect(page.locator(".places-map-still.is-up img")).toHaveAttribute("src", /\/town-loughton-/);
    await finishEngine(page);
    await expectTownPage(page, "loughton");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    expect((await calls(page)).filter((call) => /^(open|enter)/.test(call))).toEqual(["enter:loughton"]);
    expect(await shown()).toBe(0);
    expect(await page.evaluate(() => sessionStorage.getItem("ff-from-forest"))).toBeNull();
    await page.reload();
    await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
    await expect.poll(shown).toBeGreaterThan(0);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

// What a reader can come to that the snapshots above do not show.
for (const theme of ["light", "dark"]) {
  test.describe(`The 3D Places map's other states, ${theme}`, () => {
    test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-10T12:00:00Z"));
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
    });
    const png = (name) => `places-3d-${name}${theme === "dark" ? "-dark" : ""}.png`;
    // Until the picture is as fine as it gets and no frame of it is being drawn any more. With a way shown it goes on being drawn, to turn with the
    // phone, and is the same picture every time.
    async function finished(page) {
      await page.waitForFunction(() => { const { detailed, moving, fade } = placesMap3d.map.state; return detailed && !moving && fade === 1; });
      if (await page.evaluate(() => Boolean(placesMap3d.map.state.guide))) { await waitForUiToSettle(page); return; }
      const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
      let before = -1;
      await expect.poll(async () => { const was = before; before = await frames(); return before === was; }, { intervals: [500] }).toBe(true);
      await waitForUiToSettle(page);
    }
    async function show(page, path, { unseen = false } = {}) {
      await openReal(page, path, { drawn: true, unseen });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    }
    // The reader's own hand on it, as a trackpad pinches.
    async function goIn(page, by = -90) {
      const { x, y } = onTheMap(page);
      await page.evaluate(([clientX, clientY, deltaY]) => document.querySelector("#placesMapStage canvas").dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX, clientY, deltaY, ctrlKey: true })), [x, y, by]);
      await page.waitForFunction(() => { const { away, moving } = placesMap3d.map.state; return away && !moving; });
    }

    for (const [name, what, sees] of [["you", "a pub in the reader's own town, with them and the way to it", { from: "/places/loughton/pubs/", to: "/find/the-plume-of-feathers/", up: "loughton" }], ["far", "a place far from the reader, with the way there over the whole forest", { from: "/places/leyton/", to: "/plaques/leyton-library/", up: null }]]) {
      test.describe(name, () => {
        test.use({ permissions: ["geolocation"], geolocation: name === "you" ? { latitude: 51.655241, longitude: 0.0628, accuracy: 5 } : { latitude: 51.6417, longitude: 0.0555, accuracy: 5 } });
        async function guided(page) {
          // Far from a town that was opened by its own address, the rest of the forest is still to be made.
          await show(page, sees.from, { unseen: true });
          await expect.poll(() => page.evaluate(() => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && Boolean(state.buildingsLoaded); }), { timeout: 30000 }).toBe(true);
          await goTo(page, sees.to);
          if (!sees.up) {
            await page.waitForFunction(() => placesMap3d.map.has("forest"));
            await putOnScreen(page);
          }
          await expect.poll(() => page.evaluate(() => { const { up, you, guide } = placesMap3d.map.state; return { up, you: Boolean(you), guide: Boolean(guide), routed: !selectedRouteIsFallback(selectedCompassTarget()) }; })).toEqual({ up: sees.up, you: true, guide: true, routed: true });
          await finished(page);
        }
        // A way in the reader's own town is put on the screen only once all is set out. A far one is there already.
        async function shown(page) {
          if (!sees.up) return;
          await showNow(page);
          await finished(page);
        }
        test(`snapshot: ${what}, ${theme}`, async ({ page }) => {
          await guided(page);
          await shown(page);
          await expect(page).toHaveScreenshot(png(`way-${name}`));
        });
        if (name === "you") {
          test(`snapshot: the way back to the route on the 3D town, ${theme}`, async ({ page }) => {
            await guided(page);
            await goIn(page);
            await expect(pill(page)).toHaveText(/^\s*Back to route\s*$/);
            await finished(page);
            await shown(page);
            await expect(page).toHaveScreenshot(png("back-route"));
          });
        }
      });
    }

    test(`snapshot: the way back to all of the 3D town, ${theme}`, async ({ page }) => {
      await show(page, "/places/loughton/");
      await goIn(page);
      await expect(pill(page)).toHaveText(/^\s*Back to Loughton\s*$/);
      await finished(page);
      await expect(page).toHaveScreenshot(png("back-town"));
    });

    test(`snapshot: the way back to a place on the 3D town, ${theme}`, async ({ page }) => {
      await show(page, "/places/loughton/pubs/");
      await goTo(page, "/find/gunmakers-arms/");
      await page.waitForFunction(() => placesMap3d.map.state.visiting && !placesMap3d.map.state.moving);
      // A place is already looked at from as near as the map then goes: it is moved away from by drawing out.
      await goIn(page, 90);
      await expect(pill(page)).toHaveText(/^\s*Back to the place\s*$/);
      await finished(page);
      await expect(page).toHaveScreenshot(png("back-place"));
    });

    test(`snapshot: Settings over the 3D town, ${theme}`, async ({ page }) => {
      await show(page, "/places/loughton/");
      await page.locator("#settingsToggle").click();
      await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      await finished(page);
      await expect(page).toHaveScreenshot(png("town-settings"));
    });

    test(`snapshot: some of the filters on the 3D town, with their pins, ${theme}`, async ({ page }) => {
      await show(page, "/places/loughton/nearby/");
      await page.evaluate(() => setOverviewFilters(["pubs", "churches"], { persist: false }));
      await expect.poll(() => page.evaluate(() => [...new Set(placesMap3d.painted.flatMap(({ items }) => items).map(({ category }) => category))].sort())).toEqual(["place_of_worship", "pub"]);
      await finished(page);
      await expect(page).toHaveScreenshot(png("town-filters"));
    });

    for (const [name, how, y, percent] of [["low", "pulled down as far as it goes", 700, 20], ["high", "pulled right up", 20, 85]]) {
      test(`snapshot: the 3D town with the panel ${how}, ${theme}`, async ({ page, isMobile }) => {
        test.skip(!isMobile, "a desktop's panel has one height");
        await show(page, "/places/loughton/");
        const box = await page.locator("#inspectorDragHandle").boundingBox();
        const from = [box.x + box.width / 2, box.y + 8];
        await page.mouse.move(...from);
        await page.mouse.down();
        for (let i = 1; i <= 8; i += 1) await page.mouse.move(from[0], from[1] + ((y - from[1]) * i) / 8);
        await page.mouse.up();
        await expect(page.getByRole("separator", { name: "Drag to resize panel" })).toHaveAttribute("aria-valuenow", String(percent));
        // Where the mouse points at nothing.
        const title = await page.locator("#inspectorTitle").boundingBox();
        await page.mouse.move(title.x + 20, title.y + 10);
        await finished(page);
        await expect(page).toHaveScreenshot(png(`town-panel-${name}`));
      });
    }

    test.describe("a tablet", () => {
      test.use({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1 });
      for (const [name, path] of [["forest", "/places/"], ["town", "/places/loughton/"]]) {
        test(`snapshot: the 3D ${name} on a tablet, ${theme}`, async ({ page, isMobile }) => {
          test.skip(!isMobile, "a tablet has a finger, not a mouse");
          await show(page, path);
          await finished(page);
          await expect(page).toHaveScreenshot(png(`tablet-${name}`));
        });
      }
    });
  });
}

test.describe("A town's page from its first paint", () => {
  // The page as it is before the first of the app's own scripts has come: what the reader looks at until then. `note`: they chose the town in the
  // homepage's 3D forest. Every frame from the page's first on is looked at: which town has its picture whole on the screen, and where, and whether the live town is there.
  async function openHeld(page, path, { note = false, force = !note } = {}) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
    let release;
    const released = new Promise((done) => { release = done; });
    await page.route(/\/js\/native\.js/, async (route) => { await released; await route.continue(); });
    await page.goto("/css/base.css");
    if (note) await page.evaluate(() => sessionStorage.setItem("ff-from-forest", "loughton"));
    await page.addInitScript((force) => {
      if (force) window.__placesMap3dForce = true;
      window.__fake3dHold = true;
      window.__frames = [];
      const watch = () => {
        requestAnimationFrame(watch);
        const panel = document.getElementById("inspector");
        if (!panel) return;
        const img = document.querySelector("#placesMapStage .places-map-still img");
        const shows = Boolean(img) && img.complete && img.naturalWidth > 0 && img.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && Number(getComputedStyle(img).opacity) === 1;
        const { left, top, width, height } = shows ? img.getBoundingClientRect() : {};
        const card = document.getElementById("consentBanner");
        const canvas = document.querySelector("#placesMapStage canvas");
        window.__frames.push({
          town: shows ? /town-([a-z-]+)-(phone|wide)-light\.webp$/.exec(img.src)?.[1] : null, box: shows ? [left, top, width, height] : null,
          live: Boolean(canvas) && canvas.style.opacity === "1", card: Boolean(card) && card.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        });
      };
      requestAnimationFrame(watch);
    }, force);
    await page.goto(path, { waitUntil: "commit" });
    await expect(page.locator("#inspector")).toBeVisible();
    // The panel can be there before the first frame has been noted, and there is nothing to read until one has.
    await page.waitForFunction(() => window.__frames.length > 0);
    return release;
  }
  const frames = (page) => page.evaluate(() => window.__frames.slice());
  const booted = (page) => page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  const phone = (page) => page.viewportSize().width < 800;

  test("a town chosen in the homepage's forest is on the map before the app has come, whole, and it never moves or goes until the live town is there @desktop", async ({ page }) => {
    const release = await openHeld(page, "/places/loughton/", { note: true });
    const picture = page.locator(".places-map-still img");
    await expect.poll(async () => (await frames(page)).at(-1).town).toBe("loughton");
    // In the middle of the part of the map that the panel leaves clear, and the most of it.
    const [box, panel] = [await picture.boundingBox(), await page.locator("#inspector").boundingBox()];
    const clear = phone(page) ? { width: page.viewportSize().width, height: panel.y } : { width: panel.x, height: page.viewportSize().height };
    expect(Math.abs(box.x + box.width / 2 - clear.width / 2)).toBeLessThan(clear.width * 0.06);
    if (phone(page)) {
      // A phone's town stands larger: from the top of the map, the foot of its land behind the panel, its painted buildings in the clear part.
      const at = await page.evaluate(() => {
        const { slug, kind, y, w, land } = placesTownStill;
        const [wide, , , , , , , , , , , , foot] = PLACES_TOWN_STILLS[slug][kind];
        return { top: y + land[1], foot: y + land[3], buildings: y + (foot * w) / wide };
      });
      expect(at.top).toBeGreaterThan(0);
      expect(at.top).toBeLessThan(clear.height * 0.2);
      expect(at.foot).toBeGreaterThan(panel.y);
      expect(at.buildings).toBeLessThanOrEqual(panel.y);
    } else expect(Math.abs(box.y + box.height / 2 - clear.height / 2)).toBeLessThan(clear.height * 0.1);
    expect(Math.max(box.width / clear.width, box.height / clear.height)).toBeGreaterThan(0.85);
    release();
    await booted(page);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton");
    await finishEngine(page);
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    // The picture is gone a frame before the note of that frame is written.
    await expect.poll(async () => (await frames(page)).at(-1).live).toBe(true);
    const seen = await frames(page);
    const first = seen.findIndex((at) => at.town);
    const last = seen.findIndex((at) => at.live);
    expect(last).toBeGreaterThan(first);
    const stood = seen.slice(first, last);
    expect(stood.filter((at) => at.town !== "loughton" || at.box.some((v, i) => Math.abs(v - stood[0].box[i]) > 1))).toEqual([]);
    expect(seen.slice(last).every((at) => at.live)).toBe(true);
  });

  test("a link to a town's page has the town on the map before the app has come, too @desktop", async ({ page }) => {
    const release = await openHeld(page, "/places/loughton/");
    await expect.poll(async () => (await frames(page)).at(-1).town).toBe("loughton");
    const [{ box }] = (await frames(page)).slice(-1);
    release();
    await booted(page);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton");
    expect((await frames(page)).at(-1)).toMatchObject({ town: "loughton", live: false });
    (await frames(page)).at(-1).box.forEach((v, i) => expect(Math.abs(v - box[i])).toBeLessThan(1));
  });

  // Where the 2D map is going to be nothing of the 3D one is shown first.
  for (const [why, { path = "/places/loughton/", note = false, force = true, before = () => {} }] of Object.entries({
    "3D view off in Settings": { note: true, before: () => localStorage.setItem("ff-3d-off-v1", "1") },
    "a phone that saves data": { note: true, force: false, before: () => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g", addEventListener() {} } }) },
    "a device that cannot draw it": { force: false },
    "a town's walks": { path: "/places/loughton/walks/", note: true },
  })) {
    test(`with ${why} there is the 2D map alone, and no picture of the town before it @desktop`, async ({ page }) => {
      await page.addInitScript(before);
      const release = await openHeld(page, path, { note, force });
      await waitForFrames(page, 10);
      release();
      await booted(page);
      await waitForFrames(page, 10);
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      expect((await frames(page)).filter((at) => at.town || at.live)).toEqual([]);
    });
  }

  // Nothing has been asked of the reader yet.
  const newcomer = () => {
    for (const key of ["ff-cookie-consent", "ff-track-v1", "ff-location-v1"]) localStorage.removeItem(key);
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (what) => (what && what.name === "geolocation" ? Promise.resolve({ state: "prompt", onchange: null }) : query(what));
  };

  test("the question about location comes once the town has stood for a moment, and on a phone it leaves all of the town in sight @desktop", async ({ page }) => {
    await page.addInitScript(newcomer);
    const release = await openHeld(page, "/places/loughton/", { note: true });
    release();
    await booted(page);
    const card = page.locator("#consentBanner");
    await expect(card).not.toHaveAttribute("hidden", /.*/);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton");
    await expect(card).toBeHidden();
    const { x, y, width, height } = await page.locator(".places-map-still img").boundingBox();
    await finishEngine(page);
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    await expect(card).toBeVisible();
    const seen = await frames(page);
    const live = seen.findIndex((at) => at.live);
    expect(live).toBeGreaterThan(0);
    expect(seen.slice(0, live + 5).some((at) => at.card), "not before the town").toBe(false);
    await waitForUiToSettle(page);
    const at = await card.boundingBox();
    const bar = await page.locator(".inspector-actions").boundingBox();
    // On a phone it lies over the panel, and takes nothing of the part of the map that shows the town.
    if (phone(page)) {
      expect(at.y).toBeGreaterThanOrEqual((await page.locator("#inspector").boundingBox()).y);
      expect(at.y + at.height).toBeLessThanOrEqual(bar.y);
    } else expect(at.y + at.height).toBeLessThan(y + height / 2);
    expect(x + width).toBeGreaterThan(0);
    // It is answered there as anywhere else.
    await card.getByRole("button", { name: "Not now" }).click();
    await expect(page.locator("#consentBannerTitle")).not.toHaveText(/Allow location|See what's near you/);
  });

  test("the question about location comes over the town's picture if the live town takes long @desktop", async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(newcomer);
    const release = await openHeld(page, "/places/loughton/", { note: true });
    release();
    await booted(page);
    const card = page.locator("#consentBanner");
    await expect(card).not.toHaveAttribute("hidden", /.*/);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton");
    await expect(card).toBeHidden();
    await page.clock.fastForward(8000);
    await expect(card).toBeVisible();
    expect((await frames(page)).at(-1)).toMatchObject({ town: "loughton", live: false });
  });

  test("snapshot: the question about location on a town raised in 3D", async ({ page }) => {
    await page.addInitScript(newcomer);
    await openReal(page, "/places/loughton/", { drawn: true });
    // The one card that these journeys look at is not hidden here.
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; } #consentBanner:not([hidden]) { display: flex !important; }" });
    await expect(page.locator("#consentBanner")).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    let before = -1;
    await expect.poll(async () => { const was = before; before = await page.evaluate(() => placesMap3d.map.state.frames); return before === was; }, { intervals: [500] }).toBe(true);
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("places-3d-town-location-card.png");
  });
});

test.describe("Round a raised town, and beside its railway", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });

  // The dots of the page in a box round each of these places [lon, lat] of the raised town, this many to each side: how light each is, and whether it is redder than it is green.
  const dots = async (page, places, side) => {
    const shot = await page.screenshot({ scale: "css" });
    return page.evaluate(async ([png, list, half]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d");
      context.drawImage(image, 0, 0);
      return list.map(([lon, lat, sunk]) => {
        const [x, y] = sunk ? placesMap3d.map.lies([[lon, lat]]).at[0] : placesMap3d.map.place(lon, lat);
        const { data } = context.getImageData(Math.round(x) - half, Math.round(y) - half, half * 2 + 1, half * 2 + 1);
        return Array.from({ length: data.length / 4 }, (_, i) => [...data.slice(i * 4, i * 4 + 3)]).map(([r, g, b]) => ({ light: r * 0.3 + g * 0.6 + b * 0.1, red: r - g > 45 }));
      });
    }, [shot.toString("base64"), places, side]);
  };
  const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

  test("the country is empty: nothing is left of the borders between the towns that are gone, and they come back with them", async ({ page }) => {
    await seeAllRound(page);
    await openReal(page, "/places/theydon-bois/", { drawn: true });
    // Along the border of Loughton and High Beach, which have sunk away beside Theydon Bois.
    const border = [[0.06423, 51.67546], [0.06491, 51.67574], [0.06559, 51.67601], [0.06629, 51.67625], [0.06703, 51.67646], [0.06782, 51.6766]];
    for (const box of await dots(page, border.map((at) => [...at, true]), 6)) {
      const light = box.map((dot) => dot.light);
      expect(Math.max(...light) - Math.min(...light), "one flat tone").toBeLessThan(4);
    }
    expect(await page.evaluate(() => placesMap3d.map.state.seams)).toBe(0);
    await page.evaluate(() => navigateInApp("/places/"));
    await settled(page, "/places/");
    expect(await page.evaluate(() => placesMap3d.map.state.seams)).toBeGreaterThan(15);
  });

  test("no shadow lies on the fields beside the platforms", async ({ page }) => {
    await openReal(page, "/places/theydon-bois/", { drawn: true });
    // Beside the platforms of Theydon Bois station, east of the line: where they would stand if they were as wide apart as they are from far off, and a little further out.
    const between = ([a, b], n) => Array.from({ length: n }, (_, i) => a.map((v, k) => v + ((b[k] - v) * i) / (n - 1)));
    const near = between([[0.10692, 51.67332], [0.10525, 51.66948]], 15);
    const boxes = await dots(page, [...near, ...near.map(([lon, lat]) => [lon + 0.0013, lat - 0.00015])], 1);
    const [beside, further] = [boxes.slice(0, 15), boxes.slice(15)].map((half) => middle(half.flat().map((dot) => dot.light)));
    expect(beside / further).toBeGreaterThan(0.93);
  });

  test("where a town's edge runs along a railway nothing of the railway hangs over it", async ({ page }) => {
    await openReal(page, "/places/leytonstone/", { drawn: true });
    // Just west of Leytonstone's edge, which is the middle of the Central line there.
    // The gold of the town's own edge is drawn there too: it is not as red as anything of the line.
    const over = [[0.00003, 51.561], [-0.00101, 51.56025], [-0.00208, 51.55951], [-0.00317, 51.55877], [-0.00425, 51.55802], [-0.00531, 51.55722]];
    const red = (await dots(page, over, 1)).map((box) => box.filter((dot) => dot.red).length);
    expect(red.reduce((sum, n) => sum + n, 0), red.join()).toBeLessThan(4);
  });
});

// A tap on a place of a raised town. The page's clock stands still between the looks, so that what is there after no frame at all, and after
// each one, can be told apart.
test.describe("The 3D Places map answers a tap at once", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const PUB = { page: "/find/the-plume-of-feathers/", name: "The Plume of Feathers" };
  const OTHER = { page: "/find/gardeners-arms/", name: "Gardeners Arms" };
  const panel = (page) => page.evaluate(() => ({
    title: document.getElementById("inspectorTitle").textContent.trim(),
    scrolled: Math.round(document.querySelector(".inspector-scroll").scrollTop),
    headings: [...document.querySelectorAll("#inspectorBody .detail-section-heading")].map((one) => one.textContent.trim()),
    // The page of a place, or the list with that pub in it.
    place: Boolean(document.querySelector("#inspectorBody .place-detail")),
    listed: [...document.querySelectorAll("#inspectorBody .nearest-item")].some((row) => row.textContent.includes("The Plume of Feathers")),
  }));
  const frames = async (page, n) => { for (let i = 0; i < n; i += 1) await page.clock.fastForward(FRAME); };

  test("the camera is on its way in the tap itself, the list stays as it was until the place's page is there, and that comes whole", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    const list = await page.evaluate(() => { const scroll = document.querySelector(".inspector-scroll"); scroll.scrollTop = 60; return Math.round(scroll.scrollTop); });
    const before = { ...(await panel(page)), ...(await look(page)) };
    await goTo(page, PUB.page);
    const tapped = { ...(await panel(page)), ...(await look(page)) };
    expect(tapped).toMatchObject({ stage: "place", moving: true, title: before.title, listed: true, place: false, scrolled: list });
    await page.clock.fastForward(FRAME);
    await page.clock.fastForward(FRAME);
    expect((await look(page)).dist).toBeLessThan(before.dist);
    await frames(page, 6);
    const there = await panel(page);
    expect(there).toMatchObject({ title: PUB.name, place: true, scrolled: 0 });
    expect(there.headings).toEqual(expect.arrayContaining(["Located in", "Places close by", "Nearest"]));
    // The camera has gone on through all of that.
    expect((await look(page)).moving).toBe(true);
    await film(page, atPlace("loughton"));
    expect(await panel(page)).toEqual(there);
    expect(errors).toEqual([]);
  });

  test("Back, or another place, in the same moment as the tap: only the last of them is on the panel", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    const before = await panel(page);
    await goTo(page, PUB.page);
    await back(page);
    await frames(page, 12);
    expect(await panel(page)).toMatchObject({ title: before.title, listed: true, place: false });
    await film(page, raised("loughton"));
    await goTo(page, PUB.page);
    await goTo(page, OTHER.page);
    await frames(page, 12);
    const there = await panel(page);
    expect(there.title).toBe(OTHER.name);
    expect(there.headings).toContain("Nearest");
    await film(page, atPlace("loughton"));
    expect(errors).toEqual([]);
  });

  test("the places' data, come again in the same moment as the tap, does not keep the place's page away", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await goTo(page, PUB.page);
    // As loading does it (js/loader.js): a new object for every place, the open one with them.
    await page.evaluate(() => {
      state.landmarks = state.landmarks.map((place) => ({ ...place }));
      state.selected.item = state.landmarks.find((place) => place.id === state.selected.item.id);
    });
    await frames(page, 12);
    const there = await panel(page);
    expect(there).toMatchObject({ title: PUB.name, place: true });
    expect(there.headings).toEqual(expect.arrayContaining(["Located in", "Places close by", "Nearest"]));
    await film(page, atPlace("loughton"));
    expect(await panel(page)).toEqual(there);
    expect(errors).toEqual([]);
  });

  test("Settings opened in the same moment as a place is Settings, and Back from it is that place's whole page", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await goTo(page, PUB.page);
    await goTo(page, "/settings");
    await frames(page, 12);
    expect((await panel(page)).title).toBe("Settings");
    await back(page);
    await frames(page, 12);
    const there = await panel(page);
    expect(there.title).toBe(PUB.name);
    expect(there.headings).toContain("Nearest");
    expect(errors).toEqual([]);
  });
});

test.describe("A town's page when the app takes it over", () => {
  // Looks at the panel and the bar in every frame from the first that has them whole, and writes down the first time that something is not as it
  // was in that one: another word or number, a place more than a pixel away, something faded.
  const watchThePage = () => {
    window.__placesMap3dForce = true;
    const first = {};
    const page = window.__page = { first, frames: 0, changed: [] };
    const things = {
      title: () => document.querySelector("#inspectorTitle .town-sheet-name") || document.querySelector("#inspectorTitle"),
      line: () => document.querySelector("#inspectorType"),
      sign: () => document.querySelector("#inspectorTitleEmoji img"),
      "way back": () => document.querySelector(".town-crumb-link"),
      tabs: () => document.querySelector(".town-tabs"),
      "open tab": () => document.querySelector(".town-tabs [aria-current]"),
      numbers: () => document.querySelector(".town-stats-list"),
      "first number": () => document.querySelector(".town-stats-list > li"),
      rail: () => document.querySelector(".filter-rail .rail-summary"),
      "first row": () => document.querySelector(".overview-list .nearest-name, .nearby-category-results .nearest-name"),
      bar: () => document.querySelector(".inspector-actions"),
      "last in the bar": () => document.querySelector("#reportToggle"),
      "box in the bar": () => document.querySelector(".nav-has-highlight > .nav-highlight") || document.querySelector(".inspector-actions > .screen-active .nav-content")?.parentElement,
    };
    const look = (name, el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      let opacity = 1;
      for (let on = el; on; on = on.parentElement) opacity *= Number(getComputedStyle(on).opacity);
      // Of the bar the words that can be seen; the box has none of its own.
      const says = name === "box in the bar" ? "" : name === "bar" ? el.innerText : el.textContent;
      return { says: says.trim().replace(/\s+/g, " "), at: [left, top, width, height].map((v) => Math.round(v * 10) / 10), opacity };
    };
    const same = (a, b) => a.says === b.says && Math.abs(a.opacity - b.opacity) < 0.02 && a.at.every((v, i) => Math.abs(v - b.at[i]) <= 1);
    const each = () => {
      requestAnimationFrame(each);
      // A town's served page settles its own content in, once (spec-data-rendering.md, "Places panel entrance"). What is
      // compared is the page as that leaves it: an entrance that began again would still be a change.
      if (!document.querySelector(".app + *") || (!page.frames && document.documentElement.dataset.entrance === "places")) return;
      page.frames += 1;
      for (const [name, find] of Object.entries(things)) {
        const el = find();
        const now = el ? look(name, el) : null;
        if (page.frames === 1) first[name] = now;
        else if (!page.changed.some((at) => at.name === name) && (Boolean(now) !== Boolean(first[name]) || (now && !same(first[name], now)))) page.changed.push({ name, was: first[name], now });
      }
    };
    requestAnimationFrame(each);
  };

  // The page as served stands for a few frames before the first of the app's own scripts comes, as on a phone.
  async function takeOver(page, path, { member = false } = {}) {
    // With all of the motion that a reader may have: an entrance that begins again is a change too.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // The answer that the server gave last time, which is what it gives now.
    await page.addInitScript((community) => {
      localStorage.setItem("ff-features-v1", JSON.stringify({ community, at: Date.now(), v: 2 }));
      window.__ffFirstVisitRail = true;
    }, member);
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: member }) }));
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
    let release;
    const released = new Promise((done) => { release = done; });
    await page.route(/\/js\/shared\.js/, async (route) => { await released; await route.continue(); });
    await page.addInitScript(watchThePage);
    await page.goto(path, { waitUntil: "commit" });
    await page.waitForFunction(() => window.__page?.frames >= 5);
    release();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false && Boolean(loadedTowns()));
    return () => page.evaluate(() => window.__page);
  }

  test("the town's page is as it was served in every frame: header, tabs, numbers and the bar @desktop", async ({ page }) => {
    const seen = await takeOver(page, "/places/loughton/");
    // The live name is a button, which opens the map of the places.
    await expect(page.locator("#inspectorTitle button")).toHaveText("Loughton");
    await waitForFrames(page, 20);
    const { first, changed } = await seen();
    expect(changed).toEqual([]);
    expect(first.tabs.says).toBe("AboutNearby");
    expect(first["open tab"].says).toBe("About");
    expect(first.numbers.says).toMatch(/^[1-9][\d,]* notable trees[1-9]\d* pubs/);
    expect(first.bar.says).toBe("Nearby Explore Search Settings Feedback");
  });

  test("a member of the beta has Community in the bar and the Walks tab from the first frame, too @desktop", async ({ page }) => {
    const seen = await takeOver(page, "/places/loughton/", { member: true });
    await expect(page.locator("#inspectorTitle button")).toHaveText("Loughton");
    await waitForFrames(page, 20);
    const { first, changed } = await seen();
    expect(first.tabs.says).toBe("AboutNearbyWalks");
    expect(first.bar.says).toBe("Nearby Explore Search Settings Community");
    // Among the numbers a member has that of the walks too, and it comes with the walks.
    expect(changed.filter((at) => at.name !== "numbers")).toEqual([]);
    await expect(page.getByRole("link", { name: "Walks", exact: true })).toHaveAttribute("href", "/places/loughton/walks/");
  });

  test("the town's Nearby tab is as it was served in every frame, with the town's own header @desktop", async ({ page }) => {
    const seen = await takeOver(page, "/places/loughton/nearby/");
    await expect(page.locator("#inspectorTitle button")).toHaveText("Loughton");
    await waitForFrames(page, 20);
    const { first, changed } = await seen();
    expect(changed).toEqual([]);
    expect(first.tabs.says).toBe("AboutNearby");
    expect(first["open tab"].says).toBe("Nearby");
    expect(first.title.says).toBe("Loughton");
    expect(first.rail.says).toBe("Everything");
    expect(first["first row"].says).not.toBe("");
  });

  test("a town's pubs are as they were served in every frame @desktop", async ({ page }) => {
    const seen = await takeOver(page, "/places/loughton/pubs/");
    await waitForFrames(page, 20);
    const { first, changed } = await seen();
    expect(changed).toEqual([]);
    expect(first.title.says).toBe("Pubs in Loughton");
    expect(first.tabs.says).toBe("AboutNearby");
  });
});

// A frame of the turning town leaves out what nobody sees. All of it is right by the time it is seen.
test.describe("The 3D Places map, what is out of sight while it turns", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  test("an arrow further down a place's page points to its place as soon as the page is scrolled to it, in the middle of a turn", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await page.evaluate(() => {
      const place = (heading) => { state.compassHeading = heading; state.compassHeadingTarget = heading; };
      window.__face = place;
      applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.654191, longitude: 0.064332 } }, { preserveSelection: true });
      place(0);
    });
    await goTo(page, "/find/the-plume-of-feathers/");
    await film(page, atPlace("loughton"));
    await settle(page);
    // How far each arrow of the page is off the way to its place on the 3D picture, in degrees, and whether it can be seen.
    const arrows = () => page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-arrow[data-item-lat]")].map((arrow) => {
      const { a, b } = new DOMMatrix(getComputedStyle(arrow).transform);
      const wanted = placesMapArrowAngle({ latitude: Number(arrow.dataset.itemLat), longitude: Number(arrow.dataset.itemLon) });
      const { top, bottom } = arrow.getBoundingClientRect();
      return { off: Math.abs(((((Math.atan2(b, a) * 180) / Math.PI - wanted + 180) % 360) + 360) % 360 - 180), seen: bottom > 0 && top < innerHeight };
    }));
    // The arrows ease to where they are to point by the browser's own clock.
    const allRight = (when) => expect.poll(async () => (await arrows()).filter(({ off }) => off >= 2), { message: when }).toEqual([]);
    const before = await arrows();
    expect(before.length).toBeGreaterThan(3);
    expect(before.at(-1).seen, "the last is out of sight").toBe(false);
    await allRight("at rest");
    for (let heading = 10; heading <= 100; heading += 10) {
      await page.evaluate((to) => window.__face(to), heading);
      await page.clock.fastForward(FRAME);
    }
    expect((await look(page)).moving, "it is still turning").toBe(true);
    // The page's clock stands still from here: only the scrolling can put it right.
    await page.locator("#inspectorBody .nearest-arrow[data-item-lat]").last().scrollIntoViewIfNeeded();
    await expect.poll(async () => { const { off, seen } = (await arrows()).at(-1); return seen && off < 2; }).toBe(true);
    await film(page, atPlace("loughton"));
    await settle(page);
    await allRight("at rest again");
    expect(errors).toEqual([]);
  });
});

test.describe("The land under a phone's sheet that is pulled up", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: { latitude: 51.6417, longitude: 0.0555, accuracy: 5 } });

  // The camera that the land is seen with.
  const camera = `(() => { const { dist, at, yaw, pitch } = placesMap3d.map.state; return [dist, ...at, yaw, pitch].map((n) => Math.round(n * 20) / 20).join(); })()`;
  // Every camera of every frame from before `act` until the sheet and the map have come to rest.
  async function seenThrough(page, act) {
    await page.evaluate(`window.__views = new Set(); (function see() { if (!window.__views) return; window.__views.add(${camera}); requestAnimationFrame(see); })();`);
    await act();
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !placesMap3d.map.state.moving);
    await waitForFrames(page, 10);
    return page.evaluate(() => { const views = [...window.__views]; window.__views = null; return views; });
  }
  const top = (page) => page.evaluate(() => document.getElementById("inspector").getBoundingClientRect().top);
  async function pull(page, to) {
    const box = await page.locator("#inspectorDragHandle").boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + 8];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(x, y + ((to - y) * i) / 8);
    await page.mouse.up();
  }

  for (const [name, path] of [["the whole forest", "/places/"], ["a town", "/places/loughton/"], ["a place and the way to it", "/find/gunmakers-arms/"]]) {
    test(`${name} stays as it is under a sheet that is pulled right up, and is there at once when that comes down`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "a desktop's panel stands beside the map");
      if (path.startsWith("/find/")) { await openReal(page, "/places/loughton/"); await goTo(page, path); await page.waitForFunction(() => placesMap3d.map.state.visiting && !placesMap3d.map.state.moving); }
      else await openReal(page, path);
      const before = await page.evaluate(camera);
      const rests = await top(page);
      expect(await seenThrough(page, () => pull(page, 20))).toEqual([before]);
      expect(await top(page)).toBeLessThan(page.viewportSize().height * 0.1);
      expect(await seenThrough(page, () => pull(page, rests + 8))).toEqual([before]);
    });
  }

  test("a sheet pulled a little way up from where it rests slides over the town, and one pulled down makes room for it", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a desktop's panel stands beside the map");
    await openReal(page, "/places/loughton/");
    const before = await page.evaluate(camera);
    const wide = () => page.evaluate(() => { const [ring] = placesMap3d.map.state.land; const xs = ring.map(([x]) => x); return Math.max(...xs) - Math.min(...xs); });
    const was = await wide();
    const { height } = page.viewportSize();
    expect(await seenThrough(page, () => pull(page, height * 0.22))).toEqual([before]);
    await pull(page, height * 0.55);
    await expect.poll(wide).toBeGreaterThan(was * 1.05);
  });
});

test.describe("A reader among the pins of a raised town", () => {
  // On the High Road, where most of Loughton's pubs share one pin.
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: { latitude: 51.6462, longitude: 0.0531, accuracy: 5 } });

  test("is seen in front of a pin that is in the same place", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a wider town has its pubs apart");
    await openReal(page, "/places/loughton/pubs/");
    await expect.poll(() => page.evaluate(() => placesMap3d.painted.length > 0 && Boolean(placesMap3d.map.you()?.bubble) && !placesMapPinsMoving())).toBe(true);
    // How much of the pins there is over the middle of the word "You", and over all of the bubble's own height above and beside it.
    const seen = () => page.evaluate(() => {
      const { bubble: [x, y, w, h] } = placesMap3d.map.you();
      const canvas = els.overlayCanvas;
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      const most = (left, top, wide, high) => Math.max(...canvas.getContext("2d").getImageData(left * scale, top * scale, wide * scale, high * scale).data.filter((_, i) => i % 4 === 3));
      return { word: most(x + w * 0.25, y + h * 0.2, w * 0.5, h * 0.4), round: most(x - w / 2, y - h, w * 2, h * 2) };
    });
    await expect.poll(seen).toEqual({ word: 0, round: 255 });
  });
});

test.describe("The 3D Places map left alone", () => {
  const AT = { latitude: 51.6462, longitude: 0.0531, accuracy: 5 };
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: AT });
  const frames = (page) => page.evaluate(() => placesMap3d.map.state.frames);
  const trains = (page) => page.evaluate(() => placesMap3d.map.state.carriages);
  // Three seconds with a position a second, each a metre from the one before it: how many pictures were drawn.
  async function wobble(page, context) {
    const before = await frames(page);
    for (let i = 0; i < 3; i += 1) {
      await context.setGeolocation({ ...AT, latitude: AT.latitude + (i % 2 ? 0 : 0.000009) });
      for (let k = 0; k < 20; k += 1) await page.clock.fastForward(50);
    }
    return (await frames(page)) - before;
  }

  test("is drawn no more after ten seconds, with its trains where they stopped, until it is touched", async ({ page, context }) => {
    await openMoving(page, "/places/loughton/");
    await page.keyboard.press("Shift");
    await second(page);
    expect(await wobble(page, context), "while it is awake").toBeGreaterThan(40);
    await page.clock.fastForward(11000);
    await second(page);
    const stopped = await trains(page);
    expect(await wobble(page, context), "left alone").toBeLessThan(6);
    expect(await trains(page)).toEqual(stopped);
    // Thirty metres on is a move that can be seen: "You" goes there, and nothing else stirs.
    const you = () => page.evaluate(() => placesMap3d.map.you().foot);
    const [was, drawn] = [await you(), await frames(page)];
    await context.setGeolocation({ ...AT, latitude: AT.latitude + 0.0003 });
    for (let i = 0; i < 60; i += 1) await page.clock.fastForward(50);
    expect(await you()).not.toEqual(was);
    expect(await frames(page)).toBeGreaterThan(drawn);
    expect(await trains(page)).toEqual(stopped);
    await page.keyboard.press("Shift");
    await page.clock.fastForward(17);
    const woken = await trains(page);
    const moved = () => Math.max(...woken.map((at, i) => Math.hypot(at[0] - stopped[i][0], at[1] - stopped[i][1])));
    expect(moved(), "no train jumps as it wakes").toBeLessThan(2);
    expect(await wobble(page, context), "woken").toBeGreaterThan(40);
    expect(await trains(page)).not.toEqual(stopped);
  });
});

test.describe("The 3D Places map off the screen", () => {
  test.use({ deviceScaleFactor: 1 });

  test("keeps its canvases at one pixel through a turn of the screen, and has them in full when it is shown again", async ({ page }) => {
    await openMoving(page, "/places/");
    const widths = () => page.evaluate(() => [...document.querySelectorAll("#placesMapStage canvas")].map((canvas) => canvas.width));
    const [full] = await widths();
    await goTo(page, "/settings/");
    await expect.poll(async () => { await second(page); return (await look(page)).stage; }).toBe("hidden");
    await page.evaluate(() => placesMap3d.map.slim());
    expect(await widths()).toEqual([1, 1]);
    const { width, height } = page.viewportSize();
    await page.setViewportSize({ width: width - 20, height });
    await second(page);
    await page.evaluate(() => placesMap3d.map.resize());
    expect(await widths()).toEqual([1, 1]);
    await goTo(page, "/places/");
    await expect.poll(async () => { await second(page); return Math.min(...(await widths())); }).toBeGreaterThan(full / 2);
  });
});

test.describe("When something does not come or comes late", () => {
  const still = (page) => page.locator(".places-map-still");
  // Well before the five seconds after which the picture under the forest goes by itself.
  const there = async (page) => {
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 2000 });
    await expectForest(page);
    await expect(still(page)).toHaveCount(0, { timeout: 2000 });
    await expect(page.locator(".map-wait-pill")).toHaveCount(0);
  };

  test("Places leaves a town whose picture is still over it, on a map that is not flat @desktop", async ({ page }) => {
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    await page.evaluate(() => navigateInApp("/nearby"));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    // A town that is not made yet: one that is takes over the leaning map as it stands, with no picture.
    await page.evaluate(() => {
      const { map } = placesMap3d;
      const { has, prepare } = map;
      map.has = (part) => !part.startsWith("town:") && has(part);
      map.prepare = (part) => part.startsWith("town:") ? new Promise(() => {}) : prepare(part);
      window.placesMapFlat = () => false;
      navigateInApp("/places/loughton/");
    });
    await expect(still(page)).toHaveCount(1);
    await page.evaluate(() => openTownPicker());
    await there(page);
  });

  test("Places is not held up by the forest's picture that waits under it after the app was in the background @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await page.evaluate(() => {
      for (const seen of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    });
    await expect(still(page)).toHaveCount(1);
    await page.evaluate(() => chooseTown("loughton"));
    await expectTownPage(page, "loughton");
    await page.evaluate(() => openTownPicker());
    await there(page);
    expect((await calls(page)).at(-1)).toBe("leave");
  });

  test("a town that is made before the forest is not left under the forest's picture @desktop", async ({ page }) => {
    await page.addInitScript(() => { window.__fake3dOnly = "town:"; });
    await open(page, "/places/", { hold: true, until: "domcontentloaded" });
    await page.waitForFunction(() => window.__fake3d);
    await expect(still(page)).toHaveCount(1);
    await page.evaluate(() => chooseTown("loughton"));
    await expectTownPage(page, "loughton");
    await expect(still(page)).toHaveCount(0);
  });

  // The first ask for this picture is answered, and its body breaks off.
  test("one picture that breaks off on its way ahead of Places does not keep the forest from 3D", async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.fetch;
      window.fetch = (url, options) => {
        if (window.__broke || !String(url).endsWith("/trees.webp")) return real(url, options);
        window.__broke = true;
        const body = new ReadableStream({ start: (stream) => stream.error(new TypeError("broke off")) });
        return Promise.resolve(new Response(body, { headers: { "content-type": "image/webp" } }));
      };
    });
    await open(page, "/nearby", { engine: "real" });
    await page.waitForFunction(() => window.__broke && !placesMap3d.coming);
    await page.evaluate(() => openTownPicker());
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 20000 });
  });

  test("a town that cannot be made is the 2D map, the next town is still 3D, and it is tried again when it is opened @desktop", async ({ page }) => {
    await page.addInitScript(() => { window.__fake3dFails = "town:loughton"; });
    await open(page, "/places/");
    await expectForest(page);
    await page.evaluate(() => chooseTown("loughton"));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(still(page)).toHaveCount(0);
    await expect(page.locator(".map-wait-pill")).toHaveCount(0);
    await page.evaluate(() => openTownPicker());
    await expectForest(page);
    await page.evaluate(() => chooseTown("epping"));
    await expectTownPage(page, "epping");
    await page.evaluate(() => { window.__fake3dFails = ""; chooseTown("loughton"); });
    await expectTownPage(page, "loughton");
    expect(await calls(page)).not.toContain("destroy");
  });

  test("a script that hangs gives way to the 2D map, and is used from the next screen on once it comes", async ({ page }) => {
    await page.clock.install();
    let arrive;
    const held = new Promise((done) => { arrive = done; });
    await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
    await page.route(ENGINE, async (route) => { await held; await route.continue(); });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    await expect(still(page)).toHaveCount(1);
    await page.clock.fastForward(26000);
    await expect(still(page)).toHaveCount(0);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(page.locator(".map-wait-pill")).toHaveCount(0);
    arrive();
    await page.waitForFunction(() => window.PlacesMap3d);
    await page.evaluate(() => chooseTown("epping"));
    // The engine that came late makes its first town here, with no graphics hardware.
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 30000 });
    await expectTownPage(page, "epping");
  });

  for (const path of ["/places/", "/places/loughton/"]) {
    test(`with no list of towns ${path} is the 2D map, with no picture over it`, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.addInitScript(() => { window.__placesMap3dForce = true; });
      await page.route("**/data/towns.json*", (route) => route.abort());
      await page.goto(path);
      await page.waitForFunction(() => typeof townsRegistry !== "undefined" && townsRegistry.failed && state.dataLoaded);
      await expect(still(page)).toHaveCount(0);
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    });
  }
});

test.describe("The sheet of /places/ as the app takes over the page that was served", () => {
  test.skip(({ isMobile }) => !isMobile, "only a phone's sheet is put down; a desktop's panel is always open");

  // The served page with the app's scripts held back: what a reader has in front of them on a slow signal.
  async function served(page, { motion = true, touched = false, opened = false } = {}) {
    let arrive;
    const held = new Promise((done) => { arrive = done; });
    await page.route(/\/js\/shared\.js/, async (route) => { await held; await route.continue(); });
    await page.route(ENGINE, () => {});
    await skipOnboarding(page);
    await mockCowApi(page);
    if (motion) await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => { window.__placesMap3dForce = true; });
    // Every look that the test takes at the page counts as a touch to the browser, so only a test that means one is let see it.
    if (!touched) await page.addInitScript(() => Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: false } }));
    await page.goto("/places/", { waitUntil: "commit" });
    await expect(page.locator("#inspectorBody .towns-index")).toBeAttached();
    // The served page is folded; a tap on it opens its list before the app has come.
    if (opened) {
      await page.locator("#inspectorDragHandle").click();
      await expect(page.locator("#inspectorBody .towns-index")).toBeVisible();
      // Once it has slid right up.
      await expect.poll(() => page.evaluate(() => document.getElementById("inspector").getAnimations().length)).toBe(0);
    } else await expect(page.locator("#inspectorBody .towns-index")).toBeHidden();
    // Where the sheet's top is in every frame from here on.
    await page.evaluate(() => {
      window.__tops = [];
      const each = () => { window.__tops.push(Math.round(document.getElementById("inspector").getBoundingClientRect().top)); requestAnimationFrame(each); };
      each();
    });
    const take = async () => {
      arrive();
      await page.waitForFunction(() => typeof routerBooting !== "undefined" && routerBooting === false && state.dataLoaded);
      await waitForUiToSettle(page);
      return page.evaluate(() => window.__tops);
    };
    return { take };
  }
  const list = (page) => page.evaluate(() => {
    const scroller = document.querySelector("#inspector .inspector-scroll");
    return { down: document.getElementById("inspector").classList.contains("minimized"), scrolled: Math.round(scroller.scrollTop), top: Math.round(document.getElementById("inspector").getBoundingClientRect().top) };
  });

  test("a list that the reader has scrolled stays where it was", async ({ page }) => {
    const { take } = await served(page, { opened: true });
    await page.evaluate(() => { document.querySelector("#inspector .inspector-scroll").scrollTop = 120; });
    const before = await list(page);
    expect(before.scrolled).toBeGreaterThan(50);
    await take();
    expect(await list(page)).toEqual(before);
    // It is theirs to put down.
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#inspector")).toBeVisible();
  });

  test("a list that the reader has tapped stays up", async ({ page }) => {
    const { take } = await served(page, { touched: true, opened: true });
    await page.locator("#townsIndexHeading").click();
    await take();
    expect((await list(page)).down).toBe(false);
  });

  test("left alone it is folded from the first paint and never moves", async ({ page }) => {
    const { take } = await served(page);
    const tops = await take();
    expect((await list(page)).down).toBe(true);
    expect(Math.max(...tops) - Math.min(...tops), tops.join()).toBeLessThanOrEqual(1);
  });
});

test.describe("The back pill of a served town page", () => {
  test("is not shown before the title beside it has been measured, and is there after", async ({ page }) => {
    // A script straight after the pill stands for a paint between the pill and the title.
    await page.route(/\/places\/loughton\/$/, async (route) => {
      const response = await route.fetch();
      const probe = `<script>window.__pillBeforeTitle = [getComputedStyle(document.querySelector(".town-crumb")).visibility, Boolean(document.getElementById("inspectorTitle"))];</script>`;
      await route.fulfill({ response, body: (await response.text()).replace('<span aria-hidden="true">‹ Epping Forest</span></a></div>', (pill) => pill + probe) });
    });
    await page.route(/\/js\/shared\.js/, () => {});
    await page.goto("/places/loughton/", { waitUntil: "commit" });
    await expect.poll(() => page.evaluate(() => window.__pillBeforeTitle)).toEqual(["hidden", false]);
    await expect(page.locator(".panel-header .town-crumb-link")).toBeVisible();
  });
});

test.describe("The 3D map's files and the offline worker", () => {
  test.use({ serviceWorkers: "allow" });
  const kept = (page) => page.evaluate(async () => {
    const found = [];
    for (const name of await caches.keys()) for (const { url } of await (await caches.open(name)).keys()) found.push(new URL(url).pathname);
    return found;
  });

  test("a first visit that begins at /places/ keeps them for a return with no signal, and 3D view off lets the engine go @desktop", async ({ page }) => {
    await page.addInitScript(() => { window.__ENABLE_LOCAL_SERVICE_WORKER__ = true; });
    await open(page, "/places/", { engine: "real" });
    await expect.poll(async () => {
      const files = await kept(page);
      return ["/js/places-map-3d.js", "/data/places-map/trees.webp", "/data/places-map/cows.webp"].filter((file) => !files.includes(file));
    }, { timeout: 30_000 }).toEqual([]);
    expect((await kept(page)).some((file) => file.startsWith("/data/places-map/still/"))).toBe(true);
    await page.goto("/settings");
    await page.locator('input[name="settingsMap3d"][value="off"]').check({ force: true });
    await expect.poll(async () => (await kept(page)).includes("/js/places-map-3d.js")).toBe(false);
  });

  test("a picture still on its way when the worker takes over is kept once it is there @desktop", async ({ page }) => {
    await page.addInitScript(() => { window.__ENABLE_LOCAL_SERVICE_WORKER__ = true; });
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/\/data\/places-map\/trees\.webp/, async (route) => { await held; await route.continue(); });
    await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await expect.poll(async () => (await kept(page)).includes("/data/places-map/cows.webp"), { timeout: 30_000 }).toBe(true);
    expect(await kept(page)).not.toContain("/data/places-map/trees.webp");
    release();
    await expect.poll(() => kept(page), { timeout: 30_000 }).toContain("/data/places-map/trees.webp");
  });
});

test.describe("The heading of a town's Nearby page", () => {
  test("says Places in the town, to a screen reader, before and after the app has the page, and the town's name alone on its own page", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    const heading = page.getByRole("heading", { level: 1 });
    await expect(page.locator("#inspectorTitle button")).toBeVisible();
    await expect(heading).toHaveAccessibleName("Places in Loughton");
    await page.locator('#inspectorBody .town-tabs a', { hasText: "About" }).click();
    await expect(heading).toHaveAccessibleName("Loughton");
  });
});

test.describe("The progress line of the waiting pill", () => {
  for (const theme of ["light", "dark"]) {
    test(`stands out from its track, ${theme} @desktop`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await page.route(ENGINE, () => {});
      await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
      const bar = page.locator(".map-wait-pill.is-there .map-wait-bar");
      await expect(bar).toBeVisible();
      const ratio = await bar.evaluate((el) => {
        const light = (colour) => colour.match(/[\d.]+/g).slice(0, 3).map((part) => part / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
        const [a, b] = [light(getComputedStyle(el, "::before").backgroundColor), light(getComputedStyle(el).backgroundColor)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
  }
});

test.describe("The arrow towards a reader outside a raised town", () => {
  test.use({ deviceScaleFactor: 1 });

  // How many degrees the arrow is off the way from the middle of the clear part of the screen to where the reader is on the town.
  const off = (page) => page.evaluate(() => {
    const arrow = document.getElementById("townUserArrow");
    if (arrow.hidden) return 999;
    const at = placesMap3d.map.place(state.userLocation.longitude, state.userLocation.latitude);
    const rect = bestVisibleCanvasRect();
    const dpr = pixelRatio();
    const wanted = (Math.atan2(at[0] - (rect.x + rect.width / 2) / dpr, (rect.y + rect.height / 2) / dpr - at[1]) * 180) / Math.PI;
    const drawn = Number(/rotate\(([-\d.]+)deg\)/.exec(arrow.style.transform)[1]);
    return Math.abs(((drawn - wanted + 540) % 360) - 180);
  });

  for (const [side, longitude] of [["east", 0.2], ["west", -0.09]]) {
    test(`points at where they are, ${side} of the town, also after two fingers have turned it`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "two fingers");
      const errors = await openMoving(page, "/places/loughton/");
      await page.evaluate((lon) => { applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.646, longitude: lon } }, { preserveSelection: true }); requestDraw(); }, longitude);
      await film(page, (at) => !at.moving, 200);
      await page.clock.runFor(500);
      expect(await off(page)).toBeLessThan(3);
      const start = await look(page);
      await fingers(page, Array.from({ length: 13 }, (_, i) => [[0, 1], [Math.PI, 1]].map(([turn]) => [195 + Math.cos(turn + i * 0.07) * 90, 250 + Math.sin(turn + i * 0.07) * 90])));
      await film(page, (at) => !at.moving, 200);
      expect(Math.abs((await look(page)).yaw - start.yaw)).toBeGreaterThan(0.4);
      await page.clock.runFor(100);
      expect(await off(page)).toBeLessThan(3);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("Small repairs to the 3D Places map", () => {
  const still = (page) => page.locator(".places-map-still");

  // A browser that does not say how good its connection is, as Safari, with the app's own downloads at this speed.
  for (const [how, ms, fetched] of [["slow", 1000, false], ["fast", 100, true]]) {
    test(`where the connection is not told and the visit's downloads were ${how}, the forest's large pictures are ${fetched ? "" : "not "}fetched ahead`, async ({ page }) => {
      await page.addInitScript((took) => {
        Object.defineProperty(navigator, "connection", { configurable: true, get: () => undefined });
        const entries = performance.getEntriesByType.bind(performance);
        performance.getEntriesByType = (type) => (type === "resource" ? [{ transferSize: 100000, responseStart: 1000, responseEnd: 1000 + took }] : entries(type));
      }, ms);
      const asked = [];
      page.on("request", (request) => asked.push(request.url()));
      const picture = page.waitForRequest(/\/places-map\/still\/(land|forest)-/);
      await open(page, "/nearby");
      await picture;
      const ahead = () => asked.some((url) => /places-map\/(ground|trees|cows)|still\/town-/.test(url));
      await expect.poll(() => asked.some((url) => ENGINE.test(url))).toBe(true);
      // The app has had its one look at whether to fetch ahead, and a later request has been and gone: whatever it meant to ask for, it has.
      await page.waitForFunction(() => placesMap3d.looked, null, { timeout: 20000 });
      await page.evaluate(() => fetch("/css/base.css").then((answer) => answer.blob()));
      if (fetched) await expect.poll(ahead).toBe(true);
      expect(ahead()).toBe(fetched);
    });
  }

  test("with reduced motion a town's picture moves with the panel", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the sheet");
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Reached from another screen: one that the page had up from its first paint follows already.
    await open(page, "/nearby", { hold: true });
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    const picture = page.locator(".places-map-still-picture");
    await expect(still(page)).toHaveClass(/is-up/);
    const top = () => picture.evaluate((el) => parseFloat(el.style.top));
    await waitForUiToSettle(page);
    const before = await top();
    await page.evaluate(() => setInspectorMinimized(true));
    await expect.poll(top).not.toBe(before);
  });

  for (const reduced of [true, false]) {
    test(`a town's held picture follows a panel measured by another caller, ${reduced ? "reduced motion" : "animated"}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "the sheet");
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      // Reached from another screen: one that the page had up from its first paint follows already.
      await open(page, "/nearby", { hold: true });
      await page.evaluate(() => navigateInApp("/places/loughton/"));
      const picture = page.locator(".places-map-still-picture");
      await expect(still(page)).toHaveClass(/is-up/);
      // Independently project the still into the current panel's visible area, without calling
      // placesMapMeasure (which would itself consume the update this test is about).
      const geometry = () => picture.evaluate((el) => {
        const stage = placesMapStage().getBoundingClientRect(), dpr = pixelRatio();
        const collapsed = els.inspector.classList.contains("minimized");
        const free = bestVisibleCanvasRect({ assumeInspectorOpen: !collapsed });
        const top = Math.max(free.y / dpr, aheadSafeTopPx());
        const bottom = Math.max(0, stage.height - (free.y + free.height) / dpr);
        const area = { x: free.x / dpr + 8, y: top + 8, w: Math.max(80, free.width / dpr - 16),
          h: Math.max(80, stage.height - top - bottom - 16) };
        const expected = placesTownStillBox("loughton", stage, area);
        const box = ["left", "top", "width", "height"].map((side) => parseFloat(el.style[side]));
        const error = Math.max(...[expected.x, expected.y, expected.w, expected.h].map((value, i) => Math.abs(box[i] - value)));
        return { collapsed, panelHeight: els.inspector.getBoundingClientRect().height, box, error };
      });
      await waitForUiToSettle(page);
      const before = await geometry();
      expect(before.collapsed).toBe(false);
      expect(before.error).toBeLessThan(0.5); // CSS/device pixel rounding.
      await page.evaluate(() => {
        const follow = placesMapStillFollow, place = placesMapStillPlace;
        window.__stillPlacements = 0;
        window.__stillFollowAnimated = false;
        placesMapStillPlace = () => {
          window.__stillPlacements += 1;
          place();
        };
        // The 2D drawing path or layout observer can already have measured an updated panel.
        // Reproduce that ordering without changing the inset values, timing or actual resize.
        placesMapStillFollow = () => {
          if (placesMapMeasure()) window.__stillMeasuredFirst = true;
          const previous = window.__stillPlacements;
          follow();
          if (window.__stillPlacements !== previous && placesMap3d.still.el.firstElementChild.getAnimations()
            .some((animation) => animation.playState === "running")) window.__stillFollowAnimated = true;
        };
        setInspectorMinimized(true);
      });
      await expect.poll(async () => {
        const at = await geometry();
        return { collapsed: at.collapsed, panelShrank: at.panelHeight < before.panelHeight - 50,
          pictureMoved: Math.abs(at.box[1] - before.box[1]) > 1, pictureFits: at.error < 0.5 };
      }).toEqual({ collapsed: true, panelShrank: true, pictureMoved: true, pictureFits: true });
      expect(await page.evaluate(() => window.__stillMeasuredFirst)).toBe(true);
      expect(await page.evaluate(() => window.__stillFollowAnimated)).toBe(!reduced);
      await waitForUiToSettle(page);
      expect((await geometry()).error).toBeLessThan(0.5);
      // When all consumers see the same size no additional image placement or animation is needed.
      expect(await page.evaluate(() => {
        const previous = window.__stillPlacements;
        for (let n = 0; n < 5; n += 1) placesMapStillFollow();
        return window.__stillPlacements - previous;
      })).toBe(0);
    });
  }

  test("the list of places is as high as it was left after Settings and Back", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the sheet");
    await open(page, "/places/");
    await placesList(page);
    const height = () => page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height));
    await waitForUiToSettle(page);
    const before = await height();
    await page.locator("#settingsToggle").click();
    await expect(page.locator('input[name="settingsMap3d"][value="always"]')).toBeVisible();
    await page.locator("#inspectorBack").click();
    await expectForest(page);
    await expect.poll(height).toBe(before);
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
  });

  for (const file of ["places-map.js", "places-town-still.js"]) {
    test(`the app starts when js/${file} does not come @desktop`, async ({ page }) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(new RegExp(`/js/${file.replace(".", "\\.")}`), (route) => route.abort());
      for (const path of ["/places/", "/places/loughton/"]) {
        await open(page, path);
        await expect(page.locator("#inspectorBody")).not.toBeEmpty();
      }
      // A town's picture from the first paint does not stay over the flat map, which takes a tap.
      await expect(page.locator(".places-map-still")).toHaveCount(0);
      expect(await elementAt(page, onTheMap(page))).toBe("mapCanvas");
      expect(errors).toEqual([]);
    });
  }

  test("after Whole forest by keyboard the focus is on the panel, not under the 3D picture @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await page.evaluate(() => placesMapStrayed("loughton"));
    const pill = page.getByRole("button", { name: "Back to Loughton" });
    await pill.focus();
    await page.keyboard.press("Enter");
    await page.evaluate(() => placesMapStrayed(null));
    expect(await page.evaluate(() => Boolean(document.activeElement.closest("#inspector")))).toBe(true);
  });

  test("a waiting town says that it is growing once", async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => {
      window.__said = 0;
      new MutationObserver((changes) => { window.__said += changes.filter(({ target }) => target.className === "map-wait-words").length; }).observe(document, { childList: true, subtree: true });
    });
    await open(page, "/places/loughton/", { hold: true });
    await page.clock.fastForward(5000);
    await page.clock.fastForward(5000);
    await expect(page.locator(".map-wait-words")).toHaveText("Growing Loughton");
    expect(await page.evaluate(() => window.__said)).toBe(1);
  });
});

for (const theme of ["light", "dark"]) {
  test.describe(`The 3D Places map, screens on the way and over it, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
    });
    const suffix = theme === "dark" ? "-dark" : "";
    const noStrip = (page) => page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    async function openStill(page, path) {
      await openReal(page, path, { drawn: true });
      await noStrip(page);
      let before = -1;
      await expect.poll(async () => { const was = before; before = await page.evaluate(() => placesMap3d.map.state.frames); return before === was; }, { intervals: [500] }).toBe(true);
    }

    test(`snapshot: a town's still picture while its 3D town is on the way, ${theme}`, async ({ page }) => {
      await page.route(ENGINE, () => {});
      await open(page, "/places/loughton/", { engine: "real", until: "domcontentloaded" });
      await noStrip(page);
      await expect.poll(() => page.locator(".places-map-still img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
      await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton", { timeout: 15000 });
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-town-waiting${suffix}.png`);
    });

    test(`snapshot: Places when the 3D map does not come, ${theme}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "only a phone's Places has its own sheet; a desktop's is the usual towns map and panel");
      const lost = page.waitForEvent("requestfailed", (request) => ENGINE.test(request.url()));
      await open(page, "/places/", { engine: "broken" });
      await lost;
      await noStrip(page);
      await page.waitForFunction(() => placesMap3d.noScript);
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await expect(page.locator(".places-map-still, .map-wait-pill.is-there")).toHaveCount(0);
      await expect(page.locator("#inspector")).toHaveClass(/minimized/);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`places-3d-none${suffix}.png`);
    });

    test(`snapshot: a town pointed at on the 3D forest, ${theme}`, async ({ page, isMobile }) => {
      test.skip(isMobile, "nothing can be pointed at with a finger");
      await openStill(page, "/places/");
      const at = (await spotsOf(page))["lopping-hall"].at;
      await page.mouse.move(at[0], at[1] - 8);
      await page.waitForFunction(() => placesMap3d.map.state.names.some(({ slug, shown }) => slug === "loughton" && shown > 0.99) && !placesMap3d.map.state.moving);
      await waitForUiToSettle(page);
      // A town that is pointed at is drawn again and again, its station's dot with it, and software drawing is too slow for a picture of
      // that: the last frame is held.
      await waitForFrames(page, 3);
      await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
      await expect(page).toHaveScreenshot(`places-3d-forest-pointed${suffix}.png`);
    });

    // Two restaurants of Loughton are at one spot: a tap on their pin comes nearer until no zoom would part them, then spreads
    // them round the spot and lists them. Only the restaurants are chosen: with every category the two are deep in larger groups,
    // and coming nearer to those leaves them under the sheet.
    test(`snapshot: two places at one spot, spread over the 3D town and listed, ${theme}`, async ({ page, isMobile }) => {
      const pair = [/Bengal Spice/, /Forest tandoori/];
      // With reduced motion, as the other still pictures are: nothing sways, so two runs draw the same frame.
      await openReal(page, "/places/loughton/restaurants/");
      await noStrip(page);
      const pairExpanded = () => page.evaluate(() => {
        const names = state.clusterExpanded?.items.map((item) => item.name) || [];
        return names.length === 2 && names.includes("Bengal Spice") && names.some((name) => /Forest tandoori/.test(name));
      });
      // Larger groups can expand before their nested, co-located pair is spread.
      for (let taps = 0; taps < 6 && !(await pairExpanded()); taps += 1) {
        const index = await page.evaluate(() => placesMap3d.painted.findIndex(({ items }) => items.some((item) => item.name === "Bengal Spice")));
        const [x, y] = (await pinsOf(page))[index].face;
        await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
        await page.waitForFunction(() => !state.viewportAnimationTo && !placesMap3d.map.state.moving);
        await waitForUiToSettle(page);
      }
      await expect(page.locator("#inspectorBody .nearest-list > li:not(.nearest-more)")).toHaveText(pair);
      await expect(page.locator(".pin-spread-pin")).toHaveCount(pair.length);
      for (const name of pair) await expect(page.locator(".pin-spread").getByRole("button", { name })).toBeInViewport();
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      // Drawn only now: software drawing is too slow for every frame of the way in. A map at rest draws nothing until something
      // asks it to: the app's word of no buses does.
      await startDrawing(page);
      await page.evaluate(() => placesMap3d.map.buses([]));
      let before = -1;
      await expect.poll(async () => { const was = before; before = await page.evaluate(() => placesMap3d.map.state.frames); return before === was; }, { intervals: [500] }).toBe(true);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-town-group${suffix}.png`);
    });

    test.describe("with the reader in the town", () => {
      test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6417, longitude: 0.0555, accuracy: 5 } });
      test(`snapshot: "You" among a town's pins, ${theme}`, async ({ page }) => {
        await openStill(page, "/places/loughton/pubs/");
        await expect.poll(() => page.evaluate(() => Boolean(placesMap3d.map.state.you) && placesMap3d.painted.length > 0), { timeout: 15000 }).toBe(true);
        await waitForUiToSettle(page);
        await expect(page).toHaveScreenshot(`places-3d-town-you${suffix}.png`);
      });
    });
  });
}

// A cow from a real collar, tapped on a raised town: her page is there with the town kept (spec-data-rendering.md, "A place in the town").
test.describe("A real cow on a raised town", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  const press = (page, isMobile, [x, y]) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  // The top of a cow on the screen, the camera, her pin's ink over her, and the page.
  const cow = (page, serial) => page.evaluate((wanted) => {
    const at = placesMap3d.map.cow(wanted);
    const dpr = pixelRatio();
    const { data, width } = els.overlayCanvas.getContext("2d").getImageData(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
    const inked = (x, y) => data[(Math.round(y * dpr) * width + Math.round(x * dpr)) * 4 + 3] > 200;
    const { at: eye, dist, yaw, pitch } = placesMap3d.map.state;
    return { at, pin: Boolean(at) && inked(at[0], at[1] - 25), eye: [...eye, dist, yaw, pitch].map((value) => Number(value.toFixed(2))), width: placesMapStage().clientWidth };
  }, serial);
  const tapCow = async (page, isMobile, serial) => {
    const { at } = await cow(page, serial);
    await press(page, isMobile, [at[0], at[1] + 6]);
  };
  const feed = (page, collars, pasture = null) => page.evaluate(([list, ring]) => {
    const pastures = ring ? [{ geometry: { type: "Polygon", coordinates: [ring] } }] : state.cowPastures;
    applyCowData(list.map((c) => ({ ...c, type: "cattle", point: projectLonLat(c.longitude, c.latitude) })), pastures, Date.now(), { persist: false });
    requestDraw();
  }, [collars, pasture]);
  const collars = (page) => page.evaluate(() => state.cows.map(({ serialNo, latitude, longitude }) => ({ serialNo, latitude, longitude })));
  const wait = async (page, seconds) => { for (let i = 0; i < seconds * 4; i += 1) await page.clock.fastForward(250); };

  test("a real cow tapped on the 3D town has her page there, with the camera and her own pin on her, and Back is the town as it was @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/high-beach/");
    const town = await look(page);
    const before = await cow(page, "E2E-001");
    await tapCow(page, isMobile, "E2E-001");
    const down = await film(page, atPlace("high-beach"));
    for (const at of down) expect([["town", "place"].includes(at.stage), at.opacity, at.covering], at.stage).toEqual([true, 1, true]);
    await expect(page).toHaveURL(/\/nearby#cow=E2E-001$/);
    await expect(page.locator("#inspectorType")).toHaveText("Grazing cow");
    await rest(page, (at) => !at.moving);
    const there = await cow(page, "E2E-001");
    expect(there.pin, "her pin stands over her").toBe(true);
    expect(there.at[1], "and she is drawn larger than from the whole town").toBeGreaterThan(0);
    expect(Math.abs(there.at[0] - (isMobile ? there.width / 2 : there.at[0]))).toBeLessThan(40);
    expect(there.eye, "the camera has come to her").not.toEqual(before.eye);
    // She grazes where she is, by her pin, and the camera is still.
    await wait(page, 20);
    const later = await cow(page, "E2E-001");
    expect(Math.hypot(later.at[0] - there.at[0], later.at[1] - there.at[1])).toBeLessThan(3);
    expect(later.eye).toEqual(there.eye);
    // A tap on her again changes nothing.
    await tapCow(page, isMobile, "E2E-001");
    await wait(page, 1);
    await expect(page).toHaveURL(/#cow=E2E-001$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    await back(page);
    await film(page, raised("high-beach"));
    await expectTownPage(page, "high-beach");
    expect((await look(page)).dist).toBeCloseTo(town.dist, 1);
    expect(errors).toEqual([]);
  });

  test("while her page is open the feed may move her, or lose her, and the town stays", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/high-beach/");
    await tapCow(page, isMobile, "E2E-001");
    await film(page, atPlace("high-beach"));
    await rest(page, (at) => !at.moving);
    const there = await cow(page, "E2E-001");
    const [one, two] = await collars(page);
    // A few metres on: she stays by her pin.
    await feed(page, [{ ...one, latitude: one.latitude + 0.0001 }, two]);
    await wait(page, 3);
    const near = await cow(page, "E2E-001");
    expect(Math.hypot(near.at[0] - there.at[0], near.at[1] - there.at[1])).toBeLessThan(3);
    // Moved to another pasture: the camera goes to her.
    const ring = [[0.031, 51.653], [0.039, 51.653], [0.039, 51.66], [0.031, 51.66], [0.031, 51.653]];
    const away = [{ ...one, latitude: 51.6565, longitude: 0.035 }, { ...two, latitude: 51.6567, longitude: 0.0355 }];
    await feed(page, away, ring);
    await expect.poll(async () => { await wait(page, 1); return (await cow(page, "E2E-001")).eye.join() !== there.eye.join(); }).toBe(true);
    await rest(page, (at) => !at.moving);
    const moved = await cow(page, "E2E-001");
    expect(moved.pin, "her pin has gone with her").toBe(true);
    await feed(page, [away[1]], ring);
    await wait(page, 3);
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    await expect(page.locator("#inspectorType")).toHaveText("Grazing cow");
    expect((await cow(page, "E2E-001")).eye).toEqual(moved.eye);
    expect(errors).toEqual([]);
  });

  test("a cow who is outside every town is on the 2D map; one on a town's land is looked at in 3D, also from the 2D map @desktop", async ({ page }) => {
    await open(page, "/places/high-beach/");
    await expectTownPage(page, "high-beach");
    const [one, two] = await collars(page);
    // A little way off her pasture, outside every town.
    const out = await page.evaluate(() => { for (let west = 0.01; ; west += 0.002) if (!loadedTowns().some((town) => pointInTown(town, 0.045 - west, 51.665))) return { latitude: 51.665, longitude: 0.045 - west }; });
    await feed(page, [{ ...one, ...out }, two]);
    // Until the town no longer draws her.
    await page.waitForFunction((serial) => !placesMap3d.map.cow(serial), one.serialNo);
    await goTo(page, `/nearby#cow=${one.serialNo}`);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await goTo(page, "/places/high-beach/walks/");
    await goTo(page, `/nearby#cow=${two.serialNo}`);
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: a real cow opened on the 3D town with 3D navigation on, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await openReal(page, "/places/high-beach/", { drawn: true });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await goTo(page, "/nearby#cow=E2E-002");
      await page.waitForFunction(() => { const { visiting, detailed, moving, near } = placesMap3d.map.state; return visiting && !moving && detailed && near > 0; });
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-cow${theme === "dark" ? "-dark" : ""}.png`);
    });
  }
});

test.describe("A 3D map that does not come is no failure of the app", () => {
  test("the card that says the app did not load is not shown, and the 2D map is there", async ({ page }) => {
    const lost = page.waitForEvent("requestfailed", (request) => ENGINE.test(request.url()));
    await open(page, "/places/", { engine: "broken" });
    await lost;
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
    await expect(page.locator("#bootFailed")).toBeHidden();
  });
});

// Bengal Spice and Forest tandoori stand at one spot: no zoom parts them, so a tap opens them where they are (spec-data-rendering.md, "A town's pins").
test.describe("A group of pins that cannot be parted, and a cow with You on", () => {
  test.use({ deviceScaleFactor: 1 });

  const TWO = [/Bengal Spice/, /Forest tandoori/];
  const rows = (page) => page.locator("#inspectorBody .nearest-list > li:not(.nearest-more)");
  const backToLoughton = (page) => page.getByRole("button", { name: "Back to Loughton" });
  // Two that no zoom parts open at once where the whole town is seen from; a group that can be parted is gone in on first.
  async function expectCamera(dist, whole, held) {
    if (held > TWO.length) expect(dist, "the camera stays where the taps brought it").toBeLessThan(whole * 0.8);
    else expect(dist, "the camera has not moved").toBeCloseTo(whole, 0);
  }
  async function expectTheTwo(page) {
    await expect(rows(page)).toHaveText(TWO);
    await expect(backToLoughton(page), "one way back").toHaveCount(1);
    await expect(page.locator("#inspector").getByRole("button", { name: "Back to Loughton" }), "and it is the panel's").toBeVisible();
  }

  test("on the 3D town it lists its own two places, and Back to Loughton brings back the list and the town as it was @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/loughton/restaurants/");
    await settle(page);
    const all = await rows(page).count();
    expect(all).toBeGreaterThan(30);
    const whole = await look(page);
    // What the pin that is tapped holds at first: the two alone, or a larger group that can be parted.
    const held = await page.evaluate(() => placesMap3d.painted.find(({ items }) => items.some((item) => item.name === "Bengal Spice")).items.length);
    for (let i = 0; i < 6 && !(await page.evaluate(() => Boolean(state.clusterExpanded))); i += 1) {
      const index = await page.evaluate(() => placesMap3d.painted.findIndex(({ items }) => items.some((item) => item.name === "Bengal Spice")));
      const [x, y] = (await pinsOf(page))[index].face;
      await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await rest(page, (at) => !at.moving);
      await settle(page);
    }
    await expectTheTwo(page);
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await expectCamera((await look(page)).dist, whole.dist, held);

    await backToLoughton(page).click();
    await expect(page).toHaveURL(/\/places\/loughton\/restaurants\/$/);
    await rest(page, pinned("loughton", "/places/loughton/restaurants/"));
    await settle(page);
    await expect(rows(page)).toHaveCount(all);
    await expect(backToLoughton(page).and(page.locator("button"))).toHaveCount(0);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
    expect(errors).toEqual([]);
  });

  test("the device's Back from such a group shows the whole town again, as Back to Loughton does @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/loughton/restaurants/");
    await settle(page);
    const whole = await look(page);
    // What the pin that is tapped holds at first: the two alone, or a larger group that can be parted.
    const held = await page.evaluate(() => placesMap3d.painted.find(({ items }) => items.some((item) => item.name === "Bengal Spice")).items.length);
    for (let i = 0; i < 6 && !(await page.evaluate(() => Boolean(state.clusterExpanded))); i += 1) {
      const index = await page.evaluate(() => placesMap3d.painted.findIndex(({ items }) => items.some((item) => item.name === "Bengal Spice")));
      const [x, y] = (await pinsOf(page))[index].face;
      await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await rest(page, (at) => !at.moving);
      await settle(page);
    }
    await expectTheTwo(page);
    const near = await look(page);
    await expectCamera(near.dist, whole.dist, held);
    // A group opened from inside that one: one step back keeps the camera where it is.
    await page.evaluate(() => focusNearbyOnClusterGroup({ items: [state.clusterExpanded.items[0]], itemType: "landmark" }));
    await rest(page, (at) => !at.moving);
    await settle(page);
    await expect(rows(page)).toHaveCount(1);
    await back(page);
    await rest(page, (at) => !at.moving);
    await settle(page);
    await expectTheTwo(page);
    expect((await look(page)).dist).toBeCloseTo(near.dist, 0);

    await back(page);
    await expect(page).toHaveURL(/\/places\/loughton\/restaurants\/$/);
    await rest(page, pinned("loughton", "/places/loughton/restaurants/"));
    await settle(page);
    expect((await look(page)).dist).toBeCloseTo(whole.dist, 0);
    expect(errors).toEqual([]);
  });

  test("on the 2D map it lists its own two places too, and Back to Loughton brings back the list @desktop", async ({ page }) => {
    await open(page, "/places/loughton/restaurants/", { force: false });
    await expect.poll(() => rows(page).count()).toBeGreaterThan(30);
    const all = await rows(page).count();
    // What a tap on the group does.
    await page.evaluate(() => focusNearbyOnClusterGroup({ items: state.landmarks.filter((place) => /^(Bengal Spice|Forest tandoori)$/.test(place.name)), itemType: "landmark" }));
    await expectTheTwo(page);
    await backToLoughton(page).click();
    await expect(page).toHaveURL(/\/places\/loughton\/restaurants\/$/);
    await expect(rows(page)).toHaveCount(all);
  });
});

// A real cow opened with "You" on: the way to her is drawn and the panel's arrow points to her, as for any place.
test.describe("The way to a real cow on a raised town", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  // About 250 m west of E2E-001.
  test.use({ deviceScaleFactor: 1, permissions: ["geolocation"], geolocation: { latitude: 51.665, longitude: 0.0414, accuracy: 5 } });

  // How much of the route has ink on it, and how far the panel's arrow is from the way to her on the screen, in degrees.
  const way = (page) => page.evaluate(() => {
    const { map } = placesMap3d;
    const dpr = pixelRatio();
    const [width, height] = [els.overlayCanvas.width, els.overlayCanvas.height];
    const { data } = els.overlayCanvas.getContext("2d").getImageData(0, 0, width, height);
    const inked = ([x, y]) => {
      for (let dx = -6; dx <= 6; dx += 2) for (let dy = -6; dy <= 6; dy += 2) {
        const [px, py] = [Math.round((x + dx) * dpr), Math.round((y + dy) * dpr)];
        if (px >= 0 && px < width && py >= 0 && py < height && data[(py * width + px) * 4 + 3] > 60) return true;
      }
      return false;
    };
    const line = placesMapRoute(selectedRoutePoints(selectedCompassTarget())).flat().map((point) => { const { longitude, latitude } = unprojectPoint(point); return map.place(longitude, latitude); });
    // Points evenly along the line, not only at its corners.
    const along = line.slice(1).flatMap((b, i) => { const a = line[i]; const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10); return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); });
    const from = map.place(state.userLocation.longitude, state.userLocation.latitude);
    const to = map.place(state.selected.item.longitude, state.selected.item.latitude);
    const { a, b } = new DOMMatrix(getComputedStyle(document.querySelector("#compassArrow")).transform);
    const off = (Math.atan2(b, a) * 180) / Math.PI - (Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI;
    return { you: Boolean(map.state.you), points: along.length, drawn: along.filter(inked).length / Math.max(1, along.length), off: Math.abs((((off % 360) + 540) % 360) - 180) };
  });
  const ready = () => { ensureRoutingGraph(); return hasRealLocation() && state.routingGraphReady && Boolean(state.buildingsLoaded); };
  async function expectTheWay(page) {
    await expect(page.locator("#inspectorType")).toHaveText("Grazing cow");
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    const now = await way(page);
    expect(now.you, "You").toBe(true);
    expect(now.points, "a line").toBeGreaterThan(5);
    expect(now.drawn, "drawn on the land").toBeGreaterThan(0.6);
    expect(now.off, "the arrow points to her").toBeLessThan(10);
  }

  test("the route line and the panel's arrow lead from You to her @desktop", async ({ page, isMobile }) => {
    // The herd is drawn from High Beach, but this collar's real point is in Loughton.
    // A deliberate navigation tap follows the collar's point (unlike the static look).
    const errors = await openMoving(page, "/places/high-beach/");
    await expect.poll(async () => {
      for (let i = 0; i < 20; i += 1) await page.clock.fastForward(5);
      return page.evaluate(ready);
    }, { timeout: 30000 }).toBe(true);
    // A deliberate tap starts directions now. This case exercises the 3D route, so choose
    // the navigation preference rather than the file's default static-look fixture.
    await page.evaluate(() => setNav3dPreference(true));
    const [x, y] = await page.evaluate(() => placesMap3d.map.cow("E2E-001"));
    await (isMobile ? page.touchscreen.tap(x, y + 6) : page.mouse.click(x, y + 6));
    expect(await page.evaluate(() => nav3dDestination()?.slug)).toBe("loughton");
    await film(page, atPlace("loughton"), 200); // existing bound for a cross-town place journey
    await rest(page, (at) => !at.moving);
    await settle(page);
    await expectTheWay(page);
    expect(errors).toEqual([]);
  });

  test("with reduced motion the view cuts to her, with the line and the arrow the same", async ({ page }) => {
    await openReal(page, "/places/high-beach/");
    await page.waitForFunction(ready);
    await goTo(page, "/nearby#cow=E2E-001");
    await page.waitForFunction(() => placesMap3d.map.state.led);
    await waitForUiToSettle(page);
    await expectTheWay(page);
  });
});

test.describe("The 3D Places map by a late clock", () => {
  test.use({ deviceScaleFactor: 1 });

  // Every frame carries a time 2 ms before the one that the page's clock had until then, as a frame does that began just before the page drew something.
  test("comes up and is drawn on where a frame began a little before the last picture was drawn", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      const frame = requestAnimationFrame.bind(window);
      let [clock, began, real] = [performance.now(), 0, 0];
      performance.now = () => clock;
      window.requestAnimationFrame = (f) => frame((t) => { if (t !== real) { real = t; began = clock - 2; clock += 16.7; } f(began); });
    });
    await open(page, "/places/", { engine: "real", motion: true });
    await expect.poll(() => page.evaluate(() => (placesMap3d.map ? [placesMap3d.mode, placesMap3d.map.state.fade, placesMap3d.map.state.moving] : null)), { timeout: 30000, message: String(errors) })
      .toEqual(["forest", 1, false]);
    const frames = () => page.evaluate(() => placesMap3d.map.state.frames);
    const before = await frames();
    await expect.poll(frames, "its trains and cows go on").toBeGreaterThan(before + 3);
    // It fades away, also with a picture drawn at once in every frame, as while a panel is moved: a late frame never takes any of that back.
    const fades = await page.evaluate(() => new Promise((done) => {
      const { map } = placesMap3d;
      const seen = [];
      map.hide();
      (function on() {
        // As the frame left it, and then with the picture drawn at once.
        seen.push(map.state.fade);
        map.resize();
        seen.push(map.state.fade);
        if (seen.length < 20) requestAnimationFrame(on);
        else done(seen);
      })();
    }));
    expect(fades.at(-1), "it is on its way out").toBeLessThan(0.7);
    expect(fades).toEqual([...fades].sort((a, b) => b - a));
    expect(errors).toEqual([]);
  });
});

test.describe("A town chosen in the homepage's forest", () => {
  const small = (page) => page.viewportSize().width < 800;
  // The page with none of the app's own scripts until `release`. Every frame notes whether the page is painted, the town whose picture is whole
  // on it, where the panel and the nav bar are, and what the panel reads. `note`: the town was chosen on the homepage. `data`: it left the picture.
  async function arrive(page, { slug = "loughton", note = true, data = false, picture = null, motion = true } = {}) {
    await skipOnboarding(page);
    await mockCowApi(page);
    // As for a reader without the beta: a town's About has no walks to add.
    await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
    let release;
    const released = new Promise((done) => { release = done; });
    await page.route(/\/js\/native\.js/, async (route) => { await released; await route.continue(); });
    if (picture) await page.route(/\/still\/town-/, picture);
    await page.emulateMedia({ reducedMotion: motion ? "no-preference" : "reduce" });
    await page.goto("/css/base.css");
    const src = `data/places-map/still/town-${slug}-${small(page) ? "phone" : "wide"}-light.webp`;
    const still = data ? { src, data: `data:image/webp;base64,${fs.readFileSync(path.join(__dirname, "..", "..", src)).toString("base64")}` } : null;
    if (note) {
      await page.evaluate(([slug, still]) => {
        sessionStorage.setItem("ff-from-forest", slug);
        if (still) sessionStorage.setItem("ff-from-forest-still", JSON.stringify(still));
      }, [slug, still]);
    }
    await page.addInitScript(() => {
      window.__placesMap3dForce = true;
      window.__fake3dHold = true;
      window.__frames = [];
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: false, v: 2 }));
      const watch = () => {
        requestAnimationFrame(watch);
        const panel = document.getElementById("inspector");
        if (!panel) return;
        const painted = panel.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        const img = document.querySelector("#placesMapStage .places-map-still img");
        const shows = Boolean(img) && img.complete && img.naturalWidth > 0 && img.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        const box = (el) => { const { left, top, width, height } = el.getBoundingClientRect(); return [left, top, width, height].map(Math.round); };
        window.__frames.push({
          painted, parsed: document.readyState !== "loading", entering: document.documentElement.dataset.entrance === "places", town: painted && shows ? box(img) : null, left: shows && img.src.startsWith("data:"),
          panel: box(panel), nav: box(document.querySelector(".inspector-actions")),
          text: [...panel.querySelectorAll(".inspector-title-section, .inspector-tools, .inspector-scroll")].map((el) => el.innerText.replace(/\s+/g, " ").trim()).join(" | "),
          faded: [...panel.querySelectorAll(".town-tabs, .town-about, .town-stats-list > li, .town-sheet-icon")].filter((el) => !el.checkVisibility({ opacityProperty: true }) || Number(getComputedStyle(el).opacity) < 1).length,
        });
      };
      requestAnimationFrame(watch);
    });
    await page.goto(`/places/${slug}/`, { waitUntil: "commit" });
    await expect(page.locator("#inspector")).toBeAttached();
    return release;
  }
  const painted = (page) => page.evaluate(() => window.__frames.filter((at) => at.painted));
  const stood = (page) => expect.poll(async () => (await painted(page)).at(-1)?.town || null);
  // The panel and the nav bar come from off the screen, one way, to where they stay, and the town stands still under them.
  async function expectOneSlide(page) {
    const seen = await painted(page);
    const { width, height } = page.viewportSize();
    expect(seen.filter((at) => !at.town), "every painted frame has the town").toEqual([]);
    expect(seen.filter((at) => at.town.some((v, i) => Math.abs(v - seen[0].town[i]) > 1)), "the town does not move").toEqual([]);
    const [axis, across, edge] = small(page) ? [1, 0, height] : [0, 1, width];
    for (const part of ["panel", "nav"]) {
      const way = seen.map((at) => at[part][axis]);
      expect(way[0], `${part} is off the screen at first`).toBeGreaterThanOrEqual(edge);
      expect(way.at(-1), `${part} ends on the screen`).toBeLessThan(edge);
      expect(way.filter((v, i) => i && v > way[i - 1] + 1), `${part} goes one way`).toEqual([]);
      expect(new Set(seen.map((at) => at[part][across])).size, `${part} goes straight`).toBe(1);
    }
  }
  const rested = async (page) => {
    await stood(page).not.toBeNull();
    await page.waitForFunction(() => document.getElementById("inspector").getAnimations().length === 0);
    await waitForFrames(page, 3);
  };

  test("with the picture it was left, the first painted frame has the town and the panel then slides in once, with no script of the app @desktop", async ({ page }) => {
    await arrive(page, { data: true, picture: async () => {} });
    await rested(page);
    await expectOneSlide(page);
    expect((await painted(page))[0].left).toBe(true);
  });

  test("with no picture left the page is not painted until the picture is there @desktop", async ({ page }) => {
    await arrive(page, { picture: async (route) => { await new Promise((done) => setTimeout(done, 250)); await route.continue(); } });
    await rested(page);
    await expectOneSlide(page);
  });

  test("a picture that never comes does not keep the page from the reader @desktop", async ({ page }) => {
    await arrive(page, { picture: async () => {} });
    await expect.poll(async () => (await painted(page)).length, { timeout: 3000 }).toBeGreaterThan(0);
    await expect(page.locator("#inspector")).toBeInViewport();
  });

  test("with reduced motion the panel is there from the first painted frame @desktop", async ({ page }) => {
    await arrive(page, { data: true, motion: false });
    await rested(page);
    const seen = await painted(page);
    expect(seen.filter((at) => !at.town || String(at.panel) !== String(seen.at(-1).panel))).toEqual([]);
  });

  test("when the app takes over, the town stays where it is and the note and picture are used up @desktop", async ({ page }) => {
    const release = await arrive(page, { data: true });
    await stood(page).not.toBeNull();
    release();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing Loughton");
    await expectOneSlide(page);
    expect(await page.evaluate(() => [sessionStorage.getItem("ff-from-forest"), sessionStorage.getItem("ff-from-forest-still")])).toEqual([null, null]);
  });

  for (const [how, note] of [["chosen on the homepage", true], ["reached by its address", false]]) {
    test(`the panel of a town ${how} reads the same from its first frame while the app boots @desktop`, async ({ page }) => {
      // A summer morning: near sunset the panel ends with how much light is left, which only the app can know.
      await page.clock.setFixedTime(new Date("2026-06-15T09:00:00Z"));
      const release = await arrive(page, { slug: "chingford", note, data: note });
      await expect.poll(async () => (await painted(page)).length).toBeGreaterThan(0);
      release();
      // An arrival from the homepage has no entrance of the panel's content; a load by address has the one.
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
      // Past the longest of the entrances.
      await page.waitForTimeout(2500);
      const seen = await painted(page);
      const settledIn = note ? 0 : seen.findLastIndex((at) => at.entering) + 1;
      expect(seen.slice(settledIn).length).toBeGreaterThan(0);
      expect(seen.slice(settledIn).filter((at) => at.faded), "nothing of it fades in again").toEqual([]);
      // From the first frame with all of the page in it.
      const texts = (await painted(page)).filter((at) => at.parsed).map((at) => at.text);
      expect([...new Set(texts)]).toEqual([texts[0]]);
    });
  }
});

test.describe("The Explore tab with the 3D map", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const explore = (page) => page.locator("#exploreToggle");
  const tapExplore = async (page) => {
    await expect(explore(page)).toHaveAttribute("href", "/places/");
    await explore(page).click();
    await expectForest(page);
    await expect(explore(page)).toHaveAttribute("aria-current", "page");
  };

  test("from a town it goes home to the forest in one move, and Back is the town @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    await page.evaluate(() => { window.__samePage = true; });
    await tapExplore(page);
    expect((await calls(page)).at(-1)).toBe("leave");
    expect(await page.evaluate(() => window.__samePage)).toBe(true);
    await page.goBack();
    await expectTownPage(page, "loughton");
  });

  test("from a place on the raised town it goes to the forest, and Back is the place @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    const { findSlug: slug, name: title } = await page.evaluate(() => placesOf("loughton")[0]);
    await goTo(page, `/find/${slug}/`);
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    await expect(page.locator("#inspectorTitle")).toHaveText(title);
    await tapExplore(page);
    expect((await calls(page)).at(-1)).toBe("leave");
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/find/${slug}/$`));
    await expect(page.locator("#inspectorTitle")).toHaveText(title);
  });

  test("from Nearby it goes to the forest, and the global Nearby tab is the way back @desktop", async ({ page }) => {
    await open(page, "/nearby");
    await tapExplore(page);
    await placesList(page);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expectForest(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby$/);
  });

  test("from Settings over a town it goes to the forest, and Back is Settings @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/\/settings$/);
    await tapExplore(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("from a walk's page it goes to the forest, and Back is the walk @desktop", async ({ page }) => {
    await open(page, "/walks/save-the-forest");
    await expect(page.locator("#inspectorTitle")).toContainText("Save the forest");
    await tapExplore(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
    await expect(page.locator("#inspectorTitle")).toContainText("Save the forest");
  });

  test("on the forest, zoomed in, it stays and shows the whole forest again @desktop", async ({ page, isMobile }) => {
    await open(page, "/places/", { engine: "real" });
    await expectForest(page);
    const at = onTheMap(page);
    await page.mouse.move(at.x, at.y);
    await expect.poll(async () => {
      await page.mouse.wheel(0, -200);
      return pill(page).isVisible();
    }).toBe(true);
    await explore(page).click();
    await expect(pill(page)).toBeHidden();
    // A phone's panel is folded by it; beside the map the list is there.
    if (isMobile) await expect(page.locator("#inspector")).toHaveClass(/minimized/);
    else await expect(page.locator("[data-forest-panel]")).toBeVisible();
    await expectForest(page);
  });

  test("turning 3D view off in Settings keeps Explore distinct from Nearby @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expect(explore(page)).toHaveAttribute("href", "/places/");
    await page.locator("#settingsToggle").click();
    await page.locator('input[name="settingsMap3d"][value="off"]').check({ force: true });
    await expect(explore(page)).toHaveAttribute("href", "/places/");
    await explore(page).click();
    await expect(page).toHaveURL(/\/places\/$/);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
  });

  test("where the device cannot draw 3D, Explore still opens Places and Nearby is separate @desktop", async ({ page }) => {
    await open(page, "/places/loughton/", { force: false });
    await expect(explore(page)).toHaveAttribute("href", "/places/");
    await explore(page).click();
    await expect(page).toHaveURL(/\/places\/$/);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
  });
});

// Some of the painted buildings have a few low bushes at their feet (places-map/src/bushes.js).
test.describe("The 3D Places map's bushes", () => {
  test.use({ deviceScaleFactor: 1 });
  const hall = (page) => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall"));
  // Where each bush is, against its building: across and up, in parts of how tall the building stands.
  const placed = ({ at, top, bushes }) => bushes.map(([x, y]) => [(x - at[0]) / (at[1] - top[1]), (at[1] - y) / (at[1] - top[1])]);

  test("a building stands in low bushes, which keep their places as it is come nearer to", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    const before = await hall(page);
    expect(before.bushes.length).toBeGreaterThan(0);
    for (const [across, up] of placed(before)) {
      expect(Math.abs(across)).toBeLessThan(0.5);
      expect(up).toBeGreaterThan(0);
      expect(up).toBeLessThan(0.2);
    }
    await comeIn(page, before.at, 2);
    await expect.poll(() => hall(page).then((now) => now.at[1] - now.top[1])).toBeGreaterThan((before.at[1] - before.top[1]) * 1.15);
    await settled(page, "/places/loughton/");
    const after = await hall(page);
    placed(after).forEach(([across, up], i) => {
      expect(across).toBeCloseTo(placed(before)[i][0], 1);
      expect(up).toBeCloseTo(placed(before)[i][1], 1);
    });
  });

  test("a tap on a bush opens the building it stands by", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    // A church that nothing stands before, so that all of its bushes are to be seen.
    const { bushes: [[x, y]], link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "church-loughton"));
    await page.mouse.click(x, y);
    await expect(page).toHaveURL(new RegExp(link));
  });
});

test.describe("London on the 3D Places map", () => {
  const london = (page) => page.evaluate(() => placesMap3d.map.state.london);

  test("it is beside the forest, clear of the land, and not on a town's own page; with reduced motion it is there at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openReal(page, "/places/");
    await expect.poll(() => london(page)).not.toBeNull();
    const [x, y, w, h] = await london(page);
    const { width, height } = page.viewportSize();
    expect(x >= 0 && y >= 0 && x + w <= width && y + h <= height).toBe(true);
    await page.evaluate(() => chooseTown("loughton"));
    await expect.poll(() => london(page)).toBeNull();
  });
});

test.describe("The 3D Places map's recorded trees", () => {
  test.use({ deviceScaleFactor: 1 });

  test("on raised Walthamstow from close to, each single non-veteran town tree pin has a drawn tree at its foot @desktop", async ({ page, isMobile }) => {
    await openMoving(page, "/places/walthamstow/nearby/?show=trees");
    await rest(page, (at) => at.mode === "town:walthamstow" && !at.moving);
    // Nearer and nearer to the middle of it, until a few trees stand by themselves and it is close to: the non-veteran town trees are there from
    // 140 pixels to a map unit ("3D Places map").
    const { width, height } = page.viewportSize();
    let [lone, ppu] = [0, 0];
    for (let turns = 0; turns < 14 && (lone < 3 || ppu < 140); turns += 1) {
      await page.mouse.move(width / 2, height * 0.3);
      await page.mouse.wheel(0, -400);
      await rest(page, (at) => !at.moving);
      lone = await page.evaluate(() => placesMap3d.painted.filter((pin) => pin.items.length === 1 && pin.itemType === "town-tree").length);
      ppu = await page.evaluate(() => placesMap3d.map.state.ppu);
    }
    expect(ppu).toBeGreaterThanOrEqual(140);
    // where each single tree with a pin is, and the drawn tree nearest to it: how far off, in metres, and how tall it is drawn
    const feet = await page.evaluate(() => {
      const drawn = placesMap3d.map.woods("walthamstow");
      return placesMap3d.painted.filter((pin) => pin.items.length === 1 && pin.itemType === "town-tree").map(({ items }) => {
        const { longitude, latitude, townTree } = items[0];
        const [x, y] = [(longitude - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - latitude) * 1000];
        const near = drawn.map((tree) => ({ off: Math.hypot(tree.from[0] - x, tree.from[1] - y) * 111.2, tall: tree.tall })).sort((a, b) => a.off - b.off)[0];
        // A station's platforms have taken the place of the trees right by it.
        const station = placesMap3d.map.spots().some((spot) => spot.id.startsWith("station-") && Math.hypot(spot.on[0] - x, spot.on[1] - y) * 111.2 < 60);
        return { off: Math.round(near.off), tall: near.tall, station, townTree };
      });
    });
    expect(feet.length).toBeGreaterThanOrEqual(3);
    expect(feet.every((foot) => foot.townTree === true), "each pin is a non-veteran town tree").toBe(true);
    expect(feet.filter((foot) => foot.off > 8 && !foot.station), JSON.stringify(feet.map((foot) => foot.off))).toEqual([]);
    expect(Math.min(...feet.map((foot) => foot.tall)), "each to be seen").toBeGreaterThan(8);
  });
});

// A trial (js/places-map-sway.js): a phone's tilt moves the camera a little round the middle of what is looked at.
test.describe("The 3D Places map as the phone is tilted", () => {
  test.use({ deviceScaleFactor: 1 });

  // What the sensor says: tipped `side` degrees to one side, held at 45.
  const tilt = (page, side, beta = 45) => page.evaluate(([gamma, to]) => {
    window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { beta: to, gamma, alpha: null }));
  }, [side, beta]);
  const access = (page, is = "granted") => page.evaluate((to) => { state.compassPermission = to; }, is);
  const where = (page) => page.evaluate(() => Object.fromEntries(placesMap3d.map.spots().filter((spot) => spot.t === "loughton" && spot.seen).map(({ id, at }) => [id, at])));
  const frames = (page) => page.evaluate(() => placesMap3d.map.state.frames);
  const furthest = (a, b) => Math.max(...Object.keys(a).map((id) => apart(a[id], b[id])));
  // How much further to the side the building at the back has gone than the one at the front.
  const parted = (before, after) => {
    const [back, front] = [Object.keys(before).sort((a, b) => before[a][1] - before[b][1])].flatMap((ids) => [ids[0], ids.at(-1)]);
    return Math.abs((after[back][0] - before[back][0]) - (after[front][0] - before[front][0]));
  };
  async function town(page, path = "/places/loughton/") {
    const errors = await openMoving(page, path);
    await access(page);
    await tilt(page, 0);
    await second(page);
    return errors;
  }

  test("turns the town so that the far buildings move against the near ones, and comes back to rest", async ({ page }) => {
    const errors = await town(page);
    const before = await where(page);
    await tilt(page, 20);
    await second(page);
    const tilted = await where(page);
    expect(parted(before, tilted)).toBeGreaterThan(8);
    expect(await look(page), "nothing has been moved").toMatchObject({ away: false, stage: "town" });
    // Held like that, that way of holding it becomes the middle.
    for (let i = 0; i < 180; i += 1) await page.clock.fastForward(120);
    expect(furthest(before, await where(page))).toBeLessThan(1);
    expect(errors).toEqual([]);
  });

  test("lies still through the sensor's noise, and a tilt is no sign of a reader who has left", async ({ page }) => {
    await town(page);
    await page.clock.fastForward(121000);
    await second(page);
    const trains = () => page.evaluate(() => placesMap3d.map.state.carriages);
    const [before, stopped, drawn] = [await where(page), await trains(), await frames(page)];
    for (let i = 0; i < 60; i += 1) {
      await tilt(page, i % 2 ? 0.15 : -0.15, 45 + (i % 3 ? 0.1 : -0.1));
      await page.clock.fastForward(17);
    }
    expect(await frames(page)).toBe(drawn);
    expect(await where(page)).toEqual(before);
    await tilt(page, 20);
    await second(page);
    expect(parted(before, await where(page))).toBeGreaterThan(8);
    for (let i = 0; i < 180; i += 1) await page.clock.fastForward(120);
    const rested = await frames(page);
    await second(page);
    expect(await frames(page), "it rests when the phone does").toBe(rested);
    // The picture is as it was again, so a train that had run on would show.
    const now = await trains();
    expect(Math.max(...now.map((at, i) => apart(at, stopped[i]))), "the trains stayed asleep").toBeLessThan(1);
  });

  test("stays put where motion is to be reduced", async ({ page }) => {
    await town(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await second(page);
    const before = await where(page);
    await tilt(page, 20);
    await second(page);
    expect(furthest(before, await where(page))).toBeLessThan(0.5);
  });

  // A browser that has to be asked sends no readings until it has been, so there is nothing for the map to hold back.
  test("follows a phone that sends readings without being asked, and asks for nothing", async ({ page }) => {
    await page.addInitScript(() => {
      window.__asked = 0;
      DeviceOrientationEvent.requestPermission = () => { window.__asked += 1; return Promise.resolve("granted"); };
    });
    await openMoving(page, "/places/loughton/");
    await access(page, "unknown");
    await tilt(page, 0);
    await second(page);
    const before = await where(page);
    await tilt(page, 20);
    await second(page);
    expect(parted(before, await where(page))).toBeGreaterThan(8);
    expect(await page.evaluate(() => window.__asked)).toBe(0);
  });

  test("does not move under a finger that is dragging it", async ({ page }) => {
    await town(page);
    await page.mouse.move(180, 160);
    await page.mouse.down();
    await page.mouse.move(220, 170, { steps: 4 });
    await second(page);
    const before = await where(page);
    await tilt(page, 20);
    await second(page);
    expect(furthest(before, await where(page))).toBeLessThan(0.5);
    await page.mouse.up();
  });

  test("keeps the pins on their places while it is tilted, and a pin tapped then opens its place", async ({ page }) => {
    // With their paintings the pubs have no pins to tap: without them they have, as before.
    await noPaintedPubs(page);
    await town(page, "/places/loughton/pubs/");
    await settle(page);
    const before = await pinsOf(page);
    await tilt(page, 20);
    await second(page);
    const pins = await pinsOf(page);
    expectOnTheirPlaces(pins);
    const one = pins.findIndex((pin) => pin.seen && pin.count === 1);
    expect(apart(pins[one].at, before[one].at), "the pin has gone with its place").toBeGreaterThan(2);
    await page.mouse.click(pins[one].at[0], pins[one].at[1] - 25);
    await expect.poll(async () => { await second(page); return new URL(page.url()).pathname; }).not.toBe("/places/loughton/pubs/");
  });
});

test.describe("London stands where the Central line goes to it", () => {
  test.use({ deviceScaleFactor: 1 });

  // Its middle is straight on from where the line leaves the land, and it is just clear of the land.
  const where = (page) => page.evaluate(() => {
    const { london, toLondon: [end, back], land, foot, names } = placesMap3d.map.state;
    const [x, y, w, h] = london;
    const [ux, uy, vx, vy] = [end[0] - back[0], end[1] - back[1], x + w / 2 - end[0], y + h / 2 - end[1]];
    const off = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) * (180 / Math.PI);
    const gap = Math.min(...[...land, ...foot].flat().map(([px, py]) => Math.hypot(Math.max(x - px, 0, px - x - w), Math.max(y - py, 0, py - y - h))));
    return { off, gap, inside: x >= 0 && y >= 0 && x + w <= innerWidth && y + h <= innerHeight };
  });

  for (const [width, height, mouse] of [[390, 844], [375, 667], [768, 1024], [1280, 800, true], [1440, 900, true], [1920, 1080, true]]) {
    test.describe(`at ${width}x${height}`, () => {
      test.use({ viewport: { width, height }, ...(mouse ? { hasTouch: false, isMobile: false } : {}) });
      test(`London is straight on from the line, just clear of the land, at ${width}x${height}`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await openReal(page, "/places/");
        await expect.poll(() => page.evaluate(() => placesMap3d.map.state.london)).not.toBeNull();
        const at = await where(page);
        expect(at.off, "degrees off the line").toBeLessThan(10);
        expect(at.gap, "pixels from the land").toBeGreaterThanOrEqual(8);
        expect(at.gap, "pixels from the land").toBeLessThanOrEqual(24);
        expect(at.inside).toBe(true);
      });
    });
  }
});

test.describe("3D Places map: Back to a place", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });
  test("Back from the forest to a place that was open in 3D shows it on its 3D town again", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    await page.evaluate(() => placesMapOpen({ kind: "place", link: placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").link }));
    const open = () => page.waitForFunction(() => placesMap3d.mode.startsWith("place:loughton:") && placesMap3d.map.state.fade === 1 && !placesMap3d.map.state.moving);
    await open();
    const address = page.url();
    await page.evaluate(() => navigateInApp("/places/"));
    await settled(page, "/places/");
    await page.goBack();
    await expect(page).toHaveURL(address);
    await open();
  });
});

test.describe("The 3D Places map under a pointer that lies still", () => {
  // A hand is never quite still: it is moved to and fro, and each of the two points it rests on has its own answer. That
  // answer may change once, as the town comes up under the pointer, and never go back or change after that.
  for (const [id, turned] of [["church-leytonstone", false], ["church-leytonstone", true], ["station-loughton", false], ["lopping-hall", false], ["church-buckhurst-hill", false], ["church-woodford", false]]) {
    test(`what the mouse points at on and round the building ${id} does not go to and fro${turned ? ", with the map turned" : ""} @desktop`, async ({ page, isMobile }) => {
      await smallWindow(page);
      const errors = await openMoving(page, "/places/");
      if (turned) {
        await page.keyboard.down("Shift");
        await page.mouse.move(300, 300);
        await page.mouse.down();
        await page.mouse.move(430, 300, { steps: 8 });
        await page.mouse.up();
        await page.keyboard.up("Shift");
        await film(page, (now) => !now.moving, 200);
      }
      const spots = await spotsOf(page);
      const wrong = [];
      const over = () => page.evaluate(() => JSON.stringify(placesMap3d.map.state.over));
      {
        const { at, top } = spots[id];
        const high = at[1] - top[1];
        // On the building, a hand that shifts by more than the little that a grown building is held through; round it, by a
        // pixel. Its middle is also pointed at with a pixel's hand: a phone shows the station 10px tall, less than the shift.
        for (const [across, up, shift] of [[0, 0.5, 16], [0, 0.2, 16], [0, 0.75, 16], [0, 0.5, 1], [-0.25, 0.2, 1], [0.25, 0.2, 1], [0, 1.15, 1], [0.6, 0.6, 1], [0, -0.2, 1]]) {
          const [x, y] = [at[0] + across * high - shift / 2, at[1] - up * high];
          // Each still point from the start: nine looks as the town comes up and after, with a hand that shakes a pixel.
          for (const px of shift > 1 ? [x, x + shift] : [x]) {
            await page.mouse.move(2, 2);
            await page.clock.runFor(900);
            await page.mouse.move(px, y);
            const seen = [];
            for (let i = 1; i <= 9; i += 1) {
              await page.mouse.move(px + (i % 2), y);
              await page.clock.runFor(200);
              seen.push(await over());
            }
            const changes = seen.filter((value, i) => i > 0 && value !== seen[i - 1]).length;
            if (changes > 1 || new Set(seen.slice(-4)).size > 1) wrong.push(`${id} ${across} ${up}: ${seen.join(" then ")}`);
          }
          // Then, with the town up, a hand that goes between the two points. Where the building is wider than the shift,
          // both are on it or both off it; where it is narrower, each keeps its own answer.
          const looks = [[], []];
          // The first two go unread: the pointer still holds what it was on before the town rose under it.
          for (let i = -1; i <= 4; i += 1) {
            await page.mouse.move(x + Math.abs(i % 2) * shift, y);
            await page.clock.runFor(200);
            if (i > 0) looks[i % 2].push(await over());
          }
          // Each keeps its own where the building is narrower than the shift, or another stands in front of it at one of them,
          // as Loughton's station does before Lopping Hall on a phone: what is seen on top is what is pointed at.
          const small = isMobile && (high < shift || looks.flat().some((seen) => ![null, id].includes(JSON.parse(seen).mark)));
          for (const seen of small ? looks : [looks.flat()]) if (new Set(seen).size > 1) wrong.push(`${id} ${across} ${up}: ${[...new Set(seen)].join(" and ")}`);
          // In its very middle it is what is pointed at.
          if (shift === 1 && across === 0 && up === 0.5 && JSON.parse(looks[0][0]).mark !== id) wrong.push(`${id} pointed at in its middle: ${looks[0][0]}`);
        }
      }
      expect(wrong).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("The question about location on /places/", () => {
  const card = (page) => page.locator("#consentBanner");
  const asked = (page) => page.evaluate(() => window.__positionAsks);
  const phone = (page) => page.viewportSize().width < 800;
  const inLoughton = { permissions: ["geolocation"], geolocation: { latitude: 51.6417, longitude: 0.0555, accuracy: 5 } };

  test("a first visit to /places/ asks about location once the forest has stood, and asks the phone nothing before a tap @desktop", async ({ page }) => {
    await open(page, "/places/", { asks: true, hold: true, motion: true });
    await expect(card(page)).toBeHidden();
    await finishEngine(page);
    await expectForest(page);
    await expect(card(page)).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
    await waitForUiToSettle(page);
    const at = await card(page).boundingBox();
    if (phone(page)) {
      // Just above the folded panel, as low as it can stand, so that most of the forest is left to see.
      const panel = await page.locator("#inspector").boundingBox();
      expect(at.y + at.height).toBeLessThanOrEqual(panel.y);
      expect(panel.y - (at.y + at.height)).toBeLessThanOrEqual(12);
      expect(at.height).toBeLessThan(page.viewportSize().height * 0.3);
    } else expect(at.x + at.width).toBeLessThanOrEqual((await page.locator("#inspector").boundingBox()).x);
    expect(await asked(page)).toBe(0);
  });

  // A first visit with the forest stood and the card up, and nothing more being drawn.
  async function standingForest(page, width, height) {
    await page.setViewportSize({ width, height });
    await openReal(page, "/places/", { asks: true, drawn: true });
    await expect(card(page)).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
    await expect.poll(() => page.evaluate(() => Boolean(placesMap3d.map?.has("forest")) && !placesMap3d.map.state.opening && !placesMap3d.map.state.moving)).toBe(true);
    await page.addStyleTag({ content: "#loadingOverlay, #compassCalibrationBanner { display: none !important; }" });
    await drawnStill(page);
  }
  // Once the forest has stopped being drawn, so has the map.
  async function drawnStill(page) {
    await waitForUiToSettle(page);
    let last = -1;
    await expect.poll(async () => { const now = await page.evaluate(() => placesMap3d.map.state.frames); const still = now === last; last = now; return still; }, { intervals: [500] }).toBe(true);
  }

  test("snapshot: the question about location on the forest of /places/ on a short phone", async ({ page }) => {
    test.skip(test.info().project.name !== "mobile", "a phone's screen");
    await standingForest(page, 390, 664);
    await expect(page).toHaveScreenshot("places-3d-forest-location-card-short.png");
  });

  test("snapshot: the question about location on the forest of /places/ on a phone on its side", async ({ page }) => {
    test.skip(test.info().project.name !== "mobile", "a phone's screen");
    await standingForest(page, 844, 390);
    await expect(page).toHaveScreenshot("places-3d-forest-location-card-side.png");
  });

  test("snapshot: location refused on the forest of /places/ on a short phone", async ({ page }) => {
    test.skip(test.info().project.name !== "mobile", "a phone's screen");
    await standingForest(page, 390, 664);
    await card(page).getByRole("button", { name: "Enable location & cookies" }).click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
    await expect(card(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => !placesMap3d.map.state.opening && !placesMap3d.map.state.moving)).toBe(true);
    await drawnStill(page);
    await expectForestClearOfCard(page);
    await drawnStill(page);
    await expect(page).toHaveScreenshot("places-3d-forest-location-off-short.png");
  });

  async function landOf(page) {
    return page.evaluate(() => {
      const dots = [...placesMap3d.map.state.land, ...placesMap3d.map.state.foot].flat();
      const [x, y] = [0, 1].map((k) => dots.map((dot) => dot[k]));
      return { left: Math.min(...x), top: Math.min(...y), right: Math.max(...x), foot: Math.max(...y) };
    });
  }
  async function expectForestClearOfCard(page) {
    const { width, height } = page.viewportSize();
    const [ask, panel] = [await card(page).boundingBox(), await page.locator("#inspector").boundingBox()];
    // What the panel leaves: above a phone's sheet, or beside a side panel. The free part is the largest of what is above,
    // below and beside the card there, for a forest about two thirds as wide as it is high.
    const [right, foot] = panel.width > width * 0.8 ? [width, panel.y] : [panel.x, height];
    const room = ([x0, y0, x1, y1]) => Math.min(x1 - x0, (y1 - y0) * 0.67);
    const [left, from, end, to] = [[0, 0, right, ask.y], [0, ask.y + ask.height, right, foot], [0, 0, ask.x, foot], [ask.x + ask.width, 0, right, foot]]
      .sort((a, b) => room(b) - room(a))[0];
    await expect.poll(async () => {
      const at = await landOf(page);
      return at.left >= left - 1 && at.right <= end + 1 && at.top >= from - 1 && at.foot <= to + 1;
    }, `the whole forest in ${[left, from, end, to].map(Math.round)}`).toBe(true);
    return { ask, left, from, end, to };
  }

  // The card takes whichever end of the map leaves the forest the most room: on a short phone it stands about the middle,
  // and on a phone on its side there is room only beside it.
  for (const [width, height] of [[390, 664], [375, 553], [393, 659], [430, 740], [390, 844], [844, 390]]) {
    test(`on a first visit the whole forest is to be seen clear of the card, at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openReal(page, "/places/", { asks: true });
      await expect(card(page)).toBeVisible();
      await expect.poll(() => page.evaluate(() => Boolean(placesMap3d.map?.has("forest")) && !placesMap3d.map.state.opening && !placesMap3d.map.state.moving)).toBe(true);
      await waitForUiToSettle(page);
      const { ask, left, from, end, to } = await expectForestClearOfCard(page);
      const land = () => landOf(page);
      const at = await land();
      // Large enough to be seen: it all but fills that part one way or the other.
      // On a phone on its side the names round the forest take most of what little height there is, card or no card.
      if (height < 500) {
        await page.locator("#consentBannerDecline").dispatchEvent("click");
        await expect(card(page)).toBeHidden();
        // The card's cut gone from what the map is framed in, and then the map at rest.
        await expect.poll(() => page.evaluate(() => placesMap3d.insets.left)).toBeLessThan(ask.x + ask.width / 2);
        await expect.poll(() => page.evaluate(() => placesMap3d.map.state.opening || placesMap3d.map.state.moving)).toBeFalsy();
        await waitForUiToSettle(page);
        const bare = await land();
        expect(at.foot - at.top, "as large as with no card").toBeGreaterThan((bare.foot - bare.top) * 0.9);
      } else {
        const share = Math.max((at.right - at.left) / (end - left), (at.foot - at.top) / (to - from));
        expect(share, "the forest's share of the free part").toBeGreaterThan(0.75);
      }
    });
  }

  // A button is to be had when all of it is in the card and on the screen, large enough for a finger, and what is there to be touched.
  const notInReach = (button) => button.evaluate((el) => {
    const at = el.getBoundingClientRect();
    const card = el.closest(".consent-banner").getBoundingClientRect();
    const inside = at.left >= card.left && at.right <= card.right && at.top >= Math.max(0, card.top) && at.bottom <= Math.min(innerHeight, card.bottom);
    const hit = [[0.5, 0.5], [0.1, 0.15], [0.9, 0.85]].every(([x, y]) => el.contains(document.elementFromPoint(at.left + at.width * x, at.top + at.height * y)));
    return inside && hit && at.height >= 43.5 && at.width >= 43.5 ? "" : `${el.textContent.trim()}: ${[at.left, at.top, at.right, at.bottom].map(Math.round)} in ${[card.left, card.top, card.right, card.bottom].map(Math.round)}, hit ${hit}`;
  });
  // The fade above the buttons: whether there are more words below, how deep it is, and whether it lies on the words as they stand.
  const fadeAbove = (page) => page.evaluate(() => {
    const ask = document.getElementById("consentBanner");
    const actions = ask.querySelector(".consent-banner-actions");
    const fade = getComputedStyle(actions, "::before");
    const deep = fade.content === "none" ? 0 : parseFloat(fade.height);
    const words = ask.querySelector(".consent-banner-copy").getBoundingClientRect();
    return { more: ask.scrollHeight - ask.clientHeight > 1, deep, over: words.bottom > actions.getBoundingClientRect().top - deep + 0.5 };
  });
  for (const [width, height, text] of [[844, 390, 100], [667, 375, 100], [390, 664, 100], [844, 390, 150], [390, 664, 200]]) {
    test(`on a first visit both answers of the location card are in reach at ${width}x${height} with text at ${text}% @desktop`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, "/places/", { asks: true });
      await expectForest(page);
      await expect(card(page)).toBeVisible();
      await page.addStyleTag({ content: `:root { font-size: ${text}%; } #loadingOverlay, #compassCalibrationBanner { display: none !important; }` });
      await waitForUiToSettle(page);
      const answers = ["Not now", "Enable location & cookies"].map((name) => card(page).getByRole("button", { name }));
      for (const answer of answers) await expect.poll(() => notInReach(answer)).toBe("");
      // Words that do not all fit fade away above the buttons, and no others do.
      const { more, deep, over } = await fadeAbove(page);
      expect(deep).toBeGreaterThanOrEqual(8);
      expect(over).toBe(more);
      // The words still scroll to the privacy link, by the keyboard too, and the buttons stay where they are.
      const link = card(page).getByRole("link", { name: "Privacy Policy" });
      await link.focus();
      await expect(link).toBeInViewport({ ratio: 1 });
      expect(await link.evaluate((el) => { const at = el.getClientRects()[0]; return el.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)); })).toBe(true);
      for (const answer of answers) await expect.poll(() => notInReach(answer)).toBe("");
    });
  }

  test("Not now closes it for good @desktop", async ({ page }) => {
    await open(page, "/places/", { asks: true });
    await card(page).getByRole("button", { name: "Not now" }).click();
    await expect(card(page)).toBeHidden();
    await page.reload();
    await expectForest(page);
    await page.waitForTimeout(2500);
    await expect(card(page)).toBeHidden();
    expect(await asked(page)).toBe(0);
  });

  test("the card stays over the way from the forest into Loughton @desktop", async ({ page }) => {
    await open(page, "/places/", { asks: true, motion: true });
    await expect(card(page)).toBeVisible();
    await page.evaluate(() => {
      window.__gone = 0;
      const watch = () => {
        if (!document.getElementById("consentBanner").checkVisibility({ visibilityProperty: true })) window.__gone += 1;
        requestAnimationFrame(watch);
      };
      watch();
    });
    await tapMap(page);
    await expectTownPage(page, "loughton");
    await waitForUiToSettle(page);
    await expect(card(page)).toBeVisible();
    expect(await page.evaluate(() => window.__gone)).toBe(0);
  });

  test("without the 3D view the card is there over the towns map too @desktop", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
    await open(page, "/places/", { asks: true, force: false });
    await expect(card(page)).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Allow location & cookies");
  });

  test.describe("with location allowed by the phone", () => {
    test.use(inLoughton);

    test("Enable asks the phone, and You comes up on the forest, which stays @desktop", async ({ page }) => {
      await openReal(page, "/places/", { asks: true, drawn: true });
      expect(await asked(page)).toBe(0);
      const sheet = await page.locator("#inspector").boundingBox();
      await card(page).getByRole("button", { name: "Enable location & cookies" }).click();
      await expect(card(page)).toBeHidden();
      expect(await asked(page)).toBeGreaterThan(0);
      await expect.poll(() => page.evaluate(() => Boolean(placesMap3d.map.you())), { timeout: 30000 }).toBe(true);
      await expectForest(page);
      await waitForUiToSettle(page);
      expect((await page.locator("#inspector").boundingBox()).height).toBeCloseTo(sheet.height, 0);
    });
  });

  test("when the phone refuses after Enable, /places/ says so @desktop", async ({ page }) => {
    await open(page, "/places/", { asks: true });
    await card(page).getByRole("button", { name: "Enable location & cookies" }).click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
    await expect(card(page)).toBeVisible();
  });

  test("snapshot: the question about location on the forest of /places/", async ({ page }) => {
    await openReal(page, "/places/", { asks: true, drawn: true });
    await page.addStyleTag({ content: "#loadingOverlay, #compassCalibrationBanner { display: none !important; }" });
    await expect(card(page)).toBeVisible();
    let before = -1;
    await expect.poll(async () => { const was = before; before = await page.evaluate(() => placesMap3d.map.state.frames); return before === was; }, { intervals: [500] }).toBe(true);
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("places-3d-forest-location-card.png");
  });
});

test.describe("3D Places map, the pitches' markings", () => {
  test.use({ deviceScaleFactor: 1 });

  // Loughton Cricket Club's ground: the strip is pale straw on the green of the outfield.
  test("Loughton's cricket ground has its light strip in the middle of the square @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/", { drawn: true });
    const middle = [0.05883, 51.65];
    await page.evaluate((at) => { placesMap3d.map.nearer([at]); }, middle);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    // How much more red than green there is at a place on the ground: grass has less red, straw has more.
    const warmth = async (lonlat) => {
      const [x, y] = await page.evaluate((at) => placesMap3d.map.lies([at]).at[0], lonlat);
      const shot = await page.screenshot({ clip: { x: x - 1, y: y - 1, width: 3, height: 3 } });
      return page.evaluate(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const context = Object.assign(document.createElement("canvas"), { width: 3, height: 3 }).getContext("2d");
        context.drawImage(image, 0, 0);
        const [r, g] = context.getImageData(1, 1, 1, 1).data;
        return r - g;
      }, shot.toString("base64"));
    };
    // The ground is painted sharp a little after the camera has come to rest.
    await expect.poll(() => warmth(middle), { timeout: 20000 }).toBeGreaterThan(0);
    // Twelve metres to the east of the strip is the green of the square.
    expect(await warmth([middle[0] + 0.00017, middle[1]])).toBeLessThan(0);
  });
});

test.describe("London is solid and pulses when it is touched", () => {
  test.use({ deviceScaleFactor: 1 });
  const box = (page) => page.evaluate(() => placesMap3d.map.state.london);
  // What is painted over London's box and as far round it as it pulses, as one string.
  const painted = (page, [x, y, w, h], round = true) => page.evaluate(([x, y, w, h, round]) => {
    const over = [...placesMapStage().querySelectorAll("canvas")].find((c) => !c.classList.contains("places-map-3d-scene") && c.getContext("2d"));
    const k = over.width / over.getBoundingClientRect().width;
    const data = over.getContext("2d").getImageData((x - (round ? w / 4 : 0)) * k, (y - (round ? h / 2 : 0)) * k, w * (round ? 1.5 : 1) * k, h * (round ? 1.5 : 1) * k).data;
    return data.join(",");
  }, [x, y, w, h, round]);
  const view = (page) => page.evaluate(() => { const { at, dist } = placesMap3d.map.state; return JSON.stringify([at, dist, location.href]); });
  const run = async (page, ms) => { for (let t = 0; t < ms; t += 50) await page.clock.fastForward(50); };
  const ready = async (page) => {
    await openMoving(page, "/places/");
    await expect.poll(async () => { await run(page, 500); return box(page); }).not.toBeNull();
    await run(page, 3000);
    return box(page);
  };

  for (const scheme of ["light", "dark"]) {
    test(`it is painted as solid as it was drawn by ${scheme === "dark" ? "night" : "day"}, with no air in front of it`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const [x, y, w, h] = await ready(page);
      const values = (await painted(page, [x, y, w, h], false)).split(",").map(Number);
      const light = [];
      let warm = 0;
      for (let i = 0; i < values.length; i += 4) {
        const [r, g, b, a] = values.slice(i, i + 4);
        if (a < 250) continue;
        light.push(0.21 * r + 0.72 * g + 0.07 * b);
        if (r - b > 55) warm += 1;
      }
      light.sort((a, b) => a - b);
      // A wash of the sky's colour lifts its darkest paint and turns its stone and clock tower grey (by night, not one warm dot).
      expect(warm / light.length).toBeGreaterThan(scheme === "dark" ? 0.04 : 0.25);
      if (scheme === "light") expect(light[Math.floor(light.length * 0.02)]).toBeLessThan(100);
    });
  }

  test("a mouse on it, or a finger's tap, makes its landmarks pulse and come back, and nothing else changes @desktop", async ({ page, isMobile }) => {
    const [x, y, w, h] = await ready(page);
    const rest = await painted(page, [x, y, w, h]);
    const before = await view(page);
    if (isMobile) await page.touchscreen.tap(x + w / 2, y + h / 2);
    else await page.mouse.move(x + w / 2, y + h / 2);
    await run(page, 300);
    expect((await painted(page, [x, y, w, h])) === rest, "moving").toBe(false);
    await run(page, 2500);
    expect((await painted(page, [x, y, w, h])) === rest, "back where it was").toBe(true);
    expect(await view(page)).toBe(before);
    await expect(page).toHaveURL(/\/places\/$/);
  });

  test("with reduced motion a tap leaves it still", async ({ page, isMobile }) => {
    const [x, y, w, h] = await ready(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await run(page, 500);
    const rest = await painted(page, [x, y, w, h]);
    if (isMobile) await page.touchscreen.tap(x + w / 2, y + h / 2);
    else await page.mouse.move(x + w / 2, y + h / 2);
    await run(page, 300);
    expect((await painted(page, [x, y, w, h])) === rest).toBe(true);
  });
});

test.describe("The reader is one blue, on the map and off it", () => {
  test.use({ deviceScaleFactor: 1 });

  // The pixels of the page as drawn, in a square `size` wide about [x, y].
  const drawnAbout = async (page, [x, y], size) => {
    const png = (await page.screenshot({ clip: { x: Math.round(x - size / 2), y: Math.round(y - size / 2), width: size, height: size } })).toString("base64");
    return page.evaluate(async (data) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      g.drawImage(picture, 0, 0);
      const bytes = g.getImageData(0, 0, picture.width, picture.height).data;
      return Array.from({ length: bytes.length / 4 }, (_, i) => [...bytes.slice(i * 4, i * 4 + 3)]);
    }, png);
  };
  const apart = (a, b) => Math.max(...a.map((part, i) => Math.abs(part - b[i])));
  const put = (page, longitude) => page.evaluate((lon) => { applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.646, longitude: lon } }, { preserveSelection: true }); requestDraw(); }, longitude);
  const arrowColour = async (page) => {
    const arrow = page.locator("#townUserArrow");
    await expect(arrow).toBeVisible();
    const box = await arrow.boundingBox();
    return (await drawnAbout(page, [box.x + box.width / 2, box.y + box.height / 2], 1))[0];
  };

  for (const theme of ["light", "dark"]) {
    // You at Loughton station, well outside Epping: the arrow at the edge of the map points back. The clock is held, so
    // the picture is the same every time.
    test(`snapshot: a town raised in 3D with You outside it and the arrow towards You, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await openMoving(page, "/places/epping/", { drawn: true });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await page.evaluate(() => { applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.6417, longitude: 0.0555 } }, { preserveSelection: true }); requestDraw(); });
      await film(page, (at) => !at.moving, 200);
      await second(page);
      await expect(page.locator("#townUserArrow")).toBeVisible();
      await expect(page).toHaveScreenshot(`places-3d-town-you-outside${theme === "dark" ? "-dark" : ""}.png`);
    });
  }

  for (const theme of ["light", "dark"]) {
    test(`the arrow towards You is the blue of the dot on the 3D town, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await openMoving(page, "/places/loughton/", { drawn: true });
      await put(page, 0.055);
      await film(page, (at) => !at.moving, 200);
      await second(page);
      const foot = await page.evaluate(() => {
        const stage = placesMapStage().getBoundingClientRect();
        const [x, y] = placesMap3d.map.you().foot;
        return [stage.left + x, stage.top + y];
      });
      const dot = await drawnAbout(page, foot, 40);
      await put(page, 0.2);
      await film(page, (at) => !at.moving, 200);
      await page.clock.runFor(500);
      const arrow = await arrowColour(page);
      expect(arrow[2] - arrow[0], "the arrow is blue").toBeGreaterThan(100);
      expect(dot.filter((pixel) => apart(pixel, arrow) < 20).length, `pixels of the arrow's colour ${arrow} on the dot`).toBeGreaterThan(5);
    });

    test(`the arrow towards You is the blue of the dot on the flat town, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await open(page, "/places/loughton/", { force: false });
      await expect(page.locator("#loadingOverlay")).toBeHidden();
      await waitForUiToSettle(page);
      // They stand on a bare part of the town, where no pin lies over their dot.
      const at = [215, 128];
      await page.evaluate(([x, y]) => {
        const stage = els.canvas.getBoundingClientRect();
        const toCss = stage.width / state.canvasVisibleWidth;
        const seen = (lon, lat) => { const p = worldToScreen(projectLonLat(lon, lat)); return [stage.left + p.x * toCss, stage.top + p.y * toCss]; };
        const [x0, y0] = seen(0.06, 51.65);
        const lon = 0.06 + ((x - x0) / (seen(0.07, 51.65)[0] - x0)) * 0.01;
        const lat = 51.65 + ((y - y0) / (seen(0.06, 51.66)[1] - y0)) * 0.01;
        applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: lat, longitude: lon } }, { preserveSelection: true });
        requestDraw();
      }, at);
      let dot;
      await expect.poll(async () => (dot = await drawnAbout(page, at, 40)).filter(([r, , b]) => b - r > 100).length, { message: "the blue dot is drawn" }).toBeGreaterThan(5);
      await put(page, 0.2);
      await expect(async () => {
        const arrow = await arrowColour(page);
        expect(arrow[2] - arrow[0], "the arrow is blue").toBeGreaterThan(100);
        expect(dot.filter((pixel) => apart(pixel, arrow) < 20).length, `pixels of the arrow's colour ${arrow} on the dot`).toBeGreaterThan(5);
      }).toPass({ timeout: 10000 });
    });
  }
});

test.describe("The 3D Places map makes the likeliest towns ready", () => {
  test.use({ deviceScaleFactor: 1 });
  const townsAsked = (page) => {
    const asked = [];
    page.on("request", (request) => { const [, slug] = /\/places-map\/towns\/([a-z-]+)\.bin/.exec(request.url()) || []; if (slug) asked.push(slug); });
    return asked;
  };
  const streets = (page) => page.evaluate(() => placesMap3d.map.state.streets.map(({ slug }) => slug));

  test("while the forest rests a few towns are made, and a tap on one of them asks for no file and has its streets", async ({ page, isMobile }) => {
    const asked = townsAsked(page);
    await openReal(page, "/places/");
    const few = isMobile ? 3 : 4;
    await expect.poll(async () => (await streets(page)).length, { timeout: 30000 }).toBe(few);
    // The files of all the others follow, and none of those is made.
    await expect.poll(() => new Set(asked).size, { timeout: 20000 }).toBe(await page.evaluate(() => loadedTowns().length));
    const ready = await streets(page);
    expect(ready).toHaveLength(few);
    const before = asked.length;
    await chooseReal(page, ready[0]);
    await expect.poll(() => page.evaluate((slug) => placesMap3d.map.state.streets.find((town) => town.slug === slug).there, ready[0])).toBeGreaterThan(0.99);
    expect(asked.length).toBe(before);
  });

  const listed = (page) => page.evaluate(() => [...document.querySelectorAll(".forest-about [data-forest-town]")].map((row) => row.dataset.forestTown));

  test("the towns made ready are the first of the app's list, and the first is sharp when the camera gets there @desktop", async ({ page, isMobile }) => {
    const asked = townsAsked(page);
    await openReal(page, "/places/");
    const list = await listed(page);
    const first = list.slice(0, isMobile ? 3 : 4).sort();
    await expect.poll(async () => (await streets(page)).sort(), { timeout: 30000 }).toEqual(first);
    const before = asked.filter((slug) => slug === list[0]).length;
    // What the town's streets are at on the first frame on which the camera has come to rest there.
    await page.evaluate((slug) => {
      const look = () => {
        const { moving, streets: towns } = placesMap3d.map.state;
        if (placesMap3d.mode === `town:${slug}` && !moving) window.__atLanding = towns.find((town) => town.slug === slug).there;
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, list[0]);
    await chooseReal(page, list[0]);
    await expect.poll(() => page.evaluate(() => window.__atLanding), { timeout: 20000 }).toBeGreaterThan(0.99);
    expect(asked.filter((slug) => slug === list[0]).length).toBe(before);
  });

  test("a finger or the mouse that goes down on a town's row has that town made ready @desktop", async ({ page }) => {
    await openReal(page, "/places/");
    const list = await listed(page);
    const last = list.at(-1);
    await page.locator(`.forest-about [data-forest-town="${last}"]`).dispatchEvent("pointerdown", { isPrimary: true });
    await expect.poll(() => streets(page), { timeout: 30000 }).toContain(last);
    expect(await page.evaluate(() => placesMap3d.mode)).toBe("forest");
  });

  test("nothing is made ahead on a slow connection", async ({ page }) => {
    const asked = townsAsked(page);
    await page.addInitScript(slowConnection);
    await page.clock.install();
    await openReal(page, "/places/");
    await page.waitForFunction(() => placesMap3d.map.state.detailed && !placesMap3d.map.state.moving);
    // Well past the time that the forest has to rest before anything is made, and past when it would be asked again.
    await page.clock.fastForward(60000);
    await page.evaluate(() => fetch("/css/base.css").then((answer) => answer.blob()));
    expect(asked).toEqual([]);
    expect(await streets(page)).toEqual([]);
  });
});

test("a bus stop's departures count down while its page is open, and are asked for again", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-28T10:00:00Z") });
  let asked = 0;
  await page.route("**/.netlify/functions/transport-departures?**", (route) => {
    asked += 1;
    return route.fulfill({ json: { stopName: "Loughton Station", departures: [{ line: "20", direction: "Debden", minutesAway: 7, due: false }] } });
  });
  await open(page, "/nearby#place=id:node/474892584", { force: false });
  const time = page.locator("#inspectorBody .departure-time");
  await expect(time).toHaveText(/^\d{2}:\d{2} · 7 min$/);
  const first = asked;
  // Fetched again after a minute: the same answer starts again from where it says.
  await page.clock.fastForward(61000);
  await expect.poll(() => asked).toBeGreaterThan(first);
  await expect(time).toHaveText(/ · 7 min$/);
  // With no answer to be had it counts down from the last one.
  await page.route("**/.netlify/functions/transport-departures?**", (route) => route.abort());
  await page.clock.runFor(290000);
  await expect(time).toHaveText(/ · 2 min$/);
});

test("a bus on a stop's departures opens that bus, with where it is going and its stops", async ({ page }) => {
  await answerBuses(page);
  await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: {
    stopName: "Loughton Station", departures: [{ line: "20", lineId: "20", vehicleId: "LX1", direction: "Debden", minutesAway: 3, due: false }],
  } }));
  await open(page, "/nearby#place=id:node/474892584", { force: false });
  await page.locator("#inspectorBody .departure-go").evaluate((button) => button.click());
  const panel = page.locator(".transit-screen");
  await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
  await expect(panel.locator(".type")).toHaveText("To Debden");
  await expect(panel.locator(".departure-item", { hasText: "Colebrook Lane" })).toContainText("3 min");
});

test("a stop on another town, picked from a bus on a raised town, raises that town and shows the stop", async ({ page, isMobile }) => {
  await answerBuses(page);
  await openReal(page, "/places/loughton/", { drawn: true });
  await tapBus(page, isMobile);
  const panel = page.locator(".transit-screen");
  await expect(panel.locator(".transit-title")).toHaveText("Bus 20");
  const far = await page.evaluate(() => {
    const route = JSON.parse(JSON.stringify(placesMap3d.map.busStops("20", ["150042005006"], 0)));
    return route.slice(route.findIndex((stop) => stop.stop === "150042005006")).find((stop) => stop.town && stop.town !== "loughton" && route.filter((other) => other.name === stop.name).length === 1);
  });
  await panel.locator(".departure-go", { hasText: far.name }).evaluate((button) => button.click());
  await expect(page).toHaveURL(new RegExp(`/places/${far.town}/$`));
  await expect(panel.locator(".transit-title")).toHaveText(far.name);
  await expect.poll(() => page.evaluate(() => placesMap3d.map.state.picked), { timeout: 20000 }).toBe("20:LX1");
});

test.describe("The 3D Places map's making ahead, broken off", () => {
  test.use({ deviceScaleFactor: 1 });
  const listed = (page) => page.evaluate(() => [...document.querySelectorAll(".forest-about [data-forest-town]")].map((row) => row.dataset.forestTown));
  const streets = (page) => page.evaluate(() => placesMap3d.map.state.streets.map(({ slug }) => slug));
  const townsAsked = (page) => {
    const asked = [];
    page.on("request", (request) => { const [, slug] = /\/places-map\/towns\/([a-z-]+)\.bin/.exec(request.url()) || []; if (slug) asked.push(slug); });
    return asked;
  };

  test("a town that was pointed at does not stop the others being made ready when the pointer leaves it", async ({ page }) => {
    const asked = townsAsked(page);
    // With movement, so that the town rises under the pointer.
    await open(page, "/places/", { engine: "real", motion: true });
    // Within a moment of its coming to rest, before the first of the others has had its turn: on a row and off it again.
    await page.waitForFunction(() => {
      const map = typeof placesMap3d === "object" && placesMap3d.map;
      const last = [...document.querySelectorAll(".forest-about [data-forest-town]")].at(-1)?.dataset.forestTown;
      const at = map?.state;
      if (!last || !at || at.fade !== 1 || at.moving || !at.detailed) return false;
      map.point(last);
      setTimeout(() => map.point(null), 200);
      return true;
    }, null, { polling: 20 });
    const list = await listed(page);
    // The one that was pointed at may have asked for its own already.
    expect(asked.filter((slug) => slug !== list.at(-1)), "the others had not had their turn yet").toEqual([]);
    await expect.poll(() => new Set(asked).size, { timeout: 30000 }).toBe(list.length);
  });

  test("a town's file that the server has not got is not asked for again straight away", async ({ page }) => {
    await page.addInitScript(slowConnection);
    await page.route("**/places-map/towns/*.bin", (route) => route.fulfill({ status: 404, body: "not here" }));
    const asked = townsAsked(page);
    await openReal(page, "/places/");
    const [slug, other] = await listed(page);
    const refused = page.waitForResponse((response) => response.url().includes(`/towns/${slug}.bin`));
    await page.evaluate((town) => placesMap3d.map.named(town), slug);
    await (await refused).finished();
    for (let i = 0; i < 3; i += 1) await page.evaluate((town) => { placesMap3d.map.named(null); placesMap3d.map.named(town); }, slug);
    // Another town is asked for after them: any asking again would have come before it.
    await page.evaluate((town) => placesMap3d.map.named(town), other);
    await expect.poll(() => asked).toContain(other);
    expect(asked).toEqual([slug, other]);
  });

  test("a town whose row was only brushed by a finger that goes on to scroll is not made", async ({ page }) => {
    await page.addInitScript(slowConnection);
    await openReal(page, "/places/");
    const list = await listed(page);
    const [other, brushed] = [list[0], list.at(-1)];
    await page.evaluate((town) => { placesMap3d.map.named(town); placesMap3d.map.named(null); }, brushed);
    // Another town is pointed at after it, which takes nothing back from a row, and is made: the brushed one would have been first.
    await page.evaluate((town) => placesMap3d.map.point(town), other);
    await expect.poll(() => streets(page), { timeout: 30000 }).toContain(other);
    expect(await streets(page)).not.toContain(brushed);
  });

  test("a map that is taken down fetches nothing more", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const asked = townsAsked(page);
    await page.clock.install();
    await openReal(page, "/places/");
    await page.waitForFunction(() => placesMap3d.map.state.detailed);
    await page.evaluate(() => placesMap3d.map.destroy());
    const before = asked.length;
    // Past every timer of its own, and then a request of the page's has been and gone.
    await page.clock.fastForward(60000);
    await page.evaluate(() => fetch("/css/base.css").then((answer) => answer.blob()));
    expect(asked.length).toBe(before);
    expect(errors).toEqual([]);
  });
});

test.describe("The 3D Places map's pins are painted once a frame", () => {
  test.use({ deviceScaleFactor: 1 });
  // Every time the pins' canvas is wiped, it is painted anew.
  const countPaints = (page) => page.evaluate(() => {
    const paper = els.overlayCanvas.getContext("2d");
    const wipe = paper.clearRect.bind(paper);
    window.__wiped = 0;
    paper.clearRect = (x, y, width, height) => {
      if (width >= state.canvasLogicalWidth) window.__wiped += 1;
      wipe(x, y, width, height);
    };
  });
  // One frame: how often the pins were painted in it, and how far the pins lag behind the land.
  async function frame(page) {
    await page.evaluate(() => { window.__wiped = 0; });
    await page.clock.fastForward(FRAME);
    return page.evaluate(() => ({
      paints: window.__wiped,
      lag: Math.max(0, ...placesMap3d.painted.map(({ screenPt, worldPt }) => {
        const at = placesMapToScreen(worldPt);
        return Math.hypot(screenPt.x - at.x, screenPt.y - at.y);
      })),
    }));
  }
  async function openTrees(page) {
    const errors = await openMoving(page, "/places/loughton/");
    await page.locator('#inspectorBody a[data-town-chip="trees"]').evaluate((link) => link.click());
    await settle(page);
    await countPaints(page);
    return errors;
  }

  test("a drag, and a wheel that regroups them, paints the pins of the trees once in each frame, on the land", async ({ page }) => {
    const errors = await openTrees(page);
    const frames = [];
    await page.mouse.move(200, 220);
    await page.mouse.down();
    for (let i = 1; i <= 10; i += 1) {
      await page.mouse.move(200 - i * 6, 220 - i * 3);
      frames.push(await frame(page));
    }
    await page.mouse.up();
    for (let i = 0; i < 3; i += 1) {
      await page.mouse.wheel(0, -200);
      for (let k = 0; k < 6; k += 1) frames.push(await frame(page));
    }
    console.log("paints per frame", frames.map(({ paints }) => paints).join(""));
    expect(frames.filter(({ paints }) => paints > 0).length).toBeGreaterThan(12);
    expect(Math.max(...frames.map(({ paints }) => paints))).toBe(1);
    expect(Math.max(...frames.map(({ lag }) => lag))).toBeLessThan(1);
    expect(errors).toEqual([]);
  });

  test("while only the way that You faces turns, the pins are not painted again", async ({ page }) => {
    const errors = await openTrees(page);
    await page.evaluate(() => {
      applyLocationFix({ coords: { latitude: 51.654191, longitude: 0.064332, accuracy: 6, speed: null } }, { preserveSelection: true });
      state.compassHeading = state.compassHeadingTarget = 10;
      requestDraw();
    });
    await settle(page);
    for (let i = 0; i < 20; i += 1) await page.clock.fastForward(FRAME);
    const cone = () => page.evaluate(() => placesMap3d.map.state.you.cone.points);
    const before = await cone();
    await page.evaluate(() => { window.__wiped = 0; });
    for (let i = 1; i <= 12; i += 1) {
      await page.evaluate((heading) => { state.compassHeading = state.compassHeadingTarget = heading; }, 10 + i * 8);
      await page.clock.fastForward(FRAME);
    }
    expect(Math.abs(await cone() - before), "it has turned").toBeGreaterThan(45);
    expect(await page.evaluate(() => window.__wiped)).toBeLessThan(2);
    expect(errors).toEqual([]);
  });
});

test.describe("The 3D Places map and a finger that only scrolls", () => {
  const down = (page, slug, pointerType) => page.locator(`.forest-about [data-forest-town="${slug}"]`)
    .dispatchEvent("pointerdown", { isPrimary: true, pointerId: 7, pointerType, bubbles: true });
  const cancel = (page, slug) => page.locator(`.forest-about [data-forest-town="${slug}"]`)
    .dispatchEvent("pointercancel", { isPrimary: true, pointerId: 7, pointerType: "touch", bubbles: true });
  // The town that is last in the list is not one that the resting forest makes by itself.
  async function watchLast(page) {
    const asked = [];
    page.on("request", (request) => asked.push(request.url()));
    await openReal(page, "/places/");
    const slug = await page.evaluate(() => [...document.querySelectorAll(".forest-about [data-forest-town]")].at(-1).dataset.forestTown);
    return { slug, fetched: () => asked.filter((url) => url.includes(`/towns/${slug}.bin`) || url.includes(`/still/town-${slug}-`)).length };
  }

  test("a finger that goes down on a town's row to scroll the list fetches nothing of that town", async ({ page }) => {
    const { slug, fetched } = await watchLast(page);
    await down(page, slug, "touch");
    await cancel(page, slug);
    await page.waitForTimeout(600);
    expect(fetched()).toBe(0);
    // A finger that stays is a tap on its way.
    await down(page, slug, "touch");
    await expect.poll(fetched).toBeGreaterThan(0);
  });

  test("a mouse that goes down on a town's row fetches that town at once", async ({ page }) => {
    const { slug } = await watchLast(page);
    const fetching = page.waitForRequest((request) => request.url().includes(`/towns/${slug}.bin`), { timeout: 5000 });
    await down(page, slug, "mouse");
    await fetching;
  });
});

test.describe("The 3D Places map made again after its picture is lost", () => {
  test("no way-back pill is left over a forest that has not been moved", async ({ page }) => {
    await openMoving(page, "/places/");
    const pill = page.locator("#walkBackButton");
    // Two fingers come nearer to the forest.
    const x = page.viewportSize().width / 2;
    await fingers(page, along([[x - 30, 300], [x + 30, 300]], [[x - 120, 300], [x + 120, 300]]));
    await rest(page, (at) => !at.moving);
    await expect(pill).toHaveText("Whole forest");
    await page.clock.resume();
    await page.evaluate(() => {
      window.__lost = placesMap3d.map;
      document.querySelector(".places-map-3d-scene").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext();
    });
    await page.waitForFunction(() => placesMap3d.map && placesMap3d.map !== window.__lost);
    await expect.poll(() => page.evaluate(() => placesMap3d.mode)).toBe("forest");
    // The pill is looked at again with whatever happens next: here the phone says where it is.
    await page.evaluate(() => applyLocationFix({ coords: { latitude: 51.654191, longitude: 0.064332, accuracy: 6, speed: null } }, { preserveSelection: true }));
    await page.waitForTimeout(500);
    await page.evaluate(() => syncWalkBackButton());
    await expect(pill).toBeHidden();
  });
});

// spec-data-rendering.md, "The panel of an expanded group": the button says where it goes.
test.describe("A group of pins opened from inside another on a town", () => {
  test.use({ deviceScaleFactor: 1 });

  const rows = (page) => page.locator("#inspectorBody .nearest-list > li:not(.nearest-more)");
  const way = (page) => page.locator("#nearbyAnchorBar [data-action='reset-nearby-anchor']");
  const group = (page, names) => page.evaluate((names) => void focusNearbyOnClusterGroup({ items: state.landmarks.filter((place) => names.includes(place.name)), itemType: "landmark" }), names);
  const INNER = ["Bengal Spice", "Forest tandoori"];
  // The two of them and two places a little way off.
  const outerNames = (page) => page.evaluate((inner) => {
    const at = state.landmarks.find((place) => place.name === inner[0]);
    const off = (place) => distanceMetres(at.latitude, at.longitude, place.latitude, place.longitude);
    const others = state.landmarks.filter((place) => !inner.includes(place.name) && off(place) > 60).sort((a, b) => off(a) - off(b));
    return [...inner, others[0].name, others[1].name];
  }, INNER);
  const expectOuter = async (page) => {
    await expect(rows(page)).toHaveCount(4);
    await expect(way(page)).toHaveText("Back to Loughton");
  };
  const expectInner = async (page) => {
    await expect(rows(page)).toHaveCount(2);
    await expect(way(page)).toHaveText("Back");
  };

  test("the inner one says Back and the outer one Back to Loughton, also after a reload and back and forward @desktop", async ({ page }) => {
    await open(page, "/places/loughton/restaurants/", { force: false });
    await expect.poll(() => rows(page).count()).toBeGreaterThan(30);
    const all = await rows(page).count();
    await group(page, await outerNames(page));
    await expectOuter(page);
    await group(page, INNER);
    await expectInner(page);

    await way(page).click();
    await expectOuter(page);
    await page.goForward();
    await expectInner(page);

    await page.reload();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(0);
    await page.goBack();
    await expectOuter(page);
    await page.goForward();
    await expectInner(page);
    await way(page).click();
    await expectOuter(page);
    await way(page).click();
    await expect(rows(page)).toHaveCount(all);
  });

  test("on the 3D town, Back from the inner one stays near the outer group @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/restaurants/");
    await settle(page);
    const whole = await look(page);
    // As a tap on the group does: the camera comes as near to them as it goes, and only then are they listed.
    for (let i = 0; i < 6 && (await page.evaluate((names) => placesMap3d.map.nearer(state.landmarks.filter((place) => names.includes(place.name)).map((place) => [place.longitude, place.latitude])), INNER)); i += 1) {
      await rest(page, (at) => !at.moving);
      await settle(page);
    }
    await group(page, await outerNames(page));
    await rest(page, (at) => !at.moving);
    await settle(page);
    const outer = await look(page);
    expect(outer.dist, "the camera had come nearer").toBeLessThan(whole.dist * 0.8);
    await group(page, INNER);
    await rest(page, (at) => !at.moving);
    await settle(page);
    await expectInner(page);

    // Where the camera goes, frame by frame: it never goes out to the whole town.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.homes = 0;
      const { home } = placesMap3d.map;
      placesMap3d.map.home = (...args) => { w.homes += 1; return home.apply(placesMap3d.map, args); };
    });
    await way(page).click();
    await expectOuter(page);
    await rest(page, (at) => !at.moving);
    await settle(page);
    expect(await page.evaluate(() => /** @type {any} */ (window).homes), "not sent to the whole town").toBe(0);
    expect((await look(page)).dist).toBeCloseTo(outer.dist, 0);
    expect(errors).toEqual([]);
  });
});

test.describe("The 3D Places map's still picture and warm-up", () => {
  test("the pointer is a hand over the forest's still picture, where a tap opens a town, and not over a town's @desktop", async ({ page }) => {
    await page.route(ENGINE, () => {});
    await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
    await expect(page.locator(".places-map-still")).toHaveCSS("cursor", "pointer");
    await open(page, "/places/loughton/", { engine: "real", until: "domcontentloaded" });
    await expect(page.locator(".places-map-still")).toHaveCSS("cursor", "auto");
  });

  test("a town is made ready for a tap again after 3D view is turned off and on @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    // Counts the warm-ups that are begun, and those that run to their end.
    await page.evaluate(() => {
      Object.assign(window, { __begun: 0, __made: 0 });
      const work = window.placesMapReadyWork;
      window.placesMapReadyWork = (town) => { window.__begun += 1; return (function* () { yield* work(town); window.__made += 1; })(); };
    });
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    await expect.poll(() => page.evaluate(() => window.__made)).toBe(1);
    await page.locator("#settingsToggle").click();
    await page.locator('input[name="settingsMap3d"][value="off"]').check({ force: true });
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.locator('input[name="settingsMap3d"][value="always"]').check({ force: true });
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    // Begun again, maybe more than once where the screen changes under it.
    await expect.poll(() => page.evaluate(() => window.__begun)).toBeGreaterThan(1);
  });
});

// The panel for a bus, a stop or a train (js/transit.js), over the drawn-nothing engine: the app's side of it is the whole of what
// is looked at here. The engine tells of a tapped bus with the same event.
test.describe("The panel for a bus or a stop", () => {
  const STOP = { kind: "stop", stop: "150042005010", name: "Colebrook Lane" };
  // `answer` is what TfL says each time it is asked: arrivals, "fail" or "never".
  async function openPanels(page, { answer, clock = false, path = "/places/", motion = false, force = true }) {
    const tfl = { answer };
    if (clock) await page.clock.install();
    await page.addInitScript(() => { window.__ffLiveBusesOn = true; });
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      if (tfl.answer === "never") return undefined;
      const headers = { "access-control-allow-origin": "*" };
      if (tfl.answer === "fail") return route.fulfill({ status: 500, headers, body: "" });
      return route.fulfill({ headers, json: tfl.answer() });
    });
    await open(page, path, { motion, force });
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    return tfl;
  }
  const buses = () => tflArrivals("LX1", "20", BUS_20, { destinationName: "Debden" });
  const tapped = (page) => page.evaluate(() => document.dispatchEvent(new CustomEvent("places-bus-pick", { detail: { line: "20", id: "LX1", way: 0 } })));
  const openStop = (page) => page.evaluate((stop) => window.Transit.open(stop), STOP);
  const panel = (page) => page.locator(".transit-screen");
  const unavailable = "Live times are not available right now.";
  // The stop rows of a bus lead somewhere where the map knows the stop: the engine's part, stood in for.
  const stopsOnLand = async (page) => {
    await mapThere(page);
    await page.evaluate((stops) => {
      placesMap3d.map.busStops = () => stops.map(([stop, name]) => ({ stop, name, town: "loughton", at: [1, 1] }));
      placesMap3d.map.toStop = () => Boolean(placesMap3d.mode === "forest");
    }, BUS_20);
  };

  async function shot(page, name) {
    await waitForUiToSettle(page);
    await expect(page.locator("#inspector")).toHaveScreenshot(name);
  }

  test("snapshot: a tapped bus's panel while live times are loading", async ({ page }) => {
    await openPanels(page, { answer: "never" });
    await tapped(page);
    await expect(panel(page)).toContainText("Loading live times…");
    await shot(page, "transit-panel-loading.png");
  });

  test("snapshot: a tapped bus's panel when live times are not available", async ({ page }) => {
    await openPanels(page, { answer: "fail" });
    await tapped(page);
    await expect(panel(page)).toContainText(unavailable);
    await shot(page, "transit-panel-unavailable.png");
  });

  test("snapshot: a bus stop's panel with no buses due", async ({ page }) => {
    await openPanels(page, { answer: () => [] });
    await openStop(page);
    await expect(panel(page)).toContainText("No buses due in the next few minutes.");
    await shot(page, "transit-panel-empty-stop.png");
  });

  test("snapshot: a tapped bus's panel when TfL no longer lists it", async ({ page }) => {
    await openPanels(page, { answer: () => tflArrivals("OTHER", "20", BUS_20, { destinationName: "Debden" }) });
    await tapped(page);
    await expect(panel(page)).toContainText("This bus is no longer listed.");
    await shot(page, "transit-panel-not-listed.png");
  });

  // The rest of what a stop's and a train's panel can say. A train is opened by a tap on a real one, which is then looked for again.
  const openTrain = (page) => page.evaluate(() => window.Transit.open({ kind: "train", id: "T1" }));
  for (const [state, show, answer, words, file] of [
    ["a bus stop's panel while live times are loading", openStop, "never", "Loading live times…", "transit-panel-stop-loading.png"],
    ["a bus stop's panel when live times are not available", openStop, "fail", unavailable, "transit-panel-stop-unavailable.png"],
    ["a train's panel when live times are not available", openTrain, "fail", unavailable, "transit-panel-train-unavailable.png"],
    ["a train's panel when TfL no longer lists it", openTrain, () => [], "This train is no longer listed.", "transit-panel-train-not-listed.png"],
  ]) {
    test(`snapshot: ${state}`, async ({ page }) => {
      await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
      // A train can only be tapped, and is only asked about, on a map whose trains move.
      await openPanels(page, { answer, motion: show === openTrain });
      await show(page);
      await expect(panel(page)).toContainText(words);
      await shot(page, file);
    });
  }

  for (const [what, show] of [["a bus", tapped], ["a bus stop", openStop]]) {
    test(`the panel for ${what} says live times are not available once TfL has been lost for two minutes @desktop`, async ({ page }) => {
      const tfl = await openPanels(page, { answer: buses, clock: true });
      await show(page);
      await expect(panel(page).locator(".departure-item").first()).toBeVisible();
      tfl.answer = "fail";
      await page.clock.fastForward(65000);
      await page.clock.fastForward(600000);
      await expect(panel(page)).toContainText(unavailable);
      await expect(panel(page)).not.toContainText(/no longer listed|No buses due/);
    });
  }

  test("a tab that comes back after some minutes does not say the bus has gone while it asks again @desktop", async ({ page }) => {
    await page.addInitScript(() => {
      let visibility = "visible";
      Object.defineProperty(document, "visibilityState", { get: () => visibility, configurable: true });
      window.__setVisibility = (next) => { visibility = next; document.dispatchEvent(new Event("visibilitychange")); };
    });
    const tfl = await openPanels(page, { answer: buses, clock: true });
    await tapped(page);
    await expect(panel(page).locator(".departure-item").first()).toBeVisible();
    await page.evaluate(() => window.__setVisibility("hidden"));
    tfl.answer = "never";
    await page.clock.fastForward(600000);
    await page.evaluate(() => window.__setVisibility("visible"));
    await expect(panel(page)).toContainText(unavailable);
    await expect(panel(page)).not.toContainText("no longer listed");
  });

  for (const [why, connection] of [["a connection slower than 4G", { effectiveType: "3g", saveData: false }], ["data saving", { effectiveType: "4g", saveData: true }]]) {
    test(`a bus opened from a stop's departures has its live times on ${why}, asked for only while its panel is open @desktop`, async ({ page }) => {
      let asked = 0;
      await page.addInitScript((given) => {
        Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ ...given, addEventListener: () => {} }) });
      }, connection);
      await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: {
        stopName: "Loughton Station", departures: [{ line: "20", lineId: "20", vehicleId: "LX1", direction: "Debden", minutesAway: 3, due: false }],
      } }));
      await openPanels(page, { answer: () => { asked += 1; return buses(); }, clock: true, path: "/nearby#place=id:node/474892584" });
      // A tap also asks once where that bus is (js/places-map.js, placesMapSeeBus), which is not its live times.
      await page.route(/api\.tfl\.gov\.uk\/(Vehicle|StopPoint)\//, (route) => route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: route.request().url().includes("/Vehicle/") ? buses() : {} }));
      await expect(page.locator("#inspectorBody .departure-go")).toBeAttached();
      expect(asked).toBe(0);
      await page.locator("#inspectorBody .departure-go").evaluate((button) => button.click());
      await expect(panel(page).locator(".departure-item", { hasText: "Colebrook Lane" })).toContainText("3 min");
      expect(asked).toBe(1);
      await page.clock.fastForward(65000);
      await expect.poll(() => asked).toBe(2);
      await panel(page).getByRole("button", { name: "Close" }).evaluate((button) => button.click());
      await page.clock.fastForward(65000);
      await page.clock.fastForward(65000);
      await waitForUiToSettle(page);
      expect(asked).toBe(2);
    });
  }

  test("on a connection slower than 4G an opened panel has live times, and the map still has no moving buses @desktop", async ({ page }) => {
    await page.addInitScript(slowConnection);
    await page.addInitScript(() => { window.__ffLiveBusesOn = true; });
    await page.route("https://api.tfl.gov.uk/**", (route) => route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: buses() }));
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    await openStop(page);
    await expect(panel(page).locator(".departure-item").first()).toBeVisible();
    expect(await page.evaluate(() => window.__fake3d.buses.flat())).toEqual([]);
  });

  test("the panel takes the keyboard to its heading, says that it has opened, and gives the keyboard back when closed @desktop", async ({ page }) => {
    await openPanels(page, { answer: buses });
    await placesList(page);
    const opener = page.locator("#inspector .inspector-screen a").first();
    await opener.focus();
    await openStop(page);
    await expect(panel(page).locator(".transit-title")).toBeFocused();
    await expect(page.locator("#inspectorStatus")).toContainText("Colebrook Lane");
    await panel(page).getByRole("button", { name: "Close" }).press("Enter");
    await expect(opener).toBeFocused();
  });

  test("an Escape that something else has already taken leaves the panel open @desktop", async ({ page }) => {
    await openPanels(page, { answer: buses });
    await openStop(page);
    await page.evaluate(() => window.addEventListener("keydown", (event) => event.preventDefault(), { capture: true, once: true }));
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
  });

  test("a change in the live times is said aloud @desktop", async ({ page }) => {
    const tfl = await openPanels(page, { answer: buses, clock: true });
    await tapped(page);
    await expect(page.locator("#inspectorStatus")).toContainText("Live times shown");
    tfl.answer = "fail";
    await page.clock.fastForward(65000);
    await page.clock.fastForward(600000);
    await expect(page.locator("#inspectorStatus")).toContainText(unavailable);
  });

  test("following a row takes the keyboard to the new heading, and going back to the row that was followed @desktop", async ({ page, isMobile }) => {
    await openPanels(page, { answer: buses });
    await stopsOnLand(page);
    await tapped(page);
    await panel(page).locator(".departure-go", { hasText: "Colebrook Lane" }).press("Enter");
    await expect(panel(page).locator(".transit-title")).toHaveText("Colebrook Lane");
    await expect(panel(page).locator(".transit-title")).toBeFocused();
    await panel(page).getByRole("button", { name: "Back" }).press("Enter");
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 20");
    // A phone's sheet folded to show the stop, and has only its heading to go back to.
    await expect(isMobile ? panel(page).locator(".transit-title") : panel(page).locator(".departure-go", { hasText: "Colebrook Lane" })).toBeFocused();
  });

  test("new times keep the keyboard on the same bus, though the rows above it have gone @desktop", async ({ page }) => {
    const due = (vehicle, seconds) => tflArrivals(vehicle, "20", [["150042005010", "Colebrook Lane", seconds]], { destinationName: "Debden" });
    const tfl = await openPanels(page, { answer: () => [...due("LX1", 60), ...due("LX2", 500), ...due("LX3", 900)], clock: true });
    await openStop(page);
    const row = panel(page).locator('.departure-go[data-key="20:LX2"]');
    await row.focus();
    tfl.answer = () => [...due("LX2", 400), ...due("LX3", 800)];
    await page.clock.fastForward(65000);
    await expect(panel(page).locator(".departure-go")).toHaveCount(2);
    await expect(row).toBeFocused();
  });

  test("on a phone a tapped bus opens the folded sheet to show its panel, and Close folds it again", async ({ page, isMobile }) => {
    test.skip(!isMobile, "only a phone's sheet folds to one line");
    await openPanels(page, { answer: buses });
    const sheet = page.locator("#inspector");
    await expect(sheet).toHaveClass(/minimized/);
    await tapped(page);
    await expect(panel(page).locator(".departure-item", { hasText: "Colebrook Lane" })).toBeInViewport();
    await expect.poll(async () => (await sheet.boundingBox()).height).toBeGreaterThan(200);
    await panel(page).getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveClass(/minimized/);
  });

  test("a stop picked while the 3D map is not on the screen opens the stop's town @desktop", async ({ page }) => {
    await openPanels(page, { answer: buses });
    await stopsOnLand(page);
    await page.evaluate(() => navigateInApp("/nearby"));
    await expect.poll(() => page.evaluate(() => placesMap3d.mode)).not.toBe("forest");
    await tapped(page);
    await panel(page).locator(".departure-go", { hasText: "Colebrook Lane" }).evaluate((button) => button.click());
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(panel(page).locator(".transit-title")).toHaveText("Colebrook Lane");
  });

  // With movement, where the map keeps its buses once the panel is closed.
  test("after Close, one tap on the same bus picks it again", async ({ page, isMobile }) => {
    await answerBuses(page);
    await open(page, "/places/", { engine: "real", motion: true });
    await settled(page, "/places/");
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    const picked = () => page.evaluate(() => placesMap3d.map.state.picked);
    await tapBus(page, isMobile);
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 20");
    await panel(page).getByRole("button", { name: "Close" }).evaluate((button) => button.click());
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(picked).toBeNull();
    await expect(page.getByText(/Bus position estimated/)).toHaveCount(0);
    await page.waitForTimeout(400);
    await tapBus(page, isMobile);
    // Whichever of the buses on that spot by then: one tap picks it, as none is picked already.
    await expect.poll(picked).toMatch(/^20:LX/);
    });

  // Everything that an Escape could move: the address, the steps of history, and whether the towns map is still being chosen from.
  const whereNow = (page) => page.evaluate(() => ({ path: location.pathname, steps: history.length, choosing: state.townChoosing, mode: placesMap3d.mode }));

  for (const how of ["loaded by its own address", "come to by a link"]) {
    test(`on Places ${how} Escape closes an open panel and does nothing else @desktop`, async ({ page }) => {
      await openPanels(page, { answer: buses, path: how === "come to by a link" ? "/nearby" : "/places/" });
      if (how === "come to by a link") {
        // A panel has been open before the towns map is.
        await openStop(page);
        await page.keyboard.press("Escape");
        await expect(panel(page)).toHaveCount(0);
        await page.evaluate(() => navigateInApp("/places/"));
      }
      await expectForest(page);
      await openStop(page);
      const before = await whereNow(page);
      expect(before.choosing).toBe(true);
      await page.keyboard.press("Escape");
      await expect(panel(page)).toHaveCount(0);
      // A step back would have been taken by now.
      await page.waitForTimeout(500);
      expect(await whereNow(page)).toEqual(before);
    });
  }

  const scrolled = (page) => page.locator("#inspector .inspector-scroll").evaluate((el) => el.scrollTop);
  // A bus stop's page, with more departures than fit and each of them a way to its bus.
  async function openBoard(page) {
    const departures = Array.from({ length: 14 }, (_, i) => ({ line: "20", lineId: "20", vehicleId: `LX${i + 1}`, direction: "Debden", minutesAway: i + 2, due: false }));
    await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: { stopName: "Southend Road", stopDirection: "Debden", departures } }));
    await openPanels(page, { answer: buses, path: "/nearby#place=id:node/281480053" });
    await expect(page.locator("#inspector .departure-go")).toHaveCount(14);
  }

  test("closing a bus's panel leaves a place's page where it was scrolled to, with the keyboard on its departure @desktop", async ({ page, isMobile }) => {
    if (!isMobile) await page.setViewportSize({ width: 1100, height: 500 });
    await openBoard(page);
    const row = page.locator('#inspector .departure-go[data-bus="LX14"]');
    await row.scrollIntoViewIfNeeded();
    const before = await scrolled(page);
    expect(before).toBeGreaterThan(100);
    await row.press("Enter");
    await expect(panel(page).locator(".transit-title")).toBeFocused();
    await panel(page).getByRole("button", { name: "Close" }).press("Enter");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    expect(await scrolled(page)).toBe(before);
  });

  test("Back from a bus to its stop is to the same place in the stop's list, on the bus that was followed @desktop", async ({ page, isMobile }) => {
    if (!isMobile) await page.setViewportSize({ width: 1100, height: 500 });
    const many = () => Array.from({ length: 14 }, (_, i) => tflArrivals(`LX${i + 1}`, "20", [["150042005010", "Colebrook Lane", 60 * (i + 1)]], { destinationName: "Debden" })).flat();
    await openPanels(page, { answer: many });
    await openStop(page);
    const row = panel(page).locator('.departure-go[data-key="20:LX14"]');
    await row.scrollIntoViewIfNeeded();
    const before = await scrolled(page);
    expect(before).toBeGreaterThan(100);
    await row.press("Enter");
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 20");
    expect(await scrolled(page), "a new view is read from its heading").toBe(0);
    await panel(page).getByRole("button", { name: "Back" }).press("Enter");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    expect(await scrolled(page)).toBe(before);
  });

  test("closing a panel opened over the list of towns leaves the list where it was scrolled to @desktop", async ({ page, isMobile }) => {
    if (!isMobile) await page.setViewportSize({ width: 1100, height: 420 });
    await openPanels(page, { answer: buses });
    await expectForest(page);
    await page.evaluate(() => setInspectorMinimized(false, { reframe: false }));
    await page.locator("#inspector .inspector-scroll").evaluate((el) => { el.scrollTop = 300; });
    const before = await scrolled(page);
    expect(before).toBeGreaterThan(50);
    await openStop(page);
    await panel(page).getByRole("button", { name: "Close" }).press("Enter");
    await expect(panel(page)).toHaveCount(0);
    expect(await scrolled(page)).toBe(before);
  });

  test("a tap on the 2D map closes an open panel at once, and a drag of it does not @desktop", async ({ page }) => {
    await openPanels(page, { answer: buses, path: "/nearby", force: false });
    await openStop(page);
    await expect(panel(page)).toBeVisible();
    const { x, y } = onTheMap(page);
    expect(await elementAt(page, { x, y })).toBe("mapCanvas");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 40, { steps: 5 });
    await page.mouse.up();
    await expect(panel(page)).toBeVisible();
    await page.mouse.click(x, y);
    // Counted at once: the panel's own once-a-second look would be too late.
    expect(await panel(page).count()).toBe(0);
  });
  });

test.describe("The 3D Places map's making ahead, asked again with nobody touching the map", () => {
  test.use({ deviceScaleFactor: 1 });
  const streets = (page) => page.evaluate(() => placesMap3d.map.state.streets.map(({ slug }) => slug));

  test("towns are made ready once a slow connection has turned good", async ({ page, isMobile }) => {
    await page.addInitScript(() => {
      window.__net = "3g";
      Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, get effectiveType() { return typeof placesMap3d !== "undefined" && placesMap3d.supported !== null ? window.__net : "4g"; }, addEventListener: () => {} }) });
    });
    await openReal(page, "/places/");
    // Well past the time that the forest has to rest before anything is made.
    await page.waitForTimeout(5000);
    expect(await streets(page)).toEqual([]);
    await page.evaluate(() => { window.__net = "4g"; });
    await expect.poll(async () => (await streets(page)).length, { timeout: 30000 }).toBe(isMobile ? 3 : 4);
  });

  test("a town whose file could not be had at first is made ready later", async ({ page, isMobile }) => {
    let first;
    await page.route("**/places-map/towns/*.bin", (route) => {
      if (first) return route.continue();
      first = /\/towns\/([a-z-]+)\.bin/.exec(route.request().url())[1];
      return route.abort();
    });
    await openReal(page, "/places/");
    await expect.poll(() => first, { timeout: 20000 }).toBeTruthy();
    await expect.poll(async () => (await streets(page)).length, { timeout: 30000 }).toBe(isMobile ? 3 : 4);
    expect(await streets(page)).toContain(first);
  });
});

test.describe("The 3D Places map's shadow under the land", () => {
  test.use({ deviceScaleFactor: 1 });

  // From close to the edge is a thin lip, and the country under the land shows below it: the land's shadow there is whole, not only its rim.
  test("from close to the country under the edge of the land is in its shadow all over @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "there is no wheel on a phone");
    await openReal(page, "/places/", { drawn: true });
    const south = () => page.evaluate(() => placesMap3d.map.state.foot.flat().reduce((a, b) => (b[1] > a[1] ? b : a)));
    const [x, y] = await south();
    await page.mouse.move(x, y - 6);
    for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -240);
    await film(page, (now) => !now.moving, 200);
    const foot = (await south())[1];
    const height = page.viewportSize().height;
    expect(height - foot, "there is country in view under the land").toBeGreaterThan(80);
    const png = (await page.screenshot({ scale: "css" })).toString("base64");
    // How light the country is, 0 to 255, at points in a grid under the land.
    const light = await page.evaluate(async ({ png, x, from, to }) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      g.drawImage(picture, 0, 0);
      const out = [];
      for (let dx = -200; dx <= 200; dx += 40)
        for (let at = from; at < to; at += 20) {
          const [r, gr, b] = g.getImageData(x + dx, at, 1, 1).data;
          out.push(Math.round(0.2126 * r + 0.7152 * gr + 0.0722 * b));
        }
      return out;
    }, { png, x: Math.round((await south())[0]), from: Math.round(foot + 30), to: height - 10 });
    // The lit country by day is about 225.
    expect(light.filter((v) => v > 205).length / light.length, `the share of lit country in ${light}`).toBeLessThan(0.1);
  });
});

test.describe("The 3D Places map's work for each frame", () => {
  test.use({ deviceScaleFactor: 1 });

  // How many buildings the graphics card is asked to draw in half a second of a still view, each with its own shape in memory. A
  // building stands as its painting, the only kind with windows to light (`panes`), or as a solid shape, the only kind with a shade
  // for each face (`tone`), drawn by another call.
  const buildingsDrawn = (page) => page.evaluate(async () => {
    const proto = WebGL2RenderingContext.prototype;
    const seen = new Set();
    const kinds = {
      drawElementsInstanced: (gl, program) => gl.getUniformLocation(program, "panes[0]") !== null,
      drawArrays: (gl, program) => gl.getAttribLocation(program, "tone") >= 0,
    };
    const real = Object.fromEntries(Object.keys(kinds).map((name) => [name, proto[name]]));
    for (const [name, isBuilding] of Object.entries(kinds)) {
      proto[name] = function counted(...what) {
        const program = this.getParameter(this.CURRENT_PROGRAM);
        if (program && isBuilding(this, program)) seen.add(this.getParameter(this.VERTEX_ARRAY_BINDING));
        real[name].apply(this, what);
      };
    }
    await new Promise((done) => { setTimeout(done, 500); });
    Object.assign(proto, real);
    return seen.size;
  });
  // Those there are, and those of them with their foot and top on the screen.
  const buildings = (page) => page.evaluate(() => {
    const { width, height } = placesMapStage().getBoundingClientRect();
    const there = placesMap3d.map.spots().filter((spot) => spot.seen && spot.pop > 0.95);
    const on = ([x, y]) => x > 0 && y > 0 && x < width && y < height;
    return { there: there.length, onScreen: there.filter((spot) => on(spot.at) && on(spot.top)).length };
  });

  test("a building off the screen is not drawn, and every one on it is", async ({ page }) => {
    await openReal(page, "/places/", { drawn: false });
    // A breeze draws the view again and again.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await chooseReal(page, "loughton");
    // In on one of its buildings, so that some are on the screen whatever stands in the middle of the town. A turn at a time, each at
    // where it stands by then: it keeps its foot by its road, and its middle draws in to there as it is drawn smaller from nearer.
    for (let turn = 0; turn < 8; turn += 1) {
      const { at } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall"));
      await comeIn(page, at, 1);
      await waitForFrames(page, 10);
    }
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving), { timeout: 20000 }).toBe(false);
    const { there, onScreen } = await buildings(page);
    expect(onScreen, "Loughton's own buildings are on the screen").toBeGreaterThan(0);
    expect(there, "and others are off it").toBeGreaterThan(onScreen + 3);
    const drawn = await buildingsDrawn(page);
    expect(drawn).toBeGreaterThanOrEqual(onScreen);
    expect(drawn).toBeLessThan(there - 3);
  });

  // three.js says on the console when the graphics card will not have a shader: what it draws is then missing.
  for (const theme of ["light", "dark"]) {
    test(`every shader of the forest and of a town compiles, far off and close to, ${theme}`, async ({ page }) => {
      const broken = [];
      page.on("console", (message) => { if (/Shader Error|WebGLProgram|not compiled|not linked/i.test(message.text())) broken.push(message.text().slice(0, 400)); });
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      await openReal(page, "/places/", { drawn: true });
      // Loughton has painted pubs and churches of its own.
      await chooseReal(page, "loughton");
      // Its large buildings come with its streets, and are a shader of their own.
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.streets.find((town) => town.slug === "loughton")?.there), { timeout: 20000 }).toBeGreaterThan(0.99);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.spots().filter((spot) => spot.id.startsWith("pub-") && spot.seen).length)).toBeGreaterThan(0);
      const [x, y, w, h] = await page.evaluate(clearPart);
      await comeIn(page, [x + w / 2, y + h / 2], 8);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving), { timeout: 20000 }).toBe(false);
      // A frame has been asked for and drawn since.
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      expect(broken).toEqual([]);
    });
  }

  test("the cliff that did not come is asked for again each time the signal comes back, until it has", async ({ page }) => {
    let asked = 0;
    await page.route(/\/places-map\/.*cliff/, (route) => { asked += 1; return route.abort(); });
    await openReal(page, "/places/");
    for (let back = 0; back < 2; back += 1) {
      const before = asked;
      await expect.poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        return asked;
      }).toBeGreaterThan(before);
      // The one asked for has failed before the signal comes back again.
      await page.waitForLoadState("networkidle");
    }
  });
});

test.describe("The 3D Places map and a phone's memory", () => {
  // Every decoded picture of the whole ground that the page has made: the only pictures over 2000 pixels tall.
  const noteGrounds = () => {
    const decode = window.createImageBitmap.bind(window);
    window.__grounds = [];
    window.createImageBitmap = async (...args) => {
      const picture = await decode(...args);
      if (picture.height > 2000) window.__grounds.push(picture);
      return picture;
    };
  };
  const grounds = (page) => page.evaluate(() => window.__grounds.map((picture) => picture.height > 0));

  test("the unpacked picture of the whole ground is given back once the ground is painted, and unpacked again when the forest is come back to", async ({ page }) => {
    await page.addInitScript(noteGrounds);
    await openMoving(page, "/places/");
    await expect.poll(() => grounds(page), { timeout: 20000 }).toEqual([false]);
    expect((await look(page)).sharp).toBe(1);
    await tapTown(page);
    await film(page, raised("loughton"));
    await goTo(page, "/places/loughton/walks/");
    await film(page, gone);
    await page.clock.fastForward(16000);
    await back(page);
    await film(page, raised("loughton"));
    await back(page);
    await film(page, (at) => onForest(at) && at.sharp === 1, 400);
    await expect.poll(() => grounds(page), { timeout: 20000 }).toEqual([false, false]);
  });

  test("a phone turned sideways paints the ground no larger than it does upright", async ({ page, context, isMobile }) => {
    test.skip(!isMobile, "a phone's screen");
    // The largest picture that the graphics card is asked to hold, in pixels.
    const noteLargest = () => {
      window.__largest = 0;
      const hold = WebGL2RenderingContext.prototype.texStorage2D;
      WebGL2RenderingContext.prototype.texStorage2D = function (target, levels, format, width, height) {
        window.__largest = Math.max(window.__largest, width * height);
        return hold.call(this, target, levels, format, width, height);
      };
    };
    const largest = async (tab, size) => {
      await tab.setViewportSize(size);
      await tab.addInitScript(noteLargest);
      await openReal(tab, "/places/");
      await expect.poll(() => tab.evaluate(() => placesMap3d.map.state.sharp), { timeout: 20000 }).toBe(1);
      return tab.evaluate(() => window.__largest);
    };
    const upright = await largest(page, { width: 390, height: 844 });
    const other = await context.newPage();
    await page.close();
    expect(await largest(other, { width: 844, height: 390 })).toBeLessThanOrEqual(upright);
  });
});

test.describe("A first picture of the 3D map that never comes", () => {
  test("leaves the 2D map, not the still picture for good @desktop", async ({ page }) => {
    await page.clock.install();
    await page.route(/\/data\/places-map\/ground\//, () => {});
    await open(page, "/places/", { engine: "real", until: "domcontentloaded" });
    await page.waitForFunction(() => placesMap3d.map);
    await expect.poll(async () => {
      await page.clock.fastForward(61_000);
      return elementAt(page, onTheMap(page));
    }, { timeout: 30_000 }).toBe("mapCanvas");
  });
});

test.describe("An engine of another release than the app's script", () => {
  test("leaves the 2D map @desktop", async ({ page }) => {
    await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: `${FAKE_ENGINE};window.PlacesMap3d.SPEAKS = 2;` }));
    await open(page, "/places/", { engine: "newer" });
    await expect.poll(() => elementAt(page, onTheMap(page))).toBe("mapCanvas");
  });
});

test.describe("The 3D Places map's bridges over the railway", () => {
  const bridge = async (page, name) => {
    await mapThere(page);
    return page.evaluate((wanted) => placesMap3d.map.state.bridges.find((b) => b.name === wanted && b.how === "over") || null, name);
  };

  test("Theydon Bois's main road goes over the railway on a deck above the track @desktop", async ({ page }) => {
    await open(page, "/places/theydon-bois/", { engine: "real" });
    await expect.poll(async () => {
      const road = await bridge(page, "Abridge Road");
      return road ? Math.round(road.track[1] - road.deck[1]) : 0;
    }).toBeGreaterThan(3);
  });

  test("a bus crossing the line stands on the bridge, not on the track @desktop", async ({ page }) => {
    await open(page, "/places/buckhurst-hill/", { engine: "real" });
    await expect.poll(async () => Boolean(await bridge(page, "Palmerston Road"))).toBe(true);
    // Due at the stop just past the bridge in as long as it takes to get there from the bridge.
    await page.evaluate(() => placesMap3d.map.buses([{ id: "LX0", line: "w14", stop: "150042020002", seconds: 47, way: 0 }]));
    await expect.poll(async () => {
      const [road, buses] = [await bridge(page, "Palmerston Road"), await page.evaluate(() => placesMap3d.map.state.buses)];
      if (!road || !buses.length) return false;
      const off = ([x, y]) => Math.hypot(buses[0][0] - x, buses[0][1] - y);
      return road.track[1] - road.deck[1] > 3 && off(road.deck) < off(road.track);
    }).toBe(true);
  });

  test("a bus on its way is seen: its red is on the screen where it is @desktop", async ({ page }) => {
    await open(page, "/places/buckhurst-hill/", { engine: "real" });
    await expect.poll(async () => Boolean(await bridge(page, "Palmerston Road")), { timeout: 15000 }).toBe(true);
    // Drawing is on before the bus is: with less movement wanted the map draws the one frame that has it and then rests, and nothing draws it again.
    await startDrawing(page);
    await page.evaluate(() => placesMap3d.map.buses([{ id: "LX0", line: "w14", stop: "150042020002", seconds: 47, way: 0 }]));
    await expect.poll(async () => {
      const [at] = await page.evaluate(() => placesMap3d.map.state.buses);
      if (!at) return 0;
      const shot = await page.screenshot({ clip: { x: at[0] - 12, y: at[1] - 16, width: 24, height: 24 } });
      return page.evaluate(async (data) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
        g.drawImage(picture, 0, 0);
        const px = g.getImageData(0, 0, picture.width, picture.height).data;
        let red = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] > 150 && px[i + 1] < 60 && px[i + 2] < 60) red++;
        return red;
      }, shot.toString("base64"));
    }, { timeout: 20000 }).toBeGreaterThan(6);
  });
});

// Not a tree, which is walked to on the flat map ("A tree tapped from a raised town").
test.describe("A place's own page is looked at in 3D, however the reader came to it", () => {
  const mode = (page, is) => expect(stage(page)).toHaveAttribute("data-mode", is);
  const KINDS = {
    place: { list: "/places/loughton/pubs/", chip: null, row: "landmark", search: "Gunmakers", key: () => placePagePath(state.landmarks.find((place) => /gunmakers/i.test(place.findSlug || ""))) },
    cow: { list: null, chip: "cows", row: "cow", search: "E2E-001", key: () => "/nearby#cow=E2E-001" },
  };
  const looked = async (page) => {
    await expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 40000 });
    expect(await page.evaluate(() => Boolean(state.selected))).toBe(true);
  };

  for (const [kind, { list, chip, row, search, key }] of Object.entries(KINDS)) {
    test(`a ${kind} is looked at in 3D from a raised town's pin, its list, ${search ? "Search, " : ""}a link and a refresh, and Back is the raised town @desktop`, async ({ page }) => {
      await open(page, "/places/loughton/");
      await expectTownPage(page, "loughton");
      await page.waitForFunction(() => state.trees?.length && state.cows.length);
      const path = await page.evaluate(key);
      const town = async (url) => {
        await mode(page, "town");
        await expect(page).toHaveURL(url);
      };
      // Its pin on the raised town.
      await page.evaluate((link) => placesMap3d.map && window.__fake3d.host.onOpen({ kind: link.includes("#cow=") ? "cow" : "place", serial: "E2E-001", slug: "loughton", link }), path);
      await looked(page);
      await back(page);
      await town(/\/places\/loughton\/$/);
      // Its row in the town's list.
      if (chip) await page.evaluate((name) => openTownChip(townTabPathFor("loughton", "nearby"), name), chip);
      else await goTo(page, list);
      await mode(page, "town");
      const from = page.url();
      await page.locator(`#inspectorBody [data-overview-type="${row}"]`).first().evaluate((button) => button.click());
      await looked(page);
      await back(page);
      await town(from);
      // Search, opened over the town.
      if (search) {
        await page.locator("#searchToggle").click();
        await page.locator("#mapSearchInput").fill(search);
        await page.locator(`#mapSearchResults [data-search-type="${row}"]`).first().click();
        await looked(page);
        await back(page);
        await back(page);
        await town(from);
      }
      // A link.
      await goTo(page, path);
      await looked(page);
      await back(page);
      await town(from);
      // A refresh of its page.
      await goTo(page, path);
      await looked(page);
      await page.reload();
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false && state.selected);
      await waitForUiToSettle(page);
      await looked(page);
      await back(page);
      await town(from);
    });
  }

  // The camera in every frame of the way down, and of the way back.
  test("one move takes the raised town into the flat map at a place set off for from outside the app, and Back the same way to the whole town, however it was left @desktop", async ({ page, context, isMobile }) => {
    await smallWindow(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6465, longitude: 0.0555 });
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await settle(page);
    await second(page);
    const town = await look(page);
    // The reader comes nearer and moves over before the pub is tapped.
    const gunmakers = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.link === "/find/gunmakers-arms/" && spot.seen));
    const before = await gunmakers();
    // Below it: the way back to the whole town may lie over it.
    const [x, y] = [before.at[0], before.at[1] + 50];
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -200);
    await film(page, raised("loughton"));
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20, { steps: 4 });
    await page.mouse.up();
    await page.mouse.move(2, 2);
    await second(page);
    await film(page, raised("loughton"));
    expect((await look(page)).dist, "nearer than the whole town").toBeLessThan(town.dist * 0.95);
    await page.evaluate(() => handleOpenPath("/find/gunmakers-arms/"));
    const camera = () => page.evaluate(() => [state.viewport.scale, state.viewport.tx, state.viewport.ty].map(Math.round).join());
    const frames = [];
    const cameras = [];
    for (let i = 0; i < 40 && !(frames.length && gone(frames.at(-1))); i += 1) {
      await page.clock.fastForward(FRAME);
      frames.push(await look(page));
      cameras.push(await camera());
    }
    expect(frames.length * FRAME, "down in about a second").toBeLessThanOrEqual(1400);
    for (const at of frames) expect(["falling", "hidden"]).toContain(at.mode);
    // Nearer, or further off where the way there needs more room than the reader's view had: never the one and then the other.
    const way = Math.sign(frames.at(-1).dist - frames[0].dist) || 1;
    frames.slice(1).forEach((now, i) => expect((now.dist - frames[i].dist) * way, `one way only: ${frames.map((at) => Math.round(at.dist))}`).toBeGreaterThanOrEqual(-0.01));
    // And nothing moves after it: the 2D camera was where it lands from the first frame on.
    for (let i = 0; i < 40; i += 1) { await page.clock.fastForward(FRAME); cameras.push(await camera()); }
    expect([...new Set(cameras)]).toHaveLength(1);
    await mode(page, "hidden");
    await back(page);
    const up = await film(page, raised("loughton"));
    const out = Math.sign(up.at(-1).dist - up[0].dist) || 1;
    up.slice(1).forEach((now, i) => expect((now.dist - up[i].dist) * out, "one way only").toBeGreaterThanOrEqual(-0.01));
    for (const at of up) expect(at.mode).toBe("town:loughton");
    expect([up.at(-1).at, up.at(-1).dist, up.at(-1).yaw, up.at(-1).pitch].flat().map((n) => Math.round(n * 100))).toEqual([town.at, town.dist, town.yaw, town.pitch].flat().map((n) => Math.round(n * 100)));
    expect(errors).toEqual([]);
  });
});

// Coming (back) to a raised town from another screen shows the whole of it, however near and wherever the reader had gone in it.
test.describe("A town come back to is shown whole @desktop", () => {
  const view = (at) => [at.at, at.dist, at.yaw, at.pitch].flat().map((n) => Math.round(n * 10));
  const open = async (page, context, path = "/places/loughton/pubs/") => {
    await smallWindow(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6465, longitude: 0.0555 });
    const errors = await openMoving(page, path);
    await settle(page);
    await second(page);
    return { errors, whole: await look(page), boxes: JSON.stringify(await page.evaluate(() => placesMapPinBoxes().map(({ x, y }) => [x, y].map(Math.round)))) };
  };
  // Nearer, and off to one side.
  const wander = async (page, whole) => {
    const [x, y] = await page.evaluate(`(() => { const [left, top, right, bottom] = (${clearPart})(); return [(left + right) / 2, (top + bottom) / 2]; })()`);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -500);
    await film(page, raised("loughton"));
    await page.mouse.down();
    await page.mouse.move(x + 90, y + 60, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(2, 2);
    await second(page);
    await film(page, raised("loughton"));
    const gone = await look(page);
    expect(gone.dist, "nearer than the whole town").toBeLessThan(whole.dist * 0.9);
  };
  // Up into the town, in one move: it rests where the whole town is, and stays there.
  const isWhole = async (page, whole, what) => {
    const up = await film(page, raised("loughton"), 200);
    const way = Math.sign(up.at(-1).dist - up[0].dist);
    up.slice(1).forEach((now, i) => expect(way * (now.dist - up[i].dist), `${what}: one move`).toBeGreaterThanOrEqual(-0.01));
    await second(page);
    await second(page);
    expect(view(await look(page)), what).toEqual(view(whole));
    return up;
  };
  // A place set off for from outside the app is on the flat map at once. One picked in the app is only looked at.
  const setOff = (page) => page.evaluate(() => handleOpenPath(placePagePath(placesOf("loughton")[0])));
  const away = {
    "a flat place": async (page) => {
      await setOff(page);
      await film(page, gone);
      // The flat map as ever, with "You" on the way there, and no second move of its camera once the 3D has gone.
      await second(page);
      const camera = () => page.evaluate(() => [state.viewport.scale, state.viewport.tx, state.viewport.ty].map(Math.round).join());
      const landed = await camera();
      await second(page);
      await second(page);
      expect(await camera()).toBe(landed);
    },
    "a flat tree": async (page) => { await page.evaluate(() => handleOpenPath(`/nearby#tree=${treeHashKey(townVeterans(loadedTownBySlug("loughton"))[0])}`)); await film(page, gone); },
    "a walk": async (page) => { await goTo(page, "/places/loughton/walks/"); await film(page, gone); },
    "the forest": async (page) => { await goTo(page, "/places/"); await film(page, (at) => onForest(at), 200); },
    "another town": async (page) => { await goTo(page, "/places/theydon-bois/"); await film(page, (at) => at.mode === "town:theydon-bois" && at.up === "theydon-bois" && at.stage === "town", 200); await second(page); },
  };
  for (const [from, leave] of Object.entries(away)) {
    test(`after ${from}, the town that was zoomed and panned in is shown whole again`, async ({ page, context }) => {
      const { errors, whole } = await open(page, context);
      await wander(page, whole);
      await leave(page);
      if (from === "the forest" || from === "another town") await goTo(page, "/places/loughton/pubs/");
      else await back(page);
      await isWhole(page, whole, from);
      expect(errors).toEqual([]);
    });
  }
  test("Back before the flat map has landed ends with the town shown whole", async ({ page, context }) => {
    const { errors, whole } = await open(page, context);
    await wander(page, whole);
    await setOff(page);
    for (let i = 0; i < 4; i += 1) await page.clock.fastForward(FRAME);
    await back(page);
    await film(page, raised("loughton"), 200);
    await second(page);
    await second(page);
    expect(view(await look(page))).toEqual(view(whole));
    expect(errors).toEqual([]);
  });
  test("with reduced motion the town come back to is there whole at once", async ({ page, context }) => {
    const { errors, whole } = await open(page, context);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await wander(page, whole);
    await away["a flat place"](page);
    await back(page);
    for (let i = 0; i < 4; i += 1) await page.clock.fastForward(FRAME);
    expect(view(await look(page))).toEqual(view(whole));
    expect(errors).toEqual([]);
  });
  test("after a refresh on a flat place's page, Back rises into the whole town", async ({ page, context }) => {
    const { whole } = await open(page, context);
    await away["a flat place"](page);
    await page.reload();
    // The paused clock advances one frame per observation. Poll at a bounded frame-like
    // cadence, not the default one-second backoff which stalls the simulated transition.
    const ticked = (what) => expect.poll(async () => { await page.clock.fastForward(FRAME); return page.evaluate(what); }, { timeout: 30000, intervals: [17, 33, 50] }).toBeTruthy();
    await ticked(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false && Boolean(state.selected));
    await back(page);
    await ticked(() => placesMap3d.map?.state.up === "loughton");
    await isWhole(page, whole, "after a refresh");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
  });
});

// A group that no zoom can part is spread into pins of its own.
test.describe("The 3D Places map's groups that cannot be parted", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

  // Two town trees of Woodford put at one spot, as the two that stuck the owner are.
  const together = (page) => page.evaluate(() => {
    const town = loadedTownBySlug("woodford");
    const here = state.townTrees.filter((tree) => pointInTown(town, tree.longitude, tree.latitude)).filter((tree) => {
      // One that stands clear of the panel, and of the top of the map.
      const at = placesMap3d.map.place(tree.longitude, tree.latitude);
      const box = placesMapStage().getBoundingClientRect();
      return at && at[1] > 80 && at[0] > 60 && document.elementFromPoint(box.left + at[0], box.top + at[1] + 10)?.closest("#placesMapStage");
    });
    const trees = [here[0], here.find((tree) => townTreeName(tree) !== townTreeName(here[0]))];
    Object.assign(trees[1], { latitude: trees[0].latitude, longitude: trees[0].longitude, point: { ...trees[0].point } });
    state.townTrees = [...trees];
    resetMarkerGroupMemory();
    requestDraw();
    return trees.map((tree) => townTreeName(tree));
  });
  const groupAt = (page) => page.evaluate(() => {
    const at = placesMapPinBoxes()[placesMap3d.painted.findIndex((marker) => marker.items.length === 2)];
    return at && [at.x + at.w / 2, at.y + at.h / 2];
  });

  test("a tap on two trees at one spot spreads them into two pins, each opening its tree, and Back folds them @desktop", async ({ page }) => {
    await openMoving(page, "/places/woodford/nearby/?show=trees");
    const names = await together(page);
    await page.clock.runFor(1500);
    const spread = page.locator(".pin-spread");
    await expect(spread).toHaveCount(0);
    const [x, y] = await groupAt(page);
    await page.mouse.click(x, y);
    await page.clock.runFor(1500);
    await expect(spread.getByRole("button").first()).toBeVisible();
    await expect(spread.getByRole("button")).toHaveCount(2);
    await expect(page.locator("#nearbyAnchorBar")).toContainText("2 places at this spot");
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(2);
    const [a, b] = await Promise.all([0, 1].map((i) => spread.getByRole("button").nth(i).boundingBox()));
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(60);
    await spread.getByRole("button", { name: names[1] }).press("Enter");
    await page.clock.runFor(1500);
    await expect(spread).toHaveCount(0);
    await expect(page.locator("#inspectorTitle")).toHaveText(names[1]);
    await back(page);
    await page.clock.runFor(1500);
    await expect(spread.getByRole("button").first()).toBeVisible();
    await back(page);
    await page.clock.runFor(1500);
    await expect(spread).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/places/woodford/nearby/");
  });

  const cameraAndSpot = (page) => page.evaluate(() => ({
    scale: Math.round(state.viewport.scale), tx: Math.round(state.viewport.tx), ty: Math.round(state.viewport.ty), spot: state.nearbyAnchor && state.nearbyAnchor.latitude,
  }));

  // The same on the 2D map, for a group of `count` town trees of Woodford put at one spot.
  async function flat(page, count, path = "/places/woodford/nearby/?show=trees") {
    await open(page, path, { force: false });
    // The town's own trees: another town's can be in first.
    await expect.poll(() => page.evaluate(() => {
      const town = loadedTownBySlug("woodford");
      return town ? state.townTrees.filter((tree) => pointInTown(town, tree.longitude, tree.latitude)).length : 0;
    })).toBeGreaterThan(20);
    await waitForUiToSettle(page);
    await page.evaluate((n) => {
      const town = loadedTownBySlug("woodford");
      const trees = state.townTrees.filter((tree) => pointInTown(town, tree.longitude, tree.latitude)).slice(0, n);
      for (const tree of trees) Object.assign(tree, { latitude: trees[0].latitude, longitude: trees[0].longitude, point: { ...trees[0].point } });
      window.__together = trees;
      focusNearbyOnClusterGroup({ items: trees, itemsByType: { "town-tree": trees } });
    }, count);
    await waitForUiToSettle(page);
  }

  test("on the 2D map two trees at one spot are two pins too, which a zoom out or a tap elsewhere folds away @desktop", async ({ page }) => {
    await flat(page, 2);
    const pins = page.locator(".pin-spread").getByRole("button");
    await expect(pins).toHaveCount(2);
    for (const i of [0, 1]) await pins.nth(i).click({ trial: true });
    const [a, b] = await Promise.all([0, 1].map((i) => pins.nth(i).boundingBox()));
    await page.mouse.move(a.x, a.y + 120);
    await page.mouse.wheel(0, 400);
    await expect(pins).toHaveCount(0);
    await page.evaluate(() => {
      clearNearbyAnchor();
      const trees = window.__together;
      focusNearbyOnClusterGroup({ items: trees, itemsByType: { "town-tree": trees } });
    });
    await waitForUiToSettle(page);
    await expect(pins).toHaveCount(2);
    const bar = page.locator("#nearbyAnchorBar");
    const rows = page.locator("#inspectorBody .nearest-item");
    await expect(bar).toContainText("2 places at this spot");
    await expect(rows).toHaveCount(2);
    const before = await cameraAndSpot(page);
    await page.mouse.click((a.x + b.x) / 2, a.y + 140);
    await expect(pins).toHaveCount(0);
    // The group is left, and neither the map nor the browse point moves.
    await expect(bar).toContainText("Showing places near your chosen spot");
    await expect.poll(() => rows.count()).toBeGreaterThan(2);
    await waitForUiToSettle(page);
    expect(await cameraAndSpot(page)).toEqual(before);
  });

  for (const way of ["a tap on the ground", "a zoom out"]) {
    test(`after ${way} folds a spread group on a town's page, the way back frames the town and its pill goes @desktop`, async ({ page }) => {
      await flat(page, 2);
      const pins = page.locator(".pin-spread").getByRole("button");
      await expect(pins).toHaveCount(2);
      await pins.first().click({ trial: true });
      const a = await pins.first().boundingBox();
      if (way === "a zoom out") {
        await page.mouse.move(a.x, a.y + 120);
        await page.mouse.wheel(0, 400);
      } else await page.mouse.click(a.x + 20, a.y + 140);
      await expect(pins).toHaveCount(0);
      await waitForUiToSettle(page);
      await page.locator("#nearbyAnchorBar").getByRole("button", { name: "Back to Woodford" }).click();
      await expect(page.locator("#nearbyAnchorBar")).toBeHidden();
      await waitForUiToSettle(page);
      await expect(page.locator("#walkBackButton")).toBeHidden();
    });
  }

  test.describe("with a location fix", () => {
    test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.5885, longitude: 0.0195, accuracy: 5 } });
    for (const [name, path] of [["a town's page", "/places/woodford/nearby/?show=trees"], ["Nearby", "/nearby?show=trees"]]) {
      test(`folding a spread group opened from ${name} leaves the map where it is, on the next fix too @desktop`, async ({ page, context }) => {
        await flat(page, 2, path);
        const pins = page.locator(".pin-spread").getByRole("button");
        await expect(pins).toHaveCount(2);
        await pins.first().click({ trial: true });
        const a = await pins.first().boundingBox();
        const before = await cameraAndSpot(page);
        await page.mouse.click(a.x + 20, a.y + 140);
        await expect(pins).toHaveCount(0);
        await waitForUiToSettle(page);
        expect(await cameraAndSpot(page)).toEqual(before);
        await context.setGeolocation({ latitude: 51.589, longitude: 0.0203, accuracy: 5 });
        await expect.poll(() => page.evaluate(() => state.userLocation.latitude)).toBe(51.589);
        await waitForUiToSettle(page);
        expect(await cameraAndSpot(page)).toEqual(before);
      });
    }
  });

  test("more than eight at one spot stay one pin, and the panel says how many there are", async ({ page }) => {
    await flat(page, 9);
    await expect(page.locator("#nearbyAnchorBar")).toContainText("9 places at this spot");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator(".pin-spread")).toHaveCount(0);
  });

  test("snapshot: two trees at one spot spread into two pins", async ({ page }) => {
    await flat(page, 2);
    await expect(page.locator(".pin-spread").getByRole("button")).toHaveCount(2);
    await expect(page).toHaveScreenshot("pins-spread.png");
  });
});

test.describe("The arrow towards You and the way-back pill", () => {
  test.use({ deviceScaleFactor: 1 });

  test("the arrow at the screen's edge keeps clear of the way-back pill, whichever way You are @mobile", async ({ page }) => {
    await openMoving(page, "/places/buckhurst-hill/");
    // The reader comes in closer, which brings the pill.
    await comeIn(page, [195, 180]);
    await second(page);
    await film(page, (at) => !at.moving, 200);
    await second(page);
    const back = pill(page);
    await expect(back).toBeVisible();
    const arrow = page.locator("#townUserArrow");
    const under = [];
    let beside = 0;
    for (let bearing = 0; bearing <= 90; bearing += 3) {
      await page.evaluate((b) => {
        const a = (b * Math.PI) / 180;
        applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.625 + 0.09 * Math.cos(a), longitude: 0.045 + 0.145 * Math.sin(a) } }, { preserveSelection: true });
        requestDraw();
      }, bearing);
      await second(page);
      await expect(arrow).toBeVisible();
      const [a, p] = [await arrow.boundingBox(), await back.boundingBox()];
      if (a.x < p.x + p.width && a.x + a.width > p.x && a.y < p.y + p.height && a.y + a.height > p.y) under.push(bearing);
      else if (a.x + a.width > p.x) beside += 1;
    }
    expect(under, "bearings at which the arrow lies on the pill").toEqual([]);
    expect(beside, "the arrow does go past the pill's side of the screen").toBeGreaterThan(0);
  });
});

test.describe("Spread pins and the groups of a raised town", () => {
  test.use({ deviceScaleFactor: 1 });

  // `count` town trees of Woodford of one species put at one spot.
  const oneSpot = (page) => page.evaluate(() => {
    const town = loadedTownBySlug("woodford");
    const here = state.townTrees.filter((tree) => pointInTown(town, tree.longitude, tree.latitude));
    const first = here.find((tree) => here.some((other) => other !== tree && townTreeName(other) === townTreeName(tree)));
    const trees = [first, here.find((other) => other !== first && townTreeName(other) === townTreeName(first))];
    Object.assign(trees[1], { latitude: first.latitude, longitude: first.longitude, point: { ...first.point } });
    focusNearbyOnClusterGroup({ items: trees, itemsByType: { "town-tree": trees } });
    return townTreeName(first);
  });

  async function flatPair(page) {
    await open(page, "/places/woodford/nearby/?show=trees", { force: false });
    // Woodford's own, as those of another town may come first.
    await expect.poll(() => page.evaluate(() => state.townTrees.filter((tree) => pointInTown(loadedTownBySlug("woodford"), tree.longitude, tree.latitude)).length)).toBeGreaterThan(20);
    await waitForUiToSettle(page);
    const name = await oneSpot(page);
    await waitForUiToSettle(page);
    return name;
  }

  test("two pins of one species are told apart by name, and Back from the place returns to the pin @desktop", async ({ page }) => {
    const name = await flatPair(page);
    const spread = page.locator(".pin-spread");
    const second = spread.getByRole("button", { name: `${name}, 2 of 2` });
    await expect(spread.getByRole("button", { name: `${name}, 1 of 2` })).toBeVisible();
    await second.press("Enter");
    await expect(page.locator("#inspectorTitle")).toHaveText(name);
    await expect(spread).toHaveCount(0);
    await back(page);
    await expect(second).toBeFocused();
  });

  test("choosing another place takes the spread pins away on the 2D map @desktop", async ({ page }) => {
    await flatPair(page);
    await expect(page.locator(".pin-spread").getByRole("button")).toHaveCount(2);
    await page.evaluate(() => openTownPicker());
    await waitForUiToSettle(page);
    await expect(page.locator(".pin-spread")).toHaveCount(0);
  });

  test("choosing another place takes the spread pins away on the 3D map @desktop", async ({ page }) => {
    await page.addInitScript(navigateIn3d);
    await openMoving(page, "/places/woodford/nearby/?show=trees");
    await oneSpot(page);
    await page.clock.runFor(2000);
    await expect(page.locator(".pin-spread").getByRole("button")).toHaveCount(2);
    await page.evaluate(() => openTownPicker());
    await page.clock.runFor(2000);
    await expect(page.locator(".pin-spread")).toHaveCount(0);
  });

  test("Back from a group tapped on a raised town returns to the town with its filter on", async ({ page }) => {
    await page.addInitScript(navigateIn3d);
    await openMoving(page, "/places/woodford/nearby/?show=trees");
    await page.evaluate(() => {
      const town = loadedTownBySlug("woodford");
      const trees = state.townTrees.filter((tree) => pointInTown(town, tree.longitude, tree.latitude)).filter((tree) => {
      // One that stands clear of the panel, and of the top of the map.
      const at = placesMap3d.map.place(tree.longitude, tree.latitude);
      const box = placesMapStage().getBoundingClientRect();
      return at && at[1] > 80 && at[0] > 60 && document.elementFromPoint(box.left + at[0], box.top + at[1] + 10)?.closest("#placesMapStage");
    }).slice(0, 2);
      Object.assign(trees[1], { latitude: trees[0].latitude, longitude: trees[0].longitude, point: { ...trees[0].point } });
      state.townTrees = [...trees];
      resetMarkerGroupMemory();
      requestDraw();
    });
    await page.clock.runFor(1500);
    const where = () => page.evaluate(() => [location.pathname + location.search, state.overviewFilters.join(), history.length]);
    const before = await where();
    const [x, y] = await page.evaluate(() => {
      const at = placesMapPinBoxes()[placesMap3d.painted.findIndex((marker) => marker.items.length === 2)];
      return [at.x + at.w / 2, at.y + at.h / 2];
    });
    await page.mouse.click(x, y);
    await page.clock.runFor(1500);
    expect((await where()).slice(0, 2)).toEqual(["/nearby?show=trees", "trees"]);
    await back(page);
    await page.clock.runFor(1500);
    expect((await where()).slice(0, 2)).toEqual(before.slice(0, 2));
    expect(before.slice(0, 2)).toEqual(["/places/woodford/nearby/?show=trees", "trees"]);
  });
});

test.describe("The 3D Places map, asleep with buses on it", () => {
  test.use({ deviceScaleFactor: 1 });

  test("live buses do not wake a map that sleeps, and after ten minutes asleep they are drawn no more, until the reader is back", async ({ page }) => {
    await openMoving(page, "/places/");
    const frames = async (n) => { for (let i = 0; i < n; i += 1) await page.clock.fastForward(100); };
    const trains = () => page.evaluate(() => JSON.stringify(placesMap3d.map.state.carriages));
    // Fresh word from TfL each time, the buses due sooner, so that they have somewhere to go. Do they, and do the made-up trains?
    const moves = async (seconds) => {
      const at = () => page.evaluate(() => JSON.stringify(placesMap3d.map.state.buses));
      await page.evaluate((due) => placesMap3d.map.buses(["150042005002", "150042005006", "150042005010", "150042006003"].map((stop, i) => ({ id: `LX${i}`, line: "20", stop, seconds: due, way: 0 }))), seconds);
      await frames(20);
      const [was, train] = [await at(), await trains()];
      await frames(30);
      return { buses: (await at()) !== was, trains: (await trains()) !== train };
    };
    await moves(400);
    await page.clock.fastForward(130000);
    expect(await moves(250), "just asleep").toEqual({ buses: true, trains: false });
    await page.clock.fastForward(600000);
    expect((await moves(100)).buses, "long asleep").toBe(false);
    await page.keyboard.press("Shift");
    expect((await moves(0)).buses, "the reader is back").toBe(true);
  });
});

test.describe("The 3D Places map, left alone", () => {
  test.use({ deviceScaleFactor: 1 });

  test("the scenery rests ten seconds after the last touch, and a touch wakes it at once", async ({ page }) => {
    await openMoving(page, "/places/");
    // In the steps in which time goes: a frame at most comes of each.
    const pass = async (ms) => { for (let i = 0; i < ms / 100; i += 1) await page.clock.fastForward(100); };
    const at = () => page.evaluate(() => ({ frames: placesMap3d.map.state.frames, trains: JSON.stringify(placesMap3d.map.state.carriages) }));
    const over = async (ms) => {
      const was = await at();
      await pass(ms);
      const is = await at();
      return { frames: is.frames - was.frames, trainsMoved: is.trains !== was.trains };
    };
    await page.keyboard.press("Shift");
    await pass(5000);
    expect((await over(2000)).frames, "still alive seven seconds after a touch").toBeGreaterThan(10);
    await pass(5000);
    const resting = await over(5000);
    expect(resting.frames, "frames drawn in 5 s, from 12 s after the touch").toBeLessThan(5);
    expect(resting.trainsMoved, "the trains are at rest").toBe(false);
    await page.keyboard.press("Shift");
    const woken = await over(1000);
    expect(woken.frames, "frames drawn in the second after a touch").toBeGreaterThan(5);
    expect(woken.trainsMoved, "the trains are off again").toBe(true);
  });
});

test.describe("The 3D Places map, back from a flat page", () => {
  test.use({ deviceScaleFactor: 1 });
  const PLACE = "/find/st-john-the-baptist-ig10/";
  // Counts the frames of /places/ in which the flat map, moved to the whole forest, is what is seen.
  const watch = (page) => page.addInitScript(() => {
    window.__flat = 0;
    window.__forestDraws = 0;
    const solid = (el) => Boolean(el) && Number(getComputedStyle(el).opacity) > 0.99 && getComputedStyle(el).visibility === "visible";
    const each = () => {
      if (typeof placesMapDrew !== "function") { requestAnimationFrame(each); return; }
      const drew = window.placesMapDrew;
      window.placesMapDrew = () => {
        const seen = !placesMap3d.forced && !placesMapCovering() && !solid(document.querySelector(".places-map-still"));
        const forest = window.location.pathname === "/places/" && state.townChoosing && !state.selected;
        if (forest) window.__forestDraws += 1;
        if (seen && forest) window.__flat += 1;
        drew();
      };
    };
    requestAnimationFrame(each);
  });
  const there = async (page) => {
    await settled(page, "/places/");
    await expect(page.locator(".places-map-still")).toHaveCount(0);
  };
  // The forest is seen, then a page of the flat map is opened: a place, or with the phone raised Nearby, which tilts and turns.
  async function atAPage(page, motion) {
    await watch(page);
    await open(page, "/places/", { engine: "real", motion });
    await there(page);
    if (motion) await goTo(page, "/nearby");
    else await page.evaluate((path) => handleOpenPath(path), PLACE);
    await page.waitForFunction(() => placesMap3d.mode === "hidden" && !state.viewportAnimationFrame);
  }
  // The phone is raised, so the flat map is tilted and turns with the compass.
  async function raise(page) {
    await page.evaluate(() => {
      applyLocationFix({ coords: { latitude: 51.6466, longitude: 0.0553, accuracy: 6, speed: null } }, { preserveSelection: true });
      reattachCompassListeners();
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { beta: 55, gamma: 0, alpha: null }));
      state.compassHeading = state.compassHeadingTarget = 90;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await page.waitForFunction(() => !placesMapFlat() && navigationMapRotationDegrees() && !state.viewportAnimationFrame);
  }

  for (const [how, motion] of [["with reduced motion", false], ["with the phone raised", true]]) {
    for (const [way, go] of [["Explore", (page) => goTo(page, "/places/")], ["Back", back]]) {
      test(`${way} from a flat page to the forest ${how} never shows the flat map flying out to it @desktop`, async ({ page }) => {
        await atAPage(page, motion);
        if (motion) await raise(page);
        await page.evaluate(() => { window.__forestDraws = 0; });
        await go(page);
        await expect(page).toHaveURL(/\/places\/$/);
        await there(page);
        expect(await page.evaluate(() => window.__forestDraws), "the frames of /places/ were watched").toBeGreaterThan(0);
        expect(await page.evaluate(() => window.__flat)).toBe(0);
      });
    }
  }
});

test.describe("The 3D Places map on a poor connection", () => {
  const spot = (page, id) => page.evaluate((wanted) => placesMap3d.map.spots().find((s) => s.id === wanted), id);
  const up = async (page, id) => { const s = await spot(page, id); return Boolean(s && s.seen && s.pop > 0.95); };
  // Holds what is asked for at `url` until `send` is called.
  async function holdBack(page, url, answer = (route) => route.continue()) {
    let send;
    const held = new Promise((done) => { send = done; });
    await page.route(url, async (route) => { await held; await answer(route); });
    return () => send();
  }

  test("a building does not wait long for its bushes or its pub shape on a request that hangs, and they come up when they arrive", async ({ page }) => {
    const bushes = await holdBack(page, "**/places-map/bushes.webp*");
    const shapes = await holdBack(page, "**/places-map/shaped/*.webp*");
    await openReal(page, "/places/theydon-bois/");
    await expect.poll(() => up(page, "pub-theydon-oak"), { timeout: 8000 }).toBe(true);
    expect((await spot(page, "pub-theydon-oak")).bushes).toEqual([]);
    expect((await spot(page, "pub-theydon-oak")).shape).toBeNull();
    bushes();
    shapes();
    await expect.poll(async () => (await spot(page, "pub-theydon-oak")).bushes.length).toBeGreaterThan(0);
    await expect.poll(async () => (await spot(page, "pub-theydon-oak")).shape).not.toBeNull();
  });

  test("a station under the wide line with its town in view comes up on zooming in, where it is marked", async ({ page }) => {
    await openReal(page, "/places/woodford/");
    await expect.poll(async () => (await Promise.all(["station-woodford", "station-south-woodford"].map((id) => spot(page, id)))).every(Boolean)).toBe(true);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.spots().some((s) => s.t === "woodford" && s.id.startsWith("pub-") && s.pop > 0.95)), { timeout: 20_000 }).toBe(true);
    const before = await spot(page, "station-south-woodford");
    expect(before.pop).toBeLessThan(0.01);
    await expect.poll(async () => {
      const { at } = await spot(page, "station-south-woodford");
      const box = await page.locator("#placesMapStage").boundingBox();
      await page.mouse.move(box.x + at[0], box.y + at[1]);
      await page.mouse.wheel(0, -240);
      return (await spot(page, "station-south-woodford")).pop;
    }, { timeout: 30_000, intervals: [700] }).toBeGreaterThan(0.9);
    /* its spot does not move; it grows out from its side by the line, about that spot */
    const after = await spot(page, "station-south-woodford");
    expect(after.true).toEqual(before.true);
    expect(Math.hypot(after.on[0] - after.true[0], after.on[1] - after.true[1])).toBeLessThan(1);
  });

  test("a station whose place is past the edge of its town's land is not stood in the air beside it", async ({ page }) => {
    const file = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/places-map/buildings.json"), "utf8"));
    const unmarked = file.buildings.map((line) => (line.id === "station-redbridge" ? { ...line, exteriorSite: false } : line));
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { ...file, buildings: unmarked } }));
    await openReal(page, "/places/wanstead/");
    await expect.poll(async () => (await spot(page, "station-wanstead"))?.pop ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.9);
    expect((await spot(page, "station-redbridge")).pop).toBeLessThan(0.01);
    // One that the owner has seen to be a public site there (exteriorSite) stands, on the ground beyond the raised land.
    await page.unroute("**/places-map/buildings.json");
    await openReal(page, "/places/wanstead/");
    await expect.poll(async () => (await spot(page, "station-redbridge"))?.pop ?? 0, { timeout: 20_000 }).toBeGreaterThan(0.9);
  });

  test("a buildings.json that comes late turns a pub shape that already stands", async ({ page }) => {
    const send = await holdBack(page, "**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-theydon-oak", turnDegrees: 90 }] } }));
    await openReal(page, "/places/theydon-bois/");
    await expect.poll(async () => (await spot(page, "pub-theydon-oak"))?.shape ?? null).not.toBeNull();
    const before = (await spot(page, "pub-theydon-oak")).shape.heading;
    send();
    await expect.poll(async () => (before - (await spot(page, "pub-theydon-oak")).shape.heading + 360) % 360).toBe(90);
  });

  test("a buildings.json that comes late and says shape false turns a standing pub into its painting and gives its sheet back", async ({ page }) => {
    // the sizes of the textures the graphics card holds, and of those it has let go
    await page.addInitScript(() => {
      const proto = WebGL2RenderingContext.prototype;
      const { bindTexture, texStorage2D, deleteTexture } = proto;
      const sizes = new Map();
      let bound;
      window.__gone = [];
      proto.bindTexture = function (target, texture) { bound = texture; bindTexture.call(this, target, texture); };
      proto.texStorage2D = function (...what) { sizes.set(bound, `${what[3]}x${what[4]}`); texStorage2D.apply(this, what); };
      proto.deleteTexture = function (texture) { window.__gone.push(sizes.get(texture)); deleteTexture.call(this, texture); };
    });
    const send = await holdBack(page, "**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-theydon-oak", shape: false }] } }));
    await openReal(page, "/places/theydon-bois/");
    await expect.poll(async () => (await spot(page, "pub-theydon-oak"))?.shape ?? null).not.toBeNull();
    const { width, height } = webpSize(fs.readFileSync(path.join(__dirname, "../../data/places-map/shaped/pub-theydon-oak.webp")));
    const given = () => page.evaluate((size) => window.__gone.filter((one) => one === size).length, `${width}x${height}`);
    expect(await given()).toBe(0);
    send();
    await expect.poll(async () => (await spot(page, "pub-theydon-oak")).shape).toBeNull();
    await expect.poll(given).toBe(1);
  });

  test("a buildings.json that comes late puts a town's moved pubs where one that came in time does", async ({ page }) => {
    const ids = JSON.parse(fs.readFileSync(path.join(__dirname, "../../places-map/data/locals.json"), "utf8")).filter((place) => place.t === "loughton" && place.k !== "station").map((place) => place.id).sort();
    // The owner's lines here take every one of them to Loughton station, on the railway.
    let buildings = [];
    const answer = (route) => route.fulfill({ json: { buildings } });
    const stands = () => page.evaluate((wanted) => placesMap3d.map.spots().filter((s) => wanted.includes(s.id)).sort((a, b) => a.id.localeCompare(b.id)).map((s) => s.on), ids);
    const rested = async () => {
      await expect.poll(async () => (await Promise.all(ids.map((id) => up(page, id)))).every(Boolean)).toBe(true);
      let last = "";
      await expect.poll(async () => { const was = last; last = (await stands()).flat().map((v) => v.toFixed(1)).join(); return was === last; }, { intervals: [500] }).toBe(true);
      return stands();
    };
    await page.route("**/places-map/buildings.json", answer);
    await openReal(page, "/places/loughton/");
    const station = (await spot(page, "station-loughton")).true;
    await expect.poll(async () => (await Promise.all(ids.map((id) => up(page, id)))).every(Boolean)).toBe(true);
    const places = await page.evaluate((wanted) => placesMap3d.map.spots().filter((s) => wanted.includes(s.id)).map((s) => [s.id, s.true]), ids);
    buildings = places
      .map(([id, [x, y]]) => ({ id, eastMetres: (station[0] - x) * 111.2, northMetres: (y - station[1]) * 111.2 }));
    await openReal(page, "/places/loughton/");
    const inTime = await rested();
    await page.unroute("**/places-map/buildings.json");
    const send = await holdBack(page, "**/places-map/buildings.json", answer);
    await openReal(page, "/places/loughton/");
    await expect.poll(async () => (await Promise.all(ids.map((id) => up(page, id)))).every(Boolean)).toBe(true);
    send();
    // Within some 30 m: each as far from the railway as the other.
    const late = await rested();
    expect(late.length).toBe(ids.length);
    expect(Math.max(...late.map(([x, y], i) => Math.hypot(x - inTime[i][0], y - inTime[i][1])))).toBeLessThan(0.3);
  });
});

// The real service worker, as in 37-offline-restart: what a first visit saw in 3D is there again with no signal.
test.describe("The 3D Places map after a first visit", () => {
  test.use({ serviceWorkers: "allow" });

  test("the 3D town seen on a first visit is there again with no signal", async ({ page, context }) => {
    // Nothing here looks at the picture: it is never put on the screen.
    await page.addInitScript(nothingOnScreen);
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-onboarding-v1", "done");
      localStorage.setItem("ff-cookie-consent", "granted");
      window.__placesMap3dForce = true;
      // The worker comes only once the town has been seen, as on a slow first visit: nothing of it has gone through it.
      const container = navigator.serviceWorker;
      const register = container.register.bind(container);
      container.register = (...args) => (container.controller ? register(...args)
        : new Promise((done) => { window.__register = () => done(register(...args)); }));
    });
    const raised = () => page.waitForFunction(() => typeof placesMap3d !== "undefined" && placesMap3d.mode === "town:loughton" && placesMap3d.map
      && placesMap3d.map.built("loughton").length > 1000
      && placesMap3d.map.spots().some((spot) => spot.id === "lopping-hall" && spot.seen && spot.pop > 0.95), null, { timeout: 40_000 });
    await page.goto("/places/loughton/");
    await raised();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), "not yet in control").toBe(false);
    await page.evaluate(() => window.__register());
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 60_000 });
    // What was fetched before the worker was in control is handed to it: the engine, the town and a building among them.
    await expect.poll(() => page.evaluate(async () => (await Promise.all(["js/places-map-3d.js", "data/places-map/towns/loughton.bin", "data/places-map/lopping-hall.webp"]
      .map((file) => caches.match(new URL(`/${file}`, location.href).href, { ignoreSearch: true })))).filter(Boolean).length), { timeout: 20_000 }).toBe(3);

    await context.setOffline(true);
    await page.reload();
    await raised();
    await expect(page.locator("#placesMapStage")).toBeVisible();
  });
});

test.describe("the Central line's tunnel to Wanstead", () => {
  // Snaresbrook's station is in Wanstead too, over the ground. Wanstead's own station is under it.
  test("in Wanstead a train runs past Snaresbrook and none over Wanstead station, which is underground", async ({ page }) => {
    await open(page, "/places/wanstead/", { engine: "real", motion: true });
    await settled(page, "/places/wanstead/");
    // How near the nearest carriage is to each of the two stations on the screen, in pixels.
    const near = () => page.evaluate(() => {
      const { at } = placesMap3d.map.lies([[0.0288, 51.5755], [0.0216, 51.5808]]);
      return at.map(([x, y]) => Math.min(9999, ...placesMap3d.map.state.carriages.map((c) => Math.hypot(c[0] - x, c[1] - y))));
    });
    let past = false;
    for (let i = 0; i < 80 && (i < 40 || !past); i++) {
      const [wanstead, snaresbrook] = await near();
      expect(wanstead).toBeGreaterThan(30);
      past = past || snaresbrook < 30;
      await page.waitForTimeout(500);
    }
    expect(past).toBe(true);
  });
});

test.describe("The 3D Places map's trains, tapped", () => {
  const TRAINS = "https://api.tfl.gov.uk/Line/central,weaver,suffragette/Arrivals";
  const AT_LOUGHTON = () => tflArrivals("T1", "central", [["940GZZLULGN", "Loughton Underground Station", 0], ["940GZZLUDBN", "Debden Underground Station", 180]],
    { towards: "Epping", platformName: "Eastbound - Platform 2" });
  const AT_CHINGFORD = () => tflArrivals("W1", "weaver", [["910GCHINGFD", "Chingford Rail Station", 0], ["910GHGHMSPK", "Highams Park Rail Station", 200]],
    { destinationName: "London Liverpool Street Rail Station", direction: "", platformName: "Platform 2" });

  // A town with TfL answering `arrivals`, or nothing at all without them. Trains move, as a real one is only where it is
  // said to be on a map whose trains do.
  async function town(page, path, arrivals) {
    await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
    await page.route("https://api.tfl.gov.uk/**", (route) => route.abort());
    if (arrivals) await page.route(TRAINS, (route) => route.fulfill({ json: arrivals() }));
    await open(page, path, { engine: "real", motion: true });
    await settled(page, path);
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
  }
  // A carriage of `line` that stands still and is clear to be tapped, as it is drawn: its middle and its two ends.
  const standing = (page, line) => page.waitForFunction((wanted) => {
    const clear = (at) => document.elementFromPoint(...at)?.matches(".places-map-3d-scene");
    const found = placesMap3d.map.state.drawnTrains.filter((c) => c.line === wanted)
      .map(({ a, b }) => ({ a, b, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }))
      .find((c) => clear(c.at));
    const still = found && window.__train && Math.hypot(found.at[0] - window.__train[0], found.at[1] - window.__train[1]) < 1;
    window.__train = found?.at;
    return still ? found : null;
  }, line, { timeout: 30000, polling: 500 }).then((found) => found.jsonValue());
  const tap = (page, isMobile, at) => (isMobile ? page.touchscreen.tap(...at) : page.mouse.click(...at));
  const panel = (page) => page.locator(".transit-screen");

  test("zoomed in, a tap on the end of a train opens its panel with where it goes @desktop", async ({ page, isMobile }) => {
    await town(page, "/places/loughton/", AT_LOUGHTON);
    let car = await standing(page, "central");
    // In to the closest the town is seen from: a few turns of the wheel.
    const dist = () => page.evaluate(() => placesMap3d.map.state.dist);
    for (let i = 0, was = Infinity; i < 6 && (await dist()) < was * 0.99; i++) {
      was = await dist();
      // At the train, wherever the last turn has taken it.
      await page.mouse.move(...await page.evaluate(() => { const { a, b } = placesMap3d.map.state.drawnTrains.filter((c) => c.line === "central")[1]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }));
      await page.mouse.wheel(0, -900);
      await page.waitForTimeout(800);
    }
    await settled(page, "/places/loughton/");
    car = await standing(page, "central");
    expect(Math.hypot(car.a[0] - car.b[0], car.a[1] - car.b[1])).toBeGreaterThan(40);
    // A spot just past the end of the train, further from every carriage's middle than a finger's width.
    const spot = await page.evaluate(() => {
      const cars = placesMap3d.map.state.drawnTrains;
      const middle = (c) => [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2];
      return cars.flatMap((c) => [c.a, c.b].map((end) => [0, 1].map((k) => middle(c)[k] + (end[k] - middle(c)[k]) * 1.35)))
        .find((at) => cars.every((c) => Math.hypot(at[0] - middle(c)[0], at[1] - middle(c)[1]) > 30) && document.elementFromPoint(...at)?.matches(".places-map-3d-scene")) || null;
    });
    expect(spot).not.toBeNull();
    if (!isMobile) {
      await page.mouse.move(...spot);
      await expect(page.locator(".places-map-3d-scene")).toHaveCSS("cursor", "pointer");
    }
    await tap(page, isMobile, spot);
    await expect(panel(page).locator(".transit-title")).toHaveText("Central line");
    await expect(panel(page).locator(".type")).toHaveText("To Epping");
  });

  for (const theme of ["light", "dark"]) {
    const suffix = theme === "dark" ? "-dark" : "";
    test.describe(`in ${theme} mode`, () => {
      test.use({ colorScheme: theme });

      test(`snapshot: a tapped Overground train's panel with its destination, ${theme}`, async ({ page, isMobile }) => {
        await town(page, "/places/chingford/", AT_CHINGFORD);
        await tap(page, isMobile, (await standing(page, "weaver")).at);
        await expect(panel(page).locator(".transit-title")).toHaveText("Weaver line");
        await expect(panel(page).locator(".inspector-title-emoji img")).toHaveAttribute("src", "data/icons/overground.png");
        await expect(panel(page).locator(".type")).toHaveText("To London Liverpool Street");
        await expect(panel(page).locator(".departure-item")).toHaveText([/Chingford\s*Due/, /Highams Park\s*3 min/]);
        await waitForUiToSettle(page);
        await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
        await expect(page.locator("#inspector")).toHaveScreenshot(`places-3d-overground-panel${suffix}.png`);
      });

      test(`snapshot: a tapped train's panel when TfL cannot be reached, ${theme}`, async ({ page, isMobile }) => {
        await town(page, "/places/loughton/");
        await tap(page, isMobile, (await standing(page, "central")).at);
        await expect(panel(page).locator(".transit-title")).toHaveText("Central line");
        await expect(panel(page).getByText("Live times are not available right now.")).toBeAttached();
        await expect(panel(page).locator(".type")).toHaveText("");
        await expect(panel(page).locator(".departure-item")).toHaveCount(0);
        await waitForUiToSettle(page);
        await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
        await expect(page.locator("#inspector")).toHaveScreenshot(`places-3d-train-unavailable-panel${suffix}.png`);
      });
    });
  }
});

// As the app ships, with 3D navigation off.
test.describe("The 3D Places map with 3D navigation off", () => {
  test.use({ deviceScaleFactor: 1 });

  test.describe("with a location fix", () => {
    test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.607, longitude: 0.03, accuracy: 5 } });
    test("a tap on open ground folds spread pins on the flat map @desktop", async ({ page, isMobile }) => {
      await open(page, "/nearby?show=trees", { engine: "real" });
      await expect.poll(() => page.evaluate(() => state.townTrees.length)).toBeGreaterThan(20);
      await waitForUiToSettle(page);
      // Two town trees put at one spot, which no zoom can part.
      await page.evaluate(() => {
        const trees = state.townTrees.slice(0, 2);
        for (const tree of trees) Object.assign(tree, { latitude: trees[0].latitude, longitude: trees[0].longitude, point: { ...trees[0].point } });
        focusNearbyOnClusterGroup({ items: trees, itemsByType: { "town-tree": trees } });
      });
      await waitForUiToSettle(page);
      const pins = page.locator(".pin-spread").getByRole("button");
      await expect(pins).toHaveCount(2);
      await expect(stage(page)).toBeHidden();
      await pins.first().click({ trial: true });
      const a = await pins.first().boundingBox();
      // Clear of the sheet: a finger just beside its edge is taken to be meant for it.
      const ground = [a.x + 20, a.y + 80];
      if (isMobile) await page.touchscreen.tap(...ground);
      else await page.mouse.click(...ground);
      await expect(pins).toHaveCount(0);
      await expect(stage(page)).toBeHidden();
    });
  });
});

test.describe("The 3D Places map's trains with the whole forest in view", () => {
  test("a tap on a real train opens its panel, and the hand says so @desktop", async ({ page, isMobile }) => {
    await page.addInitScript(() => { window.__ffLiveTrainsOn = true; });
    await page.route("https://api.tfl.gov.uk/**", (route) => route.abort());
    await page.route(/api\.tfl\.gov\.uk\/Line\/[a-z,-]*central[a-z,-]*\/Arrivals/, (route) => route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: tflArrivals("T1", "central", [["940GZZLULGN", "Loughton Underground Station", 0], ["940GZZLUDBN", "Debden Underground Station", 180]],
        { towards: "Epping", platformName: "Eastbound - Platform 2" }),
    }));
    await open(page, "/places/", { engine: "real", motion: true });
    await settled(page, "/places/");
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    // The real one comes to stand at Loughton station.
    const at = await page.waitForFunction(() => {
      const [station] = placesMap3d.map.lies([[0.0553, 51.6414]]).at;
      const [near] = placesMap3d.map.state.drawnTrains.filter((c) => c.line === "central")
        .map(({ a, b }) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
        .map((spot) => ({ spot, far: Math.hypot(spot[0] - station[0], spot[1] - station[1]) }))
        .sort((a, b) => a.far - b.far);
      const still = near && near.far < 12 && window.__train && Math.hypot(near.spot[0] - window.__train[0], near.spot[1] - window.__train[1]) < 1;
      window.__train = near?.spot;
      return still ? near.spot : null;
    }, null, { timeout: 30000, polling: 500 }).then((found) => found.jsonValue());
    if (isMobile) await page.touchscreen.tap(...at);
    else {
      await page.mouse.move(...at);
      await expect(page.locator(".places-map-3d-scene")).toHaveCSS("cursor", "pointer");
      await page.mouse.click(...at);
    }
    await expect(page.locator(".transit-screen .transit-title")).toHaveText("Central line");
    await expect(page.locator(".transit-screen .type")).toHaveText("To Epping");
  });
});

test.describe("A town's picture that the app puts up itself", () => {
  test("a visit that begins at a town has its picture standing, also where the app's scripts come before the first frame @desktop", async ({ page }) => {
    await page.addInitScript(() => {
      // The head's script waits for a frame before it puts the picture up: here the app's own scripts are all run by then.
      const frame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (step) => (new Error().stack.includes("places-town-still") ? 0 : frame(step));
      window.__moved = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, how) {
        if (this.classList.contains("places-map-still-picture")) window.__moved.push(frames[0].transform);
        return animate.call(this, frames, how);
      };
    });
    await open(page, "/places/loughton/", { motion: true, hold: true });
    await expect(page.locator(".places-map-still")).toHaveClass(/is-up/);
    expect(await page.evaluate(() => window.__moved)).toEqual([]);
  });
});

// Both pubs are painted at, or a roadside step from, their places. A test that wants one far off moves it in buildings.json.
const movedBuildings = (...moves) => (route) => {
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/places-map/buildings.json"), "utf8"));
  const moved = new Set(moves.map(({ id }) => id));
  return route.fulfill({ json: { ...file, buildings: [...file.buildings.filter(({ id }) => !moved.has(id)), ...moves] } });
};
test.describe("The 3D Places map's place open apart from its painted building", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const FAR_PUB = { id: "pub-lokkum-of-woodford", slug: "lokkum-of-woodford", page: "/find/lokkum-of-woodford/", town: "woodford" };
  const NEAR_PUB = { id: "pub-gardeners-arms", slug: "gardeners-arms", page: "/find/gardeners-arms/" };
  const eye = ({ at, dist, yaw, pitch }) => [...at, dist, yaw, pitch].map((value) => Number(value.toFixed(2)));
  // Whether much is painted over the map in the head of a pin that points at the pub's real place.
  const pinned = (page, { slug }) => page.evaluate((wanted) => {
    const { latitude, longitude } = state.landmarks.find((place) => place.findSlug === wanted);
    const [x, y] = placesMap3d.map.place(longitude, latitude);
    const over = document.getElementById("overlayCanvas");
    if (!document.querySelector(".places-map-stage").hasAttribute("data-pins")) return false;
    const by = over.width / over.getBoundingClientRect().width;
    const { data } = over.getContext("2d").getImageData((x - 10) * by, (y - 38) * by, 20 * by, 24 * by);
    return data.filter((value, i) => i % 4 === 3 && value > 200).length / (data.length / 4) > 0.5;
  }, slug);
  const stands = (page, { id }) => page.evaluate((wanted) => {
    const spot = placesMap3d.map.spots().find((one) => one.id === wanted);
    return Boolean(spot && spot.seen && spot.pop > 0.95);
  }, id);
  async function openPlace(page, pub) {
    await openReal(page, `/places/${pub.town || "loughton"}/pubs/`);
    await expect.poll(() => stands(page, pub), { timeout: 30_000 }).toBe(true);
    await goTo(page, pub.page);
    await waitForFrames(page, 4);
  }
  // Holds what is asked for at `url` until `send` is called.
  async function holdBack(page, url, answer = (route) => route.continue()) {
    let send;
    const held = new Promise((done) => { send = done; });
    await page.route(url, async (route) => { await held; await answer(route); });
    return () => send();
  }

  // Far enough to be off, near enough to stay in sight with the pub open.
  const moveFarOff = (page) => page.route("**/places-map/buildings.json", movedBuildings({ id: FAR_PUB.id, eastMetres: 100 }));

  test("a tap on the open pub's own painted building only hops it, also where that stands far from the pub @desktop", async ({ page, isMobile }) => {
    await moveFarOff(page);
    await openMoving(page, `/places/${FAR_PUB.town}/pubs/`);
    await goTo(page, FAR_PUB.page);
    await film(page, atPlace(FAR_PUB.town));
    const entries = await page.evaluate(() => history.length);
    // The reader draws back from the close look until it is in sight: the tap has to leave that view alone, and not open the page again.
    const partOfMap = await page.evaluate(clearPart);
    const middleOfMap = [(partOfMap[0] + partOfMap[2]) / 2, (partOfMap[1] + partOfMap[3]) / 2];
    const inSight = () => page.evaluate(({ id, page: link }) => {
      const map = placesMap3d.map;
      const pub = map.spots().find(one => one.id === id);
      if (!pub || !pub.seen) return null;
      const { at, top } = pub;
      const tall = at[1] - top[1];
      for (const up of [0.5, 0.3, 0.7, 0.15, 0.85]) for (const side of [0, -0.25, 0.25, -0.4, 0.4]) {
        const x = at[0] + side * tall, y = at[1] - up * tall;
        if (document.elementFromPoint(x, y)?.matches(".places-map-3d-scene") && map.hit(x, y)?.link === link) return [x, y];
      }
      return null;
    }, FAR_PUB);
    for (let i = 0; i < 8 && !(await inSight()); i += 1) {
      await page.mouse.move(...middleOfMap);
      await page.mouse.wheel(0, 120);
      await film(page, atPlace(FAR_PUB.town));
    }
    await page.clock.runFor(1500);
    const before = eye(await look(page));
    const spot = await inSight();
    expect(spot, "a reachable point on the pub, not hidden under a control").not.toBeNull();
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.matches(".places-map-3d-scene"), spot), "on the map scene").toBe(true);
    expect(await page.evaluate(([x, y]) => placesMap3d.map.hit(x, y)?.link, spot), "the building is in sight").toBe(FAR_PUB.page);
    const stretch = () => page.evaluate((id) => Math.abs(placesMap3d.map.spots().find((one) => one.id === id).stretch - 1), FAR_PUB.id);
    expect(await stretch(), "at rest").toBeLessThan(0.01);
    await (isMobile ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
    const frames = [];
    for (let i = 0; i < 16; i += 1) {
      await page.clock.fastForward(FRAME);
      frames.push(await stretch());
    }
    expect(Math.max(...frames), "a hop").toBeGreaterThan(0.03);
    expect(eye(await look(page)), "the view the reader dragged to is kept").toEqual(before);
    expect([new URL(page.url()).pathname, await page.evaluate(() => history.length)]).toEqual([FAR_PUB.page, entries]);
  });

  test("on the way back to the town's pins the pin of a pub painted far off stays until the camera is there @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "on a phone its pin is in a group with others there, and comes in with the group");
    await moveFarOff(page);
    await openMoving(page, `/places/${FAR_PUB.town}/pubs/`);
    await goTo(page, FAR_PUB.page);
    await film(page, atPlace(FAR_PUB.town));
    await page.clock.runFor(500);
    expect(await pinned(page, FAR_PUB)).toBe(true);
    await back(page);
    const way = [];
    for (let i = 0; i < 12; i += 1) {
      await page.clock.fastForward(FRAME);
      way.push([(await look(page)).moving, await pinned(page, FAR_PUB)]);
    }
    expect(way, "the camera is still on its way, with the pin there").toEqual(way.map(() => [true, true]));
    await film(page, raised(FAR_PUB.town));
    await page.clock.runFor(500);
    expect(await pinned(page, FAR_PUB)).toBe(false);
  });

  // The owner's file moves the building of the open pub, and comes after the pub has been opened.
  const moves = [
    { what: "far off has the pub's pin come, and the camera goes to the pub", eastMetres: 300, far: true },
    // As far as the settle script may step one: it still stands for the pub.
    { what: "no further than a roadside step takes the camera with it, and no pin comes", eastMetres: 14, far: false },
  ];
  for (const { what, eastMetres, far } of moves) {
    test(`a buildings.json that comes late and moves the open pub's building ${what}`, async ({ page }) => {
      let answer = movedBuildings();
      await page.route("**/places-map/buildings.json", (route) => answer(route));
      await openPlace(page, NEAR_PUB);
      answer = movedBuildings({ id: NEAR_PUB.id, eastMetres });
      await openPlace(page, NEAR_PUB);
      const inTime = eye(await look(page));
      await expect.poll(() => pinned(page, NEAR_PUB)).toBe(far);
      await page.unroute("**/places-map/buildings.json");
      const send = await holdBack(page, "**/places-map/buildings.json", answer);
      await openPlace(page, NEAR_PUB);
      await expect.poll(() => pinned(page, NEAR_PUB)).toBe(false);
      expect(eye(await look(page))).not.toEqual(inTime);
      send();
      await expect.poll(async () => eye(await look(page))).toEqual(inTime);
      await expect.poll(() => pinned(page, NEAR_PUB)).toBe(far);
    });
  }

  test("a pub opened before its painted building has come up is framed by the building when that comes, in place of its pin", async ({ page }) => {
    await openPlace(page, NEAR_PUB);
    const inTime = eye(await look(page));
    const send = await holdBack(page, `**/places-map/local/${NEAR_PUB.id}.webp*`);
    await openReal(page, "/places/loughton/pubs/");
    await goTo(page, NEAR_PUB.page);
    await expect.poll(() => pinned(page, NEAR_PUB)).toBe(true);
    expect(eye(await look(page))).not.toEqual(inTime);
    send();
    await expect.poll(async () => eye(await look(page))).toEqual(inTime);
    await expect.poll(() => pinned(page, NEAR_PUB)).toBe(false);
  });
});

test.describe("Buildings that overlap on a raised town", () => {
  test("a mouse moved from Waltham Abbey's church onto the chapel beside it takes the chapel, and a click opens it @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "a phone has no mouse, and the chapel is about ten pixels high there");
    await openReal(page, "/places/waltham-abbey/");
    const spot = (id) => page.evaluate((wanted) => placesMap3d.map.spots().find((s) => s.id === wanted), id);
    await expect.poll(async () => Boolean((await spot("church-midnight-chapel"))?.shape)).toBe(true);
    const [abbey, chapel] = [await spot("church-waltham-abbey"), await spot("church-midnight-chapel")];
    const over = () => page.evaluate(() => placesMap3d.map.state.over.mark);
    // High on the Abbey church's tower.
    await page.mouse.move(abbey.at[0], abbey.at[1] - 0.8 * (abbey.at[1] - abbey.top[1]));
    await expect.poll(over).toBe("church-waltham-abbey");
    const tall = chapel.at[1] - chapel.top[1];
    // The church has grown under the pointer: a place where the chapel still shows beside it.
    const beside = await page.evaluate(([x, y, high, link]) => {
      for (const up of [0.3, 0.2, 0.5, 0.1, 0.7, 0.9]) for (const side of [-0.6, -0.4, -0.8, 0.6, 0.4, 0.8, 0.2, 1]) {
        const at = [x + side * high, y - up * high];
        if (placesMap3d.map.hit(...at)?.link === link) return at;
      }
      return null;
    }, [...chapel.at, tall, chapel.link]);
    expect(beside, "the chapel shows beside the church").not.toBeNull();
    await page.mouse.move(...beside);
    await expect.poll(over).toBe("church-midnight-chapel");
    // It has grown under the pointer before the button goes down.
    await expect.poll(async () => (await spot("church-midnight-chapel")).pop).toBeGreaterThan(1.3);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(chapel.link));
  });
});

test.describe("The 3D Places map, owner's sizes that come late", () => {
  test("houses and trees make way for pubs that a late data/places-map/buildings.json enlarges, as for one that came in time", async ({ page }) => {
    // Each pub's own sizes, so the main buildings keep theirs.
    const sizes = { zoomedOut: 4, closeUp: 4, pointed: 4 };
    const file = { buildings: ["carpenters-arms", "gardeners-arms", "gunmakers-arms", "hair-of-the-dog", "hollybush-loughton", "plume-of-feathers", "the-foresters-arms", "the-loughton-club", "victoria-tavern"].map((id) => ({ id: `pub-${id}`, sizes })) };
    let send;
    let held = null;
    await page.route("**/places-map/buildings.json", async (route) => { await held; await route.fulfill({ json: file }); });
    const taken = () => page.evaluate(() => { const { homes, trees } = placesMap3d.map.taken("loughton"); return { homes, trees }; });
    await openReal(page, "/places/loughton/");
    const inTime = await taken();
    held = new Promise((done) => { send = done; });
    await openReal(page, "/places/loughton/");
    const usual = await taken();
    send();
    // A pub may be up to 17 m from where its plot was cleared (plots.js), so the two are nearly but not exactly the same.
    for (const what of ["homes", "trees"]) {
      const more = inTime[what] - usual[what];
      expect(more, `more ${what} make way for larger pubs`).toBeGreaterThan(100);
      await expect.poll(async () => Math.abs((await taken())[what] - inTime[what]), what).toBeLessThan(more / 10);
    }
  });

  test("the dot of \"You\" shows from inside a large building, drawn over its walls and roof", async ({ page }) => {
    // The frames on the way there are not looked at, and are most of the test's time when they are drawn in software.
    await page.addInitScript(nothingOnScreen);
    await openMoving(page, "/places/loughton/", { drawn: true });
    // The middle of the largest building that Loughton's file has.
    await page.evaluate(() => { applyLocationFix({ coords: { accuracy: 6, speed: null, latitude: 51.64849, longitude: 0.09081 } }, { preserveSelection: true }); requestDraw(); });
    await film(page, (at) => !at.moving, 200);
    await second(page);
    await putOnScreen(page);
    await page.evaluate(() => placesMap3d.map.choose(null));
    for (let i = 0; i < 3; i += 1) await page.clock.fastForward(17);
    const [x, y, blue] = await page.evaluate(() => {
      const stage = placesMapStage().getBoundingClientRect();
      const [fx, fy] = placesMap3d.map.you().foot;
      return [stage.left + fx, stage.top + fy, getComputedStyle(document.documentElement).getPropertyValue("--you-blue-rgb").match(/\d+/g).map(Number)];
    });
    // Three pixels square: the dot lies flat on the ground, and seen as a phone sees its town it is no deeper than that there.
    const png = (await page.screenshot({ clip: { x: Math.round(x) - 5, y: Math.round(y) - 2, width: 3, height: 3 } })).toString("base64");
    const near = await page.evaluate(async ([data, want]) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const g = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      g.drawImage(picture, 0, 0);
      const bytes = g.getImageData(0, 0, picture.width, picture.height).data;
      let [blue, all] = [0, bytes.length / 4];
      for (let i = 0; i < bytes.length; i += 4) if (want.every((v, k) => Math.abs(bytes[i + k] - v) < 30)) blue += 1;
      return blue / all;
    }, [png, blue]);
    expect(near, "how much of the dot beside its stem is its blue").toBeGreaterThan(0.4);
  });

  test("the double row of trees on Theydon Bois' green stays beside pubs that a late data/places-map/buildings.json makes very large", async ({ page }) => {
    let send;
    const held = new Promise((done) => { send = done; });
    const sizes = { zoomedOut: 5, closeUp: 5, pointed: 5 };
    await page.route("**/places-map/buildings.json", async (route) => { await held; await route.fulfill({ json: { buildings: ["the-bull-cm16", "theydon-oak", "queen-victoria"].map((id) => ({ id: `pub-${id}`, sizes })) } }); });
    await openReal(page, "/places/theydon-bois/");
    const taken = () => page.evaluate(() => placesMap3d.map.taken("theydon-bois").trees);
    // the trees beside the road across the green, in the map's own units
    const row = () => page.evaluate((road) => {
      const [a, b] = road.map(([lon, lat]) => [(lon - 0.035) * Math.cos((51.65 * Math.PI) / 180) * 1000, (51.64 - lat) * 1000]);
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return placesMap3d.map.woods("theydon-bois").filter(({ from: [x, y] }) => {
        const along = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / long;
        return along > 0 && along < long && Math.abs((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / long < 0.2;
      }).length;
    }, [[0.09612, 51.67108], [0.09965, 51.67175]]);
    const [before, usual] = [await row(), await taken()];
    expect(before).toBeGreaterThan(3);
    send();
    await expect.poll(taken).toBeGreaterThan(usual);
    await expect.poll(row).toBe(before);
  });
});

// The page of a place is the 3D map looking at it; the walking chip is what sets off.
test.describe("The 3D Places map, searching and looking at a place", () => {
  const PUB = { page: "/find/gunmakers-arms/", name: "Gunmakers Arms" };
  const HERE = { latitude: 51.647, longitude: 0.056, accuracy: 8 };
  const located = async (context) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(HERE);
  };
  const chip = (page) => page.getByRole("button", { name: /^Start walking there, / });
  const flat = (page) => expect(stage(page)).toHaveAttribute("data-mode", "hidden");
  const looking = (page) => expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 40000 });
  const drawnRoute = (page) => page.evaluate(() => Boolean(selectedCompassTarget()) && selectedRoutePoints(selectedCompassTarget()).length > 1 && !placesMapCovering());
  const search = async (page, words) => {
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").click();
    await expect(page.locator("#mapSearchInput")).toBeFocused();
    await page.keyboard.type(words);
    await expect(page.locator("#mapSearchResults li").first()).toBeVisible();
  };
  const pick = (page, name) => page.locator("#mapSearchResults [data-search-type]", { hasText: name }).first().click();

  for (const [from, path, mode] of [["the whole forest", "/places/", "forest"], ["a raised town", "/places/loughton/", "town"]]) {
    test(`Search from ${from} frames its visible flat result pins and returns to the original map`, async ({ page }) => {
      await open(page, path);
      await expect(stage(page)).toHaveAttribute("data-mode", mode);
      await search(page, "gunmakers");
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      expect(await page.evaluate(() => placesMapCovering())).toBe(false);
      await expect.poll(() => page.evaluate(() => {
        const result = state.searchHighlightResults.find((r) => r.item?.name === "Gunmakers Arms");
        return Boolean(result && activeIconLookup().landmark.has(result.item));
      })).toBe(true);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(path + "$"));
      await expect(stage(page)).toHaveAttribute("data-mode", mode);
    });
  }

  test("a place picked in Search over Places is looked at in 3D, Back restores Search and then the forest @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    await search(page, "gunmakers");
    await pick(page, PUB.name);
    await expect(page).toHaveURL(new RegExp(PUB.page));
    await looking(page);
    await page.goBack();
    await expect(page.locator("#mapSearchInput")).toHaveValue("gunmakers");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.goBack();
    await expectForest(page);
  });

  test("the real Search map keeps a manual pan and restores both Search and the raised town on Back", async ({ page, context, isMobile }) => {
    test.slow();
    await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "0"));
    await located(context);
    await open(page, "/places/loughton/pubs/", { engine: "real", drawn: true });
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 60_000 });
    const stable3d = () => page.waitForFunction(() => placesMap3d.map?.state?.detailed && !placesMap3d.map.state.moving, null, { timeout: 60_000 });
    const view3d = () => page.evaluate(() => placesMap3d.map.snapshotCamera());
    const flatView = () => page.evaluate(() => ({ ...state.viewport }));
    const clearMapPoint = () => page.evaluate(() => {
      const { x, y, width, height } = bestVisibleCanvasRect();
      const d = pixelRatio();
      return { x: (x + width * 0.5) / d, y: (y + height * 0.45) / d };
    });
    const dragClearMap = async () => {
      const rect = await clearMapPoint();
      await page.mouse.move(rect.x, rect.y);
      await page.mouse.down();
      await page.mouse.move(rect.x + 45, rect.y + 15, { steps: 6 });
      await page.mouse.up();
    };
    await stable3d();
    // At a wide desktop's whole-town frame there is no further land to pan onto:
    // first take a genuine closer view, then prove the gesture changed its centre.
    if (!isMobile) {
      const whole = await view3d(), point = await clearMapPoint();
      await page.mouse.move(point.x, point.y);
      await page.mouse.wheel(0, -650);
      await expect.poll(async () => (await view3d()).dist).toBeLessThan(whole.dist * 0.9);
      await stable3d();
    }
    const home = await view3d();
    await dragClearMap();
    await stable3d();
    const origin = await view3d();
    expect(Math.hypot(origin.x - home.x, origin.z - home.z)).toBeGreaterThan(0.1);
    const filters = await page.evaluate(() => [...state.overviewFilters]);

    await search(page, "gunmakers");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.locator("#mapSearchInput").blur();
    await page.waitForFunction(() => {
      const match = state.searchHighlightResults.find((r) => r.item?.name === "Gunmakers Arms");
      if (!match || state.viewportAnimationFrame || searchCameraFitTimer != null) return false;
      const point = worldToScreen(searchResultPoint(match.type, match.item));
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      return activeIconLookup().landmark.has(match.item) && !placesMapCovering() &&
        point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    });
    const fitted = await flatView();
    await dragClearMap();
    await expect.poll(async () => Math.abs((await flatView()).tx - fitted.tx)).toBeGreaterThan(10);
    // A late data/list refresh may change matches, but must not take the camera back.
    await page.evaluate(() => renderSearchResults());
    const explored = await flatView();
    await waitForFrames(page, 30);
    expect(await flatView()).toEqual(explored);
    expect(await page.evaluate(() => searchCameraMoved)).toBe(true);

    await pick(page, PUB.name);
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    // A real in-range tap with the separate 3D-navigation switch off starts ordinary
    // flat directions under #1633's policy; it is no longer a static 3D look.
    await flat(page);
    await expect.poll(() => page.evaluate(() => Boolean(history.state?.ffTapDirections && selectedCompassTarget())), { timeout: 30000 }).toBe(true);
    await page.goBack();
    await expect(page.locator("#mapSearchInput")).toHaveValue("gunmakers");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect.poll(() => page.evaluate(() => history.state?.ffSearchResultsView?.viewport)).toEqual(explored);
    await expect.poll(flatView).toEqual(explored);
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "town", { timeout: 60_000 });
    await expect.poll(async () => {
      const restored = await view3d();
      return Math.max(Math.abs(restored.x - origin.x), Math.abs(restored.z - origin.z),
        Math.abs(restored.dist - origin.dist), Math.abs(restored.yaw - origin.yaw), Math.abs(restored.pitch - origin.pitch));
    }, { timeout: 60_000 }).toBeLessThan(0.2);
    expect(await page.evaluate(() => [...state.overviewFilters])).toEqual(filters);
    expect(await page.evaluate(() => localStorage.getItem("ff-3d-off-v1"))).toBe("0");
  });

  test("Search works without GPS or a connection after its data is loaded, and never calls for 3D", async ({ page, context }) => {
    await open(page, "/nearby");
    await context.setOffline(true);
    try {
      await search(page, "gunmakers");
      await expect(page.locator("#mapSearchResults [data-search-type=landmark]").filter({ hasText: PUB.name })).toBeVisible();
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await expect.poll(() => page.evaluate(() => placesMapCovering())).toBe(false);
      await expect.poll(() => page.evaluate(() => activeIconLookup().landmark.size)).toBeGreaterThan(0);
    } finally { await context.setOffline(false); }
  });

  test("a town picked in Search goes to that town in 3D", async ({ page }) => {
    await open(page, "/places/");
    await search(page, "epping");
    await page.locator('#mapSearchResults [data-search-town="epping"]').click();
    await expectTownPage(page, "epping");
  });

  test("a place opened by its own address is looked at in 3D with no route, the walking chip sets off on the flat map, and Back looks at it again @desktop", async ({ page, context }) => {
    await located(context);
    await open(page, PUB.page);
    await looking(page);
    expect(await page.evaluate(() => placesMapGuides())).toBe(false);
    await expect(page.locator("#recentreMapButton")).toHaveAccessibleName("Show my location");
    await expect(page.locator("#mapModeButton")).toHaveText("2D");
    await chip(page).click();
    await flat(page);
    await expect.poll(() => drawnRoute(page)).toBe(true);
    await page.goBack();
    await looking(page);
    await expect(page).toHaveURL(new RegExp(PUB.page));
    await expect(chip(page)).toBeVisible();
  });

  test("with no shared location the chip that asks for it sets off too", async ({ page, context }) => {
    await open(page, PUB.page);
    await looking(page);
    await located(context);
    await page.locator('#inspectorBody [data-action="walk-from-my-location"]').click();
    await flat(page);
  });

  test("a place opened from outside the app is set off for at once, on the flat map", async ({ page, context }) => {
    await located(context);
    await open(page, "/places/loughton/");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.evaluate((path) => handleOpenPath(path), PUB.page);
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await flat(page);
  });

  test("with 3D view off a place's page is the flat map with its route, and its walking chip is there", async ({ page, context }) => {
    await located(context);
    await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
    await open(page, PUB.page);
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await expect.poll(() => drawnRoute(page)).toBe(true);
    await chip(page).click();
    await expect(page.locator("#inspectorTitle")).toHaveText(PUB.name);
    await page.goBack();
    await expect(page).not.toHaveURL(new RegExp(PUB.page));
  });

  test("a town's own Nearby tab, and the one already open, bring a town zoomed by hand back to all of it", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    for (const times of [1, 2]) {
      await page.evaluate(() => window.__fake3d.host.onAway("loughton"));
      await page.locator('.town-tabs [data-town-tab="nearby"]').click();
      await expect.poll(() => calls(page).then((all) => all.filter((call) => call === "home").length)).toBe(times);
    }
  });

  test("the building of a place that is looked at stands in the middle of the clear part above the panel, and large", async ({ page }) => {
    test.slow();
    await open(page, PUB.page, { engine: "real" });
    await looking(page);
    const framed = () => page.evaluate(`(() => {
      const spot = placesMap3d.map.spots().find((it) => it.link === "${PUB.page}");
      const [, top, , bottom] = (${clearPart})();
      return spot ? { tall: (spot.at[1] - spot.top[1]) / (bottom - top), off: Math.abs((spot.at[1] + spot.top[1]) / 2 - (top + bottom) / 2) / (bottom - top) } : { tall: 0, off: 1 };
    })()`);
    await expect.poll(async () => (await framed()).tall, { timeout: 40000 }).toBeGreaterThan(0.28);
    expect((await framed()).tall).toBeLessThan(0.55);
    await expect.poll(async () => (await framed()).off, { timeout: 40000 }).toBeLessThan(0.12);
  });

  test.describe("snapshots", () => {
    const real = async (page, path, { unseen = false } = {}) => {
      await open(page, path, { engine: "real", drawn: true, unseen });
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    };
    const drawnOut = async (page) => {
      let before = -1;
      await expect.poll(async () => { const was = before; before = await page.evaluate(() => placesMap3d.map.state.frames); return before === was; }, { intervals: [1000], timeout: 40000 }).toBe(true);
    };

    test("snapshot: a place looked at in 3D, with its walking chip", async ({ page, context }) => {
      test.slow();
      await located(context);
      // Nothing is put on the screen while the close view is made: then one frame of where it has come to.
      await real(page, PUB.page, { unseen: true });
      await looking(page);
      await expect(chip(page)).toBeVisible({ timeout: 40000 });
      await drawnOut(page);
      await showNow(page);
      await drawnOut(page);
      await expect(page).toHaveScreenshot("places-3d-place-look.png");
    });

    test("snapshot: Search and its flat results when opened from the 3D forest", async ({ page }) => {
      test.slow();
      await real(page, "/places/");
      await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 40000 });
      await search(page, "gunmakers");
      await page.locator("#mapSearchInput").blur();
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await page.waitForFunction(() => !state.viewportAnimationFrame && state.searchHighlightResults.length > 0);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot("places-3d-search.png");
    });
  });
});

// Setting off from a place that is looked at in 3D: for a link from outside, and from the walking chip.
test.describe("Setting off from the 3D look", () => {
  const NEAR = { latitude: 51.6465, longitude: 0.0555 };
  const looking = (page) => page.evaluate(() => placesMapLooking());
  const picked = (page) => page.evaluate(() => state.selected?.type || null);
  // Picked by hand in the app: looked at.
  const byHand = async (page) => {
    await goTo(page, await page.evaluate(() => placePagePath(placesOf("loughton")[0])));
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    expect(await looking(page)).toBe(true);
  };
  const located = async (page, context, path = "/nearby") => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(NEAR);
    await open(page, path);
    await page.waitForFunction(() => hasRealLocation() && loadedTowns() && state.trees.length);
  };

  for (const [name, path] of [["on Nearby", "/nearby?nearest=1"], ["of a category", "/nearby/pubs/?nearest=1"], ["of a search", "/nearby/search?q=pub&nearest=1"]]) {
    test(`the nearest ${name}, asked for from outside the app, is on the flat map, and a tap by hand afterwards only looks @desktop`, async ({ page, context }) => {
      await located(page, context);
      await page.evaluate((link) => handleOpenPath(link), path);
      await expect.poll(() => picked(page)).not.toBeNull();
      expect(await looking(page)).toBe(false);
      await expect(stage(page)).not.toHaveAttribute("data-mode", "place");
      await byHand(page);
    });
  }

  const TREE = { id: "gla:1", kind: "ordinary", lat: 51.63205, lon: 0.00952, towns: ["chingford"], species: { latin: "Acer campestre", common: "Field Maple" }, attributes: {} };
  // The tree's cell waits until it is let go.
  const heldTree = async (page) => {
    let release;
    const released = new Promise((done) => { release = done; });
    await page.route(/\/data\/town-trees\//, async (route) => {
      if (route.request().url().endsWith("index.json")) {
        return route.fulfill({ json: { schemaVersion: 2, generatedAt: "2026-09-02", attribution: "Fixture", total: 1, counts: { chingford: 1 }, chunks: [{ key: "lat5163_lon0", count: 1, file: "chunk-lat5163_lon0.json" }] } });
      }
      await released;
      return route.fulfill({ json: { trees: [TREE] } });
    });
    return release;
  };
  const LINK = "/nearby#towntree=lat5163_lon0~gla:1";

  test("a town tree asked for from outside the app is on the flat map when its data arrives @desktop", async ({ page, context }) => {
    const release = await heldTree(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(NEAR);
    await open(page, "/nearby");
    await page.evaluate((link) => handleOpenPath(link), LINK);
    release();
    await expect(page.locator("#inspectorTitle")).toHaveText("Field Maple");
    expect(await looking(page)).toBe(false);
    await expect(stage(page)).not.toHaveAttribute("data-mode", "place");
    await byHand(page);
  });

  test("a town tree link dropped by going back to Nearby leaves nothing set off @desktop", async ({ page, context }) => {
    await heldTree(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation(NEAR);
    await open(page, "/nearby");
    await page.evaluate((link) => handleOpenPath(link), LINK);
    await page.locator("#nearbyToggle").click();
    await back(page);
    await expect(page).toHaveURL(/\/nearby$/);
    expect(await page.evaluate(() => Boolean(history.state?.ffWalk))).toBe(false);
    await byHand(page);
  });

  test("with no walking route the chip is a button that opens the place on the flat map @desktop", async ({ page, context }) => {
    // The only road is far from the reader and from the place: there is no route between them.
    await page.route("**/data/local-roads.geojson*", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [{ type: "Feature", properties: { highway: "residential" }, geometry: { type: "LineString", coordinates: [[0.045, 51.69], [0.046, 51.69]] } }] } }));
    await page.route("**/data/local-paths.geojson*", (route) => route.fulfill({ json: { type: "FeatureCollection", features: [] } }));
    await located(page, context);
    await byHand(page);
    const chip = page.getByRole("button", { name: "No walking route. Show on the flat map" });
    await chip.click();
    await expect(stage(page)).not.toHaveAttribute("data-mode", "place");
    expect(await looking(page)).toBe(false);
    // Already there, it is a figure and no longer a button.
    await expect(page.locator("#inspectorBody .walk-chip--no-route")).toHaveText("No walking route");
    await expect(chip).toHaveCount(0);
  });

  // The browser's answer to the chip's own request.
  const answer = (page, coords) => page.evaluate((at) => {
    navigator.geolocation.getCurrentPosition = (found, failed) => setTimeout(() => (at ? found({ timestamp: Date.now(), coords: { accuracy: 5, ...at } }) : failed({ code: 1 })), 0);
    navigator.geolocation.watchPosition = () => 1;
  }, coords);
  for (const [name, coords, setsOff] of [["refused", null, false], ["answered from too far away", { latitude: 51.5074, longitude: -0.1278 }, false], ["answered from nearby", NEAR, true]]) {
    test(`"Use my location" ${name} ${setsOff ? "sets off on the flat map" : "keeps the 3D look"} @desktop`, async ({ page }) => {
      await open(page, "/nearby");
      await byHand(page);
      await answer(page, coords);
      await page.getByRole("button", { name: "Use my location" }).filter({ visible: true }).first().click();
      await page.waitForFunction(() => !locationRequestPending);
      await waitForUiToSettle(page);
      expect(await looking(page)).toBe(!setsOff);
      await expect.poll(async () => (await stage(page).getAttribute("data-mode")) === "place").toBe(!setsOff);
    });
  }
});

test.describe("The 3D Places map, the front of an open building", () => {
  test("trees and houses before an open building sink while its place is open, and come back when it closes", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    const before = () => page.evaluate(() => placesMap3d.map.taken("loughton")?.before);
    await expect.poll(before).toBe(0);
    await goTo(page, "/find/st-mary-the-virgin-ig10/");
    await expect(stage(page)).toHaveAttribute("data-mode", "place");
    await expect.poll(before).toBeGreaterThan(0);
    await goTo(page, "/places/loughton/");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await expect.poll(before).toBe(0);
  });
});

// A station's building stands beside its line, not on its pin: opening its place frames the building as it is drawn.
test("opening a station's place puts its building in the middle of the clear part of the map", async ({ page }) => {
  await open(page, "/nearby#place=id:node/6353329614", { engine: "real" });
  await mapThere(page);
  await expect.poll(() => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "station-loughton")?.seen), { timeout: 60000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const { width, height } = placesMapStage().getBoundingClientRect();
    const { left, right, top, bottom } = placesMap3d.insets;
    const { at, top: roof } = placesMap3d.map.spots().find((spot) => spot.id === "station-loughton");
    const middle = [left + (width - left - right) / 2, top + (height - top - bottom) / 2];
    /* how far the middle of the building is from the middle of the clear part, as a share of that part */
    return Math.max(Math.abs(at[0] - middle[0]) / (width - left - right), Math.abs((at[1] + roof[1]) / 2 - middle[1]) / (height - top - bottom));
  }), { timeout: 30000 }).toBeLessThan(0.12);
});

// On from one town to the next (places-map/src/next.js): the neighbour's name stands just off the raised town's land and is a button.
test.describe("The 3D Places map's way on to the next town", () => {
  test.use({ deviceScaleFactor: 1 });

  const markers = (page) => page.locator(".places-next-town.is-there");
  const offered = (page) => markers(page).evaluateAll((all) => all.map((el) => el.dataset.town).sort());
  // Each marker's box on the stage, and the raised town's land, its rim of points on the screen.
  const laid = (page) => page.evaluate(() => {
    const stage = placesMapStage().getBoundingClientRect();
    const boxes = [...document.querySelectorAll(".places-next-town.is-there")].map((el) => {
      const r = el.getBoundingClientRect();
      return [r.left - stage.left, r.top - stage.top, r.right - stage.left, r.bottom - stage.top];
    });
    return { boxes, land: placesMap3d.map.state.land[0] };
  });

  test("off a raised town stand the names of its neighbours, on no land and no panel, and pressing one goes there in one move, with Back to where the reader was @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the wide-screen neighbour layout; mobile edge navigation is exercised separately");
    await openReal(page, "/places/loughton/");
    await expect(markers(page).first()).toBeVisible();
    const { boxes, land } = await laid(page);
    const [left, top, right, bottom] = await page.evaluate(`(${clearPart})()`);
    for (const [i, box] of boxes.entries()) {
      // Beside a wide map there is room off the land for all of them.
      if (!test.info().project.use.isMobile) expect(within([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], land)).toBe(false);
      expect(box[0]).toBeGreaterThanOrEqual(left);
      expect(box[1]).toBeGreaterThanOrEqual(top);
      expect(box[2]).toBeLessThanOrEqual(right);
      expect(box[3]).toBeLessThanOrEqual(bottom);
      for (const other of boxes.slice(i + 1)) expect(box[0] < other[2] && other[0] < box[2] && box[1] < other[3] && other[1] < box[3]).toBe(false);
    }
    const first = markers(page).first();
    const slug = await first.getAttribute("data-town");
    const name = await townName(page, slug);
    await expect(first).toHaveAccessibleName(`Go to ${name}`);
    // Every mode of the stage, and the most towns ever seen at once, on the way.
    await page.evaluate(() => {
      window.__way = { modes: new Set(), towns: 0 };
      const watch = () => {
        window.__way.modes.add(placesMapStage().dataset.mode);
        window.__way.towns = Math.max(window.__way.towns, placesMap3d.map.state.towns.filter((town) => town.there > 0).length);
        requestAnimationFrame(watch);
      };
      watch();
    });
    await first.click();
    await expect(page).toHaveURL(new RegExp(`/places/${slug}/$`));
    await settled(page, `/places/${slug}/`);
    await expect(page.locator("#inspectorTitle")).toHaveText(name);
    await expect(page.locator("#inspectorTitle")).not.toBeFocused();
    const way = await page.evaluate(() => ({ modes: [...window.__way.modes], towns: window.__way.towns }));
    expect(way.modes).toEqual(["town"]);
    expect(way.towns).toBeLessThanOrEqual(2);
    // The way back is there from the town that was come to.
    await expect.poll(() => offered(page)).toContain("loughton");
    await page.goBack();
    await expectTownPage(page, "loughton");
  });

  test("the keyboard comes to a neighbour's name, 44px high at least, and Enter goes there, on the same tab @desktop", async ({ page, isMobile }) => {
    // On a phone a town with its pins leaves no room beside its land until the reader has moved about.
    const tab = isMobile ? "" : "nearby/";
    await openReal(page, `/places/loughton/${tab}`);
    if (isMobile) await panToTownEdge(page, "theydon-bois");
    const first = markers(page).first();
    await expect(first).toBeVisible();
    const slug = await first.getAttribute("data-town");
    expect((await first.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await first.focus();
    await expect(first).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/places/${slug}/${tab}$`));
    await settled(page, `/places/${slug}/`);
    // The name has gone with its town: the keyboard is on the heading of the town it led to.
    await expect(page.locator("#inspectorTitle")).toBeFocused();
  });

  const zoom = async (page, by) => {
    const box = await stage(page).boundingBox();
    await page.mouse.move(box.x + box.width * (by.isMobile ? 0.5 : 0.3), box.y + (by.isMobile ? 120 : box.height / 2));
    await page.mouse.wheel(0, by.delta);
    await settled(page, "/places/loughton/");
  };

  test("from close to the names go, and back out they come again @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the wide-screen zoom threshold");
    await openReal(page, "/places/loughton/");
    await expect(markers(page).first()).toBeVisible();
    await zoom(page, { isMobile, delta: -900 });
    await expect.poll(() => offered(page)).toEqual([]);
    await zoom(page, { isMobile, delta: 900 });
    await expect.poll(async () => (await offered(page)).length).toBe(4);
  });

  test("a wheel over a neighbour's name, on a map at rest, brings the map nearer under it, and it comes to rest again @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the mouse");
    await openReal(page, "/places/loughton/");
    // The mouse is on the name before the map is at rest: what wheels after that is the only thing that happens.
    await markers(page).first().hover();
    await settled(page, "/places/loughton/");
    await unchanged(page, "frames");
    const seen = () => page.evaluate(() => {
      const [xs, ys] = [0, 1].map((v) => placesMap3d.map.state.land[0].map((at) => at[v]));
      return { wide: Math.max(...xs) - Math.min(...xs), frames: placesMap3d.map.state.frames };
    });
    const before = await seen();
    await page.mouse.wheel(0, -200);
    await expect.poll(async () => (await seen()).wide, "the town is drawn larger").toBeGreaterThan(before.wide * 1.1);
    expect((await seen()).frames).toBeGreaterThan(before.frames);
    await settled(page, "/places/loughton/");
  });

  // The Trees tile, and then all of it at rest with the trees' groups painted and the names placed by them.
  const treesRaised = async (page) => {
    await openReal(page, "/places/loughton/");
    await page.locator('#inspectorBody a[data-town-chip="trees"]').evaluate((link) => link.click());
    await expect.poll(async () => (await pinsOf(page)).filter((pin) => pin.count > 1).length).toBeGreaterThan(0);
    await page.waitForFunction(() => { const { map } = placesMap3d; return map.state.up === "loughton" && !map.state.moving && !state.viewportAnimationTo; });
    await expect(markers(page).first()).toBeVisible();
    await waitForUiToSettle(page);
  };

  test("no neighbour's name lies on a group of pins, or within a finger's room of its face @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the wide-screen layout; mobile pin priority is exercised separately");
    await treesRaised(page);
    const under = () => page.evaluate((groups) => groups.filter(({ face: [x, y] }) => [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].some(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest(".places-next-town"))).map((pin) => pin.count), all);
    let all;
    await expect.poll(async () => {
      all = (await pinsOf(page)).filter((pin) => pin.seen && pin.count > 1);
      return under();
    }).toEqual([]);
    // A painted name has transparent shadow padding outside the hit rectangle the seat
    // solver reserved. Even when a particular layout leaves more room between pins, that
    // padding must never steal a neighbouring pin's tap.
    const shadow = await markers(page).evaluateAll((labels) => {
      const blocked = [];
      let tested = 0;
      for (const label of labels) {
        const b = label.getBoundingClientRect();
        const f = label.querySelector(".places-next-face").getBoundingClientRect();
        for (const x of [Math.min(b.left - 1, (b.left + f.left) / 2), Math.max(b.right + 1, (b.right + f.right) / 2)]) {
          if (x < 0 || x >= innerWidth || x <= f.left || x >= f.right) continue;
          tested++;
          if (document.elementFromPoint(x, b.top + b.height / 2)?.closest(".places-next-town") === label) blocked.push(label.dataset.town);
        }
      }
      return { tested, blocked };
    });
    expect(shadow.tested).toBeGreaterThan(0);
    expect(shadow.blocked).toEqual([]);
  });

  test("on a wide map each neighbour's name in a town full of pins takes the tap @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "on a phone the pins take priority instead");
    await openReal(page, "/places/loughton/nearby/");
    await expect.poll(async () => (await pinsOf(page)).length).toBeGreaterThan(8);
    await expect(markers(page).first()).toBeVisible();
    await waitForUiToSettle(page);
    // The pins' canvas takes no pointer: given one for a moment, what is found at a point is what is painted on top there.
    const under = () => markers(page).evaluateAll((all) => {
      const canvas = document.getElementById("overlayCanvas");
      canvas.style.pointerEvents = "auto";
      const hidden = all.flatMap((el) => {
        const r = el.getBoundingClientRect();
        return [0.15, 0.5, 0.85].filter((part) => !el.contains(document.elementFromPoint(r.x + r.width * part, r.y + r.height / 2))).map((part) => `${el.dataset.town} at ${part}`);
      });
      canvas.style.pointerEvents = "";
      return hidden;
    });
    expect(await under()).toEqual([]);
    const name = markers(page).first();
    const town = await name.getAttribute("data-town");
    const box = await name.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await expect(page).toHaveURL(new RegExp(`/places/${town}/`));
  });

  test("a neighbour's name stays where it is while the reader moves the map about @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the wide-screen seat-holding policy");
    await treesRaised(page);
    const where = () => markers(page).evaluateAll((all) => Object.fromEntries(all.map((el) => [el.dataset.town, el.style.transform])));
    const touch = isMobile ? await page.context().newCDPSession(page) : null;
    const [x, y] = isMobile ? [200, 200] : [500, 400];
    const to = (type, dx, dy) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: x + dx, y: y + dy, id: 0 }] });
    const was = await where();
    if (touch) await to("touchStart", 0, 0);
    else { await page.mouse.move(x, y); await page.mouse.down(); }
    for (let i = 1; i <= 20; i += 1) {
      if (touch) await to("touchMove", -5 * i, 3 * i);
      else await page.mouse.move(x - 5 * i, y + 3 * i);
      await waitForFrames(page, 1);
      expect(await where(), `after ${i} moves`).toEqual(was);
    }
  });

  test("a drag with the mouse that begins at the edge of a neighbour's name moves the map and goes nowhere @desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "the mouse");
    await openReal(page, "/places/loughton/");
    await expect(markers(page).first()).toBeVisible();
    await settled(page, "/places/loughton/");
    const middle = () => page.evaluate(() => {
      const land = placesMap3d.map.state.land[0];
      return land.reduce((sum, at) => sum + at[0], 0) / land.length;
    });
    const before = await middle();
    const box = await markers(page).first().boundingBox();
    // Just inside its left edge, and off it at the first move.
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 118, box.y + box.height / 2, { steps: 3 });
    // While it is held: all of a town is where it rests, so it gives way only part of the way and goes back when let go.
    await expect.poll(async () => before - (await middle()), "the town goes with the mouse").toBeGreaterThan(40);
    await page.mouse.up();
    await expect.poll(async () => Math.abs(before - (await middle())), "and goes back to where it rests").toBeLessThan(2);
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
  });

  // Which of the neighbours' buttons is not wholly in the clear part of the map, under 44px, over another or cannot be pressed.
  const astray = (page) => page.evaluate(`(() => {
    const [left, top, right, bottom] = (${clearPart})();
    const stage = placesMapStage().getBoundingClientRect();
    const all = [...document.querySelectorAll(".places-next-town.is-there")];
    const boxes = all.map((el) => el.getBoundingClientRect());
    if (all.length > 1) return ["more than one mobile edge hint"];
    return all.filter((el, i) => {
      const r = boxes[i];
      return !el.classList.contains("is-there") || r.height < 44 || r.left - stage.x < left - 1 || r.top - stage.y < top - 1
        || r.right - stage.x > right + 1 || r.bottom - stage.y > bottom + 1
        || boxes.some((o, k) => k !== i && r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom)
        || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }).map((el) => el.dataset.town);
  })()`);

  test("on a phone, opened with pubs, Back to the town leaves a clear map too", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone's layout");
    await openReal(page, "/places/loughton/nearby/?show=pubs");
    const middle = () => page.evaluate(`(() => {
      const [left, top, right, bottom] = (${clearPart})();
      const stage = placesMapStage().getBoundingClientRect();
      const [w, h] = [(right - left) / 3, (bottom - top) / 3];
      return [...document.querySelectorAll(".places-next-town.is-there")].filter((el) => {
        const r = el.getBoundingClientRect();
        const [x, y] = [r.x + r.width / 2 - stage.x - left, r.y + r.height / 2 - stage.y - top];
        return x > w && x < 2 * w && y > h && y < 2 * h;
      }).map((el) => el.dataset.town);
    })()`);
    await expect.poll(middle).toEqual([]);
    const back = page.getByRole("button", { name: "Back to Loughton" });
    await expect(back).toBeVisible();
    await expect.poll(() => offered(page)).toEqual([]);
    await back.click();
    await expect.poll(() => offered(page), { timeout: 20000 }).toEqual([]);
    expect(await middle()).toEqual([]);
  });

  test("on a phone every town starts uncluttered and can be explored without changing its page", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone's layout");
    test.setTimeout(420000);
    await openReal(page, "/places/loughton/");
    const towns = ["loughton", "buckhurst-hill", "chingford", "epping", "high-beach", "leyton", "leytonstone", "theydon-bois", "waltham-abbey", "walthamstow", "wanstead", "woodford"];
    const wrong = {};
    for (const slug of towns) {
      if (slug !== "loughton") await page.evaluate((path) => navigateInApp(path), `/places/${slug}/`);
      await settled(page, `/places/${slug}/`);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.up)).toBe(slug);
      await expect.soft.poll(() => offered(page), { message: slug }).toEqual([]);
      await expect.soft.poll(() => astray(page), { message: slug }).toEqual([]);
      const box = await stage(page).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + 110);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 90, box.y + 160, { steps: 6 });
      await page.mouse.up();
      await settled(page, `/places/${slug}/`);
      wrong[slug] = await astray(page);
    }
    expect(wrong).toEqual(Object.fromEntries(towns.map((slug) => [slug, []])));
  });

  test("on a phone the direction of a real finger pan reveals just its neighbour; Back to town clears it, and a deliberate tap goes there", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone's layout");
    test.setTimeout(150000);
    await openReal(page, "/places/loughton/");
    await expect.poll(() => offered(page)).toEqual([]);
    // Zoom on the clear centre (not a spatial pan) and return, neither of which should offer a town.
    await zoom(page, { isMobile, delta: -200 });
    await expect.poll(() => offered(page)).toEqual([]);
    await page.getByRole("button", { name: "Back to Loughton" }).click();
    await settled(page, "/places/loughton/");
    await panToTownEdge(page, "theydon-bois");
    expect(await astray(page)).toEqual([]);
    await page.getByRole("button", { name: "Back to Loughton" }).click();
    await settled(page, "/places/loughton/");
    await expect.poll(() => offered(page)).toEqual([]);
    await panToTownEdge(page, "buckhurst-hill");
    expect(await astray(page)).toEqual([]);
    await markers(page).first().tap();
    await expect(page).toHaveURL(/\/places\/buckhurst-hill\/$/);
    await settled(page, "/places/buckhurst-hill/");
    await expect.poll(() => offered(page)).toEqual([]);
    await page.goBack();
    await expectTownPage(page, "loughton");
    await expect.poll(() => offered(page)).toEqual([]);
  });

  test("on a phone with Nature selected, actual pins have tap priority before and after an edge pan", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the phone's layout");
    test.setTimeout(120000);
    await openReal(page, "/places/loughton/");
    await page.locator('#inspectorBody a[data-town-chip="trees"]').evaluate((link) => link.click());
    await expect.poll(async () => (await pinsOf(page)).filter((pin) => pin.count > 1).length).toBeGreaterThan(0);
    await page.waitForFunction(() => !placesMap3d.map.state.moving && !state.viewportAnimationTo);
    await expect.poll(() => offered(page)).toEqual([]);
    const blocked = () => page.evaluate(() => {
      const over = els.overlayCanvas;
      const old = over.style.pointerEvents;
      over.style.pointerEvents = "auto";
      const boxes = placesMapPinBoxes();
      const result = boxes.flatMap(({ x, y, w, h }) => {
        const [cx, cy] = [x + w / 2, y + h / 2];
        return [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].some(([dx, dy]) => document.elementFromPoint(cx + dx, cy + dy)?.closest(".places-next-town")) ? [[cx, cy]] : [];
      });
      over.style.pointerEvents = old;
      return result;
    });
    expect(await blocked()).toEqual([]);
    await panToTownEdge(page, "theydon-bois", { requireHint: false });
    await expect.poll(() => (pinsOf(page)).then((all) => all.filter((pin) => pin.seen).length)).toBeGreaterThan(0);
    expect(await blocked()).toEqual([]);
    expect(await astray(page)).toEqual([]);
  });
});

// A bus tapped in a station's board: the map goes to the bus itself, wherever it is (js/places-map.js, placesMapSeeBus).
test.describe("A bus tapped in a station's departures board", () => {
  const STATION = "/nearby#place=id:node/6353329614";
  const row = (lineId, vehicleId, direction) => ({ mode: "bus", line: lineId, lineId, vehicleId, direction, minutesAway: 10, due: false });
  // Where TfL says a bus's next stop is: in Epping, a town away from the station.
  const EPPING = { lon: 0.1112, lat: 51.6985 };
  async function board(page, { stopPoint = EPPING, flat = false } = {}) {
    await page.addInitScript(() => { window.__ffLiveBusesOn = true; });
    await page.addInitScript(fastConnection);
    const headers = { "access-control-allow-origin": "*" };
    await page.route("**/.netlify/functions/transport-departures?**", (route) => route.fulfill({ json: { departures: [row("20", "LX1", "Debden"), row("66", "ZZ9", "Romford")] } }));
    await page.route("https://api.tfl.gov.uk/**", (route) => {
      const url = route.request().url();
      if (url.includes("/StopPoint/")) return route.fulfill({ headers, json: stopPoint });
      const line = url.includes("ZZ9") ? ["ZZ9", "66"] : ["LX1", "20"];
      return route.fulfill({ headers, json: tflArrivals(...line, BUS_20, { destinationName: "Debden" }) });
    });
    await open(page, STATION, { engine: "real", motion: true });
    if (!flat) await expect(stage(page)).toHaveAttribute("data-mode", /^place/, { timeout: 30000 });
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
  }
  const tap = (page, line) => page.locator(`#inspectorBody .station-card button[data-line="${line}"]`).click();
  const panel = (page) => page.locator(".transit-screen");

  test("goes to the town the bus is in, with the bus's panel open, and Back returns to the station @desktop", async ({ page }) => {
    await board(page);
    await tap(page, "20");
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 20");
    await expect(page).toHaveURL(/\/places\/epping\//);
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await panel(page).getByRole("button", { name: "Back" }).click();
    await expect(page.locator("#inspectorBody .station-card")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  });

  test("a bus of a route the map does not draw has its next stop shown, and is said not to be drawn @desktop", async ({ page }) => {
    await board(page);
    await tap(page, "66");
    await expect(page).toHaveURL(/\/places\/epping\//);
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 66");
    await expect(panel(page)).toContainText("This route is not drawn on the map. The marker is at Goldingham Avenue, the next stop this bus is due at.");
    await expect(panel(page)).toContainText("Colebrook Lane");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    // The marked stop comes to the middle of what is clear of the panel.
    const off = () => page.evaluate(({ lon, lat }) => {
      const at = placesMap3d.map.place(lon, lat);
      const { width, height } = placesMapStage().getBoundingClientRect();
      const { left, top, right, bottom } = placesMap3d.insets;
      return at ? Math.hypot((at[0] - (left + width - right) / 2) / width, (at[1] - (top + height - bottom) / 2) / height) : 9;
    }, EPPING);
    await expect.poll(off).toBeLessThan(0.3);
    await page.goBack();
    await expect(page.locator("#inspectorBody .station-card")).toBeVisible();
  });

  test("a bus of a route the map does not draw keeps live times and its next stop while its panel is open @desktop", async ({ page }) => {
    const NOW = "2026-06-13T11:00:00Z";
    await page.clock.install({ time: new Date(NOW) });
    await board(page);
    let answered = 0;
    let next = "Goldingham Avenue";
    await page.route(/api\.tfl\.gov\.uk\/Vehicle\//, (route) => {
      answered += 1;
      const at = Date.parse(NOW) + answered * 60000;
      return route.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "date", date: new Date(at).toUTCString() }, json: [{
        vehicleId: "ZZ9", lineId: "66", naptanId: next === "Goldingham Avenue" ? "A" : "B", stationName: next, timeToStation: 600, timestamp: new Date(at).toISOString(), destinationName: "Romford",
      }] });
    });
    await tap(page, "66");
    await expect(panel(page)).toContainText("The marker is at Goldingham Avenue");
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    next = "Church Hill";
    await page.clock.fastForward(61000);
    await expect(panel(page)).toContainText("The marker is at Church Hill");
    await page.clock.fastForward(61000);
    await page.clock.fastForward(61000);
    await expect(panel(page)).toContainText("Church Hill");
    await expect(panel(page)).not.toContainText("Live times are not available right now.");
    await panel(page).getByRole("button", { name: "Back" }).click();
    const then = answered;
    await page.clock.fastForward(180000);
    expect(answered).toBe(then);
  });

  test("snapshot: the panel of a bus on a route the map does not draw", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-06-13T11:00:00Z") });
    await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
    await board(page, { flat: true });
    await page.route(/api\.tfl\.gov\.uk\/Vehicle\//, (route) => route.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "date", date: "Sat, 13 Jun 2026 11:00:00 GMT" }, json: tflArrivals("ZZ9", "66", BUS_20, { destinationName: "Romford", timestamp: "2026-06-13T11:00:00Z" }) }));
    await tap(page, "66");
    await expect(panel(page)).toContainText("The marker is at Goldingham Avenue");
    await waitForUiToSettle(page);
    await expect(panel(page)).toHaveScreenshot("bus-panel-route-not-drawn.png");
  });

  test("with 3D off a tapped bus keeps its panel, and nothing waits for a 3D map @desktop", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
    await board(page, { flat: true });
    await tap(page, "66");
    await expect(page).toHaveURL(/\/places\/epping\//);
    await expect(panel(page)).toContainText("The marker is at Goldingham Avenue");
    // Another screen, by the app's own navigation: the panel goes with it at once, not after a wait for the map.
    await page.evaluate(() => navigateInApp("/nearby/search"));
    await expect(panel(page)).toHaveCount(0, { timeout: 3000 });
  });

  test("a bus between towns shows the whole forest @desktop", async ({ page }) => {
    await board(page, { stopPoint: { lon: 0.12, lat: 51.55 } });
    await tap(page, "66");
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(panel(page).locator(".transit-title")).toHaveText("Bus 66");
  });
});

// A tree is somewhere to walk to: tapping one leaves the 3D town for the flat map and sets off (js/nav.js, prepareTappedPlaceNavigation).
test.describe("A tree tapped from a raised town", () => {
  const tapRow = (page) => page.locator('#inspector [data-overview-type="tree"]').first().evaluate((button) => button.click());
  const onFlatMap = (page) => expect(stage(page)).toHaveAttribute("data-mode", "hidden", { timeout: 20000 });
  const following = (page) => page.evaluate(() => selectedNavigationHeadingUpActive() || canGuideToPlaces() && state.selected?.type === "tree");
  async function townTrees(page, context, at) {
    if (at) {
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation(at);
      await page.addInitScript(() => localStorage.setItem("ff-location-choice", "granted"));
    }
    await openReal(page, "/places/loughton/nearby/");
    await page.evaluate(() => openTownChip(townTabPathFor("loughton", "nearby"), "trees"));
    await expect(page.locator('#inspector [data-overview-type="tree"]').first()).toBeAttached();
  }

  test("goes to the flat map and is set off for, and Back is the 3D town @desktop", async ({ page, context }) => {
    await townTrees(page, context, { latitude: 51.6417, longitude: 0.0555 });
    await page.evaluate(() => { window.__setOff = 0; const run = prepareTappedPlaceNavigation; prepareTappedPlaceNavigation = () => { const setOff = run(); if (setOff) window.__setOff += 1; return setOff; }; });
    await tapRow(page);
    await onFlatMap(page);
    await expect(page).toHaveURL(/tree=/);
    expect(await page.evaluate(() => window.__setOff)).toBe(1);
    await page.goBack();
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
  });

  test("from too far to walk it is on the flat map and nothing sets off @desktop", async ({ page, context }) => {
    await townTrees(page, context, { latitude: 51.5074, longitude: -0.1278 });
    await page.evaluate(() => { window.__setOff = 0; const run = prepareTappedPlaceNavigation; prepareTappedPlaceNavigation = () => { const setOff = run(); if (setOff) window.__setOff += 1; return setOff; }; });
    await tapRow(page);
    await onFlatMap(page);
    await expect(page.locator("#inspector .walk-chip--far")).toBeVisible();
    expect(await page.evaluate(() => window.__setOff)).toBe(0);
  });
});

// Over the forest it is seen from above, where its roofs are most of it.
test("Bancroft's School reads as red brick from above, not as a dark square @desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "the same faces and sheet on both");
  await openReal(page, "/places/", { drawn: true });
  const spot = () => page.evaluate(() => placesMap3d.map.spots().find((s) => s.id === "historic-bancrofts-school").at);
  for (let i = 0; i < 4; i += 1) {
    await page.mouse.move(...(await spot()));
    await page.mouse.wheel(0, -500);
    await settled(page, "/places/");
  }
  await expect.poll(async () => {
    const [x, y] = await spot();
    const shot = await page.screenshot({ clip: { x: x - 80, y: y - 80, width: 160, height: 120 } });
    return page.evaluate(async (base64) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
      canvas.drawImage(image, 0, 0);
      const { data } = canvas.getImageData(0, 0, image.width, image.height);
      let brick = 0, dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = data.slice(i, i + 3);
        if (r > 130 && r > g * 1.4 && r > b * 1.6) brick += 1;
        if (r < 100 && g < 80 && b < 80 && r >= g) dark += 1;
      }
      return brick / Math.max(1, dark);
    }, shot.toString("base64"));
  }, { timeout: 30000 }).toBeGreaterThan(2);
});

test.describe("Distant landmark painting delivery", () => {
  test("the whole forest requests the lower picture first without also asking for its original", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => { if (/\/data\/places-map\/(?:far\/)?church-epping\.webp/.test(r.url())) asked.push(new URL(r.url()).pathname); });
    await openReal(page, "/places/");
    await expect.poll(() => asked.some((url) => url.endsWith("/far/church-epping.webp"))).toBe(true);
    expect(asked.every((url) => url.includes("/far/"))).toBe(true);
    const church = () => page.evaluate(() => { const mark = placesMap3d.map.spots().find((m) => m.id === "church-epping"); return mark?.seen ? mark.pop : 0; });
    await expect.poll(church).toBeGreaterThan(0.95);
  });

  test("a missing lower picture falls back to the unchanged original instead of leaving a hole", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => { if (/\/data\/places-map\/(?:far\/)?church-epping\.webp/.test(r.url())) asked.push(new URL(r.url()).pathname); });
    await page.route("**/data/places-map/far/church-epping.webp*", (route) => route.abort());
    await openReal(page, "/places/");
    await expect.poll(() => asked.some((url) => url.endsWith("/places-map/church-epping.webp"))).toBe(true);
    const church = () => page.evaluate(() => { const mark = placesMap3d.map.spots().find((m) => m.id === "church-epping"); return mark?.seen ? mark.pop : 0; });
    await expect.poll(church).toBeGreaterThan(0.95);
  });
});
