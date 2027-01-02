// @ts-check
// A walk on the iPhone lock screen (spec/spec-native.md "Walk on the lock screen"), as the client sees it: the sheet that asks,
// the row on the walk screen, and the check-ins the phone made while locked. window.__FORCE_NATIVE_SHIM__ stands in for the
// iOS shell and its ForestWalkActivity plugin; the Swift half is the manual device checklist in the spec.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST = "save-the-forest";
const PROGRESS_KEY = "ff-walk-progress-v1";

// The native side, faked: it remembers what it was given and hands back the check-ins a test says were made while locked. It
// lives in sessionStorage so a reload is a relaunch.
async function runInApp(page, { platform = "ios" } = {}) {
  await page.addInitScript((platform) => {
    const read = () => JSON.parse(sessionStorage.getItem("fake-walk") || "null") || { calls: [], state: { active: false, running: false, checkIns: [] } };
    const write = (value) => sessionStorage.setItem("fake-walk", JSON.stringify(value));
    const listeners = {};
    const log = (name, args, change) => { const value = read(); value.calls.push({ name, ...(args || {}) }); if (change) change(value); write(value); };
    window.__walk = {
      calls: (name) => read().calls.filter((call) => !name || call.name === name),
      // Checked in on the lock screen: kept by the native side until the client asks for it.
      checkIn: (kind, index, at = Date.now()) => { const value = read(); value.state.checkIns.push({ kind, index, at }); write(value); },
      refuse: (code) => sessionStorage.setItem("fake-walk-refuse", code),
      finishByItself: () => { const value = read(); value.state.active = false; value.state.running = false; write(value); },
      announce: () => listeners.checkIn && listeners.checkIn({}),
      open: (url) => listeners.appUrlOpen && listeners.appUrlOpen({ url }),
    };
    const fix = { timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } };
    window.__FORCE_NATIVE_SHIM__ = {
      platform,
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: "granted" }),
          getCurrentPosition: async () => fix,
          watchPosition: (options, callback) => { setTimeout(() => callback(fix), 0); return "w1"; },
          clearWatch: async () => {},
        },
        App: { addListener: (event, handler) => { listeners[event] = handler; }, getInfo: async () => ({ version: "1.0.0", build: "1" }) },
        ForestWalkActivity: {
          isSupported: async () => ({ supported: true }),
          start: async (options) => {
            // A test can make the next start fail, as the phone does with location or Live Activities off.
            const refused = sessionStorage.getItem("fake-walk-refuse");
            if (refused) {
              log("start", options);
              throw Object.assign(new Error(refused), { code: refused });
            }
            log("start", options, (value) => {
              const keep = value.state.session === options.session ? value.state.checkIns : [];
              value.state = { active: true, running: true, session: options.session, walkId: options.snapshot.walkId, checkIns: keep };
            });
          },
          update: async (options) => log("update", options),
          stop: async () => log("stop", null, (value) => { value.state = { active: false, running: false, checkIns: [] }; }),
          openSettings: async () => log("openSettings"),
          getState: async () => read().state,
          startNearby: async (options) => log("startNearby", options),
          updateNearby: async (options) => log("updateNearby", options),
          stopNearby: async () => log("stopNearby"),
          getNearbyState: async () => ({ active: true, running: true, session: read().calls.filter((call) => call.name === "startNearby").at(-1)?.session }),
          shareNearby: async (options) => log("shareNearby", options),
          setDestination: async (options) => log("setDestination", options),
          clearDestination: async () => log("clearDestination"),
          addListener: (event, handler) => { listeners[event] = handler; },
        },
      },
    };
  }, platform);
}

async function openWalkPage(page, { walkId = FOREST, shim = true, platform = "ios", progress = null } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (shim) await runInApp(page, { platform });
  if (progress) await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, [PROGRESS_KEY, JSON.stringify(progress)]);
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(`#inspectorBody .walk-card[data-walk-id="${walkId}"]`).click();
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
  await waitForUiToSettle(page);
}

const sheet = (page) => page.getByRole("dialog", { name: "Follow this walk on your lock screen?" });
const row = (page) => page.locator(".walk-lock-row");
const startButton = (page) => page.getByRole("button", { name: /Start the walk|Continue the walk/ });
const toOverview = async (page) => {
  await page.getByRole("button", { name: "All stops" }).click();
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
};
const calls = (page, name) => page.evaluate((n) => window.__walk.calls(n), name);
const progressOf = (page) => page.evaluate(([key, id]) => (JSON.parse(localStorage.getItem(key) || "{}")[id] || {}), [PROGRESS_KEY, FOREST]);
const resume = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

