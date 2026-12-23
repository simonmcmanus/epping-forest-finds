/**
 * The homepage's "What's on the map": light one of six categories and the map shows its places as gold dots, with a statement
 * beside it that says how many. Rows narrow to a sub-category; a town, a zoom or a pan changes every figure to what is in view.
 * On a phone the page must scroll past the map: gestures switch on with "Explore the map". Without JavaScript the section is
 * the whole inventory with its links and a list of town links.
 */

const { test, expect } = require("@playwright/test");
const { buildInventory } = require("../../scripts/report/map-inventory.js");

const TOWNS = require("../../data/towns.json").towns;

const section = (page) => page.locator("section.counts");
const host = (page) => page.locator("[data-town-map]");
const say = (page) => page.locator("[data-map-summary]");
const town = (page, slug) => page.locator(`.town-label[data-town="${slug}"]`);
const labels = (page) => page.locator(".town-label");
const areas = (page) => page.locator("[data-town-map] svg path.town-map-area");
const where = (page) => page.locator("[data-map-where]");
const total = (page) => page.locator("[data-map-total]");
const figure = (page) => page.locator("[data-lit-figure]");
const kind = (page) => page.locator("[data-lit-kind]");
const cats = (page) => page.locator("[data-lit-group]");
const cat = (page, key) => page.locator(`[data-lit-group="${key}"]`);
const row = (page, key) => page.locator(`[data-lit-key="${key}"]`);
const cta = (page) => page.locator('a[data-cta="app"]');
const list = (page) => section(page).locator("ul.town-browse");
// By keyboard: + and - zoom the focused map.
const zoomKey = async (page, key, times) => { await host(page).focus(); for (let i = 0; i < times; i++) await page.keyboard.press(key); await layerStill(page); };
const zoomIn = (page, times = 1) => zoomKey(page, "+", times);
const zoomOut = (page, times = 1) => zoomKey(page, "-", times);
const zoomButton = (page, way) => page.getByRole("button", { name: `Zoom ${way}` });
const back = (page) => page.getByRole("button", { name: "Whole forest" });
const bySlug = (slug) => TOWNS.find((town) => town.slug === slug);
const count = (n) => n.toLocaleString("en-GB");
const num = (text) => Number(text.replace(/,/g, ""));
const MAP_FAILED = "The map could not load.";
const isPhone = () => test.info().project.name === "mobile";

async function openMap(page, { calm = true } = {}) {
  if (calm) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
  await expect(labels(page)).toHaveCount(TOWNS.length);
  await page.evaluate(() => document.fonts.ready);
}

const nearMap = (page) => host(page).scrollIntoViewIfNeeded();

// Every figure in the box, hidden rows included.
function figures(page) {
  return page.locator(".lit-box").evaluate((el) => {
    const read = (node) => Number(node.textContent.replace(/,/g, ""));
    const out = { lit: read(el.querySelector("[data-lit-figure]")), total: read(el.querySelector("[data-map-total]")), always: read(el.querySelector("[data-inventory-always] > strong")), groups: {}, keys: {} };
    el.querySelectorAll("[data-lit-group]").forEach((g) => { out.groups[g.dataset.litGroup] = read(g.querySelector("strong")); });
    el.querySelectorAll("[data-lit-key]").forEach((r) => { out.keys[r.dataset.litKey] = read(r.querySelector("strong")); });
    return out;
  });
}

// The parts always add up: sub-categories to their group, groups and the always-shown facilities to the total.
async function expectConsistent(page, what) {
  const f = await figures(page);
  const groupOf = Object.fromEntries(buildInventory().groups.map((g) => [g.key, g.subfilters.map((sub) => sub.key)]));
  for (const [group, keys] of Object.entries(groupOf)) {
    expect(keys.reduce((sum, key) => sum + f.keys[key], 0), `${what}: ${group} adds up`).toBe(f.groups[group]);
  }
  return f;
}

// Pull the figures to rest: numbers tween briefly unless the visitor prefers reduced motion.
async function settled(page) {
  let last = "";
  await expect.poll(async () => { const now = JSON.stringify(await figures(page)); const same = now === last; last = now; return same; }).toBe(true);
}

// The current scale of the map, read from the layer's transform.
const scaleOf = (page) => page.locator(".map-layer").evaluate((el) => Number(/scale\(([\d.]+)\)/.exec(el.style.transform)[1]));
const shiftOf = (page) => page.locator(".map-layer").evaluate((el) => /translate\(([^)]+)\)/.exec(el.style.transform)[1]);

// The map layer has stopped moving: its transform is unchanged across two animation frames and nothing is animating.
const layerStill = (page) => expect.poll(() => page.locator(".map-layer").evaluate((el) => new Promise((resolve) => {
  const t0 = el.style.transform;
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.style.transform === t0 && el.getAnimations().length === 0)));
})), { message: "the map layer has stopped moving" }).toBe(true);

// A mouse drag on the map: it starts on a town outline clear of labels and controls, and pulls toward the middle of the map,
// where there is always room to pan (a drag away from the middle can be clamped at the edge of the forest).
async function dragMapWithMouse(page) {
  // Ready first: the host centred in the viewport (the scan reads on-screen points), the figures at rest, and the layer's transform unchanged
  // across animation frames. A scan taken mid-zoom or off-screen finds no free outline, so wait for readiness rather than retrying blindly.
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await settled(page);
  await layerStill(page);
  const scan = () => page.evaluate(() => {
    const host = document.querySelector("[data-town-map]");
    const r = host.getBoundingClientRect();
    const right = r.right - 80;
    const cx = (r.left + right) / 2, cy = (r.top + r.bottom) / 2;
    let best = null;
    for (let y = Math.max(r.top, 0) + 60; y < Math.min(r.bottom, innerHeight) - 60; y += 12) {
      for (let x = r.left + 60; x < right; x += 12) {
        const el = document.elementFromPoint(x, y);
        if (!el || !el.matches("path.town-map-area") || el.closest("button")) continue;
        const d = Math.hypot(x - cx, y - cy);
        if (!best || d > best.d) best = { x, y, d };
      }
    }
    if (!best) return null;
    const dx = Math.sign(cx - best.x) * 60, dy = Math.sign(cy - best.y) * 40;
    return { x: best.x, y: best.y, dx, dy };
  });
  let plan = null;
  await expect.poll(async () => (plan = await scan()) !== null,
    { message: "a free town-area point (outline not under a label or control, inside the visible map) to start the drag from" }).toBe(true);
  const { x, y, dx, dy } = plan;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 3, y + dy / 4, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

// A point of the screen where this town's own outline is what a click would hit.
async function pointInTown(page, slug) {
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const point = await page.evaluate((town) => {
    const area = document.querySelector(`[data-town-map] path.town-map-area[data-town="${town}"]`);
    const box = area.getBoundingClientRect();
    for (let i = 1; i < 30; i++) {
      for (let j = 1; j < 30; j++) {
        const x = box.left + (box.width * i) / 30;
        const y = box.top + (box.height * j) / 30;
        if (document.elementFromPoint(x, y) === area) return { x, y };
      }
    }
    return null;
  }, slug);
  expect(point, `${slug} has an area to click`).not.toBeNull();
  return point;
}

async function expectTown(page, slug) {
  const { name } = bySlug(slug);
  await expect(say(page)).toHaveAttribute("aria-label", `${name}: places on the map`);
  await expect(where(page)).toHaveText(`in ${name}`);
  await expect(town(page, slug)).toHaveAttribute("aria-pressed", "true");
  await expect(back(page)).toBeVisible();
}

async function expectForest(page) {
  await expect(say(page)).toHaveAttribute("aria-label", "Places across the forest");
  await expect(where(page)).toHaveText("across the forest");
  await expect(back(page)).toBeHidden();
}

async function expectView(page) {
  await expect(say(page)).toHaveAttribute("aria-label", "Places in view on the map");
  await expect(where(page)).toHaveText("in view");
  await expect(back(page)).toBeVisible();
}

const townCounts = (page) => page.evaluate(() => JSON.parse(document.getElementById("townCounts").textContent));

// How much gold the dots canvas holds: every painted pixel, and those of the bright (undimmed) dots.
const gold = (page) => page.locator("canvas.map-dots").evaluate((canvas) => {
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  const out = { painted: 0, bright: 0, other: 0 };
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue;
    out.painted++;
    if (data[i + 3] > 200) out.bright++;
    if (!(data[i] > 200 && data[i + 1] > 170 && data[i + 2] < 160)) out.other++;
  }
  return out;
});

test("the map is not downloaded until the visitor nears it", async ({ page }) => {
  const data = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/data/") || path.endsWith("place-grid.json")) data.push(path);
  });
  await page.setViewportSize({ width: 390, height: 500 }); // the map starts well below the first screen
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(data).toEqual([]);
  await nearMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
  expect(data.sort()).toEqual(["/assets/home/place-grid.json", "/data/forest-outline.json", "/data/towns.json"]);
});

