// @ts-check
// The iPhone app and the Apple Watch (spec/spec-native.md "Apple Watch"): a fake ForestWatch plugin stands in for the
// native bridge, so the real walk screen is what sends the Watch its walk and applies the Watch's check-ins.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const PROGRESS_KEY = "ff-walk-progress-v1";

async function openAsIPhoneApp(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => {
    window.__watchSent = [];
    window.__watchDestinations = [];
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        ForestWatch: {
          send: async ({ snapshot }) => { window.__watchSent.push(JSON.parse(snapshot)); },
          destination: async ({ destination }) => { window.__watchDestinations.push(destination && JSON.parse(destination)); },
          addListener: (event, callback) => { window.__watchCheckIn = callback; return { remove() {} }; },
          pending: async () => ({ checkIns: [] }),
          ack: async () => {},
        },
      },
    };
  });
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

const latest = (page) => page.evaluate(() => window.__watchSent.at(-1));
const reached = async (page) => (await latest(page)).items.filter((item) => item.kind === "stop" && item.reached).map((item) => item.stopIndex);

test("the walk open on the iPhone follows to the Watch, a Watch check-in ticks the stop, and Start again clears it", async ({ page }) => {
  await openAsIPhoneApp(page, "/walks/save-the-forest");
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
  await expect.poll(async () => (await latest(page))?.walkId).toBe("save-the-forest");
  expect(await reached(page)).toEqual([]);

  await page.evaluate(() => window.__watchCheckIn({ walkId: "save-the-forest", stopIndex: 0 }));
  await expect(page.locator("#inspectorBody .walk-stop-row.is-reached[data-walk-stop='0']")).toBeVisible();
  await expect.poll(() => reached(page)).toEqual([0]);

  // The Watch reaches the rest: the phone finishes the walk, as it does for "I'm here".
  await page.evaluate(() => [1, 2].forEach((stopIndex) => window.__watchCheckIn({ walkId: "save-the-forest", stopIndex })));
  await expect.poll(async () => (await latest(page)).completedAt).not.toBeNull();
  await expect.poll(() => reached(page)).toEqual([0, 1, 2]);

  // "Start again" is on the walk's own view.
  await page.evaluate(() => openWalk("save-the-forest"));
  await page.getByRole("button", { name: "Start again" }).click();
  await page.getByRole("button", { name: "Yes, start again" }).click();
  await expect.poll(() => reached(page)).toEqual([]);
});

test("a Watch check-in with the walk closed is saved and shown when the walk is opened", async ({ page }) => {
  await openAsIPhoneApp(page, "/nearby");
  await page.evaluate(() => window.__watchCheckIn({ walkId: "save-the-forest", stopIndex: 1 }));
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}")["save-the-forest"]?.reached, PROGRESS_KEY)).toEqual([1]);
  await page.evaluate(() => openWalk("save-the-forest"));
  await expect(page.locator("#inspectorBody .walk-stop-row.is-reached[data-walk-stop='1']")).toBeVisible();
});

test("a Watch check-in saved before the app was closed is shown once the walks load", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ff-watch-checkins-v1", JSON.stringify([{ walkId: "save-the-forest", stopIndex: 1, checkedAt: Date.now() }]));
  });
  await openAsIPhoneApp(page, "/nearby");
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}")["save-the-forest"]?.reached, PROGRESS_KEY)).toEqual([1]);
  await page.evaluate(() => openWalk("save-the-forest"));
  await expect(page.locator("#inspectorBody .walk-stop-row.is-reached[data-walk-stop='1']")).toBeVisible();
});

test("the Watch is told which of a walk's coins came from another device", async ({ page }) => {
  await openAsIPhoneApp(page, "/walks/save-the-forest");
  await expect.poll(async () => (await latest(page))?.coins.total).toBeGreaterThan(0);
  expect((await latest(page)).coins.brought).toBeUndefined();

  // A verify brought over by a sync, then the walk screen redrawn.
  await page.evaluate(() => {
    const cp = checkpointsFor("save-the-forest", walkCheckpointsData).find(checkpointEarnsCoin);
    communityWriteLocal({ [`tree:${cp.feature.recordNumber}`]: { id: "theirs", status: "VERIFIED", ts: 1, counted: true, remote: true } });
    openWalk("save-the-forest");
  });
  await expect.poll(async () => (await latest(page)).coins.earned).toBe(1);
  expect((await latest(page)).coins.brought).toBe(1);
});

test("a place picked on the iPhone becomes the Watch's destination until it is closed", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.6553, longitude: 0.0406, accuracy: 8 });
  await openAsIPhoneApp(page, "/nearby");
  const destination = () => page.evaluate(() => window.__watchDestinations.at(-1));
  await expect.poll(destination).toBe("");
  await page.evaluate(() => navigator.geolocation.getCurrentPosition((position) => applyLocationFix(position)));
  await page.locator("#inspectorBody .nearest-walk").first().click();
  await expect.poll(async () => (await destination())?.icon).toBeTruthy();
  await page.locator("#inspectorBack").click();
  await expect.poll(destination).toBe("");
});

test("a walk stop the Watch would not point to by itself becomes its destination while navigating to it", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.6553, longitude: 0.0406, accuracy: 8 });
  await openAsIPhoneApp(page, "/nearby");
  await page.evaluate(() => navigator.geolocation.getCurrentPosition((position) => applyLocationFix(position)));
  const destination = () => page.evaluate(() => window.__watchDestinations.at(-1));
  const stopName = (walkId, index) => page.evaluate(([id, i]) => loadedWalkById(id).stops[i].name, [walkId, index]);
  await page.evaluate(() => openWalk("save-the-forest"));
  await expect.poll(async () => (await latest(page))?.walkId).toBe("save-the-forest");

  // Another stop than the next one.
  await page.evaluate(() => setWalkView({ stopIndex: 2 }));
  await expect.poll(async () => (await destination())?.name).toBe(await stopName("save-the-forest", 2));
  expect((await destination()).icon).toBe("walking-large");

  // The next stop is the walk the Watch already follows.
  await page.evaluate(() => setWalkView({ stopIndex: 0 }));
  await expect.poll(destination).toBe("");
  await page.evaluate(() => setWalkView({ stopIndex: 2 }));
  await expect.poll(async () => (await destination())?.name).toBeTruthy();
  await page.evaluate(() => setWalkView({}));
  await expect.poll(destination).toBe("");

  // A trail walk is never sent to the Watch, so even its first stop is a destination.
  const trail = await page.evaluate(() => loadedWalks().find((walk) => walk.routeKind).id);
  await page.evaluate((id) => { openWalk(id); setWalkView({ stopIndex: 0 }); }, trail);
  await expect.poll(async () => (await destination())?.name).toBe(await stopName(trail, 0));
});
