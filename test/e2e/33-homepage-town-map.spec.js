/**
 * The homepage's "What's on the map": one map that is the control, and one fixed-size panel that always shows counts, by category group, and
 * its breakdown for what is in view (the whole forest zoomed out, a part of it as the visitor zooms and pans, one town when
 * a town is chosen or fills the view). There is no list of towns. On a phone the page must scroll past the map: gestures
 * switch on with "Explore the map". Without JavaScript it is the whole-forest summary and a list of town links.
 */

const { test, expect } = require("@playwright/test");
const { buildInventory } = require("../../scripts/report/map-inventory.js");

const TOWNS = require("../../data/towns.json").towns;

const section = (page) => page.locator("section.counts");
const host = (page) => page.locator("[data-town-map]");
const panel = (page) => page.locator("[data-map-panel]");
const pill = (page, slug) => page.locator(`.map-pill[data-town="${slug}"]`);
const pills = (page) => page.locator(".map-pill");
const areas = (page) => page.locator("[data-town-map] svg path.town-map-area");
const label = (page) => page.locator("[data-total-label]");
const total = (page) => panel(page).locator(".inventory-total > strong");
const tiles = (page) => panel(page).locator("[data-inventory-group]");
const toggleOf = (page, group) => page.locator(`[data-inventory-group="${group}"] .inventory-toggle`);
// Opens every group tile's breakdown (the tiles start shut).
const openAll = (page) => panel(page).locator(".inventory-toggle").evaluateAll((buttons) => buttons.forEach((b) => { if (b.getAttribute("aria-expanded") !== "true") b.click(); }));
const cta = (page, key) => panel(page).locator(`a[data-cta="${key}"]`);
const sign = (page) => panel(page).locator(".inventory-total > img");
const list = (page) => section(page).locator("ul.town-browse");
// There are no zoom buttons: the keyboard (+ and -) zooms the focused map.
const zoomKey = async (page, key, times) => { await host(page).focus(); for (let i = 0; i < times; i++) await page.keyboard.press(key); await layerStill(page); };
const zoomIn = (page, times = 1) => zoomKey(page, "+", times);
const zoomOut = (page, times = 1) => zoomKey(page, "-", times);
const reset = (page) => page.getByRole("button", { name: "Show the whole forest" });
const back = (page) => panel(page).locator("[data-map-back]");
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
  await expect(pills(page)).toHaveCount(TOWNS.length);
  await page.evaluate(() => document.fonts.ready);
}

const nearMap = (page) => host(page).scrollIntoViewIfNeeded();

// Every figure in the panel, hidden rows included.
function figures(page) {
  return panel(page).evaluate((el) => {
    const read = (node) => Number(node.textContent.replace(/,/g, ""));
    const out = { total: read(el.querySelector(".inventory-total > strong")), always: read(el.querySelector("[data-inventory-always] > strong")), groups: {}, keys: {} };
    el.querySelectorAll("[data-inventory-group]").forEach((g) => { out.groups[g.dataset.inventoryGroup] = read(g.querySelector("h3 strong")); });
    el.querySelectorAll("[data-inventory-key]").forEach((r) => { out.keys[r.dataset.inventoryKey] = read(r.querySelector("dd")); });
    return out;
  });
}

// The parts always add up: sub-categories to their group, groups and the always-shown facilities to the total.
async function expectConsistent(page, what) {
  const f = await figures(page);
  const groupOf = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-inventory-group]")].map((g) =>
    [g.dataset.inventoryGroup, [...g.querySelectorAll("[data-inventory-key]")].map((r) => r.dataset.inventoryKey)])));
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

// A mouse drag on the map: it starts on a town outline clear of pills, controls and the panel, and pulls toward the middle of the map,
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
    const panel = document.querySelector("[data-map-panel]").getBoundingClientRect();
    const right = Math.min(r.right, panel.left) - 100;
    const cx = (r.left + right) / 2, cy = (r.top + r.bottom) / 2;
    let best = null;
    for (let y = Math.max(r.top, 0) + 60; y < Math.min(r.bottom, innerHeight) - 60; y += 12) {
      for (let x = r.left + 60; x < right; x += 12) {
        const el = document.elementFromPoint(x, y);
        if (!el || !el.matches("path.town-map-area") || el.closest(".map-pill, button, [data-map-panel]")) continue;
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
    { message: "a free town-area point (outline not under a pill, control or the panel, inside the visible map) to start the drag from" }).toBe(true);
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
  const town = bySlug(slug);
  await expect(panel(page)).toHaveAttribute("aria-label", `${town.name}: places on the map`);
  await expect(label(page)).toHaveText(`In ${town.name}`);
  await expect(sign(page)).toHaveAttribute("src", `assets/home/town-badges/${slug}-96.png`);
  await expect(pill(page, slug)).toHaveAttribute("aria-pressed", "true");
}

async function expectForest(page) {
  await expect(panel(page)).toHaveAttribute("aria-label", "Places across the forest");
  await expect(label(page)).toHaveText("Across the forest");
  await expect(sign(page)).toHaveAttribute("src", "assets/home/map-icons/all-finds.png");
  await expect(back(page)).toBeHidden();
}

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

test("the view starts on the whole forest: its sign, the forest's own figures exactly, six highlights, and no list of towns", async ({ page }) => {
  await openMap(page);
  await expectForest(page);
  const inventory = buildInventory();
  await expect(total(page)).toHaveText(count(inventory.total));
  const f = await settled(page).then(() => expectConsistent(page, "forest"));
  expect(f.total).toBe(inventory.total);
  expect(f.always).toBe(inventory.alwaysShown.count);
  for (const group of inventory.groups) {
    expect(f.groups[group.key], group.key).toBe(group.count);
    for (const subfilter of group.subfilters) expect(f.keys[subfilter.key], subfilter.key).toBe(subfilter.count);
  }
  // Groups and the always-shown row make up the total.
  expect(Object.values(f.groups).reduce((a, b) => a + b, 0) + f.always).toBe(f.total);
  // One tile per category group (Nature, not Trees), each with its icon, its own count and its name.
  await expect(tiles(page)).toHaveCount(inventory.groups.length);
  await expect(panel(page).locator(".map-chip, [data-map-chips], [data-map-more]")).toHaveCount(0);
  for (const group of inventory.groups) {
    const tile = page.locator(`[data-inventory-group="${group.key}"]`);
    await expect(tile.locator("h3 a")).toContainText(count(group.count));
    await expect(tile.locator("h3 a")).toContainText(new RegExp(`^\\s*${group.label}\\s*[\\d,]+\\s*$`));
  }
  await expect(tiles(page).first().locator("h3 a")).toContainText("Nature");
  await expect(panel(page).getByRole("link", { name: /^\s*Trees\s*[\d,]+\s*$/ })).toHaveCount(0);
  // The map is the control: the nine towns are pills, in the page's tab order from north to south, and nothing lists them.
  await expect(pills(page)).toHaveCount(9);
  await expect(section(page).locator(".town-row, [data-town-filter]")).toHaveCount(0);
  await expect(list(page)).toBeHidden();
  await expect(cta(page, "app")).toHaveText("Open the full app");
  await expect(cta(page, "app")).toHaveAttribute("href", "/nearby");
  await expect(panel(page).locator('a[data-cta]')).toHaveCount(1);
  // The map is not framed: no border on the stage or the panel.
  const framed = await section(page).evaluate((el) => [".map-app", ".town-map", ".map-panel"].filter((sel) => {
    const style = getComputedStyle(el.querySelector(sel));
    return ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style["border" + side + "Width"]) > 0);
  }));
  expect(framed).toEqual([]);
});

