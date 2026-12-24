// @ts-check
// The native app's one-time first-launch sign-in card (spec/spec-native.md "First-launch sign-in card"). It is an
// invitation for someone already in the beta, shown once, after map setup, in the floating card slot. The shell is
// stood in for by window.__FORCE_NATIVE_SHIM__ (as in 41-native-signin.spec.js); /api/auth/* is mocked.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw } = require("./helpers");

const KEY = "ff-native-signin-card-v1";
const ACCOUNT = { token: "native.token.1", name: "Sam Walker", account: "acct-sam", expiresAt: Date.now() + 30 * 86400000 };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

async function runAsNativeApp(page, { stored = null, permission = "granted" } = {}) {
  await page.addInitScript(({ stored, permission }) => {
    window.__native = { opened: [], closed: 0, secure: {}, listeners: {} };
    if (stored) window.__native.secure["ff-native-session-v1"] = JSON.stringify(stored);
    const on = (event, callback) => { window.__native.listeners[event] = callback; return Promise.resolve({ remove: async () => {} }); };
    window.__deepLink = (url) => { window.__native.listeners.appUrlOpen({ url }); };
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: permission }),
          requestPermissions: async () => ({ location: "denied" }),
          getCurrentPosition: async () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } }),
          watchPosition: () => "w1",
          clearWatch: async () => {},
        },
        Browser: { open: async ({ url }) => { window.__native.opened.push(url); }, close: async () => { window.__native.closed += 1; }, addListener: on },
        App: { addListener: on, getLaunchUrl: async () => null, getInfo: async () => ({ version: "1.0.0", build: "7" }) },
        SecureStorage: {
          internalGetItem: async ({ prefixedKey }) => ({ data: prefixedKey in window.__native.secure ? window.__native.secure[prefixedKey] : null }),
          internalSetItem: async ({ prefixedKey, data }) => { window.__native.secure[prefixedKey] = data; },
          internalRemoveItem: async ({ prefixedKey }) => { const had = prefixedKey in window.__native.secure; delete window.__native.secure[prefixedKey]; return { success: had }; },
        },
      },
    };
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
  }, { stored, permission });
}

async function mockAuthApi(page, { holdToken = false } = {}) {
  const held = { release: () => {} };
  const gate = holdToken ? new Promise((resolve) => { held.release = resolve; }) : null;
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", headers: CORS, body: JSON.stringify(body) });
  const guard = (handler) => (route) => (route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: CORS }) : handler(route));
  await page.route("**/api/auth/native-token", guard(async (route) => { if (gate && (await gate) === "fail") return json(route, 400, { error: "invalid_request" }); return json(route, 200, ACCOUNT); }));
  await page.route("**/api/auth/me", guard((route) => {
    const signedIn = (route.request().headers().authorization || "") === `Bearer ${ACCOUNT.token}`;
    return json(route, 200, signedIn ? { signedIn: true, name: ACCOUNT.name, account: ACCOUNT.account } : { signedIn: false });
  }));
  await page.route("**/api/auth/link", guard((route) => json(route, 200, { ok: true })));
  await page.route("**/api/community/overlay**", guard((route) => json(route, 200, { generatedAt: 1, entries: {} })));
  return held;
}

const goOffline = (page) => page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
const stateOf = (page) => page.evaluate(() => new URL(window.__native.opened[window.__native.opened.length - 1]).searchParams.get("nstate"));
const opened = (page) => page.evaluate(() => window.__native.opened);
const card = (page) => page.locator("#consentBanner");
const accept = (page) => page.locator("#consentBannerAccept");
const decline = (page) => page.locator("#consentBannerDecline");