test("the map opens on the whole forest with Nature lit, and every figure is the inventory's own", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  await expectForest(page);
  await settled(page);
  const inventory = buildInventory();
  const f = await expectConsistent(page, "forest");
  expect(f.total).toBe(inventory.total);
  expect(f.always).toBe(inventory.alwaysShown.count);
  for (const group of inventory.groups) {
    expect(f.groups[group.key], group.key).toBe(group.count);
    for (const sub of group.subfilters) expect(f.keys[sub.key], sub.key).toBe(sub.count);
  }
  // The six categories and the always-shown facilities make up the total the statement quotes.
  expect(Object.values(f.groups).reduce((a, b) => a + b, 0) + f.always).toBe(f.total);
  await expect(section(page).locator(".counts-intro")).toHaveText("Choose a category to light it up. Pick a town to see just what\u2019s there.");
  await expect(cat(page, "nature")).toHaveAttribute("aria-pressed", "true");
  await expect(cats(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
  await expect(figure(page)).toHaveText(count(f.groups.nature));
  await expect(kind(page)).toHaveText("trees, ponds and streams");
  await expect(say(page)).toContainText(`of ${count(f.total)} places and features across the forest`);
  await expect(page.locator(".lit-box [data-inventory-always]")).toContainText("Gates, benches & other facilities");
  await expect(list(page)).toHaveCount(0);
});

test("lighting a category changes the figure, its words, the rows, the button pressed and the gold on the map", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  const inventory = buildInventory();
  const words = { nature: "trees, ponds and streams", food: "places to eat, drink and shop", transport: "ways to get here", history: "pieces of history", locations: "local places", stories: "stories" };
  const seen = [];
  for (const group of inventory.groups) {
    await cat(page, group.key).click();
    await expect(cat(page, group.key)).toHaveAttribute("aria-pressed", "true");
    await expect(cats(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
    await expect(figure(page)).toHaveText(count(group.count));
    await expect(kind(page)).toHaveText(words[group.key]);
    const there = group.subfilters.filter((sub) => sub.count > 0).map((sub) => `${sub.label}${count(sub.count)}`);
    await expect(page.locator("[data-lit-key]:visible")).toHaveText(there);
    const dots = await gold(page);
    expect(dots.bright, `${group.key} lights the map`).toBeGreaterThan(20);
    expect(dots.other, `${group.key}: every dot is gold`).toBe(0);
    seen.push(dots.painted);
  }
  expect(new Set(seen).size, "each category lights different places").toBe(seen.length);
});

test("the lit button stays solid green with light text while it is pointed at", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "pointer hover");
  await openMap(page);
  const lit = cat(page, "nature");
  const look = () => lit.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  await page.mouse.move(0, 0);
  const before = await look();
  await lit.hover();
  // The hover styles are in, and any transition they started has run its course.
  await lit.evaluate(async (el) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(el.getAnimations().map((a) => a.finished));
  });
  expect(await lit.evaluate((el) => el.matches(":hover"))).toBe(true);
  expect(await look()).toEqual(before);
  // The same green as the map it lights, and not an unlit button's colours.
  expect(before[0]).toBe(await host(page).evaluate((el) => getComputedStyle(el).backgroundColor));
  const unlit = await cat(page, "food").evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(before[0]).not.toBe(unlit[0]);
  expect(before[1]).not.toBe(unlit[1]);
});

test("a sub-category row narrows the figure, words, dots and link to it, and clicking it again widens back", async ({ page }) => {
  await openMap(page);
  const food = buildInventory().groups.find((g) => g.key === "food");
  await cat(page, "food").click();
  const all = await gold(page);
  await row(page, "pubs").click();
  await expect(row(page, "pubs")).toHaveAttribute("aria-pressed", "true");
  await expect(cat(page, "food")).toHaveAttribute("aria-pressed", "true");
  await expect(figure(page)).toHaveText(count(food.subfilters.find((sub) => sub.key === "pubs").count));
  await expect(kind(page)).toHaveText("pubs and bars");
  await expect(cta(page)).toHaveText("See Pubs & bars in the app");
  const pubs = await gold(page);
  expect(pubs.painted).toBeGreaterThan(0);
  expect(pubs.painted).toBeLessThan(all.painted);
  // One narrowing at a time, and the rows all stay on show.
  await row(page, "shops").click();
  await expect(row(page, "pubs")).toHaveAttribute("aria-pressed", "false");
  await expect(kind(page)).toHaveText("shops");
  await expect(page.locator("[data-lit-key]:visible")).toHaveCount(4);
  await row(page, "shops").click();
  await expect(row(page, "shops")).toHaveAttribute("aria-pressed", "false");
  await expect(figure(page)).toHaveText(count(food.count));
  await expect(kind(page)).toHaveText("places to eat, drink and shop");
  expect((await gold(page)).painted).toBe(all.painted);
});

test("a town with none of the narrowed sub-category hides its row and widens back to the category, keeping keyboard focus", async ({ page }) => {
  await openMap(page);
  const { epping } = await townCounts(page);
  expect(epping.keys.national_rail).toBe(0);
  await cat(page, "transport").click();
  await row(page, "national_rail").click();
  await expect(kind(page)).toHaveText("railway stations");
  // Chosen without moving focus off the row, which is about to go.
  await town(page, "epping").dispatchEvent("click");
  await expectTown(page, "epping");
  await expect(row(page, "national_rail")).toBeHidden();
  await expect(cat(page, "transport")).toHaveAttribute("aria-pressed", "true");
  await expect(cat(page, "transport")).toBeFocused();
  await expect(figure(page)).toHaveText(count(epping.groups.transport));
  await expect(kind(page)).toHaveText("ways to get here");
  await back(page).click();
  await expect(row(page, "national_rail")).toBeVisible();
  await expect(row(page, "national_rail")).toHaveAttribute("aria-pressed", "false");
});

test("a narrowed sub-category that is still there stays narrowed when a town is chosen, with the animation running", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  const { epping } = await townCounts(page);
  await cat(page, "transport").click();
  await row(page, "underground").click();
  await town(page, "epping").click();
  await expectTown(page, "epping");
  await layerStill(page);
  await expect(row(page, "underground")).toHaveAttribute("aria-pressed", "true");
  await expect(figure(page)).toHaveText(count(epping.keys.underground));
  await expect(kind(page)).toHaveText("Underground station"); // one of them
});

// No town has an empty category today, so Stories is emptied in the grid that part of the forest is counted from, then lit there.
async function lightNothing(page) {
  await page.route("**/assets/home/place-grid.json", async (route) => {
    const grid = JSON.parse(JSON.stringify(require("../../assets/home/place-grid.json")));
    for (const key of Object.keys(grid.cells)) if (grid.groups[key] === "stories") grid.cells[key] = [];
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(grid) });
  });
  await openMap(page);
  await zoomIn(page, 1);
  await back(page).waitFor();
  await cat(page, "stories").click();
}

test("a category with nothing in view can still be lit: it reads 0 with no dots", async ({ page }) => {
  await lightNothing(page);
  await expect(cat(page, "stories")).toHaveAttribute("aria-pressed", "true");
  await expectView(page);
  await expect(figure(page)).toHaveText("0");
  await expect(kind(page)).toHaveText("stories");
  await expect(page.locator("[data-lit-key]:visible")).toHaveCount(0);
  expect((await gold(page)).painted).toBe(0);
  await cat(page, "food").click();
  expect((await gold(page)).painted).toBeGreaterThan(0);
});

test("the button into the app follows what is lit and where", async ({ page }) => {
  await openMap(page);
  const expectCta = async (words, href) => { await expect(cta(page)).toHaveText(words); await expect(cta(page)).toHaveAttribute("href", href); };
  await expectCta("See Nature in the app", "/nearby/nature/");
  await cat(page, "stories").click();
  await row(page, "film_tv").click();
  await expectCta("See Film & TV in the app", "/nearby/film-tv/");
  await cat(page, "food").click();
  await row(page, "pubs").click();
  await expectCta("See Pubs & bars in the app", "/nearby/pubs/");
  // Part of the forest is still the forest-wide page.
  await zoomIn(page);
  await expectView(page);
  await expectCta("See Pubs & bars in the app", "/nearby/pubs/");
  // A town: its own page for the category where the app has one, else the town.
  await back(page).click();
  await town(page, "loughton").click();
  await expectTown(page, "loughton");
  await expectCta("See Pubs & bars in Loughton", "/places/loughton/pubs/");
  await cat(page, "history").click();
  await expectCta("See History in Loughton", "/places/loughton/history/");
  await cat(page, "nature").click();
  await expectCta("Open Loughton in the app", "/places/loughton/");
  await page.route((url) => url.pathname.startsWith("/places/"), (route) => route.fulfill({ contentType: "text/html", body: "<title>app</title>" }));
  await cta(page).click();
  await expect(page).toHaveURL(/\/places\/loughton\/$/);
});

