// Walking to a selected tree or place is rewarded: the distance pill reads "Here" (and a screen reader hears "You've arrived") once the real fix is within
// reach (a tree's 10m, the same reach as verifying it), "You're here" when the walker was already standing
// there, and it stays through GPS wobble. The check card stops saying "you're near" under it and, before
// arrival, says what the check is worth rather than "0 coins". A tree old enough carries one line of history
// (spec/spec-data-rendering.md, "Tree Details" and "Selection & Highlight").
// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, waitForUiToSettle, settleMapIconsAndDraw, waitForFrames, expectPictureClearOfText, dragMapFrom } = require("./helpers");
const businessIndex = require("../../data/business-slugs.json");

const PLACE = businessIndex.entries.find((e) => e.key === "pubs" && e.lat != null);
const PLACE_HASH = `/nearby#place=id:${PLACE.id}`;
const SNAPSHOT_NOW = new Date("2026-06-13T11:00:00Z");
const ANNOUNCER = "#arrivalAnnounce";

const OVERLAY_URL = "**/api/community/overlay";
const TREE_HASH = `/nearby#tree=${FIXTURE_TREE.hashKey}`;
const TREE_SPOT = { latitude: 51.6437884, longitude: 0.0236671 };
// The pill reads "Here"; its accessible name ("You are here", role img, no live region) gives a screen reader the context.
const HERE = /^Here\s*$/;
const PILL = "#inspectorBody [data-live-field='distance']";
const LINE = "#inspectorBody .arrival-line";
const FAR_FIX = { latitude: TREE_SPOT.latitude + 150 / 111320, longitude: TREE_SPOT.longitude, accuracy: 5 };

test.beforeEach(async ({ page }) => {
  // The next-to-a-tree nudge has its own snapshot and would cover the card.
  await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
  await page.route(OVERLAY_URL, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { "tree:17338": { s: "confirmed", n: 2, t: 1 } } }) }));
  await page.route("**/api/community/report", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
});

// Puts the walker `metres` due north of the tree and waits for the app to take the fix.
async function walkTo(page, context, metres, accuracy = 5) {
  const spot = { latitude: TREE_SPOT.latitude + metres / 111320, longitude: TREE_SPOT.longitude, accuracy };
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
}

// Snapshot preconditions: a fixed clock, and nothing on the map still moving. These specs run with reduced motion
// (playwright.config.js contextOptions), so the arrival celebration is never started; the state is asserted, not waited out.
async function freezeForSnapshot(page) {
  await page.clock.setFixedTime(SNAPSHOT_NOW);
}
async function expectNoPulse(page) {
  expect(await page.evaluate(() => arrivalPulseActive())).toBe(false);
}
// A walker who already reported this tree as a problem, far from it: the saved local report is seeded, then the
// card's Change button brings the choices back (the way a user changes an answer).
async function openChangeReport(page) {
  await page.addInitScript((key) => {
    localStorage.setItem("ff-community-local-v1", JSON.stringify({ [key]: { id: "a", status: "NOT_HERE", ts: Date.now() } }));
  }, `tree:${FIXTURE_TREE.recordNumber}`);
  await setup(page, TREE_HASH);
  await page.click("[data-action='community-change']");
  await expect(page.locator("#inspectorBody .community-choices")).toBeVisible();
}
async function walkToPlace(page, context, metres, accuracy = 5) {
  const spot = { latitude: PLACE.lat + metres / 111320, longitude: PLACE.lon, accuracy };
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
}

