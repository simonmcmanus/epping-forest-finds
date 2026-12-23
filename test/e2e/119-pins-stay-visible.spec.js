// @ts-check
// The map's pointers stay painted while the zoom or the camera is changing (#1173).
const { test, expect } = require("@playwright/test");
const { setup, waitForFrames, waitForUiToSettle } = require("./helpers");

test.describe("Pointers stay visible while the map zooms or moves", () => {
  test.use({
    geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
    permissions: ["geolocation"],
    contextOptions: { reducedMotion: "no-preference" },
  });

  test.beforeEach(async ({ page }) => {
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    // Records the opacity of every pin and cluster face the map actually paints.
    await page.evaluate(() => {
      window.__pins = [];
      for (const name of ["drawItemPin", "drawClusterMarker"]) {
        const original = window[name];
        window[name] = function recordedPaint(ctx, ...args) {
          window.__pins.push(ctx.globalAlpha);
          return original.call(this, ctx, ...args);
        };
      }
      requestDraw();
    });
    await expect.poll(() => page.evaluate(() => window.__pins.length)).toBeGreaterThan(0);
  });

  // Lets any pin fade finish, then forces a frame and reports what it painted.
  async function paintedNow(page) {
    await page.waitForFunction(() => !mapPinFadeInProgress());
    await page.evaluate(() => { window.__pins.length = 0; requestDraw(); });
    await waitForFrames(page, 3);
    return page.evaluate(() => window.__pins.slice());
  }

  test("during a two-finger pinch", async ({ page }) => {
    await page.evaluate(async () => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const fire = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + x, clientY: rect.top + rect.height / 3,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
      fire("pointerdown", 5001, -60);
      fire("pointerdown", 5002, 60);
      for (let gap = 60; gap <= 90; gap += 5) {
        fire("pointermove", 5001, -gap);
        fire("pointermove", 5002, gap);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    });
    const painted = await paintedNow(page);
    expect(await page.evaluate(() => zoomGestureLive()), "the fingers are still down").toBe(true);
    expect(painted.length, "pointers are painted mid-pinch").toBeGreaterThan(0);
    expect(Math.max(...painted)).toBe(1);
  });

  test("during a zooming camera move", async ({ page }) => {
    await page.evaluate(() => {
      stopViewportAnimation();
      const view = state.viewport;
      const cx = els.canvas.width / 2;
      const cy = els.canvas.height / 2;
      const scale = view.scale * 1.5;
      moveCamera({ scale, tx: cx - (cx - view.tx) * 1.5, ty: cy - (cy - view.ty) * 1.5 }, 8000, undefined, { fixedDuration: true });
    });
    const painted = await paintedNow(page);
    expect(await page.evaluate(() => state.viewportAnimationTo != null), "the camera is still moving").toBe(true);
    expect(painted.length, "pointers are painted mid-move").toBeGreaterThan(0);
    expect(Math.max(...painted)).toBe(1);
  });

  test("picking a place mid-zoom keeps the pointers on screen as they were while they leave", async ({ page }) => {
    await page.evaluate(() => {
      stopViewportAnimation();
      const view = state.viewport;
      const cx = els.canvas.width / 2;
      const cy = els.canvas.height / 2;
      window.__startScale = view.scale;
      moveCamera({ scale: view.scale * 4, tx: cx - (cx - view.tx) * 4, ty: cy - (cy - view.ty) * 4 }, 8000, undefined, { fixedDuration: true });
    });
    await page.waitForFunction(() => state.viewport.scale > window.__startScale * 2);
    const { before, after } = await page.evaluate(() => {
      // Where each pin and cluster is painted, and how many places it stands for.
      let seen = [];
      const item = window.drawItemPin;
      const cluster = window.drawClusterMarker;
      window.drawItemPin = function (ctx, type, place, x, y, size) {
        seen.push(`1@${Math.round(x)},${Math.round(y)}`);
        return item.call(this, ctx, type, place, x, y, size);
      };
      window.drawClusterMarker = function (ctx, x, y, count, ...rest) {
        seen.push(`${count}@${Math.round(x)},${Math.round(y)}`);
        return cluster.call(this, ctx, x, y, count, ...rest);
      };
      // One task, so the camera cannot move between the two frames.
      draw();
      const before = seen.sort();
      document.querySelector("#inspectorBody .nearest-item").click();
      seen = [];
      draw();
      return { before, after: seen.sort() };
    });
    expect(before.length, "pointers are painted mid-zoom").toBeGreaterThan(0);
    expect(await page.evaluate(() => Boolean(state.selected)), "the place was picked").toBe(true);
    expect(after).toEqual(before);
  });
});
