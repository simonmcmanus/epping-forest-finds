/**
 * The homepage's scroll story (spec/spec-marketing.md §5): cards that read over a still picture of the forest, and what
 * they do once the 3D forest is up. The forest itself is a stand-in here (a GPU is not to be had), so these cover what
 * the page asks of it and shows; the engine has its own tests.
 */
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const WALKS = require("../../assets/home/story/walks.json");
const TOWNS = require("../../assets/home/story/towns.json").towns;
const { readReleaseVersion } = require("../../scripts/release-version");
const { picturesIn, waitForFrames } = require("./helpers");

/* where the land is in each still picture, as the script that draws them wrote it down (without the towns' own pictures, which are kept in another file) */
const STILLS = new Function("PLACES_TOWN_STILLS", `${/const PLACES_MAP_STILLS = [\s\S]*?\n};/.exec(fs.readFileSync(path.join(__dirname, "..", "..", "js", "places-map.js"), "utf8"))[0]} return PLACES_MAP_STILLS;`)({});
const STOPS = ["start", "nature", "food", "history", "train", "woodford", "loughton", "trees", "tag", "cows", "walks", "filters", "news"];
const stop = (page, name) => page.locator(`.stop[data-stop="${name}"]`);
/* with the forest up some stops share a card, and each has a tab there */
const TABS = { nature: "Nature", food: "Food", history: "History", woodford: "Woodford", loughton: "Loughton" };
const tab = (page, name) => page.locator(".turn-tabs").getByRole("button", { name: TABS[name], exact: true });

// A forest that records what it is asked (`lit`: which kinds, and how many places their signs count), and whose train is at the station that the look has got to. `window.__forest.options.fail` makes it give up after opening.
const STAND_IN = `
window.HomeForest3d = { create: async (host) => {
  const log = (window.__forest = { host, far: 0, looks: 0, lit: [], names: [], pointed: null, walked: 0, ways: null, way: null, strolled: [], reads: [], secs: null, streets: [], resized: 0, destroyed: false, look: null });
  return {
    prepare: async () => true,
    open: async (how) => { Object.assign(log, { how, first: log.look }); host.stage.append(document.createElement("canvas")); return true; },
    look: (look) => {
      log.look = look;
      log.looks++;
      log.names.push(look.names);
      const [[a, k]] = look.mix;
      return a.rail ? ["Leytonstone", "Snaresbrook", "South Woodford", "Woodford"][Math.floor(k * 3)] : null;
    },
    light: (key, points) => log.lit.push([key, points.reduce((all, [, , n]) => all + n, 0)]),
    walks: (list) => { list.forEach((w) => { w.shown = w.line.length > 0; w.near = false; }); log.walked++; },
    stroll: (i, how) => { log.strolled.push(i); log.reads.push(!!how?.reads); return log.secs; },
    ways: (list) => { log.ways = list; }, way: () => log.way, far: () => log.far,
    tag: () => null, streets: (slugs) => log.streets.push(...slugs), point: (slug) => { log.pointed = slug; },
    resize: () => log.resized++,
    destroy: () => { log.destroyed = true; },
  };
} };`;

