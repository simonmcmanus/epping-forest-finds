// @ts-check
// What the ahead view leaves out: the pill beside the dot for something close behind or beside the reader, and the line at the
// top of the list when the filters hide something a lot closer. js/ahead-hint.js.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw, dragMapFrom } = require("./helpers");

const FOREST = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: FOREST, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

const aim = (page, heading, beta = 40) => page.evaluate(([h, b]) => {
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

async function open(page, { theme = "light", frozen = false, robin = false } = {}) {
  if (robin) {
    await page.clock.setFixedTime(new Date("2026-12-28T12:00:00Z"));
    await page.addInitScript(() => { window.__ffChristmasRobinOn = true; });
  }
  if (frozen) await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z")); // daylight, for the list's sunset line
  await page.emulateMedia({ colorScheme: theme });
  await skipOnboarding(page);
  await page.addInitScript(() => {
    localStorage.setItem("ff-motion-v1", "declined");
    // This suite measures the tilted geometry as well as the flat ahead view.
    if (localStorage.getItem("ff-3d-off-v1") === null) localStorage.setItem("ff-3d-off-v1", "0");
  });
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

/** Puts a tree at each [metres, compass bearing] from the reader. */
const closeTrees = (page, places) => page.evaluate((list) => {
  const { point, latitude, longitude } = state.userLocation;
  const unit = metresPerWorldUnit(latitude);
  const trees = state.trees.slice();
  list.forEach(([metres, bearing], i) => {
    const north = metres * Math.cos(bearing * Math.PI / 180);
    const east = metres * Math.sin(bearing * Math.PI / 180);
    const tree = trees[trees.length - 1 - i];
    Object.assign(tree, { latitude: latitude + north / 111320, longitude: longitude + east / (111320 * Math.cos(latitude * Math.PI / 180)), point: { x: point.x + east / unit, y: point.y - north / unit } });
  });
  state.trees = trees;
  selectOverview();
  requestDraw();
}, places);

/** One tree close behind a reader who faces `heading`. */
const treeBehind = (heading, metres = 16) => [[metres, (heading + 180) % 360]];

async function openAhead(page, heading = 0, beta = 40, { near = null, ...options } = {}) {
  await open(page, options);
  if (near) await closeTrees(page, near);
  await aim(page, heading, beta);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
}

const pill = (page) => page.locator("#aheadHint");
/** Moves the nearest pub to `metres` due north of the reader. */
const closePub = (page, metres = 15) => page.evaluate((away) => {
  const { point, latitude, longitude } = state.userLocation;
  const pub = nearestOverviewEntriesForFilter("pubs", latitude, longitude, 1)[0].item;
  Object.assign(pub, { latitude: latitude + away / 111320, longitude, point: { x: point.x, y: point.y - away / metresPerWorldUnit(latitude) } });
  state.landmarks = state.landmarks.slice();
  selectOverview();
  requestDraw();
}, metres);
const nudge = (page) => page.locator("#inspectorBody .nearest-hidden-near");
// How many results sit above the line about the filters.
const nudgePlace = (page) => page.locator("#inspectorBody .nearest-list > li:not([aria-hidden])").evaluateAll((rows) => rows.findIndex((li) => li.classList.contains("nearest-hidden-near")));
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
  for (const [heading, beta] of [[0, 40], [90, 60], [180, 30], [270, 60]]) {
    test(`${width}px wide, facing ${heading} at ${beta} degrees: the pill clears the dot and the pins and fits the map`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAhead(page, heading, beta, { near: treeBehind(heading) });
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

test("at Christmas, pins that push the pill off the left do not send it over the robin", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 727 });
  await openAhead(page, 0, 40, { near: [[10, 285], [25, 295], ...treeBehind(0, 12)], robin: true });
  const robin = page.getByRole("button", { name: "Christmas robin" });
  await expect(robin).toBeVisible();
  await expect(pill(page)).toBeVisible();
  const box = await pill(page).boundingBox();
  const bird = await robin.boundingBox();
  const apart = box.x >= bird.x + bird.width || bird.x >= box.x + box.width
    || box.y >= bird.y + bird.height || bird.y >= box.y + box.height;
  expect(apart, "the pill leaves the robin showing and tappable").toBe(true);
});

test("the pill names the nearest find out of view, says where it is, and opens it as its row does", async ({ page }) => {
  await openAhead(page, 180, 40, { near: treeBehind(180) });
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
  await closePub(page);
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
  await openAhead(page, 180, 40, { near: treeBehind(180) });
  await expect(pill(page)).toBeVisible();
  const box = await page.locator("#mapCanvas").boundingBox();
  await dragMapFrom(page, { x: box.x + 60, y: box.y + 60 }, { x: box.x + 100, y: box.y + 110 }, { steps: 4 });
  await page.mouse.move(box.x + 100, box.y + 110);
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

test("filters hiding something much closer: the list says so under its first two results, with the true distance, and Show everything clears it", async ({ page }) => {
  await openAhead(page, 0, 40);
  await expect(nudge(page), "nothing is hidden by the default filters nearby").toHaveCount(0);
  await only(page, ["pubs"]);
  await expect(nudge(page)).toHaveText(/^Your filters are hiding something \d+m away\.\s*Show everything$/);
  const results = await page.locator("#inspectorBody .nearest-item").count();
  expect(await nudgePlace(page), "below the first two results, or all there are").toBe(Math.min(2, results));
  await expect(page.getByRole("button", { name: /^Show everything/ }), "the count at the foot is not repeated").toHaveCount(1);
  const button = nudge(page).getByRole("button", { name: "Show everything" });
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(nudge(page)).toHaveCount(0);
  expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
});

test("with a single result the line about the filters follows it", async ({ page }) => {
  await open(page);
  await onePlace(page, { name: "The Railway Arms", categoryLabel: "Pub" }, 90, { close: 0 });
  await expect(nudge(page)).toBeVisible();
  await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(1);
  expect(await nudgePlace(page)).toBe(1);
});

test("the line about the filters keeps keyboard focus on its button as the reader walks on", async ({ page, context }) => {
  await openAhead(page, 0, 40);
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
  await page.waitForFunction(() => !overviewListIsScrolling());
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
  expect(await nudgePlace(page), "below the first two of many results").toBe(2);
});

/** Only this one place matches, with the reader facing that many degrees to the left of it. */
async function onePlace(page, props, turned, { metres = 0, close = 15 } = {}) {
  if (close) await closePub(page, close);
  const heading = await page.evaluate(([over, off, away]) => {
    const { latitude, longitude } = state.userLocation;
    const pubs = nearestOverviewEntriesForFilter("pubs", latitude, longitude, Infinity).filter((entry) => entry.metres > away);
    const pub = Object.assign(pubs.reduce((a, b) => (b.metres < a.metres ? b : a)).item, over);
    state.landmarks = [pub];
    setOverviewFilters(["pubs"], { persist: false });
    return (bearingDegrees(latitude, longitude, pub.latitude, pub.longitude) - off + 360) % 360;
  }, [props, turned, metres]);
  await aim(page, heading);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
}
const visibleWords = (page) => pill(page).evaluate((el) => [...el.querySelectorAll(".ahead-hint-name, .ahead-hint-where")]
  .map((line) => [...line.childNodes].filter((node) => node.nodeType === 3 || getComputedStyle(node).position !== "absolute").map((node) => node.textContent).join("").trim()).join(" "));

test("a place with a long name is called by its kind", async ({ page }) => {
  await open(page);
  await onePlace(page, { name: "The Extraordinarily Long Named Tavern", categoryLabel: "Pub" }, 180);
  await expect(pill(page)).toContainText(/^\s*↑\s*Pub [\d.]+k?m behind you\s*$/);
});

test("on a 320px map the short words cannot be read as distance left to go", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);
  await onePlace(page, { name: "The Extraordinarily Long Named Tavern", categoryLabel: "Pub" }, 90);
  await expect(pill(page)).toHaveClass(/is-short/);
  await expect(pill(page)).not.toHaveClass(/is-wide/);
  expect(await visibleWords(page)).toMatch(/^Pub [\d.]+k?m to right$/);
  await expect(pill(page)).toContainText(/to your right/);
});

for (const [behind, said] of [[19, true], [30, false]]) {
test(`a tree ${behind} m behind is ${said ? "mentioned although everything ahead is closer" : "left to the list"}`, async ({ page }) => {
  await open(page);
  await page.evaluate((away) => {
    // Five trees 14 to 18 m ahead and one behind, facing north.
    const { point, latitude, longitude } = state.userLocation;
    const unit = metresPerWorldUnit(latitude);
    const trees = state.trees.slice(0, 6);
    trees.forEach((tree, i) => {
      const north = i === 5 ? -away : 14 + i;
      const east = i === 5 ? 0 : (i - 2) * 3;
      Object.assign(tree, { latitude: latitude + north / 111320, longitude: longitude + east / (111320 * Math.cos(latitude * Math.PI / 180)), point: { x: point.x + east / unit, y: point.y - north / unit } });
    });
    state.trees = trees;
    setOverviewFilters(["trees"], { persist: false });
  }, behind);
  await aim(page, 0);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  expect(await page.evaluate(() => aheadChoice().finds.length)).toBe(5);
  if (!said) return expect(pill(page)).toBeHidden();
  await expect(pill(page)).toContainText(/19m behind you/);
});
}

for (const [width, height] of [[393, 727], [320, 568]]) {
  test(`${width}px wide with text at 200%: the pill keeps all its words`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await onePlace(page, { name: "The Railway Arms", categoryLabel: "Pub" }, 90);
    await expect(pill(page)).toBeVisible();
    const fits = await pill(page).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll(".ahead-hint-name, .ahead-hint-where")].every((line) => {
        const at = line.getBoundingClientRect();
        return line.scrollWidth <= line.clientWidth && at.top >= box.top && at.bottom <= box.bottom;
      });
    });
    expect(fits, "no words are cut off or spill out").toBe(true);
    const box = await pill(page).boundingBox();
    const map = await mapNow(page);
    expect(box.x).toBeGreaterThanOrEqual(map.left);
    expect(box.x + box.width).toBeLessThanOrEqual(map.right);
    expect(box.y + box.height).toBeLessThanOrEqual(map.bottom);
    const overDot = map.dot.x + 21 > box.x && map.dot.x - 21 < box.x + box.width && map.dot.y + 21 > box.y && map.dot.y - 21 < box.y + box.height;
    expect(overDot, "the dot and its halo are clear").toBe(false);
  });

  test(`${width}px wide with text at 200%: the line about the filters keeps all its words`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await onePlace(page, { name: "The Railway Arms", categoryLabel: "Pub" }, 90, { close: 0 });
    await expect(nudge(page)).toBeVisible();
    const lines = await nudge(page).evaluate((row) => {
      const note = row.querySelector(".source-note");
      const range = document.createRange();
      range.selectNodeContents(note);
      return { note: note.clientWidth, row: row.clientWidth, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size };
    });
    expect(lines.note, "the sentence has most of the row").toBeGreaterThan(lines.row * 0.6);
    expect(lines.lines).toBeLessThanOrEqual(5);
  });
}

