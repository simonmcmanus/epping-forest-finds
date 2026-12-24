// @ts-check
// The 3D Places map (js/places-map.js with js/places-map-3d.js): /places/ grows into it, a tap opens a town, the town page
// keeps it as a companion, and wherever it cannot run the 2D towns map is the map. Headless Chromium draws in software,
// which gets the 2D map, so these set window.__placesMap3dForce. The journeys use a stand-in engine (what the app shows
// and asks of it); the snapshots use the real one.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

const ENGINE = /\/js\/places-map-3d\.js/;

// Draws nothing but its own canvas. A click on it does what window.__fake3d.pick says, as a real tap on a town, a
// building or a cow would.
const FAKE_ENGINE = `window.PlacesMap3d = { create: async (host) => {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  const fake = window.__fake3d = { calls: [], host, pick: { kind: "town", slug: "loughton" }, monuments: [], hit: null };
  const forest = (on) => { canvas.style.pointerEvents = on ? "auto" : "none"; canvas.style.opacity = on ? "1" : "0"; map.covering = on; };
  canvas.addEventListener("click", () => {
    const pick = fake.pick;
    if (pick.kind === "town") host.onTown(pick.slug, { x: 1, y: 1 });
    else if (pick.kind === "place") host.onPlace(pick.link, pick.id);
    else host.onCow(pick.serial);
  });
  const map = {
    covering: false,
    slugs: loadedTowns().map((town) => town.slug),
    monuments: () => fake.monuments,
    async open({ animate }) { fake.calls.push("open:" + animate); forest(true); },
    async enter(where) { fake.calls.push("enter:" + where.kind + ":" + (where.slug || where.id)); forest(false); },
    async leave() { fake.calls.push("leave"); forest(true); },
    companion(slug) { fake.calls.push("companion:" + slug); forest(false); },
    hit: () => fake.hit,
    hover() {}, mapDrawn() {}, resize() {}, pause() {}, resume() {},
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
    expect((await calls(page)).at(-1)).toBe("enter:town:loughton");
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
    expect((await calls(page)).slice(-2)).toEqual(["enter:town:epping", "leave"]);
    await page.goForward();
    await expectTownPage(page, "epping");
    expect((await calls(page)).at(-1)).toBe("enter:town:epping");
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

  test("a building opens that place's own page, and Back returns to the forest @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expectForest(page);
    const link = await page.evaluate(() => placePagePath(state.landmarks.find((place) => place.findSlug)));
    await page.evaluate((path) => { window.__fake3d.pick = { kind: "place", link: path, id: "a-building" }; }, link);
    await page.mouse.click(onTheMap(page).x, onTheMap(page).y);
    await expect(page).toHaveURL(new RegExp(link));
    await expect(stage(page)).toHaveAttribute("data-mode", "hidden");
    expect(await calls(page)).toContain("enter:place:a-building");
    expect(await page.evaluate(() => state.townChoosing)).toBe(false);
    await page.goBack();
    await expectForest(page);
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

  test("a station's sign is a green disc, with no blue bar @desktop", async ({ page }) => {
    await openReal(page, "/places/");
    const at = await page.evaluate(() => placesMap3d.map.spots().find((spot) => spot.id === "lopping-hall").at);
    await page.mouse.move(at[0], at[1] - 8);
    const colours = () => page.evaluate(() => {
      const canvas = document.querySelector(".places-map-3d-names");
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      const near = (i, [r, g, b]) => data[i + 3] === 255 && Math.abs(data[i] - r) < 6 && Math.abs(data[i + 1] - g) < 6 && Math.abs(data[i + 2] - b) < 6;
      let green = 0;
      let blue = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (near(i, [47, 107, 57])) green += 1;
        if (near(i, [0, 25, 168]) || near(i, [28, 63, 148])) blue += 1;
      }
      return { sign: green > 60, blue };
    });
    await expect.poll(colours).toEqual({ sign: true, blue: 0 });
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
