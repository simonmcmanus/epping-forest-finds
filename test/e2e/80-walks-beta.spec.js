/**
 * Walks are a beta feature (Community on): without it there is no Walks chip, tab, start pin or page, and
 * /towns/<town>/walks/ is the town page. spec/spec.md "Walks beta".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera } = require("./helpers");
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function panMap(page, dx, dy) {
  // Press on bare map: the first point on a coarse grid that is the canvas itself, not a card, banner or the sheet.
  const from = await page.evaluate(() => {
    const box = els.canvas.getBoundingClientRect();
    for (const fy of [0.45, 0.35, 0.55, 0.25, 0.65]) for (const fx of [0.3, 0.5, 0.7]) {
      const x = box.x + box.width * fx;
      const y = box.y + box.height * fy;
      if (document.elementFromPoint(x, y) === els.canvas) return { x, y };
    }
    return null;
  });
  expect(from, "some bare map to drag").not.toBeNull();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  await page.mouse.up();
}
// The far-from-the-forest card and the 3D prompt sit in the corner the button takes on a phone; answering them clears it.
/** How many of the open walk's route points and stops are outside the map the sheet leaves (0 = the whole route is in view). */
function routePointsOutsideVisibleMap(page, walkId = "loughton-pub-crawl") {
  return page.evaluate((id) => {
    const walk = loadedWalkById(id);
    const box = els.canvas.getBoundingClientRect();
    const f = box.width / state.canvasLogicalWidth;
    const sheet = els.inspector.getBoundingClientRect();
    const bottom = isBottomSheetLayout();
    return walkRoutePoints(walk).concat(walk.stops.map((stop) => [stop.lon, stop.lat])).filter(([lon, lat]) => {
      const at = worldToScreen(projectLonLat(lon, lat));
      const x = box.left + at.x * f;
      const y = box.top + at.y * f;
      return !(x >= 0 && y >= 0 && x <= window.innerWidth && y <= (bottom ? sheet.top : window.innerHeight) && (bottom || x <= sheet.left));
    }).length;
  }, walkId);
}

async function clearPrompts(page) {
  for (const name of ["OK", "Not now"]) {
    const answer = page.getByRole("button", { name, exact: true });
    if (await answer.first().isVisible()) await answer.first().click();
  }
}

async function open(page, urlPath, { beta }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  // Set before the helper's own default (it only fills the key when absent); the server's answer agrees.
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community })), beta);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
}

