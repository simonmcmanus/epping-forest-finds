// "You've been here": the passive, local-only visit history (spec/spec.md "Visit history"). Standing at or close to a
// place logs one visit; the place's screen says so in one quiet line; the count rises only for a new stay; Settings → Privacy
// switches it off and clears it. Nothing is verified and no coins are involved.
// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw, waitForFrames } = require("./helpers");
const businessIndex = require("../../data/business-slugs.json");

const PLACE = businessIndex.entries.find((e) => e.key === "pubs" && e.lat != null);
const PLACE_HASH = `/nearby#place=id:${PLACE.id}`;
const PLACE_KEY = `id:${PLACE.id}`;
const SNAPSHOT_NOW = new Date("2026-06-13T11:00:00Z");
const LOG_KEY = "ff-visit-log-v1";
const ENABLED_KEY = "ff-visit-log-enabled-v1";
const LINE = "#inspectorBody [data-live-field='visit-log']";
const WELCOME = `${LINE} .visit-stamp-welcome`;
const EARN = `${LINE} .visit-stamp-earn`;
const EARN_TEXT = "Verify this to earn +2"; // nobody has checked the tree: verify plus first check; the +2 follows the coin picture
const FIRST_TODAY = /First visit today at \d\d:\d\d/;
const AT_PLACE = { latitude: PLACE.lat + 3 / 111320, longitude: PLACE.lon, accuracy: 5 };
const FAR = { latitude: PLACE.lat + 400 / 111320, longitude: PLACE.lon, accuracy: 5 };

