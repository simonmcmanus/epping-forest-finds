/**
 * Walks as quests: the walk screen, the compact panel at a stop, "Stop reached", sharing, the walk-complete screen and the
 * walk progress view. A walk and a quest are one thing; coins show in the app only.
 * spec/spec-data-rendering.md "Walks as quests", spec/spec-community.md "Walks".
 */

const { test, expect } = require("@playwright/test");
const { contrastOver } = require("./contrast-audit");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, sampleEvery, dragMapFrom } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const FOREST = "save-the-forest";
const PROGRESS_KEY = "ff-walk-progress-v1";

async function open(page, urlPath, { progress = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (progress) {
    await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); }, [PROGRESS_KEY, progress]);
  }
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

async function openForestWalk(page, options, walkId = FOREST) {
  await open(page, "/places/loughton/walks/", options);
  await page.locator(`#inspectorBody .walk-card[data-walk-id="${walkId}"]`).click();
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
}

// Checking in needs the reader at the stop: put the device there (geolocation) and wait for the control to follow.
async function standAtStop(page, { offsetMetres = 0, accuracy = 5 } = {}) {
  const at = await page.evaluate(() => {
    const screen = walkScreen();
    const stop = loadedWalkById(screen.walkId).stops[screen.stopIndex];
    return { latitude: stop.lat, longitude: stop.lon };
  });
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: at.latitude + offsetMetres / 111320, longitude: at.longitude, accuracy });
  // The app reads the position when it asks for it; ask again so the new fix lands.
  await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => { applyLocationFix(position); resolve(); }, resolve, { maximumAge: 0 })));
  return at;
}
async function reachStop(page) {
  await standAtStop(page);
  await page.getByRole("button", { name: /I'm here/ }).click();
}

const storedProgress = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}"), PROGRESS_KEY);

test.describe("walks as quests", () => {
  test("each stop has its own #stop-N address: Back and Forward step between stops and a reload reopens the stop", async ({ page }) => {
    await openForestWalk(page);
    const walkPath = new URL(page.url()).pathname;
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page).toHaveURL(new RegExp(`${walkPath}#stop-1$`));
    const title = page.locator(".walk-stop-panel .walk-stop-title");
    const first = await title.innerText();
    await page.evaluate(() => walkSelectStop(2));
    await expect(page).toHaveURL(new RegExp(`#stop-3$`));
    const third = await title.innerText();
    expect(third).not.toBe(first);
    // Back from stop 3 stays in the walk, at stop 1 (the entry before it).
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${walkPath}#stop-1$`));
    await expect(title).toHaveText(first);
    await page.goForward();
    await expect(title).toHaveText(third);
    await page.reload();
    await page.waitForFunction(() => loadedWalks());
    await expect(page).toHaveURL(/#stop-3$/);
    await expect(page.locator(".walk-stop-panel .walk-stop-title")).toHaveText(third);
  });

  test("a long Did you know fact is shown whole: the box grows with it, and the panel scrolls to its last line @desktop", async ({ page }) => {
    await openForestWalk(page);
    const ending = "and this is where the fact ends.";
    await page.evaluate(([walkId, fact]) => { loadedWalkById(walkId).stops[0].fact = fact; }, [FOREST, `${"The forest keeps a long memory of the people who walked here. ".repeat(12)}${ending}`]);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    const fact = panel.locator(".walk-fact");
    await expect(fact).toContainText(ending);
    await expect.poll(() => fact.evaluate((el) => el.scrollHeight - el.clientHeight), { message: "nothing is left to scroll inside the box" }).toBeLessThanOrEqual(1);
    await expect.poll(() => fact.evaluate((el) => el.querySelector(".walk-fact-text").getBoundingClientRect().bottom - el.getBoundingClientRect().bottom), { message: "the text stays inside the box" }).toBeLessThanOrEqual(0);
    // Everything under the box can still be reached by scrolling the panel.
    const last = panel.locator(".walk-stop-body > :last-child");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await standAtStop(page);
    const here = panel.getByRole("button", { name: /I'm here/ });
    await here.scrollIntoViewIfNeeded();
    await expect(here).toBeInViewport({ ratio: 1 });
  });

  test("a coarse fix at the stop shows no I'm here, only a wait for a clearer fix, and a stale fix likewise", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    await standAtStop(page, { accuracy: 200 });
    await expect(panel).toContainText("Waiting for a clearer location fix");
    await expect(panel).toContainText("Move into the open for a clearer fix");
    await expect(panel.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
    await standAtStop(page, { accuracy: 5 });
    await expect(panel.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await page.evaluate(() => { state.rawUserLocation.receivedAt -= 10 * 60 * 1000; refreshWalkReachZone(); });
    await expect(panel).toContainText("Waiting for a clearer location fix");
    await expect(panel, "a stale fix says what to expect, like an inaccurate one").toContainText("out of date");
    await expect(panel.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
  });

  test("a stop's check-in text is not a live region, #walkLive speaks only when the state changes, and a fix going stale on its own moves the control without losing focus", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    await expect(panel.locator("[role=status]")).toHaveCount(0);
    await expect(panel.locator("h2.walk-stop-title")).toBeVisible();
    await standAtStop(page, { offsetMetres: 400 });
    await expect(panel.locator("[data-walk-here]")).toHaveAttribute("data-walk-zone", "away");
    const live = page.locator("#walkLive");
    await expect(live).toHaveText("Out of range of Lopping Hall.");
    await page.evaluate(() => { document.getElementById("walkLive").textContent = ""; });
    await standAtStop(page, { offsetMetres: 300 });
    await expect(live).toHaveText("");
    await standAtStop(page, { accuracy: 5 });
    await expect(live).toContainText("You can check in");
    const here = panel.getByRole("button", { name: /I'm here/ });
    await here.focus();
    // The fix is never refreshed: ten minutes on, the timer re-reads its age and the button gives way, focus on the heading.
    await page.clock.install({ time: Date.now() });
    await page.evaluate(() => scheduleWalkTrustCheck()); // the page's own timer was set on the real clock: arm one on the fake one
    await page.clock.runFor(10 * 60 * 1000);
    await expect(panel).toContainText("Waiting for a clearer location fix");
    await expect(panel.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
    await expect(page.locator(".walk-stop-title")).toBeFocused();
    await expect(live).toContainText("Waiting for a clearer location fix");
  });

  test("Start the walk asks for the location: refused, the stop offers Use my location, which says why it cannot", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const share = page.getByRole("button", { name: "Use my location to check in" });
    await expect(share).toBeVisible();
    await share.click();
    await expect(page.locator("#consentBanner")).toContainText("Location is off");
    await expect(page.locator(".walk-stop-panel")).not.toContainText("away");
    await expect(share).toBeVisible();
  });

  test("Start the walk with location allowed goes to the first stop and says how far away it is, with no Use my location button", async ({ page }) => {
    await openForestWalk(page);
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ latitude: 51.6, longitude: 0.05, accuracy: 5 });
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.locator(".walk-stop-panel .walk-travel")).toContainText(/\d ?k?m\b/);
    await expect(page.getByRole("button", { name: "Use my location to check in" })).toHaveCount(0);
  });

  test("snapshot: walk stop with no location, Use my location to check in", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.getByRole("button", { name: "Use my location to check in" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-stop-no-location.png");
  });

  test("the walk screen leads with a chip row of stops, distance and time, and Start is in view on a 360 by 640 phone without scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    // A walk with no tree stops has no coin chip, so the chip row stays on one line.
    await openForestWalk(page, undefined, "loughton-pub-crawl");
    const tiles = page.locator(".walk-stats .walk-stat");
    await expect(tiles).toHaveCount(3);
    await expect(tiles.nth(0)).toHaveText(/^\d+ stops$/);
    await expect(tiles.nth(1)).toContainText(/\d+(\.\d)? km/);
    await expect(tiles.nth(2)).toContainText(/\d+ (min|hr)/);
    await expect(page.locator(".walk-detail-summary")).toHaveCount(0);
    const lineCounts = await tiles.evaluateAll((els) => els.map((el) => {
      const text = el.querySelector(".walk-stat-text") || el;
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      const centres = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) if (r.width > 0) centres.push(r.top + r.height / 2);
      }
      return centres.filter((c) => Math.abs(c - centres[0]) > 4).length ? 2 : 1;
    }));
    expect(lineCounts, "each stat's value and unit sit on one line, never broken mid-word").toEqual([1, 1, 1]);
    const fit = await tiles.evaluateAll((els) => els.map((el) => {
      const text = el.querySelector(".walk-stat-text") || el;
      const chip = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(text);
      const visibleRects = [];
      const rectWalker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = rectWalker.nextNode(); node; node = rectWalker.nextNode()) {
        if (getComputedStyle(node.parentElement).position === "absolute") continue; // visually-hidden screen-reader label
        const r = document.createRange();
        r.selectNodeContents(node);
        visibleRects.push(...r.getClientRects());
      }
      const inside = visibleRects.every((r) => r.right <= chip.right + 0.5 && r.left >= chip.left - 0.5);
      let splitWord = false;
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const m of node.textContent.matchAll(/\S+/g)) {
          const w = document.createRange();
          w.setStart(node, m.index);
          w.setEnd(node, m.index + m[0].length);
          const tops = new Set([...w.getClientRects()].map((r) => Math.round(r.top)));
          if (tops.size > 1) splitWord = true;
        }
      }
      return { inside, splitWord };
    }));
    expect(fit, "each stat's text stays inside its chip and no word is split across lines").toEqual(Array(3).fill({ inside: true, splitWord: false }));
    const start = page.getByRole("button", { name: "Start the walk" });
    await expect(start).toBeVisible();
    const box = await start.boundingBox();
    const frame = await page.locator("#inspector .inspector-scroll").boundingBox();
    expect(box.y + box.height, "Start is inside the sheet's visible area, not below the fold").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
    expect(box.y).toBeGreaterThanOrEqual(frame.y);
  });

  test("a walk with a coin chip keeps it in the figures row, with all four chips on one row and Start in view on a 360 by 640 phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openForestWalk(page);
    const coin = page.locator(".walk-stats .walk-coins-badge");
    await expect(coin).toHaveText("+2");
    await expect(page.locator(".walk-detail-chips")).toHaveCount(0);
    const chips = page.locator(".walk-stats > li");
    await expect(chips).toHaveCount(4);
    const rects = await chips.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), right: r.right, left: r.left }; }));
    expect(new Set(rects.map((r) => r.top)).size, "the four chips share one row").toBe(1);
    const row = await page.locator(".walk-stats").boundingBox();
    expect(Math.max(...rects.map((r) => r.right)), "no chip is clipped by the row").toBeLessThanOrEqual(row.x + row.width + 0.5);
    const start = page.getByRole("button", { name: "Start the walk" });
    await expect(start).toBeVisible();
    const box = await start.boundingBox();
    const frame = await page.locator("#inspector .inspector-scroll").boundingBox();
    expect(box.y + box.height, "Start is inside the sheet's visible area, not below the fold").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
    expect(box.y).toBeGreaterThanOrEqual(frame.y);
  });

  test("a trail walk keeps its distance, time, difficulty and coin chips on one row with Start in view on a 360 by 640 phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openForestWalk(page, undefined, "golden-hill-trail");
    const chips = page.locator(".walk-stats > li");
    await expect(chips).toHaveCount(4);
    await expect(page.locator(".walk-stats .walk-difficulty-chip")).toBeVisible();
    await expect(page.locator(".walk-stats .walk-coins-badge")).toBeVisible();
    const rects = await chips.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(rects).size, "the four chips share one row").toBe(1);
    const start = page.getByRole("button", { name: "Start the walk" });
    const box = await start.boundingBox();
    const frame = await page.locator("#inspector .inspector-scroll").boundingBox();
    expect(box.y + box.height, "Start is not below the fold").toBeLessThanOrEqual(frame.y + frame.height + 0.5);
  });

  test("a walk card opens the walk screen: its title, route stops and trees in one list, the tree coins badge and Start, and Back returns to the list", async ({ page }) => {
    await openForestWalk(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page.locator("#inspectorType")).toHaveText("Walk · History · Loughton");
    await expect(page.locator(".walk-coins-badge")).toHaveText("+2");
    await expect(page.locator(".walk-stop-row")).toHaveCount(5);
    await expect(page.locator(".walk-stop-row[data-walk-stop]")).toHaveCount(3);
    await expect(page.locator(".walk-stop-row[data-walk-checkpoint]")).toHaveCount(2);
    await expect(page.locator(".walk-stop-row").first()).toContainText("Lopping Hall");
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/walks/${FOREST}$`));
    await page.goBack();
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Loughton");
  });

  test("the walk page lists its stops under 'Stops along the way' with no town link on a row, Nearby underneath and a town shield link at the foot", async ({ page }) => {
    await openForestWalk(page);
    const body = page.locator("#inspectorBody");
    await expect(body.getByRole("heading", { name: "Stops along the way" })).toBeVisible();
    await expect(body.getByRole("heading", { name: /^Checkpoints?$/ })).toHaveCount(0);
    await expect(body.locator(".walk-stop-item a")).toHaveCount(0);
    const loughton = body.locator(".walk-places").getByRole("link", { name: /Loughton/ });
    await expect(loughton).toHaveAttribute("href", /\/places\/loughton\/?$/);
    const stops = await body.getByRole("heading", { name: "Stops along the way" }).boundingBox();
    const nearest = await body.getByRole("heading", { name: "Nearest", exact: true }).boundingBox();
    expect(nearest.y, "Nearby sits underneath the stops").toBeGreaterThan(stops.y);
    expect((await loughton.boundingBox()).y, "the town shield is last, under Nearby").toBeGreaterThan(nearest.y);
  });

  test("round waymarks load at the polished dimensions and announce the stop state", async ({ page }) => {
    await openForestWalk(page);
    const badge = page.locator(".walk-stop-row").first().locator(".walk-stop-num");
    await expect(badge).toHaveAttribute("role", "img");
    await expect(badge).toHaveAttribute("aria-label", "Stop 1");
    await expect(badge.locator("img")).toHaveAttribute("src", "data/icons/walk-stops/round-waymark.png");
    await expect(badge.locator(".walk-stop-number")).toHaveText("1");
    await expect(badge.locator("img")).toHaveAttribute("loading", "eager");
    await expect(badge.locator("img")).toHaveAttribute("width", "256");
    await expect(badge.locator("img")).toHaveAttribute("height", "256");
    await expect(badge.locator(".walk-stop-ground")).toBeVisible();
    const listSize = await badge.evaluate((el) => ({ width: parseFloat(getComputedStyle(el).width), height: parseFloat(getComputedStyle(el).height) }));
    expect(listSize.width).toBe(72);
    expect(listSize.height).toBe(72);
    const listBadgeBox = await badge.boundingBox();
    const listNumberBox = await badge.locator(".walk-stop-number").boundingBox();
    expect(listNumberBox.height, "walk-page stop numbers stay compact").toBeLessThan(30);
    expect(
      Math.abs(listNumberBox.x + listNumberBox.width / 2 - (listBadgeBox.x + listBadgeBox.width / 2)),
      "walk-page stop numbers sit within the badge, near its centre",
    ).toBeLessThan(listBadgeBox.width * 0.1);
    const listBoxes = await Promise.all((await page.locator(".walk-stop-num").all()).map((element) => element.boundingBox()));
    const listWidths = listBoxes.map((box) => box.width);
    expect(Math.max(...listWidths) - Math.min(...listWidths), "the stop list shows visible angle variation").toBeGreaterThan(1);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const activeBadge = page.locator(".walk-stop-badge");
    await expect(activeBadge).toHaveAttribute("aria-label", "Stop 1");
    await expect(activeBadge.locator("img")).toHaveAttribute("loading", "eager");
    const activeSize = await activeBadge.evaluate((el) => ({ width: parseFloat(getComputedStyle(el).width), height: parseFloat(getComputedStyle(el).height) }));
    const activeWidth = page.viewportSize().width <= 760 ? 56 : 96;
    expect(activeSize.width).toBe(activeWidth);
    expect(activeSize.height).toBe(activeWidth);
    const activeBadgeBox = await activeBadge.boundingBox();
    const activeNumberBox = await activeBadge.locator(".walk-stop-number").boundingBox();
    expect(activeNumberBox.height, "active stop numbers are slightly smaller").toBeLessThan(47);
    expect(
      Math.abs(activeNumberBox.x + activeNumberBox.width / 2 - (activeBadgeBox.x + activeBadgeBox.width / 2)),
      "active stop numbers sit within the badge, near its centre",
    ).toBeLessThan(activeBadgeBox.width * 0.1);
  });
  test("a walk's page lists the checkpoints first, then Places as standard place tiles at the bottom under the same small headings as Nearest and Related", async ({ page }) => {
    await openForestWalk(page);
    const places = page.locator(".walk-detail .walk-places");
    await expect(places.locator(".detail-section-heading")).toHaveText("Places");
    const tile = places.getByRole("link", { name: /Loughton/ });
    await expect(tile).toHaveClass(/nearest-item/);
    await expect(tile.locator(".nearest-icon img")).toBeVisible();
    await expect(tile).toHaveAttribute("href", "/places/loughton/");
    const stopsList = page.locator(".walk-detail .walk-stops");
    const order = await page.evaluate(() => {
      const places = document.querySelector(".walk-detail .walk-places");
      const stops = document.querySelector(".walk-detail .walk-stops");
      return stops.compareDocumentPosition(places) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
    });
    expect(order, "Places sit under the stops and checkpoints").toBe("after");
    await expect(stopsList.first()).toBeVisible();
  });

  test("a /walks/<id> link opens the walk screen on a fresh load, and an unknown walk falls back to Nearby", async ({ page }) => {
    await open(page, `/walks/${FOREST}`);
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page.locator(".walk-coins-badge")).toHaveText("+2");
    const other = await page.context().newPage();
    await skipOnboarding(other);
    await mockCowApi(other);
    await gotoAndWaitForMap(other, "/walks/no-such-walk");
    await other.waitForFunction(() => loadedWalks());
    await expect(other.locator(".walk-detail")).toHaveCount(0);
    await expect(other).not.toHaveURL(/no-such-walk/);
  });

  test("an old #walk=<id> link opens the walk and the address becomes /walks/<id>", async ({ page }) => {
    await open(page, `/nearby#walk=${FOREST}`);
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page).toHaveURL(new RegExp(`/walks/${FOREST}$`));
    expect(await page.evaluate(() => window.location.hash)).toBe("");
  });

  test("a walk has its own address, /walks/<id>, and Back and Forward move between /walks and the walk", async ({ page }) => {
    await open(page, "/walks");
    await page.locator(`#inspectorBody .walk-card[data-walk-id="${FOREST}"]`).click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page).toHaveURL(new RegExp(`/walks/${FOREST}$`));
    await page.goBack();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page.locator(".walk-detail")).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/walks/${FOREST}$`));
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
  });

  test("a tradition stop is labelled wherever its text shows, on the walk screen and at the stop", async ({ page }) => {
    await open(page, "/places/high-beach/walks/");
    await page.locator('#inspectorBody .walk-card[data-walk-id="turpins-trail"]').click();
    await expect(page.locator(".walk-stop-row").first()).toContainText("tradition, location approximate");
    await page.locator(".walk-stop-row").first().click();
    await expect(page.locator(".walk-stop-panel")).toContainText("tradition, location approximate");
  });

  test("the place's 'On the walk' row opens that walk's screen, and Back returns to the place", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
    const placeUrl = page.url();
    await page.locator(".place-walk-row").click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Loughton pub crawl");
    await expect(page.locator(".walk-coins-badge")).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(".place-detail")).toBeVisible();
    expect(page.url()).toBe(placeUrl);
  });

  test("Start opens the compact panel at the first stop: compact on a phone, with the fact and I'm here", async ({ page }, testInfo) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    await expect(panel).toBeVisible();
    await expect(panel.locator(".walk-stop-title")).toHaveText("Lopping Hall");
    await expect(panel).toContainText("Stop 1 of 5");
    // The walk header (badge, title, kicker) stays at the top of the panel on every stage, the stop included.
    await expect(page.locator("#inspectorTitle")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Save the forest");
    await expect(page.locator(".inspector-title-emoji")).toBeVisible();
    await expect(panel).toContainText("Did you know");
    await standAtStop(page);
    await expect(panel.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await expect(page.locator("#inspector")).toHaveClass(/is-walk-stop/);
    if (testInfo.project.name === "mobile") {
      // The sheet eases to its height, so read it once it has settled.
      await expect.poll(() => page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBeGreaterThan(170);
      // Measured 617px at a stop (progress row, 96px waymark title row, travel line, action rows, fact box, town shield foot). The owner accepted this taller panel on 2026-12-19; 630 still guards against further growth.
      await expect.poll(() => page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBeLessThan(630);
    }
  });

  test("the stop panel puts All stops in the progress row, with the check-in as its only action (no Navigate, Open in Maps or Share)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the panel layout is asserted on the phone sheet");
    await page.setViewportSize({ width: 390, height: 844 });
    await openForestWalk(page);
    await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
    const panel = page.locator("#inspector");
    await standAtStop(page, { offsetMetres: 400 });
    await expect(panel.getByRole("button", { name: "All stops" })).toBeVisible();
    await waitForUiToSettle(page);
    const box = (locator) => locator.boundingBox();
    const allStops = await box(panel.getByRole("button", { name: "All stops" }));
    const previous = await box(panel.getByRole("button", { name: "Previous stop" }));
    const bars = await box(panel.locator(".walk-segments"));
    expect(allStops.x + allStops.width).toBeLessThanOrEqual(previous.x + 0.5);
    expect(Math.abs((allStops.y + allStops.height / 2) - (previous.y + previous.height / 2))).toBeLessThan(4);
    expect(Math.abs((allStops.y + allStops.height / 2) - (bars.y + bars.height / 2))).toBeLessThan(6);
    await expect(panel.getByRole("button", { name: /^Navigate to/ })).toHaveCount(0);
    await expect(panel.getByRole("link", { name: /Open in Maps/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Share" })).toHaveCount(0);
    await expect(panel.locator("[data-walk-here]")).toHaveAttribute("data-walk-zone", "away");
    await standAtStop(page);
    await panel.getByRole("button", { name: /I'm here/ }).click();
    await expect(panel.getByRole("button", { name: /^Next: |Finish the walk/ })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Share" })).toHaveCount(0);
  });

  test("at a stop the primary action is fully visible inside the compact panel without scrolling, and the panel stays compact", { tag: "@desktop" }, async ({ page }, testInfo) => {
    await page.setViewportSize(testInfo.project.name === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await openForestWalk(page);
    await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
    const panel = page.locator("#inspector");
    const button = page.getByRole("button", { name: /I'm here/ });
    await standAtStop(page);
    await expect(button).toBeVisible();
    if (testInfo.project.name === "mobile") {
      // Measured 617px at a stop (progress row, 96px waymark title row, travel line, action rows, fact box, town shield foot). The owner accepted this taller panel on 2026-12-19; 630 still guards against further growth.
      await expect.poll(() => panel.evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBeLessThan(630);
    }
    const inside = async () => {
      const box = await button.boundingBox();
      const frame = await page.locator("#inspector .inspector-scroll").boundingBox();
      const view = page.viewportSize();
      return box.y >= frame.y - 0.5 && box.y + box.height <= frame.y + frame.height + 0.5 && box.y + box.height <= view.height && box.x >= 0 && box.x + box.width <= view.width;
    };
    await expect.poll(inside, "the I'm here button is inside the panel's visible area and the viewport").toBe(true);
    await button.click();
    await expect(page.getByRole("button", { name: /^Next:/ })).toBeVisible();
    await expect.poll(async () => {
      const box = await page.getByRole("button", { name: /^Next:/ }).boundingBox();
      const frame = await page.locator("#inspector .inspector-scroll").boundingBox();
      return box.y + box.height <= frame.y + frame.height + 0.5;
    }).toBe(true);
  });

  for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }]) {
  test(`the stop panel holds one sheet height: check-in, out of range and in range stay reachable on a ${size.width} by ${size.height} phone`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
    {
      await page.setViewportSize(size);
      await openForestWalk(page);
      await page.getByRole("button", { name: "Start the walk" }).click();
      let rest = null;
      const fits = async (label) => {
        // One height whatever the check-in state; where the stop is more than it holds, the panel scrolls inside it.
        const sheet = await page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height));
        rest = rest ?? sheet;
        expect(sheet, `${label}: the sheet holds its height`).toBe(rest);
        expect((await page.locator("#inspector").boundingBox()).y, `${label}: the map stays visible above`).toBeGreaterThan(24);
        // The whole panel is reachable by scrolling it: its last line can be brought fully inside the frame.
        await page.locator(".walk-stop-panel").evaluate((el) => { el.closest(".inspector-scroll").scrollTop = 1e6; });
        expect(await page.locator(".walk-stop-panel").evaluate((el) => el.getBoundingClientRect().bottom <= el.closest(".inspector-scroll").getBoundingClientRect().bottom + 0.5), `${label}: panel bottom reachable`).toBe(true);
      };
      await fits("check in, no location");
      await standAtStop(page, { offsetMetres: 420 });
      await expect(page.locator('[data-walk-zone="away"]')).toBeAttached();
    await expect(page.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
    await fits("out of range");
    await standAtStop(page);
    await expect(page.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await fits("in range");
    }
  });
  }

  test("I'm here is offered only within range of the stop; further away it says how far", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
    await expect(page.locator('[data-walk-zone="nolocation"]')).toContainText("Use my location");
    await standAtStop(page, { offsetMetres: 420 });
    const chip = page.locator(".walk-stop-panel .walk-travel");
    await expect(chip).toContainText(/[34]\d\d ?m/);
    await expect(page.getByRole("button", { name: /I'm here/ })).toHaveCount(0);
    await standAtStop(page, { offsetMetres: 20 });
    await expect(page.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await expect(page.locator(".walk-away")).toHaveCount(0);
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText(/(^|\D)(19|20|21) ?m/);
    await page.getByRole("button", { name: /I'm here/ }).click();
    await expect(page.locator(".walk-stop-panel [data-walk-next]")).toBeVisible();
    await standAtStop(page, { offsetMetres: 40 });
    await expect(chip).toHaveCount(0);
  });

  test("a reader standing about 75 m from a stop gets a steady check-in control: noisy fixes between 70 and 90 m neither flap I'm here nor announce again, and tapping it checks in", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    const here = panel.getByRole("button", { name: /I'm here/ });
    await page.evaluate(() => {
      window.__announced = [];
      new MutationObserver(() => { const text = document.getElementById("walkLive").textContent; if (text) window.__announced.push(text); })
        .observe(document.getElementById("walkLive"), { childList: true, characterData: true, subtree: true });
    });
    const announced = () => page.evaluate(() => window.__announced.slice());
    await standAtStop(page, { offsetMetres: 120 });
    await expect(panel.locator("[data-walk-here]")).toHaveAttribute("data-walk-zone", "away");
    await expect.poll(announced).toEqual(["Out of range of Lopping Hall."]);
    // Walking up to the stop but never inside 75 m: wandering fixes at 78-90 m keep saying away.
    for (const offset of [85, 78, 90, 80]) {
      await standAtStop(page, { offsetMetres: offset });
      await expect(panel.locator("[data-walk-here]"), `${offset} m is still out of range on the way in`).toHaveAttribute("data-walk-zone", "away");
      await expect(here).toHaveCount(0);
    }
    await expect.poll(announced).toHaveLength(1);
    // Inside 75 m the control is offered, and stays while the same position reads 70-90 m.
    await standAtStop(page, { offsetMetres: 70 });
    await expect(here).toBeVisible();
    await expect.poll(announced).toHaveLength(2);
    for (const offset of [80, 72, 88, 78, 85]) {
      await standAtStop(page, { offsetMetres: offset });
      await expect(here, `${offset} m keeps I'm here once in range`).toBeVisible();
      await expect(panel.locator(".walk-away")).toHaveCount(0);
    }
    expect(await announced(), "the noise announced nothing more").toHaveLength(2);
    // The control that is showing does what it says.
    await here.click();
    await expect(page.locator("#walkLive")).toContainText("Stop reached");
    expect((await storedProgress(page))[FOREST].reached, "the stop was checked in").toContain(0);
  });

  test("a reader who walks away from a stop past 90 m loses I'm here, announced once", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    const panel = page.locator(".walk-stop-panel");
    await standAtStop(page, { offsetMetres: 30 });
    await expect(panel.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await standAtStop(page, { offsetMetres: 95 });
    await expect(panel.locator("[data-walk-here]")).toHaveAttribute("data-walk-zone", "away");
    await expect(page.locator("#walkLive")).toHaveText("Out of range of Lopping Hall.");
  });

  test("marking a stop reached shows 'Stop reached' with no coins, remembers it on this device, and Next moves to the next stop", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await reachStop(page);
    await expect(page.locator("#walkLive")).toHaveText("Stop reached");
    await expect(page.locator(".walk-banner")).toHaveCount(0);
    await expect(page.locator("canvas.walk-confetti")).toHaveCount(1);
    expect((await storedProgress(page))[FOREST].reached).toEqual([0]);
    await page.getByRole("button", { name: "Next: St John's churchyard: Willingale plaque" }).click();
    await expect(page.locator(".walk-stop-title")).toHaveCount(1);
    await expect(page.locator(".walk-stop-title")).toHaveText("St John's churchyard: Willingale plaque");
    await expect(page.locator(".walk-stop-panel")).toContainText("Stop 2 of 5");
    await expect(page.locator(".walk-banner")).toHaveCount(0);
  });

  test("a stop opened from the list is where the panel starts, and End goes back to the walk screen", async ({ page }) => {
    await openForestWalk(page);
    await page.locator('.walk-stop-row[data-walk-stop="2"]').click();
    await expect(page.locator(".walk-stop-title")).toHaveText("Loughton Camp");
    await page.getByRole("button", { name: "All stops" }).click();
    await expect(page.locator(".walk-detail")).toBeVisible();
    await expect(page.locator("#inspector")).not.toHaveClass(/is-walk-stop/);
  });

  test("reaching the last stop completes the walk: 'Walk complete' with no walk coins, the walk shows Done and the next walk is offered", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1], startedAt: 1, completedAt: null } } });
    await page.getByRole("button", { name: "Continue the walk" }).click();
    await expect(page.locator(".walk-stop-title")).toHaveText("Loughton Camp");
    await reachStop(page);
    const complete = page.locator(".walk-complete");
    await expect(complete).toBeVisible();
    await expect(complete.locator(".walk-complete-title")).toHaveText("Walk complete");
    await expect(complete).not.toContainText("walk coins");
    await expect(complete.locator(".walk-complete-tile")).toHaveCount(0);
    expect((await storedProgress(page))[FOREST].completedAt).toBeGreaterThan(0);
    await expect(complete.locator(".walk-complete-next .walk-card-title")).not.toHaveText(/Save the forest/);
    await complete.getByRole("button", { name: "Next walk" }).click();
    await expect(page.locator(".walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).not.toHaveText("Save the forest");
  });

  test("a finished walk says Done in the list, shows what it earned, and Start again clears it", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 } } });
    await expect(page.locator(".walk-coins-badge")).toHaveText("+2");
    await page.getByRole("button", { name: "Start again" }).click();
    // Asked first: nothing is erased until it is confirmed, and "Keep my progress" leaves everything as it was.
    await expect(page.getByRole("button", { name: "Keep my progress" })).toBeFocused();
    expect((await storedProgress(page))[FOREST]).toBeDefined();
    await page.getByRole("button", { name: "Keep my progress" }).click();
    await expect(page.locator(".walk-coins-badge")).toHaveText("+2");
    expect((await storedProgress(page))[FOREST]).toBeDefined();
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByRole("button", { name: "Yes, start again" }).click();
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    await expect(page.locator(".walk-coins-badge")).toHaveText("+2");
    expect((await storedProgress(page))[FOREST]).toBeUndefined();
  });

  test("the walks list opens with a Walk progress summary once a walk is started, and not before", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    await expect(page.locator(".walk-score")).toHaveCount(0);
    const other = await page.context().newPage();
    await skipOnboarding(other);
    await mockCowApi(other);
    await other.addInitScript(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [PROGRESS_KEY, { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 }, "loughton-pub-crawl": { reached: [0, 1], startedAt: 1, completedAt: null } }]);
    await gotoAndWaitForMap(other, "/places/loughton/walks/");
    await other.waitForFunction(() => loadedWalks());
    await expect(other.locator(".walk-score")).toContainText("Walk progress");
    await expect(other.locator(".walk-score")).toContainText("0 coins");
    await expect(other.locator(".walk-score")).toContainText("1 of");
  });

  test("walks stay out of point filters, pins and the map's place counts", async ({ page }) => {
    await open(page, "/places/loughton/walks/");
    const result = await page.evaluate(() => ({
      keys: getActivePointFilterKeys(),
      matches: state.landmarks.filter((place) => matchesPlaceFilter(place, "walks")).length,
    }));
    expect(result.keys).not.toContain("walks");
    expect(result.matches).toBe(0);
  });

  test("keyboard: every walk-screen action leaves focus inside the sheet, never on the page body", { tag: "@desktop" }, async ({ page }) => {
    await openForestWalk(page);
    const focusInside = async (label) => {
      await expect.poll(() => page.evaluate(() => {
        const active = document.activeElement;
        return Boolean(active) && active !== document.body && Boolean(active.closest("#inspector"));
      }), `${label}: focus is inside the sheet`).toBe(true);
    };
    await page.getByRole("button", { name: "Start the walk" }).focus();
    await page.keyboard.press("Enter");
    await focusInside("Start");
    await standAtStop(page);
    await page.getByRole("button", { name: /I'm here/ }).focus();
    await page.keyboard.press("Enter");
    await focusInside("I'm here");
    await page.getByRole("button", { name: /^Next:/ }).focus();
    await page.keyboard.press("Enter");
    await focusInside("Next");
    await standAtStop(page);
    await page.getByRole("button", { name: /I'm here/ }).focus();
    await page.keyboard.press("Enter");
    await focusInside("I'm here on the second stop");
    await page.getByRole("button", { name: "All stops" }).focus();
    await page.keyboard.press("Enter");
    await focusInside("All stops");
    await page.locator('.walk-stop-row[data-walk-stop="2"]').focus();
    await page.keyboard.press("Enter");
    await focusInside("a stop row");
    await standAtStop(page);
    await page.getByRole("button", { name: /I'm here/ }).focus();
    await page.keyboard.press("Enter");
    await focusInside("the last stop");
    await expect(page.locator(".walk-complete")).toBeVisible();
    await page.getByRole("button", { name: "Next walk" }).focus();
    await page.keyboard.press("Enter");
    await focusInside("Next walk");
  });

  test("keyboard: a walk sheet redrawn in place keeps focus on the control the reader was on", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await reachStop(page);
    const next = page.getByRole("button", { name: /^Next:/ });
    await next.focus();
    await page.evaluate(() => renderWalkScreen({ inPlace: true })); // as the reward settling, or late data, redraws it
    await expect(next).toBeFocused();
  });

  test("keyboard: a tree checkpoint redrawn in place keeps Technical data open and focused", async ({ page }) => {
    await open(page, "/walks/golden-hill-trail");
    await page.locator("[data-walk-checkpoint='4']").first().click();
    const summary = page.locator(".walk-checkpoint-panel summary", { hasText: "Technical data" });
    await summary.focus();
    await page.keyboard.press("Enter");
    const details = page.locator(".walk-checkpoint-panel .technical-details");
    await expect(details).toHaveAttribute("open", "");
    await page.evaluate(() => renderWalkScreen({ inPlace: true }));
    await expect(summary).toBeFocused();
    await expect(details).toHaveAttribute("open", "");
    await expect(summary, "the summary stays an ordinary tab stop").not.toHaveAttribute("tabindex", /.*/);
  });

  // Both run in one page task with animation frames, so they land well inside the walk screen's short focus watch.
  test("keyboard: a walk sheet rebuilt a few frames after a stop change keeps focus inside the sheet", async ({ page }) => {
    await openForestWalk(page);
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      walkSelectStop(1);
      await frame();
      await frame();
      await frame();
      const focused = document.activeElement;
      renderWalkScreen({ inPlace: true }); // the late rebuild, as a fix or a list refresh makes it
      const rebuilt = !focused.isConnected;
      await frame();
      return { rebuilt, inSheet: Boolean(document.activeElement.closest("#inspector")) };
    });
    expect(result).toEqual({ rebuilt: true, inSheet: true });
  });

  test("keyboard: tapping a Nearby card on a walk does not pull focus into the panel it opens", async ({ page }) => {
    await openForestWalk(page);
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      renderWalkScreen(); // a fresh arrival on the walk, which starts the focus watch
      const link = document.querySelector("#inspectorBody a.nearby-link");
      link.focus();
      const moved = [];
      const note = (event) => moved.push(event.target.id || event.target.className);
      document.addEventListener("focusin", note);
      link.click();
      await frame();
      await frame();
      document.removeEventListener("focusin", note);
      return { leftWalk: !walkScreen(), moved };
    });
    expect(result).toEqual({ leftWalk: true, moved: [] });
  });

  test("Escape cancels the Start again question: nothing is erased and focus returns to Start again", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 } } });
    await page.getByRole("button", { name: "Start again" }).click();
    await expect(page.getByRole("alertdialog", { name: "Start this walk again?" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start again" })).toBeFocused();
    expect((await storedProgress(page))[FOREST]).toBeDefined();
  });

  test("keyboard: Start again and Back from a walk keep focus in the sheet", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 } } });
    await page.getByRole("button", { name: "Start again" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Yes, start again" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Start the walk" })).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.activeElement.closest("#inspector")) && document.activeElement !== document.body)).toBe(true);
    await page.goBack();
    await expect(page.locator("#inspectorBody .walk-card").first()).toBeVisible();
    expect(await page.evaluate(() => document.activeElement !== document.body && Boolean(document.activeElement.closest("#inspector, .inspector-actions")))).toBe(true);
  });

  // The pixel under the first checkpoint's pin (inside the head, off the number), straight from the map canvas.
  const checkpointPixel = (page, index) => page.evaluate((i) => {
    draw();
    const walk = loadedWalkById(walkScreen().walkId);
    const stop = walk.stops[i];
    const at = worldToScreen(projectLonLat(stop.lon, stop.lat));
    const dpr = pixelRatio();
    const data = els.overlayCanvas.getContext("2d").getImageData(Math.round(at.x + 6 * dpr), Math.round(at.y - 17 * dpr), 1, 1).data;
    return [data[0], data[1], data[2]];
  }, index);
  const near = (rgb, want) => rgb.every((value, i) => Math.abs(value - want[i]) <= 12);

  test("while a walk is open every checkpoint is a pin on the map: gold to do, green once reached", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => near(await checkpointPixel(page, 0), [128, 97, 0]), "stop 1 is a gold pin").toBe(true);
    await reachStop(page);
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => near(await checkpointPixel(page, 0), [31, 107, 67]), "stop 1 turns green once reached").toBe(true);
  });

  test("with reduced motion a check-in announces itself and draws no confetti", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await reachStop(page);
    await expect(page.locator("#walkLive")).toContainText("Stop reached");
    await expect(page.locator("canvas.walk-confetti")).toHaveCount(0);
  });

  test("'Stop reached' is announced through one live region that is on the page, empty, before anything happens", async ({ page }) => {
    await openForestWalk(page);
    const live = page.locator("#walkLive");
    await expect(live).toHaveAttribute("role", "status");
    await expect(live).toBeEmpty();
    await page.getByRole("button", { name: "Start the walk" }).click();
    await reachStop(page);
    await expect(live).toHaveText("Stop reached");
  });

  for (const theme of ["light", "dark"]) {
    test(`${theme} theme: the walk buttons, reached marks, ring and progress segments meet contrast`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("ff-theme", value), theme);
      await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null }, "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } } });
      const look = (selector, props) => page.locator(selector).first().evaluate((el, wanted) => {
        const opaque = (node) => {
          for (let n = node; n; n = n.parentElement) {
            const c = getComputedStyle(n).backgroundColor;
            if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c;
          }
          return getComputedStyle(document.documentElement).getPropertyValue("--surface").trim();
        };
        const style = getComputedStyle(el);
        return { ...Object.fromEntries(wanted.map((prop) => [prop, style[prop]])), under: opaque(el.parentElement) };
      }, props);
      const primary = await look(".walk-btn-primary", ["color", "backgroundColor"]);
      expect(contrastOver(primary.color, primary.backgroundColor), "primary button text").toBeGreaterThanOrEqual(4.5);
      const done = await look(".walk-stop-row.is-reached .walk-stop-done", ["color"]);
      const rowBg = await look(".walk-stop-row.is-reached", ["backgroundColor"]);
      expect(contrastOver(done.color, rowBg.backgroundColor), "'Reached' text").toBeGreaterThanOrEqual(4.5);
      await page.getByRole("button", { name: "Continue the walk" }).click();
      await page.locator('.walk-stop-row, [data-walk-end]').first().waitFor();
      // Not reached yet, so the marker is an outline: its ring is the colour that has to stand out.
      const here = await look(".walk-segments-marker", ["boxShadow"]);
      expect(contrastOver(here.boxShadow.match(/rgba?\([^)]*\)/)[0], here.under), "the marker over this stop's segment").toBeGreaterThanOrEqual(3);
      const reached = await look(".walk-segment.is-reached .walk-segment-bar", ["backgroundColor"]);
      expect(contrastOver(reached.backgroundColor, reached.under), "a reached segment").toBeGreaterThanOrEqual(3);
      await page.getByRole("button", { name: "All stops" }).click();
      // Back walks the history: the walk's stops, the stop, then the walk, then the town's Walks list that shows the ring.
      for (let step = 0; step < 3; step += 1) await page.goBack();
      await expect(page.locator("#inspectorBody .walk-progress-ring").first()).toBeVisible();
      const ring = await page.locator(".walk-ring-fill").first().evaluate((el) => {
        const card = el.closest(".walk-card");
        return { stroke: getComputedStyle(el).stroke, under: getComputedStyle(card).backgroundColor };
      });
      expect(contrastOver(ring.stroke, ring.under), "progress ring").toBeGreaterThanOrEqual(3);
    });
  }

  test("snapshot: walk screen, Save the forest", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-save-the-forest.png");
  });

  test("snapshot: walk screen, Save the forest, dark", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-save-the-forest-dark.png");
  });

  test("snapshot: walk screen, Loughton pub crawl", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/");
    await page.locator('#inspectorBody .walk-card[data-walk-id="loughton-pub-crawl"]').click();
    await expect(page.locator(".walk-detail")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-loughton-pub-crawl.png");
  });

  test("snapshot: walk screen, finished walk", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 } } });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-finished.png");
  });

  test("snapshot: finished walk, Start again question", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 } } });
    await page.getByRole("button", { name: "Start again" }).click();
    await expect(page.getByRole("alertdialog", { name: "Start this walk again?" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    const confirm = page.getByRole("button", { name: "Yes, start again" });
    await confirm.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("walk-start-again-question.png");
  });

  test("snapshot: at a stop, compact panel", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-at-a-stop.png");
  });

  test("a stop's panel ends with the row of town shield links and no shield in its header", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    const panel = page.locator(".walk-stop-panel");
    await expect(panel).toBeVisible();
    await expect(panel.locator(".walk-stop-head").getByRole("link")).toHaveCount(0);
    const loughton = panel.locator(".walk-places").getByRole("link", { name: "Loughton town page" });
    await expect(loughton).toHaveAttribute("href", /\/places\/loughton\/?$/);
    const last = await page.evaluate(() => document.querySelector(".walk-stop-body").lastElementChild.classList.contains("walk-places"));
    expect(last, "the row is the last thing in the panel").toBe(true);
  });

  test("a stop's town badge has its name beside it on a phone and beneath it on desktop, with room between", async ({ page }) => {
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    const item = page.locator(".walk-stop-panel .walk-places-row .walk-place-item").first();
    await item.scrollIntoViewIfNeeded();
    await expect(item.locator("img")).toBeVisible();
    const m = await item.evaluate((a) => {
      const i = a.querySelector("img").getBoundingClientRect();
      const t = a.querySelector(".walk-place-name").getBoundingClientRect();
      const mid = (box) => box.top + box.height / 2;
      return (window.innerWidth <= 760)
        ? { off: Math.abs(mid(i) - mid(t)), gap: t.left - i.right }
        : { off: Math.abs(i.left + i.width / 2 - (t.left + t.width / 2)), gap: t.top - i.bottom };
    });
    expect(m.off, "badge and name share a centre line").toBeLessThanOrEqual(1.5);
    expect(m.gap, "space between badge and name").toBeGreaterThanOrEqual(8);
  });

  test("snapshot: at a stop with the town shields pinned at the bottom", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await expect(page.locator(".walk-stop-panel .walk-places")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-at-a-stop-places-row.png");
  });

  test("snapshot: walk screen, places row at the bottom", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page);
    await page.locator(".walk-detail .walk-places").scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-places-row.png");
  });

  test("snapshot: at a stop, in range, I'm here ready", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await standAtStop(page);
    await expect(page.getByRole("button", { name: /I'm here/ })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-at-a-stop-in-range.png");
  });

  test("snapshot: at a stop, out of range with a fix", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await standAtStop(page, { offsetMetres: 420 });
    await expect(page.locator(".walk-stop-panel .walk-travel")).toContainText(/[34]\d\d ?m/);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-at-a-stop-out-of-range.png");
  });

  test("snapshot: stop reached", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await reachStop(page);
    await expect(page.locator("#walkLive")).toContainText("Stop reached");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-stop-reached.png");
  });

  test("snapshot: share sheet", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    // Share lives only on the walk-complete screen now (a stop panel and the walk page have none), so the sheet is the walk's.
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="2"]').click();
    await reachStop(page);
    await expect(page.locator(".walk-complete")).toBeVisible();
    await page.locator(".walk-complete").getByRole("button", { name: "Share" }).click();
    await expect(page.getByRole("dialog", { name: "Share this walk" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-share-sheet.png");
  });

  test("a curated walk carries a quiet care note that it was generated by AI", async ({ page }) => {
    await openForestWalk(page);
    const note = page.locator("#inspectorBody .walk-trail-credit .source-note");
    await expect(note).toContainText("Please take care: this walk was generated by AI");
  });

  test("snapshot: walk screen, in progress", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0], startedAt: 1, completedAt: null } } });
    await expect(page.getByRole("button", { name: "Continue the walk" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-in-progress.png");
  });

  test("snapshot: walk screen, tradition stops labelled (Turpin's trail)", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/high-beach/walks/");
    await page.locator('#inspectorBody .walk-card[data-walk-id="turpins-trail"]').click();
    await expect(page.locator(".walk-stop-row").first()).toContainText("tradition, location approximate");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-screen-turpins-trail.png");
  });

  test("snapshot: at a tradition stop, compact panel (Turpin's trail)", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/high-beach/walks/");
    await page.locator('#inspectorBody .walk-card[data-walk-id="turpins-trail"]').click();
    await page.locator('.walk-stop-row[data-walk-stop="1"]').click();
    await expect(page.locator(".walk-stop-panel")).toContainText("tradition, location approximate");
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-at-a-tradition-stop.png");
  });

  test("snapshot: walk complete, no walk left to offer (All walks)", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    const everyOther = { walks: [] };
    for (const file of ["/data/walks.json", "/data/walks-trails.json"]) everyOther.walks.push(...(await (await page.request.get(file)).json()).walks);
    const progress = Object.fromEntries(everyOther.walks.filter((walk) => walk.id !== FOREST).map((walk) => [walk.id, { reached: walk.stops.map((_, i) => i), startedAt: 1, completedAt: 2 }]));
    progress[FOREST] = { reached: [0, 1], startedAt: 1, completedAt: null };
    await openForestWalk(page, { progress });
    await page.locator('.walk-stop-row[data-walk-stop="2"]').click();
    await reachStop(page);
    await expect(page.getByRole("button", { name: "All walks" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-complete-all-walks.png");
  });

  test("snapshot: walk complete", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await openForestWalk(page, { progress: { [FOREST]: { reached: [0, 1], startedAt: 1, completedAt: null } } });
    await page.locator('.walk-stop-row[data-walk-stop="2"]').click();
    await reachStop(page);
    await expect(page.locator(".walk-complete")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-complete.png");
  });

  test("snapshot: walk progress view", async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await open(page, "/places/loughton/walks/", { progress: { [FOREST]: { reached: [0, 1, 2], startedAt: 1, completedAt: 2 }, "loughton-pub-crawl": { reached: [0, 1], startedAt: 1, completedAt: null } } });
    await expect(page.locator(".walk-score")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-progress-view.png");
  });
});