test.describe("walks beta guard", () => {
  test("without the beta the town page has no Walks tab and /towns/<town>/walks/ shows the town page", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { beta: false });
    await expect(page.locator("#inspectorTitle")).toContainText("Loughton");
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks, #inspectorBody .walk-card")).toHaveCount(0);
    await expect(page).toHaveURL(/\/towns\/loughton\/$/);
  });

  test("without the beta /towns/<town>/ still hands over to the live town sheet once the places are in", async ({ page }) => {
    await open(page, "/towns/loughton/", { beta: false });
    await expect(page.locator("#inspectorTitle [data-town-picker-open], #inspectorTitle button.town-sheet-name").first(), "the town name is the live picker button").toBeVisible();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  test("a shared walk link with the walks unavailable keeps its address and offers Retry", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/data/walks.json", (route) => route.abort());
    await gotoAndWaitForMap(page, "/walks/save-the-forest");
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("without the beta Nearby has no Walks chip and no walks are loaded", async ({ page }) => {
    const requested = [];
    page.on("request", (request) => { if (/data\/walks/.test(request.url())) requested.push(request.url()); });
    await open(page, "/nearby", { beta: false });
    await page.locator(".rail-ico[data-rail-key='events']").click();
    await expect(page.locator("[data-filter-key='walks'], .rail-chip[data-key='walks']")).toHaveCount(0);
    await expect(page.locator("#appRail, body")).not.toContainText("Events & walks");
    expect(await page.evaluate(() => ({ chip: FILTER_SUBFILTERS.some((s) => s.key === "walks"), walks: loadedWalks() }))).toEqual({ chip: false, walks: null });
    expect(requested).toEqual([]);
  });

  for (const [beta, icon] of [[false, "event"], [true, "walks-waymarked"]]) {
    test(`the rail's Events group wears the ${icon} icon with the beta ${beta ? "on" : "off"}`, async ({ page }) => {
      await open(page, "/nearby", { beta });
      await expect(page.locator(".rail-ico[data-rail-key='events'] img")).toHaveAttribute("src", new RegExp(`/${icon}\\.png$`));
    });
  }

  test("the no-JS rail's Events group wears the event icon: the generated page is the page for a reader without the beta", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const noJsPage = await context.newPage();
    await noJsPage.goto("/nearby/events/");
    await expect(noJsPage.locator(".rail-ico[data-rail-key='events'] img")).toHaveAttribute("src", /\/event\.png$/);
    await context.close();
  });

  test("with the beta the Walks tab and the walks list are there", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
  });
  test("a beta visitor whose feature answer is still unknown keeps /towns/<town>/walks/ and sees the walks once it arrives", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/towns/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(page).toHaveURL(/\/towns\/loughton\/walks\/$/);
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
  });

  test("a /walks/<id> link on a first visit whose feature answer is still unknown opens the walk once the beta answer arrives", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/walks/save-the-forest");
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest", { timeout: 20000 });
    await expect(page).toHaveURL(/\/walks\/save-the-forest$/);
  });

  test("a /walks/<id> link on a first visit whose feature answer never arrives lands on Nearby instead of waiting for ever", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", (route) => route.abort("failed"));
    await page.goto("/walks/save-the-forest");
    await page.waitForFunction(() => !/^\/walks/.test(window.location.pathname), null, { timeout: 30000 });
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("Finding walks");
  });

  test("walks that fail to load again after the beta gate reopens leave one watch for the connection coming back, not one per failure", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
      window.__loaderOnlineWatches = 0;
      const original = window.addEventListener.bind(window);
      window.addEventListener = (type, ...rest) => {
        if (type === "online" && /loader\.js/.test(new Error().stack || "")) window.__loaderOnlineWatches += 1;
        return original(type, ...rest);
      };
    });
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/data/walks*.json", (route) => route.abort("failed"));
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => walksRegistry.settled && !loadedWalks());
    const afterFirstFailure = await page.evaluate(() => window.__loaderOnlineWatches);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      // The gate closing and reopening starts the walks again, and this attempt fails too.
      await page.evaluate(() => { walksRegistry.settled = false; walksFeatureChanged(); });
      await page.waitForFunction(() => walksRegistry.settled && !loadedWalks());
    }
    expect(await page.evaluate(() => window.__loaderOnlineWatches), "more failures add no more watches").toBe(afterFirstFailure);
  });

  test("when the beta closes on an open walk screen the reader is back on Nearby and the address drops the walk", async ({ page }) => {
    await open(page, "/walks/save-the-forest", { beta: true });
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await page.evaluate(() => { communityFeaturesMemory = { community: false, at: Date.now(), v: 2 }; applyFeatureGates(); });
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
    await expect(page).not.toHaveURL(/\/walks\/save-the-forest/);
  });

  async function holdFeatures(page, community) {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await held;
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) });
    });
    return release;
  }

  test("while the feature answer is unknown /towns/<town>/walks/ shows the Walks tab selected with a loading line, then the walks", async ({ page }) => {
    const release = await holdFeatures(page, true);
    await page.goto("/towns/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    const tabs = page.locator("#inspectorBody .town-tabs");
    await expect(tabs.getByRole("link")).toHaveText(["About", "Nearby", "Walks"]);
    await expect(tabs.locator("[aria-current=page]")).toHaveText("Walks");
    await expect(page.locator("#inspectorBody")).toContainText("Finding walks");
    release();
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(tabs.locator("[aria-current=page]")).toHaveText("Walks");
  });

  test("a first visit whose first feature request is lost still gets the walks on /towns/<town>/walks/", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    let asked = 0;
    await page.route("**/api/features**", async (route) => {
      asked += 1;
      if (asked === 1) { await route.abort("failed"); return; }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await page.goto("/towns/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible({ timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
  });

  test("while the feature answer is unknown /towns/<town>/walks/ settles on the town page when the answer is no", async ({ page }) => {
    const release = await holdFeatures(page, false);
    await page.goto("/towns/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
    release();
    await expect(page).toHaveURL(/\/towns\/loughton\/$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
  });

  test("snapshot: interim Walks tab, Finding walks while the feature answer is unknown", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await holdFeatures(page, true); // never released: the screen under test is the wait
    await page.goto("/towns/loughton/walks/");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator("#inspectorBody .town-tabs [aria-current=page]")).toHaveText("Walks");
    await expect(page.locator("#inspectorBody")).toContainText("Finding walks");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-tab-finding-walks.png");
  });

  test("/walks with a 'no' answer ends on Nearby with the address saying so", async ({ page }) => {
    const release = await holdFeatures(page, false);
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    release();
    await expect(page).toHaveURL(/\/nearby$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .nearby-walks, #inspectorBody .walk-card")).toHaveCount(0);
  });

  test("a visitor the server answers 'not in the beta' ends on the town page", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => { try { localStorage.removeItem("ff-features-v1"); } catch {} });
    await page.route("**/api/features**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) });
    });
    await page.goto("/towns/loughton/walks/");
    await expect(page).toHaveURL(/\/towns\/loughton\/$/, { timeout: 20000 });
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-card")).toHaveCount(0);
  });

});

