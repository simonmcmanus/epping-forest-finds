// @ts-check
// Nearby trees on the iPhone lock screen (spec/spec-native.md "Nearby trees on the lock screen"), as the client sees it: the
// sheet that asks, the switch in Settings and the list of trees, places and walks handed to the phone. window.__FORCE_NATIVE_SHIM__ stands in for the
// iOS shell and its ForestWalkActivity plugin; the card itself is the Swift half, on the spec's manual device checklist.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, mockEventsApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, holdBootReadsOpen } = require("./helpers");

const HERE = { latitude: 51.665, longitude: 0.045 };
const STORE_KEY = "ff-nearby-lockscreen-v1";
const FILTER_KEY = "forest-finds-filter-state-v1";

// The native side, faked: it remembers what it was given. It lives in sessionStorage so a reload is a relaunch.
async function runInApp(page, { platform }) {
  await page.addInitScript(([platform, here]) => {
    const read = () => JSON.parse(sessionStorage.getItem("fake-nearby") || "null") || { calls: [], nearby: { active: false, running: false }, walk: { active: false, running: false, checkIns: [] } };
    const write = (value) => sessionStorage.setItem("fake-nearby", JSON.stringify(value));
    const listeners = {};
    const log = (name, args, change) => { const value = read(); value.calls.push({ name, ...(args || {}) }); if (change) change(value); write(value); };
    window.__lock = {
      calls: (name) => read().calls.filter((call) => !name || call.name === name),
      nearby: (changes) => { const value = read(); Object.assign(value.nearby, changes); write(value); },
      refuse: (code) => sessionStorage.setItem("fake-nearby-refuse", code),
      refuseDestination: (code) => (code ? sessionStorage.setItem("fake-destination-refuse", code) : sessionStorage.removeItem("fake-destination-refuse")),
      // Checks the card's own Verify button made, as the phone holds them until the app has read them.
      verified: (records) => sessionStorage.setItem("fake-nearby-verified", JSON.stringify(records)),
      open: (url) => (listeners.appUrlOpen || []).forEach((handler) => handler({ url })),
      // Android's Stop button acts in the phone itself: it remembers, and tells an app that is running.
      pressStop: ({ tellApp = false } = {}) => {
        const value = read();
        value.nearby = { active: false, running: false, stopped: true };
        write(value);
        if (tellApp) (listeners.nearbyStopped || []).forEach((handler) => handler({}));
      },
    };
    const fix = { timestamp: Date.now(), coords: { ...here, accuracy: 8 } };
    window.__FORCE_NATIVE_SHIM__ = {
      platform,
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: "granted" }),
          getCurrentPosition: async () => fix,
          watchPosition: (options, callback) => { setTimeout(() => callback(fix), 0); return "w1"; },
          clearWatch: async () => {},
        },
        App: { addListener: (event, handler) => { (listeners[event] = listeners[event] || []).push(handler); }, getInfo: async () => ({ version: "1.0.0", build: "1" }) },
        ForestWalkActivity: {
          isSupported: async () => ({ supported: true }),
          addListener: (event, handler) => { (listeners[event] = listeners[event] || []).push(handler); },
          start: async (options) => log("start", options, (value) => { value.nearby = { ...value.nearby, active: false, running: false }; value.walk = { active: true, running: true, session: options.session, walkId: options.snapshot.walkId, checkIns: [] }; }),
          update: async (options) => log("update", options),
          stop: async () => log("stop", null, (value) => { value.walk = { active: false, running: false, checkIns: [] }; }),
          getState: async () => read().walk,
          startNearby: async (options) => {
            const refused = sessionStorage.getItem("fake-nearby-refuse");
            if (refused) {
              log("startNearby", options);
              throw Object.assign(new Error(refused), { code: refused });
            }
            log("startNearby", options, (value) => { value.nearby = { active: true, running: true, session: options.session }; });
          },
          updateNearby: async (options) => log("updateNearby", options),
          stopNearby: async () => log("stopNearby", null, (value) => { value.nearby = { ...value.nearby, active: false, running: false }; }),
          openSettings: async () => log("openSettings"),
          shareNearby: async (options) => log("shareNearby", options),
          setDestination: async (options) => {
            log("setDestination", options);
            const refused = sessionStorage.getItem("fake-destination-refuse");
            if (refused) throw Object.assign(new Error(refused), { code: refused });
          },
          clearDestination: async () => log("clearDestination"),
          getNearbyState: async () => read().nearby,
          getNearbyVerified: async () => ({ records: JSON.parse(sessionStorage.getItem("fake-nearby-verified") || "[]") }),
          ackNearbyVerified: async ({ ids }) => {
            log("ackNearbyVerified", { ids });
            const records = JSON.parse(sessionStorage.getItem("fake-nearby-verified") || "[]");
            sessionStorage.setItem("fake-nearby-verified", JSON.stringify(records.filter((record) => !ids.includes(record.id))));
          },
        },
      },
    };
  }, [platform, HERE]);
}