test.beforeEach(async ({ page }) => {
  await page.route("**/api/community/overlay", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
  await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
});

async function moveTo(page, context, metresNorth, accuracy = 5) {
  const spot = { latitude: PLACE.lat + metresNorth / 111320, longitude: PLACE.lon, accuracy };
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
}
const storedLog = (page) => page.evaluate(([k]) => JSON.parse(localStorage.getItem(k) || "{}"), [LOG_KEY]);
// Seeds the log once per tab (an init script runs on every load; sessionStorage marks that it has).
async function seed(page, entries, enabled) {
  await page.addInitScript(([logKey, enabledKey, log, off]) => {
    if (sessionStorage.getItem("ff-seeded")) return;
    sessionStorage.setItem("ff-seeded", "1");
    if (log) localStorage.setItem(logKey, JSON.stringify(log));
    if (off) localStorage.setItem(enabledKey, "0");
  }, [LOG_KEY, ENABLED_KEY, entries, enabled === false]);
}

test.describe("standing at a place", () => {
  test.use({ geolocation: AT_PLACE, permissions: ["geolocation"] });

  test("standing within 10 m of a place stamps its screen, and the count rises only for a new stay", async ({ page, context }) => {
    // This test compares same-day wording on both visits, not a change of calendar day.
    await page.clock.setFixedTime(SNAPSHOT_NOW);
    await setup(page, PLACE_HASH);
    await expect(page.locator(LINE)).toContainText(FIRST_TODAY);
    // Verifying a place earns nothing, so its screen offers no coin.
    await expect(page.locator(EARN)).toHaveCount(0);
    await expect(page.locator(LINE)).not.toContainText("Not verified");
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
    expect((await storedLog(page))[PLACE_KEY].count).toBe(1);

    // Leaving and straight back is the same outing.
    await moveTo(page, context, 100);
    await moveTo(page, context, 3);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");

    // The same leave-and-return after the 30 minute gap is a second visit (time passing is stood in for by ageing the last visit).
    await moveTo(page, context, 100);
    await page.evaluate(([k, p]) => {
      const log = JSON.parse(localStorage.getItem(k));
      log[p].lastAt -= 2 * 60 * 60 * 1000;
      localStorage.setItem(k, JSON.stringify(log));
    }, [LOG_KEY, PLACE_KEY]);
    await moveTo(page, context, 3);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("2");
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 2.");
    await expect(page.locator(LINE)).toContainText("Visited 2 times, first visited today at");
    expect((await storedLog(page))[PLACE_KEY].count).toBe(2);
  });

  test("opening a place that already has visits shows the stamp without a welcome, and a new visit while it is open welcomes you back", async ({ page, context }) => {
    await seed(page, { [PLACE_KEY]: { count: 20, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await expect(page.locator(LINE)).toContainText("First visited 14 Mar 2026");
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("20");
    await expect(page.locator(WELCOME)).toBeEmpty();
    await expect(page.locator(LINE)).not.toContainText("Welcome back");
    await expect(page.locator(`${LINE} .is-arriving`)).toHaveCount(0);
    await expect(page.locator("#inspectorBody [data-visit-announce]")).toBeEmpty();
    await moveTo(page, context, 3);
    await expect(page.locator(`${LINE} .is-arriving`)).toHaveCount(1);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("21");
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 21.");
    await expect(page.locator("#inspectorBody [data-visit-announce]")).toHaveText("Welcome back. That is visit 21.");
    await expect(page.locator(WELCOME)).toHaveAttribute("aria-hidden", "true");
  });

  test("with reduced motion the stamp and welcome appear at once, with nothing animating", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seed(page, { [PLACE_KEY]: { count: 20, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await moveTo(page, context, 3);
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 21.");
    await expect(page.locator(WELCOME)).toHaveCSS("opacity", "1");
    await expect(page.locator(`${LINE} .visit-stamp-ring`)).toHaveCSS("animation-name", "none");
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveCSS("animation-name", "none");
    await expect(page.locator(`${LINE} .visit-stamp-old`)).toBeHidden();
  });

  // The select tick is navigator.vibrate(6); it is recorded from before the visit so a call at any time is seen.
  const recordVibrations = (page) => page.addInitScript(() => {
    window.__ticks = [];
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: (ms) => { window.__ticks.push(ms); return true; } });
  });
  const selectTicks = (page) => page.evaluate(() => window.__ticks.filter((ms) => ms === 6).length);
  const SEEDED_20 = { [PLACE_KEY]: { count: 20, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } };

  test("one light haptic fires as the stamp lands after a visit recorded while the place is open", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await recordVibrations(page);
    await seed(page, SEEDED_20);
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    expect(await selectTicks(page)).toBe(0);
    await moveTo(page, context, 3);
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 21.");
    await expect.poll(() => selectTicks(page)).toBe(1);
    // A second tick could only come before the arrival has finished playing.
    await page.locator(LINE).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    await waitForFrames(page, 2);
    expect(await selectTicks(page)).toBe(1);
  });

  test("under reduced motion the haptic still fires once, at once, though nothing moves", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await recordVibrations(page);
    await seed(page, SEEDED_20);
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await moveTo(page, context, 3);
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 21.");
    await waitForFrames(page, 2);
    expect(await selectTicks(page)).toBe(1);
  });

  test("a visit recorded on the Nearby list is felt once, and the place's row then says so", async ({ page, context }) => {
    await recordVibrations(page);
    await context.setGeolocation(FAR);
    await setup(page, "/nearby/pubs");
    const row = page.locator(`#inspectorBody .nearest-item[data-overview-key="${PLACE_KEY}"]`);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    expect(await selectTicks(page)).toBe(0);
    await moveTo(page, context, 3);
    await expect(row).toContainText("First visit");
    expect((await storedLog(page))[PLACE_KEY].count).toBe(1);
    expect(await selectTicks(page)).toBe(1);
  });

  test("Nearby rows say how often you have been, only for places with visits", async ({ page, context }) => {
    await seed(page, { [PLACE_KEY]: { count: 3, firstAt: 1000, lastAt: 2000 } });
    await context.setGeolocation(FAR);
    await setup(page, "/nearby/pubs");
    const rows = page.locator("#inspectorBody .nearest-item[data-overview-key]");
    await expect(page.locator(`#inspectorBody .nearest-item[data-overview-key="${PLACE_KEY}"]`)).toContainText("Visited 3 times");
    await expect(rows.filter({ hasText: /Visited \d+ times|First visit/ })).toHaveCount(1);
  });

  test("the thud moves only the stamp row, never the place screen", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await seed(page, SEEDED_20);
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await moveTo(page, context, 3);
    await expect(page.locator(`${LINE} .visit-stamp-wrap.is-arriving`)).toHaveCount(1);
    await expect(page.locator(`${LINE} .visit-stamp-wrap`)).toHaveCSS("animation-name", "visit-stamp-thud");
    const detail = page.locator("#inspectorBody .place-detail");
    await expect(detail).toHaveCSS("animation-name", "none");
    await expect(detail).toHaveCSS("transform", "none");
  });

  for (const count of [100, 1234, 12345, 1234567, 123456789]) {
    test(`a ${String(count).length}-digit count of ${count} sits inside the stamp`, async ({ page, context }) => {
      await context.setGeolocation(FAR);
      await seed(page, { [PLACE_KEY]: { count, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
      await setup(page, PLACE_HASH);
      const number = page.locator(`${LINE} .visit-stamp-new`);
      await expect(number).toHaveText(String(count));
      const [text, stamp] = await Promise.all([
        number.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }),
        page.locator(`${LINE} .visit-stamp-ring`).boundingBox(),
      ]);
      const odo = await page.locator(`${LINE} .visit-stamp-odo`).boundingBox();
      expect(text.x).toBeGreaterThanOrEqual(odo.x - 0.5);
      expect(text.x + text.w).toBeLessThanOrEqual(odo.x + odo.width + 0.5);
      expect(text.x).toBeGreaterThanOrEqual(stamp.x);
      expect(text.x + text.w).toBeLessThanOrEqual(stamp.x + stamp.width);
      expect(text.y).toBeGreaterThanOrEqual(stamp.y);
      expect(text.y + text.h).toBeLessThanOrEqual(stamp.y + stamp.height);
    });
  }

  // "VISITS doesn't quite line up": measured in the ring's own frame (its -8deg turn removed).
  const measureStamp = (page) => page.locator(`${LINE} .visit-stamp-ring`).evaluate((ring) => {
    ring.style.transform = "none"; ring.style.animation = "none";
    const ringBox = ring.getBoundingClientRect();
    const small = ring.querySelector("small");
    const range = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
    const label = range(small), num = range(ring.querySelector(".visit-stamp-new"));
    const spacing = parseFloat(getComputedStyle(small).letterSpacing) || 0; // the run ends in one trailing letter-space
    const cx = ringBox.x + ringBox.width / 2, cy = ringBox.y + ringBox.height / 2;
    const labelCx = label.x + (label.width - spacing) / 2;
    // The digits' visible top: their 20px line box is taller than the glyphs, so place the baseline from the font metrics.
    const numEl = ring.querySelector(".visit-stamp-new"), cs = getComputedStyle(numEl);
    const mt = document.createElement("canvas").getContext("2d");
    mt.font = cs.font;
    const fm = mt.measureText("0");
    const lineH = parseFloat(cs.lineHeight);
    const digitsTop = num.y + (lineH - (fm.fontBoundingBoxAscent + fm.fontBoundingBoxDescent)) / 2 + fm.fontBoundingBoxAscent - fm.actualBoundingBoxAscent;
    const corner = Math.hypot(Math.max(Math.abs(label.x - cx), Math.abs(label.x + label.width - spacing - cx)), label.y - cy);
    return { labelOffset: labelCx - cx, countOffset: num.x + num.width / 2 - cx, gap: digitsTop - label.bottom, corner, radius: ringBox.width / 2 };
  });

  test("the VISITS label's top corners sit clear of the ring stroke", async ({ page, context }) => {
    await context.setGeolocation(FAR);
    await seed(page, { [PLACE_KEY]: { count: 1, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
    await setup(page, PLACE_HASH);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
    const m = await measureStamp(page);
    // The thickest stroke is 3px, so its inner edge is at radius - 3; the label corner must not reach it (the old layout sat at ~22).
    expect(m.corner).toBeLessThanOrEqual(m.radius - 3);
  });

  for (const count of [1, 20, 1234, 1234567]) {
    test(`the VISITS label and the count of ${count} share a centre axis and do not collide`, async ({ page, context }) => {
      await context.setGeolocation(FAR);
      await seed(page, { [PLACE_KEY]: { count, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
      await setup(page, PLACE_HASH);
      await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText(String(count));
      const m = await measureStamp(page);
      expect(Math.abs(m.labelOffset - m.countOffset)).toBeLessThanOrEqual(1);
      expect(m.gap).toBeGreaterThanOrEqual(0); // the label's bottom is at or above the digits' top
    });
  }

  test("indoors on a 35 m fix, a place 20 m off is not stamped and one 12 m off is", async ({ page, context }) => {
    await context.setGeolocation(FAR);
    await setup(page, PLACE_HASH);
    await expect(page.locator("#inspectorBody .place-detail--landmark")).toBeVisible();
    // South of the pin, where this place is much nearer than any neighbour.
    await moveTo(page, context, -20, 35);
    expect((await storedLog(page))[PLACE_KEY]).toBeUndefined();
    await moveTo(page, context, -12, 35);
    await expect(page.locator(LINE)).toContainText(FIRST_TODAY);
    expect((await storedLog(page))[PLACE_KEY].count).toBe(1);
  });

  test("a fix less accurate than 40 m logs nothing until a good one arrives", async ({ page, context }) => {
    await setup(page, PLACE_HASH);
    await expect(page.locator(LINE)).toBeVisible();
    await page.evaluate((k) => localStorage.removeItem(k), LOG_KEY);
    await moveTo(page, context, 100);
    await page.evaluate(() => { document.querySelector("[data-live-field='visit-log']").hidden = true; });
    await moveTo(page, context, 3, 45);
    await expect(page.locator(LINE)).toBeHidden();
    expect(await storedLog(page)).toEqual({});
    await moveTo(page, context, 3, 12);
    await expect(page.locator(LINE)).toContainText(FIRST_TODAY);
  });

  test("with visit history off, standing at a place logs nothing and its screen says nothing", async ({ page }) => {
    await seed(page, null, false);
    await setup(page, PLACE_HASH);
    await expect(page.locator("#inspectorBody .place-detail--landmark")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
    expect(await storedLog(page)).toEqual({});
  });
});

test.describe("elsewhere", () => {
  test.use({ geolocation: FAR, permissions: ["geolocation"] });

  test("a place you have not been near shows no 'been here' line", async ({ page }) => {
    await setup(page, PLACE_HASH);
    await expect(page.locator("#inspectorBody .place-detail--landmark")).toBeVisible();
    await page.waitForFunction(() => state.rawUserLocation && !state.userLocation.isDefault);
    await expect(page.locator(LINE)).toBeHidden();
    expect(await storedLog(page)).toEqual({});
  });

  test("Settings → Privacy turns visit history off and on, and keeps the history while it is off", async ({ page }) => {
    await seed(page, { [PLACE_KEY]: { count: 4, firstAt: 1000, lastAt: 2000 } });
    await setup(page, "/settings");
    await expect(page.locator("#visitLogStatus")).toHaveText("On");
    await page.locator("#visitLogToggle").click();
    await expect(page.locator("#visitLogStatus")).toHaveText("Off");
    await expect(page.locator("#visitLogToggle")).toHaveText("Turn on visit history");
    expect(await page.evaluate((k) => localStorage.getItem(k), ENABLED_KEY)).toBe("0");
    expect((await storedLog(page))[PLACE_KEY].count).toBe(4);
    await page.locator("#visitLogToggle").click();
    await expect(page.locator("#visitLogStatus")).toHaveText("On");
    await expect(page.locator("#visitLogToggle")).toHaveText("Turn off visit history");
  });

  test("Clear visit history with nothing saved says so and asks nothing", async ({ page }) => {
    await seed(page, {});
    await setup(page, "/settings");
    await page.locator("#visitLogClear").click();
    await expect(page.locator("#visitLogNote")).toHaveText("Nothing to clear.");
    await expect(page.locator("#visitLogConfirm")).toBeHidden();
  });

  test("Clear visit history asks first, then removes the history and the line", async ({ page }) => {
    await seed(page, { [PLACE_KEY]: { count: 20, firstAt: 1000, lastAt: 2000 } });
    await setup(page, PLACE_HASH);
    await expect(page.locator(LINE)).toContainText("Visited 20 times");
    await page.locator("#settingsToggle").click();
    await page.locator("#visitLogClear").click();
    const ask = page.getByRole("alertdialog", { name: "Clear visit history?" });
    await expect(ask).toBeVisible();
    await expect(ask).toHaveAccessibleDescription("Clear your visit history? This deletes the record of places and veteran trees you've been near from this device. It can't be undone.");
    await page.locator("#visitLogKeep").click();
    await expect(page.locator("#visitLogConfirm")).toBeHidden();
    expect((await storedLog(page))[PLACE_KEY].count).toBe(20);
    await page.locator("#visitLogClear").click();
    await page.locator("#visitLogConfirmClear").click();
    await expect(page.locator("#visitLogNote")).toHaveText("Visit history cleared.");
    expect(await storedLog(page)).toEqual({});
    await page.goBack();
    await expect(page.locator("#inspectorBody .place-detail--landmark")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
  });

  for (const [name, count, file] of [["once", 1, "visit-log-place-once.png"], ["20 times", 20, "visit-log-place-20-times.png"]]) {
    test(`snapshot: place detail, been here ${name}`, async ({ page }) => {
      await page.clock.setFixedTime(SNAPSHOT_NOW);
      await seed(page, { [PLACE_KEY]: { count, firstAt: SNAPSHOT_NOW.getTime(), lastAt: SNAPSHOT_NOW.getTime() } });
      await setup(page, PLACE_HASH);
      await expect(page.locator(LINE)).toContainText(count === 1 ? FIRST_TODAY : "Visited 20 times");
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }

  for (const [name, count, file] of [["100 times", 100, "visit-log-place-100-times.png"], ["20 times in dark", 20, "visit-log-place-dark.png"]]) {
    test(`snapshot: place detail, been here ${name}`, async ({ page }) => {
      await page.clock.setFixedTime(SNAPSHOT_NOW);
      await seed(page, { [PLACE_KEY]: { count, firstAt: SNAPSHOT_NOW.getTime(), lastAt: SNAPSHOT_NOW.getTime() } });
      await setup(page, PLACE_HASH);
      if (name.endsWith("dark")) await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await expect(page.locator(LINE)).toContainText(`Visited ${count} times`);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }

  test("snapshot: nearby rows with visit counts", async ({ page, context }) => {
    await page.clock.setFixedTime(SNAPSHOT_NOW);
    await seed(page, { [PLACE_KEY]: { count: 3, firstAt: 1000, lastAt: 2000 } });
    await context.setGeolocation(FAR);
    await setup(page, "/nearby/pubs");
    await expect(page.locator(`#inspectorBody .nearest-item[data-overview-key="${PLACE_KEY}"]`)).toContainText("Visited 3 times");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("visit-log-nearby-rows.png", { fullPage: false });
  });

  test("snapshot: place detail, welcome back after a visit is recorded", async ({ page, context }) => {
    await page.clock.setFixedTime(SNAPSHOT_NOW);
    await seed(page, { [PLACE_KEY]: { count: 20, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
    await setup(page, PLACE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && !state.userLocation.isDefault);
    await moveTo(page, context, 3);
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 21.");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("visit-log-place-welcome-back.png", { fullPage: false });
  });

  for (const [name, off, file] of [["on", false, "visit-log-settings-on.png"], ["off", true, "visit-log-settings-off.png"], ["confirming a clear", false, "visit-log-settings-confirm.png"]]) {
    test(`snapshot: settings privacy, visit history ${name}`, async ({ page }) => {
      await page.clock.setFixedTime(SNAPSHOT_NOW);
      await seed(page, { [PLACE_KEY]: { count: 3, firstAt: SNAPSHOT_NOW.getTime(), lastAt: SNAPSHOT_NOW.getTime() } }, !off);
      await setup(page, "/settings");
      if (name === "confirming a clear") {
        await page.locator("#visitLogClear").click();
        await expect(page.locator("#visitLogConfirm")).toBeVisible();
      }
      await expect(page.locator("#visitLogStatus")).toHaveText(off ? "Off" : "On");
      await page.locator("#visitLogActions").scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await expect(page).toHaveScreenshot(file, { fullPage: false });
    });
  }
});

// Veteran trees are logged like places, under their own key (Bedford's Oak, register record 23941: the dev fake-location tool's default).
const TREE_HASH = "/nearby#tree=r23941";
const TREE_KEY = "tree:r23941";
const treeSpot = (page, metresNorth, accuracy = 5) => page.evaluate(([m, acc]) => {
  const tree = state.trees.find((t) => treeHashKey(t) === "r23941");
  return { latitude: tree.latitude + m / 111320, longitude: tree.longitude, accuracy: acc };
}, [metresNorth, accuracy]);
async function moveToTree(page, context, metresNorth, accuracy = 5) {
  const spot = await treeSpot(page, metresNorth, accuracy);
  await context.setGeolocation(spot);
  await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, spot);
}
// Loads the app once to learn the tree's position, then returns it for use as the context geolocation.
async function treeCoordinates(browser, baseURL) {
  const probe = await browser.newPage({ baseURL });
  await setup(probe, TREE_HASH);
  const spot = await treeSpot(probe, 0);
  await probe.close();
  return spot;
}

test.describe("standing at a veteran tree", () => {
  let spot;
  test.beforeAll(async ({ browser, baseURL }) => { spot = await treeCoordinates(browser, baseURL); });
  test.beforeEach(async ({ context }) => { await context.grantPermissions(["geolocation"]); });

  for (const metres of [0, 5, 10]) {
    test(`${metres} m from a veteran tree stamps its screen and plays the arrival`, async ({ page, context }) => {
      await context.setGeolocation({ latitude: spot.latitude + metres / 111320, longitude: spot.longitude, accuracy: 25 });
      await setup(page, TREE_HASH);
      await expect(page.locator(LINE)).toContainText(FIRST_TODAY);
      await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("1");
      await expect(page.locator(`${LINE} .is-arriving`)).toHaveCount(1);
      await expect(page.locator(WELCOME)).toHaveText("Welcome. That is your first visit.");
      expect((await storedLog(page))[TREE_KEY].count).toBe(1);
      expect(Object.keys(await storedLog(page))).toEqual([TREE_KEY]);
    });
  }

  test("a tree visit recorded while its page is open welcomes you back, and a poor fix records nothing", async ({ page, context }) => {
    await seed(page, { [TREE_KEY]: { count: 4, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
    await context.setGeolocation({ latitude: spot.latitude + 400 / 111320, longitude: spot.longitude, accuracy: 5 });
    await setup(page, TREE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("4");
    await expect(page.locator(WELCOME)).toBeEmpty();
    await moveToTree(page, context, 3, 60);
    expect((await storedLog(page))[TREE_KEY].count).toBe(4);
    await moveToTree(page, context, 4, 5);
    await expect(page.locator(`${LINE} .visit-stamp-new`)).toHaveText("5");
    await expect(page.locator(WELCOME)).toHaveText("Welcome back. That is visit 5.");
    await expect(page.locator("#inspectorBody [data-visit-announce]")).toHaveText("Welcome back. That is visit 5.");
  });

  test("a veteran tree you have visited offers a coin for verifying it, until you have", async ({ page, context }) => {
    await page.route("**/api/community/report", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await context.setGeolocation(spot);
    await setup(page, TREE_HASH);
    await expect(page.locator(EARN)).toHaveText(EARN_TEXT);
    await expect(page.locator(EARN)).toBeVisible();
    await expect(page.locator(EARN).getByRole("img", { name: "2 coins", exact: true })).toHaveText("+2");
    await expect(page.locator("#inspectorBody .community-check .community-verify-note")).toContainText("earn +2");
    await expect(page.locator(`${EARN} img.points-earn-coin`)).toBeVisible();
    await page.locator("#inspectorBody .community-check .community-verify").first().click();
    await expect(page.locator(EARN)).toBeHidden();
  });

  test("with visit history off a veteran tree shows no stamp and logs nothing", async ({ page, context }) => {
    await seed(page, null, false);
    await context.setGeolocation(spot);
    await setup(page, TREE_HASH);
    await page.waitForFunction(() => state.rawUserLocation && state.userLocation.accuracy === 5);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(LINE)).toBeHidden();
    expect(await storedLog(page)).toEqual({});
  });

  for (const [name, dark] of [["light", false], ["dark", true]]) {
    test(`snapshot: veteran tree detail, been here ${name}`, async ({ page, context }) => {
      await page.clock.setFixedTime(SNAPSHOT_NOW);
      await seed(page, { [TREE_KEY]: { count: 20, firstAt: new Date("2026-03-14T12:00:00Z").getTime(), lastAt: 2000 } });
      await context.setGeolocation({ latitude: spot.latitude + 400 / 111320, longitude: spot.longitude, accuracy: 5 });
      await setup(page, TREE_HASH);
      if (dark) await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
      await expect(page.locator(LINE)).toContainText("Visited 20 times");
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`visit-log-tree-${name}.png`, { fullPage: false });
    });
  }
});
