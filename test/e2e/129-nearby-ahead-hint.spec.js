// @ts-check
// What the ahead view leaves out: the pill beside the dot for something close behind or beside the reader, and the line at the
// top of the list when the filters hide something a lot closer. js/ahead-hint.js.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: FOREST, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

const aim = (page, heading, beta = 0) => page.evaluate(([h, b]) => {
  window.__aim = { heading: h, beta: b };
  if (window.__aimTimer) return;
  window.__aimTimer = setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
    alpha: (360 - window.__aim.heading) % 360, beta: window.__aim.beta, gamma: 0, absolute: true,
  })), 50);
}, [heading, beta]);

/** The camera, the heading, the pins and the pill have been still for forty frames. */
const settled = (page) => page.waitForFunction(() => {
  const v = state.viewport;
  const pill = document.getElementById("aheadHint");
  const key = [v.scale, v.tx, v.ty, state.compassHeading].map((n) => Number(n).toPrecision(6)).concat(pill.className, pill.style.transform).join("|");
  const busy = state.viewportAnimationTo != null || state.headingUpEntryAnim != null || markerGroupingPaused()
    || filterPinTransitionActive() || mapPinFadeInProgress() || state.aheadTransition || state.headingUpScaleEasing
    || pill.getAnimations().length > 0;
  window.__still = key === window.__stillKey && !busy ? (window.__still || 0) + 1 : 0;
  window.__stillKey = key;
  return window.__still >= 40;
}, null, { polling: "raf", timeout: 25_000 });