test("focus on Show everything passes between the line at the top and the count at the foot, else to the first row", async ({ page }) => {
  await openAhead(page, 0, 40);
  await only(page, ["pubs"]);
  await expect(nudge(page)).toBeVisible();
  await nudge(page).getByRole("button", { name: "Show everything" }).focus();
  await page.evaluate(() => { window.__metres = hiddenFindMetres; window.hiddenFindMetres = () => null; requestDraw(); });
  await expect(nudge(page)).toHaveCount(0);
  const foot = page.locator("#inspectorBody .nearest-excluded").getByRole("button", { name: /^Show everything/ });
  await expect(foot).toBeFocused();
  await expect(foot, "scrolled into view").toBeInViewport({ ratio: 0.99 });
  await page.evaluate(() => { window.hiddenFindMetres = window.__metres; requestDraw(); });
  await expect(nudge(page).getByRole("button", { name: "Show everything" })).toBeFocused();
  await expect(nudge(page).getByRole("button", { name: "Show everything" })).toBeInViewport({ ratio: 0.99 });
  await page.evaluate(() => { window.hiddenFindMetres = () => null; window.nearbyExcludedRowHtml = () => ""; requestDraw(); });
  await expect(nudge(page)).toHaveCount(0);
  await expect(page.locator("#inspectorBody .nearest-list > li:not(.nearest-more) .nearest-item").first()).toBeFocused();
  await expect(page.locator("#inspectorBody .nearest-list > li:not(.nearest-more) .nearest-item").first()).toBeInViewport({ ratio: 0.99 });
});

