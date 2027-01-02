// @ts-check
// Panel rows: the icon sits at the top of the row and the first line of text beside it is centred on the icon,
// not on the whole block of text. Town rows keep their big crest centred on the row.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");
const { openPlacesList } = require("./helpers");

test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6605, longitude: 0.0535 } });

// For each row: how far the first line of text sits from the icon's middle, and how far the icon sits below the top of
// the row's content. A Range rect measures the text line itself, so padding on its box cannot hide an offset.
const measure = (locator, iconSelector, textSelector) => locator.evaluateAll((rows, [iconSel, textSel]) => rows.map((row) => {
  const icon = row.querySelector(iconSel).getBoundingClientRect();
  const text = row.querySelector(textSel);
  const range = document.createRange();
  range.selectNodeContents(text);
  const lines = [...range.getClientRects()].filter((r) => r.width > 1);
  const style = getComputedStyle(row);
  const contentTop = row.getBoundingClientRect().top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
  return {
    name: text.textContent.trim().slice(0, 40),
    off: lines[0].top + lines[0].height / 2 - (icon.top + icon.height / 2),
    drop: icon.top - contentTop,
    lines: new Set(lines.map((r) => Math.round(r.top))).size,
    width: icon.width,
    height: icon.height,
  };
}), [iconSelector, textSelector]);

const boxes = (locator) => measure(locator, ".nearest-icon", ".nearest-name");

function expectCentredOnIcon(rows) {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(Math.abs(row.off), `${row.name}: the first line is centred on the icon`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(row.drop), `${row.name}: the icon stays at the top of the row`).toBeLessThanOrEqual(1);
  }
}

function expectBesideTitle(rows) {
  expectCentredOnIcon(rows);
  for (const row of rows) expect([row.width, row.height], `${row.name}: icon size`).toEqual([32, 32]);
}

test("Nearby rows carry their icon at the top, beside the title", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  await waitForUiToSettle(page);
  const rows = page.locator("#inspectorBody .overview-list .nearest-item");
  await expect(rows.first()).toBeVisible();
  expectBesideTitle((await boxes(rows)).slice(0, 8));
});

// For each row: how far `selector`'s middle sits from the row's middle (0 when the row's space is even above and below it).
const offRowMiddle = (locator, selector) => locator.evaluateAll((rows, sel) => rows.map((row) => {
  const middle = (node) => { const r = node.getBoundingClientRect(); return r.top + r.height / 2; };
  return middle(row.querySelector(sel)) - middle(row);
}), selector);

test("walk stop rows keep their signpost badge centred, with even space above and below", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await page.locator('#inspectorBody .walk-card[data-walk-id="save-the-forest"]').click();
  const rows = page.locator("#inspectorBody .walk-stop-row");
  await expect(rows.first()).toBeVisible();
  await waitForUiToSettle(page);
  for (const off of await offRowMiddle(rows, ".walk-stop-num")) expect(Math.abs(off)).toBeLessThanOrEqual(1);
});

test("a town in search results keeps its name in the middle of its row", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
  await page.click("#searchToggle");
  await page.fill("#mapSearchInput", "lough");
  const row = page.locator("#mapSearchResults .search-town");
  await expect(row).toBeVisible();
  await waitForUiToSettle(page);
  for (const off of await offRowMiddle(row, ".nearest-name")) expect(Math.abs(off)).toBeLessThanOrEqual(1);
});

