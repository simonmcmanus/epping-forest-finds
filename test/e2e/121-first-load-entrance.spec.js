// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");

// The entrance on the first open of a visit to Nearby (js/entrance.js; spec/spec-data-rendering.md, "First-load entrance").
// Every animation it starts has the id "entrance"; <html data-entrance> says "full" or "short" while it runs, then "done".

// Slows the named motion tokens, so what a test does or looks at certainly falls inside the entrance.
async function stretch(page, tokens) {
  await page.addInitScript((css) => {
    const style = document.createElement("style");
    style.textContent = css;
    new MutationObserver((_, observer) => {
      if (document.head) { document.head.prepend(style); observer.disconnect(); }
    }).observe(document, { childList: true, subtree: true });
  }, `:root{${tokens.map((name) => `--motion-${name}:20000ms !important`).join(";")}}`);
}

// Notes what the map paints: each pin's and group's height and strength, the walking ring's size and the circles round the dot.
async function recordMap(page) {
  await page.addInitScript(() => {
    window.__map = { pins: [], rings: [], circles: [] };
    document.addEventListener("DOMContentLoaded", () => {
      const wrap = (name, note) => {
        const real = window[name];
        window[name] = function wrapped(...args) { note(...args); return real.apply(this, args); };
      };
      wrap("drawItemPin", (ctx, type, item, x, y) => window.__map.pins.push({ key: `${type} ${Math.round(x)}`, y, alpha: ctx.globalAlpha }));
      wrap("drawClusterMarker", (ctx, x, y, count) => window.__map.pins.push({ key: `group of ${count} ${Math.round(x)}`, y, alpha: ctx.globalAlpha }));
      wrap("drawWalkingRadiusRimHighlight", (ctx, center, radiusPx) => window.__map.rings.push(radiusPx));
      wrap("traceUserGroundCircle", (ctx, point, radius) => window.__map.circles.push(radius));
    });
  });
}
// waitForUiToSettle would sit out the stretched animations, so only the camera is waited for.
async function cameraStill(page) {
  let last = "";
  await expect.poll(async () => {
    const now = await page.evaluate(() => JSON.stringify([state.viewport.scale, state.viewport.tx, state.viewport.ty]));
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [500] }).toBe(true);
}
const forgetPaints = (page) => page.evaluate(() => { window.__map = { pins: [], rings: [], circles: [] }; });
// How far above its resting place (`rest`) any pin was painted in `during`.
const highestDrop = (during, rest) => {
  const settled = new Map(rest.pins.map((pin) => [pin.key, pin.y]));
  return Math.max(0, ...during.pins.filter((pin) => settled.has(pin.key)).map((pin) => settled.get(pin.key) - pin.y));
};
// Waits for the group markers: the settled map is made of them, and they can paint after the first landmark pins.
const painted = async (page) => {
  await expect.poll(() => page.evaluate(() => window.__map.pins.some((pin) => pin.key.startsWith("group of"))), { timeout: 20_000 }).toBe(true);
  return page.evaluate(() => window.__map);
};
// The widest circle painted round the reader's dot, in dot radii (the halo at rest is 2.8).
const widestCircle = (page) => page.evaluate(() => Math.max(0, ...window.__map.circles) / userDotSizing(pixelRatio(), 1).radius);
// Finishes the entrance, clears the record and paints the settled map.
async function paintAtRest(page) {
  await page.evaluate(() => { entranceFinish(); });
  await waitForUiToSettle(page);
  return page.evaluate(() => {
    window.__map = { pins: [], rings: [], circles: [] };
    drawFrame();
    return window.__map;
  });
}

// A reader standing at High Beach, so the list, the walking ring and their dot are all there. (helpers' setup() is not
// used: it takes the default location away after boot, which empties the list.)
const HIGH_BEACH = { latitude: 51.6561, longitude: 0.0362, accuracy: 8 };
async function open(page, path = "/nearby") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto(path);
  await page.waitForFunction(() => state.dataLoaded);
}