/** A returning install (map setup done) opened inside the native shell, with the sign-in card switched on. */
async function open(page, { native = true, dark = false, answered = false, holdToken = false, welcome = false, stored = null, firstRun = false, permission } = {}) {
  await page.addInitScript(() => { window.__ffSigninCardOn = true; }); // before skipOnboarding's own init script
  if (!firstRun) await skipOnboarding(page);
  else await page.context().route("**/www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  if (dark) await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
  if (answered) await page.addInitScript((key) => localStorage.setItem(key, "1"), KEY);
  if (welcome) await page.addInitScript(() => localStorage.setItem("ff-beta-welcome-v1", "pending"));
  await mockCowApi(page);
  if (native) await runAsNativeApp(page, { stored, permission });
  const held = await mockAuthApi(page, { holdToken });
  if (firstRun) {
    await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
  } else {
    await gotoAndWaitForMap(page, "/nearby");
  }
  return held;
}

// Boot is over, the stored session has been restored and the UI is calm, then a run of real frames in which a card
// that was going to appear would have: the state to assert "it never shows" against, instead of a wall-clock wait.
async function settledBoot(page) {
  await page.evaluate(() => (typeof Native !== "undefined" && Native.auth ? Native.auth.ready : null));
  await waitForUiToSettle(page);
  await waitForFrames(page, 40);
}
// What a screen reader reads with the focused button: its accessible description.
const describedBy = (locator) => locator.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby") || "")?.textContent || "");

test.describe("first-launch sign-in card in the native app", () => {
  test("a signed-out install is invited once, after map setup, in plain words", async ({ page }) => {
    await open(page);
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAccessibleName("Already in the beta?");
    await expect(page.locator("#consentBannerTitle")).toHaveText("Already in the beta?");
    await expect(page.locator("#consentBannerText")).toHaveText("Sign in to continue as you.");
    await expect(accept(page)).toHaveText("Sign in");
    await expect(decline(page)).toHaveText("Not now");
    await expect(accept(page)).toBeFocused();
  });

  test("it does not come while someone is already signed in", async ({ page }) => {
    await open(page, { stored: ACCOUNT });
    await settledBoot(page);
    await expect(card(page)).toBeHidden();
  });

  test("it is for the app only: the website never shows it", async ({ page }) => {
    await open(page, { native: false });
    await settledBoot(page);
    await expect(page.locator("#consentBannerTitle")).not.toHaveText("Already in the beta?");
  });

  test("Not now closes it, is remembered and it never returns", async ({ page }) => {
    await open(page);
    await decline(page).click();
    await expect(card(page)).toBeHidden();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).not.toBeNull();
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await settledBoot(page);
    await expect(card(page)).toBeHidden();
  });

  test("an install that already answered it is not asked again", async ({ page }) => {
    await open(page, { answered: true });
    await settledBoot(page);
    await expect(card(page)).toBeHidden();
  });

  test("it waits behind the beta welcome and never stacks on it", async ({ page }) => {
    await open(page, { welcome: true });
    await expect(page.locator("#betaWelcomeOverlay")).toBeVisible();
    await expect(card(page)).toBeHidden();
    await page.locator("#betaWelcomeOverlay .onboarding-close").click();
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
    await expect(card(page)).toBeVisible();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Already in the beta?");
  });

  test("on a first run it waits for the location and cookies question and the notice it leaves", async ({ page }) => {
    await open(page, { firstRun: true, permission: "prompt" });
    await expect(page.locator("#consentBannerTitle")).toHaveText("See what's near you");
    await decline(page).click();
    await expect(page.locator("#consentBannerTitle")).toHaveText("Location is off");
    await expect(page.locator("#consentBannerTitle")).not.toHaveText("Already in the beta?");
    await decline(page).click(); // OK
    await expect(page.locator("#consentBannerTitle")).toHaveText("Already in the beta?");
    await expect(accept(page)).toHaveText("Sign in");
  });

  test("Sign in starts the system browser flow, shows progress with a way out, and signing in closes it quietly", async ({ page }) => {
    await open(page);
    await accept(page).click();
    await expect(accept(page)).toHaveText("Signing in…");
    await expect(accept(page)).toBeDisabled();
    await expect(decline(page)).toHaveText("Cancel");
    const [url] = await opened(page);
    expect(new URL(url).pathname).toBe("/api/auth/login");
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).not.toBeNull();
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(card(page)).toBeHidden();
    await expect(page.locator("#signinFailedNotice")).toHaveCount(0);
    await expect(page.locator("#betaWelcomeOverlay")).toHaveCount(0);
  });

  test("Cancel while the browser is open puts the invitation back", async ({ page }) => {
    await open(page);
    await accept(page).click();
    await decline(page).click();
    await expect(accept(page)).toHaveText("Sign in");
    await expect(accept(page)).toBeEnabled();
    await expect(decline(page)).toHaveText("Not now");
    expect(await page.evaluate(() => window.__native.closed)).toBeGreaterThan(0);
  });

  test("a failed sign-in says so and Try again starts a new attempt", async ({ page }) => {
    await open(page);
    await accept(page).click();
    const first = await stateOf(page);
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?error=failed&state=${state}`), first);
    await expect(page.locator("#consentBannerText")).toHaveText("Sign-in didn’t work. Please try again.");
    await expect(accept(page)).toHaveText("Try again");
    await accept(page).click();
    await expect.poll(() => opened(page).then((urls) => urls.length)).toBe(2);
    expect(await stateOf(page)).not.toBe(first);
  });

  test("offline, it says so and Not now still closes it for good", async ({ page }) => {
    await open(page);
    await goOffline(page);
    await accept(page).click();
    await expect(page.locator("#consentBannerText")).toHaveText("You're offline. Sign in when you're back online.");
    await expect(accept(page)).toHaveText("Try again");
    expect(await opened(page)).toHaveLength(0);
    await decline(page).click();
    await expect(card(page)).toBeHidden();
  });

  test("Escape is Not now, and focus goes back to where it was", async ({ page }) => {
    await open(page);
    await page.keyboard.press("Escape");
    await expect(card(page)).toBeHidden();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).not.toBeNull();
    // Nothing had focus when the card came, so it goes to the current nav tab, a stable place to Tab on from.
    await expect(page.locator('.inspector-actions [aria-current="page"]')).toBeFocused();
  });

  test("the card's words are read with the focused button in every state", async ({ page }) => {
    await open(page);
    await expect(accept(page)).toBeFocused();
    expect(await describedBy(accept(page))).toBe("Sign in to continue as you.");
    expect(await describedBy(decline(page))).toBe("Sign in to continue as you.");
    await goOffline(page);
    await accept(page).click();
    await expect(accept(page)).toHaveText("Try again");
    await expect(accept(page)).toBeFocused();
    expect(await describedBy(accept(page))).toBe("You're offline. Sign in when you're back online.");
    await decline(page).click();
    await expect(card(page)).toBeHidden();
    await expect(accept(page)).not.toHaveAttribute("aria-describedby", /.*/);
  });

  test("a failed attempt's sentence is the focused button's description", async ({ page }) => {
    await open(page);
    await accept(page).click();
    await page.evaluate(async () => window.__deepLink(`eppingforestfinds://auth?error=failed&state=${new URL(window.__native.opened.at(-1)).searchParams.get("nstate")}`));
    await expect(accept(page)).toBeFocused();
    expect(await describedBy(accept(page))).toBe("Sign-in didn’t work. Please try again.");
  });

  test("focus stays inside the card while the code is being traded: on the card itself, then back on Try again if it fails", async ({ page }) => {
    const held = await open(page, { holdToken: true });
    await expect(accept(page)).toBeFocused();
    await page.keyboard.press("Enter"); // a keyboard start, so the focus ring is the keyboard's
    await expect(decline(page)).toBeFocused(); // the tapped button is disabled, so Cancel takes focus
    await page.evaluate(async () => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${new URL(window.__native.opened.at(-1)).searchParams.get("nstate")}`));
    await expect(accept(page)).toHaveText("Signing in…");
    await expect(accept(page)).toBeDisabled();
    await expect(decline(page)).toBeHidden();
    await expect(card(page)).toBeFocused(); // nothing inside can take it, so the card itself holds it
    expect(await card(page).evaluate((el) => el.getAttribute("tabindex"))).toBe("-1");
    expect(await card(page).evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth))).toBeGreaterThan(0);
    expect(await describedBy(accept(page))).toBe("Sign in to continue as you."); // nothing new is announced
    held.release("fail");
    await expect(accept(page)).toHaveText("Try again");
    await expect(accept(page)).toBeFocused();
    expect(await card(page).evaluate((el) => document.activeElement === el)).toBe(false);
  });

  test("focus stays inside the card while the code is being traded, and the card closes quietly when it works", async ({ page }) => {
    const held = await open(page, { holdToken: true });
    await accept(page).click();
    await page.evaluate(async () => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${new URL(window.__native.opened.at(-1)).searchParams.get("nstate")}`));
    await expect(decline(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.getElementById("consentBanner").contains(document.activeElement))).toBe(true);
    held.release();
    await expect(card(page)).toBeHidden();
  });
});