// Opens the place the way a search result does, so it is the selection: a location fix or late data redraws the Nearby
// list over any panel drawn while nothing is selected.
async function openKingsOak(page) {
  await expect(page.locator("#inspectorBody .overview-list .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  await page.evaluate(() => openSearchResult("landmark", placeHashKey(state.landmarks.find((l) => /Kings Oak|King's Oak/i.test(l.name)))));
  await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("landmark");
}

test("a place's Everything row carries its walking figure beside the title", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  await openKingsOak(page);
  const row = page.locator(".nearest-item--everything");
  await expect(row).toBeVisible();
  await expect(row.locator(".nearest-icon img")).toHaveAttribute("src", /walking-detail\.png$/);
  await expect(page.locator("img[src$=\"walking-detail.png\"]")).toHaveCount(1);
  await waitForUiToSettle(page);
  expectBesideTitle(await boxes(row));
  // The walking artwork has wide empty margins, so the figure itself is measured, not its image box.
  const figure = await row.evaluate(async (el) => {
    const img = el.querySelector(".nearest-icon img");
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let first = 0;
    while (first < canvas.height && !Array.from({ length: canvas.width }, (_, x) => data[(first * canvas.width + x) * 4 + 3]).some((alpha) => alpha > 40)) first += 1;
    const box = img.getBoundingClientRect();
    const drawn = Math.min(box.width, box.height); // object-fit: contain
    const top = box.top + (box.height - drawn) / 2 + (first / canvas.height) * drawn;
    return top - el.querySelector(".nearest-icon").getBoundingClientRect().top;
  });
  expect(figure, "the walking figure starts at the top of the row").toBeGreaterThanOrEqual(-2);
  expect(figure, "the walking figure starts at the top of the row").toBeLessThanOrEqual(6);
  await expect(row.locator(".nearest-meta")).toHaveText(/^[\d,]+ locations within \d+ min walk of [^.]+$/);
});

test("snapshot: a place's Everything row, its count and walk in one line", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await mockCowApi(page);
  await setup(page, "/app.html");
  await openKingsOak(page);
  const row = page.locator(".nearest-item--everything");
  await expect(row.locator(".nearest-meta")).toHaveText(/^[\d,]+ locations within \d+ min walk of [^.]+$/);
  await expect(page.locator("#inspector .walk-chip--pending")).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("row-icons-top-place-everything-row.png");
});

// Opens the place with the most contact fields (with `described`, among those with a description), preferring a long
// address so one row wraps on a narrow screen.
async function openDetailedPlace(page, { described = false } = {}) {
  await page.evaluate((needsDescription) => {
    const fields = ["address", "website", "phone", "openingHours"];
    const score = (l) => fields.filter((f) => l[f]).length * 1000 + String(l.address || "").length;
    const places = state.landmarks.filter((l) => !needsDescription || l.folkloreSummary || l.description || l.summary);
    openSearchResult("landmark", placeHashKey(places.sort((a, b) => score(b) - score(a))[0]));
  }, described);
  await expect(page.locator(".place-detail > dl > .row--with-icon").first()).toBeVisible();
  await waitForUiToSettle(page);
}

test("a place's detail rows centre their first line of text on the icon, one line or several", async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 800 });
  await mockCowApi(page);
  await setup(page, "/app.html");
  await expect(page.locator("#inspectorBody .overview-list .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  await openDetailedPlace(page);
  const facts = await measure(page.locator(".place-detail > dl > .row--with-icon"), ".detail-field-icon", "dd");
  expect(facts.length, "address, website, phone and hours").toBeGreaterThanOrEqual(4);
  expectCentredOnIcon(facts);
  await openDetailedPlace(page, { described: true });
  const note = page.locator(".place-detail .details-description--note");
  await expect(note).toBeVisible();
  const copy = await measure(note, ".detail-field-icon", ".details-description-copy");
  expectCentredOnIcon(copy);
  expect(copy[0].lines, "the description wraps").toBeGreaterThan(1);
});

test("labelled detail rows centre both the field name and its value on the icon", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  await waitForUiToSettle(page);
  // Selected, as a tap on it would leave it: with nothing selected, a late location fix redraws the Nearby list over it.
  await page.evaluate(() => {
    const road = state.roads.find((r) => r.name);
    state.selected = { type: "road", item: road };
    showRoadDetails(road, 100);
  });
  const rows = page.locator(".place-detail--road > dl > .row--with-icon");
  await expect(rows.first()).toBeVisible();
  await waitForUiToSettle(page);
  expectCentredOnIcon(await measure(rows, ".detail-field-icon", "dt"));
  expectCentredOnIcon(await measure(rows, ".detail-field-icon", "dd"));
});