test("in a chosen town the dots beyond its outline are dimmed", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  await cat(page, "food").click();
  const forest = await gold(page);
  expect(forest.bright).toBeGreaterThan(forest.painted * 0.3);
  await town(page, "loughton").click();
  await expectTown(page, "loughton");
  await settled(page);
  const inTown = await gold(page);
  expect(inTown.bright, "Loughton's own places stay bright").toBeGreaterThan(0);
  expect(inTown.painted - inTown.bright, "its neighbours' places are still there, dimmed").toBeGreaterThan(inTown.bright * 0.2);
});

test("on a wide screen the box keeps one height whatever is lit and wherever the map is, and no line wraps", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "phones stack the statement under the map, so it is as long as its rows");
  for (const width of [960, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await openMap(page);
    const look = async (what) => {
      await settled(page);
      const now = await page.locator(".lit-box").evaluate((el) => {
        const lines = (node) => { const range = document.createRange(); range.selectNodeContents(node); return new Set([...range.getClientRects()].map((r) => Math.round(r.bottom / 8))).size; };
        const shown = (sel) => [...el.querySelectorAll(sel)].filter((n) => n.getClientRects().length);
        return {
          height: el.getBoundingClientRect().height, top: el.getBoundingClientRect().top + scrollY,
          wrapped: shown(".lit-figure, .lit-kind, .lit-key span, .lit-key strong, .lit-cat span, .lit-cat strong").filter((n) => lines(n) > 1).map((n) => n.textContent),
          past: shown(".lit-figure, .lit-kind, .lit-of, .lit-cta").filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent)
        };
      });
      expect(now.wrapped, `${width}px ${what}: nothing wraps`).toEqual([]);
      expect(now.past, `${width}px ${what}: nothing outgrows its column`).toEqual([]);
      return [now.height, now.top];
    };
    const first = await look("nature");
    const everyCategory = async (place) => {
      for (const group of buildInventory().groups) {
        await cat(page, group.key).click();
        expect(await look(`${place} ${group.key}`), `${width}px ${place} ${group.key}`).toEqual(first);
      }
    };
    await everyCategory("forest");
    await town(page, "theydon-bois").click();
    await expectTown(page, "theydon-bois");
    await everyCategory("Theydon Bois");
    await back(page).click();
    await zoomIn(page);
    await expectView(page);
    expect(await look("part of the forest")).toEqual(first);
  }
});

test("the box replaces the written inventory before anything below it is laid out: sign-up never moves, and /#signup lands on it", { tag: "@desktop" }, async ({ page }) => {
  // The script is slow to arrive, so a page that painted first and swapped later would be caught doing it.
  await page.route("**/assets/home/town-map.js", async (route) => { await new Promise((resolve) => setTimeout(resolve, 800)); await route.continue(); });
  await page.route("**/reports/", (route) => route.abort()); // the Ledger's own preview, between the map and sign-up, arrives when it can
  await page.addInitScript(() => {
    // Every frame from the first in which sign-up exists: the section's height, and how far below its top sign-up is.
    window.seen = [];
    const look = () => {
      const signup = document.getElementById("signup"), section = document.querySelector("section.counts");
      if (signup) { const s = section.getBoundingClientRect(); window.seen.push([s.height, signup.getBoundingClientRect().top - s.top, !!document.querySelector(".lit-box")]); }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    window.shifts = [];
    new PerformanceObserver((entries) => entries.getEntries().forEach((entry) => entry.sources.forEach((source) => {
      if (source.node && source.node.nodeType === 1 && source.node.closest("section.counts, #signup, .ledger")) window.shifts.push(Math.abs(source.currentRect.y - source.previousRect.y));
    }))).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/#signup");
  await expect(page.locator("#signupForm")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  const { seen, shifts } = await page.evaluate(() => ({ seen: window.seen, shifts: window.shifts }));
  const spread = (values) => Math.max(...values) - Math.min(...values);
  expect(seen.length).toBeGreaterThan(2);
  expect(seen.every(([, , boxed]) => boxed), "the box is there from the first frame").toBe(true);
  // A web font arriving may still nudge a line; the inventory and the box differ by far more.
  expect(spread(seen.map(([height]) => height)), "the section keeps its height").toBeLessThanOrEqual(24);
  expect(spread(seen.map(([, top]) => top)), "sign-up keeps its place").toBeLessThanOrEqual(24);
  expect(Math.max(0, ...shifts), "nothing here or below shifted").toBeLessThanOrEqual(24);
  const at = await page.locator("#signup").evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(at), "sign-up is at the top of the screen").toBeLessThan(60);
});

test("nothing on the page moves when the map's data arrives", { tag: "@desktop" }, async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/data/towns.json", async (route) => { await held; await route.continue(); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await nearMap(page);
  await expect(host(page).getByText("Loading the map\u2026")).toBeVisible();
  const boxes = () => page.evaluate(() => [".lit-box", "[data-town-map]", "[data-map-summary]", ".ledger"].map((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [sel, r.top + scrollY, r.height]; }));
  const before = await boxes();
  release();
  await expect(labels(page)).toHaveCount(TOWNS.length);
  expect(await boxes()).toEqual(before);
});

test("the parts sit in the order they are read: statement, map, categories on a wide screen; categories three to a row, map, statement, facilities on a phone", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  const at = (locator) => locator.boundingBox();
  const [buttons, map, statement, facilities] = [await at(page.locator(".lit-cats")), await at(host(page)), await at(say(page)), await at(page.locator(".lit-box [data-inventory-always]"))];
  const columns = new Set(await cats(page).evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().left)))).size;
  if (isPhone()) {
    expect(columns).toBe(3);
    expect(map.height).toBeCloseTo(440, 0);
    expect(buttons.y + buttons.height).toBeLessThanOrEqual(map.y + 1);
    expect(map.y + map.height).toBeLessThanOrEqual(statement.y + 1);
    expect(statement.y + statement.height).toBeLessThanOrEqual(facilities.y + 1);
  } else {
    expect(columns).toBe(6);
    expect(statement.x + statement.width).toBeLessThanOrEqual(map.x + 1);
    expect(map.width).toBeCloseTo(520, 0);
    expect(map.y + map.height).toBeLessThanOrEqual(buttons.y + 1);
    expect(buttons.y + buttons.height).toBeLessThanOrEqual(facilities.y + 1);
  }
  // Tab follows the same order.
  const order = await page.evaluate(() => [...document.querySelectorAll(".lit-box > *")].map((n) => ["lit-cats", "town-map", "lit-say", "inventory-always"].find((c) => n.classList.contains(c))).filter(Boolean));
  expect(order).toEqual(isPhone() ? ["lit-cats", "town-map", "lit-say", "inventory-always"] : ["lit-say", "town-map", "lit-cats", "inventory-always"]);
});

for (const width of [320, 1280]) {
  test(`at ${width}px with text doubled nothing in the box is clipped and the page does not scroll sideways`, { tag: "@desktop" }, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page);
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    const check = async (what) => {
      const bad = await page.evaluate(() => {
        const box = document.querySelector(".lit-box").getBoundingClientRect();
        return [...document.querySelectorAll(".lit-box *")].filter((n) => {
          if (n.closest("svg, .town-label, .map-app-sr") || n.matches("[data-town-map]") || !n.getClientRects().length) return false;
          const r = n.getBoundingClientRect();
          return r.right > box.right + 0.5 || r.left < box.left - 0.5 || n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== "inline";
        }).map((n) => n.className || n.tagName);
      });
      expect(bad, what).toEqual([]);
      // Names wrap between words, never inside one.
      const broken = await page.evaluate(() => [...document.querySelectorAll(".lit-cat span, .lit-key span, .lit-kind, .lit-cta, [data-inventory-always] small")].filter((n) => {
        if (!n.getClientRects().length) return false;
        const range = document.createRange(), node = n.firstChild;
        return [...node.data.matchAll(/\S+/g)].some((m) => { range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length); return range.getClientRects().length > 1; });
      }).map((n) => n.textContent));
      expect(broken, what).toEqual([]);
    };
    await check("forest");
    await cat(page, "food").click();
    await town(page, "buckhurst-hill").focus();
    await page.keyboard.press("Enter");
    await expectTown(page, "buckhurst-hill");
    await expect(cta(page)).toHaveText("Open Buckhurst Hill in the app");
    await check("town");
  });
}

test("the towns' names, outlines and dots stand out from the map in light and dark", { tag: "@desktop" }, async ({ page }) => {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    const ratios = await page.evaluate(() => {
      const px = (css) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); c.fillStyle = css; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ratio = (a, b) => { const [hi, lo] = [lum(px(a)), lum(px(b))].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
      const css = (sel) => getComputedStyle(document.querySelector(sel));
      const ground = css("[data-town-map]").backgroundColor;
      return { ground: lum(px(ground)), name: ratio(css(".town-label").color, ground), outline: ratio(css(".town-map-edge").stroke, ground), dots: ratio(css(".map-dots").color, css(".map-forest").fill) };
    });
    expect(ratios.ground, `${scheme}: the map is dark`).toBeLessThan(0.08);
    expect(ratios.name, `${scheme}: names`).toBeGreaterThanOrEqual(4.5);
    expect(ratios.outline, `${scheme}: outlines`).toBeGreaterThanOrEqual(3);
    expect(ratios.dots, `${scheme}: dots on the woodland`).toBeGreaterThanOrEqual(3);
  }
});