test("each group tile shows its sub-category icons and starts shut; its button opens the breakdown of names, counts and links", async ({ page }) => {
  await openMap(page);
  const inventory = buildInventory();
  await expect(tiles(page)).toHaveCount(inventory.groups.length);
  for (const group of inventory.groups) {
    const tile = page.locator(`[data-inventory-group="${group.key}"]`);
    const toggle = toggleOf(page, group.key);
    // Under the count and name, one small icon per sub-category that has places: decoration, named by the opened list rather than read twice.
    const subs = group.subfilters.filter((sub) => sub.count > 0);
    await expect(tile.locator(".inventory-subicons img:visible")).toHaveCount(subs.length);
    await expect(tile.locator(".inventory-subicons")).toHaveAttribute("aria-hidden", "true");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveAccessibleName(`${group.label} categories`);
    await expect(tile.locator("dl")).toBeHidden();
    await expect(tile.locator("h3 > a")).toHaveAttribute("href", `/nearby/${group.key}/`);
  }
  // The calm default: no sub-category name or count is on show until a tile is opened.
  await expect(panel(page).getByRole("link", { name: "Trees" })).toBeHidden();
  await expect(panel(page).getByRole("link", { name: "Pubs & bars" })).toBeHidden();
  // Opening one tile does not close another, and the lists show the full names with their counts and links.
  await toggleOf(page, "food").click();
  await toggleOf(page, "nature").click();
  await expect(toggleOf(page, "food")).toHaveAttribute("aria-expanded", "true");
  await expect(toggleOf(page, "nature")).toHaveAttribute("aria-expanded", "true");
  const food = page.locator('[data-inventory-group="food"]');
  await expect(food.getByRole("link", { name: "Pubs & bars" })).toBeVisible();
  await expect(food.getByRole("link", { name: "Pubs & bars" })).toHaveAttribute("href", "/nearby/pubs/");
  await expect(page.locator('[data-inventory-key="pubs"] dd')).toHaveText(count(inventory.groups.find((g) => g.key === "food").subfilters.find((s) => s.key === "pubs").count));
  await expect(page.locator('[data-inventory-group="nature"]').getByRole("link", { name: "Trees" })).toHaveAttribute("href", "/nearby/trees/");
  // Shutting a tile hides its list again.
  await toggleOf(page, "food").click();
  await expect(toggleOf(page, "food")).toHaveAttribute("aria-expanded", "false");
  await expect(food.getByRole("link", { name: "Pubs & bars" })).toBeHidden();
  await expect(panel(page).locator(".inventory-always")).toContainText("Gates, benches & other facilities");
});

test("a group tile's button opens and shuts with Enter and Space, one tab stop after the tile's link", async ({ page }) => {
  await openMap(page);
  const link = page.locator('[data-inventory-group="history"] h3 a');
  const toggle = toggleOf(page, "history");
  await link.focus();
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-inventory-group="history"]').getByRole("link", { name: "Plaques" })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The tile's header link and its button are separate controls: nothing interactive is nested in another.
  expect(await page.locator("[data-inventory-group]").evaluateAll((all) => all.filter((g) => g.querySelector("a button, button a, button button, a a")).length)).toBe(0);
});

test("a town hides the icons of sub-categories it has none of", async ({ page }) => {
  await openMap(page);
  await pill(page, "epping").click();
  await expectTown(page, "epping");
  const inventory = buildInventory();
  const none = Object.entries(JSON.parse(await page.locator("#townCounts").textContent()).epping.keys).filter(([, n]) => n === 0).length;
  const all = inventory.groups.reduce((sum, g) => sum + g.subfilters.filter((s) => s.count > 0).length, 0);
  expect(none).toBeGreaterThan(0);
  const shown = await panel(page).locator(".inventory-subicons img").evaluateAll((imgs) => imgs.filter((i) => i.getClientRects().length).length);
  expect(shown).toBeLessThan(all);
  expect(shown).toBeGreaterThan(0);
});

test("the panel is wider than a narrow card and the map smaller, on a wide screen", async ({ page }) => {
  test.skip(isPhone(), "the sheet sits under the map on phones");
  await page.setViewportSize({ width: 1280, height: 900 });
  await openMap(page);
  const stage = await page.locator("[data-map-app]").boundingBox();
  const box = await panel(page).boundingBox();
  const share = box.width / stage.width;
  expect(share).toBeGreaterThanOrEqual(0.4);
  expect(share).toBeLessThanOrEqual(0.46);
  expect(box.width).toBeGreaterThan(23 * 16 + 24); // more than the old 23rem card
});

// The colour painted at a point of the window, read back from a screenshot.
async function paintedAt(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, png.toString("base64"));
}

