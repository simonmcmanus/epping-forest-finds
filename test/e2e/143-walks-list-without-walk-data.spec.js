/**
 * /walks carries the walk list in its own HTML (scripts/generate-walks-page.js), so a beta member still has it when the
 * walk data is slow or fails. Nobody else is shown a walk name. spec/spec-alpha-access.md, spec/spec-marketing.md.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, gotoAndWaitForMap } = require("./helpers");
const walks = require("../../data/walks.json").walks;
const trails = require("../../data/walks-trails.json").walks.filter((walk) => walk.routeKind !== "start-only");

const WALK = walks.find((walk) => walk.id === "save-the-forest");

async function prepare(page, { beta }) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((community) => localStorage.setItem("ff-features-v1", JSON.stringify({ community })), beta);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
}

/** Holds back both walk files until release() or fail(). */
async function holdWalkData(page) {
  let answer;
  const decision = new Promise((resolve) => { answer = resolve; });
  await page.route(/\/data\/walks(-trails)?\.json$/, async (route) => {
    if ((await decision) === "fail") await route.abort();
    else await route.continue();
  });
  return { release: () => answer("continue"), fail: () => answer("fail") };
}

const card = (page, id) => page.locator(`#inspectorBody .walk-card[data-walk-id="${id}"]`).first();

test.describe("the walks list when the walk data is not there", () => {
  test("a beta member reads the walk names while the walk data is slow, and a tapped walk opens", async ({ page }) => {
    await prepare(page, { beta: true });
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    await expect(card(page, WALK.id)).toBeVisible();
    for (const walk of walks) await expect(card(page, walk.id)).toContainText(walk.title);
    await expect(page.locator("#inspectorBody .walks-skeleton")).toHaveCount(0);
    await card(page, WALK.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
    data.release();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toContainText(WALK.title);
  });

  test("the app's own cards take the place of the page's list without moving it", async ({ page }) => {
    await prepare(page, { beta: true });
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    await waitForUiToSettle(page);
    // Every card's order, place and size, and where its route starts on the preview.
    const drawn = () => page.evaluate(() => [...document.querySelectorAll("#inspectorBody .walk-card")].map((node) => {
      const box = node.getBoundingClientRect();
      const start = node.querySelector(".walk-map-start");
      return [node.dataset.walkId, Math.round(box.top), Math.round(box.height), start && Math.round(start.getAttribute("cx")), start && Math.round(start.getAttribute("cy"))];
    }));
    const before = await drawn();
    expect(before.length).toBeGreaterThan(10);
    data.release();
    await expect(page.locator("#inspectorBody a.walk-card")).toHaveCount(0);
    await expect(card(page, WALK.id)).toBeVisible();
    await waitForUiToSettle(page);
    await expect.poll(drawn).toEqual(before);
  });

  test("a beta member keeps the walk names when the walk data fails, with Retry, and a walk link keeps its address", async ({ page }) => {
    await prepare(page, { beta: true });
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    data.fail();
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    for (const walk of walks) await expect(card(page, walk.id)).toContainText(walk.title);
    await card(page, WALK.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
  });

  test("a beta member keeps the trail walks while only the trail walk data is missing", async ({ page }) => {
    await prepare(page, { beta: true });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // The first read gives up on the held file; the background retry is still waiting on it when it is released.
    await page.route("**/data/walks-trails.json", async (route) => { await gate; await route.continue().catch(() => {}); });
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    expect(trails.length).toBeGreaterThan(0);
    for (const walk of [...walks, ...trails]) await expect(card(page, walk.id)).toContainText(walk.title);
    release();
    // Then the app's own cards take over, trails among them.
    await expect(page.locator(`#inspectorBody button.walk-card[data-walk-id="${trails[0].id}"]`).first()).toBeVisible();
    for (const walk of [...walks, ...trails]) await expect(card(page, walk.id)).toContainText(walk.title);
  });

  test("the walk names are readable and linked before the app has started", async ({ page }) => {
    await prepare(page, { beta: true });
    await page.route(/\/js\/app\.js(\?.*)?$/, (route) => route.abort());
    await page.goto("/walks");
    await expect(card(page, WALK.id)).toBeVisible();
    await expect(card(page, WALK.id)).toContainText(WALK.title);
    await card(page, WALK.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
  });

  test("someone without the beta is shown no walk name, before the app starts or after", async ({ page }) => {
    await prepare(page, { beta: false });
    await holdWalkData(page);
    await page.route(/\/js\/app\.js(\?.*)?$/, (route) => route.abort());
    await page.goto("/walks");
    // The page does carry the list; it is never shown.
    await expect(card(page, WALK.id)).toBeAttached();
    await expect(card(page, WALK.id)).toBeHidden();
    await expect(page.getByText(WALK.title)).toBeHidden();
    await page.unroute(/\/js\/app\.js(\?.*)?$/);
    await gotoAndWaitForMap(page, "/walks");
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#inspectorBody .walk-card")).toHaveCount(0);
    for (const walk of walks) await expect(page.getByText(walk.title, { exact: true })).toHaveCount(0);
  });

  test("snapshot: walks list without walk data", async ({ page }) => {
    await prepare(page, { beta: true });
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    data.fail();
    await expect(page.getByText("Walks couldn't be loaded.")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("walks-list-without-walk-data.png", { mask: [page.locator("#mapCanvas"), page.locator("#overlayCanvas")] });
  });
});