async function openNearby(page, { shim = true, platform = "ios", community = true, filters = null, local = null, badgeCards = false, cows = null, answered = null, path = "/nearby" } = {}) {
  // The helpers otherwise treat every badge as already celebrated, which would keep the card shut.
  if (badgeCards) await page.addInitScript(() => { window.__ffBadgeMomentOn = true; });
  await skipOnboarding(page);
  await mockCowApi(page);
  // Routes added later win: these positions instead of the usual ones.
  if (cows) await page.route("**/api/cows**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(cows) }));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community }) }));
  if (shim) await runInApp(page, { platform });
  await page.addInitScript(([filterKey, filters, local, answered]) => {
    // Lock screen questions answered on an earlier visit.
    for (const [key, value] of Object.entries(answered || {})) if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
    if (filters) localStorage.setItem(filterKey, JSON.stringify({ filters, expandedGroups: [], version: 2 }));
    if (local) localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
  }, [FILTER_KEY, filters, local, answered]);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => state.dataLoaded && hasRealLocation() && state.trees.length > 0);
}

const sheet = (page) => page.getByRole("dialog", { name: "Show what is near you on your lock screen?" });
const row = (page) => page.locator(".nearby-lock-setting");
const toggle = (page) => page.getByRole("checkbox", { name: /^Nearby on your lock screen/ });
const openSettings = async (page) => {
  await page.locator("#settingsToggle").click();
  await expect(page.locator("#inspectorTitle")).toHaveText("Settings");
  await waitForUiToSettle(page);
};
const calls = (page, name) => page.evaluate((n) => window.__lock.calls(n), name);
const lastList = async (page) => (await calls(page)).filter((call) => call.list).at(-1).list;
const accept = async (page) => {
  await sheet(page).getByRole("button", { name: "Show on lock screen" }).click();
  await expect(sheet(page)).toBeHidden();
  await expect.poll(async () => (await calls(page, "startNearby")).length).toBe(1);
};

