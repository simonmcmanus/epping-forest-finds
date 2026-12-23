// @ts-check
// The "How to identify" card on a tree's detail screen: it teaches the walker to recognise the species they are
// standing at, sits before the community check, and is absent when the register's species cannot be resolved.
// Real register trees are used (record numbers, as in FIXTURE_TREE): a beech, a hornbeam recorded under the wrong
// common name, an oak, and a tree whose species is only recorded as "Other".
// A title row (label, species, Explore/Close pill) never changes; under it a lead strip holds the photo stack (buds & fruit in front, then bark, then leaf) with the hook to
// its right. Tapping a photo opens the photo viewer (a modal dialog) without opening the card. Open, the strip becomes the first row: each of
// Bark, Leaf and Buds & fruit has its own thumbnail left of its own description, then In the Forest (text only), and the links are full-width rows.
const { test, expect } = require("@playwright/test");
const { setup, sampleEvery, FIXTURE_TREE, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const BEECH = "r20647"; // Common Beech / Fagus sylvatica, Veteran Pollard
const MISLABELLED_HORNBEAM = "r19420"; // common name "Common Beech", Latin name Carpinus betulus
const NO_SPECIES = "r4592"; // species recorded as "Other"
const BARK_TEXT = "elephant-skin";
const LEAF_TEXT = "wavy edge";
const FRUIT_TEXT = "beechnuts";

async function openTree(page, hashKey) {
  // The overlay never lands, so the community block is the same on every run.
  await page.route("**/api/community/overlay", (route) => route.abort("failed"));
  await setup(page, `/nearby#tree=${hashKey}`);
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
}

async function waitForGuidePhotos(scope) {
  await expect.poll(() => scope.locator("img:visible").evaluateAll((imgs) => imgs.length > 0 && imgs.every((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0))).toBe(true);
}

async function expandGuide(guide) {
  await guide.locator("> summary .tree-guide-toggle").click();
  await expect(guide).toHaveJSProperty("open", true);
}

// The pill holds both words and CSS shows one, so read the visible one.
const toggleWord = (guide) => guide.locator("> summary .tree-guide-toggle span:visible");
const STACK_KINDS = ["fruit", "bark", "leaf"]; // the closed stack, front to back: buds & fruit (the most interesting) on top
const stackPhoto = (guide, kind) => guide.locator(`> summary .tree-guide-stack-photo[data-photo="${kind}"]`);
const rowOf = (guide, kind) => guide.locator(`.tree-guide-cue[data-part="${kind}"]`);
const rowButton = (guide, kind) => guide.locator(`.tree-guide-row-btn[data-photo="${kind}"]`);
const viewerOf = (page) => page.locator(".tree-guide-viewer");
const NO_FORM_NOTE_OAK = "r20646"; // English Oak, Veteran Maiden: no form is explained
const NO_FORM_NOTE_BEECH = "r11903"; // Common Beech, Veteran Remnant
const COPPICE_BEECH = "r22416"; // Veteran Coppice
const COPPARD_BEECH = "r21575"; // Veteran Coppard
const POLLARDS_HREF = "https://efht.org.uk/ancient-trees-in-epping-forest-pollards-coppices-coppards";
// Card-relative rect of an element, so a page scroll is never read as movement.
const relRect = (guide, selector) => guide.evaluate((card, sel) => { const t = card.getBoundingClientRect(); const b = card.querySelector(sel).getBoundingClientRect(); return [b.x - t.x, b.y - t.y, b.width, b.height]; }, selector);

// The scroll hold works on the card's nearest scrolling ancestor.
const scrollerTopOf = (guide) => guide.evaluate((card) => { for (let el = card.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el.scrollTop; return 0; });
// What the page did while a scrollerStill waited, kept per page so a failed wait names its cause (issue #1101: it used to hang with no scroller
// and CI left no trace of what the page was doing). Only events that can explain a stall are kept.
const pageEvents = new WeakMap();
function watchPage(page) {
  if (pageEvents.has(page)) return pageEvents.get(page);
  const events = []; const t0 = Date.now();
  const note = (what) => { if (events.length < 40) events.push(`+${Date.now() - t0}ms ${what}`); };
  page.on("framenavigated", (frame) => note(`framenavigated ${frame === page.mainFrame() ? "main" : "sub"} ${frame.url()}`));
  page.on("crash", () => note("crash"));
  page.on("close", () => note("close"));
  page.on("pageerror", (error) => note(`pageerror ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") note(`console.error ${message.text().slice(0, 160)}`); });
  pageEvents.set(page, events);
  return events;
}
// Waits for the UI to settle (the slide), then resolves once the scroller has not moved for 6 frames in a row (no sleeps). It fails at once, with a reason, when the card has no
// scrolling ancestor (while the screen slide holds the panel at overflow:hidden), and the page's own timer (which fires even when animation
// frames do not) gives up after 10s and says what it saw; a destroyed context is reported with the page's recent events.
const SCROLLER_STILL_LIMIT_MS = 10000;
async function scrollerStill(guide) {
  const page = guide.page(); const events = watchPage(page);
  await waitForUiToSettle(page); // the screen slide holds the panel at overflow:hidden for 310ms: let it end before looking for the scroller (#1101)
  const describe = (why, seen) => new Error(`scrollerStill: ${why}\n  page: ${page.isClosed() ? "closed" : page.url()}\n  in the page: ${JSON.stringify(seen)}\n  page events: ${events.join(" | ") || "none"}`);
  let outcome;
  try {
    outcome = await guide.evaluate((card, limit) => new Promise((resolve) => {
      let el = card.parentElement; while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
      const started = performance.now(); const tops = []; let frames = 0; let last = -1; let same = 0;
      const seen = (why) => ({ why, href: location.href, visibility: document.visibilityState, focused: document.hasFocus(), cardConnected: card.isConnected, scroller: el ? el.className || el.id || el.tagName : null, frames, elapsed: Math.round(performance.now() - started), lastTops: tops.slice(-12) });
      if (!el) { resolve(seen("the card has no scrolling ancestor")); return; }
      const timer = setTimeout(() => resolve(seen(`the scroller was not still after ${limit}ms`)), limit);
      const tick = () => {
        frames += 1; tops.push(el.scrollTop);
        if (el.scrollTop === last) same += 1; else { same = 0; last = el.scrollTop; }
        if (same >= 6) { clearTimeout(timer); resolve(null); } else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }), SCROLLER_STILL_LIMIT_MS);
  } catch (error) {
    throw describe(error.message.split("\n")[0], null);
  }
  if (outcome) throw describe(outcome.why, outcome);
  return true;
}
const noAnimations = (guide) => expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
// Marks the scroller with a known inline overflow-anchor (so a restore is visible) and returns nothing; the scroller is kept on window.
function markScroller(guide) {
  return guide.evaluate((card) => { let el = card.parentElement; while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement; el.style.overflowAnchor = "auto"; window.__scroller = el; return el.scrollHeight - el.clientHeight; });
}
// A per-frame in-page recorder of the marked scroller and the pill. window.__mark is set at the first click after armMark(), and
// window.__wheelMark at the first wheel over the scroller, each with whether the hold's spacer was still there at that instant.
const startRecorder = (page) => page.evaluate(() => {
  const rec = []; window.__rec = rec; window.__stop = false; window.__mark = -1; window.__wheelMark = -1;
  const sc = window.__scroller;
  const tick = () => {
    const c = document.querySelector(".tree-detail .tree-guide");
    if (c) { const p = c.querySelector(".tree-guide-toggle").getBoundingClientRect(); rec.push({ top: sc.scrollTop, sh: sc.scrollHeight, pill: p.y, hold: !!sc.querySelector(".tree-guide-scroll-hold"), moving: c.classList.contains("tree-guide-moving") }); }
    if (!window.__stop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  sc.addEventListener("wheel", () => { window.__wheelMark = rec.length; window.__holdAtWheel = !!sc.querySelector(".tree-guide-scroll-hold") && !document.querySelector(".tree-guide-moving"); }, { once: true, passive: true });
});
const armMark = (page) => page.evaluate(() => document.addEventListener("click", () => { window.__mark = window.__rec.length; window.__holdAtClick = !!window.__scroller.querySelector(".tree-guide-scroll-hold"); }, { capture: true, once: true }));
const stopRecorder = (page) => page.evaluate(() => { window.__stop = true; return { rec: window.__rec, mark: window.__mark, wheelMark: window.__wheelMark, holdAtClick: window.__holdAtClick, holdAtWheel: window.__holdAtWheel }; });
// Closes the open card (at the end of the scroller) and resolves once the settle scroll is running. The summary slides down by the
// remaining glide distance while it glides, so `y` is chosen inside the part of the summary that is on screen both now and at the end of the
// glide: a press there lands on the summary on every frame, however far the glide has got. `ok` is false when no such row exists.
const closeIntoSettle = (page) => page.evaluate(() => new Promise((resolve) => {
  const card = document.querySelector(".tree-detail .tree-guide"); card.querySelector("summary").click();
  let frames = 0;
  const tick = () => {
    frames += 1;
    const sc = window.__scroller;
    if (!card.classList.contains("tree-guide-moving") && sc.querySelector(".tree-guide-scroll-hold")) {
      const r = card.querySelector("summary").getBoundingClientRect(); const s = sc.getBoundingClientRect();
      const spacer = sc.querySelector(".tree-guide-scroll-hold");
      const glide = Math.max(0, sc.scrollTop - Math.max(0, sc.scrollHeight - spacer.offsetHeight - sc.clientHeight));
      const top = r.top + glide; const bottom = Math.min(r.bottom, s.bottom);
      resolve({ ok: bottom - top >= 16, x: r.x + r.width * 0.55, y: (top + bottom) / 2, glide, sx: s.x + s.width / 2, sy: s.y + s.height / 2 });
    }
    else if (frames > 120) resolve(null); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
// The native settle scroll is over in a few frames, less than a loaded machine takes to deliver a press, a tap or the wheel. This draws the
// scroller's smooth scroll at one pixel a frame instead; an instant scrollTo (the takeover) stops it, as it stops the native one.
const slowSettle = (page) => page.evaluate(() => {
  const sc = window.__scroller;
  const scrollTo = sc.scrollTo.bind(sc);
  let frame = null;
  sc.scrollTo = (options) => {
    cancelAnimationFrame(frame);
    if (options.behavior !== "smooth") { scrollTo(options); return; }
    let top = sc.scrollTop;
    const step = () => {
      top += Math.sign(options.top - top) * Math.min(1, Math.abs(options.top - top));
      scrollTo({ top, behavior: "instant" });
      if (top !== options.top) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
});
// Records, in the capture phase before anything else can react, whether the spacer was there when the press (pointerdown) landed and
// whether it landed on the summary.
const armPressProbe = (page) => page.evaluate(() => { window.__down = null; window.__scroller.addEventListener("pointerdown", (e) => { window.__down = { hold: !!window.__scroller.querySelector(".tree-guide-scroll-hold"), onSummary: !!(e.target.closest && e.target.closest(".tree-guide-summary")), at: window.__rec.length }; }, { capture: true, once: true }); });
// `summaryAtTop` scrolls the open card's own summary to the top of the scroller instead (as far as the scroll extent allows), so a person can tap it.
async function openAtScrollEnd(page, { summaryAtTop = false } = {}) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 520 });
  await openTree(page, BEECH);
  const guide = page.locator(".tree-detail .tree-guide");
  await waitForGuidePhotos(guide);
  await waitForUiToSettle(page);
  await expandGuide(guide);
  await noAnimations(guide);
  const scrollable = await markScroller(guide);
  expect(scrollable, "scrollable").toBeGreaterThan(40);
  await page.evaluate((atTop) => { const el = window.__scroller; if (atTop) { for (let n = document.querySelector(".tree-detail .tree-guide"); n && n !== el; n = n.parentElement) for (let sib = n.nextElementSibling; sib; sib = sib.nextElementSibling) sib.style.display = "none"; const sum = document.querySelector(".tree-detail .tree-guide > summary").getBoundingClientRect(); el.scrollTop += sum.top - el.getBoundingClientRect().top - 8; } else el.scrollTop = el.scrollHeight; }, summaryAtTop);
  await scrollerStill(guide);
  return guide;
}
// Once every hold has let go: no spacer, the original inline overflow-anchor, and the scroller still scrolls.
async function expectScrollerReleased(page) {
  await expect.poll(() => page.evaluate(() => window.__scroller.querySelectorAll(".tree-guide-scroll-hold").length), { timeout: 4000 }).toBe(0);
  expect(await page.evaluate(() => window.__scroller.style.overflowAnchor), "inline overflow-anchor is back to what it was").toBe("auto");
  const moved = await page.evaluate(async () => {
    const el = window.__scroller; el.scrollTop = 0; await new Promise((r) => requestAnimationFrame(r));
    el.scrollTop = 40; await new Promise((r) => requestAnimationFrame(r));
    return el.scrollTop;
  });
  expect(moved, "the scroller still scrolls").toBeGreaterThan(0);
}

async function viewerShows(page, title, text) {
  const viewer = viewerOf(page);
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAccessibleName(title);
  await expect(viewer).toContainText(text);
}

// The photo viewer opens only from a row thumbnail of the open card (a closed card's stack photos just toggle the card): expand the card if it is
// closed, let the move finish, then press the photo's row thumbnail.
async function openViewerOnPhoto(guide, kind) {
  if (!(await guide.evaluate((el) => el.open))) await expandGuide(guide);
  await noAnimations(guide);
  const button = rowButton(guide, kind);
  await button.scrollIntoViewIfNeeded();
  await button.click();
}

// The species lens: the tree is opened, the register is replaced by a fixed set of `count` beeches (clones of this tree on a regular
// grid, so the order is deterministic), then the card's "Find other beech trees" link is followed. `loading` pretends trees are still arriving.
async function openSpeciesLens(page, { count, loading = false }) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openTree(page, BEECH);
  const guide = page.locator(".tree-detail .tree-guide");
  await expandGuide(guide);
  await page.evaluate(({ count, loading }) => {
    const base = state.trees.find((t) => treeGuideFor(t.commonName, t.latinName)?.key === "beech");
    state.trees = Array.from({ length: count }, (_, i) => ({ ...base, recordNumber: 9000000 + i, id: 9000000 + i, latitude: base.latitude + (i % 9) * 1e-4, longitude: base.longitude + Math.floor(i / 9) * 1e-4 }));
    if (loading) window.treesOrPlacesLoading = () => true;
  }, { count, loading });
  await guide.getByRole("link", { name: "Find other beech trees" }).click();
  await expect(page.locator("#mapSearchResults .search-species-heading")).toContainText("Beech trees near you");
}


test("the How to identify control reads as a quiet text link, not a filled button", async ({ page }) => {
  await openTree(page, BEECH);
  const guide = page.locator(".tree-guide");
  const background = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  // no fill of its own: the same (none) as the plain title beside it
  expect(await background(guide.locator("> summary .tree-guide-toggle"))).toBe(await background(guide.locator("> summary .tree-guide-name")));
  await expect(guide.locator("> summary")).toContainText("Explore");
});

test.describe("How to identify card", () => {
  test("a beech is collapsed by default: a photo stack, the species, the hook and an Explore pill, cues hidden", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(guide).toBeVisible();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("How to identify");
    await expect(summary).toContainText("Common Beech");
    await expect(summary).toContainText("elephant");
    await expect(summary).toHaveAccessibleName(/^How to identify\s+Common Beech/);
    await expect(toggleWord(guide)).toHaveText("Explore");
    await expect(guide.getByText(BARK_TEXT)).toBeHidden();
    await expect(guide.getByRole("link")).toHaveCount(0);
    await expect(summary.getByRole("img")).toHaveCount(0);
    const box = await guide.boundingBox();
    expect(box?.height ?? 0, "the photos make the closed card a clearly different shape from the Check button").toBeGreaterThanOrEqual(110);
    expect(box?.height ?? 999, "but it still leaves room for the facts around it").toBeLessThan(220);
  });

  test("closed, the title sits on top left with the Explore pill on its row, and the photo stack sits under the title with the hook to its right", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const photos = guide.locator("> summary .tree-guide-stack-photo");
    await expect(photos).toHaveCount(3);
    await waitForGuidePhotos(guide.locator("> summary"));
    const [bark, leaf, fruit, hook, label, name, pill, card] = await Promise.all([stackPhoto(guide, "bark").boundingBox(), stackPhoto(guide, "leaf").boundingBox(), stackPhoto(guide, "fruit").boundingBox(), guide.locator("> summary .tree-guide-summary-hook").boundingBox(), guide.locator(".tree-guide-label").boundingBox(), guide.locator("> summary .tree-guide-name").boundingBox(), guide.locator("> summary .tree-guide-toggle").boundingBox(), guide.boundingBox()]);
    for (const box of [bark, leaf, fruit]) {
      expect(box?.width ?? 0, "big enough to recognise").toBeGreaterThanOrEqual(72);
      expect(box?.width ?? 999, "but a small stack, not a hero").toBeLessThanOrEqual(110);
    }
    expect((fruit?.x ?? 0) + (fruit?.width ?? 0), "the photos overlap into a stack").toBeGreaterThan(leaf?.x ?? 0);
    expect((bark?.x ?? 0) + (bark?.width ?? 0), "bark is fanned between the other two").toBeGreaterThan(fruit?.x ?? 0);
    expect(bark?.x ?? 0, "bark sits between buds & fruit (front, left) and leaf (back, right)").toBeGreaterThanOrEqual((fruit?.x ?? 0) - 1);
    expect(bark?.x ?? 0).toBeLessThanOrEqual((leaf?.x ?? 0) + 1);
    const stackRight = Math.max((bark?.x ?? 0) + (bark?.width ?? 0), (leaf?.x ?? 0) + (leaf?.width ?? 0), (fruit?.x ?? 0) + (fruit?.width ?? 0));
    expect(hook?.x ?? 0, "the description sits to the right of the pictures").toBeGreaterThanOrEqual(stackRight);
    const stackTop = Math.min(bark?.y ?? 0, leaf?.y ?? 0, fruit?.y ?? 0);
    const stackBottom = Math.max((bark?.y ?? 0) + (bark?.height ?? 0), (leaf?.y ?? 0) + (leaf?.height ?? 0), (fruit?.y ?? 0) + (fruit?.height ?? 0));
    const overlap = Math.min(stackBottom, (hook?.y ?? 0) + (hook?.height ?? 0)) - Math.max(stackTop, hook?.y ?? 0);
    expect(overlap, "beside the pictures, not under them").toBeGreaterThan(20);
    expect(stackTop, "the title is above the pictures").toBeGreaterThanOrEqual((name?.y ?? 0) + (name?.height ?? 0) - 1);
    expect(Math.abs((label?.x ?? 0) - (name?.x ?? 99)), "label and name share a left edge").toBeLessThanOrEqual(1);
    expect(Math.abs((fruit?.x ?? 0) - (name?.x ?? 99)), "the pictures start under the title's left edge").toBeLessThanOrEqual(6);
    const titleMid = (name?.y ?? 0) + (name?.height ?? 0) / 2;
    expect(titleMid > (pill?.y ?? 0) && titleMid < (pill?.y ?? 0) + (pill?.height ?? 0), "the pill is on the title row").toBe(true);
    expect((pill?.x ?? 0) + (pill?.width ?? 0), "pinned to the right").toBeGreaterThan((card?.x ?? 0) + (card?.width ?? 0) - 20);
    expect((pill?.y ?? 99) + (pill?.height ?? 0), "the pill does not reach the pictures").toBeLessThanOrEqual(stackTop + 4);
  });

  // Measured on the head at rest, headless Chromium: 140px at 320 and 148px at 375 (the 320 card has smaller photos and a three-line hook).
  // The bound is the measured height plus about 4px, so a regression that grows the card by a line of text or reserves room for the pill fails.
  for (const [width, measured] of [[320, 140], [375, 148]]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the height bound is the measured height plus 4px.
    test(`the closed card is compact at ${width}px: about ${measured}px tall (under ${measured + 4}px), nothing reserved for the pill`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openTree(page, BEECH);
      const box = await page.locator(".tree-detail .tree-guide").boundingBox();
      expect(box?.height ?? 999).toBeLessThan(measured + 4);
      expect(box?.height ?? 0).toBeGreaterThan(measured - 20);
    });
  }

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from a2d379d): a closed stack photo expands the card instead of opening the viewer (the closed stack is part of the card's toggle).
  // Each photo is clicked where it shows: fruit is in front on the left, bark's right edge and leaf's right edge peek out behind it.
  const STACK_CLICK = { fruit: { x: 25, y: 50 }, bark: { x: 76, y: 30 }, leaf: { x: 76, y: 30 } };
  const KIND_TEXT = () => ({ fruit: FRUIT_TEXT, bark: BARK_TEXT, leaf: LEAF_TEXT });
  for (const kind of STACK_KINDS) {
    test(`a real click on the closed stack's ${kind} photo expands the card and does not open the photo viewer`, async ({ page }) => {
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      await stackPhoto(guide, kind).click({ position: STACK_CLICK[kind] });
      await expect(guide).toHaveJSProperty("open", true);
      await expect(toggleWord(guide)).toHaveText("Close");
      await expect(viewerOf(page), "no photo viewer opened").toBeHidden();
      await expect(rowButton(guide, kind), "the photo is now a row thumbnail").toBeVisible();
      // and the viewer still opens from that thumbnail
      await rowButton(guide, kind).click();
      await viewerShows(page, `Common Beech ${kind === "fruit" ? "buds & fruit" : kind}`, KIND_TEXT()[kind]);
    });
  }

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from a2d379d): a tap on the stack's photos toggles the card, as a tap anywhere on the summary does, and opens no viewer.
  test("a tap on the closed stack's photos expands the card, and a second tap on the summary closes it, with no viewer", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await stackPhoto(guide, "fruit").click({ position: STACK_CLICK.fruit });
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    await expect(viewerOf(page)).toBeHidden();
    await guide.locator("> summary .tree-guide-name").click();
    await expect(guide).toHaveJSProperty("open", false);
    await noAnimations(guide);
    await stackPhoto(guide, "leaf").click({ position: STACK_CLICK.leaf });
    await expect(guide).toHaveJSProperty("open", true);
    await expect(viewerOf(page)).toBeHidden();
  });

  // GUARD (proved: removing the open check in js/tree-guide.js's row-thumbnail click handler makes this fail): a click that reaches a closed
  // card's row thumbnail (a script, an assistive technology) must not open the photo viewer; only the open card's thumbnails do.
  test("a click on a closed card's row thumbnail opens no photo viewer", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toHaveJSProperty("open", false);
    for (const kind of STACK_KINDS) await rowButton(guide, kind).evaluate((button) => button.click());
    await expect(guide).toHaveJSProperty("open", false);
    await expect(viewerOf(page), "no photo viewer opened over the closed card").toBeHidden();
    await expect(page.locator(".tree-guide-viewer[open]")).toHaveCount(0);
  });

  // GUARD (proved: gating the click on `card.open` alone, which stays true until a close settles, makes this fail): a row thumbnail tapped
  // while the card is closing (or opening) does nothing, so a viewer never opens over a moving card and focus never has a gone thumbnail to
  // return to. The animations are paused part-way, so nothing depends on timing.
  for (const direction of ["open", "close"]) {
    test(`a row thumbnail tapped while the card is ${direction === "open" ? "opening" : "closing"} opens no photo viewer`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      if (direction === "close") { await expandGuide(guide); await noAnimations(guide); }
      const midMove = await guide.evaluate((card) => {
        card.querySelector("summary").click();
        const moves = document.getAnimations().filter((a) => { const t = a.effect && a.effect.target; return t && card.contains(t); });
        moves.forEach((a) => a.pause());
        const end = Math.max(...moves.map((m) => m.effect.getComputedTiming().endTime));
        moves.forEach((m) => { m.currentTime = end * 0.5; });
        card.querySelector('.tree-guide-row-btn[data-photo="bark"]').click();
        return { moving: card.classList.contains("tree-guide-moving"), open: card.open, viewer: !!document.querySelector(".tree-guide-viewer[open]") };
      });
      expect(midMove.moving, "the move is still running").toBe(true);
      if (direction === "close") expect(midMove.open, "a close keeps `open` until it settles").toBe(true);
      expect(midMove.viewer, "no photo viewer opened over the moving card").toBe(false);
      await guide.evaluate(() => document.getAnimations().forEach((a) => a.play()));
      await noAnimations(guide);
      await expect(guide).toHaveJSProperty("open", direction === "open");
      await expect(viewerOf(page)).toBeHidden();
    });
  }

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from a2d379d): the closed stack's photos are part of the summary, not controls.
  test("the closed stack is decoration, not controls: no role, tab stop or enlarge glyph, the pointer is the summary's, and the summary keeps its name and Enter toggles it", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    const stack = guide.locator("> summary .tree-guide-stack");
    expect(await stack.evaluate((el) => el.querySelectorAll("a, button, input, svg, [tabindex], [role]").length), "no control or glyph inside the stack").toBe(0);
    await expect(stack).toHaveAttribute("aria-hidden", "true");
    const cursors = await guide.evaluate((card) => [...card.querySelectorAll(".tree-guide-stack-photo")].map((img) => getComputedStyle(img).cursor));
    expect(cursors, "a photo does not promise zoom").toEqual(["pointer", "pointer", "pointer"]);
    await expect(guide.locator("> summary")).toHaveAccessibleName(/^How to identify\s+Common Beech\s+Explore\s+Smooth, silver-grey bark, like an elephant's skin\.$/);
    await expect(guide.locator("> summary")).not.toHaveAccessibleName(/enlarge/i);
    await guide.locator("> summary").focus();
    await page.keyboard.press("Enter");
    await expect(guide).toHaveJSProperty("open", true);
    await expect(viewerOf(page)).toBeHidden();
  });

  // REGRESSION (proved: fails with the pill's aria-hidden back on, where the visible word is missing from the name): label in name (WCAG 2.5.3),
  // so a voice user saying "click Explore" or "click Close" reaches the control. Only the visible word is in the name, whichever state the card is in.
  test("the summary's accessible name contains the visible Explore or Close word, and still reads the label, species and hook", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(toggleWord(guide)).toHaveText("Explore");
    await expect(summary).toHaveAccessibleName(/^How to identify\s+Common Beech\s+Explore\s+Smooth, silver-grey bark/);
    await expect(summary).not.toHaveAccessibleName(/Close/);
    await summary.click();
    await expect(guide).toHaveJSProperty("open", true);
    await expect(toggleWord(guide)).toHaveText("Close");
    await expect(summary).toHaveAccessibleName(/^How to identify\s+Common Beech\s+Close\s+Smooth, silver-grey bark/);
    await expect(summary).not.toHaveAccessibleName(/Explore/);
    await summary.click();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(summary).toHaveAccessibleName(/^How to identify\s+Common Beech\s+Explore\s+Smooth, silver-grey bark/);
  });

  test("the closed card's stack photos load straight away, even with the card below the first screen", async ({ page }) => {
    // The card is pushed far below the first screen (further than a browser's lazy-load margin), as a long species
    // description would. The row thumbnails inside the closed card are the same image files and would fill the browser cache
    // for the stack, so they are left out here: only the stack photos' own loading is under test.
    await page.addInitScript(() => {
      const rowPhoto = /<img class="tree-guide-row-photo"[^>]*>/g;
      const innerHTML = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
      Object.defineProperty(Element.prototype, "innerHTML", { ...innerHTML, set(html) { innerHTML.set.call(this, typeof html === "string" ? html.replace(rowPhoto, "") : html); } });
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = ".tree-detail .tree-guide { margin-top: calc(100vh * 12) !important; }";
        document.head.append(style);
      });
    });
    await openTree(page, BEECH);
    const photos = page.locator(".tree-detail .tree-guide .tree-guide-stack-photo");
    await expect(photos).toHaveCount(3);
    await expect(page.locator(".tree-detail .tree-guide .tree-guide-row-photo"), "the row thumbnails really are left out, so they cannot fill the cache").toHaveCount(0);
    // No scrolling first: scrolling would start a lazy image loading by itself. The card must really sit below the first screen.
    const below = await page.locator(".tree-detail .tree-guide").evaluate((card) => card.getBoundingClientRect().top >= window.innerHeight);
    expect(below, "the closed card starts below the first screen").toBe(true);
    // A lazy image would still be waiting for the scroll position; an eager one is already decoded.
    await expect.poll(() => photos.evaluateAll((imgs) => imgs.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
  });

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from a2d379d): a pointer press leaves no outline.
  test("a press on the closed stack leaves no outline round the card, its title row or anything in it, in light and dark", async ({ page }) => {
    for (const theme of ["light", "dark"]) {
      await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      const outlined = () => guide.evaluate((card) => [card, ...card.querySelectorAll("*")].filter((el) => { const s = getComputedStyle(el); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0; }).map((el) => el.className.baseVal ?? el.className));
      await stackPhoto(guide, "fruit").click({ position: STACK_CLICK.fruit });
      await expect(guide).toHaveJSProperty("open", true);
      expect(await outlined(), `${theme}: nothing is outlined after a pointer press`).toEqual([]);
      await guide.locator("> summary .tree-guide-name").click();
      await expect(guide).toHaveJSProperty("open", false);
      expect(await outlined(), `${theme}: nor after closing it again`).toEqual([]);
      await page.goto("about:blank");
    }
  });

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from a2d379d): keyboard focus rings only the Explore pill, in neutral ink; a pointer press clears it.
  test("keyboard focus on the card shows one quiet ring on the Explore pill, not a box round the card, and a pointer press does not", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const pill = guide.locator("> summary .tree-guide-toggle");
    const rings = () => guide.evaluate((card) => [card, ...card.querySelectorAll("*")].filter((el) => { const s = getComputedStyle(el); return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0; }).map((el) => ({ owner: el.className.baseVal ?? el.className, colour: getComputedStyle(el).outlineColor })));
    await guide.locator("> summary").focus();
    await page.keyboard.press("Shift"); // keyboard modality
    const kb = await rings();
    expect(kb.map((r) => r.owner), "exactly one ring, on the pill").toEqual(["tree-guide-toggle"]);
    const ink = await pill.evaluate((el) => getComputedStyle(el).outlineColor);
    expect(ink, "in the neutral ink, not green").toBe(await guide.evaluate((el) => getComputedStyle(el.querySelector(".tree-guide-name")).color));
    // a press on the summary clears it (a tap never leaves the ring behind) and a key press brings it back
    await guide.locator("> summary .tree-guide-name").click();
    expect(await rings(), "no ring after a pointer press").toEqual([]);
    await page.keyboard.press("Shift");
    expect((await rings()).map((r) => r.owner), "the ring is back for the keyboard").toEqual(["tree-guide-toggle"]);
  });

  test("tapping the text of the summary, or the Explore pill, still opens and closes the card", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.locator("> summary .tree-guide-name").click();
    await expect(guide).toHaveJSProperty("open", true);
    await expect(toggleWord(guide)).toHaveText("Close");
    await guide.locator("> summary .tree-guide-toggle").click();
    await expect(guide).toHaveJSProperty("open", false);
    await expandGuide(guide);
    await expect(stackPhoto(guide, "bark"), "the stack photos have unstacked into the rows").toBeHidden();
    await expect(stackPhoto(guide, "leaf")).toBeHidden();
    await expect(stackPhoto(guide, "fruit")).toBeHidden();
  });

  test("a click during a running move reverses it and the card settles with its body in step", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    // The first click starts a move; the animation is then seeked to its middle, so the second click lands mid-move with no timing guess.
    const interrupted = await guide.evaluate((card) => {
      const body = card.querySelector(".tree-guide-body");
      card.querySelector("summary").click();
      const [move] = body.getAnimations();
      move.currentTime = 100;
      const h = body.getBoundingClientRect().height;
      const running = card.classList.contains("tree-guide-moving");
      card.querySelector("summary").click();
      return { h, running, open: card.open };
    });
    expect(interrupted.running, "a move was running").toBe(true);
    expect(interrupted.h, "caught mid-move").toBeGreaterThan(0);
    expect(interrupted.open, "the interrupted open is still open while it reverses").toBe(true);
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.getByText(BARK_TEXT)).toBeHidden();
    await summary.click();
    await expect(guide).toHaveJSProperty("open", true);
    await expect(guide.getByText(BARK_TEXT)).toBeVisible();
    await summary.dblclick();
    await expect(guide).toHaveJSProperty("open", true);
    const body = guide.locator(".tree-guide-body");
    await expect.poll(() => body.evaluate((el) => `${el.style.cssText}|${el.getAnimations({ subtree: true }).length}`)).toBe("|0");
    await expect(summary).toBeFocused();
    await expect(toggleWord(guide)).toHaveText("Close");
  });

  // Per-frame sampling of the whole card, taken in the page, relative to the card's top-left so a page scroll is not movement.
  // Nothing else on the page may be moving either (a sheet or screen slide, a banner arriving): the move is read at a point in the viewport,
  // and anything still travelling when the click lands can leave that point over something other than the card.
  const settled = async (page) => {
    await page.waitForFunction(() => document.getAnimations().every((a) => !(a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest(".tree-guide-stack"))));
    await waitForUiToSettle(page);
  };
  const sampleCard = async (page, frames = 34) => { await settled(page); return sampleEvery(page,
    () => { document.querySelector(".tree-detail .tree-guide > summary").click(); },
    () => {
      const card = document.querySelector(".tree-detail .tree-guide");
      const top = card.getBoundingClientRect();
      const r = (el) => { const b = el.getBoundingClientRect(); return [b.x - top.x, b.y - top.y, b.width, b.height]; };
      const q = (sel) => card.querySelector(sel);
      const body = q(":scope > .tree-guide-body");
      const lastRow = [...body.querySelectorAll(".tree-guide-link, .sources-block .sources-row")].pop();
      return {
        isOpen: card.open, moving: card.classList.contains("tree-guide-moving"), card: top.bottom, cardHeight: top.height, bodyHeight: body.getBoundingClientRect().height,
        summary: r(q(":scope > summary")), head: r(q(".tree-guide-summary-head")), text: r(q(".tree-guide-summary-text")), pill: r(q(".tree-guide-toggle")),
        content: body.getBoundingClientRect().bottom, overflow: getComputedStyle(card).overflow,
        thumbs: ["fruit", "bark", "leaf"].map((kind) => { const t = q(`.tree-guide-row-btn[data-photo="${kind}"]`); const b = t.getBoundingClientRect(); return { x: b.x + b.width / 2 - top.x, y: b.y + b.height / 2 - top.y, w: b.width }; }),
      };
    }, frames, 16); };
  const near = (a, b, tolerance, label) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `${label}[${i}]`).toBeLessThanOrEqual(tolerance));
  const restState = (guide) => guide.evaluate((card) => {
    const top = card.getBoundingClientRect();
    const r = (el) => { const b = el.getBoundingClientRect(); return [b.x - top.x, b.y - top.y, b.width, b.height]; };
    return { summary: r(card.querySelector(":scope > summary")), head: r(card.querySelector(".tree-guide-summary-head")), pill: r(card.querySelector(".tree-guide-toggle")), word: r(card.querySelector(".tree-guide-toggle > span:not([style])")) };
  });

  for (const width of [320, 390, 1000]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the pill and title row are the same box open and closed.
    test(`the Explore and Close pill, and the title row it sits on, stay exactly where they are open and closed at ${width}px wide`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 800 });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      const pillBox = () => guide.evaluate((card) => { const t = card.getBoundingClientRect(); const p = card.querySelector(".tree-guide-toggle").getBoundingClientRect(); const w = [...card.querySelectorAll(".tree-guide-toggle > span")].find((el) => getComputedStyle(el).visibility === "visible").getBoundingClientRect(); const hd = card.querySelector(".tree-guide-summary-head").getBoundingClientRect(); const nm = card.querySelector(".tree-guide-name").getBoundingClientRect(); const lb = card.querySelector(".tree-guide-label").getBoundingClientRect(); return { pill: [p.x - t.x, p.y - t.y, p.width, p.height], word: [w.x - t.x, w.y - t.y], head: [hd.x - t.x, hd.y - t.y, hd.width, hd.height], title: [nm.x - t.x, nm.y - t.y, nm.width, nm.height, lb.x - t.x, lb.y - t.y] }; });
      const closed = await pillBox();
      await expandGuide(guide);
      const open = await pillBox();
      near(open.pill, closed.pill, 1, "pill");
      near(open.word, closed.word, 1, "label position inside the pill");
      near(open.head, closed.head, 1, "title row position and size");
      near(open.title, closed.title, 1, "label and species name");
      await guide.locator("> summary").click();
      near((await pillBox()).pill, closed.pill, 1, "pill after close");
    });
  }

  test("tree guide unstack: each stack photo flies to its own row thumbnail and the space grows inside the one box", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await settled(page);
    const stackRects = await guide.evaluate((card) => { const top = card.getBoundingClientRect(); return ["fruit", "bark", "leaf"].map((k) => { const b = card.querySelector(`.tree-guide-stack-photo[data-photo="${k}"]`).getBoundingClientRect(); return { x: b.x + b.width / 2 - top.x, y: b.y + b.height / 2 - top.y }; }); });
    const samples = await sampleCard(page);
    const last = samples[samples.length - 1];
    for (const [i, kind] of STACK_KINDS.entries()) {
      const start = samples[0].thumbs[i];
      expect(Math.hypot(start.x - stackRects[i].x, start.y - stackRects[i].y), `${kind} starts on its stack photo`).toBeLessThanOrEqual(3);
      // the bark thumbnail takes the stack's place (it only settles a few px away); the leaf and the buds & fruit photo drop to their own rows below
      const travelled = samples.some((sm) => Math.hypot(sm.thumbs[i].x - start.x, sm.thumbs[i].y - start.y) > 15 && Math.hypot(sm.thumbs[i].x - last.thumbs[i].x, sm.thumbs[i].y - last.thumbs[i].y) > 15);
      if (kind !== "bark") expect(travelled, `${kind} thumbnail is seen between the stack and its row, it does not just fade in`).toBe(true);
      else expect(Math.hypot(last.thumbs[i].x - start.x, last.thumbs[i].y - start.y), "bark lands where its stack photo was").toBeLessThanOrEqual(30);
    }
    await expect(guide).toHaveJSProperty("open", true);
    await expect(stackPhoto(guide, "bark")).toBeHidden();
    for (const kind of STACK_KINDS) await expect.poll(() => rowButton(guide, kind).evaluate((el) => `${el.style.transform}|${el.getAnimations().length}`)).toBe("|0");
    await expect.poll(() => guide.evaluate((card) => `${card.className.includes("moving")}|${card.querySelector(".tree-guide-body").style.cssText}`)).toBe("false|");
  });

  test("the soft landing of the unstack overshoots by only a few pixels and then rests exactly", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await settled(page);
    const frames = await sampleEvery(page,
      () => { document.querySelector(".tree-detail .tree-guide > summary").click(); },
      () => { const card = document.querySelector(".tree-detail .tree-guide"); const b = card.querySelector('.tree-guide-row-btn[data-photo="bark"]').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, card.getBoundingClientRect().top]; }, 40, 16);
    const rel = frames.map(([x, y, top]) => [x, y - top]);
    const end = rel[rel.length - 1];
    // The bark thumbnail starts a few px from rest (the stack photo it replaces is nearly where its row is); only what happens once it has arrived counts as overshoot.
    const arrived = rel.findIndex(([x, y]) => Math.hypot(x - end[0], y - end[1]) <= 8);
    const worst = Math.max(...rel.slice(Math.max(0, arrived)).map(([x, y]) => Math.hypot(x - end[0], y - end[1]) * (y > end[1] ? 1 : 0)));
    expect(worst, `max distance past rest: ${worst}`).toBeLessThanOrEqual(8);
    expect(Math.abs(rel[rel.length - 1][1] - rel[rel.length - 2][1]), "at rest on the last frames").toBeLessThanOrEqual(0.5);
    const exact = await rowButton(guide, "bark").evaluate((el) => getComputedStyle(el).transform);
    expect(exact, "no transform left once it has landed").toBe("none");
  });

  for (const direction of ["open", "close"]) {
    for (const width of [320, 390, 1000]) {
      // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the pill and title row hold still through every frame of the move.
      test(`during ${direction} at ${width}px the pill and title row never move, and the strip keeps its height until the move ends`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.setViewportSize({ width, height: 800 });
        await openTree(page, BEECH);
        const guide = page.locator(".tree-detail .tree-guide");
        await waitForGuidePhotos(guide);
        if (direction === "close") await expandGuide(guide);
        await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
        const samples = await sampleCard(page);
        expect(Math.max(...samples.map((x) => x.bodyHeight)) - Math.min(...samples.map((x) => x.bodyHeight)), "the body really moved").toBeGreaterThan(50);
        for (const sample of samples) {
          near(sample.pill, samples[0].pill, 1, "pill on every frame");
          near(sample.head, samples[0].head, 1, "title row on every frame");
          if (sample.moving && samples[0].moving) expect(Math.abs(sample.summary[3] - samples[0].summary[3]), "summary height while moving").toBeLessThanOrEqual(1);
        }
        // end states match the rest layouts
        const rest = await restState(guide);
        near(samples[samples.length - 1].pill, rest.pill, 1, "pill at rest");
      });
    }

    for (const width of [320, 390, 1000]) {
      // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): nothing in the header moves at any point of the move.
      test(`nothing in the header moves while the card ${direction}s at ${width}px: title, hook, label, pill and stack hold their place on the screen at every point of the move`, async ({ page }) => {
        // Every animation is paused and stepped through its own timeline, so a slow machine cannot drop frames out of the measurement.
        // Rects are viewport rects (not card-relative), so a scroll that nudged the card would also be caught.
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.setViewportSize({ width, height: 800 });
        await openTree(page, BEECH);
        const guide = page.locator(".tree-detail .tree-guide");
        await waitForGuidePhotos(guide);
        if (direction === "close") await expandGuide(guide);
        await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
        const slices = 30;
        const samples = await guide.evaluate((card, slices) => {
          const scroller = (() => { for (let el = card.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el; return null; })();
          const measure = () => ["summary", ".tree-guide-label", ".tree-guide-name", ".tree-guide-summary-hook", ".tree-guide-toggle", ".tree-guide-stack"].map((sel) => { const b = card.querySelector(sel).getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }).concat([[scroller ? scroller.scrollTop : 0, 0, 0, 0]]);
          card.querySelector("summary").click();
          // the card's own animations and the scroll-extent spacer's (a close holds the scroller's extent with it)
          const moves = document.getAnimations().filter((a) => { const t = a.effect && a.effect.target; return t && (card.contains(t) || (t.classList && t.classList.contains("tree-guide-scroll-hold"))); });
          for (const move of moves) move.pause();
          const end = Math.max(...moves.map((move) => move.effect.getComputedTiming().endTime));
          const out = [];
          for (let i = 0; i <= slices; i += 1) {
            for (const move of moves) move.currentTime = (end * i) / slices;
            out.push(measure());
          }
          return out;
        }, slices);
        for (const [i, sample] of samples.entries()) {
          sample.forEach((rect, r) => rect.forEach((v, c) => expect(Math.abs(v - samples[0][r][c]), `slice ${i} rect ${r}[${c}]`).toBeLessThanOrEqual(1)));
        }
      });
    }

    test(`during ${direction} the content stays inside the one box, whose bottom edge only grows on open and only shrinks on close`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      if (direction === "close") await expandGuide(guide);
      await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
      const samples = await sampleCard(page);
      for (const sample of samples.filter((x) => x.isOpen)) {
        expect(sample.content, "the growing body is inside the box").toBeLessThanOrEqual(sample.card + 1);
        expect(sample.overflow, "the box clips what has not opened yet").toBe("hidden");
      }
      await expect(guide).toHaveJSProperty("open", direction === "open");
      if (direction === "open") {
        const rest = await guide.evaluate((card) => ({ box: card.getBoundingClientRect().bottom, last: [...card.querySelectorAll(".tree-guide-link, .sources-block .sources-row")].pop().getBoundingClientRect().bottom }));
        expect(rest.last, "at rest the last row sits inside the box").toBeLessThanOrEqual(rest.box);
      }
      for (let i = 1; i < samples.length; i += 1) {
        const step = samples[i].cardHeight - samples[i - 1].cardHeight;
        expect(direction === "open" ? step : -step, `box height step ${i}`).toBeGreaterThanOrEqual(-1);
      }
    });
  }

  test("How to identify sits under the Help verify this tree box, and opening it moves only what is below the card", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const check = page.locator(".tree-detail .community-check").first();
    await expect(check).toBeVisible();
    const [checkBox, guideBox] = await Promise.all([check.boundingBox(), guide.boundingBox()]);
    expect(guideBox.y, "the guide is below the community check").toBeGreaterThan(checkBox.y + checkBox.height - 1);
    expect(guideBox.y - (checkBox.y + checkBox.height), "one gap, no doubled margins").toBeLessThanOrEqual(20);
    const offset = () => check.evaluate((el) => el.offsetTop);
    const beforeCheck = await offset();
    await expandGuide(guide);
    expect(Math.abs((await offset()) - beforeCheck), "the box above does not move").toBeLessThanOrEqual(1);
  });

  test("the open card has an In the Forest row in the same list style, with no photo and no filler, hidden when closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const row = guide.locator(".tree-guide-cue", { hasText: "In the Forest" });
    await expect(row).toBeHidden();
    await expandGuide(guide);
    await expect(row).toBeVisible();
    await expect(row.locator(".tree-guide-part")).toHaveText("In the Forest");
    await expect(row).toContainText("hillier");
    await expect(row.locator("img, button")).toHaveCount(0);
    await expect(guide.getByText("55,000")).toHaveCount(0);
    await expect(guide.getByText("In Epping Forest")).toHaveCount(0);
    await expect(guide.getByText("Source: Epping Forest Heritage Trust")).toHaveCount(0);
    // the same row style as Bark: same fill and radius, and the label in the same style
    const same = await guide.evaluate((card) => { const a = getComputedStyle(card.querySelector('.tree-guide-cue[data-part="bark"]')); const r = [...card.querySelectorAll(".tree-guide-cue")].find((x) => x.textContent.startsWith("In the Forest")); const b = getComputedStyle(r); return [a.backgroundColor === b.backgroundColor, a.borderRadius === b.borderRadius, a.fontSize === b.fontSize]; });
    expect(same).toEqual([true, true, true]);
    // it follows Buds & fruit, spans the full width (no empty column beside it) and sits inside the card
    const [fruit, forest, card] = await Promise.all([rowOf(guide, "fruit").boundingBox(), row.boundingBox(), guide.boundingBox()]);
    expect(forest?.y ?? 0, "after the photo rows").toBeGreaterThan((fruit?.y ?? 0) + (fruit?.height ?? 0) - 1);
    expect(Math.abs((forest?.width ?? 0) - (fruit?.width ?? 1)), "same width as the photo rows").toBeLessThanOrEqual(1);
    const text = await row.locator(".tree-guide-cue-text").boundingBox();
    expect((text?.x ?? 99) - (forest?.x ?? 0), "text starts at the row's own left padding, not in a hanging column").toBeLessThanOrEqual(20);
    expect((forest?.x ?? 0) + (forest?.width ?? 0)).toBeLessThanOrEqual((card?.x ?? 0) + (card?.width ?? 0));
  });

  test("the Heritage Trust is credited in the shared Sources block, not as a link row or beside the row", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const sources = guide.locator(".sources-block");
    await sources.scrollIntoViewIfNeeded();
    await expect(sources.getByRole("heading", { name: "Sources" })).toBeVisible();
    await expect(sources).toContainText("Forest notes adapted from this source");
    const source = sources.getByRole("link", { name: /Epping Forest Heritage Trust/ });
    await expect(source).toBeVisible();
    await expect(source).toHaveAttribute("target", "_blank");
    await expect(source).toHaveAttribute("href", /efht\.org\.uk/);
    await expect(source).toContainText("efht.org.uk");
    await expect(source).toHaveAccessibleName(/opens in a new tab/);
    expect(await guide.locator(".tree-guide-links a, .tree-guide-cues a").evaluateAll((links) => links.filter((a) => /efht\.org\.uk/.test(a.href)).length), "no Heritage Trust link row or link beside the rows").toBe(0);
  });

  test("the first link lists the nearest trees of the same species only, more than three of them, and Back returns to this tree", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const first = guide.locator(".tree-guide-links a").first();
    await expect(first).toHaveText("Find other beech trees");
    await expect(first).toHaveAttribute("href", "/nearby/search?species=beech");
    await expect(first).not.toHaveAttribute("target", /.+/);
    await first.click();
    await expect(page).toHaveURL(/\/nearby\/search\?species=beech/);
    await expect(page.locator("#mapSearchResults .search-species-heading")).toContainText("Beech trees near you");
    const rows = page.locator("#mapSearchResults .nearest-list > li button");
    await expect.poll(() => rows.count()).toBeGreaterThan(3);
    const verdicts = await page.evaluate(() => [...document.querySelectorAll("#mapSearchResults [data-search-type='tree']")].map((el) => {
      const tree = state.trees.find((t) => String(searchResultKey("tree", t)) === el.dataset.searchKey);
      const guide = tree && treeGuideFor(tree.commonName, tree.latinName);
      return guide ? guide.key : "unresolved";
    }));
    expect(new Set(verdicts), "every row is a beech, however its common name is recorded").toEqual(new Set(["beech"]));
    const metres = await page.evaluate(() => [...document.querySelectorAll("#mapSearchResults [data-search-type='tree']")].map((el) => { const t = state.trees.find((x) => String(searchResultKey("tree", x)) === el.dataset.searchKey); return searchResultDistance("tree", t); }));
    expect(metres, "nearest first").toEqual([...metres].sort((a, b) => a - b));
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".tree-detail .tree-guide")).toHaveJSProperty("open", false);
  });

  test("Find other trees then Back after an animated open leaves the card and the scroll position sane", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.locator("> summary").click();
    await expect(guide).toHaveJSProperty("open", true);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await guide.locator(".tree-guide-links a").first().click();
    await expect(page).toHaveURL(/species=beech/);
    await page.goBack();
    const back = page.locator(".tree-detail .tree-guide");
    await expect(back).toBeVisible();
    await expect.poll(() => back.evaluate((el) => `${el.className}|${el.querySelector(".tree-guide-body").style.cssText}|${el.getAnimations({ subtree: true }).length}`)).not.toMatch(/moving|clip/);
    const scroll = await page.evaluate(() => document.querySelector("#inspectorBody").scrollTop);
    expect(scroll).toBeGreaterThanOrEqual(0);
    await back.locator("> summary").click();
    await expect(back).toHaveJSProperty("open", true);
  });

  // The close announces itself at once: `open` stays true until the animation settles, so the body is made inert and the summary
  // reports collapsed from the first frame (no timing guess: the click and the reads are in one task).
  test("tapping close hides the body from assistive tech immediately and the card ends closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    const during = await guide.evaluate((card) => {
      const body = card.querySelector(".tree-guide-body");
      const link = body.querySelector("a, button");
      link.focus();
      card.querySelector("summary").click();
      return { moving: card.classList.contains("tree-guide-moving"), open: card.open, inert: body.inert, expanded: card.querySelector("summary").getAttribute("aria-expanded"), focusInSummary: document.activeElement === card.querySelector("summary") };
    });
    expect(during.moving, "the close animation is still playing").toBe(true);
    expect(during.open, "the visual close has not finished").toBe(true);
    expect(during.inert, "the body is out of the accessibility tree and focus order").toBe(true);
    expect(during.expanded).toBe("false");
    expect(during.focusInSummary, "focus moved out of the closing body").toBe(true);
    await expect(guide).toHaveJSProperty("open", false);
    await expect.poll(() => guide.evaluate((card) => `${card.querySelector(".tree-guide-body").inert}|${card.querySelector("summary").hasAttribute("aria-expanded")}`)).toBe("false|false");
  });

  test("re-opening mid-close ends open and interactive", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    const mid = await guide.evaluate((card) => {
      card.querySelector("summary").click();
      const inertWhileClosing = card.querySelector(".tree-guide-body").inert;
      card.querySelector("summary").click();
      return { inertWhileClosing, inertAfterReopen: card.querySelector(".tree-guide-body").inert, expanded: card.querySelector("summary").hasAttribute("aria-expanded") };
    });
    expect(mid.inertWhileClosing).toBe(true);
    expect(mid.inertAfterReopen).toBe(false);
    expect(mid.expanded).toBe(false);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await expect(guide).toHaveJSProperty("open", true);
    await expect(guide.locator(".tree-guide-body")).toHaveJSProperty("inert", false);
    await rowButton(guide, "bark").click();
    await expect(viewerOf(page)).toBeVisible();
  });

  test("leaving the tree mid-close slides out the card as it settles (closed), not at its pre-close height", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    const ghost = await guide.evaluate((card) => new Promise((resolve) => {
      const scroll = card.closest(".inspector-scroll");
      card.querySelector("summary").click(); // starts the close
      card.querySelector(".tree-guide-links a").click(); // leaves for the species screen while it is moving
      let frames = 0;
      const look = () => {
        const clone = scroll.querySelector(".inspector-screen-ghost .tree-guide");
        if (clone) { resolve({ open: clone.open, inert: clone.querySelector(".tree-guide-body").inert, style: clone.querySelector(".tree-guide-body").style.cssText }); return; }
        frames += 1;
        if (frames > 120) resolve(null); else requestAnimationFrame(look);
      };
      look();
    }));
    expect(ghost, "the outgoing screen slid as a ghost").not.toBeNull();
    expect(ghost.open, "the ghost shows the settled, closed card").toBe(false);
    expect(ghost.style, "no mid-move inline clip left on the ghost").toBe("");
    expect(ghost.inert, "the ghost body is not left inert").toBe(false);
  });

  test("the species lens caps at 30 rows with a Closest 30 of N line, and Search everything returns to plain search with the field focused", async ({ page }) => {
    await openSpeciesLens(page, { count: 45 });
    await expect(page.locator("#mapSearchResults .search-species-count")).toHaveText("Closest 30 of 45");
    await expect(page.locator("#mapSearchResults .nearest-list > li")).toHaveCount(30);
    await page.getByRole("button", { name: "Search everything" }).click();
    await expect(page).toHaveURL(/\/nearby\/search$/);
    await expect(page.locator("#mapSearchResults .search-species-heading")).toHaveCount(0);
    await expect(page.locator("#mapSearchInput")).toBeFocused();
  });

  test("typing in the search field leaves the species lens for an ordinary search", async ({ page }) => {
    await openSpeciesLens(page, { count: 12 });
    await expect(page.locator("#mapSearchResults .search-species-count")).toHaveText("12 trees");
    await page.locator("#mapSearchInput").fill("pub");
    await expect(page.locator("#mapSearchResults .search-species-heading")).toHaveCount(0);
    await expect(page).toHaveURL(/q=pub/);
    await expect(page).not.toHaveURL(/species=/);
  });

  test("the species lens survives a reload and a direct load, and an unknown species falls back to plain search", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page, "/nearby/search?species=beech");
    await expect(page.locator("#mapSearchResults .search-species-heading")).toContainText("Beech trees near you");
    await page.reload();
    await expect(page.locator("#mapSearchResults .search-species-heading")).toContainText("Beech trees near you");
    await page.goto("/nearby/search?species=not-a-tree");
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await expect(page.locator("#mapSearchResults .search-species-heading")).toHaveCount(0);
    await expect(page.locator("#mapSearchResults")).toContainText("Search for a tree tag or species");
  });

  test("the species lens says so when no tree of the species is found, and while trees are still loading", async ({ page }) => {
    await openSpeciesLens(page, { count: 0 });
    await expect(page.locator("#mapSearchResults")).toContainText("No beech trees found.");
    await page.evaluate(() => { window.treesOrPlacesLoading = () => true; renderSearchResults(); });
    await expect(page.locator("#mapSearchResults")).toContainText("Still loading trees, results may be incomplete");
    await expect(page.locator("#mapSearchResults")).not.toContainText("No beech trees found.");
    await expect(page.locator("#mapSearchResults p.empty:empty")).toHaveCount(0);
  });


  test("the viewer's longer description shows under the photo and changes with See leaf", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await rowButton(guide, "bark").click();
    const viewer = viewerOf(page);
    await expect(viewer.locator(".tree-guide-viewer-detail")).toContainText(/hornbeam/i);
    const bark = await viewer.locator(".tree-guide-viewer-detail").textContent();
    await viewer.getByRole("button", { name: "See leaf" }).click();
    await expect(viewer.locator(".tree-guide-viewer-detail")).toContainText("lime green");
    expect(await viewer.locator(".tree-guide-viewer-detail").textContent()).not.toBe(bark);
    await expect(viewer.locator(".tree-guide-viewer-live")).toContainText("lime green");
  });

  for (const size of [{ width: 375, height: 667 }, { width: 320, height: 568 }]) {
    test(`the viewer on a ${size.width}x${size.height} screen with the longest description keeps Close and See other reachable inside it`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize(size);
      await openTree(page, MISLABELLED_HORNBEAM);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      await openViewerOnPhoto(guide, "bark");
      const viewer = viewerOf(page);
      await expect(viewer).toBeVisible();
      const other = viewer.getByRole("button", { name: /^See/ }).last(); // the lower of the two "See ..." buttons
      await other.scrollIntoViewIfNeeded();
      await expect(other).toBeInViewport();
      await expect(viewer.getByRole("button", { name: "Close" })).toBeInViewport();
      const [box, v] = await Promise.all([other.boundingBox(), viewer.boundingBox()]);
      expect(box.y + box.height, "See other is inside the dialog").toBeLessThanOrEqual(v.y + v.height + 1);
    });
  }

  test("the stack photo and the travelling thumbnail look the same at the handover: same box and same border on the first and last frame", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    // No wait for the first-visit entrance animation: tapping straight away must not read a stale, offset start.
    let stack = null;
    const first = await page.evaluate(() => { document.querySelector(".tree-detail .tree-guide > summary").click(); const el = document.querySelector('.tree-detail .tree-guide-row-btn[data-photo="bark"]'); const b = el.getBoundingClientRect(); const c = getComputedStyle(el); const sp = document.querySelector('.tree-detail .tree-guide-stack-photo[data-photo="bark"]'); const sb = sp.getBoundingClientRect(); const sc = getComputedStyle(sp); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, border: ((parseFloat(c.borderTopWidth) + parseFloat(c.paddingTop)) * (sp.offsetWidth / el.offsetWidth)).toFixed(1) + c.borderTopColor, shadow: c.boxShadow !== "none", stack: { x: sb.x + sb.width / 2, y: sb.y + sb.height / 2, w: sb.width, border: parseFloat(sc.borderTopWidth).toFixed(1) + sc.borderTopColor } }; });
    // the stack photo is read after the tap (the entrance animation has been finished by it), as the untransformed rest it should start from
    stack = first.stack;
    expect(Math.hypot(first.x - stack.x, first.y - stack.y), "starts on the stack photo").toBeLessThanOrEqual(3);
    expect(Math.abs(first.w - stack.w), "same size").toBeLessThanOrEqual(3);
    expect(first.border, "same border").toBe(stack.border);
    expect(first.shadow).toBe(true);
    await expect(guide).toHaveJSProperty("open", true);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    // close: the last frame before the stack returns matches the stack photo that replaces it
    const closing = await page.evaluate(() => new Promise((resolve) => {
      const card = document.querySelector(".tree-detail .tree-guide");
      const thumb = () => card.querySelector('.tree-guide-row-btn[data-photo="bark"]');
      let last = null;
      const grab = () => { const b = thumb().getBoundingClientRect(); const c = getComputedStyle(thumb()); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, border: ((parseFloat(c.borderTopWidth) + parseFloat(c.paddingTop)) * (card.querySelector('.tree-guide-stack-photo[data-photo="bark"]').offsetWidth / thumb().offsetWidth)).toFixed(1) + c.borderTopColor }; };
      card.querySelector("summary").click();
      const tick = () => {
        if (!card.open) { const s = card.querySelector('.tree-guide-stack-photo[data-photo="bark"]').getBoundingClientRect(); const c = getComputedStyle(card.querySelector('.tree-guide-stack-photo[data-photo="bark"]')); resolve({ last, stack: { x: s.x + s.width / 2, y: s.y + s.height / 2, w: s.width, border: c.borderTopWidth + c.borderTopColor } }); return; }
        last = grab();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(Math.hypot(closing.last.x - closing.stack.x, closing.last.y - closing.stack.y), "the last thumbnail frame sits on the returning stack photo").toBeLessThanOrEqual(12);
    expect(Math.abs(parseFloat(closing.last.border) - parseFloat(closing.stack.border)), "and has nearly the same border by then").toBeLessThanOrEqual(1);
  });

  // Steps the whole move by pausing every animation and setting its time (no sleeps, no dropped frames), reading each thumbnail's drawn rect, tilt,
  // frame (border plus padding) and enlarge glyph, the stack photos', and what is on top where the two photos overlap. Frames run along the
  // move's own timeline: the stack end is the first frame of an open and the last of a close.
  const scrubMove = async (page, guide, direction, slices) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 375, height: 1300 });
    await openTree(page, BEECH);
    await waitForGuidePhotos(guide);
    await settled(page);
    // the card sits at the foot of the sheet's scroll, under the tab bar until it is scrolled to, as it is for a visitor reaching it
    await guide.locator("summary").scrollIntoViewIfNeeded();
    await settled(page);
    // The move is read at its first frame, from where the stack photos and the thumbnails sit when the card is clicked, so what the test
    // means is a card whose layout has stopped changing: fonts in, and every stack photo and thumbnail on the same box for 8 frames running.
    await page.evaluate(() => document.fonts.ready);
    await guide.evaluate((card) => new Promise((resolve) => {
      const boxes = () => [...card.querySelectorAll(".tree-guide-stack-photo, .tree-guide-row-btn")].map((el) => { const b = el.getBoundingClientRect(); return `${b.x},${b.y},${b.width},${b.height}`; }).join("|");
      let last = boxes(); let calm = 0;
      const tick = () => { const now = boxes(); calm = now === last ? calm + 1 : 0; last = now; if (calm >= 8) resolve(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }));
    if (direction === "close") { await expandGuide(guide); await noAnimations(guide); }
    return guide.evaluate((card, { slices, direction }) => {
      const angle = (el) => { const m = getComputedStyle(el).transform; if (m === "none") return 0; const v = m.match(/matrix\((.*)\)/)[1].split(",").map(Number); return Math.atan2(v[1], v[0]) * 180 / Math.PI; };
      const rect = (el) => { const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; };
      const photo = (kind) => card.querySelector(`.tree-guide-stack-photo[data-photo="${kind}"]`);
      const thumb = (kind) => card.querySelector(`.tree-guide-row-btn[data-photo="${kind}"]`);
      const STACK_KINDS = ["fruit", "bark", "leaf"];
      const meet = (kinds) => { const bs = kinds.map((k) => photo(k).getBoundingClientRect()); return [(Math.max(...bs.map((b) => b.x)) + Math.min(...bs.map((b) => b.right))) / 2, (Math.max(...bs.map((b) => b.y)) + Math.min(...bs.map((b) => b.bottom))) / 2]; };
      const topBefore = direction === "open" ? (() => { const p = meet(STACK_KINDS); const el = document.elementFromPoint(p[0], p[1]); const hit = el && el.closest("[data-photo]"); return hit ? hit.dataset.photo : null; })() : null;
      card.querySelector("summary").click();
      const stackRects = STACK_KINDS.map((k) => rect(photo(k)));
      const point = meet(STACK_KINDS); // where all three overlap
      // a closing card's body is inert (#1076) and hit testing skips inert content, so lift it for the instant of the read and put it back
      const onTop = () => { const body = card.querySelector(".tree-guide-body"); const wasInert = body.inert; body.inert = false; const el = document.elementFromPoint(point[0], point[1]); body.inert = wasInert; const hit = el && el.closest("[data-photo]"); missed = hit ? "" : (el ? `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).join(".")}` : ""}` : "nothing (the point is outside the viewport)"); return hit ? hit.dataset.photo : null; };
      let missed = "";
      const stack = { rects: stackRects, tilts: STACK_KINDS.map((k) => parseFloat(getComputedStyle(photo(k)).getPropertyValue("--tilt"))), point, frame: parseFloat(getComputedStyle(photo("fruit")).borderTopWidth), size: [photo("fruit").offsetWidth, photo("fruit").offsetHeight], onTop: topBefore };
      const moves = document.getAnimations().filter((a) => { const t = a.effect && a.effect.target; return t && (card.contains(t) || (t.classList && t.classList.contains("tree-guide-scroll-hold"))); });
      moves.forEach((a) => a.pause());
      const end = Math.max(...moves.map((m) => m.effect.getComputedTiming().endTime));
      const frames = [];
      for (let i = 0; i <= slices; i += 1) {
        moves.forEach((m) => { m.currentTime = (end * i) / slices; });
        frames.push({
          onTop: onTop(),
          missed,
          thumbs: STACK_KINDS.map((k) => { const t = thumb(k); const cs = getComputedStyle(t); return { rect: rect(t), angle: angle(t), frame: parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop), glyph: parseFloat(getComputedStyle(t.querySelector(".tree-guide-enlarge")).opacity), image: rect(t.querySelector(".tree-guide-row-photo")) }; }),
        });
      }
      moves.forEach((m) => m.finish());
      return { stack, frames };
    }, { slices, direction });
  };

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from d1f0ae7): on d1f0ae7 bark was drawn behind leaf where the thumbnails overlap and the thumbnail's enlarge glyph was fully shown at the handover.
  for (const direction of ["open", "close"]) {
    test(`on ${direction} each photo is the same box, tilt, frame and layer as its stack photo (and has no glyph yet) where the two meet, and gets there smoothly`, async ({ page }) => {
      const guide = page.locator(".tree-detail .tree-guide");
      const { stack, frames } = await scrubMove(page, guide, direction, 40);
      const start = direction === "open" ? frames[0] : frames[frames.length - 1];
      const rest = direction === "open" ? frames[frames.length - 1] : frames[0];
      for (const [i, kind] of STACK_KINDS.entries()) {
        const thumb = start.thumbs[i];
        near(thumb.rect, stack.rects[i], 0.6, `${kind} thumbnail box against its stack photo`);
        expect(Math.abs(thumb.angle - stack.tilts[i]), `${kind} tilt against its stack photo`).toBeLessThanOrEqual(0.1);
        // the picture inside the frame is where the stack photo's picture is: the stack photo's box less its 2px border, turned by its tilt
        const turn = Math.abs(stack.tilts[i]) * Math.PI / 180;
        const inner = [(stack.size[0] - 2 * stack.frame) * Math.cos(turn) + (stack.size[1] - 2 * stack.frame) * Math.sin(turn), (stack.size[0] - 2 * stack.frame) * Math.sin(turn) + (stack.size[1] - 2 * stack.frame) * Math.cos(turn)];
        expect(Math.abs(thumb.image[2] - inner[0]), `${kind} picture width inside its frame`).toBeLessThanOrEqual(0.8);
        expect(Math.abs(thumb.image[3] - inner[1]), `${kind} picture height inside its frame`).toBeLessThanOrEqual(0.8);
        expect(thumb.glyph, `${kind} thumbnail's own enlarge glyph is gone at the handover, where the glyph-less stack photo is`).toBeLessThanOrEqual(0.05);
        expect(rest.thumbs[i].glyph, `${kind} thumbnail's glyph is back at rest`).toBeGreaterThanOrEqual(0.95);
      }
      expect(stack.frame, "the stack photo has a real frame to match").toBeGreaterThanOrEqual(2);
      expect(start.onTop, `buds & fruit is in front of bark and leaf where they overlap on the thumbnails, as it is on the stack (the point was over: ${start.missed || "a photo"})`).toBe("fruit");
      if (direction === "open") expect(stack.onTop, "and the stack had buds & fruit in front").toBe("fruit");
      else await expect.poll(() => guide.evaluate((card, point) => { const el = document.elementFromPoint(point[0], point[1]); const hit = el && el.closest("[data-photo]"); return `${card.open}|${hit ? hit.dataset.photo : null}`; }, stack.point)).toBe("false|fruit");
      // no photo steps: every frame is within a small distance of the last in tilt, frame width and glyph
      for (let f = 1; f < frames.length; f += 1) {
        for (const [i, kind] of STACK_KINDS.entries()) {
          const a = frames[f - 1].thumbs[i]; const b = frames[f].thumbs[i];
          expect(Math.abs(b.frame - a.frame), `${kind} frame width step at ${f}`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(b.glyph - a.glyph), `${kind} glyph opacity step at ${f}`).toBeLessThanOrEqual(0.3);
          expect(Math.abs(b.angle - a.angle), `${kind} tilt step at ${f}`).toBeLessThanOrEqual(1.5);
        }
      }
    });

    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, d1f0ae7 already unwound the tilt one way): a photo's tilt winds one way between the stack's and flat.
    test(`on ${direction} each photo's tilt eases one way between the stack's tilt and flat, with no jump or reversal`, async ({ page }) => {
      const guide = page.locator(".tree-detail .tree-guide");
      const { stack, frames } = await scrubMove(page, guide, direction, 40);
      const along = direction === "open" ? frames : frames.slice().reverse(); // always stack to rest
      for (const [i, kind] of STACK_KINDS.entries()) {
        const turns = along.map((f) => Math.abs(f.thumbs[i].angle));
        expect(turns[0], `${kind} starts at the stack's tilt`).toBeGreaterThan(Math.abs(stack.tilts[i]) - 0.1);
        expect(turns[turns.length - 1], `${kind} ends flat`).toBeLessThanOrEqual(0.05);
        for (let f = 1; f < turns.length; f += 1) expect(turns[f] - turns[f - 1], `${kind} tilt only unwinds (step ${f})`).toBeLessThanOrEqual(0.05);
        // bark's 1deg tilt is too slight to catch part-way
        if (Math.abs(stack.tilts[i]) > 2) expect(along.some((f) => Math.abs(f.thumbs[i].angle) > 0.5 && Math.abs(f.thumbs[i].angle) < Math.abs(stack.tilts[i]) - 0.5), `${kind} is seen part-way between tilted and flat`).toBe(true);
      }
    });
  }

  // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): a mid-move reversal keeps the tilt continuous at the click.
  test("reversing a move half-way turns each photo back smoothly: the tilt does not jump where the click lands and returns to the stack's", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await settled(page);
    const result = await guide.evaluate((card) => {
      const angle = (el) => { const m = getComputedStyle(el).transform; if (m === "none") return 0; const v = m.match(/matrix\((.*)\)/)[1].split(",").map(Number); return Math.atan2(v[1], v[0]) * 180 / Math.PI; };
      const thumbs = ["fruit", "bark", "leaf"].map((k) => card.querySelector(`.tree-guide-row-btn[data-photo="${k}"]`));
      card.querySelector("summary").click();
      const moves = document.getAnimations().filter((a) => { const t = a.effect && a.effect.target; return t && (card.contains(t) || (t.classList && t.classList.contains("tree-guide-scroll-hold"))); });
      moves.forEach((a) => a.pause());
      const end = Math.max(...moves.map((m) => m.effect.getComputedTiming().endTime));
      moves.forEach((m) => { m.currentTime = end * 0.4; });
      const before = thumbs.map(angle);
      card.querySelector("summary").click(); // reverses every animation
      moves.forEach((a) => a.pause());
      const after = thumbs.map(angle);
      const back = [];
      for (let i = 0; i <= 20; i += 1) { moves.forEach((m) => { m.currentTime = (end * 0.4 * (20 - i)) / 20; }); back.push(thumbs.map(angle)); }
      return { before, after, back, stillOpening: card.open, closing: card.classList.contains("tree-guide-closing") };
    });
    expect(result.closing, "the click turned the move round").toBe(true);
    result.before.forEach((angle, i) => expect(Math.abs(result.after[i] - angle), `thumbnail ${i} tilt at the click`).toBeLessThanOrEqual(0.1));
    for (const [i, tilt] of [5, 1, 5].entries()) {
      const turns = result.back.map((row) => Math.abs(row[i]));
      for (let f = 1; f < turns.length; f += 1) expect(turns[f] - turns[f - 1], `thumbnail ${i} tilt only winds back up (step ${f})`).toBeGreaterThanOrEqual(-0.05);
      expect(turns[turns.length - 1], `thumbnail ${i} is back to the stack's tilt`).toBeGreaterThan(tilt - 0.1);
    }
  });

  for (const direction of ["open", "close"]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): a photo failing mid-move must not disturb the settle or the title row.
    test(`a photo failing in the middle of an animated ${direction} settles cleanly with the title row unchanged`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      if (direction === "close") await expandGuide(guide);
      await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
      await waitForUiToSettle(page); // the sheet has finished sizing itself, so the title row's place is read at rest
      const before = await guide.locator("> summary .tree-guide-summary-head").boundingBox();
      await guide.evaluate((card) => {
        card.querySelector("summary").click();
        for (const img of card.querySelectorAll('img[data-photo="leaf"]')) img.dispatchEvent(new Event("error"));
      });
      await expect(guide).toHaveJSProperty("open", direction === "open");
      await expect.poll(() => guide.evaluate((el) => `${el.className.includes("moving")}|${el.getAnimations({ subtree: true }).length}|${el.querySelector(".tree-guide-body").style.cssText}`)).toBe("false|0|");
      await expect(rowButton(guide, "leaf")).toBeHidden();
      if (direction === "open") await expect(rowOf(guide, "leaf"), "the leaf description stays").toBeVisible();
      else await expect(guide).toHaveJSProperty("open", false);
      const after = await guide.locator("> summary .tree-guide-summary-head").boundingBox();
      expect(Math.abs(after.height - before.height), "the title row did not snap").toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y), "the title row did not move").toBeLessThanOrEqual(1);
      if (direction === "open") await expect(rowButton(guide, "bark")).toBeVisible();
    });
  }

  test("with a large root font the header grows rather than clip the hook, and the pill keeps clear of the stack and the words", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 800 });
    await openTree(page, MISLABELLED_HORNBEAM);
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; window.dispatchEvent(new Event("resize")); });
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    const result = await guide.evaluate((card) => {
      const r = (sel) => card.querySelector(sel).getBoundingClientRect();
      const hook = card.querySelector(".tree-guide-summary-hook");
      return { pill: r(".tree-guide-toggle"), stack: r(".tree-guide-stack"), hook: hook.getBoundingClientRect(), hookCut: hook.scrollHeight > hook.clientHeight + 1, summary: r("summary"), overflowX: card.scrollWidth - card.clientWidth };
    });
    expect(result.hookCut, "the hook is shown whole").toBe(false);
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    expect(overlap(result.pill, result.hook), "pill clear of the hook").toBe(false);
    expect(overlap(result.pill, result.stack), "pill clear of the stack").toBe(false);
    expect(result.pill.bottom, "pill inside the header").toBeLessThanOrEqual(result.summary.bottom + 1);
    expect(result.pill.bottom, "pill on the title row, above the strip").toBeLessThanOrEqual(result.stack.top + 8);
    expect(result.overflowX, "no sideways overflow").toBeLessThanOrEqual(1);
  });

  for (const width of [320, 390, 1000]) {
    test(`the scroll position never changes while the card opens or closes at ${width}px, and a close at the very end settles with one eased scroll afterwards`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width, height: 520 });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      const track = (frames) => sampleEvery(page,
        () => { document.querySelector(".tree-detail .tree-guide > summary").click(); },
        () => { const card = document.querySelector(".tree-detail .tree-guide"); let top = 0; for (let el = card.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) { top = el.scrollTop; break; } const p = card.querySelector(".tree-guide-toggle").getBoundingClientRect(); let sh = 0; for (let el = card.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) { sh = el.scrollHeight; break; } return { top, sh, pill: [p.x, p.y], moving: card.classList.contains("tree-guide-moving") }; }, frames, 16);
      // The screen slide (js/inspector.js applyScreenTransition) holds the panel at overflow:hidden for ~310ms, so for that long the card has no
      // scrolling ancestor to measure. Let it finish first, as the other scroll tests do (issue #1101).
      await waitForUiToSettle(page);
      // open in the middle of the scroller
      await guide.evaluate((card) => card.scrollIntoView({ block: "center", behavior: "instant" }));
      await scrollerStill(guide);
      await waitForUiToSettle(page);
      const openFrames = await track(34);
      expect(Math.max(...openFrames.map((f) => f.top)) - Math.min(...openFrames.map((f) => f.top)), "scrollTop during open").toBeLessThanOrEqual(1);
      expect(Math.max(...openFrames.map((f) => f.sh)) - Math.min(...openFrames.map((f) => f.sh)), "the held scroll extent during open").toBeLessThanOrEqual(1);
      openFrames.forEach((f) => { expect(Math.abs(f.pill[1] - openFrames[0].pill[1]), "pill on screen during open").toBeLessThanOrEqual(1); });
      await noAnimations(guide);
      // close with the open card's end at the end of the scroller: the content gets shorter than the scroll position
      await markScroller(guide);
      const before = await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; return { top: el.scrollTop, scrollable: el.scrollHeight - el.clientHeight }; });
      expect(before.scrollable, "the scroller is scrollable at the end of an open card").toBeGreaterThan(40);
      expect(before.top, "and scrolled to its end").toBeGreaterThan(40);
      const closeFrames = await track(30);
      const during = closeFrames.filter((f) => f.moving);
      expect(during.length, "frames caught inside the move").toBeGreaterThan(2);
      expect(Math.max(...during.map((f) => f.top)) - Math.min(...during.map((f) => f.top)), "scrollTop during the close move").toBeLessThanOrEqual(1);
      expect(Math.max(...during.map((f) => f.sh)) - Math.min(...during.map((f) => f.sh)), "the held scroll extent during the close move").toBeLessThanOrEqual(1);
      during.forEach((f) => { expect(Math.abs(f.pill[1] - during[0].pill[1]), "pill on screen during the close move").toBeLessThanOrEqual(1); });
      await expect(guide).toHaveJSProperty("open", false);
      // the one settle really happens: the shorter content pulls the scroll position back, and then the held extent is given back
      await expectScrollerReleased(page);
      await noAnimations(guide);
      expect(await page.evaluate(() => window.__scroller.scrollTop), "the settle scroll moved the scroller back").toBeLessThan(before.top - 20);
    });
  }

  test("opening and then closing mid-open, with the card at the end of the scroll, never moves the pill or steps the scroll position", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 390, height: 520 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await waitForUiToSettle(page);
    await markScroller(guide);
    await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; });
    await scrollerStill(guide);
    const frames = await sampleEvery(page,
      () => { window.__n = 0; document.querySelector(".tree-detail .tree-guide > summary").click(); },
      () => { window.__n += 1; const card = document.querySelector(".tree-detail .tree-guide"); if (window.__n === 6) card.querySelector("summary").click(); const el = window.__scroller; const p = card.querySelector(".tree-guide-toggle").getBoundingClientRect(); return { top: el.scrollTop, pill: p.y, moving: card.classList.contains("tree-guide-moving") }; }, 40, 16);
    const during = frames.filter((f) => f.moving);
    expect(during.length, "frames caught inside the moves").toBeGreaterThan(6);
    during.forEach((f) => { expect(Math.abs(f.pill - during[0].pill), "pill on screen").toBeLessThanOrEqual(1); });
    for (let i = 1; i < during.length; i += 1) expect(Math.abs(during[i].top - during[i - 1].top), `scrollTop step at frame ${i}`).toBeLessThanOrEqual(1);
    await expect(guide).toHaveJSProperty("open", false);
    await noAnimations(guide);
    await expectScrollerReleased(page);
  });

  test("closing at the end of the scroll and opening again during the settle scroll gives the scroller back untouched", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 390, height: 520 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await waitForUiToSettle(page);
    await expandGuide(guide);
    await noAnimations(guide);
    const scrollable = await markScroller(guide);
    expect(scrollable, "scrollable").toBeGreaterThan(40);
    await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; });
    await scrollerStill(guide);
    const caught = await page.evaluate(() => new Promise((resolve) => {
      const card = document.querySelector(".tree-detail .tree-guide");
      card.querySelector("summary").click();
      let frames = 0;
      const tick = () => {
        frames += 1;
        const settling = !card.classList.contains("tree-guide-moving") && window.__scroller.querySelector(".tree-guide-scroll-hold");
        if (settling) { card.querySelector("summary").click(); resolve(true); } else if (frames > 120) resolve(false); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(caught, "the settle scroll was running when the card was tapped again").toBe(true);
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    await expectScrollerReleased(page);
  });

  test("the inspector body being replaced in the middle of a close puts the scroller right again", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 390, height: 520 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await waitForUiToSettle(page);
    await expandGuide(guide);
    await noAnimations(guide);
    const scrollable = await markScroller(guide);
    expect(scrollable, "scrollable").toBeGreaterThan(40);
    await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; });
    await scrollerStill(guide);
    const replaced = await page.evaluate(() => new Promise((resolve) => {
      const card = document.querySelector(".tree-detail .tree-guide");
      card.querySelector("summary").click();
      let frames = 0;
      const tick = () => {
        frames += 1;
        if (card.classList.contains("tree-guide-moving") && frames > 3) { const next = document.createElement("div"); next.style.height = "2000px"; document.getElementById("inspectorBody").replaceChildren(next); resolve(true); } else if (frames > 60) resolve(false); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(replaced, "the body was replaced during the move").toBe(true);
    await expectScrollerReleased(page);
    expect(await page.evaluate(() => window.__scroller.scrollTop <= window.__scroller.scrollHeight - window.__scroller.clientHeight), "scroll position is inside the new scroll range").toBe(true);
  });

  // Guard, not regression-proven: 9909a57 already kept the hold through a press on the summary, and this passes against it. It protects that
  // exemption (and the pill staying put) from being lost when the takeover rule is narrowed.
  test("a real tap on the summary during the settle scroll reopens the card without a snap: the spacer outlives the press and the pill stays put", async ({ page }) => {
    const guide = await openAtScrollEnd(page, { summaryAtTop: true });
    await startRecorder(page);
    await slowSettle(page);
    const spot = await closeIntoSettle(page);
    expect(spot && spot.ok, "the settle scroll was running with a summary row to press").toBe(true);
    await armPressProbe(page);
    await armMark(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    const r = await stopRecorder(page);
    const down = await page.evaluate(() => window.__down);
    expect(down && down.onSummary, "the press landed on the summary").toBe(true);
    expect(down.hold, "the spacer was there when the press landed").toBe(true);
    expect(r.mark, "the tap landed").toBeGreaterThan(0);
    expect(r.holdAtClick, "the press did not remove the spacer before the click").toBe(true);
    const after = r.rec.slice(r.mark);
    expect(after.length).toBeGreaterThan(6);
    after.forEach((f) => expect(Math.abs(f.pill - after[0].pill), "pill on screen after the tap").toBeLessThanOrEqual(1));
    for (let i = 1; i < after.length; i += 1) expect(Math.abs(after[i].top - after[i - 1].top), `scrollTop step at frame ${i}`).toBeLessThanOrEqual(1);
    await expectScrollerReleased(page);
  });

  // A real touch tap (touchstart, pointerdown, touchend, click) on the summary. The touchstart is a takeover that cancels the glide where it
  // is; the pointerdown and click then reuse the hold. This is a guard, not regression-proven against 9909a57 (it passes there). It fails
  // if a touchstart on the summary finishes the hold (the spacer is removed), or if the glide is left running under the tap. It does not
  // isolate any single mechanism: dropping only the touchstart takeover, only the pointerdown exemption, or only the HoldBegin discard
  // still passes.
  test.describe("a touch tap on the summary during the settle scroll", () => {
    test.use({ hasTouch: true });
    test("reopens the card without a snap: the spacer outlives the tap, and the pill and scroll position stay put", async ({ page }) => {
      const guide = await openAtScrollEnd(page, { summaryAtTop: true });
      await startRecorder(page);
      await slowSettle(page);
      const spot = await closeIntoSettle(page);
      expect(spot && spot.ok, "the settle scroll was running with a summary row to tap").toBe(true);
      await armPressProbe(page);
      await armMark(page);
      await page.touchscreen.tap(spot.x, spot.y);
      await expect(guide).toHaveJSProperty("open", true);
      await noAnimations(guide);
      const r = await stopRecorder(page);
      const down = await page.evaluate(() => window.__down);
      expect(down && down.onSummary, "the touch landed on the summary").toBe(true);
      expect(down.hold, "the spacer was there when the touch landed").toBe(true);
      expect(r.mark, "the tap landed").toBeGreaterThan(0);
      expect(r.holdAtClick, "the touch did not remove the spacer before the click").toBe(true);
      const after = r.rec.slice(r.mark);
      expect(after.length).toBeGreaterThan(6);
      after.forEach((f) => expect(Math.abs(f.pill - after[0].pill), "pill on screen after the tap").toBeLessThanOrEqual(1));
      for (let i = 1; i < after.length; i += 1) expect(Math.abs(after[i].top - after[i - 1].top), `scrollTop step at frame ${i}`).toBeLessThanOrEqual(1);
      await expectScrollerReleased(page);
    });
  });

  // Guard, not regression-proven: as the tap test above (9909a57 passes it).
  test("a slow press on the summary during the settle scroll still reopens the card on release, without a snap", async ({ page }) => {
    const guide = await openAtScrollEnd(page, { summaryAtTop: true });
    await startRecorder(page);
    await slowSettle(page);
    const spot = await closeIntoSettle(page);
    expect(spot && spot.ok, "the settle scroll was running with a summary row to press").toBe(true);
    await armPressProbe(page);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    // hold the button down until the glide has finished or at least eight frames have been drawn: a press is not a takeover
    await page.waitForFunction(() => window.__down && (window.__rec.length - window.__down.at >= 8 || !window.__scroller.querySelector(".tree-guide-scroll-hold")));
    await armMark(page);
    await page.mouse.up();
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    const r = await stopRecorder(page);
    const down = await page.evaluate(() => window.__down);
    expect(down.onSummary, "the press landed on the summary").toBe(true);
    expect(down.hold, "the spacer was there when the press landed").toBe(true);
    expect(r.mark, "the release landed").toBeGreaterThan(0);
    const after = r.rec.slice(r.mark);
    expect(after.length).toBeGreaterThan(6);
    after.forEach((f) => expect(Math.abs(f.pill - after[0].pill), "pill on screen after the release").toBeLessThanOrEqual(1));
    for (let i = 1; i < after.length; i += 1) expect(Math.abs(after[i].top - after[i - 1].top), `scrollTop step at frame ${i}`).toBeLessThanOrEqual(1);
    await expectScrollerReleased(page);
  });

  // A reader scrolling takes the scroller over, wherever the wheel lands (also over the summary, which only exempts a press or Enter/Space).
  // Guards: the "elsewhere" variant passes against 9909a57 and the "over the summary" variant fails there on the mobile project only, so neither
  // is relied on as the regression proof (the past-its-new-end variants below are).
  for (const where of ["elsewhere on the scroller", "over the summary"]) {
    test(`a wheel scroll ${where} during the settle scroll takes the scroller over, and the hold is given back once the reader has stopped`, async ({ page }) => {
      const guide = await openAtScrollEnd(page, { summaryAtTop: true });
      await startRecorder(page);
      await slowSettle(page);
      const spot = await closeIntoSettle(page);
      expect(spot && spot.ok, "the settle scroll was running").toBe(true);
      if (where === "over the summary") await page.mouse.move(spot.x, spot.y); else await page.mouse.move(spot.sx, spot.sy);
      await page.mouse.wheel(0, -30);
      await expect(guide).toHaveJSProperty("open", false);
      await expect.poll(() => page.evaluate(() => window.__scroller.querySelectorAll(".tree-guide-scroll-hold").length), { timeout: 4000 }).toBe(0);
      const r = await stopRecorder(page);
      await expectScrollerReleased(page);
      expect(r.wheelMark, "the wheel landed").toBeGreaterThan(0);
      expect(r.holdAtWheel, "the spacer was there when the wheel landed").toBe(true);
      // the spacer stays while the reader is scrolling: it is not given back on the wheel itself
      for (const f of r.rec.slice(r.wheelMark, r.wheelMark + 4)) expect(f.hold, "spacer in the frames just after the wheel").toBe(true);
      const after = r.rec.slice(Math.max(1, r.wheelMark - 1));
      for (let i = 1; i < after.length; i += 1) expect(Math.abs(after[i].top - after[i - 1].top), `scrollTop step at frame ${i} is no more than the reader's own scroll and the eased settle`).toBeLessThanOrEqual(45);
      // The recorder can take its last frame before the spacer is removed, so the end state is read live.
      await expect.poll(() => page.evaluate(() => window.__scroller.querySelectorAll(".tree-guide-scroll-hold").length), { timeout: 4000 }).toBe(0);
    });
  }

  // Regression-proven: both variants fail on both projects against 9909a57.
  for (const where of ["elsewhere on the scroller", "over the summary"]) {
    test(`a wheel scroll ${where} that leaves the scroller past its new end is settled by one eased scroll, never a jump`, async ({ page }) => {
      const guide = await openAtScrollEnd(page, { summaryAtTop: true });
      await startRecorder(page);
      // The same slowed settle as the takeover test above: the native one is over before a loaded runner delivers the wheel,
      // so the reader would land at the end rather than past it.
      await slowSettle(page);
      const spot = await closeIntoSettle(page);
      expect(spot && spot.ok, "the settle scroll was running").toBe(true);
      if (where === "over the summary") await page.mouse.move(spot.x, spot.y); else await page.mouse.move(spot.sx, spot.sy);
      await page.mouse.wheel(0, 10);
      await expect(guide).toHaveJSProperty("open", false);
      await expect.poll(() => page.evaluate(() => window.__scroller.querySelectorAll(".tree-guide-scroll-hold").length), { timeout: 4000 }).toBe(0);
      const r = await stopRecorder(page);
      await expectScrollerReleased(page);
      expect(r.wheelMark, "the wheel landed").toBeGreaterThan(0);
      const end = await page.evaluate(() => window.__scroller.scrollHeight - window.__scroller.clientHeight);
      const atWheel = r.rec[r.wheelMark].top;
      expect(atWheel, "the reader left the scroller past its new end").toBeGreaterThan(end + 5);
      expect(r.rec.at(-1).top, "it ends inside its scroll range").toBeLessThanOrEqual(end + 1);
      const after = r.rec.slice(Math.max(1, r.wheelMark - 1));
      for (let i = 1; i < after.length; i += 1) expect(Math.abs(after[i].top - after[i - 1].top), `scrollTop step at frame ${i}`).toBeLessThanOrEqual(45);
      expect(after.filter((f, i) => i && f.top < after[i - 1].top).length, "the way back is eased over several frames").toBeGreaterThan(2);
      // the glide does not carry on under the reader: the scroller stays where they left it (past its new end) for a few frames first
      let run = 0; let longest = 0;
      after.forEach((f, i) => { if (i && f.top > end + 5 && Math.abs(f.top - after[i - 1].top) < 0.1) { run += 1; longest = Math.max(longest, run); } else run = 0; });
      expect(longest, "frames the scroller stayed where the reader left it").toBeGreaterThanOrEqual(5);
    });
  }

  // Real touches, sent through the Chrome DevTools protocol (the only way to hold a finger down for several frames), so Chromium only.
  test.describe("a finger on the scroller during the settle scroll", () => {
    test.use({ hasTouch: true });
    test.skip(({ browserName }) => browserName !== "chromium", "holds real touches through the Chrome DevTools protocol");

    // A fixed, non-interactive square at the scroller's centre to put a finger on (it takes no scroll room, and removing it
    // leaves the touch's target detached) and, when asked, a point on the page outside the scroller for a second finger.
    const placeProbe = (page) => page.evaluate(() => {
      const r = window.__scroller.getBoundingClientRect();
      const x = r.x + r.width / 2; const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
      const probe = document.createElement("div");
      probe.id = "fingerProbe";
      const box = window.__scroller.closest(".inspector").getBoundingClientRect(); // the sheet's backdrop-filter is the fixed box's containing block
      probe.style.cssText = `position:fixed;left:${x - 10 - box.x}px;top:${y - 10 - box.y}px;width:20px;height:20px;z-index:99`;
      window.__scroller.appendChild(probe);
      const hit = document.elementFromPoint(x, y);
      // The second finger rests on its own inert square above the scroller: a bare touch on the page there is a tap that can close the
      // detail sheet, and the scroller this test measures with it.
      const outside = { x, y: Math.max(2, r.y / 2), clear: r.y > 8 };
      const outsideProbe = document.createElement("div");
      outsideProbe.id = "secondFingerProbe";
      outsideProbe.style.cssText = `position:fixed;left:${outside.x - 10}px;top:${outside.y - 10}px;width:20px;height:20px;z-index:99999`;
      document.body.appendChild(outsideProbe);
      return { x, y, onProbe: hit === probe, outside: { ...outside, clear: outside.clear && document.elementFromPoint(outside.x, outside.y) === outsideProbe } };
    });
    const frames = (page, n) => page.evaluate((count) => new Promise((resolve) => { let left = count; const tick = () => { if (--left <= 0) resolve(window.__scroller.scrollTop); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); }), n);
    const spacerCount = (page) => page.evaluate(() => window.__scroller.querySelectorAll(".tree-guide-scroll-hold").length);
    async function settleWithProbe(page) {
      const guide = await openAtScrollEnd(page, { summaryAtTop: true });
      const probe = await placeProbe(page);
      expect(probe.onProbe, "the probe is under the finger").toBe(true);
      const spot = await closeIntoSettle(page);
      expect(spot && spot.ok, "the settle scroll was running").toBe(true);
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
      return { guide, probe, touch };
    }

    // Regression-proven by mutation (the finger check removed from the still count fails it on both projects); against the old
    // `event.touches` count it still passes, so it guards the rule rather than the fix below.
    test("a finger held still for many frames keeps the scroll hold until it lifts, then the hold is given back", async ({ page }) => {
      const { guide, probe, touch } = await settleWithProbe(page);
      await touch("touchStart", [{ x: probe.x, y: probe.y, id: 1 }]);
      const top = await frames(page, 4);
      await expect(guide).toHaveJSProperty("open", false);
      const later = await frames(page, 30);
      expect(Math.abs(later - top), "the scroller stood still under the finger").toBeLessThan(0.5);
      expect(await spacerCount(page), "the spacer is still there after more than eight still frames").toBe(1);
      await touch("touchEnd", []);
      await expectScrollerReleased(page);
    });

    // Regression-proven against counting `event.touches`, which includes a finger that began outside the scroller: when both fingers
    // lift, the scroller only ever hears about the first one's end, and the count it was left with never reached zero.
    test("a second finger that began outside the scroller does not keep the scroll hold once the finger on it lifts", async ({ page }) => {
      const { probe, touch } = await settleWithProbe(page);
      expect(probe.outside.clear, "there is room above the scroller for a second finger").toBe(true);
      await touch("touchStart", [{ x: probe.x, y: probe.y, id: 1 }, { x: probe.outside.x, y: probe.outside.y, id: 2 }]);
      await frames(page, 12);
      expect(await spacerCount(page), "the hold stays while the finger on the scroller is down").toBe(1);
      await touch("touchEnd", []);
      expect(await page.evaluate(() => window.__scroller.isConnected && !!document.querySelector(".tree-detail")), "the detail is still open under the scroller").toBe(true);
      await expectScrollerReleased(page);
    });

    // Regression-proven by mutation (the bounded release removed fails it on both projects): a touch whose target is removed never reports
    // its end to the scroller, and the hold is still given back, a while later.
    test("a finger whose target is removed does not keep the scroll hold for ever", async ({ page }) => {
      const { probe, touch } = await settleWithProbe(page);
      await touch("touchStart", [{ x: probe.x, y: probe.y, id: 1 }]);
      await frames(page, 4);
      await page.evaluate(() => document.getElementById("fingerProbe").remove());
      await frames(page, 30);
      expect(await spacerCount(page), "the hold is kept for a good while after the target went").toBe(1);
      await expect.poll(() => spacerCount(page), { timeout: 15000 }).toBe(0);
      await expectScrollerReleased(page);
      await touch("touchEnd", []);
    });
  });

  test("a move that is running still reverses when the reduced-motion preference is switched on, and nothing is left animating", async ({ page }) => {
    const guide = await openAtScrollEnd(page);
    await expect(guide).toHaveJSProperty("open", true);
    await guide.evaluate((card) => { card.querySelector("summary").click(); document.getAnimations().forEach((a) => a.pause()); });
    expect(await guide.evaluate((card) => card.classList.contains("tree-guide-moving")), "a close is running").toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await guide.evaluate((card) => { card.querySelector("summary").click(); document.getAnimations().forEach((a) => a.play()); });
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    await expect(guide).not.toHaveClass(/tree-guide-moving/);
    await expectScrollerReleased(page);
  });

  // Regression-proven: fails on both projects once `treeGuideHoldInstant` is no longer called.
  test("with reduced motion the instant toggle near the end of the scroll does not move the pill or the scroll position", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 520 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await waitForUiToSettle(page);
    const scrollable = await markScroller(guide);
    expect(scrollable, "scrollable").toBeGreaterThan(40);
    await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; });
    await scrollerStill(guide);
    const read = () => guide.evaluate((card) => ({ top: window.__scroller.scrollTop, pill: card.querySelector(".tree-guide-toggle").getBoundingClientRect().y }));
    const closed = await read();
    for (const word of ["open", "close"]) {
      await page.evaluate(() => { window.__frames = []; const sc = window.__scroller; const tick = () => { window.__frames.push(sc.scrollTop); if (window.__frames.length < 12) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      // a programmatic click: a locator click would first scroll the summary into view, which is not what is being measured
      await guide.evaluate((card) => card.querySelector("summary").click());
      await expect(guide).toHaveJSProperty("open", word === "open");
      await expect.poll(() => page.evaluate(() => window.__frames.length)).toBeGreaterThanOrEqual(12);
      const frames = await page.evaluate(() => window.__frames);
      frames.forEach((t) => expect(Math.abs(t - closed.top), `scrollTop after the instant ${word}`).toBeLessThanOrEqual(1));
      const now = await read();
      expect(Math.abs(now.pill - closed.pill), `pill after the instant ${word}`).toBeLessThanOrEqual(1);
    }
    await expectScrollerReleased(page);
  });

  // Regression-proven: fails on both projects once `treeGuideHoldInstant` is no longer called.
  test("with reduced motion two instant toggles within two frames leave the pill, the scroll position and the scroller's anchoring as they were", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 520 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await waitForUiToSettle(page);
    const scrollable = await markScroller(guide);
    expect(scrollable, "scrollable").toBeGreaterThan(40);
    await page.evaluate(() => { const el = window.__scroller; el.scrollTop = el.scrollHeight; });
    await scrollerStill(guide);
    const closed = await guide.evaluate((card) => ({ top: window.__scroller.scrollTop, pill: card.querySelector(".tree-guide-toggle").getBoundingClientRect().y }));
    // programmatic clicks (a locator click would first scroll the summary into view): open, then close again on the very next frame
    await page.evaluate(() => new Promise((resolve) => {
      const card = document.querySelector(".tree-detail .tree-guide"); const sc = window.__scroller;
      window.__frames = [];
      const tick = () => { window.__frames.push({ top: sc.scrollTop, pill: card.querySelector(".tree-guide-toggle").getBoundingClientRect().y }); if (window.__frames.length < 14) requestAnimationFrame(tick); else resolve(); };
      // sampled from the frame that draws the first toggle, so a header that jumps there is seen
      card.querySelector("summary").click();
      requestAnimationFrame(() => { tick(); card.querySelector("summary").click(); });
    }));
    await expect(guide).toHaveJSProperty("open", false);
    const frames = await page.evaluate(() => window.__frames);
    frames.forEach((f) => { expect(Math.abs(f.top - closed.top), "scrollTop across the two toggles").toBeLessThanOrEqual(1); expect(Math.abs(f.pill - closed.pill), "pill across the two toggles").toBeLessThanOrEqual(1); });
    await expectScrollerReleased(page);
  });

  test("the chevron turns about its own centre and the Explore and Close words crossfade in one place", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const pill = guide.locator("> summary .tree-guide-toggle");
    const read = () => pill.evaluate((el) => {
      const a = getComputedStyle(el, "::after");
      const card = el.closest(".tree-guide").getBoundingClientRect();
      const spans = [...el.querySelectorAll("span")];
      const m = new DOMMatrix(a.transform === "none" ? undefined : a.transform);
      return { angle: Math.round(Math.atan2(m.b, m.a) * 1800 / Math.PI) / 10, origin: a.transformOrigin, size: [a.width, a.height], margin: a.marginTop,
        words: spans.map((w) => { const b = w.getBoundingClientRect(); return [Math.round((b.x - card.x) * 10) / 10, Math.round((b.y - card.y) * 10) / 10]; }),
        opacity: spans.map((w) => Number(getComputedStyle(w).opacity)) };
    });
    const closed = await read();
    await noAnimations(guide);
    // Tap, then freeze every running animation halfway through and read the pill at that instant.
    const mid = await pill.evaluate((el) => {
      // tap and freeze in one task, so a slow machine cannot let the 180ms staggered crossfade finish first
      el.closest(".tree-guide").querySelector("summary").click();
      const mine = document.getAnimations().filter((a) => { const t = a.effect?.target; return t && el.contains(t) || t === el; });
      mine.forEach((a) => { a.pause(); const d = a.effect.getComputedTiming(); a.currentTime = (d.delay || 0) + (d.duration || 0) / 2; });
      return mine.length;
    });
    expect(mid, "the chevron and the two words are animating").toBeGreaterThanOrEqual(2);
    const half = await read();
    expect(half.angle, "the chevron is part-way round").toBeGreaterThan(5);
    expect(half.angle, "and not yet past the far end").toBeLessThan(200);
    expect(half.origin, "it turns about its own centre").toBe(`${parseFloat(half.size[0]) / 2}px ${parseFloat(half.size[1]) / 2}px`);
    expect(half.margin, "no margin change").toBe(closed.margin);
    expect(half.words, "both words stay in the same place mid-turn").toEqual(closed.words);
    expect(Math.min(...half.opacity), "mid-crossfade neither word is fully gone or fully there").toBeGreaterThan(0);
    expect(Math.max(...half.opacity), "mid-crossfade neither word is fully there").toBeLessThan(1);
    await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    const open = await read();
    expect(open.angle).toBeGreaterThan(170);
    expect(open.margin, "no margin change").toBe(closed.margin);
    expect(open.words, "both words stay in the same place").toEqual(closed.words);
  });

  for (const direction of ["open", "close"]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the two words are never visible over each other.
    test(`the Explore and Close words never show over each other while the card ${direction}s: one has gone before the other appears`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      if (direction === "close") await expandGuide(guide);
      await noAnimations(guide);
      // Tap, then freeze the pill's crossfade at a series of common instants (the same time on both words) and read how visible each word is.
      const frames = await guide.evaluate((card) => {
        const pill = card.querySelector(".tree-guide-toggle");
        card.querySelector("summary").click();
        const fades = document.getAnimations().filter((a) => { const t = a.effect?.target; return t && pill.contains(t) && t !== pill && a.effect.pseudoElement == null; });
        fades.forEach((a) => a.pause());
        const longest = Math.max(...fades.map((a) => { const t = a.effect.getComputedTiming(); return (t.delay || 0) + (t.duration || 0); }));
        const words = [...pill.querySelectorAll(":scope > span")];
        const out = [];
        for (let i = 0; i <= 12; i += 1) {
          fades.forEach((a) => { a.currentTime = (longest * i) / 12; });
          out.push(words.map((w) => { const cs = getComputedStyle(w); return cs.visibility === "hidden" ? 0 : Number(cs.opacity); }));
        }
        return { out, count: fades.length };
      });
      expect(frames.count, "the two words are fading").toBeGreaterThanOrEqual(2);
      for (const [i, [a, b]] of frames.out.entries()) expect(Math.min(a, b), `frame ${i} of the crossfade: ${a.toFixed(2)} / ${b.toFixed(2)}`).toBeLessThan(0.05);
      const seen = frames.out.map(([a, b]) => (a > 0.05 ? "a" : b > 0.05 ? "b" : "-")).join("");
      expect(seen, "one word shows first and then the other").toMatch(/a+-*b+|b+-*a+/);
      await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
      await expect(guide).toHaveJSProperty("open", direction === "open");
      await expect(toggleWord(guide)).toHaveText(direction === "open" ? "Close" : "Explore");
    });
  }

  // Specifies the new focus treatment (ring on the pill, not the title row); fails on d1f0ae7 because it had no ring on the pill.
  test("the keyboard focus ring on the Explore pill stays one stable shape across a keyboard open and close of the card", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await noAnimations(guide);
    await page.keyboard.press("Shift"); // a key press first, so the programmatic focus below counts as keyboard focus
    await guide.locator("> summary").focus();
    await expect(guide.locator("> summary")).toBeFocused();
    expect(await guide.locator("> summary").evaluate((el) => el.matches(":focus-visible")), "keyboard focus shows the ring").toBe(true);
    // Every frame: which element draws the ring, and where it is relative to the card.
    await page.evaluate(() => {
      window.__ring = []; window.__ringStop = false;
      const tick = () => {
        const card = document.querySelector(".tree-detail .tree-guide"); const top = card.getBoundingClientRect();
        const owner = [card.querySelector(":scope > summary"), card.querySelector(".tree-guide-toggle")].find((el) => getComputedStyle(el).outlineStyle !== "none");
        const b = owner ? owner.getBoundingClientRect() : null;
        window.__ring.push({ owner: owner ? owner.className : null, rect: b ? [b.x - top.x, b.y - top.y, b.width, b.height] : null, moving: card.classList.contains("tree-guide-moving") });
        if (!window.__ringStop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.keyboard.press("Enter");
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    await page.keyboard.press("Enter");
    await expect(guide).toHaveJSProperty("open", false);
    await noAnimations(guide);
    const ring = await page.evaluate(() => { window.__ringStop = true; return window.__ring; });
    expect(ring.filter((f) => f.moving).length, "frames inside both moves were recorded").toBeGreaterThan(10);
    for (const [i, frame] of ring.entries()) {
      expect(frame.owner, `frame ${i} has a ring`).not.toBeNull();
      expect(frame.owner, `frame ${i}: the same element draws it`).toBe(ring[0].owner);
      frame.rect.forEach((v, c) => expect(Math.abs(v - ring[0].rect[c]), `frame ${i} ring rect[${c}]`).toBeLessThanOrEqual(0.5));
    }
  });

  // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the card does not jump in height as a move starts or settles.
  test("the card's height is the same on the first frame of a move as it was at rest, and settles on the other rest height, in both directions", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await noAnimations(guide);
    const height = () => guide.evaluate((card) => card.getBoundingClientRect().height);
    // Taps, freezes every animation of the move at time 0 and reads the card's height there.
    const firstFrame = () => guide.evaluate((card) => {
      card.querySelector("summary").click();
      const moves = document.getAnimations().filter((a) => { const t = a.effect && a.effect.target; return t && (card.contains(t) || (t.classList && t.classList.contains("tree-guide-scroll-hold"))); });
      moves.forEach((a) => { a.pause(); a.currentTime = 0; });
      return card.getBoundingClientRect().height;
    });
    const resume = () => page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
    const closedRest = await height();
    const openFirst = await firstFrame();
    expect(Math.abs(openFirst - closedRest), `first frame of open (${openFirst}) is the closed rest height (${closedRest})`).toBeLessThanOrEqual(1);
    await resume();
    await expect(guide).toHaveJSProperty("open", true);
    await noAnimations(guide);
    const openRest = await height();
    expect(openRest - closedRest, "open is clearly taller than closed").toBeGreaterThan(100);
    const closeFirst = await firstFrame();
    expect(Math.abs(closeFirst - openRest), `first frame of close (${closeFirst}) is the open rest height (${openRest})`).toBeLessThanOrEqual(1);
    await resume();
    await expect(guide).toHaveJSProperty("open", false);
    await noAnimations(guide);
    expect(Math.abs((await height()) - closedRest), "closed again settles on the closed rest height").toBeLessThanOrEqual(1);
  });

  // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the Buds & fruit thumbnail is loaded before its row fades in.
  test("the Buds & fruit thumbnail has already loaded while the card is closed, so it is ready before its fade", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toHaveJSProperty("open", false);
    await expect.poll(() => guide.locator('.tree-guide-row-photo[data-photo="fruit"]').evaluate((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0), "the closed card's fruit thumbnail is loaded").toBe(true);
  });

  test("closing reverses the unstack: the photos fly back and the stack is shown again with the card closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await expandGuide(guide);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    const samples = await sampleCard(page);
    const openFrames = samples.filter((x) => x.isOpen);
    expect(openFrames[0].thumbs[2].y - openFrames[openFrames.length - 1].thumbs[2].y, "the leaf thumbnail rose back up into the strip").toBeGreaterThan(40);
    expect(openFrames[0].thumbs[0].y - openFrames[openFrames.length - 1].thumbs[0].y, "and so did the buds & fruit thumbnail, which no longer just fades").toBeGreaterThan(40);
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.locator("> summary .tree-guide-stack")).toBeVisible();
    await expect(stackPhoto(guide, "bark")).toBeVisible();
    await expect(stackPhoto(guide, "leaf")).toBeVisible();
    await expect(stackPhoto(guide, "fruit")).toBeVisible();
  });

  test("with reduced motion the body is there the moment the card is tapped", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const shown = await guide.evaluate((card) => { card.querySelector("summary").click(); const b = card.querySelector(".tree-guide-body").getBoundingClientRect(); return card.open && b.height > 50; });
    expect(shown).toBe(true);
  });

  test("open, each photo row puts its thumbnail left of its own description", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await expect(guide).toContainText("Fagus sylvatica");
    for (const [kind, words] of [["bark", BARK_TEXT], ["leaf", LEAF_TEXT], ["fruit", FRUIT_TEXT]]) {
      const row = rowOf(guide, kind);
      await row.scrollIntoViewIfNeeded();
      const thumb = await rowButton(guide, kind).boundingBox();
      const desc = await row.getByText(words).boundingBox();
      expect(thumb?.width ?? 0, "never under the minimum thumbnail width").toBeGreaterThanOrEqual(72);
      expect(thumb?.width ?? 999).toBeLessThanOrEqual(110);
      expect((thumb?.x ?? 999) + (thumb?.width ?? 0), `${kind} thumb is left of its description`).toBeLessThanOrEqual((desc?.x ?? 0) + 1);
      const overlap = Math.min((thumb?.y ?? 0) + (thumb?.height ?? 0), (desc?.y ?? 0) + (desc?.height ?? 0)) - Math.max(thumb?.y ?? 0, desc?.y ?? 0);
      expect(overlap, `${kind} thumb and description share a row`).toBeGreaterThan(10);
    }
    // The Buds & fruit row has its own photo button, named like the other two, and the closed stack shows all three photos, buds & fruit on top.
    await expect(rowButton(guide, "fruit")).toHaveAccessibleName("Buds & fruit photo of Common Beech, enlarge");
    await expect(rowOf(guide, "fruit").locator("img")).toHaveCount(1);
    await expect(guide.locator("> summary .tree-guide-stack-photo")).toHaveCount(3);
  });

  test("the Buds & fruit thumbnail opens the viewer on its photo, and the viewer cycles through bark, leaf and buds & fruit, each with its description", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const thumb = rowButton(guide, "fruit");
    await thumb.scrollIntoViewIfNeeded();
    await thumb.click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech buds & fruit", FRUIT_TEXT);
    await expect(viewer.getByRole("img", { name: "Common Beech buds & fruit" })).toBeVisible();
    await expect(viewer.locator(".tree-guide-viewer-detail")).toContainText("husk");
    await expect(viewer.getByRole("button", { name: /^See/ })).toHaveText(["See bark", "See leaf"]);
    const seen = [];
    for (const target of ["leaf", "bark", "buds & fruit", "bark"]) {
      await viewer.getByRole("button", { name: `See ${target}` }).click();
      await expect(viewer.getByRole("img", { name: `Common Beech ${target}` })).toBeVisible();
      await expect(viewer).toHaveAccessibleName(`Common Beech ${target}`);
      await expect.poll(() => viewer.getByRole("img").evaluate((img) => /** @type {HTMLImageElement} */ (img).naturalWidth)).toBeGreaterThan(0);
      seen.push(await viewer.locator(".tree-guide-viewer-detail").textContent());
    }
    expect(new Set(seen).size, "each photo has its own longer description").toBe(3);
  });

  test("a row thumbnail opens the viewer on that photo with its description, and See leaf/See bark swaps in place", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const thumb = rowButton(guide, "leaf");
    await thumb.scrollIntoViewIfNeeded();
    await expect(thumb).toHaveAccessibleName("Leaf photo of Common Beech, enlarge");
    await thumb.click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
    await expect(viewer).not.toContainText(BARK_TEXT);
    await expect(viewer.getByRole("link")).toHaveCount(0);
    await expect(viewer.getByRole("img", { name: "Common Beech leaf" })).toBeVisible();
    const photo = await viewer.getByRole("img").boundingBox();
    expect((photo?.width ?? 0) / (photo?.height ?? 1), "4:3, or wider where the height cap crops it").toBeGreaterThan(4 / 3 - 0.05);
    expect(photo?.width ?? 0).toBeGreaterThan(250);
    const swap = viewer.getByRole("button", { name: "See bark" });
    await swap.click();
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewer).not.toContainText(LEAF_TEXT);
    await expect(viewer.getByRole("button", { name: "See leaf" })).toBeFocused();
    await viewer.getByRole("button", { name: "See leaf" }).click();
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
    await expect(viewer.getByRole("button", { name: "See buds & fruit" })).toBeVisible();
  });

  test("the viewer closes with Escape, its 44px Close button and a backdrop tap, and focus returns to what opened it", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const thumb = rowButton(guide, "bark");
    await thumb.scrollIntoViewIfNeeded();
    const viewer = viewerOf(page);
    await thumb.click();
    await expect(viewer).toBeVisible();
    const close = viewer.getByRole("button", { name: "Close" });
    const box = await close.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(thumb).toBeFocused();
    await thumb.click();
    await close.click();
    await expect(viewer).toBeHidden();
    await expect(thumb).toBeFocused();
    await thumb.click();
    await expect(viewer).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(viewer).toBeHidden();
    await expect(thumb).toBeFocused();
  });

  test("the viewer announces a swap once through a polite live region, and not when it first opens", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    const live = viewer.locator('[aria-live="polite"]');
    await expect(live).toHaveAttribute("aria-atomic", "true");
    await expect(live).toHaveText("");
    await viewer.getByRole("button", { name: "See leaf" }).click();
    await expect(live).toContainText("Common Beech leaf");
    await expect(live).toContainText(LEAF_TEXT);
    await expect(live).not.toContainText(BARK_TEXT);
    await expect(viewer.getByRole("button", { name: "See bark" })).toBeFocused();
    await viewer.getByRole("button", { name: "See bark" }).click();
    await expect(live).toContainText("Common Beech bark");
    await expect(live).toContainText(BARK_TEXT);
    // Closing and reopening starts silent again.
    await page.keyboard.press("Escape");
    await openViewerOnPhoto(guide, "leaf");
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
    await expect(live).toHaveText("");
  });

  test("a drag that starts inside the viewer and is released on the backdrop does not close it, a real backdrop tap does", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    const text = await viewer.locator(".tree-guide-viewer-text").boundingBox();
    await page.mouse.move((text?.x ?? 0) + 10, (text?.y ?? 0) + 5);
    await page.mouse.down();
    await page.mouse.move(3, 3, { steps: 4 });
    await page.mouse.up();
    await expect(viewer).toBeVisible();
    // A press on the backdrop that is released inside the dialog does not close it either.
    await page.mouse.move(3, 3);
    await page.mouse.down();
    await page.mouse.move((text?.x ?? 0) + 10, (text?.y ?? 0) + 5, { steps: 4 });
    await page.mouse.up();
    await expect(viewer).toBeVisible();
    await page.mouse.click(3, 3);
    await expect(viewer).toBeHidden();
  });

  test("the viewer is at most about 440px wide and does not scroll the page behind it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    expect((await viewer.boundingBox())?.width ?? 999).toBeLessThanOrEqual(441);
    await expect(viewer).toHaveCSS("overscroll-behavior-y", "contain");
  });

  for (const [label, size] of [["320x568 portrait", { width: 320, height: 568 }], ["667x375 landscape", { width: 667, height: 375 }]]) {
    test(`the viewer keeps Close and See reachable on a short screen (${label})`, async ({ page }) => {
      await page.setViewportSize(size);
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      await openViewerOnPhoto(guide, "bark");
      const viewer = viewerOf(page);
      await viewerShows(page, "Common Beech bark", BARK_TEXT);
      await waitForGuidePhotos(viewer);
      const photo = await viewer.getByRole("img").boundingBox();
      expect(photo?.height ?? 999, "the photo leaves room for the controls").toBeLessThanOrEqual(size.height * 0.4 + 2);
      const close = viewer.getByRole("button", { name: "Close" });
      const see = viewer.getByRole("button", { name: "See leaf" });
      await expect(close).toBeInViewport({ ratio: 1 });
      await viewer.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(see).toBeInViewport({ ratio: 1 });
      await expect(close, "Close stays on screen while the rest scrolls").toBeInViewport({ ratio: 1 });
      await close.click();
      await expect(viewer).toBeHidden();
    });
  }

  test("a row thumbnail opens from the keyboard", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowButton(guide, "leaf").focus();
    await page.keyboard.press("Enter");
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
  });

  test("the viewer fits a 320px screen without sideways overflow, with its content reachable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await expect(viewer).toBeVisible();
    const m = await viewer.evaluate((el) => ({ over: el.scrollWidth - el.clientWidth, box: el.getBoundingClientRect().toJSON() }));
    expect(m.over).toBeLessThanOrEqual(1);
    expect(m.box.left).toBeGreaterThanOrEqual(0);
    expect(m.box.right).toBeLessThanOrEqual(320);
    await viewer.getByRole("button", { name: "See leaf" }).scrollIntoViewIfNeeded();
    await expect(viewer.getByRole("button", { name: "See leaf" })).toBeInViewport();
  });

  for (const [w, h, failBark] of [[667, 375, false], [320, 568, true]]) {
    test(`at ${w}x${h}${failBark ? " with the photo failed" : ""} Close stays visible at the top of the viewer when it is scrolled to the bottom`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      if (failBark) await page.route("**/beech-bark.webp", (route) => route.abort("failed"));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await guide.scrollIntoViewIfNeeded();
      await openViewerOnPhoto(guide, failBark ? "leaf" : "bark");
      const viewer = viewerOf(page);
      await expect(viewer).toBeVisible();
      if (failBark) {
        // Large text so the content is taller than the screen.
        await page.addStyleTag({ content: ".tree-guide-viewer { font-size: 28px; } .tree-guide-viewer * { font-size: inherit !important; }" });
      }
      await viewer.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const scrolled = await viewer.evaluate((el) => ({ top: el.scrollTop, canScroll: el.scrollHeight > el.clientHeight }));
      expect(scrolled.canScroll, "the viewer needs to be scrollable for this proof").toBe(true);
      expect(scrolled.top).toBeGreaterThan(0);
      const close = viewer.getByRole("button", { name: "Close" });
      await expect(close).toBeInViewport({ ratio: 1 });
      const [c, v] = await Promise.all([close.boundingBox(), viewer.boundingBox()]);
      expect((c?.y ?? 1e9) + (c?.height ?? 0), "Close is in the top half of the dialog, not scrolled away").toBeLessThanOrEqual((v?.y ?? 0) + (v?.height ?? 0) / 2);
      expect(c?.y ?? -1).toBeGreaterThanOrEqual(v?.y ?? 0);
      expect(c?.height ?? 0).toBeGreaterThanOrEqual(44);
    });
  }

  test("at 667x375 the whole photo is visible in the viewer, not cropped", async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await openViewerOnPhoto(guide, "bark");
    const photo = viewerOf(page).getByRole("img", { name: "Common Beech bark" });
    await waitForGuidePhotos(viewerOf(page));
    // How the browser really paints the image: scale it the way its computed object-fit does, then compare with its box.
    const m = await photo.evaluate((img) => {
      const i = /** @type {HTMLImageElement} */ (img);
      const r = i.getBoundingClientRect();
      const cs = getComputedStyle(i);
      const bx = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      const by = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      const boxW = r.width - bx;
      const boxH = r.height - by;
      const pick = cs.objectFit === "cover" ? Math.max : Math.min;
      const scale = pick(boxW / i.naturalWidth, boxH / i.naturalHeight);
      return { boxW, boxH, paintedW: i.naturalWidth * scale, paintedH: i.naturalHeight * scale, natW: i.naturalWidth, natH: i.naturalHeight };
    });
    expect(m.natW, "the photo loaded").toBeGreaterThan(0);
    expect(m.boxH, "height capped").toBeLessThanOrEqual(375 * 0.4 + 1);
    expect(m.boxW / m.boxH, "the box is wider than the photo, so cropping is possible").toBeGreaterThan(m.natW / m.natH);
    expect(m.paintedH, "the whole photo height is shown").toBeLessThanOrEqual(m.boxH + 0.5);
    expect(m.paintedW, "the whole photo width is shown").toBeLessThanOrEqual(m.boxW + 0.5);
  });

  test("a screen reader is told Photo unavailable. when the open viewer's photo fails, and the live region is empty before that", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-bark.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    const live = viewer.locator("[aria-live=polite]");
    await expect(live).toHaveText("");
    release();
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeVisible();
    await expect(live).toContainText("Photo unavailable.");
    // Swapping to the other photo clears the notice and announces the leaf instead.
    await viewer.getByRole("button", { name: "See leaf" }).click();
    await expect(live).toContainText("Common Beech leaf");
    await expect(live).not.toContainText("Photo unavailable.");
  });

  test("with reduced motion the closed-card photos stay still", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack-photo")).toHaveCount(3);
    for (const kind of STACK_KINDS) await expect(stackPhoto(guide, kind)).toHaveCSS("animation-name", "none");
  });

  test("without a reduced-motion preference the stack rises in once and rests within five seconds", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    for (const kind of STACK_KINDS) {
      await expect(stackPhoto(guide, kind)).not.toHaveCSS("animation-name", "none");
      await expect(stackPhoto(guide, kind)).toHaveCSS("animation-iteration-count", "1");
    }
    // they rise one after the other from the back: leaf, then bark, then buds & fruit last, so the front photo lands on top of the others
    const delays = await Promise.all(["leaf", "bark", "fruit"].map((kind) => stackPhoto(guide, kind).evaluate((el) => parseFloat(getComputedStyle(el).animationDelay))));
    expect(delays[0]).toBeLessThan(delays[1]);
    expect(delays[1]).toBeLessThan(delays[2]);
    const longest = await guide.locator("> summary").evaluate((summary) => {
      const seconds = (value) => parseFloat(value) * (value.endsWith("ms") ? 0.001 : 1);
      return Math.max(...[...summary.querySelectorAll(".tree-guide-stack-photo")].map((el) => {
        const style = getComputedStyle(el);
        return seconds(style.animationDelay) + seconds(style.animationDuration) * parseFloat(style.animationIterationCount);
      }));
    });
    expect(longest).toBeGreaterThan(0.2);
    expect(longest).toBeLessThan(5);
  });

  test("the stack entrance does not replay once the card has been opened and closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "bark")).not.toHaveCSS("animation-name", "none");
    await expandGuide(guide);
    await guide.locator("> summary").click();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(stackPhoto(guide, "bark")).toBeVisible();
    await expect(stackPhoto(guide, "bark")).toHaveCSS("animation-name", "none");
    await expect(stackPhoto(guide, "leaf")).toHaveCSS("animation-name", "none");
    await expect(stackPhoto(guide, "fruit")).toHaveCSS("animation-name", "none");
  });

  test("the hook is held to two lines (three under 360px), open or closed, so the summary never re-wraps", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openTree(page, MISLABELLED_HORNBEAM);
    const guide = page.locator(".tree-detail .tree-guide");
    const hook = guide.locator("> summary .tree-guide-summary-hook");
    const closedLines = await hook.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(closedLines).toBeLessThanOrEqual(3);
    await expandGuide(guide);
    const openLines = await hook.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(openLines).toBe(closedLines);
  });

  for (const width of [320, 375]) {
    // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from d1f0ae7): on d1f0ae7 the hook was cut off at a 20px root font.
    test(`with a root font of 20px every species' hook is shown whole, closed, at ${width}px`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await openTree(page, BEECH);
      // One card per species, drawn exactly as a tree's detail draws it, so every hook is measured, not only the beech's.
      const result = await page.evaluate(() => {
        const host = document.querySelector("#inspectorBody .tree-detail");
        for (const card of host.querySelectorAll(".tree-guide")) card.remove();
        for (const guide of TREE_GUIDES) host.insertAdjacentHTML("beforeend", treeGuideHtml({ commonName: guide.name, latinName: guide.latin }));
        document.documentElement.style.fontSize = "20px";
        window.dispatchEvent(new Event("resize"));
        return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve([...host.querySelectorAll(".tree-guide")].map((card) => {
          const hook = card.querySelector(".tree-guide-summary-hook");
          return { name: card.dataset.guide, clipped: hook.scrollHeight - hook.clientHeight, sideways: card.scrollWidth - card.clientWidth };
        })))));
      });
      expect(result.length, "every species was measured").toBeGreaterThanOrEqual(7);
      for (const row of result) {
        expect(row.clipped, `the ${row.name} hook is not cut off at an enlarged root font`).toBeLessThanOrEqual(1);
        expect(row.sideways, `no sideways overflow for ${row.name}`).toBeLessThanOrEqual(1);
      }
    });
  }

  test("the closed and open card hold the longest hooks, the pill and every row inside a 320px screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    for (const key of [MISLABELLED_HORNBEAM, "r17338", BEECH]) {
      await openTree(page, key);
      const guide = page.locator(".tree-detail .tree-guide");
      await expect(guide).toBeVisible();
      await expect(guide).toHaveJSProperty("open", false);
      const box = await guide.boundingBox();
      expect(box?.height ?? 999, `closed card for ${key}`).toBeLessThan(260);
      const pill = await guide.locator("> summary .tree-guide-toggle").boundingBox();
      expect((pill?.x ?? 999) + (pill?.width ?? 0), `Explore pill for ${key} stays inside the card`).toBeLessThanOrEqual((box?.x ?? 0) + (box?.width ?? 0));
      expect(await guide.locator("> summary").evaluate((el) => el.scrollWidth - el.clientWidth), `no sideways overflow closed for ${key}`).toBeLessThanOrEqual(1);
      await expandGuide(guide);
      expect(await guide.evaluate((el) => el.scrollWidth - el.clientWidth), `no sideways overflow open for ${key}`).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      await page.goto("about:blank");
    }
  });

  test("tapping the summary reveals the cues, form note and outbound links", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide).toContainText("Fagus sylvatica");
    await expect(guide).toContainText(BARK_TEXT);
    // This tree is a pollard, so the form is explained in the same card.
    await expect(guide).toContainText("cut back to head height");
    const link = guide.getByRole("link", { name: /Woodland Trust: Beech/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "https://www.woodlandtrust.org.uk/trees-woods-and-wildlife/british-trees/a-z-of-british-trees/common-beech");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(link).toHaveAccessibleName("Woodland Trust: Beech (opens in a new tab)");
    const pollards = guide.getByRole("link", { name: /Epping Forest Heritage Trust: pollards and coppards/ });
    await expect(guide.getByRole("link", { name: /main trees/ })).toHaveCount(0);
    await expect(pollards).toHaveAttribute("href", POLLARDS_HREF);
    await expect(guide.getByRole("link", { name: /City of London/ })).toHaveCount(0);
    await expect(pollards).toHaveAttribute("target", "_blank");
    await expect(pollards).toHaveAccessibleName(/opens in a new tab/);
    await guide.locator("> summary").click();
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.getByText(BARK_TEXT)).toBeHidden();
  });

  for (const [label, size] of [["phone", { width: 393, height: 852 }], ["narrow phone", { width: 320, height: 640 }], ["desktop", { width: 1280, height: 800 }]]) {
    test(`links are full-width rows, one per line, 48px tall (${label})`, async ({ page }) => {
      await page.setViewportSize(size);
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await expandGuide(guide);
      const list = guide.locator(".tree-guide-links");
      await list.scrollIntoViewIfNeeded();
      await expect(guide.locator(".tree-guide-link")).toHaveCount(2); // Find other and the Woodland Trust page (the pollards page is a text link in the form note, not a row)
      const container = await list.boundingBox();
      let previousBottom = -Infinity;
      for (const link of await guide.locator(".tree-guide-link").all()) {
        const box = await link.boundingBox();
        expect(Math.abs((box?.width ?? 0) - (container?.width ?? 1)), "as wide as the list").toBeLessThanOrEqual(1);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
        expect(box?.y ?? 0, "one per line").toBeGreaterThanOrEqual(previousBottom - 1);
        previousBottom = (box?.y ?? 0) + (box?.height ?? 0);
        const text = await link.locator("span").boundingBox();
        const icon = await link.locator("svg").boundingBox();
        expect((icon?.x ?? 0), "label left, icon right").toBeGreaterThan((text?.x ?? 0) + 20);
        expect((icon?.x ?? 0) + (icon?.width ?? 0)).toBeGreaterThan((box?.x ?? 0) + (box?.width ?? 0) - 24);
      }
    });
  }

  test("the Sources block sits under the rows and holds only the Forest notes source, with no image credit", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const sources = guide.locator(".sources-block");
    await sources.scrollIntoViewIfNeeded();
    await expect(sources.getByRole("heading", { name: "Sources" })).toBeVisible();
    await expect(sources).not.toContainText(/Generated for Epping Forest Finds|image credit|photo licence/i);
    await expect(sources).toContainText("Forest notes adapted from this source");
    await expect(sources.getByRole("link")).toHaveCount(1);
  });

  // The visible stack photos, front to back, read from the page: slot 0 is the front one. A photo that failed has dropped out and the rest closed up.
  const expectStackOrder = async (guide, kinds) => {
    await expect.poll(() => guide.evaluate((card) => [...card.querySelectorAll(":scope > summary .tree-guide-stack-photo")].filter((img) => !img.hidden).sort((a, b) => a.dataset.slot - b.dataset.slot).map((img) => img.dataset.photo))).toEqual(kinds);
    // and the front one really is on top where the photos overlap
    if (kinds.length > 1) {
      await guide.scrollIntoViewIfNeeded();
      const top = await guide.evaluate((card, front) => {
        const boxes = [...card.querySelectorAll(":scope > summary .tree-guide-stack-photo")].filter((img) => !img.hidden).map((img) => img.getBoundingClientRect());
        const p = [(Math.max(...boxes.map((b) => b.x)) + Math.min(...boxes.map((b) => b.right))) / 2, (Math.max(...boxes.map((b) => b.y)) + Math.min(...boxes.map((b) => b.bottom))) / 2];
        const el = document.elementFromPoint(p[0], p[1]); const hit = el && el.closest("[data-photo]"); return hit ? hit.dataset.photo : null;
      }, kinds[0]);
      expect(top, `${kinds[0]} is in front where the stack's photos overlap`).toBe(kinds[0]);
    }
  };
  // A single remaining photo is drawn flat, at a row thumbnail's size, and not offset or tilted.
  const expectLoneStackPhotoIsThumbnailSized = async (guide) => {
    const info = await guide.evaluate((card) => {
      const img = [...card.querySelectorAll(":scope > summary .tree-guide-stack-photo")].find((el) => !el.hidden);
      const b = img.getBoundingClientRect(); const stack = card.querySelector(".tree-guide-stack").getBoundingClientRect();
      const probe = document.createElement("div"); probe.style.cssText = "width:var(--tree-guide-thumb);position:absolute;visibility:hidden"; card.append(probe);
      const thumbWidth = probe.getBoundingClientRect().width; probe.remove();
      return { w: b.width, h: b.height, dx: b.x - stack.x, dy: b.y - stack.y, transform: getComputedStyle(img).transform, thumbWidth };
    });
    expect(Math.abs(info.w - info.thumbWidth), "drawn at the thumbnail's width").toBeLessThanOrEqual(0.6);
    expect(Math.abs(info.dx) + Math.abs(info.dy), "not offset in its box").toBeLessThanOrEqual(0.6);
    expect(info.transform === "none" || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(info.transform), `flat, not tilted (${info.transform})`).toBe(true);
  };

  test("the closed stack puts buds & fruit on top of bark and leaf: it is the front photo, bottom left, and the one under a tap in the overlap", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await expectStackOrder(guide, ["fruit", "bark", "leaf"]);
    const [fruit, bark, leaf] = await Promise.all(STACK_KINDS.map((k) => stackPhoto(guide, k).boundingBox()));
    expect(fruit.x, "buds & fruit is the left-most").toBeLessThan(bark.x);
    expect(bark.x, "bark is between").toBeLessThan(leaf.x);
    expect(fruit.y + fruit.height, "buds & fruit sits lowest, bottom left").toBeGreaterThan(leaf.y + leaf.height);
    const tilts = await guide.evaluate((card) => ["fruit", "bark", "leaf"].map((k) => parseFloat(getComputedStyle(card.querySelector(`:scope > summary .tree-guide-stack-photo[data-photo="${k}"]`)).getPropertyValue("--tilt"))));
    expect(tilts, "fanned from front left to back right").toEqual([-5, 1, 5]);
  });

  for (const width of [320, 359, 375]) {
    test(`the three-photo stack fits the card and leaves the hook its room at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      const m = await guide.evaluate((card) => {
        const c = card.getBoundingClientRect(); const hook = card.querySelector(".tree-guide-summary-hook"); const h = hook.getBoundingClientRect();
        const photos = [...card.querySelectorAll(":scope > summary .tree-guide-stack-photo")].map((el) => el.getBoundingClientRect());
        return { cardLeft: c.left, cardRight: c.right, cardTop: c.top, cardBottom: c.bottom, hook: { left: h.left, width: h.width, cut: hook.scrollHeight > hook.clientHeight + 1 }, photos: photos.map((b) => ({ left: b.left, right: b.right, top: b.top, bottom: b.bottom })) };
      });
      for (const b of m.photos) {
        expect(b.left, "inside the card on the left").toBeGreaterThanOrEqual(m.cardLeft + 2);
        expect(b.top, "inside the card at the top").toBeGreaterThanOrEqual(m.cardTop + 2);
        expect(b.bottom, "inside the card at the bottom").toBeLessThanOrEqual(m.cardBottom - 2);
        expect(b.right, "clear of the hook").toBeLessThanOrEqual(m.hook.left + 0.5);
      }
      expect(m.hook.width, "the hook is not squeezed").toBeGreaterThanOrEqual(110);
      expect(m.hook.cut, "the hook is shown whole").toBe(false);
    });
  }

  test("when bark and fruit both fail, the leaf alone is drawn flat at the thumbnail's size and place", async ({ page }) => {
    await page.route(/beech-(bark|fruit)\.webp$/, (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(1);
    await expect(stackPhoto(guide, "leaf")).toBeVisible();
    await expect(guide).toHaveClass(/tree-guide-stack-lone/);
    await expectLoneStackPhotoIsThumbnailSized(guide);
  });

  test("when buds & fruit and leaf both fail, bark is the lone flat photo, and a failure that happens after the stack is drawn closes it up the same way", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await guide.evaluate((card) => { for (const k of ["fruit", "leaf"]) for (const img of card.querySelectorAll(`img[data-photo="${k}"]`)) img.dispatchEvent(new Event("error")); });
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(1);
    await expect(stackPhoto(guide, "bark")).toBeVisible();
    await expect(guide).toHaveClass(/tree-guide-stack-lone/);
    await expectLoneStackPhotoIsThumbnailSized(guide);
    await guide.evaluate((card) => { for (const img of card.querySelectorAll('img[data-photo="bark"]')) img.dispatchEvent(new Event("error")); });
    await expect(guide.locator(".tree-guide-stack")).toBeHidden();
    await expect(guide).toHaveClass(/tree-guide-no-stack/);
    await expect(guide).not.toHaveClass(/tree-guide-stack-lone/);
  });

  test("when buds & fruit fails, opening the card still flies bark and leaf from the stack to their rows", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.route("**/beech-fruit.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide);
    await settled(page);
    const stackRects = await guide.evaluate((card) => { const top = card.getBoundingClientRect(); return ["bark", "leaf"].map((k) => { const b = card.querySelector(`.tree-guide-stack-photo[data-photo="${k}"]`).getBoundingClientRect(); return { x: b.x + b.width / 2 - top.x, y: b.y + b.height / 2 - top.y }; }); });
    const samples = await sampleCard(page);
    for (const [i, kind] of ["bark", "leaf"].entries()) {
      const start = samples[0].thumbs[i + 1];
      expect(Math.hypot(start.x - stackRects[i].x, start.y - stackRects[i].y), `${kind} starts on its stack photo`).toBeLessThanOrEqual(3);
    }
    await expect(guide).toHaveJSProperty("open", true);
  });

  test("when only the leaf photo fails, the stack and row button for leaf go, its description stays and the viewer has no See leaf", async ({ page }) => {
    await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "leaf")).toBeHidden();
    await expect(stackPhoto(guide, "bark")).toBeVisible();
    await expect(stackPhoto(guide, "fruit")).toBeVisible();
    await expectStackOrder(guide, ["fruit", "bark"]);
    await expandGuide(guide);
    await expect(rowButton(guide, "leaf")).toBeHidden();
    await expect(rowButton(guide, "bark")).toBeVisible();
    await expect(rowOf(guide, "leaf")).toContainText(LEAF_TEXT);
    await expect(rowOf(guide, "leaf")).toBeVisible();
    await rowButton(guide, "bark").click();
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewerOf(page).getByRole("button", { name: "See leaf" })).toBeHidden();
    await expect(viewerOf(page).getByRole("button", { name: "See buds & fruit" })).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("when only the bark photo fails the viewer offers no See bark and the leaf still opens", async ({ page }) => {
    await page.route("**/beech-bark.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "bark")).toBeHidden();
    await expectStackOrder(guide, ["fruit", "leaf"]);
    await openViewerOnPhoto(guide, "leaf");
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
    await expect(viewerOf(page).getByRole("button", { name: "See bark" })).toBeHidden();
    await expect(viewerOf(page).getByRole("button", { name: "See buds & fruit" })).toBeVisible();
  });

  test("when only the Buds & fruit photo fails, its row button and the viewer's See button go, and the stack closes up to bark in front of leaf", async ({ page }) => {
    await page.route("**/beech-fruit.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await expect(stackPhoto(guide, "fruit")).toBeHidden();
    await expectStackOrder(guide, ["bark", "leaf"]);
    await expect(guide).not.toHaveClass(/tree-guide-stack-lone/);
    await expandGuide(guide);
    await expect(rowButton(guide, "fruit")).toBeHidden();
    await expect(rowButton(guide, "bark")).toBeVisible();
    await expect(rowButton(guide, "leaf")).toBeVisible();
    await expect(rowOf(guide, "fruit")).toContainText(FRUIT_TEXT);
    await expect(rowOf(guide, "fruit")).toBeVisible();
    await rowButton(guide, "bark").scrollIntoViewIfNeeded();
    await rowButton(guide, "bark").click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewer.getByRole("button", { name: "See leaf" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "See buds & fruit" })).toBeHidden();
    await expect(viewer.getByRole("button", { name: /^See/ })).toHaveCount(1);
  });

  test("when the Buds & fruit photo fails while its viewer is open, the viewer says Photo unavailable. and a screen reader is told", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-fruit.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await rowButton(guide, "fruit").scrollIntoViewIfNeeded();
    await rowButton(guide, "fruit").click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech buds & fruit", FRUIT_TEXT);
    await expect(viewer.locator(".tree-guide-viewer-live")).toHaveText("");
    release();
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeVisible();
    await expect(viewer.getByRole("img")).toBeHidden();
    await expect(viewer.locator(".tree-guide-viewer-live")).toHaveText("Common Beech buds & fruit. Photo unavailable.");
    await expect(viewer).toContainText(FRUIT_TEXT);
    await expect(viewer.getByRole("button", { name: "See leaf" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "See bark" })).toBeVisible();
  });

  test("when bark and leaf both fail but Buds & fruit loads, the stack is the one buds & fruit photo drawn flat, and the fruit row keeps its button and viewer", async ({ page }) => {
    await page.route(/beech-(bark|leaf)\.webp$/, (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack")).toBeVisible();
    await expect(guide.locator("> summary img:visible")).toHaveCount(1);
    await expect(stackPhoto(guide, "fruit")).toBeVisible();
    await expect(guide).toHaveClass(/tree-guide-stack-lone/);
    await expectLoneStackPhotoIsThumbnailSized(guide);
    await expandGuide(guide);
    await expect(rowButton(guide, "bark")).toBeHidden();
    await expect(rowButton(guide, "leaf")).toBeHidden();
    await expect(rowButton(guide, "fruit")).toBeVisible();
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await expect(guide.locator(".sources-block").getByRole("heading", { name: "Sources" })).toBeVisible();
    await rowButton(guide, "fruit").scrollIntoViewIfNeeded();
    await rowButton(guide, "fruit").click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech buds & fruit", FRUIT_TEXT);
    await expect(viewer.getByRole("img", { name: "Common Beech buds & fruit" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: /^See/ })).toHaveCount(0);
  });

  test("regression: the viewer shows no Image credit line and the card shows no Generated for Epping Forest Finds, for any photo", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.locator(".sources-block").scrollIntoViewIfNeeded();
    await expect(guide).not.toContainText(/Generated for Epping Forest Finds|Image credit/i);
    await expect(guide.locator(".sources-block")).toContainText("Forest notes adapted from this source");
    await rowButton(guide, "fruit").scrollIntoViewIfNeeded();
    await rowButton(guide, "fruit").click();
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech buds & fruit", FRUIT_TEXT);
    await expect(viewer.getByRole("img", { name: "Common Beech buds & fruit" })).toBeVisible();
    await expect(viewer).not.toContainText(/Image credit|Generated for Epping Forest Finds/i);
    await viewer.getByRole("button", { name: "See bark" }).click();
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewer).not.toContainText(/Image credit|Generated for Epping Forest Finds/i);
  });

  test("when every photo fails there is no stack, the rows are text only, and the card still opens", async ({ page }) => {
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    const summary = guide.locator("> summary");
    await expect(summary.locator(".tree-guide-stack")).toBeHidden();
    await expect(guide).toHaveClass(/tree-guide-no-stack/);
    await expect(summary.locator("img:visible")).toHaveCount(0);
    await expect(summary).toContainText("Common Beech");
    await expect(summary).toContainText("elephant");
    await expandGuide(guide);
    await expect(guide.locator(".tree-guide-row-btn:visible")).toHaveCount(0);
    await expect(guide.locator("img:visible")).toHaveCount(0);
    await expect(guide.getByText(BARK_TEXT)).toBeVisible();
    await expect(guide.getByText(LEAF_TEXT)).toBeVisible();
    // the Sources block stays for the Forest notes source
    const sources = guide.locator(".sources-block");
    await expect(sources.getByRole("heading", { name: "Sources" })).toBeVisible();
    await expect(sources).toContainText("Forest notes adapted from this source");
    await expect(guide.getByRole("link", { name: /Woodland Trust: Beech/ })).toBeVisible();
  });

  test("the viewer says Photo unavailable. in the photo's place when its photo fails while open, keeping the description", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-bark.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeHidden();
    release();
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeVisible();
    await expect(viewer.getByRole("img")).toBeHidden();
    await expect(viewer).toContainText(BARK_TEXT);
    await expect(viewer).not.toContainText("Image credit");
    await expect(viewer.getByRole("button", { name: "See leaf" })).toBeVisible();
    await viewer.getByRole("button", { name: "See leaf" }).click();
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeHidden();
    await expect(viewer.getByRole("img", { name: "Common Beech leaf" })).toBeVisible();
  });

  test("when the other photo fails while the viewer is open, focus moves from the hidden See button to Close", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-leaf.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    const see = viewer.getByRole("button", { name: "See leaf" });
    await see.focus();
    await expect(see).toBeFocused();
    release();
    await expect(see).toBeHidden();
    await expect(viewer.getByRole("button", { name: "Close" })).toBeFocused();
  });

  for (const width of [320, 393, 1000]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the thumbnail sits where the stack was and every description starts at the hook's left edge.
    test(`the bark thumbnail takes the stack's place, and every photo description starts where the hook started, at ${width}px`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide);
      const closed = await guide.evaluate((card) => {
        const t = card.getBoundingClientRect();
        const rel = (el) => { const b = el.getBoundingClientRect(); return { x: b.x - t.x, y: b.y - t.y, w: b.width, h: b.height }; };
        return { hook: rel(card.querySelector(".tree-guide-summary-hook")), stack: rel(card.querySelector(".tree-guide-stack")), name: rel(card.querySelector(".tree-guide-name")) };
      });
      await expandGuide(guide);
      const open = await guide.evaluate((card) => {
        const t = card.getBoundingClientRect();
        const rel = (el) => { const b = el.getBoundingClientRect(); return { x: b.x - t.x, y: b.y - t.y, w: b.width, h: b.height }; };
        return { name: rel(card.querySelector(".tree-guide-name")), thumb: rel(card.querySelector('.tree-guide-row-btn[data-photo="bark"]')), texts: ["bark", "leaf", "fruit"].map((k) => rel(card.querySelector(`.tree-guide-cue[data-part="${k}"] .tree-guide-cue-text`))), thumbs: ["bark", "leaf", "fruit"].map((k) => rel(card.querySelector(`.tree-guide-row-btn[data-photo="${k}"]`))), firstRow: rel(card.querySelector(".tree-guide-cue")) };
      });
      expect(Math.abs(open.name.y - closed.name.y) + Math.abs(open.name.x - closed.name.x), "the title did not move").toBeLessThanOrEqual(1);
      for (const [i, text] of open.texts.entries()) expect(Math.abs(text.x - closed.hook.x), `description ${i} starts where the hook did`).toBeLessThanOrEqual(1);
      const tc = { x: open.thumb.x + open.thumb.w / 2, y: open.thumb.y + open.thumb.h / 2 };
      expect(tc.x > closed.stack.x - 4 && tc.x < closed.stack.x + closed.stack.w + 4 && tc.y > closed.stack.y - 4 && tc.y < closed.stack.y + closed.stack.h + 4, "the bark thumbnail is inside the stack's old place").toBe(true);
      expect(open.firstRow.y - (open.name.y + open.name.h), "the first row follows the title row closely, with no empty band").toBeLessThanOrEqual(10);
      for (const t of open.thumbs) {
        expect(Math.abs(t.w / t.h - 4 / 3), "4:3 photos").toBeLessThan(0.03);
        expect(t.w).toBeGreaterThanOrEqual(72);
        expect(t.h).toBeGreaterThanOrEqual(54);
        expect(t.x, "thumbnails share one left edge").toBeCloseTo(open.thumbs[0].x, 0);
      }
    });
  }

  for (const width of [320, 390]) {
    for (const scenario of ["three photos", "two photos", "one photo", "no photo"]) {
      test(`${scenario}: the rows line up as documented and every thumbnail is at least 72x54 at ${width}px`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.setViewportSize({ width, height: 900 });
        if (scenario === "two photos") await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
        if (scenario === "one photo") await page.route(/beech-(bark|leaf)\.webp$/, (route) => route.abort("failed"));
        if (scenario === "no photo") await page.route("**/*.webp", (route) => route.abort("failed"));
        await openTree(page, BEECH);
        const guide = page.locator(".tree-detail .tree-guide");
        await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount({ "three photos": 3, "two photos": 2, "one photo": 1, "no photo": 0 }[scenario]);
        const hookLeft = await guide.evaluate((card) => card.querySelector(".tree-guide-summary-hook").getBoundingClientRect().left - card.getBoundingClientRect().left);
        await expandGuide(guide);
        const m = await guide.evaluate((card) => {
          const left = (el) => el.getBoundingClientRect().left - card.getBoundingClientRect().left;
          const photoRows = ["bark", "leaf", "fruit"].map((k) => left(card.querySelector(`.tree-guide-cue[data-part="${k}"] .tree-guide-cue-text`)));
          const plainRows = [...card.querySelectorAll(".tree-guide-cue:not(.tree-guide-cue-photo) .tree-guide-cue-text")].map(left);
          return { photoRows, plainRows, thumbs: [...card.querySelectorAll(".tree-guide-row-btn")].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }) };
        });
        expect(m.thumbs.length, "thumbnails").toBe({ "three photos": 3, "two photos": 2, "one photo": 1, "no photo": 0 }[scenario]);
        m.thumbs.forEach(([w, h]) => { expect(w, "thumbnail width").toBeGreaterThanOrEqual(72); expect(h, "thumbnail height").toBeGreaterThanOrEqual(54); });
        if (scenario === "no photo") {
          // no stack: the hook starts where a text-only row's description does
          m.photoRows.forEach((x, i) => expect(Math.abs(x - hookLeft), `description ${i} starts where the hook does`).toBeLessThanOrEqual(1));
        } else {
          m.photoRows.forEach((x, i) => expect(Math.abs(x - hookLeft), `description ${i} starts where the hook did`).toBeLessThanOrEqual(1));
        }
        // rows with no photo (Shape, In the Forest) span the full width, so no column is left empty beside them
        m.plainRows.forEach((x) => expect(x, "a plain row starts at the left").toBeLessThanOrEqual(40));
      });
    }
  }

  test("the Sources row stays at least 44px tall and the first link row follows the block closely", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const row = guide.locator(".sources-block .sources-row");
    const block = guide.locator(".sources-block");
    await block.scrollIntoViewIfNeeded();
    const r = await row.boundingBox();
    const b = await block.boundingBox();
    const link = await guide.locator(".tree-guide-link").first().boundingBox();
    expect(r?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((link?.y ?? 0) - ((b?.y ?? 0) + (b?.height ?? 0)), "little dead space between the Sources block and the first link").toBeLessThanOrEqual(12);
  });

  test("keyboard focus on a row thumbnail moves to the card summary when its photo fails", async ({ page }) => {
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-leaf.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await rowButton(guide, "leaf").focus();
    await expect(rowButton(guide, "leaf")).toBeFocused();
    release();
    await expect(rowButton(guide, "leaf")).toBeHidden();
    await expect(guide.locator("> summary")).toBeFocused();
  });

  test("the summary toggles from the keyboard", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.locator("> summary").focus();
    await page.keyboard.press("Enter");
    await expect(guide).toHaveJSProperty("open", true);
    await expect(guide.getByText(BARK_TEXT)).toBeVisible();
    await page.keyboard.press("Space");
    await expect(guide).toHaveJSProperty("open", false);
  });

  test("an English oak shows the stalked-acorn cue", async ({ page }) => {
    await openTree(page, FIXTURE_TREE.hashKey);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary")).toContainText("English Oak");
    await expandGuide(guide);
    await expect(guide).toContainText("Acorns hang on long stalks");
    await expect(guide).toContainText("pedunculate oak");
    await expect(guide).not.toContainText("robur, the Latin");
  });

  test("the card comes after the tree facts and after the community check", async ({ page }) => {
    await openTree(page, BEECH);
    const order = await page.evaluate(() => {
      const article = document.querySelector("#inspectorBody .tree-detail");
      const index = (selector) => {
        const el = article.querySelector(selector);
        return el ? [...article.querySelectorAll("*")].indexOf(el) : -1;
      };
      return { facts: index(".tree-facts"), guide: index(".tree-guide"), community: index('[data-community-slot="usual"]') };
    });
    expect(order.facts).toBeGreaterThanOrEqual(0);
    expect(order.guide).toBeGreaterThan(order.facts);
    expect(order.community).toBeGreaterThanOrEqual(0);
    expect(order.guide).toBeGreaterThan(order.community);
  });

  test("a tree whose common name disagrees with its Latin name is taught as the Latin species, with no contradiction", async ({ page }) => {
    await openTree(page, MISLABELLED_HORNBEAM);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await expect(guide).toContainText("Hornbeam");
    await expect(guide).toContainText("Carpinus betulus");
    await expect(guide).not.toContainText("Common Beech");
    await expect(guide).not.toContainText("Fagus");
    await expect(guide).toContainText("several stems", { ignoreCase: true });
  });

  // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from d1f0ae7): on d1f0ae7 the link sat inline with the note instead of on its own 44px row.
  test("the pollards link is a quiet text link on its own row under the form note, 44px to touch, not a bordered row", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const note = guide.locator(".tree-guide-form-note");
    const link = guide.locator(".tree-guide-form").getByRole("link", { name: /pollards and coppards/ });
    await expect(note).toContainText("Pollard: cut back to head height");
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", POLLARDS_HREF);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAccessibleName(/pollards and coppards \(opens in a new tab\)$/);
    const look = await link.evaluate((a) => { const n = a.closest(".tree-guide-form").querySelector(".tree-guide-form-note"); const s = getComputedStyle(a); const ns = getComputedStyle(n); const r = a.getBoundingClientRect(); const nr = n.getBoundingClientRect(); return { size: [s.fontSize, ns.fontSize], border: parseFloat(s.borderTopWidth), background: s.backgroundColor, underline: s.textDecorationLine, linkTop: r.top, noteBottom: nr.bottom, linkLeft: r.left, noteLeft: nr.left, height: r.height, width: r.width, noteWidth: nr.width }; });
    expect(look.size[0], "the same size as the note").toBe(look.size[1]);
    expect(look.border, "no border").toBe(0);
    expect(look.background, "no fill").toMatch(/^(?:transparent|rgba\(0, 0, 0, 0\))$/);
    expect(look.underline, "underlined so it reads as a link").toContain("underline");
    expect(look.height, "a full-size touch target").toBeGreaterThanOrEqual(44);
    expect(look.linkTop, "its own row, below the note's last line").toBeGreaterThanOrEqual(look.noteBottom - 0.5);
    expect(Math.abs(look.linkLeft - look.noteLeft), "left-aligned with the note").toBeLessThanOrEqual(1);
    expect(look.width, "never wider than the note, and only as wide as its words when they fit on one line").toBeLessThanOrEqual(look.noteWidth);
  });

  for (const width of [320, 375]) {
    // REGRESSION (proved: fails against js/tree-guide.js + css/inspector.css from d1f0ae7): on d1f0ae7 the link's tap area reached the Credits summary below it; the Sources block replaced that summary.
    test(`the pollards link's tap area ends above the Sources block, at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openTree(page, BEECH);
      const guide = page.locator(".tree-detail .tree-guide");
      await expandGuide(guide);
      const block = guide.locator(".sources-block");
      await block.scrollIntoViewIfNeeded();
      const hit = await guide.evaluate((card) => {
        const s = card.querySelector(".sources-block").getBoundingClientRect();
        const link = card.querySelector(".tree-guide-form-link").getBoundingClientRect();
        const note = card.querySelector(".tree-guide-form-note").getBoundingClientRect();
        const at = (x, y) => { const el = document.elementFromPoint(x, y); return el ? (el.closest(".tree-guide-form-link") ? "pollards link" : el.closest(".sources-block") ? "sources" : el.closest(".tree-guide-form-note") ? "note" : el.tagName) : null; };
        return { top: at(link.left + 4, s.top + 2), linkBottom: link.bottom, blockTop: s.top, noteBottom: note.bottom, linkTop: link.top, linkInside: at(link.left + 4, link.top + link.height / 2) };
      });
      expect(hit.top, "just inside the Sources block's top edge").toBe("sources");
      expect(hit.linkInside, "the link itself is still tappable").toBe("pollards link");
      expect(hit.linkBottom, "the link's tap area ends where the Sources block begins").toBeLessThanOrEqual(hit.blockTop + 0.5);
      expect(hit.linkTop, "and starts under the note").toBeGreaterThanOrEqual(hit.noteBottom - 0.5);
    });
  }

  // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the Latin name caption is a quiet caption, not a heading for the form note.
  test("the Latin name caption is the same size as the form note and set well apart from it, so it does not read as the note's heading", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const m = await guide.evaluate((card) => {
      const species = card.querySelector(".tree-guide-species"); const note = card.querySelector(".tree-guide-form-note"); const cues = card.querySelector(".tree-guide-cues");
      return { speciesSize: getComputedStyle(species).fontSize, noteSize: getComputedStyle(note).fontSize, gapAbove: species.getBoundingClientRect().top - cues.getBoundingClientRect().bottom, gapBelow: note.getBoundingClientRect().top - species.getBoundingClientRect().bottom };
    });
    expect(m.speciesSize, "one caption size, no near-miss").toBe(m.noteSize);
    expect(m.gapBelow, "clear space between the Latin name and the note").toBeGreaterThanOrEqual(12);
    expect(m.gapBelow, "the Latin name sits with the rows above it, not with the note").toBeGreaterThan(m.gapAbove);
  });

  for (const [label, key, expected] of [["a pollard", BEECH, true], ["a coppice", COPPICE_BEECH, true], ["a coppard", COPPARD_BEECH, true], ["a maiden oak", NO_FORM_NOTE_OAK, false], ["a remnant beech", NO_FORM_NOTE_BEECH, false]]) {
    // GUARD (proved: also passes on d1f0ae7's behaviour; it protects the current behaviour from drifting, it did not catch a d1f0ae7 bug): the pollards link shows only for a recorded pollard, coppard or coppice.
    test(`the pollards and coppards link is ${expected ? "" : "not "}shown for ${label}, and no card has the generic Heritage Trust rows`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openTree(page, key);
      const guide = page.locator(".tree-detail .tree-guide");
      await expandGuide(guide);
      await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toHaveCount(expected ? 1 : 0);
      await expect(guide.locator(".tree-guide-form")).toHaveCount(expected ? 1 : 0);
      await expect(guide.getByRole("link", { name: /main trees/ })).toHaveCount(0);
      await expect(guide.locator(".tree-guide-links a")).toHaveCount(2); // Find other, the Woodland Trust page
    });
  }

  test("a tree with no recorded species shows no card at all", async ({ page }) => {
    await openTree(page, NO_SPECIES);
    await expect(page.locator(".tree-detail .tree-facts")).toBeVisible();
    await expect(page.locator(".tree-guide")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("How to identify");
  });

  test("snapshot: tree detail, species not recognised (no how to identify card)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, NO_SPECIES);
    await expect(page.locator(".tree-detail .tree-facts")).toBeVisible();
    await expect(page.locator(".tree-guide")).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-no-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toHaveJSProperty("open", false);
    await guide.scrollIntoViewIfNeeded();
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card expanded", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    // the card sits below the community check, so bring the photo rows to the middle of the screen before asserting
    await rowOf(guide, "leaf").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(rowButton(guide, "bark")).toBeInViewport();
    await expect(rowButton(guide, "leaf")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-expanded.png", { fullPage: false });
  });

  test("the card says its outside links need a connection only while the device is offline", async ({ page }) => {
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    const hint = guide.getByText("Offline: these links open when you're back online.");
    await expect(hint).toBeHidden();
    await page.context().setOffline(true);
    await expect(hint).toBeVisible();
    await page.context().setOffline(false);
    await expect(hint).toBeHidden();
  });

  test("snapshot: tree detail, how to identify card expanded, offline links hint", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await page.context().setOffline(true);
    const hint = guide.getByText("Offline: these links open when you're back online.");
    await expect(hint).toBeVisible();
    await hint.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(hint).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-offline-hint.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card expanded, links", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    // the pollards link sits in the form note above the links list, and the Find link is its first row, so scroll the last
    // row (the outbound Woodland Trust link) to the bottom of the screen to frame the whole ~195px span on every viewport
    const lastLink = guide.locator(".tree-guide-links a").last();
    await lastLink.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toBeInViewport();
    await expect(guide.getByRole("link", { name: "Find other beech trees" })).toBeInViewport();
    await expect(lastLink).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-links.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, In the Forest row", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const forest = guide.locator(".tree-guide-cue", { hasText: "In the Forest" });
    await forest.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(forest).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-forest.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, Find other trees link", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const find = guide.getByRole("link", { name: "Find other beech trees" });
    await find.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(find).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-find-other.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card at 320px (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 640 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-320-closed.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card at 320px (open)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 640 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.locator("> summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect(guide.locator("> summary .tree-guide-toggle")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-320-open.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer at 320px", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 568 });
    await openTree(page, MISLABELLED_HORNBEAM);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await expect(viewer).toBeVisible();
    await waitForGuidePhotos(viewer);
    await expect(viewer.locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-320.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card open with its three photo rows", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.locator("> summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
    for (const kind of ["bark", "leaf", "fruit"]) await expect(rowButton(guide, kind)).toBeInViewport();
    await expect(guide.locator("> summary .tree-guide-toggle")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-open-three-rows.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer on the buds and fruit", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowButton(guide, "fruit").scrollIntoViewIfNeeded();
    await rowButton(guide, "fruit").click();
    await viewerShows(page, "Common Beech buds & fruit", FRUIT_TEXT);
    await waitForGuidePhotos(viewerOf(page));
    await expect(viewerOf(page).locator(".tree-guide-viewer-detail")).toBeVisible();
    await expect(viewerOf(page)).not.toContainText(/Image credit|Generated for Epping Forest Finds/);
    await expect(viewerOf(page).getByRole("button", { name: "See bark" })).toBeVisible();
    await expect(viewerOf(page).getByRole("button", { name: "See leaf" })).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-fruit.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, pollard form note with its link", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.locator(".tree-guide-form").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-pollard-note.png", { fullPage: false });
  });

  // Dark theme: the card and the viewer in the app's dark look (the contrast of each is audited in 74-contrast-audit.spec.js).
  const openBeechInDark = async (page) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    return page.locator(".tree-detail .tree-guide");
  };

  test("dark: the photo borders (closed stack, row thumbnails, viewer photo) are white,", async ({ page }) => {
    const borderOf = (loc) => loc.evaluate((el) => getComputedStyle(el).borderTopColor);
    const guide = await openBeechInDark(page);
    const whiteBorder = await guide.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.borderTopColor = "white";
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).borderTopColor;
      probe.remove();
      return colour;
    });
    expect(await borderOf(stackPhoto(guide, "fruit"))).toBe(whiteBorder);
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    expect(await borderOf(rowButton(guide, "bark"))).toBe(whiteBorder);
    await openViewerOnPhoto(guide, "bark");
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    expect(await borderOf(viewerOf(page).locator(".tree-guide-viewer-photo").first())).toBe(whiteBorder);
  });

  test("light: the row thumbnail border is not white", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const surfaceColour = await guide.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.borderTopColor = "var(--surface)";
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).borderTopColor;
      probe.remove();
      return colour;
    });
    expect(await rowButton(guide, "bark").evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe(surfaceColour);
  });

  test("snapshot: tree detail, how to identify card, dark (closed)", async ({ page }) => {
    const guide = await openBeechInDark(page);
    await expect(guide).toHaveJSProperty("open", false);
    await guide.scrollIntoViewIfNeeded();
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-dark-closed.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, dark (open)", async ({ page }) => {
    const guide = await openBeechInDark(page);
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.locator("> summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
    for (const kind of ["bark", "leaf"]) await expect(rowButton(guide, kind)).toBeInViewport();
    await expect(guide.locator("> summary .tree-guide-toggle")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-dark-open.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, dark (open, pollard note, links and Sources)", async ({ page }) => {
    const guide = await openBeechInDark(page);
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await expect(guide.getByText(/Forest notes adapted from this source/)).toBeVisible();
    await guide.locator(".sources-block").evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-dark-credits.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer, dark", async ({ page }) => {
    const guide = await openBeechInDark(page);
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await openViewerOnPhoto(guide, "bark");
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await waitForGuidePhotos(viewerOf(page));
    await expect(viewerOf(page).locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-dark-viewer.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, no form note (no pollards link)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, NO_FORM_NOTE_OAK);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await guide.getByRole("link", { name: "Find other oak trees" }).evaluate((el) => el.scrollIntoView({ block: "end" }));
    await expect(guide.getByRole("link", { name: "Find other oak trees" })).toBeInViewport();
    await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-no-form-note.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card at 320px (open, lower rows)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 640 });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const forest = guide.locator(".tree-guide-cue", { hasText: "In the Forest" });
    await forest.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect(forest).toBeInViewport();
    await expect(guide.getByRole("link", { name: /pollards and coppards/ })).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-320-open-lower.png", { fullPage: false });
  });

  for (const [label, file, options] of [
    ["populated", "search-species-lens.png", { count: 12 }],
    ["no trees found", "search-species-lens-empty.png", { count: 0 }],
    ["still loading", "search-species-lens-loading.png", { count: 0, loading: true }],
  ]) {
    test(`snapshot: search, one species list for Find other beech trees (${label})`, async ({ page }) => {
      await openSpeciesLens(page, options);
      if (options.loading) await page.evaluate(() => renderSearchResults());
      await expect(page.locator("#mapSearchResults")).toContainText(options.count ? "12 trees" : options.loading ? "Still loading trees" : "No beech trees found.");
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }


  test("snapshot: tree detail, how to identify photo viewer on the bark", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await waitForGuidePhotos(viewerOf(page));
    await expect(viewerOf(page).locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-bark.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer on the leaf", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowButton(guide, "leaf").scrollIntoViewIfNeeded();
    await rowButton(guide, "leaf").click();
    await viewerShows(page, "Common Beech leaf", LEAF_TEXT);
    await waitForGuidePhotos(viewerOf(page));
    await expect(viewerOf(page).locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-leaf.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer, only one photo available (no swap button)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
    await page.route("**/beech-fruit.webp", (route) => route.abort("failed")); // bark is the only photo that loads
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "leaf")).toBeHidden();
    await waitForGuidePhotos(guide.locator("> summary"));
    await openViewerOnPhoto(guide, "bark");
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    await expect(viewerOf(page).getByRole("button", { name: /^See/ })).toBeHidden();
    await waitForGuidePhotos(viewerOf(page));
    await expect(viewerOf(page).locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-one-photo.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify photo viewer, photo unavailable", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/beech-bark.webp", async (route) => { await gate; await route.abort("failed"); });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await openViewerOnPhoto(guide, "bark");
    const viewer = viewerOf(page);
    await viewerShows(page, "Common Beech bark", BARK_TEXT);
    release();
    await expect(viewer.getByText("Photo unavailable.", { exact: true })).toBeVisible();
    await expect(viewer.getByRole("img")).toBeHidden();
    await expect(viewer.locator(".tree-guide-viewer-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-viewer-photo-unavailable.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the leaf photo available (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/beech-(bark|fruit)\.webp$/, (route) => route.abort("failed")); // leaf is the only photo that loads
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(stackPhoto(guide, "bark")).toBeHidden();
    await expect(stackPhoto(guide, "leaf")).toBeVisible();
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-leaf-only.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the leaf photo available (open)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/beech-(bark|fruit)\.webp$/, (route) => route.abort("failed")); // leaf is the only photo that loads
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "bark")).toBeHidden();
    await expandGuide(guide);
    await expect(rowButton(guide, "bark")).toBeHidden();
    await expect(rowButton(guide, "leaf")).toBeVisible();
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowOf(guide, "bark").scrollIntoViewIfNeeded();
    await expect(rowOf(guide, "bark")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-leaf-only-expanded.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, Sources block", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expandGuide(guide);
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    const sources = guide.locator(".sources-block");
    await sources.scrollIntoViewIfNeeded();
    await expect(sources.getByText(/Forest notes adapted from this source/)).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-credits.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the bark photo available (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/beech-(leaf|fruit)\.webp$/, (route) => route.abort("failed")); // bark is the only photo that loads
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(stackPhoto(guide, "leaf")).toBeHidden();
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-one-photo.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the bark photo available (open)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/beech-(leaf|fruit)\.webp$/, (route) => route.abort("failed")); // bark is the only photo that loads
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(stackPhoto(guide, "leaf")).toBeHidden();
    await expandGuide(guide);
    await expect(rowButton(guide, "leaf")).toBeHidden();
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowOf(guide, "leaf").scrollIntoViewIfNeeded();
    await expect(rowOf(guide, "leaf")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-one-photo-expanded.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, photos unavailable (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack")).toBeHidden();
    await guide.scrollIntoViewIfNeeded();
    await expect(guide.locator("> summary")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-closed-photos-unavailable.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, photos unavailable (open)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack")).toBeHidden();
    await expandGuide(guide);
    await expect(rowButton(guide, "bark")).toBeHidden();
    await expect(rowButton(guide, "leaf")).toBeHidden();
    await rowOf(guide, "leaf").scrollIntoViewIfNeeded();
    await expect(rowOf(guide, "leaf")).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-photos-unavailable.png", { fullPage: false });
  });

  for (const state of ["closed", "open"]) {
    test(`snapshot: tree detail, how to identify card, large text (${state})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openTree(page, BEECH);
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; window.dispatchEvent(new Event("resize")); });
      await expect(page.locator("html")).toHaveClass(/tree-guide-large-text/);
      const guide = page.locator(".tree-detail .tree-guide");
      await waitForGuidePhotos(guide.locator("> summary"));
      if (state === "open") {
        await expandGuide(guide);
        await waitForGuidePhotos(guide.locator(".tree-guide-body"));
      }
      await guide.locator("> summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect(guide.locator("> summary .tree-guide-toggle")).toBeInViewport();
      if (state === "closed") await expect(guide.locator("> summary .tree-guide-summary-hook")).toBeInViewport();
      else await expect(rowButton(guide, "bark")).toBeInViewport();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`tree-detail-how-to-identify-large-text-${state}.png`, { fullPage: false });
    });
  }

  test("snapshot: tree detail, how to identify card, only the Buds & fruit photo unavailable (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/beech-fruit.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-fruit-photo-unavailable-closed.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the Leaf photo unavailable (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/beech-leaf.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-leaf-photo-unavailable-closed.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the Bark photo unavailable (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/beech-bark.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-bark-photo-unavailable-closed.png", { fullPage: false });
  });

  test("a photo failing during a close leaves the travelling thumbnail on its stack photo: no jump at the handover", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await waitForGuidePhotos(guide.locator("> summary"));
    await expandGuide(guide);
    await expect.poll(() => guide.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    // Start the close, fail the front photo mid-move, then park every animation on its last frame (no sleeps): the bark thumbnail must sit on the bark stack photo.
    const gap = await guide.evaluate((card) => {
      card.querySelector("summary").click();
      const anims = card.getAnimations({ subtree: true });
      for (const a of anims) a.pause();
      card.querySelector('.tree-guide-stack-photo[data-photo="fruit"]').dispatchEvent(new Event("error"));
      for (const a of anims) a.finish();
      const centre = (el) => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const [tx, ty] = centre(card.querySelector('.tree-guide-row-btn[data-photo="bark"]'));
      const [sx, sy] = centre(card.querySelector('.tree-guide-stack-photo[data-photo="bark"]'));
      return Math.hypot(tx - sx, ty - sy);
    });
    expect(gap, "the thumbnail lands on its stack photo").toBeLessThanOrEqual(3);
    await expect(guide).toHaveJSProperty("open", false);
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await expect(guide.locator("> summary .tree-guide-stack")).toHaveAttribute("data-count", "2");
  });

  test("snapshot: tree detail, how to identify card, only the Buds & fruit photo available (closed)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(/beech-(bark|leaf)\.webp$/, (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await guide.scrollIntoViewIfNeeded();
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(1);
    await waitForGuidePhotos(guide.locator("> summary"));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-fruit-only.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, only the Buds & fruit photo unavailable (open)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/beech-fruit.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack-photo:visible")).toHaveCount(2);
    await expandGuide(guide);
    await expect(rowButton(guide, "fruit")).toBeHidden();
    await expect(rowButton(guide, "leaf")).toBeVisible();
    await waitForGuidePhotos(guide.locator(".tree-guide-body"));
    await rowOf(guide, "fruit").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(rowOf(guide, "fruit")).toBeInViewport();
    await expect(rowOf(guide, "fruit")).toContainText(FRUIT_TEXT);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-fruit-photo-unavailable.png", { fullPage: false });
  });

  test("snapshot: tree detail, how to identify card, photos unavailable, Sources block with only the Forest notes source", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*.webp", (route) => route.abort("failed"));
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide.locator("> summary .tree-guide-stack")).toBeHidden();
    await expandGuide(guide);
    const sources = guide.locator(".sources-block");
    await expect(sources.getByRole("heading", { name: "Sources" })).toBeVisible();
    await sources.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(sources.getByText(/Forest notes adapted from this source/)).toBeInViewport();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-how-to-identify-credits-only-open.png", { fullPage: false });
  });
});

