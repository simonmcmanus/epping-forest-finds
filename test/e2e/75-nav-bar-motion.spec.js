// @ts-check
// The bottom nav bar: the highlight chip stays on the tab it belongs to while Back's column opens and closes (with
// another tab pressed or activated mid-slide), its labels stay inside their tabs on the narrowest phones, and the
// inactive tab ink stays legible over whatever map sits behind the translucent bar.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

/** Drives the bar in the page and samples the highlight against the tab it should sit on, once per frame. */
async function driveAndSample(page) {
  return page.evaluate(async () => {
    const nav = document.querySelector(".inspector-actions");
    const highlight = nav.querySelector(".nav-highlight");
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const press = async (id, holdMs = 50) => {
      const tab = document.getElementById(id);
      tab.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      await wait(holdMs);
      tab.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
      tab.click();
    };
    const settle = async (backDisabled) => {
      for (let waited = 0; waited < 5000; waited += 25) {
        const back = document.getElementById("inspectorBack");
        if (!nav.classList.contains("nav-reflowing") && (backDisabled === undefined || back.disabled === backDisabled)) return;
        await wait(25);
      }
    };
    const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width });
    const samples = [];
    let running = true;
    let lastTarget = null;
    let lastFrame = 0;
    let sinceChange = 0;
    let lastK = null;
    const frame = () => {
      // The page's own clock at the moment of sampling, the same clock the highlight's eased travel runs on.
      const t = performance.now();
      const target = nav.querySelector(":scope > .nav-pressing") || nav.querySelector(":scope > .screen-active");
      // Time since the target changed counts rendered frames only (a stalled main thread must not use up the allowance).
      sinceChange = target !== lastTarget ? 0 : sinceChange + Math.min(t - lastFrame, 50);
      lastTarget = target;
      lastFrame = t;
      const h = centre(highlight.getBoundingClientRect());
      const k = centre(target.getBoundingClientRect());
      // The app places the chip in its own frame callback, which may run before or after this one in the same frame (it
      // depends on which registered first), and what paints is always the app's. So a chip that sits where its tab was
      // one frame ago is the app's callback still to come, not a lag the person sees: measure against either position.
      const distance = (a, b) => Math.max(Math.abs(h.x - a.x), Math.abs(h.y - a.y));
      const err = lastK && sinceChange > 0 ? Math.min(distance(k), distance(lastK)) : distance(k);
      lastK = k;
      samples.push({ t, hx: h.x, hy: h.y, err, sinceChange });
      if (running) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    await press("settingsToggle");          // (a) opens a screen: Back's column starts to open
    await wait(150);
    await press("searchToggle");            // (b) another tab while Back is still sliding
    await settle(false);
    for (let i = 0; i < 3 && !document.getElementById("inspectorBack").disabled; i += 1) { // (c) Back until it disables
      document.getElementById("inspectorBack").click();
      for (let waited = 0; waited < 2500 && !document.getElementById("inspectorBack").disabled; waited += 50) await wait(50);
    }
    await settle(true);
    running = false;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const active = nav.querySelector(":scope > .screen-active").getBoundingClientRect();
    const shown = highlight.getBoundingClientRect();
    return {
      samples,
      backDisabled: document.getElementById("inspectorBack").disabled,
      reflowing: nav.classList.contains("nav-reflowing"),
      endError: Math.max(Math.abs(shown.left - active.left), Math.abs(shown.top - active.top), Math.abs(shown.width - active.width)),
    };
  });
}