test.describe("nearby trees on the iPhone lock screen", () => {
  test("asks once on Nearby; saying yes hands over the nearest trees and the row turns them off and on", async ({ page }) => {
    await openNearby(page);
    await expect(sheet(page)).toContainText("See the closest things that match your filters, and get asked to verify a tree when you are within 10 m.");
    await expect(sheet(page)).toContainText("Location stays on for up to 3 hours. The card sends it only when you verify a tree.");
    await expect(sheet(page)).not.toContainText("home screen widget");
    await accept(page);
    const [{ list }] = await calls(page, "startNearby");
    expect(list).toMatchObject({ v: 2, coins: true });
    expect(list.withinMetres).toBeGreaterThan(0);
    expect(list.trees).toHaveLength(300);
    // `adventure` marks the one tree that pays the first-adventure reward.
    expect(Object.keys(list.trees[0]).filter((field) => !["adventure", "unsure"].includes(field)).sort()).toEqual(["coins", "key", "lat", "lon", "name", "story", "tag", "target"]);
    const metres = await page.evaluate(([trees, here]) => trees.map((tree) => distanceMetres(here.latitude, here.longitude, tree.lat, tree.lon)), [list.trees, HERE]);
    expect(metres).toEqual([...metres].sort((a, b) => a - b));
    // Tree data only: nothing kept on the phone says where the person is.
    expect(Object.keys(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORE_KEY)).sort()).toEqual(["choice", "since"]);

    // Nearby carries no row for it: the switch is in Settings.
    await expect(page.locator("#inspectorBody")).not.toContainText("Nearby on your lock screen");
    await openSettings(page);
    await expect(row(page)).toContainText("Location stays on for up to 3 hours");
    await expect(toggle(page)).toBeChecked();
    await toggle(page).click();
    await expect(toggle(page)).not.toBeChecked();
    await expect.poll(async () => (await calls(page, "stopNearby")).length).toBe(1);
    await toggle(page).click();
    await expect(toggle(page)).toBeChecked();
    await expect(sheet(page)).toBeHidden();
    await expect.poll(async () => (await calls(page, "startNearby")).length).toBe(2);
  });

  test("each tree handed over carries the story to show when standing at it", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const { trees } = await lastList(page);
    const stories = trees.map((tree) => tree.story).filter(Boolean);
    expect(stories.length).toBeGreaterThan(0);
    expect(stories.some((story) => / m round\./.test(story))).toBe(true);
    for (const story of stories) expect(story.length).toBeLessThanOrEqual(140);
    // The tree's own register entry, not a neighbour's.
    const told = trees.find((tree) => / m round\./.test(tree.story || ""));
    const girth = await page.evaluate((key) => findTreeByHashKey(key).girthMetres, told.key);
    expect(told.story).toContain(`${Math.round(girth * 10) / 10} m round`);
  });

  test("Not now is remembered and the Settings switch can still turn it on", async ({ page }) => {
    await openNearby(page);
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    expect(await calls(page, "startNearby")).toEqual([]);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded && hasRealLocation());
    await expect(sheet(page)).toHaveCount(0);
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    await toggle(page).click();
    await expect.poll(async () => (await calls(page, "startNearby")).length).toBe(1);
  });

  test("trees already verified here are left out, and without the beta there are no coins", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const [first, second] = (await lastList(page)).trees;
    await page.evaluate((key) => {
      communityWriteLocal({ [`tree:${findTreeByHashKey(key).recordNumber}`]: { status: "VERIFIED" } });
      selectOverview();
    }, first.key);
    await expect.poll(async () => (await lastList(page)).trees[0].key).toBe(second.key);
    // "Pin a bit off" is a verify too: that tree is not offered again either.
    await page.evaluate((key) => {
      communityWriteLocal({ ...communityReadLocal(), [`tree:${findTreeByHashKey(key).recordNumber}`]: { status: "VERIFIED_OFFSET" } });
      selectOverview();
    }, second.key);
    await expect.poll(async () => (await lastList(page)).trees.map((tree) => tree.key)).not.toContain(second.key);

    const context = await page.context().browser().newContext({ serviceWorkers: "block" });
    const outside = await context.newPage();
    await openNearby(outside, { community: false });
    await accept(outside);
    const uncoined = await lastList(outside);
    expect(uncoined.coins).toBe(false);
    expect(uncoined.trees.filter((tree) => "coins" in tree)).toEqual([]);
    await context.close();
  });

  test("a change of filters reaches the card, and filtering trees off empties it", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await page.evaluate(() => setOverviewFilters(["pubs"]));
    await expect.poll(async () => (await lastList(page)).trees).toEqual([]);
  });

  test("with only trains on it still asks, and hands over the nearest stations and walks", async ({ page }) => {
    await openNearby(page, { filters: ["underground", "national_rail"] });
    await page.waitForFunction(() => loadedWalks());
    await accept(page);
    const list = await lastList(page);
    expect(list.trees).toEqual([]);
    expect(new Set(list.places.map((place) => place.kind))).toEqual(new Set(["underground", "national_rail"]));
    for (const place of list.places) {
      expect(Object.keys(place).sort()).toEqual(["icon", "kind", "lat", "lon", "name", "path", "station"]);
      expect(place.name).toMatch(/station$/i);
      expect(["underground", "national-rail"]).toContain(place.icon);
    }
    const metres = await page.evaluate(([places, here]) => places.map((place) => distanceMetres(here.latitude, here.longitude, place.lat, place.lon)), [list.places, HERE]);
    expect(metres).toEqual([...metres].sort((a, b) => a - b));
    expect(Math.max(...metres)).toBeLessThanOrEqual(5000);
    // The walk row is offered whatever the filters say.
    expect(list.walks.length).toBeGreaterThan(0);
    expect(list.walks.length).toBeLessThanOrEqual(10);
    expect(Object.keys(list.walks[0]).sort()).toEqual(["lat", "lon", "name", "path"]);
  });

  test("every place filter that is on is listed, a few of each, and a changed filter sends a new list", async ({ page }) => {
    await mockEventsApi(page, [{ id: "e2e-fair", name: "Forest Fair", lat: HERE.latitude + 0.002, lon: HERE.longitude,
      startsAt: new Date(Date.now() - 3600e3).toISOString(), endsAt: new Date(Date.now() + 3600e3).toISOString() }]);
    await openNearby(page, { filters: ["trees", "pubs", "plaques", "ponds_streams", "cows", "events"] });
    await accept(page);
    const list = await lastList(page);
    expect(list.trees.length).toBeGreaterThan(0);
    const kinds = list.places.map((place) => place.kind);
    // Cows are where the app last fetched them.
    expect(new Set(kinds)).toEqual(new Set(["pubs", "plaques", "ponds_streams", "cows", "events"]));
    expect(list.places.find((place) => place.kind === "events").name).toBe("Forest Fair");
    for (const kind of new Set(kinds)) expect(kinds.filter((k) => k === kind).length).toBeLessThanOrEqual(15);
    await page.evaluate(() => { setOverviewFilters(["cafes"]); });
    await expect.poll(async () => (await lastList(page)).places.map((place) => place.kind)[0]).toBe("cafes");
    expect((await lastList(page)).trees).toEqual([]);
  });

  test("with only cows on it asks, and hands over the fetched cows", async ({ page }) => {
    await openNearby(page, { filters: ["cows"] });
    await page.waitForFunction(() => state.cows.length > 0);
    await accept(page);
    await expect.poll(async () => (await lastList(page)).places?.[0]?.kind).toBe("cows");
    const list = await lastList(page);
    expect(list).not.toHaveProperty("empty");
    await page.evaluate((path) => window.__lock.open(`eppingforestfinds://open${path}`), list.places[0].path);
    await expect(page).toHaveURL(/#cow=/);
  });

  test("with no cow near, the card is given what to say instead", async ({ page }) => {
    // The only cow is over 6 km away, further than the card lists.
    await openNearby(page, { filters: ["cows"], cows: { collars: [{ serialNo: "FAR-1", type: "cattle", position: { coordinates: [HERE.longitude, HERE.latitude + 0.06] } }], pastures: [] } });
    await page.waitForFunction(() => state.cows.length > 0);
    await accept(page);
    const list = await lastList(page);
    expect(list.places).toEqual([]);
    expect(list.empty.icons).toEqual(["cow"]);
    expect(list.empty.text).toMatch(/^No cows within \d+ min$/);
  });

  test("without the walks beta the card is given no walks", async ({ page }) => {
    await openNearby(page, { community: false });
    await accept(page);
    expect((await lastList(page)).walks).toEqual([]);
  });

  for (const [what, filter, hash] of [["station", "underground", "place"], ["pond", "ponds_streams", "water"]]) {
    test(`tapping a card showing a ${what} opens the app at it`, async ({ page }) => {
      await openNearby(page, { filters: [filter] });
      await accept(page);
      const [place] = (await lastList(page)).places;
      await page.evaluate((path) => window.__lock.open(`eppingforestfinds://open${path}`), place.path);
      await expect(page).toHaveURL(new RegExp(`#${hash}=`));
      await expect(page.locator("#inspectorBody")).toContainText(place.name.replace(/ station$/, ""));
    });
  }

  test("a walk opened by its link is not covered by the question while the walk is still loading", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walks*.json*", async (route) => { await held; await route.fallback(); });
    // The loader gives up on walks after 4s; a slow boot must not spend that while they are held here.
    await holdBootReadsOpen(page);
    await openNearby(page, { path: "/walks/save-the-forest" });
    // Everything else the question waits for is in place; only the walk itself is still on its way.
    await page.waitForFunction(() => nearbyLockAvailable());
    await waitForUiToSettle(page);
    await expect(sheet(page)).toBeHidden();
    release();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await expect(sheet(page)).toBeHidden();
    // Still unanswered, so it is asked once Nearby is the reader's screen.
    await page.locator("#nearbyToggle").click();
    await expect(sheet(page)).toBeVisible();
  });

  test("the question waits while a new badge card is open", async ({ page }) => {
    // Held back until the badge card is up.
    await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ choice: "off" })), STORE_KEY);
    await openNearby(page, { badgeCards: true });
    await page.evaluate((key) => {
      localStorage.removeItem(key);
      badgeMomentState.queue = [{ kind: "badge", id: "first-check", points: 1 }];
      badgeMomentOpenNext(null);
    }, STORE_KEY);
    await expect(page.locator("#badgeMomentOverlay")).toBeVisible();
    await page.evaluate(() => selectOverview());
    await waitForUiToSettle(page);
    await expect(sheet(page)).toHaveCount(0);
    await page.locator("#badgeMomentKeep").click();
    await page.evaluate(() => selectOverview());
    await expect(sheet(page)).toBeVisible();
  });

  test("the Settings switch keeps keyboard focus, and says why it did not turn on", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await openSettings(page);
    await toggle(page).focus();
    await page.keyboard.press("Space");
    await expect(toggle(page)).not.toBeChecked();
    await expect(toggle(page)).toBeFocused();
    await page.evaluate(() => window.__lock.refuse("denied"));
    await page.keyboard.press("Space");
    await expect(row(page)).toContainText("Location is turned off");
    await expect(toggle(page)).not.toBeChecked();
    await expect(toggle(page)).toBeFocused();
  });

  test("Stop on the card switches it off and shows Nearby", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await openSettings(page);
    await page.evaluate(() => window.__lock.open("eppingforestfinds://end-nearby"));
    await expect(page).toHaveURL(/\/nearby$/);
    await expect.poll(async () => (await calls(page, "stopNearby")).length).toBe(1);
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    // Still off after a relaunch.
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded && routerBooting === false);
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    expect((await calls(page, "startNearby")).length).toBe(1);
  });

  const followWalkThenEndIt = async (page) => {
    await page.waitForFunction(() => loadedWalks());
    await page.evaluate(() => openWalk("save-the-forest"));
    await page.locator(".walk-lock-row").getByRole("button", { name: "Turn on" }).click();
    await page.getByRole("button", { name: "Show on lock screen" }).click();
    await expect.poll(async () => (await calls(page, "start")).length).toBe(1);
    await page.evaluate(() => window.__lock.open("eppingforestfinds://end-walk/save-the-forest"));
    await expect(page).toHaveURL(/\/nearby$/);
    await expect.poll(async () => (await calls(page, "stop")).length).toBeGreaterThan(0);
  };

  test("after Android's Stop button, ending a walk does not bring the card or location back", async ({ page }) => {
    await openNearby(page, { platform: "android" });
    await accept(page);
    // Pressed with the app behind the notification shade: it hears nothing.
    await page.evaluate(() => window.__lock.pressStop());
    await followWalkThenEndIt(page);
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    expect((await calls(page, "startNearby")).length).toBe(1);
  });

  test("Android's Stop button pressed while the app was closed has the switch off when it opens", async ({ page }) => {
    await openNearby(page, { platform: "android" });
    await accept(page);
    await page.evaluate(() => window.__lock.pressStop());
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded && routerBooting === false);
    await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).choice, STORE_KEY)).toBe("off");
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    expect((await calls(page, "startNearby")).length).toBe(1);
  });

  test("Android's Stop button turns the switch off in an open Settings", async ({ page }) => {
    await openNearby(page, { platform: "android" });
    await accept(page);
    await openSettings(page);
    await page.evaluate(() => window.__lock.pressStop({ tellApp: true }));
    await expect(toggle(page)).not.toBeChecked();
  });

  test("a lock screen that could not start offers iPhone Settings, until it is turned on", async ({ page }) => {
    await openNearby(page);
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await openSettings(page);
    const settings = page.locator("[data-lock-settings]");
    await expect(settings).toHaveCount(1);
    await expect(settings).toBeHidden();
    await page.evaluate(() => window.__lock.refuse("precise"));
    await toggle(page).click();
    await expect(row(page)).toContainText(PROBLEMS.precise);
    await expect(settings).toHaveText("Open iPhone Settings");
    await settings.click();
    await expect.poll(async () => (await calls(page, "openSettings")).length).toBe(1);
    await page.evaluate(() => sessionStorage.removeItem("fake-nearby-refuse"));
    await toggle(page).click();
    await expect(toggle(page)).toBeChecked();
    await expect(settings).toBeHidden();
  });

  test("with Precise Location off the switch goes off and says what to turn on", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await openSettings(page);
    await toggle(page).click();
    await page.evaluate(() => window.__lock.refuse("precise"));
    await toggle(page).click();
    await expect(row(page)).toContainText("Precise Location is off for Epping Forest Finds.");
    await expect(toggle(page)).not.toBeChecked();
  });

  test("the switch goes off in an open Settings when the session ends behind its back", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await openSettings(page);
    await toggle(page).focus();
    await page.evaluate(() => { window.__lock.nearby({ active: false, running: false }); document.dispatchEvent(new Event("visibilitychange")); });
    await expect(toggle(page)).not.toBeChecked();
    await expect(toggle(page)).toBeFocused();
  });

  test("starting a walk on the lock screen replaces it", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await page.waitForFunction(() => loadedWalks());
    await page.evaluate(() => openWalk("save-the-forest"));
    await page.locator(".walk-lock-row").getByRole("button", { name: "Turn on" }).click();
    await page.getByRole("button", { name: "Show on lock screen" }).click();
    await expect.poll(async () => (await calls(page, "start")).length).toBe(1);
    expect((await calls(page, "stopNearby")).length).toBe(1);
    // While the walk has the lock screen there is nothing to switch.
    await openSettings(page);
    await expect(row(page)).toHaveCount(0);
  });

  test("after the app is closed and reopened the card carries on for the same three hours", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await page.evaluate(() => window.__lock.nearby({ running: false }));
    await page.reload();
    await expect.poll(async () => (await calls(page, "startNearby")).length).toBe(2);
    const starts = await calls(page, "startNearby");
    expect(starts[1].session).toBe(starts[0].session);
  });

  for (const [reason, end] of [
    ["the card was swiped away", (page) => page.evaluate(() => window.__lock.nearby({ active: false, running: false }))],
    ["three hours are up", (page) => page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ choice: "on", since: Date.now() - 3 * 60 * 60 * 1000 - 1 })), STORE_KEY)],
  ]) {
    test(`when ${reason} the Settings switch is off`, async ({ page }) => {
      await openNearby(page);
      await accept(page);
      await end(page);
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await openSettings(page);
      await expect(toggle(page)).not.toBeChecked();
    });
  }

  // What the phone holds after the card's own Verify button was used on a tree the app listed.
  const cardCheck = (page, tree, confirmed, extra = {}) => page.evaluate(([tree, confirmed, extra]) => {
    const record = { id: "cardcheck00000000000001a", key: tree.key, target: tree.target, deviceId: communityDeviceId(), lat: tree.lat, lon: tree.lon, ts: Date.now(), confirmed, ...(confirmed ? { serverTs: Date.now() } : {}), ...extra };
    window.__lock.verified([record]);
    return record;
  }, [tree, confirmed, extra]);
  const reportsSent = (page) => {
    const sent = [];
    page.on("request", (request) => { if (request.url().includes("/api/community/report")) sent.push(request.postDataJSON()); });
    return sent;
  };

  test("a tree verified from the lock screen card shows as verified in the app, with its coin, and is not sent again", async ({ page }) => {
    const sent = reportsSent(page);
    await openNearby(page);
    await accept(page);
    const list = await lastList(page);
    expect(list.verify.url).toMatch(/^https:\/\/.+\/api\/community\/report$/);
    expect(list.verify.deviceId).toBe(await page.evaluate(() => communityDeviceId()));
    const [tree] = list.trees;
    const record = await cardCheck(page, tree, true);
    const points = () => page.evaluate(() => communityDisplayScore(communityReadScore(), communityReadLocal(), new Set()).points);
    const before = await points();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(async () => (await calls(page, "ackNearbyVerified")).map((call) => call.ids)).toEqual([[record.id]]);
    expect(await points()).toBe(before + 1);
    await expect.poll(async () => (await lastList(page)).trees.map((t) => t.key)).not.toContain(tree.key);
    await page.evaluate((key) => window.__lock.open(`eppingforestfinds://tree/${key}`), tree.key);
    await expect(page.locator("#inspectorBody .community-check")).toContainText("Verified");
    expect(sent).toEqual([]);
  });

  test("a tree verified from the card while the app was closed is verified when it opens", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    await cardCheck(page, tree, true);
    await page.reload();
    await expect.poll(async () => (await calls(page, "ackNearbyVerified")).length).toBe(1);
    expect(await page.evaluate((target) => communityReadLocal()[target].status, tree.target)).toBe("VERIFIED");
  });

  test("a check the card could not confirm is not shown as verified, and verifying in the app sends the same report", async ({ page }) => {
    const sent = reportsSent(page);
    await page.route("**/api/community/report", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, ts: Date.now() }) }));
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    const record = await cardCheck(page, tree, false);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await waitForUiToSettle(page);
    expect(await page.evaluate((target) => communityReadLocal()[target], tree.target)).toBeUndefined();
    await page.evaluate((tree) => communitySubmitReport({ target: tree.target, status: "VERIFIED", targetLat: tree.lat, targetLon: tree.lon }), tree);
    await expect.poll(() => sent.map((report) => report.id)).toEqual([record.id]);
    // The app has used the id, so the phone need not keep the check.
    await expect.poll(async () => (await calls(page, "ackNearbyVerified")).map((call) => call.ids)).toEqual([[record.id]]);
  });

  const submit = (page, tree, status) => page.evaluate(([tree, status]) => communitySubmitReport({ target: tree.target, status, targetLat: tree.lat, targetLon: tree.lon }), [tree, status]);
  const takeCardChecks = async (page) => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await waitForUiToSettle(page);
  };
  const acceptReports = (page) => page.route("**/api/community/report", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, ts: Date.now() }) }));

  test("after an unconfirmed card check and a problem report, verifying the tree again is a new report", async ({ page }) => {
    const sent = reportsSent(page);
    await acceptReports(page);
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    const record = await cardCheck(page, tree, false, { ts: Date.now() - 60000 });
    await takeCardChecks(page);
    await submit(page, tree, "NOT_HERE");
    await submit(page, tree, "VERIFIED");
    await expect.poll(() => sent.map((report) => report.status)).toEqual(["NOT_HERE", "VERIFIED"]);
    expect(sent.map((report) => report.id)).not.toContain(record.id);
  });

  test("a second verify in the app does not reuse the card's report id", async ({ page }) => {
    const sent = reportsSent(page);
    await acceptReports(page);
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    const record = await cardCheck(page, tree, false);
    await takeCardChecks(page);
    await submit(page, tree, "VERIFIED");
    await takeCardChecks(page);
    await submit(page, tree, "VERIFIED");
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[0].id).toBe(record.id);
    expect(sent[1].id).not.toBe(record.id);
  });

  test("an unconfirmed card check more than a day old is not sent again under its id", async ({ page }) => {
    const sent = reportsSent(page);
    await acceptReports(page);
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    const record = await cardCheck(page, tree, false, { ts: Date.now() - 25 * 60 * 60 * 1000 });
    await takeCardChecks(page);
    await submit(page, tree, "VERIFIED");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].id).not.toBe(record.id);
  });

  test("a card check the server holds but has not listed for this device is sent again by the app, without a position", async ({ page }) => {
    const sent = reportsSent(page);
    await acceptReports(page);
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    const record = await cardCheck(page, tree, true, { unlisted: true });
    await takeCardChecks(page);
    await expect.poll(() => sent.map((report) => report.id)).toEqual([record.id]);
    expect(sent[0]).toMatchObject({ deviceId: record.deviceId, kind: "tree", target: tree.target, status: "VERIFIED", targetLat: tree.lat, targetLon: tree.lon });
    expect(sent[0]).not.toHaveProperty("lat");
    expect(await page.evaluate((target) => communityReadLocal()[target].status, tree.target)).toBe("VERIFIED");
    await expect.poll(async () => (await calls(page, "ackNearbyVerified")).map((call) => call.ids)).toEqual([[record.id]]);
  });

  test("without the community beta the card is given nothing to send a check with", async ({ page }) => {
    await openNearby(page, { community: false });
    await accept(page);
    expect(await lastList(page)).not.toHaveProperty("verify");
  });

  test("tapping the card opens the app at that tree", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const [tree] = (await lastList(page)).trees;
    await page.evaluate((key) => window.__lock.open(`eppingforestfinds://tree/${key}`), tree.key);
    await expect(page).toHaveURL(new RegExp(`#tree=${tree.key}$`));
    await expect(page.locator("#inspectorBody")).toContainText(tree.tag);
  });

  test("the website shows none of it", async ({ page }) => {
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation(HERE);
    await openNearby(page, { shim: false });
    await page.evaluate(() => selectOverview());
    await waitForUiToSettle(page);
    await expect(sheet(page)).toHaveCount(0);
    await openSettings(page);
    await expect(row(page)).toHaveCount(0);
  });

  test("the Android app asks about showing what is near on the lock screen", async ({ page }) => {
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation(HERE);
    await openNearby(page, { platform: "android" });
    await waitForUiToSettle(page);
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page)).toContainText("Location stays on for up to 3 hours. The card doesn't send it. If you use the home screen widget, it keeps your last position.");
  });
});