test("the line about the filters is announced once as it arrives, not for each new distance", async ({ page }) => {
  await openAhead(page, 0, 40);
  await page.evaluate(() => {
    window.__said = [];
    const status = document.getElementById("inspectorStatus");
    new MutationObserver(() => { if (/hiding something/.test(status.textContent)) window.__said.push(status.textContent); })
      .observe(status, { childList: true, characterData: true, subtree: true });
    window.hiddenFindMetres = () => null;
  });
  await only(page, ["pubs"]);
  await expect(page.locator("#inspectorStatus"), "the new filters' own count is said first").toContainText(/\d+ results?$/);
  await page.evaluate(() => { window.hiddenFindMetres = () => 20; requestDraw(); });
  await expect.poll(() => page.evaluate(() => window.__said)).toEqual(["Your filters are hiding something 20m away."]);
  await page.evaluate(() => { window.hiddenFindMetres = () => 14; requestDraw(); });
  await expect(nudge(page)).toContainText("14m away");
  await page.waitForFunction(() => _loadingStatusTimers.size === 0); // nothing is waiting to be said
  expect(await page.evaluate(() => window.__said.length)).toBe(1);
  // It leaves the status with the list that drops it, and is said again when it comes back.
  const left = await page.evaluate(() => {
    window.hiddenFindMetres = () => null;
    selectOverview();
    return { line: document.querySelectorAll("#inspectorBody .nearest-hidden-near").length, status: document.getElementById("inspectorStatus").textContent };
  });
  expect(left.line).toBe(0);
  expect(left.status).not.toContain("hiding something");
  await page.evaluate(() => { window.hiddenFindMetres = () => 20; requestDraw(); });
  await expect.poll(() => page.evaluate(() => window.__said.length)).toBe(2);
});

