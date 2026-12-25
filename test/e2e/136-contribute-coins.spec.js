/**
 * The level coins on the public /contribute page: they shimmer, tell you their level and its
 * target, and each one answers with its own moment (assets/home/coin-levels.js).
 */
const { test, expect } = require("@playwright/test");

const LEVELS = [
  ["Seedling", 0, "Everyone starts here"],
  ["Sapling", 25, "25 more than Seedling"],
  ["Woodward", 60, "35 more than Sapling"],
  ["Warden", 120, "60 more than Woodward"],
  ["Verderer", 250, "130 more than Warden"],
  ["Conservator", 500, "250 more than Verderer"],
  ["Master of the Forest", 1000, "500 more than Conservator"],
];
const label = ([name, min]) => `${name}, ${min} coins`;

const fan = (page) => page.getByRole("group", { name: "Level coins" });
const ranks = (page) => page.getByRole("region", { name: "Coins and ranks" });
const card = (page, name) => ranks(page).locator(".rank-card").filter({ has: page.getByRole("heading", { name, exact: true }) });
const said = (page) => page.locator(".page-hero").getByRole("status");
const effects = (page) => page.locator(".coin-fx > *");

// Jump every finite animation to its end, so a long effect is over without waiting for it.
const finishEffects = (page) => page.evaluate(() => {
  for (const animation of document.getAnimations()) {
    if (animation.effect.getTiming().iterations !== Infinity) animation.finish();
  }
});