test("zooming in changes the counts to what is in view, never above the forest's, and the label says so", async ({ page }) => {
  await openMap(page);
  const forest = await figures(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expectView(page);
  let previous = forest;
  const f = await expectConsistent(page, "in view");
  expect(f.total).toBeLessThan(forest.total);
  expect(f.total).toBeGreaterThan(0);
  for (const key of Object.keys(forest.keys)) expect(f.keys[key], key).toBeLessThanOrEqual(previous.keys[key]);
  // Zooming further only ever shrinks the count.
  let last = f.total;
  for (let i = 0; i < 3; i++) {
    await zoomIn(page);
    await expect.poll(async () => (await figures(page)).total).toBeLessThanOrEqual(last);
    last = (await figures(page)).total;
    await expectConsistent(page, `zoom ${i}`);
  }
  await expect(cats(page)).toHaveCount(6);
  await back(page).click();
  await expectForest(page);
  await expect.poll(async () => (await figures(page)).total).toBe(forest.total);
});

// A point on the stage that is bare map: not a town, label or control.
async function bareMapPoint(page) {
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await layerStill(page);
  let point = null;
  await expect.poll(async () => (point = await page.evaluate(() => {
    const r = document.querySelector("[data-town-map]").getBoundingClientRect();
    const right = r.right - 20;
    for (let y = Math.max(r.top, 0) + 70; y < Math.min(r.bottom, innerHeight) - 70; y += 10) {
      for (let x = r.left + 70; x < right; x += 10) {
        const el = document.elementFromPoint(x, y);
        if (el && el.classList.contains("map-svg")) return { x, y };
      }
    }
    return null;
  })) !== null, { message: "a bare point of the map to double-click" }).toBe(true);
  return point;
}

// Touch emulation is not feasible here: Chrome does not synthesise a dblclick from emulated taps (Playwright tap() and CDP
// touchStart/touchEnd pairs both leave the scale unchanged), and dblclick is what the map listens for. The phone project
// therefore sends a mouse double-click; the touch-first guard (inactive until Explore) is still exercised through matchMedia.
const doubleTap = (page, point) => page.mouse.dblclick(point.x, point.y);

test("a double-click on a town outline chooses the town and adds no zoom", async ({ page }) => {
  await openMap(page);
  if (isPhone()) await explore(page).click();
  // Where choosing the town once leaves the map. (Reduced motion, so any zoom is there as soon as it is asked for.)
  await town(page, "loughton").focus();
  await page.keyboard.press("Enter");
  await expectTown(page, "loughton");
  const chosen = await scaleOf(page);
  await host(page).focus();
  await page.keyboard.press("0");
  await expectForest(page);
  const spot = await page.evaluate(() => {
    const el = document.querySelector('path.town-map-area[data-town="loughton"]');
    const r = el.getBoundingClientRect();
    for (let y = r.top + 4; y < r.bottom - 4; y += 3) for (let x = r.left + 4; x < r.right - 4; x += 3) {
      if (document.elementFromPoint(x, y) === el) return { x, y };
    }
    return null;
  });
  expect(spot, "a point on the Loughton outline").not.toBeNull();
  await page.mouse.dblclick(spot.x, spot.y);
  await expectTown(page, "loughton");
  await layerStill(page);
  expect(await scaleOf(page)).toBeCloseTo(chosen, 3);
  await expectTown(page, "loughton"); // still that town's summary, not a part of the forest
});

test("a double-click or double-tap on the map zooms in one step, and Show the whole forest zooms back out", async ({ page }) => {
  await openMap(page);
  if (isPhone()) {
    // The page must scroll past the map: until Explore is on, a double-tap does nothing.
    const idle = await bareMapPoint(page);
    const k = await scaleOf(page);
    await doubleTap(page, idle);
    await layerStill(page);
    expect(await scaleOf(page)).toBeCloseTo(k, 3);
    await explore(page).click();
  }
  const forest = await figures(page);
  const k0 = await scaleOf(page);
  const point = await bareMapPoint(page);
  await doubleTap(page, point);
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(k0 * 1.2);
  await layerStill(page);
  await expect(where(page)).not.toHaveText("across the forest"); // part of the forest, or a town that now fills the view
  await settled(page);
  expect((await figures(page)).total).toBeLessThan(forest.total);
  await back(page).click();
  await expectForest(page);
  await expect.poll(() => scaleOf(page)).toBeCloseTo(k0, 3);
});

test("a double-click on empty map while a town is shown just goes back to the forest, with no extra zoom", async ({ page }) => {
  for (const motion of ["reduce", "no-preference"]) {
    await page.emulateMedia({ reducedMotion: motion });
    await openMap(page, { calm: false });
    if (isPhone()) await explore(page).click();
    const home = await scaleOf(page);
    await town(page, "wanstead").focus();
    await page.keyboard.press("Enter");
    await expectTown(page, "wanstead");
    await doubleTap(page, await bareMapPoint(page));
    await expectForest(page);
    await layerStill(page);
    await expectForest(page);
    expect(await scaleOf(page), motion).toBeCloseTo(home, 3);
  }
});

test("a town's label that leaves the screen, or gives way to another town, hands its focus to the map, so the keys keep working", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  // Off screen: zoomed and panned until the label is gone.
  await town(page, "epping").focus();
  for (const key of ["+", "+", "+", ...Array(6).fill("ArrowDown")]) await page.keyboard.press(key);
  await layerStill(page);
  await expect(town(page, "epping")).toBeHidden();
  await expect(host(page)).toBeFocused();
  const k = await scaleOf(page);
  await page.keyboard.press("-");
  await expect.poll(() => scaleOf(page)).toBeLessThan(k);
  await page.keyboard.press("0");
  await expectForest(page);
  // Another town becomes the one shown while this one has the focus.
  await town(page, "loughton").focus();
  await page.evaluate(() => document.querySelector('path.town-map-area[data-town="epping"]').dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await expectTown(page, "epping");
  await expect(host(page)).toBeFocused();
  await page.keyboard.press("0");
  await expectForest(page);
});

test("a town chosen by keyboard at the edge of the map keeps its focus all the way in and back out", { tag: "@desktop" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  for (const slug of ["epping", "leytonstone"]) {
    await town(page, slug).focus();
    await page.keyboard.press("Enter");
    await expectTown(page, slug);
    await layerStill(page);
    await expect(town(page, slug)).toBeFocused();
    await page.keyboard.press("Escape");
    await expectForest(page);
    await layerStill(page);
    await expect(town(page, slug)).toBeFocused();
  }
});

for (const outcome of ["draws", "fails"]) {
  test(`a town link focused while the map loads ${outcome === "draws" ? "passes its focus to that town's label when the map draws" : "keeps its focus when the map cannot load"}`, async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/towns.json", async (route) => { await held; if (outcome === "draws") await route.continue(); else await route.fulfill({ status: 500, body: "down" }); });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await nearMap(page);
    const link = list(page).getByRole("link", { name: "Places in Chingford" });
    await link.focus();
    release();
    if (outcome === "fails") {
      await expect(host(page).getByText(MAP_FAILED)).toBeVisible();
      await expect(link).toBeFocused();
      return;
    }
    await expect(labels(page)).toHaveCount(TOWNS.length);
    await expect(town(page, "chingford")).toBeFocused();
    await page.keyboard.press("Enter");
    await expectTown(page, "chingford");
  });
}

for (const width of [320, 360, 390]) {
  test(`at ${width}px every town keeps a target of its own at least 24px square, the middle of its badge included`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page);
    await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const own = await labels(page).evaluateAll((all) => all.map((label) => {
      const box = label.getBoundingClientRect(), badge = label.querySelector("img").getBoundingClientRect();
      const middle = [badge.left + badge.width / 2, badge.top + badge.height / 2];
      const hits = (x, y) => label.contains(document.elementFromPoint(x, y));
      // The unbroken height that is this town's own through its badge's middle, at a column of the label.
      const run = (x) => {
        if (!hits(x, middle[1])) return 0;
        let top = middle[1], bottom = middle[1];
        while (hits(x, top - 1)) top--;
        while (hits(x, bottom + 1)) bottom++;
        return bottom - top + 1;
      };
      let wide = 0, best = 0;
      for (let x = Math.ceil(box.left) + 1; x < box.right - 1; x++) { wide = run(x) >= 24 ? wide + 1 : 0; best = Math.max(best, wide); }
      return { town: label.dataset.town, badge: run(middle[0]), wide: best };
    }));
    expect(own).toHaveLength(TOWNS.length);
    for (const target of own) {
      expect(target.badge, `${target.town}: height at its badge`).toBeGreaterThanOrEqual(24);
      expect(target.wide, `${target.town} is tall enough across a finger-sized width`).toBeGreaterThanOrEqual(24);
    }
  });
}