test.describe("the walk map with a fix and a compass heading", () => {
  const camera = () => ({ scale: Math.round(state.viewport.scale), tx: Math.round(state.viewport.tx), ty: Math.round(state.viewport.ty), rotation: Math.round(state.renderedNavigationHeading || 0) });
  test("compass ticks and a drag release leave the camera on the route, flat and north-up", async ({ page, context }) => {
    await openForestWalk(page);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => { applyLocationFix(position); resolve(); }, resolve, { maximumAge: 0 })));
    await waitForUiToSettle(page);
    const before = await page.evaluate(camera);
    // The phone turns: every compass tick tries to re-align the map on the reader.
    const during = await sampleEvery(page, () => {
      let heading = 90;
      const tick = () => { heading += 7; state.compassHeading = heading; state.compassHeadingTarget = heading; state.compassLastEventAt = performance.now(); };
      tick();
      window.__ticker = setInterval(tick, 30);
    }, camera, 30, 50);
    await page.evaluate(() => clearInterval(window.__ticker));
    for (const sample of during) expect(sample, "the camera stays on the route").toEqual(before);
    // Drag the map and let go: it stays where the reader put it, never easing back to the walking ring.
    const box = await page.locator("#mapCanvas, canvas").first().boundingBox();
    const from = await page.evaluate(({ x, y, height }) => {
      for (let down = 120; down < height; down += 20) {
        if (document.elementFromPoint(x, y + down) === els.canvas) return { x, y: y + down };
      }
      return null;
    }, { x: box.x + box.width / 2, y: box.y, height: box.height });
    expect(from, "some bare map to drag").not.toBeNull();
    await dragMapFrom(page, from, { x: from.x + 60, y: from.y + 40 }, { steps: 6 });
    await page.mouse.move(from.x + 60, from.y + 40);
    expect(await page.evaluate(camera), "the drag moved the map").not.toEqual(before);
    const released = await page.evaluate(camera);
    const after = await sampleEvery(page, () => {}, camera, 30, 50);
    for (const sample of after) expect(sample, "the camera stays where it was left").toEqual(released);
  });

  test("opening a walk from a tilted map eases the pitch flat rather than snapping", async ({ page, context }) => {
    await open(page, "/places/loughton/walks/");
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.6415, longitude: 0.0780, accuracy: 10 });
    await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => { applyLocationFix(position); resolve(); }, resolve, { maximumAge: 0 })));
    await waitForUiToSettle(page);
    await page.evaluate(() => { state.tiltBetaTarget = state.tiltBetaSmoothed = 50; state.tiltBetaVelocity = 0; });
    const pitch = await sampleEvery(page, () => document.querySelector(`#inspectorBody .walk-card[data-walk-id="save-the-forest"]`).click(),
      () => Math.round(state.tiltBetaSmoothed * 10) / 10, 40, 16);
    expect(pitch[0], "the first frame is still tilted").toBeGreaterThan(20);
    for (let i = 1; i < pitch.length; i += 1) expect(pitch[i - 1] - pitch[i], `frame ${i} steps down, no drop`).toBeLessThan(25);
    expect(pitch[pitch.length - 1], "and it lands flat").toBeLessThan(pitch[0]);
  });
});

