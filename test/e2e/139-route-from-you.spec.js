// A place picked on a phone: the walking route from You is drawn where it can be seen, however late the permission
// or the first fix, and whatever card floats over the map.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");

const LOUGHTON = { latitude: 51.6417, longitude: 0.0555 };
const PUB = "carpenters-arms";

test.use({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });

// The browser's location, answered when the test says so.
async function phone(page, { choice = null, motion = false, path = "/places/loughton/", whileBooting = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(({ choice, motion }) => {
    if (choice) localStorage.setItem("ff-location-v1", choice);
    localStorage.setItem("ff-cookie-consent", "denied");
    // An iPhone asks for motion on a tap: that is what raises the "Turn on the 3D view" card.
    if (motion && window.DeviceOrientationEvent) window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    const waiting = [];
    const refusals = [];
    window.__refuse = (code) => { for (const fail of refusals.splice(0)) fail({ code, message: "no" }); };
    let fix = null;
    const position = () => ({ coords: { ...fix, accuracy: 10, speed: null, heading: null }, timestamp: Date.now() });
    window.__fix = (next) => { fix = next; for (const send of waiting) send(position()); };
    const ask = (send) => { waiting.push(send); if (fix) setTimeout(() => send(position()), 0); };
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      getCurrentPosition: (ok, fail) => { if (fail) refusals.push(fail); let done = false; ask((p) => { if (!done) { done = true; ok(p); } }); },
      watchPosition: (ok) => { ask(ok); return 1; },
      clearWatch() {},
    } });
  }, { choice, motion });
  await page.goto(path);
  // Boot waits about 20 s for the first fix: `whileBooting` acts inside that wait, as a reader does.
  await page.waitForFunction((booting) => typeof state !== "undefined" && state.dataLoaded === true && (booting || routerBooting === false), whileBooting);
}

async function openPlace(page, slug = PUB) {
  await page.evaluate((slug) => {
    const a = document.createElement("a");
    a.href = `/find/${slug}/`;
    els.inspectorBody.appendChild(a);
    a.click();
  }, slug);
  await page.waitForFunction(() => state.selected?.item);
}

// Where You and the destination are on the screen, and the strip of map that nothing covers.
const view = () => {
  const target = selectedCompassTarget();
  const d = pixelRatio();
  const at = (point) => { const s = worldToScreen(point); return { x: s.x / d, y: s.y / d }; };
  const cards = [...document.querySelectorAll("#consentBanner, #locationInviteBanner")].filter((el) => !el.hidden);
  return {
    top: Math.max(0, ...cards.map((el) => el.getBoundingClientRect().bottom)),
    bottom: document.querySelector(".inspector").getBoundingClientRect().top,
    ends: state.userLocation && target ? [at(state.userLocation.point), at(target.point)] : null,
    routed: Boolean(state.userLocation && !state.userLocation.isDefault && target && !selectedRouteIsFallback(target)),
  };
};

async function expectRouteInTheOpen(page, message) {
  await expect.poll(async () => {
    const v = await page.evaluate(view);
    return v.routed && v.ends.every((p) => p.x > 0 && p.x < 390 && p.y > v.top && p.y < v.bottom) ? "in the open" : JSON.stringify(v);
  }, { message, timeout: 20_000 }).toBe("in the open");
}

test("a card over the top of the map does not hide the route to the place just picked", async ({ page }) => {
  await phone(page, { choice: "granted" });
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  await page.waitForFunction(() => hasRealLocation());
  await openPlace(page);
  // A notice over the map, as tall as the app's cards are.
  await page.evaluate(() => showOkNotice({ title: "A notice", text: "Something to read." }));
  await expectRouteInTheOpen(page, "framed under the card");
  const under = await page.evaluate(() => state.viewport.scale);
  await page.locator("#consentBannerDecline").click();
  await expect.poll(() => page.evaluate(() => state.viewport.scale), { message: "the map takes the space back" }).toBeGreaterThan(under * 1.05);
  await expectRouteInTheOpen(page, "still framed once the card has gone");
});

test("the 3D view offer steps aside for a route it would leave no room for, and comes back", async ({ page }) => {
  await phone(page, { choice: "granted", motion: true });
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  const offer = page.locator("#consentBanner[aria-label='Turn on 3D view']");
  await expect(offer).toBeVisible();
  await openPlace(page);
  await expect(offer).toBeHidden();
  await expectRouteInTheOpen(page, "the route has the map");
  await page.locator("#inspectorBack").click();
  await expect(offer).toBeVisible();
});