const PROBLEMS = {
  denied: "Location is turned off for Epping Forest Finds. Turn it on in your phone's Settings.",
  precise: "Precise Location is off for Epping Forest Finds. Turn it on in your phone's Settings.",
  disabled: "Couldn't start. Check that Live Activities are on for Epping Forest Finds in your phone's Settings.",
};

async function turnOnRefused(page, code) {
  await page.evaluate((c) => window.__walk.refuse(c), code);
  await row(page).getByRole("button", { name: "Turn on" }).click();
  await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
  await expect(row(page)).toContainText(PROBLEMS[code]);
}

async function startFollowing(page) {
  await startButton(page).click();
  await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await expect.poll(async () => (await calls(page, "start")).length).toBeGreaterThan(0);
  await toOverview(page);
}

test.describe("a walk on the iPhone lock screen", () => {
  test("the Android app's question says the home screen widget keeps the last position", async ({ page }) => {
    await openWalkPage(page, { platform: "android" });
    await startButton(page).click();
    await expect(sheet(page)).toContainText("While your phone is locked, your location is used only on your phone. The card doesn't send it. If you use the home screen widget, it keeps your last position.");
    await expect(sheet(page)).not.toContainText("saved");
  });

  test("while following, the phone is handed what is near for the card and the Watch, and a picked place takes over", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    await expect.poll(async () => (await calls(page, "shareNearby")).length).toBeGreaterThan(0);
    const [{ list, session }] = await calls(page, "shareNearby");
    expect(session).toBe((await calls(page, "start"))[0].session);
    expect(list.trees.length + list.places.length).toBeGreaterThan(0);
    // The walk's own next stop is the walk card's job, not a destination.
    await page.locator("#inspectorBody .walk-stop-row[data-walk-stop='0']").click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await waitForUiToSettle(page);
    expect(await calls(page, "setDestination")).toEqual([]);

    await page.evaluate(() => {
      const tree = state.trees.find((item) => treeIsTagged(item));
      handleOpenPath(`/nearby#tree=${treeHashKey(tree)}`);
    });
    await expect.poll(async () => (await calls(page, "setDestination")).length).toBe(1);
    // Opening the app with nothing picked already said so once.
    const cleared = (await calls(page, "clearDestination")).length;
    await page.evaluate(() => window.__walk.open("eppingforestfinds://end-destination"));
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 1);
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    // The walk stays followed, so the card drops back to it.
    expect(await calls(page, "stop")).toEqual([]);
  });

  test("a walk under way but not on the lock screen still shows the way to the stop being walked to; Stop leaves it", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-nearby-lockscreen-v1", JSON.stringify({ choice: "on", since: null })));
    await openWalkPage(page, { progress: { [FOREST]: { startedAt: Date.now(), reached: [0] } } });
    await startButton(page).click();
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    const stop = await page.evaluate((id) => loadedWalkById(id).stops[state.selected.stopIndex].name, FOREST);
    await expect.poll(async () => (await calls(page, "setDestination")).at(-1)?.destination.name).toBe(stop);
    expect(await calls(page, "start")).toEqual([]);

    const cleared = (await calls(page, "clearDestination")).length;
    await page.evaluate(() => window.__walk.open("eppingforestfinds://end-destination"));
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 1);
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
  });

  test("the first Start asks once; saying yes follows the walk and the row can turn it off and on", async ({ page }) => {
    await openWalkPage(page);
    await expect(row(page)).toContainText("On your lock screen");
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
    await startButton(page).click();
    await expect(sheet(page)).toContainText("See your next stop, how far it is and your coins while your phone is locked.");
    await expect(sheet(page)).toContainText("While your phone is locked, your location is used only on your phone. It isn't saved, and is sent only if you verify a tree.");
    await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await expect.poll(async () => (await calls(page, "start")).length).toBe(1);

    const [{ snapshot }] = await calls(page, "start");
    expect(snapshot).toMatchObject({ v: 1, walkId: FOREST, completedAt: null });
    expect(snapshot.coins.total).toBeGreaterThan(0);
    expect(snapshot.items.map((item) => item.kind)).toContain("checkpoint");
    expect(snapshot.items.filter((item) => item.kind === "stop").length).toBeGreaterThan(1);
    // Walk data only: nothing about where the walker is.
    expect(Object.keys(snapshot).sort()).toEqual(["coins", "completedAt", "items", "title", "updatedAt", "v", "walkId"]);

    await toOverview(page);
    await expect(row(page)).toContainText("Location stays on while locked");
    await row(page).getByRole("button", { name: "Turn off" }).click();
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
    expect((await calls(page, "stop")).length).toBe(1);
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(row(page).getByRole("button", { name: "Turn off" })).toBeVisible();
  });

  for (const [answer, label] of [["Show on lock screen", "Turn off"], ["Not now", "Turn on"]]) {
    test(`answering "${answer}" to the row's Turn on leaves keyboard focus on the row's button`, async ({ page }) => {
      await openWalkPage(page);
      await row(page).getByRole("button", { name: "Turn on" }).focus();
      await page.keyboard.press("Enter");
      await sheet(page).getByRole("button", { name: answer }).focus();
      await page.keyboard.press("Enter");
      await expect(sheet(page)).toBeHidden();
      await expect(row(page).getByRole("button", { name: label })).toBeFocused();
    });
  }

  test("the lock screen is handed the story told on arriving at each stop and tree checkpoint", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    const [{ snapshot }] = await calls(page, "start");
    const facts = await page.evaluate((id) => loadedWalkById(id).stops.map((stop) => stop.fact || ""), FOREST);
    const stops = snapshot.items.filter((item) => item.kind === "stop" && item.story);
    expect(stops.length).toBeGreaterThan(0);
    for (const item of stops) expect(facts[item.stopIndex].replace(/\s+/g, " ")).toContain(item.story.replace(/[.…]$/, ""));
    // A tree tells what the register says of it.
    const trees = snapshot.items.filter((item) => item.kind === "checkpoint" && item.coin);
    expect(trees.length).toBeGreaterThan(0);
    for (const item of trees) expect(item.story).toMatch(/\d(\.\d)? m round\./);
    for (const item of snapshot.items) expect((item.story || "").length).toBeLessThanOrEqual(140);
  });

  test("Turn on and Turn off keep keyboard focus on the row's button", async ({ page }) => {
    await openWalkPage(page);
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
    await row(page).getByRole("button", { name: "Turn off" }).focus();
    await page.keyboard.press("Enter");
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(page).getByRole("button", { name: "Turn off" })).toBeFocused();
    await page.keyboard.press("Enter");
    // A refusal arrives later and redraws the row again.
    await page.evaluate(() => window.__walk.refuse("denied"));
    await page.keyboard.press("Enter");
    await expect(row(page)).toContainText(PROBLEMS.denied);
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeFocused();
  });

  test("Not now is remembered and never holds the walk up", async ({ page }) => {
    await openWalkPage(page);
    await startButton(page).click();
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await toOverview(page);
    await startButton(page).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await expect(sheet(page)).toBeHidden();
    expect(await calls(page, "start")).toEqual([]);
    await toOverview(page);
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await expect.poll(async () => (await calls(page, "start")).length).toBe(1);
  });

  test("stops and trees checked in while the phone was locked are on the walk when it is opened again, once", async ({ page }) => {
    await openWalkPage(page);
    await page.evaluate(() => setAnalyticsConsent(true));
    await startFollowing(page);
    const tree = await page.evaluate((id) => checkpointsFor(id, walkCheckpointsData)[0].order, FOREST);
    await page.evaluate((order) => { window.__walk.checkIn("stop", 0); window.__walk.checkIn("checkpoint", order); }, tree);
    await resume(page);
    await expect(page.locator('[data-walk-stop="0"]')).toContainText("Reached");
    await expect(page.locator(`[data-walk-checkpoint="${tree}"]`)).toHaveClass(/is-reached/);
    await expect(startButton(page)).toHaveText(/Continue the walk/);
    await resume(page);
    await page.evaluate(() => window.__walk.announce());
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("ff-track-queue") || "[]").filter((e) => e.type.startsWith("walk_") && e.type !== "walk_open").map((e) => e.type)))
      .toEqual(["walk_start", "walk_stage"]);
    // The lock screen is sent the walk as it now stands.
    await expect.poll(async () => (await calls(page, "update")).at(-1)?.snapshot.items.filter((item) => item.reached).length).toBe(2);
  });

  test("reaching the last stop on the lock screen finishes the walk in the app", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    await page.evaluate((id) => {
      loadedWalkById(id).stops.forEach((stop, index) => window.__walk.checkIn("stop", index));
      window.__walk.finishByItself();
    }, FOREST);
    await resume(page);
    await expect(page.locator(".walk-complete")).toBeVisible();
    expect((await progressOf(page)).completedAt).toBeGreaterThan(0);
    expect(await calls(page, "stop")).toEqual([]);
  });

  test("starting a walk again is not re-ticked by what the lock screen saw before", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    await page.evaluate((id) => loadedWalkById(id).stops.forEach((stop, index) => window.__walk.checkIn("stop", index)), FOREST);
    await resume(page);
    await expect(page.locator(".walk-complete")).toBeVisible();
    await page.evaluate(() => setWalkView({}));
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByRole("button", { name: "Yes, start again" }).click();
    await expect.poll(async () => (await calls(page, "stop")).length).toBe(1);
    await page.evaluate(() => window.__walk.checkIn("stop", 0, Date.now() - 60000));
    await resume(page);
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
    await expect(startButton(page)).toHaveText(/Start the walk/);
    expect(await progressOf(page)).toEqual({});
  });

  test("after the app is closed and reopened the walk carries on, keeping what was checked in", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    await page.evaluate(() => {
      window.__walk.checkIn("stop", 1);
      const value = JSON.parse(sessionStorage.getItem("fake-walk"));
      value.state.running = false;
      sessionStorage.setItem("fake-walk", JSON.stringify(value));
    });
    await page.reload();
    await page.waitForFunction(() => loadedWalks());
    await expect.poll(async () => (await progressOf(page)).reached).toEqual([1]);
    await expect.poll(async () => (await calls(page, "start")).length).toBe(2);
    const starts = await calls(page, "start");
    expect(starts[1].session).toBe(starts[0].session);
  });

  test("tapping the card opens the app at that tree", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    const tree = await page.evaluate((id) => checkpointsFor(id, walkCheckpointsData)[1].order, FOREST);
    await page.evaluate(([id, order]) => window.__walk.open(`eppingforestfinds://walk/${id}?checkpoint=${order}`), [FOREST, tree]);
    await expect(page).toHaveURL(new RegExp(`/walks/${FOREST}#checkpoint-${tree}$`));
  });

  const endWalk = (page, id = FOREST) => page.evaluate((walkId) => window.__walk.open(`eppingforestfinds://end-walk/${walkId}`), id);
  const chooseNearby = (page, choice) => page.evaluate((c) => localStorage.setItem("ff-nearby-lockscreen-v1", JSON.stringify({ choice: c, since: null })), choice);

  test("End walk on the card keeps the check-ins, stops following, shows Nearby and brings back the nearby trees", async ({ page }) => {
    await openWalkPage(page);
    await chooseNearby(page, "on");
    await startFollowing(page);
    await page.evaluate(() => window.__walk.checkIn("stop", 0));
    await endWalk(page);
    await expect(page).toHaveURL(/\/nearby$/);
    await page.locator("#settingsToggle").click();
    await expect(page.getByRole("checkbox", { name: /^Nearby on your lock screen/ })).toBeChecked();
    expect((await progressOf(page)).reached).toEqual([0]);
    const names = (await calls(page)).map((call) => call.name).filter((name) => ["start", "stop", "startNearby"].includes(name));
    expect(names).toEqual(["start", "stop", "startNearby"]);
    // Coming back to the app does not follow the walk again.
    await resume(page);
    await page.evaluate(() => walkLockMerge());
    expect((await calls(page, "start")).length).toBe(1);
  });

  for (const choice of ["off", null]) {
    test(`End walk leaves the nearby trees off the lock screen when the answer is ${choice || "not given"}`, async ({ page }) => {
      await openWalkPage(page);
      if (choice) await chooseNearby(page, choice);
      await startFollowing(page);
      await endWalk(page);
      await expect(page).toHaveURL(/\/nearby$/);
      await expect.poll(async () => (await calls(page, "stop")).length).toBe(1);
      expect(await calls(page, "startNearby")).toEqual([]);
    });
  }

  test("tapping a card closes the walk share sheet first", async ({ page }) => {
    await openWalkPage(page);
    await page.evaluate(() => openWalkShare());
    const share = page.locator(".walk-share");
    await expect(share).toBeVisible();
    await page.evaluate((id) => window.__walk.open(`eppingforestfinds://walk/${id}?stop=1`), FOREST);
    await expect(share).toHaveCount(0);
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
  });

  test("End walk from an old card for another walk shows Nearby and leaves the followed walk alone", async ({ page }) => {
    await openWalkPage(page);
    await chooseNearby(page, "on");
    await startFollowing(page);
    await endWalk(page, "another-walk");
    await expect(page).toHaveURL(/\/nearby$/);
    await page.evaluate(() => walkLockMerge());
    expect(await calls(page, "stop")).toEqual([]);
    expect(await calls(page, "startNearby")).toEqual([]);
  });

  for (const [code, reason] of [["denied", "location is off"], ["precise", "Precise Location is off"], ["disabled", "Live Activities are off"]]) {
    test(`when ${reason} the row says so, offers iPhone Settings and stays off`, async ({ page }) => {
      await openWalkPage(page);
      await turnOnRefused(page, code);
      await row(page).getByRole("button", { name: "Open iPhone Settings" }).click();
      await expect.poll(async () => (await calls(page, "openSettings")).length).toBe(1);
      await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
      await expect.poll(async () => (await calls(page, "stop")).length).toBe(1);
    });
  }

  test("the Android app's refused row offers Settings, not iPhone Settings", async ({ page }) => {
    await openWalkPage(page, { platform: "android" });
    await startButton(page).click();
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await toOverview(page);
    await page.evaluate(() => window.__walk.refuse("denied"));
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await expect(row(page)).toContainText(PROBLEMS.denied);
    await expect(page.getByRole("button", { name: "Open iPhone Settings" })).toHaveCount(0);
    await row(page).getByRole("button", { name: "Open Settings", exact: true }).click();
    await expect.poll(async () => (await calls(page, "openSettings")).length).toBe(1);
  });

  test("when another walk cannot start, the one being followed stops and keeps its check-ins", async ({ page }) => {
    await openWalkPage(page);
    await startFollowing(page);
    const other = await page.evaluate((id) => loadedWalks().find((walk) => walk.id !== id && !walk.routeKind).id, FOREST);
    await page.evaluate(() => window.__walk.refuse("disabled"));
    // Checked in after the switch looked for check-ins, before the start was refused.
    await page.evaluate(([otherId]) => {
      const start = Native.walkActivity.start;
      Native.walkActivity.start = (options) => { window.__walk.checkIn("stop", 1); return start(options); };
      openWalk(otherId);
    }, [other]);
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await expect(row(page)).toContainText(PROBLEMS.disabled);
    await expect.poll(async () => (await calls(page, "stop")).length).toBe(1);
    expect((await progressOf(page)).reached).toEqual([1]);
  });

  test("the website shows none of it", async ({ page }) => {
    await openWalkPage(page, { shim: false });
    await expect(row(page)).toHaveCount(0);
    await startButton(page).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
  });

  test("the Android app asks about the lock screen on starting a walk, as the iPhone app does", async ({ page }) => {
    await openWalkPage(page, { platform: "android" });
    await expect(row(page)).toBeVisible();
    await startButton(page).click();
    await expect(sheet(page)).toBeVisible();
  });
});

