/**
 * The Veteran tree walk at High Beach: its stops are real register trees, shown by tag number, each opening the tree's own page
 * and paying one coin once its tree is verified. spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");
const WALKS = require("../../data/walks.json").walks;

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const WALK = WALKS.find((walk) => walk.id === "veteran-tree-walk");
const TREES = WALK.stops.filter((stop) => stop.tree);
// Tag 4951, the third widest tagged beech.
const BEECH_INDEX = WALK.stops.findIndex((stop) => stop.tree === 21070);
const BEECH = WALK.stops[BEECH_INDEX];

const json = (body) => ({ contentType: "application/json", body: JSON.stringify(body) });

// A signed-out device and an overlay with nothing checked yet, so nothing on screen depends on the network.
async function mockCommunity(page) {
  await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
  await page.route(/\/api\/community\/overlay\?me=/, (route) => route.fulfill(json({ points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 })));
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
  await page.route("**/api/community/report", (route) => route.fulfill(json({ ok: true })));
}

async function openWalkPage(page, hash = "", walkId = WALK.id, { overlayFails = false, entries = null } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await mockCommunity(page);
  // A later route wins, so these replace the mock's overlay.
  if (entries) await page.route("**/api/community/overlay", (route) => route.fulfill(json({ generatedAt: 1, entries })));
  if (overlayFails) await page.route("**/api/community/overlay", (route) => route.abort());
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${walkId}${hash}`);
  await page.waitForFunction(() => loadedWalks() && state.trees.length);
  await waitForUiToSettle(page);
}

const panel = (page) => page.locator(".walk-stop-panel");
const verifyButton = (page) => panel(page).locator('[data-community-target^="tree:"] .community-verify');
async function expectNoEmptyRangeBox(card) {
  for (const box of await card.locator(".community-range:visible").all()) expect((await box.innerText()).trim()).not.toBe("");
  expect(await card.innerText()).not.toMatch(/\+\s?\d/);
}
const treeTile = (page) => panel(page).getByRole("link", { name: /Open this tree/ });
const headerCoinEarned = (page) => panel(page).locator(".walk-stop-head").getByRole("img", { name: "Coin earned" });

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

// Scroll the stop panel to its foot, where the check card and the tree tile are.
async function showVerifyCard(page) {
  await treeTile(page).evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(verifyButton(page)).toBeInViewport({ ratio: 1 });
  await expect(treeTile(page)).toBeInViewport({ ratio: 0.95 });
}

async function showMonarchBox(page) {
  const box = panel(page).locator(".tree-measurement-story");
  await box.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(box.locator(".tree-history-badge")).toBeInViewport({ ratio: 1 });
}

// Scroll the walk page to its tree rows.
async function showTreeRows(page) {
  const rows = page.locator(".walk-stops-section .walk-stop-row");
  await page.locator(".walk-stops-section").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(rows.nth(1)).toBeInViewport({ ratio: 1 });
  await expect(rows.nth(2)).toBeInViewport();
}

const verifiedInLog = (page, record) => page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-community-local-v1", JSON.stringify({ [`tree:${record}`]: { id: "r1", status: "VERIFIED", ts: 1 } })]);

test("an old link to the pollard trail opens the veteran tree walk afresh, without the old walk's ticks", async ({ page }) => {
  // What a walker who finished the three-stop trail this replaces has on their device.
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-walk-progress-v1", JSON.stringify({ "pollard-trees-trail": { reached: [0, 1, 2], startedAt: 1, updatedAt: 2, completedAt: 2 } })]);
  await openWalkPage(page, "", "pollard-trees-trail");
  await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
  await expect(page.locator("#inspectorTitle")).toHaveText("Veteran tree walk");
  await expect(page.locator(".walk-stops-section .walk-stop-row")).toHaveCount(WALK.stops.length);
  await expect(page.locator(".walk-stops-section .walk-stop-row.is-reached")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
  // The older hash form, which no server sees.
  await gotoAndWaitForMap(page, "/nearby#walk=pollard-trees-trail");
  await expect(page).toHaveURL(new RegExp(`/walks/${WALK.id}$`));
});

test("the veteran tree walk lists each tree once by its tag, with one coin to earn for each", async ({ page }) => {
  await openWalkPage(page);
  await expect(page.locator("#inspectorTitle")).toHaveText("Veteran tree walk");
  await expect(page.locator("#inspectorBody")).toContainText("Verify a tree to earn its walk coin.");
  const rows = page.locator(".walk-stops-section .walk-stop-row");
  await expect(rows).toHaveCount(WALK.stops.length);
  await expect(rows.locator(".walk-stop-name")).toHaveText(WALK.stops.map((stop) => stop.name));
  await expect(rows.locator(".walk-checkpoint-reward")).toHaveCount(TREES.length);
  await expect(page.locator(".walk-stats .walk-coins-badge")).toContainText(`+${TREES.length}`);
  await expect(page.locator(".walk-checkpoints")).toHaveCount(0);
});

test("a tree stop opens that tree's page, and Back returns to the stop", async ({ page }) => {
  await openWalkPage(page);
  await page.locator(`[data-walk-stop="${BEECH_INDEX}"]`).click();
  await expect(panel(page).locator(".walk-stop-title")).toHaveText(BEECH.name);
  await expect(panel(page).locator(".walk-fact")).toContainText("third widest tagged beech");
  await treeTile(page).click();
  await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
  await expect(page.locator("#inspectorBody .tree-detail")).toContainText("4951");
  await page.goBack();
  await expect(panel(page).locator(".walk-stop-title")).toHaveText(BEECH.name);
});

test("a tree stop gives the tree page's age in its description and shows its monarch box", async ({ page }) => {
  await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
  const stopStory = panel(page).locator(".tree-measurement-story");
  await expect(stopStory.locator(".tree-history .tree-history-badge")).toBeVisible();
  const [age, year, history] = [
    await stopStory.locator(".tree-age-number").innerText(),
    await stopStory.locator(".tree-measurements dd small").innerText(),
    await stopStory.locator(".tree-history p").innerText(),
  ];
  const description = panel(page).locator(".walk-fact");
  await expect(description).toContainText("third widest tagged beech");
  await expect(description).toContainText(`Estimated age: ${age} years`);
  await expect(description).toContainText(year);
  // The age's question mark opens the same explanation as on the tree page.
  await stopStory.getByRole("button", { name: "How we work out age and girth" }).click();
  await expect(panel(page).getByRole("dialog")).toContainText("it is an estimate, not a count of rings");
  await panel(page).getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await treeTile(page).click();
  const treeStory = page.locator("#inspectorBody .tree-detail .tree-measurement-story");
  await expect(treeStory.locator(".tree-age-number")).toHaveText(age);
  await expect(treeStory.locator(".tree-measurements dd small")).toHaveText(year);
  await expect(treeStory.locator(".tree-history p")).toHaveText(history);
});

test("each tree in the walk's stop list is described with its estimated age", async ({ page }) => {
  await openWalkPage(page);
  const rows = page.locator(".walk-stops-section .walk-stop-row");
  await expect(rows.locator(".walk-stop-fact").filter({ hasText: /Estimated age: ~\d+ years.*\(c\.\d+\)/ })).toHaveCount(TREES.length);
  await expect(rows.first()).not.toContainText("Estimated age");
});

test("a tree stop reads check-in, Did you know, monarch box, check card, then the tree's page, with only the walk's coin figure", async ({ page }) => {
  await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
  const tops = [];
  for (const part of [panel(page).locator(".walk-nav-row"), panel(page).locator(".walk-fact"), panel(page).locator(".tree-measurement-story"), panel(page).locator(".walk-stop-verify"), treeTile(page)]) {
    await expect(part).toBeVisible();
    tops.push((await part.boundingBox()).y);
  }
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  // The community's "up to +3" chip would contradict the walk's +1.
  await expect(panel(page).locator(".community-high-value-lead")).toHaveCount(1);
  await expect(panel(page).locator(".community-high-value-lead")).toBeHidden();
});

test("on a wide screen a tree stop's whole description, age included, is on show", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // The longest description on the walk.
  const longest = WALK.stops.reduce((best, stop, index) => (stop.tree && (stop.fact.length > (WALK.stops[best]?.fact?.length || 0)) ? index : best), 1);
  await openWalkPage(page, `#stop-${longest + 1}`);
  const fact = panel(page).locator(".walk-fact");
  await expect(fact).toContainText("Estimated age");
  expect(await fact.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test("with location off and no community data, the check card has no empty box, and no points figure", async ({ page }) => {
  await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`, WALK.id, { overlayFails: true });
  const card = panel(page).locator(".walk-stop-verify");
  await card.locator(".community-quiet-toggle").click();
  await expect(verifyButton(page)).toBeVisible();
  for (const box of await card.locator(".community-range:visible").all()) expect((await box.innerText()).trim()).not.toBe("");
  expect(await card.innerText()).not.toMatch(/\+\s?\d/);
});

test.describe("some way off a tree stop", () => {
  // About 300 m south of the beech.
  test.use({ geolocation: { latitude: BEECH.lat - 0.0027, longitude: BEECH.lon, accuracy: 5 }, permissions: ["geolocation"] });

  test("an already checked tree's card has no empty box, and no points figure", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`, WALK.id, { entries: { [`tree:${BEECH.tree}`]: { s: "confirmed", n: 2, t: 1 } } });
    const card = panel(page).locator(".walk-stop-verify");
    await expect(card.locator('.community-check[data-tier="far"]')).toBeVisible();
    await card.locator(".community-quiet-toggle").click();
    await expect(verifyButton(page)).toBeVisible();
    await expectNoEmptyRangeBox(card);
    // Answer, then reopen the answer: the edit view draws the card again.
    await verifyButton(page).click();
    await card.getByRole("button", { name: "Change" }).click();
    await expect(verifyButton(page)).toBeVisible();
    await expectNoEmptyRangeBox(card);
  });
});

