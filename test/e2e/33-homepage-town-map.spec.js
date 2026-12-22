/**
 * The homepage town map: a teaser that draws the nine towns and takes a visitor into the app at one.
 * The list beside it stays the keyboard, screen-reader and no-JavaScript route.
 */

const { test, expect } = require("@playwright/test");

const TOWNS = require("../../data/towns.json").towns;

const section = (page) => page.locator("section.town-links");
const areas = (page) => page.locator("[data-town-map] svg path.town-map-area");

async function openMap(page) {
  await page.goto("/");
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  await expect(areas(page)).toHaveCount(TOWNS.length);
}

// A point of the screen where this town's own area is what a tap would hit.
async function pointInTown(page, slug) {
  await page.locator("[data-town-map]").evaluate((el) => el.scrollIntoView({ block: "center" }));
  const point = await page.evaluate((town) => {
    const area = document.querySelector(`[data-town-map] a[href="/places/${town}/"] path`);
    const box = area.getBoundingClientRect();
    for (let i = 1; i < 20; i++) {
      for (let j = 1; j < 20; j++) {
        const x = box.left + (box.width * i) / 20;
        const y = box.top + (box.height * j) / 20;
        if (document.elementFromPoint(x, y) === area) return { x, y };
      }
    }
    return null;
  }, slug);
  expect(point, `${slug} has an area to tap`).not.toBeNull();
  return point;
}

test("the map is not downloaded until the visitor nears it", async ({ page }) => {
  const data = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/data/")) data.push(new URL(request.url()).pathname); });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(data).toEqual([]);
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  await expect(areas(page)).toHaveCount(TOWNS.length);
  expect(data).toEqual(["/data/towns.json"]);
});

test("every town on the map can be tapped and names itself", async ({ page }) => {
  await openMap(page);
  for (const town of TOWNS) {
    await expect(page.locator("[data-town-map] text", { hasText: town.name })).toHaveCount(1);
    await pointInTown(page, town.slug);
  }
});

test("tapping a town on the map opens that town in the app", async ({ page }) => {
  await openMap(page);
  const point = await pointInTown(page, "epping");
  await page.mouse.click(point.x, point.y);
  await expect(page).toHaveURL(/\/places\/epping\/$/);
});

test("tapping a town's name on the map opens that town", async ({ page }) => {
  await openMap(page);
  await page.locator("[data-town-map] text", { hasText: "Chingford" }).click();
  await expect(page).toHaveURL(/\/places\/chingford\/$/);
});

test("pointing at a town or its name highlights that town's area", async ({ page }) => {
  await openMap(page);
  const area = page.locator('[data-town-map] a[href="/places/epping/"] path');
  const resting = await area.evaluate((el) => getComputedStyle(el).fill);
  const point = await pointInTown(page, "epping");
  await page.mouse.move(point.x, point.y);
  await expect(area).not.toHaveCSS("fill", resting);
  await page.mouse.move(0, 0);
  await expect(area).toHaveCSS("fill", resting);
  await page.locator("[data-town-map] text", { hasText: "Epping" }).hover();
  await expect(area).not.toHaveCSS("fill", resting);
  await page.mouse.move(0, 0);
  await expect(area).toHaveCSS("fill", resting);
});

test("the keyboard reaches each town once, through the list, and Enter opens it", async ({ page }) => {
  await openMap(page);
  const links = section(page).locator("ul a");
  await links.first().focus();
  for (let i = 1; i < TOWNS.length; i++) await page.keyboard.press("Tab");
  await expect(links.last()).toBeFocused();
  // Tabbing back past the first town leaves the block without stopping on the map.
  await links.first().focus();
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement.closest("section.town-links"))).toBe(false);
  await expect(section(page).getByRole("link")).toHaveCount(TOWNS.length);
  await links.first().focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/places/${TOWNS[0].slug}/$`));
});

test("without JavaScript the list names all the towns and there is no empty map box", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(section(page).locator("ul a")).toHaveCount(TOWNS.length);
    await expect(page.locator("[data-town-map]")).toBeHidden();
    await expect(page.locator("[data-town-map] *")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("when the town data cannot be loaded the list stays and the map goes away", async ({ page }) => {
  await page.route("**/data/towns.json", (route) => route.fulfill({ status: 500, body: "down" }));
  const response = page.waitForResponse("**/data/towns.json");
  await page.goto("/");
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  expect((await response).status()).toBe(500);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await expect(section(page).locator("ul a")).toHaveCount(TOWNS.length);
});

test("town data that never arrives removes the map after ten seconds, keeping the list", async ({ page }) => {
  await page.clock.install();
  await page.route("**/data/towns.json", () => {}); // never answers
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  await request;
  await expect(page.locator("[data-town-map]")).toBeVisible();
  await page.clock.runFor(10_000);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await expect(section(page).locator("ul a")).toHaveCount(TOWNS.length);
});

test("snapshot: homepage town map, town highlighted", async ({ page }) => {
  await openMap(page);
  await page.evaluate(() => document.fonts.ready);
  const area = page.locator('[data-town-map] a[href="/places/epping/"] path');
  const resting = await area.evaluate((el) => getComputedStyle(el).fill);
  const point = await pointInTown(page, "epping");
  await page.mouse.move(point.x, point.y);
  await expect(area).not.toHaveCSS("fill", resting);
  await expect(page.locator("[data-town-map]")).toHaveScreenshot("homepage-town-map-highlighted.png");
});

test("snapshot: homepage town map", async ({ page }) => {
  await openMap(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map.png");
});

test("snapshot: homepage town map, loading", async ({ page }) => {
  await page.route("**/data/towns.json", () => {}); // never answers
  await page.goto("/");
  const request = page.waitForRequest("**/data/towns.json");
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  await request;
  await expect(page.locator("[data-town-map]")).toBeVisible();
  await expect(areas(page)).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-loading.png");
});

test("snapshot: homepage town map, unavailable", async ({ page }) => {
  await page.route("**/data/towns.json", (route) => route.fulfill({ status: 500, body: "down" }));
  const response = page.waitForResponse("**/data/towns.json");
  await page.goto("/");
  await section(page).locator("ul").scrollIntoViewIfNeeded();
  expect((await response).status()).toBe(500);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-unavailable.png");
});
