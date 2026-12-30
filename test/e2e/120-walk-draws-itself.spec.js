/**
 * "Unfold the map": a faint trail on the loading cards, then each card folding open the first time it is seen, a dot walking its
 * route and its badge stamping down. spec/spec-data-rendering.md "Load animations".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, holdBootReadsOpen } = require("./helpers");

const cards = "#inspectorBody .walk-list:not([aria-hidden]) > li";

// What a reader sees of one card: the entrance animations on it, whether its route is held back, and whether card, badge and
// text are there.
const readCard = (li) => ({
  animations: li.getAnimations({ subtree: true }).map((a) => a.animationName).filter((name) => /^walk-(unfold|route|walker|stamp|text|chip)/.test(name || "")).sort(),
  routeHeldBack: Boolean(li.querySelector(".walk-map-route[mask]")),
  card: Number(getComputedStyle(li.querySelector(".walk-card")).opacity),
  badge: Number(getComputedStyle(li.querySelector(".walk-card-icon")).opacity),
  text: Number(getComputedStyle(li.querySelector(".walk-card-body")).opacity),
});
const look = (card) => card.evaluate(readCard);
const COMPLETE = { animations: [], routeHeldBack: false, card: 1, badge: 1, text: 1 };
// The card itself: whether it is fully there, or folding open again.
const readFold = (li) => ({
  opacity: Number(getComputedStyle(li.querySelector(".walk-card")).opacity),
  folding: li.getAnimations({ subtree: true }).some((a) => a.animationName === "walk-unfold" && a.playState === "running"),
});
const fold = (card) => card.evaluate(readFold);
const OPEN = { opacity: 1, folding: false };
// The list as it is the first time it is shown: cards rising in, routes not yet drawn.
const showAfresh = (page) => page.evaluate(() => {
  walkEntrances.clear();
  document.querySelector("#inspectorBody").replaceChildren();
  selectOverview();
});

async function openWalks(page, path = "/walks") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => loadedWalks() && loadedTowns());
  await expect(page.locator(cards).first()).toBeVisible();
}

// The Walks tab reached from Nearby. A direct load of /walks already shows its cards from the page's own HTML, so they are not
// put through the entrance again (143-walks-list-without-walk-data.spec.js).
async function openWalksTab(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby");
  await page.waitForFunction(() => loadedWalks() && loadedTowns());
  await page.locator("#inspectorBody [data-all-walks]").first().click();
  await expect(page.locator(cards).first()).toBeVisible();
}

async function holdWalks(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await holdBootReadsOpen(page);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/data/walks.json", async (route) => { await gate; await route.continue(); });
  return release;
}

const trailAnimations = (page) => page.locator(".walks-skeleton .walk-skel-trail path").first()
  .evaluate((path) => path.getAnimations().map((a) => ({ name: a.animationName, repeats: a.effect.getTiming().iterations, state: a.playState })));

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("a trail draws itself on the loading cards, then the walk cards land in the same place", async ({ page }) => {
    const release = await holdWalks(page);
    await page.goto("/places/loughton/walks/");
    const map = page.locator(".walks-skeleton .walk-skel-map").first();
    await expect(map.locator(".walk-skel-trail path")).toBeVisible();
    expect(await trailAnimations(page)).toEqual([{ name: "walk-skel-draw", repeats: Infinity, state: "running" }]);
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator(".walks-skeleton")).toContainText("Finding walks");
    await waitForUiToSettle(page);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(cards).first()).toBeVisible();
    await expect(page.locator(".walk-skel-trail")).toHaveCount(0);
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("a card folds open, a dot walks its route and the badge stamps down, and it ends complete", async ({ page }) => {
    await page.addInitScript(() => {
      // Every draw seen on a route, from inside the page, so nothing depends on catching it between two round trips.
      window.__drawn = [];
      window.__played = [];
      document.addEventListener("animationstart", (event) => {
        const li = event.target.closest("#inspectorBody .walk-list > li");
        if (!li || li.previousElementSibling) return;
        window.__played.push(event.animationName);
        if (event.animationName === "walk-route-draw") {
          // The offset at the draw's first instant, read from the page: 1 or more leaves the whole route undrawn.
          const [draw] = event.target.getAnimations();
          const at = draw.currentTime;
          draw.pause();
          draw.currentTime = draw.effect.getTiming().delay;
          window.__drawn.push(Number(getComputedStyle(event.target).strokeDashoffset.replace(/calc\(|px|\)/g, "")));
          draw.currentTime = at;
          draw.play();
        }
      }, true);
    });
    await openWalksTab(page);
    const first = page.locator(cards).first();
    await expect.poll(() => page.evaluate(() => window.__drawn.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__drawn[0]), "starts with none of the route drawn").toBeGreaterThanOrEqual(1);
    await expect.poll(() => look(first)).toEqual(COMPLETE);
    const played = await page.evaluate(() => window.__played);
    for (const name of ["walk-unfold", "walk-route-draw", "walk-walker", "walk-stamp", "walk-stamp-ring", "walk-text-in", "walk-chip-pop"]) expect(played).toContain(name);
    await expect(first.locator(".walk-walker")).toHaveCount(0);
  });

  test("the walking dot and the stamp's ring stay inside their card as the list is scrolled", async ({ page }) => {
    await openWalks(page);
    await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
    await showAfresh(page);
    const first = page.locator(cards).first();
    await expect.poll(() => look(first).then((l) => l.animations.includes("walk-walker"))).toBe(true);
    // Held part-way along the route, then scrolled: the dot is where the route is, not left over the page.
    const offset = () => first.evaluate((li) => {
      for (const a of li.getAnimations({ subtree: true })) if (a.animationName === "walk-walker") { a.pause(); a.currentTime = a.effect.getTiming().delay + a.effect.getTiming().duration / 2; }
      const dot = li.querySelector(".walk-walker-core").getBoundingClientRect();
      const map = li.querySelector(".walk-card-map").getBoundingClientRect();
      return { x: dot.x - map.x, y: dot.y - map.y };
    });
    const before = await offset();
    await page.locator(".inspector-scroll").evaluate((el) => { el.scrollTop += 60; });
    const after = await offset();
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
  });

  test("a card still waiting its turn to unfold can be tapped where it will appear", async ({ page }) => {
    await openWalks(page);
    // Tall enough for several cards to be first seen together, and slow enough to catch the last of them before it starts.
    await page.setViewportSize({ width: page.viewportSize().width, height: 1400 });
    await page.addStyleTag({ content: ":root { --motion-slow: 20000ms !important; }" });
    await showAfresh(page);
    await expect.poll(() => page.locator("#inspectorBody .walk-list > li.is-entering").count()).toBeGreaterThan(1);
    const waiting = page.locator("#inspectorBody .walk-list > li.is-entering").nth(1);
    const tap = await waiting.locator(".walk-card-map").evaluate((map) => {
      const card = map.closest("li");
      const unfold = card.getAnimations({ subtree: true }).find((a) => a.animationName === "walk-unfold");
      const list = card.getBoundingClientRect();
      const x = list.x + list.width / 2;
      const y = list.y + 40;
      return { x, y, started: unfold.currentTime > unfold.effect.getTiming().delay, hit: Boolean(document.elementFromPoint(x, y)?.closest(".walk-card") === card.querySelector(".walk-card")) };
    });
    expect(tap.started, "the card has not started to unfold").toBe(false);
    expect(tap.hit).toBe(true);
    const id = await waiting.locator(".walk-card").getAttribute("data-walk-id");
    await page.mouse.click(tap.x, tap.y);
    await expect(page).toHaveURL(new RegExp(`/walks/${id}`));
  });

  test("no card seen together with others stays blank for more than half a second", async ({ page }) => {
    await openWalks(page);
    await page.setViewportSize({ width: page.viewportSize().width, height: 2600 });
    await showAfresh(page);
    await expect.poll(() => page.locator("#inspectorBody .walk-list > li.is-entering").count()).toBeGreaterThan(3);
    const delays = await page.locator("#inspectorBody .walk-list > li.is-entering").evaluateAll((all) => all.map((li) =>
      Math.max(...li.getAnimations({ subtree: true }).filter((a) => a.animationName === "walk-unfold").map((a) => a.effect.getTiming().delay))));
    expect(Math.max(...delays)).toBeLessThanOrEqual(500);
  });

  test("the walking dot jumps a gap in the route instead of crossing it", async ({ page }) => {
    // A route in two parallel pieces far apart: a straight line between them would cross the middle of the map.
    await page.route("**/data/walks.json", async (route) => {
      const body = await (await route.fetch()).json();
      for (const walk of body.walks || body) {
        if (!walk.route) continue;
        const [lon, lat] = walk.route[0];
        walk.route = [[lon, lat], [lon + 0.006, lat], [lon, lat + 0.004], [lon + 0.006, lat + 0.004]];
        walk.routeGaps = [2];
      }
      await route.fulfill({ json: body });
    });
    await openWalks(page);
    await page.addStyleTag({ content: ":root { --motion-slow: 20000ms !important; } .walk-walker-halo, .walk-walker-rim { display: none; } .walk-walker-core { stroke: rgb(255, 0, 255) !important; }" });
    await showAfresh(page);
    const first = page.locator(cards).first();
    await expect.poll(() => look(first).then((l) => l.animations.includes("walk-walker"))).toBe(true);
    let onRoute = 0;
    for (let step = 1; step < 20; step += 1) {
      const clip = await first.locator(".walk-card-map").evaluate((map, at) => {
        for (const a of map.closest("li").getAnimations({ subtree: true })) {
          a.pause();
          const timing = a.effect.getTiming();
          if (a.animationName === "walk-walker") a.currentTime = timing.delay + timing.duration * at;
          else if (a.animationName === "walk-walker-show") a.currentTime = timing.delay;
          else a.currentTime = 1e7;
        }
        const box = map.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      }, step / 20);
      const shot = (await page.screenshot({ clip, animations: "allow" })).toString("base64");
      const dot = await first.locator(".walk-map-route").evaluate(async (line, png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
        const pen = canvas.getContext("2d");
        pen.drawImage(image, 0, 0);
        const { data } = pen.getImageData(0, 0, image.width, image.height);
        let x = 0; let y = 0; let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 220 || data[i + 1] > 60 || data[i + 2] < 220) continue;
          x += (i / 4) % image.width; y += Math.floor(i / 4 / image.width); count += 1;
        }
        if (!count) return null;
        // How far the middle of the dot is from the nearest real piece of the drawn route, in screen pixels.
        const map = line.closest(".walk-card-map").getBoundingClientRect();
        const matrix = line.getScreenCTM();
        const scale = image.width / map.width;
        const pieces = line.getAttribute("d").split("M").filter(Boolean).map((piece) => piece.split("L").map((pair) => {
          const [px, py] = pair.trim().split(" ").map(Number);
          const p = new DOMPoint(px, py).matrixTransform(matrix);
          return [(p.x - map.x) * scale, (p.y - map.y) * scale];
        }));
        const at = [x / count, y / count];
        return Math.min(...pieces.flatMap((piece) => piece.slice(1).map(([bx, by], i) => {
          const [ax, ay] = piece[i];
          const t = Math.max(0, Math.min(1, ((at[0] - ax) * (bx - ax) + (at[1] - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
          return Math.hypot(at[0] - ax - t * (bx - ax), at[1] - ay - t * (by - ay)) / scale;
        })));
      }, shot);
      if (dot === null) continue;
      onRoute += 1;
      expect(dot, `dot ${step}/20 of the way`).toBeLessThanOrEqual(5);
    }
    expect(onRoute).toBeGreaterThan(10);
  });

  test("on /walks each town heading slides in once, as it is first seen", async ({ page }) => {
    await page.addInitScript(() => {
      window.__headings = [];
      document.addEventListener("animationstart", (event) => { if (event.animationName === "walk-heading-in") window.__headings.push(event.target.textContent); }, true);
    });
    await openWalksTab(page);
    const headings = page.locator("#inspectorBody .walks-town-group > h3");
    await expect.poll(() => page.evaluate(() => window.__headings.length)).toBeGreaterThan(0);
    await expect(headings.first()).toHaveCSS("opacity", "1");
    // Found and scrolled in one page step: the list redraws as data arrives, which detaches a heading held between the two.
    const name = await page.evaluate(() => {
      const last = [...document.querySelectorAll("#inspectorBody .walks-town-group > h3")].at(-1);
      last.scrollIntoView({ block: "center" });
      return last.textContent;
    });
    await expect.poll(() => page.evaluate((n) => window.__headings.filter((h) => h === n).length, name)).toBe(1);
    await expect(headings.last()).toHaveCSS("opacity", "1");
    await expect(page.locator(".walk-heading-entering")).toHaveCount(0);
    await page.evaluate(() => { document.querySelector("#inspectorBody").replaceChildren(); selectOverview(); });
    await expect(headings.first()).toBeVisible();
    await expect(headings.first()).toHaveCSS("opacity", "1");
  });

  test("a card below the fold waits, and plays when it is first scrolled into view", async ({ page }) => {
    await openWalks(page);
    const last = page.locator(cards).last();
    await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
    expect(await look(last)).toEqual({ animations: [], routeHeldBack: true, card: 0, badge: 1, text: 1 });
    await page.evaluate(() => {
      window.__lastPlayed = [];
      document.querySelector("#inspectorBody").addEventListener("animationstart", (event) => {
        const li = event.target.closest("li");
        if (li && li === [...li.parentElement.children].at(-1)) window.__lastPlayed.push(event.animationName);
      }, true);
    });
    await last.scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => window.__lastPlayed)).toContain("walk-route-draw");
    await expect.poll(() => look(last)).toEqual(COMPLETE);
  });

  test("a card already seen stays complete through a redraw, a tab change, minimising and opening a walk", async ({ page }) => {
    await openWalks(page, "/places/loughton/walks/");
    await test.step("a card already seen never replays after a redraw or a tab change", async () => {
      const first = page.locator(cards).first();
      await expect.poll(() => look(first)).toEqual(COMPLETE);
      // A redraw from scratch, as a refresh does.
      await page.evaluate(() => { document.querySelector("#inspectorBody").replaceChildren(); selectOverview(); });
      await expect(first).toBeVisible();
      expect(await look(first)).toEqual(COMPLETE);
      const tabs = page.locator("#inspectorBody .town-tabs");
      await tabs.getByRole("link", { name: "Nearby" }).click();
      await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
      await tabs.getByRole("link", { name: "Walks" }).click();
      await expect(first).toBeVisible();
      expect(await look(first)).toEqual(COMPLETE);
    });
    await test.step("a card already seen does not unfold again after minimising and expanding", async () => {
      const first = page.locator(cards).first();
      await expect.poll(() => look(first)).toEqual(COMPLETE);
      await showAfresh(page);
      await expect.poll(() => look(first)).toEqual(COMPLETE);
      await waitForUiToSettle(page);
      // Read in the same step as the expand: a replayed rise is over in under a second.
      await page.evaluate(`window.__readFold = ${readFold}`);
      expect(await page.evaluate(() => {
        setInspectorMinimized(true);
        // The hidden state is applied before it is undone, as it is between two taps.
        void document.querySelector("#inspectorBody .walk-list:not([aria-hidden]) > li").getClientRects().length;
        setInspectorMinimized(false);
        return window.__readFold(document.querySelector("#inspectorBody .walk-list:not([aria-hidden]) > li"));
      })).toEqual(OPEN);
    });
    await test.step("opening a walk leaves the cards sliding out complete, not folding open again", async () => {
      const first = page.locator(cards).first();
      await expect.poll(() => look(first)).toEqual(COMPLETE);
      await showAfresh(page);
      await expect.poll(() => look(first)).toEqual(COMPLETE);
      await waitForUiToSettle(page);
      await page.evaluate(`window.__readFold = ${readFold}`);
      // The outgoing screen is a copy that lasts only as long as the slide, so it is read inside the page.
      const outgoing = await page.evaluate(() => new Promise((resolve) => {
        new MutationObserver((records, observer) => {
          const card = document.querySelector(".inspector-screen-ghost .walk-list > li");
          if (!card) return;
          observer.disconnect();
          resolve(window.__readFold(card));
        }).observe(document.querySelector(".inspector-scroll"), { childList: true, subtree: true });
        document.querySelector("#inspectorBody .walk-list:not([aria-hidden]) > li [data-walk-id]").click();
      }));
      expect(outgoing).toEqual(OPEN);
    });
  });

  test("a tab switch or minimising part-way through the entrance leaves the card complete", async ({ page }) => {
    await openWalks(page, "/places/loughton/walks/");
    await test.step("a tab switch part-way through the entrance leaves the card complete, sliding out and on return", async () => {
      await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
      // A fresh, slowed entrance, so the tab is certainly pressed while it is still playing.
      await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
      await showAfresh(page);
      await expect.poll(() => look(page.locator(cards).first()).then((l) => l.animations.length)).toBeGreaterThan(0);
      // Pressed and read inside the page: the slide is over before a slow runner could look from outside.
      await page.evaluate(`window.__readCard = ${readCard}; window.__readFold = ${readFold}`);
      const seen = await page.evaluate(() => new Promise((resolve) => {
        const body = document.querySelector("#inspectorBody");
        const card = body.querySelector(".walk-list:not([aria-hidden]) > li");
        const enteringAtClick = card.classList.contains("is-entering") && window.__readCard(card).animations.length > 0;
        new MutationObserver((records, observer) => {
          const outgoing = body.querySelector("[data-tab-slide-layer] .walk-list > li");
          if (!outgoing) return;
          observer.disconnect();
          resolve({ enteringAtClick, outgoing: window.__readCard(outgoing), outgoingFold: window.__readFold(outgoing) });
        }).observe(body, { childList: true, subtree: true });
        body.querySelector('.town-tabs [data-town-tab="nearby"]').click();
      }));
      expect(seen).toEqual({ enteringAtClick: true, outgoing: COMPLETE, outgoingFold: OPEN });
      const tabs = page.locator("#inspectorBody .town-tabs");
      await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
      await tabs.getByRole("link", { name: "Walks" }).click();
      const back = page.locator("#inspectorBody > .nearby-walks .walk-list > li").first();
      expect(await fold(back)).toEqual(OPEN);
      expect(await look(back)).toEqual(COMPLETE);
    });
    await test.step("minimising the panel part-way through the entrance does not play it again", async () => {
      await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
      await showAfresh(page);
      const first = page.locator(cards).first();
      await expect.poll(() => look(first).then((l) => l.animations.length)).toBeGreaterThan(0);
      await page.evaluate(() => setInspectorMinimized(true));
      await page.evaluate(() => setInspectorMinimized(false));
      expect(await fold(first)).toEqual(OPEN);
      expect(await look(first)).toEqual(COMPLETE);
    });
  });

  test("a waiting card whose map is scrolled off the top still shows the walk's name", async ({ page }) => {
    await openWalks(page);
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
    await waitForUiToSettle(page);
    const last = page.locator(cards).last();
    expect((await look(last)).card, "still waiting below the fold").toBe(0);
    // Jumped to in one go, so the map is never in view: only the foot of the card, at the top of the panel.
    await last.evaluate((li) => {
      const scroller = document.querySelector(".inspector-scroll");
      // Room to scroll the last card that far.
      const room = document.createElement("div");
      room.style.height = `${scroller.clientHeight}px`;
      scroller.append(room);
      scroller.scrollTop += li.querySelector(".walk-card-foot").getBoundingClientRect().top - scroller.getBoundingClientRect().top - 2;
    });
    expect(await last.evaluate((li) => li.querySelector(".walk-card-map").getBoundingClientRect().bottom
      <= document.querySelector(".inspector-scroll").getBoundingClientRect().top + 4)).toBe(true);
    await expect(last.locator(".walk-card-foot")).toBeInViewport();
    await expect.poll(() => look(last).then((l) => l.card)).toBe(1);
  });

  test("on /walks a card already seen does not play again when the town headings arrive late", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // The first read fails, so the plain list shows; the retry is the one that brings the towns, later.
    let reads = 0;
    await page.route("**/data/towns.json", async (route) => {
      reads += 1;
      if (reads === 1) return route.abort();
      await gate;
      return route.continue();
    });
    await page.goto("/walks");
    await expect(page.locator(cards).first()).toBeVisible();
    // Boot first: its data work can hold the page for seconds at a time, which would be spent out of a card's own time below.
    await page.waitForFunction(() => loadedWalks() && state.dataLoaded);
    await waitForUiToSettle(page);
    // The first few cards of the plain list are scrolled to and seen.
    const seen = [];
    for (let i = 0; i < 5; i += 1) {
      const card = page.locator(cards).nth(i);
      // Retried: the list is redrawn as boot data lands.
      await expect(async () => {
        await card.scrollIntoViewIfNeeded({ timeout: 1000 });
        expect(await look(card)).toEqual(COMPLETE);
      }).toPass({ timeout: 8000 });
      seen.push(await card.locator("[data-walk-id]").first().getAttribute("data-walk-id"));
    }
    release();
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await waitForUiToSettle(page);
    // No listing of a walk already seen, under any town, is held back or playing again.
    expect(await page.locator(cards).evaluateAll((all, ids) => all
      .filter((li) => ids.includes(li.querySelector("[data-walk-id]").dataset.walkId))
      .filter((li) => li.querySelector(".walk-map-route[mask]") || getComputedStyle(li.querySelector(".walk-card")).opacity !== "1").length, seen)).toBe(0);
  });

  test("on /walks a redraw part-way through the entrance carries on only the listing that was playing", async ({ page }) => {
    await openWalks(page);
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
    // All inside the page, so the redraw certainly lands while the entrance is still playing.
    const result = await page.evaluate(() => new Promise((resolve) => {
      const body = document.querySelector("#inspectorBody");
      const listings = (key) => [...body.querySelectorAll(`li[data-walk-enter="${CSS.escape(key)}"]`)];
      const redraw = () => { body.replaceChildren(); selectOverview(); };
      const keys = [...body.querySelectorAll("li[data-walk-enter]")].map((li) => li.dataset.walkEnter);
      const key = keys.find((k) => listings(k).length > 1);
      const observer = new MutationObserver(() => {
        const playing = listings(key).findIndex((li) => li.classList.contains("is-entering"));
        if (playing < 0) return;
        observer.disconnect();
        redraw();
        // The list was just scrolled, so the redraw may wait for the scroll to rest.
        const read = () => {
          if (!listings(key).length) return requestAnimationFrame(read);
          return resolve({
            playing,
            listed: listings(key).length,
            carriedOn: listings(key).flatMap((li, i) => (li.matches(".is-entering, .is-waiting") ? [i] : [])),
          });
        };
        requestAnimationFrame(read);
      });
      observer.observe(body, { subtree: true, attributes: true, attributeFilter: ["class"] });
      walkEntrances.clear();
      redraw();
      listings(key).at(-1).scrollIntoView({ block: "center" });
    }));
    expect(result.listed).toBeGreaterThan(1);
    expect(result.carriedOn).toEqual([result.playing]);
  });

  test("on a direct load of /walks, cards already on screen are not played again, and those further down still are", async ({ page }) => {
    await page.addInitScript(() => {
      window.__entered = [];
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "walk-unfold") return;
        window.__entered.push(event.target.closest("li")?.querySelector("[data-walk-id]")?.dataset.walkId);
      }, true);
    });
    const release = await holdWalks(page);
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator(`${cards} a.walk-card`).first()).toBeVisible();
    await waitForUiToSettle(page);
    const { seen, unseen } = await page.locator(`${cards} a.walk-card`).evaluateAll((all) => {
      const bottom = Math.min(window.innerHeight, all[0].closest(".inspector-scroll").getBoundingClientRect().bottom);
      const ids = (list) => list.map((card) => card.dataset.walkId);
      const seen = ids(all.filter((card) => card.getBoundingClientRect().top < bottom));
      return { seen, unseen: ids(all).filter((id) => !seen.includes(id)) };
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(unseen.length).toBeGreaterThan(0);
    release();
    await expect(page.locator(`${cards} button.walk-card`).first()).toBeVisible();
    await waitForUiToSettle(page);
    const first = page.locator(cards).first();
    await expect.poll(() => look(first)).toEqual(COMPLETE);
    expect((await page.evaluate(() => window.__entered)).filter((id) => seen.includes(id))).toEqual([]);
    const below = unseen.at(-1);
    await page.locator(`${cards}:has([data-walk-id="${below}"])`).last().scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => window.__entered)).toContain(below);
  });

  test("on /walks reached from Nearby, the first map does not move when the cards take the loading cards' place", async ({ page }) => {
    const release = await holdWalks(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => loadedTowns());
    await page.locator('#inspectorBody a[href="/walks"]').first().click();
    const map = page.locator(".walks-skeleton .walk-skel-map").first();
    await expect(page.locator(".walks-skeleton .walk-skel-heading")).toBeVisible();
    await expect(map).toBeVisible();
    await waitForUiToSettle(page);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(cards).first()).toBeVisible();
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("on /walks the first map does not move when the cards land", async ({ page }) => {
    const release = await holdWalks(page);
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    // The page's own cards stand in until walks.json: no loading cards.
    const map = page.locator(`${cards} a.walk-card .walk-card-map`).first();
    await expect(map).toBeVisible();
    await waitForUiToSettle(page);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(cards).first()).toBeVisible();
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("on /walks the page's own cards stay until the towns land, so the first map does not move", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await holdBootReadsOpen(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/towns.json", async (route) => { await gate; await route.continue(); });
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks() && state.dataLoaded);
    await waitForUiToSettle(page);
    const map = page.locator(`${cards} a.walk-card .walk-card-map`).first();
    await expect(map).toBeVisible();
    await expect(page.locator(`${cards} button.walk-card`)).toHaveCount(0);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(`${cards} button.walk-card`).first()).toBeVisible();
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("on /walks the walks still appear when towns.json cannot be read", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/data/towns.json", (route) => route.abort());
    await page.goto("/walks");
    await expect(page.locator(cards).first()).toBeVisible();
    await expect(page.locator("#inspectorBody .walks-skeleton, #inspectorBody .walks-town-group")).toHaveCount(0);
  });

  test.describe("on a short landscape screen", () => {
    test.use({ viewport: { width: 740, height: 340 } });

    test("the first walk card in view is shown, not left blank", async ({ page }) => {
      await openWalks(page, "/places/loughton/walks/");
      const first = page.locator(cards).first();
      await waitForUiToSettle(page);
      // Retried: a late boot redraw can replace the card between finding it and reading it.
      await expect(async () => {
        // As much of the first map as a quarter of the short panel, and less than a quarter of the map where the panel is shorter still.
        await first.locator(".walk-card-map").evaluate((map) => {
          const scroller = map.closest(".inspector-scroll");
          const shown = scroller.getBoundingClientRect().bottom - map.getBoundingClientRect().top;
          scroller.scrollTop += 0.25 * Math.min(scroller.clientHeight, map.getBoundingClientRect().height) + 2 - shown;
        }, null, { timeout: 1000 });
        expect(await look(first)).toEqual(COMPLETE);
      }).toPass({ timeout: 8000 });
    });
  });
});

test("under reduced motion the loading trail is still and every card is complete at once", async ({ page }) => {
  const release = await holdWalks(page);
  await page.goto("/places/loughton/walks/");
  await expect(page.locator(".walks-skeleton .walk-skel-trail path").first()).toBeVisible();
  expect(await trailAnimations(page)).toEqual([]);
  release();
  await expect(page.locator(cards).first()).toBeVisible();
  await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
  await expect.poll(() => look(page.locator(cards).last())).toEqual(COMPLETE);
  await expect(page.locator(".walk-walker, .walk-heading-waiting")).toHaveCount(0);
});