test("the stage colour runs edge to edge across the window, in light and dark, while the content stays in the page column", async ({ page }) => {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: isPhone() ? 390 : 1280, height: 900 });
    await page.goto("/");
    await nearMap(page);
    await page.evaluate(() => window.scrollTo(0, document.querySelector(".counts").getBoundingClientRect().top + scrollY - 80));
    const where = await page.evaluate(() => {
      const box = document.querySelector(".counts").getBoundingClientRect();
      const main = document.querySelector("main").getBoundingClientRect();
      const app = document.querySelector("[data-map-app]").getBoundingClientRect();
      return { top: box.top, y: Math.round(box.top + 20), mainLeft: main.left, mainRight: main.right, appLeft: app.left, appRight: app.right, vw: innerWidth };
    });
    // 20px inside the section's top edge there is only its padding: the stage colour, at the middle and at both window edges.
    const centre = await paintedAt(page, Math.round(where.vw / 2), where.y);
    expect(await paintedAt(page, 0, where.y), `${scheme}: the left edge of the window has the stage colour`).toEqual(centre);
    expect(await paintedAt(page, where.vw - 1, where.y), `${scheme}: the right edge of the window has the stage colour`).toEqual(centre);
    // It is the section's tint, not the page's: just above the section, at the same edge, the page is another colour.
    expect(await paintedAt(page, 0, Math.round(where.top - 10)), `${scheme}: the page around the section is another colour`).not.toEqual(centre);
    expect(await section(page).evaluate((el) => ["Left", "Right"].map((side) => parseFloat(getComputedStyle(el)["border" + side + "Width"])))).toEqual([0, 0]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${scheme}: no sideways scroll`).toBe(true);
    // The content keeps to the page's column: the map and panel sit inside <main>, the tint does not.
    expect(where.appLeft).toBeGreaterThanOrEqual(where.mainLeft);
    expect(where.appRight).toBeLessThanOrEqual(where.mainRight);
  }
});

test("on a wide screen the last row of the breakdown, reached by keyboard, is fully visible above the bottom fade", async ({ page }) => {
  test.skip(isPhone(), "the breakdown scrolls inside the panel on a wide screen only");
  await page.setViewportSize({ width: 1280, height: 900 }); // the panel keeps a few rows in view here
  await openMap(page);
  await openAll(page);
  const region = panel(page).locator(".map-inventory");
  const last = await region.evaluate((el) => {
    const visible = [...el.querySelectorAll("a, button")].filter((n) => n.getClientRects().length);
    const node = visible[visible.length - 1];
    node.setAttribute("data-last-row", "");
    return visible.length;
  });
  expect(last).toBeGreaterThan(3);
  const lastRow = region.locator("[data-last-row]");
  for (let i = 0; i < 80 && !(await lastRow.evaluate((n) => n === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(lastRow).toBeFocused();
  const fade = await region.evaluate((el) => Number.parseFloat(getComputedStyle(el).maskImage.match(/calc\(100% - ([\d.]+)px\)|([\d.]+)px/)?.[1] ?? "20"));
  // Scrolling to the focused row may still be settling; it ends with the row above the fade.
  await expect.poll(async () => {
    const inner = await region.boundingBox();
    const row = await lastRow.boundingBox();
    // The focus ring is part of what the visitor must see, so it counts with the row.
    const ring = await lastRow.evaluate((n) => { const s = getComputedStyle(n); return Number.parseFloat(s.outlineWidth) + Number.parseFloat(s.outlineOffset); });
    return inner.y + inner.height - fade - (row.y + row.height + ring);
  }).toBeGreaterThanOrEqual(-0.5);
});

test("zooming in changes the counts to what is in view, never above the forest's, and the label says so", async ({ page }) => {
  await openMap(page);
  const forest = await figures(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expect(label(page)).toHaveText("In view \u00b7 about");
  await expect(panel(page)).toHaveAttribute("aria-label", "Places in view on the map");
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
  await expect(tiles(page)).toHaveCount(6);
  await reset(page).click();
  await expectForest(page);
  await expect.poll(async () => (await figures(page)).total).toBe(forest.total);
});

// A point on the stage that is bare map: not a town outline, pill, control or the panel.
async function bareMapPoint(page) {
  await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await layerStill(page);
  let point = null;
  await expect.poll(async () => (point = await page.evaluate(() => {
    const r = document.querySelector("[data-town-map]").getBoundingClientRect();
    const panel = document.querySelector("[data-map-panel]").getBoundingClientRect();
    const right = panel.left > r.left + 100 ? panel.left - 20 : r.right - 20;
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
  const k = await scaleOf(page);
  await page.waitForTimeout(400);
  expect(await scaleOf(page)).toBeCloseTo(k, 3);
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
  await expect(label(page)).not.toHaveText("Across the forest"); // part of the forest, or a town that now fills the view
  await settled(page);
  expect((await figures(page)).total).toBeLessThan(forest.total);
  await reset(page).click();
  await expectForest(page);
  await expect.poll(() => scaleOf(page)).toBeCloseTo(k0, 3);
});

test("the chosen town is outlined clearly (3:1 against the stage) and tinted more than a hovered one, still see-through", async ({ page }) => {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await pill(page, "loughton").click();
    await expectTown(page, "loughton");
    await layerStill(page);
    // The fill transitions between states: wait until the chosen town's fill has stopped changing before reading it.
    let last = "";
    await expect.poll(async () => {
      const now = await page.evaluate(() => getComputedStyle(document.querySelector("path.town-map-area.is-selected")).fill);
      const same = now === last; last = now; return same;
    }).toBe(true);
    const result = await page.evaluate(() => {
      const px = (css) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); c.fillStyle = "#000"; c.fillRect(0, 0, 1, 1); c.fillStyle = css; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const alpha = (css) => { const m = css.match(/[\d.]+/g).map(Number); return m.length > 3 ? m[3] : 1; };
      const chosen = document.querySelector("path.town-map-area.is-selected");
      const other = document.querySelector("path.town-map-area:not(.is-selected)");
      other.classList.add("is-hover");
      other.getAnimations().forEach((a) => a.finish()); // jump the hover wash to its end value, not a transition start
      const stage = px(getComputedStyle(document.querySelector("[data-town-map]")).backgroundColor), stroke = px(getComputedStyle(chosen).stroke);
      const a = lum(stage), b = lum(stroke);
      const out = { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), selected: alpha(getComputedStyle(chosen).fill), hover: alpha(getComputedStyle(other).fill) };
      other.classList.remove("is-hover");
      return out;
    });
    expect(result.ratio, `${scheme}: outline against the stage`).toBeGreaterThanOrEqual(3);
    expect(result.selected, `${scheme}: selected is see-through`).toBeLessThan(0.4);
    expect(result.selected, `${scheme}: selected is stronger than hover`).toBeGreaterThan(result.hover);
  }
});

test("at 320px with text doubled the app button wraps instead of clipping and the page does not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openMap(page);
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await pill(page, "buckhurst-hill").focus();
  await page.keyboard.press("Enter");
  await expectTown(page, "buckhurst-hill");
  await layerStill(page);
  const button = cta(page, "app");
  await expect(button).toHaveText("Open Buckhurst Hill in the app");
  await button.scrollIntoViewIfNeeded();
  const fit = await button.evaluate((el) => ({ clippedX: el.scrollWidth - el.clientWidth, clippedY: el.scrollHeight - el.clientHeight, past: el.getBoundingClientRect().right - document.documentElement.clientWidth }));
  expect(fit.clippedX).toBeLessThanOrEqual(1);
  expect(fit.clippedY).toBeLessThanOrEqual(1);
  expect(fit.past).toBeLessThanOrEqual(0.5);
  // Nothing in the map's panel spills past the screen (the site header is not the map's).
  const spill = await page.evaluate(() => [...document.querySelectorAll("[data-map-app] *")].filter((n) => !n.closest("svg") && n.getClientRects().length && n.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).map((n) => n.className || n.tagName));
  expect(spill).toEqual([]);
});

test("panning to another part of the view changes what is counted", async ({ page }) => {
  await openMap(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expect(label(page)).toHaveText("In view \u00b7 about");
  await settled(page);
  const here = await figures(page);
  const before = await shiftOf(page);
  await host(page).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(() => shiftOf(page)).not.toBe(before);
  await settled(page);
  expect((await figures(page)).keys).not.toEqual(here.keys);
});

test("choosing a town on the map shows its badge and its exact figures, and Back, Escape and Show the whole forest all return", async ({ page }) => {
  await openMap(page);
  const inventory = buildInventory();
  for (const slug of ["loughton", "wanstead", "high-beach"]) {
    const town = bySlug(slug);
    await pill(page, slug).click();
    await expectTown(page, slug);
    await settled(page);
    const f = await expectConsistent(page, slug);
    const expected = await page.evaluate((s) => JSON.parse(document.getElementById("townCounts").textContent)[s], slug);
    expect(f.total).toBe(expected.total);
    expect(f.keys).toEqual(expected.keys);
    expect(f.groups).toEqual(expected.groups);
    expect(f.always).toBe(expected.always);
    await expect(cta(page, "app")).toHaveText(`Open ${town.name} in the app`);
    await expect(cta(page, "app")).toHaveAttribute("href", `/places/${slug}/`);
    await expect(panel(page).locator("a[data-cta]")).toHaveCount(1);
    // The chosen town's highlight is see-through, so the forest behind it still shows.
    const alpha = await areas(page).and(page.locator(".is-selected")).first().evaluate((el) => {
      const m = getComputedStyle(el).fill.match(/[\d.]+/g).map(Number);
      return m.length > 3 ? m[3] : 1;
    });
    expect(alpha).toBeLessThan(0.4);
    await expect(tiles(page).and(page.locator(":visible"))).not.toHaveCount(0);
    await expect(back(page)).toBeVisible();
    // Back to the forest, three ways.
    await back(page).click();
    await expectForest(page);
    await pill(page, slug).click();
    await expectTown(page, slug);
    await page.keyboard.press("Escape");
    await expectForest(page);
    await pill(page, slug).click();
    await expectTown(page, slug);
    await reset(page).click();
    await expectForest(page);
    await expect(total(page)).toHaveText(count(inventory.total));
  }
});

test("every town can be chosen on the map and gives its own total", async ({ page }) => {
  await openMap(page);
  for (const town of TOWNS) {
    await pill(page, town.slug).click();
    await expectTown(page, town.slug);
    await expect(total(page)).toHaveText(count(await page.evaluate((s) => JSON.parse(document.getElementById("townCounts").textContent)[s].total, town.slug)));
    await reset(page).click();
    await expectForest(page);
  }
});

test("a town's outline is a target too, and choosing the chosen town again goes back to the forest", async ({ page }) => {
  await openMap(page);
  const point = await pointInTown(page, "epping");
  await page.mouse.click(point.x, point.y);
  await expectTown(page, "epping");
  await pill(page, "epping").click();
  await expectForest(page);
});

// Runs `act` in the page and records the camera and the panel's label on every animation frame until the layer has been still for ten frames.
const recordCamera = (page, act) => page.evaluate(async (actSrc) => {
  const layer = document.querySelector(".map-layer");
  const label = document.querySelector("[data-total-label]");
  const read = () => {
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(layer.style.transform);
    return { k: Number(m[3]), tx: Number(m[1]), ty: Number(m[2]), label: label.textContent };
  };
  const frames = [read()];
  (0, eval)(`(${actSrc})`)();
  let still = 0;
  while (still < 10 && frames.length < 400) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const now = read(), last = frames[frames.length - 1];
    still = now.k === last.k && now.tx === last.tx && now.ty === last.ty ? still + 1 : 0;
    frames.push(now);
  }
  return frames;
}, act.toString());

test("leaving a town eases straight out to the forest: the scale only falls, the view never jumps, and no other town flashes up on the way", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  const exits = {
    "tapping the town again": () => document.querySelector('.map-pill[data-town="epping"]').dispatchEvent(new MouseEvent("click", { bubbles: true })),
    "the panel's Back": () => document.querySelector("[data-map-panel] [data-map-back]").click(),
    "the recentre button": () => document.querySelector(".map-ctl-btn").click(),
    "tapping empty map": () => document.querySelector("[data-town-map] svg").dispatchEvent(new MouseEvent("click", { bubbles: true })),
    "Escape": () => document.querySelector("[data-town-map]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    "the 0 key": () => document.querySelector("[data-town-map]").dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true })),
  };
  for (const [how, act] of Object.entries(exits)) {
    await pill(page, "epping").dispatchEvent("click");
    await expectTown(page, "epping");
    await layerStill(page);
    const frames = await recordCamera(page, act);
    const start = frames[0], end = frames[frames.length - 1];
    const travel = Math.hypot(end.tx - start.tx, end.ty - start.ty);
    expect(frames.length, `${how}: is an animation, not a jump`).toBeGreaterThan(4);
    expect(frames[frames.length - 1].k, `${how}: ends on the whole forest`).toBeLessThan(start.k / 2);
    frames.forEach((f, i) => {
      expect(f.k, `${how}: frame ${i} is no closer in than the town view`).toBeLessThanOrEqual(start.k * 1.001);
      if (i > 0) {
        expect(f.k, `${how}: frame ${i} never zooms back in`).toBeLessThanOrEqual(frames[i - 1].k * 1.001);
        // No single frame covers most of the journey, in position or in zoom (log scale, as the ease travels).
        expect(Math.hypot(f.tx - frames[i - 1].tx, f.ty - frames[i - 1].ty), `${how}: frame ${i} moves smoothly`).toBeLessThanOrEqual(travel * 0.6 + 1);
        expect(Math.abs(Math.log(f.k / frames[i - 1].k)), `${how}: frame ${i} zooms smoothly`).toBeLessThanOrEqual(Math.log(start.k / end.k) * 0.6 + 0.001);
      }
      // The view sweeps over other towns on the way out; the panel stays the forest's and never announces one of them.
      expect(["In Epping", "Across the forest"], `${how}: frame ${i} shows no other town (saw ${f.label})`).toContain(f.label);
    });
    await expectForest(page);
  }
});

test("choosing another town while the exit is still easing lands on that town, with no stuck forest state", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openMap(page, { calm: false });
  await pill(page, "epping").dispatchEvent("click");
  await expectTown(page, "epping");
  await layerStill(page);
  await page.evaluate(() => document.querySelector("[data-map-panel] [data-map-back]").click());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await pill(page, "loughton").dispatchEvent("click");
  await expectTown(page, "loughton");
  await layerStill(page);
  await expectTown(page, "loughton");
  // The panel still follows the view afterwards: leaving again reaches the forest.
  await reset(page).click();
  await expectForest(page);
});

test("with reduced motion, leaving a town shows the forest straight away", async ({ page }) => {
  await openMap(page);
  await pill(page, "epping").dispatchEvent("click");
  await expectTown(page, "epping");
  await page.evaluate(() => document.querySelector("[data-map-panel] [data-map-back]").click());
  await expectForest(page);
  await expect(label(page)).toHaveText("Across the forest");
});

// Every group tile, sub-category and the facilities row, as { name, href } (hidden rows included: they keep their link).
async function panelLinks(page) {
  return panel(page).evaluate((el) => {
    const read = (a) => ({ href: a.getAttribute("href"), name: a.textContent.replace(/\s+/g, " ").trim() });
    return {
      groups: Object.fromEntries([...el.querySelectorAll("[data-inventory-group]")].map((g) => [g.dataset.inventoryGroup, read(g.querySelector("h3 a"))])),
      keys: Object.fromEntries([...el.querySelectorAll("[data-inventory-key]")].map((r) => [r.dataset.inventoryKey, read(r.querySelector("dt a"))])),
      facilities: read(el.querySelector("[data-inventory-always-link]")),
    };
  });
}

// The route table: a town links to its own category page where the app has one (townCounts pages), everything else to /nearby/<slug>/.
async function expectEveryCategoryLinks(page, slug) {
  const grid = require("../../assets/home/place-grid.json");
  const towns = await page.evaluate(() => JSON.parse(document.getElementById("townCounts").textContent));
  const pages = (slug && towns[slug].pages) || {};
  const expected = (key) => pages[key] || `/nearby/${key.replace(/_/g, "-")}/`;
  const links = await panelLinks(page);
  const gridKeys = grid.keys.filter((key) => key !== "always");
  expect(Object.keys(links.keys).sort()).toEqual([...gridKeys].sort());
  for (const key of gridKeys) expect(links.keys[key].href, `${slug || "forest"} ${key}`).toBe(expected(key));
  expect(Object.keys(links.groups).sort()).toEqual([...new Set(Object.values(grid.groups))].filter((g) => g !== "always").sort());
  for (const key of Object.keys(links.groups)) expect(links.groups[key].href, `${slug || "forest"} ${key} group`).toBe(expected(key));
  expect(links.facilities.href).toBe(slug ? `/places/${slug}/nearby/` : "/nearby");
  // Nothing is a dead link.
  for (const link of [...Object.values(links.groups), ...Object.values(links.keys), links.facilities]) expect(link.href).toMatch(/^\/(nearby|places)(\/|$)/);
}

test("every group, category and the facilities row is a link into the app, whole forest or one town", async ({ page }) => {
  await openMap(page);
  await expectEveryCategoryLinks(page, "");
  await zoomIn(page, 4);
  await expect(label(page)).toHaveText("In view \u00b7 about");
  await expectEveryCategoryLinks(page, "");
  await reset(page).click();
  await expectForest(page);
  for (const slug of ["loughton", "wanstead"]) {
    await pill(page, slug).click();
    await expectTown(page, slug);
    await settled(page);
    await expectEveryCategoryLinks(page, slug);
    await reset(page).click();
    await expectForest(page);
  }
  await expectEveryCategoryLinks(page, "");
});

test("a town's pubs link to its own page, a category without one goes to the forest-wide page, and empty categories are hidden", async ({ page }) => {
  await openMap(page);
  await pill(page, "loughton").click();
  await expectTown(page, "loughton");
  await openAll(page);
  await expect(page.locator('[data-inventory-key="pubs"] dt a')).toHaveAttribute("href", "/places/loughton/pubs/");
  await expect(page.locator('[data-inventory-group="history"] h3 a')).toHaveAttribute("href", "/places/loughton/history/");
  await expect(page.locator('[data-inventory-key="trees"] dt a')).toHaveAttribute("href", "/nearby/trees/");
  await expect(page.locator('[data-inventory-key="national_rail"]')).toBeHidden();
  await reset(page).click();
  await expectForest(page);
  await expect(page.locator('[data-inventory-key="pubs"] dt a')).toHaveAttribute("href", "/nearby/pubs/");
});

test("clicking a group, a category or the facilities row goes to that app page", async ({ page }) => {
  // The app is not loaded: any app route is answered with a stub and the address is what is checked.
  await page.route((url) => /^\/(nearby|places)\//.test(url.pathname) || url.pathname === "/nearby", (route) => route.fulfill({ contentType: "text/html", body: "<title>app</title>" }));
  await openMap(page);
  // Every group is opened, and again after each reload.
  const click = async (locator, path) => {
    await openAll(page);
    await locator.click();
    await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}$`));
    await page.goBack();
    await nearMap(page);
    await expect(pills(page)).toHaveCount(TOWNS.length);
  };
  await click(panel(page).getByRole("link", { name: /^Nature/ }), "/nearby/nature/");
  await click(panel(page).locator('[data-inventory-key="trees"] dt a'), "/nearby/trees/");
  await click(tiles(page).first().locator("h3 a"), "/nearby/nature/");
  await click(panel(page).locator("[data-inventory-always-link]"), "/nearby");
  await pill(page, "loughton").click();
  await expectTown(page, "loughton");
  await click(panel(page).locator('[data-inventory-key="pubs"] dt a'), "/places/loughton/pubs/");
});

