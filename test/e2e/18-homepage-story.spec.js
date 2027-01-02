/**
 * The homepage's scroll story (spec/spec-marketing.md §5): cards that read over a still picture of the forest, and what
 * they do once the 3D forest is up. The forest itself is a stand-in here (a GPU is not to be had), so these cover what
 * the page asks of it and shows; the engine has its own tests.
 */
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { walkFacts, FEATURED, MEET, ROUND: ROUND_ID } = require("../../scripts/build-home-story.js");
/* the walks of the page's rail as it has them, and after those that by the veteran trees, with its eight trees */
const WALKS = [...walkFacts(), { id: ROUND_ID, name: "Veteran tree walk", km: 3, round: true, stops: [], trees: MEET }];
const DRAWN = require("../../assets/home/story/walks.json");
const TOWNS = require("../../assets/home/story/towns.json").towns;
const { readReleaseVersion } = require("../../scripts/release-version");
const { picturesIn, waitForFrames, steadyConnection } = require("./helpers");

/* where the land is in each still picture, as the script that draws them wrote it down (without the towns' own pictures, which are kept in another file) */
const STILLS = new Function("PLACES_TOWN_STILLS", `${/const PLACES_MAP_STILLS = [\s\S]*?\n};/.exec(fs.readFileSync(path.join(__dirname, "..", "..", "js", "places-map.js"), "utf8"))[0]} return PLACES_MAP_STILLS;`)({});
const STOPS = ["start", "nature", "food", "history", "train", "leytonstone", "woodford", "cows", "tag", "walks", "trees", "filters", "news"];
const stop = (page, name) => page.locator(`.stop[data-stop="${name}"]`);
/* a station of the line across the journey's card that is off to the side of it */
const passed = (el) => { const [it, room] = [el, el.closest(".line-window")].map((one) => one?.getBoundingClientRect()); return !!room && ((it.left + it.right) / 2 < room.left || (it.left + it.right) / 2 > room.right); };
/* With the forest up some stops share a card, and each has a tab there. On the journey's card those are the three stations that the train stops at, on the line across its top */
const TABS = { nature: "Nature", food: "Food", history: "History", leytonstone: "Leytonstone", woodford: "Woodford", cows: "Loughton" };
const JOURNEY = ["leytonstone", "woodford", "cows"];
/* the tree beside the herd that is looked up, by its tag */
const TAG = /data-fig="tag-number">(\d+)</.exec(fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8"))[1];
const tab = (page, name) => page.locator(".turn-tabs").getByRole("button", { name: TABS[name], exact: true });

// A forest that records what it is asked (`lit`: which kinds, and how many places their signs count), and whose train is at the station that the look has got to. `window.__forest.options.fail` makes it give up after opening.
const STAND_IN = `
window.HomeForest3d = { create: async (host) => {
  const log = (window.__forest = { host, far: 0, station: [], looks: 0, lit: [], names: [], pointed: null, walked: 0, sights: null, icons: {}, ways: null, herds: [], strolled: [], bare: [], hows: [], streets: [], resized: 0, destroyed: false, look: null });
  return {
    prepare: async () => true,
    open: async (how) => { Object.assign(log, { how, waits: !!how.until?.(), first: log.look }); host.stage.append(document.createElement("canvas")); return true; },
    look: (look) => {
      log.look = look;
      log.looks++;
      log.names.push(look.names);
      const [[a, k]] = look.mix;
      return a.rail ? "Leytonstone" : null;
    },
    light: (key, points) => { log.lit.push([key, points.reduce((all, [, , n]) => all + n, 0)]); if (key) log.icons[key] = [...new Set(points.map(([, , , icon]) => icon))]; },
    sights: (walk) => { log.sights = walk; }, veterans: (walk) => { log.round = walk; },
    walks: (list) => { list.forEach((w) => { w.shown = !!(w.line || w.at).length; w.near = false; }); log.walked++; },
    stroll: (i, how) => { log.strolled.push(i); log.bare.push(!!(how?.bare || how?.names)); log.hows.push({ i, ...how, stopped: host.stopped(), at: performance.now() }); },
    ways: (list) => { log.ways = list; }, herds: () => log.herds, far: () => log.far,
    station: ({ onBoard, good }) => { Object.assign(log, { onBoard, good }); return { start: () => { log.station.push("start"); if ("__board" in window) onBoard(window.__board && { at: Date.now(), rows: window.__board }); }, stop: () => log.station.push("stop") }; },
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
/* All words in it 8% wider, as in a browser whose fonts are a little wider than here: each letter has its share of that after it. Again for words that have changed, and `by` 0 has them as they were */
const widen = (locator, by = 0.08) => locator.evaluate((root, by) => {
  const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
  const all = [root, ...root.querySelectorAll("*")].filter((el) => own(el).length);
  for (const el of all) el.style.letterSpacing = "";
  const spacing = all.map((el) => {
    const range = document.createRange();
    let [wide, letters] = [0, 0];
    for (const words of own(el)) {
      range.selectNodeContents(words);
      for (const { width } of range.getClientRects()) wide += width;
      letters += words.textContent.length;
    }
    return (parseFloat(getComputedStyle(el).letterSpacing) || 0) + (by * wide) / letters;
  });
  all.forEach((el, i) => { if (by) el.style.letterSpacing = `${spacing[i]}px`; });
}, by);
/* The page is scrolled to `top`, and has heard of it */
const scrollPage = (page, top) => page.evaluate(async (top) => {
  const was = scrollY;
  const heard = new Promise((done) => addEventListener("scroll", done, { once: true }));
  scrollTo({ top, behavior: "instant" });
  if (scrollY !== was) await heard;
}, top);
/* The journey's stops are on one card with a screen of scrolling for each. How far down each begins, in screens. Where that card is taller than the screen it has only the one, and all
   of them begin at its head */
const further = (page, name) => page.evaluate((n) => (n > 0 && !document.querySelector("[data-each]").matches(".is-tall") ? n : 0), JOURNEY.indexOf(name));
/* to where the stop's card waits in view, and no further. A clock that stands is wound on by `ms`, for the page to answer */
async function scrollToBeat(page, name, ms = 0) {
  await scrollPage(page, await page.evaluate(([name, screens]) => {
    const top = document.querySelector(`.stop[data-stop="${name}"]`).closest(".story-stops > *").getBoundingClientRect().top + scrollY;
    return name === "start" ? 0 : name === "news" ? top : top + screens * innerHeight + 2;
  }, [name, await further(page, name)]));
  if (ms) await page.clock.runFor(ms);
  await expect(page.locator(`.story-stops > .here[data-stop="${name}"], .story-stops > .here [data-stop="${name}"]`)).toHaveCount(1);
  /* a tall card begins with Leytonstone */
  if (name === "woodford" && !await further(page, name) && !await stop(page, name).evaluate((el) => el.matches(".here"))) await tab(page, name).evaluate((el) => el.click());
}
/* and with its tab pressed, where another stop on that card may have its turn */
async function scrollToStop(page, name) {
  await scrollToBeat(page, name);
  if (TABS[name] && !await further(page, name)) await (JOURNEY.includes(name) ? tab(page, name).evaluate((el) => el.click()) : tab(page, name).click());
  else if (JOURNEY.includes(name)) await page.evaluate((name) => { location.hash = `#${name === "cows" ? "loughton" : name}`; }, name);
  await expect(stop(page, name)).toHaveClass(/\bhere\b/);
}
const lastLit = (page) => page.evaluate(() => window.__forest.lit.at(-1)?.[0] ?? null);
/* to the last of the screens that the journey's stops share, or back to the first of them */
async function scrollToTown(page, last) {
  await scrollPage(page, await page.evaluate((last) => document.querySelector("[data-each]").getBoundingClientRect().top + scrollY + (last ? 2 * innerHeight : 2), last));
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
/* The walks card: a card for each walk on a rail, and what there is of each for a screen reader. A walk goes by its place `n` in the list that the map has */
const walkPanel = (page, n) => stop(page, "walks").locator(`.walk-way[data-way="${WALKS[n].id}"]`);
const railOf = (page) => stop(page, "walks").getByRole("listbox", { name: "Walks" });
const railCard = (page, n) => railOf(page).getByRole("option").nth(SHOWN.indexOf(n));
/* the reader presses the card of walk `n`, wherever it is just now, and it stays in the middle */
/* the last is the one that a press opens, so it is brought there by the keyboard */
const bringCard = async (page, n) => {
  await railCard(page, n === VETERANS ? FOURTH : n).evaluate((el) => el.click());
  if (n === VETERANS) await railOf(page).press("ArrowRight");
};
const seenOf = (part) => part.evaluate((el) => { let all = 1; for (let e = el; e; e = e.parentElement) all *= Number(getComputedStyle(e).opacity); return all; });
/* what a walk earns, as the page writes it, with the words for a screen reader */
const paysOf = ({ trees = [] }) => (trees.length ? `+${trees.length}${trees.length === 1 ? "1 coin for its tree" : `${trees.length} coins for its trees`}` : "");
const [PUB, ROYAL] = ["loughton-pub-trail", "royal-hunting-forest"].map((id) => WALKS.findIndex((w) => w.id === id));
/* the order in which the page has them */
const VETERANS = WALKS.length - 1;
const SHOWN = [...FEATURED.map((id) => WALKS.findIndex((w) => w.id === id)), VETERANS];
const [FIRST, SECOND, THIRD, FOURTH] = SHOWN;
/* a round has the stop that it comes back to only once */
const stopsOf = ({ stops }) => stops.map((s) => s[2]).filter((name, i, all) => all.indexOf(name) === i);
/* the reader's coins, beside the journey's buttons */
const scoreOf = (page) => page.locator(".score");
/* the way that the map draws along, with the name at its end, and the walk that goes by there: the one whose line it has, or whose name came up last. Neither is -1 */
const drawnWalk = (page) => page.evaluate(() => { const { strolled, bare } = window.__forest; return bare.at(-1) ? -1 : strolled.at(-1) ?? -1; });
const lineOn = async (page) => { const n = await page.evaluate(() => { const { strolled, bare } = window.__forest; const { names } = window.__forest.hows.at(-1) || {}; return names ? names.at(-1) : bare.at(-1) ? strolled.at(-1) : -1; }); return n === "veterans" ? VETERANS : n; };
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
  if (await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  await stopTurns(page).click();
  await cardRests(page);
}
/* A card that still slides in is scrolled to by a click on it, which takes the page on to the next stop: so it has come to rest first, and one that only begins to slide in is hardly further
   on from one look to the next */
async function cardRests(page) {
  let was = "";
  await expect.poll(async () => {
    const at = await page.evaluate(() => [...document.querySelectorAll(".stop.here :is(.stop-card, .rail-walk.here)")].flatMap((el) => { const { left, top } = el.getBoundingClientRect(); return [Math.round(left), Math.round(top), [el, el.closest(".stop")].flatMap((one) => one.getAnimations()).filter((a) => a.playState === "running" && a.effect.getComputedTiming().endTime < 1e5).length]; }).join());
    const still = at === was && at.split(",").every((n, i) => i % 3 < 2 || n === "0");
    was = at;
    return still;
  }).toBe(true);
}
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
        "Looking for a bit of history?", "21 minutes from London", "Real buses and trains", "Woodford", "Want to find the cows?",
        "Verify a tree to earn a coin", "How about a walk?", "Meet the veteran trees", "What are you here for?", "Join the beta waiting list", "You’re signed up", "No need to wait for the map",
      ]);
      await expect(stop(page, "nature").getByRole("link", { name: /veteran trees/ })).toHaveAttribute("href", "/nearby/trees/");
      await expect(stop(page, "filters").getByRole("link", { name: /Food/ })).toHaveAttribute("href", "/nearby/food/");
      await expect(stop(page, "woodford").getByRole("link", { name: "Go into Woodford" })).toHaveAttribute("href", "/places/woodford/");
      await expect(stop(page, "woodford").getByRole("link", { name: /Explore all \d+ towns/ })).toHaveAttribute("href", "/places/");
      // The tagged tree's record is all there, and in words for a screen reader.
      await expect(stop(page, "tag").locator("dd").first()).toBeVisible();
      await expect(stop(page, "tag")).toContainText(`Tag ${TAG} is an English oak`);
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
    await expect.poll(() => lineOn(page)).toBe(FIRST);
    expect(tries).toBe(2);
  });

  test("the walk round the veteran trees that did not come at the start is asked for again at the next stop, and handed to the forest", async ({ page }) => {
    let tries = 0;
    await page.route("**/assets/home/story/veteran-walk.json", (route) => (++tries === 1 ? route.fulfill({ status: 503, body: "" }) : route.continue()));
    await withForest(page);
    await expect.poll(() => tries).toBe(1);
    await atRest(page);
    await scrollToStop(page, "nature");
    await expect.poll(() => page.evaluate(() => window.__forest.round?.line)).toEqual(require("../../assets/home/story/veteran-walk.json").line);
    expect(tries).toBe(2);
  });

  test("with no signal each list is asked for once at a stop, however long the reader stays, and again as they come back", async ({ page }) => {
    const tries = {};
    await page.route("**/assets/home/story/*.json", (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop();
      tries[name] = (tries[name] || 0) + 1;
      return route.abort();
    });
    await withMotion(page);
    /* the lists that the story asks for by itself as it opens */
    await expect.poll(() => Object.keys(tries).sort()).toEqual(expect.arrayContaining(["cow-routes.json", "grid.json", "sights.json", "towns.json", "veteran-walk.json", "walks.json"]));
    const asks = async (name) => {
      const before = { ...tries };
      await scrollToBeat(page, name);
      /* many frames, with the time between them that a refusal takes */
      for (let n = 0; n < 30; n++) await page.clock.runFor(100);
      return Object.fromEntries(Object.entries(tries).map(([list, n]) => [list, n - (before[list] || 0)]));
    };
    for (const name of ["nature", "walks", "cows", "walks"]) {
      const more = await asks(name);
      for (const [list, n] of Object.entries(more)) expect(n, `${list} at ${name}`).toBeLessThan(2);
      if (name === "walks") expect(more["walks.json"], "and it is asked for").toBe(1);
    }
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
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
    test(`the walks card ${why} is a short list of its five walks, each with its name, what there is to see on it and its length, and no control that does nothing`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ javaScriptEnabled: !off, baseURL, viewport: TALL });
      const page = await context.newPage();
      try {
        await page.route("**/assets/home/story.js", (route) => route.abort());
        await page.goto("/");
        const card = stop(page, "walks");
        const shown = SHOWN.map((n) => WALKS[n]);
        await expect(card.getByRole("heading", { level: 3 })).toHaveText(shown.map((w) => w.name));
        await expect(card.locator(".walk-about"), "with what there is to see on it").toHaveText([/^The loppers /, /^Past /, /^Five /, /^Dick Turpin/, /^Eight /]);
        await expect(card.locator(".walk-named p:not(.walk-about)")).toHaveText(shown.map((w) => `${w.km.toFixed(1)} km${w === WALKS[PUB] || w.round ? " round" : ""}, ${w.round ? "8 trees" : `${stopsOf(w).length} stops`} ${paysOf(w)} Beta`));
        const tops = [];
        for (const n of SHOWN) {
          await expect(walkPanel(page, n).locator(".stop-name")).toHaveText(stopsOf(WALKS[n]));
          expect(await walkPanel(page, n).locator(".walk-list").evaluate((el) => el.offsetHeight > 100), "its stops are for a screen reader").toBe(false);
          for (const trees of await walkPanel(page, n).locator(".coin-trees").all()) expect(await trees.evaluate((el) => el.offsetHeight), "how many trees pay a coin is on the walk's line").toBeLessThan(2);
          tops.push((await box(walkPanel(page, n))).top);
        }
        expect(tops, "one under another").toEqual([...tops].sort((a, b) => a - b));
        await expect(card.locator(".walk-badge").first()).toHaveCSS("background-image", /walk-badges/);
        await expect(card.locator(".walk-now, .walk-turns, .walk-rail")).toHaveCount(0);
        await expect(card.getByRole("button")).toHaveCount(0);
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
      await expect(page.locator(".story canvas, .story button.fact")).toHaveCount(0);
      await expect(stop(page, "tag").locator(".typed")).toHaveText(TAG);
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

  /* a line on which what the forest needs does not come: its script, or the script and none of its pictures. `come` lets all of it through */
  const PAINTED = STAND_IN.replace("prepare: async () => true,", "prepare: async () => { await host.ahead(\"/data/places-map/trees.webp\"); await host.ahead(\"/data/places-map/hunting-lodge.webp\"); return true; },");
  async function slowLine(page, what, address = "/") {
    await page.clock.install();
    await page.addInitScript(() => {
      window.__homeForest3dForce = true;
      /* how long the page has counted that it waits, which it does every quarter of a second */
      window.__waited = 0;
      const own = window.setInterval;
      window.setInterval = (f, ms, ...rest) => own(ms === 250 ? () => { window.__waited += ms; f(); } : f, ms, ...rest);
    });
    const answers = (route) => route.fulfill({ contentType: "text/javascript", body: PAINTED });
    let come;
    if (what === "script") come = await holdBack(page, "**/assets/home/forest-3d.js", answers);
    else {
      await page.route("**/assets/home/forest-3d.js", answers);
      come = await holdBack(page, "**/data/places-map/*.webp");
    }
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto(address, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".pilot")).toHaveCount(1);
    return come;
  }
  /* where each stop's card and what is in it is on the page, whichever of them is on the screen */
  const laidOut = (page) => page.locator(".stop").evaluateAll((stops) => stops.map((el) => {
    const card = el.querySelector(".stop-card, .hero-intro, .ending") || el;
    const { top, height } = card.getBoundingClientRect();
    return [el.dataset.stop, Math.round(top + scrollY), Math.round(height), getComputedStyle(el).opacity];
  }));
  const chromeOf = (page) => page.locator(".story :is(.pilot, .play, .turn-tabs, canvas, .story-forest, .exhibits)");
  const gaveUp = (page) => expect(chromeOf(page)).toHaveCount(0);

  for (const what of ["script", "pictures"]) {
    test(`on a slow line, with the forest's ${what} still to come after 8 seconds, the page is the ordinary homepage from then on, and stays where the reader has it`, async ({ page, browser, baseURL }) => {
      const come = await slowLine(page, what);
      await scrollToBeat(page, "train");
      const title = stop(page, "train").getByRole("heading");
      const at = (await box(title)).top;
      await page.clock.runFor(6000);
      await expect(page.locator(".pilot"), "it is waited for so long").toHaveCount(1);
      await page.clock.runFor(3000);
      await gaveUp(page);
      expect(Math.abs((await box(title)).top - at), "what is being read stays in its place").toBeLessThanOrEqual(1);
      /* a card for every stop, one under another, and all of them as on a device that has no 3D */
      const without = await browser.newPage({ baseURL, viewport: page.viewportSize() });
      try {
        await without.goto("/");
        const cards = await laidOut(without);
        expect(cards.every(([, top], i) => !i || top >= cards[i - 1][1] + cards[i - 1][2])).toBe(true);
        await expect.poll(() => laidOut(page)).toEqual(cards);
      } finally {
        await without.close();
      }
      /* it does not come later either, once the line has let everything through */
      const later = [];
      page.on("request", (request) => { if (/\/(data\/places-map|assets\/home\/story\/.*\.json)/.test(request.url())) later.push(request.url()); });
      come();
      await page.waitForLoadState("networkidle");
      await page.clock.runFor(10_000);
      await gaveUp(page);
      expect(later).toEqual([]);
      const way = stop(page, "history").getByRole("link", { name: "See history on the map" });
      await way.click();
      await expect(page).toHaveURL(/\/nearby\/history\/$/);
    });
  }
  test("on a slow line a page that is opened at the cows has their card before the reader, and still has once it does without the forest", async ({ page }) => {
    await slowLine(page, "script", "/#cows");
    const title = stop(page, "cows").getByRole("heading");
    await expect(title).toBeInViewport();
    const at = (await box(title)).top;
    await page.clock.runFor(9000);
    await gaveUp(page);
    expect(Math.abs((await box(title)).top - at)).toBeLessThanOrEqual(1);
    await expect(stop(page, "cows").getByRole("link", { name: "See the cows on the map" })).toBeInViewport();
    /* and an address of another stop goes there, as on any page */
    await page.evaluate(() => { location.hash = "#loughton"; });
    await expect(stop(page, "cows").getByRole("heading")).toBeInViewport();
    await page.evaluate(() => { location.hash = "#tag"; });
    await expect(stop(page, "tag").getByRole("heading")).toBeInViewport();
  });
  test("a page that has done without the forest for its slow line leaves a reader at the top there, with the way on as a link", async ({ page }) => {
    await slowLine(page, "script");
    await page.clock.runFor(9000);
    await gaveUp(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.locator(".cue").click();
    await expect(stop(page, "nature").getByRole("heading", { level: 2 })).toBeInViewport();
  });
  test("a reader who has pressed the opening's cue, and is on the way down as the page does without the forest for its slow line, comes to the heading of the first stop, and the page is the ordinary one and stands still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await slowLine(page, "script");
    await pause(page);
    await windUntil(page, () => page.evaluate(() => window.__waited >= 7500), 50);
    const at = () => page.evaluate(() => scrollY);
    await page.locator(".cue").click();
    const places = [];
    for (let i = 0; i < 30 && await page.locator(".pilot").count(); i++) {
      places.push(await at());
      await page.clock.runFor(50);
    }
    await gaveUp(page);
    expect(places.at(-1), "it had set out").toBeGreaterThan(0);
    expect(places.at(-1), "and was still on its way").toBeLessThan(await page.evaluate(() => innerHeight * 0.9));
    const title = stop(page, "nature").getByRole("heading", { level: 2 });
    const isThere = async (why) => {
      await expect(title, why).toBeInViewport({ ratio: 1 });
      await expect(title, `${why}: the keyboard goes along`).toBeFocused();
      expect(await page.evaluate(() => [document.documentElement.classList.contains("story-3d"), document.querySelector(".story").matches(".is-away"), document.querySelectorAll(".story-stops :is(.here, .past)").length]), why).toEqual([false, false, 0]);
    };
    await isThere("at once");
    const stood = await at();
    await page.clock.runFor(3000);
    expect(await at(), "nothing moves the page any more").toBe(stood);
    await isThere("later");
  });
  test("a slow device that has all of the forest, and is still drawing it after 8 seconds, is not taken for a slow line", async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN.replace("prepare: async () => true,", "prepare: () => new Promise((done) => { setTimeout(() => done(true), 20000); }),") }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.clock.runFor(15_000);
    await expect(page.locator(".story")).not.toHaveClass(/\bis-(live|plain)\b/);
    await page.clock.runFor(6000);
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
  });

  test("has no sideways scroll, gives every control a 44px target, and keeps its headings in order", async ({ page }) => {
    await page.goto("/");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`).toBe(true);
      const small = await page.evaluate(() => [...document.querySelectorAll(".site-head a, .story :is(.cta-btn, a.fact, .more, .perks a, .knob, input#email)")]
        .filter((el) => el.getClientRects().length && Math.round(el.getBoundingClientRect().height) < 44).map((el) => el.textContent.trim() || el.id));
      expect(small, `${width}px`).toEqual([]);
    }
    const levels = await page.locator("main h1, main h2, main h3").evaluateAll((hs) => hs.filter((h) => h.getClientRects().length).map((h) => Number(h.tagName[1])));
    expect(levels[0]).toBe(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
  });

  test("a kind of tree tapped on nature's card shows only that kind, and a second tap puts it away", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "nature");
    const oaks = stop(page, "nature").getByRole("button", { name: /oaks/ });
    await oaks.click();
    await expect(oaks).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => lastLit(page)).toBe("oak");
    await expect(page.locator("#storyStatus")).toHaveText("Showing oaks on the map");
    expect(await page.evaluate(() => window.__forest.lit.at(-1)[1])).toBeGreaterThan(10);
    await oaks.click();
    await expect(oaks).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => lastLit(page)).toBe("wild");
  });

  /* which of nature's two lists of trees is to be seen, and the tile in it that is marked for what the map has */
  const leafOf = (page) => stop(page, "nature").evaluate((el) => ({
    seen: [...el.querySelectorAll("[data-leaf]")].filter((leaf) => getComputedStyle(leaf).opacity === "1").map((leaf) => leaf.dataset.leaf).join(),
    marked: [...el.querySelectorAll("[data-leaf] .fact")].filter((fact) => parseFloat(getComputedStyle(fact, "::before").borderTopWidth) > 0 && getComputedStyle(fact, "::before").content !== "none").map((fact) => fact.lastElementChild.textContent).join(),
  }));
  test("nature has the types of its trees with their numbers first, and then its ages on the map one after another, each with its figure marked, in about seven seconds, and the card keeps its height and holds the camera still", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "nature");
    await pause(page);
    await page.clock.runFor(1600);
    expect(await lastLit(page), "all of nature first").toBe("wild");
    await expect.poll(() => leafOf(page)).toEqual({ seen: "kind", marked: "" });
    await expect(stop(page, "nature").getByRole("button", { name: /^[\d,]+\s*(beeches|oaks|hornbeams|others)$/ }), "each type with its number").toHaveCount(4);
    const high = await card(page, "nature").evaluate((el) => el.offsetHeight);
    const at = await page.evaluate(() => JSON.stringify(window.__forest.look.mix[0][0]));
    const told = [];
    let took = 1600;
    for (; took < 15000 && await stageOn(page) === "nature"; took += 100) {
      await page.clock.runFor(100);
      if (await stageOn(page) !== "nature") break;
      const lit = await lastLit(page);
      if (lit === "wild" || told.at(-1)?.[0] === lit) continue;
      /* the ages come up where the kinds were, which takes them a moment */
      await expect.poll(async () => (await leafOf(page)).seen).toBe("age");
      const { seen, marked } = await leafOf(page);
      told.push([lit, seen, marked, took]);
      expect(await card(page, "nature").evaluate((el) => el.offsetHeight)).toBe(high);
      expect(await page.evaluate(() => JSON.stringify(window.__forest.look.mix[0][0]))).toBe(at);
    }
    expect(told.map((one) => one.slice(0, 3))).toEqual([["under100", "age", "under 100"], ["from100", "age", "100 to 149"], ["from150", "age", "150 to 199"], ["over200", "age", "200 or more"]]);
    told.slice(1).forEach(([age, , , at], i) => expect(at - told[i][3], `${age} has as long as the others`).toBeCloseTo(1100, -3));
    /* with the camera's way there */
    expect(took, "it is not long about it").toBeLessThan(6800 + 1700);
  });

  test("with reduced motion nature's trees stand still, and the reader goes to them by age with a button", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "nature");
    expect(await lastLit(page)).toBe("wild");
    expect(await leafOf(page)).toEqual({ seen: "kind", marked: "" });
    const byAge = stop(page, "nature").getByRole("button", { name: "By age", exact: true });
    expect((await byAge.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await byAge.click();
    await expect(byAge).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => leafOf(page)).toEqual({ seen: "age", marked: "" });
    await stop(page, "nature").getByRole("button", { name: /200 or more/ }).click();
    await expect.poll(() => lastLit(page)).toBe("over200");
    await expect(page.locator("#storyStatus")).toHaveText("Showing 200 or more on the map");
  });

  test("the list of nature's trees that is not shown is not reached with the Tab key or by a screen reader, and the one that is shown is", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "nature");
    const nature = stop(page, "nature");
    const byAge = nature.getByRole("button", { name: "By age", exact: true });
    /* what the Tab key comes to in the two lists, from the card's title on */
    const tabbed = async () => {
      await nature.locator("h2").evaluate((el) => { el.tabIndex = -1; el.focus(); });
      const at = [];
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press("Tab");
        const tile = await page.evaluate(() => {
          const el = document.activeElement;
          const list = el.closest("[data-leaf]");
          return el.closest('[data-stop="nature"]') ? (list ? `${list.dataset.leaf}: ${el.lastElementChild.textContent}` : "") : null;
        });
        if (tile === null) break;
        if (tile) at.push(tile);
      }
      return at;
    };
    const [kinds, ages] = [["beeches", "oaks", "hornbeams", "others"], ["under 100", "100 to 149", "150 to 199", "200 or more"]];
    const read = (names) => Promise.all(names.map((name) => nature.getByRole("button", { name }).count()));
    await expect.poll(() => read([...kinds, ...ages])).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
    expect(await tabbed()).toEqual(kinds.map((name) => `kind: ${name}`));
    await scrollToStop(page, "nature");
    await byAge.click();
    await expect.poll(() => leafOf(page)).toEqual({ seen: "age", marked: "" });
    await expect.poll(() => read([...kinds, ...ages])).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(await tabbed()).toEqual(ages.map((name) => `age: ${name}`));
  });

  test("a kind that the reader picks on nature's card holds the journey there, and by age it goes on from the youngest", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "nature");
    await pause(page);
    await page.clock.runFor(500);
    await stop(page, "nature").getByRole("button", { name: /hornbeams/ }).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(30000);
    expect(await stageOn(page)).toBe("nature");
    expect(await lastLit(page)).toBe("hornbeam");
    await stop(page, "nature").getByRole("button", { name: "By age", exact: true }).click();
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.activeElement.blur());
    await page.clock.runFor(300);
    expect(await lastLit(page)).toBe("under100");
    await expect(stop(page, "nature").getByRole("button", { name: /hornbeams/ })).toHaveAttribute("aria-pressed", "false");
    await goesOnFrom(page, "nature");
  });

  for (const [width, height, high] of [[320, 568, 0], [390, 664, 350], [390, 844, 440]]) {
    test(`nature's card with its trees by type and by age is whole in view at ${width}x${height}, with room for the forest over it, and nothing on it is smaller than can be read`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "nature");
      const { top, bottom } = await box(page.locator(".stop-turns.here .turns-card"));
      expect(bottom).toBeLessThanOrEqual(height);
      if (high) expect(bottom - top).toBeLessThanOrEqual(high);
      const small = await card(page, "nature").evaluate((el) => [...el.querySelectorAll("*")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11.8).map((e) => e.textContent));
      expect(small).toEqual([]);
      await expect(card(page, "nature")).toContainText("Estimated from the girth of");
      const over = await card(page, "nature").evaluate((el) => [...el.querySelectorAll(".fact")].filter((o) => o.scrollWidth > o.clientWidth + 1 || o.scrollHeight > o.clientHeight + 1).map((o) => o.textContent));
      expect(over).toEqual([]);
    });
  }

  test("what is pressed on a card that is still coming up is for its own stop, to which the page goes", async ({ page }) => {
    await page.setViewportSize({ width: 1404, height: 749 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await scrollNear(page, "nature", 0.6);
    await expectOn(page, "start");
    const oaks = stop(page, "nature").getByRole("button", { name: /oaks/ });
    await oaks.click();
    await expectOn(page, "nature");
    await expect(oaks).toHaveAttribute("aria-pressed", "true");
    expect(await lastLit(page)).toBe("oak");
    await expect(page.locator("#storyStatus")).toHaveText("Showing oaks on the map");
    for (const [name, before, first] of [["food", "start", "nature"], ["woodford", "train", "leytonstone"]]) {
      await scrollNear(page, first, 0.6);
      await expectOn(page, before);
      await tab(page, name).click();
      await expectOn(page, name);
      await pageRests(page);
      await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
      await expect(stop(page, name).locator("h2")).toBeInViewport({ ratio: 1 });
    }
    await scrollNear(page, "filters", 0.6);
    await expectOn(page, "trees");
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
    for (const [name, tile] of [["nature", /ponds and streams/], ["nature", /oaks/], ["filters", /Food/]]) {
      await scrollToStop(page, name);
      const button = stop(page, name).getByRole("button", { name: tile });
      await expect.poll(() => look(button), name).toEqual(plain);
      await button.click();
      await page.mouse.move(1, 1);
      await expect.poll(async () => (await look(button)).foot, name).toBe(true);
      expect((await look(button)).tint, name).not.toBe(plain.tint);
    }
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
    await expect.poll(() => page.evaluate(() => window.__forest.look.mix[0][0].towns), "the map goes in to it").toEqual(["loughton"]);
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
    const more = ordinary + kept ? `, and ${(ordinary + kept).toLocaleString("en-GB")} ${nature ? "other" : kept ? "street, park and protected" : "street and park"} trees` : "";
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
    expect(townWords("chingford")).toMatch(/^[\d,]+ places and features in Chingford, and [\d,]+ street, park and protected trees$/);
    expect(townWords("chingford", true)).toMatch(/^\d+ veteran trees, ponds and streams in Chingford, and [\d,]+ other trees$/);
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

  for (const [width, height] of [[360, 640], [390, 664], [390, 844], [1280, 800], [1404, 749]]) {
    test(`at ${width}x${height} the figures of a town take two lines at most, with room for wider fonts, and nothing else on the filters card moves by more than one from town to town`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "filters");
      const filters = stop(page, "filters");
      const seen = [];
      for (const kind of [null, /Nature/]) {
        if (kind) await filters.getByRole("button", { name: kind }).click();
        for (const slug of ["", ...Object.keys(TOWNS)]) {
          await filters.getByRole("combobox").selectOption(slug);
          const measured = () => filters.locator(".stop-card").evaluate((card) => {
            const lead = card.querySelector(".lead");
            const line = parseFloat(getComputedStyle(lead).lineHeight);
            return { line, lines: Math.round(lead.offsetHeight / line), high: card.offsetHeight, parts: [...card.children].filter((el) => el !== lead).map((el) => el.offsetHeight).join() };
          });
          const plain = await measured();
          await widen(filters.locator(".lead"));
          seen.push({ slug, ...plain, wider: (await measured()).lines });
          await widen(filters.locator(".lead"), 0);
        }
      }
      expect(seen.filter(({ wider }) => wider > 2).map(({ slug, wider }) => `${slug}: ${wider}`), "more than two lines with words 8% wider").toEqual([]);
      for (const { slug, line, lines, high, parts } of seen) {
        expect(lines, slug).toBeLessThanOrEqual(2);
        expect(high - seen[0].high, slug).toBeLessThanOrEqual(line + 1);
        expect(parts, slug).toBe(seen[0].parts);
      }
    });
  }

  test("a town's card ends as far under its last words as the others do under their button, and a finger has all of the link to itself", async ({ page }) => {
    await withForest(page);
    /* how far the card goes on under what is lowest on it: the button's own edge, or the words of a link */
    const under = (name) => stop(page, name).locator(".stop-card").evaluate((card) => {
      const ends = [...card.querySelectorAll(".cta-btn, .more")].filter((el) => el.getClientRects().length).map((el) => {
        const words = document.createRange();
        words.selectNodeContents(el);
        return (el.matches(".more") ? words : el).getBoundingClientRect().bottom;
      });
      return card.getBoundingClientRect().bottom - Math.max(...ends);
    });
    const usual = await under("filters");
    for (const name of ["woodford", "cows"]) {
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

  /* a button and the link beside it: whether they are inside their row's own width, and on how many lines */
  const waysOn = (two) => two.evaluate((el) => {
    const [room, ...ways] = [el, ...el.children].map((way) => way.getBoundingClientRect());
    return { inside: ways.every((way) => way.left >= room.left - 0.5 && way.right <= room.right + 0.5), rows: ways.filter((way, i) => !i || way.top >= ways[i - 1].bottom - 1).length };
  });
  for (const width of [320, 360, 390]) {
    test(`the two ways on from Woodford stay in its card on a low phone ${width} wide, with both its landmarks there once the movement is stopped`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await withMotion(page);
      await scrollToStop(page, "leytonstone");
      await page.getByRole("button", { name: "Pause" }).click();
      await scrollToStop(page, "woodford");
      await expect(page.locator(".story.is-told")).toHaveCount(1);
      const two = stop(page, "woodford").locator(".two");
      expect(await waysOn(two)).toEqual({ inside: true, rows: 1 });
      await widen(two);
      expect(await waysOn(two), "with words 8% wider").toEqual({ inside: true, rows: 1 });
    });
  }
  for (const [width, height] of [[360, 640], [360, 740], [390, 844], [1280, 800]]) {
    test(`at ${width}x${height} the two ways on from the cows are beside each other in their card, in wider fonts too`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "cows");
      const two = stop(page, "cows").locator(".two");
      expect(await waysOn(two)).toEqual({ inside: true, rows: 1 });
      await widen(two);
      expect(await waysOn(two), "with words 8% wider").toEqual({ inside: true, rows: 1 });
    });
  }

  for (const [width, height] of [[390, 664], [1404, 749]]) {
    test(`at the filters the beta's waiting list peeks in under the card, so that there is visibly more to come, at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToBeat(page, "filters");
      await expect.poll(() => page.evaluate(() => {
        const top = Math.min(...[...document.querySelectorAll(".join-art > *, .join")].map((el) => el.getBoundingClientRect().top));
        const card = document.querySelector('.stop[data-stop="filters"] .stop-card').getBoundingClientRect();
        /* beside the card on a wide screen, or under it */
        const join = document.querySelector(".join").getBoundingClientRect();
        return [join.left >= card.right || join.right <= card.left || top >= card.bottom, innerHeight - top >= 32];
      }), "clear of the card, and enough of it to be seen").toEqual([true, true]);
      await expect(page.locator('.stop[data-stop="filters"] .stop-card'), "and the card itself is not taken for one that has been read").toHaveCSS("opacity", "1");
      await expect(page.locator('.stop[data-stop="filters"]')).not.toHaveClass(/is-gone/);
    });
  }

  test("with a town chosen the button on the filters stop goes into that town, whatever kind of place is pressed, and the camera goes there first", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await emptyApp(page);
    await withForest(page);
    await scrollToBeat(page, "filters");
    const filters = stop(page, "filters");
    const list = filters.getByRole("combobox", { name: "Figures for" });
    const framed = () => page.evaluate(() => window.__forest.look.mix[0][0].towns ?? null);
    await list.selectOption("Epping");
    await expect(filters.getByRole("link", { name: "Go into Epping" })).toHaveAttribute("href", "/places/epping/");
    await expect.poll(framed, "the camera goes in to the town").toEqual(["epping"]);
    await filters.getByRole("button", { name: /Food/ }).click();
    await expect(filters.getByRole("link", { name: "Go into Epping" })).toBeVisible();
    await list.selectOption("The whole forest");
    await expect(filters.getByRole("link", { name: "See food on the map" })).toHaveAttribute("href", "/nearby/food/");
    await expect.poll(framed).toBeNull();
    await list.selectOption("Loughton");
    const flown = page.waitForFunction(() => document.querySelector(".story.is-leaving") && window.__forest.look.mix[1][0].app === "loughton");
    await filters.getByRole("link", { name: "Go into Loughton" }).click();
    await flown;
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    expect(await told(page)).toBe("loughton");
  });

  test("the camera shows the tagged trees round Loughton with its station, and at Woodford has the station, Churchill's statue and All Saints' Church in view", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "woodford");
    const { box: [west, south, east, north], train } = await lookedAt(page);
    for (const [lon, lat] of [[0.0342, 51.6069], [0.01919, 51.60403], [0.02635, 51.6142]]) {
      expect(lon > west && lon < east && lat > south && lat < north, `${lon}, ${lat}`).toBe(true);
    }
    expect(train).toEqual(["main", "Woodford"]);
    await withMotion(page);
    await scrollToStop(page, "cows");
    await page.mouse.move(1, 1);
    await pause(page);
    for (let i = 0; i < 120 && !((await lookedAt(page))?.box && await trainAt(page) === "Loughton"); i++) await page.clock.runFor(100);
    const station = await lookedAt(page);
    expect(station).toMatchObject({ box: expect.any(Array), train: ["main", "Loughton"] });
    expect(station.box[0] < 0.0555 && station.box[2] > 0.0555 && station.box[1] < 51.6413 && station.box[3] > 51.6413, "the station is in it").toBe(true);
  });

  /* ---------- the journey: the train waits at Woodford, two landmarks are shown there with a fact each, and it takes the reader on to Loughton, for the cows ---------- */
  const FACTS = {
    churchill: "Sir Winston Churchill Woodford’s MP came to see his own statue unveiled here in 1959. 18 min walk from the station",
    "church-all-saints": "All Saints’ Church Built in 1874, the year Churchill was born. 17 min further on",
  };
  const facts = (page) => stop(page, "woodford").getByRole("listitem").filter({ hasText: /statue|1874/ });
  const caption = (page) => page.locator(".exhibit.here");
  /* its words, and no others: the number on the stamp beside them is not one of them */
  const captionSays = (page, words) => expect.poll(() => caption(page).evaluateAll((all) => all.map((el) => {
    const of = el.cloneNode(true);
    of.querySelector(".visit-stamp-slot")?.remove();
    return of.textContent.replace(/\s+/g, " ").trim();
  }))).toEqual([words]);
  /* where the train is: at a station, or how far from Leytonstone to Loughton it is and which way it goes */
  const trainAt = (page) => page.evaluate(() => {
    const [a, b, t] = window.__forest.look.mix;
    /* a page that rests within a pixel of the next beat is not on its way there */
    const [look, k] = t > 0.001 ? b : a;
    if (!look.ride) return look.train?.[1];
    const [from, to] = look.between.map((name) => ({ Leytonstone: 0, Woodford: 0.53, Loughton: 1 })[name]);
    return { rode: from + (to - from) * k, back: !!look.back };
  });
  /* until the train has come to this station */
  const trainComes = async (page, name) => {
    for (let i = 0; i < 120 && await trainAt(page) !== name; i++) await page.clock.runFor(100);
    expect(await trainAt(page)).toBe(name);
  };
  /* at Woodford, with the camera there, on a clock that stands */
  const atWoodford = async (page, script) => {
    await withMotion(page, script);
    await scrollToBeat(page, "woodford");
    await page.mouse.move(1, 1);
    await pause(page);
    await trainComes(page, "Woodford");
    await page.clock.runFor(700);
  };

  test("while the train waits at Woodford the statue and the church are shown in turn, each with its name and a fact under it, and then it leaves by itself for Loughton", async ({ page }) => {
    await atWoodford(page);
    expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Woodford"] });
    await expect(caption(page)).toHaveCount(0);
    for (const [id, ms] of [["churchill", 4500], ["church-all-saints", 8500]]) {
      await page.clock.runFor(ms);
      expect(await lookedAt(page)).toMatchObject({ mark: id, train: ["main", "Woodford"] });
      await captionSays(page, FACTS[id]);
      await expect(caption(page)).toHaveCSS("opacity", "1");
      await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
      /* the landmark has its room above the words, and the words have theirs above or beside the card */
      const [words, landmark] = [await box(caption(page)), await forestRoom(page)];
      expect(landmark.bottom).toBeLessThanOrEqual(words.top);
      expect(landmark.bottom - landmark.top, "room for the landmark").toBeGreaterThan(90);
      expect(apart(words, await box(card(page, "woodford")))).toBe(true);
    }
    /* 17 seconds, of which 13 have gone by, and nobody has scrolled */
    await page.clock.runFor(4500);
    await expect(caption(page)).toHaveCount(0);
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
    const far = [];
    for (let i = 0; i < 4; i++) {
      far.push((await trainAt(page)).rode ?? 1);
      await page.clock.runFor(600);
    }
    expect(far, "it goes on without stopping").toEqual([...far].sort((a, b) => a - b));
    expect(new Set(far).size).toBeGreaterThan(2);
    await expect(stop(page, "cows")).toHaveCSS("opacity", "1");
    await trainComes(page, "Loughton");
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
  });

  const TAG_TREE = { tagged: true };
  /* the herd that has been walked to, with the tree beside it */
  const AT_HERD = { herd: true, along: 1 };
  const typedIn = (page) => stop(page, "tag").locator(".typed").textContent();
  const PAID = "Verified. 1 coin for you";
  const paidAt = async (page) => await stop(page, "tag").locator(".said").textContent() === PAID;
  /* what the camera looks at, by name */
  const nameOf = (look) => (look.ride ? `ride ${look.between.join(" to ")}${look.back ? " back" : ""}${look.aboard ? ", aboard" : ""}` : look.tagged ? "tree" : look.hunt ? "the search" : look.herd ? "the walk to the herd" : look.veterans ? "elsewhere" : look.mark || look.train?.[1] || look.rail || "elsewhere");
  /* every place that the camera is at, or goes to, in `ms`, one after another */
  async function placesIn(page, ms) {
    const all = [];
    for (let at = 0; at < ms; at += 100) {
      await page.clock.runFor(100);
      const [a, b, t] = await page.evaluate(() => window.__forest.look.mix);
      const name = nameOf((t > 0.001 ? b : a)[0]);
      if (all.at(-1) !== name) all.push(name);
    }
    return all;
  }

  test("the train goes from Woodford to Loughton in one ride, the cows are found there and walked to, and then the tree beside them is looked up and its coin paid, each once and all by itself", async ({ page }) => {
    await atWoodford(page);
    await scrollToBeat(page, "cows");
    const [rode, next] = [[], new Set()];
    for (let i = 0; i < 90 && await trainAt(page) !== "Loughton"; i++) {
      await page.clock.runFor(100);
      const now = await trainAt(page);
      rode.push(now === "Loughton" ? 1 : now?.rode ?? 0.53);
      if (rode.at(-1) < 1) next.add((await lineOf(page)).next);
    }
    expect(await trainAt(page)).toBe("Loughton");
    const middle = rode.filter((far) => far > 0.65 && far < 0.9);
    expect(middle.length > 5 && middle.every((far, i) => !i || far - middle[i - 1] > 0.005), `it goes by Buckhurst Hill without a stop: ${middle}`).toBe(true);
    expect([...next]).toEqual(["Next stop: Loughton"]);
    await expect(stop(page, "cows").locator(".typed"), "nothing is typed in before the reader is there").toHaveText("Search the forest");
    /* from the arrival on, until the page goes on to the walks: where the camera is, which stop is on, and how far along the walk it has come */
    const [places, stops, walk] = [[], [], []];
    for (let here = 0; here < 45000 && stops.at(-1) !== "walks"; here += 100) {
      const [a, b, t] = await page.evaluate(() => window.__forest.look.mix);
      const look = (t > 0.001 ? b : a)[0];
      const [name, on] = [nameOf(look), await stageOn(page)];
      if (places.at(-1) !== name) places.push(name);
      if (stops.at(-1) !== on) stops.push(on);
      if (on === "cows" && look.along !== undefined) walk.push([here, look.along]);
      if (on === "tag" && await paidAt(page)) places.paid = true;
      await page.clock.runFor(100);
    }
    expect(stops, "nobody has pressed anything, and no stop is seen twice").toEqual(["cows", "tag", "walks"]);
    expect(places.slice(0, 4), "the station, the cows, and the tree beside them").toEqual(["Loughton", "the search", "the walk to the herd", "tree"]);
    expect(places.filter((name) => name === "the search" || name === "tree").length, "each once").toBe(2);
    expect(places.paid, "the coin is paid before the page goes on").toBe(true);
    const on = walk.map(([, along]) => along);
    expect(on, "it goes only on").toEqual([...on].sort((a, b) => a - b));
    const [begins, there] = [walk[0][0], walk.find(([, along]) => along === 1)[0]];
    expect(there - begins, "a walk of four to five seconds").toBeGreaterThanOrEqual(4000);
    expect(there - begins).toBeLessThanOrEqual(5000);
    expect(walk.at(-1)[0] - there, "and then time to look at them").toBeGreaterThan(1000);
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
  });

  /* at Loughton's station, as the train has come there */
  async function atTheStation(page, script) {
    await atWoodford(page, script);
    await scrollToBeat(page, "cows");
    await trainComes(page, "Loughton");
  }
  /* at the tagged tree, as its card has just been come to and the camera still has its short move there */
  async function atTheTree(page, script) {
    await withMotion(page, script);
    await scrollToStop(page, "cows");
    await pause(page);
    await page.clock.runFor(2000);
    await scrollToBeat(page, "tag", 50);
  }
  /* winds a clock that stands on until `is` so, and no further than a stop takes */
  async function windUntil(page, is, ms = 100) {
    for (let gone = 0; gone < 20000; gone += ms) {
      if (await is()) return;
      await page.clock.runFor(ms);
    }
    expect(await is(), "it has not come in 20 seconds").toBe(true);
  }
  /* what is to be seen there just now: how far the camera is on its way to the tree, the search field, and how much of the record there is */
  const seenAtTag = (page) => page.evaluate(() => {
    const [a, b, t] = window.__forest.look.mix;
    const ask = document.querySelector('[data-stop="tag"] .ask');
    const typed = ask.querySelector(".typed").textContent;
    const shown = [...document.querySelectorAll('[data-stop="tag"] :is(dd, .reign p, .said)')].map((el) => Number(getComputedStyle(el).opacity) > 0.5);
    return {
      way: a[0].tagged ? 1 : b[0].tagged ? t : 0, typed, waits: typed === "Tag number",
      pressed: getComputedStyle(ask.querySelector("i")).visibility === "visible" && getComputedStyle(ask).boxShadow !== "none", record: shown.filter(Boolean).length,
    };
  });

  test("at the tree the camera has a short move, then the search field is pressed and the number typed in, and only after that its record comes", async ({ page }) => {
    await atTheTree(page);
    const all = [{ ms: 0, ...(await seenAtTag(page)) }];
    for (let ms = 50; ms < 8000; ms += 50) {
      await page.clock.runFor(50);
      all.push({ ms, ...(await seenAtTag(page)) });
    }
    const first = (is) => all.find(is)?.ms ?? Infinity;
    expect(all[0]).toMatchObject({ waits: true, pressed: false, record: 0 });
    const times = [first(({ way }) => way > 0.85), first((one) => one.pressed), first(({ waits }) => !waits), first(({ typed }) => typed === TAG), first(({ record }) => record > 0), first(({ record }) => record === 5)];
    expect(times, "one after the other").toEqual([...times].sort((a, b) => a - b));
    expect(times.at(-1)).toBeLessThan(Infinity);
    expect(new Set(times).size, `${times}`).toBe(times.length);
    expect(first(({ way }) => way === 1), "a short move").toBeLessThan(2000);
    const ways = all.map(({ way }) => way);
    expect(ways, "and none back").toEqual([...ways].sort((a, b) => a - b));
    /* the tree has the room that its card leaves, over it or beside it */
    const [room, its] = [await page.evaluate(() => window.__forest.look.mix[0][2]), await box(card(page, "tag"))];
    const { width, height } = page.viewportSize();
    if (width < 640) expect(height - room.bottom, "over the card").toBeLessThanOrEqual(its.top);
    else expect(room.left, "beside it").toBeGreaterThanOrEqual(its.right);
  });

  test("the buttons take the reader from Woodford to Loughton and its cows, on to the tree beside them and back again, and between the two stations they go with the train", async ({ page }) => {
    await atWoodford(page);
    await nextStop(page).click();
    await page.mouse.move(1, 1);
    expect((await placesIn(page, 6500)).slice(0, 3)).toEqual(["Woodford", "ride Woodford to Loughton", "Loughton"]);
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
    await windUntil(page, async () => (await lookedAt(page))?.along === 1);
    expect(await lookedAt(page), "the train waits at the station meanwhile").toMatchObject({ ...AT_HERD, train: ["main", "Loughton"] });
    await tab(page, "woodford").click();
    await page.mouse.move(1, 1);
    expect((await placesIn(page, 7500)).filter((name) => name !== "the walk to the herd").slice(0, 2), "back with the train, from right beside it").toEqual(["ride Woodford to Loughton back, aboard", "Woodford"]);
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await tab(page, "cows").click();
    await page.mouse.move(1, 1);
    await trainComes(page, "Loughton");
    await nextStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(2500);
    expect(await stageOn(page)).toBe("tag");
    expect(await lookedAt(page)).toMatchObject(TAG_TREE);
    await previousStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(1700);
    expect(await stageOn(page)).toBe("cows");
    expect(await trainAt(page), "for a reader who comes from below the train is there").toBe("Loughton");
    await windUntil(page, async () => (await lookedAt(page))?.along === 1);
  });

  for (const [width, height] of [[390, 844], [1280, 800]]) {
    test(`at ${width}x${height} the roundel on the train's line is whole, with nothing that cuts it off, at every station it stands at`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      /* the roundel's own box as it is drawn, and by how much whatever cuts off what is outside of it comes inside of that */
      const cutOff = (name) => stop(page, name).evaluate((el) => {
        const card = el.closest(".turns-card") || el;
        const on = card.querySelector(".line .train-at") || card.querySelector(".rail-line .soon i");
        const box = on.getBoundingClientRect();
        const own = on.matches(".train-at") ? getComputedStyle(on, "::after") : null;
        const wide = own ? parseFloat(own.width) : box.width;
        const mid = (box.left + box.right) / 2;
        const top = box.top + (own ? parseFloat(own.top) : 0);
        const it = { left: mid - wide / 2, right: mid + wide / 2, top, bottom: top + (own ? parseFloat(own.height) : box.height) };
        const cuts = [];
        for (let at = on.parentElement; at !== document.body; at = at.parentElement) {
          const { overflowX, overflowY, clipPath, contain } = getComputedStyle(at);
          if (overflowX === "visible" && overflowY === "visible" && clipPath === "none" && !/paint|strict|content/.test(contain)) continue;
          const room = at.getBoundingClientRect();
          const over = Math.max(room.left - it.left, room.top - it.top, it.right - room.right, it.bottom - room.bottom);
          if (over > 0) cuts.push(`${at.className}: ${over.toFixed(1)}px`);
        }
        return cuts;
      });
      for (const name of ["train", "leytonstone", "woodford", "cows"]) {
        await scrollToBeat(page, name);
        await waitForFrames(page, 3);
        await expect.poll(() => cutOff(name), name).toEqual([]);
      }
    });
  }

  /* what is to be seen of the line across the journey's card: its stations from left to right, where the roundel is among them and the name that is set in heavier letters */
  const lineOf = (page) => page.locator(".line").evaluate((el) => {
    const room = el.querySelector(".line-window").getBoundingClientRect();
    const all = [...el.querySelectorAll("li")].map((li) => ({ name: li.textContent.trim(), bold: getComputedStyle(li).fontWeight === "700", at: li.getBoundingClientRect() })).filter(({ at }) => at.left > room.left - 2 && at.right < room.right + 2);
    const mark = el.querySelector(".train-at").getBoundingClientRect();
    const on = (mark.left - all[0].at.left) / all[0].at.width;
    return { names: all.map(({ name }) => name), bold: all.filter(({ bold }) => bold).map(({ name }) => name), on: Math.round(on * 10) / 10, head: Math.round(el.getBoundingClientRect().height), next: el.querySelector(".next-stop").textContent.trim() };
  });
  const FOUR = ["South Woodford", "Woodford", "Buckhurst Hill", "Loughton"];
  for (const [width, height] of [[320, 640], [390, 664], [390, 844], [1404, 749]]) {
    test(`at ${width}x${height} the line of the train's stop goes on across the card from Woodford to Loughton, with the roundel where the train is, and each station can be pressed`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await atWoodford(page);
      const names = width < 360 ? FOUR.slice(1) : FOUR;
      const from = names.indexOf("Woodford");
      /* those that are passed go off to the left by the page's own clock */
      await expect.poll(() => lineOf(page)).toMatchObject({ names, bold: ["Woodford"], on: from, next: "Next stop: Loughton" });
      const { head } = await lineOf(page);
      for (const name of ["leytonstone", "woodford", "cows"]) {
        const it = await box(tab(page, name));
        expect(Math.min(it.right - it.left, it.bottom - it.top), `${name} for a finger`).toBeGreaterThanOrEqual(44);
        expect(await tab(page, name).evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && parseFloat(getComputedStyle(el).fontSize) >= 12), `${name} is whole`).toBe(true);
      }
      await tab(page, "cows").click();
      await page.mouse.move(1, 1);
      const on = [];
      for (let i = 0; i < 34; i++) {
        await page.clock.runFor(200);
        on.push((await lineOf(page)).on);
      }
      expect(on).toEqual([...on].sort((a, b) => a - b));
      expect(new Set(on).size, "it goes along with the train").toBeGreaterThan(6);
      expect(await lineOf(page)).toMatchObject({ names, on: from + 2, bold: ["Loughton"], head, next: "This stop: Loughton" });
      await tab(page, "woodford").click();
      await page.mouse.move(1, 1);
      await page.clock.runFor(2500);
      expect((await lineOf(page)).next, "on its way back").toBe("Next stop: Woodford");
    });
  }

  /* What is clipped the browser does not scroll. One that knows no `clip` only hides what is outside, and that it scrolls to what has the focus */
  for (const clips of [true, false]) {
    test(`a station that the keyboard comes to from the train's stop is to be seen, and the line stands where it should afterwards, in a browser that ${clips ? "knows" : "does not know"} overflow: clip`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 664 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await withForest(page);
      await openedAt(page, "#train");
      if (!clips) await page.addStyleTag({ content: ".story .line-window { overflow: hidden; }" });
      /* how far the browser had it scrolled in any frame that was drawn */
      await page.locator(".line-window").evaluate((el) => {
        window.__scrolled = 0;
        const look = () => { window.__scrolled = Math.max(window.__scrolled, el.scrollLeft); requestAnimationFrame(look); };
        look();
      });
      await stop(page, "train").getByRole("link").last().focus();
      for (let n = 0; n < 3; n++) await page.keyboard.press("Tab");
      await expect(tab(page, "cows")).toBeFocused();
      await expect(tab(page, "cows"), "the station with the focus is whole").toBeInViewport({ ratio: 0.99 });
      expect(await page.evaluate(() => window.__scrolled), "the line slides, and is not scrolled as well").toBe(0);
      await scrollToBeat(page, "woodford");
      const stands = () => page.locator(".line-window").evaluate((el) => [el.scrollLeft, Math.round(new DOMMatrix(getComputedStyle(el.firstChild).transform).e / el.firstChild.offsetWidth * 100)]);
      await expect.poll(stands, "two of its stations to the left, and no more").toEqual([0, -50]);
      expect((await lineOf(page)).names).toEqual(FOUR);
    });
  }

  test("until the reader sets out from Leytonstone the line has the stations of the train's own stop, and with reduced motion it changes without sliding", async ({ page }) => {
    await withForest(page);
    expect((await lineOf(page)).names).toEqual(["Leytonstone", "Snaresbrook", "South Woodford", "Woodford"]);
    await scrollToTown(page, false);
    expect(await lineOf(page), "and at Leytonstone").toMatchObject({ names: ["Leytonstone", "Snaresbrook", "South Woodford", "Woodford"], on: 0, bold: ["Leytonstone"], next: "Next stop: Snaresbrook" });
    await scrollToBeat(page, "woodford");
    await expect.poll(async () => (await lineOf(page)).names).toEqual(FOUR);
    expect((await lineOf(page)).on).toBe(1);
    await tab(page, "cows").click();
    await expect.poll(async () => (await lineOf(page)).on).toBe(3);
    /* a screen reader has the three that can be pressed, each once */
    await expect(page.getByRole("group", { name: "Stations" }).getByRole("button")).toHaveText(["Leytonstone", "Woodford", "Loughton"]);
    await expect(page.getByRole("group", { name: "Stations" }).getByRole("listitem")).toHaveCount(3);
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
  });

  /* ---------- Leytonstone: the station's next trains and buses, as the forest has them from Transport for London ---------- */
  const ROWS = [["tube", "Central", "Epping", 65], ["bus", "257", "Walthamstow", 95], ["bus", "W14", "Woodford Bridge", 200], ["bus", "66", "Romford", 260], ["tube", "Central", "Ealing Broadway", 400]].map(([kind, line, to, seconds]) => ({ kind, line, to, seconds }));
  const PLAIN = "In the app, buses and trains move with Transport for London’s live times.";
  const REAL = "These buses and times are real, live from TfL. All except this train, which is just for you.";
  const timesOn = (page) => stop(page, "leytonstone").locator(".departures").getByRole("listitem");
  const saysNow = async (page, words) => expect(stop(page, "leytonstone").locator(".lead").getByText(words)).toBeVisible();
  const atLeytonstone = async (page, rows = ROWS) => {
    await page.addInitScript((rows) => { window.__board = rows; }, rows);
    await withMotion(page);
    await scrollToBeat(page, "train");
    await page.mouse.move(1, 1);
    await pause(page);
    await scrollToTown(page, false);
    await page.clock.runFor(1500);
  };

  test("the train waits at Leytonstone among the real buses, the card has the station's next departures counted down, and then it rides on past Snaresbrook and South Woodford", async ({ page }) => {
    await atLeytonstone(page);
    expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Leytonstone"] });
    await expect(stop(page, "leytonstone").getByRole("heading")).toHaveText("Real buses and trains");
    await saysNow(page, REAL);
    await expect(timesOn(page)).toHaveText(["Central line Epping 1 min", "Bus 257 Walthamstow 2 min", "Bus W14 Woodford Bridge 3 min", "Bus 66 Romford 4 min"].map((words) => new RegExp(words.replace(/ /g, "\\s*"))));
    await expect(stop(page, "leytonstone").locator(".fine")).toHaveText("Bus positions are worked out from arrival times. Powered by TfL Open Data");
    expect(await stop(page, "leytonstone").locator(".times").evaluate((el) => !!el.closest("[aria-live], [role=status], [role=log]") || !!el.querySelector("[aria-live], [role=status], [role=log]")), "nothing of it is read out as it changes").toBe(false);
    /* nine seconds, and nobody has scrolled */
    const passed = new Set();
    for (let i = 0; i < 200 && await trainAt(page) !== "Woodford"; i++) {
      await page.clock.runFor(100);
      passed.add((await lineOf(page)).next);
    }
    expect([...passed]).toEqual(["Snaresbrook", "South Woodford", "Woodford", "Loughton"].map((name) => `Next stop: ${name}`));
    expect(await page.evaluate(() => window.__forest.station), "it is asked while the train is there, and no longer").toEqual(["start", "stop"]);
    await page.clock.runFor(700);
    await expect(stop(page, "leytonstone").locator(".is-timed")).toHaveCount(0);
  });

  test("a train that is due goes from the board as it leaves, the next comes in under the others, and what is too old is not told any more", async ({ page }) => {
    await atLeytonstone(page);
    await stopTurns(page).click();
    await page.clock.runFor(45000);
    await expect(timesOn(page).first()).toContainText("Due");
    await page.clock.runFor(25000);
    await expect(timesOn(page)).toHaveCount(4);
    await expect(timesOn(page).first()).toContainText("Walthamstow");
    await expect(timesOn(page).last()).toContainText("Ealing Broadway");
    await page.clock.runFor(55000);
    await saysNow(page, PLAIN);
    await expect(stop(page, "leytonstone").locator(".board")).toBeHidden();
  });

  test("two departures that leave for the same place at the same moment each keep their own row as the board counts down", async ({ page }) => {
    await atLeytonstone(page, [ROWS[1], { ...ROWS[1] }, ROWS[2]]);
    await expect(timesOn(page)).toHaveCount(3);
    await page.clock.runFor(5000);
    await expect(timesOn(page)).toHaveText([/257\s*Walthamstow/, /257\s*Walthamstow/, /W14\s*Woodford Bridge/]);
  });

  test("with buses only among the first the board still has the next train, and with no bus at all it says nothing of buses", async ({ page }) => {
    await atLeytonstone(page, [...ROWS.slice(1, 4), { ...ROWS[1], seconds: 280 }, ROWS[4]]);
    await expect(timesOn(page).last()).toContainText("Ealing Broadway");
    await expect(timesOn(page)).toHaveCount(4);
    await page.evaluate((rows) => window.__forest.onBoard({ at: Date.now(), rows }), [ROWS[0]]);
    await saysNow(page, "These times are real, live from TfL. Only this train is made up, just for you.");
    await expect(timesOn(page)).toHaveCount(1);
  });

  for (const [width, height] of [[360, 640], [390, 664], [390, 844], [844, 390], [1280, 720], [1404, 749], [1440, 900]]) {
    test(`at ${width}x${height} the card at Leytonstone has its own words and figures until there is something real to show, and nothing on it moves then`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await atLeytonstone(page, null);
      const it = stop(page, "leytonstone");
      await saysNow(page, PLAIN);
      await expect(it.getByRole("link")).toHaveText([/^\d+\s*Tube stations$/, /^\d+\s*Rail stations$/, /^[\d,]+\s*Bus stops$/, "See transport on the map"]);
      await expect(it.locator(".board")).toBeHidden();
      const places = () => it.locator("h2, .lead, .times, .fine, .go").evaluateAll((all) => all.map((el) => { const { top, bottom } = el.getBoundingClientRect(); return [Math.round(top), Math.round(bottom)]; }));
      const before = await places();
      expect(await card(page, "leytonstone").evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }), "all of it is on the screen").toBe(true);
      await page.evaluate((rows) => window.__forest.onBoard({ at: Date.now(), rows }), ROWS);
      await page.clock.runFor(500);
      await saysNow(page, REAL);
      await expect(it.locator(".facts")).toBeHidden();
      expect(await places()).toEqual(before);
      expect(await timesOn(page).evaluateAll((all) => all.filter((li) => li.offsetHeight).every((li) => [...li.children].every((el) => el.scrollWidth <= el.clientWidth + 1 || el.matches("b"))))).toBe(true);
      await page.evaluate(() => window.__forest.onBoard(null));
      await page.clock.runFor(500);
      await saysNow(page, PLAIN);
      expect(await places()).toEqual(before);
    });
  }

  for (const [kind, first, last] of [["bus", ROWS[0], ROWS[1]], ["train", ROWS[1], ROWS[0]]]) {
    test(`on a phone held sideways the board has three rows, and the only ${kind} is in the last of them however late it leaves`, async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await atLeytonstone(page, [60, 120, 200, 260, 600].map((seconds, i) => ({ ...(i < 4 ? first : last), seconds })));
      const seen = timesOn(page).filter({ visible: true });
      await expect(seen).toHaveCount(3);
      await expect(seen.last()).toContainText(last.to);
      await saysNow(page, REAL);
      /* turned upright there is one more, and that is the last again */
      await page.setViewportSize(TALL);
      await page.clock.runFor(100);
      await scrollToTown(page, false);
      await page.clock.runFor(1500);
      await expect(seen).toHaveCount(4);
      await expect(seen.last()).toContainText(last.to);
    });
  }

  test("a figure that the keyboard is at stays until it has gone on, though the times have come", async ({ page }) => {
    await atLeytonstone(page, null);
    const figure = stop(page, "leytonstone").getByRole("link", { name: /Bus stops/ });
    await figure.focus();
    await page.evaluate((rows) => window.__forest.onBoard({ at: Date.now(), rows }), ROWS);
    await page.clock.runFor(1500);
    await expect(figure).toBeFocused();
    await expect(figure).toBeVisible();
    await stop(page, "leytonstone").getByRole("link", { name: "See transport on the map" }).focus();
    await page.clock.runFor(1500);
    await saysNow(page, REAL);
  });

  test("a forest that gives up at Leytonstone takes the times with it, and with no movement wanted none are asked for", async ({ page }) => {
    await withForest(page);
    await scrollToTown(page, false);
    await saysNow(page, PLAIN);
    if (await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) expect(await page.evaluate(() => window.__forest.station)).toEqual([]);
    await page.reload();
    await atLeytonstone(page);
    await saysNow(page, REAL);
    await page.evaluate(() => window.__forest.host.onError(new Error("gone")));
    await page.clock.runFor(1500);
    await saysNow(page, PLAIN);
    await expect(stop(page, "leytonstone").locator(".board, .is-real")).toHaveCount(0);
    expect(await page.evaluate(() => window.__forest.station.at(-1))).toBe("stop");
  });

  test("the card of the tree says that trees all over the forest have a tag and what one is good for, and who was on the throne when it took root", async ({ page }) => {
    await page.goto("/");
    const card = stop(page, "tag");
    await expect(card.locator("h2")).toHaveText("Verify a tree to earn a coin");
    await expect(card.locator(".lead")).toHaveText(/^\d\d,000 trees all over the forest have a tag\.$/);
    await expect(card.locator(".part"), "two parts: find out about the tree, then verify it").toHaveText(["1. Look up a tag number to find its age and the monarch", "2. Then verify the tree for your coin"]);
    await expect(card, "it stands beside the herd, and the way is on the cows' card").not.toContainText("-minute walk");
    await expect(card.getByRole("link"), "and the way into the town is there too").toHaveText(["Look up a tag number"]);
    await expect(stop(page, "cows").getByRole("link", { name: "Go into Loughton" })).toHaveAttribute("href", "/places/loughton/");
    await expect(card.locator(".reign p > *")).toHaveText([/^Queen Victoria was on the throne when this tree took root$/, /^Around 18\d0, going by its girth\.$/, "A pollard can be far older."]);
    await expect(card.locator(".lookup dt")).toHaveText(["Species", "Girth", "Age"]);
    await expect(card).not.toContainText("Knighton");
    await expect(page.locator('.story-stops a[href*="buckhurst"]')).toHaveCount(0);
  });

  test("a reader who pauses on the way to Loughton has the search whole before them, and sees it typed in once they let the train go on", async ({ page }) => {
    await atWoodford(page);
    await scrollToBeat(page, "cows");
    await page.clock.runFor(2500);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(2000);
    const { rode } = await trainAt(page);
    expect(rode > 0.53 && rode < 1, `${rode}`).toBe(true);
    const typed = stop(page, "cows").locator(".typed");
    await expect(typed).toHaveText("cow");
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(300);
    await expect(typed).toHaveText("Search the forest");
    await windUntil(page, async () => (await typed.textContent()) === "cow");
    await windUntil(page, async () => (await lookedAt(page))?.along === 1);
    expect(await stageOn(page)).toBe("cows");
  });

  test("Pause on the walk to the herd holds the camera where it is, and Play goes on from there", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "cows");
    await pause(page);
    const along = () => page.evaluate(() => window.__forest.look.mix[0][0].along ?? null);
    await windUntil(page, async () => await along() > 0.4);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(200);
    const was = await along();
    expect(was).toBeLessThan(0.7);
    await page.clock.runFor(8000);
    expect([await along(), await stageOn(page)]).toEqual([was, "cows"]);
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(300);
    const then = await along();
    expect(then > was && then < was + 0.25, `${was}, ${then}`).toBe(true);
    await windUntil(page, async () => await along() === 1);
  });

  test("on a low phone the painted cow is on the card while the herd is searched for, and leaves its place to the herd itself", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await withMotion(page);
    await scrollToStop(page, "cows");
    await pause(page);
    const painted = () => seenOf(stop(page, "cows").locator(".longhorn"));
    await windUntil(page, async () => (await lookedAt(page))?.hunt?.picked === true);
    await expect.poll(painted).toBe(1);
    await windUntil(page, async () => (await lookedAt(page))?.along === 1);
    await expect.poll(painted).toBe(0);
  });

  test("the address of the cows begins with the search, and Loughton's with its station", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await withForest(page);
    await covered(page);
    await pause(page);
    for (const [address, is] of [["#loughton", "Loughton"], ["#cows", "the search"]]) {
      await page.evaluate(() => { location.hash = "#food"; });
      await page.clock.runFor(2500);
      await page.evaluate((address) => { location.hash = address; }, address);
      await page.clock.runFor(500);
      expect(await stageOn(page), address).toBe("cows");
      expect(nameOf(await page.evaluate(() => window.__forest.look.mix[1][0])), address).toBe(is);
    }
  });

  test("with reduced motion the herd is in view at once, with no walk and no ride, and the tagged oak with its record whole, from the button, from their addresses and from below", async ({ page }) => {
    await withForest(page);
    const herd = async (why) => {
      await expectOn(page, "cows");
      await expect.poll(() => lookedAt(page), why).toMatchObject(AT_HERD);
      await expect(stop(page, "cows").locator(".typed"), why).toHaveText("cow");
      await expect(caption(page), why).toHaveCount(0);
    };
    const isWhole = async (why) => {
      await expectOn(page, "tag");
      await expect.poll(() => lookedAt(page), why).toMatchObject(TAG_TREE);
      await expect(stop(page, "tag").locator(".typed"), why).toHaveText(TAG);
      await expect(stop(page, "tag").locator(".said"), why).toHaveText("Verified. 1 coin for you");
    };
    await scrollToBeat(page, "woodford");
    await tab(page, "cows").click();
    await herd("its station");
    await tab(page, "woodford").click();
    await expectOn(page, "woodford");
    await nextStop(page).click();
    await herd("the button");
    await nextStop(page).click();
    await isWhole("the button");
    await scrollToBeat(page, "walks");
    for (const address of ["#tag", "#buckhurst"]) {
      await page.evaluate((address) => { location.hash = address; }, address);
      await isWhole(address);
      await scrollToBeat(page, "walks");
    }
    await previousStop(page).click();
    await isWhole("from below");
    await previousStop(page).click();
    await herd("from below");
    for (const address of ["#cows", "#loughton"]) {
      await scrollToBeat(page, "food");
      await page.evaluate((address) => { location.hash = address; }, address);
      await herd(address);
    }
  });

  test("scrolling past the middle sends the train off at once, and back up past it brings the reader back with it, turning round where it is", async ({ page }) => {
    await atWoodford(page);
    await scrollToTown(page, true);
    await page.clock.runFor(2000);
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
    const out = await trainAt(page);
    expect(out).toMatchObject({ rode: expect.any(Number), back: false });
    await scrollToBeat(page, "woodford");
    await page.clock.runFor(100);
    const turned = await trainAt(page);
    expect(turned.back).toBe(true);
    expect(Math.abs(turned.rode - out.rode), "it goes on from where it is").toBeLessThan(0.15);
    await page.clock.runFor(6000);
    expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Woodford"] });
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await tab(page, "cows").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(5400);
    expect(await lookedAt(page), "the tab does the same").toMatchObject({ box: expect.any(Array), train: ["main", "Loughton"] });
    await scrollToTown(page, true);
    await page.clock.runFor(1000);
    expect(await trainAt(page), "a reader who is there already stays there").toBe("Loughton");
    await tab(page, "woodford").click();
    await page.clock.runFor(2000);
    expect(await trainAt(page)).toMatchObject({ back: true });
  });

  test("one who comes back up to the towns finds the train at Loughton, and one who comes from above begins the journey again", async ({ page }) => {
    await atWoodford(page);
    await scrollToBeat(page, "walks", 2500);
    await scrollToTown(page, true);
    await page.clock.runFor(2500);
    expect(await trainAt(page)).toBe("Loughton");
    /* and whoever comes from above begins the journey again */
    await scrollToBeat(page, "train", 2500);
    await scrollToTown(page, false);
    await page.clock.runFor(2500);
    expect(await trainAt(page)).toBe("Leytonstone");
    await expect(tab(page, "leytonstone")).toHaveAttribute("aria-pressed", "true");
  });

  test("Pause holds the statue that is on, and a train that is on its way, and lets each go on", async ({ page }) => {
    await atWoodford(page);
    await page.clock.runFor(7000);
    await captionSays(page, FACTS.churchill);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(30000);
    await captionSays(page, FACTS.churchill);
    expect(await lookedAt(page)).toMatchObject({ mark: "churchill" });
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(5500);
    await captionSays(page, FACTS["church-all-saints"]);
    await page.clock.runFor(5500);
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
    const waited = await pilot(page).evaluate((el) => Number(el.style.getPropertyValue("--gone")));
    expect(waited, "it waits for a mouse that has just moved there").toBeLessThan(0.1);
    for (let i = 0; i < 50 && await trainAt(page) !== "Loughton"; i++) await page.clock.runFor(500);
    expect(await trainAt(page)).toBe("Loughton");
  });

  test("a forest that gives up while the statue is shown leaves the card with its own picture and both facts", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await atWoodford(page);
    await page.clock.runFor(7000);
    await captionSays(page, FACTS.churchill);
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
    /* from below the train is at Loughton, and here it is on its way back */
    await scrollToTown(page, true);
    await page.clock.runFor(2500);
    await tab(page, "woodford").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(3500);
    /* in how many ways the stations of the train's stop look */
    const looks = () => page.evaluate(() => {
      const ways = (q, parts) => new Set([...document.querySelectorAll(q)].map((el) => JSON.stringify(parts.map((part) => {
        const { color, fontWeight, backgroundColor, webkitTextStrokeWidth } = getComputedStyle(el, part);
        return [color, fontWeight, backgroundColor, webkitTextStrokeWidth];
      })))).size;
      return [ways("[data-stop=\"train\"] .rail-line li", [null]), ways("[data-stop=\"train\"] .rail-line i", [null])];
    });
    await expect.poll(looks).toEqual([2, 2]);
    await page.emulateMedia({ media: "print" });
    await expect.poll(looks, "on paper").toEqual([1, 1]);
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.__forest.host.onError(new Error("stopped")));
    await expect.poll(looks, "without the forest").toEqual([1, 1]);
    /* the line across the card goes on without it */
    await tab(page, "cows").click();
    await expect(stop(page, "cows")).toHaveClass(/\bhere\b/);
  });

  test("with reduced motion, and without the 3D forest, the card itself has both landmarks with their pictures and facts", async ({ page }) => {
    const seen = async (how, been = "") => {
      await expect(facts(page).locator("p"), how).toHaveText(Object.values(FACTS).map((fact) => fact + been));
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
    await seen("with reduced motion", " Visited once.");
    await expect(caption(page)).toHaveCount(0);
    await scrollToTown(page, true);
    await expect.poll(() => lookedAt(page)).toMatchObject(AT_HERD);
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
  });

  test("both landmarks on Woodford's card are pictures of their 3D shapes, and the forest is told which landmarks the card tells of, to have them so too", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await atWoodford(page);
    for (const id of ["churchill", "church-all-saints"]) {
      const image = facts(page).and(page.locator(`[data-sight="${id}"]`)).locator("img");
      await expect.poll(() => image.evaluate((img) => [new URL(img.currentSrc).pathname, img.naturalHeight])).toEqual([`/assets/home/story/sight-${id}.webp`, 192]);
      expect(asked).not.toContain(`/data/places-map/${id}.webp`);
    }
    expect(await page.evaluate(() => window.__forest.host.told)).toEqual(["churchill", "church-all-saints"]);
  });

  test("the walk at Woodford is drawn from the station to the statue, which is shown as it is reached, and then on to the church, and is gone before the train leaves", async ({ page }) => {
    await atWoodford(page);
    await expect.poll(() => page.evaluate(() => window.__forest.sights?.legs.map(({ to }) => to))).toEqual(["churchill", "church-all-saints"]);
    /* from its beginning, by the clock that stands */
    await scrollToBeat(page, "train", 2500);
    await scrollToBeat(page, "woodford", 100);
    await trainComes(page, "Woodford");
    const seen = [];
    for (let i = 0; i < 60 && await trainAt(page) === "Woodford"; i++) {
      const look = await lookedAt(page);
      if (look) seen.push([look.trace, look.mark ?? null]);
      await page.clock.runFor(400);
    }
    const far = seen.map(([k]) => k);
    expect(far, "it never goes back").toEqual([...far].sort((a, b) => a - b));
    expect(new Set(far.filter((k) => k > 0 && k < 1)).size, "it draws itself on the way to the statue").toBeGreaterThan(2);
    expect(far.some((k) => k > 1 && k < 2), "and on from there").toBe(true);
    for (const [k, mark] of seen) expect(mark, `at ${k}`).toBe(k === 1 && mark ? "churchill" : k === 2 && mark ? "church-all-saints" : null);
    expect(new Set(seen.map(([, mark]) => mark)).size).toBe(3);
    for (let i = 0; i < 20 && !(await trainAt(page))?.rode; i++) await page.clock.runFor(200);
    expect((await page.evaluate(() => window.__forest.look.mix[1][0])).trace, "the train is on its way").toBeUndefined();
  });

  for (const [how, still] of [["with reduced motion", true], ["with the movement stopped", false]]) {
    test(`${how} all of the walk at Woodford is there, and a row of the card that is pressed has the map show the way to its landmark`, async ({ page }) => {
      if (still) await withForest(page);
      else {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await withForest(page);
        await scrollToBeat(page, "nature");
        await stopTurns(page).click();
        await page.mouse.move(1, 1);
      }
      await scrollToBeat(page, "woodford");
      const trace = async () => (await lookedAt(page))?.trace;
      await expect.poll(trace).toBe(2);
      const [statue, church] = ["18 min walk from the station", "17 min further on"].map((name) => stop(page, "woodford").getByRole("button", { name }));
      /* all of the row is the button */
      const row = await box(facts(page).first());
      expect(row.bottom - row.top).toBeGreaterThanOrEqual(44);
      await page.mouse.click(row.left + 12, row.top + 12);
      await expect(statue).toHaveAttribute("aria-pressed", "true");
      await expect.poll(trace).toBe(1);
      await church.click();
      await expect(statue).toHaveAttribute("aria-pressed", "false");
      await expect.poll(trace).toBe(2);
      expect(await lookedAt(page)).toMatchObject({ box: expect.any(Array), train: ["main", "Woodford"] });
    });
  }

  test("while the map shows the landmarks itself the keyboard goes by their rows, which are not to be seen", async ({ page }) => {
    await atWoodford(page);
    expect(await stop(page, "woodford").locator(".sights button").evaluateAll((all) => all.map((b) => b.tabIndex))).toEqual([-1, -1]);
  });

  test("on the map each kind of the trees has its own leaf on its signs, and the trees by age have a tree", async ({ page }) => {
    await journeyAt(page, "nature");
    /* the ages go by themselves, and a type is there once it is pressed */
    await page.clock.runFor(6000);
    await stop(page, "nature").getByRole("button", { name: "Trees by type", exact: true }).click();
    for (const type of ["beeches", "oaks", "hornbeams", "others"]) {
      await stop(page, "nature").getByRole("button", { name: new RegExp(type) }).click();
      await page.clock.runFor(200);
    }
    const icons = await page.evaluate(() => window.__forest.icons);
    for (const [kind, leaf] of [["beech", "beech"], ["oak", "oak"], ["hornbeam", "hornbeam"], ["other", "holly"]]) {
      expect(icons[kind], kind).toEqual([`/assets/home/story/leaf-${leaf}.webp`]);
      expect(await page.evaluate(async (src) => { const img = Object.assign(new Image(), { src }); await img.decode(); return img.naturalWidth; }, icons[kind][0]), "its picture is there").toBeGreaterThan(60);
    }
    for (const age of ["under100", "from100", "from150"]) expect(icons[age], age).toEqual(["/assets/home/map-icons/tree.png"]);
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
    await page.clock.runFor(6500);
    await captionSays(page, FACTS.churchill);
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
      await captionSays(page, FACTS.churchill);
      expect(await rows()).toBe(0);
    });
  }

  test("what a reader has seen of Leytonstone's card from the train stays as it was when the forest comes", async ({ page }) => {
    await page.addInitScript((rows) => { window.__board = rows; }, ROWS);
    await page.setViewportSize({ width: 1710, height: 980 });
    const come = await withForestHeld(page);
    await scrollNear(page, "leytonstone", 0.57);
    await expect(stop(page, "leytonstone").locator(".facts")).toBeInViewport({ ratio: 0.2 });
    /* in every frame from now on: whether it has its own figures, and how much of the card is to be seen */
    await stop(page, "leytonstone").evaluate((el) => {
      window.__read = new Set();
      const look = () => {
        window.__read.add(`${getComputedStyle(el.querySelector(".facts")).visibility} ${el.offsetHeight}`);
        requestAnimationFrame(look);
      };
      look();
    });
    await come();
    await expect.poll(() => page.evaluate(() => window.__forest.looks), "the camera is on its way to the train").toBeGreaterThan(5);
    await expectOn(page, "train");
    expect(await page.evaluate(() => [...window.__read])).toEqual([expect.stringMatching(/^visible \d+$/)]);
  });

  for (const [width, height, least = 90] of [[390, 664], [360, 640], [844, 390], [1404, 749], [320, 568, 80]]) {
    test(`at ${width}x${height} a landmark and its caption fit on the screen clear of the card, with nothing in their way`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await atWoodford(page);
      for (const id of Object.keys(FACTS)) {
        await page.clock.runFor(7000);
        await expect(caption(page)).toHaveCSS("opacity", "1");
        await captionSays(page, FACTS[id]);
        await expect(caption(page).locator("span").first(), "what there is to say of it").toBeVisible();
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
    const near = Object.fromEntries(["train", "leytonstone", "woodford", "tag", "trees", "cows", "walks"].map((name) => [name, 0]));
    for (const name of STOPS) {
      await scrollToStop(page, name);
      await expect.poll(names, name).toBe(name === "start" ? 1 : near[name] ?? whole);
    }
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
      /* on a phone the card is lower from there, away from under a mouse */
      await page.mouse.move(1, 1);
      const pointed = () => page.evaluate(() => window.__forest.pointed);
      await page.evaluate(() => { window.__forest.pointed = "loughton"; });
      await tab(page, "food").press("Enter");
      await expect(stop(page, "food")).toHaveClass(/\bhere\b/);
      expect(await pointed()).toBe("loughton");
      await scrollToStop(page, "train");
      await expect.poll(pointed).toBe(null);
    });
  }

  /* ---------- the walks card: five go by on a rail of cards, each with its whole way on the map ---------- */
  test("all five walks go by on the walks card in some seventeen seconds, each with its line or its name on the map and none told in full, and the last, the veteran tree walk, is picked before the journey goes on to it", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await page.mouse.move(1, 1);
    await pause(page);
    await scrollToBeat(page, "walks", 50);
    const high = () => card(page, "walks").evaluate((el) => el.offsetHeight);
    const heights = new Set();
    const gone = () => page.locator(".pilot").evaluate((el) => Number(el.style.getPropertyValue("--gone")));
    /* the card in the middle with the line on the map, and when each pair of them came */
    const seen = [];
    /* by the page's own clock */
    const top = await page.evaluate(() => scrollY);
    const leftAt = () => page.evaluate((top) => (scrollY > top ? performance.now() : 0), top);
    let [took, far, pressed, left] = [0, 0, null, 0];
    for (; took < 20000 && await stageOn(page) === "walks"; took += 100) {
      left ||= await leftAt();
      const now = [await inMiddle(page), await lineOn(page)];
      if (now[1] >= 0 && String(now) !== String(seen.at(-1)?.now)) seen.push({ now, took });
      heights.add(await high());
      expect(await drawnWalk(page), "none is told in full").toBe(-1);
      if (seen.length === 5) far = Math.max(far, await gone());
      if (await picked(page) && !pressed) pressed = [await inMiddle(page), await lineOn(page), took - seen.at(-1).took];
      expect(!!pressed && !(await picked(page)), "once pressed it stays so").toBe(false);
      await page.clock.runFor(100);
    }
    expect(seen.map(({ now }) => now)).toEqual(SHOWN.map((n, i) => [i, n]));
    /* from when the map was asked for each to when it was asked for the next, and to when the page set out from the last. How soon it is at the next stop goes by when the browser tells of its scrolling */
    const begun = (await askedFor(page)).map(({ at }) => at);
    const each = [...begun.slice(1), left].map((at, i) => Math.round(at - begun[i]));
    for (const [i, ms] of each.entries()) {
      /* the two with their route take their time, and the others only have their name (owner, 31 Dec 2026: “The walks move too fast”, “it just feels rushed atm”) */
      const [least, most] = [[6500, 8000], [2200, 2700], [1300, 1800], [1300, 1800], [4600, 5600]][i];
      expect([ms >= least, ms <= most], `card ${i} is there for ${ms} ms`).toEqual([true, true]);
    }
    const all = Math.round(left - begun[0]);
    expect([all > 16000, all < 18500], `all of it takes ${all} ms`).toEqual([true, true]);
    expect(await stageOn(page), "and the journey goes on").toBe("trees");
    expect(pressed?.slice(0, 2), "the veteran tree walk is the one that is pressed").toEqual([4, VETERANS]);
    expect(pressed[2], "once it has been read").toBeGreaterThan(800);
    expect(left - begun[4] - pressed[2], "and long enough to be seen").toBeGreaterThan(500);
    expect(await railCard(page, VETERANS).evaluate((el) => el.textContent)).toMatch(/^Veteran tree walk Eight great old pollards: hornbeams, beeches and oaks\. 3\.0 km round, 8 trees/);
    expect(far, "the line round Pause is full by then").toBeGreaterThan(0.9);
    expect([...heights], "one height all through").toHaveLength(1);
    await expect(page.locator("#storyStatus")).toHaveText(GOES_ON);
    expect(await page.evaluate(() => window.__forest.walked), "the forest is given the walks once").toBe(1);
  });

  /* what the map has in view for the card in the middle, once the camera is there: the walk by its place in the list, or the ground of all of them, and how far on its way there it is */
  const nearTo = (page) => page.evaluate(() => { const of = (look) => (look.veterans ? "veterans" : look.walk ?? (look.box && !look.train ? "all" : null)); const [a, b, t] = window.__forest.look.mix; const to = (t > 0.2 ? b : a)[0]; return { to: of(to), t, from: of(a[0]) }; });

  test("the camera goes to the walk whose route is shown, back once to the ground of all of them, where it stands still, and on to the veteran trees, and none of its moves is hurried", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "tag");
    await page.mouse.move(1, 1);
    await pause(page);
    await page.clock.runFor(2000);
    await scrollToBeat(page, "walks", 50);
    const [order, moves, rests] = [[], {}, {}];
    for (let took = 0; took < 20000 && await stageOn(page) === "walks"; took += 50) {
      const { to, t, from } = await nearTo(page);
      /* at rest it may lean over to the next stop a little */
      if (t > 0.2) {
        if (order.at(-1) !== to) order.push(to);
        moves[to] = (moves[to] || 0) + 50;
      } else rests[from] = (rests[from] || 0) + 50;
      await page.clock.runFor(50);
    }
    expect(order).toEqual([FIRST, "all", "veterans"]);
    /* that is the last seven tenths of a move */
    for (const [where, ms] of Object.entries(moves)) expect(ms, `the way to ${where}`).toBeGreaterThan(1100);
    for (const [where, least] of [[FIRST, 5000], ["all", 3000], ["veterans", 2500]]) expect(rests[where], `it stands at ${where}`).toBeGreaterThan(least);
  });

  /* how the map was asked for the walks: each as [its place, or the places of those that only have their names, how long until its first name, and from each to the next], in milliseconds */
  const askedFor = (page) => page.evaluate(() => window.__forest.hows.filter(({ bare, names }) => bare || names).map(({ i, names, from, each = 0, begins = 0, again, stopped, room, at }) => ({ i: names || i, at, times: [from, each].map((s) => Math.round(s * 1000)), begins: Math.round(begins * 1000), again: !!again, stopped, room })));

  test("each stop of Save the forest has its name up for two seconds and the finished round is seen for a while, the next three walks only have their names, which stay, and the veteran trees' line is drawn round before its card is picked", async ({ page }) => {
    await railAt(page, 0);
    await windUntil(page, async () => await inMiddle(page) === 4, 50);
    const asked = await askedFor(page);
    expect(asked.map(({ i }) => i)).toEqual([FIRST, [SECOND], [SECOND, THIRD], [SECOND, THIRD, FOURTH], "veterans"]);
    /* when each card came to the middle, from when the camera set out for the first, by the page's own clock: 5.5 seconds until the last name is up, and then a second or more */
    const came = asked.map(({ at }) => Math.round(at - asked[0].at));
    const [first] = asked;
    expect(first.times).toEqual([1500, 2000]);
    const names = new Set(WALKS[FIRST].stops.map(([, , name]) => name)).size;
    expect(came[1] - first.times[0] - (names - 1) * first.times[1], `from the last name until the next card: ${came}`).toBeGreaterThan(1000);
    for (const [k, { times: [from] }] of asked.slice(1, 4).entries()) expect(came[k + 2] - came[k + 1] - from, `${WALKS[SHOWN[k + 1]].name} has its name up before the next card: ${came}`).toBeGreaterThanOrEqual(1000);
    const { begins, times } = asked.at(-1);
    expect(times[0] + times[1] - begins, "its line is drawn round slowly").toBe(2500);
    const from = await page.evaluate(() => performance.now());
    await windUntil(page, () => picked(page), 50);
    expect(await page.evaluate(() => performance.now()) - from, "and it is whole by the time that its card is picked").toBeGreaterThanOrEqual(times[0] + times[1]);
    const { width } = page.viewportSize();
    const its = await box(card(page, "walks"));
    for (const { room: [left, right] } of asked) {
      expect(right).toBe(width - 8);
      expect(left, "no name goes over the edge or the card").toBeGreaterThanOrEqual(its.right < width / 2 ? its.right : 8);
    }
  });

  test("the card at the side of a walk whose route is shown has it go by once when it is pressed, and pressed again, or with Enter, once more", async ({ page }) => {
    await railAt(page, 1);
    await railCard(page, FIRST).evaluate((el) => el.click());
    await page.clock.runFor(9000);
    const since = async () => (await askedFor(page)).slice(2).map(({ i, again, times }) => [i, again, times[0]]);
    expect(await since(), "once").toEqual([[FIRST, false, 1500]]);
    await railCard(page, FIRST).evaluate((el) => el.click());
    await page.clock.runFor(9000);
    expect(await since()).toEqual([[FIRST, false, 1500], [FIRST, true, 1500]]);
    await railOf(page).focus();
    await page.keyboard.press("Enter");
    expect((await since()).at(-1)).toEqual([FIRST, true, 1500]);
    expect([(await since()).length, await stageOn(page), await inMiddle(page)]).toEqual([3, "walks", 0]);
    await expect(page.locator("#storyStatus"), "none of it is announced").not.toContainText(WALKS[FIRST].stops[0][2]);
  });

  test("Pause at the walks stops the map's own movement too, and Play goes on with the same walk", async ({ page }) => {
    await railAt(page, 1);
    await page.clock.runFor(1000);
    await stopTurns(page).evaluate((el) => el.click());
    expect(await page.evaluate(() => window.__forest.host.stopped())).toBe(true);
    await page.clock.runFor(8000);
    expect([await inMiddle(page), (await askedFor(page)).length], "it stands, and is not asked for anew").toEqual([1, 2]);
    await startTurns(page).evaluate((el) => el.click());
    expect(await page.evaluate(() => window.__forest.host.stopped())).toBe(false);
    await page.clock.runFor(800);
    expect(await inMiddle(page), "it has the time that it had left").toBe(1);
    await windUntil(page, async () => await inMiddle(page) === 2);
  });

  for (const [how, stops] of [["while they go by", false], ["with the movement stopped", true]]) {
    test(`a card that is pressed or swiped to ${how} has the camera set out at once: for its walk alone, or for the ground of all of them, where its route and its name come up`, async ({ page }) => {
      await railAt(page, 1);
      if (stops) await stopTurns(page).evaluate((el) => el.click());
      await page.clock.runFor(300);
      await railCard(page, FIRST).evaluate((el) => el.click());
      await page.clock.runFor(800);
      expect(await nearTo(page)).toMatchObject({ to: FIRST });
      await page.clock.runFor(1200);
      const { from, t } = await nearTo(page);
      expect([from, t < 0.2], "and it is there in about two seconds").toEqual([FIRST, true]);
      await railOf(page).press("ArrowRight");
      await page.clock.runFor(2200);
      expect(await nearTo(page)).toMatchObject({ from: "all" });
      expect(await lineOn(page)).toBe(SECOND);
      const how = await page.evaluate(() => window.__forest.hows.at(-1));
      expect([how.i, how.bare], "its route is drawn, and not from stop to stop").toEqual([SECOND, undefined]);
      await railOf(page).press("ArrowRight");
      await page.clock.runFor(100);
      expect([(await nearTo(page)).from, await lineOn(page)], "from there on it stays, and the next name comes up").toEqual(["all", THIRD]);
      await page.clock.runFor(8000);
      expect([(await nearTo(page)).from, await lineOn(page)]).toEqual(["all", THIRD]);
    });
  }

  test("with reduced motion the first walk is seen by itself at once, with no way there", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => lineOn(page)).toBe(FIRST);
    await expect.poll(() => nearTo(page)).toEqual({ to: FIRST, t: 0, from: FIRST });
  });

  test("a card at the side comes to the middle when it is pressed and waits there, and one in the middle opens nothing and does not say that it would", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => lineOn(page)).toBeGreaterThanOrEqual(0);
    await bringCard(page, FIRST);
    await page.mouse.move(1, 1);
    await expect.poll(() => lineOn(page)).toBe(FIRST);
    await cardRests(page);
    await expect(railOf(page).getByRole("option")).toHaveCount(5);
    await expect(railCard(page, FIRST)).toHaveAccessibleName(/^Save the forest The loppers who helped save it, and an Iron Age fort\. 3\.1 km, 3 stops/);
    await expect(railOf(page).getByRole("option", { selected: true })).toHaveAccessibleName(/Save the forest/);
    const walks = card(page, "walks");
    await expect(walks.getByRole("button"), "there is nothing to open").toHaveCount(0);
    await expect(walks.getByRole("link")).toHaveText(["Join the beta to walk them"]);
    await expect(walks.getByRole("heading", { level: 2, name: "How about a walk?", exact: true })).toBeInViewport();
    const its = await box(walks);
    const rests = (await box(railCard(page, SECOND))).left;
    expect(rests, "the next peeks in").toBeLessThan(its.right - 16);
    await page.mouse.click((rests + its.right) / 2, (its.top + its.bottom) / 2);
    await expect.poll(() => lineOn(page)).toBe(SECOND);
    await expect(railOf(page).getByRole("option", { selected: true })).toHaveAccessibleName(/A royal hunting forest/);
    await cardRests(page);
    const [high, words] = [await walks.evaluate((el) => el.offsetHeight), await walks.innerText()];
    await railCard(page, SECOND).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(10000);
    expect([await lineOn(page), await drawnWalk(page), await stageOn(page)], "it stays there").toEqual([SECOND, -1, "walks"]);
    await expect(railCard(page, SECOND)).toBeInViewport({ ratio: 1 });
    expect([await walks.evaluate((el) => el.offsetHeight), await walks.innerText()]).toEqual([high, words]);
  });

  test("a swipe takes the rail one card along, and not past its ends", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "walks");
    await stopTurns(page).click();
    await bringCard(page, FIRST);
    await cardRests(page);
    const swipe = async (by) => {
      const { left, right, top, bottom } = await box(card(page, "walks"));
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (const share of [0.3, 0.7, 1]) await page.mouse.move(x + by * share, y);
      await page.mouse.up();
    };
    for (const [by, n] of [[90, FIRST], [-90, SECOND], [-90, THIRD], [-90, FOURTH], [-90, VETERANS], [-90, VETERANS], [90, FOURTH], [-14, FOURTH]]) {
      await swipe(by);
      await expect.poll(() => lineOn(page), `${by}`).toBe(n);
      await expect(railCard(page, n)).toHaveClass(/\bhere\b/);
    }
  });

  /* a finger on the glass, which the browser has as one, and not as a mouse */
  async function touching(page) {
    const session = await page.context().newCDPSession(page);
    const send = (type, touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
    return { down: (x, y) => send("touchStart", [{ x, y }]), move: (x, y) => send("touchMove", [{ x, y }]), up: () => send("touchEnd", []) };
  }
  /* the middle of the rail, clear of its ends */
  const midRail = async (page) => {
    const { left, right, top, bottom } = await box(stop(page, "walks").locator(".walk-rail"));
    return [(left + right) / 2, (top + bottom) / 2];
  };
  const picked = (page) => stop(page, "walks").locator(".walk-rail").evaluate((el) => el.matches(".is-picked"));
  const inMiddle = (page) => page.evaluate(() => [...document.querySelectorAll(".rail-walk")].findIndex((el) => el.matches(".here")));
  /* the walks go by on a clock that stands from before the reader comes to them, up to the moment at which card `i` has just come to the middle */
  async function railAt(page, i) {
    await withMotion(page);
    await page.mouse.move(1, 1);
    await pause(page);
    await scrollToBeat(page, "walks", 50);
    await windUntil(page, async () => await inMiddle(page) === i && await lineOn(page) === SHOWN[i], 50);
  }

  for (const [when, i, wait, by, then] of [["as the next card is due", 1, 2300, -90, THIRD], ["as the last is about to be picked", 4, 4000, 90, FOURTH], ["as the last has been picked", 4, 4500, 90, FOURTH]]) {
    test(`a finger that swipes the rail ${when} holds it, and takes it one card along and no further`, async ({ page }) => {
      await railAt(page, i);
      await page.clock.runFor(wait);
      expect(await inMiddle(page)).toBe(i);
      const finger = await touching(page);
      const [x, y] = await midRail(page);
      await finger.down(x, y);
      await finger.move(x + by / 3, y);
      await page.clock.runFor(1500);
      expect([await inMiddle(page), await stageOn(page)], "nothing goes on under it").toEqual([i, "walks"]);
      await finger.move(x + by, y);
      await finger.up();
      await page.clock.runFor(200);
      expect(await inMiddle(page)).toBe(SHOWN.indexOf(then));
      await page.clock.runFor(12000);
      expect([await lineOn(page), await stageOn(page)], "and there it stays").toEqual([then, "walks"]);
    });
  }

  test("a finger that only rests on the rail holds it for as long as it is there, and it goes on after", async ({ page }) => {
    await railAt(page, 0);
    const finger = await touching(page);
    const [x, y] = await midRail(page);
    await finger.down(x, y);
    /* further than a tap, and not as far as a swipe */
    await finger.move(x + 26, y);
    await page.clock.runFor(6000);
    expect(await inMiddle(page)).toBe(0);
    await finger.up();
    await windUntil(page, async () => await inMiddle(page) === 1);
    await windUntil(page, async () => await stageOn(page) === "trees");
  });

  test("a rail that the keyboard has moved stays there once the reader is elsewhere, until Play, and then goes on from there and to the veteran tree walk", async ({ page }) => {
    await railAt(page, 0);
    await railOf(page).focus();
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(200);
    expect(await inMiddle(page)).toBe(1);
    await page.evaluate(() => document.activeElement.blur());
    await page.clock.runFor(12000);
    expect([await inMiddle(page), await lineOn(page), await stageOn(page)]).toEqual([1, SECOND, "walks"]);
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.activeElement.blur());
    const seen = new Set();
    let took = 0;
    for (; took < 15000 && await stageOn(page) === "walks"; took += 100) {
      seen.add(await inMiddle(page));
      await page.clock.runFor(100);
    }
    expect([...seen]).toEqual([1, 2, 3, 4]);
    expect(await stageOn(page)).toBe("trees");
    expect(took, "there is only so much left of the rail").toBeLessThan(12500);
  });

  for (const [how, press] of [
    ["pressed", (page) => railCard(page, VETERANS).click()],
    ["in the middle and Enter is pressed on it", async (page) => { await railOf(page).focus(); await page.keyboard.press("Enter"); }],
  ]) test(`the veteran tree walk's card takes the reader to that walk at once when it is ${how}`, async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "walks");
    await stopTurns(page).click();
    await bringCard(page, FOURTH);
    await railOf(page).focus();
    await page.keyboard.press("ArrowRight");
    await cardRests(page);
    await expect.poll(() => lineOn(page)).toBe(VETERANS);
    await page.clock.runFor(4000);
    expect(await stageOn(page), "with the movement stopped it only waits").toBe("walks");
    await press(page);
    await expect(stop(page, "trees")).toHaveClass(/\bhere\b/);
    await expect(stop(page, "trees").locator("h2")).toBeInViewport({ ratio: 1 });
    await previousStop(page).click();
    await expect.poll(() => stageOn(page)).toBe("walks");
    expect(await picked(page), "and it is not pressed when the reader is back").toBe(false);
  });

  test("the walks card says how many of the walks it shows", async ({ page }) => {
    await page.goto("/");
    await expect(stop(page, "walks").locator(".lead")).toHaveText(/^\d+ walks to explore\. Here are five\.$/);
    await expect(stop(page, "walks").getByRole("heading", { level: 3 })).toHaveCount(5);
  });

  test("on a page that is opened at #chingford Play goes on from that walk through all that come after it", async ({ page }) => {
    await withMotion(page);
    await openedAt(page, "#chingford");
    await expect.poll(() => lineOn(page)).toBe(ROYAL);
    await cardRests(page);
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.activeElement.blur());
    await pause(page);
    const seen = new Set();
    await windUntil(page, async () => { if (await stageOn(page) !== "walks") return true; seen.add(await inMiddle(page)); return false; });
    expect([...seen]).toEqual(SHOWN.map((n, i) => i).slice(SHOWN.indexOf(ROYAL)));
  });

  test("a drag that is let go outside the rail, or in another window, lets go of it", { tag: "@desktop" }, async ({ page }) => {
    await railAt(page, 1);
    const pulled = () => stop(page, "walks").locator(".rail-row").evaluate((el) => [el.classList.contains("is-pulled"), el.style.getPropertyValue("--by") === "" ? null : parseFloat(el.style.getPropertyValue("--by"))]);
    const [x, y] = await midRail(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 4, y - 60);
    await page.mouse.move(x + 4, 5);
    await page.mouse.up();
    await page.mouse.move(x - 20, y);
    await page.mouse.move(x - 80, y);
    expect(await pulled(), "no button is down").toEqual([false, null]);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y);
    expect(await pulled()).toEqual([true, -60]);
    const was = await inMiddle(page);
    await page.evaluate(() => dispatchEvent(new Event("blur")));
    expect(await pulled()).toEqual([false, null]);
    await page.mouse.move(x - 90, y);
    await page.mouse.up();
    expect([await pulled(), await inMiddle(page)]).toEqual([[false, null], was]);
  });

  test("a mouse drag that begins on a picture of a card moves the rail, and not the picture", { tag: "@desktop" }, async ({ page }) => {
    await railAt(page, 0);
    await cardRests(page);
    await page.evaluate(() => { window.__drags = 0; addEventListener("dragstart", (event) => { if (!event.defaultPrevented) window.__drags++; }); });
    for (const [picture, i] of [[".pays img", 1], [".walk-badge", 2], [".pays img", 3]]) {
      const { left, right, top, bottom } = await box(railCard(page, SHOWN[i - 1]).locator(picture));
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (const by of [10, 30, 60, 90]) await page.mouse.move(x - by, y);
      await page.mouse.up();
      expect([await inMiddle(page), await page.evaluate(() => window.__drags)], picture).toEqual([i, 0]);
      await cardRests(page);
    }
  });

  test("with the keyboard the arrows go from walk to walk and not past the ends, the one in the middle is told of and marked, and Enter on one that is only shown opens nothing", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "walks");
    await bringCard(page, FIRST);
    await railOf(page).focus();
    for (const [key, n] of [["ArrowLeft", FIRST], ["ArrowRight", SECOND], ["ArrowRight", THIRD], ["ArrowRight", FOURTH], ["ArrowRight", VETERANS], ["ArrowRight", VETERANS], ["ArrowLeft", FOURTH], ["Enter", FOURTH]]) {
      await page.keyboard.press(key);
      await expect.poll(() => lineOn(page), key).toBe(n);
      await expect(railOf(page)).toBeFocused();
      await expect(railCard(page, n)).toHaveAttribute("aria-selected", "true");
      expect(await railOf(page).evaluate((el) => document.getElementById(el.getAttribute("aria-activedescendant")).textContent), "a screen reader has its name").toContain(WALKS[n].name);
      expect(await railCard(page, n).evaluate((el) => getComputedStyle(el).outlineStyle), "it has the ring").toBe("solid");
    }
    expect(await drawnWalk(page)).toBe(-1);
    /* one press of Tab goes past all five */
    await page.keyboard.press("Tab");
    await expect(card(page, "walks").getByRole("link", { name: "Join the beta to walk them" })).toBeFocused();
  });

  for (const [key, name] of [["ArrowDown", "trees"], ["Space", "trees"], ["PageDown", "trees"], ["ArrowUp", "tag"], ["PageUp", "tag"]]) {
    test(`with the keyboard on the walks' rail ${key} goes on to the stop beside it, as from anywhere else`, async ({ page }) => {
      await withMotion(page);
      await scrollToStop(page, "walks");
      await bringCard(page, SECOND);
      await railOf(page).focus();
      await page.keyboard.press(key);
      await expect(stop(page, name)).toHaveClass(/\bhere\b/);
      await expect(stop(page, name).locator("h2").first(), "and the keyboard goes along").toBeFocused();
    });
  }

  test("#chingford comes to the walks with the walk from Chingford in the middle, on a page that is opened there and from a link", async ({ page }) => {
    await withMotion(page);
    await page.evaluate(() => { location.hash = "#chingford"; });
    await expect.poll(() => stageOn(page)).toBe("walks");
    await expect.poll(() => lineOn(page)).toBe(ROYAL);
    await page.clock.runFor(8000);
    await expect(railCard(page, ROYAL), "and it waits there").toHaveClass(/\bhere\b/);
    await page.goto("about:blank");
    await page.goto("/#chingford");
    await expect.poll(() => stageOn(page)).toBe("walks");
    await expect(railCard(page, ROYAL)).toHaveClass(/\bhere\b/);
    await expect(railCard(page, ROYAL)).toBeInViewport({ ratio: 1 });
  });

  for (const [width, height] of [[390, 664], [390, 844], [360, 640], [320, 568], [1280, 720], [1404, 749], [1440, 900], [844, 390]]) {
    test(`at ${width}x${height} the walks card has one height for each walk, with nothing cut in wider fonts either, and the names start at the same height`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await scrollToStop(page, "walks");
      await stopTurns(page).click();
      const high = () => card(page, "walks").evaluate((el) => el.offsetHeight);
      const heights = new Set();
      const names = new Set();
      for (const n of SHOWN) {
        await bringCard(page, n);
        await cardRests(page);
        heights.add(await high());
        const its = await box(card(page, "walks"));
        await expect.poll(async () => { const it = await box(railCard(page, n)); return Math.abs(it.left + it.right - its.left - its.right); }, "in the middle").toBeLessThan(3);
        const it = await box(railCard(page, n));
        expect([it.left >= its.left, it.right <= its.right, it.top >= its.top, it.bottom <= its.bottom, its.bottom <= height + 1]).toEqual([true, true, true, true, true]);
        const laid = () => railCard(page, n).evaluate((el) => {
          const { top, bottom, left, right } = el.getBoundingClientRect();
          const rects = [...el.children].map((part) => part.getBoundingClientRect());
          return { name: Math.round(el.querySelector(".rail-name").getBoundingClientRect().top - top), cut: rects.some((r) => r.top < top || r.bottom > bottom || r.left < left || r.right > right), over: rects.some((r, i) => rects.slice(0, i).some((q) => r.top < q.bottom - 1 && q.top < r.bottom - 1 && r.left < q.right - 1 && q.left < r.right - 1)), at: [top, bottom, left, right, ...rects.flatMap((r) => [r.top, r.bottom, r.left, r.right])].map(Math.round).join() };
        });
        const words = await laid();
        expect([words.cut, words.over], `${WALKS[n].name}: ${words.at}`).toEqual([false, false]);
        await widen(railCard(page, n));
        const wider = await laid();
        expect([wider.cut, wider.over], `${WALKS[n].name}, 8% wider: ${wider.at}`).toEqual([false, false]);
        names.add(words.name);
      }
      expect([...names]).toHaveLength(1);
      expect([...heights]).toHaveLength(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || scrollX !== 0), "the page does not go sideways").toBe(false);
    });
  }

  test("the walks are one stop for the journey's buttons, whichever is on, and the reader is told so", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "tag");
    const said = page.locator("#storyStatus");
    await nextStop(page).click();
    await expect(said).toHaveText("How about a walk?");
    await bringCard(page, SECOND);
    await nextStop(page).click();
    await expect(said).toHaveText("Meet the veteran trees");
    await previousStop(page).click();
    await expect(said).toHaveText("How about a walk?");
    await previousStop(page).click();
    await expect.poll(() => stageOn(page)).toBe("tag");
  });

  /* ---------- the veteran trees, on the app's own walk round them ---------- */
  const ROUND = [["hornbeam", "4694"], ["hornbeam", "2686"], ["beech", "20870"], ["beech", "4959"], ["beech", "4951"], ["oak", "20863"], ["oak", "6664"], ["beech", "2981"]];
  /* those that the card tells of, by their place on that */
  const TREES = [
    { n: 0, name: "Hornbeam", tag: "4694", tells: /^One of the widest tagged hornbeams on our record: 3\.96\sm round, about \d+\syears old\.$/ },
    { n: 2, name: "Common beech", tag: "20870", tells: /^The seventh widest tagged beech on our record: 6\.13\sm round, about \d+\syears old\.$/ },
    { n: 5, name: "English oak", tag: "20863", tells: /^The widest tagged oak on our record: 5\.29\sm round, about \d+\syears old\.$/ },
  ];
  /* the tree that the box is about, by its tag, how many marks of the line are filled, and which tree has its tag up on the map. With `more` also which stop is on, how high the card is,
     which walk has its line on the map, and what the map is asked for but for that tree */
  const onRound = (page, more = false) => stop(page, "trees").evaluate((el, more) => {
    const { look } = window.__forest;
    const [a, b, t] = look.mix;
    const [asked] = t < 0.5 ? a : b;
    const { lit } = asked;
    const { strolled, bare } = window.__forest;
    const beat = more && document.querySelector(".story-stops > .here");
    const { top, bottom } = el.querySelector(".stop-card").getBoundingClientRect();
    return { ...(more && { on: (beat.matches(".stop") ? beat : beat.querySelector(".stop.here")).dataset.stop, high: Math.round(bottom - top), line: bare.at(-1) ? strolled.at(-1) : null, view: JSON.stringify({ ...asked, lit: 0 }) }), seen: [...el.querySelectorAll(".tree-stop")].filter((box) => getComputedStyle(box).opacity === "1").map((box) => box.querySelector(".its-tag").textContent.replace("Tag ", "")).join(), here: [...el.querySelectorAll(".tree-stop.here .its-tag")].map((tag) => tag.textContent.replace("Tag ", "")).join(), been: el.querySelectorAll(".walk-line .been").length, lit };
  }, more);
  /* the clock is wound to where the tree is on, and stands while its box fades in, which takes its own time */
  const isAt = async (page, i) => {
    await windUntil(page, async () => { const { here, lit } = await onRound(page); return here === TREES[i].tag && lit === TREES[i].n; });
    await expect.poll(async () => (await onRound(page)).seen).toBe(TREES[i].tag);
  };
  /* so many of them have been checked */
  const filled = async (page, n) => windInTime(page, async () => (await onRound(page)).been >= n);
  /* Winds a clock that stands on until `is` so, where that is waited for which the browser moves in its own time, as a coin that flies: no faster than `ms` in each 50 of that. A quick machine winds
     through all of a stop before the first coin is in */
  async function windInTime(page, is, ms = 50) {
    await expect.poll(async () => {
      if (await is()) return true;
      await page.clock.runFor(ms);
      return false;
    }, { intervals: [50], timeout: 30_000 }).toBe(true);
  }
  const highOf = async (page) => { const { top, bottom } = await box(card(page, "trees")); return Math.round(bottom - top); };

  test("the veteran tree walk is seen from one place with all of its line, its eight trees are checked one after another in about twelve seconds, the card tells of three of them for three seconds or more, and the journey goes on to the filters", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "trees");
    await pause(page);
    const { veterans, drawn } = await page.evaluate(() => ({ veterans: window.__forest.host.veterans, drawn: window.__forest.round }));
    expect(veterans.map(({ tag, kind }) => [kind, tag]), "the forest is told which they are").toEqual(ROUND);
    expect(drawn.line[0], "and has the way round them").toEqual(drawn.line.at(-1));
    const of = card(page, "trees");
    await expect(of.getByRole("heading", { level: 2 })).toHaveText("Meet the veteran trees");
    await expect(of.locator(".walk-named")).toContainText(/Veteran tree walk\s*3\.0 km round, 8 trees.*Beta/s);
    await expect(of.getByRole("link", { name: "Join the beta to walk it" })).toHaveAttribute("href", "#signup");
    await expect(of.locator(".line"), "there is no train's line").toHaveCount(0);
    expect(await page.evaluate(() => window.__forest.look.mix.slice(0, 2).some(([look]) => look.train)), "and no train to look at").toBe(false);
    await windUntil(page, async () => (await onRound(page)).lit !== undefined);
    const height = await highOf(page);
    const all = [];
    /* all that is looked at in a step is read at once */
    for (let now = await onRound(page, true); now.on === "trees" && all.length < 100; now = await onRound(page, true)) {
      /* the boxes give way to one another in the browser's own time, which this clock waits for */
      if (now.here !== all.at(-1)?.here) await expect.poll(async () => (await onRound(page)).seen).toBe(now.here);
      all.push(now);
      /* in one frame, as nothing is looked at in between */
      await page.clock.fastForward(200);
    }
    expect([...new Set(all.map(({ line }) => line))], "all of its line is there").toEqual(["veterans"]);
    expect([...new Set(all.map(({ high }) => high))], "the card has the room for each from the start").toEqual([height]);
    expect(new Set(all.map(({ view }) => view)).size, "the camera has one view of them all").toBe(1);
    expect(all.length * 200, "it is no longer than this").toBeLessThan(15000);
    expect(all.every(({ been }, i) => !i || (been >= all[i - 1].been && been <= all[i - 1].been + 1)), "they are checked one by one").toBe(true);
    expect(all.at(-1).been).toBe(8);
    for (const { tag, name, tells, n } of TREES) {
      const told = all.filter(({ here }) => here === tag);
      expect(told.length * 200, `${tag} can be read`).toBeGreaterThanOrEqual(3000);
      expect(told.every(({ lit }) => lit === n), "with its tag up on the map").toBe(true);
      expect(told.filter(({ seen }) => seen === tag).length).toBeGreaterThan(0);
      expect(told.filter(({ seen }) => seen && seen !== tag).length, "none but the box of the one before it is still there for a moment").toBeLessThan(told.length / 2);
      const box = of.locator(".tree-stop").nth(TREES.findIndex((tree) => tree.n === n));
      await expect(box.locator("strong").first()).toHaveText(name);
      await expect(box.locator("p")).toHaveText(tells);
    }
    await page.clock.runFor(1500);
    expect(await stageOn(page)).toBe("filters");
  });

  test("a reader who comes back up to the veteran trees has them checked from the first again, one who stops on the way has no more of them checked, and one who has stopped before that has all of them until they start it", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "trees");
    await pause(page);
    await isAt(page, 1);
    await nextStop(page).click();
    await page.clock.runFor(2500);
    expect(await stageOn(page)).toBe("filters");
    await previousStop(page).click();
    await isAt(page, 0);
    expect((await onRound(page)).been, "from the first again").toBe(0);
    await filled(page, 2);
    await stopTurns(page).click();
    await page.clock.runFor(300);
    const was = await onRound(page);
    await page.clock.runFor(5000);
    expect(await onRound(page), "it stays where it was stopped").toEqual(was);
    await scrollToBeat(page, "filters", 1500);
    await scrollToBeat(page, "trees", 3000);
    expect(await onRound(page), "come to with the movement stopped").toMatchObject({ lit: -1, been: 8 });
    await startTurns(page).click();
    await page.clock.runFor(1500);
    expect((await onRound(page)).been).toBeLessThan(2);
    await isAt(page, 0);
    await isAt(page, 1);
  });

  for (const [width, height] of [[390, 664], [320, 640], [844, 390], [1404, 749]]) for (const still of ["with reduced motion", "with the movement stopped"]) {
    test(`${still} at ${width}x${height} all eight veteran trees are in a list to be read with their facts, and the whole walk is on the map`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (still === "with reduced motion") {
        await withForest(page);
        await scrollToStop(page, "trees");
      } else {
        await withMotion(page);
        await scrollToStop(page, "trees");
        await filled(page, 1);
        const was = await highOf(page);
        await stopTurns(page).click();
        await page.clock.runFor(600);
        expect(await highOf(page), "the card stays as high").toBe(was);
      }
      const list = card(page, "trees").getByRole("list");
      await expect(list).toHaveCSS("opacity", "1");
      await expect(list.getByRole("listitem")).toHaveCount(8);
      await expect(card(page, "trees").locator(".walk-now")).toHaveCSS(still === "with reduced motion" ? "display" : "opacity", still === "with reduced motion" ? "none" : "0");
      for (const [i, [, tag]] of ROUND.entries()) {
        const item = list.getByRole("listitem").nth(i);
        await item.scrollIntoViewIfNeeded();
        await expect(item).toContainText(`Tag ${tag}`);
        await expect(item.locator("p")).toHaveText(new RegExp(`m round, about \\d+\\syears old\\.${i && still === "with the movement stopped" ? "" : " Visited once\\."}$`));
        await expect(item).toBeInViewport({ ratio: 0.5 });
      }
      await list.focus();
      await expect(list, "a key can scroll it").toBeFocused();
      if (still === "with reduced motion") expect(await onRound(page)).toMatchObject({ lit: -1, been: 8 });
      /* it is read to its end by the keys, either way, and only then do they go on */
      const at = () => list.evaluate((el) => Math.round(el.scrollTop));
      /* it has come to rest from the last key, and is put at its head or its foot */
      const put = async (foot) => {
        let was = -1;
        await expect.poll(async () => { const now = await at(); const still = now === was; was = now; return still; }, { intervals: [100] }).toBe(true);
        await list.evaluate((el, foot) => { el.scrollTop = foot ? el.scrollHeight : 0; }, foot);
        return at();
      };
      for (const key of ["ArrowDown", "PageDown", "Space"]) {
        await put(false);
        await page.keyboard.press(key);
        await expect.poll(at, key).toBeGreaterThan(0);
      }
      const foot = await put(true);
      await page.keyboard.press("ArrowUp");
      await expect.poll(at).toBeLessThan(foot);
      await expect(stop(page, "trees")).toHaveClass(/\bhere\b/);
      await expect(list).toBeFocused();
      await put(true);
      /* on a phone held sideways the card is taller than the screen, and more than one press reads that to its end first */
      await expect(async () => {
        await page.keyboard.press("ArrowDown");
        await expect(stop(page, "filters")).toHaveClass(/\bhere\b/, { timeout: 1500 });
      }).toPass({ timeout: 15_000 });
    });
  }

  test("while the veteran trees are checked their list, which is not to be seen, is no place for the keyboard", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "trees");
    await isAt(page, 0);
    await expect(card(page, "trees").getByRole("list")).toHaveCSS("opacity", "0");
    await stop(page, "trees").locator("h2").evaluate((el) => { el.tabIndex = -1; el.focus({ preventScroll: true }); });
    const been = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      been.push(await page.evaluate(() => document.activeElement.className || document.activeElement.textContent.trim()));
    }
    expect(been.filter((name) => /veterans/.test(name)), been.join(", ")).toEqual([]);
    expect(been.length).toBe(6);
  });

  /* a forest that says where each veteran tree is, and keeps which trees it was asked to shake */
  const WITH_TAGS = STAND_IN.replace("tag: () => null", `cheer: (which) => (log.cheered ||= []).push(which), met: (i) => {
    return { foot: [innerWidth / 2, 200], top: [innerWidth / 2, 140], lit: false };
  }, tag: () => ({ at: [120, 120], foot: [120, 150], wide: 40 })`);
  const treeCheck = (page) => stop(page, "trees").locator(".check");
  /* how the check is drawn: its tick, and the coin in its place */
  const drawnCheck = (row) => row.evaluate((el) => ({ says: el.querySelector(".said").textContent, tick: getComputedStyle(el.querySelector(".tick")).opacity === "1", coin: !/matrix\(0,/.test(getComputedStyle(el.querySelector(".slot img")).transform) }));

  /* What the page moves by script goes by the clock that the test winds on, as its timers do. By itself it goes on while that stands, and on a slow machine a coin would have landed before the
     timers of its celebration are due */
  const animatedByClock = (page) => page.addInitScript(() => {
    const own = Element.prototype.animate;
    Element.prototype.animate = function (...of) {
      const it = own.apply(this, of);
      const [from, ends] = [performance.now(), Number(it.effect?.getComputedTiming().endTime)];
      it.pause();
      (function goes() {
        if (it.playState !== "paused") return;
        const gone = performance.now() - from;
        if (gone >= ends) return it.finish();
        it.currentTime = gone;
        requestAnimationFrame(goes);
      })();
      return it;
    };
  });
  test("each of the eight veteran trees is checked and pays its coin, once, and the check of those that are told of is pressed on the card", async ({ page }) => {
    test.slow();
    await animatedByClock(page);
    await withMotion(page, WITH_TAGS);
    /* no time goes by on the way there either: on a slow machine the first of them would have been checked by now */
    await pause(page);
    await scrollToBeat(page, "trees", 100);
    await expect(scoreOf(page)).toBeHidden();
    const row = treeCheck(page);
    for (const [i, { n }] of TREES.entries()) {
      await isAt(page, i);
      /* the clock stands, but the last one's tick fades in its own time */
      await expect.poll(() => drawnCheck(row), "it is told of first").toEqual({ says: "Verify it", tick: false, coin: false });
      await windUntil(page, async () => (await row.getAttribute("class")).includes("pressed"), 50);
      await expect(scoreOf(page)).toBeVisible();
      expect(Number(await scoreOf(page).textContent()), "it counts as the coin lands").toBeLessThanOrEqual(n);
      await windUntil(page, async () => (await drawnCheck(row)).says === "Verified. 1 coin for you", 50);
      await expect.poll(() => drawnCheck(row)).toEqual({ says: "Verified. 1 coin for you", tick: true, coin: true });
      expect(Number(await scoreOf(page).textContent())).toBeGreaterThan(n);
    }
    await windUntil(page, async () => await scoreOf(page).textContent() === "8");
    await expect(row.locator(".said")).toHaveText("All 8 verified. 8 coins for you");
    expect(await stageOn(page), "that can be read before the journey goes on").toBe("trees");
    /* its last leaves are cleared away by the page's clock */
    await windUntil(page, async () => await page.locator(".story-purse > *").count() === 0, 50);
    /* and the others swing one after another by it */
    await windUntil(page, async () => await page.evaluate(() => window.__forest.cheered.length) >= 15);
    const answered = await page.evaluate(() => window.__forest.cheered);
    expect(answered.slice(0, 8), "each answers by itself").toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(answered.slice(8), "and with the last all the others do once more").toEqual([0, 1, 2, 3, 4, 5, 6]);
    /* who comes back has them */
    await scrollToBeat(page, "filters", 1500);
    await scrollToBeat(page, "trees", 9000);
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    await expect(scoreOf(page)).toHaveText("8");
  });

  test("the celebration of a veteran tree's check is no more than 36 pieces, strews none of them over the card's words, and is over at once with its coin counted for who goes on", async ({ page }) => {
    await withMotion(page, WITH_TAGS);
    await scrollToStop(page, "trees");
    await pause(page);
    await windUntil(page, async () => (await page.locator(".story-purse .mover").count()) > 0);
    const has = await page.evaluate(() => {
      const kinds = Object.fromEntries(["leaf", "spark", "ring", "story-coin"].map((name) => [name, document.querySelectorAll(`.cheer .${name}`).length > 0]));
      const map = document.querySelector(".cheer .airy");
      const its = map.getBoundingClientRect();
      const words = document.querySelector('[data-stop="trees"] h2').getBoundingClientRect();
      const moved = new Set(document.querySelector(".cheer").getAnimations({ subtree: true }).flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))));
      return { kinds, pieces: document.querySelectorAll(".story-purse > *, .cheer *").length, clear: its.bottom <= words.top || its.left >= words.right, cut: getComputedStyle(map).overflowX, all: map.querySelectorAll(".leaf").length === document.querySelectorAll(".cheer .leaf").length, moved: [...moved].filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)).sort() };
    });
    expect(has).toMatchObject({ kinds: { leaf: true, spark: true, ring: true, "story-coin": true }, clear: true, cut: "hidden", all: true, moved: ["opacity", "transform"] });
    expect(has.pieces).toBeLessThanOrEqual(37);
    await scrollToBeat(page, "walks", 100);
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    await expect(scoreOf(page)).toHaveText("1");
  });

  for (const [what, name, says] of [["a veteran tree", "trees", "Verify them, a coin for each"], ["the tagged tree", "tag", "Verify it"]]) {
    test(`where the forest stops working while the coin of ${what} is in the air, that is gone with its leaves at once and nothing comes after it`, async ({ page }) => {
      const wrong = [];
      page.on("pageerror", (error) => wrong.push(error.message));
      await withMotion(page, WITH_TAGS);
      await scrollToStop(page, name);
      await pause(page);
      await windUntil(page, async () => (await page.locator(".story-purse .mover").count()) > 0);
      await page.evaluate(() => window.__forest.host.onError(new Error("lost")));
      await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
      expect(await page.locator(".story-purse > *").count(), "nothing flies over the plain page").toBe(0);
      await page.clock.runFor(4000);
      await expect(page.locator(".story-purse > *")).toHaveCount(0);
      await expect(scoreOf(page)).toHaveCount(0);
      await expect(stop(page, name).locator(".said")).toHaveText(says);
      expect(wrong).toEqual([]);
    });
  }

  test("with reduced motion all eight veteran trees are checked and counted at once, and nothing flies", async ({ page }) => {
    await withForest(page, WITH_TAGS);
    await scrollToStop(page, "trees");
    await expect.poll(() => drawnCheck(treeCheck(page))).toEqual({ says: "All 8 verified. 8 coins for you", tick: true, coin: true });
    await expect(scoreOf(page)).toHaveText("8");
    expect(await page.evaluate(() => [document.querySelector(".story-purse").childElementCount, window.__forest.cheered])).toEqual([0, undefined]);
  });

  test("at another stop the veteran trees' card is measured only when the page has moved", async ({ page }) => {
    await page.setViewportSize(TALL);
    await journeyAt(page, "trees");
    /* so far only that the walks' stop is on, with some of this card still to be seen */
    await scrollNear(page, "walks", 0.6);
    await page.clock.runFor(200);
    expect(await stageOn(page)).toBe("walks");
    await page.evaluate(() => {
      const { getBoundingClientRect } = Element.prototype;
      window.__measured = 0;
      Element.prototype.getBoundingClientRect = function () { if (this.matches(".tree-walk, .veterans li")) window.__measured++; return getBoundingClientRect.call(this); };
    });
    const looks = await page.evaluate(() => window.__forest.looks);
    await page.clock.runFor(1200);
    expect(await page.evaluate(() => window.__forest.looks), "the camera is on its way").toBeGreaterThan(looks + 10);
    expect(await page.evaluate(() => window.__measured)).toBeLessThanOrEqual(3);
  });

  for (const [how, options] of [["without JavaScript", { javaScriptEnabled: false }], ["without the forest", {}], ["on a forest that has stopped working", { fails: true }]]) {
    test(`${how} all eight veteran trees are on the card to be read, and nature's has its trees by type and by age`, async ({ browser, baseURL }) => {
      const { fails, ...rest } = options;
      const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 664 }, ...rest });
      const page = await context.newPage();
      if (fails) {
        await withForest(page);
        await page.evaluate(() => window.__forest.host.onError(new Error("lost")));
      } else await page.goto("/");
      const lines = stop(page, "trees").locator(".veterans li");
      await expect(lines).toHaveCount(8);
      const boxes = await lines.evaluateAll((all) => all.map((li) => ({ top: li.getBoundingClientRect().top, bottom: li.getBoundingClientRect().bottom, there: getComputedStyle(li).opacity })));
      for (const [i, { top, there }] of boxes.entries()) {
        expect(there).toBe("1");
        if (i) expect(top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
      }
      const leaves = await stop(page, "nature").locator("[data-leaf]").evaluateAll((all) => all.map((leaf) => ({ top: leaf.getBoundingClientRect().top, bottom: leaf.getBoundingClientRect().bottom, there: getComputedStyle(leaf).opacity, title: leaf.querySelector("h3").getBoundingClientRect().height > 10 })));
      expect(leaves.map(({ there, title }) => [there, title])).toEqual([["1", true], ["1", true]]);
      expect(leaves[1].top).toBeGreaterThanOrEqual(leaves[0].bottom);
      expect((await leafOf(page)).marked).toBe("");
      await expect(stop(page, "nature").getByRole("button")).toHaveCount(0);
      await context.close();
    });
  }

  test("on a low phone the veteran trees' card is whole in view with room for a tree over it, and nothing on it is smaller than can be read", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await withForest(page);
    await scrollToStop(page, "trees");
    const at = await box(card(page, "trees"));
    expect(at.bottom).toBeLessThanOrEqual(664);
    /* under the journey's buttons, which are 60px down */
    expect(at.top - 60).toBeGreaterThan(140);
    const small = await card(page, "trees").evaluate((el) => [...el.querySelectorAll("*")].filter((e) => !e.closest(".visit-stamp") && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11.8).map((e) => e.textContent)); /* the stamp is the app's, with the app's own small letters: its own test has them */
    expect(small).toEqual([]);
    /* a screen reader has all of them */
    for (const { name, tag } of TREES) await expect(card(page, "trees").getByRole("listitem").filter({ hasText: `Tag ${tag}` })).toContainText(name);
  });

  for (const [width, height] of [[360, 640], [390, 664], [390, 844]]) {
    test(`at ${width}x${height} the map keeps the upper part of the screen over the walks`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await scrollToStop(page, "walks");
      await expect.poll(async () => (await box(card(page, "walks"))).bottom).toBeLessThanOrEqual(height);
      expect((await box(card(page, "walks"))).top).toBeGreaterThanOrEqual(height * 0.38);
    });
  }

  test("with the movement stopped the rail stands, and a card that is pressed still comes to the middle with its line", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "walks");
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    const at = await inMiddle(page);
    await page.clock.runFor(8000);
    expect([await inMiddle(page), await stageOn(page)]).toEqual([at, "walks"]);
    await bringCard(page, PUB);
    await expect.poll(() => lineOn(page)).toBe(PUB);
    await expect(railCard(page, PUB)).toBeInViewport({ ratio: 1 });
  });

  test("the walks pay no coins on this page", async ({ page }) => {
    await withMotion(page, STAND_IN);
    await scrollToStop(page, "walks");
    await expect.poll(() => lineOn(page)).toBeGreaterThanOrEqual(0);
    await page.clock.runFor(1500);
    await expect(scoreOf(page)).toBeHidden();
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
  });

  for (const [width, height] of [[390, 844], [390, 664], [1440, 900], [844, 390]]) {
    test(`with reduced motion at ${width}x${height} the walks card has a line for each of the five, with one of them on the map, in view as far as there is room`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "walks");
      await expect.poll(() => lineOn(page), "the first is on the map").toBe(FIRST);
      const walks = card(page, "walks");
      await expect(walks.locator(".walk-rail")).toBeHidden();
      await expect(walks.getByRole("button")).toHaveCount(0);
      let foot = 0;
      for (const n of SHOWN) {
        const panel = walkPanel(page, n);
        await expect(panel.locator(".stop-name")).toHaveText(stopsOf(WALKS[n]));
        await expect(panel.locator(".walk-from")).toHaveText([["7 min walk from Loughton station, 620m"], ["37 min walk from Loughton station, 3.1km"], []][n] || (n === VETERANS ? ["38 min walk from Loughton station, 3.2km"] : /Chingford/));
        const { top, bottom } = await box(panel.locator(".walk-named"));
        expect(top, "one under another").toBeGreaterThanOrEqual(foot);
        foot = bottom;
        const list = await box(panel.locator(".walk-list"));
        expect(list.bottom - list.top, "its stops are for a screen reader").toBeLessThan(3);
      }
      const { top, bottom } = await box(walks);
      if (height >= 664) expect([top >= 0, bottom <= height + 1]).toEqual([true, true]);
    });
  }

  test("a screen reader has the line about each stop with its name, whatever the map has come to", async ({ page }) => {
    for (const forest of [false, true]) {
      if (forest) await withMotion(page);
      else await page.goto("/");
      for (const w of WALKS) {
        await expect(stop(page, "walks").getByRole("list", { name: w.name }).getByRole("listitem")).toHaveText(stopsOf(w).map((name, i) => `${name}${w.stops[i][3]?.tells ? `. ${w.stops[i][3].tells}` : ""}`));
      }
    }
    await expect(stop(page, "walks").getByRole("heading", { level: 2, name: "How about a walk?", exact: true })).toHaveCount(1);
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

  test("a reader who is at the walks before the forest has them is taken to them as soon as it does", async ({ page }) => {
    await page.addInitScript(() => {
      window.__later = [];
      window.requestIdleCallback = (f) => (document.querySelector(".story.is-live") ? window.__later.push(f) : setTimeout(f));
    });
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => page.evaluate(() => window.__later.length)).toBeGreaterThan(0);
    await expect.poll(async () => Object.keys(await lookedAt(page))).toContain("box");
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
    /* a station goes there at once, with no ride, once the line has brought it onto the card */
    await expect(tab(page, "cows")).toBeInViewport({ ratio: 0.99 });
    await tab(page, "cows").click();
    await page.clock.runFor(2000);
    expect(await trainAt(page)).toBe("Loughton");
    await tab(page, "woodford").click();
    await startTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(5000);
    await expect.poll(seen, "the map has them again").toBe(0);
    await captionSays(page, FACTS.churchill);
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
    await expect(stop(page, "tag").locator(".typed")).toHaveText(TAG);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you");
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
    await page.clock.runFor(8000);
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
    for (let i = 0; i < 90 && await stageOn(page) === name; i++) await page.clock.runFor(500);
    expect(await stageOn(page), `it goes on from ${name}`).not.toBe(name);
    await page.clock.runFor(1500);
  }
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    test(`with the forest up, the story at ${width}x${height} is no longer than fifteen screens`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      expect(await page.locator(".story").evaluate((el) => el.offsetHeight / innerHeight)).toBeLessThanOrEqual(15);
    });
  }

  test("a stop that has been reached is flown to with no more scrolling, and what has been read makes way for the forest", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "train");
    await page.clock.runFor(2500);
    expect(await lookedAt(page)).toMatchObject({ rail: "main" });
    /* the tree and not the cows before it: the camera rides to those with the train, and is longer on its way */
    await scrollToStop(page, "tag");
    await page.clock.runFor(2500);
    expect(await lookedAt(page)).toMatchObject({ tagged: true });
    await expect.poll(() => seenOf(card(page, "cows"))).toBe(0);
    await expect(card(page, "tag")).toHaveCSS("opacity", "1");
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
    for (let i = 0; i < 300 && seen.at(-1) !== "news"; i++) {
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

  for (const how of ["with reduced motion", "without the forest", "without JavaScript"]) {
    test(`${how} the walks card has all five, each with its stops in words`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 664 }, reducedMotion: how === "with reduced motion" ? "reduce" : "no-preference", javaScriptEnabled: how !== "without JavaScript" });
      const page = await context.newPage();
      try {
        if (how === "with reduced motion") {
          await withForest(page);
          await scrollToStop(page, "walks");
        } else await page.goto("/");
        for (const { id, stops } of WALKS) {
          await expect(stop(page, "walks").locator(`[data-way="${id}"] ol li`)).toHaveText(stops.filter((s, i) => !i || s[2] !== stops[0][2]).map((s) => (s[3]?.tells ? `${s[2]}. ${s[3].tells}` : s[2])));
          await expect(stop(page, "walks").locator(`[data-way="${id}"] h3`)).toBeVisible();
        }
      } finally {
        await context.close();
      }
    });
  }

  test("who comes back to the walks finds the rail from its first card again, and a card that is brought to the middle stays until the reader goes on", async ({ page }) => {
    await page.setViewportSize(TALL);
    await withMotion(page);
    await scrollToBeat(page, "walks");
    await page.mouse.move(1, 1);
    await pause(page);
    await windUntil(page, async () => await inMiddle(page) === 2);
    await scrollToBeat(page, "trees", 2000);
    await scrollToBeat(page, "walks", 1500);
    expect(await lineOn(page)).toBe(FIRST);
    await scrollToBeat(page, "cows", 2000);
    await scrollToBeat(page, "walks", 1500);
    expect(await lineOn(page), "and from above too").toBe(FIRST);
    await bringCard(page, SECOND);
    await page.mouse.move(1, 1);
    await page.clock.runFor(30000);
    expect([await stageOn(page), await lineOn(page)]).toEqual(["walks", SECOND]);
    await nextStop(page).click();
    await page.clock.runFor(2000);
    expect(await stageOn(page)).toBe("trees");
  });

  for (const [press, comes] of [["Pause", "goes back to them"], ["Previous stop", "is the stop before the walks"]]) test(`${press} just after the walks ${comes}`, async ({ page }) => {
    await journeyAt(page, "walks");
    await windUntil(page, async () => await inMiddle(page) === 4);
    const at = await page.evaluate(() => scrollY);
    for (let i = 0; i < 400 && await page.evaluate(() => scrollY) === at; i++) await page.clock.runFor(100);
    expect(await page.evaluate(() => scrollY), "it has set out by itself").toBeGreaterThan(at);
    if (press === "Previous stop") {
      await previousStop(page).click();
      await page.clock.runFor(2000);
      return expect(await stageOn(page)).toBe("tag");
    }
    await stopTurns(page).click();
    await page.clock.runFor(2000);
    expect(Math.abs(await page.evaluate(() => scrollY) - at), "as it was").toBeLessThan(5);
    expect(await stageOn(page)).toBe("walks");
    expect([await inMiddle(page), await lineOn(page)], "with the last of them").toEqual([4, VETERANS]);
  });

  /* what holds the journey: `[why, what the reader does, what lets it go, how high the screen is]` */
  for (const [why, hold, letGo, high] of [
    ["paused", (page) => stopTurns(page).click(), (page) => startTurns(page).click()],
    ["in a tab that is hidden", (page) => hidden(page, true), (page) => hidden(page, false)],
    ["under a finger", (page) => finger(page, "touchstart"), (page) => finger(page, "touchend")],
    ["pinched larger", (page) => pinch(page, 1.5), (page) => pinch(page, 1)],
    ["with the keyboard on the card", async (page) => { await stop(page, "cows").locator(".go").focus(); await page.keyboard.press("Shift"); }, (page) => page.evaluate(() => document.activeElement.blur())],
    ["with a dialog open", (page) => page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<dialog id=\"one\"></dialog>"); document.querySelector("#one").showModal(); }), (page) => page.evaluate(() => document.querySelector("#one").close())],
    ["not at rest where the card is whole in view", (page) => scrollBy(page, 0.5), (page) => scrollBy(page, -0.5), 600],
  ]) {
    test(`the journey stays where it is ${why}, and goes on after`, async ({ page }) => {
      /* a screen that is less than two cards high, or there is always one whole in view */
      if (high) await page.setViewportSize({ width: page.viewportSize().width, height: high });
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
      await page.clock.runFor(32000);
      expect(["tag", "walks", "trees"]).toContain(await stageOn(page));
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
      await expect(stop(page, "train").getByRole("link", { name: "See Tube stations on the map" }), "the keyboard goes on from the stop that is on").toBeFocused();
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
        /* to within the pixel that fonts are rounded by */
        expect(Math.abs((it.left - play.right) - (play.left - cue.right)), "as far from Play as Play is from the cue").toBeLessThanOrEqual(1);
        expect(cue.left).toBeGreaterThanOrEqual(16);
        expect(Math.abs(cue.left - (width - it.right)), "in the middle").toBeLessThanOrEqual(1);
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

  for (const [half, into, ends] of [["first", 300, "cows"], ["second", 800, "tag"]]) {
    test(`Pause in the ${half} half of a glide that goes by itself ends at the ${ends}, and stays there`, async ({ page }) => {
      await journeyAt(page, "cows");
      const at = () => page.evaluate(() => scrollY);
      const was = await at();
      for (let i = 0; i < 400 && await at() === was; i++) await page.clock.runFor(100);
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
    for (let i = 0; i < 400 && await at() === was; i++) await page.clock.runFor(100);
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
    await journeyAt(page, "cows");
    await nextStop(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(500);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(async () => { await page.clock.runFor(200); return (await box(card(page, "tag"))).top; }).toBeLessThan(390);
    await page.clock.runFor(2500);
    expect(await stageOn(page)).toBe("tag");
    const { top, bottom } = await box(card(page, "tag"));
    expect(top).toBeGreaterThanOrEqual(-1);
    expect(bottom).toBeLessThanOrEqual(391);
  });

  test("a card taller than the screen holds the journey until its foot has been seen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await withMotion(page);
    await scrollToStop(page, "cows");
    await pause(page);
    await page.clock.runFor(1500);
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
    const past = async (name = "nature") => (await box(card(page, name))).bottom - 256;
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
    await down(await past("food") + 4);
    await goesOnFrom(page, "food");
  });

  /* how far down the screen the card of the two towns begins, and where a page that is opened at Loughton has it */
  const townsAt = (page) => page.evaluate(() => Math.round(document.querySelector("[data-each] > *").getBoundingClientRect().top));
  for (const [how, size, letters] of [["at 667x375", { width: 667, height: 375 }], ["with letters twice as large at 390x664", { width: 390, height: 664 }, true]]) {
    test(`${how}, where the towns' card is taller than the screen, going on to Loughton and back up to it comes to the head of the card, as a refresh does`, async ({ page }) => {
      await page.setViewportSize(size);
      if (letters) await page.addInitScript(() => addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }));
      await withForest(page);
      await scrollToStop(page, "cows");
      await expect(page.locator("[data-each]")).toHaveClass(/\bis-tall\b/);
      await page.evaluate(() => { location.hash = "#loughton"; });
      await waitForFrames(page, 10);
      const head = await townsAt(page);
      const isThere = async (why) => {
        await expect(stop(page, "cows"), why).toHaveClass(/\bhere\b/);
        await expect.poll(() => townsAt(page), why).toBe(head);
      };
      await expect(tab(page, "cows")).toBeInViewport({ ratio: 0.99 });
      await scrollToBeat(page, "train");
      await nextStop(page).click();
      await expect(stop(page, "leytonstone")).toHaveClass(/\bhere\b/);
      expect(await townsAt(page), "Leytonstone begins there too").toBe(head);
      await nextStop(page).click();
      await expect(stop(page, "woodford")).toHaveClass(/\bhere\b/);
      expect(await townsAt(page), "and so does Woodford").toBe(head);
      await nextStop(page).click();
      await isThere("Next");
      await nextStop(page).click();
      await expect.poll(() => stageOn(page)).toBe("tag");
      await previousStop(page).click();
      await isThere("Previous from the tree");
      for (let i = 0; i < 8 && await stageOn(page) !== "woodford"; i++) await previousStop(page).click();
      await expect(stop(page, "woodford")).toHaveClass(/\bhere\b/);
      /* Page Down reads the card to its foot, and then goes on */
      for (let i = 0; i < 40 && await stageOn(page) !== "cows"; i++) {
        await page.keyboard.press("PageDown");
        await waitForFrames(page, 10);
      }
      await isThere("the keys");
      for (let i = 0; i < 8 && await stageOn(page) !== "woodford"; i++) await page.keyboard.press("ArrowUp");
      await expect(stop(page, "woodford")).toHaveClass(/\bhere\b/);
      expect(await townsAt(page), "and up from its head is Woodford").toBe(head);
    });
  }

  test("the journey that goes on by itself to Loughton comes to the head of a card taller than the screen", async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await journeyAt(page, "woodford");
    const all = (await page.evaluate(() => document.querySelector("[data-each] > *").getBoundingClientRect().bottom)) - 375 + 4;
    expect(all, "there is more to read").toBeGreaterThan(4);
    await scrollPage(page, await page.evaluate((by) => scrollY + by, all));
    await page.clock.runFor(600);
    await goesOnFrom(page, "woodford");
    expect(await stageOn(page)).toBe("cows");
    expect(await townsAt(page)).toBeGreaterThanOrEqual(0);
    expect(await townsAt(page)).toBeLessThan(40);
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

  for (const [width, height] of [[390, 664], [390, 844], [1404, 749], [1710, 980]]) {
    test(`a town's figures stand in cells as tall as what is in them at ${width}x${height}, and its card ends where its words do`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      for (const name of ["woodford", "cows"]) {
        await scrollToBeat(page, name);
        await expect(stop(page, name)).toHaveClass(/\bhere\b/);
        const over = await stop(page, name).locator(".six .fact").evaluateAll((cells) => cells.map((cell) => {
          const inside = [...cell.children].map((el) => el.getBoundingClientRect());
          return Math.round(cell.getBoundingClientRect().height - Math.max(...inside.map((b) => b.bottom)) + Math.min(...inside.map((b) => b.top)));
        }));
        expect(Math.max(...over), `${name}: ${over}`).toBeLessThanOrEqual(26);
        /* what is seen of the card, against the foot of its last words and its head against the tabs */
        await expect.poll(() => page.evaluate((name) => {
          const [card, last, tabs] = [document.querySelector("[data-each] > .turns-card"), document.querySelector(`[data-stop="${name}"] .two`), document.querySelector("[data-each] .turn-tabs")].map((el) => el.getBoundingClientRect());
          const { top, bottom } = getComputedStyle(document.querySelector("[data-each] > .turns-card"), "::before");
          return { foot: Math.round(card.bottom - parseFloat(bottom) - last.bottom) <= 28, head: Math.round(card.top + parseFloat(top) - tabs.top) };
        }, name), name).toEqual({ foot: true, head: 0 });
      }
    });
  }

  /* the herds that the forest has, as it gives them: how far each is, or each of its cows, the nearest first, and whether a collar has been reported there. `null`: one that has no way.
     Before them comes the one by the tagged tree, five cows at one place, as it always does there, `made` metres off. `null`: the forest has no ways yet */
  const MADE = [0.05441, 51.65324];
  const PLACES = [[0.0757, 51.6398], [0.0641, 51.6931]];
  const herdsAre = (page, far, seen = far.map(() => true), made = 1779) => page.evaluate(([far, seen, places, made, place]) => {
    let serial = 0;
    const way = (metres, at) => ({ from: metres && "Loughton station", start: metres && [0.0555, 51.6413], at: metres && at, metres });
    const own = { ...way(made, place), seen: true, cows: Array.from({ length: 5 }, (_, i) => ({ serial: `made-${i}`, metres: made, at: place })) };
    window.__forest.herds = [own, ...far.map((each, i) => {
      const [metres] = [each].flat();
      const cows = metres && seen[i] ? [each].flat().map((metres) => ({ serial: ++serial, metres, at: places[i] })) : [];
      return { ...way(metres, places[i]), seen: seen[i], cows };
    })];
  }, [far, seen, PLACES, made, MADE]);
  const cowCard = (page) => stop(page, "cows").locator(".stop-card");
  const shownIn = (page, words) => seenOf(cowCard(page).locator(words));
  /* the one that is gone to, the next, and all that there are */
  const found = (page) => cowCard(page).locator(".find:not(.other)");
  const other = (page) => cowCard(page).locator(".find.other").first();
  /* the last that there is room for, which is the nearest that is really there. On a phone and on a low screen that is the third */
  const theirs = (page) => cowCard(page).locator(".find:visible").last();
  /* the app's name for a cow, by the number of her collar, or for one with none by where she stands */
  const herName = new Function(`${fs.readFileSync(path.join(__dirname, "..", "..", "js", "cow-names.js"), "utf8")}\nreturn cowDisplayName;`)();
  const room = (page) => page.evaluate(() => (innerWidth < 640 || innerHeight < 700 ? 3 : 4));
  /* the made-up cows have no collar, so each goes by the app's name for one that stands where she does, and one whose name is taken by the next in the app's list. The stand-in's five stand at one place */
  const APP_NAMES = new Function(`${fs.readFileSync(path.join(__dirname, "..", "..", "js", "cow-names.js"), "utf8")}\nreturn COW_DISPLAY_NAMES;`)();
  function madeNames(count, taken = [], at = MADE) {
    const first = APP_NAMES.indexOf(herName({ latitude: at[1], longitude: at[0] }));
    return Array.from({ length: APP_NAMES.length }, (_, i) => APP_NAMES[(first + i) % APP_NAMES.length]).filter((name) => !taken.includes(name)).slice(0, count);
  }
  const rows = (page) => cowCard(page).locator(".find").evaluateAll((all) => all.filter((el) => el.offsetHeight).map((el) => [...el.querySelectorAll("strong, .far")].map((o) => o.textContent.trim()).join(": ")));
  test("the cows are searched for from over all of the forest, each herd comes up with how far it is, the nearest is picked and walked to, and anew for who comes back", async ({ page }) => {
    const look = () => page.evaluate(() => window.__forest.look.mix[0][0]);
    await withMotion(page);
    await expect.poll(() => page.evaluate(() => window.__forest.ways?.map(({ from }) => from))).toContain("Loughton station");
    await herdsAre(page, [1912, 7080]);
    for (const time of ["first", "second"]) {
      if (time === "first") {
        await scrollToBeat(page, "nature");
        await pause(page);
      }
      await page.evaluate(() => { location.hash = "#cows"; });
      await page.clock.runFor(1300);
      const [typed, far] = [cowCard(page).locator(".typed"), found(page).locator(".far")];
      await expect(typed, time).toHaveText("Search the forest");
      expect(await shownIn(page, ".find b")).toBe(0);
      const nature = await page.evaluate(() => (innerWidth < 900 ? {} : { yaw: -0.62, pitch: 0.7, share: [0.98, 0.88, -0.02] }));
      await windUntil(page, async () => !!(await look()).hunt);
      expect((await look()).hunt, "all of the forest is there to search, as at nature").toMatchObject({ out: nature, known: false, picked: false });
      await windUntil(page, async () => (await look()).hunt.known);
      await expect(typed).toHaveText("cow");
      expect((await look()).hunt, "the herds are on the map before one is picked").toMatchObject({ known: true, picked: false });
      await expect(far).toHaveText("1.8km · 21 min");
      await expect(cowCard(page).locator(".tally")).toHaveText("Example: 7 matches from Loughton station");
      await expect(cowCard(page).locator("p.visually-hidden"), "a screen reader has it too").toHaveText("Search for them in the app and it plots a walking route to where they were last reported. In this example the nearest are 1.8km from Loughton station, 21 min on foot. Others are 1.9km from there, 23 min on foot.");
      await expect(page.locator("#storyStatus"), "and nothing is announced").not.toContainText("1.8km");
      await page.clock.runFor(500);
      await expect.poll(() => shownIn(page, ".find:not(.other) .far")).toBe(1);
      await windUntil(page, async () => (await look()).hunt?.picked);
      await windUntil(page, async () => (await look()).along > 0);
      expect(await shownIn(page, ".find b"), "not found before it has been walked to").toBe(0);
      await windUntil(page, async () => (await look()).along === 1);
      await expect.poll(() => shownIn(page, ".find b")).toBe(1);
      expect(await stageOn(page), "there is time to see them").toBe("cows");
      if (time === "second") break;
      await scrollToBeat(page, "nature", 1500);
    }
  });

  test("the herd by the tagged tree comes first with its own way, its cows are told apart, and the card does not say that it was reported or is live", async ({ page }) => {
    await withForest(page);
    await herdsAre(page, [1912]);
    await scrollToBeat(page, "cows");
    await expect.poll(async () => (await rows(page)).slice(0, 2)).toEqual(madeNames(2).map((name) => `${name}: 1.8km · 21 min`));
    expect((await rows(page)).join(), "each has a name of her own, and none is a number").not.toMatch(/Cow \d/);
    expect(await page.evaluate(() => window.__forest.host.herdSign(1779).text), "as its sign on the map").toBe("1.8km · 21 min");
    await expect(cowCard(page).locator(".tally")).toHaveText("Example: 6 matches from Loughton station");
    await expect(cowCard(page).locator("p.visually-hidden")).toContainText("In this example the nearest are 1.8km from Loughton station, 21 min on foot.");
    expect(await cowCard(page).evaluate((el) => [...el.querySelectorAll("h2, .hunt, .visually-hidden > span")].map((part) => part.textContent).join(" "))).not.toMatch(/\blive\b|reported|right now|\bago\b/i);
  });

  test("the way to the cows is as long as the app says that it is", async ({ page }) => {
    const source = (file, name) => new RegExp(`function ${name}\\([\\s\\S]*?\\n}`).exec(fs.readFileSync(path.join(__dirname, "..", "..", "js", file), "utf8"))[0];
    const app = new Function(`${source("normalize.js", "formatDistance")}\n${source("inspector.js", "walkTimeStr")}\nreturn (m) => formatDistance(m) + " · " + walkTimeStr(m).replace(/~/g, "");`)();
    await withForest(page);
    for (const metres of [50, 940, 999.6, 1912, 3000, 5020, 12400]) {
      await scrollToBeat(page, "walks");
      await herdsAre(page, [metres]);
      await scrollToBeat(page, "cows");
      await expect(theirs(page).locator(".far")).toHaveText(app(metres));
      expect(await page.evaluate((metres) => window.__forest.host.herdSign(metres).text, metres), "and its sign on the map says the same").toBe(app(metres));
    }
  });

  const LIVE = (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [{ serialNo: 12, position: { coordinates: [0.0757, 51.6398] } }] }) });
  test("a herd that there is no way to is given no distance, in its row or on its sign", async ({ page }) => {
    await withForest(page, STAND_IN, LIVE);
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(1);
    await herdsAre(page, [null]);
    await scrollToBeat(page, "cows");
    await expect(theirs(page)).toHaveText(new RegExp(`^${herName(12)}\\s*Last reported near here$`));
    expect(await page.evaluate(() => window.__forest.host.herdSign(null).text)).toBe("");
  });
  test("before the forest has any herds the cows are only said to be there", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "cows");
    await expect.poll(() => rows(page)).toEqual(["English longhorns: Grazing in the forest"]);
    await expect(cowCard(page).locator(".tally")).toHaveText("1 match");
  });

  const collared = (n) => (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: Array.from({ length: n }, (_, i) => ({ serialNo: i + 1, position: { coordinates: [0.0757, 51.6398] } })) }) });
  /* the herd by the tagged tree is there whatever the collars say, and never stands for what they have or have not said of the others */
  for (const [what, cows, far, seen, made, says, first, sentence, real] of [
    ["with no answer from the collars", 0, [1912, 7080], [false, false], 1779, "Example: 7 matches from Loughton station", "1.8km · 21 min", "In this example the nearest are 1.8km from Loughton station, 21 min on foot. The longhorns’ own pasture is 1.9km from there, 23 min on foot.", "Cow pasture: 1.9km · 23 min"],
    ["with collars that are in no pasture", 3, [1912, 7080], [false, false], 1779, "Example: 7 matches from Loughton station", "1.8km · 21 min", "In this example the nearest are 1.8km from Loughton station, 21 min on foot. The longhorns’ own pasture is 1.9km from there, 23 min on foot.", "Cow pasture: 1.9km · 23 min"],
    ["with collars that there is a way to", 3, [[1912, 2100, 2200], 7080], [true, false], 1779, "Example: 8 matches from Loughton station", "1.8km · 21 min", "In this example the nearest are 1.8km from Loughton station, 21 min on foot. Others are 1.9km from there, 23 min on foot.", `${herName(1)}: 1.9km · 23 min`],
    ["with herds that have no way to them", 3, [null], [true], 1779, "Example: 8 matches from Loughton station", "1.8km · 21 min", "In this example the nearest are 1.8km from Loughton station, 21 min on foot.", `${herName(1)}: Last reported near here`],
    ["with no ways at all", 3, [null, null], [true, false], null, "Example: 8 matches", "Grazing in the forest", "", `${herName(1)}: Last reported near here`],
    ["with neither ways nor an answer", 0, [null, null], [false, false], null, "Example: 7 matches", "Grazing in the forest", "", "Cow pasture: Grazing in the forest"],
  ]) {
    test(`${what} the made-up herd comes first, and the last row is the nearest that is really there`, async ({ page }) => {
      await withForest(page, STAND_IN, cows ? collared(cows) : undefined);
      await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(cows);
      await herdsAre(page, far, seen, made);
      await scrollToBeat(page, "cows");
      await expect(cowCard(page).locator(".tally")).toHaveText(says);
      await expect.poll(() => rows(page)).toEqual([...madeNames(await room(page) - 1, [real.split(":")[0]]).map((name) => `${name}: ${first}`), real]);
      await expect(cowCard(page).locator("p.visually-hidden")).toHaveText(`Search for them in the app and it plots a walking route to where they were last reported.${sentence && ` ${sentence}`}`);
    });
  }

  test("the cows card counts the made-up cows and those that it knows the way to, all that were reported where it knows none, and the pastures while it is those that it has found", async ({ page }) => {
    await withForest(page, STAND_IN, collared(3));
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(3);
    const tally = cowCard(page).locator(".tally");
    for (const [far, seen, says, real] of [
      [[1912, 7080], [false, false], "Example: 7 matches from Loughton station", "Cow pasture: 1.9km · 23 min"],
      [[1912], [true], "Example: 6 matches from Loughton station", `${herName(1)}: 1.9km · 23 min`],
      [[null], [true], "Example: 8 matches from Loughton station", `${herName(1)}: Last reported near here`],
      [[[1990, 2100, 2200]], [true], "Example: 8 matches from Loughton station", `${herName(1)}: 2km · 24 min`],
    ]) {
      await scrollToBeat(page, "walks");
      await herdsAre(page, far, seen);
      await scrollToBeat(page, "cows");
      await expect(tally).toHaveText(says);
      await expect.poll(async () => (await rows(page)).at(-1)).toBe(real);
    }
  });

  test("the forest has the next station's look with the room that its own card leaves", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withForest(page);
    const looks = () => page.evaluate(() => { const { next, mix } = window.__forest.look; return { next, now: mix[0] }; });
    await scrollToStop(page, "leytonstone");
    await expect.poll(async () => (await looks()).next?.[0].train[1]).toBe("Woodford");
    const { next, now } = await looks();
    await scrollToStop(page, "woodford");
    await expect.poll(async () => (await looks()).now[0].train?.[1]).toBe("Woodford");
    expect(next[2], "not that of Leytonstone's card").not.toEqual(now[2]);
    await expect.poll(async () => (await looks()).now[2]).toEqual(next[2]);
  });

  test("a reader who comes to the cows with the movement stopped has the herd in view, found, at once", async ({ page }) => {
    await withMotion(page);
    await herdsAre(page, [1912, 7080]);
    await scrollToBeat(page, "nature");
    await page.getByRole("button", { name: "Pause" }).click();
    await scrollToBeat(page, "cows", 1500);
    expect(await page.evaluate(() => window.__forest.look.mix.slice(0, 2).findLast(([look]) => look.herd)[0])).toMatchObject(AT_HERD);
    await expect.poll(() => shownIn(page, ".find b")).toBe(1);
  });

  test("with reduced motion the cows are found from the start, and a screen reader has a sentence in place of the search", async ({ page }) => {
    await withForest(page);
    await herdsAre(page, [1912]);
    await scrollToBeat(page, "cows");
    await expect(cowCard(page).locator(".typed")).toHaveText("cow");
    expect(await page.evaluate(() => window.__forest.look.mix[0][0])).toMatchObject(AT_HERD);
    await expect.poll(() => shownIn(page, ".find b")).toBe(1);
    await expect(cowCard(page).locator(".hunt")).toHaveAttribute("aria-hidden", "true");
    await expect(cowCard(page)).toContainText("Search for them in the app and it plots a walking route to where they were last reported.");
    await expect(stop(page, "cows").getByRole("link", { name: "See the cows on the map" })).toHaveAttribute("href", "/nearby/cows/");
  });

  for (const [width, height] of [[320, 568], [390, 664], [390, 844], [844, 390], [820, 600], [1404, 749], [1710, 980]]) {
    test(`the cows' card stays as high at ${width}x${height} while they are searched for, with room for all of its words`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await herdsAre(page, [[1912, 1990, 2140], [7080, 7200]]);
      const high = [];
      const measure = async () => high.push(await cowCard(page).evaluate((card) => card.offsetHeight));
      await scrollToBeat(page, "nature");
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
      /* a cow stands on its edge all the while, above the title, and nothing cuts into her */
      const stands = cowCard(page).locator(".longhorn");
      await expect(cowCard(page).locator(".longhorns")).toBeHidden();
      const [cow, title] = [await box(stands), await box(cowCard(page).locator("h2"))];
      expect(cow.bottom).toBeLessThanOrEqual(title.top);
      expect(cow.top, "in view").toBeGreaterThanOrEqual(0);
      expect(await stands.evaluate((el) => { for (let e = el.parentElement; e; e = e.parentElement) if (!/visible/.test(getComputedStyle(e).overflowY) && e !== document.body && e !== document.documentElement && e.getBoundingClientRect().top > el.getBoundingClientRect().top + 1) return e.className; return ""; }), "nothing cuts her off").toBe("");
    });
  }

  test("the cows' card is a search as the app has it: a field with its clear mark, how many it finds, and a row for each cow, all as far as they are from one place, with an arrow the way it lies", async ({ page }) => {
    const LIVE_BOTH = (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [{ position: { coordinates: [0.0757, 51.6398] } }, { position: { coordinates: [0.0641, 51.6931] } }] }) });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await withForest(page, STAND_IN, LIVE_BOTH);
    await expect.poll(() => page.evaluate(() => window.__forest.ways?.length), "the made-up herd's and the two pastures'").toBe(3);
    await herdsAre(page, [1912, 7080]);
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(2);
    await scrollToStop(page, "cows");
    await pause(page);
    await page.clock.runFor(700);
    await expect.poll(() => shownIn(page, ".wipe")).toBe(0);
    expect(await shownIn(page, ".tally")).toBe(0);
    await windUntil(page, async () => (await page.evaluate(() => window.__forest.look.mix[0][0].hunt?.known)) === true);
    await page.clock.runFor(500);
    await expect(cowCard(page).locator(".tally")).toHaveText("Example: 7 matches from Loughton station");
    await expect.poll(() => shownIn(page, ".tally")).toBe(1);
    await expect.poll(() => shownIn(page, ".wipe")).toBe(1);
    await expect(found(page)).toHaveText(new RegExp(`^${madeNames(1, [herName({ latitude: 51.6398, longitude: 0.0757 })])[0]}\\s*1\\.8km · 21 min$`));
    await expect(theirs(page), "one with no number goes by where she is").toHaveText(new RegExp(`^${herName({ latitude: 51.6398, longitude: 0.0757 })}\\s*1\\.9km · 23 min$`));
    const turns = await cowCard(page).locator(".find:visible").evaluateAll((all) => all.map((el) => parseFloat(el.style.getPropertyValue("--turn"))));
    expect(turns.at(-1), "to the east").toBeGreaterThan(60);
    expect(turns.at(-1)).toBeLessThan(110);
    expect(Math.abs(turns[0]), "to the north").toBeLessThan(30);
    /* it is picked once the way to it is drawn */
    const edge = (row) => row.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(await edge(found(page))).toBe(await edge(other(page)));
    await page.clock.runFor(3500);
    await expect.poll(async () => (await edge(found(page))) !== (await edge(other(page)))).toBe(true);
  });

  test("the cows' card is its picture, its title, the search, what that finds and the way to the app, in that order, and nothing else", async ({ page }) => {
    await withForest(page);
    await herdsAre(page, [1912]);
    await scrollToBeat(page, "cows");
    const seen = await cowCard(page).evaluate((el) => [".longhorns", ".longhorn", "h2", ".ask", ".tally", ".find", "a"].map((name) => [name, el.querySelector(name).getBoundingClientRect()]).filter(([, at]) => at.height).sort((a, b) => a[1].top - b[1].top).map(([name]) => name));
    expect(seen.slice(1)).toEqual(["h2", ".ask", ".tally", ".find", "a"]);
    expect(seen[0]).toMatch(/longhorn/);
    const words = await cowCard(page).evaluate((el) => el.innerText.replace(/\s+/g, " "));
    expect(words).not.toMatch(/Positions|saved|collars/);
  });
  test("the last row there is room for is the nearest cow that was reported, by the app's name for her and as far as her herd's sign says, after two of the made-up ones on a phone and on a low screen and three elsewhere", async ({ page }) => {
    const HERD = (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [7, null, 12, 31, 44].map((serialNo, i) => ({ serialNo, position: { coordinates: [0.0757 + i / 1e4, 51.6398] } })) }) });
    await withForest(page, STAND_IN, HERD);
    await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(5);
    const { width } = page.viewportSize();
    await page.setViewportSize({ width, height: 844 });
    /* by the numbers of their collars, and one of them has none. The herds are in the order of their nearest */
    const come = (nearest, next) => page.evaluate(([nearest, next]) => {
      const way = { from: "Loughton station", start: [0.0555, 51.6413], at: [0.0757, 51.6398], seen: true };
      const cow = (serial, metres) => ({ serial, metres, at: way.at });
      const [own] = window.__forest.herds;
      window.__forest.herds = [own, { ...way, metres: 1912, cows: [cow(nearest, 1912), cow(7, 2140)] }, { ...way, metres: 1990, cows: [cow(next, 1990), cow(44, 7080), cow(31, 7200)] }];
    }, [nearest, next]);
    await herdsAre(page, []);
    await come(12, 2);
    await scrollToBeat(page, "cows");
    /* none of them takes the name of a cow that was reported */
    const made = madeNames(3, [12, 7, 2, 44, 31].map((serial) => herName(serial))).map((name) => `${name}: 1.8km · 21 min`);
    await expect.poll(() => rows(page)).toEqual([...made.slice(0, width < 640 ? 2 : 3), `${herName(12)}: 1.9km · 23 min`]);
    expect(await page.evaluate(() => window.__forest.host.herdSign(window.__forest.herds[1].metres).text)).toBe("1.9km · 23 min");
    await expect(cowCard(page).locator(".tally")).toHaveText("Example: 10 matches from Loughton station");
    await page.setViewportSize({ width, height: 664 });
    await expect.poll(() => rows(page)).toEqual([...made.slice(0, 2), `${herName(12)}: 1.9km · 23 min`]);
    await scrollToBeat(page, "walks");
    await come(2, 12);
    await scrollToBeat(page, "cows");
    await expect.poll(async () => (await rows(page)).at(-1), "one with no number").toBe(`${herName({ latitude: 51.6398, longitude: 0.0758 })}: 1.9km · 23 min`);
  });

  test("with nothing that is really there to show, every row is one of the made-up cows", async ({ page }) => {
    await withForest(page);
    await herdsAre(page, []);
    await scrollToBeat(page, "cows");
    await expect.poll(() => rows(page)).toEqual(madeNames(await room(page)).map((name) => `${name}: 1.8km · 21 min`));
    await expect(cowCard(page).locator(".tally")).toHaveText("Example: 5 matches from Loughton station");
  });

  test("the cows' card is as high as what it has where the herds are there from the first: no room is left for a row that a small screen does not show", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const way = { from: "Loughton station", start: [0.0555, 51.6413], seen: true };
    const herd = (at, metres, serials) => ({ ...way, at, metres, cows: serials.map((serial) => ({ serial, metres, at })) });
    await withForest(page, STAND_IN.replace("herds: [],", `herds: ${JSON.stringify([herd(MADE, 1779, [0, 1, 2, 3, 4].map((n) => `made-${n}`)), herd(PLACES[0], 1912, [1])])},`), collared(5));
    /* by its own address, so that nothing measures the card again on the way there */
    await page.evaluate(() => { location.hash = "#cows"; });
    await page.reload();
    await expect(page.locator(".story")).toHaveClass(/\bis-live\b/);
    await expectOn(page, "cows");
    await expect.poll(async () => (await rows(page)).length).toBe(3);
    await cardRests(page);
    expect((await box(cowCard(page).locator("h2"))).top - (await box(page.locator(".turn-tabs.line"))).bottom).toBeLessThan(32);
  });

  /* all that a row can have to say, for the cow with the longest name */
  for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
    test(`each row of the cows' card at ${width}x${height} has its name and its words on one line, with nothing cut off, in wider fonts too`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const longest = Array.from({ length: 200 }, (_, i) => i + 1).reduce((a, b) => (herName(b).length > herName(a).length ? b : a));
      await withForest(page, STAND_IN, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [{ serialNo: longest, position: { coordinates: [0.0757, 51.6398] } }] }) }));
      await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(1);
      for (const [far, seen, made, says] of [[[1912], [true], 1779, `${herName(longest)}: 1.9km · 23 min`], [[1912, 7080], [false, false], 1779, "Cow pasture: 1.9km · 23 min"], [[7080], [true], 1779, `${herName(longest)}: 7.1km · 1h 25min`], [[null], [true], 1779, `${herName(longest)}: Last reported near here`], [[null], [false], null, "Cow pasture: Grazing in the forest"]]) {
        await scrollToBeat(page, "walks");
        await herdsAre(page, far, seen, made);
        await page.evaluate((serial) => window.__forest.herds.slice(1).forEach(({ cows }) => cows.forEach((cow) => { cow.serial = serial; })), longest);
        await scrollToBeat(page, "cows");
        await expect.poll(async () => (await rows(page)).at(-1)).toBe(says);
        for (const wide of [false, true]) {
          await widen(cowCard(page).locator(".finds"), wide ? 0.08 : 0);
          const what = `${says}${wide ? ", 8% wider" : ""}`;
          const lines = await cowCard(page).locator(".find:visible").evaluateAll((all) => all.map((el) => {
            const [name, words] = [...el.querySelectorAll("strong, .far")].map((part) => { const range = document.createRange(); range.selectNodeContents(part); return range.getBoundingClientRect(); });
            const [row, way] = [el.getBoundingClientRect(), el.querySelector(".way").getBoundingClientRect()];
            const end = way.width ? way.left : row.right;
            return { high: row.height, one: name.height < 30 && words.height < 30, clear: name.right <= words.left && words.right <= end, inside: name.left >= row.left && way.right <= row.right };
          }));
          expect(new Set(lines.map(({ high }) => high)).size, what).toBe(1);
          for (const { one, clear, inside } of lines) expect({ one, clear, inside }, what).toEqual({ one: true, clear: true, inside: true });
        }
      }
    });
  }

  for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
    test(`the count over the rows says at ${width}x${height} that it is an example, on one line with where it is measured from, in wider fonts too`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      /* three figures, which is more than there are cows in the forest */
      await withForest(page, STAND_IN, collared(120));
      await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(120);
      await herdsAre(page, [Array.from({ length: 120 }, () => 1912)]);
      await scrollToBeat(page, "cows");
      const tally = cowCard(page).locator(".tally");
      await expect(tally).toHaveText("Example: 125 matches from Loughton station");
      for (const wide of [false, true]) {
        if (wide) await widen(tally);
        const [count, from] = await tally.evaluate((el) => [...el.children].map((part) => { const { top, bottom, left, right } = part.getBoundingClientRect(); return { top, bottom, left, right }; }));
        const line = await box(tally);
        expect(line.bottom - line.top, `one line${wide ? " with words 8% wider" : ""}`).toBeLessThan(26);
        expect(count.right, "with room between them").toBeLessThan(from.left);
        expect(from.right).toBeLessThanOrEqual(line.right + 0.5);
      }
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

  test("Scroll to explore is as high as the button beside it", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    const [cue, play] = [await box(page.locator(".cue")), await box(openingPlay(page))];
    expect([cue.top, cue.bottom]).toEqual([play.top, play.bottom]);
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
      expect(await stageOn(page)).toBe("tag");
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
    /* how far the picture on the card's edge comes down over the tabs, whose head is lower where the words are fewer */
    const over = () => page.evaluate(() => document.querySelector('.stop[data-stop="nature"] .stand').getBoundingClientRect().bottom - document.querySelector(".stop-turns.here .turn-tabs").getBoundingClientRect().top);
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
    /* The head of the card, with its tabs, goes over to where it is with these words. A press on a tab that still moves is tried again, and scrolls the page for that */
    await page.locator(".stop-turns.here .turn-tabs").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await tab(page, "nature").click();
    await half();
    const back = await at();
    expect([back[1] < -40, back[2] > 40], "and back").toEqual([true, true]);
    expect(await box(card(page, "nature"))).toMatchObject({ top: expect.closeTo(top, 0) });
    expect(left).toBeGreaterThanOrEqual(0);
  });

  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1710, 900]]) {
    test(`at ${width}x${height} words that go out and come in are not seen beside the card, and the page does not go sideways`, async ({ page }) => {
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
        expect(await page.evaluate((box) => [...document.querySelectorAll(`${box}, ${box} .stop, ${box} .stop-card > :not(.sights, .lead, .visually-hidden), ${box} > .walk-way`)].filter((el) => getComputedStyle(el).clipPath !== "none" || el.style.clipPath).length, box), "nothing is cut once they stand").toBe(0);
      };
      await scrollToBeat(page, "nature");
      await pause(page);
      await page.clock.runFor(1500);
      for (const name of ["food", "nature"]) {
        await tab(page, name).click();
        for (const ms of [70, 140, 210]) expect(await beside(".turns-card", ms), `${name}, ${ms} ms`).toEqual(cut);
        await rests(".turns-card");
      }
    });
  }

  /* Safari alone paints a card that clips its sides no further up than its own shadow goes, and cuts the picture off there. This suite runs in
     Chromium, which does not, so here it is held that nothing round the picture clips at all */
  test("nothing round the picture that stands on a shared card can cut it off", async ({ page }) => {
    await withForest(page);
    for (const name of Object.keys(TABS)) {
      await scrollToStop(page, name);
      /* it is the first thing there is to be seen on its card (the cows' photograph is there only without the forest). Leytonstone's has none, and is as open round its words */
      expect(await stop(page, name).locator(".stop-card").evaluate((card) => [...card.children].find((el) => el.getClientRects().length).matches(".stand")), name).toBe(name !== "leytonstone");
      expect(await stop(page, name).locator(".stop-card").evaluate((card) => {
        const picture = [...card.children].find((el) => el.getClientRects().length);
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
    /* the journey does not go on while the card slides in, however busy the machine is */
    await pause(page);
    await page.clock.runFor(1500);
    const ponds = stop(page, "nature").getByRole("button", { name: /ponds and streams/ });
    await cardRests(page);
    await ponds.click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(20000);
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    expect(await lastLit(page)).toBe("ponds_streams");
    await startTurns(page).click();
    await expect(stopTurns(page)).toBeVisible();
    await page.mouse.move(1, 1);
    await windUntil(page, async () => await stageOn(page) === "food");
    await page.clock.runFor(1500);
    await scrollToBeat(page, "start", 1500);
    await scrollToBeat(page, "nature", 1500);
    await cardRests(page);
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
    /* by themselves: nobody has pressed anything */
    await windUntil(page, async () => await stageOn(page) !== "nature");
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    const { top: lower } = await box(card(page, "food"));
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(left + 70 + i * 4, lower + 66);
      await page.clock.runFor(3000);
    }
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    /* one that is left lying there counts for four seconds more */
    await windUntil(page, async () => await stageOn(page) !== "food");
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

  test("the forest begins without London, which the train stop alone asks for, and a reader who has stopped what moves has the train wait there with it until they let it go on", async ({ page }) => {
    await withMotion(page);
    expect(await page.evaluate(() => window.__forest.host.london)).toBe(false);
    await scrollToBeat(page, "nature", 2500);
    await stopTurns(page).click();
    const asks = {};
    for (const name of STOPS.filter((name) => !["start", "food", "history"].includes(name))) {
      await scrollToBeat(page, name, 2500);
      asks[name] = !!(await lookedAt(page)).london;
    }
    expect(Object.keys(asks).filter((name) => asks[name])).toEqual(["train"]);
    const far = () => page.evaluate(() => window.__forest.look.mix[0][1]);
    await scrollToBeat(page, "train", 2500);
    await page.clock.runFor(20000);
    const half = await page.evaluate(() => window.__forest.look.mix[0][0].london);
    expect(half).toBeGreaterThan(0.1);
    expect(await far(), "the train is half out from behind London").toBe(half);
    await startTurns(page).click();
    await page.clock.runFor(6000);
    expect(await far(), "and goes on from there").toBeGreaterThan(half + 0.2);
  });

  test("the train comes to Leytonstone, and the tag is typed in, filled in and paid for, by themselves", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "train");
    const station = stop(page, "train").locator(".next-stop strong");
    await expect(station).toHaveText("Leytonstone");
    /* the Underground's sign is in line with the name, and over the name of the same station on the line, and says nothing to a screen reader */
    const sign = stop(page, "train").locator(".next-stop img");
    await expect(sign).toHaveAttribute("alt", "");
    await expect.poll(() => sign.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    const [at, name] = [await box(sign), await box(station)];
    expect(Math.round(at.right - at.left)).toBe(24);
    expect(await sign.evaluate((img) => /** @type {HTMLImageElement} */ (img).currentSrc)).toContain("roundel.svg");
    expect(Math.abs((at.top + at.bottom - name.top - name.bottom) / 2)).toBeLessThan(4);
    const signed = () => stop(page, "train").locator(".rail-line li").evaluateAll((all) => all.filter((li) => getComputedStyle(li.querySelector("i")).backgroundImage.includes("roundel.svg")).map((li) => li.dataset.station));
    await expect.poll(signed, "the first of them is marked as well").toEqual(["Leytonstone"]);
    await page.clock.runFor(9500);
    await expect(station, "where it stops").toHaveText("Leytonstone");
    const tag = stop(page, "tag");
    await expect(tag.locator(".typed")).toHaveText("Tag number");
    await scrollToStop(page, "tag");
    await expect(tag.locator(".said")).toHaveCSS("opacity", "0");
    await page.clock.runFor(5000);
    await expect(tag.locator(".typed")).toHaveText(TAG);
    await expect(tag.locator("dd").first()).toHaveCSS("opacity", "1");
    await expect(tag.locator(".said")).toHaveText("Verified. 1 coin for you");
  });

  for (const [width, height] of [[390, 664], [1404, 749]]) {
    test(`a reader who has the tagged tree's record before them as the forest comes keeps it whole, and sees it typed in when they come again, at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const come = await withForestHeld(page);
      const tag = stop(page, "tag");
      await scrollToBeat(page, "tag");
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
      await expectOn(page, "tag");
      await expect.poll(() => lookedAt(page), { timeout: 15000 }).toMatchObject({ tagged: true });
      expect(await page.evaluate(() => [...window.__read])).toEqual([`${TAG}, 1`]);
      await expect(tag.locator(".said"), "its check is made all the same").toHaveText("Verified. 1 coin for you", { timeout: 15000 });
      await expect(scoreOf(page)).toHaveText("1");
      expect(await page.evaluate(() => [...window.__read])).toEqual([`${TAG}, 1`]);
      await scrollToBeat(page, "cows");
      await scrollToBeat(page, "tag");
      await expect(tag.locator(".typed")).toHaveText("Tag number");
      await expect(tag.locator(".typed")).toHaveText(TAG, { timeout: 15000 });
    });
  }

  /* the tagged tree, with two figures of its number typed in, on a clock that stands */
  const HALF = TAG.slice(0, 2);
  async function withHalfTheNumber(page) {
    await withMotion(page);
    await pause(page);
    await scrollToBeat(page, "tag", 100);
    const typed = stop(page, "tag").locator(".typed");
    await windUntil(page, async () => await typed.textContent() === HALF, 60);
  }

  test("a reader who goes back up while the number is typed in is not left with half of it, and the card is empty when it comes up again", async ({ page }) => {
    await withHalfTheNumber(page);
    const typed = stop(page, "tag").locator(".typed");
    /* far enough for the cows to be on again, with the tree's card still going down the screen */
    await scrollNear(page, "tag", 0.75);
    await page.clock.runFor(50);
    await expectOn(page, "cows");
    await expect(typed).toBeInViewport();
    await expect(typed).toHaveText(TAG);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you");
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    await scrollToBeat(page, "cows", 1500);
    await scrollToBeat(page, "tag", 200);
    await expect(typed, "it is still to be typed in").toHaveText("Tag number");
    await page.clock.runFor(5000);
    await expect(typed).toHaveText(TAG);
  });

  test("on paper the tagged tree's number is whole beside its record, while it is typed in and once the reader has gone on", async ({ page }) => {
    await withHalfTheNumber(page);
    const number = stop(page, "tag").locator(".ask > span:visible");
    await expect(number).toHaveText(HALF);
    await page.emulateMedia({ media: "print" });
    await expect(number).toHaveText(TAG);
    await expect(stop(page, "tag").locator(".ask > i"), "nor the cursor").toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await expect(number).toHaveText(HALF);
    await scrollToBeat(page, "cows", 500);
    await page.emulateMedia({ media: "print" });
    await expect(number).toHaveText(TAG);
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
    await page.clock.runFor(5000);
    await expect(tag.locator(".said")).toHaveCSS("opacity", "1");
    await expect.poll(bars).toEqual([0, 0, 0, 0, 0]);
    expect(await high()).toBe(before);
  });

  test("the score stays from the first coin until the veteran trees are over, and is gone after them", async ({ page }) => {
    await withMotion(page, STAND_IN.replace("tag: () => null", "tag: () => ({ at: [120, 120], wide: 40 })"));
    await scrollToStop(page, "tag");
    await expect(scoreOf(page)).toHaveText("1", { timeout: 30000 });
    for (const [name, there] of [["tag", true], ["cows", true], ["walks", true], ["trees", true], ["filters", false], ["food", false], ["trees", true]]) {
      await scrollToStop(page, name);
      await (there ? expect(scoreOf(page), name).toBeVisible() : expect(scoreOf(page), name).toBeHidden());
    }
  });

  test("the coin of the tagged tree flies into the score, once", async ({ page }) => {
    await withMotion(page, STAND_IN.replace("tag: () => null", "tag: () => ({ at: [120, 120], wide: 40 })"));
    await scrollToStop(page, "tag");
    await expect(page.locator(".story-purse .mover")).toHaveCount(1, { timeout: 15000 });
    await expect(scoreOf(page)).toHaveText("0");
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you", { timeout: 15000 });
    await expect(scoreOf(page)).toHaveText("1");
    await scrollToStop(page, "food");
    await scrollToStop(page, "tag");
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you", { timeout: 15000 });
    await expect(scoreOf(page)).toHaveText("1");
  });

  /* on the way from the herd to the tagged tree, on a clock that stands */
  async function onTheWay(page, far = 0.2) {
    await atTheTree(page, STAND_IN.replace("tag: () => null", "tag: () => ({ at: [120, 120], wide: 40 })"));
    await windUntil(page, async () => { const { way } = await seenAtTag(page); return way > far && way < 1; }, 50);
  }
  for (const [how, leaves, back, far] of [
    ["with Previous", (page) => previousStop(page).click(), (page) => page.evaluate(() => { location.hash = "#tag"; })],
    ["with Previous just", (page) => previousStop(page).click(), (page) => page.evaluate(() => { location.hash = "#tag"; }), 0.75],
    ["with Next", (page) => pilot(page).getByRole("button", { name: "Next stop" }).click(), (page) => scrollToBeat(page, "tag", 200)],
    ["by scrolling", (page) => scrollToBeat(page, "walks", 50), (page) => scrollToBeat(page, "tag", 200)],
  ]) test(`a reader who leaves the tagged tree ${how} before the camera has come to it is paid nothing for it, and sees it looked up and paid when they come back`, async ({ page }) => {
    await onTheWay(page, far);
    await leaves(page);
    await windUntil(page, async () => await stageOn(page) !== "tag", 50);
    await expect(stop(page, "tag").locator(".typed"), "nobody is left with half of its record").toHaveText(new RegExp(`^(${TAG}|Tag number)$`));
    await expect(scoreOf(page)).toBeHidden();
    await page.clock.runFor(2500);
    await back(page);
    await page.clock.runFor(200);
    await expect(stop(page, "tag").locator(".typed")).toHaveText("Tag number");
    await expect(scoreOf(page)).not.toHaveText("1");
    await windUntil(page, async () => (await page.locator(".story-purse .cheer").count()) > 0);
    /* the coin flies by the browser's own clock */
    await page.clock.resume();
    await expect(scoreOf(page)).toHaveText("1", { timeout: 15000 });
  });
  test("a reader who stops the movement on the way to the tagged tree has its whole record at once, and is paid when the camera has come to it", async ({ page }) => {
    await onTheWay(page);
    await stopTurns(page).click();
    await page.clock.runFor(50);
    await expect(stop(page, "tag").locator(".typed")).toHaveText(TAG);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you");
    await expect(scoreOf(page)).toBeHidden();
    await windUntil(page, async () => (await scoreOf(page).textContent()) === "1");
    await expect(scoreOf(page)).toBeVisible();
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
  });

  test("with reduced motion the score has the right number at once, and no coin flies", async ({ page }) => {
    await withForest(page, STAND_IN);
    await scrollToStop(page, "tag");
    await expect(scoreOf(page)).toHaveText("1");
    await expect(scoreOf(page)).toBeVisible();
    expect(await page.evaluate(() => [document.querySelector(".story-purse").childElementCount, document.querySelector(".score").getAnimations().length])).toEqual([0, 0]);
  });

  for (const [width, height] of [[320, 640], [390, 664], [1404, 749], [1710, 980]]) {
    test(`at ${width}x${height} the score is beside the journey's buttons, whole on the screen and over nothing of the card`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page, STAND_IN);
      for (const name of ["tag", "trees"]) {
        await scrollToStop(page, name);
        await expect(scoreOf(page)).toBeVisible();
        const [score, buttons, its] = await Promise.all([box(scoreOf(page)), box(pilot(page)), box(card(page, name))]);
        const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(score.left).toBeGreaterThanOrEqual(0);
        expect([score.top >= 0, score.bottom <= height, apart(score, buttons), apart(score, its)], name).toEqual([true, true, true, true]);
      }
    });
  }

  test("a reader who goes on to the map while the coin is in the air has it in the card as they come back", async ({ page }) => {
    await withMotion(page, STAND_IN.replace("tag: () => null", "tag: () => ({ at: [120, 120], wide: 40 })"));
    await scrollToBeat(page, "tag");
    await pause(page);
    await windUntil(page, async () => (await page.locator(".story-purse > *").count()) > 0, 200);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verify it");
    /* no page comes, so this one stays, and is shown again as the browser does it with one that it has kept */
    await page.route(/\/(nearby|places)\//, (route) => route.fulfill({ status: 204, body: "" }));
    await stop(page, "tag").locator(".cta-btn").click();
    await expect(page.locator(".story")).toHaveClass(/\bis-leaving\b/);
    await page.clock.runFor(1000);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await expect(page.locator(".story")).not.toHaveClass(/\bis-leaving\b/);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you");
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
    // the train is half out from behind London
    await expect(stop(page, "train").locator(".next-stop strong")).toHaveText("Leytonstone");
    await scrollToStop(page, "tag");
    expect(await lookedAt(page)).toMatchObject({ tagged: true });
    await expect(stop(page, "tag").locator(".typed")).toHaveText(TAG);
    await expect(stop(page, "tag").locator(".said")).toHaveText("Verified. 1 coin for you");
    await expect(page.locator(".story-coin")).toHaveCount(0);
    await scrollToStop(page, "walks");
    await page.clock.runFor(20000);
    expect(await inMiddle(page)).toBe(0);
    expect(await stageOn(page)).toBe("walks");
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
  async function beforeScript(page, address = "/") {
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: STAND_IN }));
    await page.route("**/api/cows**", (route) => route.abort());
    const come = await holdBack(page, "**/assets/home/story.js");
    await page.goto(address, { waitUntil: "commit" });
    await page.locator("#signupForm").waitFor({ state: "attached" });
    return come;
  }
  test("until the story's script has come the cards that share a screen show the first of their stops, and the walks all five", async ({ page }) => {
    const come = await beforeScript(page);
    await page.locator("#nature").evaluate((el) => el.scrollIntoView());
    await expect(stop(page, "nature").locator("h2")).toBeInViewport({ ratio: 1 });
    await expect.poll(() => reach(page, "nature"), "its button can be pressed").toBe(true);
    const seen = (what) => page.locator(what).evaluateAll((all) => all.map((el) => Number(getComputedStyle(el).opacity)));
    expect(await seen(".turns-card > .stop")).toEqual([1, 0, 0, 1, 0, 0]);
    expect(await seen('[data-stop="walks"] .walk-ways > *')).toEqual([1, 1, 1, 1, 1]);
    come();
    await expect(tab(page, "nature")).toHaveAttribute("aria-pressed", "true");
    await expect(stop(page, "nature")).toHaveCSS("opacity", "1");
  });

  /* once two looks at it, a moment apart, have the same */
  const stood = async (page) => {
    let was = null;
    await expect.poll(async () => {
      const [last, now] = [was, await page.evaluate(() => scrollY)];
      was = now;
      return last === now;
    }, { intervals: [250] }).toBe(true);
    return was;
  };
  for (const [address, what, jumps, scrolls] of [
    ["#history", "scrolled on", false, 2400],
    ["#history", "gone back to the top", true, -5000],
    ["#faq-tags", "scrolled on", false, 2400],
    ["#history", "only pressed the page", true, 0],
  ]) {
    test(`a reader who opened the page at ${address} and has ${what} before the story's script has come is ${scrolls ? "left where they are" : "taken to that stop"}`, async ({ page }) => {
      const come = await beforeScript(page, `/${address}`);
      /* some browsers go to the place themselves by then, and Chromium only once the page is whole */
      if (jumps) await page.locator(address).evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
      const from = await stood(page);
      await page.mouse.click(4, 300);
      if (scrolls) {
        await page.mouse.wheel(0, scrolls);
        await expect.poll(() => page.evaluate(() => scrollY)).not.toBe(from);
      }
      const at = await stood(page);
      come();
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
      if (scrolls) {
        await expect.poll(() => new URL(page.url()).hash, "the address has the stop that is there").not.toBe(address);
        expect(Math.abs(await stood(page) - at), "where they were").toBeLessThan(4);
      } else {
        await expect(tab(page, "history")).toHaveAttribute("aria-pressed", "true");
        await expectOn(page, "history");
      }
    });
  }

  test("the keyboard stays on Scroll to explore as the story's script comes, and goes on from there to Play", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const come = await beforeScript(page);
    const cue = page.getByRole("link", { name: "Scroll to explore" });
    await cue.focus();
    come();
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    await expect(cue).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeFocused();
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
    /* all five walks are whole, each part with its height and under the one before: the way there, the stops with what is told of them, and the trees */
    const parts = [];
    for (const n of SHOWN) {
      const [panel, walk] = [walkPanel(page, n), WALKS[n]];
      const tells = walk.stops.filter((s, i) => !i || s[2] !== walk.stops[0][2]).flatMap((s) => (s[3]?.tells ? [s[3].tells] : []));
      const trees = n === VETERANS ? [] : walk.trees.map(([, , kind, tag]) => `${kind}, tag ${tag}`);
      for (const [what, words] of [[".walk-named h3", [walk.name]], [".walk-from", null], [".stop-name", stopsOf(walk)], [".tells", tells], [".trees-say", null], [".coin-trees li", trees]].slice(0, n === VETERANS ? 2 : 6)) {
        if (words) await expect(panel.locator(what), `${walk.name}: ${what}`).toContainText(words);
        const sizes = await panel.locator(what).evaluateAll((all) => all.map((el) => { const { width, height } = el.getBoundingClientRect(); return [width, height]; }));
        expect(sizes.filter(([width, height]) => width < 20 || height < 12), `${walk.name}: ${what} is there to be read`).toEqual([]);
      }
      const { width, height } = await panel.locator(".walk-list").evaluate((el) => el.getBoundingClientRect().toJSON());
      expect(width > 200 && height > (n === VETERANS ? 12 : 60), `${walk.name}: the list is not cut to a point`).toBe(true);
      if (n === VETERANS) expect(await panel.locator("ol, .coin-trees").count(), "its trees are at the next stop").toBe(0);
      for (const what of [".walk-named", ".walk-from", "ol", ".trees-say", ".coin-trees"]) if (await panel.locator(what).count()) parts.push([`${walk.name}: ${what}`, await box(panel.locator(what))]);
    }
    /* the number of each stop is light on the disc of its walk's colour, each as the sum of its red, green and blue */
    const discs = await page.locator(".walk-list ol li").evaluateAll((all) => all.map((li) => { const { color, backgroundColor } = getComputedStyle(li, "::before"); return [color, backgroundColor].map((c) => c.match(/[\d.]+/g).slice(0, 3).reduce((sum, n) => sum + Number(n), 0)); }));
    expect(discs.length).toBe(SHOWN.reduce((all, n) => all + stopsOf(WALKS[n]).length, 0));
    for (const [number, disc] of discs) expect(number - disc).toBeGreaterThan(250);
    for (let i = 1; i < parts.length; i++) expect(parts[i][1].top, parts[i][0]).toBeGreaterThanOrEqual(parts[i - 1][1].bottom - 1);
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
    for (const words of [".hero-sub", ".longhorns"]) {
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
    await cardRests(page);
    await page.route("**/nearby/cows/", (route) => route.fulfill({ status: 204, body: "" }));
    await stop(page, "cows").getByRole("link", { name: "See the cows on the map" }).click();
    await expect(page.locator(".story")).toHaveClass(/\bis-leaving\b/);
    await page.clock.runFor(3000);
    await expect(page.locator(".story-stops")).toHaveCSS("opacity", "0");
    await page.clock.runFor(5000);
    await expect(page.locator(".story-stops")).toHaveCSS("opacity", "1");
    /* the camera was on its way there with the train, and goes on with that */
    await windUntil(page, async () => !!(await lookedAt(page))?.herd);
    expect(await stageOn(page)).toBe("cows");
    await scrollToBeat(page, "walks", 2500);
    /* one of the walks on the rail, by itself */
    await expect.poll(() => lookedAt(page)).toMatchObject({ walk: expect.any(Number) });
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
      for (const [role, name] of [["textbox", "Email address"], ["button", "Join the waiting list"], ["checkbox", "I’d also like to receive weekly ledger updates about the forest"]]) {
        await page.keyboard.press("Tab");
        await expect(page.locator("#signup").getByRole(/** @type {any} */ (role), { name })).toBeFocused();
        await expectOn(page, "news");
        await expect(page.getByRole("heading", { name: "Join the beta waiting list" })).toBeInViewport({ ratio: 1 });
        await expect(page.getByLabel("Email address")).toBeInViewport({ ratio: 1 });
      }
    });
  }

  for (const [width, height] of [[390, 664], [844, 390], [1404, 749]]) {
    test(`Back from a town comes to the stop that the reader left at ${width}x${height}, though the page is loaded anew`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width, height });
      await emptyApp(page);
      await page.clock.install();
      await withForest(page);
      /* The journey goes on by itself, and on a slow machine it had left the stop before its button was pressed. No time goes by for it while the test looks and presses */
      const hold = async () => {
        await pause(page);
        await page.clock.runFor(600);
      };
      for (const [name, town] of [["woodford", "Woodford"], ["cows", "Loughton"], ["filters", "Loughton"]]) {
        if (name !== "filters") await scrollToBeat(page, name);
        else {
          await scrollToBeat(page, name);
          /* a mouse is still where it pressed the other button, and this one would be on its way up under it */
          await page.mouse.move(0, 0);
          await stop(page, name).getByRole("combobox").selectOption("Loughton");
        }
        await hold();
        await expectOn(page, name);
        /* The button is pressed once the words stand: one that is still coming in is not there to be pressed, and the test's own mouse would scroll
           the page to look for it */
        await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.id === "slide").length), "the words stand").toBe(0);
        await stop(page, name).getByRole("link", { name: `Go into ${town}` }).click();
        await page.clock.resume();
        await expect(page).toHaveURL(new RegExp(`/places/${town.toLowerCase()}/$`));
        await page.goBack();
        await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
        await hold();
        expect(await page.evaluate(() => window.__forest.looks), "the page has been loaded anew").toBeLessThan(200);
        await expectOn(page, name);
        if (name !== "woodford") {
          await page.clock.resume();
          continue;
        }
        /* all of the card is there to be read */
        for (const what of ["h2", ".lead", ".facts", ...(height < 600 ? [] : ["[data-sight] >> nth=0", "[data-sight] >> nth=1"]), ".go", ".more"]) await expect(stop(page, name).locator(what), what).toBeInViewport({ ratio: 1 });
        await expect(tab(page, name)).toBeInViewport({ ratio: 1 });
        await expect(stop(page, name)).toHaveCSS("opacity", "1");
        await page.clock.resume();
      }
    });
  }

  /* ---------- the address says where the reader is ---------- */
  const addressOf = (name) => (name === "start" ? "" : `#${{ news: "signup", cows: "loughton" }[name] || name}`);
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
      if (name === "cows") await scrollToTown(page, true);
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
    await scrollToBeat(page, "woodford");
    await expectOn(page, "woodford");
    await tab(page, "cows").evaluate((el) => el.click());
    await expect.poll(() => hashOf(page)).toBe("#loughton");
    await expect.poll(() => lookedAt(page), "the train is on its way").toHaveProperty("ride");
    await page.reload();
    await covered(page);
    await expectOn(page, "cows");
    await expect.poll(() => trainAt(page)).toBe("Loughton");
    await expect(tab(page, "cows")).toHaveAttribute("aria-pressed", "true");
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

  /* opened at a stop, with movement, before the forest has come. `come` lets it */
  async function openedEarly(page, name, reducedMotion = "no-preference", script = STAND_IN, stands = false) {
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(() => { window.__homeForest3dForce = true; });
    if (reducedMotion !== "reduce") await page.clock.install();
    /* the page's time stands from its very beginning, however long this machine takes to open it */
    if (stands) await page.clock.pauseAt(Date.now() + 1000);
    const come = await holdBack(page, "**/assets/home/forest-3d.js", (route) => route.fulfill({ contentType: "text/javascript", body: script }));
    await page.route("**/api/cows**", (route) => route.abort());
    await page.goto(`/#${name}`, { waitUntil: "domcontentloaded" });
    await expectOn(page, name);
    return come;
  }
  const recordAt = (page) => stop(page, "tag").evaluate((el) => ({ typed: el.querySelector(".typed").textContent, whole: getComputedStyle(el.querySelector(".lookup dd")).opacity === "1", says: el.querySelector(".said").textContent }));

  test("a page that is opened at the tagged tree has an empty search until the forest is there, and then the number is typed in and the camera goes to it", async ({ page }) => {
    const come = await openedEarly(page, "tag");
    const empty = { typed: "Tag number", whole: false, says: "Verify it" };
    await expect.poll(() => recordAt(page), "before the forest").toEqual(empty);
    come();
    await covered(page);
    await pause(page);
    expect(await recordAt(page), "as the forest comes").toEqual(empty);
    await windUntil(page, async () => (await recordAt(page)).typed === TAG);
    expect((await recordAt(page)).whole, "its record waits for the camera").toBe(false);
    await windUntil(page, async () => (await recordAt(page)).says === "Verified. 1 coin for you");
    expect(await lookedAt(page), "the camera is at the tree by then").toMatchObject({ tagged: true });
    /* the clock stands, but its last words fade in in their own time */
    await expect.poll(async () => (await recordAt(page)).whole).toBe(true);
  });

  test("a page that is opened at the tagged tree has the whole record where the forest is more than six seconds late or does not come, with its check still to be made and nothing paid", async ({ page }) => {
    const whole = { typed: TAG, whole: true, says: "Verify it" };
    await openedEarly(page, "tag", "no-preference", STAND_IN, true);
    await page.clock.runFor(5000);
    expect((await recordAt(page)).whole).toBe(false);
    await page.clock.runFor(1500);
    await expect.poll(() => recordAt(page), "late").toEqual(whole);
    expect((await drawnCheck(stop(page, "tag").locator(".check"))).tick, "nothing has been checked").toBe(false);
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    await page.clock.resume();
    await page.route("**/assets/home/forest-3d.js", (route) => route.abort());
    await page.goto("/?anew#tag");
    await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
    await expect.poll(() => recordAt(page), "it does not come").toEqual(whole);
  });

  test("where the forest comes after the record has been filled in, that stays whole, and the check is made with its celebration once the camera is at the tagged tree, and pays once", async ({ page }) => {
    const come = await openedEarly(page, "tag", "no-preference", WITH_TAGS);
    await page.clock.runFor(6500);
    const whole = { typed: TAG, whole: true, says: "Verify it" };
    await expect.poll(() => recordAt(page)).toEqual(whole);
    come();
    await covered(page);
    await pause(page);
    await expect(scoreOf(page), "nothing is paid as the forest comes").toBeHidden();
    await windUntil(page, async () => {
      if ((await page.locator(".story-purse .cheer").count()) > 0) return true;
      expect(await recordAt(page), "until the camera is there").toEqual(whole);
      return false;
    });
    expect(await lookedAt(page), "the camera is at the tree by then").toMatchObject({ tagged: true });
    await page.clock.runFor(400);
    expect(await page.evaluate(() => window.__forest.cheered)).toEqual(["tag"]);
    await staysHere(page);
    await page.clock.resume();
    await expect(scoreOf(page)).toHaveText("1", { timeout: 15000 });
    expect(await recordAt(page)).toEqual({ ...whole, says: "Verified. 1 coin for you" });
    await page.clock.runFor(4000);
    await expect(page.locator(".story-purse > *")).toHaveCount(0);
    await expect(scoreOf(page)).toHaveText("1");
    expect(await page.evaluate(() => window.__forest.cheered), "once").toEqual(["tag"]);
  });

  test("a page that is opened at the veteran trees or at the walks has nothing checked or paid while the forest is late, and the trees pay one after another", async ({ page }) => {
    let come = await openedEarly(page, "trees", "no-preference", WITH_TAGS);
    await page.clock.runFor(6500);
    expect(await drawnCheck(treeCheck(page))).toEqual({ says: "Verify it", tick: false, coin: false });
    await expect(scoreOf(page)).toBeHidden();
    come();
    await covered(page);
    await pause(page);
    expect(await drawnCheck(treeCheck(page)), "nor as it comes").toEqual({ says: "Verify it", tick: false, coin: false });
    await windUntil(page, async () => (await page.locator(".story-purse .cheer").count()) > 0);
    await page.clock.runFor(400);
    expect(await page.evaluate(() => window.__forest.cheered)).toEqual([0]);
    await page.goto("about:blank");
    come = await openedEarly(page, "walks", "no-preference", STAND_IN);
    await page.clock.runFor(6500);
    await expect(scoreOf(page)).toBeHidden();
    come();
    await covered(page);
    await expect.poll(async () => { await page.clock.runFor(200); return lineOn(page); }).toBeGreaterThanOrEqual(0);
    await expect(scoreOf(page)).toBeHidden();
  });

  test("with reduced motion a page that is opened at the tagged tree has the whole record from the start", async ({ page }) => {
    await openedEarly(page, "tag", "reduce");
    expect(await recordAt(page)).toMatchObject({ typed: TAG, whole: true });
  });

  test("with reduced motion a page that is opened at the veteran trees says what its check is for all of them until the forest is there, and then that all are verified", async ({ page }) => {
    const come = await openedEarly(page, "trees", "reduce", WITH_TAGS);
    await expect(page.locator("html")).toHaveClass(/\bstory-js\b/);
    await expect(treeCheck(page).locator(".said")).toHaveText("Verify them, a coin for each");
    come();
    await covered(page);
    await expect(treeCheck(page).locator(".said")).toHaveText("All 8 verified. 8 coins for you");
  });

  test("a page that is opened at the cows or at the veteran trees has nothing found or checked before the forest is there", async ({ page }) => {
    await openedEarly(page, "cows");
    await expect.poll(() => stop(page, "cows").evaluate((el) => [el.querySelector(".typed").textContent, /\b(known|found)\b/.test(el.querySelector(".stop-card").className)])).toEqual(["Search the forest", false]);
    await page.goto("about:blank");
    await openedEarly(page, "trees");
    await expect.poll(() => treeCheck(page).evaluate((el) => [el.className, getComputedStyle(el.querySelector(".slot img")).transform])).toEqual(["check", "matrix(0, 0, 0, 0, 0, 0)"]);
  });

  test("snapshot: homepage story, the tagged tree's card on a page that is opened there, waiting for its forest", async ({ page }) => {
    await openedEarly(page, "tag");
    await expect(page.locator(".story-still img")).toHaveClass(/\bhere\b/);
    await picturesIn(stop(page, "tag"));
    await expect(page).toHaveScreenshot("homepage-story-tag-opened.png", { caret: "hide" });
  });

  test("snapshot: homepage story, the tagged tree's card on a page that is opened there, with its record whole and its check to be made while the forest is late", async ({ page }) => {
    await openedEarly(page, "tag");
    await page.clock.runFor(6500);
    await expect.poll(() => recordAt(page)).toEqual({ typed: TAG, whole: true, says: "Verify it" });
    await expect(page.locator(".story-still img")).toHaveClass(/\bhere\b/);
    await picturesIn(stop(page, "tag"));
    await expect(page).toHaveScreenshot("homepage-story-tag-late.png", { caret: "hide" });
  });

  test("an address that names nothing here is the opening, and is not kept", async ({ page }) => {
    await withForest(page);
    await openedAt(page, "#nowhere");
    await expectOn(page, "start");
    await expect.poll(() => hashOf(page)).toBe("");
    /* nor does one that is typed in move the page */
    await scrollToBeat(page, "cows");
    await expect.poll(() => hashOf(page)).toBe("#loughton");
    await page.evaluate(() => { location.hash = "#%E0%A4%A"; });
    await expect.poll(() => hashOf(page)).toBe("#loughton");
    await expectOn(page, "cows");
  });

  test("a changed address goes to its stop at once, with the train there, and Back to the one before", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    await covered(page);
    await scrollToStop(page, "food");
    await expect.poll(() => hashOf(page)).toBe("#food");
    await page.evaluate(() => { location.hash = "#loughton"; });
    await expectOn(page, "cows");
    /* the keyboard was at the tab, and goes along */
    await expect(stop(page, "cows").getByRole("heading", { name: "Want to find the cows?" })).toBeFocused();
    expect(await page.evaluate(() => JSON.stringify(window.__forest.look.mix[1][0])), "no ride").not.toContain("ride");
    expect(await trainAt(page)).toBe("Loughton");
    await page.goBack();
    await expectOn(page, "food");
    await expect(tab(page, "food")).toHaveAttribute("aria-pressed", "true");
    await page.goForward();
    await expectOn(page, "cows");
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
    for (const name of ["tag", "trees"]) {
      await scrollToBeat(page, name);
      await expect.poll(() => hashOf(page)).toBe(`#${name}`);
    }
    expect(await page.evaluate(() => window.__written)).toEqual(["#tag", "#trees"]);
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

  test("a question that was linked to stays in the address, and open after a refresh, as the page moves a little under it on a wide screen", async ({ page }) => {
    await page.setViewportSize({ width: 1404, height: 749 });
    await page.clock.install();
    await withForest(page);
    await openedAt(page, "#faq-tags");
    const question = page.locator("#faq-tags");
    await scrollPage(page, await page.evaluate(() => scrollY + 40));
    /* the address is written once the page has come to rest */
    await page.clock.runFor(1200);
    await expect(question.locator("summary")).toBeInViewport({ ratio: 1 });
    expect(await hashOf(page)).toBe("#faq-tags");
    await page.reload();
    await covered(page);
    await expect(question).toHaveAttribute("open", "");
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
        for (const [address, name = address] of [["food"], ["loughton", "cows"], ["cows"], ["tag"], ["buckhurst", "tag"], ["walks"], ["filters"]]) {
          await page.goto(`/?anew=${address}#${address}`);
          await expect(stop(page, name).locator("h2").first()).toBeInViewport({ ratio: 1 });
        }
      } finally {
        await context.close();
      }
    }
  });

  test("no real trains are asked for or put on the map at any stop: they would run into the one that is followed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page, STAND_IN.replace("tag: () => null", `live: () => { log.trains = "put on the map"; },
      asks: () => { log.trains = "asked for"; return { start() {}, stop() {} }; }, tag: () => null`));
    await covered(page);
    for (const name of STOPS) await scrollToStop(page, name);
    expect(await page.evaluate(() => window.__forest.trains)).toBeUndefined();
    /* only the board at Leytonstone is live, with nothing to spare on a slow connection or a device with little memory */
    const good = (effectiveType, saveData = false, deviceMemory = undefined) => page.evaluate(({ deviceMemory, ...connection }) => {
      Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
      Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: deviceMemory });
      return window.__forest.good(connection);
    }, { effectiveType, saveData, deviceMemory });
    expect(await good("3g")).toBe(false);
    expect(await good("4g", true)).toBe(false);
    expect(await good("4g", false, 2)).toBe(false);
    expect(await good("4g", false, 4)).toBe(true);
    expect(await good("4g")).toBe(true);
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
    await (await come).finished();
    await atRest(page);
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect(page).toHaveURL(/\/places\/woodford\/$/);
    const shape = page.viewportSize().width < 800 ? "phone" : "wide";
    /* what a browser says that it was sent can be empty, where the page had asked for it ahead */
    const src = `data/places-map/still/town-woodford-${shape}-light.webp`;
    expect(await handed()).toEqual({ src, data: `data:image/webp;base64,${fs.readFileSync(path.join(__dirname, "..", "..", src)).toString("base64")}` });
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
  /* The reader goes into Woodford, and no time goes by for the page until it has the town by itself ready: it goes on without what is not there after 300ms, and a busy
     computer may take longer than that. The clock stands still after this */
  async function goIntoWoodford(page) {
    await pause(page);
    await page.evaluate(() => {
      const { decode } = HTMLImageElement.prototype;
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this);
        window.__decoded = true;
      };
    });
    await stop(page, "woodford").getByRole("link", { name: "Go into Woodford" }).click();
    await expect.poll(() => page.evaluate(() => window.__decoded === true), "the town's picture is ready").toBe(true);
  }
  for (const [width, height, colorScheme, chosen] of [[390, 664, "light"], [390, 844, "dark"], [1404, 749, "light"], [1404, 749, "light", "dark"]]) {
    test(`the last that is seen on the way into a town is the picture that the app begins with, in the same place, at ${width} by ${height} in the ${colorScheme} colour scheme${chosen ? `, with ${chosen} chosen in the app` : ""}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
      await page.addInitScript(steadyConnection);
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
      await page.clock.install();
      await withForest(page);
      const come = page.waitForResponse(PICTURED);
      await scrollToStop(page, "woodford");
      await (await come).finished();
      await staysHere(page);
      await keepLast(page);
      await goIntoWoodford(page);
      await page.clock.resume();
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
    await goIntoWoodford(page);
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
    await page.clock.install();
    await withForest(page);
    const come = page.waitForResponse(PICTURED);
    await scrollToStop(page, "woodford");
    await (await come).finished();
    await atRest(page);
    down = false;
    await staysHere(page);
    await keepLast(page);
    await goIntoWoodford(page);
    await page.clock.resume();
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
  for (const [width, height] of [[390, 664], [390, 844], [1404, 749], [820, 1180], [1024, 768], [1308, 900]]) {
    test(`on the way into a town, or to all of them, the camera ends on the view that the app begins with, in what the app's own panel leaves clear, at ${width} by ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(steadyConnection);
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

  /* what is seen of the card that stops share, without the room that the one that is on has no need of, and what its own words end with */
  const seenCard = (page, name) => stop(page, name).evaluate((el) => {
    const all = el.closest(".turns-card");
    const at = all.getBoundingClientRect();
    /* all of its height can be pressed, and what is cut away cannot */
    const mid = at.left + at.width / 2;
    const on = (y) => all.contains(document.elementFromPoint(mid, y));
    let [top, bottom] = [Math.ceil(at.top) + 2, Math.floor(at.bottom) - 2];
    while (top < bottom && !on(top)) top++;
    while (bottom > top && !on(bottom)) bottom--;
    const parts = [...el.querySelectorAll("*")].filter((o) => o.getClientRects().length && getComputedStyle(o).visibility !== "hidden" && getComputedStyle(o).position !== "absolute").map((o) => o.getBoundingClientRect());
    return { top, bottom, high: bottom - top, title: el.querySelector("h2").getBoundingClientRect().top, foot: Math.max(...parts.map((o) => o.bottom)) };
  });
  for (const [width, height] of [[390, 844], [844, 390], [1404, 749]]) {
    test(`the finds' card is as high as the words of the stop that is on at ${width}x${height}, and the map has the room that it leaves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      const all = {};
      for (const name of ["nature", "food", "history"]) {
        await scrollToStop(page, name);
        await page.mouse.move(1, 1);
        await expect.poll(async () => { const { bottom, foot } = await seenCard(page, name); return bottom - foot; }, { message: `no empty room under ${name}` }).toBeLessThan(40);
        all[name] = { ...await seenCard(page, name), room: await forestRoom(page) };
        expect(all[name].top, "its title is in it").toBeLessThan(all[name].title);
      }
      expect(all.nature.high - all.food.high, "the figures of nature take more than the words of food do").toBeGreaterThan(width === 844 ? 10 : 60);
      expect(Math.abs(all.food.high - all.history.high)).toBeLessThan(60);
      if (width >= 800) return;
      expect(Math.abs(all.food.bottom - all.nature.bottom), "its foot stays where it is on a phone").toBeLessThanOrEqual(2);
      expect(all.food.room.bottom - all.nature.room.bottom).toBeGreaterThan(60);
      expect(all.food.room.bottom, "and the map keeps clear of it").toBeLessThanOrEqual(all.food.top);
    });
  }

  /* the visit stamps, which are the app's own: the place of the one on the card, the number on it, or null while there is none, on what it lies, and what a screen reader is told */
  const STAMP = ".visit-stamp-slot";
  /* Loughton's card has that of the tree that is looked up, and Woodford's has the statue's first */
  const stampOf = (page, name) => stop(page, name).locator(STAMP).first();
  const countOn = (mark) => mark.evaluate((el) => {
    const [ring, now] = [".visit-stamp-ring", ".visit-stamp-new"].map((part) => el.querySelector(part));
    return ring && getComputedStyle(ring).visibility !== "hidden" && Number(getComputedStyle(ring).opacity) > 0.5 ? Number(now.textContent) : null;
  });
  const pressed = async (mark) => await countOn(mark) !== null;
  const saidOf = (page, name) => stop(page, name).evaluate((el) => {
    const of = el.cloneNode(true);
    of.querySelectorAll("[aria-hidden='true']").forEach((part) => part.remove());
    return of.textContent.match(/Visited (?:once|\d+ times)\./g) || [];
  });
  const toldOf = async (page, name) => (await saidOf(page, name)).length;
  /* the words of a card that the round stamp lies over: any line of theirs, from the head of its capitals to its foot, that comes into its ring */
  const coversWords = (mark) => mark.evaluate((el) => {
    const ring = el.querySelector(".visit-stamp-ring");
    const at = ring.getBoundingClientRect();
    const [x, y, far] = [(at.left + at.right) / 2, (at.top + at.bottom) / 2, ring.offsetWidth / 2];
    const off = (from, to, is) => Math.max(from - is, 0, is - to);
    const of = el.closest(".stop-card, .exhibit, .turns-card");
    const words = document.createTreeWalker(of, NodeFilter.SHOW_TEXT);
    const under = [];
    for (let node; (node = words.nextNode());) {
      if (!node.textContent.trim() || el.contains(node) || node.parentElement.closest(".visually-hidden") || getComputedStyle(node.parentElement).visibility === "hidden") continue;
      let seen = 1;
      for (let e = node.parentElement; e; e = e.parentElement) seen *= Number(getComputedStyle(e).opacity);
      if (!seen) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some((o) => Math.hypot(off(o.left, o.right, x), off(o.top + o.height * 0.2, o.bottom - o.height * 0.05, y)) < far)) under.push(node.textContent.trim());
    }
    return under;
  });
  /* The list of the trees is for a screen reader, while the box beside the map has their names, and where it is to be seen it can be scrolled */
  const inView = async (mark) => await seenOf(mark) > 0 && mark.evaluate((el) => {
    const at = el.querySelector(".visit-stamp-ring").getBoundingClientRect();
    const list = el.closest(".veterans")?.getBoundingClientRect();
    return at.height > 0 && (!list || (at.top >= list.top && at.bottom <= list.bottom));
  });
  /* "Woodford shouldn't get a visitor stamp. You don't get visitor stamps for towns." (the owner, 30 Dec 2026) */
  test("a town or a station has no visit stamp, and each landmark there has one from when the walk comes to it, and one more when the reader comes back", async ({ page }) => {
    await withMotion(page);
    await scrollToBeat(page, "leytonstone");
    await page.mouse.move(1, 1);
    await pause(page);
    await page.clock.runFor(2500);
    expect(await trainAt(page)).toBe("Leytonstone");
    await expect(stop(page, "leytonstone").locator(STAMP), "it tells of no place to visit").toHaveCount(0);
    await scrollToBeat(page, "woodford");
    await trainComes(page, "Woodford");
    await page.clock.runFor(700);
    const outside = (name) => stop(page, name).locator(STAMP).evaluateAll((all) => all.filter((el) => !el.closest("[data-sight], .ask")).length);
    for (const name of ["woodford", "cows"]) expect(await outside(name), `${name} itself has none`).toBe(0);
    expect(await toldOf(page, "woodford"), "and a screen reader is told of none").toBe(0);
    /* the statue, and then the church, as the camera comes to each, on the picture's caption and in the list */
    const marks = { churchill: page.locator(`[data-sight="churchill"] ${STAMP}`), "church-all-saints": page.locator(`[data-sight="church-all-saints"] ${STAMP}`) };
    for (const mark of Object.values(marks)) expect(await pressed(mark)).toBe(false);
    await page.clock.runFor(4500);
    await expect.poll(() => pressed(marks.churchill)).toBe(true);
    await expect.poll(() => pressed(caption(page).locator(STAMP))).toBe(true);
    expect(await coversWords(caption(page).locator(STAMP))).toEqual([]);
    expect(await pressed(marks["church-all-saints"]), "not there yet").toBe(false);
    await page.clock.runFor(8500);
    await expect.poll(() => pressed(marks["church-all-saints"])).toBe(true);
    expect([await countOn(marks.churchill), await countOn(marks["church-all-saints"])]).toEqual([1, 1]);
    await scrollToBeat(page, "leytonstone", 9000);
    expect(await trainAt(page)).toBe("Leytonstone");
    await scrollToBeat(page, "woodford", 300);
    await trainComes(page, "Woodford");
    await page.clock.runFor(700);
    expect([await countOn(marks.churchill), await countOn(marks["church-all-saints"])], "the statue and the church have not been come to again").toEqual([1, 1]);
    await page.clock.runFor(4500);
    await expect.poll(() => countOn(marks.churchill)).toBe(2);
    expect(await saidOf(page, "woodford")).toEqual(["Visited 2 times.", "Visited once."]);
  });

  for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
    test(`at ${width}x${height} Woodford's name has the town's own logo beside it, whole and clear of the words`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToStop(page, "woodford");
      const logo = stop(page, "woodford").locator(".stop-card > img:not(.stand)");
      await expect(logo).toHaveAttribute("alt", "");
      await expect.poll(() => logo.evaluate((img) => img.complete && img.naturalWidth)).toBeGreaterThan(100);
      const [at, name, line, facts, all] = await Promise.all([box(logo), box(stop(page, "woodford").locator("h2")), box(stop(page, "woodford").locator(".lead")), box(stop(page, "woodford").locator(".facts")), box(card(page, "woodford"))]);
      expect(at.bottom - at.top, "large enough to be made out").toBeGreaterThan(48);
      expect(at.right).toBeLessThanOrEqual(Math.min(name.left, line.left));
      expect(name.top, "they are side by side").toBeLessThan(at.bottom);
      expect(at.bottom).toBeLessThanOrEqual(facts.top);
      expect(at.top).toBeGreaterThanOrEqual(all.top);
      expect(await stop(page, "cows").locator(".stop-card > img:not(.stand)").count(), "Loughton's card is not headed by its name").toBe(0);
    });
  }
  /* what there is to be seen of each stamp from when it is put on a label: the label's own opacity, whether it moves, and for how long the label had stood there without it */
  const watchLandings = (page, labels) => page.evaluate((labels) => {
    window.__landed = [];
    for (const label of document.querySelectorAll(labels)) {
      const seen = () => {
        let is = 1;
        for (let el = label; el; el = el.parentElement) {
          const { opacity, visibility, clipPath } = getComputedStyle(el);
          is *= visibility === "hidden" || clipPath.startsWith("inset(50") ? 0 : Number(opacity);
        }
        return is;
      };
      const look = () => {
        const ring = label.querySelector(".visit-stamp-ring");
        if (!ring) return requestAnimationFrame(look);
        window.__landed.push({ of: label.querySelector("strong").textContent, label: seen(), lands: ring.getAnimations().length > 0 });
      };
      look();
    }
  }, labels);
  const landings = (page) => page.evaluate(() => window.__landed);
  test("at Churchill's statue and at All Saints' Church the caption comes up first, and then the stamp is seen to land on it", async ({ page }) => {
    await atWoodford(page);
    await watchLandings(page, ".exhibit");
    for (const [i, [name, ms]] of [["Sir Winston Churchill", 1600], ["All Saints’ Church", 6500]].entries()) {
      /* the walk there, and then what comes after it as the reader sees it, for what moves goes by the real clock */
      await page.clock.runFor(ms);
      await page.clock.resume();
      await expect(caption(page).locator("> strong")).toHaveText(name);
      await expect(caption(page).locator(".visit-stamp"), "its name comes first").toHaveCount(0);
      await expect(caption(page).locator(".visit-stamp")).toHaveCount(1);
      await expect.poll(async () => (await landings(page))[i]).toEqual({ of: name, label: 1, lands: true });
      await pause(page);
    }
    expect(await toldOf(page, "woodford"), "the two landmarks, and not the town").toBe(2);
  });
  test("where the card has the two landmarks itself, for want of room on the map, the stamps are seen to land on its rows", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const come = await openedEarly(page, "woodford");
    await expect(page.locator(".story")).toHaveClass(/\bis-told\b/);
    await watchLandings(page, "[data-sight]");
    come();
    await expect.poll(() => landings(page), { timeout: 30_000 }).toEqual([{ of: "Sir Winston Churchill", label: 1, lands: true }, { of: "All Saints’ Church", label: 1, lands: true }]);
    await expect(caption(page)).toHaveCount(0);
  });
  test("the number on a stamp is how often the reader has come there: it goes up when they come back later, with the old number rolling out, and not while they stay, and the app's own log of visits is neither read nor written", async ({ page }) => {
    const LOG = JSON.stringify({ "id:1": { count: 7, firstAt: 1, lastAt: 1 } });
    await page.addInitScript((log) => {
      localStorage.setItem("ff-visit-log-v1", log);
      window.__asked = [];
      for (const how of ["getItem", "setItem", "removeItem"]) {
        const own = Storage.prototype[how];
        Storage.prototype[how] = function (key, ...rest) { window.__asked.push(key); return own.call(this, key, ...rest); };
      }
    }, LOG);
    await withMotion(page);
    await scrollToBeat(page, "woodford");
    await page.mouse.move(1, 1);
    await pause(page);
    await trainComes(page, "Woodford");
    await page.clock.runFor(5200);
    /* the statue's */
    const mark = stampOf(page, "woodford");
    await expect.poll(() => countOn(mark)).toBe(1);
    await expect(mark.locator(".visit-stamp-old"), "there is no number before the first").toHaveCount(0);
    /* the same stay goes on: Pause and Play, the browser's tab, the station pressed again, and a train that is turned round before it has come anywhere */
    await stopTurns(page).click();
    await page.clock.runFor(500);
    await startTurns(page).click();
    await page.clock.runFor(500);
    await hidden(page, true);
    await page.clock.runFor(500);
    await hidden(page, false);
    await tab(page, "woodford").click();
    await page.clock.runFor(500);
    await tab(page, "cows").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(1500);
    expect((await trainAt(page)).rode, "on its way").toBeGreaterThan(0);
    await tab(page, "woodford").click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(6000);
    expect(await trainAt(page)).toBe("Woodford");
    expect([await countOn(mark), (await saidOf(page, "woodford"))[0]]).toEqual([1, "Visited once."]);
    await scrollToBeat(page, "train", 3000);
    await scrollToBeat(page, "woodford", 300);
    await trainComes(page, "Woodford");
    await windUntil(page, async () => await countOn(mark) === 2);
    await expect(mark.locator(".visit-stamp-old")).toHaveText("1");
    expect(await mark.evaluate((el) => [".visit-stamp-ring", ".visit-stamp-ripple", ".visit-stamp-old", ".visit-stamp-new"].map((part) => el.querySelector(part).getAnimations().length)), "it lands, with its ripple, and the numbers roll").toEqual([1, 1, 1, 1]);
    expect((await saidOf(page, "woodford"))[0]).toBe("Visited 2 times.");
    expect(await page.evaluate(() => window.__asked.filter((key) => /visit/.test(key)))).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem("ff-visit-log-v1"))).toBe(LOG);
    await stopTurns(page).click();
    await scrollToBeat(page, "train", 3000);
    await scrollToBeat(page, "woodford", 3000);
    await expect.poll(() => countOn(mark), "and with the movement stopped at once").toBe(3);
    expect(await mark.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  });
  test("the tagged tree beside the herd has its stamp once its number is being typed in, and each veteran tree as its coin is collected", async ({ page }) => {
    await withMotion(page);
    await scrollToStop(page, "cows");
    await pause(page);
    await trainComes(page, "Loughton");
    await windUntil(page, async () => (await lookedAt(page))?.along === 1);
    expect(await pressed(stampOf(page, "tag")), "the station and the cows have none, and the tree has not been come to").toBe(false);
    await scrollToBeat(page, "tag", 100);
    await windUntil(page, async () => await stop(page, "tag").locator(".said").textContent() === "Verified. 1 coin for you");
    await expect.poll(() => pressed(stampOf(page, "tag"))).toBe(true);
    expect(await toldOf(page, "tag"), "the tree alone").toBe(1);
    await scrollToBeat(page, "trees", 200);
    let last = 0;
    let been = 0;
    for (let i = 0; i < 200 && last < 8 && await stageOn(page) === "trees"; i++) {
      await page.clock.runFor(200);
      const told = await toldOf(page, "trees");
      expect(told, "at once with its check").toBeGreaterThanOrEqual(been);
      ({ been } = await onRound(page));
      expect(told, "and not before").toBeLessThanOrEqual(been + 1);
      expect(told).toBeGreaterThanOrEqual(last);
      last = told;
    }
    expect(last).toBe(8);
  });
  for (const width of [320, 360, 390]) {
    test(`a tree's box is no higher for its stamp at ${width} wide, and the stamp is over neither its name nor its number`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await withMotion(page);
      await scrollToBeat(page, "trees");
      await pause(page);
      await filled(page, 1);
      const at = stop(page, "trees").locator(`.tree-stop.here ${STAMP}`);
      await expect.poll(() => pressed(at)).toBe(true);
      await expect.poll(() => coversWords(at)).toEqual([]);
      const high = () => card(page, "trees").evaluate((el) => el.offsetHeight);
      const stamped = await high();
      await page.evaluate((stamp) => document.querySelectorAll(stamp).forEach((el) => el.remove()), STAMP);
      expect(stamped).toBeLessThanOrEqual(await high());
    });
  }
  test("with reduced motion a stamp's number does not go up for a stop that is only scrolled past, but once the page has stood there, and the first stamp is there at once", async ({ page }) => {
    /* before the page has set any time of its own, which would go on by the real clock */
    await page.clock.install();
    await withForest(page);
    await scrollToBeat(page, "woodford");
    await pause(page);
    /* the clock stands but for `ms`, so that the page is where it is for as long as is said here */
    const past = (name, ms) => scrollToBeat(page, name, ms);
    const mark = (name) => stampOf(page, name);
    await past("woodford", 1000);
    expect(await countOn(mark("woodford"))).toBe(1);
    await past("tag", 100);
    expect(await countOn(mark("tag")), "the first is there at once").toBe(1);
    for (let i = 0; i < 3; i++) for (const name of ["woodford", "tag"]) await past(name, 100);
    expect([await countOn(mark("woodford")), await countOn(mark("tag"))], "to and fro").toEqual([1, 1]);
    await page.clock.runFor(1000);
    expect(await countOn(mark("tag")), "it is the visit that the first stamp was for").toBe(1);
    await past("woodford", 100);
    expect(await countOn(mark("woodford"))).toBe(1);
    await page.clock.runFor(1000);
    expect(await countOn(mark("woodford")), "there again, and staying").toBe(2);
    expect((await saidOf(page, "woodford"))[0]).toBe("Visited 2 times.");
  });
  for (const width of [320, 390, 1280]) for (const percent of [115, 125, 150, 200]) {
    test(`with text of ${percent}% at ${width} wide the stamps lie over no words`, async ({ page }) => {
      await page.addInitScript((size) => addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = size; }), `${percent}%`);
      await page.setViewportSize({ width, height: 800 });
      await withForest(page);
      const under = {};
      for (const name of ["woodford", "tag", "trees"]) {
        await scrollToStop(page, name);
        const marks = stop(page, name).locator(STAMP);
        await expect.poll(() => pressed(marks.first()), { message: name }).toBe(true);
        for (const mark of await marks.all()) {
          const words = await pressed(mark) && await inView(mark) ? await coversWords(mark) : [];
          if (words.length) (under[name] ||= []).push(...words);
        }
      }
      expect(under).toEqual({});
    });
  }
  for (const [width, height, stamps] of [[390, 844, true], [320, 604, true], [320, 590, false]]) {
    test(`at ${width}x${height} a landmark's caption has ${stamps ? "its stamp" : "no stamp, for want of room, and still"} all of its words, and the card has the stamp`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await atWoodford(page);
      await page.clock.runFor(7000);
      await captionSays(page, FACTS.churchill);
      for (const words of await caption(page).locator("> :not(.visit-stamp-slot)").all()) await expect(words).toBeVisible();
      await expect(caption(page).locator(STAMP)).toBeVisible({ visible: stamps });
      expect(await pressed(page.locator(`[data-sight="churchill"] ${STAMP}`))).toBe(true);
    });
  }
  test("the cows' card has no stamp: the app counts places and trees as visits, and no cow", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "cows");
    await expect(stop(page, "cows").locator(STAMP)).toHaveCount(0);
  });
  for (const [width, height] of [[320, 568], [360, 640], [390, 664], [390, 844], [844, 390], [1280, 800], [1404, 749]]) {
    test(`with reduced motion the stamps are there at once at ${width}x${height}, over no words, none is cut off, "Visits" can be read, a title stays on its lines and no card is higher for them`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      const met = [];
      for (const name of ["woodford", "tag", "trees"]) {
        await scrollToStop(page, name);
        const marks = stop(page, name).locator(STAMP);
        for (const mark of await marks.all()) {
          await expect.poll(() => pressed(mark), { message: name }).toBe(true);
          if (!await inView(mark)) continue;
          met.push(name);
          expect(await mark.evaluate((el) => el.getAnimations({ subtree: true }).length), name).toBe(0);
          expect(await countOn(mark), name).toBe(1);
          expect(await mark.locator("small").evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), name).toBeGreaterThanOrEqual(7);
          expect(await coversWords(mark), name).toEqual([]);
          const [at, room] = [await box(mark), await box(card(page, name))];
          expect(at.left, name).toBeGreaterThanOrEqual(room.left);
          expect(at.right, name).toBeLessThanOrEqual(room.right);
        }
        /* its title is on as many lines, and the card as high, as with no stamp */
        const title = stop(page, name).locator("h2");
        const with_ = [await title.evaluate((el) => el.offsetHeight), await card(page, name).evaluate((el) => el.offsetHeight)];
        const without = await stop(page, name).evaluate((el, stamp) => {
          const all = [...el.querySelectorAll(stamp)].map((mark) => [mark, mark.parentNode]);
          all.forEach(([mark]) => mark.remove());
          const high = [el.querySelector("h2").offsetHeight, el.querySelector(".stop-card, .hero-intro, .ending").offsetHeight];
          all.forEach(([mark, place]) => place.append(mark));
          return high;
        }, STAMP);
        expect(with_[0], name).toBe(without[0]);
        expect(with_[1], name).toBeLessThanOrEqual(without[1]);
        /* nor is it over any words in wider fonts */
        await widen(card(page, name));
        for (const mark of await marks.all()) if (await inView(mark)) expect(await coversWords(mark), `${name}, with words 8% wider`).toEqual([]);
      }
      expect([...new Set(met)], "every place has one that is seen").toEqual(["woodford", "tag", "trees"]);
    });
  }

  for (const [width, height] of [[390, 844], [390, 664], [1280, 720]]) {
    test(`with the cookie banner showing at ${width}x${height}, every stop's button can be pressed, and the cards settle down once it is answered`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await firstVisit(page);
      await herdsAre(page, [[1912, 1990, 2140], [7080, 7200]]);
      const asked = await box(banner(page));
      expect((await box(page.locator(".cue"))).bottom, "Scroll to explore").toBeLessThanOrEqual(asked.top);
      for (const name of STOPS.slice(1)) {
        await scrollToStop(page, name);
        /* with reduced motion the walks are a list, which goes past whole where the banner leaves too little room for it */
        const past = name === "walks" && await stop(page, name).evaluate((el) => el.matches(".is-tall"));
        await expect.poll(async () => {
          if (past && !await reach(page, name)) await page.evaluate(() => scrollBy({ top: 20, behavior: "instant" }));
          return reach(page, name);
        }, { message: name, timeout: 5000, intervals: [50] }).toBe(true);
        if (name === "news" || past) continue;
        expect((await box(card(page, name))).bottom, name).toBeLessThanOrEqual(asked.top);
        expect((await forestRoom(page)).bottom, `the forest at ${name}`).toBeLessThanOrEqual(asked.top);
      }
      await scrollToStop(page, "cows");
      /* to the px of its place, which is where the page holds whoever an address has brought to it, and not the two further that the scrolling here goes */
      await scrollPage(page, await page.evaluate(() => scrollY) - 2);
      /* what the page has scrolled past, and not the stop itself, which is one of the turns on the journey's card and goes down with that */
      const section = page.locator(".story-stops > *").filter({ has: stop(page, "cows") });
      const before = { card: await box(card(page, "cows")), section: await box(section), forest: await forestRoom(page) };
      await banner(page).getByRole("button", { name: "Decline" }).click();
      await expect.poll(async () => (await box(card(page, "cows"))).bottom).toBeGreaterThan(before.card.bottom);
      await expect.poll(async () => (await forestRoom(page)).bottom).toBeGreaterThan(before.forest.bottom);
      expect(Math.abs((await box(section)).top - before.section.top), "the page itself stays where it is").toBeLessThan(1);
      expect(await reach(page, "cows")).toBe(true);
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

  for (const [width, height] of [[390, 844], [360, 640], [768, 1024], [1440, 900], [820, 1180]]) {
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

  for (const [width, height] of [[390, 844], [1404, 749]]) {
    test(`at ${width}x${height} the journey's last stage has its card in view to the words of the link to the feedback page at its foot`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withForest(page);
      await scrollToBeat(page, "filters");
      await nextStop(page).click();
      await expectStage(page, "news");
      const link = stop(page, "news").getByRole("link", { name: "Notice something wrong with the map?" });
      /* its words are in the middle of what can be pressed */
      await expect(link).toBeInViewport({ ratio: 0.8 });
      expect((await box(link)).bottom - (await box(link)).top).toBeGreaterThanOrEqual(44);
    });
  }

  test("the page glides to a stage, and a press on the way goes one further: three quick ones are three stages", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await withForest(page);
    /* the places that the page has been at, as it hears of them itself: a look from outside can come when it is there already */
    await page.evaluate(() => addEventListener("scroll", () => window.__places.push(Math.round(scrollY))));
    for (const [key, name] of [["Space", "history"], ["ArrowDown", "woodford"]]) {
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
    await scrollToBeat(page, "walks");
    await stop(page, "walks").getByRole("link", { name: "Join the beta to walk them" }).focus();
    for (const [key, name, before] of [["ArrowDown", "trees", "walks"], ["PageDown", "filters", "trees"], ...["trees", "walks", "tag", "cows", "woodford", "leytonstone"].map((name) => ["ArrowUp", name, null])]) {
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
    await expect(stop(page, "cows").locator("h2")).toBeFocused();
  });

  test("a reader who has gone into the sign-up's field keeps it as they scroll back up to the towns, and as the train leaves", async ({ page }) => {
    await atWoodford(page);
    const field = page.getByLabel("Email address");
    await field.focus();
    await page.clock.runFor(1000);
    await scrollToBeat(page, "woodford", 1000);
    await expect(tab(page, "woodford")).toHaveAttribute("aria-pressed", "true");
    await expect(field).toBeFocused();
    await page.clock.runFor(26500);
    expect(await trainAt(page)).toBe("Loughton");
    await expect(field).toBeFocused();
  });

  test("a heading that the focus goes along to is read out once, and not by the status line too", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "nature");
    await stop(page, "nature").getByRole("link", { name: "See nature on the map" }).focus();
    for (const name of ["food", "history", "train", "leytonstone", "woodford", "cows", "tag"]) {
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
      ["nature", (card) => card.getByRole("button", { name: /oaks/ }), title],
      ["nature", (card) => card.getByRole("button", { name: "By age", exact: true }), title],
      ["filters", (card) => card.getByRole("combobox"), title],
      ["walks", () => railOf(page), title],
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
    /* how far down its screen the sign-up is. The cards above it can still become taller meanwhile */
    const at = () => page.evaluate(() => document.querySelector('.stop[data-stop="news"]').closest(".story-stops > *").getBoundingClientRect().top);
    for (const key of ["ArrowDown", "Space", "PageDown"]) {
      await page.keyboard.press(key);
      expect(await left(page), key).toBe(true);
    }
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.keyboard.press("PageUp");
    expect(await left(page), "far below the story").toBe(true);
    await pageRests(page);
    await page.evaluate((by) => scrollBy({ top: by + 200, behavior: "instant" }), await at());
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "news");
    /* that stage was on before the key too, so the page may still be on its way */
    await expect.poll(async () => Math.abs(await at())).toBeLessThan(2);
    await page.keyboard.press("ArrowUp");
    await expectStage(page, "filters");
  });

  test("a card taller than the screen is read down to its button before the next stage", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 300 });
    await withForest(page);
    await scrollToBeat(page, "filters");
    let pressed = 0;
    while (!(await reach(page, "filters"))) {
      expect(await stageOn(page)).toBe("filters");
      expect(pressed++).toBeLessThan(6);
      await page.keyboard.press("Space");
      await pageRests(page);
    }
    expect(pressed, "it took more than the one press").toBeGreaterThan(0);
    await page.keyboard.press("Space");
    await expect.poll(() => stageOn(page)).toBe("news");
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
      for (const name of ["start", "nature", "food", "train", "cows", "tag", "walks", "filters"]) {
        await scrollToStop(page, name);
        const words = await box(card(page, name));
        expect(words.top, `${name}, from the top`).toBeGreaterThanOrEqual(0);
        expect(words.right, `${name}, beside the forest`).toBeLessThan(width / 2);
        /* the list of the walks is taller than this and scrolls past whole. With movement their card fits, as the rail's own test has it */
        if (name === "walks") continue;
        expect(words.bottom, `${name}, to the foot`).toBeLessThanOrEqual(height);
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
    /* the card over it has its lists of stops from when it is come to */
    await scrollToBeat(page, "walks");
    await expect(stop(page, "walks")).toHaveClass(/\bseen\b/);
    const tall = card(page, "filters");
    const seen = { heading: false, button: false };
    const top = await tall.evaluate((el) => el.getBoundingClientRect().top + scrollY);
    for (let y = top - 340; y < top + 460; y += 40) {
      await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), y);
      const [at, heading] = [await box(tall), await box(tall.locator("h2"))];
      seen.heading ||= heading.top >= 0 && heading.bottom <= 360;
      seen.button ||= await reach(page, "filters");
      expect(Math.abs(at.top - (top - y)), "it moves with the page").toBeLessThan(2);
    }
    expect(seen).toEqual({ heading: true, button: true });
  });

  for (const [width, height] of [[360, 640], [320, 568]]) {
    test(`on a small phone at ${width}x${height} with reduced motion and the cookie banner not answered, every button of the three towns and each station to be seen on the line can be pressed, whichever of them is on`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await firstVisit(page);
      await expect(banner(page)).toBeVisible();
      await scrollToStop(page, "woodford");
      const towns = page.locator(".stop-turns").filter({ has: stop(page, "cows") });
      /* the reader scrolls until all of it is in what is free, between the journey's buttons and the banner, and it is there to be pressed */
      const free = (control) => control.evaluate(async (el) => {
        const foot = document.getElementById("cookieConsentBanner").getBoundingClientRect().top;
        const mid = () => { const { left, right, top, bottom } = el.getBoundingClientRect(); return [(left + right) / 2, (top + bottom) / 2]; };
        for (let i = 0; i < 4; i++) {
          const { top, bottom } = el.getBoundingClientRect();
          scrollBy({ top: Math.max(0, bottom + 24 - foot) || Math.min(0, top - 64), behavior: "instant" });
          await new Promise((done) => setTimeout(done, 150));
          if (i === 1 && !el.contains(document.elementFromPoint(...mid()))) return false;
        }
        return el.contains(document.elementFromPoint(...mid()));
      });
      for (const name of ["Woodford", "Loughton"]) {
        const tab = towns.locator(".turn-tabs button").filter({ hasText: name });
        /* a station takes the page to where it stands for each */
        if (name !== "Woodford") await tab.click();
        await expect(tab).toHaveAttribute("aria-pressed", "true");
        for (const control of await towns.locator(".turn-tabs button, .stop.here :is(a, button)").filter({ visible: true }).all()) {
          if (await control.evaluate(passed)) continue;
          expect(await free(control), `${await control.textContent()} at ${name}`).toBe(true);
          await expect(tab, "and that town stays on").toHaveAttribute("aria-pressed", "true");
        }
      }
    });
  }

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
      /* the stations that are passed are off to the side */
      .filter((el) => { const [it, room] = [el, el.closest(".line-window")].map((one) => one?.getBoundingClientRect()); return !room || (it.right > room.left + 2 && it.left < room.right - 2); })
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
        const is = async () => {
          const whole = await box(page.locator(".story-stops > .here .turns-card"));
          for (const tab of await page.locator(".story-stops > .here .turn-tabs button").all()) {
            const { left, right } = await box(tab);
            if (!await tab.evaluate(passed) && (left < whole.left - 1 || right > whole.right + 1)) return false;
          }
          return true;
        };
        await expect.poll(is, name).toBe(true);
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
  // The line across the journey's card, with the roundel at each of its stations: at Leytonstone with the card's own words and figures, at Woodford, and at Loughton.
  for (const [name, colorScheme] of [["leytonstone", "light"], ["leytonstone", "dark"], ["woodford", "light"], ["cows", "light"], ["cows", "dark"]]) {
    test(`snapshot: homepage story, the train line at ${name}, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, name);
      await page.mouse.move(1, 1);
      await expect(tab(page, name)).toHaveAttribute("aria-pressed", "true");
      await picturesIn(stop(page, name));
      if (name === "cows") await picturesIn(page.locator(".stop-turns.here"));
      await expect(page).toHaveScreenshot(`homepage-story-line-${name === "cows" ? "loughton" : name}-${colorScheme}.png`, { caret: "hide" });
    });
  }
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the departures at Leytonstone, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atLeytonstone(page);
      await stopTurns(page).click();
      await page.mouse.move(1, 1);
      await page.clock.runFor(1000);
      await expect(timesOn(page)).toHaveCount(4);
      await picturesIn(stop(page, "leytonstone"));
      await expect(page).toHaveScreenshot(`homepage-story-departures-${colorScheme}.png`, { caret: "hide" });
    });
    test(`snapshot: homepage story, the walks as they go by on their rail, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withMotion(page);
      await scrollToStop(page, "walks");
      await stopTurns(page).click();
      await bringCard(page, 1);
      await page.mouse.move(1, 1);
      await expect.poll(() => lineOn(page)).toBe(1);
      await picturesIn(stop(page, "walks"));
      await cardRests(page);
      await expect(page).toHaveScreenshot(`homepage-story-walks-rail-${colorScheme}.png`, { caret: "hide" });
    });
  }
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the score at the tagged tree, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, "tag");
      await page.mouse.move(1, 1);
      await expect(scoreOf(page)).toHaveText("1");
      await expect(scoreOf(page)).toBeVisible();
      await picturesIn(stop(page, "tag"));
      await expect(page).toHaveScreenshot(`homepage-story-score-${colorScheme}.png`, { caret: "hide" });
    });
  }
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the cows found and the way to them, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await herdsAre(page, [[1912, 1990, 2140], [7080, 7200]]);
      await scrollToBeat(page, "cows");
      await page.mouse.move(1, 1);
      await expect(found(page).locator(".far")).toHaveText("1.8km · 21 min");
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-cows-found-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the history card with no more height than its words", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "history");
    await page.mouse.move(1, 1);
    await picturesIn(page.locator(".stop-turns.here"));
    await expect(page).toHaveScreenshot("homepage-story-history-card.png", { caret: "hide" });
  });
  // The search on its way: the word is being typed in, the herds are found, and then the way to the nearest is there and the camera comes in with it.
  for (const [what, name, typed, known, is] of [["while its search is typed in", "typing", /^co?$/, false, () => /^co?$/.test(document.querySelector('[data-stop="cows"] .typed').textContent)], ["with the herds found and none picked", "herds", "cow", true, () => window.__forest.look.mix[0][0].hunt?.known], ["on the way to the herd", "way", "cow", true, () => window.__forest.look.mix[0][0].along > 0.4]]) {
    test(`snapshot: homepage story, the cows card ${what}`, async ({ page }) => {
      await atTheStation(page);
      await herdsAre(page, [1912, 7080]);
      await windUntil(page, () => page.evaluate(is));
      await page.clock.runFor(100);
      await expect(cowCard(page)).toHaveClass(/\basked\b/);
      await expect(cowCard(page).locator(".typed")).toHaveText(typed);
      await expect.poll(() => seenOf(found(page).locator("strong"))).toBe(known ? 1 : 0);
      expect(await shownIn(page, ".find b"), "not found yet").toBe(0);
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-cows-${name}.png`, { caret: "hide" });
    });
  }
  // What its last row says without a distance to a reported herd: no herds yet, a pasture, a herd that is off the map, and before the ways have come.
  for (const [what, file, cows, way, name, far] of [
    ["with no answer from the collars", "unanswered", undefined, null, "English longhorns", "Grazing in the forest"],
    ["with the pasture found in place of the herd", "pasture", undefined, [[1912, 7080], [false, false]], "Cow pasture", "1.9km · 23 min"],
    ["with a herd that has no way", "off-map", LIVE, [[null]], herName(12), "Last reported near here"],
    ["with no ways to the herds", "no-ways", undefined, [[null, null], [false, false], null], "Cow pasture", "Grazing in the forest"],
  ]) {
    test(`snapshot: homepage story, the cows card ${what}`, async ({ page }) => {
      await withForest(page, STAND_IN, cows);
      if (cows) await expect.poll(() => page.evaluate(() => window.__forest.host.cows().length)).toBe(1);
      if (way) await herdsAre(page, ...way);
      await scrollToBeat(page, "cows");
      await page.mouse.move(1, 1);
      await expect(theirs(page).locator("strong")).toHaveText(name);
      await expect(theirs(page).locator(".far")).toHaveText(far);
      await expect.poll(() => seenOf(theirs(page).locator(".far"))).toBe(1);
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-cows-${file}.png`, { caret: "hide" });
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
  test("snapshot: homepage story, Woodford's card with the way to the statue pressed", async ({ page }) => {
    await withForest(page);
    await scrollToBeat(page, "woodford");
    const row = stop(page, "woodford").getByRole("button", { name: "18 min walk from the station" });
    await row.click();
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(1, 1);
    await picturesIn(stop(page, "woodford"));
    await expect(page).toHaveScreenshot("homepage-story-woodford-way-pressed.png", { caret: "hide" });
  });
  // On a low screen the cards and their badges are smaller.
  test("with reduced motion each line of a walk on the walks card is a whole number of pixels down its row, so that the browser always paints it in the same place @desktop", async ({ page }, { project }) => {
    await withForest(page);
    const off = {};
    for (const [width, height] of project.name === "mobile" ? [[320, 568], [360, 640], [375, 667], [390, 844]] : [[1280, 720], [1280, 900]]) {
      await page.setViewportSize({ width, height });
      await scrollToStop(page, "walks");
      const parts = await stop(page, "walks").evaluate((el) => [...el.querySelectorAll(".walk-named")].flatMap((row) => [...row.querySelectorAll("h3, .walk-about, .long, .pays, .beta")]
        .map((part) => [part.textContent, getComputedStyle(part).position === "absolute" ? 0 : part.getBoundingClientRect().top - row.getBoundingClientRect().top])));
      expect(parts.length, "five walks").toBeGreaterThan(20);
      off[`${width}x${height}`] = parts.filter(([, down]) => Math.abs(down - Math.round(down)) > 0.02);
    }
    for (const [size, parts] of Object.entries(off)) expect(parts, size).toEqual([]);
  });

  test("snapshot: homepage story, the walks card as the veteran tree walk has been picked", async ({ page }) => {
    await railAt(page, 4);
    await windUntil(page, () => picked(page));
    await cardRests(page);
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-picked.png", { caret: "hide" });
  });

  test("snapshot: homepage story, the walks card on a low screen", async ({ page }) => {
    await page.setViewportSize({ width: page.viewportSize().width, height: 664 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    await withForest(page);
    await scrollToStop(page, "walks");
    await bringCard(page, ROYAL);
    await page.mouse.move(1, 1);
    await expect.poll(() => lineOn(page)).toBe(ROYAL);
    await picturesIn(stop(page, "walks"));
    await cardRests(page);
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
  // The longest of its sentences with Nature, for the town with the longest name.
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
  const atOnce = async (page, name, ms, script) => {
    await withMotion(page, script);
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
    await atOnce(page, "train", 7500);
    await expect(stop(page, "train").locator(".soon")).toHaveText("Leytonstone");
    await picturesIn(stop(page, "train"));
    await expect(page).toHaveScreenshot("homepage-story-train-forest.png", { caret: "hide" });
  });
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the tag card while its number is typed in, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atOnce(page, "tag", 4400);
      await windUntil(page, async () => (await typedIn(page)).startsWith(HALF), 60);
      await expect(page).toHaveScreenshot(`homepage-story-tag-typing-${colorScheme}.png`, { caret: "hide" });
    });
  }
  // The train has come to Loughton, and the search field for the cows still waits. The forest is a plain sky here.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, Loughton as the train comes there, with the cows still to be searched for, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atTheStation(page);
      await expect(cowCard(page).locator(".typed")).toHaveText("Search the forest");
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-loughton-arrived-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the card of Loughton while the train is on its way there", async ({ page }) => {
    await atOnce(page, "woodford", 1500);
    await trainComes(page, "Woodford");
    await scrollToBeat(page, "cows");
    await page.clock.runFor(2000);
    await picturesIn(stop(page, "cows"));
    await expect(page).toHaveScreenshot("homepage-story-loughton-riding.png", { caret: "hide" });
  });
  // The camera has walked to the herd, and its row is ticked. The herds are as the forest has them: the made-up one first.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the cows card once the herd has been walked to, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atTheStation(page);
      await herdsAre(page, [1912]);
      await windUntil(page, async () => (await lookedAt(page))?.along === 1);
      await stopTurns(page).click();
      await page.mouse.move(1, 1);
      await page.clock.runFor(600);
      await expect.poll(() => shownIn(page, ".find b")).toBe(1);
      await picturesIn(stop(page, "cows"));
      await expect(page).toHaveScreenshot(`homepage-story-cows-walked-to-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the tagged tree's record with its coin won", async ({ page }) => {
    await atOnce(page, "tag", 5000);
    /* the forest here has no tag to be seen, so the page looks for it 25 times before the coin is paid */
    await windUntil(page, () => paidAt(page));
    await page.clock.runFor(300);
    await picturesIn(stop(page, "tag"));
    await expect(page).toHaveScreenshot("homepage-story-tag-won.png", { caret: "hide" });
  });
  // One of the veteran trees as it is told of, with its kind and its age marked. The forest is a plain sky here.
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, the trees card at the second of the trees it tells of, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await atOnce(page, "trees", 1500);
      await isAt(page, 1);
      await page.mouse.move(1, 1);
      await page.clock.runFor(400);
      await picturesIn(stop(page, "trees"));
      await expect(page).toHaveScreenshot(`homepage-story-trees-met-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the trees card with the first tree checked and its coin in the score", async ({ page }) => {
    await atOnce(page, "trees", 1500, WITH_TAGS);
    /* the first is pressed, and its coin comes up and flies in while the page hardly moves on to the next */
    await windUntil(page, () => treeCheck(page).evaluate((el) => el.matches(".pressed")), 50);
    await windInTime(page, async () => await treeCheck(page).locator(".said").textContent() === "Verified. 1 coin for you", 5);
    await page.mouse.move(1, 1);
    await page.clock.runFor(700);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-checked.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the trees card at the end of the walk, with all eight checked", async ({ page }) => {
    await atOnce(page, "trees", 1500, WITH_TAGS);
    await isAt(page, 2);
    /* the coins fly in their own time, so the page's clock goes no faster than that */
    await expect.poll(async () => { await page.clock.runFor(60); return stop(page, "trees").locator(".said").textContent(); }, { intervals: [50], timeout: 30_000 }).toBe("All 8 verified. 8 coins for you");
    await page.mouse.move(1, 1);
    await page.clock.runFor(200);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-round.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the trees card with the movement stopped on the way, with its list", async ({ page }) => {
    await atOnce(page, "trees", 1500);
    await isAt(page, 1);
    await stopTurns(page).click();
    await page.mouse.move(1, 1);
    await page.clock.runFor(600);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-stopped.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the trees card with reduced motion", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "trees");
    await page.mouse.move(1, 1);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-still.png", { caret: "hide" });
  });
  test("snapshot: homepage story, nature's card with a kind of tree pressed", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "nature");
    await stop(page, "nature").getByRole("button", { name: /oaks/ }).click();
    await page.mouse.move(1, 1);
    await expect.poll(() => lastLit(page)).toBe("oak");
    await picturesIn(stop(page, "nature"));
    await expect(page).toHaveScreenshot("homepage-story-nature-oaks.png", { caret: "hide" });
  });
  for (const colorScheme of ["light", "dark"]) {
    test(`snapshot: homepage story, nature's card with its trees by age, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, "nature");
      await stop(page, "nature").getByRole("button", { name: "By age", exact: true }).click();
      await page.mouse.move(1, 1);
      await expect.poll(async () => (await leafOf(page)).seen).toBe("age");
      await picturesIn(stop(page, "nature"));
      await expect(page).toHaveScreenshot(`homepage-story-nature-ages-${colorScheme}.png`, { caret: "hide" });
    });
  }
  test("snapshot: homepage story, the filters card with a category pressed", async ({ page }) => {
    await withForest(page);
    await scrollToStop(page, "filters");
    await stop(page, "filters").getByRole("button", { name: /History/ }).click();
    await page.mouse.move(1, 1);
    await expect(stop(page, "filters").getByRole("link", { name: "See history on the map" })).toBeVisible();
    await picturesIn(stop(page, "filters"));
    await expect(page).toHaveScreenshot("homepage-story-filters-history.png", { caret: "hide" });
  });
  test("snapshot: homepage story, the walks card with reduced motion", async ({ page }) => {
    if (page.viewportSize().height < 700) await page.setViewportSize(TALL);
    await withForest(page);
    await scrollToStop(page, "walks");
    await expect.poll(() => lineOn(page)).toBe(FIRST);
    await page.mouse.move(1, 1);
    await picturesIn(stop(page, "walks"));
    await expect(page).toHaveScreenshot("homepage-story-walks-still.png", { caret: "hide" });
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
    await expect(page.locator("#storyStatus"), "a screen reader hears of it").toHaveText("Show where you are on the map? Your position stays on this device.");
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

  /* does the forest wait with its waking up for "You" to land on it, as it comes up and now, and may one that lands now have it shake? */
  const waited = (page) => page.evaluate(() => { const { how, waits, host } = window.__forest; return { wakes: how.wakes, waits, still: !!how.until?.(), stirs: !!host.stirs?.() }; });
  test("the forest waits for You to land only where that has been allowed before, and You has it shake only while the reader is at the opening", async ({ page, context }) => {
    await context.setGeolocation(LOUGHTON);
    await context.grantPermissions(["geolocation"]);
    await visit(page, { said: "granted" });
    await expect.poll(() => shownAt(page)).not.toBe(null);
    expect(await waited(page)).toEqual({ wakes: true, waits: true, still: true, stirs: true });
    await scrollPage(page, 60);
    expect(await waited(page), "the reader is on the way on").toMatchObject({ still: false, stirs: false });
    await scrollToBeat(page, "train");
    /* the story has come to rest there: the forest is asked for no new view from one frame to the next */
    await page.waitForFunction(() => new Promise((done) => {
      const looks = window.__forest.looks;
      requestAnimationFrame(() => requestAnimationFrame(() => done(window.__forest.looks === looks)));
    }));
    expect(await waited(page), "and at another stop").toMatchObject({ still: false, stirs: false });
  });
  for (const [who, how, wakes] of [["has said no", { said: "declined" }, true], ["has not been asked", {}, true], ["is far from the forest", { said: "granted", far: 19000 }, true], ["wants no movement", { said: "granted", motion: "reduce" }, false]]) {
    test(`the forest waits for no You for a reader who ${who}`, async ({ page, context }) => {
      await context.setGeolocation(LOUGHTON);
      if (how.said === "granted") await context.grantPermissions(["geolocation"]);
      await visit(page, how);
      const now = await waited(page);
      expect(now.wakes).toBe(wakes);
      if (wakes) await expect.poll(async () => (await waited(page)).still).toBe(false);
      if (how.said !== "granted") expect(now.waits).toBe(false);
    });
  }
  test("a You that is refused by the browser is waited for no longer", async ({ page }) => {
    await page.addInitScript(() => { navigator.geolocation.getCurrentPosition = (_, no) => { window.refuse = () => no({ code: 1 }); }; navigator.permissions.query = async () => ({ state: "granted" }); });
    await visit(page, { said: "granted" });
    expect(await waited(page)).toMatchObject({ waits: true, still: true });
    await page.evaluate(() => window.refuse());
    expect(await waited(page)).toMatchObject({ still: false, stirs: true });
  });
  test("a You that comes of Show me may have the forest shake, which has been awake since it came up", async ({ page, context }) => {
    await context.setGeolocation(LOUGHTON);
    await visit(page);
    expect(await waited(page)).toMatchObject({ wakes: true, waits: false });
    await context.grantPermissions(["geolocation"]);
    await question(page).getByRole("button", { name: "Show me" }).click();
    await expect.poll(() => shownAt(page)).not.toBe(null);
    expect((await waited(page)).stirs).toBe(true);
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
      /* its card is on while the page still glides there, and a script's scroll, unlike a reader's, does not end that */
      await pageRests(page);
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
    await expect(page.locator("#storyStatus"), "that is said, as it came without a press").toHaveText("You are on the map.");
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
      await page.clock.install();
      await visit(page);
      await page.evaluate((code) => { window.hows = []; navigator.geolocation.getCurrentPosition = (_, no, how) => { window.hows.push(how.timeout); no({ code }); }; }, code);
      await question(page).getByRole("button", { name: "Show me" }).click();
      await expect.poll(() => stored(page)).toBe(after);
      /* it is asked again, twice at most and with longer to answer in, but never after a refusal */
      const all = code === 1 ? [10000] : [10000, 20000, 30000];
      await page.clock.runFor(4000);
      expect(await page.evaluate(() => window.hows)).toEqual(all);
      await page.clock.runFor(20000);
      expect(await page.evaluate(() => window.hows)).toEqual(all);
      expect(await shownAt(page)).toBe(null);
      await expect(page.locator(".where")).toHaveCount(0);
      await expect(page.locator("#storyStatus")).toHaveText("");
    });
  }

  // The exact rounding for each scale is covered in test/home-story.test.js.
  // The browser keeps the distinct shortest-distance wording, singular and longest comma label
  // to test overlap, dismissal and not drawing a far reader on the map.
  for (const [metres, words] of [[900, "less than a mile"], [1700, "about 1 mile"], [5570000, "about 3,500 miles"]]) {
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

  for (const [where, far, words] of [["is on the map", 0, "You are on the map."], ["is a long way off", 19400, "You’re about 12 miles from the forest"]]) for (const said of ["granted", null]) {
    test(`a reader who ${where} is told so once, ${said ? "without" : "after"} a press, and not again as they go on and come back or turn their phone`, async ({ page, context }) => {
      await context.setGeolocation(LOUGHTON);
      if (said) await context.grantPermissions(["geolocation"]);
      /* all that a screen reader is given to say, the same words twice too */
      await page.addInitScript(() => addEventListener("DOMContentLoaded", () => {
        const line = document.querySelector("#storyStatus");
        window.heard = [];
        new MutationObserver(() => { if (line.textContent) window.heard.push(line.textContent); }).observe(line, { childList: true });
      }));
      const heard = () => page.evaluate(() => window.heard);
      await visit(page, { said, far });
      if (!said) {
        await expect(question(page)).toBeVisible();
        await context.grantPermissions(["geolocation"]);
        await question(page).getByRole("button", { name: "Show me" }).click();
      }
      const all = [...(said ? [] : ["Show where you are on the map? Your position stays on this device."]), words];
      await expect.poll(heard).toEqual(all);
      if (far) await expect(farLine(page)).toHaveCount(0, { timeout: 9000 });
      const { width, height } = page.viewportSize();
      await page.setViewportSize({ width: height, height: width });
      await waitForFrames(page, 20);
      await page.setViewportSize({ width, height });
      await scrollToBeat(page, "nature");
      await scrollToBeat(page, "start");
      await waitForFrames(page, 30);
      expect((await heard()).filter((text) => all.includes(text))).toEqual(all);
    });
  }

  test("a place that is known only to some miles is not shown", async ({ page, context }) => {
    await context.setGeolocation({ ...LOUGHTON, accuracy: 20000 });
    await context.grantPermissions(["geolocation"]);
    await visit(page, { said: "granted" });
    await expect.poll(() => askedTimes(page), "it is asked once more").toBe(2);
    await waitForFrames(page, 30);
    expect([await askedTimes(page), await shownAt(page)]).toEqual([2, null]);
    await expect(page.locator(".where")).toHaveCount(0);
  });

  /* `answers`: what the browser comes back with, one after the other: an error's code, or null for the place. `state`: what it says of the permission */
  const locates = (page, answers, { state = "granted", said = "granted" } = {}) => page.addInitScript(([answers, state, said, coords]) => {
    window.__unasked = true;
    if (said) localStorage.setItem("ff-location-v1", said);
    navigator.permissions.query = async () => ({ state });
    window.asked = 0;
    navigator.geolocation.getCurrentPosition = (yes, no) => {
      const code = answers[Math.min(window.asked++, answers.length - 1)];
      setTimeout(() => (code ? no({ code }) : yes({ coords })), 20);
    };
  }, /** @type {const} */ ([answers, state, said, LOUGHTON]));

  test("with leave given already the place is asked for while the forest is still loading, and handed to it with no scroll and no press", async ({ page }) => {
    await locates(page, [null], { said: null });
    const come = await withForestHeld(page);
    await expect.poll(() => askedTimes(page)).toBe(1);
    await expect(page.locator(".story")).not.toHaveClass(/\bis-live\b/);
    await expect(page.locator("#storyStatus"), "nothing is said of a map that is not there").toHaveText("");
    await come();
    await expect.poll(() => shownAt(page)).toEqual({ lon: LOUGHTON.longitude, lat: LOUGHTON.latitude });
    await expect(page.locator("#storyStatus")).toHaveText("You are on the map.");
    expect([await askedTimes(page), await page.evaluate(() => scrollY)]).toEqual([1, 0]);
  });

  test("where the browser would still ask, it is not made to before the forest is there", async ({ page }) => {
    await locates(page, [null], { state: "prompt" });
    const come = await withForestHeld(page);
    await waitForFrames(page, 60);
    expect(await askedTimes(page)).toBe(0);
    await come();
    await expect.poll(() => shownAt(page)).toEqual({ lon: LOUGHTON.longitude, lat: LOUGHTON.latitude });
  });

  test("a place that does not come in time is asked for again, also with the cookie banner up, and is on the map then", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await locates(page, [3, 2, null]);
    await page.addInitScript(() => localStorage.removeItem("ff-cookie-consent"));
    await withForest(page);
    await expect(banner(page)).toBeVisible();
    await expect.poll(() => shownAt(page), { timeout: 9000 }).toEqual({ lon: LOUGHTON.longitude, lat: LOUGHTON.latitude });
    expect(await askedTimes(page)).toBe(3);
    await expect(banner(page)).toBeVisible();
  });

  test("the place is not asked for on a page without the 3D forest", async ({ page }) => {
    await locates(page, [null]);
    await page.goto("/");
    await expect(page.locator("html")).not.toHaveClass(/\bstory-3d\b/);
    await waitForFrames(page, 60);
    expect(await askedTimes(page)).toBe(0);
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

  /* the page answers, and goes where it is scrolled to: a question that has no room must not be put up over and over */
  const consentSpace = (page) => page.evaluate(() => document.documentElement.style.getPropertyValue("--consent-space"));
  const goesDown = async (page) => {
    await scrollToBeat(page, "nature");
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#nature");
  };
  for (const [width, height] of [[667, 331], [640, 300]]) {
    test(`on a first visit at ${width}x${height}, where the question has no room, there is none, and the page goes on as ever`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await visit(page, { first: true });
      await banner(page).getByRole("button", { name: "Decline" }).click();
      await waitForFrames(page, 20);
      await expect(question(page)).toHaveCount(0);
      expect(await consentSpace(page)).toBe("");
      expect([await askedTimes(page), await stored(page)]).toEqual([0, null]);
      await goesDown(page);
    });
  }

  test("a phone that is turned while the question is up has it only as long as there is room, and again once it is turned back", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await visit(page);
    await expect(question(page)).toBeVisible();
    await page.setViewportSize({ width: 667, height: 331 });
    await expect(question(page)).toHaveCount(0);
    await waitForFrames(page, 20);
    await expect(question(page)).toHaveCount(0);
    expect(await consentSpace(page)).toBe("");
    await page.evaluate(() => { document.querySelector("#storyStatus").textContent = ""; });
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(question(page)).toBeVisible();
    await expect(page.locator("#storyStatus"), "it is said once").toHaveText("");
    await page.setViewportSize({ width: 667, height: 331 });
    await expect(question(page)).toHaveCount(0);
    await goesDown(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await waitForFrames(page, 20);
    await expect(question(page), "who has set off is asked no more").toHaveCount(0);
  });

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
    if (name === "start") {
      await expect(page.locator(".site-head").getByRole("link", { name: "The Ledger" })).toBeVisible();
      await expect.poll(() => page.locator(".story-still img").evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    }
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
  for (const name of ["start", "trees", "cows", "tag", "news"]) {
    test(`snapshot: homepage story, ${name} stop, dark colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await shot(page, name, `homepage-story-${name}-dark.png`);
    });
  }
  // A device that could have the forest, which does not arrive: the page has been laid out for it, and is read plain from then on.
  for (const [name, colorScheme] of [["start", "light"], ["trees", "light"], ["trees", "dark"], ["cows", "light"]]) {
    test(`snapshot: homepage story, ${name} stop once the forest has failed to arrive, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(() => { window.__homeForest3dForce = true; });
      await page.route("**/assets/home/forest-3d.js", (route) => route.fulfill({ status: 404, body: "" }));
      await page.goto("/");
      await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
      await expect(page.locator("html")).toHaveClass(/\bstory-3d\b/);
      // The failed engine leaves the journey's shared card in place. Its stops can overlap and all
      // be "seen", even while Leytonstone or Woodford is the one the reader can actually see.
      if (name === "cows") await scrollToStop(page, name);
      else await scrollFallback(page, name);
      await picturesIn(page.locator(".story-still"));
      await picturesIn(stop(page, name));
      if (name === "cows") {
        const heading = stop(page, name).getByRole("heading", { name: "Want to find the cows?" });
        await expect(heading).toBeInViewport({ ratio: 1 });
        // Wait for the shared card's slide to finish, and check the heading is not behind another stop.
        await expect.poll(() => heading.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
            && !el.closest("[data-each]").getAnimations({ subtree: true }).some((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity && a.playState === "running");
        })).toBe(true);
      }
      await expect(page).toHaveScreenshot(`homepage-story-${name}-plain-${colorScheme}.png`, { caret: "hide" });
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
  for (const [what, name, colorScheme] of [["finds", "food", "light"], ["finds", "food", "dark"]]) {
    test(`snapshot: homepage story, the ${what} card with its tabs, ${colorScheme} colour scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await withForest(page);
      await scrollToStop(page, name);
      await page.mouse.move(1, 1);
      await picturesIn(page.locator(".stop-turns.here"));
      await expect(page).toHaveScreenshot(`homepage-story-${what}-tabs-${colorScheme}.png`, { caret: "hide" });
    });
  }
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
    /* with reduced motion the journey's card goes past whole where the banner leaves too little room for its tallest stop */
    const past = await stop(page, "trees").evaluate((el) => !!el.closest(".is-tall"));
    await expect.poll(async () => {
      if (past && !await reach(page, "trees")) await page.evaluate(() => scrollBy({ top: 20, behavior: "instant" }));
      return reach(page, "trees");
    }, { intervals: [50] }).toBe(true);
    await picturesIn(stop(page, "trees"));
    await expect(page).toHaveScreenshot("homepage-story-trees-first-visit.png", { caret: "hide" });
  });
});

