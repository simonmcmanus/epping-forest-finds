// @ts-check
// The Christmas robin: between 24 December and 5 January a robin lands on the Nearby panel while snow falls once.
// The app leaves it out under browser automation (the rest of the suite runs on real dates), so these specs opt in.
const { test, expect } = require("@playwright/test");
const { goNearbyOpen, mockCowApi, settleMapIconsAndDraw, setup, skipOnboarding, waitForUiToSettle, steadyConnection } = require("./helpers");
const { openPlacesList } = require("./helpers");

const IN_SEASON = new Date("2026-12-28T12:00:00Z");
const OUT_OF_SEASON = new Date("2027-01-06T12:00:00Z");

async function open(page, { date = IN_SEASON, path = "/nearby", timers = false } = {}) {
  // With `timers`, the page's clock can be moved on to the robin's next visit.
  if (timers) await page.clock.install({ time: date });
  else await page.clock.setFixedTime(date);
  await page.addInitScript(() => { window.__ffChristmasRobinOn = true; });
  await setup(page, path);
}

const robin = (page) => page.getByRole("button", { name: "Christmas robin" });
const snow = (page) => page.locator(".christmas-snow");

// Feet on the panel's top edge (the phone's bottom sheet), or tucked into its top corner (the side panel).
// Both boxes are read in one call, so they are from the same frame and a busy machine has only one trip to make.
async function expectPerched(page) {
  await expect.poll(() => page.evaluate(() => {
    const button = document.querySelector(".christmas-robin");
    if (!button?.checkVisibility({ visibilityProperty: true })) return false;
    const bird = button.getBoundingClientRect();
    const panel = document.getElementById("inspector").getBoundingClientRect();
    const vertical = window.innerWidth <= 760 ? Math.abs(bird.bottom - panel.top) : Math.abs(bird.top - panel.top - 4);
    const onRight = bird.left > panel.left + panel.width / 2 && bird.right <= panel.right;
    return vertical <= 2 && onRight;
  })).toBe(true);
}

// The beak is on the title's lettering: it reaches the last letter, at a height within the first line.
const beakOnTitle = () => {
  const beak = document.querySelector(".christmas-robin-beak").getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(document.getElementById("inspectorTitle"));
  const line = range.getClientRects()[0];
  const y = beak.top + beak.height / 2;
  return beak.left <= line.right - 1 && beak.right > line.right - 4 && y > line.top && y < line.bottom;
};
const visiting = (page) => page.locator(".christmas-robin.is-visiting");
// Steps the flight in progress through `duration` ms, paused, and notes at each step where the title's lettering is and
// what is drawn at the tip of the beak (the point of the artwork at 43.2, 12).
const stepFlight = (page, duration) => page.evaluate((total) => {
  const title = document.getElementById("inspectorTitle");
  const beak = document.querySelector(".christmas-robin-beak");
  const range = document.createRange();
  range.selectNodeContents(title);
  beak.style.pointerEvents = "visiblePainted"; // so a hit at the tip means the beak itself is on top there
  const animations = () => document.getAnimations().filter((a) => a.effect?.target?.closest?.(".christmas-robin, #inspectorTitle"));
  const flight = animations();
  flight.forEach((a) => a.pause());
  const titleAt = new Set();
  const covered = [];
  let onScreen = 0;
  for (let time = 0; time <= total; time += 50) {
    flight.forEach((a) => { a.currentTime = time; });
    const line = range.getClientRects()[0];
    titleAt.add(`${line.left.toFixed(1)},${line.top.toFixed(1)}`);
    const tip = new DOMPoint(43.2, 12).matrixTransform(beak.getScreenCTM());
    if (tip.x >= window.innerWidth || tip.y < 0) continue; // still flying in from off the screen
    onScreen += 1;
    const hit = document.elementFromPoint(tip.x, tip.y);
    if (hit !== beak) covered.push(`${time}ms: ${hit?.closest("[id], [class]")?.id || hit?.getAttribute("class")}`);
  }
  beak.style.pointerEvents = "";
  flight.forEach((a) => a.play());
  return { titlePositions: titleAt.size, covered, onScreen: onScreen > total / 100 };
}, duration);
const clearFlight = { titlePositions: 1, covered: [], onScreen: true };
// How far the drawn robin is from its button, which never leaves the perch.
const awayFromPerch = (page) => page.evaluate(() => {
  const button = document.querySelector(".christmas-robin").getBoundingClientRect();
  const bird = document.querySelector(".christmas-robin svg").getBoundingClientRect();
  return Math.abs((bird.left + bird.width / 2) - (button.left + button.width / 2));
});

// The robin's performances (taking off, swooping back, hopping along) are over in under a second, so each is held as it
// starts and stepped through by hand.
const holdPerformances = (page) => page.evaluate(() => {
  document.addEventListener("animationstart", (event) => {
    if (!/^christmas-robin-(leave|return|cross)$/.test(event.animationName)) return;
    if (window.__robinHeld === event.animationName) return; // stepped back into it, or played on
    // Kept, as a paused one stepped past its end is no longer listed, and would be left paused.
    window.__robinMoving = document.querySelector(".christmas-robin").getAnimations({ subtree: true });
    window.__robinMoving.forEach((a) => a.pause());
    window.__robinHeld = event.animationName;
  }, true);
});
const heldPerformance = (page, name) => page.waitForFunction((wanted) => /** @type {any} */ (window).__robinHeld === wanted, name);
// Only what is still held is played on: playing an animation the app has dropped would bring it back for good.
const playPerformance = (page) => page.evaluate(() => window.__robinMoving.filter((a) => a.playState === "paused").forEach((a) => a.play()));
const birdBox = (page) => page.evaluate(() => document.querySelector(".christmas-robin svg").getBoundingClientRect().toJSON());
// Where the bird's drawing is at each time of the held performance, and whether a tap on it there would reach the robin.
const birdAt = (page, times) => page.evaluate((list) => list.map((time) => {
  window.__robinMoving.forEach((a) => { a.currentTime = time; });
  const box = document.querySelector(".christmas-robin-flight").getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return { ...document.querySelector(".christmas-robin svg").getBoundingClientRect().toJSON(), tappable: Boolean(hit?.closest(".christmas-robin")) };
}), times);
// Every performance is over: nothing moving, and no class of one left behind.
async function expectAtRest(page) {
  await expect(page.locator(".christmas-robin:is(.is-leaving, .is-returning, .is-crossing)")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.querySelector(".christmas-robin").getAnimations({ subtree: true }).length)).toBe(0);
}

// Performances are short, so their starts are recorded in the page rather than looked for by a class still being there.
const recordMoves = (page) => page.evaluate(() => {
  window.__robinMoves = [];
  document.addEventListener("animationstart", (event) => window.__robinMoves.push(event.animationName), true);
});
// Waits until `times` animations matching `pattern` have started since recordMoves.
const moveStarted = (page, pattern, times = 1) => page.waitForFunction(
  ([source, count]) => window.__robinMoves.filter((name) => new RegExp(source).test(name)).length >= count,
  [pattern, times],
);

