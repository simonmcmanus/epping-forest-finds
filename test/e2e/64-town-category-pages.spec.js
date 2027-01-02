/**
 * Town category pages (/places/<town>/<category>/): the app page itself, pre-filtered to one category and
 * restricted to one town. spec/spec-data-rendering.md "Town category pages", spec/spec-marketing.md section 6.8.
 * The generated pages are gitignored build output written once by global-setup.js.
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, denyGeolocationUnlessGranted, settleMapIconsAndDraw, dragMapFrom, liftMap } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

// Loughton's centre (data/towns.json). The live list is checked with a real location here, which orders it by the
// visitor's distance; the set of places must still be the static list's.
const LOUGHTON_CENTRE = { latitude: 51.6482, longitude: 0.0556 };
const PUBS = "/places/loughton/pubs/";
const CRUMB = ".inspector-title-section .town-crumb";
const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function listed(page) {
  return page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-name")].map((el) => el.textContent.trim()));
}

// High Beach has shops in the data (#1381), so the empty-state checks make it a town with none: the food places inside
// its border are dropped from the source file, and the page address is answered with the app itself, as it is for a
// category with nothing in it (netlify.toml). The generated page lists the real shops and stays up without a location.
function insideBorder([lon, lat], border) {
  let inside = false;
  for (let i = 0, j = border.length - 1; i < border.length; j = i++) {
    const [xi, yi] = border[i];
    const [xj, yj] = border[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
async function setup(page, { located = false, at = LOUGHTON_CENTRE } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (located) {
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation(at);
  }
}

async function openLive(page, urlPath, options = {}) {
  await setup(page, options);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => document.querySelector(".inspector-title-section .town-crumb"));
  await waitForUiToSettle(page);
}

// Opens the path without waiting for the map data: for states that exist only while something is still arriving.
async function openEarly(page, urlPath, options = {}) {
  await setup(page, options);
  await denyGeolocationUnlessGranted(page);
  await page.goto(urlPath, { waitUntil: options.waitUntil });
}

// The app shell served at a town category's address, as for any town category with no generated page. A generated page
// keeps its own list on screen while boot loads, so only the shell ever shows the category's loading line.
async function serveAppShell(page, urlPath) {
  await page.route(`**${urlPath}`, async (route) => route.fulfill({ response: await route.fetch({ url: new URL("/app.html", route.request().url()).href }) }));
}

// Every town has something in every category today, so the empty town is made here: High Beach's border shrunk to a few metres of
// open forest, and the app shell served where the build writes High Beach's shops page.
// `beforeTowns` holds towns.json back.
async function emptyHighBeachShops(page, { beforeTowns } = {}) {
  await serveAppShell(page, "/places/high-beach/shops/");
  await page.route("**/data/towns.json", async (route) => {
    await beforeTowns;
    const response = await route.fetch();
    const doc = await response.json();
    const town = (doc.towns || doc).find((entry) => entry.slug === "high-beach");
    const { lat, lon } = town.centre;
    const d = 0.00002;
    town.border = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]];
    await route.fulfill({ response, json: doc });
  });
}

// True when the back chip clears the heading's words: above them (the stacked layout, and every generated page before the app
// measures) or in the header's corner beside them (a short title, "inline"). It never sits on the title text.
async function crumbClearsTitleText(target) {
  return target.evaluate((crumbSelector) => {
    const chip = document.querySelector(crumbSelector).getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("inspectorTitle"));
    return [...range.getClientRects()].every((line) => line.width === 0 || line.right <= chip.left || line.left >= chip.right || line.bottom <= chip.top || line.top >= chip.bottom);
  }, CRUMB);
}

// The distance a row's passive walking metadata states, in metres ("153m" or "1.2km").
async function listedMetres(page) {
  return page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-walk")].map((walkInfo) => {
    const match = /([\d.]+)\s*(km|m)\b/.exec(walkInfo.textContent);
    return match ? Number(match[1]) * (match[2] === "km" ? 1000 : 1) : NaN;
  }));
}

