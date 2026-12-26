// @ts-check
// Locked-phone tree alerts in the iPhone app (spec/spec-native.md "Tree alerts"). The native plugin is a
// fake that records what it is asked and answers with whatever permissions the test sets; the alert rules
// themselves live in ForestAlertsPlugin.swift and are covered by the manual device checklist.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForFrames } = require("./helpers");

const HERE = { latitude: 51.665, longitude: 0.045 };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization" };
const WEB_TEXT = "A gentle nudge to check trees you’re standing next to.";
const APP_TEXT = "A nudge to verify trees near you, and earn a coin .";
const LOCKED_TEXT = "Alerts your locked phone when one is a 5 min walk away, and again beside it. It also tells you about plaques you pass.";
const GRANTED = { notifications: "granted", location: "granted", precise: true };

async function setup(page, { platform = "ios", native = true, permissions = null, optedIn = false, launchTap = "", analytics = "0", slowFix = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", headers: CORS, body: JSON.stringify({ community: true }) }));
  await page.route("**/api/community/overlay**", (route) => route.fulfill({ contentType: "application/json", headers: CORS, body: JSON.stringify({ generatedAt: 1, targets: {} }) }));
  await page.route("**/api/auth/**", (route) => route.fulfill({ contentType: "application/json", headers: CORS, body: JSON.stringify({ signedIn: false }) }));
  await page.route("**/api/track**", (route) => route.fulfill({ contentType: "application/json", headers: CORS, body: "{}" }));
  await page.addInitScript(({ platform, native, permissions, optedIn, launchTap, analytics, slowFix, here, granted }) => {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true, v: 2, at: Date.now() }));
    localStorage.setItem("ff-track-v1", analytics);
    localStorage.setItem("ff-tree-adventure-seen-v1", "1");
    if (optedIn && !sessionStorage.getItem("seeded")) localStorage.setItem("ff-tree-alerts-v1", "1");
    sessionStorage.setItem("seeded", "1");
    const calls = window.__alerts = { requests: 0, starts: [], stops: 0, settings: 0, watches: 0, locates: 0 };
    window.__permissions = permissions || { notifications: "prompt", location: "granted", precise: true };
    window.__answer = granted;
    let openTree = null;
    window.__tapAlert = (id) => openTree && openTree({ id });
    let watch = null;
    const fix = (over = {}) => ({ timestamp: Date.now(), coords: { ...here, accuracy: 8, ...over } });
    window.__emitFix = (over) => watch && watch(fix(over));
    window.__visibility = (value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    if (!native) return;
    let answerFix = null;
    window.__answerFix = () => answerFix && answerFix(fix());
    window.__FORCE_NATIVE_SHIM__ = {
      platform,
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: "granted" }),
          getCurrentPosition: () => {
            calls.locates += 1;
            // iOS's location dialog, when a test has set how it is answered.
            const answer = window.__locationAnswer;
            if (answer) window.__permissions = { ...window.__permissions, location: answer };
            if (answer === "denied") return Promise.reject(new Error("User denied location permission"));
            return slowFix ? new Promise((resolve) => { answerFix = resolve; }) : Promise.resolve(fix());
          },
          watchPosition: (options, callback) => { calls.watches += 1; watch = callback; setTimeout(() => window.__gpsLost || callback(fix()), 0); return "w1"; },
          clearWatch: async () => { watch = null; },
        },
        ForestAlerts: {
          status: async () => window.__permissions,
          // Like the plugin, this asks for notifications only.
          requestPermission: async () => { calls.requests += 1; window.__permissions = { ...window.__permissions, notifications: window.__answer.notifications }; return window.__permissions; },
          start: async (session) => { calls.starts.push(session); return { started: window.__permissions.location === "granted" }; },
          stop: async () => { calls.stops += 1; },
          openSettings: async () => { calls.settings += 1; },
          // The real plugin keeps a tap that launched the app until the page listens.
          addListener: async (name, callback) => { openTree = callback; if (launchTap) callback({ id: launchTap }); },
        },
      },
    };
  }, { platform, native, permissions, optedIn, launchTap, analytics, slowFix, here: HERE, granted: GRANTED });
}

