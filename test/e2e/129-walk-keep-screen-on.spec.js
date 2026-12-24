/**
 * "Keep screen on" on a walk's page: a remembered switch that holds the screen awake while a walk is open and the app is in
 * the foreground (Screen Wake Lock on the website, the KeepAwake plugin in the app).
 * spec/spec-data-rendering.md "Walks as quests", spec/spec-native.md "Walking aids".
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

async function openWalk(page) {
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await page.locator(`#inspectorBody .walk-card[data-walk-id="${FOREST}"]`).click();
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
}

const toggle = (page) => page.getByRole("checkbox", { name: /Keep screen on/ });
const locks = (page) => page.evaluate(() => ({ requests: window.__locks.requests, live: window.__locks.live }));
const live = async (page) => (await locks(page)).live;

test.describe("keep the screen on during a walk (website)", () => {
  test.beforeEach(async ({ page }) => {
    await prepare(page);
    await stubWakeLock(page);
  });

  test("the switch sits under Start, is off by default, holds the screen when on and lets it go when off", async ({ page }) => {
    await openWalk(page);
    await expect(toggle(page)).not.toBeChecked();
    await expect(page.locator(".walk-detail")).toContainText("Stays awake while this walk is open. Uses more battery.");
    const order = await page.locator(".walk-detail-actions").evaluate((el) => el.nextElementSibling.textContent);
    expect(order).toContain("Keep screen on");
    expect(await locks(page)).toEqual({ requests: 0, live: 0 });

    await page.getByText("Keep screen on").click();
    await expect(toggle(page)).toBeChecked();
    await expect.poll(() => live(page)).toBe(1);

    await toggle(page).click();
    await expect(toggle(page)).not.toBeChecked();
    await expect.poll(() => live(page)).toBe(0);
  });

  test("the choice is remembered, stays through a stop, and the screen is let go on leaving the walk", async ({ page }) => {
    await openWalk(page);
    await toggle(page).click();
    await expect.poll(() => live(page)).toBe(1);

    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    expect(await live(page)).toBe(1);

    await page.locator("#searchToggle").click();
    await expect(page.locator("#mapSearchInput")).toBeVisible();
    await expect.poll(() => live(page)).toBe(0);

    await openWalk(page); // a fresh load: the choice comes from the device
    await expect(toggle(page)).toBeChecked();
    await expect.poll(() => live(page)).toBe(1);

    await page.locator("#inspectorBack").click();
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
    await expect.poll(() => live(page)).toBe(0);
  });

  test("the focused switch stays in the tab order when the walk page redraws in place", async ({ page }) => {
    await openWalk(page);
    await toggle(page).focus();
    await page.evaluate(() => renderWalkScreen({ inPlace: true }));
    await expect(toggle(page)).toBeFocused();
    await expect(toggle(page)).not.toHaveAttribute("tabindex", "-1");
  });

  test("picking something else from the walk lets the screen go", async ({ page }) => {
    await openWalk(page);
    await toggle(page).click();
    await expect.poll(() => live(page)).toBe(1);
    await page.locator("#inspectorBody .walk-detail a.nearby-link").first().click();
    await expect(page.locator("#inspectorBody .walk-detail")).toHaveCount(0);
    await expect.poll(() => live(page)).toBe(0);
  });

  test("the screen is let go while the app is hidden and held again, once, on return", async ({ page }) => {
    await openWalk(page);
    await toggle(page).click();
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
    await openWalk(page);
    await page.evaluate(() => { window.__locks.refuse = true; });
    await toggle(page).click();
    await expect.poll(async () => (await locks(page)).requests).toBe(1);
    await expect(toggle(page)).toBeChecked();
    await page.evaluate(() => { for (let i = 0; i < 5; i += 1) updateCompassOverlay(); });
    expect((await locks(page)).requests, "no hammering on every location fix").toBe(1);
    await page.evaluate(() => { window.__locks.refuse = false; });
    await setVisibility(page, "hidden");
    await setVisibility(page, "visible");
    await expect.poll(() => live(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("toggling quickly while the request is still unanswered never leaks or doubles the lock", async ({ page }) => {
    await openWalk(page);
    await page.evaluate(() => { window.__locks.hold = true; });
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
    await openWalk(page);
    await toggle(page).click();
    await expect(toggle(page)).toBeChecked();
    await expect.poll(() => live(page)).toBe(1);
  });

  test("heading to a find outside a walk never holds the screen, even with the switch on", async ({ page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(key, "1");
      localStorage.setItem("ff-location-v1", "granted");
    }, KEY);
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ latitude: 51.66, longitude: 0.05, accuracy: 5 });
    await gotoAndWaitForMap(page, "/nearby#tree=r17338");
    await expect.poll(() => page.evaluate(() => Boolean(selectedCompassTarget()) && canGuideToPlaces()), "the reader is being guided to the find").toBe(true);
    await page.evaluate(() => updateCompassOverlay());
    expect((await locks(page)).requests).toBe(0);
  });
});

test.describe("keep screen on: unsupported", () => {
  test("where the browser cannot hold the screen there is no switch", async ({ page }) => {
    await prepare(page);
    await page.addInitScript(() => Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined }));
    await openWalk(page);
    await expect(page.locator(".walk-detail")).not.toContainText("Keep screen on");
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

  test("the switch holds the screen through the app's own keep-awake and lets it go on leaving", async ({ page }) => {
    await openWalk(page);
    expect(await last(page)).toBe("sleep");
    await toggle(page).click();
    await expect.poll(() => last(page)).toBe("awake");
    await setVisibility(page, "hidden");
    await expect.poll(() => last(page)).toBe("sleep");
    await setVisibility(page, "visible");
    await expect.poll(() => last(page)).toBe("awake");
    await page.locator("#searchToggle").click();
    await expect.poll(() => last(page)).toBe("sleep");
    expect((await locks(page)).requests, "the app never uses the browser's wake lock").toBe(0);
  });

  test("walking to a stop keeps the screen awake with the switch off, and switching it on and off does not release that", async ({ page }) => {
    await openWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).click();
    await expect.poll(() => last(page)).toBe("awake");
    await page.getByRole("button", { name: /All stops/ }).click();
    await page.evaluate(() => updateCompassOverlay()); // the walking aid re-reads on the next fix
    await expect.poll(() => last(page)).toBe("sleep");
    await toggle(page).click();
    await expect.poll(() => last(page)).toBe("awake");
    await page.getByRole("button", { name: /Start the walk|Continue the walk/ }).click();
    await expect(page.locator(".walk-stop-panel")).toBeVisible();
    await page.evaluate(() => { setKeepScreenOn(false); });
    expect(await last(page), "the walking aid's own want stands").toBe("awake");
  });
});

test.describe("keep screen on: snapshots", () => {
  for (const on of [false, true]) {
    test(`snapshot: walk page with Keep screen on ${on ? "on" : "off"}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
      await prepare(page);
      await stubWakeLock(page);
      await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
      await openWalk(page);
      if (on) await toggle(page).click();
      await expect(toggle(page)).toBeChecked({ checked: on });
      await toggle(page).blur();
      await page.locator("#inspectorBody .walk-detail .settings-switch").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`walk-keep-screen-on-${on ? "on" : "off"}.png`);
    });
  }

  test("snapshot: walk page, screen cannot be kept on (no switch)", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await prepare(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
      localStorage.setItem("ff-motion-v1", "declined");
    });
    await openWalk(page);
    const start = page.getByRole("button", { name: "Start the walk" });
    await start.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(start).toBeInViewport();
    await expect(toggle(page)).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("walk-keep-screen-on-unsupported.png");
  });
});