test("the 3D view offer comes back when a card changes as the place is closed", async ({ page }) => {
  await phone(page, { choice: "granted", motion: true });
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  const offer = page.locator("#consentBanner[aria-label='Turn on 3D view']");
  await expect(offer).toBeVisible();
  await openPlace(page);
  await expect(offer).toBeHidden();
  await page.evaluate(() => { clearSelectionForNearby(); els.locationInviteBanner.classList.toggle("is-touched"); });
  await expect(offer).toBeVisible();
});

// Nothing at all says where the reader is, not even the High Beach stand-in.
async function placeWithNoLocation(page) {
  await phone(page, { path: `/find/${PUB}/` });
  await page.waitForFunction(() => state.selected?.item);
  await page.locator("#consentBannerDecline").click();
  await page.evaluate(() => { state.userLocation = null; showLandmarkDetails(state.selected.item, NaN); });
  return {
    ask: page.locator(".inspector [data-action='walk-from-my-location']"),
    spinner: page.getByRole("status", { name: "Working out walking time" }),
  };
}

for (const [what, code, says] of [["refused", 1, "Location is off"], ["not found", 2, "Can't find your location"]]) {
  test(`Use my location with no location at all waits, and when it is ${what} says what to do and offers again`, async ({ page }) => {
    const { ask, spinner } = await placeWithNoLocation(page);
    await ask.click();
    await expect(spinner).toBeVisible();
    await page.evaluate((code) => window.__refuse(code), code);
    await expect(page.locator("#consentBanner")).toContainText(says);
    await expect(spinner).toHaveCount(0);
    await expect(ask).toBeVisible();
  });
}

test("snapshot: a place with no location, Use my location", async ({ page }) => {
  const { ask } = await placeWithNoLocation(page);
  await expect(ask).toBeVisible();
  await waitForUiToSettle(page);
  await expect(page).toHaveScreenshot("place-no-location.png");
});

test("a place picked before location is answered offers directions, and one tap draws them", async ({ page }) => {
  await phone(page);
  await page.locator("#consentBannerDecline").click();
  await openPlace(page);
  const ask = page.locator(".inspector [data-action='walk-from-my-location']");
  await expect(ask).toBeVisible();
  await ask.click();
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  await expectRouteInTheOpen(page, "the route from You");
  await expect(ask).toBeHidden();
  await expect(page.locator(".inspector [data-live-field='distance']")).toContainText(/\d\s*(m|km)\b/);
});

test("a first fix that arrives after the place was picked frames the route from You", async ({ page }) => {
  await phone(page, { choice: "granted" });
  await openPlace(page);
  await waitForUiToSettle(page);
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  await expectRouteInTheOpen(page, "the route from You");
});

test("each new place picked gets its own route from You", async ({ page }) => {
  await phone(page, { choice: "granted" });
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  await page.waitForFunction(() => hasRealLocation());
  await openPlace(page);
  await expectRouteInTheOpen(page, "the first place");
  const first = await page.evaluate(() => selectedCompassTarget().point);
  await page.locator(".inspector button.nearest-item:visible, .inspector a.nearest-item[href^='/find/']:visible").nth(1).click();
  await page.waitForFunction((was) => selectedCompassTarget() && selectedCompassTarget().point.x !== was.x, first);
  await expectRouteInTheOpen(page, "the second place");
  const line = await page.evaluate(() => {
    const route = selectedRoutePoints(selectedCompassTarget());
    return { from: route[0], you: state.userLocation.point, to: route[route.length - 1], target: selectedCompassTarget().point };
  });
  expect(line.from).toEqual(line.you);
  expect(Math.hypot(line.to.x - line.target.x, line.to.y - line.target.y)).toBeLessThan(Math.hypot(line.to.x - first.x, line.to.y - first.y));
});

for (const [from, path] of [["a town", "/places/loughton/"], ["the Nearby list", "/places/loughton/nearby/"]]) {
  test(`a place picked from ${from} while the first fix is still coming gets its route when it lands`, async ({ page }) => {
    await phone(page, { choice: "granted", path, whileBooting: true });
    await openPlace(page);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => routerBooting), "still waiting for the fix").toBe(true);
    await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
    await expectRouteInTheOpen(page, "the route from You");
  });
}