// A place picked for navigation (spec-native.md "A picked place on the lock screen").
const destinationSheet = (page) => page.getByRole("dialog", { name: "Show the way on your lock screen?" });
const nearestTreeKey = (page) => page.evaluate((here) => {
  const tree = state.trees.filter((item) => treeIsTagged(item))
    .sort((a, b) => distanceMetres(here.latitude, here.longitude, a.latitude, a.longitude) - distanceMetres(here.latitude, here.longitude, b.latitude, b.longitude))[0];
  return treeHashKey(tree);
}, HERE);
const pickTree = async (page) => {
  const key = await nearestTreeKey(page);
  await page.evaluate((k) => { window.location.hash = `tree=${k}`; }, key);
  await expect.poll(() => page.evaluate(() => state.selected && state.selected.type)).toBe("tree");
  return key;
};
// The app opened again on a link to a tree, the Nearby question still unanswered: it is never asked over a picked place.
const openOnTree = async (page) => {
  const key = await nearestTreeKey(page);
  await page.evaluate((k) => history.replaceState(null, "", `/nearby#tree=${k}`), key);
  await page.reload();
  await page.waitForFunction(() => routerBooting === false && state.selected?.type === "tree");
  return key;
};
const lastDestination = async (page) => (await calls(page, "setDestination")).at(-1)?.destination;