test("pointing at or tabbing to a town shows its name and total", async ({ page }) => {
  test.skip(isPhone(), "pointer hover");
  await openMap(page);
  await pill(page, "loughton").hover();
  await expect(page.locator(".map-tip")).toHaveClass(/is-on/);
  await expect(page.locator(".map-tip-text")).toHaveText(`Loughton \u00b7 ${count(bySlug("loughton") && await page.evaluate(() => JSON.parse(document.getElementById("townCounts").textContent).loughton.total))}`);
  await expect(page.locator('path.town-map-area[data-town="loughton"]')).toHaveClass(/is-hover/);
  await page.mouse.move(0, 0);
  await expect(page.locator(".map-tip")).not.toHaveClass(/is-on/);
});

test("each town's pill is a 44px button that says what it holds, and the buttons run north to south", async ({ page }) => {
  await openMap(page);
  const all = await pills(page).evaluateAll((nodes) => nodes.map((n) => ({
    slug: n.dataset.town, role: n.getAttribute("role"), pressed: n.getAttribute("aria-pressed"), name: n.getAttribute("aria-label"),
    hit: n.querySelector(".pill-hit").getBoundingClientRect().height, y: n.getBoundingClientRect().top
  })));
  expect(all.map((p) => p.slug).sort()).toEqual(TOWNS.map((t) => t.slug).sort());
  for (const p of all) {
    expect(p.role).toBe("button");
    expect(p.pressed).toBe("false");
    expect(p.hit, `${p.slug} hit area`).toBeGreaterThanOrEqual(44);
    expect(p.name).toMatch(new RegExp(`^${bySlug(p.slug).name}, [\\d,]+ places$`));
  }
  const ys = all.map((p) => p.y);
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
});

