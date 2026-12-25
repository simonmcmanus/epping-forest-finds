// @ts-check
// The 3D Places map (js/places-map.js with js/places-map-3d.js): /places/ grows into it, a tap opens a town, the town page
// keeps it as a companion, and wherever it cannot run the 2D towns map is the map. Headless Chromium draws in software,
// which gets the 2D map, so these set window.__placesMap3dForce. The journeys use a stand-in engine (what the app shows
// and asks of it); the snapshots use the real one.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, waitForFrames } = require("./helpers");

const ENGINE = /\/js\/places-map-3d\.js/;

// Draws nothing but its own canvas. A click on it is a tap on Loughton.
const FAKE_ENGINE = `window.PlacesMap3d = { create: async (host) => {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  const fake = window.__fake3d = { calls: [], host, monuments: [], hit: null };
  const forest = (on) => { canvas.style.pointerEvents = on ? "auto" : "none"; canvas.style.opacity = on ? "1" : "0"; map.covering = on; };
  canvas.addEventListener("click", () => host.onTown("loughton", { x: 1, y: 1 }));
  const map = {
    covering: false,
    slugs: loadedTowns().map((town) => town.slug),
    has: () => true,
    prepare: async () => true,
    monuments: () => fake.monuments,
    async open({ animate }) { fake.calls.push("open:" + animate); forest(true); },
    async enter(where) { fake.calls.push("enter:" + where.slug); forest(false); },
    async leave() { fake.calls.push("leave"); forest(true); },
    companion(slug) { fake.calls.push("companion:" + slug); forest(false); },
    async hide() { fake.calls.push("hide"); forest(false); },
    hit: () => fake.hit,
    hover() {}, mapDrawn() {}, fresh() {}, resize() {},
    destroy() { fake.calls.push("destroy"); canvas.remove(); },
  };
  return map;
} };`;

const stage = (page) => page.locator("#placesMapStage");
const calls = (page) => page.evaluate(() => window.__fake3d.calls.slice());

async function open(page, path, { engine = "fake", force = true, motion = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  if (motion) await page.emulateMedia({ reducedMotion: "no-preference" });
  if (force) await page.addInitScript(() => { window.__placesMap3dForce = true; });
  if (engine === "fake") await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
  if (engine === "broken") await page.route(ENGINE, (route) => route.abort());
  await page.goto(path);
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  // The first-visit cards float over the map; these journeys are about the map under them.
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
}

const townName = (page, slug) => page.evaluate((wanted) => loadedTownBySlug(wanted).name, slug);

async function expectTownPage(page, slug) {
  await expect(page).toHaveURL(new RegExp(`/places/${slug}/`));
  await expect(page.locator("#inspectorTitle")).toHaveText(await townName(page, slug));
  await expect(stage(page)).toHaveAttribute("data-mode", "town");
}

async function expectForest(page) {
  await expect(page).toHaveURL(/\/places\/$/);
  await expect(page.locator("[data-forest-panel]")).toBeVisible();
  await expect(stage(page)).toHaveAttribute("data-mode", "forest");
}

// The part of the map no panel covers: what a finger on the forest or the town lands on.
const onTheMap = (page) => ({ x: page.viewportSize().width > 900 ? page.viewportSize().width / 2 : 180, y: 160 });
const elementAt = (page, point) => page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  return el.closest("#placesMapStage") ? "3d" : el.id;
}, point);