test.describe("Bottom nav bar highlight while Back opens and closes", () => {
  test("the chip rides with its tab: no jump, no lag, ends exactly on the active tab", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, "/nearby");
    const result = await driveAndSample(page);
    expect(result.samples.length).toBeGreaterThan(25);
    let worstSettled = 0;
    let worstJump = 0;
    let worstRegression = 0;
    for (let i = 1; i < result.samples.length; i += 1) {
      const s = result.samples[i];
      const p = result.samples[i - 1];
      const dt = s.t - p.t;
      // The step that moved the chip between p and s ran in p's frame, timed from the frame before it.
      const clean = dt <= 60 && (i < 2 || p.t - result.samples[i - 2].t <= 60);
      // A declared eased travel (a new target within the last 900ms: the 380ms or 460ms spring, its overshoot and a slow frame or two) may trail its tab; every other frame may not.
      if (s.sinceChange > 900 && clean) worstSettled = Math.max(worstSettled, s.err);
      const jump = Math.max(Math.abs(s.hx - p.hx), Math.abs(s.hy - p.hy));
      // Speed, not distance: an eased 250px travel peaks near 2px/ms (a late frame can double it); a snap across tabs in one frame is 5 to 11. A frame
      // after a stall (no frames drawn) cannot show a jump, so pairs next to a stall are skipped.
      // Once a travel has begun the chip only closes in on its tab: a frame where it moves AWAY from the tab (a snap
      // to the pressed tab then back to the active one, say) is a glitch. A frame that changes the target is skipped.
      if (s.sinceChange > 0 && clean) worstRegression = Math.max(worstRegression, s.err - p.err);
      if (clean) worstJump = Math.max(worstJump, jump / Math.max(dt, 16));
    }
    expect(worstSettled, "highlight distance from its tab outside an eased travel").toBeLessThanOrEqual(3);
    expect(worstRegression, "frames where the highlight moved away from its tab (px)").toBeLessThanOrEqual(7);
    expect(worstJump, "fastest the highlight moved between frames (px per ms; a snap to another tab is far faster than the eased travel)").toBeLessThanOrEqual(4);
    expect(result.backDisabled).toBe(true);
    expect(result.endError).toBeLessThanOrEqual(1);
    expect(result.reflowing).toBe(false);
  });

  test("with reduced motion the highlight is on the active tab on the first frame after Back opens", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, "/nearby");
    const error = await page.evaluate(async () => {
      document.getElementById("settingsToggle").click();
      const back = document.getElementById("inspectorBack");
      while (back.disabled) await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const nav = document.querySelector(".inspector-actions");
      const active = nav.querySelector(":scope > .screen-active").getBoundingClientRect();
      const shown = nav.querySelector(".nav-highlight").getBoundingClientRect();
      return Math.max(Math.abs(shown.left - active.left), Math.abs(shown.width - active.width), Math.abs(shown.top - active.top));
    });
    expect(error).toBeLessThanOrEqual(1);
  });
});

test.describe("Bottom nav bar labels on the narrowest phones", () => {
  for (const width of [320, 321, 330, 340, 341, 350, 360]) {
    test(`${width}px wide: with Back open and Community active, each label sits inside its tab`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await setup(page, "/community");
      await expect(page.locator("#inspectorBack")).toBeEnabled();
      const fits = await page.evaluate(() => [...document.querySelectorAll(".inspector-actions > :is(button, a):not(.nav-back)")]
        .filter((tab) => tab.getClientRects().length)
        .map((tab) => {
          const label = tab.querySelector(".nav-label").getBoundingClientRect();
          const box = tab.getBoundingClientRect();
          return { id: tab.id, overLeft: box.left - label.left, overRight: label.right - box.right };
        }));
      expect(fits.length).toBe(4);
      for (const fit of fits) {
        expect(fit.overLeft, `${fit.id} label left overflow`).toBeLessThanOrEqual(0.5);
        expect(fit.overRight, `${fit.id} label right overflow`).toBeLessThanOrEqual(0.5);
      }
    });
  }
});

test.describe("Bottom nav bar inactive ink", () => {
  for (const theme of ["light", "dark"]) {
    test(`${theme}: inactive tab ink is 4.5:1 over the bar even on a pure white or black map behind`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await setup(page, "/nearby");
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const ratios = await page.evaluate(() => {
        const parse = (css) => (css.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
        const bar = parse(getComputedStyle(document.querySelector(".inspector-actions")).backgroundColor);
        const ink = parse(getComputedStyle(document.getElementById("searchToggle")).color).slice(0, 3);
        const alpha = bar.length > 3 ? bar[3] : 1;
        return [255, 0].map((behind) => {
          const surface = [0, 1, 2].map((i) => bar[i] * alpha + behind * (1 - alpha));
          const [hi, lo] = [lum(surface), lum(ink)].sort((a, b) => b - a);
          return (hi + 0.05) / (lo + 0.05);
        });
      });
      for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
  }
});
