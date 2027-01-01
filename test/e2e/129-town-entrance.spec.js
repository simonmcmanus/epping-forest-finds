/**
 * The town entrances: on /places/ the boundary draws and the crests drop in north to south; on a town opened in the app the
 * header crest swings and the About counts run up from 0. Once per session, finished by any input.
 * spec/spec-data-rendering.md "Town entrances".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, openTownFromPlaces, waitForUiToSettle } = require("./helpers");

test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** Records, on every frame, the towns map entrance's progress and each About count as shown and as read aloud. */
async function record(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => {
    window.__entrance = { map: [], counts: [], swings: 0 };
    document.addEventListener("animationstart", (e) => { if (e.animationName === "town-crest-swing") window.__entrance.swings += 1; }, true);
    const tick = () => {
      if (typeof townMapEntranceState === "function") {
        const s = townMapEntranceState();
        if (s.phase === "running") window.__entrance.map.push(s.t);
      }
      const strong = document.querySelector("#inspectorBody .town-about .town-stat-count");
      const live = strong && strong.querySelector(".town-stat-count-live");
      if (live) {
        const spoken = [...strong.childNodes].filter((n) => !(n.nodeType === 1 && n.getAttribute("aria-hidden") === "true")).map((n) => n.textContent).join("");
        window.__entrance.counts.push({ shown: Number(live.textContent.replace(/,/g, "")), spoken: Number(spoken.replace(/,/g, "")) });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Stretches the entrance so it is still playing whenever the test gets to it. */
const holdEntrance = (page) => page.addInitScript(() => {
  document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--motion-town-entrance", "40s"));
});

const countsRest = (page) => page.waitForFunction(() => !document.querySelector(".town-stat-count-live"));

test("the towns map entrance plays once, and not again after a reload", { tag: "@desktop" }, async ({ page }) => {
  await record(page);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => townMapEntranceState().phase === "done", null, { timeout: 15000 });
  const first = await page.evaluate(() => window.__entrance.map);
  // Frame counts depend on the runner; what matters is that the map was caught part-way through the entrance, not only at its ends.
  expect(first.some((t) => t > 0 && t < 1), "a frame seen mid-entrance with partial progress").toBe(true);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => townLabelHitRects && townLabelHitRects.length > 0);
  expect(await page.evaluate(() => window.__entrance.map), "no second play in the session").toEqual([]);
});

test("any input finishes the towns map entrance and the same tap still opens the town", async ({ page }) => {
  await record(page);
  await holdEntrance(page);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => townMapEntranceState().phase === "running" && townLabelHitRects && townLabelHitRects.length > 0);
  // Tap the Loughton label on the map itself: the press is the input that finishes the entrance, and the same tap opens the town.
  const { label, names, covered } = await page.evaluate(() => {
    const rect = document.querySelector(".map-stage").getBoundingClientRect();
    const dpr = pixelRatio();
    const controls = ["recentreMapButton", "northButton", "mapModeButton", "mapZoomIn", "mapZoomOut", "walkBackButton"]
      .map((id) => document.getElementById(id)).filter((el) => el && !el.hidden)
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    const names = townLabelHitRects.map((l) => l.slug);
    const covered = townLabelHitRects.filter((l) => {
      const x = rect.left + l.x / dpr, y = rect.top + l.y / dpr;
      return controls.some((r) => x < r.right && r.left < x + l.w / dpr && y < r.bottom && r.top < y + l.h / dpr);
    }).map((l) => l.slug);
    const hit = townLabelHitRects.find((l) => l.slug === "loughton");
    return { label: { x: rect.left + (hit.x + hit.w / 2) / dpr, y: rect.top + (hit.y + hit.h / 2) / dpr }, names, covered };
  });
  expect(names).toEqual(expect.arrayContaining(["loughton", "theydon-bois"]));
  expect(covered, "the drawn town labels stay clear of the actual floating controls during the entrance").toEqual([]);
  await page.mouse.move(label.x, label.y);
  await page.mouse.down();
  expect(await page.evaluate(() => townMapEntranceState().phase), "the press finishes the entrance").toBe("done");
  await page.mouse.up();
  await expect(page).toHaveURL(/\/places\/loughton\/$/);
});

test("a town opened in the app swings its crest and counts the About tiles up, reading out only the final numbers", { tag: "@desktop" }, async ({ page }) => {
  await record(page);
  await openTownFromPlaces(page);
  // Wait for the count-up to have been seen on a frame (it never is if there is no entrance), then for it to finish.
  // The recorder keeps it even when the count has already settled by the time the page is handed back.
  await page.waitForFunction(() => window.__entrance.counts.length > 0);
  await countsRest(page);
  const seen = await page.evaluate(() => window.__entrance);
  const text = await page.locator(".town-stat-count").first().textContent();
  const final = Number(text.replace(/,/g, ""));
  expect(seen.swings, "the header crest swung").toBeGreaterThan(0);
  expect(seen.counts.some((c) => c.shown < final), "a frame seen mid-count showed a partial number").toBe(true);
  expect([...new Set(seen.counts.map((c) => c.spoken))], "assistive tech only ever has the final number").toEqual([final]);

  await openTownFromPlaces(page);
  await expect(page.locator(".town-stat-count").first()).toHaveText(text);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => window.__entrance), "neither replays in the session").toMatchObject({ counts: [], swings: 0 });
});

test("any input finishes the town page entrance", async ({ page }) => {
  await record(page);
  await holdEntrance(page);
  await openTownFromPlaces(page);
  await page.waitForFunction(() => document.querySelector(".town-stat-count-live"));
  await page.keyboard.press("Shift");
  await expect(page.locator(".town-stat-count-live")).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && /^town-(crest|about)-/.test(a.animationName || "")).length)).toBe(0);
});

test("reduced motion shows the finished town page and towns map", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await record(page);
  await gotoAndWaitForMap(page, "/places/loughton/");
  await expect(page.locator(".town-stat-count").first()).toBeVisible();
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => window.__entrance)).toMatchObject({ counts: [], swings: 0 });
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => townLabelHitRects && townLabelHitRects.length > 0);
  expect(await page.evaluate(() => window.__entrance.map)).toEqual([]);
});