test.describe("a picked place on the iPhone lock screen", () => {
  test("with the nearby card on, the picked tree takes the card over; Stop leaves it and the card drops back", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const key = await pickTree(page);
    await expect.poll(async () => (await lastDestination(page))?.path).toBe(`/nearby#tree=${key}`);
    await expect(destinationSheet(page)).toHaveCount(0);
    const [{ destination, list }] = await calls(page, "setDestination");
    // A tagged tree can be verified from the card; it has the app's own tree picture.
    expect(destination.tree).toMatchObject({ key, coins: expect.any(Number), target: expect.stringMatching(/^tree:/) });
    expect(destination.since).toBeGreaterThan(0);
    expect(destination.icon).toBeUndefined();
    expect(Object.keys(destination).sort()).toEqual(["lat", "lon", "name", "path", "since", "tree"]);
    expect(list.trees.length).toBeGreaterThan(0);

    const cleared = (await calls(page, "clearDestination")).length;
    await page.evaluate(() => window.__lock.open("eppingforestfinds://end-destination"));
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 1);
    expect(await calls(page, "stopNearby")).toEqual([]);
  });

  test("Settings opened on the way keeps the place on the lock screen, where Stop and going to Nearby still end it", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    const key = await pickTree(page);
    await expect.poll(async () => (await lastDestination(page))?.path).toBe(`/nearby#tree=${key}`);
    const { since } = await lastDestination(page);
    const cleared = (await calls(page, "clearDestination")).length;
    const sent = (await calls(page, "setDestination")).length;

    await openSettings(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
    await openSettings(page);
    expect((await calls(page, "clearDestination")).length).toBe(cleared);
    expect((await calls(page, "setDestination")).length).toBe(sent);

    await page.evaluate(() => window.__lock.open("eppingforestfinds://end-destination"));
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 1);

    await pickTree(page);
    await expect.poll(async () => (await calls(page, "setDestination")).length).toBe(sent + 1);
    expect((await lastDestination(page)).since).toBeGreaterThan(since);
    await openSettings(page);
    await page.getByRole("link", { name: "Explore" }).click();
    await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 2);
  });

  test("someone never asked is asked when they open a place, and yes shows it", async ({ page }) => {
    await openNearby(page);
    const key = await openOnTree(page);
    await expect(destinationSheet(page)).toContainText("See how far it is to the place you picked, and what is near you, while your phone is locked. After you leave the place it shows what is near you; turn this off in Settings.");
    await expect(destinationSheet(page)).toContainText("Location stays on for up to 3 hours. The card sends it only when you verify a tree.");
    expect(await calls(page, "setDestination")).toEqual([]);
    await destinationSheet(page).getByRole("button", { name: "Show on lock screen" }).click();
    await expect.poll(async () => (await lastDestination(page))?.path).toBe(`/nearby#tree=${key}`);
    expect((await calls(page, "startNearby")).length).toBe(1);
  });

  test("the Android app's question about a place says its card doesn't send the location", async ({ page }) => {
    await openNearby(page, { platform: "android" });
    await openOnTree(page);
    await expect(destinationSheet(page)).toContainText("Location stays on for up to 3 hours. The card doesn't send it. If you use the home screen widget, it keeps your last position.");
    await expect(destinationSheet(page)).not.toContainText("sends it");
  });

  test("a no is respected: nothing is shown and it is not asked again", async ({ page }) => {
    await openNearby(page);
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await pickTree(page);
    await waitForUiToSettle(page);
    await expect(destinationSheet(page)).toHaveCount(0);
    expect(await calls(page, "setDestination")).toEqual([]);
  });
});

