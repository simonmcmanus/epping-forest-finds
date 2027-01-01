// @ts-check
// The Community screen on the 3D Places map (js/places-map.js): the forest with the reader's own pins, their checks and the
// places and veteran trees of their visit history, framed by the camera. The journeys use a stand-in engine (what the app
// shows and asks of it); the framing and the snapshots use the real one, which headless Chromium draws in software, so these
// set window.__placesMap3dForce.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, settleMapIconsAndDraw, steadyConnection } = require("./helpers");

const ENGINE = /\/js\/places-map-3d\.js/;
const NOW = new Date("2026-06-15T10:00:00Z");

// A stand-in that puts every [lon, lat] on the screen by a straight projection of the forest into the top of it. A click is a
// tap: on a pin of the app's, or else on Loughton.
const FAKE_ENGINE = `window.PlacesMap3d = { create: async (host) => {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  const fake = window.__fake3d = { calls: [], own: [] };
  const show = (on) => { canvas.style.pointerEvents = on ? "auto" : "none"; canvas.style.opacity = on ? "1" : "0"; map.covering = on; };
  // Clear of the panel: across a phone, and left of a wide screen's.
  const place = (lon, lat) => [canvas.clientWidth * (canvas.clientWidth > 900 ? 0.1 + 0.5 * (lon + 0.06) / 0.2 : 0.1 + 0.8 * (lon + 0.06) / 0.2), 80 + 200 * (51.72 - lat) / 0.17];
  canvas.addEventListener("click", (event) => {
    const at = canvas.getBoundingClientRect();
    const pin = host.pin(event.clientX - at.left, event.clientY - at.top);
    if (pin) pin();
    else host.onTown("loughton", { x: 1, y: 1 });
  });
  const map = {
    covering: false,
    slugs: loadedTowns().map((town) => town.slug),
    has: () => true,
    prepare: () => Promise.resolve(true),
    monuments: () => [],
    own(places) { fake.own.push(places); },
    async open() { fake.calls.push("open"); show(true); return true; },
    async enter(where) { fake.calls.push("enter:" + where.slug); show(true); return true; },
    async drop() { show(false); return true; },
    async visit() { show(true); return true; },
    async leave() { fake.calls.push("leave"); show(true); return true; },
    async hide() { fake.calls.push("hide"); show(false); return true; },
    home() { fake.calls.push("home"); return true; },
    place, cow: () => null, nearer: () => false, hop() {}, choose() {}, you: () => null,
    lens: { key: "here", scale: 8, lean: 0.7, nearer: 10, at: [0, 0], moving: false },
    springs: (slugs) => slugs.map(() => ({ at: [180, 160], up: true })),
    live() {}, buses() {}, hit: () => null, point() {}, named() {}, mapDrawn() {}, fresh() {}, resize() {},
    destroy() { canvas.remove(); },
  };
  return map;
} };`;

// Places and trees of the reader's own, far apart on the forest, found in the loaded data so that no place fact is here.
const OWN = () => {
  const named = state.landmarks.filter((place) => place.id != null && place.findSlug && !isEventCategory(place) && townForPoint(loadedTowns(), place.longitude, place.latitude));
  const inTown = (slug) => named.find((place) => townForPoint(loadedTowns(), place.longitude, place.latitude).slug === slug);
  const [a, b] = [inTown("epping"), inTown("chingford")];
  const tree = state.trees.find((one) => one.recordNumber != null && townForPoint(loadedTowns(), one.longitude, one.latitude)?.slug === "loughton");
  const pick = (place) => ({ key: placeHashKey(place), lat: place.latitude, lon: place.longitude, name: place.name, path: place.findSlug });
  return { a: pick(a), b: pick(b), tree: { key: treeVisitKey(tree), record: tree.recordNumber, lat: tree.latitude, lon: tree.longitude } };
};

const stage = (page) => page.locator("#placesMapStage");
const visit = { count: 1, firstAt: Date.parse("2026-06-01T10:00:00Z"), lastAt: Date.parse("2026-06-01T10:00:00Z") };