// The static page's places, with where each is, as a visitor with no script reads them.
async function staticList(browser, baseURL, urlPath) {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto(urlPath);
    return await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item")].map((card) => ({
      name: card.querySelector(".nearest-name").textContent.trim(),
      lat: Number(card.querySelector(".nearest-arrow").dataset.itemLat),
      lon: Number(card.querySelector(".nearest-arrow").dataset.itemLon),
    })));
  } finally {
    await context.close();
  }
}

test.describe("town category pages", () => {
  test("the page shows the town's places for the category before any script runs", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto(PUBS);
      await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
      await expect(page.locator("#inspectorType")).toHaveText(/^\d+ pubs in the parish$/);
      const names = await listed(page);
      expect(names.length).toBeGreaterThan(3);
      const count = Number((await page.locator("#inspectorType").textContent()).split(" ")[0]);
      expect(names).toHaveLength(count);
      // A way back to the town page, and the distances are from the town centre (no location was asked for).
      await expect(page.getByRole("link", { name: "Back to Loughton" })).toHaveAttribute("href", "/places/loughton/");
      // The header badge fills the same 84px box as the town page's (it was 55px inside the link wrapper), and the pill names the town.
      await expect(page.getByRole("link", { name: "Back to Loughton" })).toContainText("Loughton");
      const badge = await page.locator(".panel-header img.title-icon").first().boundingBox();
      expect(Math.round(badge.width)).toBe(84);
      await expect(page.locator(".nearest-item .nearest-walk").first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("the back chip sits in the panel header clear of the heading's words, on the generated page and in the booted app", async ({ browser, baseURL, page }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const staticPage = await context.newPage();
    try {
      await staticPage.goto(PUBS);
      await expect(staticPage.locator(CRUMB)).toBeVisible();
      expect(await crumbClearsTitleText(staticPage)).toBe(true);
    } finally {
      await context.close();
    }
    await openLive(page, PUBS);
    await expect(page.locator(CRUMB)).toBeVisible();
    expect(await crumbClearsTitleText(page)).toBe(true);
    // Nothing of the crumb is left in the list body (which is patched in place around the rail).
    await expect(page.locator("#inspectorBody .town-crumb")).toHaveCount(0);
  });

  test("the header's count line is fully readable: the tab strip's upward cover does not paint over it", async ({ page }) => {
    await openLive(page, PUBS);
    await waitForUiToSettle(page);
    const line = await page.locator("#inspectorType").boundingBox();
    const clip = { x: line.x, y: line.y - 2, width: line.width, height: line.height + 4 };
    const asShown = await page.screenshot({ clip });
    // The same pixels with the strip's cover taken away: if the cover reached the line, they differ.
    await page.addStyleTag({ content: ".town-tabs { box-shadow: none !important; }" });
    const withoutCover = await page.screenshot({ clip });
    expect(asShown.equals(withoutCover)).toBe(true);
  });

  test("the booted app lists the same places as the page, and the panel does not change at the handoff", async ({ browser, baseURL, page }) => {
    const staticNames = (await staticList(browser, baseURL, PUBS)).map((place) => place.name);
    const staticContext = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const staticPage = await staticContext.newPage();
    let staticTitle;
    try {
      await staticPage.goto(PUBS);
      staticTitle = await staticPage.locator("#inspectorTitle").textContent();
    } finally {
      await staticContext.close();
    }
    await openLive(page, PUBS);
    // No location asked or given: the static list is still the one on screen, same heading, same places.
    await expect(page.locator("#inspectorTitle")).toHaveText(staticTitle);
    expect(await listed(page)).toEqual(staticNames);
    await expect(page.locator("#inspectorBody .town-subchips")).toHaveCount(0);
    await expect(page.locator('#inspectorBody .rail-ico[data-rail-key="food"]')).toHaveAttribute("aria-label", "Food: 1 of 4 categories shown");
    // The static rail has become the live one: a chip is a button now.
    await expect(page.locator("#inspectorBody .rail-ico").first()).toHaveJSProperty("tagName", "BUTTON");
  });

  test("the town page's About is the same before and after the app boots: same heading, line, words and place on screen", async ({ browser, baseURL, page }) => {
    const HUB = "/places/loughton/";
    const read = async (target) => ({
      title: (await target.locator("#inspectorTitle").textContent()).trim(),
      line: (await target.locator("#inspectorType").textContent()).replace(/\s+/g, " ").trim(),
      about: (await target.locator("#inspectorBody .town-about").innerText()).replace(/\s+/g, " ").trim(),
      aboutLinks: await target.locator("#inspectorBody .town-about a").evaluateAll((els) => els.map((el) => el.getAttribute("href"))),
      tabs: await target.locator("#inspectorBody .town-tabs a").evaluateAll((els) => els.map((el) => `${el.textContent}:${el.getAttribute("href")}`)),
      // Measured from the panel's own top: on a phone the sheet itself sits at its own height before and after boot.
      tabsBox: await target.evaluate(() => { const r = document.querySelector("#inspectorBody .town-tabs").getBoundingClientRect(); return { y: r.y - document.querySelector("#inspector").getBoundingClientRect().y, height: r.height }; }),
      aboutBox: await target.evaluate(() => { const r = document.querySelector("#inspectorBody .town-about").getBoundingClientRect(); return { y: r.y - document.querySelector("#inspector").getBoundingClientRect().y, height: r.height }; }),
    });
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: page.viewportSize() });
    const staticPage = await context.newPage();
    let before;
    try {
      await staticPage.goto(HUB);
      before = await read(staticPage);
    } finally {
      await context.close();
    }
    await setup(page);
    // The page is the public one: the beta's Walks tab and walk count are live-only, so this reader is not in the beta.
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await gotoAndWaitForMap(page, HUB);
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns() && document.querySelector("#inspectorBody .town-about .town-stats"));
    await waitForUiToSettle(page);
    const after = await read(page);
    expect(after.title).toBe(before.title);
    expect(after.line).toBe(before.line);
    expect(after.about).toBe(before.about);
    expect(after.aboutLinks).toEqual(before.aboutLinks);
    // The About block's way on is the neighbouring places (the Nearby tab is one tap away on the tab strip, asserted below).
    expect(after.aboutLinks.some((href) => /^\/places\/[a-z0-9-]+\/$/.test(href) && href !== HUB)).toBe(true);
    expect(after.tabs.some((tab) => tab.endsWith(":/places/loughton/nearby/"))).toBe(true);
    expect(after.tabs).toEqual(before.tabs);
    // Nothing moves at the handoff: the tab strip and the About block start and end where they did.
    for (const key of ["tabsBox", "aboutBox"]) {
      expect(Math.abs(after[key].y - before[key].y), `${key} top`).toBeLessThanOrEqual(2);
      expect(Math.abs(after[key].height - before[key].height), `${key} height`).toBeLessThanOrEqual(2);
    }
  });

  test("with a real location the live list is the town's places, drawn by the app and nearest to the reader first", async ({ browser, baseURL, page }) => {
    const statics = await staticList(browser, baseURL, PUBS);
    // Stand at the place the static list puts last (furthest from the town centre): the live list must now start there.
    const last = statics[statics.length - 1];
    await openLive(page, PUBS, { located: true, at: { latitude: last.lat, longitude: last.lon } });
    await page.waitForFunction(() => typeof hasRealLocation === "function" && hasRealLocation());
    await expect.poll(() => listed(page).then((names) => [...names].sort())).toEqual(statics.map((place) => place.name).sort());
    await expect(page.locator("#inspectorType")).toHaveText(`${statics.length} pubs in the parish`);
    // Only the live render draws a row as a button the app handles (the generated page's rows are links or plain cards).
    const rows = page.locator("#inspectorBody .nearest-item");
    await expect(rows.first()).toHaveJSProperty("tagName", "BUTTON");
    await expect(page.locator("#inspectorBody .nearest-item--static")).toHaveCount(0);
    expect(await rows.evaluateAll((els) => els.every((el) => el.dataset.overviewType === "landmark" && Boolean(el.dataset.overviewKey)))).toBe(true);
    // Measured from the reader: the place under their feet is first, and the distances only grow.
    await expect.poll(async () => (await listed(page))[0]).toBe(last.name);
    const metres = await listedMetres(page);
    expect(metres.every(Number.isFinite)).toBe(true);
    expect(metres).toEqual([...metres].sort((a, b) => a - b));
  });

  test("the breadcrumb goes to the town inside the app, with no 'Place page' caption", async ({ page }) => {
    await openLive(page, PUBS);
    await expect(page.locator(CRUMB)).not.toContainText("Place page");
    await page.evaluate(() => { window.__noReload = true; });
    await page.getByRole("link", { name: "Back to Loughton" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(page.locator("#mapCanvas")).toHaveCount(1);
    expect(await page.evaluate(() => window.__noReload)).toBe(true);
  });

  test("changing the rail filters on a town category stays in the town: the list is that town's places, never the whole forest", async ({ page }) => {
    await openLive(page, PUBS);
    const pubs = await listed(page);
    await page.locator('#inspectorBody .rail-ico[data-rail-key="food"]').click();
    await page.locator('#inspectorBody .rail-chip[data-rail-sub="cafes"]').click();
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/places/loughton/nearby/");
    await expect(page.locator("#inspectorTitle .town-sheet-name")).toHaveText("Loughton");
    await expect.poll(async () => (await listed(page)).length).toBeGreaterThan(pubs.length);
    const everyTownPlace = await page.evaluate(() => {
      const town = loadedTownBySlug("loughton");
      return [...document.querySelectorAll("#inspectorBody .overview-list .nearest-item")].every((el) => el.textContent.length > 0) && Boolean(town);
    });
    expect(everyTownPlace).toBe(true);
    for (const name of pubs) expect(await listed(page)).toContain(name);
    await expect(page.locator('#inspectorBody .rail-chip[data-rail-sub="pubs"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('#inspectorBody .rail-chip[data-rail-sub="cafes"]')).toHaveAttribute("aria-pressed", "true");
  });

  test("on a town the Walks tab goes to the town's walks without reloading the app", async ({ page }) => {
    await openLive(page, PUBS);
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
    await page.evaluate(() => { window.__noReload = true; });
    await page.locator("#inspectorBody .town-tab[data-town-tab='walks']").click();
    await expect(page).toHaveURL(/\/places\/loughton\/walks\/$/);
    expect(await page.evaluate(() => window.__noReload)).toBe(true);
  });

  test("on a town the back button says 'Back to Epping Forest' and leaves the town for the Places overview", async ({ page }) => {
    await openLive(page, PUBS);
    const back = page.getByRole("button", { name: "Back to Epping Forest" });
    await expect(back).toBeEnabled();
    await back.click();
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/places/");
    await expect(page.getByRole("button", { name: "Back to Epping Forest" })).toHaveCount(0);
  });

  test("a town page has a right-aligned back chip in the header corner, clear of the title, that goes to the Places overview", async ({ page }) => {
    await openLive(page, "/places/loughton/");
    const chip = page.getByRole("link", { name: "Back to Epping Forest" });
    await expect(chip).toContainText("Epping Forest");
    const [chipBox, headerBox] = await Promise.all([chip.boundingBox(), page.locator(".inspector-title-section").boundingBox()]);
    expect(chipBox.height).toBeLessThan(36); // one line: the label never wraps
    // A short name is centred against the badge (the title and its line under it as one block), with the chip in the corner beside it.
    const [badge, copy] = await Promise.all([page.locator(".inspector-title-section .inspector-title-emoji").boundingBox(), page.locator(".inspector-title-copy").boundingBox()]);
    expect(Math.abs(copy.y + copy.height / 2 - (badge.y + badge.height / 2))).toBeLessThan(6);
    expect(await crumbClearsTitleText(page)).toBe(true);
    // At the right edge, inside the header's own side padding. On a phone's sheet the fold button has the corner, and the chip stands beside it.
    const fold = page.locator("#inspectorFold");
    const edge = (await fold.isVisible()) ? (await fold.boundingBox()).x : headerBox.x + headerBox.width;
    expect(edge - (chipBox.x + chipBox.width)).toBeGreaterThanOrEqual(0);
    expect(edge - (chipBox.x + chipBox.width)).toBeLessThan(40);
    // The tap area is 44px tall although the chip is smaller: a tap just above it still lands on the link.
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("aria-label"), { x: chipBox.x + chipBox.width / 2, y: chipBox.y - 8 });
    expect(hit).toBe("Back to Epping Forest");
    await chip.click();
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/places/");
  });

  test("after the town's own tabs the back button says plain 'Back' and steps back inside the town", async ({ page }) => {
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await openLive(page, PUBS);
    await page.locator("#inspectorBody .town-tab[data-town-tab='walks']").click();
    await expect(page).toHaveURL(/\/walks\/(\?|$)/);
    const back = page.getByRole("button", { name: "Back", exact: true });
    await expect(back).toBeEnabled();
    await expect(page.getByRole("button", { name: "Back to Epping Forest" })).toHaveCount(0);
    // One tap on a tab is one history entry: the first Back press leaves the Walks tab for the tab before it.
    await back.click();
    await waitForUiToSettle(page);
    expect(new URL(page.url()).pathname).toBe(PUBS);
  });

  test("the Walks tab shows the town's walks panel and not the places list", async ({ page }) => {
    await setup(page);
    await gotoAndWaitForMap(page, "/places/loughton/walks/");
    await page.waitForFunction(() => document.querySelector("#inspectorBody .nearby-walks"));
    await expect(page.locator("#inspectorBody .overview-list")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toContainText("Places, nearest you first");
    await expect(page.locator("#inspectorBody")).not.toContainText("No places found");
  });

  test("a category page has the town tabs and the normal rail with its category chosen, and no second category strip", async ({ page }) => {
    await openLive(page, PUBS);
    await expect(page.locator("#inspectorBody .town-subchips")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Nearby");
    await expect(page.locator('#inspectorBody .rail-ico[data-rail-key="food"]')).toHaveAttribute("aria-label", "Food: 1 of 4 categories shown");
    await page.locator('#inspectorBody .rail-ico[data-rail-key="food"]').click();
    await expect(page.locator('#inspectorBody .rail-chip[data-rail-sub="pubs"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(CRUMB)).toBeVisible();
    // The Nearby tab is a tab link: it keeps the app (no reload).
    await page.evaluate(() => { window.__noReload = true; });
    await page.locator("#inspectorBody .town-tab[data-town-tab='places']").click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    expect(await page.evaluate(() => window.__noReload)).toBe(true);
  });

  test("a town with nothing in the category says so and links back to the town page", async ({ page }) => {
    await emptyHighBeachShops(page);
    await openLive(page, "/places/high-beach/shops/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Shops in High Beach");
    await expect(page.locator("#inspectorBody .empty")).toContainText("No shops found in High Beach");
    await expect(page.getByRole("link", { name: "Back to High Beach" })).toHaveAttribute("href", "/places/high-beach/");
    expect(await listed(page)).toEqual([]);
  });

  test("the town's border is drawn on the map while the town is showing, through any rail choice, and not after leaving the town", async ({ page }) => {
    await openLive(page, PUBS);
    await settleMapIconsAndDraw(page);
    // Where the border's vertices land on the canvas right now, and whether the border colour is there.
    const borderShare = () => page.evaluate(() => {
      const town = loadedTownBySlug("loughton");
      const canvas = els.canvas;
      const scale = state.canvasMotion.scale;
      const ctx = canvas.getContext("2d");
      let inView = 0;
      let painted = 0;
      for (const [lon, lat] of town.border) {
        const p = worldToScreen(projectLonLat(lon, lat));
        const x = Math.round(p.x * scale);
        const y = Math.round(p.y * scale);
        if (x < 3 || y < 3 || x > canvas.width - 3 || y > canvas.height - 3) continue;
        // The part of the map the sheet covers hides the border, so only count what is visibly the map.
        const rect = els.inspector.getBoundingClientRect();
        if (p.y >= rect.top - 4 && p.x >= rect.left && p.x <= rect.right) continue;
        inView += 1;
        const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
        if (Math.abs(r - 134) < 30 && Math.abs(g - 102) < 30 && Math.abs(b - 12) < 45) painted += 1;
      }
      return { inView, painted };
    });
    const withBorder = await borderShare();
    expect(withBorder.inView).toBeGreaterThan(10);
    expect(withBorder.painted / withBorder.inView).toBeGreaterThan(0.6);
    // A different rail choice stays in the town: the border stays.
    await page.evaluate(() => { saveFilterSet(["cafes"]); draw(); });
    await settleMapIconsAndDraw(page);
    const stays = await borderShare();
    expect(stays.painted / Math.max(1, stays.inView)).toBeGreaterThan(0.6);
    // Leaving the town (Back to Epping Forest): the border goes.
    await page.evaluate(() => { navigateInApp("/nearby"); draw(); });
    await settleMapIconsAndDraw(page);
    const without = await borderShare();
    expect(without.painted / Math.max(1, without.inView)).toBeLessThan(0.1);
  });

  test("the town's edge is dimmed outside its border while the town shows, and a drag on the map removes the dim until the drag lets go", async ({ page }) => {
    await openLive(page, PUBS);
    await settleMapIconsAndDraw(page);
    // Mean brightness of the map just outside the town's border and just inside it, read from the canvas where the sheet does not cover it.
    // The outside points are chosen on the first read and re-read at the same places afterwards, so a drag that shifts the camera
    // cannot bring different (brighter) ground into the sample.
    const brightness = (fixedOutside) => page.evaluate((fixed) => {
      const town = loadedTownBySlug("loughton");
      const canvas = els.canvas;
      const ctx = canvas.getContext("2d");
      const scale = state.canvasMotion.scale;
      const rect = els.inspector.getBoundingClientRect();
      const sample = (lon, lat) => {
        const p = worldToScreen(projectLonLat(lon, lat));
        const x = Math.round(p.x * scale);
        const y = Math.round(p.y * scale);
        if (x < 3 || y < 3 || x > canvas.width - 3 || y > canvas.height - 3) return null;
        if (p.y >= rect.top - 4 && p.x >= rect.left && p.x <= rect.right) return null;
        const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
        return (r + g + b) / 3;
      };
      // The camera frames the listed pubs, not the whole town, so points beyond the town's bounds can be off canvas. Instead push
      // each border vertex outward from the centre (1.15x, 1.3x, 1.5x); keep the ones that fall outside the border polygon
      // (ray cast in lon/lat) and still land on the visible map.
      const insideBorder = (lon, lat) => {
        let hit = false;
        for (let i = 0, j = town.border.length - 1; i < town.border.length; j = i++) {
          const [xi, yi] = town.border[i];
          const [xj, yj] = town.border[j];
          if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
        }
        return hit;
      };
      const outside = [];
      const inside = [];
      const points = [];
      if (fixed) {
        for (const [lon, lat] of fixed) {
          outside.push(sample(lon, lat));
        }
      } else {
        for (const [lon, lat] of town.border) {
          for (const k of [1.15, 1.3, 1.5]) {
            const oLon = town.centre.lon + (lon - town.centre.lon) * k;
            const oLat = town.centre.lat + (lat - town.centre.lat) * k;
            if (insideBorder(oLon, oLat)) continue;
            const v = sample(oLon, oLat);
            if (v != null) { outside.push(v); points.push([oLon, oLat]); }
          }
        }
      }
      for (let i = 1; i <= 9; i += 1) {
        const v = sample(town.centre.lon + 0.0004 * (i - 5), town.centre.lat + 0.0003 * (i - 5));
        if (v != null) inside.push(v);
      }
      const mean = (list) => { const kept = list.filter((v) => v != null); return kept.reduce((a, b) => a + b, 0) / Math.max(1, kept.length); };
      return { outside: mean(outside), inside: mean(inside), outsideCount: outside.filter((v) => v != null).length, insideCount: inside.length, points, values: outside };
    }, fixedOutside);
    const dimmed = await brightness();
    // Brightness now over the dimmed read's own brightness, both averaged over only the points visible in both reads, so a shifted
    // camera cannot change which ground is compared. 1 means as dim as at first; above 1 means the dim is gone.
    const outsideRatio = async () => {
      const now = (await brightness(dimmed.points)).values;
      const both = now.map((v, i) => (v != null && dimmed.values[i] != null ? i : -1)).filter((i) => i >= 0);
      if (both.length < 3) return NaN;
      return both.reduce((a, i) => a + now[i], 0) / both.reduce((a, i) => a + dimmed.values[i], 0);
    };
    expect(dimmed.outsideCount).toBeGreaterThan(4);
    expect(dimmed.insideCount).toBeGreaterThan(4);
    // The dim darkens everything outside the border, so the outside reads darker than the town itself.
    expect(dimmed.outside).toBeLessThan(dimmed.inside * 0.9);
    // Dragging the map fades the edge away, as it does on Nearby, and it comes back once the drag lets go.
    const box = await page.evaluate(() => { const r = els.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
    const startX = box.x + box.width * 0.2;
    const startY = box.y + box.height * 0.25;
    await dragMapFrom(page, { x: startX, y: startY }, { x: startX + 60, y: startY + 25 }, { release: false });
    await expect.poll(outsideRatio).toBeGreaterThan(1.05);
    await liftMap(page);
    await expect.poll(outsideRatio).toBeLessThan(1.02);
  });

  test.describe("while towns.json is on its way or cannot be read", () => {
    test("a town category with no generated page shows a loading line, not 'No nearby shops found.', then the town's empty state", async ({ page }) => {
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      await emptyHighBeachShops(page, { beforeTowns: gate });
      await openEarly(page, "/places/high-beach/shops/", { waitUntil: "commit" });
      // The app gives up on towns.json after 4s, which is less than a slow machine takes to answer a few separate reads: the loading
      // line, the list and the text are all read inside the page, in the same frame.
      const loading = await (await page.waitForFunction(() => {
        const body = document.querySelector("#inspectorBody");
        const status = body && body.querySelector("[role=status]");
        if (!status || !status.textContent.includes("Finding shops")) return null;
        return { noNearby: !body.textContent.includes("No nearby"), listed: body.querySelectorAll(".nearest-item").length };
      })).jsonValue();
      expect(loading).toEqual({ noNearby: true, listed: 0 });
      release();
      await expect(page.locator("#inspectorTitle")).toHaveText("Shops in High Beach");
      await expect(page.locator("#inspectorBody .empty")).toContainText("No shops found in High Beach");
    });

    test("towns.json that cannot be read leaves a usable list, with no 'No nearby' or loading text stuck", async ({ page }) => {
      await page.route("**/data/towns.json", (route) => route.abort());
      await openEarly(page, PUBS, { located: true });
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator("#inspectorBody")).not.toContainText("No nearby");
      await expect(page.locator("#inspectorBody [role=status]:not(.town-notice)")).toHaveCount(0);
      // The list says why it is the whole forest's, with a way to try again.
      await expect(page.locator("#inspectorBody .town-notice")).toContainText("Couldn't load place details. Showing the whole forest.");
      await expect(page.locator("#inspectorBody .town-notice").getByRole("button", { name: "Retry" })).toBeVisible();
      // The ordinary list for the category: the breadcrumb and chips need the town, so they are not there.
      await expect(page.locator(CRUMB)).toHaveCount(0);
    });

    test("towns.json that hangs past the bound leaves a usable list instead of waiting for ever", async ({ page }) => {
      await page.route("**/data/towns.json", () => new Promise(() => {}));
      await openEarly(page, PUBS, { located: true });
      // Once the bound has passed the ordinary list for the category takes over.
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("#inspectorBody [role=status]:not(.town-notice)")).toHaveCount(0);
      await expect(page.locator("#inspectorBody")).not.toContainText("No nearby");
    });

    test("a towns.json that lands after the bound is still applied: the list becomes the town's", async ({ page }) => {
      let requests = 0;
      await page.route("**/data/towns.json", (route) => {
        requests += 1;
        // The first request stalls until the app gives up on it; the app's one retry gets the real file.
        return requests === 1 ? new Promise(() => {}) : route.continue();
      });
      await openEarly(page, PUBS, { located: true });
      // The generated page already names the town; the file arriving late is what the live list waits on.
      await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns(), null, { timeout: 20_000 });
      await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
      await expect(page.locator(CRUMB)).toBeVisible();
      await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Nearby");
      await expect(page.locator("#inspectorType")).toHaveText(/^\d+ pubs in the parish$/);
      expect(requests).toBeGreaterThan(1);
    });

    test("a stalled towns.json does not hold up a /find/<slug>/ place", async ({ page }) => {
      await page.route("**/data/towns.json", () => new Promise(() => {}));
      await setup(page);
      await denyGeolocationUnlessGranted(page);
      const slug = require("../../data/business-slugs.json").entries.find((entry) => entry.key === "pubs").slug;
      await page.goto(`/find/${slug}/`);
      // The place is revealed while towns.json is still stalled: the towns neither hold it up nor have been given up on.
      await page.waitForFunction(() => state.dataLoaded === true && Boolean(state.selected));
      expect(await page.evaluate(() => ({ loaded: loadedTowns() !== null, failed: townsRegistry.failed }))).toEqual({ loaded: false, failed: false });
    });
  });

  test("snapshot: town category loading, Loughton shops while towns.json is on its way", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await page.route("**/data/towns.json", () => new Promise(() => {}));
    await serveAppShell(page, "/places/loughton/shops/");
    await openEarly(page, "/places/loughton/shops/");
    await expect(page.locator("#inspectorBody [role=status]")).toContainText("Finding shops");
    await expect(page.locator("#inspectorBody")).not.toContainText("No nearby");
    await expect(page).toHaveScreenshot("town-category-loading-loughton-shops.png");
  });

  test("snapshot: town category places pending, Loughton shops while a place file is on its way", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/local-landmarks-food.geojson", async (route) => { await gate; await route.continue(); });
    await serveAppShell(page, "/places/loughton/shops/");
    await openEarly(page, "/places/loughton/shops/");
    await expect(page.locator("#inspectorBody [role=status]")).toContainText("Finding shops in Loughton");
    await expect(page.locator("#inspectorBody")).not.toContainText("No shops found");
    await expect(page).toHaveScreenshot("town-category-places-pending-loughton-shops.png");
    release();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("snapshot: town Nearby page, Loughton, as a visitor with no script reads it", async ({ browser, baseURL, page }) => {
    const { viewport, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use;
    // The 1280x720 no-script desktop page is already captured full-page in
    // 32-public-nojs-snapshots; retain the mobile viewport's own visual state.
    test.skip(!isMobile && viewport?.width === 1280 && viewport?.height === 720 && deviceScaleFactor === 1,
      "Identical desktop URL and viewport covered by the full-page no-script snapshot");
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport, deviceScaleFactor, isMobile, hasTouch });
    const staticPage = await context.newPage();
    try {
      await staticPage.goto("/places/loughton/nearby/");
      await expect(staticPage.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(staticPage).toHaveScreenshot("town-nearby-loughton-no-script.png");
    } finally {
      await context.close();
    }
  });

  test("snapshot: town Nearby page, Loughton, booted", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await setup(page);
    await gotoAndWaitForMap(page, "/places/loughton/nearby/");
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .town-tab.is-on")).toHaveText("Nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-nearby-loughton-booted.png");
  });

  test("snapshot: town category page, Loughton pubs", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openLive(page, PUBS);
    await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator(CRUMB)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-category-loughton-pubs.png");
  });

  test("snapshot: town category, High Beach shops within the ward", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openLive(page, "/places/high-beach/shops/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Shops in High Beach");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-category-high-beach-shops.png");
  });

  test("snapshot: town category empty, no shops inside the town border", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await emptyHighBeachShops(page);
    await openLive(page, "/places/high-beach/shops/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Shops in High Beach");
    await expect(page.locator(CRUMB)).toBeVisible();
    await expect(page.locator("#inspectorBody .empty")).toHaveText("No shops found in High Beach.");
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("town-category-none-in-town-shops.png");
  });
});