test.describe("walking up to a selected tree", () => {
  test.use({ geolocation: FAR_FIX, permissions: ["geolocation"] });

  test("walking to a selected tree turns the pill to 'Here' once you are within 10m", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator(PILL)).not.toHaveText(HERE);
    await walkTo(page, context, 12);
    await expect(page.locator(PILL)).not.toHaveText(HERE);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
  });

  test("arriving at a tree announces itself once, with no banner under 'Here', and does not carry it to a place", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await test.step("the announcer is in the page, empty, before arrival; it is written once on arrival and not rewritten by a later fix or a re-render", async () => {
      await expect(page.locator(LINE)).toHaveCount(1);
      await expect(page.locator(LINE)).not.toHaveAttribute("role", /.*/);
      await expect(page.locator(ANNOUNCER)).toHaveAttribute("role", "status");
      await expect(page.locator(ANNOUNCER)).toHaveAttribute("aria-live", "polite");
      await expect(page.locator(ANNOUNCER)).toHaveText("");
      await expect(page.locator(ANNOUNCER)).not.toHaveCSS("display", "none");
      await page.evaluate(() => {
        window.__announceWrites = [];
        new MutationObserver(() => window.__announceWrites.push(document.getElementById("arrivalAnnounce").textContent))
          .observe(document.getElementById("arrivalAnnounce"), { childList: true, characterData: true, subtree: true });
      });
      await walkTo(page, context, 6);
      await expect(page.locator(ANNOUNCER)).toHaveText("You've arrived");
      await walkTo(page, context, 5);
      await page.evaluate(() => showTreeDetails(state.selected.item, null, "Tree record")); // a re-render of the same selection
      await expect(page.locator(PILL)).toHaveText(HERE);
      await walkTo(page, context, 4);
      await expect(page.locator(ANNOUNCER)).toHaveText("You've arrived");
      expect(await page.evaluate(() => window.__announceWrites)).toEqual(["You've arrived"]);
    });
    await test.step("no gold banner repeats 'Here' under the pill, but the slot stays in the page and the announcer still says it", async () => {
      await walkTo(page, context, 6);
      await expect(page.locator(PILL)).toHaveText(HERE);
      await expect(page.locator(ANNOUNCER)).toHaveText("You've arrived");
      await expect(page.locator(LINE)).toHaveCount(1);
      await expect(page.locator(LINE)).toBeHidden();
      await expect(page.locator(LINE)).toHaveText("");
      expect(await page.evaluate(() => document.getElementById("arrivalAnnounce").textContent)).toBe("You've arrived");
    });
    await test.step("painting the card again while arrived keeps the pill on 'Here' with its accessible name", async () => {
      await walkTo(page, context, 6);
      await expect(page.locator(PILL)).toHaveText(HERE);
      await expect(page.getByRole("img", { name: "You are here" })).toHaveCount(1);
      await expect(page.locator(`${PILL} [aria-live], ${PILL} [role='status']`)).toHaveCount(0);
      // Tapping the same pin paints the card again; the first paint must already agree with the line.
      await page.evaluate(() => {
        const t = state.selected.item;
        window.__firstPaintPill = null;
        new MutationObserver(() => {
          const el = document.querySelector("#inspectorBody [data-live-field='distance']");
          if (el && window.__firstPaintPill === null) window.__firstPaintPill = el.textContent.trim();
        }).observe(document.getElementById("inspectorBody"), { childList: true, subtree: true });
        showTreeDetails(t, null, "Tree record");
      });
      await expect(page.locator(PILL)).toHaveText(HERE);
      expect(await page.evaluate(() => window.__firstPaintPill)).toMatch(HERE);
    });
    await test.step("selecting something else while arrived does not carry 'Here' over", async () => {
      await walkTo(page, context, 6);
      await expect(page.locator(PILL)).toHaveText(HERE);
      await page.evaluate((p) => { window.location.hash = `#place=id:${p}`; }, PLACE.id);
      await expect(page.locator(".place-detail")).toBeVisible();
      await expect(page.locator(PILL)).not.toHaveText(HERE);
    });
  });

  test("far from a tree the card says what a check is worth, and arriving readies the check", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await test.step("a tree you are still far from says what the check is worth, never 0 coins", async () => {
      const range = page.locator("#inspectorBody .community-range");
      await expect(range).toContainText("Worth +2 when you're within 10m");
      await expect(range).not.toContainText("0 coins");
      await expect(range).toContainText("Walk within 10m to verify");
    });
    await test.step("the check card is ready to verify at that moment without repeating 'you're near' beneath the line", async () => {
      await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "approaching");
      await walkTo(page, context, 6);
      await expect(page.locator(PILL)).toHaveText(HERE);
      await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "near");
      await expect(page.locator("#inspectorBody .community-range")).not.toContainText(/within 10m of this tree|Within 10m/);
      await expect(page.locator("#inspectorBody .community-verify:visible")).toBeVisible();
    });
  });

  test("the line stays through GPS wobble and goes once you walk well away", async ({ page, context }) => {
    await setup(page, TREE_HASH);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await walkTo(page, context, 13);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await walkTo(page, context, 20);
    await expect(page.locator(PILL)).not.toHaveText(HERE);
  });

  test("the distance pill says 'Here' for as long as the line says you've arrived, never a figure that contradicts it", async ({ page, context }) => {
    const pill = page.locator("#inspectorBody [data-live-field='distance']");
    await setup(page, TREE_HASH);
    await walkTo(page, context, 12);
    await expect(pill).toContainText(/\d\s*m\b/);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await walkTo(page, context, 13); // inside the leave band: the line stays, so does "Here"
    await expect(page.locator(PILL)).toHaveText(HERE);
    await walkTo(page, context, 20);
    await expect(page.locator(PILL)).not.toHaveText(HERE);
    await expect(pill).toContainText(/\d\s*m\b/);
    await expect(pill).not.toContainText("Here");
  });

  test("the top row refits as the pill swaps between a distance and 'Here' on a 320px screen", async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await setup(page, TREE_HASH);
    const row = page.locator("#inspectorBody .detail-top-row");
    const fits = () => row.evaluate((el) => ({
      overflow: [...el.querySelectorAll("*")].filter((c) => c.getBoundingClientRect().width > 0 && getComputedStyle(c).visibility !== "hidden" && !c.closest("[hidden]") && !c.matches(".community-pointer-slot *:not(.community-check-pointer)")).some((c) => c.getBoundingClientRect().right > el.getBoundingClientRect().right + 1),
      wrapped: (() => { const p = el.querySelector("[data-live-field='distance']"), a = el.querySelector(".detail-top-actions"); return a.getBoundingClientRect().top >= p.getBoundingClientRect().bottom - 0.5; })(),
      compact: el.classList.contains("community-pointer-compact"),
    }));
    await walkTo(page, context, 12);
    await expect(page.locator(PILL)).toContainText(/\d\s*m\b/);
    await expect.poll(async () => (await fits()).overflow).toBe(false);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expect.poll(async () => { const f = await fits(); return f.overflow || (f.wrapped && !f.compact); }).toBe(false);
    await walkTo(page, context, 20);
    await expect(page.locator(PILL)).toContainText(/\d\s*m\b/);
    await expect.poll(async () => { const f = await fits(); return f.overflow || (f.wrapped && !f.compact); }).toBe(false);
  });

  test("snapshot: tree check card, far state says what arriving is worth", async ({ page }) => {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    await expect(page.locator("#inspectorBody .community-range")).toContainText("Worth +2 when you're within 10m");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-check-far-worth.png", { fullPage: false });
  });

  test("changing a 'no tree' report says the report is worth +2 when you are within 10m", async ({ page }) => {
    await openChangeReport(page);
    await expect(page.locator("#inspectorBody .community-range")).toContainText("Worth +2 when you're within 10m");
  });

  test("snapshot: tree check card, far state says what a problem report is worth", async ({ page }) => {
    await freezeForSnapshot(page);
    await openChangeReport(page);
    await expect(page.locator("#inspectorBody .community-range")).toContainText("Worth +2 when you're within 10m");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-check-far-worth-up-to.png", { fullPage: false });
  });

  test("snapshot: tree detail, you've arrived", async ({ page, context }) => {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-arrived.png", { fullPage: false });
  });
});

