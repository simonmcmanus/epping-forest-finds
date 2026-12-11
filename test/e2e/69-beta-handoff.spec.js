// @ts-check
// Hand-offs from pages outside the app: the one-time "You’re in the beta" welcome (beta.html leaves
// localStorage ff-beta-welcome-v1 = "pending") and the "Sign-in didn’t work" notice (auth-callback sets the
// ff_signin_result=failed cookie). Baselines for the snapshot tests are written by CI, never by hand.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw } = require("./helpers");

const KEY = "ff-beta-welcome-v1";
const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

// Seeds once per tab (the init script runs on every load, and a reload must not re-arm the welcome).
async function seedWelcome(page, { community = true } = {}) {
  await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
  await page.addInitScript((enabled) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: enabled }));
    localStorage.setItem("ff-beta-welcome-v1", "pending");
  }, community);
  await mockCowApi(page);
}

async function open(page, path = "/nearby") {
  await gotoAndWaitForMap(page, path);
}

test.describe("beta welcome", () => {
  test("shows once with Community, focuses Open Community, and never returns", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Community is now in your menu: check the trees and places you come across, add anything that’s missing and earn stars as you explore.");
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe("shown");
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await page.waitForLoadState("load");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("Open Community goes to the Community screen", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await page.getByRole("button", { name: "Open Community" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/community/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
  });

  test("Escape closes it", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("without Community it only offers Got it", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Community" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
  });

  test("a device that was never sent from an invite sees nothing", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await open(page);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test.describe("first visit", () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test.beforeEach(async ({ page }) => {
      await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
      await page.addInitScript(() => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem("ff-beta-welcome-v1", "pending");
      });
      await mockCowApi(page);
    });

    test("waits for first-run setup, then shows once when it is declined", async ({ page }) => {
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
      expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe("pending");
      await page.locator("#consentBannerDecline").click();
      const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
      await expect(dialog).toBeVisible();
      await page.getByRole("button", { name: "Got it" }).click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await page.waitForLoadState("load");
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    });

    test("shows once when first-run setup is accepted", async ({ page }) => {
      await page.goto("/nearby");
      await page.locator("#consentBannerAccept").click();
      await expect(page.locator("#consentBannerTitle")).toHaveText("Choose what you see");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
      await page.getByRole("button", { name: "Dismiss map setup hint" }).click();
      await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(1);
    });

    test("with storage refusing the first-run flag, it still shows once first-run setup ends", async ({ page }) => {
      await page.addInitScript(() => {
        const ONBOARDING = "forest-finds-onboarding-v1";
        const get = Storage.prototype.getItem;
        const set = Storage.prototype.setItem;
        Storage.prototype.getItem = function (k) { if (k === ONBOARDING) throw new Error("denied"); return get.call(this, k); };
        Storage.prototype.setItem = function (k, v) { if (k === ONBOARDING) throw new Error("denied"); return set.call(this, k, v); };
      });
      await page.goto("/nearby");
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
      await page.locator("#consentBannerDecline").click();
      await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
    });
  });

  test("with storage refusing the first-run flag and no first-run card, the welcome shows straight away", async ({ page }) => {
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
    await page.addInitScript(() => {
      const ONBOARDING = "forest-finds-onboarding-v1";
      const get = Storage.prototype.getItem;
      const set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (k) { if (k === ONBOARDING) throw new Error("denied"); return get.call(this, k); };
      Storage.prototype.setItem = function (k, v) { if (k === ONBOARDING) throw new Error("denied"); return set.call(this, k, v); };
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
      localStorage.setItem("ff-beta-welcome-v1", "pending");
    });
    await mockCowApi(page);
    // A route value means no first-run card, so nothing is left to end the hold.
    await open(page, "/nearby/filter");
    await expect(page.locator("#consentBanner")).toBeHidden();
    await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
  });

  test("keeps Tab inside, pulls stray focus back, and returns focus to the current nav tab", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
    await page.evaluate(() => document.getElementById("nearbyToggle").focus());
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("nearbyToggle");
  });

  test("Escape returns focus to the current nav tab, not the page body", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("nearbyToggle");
  });

  test("with the features answer unreachable, a generic welcome still appears", async ({ page }) => {
    await page.route("**/api/features**", (route) => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem("forest-finds-onboarding-v1", "done");
      localStorage.setItem("ff-beta-welcome-v1", "pending");
    });
    await mockCowApi(page);
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
    await expect(dialog).toBeVisible({ timeout: 4000 });
    await expect(dialog).toContainText("Thanks for helping test Epping Forest Finds.");
    await expect(page.getByRole("button", { name: "Open Community" })).toHaveCount(0);
  });

  test("the welcome and notice buttons are at least 44px tall", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    for (const name of ["Open Community", "Got it", "Close"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box.height, name).toBeGreaterThanOrEqual(43.5);
      expect(box.width, name).toBeGreaterThanOrEqual(43.5);
    }
  });

  test("snapshot: beta welcome, with Community", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-community.png");
  });

  test("snapshot: beta welcome, without Community", async ({ page }) => {
    await seedWelcome(page, { community: false });
    await open(page);
    await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-no-community.png");
  });

  // The install step: the last thing in the beta signup flow (Chromium prompt, iOS instructions, or nothing).
  const IOS_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
  const IOS_COPY = "To add it to your Home Screen, tap the Share button, then Add to Home Screen.";
  const fireInstallPrompt = (page, { outcome = "accepted", throws = false, never = false } = {}) => page.evaluate(({ outcome, throws, never }) => {
    window.__installPromptCalls = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = () => { window.__installPromptCalls += 1; return throws ? Promise.reject(new Error("blocked")) : Promise.resolve(); };
    event.userChoice = never ? new Promise(() => {}) : Promise.resolve({ outcome });
    window.dispatchEvent(event);
  }, { outcome, throws, never });
  const DONE = "Installed. Look for it on your home screen or desktop.";
  const PENDING = "Check your browser’s install prompt.";
  const DECLINED = "No problem. You can add it later from your browser’s menu.";
  const installButton = (page) => page.getByRole("button", { name: "Add to your device" });
  const welcome = (page) => page.getByRole("dialog", { name: "You’re in the beta" });
  const hint = (page) => page.locator("#betaWelcomeInstallHint");
  // The row is decided when the dialog opens, from the prompt the app has already captured: open the
  // welcome once, close it, let the app capture the prompt, then open the welcome again.
  async function openWithPrompt(page, { community = true, ...promptOptions } = {}) {
    await seedWelcome(page, { community });
    await open(page);
    await expect(welcome(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await fireInstallPrompt(page, promptOptions);
    await expect.poll(() => page.evaluate(() => Boolean(state.installPrompt))).toBe(true);
    await page.evaluate((c) => showBetaWelcome({ community: c }), community);
    await expect(installButton(page)).toBeVisible();
  }
  const ys = async (page) => [(await page.getByRole("button", { name: "Open Community" }).boundingBox()).y, (await page.getByRole("button", { name: "Got it" }).boundingBox()).y];
  const expectSameY = (after, before) => after.forEach((y, i) => expect(Math.abs(y - before[i])).toBeLessThan(0.5));

  test("install: a captured prompt shows Add to your device, which prompts once and says it is installed", async ({ page }) => {
    await openWithPrompt(page);
    const dialog = welcome(page);
    const install = installButton(page);
    await expect(dialog).toContainText("Install the app for a shortcut on your home screen or desktop that opens full screen.");
    await expect(dialog).toHaveAttribute("aria-describedby", "betaWelcomeBody betaWelcomeInstallHint");
    expect((await install.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
    const order = await page.evaluate(() => [...document.querySelectorAll("#betaWelcomeOverlay button")].map((b) => b.id || b.className));
    expect(order.at(-1)).toBe("betaWelcomeInstall");
    const before = await ys(page);
    await install.click();
    await expect.poll(() => page.evaluate(() => window.__installPromptCalls)).toBe(1);
    await expect(install).toHaveCount(0); // hidden from the a11y tree, not just invisible
    await expect(hint(page)).toHaveText(DONE);
    expectSameY(await ys(page), before);
    // The browser's own appinstalled after an accept must not wipe the answer.
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(hint(page)).toHaveText(DONE);
    await expect(dialog).toBeVisible();
  });

  test("install: declining the prompt says it can be added later, and nothing moves", async ({ page }) => {
    await openWithPrompt(page, { outcome: "dismissed" });
    const before = await ys(page);
    await installButton(page).click();
    await expect(hint(page)).toHaveText(DECLINED);
    await expect(installButton(page)).toHaveCount(0);
    expectSameY(await ys(page), before);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.getElementById("betaWelcomeOverlay").contains(document.activeElement))).toBe(true);
  });

  test("install: a prompt() that throws is treated as declined", async ({ page }) => {
    await openWithPrompt(page, { throws: true });
    await installButton(page).click();
    await expect(hint(page)).toHaveText(DECLINED);
  });

  test("install: a prompt that arrives after the dialog is open leaves the dialog unchanged", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const dialog = welcome(page);
    await expect(dialog).toBeVisible();
    const before = await ys(page);
    await fireInstallPrompt(page);
    await expect(installButton(page)).toHaveCount(0);
    await expect(dialog).not.toContainText("Install the app");
    await expect(dialog).toHaveAttribute("aria-describedby", "betaWelcomeBody");
    expectSameY(await ys(page), before);
  });

  test("install: appinstalled hides the row, keeps focus inside, and Escape still closes", async ({ page }) => {
    await openWithPrompt(page);
    await installButton(page).focus();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(installButton(page)).toHaveCount(0);
    await expect(page.locator("#betaWelcomeOverlay")).not.toContainText("Install the app");
    await expect(welcome(page)).toHaveAttribute("aria-describedby", "betaWelcomeBody");
    expect(await page.evaluate(() => document.getElementById("betaWelcomeOverlay").contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  for (const [name, options, line] of [["accepted", {}, DONE], ["declined", { outcome: "dismissed" }, DECLINED]]) {
    test(`install: after the prompt is ${name}, Tab and Shift+Tab still wrap around the visible controls`, async ({ page }) => {
      await openWithPrompt(page, options);
      await installButton(page).click();
      await expect(hint(page)).toHaveText(line);
      await page.getByRole("button", { name: "Close" }).focus();
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByRole("button", { name: "Got it" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    });
  }

  test("install: a prompt that never answers leaves a disabled button and the dialog still closes", async ({ page }) => {
    await openWithPrompt(page, { never: true });
    await installButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__installPromptCalls)).toBe(1);
    await expect(installButton(page)).toBeVisible();
    await expect(installButton(page)).toBeDisabled();
    await expect(hint(page)).toHaveText(PENDING);
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("install: Escape closes the dialog while a prompt is still pending", async ({ page }) => {
    await openWithPrompt(page, { never: true });
    await installButton(page).click();
    await expect(installButton(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test.describe("prompt captured while the app boots", () => {
    test("install: the boot-time welcome opens with the install row", async ({ page }) => {
      await page.addInitScript(() => {
        // Fire the event the moment the app registers its own listener (synchronously, so it always lands before the welcome is due).
        const add = window.addEventListener.bind(window);
        window.addEventListener = (type, ...rest) => {
          add(type, ...rest);
          if (type === "beforeinstallprompt" && !window.__installFired) {
            window.__installFired = true;
            const event = new Event("beforeinstallprompt", { cancelable: true });
            event.prompt = () => Promise.resolve();
            event.userChoice = Promise.resolve({ outcome: "accepted" });
            window.dispatchEvent(event);
          }
        };
      });
      await seedWelcome(page);
      await open(page);
      await expect(welcome(page)).toBeVisible();
      await expect(installButton(page)).toBeVisible();
    });
  });

  // Short enough that the card really has to scroll (at 360x420 everything fits).
  test.describe("very short viewport", () => {
    test.use({ viewport: { width: 360, height: 300 } });
    test("install: a button scrolled into view by the keyboard keeps room for its focus ring", async ({ page }) => {
      await openWithPrompt(page);
      const region = page.locator(".beta-welcome-scroll");
      await region.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await installButton(page).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByRole("button", { name: "Open Community" })).toBeFocused();
      await region.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const gap = await page.evaluate(() => {
        const r = document.querySelector(".beta-welcome-scroll").getBoundingClientRect();
        return document.activeElement.getBoundingClientRect().top - r.top;
      });
      expect(gap).toBeGreaterThanOrEqual(5);
    });

    test("install: the Close button stays reachable and no text passes under it when the card scrolls", async ({ page }) => {
      await openWithPrompt(page);
      const region = page.locator(".beta-welcome-scroll");
      const closeBefore = await page.getByRole("button", { name: "Close" }).boundingBox();
      await region.evaluate((el) => { el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2); });
      expect(await region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      const overlap = await page.evaluate(() => {
        const close = document.querySelector(".beta-welcome-card .onboarding-close").getBoundingClientRect();
        const clip = document.querySelector(".beta-welcome-scroll").getBoundingClientRect();
        return ["betaWelcomeBody", "betaWelcomeInstallHint"].map((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          const top = Math.max(r.top, clip.top), bottom = Math.min(r.bottom, clip.bottom);
          const left = Math.max(r.left, close.left), right = Math.min(r.right, close.right);
          return bottom > top && right > left && bottom > close.top && top < close.bottom;
        });
      });
      expect(overlap).toEqual([false, false]);
      await region.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const closeAfter = await page.getByRole("button", { name: "Close" }).boundingBox();
      expect(closeAfter.y).toBe(closeBefore.y);
      expect(closeAfter.y + closeAfter.height).toBeLessThanOrEqual(300);
    });

  });

  test.describe("short viewport", () => {
    test.use({ viewport: { width: 360, height: 420 } });
    test("install: nothing is clipped, the card scrolls to the install button", async ({ page }) => {
      await openWithPrompt(page);
      const install = installButton(page);
      await install.scrollIntoViewIfNeeded();
      const box = await install.boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(420);
      const gotIt = await page.getByRole("button", { name: "Got it" }).boundingBox();
      expect(gotIt.y + gotIt.height).toBeLessThanOrEqual(420);
    });

    test("install: tabbing to the install button brings it inside the card's visible area", async ({ page }) => {
      await openWithPrompt(page);
      for (let i = 0; i < 5 && !(await installButton(page).evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press("Tab");
      await expect(installButton(page)).toBeFocused();
      const card = await page.locator(".beta-welcome-card").boundingBox();
      const box = await installButton(page).boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(card.y);
      expect(box.y + box.height).toBeLessThanOrEqual(card.y + card.height);
    });
  });

  test("install: an ordinary desktop browser with no prompt shows no install row", async ({ page }) => {
    await seedWelcome(page);
    await open(page);
    const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Add to your device" })).toHaveCount(0);
    await expect(dialog).not.toContainText("Install the app");
    await expect(dialog).not.toContainText("Add to Home Screen");
  });

  test("install: an app that is already installed shows no install row even with a prompt", async ({ page }) => {
    await seedWelcome(page);
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/display-mode:\s*standalone/.test(query)
        ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
        : real(query));
    });
    await open(page);
    await expect(welcome(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await fireInstallPrompt(page);
    await expect.poll(() => page.evaluate(() => Boolean(state.installPrompt))).toBe(true);
    await page.evaluate(() => showBetaWelcome({ community: true }));
    await expect(welcome(page)).toBeVisible();
    await expect(installButton(page)).toHaveCount(0);
    await expect(welcome(page)).not.toContainText("Install the app");
  });

  test.describe("iOS Safari", () => {
    test.use({ userAgent: IOS_UA });
    test("install: shows the Add to Home Screen instructions and no install button", async ({ page }) => {
      await seedWelcome(page);
      await open(page);
      const dialog = page.getByRole("dialog", { name: "You’re in the beta" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(IOS_COPY);
      await expect(page.getByRole("button", { name: "Add to your device" })).toHaveCount(0);
    });

    test("snapshot: beta welcome, iOS add to home screen", async ({ page }) => {
      await seedWelcome(page);
      await open(page);
      await expect(page.getByRole("dialog", { name: "You’re in the beta" })).toContainText(IOS_COPY);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("beta-welcome-install-ios.png");
    });
  });

  test("snapshot: beta welcome, with install button, without Community", async ({ page }) => {
    await openWithPrompt(page, { community: false });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-install-no-community.png");
  });

  test("snapshot: beta welcome, install accepted", async ({ page }) => {
    await openWithPrompt(page);
    await installButton(page).click();
    await expect(hint(page)).toHaveText(DONE);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-install-accepted.png");
  });

  test("snapshot: beta welcome, install pending", async ({ page }) => {
    await openWithPrompt(page, { never: true });
    await installButton(page).click();
    await expect(hint(page)).toHaveText(PENDING);
    await expect(installButton(page)).toBeDisabled();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-install-pending.png");
  });

  test("snapshot: beta welcome, install declined", async ({ page }) => {
    await openWithPrompt(page, { outcome: "dismissed" });
    await installButton(page).click();
    await expect(hint(page)).toHaveText(DECLINED);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-install-declined.png");
  });

  test("snapshot: beta welcome, with install button", async ({ page }) => {
    await openWithPrompt(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("beta-welcome-install.png");
  });
});

test.describe("sign-in failed notice", () => {
  async function seedFailure(page, context, baseURL) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
  }

  for (const path of ["/nearby", "/settings", "/community"]) {
    test(`shows once on ${path}, offers Try again to that screen, and clears the cookie`, async ({ page, context, baseURL }) => {
      await seedFailure(page, context, baseURL);
      await open(page, path);
      const notice = page.getByRole("alert").filter({ hasText: "Sign-in didn’t work. Please try again." });
      await expect(notice).toBeVisible();
      await expect(notice.getByRole("link", { name: "Try again" })).toHaveAttribute("href", `/api/auth/login?return=${encodeURIComponent(path)}`);
      expect((await context.cookies()).some((c) => c.name === "ff_signin_result")).toBe(false);
      await page.reload();
      await page.waitForLoadState("load");
      await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
    });
  }

  test("Try again keeps the query and hash, URL-encoded", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page, "/settings?from=beta#top");
    const retry = page.getByRole("alert").getByRole("link", { name: "Try again" });
    await expect(retry).toHaveAttribute("href", "/api/auth/login?return=%2Fsettings%3Ffrom%3Dbeta%23top");
  });

  test("the toast buttons are at least 44px tall", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page);
    for (const loc of [page.getByRole("link", { name: "Try again" }), page.getByRole("button", { name: "Dismiss" })]) {
      expect((await loc.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
    }
  });

  test("Dismiss removes it", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
  });

  test("snapshot: sign-in failed notice", async ({ page, context, baseURL }) => {
    await seedFailure(page, context, baseURL);
    await open(page, "/settings");
    await expect(page.getByRole("alert").filter({ hasText: "Sign-in didn’t work" })).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("signin-failed-notice.png");
  });

  test("snapshot: sign-in failed notice over first-run setup", async ({ page, context, baseURL }) => {
    await mockCowApi(page);
    await context.addCookies([{ name: "ff_signin_result", value: "failed", url: baseURL }]);
    await open(page, "/nearby");
    await expect(page.locator("#signinFailedNotice")).toBeVisible();
    await expect(page.locator("#consentBanner")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("signin-failed-over-first-run.png");
  });
});