test.describe("standing at a tree stop", () => {
  test.use({ geolocation: { latitude: BEECH.lat, longitude: BEECH.lon, accuracy: 5 }, permissions: ["geolocation"] });

  test("in range, the check card shows no points figure beside the walk's one coin", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await expect(verifyButton(page)).toBeVisible();
    await expect(panel(page).locator(".walk-stop-verify")).toContainText("Help check this tree");
    expect(await panel(page).locator(".walk-stop-verify").innerText()).not.toMatch(/\+\s?\d/);
  });

  test("changing an answer at the tree leaves no empty box either", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`, WALK.id, { entries: { [`tree:${BEECH.tree}`]: { s: "confirmed", n: 2, t: 1 } } });
    const card = panel(page).locator(".walk-stop-verify");
    await verifyButton(page).click();
    await card.getByRole("button", { name: "Change" }).click();
    await expect(verifyButton(page)).toBeVisible();
    await expectNoEmptyRangeBox(card);
  });

  test("checking in pays nothing; verifying the tree earns its one coin", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await panel(page).getByRole("button", { name: /I'm here/ }).click();
    await expect(panel(page).locator("[data-walk-next]")).toBeVisible();
    await expect(panel(page).getByRole("img", { name: "Coin earned" })).toHaveCount(0);
    await verifyButton(page).click();
    await expect(headerCoinEarned(page)).toBeVisible();
    await page.locator("[data-walk-end]").click();
    await expect(page.locator(".walk-stats .walk-coins-badge")).toContainText(`1 of ${TREES.length}`);
  });

  test("snapshot: veteran tree walk, a tree stop in range", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await expect(panel(page).getByRole("button", { name: /I'm here/ })).toBeInViewport();
    await settle(page);
    await expect(page).toHaveScreenshot("walk-tree-stop-near.png");
    await showMonarchBox(page);
    await settle(page);
    await expect(page).toHaveScreenshot("walk-tree-stop-monarch-box.png");
    await showVerifyCard(page);
    await settle(page);
    await expect(page).toHaveScreenshot("walk-tree-stop-verify-card.png");
  });

  test("snapshot: veteran tree walk, a tree stop checked in but not verified", async ({ page }) => {
    await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
    await panel(page).getByRole("button", { name: /I'm here/ }).click();
    await expect(panel(page).locator("[data-walk-next]")).toBeVisible();
    await expect(headerCoinEarned(page)).toHaveCount(0);
    await expect(verifyButton(page)).toBeVisible();
    // The arrival banner over the map goes by itself.
    await expect(page.locator(".walk-arrival-banner")).toHaveCount(0, { timeout: 10000 });
    await settle(page);
    await expect(page).toHaveScreenshot("walk-tree-stop-checked-in.png");
  });
});

test("snapshot: veteran tree walk, a tree stop whose coin is earned", async ({ page }) => {
  await verifiedInLog(page, BEECH.tree);
  await openWalkPage(page, `#stop-${BEECH_INDEX + 1}`);
  await expect(headerCoinEarned(page)).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("walk-tree-stop-coin-earned.png");
});

test("snapshot: veteran tree walk, the walk page", async ({ page }) => {
  await openWalkPage(page);
  await expect(page.locator(".walk-stops-section .walk-checkpoint-reward")).toHaveCount(TREES.length);
  await showTreeRows(page);
  await settle(page);
  await expect(page).toHaveScreenshot("walk-veteran-trees.png");
});

test("snapshot: veteran tree walk, the walk page with one tree verified", async ({ page }) => {
  // The first tree stop, so its earned coin is among the rows on screen.
  await verifiedInLog(page, TREES[0].tree);
  await openWalkPage(page);
  await showTreeRows(page);
  await expect(page.locator(".walk-stops-section .walk-stop-row").nth(1).getByRole("img", { name: "Coin earned" })).toBeInViewport();
  await settle(page);
  await expect(page).toHaveScreenshot("walk-veteran-trees-one-verified.png");
});