test("the keyboard operates the map: tab to a town and press Enter, arrows pan, plus and minus zoom, zero and Escape go back to the forest", async ({ page }) => {
  await openMap(page);
  await host(page).focus();
  await page.keyboard.press("Tab");
  // The first stop is the northernmost town, with a visible focus ring.
  await expect(pill(page, "epping")).toBeFocused();
  const ring = (slug) => pill(page, slug).locator(".pill-bg").evaluate((el) => parseFloat(getComputedStyle(el).strokeWidth));
  expect(await ring("epping")).toBeGreaterThan(await ring("loughton"));
  await page.keyboard.press("Enter");
  await expectTown(page, "epping");
  await page.keyboard.press("Escape");
  await expectForest(page);
  await host(page).focus();
  const k0 = await scaleOf(page);
  await page.keyboard.press("+");
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(k0);
  await expect(label(page)).toHaveText("In view \u00b7 about");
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
  await pill(page, "chingford").focus();
  await page.keyboard.press("Space");
  await expectTown(page, "chingford");
});

test("the map's buttons are 44px, named, and the whole forest cannot be lost", async ({ page }) => {
  await openMap(page);
  await expect(page.getByRole("button", { name: /^Zoom (in|out)$/ })).toHaveCount(0);
  const box = await reset(page).boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await expect(reset(page)).toHaveAttribute("aria-disabled", "true");
  const home = await scaleOf(page);
  await zoomOut(page); // already the whole forest: nothing happens
  expect(await scaleOf(page)).toBeCloseTo(home, 3);
  await zoomIn(page);
  await zoomIn(page);
  await host(page).focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  // Some town is still in view however far the visitor pans.
  await expect.poll(async () => page.evaluate(() => {
    const box = document.querySelector("[data-town-map]").getBoundingClientRect();
    return [...document.querySelectorAll(".town-map-area")].some((a) => { const r = a.getBoundingClientRect(); return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom; });
  })).toBe(true);
});