test.describe("selecting a tree you already stand at", () => {
  test.use({ geolocation: { ...TREE_SPOT, accuracy: 5 }, permissions: ["geolocation"] });

  test("a tree you already stand at has its pill on 'Here'", async ({ page }) => {
    await setup(page, TREE_HASH);
    await expect(page.locator(PILL)).toHaveText(HERE);
  });

  test("snapshot: tree detail, you're here", async ({ page }) => {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-youre-here.png", { fullPage: false });
  });
});

// Opens the fixture tree with the girth whose estimate starts nearest the given year, and checks that it landed within
// 15 years of it. The clock is frozen, so the search is deterministic.
async function openTreeStartedAround(page, year) {
  await freezeForSnapshot(page);
  await setup(page, TREE_HASH);
  await showTreeStartedAround(page, year);
}

// Redraws the open fixture tree with the girth whose estimate starts nearest the given year.
async function showTreeStartedAround(page, year) {
  const start = await page.evaluate((target) => {
    let best = null;
    for (let girth = 0.3; girth <= 80; girth += 0.05) {
      const tree = { ...state.selected.item, girthMetres: Math.round(girth * 100) / 100 };
      const found = String(estimateTreeAgeFromGirth(tree)).match(/\(c\.(-?\d+)\)/);
      if (!found) continue;
      const startYear = Number(found[1]);
      if (!best || Math.abs(startYear - target) < Math.abs(best.start - target)) best = { tree, start: startYear };
    }
    showTreeDetails(best.tree, null, "Tree record");
    return best.start;
  }, year);
  expect(Math.abs(start - year)).toBeLessThanOrEqual(15);
}