test("resizing a zoomed map across the wide layout keeps the middle of the view and how far in it is", { tag: "@desktop" }, async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openMap(page);
  // The point of the forest in the middle of the clear part of the map (Explore takes the foot on a touch screen), and the scale.
  const look = () => page.evaluate(() => {
    const el = document.querySelector("[data-town-map]");
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector(".map-layer").style.transform).slice(1).map(Number);
    const foot = el.classList.contains("is-gated") ? 50 : 0;
    return { x: (el.clientWidth / 2 - m[0]) / m[2], y: ((el.clientHeight - foot) / 2 - m[1]) / m[2], k: m[2], height: el.clientHeight };
  });
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await look()).height).toBe(height);
    await layerStill(page);
  };
  const narrowHome = (await look()).k;
  await resize(1200, 660);
  const wideHome = (await look()).k;
  expect(wideHome).toBeGreaterThan(narrowHome * 1.2);
  await zoomIn(page, 3);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await layerStill(page);
  await expectView(page);
  const before = await look();
  await resize(900, 440);
  const after = await look();
  expect(after.k / narrowHome).toBeCloseTo(before.k / wideHome, 2);
  expect(Math.abs(after.x - before.x) * after.k, "across, in pixels").toBeLessThan(2);
  expect(Math.abs(after.y - before.y) * after.k, "down, in pixels").toBeLessThan(2);
  await resize(1200, 660);
  expect((await look()).k).toBeCloseTo(before.k, 2);
});

test("a drag held still says nothing until it is let go", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "pointer");
  await page.clock.install();
  await openMap(page);
  await zoomIn(page, 4);
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const live = page.locator("[data-map-live]");
  await expect(live).toHaveText(/^In view/);
  const before = await live.textContent();
  const shift = await shiftOf(page);
  const box = await host(page).boundingBox();
  await page.mouse.move(box.x + 260, box.y + 330);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 230, { steps: 5 });
  await expect.poll(() => shiftOf(page)).not.toBe(shift);
  await page.clock.runFor(2000);
  await expect(live).toHaveText(before);
  await page.mouse.up();
  await expect(live).not.toHaveText(before);
  await expect(live).toHaveText(/^In view|selected/);
});

test("panning to another part of the view changes what is counted", async ({ page }) => {
  await openMap(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expectView(page);
  await settled(page);
  const here = await figures(page);
  const before = await shiftOf(page);
  await host(page).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(() => shiftOf(page)).not.toBe(before);
  await settled(page);
  expect((await figures(page)).keys).not.toEqual(here.keys);
});

test("choosing a town gives its exact figures, and Whole forest, Escape and its own label all return", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  const all = await townCounts(page);
  for (const slug of ["loughton", "wanstead", "high-beach"]) {
    await town(page, slug).click();
    await expectTown(page, slug);
    await settled(page);
    const f = await expectConsistent(page, slug);
    const { total: sum, keys, groups, always } = all[slug];
    expect(f).toEqual({ lit: groups.nature, total: sum, keys, groups, always });
    await expect(page.locator("[data-inventory-always-link]")).toHaveAttribute("href", `/places/${slug}/nearby/`);
    await back(page).click();
    await expectForest(page);
    await town(page, slug).click();
    await expectTown(page, slug);
    await page.keyboard.press("Escape");
    await expectForest(page);
    await town(page, slug).click();
    await expectTown(page, slug);
    await town(page, slug).click();
    await expectForest(page);
    await expect(total(page)).toHaveText(count(buildInventory().total));
    await expect(page.locator("[data-inventory-always-link]")).toHaveAttribute("href", "/nearby");
  }
});

test("every town can be chosen on the map and gives its own total", async ({ page }) => {
  await openMap(page);
  for (const { slug } of TOWNS) {
    await town(page, slug).click();
    await expectTown(page, slug);
    await expect(total(page)).toHaveText(count(await page.evaluate((s) => JSON.parse(document.getElementById("townCounts").textContent)[s].total, slug)));
    await back(page).click();
    await expectForest(page);
  }
});

test("a town's outline is a target too, and choosing the chosen town again goes back to the forest", async ({ page }) => {
  await openMap(page);
  const point = await pointInTown(page, "epping");
  await page.mouse.click(point.x, point.y);
  await expectTown(page, "epping");
  await town(page, "epping").click();
  await expectForest(page);
});

// Runs `act` in the page and records the camera, the total and what the figures say they are for: before it, as soon as it
// returns, and after every animation frame it asks for. So [2] is what the first frame after `act` shows. The frames are run by hand with their own clock, 20ms apart, so the recording does not depend on how fast the machine renders.
const recordFrames = (page, act) => page.evaluate((actSrc) => {
  const layer = document.querySelector(".map-layer");
  const label = document.querySelector("[data-map-where]");
  const total = document.querySelector("[data-map-total]");
  const read = () => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(layer.style.transform);
    return { k: Number(m[3]), tx: Number(m[1]), ty: Number(m[2]), label: label.textContent, total: total.textContent };
  };
  const { requestAnimationFrame: request, cancelAnimationFrame: cancel } = window;
  const queue = new Map();
  let id = 0;
  window.requestAnimationFrame = (callback) => { queue.set(++id, callback); return id; };
  window.cancelAnimationFrame = (handle) => { queue.delete(handle); };
  try {
    const frames = [read()];
    let now = performance.now();
    (0, eval)(`(${actSrc})`)();
    frames.push(read());
    while (queue.size && frames.length < 400) {
      const due = [...queue.keys()];
      now += 20;
      // A callback may cancel a later one of the same frame.
      for (const handle of due) {
        const callback = queue.get(handle);
        queue.delete(handle);
        if (callback) callback(now);
      }
      frames.push(read());
    }
    return frames;
  } finally {
    window.requestAnimationFrame = request;
    window.cancelAnimationFrame = cancel;
  }
}, act.toString());
const camera = ({ k, tx, ty }) => ({ k, tx, ty });

test("leaving a town eases straight out to the forest: the scale only falls, the view never jumps, and no other town flashes up on the way", { tag: "@desktop" }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  const exits = {
    "tapping the town again": () => document.querySelector('.town-label[data-town="epping"]').dispatchEvent(new MouseEvent("click", { bubbles: true })),
    "the Whole forest button": () => document.querySelector("[data-map-back]").click(),
    "tapping empty map": () => document.querySelector("[data-town-map] svg").dispatchEvent(new MouseEvent("click", { bubbles: true })),
    "Escape": () => document.querySelector("[data-town-map]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    "the 0 key": () => document.querySelector("[data-town-map]").dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true })),
  };
  // The point of the forest in the middle of the clear part of the map (Explore takes the foot on a phone).
  const size = await host(page).evaluate((el) => [el.clientWidth, el.clientHeight - (el.classList.contains("is-gated") ? 50 : 0)]);
  const middle = (f) => [(size[0] / 2 - f.tx) / f.k, (size[1] / 2 - f.ty) / f.k];
  for (const [how, act] of Object.entries(exits)) {
    await town(page, "epping").dispatchEvent("click");
    await expectTown(page, "epping");
    await layerStill(page);
    const frames = await recordFrames(page, act);
    const start = frames[0], end = frames[frames.length - 1];
    // How much of the way out a frame is, in zoom (log scale, as it is seen).
    const progress = (f) => Math.log(start.k / f.k) / Math.log(start.k / end.k);
    const from = middle(start), to = middle(end);
    expect(frames[frames.length - 1].k, `${how}: ends on the whole forest`).toBeLessThan(start.k / 2);
    const between = frames.filter((f) => progress(f) > 0.01 && progress(f) < 0.99);
    expect(between.length, `${how}: passes through places between the town and the forest`).toBeGreaterThanOrEqual(10);
    // Some of those already speak for the forest, so the check on what each frame says cannot pass on the town's words alone.
    expect(between.map((f) => f.label), `${how}: says the forest while still on the way`).toContain("across the forest");
    frames.forEach((f, i) => {
      expect(f.k, `${how}: frame ${i} is no closer in than the town view`).toBeLessThanOrEqual(start.k * 1.001);
      if (i > 0) {
        expect(f.k, `${how}: frame ${i} never zooms back in`).toBeLessThanOrEqual(frames[i - 1].k * 1.001);
        // Each 20ms frame covers only a small part of the way, so the view cannot jump.
        expect(progress(f) - progress(frames[i - 1]), `${how}: frame ${i} has not jumped ahead`).toBeLessThan(0.25);
        // The middle of the view travels steadily from the town's to the forest's: no lurch sideways, no doubling back.
        const here = middle(f);
        const along = Math.hypot(here[0] - from[0], here[1] - from[1]) / Math.hypot(to[0] - from[0], to[1] - from[1]);
        expect(along, `${how}: frame ${i} is where that much of the way out puts it`).toBeCloseTo(progress(f), 1);
      }
      // The view sweeps over other towns on the way out; the figures stay the forest's and never become one of them.
      expect(["in Epping", "across the forest"], `${how}: frame ${i} shows no other town (saw ${f.label})`).toContain(f.label);
    });
    await expectForest(page);
  }
});

