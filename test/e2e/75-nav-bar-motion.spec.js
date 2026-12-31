// @ts-check
// The bottom nav bar: the highlight chip follows the active tab, a tap springs the tapped icon up and back, a long
// press offers no iOS link preview, the labels stay inside their tabs on the narrowest phones, and the inactive tab
// ink stays legible over whatever map sits behind the translucent bar.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

test.describe("Bottom nav bar highlight and icon pulse", () => {
  test("the chip follows the tab that becomes active and ends exactly on it", { tag: "@desktop" }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, "/nearby");
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
    await expect.poll(() => page.evaluate(() => {
      const nav = document.querySelector(".inspector-actions");
      const active = nav.querySelector(":scope > .screen-active").getBoundingClientRect();
      const shown = nav.querySelector(".nav-highlight").getBoundingClientRect();
      return Math.max(Math.abs(shown.left - active.left), Math.abs(shown.top - active.top), Math.abs(shown.width - active.width));
    })).toBeLessThanOrEqual(1);
  });

  test("a quick tap springs the tapped icon up and all the way back, even as the screen switches", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, "/nearby");
    const tap = page.locator("#searchToggle");
    const box = await tap.boundingBox();
    // From the press: the icon's transform transition (its lift) is recorded, and whether it ran to its end or was cut short.
    await page.evaluate(() => {
      const tab = document.getElementById("searchToggle");
      const icon = tab.querySelector(".nav-icon");
      window.__pulse = { lifts: [], finished: 0, cancelled: 0 };
      tab.addEventListener("pointerdown", () => {
        for (const animation of icon.getAnimations().filter((a) => a.transitionProperty === "transform")) {
          const frames = animation.effect.getKeyframes();
          window.__pulse.lifts.push(frames[frames.length - 1].transform);
          animation.finished.then(() => { window.__pulse.finished += 1; }, () => { window.__pulse.cancelled += 1; });
        }
      });
    });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up(); // released at once: a quick tap, and the screen switches
    await expect(page.locator("#searchToggle")).toHaveClass(/screen-active/);
    await expect(tap).not.toHaveClass(/nav-pulse/);
    await expect.poll(() => page.locator("#searchToggle .nav-icon").evaluate((icon) => icon.getAnimations().filter((a) => a.transitionProperty === "transform").length)).toBe(0);
    const result = await page.evaluate(() => ({ ...window.__pulse, end: getComputedStyle(document.querySelector("#searchToggle .nav-icon")).transform }));
    expect(result.lifts, "the icon's transform is animated on the tap").toHaveLength(1);
    // The lift's end state: up 2px and 6% bigger (the spring then overshoots it on the way).
    const lift = await page.evaluate((transform) => { const m = new DOMMatrix(transform); return { y: m.f, scale: m.a }; }, result.lifts[0]);
    expect(lift.y).toBeCloseTo(-2, 1);
    expect(lift.scale).toBeCloseTo(1.06, 2);
    expect(result.cancelled, "the lift is not cut short by the release or the screen switch").toBe(0);
    expect(result.finished, "the lift ran to its end").toBe(1);
    expect(result.end === "none" || result.end === "matrix(1, 0, 0, 1, 0, 0)", `ends at identity (${result.end})`).toBe(true);
  });

  test("with reduced motion the icon does not move on a tap", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, "/nearby");
    await page.click("#searchToggle");
    const transform = await page.locator("#searchToggle .nav-icon").evaluate((icon) => ({ transform: getComputedStyle(icon).transform, animations: icon.getAnimations().length }));
    expect(transform.transform === "none" || transform.transform === "matrix(1, 0, 0, 1, 0, 0)").toBe(true);
    expect(transform.animations).toBe(0);
  });

  test("holding a tab does not offer iOS's link preview: no callout, no selection, no touch context menu, still a real link", async ({ page }) => {
    await setup(page, "/nearby");
    for (const id of ["#nearbyToggle", "#exploreToggle", "#searchToggle", "#reportToggle", "#settingsToggle", "#inspectorBack"]) {
      const style = await page.locator(id).evaluate((el) => {
        const css = getComputedStyle(el);
        return { callout: css.getPropertyValue("-webkit-touch-callout"), userSelect: css.userSelect, tap: css.getPropertyValue("-webkit-tap-highlight-color") };
      });
      expect(style.userSelect, `${id} user-select`).toBe("none");
      // Chromium does not expose -webkit-touch-callout; where it does, it is none.
      if (style.callout) expect(style.callout, `${id} touch callout`).toBe("none");
    }
    const contextMenuPrevented = (pointerType) => page.locator("#searchToggle").evaluate((el, type) => {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: type, button: type === "mouse" ? 2 : 0 }));
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }, pointerType);
    expect(await contextMenuPrevented("touch"), "touch long press").toBe(true);
    await page.locator("#searchToggle").evaluate((el) => el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })));
    expect(await contextMenuPrevented("mouse"), "mouse right-click").toBe(false);
    await expect(page.locator("#searchToggle")).toHaveAttribute("href", /\/nearby\/search/);
  });

  test("a cancelled touch long press does not stop the keyboard context menu on that tab afterwards", async ({ page }) => {
    await setup(page, "/nearby");
    const prevented = await page.locator("#searchToggle").evaluate(async (el) => {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", button: 0 }));
      const touch = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(touch);
      el.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      const keyboard = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(keyboard);
      return { touch: touch.defaultPrevented, keyboard: keyboard.defaultPrevented };
    });
    expect(prevented.touch, "the touch long press is cancelled").toBe(true);
    expect(prevented.keyboard, "the keyboard menu key is not").toBe(false);
  });

  test("a press held past the pulse pulses once, and a keyboard activation pulses once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, "/nearby");
    const tab = page.locator("#reportToggle");
    await tab.evaluate((el) => {
      window.__pulses = 0;
      new MutationObserver((records) => {
        for (const r of records) if (el.classList.contains("nav-pulse") && !(r.oldValue || "").split(" ").includes("nav-pulse")) window.__pulses += 1;
      }).observe(el, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    });
    const box = await tab.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await expect(tab).toHaveClass(/screen-active/);
    await expect(tab).not.toHaveClass(/nav-pulse/);
    expect(await page.evaluate(() => window.__pulses), "one pulse for a long press").toBe(1);
    await page.evaluate(() => { window.__pulses = 0; });
    await tab.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.__pulses)).toBe(1);
    await expect(tab).not.toHaveClass(/nav-pulse/);
    expect(await page.evaluate(() => window.__pulses), "exactly one pulse for Enter").toBe(1);
  });

  test("a mouse press released off a tab does not stop the next keyboard activation pulsing", { tag: "@desktop" }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page, "/nearby");
    const tab = page.locator("#reportToggle");
    await tab.evaluate((el) => {
      window.__pulses = 0;
      new MutationObserver((records) => {
        for (const r of records) if (el.classList.contains("nav-pulse") && !(r.oldValue || "").split(" ").includes("nav-pulse")) window.__pulses += 1;
      }).observe(el, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    });
    const box = await tab.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, Math.max(2, box.y - 150));
    await page.mouse.up();
    await expect(tab).not.toHaveClass(/nav-pulse/);
    await page.evaluate(() => { window.__pulses = 0; });
    await tab.focus();
    await page.keyboard.press("Enter");
    await expect(tab).not.toHaveClass(/nav-pulse/);
    expect(await page.evaluate(() => window.__pulses), "exactly one pulse for the Enter").toBe(1);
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

