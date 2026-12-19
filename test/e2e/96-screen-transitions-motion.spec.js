/**
 * Screen transitions: every move between screens is seen to move (not just to end in the right place),
 * and the forest tabs, the walk Back and the phone sheet glide behave as designed.
 * design-system "Motion" section; spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ contextOptions: { reducedMotion: "no-preference" } });

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => { try { localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })); } catch {} });
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.evaluate(() => { const c = document.getElementById("consentBanner"); if (c) c.hidden = true; });
}

/**
 * Arm a per-frame recorder. `target` picks what to sample: "screen" is the incoming .inspector-screen,
 * "content" is the tab content layer. Samples transform/opacity, the sheet top, and counts ghosts and
 * which elements were animated.
 */
async function arm(page, ms = 1600) {
  await page.evaluate((duration) => {
    const rec = { samples: [], ghosts: 0, animated: [], done: false };
    window.__motion = rec;
    const describe = (el) => ({
      header: !!el.closest(".inspector-title-section"),
      strip: !!el.closest(".town-tabs") || el.classList.contains("town-tabs"),
      screen: el.classList.contains("inspector-screen"),
      layer: el.hasAttribute("data-tab-slide-layer"),
      // The panel under the strip: the moved old content (the layer) or the incoming nodes after the strip, never the strip itself.
      content: !el.closest(".town-tabs") && !el.closest(".inspector-title-section") && (el.hasAttribute("data-tab-slide-layer") || !!el.closest("[data-tab-slide-layer]") || (!!el.closest("#inspectorBody") && !!document.querySelector("#inspectorBody .town-tabs") && !!(document.querySelector("#inspectorBody .town-tabs").compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))),
    });
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args) { if (!(args[1] && args[1].pseudoElement)) rec.animated.push(describe(this)); return original.apply(this, args); };
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && (n.classList.contains("inspector-screen-ghost") || n.querySelector(".inspector-screen-ghost"))) rec.ghosts += 1;
    }).observe(document.querySelector(".inspector-scroll") || document.body, { childList: true, subtree: true });
    const t0 = performance.now();
    const tick = () => {
      const incoming = document.querySelector(".inspector-screen:not(.inspector-screen-ghost)");
      const layer = document.querySelector("[data-tab-slide-layer]");
      const sheet = document.getElementById("inspector");
      const sample = { top: sheet ? Math.round(sheet.getBoundingClientRect().top) : 0 };
      for (const [key, el] of [["screen", incoming], ["layer", layer]]) {
        if (!el) continue;
        const cs = getComputedStyle(el);
        const m = cs.transform === "none" ? null : new DOMMatrixReadOnly(cs.transform);
        sample[key] = { transform: cs.transform, x: m ? m.m41 : 0, y: m ? m.m42 : 0, opacity: +cs.opacity };
      }
      rec.samples.push(sample);
      if (performance.now() - t0 < duration) requestAnimationFrame(tick); else rec.done = true;
    };
    requestAnimationFrame(tick);
  }, ms);
}

async function collect(page) {
  await page.waitForFunction(() => window.__motion && window.__motion.done, null, { timeout: 15000 });
  return page.evaluate(() => window.__motion);
}

// Observable end of a slide: no ghost screen left and nothing animating inside the panel.
async function waitForSlidesDone(page) {
  await page.waitForFunction(() => !document.querySelector(".inspector-screen-ghost") && !document.querySelector("#inspector").getAnimations({ subtree: true }).some((a) => a.playState === "running"));
  await waitForUiToSettle(page);
}

const moved = (s) => s && (s.transform !== "none" || (s.opacity > 0 && s.opacity < 1));
const framesOf = (rec, key) => rec.samples.map((s) => s[key]).filter(Boolean);

async function expectSlid(page, rec, key) {
  const frames = framesOf(rec, key);
  expect(frames.some(moved), `${key} is seen mid-move in at least one frame`).toBe(true);
  const settled = await page.evaluate(() => {
    const el = document.querySelector(".inspector-screen:not(.inspector-screen-ghost)");
    const cs = getComputedStyle(el);
    return { transform: cs.transform, opacity: +cs.opacity };
  });
  expect(settled.transform).toBe("none");
  expect(settled.opacity).toBe(1);
}