test("the pill is announced again when it turns to another find, never sooner than ten seconds after the last time", async ({ page }) => {
  await openAhead(page, 180, 40, { near: [[15, 0], [18, 0]] });
  await expect(pill(page)).toBeVisible();
  await page.evaluate(() => {
    const status = document.getElementById("aheadHintStatus");
    window.__said = [];
    new MutationObserver(() => { if (status.textContent) window.__said.push([performance.now(), status.textContent]); }).observe(status, { childList: true, characterData: true, subtree: true });
    // The place now named is no longer there: the pill turns to the next one.
    window.__gone = _aside.entry.item;
    window.__first = _aside.announcedAt;
    for (const key of ["trees", "landmarks", "cows", "waterFeatures", "paths"]) state[key] = state[key].filter((item) => item !== window.__gone);
    selectOverview();
    requestDraw();
  });
  await expect.poll(() => page.evaluate(() => _aside.shown && _aside.entry.item !== window.__gone)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__said.length), { timeout: 15_000 }).toBe(1);
  const [at, words, first, now] = await page.evaluate(() => [...window.__said[0], window.__first, _aside.text]);
  expect(at - first).toBeGreaterThanOrEqual(9990);
  expect(words).toBe(now);
});

test("a cow the pill names is still the same cow when the herd is reported afresh", async ({ page }) => {
  await open(page);
  const bearing = await page.evaluate(() => {
    const { latitude, longitude } = state.userLocation;
    const cow = state.cows.find((item) => item.serialNo === "E2E-002");
    const { point } = state.userLocation;
    Object.assign(cow, { latitude: latitude + 15 / 111320, longitude, point: { x: point.x, y: point.y - 15 / metresPerWorldUnit(latitude) } });
    state.cows = [cow];
    setOverviewFilters(["cows"], { persist: false });
    return bearingDegrees(latitude, longitude, state.cows[0].latitude, state.cows[0].longitude);
  });
  await aim(page, (bearing + 180) % 360);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  await expect(pill(page)).toContainText(/behind you/);
  await page.evaluate(() => {
    window.__swings = 0;
    const arrow = document.querySelector(".ahead-hint-arrow");
    new MutationObserver(() => { if (arrow.classList.contains("is-swinging")) window.__swings += 1; }).observe(arrow, { attributeFilter: ["class"] });
    applyCowData(state.cows.map((cow) => ({ ...cow })), state.cowPastures, Date.now(), { persist: false });
    requestDraw();
  });
  await page.waitForFunction(() => _aside.entry.item === state.cows[0]);
  await waitForFrames(page, 5);
  expect(await page.evaluate(() => window.__swings), "it does not turn as if to another find").toBe(0);
  await expect(pill(page)).toBeVisible();
});

