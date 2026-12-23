// @ts-check
// Panel rows: the icon sits at the top of the row, beside the title, not centred against the text below it.
// Town rows keep their big centred crest.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ permissions: ["geolocation"], geolocation: { latitude: 51.6605, longitude: 0.0535 } });

const boxes = (locator) => locator.evaluateAll((rows) => rows.map((row) => {
  const icon = row.querySelector(".nearest-icon").getBoundingClientRect();
  const name = row.querySelector(".nearest-name").getBoundingClientRect();
  return { name: row.querySelector(".nearest-name").textContent, gap: icon.top - name.top, width: icon.width, height: icon.height };
}));

function expectBesideTitle(rows) {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(Math.abs(row.gap), `${row.name}: the icon's top lines up with the title's`).toBeLessThanOrEqual(2);
    expect([row.width, row.height], `${row.name}: icon size`).toEqual([32, 32]);
  }
}

test("Nearby rows carry their icon at the top, beside the title", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  await waitForUiToSettle(page);
  const rows = page.locator("#inspectorBody .overview-list .nearest-item");
  await expect(rows.first()).toBeVisible();
  expectBesideTitle((await boxes(rows)).slice(0, 8));
});

test("a place's Everything row carries its walking figure beside the title", async ({ page }) => {
  await mockCowApi(page);
  await setup(page, "/app.html");
  // Let boot finish its own Nearby draw first, so it cannot replace the place panel.
  await expect(page.locator("#inspectorBody .overview-list .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  await page.evaluate(() => showLandmarkDetails(state.landmarks.find((l) => /Kings Oak|King's Oak/i.test(l.name)), 120));
  const row = page.locator(".nearest-item--everything");
  await expect(row).toBeVisible();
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
    return top - el.querySelector(".nearest-name").getBoundingClientRect().top;
  });
  expect(figure, "the walking figure starts level with the title").toBeGreaterThanOrEqual(-2);
  expect(figure, "the walking figure starts level with the title").toBeLessThanOrEqual(6);
  await expect(row.locator(".nearest-meta")).toHaveText(/^[\d,]+ locations within \d+ min walk of [^.]+$/);
});

test("snapshot: a place's Everything row, its count and walk in one line", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await mockCowApi(page);
  await setup(page, "/app.html");
  await expect(page.locator("#inspectorBody .overview-list .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
  // The same path a search result takes, so the place is the selection and its walk chip resolves.
  await page.evaluate(() => openSearchResult("landmark", placeHashKey(state.landmarks.find((l) => /Kings Oak|King's Oak/i.test(l.name)))));
  await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("landmark");
  const row = page.locator(".nearest-item--everything");
  await expect(row.locator(".nearest-meta")).toHaveText(/^[\d,]+ locations within \d+ min walk of [^.]+$/);
  await expect(page.locator("#inspector .walk-chip--pending")).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("row-icons-top-place-everything-row.png");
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
    return { gap: icon.top - box(".nearby-skel-line").top, width: icon.width, height: icon.height, left: icon.left - row.getBoundingClientRect().left };
  });
  expect(Math.abs(skeleton.gap), "the placeholder icon lines up with the first placeholder line").toBeLessThanOrEqual(2);
  await page.evaluate(() => window.__geo[0]({ coords: { latitude: 51.6605, longitude: 0.0535, accuracy: 10 }, timestamp: Date.now() }));
  await page.clock.runFor(10_000);
  const row = page.locator("#inspectorBody .overview-list .nearest-item").first();
  await expect(row).toBeVisible();
  const loaded = await row.evaluate((el) => {
    const icon = el.querySelector(".nearest-icon").getBoundingClientRect();
    return { width: icon.width, height: icon.height, left: icon.left - el.getBoundingClientRect().left };
  });
  expect([skeleton.width, skeleton.height]).toEqual([loaded.width, loaded.height]);
  expect(Math.abs(skeleton.left - loaded.left), "and at the same distance from the row's edge").toBeLessThanOrEqual(1);
});

test("Town rows keep their crest centred on the row", async ({ page }) => {
  await setup(page, "/places/");
  const row = page.locator(".town-row").first();
  await expect(row).toBeVisible();
  const off = await row.evaluate((el) => {
    const middle = (node) => { const r = node.getBoundingClientRect(); return r.top + r.height / 2; };
    return middle(el.querySelector(".nearest-icon")) - middle(el);
  });
  expect(Math.abs(off)).toBeLessThanOrEqual(1);
});

test("a Your Finds tile's points chip sits level with its status pill", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-community-local-v1", JSON.stringify({
    "tree:1": { id: "row-chip-level", kind: "tree", status: "VERIFIED", ts: Date.now() - 60_000 },
  })));
  const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
  await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json(new URL(route.request().url()).searchParams.get("list") ? { generatedAt: 1, reports: [] } : { points: 1, reports: 1, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 })));
  await setup(page, "/community");
  const tile = page.locator(".community-log-item");
  await expect(tile.locator(".community-find-toggle .community-points-chip")).toBeVisible();
  const off = await tile.evaluate((el) => {
    const middle = (selector) => { const r = el.querySelector(selector).getBoundingClientRect(); return r.top + r.height / 2; };
    return middle(".community-find-toggle .community-points-chip") - middle(".community-pill");
  });
  expect(Math.abs(off)).toBeLessThanOrEqual(2);
});