const alerts = (page) => page.evaluate(() => window.__alerts);
const reminders = (page) => page.locator(".settings-section", { has: page.locator("#communityNudgeToggle") });
const description = (page) => reminders(page).locator(".settings-description");
const offerButton = (page) => page.getByRole("button", { name: "Also alert me when my phone is locked" });
const card = (page) => page.locator("#locationInviteBanner");
const starts = (page) => expect.poll(async () => (await alerts(page)).starts.length);
const stops = (page) => expect.poll(async () => (await alerts(page)).stops);
const lastTargets = (page) => page.evaluate(() => window.__alerts.starts.at(-1).targets.filter((t) => t.kind !== "plaque").map((t) => t.id));
const lastSent = (page) => page.evaluate(() => window.__alerts.starts.at(-1)?.targets || []);
const lastPlaques = async (page) => (await lastSent(page)).filter((t) => t.kind === "plaque");

test.describe("tree alerts for a locked iPhone", () => {
  test("one switch offers locked-phone alerts, asking in the app's words before iOS asks", async ({ page }) => {
    await setup(page);
    await gotoAndWaitForMap(page, "/settings");

    await expect(description(page)).toHaveText(APP_TEXT);
    await expect(description(page).locator("img")).toHaveCount(1);
    await expect(page.locator("#communityNudgeToggle")).toBeChecked();
    await offerButton(page).click();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("Tree check reminders");
    await expect(card(page)).toContainText("For up to 3 hours after you open the app in the forest, your iPhone follows where you are, even when locked, to spot trees a 5 min walk away. Verify the tree to earn a coin . It also tells you about plaques you pass. This uses more battery. It stays on your iPhone.");
    expect((await alerts(page)).requests).toBe(0);

    await card(page).getByRole("button", { name: "Not now" }).click();
    await expect(card(page)).toBeHidden();
    await expect(page.locator("#consentBanner")).toBeHidden();
    expect((await alerts(page)).requests).toBe(0);
    expect((await alerts(page)).starts).toEqual([]);

    await offerButton(page).click();
    await card(page).getByRole("button", { name: "Turn on alerts" }).click();
    await expect(description(page)).toContainText(LOCKED_TEXT);
    await expect(offerButton(page)).toHaveCount(0);
    expect((await alerts(page)).requests).toBe(1);
    await starts(page).toBeGreaterThan(0);
    const session = (await alerts(page)).starts.at(-1);
    expect(session.sessionSeconds).toBe(3 * 60 * 60);
    expect(Math.round(session.walkMetresPerMinute * session.walkMinutes)).toBe(417);
    expect(session.targets.length).toBeGreaterThan(0);
    expect(session.targets.length).toBeLessThanOrEqual(3000);
    expect(session.targets.filter((t) => t.kind !== "plaque").every((t) => t.tag && t.tag !== "0" && !/no\s*tag/i.test(t.tag))).toBe(true);
    // Each tree goes with the name its alerts use.
    expect(session.targets.filter((t) => t.kind !== "plaque").every((t) => t.name.endsWith(`, tag ${t.tag}`))).toBe(true);
  });

  test("plaques are only mentioned while the filters show them", async ({ page }) => {
    await setup(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => setOverviewFilters(["trees"]));
    await gotoAndWaitForMap(page, "/settings");
    await offerButton(page).click();
    await expect(card(page)).toContainText("Verify the tree to earn a coin");
    await expect(card(page)).not.toContainText("plaques");
    await card(page).getByRole("button", { name: "Turn on alerts" }).click();
    await expect(description(page)).toContainText("and again beside it.");
    await expect(description(page)).not.toContainText("plaques");
  });

  test("turning the switch off stops the alerts and forgets the opt-in", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await starts(page).toBeGreaterThan(0);

    await page.locator("#communityNudgeToggle").uncheck();
    await stops(page).toBeGreaterThan(0);
    await expect(description(page)).toHaveText(APP_TEXT);
    await expect(offerButton(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("ff-tree-alerts-v1"))).toBeNull();

    await page.locator("#communityNudgeToggle").check();
    await expect(offerButton(page)).toBeVisible();
  });

  test("locked-phone alerts can be turned off on their own, and turned on again", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await starts(page).toBeGreaterThan(0);
    const off = page.getByRole("button", { name: "Turn off locked-phone alerts" });
    const before = (await alerts(page)).stops;

    await off.click();
    await stops(page).toBeGreaterThan(before);
    await expect(page.locator("#communityNudgeToggle")).toBeChecked();
    await expect(description(page)).toHaveText(APP_TEXT);
    await expect(off).toHaveCount(0);
    await expect(offerButton(page)).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("ff-tree-alerts-v1"))).toBeNull();
    const sent = (await alerts(page)).starts.length;
    await page.evaluate(() => window.__emitFix({ latitude: 51.669 }));
    await page.evaluate(() => treeAlertsSync());
    expect((await alerts(page)).starts.length).toBe(sent);

    await offerButton(page).click();
    await card(page).getByRole("button", { name: "Turn on alerts" }).click();
    await starts(page).toBeGreaterThan(sent);
    await expect(off).toBeVisible();
  });

  test("locked-phone alerts that are blocked can still be turned off", async ({ page }) => {
    await setup(page, { permissions: { ...GRANTED, notifications: "denied" }, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await page.getByRole("button", { name: "Turn off locked-phone alerts" }).click();
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toHaveCount(0);
    await expect(offerButton(page)).toBeVisible();
    await expect(page.locator("#communityNudgeToggle")).toBeChecked();
  });

  test("says when notifications are off, and again when they are turned on in iPhone Settings", async ({ page }) => {
    await setup(page);
    await gotoAndWaitForMap(page, "/settings");
    await page.evaluate(() => { window.__answer = { notifications: "denied", location: "granted", precise: true }; });
    await offerButton(page).click();
    await card(page).getByRole("button", { name: "Turn on alerts" }).click();

    await expect(reminders(page)).toContainText("Notifications are off for Epping Forest Finds. Turn them on in iPhone Settings.");
    await expect(description(page)).toHaveText(APP_TEXT);
    await page.getByRole("button", { name: "Open iPhone Settings" }).click();
    expect((await alerts(page)).settings).toBe(1);
    expect((await alerts(page)).starts).toEqual([]);

    await page.evaluate((granted) => { window.__visibility("hidden"); window.__permissions = granted; window.__visibility("visible"); }, GRANTED);
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toHaveCount(0);
    await expect(description(page)).toContainText(LOCKED_TEXT);
    await page.evaluate(() => window.__emitFix());
    await starts(page).toBeGreaterThan(0);
  });

  test("says when Precise Location is off", async ({ page }) => {
    await setup(page, { permissions: { ...GRANTED, precise: false }, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await expect(reminders(page)).toContainText("Alerts need Precise Location. Turn it on in iPhone Settings.");
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toBeVisible();
    expect((await alerts(page)).starts).toEqual([]);
  });

  test("watches only the trees the current filters show and this phone has not reported", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await starts(page).toBeGreaterThan(0);
    const nearest = (await lastTargets(page))[0];

    await page.evaluate((id) => communityWriteLocal({ [communityTreeTarget(findTreeByHashKey(id))]: { status: "VERIFIED" } }), nearest);
    await expect.poll(() => lastTargets(page)).not.toContain(nearest);

    const before = (await alerts(page)).stops;
    await page.evaluate(() => setOverviewFilters(["pubs"]));
    await stops(page).toBeGreaterThan(before);
    const sent = (await alerts(page)).starts.length;
    await page.evaluate(() => window.__emitFix());
    await waitForFrames(page, 5);
    expect((await alerts(page)).starts.length).toBe(sent);

    await page.evaluate(() => setOverviewFilters(["trees"]));
    await starts(page).toBeGreaterThan(sent);
  });

  test("each watched tree carries the story its beside alert tells", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await starts(page).toBeGreaterThan(0);
    const trees = (await lastSent(page)).filter((t) => t.kind !== "plaque");
    const told = trees.filter((t) => /^An? [a-z ]+, \d+(\.\d)? m round\./.test(t.story));
    expect(told.length).toBeGreaterThan(trees.length / 2);
    expect(trees.every((t) => t.story.length <= 141)).toBe(true);
  });

  test("plaques the filters show are watched too, named without the Blue Plaque prefix, with their story", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await page.evaluate(() => setOverviewFilters(["trees", "plaques"]));
    await expect.poll(async () => (await lastPlaques(page)).length).toBeGreaterThan(0);
    const plaques = await lastPlaques(page);
    expect(plaques.every((p) => p.title && !/^blue plaque:/i.test(p.title) && p.story && !p.tag)).toBe(true);
    const sent = await lastSent(page);
    expect(sent.length).toBeLessThanOrEqual(3000);
    expect(sent.some((t) => t.tag)).toBe(true);

    // With Trees off the session carries on for the plaques; with neither shown it ends.
    await page.evaluate(() => setOverviewFilters(["plaques"]));
    await expect.poll(async () => (await lastSent(page)).every((t) => t.kind === "plaque")).toBe(true);
    expect((await lastPlaques(page)).length).toBeGreaterThan(0);
    const before = (await alerts(page)).stops;
    await page.evaluate(() => setOverviewFilters(["cows"]));
    await stops(page).toBeGreaterThan(before);
  });

  test("tapping a plaque alert opens that plaque", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await expect.poll(async () => (await lastPlaques(page)).length).toBeGreaterThan(0);
    const [plaque] = await lastPlaques(page);

    await page.evaluate((id) => window.__tapAlert(id), plaque.id);
    await expect.poll(() => page.evaluate(() => state.selected?.type === "landmark" && placeHashKey(state.selected.item))).toBe(plaque.id);
    await expect(page.locator("#inspectorTitle")).toHaveText(plaque.title);

    // The same tap launching the app.
    await setup(page, { permissions: GRANTED, optedIn: true, launchTap: plaque.id });
    await gotoAndWaitForMap(page);
    await expect.poll(() => page.evaluate(() => state.selected?.type === "landmark" && placeHashKey(state.selected.item))).toBe(plaque.id);
  });

  test("tapping an alert opens that tree, where it can be verified", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page, "/settings");
    await starts(page).toBeGreaterThan(0);
    const id = (await lastTargets(page))[0];

    await page.evaluate((tree) => window.__tapAlert(tree), id);
    await expect.poll(() => page.evaluate(() => state.selected?.type === "tree" && treeHashKey(state.selected.item))).toBe(id);
    await expect(page.locator(".community-check").getByRole("button", { name: /verify/i }).first()).toBeVisible();
    expect(await page.evaluate(() => Object.keys(communityReadLocal()).length)).toBe(0);
  });

  for (const [name, path, open, overlay] of [
    ["Report missing panel", "/settings", async (page) => {
      await page.evaluate(() => openReportModal());
      await page.getByRole("button", { name: "Something missing from the map?" }).click();
    }, ".nearby-missing-overlay"],
    ["walk share sheet", "/walks/golden-hill-trail", async (page) => {
      // Its button is only on the walk-complete screen; open the sheet without walking there.
      await expect.poll(() => page.evaluate(() => Boolean(walkScreen() && loadedWalkById(walkScreen().walkId)))).toBe(true);
      await page.evaluate(() => openWalkShare());
    }, ".walk-share"],
    ["badge close look", "/settings", async (page) => {
      await page.evaluate(() => {
        const chip = document.createElement("button");
        chip.dataset.badge = COMMUNITY_BADGES[0].id;
        communityOpenBadgeLook(chip);
      });
    }, ".badge-look-overlay"],
  ]) {
    test(`tapping an alert closes an open ${name} so the tree can be seen`, async ({ page }) => {
      await setup(page, { permissions: GRANTED, optedIn: true });
      await gotoAndWaitForMap(page, path);
      await starts(page).toBeGreaterThan(0);
      const id = (await lastTargets(page))[0];
      await open(page);
      await expect(page.locator(overlay)).toBeVisible();

      await page.evaluate((tree) => window.__tapAlert(tree), id);
      await expect.poll(() => page.evaluate(() => state.selected?.type === "tree" && treeHashKey(state.selected.item))).toBe(id);
      await expect(page.locator(overlay)).toHaveCount(0);
      // Still the tree once everything has settled, and its button can be reached.
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => treeHashKey(state.selected.item))).toBe(id);
      await page.locator(".community-check").getByRole("button", { name: /verify/i }).first().click({ trial: true });
    });

    test(`tapping a plaque alert closes an open ${name} so the plaque can be seen`, async ({ page }) => {
      await setup(page, { permissions: GRANTED, optedIn: true });
      await gotoAndWaitForMap(page, path);
      await expect.poll(async () => (await lastPlaques(page)).length).toBeGreaterThan(0);
      const [plaque] = await lastPlaques(page);
      await open(page);
      await expect(page.locator(overlay)).toBeVisible();

      await page.evaluate((id) => window.__tapAlert(id), plaque.id);
      const selected = () => page.evaluate(() => state.selected?.type === "landmark" && placeHashKey(state.selected.item));
      await expect.poll(selected).toBe(plaque.id);
      await expect(page.locator(overlay)).toHaveCount(0);
      await waitForUiToSettle(page);
      expect(await selected()).toBe(plaque.id);
      await expect(page.locator("#inspectorTitle")).toHaveText(plaque.title);
    });
  }

  test("a tap that launches the app opens the tree once the map has loaded", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await starts(page).toBeGreaterThan(0);
    const id = (await lastTargets(page))[0];

    await setup(page, { permissions: GRANTED, optedIn: true, launchTap: id });
    await gotoAndWaitForMap(page);
    await expect.poll(() => page.evaluate(() => state.selected?.type === "tree" && treeHashKey(state.selected.item))).toBe(id);
  });

  test.describe("with motion allowed", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    for (const [kind, type, keyOf, watched] of [
      ["tree", "tree", "treeHashKey", lastTargets],
      ["plaque", "landmark", "placeHashKey", async (page) => (await lastPlaques(page)).map((plaque) => plaque.id)],
    ]) test(`a tap that launches the app shows the ${kind} without the first-load entrance over it`, async ({ page }) => {
      await setup(page, { permissions: GRANTED, optedIn: true });
      await gotoAndWaitForMap(page);
      await starts(page).toBeGreaterThan(0);
      await expect.poll(async () => (await watched(page)).length).toBeGreaterThan(0);
      const id = (await watched(page))[0];

      await setup(page, { permissions: GRANTED, optedIn: true, launchTap: id });
      // Long enough that the entrance could not have ended by itself.
      await page.addInitScript(() => {
        new MutationObserver((_, observer) => {
          if (!document.head) return;
          const style = document.createElement("style");
          style.textContent = ":root{--motion-entrance:60000ms !important;--motion-screen:20000ms !important}";
          document.head.prepend(style);
          observer.disconnect();
        }).observe(document, { childList: true, subtree: true });
        sessionStorage.removeItem("ff-entrance-seen-v1");
      });
      await page.goto("/nearby");
      await expect.poll(() => page.evaluate(({ type, keyOf }) => state.selected?.type === type && window[keyOf](state.selected.item), { type, keyOf })).toBe(id);
      expect(await page.evaluate(() => document.documentElement.dataset.entrance)).toBe("done");
    });
  });

  test("in the background no position is watched, recorded or sent", async ({ page }) => {
    await setup(page, { analytics: "1", slowFix: true });
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded);
    // Ask for a position, then lock the phone before it answers.
    await page.evaluate(() => locateUser({ initial: false }));
    const watchesBefore = await page.evaluate(() => window.__alerts.watches);
    const locations = () => page.evaluate(() => JSON.parse(localStorage.getItem("ff-track-queue") || "[]").filter((e) => e.type === "location" || "userLat" in e && e.userLat !== null).length);
    const sentBefore = await locations();
    await page.evaluate(() => { window.__visibility("hidden"); window.__answerFix(); });
    await page.waitForFunction(() => Boolean(state.userLocation && !state.userLocation.isDefault));
    await waitForFrames(page, 5);
    expect(await page.evaluate(() => window.__alerts.watches)).toBe(watchesBefore);
    expect(await locations()).toBe(sentBefore);
  });

  test("a temporary view, such as the Walks page, leaves the alerts running", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page, "/walks");
    await starts(page).toBeGreaterThan(0);
    expect(await page.evaluate(() => state.overviewFilters)).toEqual(["walks"]);
    const stopped = (await alerts(page)).stops;
    await page.evaluate(() => window.__emitFix());
    await page.evaluate(() => treeAlertsSync());
    expect((await alerts(page)).stops).toBe(stopped);
    expect((await lastTargets(page)).length).toBeGreaterThan(0);
  });

  test("with a poor fix, a reported tree is still dropped and the Trees filter still stops the alerts", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await starts(page).toBeGreaterThan(0);
    const nearest = (await lastTargets(page))[0];
    await page.evaluate(() => window.__emitFix({ latitude: 51.66501, accuracy: 100 }));
    await expect.poll(() => page.evaluate(() => communityCurrentFix().ok)).toBe(false);

    await page.evaluate((id) => {
      communityWriteLocal({ [communityTreeTarget(findTreeByHashKey(id))]: { status: "VERIFIED" } });
      treeAlertsRefresh();
    }, nearest);
    await expect.poll(() => lastTargets(page)).not.toContain(nearest);

    const before = (await alerts(page)).stops;
    await page.evaluate(() => setOverviewFilters(["pubs"]));
    await stops(page).toBeGreaterThan(before);
  });

  test("a poor fix, such as reopening at home, never starts or extends alerts from the old forest position", async ({ page }) => {
    await setup(page, { permissions: GRANTED, optedIn: true });
    await gotoAndWaitForMap(page);
    await starts(page).toBeGreaterThan(0);
    const lastStart = () => page.evaluate(() => window.__alerts.starts.at(-1));
    expect((await lastStart()).keepDeadline).toBe(false);
    await page.evaluate(() => window.__emitFix({ latitude: 51.66501, accuracy: 100 }));
    await expect.poll(() => page.evaluate(() => communityCurrentFix().ok)).toBe(false);

    // An update while the fix is poor may only trim the running session, on its original deadline.
    let sent = (await alerts(page)).starts.length;
    await page.evaluate(() => treeAlertsRefresh());
    await starts(page).toBeGreaterThan(sent);
    expect((await lastStart()).keepDeadline).toBe(true);

    // A good fix, even without having moved, renews it.
    sent = (await alerts(page)).starts.length;
    await page.evaluate(() => window.__emitFix());
    await starts(page).toBeGreaterThan(sent);
    expect((await lastStart()).keepDeadline).toBe(false);

    // Once stopped, nothing starts again on a poor fix.
    await page.evaluate(() => window.__emitFix({ latitude: 51.66501, accuracy: 100 }));
    await expect.poll(() => page.evaluate(() => communityCurrentFix().ok)).toBe(false);
    const before = (await alerts(page)).stops;
    await page.evaluate(() => setOverviewFilters(["pubs"]));
    await stops(page).toBeGreaterThan(before);
    sent = (await alerts(page)).starts.length;
    await page.evaluate(async () => { setOverviewFilters(["trees"]); await treeAlertsSync(); });
    await waitForFrames(page, 5);
    expect((await alerts(page)).starts.length).toBe(sent);
    await page.evaluate(() => window.__emitFix());
    await starts(page).toBeGreaterThan(sent);
  });

  for (const [name, loseFix] of [
    ["turn poor", (page) => page.evaluate(() => window.__emitFix({ latitude: 51.66501, accuracy: 100 }))],
    ["stop arriving", async (page) => {
      await page.evaluate(() => { window.__gpsLost = true; });
      await page.clock.runFor(3 * 60_000);
    }],
  ]) {
    test(`when fixes ${name} on screen, the phone is told at once to add no time when locked`, async ({ page }) => {
      await page.clock.install();
      await setup(page, { permissions: GRANTED, optedIn: true });
      await gotoAndWaitForMap(page);
      await starts(page).toBeGreaterThan(0);
      const lastStart = () => page.evaluate(() => window.__alerts.starts.at(-1));
      await page.evaluate(() => window.__emitFix());
      await loseFix(page);
      await expect.poll(async () => (await lastStart()).keepDeadline).toBe(true);
      // The phone counts the session's hours from the last good fix, not from this message or the lock.
      expect((await lastStart()).goodFixSecondsAgo).toBeGreaterThanOrEqual(name === "stop arriving" ? 120 : 0);
    });
  }

  for (const [answer, outcome] of [["granted", "turns the alerts on"], ["denied", "says where to turn it on"]]) {
    test(`with location not yet allowed, alerts are not claimed, and the offer asks for it and ${outcome}`, async ({ page }) => {
      await setup(page, { permissions: { ...GRANTED, location: "prompt" }, optedIn: true });
      await gotoAndWaitForMap(page, "/settings");
      await expect(offerButton(page)).toBeVisible();
      await expect(description(page)).toHaveText(APP_TEXT);
      expect((await alerts(page)).starts).toEqual([]);

      await page.evaluate((value) => { window.__locationAnswer = value; }, answer);
      const asked = (await alerts(page)).locates;
      await offerButton(page).click();
      await card(page).getByRole("button", { name: "Turn on alerts" }).click();
      await expect.poll(async () => (await alerts(page)).locates).toBeGreaterThan(asked);
      if (answer === "granted") {
        await expect(description(page)).toContainText(LOCKED_TEXT);
        await expect(offerButton(page)).toHaveCount(0);
        await starts(page).toBeGreaterThan(0);
      } else {
        await expect(reminders(page)).toContainText("Alerts need Precise Location. Turn it on in iPhone Settings.");
        await expect(description(page)).toHaveText(APP_TEXT);
      }
    });
  }

  test("once the screen locks, a fix or a timer already in flight records no visit and no position", async ({ page }) => {
    await page.clock.install();
    const posted = [];
    await setup(page, { analytics: "1" });
    await page.route("**/api/track**", (route) => {
      posted.push(route.request().postData() || "");
      return route.fulfill({ contentType: "application/json", headers: CORS, body: "{}" });
    });
    await gotoAndWaitForMap(page);
    const tree = await page.evaluate(() => ({ latitude: state.trees[0].latitude, longitude: state.trees[0].longitude }));
    const positions = async () => {
      const queued = await page.evaluate(() => localStorage.getItem("ff-track-queue") || "[]");
      return [queued, ...posted].join().split('"type":"location"').length - 1;
    };
    const visits = () => page.evaluate(() => localStorage.getItem("ff-visit-log-v1") || "");
    // The page is hidden but has not yet been told, so the watch and its timers are still running.
    const lock = (value) => page.evaluate((v) => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }), value);

    await lock("hidden");
    const visitsBefore = await visits();
    const positionsBefore = await positions();
    await page.evaluate((coords) => window.__emitFix(coords), tree);
    await page.clock.runFor(61_000);
    expect(await visits()).toBe(visitsBefore);
    expect(await positions()).toBe(positionsBefore);

    // The same fix and timer on screen are recorded.
    await lock("visible");
    await page.evaluate((coords) => window.__emitFix(coords), tree);
    await page.clock.runFor(61_000);
    expect(await visits()).not.toBe(visitsBefore);
    await expect.poll(positions).toBeGreaterThan(positionsBefore);
  });

  for (const [name, options] of [["the website", { native: false }], ["the Android app", { platform: "android" }]]) {
    test(`${name} keeps the reminder switch as it was`, async ({ page }) => {
      await setup(page, options);
      await gotoAndWaitForMap(page, "/settings");
      await expect(description(page)).toHaveText(WEB_TEXT);
      await expect(description(page).locator("img")).toHaveCount(0);
      await expect(page.locator("#treeAlertsRow")).toHaveCount(0);
      await expect(offerButton(page)).toHaveCount(0);
    });
  }
});