test("a cow with no serial number that has wandered is still the same cow to the pill", async ({ page }) => {
  await open(page);
  const bearing = await page.evaluate(() => {
    const { point, latitude, longitude } = state.userLocation;
    const cow = { ...state.cows[0], serialNo: undefined, latitude: latitude + 15 / 111320, longitude, point: { x: point.x, y: point.y - 15 / metresPerWorldUnit(latitude) } };
    state.cows = [cow];
    setOverviewFilters(["cows"], { persist: false });
    return bearingDegrees(latitude, longitude, cow.latitude, cow.longitude);
  });
  await aim(page, (bearing + 180) % 360);
  await page.waitForFunction(() => Number.isFinite(state.compassHeading));
  await settled(page);
  await expect(pill(page)).toContainText(/behind you/);
  await page.evaluate(() => {
    window.__swings = 0;
    const arrow = document.querySelector(".ahead-hint-arrow");
    new MutationObserver(() => { if (arrow.classList.contains("is-swinging")) window.__swings += 1; }).observe(arrow, { attributeFilter: ["class"] });
    // The next report of the herd: the same animal, five metres further on.
    const metres = 5 / metresPerWorldUnit(state.userLocation.latitude);
    applyCowData(state.cows.map((cow) => ({ ...cow, latitude: cow.latitude + 5 / 111320, point: { x: cow.point.x, y: cow.point.y - metres } })), state.cowPastures, Date.now(), { persist: false });
    requestDraw();
  });
  await page.waitForFunction(() => _aside.entry.item === state.cows[0]);
  await waitForFrames(page, 5);
  expect(await page.evaluate(() => window.__swings), "it does not turn as if to another find").toBe(0);
  await expect(pill(page)).toBeVisible();
});