async function expectHistoryIconLoaded(page, name) {
  const icon = page.locator("#inspectorBody .tree-history img");
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveAttribute("src", name.startsWith("monarch-") ? `data/icons/monarchs/${name.slice(8)}.png` : `data/icons/${name}.png`);
  await expect.poll(() => icon.evaluate((img) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
}

// One card holds age and girth side by side, then the history sentence close under them, with the portrait at the card's right.
async function expectHistoryStoryLayout(page) {
  const story = page.locator("#inspectorBody .tree-measurement-story");
  // the card and badge arrive with a short entrance (the badge rises into place): measure the place they rest in, not a frame of the move
  await expect.poll(() => story.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  const rows = story.locator(".tree-measurements .row");
  const history = story.locator(".tree-history");
  const text = history.locator("p");
  const icon = history.locator("img");
  await expect(rows).toHaveCount(2);
  const measure = () => Promise.all([
    story.boundingBox(), rows.nth(0).boundingBox(), rows.nth(1).boundingBox(), history.boundingBox(), text.boundingBox(), icon.boundingBox(),
  ]);
  // A resize (a narrower phone shrinks the portrait) reflows over a few frames: measure once two reads in a row agree.
  let previous = "";
  await expect.poll(async () => { const now = JSON.stringify(await measure()); const same = now === previous; previous = now; return same; }).toBe(true);
  const [storyBox, ageBox, girthBox, historyBox, textBox, iconBox] = await measure();
  for (const box of [storyBox, ageBox, girthBox, historyBox, textBox, iconBox]) expect(box).not.toBeNull();
  const bottom = (box) => box.y + box.height;
  const right = (box) => box.x + box.width;
  // Age and girth are two columns on one row, both inside the one card.
  expect(Math.abs(ageBox.y - girthBox.y)).toBeLessThanOrEqual(1);
  expect(girthBox.x).toBeGreaterThanOrEqual(right(ageBox) - 1);
  expect(historyBox.y).toBeGreaterThanOrEqual(Math.max(bottom(ageBox), bottom(girthBox)) - 1);
  expect(historyBox.x).toBeGreaterThanOrEqual(storyBox.x);
  expect(right(historyBox)).toBeLessThanOrEqual(right(storyBox) + 1);
  expect(bottom(historyBox)).toBeLessThanOrEqual(bottom(storyBox) + 1);
  const monarchSize = await page.evaluate(() => { const probe = document.createElement("div"); probe.style.width = "var(--monarch-pic)"; document.body.appendChild(probe); const w = probe.getBoundingClientRect().width; probe.remove(); return w; });
  if (await history.locator(".tree-history-portrait").count()) expect(Math.round(iconBox.width), "a monarch portrait is the shared monarch size, the same as in a town's royal box").toBe(Math.round(monarchSize));
  // The portrait sits at the card's right edge, beside the sentence rather than over it.
  expect(iconBox.x).toBeGreaterThanOrEqual(right(textBox) - 1);
  expect(right(iconBox)).toBeLessThanOrEqual(right(storyBox) + 1);
  // The badge is lifted by 31% of its own height, so its head can rise that far above the history row.
  expect(iconBox.y).toBeGreaterThanOrEqual(historyBox.y - monarchSize * 0.31 - 1);
  // The sentence reads as its own group without a rule, but sits close under the measurements: no dead space.
  const gap = textBox.y - Math.max(bottom(ageBox), bottom(girthBox));
  expect(gap).toBeGreaterThanOrEqual(8);
  expect(gap).toBeLessThanOrEqual(16);
  // The head may rise into empty space beside the values, but never covers any of their words (2px allows for line-height and clear corners).
  const textRects = await story.locator(".tree-measurements dl").evaluate((list) => [...list.querySelectorAll("dt, dd")].flatMap((cell) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const rects = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...[...range.getClientRects()].map(({ x, y, width, height }) => ({ x, y, width, height })));
    }
    return rects;
  }));
  expect(textRects.length).toBeGreaterThan(0);
  for (const rect of textRects) {
    const overlaps = iconBox.x + 2 < right(rect) && right(iconBox) - 2 > rect.x && iconBox.y + 2 < bottom(rect) && bottom(iconBox) - 2 > rect.y;
    expect(overlaps, "the portrait covers a measurement's words").toBe(false);
  }
  expect(bottom(iconBox)).toBeLessThanOrEqual(bottom(storyBox) + 1);
  expect(right(storyBox) - right(iconBox)).toBeLessThanOrEqual(24);
}

async function expectHistoryIcon(page, name) {
  const icon = page.locator("#inspectorBody .tree-history img");
  await expectHistoryIconLoaded(page, name);
  await expect(icon).toHaveAttribute("alt", "");
  // Only a monarch's portrait sits on the green badge; the era icons are drawn bare.
  if (name.startsWith("monarch-")) await expect(icon).toHaveClass(/tree-history-portrait/);
  else await expect(icon).not.toHaveClass(/tree-history-portrait/);
  const iconBox = await icon.boundingBox();
  expect(iconBox.width).toBeGreaterThanOrEqual(56);
  expect(iconBox.width).toBeLessThanOrEqual(88);
  expect(iconBox.height).toBeCloseTo(iconBox.width, 0);
  await expectHistoryStoryLayout(page);
}