// Opens the app with no history, then gives it some (`history` says which) and opens `path` afresh.
async function open(page, path, { engine = "fake", history = ["visits", "check"], enabled = true, flat = false, drawn = false } = {}) {
  await page.clock.setFixedTime(NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/api/community/overlay*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
  await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
  // These journeys exercise the explicit Always view, not the Auto default (flat on Community).
  // The flat cases select Off so their pin assertions retain their stated mode.
  await page.addInitScript((flat) => {
    localStorage.setItem("ff-3d-off-v1", flat ? "1" : "0");
    if (!flat) window.__placesMap3dForce = true;
  }, flat);
  if (engine === "fake") await page.route(ENGINE, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE }));
  // The real engine does all but the drawing itself unless the picture is looked at.
  if (engine === "real" && !drawn) {
    await page.addInitScript(() => {
      for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) WebGL2RenderingContext.prototype[name] = () => {};
    });
  }
  const ready = () => page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false && state.trees.length > 0 && Boolean(loadedTowns()));
  await page.goto("/nearby");
  await ready();
  const own = await page.evaluate(OWN);
  await page.evaluate(({ own, history, visit, enabled }) => {
    const log = {};
    if (history.includes("visits")) for (const key of [own.a.key, own.b.key, own.tree.key]) log[key] = visit;
    localStorage.setItem("ff-visit-log-v1", JSON.stringify(log));
    if (!enabled) localStorage.setItem("ff-visit-log-enabled-v1", "0");
    // The tree has been verified as well, and there is a check of a tree far from the forest.
    if (history.includes("check")) {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [`tree:${own.tree.record}`]: { id: "r1", status: "VERIFIED", ts: Date.now() - 60000, lat: own.tree.lat, lon: own.tree.lon, name: "A tree" },
        "tree:999999": { id: "r2", status: "VERIFIED", ts: Date.now() - 90000, lat: 57.1, lon: -4.2, name: "A far tree" },
      }));
    }
  }, { own, history, visit, enabled });
  await page.goto(path);
  await ready();
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
  return own;
}

// What the pins over the 3D map are: each mark's kind and what it stands for.
const pins = (page) => page.evaluate(() => (placesMapPinned() ? placesMap3d.painted.flatMap((marker) => marker.items.map((mark) => mark.kind)).sort() : []));
const framed = (page) => page.evaluate(() => window.__fake3d.own.at(-1));
const has = (places, at) => places.some(([lon, lat]) => Math.abs(lon - at.lon) < 1e-6 && Math.abs(lat - at.lat) < 1e-6);
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));