// Records what the page animates for the entrance: the element's id or class and the properties moved.
async function recordEntrance(page) {
  await page.addInitScript(() => {
    window.__entrance = [];
    const real = Element.prototype.animate;
    Element.prototype.animate = function animate(frames, options) {
      const animation = real.call(this, frames, options);
      if (options && options.id === "entrance") {
        window.__entrance.push({
          target: this.id || (this.tagName === "LI" ? "row" : String(this.className)),
          props: [...new Set((Array.isArray(frames) ? frames : [frames]).flatMap((frame) => Object.keys(frame)))],
        });
      }
      return animation;
    };
  });
}
const played = (page) => page.evaluate(() => window.__entrance);
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.id === "entrance" && a.playState === "running").length);
const html = (page) => page.locator("html");

async function expectNormalState(page) {
  await expect(html(page)).toHaveAttribute("data-entrance", "done", { timeout: 15_000 });
  expect(await running(page)).toBe(0);
  for (const selector of ["#mapCanvas", "#overlayCanvas"]) await expect(page.locator(selector)).toHaveCSS("mask-image", "none");
  await expect(page.locator("#inspector")).toHaveCSS("translate", "none");
  const row = page.locator("#inspectorBody .nearest-list > li").first();
  await expect(row).toHaveCSS("opacity", "1");
  await expect(row).toHaveCSS("translate", "none");
  await expect(page.locator("#inspectorTitle")).toHaveCSS("opacity", "1");
}

// Holds back the reader's position by `delay` ms (never, when null), as a phone finding its fix does, and notes on every
// frame what the map shows: whether it can be seen, whether it is spreading out and whether the reader's own fix is in.
async function slowLocation(page, delay) {
  await page.addInitScript((wait) => {
    const geolocation = navigator.geolocation;
    for (const name of ["getCurrentPosition", "watchPosition"]) {
      const real = geolocation[name].bind(geolocation);
      geolocation[name] = (success, ...rest) => real((position) => { if (wait !== null) setTimeout(() => success(position), wait); }, ...rest);
    }
    window.__frames = [];
    const note = () => {
      const canvas = document.getElementById("mapCanvas");
      if (canvas && typeof state !== "undefined") {
        const spread = canvas.getAnimations().find((a) => a.id === "entrance" && a.effect.getKeyframes().some((f) => "maskSize" in f));
        window.__frames.push({
          at: performance.now(),
          seen: getComputedStyle(canvas).opacity !== "0",
          spreading: Boolean(spread),
          fixed: hasRealLocation(),
          loaded: Boolean(state.dataLoaded),
        });
      }
      if (window.__frames.length < 2000) requestAnimationFrame(note);
    };
    requestAnimationFrame(note);
  }, delay);
}
const frames = (page) => page.evaluate(() => window.__frames);
// Watches the map's wait for the location from inside the page (window.__hold), so nothing depends on how fast the page
// loads. `deadline`: notes whether the map can be seen that long after the wait began (timers fire in order of expiry, so
// the app's own shorter give-up has always run first). `keepOpen`: the wait no longer gives up by itself.
async function watchHold(page, { deadline = 0, keepOpen = false }) {
  await page.addInitScript(({ deadline: after, keepOpen: keep }) => {
    let hold;
    let release;
    const seen = () => getComputedStyle(document.getElementById("mapCanvas")).opacity !== "0";
    Object.defineProperty(window, "entranceMapHold", {
      configurable: true,
      set(real) { hold = real; },
      get: () => hold && ((canvases) => {
        hold(canvases);
        window.__hold = { seenAtStart: seen() };
        if (after) setTimeout(() => { window.__hold.seenByDeadline = seen(); }, after);
        if (keep) document.getElementById("mapCanvas").getAnimations().filter((a) => a.id === "entrance").forEach((a) => a.pause());
      }),
    });
    Object.defineProperty(window, "entranceMapRelease", {
      configurable: true,
      set(real) { release = real; },
      get: () => (keep ? () => {} : release),
    });
    // The first listener to hear the tap notes the map before the entrance hears it, the last one after.
    window.addEventListener("pointerdown", () => { if (window.__hold) window.__hold.seenBeforeTap = seen(); }, true);
    window.addEventListener("pointerdown", () => { if (window.__hold) window.__hold.seenAfterTap = seen(); });
  }, { deadline, keepOpen });
}
const holdNotes = (page) => page.evaluate(() => window.__hold);
// A short walk from High Beach, so the reader's own map is plainly not the stand-in.
const AWAY = { latitude: 51.6470, longitude: 0.0500, accuracy: 8 };

