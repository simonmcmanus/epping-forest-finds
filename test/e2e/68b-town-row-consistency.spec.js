/**
 * The shared Town row (js/towns.js townRowMarkup) looks the same on the Places list and under "Located in" on a place.
 * spec/spec-data-rendering.md "Town sheet and Walks", design system "Town row".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");
const { openPlacesList } = require("./helpers");

async function open(page, urlPath, theme) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((value) => localStorage.setItem("ff-theme", value), theme);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

function readRow(page) {
  return page.locator(".town-row").first().evaluate((row) => {
    const cs = (el) => getComputedStyle(el);
    const icon = row.querySelector(".nearest-icon");
    const img = icon.querySelector("img, svg, .app-icon");
    const ic = cs(icon);
    const box = img.getBoundingClientRect();
    return {
      padding: cs(row).padding,
      columnGap: cs(row).columnGap,
      slotWidth: ic.width,
      slotHeight: ic.height,
      backgroundColor: ic.backgroundColor,
      backgroundImage: ic.backgroundImage,
      borderRadius: ic.borderRadius,
      imgSize: `${Math.round(box.width)}x${Math.round(box.height)}`,
    };
  });
}

for (const theme of ["light", "dark"]) {
  test(`the Town row looks the same on the Places list and under Located in (${theme})`, async ({ page }) => {
    await open(page, "/places/", theme);
    await openPlacesList(page);
    await expect(page.locator(".town-row").first()).toBeVisible();
    const list = await readRow(page);
    expect(await page.evaluate(() => document.documentElement.dataset.theme || "light")).toBe(theme);

    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
    await expect(page.locator(".place-detail").getByRole("heading", { name: "Located in" })).toBeVisible();
    await expect(page.locator(".place-detail .town-row").first()).toBeVisible();
    const place = await readRow(page);

    expect(place).toEqual(list);
    // The crest slot paints no solid colour of its own: it matches the row's own text block, which has none.
    const textBlockBackground = await page.evaluate(() => getComputedStyle(document.querySelector(".place-detail .town-row .nearest-content")).backgroundColor);
    expect(list.backgroundColor).toBe(textBlockBackground);
  });
}

// Town badge tilt: at rest it sits tilted; hover/focus eases it upright instead of snapping.
const badgeAngle = (img) => img.evaluate((el) => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  return Math.atan2(m.b, m.a) * 180 / Math.PI;
});
const runningTransformTransitions = (img) => img.evaluate((el) => el.getAnimations().filter((a) => a instanceof CSSTransition && a.transitionProperty === "transform" && a.playState === "running").length);

// Arm before moving the mouse: a short transition can start and finish between two separate test steps, but its event cannot be missed.
const armTransformTransition = (img) => img.evaluate((el) => {
  el.transformTransitionRan = false;
  el.addEventListener("transitionrun", function onRun(event) {
    if (event.target !== el || event.propertyName !== "transform") return;
    el.transformTransitionRan = true;
    el.removeEventListener("transitionrun", onRun);
  });
});
const transformTransitionRan = (img) => img.evaluate((el) => el.transformTransitionRan);
// Seconds. A transition can "run" yet be too brief to see (1ms), so the duration is checked too.
const transformDuration = (img) => img.evaluate((el) => {
  const style = getComputedStyle(el);
  const properties = style.transitionProperty.split(", ");
  const durations = style.transitionDuration.split(", ");
  const index = properties.findIndex((property) => property === "transform" || property === "all");
  return index < 0 ? 0 : parseFloat(durations[index % durations.length]);
});

test.describe("town badge tilt animation", () => {
  test("hovering a town row eases its badge upright and leaving eases it back to its tilt", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/places/");
    await openPlacesList(page);
    const row = page.locator(".nearest-list .town-row").first();
    const img = row.locator(".nearest-icon .app-icon");
    await expect(img).toBeVisible();
    const rest = await badgeAngle(img);
    expect(Math.abs(rest), "badge is tilted at rest").toBeGreaterThan(0.5);

    expect(await transformDuration(img), "return to tilt is long enough to see").toBeGreaterThanOrEqual(0.05);

    await armTransformTransition(img);
    await row.hover();
    await expect.poll(() => row.evaluate((el) => el.matches(":hover")), { message: "pointer is over the row" }).toBe(true);
    expect(await transformDuration(img), "easing upright is long enough to see").toBeGreaterThanOrEqual(0.05);
    await expect.poll(() => transformTransitionRan(img), { message: "badge animates upright instead of snapping" }).toBe(true);
    await expect.poll(() => badgeAngle(img).then(Math.abs)).toBeLessThan(0.01);

    await armTransformTransition(img);
    await page.mouse.move(0, 0);
    await expect.poll(() => row.evaluate((el) => el.matches(":hover")), { message: "pointer has left the row" }).toBe(false);
    await expect.poll(() => transformTransitionRan(img), { message: "badge animates back to its tilt" }).toBe(true);
    await expect.poll(() => badgeAngle(img)).toBeCloseTo(rest, 1);
  });

  test("with reduced motion the badge goes upright on hover with no animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/");
    await openPlacesList(page);
    const row = page.locator(".nearest-list .town-row").first();
    const img = row.locator(".nearest-icon .app-icon");
    await expect(img).toBeVisible();
    await row.hover();
    expect(await runningTransformTransitions(img)).toBe(0);
    expect(Math.abs(await badgeAngle(img))).toBeLessThan(0.01);
  });
});