test("dragging the sheet does not write the pill's words again", async ({ page }) => {
  await openAhead(page, 0, 40, { near: treeBehind(0) });
  await expect(pill(page)).toBeVisible();
  const seen = await page.evaluate(async () => {
    let writes = 0;
    new MutationObserver((changes) => { writes += changes.length; }).observe(document.querySelector(".ahead-hint-name"), { childList: true, characterData: true, subtree: true });
    const real = bestVisibleCanvasRect;
    const words = _aside.text;
    const places = new Set();
    for (let px = 1; px <= 20; px += 1) {
      window.bestVisibleCanvasRect = () => { const rect = real(); return { ...rect, height: rect.height - px * pixelRatio() }; };
      syncAheadHint();
      places.add(document.getElementById("aheadHint").style.transform);
      await Promise.resolve();
    }
    return { writes, places: places.size, same: words === _aside.text };
  });
  expect(seen.places, "the pill follows the height").toBeGreaterThan(10);
  expect(seen).toMatchObject({ writes: 0, same: true });
});

test("a pill grown for large text shortens as the map gets too short for it, and grows back", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await onePlace(page, { name: "The Railway Arms", categoryLabel: "Pub" }, 90);
  await expect(pill(page)).toHaveClass(/is-wide/);
  const seen = await page.evaluate(async () => {
    const button = document.getElementById("aheadHint");
    const name = button.querySelector(".ahead-hint-name");
    let writes = 0;
    new MutationObserver((changes) => { writes += changes.length; }).observe(name, { childList: true, characterData: true, subtree: true });
    const real = bestVisibleCanvasRect;
    const at = async (height) => {
      window.bestVisibleCanvasRect = () => ({ ...real(), height: height * pixelRatio() });
      syncAheadHint();
      await Promise.resolve();
      const was = writes;
      writes = 0;
      return { short: button.classList.contains("is-short"), wrote: was > 0 };
    };
    return [await at(400), await at(399), await at(60), await at(59), await at(400)];
  });
  expect(seen.map((step) => step.short)).toEqual([false, false, true, true, false]);
  expect(seen.map((step) => step.wrote), "only as it crosses its own height").toEqual([false, false, true, false, true]);
});

async function still(page) {
  await settled(page);
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await settled(page);
}

for (const theme of ["light", "dark"]) {
  test(`snapshot: nearby facing five finds, something behind (${theme})`, async ({ page }) => {
    await openAhead(page, 0, 40, { theme, frozen: true, near: treeBehind(0) }); // well inside "behind you", so the words do not depend on how the turn went
    await still(page);
    await expect(pill(page)).toBeVisible();
    await expect(pill(page)).toContainText(/\d+m behind you/);
    await expect(page).toHaveScreenshot(`nearby-ahead-behind-${theme}.png`);
  });

  test(`snapshot: nearby filters hiding something closer (${theme})`, async ({ page }) => {
    await openAhead(page, 0, 40, { theme, frozen: true });
    await only(page, ["pubs"]);
    await expect(nudge(page)).toBeVisible();
    await still(page);
    await expect(page).toHaveScreenshot(`nearby-ahead-filters-hiding-${theme}.png`);
  });
}

test("snapshot: nearby several filters picked, the line about them under the first two results", async ({ page }) => {
  await openAhead(page, 0, 40, { frozen: true });
  await only(page, ["pubs", "cafes"]);
  await page.evaluate(() => { window.hiddenFindMetres = () => 20; selectOverview(); });
  await expect(page.locator("#inspectorBody .nearby-summary")).toHaveCount(0);
  await nudge(page).evaluate((row) => row.scrollIntoView({ block: "end" }));
  await page.waitForFunction(() => !overviewListIsScrolling());
  await still(page);
  await expect(page).toHaveScreenshot("nearby-ahead-several-filters.png");
});