test.describe("The 3D Places map", () => {
  test("/places/ shows the forest over the map, and a tap on a town opens its page @desktop", async ({ page }) => {
    await open(page, "/places/", { motion: true });
    await expectForest(page);
    expect((await calls(page))[0]).toBe("open:true");
    expect(await elementAt(page, onTheMap(page))).toBe("3d");
    await page.mouse.click(onTheMap(page).x, onTheMap(page).y);
    await expectTownPage(page, "loughton");
    expect((await calls(page)).at(-1)).toBe("enter:loughton");
    // The town page's map is the 2D one, with its own gestures.
    expect(await elementAt(page, onTheMap(page))).toBe("mapCanvas");
  });

  test("Back, Forward, the Places tab and Escape move between the forest and a town @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    expect((await calls(page))[0]).toBe("open:false");
    // The list is the same way in.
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

  test("a town page loaded directly gets the companion, and it goes with any other screen @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    expect(await calls(page)).toEqual(["companion:loughton"]);
    for (const tab of ["#searchToggle", "#settingsToggle"]) {
      await page.locator(tab).click();
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await expect(stage(page)).toBeHidden();
      await page.goBack();
      await expectTownPage(page, "loughton");
    }
    await page.getByRole("tab", { name: "Walks" }).or(page.getByRole("link", { name: "Walks", exact: true })).first().click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\//);
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    expect(await calls(page)).not.toContain("leave");
  });

  test("on a town page a tap on a monument opens it @desktop", async ({ page }) => {
    await open(page, "/places/loughton/");
    await expectTownPage(page, "loughton");
    await waitForUiToSettle(page);
    const link = await page.evaluate(() => {
      const path = placePagePath(state.landmarks.find((place) => place.findSlug));
      window.__fake3d.hit = { kind: "place", link: path, id: "hall" };
      return path;
    });
    await page.mouse.click(onTheMap(page).x, onTheMap(page).y);
    await expect(page).toHaveURL(new RegExp(link));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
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
      await expect(page.locator("[data-forest-panel]")).toBeVisible();
      if (options.engine === "broken") await expect.poll(() => asked.length).toBe(1);
      await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
      await page.locator('[data-forest-town="loughton"]').click();
      await expect(page).toHaveURL(/\/places\/loughton\//);
      await expect(page.locator("#inspectorTitle")).toHaveText(await townName(page, "loughton"));
      if (options.force === false) expect(asked).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
});

// The real engine, on a town page or the forest, once it is showing.
async function openReal(page, path) {
  await open(page, path, { engine: "real" });
  const mode = path === "/places/" ? "forest" : `town:${path.split("/")[2]}`;
  await page.waitForFunction((wanted) => placesMap3d.mode === wanted && !state.viewportAnimationTo, mode);
  // The forest is the engine's own picture: the loading strip comes and goes with data it does not draw from.
  if (path !== "/places/") await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}

test.describe("The 3D Places map, real engine", () => {
  test("on a town page no tree stands over a pin or a cluster @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    const covered = () => page.evaluate(() => {
      const trees = placesMap3d.map.trees();
      const pins = placesMapPinBoxes();
      const under = trees.filter((a) => pins.some((b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y));
      return { trees: trees.length > 0, pins: pins.length > 0, under: under.length };
    });
    await expect.poll(covered).toEqual({ trees: true, pins: true, under: 0 });
    // The pins move with the map, and the trees make way where they land.
    await page.evaluate(() => { state.viewport.tx += 60 * pixelRatio(); requestDraw(); });
    await expect.poll(covered).toEqual({ trees: true, pins: true, under: 0 });
  });

  test("a monument stands in for its own pin, and every monument with a page matches its place @desktop", async ({ page }) => {
    await openReal(page, "/places/loughton/");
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
      const church = state.landmarks.find((item) => item.findSlug === "st-john-the-baptist-ig10");
      const scale = state.viewport.scale * 12;
      state.viewport = { ...state.viewport, scale, tx: els.canvas.width / 2 - church.point.x * scale, ty: els.canvas.height / 4 - church.point.y * scale };
      requestDraw();
    });
    const lone = () => page.evaluate(() => {
      const slug = "st-john-the-baptist-ig10";
      const alone = (markers) => markers.some((marker) => marker.items.length === 1 && marker.items[0].findSlug === slug);
      return { grouped: alone(buildActiveMapMarkers(worldToScreen)), painted: alone(mapMarkersToPaint(worldToScreen, false)) };
    });
    await expect.poll(lone).toEqual({ grouped: true, painted: false });
  });

  for (const [where, path] of [["the forest", "/places/"], ["a town page", "/places/loughton/"]]) {
    test(`with reduced motion ${where} is drawn once and then left alone`, async ({ page }) => {
      const pictures = new Set();
      page.on("request", (request) => { const picture = /\/data\/places-map\/([a-z-]+)\.webp/.exec(request.url()); if (picture) pictures.add(picture[1]); });
      await openReal(page, path);
      const drawn = () => page.evaluate(() => placesMap3d.map.state.frames);
      let before = -1;
      await expect.poll(async () => { const was = before; before = await drawn(); return before === was; }, { intervals: [1000] }).toBe(true);
      await waitForFrames(page, 60);
      expect(await drawn()).toBe(before);
      if (path !== "/places/") {
        // The forest is not made behind it: only this town's own pictures were asked for.
        expect(await page.evaluate(() => placesMap3d.map.has(null))).toBe(false);
        const own = await page.evaluate(() => placesMap3d.map.monuments("loughton").map(({ id }) => id));
        expect([...pictures].sort()).toEqual(["cows", "trees", ...own].sort());
        return;
      }
      // Until something changes: a town is pointed at.
      const at = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
      await page.mouse.move(at[0], at[1] - 8);
      await expect.poll(drawn).toBeGreaterThan(before);
    });
  }

  test("a town page carries on while a forest asked for just before it is still being made", async ({ page }) => {
    await openReal(page, "/places/loughton/");
    await page.evaluate(async () => {
      const { map } = placesMap3d;
      const now = performance.now.bind(performance);
      let slow = 0;
      // What is drawn does not matter here, only that it can be.
      for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
      performance.now = () => now() + (slow += 7);
      let made = false;
      map.prepare(null).then(() => { made = true; }, () => { made = true; });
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
    expect(await page.evaluate(() => [placesMap3d.failed, placesMap3d.mode, placesMap3d.map.has(null)])).toEqual([false, "town:loughton", true]);
  });

  test("a Central line station's name carries its red ring and blue bar @desktop", async ({ page }) => {
    await openReal(page, "/places/");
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

// The real engine with movement on, a frame at a time. The page's clock stands still between frames, so every one of them
// can be looked at, and a slow software renderer sees the same frames as a phone.
const FRAME = 50;
const look = (page) => page.evaluate(() => {
  const { map, mode } = placesMap3d;
  const canvas = document.querySelector(".places-map-3d-scene");
  const marks = map.spots().filter((spot) => spot.seen).map(({ id, pop }) => [id, pop]);
  return { ...map.state, mode, covering: map.covering, stage: placesMapStage().dataset.mode, opacity: Number(canvas.style.opacity), marks: Object.fromEntries(marks), scale: state.viewport.scale };
});
// Every frame of what follows until `done`, one look each.
async function film(page, done, most = 60, ms = FRAME) {
  const seen = [];
  for (let i = 0; i < most; i += 1) {
    await page.clock.fastForward(ms);
    seen.push(await look(page));
    if (done(seen.at(-1))) return seen;
  }
  throw new Error(`still going after ${most} frames: ${JSON.stringify(seen.at(-1))}`);
}
const landed = (town) => (at) => at.clear && at.slug === town && at.fade === 1;
const onForest = (at) => at.mode === "forest" && at.slug === null && at.fade === 1;
const gone = (at) => at.stage === "hidden";
const remember = (page) => page.evaluate(() => { window.__sameMap = placesMap3d.map; });
const sameMap = (page) => page.evaluate(() => window.__sameMap === placesMap3d.map);

async function openMoving(page, path, { made = null } = {}) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await open(page, path, { engine: "real", motion: true });
  // The opening has a test of its own; here the forest is simply there, as on any later visit.
  await page.evaluate(() => { placesMap3d.opened = true; });
  const mode = path === "/places/" ? "forest" : `town:${path.split("/")[2]}`;
  await page.waitForFunction((wanted) => placesMap3d.mode === wanted && placesMap3d.map.state.fade === 1 && !state.viewportAnimationTo, mode);
  if (mode !== "forest") await expect(page.locator("#loadingOverlay")).toBeHidden();
  if (made) await page.evaluate((slug) => placesMap3d.map.prepare(slug), made);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await remember(page);
  return errors;
}
async function tapTown(page, monument = "lopping-hall") {
  const at = await page.evaluate((id) => placesMap3d.map.spots().find((spot) => spot.id === id).at, monument);
  await page.mouse.click(at[0], at[1] - 8);
}
const back = (page) => page.evaluate(() => new Promise((done) => { window.addEventListener("popstate", () => done(), { once: true }); history.back(); }));
const forward = (page) => page.evaluate(() => new Promise((done) => { window.addEventListener("popstate", () => done(), { once: true }); history.forward(); }));

test.describe("The 3D Places map, moving", () => {
  test.use({ deviceScaleFactor: 1 });

  test("the move into a town goes on with every frame and lands on its page @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    const frames = await film(page, landed("loughton"));
    await expectTownPage(page, "loughton");
    const p = frames.map((at) => at.p);
    p.slice(1).forEach((now, i) => expect(now, `frame ${i + 1} of ${p}`).toBeGreaterThan(p[i]));
    expect(frames.every((at) => at.opacity === 1)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("Back straight after a tap returns to the forest @desktop", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, (at) => at.slug === "loughton");
    await back(page);
    await film(page, onForest);
    await expectForest(page);
    expect(await sameMap(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test("Forward on the way back carries on into the town from where the move is", async ({ page }) => {
    const errors = await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, landed("loughton"));
    await back(page);
    const out = await film(page, (at) => at.p < 0.6);
    await forward(page);
    const frames = [out.at(-1), ...await film(page, landed("loughton"))];
    // Never further in one frame than the move itself goes.
    frames.slice(1).forEach((now, i) => expect(Math.abs(now.p - frames[i].p), frames.map((at) => at.p).join()).toBeLessThan(0.12));
    await expectTownPage(page, "loughton");
    expect(errors).toEqual([]);
  });

  test("another town chosen on the way back is gone into once the forest is there", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, landed("loughton"));
    await back(page);
    await film(page, (at) => at.p < 0.7);
    await page.evaluate(() => chooseTown("epping"));
    const frames = await film(page, landed("epping"));
    const first = frames.findIndex((at) => at.slug === "epping");
    // The first town has gone back down before the next one rises.
    expect(frames[first - 1].p).toBeLessThan(0.35);
    await expectTownPage(page, "epping");
  });

  test("a monument opened from a town page shrinks away as the rest fades, and the page comes back with one fade", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    const at = await page.evaluate(() => {
      const mark = placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall");
      return { x: mark.at[0], y: mark.at[1] - 6, link: placesMap3d.map.monuments("loughton").find(({ id }) => id === "lopping-hall").link };
    });
    const before = await look(page);
    await page.mouse.click(at.x, at.y);
    const out = await film(page, gone);
    await expect(page).toHaveURL(new RegExp(at.link));
    // A fade over several frames, not a cut, with the building that was tapped getting smaller through it.
    const fading = out.filter((frame) => frame.opacity > 0 && frame.opacity < 1);
    expect(fading.length).toBeGreaterThan(2);
    expect(fading.at(-1).marks["lopping-hall"]).toBeLessThan(before.marks["lopping-hall"] * 0.8);
    await back(page);
    const backIn = await film(page, landed("loughton"), 120);
    const seen = backIn.map((frame) => frame.opacity).filter((opacity, i, all) => opacity > 0 || all.slice(0, i).some(Boolean));
    expect(seen.length).toBeGreaterThan(2);
    seen.slice(1).forEach((opacity, i) => expect(opacity, seen.join()).toBeGreaterThanOrEqual(seen[i]));
    expect(await sameMap(page)).toBe(true);
  });

  test("leaving the forest for Nearby fades to the 2D map, whose camera sets off from where it was", async ({ page }) => {
    await openMoving(page, "/places/");
    const before = await look(page);
    await page.getByRole("tab", { name: "Nearby" }).or(page.getByRole("link", { name: "Nearby", exact: true })).first().click();
    const frames = [before, ...await film(page, (at) => gone(at) && at.scale !== before.scale)];
    await expect(page).toHaveURL(/\/nearby/);
    const fading = frames.filter((at) => at.opacity > 0 && at.opacity < 1);
    expect(fading.length).toBeGreaterThan(2);
    frames.slice(1).forEach((at, i) => expect(at.scale / frames[i].scale, frames.map((f) => f.scale).join()).toBeLessThan(2));
  });

  test("one town page after another: the first one's buildings go as the next one's come", async ({ page }) => {
    await openMoving(page, "/places/loughton/", { made: "epping" });
    await page.evaluate(() => chooseTown("epping"));
    const frames = await film(page, (at) => landed("epping")(at) && !at.marks["lopping-hall"], 120);
    const both = frames.filter((at) => at.slug === "epping" && at.marks["lopping-hall"]);
    expect(both.length).toBeGreaterThan(1);
    expect(frames.every((at) => at.opacity === 1), frames.map((at) => at.opacity).join()).toBe(true);
    await expectTownPage(page, "epping");
  });

  test("the change from one town's buildings to the next's is drawn in every frame, whether or not the map under it moves", async ({ page }) => {
    await openMoving(page, "/places/loughton/", { made: "epping" });
    // The app's own map stays where it is.
    await page.evaluate(() => placesMap3d.map.companion("epping"));
    const frames = (await film(page, (at) => !at.marks["lopping-hall"], 120, 17)).map((at) => at.frames);
    expect(frames.length).toBeGreaterThan(8);
    frames.slice(1).forEach((now, i) => expect(now, frames.join()).toBeGreaterThan(frames[i]));
  });

  test("a phone that cannot keep up draws less finely, from the end of the move it struggled with", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    // Each frame takes it 40 ms while there is anything to draw, and its display's own 17 when there is not.
    const frames = await film(page, landed("loughton"), 80, 40);
    expect(frames.every((at) => at.fine === 0)).toBe(true);
    const after = await film(page, (at) => at.fine > 0, 20, 17);
    expect(after.at(-1).fine).toBe(1);
  });

  test("a phone in Low Power Mode, which shows 30 frames a second of anything, keeps its quality", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, landed("loughton"), 80, 33);
    for (let i = 0; i < 20; i += 1) await page.clock.fastForward(33);
    expect((await look(page)).fine).toBe(0);
  });

  test("a forest that is let go of glides to a stop in every frame the display has", async ({ page }) => {
    await openMoving(page, "/places/");
    // By the open country beside it: a town that is touched has springs of its own.
    await page.mouse.move(12, 120);
    await page.mouse.down();
    await page.mouse.move(80, 120);
    await page.mouse.up();
    const frames = [];
    for (let i = 0; i < 20; i += 1) {
      await page.clock.fastForward(17);
      frames.push((await look(page)).frames);
    }
    frames.slice(1).forEach((now, i) => expect(now, frames.join()).toBeGreaterThan(frames[i]));
  });

  test("the forest stops under a panel pulled right up, and goes on when it comes down", async ({ page }) => {
    await open(page, "/places/", { engine: "real", motion: true });
    await page.evaluate(() => { placesMap3d.opened = true; });
    // Making the whole forest on a busy machine that draws in software takes longer than an assertion waits.
    await page.waitForFunction(() => placesMap3d.mode === "forest");
    const drag = async (to) => {
      const { y } = await page.locator("#inspector").boundingBox();
      await page.mouse.move(195, y + 12);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) await page.mouse.move(195, y + 12 + ((to - y - 12) * i) / 8);
      await page.mouse.up();
    };
    const drawing = async () => {
      const { frames } = await look(page);
      await waitForFrames(page, 20);
      return (await look(page)).frames > frames;
    };
    expect(await drawing()).toBe(true);
    await drag(30);
    await expect.poll(drawing).toBe(false);
    await drag(400);
    await expect.poll(drawing).toBe(true);
  });

  test("a town page left alone draws a few frames a second, and all of them again when it is touched", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    // A third of a second of a 60 a second display.
    const drawn = async () => {
      const before = (await look(page)).frames;
      for (let i = 0; i < 20; i += 1) await page.clock.fastForward(1000 / 60);
      return (await look(page)).frames - before;
    };
    // Whichever of the few frames it is in the middle of, or just drew.
    for (let after = 0; after < 6; after += 1) {
      await page.clock.fastForward(5000);
      expect(await drawn()).toBeLessThanOrEqual(5);
      for (let i = 0; i < after; i += 1) await page.clock.fastForward(1000 / 60);
      await page.evaluate(() => { state.viewport.tx += 5; requestDraw(); });
      const touched = await drawn();
      expect(touched, `${after} frames on`).toBeGreaterThanOrEqual(9);
      expect(touched).toBeLessThanOrEqual(12);
    }
  });

  test("the map's pins are looked at once a pan is over, not in every frame of it", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    await film(page, (at) => at.clear, 10);
    await page.evaluate(() => {
      window.__looks = 0;
      let { painted } = placesMap3d;
      Object.defineProperty(placesMap3d, "painted", { get() { window.__looks += 1; return painted; }, set(markers) { painted = markers; } });
    });
    const looks = () => page.evaluate(() => window.__looks);
    for (let i = 0; i < 20; i += 1) {
      await page.evaluate(() => { state.viewport.tx += 6 * pixelRatio(); requestDraw(); });
      await page.clock.fastForward(17);
    }
    expect(await looks()).toBe(0);
    for (let i = 0; i < 20; i += 1) await page.clock.fastForward(17);
    // And again for a later paint in the same place, but no more than that.
    expect(await looks()).toBeGreaterThan(0);
    expect(await looks()).toBeLessThan(4);
  });

  test("cows that arrive after the forest take the places of the ones drawn before them, with nothing made again", async ({ page }) => {
    await openMoving(page, "/places/");
    const herds = await page.evaluate(() => {
      const cows = state.cows;
      state.cows = [];
      requestDraw();
      window.__cows = cows;
      return cows.length;
    });
    expect(herds).toBeGreaterThan(0);
    const real = (at) => at.herds.some((count) => count > 0);
    await film(page, (at) => !real(at), 200);
    await page.evaluate(() => { state.cows = window.__cows; requestDraw(); });
    const frames = await film(page, real, 200);
    expect(frames.every((at) => at.opacity === 1 && at.covering)).toBe(true);
    expect(await sameMap(page)).toBe(true);
  });

  test("cows that arrive after a town page is up come onto it, with nothing made again", async ({ page }) => {
    await openMoving(page, "/places/loughton/");
    const herds = (at) => at.herds.filter((count) => count > 0).length;
    const there = herds(await look(page));
    expect(there).toBeGreaterThan(0);
    await page.evaluate(() => { window.__cows = state.cows; state.cows = []; requestDraw(); });
    await film(page, (at) => herds(at) === 0, 200);
    await page.evaluate(() => { state.cows = window.__cows; requestDraw(); });
    const frames = await film(page, (at) => herds(at) === there, 200);
    expect(frames.every((at) => at.opacity === 1 && at.mode === "town:loughton")).toBe(true);
    expect(await sameMap(page)).toBe(true);
  });

  test("a panel that closes or opens takes the forest with it, with no jump", async ({ page }) => {
    await openMoving(page, "/places/");
    const place = () => page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
    for (const minimized of [true, false]) {
      const steps = [await place()];
      await page.evaluate((small) => setInspectorMinimized(small), minimized);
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

  test("Back while another town is waiting to be gone into carries on back to the forest", async ({ page }) => {
    await openMoving(page, "/places/");
    await tapTown(page);
    await film(page, landed("loughton"));
    await back(page);
    await film(page, (at) => at.p < 0.7);
    await page.evaluate(() => chooseTown("epping"));
    const waiting = (await film(page, (at) => at.mode === "town:epping", 5)).at(-1);
    expect(waiting.slug).toBe("loughton");
    await back(page);
    const frames = [waiting, ...await film(page, onForest)];
    // A frame's worth at a time, all the way: no cut.
    frames.slice(1).forEach((now, i) => expect(frames[i].p - now.p, frames.map((at) => at.p).join()).toBeLessThan(0.2));
    expect(frames.every((at) => at.slug !== "epping")).toBe(true);
    await expectForest(page);
  });

  test("a forest come back to after a while on a town page gets its sharp ground little by little", async ({ page }) => {
    await openMoving(page, "/places/");
    expect((await look(page)).sharp).toBe(1);
    await tapTown(page);
    await film(page, landed("loughton"));
    await page.clock.fastForward(16000);
    expect((await look(page)).sharp).toBe(0);
    await back(page);
    const frames = await film(page, (at) => onForest(at) && at.sharp === 1, 400);
    expect(frames.filter((at) => at.sharp > 0 && at.sharp < 1).length).toBeGreaterThan(3);
  });
});

// Two pixels to a CSS pixel, so there is a finer picture to step down from. That is slow to draw in software, so the screen is small.
test.describe("The 3D Places map, moving on a sharp display", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 390, height: 600 } });

  test("the step to a plainer picture leaves the forest and the names on it in every frame", async ({ page }) => {
    // What a canvas holds is thrown away once it has been shown, unless it is asked for like this.
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function context(kind, options) { return getContext.call(this, kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options); };
    });
    await openMoving(page, "/places/");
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
    // The signs at the ends of the lines come back once the forest is still.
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

for (const theme of ["light", "dark"]) {
  test.describe(`The 3D Places map, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
    });
    const suffix = theme === "dark" ? "-dark" : "";

    test(`snapshot: the whole forest in 3D, ${theme}`, async ({ page }) => {
      await open(page, "/places/", { engine: "real" });
      await page.waitForFunction(() => placesMap3d.mode === "forest" && placesMap3d.map.covering);
      // The forest is the engine's own picture; the app's loading strip comes and goes with data it does not draw from.
      await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-forest${suffix}.png`);
    });

    test(`snapshot: a town page with its 3D companion, ${theme}`, async ({ page }) => {
      await open(page, "/places/loughton/", { engine: "real" });
      await page.waitForFunction(() => placesMap3d.mode === "town:loughton" && !state.viewportAnimationTo);
      await expect(page.locator("#loadingOverlay")).toBeHidden();
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(`places-3d-town${suffix}.png`);
    });
  });
}
