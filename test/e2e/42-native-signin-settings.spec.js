// @ts-check
// The native app asks nothing about signing in at launch: the offer is a row in Settings, under "Your account"
// (spec/spec-native.md "Sign-in offer in Settings"). The shell is stood in for by window.__FORCE_NATIVE_SHIM__ (as in
// 41-native-signin.spec.js); /api/auth/* is mocked.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, waitForFrames, settleMapIconsAndDraw } = require("./helpers");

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

const opened = (page) => page.evaluate(() => window.__native.opened);
const card = (page) => page.locator("#consentBanner");
const invitation = "Already in the beta? Sign in to continue as you";

async function open(page, { path = "/nearby", firstRun = false, dark = false } = {}) {
  if (!firstRun) await skipOnboarding(page);
  else await page.context().route("**/www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  if (dark) await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
  await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  await mockCowApi(page);
  await runAsNativeApp(page);
  await mockAuthApi(page);
  await gotoAndWaitForMap(page, path);
  await page.evaluate(() => (typeof Native !== "undefined" && Native.auth ? Native.auth.ready : null));
}

test.describe("signing in from the native app", () => {
  for (const [title, options] of [["an install that has set the map up", {}], ["a first run", { firstRun: true }]]) {
    test(`no sign-in card comes at launch on ${title}`, async ({ page }) => {
      await open(page, options);
      await waitForUiToSettle(page);
      await waitForFrames(page, 40);
      await expect(page.locator("#consentBannerTitle")).not.toHaveText("Already in the beta?");
      await expect(card(page)).toBeHidden();
    });
  }

  test("Settings invites someone already in the beta to sign in, and Sign in starts the system browser flow", async ({ page }) => {
    await open(page, { path: "/settings" });
    const account = page.locator("#settingsAccount");
    await expect(account).toContainText(invitation);
    await account.locator("#settingsSignIn").click();
    await expect.poll(() => opened(page).then((urls) => urls.length)).toBe(1);
    expect(new URL((await opened(page))[0]).pathname).toBe("/api/auth/login");
  });

  for (const dark of [false, true]) {
    test(`snapshot: native Settings sign-in offer${dark ? " dark" : ""}`, async ({ page }) => {
      await open(page, { path: "/settings", dark });
      await expect(page.locator("#settingsAccount")).toContainText(invitation);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`native-settings-signin-offer${dark ? "-dark" : ""}.png`, { fullPage: false });
    });
  }
});
