// @ts-check
// Nearby's five nearest finds are drawn as numbered dots (white, dark green ring and digit, 24 px) instead of pins, so none
// can be hidden inside a count badge: the owner's parade of a restaurant and two shops within 10 m of each other was one
// badge "3". The dots are numbered by distance, fan out when they would touch, open their find when tapped, give way to the
// ordinary pins after a zoom gesture or a selection, and carry the same number as a chip on their rows in the Nearby list.
const { test, expect } = require("@playwright/test");
const {
  skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForNearbyDataLanded, tapCanvasPoint, waitForFrames,
} = require("./helpers");

// Nothing is within 270 m of SPOT but a clump of five trees 274 to 284 m out: a dense frame that fans out.
const SPOT = { latitude: 51.65216, longitude: 0.02605, accuracy: 10 };

test.use({ reducedMotion: "reduce", geolocation: SPOT, permissions: ["geolocation"] });

// The community overlay is served here (landed, empty unless a test fills it) so the high-value cue does not depend on the server.
let overlay = { entries: {} };
test.beforeEach(async ({ page }) => {
  overlay = { entries: {} };
  await page.route("**/api/community/overlay", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: overlay.entries }),
  }));
});

async function openNearby(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await waitForNearbyDataLanded(page);
  await expect(page.locator(".nearest-list .nearest-item").first()).toBeVisible();
  await page.evaluate(() => {
    for (const id of ["consentBanner", "locationInviteBanner", "adventureBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
  await waitForUiToSettle(page);
}

// The owner's parade: a restaurant and two shops within 10 m of each other, 162 to 168 m out, under "Everything" and a 2 min walk.
async function seedParade(page) {
  await page.evaluate(() => {
    const origin = nearbyOrigin();
    const at = (north, east) => {
      const latitude = origin.latitude + north / 111320;
      const longitude = origin.longitude + east / (111320 * Math.cos(origin.latitude * Math.PI / 180));
      return { latitude, longitude, point: projectLonLat(longitude, latitude) };
    };
    state.landmarks.push(
      { id: "dots-hillside", name: "Hillside Tandoori", category: "restaurant", ...at(162, 0) },
      { id: "dots-lidl", name: "Lidl", category: "supermarket", ...at(165, 6) },
      { id: "dots-onest", name: "Onest", category: "convenience", ...at(168, 3) },
    );
    setOverviewFilters(FILTER_SUBFILTERS.map((subfilter) => subfilter.key), { persist: false });
    state.walkingDistanceMinutes = 2.4;
    resetNearbyAutoZoom();
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
  });
  await waitForUiToSettle(page);
}

// A place 5 m from you, under "Everything": its dot is the nearest and sits right where the blue You dot and its label are.
async function seedNear(page) {
  await page.evaluate(() => {
    const origin = nearbyOrigin();
    const latitude = origin.latitude + 5 / 111320;
    state.landmarks.push({ id: "dots-near", name: "Corner Cafe", category: "cafe", latitude, longitude: origin.longitude, point: projectLonLat(origin.longitude, latitude) });
    setOverviewFilters(FILTER_SUBFILTERS.map((subfilter) => subfilter.key), { persist: false });
    resetNearbyAutoZoom();
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
  });
  await waitForUiToSettle(page);
}

// The gentle tilt users get (full 3D is not offered): facing north at 35 degrees of pitch, the compass kept live.
async function holdPhoneUp(page) {
  await page.evaluate(() => {
    state.map3dEnabled = false;
    state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.tiltBetaTarget = 35; state.tiltBetaSmoothed = 35;
    requestDraw();
  });
  await page.waitForFunction(() => tiltActive());
  await page.evaluate(() => { stopViewportAnimation(); ensureOverviewTargetsVisible({ animate: false, force: true }); });
  await waitForUiToSettle(page);
}

async function openScene(page, { scene, tilted }) {
  await openNearby(page);
  if (scene === "parade") await seedParade(page);
  if (scene === "near") await seedNear(page);
  if (tilted) await holdPhoneUp(page);
  await page.waitForFunction(() => state.canvasMotion && state.canvasMotion.capped === false);
  await settleMapIconsAndDraw(page);
}

// The dots as drawn now, in canvas px, nearest first. (Without the feature there is nothing to read: the list is empty and
// the specs fail on "no dots" rather than on a missing function.)
const readDots = (page) => page.evaluate(() => {
  const dpr = pixelRatio();
  if (typeof nearbyDotLayout !== "function") return { dpr, dots: [] };
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : worldToScreen;
  const rows = nearbyDotRows();
  window.__dotItems = rows.map((row) => row.item); // kept for itemsInMarkers, which is asked again after the dots are gone
  return {
    dpr,
    dots: nearbyDotLayout(toScreen).map((dot, i) => ({
      rank: dot.rank, key: dot.key, name: dot.item.name || dot.item.commonName, x: dot.x, y: dot.y, trueX: dot.trueX, trueY: dot.trueY,
      nudged: dot.nudged, metres: rows[i].entry.metres,
    })),
  };
});

// Pixels of the canvas the dots are drawn on (the main canvas flat, the overlay in the tilt).
const paintAt = (page, points) => page.evaluate((pts) => {
  const ctx = (tiltActive() ? els.overlayCanvas : els.canvas).getContext("2d");
  return pts.map(([x, y]) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data));
}, points);

// Which of the five finds a multi-item marker would hold if they were pins at this camera: the dense scene the dots are for.
const groupedWithoutDots = (page) => page.evaluate(() => {
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : worldToScreen;
  const base = activeIconLookup();
  const five = nearbyFrameRows().map((row) => row.item);
  const lookup = { ...base };
  for (const type of ["tree", "landmark", "cow", "path", "water"]) lookup[type] = new Set([...(base[type] || []), ...five]);
  resetMarkerGroupMemory();
  const markers = buildMapMarkers(lookup, toScreen);
  resetMarkerGroupMemory();
  return markers.filter((marker) => marker.items.length > 1 && marker.items.some((item) => five.includes(item))).length;
});

// Whether each find the dots stood for (as read by readDots) is among the items of the markers the app builds at this camera.
const dotFindsInMarkers = (page) => page.evaluate(() => {
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : worldToScreen;
  resetMarkerGroupMemory();
  const markers = buildActiveMapMarkers(toScreen);
  resetMarkerGroupMemory();
  return (window.__dotItems || []).map((item) => markers.some((marker) => marker.items.includes(item)));
});

const dotCount = (page) => page.evaluate(() => (typeof nearbyDotRows === "function" ? nearbyDotRows().length : 0));
const zoomButton = (page) => page.getByRole("button", { name: /^Zoom to nearest/ });

async function wheelZoom(page, deltaY) {
  await page.evaluate((delta) => {
    const rect = els.canvas.getBoundingClientRect();
    els.canvas.dispatchEvent(new WheelEvent("wheel", {
      deltaY: delta, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.2, bubbles: true, cancelable: true,
    }));
  }, deltaY);
  await page.waitForFunction(() => !zoomGestureLive() && state.wheelRadiusSettleTimer == null);
}

// The map is drawn tilted back at the pitch the phone is held at, facing north: not only "tiltActive()", which reads the pitch the
// test set itself.
async function expectTiltedMapDrawn(page) {
  const drawn = await page.evaluate(() => ({ rotateX: state.renderedTiltRotateXDeg, wanted: tiltRotateXDeg(), heading: state.renderedNavigationHeading }));
  expect(drawn.rotateX, "the map is drawn tilted back, near 30 degrees at a 35 degree pitch").toBeGreaterThan(25);
  expect(drawn.rotateX).toBeLessThan(35);
  expect(Math.abs(drawn.rotateX - drawn.wanted), "the drawn tilt has caught up with the held pitch").toBeLessThan(0.05);
  expect(drawn.heading, "facing north").toBe(0);
}

// A find a few metres from you: its dot keeps the blue You dot visible and the You label is placed clear of every dot.
async function expectYouDotAndLabelClear(page) {
  const { dpr, dots } = await readDots(page);
  expect(dots.length, "the cafe and the four trees beyond").toBe(5);
  expect(dots[0].metres, "precondition: the nearest find is a few metres away").toBeLessThan(10);
  const seen = await page.evaluate(() => {
    const labels = [];
    const real = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
      if (text === "You") labels.push({ x, y, width: this.measureText("You").width, size: parseFloat(/([\d.]+)px/.exec(this.font)[1]) });
      return real.call(this, text, x, y, ...rest);
    };
    try { draw(); } finally { CanvasRenderingContext2D.prototype.fillText = real; }
    const user = (tiltActive() ? worldToScreenForOverlayTilted : worldToScreen)(state.userLocation.point);
    return { labels, user: { x: user.x, y: user.y } };
  });
  const radius = 12 * dpr;
  for (const dot of dots) expect(Math.hypot(dot.x - seen.user.x, dot.y - seen.user.y), `dot ${dot.rank} is clear of the You dot`).toBeGreaterThanOrEqual(radius + 1);
  // The You dot is blue round its centre (a leader or the tick at a find's spot can cross a pixel or two of it).
  const around = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [seen.user.x + 3 * dpr * Math.cos(k * Math.PI / 4), seen.user.y + 3 * dpr * Math.sin(k * Math.PI / 4)]);
  const blues = (await paintAt(page, around)).filter(([r, , b]) => b > 200 && r < 90).length;
  expect(blues, "the You dot is painted blue all round its centre, not covered by a dot").toBeGreaterThanOrEqual(5);
  expect(seen.labels.length, "the You label is drawn once").toBe(1);
  const label = seen.labels[0];
  const box = { left: label.x, right: label.x + label.width, top: label.y - label.size * 0.8, bottom: label.y + label.size * 0.2 };
  for (const dot of dots) {
    const nearestX = Math.max(box.left, Math.min(dot.x, box.right));
    const nearestY = Math.max(box.top, Math.min(dot.y, box.bottom));
    expect(Math.hypot(dot.x - nearestX, dot.y - nearestY), `the label is not over dot ${dot.rank}`).toBeGreaterThanOrEqual(radius);
  }
}

const SCENES = [{ scene: "parade", count: 3 }, { scene: "trees", count: 5 }];

test.describe("Nearby numbered dots", () => {
  for (const { scene, count } of SCENES) {
    for (const tilted of [false, true]) {
      const mode = tilted ? "gentle tilt" : "flat";

      test(`${scene} scene, ${mode}: the nearest finds are numbered dots by distance, in no badge, none touching, each by its find`, async ({ page }) => {
        await openScene(page, { scene, tilted });
        const { dpr, dots } = await readDots(page);
        expect(dots.length, "the nearest finds are drawn as dots").toBe(count);
        expect(dots.map((dot) => dot.rank), "numbered 1 to n").toEqual(dots.map((_, i) => i + 1));
        expect(dots.map((dot) => dot.metres), "nearest first").toEqual(dots.map((dot) => dot.metres).sort((a, b) => a - b));
        if (scene === "parade") expect(dots.map((dot) => dot.name)).toEqual(["Hillside Tandoori", "Lidl", "Onest"]);
        expect(await groupedWithoutDots(page), "the scene is dense: as pins, a badge would hold some of these finds").toBeGreaterThan(0);
        expect(await dotFindsInMarkers(page), "and as dots none of them is in a marker").toEqual(dots.map(() => false));
        const diameter = 24 * dpr;
        for (const dot of dots) expect(Math.hypot(dot.x - dot.trueX, dot.y - dot.trueY), `dot ${dot.rank} is within a diameter of its find`).toBeLessThanOrEqual(diameter + 1e-6);
        for (let i = 0; i < dots.length; i += 1) {
          for (let j = i + 1; j < dots.length; j += 1) {
            expect(Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y), `dots ${i + 1} and ${j + 1} do not touch`).toBeGreaterThanOrEqual(diameter - 1e-6);
          }
        }
        // Painted: a white body with a dark green ring, the inverse of the dark count badges. The ring is looked for across its
        // 2 px at the four compass points (antialiasing can leave a single pixel pale; a leader or the You label can cross one
        // of the points), the body just inside its top.
        const compass = [[0, -1], [0, 1], [-1, 0], [1, 0]];
        const ringAt = (dot) => compass.flatMap(([ux, uy]) => [10, 11, 12].map((r) => [dot.x + ux * r * dpr, dot.y + uy * r * dpr]));
        const pixels = await paintAt(page, dots.flatMap((dot) => [[dot.x, dot.y - 8 * dpr], ...ringAt(dot)]));
        dots.forEach((dot, i) => {
          const [body, ...ring] = pixels.slice(13 * i, 13 * i + 13);
          expect(Math.min(...body.slice(0, 3)), `dot ${dot.rank} is white inside`).toBeGreaterThanOrEqual(240);
          const dark = [0, 1, 2, 3].filter((side) => ring.slice(3 * side, 3 * side + 3).some((pixel) => Math.max(...pixel.slice(0, 3)) <= 110));
          expect(dark.length, `dot ${dot.rank} has a dark green ring`).toBeGreaterThanOrEqual(3);
        });
      });

      test(`${scene} scene, ${mode}: a tap on a dot opens that find and the dots go; Back brings them back on the default frame`, async ({ page }) => {
        await openScene(page, { scene, tilted });
        const { dots } = await readDots(page);
        const target = dots[1];
        expect(target, "there is a second dot to tap").toBeTruthy();
        await tapCanvasPoint(page, { x: target.x, y: target.y });
        await expect.poll(() => page.evaluate(() => decodeURIComponent(location.hash))).toContain(target.key);
        expect(await dotCount(page), "the dots are gone while a find is selected").toBe(0);
        await page.goBack();
        await waitForUiToSettle(page);
        await expect.poll(() => dotCount(page), "Back brings the dots back").toBe(count);
        expect(await page.evaluate(() => nearbyCameraRadiusMetres() === nearbyFrameRadiusMetres()), "on the default frame").toBe(true);
        expect((await readDots(page)).dots.map((dot) => dot.key), "the same finds with the same numbers").toEqual(dots.map((dot) => dot.key));
      });
    }

    test(`${scene} scene: the list's chips carry the dots' numbers, on exactly those rows, and are hidden from assistive tech`, async ({ page }) => {
      await openScene(page, { scene, tilted: false });
      const { dots } = await readDots(page);
      expect(dots.length, "the nearest finds are drawn as dots").toBe(count);
      const chips = await page.evaluate(() => [...document.querySelectorAll(".nearest-item")].map((row) => {
        const chip = row.querySelector(".nearest-rank");
        return { key: row.dataset.overviewKey, digit: chip ? chip.textContent : null, hidden: chip ? chip.getAttribute("aria-hidden") : null };
      }));
      // The list can be heads-up ordered under a live compass, so the set of rows and the digit on each, not their order.
      expect(chips.filter((chip) => chip.digit !== null).map((chip) => [chip.key, chip.digit]).sort()).toEqual(dots.map((dot) => [dot.key, String(dot.rank)]).sort());
      expect(chips.filter((chip) => chip.digit !== null).every((chip) => chip.hidden === "true"), "the chips are aria-hidden").toBe(true);
      // The chip takes the pin-ink token and the row text's weight, as the dot's ring and digit do.
      const style = await page.locator(".nearest-rank").first().evaluate((chip) => { const cs = getComputedStyle(chip); return { border: cs.borderTopColor, color: cs.color, weight: cs.fontWeight }; });
      expect(style, "the chip is dark pin green with a bold digit").toEqual({ border: "rgb(35, 61, 48)", color: "rgb(35, 61, 48)", weight: "800" });
    });

    test(`${scene} scene: after a zoom gesture the dots are gone, the pins and badges return, and Zoom to nearest brings the dots back`, async ({ page }) => {
      await openScene(page, { scene, tilted: false });
      const { dots } = await readDots(page);
      expect(dots.length, "the nearest finds are drawn as dots").toBe(count);
      await wheelZoom(page, 100);
      expect(await dotCount(page), "no dots once the reader has zoomed").toBe(0);
      await expect(page.locator(".nearest-rank"), "and no chips").toHaveCount(0);
      await expect(zoomButton(page)).toHaveText(`Zoom to nearest ${count}`);
      expect(await dotFindsInMarkers(page), "the finds are ordinary pins and badge members again").toEqual(dots.map(() => true));
      await zoomButton(page).click();
      await waitForUiToSettle(page);
      await expect.poll(() => dotCount(page)).toBe(count);
      await expect(page.locator(".nearest-rank")).toHaveCount(count);
    });
  }

  test("a dot shows a pointer cursor under the mouse, and none elsewhere", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "a hover cursor is a mouse affordance");
    await openScene(page, { scene: "trees", tilted: false });
    const { dots } = await readDots(page);
    expect(dots.length, "the nearest finds are drawn as dots").toBe(5);
    const client = (dot) => page.evaluate(({ x, y }) => {
      const rect = els.canvas.getBoundingClientRect();
      const dpr = pixelRatio();
      return { x: rect.left + (x - state.canvasInsetX) / dpr, y: rect.top + (y - state.canvasInsetY) / dpr };
    }, dot);
    const over = await client(dots[3]);
    await page.mouse.move(over.x - 60, over.y - 140);
    await page.mouse.move(over.x, over.y);
    await expect.poll(() => page.evaluate(() => els.canvas.style.cursor)).toBe("pointer");
    await page.mouse.move(40, 360);
    await expect.poll(() => page.evaluate(() => els.canvas.style.cursor)).toBe("");
  });

  test("the high-value tree's dot has the single gold ring", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    const { dpr, dots } = await readDots(page);
    expect(dots.length, "the nearest finds are drawn as dots").toBe(5);
    // Everything but the third dot's tree has been checked twice; that one has never been checked.
    overlay.entries = Object.fromEntries((await page.evaluate(() => nearbyDotRows().map((row) => [row.rank, communityTreeTarget(row.item)])))
      .filter(([rank]) => rank !== 3).map(([, target]) => [target, { s: "confirmed", n: 2, t: 1 }]));
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => nearbyDotRows().map((row) => Boolean(communityTreeHighValue(row.item))).join() === "false,false,true,false,false");
    await settleMapIconsAndDraw(page);
    const edge = 13.25 * dpr; // just outside the 24 px body and its 1 px white gap: inside a gold ring's 2.5 px, inside a plain dot's white halo
    const samples = dots.flatMap((dot) => [[dot.x + edge, dot.y], [dot.x - edge, dot.y], [dot.x, dot.y + edge], [dot.x, dot.y - edge]]);
    const pixels = await paintAt(page, samples);
    // The ring's own colour is pure gold (r - b about 197): a neighbour's halo or leader can cover a sample of a crowded dot on a phone, and
    // a pin's gold glow behind a plain dot is far paler.
    const goldSamples = (i) => pixels.slice(4 * i, 4 * i + 4).filter(([r, , b]) => r - b > 150).length;
    expect(goldSamples(2), "the never-checked tree's dot is ringed in gold").toBeGreaterThanOrEqual(2);
    for (const i of [0, 1, 3, 4]) expect(goldSamples(i), `dot ${i + 1} has no gold ring`).toBe(0);
  });

  test("the gold ring is gated like the pin's glow: a plain dot for a tree out of reach, the adventure tree and a confirmed tree, one ring for each that could still earn", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    const { dpr, dots } = await readDots(page);
    expect(dots.length, "the nearest finds are drawn as dots").toBe(5);
    const targets = await page.evaluate(() => nearbyDotRows().map((row) => communityTreeTarget(row.item)));
    // 1 never checked, 2 checked once (needs a second), 3 confirmed twice, 4 the first-location adventure tree, 5 never checked.
    overlay.entries = { [targets[1]]: { s: "verified", n: 1, t: 1 }, [targets[2]]: { s: "confirmed", n: 2, t: 1 } };
    await page.evaluate(([adventure]) => { treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target: adventure, shownAt: Date.now() }); communityLoadOverlay(); }, [targets[3]]);
    const goldFlags = () => page.evaluate(() => nearbyDotRows().map((row) => Boolean(communityTreeHighValue(row.item))).join());
    await expect.poll(goldFlags).toBe("true,true,false,false,true");
    const ringed = async () => {
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      const now = (await readDots(page)).dots; // the camera may have moved since: read where the dots are now
      const edge = 13.25 * dpr;
      const pixels = await paintAt(page, now.flatMap((dot) => [[dot.x + edge, dot.y], [dot.x - edge, dot.y], [dot.x, dot.y + edge], [dot.x, dot.y - edge]]));
      // The ring's own colour is pure gold (r - b about 197): a neighbour's halo or leader can cover one sample of a crowded dot, and a pin's
      // gold glow behind a plain dot is far paler, so two or more pure-gold samples is a ring and none is a plain dot.
      return now.map((_, i) => pixels.slice(4 * i, 4 * i + 4).filter(([r, , b]) => r - b > 150).length >= 2);
    };
    expect(await ringed(), "a ring on the never-checked and the checked-once trees only, none on the confirmed tree or the adventure tree").toEqual([true, true, false, false, true]);
    // Without a real fix nothing is in reach: a never-checked tree is plain, a checked-once tree keeps its ring.
    await page.evaluate(() => { state.userLocation.isDefault = true; communityHighValueChanged(); });
    await expect.poll(goldFlags).toBe("false,true,false,false,false");
    expect(await ringed(), "out of reach, only the checked-once tree's dot is ringed").toEqual([false, true, false, false, false]);
  });

  test.describe("a find a few metres from you", () => {
    for (const tilted of [false, true]) {
      test(`${tilted ? "gentle tilt" : "flat"}: its dot keeps the blue You dot visible and the You label is placed clear of every dot`, async ({ page }) => {
        await openScene(page, { scene: "near", tilted });
        await expectYouDotAndLabelClear(page);
      });
    }
  });
});

