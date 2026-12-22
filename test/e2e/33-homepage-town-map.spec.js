/**
 * The homepage's "What's on the map" view: an app-styled teaser that starts on the whole forest, gives a sneak peek of one
 * town when it is chosen (buttons, or the map), and sends anything more into the app. Without JavaScript it is the town
 * links and the category counts.
 */

const { test, expect } = require("@playwright/test");

const TOWNS = require("../../data/towns.json").towns;

const section = (page) => page.locator("section.counts");
const list = (page) => section(page).locator("ul.town-browse");
const filter = (page) => page.getByRole("group", { name: "Filter the map by town" });
const chip = (page, name) => filter(page).getByRole("button", { name, exact: true });
const headTitle = (page) => page.locator("[data-map-title]");
const headSub = (page) => page.locator("[data-map-sub]");
const total = (page) => section(page).locator(".inventory-total");
const cta = (page, key) => section(page).locator(`a[data-cta="${key}"]`);
const bySlug = (slug) => TOWNS.find((town) => town.slug === slug);
const count = (n) => n.toLocaleString("en-GB");
const areas = (page) => page.locator("[data-town-map] svg path.town-map-area");

async function openMap(page) {
  await page.goto("/");
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
}

const nearMap = (page) => section(page).locator(".map-app-view").scrollIntoViewIfNeeded();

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
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
  expect(data).toEqual(["/data/towns.json"]);
});

test("every town on the map can be tapped and names itself", async ({ page }) => {
  await openMap(page);
  for (const town of TOWNS) {
    // A name too wide for its town is hyphenated across two lines.
    const name = new RegExp(town.name.split("").join("-?"));
    await expect(page.locator("[data-town-map] text", { hasText: name })).toHaveCount(1);
    await pointInTown(page, town.slug);
  }
});

// The labels that stray: a name's letters outside its own town, or on top of another name.
async function strayLabels(page) {
  await page.evaluate(() => document.fonts.ready);
  return page.locator("[data-town-map] svg").evaluate((svg) => {
    const problems = [];
    const lines = [];
    for (const text of svg.querySelectorAll("text")) {
      const name = text.textContent;
      const area = svg.querySelector(`a[href="${text.parentNode.getAttribute("href")}"] path`);
      const size = parseFloat(getComputedStyle(text).fontSize);
      let offset = 0;
      for (const line of text.querySelectorAll("tspan")) {
        offset = name.indexOf(line.textContent, offset);
        const start = text.getStartPositionOfChar(offset);
        const end = text.getEndPositionOfChar(offset + line.textContent.length - 1);
        // From the baseline up to the top of a capital; tails of y and g are not counted.
        const box = { name, left: start.x, right: end.x, top: start.y - size * 0.7, bottom: start.y };
        lines.push(box);
        for (let i = 0; i <= 12; i++) {
          for (let j = 0; j <= 4; j++) {
            const point = svg.createSVGPoint();
            point.x = box.left + ((box.right - box.left) * i) / 12;
            point.y = box.top + ((box.bottom - box.top) * j) / 4;
            if (!area.isPointInFill(point) && !problems.includes(`${name} leaves its town`)) problems.push(`${name} leaves its town`);
          }
        }
      }
    }
    for (const a of lines) {
      for (const b of lines) {
        if (a.name < b.name && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          problems.push(`${a.name} overlaps ${b.name}`);
        }
      }
    }
    return problems;
  });
}

test("every town's name sits inside its own town and clear of the others, down to a 320px phone", async ({ page }) => {
  await openMap(page);
  for (const width of [page.viewportSize().width, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await strayLabels(page), `at ${width}px`).toEqual([]);
  }
});

test("the view starts on the whole forest: every town, the forest's totals and no town chosen", async ({ page }) => {
  await openMap(page);
  await expect(headTitle(page)).toHaveText("Epping Forest Finds");
  await expect(headSub(page)).toHaveText("The whole forest and its nine towns");
  await expect(filter(page).getByRole("button")).toHaveText(["Whole forest", ...TOWNS.map((t) => t.name)]);
  await expect(chip(page, "Whole forest")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(total(page).locator("span")).toHaveText("places and features");
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/");
  await expect(cta(page, "nearby")).toHaveAttribute("href", "/nearby");
  await expect(cta(page, "search")).toHaveAttribute("href", "/nearby/search");
  await expect(list(page)).toBeHidden();
});

test("choosing a town gives a sneak peek: its header, trees, neighbours and counts, with links into the app", async ({ page }) => {
  await openMap(page);
  const forestTotal = await total(page).locator("strong").textContent();
  const town = bySlug("loughton");
  await chip(page, town.name).click();
  await expect(chip(page, town.name)).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "Whole forest")).toHaveAttribute("aria-pressed", "false");
  await expect(headTitle(page)).toHaveText(town.name);
  await expect(headSub(page)).toHaveText(town.tagline);
  const taste = section(page).locator("[data-town-taste]");
  await expect(taste).toContainText(`${count(town.treeCount)} veteran trees`);
  for (const slug of town.neighbours) await expect(taste).toContainText(bySlug(slug).name);
  await expect(total(page).locator("span")).toHaveText("places and features in Loughton");
  await expect(total(page).locator("strong")).not.toHaveText(forestTotal);
  await expect(section(page).locator('[data-inventory-key="trees"] dd')).toHaveText(count(town.treeCount));
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/loughton/");
  await expect(cta(page, "places")).toHaveText("Open Loughton in the app");
  await expect(cta(page, "nearby")).toHaveAttribute("href", "/places/loughton/nearby/");
  await expect(cta(page, "search")).toHaveAttribute("href", "/nearby/search");
  await expect(page).toHaveURL(/\/$/);
});