test("the Nearby loading rows have the icon where the loaded rows put it", async ({ page }) => {
  await page.addInitScript(() => {
    window.__geo = [];
    const stub = { getCurrentPosition: (ok) => { window.__geo.push(ok); }, watchPosition: () => 1, clearWatch() {} };
    Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.install();
  await page.goto("/app.html");
  await page.waitForFunction(() => window.__geo.length > 0 && state.dataLoaded === true, null, { polling: 100 });
  const skeleton = await page.locator(".nearby-skel-row").first().evaluate((row) => {
    const box = (selector) => row.querySelector(selector).getBoundingClientRect();
    const icon = box(".nearby-skel-icon");
    const line = box(".nearby-skel-line");
    const rowBox = row.getBoundingClientRect();
    return { off: line.top + line.height / 2 - (icon.top + icon.height / 2), width: icon.width, height: icon.height, left: icon.left - rowBox.left, top: icon.top - rowBox.top };
  });
  expect(Math.abs(skeleton.off), "the first placeholder line is centred on the placeholder icon").toBeLessThanOrEqual(1.5);
  await page.evaluate(() => window.__geo[0]({ coords: { latitude: 51.6605, longitude: 0.0535, accuracy: 10 }, timestamp: Date.now() }));
  await page.clock.runFor(10_000);
  const row = page.locator("#inspectorBody .overview-list .nearest-item").first();
  await expect(row).toBeVisible();
  const loaded = await row.evaluate((el) => {
    const icon = el.querySelector(".nearest-icon").getBoundingClientRect();
    const rowBox = el.getBoundingClientRect();
    return { width: icon.width, height: icon.height, left: icon.left - rowBox.left, top: icon.top - rowBox.top };
  });
  expect([skeleton.width, skeleton.height]).toEqual([loaded.width, loaded.height]);
  expect(Math.abs(skeleton.left - loaded.left), "and at the same distance from the row's edge").toBeLessThanOrEqual(1);
  expect(Math.abs(skeleton.top - loaded.top), "and the same distance below the row's top, so it does not jump").toBeLessThanOrEqual(1);
});

test("Town rows keep their crest centred on the row", async ({ page }) => {
  await setup(page, "/places/");
  const row = page.locator(".town-row").first();
  await openPlacesList(page);
  await expect(row).toBeVisible();
  const off = await row.evaluate((el) => {
    const middle = (node) => { const r = node.getBoundingClientRect(); return r.top + r.height / 2; };
    return middle(el.querySelector(".nearest-icon")) - middle(el);
  });
  expect(Math.abs(off)).toBeLessThanOrEqual(1);
});

async function openCommunityWithOneFind(page) {
  await page.addInitScript(() => localStorage.setItem("ff-community-local-v1", JSON.stringify({
    "tree:1": { id: "row-chip-level", kind: "tree", status: "VERIFIED", ts: Date.now() - 60_000 },
  })));
  const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
  await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 1, reports: [] } : { points: 1, reports: 1, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 })));
  await setup(page, "/community");
}

test("the Community check-trees row centres its title on the icon", async ({ page }) => {
  await openCommunityWithOneFind(page);
  const row = page.locator(".community-action-row");
  await expect(row).toBeVisible();
  await waitForUiToSettle(page);
  expectCentredOnIcon(await measure(row, ".community-action-icon", ".community-action-text strong"));
});

test("a Your Finds tile's points chip sits level with its status pill", async ({ page }) => {
  await openCommunityWithOneFind(page);
  const tile = page.locator(".community-log-item");
  await expect(tile.locator(".community-find-toggle .community-points-chip")).toBeVisible();
  expectCentredOnIcon(await measure(tile, ".community-log-icon", ".community-log-name"));
  // An ordinary tile is as tall as its loading placeholder (--finds-tile-height, 5.5rem).
  expect((await tile.boundingBox()).height).toBeCloseTo(88, 0);
  const off = await tile.evaluate((el) => {
    const middle = (selector) => { const r = el.querySelector(selector).getBoundingClientRect(); return r.top + r.height / 2; };
    return middle(".community-find-toggle .community-points-chip") - middle(".community-pill");
  });
  expect(Math.abs(off)).toBeLessThanOrEqual(2);
  // A device font with taller lines (the size of ours, 1.5 line spacing) leaves the tile at that height too.
  await page.addStyleTag({ content: '@font-face { font-family: "Tall lines"; src: local("Inter"), local("Liberation Sans"), local("Arial"); ascent-override: 115%; descent-override: 35%; line-gap-override: 0%; } :root { font-family: "Tall lines" !important; }' });
  // Rejects when the machine has none of those fonts, so the step cannot pass without the taller lines.
  await page.evaluate(async () => { await [...document.fonts].find((font) => font.family.includes("Tall lines")).load(); });
  expect((await tile.boundingBox()).height).toBeCloseTo(88, 0);
});
