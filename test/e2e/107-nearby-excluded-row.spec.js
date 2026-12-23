/**
 * The foot of the Nearby list says how many in-radius results the category filters left out and offers
 * "Show everything" (spec/spec-data-rendering.md, "Nearby list: the excluded line").
 */
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw, useSourcePlaces } = require("./helpers");

test.use({ geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

const EXCLUDED = "#inspectorBody .nearest-excluded";

// Trees alone is a narrower set than Everything, so the default High Beach area has plenty it leaves out.
async function narrowToTrees(page) {
  await page.evaluate(() => setOverviewFilters(["trees"]));
  await waitForUiToSettle(page);
}

test.describe("Nearby excluded-results line", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
  });

  test("a narrowed list ends with the count and a Show everything button that restores the full list at the top", async ({ page }) => {
    await narrowToTrees(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    await expect(line).toContainText(/Excluded [\d,]+ results? that didn't match your filters\./);
    const button = line.getByRole("button", { name: /^Show everything, including [\d,]+ excluded results?$/ });
    await expect(button).toBeVisible();
    await expect(button.locator("svg[aria-hidden='true']")).toBeVisible();
    expect((await button.innerText()).trim()).toBe("Show everything");
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.locator("#inspectorBody .nearest-list > li:last-child").evaluate((li) => li.classList.contains("nearest-excluded"))).toBe(true);
    const before = await page.locator("#inspectorBody .nearest-list > li:not(.nearest-excluded)").count();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(line).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
    expect(await page.locator("#inspectorBody .nearest-list > li").count()).toBeGreaterThanOrEqual(before);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest("#inspectorBody .nearest-list > li")))).toBe(true);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("Show everything tapped with focus elsewhere resets the filters and leaves focus where it was", async ({ page }) => {
    await narrowToTrees(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    // A pointer tap that never focused the button: focus rests on the document body.
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await line.getByRole("button", { name: /^Show everything/ }).dispatchEvent("click");
    await expect(line).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
    // The deferred focus move (a timer) must not fire for a tap that had no focus on the button.
    await page.evaluate(() => new Promise((r) => setTimeout(() => setTimeout(r, 0), 0)));
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test("Show everything keyboard-activated while the first row is removed before the deferred focus does not focus a detached row", async ({ page }) => {
    await narrowToTrees(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const result = await page.evaluate(async () => {
      const detachedFocus = [];
      const nativeFocus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (...args) {
        if (!this.isConnected) detachedFocus.push(this.outerHTML.slice(0, 60));
        return nativeFocus.apply(this, args);
      };
      const button = document.querySelector("#inspectorBody [data-nearby-show-everything]");
      button.focus();
      button.click();
      // Same tick: the first row of the restored list goes before the deferred focus timer fires.
      const row = document.querySelector("#inspectorBody .nearest-list > li:not(.nearest-more):not([aria-hidden])");
      row.remove();
      await new Promise((r) => setTimeout(() => setTimeout(r, 0), 0));
      HTMLElement.prototype.focus = nativeFocus;
      const active = document.activeElement;
      return {
        detachedFocus,
        activeConnected: Boolean(active && active.isConnected),
        activeIsRemovedRow: Boolean(active && row.contains(active)),
        filtersReset: state.overviewFilters.length === everythingFilterKeys().length,
        scrollTop: document.querySelector(".inspector-scroll").scrollTop,
      };
    });
    expect(pageErrors).toEqual([]);
    expect(result.filtersReset).toBe(true);
    expect(result.scrollTop).toBe(0);
    expect(result.detachedFocus).toEqual([]);
    expect(result.activeConnected).toBe(true);
    expect(result.activeIsRemovedRow).toBe(false);
  });

  test("the excluded line fades out from where it was, without jumping sideways", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await narrowToTrees(page);
    await page.locator(EXCLUDED).scrollIntoViewIfNeeded();
    await expect(page.locator(EXCLUDED)).toBeVisible();
    // Measured the moment the fading copy is added, before it has moved.
    const lefts = await page.evaluate(() => new Promise((resolve) => {
      const before = document.querySelector("#inspectorBody .nearest-excluded").getBoundingClientRect().left;
      new MutationObserver((_, observer) => {
        const fading = document.querySelector("#inspectorBody [aria-hidden='true'].nearest-excluded");
        if (!fading) return;
        observer.disconnect();
        resolve({ before, fading: fading.getBoundingClientRect().left });
      }).observe(document.getElementById("inspectorBody"), { childList: true, subtree: true });
      // A rail pick (railTap) is the refresh that animates.
      setOverviewFilters(everythingFilterKeys(), { railTap: true });
    }));
    expect(Math.abs(lefts.fading - lefts.before)).toBeLessThan(0.5);
  });

  test("no excluded line when every category is on",async ({ page }) => {
    await page.evaluate(() => setOverviewFilters(everythingFilterKeys()));
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(page.locator(EXCLUDED)).toHaveCount(0);
  });

  test("a category landing opened fresh ends with the excluded line, with no tap-and-back needed", async ({ page }) => {
    // /nearby/nature is the Nature survey: the first render of the list, straight after load.
    await setup(page, "/nearby/nature");
    await waitForUiToSettle(page);
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    await expect(line).toContainText(/Excluded [\d,]+ results? that didn't match your filters\./);
    await line.getByRole("button", { name: /^Show everything, including [\d,]+ excluded results?$/ }).click();
    await expect(line).toHaveCount(0);
    expect(await page.evaluate(() => state.overviewFilters.length === everythingFilterKeys().length)).toBe(true);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("the excluded line stays in place and updates its count when more places arrive", async ({ page }) => {
    // One places file is held back until the list, line included, is on screen: it arrives under the reader.
    await useSourcePlaces(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/local-landmarks-food.geojson*", async (route) => { await held; await route.fallback(); });
    // Not setup(): that waits for every places file.
    await page.goto("/nearby/nature");
    const line = page.locator(EXCLUDED);
    await expect(line).toBeVisible();
    const shown = await line.elementHandle();
    const before = await line.innerText();
    release();
    await expect.poll(() => line.innerText()).not.toBe(before);
    // The same line, reworded: not taken out and faded back in.
    expect(await shown.evaluate((li) => li.isConnected && li.innerText)).toBe(await line.innerText());
  });

  test("keyboard focus on Show everything survives places arriving, without moving the list", async ({ page }) => {
    await useSourcePlaces(page);
    let release = () => {};
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/local-landmarks-food.geojson*", async (route) => { await held; await route.fallback(); });
    await page.goto("/nearby/nature");
    const line = page.locator(EXCLUDED);
    const button = line.getByRole("button", { name: /^Show everything, including [\d,]+ excluded results?$/ });
    // The trees land after the line first shows and re-sort the rows above it: measure once they are in, so only the held file arrives.
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/done/);
    await page.waitForFunction(() => !overviewRefreshPending());
    await waitForUiToSettle(page);
    await button.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    const at = async () => Math.round((await button.boundingBox()).y);
    const was = await at();
    const before = await line.innerText();
    release();
    await expect.poll(() => line.innerText()).not.toBe(before);
    await expect(button).toBeFocused();
    expect(await button.evaluate((el) => el.matches(":focus-visible")), "the keyboard ring stays").toBe(true);
    expect(Math.abs(await at() - was), "the button does not move on screen").toBeLessThanOrEqual(1);
  });

  test("a location refresh after Show everything leaves the restored list at its top", async ({ page, context }) => {
    await setup(page, "/nearby/nature");
    await waitForUiToSettle(page);
    const line = page.locator(EXCLUDED);
    await line.getByRole("button", { name: /^Show everything/ }).click();
    await expect(line).toHaveCount(0);
    const scrollTop = () => page.locator(".inspector-scroll").evaluate((el) => el.scrollTop);
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest("#inspectorBody .nearest-list > li")))).toBe(true);
    await waitForUiToSettle(page);
    // The reader has not scrolled; walking on redraws the rows under a list that is still at its top.
    await page.locator(".inspector-scroll").evaluate((el) => { el.scrollTop = 0; });
    const list = page.locator("#inspectorBody .nearest-list");
    const before = await list.innerText();
    await context.setGeolocation({ latitude: 51.6412, longitude: 0.0485, accuracy: 10 });
    await expect.poll(() => list.innerText()).not.toBe(before);
    await waitForUiToSettle(page);
    expect(await scrollTop()).toBe(0);
  });

  test("a category landing's stated excluded count is what Show everything reveals inside the walk", async ({ page }) => {
    await setup(page, "/nearby/nature");
    await waitForUiToSettle(page);
    const line = page.locator(EXCLUDED);
    await expect(line).toHaveCount(1);
    const stated = Number((await line.innerText()).match(/Excluded ([\d,]+) result/)[1].replace(/,/g, ""));
    expect(stated).toBeGreaterThan(0);
    // The walk's own total (the list's in-radius count, rows beyond the walk excluded) before and after the tap.
    const walkTotal = () => page.evaluate(() => {
      const origin = stableNearbyOrigin();
      return everythingInRadiusCount(origin.latitude, origin.longitude, walkingDistanceToMetres(state.walkingDistanceMinutes), state.overviewFilters);
    });
    const before = await walkTotal();
    await line.getByRole("button", { name: /^Show everything/ }).click();
    await expect(line).toHaveCount(0);
    await waitForUiToSettle(page);
    const after = await walkTotal();
    expect(after - before).toBe(stated);
  });

  test("a category landing keeps the excluded line, with the same count, after opening a place and pressing Back", async ({ page }) => {
    await setup(page, "/nearby/nature");
    await waitForUiToSettle(page);
    await expect(page.locator(EXCLUDED)).toHaveCount(1);
    const before = await page.locator(EXCLUDED).innerText();
    await page.locator("#inspectorBody .nearest-list .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(false);
    await waitForUiToSettle(page);
    await expect(page.locator(EXCLUDED)).toHaveCount(1);
    expect(await page.locator(EXCLUDED).innerText()).toBe(before);
  });

  test("snapshot: nearby list foot, excluded results line", async ({ page }) => {
    await narrowToTrees(page);
    await page.locator(EXCLUDED).scrollIntoViewIfNeeded();
    await expect(page.locator(EXCLUDED)).toContainText("Excluded");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-excluded-results.png");
  });
});

test.describe("Nearby excluded-results line on a town category list", () => {
  test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

  test("Cafes in Loughton ends with the excluded line, and its count is what Show everything adds", async ({ page }) => {
    await setup(page, "/places/loughton/cafes/");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    const line = page.locator(EXCLUDED);
    await line.scrollIntoViewIfNeeded();
    await expect(line).toBeVisible();
    await expect(line).toContainText(/Excluded [\d,]+ results? that didn't match your filters\./);
    // The foot of the list: after the rows (and any "Show more" row).
    expect(await page.locator("#inspectorBody .nearest-list > li:last-child").evaluate((li) => li.classList.contains("nearest-excluded"))).toBe(true);
    const stated = Number((await line.innerText()).match(/Excluded ([\d,]+) result/)[1].replace(/,/g, ""));
    expect(stated).toBeGreaterThan(0);
    // The town's total (every row the list holds, not just the rendered stretch) before and after the tap.
    const townTotal = () => page.evaluate(() => {
      const context = townCategoryScope();
      return townScopeEntries(context, 51.6482, 0.0556).length;
    });
    const before = await townTotal();
    await line.getByRole("button", { name: /^Show everything/ }).click();
    await expect(line).toHaveCount(0);
    await waitForUiToSettle(page);
    expect(await townTotal() - before).toBe(stated);
    expect(await page.locator(".inspector-scroll").evaluate((el) => el.scrollTop)).toBe(0);
  });
});