test.describe("walk screens at phone widths", () => {
  const noSideScroll = (page) => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth, panel: [...document.querySelectorAll("#inspector, #inspectorBody")].map((el) => el.scrollWidth - el.clientWidth) }));
  for (const width of [360, 390, 430]) {
    test(`the walk screen, the walks score and the completion card never scroll sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const progress = { [FOREST]: { reached: [0, 1], startedAt: 1, completedAt: null } };
      await openForestWalk(page, { progress });
      let widths = await noSideScroll(page);
      expect(widths.scroll, "walk detail").toBeLessThanOrEqual(widths.inner);
      for (const over of widths.panel) expect(over, "walk detail panel").toBeLessThanOrEqual(0);
      await page.locator('.walk-stop-row[data-walk-stop="2"]').click();
      await reachStop(page);
      await expect(page.locator(".walk-complete")).toBeVisible();
      widths = await noSideScroll(page);
      expect(widths.scroll, "completion").toBeLessThanOrEqual(widths.inner);
      for (const over of widths.panel) expect(over, "completion panel").toBeLessThanOrEqual(0);
      await gotoAndWaitForMap(page, "/places/loughton/walks/");
      await page.waitForFunction(() => loadedTowns() && loadedWalks());
      await expect(page.locator(".walk-score")).toBeVisible();
      widths = await noSideScroll(page);
      expect(widths.scroll, "score").toBeLessThanOrEqual(widths.inner);
      for (const over of widths.panel) expect(over, "score panel").toBeLessThanOrEqual(0);
    });
  }

  test("the place's walk tile is one link of at least 44px, named by the walk, with no 'See this walk' text", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await open(page, "/places/loughton/walks/");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((candidate) => placeTitle(candidate) === "Carpenters Arms"))));
    const row = page.getByRole("link", { name: /On the Loughton pub crawl/ });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("href", "/walks/loughton-pub-crawl");
    await expect(page.getByText("See this walk")).toHaveCount(0);
    expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const placeUrl = page.url();
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorTitle")).toHaveText("Loughton pub crawl");
    await page.goBack();
    await expect(page).toHaveURL(placeUrl);
    expect(await row.locator(".app-icon").evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(64);
    expect(await row.locator(".app-icon").evaluate((el) => el.offsetHeight - el.clientHeight), "the badge is not boxed inside the tile (no border)").toBe(0);
  });
});

  test("a #stop-N the walk does not have shows the walk itself and the address drops it", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await page.evaluate(() => { location.hash = "#stop-99"; });
    await expect(page.locator(".walk-stop-panel")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page).not.toHaveURL(/#stop-99/);
  });
