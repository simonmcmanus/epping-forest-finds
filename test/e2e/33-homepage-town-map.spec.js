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
// A town row is named by its town first, then its tagline.
const chip = (page, name) => filter(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });
const headTitle = (page) => page.locator("[data-map-title]");
const headSub = (page) => page.locator("[data-map-sub]");
const total = (page) => section(page).locator(".inventory-total");
const cta = (page, key) => section(page).locator(`a[data-cta="${key}"]`);
const bySlug = (slug) => TOWNS.find((town) => town.slug === slug);
const count = (n) => n.toLocaleString("en-GB");
const areas = (page) => page.locator("[data-town-map] svg path.town-map-area");
const taste = (page) => section(page).locator("[data-town-taste]");
const panel = (page) => section(page).locator(".map-app");
const headIcon = (page) => panel(page).locator(".map-app-head img");
const FOREST_SIGN = "assets/home/epping-forest-sign.png";
const row = (page, key) => section(page).locator(`[data-inventory-key="${key}"]`);
const group = (page, key) => section(page).locator(`[data-inventory-group="${key}"]`);
const MAP_HINT = "Tap the town again to open it.";
const MAP_FAILED = "The map could not load.";
const openDetails = (page) => section(page).locator("details.inventory-details").evaluateAll((all) => all.forEach((d) => { d.open = true; }));

async function openMap(page) {
  await page.goto("/");
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
}

const nearMap = (page) => section(page).locator("[data-town-map]").scrollIntoViewIfNeeded();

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
  await expect(filter(page).getByRole("listitem").getByRole("button")).toHaveCount(TOWNS.length + 1);
  await expect(filter(page).locator(".town-row-name")).toHaveText(["Whole forest", ...TOWNS.map((t) => t.name)]);
  await expect(chip(page, "Whole forest")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page).locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(total(page).locator("span")).toHaveText("places and features");
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/");
  await expect(section(page)).toContainText("Choose a town, or explore the categories.");
  // The one link into the invite-only app says it is for invited people; no other gated screen is linked.
  await expect(cta(page, "nearby")).toHaveAttribute("href", "/nearby");
  await expect(cta(page, "nearby")).toHaveText("Already invited? Open the full app");
  await expect(section(page).locator('a[href="/nearby/search"]')).toHaveCount(0);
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
  await expect(taste(page)).toContainText(`${count(town.treeCount)} veteran trees`);
  for (const slug of town.neighbours) await expect(taste(page)).toContainText(bySlug(slug).name);
  await expect(total(page).locator("span")).toHaveText("places and features in Loughton");
  await expect(total(page).locator("strong")).not.toHaveText(forestTotal);
  await expect(section(page).locator('[data-inventory-key="trees"] dd')).toHaveText(count(town.treeCount));
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/loughton/");
  await expect(cta(page, "places")).toHaveText("Open Loughton places in the app");
  await expect(cta(page, "nearby")).toHaveAttribute("href", "/places/loughton/nearby/");
  await expect(cta(page, "nearby")).toHaveText("Nearby");
  await expect(section(page).locator('a[href="/nearby/search"]')).toHaveCount(0);
  await expect(taste(page)).not.toContainText(MAP_HINT);
  await expect(page).toHaveURL(/\/$/);
});

