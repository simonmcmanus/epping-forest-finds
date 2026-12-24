// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// The service worker is blocked in this suite, so the worker's answer (SAVE_STATUS, sw.js) is handed to the page at
// that boundary through the same entry point its message listener uses. test/service-worker.test.js covers the
// worker side (what is counted, and when it says complete); everything above it is the real Settings and toast code.
const saveStatus = (page, status) => page.evaluate((s) => setOfflineSaveStatus({ type: "SAVE_STATUS", ...s }), status);

// The poll runs every 2.5 s: the clock is installed before load (time still flows) so a test can move past several intervals at once.
async function openSettings(page) {
  await page.clock.install();
  await page.route("**/api/features**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
  await setup(page);
  await page.click("#settingsToggle");
  await expect(page.locator("#settingsWalkMins")).toBeVisible();
}

async function settledShot(page, name) {
  await page.locator("#offlineSaveStatus").scrollIntoViewIfNeeded();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot(name, {
    fullPage: false,
    mask: [page.locator("#appVersionDisplay")],
  });
}

test.describe("Saved for offline: Settings row", () => {
  test("nothing is claimed before the worker has said anything", async ({ page }) => {
    await openSettings(page);
    await expect(page.locator("#offlineSaveStatus")).toBeHidden();
  });

  test("while the save is under way it shows a percentage that follows the worker's count", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 25, total: 100, complete: false });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 25%");
    await saveStatus(page, { cached: 99, total: 100, complete: false });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 99%");
  });

  test("an unfinished save never reads 100%", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 999, total: 1000, complete: false });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 99%");
  });

  test("a complete save says Saved for offline", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saved for offline");
  });

  test("going offline part way through says what is missing and the way to fix it, and coming back resumes", async ({ page, context }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 40, total: 100, complete: false });
    await context.setOffline(true);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Not saved for offline yet: connect to finish");
    await context.setOffline(false);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 40%");
  });

  test("going offline after a complete save keeps saying it is saved", async ({ page, context }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await context.setOffline(true);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saved for offline");
  });

  test("the row is announced politely to screen readers", async ({ page }) => {
    await openSettings(page);
    await expect(page.locator("#offlineSaveStatus")).toHaveAttribute("role", "status");
    await expect(page.locator("#offlineSaveStatus")).toHaveAttribute("aria-live", "polite");
  });

  test("snapshot: settings, saving for offline", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 40, total: 100, complete: false });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 40%");
    await settledShot(page, "settings-saving-for-offline.png");
  });

  test("snapshot: settings, not saved for offline yet", async ({ page, context }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 40, total: 100, complete: false });
    await context.setOffline(true);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Not saved for offline yet: connect to finish");
    await settledShot(page, "settings-not-saved-for-offline.png");
  });

  test("snapshot: settings, saved for offline", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saved for offline");
    await settledShot(page, "settings-saved-for-offline.png");
  });
});