// Answers given on an earlier visit, as the app stores them.
const WALK_YES = { "ff-walk-lockscreen-v1": { choice: "on", following: null } };

test.describe("what a picked place may do on the iPhone lock screen", () => {
  test("turning Nearby off wins over a yes to walks: a picked place is not shown", async ({ page }) => {
    await openNearby(page, { answered: { ...WALK_YES, [STORE_KEY]: { choice: "off" } } });
    await pickTree(page);
    await waitForUiToSettle(page);
    await expect(destinationSheet(page)).toHaveCount(0);
    expect(await calls(page, "setDestination")).toEqual([]);
  });

  test("after a yes to walks only, Settings has the switch on, and turning it off takes the picked place away", async ({ page }) => {
    await openNearby(page, { answered: WALK_YES });
    // Not asked about Nearby yet on this path: the app opens straight at the tree.
    const key = await openOnTree(page);
    await expect.poll(async () => (await lastDestination(page))?.path).toBe(`/nearby#tree=${key}`);
    const cleared = (await calls(page, "clearDestination")).length;
    await openSettings(page);
    await expect(row(page)).toContainText("Also shows the way to a place you pick. Location stays on for up to 3 hours");
    await expect(toggle(page)).toBeChecked();
    await toggle(page).click();
    await expect(toggle(page)).not.toBeChecked();
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(cleared + 1);
  });

  test("a picked place the phone refuses is said in Settings, and sent again once it can be", async ({ page }) => {
    await openNearby(page, { answered: WALK_YES });
    await openOnTree(page);
    await page.evaluate(() => window.__lock.refuseDestination("disabled"));
    await page.reload();
    await page.waitForFunction(() => routerBooting === false && state.selected?.type === "tree");
    // Still picked, so it is tried again.
    const tries = (await calls(page, "setDestination")).length;
    await expect.poll(async () => (await calls(page, "setDestination")).length, { timeout: 15_000 }).toBeGreaterThan(tries);
    await openSettings(page);
    await expect(row(page)).toContainText("Check that Live Activities are on");
    await expect(toggle(page)).not.toBeChecked();
    await page.evaluate(() => window.__lock.refuseDestination(""));
    const refused = (await calls(page, "setDestination")).length;
    // Settings closed again, back on the tree.
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.selected?.type)).toBe("tree");
    await expect.poll(async () => (await calls(page, "setDestination")).length).toBeGreaterThan(refused);
    await openSettings(page);
    await expect(row(page)).not.toContainText("Check that Live Activities are on");
    await expect(toggle(page)).toBeChecked();
  });

  test("an app reloaded with nothing picked tells the phone so, once", async ({ page }) => {
    await openNearby(page, { answered: { [STORE_KEY]: { choice: "off" } } });
    await expect.poll(async () => (await calls(page, "clearDestination")).length).toBe(1);
    await page.evaluate(() => selectOverview());
    await waitForUiToSettle(page);
    expect((await calls(page, "clearDestination")).length).toBe(1);
  });
});