// The dots obey the pins' rules in motion: the shared pin fade, the pause during a scale-changing move, the outgoing fade when a
// find is picked. A per-frame recorder (motion enabled) sees every painted frame: which dots (and at what alpha) and which pins
// or badge members (and at what alpha), so no find is ever drawn as both, and the dots never cut in or out in one frame.
test.describe("Nearby numbered dots in motion", () => {
  test.use({ reducedMotion: "no-preference" });

  const keyOf = "(item) => (item.recordNumber != null && item.recordNumber !== '' ? `tree-${item.recordNumber}` : item.id ?? item.name)";

  async function startFrameRecorder(page) {
    await page.evaluate(`(() => {
      const keyOf = ${keyOf};
      window.__frames = [];
      window.__moves = [];
      window.__phase = "start";
      const realDraw = window.draw;
      window.draw = function () {
        const frame = { t: performance.now(), phase: window.__phase, dots: [], pins: [] };
        window.__cur = frame;
        try { return realDraw.apply(this, arguments); } finally { window.__cur = null; window.__frames.push(frame); }
      };
      const realText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
        const frame = window.__cur;
        const size = /(\\d+(?:\\.\\d+)?)px/.exec(String(this.font));
        if (frame && /^[1-5]$/.test(String(text)) && /bold|700/.test(this.font) && size && Math.abs(parseFloat(size[1]) - 13 * pixelRatio()) < 0.01) {
          const dot = _nearbyDotLayout.find((d) => String(d.rank) === String(text));
          frame.dots.push({ key: dot ? keyOf(dot.item) : null, alpha: this.globalAlpha });
        }
        return realText.call(this, text, ...rest);
      };
      const realMarkers = window.drawMapMarkers;
      window.drawMapMarkers = function (ctx, markers) {
        window.__curMarkers = markers;
        try { return realMarkers.apply(this, arguments); } finally { window.__curMarkers = null; }
      };
      const realPin = window.drawItemPin;
      window.drawItemPin = function (ctx, type, item) {
        if (window.__cur) window.__cur.pins.push({ keys: [keyOf(item)], alpha: ctx.globalAlpha });
        return realPin.apply(this, arguments);
      };
      const realCluster = window.drawClusterMarker;
      window.drawClusterMarker = function (ctx, x, y) {
        const marker = (window.__curMarkers || []).find((m) => Math.hypot(m.screenPt.x - x, m.screenPt.y - y) < 2);
        if (window.__cur) window.__cur.pins.push({ keys: marker ? marker.items.map(keyOf) : [], alpha: ctx.globalAlpha });
        return realCluster.apply(this, arguments);
      };
      const realMove = window.moveCamera;
      window.moveCamera = function () {
        const result = realMove.apply(this, arguments);
        if (result !== "ignored") window.__moves.push({ phase: window.__phase, fromScale: state.viewport.scale, toScale: arguments[0] && arguments[0].scale });
        return result;
      };
    })()`);
  }

  const phase = (page, name) => page.evaluate((value) => { window.__phase = value; }, name);
  const readFrames = (page) => page.evaluate(() => ({ frames: window.__frames, moves: window.__moves }));

  // What the frames show: the strongest dot alpha, and the finds drawn as a dot and as a pin or badge member at once.
  function summarise(frames) {
    return frames.map((frame) => {
      const dotKeys = frame.dots.filter((dot) => dot.alpha > 0.2).map((dot) => dot.key);
      const pinKeys = frame.pins.filter((pin) => pin.alpha > 0.2).flatMap((pin) => pin.keys);
      return {
        t: frame.t, phase: frame.phase, dotAlpha: Math.max(0, ...frame.dots.map((dot) => dot.alpha)),
        pinAlpha: frame.pins.length ? Math.max(...frame.pins.map((pin) => pin.alpha)) : null,
        both: dotKeys.filter((key) => key && pinKeys.includes(key)),
      };
    });
  }
  const noFindAsBoth = (rows) => expect(rows.filter((row) => row.both.length).map((row) => [row.phase, row.both]), "no find is drawn as a dot and as a pin at once").toEqual([]);

  test("picking a dot's find and coming Back: the dots leave and return with the pins, never in one cut and never beside their own pins", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    const { dots } = await readDots(page);
    expect(dots.length, "the nearest finds are drawn as dots").toBe(5);
    await startFrameRecorder(page);
    await phase(page, "select");
    await tapCanvasPoint(page, { x: dots[1].x, y: dots[1].y });
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await waitForUiToSettle(page);
    await phase(page, "back");
    await page.goBack();
    await expect.poll(() => dotCount(page)).toBe(5);
    await waitForUiToSettle(page);
    await waitForFrames(page, 4);
    const { frames, moves } = await readFrames(page);
    const rows = summarise(frames);
    expect(rows.some((row) => row.dotAlpha > 0.9), "sanity: the dots were painted at full alpha before the pick").toBe(true);
    noFindAsBoth(rows);
    // The dots use the pins' fade: in no frame does one lead the other by more than half (a dot cut away while the pins still
    // leave, or dots at full alpha while the pins are still hidden, are the failures this catches).
    const leads = rows.filter((row) => row.pinAlpha != null && Math.abs(row.dotAlpha - row.pinAlpha) > 0.5)
      .map((row) => [row.phase, +row.dotAlpha.toFixed(2), +row.pinAlpha.toFixed(2)]);
    expect(leads, "the dots fade with the pins (phase, dot alpha, pin alpha)").toEqual([]);
    expect(rows.filter((row) => row.phase === "back").some((row) => row.dotAlpha > 0.9), "and the dots are back at full alpha once Back has landed").toBe(true);
    expect(moves.filter((move) => move.phase === "back").length, "Back is one camera move").toBeLessThanOrEqual(1);
  });

  test("Zoom to nearest after a zoom gesture: the five are never a dot and a pin together", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    expect((await readDots(page)).dots.length, "the nearest finds are drawn as dots").toBe(5);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5");
    await startFrameRecorder(page);
    await phase(page, "zoom-to-nearest");
    await zoomButton(page).click();
    await expect.poll(() => dotCount(page)).toBe(5);
    await waitForUiToSettle(page);
    await waitForFrames(page, 4);
    const { frames } = await readFrames(page);
    const rows = summarise(frames);
    expect(rows.some((row) => row.dotAlpha > 0.9), "sanity: the dots come back").toBe(true);
    noFindAsBoth(rows);
  });

  test("a filter change that changes the nearest five: a find that was a pin and is now a dot is not both", async ({ page }) => {
    await openScene(page, { scene: "parade", tilted: false });
    // Everything: three places and two trees are the dots, the other three clump trees are pins.
    expect((await readDots(page)).dots.length).toBe(3);
    await page.evaluate(() => {
      state.walkingDistanceMinutes = 5;
      resetNearbyAutoZoom();
      selectOverview();
      ensureOverviewTargetsVisible({ animate: false, force: true });
    });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    expect((await readDots(page)).dots.length, "the five nearest of everything are dots").toBe(5);
    await startFrameRecorder(page);
    await phase(page, "filter");
    // Trees only: the three clump trees that were pins become dots, and the places leave.
    await page.evaluate(() => { setOverviewFilters(["trees"], { persist: false }); });
    await expect.poll(async () => (await readDots(page)).dots.every((dot) => !/Hillside|Lidl|Onest/.test(dot.name))).toBe(true);
    await waitForUiToSettle(page);
    await waitForFrames(page, 6);
    const { frames } = await readFrames(page);
    const rows = summarise(frames);
    expect(rows.some((row) => row.dotAlpha > 0.9), "sanity: dots are painted after the change").toBe(true);
    noFindAsBoth(rows);
  });
});

