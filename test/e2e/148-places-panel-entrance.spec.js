// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi } = require("./helpers");

// The Places panel settling in on a page load (js/entrance.js; spec/spec-data-rendering.md, "Places panel entrance").

const CARD = "#inspectorBody [data-forest-panel] .nearest-list > li";
const TILE = "#inspectorBody .town-about .town-stats-list > li";

// Notes every entrance animation as it is made: what it is on, the properties it moves and its delay.
async function record(page, slowTokens = []) {
  await page.addInitScript((css) => {
    if (css) {
      const style = document.createElement("style");
      style.textContent = css;
      new MutationObserver((_, observer) => {
        if (document.head) { document.head.prepend(style); observer.disconnect(); }
      }).observe(document, { childList: true, subtree: true });
    }
    window.__entrance = [];
    const real = Element.prototype.animate;
    const ids = new WeakMap();
    let nextId = 0;
    Element.prototype.animate = function animate(frames, options) {
      if (options && options.id === "entrance") {
        const scheduled = performance.now() + options.delay;
        if (!ids.has(this)) ids.set(this, ++nextId);
        window.__entrance.push({
          nodeId: ids.get(this),
          target: this.id || (this.closest("[data-forest-panel]") ? "card" : this.closest(".town-about") ? "about" : this.closest(".towns-index") ? "link" : String(this.className)),
          props: [...new Set([].concat(frames).flatMap((frame) => Object.keys(frame)))].sort(),
          delay: options.delay,
          scheduled,
          end: scheduled + options.duration,
        });
      }
      return real.call(this, frames, options);
    };
  }, slowTokens.length ? `:root{${slowTokens.map((name) => `--motion-${name}:20000ms !important`).join(";")}}` : "");
}
async function open(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto(path);
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded);
}
const played = (page) => page.evaluate(() => window.__entrance);
// Every match is fully drawn, unmoved and has nothing left animating it.
const atRest = (page, selector) => page.evaluate((query) => {
  const found = [...document.querySelectorAll(query)];
  return found.length > 0 && found.every((el) => {
    const style = getComputedStyle(el);
    return style.opacity === "1" && style.translate === "none" && style.willChange === "auto" && !el.getAnimations().some((a) => a.id === "entrance");
  });
}, selector);
const done = (page) => expect(page.locator("html")).toHaveAttribute("data-entrance", "done");

test.describe("Places panel entrance", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  for (const [path, rows, name] of [["/places/", CARD, "card"], ["/places/loughton/", TILE, "about"]]) {
    test(`${path} settles in once, row after row, and rests in place @desktop`, async ({ page }) => {
      await record(page);
      await open(page, path);
      await done(page);
      const all = await played(page);
      const title = all.find((a) => a.target === "inspectorTitle");
      // On /places/ the cards can take the page's own list's place part-way: either way at most eight rows are dealt.
      const dealt = all.filter((a) => a.target === (name === "card" ? "link" : name));
      expect(title).toBeTruthy();
      expect(dealt.length).toBeGreaterThanOrEqual(6);
      expect(dealt.length).toBeLessThanOrEqual(name === "card" ? 8 : 11);
      for (const animation of all) expect(animation.props).toEqual(["opacity", "translate"]);
      expect(new Set(all.map((a) => a.nodeId)).size).toBe(all.length);
      // Each row starts after the one above it, and everything is over in about half a second.
      const starts = dealt.slice(0, 6).map((a) => a.scheduled);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(new Set(starts).size).toBe(starts.length);
      expect(Math.max(...all.map((a) => a.end)) - Math.min(...all.map((a) => a.scheduled))).toBeLessThan(700);
      expect(await atRest(page, rows)).toBe(true);
      expect(await atRest(page, "#inspectorTitle")).toBe(true);
    });
  }

  test("a parser pause between Places rows keeps the same stagger @desktop", async ({ page }) => {
    await record(page);
    // A delayed blocking script between two server-rendered rows forces distinct
    // mutation scans, as a streamed HTML response can on a busy connection.
    await page.route("**/__entrance-parser-pause.js", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 90));
      await route.fulfill({ contentType: "application/javascript", body: "// parsing may continue" });
    });
    await page.route("**/places/", async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const afterFourth = '<li><a class="town-link" href="/places/chingford/">';
      expect(html).toContain(afterFourth);
      await route.fulfill({ response, body: html.replace(afterFourth,
        '<script src="/__entrance-parser-pause.js"></script>' + afterFourth) });
    });
    await open(page, "/places/");
    await done(page);
    const all = await played(page);
    const rows = all.filter((a) => a.target === "link");
    expect(rows.length).toBeGreaterThanOrEqual(6);
    expect(rows.length).toBeLessThanOrEqual(8);
    expect(new Set(all.map((a) => a.nodeId)).size).toBe(all.length);
    for (const animation of all) expect(animation.props).toEqual(["opacity", "translate"]);
    // Reproduce the old failure: a later scan uses a shorter relative delay.
    expect(rows[4].delay).toBeLessThan(rows[3].delay);
    const starts = rows.slice(0, 6).map((a) => a.scheduled);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(new Set(starts).size).toBe(starts.length);
    expect(Math.max(...all.map((a) => a.end)) - Math.min(...all.map((a) => a.scheduled))).toBeLessThan(700);
    expect(await atRest(page, CARD)).toBe(true);
    expect(await atRest(page, "#inspectorTitle")).toBe(true);
  });

  test("the cards that replace the page's own list carry on, they do not start over @desktop", async ({ page }) => {
    await record(page, ["slow"]);
    await open(page, "/places/");
    await expect(page.locator(CARD).first()).toBeAttached();
    const all = await played(page);
    const link = all.find((a) => a.target === "link");
    const card = all.find((a) => a.target === "card");
    expect(link).toBeTruthy();
    expect(card.delay).toBeLessThan(0);
  });

  test("a row can be focused and opened while it settles @desktop", async ({ page }) => {
    await record(page, ["slow"]);
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/places/loughton/");
    const tile = page.locator(`${TILE} a`).first();
    await expect(tile).toBeVisible();
    await tile.focus();
    await expect(tile).toBeFocused();
    await tile.click();
    await expect(page).toHaveURL(/\/places\/loughton\/[a-z-]+/);
  });

  test("it is not replayed by a redraw, a visit to a town and back, or Back to the page @desktop", async ({ page }) => {
    await record(page);
    await open(page, "/places/");
    await done(page);
    const count = (await played(page)).length;
    expect(count).toBeGreaterThan(0);
    await page.locator(`${CARD} [data-forest-town]`).first().evaluate((el) => el.click());
    await expect(page).toHaveURL(/\/places\/[a-z-]+\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(page.locator(CARD).first()).toBeAttached();
    await page.evaluate(() => { invalidateOverviewListKey(); selectOverview(false); });
    expect((await played(page)).length).toBe(count);
    expect(await atRest(page, CARD)).toBe(true);

    // Leaving the site and coming Back loads the page again: it is simply there.
    await page.goto("/terms.html");
    await page.goBack();
    await expect(page.locator(CARD).first()).toBeAttached();
    await expect(page.locator("html")).not.toHaveAttribute("data-entrance", /.*/);
    expect(await played(page)).toEqual([]);
  });
});

for (const path of ["/places/", "/places/loughton/"]) {
  test(`with reduced motion nothing moves on ${path} @desktop`, async ({ page }) => {
    await record(page);
    await open(page, path);
    await expect(page.locator("html")).not.toHaveAttribute("data-entrance", /.*/);
    expect(await played(page)).toEqual([]);
  });
}