const PROBLEMS = {
  denied: "Location is turned off for Epping Forest Finds. Turn it on in your phone's Settings.",
  precise: "Precise Location is off for Epping Forest Finds. Turn it on in your phone's Settings.",
  disabled: "Couldn't start. Check that Live Activities are on for Epping Forest Finds in your phone's Settings.",
};

test.describe("lock-screen nearby trees snapshots", () => {
  const shoot = async (page, name) => {
    await waitForUiToSettle(page);
    if (await row(page).count()) await row(page).scrollIntoViewIfNeeded();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(name, { fullPage: false });
  };
  const notNow = async (page) => {
    await sheet(page).getByRole("button", { name: "Not now" }).click();
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
  };

  test("snapshot: nearby lock screen sheet", async ({ page }) => {
    await openNearby(page);
    await expect(sheet(page)).toBeVisible();
    await shoot(page, "nearby-lock-sheet.png");
  });

  test("snapshot: destination lock screen sheet", async ({ page }) => {
    await openNearby(page);
    await openOnTree(page);
    await expect(destinationSheet(page)).toBeVisible();
    await shoot(page, "destination-lock-sheet.png");
  });

  test("snapshot: nearby lock screen switch, off", async ({ page }) => {
    await openNearby(page);
    await notNow(page);
    await shoot(page, "nearby-lock-row-off.png");
  });

  test("snapshot: nearby lock screen switch, on", async ({ page }) => {
    await openNearby(page);
    await accept(page);
    await openSettings(page);
    await expect(toggle(page)).toBeChecked();
    await shoot(page, "nearby-lock-row-on.png");
  });

  for (const [code, name] of [["denied", "location off"], ["precise", "Precise Location off"], ["disabled", "could not start"]]) {
    test(`snapshot: nearby lock screen switch, ${name}`, async ({ page }) => {
      await openNearby(page);
      await notNow(page);
      await page.evaluate((c) => window.__lock.refuse(c), code);
      await toggle(page).click();
      await expect(row(page)).toContainText(PROBLEMS[code]);
      await expect(toggle(page)).not.toBeChecked();
      await shoot(page, `nearby-lock-row-${code === "disabled" ? "failed" : code}.png`);
    });
  }
});