test.describe("Nearby numbered dots snapshots", () => {
  // The map is ready to be photographed: the overlay has landed (every tree already carries its cue), the camera is still, the
  // Zoom to nearest button is not offered (the dots are only there while auto zoom is on).
  async function ready(page) {
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(zoomButton(page)).toBeHidden();
  }

  test("snapshot: Nearby, the five nearest as numbered dots", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    await ready(page);
    const { dots } = await readDots(page);
    expect(dots.map((dot) => dot.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(dots.some((dot) => dot.nudged), "the clump fans out: at least one dot is nudged off its spot").toBe(true);
    await expect(page).toHaveScreenshot("nearby-numbered-dots.png", { fullPage: false });
  });

  test("snapshot: Nearby, the five nearest as numbered dots, tilted", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: true });
    await ready(page);
    expect((await readDots(page)).dots.map((dot) => dot.rank)).toEqual([1, 2, 3, 4, 5]);
    await expectTiltedMapDrawn(page);
    await expect(page).toHaveScreenshot("nearby-numbered-dots-tilted.png", { fullPage: false });
  });

  test("snapshot: Nearby, fanned-out dots for three places in a row", async ({ page }) => {
    await openScene(page, { scene: "parade", tilted: false });
    await ready(page);
    const { dots } = await readDots(page);
    expect(dots.map((dot) => dot.name), "the owner's restaurant and two shops").toEqual(["Hillside Tandoori", "Lidl", "Onest"]);
    expect(dots.some((dot) => dot.nudged), "at least one dot is nudged off its spot, with a leader").toBe(true);
    await expect(page).toHaveScreenshot("nearby-numbered-dots-fanned-out.png", { fullPage: false });
  });

  for (const tilted of [false, true]) {
    test(`snapshot: Nearby, a dot beside the You dot${tilted ? ", tilted" : ""}`, async ({ page }) => {
      await openScene(page, { scene: "near", tilted });
      await ready(page);
      await expectYouDotAndLabelClear(page);
      if (tilted) await expectTiltedMapDrawn(page);
      await expect(page).toHaveScreenshot(tilted ? "nearby-numbered-dots-beside-you-tilted.png" : "nearby-numbered-dots-beside-you.png", { fullPage: false });
    });
  }

  test("snapshot: Nearby list, number chips on the dotted rows, one of them a high-value tree", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    await ready(page);
    // The first rows are the dotted trees (nearest first, no compass); never-checked trees are high value, so their rows carry the
    // gold edge the chip overlaps. The whole sheet is shot, not the list element: a list taller than the sheet would be clipped.
    const rows = page.locator(".nearest-list .nearest-item");
    await expect(page.locator(".nearest-list .nearest-rank").first()).toBeVisible();
    await expect(page.locator(".nearest-list .nearest-rank")).toHaveText(["1", "2", "3", "4", "5"]);
    await expect(rows.first(), "a high-value row carries a chip").toHaveClass(/is-high-value/);
    await expect(page.locator("#inspector"), "the chips are inside the sheet's visible area").toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-numbered-dots-list-chips.png");
  });
});