test("the panel is the same size and place whether the view is the forest, part of it, or a town", async ({ page }) => {
  await openMap(page);
  const box = async () => panel(page).boundingBox();
  const forest = await box();
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await expect(label(page)).toHaveText("In view \u00b7 about");
  const inView = await box();
  await reset(page).click();
  await pill(page, "wanstead").click();
  await expectTown(page, "wanstead");
  const wanstead = await box();
  await reset(page).click();
  await pill(page, "high-beach").click();
  await expectTown(page, "high-beach");
  const busy = await box();
  for (const other of [inView, wanstead, busy]) expect(other).toEqual(forest);
  // Nothing else on the page moves either.
  expect((await host(page).boundingBox()).height).toBeGreaterThan(300);
});

test("nothing is announced until the visitor changes the view, then one polite summary follows", async ({ page }) => {
  await openMap(page);
  await expect(page.locator("[data-map-live]")).toHaveText("");
  await expect(page.locator("[data-map-live]")).toHaveAttribute("aria-live", "polite");
  await pill(page, "loughton").click();
  await expect(page.locator("[data-map-live]")).toHaveText(/^Loughton selected\. 12,956 places\.$/);
  await zoomOut(page);
  await reset(page).click();
  await expect(page.locator("[data-map-live]")).toHaveText(/^Showing the whole forest, [\d,]+ places\.$/);
});

test("changing the view never changes the panel's height or wraps a line: figures keep their rows", async ({ page }) => {
  await openMap(page);
  await openAll(page);
  // Every row that carries a figure, with its height and the number of text lines it is laid out on.
  const rows = () => panel(page).evaluate((root) => {
    const lines = (node) => { const lh = parseFloat(getComputedStyle(node).lineHeight) || parseFloat(getComputedStyle(node).fontSize) * 1.2; return Math.round(node.getBoundingClientRect().height / lh); };
    const sel = [".map-count", ".inventory-total", ".inventory-total strong", ".map-count-label", ".inventory-group", ".inventory-group h3 > a", ".inventory-group h3 > a > strong", ".inventory-group dl > div", ".inventory-group dd", ".inventory-always"];
    const out = { panel: Math.round(root.getBoundingClientRect().height) };
    for (const s of sel) out[s] = [...root.querySelectorAll(s)].filter((n) => n.getClientRects().length).map((n) => [Math.round(n.getBoundingClientRect().height), lines(n)].join("/"));
    return out;
  });
  const forest = await rows();
  for (const [selector, line] of Object.entries(forest)) if (selector.endsWith("strong") || selector.endsWith("dd")) for (const entry of line) expect(entry.split("/")[1], `${selector} is one line`).toBe("1");
  await zoomIn(page, 4);
  await expect(label(page)).toHaveText("In view \u00b7 about");
  await settled(page);
  const inView = await rows();
  expect(inView.panel).toBe(forest.panel);
  for (const selector of Object.keys(forest)) {
    if (selector === "panel") continue;
    expect(inView[selector], `${selector} keeps its height and line count in view`).toEqual(forest[selector]);
  }
  await reset(page).click();
  await pill(page, "high-beach").click();
  await expectTown(page, "high-beach");
  await settled(page);
  const town = await rows();
  if (!isPhone()) expect(town.panel).toBe(forest.panel); // the phone sheet flows, and a town hides its empty categories
  for (const selector of [".inventory-total", ".inventory-total strong", ".inventory-always", ".inventory-group h3 > a"]) expect(town[selector], selector).toEqual(forest[selector]);
});

test("the figures settle at the view's own counts, tweened briefly and instantly under reduced motion", async ({ page }) => {
  await openMap(page, { calm: false });
  await pill(page, "loughton").click();
  await expect(total(page)).toHaveText("12,956");
  await reset(page).click();
  await expect(total(page)).toHaveText(count(buildInventory().total));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await pill(page, "loughton").click();
  // Reduced motion: no tween, the view is the town on the next frame.
  await expect(total(page)).toHaveText("12,956", { timeout: 1000 });
});