// Holds the sheet's slide at its start when the window next changes size.
const holdSheetSlide = (page) => page.evaluate(() => {
  window.addEventListener("resize", () => {
    window.__sheetSlide = document.getElementById("inspector").getAnimations();
    window.__sheetSlide.forEach((a) => a.pause());
  }, { once: true });
});

// Beside the side panel (the desktop layout), not on the bottom sheet.
const sideLayout = (page) => page.viewportSize().width > 760;

async function openSettled(page) {
  await open(page, { timers: true });
  await expect(snow(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(robin(page)).not.toHaveClass(/is-arriving/);
  await waitForUiToSettle(page);
  await restartVisitSchedule(page);
}

// The page's clock also runs by itself, so a slow run can be most of the way to the first visit, or past it, by now.
// A visit that was due starts its count again here, and only fastForward brings it on.
// A visit already in flight is ended first, so the robin is back on its perch.
async function restartVisitSchedule(page) {
  await page.evaluate(() => {
    clearTimeout(christmasRobin.fidgetTimer); // its little gestures come at random; tests of them do not settle this way
    if (!christmasRobin.timer) return; // never scheduled: leave that for the test to find
    christmasRobinEndVisit();
    christmasRobin.visits = 0;
    christmasRobinSchedule(CHRISTMAS_ROBIN_FIRST_VISIT_MS);
  });
}
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("the robin flies in to the Nearby panel while snow falls once, then nothing is left moving", async ({ page }) => {
    // The snow is gone within seconds, so it is recorded in the page as it appears rather than polled for.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        const layer = document.querySelector(".christmas-snow");
        if (!layer) return;
        Object.assign(window, { __snowPointerEvents: getComputedStyle(layer).pointerEvents });
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await open(page);
    const fell = await page.waitForFunction(() => /** @type {any} */ (window).__snowPointerEvents);
    expect(await fell.jsonValue()).toBe("none");
    await expect(snow(page)).toHaveCount(0, { timeout: 15_000 });
    await expectPerched(page);
    await expect.poll(() => page.evaluate(() => document.querySelector(".christmas-robin").getAnimations({ subtree: true }).length)).toBe(0);
    const size = await robin(page).boundingBox();
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);

    // The same session does not get the flight or the snow again.
    await page.reload();
    await expect(robin(page)).toBeVisible();
    await expect(robin(page)).not.toHaveClass(/is-arriving/);
    await expect(snow(page)).toHaveCount(0);
  });

  test("on a later open the perched robin rises with the panel, with no gap under it", async ({ page }) => {
    await open(page);
    // The first open's arrival has played once the session is marked (the snow itself may already be gone).
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("ff-christmas-robin-seen"))).toBe("1");
    // The rise is slowed, so the robin is certainly measured while the panel is still on its way up.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.head) return;
        const style = document.createElement("style");
        style.textContent = ":root{--motion-screen:20000ms !important}";
        document.head.prepend(style);
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    const sample = await page.waitForFunction(() => {
      const bird = document.querySelector(".christmas-robin");
      const panel = document.getElementById("inspector");
      if (!bird || getComputedStyle(bird).visibility !== "visible") return null;
      const birdBox = bird.getBoundingClientRect();
      const panelBox = panel.getBoundingClientRect();
      // Feet on the bottom sheet's top edge, or tucked into the side panel's top corner.
      const gap = window.innerWidth <= 760 ? panelBox.top - birdBox.bottom : birdBox.top - panelBox.top - 4;
      return { gap, rising: panel.getAnimations().some((a) => a.id === "entrance" && a.playState === "running") };
    });
    const { gap, rising } = await sample.jsonValue();
    expect(rising).toBe(true);
    expect(Math.abs(gap)).toBeLessThanOrEqual(2);
  });

  test("the flight and snow wait until the Map setup card is closed", async ({ page }) => {
    await open(page, { path: "/nearby/filter" });
    const card = page.locator("#onboardingOverlay");
    await expect(card).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expect(snow(page)).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem("ff-christmas-robin-seen"))).toBeNull();

    await card.locator(".onboarding-close").click();
    await expect(card).toBeHidden();
    await expect(snow(page)).toBeAttached();
    await expectPerched(page);
    // The consent card does not hold the arrival: it never covers the robin.
    const banner = await page.locator("#consentBanner").boundingBox();
    const bird = await robin(page).boundingBox();
    if (banner) {
      const apart = bird.x >= banner.x + banner.width || banner.x >= bird.x + bird.width
        || bird.y >= banner.y + banner.height || banner.y >= bird.y + bird.height;
      expect(apart).toBe(true);
    }
  });

  test("the robin faces left, into the screen, and flies in from above and to the right of its perch", async ({ page }) => {
    // The flight is short, so its two ends are measured in the page the moment it starts.
    await page.addInitScript(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-fly") return;
        const flight = /** @type {Element} */ (event.target);
        const [fly] = flight.getAnimations();
        const at = () => { const box = flight.getBoundingClientRect(); return { x: box.x, y: box.y }; };
        fly.pause();
        fly.currentTime = 0;
        const start = at();
        fly.finish();
        Object.assign(window, { __robinFlight: { start, end: at() } });
      }, true);
    });
    await open(page);
    const measured = await page.waitForFunction(() => /** @type {any} */ (window).__robinFlight);
    const { start, end } = await measured.jsonValue();
    expect(start.x).toBeGreaterThan(end.x);
    expect(start.y).toBeLessThan(end.y);

    // The yellow beak is the robin's leading edge.
    const beak = await robin(page).locator(".christmas-robin-beak").boundingBox();
    const bird = await robin(page).locator("svg").boundingBox();
    expect(beak.x + beak.width / 2).toBeLessThan(bird.x + bird.width / 4);
  });

  test("a flight cut short because the perch is taken does not play again later", { tag: "@desktop" }, async ({ page }) => {
    // Held at its start, so the perch is certainly taken while it is still flying.
    await page.addInitScript(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-fly") return;
        document.querySelector(".christmas-robin").getAnimations({ subtree: true }).forEach((a) => a.pause());
        window.__robinHeld = true;
      }, true);
    });
    await open(page, { timers: true });
    await page.waitForFunction(() => /** @type {any} */ (window).__robinHeld);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      const box = document.querySelector(".christmas-robin").getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "inTheWay";
      button.setAttribute("aria-label", "In the way");
      Object.assign(button.style, { position: "fixed", left: "0", top: `${box.top}px`, width: "100vw", height: `${box.height}px`, zIndex: "50" });
      document.body.append(button);
    });
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expect(page.locator(".christmas-robin")).not.toHaveClass(/is-arriving/);
    await page.evaluate(() => document.getElementById("inTheWay").remove());
    await expectPerched(page);
    // Its swoop back ends, and the arrival is not part of it.
    await expect.poll(() => page.evaluate(() => document.querySelector(".christmas-robin").getAnimations({ subtree: true }).length)).toBe(0);
    await page.clock.fastForward(9_000);
    await expect(visiting(page)).toHaveCount(1);
  });

  test("tapping the robin makes it hop and turn round", async ({ page }) => {
    await openSettled(page);
    // A visit to the title turns a tapped robin back before it sets off, so none may fall due between the taps and the looks.
    await page.evaluate(() => clearTimeout(christmasRobin.timer));
    const facing = () => page.locator(".christmas-robin-face").evaluate((el) => getComputedStyle(el).transform);
    const before = await facing();
    // The hop is over in under half a second, so it is recorded in the page rather than polled for.
    await robin(page).evaluate((el) => {
      new MutationObserver(() => { if (el.classList.contains("is-hopping")) el.dataset.hopped = "yes"; })
        .observe(el, { attributes: true, attributeFilter: ["class"] });
    });
    await robin(page).click();
    await expect(robin(page)).toHaveAttribute("data-hopped", "yes");
    await expect(robin(page)).not.toHaveClass(/is-hopping/);
    await expect.poll(facing).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    expect(before).not.toBe("matrix(-1, 0, 0, 1, 0, 0)");
    await robin(page).click();
    await expect.poll(facing).toBe("none");
  });

  test("the resting robin fidgets cheekily at odd moments, and a tap on it still lands", { tag: "@desktop" }, async ({ page }) => {
    await open(page, { timers: true });
    await expect(snow(page)).toHaveCount(0, { timeout: 15_000 });
    await expect(robin(page)).not.toHaveClass(/is-arriving/);
    await waitForUiToSettle(page);
    await recordMoves(page);
    const gestures = () => page.evaluate(() => [...new Set(window.__robinMoves.filter((name) => /-(tilt|skip|side-eye|flick)$/.test(name)))]);
    // Never the same one twice running, so a few of them are sure to show more than one.
    await expect(async () => {
      await page.clock.fastForward(12_000);
      expect((await gestures()).length).toBeGreaterThanOrEqual(2);
    }).toPass({ timeout: 20_000 });
    // Whatever he is doing, his button stays put and takes the tap.
    await expectPerched(page);
    await robin(page).click();
    await expect(robin(page)).toHaveClass(/is-turned/);
  });

  // Safari cuts a moving drawing off at the edge of its svg, whatever `overflow` says, and no other browser does. So
  // rather than the picture, the drawing's own room is looked at here: every shape, all through every move.
  test("no part of the robin ever reaches past the edge of its own drawing, where Safari would cut it off", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    const { moves, outside } = await page.evaluate(() => {
      const button = document.querySelector(".christmas-robin");
      const svg = button.querySelector("svg");
      const shapes = [...svg.querySelectorAll("path, circle")];
      const found = { moves: new Set(), outside: new Set() };
      const look = (pose) => {
        const room = svg.getBoundingClientRect();
        for (const shape of shapes) {
          const box = shape.getBoundingClientRect();
          const past = Math.max(room.left - box.left, room.top - box.top, box.right - room.right, box.bottom - room.bottom);
          if (past > 0.01) found.outside.add(`${shape.getAttribute("class") || shape.getAttribute("fill") || "legs"}, ${pose}`);
        }
      };
      // Each is played by its class alone and stepped through in one go, so the app never sees it.
      for (const turned of [false, true]) {
        button.classList.toggle("is-turned", turned);
        button.getAnimations({ subtree: true }).forEach((a) => a.finish());
        look(`standing${turned ? ", turned" : ""}`);
        for (const move of ["is-arriving", "is-hopping", "is-visiting", "is-leaving", "is-returning", "is-returning is-recalled", "is-returning is-recalled is-rightward", "is-crossing", "is-tilting", "is-skipping", "is-side-eyeing", "is-flicking"]) {
          button.classList.add(...move.split(" "));
          const playing = button.getAnimations({ subtree: true });
          playing.forEach((a) => { a.pause(); found.moves.add(a.animationName); });
          const end = Math.max(...playing.map((a) => Number(a.effect.getComputedTiming().endTime)));
          for (let time = 0; time <= end; time += 10) {
            playing.forEach((a) => { a.currentTime = time; });
            look(`${move}${turned ? ", turned" : ""}`);
          }
          button.classList.remove(...move.split(" "));
        }
      }
      button.classList.remove("is-turned");
      return { moves: [...found.moves], outside: [...found.outside] };
    });
    // The ones that bend the bird itself were all looked at.
    expect(moves).toEqual(expect.arrayContaining(["peck", "flap", "crouch", "land", "tilt", "side-eye", "flick"].map((name) => `christmas-robin-${name}`)));
    expect(outside).toEqual([]);
  });

  test("the robin stands with its feet in the middle of its button's foot, either way round, and widens nothing", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    const feet = (turned) => page.evaluate((away) => {
      const button = document.querySelector(".christmas-robin");
      button.classList.toggle("is-turned", away);
      button.getAnimations({ subtree: true }).forEach((a) => a.finish());
      const legs = button.querySelector("svg path").getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { left: legs.left - box.left, right: box.right - legs.right, foot: box.bottom - legs.bottom, width: box.width, height: box.height };
    }, turned);
    const standing = { left: 14, right: 16, foot: 1, width: 44, height: 44 };
    const near = (value) => Object.fromEntries(Object.entries(value).map(([name, px]) => [name, expect.closeTo(px, 0)]));
    expect(await feet(false)).toEqual(near(standing));
    expect(await feet(true)).toEqual(near({ ...standing, left: 16, right: 14 }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });

  test("the whole robin, beak first, is drawn over everything as it flies in", { tag: "@desktop" }, async ({ page }) => {
    // Held at its start, so every step of the arrival can be looked at.
    await page.addInitScript(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-fly") return;
        document.querySelector(".christmas-robin").getAnimations({ subtree: true }).forEach((a) => a.pause());
        window.__robinHeld = true;
      }, true);
    });
    await open(page);
    await page.waitForFunction(() => /** @type {any} */ (window).__robinHeld);
    await waitForUiToSettle(page);
    expect(await stepFlight(page, 2750)).toEqual(clearFlight);
  });

  test("the title stays still while the robin pecks it, and the beak is never behind anything", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    // Held at its start: a visit is over in seconds, too soon on a busy machine to be sure of looking at it in time.
    await page.evaluate(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-visit-out") return;
        document.querySelector(".christmas-robin").getAnimations({ subtree: true }).forEach((a) => a.pause());
        window.__robinHeld = true;
      }, true);
    });
    await page.clock.fastForward(9_000);
    await page.waitForFunction(() => /** @type {any} */ (window).__robinHeld);
    await expect(visiting(page)).toHaveCount(1);
    expect(await stepFlight(page, 2500)).toEqual(clearFlight);
  });

  test("the robin keeps its desktop corner when the title is set a little wider", { tag: "@desktop" }, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) <= 760, "the phone's robin stands above the sheet, clear of the title");
    await open(page);
    await expectPerched(page);
    await waitForUiToSettle(page);
    // A wider system font, stood in for by spacing the letters out until the title ends just short of the bird.
    const gap = await page.evaluate(async () => {
      const title = document.getElementById("inspectorTitle");
      const bird = document.querySelector(".christmas-robin").getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(title);
      const short = () => bird.left - range.getBoundingClientRect().right;
      for (let spacing = 0.1; short() > 5 && spacing < 4; spacing += 0.1) title.style.letterSpacing = `${spacing}px`;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return short();
    });
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThanOrEqual(5);
    await expect(robin(page)).toBeVisible();
    await expectPerched(page);
  });

  test("every now and then the robin hops to the panel title, pecks it and hops back", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await expect(visiting(page)).toHaveCount(0);
    // Turned away by a tap, it turns back on its perch before setting off, not in mid air.
    await robin(page).click();
    await expect(robin(page)).not.toHaveClass(/is-hopping/);
    await robin(page).evaluate((el) => {
      new MutationObserver((_, observer) => {
        if (!el.classList.contains("is-visiting")) return;
        observer.disconnect();
        const face = el.querySelector(".christmas-robin-face");
        el.dataset.tookOff = `${getComputedStyle(face).transform} ${face.getAnimations().length}`;
      }).observe(el, { attributes: true, attributeFilter: ["class"] });
    });
    for (const wait of [9_000, 40_000]) {
      await page.clock.fastForward(wait);
      await page.waitForFunction(beakOnTitle);
      await expect(visiting(page)).toHaveCount(0);
      expect(await awayFromPerch(page)).toBeLessThanOrEqual(1);
      await expectPerched(page);
    }
    await expect(robin(page)).toHaveAttribute("data-took-off", "none 0");
  });

  test("a tap, a minimised panel or a dialog during a visit puts the robin back on its perch", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await page.clock.fastForward(9_000);
    await page.waitForFunction(beakOnTitle);
    // A visit ends by itself after a few seconds, so each abort is read at once rather than polled for.
    // The bird itself, out on the title, takes the tap.
    const tapped = await page.evaluate(() => {
      const bird = document.querySelector(".christmas-robin svg").getBoundingClientRect();
      const hit = document.elementFromPoint(bird.left + bird.width / 2, bird.top + bird.height / 2);
      const button = /** @type {HTMLElement | null | undefined} */ (hit?.closest(".christmas-robin"));
      button?.click();
      return { onBird: Boolean(button), visiting: Boolean(document.querySelector(".christmas-robin.is-visiting")) };
    });
    expect(tapped).toEqual({ onBird: true, visiting: false });
    await expect(robin(page)).toHaveClass(/is-turned/);
    await expect.poll(() => awayFromPerch(page)).toBeLessThanOrEqual(1);
    await expect(robin(page)).not.toHaveClass(/is-hopping/);

    // Does `interrupt` end the visit in progress within two frames?
    const stillOutAfter = (interrupt) => page.evaluate(async (name) => {
      const out = () => Boolean(document.querySelector(".christmas-robin.is-visiting"));
      const before = out();
      window[name.fn](...name.args);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { before, after: out() };
    }, interrupt);
    const aborted = { before: true, after: false };

    // Only a phone's sheet can be minimised.
    if (!sideLayout(page)) {
      await page.clock.fastForward(40_000);
      await expect(visiting(page)).toHaveCount(1);
      expect(await stillOutAfter({ fn: "setInspectorMinimized", args: [true] })).toEqual(aborted);
      // No visit while there is no robin to see.
      await page.clock.fastForward(40_000);
      await expect(visiting(page)).toHaveCount(0);

      // The panel shows the robin before the app has started its swoop back, so the start is waited for first.
      await recordMoves(page);
      await page.evaluate(() => setInspectorMinimized(false));
      await moveStarted(page, "^christmas-robin-(return|cross)$");
      await expectPerched(page);
      await expectAtRest(page);
      await waitForUiToSettle(page);
    }
    await page.clock.fastForward(40_000);
    await expect(visiting(page)).toHaveCount(1);
    expect(await stillOutAfter({ fn: "openFilterSetup", args: [] })).toEqual(aborted);
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    // Nor while a dialog is open.
    await page.clock.fastForward(40_000);
    await expect(visiting(page)).toHaveCount(0);
  });

  test("the robin takes off when another screen opens, and swoops back in with Nearby", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await holdPerformances(page);
    const perch = await birdBox(page);

    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    const [start, rising, gone] = await birdAt(page, [0, 340, 700]);
    // From where it stood, up and then off the top of the screen, and never in the way of a tap.
    expect(Math.abs(start.left - perch.left)).toBeLessThanOrEqual(3);
    expect(Math.abs(start.top - perch.top)).toBeLessThanOrEqual(8);
    expect(rising.top).toBeLessThan(perch.top - 30);
    expect(gone.bottom).toBeLessThanOrEqual(0);
    expect([start.tappable, rising.tappable]).toEqual([false, false]);
    await playPerformance(page);
    await expect(page.locator(".christmas-robin")).toBeHidden();

    await goNearbyOpen(page);
    await heldPerformance(page, "christmas-robin-return");
    const [off, swooping, landed] = await birdAt(page, [0, 405, 900]);
    if (sideLayout(page)) {
      // From off the top right, and on screen well before it lands.
      expect(off.bottom).toBeLessThanOrEqual(0);
      expect(off.left).toBeGreaterThanOrEqual(page.viewportSize().width);
      expect(swooping.top).toBeGreaterThan(0);
      expect(swooping.bottom).toBeLessThan(landed.bottom - 8);
    } else {
      // On the bottom sheet, from off the left edge.
      expect(off.right).toBeLessThanOrEqual(0);
      expect(swooping.left).toBeGreaterThan(0);
      expect(swooping.right).toBeLessThan(landed.left - 30);
    }
    expect(Math.abs(landed.left - perch.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(landed.top - perch.top)).toBeLessThanOrEqual(2);
    await playPerformance(page);
    await expectAtRest(page);
    await expectPerched(page);
    // No second snow or first-visit flight.
    await expect(snow(page)).toHaveCount(0);
  });

  test("beside the side panel the robin leaves and comes back by the top right, never crossing the map", { tag: "@desktop" }, async ({ page }) => {
    test.skip(!sideLayout(page), "on the bottom sheet he flies in from the left");
    await openSettled(page);
    await holdPerformances(page);
    const perch = await birdBox(page);
    const steps = (end) => Array.from({ length: end / 50 + 1 }, (_, i) => i * 50);
    const leftmost = (path) => Math.min(...path.map((box) => box.left));
    // 1 is beak to the left, as drawn on the perch; -1 is turned to face right.
    const facingAt = (time) => page.evaluate((at) => {
      window.__robinMoving.forEach((a) => { a.currentTime = at; });
      return new DOMMatrix(getComputedStyle(document.querySelector(".christmas-robin-face")).transform).a;
    }, time);

    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    const away = await birdAt(page, steps(700));
    expect(leftmost(away)).toBeGreaterThanOrEqual(perch.left - 40);
    expect(away.at(-1).left).toBeGreaterThan(perch.left + 40);
    expect(away.at(-1).bottom).toBeLessThanOrEqual(0);
    expect(await facingAt(500)).toBeCloseTo(-1, 1);
    await playPerformance(page);
    await expect(page.locator(".christmas-robin")).toBeHidden();

    await page.click("#nearbyToggle");
    await heldPerformance(page, "christmas-robin-return");
    const home = await birdAt(page, steps(900));
    expect(leftmost(home)).toBeGreaterThanOrEqual(perch.left - 40);
    expect(home[0].bottom).toBeLessThanOrEqual(0);
    // Beak first all the way in, so there is no turning round.
    for (const time of [0, 450, 900]) expect(await facingAt(time)).toBeCloseTo(1, 1);
    await playPerformance(page);
    await expectAtRest(page);
    await expectPerched(page);
  });

  test("a window narrowed to the bottom sheet while the robin swoops back leaves him perched there", { tag: "@desktop" }, async ({ page }) => {
    test.skip(!sideLayout(page), "starts beside the side panel");
    await openSettled(page);
    const { width, height } = page.viewportSize();
    // Leaving the panel hides the robin before the app has started its take-off. Going back in that gap leaves no
    // swoop to make, so the take-off is waited for, start and finish.
    await recordMoves(page);
    await page.click("#settingsToggle");
    await moveStarted(page, "^christmas-robin-leave$");
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expectAtRest(page);
    // The swoop is held once, at its start, so the window is certainly narrowed part way through it.
    await page.evaluate(() => {
      document.addEventListener("animationstart", function hold(event) {
        if (event.animationName !== "christmas-robin-return") return;
        document.removeEventListener("animationstart", hold, true);
        window.__robinMoving = document.querySelector(".christmas-robin").getAnimations({ subtree: true });
        window.__robinMoving.forEach((a) => a.pause());
        window.__robinHeld = event.animationName;
      }, true);
    });
    await page.click("#nearbyToggle");
    await heldPerformance(page, "christmas-robin-return");

    // The panel turns into the bottom sheet at the side panel's height and slides down from there, near the top of the
    // screen. It is held at the start of that slide, so the robin certainly looks while there is no room above it.
    await recordMoves(page);
    await holdSheetSlide(page);
    await page.setViewportSize({ width: 390, height });
    await page.waitForFunction(() => window.__sheetSlide?.length);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    // Still swooping in: he has not taken off again.
    expect(await page.evaluate(() => window.__robinMoves.filter((name) => name === "christmas-robin-leave"))).toEqual([]);
    await expect(robin(page)).toBeVisible();
    await page.evaluate(() => window.__sheetSlide.forEach((a) => a.play()));
    await playPerformance(page);
    await expectAtRest(page);
    await expectPerched(page);
    expect(await page.evaluate(() => window.__robinMoves.filter((name) => name === "christmas-robin-leave"))).toEqual([]);
    await page.setViewportSize({ width, height });
    await expectAtRest(page);
    await expectPerched(page);
  });

  test("a window narrowed to the bottom sheet leaves a resting robin out until the sheet is down", { tag: "@desktop" }, async ({ page }) => {
    test.skip(!sideLayout(page), "starts beside the side panel");
    await openSettled(page);
    const { height } = page.viewportSize();
    await recordMoves(page);
    await holdSheetSlide(page);
    await page.setViewportSize({ width: 390, height });
    await page.waitForFunction(() => window.__sheetSlide?.length);
    // Part way down, with room above the sheet, and something across the screen where he is passing.
    await page.evaluate(async () => {
      const panel = document.getElementById("inspector");
      const bird = document.querySelector(".christmas-robin");
      for (let time = 0; panel.offsetTop < bird.offsetHeight + 8; time += 5) window.__sheetSlide.forEach((a) => { a.currentTime = time; });
      const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await frames();
      const box = bird.getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "inTheWay";
      button.setAttribute("aria-label", "In the way");
      Object.assign(button.style, { position: "fixed", left: "0", top: `${box.top}px`, width: "100vw", height: `${box.height}px`, zIndex: "50" });
      document.body.append(button);
      await frames();
    });
    // Nor does a title visit that falls due start from a sheet still on its way.
    await page.clock.fastForward(9_000);
    await expect(visiting(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__robinMoves.filter((name) => name.startsWith("christmas-robin")))).toEqual([]);
    await expect(robin(page)).toBeVisible();
    await page.evaluate(() => {
      document.getElementById("inTheWay").remove();
      window.__sheetSlide.forEach((a) => a.play());
    });
    await expectAtRest(page);
    await expectPerched(page);
    expect(await page.evaluate(() => window.__robinMoves.filter((name) => name === "christmas-robin-leave"))).toEqual([]);
  });

  test("a window narrowed to the bottom sheet brings a hidden robin out on the screen, never above it", { tag: "@desktop" }, async ({ page }) => {
    test.skip(!sideLayout(page), "starts beside the side panel");
    await openSettled(page);
    const { height } = page.viewportSize();
    await page.evaluate(() => {
      const box = document.querySelector(".christmas-robin").getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "inTheWay";
      button.setAttribute("aria-label", "In the way");
      Object.assign(button.style, { position: "fixed", left: "0", top: `${box.top}px`, width: "100vw", height: `${box.height}px`, zIndex: "50" });
      document.body.append(button);
    });
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expectAtRest(page);
    await recordMoves(page);
    await holdSheetSlide(page);
    // What was in his way goes as the window narrows, and he stands under a full-height sheet's edge, not over it.
    await page.evaluate(() => window.addEventListener("resize", () => document.getElementById("inTheWay").remove(), { once: true }));
    await page.setViewportSize({ width: 390, height });
    await page.waitForFunction(() => window.__sheetSlide?.length);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(robin(page)).toBeVisible();
    expect((await robin(page).boundingBox()).y).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => window.__sheetSlide.forEach((a) => a.play()));
    await expectPerched(page);
    expect((await robin(page).boundingBox()).y).toBeGreaterThanOrEqual(0);
  });

  test("switching back and forth quickly leaves the robin perched, and it still visits the title", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await recordMoves(page);
    // Each switch waits for its performance to start.
    for (let i = 1; i <= 2; i += 1) {
      await page.click("#settingsToggle");
      await moveStarted(page, "^christmas-robin-leave$", i);
      await goNearbyOpen(page);
      await moveStarted(page, "^christmas-robin-(return|cross)$", i);
    }
    await expectAtRest(page);
    await expectPerched(page);
    await waitForUiToSettle(page);
    await page.clock.fastForward(40_000);
    await expect(visiting(page)).toHaveCount(1);
  });

  test("leaving Nearby while the robin is at the title, he takes off from the title", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await page.evaluate(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-visit-out") return;
        document.querySelector(".christmas-robin").getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 600; });
        window.__robinVisitHeld = true;
      }, true);
    });
    await holdPerformances(page);
    const perch = await birdBox(page);
    await page.clock.fastForward(9_000);
    await page.waitForFunction(() => /** @type {any} */ (window).__robinVisitHeld);
    const there = await birdBox(page);
    expect(Math.hypot(there.left - perch.left, there.top - perch.top)).toBeGreaterThan(8);

    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    const [start] = await birdAt(page, [0]);
    expect(Math.abs(start.left - there.left)).toBeLessThanOrEqual(3);
    expect(Math.abs(start.top - there.top)).toBeLessThanOrEqual(8);
  });

  test("leaving Nearby during the first flight, the robin takes off from mid air", { tag: "@desktop" }, async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "christmas-robin-fly") return;
        document.querySelector(".christmas-robin").getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = 600; });
        window.__robinFlightHeld = true;
      }, true);
    });
    await open(page);
    await page.waitForFunction(() => /** @type {any} */ (window).__robinFlightHeld);
    await waitForUiToSettle(page);
    await holdPerformances(page);
    const there = await birdBox(page);
    expect(await awayFromPerch(page)).toBeGreaterThan(8);

    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    const [start] = await birdAt(page, [0]);
    expect(Math.abs(start.left - there.left)).toBeLessThanOrEqual(3);
    expect(Math.abs(start.top - there.top)).toBeLessThanOrEqual(8);
  });

  for (const [when, time] of [["as he crouches", 100], ["once he is in the air", 420]]) {
    test(`switching back to Nearby ${when}, the robin flies home from where he is`, { tag: "@desktop" }, async ({ page }) => {
      await openSettled(page);
      await holdPerformances(page);
      const perch = await birdBox(page);
      await page.click("#settingsToggle");
      await heldPerformance(page, "christmas-robin-leave");
      const [there] = await birdAt(page, [time]);

      await goNearbyOpen(page);
      await page.waitForFunction(() => /^christmas-robin-(return|cross)$/.test(/** @type {any} */ (window).__robinHeld)
        && /** @type {any} */ (window).__robinHeld !== "christmas-robin-leave");
      const [start, half, home] = await birdAt(page, [0, 300, 900]);
      expect(Math.abs(start.left - there.left)).toBeLessThanOrEqual(3);
      expect(Math.abs(start.top - there.top)).toBeLessThanOrEqual(8);
      expect(half.left).toBeGreaterThanOrEqual(0);
      expect(Math.abs(home.left - perch.left)).toBeLessThanOrEqual(2);
      expect(Math.abs(home.top - perch.top)).toBeLessThanOrEqual(2);
      await playPerformance(page);
      await expectAtRest(page);
      await expectPerched(page);
    });
  }

  test("switching back to Nearby after his perch has moved, the robin flies home from where he is", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await holdPerformances(page);
    const perch = await birdBox(page);
    const { width, height } = page.viewportSize();
    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    const [there] = await birdAt(page, [300]);
    // The window narrows while Nearby is away, so the panel's right edge, and with it his usual perch, moves left.
    await page.setViewportSize({ width: width - 80, height });

    await goNearbyOpen(page);
    await page.waitForFunction(() => /^christmas-robin-(return|cross)$/.test(/** @type {any} */ (window).__robinHeld)
      && /** @type {any} */ (window).__robinHeld !== "christmas-robin-leave");
    // The arc starts where he is drawn, not a step off in either direction from where the new perch is.
    const [start, , home] = await birdAt(page, [0, 300, 900]);
    expect(Math.abs(start.left - there.left)).toBeLessThanOrEqual(3);
    expect(Math.abs(start.top - there.top)).toBeLessThanOrEqual(8);
    expect(home.left).toBeLessThan(perch.left - 40);
    await playPerformance(page);
    await expectAtRest(page);
    await expectPerched(page);
  });

  test("tapping the sheet's handle does not bring out a robin that has nowhere to perch", { tag: "@desktop" }, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) > 760, "only the bottom sheet has a drag handle");
    await openSettled(page);
    await page.evaluate(() => {
      const box = document.querySelector(".christmas-robin").getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "inTheWay";
      button.setAttribute("aria-label", "In the way");
      Object.assign(button.style, { position: "fixed", left: "0", top: `${box.top}px`, width: "100vw", height: `${box.height}px`, zIndex: "50" });
      document.body.append(button);
    });
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expectAtRest(page);
    await recordMoves(page);
    const frames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
    await page.locator("#inspectorDragHandle").hover();
    await page.mouse.down();
    await frames();
    await page.mouse.up();
    await frames();
    expect(await page.evaluate(() => window.__robinMoves.filter((name) => name.startsWith("christmas-robin")))).toEqual([]);
    await expect(page.locator(".christmas-robin")).toBeHidden();
  });

  test("a dialog hides a departing robin at once", { tag: "@desktop" }, async ({ page }) => {
    await openSettled(page);
    await holdPerformances(page);
    await page.click("#settingsToggle");
    await heldPerformance(page, "christmas-robin-leave");
    await page.evaluate(() => openFilterSetup());
    await expect(page.locator("#onboardingOverlay")).toBeVisible();
    await expect(page.locator(".christmas-robin")).toBeHidden();
  });

  test("the robin hops across the sheet to a clear spot instead of jumping there", { tag: "@desktop" }, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) > 760, "beside the side panel there is nowhere else on the edge to go");
    await openSettled(page);
    await holdPerformances(page);
    const usual = await birdBox(page);
    await page.evaluate(() => {
      const box = document.querySelector(".christmas-robin").getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "inTheWay";
      button.setAttribute("aria-label", "In the way");
      Object.assign(button.style, { position: "fixed", left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: "50" });
      document.body.append(button);
    });
    await heldPerformance(page, "christmas-robin-cross");
    const [from, over, to] = await birdAt(page, [0, 300, 600]);
    expect(Math.abs(from.left - usual.left)).toBeLessThanOrEqual(3);
    expect(to.left).toBeLessThan(usual.left - 30);
    expect(over.left).toBeLessThan(from.left);
    expect(over.left).toBeGreaterThan(to.left);
    expect(over.top).toBeLessThan(to.top - 8);
    await playPerformance(page);
    await expectAtRest(page);
  });
});