/* "The map should move up first before the panel scrolls over it. We don't want the panel scrolling over it." (the owner, 30 Dec 2026) */
test.describe("where the cards come up under the forest", () => {
  /* once the page has drawn itself where it is now: how much of the screen's foot the coming card has, how much of it the camera leaves free, and what else there is to see */
  const cameraAt = async (page, card) => {
    await waitForFrames(page, 3);
    return page.evaluate((card) => {
      const el = document.querySelector(card);
      const spared = parseFloat(el.style.getPropertyValue("--spare")) || 0;
      const head = Math.min(...[el, ...el.querySelectorAll(".join-art > *")].map((one) => one.getBoundingClientRect()).filter(({ height }) => height).map(({ top }) => top)) + spared;
      const { mix: [a, b, t], names } = window.__forest.look;
      /* the forest goes up with the story's end, where that is above the screen's foot */
      const gone = innerHeight - document.querySelector(".story-back").getBoundingClientRect().bottom;
      return { taken: Math.max(0, Math.round(innerHeight - head)), free: Math.round(a[2].bottom + (b[2].bottom - a[2].bottom) * t + gone), names, step: Number(document.querySelector(".story").matches(".is-away")) };
    }, card);
  };
  const NATURE = ".stop-turns > .turns-card";
  const share = (all, n) => Array.from({ length: n + 1 }, (_, i) => Math.round((all * i) / n));

  for (const [width, height] of [[390, 844], [390, 664], [360, 640], [768, 1024]]) {
    test(`at ${width}x${height} the land goes up ahead of the first card, and comes down behind it, by the page's own scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await withMotion(page);
      await page.clock.runFor(3000);
      const down = [];
      for (const y of share(height * 0.8, 16)) {
        await scrollPage(page, y);
        const at = await cameraAt(page, NATURE);
        expect(at.free, `the land's foot is clear of the card at ${y}`).toBeGreaterThanOrEqual(at.taken + (y ? 8 : 0));
        if (down.length) expect(Math.abs(at.free - down.at(-1).free), `and there is no jump at ${y}`).toBeLessThan(height * 0.12);
        down.push({ y, ...at });
      }
      expect(down.at(-1).taken, "the card is there").toBeGreaterThan(height * 0.3);
      for (const { y, free } of [...down].reverse().slice(3)) {
        await scrollPage(page, y);
        expect(Math.abs((await cameraAt(page, NATURE)).free - free), `the land is where it was at ${y}`).toBeLessThanOrEqual(2);
      }
    });
  }

  test("the towns' names and what there is to press at the opening's foot go as the page sets out, and are back at the top", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withMotion(page);
    await page.clock.runFor(3000);
    const cue = page.locator(".set-off .cue");
    /* with a mouse only the town pointed at has its name up, and that may stay */
    const gone = (await hasMouse(page)) ? 1 : 0;
    expect((await cameraAt(page, NATURE)).names).toBe(1);
    expect(await seenOf(cue)).toBe(1);
    await scrollPage(page, 60);
    await page.clock.runFor(600);
    expect((await cameraAt(page, NATURE)).names).toBe(gone);
    await expect.poll(() => seenOf(cue)).toBe(0);
    await scrollPage(page, 0);
    await page.clock.runFor(600);
    expect((await cameraAt(page, NATURE)).names).toBe(1);
    await expect.poll(() => seenOf(cue)).toBe(1);
  });

  test("what there is to press at the opening's foot can be seen for as long as the keyboard is on it, however far the page has set out", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withMotion(page);
    await page.clock.runFor(3000);
    await page.keyboard.press("Tab");
    for (const [name, control] of [["Scroll to explore", page.locator(".set-off .cue")], ["the button beside it", page.locator(".pilot .halt")]]) {
      await scrollPage(page, 60);
      await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
      await page.clock.runFor(600);
      await expect.poll(() => seenOf(control), name).toBe(0);
      await control.evaluate((el) => el.focus({ preventScroll: true }));
      await expect(control).toBeFocused();
      await page.clock.runFor(600);
      expect(await page.evaluate(() => scrollY)).toBe(60);
      await expect.poll(() => seenOf(control), name).toBe(1);
      expect(await control.evaluate((el) => getComputedStyle(el).pointerEvents), name).toBe("auto");
    }
  });

  test("the journey's buttons are there once the headline has made room for them, and never over it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withMotion(page);
    const pilot = page.locator(".pilot");
    for (const y of share(400, 10)) {
      await scrollPage(page, y);
      await page.clock.runFor(1200);
      const [words, buttons] = await Promise.all([page.locator(".hero-intro").boundingBox(), pilot.boundingBox()]);
      if (y && words.y + words.height > buttons.y + buttons.height && words.y < buttons.y + buttons.height) expect(await seenOf(pilot), `at ${y}`).toBeLessThan(0.05);
    }
    expect(await seenOf(pilot), "Pause is there with the first card").toBe(1);
  });

  test("with reduced motion the land is up in its place by the time that the first card would touch it, and moves only once", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withForest(page);
    await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
    const free = [];
    for (const y of share(675, 16)) {
      await scrollPage(page, y);
      const at = await cameraAt(page, NATURE);
      expect(at.free, `at ${y}`).toBeGreaterThanOrEqual(at.taken + (y ? 8 : 0));
      free.push(at.free);
    }
    expect(new Set(free).size, "it is in the opening's place, and then in the first stop's").toBe(2);
  });

  test("the sign-up has the land go up and out ahead of it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withMotion(page);
    await scrollToBeat(page, "filters", 3000);
    const from = await page.evaluate(() => scrollY);
    const to = await page.evaluate(() => document.querySelector('.stop[data-stop="news"]').closest(".story-stops > *").getBoundingClientRect().top + scrollY);
    for (const y of share(to - from, 16)) {
      await scrollPage(page, from + y);
      const at = await cameraAt(page, '.stop[data-stop="news"] :has(> .join-art)');
      expect(at.free, `at ${y}`).toBeGreaterThanOrEqual(at.taken + (at.taken ? 8 : 0));
    }
  });

  for (const [when, route] of /** @type {const} */ ([["on its way", () => {}], ["not to come", (r) => r.abort()]])) {
    test(`the still picture goes up ahead of the first card too while the 3D is ${when}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.addInitScript(() => { window.__homeForest3dForce = true; localStorage.setItem("ff-location-v1", "declined"); });
      await page.route("**/assets/home/forest-3d.js", route);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      const img = page.locator(".story-still img");
      await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0 && el.getAnimations().every((a) => a.playState === "finished"))).toBe(true);
      if (when === "not to come") await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
      for (const y of share(675, 12)) {
        await scrollPage(page, y);
        await waitForFrames(page, 3);
        const [foot, head] = await page.evaluate(([stills, card]) => {
          const el = document.querySelector(".story-still img");
          const [, shape] = /forest-(phone|tall|wide)/.exec(el.currentSrc);
          const { top, height } = el.getBoundingClientRect();
          const on = document.querySelector(card);
          return [top + stills.forest[shape].boxes[0][3] * height, on.getBoundingClientRect().top + (parseFloat(on.style.getPropertyValue("--spare")) || 0)];
        }, [STILLS, when === "not to come" ? '.stop[data-stop="nature"] .stop-card' : NATURE]);
        expect(foot, `the land's foot is above the card at ${y}`).toBeLessThan(head);
      }
    });
  }

  /* the card that `name` is on, and how far down the page it is where the next one begins to come up */
  const cardOf = (page, name) => page.locator(`.story-stops > *`).filter({ has: page.locator(`xpath=self::*[@data-stop="${name}"] | .//*[@data-stop="${name}"]`) }).locator("xpath=./*[contains(concat(' ', @class, ' '), ' stop-card ') or contains(concat(' ', @class, ' '), ' turns-card ')]").first();
  /* `way` px past the card's place of rest: the last place at which it is still held in view, or for a stop that is short of a screen, where that stop is at the screen's top */
  const pastRest = async (page, card, way) => {
    const held = await card.evaluate((el) => Math.round(el.parentElement.getBoundingClientRect().bottom + scrollY - Math.min(innerHeight, el.parentElement.offsetHeight)));
    await scrollPage(page, held + way);
    await waitForFrames(page, 3);
  };
  for (const calm of [false, true]) {
    test(`a card that has been read is gone before it goes up over the land, and is back in the same way${calm ? ", with reduced motion too" : ""}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await (calm ? withForest(page) : withMotion(page));
      for (const name of ["nature", "cows", "tag", "filters"]) {
        const card = cardOf(page, name);
        await scrollToBeat(page, name);
        const down = [];
        for (const way of [0, 10, 24, 40, 64, 120, 240]) {
          await pastRest(page, card, way);
          down.push([way, await seenOf(card)]);
        }
        expect(down[0][1], `${name} is there for as long as it is held`).toBe(1);
        for (const [way, is] of down) {
          if (way === 10) expect(is, `${name}, where a page has stopped a few px on`).toBe(1);
          if (way === 24) { expect(is, `${name} is on its way out`).toBeLessThan(1); expect(is).toBeGreaterThan(0.3); }
          if (way >= 40) expect(is, `${name}, ${way}px up`).toBeLessThan(0.3);
          if (way >= 64) expect(is, `${name}, ${way}px up`).toBe(0);
        }
        for (const [way, is] of [...down].reverse()) {
          await pastRest(page, card, way);
          if (way > 10) expect(await seenOf(card), `${name} on the way back at ${way}`).toBeCloseTo(is, 1);
          else await expect.poll(async () => { if (!calm) await page.clock.runFor(200); return seenOf(card); }, `${name} is back`).toBe(1);
        }
      }
    });
  }

  test("a card that is gone takes no taps, and one that is held does", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withForest(page);
    const card = cardOf(page, "filters");
    const link = card.getByRole("link", { name: "Open the map" });
    const hit = () => link.evaluate((el) => { const { left, top, width, height } = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(left + width / 2, top + height / 2)); });
    await scrollToBeat(page, "filters");
    await pastRest(page, card, 0);
    expect(await hit()).toBe(true);
    await pastRest(page, card, 70);
    expect(await hit()).toBe(false);
  });

  test("the card with the keyboard's place in it stays in sight, whatever way the page goes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withForest(page);
    const card = cardOf(page, "filters");
    await scrollToBeat(page, "filters");
    const link = card.getByRole("link", { name: "Open the map" });
    await page.keyboard.press("Tab");
    await link.focus();
    await expect(link).toBeFocused();
    await pastRest(page, card, 100);
    await expect.poll(() => seenOf(link)).toBe(1);
  });

  test("the journey's card stays from station to station", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await withForest(page);
    const card = cardOf(page, "cows");
    for (const name of ["leytonstone", "woodford", "cows"]) {
      await scrollToBeat(page, name);
      await waitForFrames(page, 3);
      await expect.poll(() => seenOf(card), name).toBe(1);
    }
  });

  test("a card taller than the screen is there until its foot has been read", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 360 });
    await withForest(page);
    const card = page.locator(".story-stops > .is-tall:not(:last-child) > :is(.stop-card, .turns-card)").first();
    await expect(card).toHaveCount(1);
    for (const up of [0, 40, 90]) {
      await scrollPage(page, await card.evaluate((el, up) => el.getBoundingClientRect().bottom + scrollY - innerHeight + up, up));
      await waitForFrames(page, 3);
      await expect.poll(() => seenOf(card), `its foot is ${up}px up the screen`).toBe(1);
    }
  });

  test("beside the forest, and on a page without the 3D, a card goes as it did", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await withForest(page);
    await scrollToBeat(page, "tag");
    await scrollNear(page, "walks", 0.8);
    await waitForFrames(page, 3);
    await expect.poll(() => seenOf(cardOf(page, "tag"))).toBe(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/assets/home/forest-3d.js", (r) => r.abort());
    await page.reload();
    await expect(page.locator(".story")).toHaveClass(/\bis-plain\b/);
    await scrollNear(page, "walks", 0.75);
    await waitForFrames(page, 3);
    await expect.poll(() => seenOf(cardOf(page, "tag"))).toBe(1);
  });
});

test.describe("the homepage story: the journey and the ending", () => {
  const stageOn = (page) => page.evaluate(() => {
    const beat = document.querySelector(".story-stops > .here");
    return (beat.matches(".stop") ? beat : beat.querySelector(".stop.here")).dataset.stop;
  });
  /* how long the clock is wound until the journey has gone on from `name` */
  async function stays(page, name) {
    let ms = 0;
    for (; ms < 30000 && await stageOn(page) === name; ms += 250) await page.clock.runFor(250);
    return ms;
  }

  for (const [name, next, most] of [["train", "leytonstone", 7500], ["leytonstone", "woodford", 7500]]) {
    test(`the journey does not linger on the ${name} stop: it goes on within ${most / 1000} seconds`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.clock.install();
      await withForest(page);
      await expect(page.locator(".story")).toHaveClass(/\bis-covered\b/);
      await pause(page);
      /* come to by the journey's own button, so that it goes on by itself */
      await page.locator(".play").click();
      for (let i = 0; i < 600 && await stageOn(page) !== name; i++) await page.clock.runFor(250);
      await page.mouse.move(1, 1);
      expect(await stays(page, name)).toBeLessThanOrEqual(most);
      expect(await stageOn(page)).toBe(next);
    });
  }

  test("on the way in by train the card names the forest by the line, each with its walk from the station", async ({ page }) => {
    await withForest(page);
    const near = page.locator("[data-stop=train] .by-line li");
    await expect(near).toHaveText([/Hollow Ponds\s+\d+ min walk from Leytonstone/, /Knighton Wood\s+\d+ min walk from Buckhurst Hill/]);
  });
});
