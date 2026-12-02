// @ts-check
// Nearby's five nearest finds are drawn as numbered dots (white, dark green ring and digit, 24 px) instead of pins, so none
// can be hidden inside a count badge: the owner's parade of a restaurant and two shops within 10 m of each other was one
// badge "3". The dots are numbered by distance, fan out when they would touch, open their find when tapped, give way to the
// ordinary pins after a zoom gesture or a selection, and carry the same number as a chip on their rows in the Nearby list.
const { test, expect } = require("@playwright/test");
const {
  skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForNearbyDataLanded, tapCanvasPoint,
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
      if (scene === "parade") await expect(page.getByRole("button", { name: /^Hillside Tandoori/ }), "the row's accessible name does not gain the digit").toBeVisible();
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
    const edge = (13 + 0.0) * dpr; // just outside the 24 px body: inside a gold ring's 2 px, under a plain dot's white halo
    const samples = dots.flatMap((dot) => [[dot.x + edge, dot.y], [dot.x - edge, dot.y], [dot.x, dot.y + edge], [dot.x, dot.y - edge]]);
    const pixels = await paintAt(page, samples);
    const goldAround = (i) => pixels.slice(4 * i, 4 * i + 4).map(([r, , b]) => r - b > 100);
    expect(goldAround(2), "the never-checked tree's dot is ringed in gold all round").toEqual([true, true, true, true]);
    for (const i of [0, 1, 3, 4]) expect(goldAround(i), `dot ${i + 1} has no gold ring`).toEqual([false, false, false, false]);
  });

  test.describe("a find a few metres from you", () => {
    for (const tilted of [false, true]) {
      test(`${tilted ? "gentle tilt" : "flat"}: its dot keeps the blue You dot visible and the You label is placed clear of every dot`, async ({ page }) => {
        await openScene(page, { scene: "near", tilted });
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
      });
    }
  });
});

test.describe("Nearby numbered dots snapshots", () => {
  // The map is ready to be photographed: the overlay has landed (every tree already carries its cue), the camera is still.
  async function ready(page) {
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }

  test("snapshot: Nearby, the five nearest as numbered dots", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: false });
    await ready(page);
    expect((await readDots(page)).dots.map((dot) => dot.rank)).toEqual([1, 2, 3, 4, 5]);
    await expect(page).toHaveScreenshot("nearby-numbered-dots.png", { fullPage: false });
  });

  test("snapshot: Nearby, the five nearest as numbered dots, tilted", async ({ page }) => {
    await openScene(page, { scene: "trees", tilted: true });
    await ready(page);
    expect((await readDots(page)).dots.map((dot) => dot.rank)).toEqual([1, 2, 3, 4, 5]);
    const drawn = await page.evaluate(() => ({ rotateX: state.renderedTiltRotateXDeg, wanted: tiltRotateXDeg() }));
    expect(drawn.rotateX, "the map is drawn tilted back, near 30 degrees at a 35 degree pitch").toBeGreaterThan(25);
    expect(Math.abs(drawn.rotateX - drawn.wanted), "the drawn tilt has caught up with the held pitch").toBeLessThan(0.05);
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

  test("snapshot: Nearby list, number chips on the dotted rows", async ({ page }) => {
    await openScene(page, { scene: "parade", tilted: false });
    await ready(page);
    await expect(page.locator(".nearest-list .nearest-rank")).toHaveText(["1", "2", "3"]);
    await expect(page.locator(".nearest-list")).toHaveScreenshot("nearby-numbered-dots-list-chips.png");
  });
});