test.describe("screen transitions are seen to move", () => {
  test("opening a town from the forest Places page slides the whole screen once", async ({ page }) => {
    await open(page, "/places/");
    await arm(page);
    await page.locator("[data-forest-town='loughton']").first().click();
    const rec = await collect(page);
    expect(rec.ghosts, "one outgoing ghost screen").toBe(1);
    await expectSlid(page, rec, "screen");
    expect(rec.animated.some((a) => a.screen), "the whole screen moves").toBe(true);
  });

  test("opening a town's category and coming Back slide the whole screen, Back from the left", async ({ page }) => {
    await open(page, "/places/loughton/");
    await arm(page);
    await page.locator(".town-stat[href='/places/loughton/pubs/']").first().click();
    const forward = await collect(page);
    expect(forward.ghosts, "one outgoing ghost screen").toBe(1);
    await expectSlid(page, forward, "screen");

    await waitForUiToSettle(page);
    await waitForSlidesDone(page);
    await arm(page);
    await page.locator("#inspectorBack").click();
    const back = await collect(page);
    expect(back.ghosts, "Back adds one ghost").toBe(1);
    await expectSlid(page, back, "screen");
    const first = framesOf(back, "screen").find((s) => s.transform !== "none");
    expect(first && first.x, "Back comes in from the left").toBeLessThan(0);
  });

  for (const [from, tabHref, label] of [["/places/", "/nearby", "Nearby"], ["/nearby", "/walks", "Walks"]]) {
    test(`tapping ${label} on the forest tabs slides only the content: no ghost, the header and strip stay still`, async ({ page }) => {
      await open(page, from);
      await arm(page);
      await page.locator(`#inspectorBody .town-tab[href='${tabHref}']`).click();
      const rec = await collect(page);
      expect(rec.ghosts, "no ghost screen").toBe(0);
      expect(rec.animated.filter((a) => a.header), "header never animates").toHaveLength(0);
      expect(rec.animated.filter((a) => a.screen), "the screen itself never slides").toHaveLength(0);
      expect(rec.animated.filter((a) => a.layer).length, "the outgoing content layer slides").toBeGreaterThan(0);
      expect(rec.animated.filter((a) => a.content && !a.layer).length, "the incoming content slides").toBeGreaterThan(0);
      expect(framesOf(rec, "layer").some(moved), "the content layer is seen mid-move").toBe(true);
      await expect(page.locator("#inspectorBody .town-tabs [aria-current='page']")).toHaveText(label);
    });
  }

  test("going Back from a walk to the Walks list slides the whole screen in from the left", async ({ page }) => {
    await open(page, "/walks");
    await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await waitForUiToSettle(page);
    await waitForSlidesDone(page);
    await arm(page);
    await page.locator("#inspectorBack").click();
    const rec = await collect(page);
    expect(rec.ghosts, "Back adds one ghost").toBe(1);
    await expectSlid(page, rec, "screen");
    const first = framesOf(rec, "screen").find((s) => s.transform !== "none");
    expect(first && first.x, "Back comes in from the left").toBeLessThan(0);
  });

  test("pressing Back while a place is still sliding in returns to the Nearby list, not the place", async ({ page }) => {
    await open(page, "/nearby");
    const item = page.locator("#inspectorBody a.nearest-item").first();
    await expect(item).toBeVisible();
    const seen = await page.evaluate(() => new Promise((resolve) => {
      document.querySelector("#inspectorBody a.nearest-item").click();
      // The forward slide is running when Back is pressed.
      setTimeout(() => { resolve(Boolean(document.querySelector(".inspector-screen-ghost"))); history.back(); }, 60);
    }));
    expect(seen, "the forward slide was still running when Back was pressed").toBe(true);
    await expect(page).toHaveURL(/\/nearby$/);
    await waitForSlidesDone(page);
    await expect(page.locator("#inspectorBody .town-tabs [aria-current='page']")).toHaveText("Nearby");
    await expect(page.locator("#inspectorBody")).not.toContainText("Tag number");
  });

  test("on a phone the sheet glides to the walk's height and back, rather than jumping", async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) > 760, "the sheet only exists on phones");
    await open(page, "/walks/save-the-forest");
    await arm(page, 1600);
    await page.locator("[data-walk-start]").click();
    const down = await collect(page);
    const tops = (r) => [...new Set(r.samples.map((s) => s.top))];
    expect(tops(down).length, "sheet top passes through several heights going to the stop").toBeGreaterThanOrEqual(3);

    await waitForUiToSettle(page);
    await waitForSlidesDone(page);
    await arm(page, 1600);
    await page.locator("#inspectorBack").click();
    const up = await collect(page);
    expect(tops(up).length, "sheet top passes through several heights coming back").toBeGreaterThanOrEqual(3);
  });

  test("under reduced motion nothing slides or fades and the destination is shown at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/");
    await arm(page);
    await page.locator("[data-forest-town='loughton']").first().click();
    const rec = await collect(page);
    expect(rec.ghosts).toBe(0);
    expect(framesOf(rec, "screen").some(moved), "never seen mid-move").toBe(false);
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator("#inspectorBody .town-tabs [aria-current='page']")).toHaveText("About");
    const running = await page.evaluate(() => document.getAnimations().filter((a) => {
      const t = a.effect && a.effect.target;
      if (!t || !t.closest || !t.closest("#inspector") || a.playState !== "running") return false;
      return a.effect.getKeyframes().some((k) => "transform" in k || "opacity" in k);
    }).length);
    expect(running, "no transform/opacity animation running in the inspector").toBe(0);
  });
});