test("with reduced motion the robin is already perched and still, with no snow", { tag: "@desktop" }, async ({ page }) => {
  await open(page);
  await expect(robin(page)).toBeVisible();
  await expectPerched(page);
  await expect(snow(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector(".christmas-robin").getAnimations({ subtree: true }).length)).toBe(0);
});

test("with reduced motion the robin never leaves its perch for the title", { tag: "@desktop" }, async ({ page }) => {
  await open(page, { timers: true });
  await expect(robin(page)).toBeVisible();
  await page.evaluate(() => {
    new MutationObserver(() => { if (document.querySelector(".christmas-robin.is-visiting")) window.__robinVisited = true; })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
  await recordMoves(page);
  await page.clock.fastForward(9_000);
  await page.clock.fastForward(40_000);
  expect(await page.evaluate(() => Boolean(window.__robinVisited))).toBe(false);
  expect(await page.evaluate(() => window.__robinMoves.filter((name) => name.startsWith("christmas-robin")))).toEqual([]);
  await expectPerched(page);
});

test("the robin stays with the panel, and is hidden when it is minimised or another screen is open", { tag: "@desktop" }, async ({ page }) => {
  await open(page);
  await expectPerched(page);

  // Only a phone's sheet can be minimised.
  if ((page.viewportSize()?.width ?? 0) <= 760) {
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("ArrowUp");
    await expectPerched(page);
    await page.evaluate(() => setInspectorMinimized(true));
    await expect(robin(page)).toBeHidden();
    await page.evaluate(() => setInspectorMinimized(false));
    await expect(robin(page)).toBeVisible();
  }

  await page.click("#settingsToggle");
  await expect(robin(page)).toBeHidden();
  await goNearbyOpen(page);
  await expect(robin(page)).toBeVisible();
  await expectPerched(page);
});

test("the robin is not on the Walks page, and comes back with Nearby", { tag: "@desktop" }, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await open(page, { path: "/walks" });
  const walkCard = page.locator("#inspectorBody .walk-card").first();
  await expect(walkCard).toBeVisible();
  await expect(page.locator(".christmas-robin")).toBeHidden();

  await goNearbyOpen(page);
  await expect(robin(page)).toBeVisible();
  await page.locator("#exploreToggle").click();
  await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
  await expect(walkCard).toBeVisible();
  await expect(page.locator(".christmas-robin")).toBeHidden();
});

test("outside 24 December to 5 January there is no robin or snow at all", async ({ page }) => {
  await open(page, { date: OUT_OF_SEASON });
  await waitForUiToSettle(page);
  await expect(page.locator(".christmas-robin, .christmas-snow")).toHaveCount(0);
});

test("snapshot: Nearby with the Christmas robin", async ({ page }) => {
  await open(page);
  await expect(robin(page)).toBeVisible();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expectPerched(page);
  await expect(page).toHaveScreenshot("nearby-christmas-robin.png", { fullPage: false });
});

// Places on a phone: the panel is down to one line, its sign and "Epping Forest Finds", under the 3D map (js/places-map.js).
test.describe("Places with its panel down to one line", () => {
  test.skip(({ isMobile }) => !isMobile, "only a phone's Places has the line; a desktop's panel is always open");

  // The map itself never arrives, unless a test wants the real one: the line and the robin do not wait for it.
  // Its script is asked for while the page is read, so a page without it never finishes loading: `load` is not waited for.
  async function openPlaces(page, { map = false, lost = false, date = IN_SEASON, timers = false } = {}) {
    if (timers) await page.clock.install({ time: date });
    else await page.clock.setFixedTime(date);
    await page.addInitScript(() => { window.__ffChristmasRobinOn = true; window.__placesMap3dForce = true; });
    await skipOnboarding(page);
    await mockCowApi(page);
    if (!map) await page.route(/\/js\/places-map-3d\.js/, (route) => { if (lost) route.abort(); });
    await page.goto("/places/", { waitUntil: map ? "load" : "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
    // The first-visit cards float over the map; these are about the line and the robin.
    await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
    await expect(page.getByRole("button", { name: "Show the list of places" })).toBeVisible();
  }
  const settledLine = async (page) => { await waitForUiToSettle(page); await expectPerched(page); };
  const handle = async (page) => {
    const box = await page.locator("#inspectorDragHandle").boundingBox();
    return { x: box.x + box.width / 2, y: box.y + 8 };
  };
  // What of the robin is on top where it is drawn: its button and artwork, down the middle and to both sides.
  const inSight = (page) => page.evaluate(() => {
    const bird = document.querySelector(".christmas-robin");
    const { left, top, width, height } = bird.getBoundingClientRect();
    return [0.2, 0.5, 0.8].flatMap((x) => [0.1, 0.5, 0.9].map((y) => bird.contains(document.elementFromPoint(left + width * x, top + height * y)))).every(Boolean);
  });

  test("the line is the title alone, and the robin stands on it in plain sight", async ({ page }) => {
    await openPlaces(page);
    await settledLine(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
    await expect(page.locator("#inspectorTitle")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#inspectorType .town-sheet-tagline")).toBeHidden();
    expect(await inSight(page)).toBe(true);
    // The title has the middle of the line, level with its sign.
    const [title, sign] = await Promise.all(["#inspectorTitle", "#inspectorTitleEmoji"].map((part) => page.locator(part).boundingBox()));
    expect(Math.abs(title.y + title.height / 2 - (sign.y + sign.height / 2))).toBeLessThanOrEqual(2);
    // Pulled up, the panel has its line about the forest back.
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorType .town-sheet-tagline")).toBeVisible();
    await settledLine(page);
    expect(await inSight(page)).toBe(true);
  });

  test("he rides the panel as it is pulled up to the top and down again", async ({ page }) => {
    await openPlaces(page);
    await settledLine(page);
    const from = await handle(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    const seen = [];
    for (let i = 0; i <= 40; i += 1) {
      const up = 1 - Math.abs(i - 20) / 20;
      await page.mouse.move(from.x, from.y - up * (from.y - 40));
      seen.push(await page.evaluate(() => new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const bird = document.querySelector(".christmas-robin");
          const box = bird.getBoundingClientRect();
          const panel = document.getElementById("inspector").getBoundingClientRect();
          done({ shown: bird.checkVisibility({ visibilityProperty: true }), top: box.top, gap: panel.top - box.bottom, room: panel.top - box.height, panel: panel.top });
        }));
      })));
    }
    await page.mouse.up();
    expect(Math.min(...seen.map((at) => at.panel)), "the panel went right up").toBeLessThan(60);
    expect(seen.filter((at) => !at.shown)).toEqual([]);
    // On its edge, and under the top of the screen where there is no more room over it.
    for (const at of seen) {
      expect(at.top).toBeGreaterThanOrEqual(0);
      if (at.room >= 0) expect(Math.abs(at.gap)).toBeLessThanOrEqual(2);
    }
    await expect(page.getByRole("button", { name: "Show the list of places" })).toBeVisible();
    await settledLine(page);
  });

  test("the names on the 3D map keep clear of him", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openPlaces(page, { map: true });
    const named = () => page.waitForFunction(() => {
      const { mode, map } = placesMap3d;
      return mode === "forest" && !map.state.moving && map.state.names.some((name) => name.shown > 0.98);
    });
    await named();
    // Close to, where the names of what is in view go to the edges.
    for (const [x, y] of [[170, 200], [200, 260]]) {
      await page.mouse.move(x, y);
      for (let i = 0; i < 2; i += 1) await page.mouse.wheel(0, -240);
      await named();
      await settledLine(page);
      const over = await page.evaluate(() => {
        const bird = document.querySelector(".christmas-robin").getBoundingClientRect();
        return placesMap3d.map.state.names.filter(({ shown, box: [x, y, w, h] }) => shown > 0.02 && x < bird.right && x + w > bird.left && y < bird.bottom && y + h > bird.top).map(({ slug }) => slug);
      });
      expect(over).toEqual([]);
    }
  });

  test("outside those days the line is the title alone", async ({ page }) => {
    await openPlaces(page, { date: OUT_OF_SEASON });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorTitle")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#inspectorType .town-sheet-tagline")).toBeHidden();
    await expect(page.locator(".christmas-robin, .christmas-snow")).toHaveCount(0);
  });

  test.describe("with motion", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("he flies in to the line, and later pecks its title", async ({ page }) => {
      // The map is given up on here: while it is only late, the words that say so come up where he perches, and he makes way.
      await openPlaces(page, { lost: true, timers: true });
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem("ff-christmas-robin-seen"))).toBe("1");
      await expect(robin(page)).not.toHaveClass(/is-arriving/, { timeout: 15_000 });
      await settledLine(page);
      await page.clock.fastForward(9_000);
      await page.waitForFunction(beakOnTitle);
      await expect(visiting(page)).toHaveCount(0);
      await settledLine(page);
    });
  });

  test("snapshot: Places down to one line with the Christmas robin", async ({ page }) => {
    await openPlaces(page);
    await expect.poll(() => page.locator(".places-map-still img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(page.locator(".map-wait-pill.is-there")).toHaveText("Growing the forest");
    // The loading strip along the top comes and goes with data that the picture does not wait for.
    await page.addStyleTag({ content: "#loadingOverlay { display: none !important; }" });
    await settledLine(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("places-line-christmas-robin.png", { fullPage: false });
  });
});

test("the robin is on the open Places panel as on Nearby, and not on a town's", { tag: "@desktop" }, async ({ page }) => {
  await open(page, { path: "/places/" });
  await openPlacesList(page);
  await expect(page.locator("[data-forest-panel]")).toBeVisible();
  await expect(robin(page)).toBeVisible();
  await expectPerched(page);
  await page.locator('[data-forest-town="loughton"]').click();
  await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  await expect(page.locator(".christmas-robin")).toBeHidden();
  await page.goBack();
  await expect(robin(page)).toBeVisible();
  await expectPerched(page);
});

// Everything pressable or readable that the robin's box touches (text by its own extent, not its block's).
const underRobin = () => {
  const bird = document.querySelector(".christmas-robin");
  const a = bird.getBoundingClientRect();
  const touches = (b) => b.width > 1 && b.height > 1 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const seen = (el) => !bird.contains(el) && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const found = [...document.querySelectorAll("button, a[href], input, [role=status]")]
    .filter((el) => seen(el) && touches(el.getBoundingClientRect())).map((el) => el.id || el.className);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.textContent.trim() || !seen(el) || el.closest(".sr-only, script, style")) continue;
    range.selectNodeContents(node);
    if ([...range.getClientRects()].some(touches)) found.push(node.textContent.trim());
  }
  return found;
};