test.describe("Community on the 3D map", () => {
  test("Community shows the forest with a pin for each place visited or checked, and frames those on the forest @desktop", async ({ page }) => {
    const own = await open(page, "/community");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    // The tree that was both visited and verified has the one pin, its check's; the far check is a pin too, but not framed.
    await expect.poll(() => pins(page)).toEqual(["verified", "verified", "visited", "visited"]);
    const places = await framed(page);
    expect(places).toHaveLength(3);
    for (const at of [own.a, own.b, own.tree]) expect(has(places, at)).toBe(true);
    await expect(page.locator(".community-legend")).toHaveText(/On the map:\s*Verified\s*Visited/);
  });

  test("a tap on a pin opens its place, and a tap on open land or a town stays on Community @desktop", async ({ page }) => {
    const own = await open(page, "/community");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await expect.poll(() => pins(page)).toContain("visited");
    // Empty ground: the stand-in calls this a tap on Loughton.
    await page.mouse.click(30, 100);
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(/\/community$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    const at = await page.evaluate(({ lon, lat }) => {
      const [x, y] = placesMap3d.map.place(lon, lat);
      const box = placesMapStage().getBoundingClientRect();
      return { x: box.left + x, y: box.top + y - 20 };
    }, own.a);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator("#inspectorTitle")).toHaveText(own.a.name);
    await page.goBack();
    await expect(page).toHaveURL(/\/community$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
  });

  test("Community is the 3D forest from Places, a town and Nearby, and Back and Forward keep it so @desktop", async ({ page }) => {
    await open(page, "/places/");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).not.toHaveAttribute("data-pins", "");
    await page.locator("#reportToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    expect((await framed(page)).length).toBe(3);
    // Back to Places: all of the forest, with no pins.
    await page.locator("#inspectorBack").click();
    await expect(page.locator("[data-forest-panel]")).toHaveCount(1);
    await expect(stage(page)).not.toHaveAttribute("data-pins", "");
    expect(await framed(page)).toBeNull();
    if (await page.locator("#inspector.minimized").count()) await page.locator("#inspectorDragHandle").click();
    await page.locator('[data-forest-town="epping"]').click();
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.locator("#reportToggle").click();
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await page.goBack();
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await page.goForward();
    await expect(page).toHaveURL(/\/community$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    // And from Nearby, which is the flat map.
    await page.goto("/nearby");
    await expect(stage(page)).not.toHaveAttribute("data-mode", "forest");
    await page.locator("#reportToggle").click();
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(stage(page)).toHaveAttribute("data-mode", /hidden|leaving/);
  });

  test("pins at one spot, which no zoom can part, are spread round it on a tap, and each opens @desktop", async ({ page }) => {
    const own = await open(page, "/community", { history: ["visits"] });
    // One visited place, and a new tree added at its very spot.
    await page.evaluate(({ key, lat, lon }) => {
      localStorage.setItem("ff-visit-log-v1", JSON.stringify({ [key]: { count: 1, firstAt: 1, lastAt: 1 } }));
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ "new:abc123": { id: "n1", status: "NEW_TREE", ts: Date.now(), lat, lon, name: "New tree" } }));
      communityMarksInvalidate();
      communityMarksChanged();
    }, own.a);
    await expect.poll(() => page.evaluate(() => placesMap3d.painted.map((marker) => marker.items.length))).toEqual([2]);
    const at = await page.evaluate(() => {
      const [box] = placesMapPinBoxes();
      const stageBox = placesMapStage().getBoundingClientRect();
      return { x: stageBox.left + box.x + box.w / 2, y: stageBox.top + box.y + box.h / 2 };
    });
    await page.mouse.click(at.x, at.y);
    const spread = page.getByRole("group", { name: "2 places at this spot" });
    await expect(spread.getByRole("button")).toHaveCount(2);
    await spread.getByRole("button", { name: own.a.name }).click();
    await expect(page.locator("#inspectorTitle")).toHaveText(own.a.name);
    await expect(spread).toHaveCount(0);
  });

  test("a mark with nothing to open stays a pin when its group is spread @desktop", async ({ page }) => {
    const own = await open(page, "/community", { history: ["visits"], flat: true });
    // One visited place, and an added tree with no tag at its very spot.
    await page.evaluate(({ key, lat, lon }) => {
      localStorage.setItem("ff-visit-log-v1", JSON.stringify({ [key]: { count: 1, firstAt: 1, lastAt: 1 } }));
      localStorage.setItem("ff-community-local-v1", JSON.stringify({ [`new:${lat},${lon}`]: { id: "n1", status: "NEW_TREE", ts: Date.now(), lat, lon, name: "New tree" } }));
      communityMarksInvalidate();
      communityMarksChanged();
    }, own.a);
    const painted = () => page.evaluate(() => mapMarkersToPaint(worldToScreen, false).map((marker) => marker.items.map((mark) => mark.kind).sort().join()));
    await expect.poll(painted).toEqual(["added,visited"]);
    // As a tap on the group does where no zoom can part it.
    await page.evaluate(() => pinSpreadOwn(mapMarkersToPaint(worldToScreen, false)[0]));
    await expect(page.getByRole("group", { name: "1 place at this spot" }).getByRole("button", { name: own.a.name })).toBeVisible();
    expect(await painted()).toEqual(["added"]);
  });

  test("Settings opened from Community keeps the forest behind it, without the pins @desktop", async ({ page }) => {
    await open(page, "/community");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await page.locator("#settingsToggle").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).not.toHaveAttribute("data-pins", "");
  });

  test("with visit history off there are no Visited pins @desktop", async ({ page }) => {
    await open(page, "/community", { enabled: false });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect.poll(() => pins(page)).toEqual(["verified", "verified"]);
    await expect(page.locator(".community-legend")).not.toContainText("Visited");
  });

  test("with the 3D view off the flat Community map has the Visited pins @desktop", async ({ page }) => {
    const own = await open(page, "/community", { flat: true });
    await expect(page.locator(".community-legend")).toContainText("Visited");
    await expect(stage(page)).not.toHaveAttribute("data-mode", "forest");
    await expect.poll(() => page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).flatMap((m) => m.items.map((mark) => mark.kind)).filter((kind) => kind === "visited").length)).toBe(2);
    expect(await page.evaluate(({ lat, lon }) => communityMapMarks({ ownOnly: true }).some((m) => m.lat === lat && m.lon === lon), own.a)).toBe(true);
  });

  // Every own pin on the land stands in the part of the map that no panel covers, and not on top of one spot by zooming in
  // absurdly far.
  const outside = (page) => page.evaluate(() => {
    const boxes = placesMapPinBoxes();
    const stageBox = placesMapStage().getBoundingClientRect();
    const panel = els.inspector.getBoundingClientRect();
    // A phone's sheet is across the bottom; a wide screen's panel is down one side.
    const sheet = isBottomSheetLayout();
    const onRight = !sheet && panel.left + panel.width / 2 > stageBox.left + stageBox.width / 2;
    const free = {
      left: sheet || onRight ? 0 : panel.right - stageBox.left, top: 0,
      right: onRight ? panel.left - stageBox.left : stageBox.width, bottom: sheet ? panel.top - stageBox.top : stageBox.height,
    };
    return placesMap3d.painted.map((marker, i) => ({ kinds: marker.items.map((mark) => mark.kind), far: marker.items.some((mark) => mark.latitude > 55), box: boxes[i] }))
      .filter(({ far, box }) => !far && !(box.x >= free.left && box.y >= free.top && box.x + box.w <= free.right && box.y + box.h <= free.bottom));
  });
  const resting = (page) => page.waitForFunction(() => {
    const map = placesMap3d.map;
    return Boolean(map) && !map.state.moving && !map.lens.moving && placesMapPinned() && placesMap3d.painted.length > 0 && !crowdWorking();
  }, undefined, { timeout: 90000 });

  test("the camera frames every own pin in the free part of the screen, and Back to my places returns to it @desktop", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real" });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await resting(page);
    await expect.poll(() => outside(page)).toEqual([]);
    await expect(page.locator("#walkBackButton")).toBeHidden();
    const rest = await page.evaluate(() => placesMap3d.map.state.dist);
    // Zoomed out to the whole forest, and back.
    const { width } = page.viewportSize();
    await page.mouse.move(width > 900 ? width / 3 : width / 2, 150);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist)).toBeGreaterThan(rest * 1.15);
    await page.getByRole("button", { name: "Back to my places" }).click();
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist), { timeout: 30000 }).toBeLessThan(rest * 1.02);
    await expect(page.locator("#walkBackButton")).toBeHidden();
  });

  test("one pin alone is framed with the land round it @desktop", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real", history: [] });
    await expect(stage(page)).toHaveAttribute("data-mode", /forest|still/, { timeout: 60000 });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    const whole = await page.waitForFunction(() => placesMap3d.map && !placesMap3d.map.state.moving && placesMap3d.map.state.dist).then((at) => at.jsonValue());
    // A visit that arrives while the screen is open.
    await page.evaluate(() => {
      const place = state.landmarks.find((one) => one.id != null && !isEventCategory(one) && townForPoint(loadedTowns(), one.longitude, one.latitude)?.slug === "epping");
      localStorage.setItem("ff-visit-log-v1", JSON.stringify({ [placeHashKey(place)]: { count: 1, firstAt: 1, lastAt: 1 } }));
      communityMarksInvalidate();
      communityMarksChanged();
    });
    await resting(page);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.state.dist), { timeout: 30000 }).toBeLessThan(whole * 0.7);
    await expect.poll(() => outside(page)).toEqual([]);
    // No nearer than shows the streets round it: the span of the frame is some hundreds of metres.
    const span = await page.evaluate(() => {
      const places = placesMapOwnSpan(placesMapOwnPlaces());
      return distanceMetres(Math.min(...places.map((p) => p[1])), 0, Math.max(...places.map((p) => p[1])), 0);
    });
    expect(span).toBeGreaterThan(500);
  });

  // Comes to rest on the real engine: the camera still, and the pins painted.
  const town = (page) => page.evaluate(() => (placesMap3d.mode.startsWith("town:") ? placesMap3d.mode : placesMapStage().dataset.mode));
  // The wheel has been heard and the camera has come to rest after it.
  const still = async (page) => {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForFunction(() => !placesMap3d.map.state.moving && !placesMap3d.map.lens.moving, undefined, { timeout: 60000 });
  };
  const wheelAt = async (page, at, delta, until) => {
    await page.mouse.move(at[0], at[1]);
    for (let i = 0; i < 40 && !(await until()); i++) {
      await page.mouse.wheel(0, delta);
      await still(page);
    }
  };
  // Still, and on the screen what the app last asked for.
  const resting0 = async (page) => {
    await page.waitForFunction(() => placesMapScreen().split(":")[0] === placesMap3d.mode.split(":")[0], undefined, { timeout: 60000 });
    await still(page);
  };
  // What the app has asked to have on the screen, which may still be on its way.
  const asked = (page) => page.evaluate(() => placesMapScreen());
  // The forest with a pin of the reader's in Loughton and others elsewhere, where Loughton is not made yet and its making is
  // what `making` returns: the engine's own answers, but for that one town.
  const overLoughton = async (page, making) => {
    await open(page, "/community", { engine: "real" });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await resting(page);
    await checked(page);
    await expect.poll(async () => (await pins(page)).length).toBe(4);
    await resting(page);
    await page.evaluate((body) => {
      const { map } = placesMap3d;
      const [has, prepare] = [map.has, map.prepare];
      const not = window.__notMade = { asked: 0, made: false };
      map.has = (part) => (part === "town:loughton" && !not.made ? false : has(part));
      map.prepare = (part) => (part === "town:loughton" && !not.made ? (not.asked++, new Function("not", body)(not)) : prepare(part));
    }, making);
  };

  test("drawing back before a town is ready leaves the forest as it is, when it is ready too", async ({ page }) => {
    test.slow();
    await overLoughton(page, "return new Promise((resolve) => { not.arrive = () => { not.made = true; resolve(true); }; });");
    await wheelAt(page, await where(page, STATION), -200, async () => (await asked(page)) === "town:loughton");
    expect(await asked(page)).toBe("town:loughton");
    await wheelAt(page, await where(page, STATION), 200, async () => (await asked(page)) === "forest");
    expect(await asked(page)).toBe("forest");
    await page.evaluate(() => window.__notMade.arrive());
    await still(page);
    expect(await town(page)).toBe("forest");
    expect(await page.evaluate(() => placesMap3d.map.state.up)).toBeNull();
  });

  test("a town whose files do not come leaves the forest in 3D, and is raised once the phone is back online", async ({ page }) => {
    test.slow();
    await overLoughton(page, "return not.back ? (not.made = true, Promise.resolve(true)) : Promise.reject(new TypeError('Failed to fetch'));");
    await wheelAt(page, await where(page, STATION), -200, async () => (await page.evaluate(() => window.__notMade.asked)) > 0);
    await expect.poll(() => asked(page), { timeout: 30000 }).toBe("forest");
    await still(page);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest");
    await expect(stage(page)).toHaveAttribute("data-pins", "");
    await page.evaluate(() => { window.__notMade.back = true; window.dispatchEvent(new Event("online")); });
    await expect.poll(() => town(page), { timeout: 90000 }).toBe("town:loughton");
  });

  test("a reader with no marks of their own who has zoomed into a town is offered the whole forest", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real", history: [] });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await page.waitForFunction(() => placesMap3d.map && !placesMap3d.map.state.moving && !placesMap3d.still, undefined, { timeout: 90000 });
    await wheelAt(page, await where(page, STATION), -200, async () => (await asked(page)) === "town:loughton");
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("town:loughton");
    await resting0(page);
    // Into a building's page and back: the town is still not where it was first seen from.
    const [building] = await buildings(page);
    await page.mouse.click(building.x, building.y);
    await expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 60000 });
    await page.goBack();
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("town:loughton");
    await resting0(page);
    await expect(page.getByRole("button", { name: "Whole forest" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to my places" })).toBeHidden();
  });


  // A check of the reader's at Loughton station, well inside its town.
  const STATION = { lat: 51.6417, lon: 0.0555 };
  const checked = (page, others = true, at = STATION) => page.evaluate(({ at, others }) => {
    const log = others ? JSON.parse(localStorage.getItem("ff-community-local-v1") || "{}") : {};
    log["tree:999998"] = { id: "r3", status: "VERIFIED", ts: Date.now() - 30000, ...at, name: "A tree" };
    localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
    communityMarksInvalidate();
    communityMarksChanged();
  }, { at, others });
  const where = (page, at) => page.evaluate(({ lon, lat }) => {
    const [x, y] = placesMap3d.map.place(lon, lat);
    const { left, top } = placesMapStage().getBoundingClientRect();
    return [left + x, top + y];
  }, at);

  test("zooming in at a pin raises its town with its buildings and only the reader's pins, and zooming out brings back the forest with all of them", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real" });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await resting(page);
    await checked(page);
    await expect.poll(async () => (await pins(page)).length).toBe(4);
    await resting(page);
    const all = await pins(page);
    const before = await where(page, STATION);
    await wheelAt(page, before, -200, async () => (await town(page)) === "town:loughton");
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("town:loughton");
    await resting(page);
    // The town stands as on its own page, with its painted buildings, and the address and the panel are Community's still.
    await expect.poll(() => page.evaluate(() => placesMap3d.map.monuments("loughton").length), { timeout: 60000 }).toBeGreaterThan(0);
    await expect(page).toHaveURL(/\/community$/);
    expect(await page.evaluate(() => communityScreenOpen() && placesMapMine())).toBe(true);
    expect(await pins(page)).toEqual(all);
    // It is still in sight, not jumped away from.
    const after = await where(page, STATION);
    const { width, height } = page.viewportSize();
    expect(after[0] > 0 && after[0] < width && after[1] > 0 && after[1] < height).toBe(true);
    await expect(page.getByRole("button", { name: "Back to my places" })).toBeVisible();
    await wheelAt(page, after, 200, async () => (await town(page)) === "forest");
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("forest");
    await resting(page);
    expect(await pins(page)).toEqual(all);
    await expect(page).toHaveURL(/\/community$/);
  });

  test("pins that are all in one town have it raised, and Explore leaves it for the whole forest", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real", history: [] });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await checked(page, false);
    await expect.poll(() => town(page), { timeout: 90000 }).toBe("town:loughton");
    await resting(page);
    expect((await pins(page)).length).toBe(1);
    await expect(page.locator("#walkBackButton")).toBeHidden();
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
  });

  test("snapshot: Community with a town raised among the reader's pins", async ({ page }) => {
    test.slow();
    await open(page, "/community", { engine: "real", drawn: true, history: [] });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await checked(page, false);
    await expect.poll(() => town(page), { timeout: 90000 }).toBe("town:loughton");
    await resting(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("community-3d-town.png", { fullPage: false, maxDiffPixelRatio: 0.02 });
  });

  // Community with Loughton raised among one pin of the reader's, at the station.
  const raised = async (page, at = STATION) => {
    await open(page, "/community", { engine: "real", history: [] });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await checked(page, false, at);
    await expect.poll(() => town(page), { timeout: 90000 }).toBe("town:loughton");
    await resting(page);
    await expect.poll(() => page.evaluate(() => placesMap3d.map.monuments("loughton").length), { timeout: 60000 }).toBeGreaterThan(0);
  };
  // How the town is seen: from how far, and where the reader's check at the station is on the screen.
  const look = async (page, at = STATION) => ({ dist: await page.evaluate(() => placesMap3d.map.state.dist), at: await where(page, at) });
  // Buildings of the raised town that are painted, clear of the panel and of every pin: where each is tapped, and its page.
  const buildings = (page) => page.evaluate(() => {
    const box = placesMapStage().getBoundingClientRect();
    const pins = placesMapPinned() ? placesMapPinBoxes() : [];
    const built = new Set(placesMap3d.map.monuments("loughton").map((mark) => mark.link));
    return placesMap3d.map.spots().filter(({ t, link }) => t === "loughton" && link !== "/places/loughton/" && built.has(link))
      .map(({ link, at, top }) => ({ link, x: box.left + (at[0] + top[0]) / 2, y: box.top + (at[1] + top[1]) / 2, sx: (at[0] + top[0]) / 2, sy: (at[1] + top[1]) / 2, foot: at }))
      .filter(({ x, y, sx, sy }) => document.elementFromPoint(x, y)?.closest("#placesMapStage") && !pins.some((pin) => sx > pin.x - 10 && sx < pin.x + pin.w + 10 && sy > pin.y - 10 && sy < pin.y + pin.h + 10))
      // The ones in the middle of what shows first: each is there whole.
      .sort((a, b) => Math.hypot(a.sx - box.width / 2, a.sy - box.height / 3) - Math.hypot(b.sx - box.width / 2, b.sy - box.height / 3));
  });
  const backOnCommunity = async (page, before, anchor = STATION) => {
    await page.goBack();
    await expect(page).toHaveURL(/\/community$/);
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("town:loughton");
    await resting(page);
    await expect.poll(async () => Math.abs(Math.log((await look(page, anchor)).dist / before.dist)), { timeout: 30000 }).toBeLessThan(0.03);
    const after = await look(page, anchor);
    expect(Math.hypot(after.at[0] - before.at[0], after.at[1] - before.at[1])).toBeLessThan(12);
    expect((await pins(page)).length).toBe(1);
  };

  test("a tap on a building of the raised town opens its place as on Explore, and Back returns to the raised town @desktop", async ({ page, isMobile }) => {
    test.slow();
    await raised(page);
    const before = await look(page);
    const [building] = await buildings(page);
    if (!isMobile) {
      await page.mouse.move(building.x, building.y);
      await expect.poll(() => page.locator("#placesMapStage canvas").first().evaluate((canvas) => canvas.style.cursor)).toBe("pointer");
      await page.mouse.click(building.x, building.y);
    } else await page.touchscreen.tap(building.x, building.y);
    await expect.poll(() => { const { pathname, hash } = new URL(page.url()); return pathname + hash; }).toBe(building.link);
    await expect(stage(page)).toHaveAttribute("data-mode", "place", { timeout: 60000 });
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Community");
    await backOnCommunity(page, before);
  });

  test("a tap on woodland of the raised town opens its tree pointers, and Back returns to the raised town @desktop", async ({ page, isMobile }) => {
    test.slow();
    // The tagged oak 18236 is inside the actual woodland, unlike the station's streets.
    const anchor = { lat: 51.6532421, lon: 0.0544114 };
    await raised(page, anchor);
    const before = await look(page, anchor);
    // Find exposed woodland ground using real tree coordinates, not the density or size of painted trees.
    const wood = await page.evaluate(({ lat, lon }) => {
      const stageEl = placesMapStage();
      const box = stageEl.getBoundingClientRect();
      const canvas = stageEl.querySelector("canvas");
      const pins = placesMapPinBoxes();
      const candidates = state.trees.filter((tree) => Math.abs(tree.latitude - lat) < 0.002 && Math.abs(tree.longitude - lon) < 0.003);
      for (const tree of candidates) {
        const at = placesMap3d.map.place(tree.longitude, tree.latitude);
        if (!at) continue;
        const [x, y] = at;
        if (document.elementFromPoint(box.left + x, box.top + y) !== canvas) continue;
        if (pins.some((pin) => x > pin.x - 12 && x < pin.x + pin.w + 12 && y > pin.y - 12 && y < pin.y + pin.h + 12)) continue;
        if (placesMap3d.map.hit(x, y)?.kind === "trees") return { x: box.left + x, y: box.top + y };
      }
      return null;
    }, anchor);
    expect(wood, "exposed woodland ground reachable from Community").not.toBeNull();
    if (isMobile) await page.touchscreen.tap(wood.x, wood.y);
    else await page.mouse.click(wood.x, wood.y);
    await expect(page).toHaveURL(/\/places\/loughton\/nearby\/\?show=trees$/);
    await expect(stage(page)).toHaveAttribute("data-mode", "town");
    await expect.poll(() => page.evaluate(() => placesMap3d.painted
      .some((pin) => pin.itemType === "tree" && pin.items.some((tree) => tree.recordNumber != null)))).toBe(true);
    await backOnCommunity(page, before, anchor);
  });

  test("a pin of the reader's keeps the tap from a building beneath it @desktop", async ({ page }) => {
    test.slow();
    await raised(page);
    const [building] = await buildings(page);
    // A new tree added where that building stands.
    await page.evaluate(({ link }) => {
      const place = state.landmarks.find((one) => placesMapLinks(one).includes(link));
      const log = JSON.parse(localStorage.getItem("ff-community-local-v1"));
      log["new:abc123"] = { id: "n1", status: "NEW_TREE", ts: Date.now(), lat: place.latitude, lon: place.longitude, name: "New tree" };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
      communityMarksInvalidate();
      communityMarksChanged();
    }, building);
    await expect.poll(async () => (await pins(page)).includes("added")).toBe(true);
    await resting(page);
    // On the pin's own box, over the building.
    const at = await page.evaluate(() => {
      const i = placesMap3d.painted.findIndex((marker) => marker.items.some((mark) => mark.kind === "added"));
      const pin = placesMapPinBoxes()[i];
      const box = placesMapStage().getBoundingClientRect();
      return { x: box.left + pin.x + pin.w / 2, y: box.top + pin.y + pin.h * 0.6 };
    });
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(/#addedtree=|abc123/);
  });

  test("two fingers spreading apart on the forest raise the town they spread over", async ({ page, isMobile }) => {
    test.skip(!isMobile, "fingers are a phone's");
    test.slow();
    await open(page, "/community", { engine: "real" });
    await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
    await resting(page);
    await checked(page);
    await expect.poll(async () => (await pins(page)).length).toBe(4);
    await resting(page);
    const touch = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
    for (let turn = 0; turn < 8 && (await town(page)) !== "town:loughton"; turn++) {
      const [x, y] = await where(page, STATION);
      const apart = (half) => [{ x: x - half, y, id: 0 }, { x: x + half, y, id: 1 }];
      await send("touchStart", apart(20));
      for (let i = 1; i <= 8; i++) {
        await send("touchMove", apart(20 + i * 10));
        await page.clock.fastForward(17);
      }
      await send("touchEnd", []);
      // The fling is over, and what it asked for (a town raised, or not) has arrived.
      await page.waitForFunction(() => {
        const map = placesMap3d.map;
        return Boolean(map) && placesMapScreen().split(":")[0] === placesMap3d.mode.split(":")[0] && !map.state.moving && !map.lens.moving;
      }, undefined, { timeout: 90000 });
    }
    await expect.poll(() => town(page), { timeout: 60000 }).toBe("town:loughton");
    await resting(page);
    expect((await pins(page)).length).toBe(4);
    await expect(page).toHaveURL(/\/community$/);
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: Community on the 3D forest with the reader's pins, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      test.slow();
      await open(page, "/community", { engine: "real", drawn: true });
      await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
      await resting(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`community-3d-pins-${theme}.png`, { fullPage: false, maxDiffPixelRatio: 0.02 });
    });

    test(`snapshot: Community on the 3D forest with no pins yet, ${theme}`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem("ff-theme", choice), theme);
      test.slow();
      await open(page, "/community", { engine: "real", drawn: true, history: [] });
      await expect(stage(page)).toHaveAttribute("data-mode", "forest", { timeout: 60000 });
      await page.waitForFunction(() => placesMap3d.map && !placesMap3d.map.state.moving && !placesMap3d.still, undefined, { timeout: 90000 });
      await expect(page).toHaveScreenshot(`community-3d-no-pins-${theme}.png`, { fullPage: false, maxDiffPixelRatio: 0.02 });
    });
  }
});
