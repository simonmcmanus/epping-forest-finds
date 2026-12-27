// @ts-check
// The 3D Places map (js/places-map.js with js/places-map-3d.js): on /places/ its towns spring up out of flat land, a tap raises a town by itself, the
// town's own map views fall out of it into the 2D map, and wherever it cannot run the 2D towns map is the map. Headless
// Chromium draws in software, which gets the 2D map, so these set window.__placesMap3dForce. The journeys use a stand-in
// engine (what the app shows and asks of it); the snapshots use the real one.
const fs = require("fs");
const path = require("path");
const webpSize = require("../../scripts/lib/webp-size.js");
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw } = require("./helpers");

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
    place: () => [180, 160], cow: () => null, nearer: () => false, hop() {},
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

// A browser that says its connection is slow.
const slowConnection = () => { Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, effectiveType: "3g", addEventListener: () => {} }) }); };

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
async function open(page, path, { engine = "fake", force = true, motion = false, hold = false, until = "load", drawn = false, asks = false } = {}) {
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
  await page.goto(path, { waitUntil: until });
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  // The places with a page of their own that stand on a town's land.
  await page.evaluate(() => { window.placesOf = (slug) => state.landmarks.filter((place) => place.findSlug && townForPoint(loadedTowns(), place.longitude, place.latitude)?.slug === slug); });
  // The first-visit cards float over the map; these journeys are about the map under them.
  if (!asks) await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
}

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
const tab = (page, name) => page.getByRole("tab", { name }).or(page.getByRole("link", { name, exact: true })).first();
// The list of places, up from a phone's peek if that is where it is.
async function placesList(page) {
  if (await page.locator("#inspector.minimized").count()) await page.locator("#inspectorDragHandle").click();
  await expect(page.locator("[data-forest-panel]")).toBeVisible();
}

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

  test("a town page loaded directly comes up in 3D, stays as it is behind Search and Settings, and gives way to its walks @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    expect(await calls(page)).toEqual(["enter:loughton"]);
    for (const toggle of ["#searchToggle", "#settingsToggle"]) {
      await page.locator(toggle).click();
      await expect(page.locator("#inspectorTitle")).not.toHaveText("Loughton");
      // Neither has anything of its own on the map: the town is there behind it, and nothing is asked of it, there or on the way back.
      await waitForFrames(page, 3);
      await expect(stage(page)).toHaveAttribute("data-mode", "town");
      await expect(stage(page)).toBeVisible();
      await page.goBack();
      await expectTownPage(page, "loughton");
      expect(await calls(page)).toEqual(["enter:loughton"]);
    }
    await tab(page, "Walks").click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\//);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await expect(stage(page)).toBeHidden();
    expect(await calls(page)).toEqual(["enter:loughton", "drop:"]);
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
      await page.evaluate(() => window.__fake3d.finish());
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
    await page.locator("#settingsMap3dToggle").uncheck();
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

// A phone's sheet on /places/: down to one line wherever the 3D map is going to be used.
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
    return Math.round((height / els.inspector.offsetParent.getBoundingClientRect().height) * 100);
  });
  const PEEK = 15;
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
    test(`it opens at its usual height where ${why}`, async ({ page }) => {
      if (prepare) await page.addInitScript(prepare);
      await open(page, "/places/", options);
      await expect(page.locator("[data-forest-panel]")).toBeVisible();
      expect(await sheet(page)).toBeGreaterThan(HALF - 5);
    });
  }

  test("the list comes up by a pull, a tap, the Explore button and the keyboard, and goes back down", async ({ page }) => {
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
    await page.locator("#nearbyToggle").click();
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

  test("a town opens at the usual height, and Places comes back from it as it was left", async ({ page }) => {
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
    await expect.poll(() => sheet(page)).toBe(pulled);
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

// How many towns the app has, all of them with land.
const TOWNS = 12;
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

async function openReal(page, path, { drawn = false, asks = false } = {}) {
  await open(page, path, { engine: "real", drawn, asks });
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
      if (await page.evaluate(() => placesMap3d.map.state.over.mark) === id) return page.mouse.click(x, y);
    }
  }
  throw new Error(`nothing of ${id} can be clicked`);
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

// One pixel to a CSS pixel here and wherever what is looked at is a place, a size or an address: the app's own 2D map is painted in software too. The
// snapshots, day and night and the sharp displays have the device's own.
test.describe("The 3D Places map, real engine", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  test.use({ deviceScaleFactor: 1 });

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
      inside(land, isMobile ? 0.12 : 0, "land");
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

  test("where the land of a raised town cuts a line it is whole up to the edge and gone just past it @desktop", async ({ page }) => {
    await seeAllRound(page);
    await openReal(page, "/places/epping/", { drawn: true });
    // At Epping's own station, where the line begins, it stops as it is: it leaves the land once.
    for (const [slug, cuts] of [["epping", 1], ["theydon-bois", 2]]) {
      if (slug !== "epping") await chooseReal(page, slug);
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

  test("a town that is opened gets its own streets and houses, and its landmarks stand among them at half their height or so @desktop", async ({ page, isMobile }) => {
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
    expect(now).toBeGreaterThan(0.2);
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

  test("a town whose streets cannot be fetched opens as it is seen from far off, and its buildings still open their pages", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/places-map/towns/*.bin", (route) => route.abort());
    await openReal(page, "/places/loughton/");
    expect(await page.evaluate(() => placesMap3d.map.state.streets)).toEqual([]);
    const { at, top, link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall"));
    await page.mouse.click((at[0] + top[0]) / 2, (at[1] + top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(link));
    expect(errors).toEqual([]);
  });

  test("in a raised town its trees and its buildings open their pages, and its open ground does nothing @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    const point = (kind) => page.evaluate(`(() => {
      const [left, top, right, bottom] = (${clearPart})();
      for (let y = top; y < bottom; y += 7) for (let x = left; x < right; x += 7) {
        // All round it too, so that a tap is not on an edge.
        if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([dx, dy]) => (placesMap3d.map.hit(x + dx, y + dy) || {}).kind === "${kind}")) return { x, y, link: placesMap3d.map.hit(x, y).link };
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
    await expect.poll(() => stood(page, "loughton")).toEqual(own);
    expect([...new Set(asked)].sort(), "only the raised town's").toEqual(own);
    // A tap on one opens its page. Trinity Church, larger and nearer, stands before its lower half: it is tapped where it shows.
    const { at, top, link } = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-gunmakers-arms"));
    await page.mouse.click((at[0] + top[0]) / 2, top[1] + (at[1] - top[1]) * 0.3);
    await expect(page).toHaveURL(new RegExp(link));
    await goTo(page, "/places/");
    await settled(page, "/places/");
    await expect.poll(everywhere).toEqual([]);
  });

  test("painted pubs and churches of a raised town stand clear, with only what would hide them taken away", async ({ page }) => {
    await openReal(page, "/places/loughton/", { drawn: true });
    const own = locals("loughton").map((place) => place.id).sort();
    await expect.poll(() => stood(page, "loughton")).toEqual(own);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.built("loughton").length)).toBeGreaterThan(1000);
    // Houses and trees under and just before them go, and nearly all of the town stays.
    const { homes, large, trees } = await page.evaluate(() => placesMap3d.map.taken("loughton"));
    const left = await page.evaluate(() => placesMap3d.map.built("loughton").length);
    expect(homes + large).toBeGreaterThan(own.length);
    expect(homes + large).toBeLessThan(left / 3);
    // And so it is in the picture: drawn by themselves, the houses have less of them than they would with no room made.
    expect(await page.evaluate(() => placesMap3d.map.cleared("loughton", "homes")), "houses left out of the picture").toBeGreaterThan(0);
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
    const bull = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-the-bull-cm16"));
    const there = () => expect.poll(async () => { const spot = await bull(); return Boolean(spot && spot.seen && spot.pop > 0.95); }).toBe(true);
    const turnedBy = (turnDegrees) => page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-the-bull-cm16", turnDegrees }] } }));
    await turnedBy(0);
    await openReal(page, "/places/theydon-bois/");
    await there();
    const { shape } = await bull();
    expect(shape, "drawn as a shape").not.toBeNull();
    // Turned by the owner's line, it stands that much further round, and a tap on it still opens its page.
    await turnedBy(90);
    await openReal(page, "/places/theydon-bois/");
    await there();
    const turned = await bull();
    expect((shape.heading - turned.shape.heading + 360) % 360).toBe(90);
    await page.mouse.click((turned.at[0] + turned.top[0]) / 2, (turned.at[1] + turned.top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(turned.link));
    // Without its sheet it is the painting, as every other pub is.
    await page.route("**/places-map/shaped/*.webp*", (route) => route.abort());
    await openReal(page, "/places/theydon-bois/");
    await there();
    expect((await bull()).shape).toBeNull();
    expect(errors).toEqual([]);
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

  for (const [id, town, named] of [["church-loughton-baptist", "loughton", "Loughton"], ["church-st-mary-loughton", "loughton", "Loughton"], ["church-loughton-methodist", "loughton", "Loughton"], ["church-woodford-methodist", "woodford", "Woodford"], ["church-theydon-baptist", "theydon-bois", "Theydon Bois"], ["church-trinity-loughton", "loughton", "Loughton"], ["church-midnight-chapel", "waltham-abbey", "Waltham Abbey"], ["church-buckhurst-hill-baptist", "buckhurst-hill", "Buckhurst Hill"], ["church-st-elisabeth", "buckhurst-hill", "Buckhurst Hill"], ["church-st-james-urc", "buckhurst-hill", "Buckhurst Hill"], ["church-st-stephen-buckhurst-hill", "buckhurst-hill", "Buckhurst Hill"], ["church-immaculate-conception", "epping", "Epping"], ["church-epping-friends", "epping", "Epping"], ["church-gilwell-synagogue", "high-beach", "High Beach"]]) {
    test(`${id} stands as a shape of its pictures on raised ${named}, and opens its page`, async ({ page }) => {
      const church = () => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
      await openReal(page, `/places/${town}/`);
      await expect.poll(async () => Boolean((await church())?.shape)).toBe(true);
      const { link } = await church();
      await clickShown(page, id);
      await expect(page).toHaveURL(new RegExp(link));
    });
  }

  test("a building springs and squashes as it comes up by its bounce in data/places-map/buildings.json, and holds still at 0", async ({ page }) => {
    // How far past its size The Bull springs as its town comes up, and how far from its shape it is squashed or stretched.
    const comesUp = async (bounce) => {
      await page.unroute("**/places-map/buildings.json");
      await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-the-bull-cm16", bounce }] } }));
      await open(page, "/places/", { engine: "real", motion: true });
      await settled(page, "/places/");
      await page.evaluate(() => {
        const seen = (window.__bull = { most: 0, squash: 0, rest: 0 });
        const look = () => {
          const spot = placesMap3d.map.spots().find((s) => s.id === "pub-the-bull-cm16");
          if (spot?.shape) Object.assign(seen, { most: Math.max(seen.most, spot.pop), squash: Math.max(seen.squash, Math.abs(spot.stretch - 1)), rest: spot.pop });
          requestAnimationFrame(look);
        };
        look();
        chooseTown("theydon-bois");
      });
      // At rest with its town in view it is 1.12 of its size.
      await page.waitForFunction(() => window.__bull.rest === 1.12);
      return page.evaluate(() => window.__bull);
    };
    const lively = await comesUp(1);
    expect(lively.most, "past its size and back").toBeGreaterThan(1.2);
    expect(lively.squash, "stretched and squashed on the way").toBeGreaterThan(0.05);
    const still = await comesUp(0);
    expect(still.most).toBeLessThan(1.13);
    expect(still.squash).toBeLessThan(0.001);
  });

  test("a pub drawn as a 3D shape hops while its town's church is still hopping, not once the town has landed", async ({ page }) => {
    await open(page, "/places/", { engine: "real", motion: true });
    await settled(page, "/places/");
    const church = await page.evaluate(() => new Promise((done) => {
      const look = () => {
        const [pub, church] = ["pub-hollybush-loughton", "church-loughton"].map((id) => placesMap3d.map.spots().find((s) => s.id === id));
        if (pub?.shape && pub.pop > 0) return done(church.pop);
        requestAnimationFrame(look);
      };
      chooseTown("loughton");
      requestAnimationFrame(look);
    }));
    // With the town at rest it is 1.12 of its size.
    expect(church).not.toBe(1.12);
  });

  test("a pub whose line in data/places-map/buildings.json says shape false is drawn as its painting, and its sheet is not asked for", async ({ page }) => {
    const sheets = [];
    page.on("request", (request) => { if (request.url().includes("/places-map/shaped/pub-the-bull-cm16")) sheets.push(request.url()); });
    await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { buildings: [{ id: "pub-the-bull-cm16", shape: false }] } }));
    await openReal(page, "/places/theydon-bois/");
    const bull = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-the-bull-cm16"));
    await expect.poll(async () => { const spot = await bull(); return Boolean(spot && spot.seen && spot.pop > 0.95); }).toBe(true);
    const spot = await bull();
    expect(spot.shape, "drawn flat").toBeNull();
    expect(sheets).toEqual([]);
    await page.mouse.click((spot.at[0] + spot.top[0]) / 2, (spot.at[1] + spot.top[1]) / 2);
    await expect(page).toHaveURL(new RegExp(spot.link));
  });

  test("a pub with a 3D shape keeps its middle on the same ground with its town in view and from close to, and grows about it", async ({ page }) => {
    await openReal(page, "/places/woodford/");
    // Beside the railway, which pushes a painted pub about as it is come nearer to.
    const pub = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "pub-railway-bell"));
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
    for (const k of [0, 1]) expect(near.on[k]).toBeCloseTo(far.on[k], 1);
    // It is smaller on the land from near, so its front is nearer its middle.
    const back = (spot) => Math.hypot(spot.on[0] - spot.front[0], spot.on[1] - spot.front[1]);
    expect(back(near)).toBeLessThan(back(far) - 0.05);
  });

  test("a raised town's pubs are as large as data/places-map/buildings.json says at rest and from close to, and larger again when pointed at @desktop", async ({ page }) => {
    const id = "pub-the-bull-cm16";
    const bull = () => page.evaluate((wanted) => placesMap3d.map.spots().find((spot) => spot.id === wanted), id);
    const still = () => expect.poll(() => page.evaluate(() => placesMap3d.map.state.moving)).toBe(false);
    const tall = async () => { const spot = await bull(); return spot.at[1] - spot.top[1]; };
    const sizes = async (own) => {
      await page.unroute("**/places-map/buildings.json");
      await page.route("**/places-map/buildings.json", (route) => route.fulfill({ json: { sizes: own, buildings: [] } }));
      await openReal(page, "/places/theydon-bois/");
      // Up, and grown to what it rests at.
      await expect.poll(async () => (await bull())?.pop || 0).toBeCloseTo(1.12, 2);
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
        const spot = await bull();
        await page.mouse.move(spot.at[0], spot.at[1] - 5);
        await page.mouse.wheel(0, -200);
        await waitForFrames(page, 20);
      }
      await page.mouse.move(2, 2);
      await still();
      return { rest, pointed, near: await tall() };
    };
    const usual = await sizes(undefined);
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
      return { over: Number(over.zIndex) > Number(getComputedStyle(placesMapStage()).zIndex) && over.visibility === "visible" && over.opacity === "1", some: faces.length > 3, whole: faces.every(Boolean) };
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
    }).map(({ link }) => link));
    // St Mary's in Woodford has no page of its own: its monument opens the town.
    expect(unmatched).toEqual(["/places/woodford/"]);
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
      let before = -1;
      await expect.poll(async () => { const was = before; before = await drawn(); return before === was; }, { intervals: [1000] }).toBe(true);
      await waitForFrames(page, 60);
      expect(await drawn()).toBe(before);
      if (path !== "/places/") {
        // The forest is not made behind it: only this town's own pictures were asked for.
        expect(await page.evaluate(() => placesMap3d.map.has("forest"))).toBe(false);
        const own = await page.evaluate(() => placesMap3d.map.monuments("loughton").map(({ id }) => id));
        expect([...pictures].sort()).toEqual(["bushes", "cows", "trees", ...own].sort());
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
    const body = spots.map(({ at, top }) => { const high = at[1] - top[1]; return [at[0] - high * 0.2, at[1] - high * 0.6, high * 0.4, high * 0.52]; });
    // One map unit in front of each, and eight to either side, where that is on the land and clear of the other buildings.
    const ground = ([x, y]) => [x - ppu, y - ppu * 0.4, ppu * 2, ppu * 0.8];
    const foot = spots.map(({ at }) => [at[0], at[1] + ppu]);
    const clear = ([x, y]) => spots.every(({ at }) => Math.hypot(at[0] - x, at[1] - y) > ppu * 5) && land.some((ring) => within([x, y], ring));
    const away = spots.flatMap(({ at }) => [-8, 8].map((far) => [at[0] + far * ppu, at[1] + ppu])).filter(clear);
    expect(away.length).toBeGreaterThan(5);
    const seen = await dayAndNight(page, [...body, ...foot.map(ground), ...away.map(ground)]);
    const [buildings, feet, others] = [seen.slice(0, spots.length), seen.slice(spots.length, spots.length * 2), seen.slice(spots.length * 2)];
    expect(kept(buildings)).toBeGreaterThan(0.6);
    expect(kept(buildings)).toBeLessThan(0.74);
    // Each of them, but for a window with a light in it: Loughton station has a large one.
    buildings.forEach(({ day, night }, i) => expect(night.walls / day.walls, spots[i].id).toBeLessThan(0.9));
    const over = mean(buildings.map(({ night }) => night.much)) / mean(others.map(({ night }) => night.much));
    expect(over).toBeGreaterThan(1.15);
    expect(over).toBeLessThan(1.5);
    expect(kept(feet)).toBeLessThan(kept(others) * 1.08);
  });

  test("a train is white and red by day, and silver white and red at night", async ({ page }) => {
    const { carriages: all, ends, ppu } = await forest(page);
    // Those that are wholly there: one that is on its way out at the end of a line has the land showing through it.
    const carriages = all.filter((at) => ends.every(([out, whole]) => apart(at, out) > apart(whole, out) + ppu));
    expect(carriages.length).toBeGreaterThan(5);
    const seen = await dayAndNight(page, carriages.map(([x, y]) => [x - ppu * 1.2, y - ppu * 1.3, ppu * 2.4, ppu * 1.6]));
    // Some of the carriages are in the shade or behind a tree.
    const white = (time) => [0, 2].map((i) => mean(seen.map((carriage) => carriage[time].white[i])));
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
    const spots = placesMap3d.map.spots().filter((spot) => spot.t === slug);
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
    const out = await film(page, gone, 200);
    expect(page.url()).toContain(link);
    // The building shrinks to its pin as its town falls into the 2D map.
    const size = out.filter((frame) => frame.stage === "falling").map((frame) => frame.marks["lopping-hall"] || 0);
    expect(size.length).toBeGreaterThan(5);
    expect(size.at(-1), size.join()).toBeLessThan(seen.marks["lopping-hall"] * 0.5);
    expect(size.filter((now) => now > 0 && now < seen.marks["lopping-hall"]).length).toBeGreaterThan(3);
    await expect(pill(page)).toBeHidden();
    await back(page);
    const frames = await film(page, onForest, 200);
    expectNoCut(frames.filter((frame) => frame.slug === null), { camera: 0.3 });
    expect(frames.at(-1).dist).toBeCloseTo(seen.dist, 0);
    expect(apart((await spotsOf(page))["lopping-hall"].at, near.at)).toBeLessThan(3);
    await expect(pill(page)).toHaveText("Whole forest");
    expect(errors).toEqual([]);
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

  test("the ground is drawn finer once it rests close to, and not while it is moving @desktop", async ({ page }) => {
    await openMoving(page, "/places/");
    await comeIn(page, (await spotsOf(page))["lopping-hall"].at, 8);
    const frames = await film(page, (now) => !now.moving, 200, 17);
    expect(frames.every((now) => now.near === 0)).toBe(true);
    await page.clock.resume();
    await page.waitForFunction(() => placesMap3d.map.state.near > 25 && placesMap3d.map.state.detailed);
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
  async function opening(page, until = (now) => !now.moving) {
    const errors = await openMoving(page, "/places/");
    await page.evaluate(() => { placesMap3d.map.open({ animate: true }); });
    await film(page, (at) => at.fade === 1);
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
      expect(Math.max(...pops), id).toBeGreaterThan(1.12);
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
    const { errors, frames } = await opening(page);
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
    await page.route("**/data/places-map/church-epping.webp*", async (route) => { await held; await route.continue(); });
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

  // The small trees of a wood are painted on the land. Its first ones stand live on that, larger than life, and make a forest of it.
  test("from far off the woods stand tall and alive, a tap on their town sends a ripple through them, and by the time it is in view they are as large as its other trees @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/", { made: "forest" });
    const wood = () => page.evaluate(() => ({ ppu: placesMap3d.map.state.ppu, there: placesMap3d.map.state.streets.find(({ slug }) => slug === "loughton")?.there || 0, moving: placesMap3d.map.state.moving, trees: placesMap3d.map.woods("loughton") }));
    const middle1 = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const first = (now) => now.trees.filter((tree) => tree.first);
    const rest = await wood();
    // About two map units each, which is 5 pixels and more on a phone and 7 on a laptop. As they are painted they would be half of that at most.
    expect(first(rest).length).toBeGreaterThan(200);
    expect(middle1(first(rest).map((tree) => tree.high))).toBeGreaterThan(isMobile ? 2.1 : 1.75);
    expect(middle1(first(rest).map((tree) => tree.tall))).toBeGreaterThan(isMobile ? 5 : 6.5);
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

    // On the way in none of them goes, and the town's own trees come up between until those that stood for them are no larger.
    let now = frames.at(-1);
    for (let i = 0; i < 200 && (now.moving || now.there < 1); i += 1) {
      await page.clock.fastForward(34);
      now = await wood();
      expect(first(now).length, `at ${now.ppu.toFixed(1)} pixels to a unit`).toBeGreaterThanOrEqual(first(rest).filter((tree) => tree.high > 0).length * 0.95);
    }
    expect(now.there).toBe(1);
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

  test("leaving the forest for Nearby fades to the 2D map, whose camera sets off from where it was", async ({ page }) => {
    await openMoving(page, "/places/");
    const before = await look(page);
    await goTo(page, "/nearby");
    const frames = [before, ...await film(page, (at) => gone(at) && at.scale !== before.scale)];
    const fading = frames.filter((at) => at.opacity > 0 && at.opacity < 1);
    expect(fading.length).toBeGreaterThan(2);
    frames.slice(1).forEach((at, i) => expect(at.scale / frames[i].scale, frames.map((f) => f.scale).join()).toBeLessThan(2));
  });

  test("the trains of a raised town fade as they cross the edge of its land, and stop at the station where it begins", async ({ page }) => {
    await openMoving(page, "/places/epping/");
    let [seen, crossed] = [0, 0];
    for (let i = 0; i < 150; i += 1) {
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
        // Off the land it is only past the edge that its line crosses, where it fades as it goes: never short of it, nor off to one side.
        expect(over, `carriage at ${Math.round(x)},${Math.round(y)} is past the edge`).toBeGreaterThan(0);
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
      const place = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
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
    const canvas = () => page.evaluate(() => [...document.querySelectorAll("#placesMapStage canvas")].map(({ width, height }) => width * height));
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
        still.forEach((at, i) => expect(apart([at.x, at.y], live[i]), `town ${i}`).toBeLessThan(4));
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

  test("the forest stays behind Settings and an empty Search opened over Places, and gives way to what is found @desktop", async ({ page }) => {
    await watch(page);
    await openReal(page, "/places/");
    await remember(page);
    for (const toggle of ["#settingsToggle", "#searchToggle"]) {
      await page.locator(toggle).click();
      await expect(page.locator("#inspectorTitle")).toHaveText(toggle === "#searchToggle" ? "Search" : "Settings");
      await waitForFrames(page, 10);
      await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    }
    expect(await towns2d(page)).toBe(0);
    await page.locator("#mapSearchInput").fill("oak");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    await page.locator("#mapSearchInput").fill("");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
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
    return { count: items.length, at, place: placesMap3d.map.place(of.longitude, of.latitude), seen, free, face, link: placePagePath(of),
      painted: seen ? paper.getImageData(Math.floor(face[0] * dpr), Math.floor(face[1] * dpr), 1, 1).data[3] : null };
  });
})()`;
const pinsOf = (page) => page.evaluate(PINS);
const places = (pins) => pins.reduce((sum, pin) => sum + pin.count, 0);
// How many of `list` (an expression the page works out) have no pin of their own or in a group, and have their painted building on the raised
// town instead. Any that has neither counts for nothing here, so the sum with the pins falls short of the list.
const standingFor = (page, list) => page.evaluate(`(() => {
  const links = new Set(placesMap3d.map.monuments(placesMapSlug(placesMap3d.mode)).map((mark) => mark.link));
  const pinnedNow = new Set(placesMap3d.painted.flatMap((marker) => marker.items.map(placePagePath)));
  return Array.from(${list}).filter((item) => !pinnedNow.has(placePagePath(item)) && placesMapLinks(item).some((link) => links.has(link))).length;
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

  test("choosing pubs leaves the 3D town where it is with a pin on each of their places, another category changes the pins, and Back takes them away @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    const before = await look(page);
    const bare = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
    await page.locator('#inspectorBody a[href="/places/loughton/pubs/"]').first().click();
    // It never goes anywhere: no frame of a fall into the 2D map.
    for (let i = 0; i < 12; i += 1) {
      await page.clock.fastForward(FRAME);
      const now = await look(page);
      expect([now.stage, now.slug, now.opacity]).toEqual(["town", null, 1]);
      expect(now.dist).toBeCloseTo(before.dist, 0);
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
    // The hall's building has not moved. A building stands off its own place only as far as it has to, to be off the main roads
    // (never 500 m), so the nearest of the town's are just where their places are.
    expect(apart(await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at), bare)).toBeLessThan(1);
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
    const { x, y } = onTheMap(page);
    const touch = await page.context().newCDPSession(page);
    const send = (type, points) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
    const start = await look(page);
    await send("touchStart", [[x - 30, y], [x + 30, y]]);
    for (let i = 1; i <= 8; i += 1) {
      await send("touchMove", [[x - 30 - i * 5, y - i * 4], [x + 30 + i * 5, y + i * 4]]);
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

  test("a tap on a group of pins comes nearer until it parts, one on a pin opens that place, and Back brings back the town and its pins @desktop", async ({ page, isMobile }) => {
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
    expect(new URL(page.url()).pathname).toBe(one.link);
    await back(page);
    await rest(page, pinned("loughton", "/places/loughton/cafes/"));
    // The very pins it was left with. From this near the furthest of the town's are off the screen, and are not drawn.
    const again = await pinsOf(page);
    expectOnTheirPlaces(again);
    const where = (pins) => pins.map(({ count, link, at }) => [count, link, ...at.map(Math.round)]);
    expect(where(again)).toEqual(where(near));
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

  test("a pub tapped on the 3D town has its page with the camera down at it in its street, and Back is the town as it was with its pins @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, "/places/loughton/pubs/");
    await settle(page);
    const pins = await pinsOf(page);
    const town = await look(page);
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
    const { at, top, there } = await expectDownAtBuilding(page, PUB.page);
    if (isMobile) expect(there.metres).toBeGreaterThan(330);
    expect(there.metres).toBeLessThan(isMobile ? 500 : 800);
    // Tapped again it opens nothing more.
    const still = await look(page);
    await press(page, isMobile, middle(at, top));
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(still));
    await expect(page).toHaveURL(new RegExp(pub.link));

    await back(page);
    expectAlways3d(await film(page, raised("loughton")), ["town", "place"]);
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(town));
    await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
    const again = await pinsOf(page);
    expectOnTheirPlaces(again);
    expect(again.map((pin) => pin.count).sort()).toEqual(pins.map((pin) => pin.count).sort());
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a pub opened from the list is gone down to from wherever the reader has got to, and Back is that very view @desktop", async ({ page }) => {
    await openMoving(page, "/places/loughton/pubs/");
    const { x, y } = onTheMap(page);
    await page.mouse.move(x, y + 40);
    await page.mouse.wheel(0, -260);
    await film(page, (at) => !at.moving);
    await expect(pill(page)).toHaveText("Back to Loughton");
    const mine = await look(page);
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
    expect(eye(await look(page))).toEqual(eye(mine));
    await expect(pill(page)).toHaveText("Back to Loughton");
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
    const { at, top } = (await spotsOf(page))["pub-gardeners-arms"];
    const there = await open3d(page);
    expect(there.marks).toBe(0);
    expect(top[1]).toBeGreaterThan(there.box[1]);
    expect(at[1]).toBeLessThan(there.box[3]);
    expect(at[1] - top[1], "large enough to look at").toBeGreaterThan(40);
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

  test("only what is opened from the raised town is in 3D, its Nearby tab included: not by its own address, after a reload, or off that town's land @desktop", async ({ page }) => {
    const mode = (is) => expect(stage(page)).toHaveAttribute("data-mode", is);
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    const [here, there] = await page.evaluate(() => [placePagePath(placesOf("loughton")[0]), placePagePath(placesOf("epping")[0])]);
    await goTo(page, here);
    await mode("place");
    expect((await calls(page)).at(-1)).toBe(`visit:${here}`);
    await goTo(page, there);
    await mode("hidden");
    expect((await calls(page)).at(-1)).toBe("drop:");
    await back(page);
    await mode("hidden");
    await back(page);
    await expectTownPage(page, "loughton");
    await goTo(page, here);
    await mode("place");
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    await waitForUiToSettle(page);
    await mode("hidden");
    expect(await page.evaluate(() => Boolean(window.PlacesMap3d))).toBe(false);
    // From the 2D map of the town, its Walks, it stays on that map.
    await goTo(page, "/places/loughton/walks/");
    await goTo(page, here);
    await mode("hidden");
    await goTo(page, "/places/loughton/nearby/");
    await mode("town");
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
    async function openStill(page, path) {
      await openReal(page, path, { drawn: true });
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
      test.skip(!isMobile, "only a phone's sheet starts at its peek; a desktop's panel is always open, as in the snapshot of the whole forest");
      await openStill(page, "/places/");
      await placesList(page);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.names.filter((name) => name.shown > 0.98).length), { timeout: 15000 }).toBeGreaterThan(4);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-forest-list${suffix}.png`);
    });

    test(`snapshot: the 3D forest seen from close to, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/");
      // Near enough for the ground to be painted finer than all of the forest is. A turn of the wheel at a time, each from
      // where the last one came to rest: how many of them share a frame would shift the picture by part of a pixel.
      await page.mouse.move(...(await spotsOf(page))["church-buckhurst-hill"].at);
      for (let turns = page.viewportSize().width > 760 ? 2 : 5; turns; turns -= 1) {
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
      const press = () => (isMobile ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
      await press();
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
      await press();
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
      await openStill(page, "/places/");
      await tapBus(page, isMobile);
      const panel = page.locator(".transit-screen");
      const stop = panel.locator(".departure-go", { hasText: "Colebrook Lane" });
      await expect(stop).toBeAttached();
      const before = await page.evaluate(() => placesMap3d.map.state.dist);
      // On a phone the sheet rests at its peek: its list is reached by the keyboard as well as by a finger.
      await stop.evaluate((button) => button.click());
      await expect(panel.locator(".transit-title")).toHaveText("Colebrook Lane");
      await expect(panel.locator(".departure-go")).toHaveText(/20\s*Debden\s*10:03 · 3 min/);
      await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist)).toBeLessThan(before);
      expect(await page.evaluate(() => placesMap3d.map.state.picked)).toBe("20:LX1");
      await drawnOut(page);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-stop-panel${suffix}.png`);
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

    // Wanstead station's line is in tunnel: the station stands with no track by it.
    for (const slug of ["leytonstone", "leyton", "wanstead"]) {
      test(`snapshot: ${slug} raised by itself in 3D, ${theme}`, async ({ page }) => {
        await openStill(page, `/places/${slug}/`);
        await expect(page).toHaveScreenshot(`places-3d-town-${slug}${suffix}.png`);
      });
    }

    // The town with the most of them: twelve painted pubs and churches, and its two buildings of the whole forest.
    test(`snapshot: a town raised with its painted pubs and churches, ${theme}`, async ({ page }) => {
      await openStill(page, "/places/chingford/");
      await expect.poll(() => page.evaluate(() => placesMap3d.map.monuments("chingford").length)).toBe(15);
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
    await film(page, raised("loughton"), 60);
    expect(errors).toEqual([]);
  });
});

// Settings, Feedback and an empty Search have nothing of their own on the map: what is in 3D stays there behind them.
test.describe("A raised town behind Settings", () => {
  test.beforeEach(({ page }) => page.addInitScript(navigateIn3d));
  const PANELS = [
    [(page) => page.locator("#settingsToggle").click(), "Settings"],
    [(page) => page.evaluate(() => navigateInApp("/feedback")), "Feedback"],
    [(page) => page.locator("#searchToggle").click(), "Search"],
  ];

  test("Settings, Feedback and an empty Search leave a raised town as it is, by itself, with pins and with a place open @desktop", async ({ page }) => {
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
    // What Search finds is on the 2D map.
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("oak");
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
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

  test("a tap on a group of trees goes a good way in until it parts, down to single trees; one of those has its page in 3D, and Back is that very view @desktop", async ({ page, isMobile }) => {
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
    const town = await look(page);
    const tree = pins.find(lone);
    await press(page, isMobile, tree.face);
    for (const at of await film(page, atPlace("loughton"))) expect([["town", "place"].includes(at.stage), at.opacity, at.covering, at.slug]).toEqual([true, 1, true, null]);
    expect(await page.evaluate(() => state.selected.type)).toBe("tree");
    await expect(page).toHaveURL(/#tree=/);
    // Its own pin stands there, and no other.
    const there = await page.evaluate(() => {
      const [x, y] = placesMap3d.map.place(state.selected.item.longitude, state.selected.item.latitude);
      const { data } = els.overlayCanvas.getContext("2d").getImageData(0, 0, els.overlayCanvas.width, els.overlayCanvas.height);
      let marks = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 200) marks += 1;
      return { face: data[(Math.round(y - 25) * els.overlayCanvas.width + Math.round(x)) * 4 + 3], marks };
    });
    expect(there.face).toBeGreaterThan(200);
    expect(there.marks).toBeLessThan(4000);
    await back(page);
    await film(page, raised("loughton"));
    await settle(page);
    expect(eye(await look(page))).toEqual(eye(town));
    const again = await pinsOf(page);
    expectOnTheirPlaces(again);
    expect(again.map((pin) => pin.count).sort()).toEqual(pins.map((pin) => pin.count).sort());
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("a tree in the list opens in 3D too, and so does another from there, and Back leads back to all of the town @desktop", async ({ page }) => {
    test.slow(); // three moves, frame by frame
    const errors = await openMoving(page, "/places/loughton/");
    await openTrees(page);
    const town = await look(page);
    await page.locator('#inspectorBody [data-overview-type="tree"]').first().evaluate((row) => row.click());
    await film(page, atPlace("loughton"));
    const first = new URL(page.url()).hash;
    expect(first).toMatch(/^#tree=/);
    const [one, other] = await page.evaluate(() => {
      const here = state.selected.item;
      const near = state.trees.filter((tree) => tree !== here).sort((a, b) => Math.hypot(a.longitude - here.longitude, a.latitude - here.latitude) - Math.hypot(b.longitude - here.longitude, b.latitude - here.latitude))[30];
      return [here, near].map(({ longitude, latitude, recordNumber }) => ({ longitude, latitude, key: `r${recordNumber}` }));
    });
    await goTo(page, `/nearby#tree=${other.key}`);
    await film(page, atPlace("loughton"));
    const [from, to] = await page.evaluate((trees) => trees.map(({ longitude, latitude }) => placesMap3d.map.place(longitude, latitude)), [one, other]);
    const middle = await page.evaluate(`(() => { const [left, top, right, bottom] = (${clearPart})(); return [(left + right) / 2, (top + bottom) / 2]; })()`);
    expect(apart(to, middle), "the camera is at the other one").toBeLessThan(40);
    expect(apart(from, middle)).toBeGreaterThan(40);
    await back(page);
    await film(page, atPlace("loughton"));
    expect(new URL(page.url()).hash).toBe(first);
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
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await goTo(page, `${TREES}?show=trees`);
      await expect.poll(() => page.evaluate(() => placesMap3d.painted.length)).toBeGreaterThan(3);
      await page.waitForFunction(() => { const { detailed, moving } = placesMap3d.map.state; return detailed && !moving; });
      await waitForUiToSettle(page);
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

  test("a tap on a building of a raised town opens its page with no wait, as a pin does", async ({ page }) => {
    const errors = await openMoving(page, "/places/loughton/");
    const { at, top, link } = (await spotsOf(page))["lopping-hall"];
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
      const now = await look(page);
      expect([now.mode, now.covering, eye(now).join()]).toEqual(["town:loughton", true, eye(before).join()]);
      expectOnTheirPlaces(await pinsOf(page));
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

  test("a tap on a mixed group comes nearer until it parts, a place from there opens in 3D, and Back is the same view with the same groups @desktop", async ({ page, isMobile }) => {
    const errors = await openMoving(page, NEARBY);
    await settle(page);
    let pins = await pinsOf(page);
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
    const [view, groups] = [await look(page), await names(page)];
    await press(page, isMobile, pins.find(alone).face);
    for (const at of await film(page, atPlace("loughton"))) expect([at.opacity, at.covering, at.slug]).toEqual([1, true, null]);
    expect(await page.evaluate(() => state.selected.type)).toBe("landmark");
    await back(page);
    await rest(page, pinned("loughton", NEARBY));
    expect(eye(await look(page))).toEqual(eye(view));
    expect(await names(page)).toEqual(groups);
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
      expect(above, slug).toBeGreaterThan(52);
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
    await page.evaluate(() => window.__fake3d.finish());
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

  test("dragged hard in every direction from close to, the middle of the map is still the town's land, and most of the rest is @desktop", async ({ page }) => {
    const errors = await raise(page, "loughton");
    const { at, half } = await middleOf(page);
    await chart(page, "loughton");
    await closer(page, at, 3);
    for (const [name, dx, dy] of [["south", 0, -1], ["east", -1, 0], ["north", 0, 1], ["west", 1, 0], ["south-west", 1, -1]]) {
      await drag(page, at, half * 0.7, [dx, dy], 5);
      const there = await look(page);
      const land = await landIn(page);
      expect(land.middle, name).toBe(true);
      expect(land.share, name).toBeGreaterThan(0.7);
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
    expect(apart(await where(), at)).toBeLessThan(40);
    const still = await look(page);
    await fingers(page, Array.from({ length: 12 }, () => [[at[0] - 60, at[1] - 40], [at[0] + 60, at[1] - 40]]));
    await second(page);
    const now = await look(page);
    expect([now.at, now.dist, now.visiting]).toEqual([still.at, still.dist, true]);
    expect(errors).toEqual([]);
  });
});

// On a laptop the list of towns stands beside the map: pointing at a town in it is pointing at the town.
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
    await settle(page);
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
    await settle(page);
    await row(page, "loughton").focus();
    await page.keyboard.press("Tab");
    const second = await page.evaluate(() => document.activeElement.dataset.forestTown);
    expect(second).toBeTruthy();
    await moveOn(page, 1500);
    expect(await risen(page)).toEqual([second]);

    await row(page, "loughton").hover();
    await moveOn(page, 1500);
    const { loughton } = await heights(page);
    // It has grown under the pointer before the button goes down.
    await expect.poll(async () => (await spot("church-midnight-chapel")).pop).toBeGreaterThan(1.3);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(chapel.link));
  });
});