test.describe("trail walks in the app", () => {
  test("a start-marker walk says its route is approximate, links its source and starts without a 0.0 km", async ({ page }) => {
    await open(page, "/walks/nazeing-country-walk", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const detail = page.locator("#inspectorBody .walk-detail");
    await expect(detail).toBeVisible();
    await expect(detail).not.toContainText("0.0 km");
    await expect(detail).toContainText("Route approximate / see source");
    await expect(detail.locator("a[href^='https://www.visiteppingforest.org/']").first()).toBeVisible();
    await expect(detail).toContainText("Epping Forest District Countrycare");
    await expect(detail.getByRole("button", { name: "Start the walk" })).toBeVisible();
  });

  test("an official-route walk shows its length and time from the data", async ({ page }) => {
    await open(page, "/walks/golden-hill-trail", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const detail = page.locator("#inspectorBody .walk-detail");
    await expect(detail).toContainText("2.6 km");
    await expect(detail).toContainText("30 minutes");
    await expect(detail).toContainText("City of London Corporation");
  });

  test.describe("navigating to a stop, in the app", () => {
    test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
    test("Start the walk offers 'Navigate to <first point>': it draws the walking route from the reader to it on the map, in the app, with Open in Maps only a small secondary link", async ({ page, context }) => {
      await open(page, "/walks/nazeing-country-walk", { beta: true });
      await page.waitForFunction(() => loadedWalks());
      await page.locator("#inspectorBody").getByRole("button", { name: "Start the walk" }).click();
      const navigate = page.locator("#inspectorBody [data-walk-navigate]");
      await expect(navigate).toBeVisible();
      await expect(navigate).toHaveText("Navigate to Epping Green, Nazeing");
      const external = page.locator("#inspectorBody a[data-walk-directions]");
      await expect(external).toHaveText("Open in Maps");
      const pages = context.pages().length;
      await navigate.click();
      await expect.poll(() => page.evaluate(() => Boolean(state.selected && state.selected.navTarget && state.userLocation && selectedRoutePoints(state.selected.navTarget).length >= 2)), "the in-app route is drawn").toBe(true);
      expect(context.pages().length, "no page was opened: the route is in the app").toBe(pages);
      // The camera frames the reader and the stop together.
      await expect.poll(() => page.evaluate(() => {
        const box = els.canvas.getBoundingClientRect();
        const f = box.width / state.canvasLogicalWidth;
        const inside = (point) => { const at = worldToScreen(point); const x = box.left + at.x * f; const y = box.top + at.y * f; return x > 0 && y > 0 && x < window.innerWidth && y < window.innerHeight; };
        return inside(state.userLocation.point) && inside(state.selected.navTarget.point);
      })).toBe(true);
    });

    test("a stop the reader was navigated to is let go when the walk moves on: All stops frames the walk again, holds it through a new fix, and Back to the walk returns after the map is moved", async ({ page, context }) => {
      await open(page, "/walks/nazeing-country-walk", { beta: true });
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await page.locator("#inspectorBody").getByRole("button", { name: "Start the walk" }).click();
      await page.locator("#inspectorBody [data-walk-navigate]").click();
      await expect.poll(() => page.evaluate(() => Boolean(selectedCompassTarget()))).toBe(true);
      await page.locator("#inspectorBody [data-walk-end]").click();
      await expect(page.locator("#inspectorBody .walk-detail [data-walk-navigate]")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => selectedCompassTarget()), "no stop is being navigated to any more").toBeNull();
      await clearPrompts(page);
      await settleCamera(page);
      const viewport = () => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
      const framed = await viewport();
      await context.setGeolocation({ latitude: 51.6432, longitude: 0.0801, accuracy: 10 });
      await settleCamera(page);
      const afterFix = await viewport();
      expect(Math.abs(afterFix.scale / framed.scale - 1), "a new fix does not re-frame the walk").toBeLessThan(0.01);
      expect(Math.abs(afterFix.tx - framed.tx) + Math.abs(afterFix.ty - framed.ty), "the walk stays framed").toBeLessThan(5);
      await panMap(page, 90, 60);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
    });
  });
});

test.describe("a walk's camera", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  for (const scheme of ["light", "dark"]) {
    test(`opening a walk on a tilted map flattens it and fits the whole route in the map the sheet leaves, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, "/nearby", { beta: true });
      await page.waitForFunction(() => loadedWalks() && state.userLocation);
      await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; });
      expect(await page.evaluate(() => tiltActive()), "the map starts tilted").toBe(true);
      await page.evaluate(() => openWalk("loughton-pub-crawl"));
      await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed)), "the pitch eases to flat").toBe(0);
      await waitForUiToSettle(page);
      await settleCamera(page);
      const outside = await routePointsOutsideVisibleMap(page);
      expect(outside, "every route point and stop is inside the visible map").toBe(0);
    });
  }
  test("snapshot: a walk opened on a tilted map is flat with its whole route in view", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await page.evaluate(() => { state.tiltBetaSensor = state.tiltBetaTarget = state.tiltBetaSmoothed = 60; openWalk("loughton-pub-crawl"); });
    await expect.poll(() => page.evaluate(() => Math.round(state.tiltBetaSmoothed))).toBe(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-flat-whole-route.png");
  });
});

test.describe("a walk's map once the reader has moved it", () => {
  test.use({ geolocation: { latitude: 51.6415, longitude: 0.0780, accuracy: 10 }, permissions: ["geolocation"] });
  const canvasViewport = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
  async function openWalkAndSettle(page, scheme = "light") {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, "/nearby", { beta: true });
    await page.waitForFunction(() => loadedWalks() && state.userLocation);
    await page.evaluate(() => openWalk("loughton-pub-crawl"));
    await waitForUiToSettle(page);
    await settleCamera(page);
    await clearPrompts(page);
    await settleCamera(page);
  }

  test("there is no Back to the walk button until the map is moved, and it frames the whole route again", async ({ page }) => {
    await openWalkAndSettle(page);
    const back = page.getByRole("button", { name: "Back to the walk" });
    await expect(back).toBeHidden();
    await panMap(page, 400, 300);
    await expect(back).toBeVisible();
    await clearPrompts(page);
    const moved = await canvasViewport(page);
    expect(await routePointsOutsideVisibleMap(page), "the reader has moved the route out of view").toBeGreaterThan(0);
    const size = await back.boundingBox();
    expect(size.height, "a touch-sized control").toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(back).toBeHidden();
    // The whole route is in the map the sheet leaves *now*: the sheet's height is not the one it had when the walk first opened
    // (a phone's consent banner and location invite come and go), so the frame is judged by what is in view, not by the first camera.
    await expect.poll(() => routePointsOutsideVisibleMap(page), "the whole route is in view above the sheet again").toBe(0);
    await settleCamera(page);
    const framed = await canvasViewport(page);
    expect(Math.abs(framed.tx - moved.tx) + Math.abs(framed.ty - moved.ty), "the map came back from where it was moved to").toBeGreaterThan(10);
  });

  test("a map the reader has moved stays where they put it: a new GPS fix and a resize neither snap it to them nor to the whole route", async ({ page, context }) => {
    await openWalkAndSettle(page);
    await panMap(page, -120, -70);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
    const placed = await canvasViewport(page);
    await context.setGeolocation({ latitude: 51.6432, longitude: 0.0801, accuracy: 10 });
    await settleCamera(page);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: size.height - 60 });
    await settleCamera(page);
    const after = await canvasViewport(page);
    expect(Math.abs(after.scale / placed.scale - 1), "zoom is where it was left").toBeLessThan(0.01);
    expect(Math.abs(after.tx - placed.tx) + Math.abs(after.ty - placed.ty) / 1000, "position is where it was left").toBeLessThan(60);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
  });

  test("leaving the walk takes the Back to the walk button away", async ({ page }) => {
    await openWalkAndSettle(page);
    await panMap(page, 80, 50);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
    await page.locator("#inspectorBack").click();
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Back to the walk" })).toBeHidden();
  });

  for (const scheme of ["light", "dark"]) {
    test(`snapshot: a walk with its map moved away shows Back to the walk, ${scheme}`, async ({ page }) => {
      await page.clock.setFixedTime(FIXED_NOW);
      await openWalkAndSettle(page, scheme);
      await panMap(page, 110, 70);
      await expect(page.getByRole("button", { name: "Back to the walk" })).toBeVisible();
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`walk-back-to-the-walk-${scheme}.png`);
    });
  }
});

test.describe("the /walks page", () => {
  test("All walks from a walk opened on /walks does not stack a second /walks entry; Back goes to the walk's page before", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    const before = await page.evaluate(() => history.length);
    await page.locator("#inspectorBody .walk-card").first().click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await page.evaluate(() => openWalksPage());
    await expect(page).toHaveURL(/\/walks$/);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => history.length), "the walk, then one /walks entry").toBe(before + 2);
    await page.goBack();
    await expect(page).toHaveURL(/\/walks\/[^/]+$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/walks$/);
  });

  test("lists every walk under each town it passes through, with a link from the town's Walks tab", async ({ page }) => {
    await open(page, "/towns/loughton/walks/", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await page.locator("#inspectorBody a[data-all-walks]").click();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(page.locator("#inspectorBody .nearby-walks h3")).toHaveText("All walks");
    const groups = page.locator("#inspectorBody .walks-town-group");
    expect(await groups.count()).toBeGreaterThanOrEqual(9);
    // The Boudica walk passes through Loughton and Theydon Bois: it is listed under both.
    for (const slug of ["loughton", "theydon-bois"]) {
      await expect(page.locator(`#inspectorBody [data-walks-town="${slug}"] .walk-card[data-walk-id="boudica-and-the-hillforts"]`)).toHaveCount(1);
    }
    const total = await page.evaluate(() => loadedWalks().length);
    expect(total).toBeGreaterThanOrEqual(45);
  });

  test("opens straight from the address and without the beta is Nearby", async ({ page }) => {
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await expect(page).toHaveURL(/\/walks$/);
  });

  test("without the beta /walks shows Nearby, not the walks", async ({ page }) => {
    await open(page, "/walks", { beta: false });
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .walk-card, #inspectorBody .walks-town-group")).toHaveCount(0);
  });

  test("snapshot: beta off, /towns/loughton/walks/ shows the town page without the Walks tab", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/towns/loughton/walks/", { beta: false });
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect(page.locator("#inspectorBody .town-tabs").getByRole("link")).toHaveText(["About", "Nearby"]);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-beta-off-town-page.png");
  });

  test("snapshot: walks page", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/walks", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walks-page.png");
  });

  test("snapshot: trail walk, start marker only", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/walks/nazeing-country-walk", { beta: true });
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-trail-start-only.png");
  });
});