test.describe("Selected nav tab in light mode", () => {
  async function selectedTabContrast(page) {
    return page.evaluate(() => {
      const parse = (css) => (css.match(/[\d.]+/g) || []).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      const over = (rgba, behind) => { const a = rgba.length > 3 ? rgba[3] : 1; return [0, 1, 2].map((i) => rgba[i] * a + behind[i] * (1 - a)); };
      const white = [255, 255, 255];
      const bar = over(parse(getComputedStyle(document.querySelector(".inspector-actions")).backgroundColor), white);
      const chip = getComputedStyle(document.querySelector(".nav-highlight"));
      const fill = over(parse(chip.backgroundColor), bar);
      // The chip's visible edge is its inset ring (the last rgba() in box-shadow's inset layer).
      const ringCss = (chip.boxShadow.match(/rgba?\([^)]*\)\s*0px 0px 0px 1px inset|inset\s+0px 0px 0px 1px\s*rgba?\([^)]*\)/) || [""])[0];
      const ring = parse((ringCss.match(/rgba?\([^)]*\)/) || [""])[0]);
      const edge = over(ring, fill);
      const [hi, lo] = [lum(edge), lum(bar)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    });
  }

  test("the selected tab's edge is at least 3:1 against the nav bar", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await setup(page, "/nearby");
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
    expect(await selectedTabContrast(page)).toBeGreaterThanOrEqual(3);
  });

  test("snapshot: selected nav tab, light mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await setup(page, "/nearby");
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
    await expect(page.locator(".inspector-actions")).toHaveScreenshot("nav-selected-tab-light.png");
  });
});