test("choosing another town while the exit is still easing lands on that town, with no stuck forest state", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  await town(page, "epping").dispatchEvent("click");
  await expectTown(page, "epping");
  await layerStill(page);
  await page.evaluate(() => document.querySelector("[data-map-back]").click());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await town(page, "loughton").dispatchEvent("click");
  await expectTown(page, "loughton");
  await layerStill(page);
  await expectTown(page, "loughton");
  // The figures still follow the view afterwards: leaving again reaches the forest.
  await back(page).click();
  await expectForest(page);
});

test("with reduced motion, leaving a town shows the forest straight away", async ({ page }) => {
  await openMap(page);
  await town(page, "epping").dispatchEvent("click");
  await expectTown(page, "epping");
  await layerStill(page);
  const frames = await recordFrames(page, () => document.querySelector("[data-map-back]").click());
  const start = frames[0], first = frames[2], end = frames[frames.length - 1];
  expect(end.k, "ends further out than the town").toBeLessThan(start.k);
  expect(camera(first), "the camera is there on the first frame").toEqual(camera(end));
  expect(first.label).toBe("across the forest");
  expect(first.total, "the total is the forest's on the first frame").toBe(count(buildInventory().total));
  await expectForest(page);
});

test("each town's label is a 44px button that says what it holds, and the buttons run north to south", async ({ page }) => {
  await openMap(page);
  const all = await labels(page).evaluateAll((nodes) => nodes.map((n) => ({
    slug: n.dataset.town, tag: n.tagName, pressed: n.getAttribute("aria-pressed"), name: n.getAttribute("aria-label"),
    hit: n.getBoundingClientRect().height, y: n.getBoundingClientRect().top
  })));
  expect(all.map((p) => p.slug).sort()).toEqual(TOWNS.map((t) => t.slug).sort());
  for (const p of all) {
    expect(p.tag).toBe("BUTTON");
    expect(p.pressed).toBe("false");
    expect(p.hit, `${p.slug} hit area`).toBeGreaterThanOrEqual(44);
    expect(p.name).toMatch(new RegExp(`^${bySlug(p.slug).name}, [\\d,]+ places$`));
  }
  const ys = all.map((p) => p.y);
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
});

test("the keyboard operates the map: tab to a town and press Enter, arrows pan, plus and minus zoom, zero and Escape go back to the forest", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  await host(page).focus();
  await page.keyboard.press("Tab");
  // The first stop is the northernmost town, with a visible focus ring.
  await expect(town(page, "epping")).toBeFocused();
  await expect(town(page, "epping")).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expectTown(page, "epping");
  await page.keyboard.press("Escape");
  await expectForest(page);
  await host(page).focus();
  const k0 = await scaleOf(page);
  await page.keyboard.press("+");
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(k0);
  await expectView(page);
  const shift = await shiftOf(page);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => shiftOf(page)).not.toBe(shift);
  await page.keyboard.press("-");
  await expect.poll(() => scaleOf(page)).toBeLessThanOrEqual(k0 * 1.01);
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await page.keyboard.press("0");
  await expectForest(page);
  await expect.poll(() => scaleOf(page)).toBeCloseTo(k0, 3);
  // Space also chooses a town.
  await town(page, "chingford").focus();
  await page.keyboard.press("Space");
  await expectTown(page, "chingford");
});

test("the zoom buttons are 44px, stop at each limit without losing focus, and zooming all the way out is the whole forest", { tag: "@desktop" }, async ({ page }) => {
  await openMap(page);
  for (const way of ["in", "out"]) {
    const box = await zoomButton(page, way).boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  // They work without "Explore the map" on a phone.
  await expect(zoomButton(page, "out")).toBeDisabled();
  await expect(zoomButton(page, "in")).toBeEnabled();
  const home = await scaleOf(page);
  await zoomButton(page, "in").focus();
  for (let i = 0; i < 12 && (await zoomButton(page, "in").getAttribute("aria-disabled")) !== "true"; i++) await page.keyboard.press("Enter").then(() => layerStill(page));
  await expect(zoomButton(page, "in")).toBeDisabled();
  await expect(zoomButton(page, "in")).toBeFocused();
  const most = await scaleOf(page);
  expect(most).toBeGreaterThan(home * 2);
  await page.keyboard.press("Enter"); // at the limit: nothing happens
  await layerStill(page);
  expect(await scaleOf(page)).toBeCloseTo(most, 3);
  const box = await back(page).boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  const map = await host(page).boundingBox();
  expect(box.x - map.x).toBeLessThan(40);
  expect(box.y - map.y).toBeLessThan(40);
  await zoomButton(page, "out").focus();
  for (let i = 0; i < 12 && (await zoomButton(page, "out").getAttribute("aria-disabled")) !== "true"; i++) await page.keyboard.press("Enter").then(() => layerStill(page));
  await expectForest(page);
  await expect(zoomButton(page, "out")).toBeDisabled();
  await expect(zoomButton(page, "out")).toBeFocused();
  expect(await scaleOf(page)).toBeCloseTo(home, 3);
});

test("the forest cannot be lost by panning", async ({ page }) => {
  await openMap(page);
  await zoomIn(page, 2);
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => page.evaluate(() => {
    const box = document.querySelector("[data-town-map]").getBoundingClientRect();
    return [...document.querySelectorAll(".town-map-area")].some((a) => { const r = a.getBoundingClientRect(); return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom; });
  })).toBe(true);
});

test("nothing is announced until the visitor changes the view, then one polite summary follows", async ({ page }) => {
  await openMap(page);
  await expect(page.locator("[data-map-live]")).toHaveText("");
  await expect(page.locator("[data-map-live]")).toHaveAttribute("aria-live", "polite");
  await town(page, "loughton").click();
  await expect(page.locator("[data-map-live]")).toHaveText(/^Loughton selected\. [\d,]+ places\. Nature: [\d,]+\.$/);
  await back(page).click();
  await expect(page.locator("[data-map-live]")).toHaveText(/^Showing the whole forest, [\d,]+ places\. Nature: [\d,]+\.$/);
  await cat(page, "food").click();
  await expect(page.locator("[data-map-live]")).toHaveText(/ Food: [\d,]+\.$/);
});

test("the figures settle at the view's own counts, tweened briefly and instantly under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  const choose = () => document.querySelector('.town-label[data-town="loughton"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const forest = count(buildInventory().total);
  await settled(page);
  await layerStill(page);
  const eased = await recordFrames(page, choose);
  expect(eased[0].total).toBe(forest);
  expect(eased[eased.length - 1].total).toBe("12,956");
  const passed = new Set(eased.map((f) => num(f.total)).filter((n) => n > 12956 && n < num(forest)));
  expect(passed.size, "the total passes through figures on the way").toBeGreaterThanOrEqual(5);
  await back(page).click();
  await expect(total(page)).toHaveText(forest);
  await layerStill(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const instant = await recordFrames(page, choose);
  const first = instant[2], end = instant[instant.length - 1];
  expect(end.k, "ends closer in than the forest").toBeGreaterThan(instant[0].k);
  expect(first.total, "the total is the town's on the first frame").toBe("12,956");
  expect(camera(first), "the camera is there on the first frame").toEqual(camera(end));
});

test("without JavaScript the section is the whole inventory with its links and the town links, and no dead controls", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "What\u2019s on the map" })).toBeVisible();
    await expect(section(page).locator(".counts-intro")).toContainText("Everything on the map");
    for (const { name, slug } of TOWNS) await expect(list(page).getByRole("link", { name: `Places in ${name}` })).toHaveAttribute("href", `/places/${slug}/`);
    await expect(section(page).getByRole("list", { name: "Browse places" }).getByRole("link")).toHaveCount(TOWNS.length);
    await expect(section(page).getByRole("button")).toHaveCount(0);
    await expect(host(page)).toHaveCount(0);
    const inventory = buildInventory();
    await expect(section(page).locator(".inventory-total > strong")).toHaveText(count(inventory.total));
    for (const group of inventory.groups) {
      const block = section(page).locator(`[data-inventory-group="${group.key}"]`);
      await expect(block.locator("h3 a")).toHaveAttribute("href", `/nearby/${group.key}/`);
      for (const sub of group.subfilters.filter((s) => s.count > 0)) await expect(block.getByRole("link", { name: sub.label, exact: true })).toBeVisible();
    }
    await expect(section(page).locator("[data-inventory-always]")).toContainText(count(inventory.alwaysShown.count));
    for (const link of await list(page).getByRole("link").all()) expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await context.close();
  }
});

test("the forest's woodland is drawn on the towns' land under their outlines, decorative and out of the way of taps", async ({ page }) => {
  await openMap(page);
  const forest = page.locator("[data-town-map] svg path.map-forest");
  await expect(forest).toHaveCount(1);
  await expect(forest).toHaveAttribute("aria-hidden", "true");
  const box = await forest.boundingBox();
  expect(box.width * box.height).toBeGreaterThan(10_000);
  // It lies on the towns' land and under their outlines, in the same zoom layer, and a tap on a town still reaches the town.
  const order = await page.locator("[data-town-map] .map-layer > *").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("class")));
  expect(order).toEqual([...Array(TOWNS.length).fill("town-map-area"), "map-forest", ...Array(TOWNS.length).fill("town-map-edge")]);
  expect(await forest.evaluate((n) => getComputedStyle(n).pointerEvents)).toBe("none");
  const layerBefore = await page.locator(".map-layer").evaluate((n) => n.style.transform);
  await zoomIn(page);
  await expect.poll(() => page.locator(".map-layer").evaluate((n) => n.style.transform)).not.toBe(layerBefore);
  await expect(areas(page)).toHaveCount(TOWNS.length);
});

