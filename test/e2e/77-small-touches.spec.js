// @ts-check
// Small touches (spec/spec-data-rendering.md "Cow card", "Nearby sunset line"): the cow card opens with one warm line, and
// Nearby shows a quiet sunset line in the last two hours of light. Time is controlled with page.clock and the zone is fixed
// to the Forest's own. The screenshot baselines are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.use({ timezoneId: "Europe/London", geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

// Sunset at the Forest on 21 December is 3:52pm GMT.
const AFTERNOON = (/** @type {string} */ hhmm) => new Date(`2026-12-21T${hhmm}:00Z`);
const SUNSET_LINE = "#inspectorBody .nearby-sunset";

async function openAt(page, time, { theme = null, install = false } = {}) {
  if (install) await page.clock.install({ time });
  else await page.clock.setFixedTime(time);
  if (theme) await page.addInitScript((t) => { localStorage.setItem("ff-theme", t); }, theme);
  await setup(page, "/nearby");
}

async function openCow(page) {
  await page.clock.setFixedTime(AFTERNOON("10:00"));
  await setup(page, "/nearby");
  await page.waitForFunction(() => state.dataLoaded === true && state.cows.length > 0);
  // A cow's address is derived from the live herd; opening it is the same navigation a shared link makes.
  const key = await page.evaluate(() => cowKey(state.cows[0]));
  await page.evaluate((hash) => { location.hash = hash; }, `cow=${encodeURIComponent(key)}`);
  const card = page.locator("#inspectorBody .place-detail--cow");
  await expect(card).toBeVisible();
  return card;
}

