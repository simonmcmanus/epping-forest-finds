/**
 * The homepage's scroll story (spec/spec-marketing.md §5): cards that read over a still picture of the forest, and what
 * they do once the 3D forest is up. The forest itself is a stand-in here (a GPU is not to be had), so these cover what
 * the page asks of it and shows; the engine has its own tests.
 */
const { test, expect } = require("@playwright/test");

const STOPS = ["start", "nature", "food", "history", "train", "woodford", "loughton", "trees", "tag", "cows", "walks", "filters", "news"];
const stop = (page, name) => page.locator(`.stop[data-stop="${name}"]`);

// A forest that records what it is asked. `window.__forest.options.fail` makes it give up after opening.
const STAND_IN = `
window.HomeForest3d = { create: async (host) => {
  const log = (window.__forest = { host, lit: [], walked: [], strolled: [], resized: 0, destroyed: false, look: null });
  return {
    prepare: async () => true,
    open: async () => { host.stage.append(document.createElement("canvas")); return true; },
    look: (look) => { log.look = look; return "Snaresbrook"; },
    light: (key, points) => log.lit.push([key, points.length]),
    walks: (list) => { (list || []).forEach((w) => { w.shown = w.line.length > 0; w.near = false; w.colour = w.shown ? "indigo" : null; }); log.walked.push(!!list); },
    stroll: (i) => log.strolled.push(i),
    tag: () => null, ahead: () => {}, point: () => {},
    resize: () => log.resized++,
    destroy: () => { log.destroyed = true; },
  };
} };`;

async function withForest(page, script = STAND_IN) {
  await page.addInitScript(() => { window.__homeForest3dForce = true; });
  await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: script }));
  await page.route("**/api/cows**", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
}
/* a stop is "at" once its card is where the camera looks at it */
async function scrollToStop(page, name) {
  await page.evaluate((name) => {
    const el = document.querySelector(`.stop[data-stop="${name}"]`);
    const top = el.getBoundingClientRect().top + scrollY;
    scrollTo({ top: name === "start" ? 0 : name === "news" ? top : top + Math.max(2, (el.offsetHeight - innerHeight) * 0.6), behavior: "instant" });
  }, name);
  if (name !== "start") await expect(stop(page, name)).toHaveClass(/\bhere\b/);
}
const lastLit = (page) => page.evaluate(() => window.__forest.lit.at(-1)?.[0] ?? null);