test("without JavaScript the section is the whole-forest summary, its categories and the town links, with no buttons or empty map box", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "What\u2019s on the map" })).toBeVisible();
    await expect(list(page)).toBeVisible();
    await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
    for (const town of TOWNS) await expect(list(page).getByRole("link", { name: `Places in ${town.name}` })).toHaveAttribute("href", `/places/${town.slug}/`);
    await expect(host(page)).toBeHidden();
    await expect(page.locator("[data-town-map] *")).toHaveCount(0);
    await expect(section(page).getByRole("button")).toHaveCount(0);
    await expect(total(page)).toBeVisible();
    await expect(label(page)).toHaveText("Across the forest");
    // Every group is a tile with its breakdown on show (there is no button to open it), and no sub-category icon row.
    await expect(section(page).locator('[data-inventory-group="food"]').getByRole("link", { name: "Pubs & bars" })).toBeVisible();
    await expect(section(page).locator(".inventory-toggle, .inventory-subicons")).toHaveCount(0);
    await expect(cta(page, "app")).toBeVisible();
    for (const link of await list(page).getByRole("link").all()) {
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  } finally {
    await context.close();
  }
});

test("the forest's woodland is drawn behind the towns, decorative and out of the way of taps", async ({ page }) => {
  await openMap(page);
  const forest = page.locator("[data-town-map] svg path.map-forest");
  await expect(forest).toHaveCount(1);
  await expect(forest).toHaveAttribute("aria-hidden", "true");
  const box = await forest.boundingBox();
  expect(box.width * box.height).toBeGreaterThan(10_000);
  // It sits under the towns in the same zoom layer, and a tap on a town still reaches the town.
  const order = await page.locator("[data-town-map] .map-layer > *").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("class")));
  expect(order[0]).toBe("map-forest");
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
  await expect(pills(page)).toHaveCount(TOWNS.length);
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
  await expect(pills(page)).toHaveCount(TOWNS.length);
  await expect(host(page)).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("[data-town-map] svg path.map-forest")).toHaveCount(0);
  release();
  const forest = page.locator("[data-town-map] svg path.map-forest");
  await expect(forest).toHaveCount(1);
  expect(await page.locator("[data-town-map] .map-layer > *").evaluateAll((nodes) => nodes[0].getAttribute("class"))).toBe("map-forest");
  await expect(areas(page)).toHaveCount(TOWNS.length);
});

for (const [name, url] of [["town outlines", "**/data/towns.json"], ["place grid", "**/assets/home/place-grid.json"]]) {
  test(`when the ${name} cannot be loaded only the map is lost: the summary stays and the town links come back`, async ({ page }) => {
    await page.route(url, (route) => route.fulfill({ status: 500, body: "down" }));
    await page.goto("/");
    await nearMap(page);
    await expect(host(page)).toHaveText(MAP_FAILED);
    await expect(pills(page)).toHaveCount(0);
    await expect(total(page)).toHaveText(count(buildInventory().total));
    await expect(list(page)).toBeVisible();
    await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
    await expect(cta(page, "app")).toBeVisible();
    await expect(tiles(page)).toHaveCount(6);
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
  await expect(host(page)).toHaveText(MAP_FAILED);
  await expect(list(page)).toBeVisible();
  await expect(panel(page)).toHaveAttribute("aria-label", "Places across the forest");
});

test("on a wide screen the wheel scrolls the page and only Ctrl + wheel zooms the map, with a hint", async ({ page }) => {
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
  await expect(label(page)).toHaveText("In view \u00b7 about");
});

test("dragging the map with the mouse pans it once zoomed in, and the drag does not choose a town", async ({ page }) => {
  test.skip(isPhone(), "pointer");
  await openMap(page);
  await zoomIn(page, 4); // four steps leave any one town behind, so the view is just part of the forest
  await settled(page);
  const before = await shiftOf(page);
  // The drag starts on a town's outline, so a drag that ends over the town would choose it if it were not swallowed.
  await dragMapWithMouse(page);
  expect(await shiftOf(page)).not.toBe(before);
  await expect(back(page)).toBeHidden();
  await expect(label(page)).toHaveText("In view \u00b7 about");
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
  await expect(label(page)).toHaveText("In view \u00b7 about");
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

test("phone: tapping a town's pill chooses it without switching gestures on", async ({ page }) => {
  test.skip(!isPhone(), "touch");
  await openMap(page);
  await host(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
  const box = await pill(page, "loughton").boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expectTown(page, "loughton");
  await expect(explore(page)).toBeVisible();
  await expect(done(page)).toBeHidden();
  await expect(host(page)).toHaveCSS("touch-action", "pan-y");
});

test("phone: opening the tiles shows every group's breakdown inside the sheet, so the page grows and nothing scrolls inside it", async ({ page }) => {
  test.skip(!isPhone(), "phone sheet");
  await openMap(page);
  await expect(toggleOf(page, "nature")).toHaveAttribute("aria-expanded", "false");
  const closed = await panel(page).boundingBox();
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await toggleOf(page, "nature").scrollIntoViewIfNeeded();
  await openAll(page);
  await expect(toggleOf(page, "nature")).toHaveAttribute("aria-expanded", "true");
  for (const group of buildInventory().groups) {
    await expect(page.locator(`[data-inventory-group="${group.key}"]`)).toBeVisible();
    for (const sub of group.subfilters.filter((s) => s.count > 0)) await expect(page.locator(`[data-inventory-key="${sub.key}"]`)).toBeVisible();
  }
  expect((await panel(page).boundingBox()).height).toBeGreaterThan(closed.height + 200);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(pageHeight + 200);
  // No inner scroll area: the breakdown is as tall as its content, and the sheet's figures still add up.
  const inner = await panel(page).locator(".map-inventory").evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, overflow: getComputedStyle(el).overflowY }));
  expect(inner.scroll).toBeLessThanOrEqual(inner.client + 1);
  expect(inner.overflow).not.toMatch(/auto|scroll/);
  await expectConsistent(page, "sheet");
  // A swipe in the open sheet scrolls the page.
  const sheet = await panel(page).locator(".map-inventory").boundingBox();
  const vh = page.viewportSize().height;
  await page.evaluate((y) => window.scrollTo(0, y), sheet.y + (await scrollY(page)) - vh / 2);
  const y0 = await scrollY(page);
  await gesture(page, [{ from: { x: 200, y: vh - 120 }, to: { x: 200, y: 140 } }]);
  await expect.poll(() => scrollY(page)).toBeGreaterThan(y0 + 40);
});

for (const width of [320, 360, 390, 430]) {
  test(`phone width ${width}px: the sheet and map never overflow sideways, in the forest, a town and with the categories open`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openMap(page);
    const noOverflow = async (what) => {
      const result = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        spill: [...document.querySelectorAll("[data-map-app] *")].filter((n) => {
          if (n.closest("svg") || !n.getClientRects().length) return false;
          const r = n.getBoundingClientRect();
          return r.right > document.documentElement.clientWidth + 0.5;
        }).map((n) => n.className || n.tagName).slice(0, 5)
      }));
      expect(result.doc, `${what}: page overflow`).toBeLessThanOrEqual(0);
      expect(result.spill, `${what}: elements past the screen edge`).toEqual([]);
    };
    await noOverflow("forest");
    // By keyboard: at 320px neighbouring pills' 44px targets touch, and this test is about layout, not aim.
    await pill(page, "buckhurst-hill").focus();
    await page.keyboard.press("Enter");
    await expectTown(page, "buckhurst-hill");
    await noOverflow("town");
    await openAll(page);
    await noOverflow("open");
    await reset(page).click();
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
    await expect(tiles(page)).toHaveCount(6);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-forest-${scheme}.png`);
  });

  test(`snapshot: homepage whats on the map, partly zoomed in view, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await zoomIn(page);
    await zoomIn(page);
    await expect(label(page)).toHaveText("In view \u00b7 about");
    await settleMap(page);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-in-view-${scheme}.png`);
  });

  test(`snapshot: homepage whats on the map, town selected, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await pill(page, "loughton").click();
    await expectTown(page, "loughton");
    await settleMap(page);
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-town-${scheme}.png`);
  });
}

test("snapshot: homepage whats on the map, town with no veteran trees", async ({ page }) => {
  await openMap(page);
  await pill(page, "wanstead").click();
  await expectTown(page, "wanstead");
  await settleMap(page);
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-town-without-trees.png");
});

for (const scheme of ["light", "dark"]) {
  test(`snapshot: homepage whats on the map, categories expanded, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openMap(page);
    await toggleOf(page, "food").click();
    await toggleOf(page, "nature").click();
    await expect(page.locator('[data-inventory-group="food"]').getByRole("link", { name: "Pubs & bars" })).toBeVisible();
    await readyToShoot(page);
    await expect(section(page)).toHaveScreenshot(`homepage-whats-on-the-map-categories-open-${scheme}.png`);
  });
}

