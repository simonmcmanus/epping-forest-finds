// @ts-check
// Opening a veteran tree's page plays a short opening, once: growth rings draw out behind the species picture, the picture unfurls,
// the direction arrow swings like a compass needle onto its bearing, the cards rise in turn and a timeline of the landmarks the
// tree has probably lived through draws itself. A tree with no age estimate has no timeline.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const OLD_OAK = "r21527"; // girth recorded: old enough for dated landmarks
const NO_GIRTH_OAK = "r17338"; // no girth recorded, so no age estimate

// Records, in the page, every animation started on the tree page, its header picture and its arrow, so the tests never have to
// catch one while it plays. `history` keeps every transform written to the arrow.
const recordOpening = () => {
  const calls = [];
  const transforms = [];
  Object.assign(window, { __opening: calls, __arrowTransforms: transforms });
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const animation = animate.call(this, keyframes, options);
    if (this.closest("#inspectorTitleEmoji, #compassArrow, .tree-detail")) {
      const timing = animation.effect.getComputedTiming();
      calls.push({
        animation,
        element: this,
        name: this.id || this.getAttribute("class"),
        tree: this.closest("article.tree-detail")?.getAttribute("data-tree") || null,
        keyframes,
        endsMs: timing.endTime,
      });
    }
    return animation;
  };
  new MutationObserver((records) => records.forEach((record) => {
    if (record.target.id === "compassArrow") transforms.push(record.target.style.transform);
  })).observe(document, { subtree: true, attributes: true, attributeFilter: ["style"] });
};

const recorded = (page) => page.evaluate(() => window.__opening.map(({ name, tree, endsMs, animation }) => ({ name, tree, endsMs, state: animation.playState })));
// A cancelled opening (the page was redrawn) never finishes, so only the live ones are waited for.
const settle = (page) => page.evaluate(() => Promise.all(window.__opening.filter(({ animation }) => animation.playState !== "idle").map(({ animation }) => animation.finished.catch(() => {}))));
const openTree = (page, key) => page.evaluate((hash) => { location.hash = `tree=${hash}`; }, key);

test.beforeEach(async ({ page }) => {
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
});