async function settleHistorySnapshot(page, icon) {
  await expectHistoryIconLoaded(page, icon);
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

test.describe("a tree old enough for a line of history", () => {
  test.use({ geolocation: undefined, permissions: [] });

  async function openOldTree(page) {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 8.9 }, null, "Tree record"));
  }

  test("the line of history names its event and shows the portrait of the reign the tree took root in", async ({ page }) => {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    await test.step("a tree with no age estimate has no history line", async () => {
      await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
      await expect(page.locator("#inspectorBody .tree-history")).toHaveCount(0);
      await expect(page.locator("#inspectorBody .tree-history-icon")).toHaveCount(0);
    });
    await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 8.9 }, null, "Tree record"));
    await test.step("names the nearest event after it began growing", async () => {
      await expect(page.locator("#inspectorBody .tree-history")).toHaveText("Probably took root in Charles II's reign, and was already growing when the Battle of Trafalgar was fought in 1805.");
    });
    await test.step("shows Charles II's portrait on the right of the line for a tree that took root under him", async () => {
      await expectHistoryIcon(page, "monarch-charles-ii");
    });
    await test.step("shows James I's own portrait beside a tree that took root in his reign", async () => {
      await showTreeStartedAround(page, 1610);
      await expect(page.locator("#inspectorBody .tree-history")).toContainText("James I's reign");
      await expectHistoryIcon(page, "monarch-james-i");
    });
    await test.step("shows William IV's portrait, not his successor's, beside a tree that took root under him", async () => {
      await showTreeStartedAround(page, 1831);
      await expect(page.locator("#inspectorBody .tree-history")).toContainText("William IV's reign");
      await expect(page.locator("#inspectorBody .tree-history")).toContainText("Queen Victoria came to the throne in 1837");
      await expectHistoryIcon(page, "monarch-william-iv");
    });
    await test.step("shows Queen Victoria beside a tree that took root in her reign, with the line fully readable", async () => {
      await showTreeStartedAround(page, 1863);
      await expect(page.locator("#inspectorBody .tree-history")).toContainText("Queen Victoria's reign");
      await expectHistoryIcon(page, "monarch-queen-victoria");
      await page.setViewportSize({ width: 320, height: 640 });
      await expectHistoryStoryLayout(page);
      const fits = await page.locator("#inspectorBody .tree-measurement-story").evaluate((story) => [...story.querySelectorAll(".tree-measurements .row, .tree-history, .tree-history p")]
        .every((el) => el.scrollWidth <= el.clientWidth + 1));
      expect(fits).toBe(true);
    });
  });

  test("snapshot: tree detail, with a line of history", async ({ page }) => {
    await openOldTree(page);
    await expect(page.locator("#inspectorBody .tree-history")).toBeVisible();
    await settleHistorySnapshot(page, "monarch-charles-ii");
    await expect(page).toHaveScreenshot("tree-detail-history-line.png", { fullPage: false });
  });

  test("snapshot: tree detail, with a line of history, dark", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openOldTree(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    await expect(page.locator("#inspectorBody .tree-history")).toBeVisible();
    await settleHistorySnapshot(page, "monarch-charles-ii");
    await expect(page).toHaveScreenshot("tree-detail-history-line-dark.png", { fullPage: false });
  });

  test("a tree older than 1066 has the history scroll close under its figures, clear of the words", async ({ page }) => {
    await openTreeStartedAround(page, 1000);
    await expectHistoryIconLoaded(page, "history");
    await expectHistoryStoryLayout(page);
    await expectPictureClearOfText(page.locator("#inspectorBody .tree-measurement-story"));
  });

  // All reigns retain explicit text/portrait and layout checks on both projects.
  // Keep visual representatives for the shared portrait layout, earliest reign,
  // Commonwealth and event-only scroll, rather than a separate page-sized image
  // for each portrait asset (the design system contains the portrait catalogue).
  const visualEras = new Set(["Queen Victoria", "Henry I", "Oliver Cromwell", "scroll"]);
  const historyCases = [
    ["Queen Victoria", 1863, "monarch-queen-victoria", "tree-detail-history-line-victoria.png", "Queen Victoria's reign"],
    ["Henry I", 1100, "monarch-henry-i", "tree-detail-history-line-henry-i.png", "Henry I's reign"],
    ["Henry VII", 1500, "monarch-henry-vii", "tree-detail-history-line-henry-vii.png", "Henry VII's reign"],
    ["Oliver Cromwell", 1650, "monarch-oliver-cromwell", "tree-detail-history-line-cromwell.png", "Commonwealth"],
    ["Henry VIII", 1520, "monarch-henry-viii", "tree-detail-history-line-henry-viii.png", "Henry VIII's reign"],
    ["Elizabeth I", 1580, "monarch-elizabeth-i", "tree-detail-history-line-elizabeth-i.png", "Elizabeth I's reign"],
    ["James I", 1610, "monarch-james-i", "tree-detail-history-line-james-i.png", "James I's reign"],
    ["George I", 1720, "monarch-george-i", "tree-detail-history-line-george-i.png", "George I's reign"],
    ["George VI", 1940, "monarch-george-vi", "tree-detail-history-line-george-vi.png", "George VI's reign"],
    ["William IV", 1831, "monarch-william-iv", "tree-detail-history-line-william-iv.png", "William IV's reign"],
    ["scroll", 1000, "history", "tree-detail-history-line-scroll.png", "Probably already growing"],
  ];
  async function checkEra(page, sentence, icon) {
    await expect(page.locator("#inspectorBody .tree-history")).toContainText(sentence);
    await settleHistorySnapshot(page, icon);
    await expectHistoryIcon(page, icon);
    await expectPictureClearOfText(page.locator("#inspectorBody .tree-measurement-story"));
  }

  for (const [era, year, icon, file, sentence] of historyCases.filter(([era]) => visualEras.has(era))) {
    test(`snapshot: tree detail, with a line of history (${era})`, async ({ page }) => {
      await openTreeStartedAround(page, year);
      await checkEra(page, sentence, icon);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }

  test("all other monarch portraits, dates and history-line layout @desktop", async ({ page }) => {
    await freezeForSnapshot(page);
    await setup(page, TREE_HASH);
    for (const [era, year, icon, , sentence] of historyCases.filter(([era]) => !visualEras.has(era))) {
      await test.step(era, async () => {
        await showTreeStartedAround(page, year);
        await checkEra(page, sentence, icon);
      });
    }
  });
});

