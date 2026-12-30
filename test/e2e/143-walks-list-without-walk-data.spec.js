/**
 * /walks carries the walk list in its own HTML (scripts/generate-walks-page.js), so a beta member still has it when the
 * walk data is slow or fails. Nobody else is shown a walk name. spec/spec-alpha-access.md, spec/spec-marketing.md.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, gotoAndWaitForMap, holdBootReadsOpen, settleMapIconsAndDraw } = require("./helpers");
const walks = require("../../data/walks.json").walks;
const trails = require("../../data/walks-trails.json").walks.filter((walk) => walk.routeKind !== "start-only");

const WALK = walks.find((walk) => walk.id === "save-the-forest");
const OTHER = walks.find((walk) => walk.id !== WALK.id);
const FROZEN = new Date("2026-06-01T12:00:00Z");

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
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    for (const walk of walks) await expect(card(page, walk.id)).toContainText(walk.title);
    await card(page, WALK.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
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

  test("a trail walk tapped while the trail walk data is missing keeps its address on the walks page", async ({ page }) => {
    await prepare(page, { beta: true });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walks-trails.json", async (route) => { await gate; await route.continue().catch(() => {}); });
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    const trail = trails[0];
    const address = new RegExp(`/walks/${trail.id}$`);
    // The page's own card is a link: without the walk's data the app takes its address and keeps the list.
    await card(page, trail.id).click();
    await page.waitForURL(address);
    await expect(page.locator("#inspectorBody").getByText("Finding walks\u2026")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveURL(address);
    await expect(card(page, WALK.id)).toBeVisible();
    release();
    // The walk the reader asked for opens once its file lands, and no other.
    await expect(page.locator("#inspectorTitle")).toContainText(trail.title);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).toHaveURL(address);
  });

  // The first read gets neither file, then walks.json lands on a retry without the trail walks.
  for (const via of ["the background retry", "the Retry button"]) {
    test(`trail walks still arrive when ${via} gets the other walks without them`, async ({ page }) => {
      await prepare(page, { beta: true });
      let walksUp = false;
      let walkReads = 0;
      let dropped = false;
      await page.route("**/data/walks.json", (route) => {
        walkReads += 1;
        if (via === "the background retry" ? walkReads > 1 : walksUp) return route.continue();
        return route.abort();
      });
      // The read that brings the other walks fails for the trail walks too; only a later one answers.
      await page.route("**/data/walks-trails.json", (route) => {
        if (dropped) return route.continue();
        dropped = via === "the background retry" ? walkReads === 2 : walksUp;
        return route.abort();
      });
      await gotoAndWaitForMap(page, "/walks");
      if (via === "the Retry button") {
        await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
        await expect.poll(() => walkReads).toBe(2);
        await waitForUiToSettle(page);
        walksUp = true;
        await page.getByRole("button", { name: "Retry" }).click();
      }
      // Without going offline and back: nothing but the app's own next read brings them.
      await expect(page.locator(`#inspectorBody button.walk-card[data-walk-id="${trails[0].id}"]`).first()).toBeVisible({ timeout: 20000 });
    });
  }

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

  test("a card tapped while the walk data has failed keeps the list, and opens the walk when the data comes", async ({ page }) => {
    await prepare(page, { beta: true });
    let up = false;
    await page.route(/\/data\/walks(-trails)?\.json$/, (route) => (up ? route.continue() : route.abort()));
    await gotoAndWaitForMap(page, "/walks");
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
    await card(page, WALK.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
    await waitForUiToSettle(page);
    await expect(card(page, OTHER.id)).toBeVisible();
    up = true;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toContainText(WALK.title);
  });

  test("Retry on the walks page says it is looking, and says again when the walks still do not come", async ({ page }) => {
    await prepare(page, { beta: true });
    let held = false;
    let reads = 0;
    let fail;
    const gate = new Promise((resolve) => { fail = resolve; });
    await page.route(/\/data\/walks(-trails)?\.json$/, async (route) => {
      if (route.request().url().endsWith("/walks.json")) reads += 1;
      if (held) await gate;
      await route.abort().catch(() => {});
    });
    await gotoAndWaitForMap(page, "/walks");
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
    // The first read and the background one after it: Retry is ignored while either is in flight.
    await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
    await waitForUiToSettle(page);
    held = true;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#inspectorBody").getByText("Finding walks\u2026")).toBeVisible();
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toHaveCount(0);
    await expect(card(page, WALK.id)).toBeVisible();
    fail();
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.locator("#inspectorBody").getByText("Finding walks\u2026")).toHaveCount(0);
  });

  test("the quest walks show their progress while only the trail walk data is missing", async ({ page }) => {
    await prepare(page, { beta: true });
    await page.addInitScript((id) => localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ [id]: { reached: [0, 1], startedAt: 1, completedAt: null } })), WALK.id);
    await page.route("**/data/walks-trails.json", (route) => route.abort());
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    const quest = card(page, WALK.id);
    await expect(quest.locator(".walk-card-progress")).toBeVisible();
    await expect(quest.locator(".walk-card-coin-total")).toBeVisible();
    // The trail walks are still there, from the page's own list.
    for (const walk of trails) await expect(card(page, walk.id)).toContainText(walk.title);
  });

  const cardTop = (page, id) => card(page, id).evaluate((node) => Math.round(node.getBoundingClientRect().top));
  const finding = (page) => page.locator("#inspectorBody").getByText("Finding walks\u2026");

  /** Lets the first two reads of the trail walk file fail; any later one waits for answer("continue" | "fail"). */
  async function loseTrailData(page) {
    let answer;
    const decision = new Promise((resolve) => { answer = resolve; });
    let reads = 0;
    let settled = null;
    await page.route("**/data/walks-trails.json", async (route) => {
      reads += 1;
      const verdict = reads <= 2 ? "fail" : settled || await decision;
      if (verdict === "fail") await route.abort().catch(() => {});
      else await route.continue().catch(() => {});
    });
    return { reads: () => reads, answer: (verdict) => { settled = verdict; answer(verdict); } };
  }

  /** Opens /walks without the trail walk data, with both reads given up, scrolled to the last trail walk. */
  async function scrolledToTrailWithoutItsData(page) {
    await prepare(page, { beta: true });
    await holdBootReadsOpen(page);
    const data = await loseTrailData(page);
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    await expect.poll(data.reads).toBe(2);
    await waitForUiToSettle(page);
    const trail = trails[trails.length - 1];
    await card(page, trail.id).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    return { data, trail };
  }

  test("a trail walk tapped after its data has given up reads for it again, says so, stays put and opens", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    const top = await cardTop(page, trail.id);
    await card(page, trail.id).click();
    await expect(page).toHaveURL(new RegExp(`/walks/${trail.id}$`));
    await expect(finding(page)).toBeInViewport();
    await waitForUiToSettle(page);
    expect(Math.abs(await cardTop(page, trail.id) - top)).toBeLessThanOrEqual(2);
    data.answer("continue");
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toContainText(trail.title);
  });

  test("a trail walk whose data still does not come offers Retry where the reader is, and Retry opens it", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    const top = await cardTop(page, trail.id);
    await card(page, trail.id).click();
    await expect(finding(page)).toBeInViewport();
    data.answer("fail");
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(retry).toBeInViewport();
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
    await expect(finding(page)).toHaveCount(0);
    await waitForUiToSettle(page);
    expect(Math.abs(await cardTop(page, trail.id) - top)).toBeLessThanOrEqual(2);
    data.answer("continue");
    await retry.click();
    await expect(page.locator("#inspectorTitle")).toContainText(trail.title);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
  });

  for (const outcome of ["fail", "succeed"]) {
    test(`Retry pressed while a read is already on its way says it is looking until that read ${outcome}s`, async ({ page }) => {
      await prepare(page, { beta: true });
      await holdBootReadsOpen(page);
      let answer;
      const decision = new Promise((resolve) => { answer = resolve; });
      let reads = 0;
      await page.route("**/data/walks.json", async (route) => {
        reads += 1;
        if (reads > 1 && (await decision) === "succeed") await route.continue();
        else await route.abort().catch(() => {});
      });
      await page.route("**/data/walks-trails.json", (route) => route.abort());
      await gotoAndWaitForMap(page, "/walks");
      await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
      await expect.poll(() => reads).toBe(2);
      await waitForUiToSettle(page);
      await page.getByRole("button", { name: "Retry" }).click();
      await expect(finding(page)).toBeVisible();
      await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toHaveCount(0);
      answer(outcome);
      await expect(finding(page)).toHaveCount(0);
      if (outcome === "fail") await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
      else await expect(page.locator(`#inspectorBody button.walk-card[data-walk-id="${WALK.id}"]`).first()).toBeVisible();
    });
  }

  test("a walk tapped while the walk data is slow says it is looking", async ({ page }) => {
    await prepare(page, { beta: true });
    await holdBootReadsOpen(page);
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    await waitForUiToSettle(page);
    const last = trails[trails.length - 1];
    await card(page, last.id).scrollIntoViewIfNeeded();
    await card(page, last.id).click();
    await expect(finding(page)).toBeInViewport();
    data.release();
    await expect(page.locator("#inspectorTitle")).toContainText(last.title);
  });

  test("the tab title does not change as the walks page starts", async ({ page }) => {
    await prepare(page, { beta: true });
    await page.addInitScript(() => {
      window.__titles = [];
      const note = () => { if (document.title && window.__titles.at(-1) !== document.title) window.__titles.push(document.title); };
      new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true });
      document.addEventListener("DOMContentLoaded", note);
    });
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    await expect(page.locator(`#inspectorBody button.walk-card[data-walk-id="${WALK.id}"]`).first()).toBeVisible();
    expect(await page.evaluate(() => window.__titles)).toEqual(["Walks near Epping Forest | Epping Forest Finds"]);
  });

  for (const [name, file, verdict] of [
    ["looking for a tapped walk", "walks-list-tapped-looking.png", null],
    ["after a tapped walk does not come", "walks-list-tapped-failed.png", "fail"],
  ]) {
    test(`snapshot: walks list ${name}`, async ({ page }) => {
      await page.clock.setFixedTime(FROZEN);
      // The read the tap starts is held, as the Retry button's is below.
      await page.addInitScript(() => {
        const real = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => real.call(window, fn, ms === 8000 ? 60000 : ms, ...rest);
      });
      const { data, trail } = await scrolledToTrailWithoutItsData(page);
      await card(page, trail.id).click();
      await expect(finding(page)).toBeInViewport();
      if (verdict) {
        data.answer(verdict);
        await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
      }
      await settleMapIconsAndDraw(page);
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(file);
    });
  }

  /** Lets the first two reads of each walk file fail; any later one waits for answer("continue" | "fail"). */
  async function loseWalkData(page) {
    let answer;
    const decision = new Promise((resolve) => { answer = resolve; });
    const reads = {};
    let settled = null;
    await page.route(/\/data\/walks(-trails)?\.json$/, async (route) => {
      const url = route.request().url();
      reads[url] = (reads[url] || 0) + 1;
      const verdict = reads[url] <= 2 ? "fail" : settled || await decision;
      if (verdict === "fail") await route.abort().catch(() => {});
      else await route.continue().catch(() => {});
    });
    const given = () => Object.values(reads).filter((count) => count >= 2).length;
    return { given, answer: (verdict) => { settled = verdict; answer(verdict); } };
  }

  /** Opens /walks with no walk data at all, both reads given up, so the notice with Retry is above the list. */
  async function walksFailed(page) {
    await prepare(page, { beta: true });
    await holdBootReadsOpen(page);
    const data = await loseWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible();
    await expect.poll(data.given).toBe(2);
    await waitForUiToSettle(page);
    return data;
  }

  const firstCardId = (page) => page.locator("#inspectorBody .walk-card").first().getAttribute("data-walk-id");

  for (const place of ["at the top of the list", "part way down the list"]) {
    test(`a card tapped ${place} after the walk data failed does not move`, async ({ page }) => {
      const data = await walksFailed(page);
      const id = place === "at the top of the list" ? await firstCardId(page) : trails[trails.length - 1].id;
      await card(page, id).scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      const top = await cardTop(page, id);
      await card(page, id).click();
      await expect(finding(page)).toBeInViewport();
      await waitForUiToSettle(page);
      expect(Math.abs(await cardTop(page, id) - top)).toBeLessThanOrEqual(2);
      data.answer("fail");
      await expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeInViewport();
      await expect(page.getByRole("button", { name: "Retry" })).toBeInViewport();
      await waitForUiToSettle(page);
      expect(Math.abs(await cardTop(page, id) - top)).toBeLessThanOrEqual(2);
    });
  }

  test("the notice for a tapped walk can be scrolled off the top of the list", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    await card(page, trail.id).click();
    data.answer("fail");
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
    await waitForUiToSettle(page);
    await page.locator("#inspector .inspector-scroll").evaluate((node) => { node.scrollTop = 0; });
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
    // Nothing lies over the first thing in the list: the notice sits above it, in the flow.
    const boxes = await page.evaluate(() => {
      const status = document.querySelector("#inspectorBody .town-notice");
      const next = (status.closest(".walks-pinned") || status).nextElementSibling;
      return { notice: status.getBoundingClientRect().bottom, next: next.getBoundingClientRect().top };
    });
    expect(boxes.notice).toBeLessThanOrEqual(boxes.next + 1);
  });

  test("the notice for a tapped walk is gone after leaving the walks page and coming back", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    await card(page, trail.id).click();
    await expect(finding(page)).toBeInViewport();
    data.answer("fail");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby/);
    await waitForUiToSettle(page);
    await page.locator('#inspector [data-town-tab="walks"]').click();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(card(page, WALK.id)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(finding(page)).toHaveCount(0);
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toHaveCount(0);
  });

  /** Opens a trail walk's own address, as from a shared link, while the trail walk file cannot be read until release(). */
  async function openSharedTrailLink(page, { offline = false } = {}) {
    await prepare(page, { beta: true });
    if (offline) await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
    let up = false;
    await page.route("**/data/walks-trails.json", (route) => (up ? route.continue() : route.abort()));
    await gotoAndWaitForMap(page, `/walks/${trails[0].id}`);
    await expect(card(page, WALK.id)).toBeVisible();
    return { release: () => { up = true; } };
  }

  test("a shared link to a trail walk whose data does not come says so, and Retry opens it", async ({ page }) => {
    const data = await openSharedTrailLink(page);
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
    await expect(page).toHaveURL(new RegExp(`/walks/${trails[0].id}$`));
    await waitForUiToSettle(page);
    data.release();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#inspectorTitle")).toContainText(trails[0].title);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
  });

  test("a shared link to a trail walk opened offline says the walk opens when back online", async ({ page }) => {
    await openSharedTrailLink(page, { offline: true });
    await expect(page.locator("#inspectorBody").getByText("You're offline. This walk opens when you're back online.")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });

  test("Back from a walk opened after a shared trail link failed returns to the walks list", async ({ page }) => {
    await openSharedTrailLink(page);
    await waitForUiToSettle(page);
    await card(page, WALK.id).click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/walks/${trails[0].id}$`));
    await expect(card(page, OTHER.id)).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
  });

  test("snapshot: walks list after a shared trail link does not come", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN);
    await openSharedTrailLink(page);
    await expect(page.locator("#inspectorBody").getByText("That walk couldn't be loaded.")).toBeInViewport();
    await settleMapIconsAndDraw(page);
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("walks-list-shared-trail-link-failed.png");
  });

  test("the Nearby tab on the walks page titles the tab Nearby", async ({ page }) => {
    await prepare(page, { beta: true });
    await gotoAndWaitForMap(page, "/walks");
    await page.waitForFunction(() => loadedWalks() && loadedTowns());
    await waitForUiToSettle(page);
    await expect(page).toHaveTitle("Walks near Epping Forest | Epping Forest Finds");
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby/);
    await waitForUiToSettle(page);
    await expect(page).toHaveTitle("Nearby | Epping Forest Finds");
  });

  test("a walk card opened from the keyboard keeps focus while the walks page redraws", async ({ page }) => {
    const data = await walksFailed(page);
    const id = trails[trails.length - 1].id;
    const focused = () => page.evaluate(() => document.activeElement?.matches(".walk-card") ? document.activeElement.dataset.walkId : document.activeElement?.tagName);
    await card(page, id).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/walks/${id}$`));
    await expect(finding(page)).toBeVisible();
    expect(await focused()).toBe(id);
    data.answer("fail");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(await focused()).toBe(id);
  });

  const focusedText = (page) => page.evaluate(() => document.activeElement === document.body ? "(page body)" : document.activeElement.textContent.trim());
  const focusedWalk = (page) => page.evaluate(() => document.activeElement?.matches(".walk-card") ? document.activeElement.dataset.walkId : document.activeElement?.tagName);
  const retryButton = (page) => page.getByRole("button", { name: "Retry" });

  for (const outcome of ["fail", "succeed"]) {
    test(`Retry pressed from the keyboard keeps focus on the walks page when the read ${outcome}s`, async ({ page }) => {
      const data = await walksFailed(page);
      await retryButton(page).focus();
      await page.keyboard.press("Enter");
      await expect(finding(page)).toBeVisible();
      await expect.poll(() => focusedText(page)).toBe("Finding walks\u2026");
      data.answer(outcome === "fail" ? "fail" : "continue");
      if (outcome === "fail") await expect(retryButton(page)).toBeFocused();
      else await expect(page.locator("#inspectorBody button.walk-card").first()).toBeFocused();
    });
  }

  test("Retry pressed from the keyboard for a tapped walk leaves focus on its title when it opens", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    await card(page, trail.id).click();
    data.answer("fail");
    await expect(retryButton(page)).toBeVisible();
    await waitForUiToSettle(page);
    data.answer("continue");
    await retryButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toBeFocused();
  });

  test("the walks page says aloud that it is looking, and that the walks could not be loaded", async ({ page }) => {
    const data = await walksFailed(page);
    // The panel's standing live region, there before anything is written to it; a region added with its words is often skipped.
    const spoken = page.locator("#inspectorStatus");
    await expect(spoken).toHaveText("Walks couldn't be loaded.");
    await expect(page.locator('#inspectorBody [role="status"], #inspectorBody [aria-live="polite"].town-notice')).toHaveCount(0);
    await retryButton(page).click();
    await expect(spoken).toHaveText("Finding walks\u2026");
    data.answer("fail");
    await expect(spoken).toHaveText("Walks couldn't be loaded.");
    await page.locator("#nearbyToggle").click();
    await expect(spoken).not.toHaveText("Walks couldn't be loaded.");
  });

  test("a walk link focused before the app has started keeps focus as the app takes over the list", async ({ page }) => {
    await prepare(page, { beta: true });
    await holdBootReadsOpen(page);
    const data = await holdWalkData(page);
    let start;
    const gate = new Promise((resolve) => { start = resolve; });
    await page.route(/\/js\/app\.js(\?.*)?$/, async (route) => { await gate; await route.continue(); });
    await page.goto("/walks", { waitUntil: "commit" });
    await card(page, WALK.id).focus();
    expect(await focusedWalk(page)).toBe(WALK.id);
    start();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && loadedTowns());
    await waitForUiToSettle(page);
    expect(await focusedWalk(page)).toBe(WALK.id);
    data.release();
    await expect(page.locator("#inspectorBody a.walk-card")).toHaveCount(0);
    await waitForUiToSettle(page);
    expect(await focusedWalk(page)).toBe(WALK.id);
  });

  test("a scrolled walks list does not move when the walk data fails", async ({ page }) => {
    await prepare(page, { beta: true });
    await holdBootReadsOpen(page);
    const data = await holdWalkData(page);
    await gotoAndWaitForMap(page, "/walks");
    await waitForUiToSettle(page);
    const id = trails[trails.length - 1].id;
    await card(page, id).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    const top = await cardTop(page, id);
    data.fail();
    await expect(retryButton(page)).toBeAttached();
    await waitForUiToSettle(page);
    expect(Math.abs(await cardTop(page, id) - top)).toBeLessThanOrEqual(2);
  });

  test("one Back returns to the walks list after two trail walks were tapped without their data", async ({ page }) => {
    await walksFailed(page);
    for (const trail of trails.slice(-2)) {
      await card(page, trail.id).click();
      await expect(page).toHaveURL(new RegExp(`/walks/${trail.id}$`));
    }
    await page.goBack();
    await expect(page).toHaveURL(/\/walks$/);
  });

  test("one Back returns to the walks list from a walk opened after a trail walk did not load", async ({ page }) => {
    const { data, trail } = await scrolledToTrailWithoutItsData(page);
    await card(page, trail.id).click();
    data.answer("fail");
    await expect(retryButton(page)).toBeVisible();
    await card(page, WALK.id).click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(card(page, OTHER.id)).toBeVisible();
  });

  test("offline, the walks list says when walk details will load", async ({ page, context }) => {
    const data = await walksFailed(page);
    await context.setOffline(true);
    data.answer("fail");
    await retryButton(page).click();
    await expect(page.locator("#inspectorBody").getByText("You're offline. Walk details load when you're back online.")).toBeVisible();
    await expect(card(page, WALK.id)).toBeVisible();
  });

  for (const [name, file, state] of [
    ["looking for a walk tapped on slow data", "walks-list-slow-tapped.png", "slow"],
    ["after a tap on failed walk data", "walks-list-failed-data-tapped.png", "failed"],
    ["after a trail walk tapped offline", "walks-list-tapped-offline.png", "offline"],
  ]) {
    test(`snapshot: walks list ${name}`, async ({ page, context }) => {
      await page.clock.setFixedTime(FROZEN);
      // The read the tap starts is held, as the Retry button's is below.
      await page.addInitScript(() => {
        const real = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => real.call(window, fn, ms === 8000 ? 60000 : ms, ...rest);
      });
      let id;
      if (state === "slow") {
        await prepare(page, { beta: true });
        await holdBootReadsOpen(page);
        await holdWalkData(page);
        await gotoAndWaitForMap(page, "/walks");
        await waitForUiToSettle(page);
        id = trails[trails.length - 1].id;
        await card(page, id).scrollIntoViewIfNeeded();
        await card(page, id).click();
        await expect(finding(page)).toBeInViewport();
      } else if (state === "failed") {
        const data = await walksFailed(page);
        id = trails[trails.length - 1].id;
        await card(page, id).scrollIntoViewIfNeeded();
        await waitForUiToSettle(page);
        const top = await cardTop(page, id);
        await card(page, id).click();
        await expect(finding(page)).toBeInViewport();
        await settleMapIconsAndDraw(page);
        await waitForUiToSettle(page);
        // No mask, as below.
        await expect(page).toHaveScreenshot("walks-list-failed-data-looking.png");
        data.answer("fail");
        await expect(page.getByRole("button", { name: "Retry" })).toBeInViewport();
        await waitForUiToSettle(page);
        expect(Math.abs(await cardTop(page, id) - top)).toBeLessThanOrEqual(2);
      } else {
        const { data, trail } = await scrolledToTrailWithoutItsData(page);
        id = trail.id;
        await context.setOffline(true);
        data.answer("fail");
        await card(page, id).click();
        await expect(page.locator("#inspectorBody").getByText("You're offline. This walk opens when you're back online.")).toBeInViewport();
      }
      await expect(card(page, id)).toBeInViewport();
      await settleMapIconsAndDraw(page);
      await waitForUiToSettle(page);
      // No mask: #mapCanvas fills the viewport, and a mask would paint over the panel with it.
      await expect(page).toHaveScreenshot(file);
    });
  }

  const snapshots = [
    { name: "without walk data", file: "walks-list-without-walk-data.png", data: "fail", ready: (page) => expect(page.locator("#inspectorBody").getByText("Walks couldn't be loaded.")).toBeVisible() },
    { name: "while the walk data is slow", file: "walks-list-slow-walk-data.png", data: "hold", ready: async (page) => {
      await expect(page.locator("#inspectorBody .walks-skeleton, #inspectorBody .town-notice")).toHaveCount(0);
    } },
    { name: "while Retry is looking", file: "walks-list-retrying.png", data: "retry", ready: (page) => expect(page.locator("#inspectorBody").getByText("Finding walks\u2026")).toBeVisible() },
    { name: "without the trail walk data", file: "walks-list-without-trail-data.png", data: "trails", ready: (page) => expect(page.locator("#inspectorBody button.walk-card").first()).toBeVisible() },
  ];
  for (const shot of snapshots) {
    test(`snapshot: walks list ${shot.name}`, async ({ page }) => {
      await page.clock.setFixedTime(FROZEN);
      // The slow and retrying states last only until the loader gives up on the read.
      await holdBootReadsOpen(page);
      // The same for the Retry button's own read (8s, retryWalksNow).
      await page.addInitScript(() => {
        const real = window.setTimeout;
        window.setTimeout = (fn, ms, ...rest) => real.call(window, fn, ms === 8000 ? 60000 : ms, ...rest);
      });
      await prepare(page, { beta: true });
      let retried = false;
      let reads = 0;
      await page.route(shot.data === "trails" ? "**/data/walks-trails.json" : /\/data\/walks(-trails)?\.json$/, async (route) => {
        if (route.request().url().endsWith("/walks.json")) reads += 1;
        if (shot.data === "hold" || retried) return; // left unanswered
        await route.abort();
      });
      await gotoAndWaitForMap(page, "/walks");
      if (shot.data === "retry") {
        await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
        await waitForUiToSettle(page);
        retried = true;
        await page.getByRole("button", { name: "Retry" }).click();
      }
      await shot.ready(page);
      await expect(card(page, WALK.id)).toBeVisible();
      await settleMapIconsAndDraw(page);
      await waitForUiToSettle(page);
      // No mask: #mapCanvas fills the viewport, and a mask would paint over the panel with it.
      await expect(page).toHaveScreenshot(shot.file);
    });
  }
});
