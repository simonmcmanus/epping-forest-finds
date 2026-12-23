/**
 * The panel a checkpoint opens on a trail walk (and a tree on a curated walk, where it is one stop of the merged list): the same layout as a stop's panel (progress bars across the top, a full-width title,
 * "All checkpoints" on a line of its own) and a fact box only when there is a real fact.
 * spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, tapCanvasPoint, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

// `reached` seeds the checkpoints the walker has already reached, through the storage the app itself writes (ff-walk-checkpoints-v1).
async function openCheckpoint(page, walkId, order, { reached = null, verified = null } = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  // `verified` seeds the tree the walker has verified (a VERIFIED report in the community log): the only thing that earns a checkpoint's coin.
  if (verified) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-community-local-v1", JSON.stringify({ [`tree:${verified}`]: { id: "r1", status: "VERIFIED", ts: 1 } })]);
  if (reached) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-walk-checkpoints-v1", JSON.stringify({ [walkId]: reached })]);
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
    await openCheckpoint(page, "golden-hill-trail", 4);
    await page.locator(".walk-checkpoint-panel [data-walk-all-checkpoints], .walk-checkpoint-panel button", { hasText: "All checkpoints" }).first().click();
    await expect(page.locator(".walk-checkpoints .walk-stop-row").first()).toBeVisible();
    await expect(page.locator(".walk-checkpoints .walk-stop-town")).toHaveCount(0);
  });

  test("a checkpoint panel has no header shield and ends with the town shield links", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-head").getByRole("link")).toHaveCount(0);
    await expect(page.locator(".walk-checkpoint-panel .walk-places").getByRole("link").first()).toHaveAttribute("href", /\/places\/[a-z-]+\/?$/);
    const last = await page.evaluate(() => document.querySelector(".walk-checkpoint-panel .walk-stop-body").lastElementChild.classList.contains("walk-places"));
    expect(last, "the row is the last thing in the panel").toBe(true);
  });

  test("snapshot: checkpoint panel with the town shields pinned at the bottom", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
    await expect(page.locator(".walk-checkpoint-panel .walk-places")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-panel-places-row.png");
  });

  // A curated walk (data/walks.json) shows its stops and its tree checkpoints as one list, in order along the route, numbered 1..N.
  // Save the Forest: stop 1, stop 2, tree 3, tree 4, stop 5 (data/walk-checkpoints.json).
  async function openCuratedWalk(page, walkId) {
    await page.clock.setFixedTime(FIXED_NOW);
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, `/walks/${walkId}`);
    await page.waitForFunction(() => loadedWalks());
    await expect(page.locator(".walk-stops-section .walk-stop-row")).toHaveCount(5);
    await waitForUiToSettle(page);
  }

  const treeRow = (page, number) => page.locator(".walk-stops-section .walk-stop-item").nth(number - 1).locator("[data-walk-checkpoint]");

  test("a curated walk is one list of stops and trees numbered 1 to N, a coin on each tree, with no separate Checkpoints list", async ({ page }) => {
    await openCuratedWalk(page, "save-the-forest");
    await expect(page.locator(".walk-stops-section .detail-section-heading")).toHaveText("Stops along the way");
    await expect(page.getByRole("heading", { name: /^Checkpoints?$/ })).toHaveCount(0);
    await expect(page.locator(".walk-checkpoints")).toHaveCount(0);
    await expect(page.locator(".walk-stops-section .walk-stop-row")).toHaveCount(5);
    await expect(page.locator(".walk-stops-section .walk-stop-number")).toHaveText(["1", "2", "3", "4", "5"]);
    await expect(page.locator(".walk-stops-section .walk-checkpoint-reward")).toHaveCount(2);
    await expect(treeRow(page, 3).locator(".walk-checkpoint-reward")).toBeVisible();
    await expect(treeRow(page, 4).locator(".walk-checkpoint-reward")).toBeVisible();
    await expect(page.locator('.walk-stats [data-walk-stat="stops"]')).toContainText("5");
    await expect(page.locator(".walk-coins-badge")).toContainText("2");
  });

  test("tapping a tree in a curated walk's list opens its panel as Stop N of M, and the step arrows walk through stops and trees alike", async ({ page }) => {
    await openCuratedWalk(page, "save-the-forest");
    await treeRow(page, 3).click();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub")).toHaveText("Stop 3 of 5");
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-number")).toHaveText("3");
    await expect(page.locator(".walk-checkpoint-panel .walk-segment")).toHaveCount(5);
    await page.locator(".walk-checkpoint-panel [data-walk-step='1']").click();
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub")).toHaveText("Stop 4 of 5");
    await page.locator(".walk-checkpoint-panel [data-walk-step='1']").click();
    await expect(page.locator(".walk-stop-panel:not(.walk-checkpoint-panel) .walk-stop-sub")).toHaveText("Stop 5 of 5");
    await page.locator(".walk-stop-panel [data-walk-step='-1']").click();
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub")).toHaveText("Stop 4 of 5");
    await page.locator(".walk-checkpoint-panel .walk-segment").first().click();
    await expect(page.locator(".walk-stop-panel .walk-stop-sub")).toHaveText("Stop 1 of 5");
    await page.locator("[data-walk-end]").click();
    await expect(page.locator(".walk-stops-section .walk-stop-row")).toHaveCount(5);
  });

  test("tapping a numbered tree pin on a curated walk's map opens that tree's panel, like a stop's pin", async ({ page }) => {
    await openCuratedWalk(page, "save-the-forest");
    const point = await page.evaluate(() => {
      const walk = loadedWalkById("save-the-forest");
      const tree = checkpointsFor(walk.id, walkCheckpointsData).find((cp) => walkJourneyOf(walk, checkpointsFor(walk.id, walkCheckpointsData)).some((item) => item.kind === "checkpoint" && item.cp === cp));
      const p = worldToScreen(projectLonLat(tree.lon, tree.lat));
      return { x: p.x, y: p.y };
    });
    await tapCanvasPoint(page, point);
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub")).toHaveText("Stop 3 of 5");
  });

  test("a stop's panel on a curated walk counts the trees too: Stop N of M and one bar for each", async ({ page }) => {
    await openCuratedWalk(page, "save-the-forest");
    await page.locator(".walk-stops-section [data-walk-stop]").nth(1).click();
    await expect(page.locator(".walk-stop-panel .walk-stop-sub")).toHaveText("Stop 2 of 5");
    await expect(page.locator(".walk-stop-panel .walk-segment")).toHaveCount(5);
    await expect(page.locator(".walk-stop-panel [data-walk-step='-1']")).toBeEnabled();
    await page.locator(".walk-stop-panel [data-walk-step='1']").click();
    await expect(page.locator(".walk-checkpoint-panel .walk-stop-sub")).toHaveText("Stop 3 of 5");
  });

  test("snapshot: a curated walk with a tree reached", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-walk-checkpoints-v1", JSON.stringify({ "save-the-forest": ["save-the-forest#1"] })]);
    await openCuratedWalk(page, "save-the-forest");
    const row = treeRow(page, 3);
    await expect(row).toHaveClass(/is-reached/);
    await expect(row.locator(".walk-stop-check"), "arrival ticks the badge; the coin waits for the tree to be verified").toBeVisible();
    await expect(row.getByRole("img", { name: "Coin earned" })).toHaveCount(0);
    await page.locator(".walk-stops-section").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-curated-checkpoint-reached.png");
  });

  test("snapshot: a curated walk tree's panel, Stop N of M", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openCuratedWalk(page, "save-the-forest");
    await treeRow(page, 3).click();
    await expect(page.locator(".walk-checkpoint-panel")).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-curated-checkpoint-panel.png");
  });

  test("snapshot: a curated walk's stop panel numbered in the merged list", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openCuratedWalk(page, "save-the-forest");
    await page.locator(".walk-stops-section [data-walk-stop]").nth(1).click();
    await expect(page.locator(".walk-stop-panel .walk-stop-sub")).toHaveText("Stop 2 of 5");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-curated-merged-stop-panel.png");
  });

  test("snapshot: a curated walk page, one list of stops and trees with coins, and its numbered pins on the map", async ({ page }) => {
    await openCuratedWalk(page, "save-the-forest");
    await page.locator(".walk-stops-section").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-curated-checkpoints-coins.png");
  });

  test("a bend checkpoint shows no filler fact and no empty fact box", async ({ page }) => {
    await openCheckpoint(page, "london-loop-section-20", 1);
    await expect(page.getByText("The route turns here")).toHaveCount(0);
    await expect(page.locator(".walk-checkpoint-panel .walk-fact")).toHaveCount(0);
    await expect(page.getByText("Did you know")).toHaveCount(0);
  });

  test("a veteran tree checkpoint shows the tree page's facts: tag, status, girth, age and the monarch history badge", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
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

  test("the age sheet on a veteran tree says the girth is recorded, and its button keeps focus when the panel redraws", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
    const button = page.locator(".walk-checkpoint-panel .tree-age-info-button");
    const sheet = page.locator(".walk-checkpoint-panel .tree-age-info");
    await button.click();
    await expect(sheet.locator("p").first()).toHaveText("Girth is the distance around the trunk, as recorded in the veteran tree register.");
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(button).toBeFocused();
    await page.evaluate(() => renderWalkScreen({ inPlace: true })); // late checkpoint data, a filter or a tick
    await expect(button).toBeFocused();
    await button.press("Enter");
    await expect(sheet).toBeVisible();
  });

  test("snapshot: the age and girth sheet in dark mode, over a dark scrim, with no slide under reduced motion", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openCheckpoint(page, "golden-hill-trail", 4);
    await page.locator(".walk-checkpoint-panel .tree-age-info-button").click();
    const sheet = page.locator(".walk-checkpoint-panel .tree-age-info");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Close" })).toHaveClass(/\bbutton button-ghost\b/);
    const look = await sheet.evaluate((el) => ({
      scrim: getComputedStyle(el, "::backdrop").backgroundColor,
      animation: getComputedStyle(el).animationName,
    }));
    expect(look.animation).toBe("none");
    // A scrim dims what is behind it: every channel is dark, whichever theme is on.
    const channels = look.scrim.match(/[\d.]+/g).slice(0, 3).map(Number);
    const scale = look.scrim.startsWith("color(") ? 255 : 1;
    for (const channel of channels) expect(channel * scale).toBeLessThan(80);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-age-info-dark.png");
  });

  test("snapshot: checkpoint panel, a veteran tree with its technical data open", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
    await expect(page.locator(".walk-checkpoint-panel .technical-details summary")).toBeVisible();
    await page.locator(".walk-checkpoint-panel .technical-details summary").click();
    await page.locator(".walk-checkpoint-panel .technical-details").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-technical-data.png");
  });

  test("a newly reached checkpoint keeps its live number and plays the Forest Reward marker treatment", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const checkpoint = checkpointsFor("golden-hill-trail", walkCheckpointsData).find((item) => item.order === 4);
      state.rawUserLocation = { accuracy: 5, receivedAt: Date.now(), latitude: checkpoint.lat, longitude: checkpoint.lon };
      tickOpenWalkCheckpoints(checkpoint.lat, checkpoint.lon);
    });
    const marker = page.locator(".walk-checkpoint-panel .walk-stop-badge");
    await expect(marker).toHaveClass(/is-just-reached/);
    await expect(marker.locator(".walk-stop-number")).toHaveText("4");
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
    await openCheckpoint(page, "golden-hill-trail", 4);
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree.png");
  });

  test("a reached checkpoint whose tree is not verified keeps its coin available, not earned", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4, { reached: ["golden-hill-trail#4"] });
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toContainText("+1");
    await expect(page.getByRole("img", { name: "Coin earned" })).toHaveCount(0);
  });

  test("snapshot: checkpoint panel, a veteran tree reached but not yet verified, coin still to earn", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4, { reached: ["golden-hill-trail#4"] });
    await expect(page.locator(".walk-checkpoint-panel .walk-checkpoint-reward")).toContainText("+1");
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-reached-coin-to-earn.png");
  });

  test("snapshot: checkpoint panel, a veteran tree reached and verified with the coin earned", async ({ page }) => {
    await openCheckpoint(page, "golden-hill-trail", 4, { reached: ["golden-hill-trail#4"], verified: 20828 });
    await expect(page.locator(".walk-checkpoint-panel").getByRole("img", { name: "Coin earned" })).toBeVisible();
    await expect(page.locator(".walk-checkpoint-panel .tree-facts")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-checkpoint-tree-reached.png");
  });

  // The Common Beech (register 20828) of golden-hill-trail checkpoint 4 stands at 51.6625759, 0.055712; the fix is a fixed position fixture.
  const BEECH = { latitude: 51.6625759, longitude: 0.055712 };
  const metresNorth = (m) => ({ latitude: BEECH.latitude + m / 111320, longitude: BEECH.longitude, accuracy: 5 });

  test.describe("Verify card on a tree checkpoint", () => {
    test.describe("near the tree", () => {
      test.use({ geolocation: metresNorth(4), permissions: ["geolocation"] });
      test("snapshot: walk page, tree checkpoint with Verify card (near)", async ({ page }) => {
        await openCheckpoint(page, "golden-hill-trail", 4);
        await expect(page.locator(".walk-checkpoint-panel .community-verify")).toHaveCount(1);
        await expect(page.locator('.walk-checkpoint-panel [data-community-target="tree:20828"]')).toHaveCount(1);
        await expect(page.locator(".walk-checkpoint-panel .community-verify")).toBeVisible();
        await expect(page.locator('.walk-checkpoint-panel [data-action="community-goto-check"]')).toHaveCount(0);
        await settleMapIconsAndDraw(page);
        await expect(page).toHaveScreenshot("walk-checkpoint-tree-verify-near.png");
      });
    });

    test.describe("on the route, away from the tree", () => {
      test.use({ geolocation: metresNorth(30), permissions: ["geolocation"] });
      test("snapshot: walk page, tree checkpoint with Verify card (far, walk within 10m)", async ({ page }) => {
        await openCheckpoint(page, "golden-hill-trail", 4);
        const panel = page.locator(".walk-checkpoint-panel");
        await expect(panel.locator(".community-verify")).toHaveCount(1);
        await expect(panel.locator("[data-community-target]")).toHaveCount(1);
        await expect(panel.locator(".community-verify")).toBeVisible();
        await expect(panel).toContainText("Walk within 10m");
        await expect(panel.locator('[data-action="community-goto-check"]')).toHaveCount(0);
        await settleMapIconsAndDraw(page);
        await expect(page).toHaveScreenshot("walk-checkpoint-tree-verify-far.png");
      });
    });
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

  test("snapshot: a trail walk's screen with a verified tree, its header coin and Checkpoints row coin earned", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await skipOnboarding(page);
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-community-local-v1", JSON.stringify({ "tree:20828": { id: "r1", status: "VERIFIED", ts: 1 } })]);
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), ["ff-walk-checkpoints-v1", JSON.stringify({ "golden-hill-trail": ["golden-hill-trail#4"] })]);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await gotoAndWaitForMap(page, "/walks/golden-hill-trail");
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    const chip = page.locator(".walk-detail .walk-coins-badge");
    await expect(chip).toContainText("1 of 3");
    const row = page.locator('.walk-detail .walk-checkpoints [data-walk-checkpoint="4"]');
    await expect(row.getByRole("img", { name: "Coin earned" })).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-trail-coin-earned.png");
  });

  test.describe("verifying from the checkpoint panel", () => {
    test.use({ geolocation: metresNorth(4), permissions: ["geolocation"] });
    test("verifying the tree from the checkpoint panel earns its coin, shown on the walk header after going back", async ({ page }) => {
      await openCheckpoint(page, "golden-hill-trail", 4, { reached: ["golden-hill-trail#4"] });
      await expect(page.getByRole("img", { name: "Coin earned" })).toHaveCount(0);
      await page.locator('.walk-checkpoint-panel [data-community-target="tree:20828"] .community-verify').click();
      await expect(page.locator(".walk-checkpoint-panel").getByRole("img", { name: "Coin earned" })).toBeVisible();
      await page.locator("[data-walk-checkpoint-back]").click();
      const chip = page.locator(".walk-detail .walk-coins-badge");
      await expect(chip).toContainText("1 of 3");
    });
  });

  test("Start again clears the ticked checkpoints but keeps coins already earned by verifying their trees", async ({ page }) => {
    await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); }, ["ff-walk-progress-v1", { "golden-hill-trail": { reached: [0], startedAt: 1, completedAt: 2 } }]);
    await openCheckpoint(page, "golden-hill-trail", 4, { reached: ["golden-hill-trail#4"], verified: 20828 });
    await expect(page.locator(".walk-checkpoint-panel").getByRole("img", { name: "Coin earned" })).toBeVisible();
    await page.locator("[data-walk-checkpoint-back]").click();
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByRole("button", { name: "Yes, start again" }).click();
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    const chip = page.locator(".walk-detail .walk-coins-badge");
    await expect(chip).toContainText("1 of 3");
    expect(await page.evaluate(() => localStorage.getItem("ff-walk-checkpoints-v1"))).not.toContain("golden-hill-trail#4");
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
