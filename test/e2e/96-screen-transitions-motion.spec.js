/**
 * Screen transitions: every move between screens is seen to move (not just to end in the right place),
 * and the forest tabs, the walk Back and the phone sheet glide behave as designed.
 * design-system "Motion" section; spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, openTownFromPlaces, waitForUiToSettle, settleCamera, openPlacesList } = require("./helpers");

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

// Observable end of a slide: no ghost screen left and no slide or fade still running inside the panel. An endless ambient glow
// (the walk fact lightbulb) is decoration, not a slide, and never ends, so only animations that finish are waited for.
async function waitForSlidesDone(page) {
  await page.waitForFunction(() => !document.querySelector(".inspector-screen-ghost") && !document.querySelector("#inspector").getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect.getComputedTiming().iterations !== Infinity));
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
    await openPlacesList(page);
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

  for (const [from, tabHref, label] of [["/places/", "/walks", "Walks"], ["/walks", "/places/", "Places"]]) {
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
    await expect(page.locator("#nearbyToggle")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("Tag number");
  });

  test("on a phone the sheet keeps its height going to a walk's stop and back: it never jumps or resizes", async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) > 760, "the sheet only exists on phones");
    // spec/spec-data-rendering.md "At a stop": the walk never resizes the sheet.
    await open(page, "/walks/save-the-forest");
    const restTop = await page.evaluate(() => Math.round(document.getElementById("inspector").getBoundingClientRect().top));
    await arm(page, 1600);
    await page.locator("[data-walk-start]").click();
    const down = await collect(page);
    const tops = (r) => [...new Set(r.samples.map((s) => s.top))];
    expect(tops(down), "sheet top holds still going to the stop").toEqual([restTop]);

    await waitForUiToSettle(page);
    await waitForSlidesDone(page);
    await arm(page, 1600);
    await page.locator("#inspectorBack").click();
    const up = await collect(page);
    expect(tops(up), "sheet top holds still coming back").toEqual([restTop]);
  });

  test("under reduced motion nothing slides or fades and the destination is shown at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/");
    await openPlacesList(page);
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
      window.__about = { delays: [], first: 0, last: 0, plays: 0, span: 0 };
      const seen = new Map();
      const tick = () => {
        const running = document.getAnimations().filter((a) => a.playState === "running" && a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest(".town-about"));
        const now = performance.now();
        if (running.length) {
          if (!window.__about.first) window.__about.first = now;
          window.__about.last = now;
          for (const a of running) { if (!seen.has(a)) { seen.set(a, now); window.__about.plays += 1; } if (!a.effect.target.matches(".town-about.town-enter, .town-stats-list > li, .free-text, .town-royal")) continue; const ct = a.effect.getComputedTiming(); window.__about.longest = Math.max(window.__about.longest || 0, ct.delay + ct.duration); }
          for (const a of running) if (a.effect.target.matches(".town-stats-list > li")) window.__about.delays.push(a.effect.getComputedTiming().delay);
          if (!window.__about.order) {
            const tiles = [...document.querySelectorAll(".town-stats-list > li")];
            const byTile = tiles.map((li) => { const a = running.find((r) => r.effect.target === li); return a ? a.effect.getComputedTiming().delay : null; });
            if (byTile.length > 2 && byTile.every((d) => d !== null)) window.__about.order = byTile;
          }
        }
        const timer = document.getAnimations().find((a) => a.animationName === "town-about-timer" && a.playState === "running");
        if (timer && !window.__about.timerEnd) { const ct = timer.effect.getComputedTiming(); window.__about.timerEnd = ct.delay + ct.duration; }
        if (timer) { if (!window.__about.t0) window.__about.t0 = now; window.__about.t1 = now; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await openTownFromPlaces(page);
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    await page.waitForFunction(() => window.__about.plays > 0 && !document.getAnimations().some((a) => a.playState === "running" && /^town-about-/.test(a.animationName || "")));
    const rec = await page.evaluate(() => window.__about);
    expect(new Set(rec.delays).size, "tiles start staggered").toBeGreaterThan(2);
    // Tiles start in DOM order, each no earlier than the one before.
    expect(rec.order, "every tile was seen entering").toBeTruthy();
    for (let i = 1; i < rec.order.length; i += 1) expect(rec.order[i], `tile ${i} starts after tile ${i - 1}`).toBeGreaterThanOrEqual(rec.order[i - 1]);
    // The sequence is declared as a quick entrance (read from the animation's own timing, not frame-sampled wall clock).
    expect(rec.timerEnd, "the whole entrance is declared as roughly 600ms").toBeGreaterThan(450);
    expect(rec.timerEnd, "the whole entrance is declared as well within a second").toBeLessThan(900);
    expect(rec.t1 - rec.t0, "the entrance does not finish instantly").toBeGreaterThan(150);
    expect(rec.t1 - rec.t0, "the entrance ends in good time").toBeLessThan(1500);
    const tile = await page.locator(".town-stats-list > li").first().evaluate((el) => { const cs = getComputedStyle(el); return { opacity: +cs.opacity, transform: cs.transform }; });
    expect(tile.opacity).toBe(1);
    expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(tile.transform);

    await page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click();
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .town-tab", { hasText: "About" }).first().click();
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(aboutRunning).then((r) => r.length), "no About animation on the second visit").toBe(0);
  });

  test("an About render replaced mid-sequence replays the whole sequence, and only the section's end marks it played", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      window.__timers = new Set();
      window.__timerEnds = 0;
      document.addEventListener("animationend", (event) => { if (event.animationName === "town-about-timer") window.__timerEnds += 1; }, true);
      const tick = () => {
        for (const a of document.getAnimations()) if (a.animationName === "town-about-timer") window.__timers.add(a);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      // Hold the section's timer from before the first render, so the reader can leave before it ends. Pausing it from an event
      // is too late on a slow frame: the first tile's end and the timer's end then arrive together.
      const hold = new CSSStyleSheet();
      hold.replaceSync("#inspectorBody .town-about.town-enter { animation-play-state: paused !important; }");
      document.adoptedStyleSheets = [hold];
      // At the first tile's end the reader leaves About and comes straight back.
      let done = false;
      document.addEventListener("animationend", (event) => {
        if (done || !event.target.matches || !event.target.matches(".town-stats-list > li")) return;
        done = true;
        window.__tileEnded = true;
        for (const a of document.getAnimations()) if (a.animationName === "town-about-timer") window.__timers.add(a);
        const tab = (name) => [...document.querySelectorAll("#inspectorBody .town-tab")].find((el) => el.textContent.trim() === name);
        tab("Nearby").click();
        const back = () => { const nearby = tab("Nearby"); const about = tab("About"); if (nearby && about && nearby.getAttribute("aria-current") === "page") { hold.replaceSync(""); about.click(); } else requestAnimationFrame(back); };
        requestAnimationFrame(back);
      }, true);
    });
    await openTownFromPlaces(page);
    await page.waitForFunction(() => window.__tileEnded);
    await page.waitForFunction(() => window.__timers.size >= 2);
    // The replayed section is a new one and its timer runs to its end.
    await page.waitForFunction(() => window.__timerEnds >= 1);
  });

  test("the About pictures keep their nodes once the entrance has played and a location fix redraws the tab", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await skipOnboarding(page);
    await mockCowApi(page);
    // The pictures as they are the moment the entrance ends (before any later render can replace them).
    await page.addInitScript(() => {
      window.__removed = 0;
      document.addEventListener("animationend", (event) => {
        if (event.animationName !== "town-about-timer" || window.__imgs) return;
        window.__imgs = [...document.querySelectorAll("#inspectorBody .town-about img")];
        new MutationObserver((records) => { for (const rec of records) for (const n of rec.removedNodes) if (n.nodeType === 1 && (n.matches("img") || n.querySelector("img"))) window.__removed += 1; }).observe(document.getElementById("inspector"), { childList: true, subtree: true });
      }, true);
    });
    await openTownFromPlaces(page);
    await page.waitForFunction(() => window.__imgs);
    for (const step of [1, 2, 3]) {
      await context.setGeolocation({ latitude: 51.6415 + 0.0007 * step, longitude: 0.0780, accuracy: 10 });
      await settleCamera(page);
    }
    await page.evaluate(() => { syncTownTabsStrip(); applyFeatureGates(); });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__imgs.length), "the About has pictures").toBeGreaterThan(0);
    expect(await page.evaluate(() => ({ removed: window.__removed, same: window.__imgs.every((img) => img.isConnected) }))).toEqual({ removed: 0, same: true });
  });

  test("the About count tiles pop into place in turn and rest settled", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      window.__pop = { names: new Set(), delays: new Set(), count: 0 };
      const seen = new Set();
      const tick = () => {
        for (const a of document.getAnimations()) {
          if (seen.has(a) || !a.effect || !a.effect.target || !a.effect.target.matches || !a.effect.target.matches(".town-stats-list > li")) continue;
          seen.add(a); window.__pop.count += 1; window.__pop.names.add(a.animationName); window.__pop.delays.add(a.effect.getComputedTiming().delay);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await openTownFromPlaces(page);
    await page.waitForFunction(() => window.__pop.count > 0 && !document.getAnimations().some((a) => a.playState === "running" && /^town-about-/.test(a.animationName || "")));
    const rec = await page.evaluate(() => ({ names: [...window.__pop.names], delays: window.__pop.delays.size, count: window.__pop.count }));
    expect(rec.names).toEqual(["town-about-pop"]);
    expect(rec.delays, "each tile starts later than the one before").toBeGreaterThan(2);
    const tiles = await page.locator(".town-stats-list > li").evaluateAll((els) => els.map((el) => { const cs = getComputedStyle(el); return { opacity: +cs.opacity, transform: cs.transform }; }));
    for (const t of tiles) { expect(t.opacity).toBe(1); expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(t.transform); }
  });

  // Every badge animation event on the monarch cards, card by card (card 1 is the first one drawn). `window.__onBadge` runs inside the event.
  async function recordBadge(page) {
    await page.addInitScript(() => {
      const cards = [];
      window.__badge = [];
      for (const type of ["animationstart", "animationend", "animationcancel"]) document.addEventListener(type, (event) => {
        const card = event.target.closest && event.target.closest(".town-royal");
        if (!card || !/^tree-history-/.test(event.animationName)) return;
        if (!cards.includes(card)) cards.push(card);
        window.__badge.push({ card: cards.indexOf(card) + 1, type: type.slice(9), name: event.animationName.slice(13) });
        if (window.__onBadge) window.__onBadge(event, card);
      }, true);
    });
  }
  const BADGE_PARTS = ["head-rise", "iris", "pop", "ring-draw", "shine-sweep"];
  const badgeEvents = (page, type) => page.evaluate((t) => window.__badge.filter((e) => e.type === t).map((e) => e.name).sort(), type);
  const badgeFinished = (page) => page.waitForFunction(() => window.__badge.some((e) => e.type === "end" && e.name === "shine-sweep") && !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "")));
  const waitForTwoFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // How much of the painted card is inside the window, 0 to 1.
  const cardInView = (page) => page.evaluate(() => {
    const box = document.querySelector("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").getBoundingClientRect();
    return Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0)) / box.height;
  });
  async function openLoughtonFromPlaces(page) {
    await open(page, "/places/");
    await openPlacesList(page);
    await page.locator('#inspectorBody [data-forest-town="loughton"]').first().click();
    await expect(page.locator("#inspectorBody .town-royal")).toBeAttached();
  }

  test("a monarch already on screen when the town opens plays its animation once, from start to finish", async ({ page }) => {
    await page.setViewportSize({ width: 1710, height: 980 });
    await recordBadge(page);
    await openLoughtonFromPlaces(page);
    await badgeFinished(page);
    await waitForUiToSettle(page);
    expect(await cardInView(page), "the card is on screen on arrival").toBeGreaterThan(0.6);
    expect(await badgeEvents(page, "cancel"), "nothing is cut off").toEqual([]);
    expect(await badgeEvents(page, "start"), "each part starts once").toEqual(BADGE_PARTS);
    expect(await badgeEvents(page, "end"), "each part finishes").toEqual(BADGE_PARTS);
  });

  test("scrolling to the monarch while its animation is still running lets it finish rather than starting it again", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await recordBadge(page);
    await page.addInitScript(() => {
      // The moment the unseen badge starts, hold it there and scroll its card into view; it runs on once the page has had frames to notice.
      window.__onBadge = (event, card) => {
        window.__onBadge = null;
        window.__startedUnseen = card.getBoundingClientRect().top >= innerHeight;
        const held = card.getAnimations({ subtree: true }).filter((a) => /^tree-history-/.test(a.animationName || ""));
        held.forEach((a) => a.pause());
        card.scrollIntoView({ block: "center", behavior: "instant" });
        let frames = 0;
        const release = () => { if (++frames < 5) requestAnimationFrame(release); else held.forEach((a) => { if (a.playState === "paused") a.play(); }); };
        requestAnimationFrame(release);
      };
    });
    await openLoughtonFromPlaces(page);
    await badgeFinished(page);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__startedUnseen), "the badge started below the fold").toBe(true);
    expect(await cardInView(page), "the card was scrolled into view").toBeGreaterThan(0.6);
    expect(await badgeEvents(page, "cancel"), "nothing is cut off").toEqual([]);
    expect(await badgeEvents(page, "start"), "each part starts once").toEqual(BADGE_PARTS);
    const portrait = await page.locator("#inspectorBody .town-royal .tree-history-portrait").evaluate((el) => { const cs = getComputedStyle(el); return { opacity: cs.opacity, transform: cs.transform }; });
    expect(portrait, "the portrait is up").toEqual({ opacity: "1", transform: "none" });
  });

  test("a monarch that finished with its card partly on screen does not play again when the reader scrolls on, nor when the tab is redrawn", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await recordBadge(page);
    await page.addInitScript(() => {
      // As the badge starts, below the fold, scroll until the top fifth of it shows, and stay there while it plays. That is enough of the badge
      // to count as seen, but less than the 60% a waiting badge needs before it plays, and the card stays under half in view (about 46%; a
      // quarter of the badge would take it to 49%). The aim is where things come to rest: the badge's box is read from its frame, which
      // does not pop, less whatever is left of the card's own entrance rise, which varies with how late this event is handled.
      window.__onBadge = (event, card) => {
        window.__onBadge = null;
        const scroller = card.closest(".inspector-scroll");
        const frame = card.querySelector(".town-royal-aside").getBoundingClientRect();
        const restingTop = frame.top - new DOMMatrix(getComputedStyle(card).transform).m42;
        scroller.scrollTop += restingTop + frame.height * 0.2 - Math.min(innerHeight, scroller.getBoundingClientRect().bottom);
      };
    });
    await openLoughtonFromPlaces(page);
    await badgeFinished(page);
    await waitForUiToSettle(page);
    const shown = await page.evaluate(() => {
      const card = document.querySelector("#inspectorBody .town-royal");
      const bottom = Math.min(innerHeight, card.closest(".inspector-scroll").getBoundingClientRect().bottom);
      const share = (box) => (bottom - box.top) / box.height;
      return { card: share(card.getBoundingClientRect()), badge: share(card.querySelector(".tree-history-badge").getBoundingClientRect()) };
    });
    expect(shown.card, "part of the card shows").toBeGreaterThan(0.3);
    expect(shown.card, "part of the card shows").toBeLessThan(0.5);
    expect(shown.badge, "with part of the badge").toBeGreaterThan(0.1);
    expect(await badgeEvents(page, "start"), "it has played once").toEqual(BADGE_PARTS);
    await page.evaluate(() => document.querySelector("#inspectorBody .town-royal").scrollIntoView({ block: "center", behavior: "instant" }));
    await waitForTwoFrames(page);
    await waitForUiToSettle(page);
    expect(await cardInView(page), "the whole card is in view").toBeGreaterThan(0.95);
    expect(await badgeEvents(page, "start"), "no second start on scrolling").toEqual(BADGE_PARTS);
    await page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click();
    await expect(page.locator("#inspectorBody .town-royal")).toHaveCount(0);
    await page.locator("#inspectorBody .town-tab", { hasText: "About" }).first().click();
    await expect(page.locator("#inspectorBody .town-royal")).toBeAttached();
    await waitForUiToSettle(page);
    expect(await badgeEvents(page, "start"), "no second start on a redraw").toEqual(BADGE_PARTS);
  });

  test("a monarch that finished off screen waits to be scrolled to, and nothing the reader can see of it is ever taken away", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await recordBadge(page);
    await openLoughtonFromPlaces(page);
    await badgeFinished(page);
    await waitForUiToSettle(page);
    // Scroll on a little each frame, noting how opaque the badge is on every frame that shows any of it.
    const seen = await page.evaluate(() => new Promise((resolve) => {
      const card = document.querySelector("#inspectorBody .town-royal");
      const badge = card.querySelector(".tree-history-badge");
      const scroller = card.closest(".inspector-scroll");
      const bottom = () => Math.min(innerHeight, scroller.getBoundingClientRect().bottom);
      const startedBelow = badge.getBoundingClientRect().top > bottom();
      const opacities = [];
      const target = () => card.getBoundingClientRect().bottom + 20 - bottom();
      const starts = () => window.__badge.filter((e) => e.type === "end" && e.name === "shine-sweep").length;
      const tick = () => {
        if (target() > 0) scroller.scrollTop += Math.min(12, target());
        if (badge.getBoundingClientRect().top < bottom()) opacities.push(+getComputedStyle(badge).opacity);
        if (starts() >= 2 || opacities.length > 600) resolve({ startedBelow, opacities }); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(seen.startedBelow, "the badge finished below the fold").toBe(true);
    const lost = seen.opacities.slice(1).filter((opacity, i) => opacity < seen.opacities[i] - 0.01);
    expect(lost, "the badge never fades or vanishes once seen").toEqual([]);
    expect(seen.opacities.at(-1), "it ends fully drawn").toBe(1);
    expect(await badgeEvents(page, "end"), "and played once more, whole, in view").toEqual([...BADGE_PARTS, ...BADGE_PARTS].sort());
  });

  // Epping's monarch played in front of the reader, on a phone short enough that every town opens with its badge below the fold.
  async function openEppingWithItsMonarchPlayed(page) {
    await page.setViewportSize({ width: 390, height: 500 });
    await recordBadge(page);
    await open(page, "/places/epping/");
    await page.evaluate(() => document.querySelector("#inspectorBody .town-royal").scrollIntoView({ block: "center", behavior: "instant" }));
    await waitForTwoFrames(page);
    await badgeFinished(page);
  }
  // How the town's own badge ended up once the reader has scrolled to it and everything has stopped moving, and the plays it finished there.
  async function scrollToMonarch(page) {
    await page.evaluate(() => { window.__badge.length = 0; document.querySelector("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoView({ block: "center", behavior: "instant" }); });
    await waitForTwoFrames(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await waitForTwoFrames(page);
    expect(await cardInView(page), "the card was scrolled into view").toBeGreaterThan(0.6);
    const opacity = await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *) .tree-history-badge").evaluate((el) => +getComputedStyle(el).opacity);
    return { opacity, finished: await badgeEvents(page, "end") };
  }
  // Every badge has stopped, and the card's watcher has had frames to act on it.
  async function badgesAtRest(page) {
    await waitForTwoFrames(page);
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await waitForTwoFrames(page);
  }

  test("a town passed over for one whose monarch has played leaves that monarch showing, and still plays its own when opened", async ({ page }) => {
    await openEppingWithItsMonarchPlayed(page);
    await page.evaluate(() => { chooseTown("loughton"); chooseTown("epping"); });
    await badgesAtRest(page);
    await page.evaluate(() => selectOverview()); // redrawn in place, as a location fix does
    await badgesAtRest(page);
    const epping = await scrollToMonarch(page);
    expect(epping.opacity, "Epping's monarch is showing").toBe(1);
    expect(epping.finished, "and does not play a second time").toEqual([]);
    await page.evaluate(() => chooseTown("loughton"));
    await badgesAtRest(page);
    expect(await scrollToMonarch(page), "Loughton's plays when it is scrolled to").toEqual({ opacity: 1, finished: BADGE_PARTS });
  });

  test("a town whose monarch has played, passed over for another, does not use up the other's play", async ({ page }) => {
    await openEppingWithItsMonarchPlayed(page);
    await page.evaluate(() => { chooseTown("loughton"); chooseTown("epping"); chooseTown("loughton"); });
    await badgesAtRest(page);
    expect(await scrollToMonarch(page), "Loughton's plays when it is scrolled to").toEqual({ opacity: 1, finished: BADGE_PARTS });
  });

  // The generated page draws the card before the app is ready; the app then draws its own. Its towns are held back to choose the moment.
  async function openGeneratedLoughton(page, { held: heldFile = "**/data/towns.json*" } = {}) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 1710, height: 980 });
    await recordBadge(page);
    let handOver;
    const held = new Promise((resolve) => { handOver = resolve; });
    await page.route(heldFile, async (route) => { await held; await route.continue(); });
    await page.addInitScript(() => {
      const tick = () => {
        const card = document.querySelector("#inspectorBody .town-royal");
        if (card && !window.__generatedCard) window.__generatedCard = card;
        if (card && card !== window.__generatedCard && !window.__takenOver) {
          const running = card.getAnimations({ subtree: true }).filter((a) => /^tree-history-/.test(a.animationName || ""));
          window.__takenOver = { at: document.timeline.currentTime, played: running.map((a) => a.currentTime) };
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto("/places/loughton/", { waitUntil: "commit" });
    return handOver;
  }

  test("a monarch that has played on the generated page does not play again when the app takes over", async ({ page }) => {
    const handOver = await openGeneratedLoughton(page);
    await badgeFinished(page);
    handOver();
    await page.waitForFunction(() => window.__takenOver);
    await waitForUiToSettle(page);
    expect(await cardInView(page), "the card is on screen").toBeGreaterThan(0.6);
    expect(await badgeEvents(page, "start"), "each part started once, on the generated page").toEqual(BADGE_PARTS);
    expect(await badgeEvents(page, "cancel")).toEqual([]);
    const portrait = await page.locator("#inspectorBody .town-royal .tree-history-portrait").evaluate((el) => { const cs = getComputedStyle(el); return { opacity: cs.opacity, transform: cs.transform }; });
    expect(portrait, "the portrait is up").toEqual({ opacity: "1", transform: "none" });
  });

  test("a monarch that finished in view before the app's script arrived is neither hidden nor played again", async ({ page }) => {
    const handOver = await openGeneratedLoughton(page, { held: "**/js/app.js*" });
    await badgeFinished(page);
    await page.evaluate(() => {
      window.__leastOpaque = 1;
      const tick = () => {
        const badge = document.querySelector("#inspectorBody .town-royal .tree-history-badge");
        // The app's own first drawing of the card has its entrance fade, which is the card's and not the badge's.
        if (badge) window.__leastOpaque = Math.min(window.__leastOpaque, +getComputedStyle(badge).opacity);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    handOver();
    await page.waitForFunction(() => window.__takenOver);
    await waitForUiToSettle(page);
    expect(await cardInView(page), "the card is on screen").toBeGreaterThan(0.6);
    expect(await page.evaluate(() => window.__leastOpaque), "the badge stays up").toBe(1);
    expect(await badgeEvents(page, "start"), "each part started once").toEqual(BADGE_PARTS);
  });

  test("a monarch part-way through its animation when the app takes over carries on from there", async ({ page }) => {
    const handOver = await openGeneratedLoughton(page);
    // Stretched so that it is still running at the takeover however slow the machine is.
    await page.addStyleTag({ content: ".town-royal .tree-history-badge, .town-royal .tree-history-badge *, .town-royal .tree-history-shine::before { animation-duration: 120s !important; }" });
    const startedAt = await page.waitForFunction(() => {
      const running = document.getAnimations().filter((a) => /^tree-history-/.test(a.animationName || "") && a.startTime !== null);
      return running.length && window.__badge.length ? Math.min(...running.map((a) => a.startTime)) : null;
    }).then((handle) => handle.jsonValue());
    handOver();
    const taken = await page.waitForFunction(() => window.__takenOver).then((handle) => handle.jsonValue());
    expect(taken.played.length, "the badge is still playing").toBeGreaterThan(0);
    for (const played of taken.played) expect(played, "the new badge is as far along as the one it replaced").toBeGreaterThanOrEqual(taken.at - startedAt - 1);
    await page.evaluate(() => document.getAnimations().filter((a) => /^tree-history-/.test(a.animationName || "")).forEach((a) => a.finish()));
    await waitForUiToSettle(page);
    const portrait = await page.locator("#inspectorBody .town-royal .tree-history-portrait").evaluate((el) => { const cs = getComputedStyle(el); return { opacity: cs.opacity, transform: cs.transform }; });
    expect(portrait, "the portrait is up").toEqual({ opacity: "1", transform: "none" });
  });

  test("the monarch portrait replays its animation once when scrolled into view and never again", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 390, height: 500 });
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running" && /^town-about-/.test(a.animationName || "")));
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.evaluate(() => { window.__shimmerStarts = 0; document.addEventListener("animationstart", (e) => { if (e.animationName === "tree-history-pop" && e.target.closest && e.target.closest(".town-royal")) window.__shimmerStarts += 1; }, true); });
    const shimmers = () => page.evaluate(() => window.__shimmerStarts);
    // Park the card well below the fold of its scroller (a tall spacer is added after the card), then check it has not shimmered.
    const offscreen = await page.evaluate(() => {
      const card = document.querySelector("#inspectorBody .town-royal");
      if (!card) return false;
            const spacer = document.createElement("div"); spacer.style.height = "2000px"; spacer.id = "ff-test-spacer";
      card.parentNode.insertBefore(spacer, card);
      return card.getBoundingClientRect().top > innerHeight;
    });
    expect(offscreen, "the card starts below the fold").toBe(true);
    expect(await shimmers(), "no replay before it is seen").toBe(0);
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__shimmerStarts > 0);
    expect(await shimmers(), "the badge animation plays exactly once more").toBe(1);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState === "running"));
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.animationName === "town-royal-shimmer").length), "the box itself never shimmers").toBe(0);
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .town-royal").className.includes("--") || document.querySelector("#inspectorBody .town-royal .tree-history-badge").hasAttribute("style")), "no class or inline style left behind").toBe(false);
    // Away and back: no replay.
    await page.evaluate(() => { for (let el = document.querySelector("#ff-test-spacer"); el; el = el.parentElement) el.scrollTop = 0; });
    await page.waitForFunction(() => document.querySelector("#inspectorBody .town-royal").getBoundingClientRect().top > innerHeight);
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await shimmers(), "no replay when it is seen again").toBe(1);
    // A redraw of the tab (tab change and back) does not play it again for this town.
    await page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click();
    // The tab slide holds the outgoing About until it lands: wait for that copy to go, or coming back finds two cards.
    await expect(page.locator("#inspectorBody .town-royal")).toHaveCount(0);
    await page.locator("#inspectorBody .town-tab", { hasText: "About" }).first().click();
    await expect(page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)")).toBeVisible();
    // The redrawn card rests finished: neither being drawn again nor being scrolled to plays it.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await shimmers(), "no play after a redraw").toBe(1);
  });

  test("the monarch portrait faces the text on every frame of its load animation, its replay and after", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 390, height: 500 });
    // Sample the portrait's effective horizontal scale (transform matrix times the independent `scale` property) on every frame from first paint.
    await page.addInitScript(() => {
      window.__flip = { samples: 0, animatedSamples: 0, wrong: [] };
      const tick = () => {
        const img = document.querySelector(".town-royal-aside .tree-history-portrait");
        if (img) {
          const cs = getComputedStyle(img);
          const m = new DOMMatrix(cs.transform === "none" ? undefined : cs.transform);
          const sx = cs.scale === "none" ? 1 : parseFloat(cs.scale.split(" ")[0]);
          const x = m.a * sx;
          window.__flip.samples += 1;
          if (document.getAnimations().some((a) => a.effect && a.effect.target === img && a.playState === "running")) window.__flip.animatedSamples += 1;
          if (!(x < 0)) window.__flip.wrong.push(x);
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^(town-about|tree-history)-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.evaluate(() => { window.__shimmerStarts = 0; document.addEventListener("animationstart", (e) => { if (e.animationName === "tree-history-head-rise" && e.target.closest && e.target.closest(".town-royal")) window.__shimmerStarts += 1; }, true); });
    await page.evaluate(() => {
      const card = document.querySelector("#inspectorBody .town-royal");
      const spacer = document.createElement("div"); spacer.style.height = "2000px"; spacer.id = "ff-test-spacer";
      card.parentNode.insertBefore(spacer, card);
    });
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__shimmerStarts > 0);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const flip = await page.evaluate(() => window.__flip);
    expect(flip.animatedSamples, "frames sampled while the head was animating (load and replay)").toBeGreaterThan(5);
    expect(flip.wrong, "the monarch never shows the wrong way round, not for one frame").toEqual([]);
  });

  test("re-rendering About while the monarch card is unseen keeps one watcher and one replay", async ({ page }) => {
    await page.addInitScript(() => {
      const Real = window.IntersectionObserver; window.__io = [];
      window.IntersectionObserver = class extends Real {
        constructor(...a) { super(...a); this.__targets = new Set(); window.__io.push(this); }
        observe(t) { this.__targets.add(t); return super.observe(t); }
        unobserve(t) { this.__targets.delete(t); return super.unobserve(t); }
        disconnect() { this.__targets.clear(); return super.disconnect(); }
      };
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 390, height: 500 });
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running" && /^town-about-/.test(a.animationName || "")));
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.evaluate(() => { window.__shimmerStarts = 0; document.addEventListener("animationstart", (e) => { if (e.animationName === "tree-history-pop" && e.target.closest && e.target.closest(".town-royal")) window.__shimmerStarts += 1; }, true); });
    await page.evaluate(() => { const card = document.querySelector("#inspectorBody .town-royal"); const spacer = document.createElement("div"); spacer.style.height = "2000px"; spacer.id = "ff-test-spacer"; card.parentNode.insertBefore(spacer, card); });
    for (let i = 0; i < 3; i++) {
      await page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click();
      await waitForUiToSettle(page);
      await page.locator("#inspectorBody .town-tab", { hasText: "About" }).first().click();
      await expect(page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)")).toBeAttached();
      await page.evaluate(() => { const card = document.querySelector("#inspectorBody .town-royal"); if (!document.getElementById("ff-test-spacer")) { const sp = document.createElement("div"); sp.style.height = "2000px"; sp.id = "ff-test-spacer"; card.parentNode.insertBefore(sp, card); } });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    }
    const live = () => page.evaluate(() => window.__io.filter((o) => [...o.__targets].some((t) => t.matches && t.matches(".town-royal .tree-history-badge") && t.isConnected)).length);
    expect(await live(), "one live watcher on the badge in the page").toBe(1);
    expect(await page.evaluate(() => window.__io.filter((o) => [...o.__targets].some((t) => t.matches && t.matches(".tree-history-badge"))).length), "earlier watchers were disconnected").toBe(1);
    // A freshly drawn card plays the badge's ordinary load animation (0.38s delay), which the counter also sees: let it finish, then count only what scrolling in adds.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    const before = await page.evaluate(() => window.__shimmerStarts);
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.waitForFunction((n) => window.__shimmerStarts > n, before);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    expect(await page.evaluate((n) => window.__shimmerStarts - n, before), "one replay on scrolling in").toBe(1);
  });

  test("the monarch portrait replays on a short viewport where 60% of it can never show", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.setViewportSize({ width: 360, height: 300 });
    await gotoAndWaitForMap(page, "/places/loughton/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !document.getAnimations().some((a) => /^tree-history-/.test(a.animationName || "") && a.playState !== "finished"));
    await page.evaluate(() => { window.__shimmerStarts = 0; document.addEventListener("animationstart", (e) => { if (e.animationName === "tree-history-pop" && e.target.closest && e.target.closest(".town-royal")) window.__shimmerStarts += 1; }, true); });
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => window.__shimmerStarts === 1, null, { timeout: 8000 });
  });

  // The lowest opacity each part of the outgoing copy showed, over every frame the copy was on screen (its own fade left out).
  async function watchOutgoingCopy(page, selectors) {
    await page.evaluate((parts) => {
      window.__copy = { frames: 0, done: false, lowest: {} };
      const tick = () => {
        const copy = document.querySelector("[data-tab-slide-layer], .inspector-screen-ghost");
        if (copy) {
          window.__copy.frames += 1;
          for (const part of parts) {
            for (const found of copy.querySelectorAll(part)) {
              let opacity = 1;
              for (let el = found; el !== copy && !el.matches(".inspector-body"); el = el.parentElement) opacity *= +getComputedStyle(el).opacity;
              window.__copy.lowest[part] = Math.min(window.__copy.lowest[part] ?? 1, opacity);
            }
          }
        } else if (window.__copy.frames) { window.__copy.done = true; return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, selectors);
  }
  async function expectCopyStaysWhole(page, selectors) {
    await page.waitForFunction(() => window.__copy.done);
    const copy = await page.evaluate(() => window.__copy);
    expect(copy.lowest, `over ${copy.frames} frames of the slide`).toEqual(Object.fromEntries(selectors.map((part) => [part, 1])));
  }
  const ABOUT_PARTS = [".tree-history-badge", ".tree-history-portrait", ".free-text", ".town-royal", ".town-stats-list > li"];
  const LEAVING_ABOUT = [
    ["for its Nearby tab", (page) => page.locator("#inspectorBody .town-tab", { hasText: "Nearby" }).first().click()],
    ["for the places page", (page) => page.locator("#inspectorBack").click()],
  ];

  for (const [where, leave] of LEAVING_ABOUT) {
    test(`leaving a town's About ${where} slides it away as it was, with nothing in it fading in again`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openLoughtonFromPlaces(page);
      await waitForUiToSettle(page);
      // The reader has scrolled to the monarch and seen it play.
      await page.locator("#inspectorBody .town-royal").evaluate((card) => card.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.waitForFunction(() => getComputedStyle(document.querySelector("#inspectorBody .tree-history-badge")).opacity === "1");
      await page.waitForFunction(() => !document.getAnimations().some((a) => /^(town-|tree-history-)/.test(a.animationName || "") && a.playState !== "finished"));
      await watchOutgoingCopy(page, ABOUT_PARTS);
      await leave(page);
      await expectCopyStaysWhole(page, ABOUT_PARTS);
    });

    test(`leaving a town's About ${where} part-way through its entrance slides it away finished`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
        const slow = document.createElement("style");
        slow.textContent = ".town-about, .town-about *, .town-about *::before { animation-duration: 120s !important; }";
        document.head.append(slow);
      }));
      await openLoughtonFromPlaces(page);
      await page.waitForFunction(() => !screenSlideRunning() && +getComputedStyle(document.querySelector("#inspectorBody .town-about .free-text")).opacity > 0);
      await watchOutgoingCopy(page, ABOUT_PARTS);
      await leave(page);
      await expectCopyStaysWhole(page, ABOUT_PARTS);
    });
  }

  test("opening a stop from a walk's page slides the page away as it was, with no row fading in again", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/walks/golden-hill-trail");
    const parts = [".walk-detail .walk-stop-item"];
    await expect(page.locator(parts[0]).first()).toBeVisible();
    await waitForUiToSettle(page);
    await watchOutgoingCopy(page, parts);
    await page.locator("#inspectorBody .walk-stop-item .walk-stop-row").first().click();
    await expectCopyStaysWhole(page, parts);
  });

  test("under reduced motion the count tiles and monarch card show at once with no pop or replay", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/loughton/");
    await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => document.getAnimations().filter((a) => /^(town-(about|royal)|tree-history)-/.test(a.animationName || "")).length), "the portrait does not replay either").toBe(0);
    expect(await page.locator(".town-stats-list > li").first().evaluate((el) => +getComputedStyle(el).opacity)).toBe(1);
    expect(await page.locator("#inspectorBody .town-royal:not([data-tab-slide-layer] *)").evaluate((el) => +getComputedStyle(el).opacity)).toBe(1);
  });

  test("under reduced motion the About tab shows at once with no animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openLoughtonFromPlaces(page);
    await expect(page.locator(".town-stats-list > li").first()).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.target.closest && a.effect.target.closest(".town-about")).length)).toBe(0);
    expect(await page.locator(".town-stats-list > li").first().evaluate((el) => +getComputedStyle(el).opacity)).toBe(1);
  });

  test("with motion on the same way in does animate the About tab", async ({ page }) => {
    await page.addInitScript(() => {
      window.__sawAbout = false;
      const tick = () => { if (document.getAnimations().some((a) => /^town-about-/.test(a.animationName || ""))) window.__sawAbout = true; requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await openLoughtonFromPlaces(page);
    await page.waitForFunction(() => window.__sawAbout);
  });
});