// The card, its stack photos and its enlarge button are dressed in the app's shared shadow and surface tokens, so a
// palette change carries through to them in either theme.
for (const theme of ["light", "dark"]) {
  test(`the How to identify card casts the app's shared shadows in ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("ff-theme", t), theme);
    await openTree(page, BEECH);
    const guide = page.locator(".tree-detail .tree-guide");
    await expect(guide).toBeVisible();
    const looks = await guide.evaluate((card) => {
      const probe = document.body.appendChild(document.createElement("div"));
      const resolve = (prop, value) => { probe.style.cssText = `${prop}: ${value}`; return getComputedStyle(probe).getPropertyValue(prop); };
      const shared = { shadow: resolve("box-shadow", "var(--tile-hover-shadow)"), surface: resolve("background-color", "var(--surface)") };
      probe.remove();
      return {
        shared,
        card: getComputedStyle(card).boxShadow,
        photo: getComputedStyle(card.querySelector(".tree-guide-stack-photo")).boxShadow,
        enlarge: getComputedStyle(card.querySelector(".tree-guide-enlarge")).backgroundColor,
      };
    });
    expect(looks.card).toBe(looks.shared.shadow);
    expect(looks.photo).toBe(looks.shared.shadow);
    expect(looks.enlarge).toBe(looks.shared.surface);
  });
}