test.describe("the monarch badge arrives once, and only with motion allowed", () => {
  test.use({ geolocation: FAR_FIX, permissions: ["geolocation"] });

  const STORY = "#inspectorBody .tree-measurement-story";
  const TREE_HISTORY_ANIMATIONS = ["tree-history-fade-up", "tree-history-head-rise", "tree-history-iris", "tree-history-pop", "tree-history-ring-draw", "tree-history-shine-sweep"];
  // Records every CSS animation the card starts and ends (events bubble to the document), so the test needs no timing and no finished
  // animation to stay listed: a finished entrance leaves document.getAnimations(), which other specs wait on.
  const recordAnimationEvents = (page) => page.addInitScript(() => {
    const log = { started: [], ended: [] };
    window.__treeHistoryAnimations = log;
    document.addEventListener("animationstart", (e) => log.started.push(e.animationName), true);
    document.addEventListener("animationend", (e) => log.ended.push(e.animationName), true);
  });
  const animationLog = (page) => page.evaluate(() => ({ started: [...window.__treeHistoryAnimations.started], ended: [...window.__treeHistoryAnimations.ended] }));
  const treeHistoryNames = (names) => [...new Set(names.filter((n) => n.startsWith("tree-history-")))].sort();

  test("with motion allowed the card and badge animate in, then rest fully visible and in place", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await recordAnimationEvents(page);
    await openTreeStartedAround(page, 1863);
    await expect.poll(async () => treeHistoryNames((await animationLog(page)).ended)).toEqual(TREE_HISTORY_ANIMATIONS);
    expect(treeHistoryNames((await animationLog(page)).started)).toEqual(TREE_HISTORY_ANIMATIONS);
    const badge = page.locator("#inspectorBody .tree-history-badge");
    await expect(badge).toHaveCSS("opacity", "1");
    await expectHistoryIcon(page, "monarch-queen-victoria");
    const box = await badge.boundingBox();
    // the shared monarch size, the same as the portrait in a town's royal box
    const monarchSize = await page.evaluate(() => { const probe = document.createElement("div"); probe.style.width = "var(--monarch-pic)"; document.body.appendChild(probe); const w = probe.getBoundingClientRect().width; probe.remove(); return w; });
    expect(Math.abs(box.width - monarchSize)).toBeLessThanOrEqual(1);
    // A finished entrance holds nothing: nothing in the document is still animating (other specs wait on that).
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .tree-measurement-story").getAnimations({ subtree: true }).length)).toBe(0);
  });

  test("a patch inside the open card (walking up to the tree) does not replay the entrance", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await recordAnimationEvents(page);
    await openTreeStartedAround(page, 1863);
    await expect.poll(async () => treeHistoryNames((await animationLog(page)).ended)).toEqual(TREE_HISTORY_ANIMATIONS);
    const before = await animationLog(page);
    await page.evaluate((story) => { document.querySelector(story).dataset.sameNode = "yes"; }, STORY);
    await walkTo(page, context, 6);
    // This card was opened with no distance, so it has no pill to say "Here": the line is the one visible sign.
    await expect(page.locator(PILL)).toHaveCount(0);
    await expect(page.locator(LINE)).toHaveText("You've arrived");
    await waitForFrames(page, 3);
    await expect(page.locator(STORY)).toHaveAttribute("data-same-node", "yes");
    // The visit stamp's own slam (a visit recorded as the walker arrives) is not the badge's entrance.
    const badgeOnly = (log) => ({ started: log.started.filter((n) => n.startsWith("tree-history-")), ended: log.ended.filter((n) => n.startsWith("tree-history-")) });
    expect(badgeOnly(await animationLog(page))).toEqual(badgeOnly(before));
  });

  test("under reduced motion the badge is simply there, ringed behind the portrait in light and dark", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTreeStartedAround(page, 1863);
    await test.step("with reduced motion the card has no animation at all, so the badge is simply there", async () => {
      expect(await page.evaluate((story) => document.querySelector(story).getAnimations({ subtree: true }).length, STORY)).toBe(0);
      await expectHistoryIcon(page, "monarch-queen-victoria");
    });
    await test.step("the ring and shine are painted behind the portrait, so they never cross a face or crown", async () => {
      const order = await page.evaluate(() => [...document.querySelector("#inspectorBody .tree-history-badge").children].map((el) => el.className));
      expect(order.indexOf("tree-history-ring")).toBeLessThan(order.indexOf("tree-history-clip"));
      expect(order.indexOf("tree-history-shine")).toBeLessThan(order.indexOf("tree-history-clip"));
    });
    await test.step("the badge ring is visible against the disc and the card, in light and in dark mode", async () => {
      const looks = () => page.evaluate((story) => {
        const ring = getComputedStyle(document.querySelector("#inspectorBody .tree-history-ring"));
        const disc = getComputedStyle(document.querySelector("#inspectorBody .tree-history-disc"));
        return { ring: ring.borderTopColor, ringWidth: ring.borderTopWidth, disc: disc.backgroundImage + disc.backgroundColor, card: getComputedStyle(document.querySelector(story)).backgroundColor };
      }, STORY);
      const light = await looks();
      expect(Number.parseFloat(light.ringWidth)).toBeGreaterThan(0);
      expect(light.ring).not.toBe(light.card);
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      const dark = await looks();
      expect(Number.parseFloat(dark.ringWidth)).toBeGreaterThan(0);
      expect(dark.ring).not.toBe(dark.card);
      expect(dark.ring).not.toBe(light.ring);
      expect(dark.disc).not.toBe(light.disc);
    });
  });
});