test("when the forest outline cannot be loaded the towns still draw, just without the woodland", async ({ page }) => {
  await page.route("**/data/forest-outline.json", (route) => route.abort());
  await openMap(page);
  await expect(areas(page)).toHaveCount(TOWNS.length);
  await expect(labels(page)).toHaveCount(TOWNS.length);
  await expect(page.locator("[data-town-map] svg path.map-forest")).toHaveCount(0);
});

test("a slow forest outline never holds the towns back: they draw first and the woodland appears when it arrives", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const asked = new Promise((resolve) => {
    page.route("**/data/forest-outline.json", async (route) => { resolve(); await held; await route.continue(); });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await nearMap(page);
  await asked;
  await expect(areas(page)).toHaveCount(TOWNS.length);
  await expect(labels(page)).toHaveCount(TOWNS.length);
  await expect(host(page)).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("[data-town-map] svg path.map-forest")).toHaveCount(0);
  release();
  const forest = page.locator("[data-town-map] svg path.map-forest");
  await expect(forest).toHaveCount(1);
  await expect(areas(page)).toHaveCount(TOWNS.length);
});

for (const [name, url] of [["town outlines", "**/data/towns.json"], ["place grid", "**/assets/home/place-grid.json"]]) {
  test(`when the ${name} cannot be loaded only the map is lost: the town links stand in its place and the categories still work`, async ({ page }) => {
    await page.route(url, (route) => route.fulfill({ status: 500, body: "down" }));
    await page.goto("/");
    await nearMap(page);
    await expect(host(page).getByText(MAP_FAILED)).toBeVisible();
    await expect(labels(page)).toHaveCount(0);
    await expect(host(page).locator("ul.town-browse").getByRole("link")).toHaveCount(TOWNS.length);
    await expect(list(page)).toBeVisible();
    const inventory = buildInventory();
    await expect(total(page)).toHaveText(count(inventory.total));
    const food = inventory.groups.find((g) => g.key === "food");
    await cat(page, "food").click();
    await expect(figure(page)).toHaveText(count(food.count));
    await row(page, "pubs").click();
    await expect(figure(page)).toHaveText(count(food.subfilters.find((sub) => sub.key === "pubs").count));
    await expect(cta(page)).toHaveAttribute("href", "/nearby/pubs/");
  });
}

test("town data that never arrives gives up on the map after ten seconds, keeping the summary and the town links", async ({ page }) => {
  await page.clock.install();
  await page.route("**/data/towns.json", () => {}); // never answers
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  await request;
  await expect(host(page)).toBeVisible();
  await expect(list(page)).toBeVisible();
  await page.clock.runFor(10_000);
  await expect(host(page).getByText(MAP_FAILED)).toBeVisible();
  await expect(list(page)).toBeVisible();
  await expect(say(page)).toHaveAttribute("aria-label", "Places across the forest");
});

test("on a wide screen the wheel scrolls the page and only Ctrl + wheel zooms the map, with a hint", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "wheel and pointer");
  await openMap(page);
  await expect(page.locator("[data-map-hint]")).toHaveText("Use Ctrl + scroll to zoom");
  await expect(page.locator("[data-map-hint]")).not.toHaveClass(/is-on/);
  const box = await host(page).boundingBox();
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
  const y0 = await page.evaluate(() => window.scrollY);
  const k0 = await scaleOf(page);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y0);
  expect(await scaleOf(page)).toBeCloseTo(k0, 3);
  await expect(page.locator("[data-map-hint]")).toHaveClass(/is-on/);
  await page.evaluate((y) => window.scrollTo(0, y), y0);
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  const centre = await host(page).boundingBox();
  await page.mouse.move(centre.x + centre.width / 3, centre.y + centre.height / 2);
  const y1 = await page.evaluate(() => window.scrollY);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(k0);
  expect(await page.evaluate(() => window.scrollY)).toBe(y1);
  await expectView(page);
});

test("dragging the map with the mouse pans it once zoomed in, and the drag does not choose a town", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "pointer");
  await openMap(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await settled(page);
  const before = await shiftOf(page);
  // The drag starts on a town's outline, so a drag that ends over the town would choose it if it were not swallowed.
  await dragMapWithMouse(page);
  expect(await shiftOf(page)).not.toBe(before);
  await expectView(page);
});

/* ---------- phones: the page scrolls past the map; gestures need a tap ---------- */

async function touch(page, type, points) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i })) });
  await cdp.detach();
}

async function gesture(page, fingers, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  const at = (t) => fingers.map((f, i) => ({ x: f.from.x + (f.to.x - f.from.x) * t, y: f.from.y + (f.to.y - f.from.y) * t, id: i }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let s = 1; s <= steps; s++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(s / steps) });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

const explore = (page) => page.getByRole("button", { name: "Explore the map" });
const done = (page) => page.getByRole("button", { name: "Done" });
const scrollY = (page) => page.evaluate(() => window.scrollY);

async function phoneMap(page) {
  // Phone-only: these use CDP touch input on the Pixel 5 profile (touch-first, coarse primary pointer). The desktop project
  // has no equivalent: it is a mouse profile, and its touchscreen-laptop case is covered by its own hasTouch test below.
  // (docs/agents/testing.md has no named exception for this; the desktop project is skipped because the gestures do not exist there.)
  test.skip(!isPhone(), "touch gestures");
  await openMap(page);
  await host(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
  // Zoomed in (the buttons work without switching gestures on), so there is somewhere for a drag to go.
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expectView(page);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return host(page).boundingBox();
}

test("phone: a vertical swipe that starts on the map scrolls the page and the map does not move", async ({ page }) => {
  const box = await phoneMap(page);
  const y0 = await scrollY(page);
  const shift = await shiftOf(page);
  await expect(explore(page)).toBeVisible();
  await expect(host(page)).toHaveCSS("touch-action", "pan-y");
  await gesture(page, [{ from: { x: box.x + box.width / 2, y: box.y + box.height - 80 }, to: { x: box.x + box.width / 2, y: box.y + 20 } }]);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(y0 + 40);
  expect(await shiftOf(page)).toBe(shift);
});

test("phone: after Explore the map one finger pans, two fingers pinch-zoom, and the page does not scroll; Done restores scrolling", async ({ page }) => {
  const box = await phoneMap(page);
  await explore(page).click();
  await expect(done(page)).toBeVisible();
  await expect(explore(page)).toBeHidden();
  await expect(host(page)).toHaveCSS("touch-action", "none");
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2 - 40;
  const y0 = await scrollY(page);
  const shift = await shiftOf(page);
  await gesture(page, [{ from: { x: cx, y: cy + 80 }, to: { x: cx + 30, y: cy - 60 } }]);
  expect(await shiftOf(page)).not.toBe(shift);
  expect(await scrollY(page)).toBe(y0);
  // Pinch: two fingers apart.
  const k0 = await scaleOf(page);
  await gesture(page, [
    { from: { x: cx - 20, y: cy }, to: { x: cx - 90, y: cy } },
    { from: { x: cx + 20, y: cy }, to: { x: cx + 90, y: cy } }
  ]);
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(k0 * 1.2);
  expect(await scrollY(page)).toBe(y0);
  // Done: swiping scrolls the page again.
  await done(page).click();
  await expect(explore(page)).toBeVisible();
  await expect(host(page)).toHaveCSS("touch-action", "pan-y");
  const shiftAfter = await shiftOf(page);
  await gesture(page, [{ from: { x: cx, y: box.y + box.height - 60 }, to: { x: cx, y: box.y + 20 } }]);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(y0 + 40);
  expect(await shiftOf(page)).toBe(shiftAfter);
});

test("phone: Escape also ends Explore, and a tap elsewhere on the page does too", async ({ page }) => {
  await phoneMap(page);
  await explore(page).click();
  await expect(done(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(explore(page)).toBeVisible();
  await explore(page).click();
  await expect(done(page)).toBeVisible();
  await page.locator("section.counts h2").tap();
  await expect(explore(page)).toBeVisible();
});

test("phone: tapping a town's label chooses it without switching gestures on", async ({ page }) => {
  test.skip(!isPhone(), "touch");
  await openMap(page);
  await host(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
  const box = await town(page, "loughton").boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expectTown(page, "loughton");
  await expect(explore(page)).toBeVisible();
  await expect(done(page)).toBeHidden();
  await expect(host(page)).toHaveCSS("touch-action", "pan-y");
});

for (const width of [320, 360, 390, 430]) {
  test(`phone width ${width}px: nothing overflows sideways, in the forest, a town or any category`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page);
    const noOverflow = async (what) => {
      const result = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        spill: [...document.querySelectorAll("[data-map-app] *")].filter((n) => {
          // The map clips what is drawn in it, and the other towns' labels are hidden while one is shown.
          if (n.closest("svg, .is-town .town-label:not(.is-selected)") || !n.getClientRects().length) return false;
          const r = n.getBoundingClientRect();
          return r.right > document.documentElement.clientWidth + 0.5;
        }).map((n) => n.className || n.tagName).slice(0, 5)
      }));
      expect(result.doc, `${what}: page overflow`).toBeLessThanOrEqual(0);
      expect(result.spill, `${what}: elements past the screen edge`).toEqual([]);
    };
    await noOverflow("forest");
    // By keyboard: at 320px neighbouring labels' 44px targets touch, and this test is about layout, not aim.
    await town(page, "buckhurst-hill").focus();
    await page.keyboard.press("Enter");
    await expectTown(page, "buckhurst-hill");
    await noOverflow("town");
    for (const key of ["food", "transport", "history", "locations", "stories"]) {
      await cat(page, key).click();
      await noOverflow(key);
    }
    await back(page).click();
    await expectForest(page);
    await noOverflow("forest again");
  });
}