test("opening a category keeps the tiles in reading order and its focus ring inside the panel", async ({ page }) => {
  await openMap(page);
  const second = page.locator(".inventory-group").nth(1).locator(".inventory-toggle");
  await second.scrollIntoViewIfNeeded();
  await second.focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveAttribute("aria-expanded", "true");
  const boxes = await page.locator(".inventory-group h3 > a").evaluateAll((links) => links.map((a) => { const r = a.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left)]; }));
  for (let i = 1; i < boxes.length; i++) {
    const [pt, pl] = boxes[i - 1];
    const [t, l] = boxes[i];
    expect(t > pt + 1 || (Math.abs(t - pt) <= 1 && l > pl), `tile ${i} follows tile ${i - 1}`).toBe(true);
  }
  const r = await second.evaluate((el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, vh: innerHeight }; });
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.bottom).toBeLessThanOrEqual(r.vh);
  const first = page.locator(".inventory-group").first().locator(".inventory-toggle");
  const last = page.locator(".inventory-group").last().locator(".inventory-toggle");
  const scroller = page.locator(".map-inventory");
  for (const toggle of [first, last]) {
    await toggle.focus();
    const inside = await toggle.evaluate((el) => {
      const b = el.getBoundingClientRect();
      const c = el.closest(".map-inventory").getBoundingClientRect();
      return b.left - 5 >= c.left && b.right + 5 <= c.right;
    });
    // Only the desktop panel scrolls (and so can clip); on the phone the sheet flows with the page.
    if (await scroller.evaluate((el) => getComputedStyle(el).overflowY === "auto")) expect(inside).toBe(true);
  }
});

test("snapshot: homepage whats on the map, phone gestures on", async ({ page }) => {
  test.skip(!isPhone(), "phone");
  await openMap(page);
  await explore(page).click();
  await expect(done(page)).toBeVisible();
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-explore-on.png");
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
  await expect(host(page)).toHaveText(MAP_FAILED);
  await readyToShoot(page);
  await expect(section(page)).toHaveScreenshot("homepage-whats-on-the-map-unavailable.png");
});

test("keyboard Back from a town leaves focus in the map, not lost", async ({ page }) => {
  test.skip(isPhone(), "keyboard");
  await openMap(page);
  await pill(page, "loughton").focus();
  await page.keyboard.press("Enter");
  await expectTown(page, "loughton");
  await back(page).focus();
  await page.keyboard.press("Enter");
  await expectForest(page);
  const where = await page.evaluate(() => {
    const el = document.activeElement;
    return { inSection: !!el.closest("section.counts"), isBody: el === document.body, town: el.closest && el.closest(".map-pill") && el.closest(".map-pill").dataset.town };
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
  await expect(host(page)).toHaveText(MAP_FAILED);
  await expect(list(page)).toBeVisible();
  await expect(list(page).getByRole("link")).toHaveCount(TOWNS.length);
});

test("phone: the group tiles sit two to a row under the map and each header link and button is reached by keyboard", async ({ page }) => {
  test.skip(!isPhone(), "the sheet sits under the map on phones");
  await openMap(page);
  const boxes = await tiles(page).evaluateAll((all) => all.map((t) => { const r = t.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; }));
  expect(boxes.length).toBe(6);
  expect(new Set(boxes.map((b) => b[0])).size).toBe(2); // two columns
  const map = await host(page).boundingBox();
  expect(boxes[0][1]).toBeGreaterThan(map.y + map.height); // under the map
  await page.locator('[data-inventory-group="nature"] h3 a').focus();
  await page.keyboard.press("Tab");
  await expect(toggleOf(page, "nature")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-inventory-group="food"] h3 a')).toBeFocused();
});

test("a tile's button keeps its name and reports open or shut through aria-expanded", async ({ page }) => {
  await openMap(page);
  const button = toggleOf(page, "transport");
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(button).toHaveAccessibleName("Transport categories");
  await expect(button).toHaveAttribute("aria-controls", "inventory-transport");
  await expect(page.locator("#inventory-transport")).toBeVisible();
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toHaveAccessibleName("Transport categories");
});

test.describe("a touchscreen laptop (wide, mouse primary, touch present)", () => {
  test.use({ hasTouch: true });
  test("a vertical touch swipe on the inactive map scrolls the page", async ({ page }) => {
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

    // A mouse on this same hybrid still drags the map without Explore.
    await host(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await zoomIn(page, 4);
    await settled(page);
    const before = await shiftOf(page);
    await dragMapWithMouse(page);
    expect(await shiftOf(page)).not.toBe(before);
  });
});