test.describe("arriving at a tree with Community off", () => {
  test.use({ geolocation: FAR_FIX, permissions: ["geolocation"] });

  test("snapshot: tree detail, you've arrived, with Community gated off", async ({ page, context }) => {
    await freezeForSnapshot(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await setup(page, TREE_HASH);
    await expect(page.locator(".community-check")).toHaveCount(0);
    await walkTo(page, context, 6);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-arrived-community-off.png", { fullPage: false });
  });
});

test.describe("walking up to a selected place", () => {
  test.use({ geolocation: { latitude: PLACE.lat + 150 / 111320, longitude: PLACE.lon, accuracy: 5 }, permissions: ["geolocation"] });

  test("a place's pill says 'Here' within its reach, with no banner under it, and stays through the leave band", async ({ page, context }) => {
    await setup(page, PLACE_HASH);
    await test.step("a place's pill turns to 'Here' within 15m, not before", async () => {
      await expect(page.locator(PILL)).not.toHaveText(HERE);
      await walkToPlace(page, context, 30);
      await expect(page.locator(PILL)).not.toHaveText(HERE);
      await walkToPlace(page, context, 18);
      await expect(page.locator(PILL)).not.toHaveText(HERE);
      await walkToPlace(page, context, 13);
      await expect(page.locator(PILL)).toHaveText(HERE);
    });
    await test.step("no banner repeats 'Here' under a place's pill, the slot stays empty and collapsed, and the announcer still speaks", async () => {
      await expect(page.locator(ANNOUNCER)).toHaveText("You've arrived");
      await expect(page.locator(LINE)).toHaveCount(1);
      await expect(page.locator(LINE)).toBeHidden();
      await expect(page.locator(LINE)).toHaveText("");
    });
    await test.step("a place's distance pill says 'Here' while the line shows, including in the leave band", async () => {
      await walkToPlace(page, context, 20);
      await expect(page.locator(PILL)).toHaveText(HERE);
      await walkToPlace(page, context, 30);
      await expect(page.locator(PILL)).not.toHaveText(HERE);
    });
  });

  test("snapshot: place detail, you've arrived", async ({ page, context }) => {
    await freezeForSnapshot(page);
    await setup(page, PLACE_HASH);
    await expect(page.locator(".place-detail")).toBeVisible();
    await walkToPlace(page, context, 12);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-detail-arrived.png", { fullPage: false });
  });
});

test.describe("selecting a place you already stand at", () => {
  test.use({ geolocation: { latitude: PLACE.lat, longitude: PLACE.lon, accuracy: 5 }, permissions: ["geolocation"] });

  test("snapshot: place detail, you're here", async ({ page }) => {
    await freezeForSnapshot(page);
    await setup(page, PLACE_HASH);
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-detail-youre-here.png", { fullPage: false });
  });
});

test.describe("selecting a place from far outside the forest", () => {
  test.use({ geolocation: { latitude: 51.5, longitude: -0.12, accuracy: 10 }, permissions: ["geolocation"] });

  async function openFarPlace(page) {
    await freezeForSnapshot(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "granted"));
    await setup(page, PLACE_HASH);
    await expect(page.locator(".place-detail")).toBeVisible();
    await expect(page.locator(`${PILL} .walk-chip`)).toHaveAccessibleName("Too far away to walk");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }

  test("snapshot: place detail, too far to walk", async ({ page }) => {
    await openFarPlace(page);
    await expect(page).toHaveScreenshot("place-detail-too-far-to-walk.png", { fullPage: false });
  });

  test("snapshot: place detail, too far to walk, dark", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await openFarPlace(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page).toHaveScreenshot("place-detail-too-far-to-walk-dark.png", { fullPage: false });
  });
});