test("the robin never perches over the anchor bar or its button, and goes back when the bar goes", { tag: "@desktop" }, async ({ page }) => {
  await open(page);
  await expectPerched(page);
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    setNearbyAnchor(51.66, 0.02, projectLonLat(0.02, 51.66));
  });
  const bar = page.locator("#nearbyAnchorBar");
  await expect(bar).toBeVisible();
  await waitForUiToSettle(page);
  const mobile = (page.viewportSize()?.width ?? 0) <= 760;
  if (mobile) {
    // The sheet's top edge is above the bar, so there is still room for it.
    await expect(robin(page)).toBeVisible();
    await expect.poll(() => page.evaluate(underRobin)).toEqual([]);
  } else {
    // The bar fills the top of the side panel: no spot, and nothing left to focus or press.
    await expect(page.locator(".christmas-robin")).toBeHidden();
    await expect(robin(page)).toHaveCount(0);
  }
  await bar.getByRole("button").click();
  await expect(bar).toBeHidden();
  await expect(robin(page)).toBeVisible();
  await expectPerched(page);
});

test("the robin moves aside for a button in its usual place, or hides when there is no room", { tag: "@desktop" }, async ({ page }) => {
  await open(page);
  await waitForUiToSettle(page);
  await expectPerched(page);
  const usual = await robin(page).boundingBox();
  await page.evaluate((box) => {
    const button = document.createElement("button");
    button.id = "inTheWay";
    button.setAttribute("aria-label", "In the way");
    Object.assign(button.style, { position: "fixed", left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: "50" });
    document.body.append(button);
  }, usual);
  if ((page.viewportSize()?.width ?? 0) <= 760) {
    // The sheet's top edge is clear further left, so it stands there.
    await expect.poll(async () => (await robin(page).boundingBox())?.x).toBeLessThan(usual.x - usual.width);
    expect((await robin(page).boundingBox()).y).toBeCloseTo(usual.y, 0);
    await expect.poll(() => page.evaluate(underRobin)).toEqual([]);
    await page.locator("#inTheWay").evaluate((button) => {
      button.style.left = "0";
      button.style.width = "100vw";
    });
  }
  // In the side panel's corner the title is next along, so there is nowhere else to go.
  await expect(page.locator(".christmas-robin")).toBeHidden();
  await page.evaluate(() => document.getElementById("inTheWay").remove());
  await expectPerched(page);
});