test.describe("lock-screen walk snapshots", () => {
  const settle = async (page) => { await waitForUiToSettle(page); await settleMapIconsAndDraw(page); };

  test("snapshot: walk lock screen sheet", async ({ page }) => {
    await openWalkPage(page);
    await startButton(page).click();
    await expect(sheet(page)).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("walk-lock-sheet.png", { fullPage: false });
  });

  test("snapshot: walk lock screen row, off", async ({ page }) => {
    await openWalkPage(page);
    await expect(row(page).getByRole("button", { name: "Turn on" })).toBeVisible();
    await row(page).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("walk-lock-row-off.png", { fullPage: false });
  });

  for (const [code, name] of [["denied", "location off"], ["precise", "Precise Location off"], ["disabled", "could not start"]]) {
    test(`snapshot: walk lock screen row, ${name}`, async ({ page }) => {
      await openWalkPage(page);
      await turnOnRefused(page, code);
      await row(page).scrollIntoViewIfNeeded();
      await settle(page);
      await expect(page).toHaveScreenshot(`walk-lock-row-${code === "disabled" ? "failed" : code}.png`, { fullPage: false });
    });
  }

  test("snapshot: walk lock screen row, on", async ({ page }) => {
    await openWalkPage(page);
    await row(page).getByRole("button", { name: "Turn on" }).click();
    await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
    await expect(row(page).getByRole("button", { name: "Turn off" })).toBeVisible();
    await row(page).scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("walk-lock-row-on.png", { fullPage: false });
  });
});
