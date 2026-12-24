// @ts-check
// Panel controls that must be readable in dark mode and big enough to tap, and a panel that does not replay or
// cut its slide when the same thing is drawn again. spec/spec-data-rendering.md "Panel polish".
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, FIXTURE_TREE } = require("./helpers");

/** WCAG contrast of an element's text against the first solid background behind it. */
async function contrast(locator) {
  return locator.evaluate((el) => {
    const rgba = (value) => (value.match(/[\d.]+/g) || []).map(Number);
    const luminance = ([r, g, b]) => [r, g, b]
      .map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    let node = el;
    let background = [255, 255, 255];
    while (node) {
      const colour = rgba(getComputedStyle(node).backgroundColor);
      if (colour.length === 3 || colour[3] > 0.5) { background = colour.slice(0, 3); break; }
      node = node.parentElement;
    }
    const [a, b] = [luminance(rgba(getComputedStyle(el).color).slice(0, 3)), luminance(background)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

test.describe("Dark mode text", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await setup(page);
    await waitForUiToSettle(page);
  });

  test("a typed tag number stays readable after leaving the field", async ({ page }) => {
    await page.locator("#inspectorBody [data-action='nearby-missing']").click();
    const input = page.locator(".nearby-missing-tag");
    await input.fill("11383");
    await input.blur();
    await waitForUiToSettle(page);
    expect(await contrast(input)).toBeGreaterThanOrEqual(4.5);
  });

  test("a train that is Due reads clearly", async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById("inspectorBody").innerHTML = '<span class="departure-time due">Due</span>';
    });
    expect(await contrast(page.locator(".departure-time.due"))).toBeGreaterThanOrEqual(4.5);
  });
});

test.describe("Touch targets", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
    await waitForUiToSettle(page);
  });

  test("Search's Clear button is a full-size touch target", async ({ page }) => {
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("oak");
    const clear = page.getByRole("button", { name: "Clear search" });
    await expect(clear).toBeVisible();
    await waitForUiToSettle(page);
    const box = await clear.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test("Community's filter, place status and moved-tree links are full-size touch targets", async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById("inspectorBody").innerHTML = `
        <div class="community-filter"><button class="community-filter-btn">All</button></div>
        <details class="community-place-status"><summary>Reported</summary></details>
        <div class="community-moved-links"><button class="community-link">See the spot</button></div>`;
    });
    for (const selector of [".community-filter-btn", ".community-place-status > summary", ".community-moved-links .community-link"]) {
      const box = await page.locator(selector).boundingBox();
      expect(box.height, selector).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe("Panel slides", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await waitForUiToSettle(page);
    // Long enough that a slide is still under way when the test looks.
    await page.addStyleTag({ content: ":root { --motion-slow: 20000ms; }" });
  });

  test("tapping the open tree's pin again does not slide its page in again", async ({ page }) => {
    const at = await page.evaluate(() => {
      const point = worldToScreen(selectedCompassTarget().point);
      const box = els.overlayCanvas.getBoundingClientRect();
      return { x: box.left + point.x * box.width / state.canvasLogicalWidth, y: box.top + point.y * box.height / state.canvasLogicalHeight };
    });
    await page.evaluate(() => {
      window.__tapped = 0;
      const show = showTreeDetails;
      window.showTreeDetails = (...args) => { window.__tapped += 1; return show(...args); };
    });
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => page.evaluate(() => window.__tapped), "the tap reached the tree's pin").toBe(1);
    expect(await page.locator(".inspector-screen-ghost").count(), "no slide is running").toBe(0);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
  });

  test("a location update while Nearby slides in does not cut the slide short", async ({ page }) => {
    await page.locator("#nearbyToggle").click();
    await expect(page.locator(".inspector-screen-ghost")).toHaveCount(1);
    await page.evaluate(() => selectOverview());
    await expect(page.locator(".inspector-screen-ghost")).toHaveCount(1);
  });
});

// A selected path pulses to be found, then rests: a pulse that never stops redraws the whole map for as long as the
// panel is open.
for (const motion of /** @type {const} */ (["no-preference", "reduce"])) {
  test.describe(`Selected path highlight (${motion === "reduce" ? "reduced motion" : "motion"})`, () => {
    test.use({ contextOptions: { reducedMotion: motion } });

    test(motion === "reduce" ? "does not pulse" : "pulses, then rests without redrawing the map", async ({ page }) => {
      await setup(page);
      await page.waitForFunction(() => state.paths.length > 0);
      await waitForUiToSettle(page);
      // Record when the highlight is painted, in the page.
      await page.evaluate(() => {
        const paint = drawSelectedPathOverlay;
        window.__paints = [];
        window.drawSelectedPathOverlay = (ctx) => { window.__paints.push(performance.now()); paint(ctx); };
        state.selected = { type: "path", item: state.paths[0] };
        requestDraw();
      });
      const paints = () => page.evaluate(() => window.__paints.length);
      if (motion !== "reduce") await expect.poll(paints, "it pulses").toBeGreaterThan(5);
      // At rest: it has been painted, and then not again for a whole second.
      await page.waitForFunction(
        () => window.__paints.length > 0 && performance.now() - window.__paints[window.__paints.length - 1] > 1000,
        null,
        { timeout: 15000 },
      );
      if (motion === "reduce") expect(await paints(), "no run of pulse frames").toBeLessThanOrEqual(5);
    });
  });
}
