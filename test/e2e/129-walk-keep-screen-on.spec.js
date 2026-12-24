/**
 * "Keep screen on": the screen is held awake the whole time the app is open and in front, unless the Settings switch is off
 * (Screen Wake Lock on the website, the KeepAwake plugin in the app). spec/spec-native.md "Walking aids".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FOREST = "save-the-forest";
const KEY = "ff-keep-screen-on-v1";

// A wake lock that records what is asked of it. `refuse` rejects requests (low battery); `hold` leaves them unanswered
// until window.__answerWakeLocks().
async function stubWakeLock(page) {
  await page.addInitScript(() => {
    const locks = { requests: 0, live: 0, refuse: false, hold: false, waiting: [], held: [] };
    window.__locks = locks;
    const grant = () => {
      const listeners = [];
      const lock = {
        released: false,
        addEventListener: (type, fn) => listeners.push(fn),
        release: async () => {
          if (lock.released) return;
          lock.released = true;
          locks.live -= 1;
          listeners.forEach((fn) => fn());
        },
      };
      locks.live += 1;
      locks.held.push(lock);
      return lock;
    };
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: () => {
          locks.requests += 1;
          if (locks.refuse) return Promise.reject(new DOMException("refused", "NotAllowedError"));
          if (locks.hold) return new Promise((resolve) => locks.waiting.push(() => resolve(grant())));
          return Promise.resolve(grant());
        },
      },
    });
    window.__answerWakeLocks = () => locks.waiting.splice(0).forEach((answer) => answer());
  });
}

// The page's visibility, set by the test.
async function setVisibility(page, value) {
  await page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  }, value);
}

async function prepare(page, { theme = "light" } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((value) => {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    localStorage.setItem("ff-location-v1", "declined");
    localStorage.setItem("ff-cookie-consent", "denied");
    localStorage.setItem("ff-theme", value);
  }, theme);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
}

async function openNearby(page) {
  await gotoAndWaitForMap(page, "/nearby");
  await waitForUiToSettle(page);
}

async function openSettings(page) {
  await page.locator("#settingsToggle").click();
  await expect(toggle(page)).toBeAttached();
  await waitForUiToSettle(page);
}

const toggle = (page) => page.getByRole("checkbox", { name: /Keep screen on/ });
const locks = (page) => page.evaluate(() => ({ requests: window.__locks.requests, live: window.__locks.live }));
const live = async (page) => (await locks(page)).live;

test.describe("keep the screen on (website)", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
    await stubWakeLock(page);
  });

  test("the screen is held from the moment the app opens, on every screen", async ({ page }) => {
    await openNearby(page);
    await expect.poll(() => live(page)).toBe(1);
    await page.locator("#searchToggle").click();
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    expect(await live(page)).toBe(1);
    await openSettings(page);
    await expect(toggle(page)).toBeChecked();
    expect(await locks(page)).toEqual({ requests: 1, live: 1 });
  });

  test("switching it off in Settings lets the screen go, and the choice is remembered", async ({ page }) => {
    await openNearby(page);
    await openSettings(page);
    await expect(page.locator(".settings-appearance")).toContainText("Stays awake while the app is open. Uses more battery.");
    await toggle(page).click();
    await expect(toggle(page)).not.toBeChecked();
    await expect.poll(() => live(page)).toBe(0);

    await openNearby(page); // a fresh load: the choice comes from the device
    await openSettings(page);
    await expect(toggle(page)).not.toBeChecked();
    expect(await locks(page)).toEqual({ requests: 0, live: 0 });

    await toggle(page).click();
    await expect.poll(() => live(page)).toBe(1);
  });

  test("the walk page has no switch of its own", async ({ page }) => {
    await gotoAndWaitForMap(page, "/places/loughton/walks/");
    await page.waitForFunction(() => loadedTowns() && loadedWalks());
    await waitForUiToSettle(page);
    await page.locator(`#inspectorBody .walk-card[data-walk-id="${FOREST}"]`).click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator(".walk-detail")).not.toContainText("Keep screen on");
    await expect(toggle(page)).toHaveCount(0);
  });

  test("the screen is let go while the app is hidden and held again, once, on return", async ({ page }) => {
    await openNearby(page);
    await expect.poll(() => live(page)).toBe(1);
    await setVisibility(page, "hidden");
    await expect.poll(() => live(page)).toBe(0);
    await setVisibility(page, "visible");
    await expect.poll(() => live(page)).toBe(1);
    expect((await locks(page)).requests).toBe(2);
  });

  test("a refusal leaves the switch on and the screen is asked for again on returning to the app", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => { window.__locks.refuse = true; });
    await openNearby(page);
    await openSettings(page);
    await expect(toggle(page)).toBeChecked();
    const asked = (await locks(page)).requests;
    await page.evaluate(() => { for (let i = 0; i < 5; i += 1) updateCompassOverlay(); });
    expect((await locks(page)).requests, "no hammering on every location fix").toBe(asked);
    await page.evaluate(() => { window.__locks.refuse = false; });
    await setVisibility(page, "hidden");
    await setVisibility(page, "visible");
    await expect.poll(() => live(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("toggling quickly while the request is still unanswered never leaks or doubles the lock", async ({ page }) => {
    await page.addInitScript(() => { window.__locks.hold = true; localStorage.setItem("ff-keep-screen-on-v1", "0"); });
    await openNearby(page);
    await openSettings(page);
    for (let i = 0; i < 5; i += 1) await toggle(page).click(); // ends on
    expect((await locks(page)).requests).toBe(1);
    await page.evaluate(() => window.__answerWakeLocks());
    await expect.poll(() => live(page)).toBe(1);

    await toggle(page).click(); // off
    await toggle(page).click(); // on: a second request, unanswered
    await toggle(page).click(); // off again before it answers
    await page.evaluate(() => window.__answerWakeLocks());
    await expect.poll(() => live(page)).toBe(0);
  });

  test("the switch still works when the device cannot store the choice", async ({ page }) => {
    await page.addInitScript((key) => {
      const get = Storage.prototype.getItem;
      const set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (name) { if (name === key) throw new Error("blocked"); return get.call(this, name); };
      Storage.prototype.setItem = function (name, value) { if (name === key) throw new Error("blocked"); return set.call(this, name, value); };
    }, KEY);
    await openNearby(page);
    await openSettings(page);
    await expect(toggle(page)).toBeChecked();
    await toggle(page).click();
    await expect.poll(() => live(page)).toBe(0);
    await toggle(page).click();
    await expect.poll(() => live(page)).toBe(1);
  });
});

test.describe("keep screen on: unsupported", () => {
  test("where the browser cannot hold the screen there is no switch", async ({ page }) => {
    await prepare(page);
    await page.addInitScript(() => Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined }));
    await openNearby(page);
    await page.locator("#settingsToggle").click();
    await expect(page.locator(".settings-appearance")).toContainText("3D view");
    await expect(toggle(page)).toHaveCount(0);
  });
});

test.describe("keep screen on: in the app", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
    await stubWakeLock(page);
    await page.addInitScript(() => {
      window.__awake = [];
      const fix = () => ({ timestamp: Date.now(), coords: { latitude: 51.6, longitude: 0.05, accuracy: 8 } });
      window.__FORCE_NATIVE_SHIM__ = {
        platform: "ios",
        plugins: {
          Geolocation: {
            checkPermissions: async () => ({ location: "granted" }),
            getCurrentPosition: async () => fix(),
            watchPosition: (options, callback) => { setTimeout(() => callback(fix()), 0); return "w1"; },
            clearWatch: async () => {},
          },
          KeepAwake: {
            keepAwake: async () => { window.__awake.push("awake"); },
            allowSleep: async () => { window.__awake.push("sleep"); },
          },
        },
      };
      localStorage.setItem("ff-location-v1", "granted");
    });
  });

  const last = (page) => page.evaluate(() => window.__awake.at(-1) || "sleep");

  test("Nearby holds the screen through the app's own keep-awake, again after a return, until switched off", async ({ page }) => {
    await openNearby(page);
    await expect.poll(() => last(page)).toBe("awake");
    await setVisibility(page, "hidden");
    await expect.poll(() => last(page)).toBe("sleep");
    await setVisibility(page, "visible");
    await expect.poll(() => last(page)).toBe("awake");
    await openSettings(page);
    await toggle(page).click();
    await expect.poll(() => last(page)).toBe("sleep");
    await page.locator("#nearbyToggle").click();
    await page.evaluate(() => updateCompassOverlay());
    expect(await last(page)).toBe("sleep");
    expect((await locks(page)).requests, "the app never uses the browser's wake lock").toBe(0);
  });
});

test.describe("keep screen on: snapshots", () => {
  for (const on of [false, true]) {
    test(`snapshot: Settings with Keep screen on ${on ? "on" : "off"}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
      await prepare(page);
      await stubWakeLock(page);
      await page.addInitScript(([key, value]) => {
        localStorage.setItem("ff-motion-v1", "declined");
        localStorage.setItem(key, value);
      }, [KEY, on ? "1" : "0"]);
      await openNearby(page);
      await openSettings(page);
      await expect(toggle(page)).toBeChecked({ checked: on });
      await page.locator("#settingsKeepScreenOnToggle").evaluate((el) => el.closest("label").scrollIntoView({ block: "center" }));
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`settings-keep-screen-on-${on ? "on" : "off"}.png`);
    });
  }
});