test("the map follows the chosen town, zooming in on it and naming only it", async ({ page }) => {
  await openMap(page);
  const area = page.locator('[data-town-map] a[href="/places/wanstead/"] path');
  const restingWidth = (await area.boundingBox()).width;
  await chip(page, "Wanstead").click();
  await expect.poll(async () => (await area.boundingBox()).width).toBeGreaterThan(restingWidth * 2);
  await expect(page.locator("[data-town-map] text", { hasText: "Wanstead" })).toBeVisible();
  await expect(page.locator("[data-town-map] text", { hasText: "Epping" })).toBeHidden();
});

test("Whole forest puts everything back", async ({ page }) => {
  await openMap(page);
  const forestTotal = await total(page).locator("strong").textContent();
  await chip(page, "Epping").click();
  await chip(page, "Whole forest").click();
  await expect(headTitle(page)).toHaveText("Epping Forest Finds");
  await expect(total(page).locator("strong")).toHaveText(forestTotal);
  await expect(total(page).locator("span")).toHaveText("places and features");
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/");
  await expect(page.locator("[data-town-map] text", { hasText: "Chingford" })).toBeVisible();
});

test("tapping a town on the map chooses it, and the link under it opens that town in the app", async ({ page }) => {
  await openMap(page);
  const point = await pointInTown(page, "epping");
  await page.mouse.click(point.x, point.y);
  await expect(headTitle(page)).toHaveText("Epping");
  await expect(chip(page, "Epping")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/$/);
  await cta(page, "places").click();
  await expect(page).toHaveURL(/\/places\/epping\/$/);
});

test("tapping a town's name chooses it, and tapping the chosen town again opens it", async ({ page }) => {
  await openMap(page);
  const name = page.locator("[data-town-map] text", { hasText: "Chingford" });
  await name.click();
  await expect(headTitle(page)).toHaveText("Chingford");
  await page.locator('[data-town-map] a[href="/places/chingford/"] text').click();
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

test("the keyboard chooses a town with its button, and the map adds no tab stops", async ({ page }) => {
  await openMap(page);
  await chip(page, "Whole forest").focus();
  for (let i = 0; i < TOWNS.length; i++) await page.keyboard.press("Tab");
  await expect(chip(page, TOWNS[TOWNS.length - 1].name)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(headTitle(page)).toHaveText(TOWNS[TOWNS.length - 1].name);
  await page.keyboard.press("Tab");
  await expect(cta(page, "places")).toBeFocused();
  await expect(cta(page, "places")).toHaveCSS("outline-style", "solid");
  await chip(page, "Whole forest").focus();
  await page.keyboard.press("Space");
  await expect(headTitle(page)).toHaveText("Epping Forest Finds");
});

test("without JavaScript the section is the town links and the categories, with no buttons or empty map box", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "What’s on the map" })).toBeVisible();
    await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
    await expect(page.locator("[data-town-map]")).toBeHidden();
    await expect(page.locator("[data-town-map] *")).toHaveCount(0);
    await expect(section(page).getByRole("button")).toHaveCount(0);
    await expect(total(page)).toBeVisible();
    await expect(section(page).locator('[data-inventory-group="food"] summary')).toBeVisible();
  } finally {
    await context.close();
  }
});

test("when the town data cannot be loaded the list stays and the map goes away", async ({ page }) => {
  await page.route("**/data/towns.json", (route) => route.fulfill({ status: 500, body: "down" }));
  const response = page.waitForResponse("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  expect((await response).status()).toBe(500);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
  await expect(section(page).getByRole("button")).toHaveCount(0);
});

test("town data that never arrives removes the map after ten seconds, keeping the list", async ({ page }) => {
  await page.clock.install();
  await page.route("**/data/towns.json", () => {}); // never answers
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  await request;
  await expect(page.locator("[data-town-map]")).toBeVisible();
  await chip(page, "Epping").click();
  await expect(headTitle(page)).toHaveText("Epping");
  await page.clock.runFor(10_000);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
  await expect(headTitle(page)).toHaveText("Epping Forest Finds");
  await expect(total(page).locator("span")).toHaveText("places and features");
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

test("snapshot: homepage whats on the map, town selected", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  await chip(page, "Loughton").click();
  await expect(headTitle(page)).toHaveText("Loughton");
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => section(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await page.mouse.move(0, 0);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-town-selected.png");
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
  await nearMap(page);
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
  await nearMap(page);
  expect((await response).status()).toBe(500);
  await expect(page.locator("[data-town-map]")).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-unavailable.png");
});