/* ---------- screen states ---------- */

async function readyToShoot(page) {
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => section(page).locator("img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
  await settled(page);
  await page.mouse.move(0, 0);
}

async function settleMap(page) {
  let last;
  await expect.poll(async () => { const now = await page.locator(".map-layer").getAttribute("style"); const same = now === last; last = now; return same; }).toBe(true);
}

for (const scheme of ["light", "dark"]) {
  test(`snapshot: homepage whats on the map, whole forest, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await expectForest(page);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-forest-${scheme}.png`);
  });

  test(`snapshot: homepage whats on the map, partly zoomed in view, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await zoomIn(page);
    await expectView(page);
    await settleMap(page);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-in-view-${scheme}.png`);
  });

  test(`snapshot: homepage whats on the map, town selected, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await town(page, "loughton").click();
    await expectTown(page, "loughton");
    await settleMap(page);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-town-${scheme}.png`);
  });
}

test("snapshot: homepage whats on the map, town with no veteran trees", async ({ page }) => {
  await openMap(page);
  await town(page, "wanstead").click();
  await expectTown(page, "wanstead");
  await settleMap(page);
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-town-without-trees.png");
});

for (const scheme of ["light", "dark"]) {
  test(`snapshot: homepage whats on the map, food lit, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await cat(page, "food").click();
    await expect(kind(page)).toHaveText("places to eat, drink and shop");
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-food-lit-${scheme}.png`);
  });

  test(`snapshot: homepage whats on the map, narrowed to one sub-category, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await cat(page, "food").click();
    await row(page, "pubs").click();
    await expect(kind(page)).toHaveText("pubs and bars");
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-narrowed-${scheme}.png`);
  });
}

test("snapshot: homepage whats on the map, category with nothing in view", async ({ page }) => {
  await lightNothing(page);
  await expect(figure(page)).toHaveText("0");
  await settleMap(page);
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-none-in-view.png");
});

test("snapshot: homepage whats on the map, Ctrl + scroll hint", async ({ page }) => {
  test.skip(isPhone(), "the hint is for a mouse wheel");
  await page.clock.install();
  await openMap(page);
  await readyToShoot(page);
  const box = await host(page).boundingBox();
  await page.mouse.move(box.x + 200, box.y + 40);
  await page.mouse.wheel(0, 40);
  await expect(page.locator("[data-map-hint]")).toHaveClass(/is-on/);
  // The clock is held so the hint cannot fade before the shot.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.mouse.move(0, 0);
  await expect(page.locator("[data-map-hint]")).toHaveCSS("opacity", "1");
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-scroll-hint.png");
});

test("snapshot: homepage whats on the map, phone gestures on", async ({ page }) => {
  test.skip(!isPhone(), "phone");
  await openMap(page);
  await explore(page).click();
  await expect(done(page)).toBeVisible();
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-explore-on.png");
});

test("snapshot: homepage whats on the map, without JavaScript", async ({ browser, baseURL }, testInfo) => {
  const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = testInfo.project.use;
  const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/", { waitUntil: "load" });
    await expect(section(page).locator(".map-inventory")).toBeVisible();
    await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-no-js.png");
  } finally {
    await context.close();
  }
});

async function holdTownData(page) {
  // The clock is held so the ten-second give-up cannot race the shot.
  await page.clock.install();
  await page.route("**/data/towns.json", () => {}); // never answers
  const request = page.waitForRequest("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  await request;
  await expect(host(page)).toBeVisible();
  await expect(areas(page)).toHaveCount(0);
}

test("snapshot: homepage whats on the map, loading", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await holdTownData(page);
  await page.evaluate(() => document.fonts.ready);
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-loading.png");
});

test("snapshot: homepage whats on the map, map unavailable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/data/towns.json", (route) => route.fulfill({ status: 500, body: "down" }));
  const response = page.waitForResponse("**/data/towns.json");
  await page.goto("/");
  await nearMap(page);
  expect((await response).status()).toBe(500);
  await expect(host(page).getByText(MAP_FAILED)).toBeVisible();
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-unavailable.png");
});

test("keyboard Back from a town leaves focus in the map, not lost", { tag: "@desktop" }, async ({ page }) => {
  test.skip(isPhone(), "keyboard");
  await openMap(page);
  await town(page, "loughton").focus();
  await page.keyboard.press("Enter");
  await expectTown(page, "loughton");
  await back(page).focus();
  await page.keyboard.press("Enter");
  await expectForest(page);
  const where = await page.evaluate(() => {
    const el = document.activeElement;
    return { inSection: !!el.closest("section.counts"), isBody: el === document.body, town: el.closest && el.closest(".town-label") && el.closest(".town-label").dataset.town };
  });
  expect(where.isBody).toBe(false);
  expect(where.inSection).toBe(true);
  expect(where.town).toBe("loughton");
});

test("the map says it is loading, and the plain town links stay until it has drawn", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/data/towns.json", async (route) => { await held; await route.continue(); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await host(page).evaluate((el) => el.scrollIntoView());
  await expect(host(page)).toHaveAttribute("aria-busy", "true");
  await expect(host(page).getByText("Loading the map\u2026")).toBeVisible();
  await expect(list(page)).toBeVisible();
  release();
  await expect(areas(page)).toHaveCount(TOWNS.length);
  await expect(host(page)).not.toHaveAttribute("aria-busy", "true");
  await expect(list(page)).toBeHidden();
});

test("if the map fails part-way through drawing, the plain town links stay and the map says it could not load", async ({ page }) => {
  // The file arrives and parses, but one town's slug is unknown to the counts, so the draw throws after it has started.
  await page.route("**/data/towns.json", async (route) => {
    const body = JSON.parse(JSON.stringify({ towns: TOWNS }));
    body.towns[0].slug = "nowhere-at-all";
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await host(page).evaluate((el) => el.scrollIntoView());
  await expect(host(page).getByText(MAP_FAILED)).toBeVisible();
  await expect(list(page)).toBeVisible();
  await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
});

test.describe("a touchscreen laptop (wide, mouse primary, touch present)", () => {
  test.use({ hasTouch: true });
  test("a vertical touch swipe on the inactive map scrolls the page", { tag: "@desktop" }, async ({ page }) => {
    test.skip(isPhone(), "the desktop project's wide viewport");
    // Chrome's touch emulation also makes the primary pointer coarse, which a real touchscreen laptop does not: put it back
    // to "mouse primary, touch present" so the page sees a hybrid.
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        const hybrid = query.replace(/\(any-pointer: coarse\)/g, "all").replace(/\(pointer: coarse\)/g, "not all");
        return real(hybrid);
      };
    });
    await openMap(page);
    await host(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await expect(host(page)).toHaveCSS("touch-action", "pan-y");
    const box = await host(page).boundingBox();
    const y0 = await scrollY(page);
    await gesture(page, [{ from: { x: box.x + 200, y: box.y + box.height - 120 }, to: { x: box.x + 200, y: box.y + 40 } }]);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(y0 + 40);

    // Its mouse wheel scrolls the page past the map, and is told how to zoom, clear of the Explore button.
    await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const map = await host(page).boundingBox();
    await page.mouse.move(map.x + 200, map.y + 200);
    await page.mouse.wheel(0, 40);
    const hint = page.locator("[data-map-hint]");
    await expect(hint).toBeVisible();
    await expect(hint).toHaveClass(/is-on/);
    // Read together: the page is still scrolling.
    const gap = await host(page).evaluate((el) => el.querySelector("[data-map-explore]").getBoundingClientRect().top - el.querySelector("[data-map-hint]").getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(0);

    // A mouse on this same hybrid still drags the map without Explore.
    await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await zoomIn(page, 4);
    await settled(page);
    const before = await shiftOf(page);
    await dragMapWithMouse(page);
    expect(await shiftOf(page)).not.toBe(before);
  });
});