test("a first fix does not take back a map the reader has moved while waiting for it", async ({ page }) => {
  await phone(page, { choice: "granted", whileBooting: true });
  await openPlace(page);
  await waitForUiToSettle(page);
  await page.mouse.move(250, 80);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) await page.mouse.move(250 - i * 12, 80 + i * 8);
  await page.mouse.up();
  await waitForUiToSettle(page);
  const where = () => page.evaluate(() => [state.viewport.scale, state.viewport.tx, state.viewport.ty].map(Math.round));
  const left = await where();
  expect(await page.evaluate(() => routerBooting), "still waiting for the fix").toBe(true);
  await page.evaluate((fix) => window.__fix(fix), LOUGHTON);
  await page.waitForFunction(() => hasRealLocation() && routerBooting === false);
  await waitForUiToSettle(page);
  expect(await where()).toEqual(left);
});

// No location shared: the place opened stays close in, between any card and the panel.
const closeIn = () => {
  const target = selectedCompassTarget();
  const d = pixelRatio();
  const at = worldToScreen(target.point);
  const cards = [...document.querySelectorAll("#consentBanner, #locationInviteBanner")].filter((el) => !el.hidden);
  const top = Math.max(0, ...cards.map((el) => el.getBoundingClientRect().bottom));
  const bottom = document.querySelector(".inspector").getBoundingClientRect().top;
  const east = projectLonLat(target.longitude + 0.0144, target.latitude); // about 1 km
  const acrossKm = 390 / (Math.abs(worldToScreen(east).x - at.x) / d);
  return {
    acrossKm,
    seen: at.x / d > 0 && at.x / d < 390 && at.y / d > top && at.y / d < bottom,
  };
};

// Near enough to know the spot, far enough to see what is round it.
const expectCloseIn = (page, message) => expect.poll(
  () => page.evaluate(closeIn).then(({ seen, acrossKm }) => ({ seen, near: acrossKm > 0.3 && acrossKm < 3 })),
  { message, timeout: 20_000 },
).toEqual({ seen: true, near: true });

// The card goes, the place stays close in, and the reader can still zoom out to see where it is.
async function expectStillCloseInAndFreeToZoomOut(page, dismiss) {
  for (const id of dismiss) await page.locator(id).click();
  await waitForUiToSettle(page);
  await expectCloseIn(page, "once the card has gone");
  await page.mouse.move(195, 100);
  for (let i = 0; i < 8; i += 1) await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(closeIn).then((v) => v.acrossKm), { message: "zoomed out by hand" }).toBeGreaterThan(5);
}

for (const [what, path] of [["place", `/find/${PUB}/`], ["tree", "/nearby#tree=r17338"], ["cow", "/nearby#cow=E2E-001"]]) {
  test(`a ${what} opened by link with no location stays close in when a card comes and goes`, async ({ page }) => {
    // A cow is opened in the app: the herd's feed lands after boot.
    await phone(page, { choice: "denied", path: what === "cow" ? "/places/loughton/" : path });
    if (what === "cow") {
      await page.waitForFunction(() => state.cows.length > 0);
      await page.evaluate((href) => navigateInApp(href), path);
    }
    await page.waitForFunction(() => state.selected?.item);
    // The app may stand High Beach in for You: take it away, so nothing at all says where the reader is.
    await page.evaluate(() => { state.userLocation = null; showOkNotice({ title: "A notice", text: "Something to read." }); });
    await expectCloseIn(page, "under the card");
    await expectStillCloseInAndFreeToZoomOut(page, ["#consentBannerDecline"]);
  });
}

test("a place opened by link from far away stays close in when a card comes and goes", async ({ page }) => {
  await phone(page, { choice: "granted", path: `/find/${PUB}/`, whileBooting: true });
  await page.evaluate(() => window.__fix({ latitude: 53.48, longitude: -2.24 }));
  await page.waitForFunction(() => routerBooting === false && state.selected?.item && hasRealLocation());
  await expectCloseIn(page, "under the card");
  await expectStillCloseInAndFreeToZoomOut(page, ["#locationInviteDismiss"]);
});