async function withForest(page, script = STAND_IN, cows = (route) => route.abort()) {
  /* the question where the reader is has been answered, but for the tests that are about it */
  await page.addInitScript(() => {
    window.__homeForest3dForce = true;
    if (!window.__unasked && !localStorage.getItem("ff-location-v1")) localStorage.setItem("ff-location-v1", "declined");
  });
  await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: script }));
  await page.route("**/api/cows**", cows);
  await page.goto("/");
  await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
}
/* The page is scrolled to `top`, and has heard of it */
const scrollPage = (page, top) => page.evaluate(async (top) => {
  const was = scrollY;
  const heard = new Promise((done) => addEventListener("scroll", done, { once: true }));
  scrollTo({ top, behavior: "instant" });
  if (scrollY !== was) await heard;
}, top);
/* to where the stop's card waits in view, and no further. A clock that stands is wound on by `ms`, for the page to answer */
async function scrollToBeat(page, name, ms = 0) {
  await scrollPage(page, await page.evaluate((name) => {
    const top = document.querySelector(`.stop[data-stop="${name}"]`).closest(".story-stops > *").getBoundingClientRect().top + scrollY;
    return name === "start" ? 0 : name === "news" ? top : top + 2;
  }, name));
  if (ms) await page.clock.runFor(ms);
  await expect(page.locator(`.story-stops > .here[data-stop="${name}"], .story-stops > .here [data-stop="${name}"]`)).toHaveCount(1);
}
/* and with its tab pressed, where another stop on that card may have its turn */
async function scrollToStop(page, name) {
  await scrollToBeat(page, name);
  if (TABS[name]) await tab(page, name).click();
  await expect(stop(page, name)).toHaveClass(/\bhere\b/);
}
const lastLit = (page) => page.evaluate(() => window.__forest.lit.at(-1)?.[0] ?? null);
/* to the second of the two screens that Woodford and Loughton share, or back to the first of them */
async function scrollToHalf(page, second) {
  await scrollPage(page, await page.evaluate((second) => document.querySelector("[data-each]").getBoundingClientRect().top + scrollY + (second ? innerHeight : 2), second));
}
/* on the way to a stop: the top of its beat has come up to this `share` of the screen's height */
const scrollNear = async (page, name, share) => scrollPage(page, await page.evaluate(([name, share]) => document.querySelector(`.stop[data-stop="${name}"]`).closest(".story-stops > *").getBoundingClientRect().top + scrollY - innerHeight * share, [name, share]));
/* what the camera is at, or null while it is on its way */
const lookedAt = (page) => page.evaluate(() => {
  const [a, b, t] = window.__forest.look.mix;
  return t < 0.02 ? a[0] : t > 0.98 ? b[0] : null;
});
/* whether there is something to point with, which this suite's phone has not */
const hasMouse = (page) => page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches);
/* with motion, and a clock that can be wound on */
async function withMotion(page, script) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await withForest(page, script);
  /* the forest has the still picture's place, and what the reader does from here on sets the journey going */
  await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
}
/* from here on no time goes by but what a test winds on */
const pause = async (page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
/* the walks card: the walk on tile `n`, the badge of another, the stops of the walk that is on, and which walk the map draws */
const walkTile = (page, n) => stop(page, "walks").locator(".walk-tiles").getByRole("button").nth(n);
const walkBadge = (page, n) => stop(page, "walks").locator(`[data-walk="${WALKS[n].id}"]`).getByRole("button");
/* a round has the stop that it comes back to only once */
/* what a walk earns, as the page writes it, with the words for a screen reader */
const paysOf = ({ trees = [] }) => (trees.length ? `+${trees.length}${trees.length === 1 ? "1 coin" : `${trees.length} coins`} to win` : "");
const ASKS = ["More history? Why not try Turpin's trail?", "Or how about a scenic pub crawl?"];
const stopsOf = ({ stops }) => stops.map((s) => s[2]).filter((name, i, all) => all.indexOf(name) === i);
const walkStops = (page) => stop(page, "walks").locator(".walk-ways > .here .stop-name");
const comesTo = (page, n, at, been) => page.evaluate((call) => window.__forest.host.onStop(...call), [n, at, been]);
/* the title that is seen on the walks card, and the heading that a screen reader has for it */
const walkTitle = (page) => stop(page, "walks").locator("#stop-walks").evaluate((h2) => [...h2.children].filter((el) => el.offsetWidth > 1).map((el) => el.textContent).join(" "));
const walkHeading = (page) => stop(page, "walks").getByRole("heading", { level: 2, name: "Go for a walk Beta", exact: true });
const drawnWalk = (page) => page.evaluate(() => window.__forest.strolled.at(-1) ?? -1);
/* the journey's buttons, one set for all the stops: the one in the middle stops all that moves by itself, or sets it going */
const pilot = (page) => page.getByRole("group", { name: "The journey" });
const stopTurns = (page) => pilot(page).getByRole("button", { name: "Pause", exact: true });
const startTurns = (page) => pilot(page).getByRole("button", { name: "Play", exact: true });
/* the opening has a button of its own, that sets the journey going */
const openingPlay = (page) => stop(page, "start").getByRole("button", { name: "Play", exact: true });
/* and one that stops what moves in the forest there */
const stopMoving = (page) => pilot(page).getByRole("button", { name: "Pause movement", exact: true });
const startMoving = (page) => pilot(page).getByRole("button", { name: "Play movement", exact: true });
const GOES_ON = "This page moves on by itself. Use the Pause button to stop it.";
const nextStop = (page) => pilot(page).getByRole("button", { name: "Next stop", exact: true });
const previousStop = (page) => pilot(page).getByRole("button", { name: "Previous stop", exact: true });
/* The journey is held at this stop, however slow the machine is to press something there. With reduced motion it never goes on */
async function staysHere(page) {
  if (await page.evaluate(() => !matchMedia("(prefers-reduced-motion: reduce)").matches)) await stopTurns(page).click();
}
/* tall enough for the row of the other walks */
const TALL = { width: 390, height: 844 };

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
        "Want to find the cows?", /^Go for a walk\s+Beta$/, "What are you here for?", "Be one of the first in", "You’re on the waiting list", "No need to wait for the map",
      ]);
      await expect(stop(page, "nature").getByRole("link", { name: /veteran trees/ })).toHaveAttribute("href", "/nearby/trees/");
      await expect(stop(page, "filters").getByRole("link", { name: /Food/ })).toHaveAttribute("href", "/nearby/food/");
      await expect(stop(page, "woodford").getByRole("link", { name: "Go into Woodford" })).toHaveAttribute("href", "/places/woodford/");
      await expect(stop(page, "woodford").getByRole("link", { name: /Explore all \d+ towns/ })).toHaveAttribute("href", "/places/");
      // The tagged tree's record is all there, and in words for a screen reader.
      await expect(stop(page, "tag").locator("dd").first()).toBeVisible();
      await expect(stop(page, "tag")).toContainText("Tag 6664 is an English oak");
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

  /* holds back every request for `what` until the function that comes back is called */
  async function holdBack(page, what, answer = (route) => route.continue()) {
    let letGo;
    const held = new Promise((resolve) => { letGo = resolve; });
    await page.route(what, async (route) => { await held; await answer(route); });
    return letGo;
  }
  /* the still picture is there: which it is, and that it has come up whole */
  const standing = (page) => page.locator(".story-still img").evaluate((img) => {
    const { opacity, transform, visibility } = getComputedStyle(img);
    return `${img.naturalWidth > 0} ${/\/(forest-\w+)-light\.webp$/.exec(img.currentSrc)?.[1].split("-")[0]} ${opacity} ${/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(transform)} ${visibility}`;
  });
  const WHOLE = "true forest 1 true visible";

  for (const reducedMotion of ["no-preference", "reduce"]) {
    test(`the whole forest stands in the still picture while the 3D is on its way, and after it has failed to come (motion: ${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion, colorScheme: "light" });
      await page.addInitScript(() => { window.__homeForest3dForce = true; });
      const flat = [];
      page.on("request", (request) => { if (request.url().includes("/still/land-")) flat.push(request.url()); });
      const fail = await holdBack(page, "**/assets/home/forest-3d.js", (route) => route.fulfill({ status: 404, body: "" }));
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect.poll(() => standing(page)).toBe(WHOLE);
      fail();
      await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
      expect(await standing(page)).toBe(WHOLE);
      expect(flat, "the flat land from before the towns grow").toEqual([]);
    });
  }

  test("the still picture is there without JavaScript too, and grows up as it arrives", async ({ browser, baseURL }) => {
    for (const javaScriptEnabled of [true, false]) {
      const context = await browser.newContext({ javaScriptEnabled, baseURL, reducedMotion: "no-preference", colorScheme: "light" });
      const page = await context.newPage();
      try {
        const arrive = await holdBack(page, "**/still/**");
        await page.goto("/", { waitUntil: "commit" });
        await expect(page.locator(".hero-intro h1")).toBeVisible();
        if (javaScriptEnabled) await expect(page.locator(".story-still img"), "nothing of it is shown before it is there").toHaveCSS("opacity", "0");
        arrive();
        await expect(page.locator(".story-still img")).toHaveCSS("opacity", "1");
        await expect(page.locator(".story-still img")).toHaveCSS("transform", /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
      } finally {
        await context.close();
      }
    }
  });

  test("the still picture stands in its room in a browser that does not know the translate property too", async ({ page }) => {
    await page.route("**/assets/home/story.css", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/(?<![\w-])translate:/g, "unknown:") });
    });
    await page.goto("/");
    await expect.poll(() => page.locator(".story-still img").evaluate((img) => img.naturalWidth > 0 && getComputedStyle(img).opacity)).toBe("1");
    const [land, room] = [await landIn(page), await box(page.locator(".story-still"))];
    for (const [near, far] of [["left", "right"], ["top", "bottom"]]) {
      expect(land[near], near).toBeGreaterThan(room[near] - 10);
      expect(land[far], far).toBeLessThan(room[far] + 10);
    }
  });

  test("the 3D is asked for at once, and has the still picture's place while the page is still loading", async ({ page }) => {
    /* a picture that never comes, so the page never finishes loading */
    await holdBack(page, "**/map-icons/oak.png");
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    expect(await page.evaluate(() => document.readyState)).toBe("interactive");
    await expect(page.locator(".story-still")).toHaveCSS("visibility", "hidden");
  });

  test("the opening waits for none of the later stops' lists, and their signs and figures come as soon as those do", async ({ page }) => {
    const come = await holdBack(page, "**/assets/home/story/*.json");
    await withForest(page);
    await scrollToStop(page, "nature");
    await scrollToStop(page, "filters");
    await page.evaluate(() => window.__forest.host.onPoint("loughton"));
    const card = stop(page, "filters");
    await expect(card.locator(".lead")).toHaveText(/^[\d,]+ places and features$/);
    await card.getByRole("button", { name: /Food/ }).click();
    expect(await lastLit(page), "no sign without its list").toBe(null);
    come();
    await expect.poll(() => lastLit(page)).toBe("food");
    await expect(card.locator(".lead")).toHaveText(/ in Loughton$/);
  });

  test("a list that did not come leaves the forest up, and is asked for again when it is next wanted", async ({ page }) => {
    let tries = 0;
    await page.route("**/assets/home/story/grid.json", (route) => (++tries === 1 ? route.fulfill({ status: 503, body: "" }) : route.continue()));
    await withForest(page);
    await expect.poll(() => tries).toBe(1);
    await scrollToStop(page, "food");
    await expect.poll(() => lastLit(page)).toBe("food");
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
  });

  test("walks that did not come at the start are asked for as the reader comes to them, and drawn", async ({ page }) => {
    let tries = 0;
    await page.route("**/assets/home/story/walks.json", (route) => (++tries === 1 ? route.fulfill({ status: 503, body: "" }) : route.continue()));
    await withForest(page);
    await expect.poll(() => tries).toBe(1);
    await atRest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await walkTile(page, 1).click();
    await expect.poll(() => drawnWalk(page)).toBe(1);
    expect(tries).toBe(2);
  });

  test("the streets of the towns to come are not asked for in the opening, only once the reader goes on", async ({ page }) => {
    await withMotion(page);
    await page.clock.runFor(5000);
    expect(await page.evaluate(() => window.__forest.streets)).toEqual([]);
    await scrollToBeat(page, "nature");
    await page.clock.runFor(1000);
    expect(await page.evaluate(() => window.__forest.streets)).toContain("woodford");
  });

  test("the forest has the longhorns where the feed last had them, and leaves out a collar with no place", async ({ page }) => {
    const collars = [{ serialNo: 12, position: { coordinates: [0.05, 51.65] } }, { serialNo: 13, position: null }, { position: { coordinates: ["0.06", "51.66"] } }];
    await withForest(page, STAND_IN, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars }) }));
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows())).toEqual([{ lon: 0.05, lat: 51.65, serial: 12 }, { lon: 0.06, lat: 51.66, serial: 3 }]);
  });

  test("the forest hears when the story has gone from the screen, and looks round again a little before it is back", async ({ page }) => {
    await withForest(page);
    const unseen = () => page.evaluate(() => window.__forest.host.unseen());
    expect(await unseen()).toBe(false);
    await scrollPage(page, await page.evaluate(() => document.documentElement.scrollHeight));
    await expect.poll(unseen).toBe(true);
    const before = await page.evaluate(() => window.__forest.resized);
    await scrollPage(page, await page.evaluate(() => document.querySelector(".story").getBoundingClientRect().bottom + scrollY + innerHeight * 0.2));
    await expect.poll(unseen).toBe(false);
    expect(await page.evaluate(() => window.__forest.resized)).toBeGreaterThan(before);
  });

  for (const [width, height] of [[390, 664], [360, 640], [768, 1024], [1404, 749], [1710, 980]]) {
    test(`at ${width}x${height} the 3D begins with the land just where the still picture has it`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width, height });
      await withForest(page);
      const was = await landIn(page, Number(await hasMouse(page)));
      /* the engine fits the land into this much of what is clear, in the middle of that and `aside` of it to the right, 8px inside its edges */
      const is = await page.evaluate(() => {
        const [[{ share: [wide, high, aside] }, , { left, top, right, bottom }]] = window.__forest.first.mix;
        const { width, height } = document.querySelector(".story-back").getBoundingClientRect();
        const [w, h] = [width - left - right - 16, height - top - bottom - 16];
        const [x, y] = [left + 8 + w * (0.5 + aside), top + 8 + h / 2];
        return { left: x - (w * wide) / 2, right: x + (w * wide) / 2, top: y - (h * high) / 2, bottom: y + (h * high) / 2 };
      });
      for (const side of ["left", "top", "right", "bottom"]) expect(Math.abs(is[side] - was[side]), side).toBeLessThan(1);
    });
  }

  for (const [who, reducedMotion, on, wakes] of [["wakes for a reader who is in the opening", "no-preference", null, true], ["does not wake for one who has scrolled on", "no-preference", "train", false], ["does not wake with reduced motion", "reduce", null, false]]) {
    test(`the forest ${who}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.addInitScript(() => { window.__homeForest3dForce = true; });
      const come = await holdBack(page, "**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
      await page.route("**/api/cows**", (route) => route.abort());
      await page.goto("/", { waitUntil: "domcontentloaded" });
      if (on) await scrollToBeat(page, on);
      come();
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
      expect(await page.evaluate(() => window.__forest.how.wakes)).toBe(wakes);
      if (on) await expect.poll(() => lookedAt(page), "and is taken to where they are").toMatchObject({ rail: "main" });
    });
  }

  test("fetches the walk badges only once the walks are near", async ({ page }) => {
    const sheets = [];
    page.on("request", (request) => { if (request.url().includes("walk-badges.webp")) sheets.push(request.url()); });
    await page.goto("/", { waitUntil: "networkidle" });
    expect(sheets).toEqual([]);
    await stop(page, "walks").scrollIntoViewIfNeeded();
    await expect.poll(() => sheets.length).toBeGreaterThan(0);
  });

  for (const [why, off] of [["without JavaScript", true], ["when the page's script does not load", false]]) {
    test(`the walks card ${why} has its two walks with their names and lengths, and no control that does nothing`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: !off, baseURL, viewport: TALL });
      const page = await context.newPage();
      try {
        await page.route("**/assets/home/story.js", (route) => route.abort());
        await page.goto("/");
        const card = stop(page, "walks");
        await expect(card.locator(".walk-tiles li")).toHaveText(WALKS.slice(0, 2).map((w) => `${w.name} ${w.km.toFixed(1)} km ${paysOf(w)}`));
        await expect(card.locator(".walk-tiles .walk-badge").first()).toHaveCSS("background-image", /walk-badges/);
        await expect(card.getByRole("button")).toHaveCount(0);
        await expect(card.getByRole("toolbar")).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }

  for (const [who, off] of [
    ["for a reader saving data", () => { window.__homeForest3dForce = true; Object.defineProperty(navigator, "connection", { value: { saveData: true } }); }],
    ["on a device without WebGL 2", () => { const { getContext } = HTMLCanvasElement.prototype; HTMLCanvasElement.prototype.getContext = function (kind, ...more) { return kind === "webgl2" ? null : getContext.call(this, kind, ...more); }; }],
  ]) {
    test(`leaves the still picture alone ${who}, and asks for nothing of the 3D`, async ({ page }) => {
      await page.addInitScript(off);
      await page.emulateMedia({ colorScheme: "light" });
      const requests = [];
      page.on("request", (request) => requests.push(new URL(request.url()).pathname));
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      expect(requests.filter((p) => /forest-3d\.js|home\/story\/.*\.json|api\/cows|places-map\/(?!still\/)/.test(p))).toEqual([]);
      expect(await standing(page)).toBe(WHOLE);
    });
  }

  for (const [why, script] of [["does not arrive", null], ["gives up", STAND_IN.replace("return true; },\n    look:", "setTimeout(() => host.onError(new Error(\"stopped\")), 50); return true; },\n    look:")]]) {
    test(`goes back to the still picture and plain cards when the forest ${why}`, async ({ page }) => {
      await page.addInitScript(() => { window.__homeForest3dForce = true; });
      await page.route("**/assets/home/forest-3d.js", (route) => (script ? route.fulfill({ contentType: "text/javascript", body: script }) : route.fulfill({ status: 404, body: "" })));
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      await expect(page.locator(".story")).not.toHaveClass(/\bis-live\b/);
      await expect(page.locator(".story canvas, .story button.fact:not(.walk-tiles *)")).toHaveCount(0);
      await expect(stop(page, "tag").locator(".typed")).toHaveText("6664");
      /* no card, picture or bar waits for a forest that is not coming, whether it is above the reader or still to come */
      const heldBack = () => page.locator(".story-stops > * > *, .stand, .bar b").evaluateAll((all) => all.filter((el) => {
        const { opacity, transform } = getComputedStyle(el);
        return opacity !== "1" || (el.matches(".stand, .bar b") && transform !== "none");
      }).map((el) => el.className || el.parentElement.className));
      for (const name of ["start", "trees", "filters"]) {
        await scrollToBeat(page, name);
        await expect.poll(heldBack, name).toEqual([]);
      }
      await tab(page, "food").click();
      await expect(stop(page, "food")).toHaveCSS("opacity", "1");
      await stop(page, "food").getByRole("link", { name: "See food and drink on the map" }).click();
      await expect(page).toHaveURL(/\/nearby\/food\/$/);
    });
  }

  test("has no sideways scroll, gives every control a 44px target, and keeps its headings in order", async ({ page }) => {
    await page.goto("/");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
      const small = await page.evaluate(() => [...document.querySelectorAll(".site-head a, .story :is(.cta-btn, a.fact, .more, .perks a, .walk-tiles button, .walk-more button, .knob, input#email)")]
        .filter((el) => el.getClientRects().length && Math.round(el.getBoundingClientRect().height) < 44).map((el) => el.textContent.trim() || el.id));
      expect(small, `${width}px`).toEqual([]);
    }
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

  test("what is pressed on a card that is still coming up is for its own stop, to which the page goes", async ({ page }) => {
    await page.setViewportSize({ width: 1404, height: 749 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    for (const [name, before, first] of [["food", "start", "nature"], ["loughton", "train", "woodford"]]) {
      await scrollNear(page, first, 0.6);
      await expectOn(page, before);
      await tab(page, name).click();
      await expectOn(page, name);
      await pageRests(page);
      await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
      await expect(stop(page, name).locator("h2")).toBeInViewport({ ratio: 1 });
    }
    await scrollNear(page, "trees", 0.6);
    await expectOn(page, "loughton");
    const oaks = stop(page, "trees").getByRole("button", { name: /oaks/ });
    await oaks.click();
    await expectOn(page, "trees");
    await expect(oaks).toHaveAttribute("aria-pressed", "true");
    expect(await lastLit(page)).toBe("oak");
    await expect(page.locator("#storyStatus")).toHaveText("Showing oaks on the map");
    await scrollNear(page, "filters", 0.6);
    await expectOn(page, "walks");
    await stop(page, "filters").getByRole("combobox").selectOption("Loughton");
    await expectOn(page, "filters");
    await expect(stop(page, "filters").locator(".lead")).toContainText("in Loughton");
    await expect(stop(page, "filters").getByRole("combobox")).toHaveValue("loughton");
  });

  test("the boxes of figures look the same whether their tiles can be pressed or not, and only the one that is pressed has a tint and a line along its foot", async ({ page }) => {
    await withForest(page);
    /* the tint of a tile, and whether anything is drawn along its foot */
    const look = (tile) => tile.evaluate((el) => {
      const { content, transform, opacity } = getComputedStyle(el, "::after");
      const line = !/^(none|normal)$/.test(content) && opacity !== "0" && !transform.startsWith("matrix(0,");
      return { tint: getComputedStyle(el).backgroundColor, foot: line || getComputedStyle(el).boxShadow !== "none" };
    });
    const plain = await look(stop(page, "woodford").locator(".fact").first());
    expect(plain.foot).toBe(false);
    for (const [name, tile] of [["nature", /ponds and streams/], ["trees", /oaks/], ["filters", /Food/]]) {
      await scrollToStop(page, name);
      const button = stop(page, name).getByRole("button", { name: tile });
      await expect.poll(() => look(button), name).toEqual(plain);
      await button.click();
      await page.mouse.move(1, 1);
      await expect.poll(async () => (await look(button)).foot, name).toBe(true);
      expect((await look(button)).tint, name).not.toBe(plain.tint);
    }
    /* the walks' tiles have a line of their own, which fills as the time of the one that is on runs */
    await expect(walkTile(page, 1)).toHaveCSS("box-shadow", /inset/);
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

  test("on the filters stop the figures of each town come from a list too, by keyboard or finger, and the list knows what a mouse points at", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    const filters = stop(page, "filters");
    const list = filters.getByRole("combobox", { name: "Figures for" });
    const lead = filters.locator(".lead");
    const whole = await lead.textContent();
    await expect(list.getByRole("option")).toHaveCount(13);
    expect((await list.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await list.selectOption("Loughton");
    await expect(lead).toHaveText(/^[\d,]+ places and features in Loughton$/);
    await expect(page.locator("#storyStatus")).toHaveText(/^[\d,]+ places and features in Loughton$/);
    expect(await page.evaluate(() => window.__forest.pointed)).toBe("loughton");
    const food = filters.getByRole("button", { name: /Food/ });
    await food.click();
    await expect(lead).toHaveText(`${await food.locator("strong").textContent()} places to eat, drink and shop in Loughton`);
    await food.click();
    await page.evaluate(() => window.__forest.host.onPoint("epping"));
    await expect(list).toHaveValue("epping");
    await list.selectOption("The whole forest");
    await expect(lead).toHaveText(whole);
    /* a town is let go as the reader goes on */
    await list.selectOption("Epping");
    await scrollToBeat(page, "walks");
    await scrollToBeat(page, "filters");
    await expect(list).toHaveValue("");
    await expect(lead).toHaveText(whole);
  });

  /* the sentence of the filters stop for a town: its figures, and the trees that only its own page has besides */
  const townWords = (slug, nature = false) => {
    const { name, total, groups, ordinary = 0, protected: kept = 0 } = TOWNS[slug];
    const n = nature ? groups.nature : total;
    const what = !nature ? "places and features" : n === 1 ? "veteran tree, pond or stream" : "veteran trees, ponds and streams";
    const more = ordinary + kept ? `, and ${(ordinary + kept).toLocaleString("en-GB")} ${kept ? "street, park and protected" : "street and park"} trees` : "";
    return `${n.toLocaleString("en-GB")} ${what} in ${name}${more}`;
  };
  test("the filters stop says how many street, park and protected trees a town has besides, which the page its button opens counts too", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    const filters = stop(page, "filters");
    const list = filters.getByRole("combobox", { name: "Figures for" });
    const lead = filters.locator(".lead");
    const heard = page.locator("#storyStatus");
    expect(townWords("woodford")).toMatch(/^\d+ places and features in Woodford, and [\d,]+ street and park trees$/);
    expect(townWords("chingford", true)).toMatch(/^\d+ veteran trees, ponds and streams in Chingford, and [\d,]+ street, park and protected trees$/);
    expect(townWords("epping")).toMatch(/^\d+ places and features in Epping$/);
    for (const slug of Object.keys(TOWNS)) {
      await list.selectOption(slug);
      await expect(lead).toHaveText(townWords(slug));
      await expect(heard).toHaveText(townWords(slug));
    }
    await filters.getByRole("button", { name: /Nature/ }).click();
    for (const slug of Object.keys(TOWNS)) {
      await list.selectOption(slug);
      await expect(lead).toHaveText(townWords(slug, true));
      await expect(heard).toHaveText(townWords(slug, true));
    }
    /* they are no part of any other kind, nor of the whole forest's figures */
    await list.selectOption("woodford");
    await filters.getByRole("button", { name: /Food/ }).click();
    await expect(lead).toHaveText(`${TOWNS.woodford.groups.food} places to eat, drink and shop in Woodford`);
    await filters.getByRole("button", { name: /Nature/ }).click();
    await list.selectOption("");
    await expect(lead).toHaveText(/^[\d,]+ veteran trees, ponds and streams$/);
  });

  for (const [width, height] of [[390, 664], [390, 844], [1404, 749]]) {
    test(`at ${width}x${height} the figures of a town take two lines at most, and nothing else on the filters card moves by more than one from town to town`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "filters");
      const filters = stop(page, "filters");
      const seen = [];
      for (const kind of [null, /Nature/]) {
        if (kind) await filters.getByRole("button", { name: kind }).click();
        for (const slug of ["", ...Object.keys(TOWNS)]) {
          await filters.getByRole("combobox").selectOption(slug);
          seen.push({ slug, ...await filters.locator(".stop-card").evaluate((card) => {
            const lead = card.querySelector(".lead");
            const line = parseFloat(getComputedStyle(lead).lineHeight);
            return { line, lines: Math.round(lead.offsetHeight / line), high: card.offsetHeight, parts: [...card.children].filter((el) => el !== lead).map((el) => el.offsetHeight).join() };
          }) });
        }
      }
      for (const { slug, line, lines, high, parts } of seen) {
        expect(lines, slug).toBeLessThanOrEqual(2);
        expect(high - seen[0].high, slug).toBeLessThanOrEqual(line + 1);
        expect(parts, slug).toBe(seen[0].parts);
      }
    });
  }

  test("a town's card ends as far under its last words as the others do under their button, and a finger has all of the link to itself", async ({ page }) => {
    await withForest(page);
    /* how far the card goes on under what is last on it: the button's own edge, or the words of a link */
    const under = (name) => stop(page, name).locator(".stop-card").evaluate((card) => {
      const last = [...card.querySelectorAll(".cta-btn, .more")].filter((el) => el.getClientRects().length).at(-1);
      const words = document.createRange();
      words.selectNodeContents(last);
      return card.getBoundingClientRect().bottom - (last.matches(".more") ? words : last).getBoundingClientRect().bottom;
    });
    const usual = await under("filters");
    for (const name of ["woodford", "loughton"]) {
      await scrollToStop(page, name);
      expect(Math.abs(await under(name) - usual), name).toBeLessThan(3);
      const target = await stop(page, name).getByRole("link", { name: /^Go into/ }).evaluate((link) => {
        const { left, width, top, bottom, height } = link.getBoundingClientRect();
        const its = (y) => [0.05, 0.5, 0.95].every((x) => document.elementFromPoint(left + x * width, y) === link);
        return { high: Math.round(height), whole: its(top + 1) && its((top + bottom) / 2) && its(bottom - 1), inside: bottom <= link.closest(".stop-card").getBoundingClientRect().bottom };
      });
      expect(target, name).toEqual({ high: 44, whole: true, inside: true });
    }
  });

  test("with a town chosen the button on the filters stop goes into that town, whatever kind of place is pressed, and the camera goes there first", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await emptyApp(page);
    await withForest(page);
    await scrollToBeat(page, "filters");
    const filters = stop(page, "filters");
    const list = filters.getByRole("combobox", { name: "Figures for" });
    await list.selectOption("Epping");
    await expect(filters.getByRole("link", { name: "Go into Epping" })).toHaveAttribute("href", "/places/epping/");
    await filters.getByRole("button", { name: /Food/ }).click();
    await expect(filters.getByRole("link", { name: "Go into Epping" })).toBeVisible();
    await list.selectOption("The whole forest");
    await expect(filters.getByRole("link", { name: "See food on the map" })).toHaveAttribute("href", "/nearby/food/");
    await list.selectOption("Loughton");
    const flown = page.waitForFunction(() => document.querySelector(".story.is-leaving") && window.__forest.look.mix[1][0].app === "loughton");
    await filters.getByRole("link", { name: "Go into Loughton" }).click();
    await flown;
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    expect(await told(page)).toBe("loughton");
  });

  test("the camera goes nearer to Loughton than shows all of it, and at Woodford has the station, Churchill's statue and All Saints' Church in view", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "woodford");
    const { box: [west, south, east, north], train } = await lookedAt(page);
    for (const [lon, lat] of [[0.0342, 51.6069], [0.01919, 51.60403], [0.02635, 51.6142]]) {
      expect(lon > west && lon < east && lat > south && lat < north, `${lon}, ${lat}`).toBe(true);
    }
    expect(train).toEqual(["main", "Woodford"]);
    await withMotion(page);
    await scrollToStop(page, "loughton");
    await page.mouse.move(1, 1);
    await pause(page);
    for (let i = 0; i < 30 && !(await lookedAt(page))?.towns; i++) await page.clock.runFor(300);
    expect(await lookedAt(page)).toMatchObject({ towns: ["loughton"], train: ["main", "Loughton"] });
    expect(Math.min(...(await lookedAt(page)).share), "how much of the clear part Loughton takes").toBeGreaterThan(1);
  });

  /* ---------- the journey: the train waits at Woodford, two landmarks are shown there with a fact each, and it takes the reader on to Loughton ---------- */
  const FACTS = {
    churchill: "Sir Winston Churchill Woodford’s MP came to see his own statue unveiled here in 1959.",
    "church-all-saints": "All Saints’ Church Built in 1874, the year Churchill was born.",
  };
  /* the walk that is shown from Loughton */
  const SAVE = WALKS.findIndex((w) => w.id === "save-the-forest");
  const facts = (page) => stop(page, "woodford").getByRole("listitem").filter({ hasText: /statue|1874/ });
  const caption = (page) => page.locator(".exhibit.here");
  /* where the train is: at a station, or how far from Woodford to Loughton it is and which way it goes */
  const trainAt = (page) => page.evaluate(() => {
    const [a, b, t] = window.__forest.look.mix;
    const [look, k] = t ? b : a;
    return look.ride ? { rode: k, back: !!look.back } : look.train?.[1];
  });
  /* at Woodford, with the camera there, on a clock that stands */
  const atWoodford = async (page) => {
    await withMotion(page);
    await scrollToBeat(page, "woodford");
    await page.mouse.move(1, 1);
    await pause(page);
    await page.clock.runFor(1500);
  };

  test("while the train waits at Woodford the statue and the church are shown in turn, each with its name and a fact under it, and then it leaves by itself for Loughton", async ({ page }) => {
    await atWoodford(page);
    expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Woodford"] });
    await expect(caption(page)).toHaveCount(0);
    for (const [id, ms] of [["churchill", 4500], ["church-all-saints", 5500]]) {
      await page.clock.runFor(ms);
      expect(await lookedAt(page)).toMatchObject({ mark: id, train: ["main", "Woodford"] });
      await expect(caption(page)).toHaveText(FACTS[id]);
      await expect(caption(page)).toHaveCSS("opacity", "1");
      await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
      /* the landmark has its room above the words, and the words have theirs above or beside the card */
      const [words, landmark] = [await box(caption(page)), await forestRoom(page)];
      expect(landmark.bottom).toBeLessThanOrEqual(words.top);
      expect(landmark.bottom - landmark.top, "room for the landmark").toBeGreaterThan(90);
      expect(apart(words, await box(card(page, "woodford")))).toBe(true);
    }
    /* 14 and a half seconds, of which 10 have gone by, and nobody has scrolled */
    await page.clock.runFor(5000);
    await expect(caption(page)).toHaveCount(0);
    await expect(tab(page, "loughton")).toHaveAttribute("aria-pressed", "true");
    const far = [];
    for (let i = 0; i < 4; i++) {
      far.push((await trainAt(page)).rode ?? 1);
      await page.clock.runFor(900);
    }
    expect(far, "it goes on without stopping").toEqual([...far].sort((a, b) => a - b));
    expect(new Set(far).size).toBeGreaterThan(2);
    await page.clock.runFor(2500);
    await expect(stop(page, "loughton")).toHaveCSS("opacity", "1");
    expect(await trainAt(page)).toBe("Loughton");
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
  });

  test("the line under Woodford's tab fills over the time that the train waits", async ({ page }) => {
    await atWoodford(page);
    const filled = () => tab(page, "woodford").evaluate((el) => {
      /* the line is where the time is a tenth of a second later */
      el.getAnimations({ subtree: true }).forEach((a) => a.finish());
      return new DOMMatrix(getComputedStyle(el, "::after").transform).a;
    });
    const at = [];
    for (let i = 0; i < 4; i++) {
      at.push(await filled());
      await page.clock.runFor(4000);
    }
    for (let i = 1; i < 4; i++) expect(at[i] - at[i - 1], `after ${i * 4} seconds`).toBeCloseTo(4 / 14.5, 1);
    expect(at[3]).toBeLessThan(1);
  });

  test("scrolling past the middle sends the train off at once, and back up past it brings the reader back with it, turning round where it is", async ({ page }) => {
    await atWoodford(page);
    await scrollToHalf(page, true);
    await page.clock.runFor(2000);
    await expect(tab(page, "loughton")).toHaveAttribute("aria-pressed", "true");
    const out = await trainAt(page);
    expect(out).toMatchObject({ rode: expect.any(Number), back: false });
    await scrollToHalf(page, false);
    await page.clock.runFor(100);
    const turned = await trainAt(page);
    expect(turned.back).toBe(true);
    expect(Math.abs(turned.rode - out.rode), "it goes on from where it is").toBeLessThan(0.15);
    await page.clock.runFor(6000);
    expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Woodford"] });
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await tab(page, "loughton").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(6500);
    expect(await lookedAt(page), "the tab does the same").toMatchObject({ towns: ["loughton"], train: ["main", "Loughton"] });
    await scrollToHalf(page, true);
    await page.clock.runFor(1000);
    expect(await trainAt(page), "a reader who is there already stays there").toBe("Loughton");
    await tab(page, "woodford").click();
    await page.clock.runFor(2000);
    expect(await trainAt(page)).toMatchObject({ back: true });
  });

  test("one who comes back up to the towns finds the train at Loughton, and one who comes from above begins the journey again", async ({ page }) => {
    await atWoodford(page);
    await scrollToBeat(page, "trees", 2500);
    await scrollToHalf(page, true);
    await page.clock.runFor(2500);
    expect(await lookedAt(page)).toMatchObject({ towns: ["loughton"], train: ["main", "Loughton"] });
    /* and whoever comes from above begins the journey again */
    await scrollToBeat(page, "train", 2500);
    await scrollToBeat(page, "woodford", 2500);
    expect(await trainAt(page)).toBe("Woodford");
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
  });

  test("Pause holds the statue that is on, and a train that is on its way, and lets each go on", async ({ page }) => {
    await atWoodford(page);
    await page.clock.runFor(7000);
    await expect(caption(page)).toHaveText(FACTS.churchill);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(30000);
    await expect(caption(page)).toHaveText(FACTS.churchill);
    expect(await lookedAt(page)).toMatchObject({ mark: "churchill" });
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(5000);
    await expect(caption(page)).toHaveText(FACTS["church-all-saints"]);
    await page.clock.runFor(3500);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(2000);
    const { rode } = await trainAt(page);
    expect(rode).toBeGreaterThan(0);
    await page.clock.runFor(20000);
    expect((await trainAt(page)).rode).toBeCloseTo(rode, 2);
    await startTurns(page).click();
    await page.clock.runFor(5000);
    expect(await trainAt(page)).toBe("Loughton");
  });

  test("a mouse left lying on the card holds the train for a few seconds only", async ({ page }) => {
    await atWoodford(page);
    await card(page, "woodford").locator("h2").hover();
    await page.clock.runFor(3500);
    const waited = await tab(page, "woodford").evaluate((el) => Number(el.style.getPropertyValue("--done")));
    expect(waited, "it waits for a mouse that has just moved there").toBeLessThan(0.1);
    for (let i = 0; i < 50 && await trainAt(page) !== "Loughton"; i++) await page.clock.runFor(500);
    expect(await trainAt(page)).toBe("Loughton");
  });

  test("a forest that gives up while the statue is shown leaves the card with its own picture and both facts", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await atWoodford(page);
    await page.clock.runFor(7000);
    await expect(caption(page)).toHaveText(FACTS.churchill);
    const picture = stop(page, "woodford").locator(".stand");
    await expect(picture).toHaveCSS("opacity", "0");
    await page.evaluate(() => window.__forest.host.onError(new Error("stopped")));
    await page.clock.runFor(500);
    await expect(picture).toHaveCSS("opacity", "1");
    await expect(page.locator(".exhibits")).toBeHidden();
    await expect(facts(page).first()).toBeVisible();
  });

  test("what the map has come to is marked on the cards only while there is a map: not on paper, nor once the forest has given up", async ({ page }) => {
    await atWoodford(page);
    await scrollToBeat(page, "train", 6000);
    await scrollToBeat(page, "walks", 2500);
    await page.evaluate(() => window.__forest.host.onStop(0, 1, [0, 1]));
    /* from below the train is at Loughton, and here it is on its way back */
    await scrollToHalf(page, true);
    await page.clock.runFor(2500);
    await tab(page, "woodford").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(3500);
    /* in how many ways the stations and the stops of the walk look, and how much of the line under the tab there is */
    const looks = () => page.evaluate(() => {
      const ways = (q, parts) => new Set([...document.querySelectorAll(q)].map((el) => JSON.stringify(parts.map((part) => {
        const { color, fontWeight, backgroundColor, webkitTextStrokeWidth } = getComputedStyle(el, part);
        return [color, fontWeight, backgroundColor, webkitTextStrokeWidth];
      })))).size;
      return [ways(".rail-line li", [null]), ways(".rail-line i", [null]), ways("[data-stop=\"walks\"] .walk-ways > .here ol li", [null, "::before"]), new DOMMatrix(getComputedStyle(document.querySelector('[data-each] .turn-tabs [aria-pressed="true"]'), "::after").transform).a];
    });
    await expect.poll(looks).toEqual([2, 2, 3, 0]);
    await page.emulateMedia({ media: "print" });
    await expect.poll(async () => (await looks()).slice(0, 3), "on paper").toEqual([1, 1, 1]);
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.__forest.host.onError(new Error("stopped")));
    await expect.poll(looks, "without the forest").toEqual([1, 1, 1, 1]);
    /* the tabs go on without it, each with its whole line */
    await tab(page, "loughton").click();
    await expect.poll(async () => (await looks())[3]).toBe(1);
  });

  test("with reduced motion, and without the 3D forest, the card itself has both landmarks with their pictures and facts", async ({ page }) => {
    const seen = async (how) => {
      await expect(facts(page), how).toHaveText(Object.values(FACTS));
      for (const row of await facts(page).all()) {
        const { width, height } = await row.boundingBox();
        expect(width > 200 && height >= 50, how).toBe(true);
        await expect(row.locator("img")).toBeVisible();
      }
    };
    await page.goto("/");
    await seen("without 3D");
    await withForest(page);
    await scrollToBeat(page, "woodford");
    await seen("with reduced motion");
    await expect(caption(page)).toHaveCount(0);
    await scrollToHalf(page, true);
    await expect.poll(() => lookedAt(page)).toMatchObject({ walk: SAVE, train: ["main", "Loughton"] });
    await expect(tab(page, "loughton")).toHaveAttribute("aria-pressed", "true");
  });

  test("with the forest showing the landmarks the card keeps its height, and a screen reader still has both facts on it", async ({ page }) => {
    await atWoodford(page);
    await expect(facts(page)).toHaveText(Object.values(FACTS));
    const list = await stop(page, "woodford").locator(".sights").boundingBox();
    expect(Math.max(list.width, list.height)).toBeLessThanOrEqual(1);
    await expect(page.locator(".exhibits")).toHaveAttribute("aria-hidden", "true");
  });

  /* the page with the forest on its way. The function that comes back lets it come, and waits until it has the still picture's place */
  async function withForestHeld(page) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    const come = await holdBack(page, "**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/", { waitUntil: "domcontentloaded" });
    return async () => {
      come();
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    };
  }

  test("Woodford's card has both landmarks itself until the forest is there to show them, and who is reading them then keeps them until they go on", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await page.clock.install();
    const come = await withForestHeld(page);
    const rows = () => facts(page).evaluateAll((all) => all.filter((row) => row.getBoundingClientRect().width > 200).length);
    await scrollToBeat(page, "train");
    await scrollToBeat(page, "woodford");
    await expect.poll(rows).toBe(2);
    await come();
    await expect.poll(() => lookedAt(page)).toMatchObject({ train: ["main", "Woodford"] });
    await page.clock.runFor(8000);
    expect(await rows(), "under the eyes of the reader").toBe(2);
    await expect(caption(page), "for which there is no room over that card").toHaveCount(0);
    await scrollToBeat(page, "train");
    await scrollToBeat(page, "woodford");
    await expect.poll(rows, "the map shows them now").toBe(0);
    await page.clock.runFor(9000);
    await expect(caption(page)).toHaveText(FACTS.churchill);
  });

  for (const [width, height] of [[844, 390], [667, 375]]) {
    test(`at ${width}x${height}, where the card has no room for both landmarks before the forest comes, it has them once the movement is stopped before the map has shown either`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.clock.install();
      const come = await withForestHeld(page);
      await scrollToBeat(page, "woodford");
      await come();
      await expect.poll(() => lookedAt(page)).toMatchObject({ train: ["main", "Woodford"] });
      const before = await box(stopTurns(page));
      await stopTurns(page).click();
      await page.mouse.move(1, 1);
      const rows = () => facts(page).evaluateAll((all) => all.filter((row) => row.getBoundingClientRect().width > 200).length);
      await expect.poll(rows).toBe(2);
      await page.clock.runFor(8000);
      expect(await rows()).toBe(2);
      await expect(caption(page)).toHaveCount(0);
      expect(Math.abs((await box(startTurns(page))).top - before.top), "the button is still under the finger").toBeLessThan(2);
      for (const row of await facts(page).all()) {
        await row.scrollIntoViewIfNeeded();
        await expect(row).toBeInViewport({ ratio: 0.9 });
      }
      /* set going again, the map has them */
      await startTurns(page).click();
      await page.mouse.move(1, 1);
      await page.clock.runFor(5000);
      await expect(caption(page)).toHaveText(FACTS.churchill);
      expect(await rows()).toBe(0);
    });
  }

  test("what a reader has seen of Woodford's card from the train stays as it was when the forest comes", async ({ page }) => {
    await page.setViewportSize({ width: 1710, height: 980 });
    const come = await withForestHeld(page);
    await scrollNear(page, "woodford", 0.57);
    await expect(facts(page).first()).toBeInViewport({ ratio: 0.2 });
    /* in every frame from now on: how many of the rows there are, and how much of the line under the tab */
    await stop(page, "woodford").evaluate((el) => {
      window.__read = new Set();
      const line = document.querySelector("[data-each] .turn-tabs button");
      const look = () => {
        const rows = [...el.querySelectorAll("[data-sight]")].filter((row) => row.getBoundingClientRect().width > 200).length;
        window.__read.add(`${rows} rows, ${new DOMMatrix(getComputedStyle(line, "::after").transform).a}`);
        requestAnimationFrame(look);
      };
      look();
    });
    await come();
    await expect.poll(() => page.evaluate(() => window.__forest.looks), "the camera is on its way to the train").toBeGreaterThan(5);
    await expectOn(page, "train");
    expect(await page.evaluate(() => [...window.__read])).toEqual(["2 rows, 1"]);
    /* once it has been off the screen the map has them */
    await scrollToBeat(page, "train");
    await scrollNear(page, "woodford", 0.57);
    await expect.poll(() => facts(page).first().evaluate((row) => row.getBoundingClientRect().width)).toBeLessThan(200);
  });

  for (const [width, height, least = 90] of [[390, 664], [360, 640], [844, 390], [1404, 749], [320, 568, 80]]) {
    test(`at ${width}x${height} a landmark and its caption fit on the screen clear of the card, with nothing in their way`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await atWoodford(page);
      for (const id of Object.keys(FACTS)) {
        await page.clock.runFor(7000);
        await expect(caption(page)).toHaveCSS("opacity", "1");
        await expect(caption(page)).toHaveText(FACTS[id]);
        await expect(caption(page).locator("span"), "what there is to say of it").toBeVisible();
        const [words, landmark] = [await box(caption(page)), await forestRoom(page)];
        expect(landmark.top >= 0 && words.left >= 0 && words.right <= width && words.bottom <= height, id).toBe(true);
        expect(landmark.bottom - landmark.top, `the room for ${id}`).toBeGreaterThan(least);
        expect((words.left + words.right) / 2, "right under it").toBeCloseTo((landmark.left + landmark.right) / 2, 0);
        const inTheWay = await stop(page, "woodford").locator(".stand").evaluate((el) => (getComputedStyle(el).opacity === "0" ? null : el.getBoundingClientRect().toJSON()));
        if (inTheWay) expect(apart(words, inTheWay), "the picture on the card").toBe(true);
      }
    });
  }

  /* ---------- the towns' names: with a mouse only the town pointed at has its name up, and with nothing to point with all twelve have ---------- */
  test("a town can be asked its name with a mouse wherever the whole forest is seen, and never from near; with no mouse the names are only in the opening", { tag: "@desktop" }, async ({ page }) => {
    await withForest(page);
    const names = () => page.evaluate(() => window.__forest.look.names);
    const whole = Number(await hasMouse(page));
    const near = Object.fromEntries(["train", "woodford", "loughton", "trees", "tag", "cows", "walks"].map((name) => [name, 0]));
    for (const name of STOPS) {
      await scrollToStop(page, name);
      await expect.poll(names, name).toBe(name === "start" ? 1 : near[name] ?? whole);
    }
    await scrollToStop(page, "trees");
    await stop(page, "trees").getByRole("button", { name: /oaks/ }).click();
    await expect.poll(names, "a kind of tree, over the whole forest").toBe(whole);
  });

  test("with a mouse the names do not fade on the way from one view of the whole forest to the next", { tag: "@desktop" }, async ({ page }) => {
    await withMotion(page);
    test.skip(!(await hasMouse(page)), "with nothing to point with they are only in the opening");
    for (const [from, to] of [["start", "nature"], ["filters", "news"]]) {
      await scrollToBeat(page, from);
      await page.clock.runFor(2000);
      await page.evaluate(() => { window.__forest.names = []; });
      await scrollToBeat(page, to);
      await page.clock.runFor(1500);
      const names = await page.evaluate(() => window.__forest.names);
      expect(names.length, `frames to ${to}`).toBeGreaterThan(5);
      /* the page rests a little way into the beat, which leans the camera that little towards the next */
      expect(Math.min(...names), to).toBeCloseTo(1, 3);
    }
  });

  for (const [how, reducedMotion] of [["", "no-preference"], [", with reduced motion too", "reduce"]]) {
    test(`a town that is pointed at keeps its name from nature to food, where the camera stays, and not on the way to the train${how}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await withForest(page);
      await scrollToStop(page, "nature");
      const pointed = () => page.evaluate(() => window.__forest.pointed);
      await page.evaluate(() => { window.__forest.pointed = "loughton"; });
      await tab(page, "food").click();
      await expect(stop(page, "food")).toHaveClass(/\bhere\b/);
      expect(await pointed()).toBe("loughton");
      await scrollToStop(page, "train");
      await expect.poll(pointed).toBe(null);
    });
  }

  /* ---------- the walks card: three walks on tiles, their stops, and a row of the others ---------- */
  const spoken = (w, ...more) => `${[w.name, w.km && `${w.km.toFixed(1)} km`, w.trees && (w.trees.length === 1 ? "1 coin to win" : `${w.trees.length} coins to win`), w.stops ? stopsOf(w).join(", ") : `Starts at ${w.from}`, ...more].filter(Boolean).join(". ")}.`;

  test("a walk that is picked shows its name, length and stops, without the forest too, and is announced only then", async ({ page }) => {
    await page.setViewportSize(TALL);
    await page.goto("/");
    const card = stop(page, "walks");
    await card.scrollIntoViewIfNeeded();
    await expect(walkTile(page, 0)).toHaveAttribute("aria-pressed", "true");
    await expect(walkStops(page)).toHaveText(stopsOf(WALKS[0]));
    await expect(page.locator("#storyStatus")).toHaveText("");
    await walkTile(page, 1).click();
    await expect(walkStops(page)).toHaveText(stopsOf(WALKS[1]));
    await expect(page.locator("#storyStatus")).toHaveText(spoken(WALKS[1]));
    /* one with stops, and one of which only the start is known */
    for (const n of [3, WALKS.findIndex((w) => !w.stops)]) {
      await walkBadge(page, n).click();
      await expect(walkBadge(page, n)).toHaveAttribute("aria-pressed", "true");
      await expect(card.locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(card.locator(".walk-ways > .here")).toContainText(`${WALKS[n].name} ${WALKS[n].km.toFixed(1)} km`);
      if (WALKS[n].stops) await expect(walkStops(page)).toHaveText(stopsOf(WALKS[n]));
      else await expect(card.locator(".walk-ways > .here")).toContainText(`Starts at ${WALKS[n].from}`);
      await expect(page.locator("#storyStatus")).toHaveText(spoken(WALKS[n]));
    }
    await expect(card.getByRole("button", { name: /^(Play|Pause)$/ }), "nothing takes turns here").toHaveCount(0);
  });

  test("two walks are shown one after another on the walks card, each until the map has told it, with its stops in walking order, and the card keeps its height", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await pause(page);
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(...await card(page, "walks").locator("h2").evaluate((h, i) => { const { left, top } = h.getBoundingClientRect(); return [left + 8 + i * 4, top + 8]; }, i));
      await page.clock.runFor(3000);
    }
    await page.mouse.move(1, 1);
    const heights = new Set();
    for (const n of [0, 1]) {
      await expect(walkTile(page, n), n ? "the next" : "it waits for a reader who is moving over the card").toHaveAttribute("aria-pressed", "true");
      await expect(stop(page, "walks").locator('[aria-pressed="true"]')).toHaveCount(1);
      await expect(walkStops(page)).toHaveText(stopsOf(WALKS[n]));
      await page.clock.runFor(2000);
      expect(await drawnWalk(page)).toBe(n);
      expect(await lookedAt(page)).toMatchObject({ walk: n });
      heights.add(await card(page, "walks").evaluate((el) => el.offsetHeight));
      await page.evaluate((n) => window.__forest.host.onStop(n, null, [0, 1]), n);
      await page.clock.runFor(2000);
      await expect(walkTile(page, n), "there is time to look at all of it").toHaveAttribute("aria-pressed", "true");
      await page.clock.runFor(1000);
    }
    expect([...heights], "one height for both").toHaveLength(1);
    await page.clock.runFor(1500);
    await expect(stop(page, "filters"), "and the journey goes on").toHaveClass(/\bhere\b/);
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
    expect(await drawnWalk(page), "none is drawn anywhere else").toBe(-1);
    expect(await page.evaluate(() => window.__forest.walked), "the forest is given the walks once").toBe(1);
  });

  test("a reader who has stopped the movement sees where the walk among the trees sets out, and the camera goes along it once they start it again", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "nature");
    await page.locator(".pilot").getByRole("button", { name: /pause/i }).click();
    await scrollToStop(page, "trees");
    const gone = () => page.evaluate(() => window.__forest.look.mix[0][1]);
    await expect.poll(() => lookedAt(page)).toMatchObject({ trail: WALKS.findIndex(({ id }) => id === "pollard-trees-trail") });
    await page.clock.runFor(4000);
    expect(await gone()).toBe(0);
    await page.locator(".pilot").getByRole("button", { name: /play/i }).click();
    await page.clock.runFor(4000);
    expect(await gone()).toBeGreaterThan(0.2);
  });

  test("a walk's turn is as long as the map takes for it, with its line waiting where there is something to read about a stop", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await page.evaluate(() => { window.__forest.secs = 25; });
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await pause(page);
    const gone = () => page.locator(".pilot").evaluate((el) => Number(el.style.getPropertyValue("--gone")));
    await page.clock.runFor(12000);
    expect(await gone()).toBeGreaterThan(0.3);
    expect(await gone(), "half of the time has gone by").toBeLessThan(0.6);
    await page.clock.runFor(10000);
    await expect(walkTile(page, 0), "it is not taken from a reader who still reads").toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => window.__forest.host.onStop(0, null, [0, 1]));
    await page.clock.runFor(4000);
    await expect(walkTile(page, 1)).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => window.__forest.strolled.map((n, i) => [n, window.__forest.reads[i]]).filter(([n]) => n >= 0))).toEqual([[0, true], [1, true]]);
  });

  test("the walks card asks the question of the walk that is on, and has the name and length of one from the row, for its title, with one heading and nothing said to a screen reader", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto("/");
    expect(await walkTitle(page)).toBe("Go for a walk Beta");
    await withForest(page);
    expect(await walkTitle(page), "it asks from the start").toBe(`${ASKS[0]} ${paysOf(WALKS[0])} Beta`);
    await scrollToStop(page, "walks");
    const high = () => card(page, "walks").evaluate((el) => el.offsetHeight);
    const before = await high();
    for (const n of [0, 1]) {
      if (n) await walkTile(page, n).click();
      const said = await page.locator("#storyStatus").textContent();
      await comesTo(page, n, null, []);
      expect(await walkTitle(page)).toBe(`${ASKS[n]} ${paysOf(WALKS[n])} Beta`);
      await expect(walkHeading(page)).toHaveCount(1);
      await expect(page.locator("#storyStatus")).toHaveText(said);
      expect(await high(), "the card stays as high").toBe(before);
    }
    await expect(stop(page, "walks").locator(".lead")).toHaveText(`${WALKS.length} walks to explore See the other ${WALKS.length - 2}`);
    await page.setViewportSize(TALL);
    await scrollToStop(page, "walks");
    await walkBadge(page, 4).click();
    expect(await walkTitle(page)).toBe(`${WALKS[4].name} ${WALKS[4].km.toFixed(1)} km ${paysOf(WALKS[4])} Beta`);
  });

  test("a walk that is drawn at another stop leaves the walks card as it is", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "loughton");
    await comesTo(page, 3, 0, [0]);
    await comesTo(page, 4, 0, [0]);
    expect(await walkTitle(page)).toBe(`${ASKS[0]} ${paysOf(WALKS[0])} Beta`);
    await expect(stop(page, "walks").locator(".been")).toHaveCount(0);
  });

  for (const [width, height] of [[390, 664], [390, 844], [1404, 749]]) {
    test(`at ${width}x${height} the stop that the walk has come to grows on a ground of its colour, with a line about it under the stops where there is one, and nothing else moves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "walks");
      const walks = stop(page, "walks");
      const told = walks.locator(".walk-ways > .here .told");
      const size = (i) => walkStops(page).nth(i).evaluate((el) => el.getBoundingClientRect().height / el.offsetHeight);
      for (const n of [0, 1]) {
        if (n) await walkTile(page, n).click();
        await comesTo(page, n, null, []);
        const place = () => card(page, "walks").evaluate((el) => [el, ...el.querySelectorAll(".walk-ways > .here .told, .walk-tiles, .go")].map((part) => { const { top, height } = part.getBoundingClientRect(); return [Math.round(top), Math.round(height)]; }));
        const still = await place();
        const all = stopsOf(WALKS[n]);
        for (const [i, name] of all.entries()) {
          await comesTo(page, n, i, all.map((_, k) => k).slice(0, i + 1));
          await expect(walks.locator(".walk-ways > .here .newest .stop-name")).toHaveText(name);
          await expect.poll(() => size(i)).toBeGreaterThan(1.03);
          const { tells = "" } = WALKS[n].stops[i][3] || {};
          await expect(told).toHaveText(tells);
          expect(await told.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), "all of the line has room").toBe(true);
          expect(await place()).toEqual(still);
          expect(await walks.locator(".walk-ways > .here li").evaluateAll((lis, i) => {
            const [on, next] = [lis[i], lis[i + 1]].map((li) => li?.getBoundingClientRect());
            return !next || next.top > on.top + 8 || next.left > on.right + 4;
          }, i), "the next one's number is clear of it").toBe(true);
        }
        await comesTo(page, n, null, all.map((_, i) => i));
        await expect(told, "the last one stays to be read").toHaveText(WALKS[n].stops[all.length - 1][3]?.tells || "");
      }
    });
  }

  test("each pub on a pub walk has a beer beside its name, on a tile's walk and on another", async ({ page }) => {
    await page.setViewportSize(TALL);
    await page.goto("/");
    await stop(page, "walks").scrollIntoViewIfNeeded();
    for (const n of [1, WALKS.findIndex((w) => w.id === "epping-pub-crawl")]) {
      await (n < 2 ? walkTile(page, n) : walkBadge(page, n)).click();
      await expect(walkStops(page)).toHaveText(stopsOf(WALKS[n]));
      const beers = await walkStops(page).evaluateAll((all) => all.map((el) => /beer\.png/.test(getComputedStyle(el.parentElement, "::after").backgroundImage)));
      expect(beers).toEqual(stopsOf(WALKS[n]).map((name) => !!WALKS[n].stops.find((s) => s[2] === name)[3]?.pub));
      expect(beers.filter(Boolean).length).toBeGreaterThan(2);
    }
  });

  test("a screen reader has the line about each stop with its name, whatever the map has come to", async ({ page }) => {
    await page.setViewportSize(TALL);
    await page.goto("/");
    const { stops } = WALKS[0];
    await expect(stop(page, "walks").getByRole("list", { name: WALKS[0].name }).getByRole("listitem")).toHaveText(stops.map((s) => `${s[2]}. ${s[3].tells}`));
  });

  for (const width of [360, 390, 1404]) {
    test(`at ${width} wide the tabs for nature, food and history each have their picture, on one line`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await withForest(page);
      await scrollToBeat(page, "nature");
      const tabs = await Promise.all(["nature", "food", "history"].map((name) => tab(page, name).evaluate((el) => {
        const words = document.createRange();
        words.selectNodeContents(el);
        return { picture: /\/([\w-]+)\.png/.exec(getComputedStyle(el, "::before").backgroundImage)?.[1], top: el.offsetTop, lines: words.getClientRects().length, fits: el.scrollWidth <= el.clientWidth, high: el.offsetHeight };
      })));
      expect(tabs).toEqual(["nature", "food", "history"].map((picture) => ({ picture, top: tabs[0].top, lines: 1, fits: true, high: tabs[0].high })));
      expect(tabs[0].high).toBeLessThan(52);
    });
  }

  for (const [width, height] of [[360, 664], [390, 664], [844, 390], [1404, 749]]) {
    test(`at ${width}x${height} Loughton's card names the walk from there on one line, and is held in view whole`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await scrollToStop(page, "loughton");
      const line = stop(page, "loughton").locator(".walk-here > span");
      await expect(line).toHaveText("Walk from here: Save the forest, 3.1 km");
      expect(await line.evaluate((el) => el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
      const { top, bottom } = await card(page, "loughton").evaluate((el) => el.getBoundingClientRect());
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(height);
    });
  }

  test("the stops of the walk that is on light up as the line on the map comes to them, and the newest stands out", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    expect(WALKS.slice(0, 2).map((w) => w.name)).toEqual(["Turpin's trail", "Loughton pub trail"]);
    /* which numbers are filled with the walk's colour, and which stop has a ground of it */
    const lit = () => walkStops(page).evaluateAll((all) => all.flatMap(({ parentElement: li }, i) => ([getComputedStyle(li), getComputedStyle(li, "::before")].some((s) => s.backgroundColor === getComputedStyle(li, "::before").borderTopColor) ? [i] : [])));
    const newest = () => walkStops(page).evaluateAll((all) => all.flatMap(({ parentElement: li }, i) => (getComputedStyle(li).backgroundColor === getComputedStyle(li, "::before").borderTopColor ? [i] : [])));
    for (const n of [0, 1]) {
      await walkTile(page, n).click();
      await expect.poll(lit).toEqual([]);
      await comesTo(page, n, 0, [0]);
      await comesTo(page, n, 1, [0, 1]);
      await expect.poll(lit).toEqual([0, 1]);
      await expect.poll(newest).toEqual([1]);
      await walkTile(page, n).click();
      await expect.poll(lit, "the walk that is on is pressed again").toEqual([0, 1]);
      await comesTo(page, 1 - n, 3, [0, 1, 2, 3]);
      await expect.poll(lit, "another walk's stops are not this one's").not.toContain(3);
      const all = stopsOf(WALKS[n]).map((_, i) => i);
      await comesTo(page, n, all.length - 1, all);
      await comesTo(page, n, null, all);
      await expect.poll(lit).toEqual(all);
      await expect.poll(newest, "the last one stands out until the next walk").toEqual([all.length - 1]);
    }
  });

  test("the other walks are one stop for the keyboard: the arrow keys, Home and End go along them, and Enter picks one", async ({ page }) => {
    await page.setViewportSize(TALL);
    await page.goto("/");
    const last = WALKS.length - 1;
    await walkTile(page, 1).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("toolbar", { name: `The other ${WALKS.length - 2} walks` }).locator(":focus")).toHaveCount(1);
    await expect(walkBadge(page, 2)).toBeFocused();
    for (const [key, n] of [["ArrowRight", 3], ["ArrowLeft", 2], ["ArrowLeft", last], ["Home", 2], ["End", last]]) {
      await page.keyboard.press(key);
      await expect(walkBadge(page, n), key).toBeFocused();
      await expect(walkBadge(page, n), key).toBeInViewport({ ratio: 0.9 });
    }
    await page.keyboard.press("Enter");
    await expect(walkBadge(page, last)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#storyStatus")).toHaveText(spoken(WALKS[last]));
    await page.keyboard.press("Tab");
    await expect(stop(page, "walks").getByRole("link", { name: "Join the beta to walk them" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(walkBadge(page, last)).toBeFocused();
  });

  test("the arrows beside the other walks go to the walk before and after, past those that the map has nothing of, and stop the turns", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await scrollToStop(page, "walks");
    const next = stop(page, "walks").getByRole("button", { name: "Next walk" });
    const previous = stop(page, "walks").getByRole("button", { name: "Previous walk" });
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await next.click();
    await expect(walkTile(page, 1)).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(1, 1);
    await page.clock.runFor(20000);
    await expect(walkTile(page, 1)).toHaveAttribute("aria-pressed", "true");
    /* the first walk with nothing on the map: picked by its badge it says so, and the arrows pass it by */
    const nothing = WALKS.findIndex((w) => !w.line.length);
    const after = WALKS.findIndex((w, n) => n > nothing && w.line.length);
    await walkBadge(page, nothing).click();
    await expect(page.locator("#storyStatus")).toHaveText(spoken(WALKS[nothing], "Starts beyond this map"));
    await walkBadge(page, nothing - 1).click();
    await next.click();
    await expect.poll(() => drawnWalk(page)).toBe(after);
    await expect(walkBadge(page, after)).toBeInViewport({ ratio: 0.9 });
    await previous.click();
    await expect.poll(() => drawnWalk(page)).toBe(nothing - 1);
  });

  test("looking along the row of the other walks stops the turns, and leaves the walk that was on", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await scrollToStop(page, "walks");
    const row = stop(page, "walks").getByRole("toolbar").locator("ul");
    await walkBadge(page, 5).hover();
    const along = () => row.evaluate((el) => el.scrollLeft);
    await page.mouse.wheel(160, 0);
    await expect.poll(along).toBeGreaterThan(0);
    await page.clock.runFor(30000);
    await expect(walkTile(page, 0)).toHaveAttribute("aria-pressed", "true");
  });

  for (const how of ["with the forest", "without it"]) {
    test(`on a low screen a button shows the other walks in the place of the stops, and puts the stops back, ${how}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 664 });
      if (how === "without it") {
        await page.goto("/");
        await stop(page, "walks").scrollIntoViewIfNeeded();
      } else {
        await withMotion(page);
        await scrollToBeat(page, "walks");
      }
      const walks = card(page, "walks");
      const row = walks.getByRole("toolbar", { name: `The other ${WALKS.length - 2} walks` });
      const other = walks.getByRole("button", { name: `See the other ${WALKS.length - 2}` });
      const high = () => walks.evaluate((el) => el.offsetHeight);
      await expect(walkStops(page).first()).toBeVisible();
      await expect(row).toHaveCount(0);
      expect((await other.boundingBox()).height).toBeGreaterThanOrEqual(44);
      const before = await high();
      await other.click();
      await expect(walkStops(page).first()).toBeHidden();
      await walkBadge(page, 4).click();
      expect(await walkTitle(page)).toContain(WALKS[4].name);
      expect(await high(), "the card stays as high").toBe(before);
      expect(apart(await box(walks.locator(".walk-tiles")), await box(row)), "the row is clear of the tiles").toBe(true);
      if (how === "with the forest") {
        await expect.poll(() => drawnWalk(page)).toBe(4);
        await page.clock.runFor(30000);
        await expect(walkBadge(page, 4), "the turns have stopped").toHaveAttribute("aria-pressed", "true");
      }
      await walks.getByRole("button", { name: "See the stops" }).click();
      await expect(walkStops(page)).toHaveText(stopsOf(WALKS[4]));
      await expect(walkStops(page).last()).toBeVisible();
      await expect(row).toHaveCount(0);
      await page.setViewportSize(TALL);
      await expect(row, "a taller screen has room for both").toBeVisible();
      await expect(walks.getByRole("button", { name: /^See the/ })).toHaveCount(0);
    });
  }

  test("a reader who is at the walks before the forest has them is taken to the walk as soon as it does", async ({ page }) => {
    await page.addInitScript(() => {
      window.__later = [];
      window.requestIdleCallback = (f) => (document.querySelector(".story.is-live") ? window.__later.push(f) : setTimeout(f));
    });
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => page.evaluate(() => window.__later.length)).toBeGreaterThan(0);
    await expect.poll(() => lookedAt(page)).toMatchObject({ walk: 0 });
    const looks = await page.evaluate(() => { const { looks } = window.__forest; window.__later.forEach((f) => f()); return looks; });
    await expect.poll(() => page.evaluate(() => window.__forest.looks)).toBeGreaterThan(looks);
  });

  /* ---------- the journey can be paused at every stop (WCAG 2.2.2) ---------- */
  test("a journey that has been paused at one stop stays so at the next, and Woodford's card has both landmarks to be seen, as the map shows neither", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "nature");
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await scrollToBeat(page, "woodford");
    await page.clock.runFor(20000);
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await expect(caption(page)).toHaveCount(0);
    const seen = () => facts(page).evaluateAll((rows) => rows.filter((row) => row.getBoundingClientRect().height >= 50 && row.parentElement.getBoundingClientRect().height > 100).length);
    await expect.poll(seen).toBe(2);
    await expect(facts(page).first()).toBeInViewport({ ratio: 1 });
    /* a tab goes there at once, with no ride */
    await tab(page, "loughton").click();
    await page.clock.runFor(2000);
    expect(await trainAt(page)).toBe("Loughton");
    await tab(page, "woodford").click();
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(5000);
    await expect.poll(seen, "the map has them again").toBe(0);
    await expect(caption(page)).toHaveText(FACTS.churchill);
  });

  test("Pause stops all that moves by itself, at every stop, until Play is pressed", async ({ page }) => {
    await withMotion(page);
    const stopped = () => page.evaluate(() => window.__forest.host.stopped());
    const where = () => page.evaluate(() => JSON.stringify(window.__forest.look.mix));
    /* whether the camera goes anywhere in the next three seconds */
    const goes = async () => { const was = await where(); await page.clock.runFor(3000); return await where() !== was; };
    await scrollToBeat(page, "trees");
    await pause(page);
    await page.clock.runFor(2000);
    expect([await stopped(), await goes()], "the trees").toEqual([false, true]);
    await stopTurns(page).click();
    await page.clock.runFor(100);
    expect([await stopped(), await goes()], "the trees, stopped").toEqual([true, false]);
    for (const name of ["cows", "train"]) {
      await scrollToBeat(page, name, 2500);
      expect([await stopped(), await goes()], `${name}, come to when all is stopped`).toEqual([true, false]);
    }
    await startTurns(page).click();
    await page.clock.runFor(1500);
    expect([await stopped(), await goes()], "the train, set going").toEqual([false, true]);
  });

  test("the record of the tagged tree is whole and paid at once when the movement is stopped, and no coin flies", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "tag");
    await pause(page);
    await page.clock.runFor(1500);
    await stopTurns(page).click();
    await page.clock.runFor(100);
    await expect(stop(page, "tag").locator(".typed")).toHaveText("6664");
    await expect(stop(page, "tag").locator(".said")).toHaveText("It’s there. 1 coin for you");
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
  });

  test("the arrow under Scroll to explore nods for less than five seconds", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    const ends = await page.locator(".cue svg").evaluate((el) => el.getAnimations().map((a) => a.effect.getComputedTiming().endTime));
    expect(Math.max(0, ...ends)).toBeLessThanOrEqual(5000);
  });

  test("while only the time of a turn runs, the page is not measured and the camera is not asked where it is to be", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "nature");
    await page.mouse.move(1, 1);
    await pause(page);
    await page.clock.runFor(1500);
    await page.evaluate(() => {
      const { getBoundingClientRect } = Element.prototype;
      window.__measured = window.__frames = 0;
      const frame = window.requestAnimationFrame;
      window.requestAnimationFrame = (then) => { window.__frames++; return frame.call(window, then); };
      Element.prototype.getBoundingClientRect = function () { window.__measured++; return getBoundingClientRect.call(this); };
    });
    const filled = () => tab(page, "nature").evaluate((el) => Number(el.style.getPropertyValue("--done")));
    const before = await filled();
    await page.clock.runFor(1000);
    expect(await filled(), "the line goes on").toBeGreaterThan(before);
    expect(await page.evaluate(() => window.__measured)).toBe(0);
    expect(await page.evaluate(() => window.__frames), "the clock looks up ten times a second").toBeLessThan(13);
    expect(await page.evaluate(() => [getComputedStyle(document.querySelector(".turn-tabs button"), "::after").transitionProperty, getComputedStyle(document.querySelector(".ring circle + circle")).transitionProperty]), "and the lines go evenly in between").toEqual(["transform", "stroke-dashoffset"]);
    await page.clock.runFor(5500);
    await expect(tab(page, "food"), "and the next has its turn").toHaveAttribute("aria-pressed", "true");
  });

  /* ---------- one swipe a beat, and then the map does the rest by itself ---------- */
  /* at a stop, with the camera there, on a clock that stands */
  async function journeyAt(page, name) {
    await withMotion(page);
    await scrollToBeat(page, name);
    await page.mouse.move(1, 1);
    await pause(page);
    await page.clock.runFor(1500);
  }
  /* until the journey has left this stop, which takes it 4 seconds at least */
  async function goesOnFrom(page, name) {
    for (let i = 0; i < 40 && await stageOn(page) === name; i++) await page.clock.runFor(500);
    expect(await stageOn(page), `it goes on from ${name}`).not.toBe(name);
    await page.clock.runFor(1500);
  }
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    test(`with the forest up, the story at ${width}x${height} is no longer than twelve screens`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      expect(await page.locator(".story").evaluate((el) => el.offsetHeight / innerHeight)).toBeLessThanOrEqual(12);
    });
  }

  test("a stop that has been reached is flown to with no more scrolling, and what has been read makes way for the forest", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "train");
    await page.clock.runFor(2500);
    expect(await lookedAt(page)).toMatchObject({ rail: "main" });
    await scrollToStop(page, "cows");
    await page.clock.runFor(2500);
    expect(await lookedAt(page)).toMatchObject({ herd: true });
    await expect(card(page, "tag")).toHaveCSS("opacity", "0");
    await expect(card(page, "cows")).toHaveCSS("opacity", "1");
    await expect(card(page, "walks"), "a card still to come is there").toHaveCSS("opacity", "1");
  });

  test("once the reader has set off the journey goes on by itself: from nature to food and history, each with its own on the map, and on to the train", async ({ page }) => {
    await journeyAt(page, "nature");
    for (const [name, lit] of [["nature", "wild"], ["food", "food"], ["history", "history"]]) {
      await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
      await expect(stop(page, name)).toHaveCSS("opacity", "1");
      expect(await lastLit(page)).toBe(lit);
      // The signs on the map count the same places as the card, but for the few trees on the register that have no place.
      const said = await stop(page, name).locator(".lead strong").textContent();
      if (name !== "nature") expect(await page.evaluate(() => window.__forest.lit.at(-1)[1]), name).toBe(Number(said.replace(/,/g, "")));
      await expect(page.locator('.stop-turns.here .turn-tabs [aria-pressed="true"]')).toHaveCount(1);
      await goesOnFrom(page, name);
    }
    expect(await stageOn(page)).toBe("train");
    await page.clock.runFor(1500);
    await expect(stop(page, "train").locator("h2")).toBeInViewport({ ratio: 1 });
    /* one is told once that it goes by itself, and nothing else, and the keyboard's focus is not moved */
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
    expect(await page.evaluate(() => document.activeElement.tagName)).toBe("BODY");
  });

  test("the journey goes from the opening's Play through every stop to the sign-up, and never on into the page below", async ({ page }) => {
    test.slow();
    await withMotion(page);
    await pause(page);
    await page.clock.runFor(30000);
    expect(await page.evaluate(() => scrollY), "the opening waits for the reader").toBe(0);
    await expect(page.locator("#storyStatus")).toHaveText("");
    await expect(pilot(page).getByRole("button")).toHaveCount(1);
    await openingPlay(page).click();
    await page.mouse.move(1, 1);
    const seen = [];
    for (let i = 0; i < 200 && seen.at(-1) !== "news"; i++) {
      await page.clock.runFor(1000);
      const at = await stageOn(page);
      if (at !== seen.at(-1)) seen.push(at);
    }
    expect(seen).toEqual(STOPS.slice(1));
    await page.clock.runFor(2000);
    const rests = await page.evaluate(() => scrollY);
    await page.clock.runFor(60000);
    expect(await page.evaluate(() => scrollY)).toBe(rests);
    await expect(page.locator("#join-heading")).toBeInViewport({ ratio: 1 });
    await expect(nextStop(page)).toBeDisabled();
  });

  for (const [width, height] of [[390, 664], [1404, 749]]) {
    test(`at ${width}x${height} the town's figures on Loughton's card give way to the walk as the map draws it, which is told stop by stop and tree by tree, and the card stands still`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await scrollToStop(page, "loughton");
      const town = stop(page, "loughton");
      const [figures, walk] = [town.locator(".facts"), town.locator(".walk-out")];
      const opacity = (part) => part.evaluate((el) => { let all = 1; for (let e = el; e; e = e.parentElement) all *= Number(getComputedStyle(e).opacity); return all; });
      const place = () => card(page, "loughton").evaluate((el) => [el, ...el.querySelectorAll("h2, .two a, .told, .walk-out li")].map((e) => { const { top, height: high } = e.getBoundingClientRect(); return [Math.round(top), Math.round(high / 4)]; }));
      await expect.poll(() => opacity(figures)).toBe(1);
      expect(await opacity(walk)).toBe(0);
      await expect(town).toHaveClass(/\bis-out\b/, { timeout: 15000 });
      await expect.poll(() => opacity(walk)).toBe(1);
      expect(await opacity(figures)).toBe(0);
      await expect(walk).toContainText("See some history: try the lopping walk");
      await expect(walk.locator(".walk-named")).toHaveText(`Save the forest, 3.1 km ${paysOf(WALKS[SAVE])} Beta`);
      await expect(walk.locator(".stop-name")).toHaveText(stopsOf(WALKS[SAVE]));
      await comesTo(page, SAVE, null, []);
      await stopTurns(page).click();
      const still = await place();
      await comesTo(page, SAVE, 1, [0, 1]);
      await expect(walk.locator(".newest .stop-name")).toHaveText(stopsOf(WALKS[SAVE])[1]);
      await expect(walk.locator(".told")).toHaveText(WALKS[SAVE].stops[1][3].tells);
      for (const [i, line] of ["English oak, tag 7163. Check it and win a coin.", "Common beech, tag 18197. Check it and win a coin."].entries()) {
        await page.evaluate(([n, i]) => window.__forest.host.onStop(n, 1, [0, 1], [0, 1].slice(0, i + 1), i), [SAVE, i]);
        await expect(walk.locator(".told")).toHaveText(line);
        await expect(walk.locator(".newest"), "it is no stop").toHaveCount(0);
        await expect(walk.locator(".been")).toHaveCount(2);
        expect(await walk.locator(".told").evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      }
      expect(await place()).toEqual(still);
      await expect(town.getByRole("link")).toHaveText(["Explore all 12 towns", "Go into Loughton"]);
      const { top, bottom } = await card(page, "loughton").evaluate((el) => el.getBoundingClientRect());
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(height);
    });
  }

  for (const how of ["with reduced motion", "without the forest", "without JavaScript"]) {
    test(`${how} Loughton's card has its figures and the walk under them, with the trees that pay a coin`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 664 }, reducedMotion: how === "with reduced motion" ? "reduce" : "no-preference", javaScriptEnabled: how !== "without JavaScript" });
      const page = await context.newPage();
      try {
        if (how === "with reduced motion") {
          await withForest(page);
          await scrollToStop(page, "loughton");
        } else await page.goto("/");
        const town = stop(page, "loughton");
        await expect(town.locator(".facts li").first()).toBeVisible();
        await expect(town.getByRole("heading", { name: "See some history: try the lopping walk" })).toBeVisible();
        await expect(town.locator(".coin-trees li")).toHaveText(["English oak, tag 7163", "Common beech, tag 18197"]);
        const [figures, walk, trees] = await Promise.all([".facts", ".walk-out", ".coin-trees"].map((part) => box(town.locator(part))));
        expect(walk.top).toBeGreaterThanOrEqual(figures.bottom);
        expect(trees.bottom - trees.top, "they are there to be seen").toBeGreaterThan(20);
        await expect(town.getByRole("list", { name: "See some history: try the lopping walk" }).getByRole("listitem")).toHaveText(WALKS[SAVE].stops.map((s) => `${s[2]}. ${s[3].tells}`));
      } finally {
        await context.close();
      }
    });
  }

  test("no walk is told by itself a second time: who comes back to the walks has the next one, and after the last the journey goes on", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await scrollToBeat(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await comesTo(page, 0, 1, [0, 1]);
    await scrollToBeat(page, "filters");
    await scrollToBeat(page, "walks");
    await expect.poll(() => drawnWalk(page), "Turpin's trail has been on").toBe(1);
    await scrollToBeat(page, "cows");
    await scrollToBeat(page, "walks");
    await expect.poll(() => drawnWalk(page), "and from above too").toBe(1);
    await page.mouse.move(1, 1);
    await comesTo(page, 1, null, [0, 1, 2, 3, 4, 5]);
    for (let i = 0; i < 20 && await stageOn(page) === "walks"; i++) await page.clock.runFor(1000);
    expect(await stageOn(page)).toBe("filters");
    await scrollToBeat(page, "cows");
    await scrollToBeat(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(1);
    await walkTile(page, 0).click();
    await expect.poll(() => drawnWalk(page), "the reader can still pick it").toBe(0);
  });

  test("from Loughton's station the walk that begins there is drawn once the town has been seen, and the journey goes on when it is told", async ({ page }) => {
    await journeyAt(page, "woodford");
    await tab(page, "loughton").click();
    await page.mouse.move(1, 1);
    for (let i = 0; i < 40 && await trainAt(page) !== "Loughton"; i++) await page.clock.runFor(250);
    await page.clock.runFor(1500);
    expect(await lookedAt(page)).toMatchObject({ towns: ["loughton"] });
    expect(await drawnWalk(page)).toBe(-1);
    await page.clock.runFor(4000);
    expect(await lookedAt(page)).toMatchObject({ walk: SAVE, train: ["main", "Loughton"] });
    expect(await drawnWalk(page)).toBe(SAVE);
    expect(await page.evaluate(() => window.__forest.reads.at(-1)), "the card tells of its stops, so its line waits at them").toBe(true);
    await expect(stop(page, "loughton")).toHaveClass(/\bis-out\b/);
    await page.evaluate((n) => window.__forest.host.onStop(n, null, [0, 1, 2]), SAVE);
    await page.clock.runFor(1500);
    expect(await stageOn(page), "there is time to look at all of it").toBe("loughton");
    await page.clock.runFor(2500);
    expect(await stageOn(page)).toBe("trees");
    expect(await drawnWalk(page)).toBe(-1);
  });

  /* what holds the journey: `[why, what the reader does, what lets it go]` */
  for (const [why, hold, letGo] of [
    ["paused", (page) => stopTurns(page).click(), (page) => startTurns(page).click()],
    ["in a tab that is hidden", (page) => hidden(page, true), (page) => hidden(page, false)],
    ["under a finger", (page) => finger(page, "touchstart"), (page) => finger(page, "touchend")],
    ["pinched larger", (page) => pinch(page, 1.5), (page) => pinch(page, 1)],
    ["with the keyboard on the card", async (page) => { await stop(page, "cows").locator(".go").focus(); await page.keyboard.press("Shift"); }, (page) => page.evaluate(() => document.activeElement.blur())],
    ["with a dialog open", (page) => page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<dialog id=\"one\"></dialog>"); document.querySelector("#one").showModal(); }), (page) => page.evaluate(() => document.querySelector("#one").close())],
    ["not at rest where the card is whole in view", (page) => scrollBy(page, 0.5), (page) => scrollBy(page, -0.5)],
  ]) {
    test(`the journey stays where it is ${why}, and goes on after`, async ({ page }) => {
      await journeyAt(page, "cows");
      await page.clock.runFor(1000);
      await hold(page);
      await page.mouse.move(1, 1);
      await page.clock.runFor(200);
      const was = await page.evaluate(() => scrollY);
      await page.clock.runFor(30000);
      expect(await page.evaluate(() => scrollY)).toBe(was);
      await letGo(page);
      await page.mouse.move(1, 1);
      await page.clock.runFor(20000);
      expect(await stageOn(page)).toBe("walks");
    });
  }
  const hidden = (page, is) => page.evaluate((is) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: is });
    document.dispatchEvent(new Event("visibilitychange"));
  }, is);
  const finger = (page, type) => page.evaluate((type) => {
    const at = document.querySelector(".story-back");
    const touches = type === "touchstart" ? [new Touch({ identifier: 1, target: at, clientX: 100, clientY: 100 })] : [];
    at.dispatchEvent(new TouchEvent(type, { bubbles: true, touches }));
  }, type);
  const pinch = (page, scale) => page.evaluate((value) => {
    Object.defineProperty(visualViewport, "scale", { configurable: true, value });
    visualViewport.dispatchEvent(new Event("resize"));
  }, scale);
  const scrollBy = async (page, share) => scrollPage(page, await page.evaluate((share) => scrollY + innerHeight * share, share));

  for (const [how, start] of [
    ["Enter on Play", async (page) => { await openingPlay(page).focus(); await page.keyboard.press("Enter"); }],
    ["the space bar on Play", async (page) => { await openingPlay(page).focus(); await page.keyboard.press(" "); }],
    ["Enter on Scroll to explore", async (page) => { await page.locator(".cue").focus(); await page.keyboard.press("Enter"); }],
  ]) {
    test(`${how} sets the journey going, and it goes on from the first stop though the keyboard is at that heading`, async ({ page }) => {
      await withMotion(page);
      await pause(page);
      /* as one who has come there with the keyboard */
      await page.keyboard.press("Tab");
      await start(page);
      await page.clock.runFor(1500);
      expect(await stageOn(page)).toBe("nature");
      await expect(stop(page, "nature").locator("h2")).toBeFocused();
      for (const name of ["nature", "food", "history"]) await goesOnFrom(page, name);
      expect(await stageOn(page)).toBe("train");
      await expect(page.locator(".story-stops > .past .turns-card").first(), "what has been read makes way").toHaveCSS("opacity", "0");
      await page.keyboard.press("Tab");
      await expect(stop(page, "train").locator(":focus"), "the keyboard goes on from the stop that is on").toHaveCount(1);
    });
  }

  test("a page that the browser brings back waits until the reader does something", async ({ page }) => {
    await journeyAt(page, "cows");
    await page.clock.runFor(5500);
    const was = await page.evaluate(() => scrollY);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await page.clock.runFor(60000);
    expect(await page.evaluate(() => scrollY)).toBe(was);
    await page.evaluate(() => document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true })));
    await scrollPage(page, was + 1);
    await goesOnFrom(page, "cows");
  });

  test("Play puts away the town that was picked in the filters, and the journey goes on", async ({ page }) => {
    await journeyAt(page, "filters");
    const list = stop(page, "filters").getByRole("combobox");
    await list.selectOption("Loughton");
    await page.clock.runFor(20000);
    expect(await stageOn(page)).toBe("filters");
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await expect(stopTurns(page)).toBeVisible();
    await expect(list).toHaveValue("");
    await expect(stop(page, "filters").getByRole("link", { name: "Open the map" })).toBeVisible();
    await page.clock.runFor(14000);
    expect(await stageOn(page)).toBe("news");
  });

  test("a reader who does nothing with the filters goes on after about five seconds, and the line round Pause says so", async ({ page }) => {
    await journeyAt(page, "filters");
    const ring = () => pilot(page).evaluate((el) => Number(el.style.getPropertyValue("--gone")));
    await page.clock.runFor(2000);
    expect(await stageOn(page)).toBe("filters");
    expect(await ring()).toBeGreaterThan(0.3);
    await page.clock.runFor(4500);
    expect(await stageOn(page)).toBe("news");
  });

  const filterLead = (page) => box(stop(page, "filters").locator(".lead"));
  for (const [how, act] of [
    ["points at the card", async (page) => { const { left, top } = await filterLead(page); await page.mouse.move(left + 9, top + 6); await page.mouse.move(left + 14, top + 9); }],
    ["touches the card", async (page) => stop(page, "filters").locator(".lead").evaluate((el) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })))],
    ["comes to the card with the keyboard, and leaves it", async (page) => { await stop(page, "filters").getByRole("combobox").focus(); await page.evaluate(() => document.activeElement.blur()); }],
    ["moves the page a little", async (page) => scrollPage(page, await page.evaluate(() => scrollY + 4))],
    ["points at a town on the map, and away again", async (page) => { for (const slug of ["loughton", null]) await page.evaluate((slug) => window.__forest.host.onPoint(slug), slug); }],
  ]) {
    test(`a reader who ${how} has all of the filters' time from then on, and the line round Pause begins again`, async ({ page }) => {
      await journeyAt(page, "filters");
      await page.clock.runFor(2500);
      const ring = () => pilot(page).evaluate((el) => Number(el.style.getPropertyValue("--gone")));
      const before = await ring();
      await act(page);
      await page.clock.runFor(1000);
      expect(await ring()).toBeLessThan(Math.min(0.12, before));
      await page.clock.runFor(7500);
      expect(await stageOn(page), "ten seconds").toBe("filters");
      await page.clock.runFor(8000);
      expect(await stageOn(page)).toBe("news");
    });
  }

  for (const [width, height] of [[320, 568], [360, 640], [390, 664], [844, 390], [768, 1024], [1404, 749]]) {
    test(`the opening at ${width}x${height} has a button that stops what moves in the forest, clear of all that there is to read and press`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await withForest(page);
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
      const stopped = () => page.evaluate(() => window.__forest.host.stopped());
      const it = await box(stopMoving(page));
      expect([it.right - it.left, it.bottom - it.top]).toEqual([44, 44]);
      expect(it.left >= 0 && it.right <= width && it.top >= 0 && it.bottom <= height).toBe(true);
      for (const q of [".cue", ".play", ".brand", ".head-link"]) expect(apart(it, await box(page.locator(q))), q).toBe(true);
      const lines = await page.locator(".hero-intro").evaluate((el) => [...el.querySelectorAll("h1, p")].flatMap((words) => {
        const range = document.createRange();
        range.selectNodeContents(words);
        return [...range.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
      }));
      expect(lines.every((line) => apart(it, line)), "the words").toBe(true);
      if (!await hasMouse(page)) expect(apart(it, await forestRoom(page)), "the towns' names").toBe(true);
      await stopMoving(page).click();
      expect(await stopped()).toBe(true);
      await startMoving(page).click();
      expect(await stopped()).toBe(false);
      await stopMoving(page).click();
      await openingPlay(page).click();
      expect(await stopped(), "Play sets all of it going").toBe(false);
      await expect(stopTurns(page)).toBeVisible();
      await expect(pilot(page).getByRole("button")).toHaveCount(3);
    });
  }

  for (const [width, height] of [[360, 640], [390, 664], [390, 844], [768, 1024], [320, 568]]) {
    const fits = width > 320;
    test(`at ${width}x${height} the opening's pause button is ${fits ? "beside Play at the foot, and goes up the page with it" : "under the header's link, as the three have no room on one line"}, and the journey's buttons are at the top right from the first stop`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await withForest(page);
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
      const row = async () => [await box(page.locator(".cue")), await box(openingPlay(page)), await box(stopMoving(page))];
      const [cue, play, it] = await row();
      if (fits) {
        expect(Math.abs(it.top - play.top)).toBeLessThan(1);
        expect(it.left - play.right, "as far from Play as Play is from the cue").toBeCloseTo(play.left - cue.right, 0);
        expect(cue.left).toBeGreaterThanOrEqual(16);
        expect(cue.left, "in the middle").toBeCloseTo(width - it.right, 0);
        await scrollPage(page, 60);
        const [, up, then] = await row();
        expect([Math.round(play.top - up.top), Math.round(it.top - then.top)]).toEqual([60, 60]);
      } else expect(it.top).toBeGreaterThanOrEqual((await box(page.locator(".head-link"))).bottom);
      await scrollToBeat(page, "nature");
      const { top, right } = await box(pilot(page));
      expect(top).toBeLessThan(20);
      expect(width - right).toBeLessThan(20);
      await expect(pilot(page).getByRole("button")).toHaveCount(3);
    });
  }

  test("what is stopped in the opening stays so as the reader goes on, and with reduced motion there is nothing to stop", async ({ page }) => {
    await withForest(page);
    await expect(pilot(page), "reduced motion").toBeHidden();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await stopMoving(page).click();
    await scrollToBeat(page, "nature");
    await expect(startTurns(page)).toBeVisible();
  });

  for (const [half, into, ends] of [["first", 300, "cows"], ["second", 800, "walks"]]) {
    test(`Pause in the ${half} half of a glide that goes by itself ends at the ${ends}, and stays there`, async ({ page }) => {
      await journeyAt(page, "cows");
      const at = () => page.evaluate(() => scrollY);
      const was = await at();
      for (let i = 0; i < 250 && await at() === was; i++) await page.clock.runFor(100);
      await page.clock.runFor(into);
      expect(await at()).toBeGreaterThan(was);
      await stopTurns(page).click();
      await page.mouse.move(1, 1);
      await page.clock.runFor(2500);
      expect(await stageOn(page)).toBe(ends);
      const rests = await at();
      if (ends === "cows") expect(Math.abs(rests - was), "as it was").toBeLessThan(5);
      await expect(startTurns(page)).toBeVisible();
      await page.clock.runFor(30000);
      expect(await at()).toBe(rests);
      await expect(stop(page, ends).locator("h2")).toBeInViewport({ ratio: 1 });
    });
  }

  test("Pause, Play and Pause again early in a glide that goes by itself go back to the card that was being read, and no further", async ({ page }) => {
    await journeyAt(page, "cows");
    const at = () => page.evaluate(() => scrollY);
    const was = await at();
    for (let i = 0; i < 250 && await at() === was; i++) await page.clock.runFor(100);
    await page.clock.runFor(200);
    expect(await at()).toBeGreaterThan(was);
    await stopTurns(page).click();
    await page.clock.runFor(100);
    await startTurns(page).click();
    await page.clock.runFor(100);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(3000);
    expect(await stageOn(page)).toBe("cows");
    expect(Math.abs(await at() - was), "as it was").toBeLessThan(5);
  });

  test("a phone that is turned in the middle of a glide comes to the stage where it is now", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await journeyAt(page, "tag");
    await nextStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(500);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => { await page.clock.runFor(200); return (await box(card(page, "cows"))).top; }).toBeLessThan(390);
    await page.clock.runFor(2500);
    expect(await stageOn(page)).toBe("cows");
    const { top, bottom } = await box(card(page, "cows"));
    expect(top).toBeGreaterThanOrEqual(-1);
    expect(bottom).toBeLessThanOrEqual(391);
  });

  test("a card taller than the screen holds the journey until its foot has been seen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await journeyAt(page, "cows");
    await nextStop(page).click();
    await previousStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(40000);
    expect(await stageOn(page)).toBe("cows");
    const past = (await box(card(page, "cows"))).bottom - 256;
    expect(past, "there is more to read").toBeGreaterThan(20);
    await scrollPage(page, await page.evaluate((by) => scrollY + by, past + 4));
    await goesOnFrom(page, "cows");
  });

  test("on a card taller than the screen another tab holds the journey until its own foot has been seen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await journeyAt(page, "nature");
    const past = async () => (await box(card(page, "nature"))).bottom - 256;
    const down = async (by) => {
      await scrollPage(page, await page.evaluate((by) => scrollY + by, by));
      await page.clock.runFor(600);
    };
    const all = await past() + 4;
    expect(all, "there is more to read").toBeGreaterThan(20);
    await down(all);
    await down(-all);
    await tab(page, "food").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(40000);
    expect(await stageOn(page)).toBe("food");
    await down(await past() + 4);
    await goesOnFrom(page, "food");
  });

  test("that the page goes on by itself is said once", async ({ page }) => {
    await journeyAt(page, "nature");
    await goesOnFrom(page, "nature");
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
    await nextStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(500);
    await expect(page.locator("#storyStatus")).toHaveText(await heading(page, "history"));
    await page.evaluate(() => document.activeElement.blur());
    await goesOnFrom(page, "history");
    await expect(page.locator("#storyStatus")).toHaveText("Looking for a bit of history?");
  });

  test("back to an opening that has no room for the cue, the keyboard is at its title", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await withForest(page);
    await expect(page.locator(".cue")).toBeHidden();
    await scrollToBeat(page, "nature");
    await previousStop(page).click();
    await expect(page.locator("#hero-title")).toBeFocused();
  });

  test("the walks are told by their heading once a walk is on, without its title that only the eye has", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "walks");
    await walkTile(page, 0).click();
    await nextStop(page).click();
    await expect(page.locator("#storyStatus")).toHaveText("What are you here for?");
    await previousStop(page).click();
    await expect(page.locator("#storyStatus")).toHaveText("Go for a walk Beta");
  });

  /* the herd that the forest has a way to, as it gives it */
  const wayIs = (page, metres, { own = true, seen = true } = {}) => page.evaluate(([metres, own, seen]) => { window.__forest.way = { from: "Loughton station", metres, own, seen }; }, [metres, own, seen]);
  const cowCard = (page) => stop(page, "cows").locator(".stop-card");
  const shownIn = (page, words) => cowCard(page).locator(words).evaluate((el) => Number(getComputedStyle(el).opacity));
  test("the cows are searched for, the way to them comes up, the camera goes along it and they are found, and anew for who comes back", async ({ page }) => {
    await withMotion(page);
    await expect.poll(() => page.evaluate(() => window.__forest.ways?.map(({ from }) => from))).toContain("Loughton station");
    await wayIs(page, 1912);
    for (const time of ["first", "second"]) {
      if (time === "first") {
        await scrollToBeat(page, "nature");
        await pause(page);
      }
      await scrollToBeat(page, "cows", 100);
      await page.clock.runFor(1300);
      const [typed, far] = [cowCard(page).locator(".typed"), cowCard(page).locator(".far")];
      await expect(typed, time).toHaveText("Search the forest");
      expect(await shownIn(page, ".find b")).toBe(0);
      expect(await page.evaluate(() => window.__forest.look.mix.slice(0, 2).some(([look]) => look.hunt))).toBe(true);
      await page.clock.runFor(2500);
      await expect(typed).toHaveText("cows");
      await page.clock.runFor(1500);
      await expect(far).toHaveText("1.9km · 23 min from Loughton station");
      await expect.poll(() => shownIn(page, ".far")).toBe(1);
      expect(await shownIn(page, ".find b"), "not found yet").toBe(0);
      await page.clock.runFor(9500);
      await expect.poll(() => shownIn(page, ".find b")).toBe(1);
      expect(await stageOn(page), "there is time to see them").toBe("cows");
      if (time === "second") break;
      await scrollToBeat(page, "nature", 1500);
    }
  });

  test("the way to the cows is as long as the app says that it is", async ({ page }) => {
    const source = (file, name) => new RegExp(`function ${name}\\([\\s\\S]*?\\n}`).exec(fs.readFileSync(path.join(__dirname, "..", "..", "js", file), "utf8"))[0];
    const app = new Function(`${source("normalize.js", "formatDistance")}\n${source("inspector.js", "walkTimeStr")}\nreturn (m) => formatDistance(m) + " · " + walkTimeStr(m).replace(/~/g, "");`)();
    await withForest(page);
    for (const metres of [50, 940, 999.6, 1912, 3000, 5020, 12400]) {
      await scrollToBeat(page, "tag");
      await wayIs(page, metres);
      await scrollToBeat(page, "cows");
      await expect(cowCard(page).locator(".far")).toHaveText(`${app(metres)} from Loughton station`);
    }
  });

  const LIVE = (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [{ serialNo: 12, position: { coordinates: [0.0757, 51.6398] } }] }) });
  test("a herd whose own pasture is off the map is given no distance", async ({ page }) => {
    await withForest(page, STAND_IN, LIVE);
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(1);
    await wayIs(page, 1912, { own: false });
    await scrollToBeat(page, "cows");
    await expect(cowCard(page).locator(".far")).toHaveText("Last reported near here");
    await expect(cowCard(page)).not.toContainText("km");
  });
  test("with no answer from the collars it is their pasture that is found, and nothing is said to have been reported", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "cows");
    await expect(cowCard(page).locator(".far")).toHaveText("Grazing in the forest");
    await scrollToBeat(page, "tag");
    await wayIs(page, 1912, { seen: false });
    await scrollToBeat(page, "cows");
    await expect(cowCard(page).locator(".find strong")).toHaveText("The longhorns’ pasture");
    await expect(cowCard(page).locator(".far")).toHaveText("1.9km · 23 min from Loughton station");
  });

  test("with reduced motion the cows are found from the start, and a screen reader has a sentence in place of the search", async ({ page }) => {
    await withForest(page);
    await wayIs(page, 1912);
    await scrollToBeat(page, "cows");
    await expect(cowCard(page).locator(".typed")).toHaveText("cows");
    await expect.poll(() => shownIn(page, ".find b")).toBe(1);
    await expect(cowCard(page).locator(".hunt")).toHaveAttribute("aria-hidden", "true");
    await expect(cowCard(page)).toContainText("Search for them in the app and it plots a walking route to where they were last reported.");
    await expect(stop(page, "cows").getByRole("link", { name: "See the cows on the map" })).toHaveAttribute("href", "/nearby/cows/");
  });

  for (const [width, height] of [[320, 568], [390, 664], [390, 844], [1404, 749], [1710, 980]]) {
    test(`the cows' card stays as high at ${width}x${height} while they are searched for, with room for all of its words`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await wayIs(page, 1912);
      const high = [];
      const measure = async () => high.push(await cowCard(page).evaluate((card) => card.offsetHeight));
      await measure();
      await scrollToBeat(page, "cows");
      await pause(page);
      for (let i = 0; i < 5; i++) {
        await page.clock.runFor(3200);
        await measure();
      }
      expect(new Set(high).size, String(high)).toBe(1);
      const over = await cowCard(page).locator(".hunt").evaluate((el) => [...el.querySelectorAll("*")].filter((o) => o.scrollWidth > o.clientWidth + 1 && getComputedStyle(o).display !== "inline").map((o) => o.className));
      expect(over).toEqual([]);
      if (width < 900) await expect.poll(() => shownIn(page, ".longhorns")).toBe(0);
      else expect(await shownIn(page, ".longhorns")).toBe(1);
    });
  }

  test("without the forest the cows' card has its photograph and its words, and no search", async ({ page }) => {
    await page.goto("/");
    await expect(cowCard(page).locator(".hunt")).toBeHidden();
    await expect(cowCard(page).locator(".longhorns img")).toBeVisible();
  });

  test("the longhorns stay for as long as their words take to read", async ({ page }) => {
    await journeyAt(page, "cows");
    const gone = () => pilot(page).evaluate((el) => Number(el.style.getPropertyValue("--gone")));
    const before = await gone();
    await page.clock.runFor(3000);
    const words = (await stop(page, "cows").locator("h2, .stop-card > p").allTextContents()).join(" ").trim().split(/\s+/).length;
    expect(3000 / (await gone() - before)).toBeGreaterThan(words * 240 + 1000);
  });

  test("Scroll to explore is as high as the button beside it, and the walks' button begins its line where it has one of its own", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    const [cue, play] = [await box(page.locator(".cue")), await box(openingPlay(page))];
    expect([cue.top, cue.bottom]).toEqual([play.top, play.bottom]);
    await scrollToBeat(page, "walks");
    const [lead, swap] = [await box(stop(page, "walks").locator(".lead")), await box(stop(page, "walks").getByRole("button", { name: /^See the other/ }))];
    expect(swap.left).toBeCloseTo(lead.left, 0);
  });

  test("a stop that has been scrolled to by hand has all of its time from then on", async ({ page }) => {
    await journeyAt(page, "cows");
    for (let i = 0; i < 6; i++) {
      await scrollPage(page, await page.evaluate((by) => scrollY + by, i % 2 ? -12 : 12));
      await page.clock.runFor(4000);
      expect(await stageOn(page)).toBe("cows");
    }
    await goesOnFrom(page, "cows");
  });

  test("with reduced motion the journey never goes on by itself, and the buttons are the ones for the stops before and after", async ({ page }) => {
    await page.clock.install();
    await withForest(page);
    await expect(page.getByRole("button", { name: "Play", exact: true })).toHaveCount(0);
    await scrollToBeat(page, "nature");
    await page.clock.runFor(60000);
    expect(await stageOn(page)).toBe("nature");
    await expect(pilot(page).getByRole("button")).toHaveCount(2);
    await nextStop(page).click();
    expect(await stageOn(page), "at once").toBe("food");
    await previousStop(page).click();
    expect(await stageOn(page)).toBe("nature");
  });

  test("back, pause and on are in one place at every stop, a finger wide and clear of the card, and go stage by stage", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "nature");
    const places = new Set();
    for (const name of STOPS.slice(1)) {
      await expect.poll(() => stageOn(page), name).toBe(name);
      const it = await box(nextStop(page));
      places.add(JSON.stringify(it));
      expect([it.right - it.left, it.bottom - it.top], name).toEqual([44, 44]);
      const whole = await box(pilot(page));
      if (name !== "news") expect(apart(whole, await box(page.locator(".story-stops > .here > *").first())), `${name}: clear of the card`).toBe(true);
      /* nothing of the stop, no name or pin, is behind them */
      const room = await forestRoom(page);
      if (name !== "news") expect(room.top >= whole.bottom || room.bottom <= whole.top, `${name}: clear of the map's part`).toBe(true);
      await expect(page.locator("#storyStatus"), "it is said where the reader is").toHaveText(name === "nature" ? "" : await heading(page, name));
      if (name !== "news") await nextStop(page).click();
    }
    expect([...places]).toHaveLength(1);
    await expect(nextStop(page), "the keyboard keeps its place").toBeFocused();
    for (const name of [...STOPS].reverse().slice(1)) {
      await previousStop(page).click();
      await expect.poll(() => stageOn(page), name).toBe(name);
    }
    await expect(pilot(page)).toBeHidden();
    await expect(page.locator(".cue"), "and is not lost in the opening").toBeFocused();
  });

  /* Safari alone gives a drawing between two edges the size of the whole button. This suite runs in Chromium, which does not, so here it is only held
     that the line's size and place are right */
  test("the line round Pause and Play has its middle on the button, and is inside the pill", async ({ page }) => {
    await journeyAt(page, "cows");
    for (const button of [stopTurns, startTurns]) {
      const [knob, ring, pill] = [await box(button(page)), await box(button(page).locator(".ring")), await box(pilot(page))];
      expect([ring.right - ring.left, ring.bottom - ring.top]).toEqual([36, 36]);
      expect([ring.left + ring.right, ring.top + ring.bottom]).toEqual([knob.left + knob.right, knob.top + knob.bottom]);
      expect([ring.left > pill.left, ring.top > pill.top, ring.right < pill.right, ring.bottom < pill.bottom]).toEqual([true, true, true, true]);
      if (button === stopTurns) await stopTurns(page).click();
    }
  });

  for (const [what, act] of [
    ["touch", (page) => finger(page, "touchstart")],
    ["turn of the wheel", (page) => page.evaluate(() => document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true })))],
    ["key", (page) => page.keyboard.press("Escape")],
  ]) {
    test(`a glide from stop to stop is gentle at both ends, takes a second, and a ${what} ends it at once`, async ({ page }) => {
      await journeyAt(page, "cows");
      const at = () => page.evaluate(() => scrollY);
      const from = await at();
      await nextStop(page).click();
      await page.mouse.move(1, 1);
      const steps = [];
      for (let i = 0; i < 6; i++) {
        const was = await at();
        await page.clock.runFor(200);
        steps.push(await at() - was);
      }
      const whole = steps.reduce((all, by) => all + by, 0);
      expect(steps[0] / whole, "it sets out slowly").toBeLessThan(0.12);
      expect(steps[2] / whole, "and is fastest in the middle").toBeGreaterThan(0.2);
      expect(await stageOn(page)).toBe("walks");
      await previousStop(page).click();
      await page.clock.runFor(400);
      await act(page);
      const stands = await at();
      expect(stands).toBeGreaterThan(from);
      await page.clock.runFor(1500);
      expect(await at()).toBe(stands);
    });
  }

  test("from one tab to the next the words go out sideways and the new ones come in, the way that the reader goes, and the card stands still", async ({ page }) => {
    await journeyAt(page, "nature");
    const at = () => page.evaluate(() => {
      const left = (el) => Math.round(el.getBoundingClientRect().left);
      const card = document.querySelector(".stop-turns.here .turns-card");
      return [card, ...card.querySelectorAll(".stop h2")].map(left).map((x, _, [first]) => x - first);
    });
    const rests = await at();
    /* how far the picture on the card's edge comes down over the tabs */
    const over = () => page.evaluate(() => document.querySelector('.stop[data-stop="nature"] .stand').getBoundingClientRect().bottom - document.querySelector(".stop-turns.here .turns-card").getBoundingClientRect().top);
    const { left, top } = await box(card(page, "nature"));
    await page.evaluate(() => { for (const el of document.querySelectorAll(".turns-card .stop, .turns-card .stop-card > *")) el.animate = (animate => function (...how) { const a = animate.apply(this, how); a.pause(); (window.__slides ||= []).push(a); return a; })(el.animate); });
    const half = () => page.evaluate(() => window.__slides.splice(0).map((a) => { a.currentTime = 140; return a.effect.getTiming().duration; }).filter((ms, i, all) => all.indexOf(ms) === i));
    await tab(page, "food").click();
    expect(await half(), "as long as the design has it").toEqual([await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-slow")))]);
    expect(await over(), "the picture of the one that goes fades where it stands").toBeLessThan(8);
    const [, nature, food] = await at();
    expect([nature < -40, food > 40], "on").toEqual([true, true]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => document.getAnimations().forEach((a) => { if (a.id === "slide") a.finish(); }));
    expect((await at())[2]).toBe(rests[2]);
    await tab(page, "nature").click();
    await half();
    const back = await at();
    expect([back[1] < -40, back[2] > 40], "and back").toEqual([true, true]);
    expect(await box(card(page, "nature"))).toMatchObject({ top: expect.closeTo(top, 0) });
    expect(left).toBeGreaterThanOrEqual(0);
  });

  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1710, 900]]) {
    test(`at ${width}x${height} words that go out and come in are not seen beside the card, nor beside the walks' lists, and the page does not go sideways`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      /* all that has just begun to slide, taken to `ms`: how far beside `box` the words reach, and what of them is there to be seen or touched */
      const beside = (box, ms) => page.evaluate(([box, ms]) => {
        const moving = document.getAnimations().filter((a) => a.id === "slide");
        for (const a of moving) { a.pause(); a.currentTime = ms; }
        const words = [...new Set(moving.filter((a) => a.effect.getKeyframes()[0].transform).map((a) => a.effect.target))];
        const all = document.head.appendChild(document.createElement("style"));
        all.textContent = ".story * { pointer-events: auto !important; }";
        const { left, right, top, bottom } = words[0].closest(box).getBoundingClientRect();
        const seen = new Set();
        let inside = 0;
        const at = (x, y) => document.elementsFromPoint(x, y).filter((el) => words.some((part) => part.contains(el)));
        for (let y = Math.max(top, 0) + 1; y < Math.min(bottom, innerHeight); y += 4) {
          for (const x of [left - 12, left - 6, left - 2, right + 2, right + 6, right + 12]) for (const el of at(x, y)) seen.add(el.tagName);
          for (let x = left + 2; x < right; x += 20) inside += at(x, y).length;
        }
        all.remove();
        const rects = words.map((el) => el.getBoundingClientRect());
        return { out: rects.some((r) => r.left < left - 12 || r.right > right + 12), inside: inside > 0, seen: [...seen], sideways: document.documentElement.scrollWidth > innerWidth || scrollX !== 0 };
      }, [box, ms]);
      const cut = { out: true, inside: true, seen: [], sideways: false };
      const rests = async (box) => {
        await page.evaluate(() => document.getAnimations().forEach((a) => { if (a.id === "slide") a.finish(); }));
        expect(await page.evaluate((box) => [...document.querySelectorAll(`${box}, ${box} .stop, ${box} .stop-card > :not(.sights), ${box} > .walk-way`)].filter((el) => getComputedStyle(el).clipPath !== "none" || el.style.clipPath).length, box), "nothing is cut once they stand").toBe(0);
      };
      await scrollToBeat(page, "nature");
      await pause(page);
      await page.clock.runFor(1500);
      for (const name of ["food", "nature"]) {
        await tab(page, name).click();
        for (const ms of [70, 140, 210]) expect(await beside(".turns-card", ms), `${name}, ${ms} ms`).toEqual(cut);
        await rests(".turns-card");
      }
      await scrollToBeat(page, "walks", 1500);
      for (const n of [1, 0]) {
        await walkTile(page, n).click();
        expect(await beside(".walk-ways", 140), `walk ${n}`).toEqual(cut);
        await rests(".walk-ways");
      }
    });
  }

  /* Safari alone paints a card that clips its sides no further up than its own shadow goes, and cuts the picture off there. This suite runs in
     Chromium, which does not, so here it is held that nothing round the picture clips at all */
  test("nothing round the picture that stands on a shared card can cut it off", async ({ page }) => {
    await withForest(page);
    for (const name of Object.keys(TABS)) {
      await scrollToStop(page, name);
      expect(await stop(page, name).locator(".stand").evaluate((picture) => {
        const cuts = [];
        for (let el = picture.parentElement; !el.matches(".story"); el = el.parentElement) {
          const { overflowX, overflowY, clipPath, contain } = getComputedStyle(el);
          if ([overflowX, overflowY, clipPath, contain].join() !== "visible,visible,none,none") cuts.push(`${el.className}: ${overflowX} ${overflowY} ${clipPath} ${contain}`);
        }
        return cuts;
      }), name).toEqual([]);
    }
  });

  test("at a turn the tab, the words and the signs change in the same moment", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "nature");
    await expect.poll(() => lastLit(page)).toBe("wild");
    const at = await page.evaluate(() => {
      const beat = document.querySelector(".stop-turns.here");
      const [nature, , history] = beat.querySelectorAll(".turn-tabs button");
      const on = getComputedStyle(nature).color;
      history.click();
      return {
        words: [...beat.querySelectorAll(".stop")].map((el) => getComputedStyle(el).opacity).join(),
        lines: [nature, history].map((tab) => getComputedStyle(tab, "::after").opacity).join(),
        colour: getComputedStyle(history).color === on,
        signs: window.__forest.lit.at(-1)[0],
      };
    });
    expect(at).toEqual({ words: "0,0,1", lines: "0,1", colour: true, signs: "history" });
  });

  test("from a tab that has been pressed the journey goes on, and a card that is come back to from above begins with its first", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "food");
    await page.mouse.move(1, 1);
    await page.clock.runFor(4000);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await page.clock.runFor(4500);
    await expect(tab(page, "history")).toHaveAttribute("aria-pressed", "true");
    await scrollToBeat(page, "start");
    await scrollToBeat(page, "nature");
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
  });

  test("a kind of place that has been pressed holds the journey there, until it is put away or Play is pressed", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "nature");
    const ponds = stop(page, "nature").getByRole("button", { name: /ponds and streams/ });
    await ponds.click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(20000);
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    expect(await lastLit(page)).toBe("ponds_streams");
    await startTurns(page).click();
    await expect(stopTurns(page)).toBeVisible();
    await page.mouse.move(1, 1);
    await page.clock.runFor(8000);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await scrollToBeat(page, "start");
    await scrollToBeat(page, "nature");
    await ponds.click();
    await expect(startTurns(page)).toBeVisible();
    await ponds.click();
    await expect(stopTurns(page), "put away again").toBeVisible();
  });

  test("the turns go on when the page is scrolled under a mouse lying still, and wait for one that moves over the card", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "nature");
    const { left, top } = await box(card(page, "nature"));
    await scrollToBeat(page, "start");
    await page.mouse.move(left + 60, top + 60);
    await scrollToBeat(page, "nature");
    await page.clock.runFor(7000);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(left + 70 + i * 4, top + 66);
      await page.clock.runFor(3000);
    }
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    /* one that is left lying there counts for four seconds more */
    await page.clock.runFor(8000);
    await expect(tab(page, "history")).toHaveAttribute("aria-pressed", "true");
  });

  test("tabbing on from the nature card shows the food card, which stays while the keyboard is in it", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "nature");
    await stop(page, "nature").getByRole("link", { name: "See nature on the map" }).focus();
    await page.keyboard.press("Tab");
    await expect(stop(page, "food").locator(":focus")).toHaveCount(1);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await expect(stop(page, "food")).toHaveCSS("opacity", "1");
    await page.clock.runFor(20000);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
  });

  test("the train passes its stations, and the tag is typed in, filled in and paid for, by themselves", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "train");
    const station = stop(page, "train").locator(".next-stop strong");
    await expect(station).toHaveText("Leytonstone");
    /* the Underground's sign is in line with the name, and over the name of the same station on the line, and says nothing to a screen reader */
    const sign = stop(page, "train").locator(".next-stop img");
    await expect(sign).toHaveAttribute("alt", "");
    await expect.poll(() => sign.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    const [at, name] = [await box(sign), await box(station)];
    expect(at.right - at.left).toBe(20);
    expect(Math.abs((at.top + at.bottom - name.top - name.bottom) / 2)).toBeLessThan(4);
    const signed = () => stop(page, "train").locator(".rail-line li").evaluateAll((all) => all.filter((li) => getComputedStyle(li.querySelector("i")).backgroundImage.includes("underground.png")).map((li) => li.dataset.station));
    await page.clock.runFor(5000);
    await expect(station).toHaveText("Snaresbrook");
    expect(await signed()).toEqual(["Snaresbrook"]);
    await page.clock.runFor(5500);
    await expect(station).toHaveText("Woodford");
    const tag = stop(page, "tag");
    await expect(tag.locator(".typed")).toHaveText("Tag number");
    await scrollToStop(page, "tag");
    await expect(tag.locator(".said")).toHaveCSS("opacity", "0");
    await page.clock.runFor(9000);
    await expect(tag.locator(".typed")).toHaveText("6664");
    await expect(tag.locator("dd").first()).toHaveCSS("opacity", "1");
    await expect(tag.locator(".said")).toHaveText("It’s there. 1 coin for you");
  });

  for (const [width, height, share] of [[390, 664, 0], [390, 664, 0.75], [1404, 749, 0.75]]) {
    test(`a reader who has the tagged tree's record ${share ? "coming up from the foot of the screen" : "before them"} as the forest comes keeps it whole, and sees it typed in when they come again, at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const come = await withForestHeld(page);
      const tag = stop(page, "tag");
      if (share) await scrollNear(page, "tag", share);
      else await scrollToBeat(page, "tag");
      await expect(tag.locator(".typed")).toBeInViewport({ ratio: 1 });
      /* what there is to read in every frame from now on: the number, and how faint the faintest part of the record is */
      await tag.evaluate((el) => {
        window.__read = new Set();
        const look = () => {
          window.__read.add(`${el.querySelector(".typed").textContent}, ${Math.min(...[...el.querySelectorAll("dd, .reign > *, .check")].map((one) => Number(getComputedStyle(one).opacity)))}`);
          requestAnimationFrame(look);
        };
        look();
      });
      await come();
      await expectOn(page, share ? "trees" : "tag");
      await scrollToBeat(page, "tag");
      await expect.poll(() => lookedAt(page)).toMatchObject({ tagged: true });
      expect(await page.evaluate(() => [...window.__read])).toEqual(["6664, 1"]);
      await scrollToBeat(page, "cows");
      await scrollToBeat(page, "tag");
      await expect(tag.locator(".typed")).toHaveText("Tag number");
      await expect(tag.locator(".typed")).toHaveText("6664");
    });
  }

  /* the tagged tree, with two figures of its number typed in, on a clock that stands */
  async function withHalfTheNumber(page) {
    await withMotion(page);
    await scrollToBeat(page, "tag");
    await pause(page);
    await expect(async () => {
      await page.clock.runFor(60);
      await expect(stop(page, "tag").locator(".typed")).toHaveText("66", { timeout: 50 });
    }).toPass();
  }

  test("a reader who goes back up while the number is typed in is not left with half of it, and the card is empty when it comes up again", async ({ page }) => {
    await withHalfTheNumber(page);
    const typed = stop(page, "tag").locator(".typed");
    await scrollNear(page, "tag", 0.75);
    await page.clock.runFor(200);
    await expectOn(page, "trees");
    await expect(typed).toBeInViewport({ ratio: 1 });
    await expect(typed).toHaveText("6664");
    await expect(stop(page, "tag").locator(".said")).toHaveText("It’s there. 1 coin for you");
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    /* and has it as it is for as long as they can see it */
    await scrollToBeat(page, "tag", 3000);
    await expect(typed).toHaveText("6664");
    await scrollToBeat(page, "trees", 200);
    await scrollNear(page, "tag", 0.75);
    await page.clock.runFor(200);
    await expect(typed, "it is still to be typed in").toHaveText("Tag number");
    await scrollToBeat(page, "tag", 6000);
    await expect(typed).toHaveText("6664");
  });

  test("on paper the tagged tree's number is whole beside its record, while it is typed in and once the reader has gone on", async ({ page }) => {
    await withHalfTheNumber(page);
    const number = stop(page, "tag").locator(".ask span:visible");
    await expect(number).toHaveText("66");
    await page.emulateMedia({ media: "print" });
    await expect(number).toHaveText("6664");
    await expect(stop(page, "tag").locator(".ask > i"), "nor the cursor").toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await expect(number).toHaveText("66");
    await scrollToBeat(page, "cows", 500);
    await page.emulateMedia({ media: "print" });
    await expect(number).toHaveText("6664");
  });

  test("while the tag's number is typed in, the record has a quiet bar in the place of each value that is still to come, and the card keeps its height", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "tag");
    await pause(page);
    const tag = stop(page, "tag");
    /* how much of its bar each row of the record has to be seen, and nothing where it has none */
    const bars = () => tag.evaluate((el) => [...el.querySelectorAll("dl div, .reign, .check")].map((row) => {
      const { content, width, opacity } = getComputedStyle(row, "::after");
      return content !== "none" && parseFloat(width) > 30 ? Number(opacity) : 0;
    }));
    const high = async () => { const { top, bottom } = await box(tag.locator(".stop-card")); return bottom - top; };
    const before = await high();
    expect(await bars()).toEqual([1, 1, 1, 1, 1]);
    await page.clock.runFor(9000);
    await page.clock.resume();
    await expect(tag.locator(".said")).toHaveCSS("opacity", "1");
    await expect.poll(bars).toEqual([0, 0, 0, 0, 0]);
    expect(await high()).toBe(before);
  });

  test("a reader who goes on to the map while the coin is in the air has it in the card as they come back", async ({ page }) => {
    await withMotion(page, STAND_IN.replace("tag: () => null", "tag: () => ({ at: [120, 120], wide: 40 })"));
    await scrollToBeat(page, "tag");
    await pause(page);
    await expect(async () => {
      await page.clock.runFor(200);
      await expect(page.locator(".story-purse > *")).not.toHaveCount(0, { timeout: 50 });
    }).toPass();
    await expect(stop(page, "tag").locator(".said")).toHaveText("Check it’s there, win a coin");
    /* no page comes, so this one stays, and is shown again as the browser does it with one that it has kept */
    await page.route(/\/(nearby|places)\//, (route) => route.fulfill({ status: 204, body: "" }));
    await stop(page, "tag").locator(".cta-btn").click();
    await expect(page.locator(".story")).toHaveClass(/\bis-leaving\b/);
    await page.clock.runFor(1000);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
    await expect(stop(page, "tag").locator(".said")).toHaveText("It’s there. 1 coin for you");
  });

  test("with reduced motion nothing plays by itself: each stop is at its end at once, and no coin flies", async ({ page }) => {
    await page.clock.install();
    await withForest(page);
    await scrollToBeat(page, "nature");
    await page.clock.runFor(20000);
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /the movement/ }), "nothing to stop").toHaveCount(0);
    await tab(page, "history").click();
    await expect(stop(page, "history")).toHaveCSS("opacity", "1");
    expect(await lastLit(page)).toBe("history");
    await scrollToStop(page, "train");
    await expect(stop(page, "train").locator(".next-stop strong")).toHaveText("Woodford");
    await scrollToStop(page, "tag");
    expect(await lookedAt(page)).toMatchObject({ tagged: true });
    await expect(stop(page, "tag").locator(".typed")).toHaveText("6664");
    await expect(stop(page, "tag").locator(".said")).toHaveText("It’s there. 1 coin for you");
    await expect(page.locator(".story-coin")).toHaveCount(0);
    await scrollToStop(page, "walks");
    await page.clock.runFor(20000);
    await expect(walkTile(page, 0)).toHaveAttribute("aria-pressed", "true");
  });

  /* every stop has a card of its own, one under another */
  async function expectOwnCards(page) {
    let foot = -Infinity;
    for (const name of STOPS) {
      await expect(stop(page, name)).toHaveCSS("opacity", "1");
      const { y, height } = await card(page, name).boundingBox();
      expect(y, name).toBeGreaterThanOrEqual(foot);
      foot = y + height;
    }
  }
  for (const javaScriptEnabled of [true, false]) {
    test(`without the forest every stop has a card of its own, one under another, ${javaScriptEnabled ? "with" : "without"} JavaScript`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled, baseURL });
      const page = await context.newPage();
      try {
        await page.goto("/");
        await expect(page.locator(".turn-tabs")).toHaveCount(0);
        await expectOwnCards(page);
      } finally {
        await context.close();
      }
    });
  }

  /* the page as it is until the story's script has come, which it does with the function that this gives */
  async function beforeScript(page) {
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    const come = await holdBack(page, "**/assets/home/story.js");
    await page.goto("/", { waitUntil: "commit" });
    await page.locator("#signupForm").waitFor({ state: "attached" });
    return come;
  }
  test("until the story's script has come the cards that share a screen show the first of their stops, and the walks the first of their lists", async ({ page }) => {
    const come = await beforeScript(page);
    await page.locator("#nature").evaluate((el) => el.scrollIntoView());
    await expect(stop(page, "nature").locator("h2")).toBeInViewport({ ratio: 1 });
    await expect.poll(() => reach(page, "nature"), "its button can be pressed").toBe(true);
    const seen = (what) => page.locator(what).evaluateAll((all) => all.map((el) => Number(getComputedStyle(el).opacity)));
    expect(await seen(".turns-card > .stop")).toEqual([1, 0, 0, 1, 0]);
    expect(await seen('[data-stop="walks"] .walk-ways > *')).toEqual([1, 0]);
    come();
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    await expect(stop(page, "nature")).toHaveCSS("opacity", "1");
  });

  test("an error while the story's script starts leaves the plain page, with a card for every stop and no button that does nothing", async ({ page }) => {
    /* the last thing that it sets up */
    await page.addInitScript(() => {
      window.__homeForest3dForce = true;
      window.ResizeObserver = class { constructor() { throw new Error("there is none here"); } };
    });
    await page.goto("/");
    await expectOwnCards(page);
    await expect(page.locator(".story :is(.turn-tabs, .knob, .swap)")).toHaveCount(0);
  });

  test("on paper every stop is there whole, one under another and in the light colours, wherever the reader is", async ({ page }) => {
    await page.emulateMedia({ media: "print", colorScheme: "light", reducedMotion: "no-preference" });
    await withForest(page);
    const colours = () => page.evaluate(() => [".stop-card h2", ".fact", ".join h2", ".rest-card"].map((q) => getComputedStyle(document.querySelector(q))).map((is) => `${is.color} on ${is.backgroundColor}`));
    const light = await colours();
    /* opened anew, since cards that go from paper to the screen are still finding their places */
    await page.emulateMedia({ media: "screen", colorScheme: "dark" });
    await page.reload();
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
    await scrollToBeat(page, "walks");
    await page.emulateMedia({ media: "print" });
    expect(await colours()).toEqual(light);
    await expectOwnCards(page);
    const lists = await page.locator(".walk-ways ol").evaluateAll((all) => all.map((list) => list.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
    expect(lists).toHaveLength(3);
    for (let i = 1; i < lists.length; i++) expect(lists[i].top).toBeGreaterThan(lists[i - 1].bottom);
    /* no words are faint, in the story or below it */
    const faint = await page.locator("main :is(h1, h2, h3, p, dd, li)").evaluateAll((all) => all.filter((el) => el.getClientRects().length).filter((el) => {
      for (let at = el; at; at = at.parentElement) if (getComputedStyle(at).opacity !== "1") return true;
      return false;
    }).map((el) => el.textContent.trim().slice(0, 40)));
    expect(faint).toEqual([]);
    /* nature is lit on the map, and the filters have their own total all the same */
    await scrollToBeat(page, "nature");
    await expect.poll(() => lastLit(page)).toBe("history");
    await expect(stop(page, "filters").locator(".lead")).toHaveText(/^3\d,\d{3} places and features$/);
    /* a sheet of A4 is as narrow as a phone on its side, and still has the words that a phone has no room for */
    await page.setViewportSize({ width: 718, height: 1016 });
    for (const words of [".hero-sub", ".longhorns figcaption"]) {
      const { width, height } = (await page.locator(words).boundingBox()) || {};
      expect(width > 200 && height > 12, words).toBe(true);
    }
  });

  test("a button into the map fades the cards before it goes, and Back brings the page back as it was", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "food");
    await staysHere(page);
    const link = stop(page, "food").getByRole("link", { name: "See food and drink on the map" });
    const fading = page.waitForFunction(() => document.querySelector(".story.is-leaving"));
    await link.click();
    await fading;
    await expect(page).toHaveURL(/\/nearby\/food\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/#food$/);
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
    await expect(stop(page, "food").getByRole("link", { name: "See food and drink on the map" })).toBeVisible();
  });

  test("a reader whose page into the map does not come has the cards and the camera again after a few seconds", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "cows");
    await page.route("**/nearby/cows/", (route) => route.fulfill({ status: 204, body: "" }));
    await stop(page, "cows").getByRole("link", { name: "See the cows on the map" }).click();
    await expect(page.locator(".story")).toHaveClass(/\bis-leaving\b/);
    await page.clock.runFor(3000);
    await expect(page.locator(".story-stops")).toHaveCSS("opacity", "0");
    await page.clock.runFor(5000);
    await expect(page.locator(".story-stops")).toHaveCSS("opacity", "1");
    await expect.poll(() => lookedAt(page)).toMatchObject({ herd: true });
    await scrollToBeat(page, "walks", 2500);
    await expect.poll(() => lookedAt(page)).toMatchObject({ walk: 0 });
  });

  test("a page that is opened at the sign-up ends on its form, with the cards joined and the forest there", async ({ page }) => {
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/#signup");
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await expectOn(page, "news");
    await expect(page.getByLabel("Email address")).toBeInViewport({ ratio: 1 });
  });

  test("Back from the sign-up comes to the walks, where the reader pressed Join the beta", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "walks");
    const at = () => page.evaluate(() => scrollY);
    const from = await at();
    await stop(page, "walks").getByRole("link", { name: "Join the beta to walk them" }).click();
    await expectOn(page, "news");
    await page.goBack();
    await expectOn(page, "walks");
    expect(Math.abs(await at() - from)).toBeLessThan(4);
  });

  for (const [width, height] of [[390, 664], [1404, 749]]) {
    test(`Enter on Join the beta at the walks takes the keyboard into the sign-up at ${width}x${height}, with its heading and its field in view`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToBeat(page, "walks");
      await stop(page, "walks").getByRole("link", { name: "Join the beta to walk them" }).focus();
      await page.keyboard.press("Enter");
      await expectOn(page, "news");
      for (const next of ["See a sample", "Email address"]) {
        await page.keyboard.press("Tab");
        await expect(page.locator("#signup").getByRole(next === "Email address" ? "textbox" : "link", { name: next })).toBeFocused();
        await expectOn(page, "news");
        await expect(page.getByRole("heading", { name: "Be one of the first in" })).toBeInViewport({ ratio: 1 });
        await expect(page.getByLabel("Email address")).toBeInViewport({ ratio: 1 });
      }
    });
  }

  for (const [width, height] of [[390, 664], [844, 390], [1404, 749]]) {
    test(`Back from a town comes to the stop that the reader left at ${width}x${height}, though the page is loaded anew`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width, height });
      await emptyApp(page);
      await withForest(page);
      for (const [name, town] of [["woodford", "Woodford"], ["loughton", "Loughton"], ["filters", "Loughton"]]) {
        if (name !== "filters") await scrollToHalf(page, name === "loughton");
        else {
          await scrollToBeat(page, name);
          /* a mouse is still where it pressed the other button, and this one would be on its way up under it */
          await page.mouse.move(0, 0);
          await stop(page, name).getByRole("combobox").selectOption("Loughton");
        }
        await expectOn(page, name);
        /* The button is pressed once the words stand: one that is still coming in is not there to be pressed, and the test's own mouse would scroll
           the page to look for it */
        await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.id === "slide").length), "the words stand").toBe(0);
        await stop(page, name).getByRole("link", { name: `Go into ${town}` }).click();
        await expect(page).toHaveURL(new RegExp(`/places/${town.toLowerCase()}/$`));
        await page.goBack();
        await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
        expect(await page.evaluate(() => window.__forest.looks), "the page has been loaded anew").toBeLessThan(200);
        await expectOn(page, name);
        if (name !== "woodford") continue;
        /* all of the card is there to be read */
        for (const what of ["h2", ".lead", ".facts", ...(height < 600 ? [] : ["[data-sight] >> nth=0", "[data-sight] >> nth=1"]), ".go", ".more"]) await expect(stop(page, name).locator(what), what).toBeInViewport({ ratio: 1 });
        await expect(tab(page, name)).toBeInViewport({ ratio: 1 });
        await expect(stop(page, name)).toHaveCSS("opacity", "1");
      }
    });
  }

  /* ---------- the address says where the reader is ---------- */
  const addressOf = (name) => (name === "start" ? "" : `#${name === "news" ? "signup" : name}`);
  const hashOf = (page) => page.evaluate(() => location.hash);
  const covered = (page) => expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
  /* the homepage opened anew at an address, with the forest */
  async function openedAt(page, hash) {
    await page.goto(`/?anew=${encodeURIComponent(hash)}${hash}`);
    await covered(page);
  }

  test("a refresh at any stop comes back to that stop, with its tab and in the same place, as the address says it", async ({ page }) => {
    test.setTimeout(90_000);
    await withForest(page);
    await openedAt(page, "");
    const entries = await page.evaluate(() => { history.replaceState({ mine: 1 }, ""); return history.length; });
    for (const name of STOPS) {
      if (name === "loughton") await scrollToHalf(page, true);
      else await scrollToBeat(page, name);
      if (["nature", "food", "history"].includes(name)) await tab(page, name).click();
      await expectOn(page, name);
      await expect.poll(() => hashOf(page), name).toBe(addressOf(name));
      const from = await page.evaluate(() => scrollY);
      await page.reload();
      await covered(page);
      await expectOn(page, name);
      expect(Math.abs(await page.evaluate(() => scrollY) - from), name).toBeLessThan(4);
      if (TABS[name]) await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
      await expect(stop(page, name)).toHaveCSS("opacity", "1");
      expect(await page.evaluate(() => [location.search, history.state?.mine, history.length, sessionStorage.length]), name).toEqual(["?anew=", 1, entries, 0]);
    }
  });

  test("a refresh in the middle of the ride has the train at Loughton, where the address says the reader is", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToHalf(page, false);
    await expectOn(page, "woodford");
    await tab(page, "loughton").click();
    await expect.poll(() => hashOf(page)).toBe("#loughton");
    await expect.poll(() => lookedAt(page), "the train is on its way").toHaveProperty("ride");
    await page.reload();
    await covered(page);
    await expectOn(page, "loughton");
    await expect.poll(() => lookedAt(page)).toMatchObject({ towns: ["loughton"], train: ["main", "Loughton"] });
    await expect(page.locator(".turn-tabs button[data-to=loughton]")).toHaveAttribute("aria-pressed", "true");
  });

  test("a page that is opened at a stop is there at once, before its forest is, and waits there for the reader", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    const come = await holdBack(page, "**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/#history", { waitUntil: "domcontentloaded" });
    await expectOn(page, "history");
    await expect(stop(page, "history").getByRole("heading", { name: "Looking for a bit of history?" })).toBeInViewport({ ratio: 1 });
    come();
    await covered(page);
    await expectOn(page, "history");
    await expect.poll(() => lastLit(page)).toBe("history");
  });

  test("an address that names nothing here is the opening, and is not kept", async ({ page }) => {
    await withForest(page);
    await openedAt(page, "#nowhere");
    await expectOn(page, "start");
    await expect.poll(() => hashOf(page)).toBe("");
    /* nor does one that is typed in move the page */
    await scrollToBeat(page, "cows");
    await expect.poll(() => hashOf(page)).toBe("#cows");
    await page.evaluate(() => { location.hash = "#%E0%A4%A"; });
    await expect.poll(() => hashOf(page)).toBe("#cows");
    await expectOn(page, "cows");
  });

  test("a changed address goes to its stop at once, with the train there, and Back to the one before", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await covered(page);
    await scrollToStop(page, "food");
    await expect.poll(() => hashOf(page)).toBe("#food");
    await page.evaluate(() => { location.hash = "#loughton"; });
    await expectOn(page, "loughton");
    /* the keyboard was at the tab, and goes along */
    await expect(stop(page, "loughton").getByRole("heading", { name: "Loughton", exact: true })).toBeFocused();
    expect(await page.evaluate(() => JSON.stringify(window.__forest.look.mix[1][0])), "no ride").not.toContain("ride");
    await expect.poll(() => lookedAt(page)).toMatchObject({ towns: ["loughton"] });
    await page.goBack();
    await expectOn(page, "food");
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await page.goForward();
    await expectOn(page, "loughton");
  });

  test("the whole way down leaves Back as it was, and writes the address only where the page has come to rest", async ({ page }) => {
    await page.addInitScript(() => {
      const { replaceState } = history;
      window.__written = [];
      history.replaceState = function (state, title, url) { window.__written.push(url); return replaceState.call(this, state, title, url); };
    });
    await withForest(page);
    const entries = await page.evaluate(() => history.length);
    await page.evaluate(async () => {
      for (let i = 0; i < 90; i++) {
        scrollBy({ top: innerHeight / 12, behavior: "instant" });
        await new Promise(requestAnimationFrame);
      }
    });
    expect(await page.evaluate(() => window.__written)).toEqual([]);
    for (const name of ["trees", "tag"]) {
      await scrollToBeat(page, name);
      await expect.poll(() => hashOf(page)).toBe(`#${name}`);
    }
    expect(await page.evaluate(() => window.__written)).toEqual(["#trees", "#tag"]);
    expect(await page.evaluate(() => history.length)).toBe(entries);
  });

  test("below the story the address has the card that the reader is at, and a question that was linked to stays open", async ({ page }) => {
    await withForest(page);
    const faq = () => page.locator("#faq").evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await scrollPage(page, await page.evaluate(() => document.querySelector("#faq").getBoundingClientRect().top + scrollY - 20));
    const near = page.viewportSize().width < 900 ? ["#faq"] : ["#faq", "#index"];
    await expect.poll(async () => near.includes(await hashOf(page))).toBe(true);
    await page.reload();
    await covered(page);
    await expect.poll(faq).toBeLessThan(60);
    expect(await faq()).toBeGreaterThan(-60);
    await openedAt(page, "#faq-tags");
    await expect(page.locator("#faq-tags")).toHaveAttribute("open", "");
    await expect(page.locator("#faq-tags summary")).toBeInViewport({ ratio: 1 });
    await page.reload();
    await covered(page);
    await expect(page.locator("#faq-tags")).toHaveAttribute("open", "");
    await expect(page.locator("#faq-tags summary")).toBeInViewport({ ratio: 1 });
  });

  test("on a page that is opened at a stop the first Tab goes to what can be pressed on its card", async ({ page }) => {
    await withForest(page);
    await openedAt(page, "#cows");
    await expectOn(page, "cows");
    await page.keyboard.press("Tab");
    await expect(stop(page, "cows").getByRole("link").first()).toBeFocused();
    await expectOn(page, "cows");
  });

  test("without the 3D, and without JavaScript, the address leads to the card of its stop", async ({ browser, baseURL }) => {
    for (const javaScriptEnabled of [true, false]) {
      const context = await browser.newContext({ javaScriptEnabled, baseURL, viewport: { width: 390, height: 664 } });
      const page = await context.newPage();
      try {
        for (const name of ["food", "loughton", "tag", "filters"]) {
          await page.goto(`/?anew=${name}#${name}`);
          await expect(stop(page, name).locator("h2").first()).toBeInViewport({ ratio: 1 });
        }
      } finally {
        await context.close();
      }
    }
  });

  /* ---------- the real trains ---------- */
  /* a forest that notes when the page has it ask for the real trains, and what it is given */
  const ASKED = STAND_IN.replace("tag: () => null", `live: (list) => { log.trains = list.length; },
    asks: (how) => { log.asks = how; log.asked = []; return { start: () => { if (log.asked.at(-1) !== "on") log.asked.push("on"); }, stop: () => { if (log.asked.at(-1) === "on") log.asked.push("off"); } }; }, tag: () => null`);
  const asked = (page) => page.evaluate(() => (window.__forest.asked || []).join(" "));

  test("the real trains are asked for only while the forest is on the screen and moves", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page, ASKED);
    await expect.poll(() => asked(page)).toBe("on");
    await page.evaluate(() => window.__forest.asks.onTrains([{}, {}]));
    expect(await page.evaluate(() => window.__forest.trains)).toBe(2);
    await stopMoving(page).click();
    expect(await asked(page)).toBe("on off");
    await startMoving(page).click();
    expect(await asked(page)).toBe("on off on");
    await scrollPage(page, await page.evaluate(() => document.documentElement.scrollHeight));
    await expect.poll(() => asked(page)).toBe("on off on off");
    await scrollToBeat(page, "trees");
    await expect.poll(() => asked(page)).toBe("on off on off on");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => asked(page)).toBe("on off on off on off");
  });

  test("the real trains are left alone with reduced motion, on a slow connection, and once the forest has given up", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withForest(page, ASKED);
    await covered(page);
    await expect.poll(() => page.evaluate(() => window.__forest.walked), "all of the opening is behind it").toBe(1);
    expect(await asked(page)).toBe("");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(() => asked(page)).toBe("on");
    const good = (effectiveType, saveData = false) => page.evaluate((connection) => {
      Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
      return window.__forest.asks.good(connection);
    }, { effectiveType, saveData });
    expect(await good("3g")).toBe(false);
    expect(await good("4g", true)).toBe(false);
    expect(await good("4g")).toBe(true);
    await page.evaluate(() => window.__forest.host.onError(new Error("lost")));
    expect(await asked(page)).toBe("on off");
    /* an answer that comes after that is for nobody */
    await page.evaluate(() => window.__forest.asks.onTrains([]));
    await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
  });

  test("snapshot: homepage story, the food card on a page that is opened there, before the forest has come", async ({ page }) => {
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", () => {});
    await page.goto("/#food", { waitUntil: "domcontentloaded" });
    await expect(stop(page, "food")).toHaveClass(/\bhere\b/);
    await expect(page.locator(".story-still img")).toHaveClass(/\bhere\b/);
    await picturesIn(stop(page, "food"));
    await expect(page).toHaveScreenshot("homepage-story-food-opened.png", { caret: "hide" });
  });

  test("a modified click opens the map at once, leaving the story as it is", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "food");
    await staysHere(page);
    const opened = context.waitForEvent("page");
    await stop(page, "food").getByRole("link", { name: "See food and drink on the map" }).click({ modifiers: ["ControlOrMeta"] });
    await (await opened).close();
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
  });

  /* ---------- what the app is told and given, so that it begins with its own 3D map ---------- */
  /* an empty page in the app's place leaves what the app was told where it is */
  const emptyApp = (page) => page.route(/\/(places|nearby)(\/[a-z-]+)?\/?$/, (route) => route.fulfill({ contentType: "text/html", body: "<title>The app</title>" }));
  const told = (page) => page.evaluate(() => sessionStorage.getItem("ff-from-forest"));
  for (const [how, reducedMotion] of [["", "no-preference"], [", with reduced motion too", "reduce"]]) {
    test(`a reader who goes from the forest to a town, or to all of them, is known to the app as coming from there, and one who goes to Nearby is not${how}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await emptyApp(page);
      const press = (name, link) => () => stop(page, name).getByRole("link", { name: link }).click();
      for (const [go, address, slug] of [
        [() => page.evaluate(() => window.__forest.host.onTown("epping")), "/places/epping/", "epping"],
        [press("woodford", "Go into Woodford"), "/places/woodford/", "woodford"],
        [press("woodford", /Explore all \d+ towns/), "/places/", ""],
        [press("woodford", "Go into Woodford"), "/places/woodford/", "woodford"],
        [press("food", "See food and drink on the map"), "/nearby/food/", null],
      ]) {
        await withForest(page);
        await scrollToStop(page, slug === null ? "food" : "woodford");
        await staysHere(page);
        await go();
        await expect(page).toHaveURL((url) => url.pathname === address);
        expect(await told(page), address).toBe(slug);
      }
    });
  }

  test("the app is handed the town's still picture as text, once it is here, and an old one never", async ({ page }) => {
    await emptyApp(page);
    const handed = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("ff-from-forest-still")));
    const old = () => page.evaluate(() => sessionStorage.setItem("ff-from-forest-still", '{"src":"old"}'));
    await withForest(page);
    await old();
    const come = page.waitForResponse(/\/still\/town-woodford-/);
    await scrollToStop(page, "woodford");
    const body = await (await come).body();
    await atRest(page);
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect(page).toHaveURL(/\/places\/woodford\/$/);
    const shape = page.viewportSize().width < 800 ? "phone" : "wide";
    expect(await handed()).toEqual({ src: `data/places-map/still/town-woodford-${shape}-light.webp`, data: `data:image/webp;base64,${body.toString("base64")}` });
    /* one that does not come is not handed over, and neither is the last one */
    await page.route("**/still/town-**", (route) => route.abort());
    await withForest(page);
    await old();
    await page.evaluate(() => window.__forest.host.onTown("epping"));
    await expect(page).toHaveURL(/\/places\/epping\/$/);
    expect(await handed()).toBe(null);
  });

  /* What of the town by itself is on the screen as the page goes, kept for the page that comes: where it is, in which tone, how much of it is there */
  const keepLast = (page) => page.evaluate(() => addEventListener("pagehide", () => {
    const el = document.querySelector(".story .town-alone");
    const image = el?.querySelector("img");
    const { x, y, width, height } = image?.getBoundingClientRect() || {};
    sessionStorage.setItem("the-last", JSON.stringify(el && { box: [x, y, width, height], tone: getComputedStyle(el).backgroundColor, opacity: getComputedStyle(el).opacity, src: image.src }));
  }));
  const last = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("the-last")));
  const PICTURED = /\/still\/town-woodford-/;
  for (const [width, height, colorScheme, chosen] of [[390, 664, "light"], [390, 844, "dark"], [1404, 749, "light"], [1404, 749, "light", "dark"]]) {
    test(`the last that is seen on the way into a town is the picture that the app begins with, in the same place, at ${width} by ${height} in the ${colorScheme} colour scheme${chosen ? `, with ${chosen} chosen in the app` : ""}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
      await page.addInitScript((chosen) => {
        window.__placesMap3dForce = true;
        if (chosen) localStorage.setItem("ff-theme", chosen);
      }, chosen);
      await page.route("**/js/places-map-3d.js**", () => {});
      await page.goto("/places/woodford/", { waitUntil: "domcontentloaded" });
      const there = page.locator(".places-map-still.is-up img");
      await expect(there).toHaveJSProperty("complete", true);
      const first = await there.evaluate((image) => {
        const { x, y, width, height } = image.getBoundingClientRect();
        return { box: [x, y, width, height], tone: getComputedStyle(image.closest(".places-map-still")).backgroundColor, src: image.dataset.still };
      });
      await page.unroute("**/js/places-map-3d.js**");
      await emptyApp(page);
      await withForest(page);
      const come = page.waitForResponse(PICTURED);
      await scrollToStop(page, "woodford");
      await (await come).finished();
      await staysHere(page);
      await keepLast(page);
      await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
      await expect(page).toHaveURL(/\/places\/woodford\/$/);
      const seen = await last(page);
      const handed = await page.evaluate(() => JSON.parse(sessionStorage.getItem("ff-from-forest-still")));
      expect(first.src.replace("./", "")).toBe(handed.src);
      expect({ ...seen, box: null }).toEqual({ box: null, tone: first.tone, opacity: "1", src: handed.data });
      seen.box.forEach((px, i) => expect(px, `left, top, width, height: ${first.box}`).toBeCloseTo(first.box[i], 1));
    });
  }

  test("the page goes into a town as before where its picture does not come, with reduced motion, with the 3D view off in the app, and to all of the towns", async ({ page }) => {
    await emptyApp(page);
    for (const [how, address, reducedMotion] of [["without the picture", "/places/woodford/", "no-preference"], ["reduced motion", "/places/woodford/", "reduce"], ["3D view off", "/places/woodford/", "no-preference"], ["all of the towns", "/places/", "no-preference"]]) {
      await page.emulateMedia({ reducedMotion });
      if (how === "without the picture") await page.route(PICTURED, (route) => route.abort());
      else await page.unroute(PICTURED);
      await withForest(page);
      await page.evaluate((off) => localStorage.setItem("ff-3d-off-v1", off), how === "3D view off" ? "1" : "0");
      await scrollToStop(page, "woodford");
      await atRest(page);
      await staysHere(page);
      await keepLast(page);
      await page.evaluate((address) => document.querySelector(`.story a[href="${address}"]`).click(), address);
      await expect(page).toHaveURL((url) => url.pathname === address);
      expect(await last(page), how).toBe(null);
    }
  });

  /* no page comes, so this one stays, with the town by itself on the screen */
  async function townAlone(page) {
    await withMotion(page);
    await page.route(/\/places\/woodford\/$/, (route) => route.fulfill({ status: 204, body: "" }));
    const come = page.waitForResponse(PICTURED);
    await scrollToStop(page, "woodford");
    await (await come).finished();
    await pause(page);
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect(async () => {
      await page.clock.runFor(100);
      await expect(page.locator(".town-alone")).toHaveCSS("opacity", "1", { timeout: 200 });
    }).toPass();
  }
  test("the numbers for a town's picture that did not come are asked for again on the way into it, though its picture is here", async ({ page }) => {
    let down = true;
    await page.route("**/assets/home/story/stills.json", (route) => (down ? route.fulfill({ status: 503, body: "" }) : route.continue()));
    await emptyApp(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    const come = page.waitForResponse(PICTURED);
    await scrollToStop(page, "woodford");
    await (await come).finished();
    await atRest(page);
    down = false;
    await staysHere(page);
    await keepLast(page);
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect(page).toHaveURL(/\/places\/woodford\/$/);
    expect(await last(page), "the town by itself").not.toBe(null);
  });

  test("a reader who comes back from a town has the homepage whole again, without the town's picture over the forest", async ({ page }) => {
    await townAlone(page);
    /* the browser shows a page that it has kept */
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(page.locator(".town-alone")).toHaveCount(0);
    await expect(page.locator(".story-stops")).toHaveCSS("opacity", "1");
    await expect(stop(page, "woodford").getByRole("link", { name: "Go into Woodford" })).toBeInViewport();
  });

  test("a reader who goes to a town from the still picture is not taken for one who comes from the forest", async ({ page }) => {
    await emptyApp(page);
    await page.goto("/");
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect(page).toHaveURL(/\/places\/woodford\/$/);
    expect(await told(page)).toBe(null);
  });

  const RELEASE = "/js/app-cache-version.js";
  const ENGINE = `/js/places-map-3d.js?v=${readReleaseVersion()}`;
  /* every script of the app's own that the page asks for */
  function askedOfApp(page) {
    const asked = [];
    page.on("request", (request) => {
      const { pathname, search } = new URL(request.url());
      if (pathname.startsWith("/js/")) asked.push(pathname + search);
    });
    return asked;
  }
  /* every still picture of a town that the page asks for */
  function askedOfTowns(page) {
    const asked = [];
    page.on("request", (request) => {
      const [, name] = /\/still\/(town-[a-z-]+)\.webp$/.exec(new URL(request.url()).pathname) || [];
      if (name) asked.push(name);
    });
    return asked;
  }
  /* The page has done what it had put off until it was idle, and what it asked for then is known here: a request of our own comes after it.
     A page that is never idle does it after 3 seconds at the latest, and so do we */
  const atRest = async (page) => {
    await page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise((done) => requestIdleCallback(done, { timeout: 3000 }));
      await fetch("/robots.txt");
    });
  };
  /* the forest has taken the still picture's place, so a head start would begin at the next stop */
  const upAndCovered = async (page) => {
    await withForest(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
  };

  test("the app's own 3D map is fetched ahead once the reader has gone past the opening, one time only, and does not run here", async ({ page }) => {
    const asked = askedOfApp(page);
    await withForest(page);
    await atRest(page);
    expect(asked, "in the opening").toEqual([]);
    await scrollToBeat(page, "nature");
    await expect.poll(() => asked).toEqual([RELEASE, ENGINE]);
    for (const name of ["train", "start", "nature", "filters"]) await scrollToBeat(page, name);
    await atRest(page);
    expect(asked, "after a walk through the page").toEqual([RELEASE, ENGINE]);
    expect(await page.evaluate(() => typeof window.PlacesMap3d)).toBe("undefined");
  });

  for (const [why, connection] of [["for a reader who has come to save data", { saveData: true }], ["on a slow connection", { effectiveType: "3g" }]]) {
    test(`neither the app's own 3D map nor a town's picture is fetched ahead ${why}`, async ({ page }) => {
      /* with data saving from the start there is no forest, and so nothing to be ahead of */
      await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: {} }));
      const asked = askedOfApp(page);
      const towns = askedOfTowns(page);
      await upAndCovered(page);
      await page.evaluate((connection) => Object.assign(navigator.connection, connection), connection);
      for (const name of ["nature", "woodford"]) {
        await scrollToBeat(page, name);
        await atRest(page);
      }
      await page.evaluate(() => window.__forest.host.onPoint("epping"));
      await atRest(page);
      expect(asked).toEqual([]);
      expect(towns).toEqual([]);
    });
  }

  for (const [colorScheme, theme] of [["light", "light"], ["dark", "dark"]]) {
    test(`the pictures that the app begins the next towns with are fetched ahead, and that of a town pointed at, each once, in the ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const asked = askedOfTowns(page);
      const picture = (slug) => `town-${slug}-${page.viewportSize().width < 800 ? "phone" : "wide"}-${theme}`;
      await upAndCovered(page);
      await scrollToBeat(page, "nature");
      await atRest(page);
      expect(asked, "before the towns").toEqual([]);
      await scrollToBeat(page, "woodford");
      await expect.poll(() => [...asked].sort()).toEqual([picture("loughton"), picture("woodford")]);
      for (const slug of ["epping", null, "epping", "loughton"]) await page.evaluate((slug) => window.__forest.host.onPoint(slug), slug);
      await atRest(page);
      expect([...asked].sort(), "with Epping pointed at").toEqual([picture("epping"), picture("loughton"), picture("woodford")]);
    });
  }

  /* what the app's panel leaves clear of its map at `address`, as the app itself measures it (js/places-map.js). Its engine never comes, so nothing is drawn */
  async function clearInApp(page, address) {
    const engine = "**/js/places-map-3d.js**";
    await page.route(engine, () => {});
    await page.goto(address, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    const clear = await page.evaluate(() => {
      placesMap3d.size = "";
      placesMapMeasure();
      return Object.fromEntries(Object.entries(placesMap3d.insets).map(([side, px]) => [side, Math.round(px)]));
    });
    await page.unroute(engine);
    return clear;
  }
  /* what the app's own map begins with (`whole`, places-map/src/map.js) */
  for (const [width, height] of [[390, 664], [390, 844], [1404, 749]]) {
    test(`on the way into a town, or to all of them, the camera ends on the view that the app begins with, in what the app's own panel leaves clear, at ${width} by ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => { window.__placesMap3dForce = true; });
      const ends = [];
      for (const [address, app] of [["/places/woodford/", "woodford"], ["/places/", ""]]) ends.push([address, [{ app }, await clearInApp(page, address)]]);
      expect(Math.max(ends[0][1][1].right, ends[0][1][1].bottom), "the app has a panel there").toBeGreaterThan(100);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await emptyApp(page);
      for (const [address, end] of ends) {
        await withForest(page);
        await scrollToStop(page, "woodford");
        /* kept as the page goes, for the page that comes */
        await page.evaluate(() => addEventListener("pagehide", () => {
          const { look, host } = window.__forest;
          const [a, b, t] = look.mix;
          sessionStorage.setItem("the-end", JSON.stringify([(t ? b : a)[0], host.insets()]));
        }));
        await page.evaluate((address) => document.querySelector(`.story a[href="${address}"]`).click(), address);
        await expect(page).toHaveURL((url) => url.pathname === address);
        expect(JSON.parse(await page.evaluate(() => sessionStorage.getItem("the-end"))), address).toEqual(end);
      }
    });
  }

  test("a head start that fails is not noticed, and not tried again", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(`**${RELEASE}`, (route) => route.fulfill({ status: 404, body: "" }));
    const asked = askedOfApp(page);
    await withForest(page);
    for (const name of ["nature", "train", "nature"]) {
      await scrollToBeat(page, name);
      await atRest(page);
    }
    await expect.poll(() => asked).toEqual([RELEASE]);
    expect(errors).toEqual([]);
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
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
  /* the land itself, as it lies in the still picture */
  const landIn = (page, mouse = 0) => page.locator(".story-still img").evaluate((img, [stills, mouse]) => {
    const [, shape] = /forest-(phone|tall|wide)/.exec(img.currentSrc);
    const [l, t, r, b] = stills.forest[shape].boxes[mouse];
    const { left, top, width, height } = img.getBoundingClientRect();
    return { left: left + l * width, top: top + t * height, right: left + r * width, bottom: top + b * height };
  }, [STILLS, mouse]);
  const banner = (page) => page.locator("#cookieConsentBanner");
  /* a first visit: the suite's own storage has the banner answered already */
  const firstVisit = async (page) => {
    await page.addInitScript(() => { if (!sessionStorage.getItem("been")) localStorage.removeItem("ff-cookie-consent"); sessionStorage.setItem("been", "1"); });
    await withForest(page);
    await expect(banner(page)).toBeVisible();
  };
  const card = (page, name) => stop(page, name).locator(".stop-card, .hero-intro, .ending").first();
  /* where the page tells the forest to keep to, with the towns' name signs beside it, and how much of the signs it wants */
  const forestRoom = (page, what = "insets") => page.evaluate((what) => {
    const { left, top, right, bottom } = window.__forest.host[what]();
    const stage = document.querySelector(".story-back").getBoundingClientRect();
    return { left, top, right: stage.width - right, bottom: stage.height - bottom, names: window.__forest.look.names };
  }, what);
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
      for (const name of STOPS.slice(1)) {
        await scrollToStop(page, name);
        await expect.poll(() => reach(page, name), { message: name, timeout: 5000 }).toBe(true);
        if (name === "news") continue;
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

  for (const [width, height] of [[390, 844], [360, 640], [430, 932], [768, 1024], [844, 390], [1280, 720], [1440, 900]]) {
    test(`the opening at ${width}x${height} gives the forest and its names more than half of the screen, clear of the words, the header and the cue`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      const room = await forestRoom(page);
      expect((room.right - room.left) * (room.bottom - room.top)).toBeGreaterThan(width * height * 0.5);
      expect(room.names).toBe(1);
      /* with a mouse a name comes only as its town is pointed at, so the land goes up beside the header's link */
      const mouse = await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches);
      for (const q of [".hero-intro", ".cue", ".brand", ...(mouse ? [] : [".head-link"])]) expect(apart(await box(page.locator(q)), room), q).toBe(true);
    });
  }

  for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1440, 900]]) {
    test(`at ${width}x${height} the still picture's forest waits in the middle of the room that the 3D will have`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      const room = await forestRoom(page, "rest");
      const land = await landIn(page);
      for (const [near, far, off] of [["left", "right", 0.035], ["top", "bottom", 0.02]]) {
        expect(land[near], near).toBeGreaterThanOrEqual(room[near]);
        expect(land[far], far).toBeLessThanOrEqual(room[far]);
        expect(Math.abs(land[near] + land[far] - room[near] - room[far]) / 2, `the middle, ${near} to ${far}`).toBeLessThan(width * off);
      }
      expect(land.bottom - land.top).toBeGreaterThan((room.bottom - room.top) * 0.7);
    });
  }

  /* ---------- the keyboard, and the cue: one press a stage ---------- */
  const heading = (page, name) => stop(page, name).locator("h1, h2").first().evaluate((h) => [...h.childNodes].filter((n) => n.nodeName !== "BR" && n.getAttribute?.("aria-hidden") !== "true").map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim());
  /* the stage that is on, by its place in STOPS */
  const stageOn = (page) => page.evaluate(() => {
    const beat = document.querySelector(".story-stops > .here");
    return (beat.matches(".stop") ? beat : beat.querySelector(".stop.here")).dataset.stop;
  });
  /* what a screen reader has been told last: the heading that the focus has gone to, or else the status line */
  const announced = (page) => page.evaluate(() => {
    const at = document.activeElement;
    return at.matches("h1, h2") ? [...at.childNodes].filter((n) => n.nodeName !== "BR" && n.getAttribute?.("aria-hidden") !== "true").map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim() : document.querySelector("#storyStatus").textContent;
  });
  /* the page has come to a stage: it is the one that is on, its card is in view, and a screen reader is told */
  async function expectStage(page, name) {
    await expect.poll(() => stageOn(page), name).toBe(name);
    await expect.poll(() => announced(page), name).toBe(await heading(page, name));
    if (name !== "start") await expect(stop(page, name).locator("h2").first(), `the heading of ${name}`).toBeInViewport({ ratio: 1 });
    if (TABS[name]) await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
  }
  const expectOn = (page, name) => expect.poll(() => stageOn(page), name).toBe(name);
  /* whether the last key was left to the browser, by a listener that hears it after the page's own */
  const listen = (page) => page.evaluate(() => addEventListener("keydown", (event) => { window.__left = !event.defaultPrevented; }));
  const left = (page) => page.evaluate(() => window.__left);
  /* the page has come to rest from what the browser made of the last key */
  const pageRests = (page) => page.evaluate(() => new Promise((done) => {
    let [at, still] = [scrollY, 0];
    const look = () => {
      still = scrollY === at ? still + 1 : 0;
      at = scrollY;
      if (still > 6) done();
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }));

  for (const [width, height] of [[390, 844], [1404, 749]]) {
    test(`with the forest up at ${width}x${height}, each press of down, space or page down is the next stage, and of up, shift with space or page up the one before`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      const [on, back] = [["ArrowDown", "Space", "PageDown"], ["ArrowUp", "Shift+Space", "PageUp"]];
      for (const [i, name] of STOPS.entries()) {
        if (!i) continue;
        await page.keyboard.press(on[i % 3]);
        await expectStage(page, name);
      }
      for (const [i, name] of [...STOPS].reverse().entries()) {
        if (!i) continue;
        await page.keyboard.press(back[i % 3]);
        await expectStage(page, name);
      }
      expect(await page.evaluate(() => [scrollY, document.activeElement.tagName])).toEqual([0, "BODY"]);
    });
  }

  test("from anywhere between two stages one press comes to a stage further on, or further back", async ({ page }) => {
    await page.setViewportSize({ width: 1404, height: 749 });
    await withForest(page);
    for (const part of [0.2, 0.45, 0.7, 0.9]) {
      for (const [key, by] of [["Space", 1], ["ArrowUp", -1]]) {
        await page.evaluate((part) => {
          const { top, height } = document.querySelector('[data-stop="trees"]').getBoundingClientRect();
          scrollTo({ top: top + scrollY + height * part, behavior: "instant" });
        }, part);
        const from = await page.evaluate(() => scrollY);
        await page.keyboard.press(key);
        await expect.poll(() => page.evaluate(() => document.querySelector("#storyStatus").textContent), `${key} from ${part}`).not.toBe("");
        const { to, card } = await page.evaluate(() => {
          const { top, bottom } = document.querySelector(".story-stops > .here > *").getBoundingClientRect();
          return { to: scrollY, card: top >= 0 && bottom <= innerHeight };
        });
        expect((to - from) * by, `${key} from ${part}`).toBeGreaterThan(20);
        expect(card, "its card is all there").toBe(true);
        await page.evaluate(() => { document.querySelector("#storyStatus").textContent = ""; });
      }
    }
  });

  test("the page glides to a stage, and a press on the way goes one further: three quick ones are three stages", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    /* the places that the page has been at, as it hears of them itself: a look from outside can come when it is there already */
    await page.evaluate(() => addEventListener("scroll", () => window.__places.push(Math.round(scrollY))));
    for (const [key, name] of [["Space", "history"], ["ArrowDown", "loughton"]]) {
      await page.evaluate(() => { window.__places = [Math.round(scrollY)]; });
      for (let i = 0; i < 3; i++) await page.keyboard.press(key);
      await expectStage(page, name);
      const places = await page.evaluate(() => window.__places);
      const between = new Set(places.filter((at) => at > places[0] + 20 && at < places.at(-1) - 20));
      expect(between.size, "more than the two stages that a page which jumps would have been at").toBeGreaterThan(2);
    }
  });

  test("a key that is held down goes on at an even pace", async ({ page }) => {
    await page.clock.install();
    await withForest(page);
    await page.clock.pauseAt(Date.now() + 5000);
    const seen = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.down("ArrowDown");
      seen.push(await stageOn(page));
      await page.clock.runFor(50);
    }
    await page.keyboard.up("ArrowDown");
    /* two seconds of it */
    expect([...new Set(seen)]).toEqual(["nature", "food", "history"]);
  });

  test("a key does what it always does where something else has a use for it", async ({ page }) => {
    await page.setViewportSize(TALL);
    await firstVisit(page);
    await listen(page);
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div id="more" style="position:fixed;top:0"><select><option>One</option></select><textarea></textarea><dialog open><p tabindex="0">Words</p></dialog><details><summary>More</summary></details></div>'));
    const [all, arrows, pages] = [["ArrowDown", "ArrowUp", "Space", "Shift+Space", "PageDown", "PageUp"], ["ArrowDown", "ArrowUp"], ["PageDown", "PageUp"]];
    for (const [what, focus, its, ours] of [
      ["with Ctrl, Alt, Meta or an arrow with Shift", null, ["Control+ArrowDown", "Alt+ArrowDown", "Meta+ArrowDown", "Control+Space", "Alt+PageDown", "Shift+ArrowDown", "ArrowRight", "End"], []],
      ["in a field", "#email", all, []],
      ["in a longer field", "#more textarea", all, []],
      ["in a select", "#more select", [...arrows, ...pages], []],
      ["in an open dialog", "#more dialog p", all, []],
      /* the last of these answers it, and it goes */
      ["on the cookie banner", "#cookieConsentBanner button", [...arrows, ...pages, "Space"], []],
      ["on a button", '[data-stop="nature"] button.fact', ["Space", "Shift+Space"], [...arrows, ...pages]],
      ["on a link", '[data-stop="nature"] .go', ["Space", "Shift+Space"], [...arrows, ...pages]],
      ["on a summary", "#more summary", ["Space"], arrows],
      ["in the row of the other walks", ".walk-more li button", [...arrows, "Space"], pages],
      ["with the focus nowhere", null, [], all],
    ]) {
      for (const [keys, isLeft] of [[its, true], [ours, false]]) {
        for (const key of keys) {
          await pageRests(page);
          await scrollToBeat(page, "trees");
          await page.evaluate((focus) => (focus ? document.querySelector(focus).focus({ preventScroll: true }) : document.activeElement.blur()), focus);
          await page.evaluate(() => { window.__left = null; });
          await page.keyboard.press(key);
          expect(await left(page), `${key} ${what}`).toBe(isLeft);
          /* a button that has been pressed may have changed what is on */
          if (key.includes("Space") && focus) await page.evaluate(() => document.querySelectorAll("#more details").forEach((d) => { d.open = false; }));
        }
      }
    }
  });

  for (const [why, zoom] of [["without the forest", 0], ["on a page that is pinched larger", 1.5]]) {
    test(`${why} the keys are the browser's own`, async ({ page }) => {
      if (zoom) await withForest(page);
      else await page.goto("/");
      await listen(page);
      await page.evaluate((scale) => { if (scale) Object.defineProperty(visualViewport, "scale", { value: scale }); }, zoom);
      for (const key of ["ArrowDown", "Space", "PageDown", "ArrowUp"]) {
        await page.keyboard.press(key);
        expect(await left(page), key).toBe(true);
      }
    });
  }

  test("a key that goes on takes the keyboard's focus along, from the card that goes to the heading of the next stage", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withForest(page);
    const title = (name) => stop(page, name).locator("h1, h2").first();
    await scrollToBeat(page, "trees");
    await stop(page, "trees").getByRole("link", { name: "See the trees on the map" }).focus();
    for (const [key, name, before] of [["ArrowDown", "tag", "trees"], ["PageDown", "cows", "tag"], ["ArrowUp", "tag", null], ["ArrowUp", "trees", null], ["ArrowUp", "loughton", null], ["ArrowUp", "woodford", null]]) {
      await page.keyboard.press(key);
      await expectStage(page, name);
      await expect(title(name)).toBeFocused();
      await expect(title(name)).toHaveCSS("outline-style", "solid");
      if (before) await expect(card(page, before), "what has been read makes way").toHaveCSS("opacity", "0");
    }
    /* the next thing after the heading is the card's own */
    await scrollToStop(page, "cows");
    await title("cows").focus();
    await page.keyboard.press("Tab");
    await expect(stop(page, "cows").locator(":focus")).toHaveCount(1);
    /* the tabs of a card are there for all of its stages, so the focus stays on them */
    await scrollToStop(page, "nature");
    await page.keyboard.press("ArrowDown");
    await expectOn(page, "food");
    await expect(tab(page, "nature")).toBeFocused();
    await stop(page, "food").getByRole("link", { name: "See food and drink on the map" }).focus();
    await page.keyboard.press("ArrowDown");
    await expectStage(page, "history");
    await expect(title("history")).toBeFocused();
  });

  test("the train waits for a reader whose keyboard is on Woodford's card, and one more key takes them along", async ({ page }) => {
    await atWoodford(page);
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).focus();
    await page.keyboard.press("Shift");
    await page.clock.runFor(30000);
    expect(await trainAt(page)).toBe("Woodford");
    await page.keyboard.press("ArrowDown");
    await page.clock.runFor(6000);
    expect(await trainAt(page)).toBe("Loughton");
    await expect(stop(page, "loughton").locator("h2")).toBeFocused();
  });

  test("a reader who has gone into the sign-up's field keeps it as they scroll back up to the towns, and as the train leaves", async ({ page }) => {
    await atWoodford(page);
    const field = page.getByLabel("Email address");
    await field.focus();
    await page.clock.runFor(1000);
    await scrollToHalf(page, false);
    await page.clock.runFor(1000);
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await expect(field).toBeFocused();
    await page.clock.runFor(30000);
    expect(await trainAt(page)).toBe("Loughton");
    await expect(field).toBeFocused();
  });

  test("a heading that the focus goes along to is read out once, and not by the status line too", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "nature");
    await stop(page, "nature").getByRole("link", { name: "See nature on the map" }).focus();
    for (const name of ["food", "history", "train", "woodford", "loughton", "trees"]) {
      await page.keyboard.press("ArrowDown");
      await expectStage(page, name);
      await expect(stop(page, name).locator("h2").first()).toBeFocused();
      await expect(page.locator("#storyStatus"), name).toHaveText("");
    }
  });

  test("a forest that gives up hands the keyboard's focus on, to the link that takes a button's place or to the heading of its stop", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const title = (card) => card.locator("h2").first();
    for (const [name, what, then] of [
      ["nature", (card) => card.getByRole("button", { name: /ponds and streams/ }), (card) => card.getByRole("link", { name: /ponds and streams/ })],
      ["nature", () => stopTurns(page), title],
      ["trees", (card) => card.getByRole("button", { name: /oaks/ }), title],
      ["filters", (card) => card.getByRole("combobox"), title],
    ]) {
      await withForest(page);
      await scrollToBeat(page, name);
      await what(stop(page, name)).focus();
      await page.evaluate(() => window.__forest.host.onError(new Error("stopped")));
      await expect(then(stop(page, name)), name).toBeFocused();
    }
  });

  test("up a sign-up that is taller than the screen the page goes as any page does, until its head is reached", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await withForest(page);
    await listen(page);
    await scrollToBeat(page, "news");
    const at = () => page.evaluate(() => scrollY);
    const [head, tall] = [await at(), await card(page, "news").evaluate((el) => el.offsetHeight)];
    expect(tall).toBeGreaterThan(664);
    await scrollPage(page, head + 220);
    for (const key of ["ArrowUp", "ArrowUp"]) {
      const from = await at();
      await page.keyboard.press(key);
      expect(await left(page), key).toBe(true);
      await pageRests(page);
      const gone = from - await at();
      expect(gone > 0 && gone < 120, `it goes up a little: ${gone}px`).toBe(true);
    }
    await scrollPage(page, head + 30);
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "news");
    expect(Math.abs(await at() - head)).toBeLessThan(2);
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "filters");
  });

  test("from the sign-up on the keys are the browser's own again, and up from the page below comes back to it", async ({ page }) => {
    if (page.viewportSize().height < 800) await page.setViewportSize(TALL);
    await withForest(page);
    await listen(page);
    await scrollToBeat(page, "news");
    const at = await page.evaluate(() => scrollY);
    for (const key of ["ArrowDown", "Space", "PageDown"]) {
      await page.keyboard.press(key);
      expect(await left(page), key).toBe(true);
    }
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.keyboard.press("PageUp");
    expect(await left(page), "far below the story").toBe(true);
    await pageRests(page);
    await page.evaluate((at) => scrollTo({ top: at + 200, behavior: "instant" }), at);
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "news");
    expect(Math.abs(await page.evaluate(() => scrollY) - at)).toBeLessThan(2);
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "filters");
  });

  test("a card taller than the screen is read down to its button before the next stage", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
    await withForest(page);
    await scrollToBeat(page, "trees");
    let pressed = 0;
    while (!(await reach(page, "trees"))) {
      expect(await stageOn(page)).toBe("trees");
      expect(pressed++).toBeLessThan(6);
      await page.keyboard.press("Space");
      await pageRests(page);
    }
    expect(pressed, "it took more than the one press").toBeGreaterThan(0);
    await page.keyboard.press("Space");
    await expect.poll(() => stageOn(page)).toBe("tag");
  });

  test("Scroll to explore is a link of a finger's height to the first stage, and space goes on from there", async ({ page }) => {
    await withForest(page);
    const cue = page.getByRole("link", { name: "Scroll to explore" });
    expect(await cue.evaluate((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return [-21, 0, 21].map((y) => document.elementFromPoint(left + width / 2, top + height / 2 + y)?.closest("a") === el);
    })).toEqual([true, true, true]);
    await cue.click();
    await expectStage(page, "nature");
    await expect(stop(page, "nature").locator("h2"), "no ring for a finger or a mouse").toHaveCSS("outline-style", "none");
    await page.keyboard.press("Space");
    await expectStage(page, "food");
  });

  test("Scroll to explore goes down the page without JavaScript too", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    try {
      await page.goto("/");
      await page.getByRole("link", { name: "Scroll to explore" }).click();
      await expect(stop(page, "nature").locator("h2")).toBeInViewport({ ratio: 1 });
    } finally {
      await context.close();
    }
  });

  test("the opening's sentence is seen on a wide screen, and only read out on a phone", async ({ page }) => {
    await page.goto("/");
    for (const [width, height, seen] of [[1440, 900, true], [390, 844, false], [844, 390, false]]) {
      await page.setViewportSize({ width, height });
      const { left, right } = await box(page.locator(".hero-sub"));
      expect(right - left > 2, `${width}x${height}`).toBe(seen);
      await expect(page.locator(".hero-intro")).toMatchAriaSnapshot("- paragraph:\n  - strong: /[\\d,]+/");
    }
  });

  for (const [width, height] of [[844, 390], [932, 430], [1024, 500]]) {
    test(`on a phone held sideways at ${width}x${height}, the words and each card stand beside the forest`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      for (const name of ["start", "nature", "food", "train", "tag", "walks", "filters"]) {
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
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 1366], [1024, 768], [844, 390], [640, 360]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      const words = Math.max(...await Promise.all([card(page, "start"), card(page, "nature"), page.locator(".cue")].map(async (el) => (await box(el)).right)));
      await expect.poll(async () => (await landIn(page)).left, `${width}x${height}`).toBeGreaterThanOrEqual(words);
      expect((await landIn(page)).right, `${width}x${height}`).toBeLessThanOrEqual(width);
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
        /* where there is too little room for twelve signs, the forest stands there without them. A mouse only ever has one up */
        if (room.bottom - room.top < 240) expect(room.names).toBe(Number(await hasMouse(page)));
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
    const cut = await page.locator(".story, .site-head").evaluateAll((parts) => parts.flatMap((part) => [...part.querySelectorAll(".fact strong, .fact span, dt, dd, .site-head a, h1, h2, .cta-btn, .rail-line li, .turn-tabs button")])
      .filter((el) => el.getClientRects().length && !el.closest(".visually-hidden"))
      .filter((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const words = range.getBoundingClientRect();
        const cell = (el.closest("li, dl > div, .stop-card, .turn-tabs button") || document.body).getBoundingClientRect();
        return words.left < cell.left - 1 || words.right > Math.min(cell.right, innerWidth) + 1;
      }).map((el) => el.textContent.trim()));
    expect(cut).toEqual([]);
    for (const name of STOPS) {
      if (name !== "start") {
        await stop(page, name).locator(".cta-btn").first().focus();
        await expect.poll(() => reach(page, name), { message: name, timeout: 5000 }).toBe(true);
      }
      const { left, right } = await box(card(page, name));
      expect(left >= 0 && right <= 390, name).toBe(true);
    }
  });

  test("with letters twice as large the header stays on a screen 320 wide, clear of the title, and the cue and the button beside it are apart and on the screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    const [cue, play] = [await box(page.locator(".cue")), await box(openingPlay(page))];
    expect(apart(cue, play)).toBe(true);
    expect(cue.left >= 0 && play.right <= 320).toBe(true);
    for (const link of await page.locator(".site-head a").all()) {
      const { left, right, bottom } = await box(link);
      expect(left >= 0 && right <= 320, await link.innerText()).toBe(true);
      expect(bottom).toBeLessThanOrEqual((await box(page.locator(".hero-intro h1"))).top + 1);
    }
  });

  for (const [width, height] of [[320, 844], [844, 390], [667, 375]]) {
    test(`with letters twice as large the tabs stay on their card at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await withForest(page);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      for (const name of ["nature", "woodford"]) {
        await scrollToBeat(page, name);
        const is = await page.locator(".story-stops > .here .turns-card").evaluate((card) => {
          const [whole, ...tabs] = [card, ...card.querySelectorAll(".turn-tabs button")].map((el) => el.getBoundingClientRect());
          return tabs.every((tab) => tab.left >= whole.left - 1 && tab.right <= whole.right + 1);
        });
        expect(is, name).toBe(true);
      }
    });
  }

  test("on a wide screen that is touched, every link of the list of places is as tall as a finger needs", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    try {
      await page.goto("/");
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      const low = await page.locator(".rest-index a").evaluateAll((all) => all.filter((a) => a.getClientRects().length && Math.round(a.getBoundingClientRect().height) < 44).map((a) => a.textContent.trim()));
      expect(low).toEqual([]);
    } finally {
      await context.close();
    }
  });

  // The buttons for what moves: in the opening the one that stops it and the one that sets the journey going, and at Woodford once Pause has been pressed.
  // The forest is a plain sky here.
  test("snapshot: homepage story, the opening with the forest up and its Play button", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await expect(openingPlay(page)).toBeVisible();
    await expect(stopMoving(page)).toBeVisible();
    await expect(page).toHaveScreenshot("homepage-story-start-forest.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the opening with the forest up and what moves there stopped, dark colour scheme", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "dark" });
    await withForest(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await stopMoving(page).click();
    await page.mouse.move(1, 1);
    await expect(startMoving(page)).toBeVisible();
    await expect(page).toHaveScreenshot("homepage-story-start-forest-dark.png", { caret: "hide" });
  });
  // Loughton's card once the walk from there has taken the place of its figures, at a stop with something to tell and then at a tree that pays a coin.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, Loughton with its walk on the map, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, "loughton");
      await page.mouse.move(1, 1);
      await comesTo(page, SAVE, 1, [0, 1]);
      await expect(stop(page, "loughton").locator(".told")).not.toBeEmpty();
      await picturesIn(page.locator(".stop-turns.here"));
      await expect(page).toHaveScreenshot(`homepage-story-loughton-walk-${colorScheme}.png`, { caret: "hide" });
    });
  }
  for (const [what, name, n, at] of [["Loughton's card", "loughton", SAVE, 1], ["the walks card", "walks", 0, 2]]) {
    test(`snapshot: homepage story, ${what} at a tree that pays a coin`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
      await withForest(page);
      await scrollToStop(page, name);
      await page.mouse.move(1, 1);
      if (name === "loughton") await expect(stop(page, name)).toHaveClass(/\bis-out\b/, { timeout: 15000 });
      else await expect.poll(() => drawnWalk(page)).toBe(n);
      await stopTurns(page).click();
      await page.evaluate(([n, at]) => window.__forest.host.onStop(n, at, [0, 1, 2].slice(0, at + 1), [0], 0), [n, at]);
      await expect(stop(page, name).locator(".told.of-tree")).toBeVisible();
      await picturesIn(stop(page, name));
      await expect(page).toHaveScreenshot(`homepage-story-${name}-tree.png`, { caret: "hide" });
    });
  }
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the cows found and the way to them, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await page.evaluate(() => { window.__forest.way = { from: "Loughton station", metres: 1912, own: true, seen: true }; });
      await scrollToBeat(page, "cows");
      await page.mouse.move(1, 1);
      await expect(stop(page, "cows").locator(".far")).toHaveText(/Loughton station/);
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-cows-found-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, a card and the journey's buttons beside the forest on a phone held sideways", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await atOnce(page, "cows", 3000);
    await expect(stopTurns(page)).toBeVisible();
    await picturesIn(stop(page, "cows"));
    await expect(page).toHaveScreenshot("homepage-story-cows-forest-sideways.png", { caret: "hide" });
  });
  test("snapshot: homepage story, Woodford's card with both landmarks once the movement has been stopped", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToBeat(page, "nature");
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await scrollToBeat(page, "woodford");
    await expect(page.locator(".story")).toHaveClass(/\bis-told\b/);
    await expect(facts(page).first()).toBeInViewport({ ratio: 1 });
    await picturesIn(stop(page, "woodford"));
    await expect(page).toHaveScreenshot("homepage-story-woodford-stopped.png", { caret: "hide" });
  });
  // On a low screen the row of the other walks has the place of the stops.
  test("snapshot: homepage story, the walks card on a low screen with the row of the other walks", async ({ page }) => {
    await page.setViewportSize({ width: page.viewportSize().width, height: 664 });
    await withForest(page);
    await scrollToStop(page, "walks");
    await stop(page, "walks").getByRole("button", { name: /^See the other/ }).click();
    await walkBadge(page, 4).click();
    await page.mouse.move(1, 1);
    await expect(walkBadge(page, 4)).toHaveAttribute("aria-pressed", "true");
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-low.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the filters card with the figures of one town", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    await stop(page, "filters").getByRole("combobox").selectOption("Loughton");
    await page.mouse.move(1, 1);
    await expect(stop(page, "filters").getByRole("link", { name: "Go into Loughton" })).toBeVisible();
    await picturesIn(stop(page, "filters"));
    await expect(page).toHaveScreenshot("homepage-story-filters-town.png", { caret: "hide" });
  });
  // The longest of its sentences, for a town that has street, park and protected trees besides.
  test("snapshot: homepage story, the filters card with Nature pressed for a town with street, park and protected trees", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    await stop(page, "filters").getByRole("button", { name: /Nature/ }).click();
    await stop(page, "filters").getByRole("combobox").selectOption("Walthamstow");
    await page.mouse.move(1, 1);
    await expect(stop(page, "filters").locator(".lead")).toHaveText(townWords("walthamstow", true));
    await picturesIn(stop(page, "filters"));
    await expect(page).toHaveScreenshot("homepage-story-filters-town-trees.png", { caret: "hide" });
  });

  // The walks' badges are there once their stop has been reached.
  test("snapshot: homepage story, on paper", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect(stop(page, "walks")).toHaveClass(/\bseen\b/);
    await page.emulateMedia({ media: "print" });
    await page.locator(".story-stops img").evaluateAll((all) => { for (const img of all) img.loading = "eager"; });
    await picturesIn(page.locator(".story-stops"));
    await expect(page.locator(".story")).toHaveScreenshot("homepage-story-paper.png", { caret: "hide" });
  });

  // Until the story's script has come: the cards have the room that the forest will need, and neither tabs nor anything to press for it.
  for (const [what, name] of [["a card that stops share", "nature"], ["the walks card", "walks"]]) {
    test(`snapshot: homepage story, ${what} before the story's script has come`, async ({ page }) => {
      await beforeScript(page);
      await stop(page, name).evaluate((el) => el.closest(".story-stops > *").scrollIntoView({ block: "end", behavior: "instant" }));
      await expect(stop(page, name).locator("h2")).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".story :is(.turn-tabs, button.fact, .knob)")).toHaveCount(0);
      await expect(page.locator(".story-still img")).toHaveClass(/\bhere\b/);
      await picturesIn(page.locator(".story-still"));
      if (name === "nature") await picturesIn(stop(page, name));
      await expect(page).toHaveScreenshot(`homepage-story-${name}-before-script.png`, { caret: "hide" });
    });
  }

  // What a stop looks like while it plays, `ms` after the page has come to it. The clock stands there.
  const atOnce = async (page, name, ms) => {
    await withMotion(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await pause(page);
    await scrollToBeat(page, name, ms);
  };
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the town by itself as the page changes to the app, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await townAlone(page);
      await expect(page.locator(".story-stops")).toHaveCSS("opacity", "0");
      await expect(page).toHaveScreenshot(`homepage-story-town-alone-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the train card on its way with the forest up", async ({ page }) => {
    await atOnce(page, "train", 5000);
    await expect(stop(page, "train").locator(".soon")).toHaveText("Snaresbrook");
    await picturesIn(stop(page, "train"));
    await expect(page).toHaveScreenshot("homepage-story-train-forest.png", { caret: "hide" });
  });
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the tag card while its number is typed in, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atOnce(page, "tag", 2300);
      await expect(stop(page, "tag").locator(".typed")).toHaveText(/^66+$/);
      await expect(page).toHaveScreenshot(`homepage-story-tag-typing-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the tagged tree's record with its coin won", async ({ page }) => {
    await atOnce(page, "tag", 12000);
    /* the forest here has no tag to be seen, so the page looks for it 25 times before the coin is paid */
    await expect.poll(async () => { await page.clock.runFor(200); return stop(page, "tag").locator(".said").textContent(); }).toBe("It’s there. 1 coin for you");
    await expect(stop(page, "tag").locator(".said")).toHaveCSS("opacity", "1");
    await picturesIn(stop(page, "tag"));
    await expect(page).toHaveScreenshot("homepage-story-tag-won.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the trees card with a kind of tree pressed", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "trees");
    await stop(page, "trees").getByRole("button", { name: /oaks/ }).click();
    await page.mouse.move(1, 1);
    await expect.poll(() => lastLit(page)).toBe("oak");
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-oaks.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the filters card with a category pressed", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    await stop(page, "filters").getByRole("button", { name: /History/ }).click();
    await page.mouse.move(1, 1);
    await expect(stop(page, "filters").getByRole("link", { name: "See history on the map" })).toBeVisible();
    await picturesIn(stop(page, "filters"));
    await expect(page).toHaveScreenshot("homepage-story-filters-history.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the walks card on a low screen with the button that shows the other walks", async ({ page }) => {
    await page.setViewportSize({ width: page.viewportSize().width, height: 664 });
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect(stop(page, "walks").getByRole("button", { name: /^See the other/ })).toBeVisible();
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-low-stops.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the walks card with a walk that has no stops", async ({ page }) => {
    if (page.viewportSize().height < 700) await page.setViewportSize(TALL);
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    const n = WALKS.findIndex((walk) => !walk.stops);
    await walkBadge(page, n).click();
    await page.mouse.move(1, 1);
    await expect(stop(page, "walks").locator(".walk-ways > .here p")).toContainText(`Starts at ${WALKS[n].from}`);
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-no-stops.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the ending with the journey's buttons", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToBeat(page, "news");
    await expect(stopTurns(page)).toBeVisible();
    await picturesIn(stop(page, "news"));
    await expect(page).toHaveScreenshot("homepage-story-news-forest.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the opening with the forest up over the cookie banner", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await firstVisit(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    /* all of them are above the banner */
    const top = (await banner(page).boundingBox()).y;
    for (const part of [openingPlay(page), stopMoving(page), page.locator(".cue")]) {
      await expect(part).toBeVisible();
      const { y, height } = await part.boundingBox();
      expect(y + height).toBeLessThanOrEqual(top);
    }
    await expect(page).toHaveScreenshot("homepage-story-start-first-visit.png", { caret: "hide" });
  });

  /* ---------- where the reader is: the question at the opening's foot, and what comes of the answer ---------- */
  const LOUGHTON = { latitude: 51.6494, longitude: 0.0733, accuracy: 20 };
  const question = (page) => page.getByRole("group", { name: "Your location" });
  const farLine = (page) => page.locator(".where.far");
  const shownAt = (page) => page.evaluate(() => window.__forest.host.you());
  const stored = (page) => page.evaluate(() => localStorage.getItem("ff-location-v1"));
  /* `said`: the answer of an earlier visit, here or in the app. `asked` counts how often the browser has been asked where it is */
  const visit = async (page, { said = null, far = 0, first = false, motion = "no-preference" } = {}) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript((said) => {
      window.__unasked = true;
      if (said && !localStorage.getItem("ff-location-v1")) localStorage.setItem("ff-location-v1", said);
      window.asked = 0;
      const get = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...a) => { window.asked++; get(...a); };
    }, said);
    const script = STAND_IN.replace("far: 0", `far: ${far}`);
    if (first) {
      await page.addInitScript(() => localStorage.removeItem("ff-cookie-consent"));
      await withForest(page, script);
    } else await withForest(page, script);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
  };
  const askedTimes = (page) => page.evaluate(() => window.asked);

  test("a reader who has not been asked is asked in the opening, and only a press on Show me has the browser ask: then they are on the map", async ({ page, context }) => {
    const sent = [];
    await visit(page);
    await expect(question(page)).toBeVisible();
    await expect(question(page)).toContainText("Show where you are on the map? Your position stays on this device.");
    expect([await askedTimes(page), await stored(page), await shownAt(page)]).toEqual([0, null, null]);
    /* it covers nothing that is to be pressed */
    const it = await box(question(page));
    for (const part of [page.locator(".cue"), openingPlay(page), stopMoving(page)]) await expect.poll(async () => (await box(part)).bottom).toBeLessThanOrEqual(it.top);
    for (const button of await question(page).getByRole("button").all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    page.on("request", (request) => sent.push(request.url() + (request.postData() || "")));
    await context.setGeolocation(LOUGHTON);
    await context.grantPermissions(["geolocation"]);
    await question(page).getByRole("button", { name: "Show me" }).click();
    await expect.poll(() => shownAt(page)).toEqual({ lon: LOUGHTON.longitude, lat: LOUGHTON.latitude });
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator("#storyStatus")).toHaveText("You are on the map.");
    expect([await askedTimes(page), await stored(page)]).toEqual([1, "granted"]);
    /* the place is on no address, in no request and in nothing that is kept */
    await scrollToBeat(page, "train");
    const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href, window.dataLayer || []]));
    for (const text of [kept, ...sent]) expect(text).not.toMatch(/51\.649|0\.0733/);
  });

  test("Not now is an answer for good, here and in the app, and nothing is asked of the browser", async ({ page }) => {
    await visit(page);
    await question(page).getByRole("button", { name: "Not now" }).press("Enter");
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator(".cue"), "the keyboard keeps its place").toBeFocused();
    expect([await askedTimes(page), await stored(page)]).toEqual([0, "declined"]);
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--consent-space")), "its room is given back").toBe("");
    await page.reload();
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await waitForFrames(page, 20);
    await expect(question(page)).toHaveCount(0);
  });

  for (const [how, go] of [["Play", async (page) => openingPlay(page).click()], ["a scroll", async (page) => scrollToBeat(page, "nature")]]) {
    test(`a reader who sets off by ${how} without an answer is asked no more, until their next visit`, async ({ page }) => {
      await visit(page);
      await expect(question(page)).toBeVisible();
      await go(page);
      await expect(question(page)).toHaveCount(0);
      await expect(stop(page, "nature")).toHaveClass(/\bhere\b/);
      await scrollToBeat(page, "start");
      await waitForFrames(page, 20);
      await expect(question(page)).toHaveCount(0);
      expect([await askedTimes(page), await stored(page)]).toEqual([0, null]);
      await page.reload();
      await expect(question(page)).toBeVisible();
    });
  }

  test("the question waits for the cookie banner, and has its place as soon as that has been answered", async ({ page }) => {
    await visit(page, { first: true });
    await expect(banner(page)).toBeVisible();
    await waitForFrames(page, 20);
    await expect(question(page)).toHaveCount(0);
    await banner(page).getByRole("button", { name: "Decline" }).click();
    await expect(question(page)).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
  });

  test("a reader who has said yes before, here or in the app, is on the map with no question", async ({ page, context }) => {
    await context.setGeolocation(LOUGHTON);
    await context.grantPermissions(["geolocation"]);
    await visit(page, { said: "granted" });
    await expect.poll(() => shownAt(page)).toEqual({ lon: LOUGHTON.longitude, lat: LOUGHTON.latitude });
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator("#storyStatus"), "nothing is announced that was not asked for").toHaveText("");
  });

  for (const [what, options, state] of [["has said Not now", { said: "declined" }, "granted"], ["has blocked it in the browser", {}, "denied"], ["has blocked it since they said yes", { said: "granted" }, "denied"]]) {
    test(`a reader who ${what} is asked nothing, and neither is the browser`, async ({ page }) => {
      await page.addInitScript((state) => { navigator.permissions.query = async () => ({ state }); }, state);
      await visit(page, options);
      await waitForFrames(page, 30);
      await expect(question(page)).toHaveCount(0);
      expect(await askedTimes(page)).toBe(0);
    });
  }

  test("a browser that knows no location has no question", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => { window.__unasked = true; Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined }); });
    await withForest(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await waitForFrames(page, 30);
    await expect(question(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const [code, after] of [[1, "declined"], [2, "granted"], [3, "granted"]]) {
    test(`a browser that ${{ 1: "refuses", 2: "fails", 3: "is too slow" }[code]} leaves the page as it was, and ${code === 1 ? "that is the answer from then on" : "the answer is kept"}`, async ({ page }) => {
      await visit(page);
      await page.evaluate((code) => { navigator.geolocation.getCurrentPosition = (_, no, how) => { window.how = how; no({ code }); }; }, code);
      await question(page).getByRole("button", { name: "Show me" }).click();
      await expect.poll(() => stored(page)).toBe(after);
      expect(await page.evaluate(() => window.how.timeout)).toBe(10000);
      expect(await shownAt(page)).toBe(null);
      await expect(page.locator(".where")).toHaveCount(0);
      await expect(page.locator("#storyStatus")).toHaveText("");
    });
  }

  for (const [metres, words] of [[900, "less than a mile"], [1700, "about 1 mile"], [19400, "about 12 miles"], [70000, "about 45 miles"], [547000, "about 340 miles"], [5570000, "about 3,500 miles"]]) {
    test(`a reader ${metres / 1000} km from the forest is told that it is ${words}, for some seconds, and is not on the map`, async ({ page, context }) => {
      await context.setGeolocation(LOUGHTON);
      await context.grantPermissions(["geolocation"]);
      await visit(page, { said: "granted", far: metres });
      await expect(farLine(page)).toHaveText(`You’re ${words} from the forest`);
      /* the cue and the buttons make room for it, if they have to */
      const covers = async () => { const it = await box(farLine(page)); return (await Promise.all([page.locator(".cue"), openingPlay(page), stopMoving(page)].map(box))).filter((part) => !apart(it, part)).length; };
      await expect.poll(covers).toBe(0);
      expect(await shownAt(page)).toBe(null);
      await expect(farLine(page)).toHaveCount(0, { timeout: 9000 });
    });
  }

  test("a place that is known only to some miles is not shown", async ({ page, context }) => {
    await context.setGeolocation({ ...LOUGHTON, accuracy: 20000 });
    await context.grantPermissions(["geolocation"]);
    await visit(page, { said: "granted" });
    await expect.poll(() => askedTimes(page)).toBe(1);
    await waitForFrames(page, 30);
    expect(await shownAt(page)).toBe(null);
    await expect(page.locator(".where")).toHaveCount(0);
  });

  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [844, 390], [768, 1024]]) {
    test(`at ${width}x${height} the question leaves the cue and Play where they can be pressed, or is not there`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await visit(page);
      await waitForFrames(page, 30);
      const cue = page.locator(".cue");
      const was = await question(page).count();
      if (was) {
        const it = await box(question(page));
        for (const part of [cue, openingPlay(page), stopMoving(page), page.locator(".hero-intro")]) await expect.poll(async () => apart(it, await box(part))).toBe(true);
        await expect(openingPlay(page)).toBeVisible();
        expect(it.left >= 0 && it.right <= width && it.bottom <= height).toBe(true);
      } else expect(height, "only a low screen has no room for it").toBeLessThan(600);
    });
  }

  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the opening asks whether to show where the reader is, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await visit(page, { motion: "no-preference" });
      await expect(question(page)).toBeVisible();
      await expect(page).toHaveScreenshot(`homepage-story-where-${colorScheme}.png`, { caret: "hide" });
    });
    test(`snapshot: homepage story, the opening says how far off the reader is, ${colorScheme} colour scheme`, async ({ page, context }) => {
      await context.setGeolocation(LOUGHTON);
      await context.grantPermissions(["geolocation"]);
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(() => { const wait = window.setTimeout; window.setTimeout = (f, ms, ...a) => wait(f, ms === 6000 ? 600000 : ms, ...a); });
      await visit(page, { said: "granted", far: 19400 });
      await expect(farLine(page)).toBeVisible();
      await expect(page).toHaveScreenshot(`homepage-story-far-${colorScheme}.png`, { caret: "hide" });
    });
  }

  // The stops as a device without 3D shows them.
  const shot = async (page, name, file) => {
    await page.goto("/");
    await scrollFallback(page, name);
    await picturesIn(page.locator(".story-still"));
    await picturesIn(stop(page, name));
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
  // The short screen of a phone held sideways, as a device without 3D shows it.
  for (const name of ["start", "nature"]) {
    test(`snapshot: homepage story, ${name} stop on a phone held sideways`, async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await shot(page, name, `homepage-story-${name}-sideways.png`);
    });
  }
  // The cards that stops share with the forest up. With reduced motion, as the suite has it, nothing moves.
  for (const [what, name, colorScheme] of [["finds", "food", "light"], ["finds", "food", "dark"], ["towns", "loughton", "light"]]) {
    test(`snapshot: homepage story, the ${what} card with its tabs, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, name);
      await page.mouse.move(1, 1);
      await picturesIn(page.locator(".stop-turns.here"));
      await expect(page).toHaveScreenshot(`homepage-story-${what}-tabs-${colorScheme}.png`, { caret: "hide" });
    });
  }
  // The walks card with one of its walks picked, so its turns rest: from a tile, by day and by night, and from the row.
  for (const [what, n, colorScheme] of [["a tile", 1, "light"], ["a tile", 1, "dark"], ["a badge", 2, "light"]]) {
    test(`snapshot: homepage story, the walks card with ${what} pressed, ${colorScheme} colour scheme`, async ({ page }) => {
      if (page.viewportSize().height < 700) await page.setViewportSize(TALL);
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
      await withForest(page);
      await scrollToStop(page, "walks");
      await expect.poll(() => drawnWalk(page)).toBe(0);
      await (n < 2 ? walkTile(page, n) : walkBadge(page, n)).click();
      await expect(walkStops(page)).toHaveText(stopsOf(WALKS[n]));
      await page.mouse.move(1, 1);
      await expect(stopTurns(page)).toBeVisible();
      await picturesIn(stop(page, "walks"));
      await expect(page).toHaveScreenshot(`homepage-story-walks-${what.split(" ")[1]}-${colorScheme}.png`, { caret: "hide" });
    });
  }
  // The walk's card while its line is on its way, at its second stop.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the walks card on a walk with the line about the stop it has come to, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, "walks");
      await comesTo(page, 0, 1, [0, 1]);
      await expect(stop(page, "walks").locator(".here .told")).not.toBeEmpty();
      await picturesIn(stop(page, "walks"));
      await expect(page).toHaveScreenshot(`homepage-story-walks-told-${colorScheme}.png`, { caret: "hide" });
    });
  }

  test("snapshot: homepage story, the walks card with two stops of a walk reached", async ({ page }) => {
    if (page.viewportSize().height < 700) await page.setViewportSize(TALL);
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => drawnWalk(page)).toBe(0);
    await walkTile(page, 1).click();
    await page.evaluate(() => window.__forest.host.onStop(1, 1, [0, 1]));
    await expect(stop(page, "walks").locator(".here .newest")).toHaveText("The Victoria Tavern");
    await page.mouse.move(1, 1);
    await expect(stopTurns(page)).toBeVisible();
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-reached-light.png", { caret: "hide" });
  });
  // Churchill's statue as it is shown while the train waits, held by the button that stops the turns. The forest is a plain sky here.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the caption of Churchill's statue at Woodford, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atWoodford(page);
      await page.clock.runFor(7000);
      await stopTurns(page).click();
      await page.mouse.move(1, 1);
      await page.clock.resume();
      await expect(caption(page)).toHaveCSS("opacity", "1");
      await picturesIn(page.locator(".stop-turns.here"));
      await expect(page).toHaveScreenshot(`homepage-story-statue-${colorScheme}.png`, { caret: "hide" });
    });
  }
  // In the middle of a turn, with the button that stops them. The clock stands, so the line under the tab does too.
  test("snapshot: homepage story, the finds card with the button that stops its turns", async ({ page }) => {
    await atOnce(page, "nature", 3500);
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    await picturesIn(page.locator(".stop-turns.here"));
    await expect(stopTurns(page)).toBeVisible();
    await expect(page).toHaveScreenshot("homepage-story-finds-turning.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the train card with the journey paused", async ({ page }) => {
    await atOnce(page, "train", 5000);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(400);
    await expect(startTurns(page)).toBeVisible();
    await picturesIn(stop(page, "train"));
    await expect(page).toHaveScreenshot("homepage-story-train-paused.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the trees card held above the cookie banner", async ({ page }) => {
    await firstVisit(page);
    await scrollToStop(page, "trees");
    await expect.poll(() => reach(page, "trees")).toBe(true);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-first-visit.png", { caret: "hide" });
  });
});