test.describe("town About tab entrance", () => {
  const aboutRunning = () => document.getAnimations().filter((a) => {
    return a.playState === "running" && /^town-about-/.test(a.animationName || "");
  });

  test("the About tiles stagger in once, settle quickly and do not replay after a tab change", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // Record the entrance from the first frame the tiles exist (it is over within a second of the page opening).
    await page.addInitScript(() => {
      window.__about = { delays: [], first: 0, last: 0, plays: 0 };
      const seen = new Map();
      const tick = () => {
        const running = document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest(".town-about"));
        const now = performance.now();
        if (running.length) {
          if (!window.__about.first) window.__about.first = now;
          window.__about.last = now;
          for (const a of running) { if (!seen.has(a)) { seen.set(a, now); window.__about.plays += 1; } if (!a.effect.target.matches(".town-about.town-enter, .town-stats-list > li, .free-text, .town-royal")) continue; const ct = a.effect.getComputedTiming(); window.__about.longest = Math.max(window.__about.longest || 0, ct.delay + ct.duration); }
          for (const a of running) if (a.effect.target.matches(".town-stats-list > li")) window.__about.delays.push(a.effect.getComputedTiming().delay);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await gotoAndWaitForMap(page, "/places/loughton/");
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    await page.waitForTimeout(1000);
    const rec = await page.evaluate(() => window.__about);
    expect(new Set(rec.delays).size, "tiles start staggered").toBeGreaterThan(2);
    expect(rec.longest, "every animation, delay included, is over within 700ms of mounting").toBeLessThan(700);
    const tile = await page.locator(".town-stats-list > li").first().evaluate((el) => { const cs = getComputedStyle(el); return { opacity: +cs.opacity, transform: cs.transform }; });
    expect(tile).toEqual({ opacity: 1, transform: "none" });

    await page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click();
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .town-tab", { hasText: "About" }).first().click();
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    await page.waitForTimeout(150);
    expect(await page.evaluate(aboutRunning).then((r) => r.length), "no About animation on the second visit").toBe(0);
  });

  test("under reduced motion the About tab shows at once with no animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/loughton/");
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.target.closest && a.effect.target.closest(".town-about")).length)).toBe(0);
    expect(await page.locator(".town-stats-list > li").first().evaluate((el) => +getComputedStyle(el).opacity)).toBe(1);
  });
});
