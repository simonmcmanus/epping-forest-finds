/**
 * The panel a checkpoint opens on a trail walk: the same layout as a stop's panel (progress bars across the top, a full-width title,
 * "All checkpoints" on a line of its own) and a fact box only when there is a real fact.
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

// `reached` seeds the checkpoints the walker has already reached, through the storage the app itself writes (ff-walk-checkpoints-v1).
// `legacy` also records them as reached under the old rule (ff-walk-checkpoints-legacy-v1, 1 coin each); otherwise the legacy ledger is
// seeded empty, so they are reached under the current rule and pay their points.
async function openCheckpoint(page, walkId, order, { reached = null, legacy = false } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  if (reached) await page.addInitScript(([key, legacyKey, value, legacyValue]) => { localStorage.setItem(key, value); localStorage.setItem(legacyKey, legacyValue); }, ["ff-walk-checkpoints-v1", "ff-walk-checkpoints-legacy-v1", JSON.stringify({ [walkId]: reached }), legacy ? JSON.stringify({ [walkId]: reached }) : "{}"]);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${walkId}`);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(`[data-walk-checkpoint="${order}"]`).first().click();
  await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
  await waitForUiToSettle(page); // the panel slides in
}

test.describe("walk checkpoint panel", () => {
  test("checkpoint rows on a trail walk carry no town badge", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await page.locator(".walk-checkpoint-panel [data-walk-all-checkpoints], .walk-checkpoint-panel button", { hasText: "All checkpoints" }).first().click();
    await expect(page.locator(".walk-checkpoints .walk-stop-row").first()).toBeVisible();
    await expect(page.locator(".walk-checkpoints .walk-stop-town")).toHaveCount(0);
  });

  test("a checkpoint panel has no header shield and ends with the town shield links", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-head").getByRole("link")).toHaveCount(0);
    await expect(page.locator(".walk-checkpoint-panel .walk-places").getByRole("link").first()).toHaveAttribute("href", /\/places\/[a-z-]+\/?$/);
    const last = await page.evaluate(() => document.querySelector(".walk-checkpoint-panel .walk-stop-body").lastElementChild.classList.contains("walk-places"));
    expect(last, "the row is the last thing in the panel").toBe(true);
  });

  test("snapshot: checkpoint panel with the town shields pinned at the bottom", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await expect(page.locator(".walk-checkpoint-panel .walk-places")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-panel-places-row.png");
  });

  test("a bend checkpoint shows no filler fact and no empty fact box", async ({ page }) => {
    await openCheckpoint(page, "london-loop-section-20", 1);
    await expect(page.getByText("The route turns here")).toHaveCount(0);
    await expect(page.locator(".walk-checkpoint-panel .walk-fact")).toHaveCount(0);
    await expect(page.getByText("Did you know")).toHaveCount(0);
  });

  test("a veteran tree checkpoint shows the tree page's facts: tag, status, girth, age and the monarch history badge", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    const facts = page.locator(".walk-checkpoint-panel .tree-facts");
    await expect(facts).toContainText("Tag number");
    await expect(facts).toContainText("Status");
    await expect(facts).toContainText("Girth");
    await expect(facts).toContainText("2.04m");
    await expect(facts).toContainText("Estimated age");
    await expect(facts.locator(".tree-history-badge")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .technical-details summary")).toHaveText("Technical data");
    await expect(page.locator(".walk-checkpoint-panel .walk-fact")).toHaveCount(0);
  });

  test("snapshot: checkpoint panel, a veteran tree with its technical data open", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await expect(page.locator(".walk-checkpoint-panel .technical-details summary")).toBeVisible();
    await page.locator(".walk-checkpoint-panel .technical-details summary").click();
    await page.locator(".walk-checkpoint-panel .technical-details").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-technical-data.png");
  });

  test("a newly reached checkpoint keeps its live number and plays the Forest Reward marker treatment", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const checkpoint = checkpointsFor("golden-hill-trail", walkCheckpointsData).find((item) => item.order === 3);
      state.rawUserLocation = { accuracy: 5, receivedAt: Date.now(), latitude: checkpoint.lat, longitude: checkpoint.lon };
      tickOpenWalkCheckpoints(checkpoint.lat, checkpoint.lon);
    });
    const marker = page.locator(".walk-checkpoint-panel .walk-stop-badge");
    await expect(marker).toHaveClass(/is-just-reached/);
    await expect(marker.locator(".walk-stop-number")).toHaveText("3");
    await expect(marker.locator("img")).toHaveAttribute("src", "data/icons/walk-stops/round-waymark.png");
    await expect(marker.locator(".walk-stop-reward-burst")).toBeVisible();
  });

  test("the title has the full panel width and All checkpoints sits on a line of its own", async ({ page }) => {
    await openCheckpoint(page, "london-loop-section-20", 1);
    const box = (selector) => page.locator(selector).first().boundingBox();
    const heading = await box(".walk-checkpoint-panel .walk-stop-heading");
    const body = await box(".walk-checkpoint-panel .walk-stop-body");
    const back = await box(".walk-checkpoint-panel [data-walk-checkpoint-back]");
    expect(heading.x + heading.width, "the heading runs to the right edge of the panel").toBeGreaterThan(body.x + body.width - 8);
    expect(back.y, "the link is below the title block").toBeGreaterThanOrEqual(heading.y + heading.height - 1);
  });

  test("the progress bars show every checkpoint, mark the open one, and a tap opens another", async ({ page }) => {
    await openCheckpoint(page, "london-loop-section-20", 1);
    const bars = page.locator(".walk-checkpoint-panel .walk-segment");
    expect(await bars.count()).toBeGreaterThan(2);
    await expect(bars.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(bars.nth(0)).toHaveAccessibleName(/^Checkpoint 1 of \d+/);
    await bars.nth(2).click();
    // The old panel slides out while the new one slides in: the newest is the last in the DOM.
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub").last()).toContainText("Checkpoint 3");
    await expect(page.locator(".walk-checkpoint-panel").last().locator(".walk-segment").nth(2)).toHaveAttribute("aria-current", "step");
  });

  test("snapshot: checkpoint panel, a bend with no facts", async ({ page }) => {
    await openCheckpoint(page, "london-loop-section-20", 1);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-bend.png");
  });

  test("snapshot: checkpoint panel, a veteran tree with the tree page's facts", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3);
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree.png");
  });

  test("snapshot: checkpoint panel, a veteran tree reached under the old rule (legacy, 1 coin earned)", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3, { reached: ["golden-hill-trail#3"], legacy: true });
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-earned")).toContainText("1 coin earned");
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-reached.png");
  });

  test("snapshot: checkpoint panel, a veteran tree reached under the current rule (10 coins earned)", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 3, { reached: ["golden-hill-trail#3"] });
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-earned")).toContainText("10 coins earned");
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-reached-points.png");
  });

  test("snapshot: a trail walk's screen scrolled to its Checkpoints and Places", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/walks/golden-hill-trail");
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await expect(page.locator(".walk-detail [data-walk-checkpoint]").first()).toBeVisible();
    await page.locator(".walk-detail .walk-places").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-trail-checkpoints-places.png");
  });

  test("Start again on a finished trail walk also clears its ticked checkpoints and the coins they earned", async ({ page }) => {
    await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); }, ["ff-walk-progress-v1", { "golden-hill-trail": { reached: [0], startedAt: 1, completedAt: 2 } }]);
    await openCheckpoint(page, "golden-hill-trail", 3, { reached: ["golden-hill-trail#3"] });
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-earned")).toContainText("10 coins earned");
    await page.locator("[data-walk-checkpoint-back]").click();
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByRole("button", { name: "Yes, start again" }).click();
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    await expect(page.locator(".walk-checkpoint-earned")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ff-walk-checkpoints-v1"))).not.toContain("golden-hill-trail#3");
  });

  test("moving between stops keeps the walk header: its title and icon are the same elements, not re-rendered", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/walks/loughton-pub-crawl");
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__walkHeaderTitle = document.getElementById("inspectorTitle");
      window.__walkHeaderIcon = document.querySelector(".walk-title-icon");
    });
    // The compact stop header is never dropped on the way: no mutation ever clears its state, so it cannot paint at its overview size.
    await page.evaluate(() => {
      window.__headerDrops = 0;
      window.__headerObserver = new MutationObserver((records) => {
        for (const r of records) if (!(r.oldValue || "").includes("is-walk-stop")) window.__headerDrops += 1; // a class change made while the state was already cleared
      });
      window.__headerObserver.observe(document.querySelector(".inspector"), { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    });
    await page.locator('[data-walk-segment="1"]').first().click();
    await expect(page.locator(".walk-stop-sub")).toHaveText("Stop 2 of " + (await page.evaluate(() => loadedWalkById("loughton-pub-crawl").stops.length)));
    await waitForUiToSettle(page);
    const kept = await page.evaluate(() => ({
      title: document.getElementById("inspectorTitle") === window.__walkHeaderTitle,
      icon: document.querySelector(".walk-title-icon") === window.__walkHeaderIcon,
      stop: document.querySelector(".inspector").classList.contains("is-walk-stop"),
    }));
    expect(kept).toEqual({ title: true, icon: true, stop: true });
    expect(await page.evaluate(() => { window.__headerObserver.disconnect(); return window.__headerDrops; }), "the compact header state is never cleared").toBe(0);
  });
});

// The walk page's checkpoint section for a trail walk. `reached` seeds checkpoints reached under the current rule: the legacy ledger
// (ff-walk-checkpoints-legacy-v1) is seeded empty so none of them is counted at the old one-coin value.
// `legacy` seeds those reaches into the legacy ledger as well (old one-coin value).
async function openTrailWalkPage(page, walkId, { reached = null, legacy = false } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  if (reached) {
    await page.addInitScript(([key, legacyKey, value, legacyValue]) => { localStorage.setItem(key, value); localStorage.setItem(legacyKey, legacyValue); }, ["ff-walk-checkpoints-v1", "ff-walk-checkpoints-legacy-v1", JSON.stringify({ [walkId]: reached }), legacy ? JSON.stringify({ [walkId]: reached }) : "{}"]);
  }
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, `/walks/${walkId}`);
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
}

test.describe("walk page tree checkpoints", () => {
  test("snapshot: walk page, verified tree checkpoint (10 coins earned)", async ({ page }) => {
    await openTrailWalkPage(page, "golden-hill-trail", { reached: ["golden-hill-trail#3"] });
    const row = page.locator('.walk-checkpoints [data-walk-checkpoint="3"]');
    await expect(row).toContainText("10 coins earned");
    await expect(row).toContainText("T-20828");
    await row.scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-page-tree-checkpoint-reached.png");
  });

  test("snapshot: walk page, legacy tree reached (1 coin earned)", async ({ page }) => {
    await openTrailWalkPage(page, "holly-trail", { reached: ["holly-trail#1"], legacy: true });
    const row = page.locator('.walk-checkpoints [data-walk-checkpoint="1"]');
    await expect(row).toContainText("1 coin earned");
    await expect(page.getByText("This walk has no points to earn.")).toHaveCount(0);
    await row.scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-page-legacy-tree-reached.png");
    await row.click();
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-earned")).toContainText("1 coin earned");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-legacy-tree-reached.png");
  });

  test("snapshot: walk page, unreached tree checkpoint with tag, info and +10", async ({ page }) => {
    await openTrailWalkPage(page, "golden-hill-trail");
    const row = page.locator('.walk-checkpoints [data-walk-checkpoint="3"]');
    await expect(row).toContainText("T-20828");
    await expect(row).toContainText("Common Beech (Fagus sylvatica), girth 2.04 m.");
    await expect(row.locator(".walk-checkpoint-offer")).toContainText("10");
    await row.scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-page-tree-checkpoint-unreached.png");
  });

  test("snapshot: walk page, no tree checkpoints (no points to earn)", async ({ page }) => {
    await openTrailWalkPage(page, "chestnut-trail");
    await expect(page.getByText("This walk has no points to earn.")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-page-no-points.png");
  });
});