test.describe("native sign-in card screens", () => {
  async function settled(page) {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }

  test("snapshot: native sign-in card invitation", async ({ page }) => {
    await open(page);
    await expect(accept(page)).toHaveText("Sign in");
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-invitation.png", { fullPage: false });
  });

  test("snapshot: native sign-in card signing in", async ({ page }) => {
    await open(page);
    await accept(page).click();
    await expect(accept(page)).toHaveText("Signing in…");
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-signing-in.png", { fullPage: false });
  });

  test("snapshot: native sign-in card exchanging", async ({ page }) => {
    await open(page, { holdToken: true });
    await accept(page).click();
    await page.evaluate(async () => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${new URL(window.__native.opened.at(-1)).searchParams.get("nstate")}`));
    await expect(accept(page)).toHaveText("Signing in…");
    await expect(decline(page)).toBeHidden();
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-exchanging.png", { fullPage: false });
  });

  test("snapshot: native sign-in card failed", async ({ page }) => {
    await open(page);
    await accept(page).click();
    await page.evaluate(async () => {
      const state = new URL(window.__native.opened.at(-1)).searchParams.get("nstate");
      window.__deepLink(`eppingforestfinds://auth?error=failed&state=${state}`);
    });
    await expect(accept(page)).toHaveText("Try again");
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-failed.png", { fullPage: false });
  });

  test("snapshot: native sign-in card offline", async ({ page }) => {
    await open(page);
    await goOffline(page);
    await accept(page).click();
    await expect(page.locator("#consentBannerText")).toHaveText("You're offline. Sign in when you're back online.");
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-offline.png", { fullPage: false });
  });

  // Same classes and theme variables as the other floating cards, so dark needs no CSS of its own; this shot holds that.
  test("snapshot: native sign-in card invitation dark", async ({ page }) => {
    await open(page, { dark: true });
    await expect(accept(page)).toHaveText("Sign in");
    await settled(page);
    await expect(page).toHaveScreenshot("native-signin-card-invitation-dark.png", { fullPage: false });
  });
});