// A cold link to a tree, watched from its first frame: the tree stays up and opens once.
const coldTreeLink = async ({ page }) => {
  // Every frame painted from the first sight of the tree page.
  await page.addInitScript(() => {
    const screens = [];
    window.__screens = screens;
    const sample = () => {
      const screen = document.querySelector("#inspectorBody article.tree-detail") ? "tree" : document.querySelector("#inspectorBody .nearest-list") ? "list" : "other";
      if ((screens.length || screen === "tree" || window.__opening.length) && screens.at(-1) !== screen) screens.push(screen);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await setup(page, `/nearby#tree=${OLD_OAK}`);
  await page.waitForSelector(".map-stage.map-revealed");
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await settle(page);
  const screens = await page.evaluate(() => window.__screens);
  expect(screens, "no flash of the Nearby list once the tree has opened").toEqual(["tree"]);
  expect((await recorded(page)).filter((a) => a.name === "inspectorTitleEmoji").map((a) => a.state), "one opening, played to its end").toEqual(["finished"]);
};

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(recordOpening); });

  test("opening a tree plays a short opening once, and nothing loops or blocks taps", async ({ page }) => {
    await setup(page, "/nearby");
    await page.waitForFunction((key) => !!findTreeByHashKey(key), OLD_OAK);
    await openTree(page, OLD_OAK);
    await expect(page.locator("#inspectorTitleEmoji .tree-rings")).toBeVisible();
    await expect.poll(async () => (await recorded(page)).length).toBeGreaterThan(0);
    const started = await recorded(page);
    const names = started.map((a) => a.name).join(" | ");
    for (const part of ["inspectorTitleEmoji", "tree-ring", "tree-timeline-line", "tree-summary"]) expect(names).toContain(part);
    for (const animation of started) expect(animation.endsMs, `${animation.name} is short and does not loop`).toBeLessThanOrEqual(1700);
    // Held at its first frame, the opening still lets the Share control be tapped.
    await page.evaluate(() => window.__opening.forEach(({ animation }) => { animation.pause(); animation.currentTime = 0; }));
    await page.locator("#inspectorBody .tree-detail .detail-top-actions button").last().click({ trial: true });
    await page.evaluate(() => window.__opening.forEach(({ animation }) => animation.play()));
    await settle(page);
    // The same tree drawn again does not replay.
    await page.evaluate(() => showTreeDetails(state.selected.item, null, "Tree record"));
    expect((await recorded(page)).length).toBe(started.length);
    // Leaving and coming back is a new opening.
    await page.evaluate(() => { location.hash = ""; });
    await expect(page.locator("#inspectorBody article.tree-detail")).toHaveCount(0);
    await openTree(page, OLD_OAK);
    await expect.poll(async () => (await recorded(page)).length).toBeGreaterThan(started.length);
  });

  test("switching trees mid-opening animates only the new tree", async ({ page }) => {
    await setup(page, "/nearby");
    await page.waitForFunction((keys) => keys.every((key) => !!findTreeByHashKey(key)), [OLD_OAK, NO_GIRTH_OAK]);
    await openTree(page, OLD_OAK);
    await expect.poll(async () => (await recorded(page)).length).toBeGreaterThan(0);
    const first = await page.evaluate(() => {
      window.__opening.forEach(({ animation }) => animation.pause());
      return window.__opening.length;
    });
    await openTree(page, NO_GIRTH_OAK);
    await expect.poll(async () => (await recorded(page)).length).toBeGreaterThan(first);
    const calls = await recorded(page);
    expect(calls.slice(0, first).map((a) => a.state), "the first tree's opening is over").toEqual(Array(first).fill("idle"));
    const cards = calls.slice(first).filter((a) => a.tree);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.tree).toBe(NO_GIRTH_OAK);
  });

  test("without location permission, a cold tree link keeps the tree on screen through the reveal, and opens it once", coldTreeLink);

  test.describe("with a location", () => {
    test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6228, longitude: 0.0300 } });

    // The arrow's direction as drawn, against the direction the app works out from here to the tree, both 0-360.
    const arrowDirection = (page) => page.locator("#compassArrow").evaluate((el) => {
      const matrix = new DOMMatrix(getComputedStyle(el).transform);
      const tree = state.selected.item;
      const bearing = bearingDegrees(state.userLocation.latitude, state.userLocation.longitude, tree.latitude, tree.longitude);
      return { drawn: (Math.atan2(matrix.b, matrix.a) * 180 / Math.PI + 360) % 360, bearing, rotate: getComputedStyle(el).rotate };
    });
    const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    // Holds the needle part way through its swing.
    const holdSwing = (page) => page.evaluate(() => {
      const { animation } = window.__opening.find((call) => call.name === "compassArrow");
      animation.pause();
      animation.currentTime = animation.effect.getComputedTiming().duration / 3;
    });

    test("the direction arrow swings like a compass needle and settles on the tree's bearing with no extra turns", async ({ page }) => {
      await setup(page, `/nearby#tree=${OLD_OAK}`);
      await expect(page.locator("#compassArrow")).toBeVisible();
      await expect.poll(async () => (await recorded(page)).filter((a) => a.name === "compassArrow").length).toBe(1);
      const swing = await page.evaluate(() => window.__opening.find((call) => call.name === "compassArrow").keyframes.map((frame) => frame.rotate));
      expect(swing.at(-1), "the swing ends with no offset").toBe("0deg");
      for (const offset of swing) expect(Math.abs(parseFloat(offset))).toBeLessThan(180);
      await settle(page);
      const settled = await arrowDirection(page);
      expect(settled.rotate).toBe("none");
      expect(apart(settled.drawn, settled.bearing)).toBeLessThan(2);
      const turns = await page.evaluate(() => window.__arrowTransforms.map((transform) => parseFloat(/rotate\((-?[\d.]+)deg\)$/.exec(transform)?.[1] || "0")));
      for (const angle of turns) expect(Math.abs(angle), "no first-bearing spin of two turns").toBeLessThan(360);
      expect(await page.locator("#compassArrow").evaluate((el) => el.getAnimations().length)).toBe(0);
    });

    test("a cold tree link keeps the tree on screen while the map is revealed, and opens it once", coldTreeLink);

    test("the arrow follows a change of heading in the middle of its swing", async ({ page }) => {
      await setup(page, `/nearby#tree=${OLD_OAK}`);
      await expect.poll(async () => (await recorded(page)).filter((a) => a.name === "compassArrow").length).toBe(1);
      await holdSwing(page);
      await page.evaluate(() => { state.compassHeading = 90; updateCompassOverlay(); });
      await page.evaluate(() => window.__opening.forEach(({ animation }) => animation.play()));
      await settle(page);
      await expect.poll(async () => {
        const { drawn, bearing } = await arrowDirection(page);
        return apart(drawn, bearing - 90);
      }).toBeLessThan(2);
      expect((await arrowDirection(page)).rotate).toBe("none");
      expect((await recorded(page)).filter((a) => a.name === "compassArrow").length, "the heading does not restart the swing").toBe(1);
    });
  });
});

test("with reduced motion the finished page shows at once", async ({ page }) => {
  await page.addInitScript(recordOpening);
  await setup(page, `/nearby#tree=${OLD_OAK}`);
  await expect(page.getByRole("heading", { name: /^May be older than / })).toBeVisible();
  await expect(page.locator("#inspectorTitleEmoji .tree-rings")).toBeVisible();
  expect((await recorded(page)).length).toBe(0);
});

test("snapshot: veteran tree with a timeline of landmarks", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, `/nearby#tree=${OLD_OAK}`);
  const timeline = page.locator("#inspectorBody .tree-timeline");
  await timeline.scrollIntoViewIfNeeded();
  await expect(timeline).toBeInViewport();
  await expect(page).toHaveScreenshot("tree-timeline.png");
});

test("snapshot: veteran tree with no age estimate has no timeline", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page, `/nearby#tree=${NO_GIRTH_OAK}`);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await expect(page.locator("#inspectorBody .tree-timeline")).toHaveCount(0);
  await expect(page).toHaveScreenshot("tree-no-age-estimate.png");
});
