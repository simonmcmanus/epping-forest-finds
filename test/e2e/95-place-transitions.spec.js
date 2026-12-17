// @ts-check
// Opening a place, a town or a category page from a list slides it in; Back slides the list in again.
// spec/spec.md "Screen transitions".
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const OPEN = async (page, urlPath) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
};

/** Counts the outgoing-screen ghosts the panel creates from now on: one per slide that runs. */
async function watchSlides(page) {
  await page.evaluate(() => {
    window.__slides = 0;
    window.__rises = [];
    const scroll = document.querySelector(".inspector-scroll");
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => {
      if (!(node instanceof HTMLElement) || !node.classList.contains("inspector-screen-ghost")) return;
      window.__slides += 1;
      const screen = scroll.querySelector(".inspector-screen:not(.inspector-screen-ghost)");
      const frames = screen && screen.getAnimations().map((a) => /** @type {KeyframeEffect} */ (a.effect).getKeyframes().map((f) => String(f.transform)));
      window.__rises.push(frames);
    }))).observe(scroll, { childList: true });
  });
}
/** Which side the latest incoming screen came from: "forward" starts at the right (positive X), "back" at the left. */
const lastDirection = (page) => page.evaluate(() => {
  const frames = window.__rises[window.__rises.length - 1].flat();
  const x = parseFloat(String(frames[0]).replace(/^translate\(\s*/, ""));
  return x > 0 ? "forward" : x < 0 ? "back" : "none";
});
const slides = (page) => page.evaluate(() => window.__slides);
const settled = async (page) => {
  await expect(page.locator(".inspector-screen-ghost")).toHaveCount(0);
  await expect(page.locator(".inspector-screen")).toHaveCount(1);
};

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("opening a town from the Places list slides it in, and Back slides the list in again", async ({ page }) => {
    await OPEN(page, "/nearby");
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Places" }).click();
    await expect(page.locator(".town-row").first()).toBeVisible();
    await waitForUiToSettle(page);
    await watchSlides(page);
    await page.locator(".town-row").first().click();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    expect(await slides(page), "the town slides in").toBe(1);
    // The new screen fades in and rises a little as it arrives.
    const frames = await page.evaluate(() => window.__rises[0]);
    const space2 = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.width = "var(--space-2)";
      document.body.appendChild(probe);
      const width = getComputedStyle(probe).width;
      probe.remove();
      return width;
    });
    expect(frames.flat().some((transform) => transform.endsWith(`, ${space2})`))).toBe(true);
    expect(await lastDirection(page), "opening slides in from the right").toBe("forward");
    await settled(page);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => slides(page)).toBe(2);
    expect(await lastDirection(page), "Back slides in from the left").toBe("back");
    await settled(page);
  });

  test("a place's town row opens the town with a slide, and one Back returns to the place", async ({ page }) => {
    await OPEN(page, "/nearby");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))));
    await expect(page.locator(".place-detail .town-row").first()).toBeVisible();
    await waitForUiToSettle(page);
    await watchSlides(page);
    await page.locator(".place-detail .town-row").first().click();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    expect(await slides(page)).toBe(1);
    await settled(page);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page).toHaveURL(/\/find\/carpenters-arms\/?$/);
    expect(await slides(page), "Back slides the place in").toBe(2);
    expect(await lastDirection(page), "a place reached by Back slides in from the left").toBe("back");
    await settled(page);
  });

  test("a place's town row uses one direct camera ease without a cinematic zoom-out arc", async ({ page }) => {
    await OPEN(page, "/nearby");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))));
    await expect(page.locator(".place-detail .town-row").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__townCameraScales = [];
      const sample = () => {
        window.__townCameraScales.push(state.viewport.scale);
        window.__townCameraFrame = requestAnimationFrame(sample);
      };
      sample();
    });
    await page.locator(".place-detail .town-row").first().click();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && state.viewportAnimationFrame == null)).toBe(true);
    const scales = await page.evaluate(() => {
      cancelAnimationFrame(window.__townCameraFrame);
      return window.__townCameraScales;
    });
    const start = scales[0];
    const end = scales[scales.length - 1];
    const dip = 1 - Math.min(...scales) / Math.min(start, end);
    expect(dip, "opening the town should not pull the camera past either endpoint").toBeLessThan(0.01);
  });

  test("a neighbouring town slides in, and one Back returns to the town it was opened from", async ({ page }) => {
    await OPEN(page, "/places/loughton/");
    await watchSlides(page);
    await page.locator(".town-neighbour").first().click();
    await expect(page).toHaveURL(/\/places\/buckhurst-hill\/$/);
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    expect(await slides(page)).toBe(1);
    await settled(page);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    expect(await slides(page)).toBe(2);
    await settled(page);
  });

  test("a place opened from a category list slides in, and Back slides the list in", async ({ page }) => {
    await OPEN(page, "/places/loughton/pubs/");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await watchSlides(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect(page.locator(".place-detail")).toBeVisible();
    expect(await slides(page)).toBe(1);
    expect(await lastDirection(page)).toBe("forward");
    await settled(page);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBack").click();
    await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
    expect(await slides(page)).toBe(2);
    expect(await lastDirection(page)).toBe("back");
    expect(await lastDirection(page)).toBe("back");
    await settled(page);
  });

  test("a /find landing's place does not slide at boot, but slides when reopened later", async ({ page }) => {
    await OPEN(page, "/find/carpenters-arms/");
    await expect(page.locator(".place-detail")).toBeVisible();
    await watchSlides(page);
    await page.evaluate(() => goToInitialView());
    await expect(page.locator(".place-detail")).toHaveCount(0);
    await waitForUiToSettle(page);
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))));
    await expect(page.locator(".place-detail")).toBeVisible();
    await settled(page);
    expect(await slides(page), "reopening the landing place slides in").toBeGreaterThanOrEqual(1);
    expect(await lastDirection(page)).toBe("forward");
  });

  test("a town tab change moves only the content, not the whole panel", async ({ page }) => {
    await OPEN(page, "/places/loughton/");
    await watchSlides(page);
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/walks\/$/);
    expect(await slides(page)).toBe(0);
  });

  test("tapping Back right after opening a town settles on the list with nothing left sliding", async ({ page }) => {
    await OPEN(page, "/nearby");
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Places" }).click();
    await expect(page.locator(".town-row").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.locator(".town-row").first().click();
    await page.locator("#inspectorBack").click();
    await settled(page);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .town-about")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });
});

test.describe("with reduced motion", () => {
  test("a town opens and closes with no slide", async ({ page }) => {
    await OPEN(page, "/nearby");
    await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Places" }).click();
    await expect(page.locator(".town-row").first()).toBeVisible();
    await waitForUiToSettle(page);
    await watchSlides(page);
    await page.locator(".town-row").first().click();
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
    await page.locator("#inspectorBack").click();
    await expect(page.locator("#inspectorBody .town-about")).toHaveCount(0);
    expect(await slides(page)).toBe(0);
    await settled(page);
  });
});