test("snapshot: nearby five finds ahead, nothing behind", async ({ page }) => {
  await openAhead(page, 0, 40, { frozen: true });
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

for (const [name, metres, file] of [
  ["snapshot: nearby with nothing ahead, the pill says where to turn", 15, "nearby-ahead-nothing-ahead.png"],
  ["snapshot: nearby with nothing ahead and nothing close behind", 0, "nearby-ahead-nothing-close.png"],
]) {
test(name, async ({ page }) => {
  await open(page, { frozen: true });
  if (metres) await closePub(page, metres);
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
  if (metres) await expect(pill(page)).toContainText(/behind/);
  else await expect(pill(page)).toBeHidden();
  expect((await mapNow(page)).pins).toEqual([]);
  await expect(page).toHaveScreenshot(file);
});
}

test("snapshot: nearby facing five finds with the phone raised", async ({ page }) => {
  await openAhead(page, 0, 60, { frozen: true });
  await still(page);
  expect(await page.evaluate(() => tiltActive())).toBe(true);
  await expect(page).toHaveScreenshot("nearby-ahead-raised.png");
});

test("snapshot: nearby zoomed out to a find beyond the walking radius", async ({ page }) => {
  await open(page, { frozen: true });
  const ring = await page.evaluate(() => walkingDistanceToMetres(state.walkingDistanceMinutes));
  await onePlace(page, {}, 0, { metres: ring * 1.3, close: 0 });
  await still(page);
  expect(await page.evaluate(() => aheadChoice().beyond)).toBe(true);
  expect((await mapNow(page)).pins).toHaveLength(1);
  await expect(page).toHaveScreenshot("nearby-ahead-beyond.png");
});

test("snapshot: nearby just after the heading is lost", async ({ page }) => {
  await openAhead(page, 180, 40, { frozen: true });
  await page.evaluate(() => {
    clearInterval(window.__aimTimer);
    dropCompassHeading();
    state.aheadGrace.until = Infinity; // the wait before the map goes out to the ring never ends
    requestDraw();
  });
  await still(page);
  expect(await page.evaluate(() => aheadGraceActive())).toBe(true);
  await expect(pill(page)).toBeHidden();
  await expect(page).toHaveScreenshot("nearby-ahead-heading-lost.png");
});

test("snapshot: nearby pill shortened on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openAhead(page, 90, 40, { frozen: true, near: treeBehind(90) });
  await still(page);
  await expect(pill(page)).toHaveClass(/is-short/);
  await expect(page).toHaveScreenshot("nearby-ahead-short-pill.png");
});

test("snapshot: nearby nothing found, the filters are hiding something", async ({ page }) => {
  await open(page, { frozen: true });
  await page.evaluate(() => {
    setOverviewFilters(["courts"], { persist: false });
    const courts = new Set(allEntriesForActiveFilters().map((entry) => entry.item));
    state.landmarks = state.landmarks.filter((place) => !courts.has(place));
    selectOverview();
  });
  await aim(page, 0);
  await expect(nudge(page)).toBeVisible();
  await still(page);
  await expect(page.locator("#inspectorBody .empty")).toHaveText(/No nearby courts found/);
  await expect(page).toHaveScreenshot("nearby-ahead-empty-filters-hiding.png");
});

for (const [name, close, file] of [
  ["snapshot: nearby hint with large text", 15, "nearby-ahead-large-text-hint.png"],
  ["snapshot: nearby filter line with large text", 0, "nearby-ahead-large-text.png"],
]) {
test(name, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, { frozen: true });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await onePlace(page, { name: "The Railway Arms", categoryLabel: "Pub" }, 90, { close });
  // The heading and tabs fill the sheet at this size: scrolled to the line.
  if (!close) await nudge(page).evaluate((row) => row.scrollIntoView({ block: "end" }));
  await page.waitForFunction(() => !overviewListIsScrolling());
  await still(page);
  if (close) {
    await expect(pill(page)).toHaveClass(/is-wide/);
  } else {
    await expect(pill(page)).toBeHidden();
    await expect(nudge(page).locator(".source-note")).toBeInViewport({ ratio: 0.99 });
  }
  await expect(page).toHaveScreenshot(file);
});
}