test("the robin still moves off a button that is only restyled into view just after it has looked", { tag: "@desktop" }, async ({ page }) => {
  await open(page, { timers: true });
  await waitForUiToSettle(page);
  await expectPerched(page);
  // The page's clock stops, so "just after it has looked" is exact however busy the machine is.
  await page.clock.pauseAt(new Date(IN_SEASON.getTime() + 600_000));
  // Moving the clock on can start a title visit (it is due by then), which takes the robin off its perch.
  // The visit is ended and counted again as openSettled does, so the robin is perched again before it is measured.
  await restartVisitSchedule(page);
  await expectPerched(page);
  const usual = await robin(page).boundingBox();
  await page.evaluate((box) => {
    const button = document.createElement("button");
    button.id = "inTheWay";
    button.setAttribute("aria-label", "In the way");
    Object.assign(button.style, { display: "none", position: "fixed", left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: "50" });
    document.body.append(button);
  }, usual);
  await page.clock.runFor(1000);
  // A resize is looked at on the next frame.
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await page.clock.runFor(20);
  // Away from the panel, and no node is added or removed: only its style changes.
  await page.evaluate(() => { document.getElementById("inTheWay").style.display = ""; });
  // What a visible robin is sitting on: nothing once it has moved along the edge, or hidden.
  const under = async () => (await page.locator(".christmas-robin:not(.is-leaving)").isVisible() ? page.evaluate(underRobin) : []);
  await page.clock.runFor(100);
  expect(await under()).toContain("inTheWay"); // too soon to look again
  await page.clock.runFor(400);
  expect(await under()).toEqual([]);
});