async function open(page, { theme = "light" } = {}) {
  await page.emulateMedia({ colorScheme: theme });
  await skipOnboarding(page);
  await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    for (const id of ["adventureBanner", "compassCalibrationBanner", "locationInviteBanner", "consentBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
}

async function openAhead(page, heading = 0, beta = 0, options = {}) {
  await open(page, options);
  await aim(page, heading, beta);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
}

const pill = (page) => page.locator("#aheadHint");
const nudge = (page) => page.locator("#inspectorBody .nearest-hidden-near");
const only = (page, keys) => page.evaluate((filters) => setOverviewFilters(filters, { persist: false }), keys);

/** The part of the map the sheet leaves, the dot with its halo and the pins' heads, in CSS pixels. */
const mapNow = (page) => page.evaluate(() => {
  const dpr = pixelRatio();
  const rect = bestVisibleCanvasRect();
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : worldToScreenForOverlay;
  const css = (p) => ({ x: p.x / dpr, y: p.y / dpr });
  return {
    left: rect.x / dpr, top: rect.y / dpr, right: (rect.x + rect.width) / dpr, bottom: (rect.y + rect.height) / dpr,
    dot: css(toScreen(state.userLocation.point)),
    pins: mapMarkersToPaint(toScreen, true).flatMap((marker) => marker.items.map((item) => css(toScreen(item.point)))),
  };
});

for (const [width, height] of [[393, 727], [320, 568]]) {
  for (const [heading, beta] of [[0, 0], [90, 60], [180, 30], [270, 60]]) {
    test(`${width}px wide, facing ${heading} at ${beta} degrees: the pill clears the dot and the pins and fits the map`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAhead(page, heading, beta);
      if (width === 320 && heading === 0) { await expect(pill(page)).toBeHidden(); return; } // everything near is ahead here
      await expect(pill(page)).toBeVisible();
      const box = await pill(page).boundingBox();
      const map = await mapNow(page);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(map.left);
      expect(box.x + box.width).toBeLessThanOrEqual(map.right);
      expect(box.y).toBeGreaterThanOrEqual(map.top);
      expect(box.y + box.height).toBeLessThanOrEqual(map.bottom);
      const overDot = map.dot.x + 21 > box.x && map.dot.x - 21 < box.x + box.width && map.dot.y + 21 > box.y && map.dot.y - 21 < box.y + box.height;
      expect(overDot, "the dot and its halo are clear").toBe(false);
      // The middle of a pin's head is about 30px above the ground it marks.
      for (const pin of map.pins) {
        const covered = pin.x > box.x && pin.x < box.x + box.width && pin.y - 30 > box.y && pin.y - 30 < box.y + box.height;
        expect(covered, `the pin at ${Math.round(pin.x)},${Math.round(pin.y)} shows`).toBe(false);
      }
      const cut = await pill(page).evaluate((el) => [...el.querySelectorAll(".ahead-hint-name, .ahead-hint-where")].some((line) => line.scrollWidth > line.clientWidth));
      expect(cut, "no words are cut off").toBe(false);
    });
  }
}

test("the pill names the nearest find out of view, says where it is, and opens it as its row does", async ({ page }) => {
  await openAhead(page, 180, 0);
  await expect(pill(page)).toBeVisible();
  const said = (await pill(page).locator(".ahead-hint-text").innerText()).replace(/\s+/g, " ");
  const [, name, metres] = said.match(/^(.+) (\d+)m (behind you|to your left|to your right)$/) || [];
  expect(name, said).toBeTruthy();
  await expect(page.locator("#aheadHintStatus")).toHaveText(/m (behind you|to your left|to your right)$/);
  await pill(page).click();
  await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
  await expect(page.locator("#inspectorTitle")).toContainText(name);
  expect(Math.abs(await page.evaluate(() => distanceFromUser(state.selected.item)) - Number(metres))).toBeLessThanOrEqual(4);
  await expect(pill(page)).toBeHidden();
});

test("the pill's words follow a turn, and hold still for a wavering compass", async ({ page }) => {
  await open(page);
  await only(page, ["pubs"]);
  const bearing = await page.evaluate(() => {
    const { latitude, longitude } = state.userLocation;
    const pub = nearestOverviewEntriesForFilter("pubs", latitude, longitude, 1)[0].item;
    return bearingDegrees(latitude, longitude, pub.latitude, pub.longitude);
  });
  await aim(page, (bearing + 180) % 360);
  await expect(pill(page)).toContainText(/behind/);
  await aim(page, (bearing + 100) % 360);
  await expect(pill(page)).toContainText(/left/);
  await aim(page, (bearing + 260) % 360);
  await expect(pill(page)).toContainText(/right/);
  await aim(page, (bearing + 225) % 360); // on the line between right and behind
  await settled(page);
  const seen = await page.evaluate(() => new Promise((resolve) => {
    const el = document.getElementById("aheadHint");
    const log = new Set();
    const centre = window.__aim.heading;
    let i = 0;
    const tick = () => {
      window.__aim.heading = centre + [3, -3, 2, -2, 0][Math.floor(i / 4) % 5];
      log.add(`${el.className}|${el.textContent}`);
      i += 1;
      if (i < 120) requestAnimationFrame(tick); else resolve([...log]);
    };
    tick();
  }));
  expect(seen, "one state throughout").toHaveLength(1);
});

test("the pill goes while the map is panned or another screen is open, and Recentre brings it back", async ({ page }) => {
  await openAhead(page, 180, 0);
  await expect(pill(page)).toBeVisible();
  const box = await page.locator("#mapCanvas").boundingBox();
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 110, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
  await expect(pill(page)).toBeHidden();
  await page.getByRole("button", { name: "Recentre map" }).click();
  await expect(pill(page)).toBeVisible();
  await page.locator("#settingsToggle").click();
  await expect(pill(page)).toBeHidden();
});

test("without a compass there is no pill and no line about the filters", async ({ page }) => {
  await open(page);
  await only(page, ["pubs"]);
  await waitForFrames(page, 60);
  await expect(pill(page)).toBeHidden();
  await expect(nudge(page)).toHaveCount(0);
});

test("filters hiding something much closer: the list says so first, with the true distance, and Show everything clears it", async ({ page }) => {
  await openAhead(page, 0, 0);
  await expect(nudge(page), "nothing is hidden by the default filters nearby").toHaveCount(0);
  await only(page, ["pubs"]);
  await expect(nudge(page)).toHaveText(/^Your filters are hiding something \d+m away\.\s*Show everything$/);
  expect(await page.locator("#inspectorBody .nearest-list > li:not([aria-hidden])").first().evaluate((li) => li.classList.contains("nearest-hidden-near"))).toBe(true);
  await expect(page.getByRole("button", { name: /^Show everything/ }), "the count at the foot is not repeated").toHaveCount(1);
  const button = nudge(page).getByRole("button", { name: "Show everything" });
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(nudge(page)).toHaveCount(0);
  expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
});

test("the line about the filters keeps keyboard focus on its button as the reader walks on", async ({ page, context }) => {
  await openAhead(page, 0, 0);
  await only(page, ["pubs"]);
  const button = nudge(page).getByRole("button", { name: "Show everything" });
  await button.focus();
  for (let i = 1; i <= 2; i += 1) {
    await context.setGeolocation({ ...FOREST, latitude: FOREST.latitude + i * 0.0003 });
    await page.waitForFunction((lat) => Math.abs(state.userLocation.latitude - lat) < 0.00006, FOREST.latitude + i * 0.0003);
  }
  await waitForFrames(page, 20);
  await expect(button).toBeFocused();
});

test("the line about the filters arriving above rows the reader has scrolled to does not move them, nor under a finger", async ({ page }) => {
  await open(page);
  await only(page, ["trees"]);
  // Everything the filters hide is treated as far away until the test says otherwise, so the line arrives on cue.
  await page.evaluate(() => { window.__real = hiddenFindMetres; window.hiddenFindMetres = () => null; });
  await aim(page, 0);
  await settled(page);
  const scroller = page.locator(".inspector-scroll");
  await scroller.evaluate((el) => { el.scrollTop = 420; });
  await page.waitForTimeout(400); // the list's own scroll-rest hold
  const rowTop = () => page.evaluate(() => {
    const top = document.querySelector(".inspector-scroll").getBoundingClientRect().top;
    const rows = [...document.querySelectorAll("#inspectorBody .nearest-list > li:not(.nearest-more)")];
    window.__row = window.__row || rows.find((li) => li.getBoundingClientRect().bottom > top);
    return window.__row.getBoundingClientRect().top;
  });
  const before = await rowTop();
  await page.evaluate(() => {
    document.querySelector("#inspectorBody .nearest-item").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 9, pointerType: "touch" }));
    window.hiddenFindMetres = () => 7;
    requestDraw();
  });
  await waitForFrames(page, 30);
  await expect(nudge(page), "not while a finger is down").toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 9, pointerType: "touch" })));
  await expect(nudge(page)).toContainText("7m away");
  expect(Math.abs(await rowTop() - before)).toBeLessThan(1);
});