test.describe("contribute level coins", () => {
  test("every coin, in the fan and on its card, names its level and the coins it needs", async ({ page }) => {
    await page.goto("/contribute");
    await expect(said(page)).toHaveText("Seven coins, seven levels.");
    for (const level of LEVELS) {
      await fan(page).getByRole("button", { name: label(level) }).click();
      await expect(said(page).locator("b")).toHaveText(level[0]);
      await expect(said(page)).toContainText(`${level[1]} coins · ${level[2]}`);
      const own = card(page, level[0]);
      await expect(own).toHaveClass(/is-picked/);
      await expect(own.getByText(level[2])).toBeVisible();
      await expect(ranks(page).locator(".rank-card.is-picked")).toHaveCount(1);
    }
    for (const level of LEVELS) {
      const button = card(page, level[0]).getByRole("button", { name: label(level) });
      const box = await button.boundingBox();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(said(page).locator("b")).toHaveText(level[0]);
      await expect(card(page, level[0]).getByText(level[2])).toBeVisible();
    }
  });

  test("a coin reached by the keyboard shows a focus ring and answers to Space", async ({ page }) => {
    await page.goto("/contribute");
    await page.getByRole("link", { name: "See the discrepancy report" }).first().focus();
    await page.keyboard.press("Tab");
    const first = fan(page).getByRole("button", { name: label(LEVELS[0]) });
    await expect(first).toBeFocused();
    await expect(first).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(said(page).locator("b")).toHaveText("Sapling");
  });

  test("coins shimmer, and each plays its own moment that takes no taps and tidies itself away", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/contribute");
    const shimmering = () => page.evaluate(() => document.getAnimations()
      .filter((a) => a.animationName === "coin-gleam").length);
    await expect.poll(shimmering).toBe(14);
    const seen = new Set();
    for (const level of LEVELS) {
      const button = fan(page).getByRole("button", { name: label(level) });
      await button.click();
      await expect.poll(() => effects(page).count()).toBeGreaterThan(0);
      seen.add(await effects(page).evaluateAll((nodes) => nodes.map((n) => n.getAttribute("style") + n.innerHTML).join("|")));
      await expect(page.locator(".coin-fx")).toHaveCSS("pointer-events", "none");
      await finishEffects(page);
      await expect(effects(page)).toHaveCount(0);
      await page.reload(); // each moment holds off the next tap for a second or so
    }
    expect(seen.size).toBe(LEVELS.length);
  });

  test("tapping again and again never piles the effects up", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.clock.install();
    await page.goto("/contribute");
    const sapling = fan(page).getByRole("button", { name: label(LEVELS[1]) });
    // Click and count in one go, so no effect can finish in between.
    const tap = (times) => sapling.evaluate((button, n) => {
      for (let i = 0; i < n; i++) button.click();
      return document.querySelectorAll(".coin-fx > *").length;
    }, times);
    const one = await tap(1);
    expect(one).toBeGreaterThan(0);
    expect(await tap(3)).toBe(one);
    await page.clock.fastForward(1000);
    expect(await tap(1)).toBe(one);
  });

  test("with reduced motion the level is still told, with no shimmer or effects", async ({ page }) => {
    await page.goto("/contribute");
    await fan(page).getByRole("button", { name: label(LEVELS[6]) }).click();
    await expect(said(page)).toContainText("1000 coins");
    await expect(effects(page)).toHaveCount(0);
    for (const shine of await page.locator(".coin-gleam, .coin-twinkle").all()) await expect(shine).toBeHidden();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });

  test("reading a coin's level does not push the page down on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/contribute");
    await page.evaluate(() => document.fonts.ready);
    const top = async () => (await page.getByRole("heading", { name: "The short version" }).boundingBox()).y;
    const before = await top();
    for (const level of LEVELS) {
      await fan(page).getByRole("button", { name: label(level) }).click();
      await expect(said(page).locator("b")).toHaveText(level[0]);
      expect(await top()).toBe(before);
    }
  });

  test("a narrow phone never scrolls sideways, mid-effect included", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/contribute");
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await fan(page).getByRole("button", { name: label(LEVELS[1]) }).click();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.reload();
    await card(page, "Master of the Forest").getByRole("button").click();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });

  test("the script arriving moves nothing on the page", async ({ page }) => {
    const places = async () => ({
      short: (await page.getByRole("heading", { name: "The short version" }).boundingBox()).y,
      badges: (await page.getByRole("heading", { name: "Badges" }).boundingBox()).y,
    });
    await page.route("**/coin-levels.js", (route) => route.abort());
    await page.goto("/contribute");
    await page.evaluate(() => document.fonts.ready);
    const before = await places();
    await page.unroute("**/coin-levels.js");
    await page.reload();
    await expect(fan(page).getByRole("button")).toHaveCount(7);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(places).toEqual(before);
  });

  test("on a mid-width screen the fan coins overlap and do not move when the script arrives", async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    const coins = () => page.locator(".coin-fan img").evaluateAll((all) => all.map((img) => {
      const box = img.getBoundingClientRect();
      return { x: Math.round(box.x), y: Math.round(box.y) };
    }));
    await page.route("**/coin-levels.js", (route) => route.abort());
    await page.goto("/contribute");
    await page.evaluate(() => document.fonts.ready);
    const before = await coins();
    await page.unroute("**/coin-levels.js");
    await page.reload();
    await expect(fan(page).getByRole("button")).toHaveCount(7);
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(coins).toEqual(before);
    const [first, second] = await Promise.all([0, 1].map((i) => fan(page).getByRole("button").nth(i).boundingBox()));
    expect(second.x).toBeLessThan(first.x + first.width);
  });

  test("a card's step line never covers its coin target at any width", async ({ page }) => {
    await page.goto("/contribute");
    await expect(fan(page).getByRole("button")).toHaveCount(7);
    for (const width of [320, 640, 700, 750, 760, 800, 840, 900, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      for (const level of LEVELS) {
        await fan(page).getByRole("button", { name: label(level) }).click();
        const own = card(page, level[0]);
        const points = await own.getByText(`${level[1]} coins`, { exact: true }).boundingBox();
        const step = await own.getByText(level[2]).boundingBox();
        expect(step.y, `${level[0]} at ${width}px`).toBeGreaterThanOrEqual(points.y + points.height);
      }
    }
  });

  test("snapshot: contribute, coin selected", async ({ page }) => {
    await page.goto("/contribute");
    await fan(page).getByRole("button", { name: label(LEVELS[2]) }).click();
    await expect(said(page).locator("b")).toHaveText("Woodward");
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.locator(".coin-fan img").evaluateAll((all) => all.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(page).toHaveScreenshot("contribute-coin-selected.png");
  });

  test("snapshot: contribute, rank card picked", async ({ page }) => {
    await page.goto("/contribute");
    await fan(page).getByRole("button", { name: label(LEVELS[2]) }).click();
    await expect(said(page).locator("b")).toHaveText("Woodward");
    const own = card(page, LEVELS[2][0]);
    await own.scrollIntoViewIfNeeded();
    await expect(own).toHaveClass(/is-picked/);
    await expect(own.locator(".rank-step")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.locator(".coin-fan img").evaluateAll((all) => all.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(page).toHaveScreenshot("contribute-rank-card-picked.png");
  });
});

test.describe("contribute level coins without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("shows the coins as plain pictures with the targets as text", async ({ page }) => {
    await page.goto("/contribute");
    await expect(page.locator(".coin-fan img")).toHaveCount(7);
    await expect(page.locator("main button")).toHaveCount(0);
    await expect(page.getByText("Seven coins, seven levels.")).toBeHidden();
    await expect(ranks(page).getByText("60 coins")).toBeVisible();
  });
});