test.describe("First-load entrance", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, permissions: ["geolocation"], geolocation: HIGH_BEACH, deviceScaleFactor: 2 });

  test("the first open of a visit brings the screen in, ends in the normal state and is not replayed on return", { tag: "@desktop" }, async ({ page }) => {
    await recordEntrance(page);
    await open(page);
    await expectNormalState(page);
    const first = await played(page);
    const moved = (target, prop) => first.some((entry) => entry.target === target && entry.props.includes(prop));
    expect(moved("inspector", "translate")).toBe(true);
    expect(moved("mapCanvas", "maskSize")).toBe(true);
    expect(moved("inspectorTitle", "translate")).toBe(true);
    expect(moved("inspectorTitleEmoji", "rotate")).toBe(true);
    expect(moved("row", "opacity")).toBe(true);

    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/nearby/);
    await waitForUiToSettle(page);
    expect((await played(page)).length).toBe(first.length);
  });

  test("the map waits for the reader's location and then spreads out from their dot", async ({ page, context }) => {
    await context.setGeolocation(AWAY);
    await slowLocation(page, 1500);
    await stretch(page, ["entrance"]);
    await open(page);
    await expect.poll(async () => (await frames(page)).some((frame) => frame.spreading), { timeout: 20_000 }).toBe(true);
    const seen = await frames(page);
    const first = seen.findIndex((frame) => frame.spreading);
    expect(seen[first].fixed).toBe(true);
    // Until then the forest is not shown, so it is never shown, taken away and shown again.
    expect(seen.slice(0, first).filter((frame) => frame.loaded && frame.seen)).toEqual([]);
    // The circle is centred on the reader's dot.
    const off = await page.evaluate(() => {
      const canvas = els.canvas;
      const frame = canvas.getAnimations().find((a) => a.id === "entrance").effect.getKeyframes()[0];
      const [x, y] = frame.maskPosition.split(" ").map(parseFloat);
      const dot = worldToScreen(state.userLocation.point);
      const ratio = canvas.clientWidth / state.canvasLogicalWidth;
      return Math.hypot(x - dot.x * ratio, y - dot.y * ratio);
    });
    expect(off).toBeLessThan(20);
  });

  test("a location that does not come only holds the map for a few seconds", async ({ page }) => {
    await slowLocation(page, null);
    await watchHold(page, { deadline: 6_000 });
    await open(page);
    await page.waitForFunction(() => window.__hold && "seenByDeadline" in window.__hold, null, { timeout: 20_000 });
    expect(await holdNotes(page)).toMatchObject({ seenAtStart: false, seenByDeadline: true });
    expect(await page.evaluate(() => hasRealLocation())).toBe(false);
    await expectNormalState(page);
  });

  test("a tap while the map waits for the location shows it at once", async ({ page }) => {
    await slowLocation(page, null);
    await watchHold(page, { keepOpen: true });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => window.__hold);
    await page.locator("#inspectorTitle").click();
    expect(await holdNotes(page)).toMatchObject({ seenAtStart: false, seenBeforeTap: false, seenAfterTap: true });
  });

  test("the 3D view offer waits for the entrance to finish, then appears", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-track-v1", "0");
      Object.defineProperty(navigator, "maxTouchPoints", { get: () => 1 });
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("granted");
    });
    await stretch(page, ["entrance"]);
    await open(page);
    await page.waitForFunction(() => hasRealLocation());
    await cameraStill(page);
    await expect(html(page)).toHaveAttribute("data-entrance", "full");
    await expect(page.locator("#consentBanner")).toBeHidden();
    await page.evaluate(() => { entranceFinish(); });
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view");
  });

  test("a tap during the entrance finishes it at once and still does its job", async ({ page }) => {
    await recordEntrance(page);
    await stretch(page, ["entrance", "screen"]);
    await open(page);
    await expect(html(page)).toHaveAttribute("data-entrance", "full");
    expect(await running(page)).toBeGreaterThan(0);
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
    await expect(html(page)).toHaveAttribute("data-entrance", "done");
    expect(await running(page)).toBe(0);
    await expect(page.locator("#mapCanvas")).toHaveCSS("mask-image", "none");
  });

  test("a drag that starts at the edge of the map while it is still spreading out moves the map", async ({ page }) => {
    await stretch(page, ["entrance"]);
    await open(page);
    await page.waitForFunction(() => document.getElementById("mapCanvas").getAnimations().some((a) => a.id === "entrance"));
    // The spread is really on screen: the canvas is masked.
    await expect(page.locator("#mapCanvas")).not.toHaveCSS("mask-image", "none");
    const box = await page.locator("#mapCanvas").boundingBox();
    // Near the edge of the map, clear of the cards that sit over it.
    const from = { x: box.x + box.width - 30, y: box.y + 220 };
    expect(await page.evaluate(() => state.freePan)).toBeFalsy();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 120, from.y + 40, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => Boolean(state.freePan))).toBe(true);
  });

  test("the pins drop in, the walking ring grows and the reader's dot ripples", async ({ page }) => {
    await recordMap(page);
    await stretch(page, ["entrance", "slow"]);
    await open(page);
    // Once the camera has framed the data, so what is recorded sits where the settled map has it.
    await cameraStill(page);
    await forgetPaints(page);
    // A ripple reaches well beyond the dot's own circles.
    await expect.poll(() => widestCircle(page), { timeout: 30_000 }).toBeGreaterThan(3.2);
    const during = await painted(page);
    const rest = await paintAtRest(page);
    expect(highestDrop(during, rest)).toBeGreaterThan(5);
    expect(Math.min(...during.rings)).toBeLessThan(Math.max(...rest.rings) * 0.8);
  });

  test("a later open in the same visit drops the pins in again, without the ring or ripples", async ({ page }) => {
    await recordMap(page);
    await stretch(page, ["slow"]);
    await open(page);
    await page.evaluate(() => { entranceFinish(); });
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded);
    await expect(html(page)).toHaveAttribute("data-entrance", "short");
    // Once the camera has framed the data, so what is recorded sits where the settled map has it.
    await cameraStill(page);
    await forgetPaints(page);
    const during = await painted(page);
    expect(await widestCircle(page)).toBeLessThan(3);
    const rest = await paintAtRest(page);
    expect(highestDrop(during, rest)).toBeGreaterThan(5);
    expect(Math.min(...during.rings)).toBeGreaterThan(Math.max(...rest.rings) * 0.95);
  });

  test("the map is painted at the lighter moving resolution while the entrance runs, then sharp again", async ({ page }) => {
    await stretch(page, ["entrance"]);
    await open(page);
    const widthPerCssPixel = () => page.evaluate(() => els.canvas.width / els.canvas.clientWidth);
    // Past the moment a camera move on its own would have the map sharp again.
    await cameraStill(page);
    await page.waitForFunction(() => performance.now() - state.canvasMotion.lastMotionAt > MOTION_STILL_MS);
    expect(await widthPerCssPixel()).toBeLessThanOrEqual(1.55);
    await page.evaluate(() => { entranceFinish(); });
    await expect.poll(widthPerCssPixel).toBeGreaterThan(1.9);
  });

  test("a later open in the same visit only raises the panel and drops the pins", async ({ page }) => {
    await recordEntrance(page);
    await open(page);
    await expectNormalState(page);
    await page.reload();
    await expectNormalState(page);
    expect((await played(page)).map((entry) => entry.target)).toEqual(["inspector"]);
  });

  test("a link to a place, tree or search opens without an entrance", async ({ page }) => {
    await recordEntrance(page);
    await open(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await waitForUiToSettle(page);
    await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
    await page.goto("/nearby/search?q=oak");
    await waitForUiToSettle(page);
    await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
    expect(await played(page)).toEqual([]);
  });
});

test.describe("First-load entrance, location not asked for", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("the map does not wait for a location nobody was asked for", async ({ page }) => {
    await slowLocation(page, null);
    await open(page);
    await expect.poll(async () => (await frames(page)).some((frame) => frame.spreading)).toBe(true);
    expect((await frames(page)).filter((frame) => frame.loaded && !frame.seen)).toEqual([]);
  });
});

test("with reduced motion there is no entrance", async ({ page }) => {
  await recordEntrance(page);
  await open(page);
  await waitForUiToSettle(page);
  await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
  expect(await played(page)).toEqual([]);
});