test.describe("Saved for offline: following the save", () => {
  // The worker is blocked in this suite, so a stand-in controller records the SAVE_STATUS questions the page asks.
  async function fakeController(page) {
    await page.evaluate(() => {
      window.__saveStatusAsks = 0;
      Object.defineProperty(navigator.serviceWorker, "controller", {
        configurable: true,
        get: () => ({ postMessage: (message) => { if (message.type === "SAVE_STATUS") window.__saveStatusAsks += 1; } }),
      });
    });
  }
  const asks = (page) => page.evaluate(() => window.__saveStatusAsks);

  test("while Settings shows an unfinished save, the page keeps asking how far it has got", async ({ page }) => {
    await openSettings(page);
    await fakeController(page);
    await saveStatus(page, { cached: 40, total: 100, complete: false });
    await page.evaluate(() => startOfflineSavePolling());
    await expect.poll(() => asks(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
  });

  test("once the worker says its sync finished with files it could not save, the page stops asking and keeps the last percentage", async ({ page }) => {
    await openSettings(page);
    await fakeController(page);
    await page.evaluate(() => startOfflineSavePolling());
    await expect.poll(() => asks(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await saveStatus(page, { cached: 40, total: 100, complete: false, syncFinished: true });
    const asked = await asks(page);
    await page.clock.runFor(6000);
    expect(await asks(page)).toBe(asked);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saving for offline… 40%");
    // The next sync starts it again.
    await page.evaluate(() => startOfflineSavePolling());
    await expect.poll(() => asks(page), { timeout: 15_000 }).toBeGreaterThan(asked + 1);
  });

  test("with Settings closed the page does not keep asking", async ({ page }) => {
    await page.clock.install();
    await setup(page);
    await fakeController(page);
    await page.evaluate(() => startOfflineSavePolling());
    const asked = await asks(page);
    await page.clock.runFor(6000);
    expect(await asks(page)).toBe(asked);
  });

  test("offline the page stops asking, and asks again when the connection returns", async ({ page, context }) => {
    await openSettings(page);
    await fakeController(page);
    await saveStatus(page, { cached: 40, total: 100, complete: false });
    await page.evaluate(() => startOfflineSavePolling());
    await context.setOffline(true);
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Not saved for offline yet: connect to finish");
    const asked = await asks(page);
    await page.clock.runFor(6000);
    expect(await asks(page)).toBe(asked);
    await context.setOffline(false);
    await expect.poll(() => asks(page), { timeout: 15_000 }).toBeGreaterThan(asked);
  });
});

test.describe("Saved for offline: first-time toast", () => {
  test("the first completed save says so once, politely and without blocking", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 50, total: 100, complete: false });
    await expect(page.locator("#offlineSavedBanner")).toHaveCount(0);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    const toast = page.locator("#offlineSavedBanner");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Saved for offline");
    await expect(toast).toContainText("The map now works without signal.");
    await expect(toast).toHaveAttribute("aria-live", "polite");
    // Non-blocking: the screen underneath still answers taps.
    await expect(page.locator("#settingsWalkMins")).toBeEnabled();
    await expect(toast.getByRole("button", { name: "Got it" })).toHaveCount(0);
    await toast.getByRole("button", { name: "Close" }).click();
    await expect(toast).toHaveCount(0);
  });

  test("the notice fades out on its own without any tap", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    const toast = page.locator("#offlineSavedBanner");
    await expect(toast).toBeVisible();
    await page.clock.runFor(7000);
    await expect(toast).toBeVisible();
    await page.clock.runFor(2000);
    await expect(toast).toHaveCount(0);
  });

  test("it is not shown again when the save completes again, or on a later visit", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSavedBanner")).toBeVisible();
    await page.locator("#offlineSavedBanner").getByRole("button", { name: "Close" }).click();
    await expect(page.locator("#offlineSavedBanner")).toHaveCount(0);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSavedBanner")).toHaveCount(0);
    await page.reload();
    await expect(page.locator("#settingsToggle")).toBeVisible();
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSavedBanner")).toHaveCount(0);
  });

  test("snapshot: saved for offline toast", async ({ page }) => {
    await openSettings(page);
    await saveStatus(page, { cached: 100, total: 100, complete: true });
    await expect(page.locator("#offlineSavedBanner")).toBeVisible();
    await expect(page.locator("#offlineSavedBanner")).toContainText("The map now works without signal.");
    // Freeze the fake clock so the 8 s auto-close cannot fire mid-capture on a slow runner.
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("saved-for-offline-toast.png", {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  });
});

test.describe("Saved for offline: with the real service worker", () => {
  test.use({ serviceWorkers: "allow" });

  test("a first visit ends with the whole map saved, only the badge sizes this screen uses, and Settings saying so", async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-onboarding-v1", "done");
      localStorage.setItem("ff-cookie-consent", "granted");
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => state.dataLoaded === true, null, { timeout: 60_000 });
    await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 30_000 });
    // The page asks the worker for a sync once its own downloads have landed; the worker answers with what it holds.
    await expect.poll(() => page.evaluate(() => state.offlineSave && state.offlineSave.complete), { timeout: 180_000 }).toBe(true);
    await expect(page.locator("#offlineSavedBanner")).toBeVisible();
    const saved = await page.evaluate(async () => {
      const found = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) {
          const m = /\/data\/icons\/town-(.+)-badge-(\d+)\.png$/.exec(request.url);
          if (m) found.push(`${m[1]}-${m[2]}`);
        }
      }
      return [...new Set(found)];
    });
    // Every town badge is saved up front at each size this screen can select at its density, up to 192 px.
    // The 384 px copies are saved the first time they are shown, so a complete save does not require them.
    const towns = ["buckhurst-hill", "chingford", "epping", "high-beach", "leytonstone", "loughton", "theydon-bois", "wanstead", "woodford"];
    const precached = (await page.evaluate(() => deviceBadgeSizes())).filter((size) => size !== 384);
    expect(precached.length).toBeGreaterThan(0);
    for (const size of precached) {
      expect(saved).toEqual(expect.arrayContaining(towns.map((id) => `${id}-${size}`)));
    }
    await page.click("#settingsToggle");
    await expect(page.locator("#offlineSaveStatus")).toHaveText("Saved for offline");
  });
});