test.describe("the homepage story", () => {
  test("reads without JavaScript: every stop has its heading, real figures and a way on, over the still picture", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    try {
      await page.goto("/");
      await expect(page.locator(".story-still img")).toHaveJSProperty("complete", true);
      await expect(page.locator(".stop h2, .stop h1")).toHaveText([
        "Your guide to Epping Forest.No Signal Necessary.", "Looking for a bit of nature?", "Looking for something to eat?",
        "Looking for a bit of history?", "20 minutes from London", "Woodford", "Loughton", "Meet the veteran trees", "Find a tree by its tag",
        "Track the longhorns live", /^Go for a walk\s+Beta$/, "What are you here for?", "Be one of the first in", "You’re on the waiting list", "No need to wait for the map",
      ]);
      await expect(stop(page, "nature").getByRole("link", { name: /veteran trees/ })).toHaveAttribute("href", "/nearby/trees/");
      await expect(stop(page, "filters").getByRole("link", { name: /Food/ })).toHaveAttribute("href", "/nearby/food/");
      await expect(stop(page, "woodford").getByRole("link", { name: "Go into Woodford" })).toHaveAttribute("href", "/places/woodford/");
      await expect(stop(page, "woodford").getByRole("link", { name: /Explore all \d+ towns/ })).toHaveAttribute("href", "/places/");
      // The tagged tree's record is all there, and in words for a screen reader.
      await expect(stop(page, "tag").locator("dd").first()).toBeVisible();
      await expect(stop(page, "tag")).toContainText("Tag 6664 is an English oak");
      await expect(stop(page, "walks").locator(".walk-badge").nth(1)).toBeVisible();
      await expect(page.locator(".story button.fact")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("on a device that cannot draw the forest, shows the still picture for its shape and colour scheme and fetches none of the 3D", async ({ page }) => {
    const requests = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const still = page.locator(".story-still img");
    const shape = await page.evaluate(() => (innerWidth / innerHeight <= 0.6 ? "phone" : innerWidth <= innerHeight ? "tall" : "wide"));
    await expect.poll(() => still.evaluate((img) => img.currentSrc)).toContain(`forest-${shape}-light.webp`);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => still.evaluate((img) => img.currentSrc)).toContain(`forest-${shape}-dark.webp`);
    expect(requests.filter((p) => /forest-3d\.js|assets\/home\/story\/.*\.json|api\/cows/.test(p))).toEqual([]);
    await expect(page.locator(".story canvas")).toHaveCount(0);
  });

  test("a device that will draw the forest waits on the flat land the opening begins from, and gets the standing forest back if it cannot", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    await page.route("**/assets/home/forest-3d.js", async (route) => { await held; await route.fulfill({ status: 404, body: "" }); });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const still = page.locator(".story-still img");
    await expect.poll(() => still.evaluate((img) => img.currentSrc)).toMatch(/\/land-(phone|tall|wide)-light\.webp$/);
    answer();
    await expect.poll(() => still.evaluate((img) => img.currentSrc)).toMatch(/\/forest-(phone|tall|wide)-light\.webp$/);
  });

  test("with reduced motion, a device that will draw the forest keeps the standing forest as its still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withForest(page);
    expect(await page.locator(".story-still img").evaluate((img) => img.currentSrc)).toContain("/forest-");
  });

  test("fetches the walk badges only once the walks are near", async ({ page }) => {
    const sheets = [];
    page.on("request", (request) => { if (request.url().includes("walk-badges.webp")) sheets.push(request.url()); });
    await page.goto("/", { waitUntil: "networkidle" });
    expect(sheets).toEqual([]);
    await stop(page, "walks").scrollIntoViewIfNeeded();
    await expect.poll(() => sheets.length).toBeGreaterThan(0);
  });

  test("shows the walk badges when the page's script does not load, without asking for one to be chosen", async ({ page }) => {
    await page.route("**/assets/home/story.js", (route) => route.abort());
    await page.goto("/");
    await expect(stop(page, "walks").locator(".walk-strip .walk-badge").first()).toHaveCSS("background-image", /walk-badges/);
    await expect(stop(page, "walks").locator(".walk-name")).toBeHidden();
  });

  test("leaves the still picture alone for a reader saving data", async ({ page }) => {
    await page.addInitScript(() => {
      window.__homeForest3dForce = true;
      Object.defineProperty(navigator, "connection", { value: { saveData: true } });
    });
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(requests.filter((url) => url.includes("forest-3d.js"))).toEqual([]);
    await expect(page.locator(".story-still")).toHaveCSS("opacity", "1");
  });

  for (const [why, script] of [["does not arrive", null], ["gives up", STAND_IN.replace("return true; },\n    look:", "setTimeout(() => host.onError(new Error(\"stopped\")), 50); return true; },\n    look:")]]) {
    test(`goes back to the still picture and plain cards when the forest ${why}`, async ({ page }) => {
      await page.addInitScript(() => { window.__homeForest3dForce = true; });
      await page.route("**/assets/home/forest-3d.js", (route) => (script ? route.fulfill({ contentType: "text/javascript", body: script }) : route.fulfill({ status: 404, body: "" })));
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      await expect(page.locator(".story")).not.toHaveClass(/\bis-live\b/);
      await expect(page.locator(".story canvas, .story button.fact")).toHaveCount(0);
      await expect(stop(page, "tag").locator(".typed")).toHaveText("6664");
      await stop(page, "food").getByRole("link", { name: "See food and drink on the map" }).click();
      await expect(page).toHaveURL(/\/nearby\/food\/$/);
    });
  }

  test("has no sideways scroll, gives every control a 44px target, and keeps its headings in order", async ({ page }) => {
    await page.goto("/");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
    }
    const small = await page.locator(".story").evaluate((story) => [...story.querySelectorAll(".cta-btn, a.fact, .more, .walk-strip button, input#email, .site-head a")]
      .filter((el) => el.getClientRects().length && Math.round(el.getBoundingClientRect().height) < 44).map((el) => el.textContent.trim() || el.id));
    expect(small).toEqual([]);
    const levels = await page.locator("main h1, main h2, main h3").evaluateAll((hs) => hs.filter((h) => h.getClientRects().length).map((h) => Number(h.tagName[1])));
    expect(levels[0]).toBe(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
  });

  test("a kind of tree tapped on the trees stop shows only that kind, and a second tap puts it away", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "trees");
    const oaks = stop(page, "trees").getByRole("button", { name: /oaks/ });
    await oaks.click();
    await expect(oaks).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => lastLit(page)).toBe("oak");
    await expect(page.locator("#storyStatus")).toHaveText("Showing oaks on the map");
    expect(await page.evaluate(() => window.__forest.lit.at(-1)[1])).toBeGreaterThan(10);
    await oaks.click();
    await expect(oaks).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => lastLit(page)).toBe(null);
  });

  test("a filter tapped on the last stop counts that kind and points the button at it", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    const card = stop(page, "filters");
    const food = card.getByRole("button", { name: /Food/ });
    const count = await food.locator("strong").textContent();
    await food.click();
    await expect(food).toHaveAttribute("aria-pressed", "true");
    await expect(card.locator(".lead")).toHaveText(`${count} places to eat, drink and shop`);
    await expect(card.getByRole("link", { name: "See food on the map" })).toHaveAttribute("href", "/nearby/food/");
    await expect(page.locator("#storyStatus")).toContainText("places to eat");
    await food.click();
    await expect(card.getByRole("link", { name: "Open the map" })).toHaveAttribute("href", "/nearby");
  });

  test("pointing at a town on the filters stop counts that town", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    await page.evaluate(() => window.__forest.host.onPoint("loughton"));
    await expect(stop(page, "filters").locator(".lead")).toHaveText(/^[\d,]+ places and features in Loughton$/);
  });

  test("a walk chosen by its badge is named with its length, in the fallback too, and announced only when chosen", async ({ page }) => {
    await page.goto("/");
    const card = stop(page, "walks");
    await card.scrollIntoViewIfNeeded();
    const badge = card.getByRole("button", { name: "Save the forest" });
    await badge.click();
    await expect(badge).toHaveAttribute("aria-pressed", "true");
    await expect(card.locator(".walk-name")).toHaveText("Save the forest3.1 km");
    await expect(page.locator("#storyStatus")).toContainText("Save the forest");
    await expect(card.locator("[aria-live]")).toHaveCount(0);
  });

  test("the walks take turns at their stop, wait while the reader is on the card, and say nothing", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await withForest(page);
    await scrollToStop(page, "walks");
    const name = stop(page, "walks").locator(".walk-name strong");
    await expect(name).toHaveText("Save the forest");
    await page.mouse.move(1, 1);
    await page.clock.runFor(5000);
    await expect(name).toHaveText("A royal hunting forest");
    await stop(page, "walks").locator(".stop-card").hover();
    await page.clock.runFor(12000);
    await expect(name).toHaveText("A royal hunting forest");
    await expect(page.locator("#storyStatus")).toHaveText("");
  });

  test("with reduced motion the walks do not take turns and no coin flies", async ({ page }) => {
    await page.clock.install();
    await withForest(page);
    await scrollToStop(page, "walks");
    await page.clock.runFor(12000);
    await expect(stop(page, "walks").locator(".walk-name")).toHaveText("Choose a badge to see its walk");
    await scrollToStop(page, "tag");
    await page.evaluate(() => scrollBy(0, innerHeight * 0.6));
    await expect(stop(page, "tag").locator(".said")).toHaveText("It’s there. 1 coin for you");
    await expect(page.locator(".story-coin")).toHaveCount(0);
  });

  test("the train stop names the next station, and the tag is typed in as the page is scrolled", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "train");
    await expect(stop(page, "train").locator(".next-stop")).toHaveText("Next stop: Snaresbrook");
    await scrollToStop(page, "tag");
    await page.evaluate(() => {
      const el = document.querySelector('.stop[data-stop="tag"]');
      scrollTo(0, el.getBoundingClientRect().top + scrollY);
    });
    await expect(stop(page, "tag").locator(".typed")).toHaveText("Tag number");
  });

  test("a button into the map fades the cards before it goes, and Back brings the page back as it was", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "food");
    const link = stop(page, "food").getByRole("link", { name: "See food and drink on the map" });
    const fading = page.waitForFunction(() => document.querySelector(".story.is-leaving"));
    await link.click();
    await fading;
    await expect(page).toHaveURL(/\/nearby\/food\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
    await expect(stop(page, "food").getByRole("link", { name: "See food and drink on the map" })).toBeVisible();
  });

  test("a modified click opens the map at once, leaving the story as it is", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "food");
    const opened = context.waitForEvent("page");
    await stop(page, "food").getByRole("link", { name: "See food and drink on the map" }).click({ modifiers: ["ControlOrMeta"] });
    await (await opened).close();
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
  });

  test("a change of colour scheme reaches the forest", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await withForest(page);
    const before = await page.evaluate(() => window.__forest.resized);
    await page.emulateMedia({ colorScheme: "dark" });
    // Reading the query's `matches` before the page has drawn would swallow its change event, so wait on the call first.
    await expect.poll(() => page.evaluate(() => window.__forest.resized)).toBeGreaterThan(before);
    expect(await page.evaluate(() => window.__forest.host.dark())).toBe(true);
  });

  /* ---------- the room there is: the cookie banner, sideways and small phones ---------- */
  const box = (locator) => locator.evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { left, top, right, bottom };
  });
  const banner = (page) => page.locator("#cookieConsentBanner");
  /* a first visit: the suite's own storage has the banner answered already */
  const firstVisit = async (page) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem("been")) localStorage.removeItem("ff-cookie-consent"); sessionStorage.setItem("been", "1"); });
    await withForest(page);
    await expect(banner(page)).toBeVisible();
  };
  const card = (page, name) => stop(page, name).locator(".stop-card, .hero-intro, .ending").first();
  /* where the page tells the forest to keep to, with the towns' name signs beside it, and how much of the signs it wants */
  const forestRoom = (page) => page.evaluate(() => {
    const { left, top, right, bottom } = window.__forest.host.insets();
    const stage = document.querySelector(".story-back").getBoundingClientRect();
    return { left, top, right: stage.width - right, bottom: stage.height - bottom, names: window.__forest.look.names };
  });
  const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
  /* a press at the middle of a stop's main button lands on it, and it is all on the screen */
  const reach = (page, name) => stop(page, name).locator(".cta-btn").first().evaluate((button) => {
    const { left, top, width, height, bottom } = button.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return top >= 0 && bottom <= innerHeight && !!hit && (hit === button || button.contains(hit));
  });

  for (const [width, height] of [[390, 844], [390, 664], [1280, 720]]) {
    test(`with the cookie banner showing at ${width}x${height}, every stop's button can be pressed, and the cards settle down once it is answered`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await firstVisit(page);
      const asked = await box(banner(page));
      expect((await box(page.locator(".cue"))).bottom, "Scroll to explore").toBeLessThanOrEqual(asked.top);
      for (const name of STOPS) {
        await scrollToStop(page, name);
        await expect.poll(() => reach(page, name), { message: name, timeout: 5000 }).toBe(true);
        if (name === "start" || name === "news") continue;
        expect((await box(card(page, name))).bottom, name).toBeLessThanOrEqual(asked.top);
        expect((await forestRoom(page)).bottom, `the forest at ${name}`).toBeLessThanOrEqual(asked.top);
      }
      await scrollToStop(page, "trees");
      const before = { card: await box(card(page, "trees")), stop: await box(stop(page, "trees")), forest: await forestRoom(page) };
      await banner(page).getByRole("button", { name: "Decline" }).click();
      await expect.poll(async () => (await box(card(page, "trees"))).bottom).toBeGreaterThan(before.card.bottom);
      await expect.poll(async () => (await forestRoom(page)).bottom).toBeGreaterThan(before.forest.bottom);
      expect(await box(stop(page, "trees")), "the page itself stays where it is").toEqual(before.stop);
      expect(await reach(page, "trees")).toBe(true);
    });
  }

  for (const [width, height] of [[844, 390], [932, 430], [1024, 500]]) {
    test(`on a phone held sideways at ${width}x${height}, the words and each card stand beside the forest`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      for (const name of ["start", "nature", "food", "train", "tag", "walks"]) {
        await scrollToStop(page, name);
        const words = await box(card(page, name));
        expect(words.top, `${name}, from the top`).toBeGreaterThanOrEqual(0);
        expect(words.bottom, `${name}, to the foot`).toBeLessThanOrEqual(height);
        expect(words.right, `${name}, beside the forest`).toBeLessThan(width / 2);
        expect(apart(words, await forestRoom(page)), `${name} and the forest's names`).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  test("without 3D too, the still forest stands beside the words and the cards, and never under them", async ({ page }) => {
    await page.goto("/");
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [844, 390], [640, 360]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      const still = await box(page.locator(".story-still"));
      for (const words of [await box(card(page, "start")), await box(card(page, "nature")), await box(page.locator(".cue"))]) {
        expect(words.right, `${width}x${height}`).toBeLessThanOrEqual(still.left + (still.right - still.left) * 0.15);
      }
    }
  });

  test("a card too tall for the screen scrolls past whole, its heading first and its button last", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
    await withForest(page);
    const trees = card(page, "trees");
    const seen = { heading: false, button: false };
    const top = await trees.evaluate((el) => el.getBoundingClientRect().top + scrollY);
    for (let y = top - 340; y < top + 460; y += 40) {
      await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), y);
      const [at, heading] = [await box(trees), await box(trees.locator("h2"))];
      seen.heading ||= heading.top >= 0 && heading.bottom <= 360;
      seen.button ||= await reach(page, "trees");
      expect(Math.abs(at.top - (top - y)), "it moves with the page").toBeLessThan(2);
    }
    expect(seen).toEqual({ heading: true, button: true });
  });

  for (const [width, height] of [[360, 640], [375, 667], [320, 568]]) {
    test(`on a small phone at ${width}x${height}, the opening words stay clear of the forest's name signs`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await firstVisit(page);
      for (const answered of [false, true]) {
        if (answered) await banner(page).getByRole("button", { name: "Decline" }).click();
        const words = await box(card(page, "start"));
        await expect.poll(async () => apart(words, await forestRoom(page)), `banner answered: ${answered}`).toBe(true);
        const room = await forestRoom(page);
        /* where there is too little room for twelve signs, the forest stands there without them */
        if (room.bottom - room.top < 240) expect(room.names).toBe(0);
        expect(words.right).toBeLessThanOrEqual(width);
      }
    });
  }

  test("with large text nothing is cut off at the sides, and every button can still be reached", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await firstVisit(page);
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    /* each word and figure is inside its own cell, and on the screen */
    const cut = await page.locator(".story, .site-head").evaluateAll((parts) => parts.flatMap((part) => [...part.querySelectorAll(".fact strong, .fact span, dt, dd, .site-head a, h1, h2, .cta-btn, .rail-line li")])
      .filter((el) => el.getClientRects().length && !el.closest(".visually-hidden"))
      .filter((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const words = range.getBoundingClientRect();
        const cell = (el.closest("li, dl > div, .stop-card") || document.body).getBoundingClientRect();
        return words.left < cell.left - 1 || words.right > Math.min(cell.right, innerWidth) + 1;
      }).map((el) => el.textContent.trim()));
    expect(cut).toEqual([]);
    for (const name of STOPS) {
      await stop(page, name).locator(".cta-btn").first().focus();
      await expect.poll(() => reach(page, name), { message: name, timeout: 5000 }).toBe(true);
      const { left, right } = await box(card(page, name));
      expect(left >= 0 && right <= 390, name).toBe(true);
    }
  });

  // The stops as a device without 3D shows them.
  const shot = async (page, name, file) => {
    await page.goto("/");
    await scrollFallback(page, name);
    await expect.poll(() => page.evaluate((name) => [...document.querySelectorAll(`.story-still img, .stop[data-stop="${name}"] img`)]
      .filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0), name)).toBe(true);
    await expect(page).toHaveScreenshot(file, { caret: "hide" });
  };
  async function scrollFallback(page, name) {
    await page.evaluate((name) => {
      const el = document.querySelector(`.stop[data-stop="${name}"]`);
      scrollTo({ top: name === "start" ? 0 : el.getBoundingClientRect().top + scrollY, behavior: "instant" });
    }, name);
    await expect(stop(page, name)).toHaveClass(/\bseen\b/);
  }
  for (const name of STOPS) {
    test(`snapshot: homepage story, ${name} stop`, async ({ page }) => {
      await shot(page, name, `homepage-story-${name}.png`);
    });
  }
  for (const name of ["start", "trees", "tag", "news"]) {
    test(`snapshot: homepage story, ${name} stop, dark colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await shot(page, name, `homepage-story-${name}-dark.png`);
    });
  }
  // The short screen of a phone held sideways, and a card with the forest up (a plain sky here) on a first visit.
  for (const name of ["start", "nature"]) {
    test(`snapshot: homepage story, ${name} stop on a phone held sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await shot(page, name, `homepage-story-${name}-sideways.png`);
    });
  }
  test("snapshot: homepage story, the trees card held above the cookie banner", async ({ page }) => {
    await firstVisit(page);
    await scrollToStop(page, "trees");
    await expect.poll(() => reach(page, "trees")).toBe(true);
    await expect.poll(() => stop(page, "trees").locator("img").evaluateAll((all) => all.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(page).toHaveScreenshot("homepage-story-trees-first-visit.png", { caret: "hide" });
  });
});