test("the chosen town opens inside the one panel: its badge, name and tagline head it, with its counts and a way into its places", async ({ page }) => {
  await openMap(page);
  await expect(headIcon(page)).toHaveAttribute("src", FOREST_SIGN);
  const town = bySlug("loughton");
  await chip(page, town.name).click();
  await expect(headIcon(page)).toHaveAttribute("src", `assets/home/town-badges/${town.slug}-96.png`);
  await expect.poll(() => headIcon(page).evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  await expect(panel(page).locator("[data-map-title]")).toHaveText(town.name);
  await expect(panel(page).locator("[data-map-sub]")).toHaveText(town.tagline);
  await expect(panel(page).locator('[data-inventory-key="trees"] dd')).toHaveText(count(town.treeCount));
  await expect(panel(page).getByRole("link", { name: "Open Loughton places in the app" })).toHaveAttribute("href", "/places/loughton/");
  await chip(page, "Whole forest").click();
  await expect(headIcon(page)).toHaveAttribute("src", FOREST_SIGN);
  await expect(headIcon(page)).not.toHaveAttribute("srcset", /.*/);
  await expect(panel(page).getByRole("link", { name: "Open all places in the app" })).toHaveAttribute("href", "/places/");
});

test("map, town list and town view are one panel: list on the right on a wide screen, between map and town view on a phone", async ({ page }) => {
  await openMap(page);
  await chip(page, "Loughton").click();
  for (const width of [320, 390, 759, 760, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const box = (locator) => locator.boundingBox();
    const view = await box(panel(page).locator(".map-app-view"));
    const head = await box(panel(page).locator(".map-app-head"));
    const map = await box(panel(page).locator("[data-town-map]"));
    const towns = await box(panel(page).locator("[data-town-filter]"));
    const peek = await box(taste(page));
    const open = await box(cta(page, "places"));
    const counts = await box(panel(page).locator(".map-inventory"));
    // No gap between the header and what it heads.
    expect(Math.abs(view.y - head.y - head.height), `at ${width}px`).toBeLessThanOrEqual(1);
    if (width >= 760) {
      // The list runs the height of the panel down its right side; map and town view share the left.
      expect(Math.abs(towns.y - view.y), `at ${width}px`).toBeLessThanOrEqual(1);
      expect(Math.abs(towns.x + towns.width - view.x - view.width), `at ${width}px`).toBeLessThanOrEqual(1);
      for (const part of [map, peek, open, counts]) expect(part.x + part.width, `left of the list at ${width}px`).toBeLessThanOrEqual(towns.x + 1);
      expect(Math.abs(counts.x + counts.width - towns.x), `counts meet the list at ${width}px`).toBeLessThanOrEqual(1);
      expect(peek.y).toBeGreaterThanOrEqual(map.y + map.height);
    } else {
      expect(towns.y, `at ${width}px`).toBeGreaterThanOrEqual(map.y + map.height);
      expect(peek.y, `at ${width}px`).toBeGreaterThanOrEqual(towns.y + towns.height);
    }
    expect(open.y).toBeGreaterThan(peek.y);
    expect(counts.y).toBeGreaterThan(open.y);
    expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth), `at ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("choosing a town on the map brings its row into view", async ({ page }) => {
  // From 760px the towns are a column down the panel's right; on a phone they are a rail (covered by its own test).
  await page.setViewportSize({ width: 1280, height: 600 });
  await openMap(page);
  await panel(page).locator("[data-town-map]").evaluate((el) => el.scrollIntoView({ block: "start" }));
  // Far enough down the list to start off the screen.
  await expect(chip(page, "High Beach")).not.toBeInViewport();
  const beach = await pointInTown(page, "high-beach");
  await page.mouse.click(beach.x, beach.y);
  await expect(chip(page, "High Beach")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "High Beach")).toBeInViewport({ ratio: 1 });
});

test("in a town, a category links only to that town's own page, and empty categories are hidden", async ({ page }) => {
  await openMap(page);
  await openDetails(page);
  await chip(page, "Loughton").click();
  await expect(row(page, "pubs").getByRole("link")).toHaveAttribute("href", "/places/loughton/pubs/");
  await expect(group(page, "history").locator("h3 a")).toHaveAttribute("href", "/places/loughton/history/");
  // No town page for these: the count is shown, but it is not a link to the whole forest's.
  await expect(row(page, "trees")).toBeVisible();
  await expect(row(page, "trees").getByRole("link")).toHaveCount(0);
  await expect(group(page, "food").locator("h3").getByRole("link")).toHaveCount(0);
  await expect(row(page, "national_rail")).toBeHidden();
  await expect(section(page).locator('.map-inventory a[href^="/nearby/"]')).toHaveCount(0);
  await chip(page, "Woodford").click();
  await expect(group(page, "stories")).toBeHidden();
  await expect(group(page, "history").locator("h3 a")).toHaveAttribute("href", "/places/woodford/history/");
  await chip(page, "Whole forest").click();
  await expect(row(page, "trees").getByRole("link")).toHaveAttribute("href", "/nearby/trees/");
  await expect(row(page, "national_rail").getByRole("link")).toHaveAttribute("href", "/nearby/national-rail/");
  await expect(group(page, "stories").locator("h3 a")).toHaveAttribute("href", "/nearby/stories/");
  await expect(row(page, "medicine")).toBeHidden();
  await chip(page, "Loughton").click();
  await row(page, "pubs").getByRole("link").click();
  await expect(page).toHaveURL(/\/places\/loughton\/pubs\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pubs in Loughton");
});

test("nothing in the map's header is announced until the visitor chooses", async ({ page }) => {
  await page.addInitScript(() => {
    window.__announced = 0;
    document.addEventListener("DOMContentLoaded", () => {
      const live = document.querySelector("[data-map-app] [aria-live]");
      new MutationObserver((records) => { window.__announced += records.length; }).observe(live, { subtree: true, childList: true, characterData: true });
    });
  });
  await openMap(page);
  expect(await page.evaluate(() => window.__announced)).toBe(0);
});

test("the pressed town still stands out in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openMap(page);
  await chip(page, "Epping").click();
  const border = (name) => chip(page, name).evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
  expect(await border("Epping")).toBeGreaterThan(await border("Loughton"));
});

test("each town is a row as in the app's Places list: its painted badge at a slight angle, its name and tagline", async ({ page }) => {
  await openMap(page);
  for (const town of TOWNS) {
    const row = chip(page, town.name);
    await expect(row).toContainText(town.tagline);
    const badge = row.locator("img");
    await badge.scrollIntoViewIfNeeded();
    await expect(badge).toHaveAttribute("src", `assets/home/town-badges/${town.slug}-96.png`);
    await expect.poll(() => badge.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    // The second term of the rotation matrix is the sine of the angle: not zero, and no more than a few degrees.
    const tilt = await badge.evaluate((i) => Math.abs(new DOMMatrix(getComputedStyle(i).transform).b));
    expect(tilt, town.name).toBeGreaterThan(0.02);
    expect(tilt, town.name).toBeLessThan(0.1);
  }
});

test("pointing at or tabbing to a town row straightens its badge", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  const badge = chip(page, "Loughton").locator("img");
  const angle = () => badge.evaluate((i) => Math.abs(new DOMMatrix(getComputedStyle(i).transform).b));
  await chip(page, "Whole forest").focus();
  await page.keyboard.press("Tab");
  await expect(chip(page, "Loughton")).toBeFocused();
  await expect.poll(angle).toBe(0);
});

test("the town rows sit to the right of the map on a wide screen and under it on a phone, each a 44px target (a card in a sideways rail on a phone)", async ({ page }) => {
  await openMap(page);
  for (const width of [320, 390, 759, 760, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const map = await page.locator("[data-town-map]").boundingBox();
    const view = await section(page).locator(".map-app-view").boundingBox();
    const rows = await filter(page).getByRole("button").all();
    const first = await rows[0].boundingBox();
    if (width >= 760) {
      expect(first.x, `beside the map at ${width}px`).toBeGreaterThanOrEqual(map.x + map.width);
      expect(first.y).toBeLessThan(map.y + map.height / 4);
    } else {
      // A sideways rail of cards right under the map, with the next card peeking in.
      expect(first.y, `under the map at ${width}px`).toBeGreaterThanOrEqual(map.y + map.height);
      expect(first.width, `a card at ${width}px`).toBeLessThan(view.width / 2);
      expect(await filter(page).locator(".town-rows").evaluate((el) => el.scrollWidth - el.clientWidth), `scrolls at ${width}px`).toBeGreaterThan(0);
    }
    for (const row of rows) {
      const box = await row.boundingBox();
      expect(box.height, `at ${width}px`).toBeGreaterThanOrEqual(44);
      // Nothing in a row is clipped or spills past it.
      expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth), `at ${width}px`).toBeLessThanOrEqual(0);
    }
    expect((await cta(page, "nearby").boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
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
  await expect(taste(page)).toContainText(MAP_HINT);
  await chip(page, "Loughton").click();
  await expect(taste(page)).not.toContainText(MAP_HINT);
  await page.mouse.click(...Object.values(await pointInTown(page, "epping")));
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
  const label = page.locator('[data-town-map] a[href="/places/epping/"] text');
  const resting = await area.evaluate((el) => getComputedStyle(el).fill);
  const halo = await label.evaluate((el) => getComputedStyle(el).stroke);
  const point = await pointInTown(page, "epping");
  await page.mouse.move(point.x, point.y);
  await expect(area).not.toHaveCSS("fill", resting);
  // The name on the lit area takes a matching halo, so it stays dark on gold in any palette.
  await expect(label).not.toHaveCSS("stroke", halo);
  await page.mouse.move(0, 0);
  await expect(area).toHaveCSS("fill", resting);
  await expect(label).toHaveCSS("stroke", halo);
  await page.locator("[data-town-map] text", { hasText: "Epping" }).hover();
  await expect(area).not.toHaveCSS("fill", resting);
  await page.mouse.move(0, 0);
  await expect(area).toHaveCSS("fill", resting);
});

test("the keyboard chooses a town with its row, and the map adds no tab stops", async ({ page }) => {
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
    // Still one panel: the town links lead into the whole-forest summary.
    await expect(cta(page, "places")).toBeVisible();
    await expect(panel(page).locator(".map-inventory")).toBeVisible();
    for (const link of await list(page).getByRole("link").all()) {
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  } finally {
    await context.close();
  }
});

test("when the town data cannot be loaded the chosen town stays, with its peek and links", async ({ page }) => {
  let fail;
  await page.route("**/data/towns.json", (route) => { fail = () => route.fulfill({ status: 500, body: "down" }); });
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  await request;
  const town = bySlug("loughton");
  await chip(page, town.name).click();
  await chip(page, town.name).focus();
  await expect.poll(() => typeof fail).toBe("function");
  await fail();
  await expect(page.locator("[data-town-map]")).toHaveText(MAP_FAILED);
  await expect(chip(page, town.name)).toBeFocused();
  await expect(chip(page, town.name)).toHaveAttribute("aria-pressed", "true");
  await expect(headTitle(page)).toHaveText(town.name);
  await expect(headSub(page)).toHaveText(town.tagline);
  await expect(taste(page)).toContainText(`${count(town.treeCount)} veteran trees`);
  for (const slug of town.neighbours) await expect(taste(page)).toContainText(bySlug(slug).name);
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/loughton/");
  await chip(page, "Epping").click();
  await expect(headTitle(page)).toHaveText("Epping");
  await expect(cta(page, "places")).toHaveAttribute("href", "/places/epping/");
});

test("town data that never arrives gives up on the map after ten seconds, keeping the town filter", async ({ page }) => {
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
  await expect(page.locator("[data-town-map]")).toHaveText(MAP_FAILED);
  await expect(headTitle(page)).toHaveText("Epping");
  await expect(total(page).locator("span")).toHaveText("places and features in Epping");
});

test("each town row shows how many places it holds, and the whole forest shows the forest total", async ({ page }) => {
  await openMap(page);
  const forestTotal = await total(page).locator("strong").textContent();
  await expect(chip(page, "Whole forest")).toContainText(`${forestTotal} places`);
  const counts = require("../../data/towns.json");
  for (const town of counts.towns) {
    const text = await chip(page, town.name).locator(".town-row-count").textContent();
    expect(text, town.name).toMatch(/^[\d,]+ places$/);
  }
  await chip(page, "Loughton").click();
  const loughton = Number((await total(page).locator("strong").textContent()).replace(/,/g, ""));
  await expect(chip(page, "Loughton").locator(".town-row-count")).toHaveText(`${count(loughton)} places`);
});

test("the peek shows icon and count chips that follow the chosen town, leaving out empty categories", async ({ page }) => {
  await openMap(page);
  const chips = taste(page).locator(".town-chip");
  await expect(taste(page)).toContainText("Choose a town to peek inside.");
  await expect(chips.first()).toContainText(await row(page, "trees").locator("dd").textContent());
  await expect(chips.first().locator("img")).toHaveAttribute("src", (await row(page, "trees").locator("img").getAttribute("src")));
  await expect(chips).toHaveCount(6);
  await expect(taste(page).locator("button, a")).toHaveCount(0);
  await chip(page, "Wanstead").click();
  await expect(taste(page)).toContainText("No veteran trees on the register here.");
  // No trees in Wanstead, so no tree chip; every chip shows what the inventory shows.
  await expect(chips.filter({ hasText: "Trees" })).toHaveCount(0);
  await expect(chips.first()).toContainText(await row(page, "pubs").locator("dd").textContent());
  await chip(page, "Whole forest").click();
  await expect(taste(page)).toContainText("Choose a town to peek inside.");
  await expect(chips).toHaveCount(6);
});

test("choosing a town does not move the rows or the links under the peek", async ({ page }) => {
  await openMap(page);
  const top = () => cta(page, "places").evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY));
  const rail = () => chip(page, "Whole forest").evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY));
  const before = { cta: await top(), rail: await rail() };
  for (const name of ["Loughton", "Wanstead", "Epping", "Chingford"]) {
    await chip(page, name).click();
    await expect(headTitle(page)).toHaveText(name);
    expect(await top(), name).toBe(before.cta);
    expect(await rail(), name).toBe(before.rail);
  }
});

test("the inventory's total gets a brief highlight when a town is chosen, and none under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page);
  const strong = total(page).locator("strong");
  await chip(page, "Loughton").click();
  await expect(strong).toHaveCSS("animation-name", "total-updated");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await chip(page, "Epping").click();
  await expect(strong).toHaveCSS("animation-name", "none");
});

test("pointing at or focusing a town row lights that town on the map", async ({ page }) => {
  await openMap(page);
  const area = page.locator('[data-town-map] a[href="/places/epping/"] path');
  const resting = await area.evaluate((el) => getComputedStyle(el).fill);
  await chip(page, "Epping").hover();
  await expect(area).not.toHaveCSS("fill", resting);
  await page.mouse.move(0, 0);
  await expect(area).toHaveCSS("fill", resting);
  await chip(page, "Epping").focus();
  await expect(area).not.toHaveCSS("fill", resting);
  await chip(page, "Epping").blur();
  await expect(area).toHaveCSS("fill", resting);
});

test("on a phone the towns are a sideways rail and a town tapped on the map scrolls into view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const rail = filter(page).locator(".town-rows");
  await expect(rail).toHaveCSS("overflow-x", "auto");
  await expect(rail).toHaveCSS("scroll-snap-type", "x mandatory");
  const view = await rail.boundingBox();
  const inView = (name) => chip(page, name).evaluate((el, box) => {
    const r = el.getBoundingClientRect();
    return r.left >= box.x - 1 && r.right <= box.x + box.width + 1;
  }, view);
  expect(await inView("High Beach")).toBe(false);
  const point = await pointInTown(page, "high-beach");
  await page.mouse.click(point.x, point.y);
  await expect(headTitle(page)).toHaveText("High Beach");
  await expect.poll(() => inView("High Beach")).toBe(true);
  // The page itself never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("the page does not scroll by itself when the town panel first draws", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await expect(filter(page)).toBeVisible();
  await expect(headTitle(page)).toHaveText("Epping Forest Finds");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
  const settled = await page.evaluate(() => window.scrollY);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(settled);
});

test("on a phone a row tap and a map tap move the rail but never the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const rail = filter(page).locator(".town-rows");
  const scrollY = () => page.evaluate(() => window.scrollY);
  const railX = () => rail.evaluate((el) => el.scrollLeft);
  await chip(page, "Epping").scrollIntoViewIfNeeded();
  const point = await pointInTown(page, "high-beach");
  const start = await scrollY();
  await page.mouse.click(point.x, point.y);
  await expect(headTitle(page)).toHaveText("High Beach");
  await expect.poll(railX).toBeGreaterThan(0);
  expect(await scrollY()).toBe(start);
  const rowStart = await scrollY();
  await chip(page, "Epping").click();
  await expect(headTitle(page)).toHaveText("Epping");
  expect(await scrollY()).toBe(rowStart);
});

test("on a wide screen the primary link is the full width of the town view, under the peek", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openMap(page);
  const view = await page.locator(".town-view").boundingBox();
  const primary = await cta(page, "places").boundingBox();
  const inset = 2 * 16; // the town view's side padding
  expect(primary.width).toBeGreaterThanOrEqual(view.width - inset - 1);
  expect(primary.y).toBeGreaterThan((await taste(page).boundingBox()).y);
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

test("snapshot: homepage whats on the map, whole forest with data chips", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  await expect(taste(page).locator(".town-chip")).toHaveCount(6);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => section(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await page.mouse.move(0, 0);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-forest-chips.png");
});

test("snapshot: homepage whats on the map, town picked on the map with chips", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  const point = await pointInTown(page, "high-beach");
  await page.mouse.click(point.x, point.y);
  await expect(headTitle(page)).toHaveText("High Beach");
  await expect(taste(page).locator(".town-chip").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => section(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await expect(chip(page, "High Beach")).toHaveAttribute("aria-pressed", "true");
  // The map has finished zooming when its layer's transform stops changing.
  const layerTransform = () => page.locator(".town-map-layer").getAttribute("style");
  let last;
  await expect.poll(async () => { const now = await layerTransform(); const settled = now === last; last = now; return settled; }).toBe(true);
  await page.mouse.move(0, 0);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-picked-on-map.png");
});

test("the peek keeps its room and the links stay put on a 320px phone, for the whole forest and the busiest town", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openMap(page);
  const links = section(page).locator(".map-app-links");
  const settle = () => page.waitForFunction(() => document.fonts.status === "loaded");
  await settle();
  const measure = async () => ({
    top: (await links.boundingBox()).y + (await page.evaluate(() => scrollY)),
    fits: await taste(page).evaluate((el) => el.scrollHeight <= el.clientHeight),
  });
  const forest = await measure();
  expect(forest.fits, "whole forest peek fits").toBe(true);
  let busiest = { name: "", chips: 0 };
  for (const town of TOWNS) {
    await chip(page, town.name).click();
    await expect(headTitle(page)).toHaveText(town.name);
    const chips = await taste(page).locator(".town-chip").count();
    if (chips > busiest.chips) busiest = { name: town.name, chips };
    const now = await measure();
    expect(now.fits, `${town.name} peek fits`).toBe(true);
    expect(Math.round(now.top), `${town.name} leaves the links where they were`).toBe(Math.round(forest.top));
  }
  expect(busiest.chips).toBeGreaterThan(0);
});

test("clicking a town row does not leave the town lit on the map, but keyboard focus does", async ({ page }) => {
  await openMap(page);
  const area = page.locator('[data-town-map] a[href="/places/epping/"] path');
  await chip(page, "Epping").click();
  await page.mouse.move(0, 0);
  await expect(area).not.toHaveClass(/is-hover/);
  await chip(page, "Loughton").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(chip(page, "Epping")).toBeFocused();
  await expect(area).toHaveClass(/is-hover/);
});

test("snapshot: homepage town map", async ({ page }) => {
  await openMap(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map.png");
});

async function holdTownData(page) {
  // The clock is held so the ten-second give-up cannot race the shot.
  await page.clock.install();
  await page.route("**/data/towns.json", () => {}); // never answers
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  await request;
  await expect(page.locator("[data-town-map]")).toBeVisible();
  await expect(areas(page)).toHaveCount(0);
}

test("snapshot: homepage town map, loading", async ({ page }) => {
  await holdTownData(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-loading.png");
});

test("snapshot: homepage town map, town chosen while loading", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await holdTownData(page);
  await chip(page, "Loughton").click();
  await expect(headTitle(page)).toHaveText("Loughton");
  await expect(taste(page)).toContainText("veteran trees on the register.");
  await expect(areas(page)).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-loading-town-chosen.png");
});

test("snapshot: homepage whats on the map, town with no veteran trees", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  await chip(page, "Wanstead").click();
  await expect(taste(page)).toContainText("No veteran trees on the register here.");
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => section(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await page.mouse.move(0, 0);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-town-without-trees.png");
});

test("snapshot: homepage whats on the map, town panel", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openMap(page);
  // Chosen on the map, so the panel also says a second tap opens the town.
  const point = await pointInTown(page, "epping");
  await page.mouse.click(point.x, point.y);
  await expect(taste(page)).toContainText(MAP_HINT);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => panel(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await page.mouse.move(0, 0);
  await expect(panel(page)).toHaveScreenshot("homepage-whats-on-the-map-town-panel.png");
});

test("snapshot: homepage town map, unavailable", async ({ page }) => {
  await page.route("**/data/towns.json", (route) => route.fulfill({ status: 500, body: "down" }));
  const response = page.waitForResponse("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  expect((await response).status()).toBe(500);
  await expect(page.locator("[data-town-map]")).toHaveText(MAP_FAILED);
  await page.evaluate(() => document.fonts.ready);
  await expect(section(page)).toHaveScreenshot("homepage-town-map-unavailable.png");
});