async function still(page) {
  await settled(page);
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await settled(page);
}

for (const theme of ["light", "dark"]) {
  test(`snapshot: nearby facing five finds, something behind (${theme})`, async ({ page }) => {
    await openAhead(page, 0, 0, { theme }); // well inside "behind you", so the words do not depend on how the turn went
    await still(page);
    await expect(pill(page)).toBeVisible();
    await expect(page).toHaveScreenshot(`nearby-ahead-behind-${theme}.png`);
  });

  test(`snapshot: nearby filters hiding something closer (${theme})`, async ({ page }) => {
    await openAhead(page, 0, 0, { theme });
    await only(page, ["pubs"]);
    await expect(nudge(page)).toBeVisible();
    await still(page);
    await expect(page).toHaveScreenshot(`nearby-ahead-filters-hiding-${theme}.png`);
  });
}

test("snapshot: nearby five finds ahead, nothing behind", async ({ page }) => {
  await openAhead(page, 0, 0);
  await page.evaluate(() => {
    // Nothing aside: only the finds on the map match.
    const ahead = new Set(aheadChoice().finds.map((find) => find.point.item));
    state.trees = state.trees.filter((tree) => ahead.has(tree));
    state.cows = state.cows.filter((cow) => ahead.has(cow));
    state.landmarks = state.landmarks.filter((place) => ahead.has(place));
    state.waterFeatures = state.waterFeatures.filter((water) => ahead.has(water));
    state.paths = state.paths.filter((path) => ahead.has(path));
    selectOverview();
    requestDraw();
  });
  await still(page);
  await expect(pill(page)).toBeHidden();
  expect((await mapNow(page)).pins.length).toBe(5);
  await expect(page).toHaveScreenshot("nearby-ahead-five.png");
});

test("snapshot: nearby with nothing ahead, the pill says where to turn", async ({ page }) => {
  await open(page);
  // One find in all: the nearest pub, with the phone pointing away from it.
  const bearing = await page.evaluate(() => {
    const { latitude, longitude } = state.userLocation;
    const pub = nearestOverviewEntriesForFilter("pubs", latitude, longitude, 1)[0].item;
    state.landmarks = [pub];
    setOverviewFilters(["pubs"], { persist: false });
    return bearingDegrees(latitude, longitude, pub.latitude, pub.longitude);
  });
  await aim(page, (bearing + 180) % 360);
  await still(page);
  await expect(pill(page)).toContainText(/behind/);
  expect((await mapNow(page)).pins).toEqual([]);
  await expect(page).toHaveScreenshot("nearby-ahead-nothing-ahead.png");
});