test.describe("Cow card", () => {
  test("a cow's card opens with a warm line above its facts", async ({ page }) => {
    const card = await openCow(page);
    const line = card.locator(".cow-warm-line");
    await expect(line).toHaveText("The Forest's longhorns are grazing here.");
    const lineBox = await line.boundingBox();
    const factsBox = await card.locator("dl").first().boundingBox();
    expect(lineBox && factsBox && lineBox.y < factsBox.y).toBeTruthy();
    await expect(card).toContainText("Collar serial number: E2E-001");
    await expect(card).toContainText("Names are given out at random and may change, so this name might not stay with this cow.");
    await expect(card).toContainText("Nofence open data");
    const checked = card.locator('[data-live-field="cow-updated"]');
    await expect(checked).toHaveText("Position last checked just now");
    const clock = checked.locator('..').locator('img[src="data/icons/detail/hours-v1.png"]');
    await expect(clock).toBeVisible();
    await expect(clock).toHaveAttribute("aria-hidden", "true");
    await expect.poll(() => clock.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.evaluate(() => {
      state.cowLastUpdatedAt = Date.now() - 4 * 60 * 1000;
      updateCowTimeAgoField();
    });
    await expect(checked).toHaveText("Position last checked 4 mins ago");
    await expect(clock).toBeVisible();
    await page.evaluate(() => {
      state.cowLastUpdatedAt = null;
      updateCowTimeAgoField();
    });
    await expect(checked).toHaveText("Position last checked: not recorded");
    await expect(clock).toBeVisible();
  });

  test("snapshot: cow card with the warm line", async ({ page }) => {
    const card = await openCow(page);
    await waitForUiToSettle(page);
    await expect(card).toHaveScreenshot("cow-card-warm-line.png");
  });

  test("snapshot: cow panel, no serial number", async ({ page }) => {
    await page.clock.setFixedTime(AFTERNOON("10:00"));
    await setup(page, "/nearby");
    // The live feed gives collars a position and a type only.
    await page.route("**/api/cows**", (route) => route.fulfill({
      json: { collars: [{ type: "cattle", position: { type: "Point", coordinates: [0.045, 51.665] } }], pastures: [] },
    }));
    await page.evaluate(() => refreshCowData({ force: true }));
    const key = await page.evaluate(() => cowKey(state.cows[0]));
    await page.evaluate((hash) => { location.hash = hash; }, `cow=${encodeURIComponent(key)}`);
    await expect(page.locator("#inspectorTitle")).toHaveText("Clara");
    const card = page.locator("#inspectorBody .place-detail--cow");
    await expect(card).toContainText("Collar serial number not provided");
    await expect(card).toContainText("Names are given out at random and may change, so this name might not stay with this cow.");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cow-panel-no-serial.png", { fullPage: true });
  });
});

test.describe("Nearby sunset line", () => {
  test("in the last two hours of light the sunset line says when, how long is left, and sits after the list", async ({ page }) => {
    await openAt(page, AFTERNOON("14:32"));
    await test.step("in the last two hours of light Nearby says when the sun sets and how long is left", async () => {
      await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 1 hour 20 minutes of light left.");
    });
    await test.step("the line sits after the list, so the first results are not pushed down", async () => {
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator(SUNSET_LINE)).toBeVisible();
      const order = await page.evaluate(() => {
        const list = document.querySelector("#inspectorBody .nearest-list");
        const note = document.querySelector("#inspectorBody .nearby-sunset");
        const footer = document.querySelector("#inspectorBody .nearby-missing-footer");
        const after = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return { afterList: after(list, note), beforeFooter: after(note, footer) };
      });
      expect(order).toEqual({ afterList: true, beforeFooter: true });
    });
  });

  test("under an hour it counts in minutes, to the nearest five", async ({ page }) => {
    await openAt(page, AFTERNOON("15:12"));
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 40 minutes of light left.");
  });

  test("more than two hours before sunset there is no line", async ({ page }) => {
    await openAt(page, AFTERNOON("13:30"));
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  test("after sunset there is no line", async ({ page }) => {
    await openAt(page, AFTERNOON("16:10"));
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  test("in British Summer Time the line reads the local clock", async ({ page }) => {
    await openAt(page, new Date("2026-06-21T19:01:00Z"));
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 9:21pm. About 1 hour 20 minutes of light left.");
  });

  test.describe("on a device in another time zone", () => {
    test.use({ timezoneId: "America/New_York" });
    test("the window is the same moment and the clock text is the device's own", async ({ page }) => {
      await openAt(page, AFTERNOON("14:32"));
      await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 10:52am. About 1 hour 20 minutes of light left.");
    });
  });

  // Regression guard (also passes on the earlier code: the app's own foreground resume repaints Nearby too).
  test("coming back to the app brings the line up to date at once", async ({ page }) => {
    await openAt(page, AFTERNOON("14:32"), { install: true });
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 1 hour 20 minutes of light left.");
    const setVisibility = (state) => page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    // Any Nearby redraw (a late data or location refresh) reads the clock, so one landing while the page is hidden would
    // bring the line up to date without the foreground resume, and the line would no longer prove the resume does it.
    // Redraws are switched off here so the resume is the only thing that can move the line.
    await page.evaluate(() => { window.selectOverview = () => {}; });
    await setVisibility("hidden");
    await page.clock.fastForward(50 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toContainText("About 1 hour 20 minutes");
    await setVisibility("visible");
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 30 minutes of light left.");
  });

  test("the minute update leaves an open filter card, the scroll and a held skeleton alone", async ({ page }) => {
    await openAt(page, AFTERNOON("14:32"), { install: true });
    // Regression guard: the in-place patch must never close the card or move the scroll (passes on the earlier code too).
    await test.step("the minute update leaves an open filter card and the scroll position alone", async () => {
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await page.locator('#inspectorBody .rail-ico[data-rail-key="nature"]').click();
      await expect(page.locator("#inspectorBody .rail-peek")).toBeVisible();
      const scrolled = await page.evaluate(() => { const b = document.getElementById("inspectorBody"); b.scrollTop = 40; return b.scrollTop; });
      await page.clock.runFor(5 * 60_000);
      await expect(page.locator(SUNSET_LINE)).toContainText("About 1 hour 15 minutes");
      await expect(page.locator("#inspectorBody .rail-peek")).toBeVisible();
      expect(await page.evaluate(() => document.getElementById("inspectorBody").scrollTop)).toBe(scrolled);
    });
    // Regression guard: the app's own 8s bound ends a boot hold long before a minute passes, so a hold is staged here by
    // hand and its bound dropped. It passes on the earlier redraw-per-minute code too (other guards keep the node), so it
    // pins the outcome, not the cause.
    await test.step("regression guard: the minute update leaves a held Nearby skeleton alone, and the line shows once it is released", async () => {
      await expect(page.locator(SUNSET_LINE)).toBeVisible();
      await page.evaluate(() => {
        beginNearbySkeleton("skeleton");
        clearTimeout(_nearbySkeletonTimer);
        document.querySelector("#inspectorBody .nearby-skeleton").setAttribute("data-marked", "1");
      });
      await page.clock.runFor(60_000);
      await expect(page.locator("#inspectorBody .nearby-skeleton[data-marked]")).toBeVisible();
      await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
      await page.evaluate(() => releaseNearbySkeleton());
      await expect(page.locator(SUNSET_LINE)).toBeVisible();
    });
  });

  test("the line appears, counts down and goes as the minutes pass", async ({ page }) => {
    await openAt(page, AFTERNOON("13:50"), { install: true });
    await expect(page.locator("#inspectorBody .nearby-missing-footer")).toBeVisible();
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
    await page.clock.runFor(30 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 1 hour 30 minutes of light left.");
    await page.clock.runFor(60 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveText("Sunset is at 3:52pm. About 30 minutes of light left.");
    await page.clock.runFor(35 * 60_000);
    await expect(page.locator(SUNSET_LINE)).toHaveCount(0);
  });

  for (const theme of ["light", "dark"]) {
    test(`snapshot: Nearby sunset line${theme === "dark" ? " (dark)" : ""}`, async ({ page }) => {
      await openAt(page, AFTERNOON("14:32"), { theme });
      const line = page.locator(SUNSET_LINE);
      await expect(line).toBeVisible();
      if (theme === "dark") await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
      await waitForUiToSettle(page);
      await expect(line).toHaveScreenshot(`nearby-sunset-line${theme === "dark" ? "-dark" : ""}.png`);
    });
  }
});

// "Since you were last here" on the Community screen (spec/spec-community.md). The overlay is mocked at the boundary; the
// walker's previous visit is seeded on the device, and time is frozen.
test.describe("Since you were last here", () => {
  const NOW = new Date("2026-12-21T10:00:00Z");
  const DAY = 86_400_000;
  const LINE = "#communityContributions [data-hero='since']";
  const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

  /** @param {{ lastVisit?: number | null, community?: boolean, overlay?: any, local?: any }} opts */
  async function openCommunity(page, { holdAuth = null, lastVisit = NOW.getTime() - 3 * DAY, community = true, overlay = "fresh", local = null, theme = null } = {}) {
    const entries = {};
    for (let i = 1; i <= 14; i += 1) entries[`tree:${i}`] = { s: "verified", n: 1, t: NOW.getTime() - 3600_000 };
    entries["tree:old"] = { s: "verified", n: 1, t: NOW.getTime() - 10 * DAY };
    const body = overlay === "fresh" ? { generatedAt: NOW.getTime() - 1000, entries } : overlay;
    await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
    await page.route("**/api/community/overlay**", (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("list")) return route.fulfill(json({ generatedAt: 1, reports: [] }));
      if (url.searchParams.get("me")) return route.fulfill(json({ generatedAt: 1, points: 0, reports: 0, verified: 0, confirmed: 0, validated: 0, fixed: 0 }));
      return route.fulfill(json(body));
    });
    await page.route("**/api/auth/me", async (route) => { if (holdAuth) await holdAuth; return route.fulfill(json({ signedIn: false })); });
    await page.clock.setFixedTime(NOW);
    // The app gives /api/auth/me six real seconds (AbortSignal.timeout) before it treats the check as failed and draws
    // the screen anyway. A held answer is meant to stay held for as long as the test looks, however slow the runner is,
    // so the timeout is made to never fire: what is asserted is the loading state, not that six-second limit. This goes
    // after the page clock above, whose own script replaces AbortSignal.timeout.
    if (holdAuth) await page.addInitScript(() => { AbortSignal.timeout = () => new AbortController().signal; });
    await page.addInitScript(({ lastVisit, community, local, theme }) => {
      if (localStorage.getItem("seeded-since")) return;
      localStorage.setItem("seeded-since", "1");
      localStorage.setItem("ff-features-v1", JSON.stringify({ community }));
      if (lastVisit) localStorage.setItem("ff-community-last-visit-v1", String(lastVisit));
      if (local) localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
      if (theme) localStorage.setItem("ff-theme", theme);
    }, { lastVisit, community, local, theme });
    await setup(page, "/community");
    if (community) await expect(page.locator("#communityContributions")).toBeVisible();
    // A "nothing is said" check must not pass merely because the overlay has not arrived yet.
    if (community && body.generatedAt > 0) await page.waitForFunction(() => communityOverlay.generatedAt > 0);
  }

  test("a returning walker is told what was checked, and a new account's visit is noted", async ({ page }) => {
    await openCommunity(page);
    await test.step("a walker back after a few days is told how many trees were checked while they were away", async () => {
      await expect(page.locator(LINE)).toHaveText("Since you were last here: 14 trees checked in the Forest.");
    });
    await test.step("when the account changes with the screen open, the new account's visit is noted too", async () => {
      await expect(page.locator(LINE)).toBeVisible();
      await page.evaluate(() => {
        localStorage.setItem("ff-community-account-devices-v1", JSON.stringify({ "acct-b": "device-b" }));
        communityAccountMemory = { signedIn: true, account: "acct-b" };
        communityRenderContributions();
      });
      await expect.poll(() => page.evaluate(() => localStorage.getItem("ff-community-last-visit-v1:device-b"))).toBe(String(NOW.getTime()));
    });
  });

  test("one tree reads in the singular", async ({ page }) => {
    await openCommunity(page, { overlay: { generatedAt: NOW.getTime() - 1000, entries: { "tree:1": { s: "verified", n: 1, t: NOW.getTime() - 3600_000 } } } });
    await expect(page.locator(LINE)).toHaveText("Since you were last here: 1 tree checked in the Forest.");
  });

  test("the line stays while the screen is left and opened again, and is gone in the next session an hour later", async ({ page }) => {
    await openCommunity(page);
    await expect(page.locator(LINE)).toBeVisible();
    await page.locator("#nearbyToggle").click();
    await page.locator("#reportToggle").click();
    await expect(page.locator(LINE)).toBeVisible();
    // The stored time moved on when the screen was shown: the next session, an hour later, counts from then (under a day).
    await page.clock.setFixedTime(new Date(NOW.getTime() + 3600_000));
    await page.reload();
    await expect(page.locator("#communityContributions [data-hero='rank']")).toBeVisible();
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("an overlay refresh that changes the count updates the line and leaves a focused control and the scroll alone", async ({ page }) => {
    const local = {};
    for (let i = 1; i <= 3; i += 1) local[`tree:${i}`] = { id: `own-${i}`, status: "VERIFIED", ts: NOW.getTime() - 10 * DAY, lat: 51.66, lon: 0.04 };
    await openCommunity(page, { local });
    await expect(page.locator(LINE)).toHaveText("Since you were last here: 14 trees checked in the Forest.");
    await expect(page.locator("#communityLog .community-log-item").first()).toBeAttached();
    const filter = page.locator("#communityLog .community-filter-btn").first();
    await filter.focus();
    await expect(filter).toBeFocused();
    // Anything the hero draws (medal, chips, collections) must not be rewritten by a refresh that only moves the count.
    await page.evaluate(() => document.querySelector("#communityContributions [data-hero='medal']").firstElementChild.setAttribute("data-kept", "1"));
    const scrolled = await page.evaluate(() => { const b = document.getElementById("inspectorBody"); b.scrollTop = 30; return b.scrollTop; });
    await page.evaluate((now) => {
      const entries = {};
      for (let i = 1; i <= 15; i += 1) entries[`tree:${i}`] = { s: "verified", n: 1, t: now - 3600_000 };
      communityApplyOverlay({ generatedAt: now - 500, entries });
    }, NOW.getTime());
    await expect(page.locator(LINE)).toHaveText("Since you were last here: 15 trees checked in the Forest.");
    await expect(filter).toBeFocused();
    await expect(page.locator("#communityContributions [data-hero='medal'] [data-kept]")).toHaveCount(1);
    expect(await page.evaluate(() => document.getElementById("inspectorBody").scrollTop)).toBe(scrolled);
  });

  test("while the hero is still loading the line stays away, and it shows once loading settles", async ({ page }) => {
    /** @type {() => void} */ let release = () => {};
    const holdAuth = new Promise((resolve) => { release = resolve; });
    await openCommunity(page, { holdAuth });
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    // Walk figures arriving repaint the screen; they must not draw the hero before whose it is has been answered.
    await page.waitForFunction(() => walkCheckpointsData !== null);
    await expect(page.locator("#communityContributions.is-loading")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
    release();
    await expect(page.locator(LINE)).toHaveText("Since you were last here: 14 trees checked in the Forest.");
    await expect(page.locator("#communityContributions.is-loading")).toHaveCount(0);
  });

  test("a walker's own checks since the last visit are not counted", async ({ page }) => {
    const local = {};
    for (let i = 1; i <= 4; i += 1) local[`tree:${i}`] = { id: `own-${i}`, status: "VERIFIED", ts: NOW.getTime() - 3600_000, lat: 51.66, lon: 0.04 };
    await openCommunity(page, { local });
    await expect(page.locator(LINE)).toHaveText("Since you were last here: 10 trees checked in the Forest.");
  });

  test("nothing is said on a first visit", async ({ page }) => {
    await openCommunity(page, { lastVisit: null });
    await expect(page.locator("#communityContributions [data-hero='rank']")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("nothing is said when less than a day has passed", async ({ page }) => {
    await openCommunity(page, { lastVisit: NOW.getTime() - 3600_000 * 5 });
    await expect(page.locator("#communityContributions [data-hero='rank']")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("nothing is said when nothing new was checked", async ({ page }) => {
    await openCommunity(page, { lastVisit: NOW.getTime() - 1000 });
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("nothing is said when Community is off", async ({ page }) => {
    await openCommunity(page, { community: false });
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("nothing is said when the shared overlay has not loaded", async ({ page }) => {
    await openCommunity(page, { overlay: { generatedAt: 0, entries: { "tree:1": { s: "verified", n: 1, t: NOW.getTime() - 3600_000 } } } });
    await expect(page.locator("#communityContributions [data-hero='rank']")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
  });

  test("snapshot: community screen, since you were last here", async ({ page }) => {
    await openCommunity(page);
    await expect(page.locator(LINE)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page.locator("#communityContributions")).toHaveScreenshot("community-since-last-here.png");
  });
});