// A pond: everything a reader is told is measured to its bank, not to the pin out on the water.
// A spot `metres` south of the southernmost point of the pond's outline, which is its bank there.
const [BANK_LON, BANK_LAT] = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../../data/local-environment.geojson"), "utf8"))
  .features.find((f) => f.properties.name === "Hollow Pond").geometry.coordinates[0].reduce((low, c) => (c[1] < low[1] ? c : low));
const southOfBank = (metres) => ({ latitude: BANK_LAT - metres / 111195, longitude: BANK_LON, accuracy: 5 });
async function walkToSpot(page, context, spot) {
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, spot);
}

// How many pixels of the map are painted the route line's colour, as the app last drew it: no frame is asked for here.
const routePixels = (page) => page.evaluate(() => new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const probe = document.createElement("canvas").getContext("2d");
    probe.fillStyle = MP.routeLine;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    const { data } = els.canvas.getContext("2d").getImageData(0, 0, els.canvas.width, els.canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 12) count += 1;
    resolve(count);
  }));
}));

async function dragMap(page) {
  const box = await page.locator("#mapCanvas").boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 4];
  await dragMapFrom(page, { x: x, y: y }, { x: x + 60, y: y + 30 }, { steps: 5 });
  await page.mouse.move(x + 60, y + 30);
}

test.describe("walking to a pond's bank", () => {
  test.use({ geolocation: { latitude: 51.57, longitude: 0.012, accuracy: 5 }, permissions: ["geolocation"] });

  test("on the bank of Hollow Pond you have arrived, the visit is stamped and the list says a few metres", async ({ page, context }) => {
    await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ filters: ["ponds_streams"], expandedGroups: [], version: 2 })), "forest-finds-filter-state-v1");
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.waterFeatures.some((w) => w.name === "Hollow Pond"));
    const [far, near] = [southOfBank(40), southOfBank(5)];
    await walkToSpot(page, context, far);
    await page.evaluate(() => { location.hash = `#water=${waterHashKey(state.waterFeatures.find((w) => w.name === "Hollow Pond"))}`; });
    await expect(page.locator("#inspectorTitle")).toHaveText("Hollow Pond");
    await expect(page.locator(PILL)).not.toHaveText(HERE);
    await expect(page.locator("#inspectorBody .visit-stamp")).toHaveCount(0);
    await expect.poll(() => routePixels(page), { message: "a way to the bank is drawn from 40 m" }).toBeGreaterThan(20);
    await waitForUiToSettle(page);
    await dragMap(page);
    await expect(page.locator("#recentreMapButton")).toHaveAccessibleName("Back to route");
    await walkToSpot(page, context, near);
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expect.poll(() => routePixels(page), { message: "no way is drawn once on the bank" }).toBe(0);
    // With no way drawn, the button on the dragged map no longer offers one.
    await expect(page.locator("#recentreMapButton")).toHaveAccessibleName("Recentre map");
    await expect(page.locator("#inspectorBody .visit-stamp-copy .sr-only")).toContainText("Visit");
    await page.goto("/nearby");
    await expect(page.locator(".nearest-item", { hasText: "Hollow Pond" }).first()).toContainText(/\b[3-7]m\b/);
  });
});

test.describe("snapshot: arrived on a pond's bank", () => {
  test.use({ geolocation: { latitude: 51.57, longitude: 0.012, accuracy: 5 }, permissions: ["geolocation"] });

  test("snapshot: a pond's page on its bank, with 'Here' and the visit stamp", async ({ page, context }) => {
    await freezeForSnapshot(page);
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.waterFeatures.some((w) => w.name === "Hollow Pond"));
    await walkToSpot(page, context, southOfBank(5));
    await page.evaluate(() => { location.hash = `#water=${waterHashKey(state.waterFeatures.find((w) => w.name === "Hollow Pond"))}`; });
    await expect(page.locator(PILL)).toHaveText(HERE);
    await expect(page.locator("#inspectorBody .visit-stamp")).toBeVisible();
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("pond-bank-arrived.png");
  });

  test("snapshot: a pond's page, the route ending at its bank", async ({ page, context }) => {
    await freezeForSnapshot(page);
    await setup(page, "/nearby");
    await page.waitForFunction(() => state.waterFeatures.some((w) => w.name === "Hollow Pond"));
    await walkToSpot(page, context, southOfBank(40));
    await page.evaluate(() => { location.hash = `#water=${waterHashKey(state.waterFeatures.find((w) => w.name === "Hollow Pond"))}`; });
    await expect(page.locator("#inspectorTitle")).toHaveText("Hollow Pond");
    await expect(page.locator(PILL)).not.toHaveText(HERE);
    await expectNoPulse(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect.poll(() => routePixels(page), { message: "a way to the bank is drawn from 40 m" }).toBeGreaterThan(20);
    await expect(page).toHaveScreenshot("pond-bank-route.png");
  });
});