test.describe("tree alerts screens", () => {
  async function openReminders(page, options) {
    await setup(page, options);
    await gotoAndWaitForMap(page, "/settings");
    await reminders(page).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
  }

  test("snapshot: tree alerts offered", async ({ page }) => {
    await openReminders(page);
    await expect(offerButton(page)).toBeVisible();
    await expect(reminders(page)).toHaveScreenshot("tree-alerts-offered.png");
  });

  test("snapshot: tree alerts ask card", async ({ page }) => {
    await openReminders(page);
    await offerButton(page).click();
    await expect(card(page)).toBeVisible();
    await waitForUiToSettle(page);
    await expect(card(page)).toHaveScreenshot("tree-alerts-ask.png");
  });

  test("snapshot: tree alerts on", async ({ page }) => {
    await openReminders(page, { permissions: GRANTED, optedIn: true });
    await expect(description(page)).toContainText(LOCKED_TEXT);
    await expect(reminders(page)).toHaveScreenshot("tree-alerts-on.png");
  });

  test("snapshot: tree alerts notifications off", async ({ page }) => {
    await openReminders(page, { permissions: { ...GRANTED, notifications: "denied" }, optedIn: true });
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toBeVisible();
    await expect(reminders(page)).toHaveScreenshot("tree-alerts-notifications-off.png");
  });

  test("snapshot: tree alerts precise location off", async ({ page }) => {
    await openReminders(page, { permissions: { ...GRANTED, precise: false }, optedIn: true });
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toBeVisible();
    await expect(reminders(page)).toHaveScreenshot("tree-alerts-location-off.png");
  });
});
