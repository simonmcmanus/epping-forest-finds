// @ts-check
// Signing in from the native app (spec/spec-native.md "Native sign-in (client)"). window.__FORCE_NATIVE_SHIM__
// stands in for the shell with fake Browser, App (deep links) and SecureStorage plugins, and /api/auth/* is
// answered by route mocks that behave like the server half: the system browser is "opened", then the test plays
// the part of the redirect by delivering eppingforestfinds://auth?... as the shell would.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const PRODUCTION_ORIGIN = "https://www.eppingforestfinds.uk";
const ACCOUNT = { token: "native.token.1", name: "Sam Walker", account: "acct-sam", expiresAt: Date.now() + 30 * 86400000 };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// failRevokeSet / failRevokeRead: the secure store refuses to write, or to read, the sign-out revoke queue. hangRevokeRead / hangRevokeWrite: it never
// answers a read, or a write or remove, of the queue. The app's 4 s bound on that call (and only that one: the app starts the call
// and then creates the bound's timer, so the next 4 s timer after a hung call is its bound) is held. window.__revokeHung counts the
// hung calls and window.__heldBounds() the bounds currently held. Once the test calls __fourSecondsPass() the held bounds fire and
// later ones fire at once, as if the time had passed.
async function runAsNativeApp(page, { stored = null, authSession = false, holdRestore = false, failRevokeSet = false, failRevokeRead = false, hangRevokeRead = false, hangRevokeWrite = false } = {}) {
  await page.addInitScript(({ stored, authSession, holdRestore, failRevokeSet, failRevokeRead, hangRevokeRead, hangRevokeWrite }) => {
    // The keystore outlives a reload (a relaunch of the app): mirrored into sessionStorage.
    const kept = sessionStorage.getItem("__secure");
    window.__native = { opened: [], closed: 0, secure: kept ? JSON.parse(kept) : {}, listeners: {} };
    const mirror = () => sessionStorage.setItem("__secure", JSON.stringify(window.__native.secure));
    if (holdRestore) window.__holdRestore = new Promise((resolve) => { window.__releaseRestore = resolve; });
    if (stored && !kept) window.__native.secure["ff-native-session-v1"] = JSON.stringify(stored);
    const on = (event, callback) => { window.__native.listeners[event] = callback; return Promise.resolve({ remove: async () => {} }); };
    // Test hooks: what the redirect and the browser's own chrome would do.
    window.__deepLink = (url) => { window.__native.listeners.appUrlOpen({ url }); };
    window.__browserClosedByUser = () => { window.__native.listeners.browserFinished(); };
    window.__FORCE_NATIVE_SHIM__ = {
      platform: "ios",
      plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: "granted" }),
          getCurrentPosition: async () => ({ timestamp: Date.now(), coords: { latitude: 51.665, longitude: 0.045, accuracy: 8 } }),
          watchPosition: () => "w1",
          clearWatch: async () => {},
        },
        Browser: { open: async ({ url }) => { window.__native.opened.push(url); }, close: async () => { window.__native.closed += 1; }, addListener: on },
        App: { addListener: on, getLaunchUrl: async () => null, getInfo: async () => ({ version: "1.0.0", build: "7" }) },
        SecureStorage: {
          internalGetItem: async ({ prefixedKey }) => {
            if (failRevokeRead && prefixedKey === "ff-native-revoke-v1") throw new Error("keystore unavailable");
            if (hangRevokeRead && prefixedKey === "ff-native-revoke-v1") { window.__hangRevoke(); return new Promise(() => {}); }
            // A slow keystore: the stored-session read waits until the test calls __releaseRestore().
            const data = prefixedKey in window.__native.secure ? window.__native.secure[prefixedKey] : null;
            if (window.__holdRestore && prefixedKey === "ff-native-session-v1") { await window.__holdRestore; }
            return { data };
          },
          internalSetItem: async ({ prefixedKey, data }) => {
            if (failRevokeSet && prefixedKey === "ff-native-revoke-v1") throw new Error("keystore full");
            if (hangRevokeWrite && prefixedKey === "ff-native-revoke-v1") { window.__hangRevoke(); return new Promise(() => {}); }
            window.__native.secure[prefixedKey] = data; mirror();
          },
          internalRemoveItem: async ({ prefixedKey }) => { if (hangRevokeWrite && prefixedKey === "ff-native-revoke-v1") { window.__hangRevoke(); return new Promise(() => {}); } const had = prefixedKey in window.__native.secure; delete window.__native.secure[prefixedKey]; mirror(); return { success: had }; },
        },
      },
    };
    // iOS: the in-app ASWebAuthenticationSession plugin. open() stays pending until the test ends the system sheet.
    if (authSession) {
      window.__native.sheets = [];
      window.__native.sheetCancels = 0;
      // The five-minute bound on an unfinished sheet: held back, then fired by the test as if the time had passed.
      const realSetTimeout = window.setTimeout.bind(window);
      const held = [];
      window.setTimeout = (fn, ms, ...rest) => (ms === 5 * 60 * 1000 ? (held.push(fn), 0) : realSetTimeout(fn, ms, ...rest));
      window.__fiveMinutesPass = () => held.splice(0).forEach((fn) => fn());
      window.__FORCE_NATIVE_SHIM__.plugins.ForestAuthSession = {
        open: ({ url, callbackScheme }) => new Promise((resolve, reject) => {
          window.__native.sheets.push({ url, callbackScheme });
          window.__sheetDone = (callbackUrl) => resolve({ url: callbackUrl });
          window.__sheetFail = (code) => reject(Object.assign(new Error(code), { code }));
        }),
        cancel: async () => { window.__native.sheetCancels += 1; },
      };
    }
    if (hangRevokeRead || hangRevokeWrite) {
      const realSetTimeout = window.setTimeout.bind(window);
      const held = [];
      let armed = 0;
      let passed = false;
      window.__revokeHung = 0;
      // The app creates its 4 s bound right after making the call, so the next 4000 ms timer belongs to the hung call.
      window.__hangRevoke = () => { window.__revokeHung += 1; armed += 1; };
      window.setTimeout = (fn, ms, ...rest) => {
        if (ms !== 4000 || armed === 0) return realSetTimeout(fn, ms, ...rest);
        armed -= 1;
        if (passed) return realSetTimeout(fn, 0);
        held.push(fn);
        return 0;
      };
      window.__heldBounds = () => held.length;
      window.__fourSecondsPass = () => { passed = true; held.splice(0).forEach((fn) => fn()); };
    }
    navigator.geolocation.getCurrentPosition = () => {};
    navigator.geolocation.watchPosition = () => 1;
  }, { stored, authSession, holdRestore, failRevokeSet, failRevokeRead, hangRevokeRead, hangRevokeWrite });
  await page.addInitScript(() => localStorage.setItem("ff-track-v1", "0"));
}

/** Behaves like the server half: tokens in, accounts out. Returns what it saw. */
async function mockAuthApi(page, { tokenStatus = 200, me = "valid", logoutFails = false, holdToken = false, logoutStatus = 200, holdLogouts = false } = {}) {
  const seen = { exchanged: [], meAuth: [], logouts: [], preflights: 0, overlayAuth: [], releaseToken: () => {}, releaseLogout: () => {} };
  const logoutGate = holdLogouts ? new Promise((resolve) => { seen.releaseLogout = resolve; }) : null;
  const gate = holdToken ? new Promise((resolve) => { seen.releaseToken = resolve; }) : null;
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", headers: CORS, body: JSON.stringify(body) });
  const guard = (handler) => (route) => {
    if (route.request().method() === "OPTIONS") { seen.preflights += 1; return route.fulfill({ status: 204, headers: CORS }); }
    return handler(route);
  };
  await page.route("**/api/auth/native-token", guard(async (route) => {
    seen.exchanged.push(route.request().postDataJSON());
    if (gate) await gate;
    return tokenStatus === 200 ? json(route, 200, ACCOUNT) : json(route, 400, { error: "invalid_request" });
  }));
  await page.route("**/api/auth/me", guard((route) => {
    const auth = route.request().headers().authorization || "";
    seen.meAuth.push(auth);
    if (auth === `Bearer ${ACCOUNT.token}` && me === "valid") return json(route, 200, { signedIn: true, name: ACCOUNT.name, account: ACCOUNT.account });
    if (auth && me === "rejected") return json(route, 401, { error: "Sign in first." });
    if (auth && me === "outage") return json(route, 503, { error: "Couldn't check your sign-in just now." });
    if (auth && me === "unreachable") return route.abort("failed");
    return json(route, 200, { signedIn: false });
  }));
  await page.route("**/api/auth/link", guard((route) => json(route, 200, { ok: true })));
  await page.route("**/api/auth/native-logout", guard(async (route) => {
    const auth = route.request().headers().authorization || "";
    seen.logouts.push(auth);
    if (logoutGate) await logoutGate;
    if (logoutFails) return route.abort("failed");
    return logoutStatus === 200 ? json(route, 200, { ok: true }) : json(route, logoutStatus, { error: "x" });
  }));
  await page.route("**/api/community/overlay**", guard((route) => {
    seen.overlayAuth.push(route.request().headers().authorization || "");
    return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ generatedAt: 1, entries: {} }) });
  }));
  return seen;
}

// The page's own idea of being offline (what Native.auth.start and the account refresh read), which leaves the map alone.
const goOffline = (page) => page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));

async function open(page, path, options = {}) {
  await skipOnboarding(page);
  if (options.dark) await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
  await mockCowApi(page);
  await runAsNativeApp(page, options);
  const seen = await mockAuthApi(page, options.api);
  await gotoAndWaitForMap(page, path);
  return seen;
}

const sheetState = (page) => page.evaluate(() => new URL(window.__native.sheets[window.__native.sheets.length - 1].url).searchParams.get("nstate"));
const opened = (page) => page.evaluate(() => window.__native.opened);
const stateOf = (page) => page.evaluate(() => new URL(window.__native.opened[window.__native.opened.length - 1]).searchParams.get("nstate"));

test.describe("signing in from the native app", () => {
  test("signed out, Community offers sign-in; tapping it opens the system browser and returning signs the person in", async ({ page }) => {
    const seen = await open(page, "/community");
    const button = page.locator("#communityAccount [data-action='native-signin']");
    await expect(button).toHaveText("Sign in to take your coins with you");
    await expect(page.locator("#communityAccount a[href^='/api/auth/login']")).toHaveCount(0);
    await button.click();
    await expect(page.locator("#nativeSigninButton")).toHaveText("Signing in…");
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    const [url] = await opened(page);
    const login = new URL(url);
    expect(login.origin + login.pathname).toBe(`${PRODUCTION_ORIGIN}/api/auth/login`);
    expect(login.searchParams.get("native")).toBe("1");
    expect(login.searchParams.get("challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communitySignOut")).toBeVisible();
    expect(seen.exchanged).toHaveLength(1);
    expect(seen.exchanged[0].code).toBe("ONE");
    expect(seen.meAuth.at(-1)).toBe(`Bearer ${ACCOUNT.token}`);
    expect(await page.evaluate(() => JSON.parse(window.__native.secure["ff-native-session-v1"]).token)).toBe(ACCOUNT.token);
    expect(await page.evaluate(() => Object.keys(localStorage).some((key) => localStorage.getItem(key).includes("native.token")))).toBe(false);
  });

  test("signing in brings in what the account already reported, without opening Community", async ({ page }) => {
    await open(page, "/settings");
    let lists = 0;
    await page.route("**/api/community/overlay**", (route) => {
      const list = new URL(route.request().url()).searchParams.get("list");
      if (list) lists += 1;
      const body = list ? { generatedAt: 1, reports: [{ id: "otherdevicecheck00000001", kind: "place", status: "OPEN_CONFIRMED", target: "place:id:elsewhere", ts: Date.now(), outcome: "pending" }] } : { generatedAt: 1, entries: {} };
      return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(body) });
    });
    await page.locator("#settingsAccountBody [data-action='native-signin']").click();
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect.poll(() => page.evaluate(() => communityReadLocal()["place:id:elsewhere"]?.status)).toBe("OPEN_CONFIRMED");
    expect(lists).toBe(1);
  });

  test("a link with the wrong state does nothing, and closing the browser without finishing is a cancel with no error", async ({ page }) => {
    const seen = await open(page, "/community");
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    await page.evaluate(() => window.__deepLink("eppingforestfinds://auth?code=ONE&state=not-the-state-not-the-state"));
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    expect(seen.exchanged).toHaveLength(0);
    await page.evaluate(() => window.__browserClosedByUser());
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toHaveText("Sign in to take your coins with you");
    await expect(page.locator("#communityAccount .community-account-note")).toHaveCount(0);
  });

  test("Cancel while the browser is open puts the button back", async ({ page }) => {
    await open(page, "/community");
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await page.locator("#communityAccount [data-action='native-signin-cancel']").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    expect(await page.evaluate(() => window.__native.closed)).toBeGreaterThan(0);
  });

  test("a failed sign-in says so and Try again starts a new attempt", async ({ page }) => {
    await open(page, "/community");
    await page.locator("#communityAccount [data-action='native-signin']").click();
    const first = await stateOf(page);
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?error=failed&state=${state}`), first);
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("Sign-in didn’t work. Please try again.");
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect.poll(() => opened(page).then((urls) => urls.length)).toBe(2);
    expect(await stateOf(page)).not.toBe(first);
  });

  for (const [name, end] of [
    ["cancelling", (page) => page.locator("#settingsAccountBody [data-action='native-signin-cancel']").click()],
    ["failing", async (page) => page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?error=failed&state=${state}`), await stateOf(page))],
  ]) {
    test(`${name} sign-in from Settings does not announce "Signed out" to someone who never signed in`, async ({ page }) => {
      await open(page, "/settings");
      await page.locator("#settingsAccountBody [data-action='native-signin']").click();
      await expect(page.locator("#settingsAccountBody [data-action='native-signin-cancel']")).toBeFocused();
      await end(page);
      await expect(page.locator("#settingsSignIn")).toBeFocused();
      await expect(page.locator("#settingsAccountStatus")).toHaveText("");
    });
  }

  test("signing out from Settings announces it", async ({ page }) => {
    await open(page, "/settings", { stored: ACCOUNT });
    await page.locator("#settingsSignOut").click();
    await expect(page.locator("#settingsSignIn")).toBeFocused();
    await expect(page.locator("#settingsAccountStatus")).toHaveText("Signed out");
  });

  test("offline, sign-in says so and opens nothing", async ({ page }) => {
    await open(page, "/community");
    await goOffline(page);
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("You're offline. Sign in when you're back online.");
    expect(await opened(page)).toHaveLength(0);
  });

  test("the offline note goes when the network returns, and the normal sign-in button is back", async ({ page, context }) => {
    await open(page, "/community");
    await context.setOffline(true);
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("You're offline. Sign in when you're back online.");
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toHaveText("Try again");
    await context.setOffline(false);
    await expect(page.locator("#communityAccount .community-account-note")).toHaveCount(0);
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toHaveText("Sign in to take your coins with you");
    expect(await opened(page)).toHaveLength(0);
  });

  test("a keystore that answers after a sign-in has finished does not delete the new sign-in's stored token", async ({ page }) => {
    // The stored record is stale (expired), and its read is still outstanding while the person signs in.
    await open(page, "/community", { stored: { ...ACCOUNT, token: "old.token", expiresAt: Date.now() - 1000 }, holdRestore: true });
    await page.evaluate(() => window.Native.auth.start());
    const state = await stateOf(page);
    await page.evaluate((s) => window.__deepLink(`eppingforestfinds://auth?code=abc&state=${s}`), state);
    await expect.poll(() => page.evaluate(() => window.Native.auth.status)).toBe("signedIn");
    await expect.poll(() => page.evaluate(() => window.__native.secure["ff-native-session-v1"] || "")).toContain(ACCOUNT.token);
    await page.evaluate(() => window.__releaseRestore());
    // The late answer lands: Native.auth.ready (the restore, no longer racing the timeout) settles once it is handled.
    await page.evaluate(() => window.Native.auth.ready);
    const kept = await page.evaluate(() => window.__native.secure["ff-native-session-v1"] || "");
    expect(kept).toContain(ACCOUNT.token);
  });

  test("signing out offline sends nothing; the revoke goes once when the network returns and the queue empties", async ({ page, context }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await context.setOffline(true);
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    expect(seen.logouts).toEqual([]);
    expect(await page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(true);
    await context.setOffline(false);
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
    await expect.poll(() => page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(false);
    expect(seen.logouts).toHaveLength(1);
  });

  test("a revoke the server could not take stays queued and is tried again at the next launch", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT, api: { logoutStatus: 503 } });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect.poll(() => seen.logouts.length).toBe(1);
    expect(await page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(true);
    // Relaunch: the server accepts this time.
    await page.unroute("**/api/auth/native-logout");
    const later = [];
    await page.route("**/api/auth/native-logout", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      later.push(route.request().headers().authorization || "");
      return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ ok: true }) });
    });
    await page.reload();
    await expect.poll(() => later).toEqual([`Bearer ${ACCOUNT.token}`]);
    await expect.poll(() => page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(false);
  });

  for (const [status, leaves] of [[401, true], [404, false], [429, false]]) {
    test(`a revoke answered ${status} ${leaves ? "leaves the queue and is not retried" : "stays queued for the next launch"}`, async ({ page }) => {
      const seen = await open(page, "/community", { stored: ACCOUNT, api: { logoutStatus: status } });
      await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
      await page.locator("#communitySignOut").click();
      await expect.poll(() => seen.logouts.length).toBe(1);
      await expect.poll(() => page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(!leaves);
      await page.reload();
      await page.evaluate(() => window.Native.auth.ready);
      await expect.poll(() => seen.logouts.length).toBe(leaves ? 1 : 2);
      expect(await page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(!leaves);
    });
  }

  test("a secure store that cannot write the revoke queue still sends one revoke for the token being signed out", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT, failRevokeSet: true });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
    expect(await page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(false);
  });

  test("a revoke queue that cannot be read is not overwritten, and signing out still sends its own revoke", async ({ page }) => {
    const left = JSON.stringify([{ token: "left.over.token", expiresAt: Date.now() + 86400000 }]);
    await page.addInitScript(([revoke, session]) => { if (!sessionStorage.getItem("__secure")) sessionStorage.setItem("__secure", JSON.stringify({ "ff-native-revoke-v1": revoke, "ff-native-session-v1": session })); }, [left, JSON.stringify(ACCOUNT)]);
    const seen = await open(page, "/community", { failRevokeRead: true });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
    expect(await page.evaluate(() => window.__native.secure["ff-native-revoke-v1"])).toBe(left);
  });

  test("a revoke queue holding invalid data is replaced by the next sign-out instead of disabling the queue", async ({ page }) => {
    await page.addInitScript((session) => { if (!sessionStorage.getItem("__secure")) sessionStorage.setItem("__secure", JSON.stringify({ "ff-native-revoke-v1": "{not json", "ff-native-session-v1": session })); }, JSON.stringify(ACCOUNT));
    await open(page, "/community");
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await goOffline(page);
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect.poll(() => page.evaluate(() => { try { return JSON.parse(window.__native.secure["ff-native-revoke-v1"]).map((e) => e.token); } catch { return "invalid"; } })).toEqual([ACCOUNT.token]);
  });

  test("a secure store that never answers the revoke queue read still sends the revoke for the token being signed out", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT, hangRevokeRead: true });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    // A read is hung and its 4 s bound is held: nothing is sent while it is held. Then the test lets the time pass once.
    await page.waitForFunction(() => window.__revokeHung > 0 && window.__heldBounds() >= 1);
    expect(seen.logouts).toEqual([]);
    await page.evaluate(() => window.__fourSecondsPass());
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
  });

  test("a secure store that never answers a write of the revoke queue still sends the revoke for the token being signed out", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT, hangRevokeWrite: true });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    // The write is hung and its 4 s bound is held: nothing is sent while it is held. Then the test lets the time pass once.
    await page.waitForFunction(() => window.__revokeHung > 0 && window.__heldBounds() >= 1);
    expect(seen.logouts).toEqual([]);
    await page.evaluate(() => window.__fourSecondsPass());
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
  });

  test("a token queued while a flush is already sending is revoked by one further pass when the network returns", async ({ page }) => {
    const older = { token: "older.queued.token", expiresAt: Date.now() + 86400000 };
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page, { stored: ACCOUNT });
    await page.addInitScript(() => { AbortSignal.timeout = () => new AbortController().signal; });
    await page.addInitScript((entry) => { window.__native.secure["ff-native-revoke-v1"] = JSON.stringify([entry]); }, older);
    const seen = await mockAuthApi(page, { holdLogouts: true });
    await gotoAndWaitForMap(page, "/community");
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${older.token}`]);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    // Offline: signing out only queues the token. The launch flush is still waiting on the server for the older one.
    await goOffline(page);
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(window.__native.secure["ff-native-revoke-v1"] || "[]").map((e) => e.token))).toEqual([older.token, ACCOUNT.token]);
    await page.evaluate(() => { Object.defineProperty(navigator, "onLine", { get: () => true, configurable: true }); window.dispatchEvent(new Event("online")); });
    seen.releaseLogout();
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${older.token}`, `Bearer ${ACCOUNT.token}`]);
    await expect.poll(() => page.evaluate(() => window.__native.secure["ff-native-revoke-v1"] || "")).toBe("");
  });

  test("signing out while an earlier queued revoke is still being sent records the new token at once, and both are revoked afterwards", async ({ page }) => {
    const older = { token: "older.queued.token", expiresAt: Date.now() + 86400000 };
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page, { stored: ACCOUNT });
    // The held request must stay in flight however long the test takes: the app's own 8 s bound is not what is under test.
    await page.addInitScript(() => { AbortSignal.timeout = () => new AbortController().signal; });
    await page.addInitScript((entry) => { window.__native.secure["ff-native-revoke-v1"] = JSON.stringify([entry]); }, older);
    const seen = await mockAuthApi(page, { holdLogouts: true });
    await gotoAndWaitForMap(page, "/community");
    // The launch flush has sent the older token and the server has not answered yet.
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${older.token}`]);
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    // Both requests are still unanswered. Killed now, the new token would still be revoked at the next launch: it is already in the stored queue.
    await expect.poll(() => page.evaluate(() => JSON.parse(window.__native.secure["ff-native-revoke-v1"] || "[]").map((e) => e.token))).toEqual([older.token, ACCOUNT.token]);
    seen.releaseLogout();
    await expect.poll(() => seen.logouts).toEqual([`Bearer ${older.token}`, `Bearer ${ACCOUNT.token}`]);
    await expect.poll(() => page.evaluate(() => window.__native.secure["ff-native-revoke-v1"] || "")).toBe("");
    expect(seen.logouts).toHaveLength(2);
  });

  test("a queued revoke left from an earlier launch is sent at launch and then forgotten", async ({ page }) => {
    await page.addInitScript((entry) => { window.__preRevoke = JSON.stringify([entry]); }, { token: "left.over.token", expiresAt: Date.now() + 86400000 });
    await skipOnboarding(page);
    await mockCowApi(page);
    await runAsNativeApp(page);
    await page.addInitScript(() => { window.__native.secure["ff-native-revoke-v1"] = window.__preRevoke; });
    const seen = await mockAuthApi(page);
    await gotoAndWaitForMap(page, "/community");
    await expect.poll(() => seen.logouts).toEqual(["Bearer left.over.token"]);
    await expect.poll(() => page.evaluate(() => "ff-native-revoke-v1" in window.__native.secure)).toBe(false);
  });

  test("a remembered sign-in is restored at launch, and signing out revokes it and returns to the signed-out card", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect(page.locator("#inspectorType")).not.toContainText("Signed in as");
    expect(seen.logouts).toEqual([`Bearer ${ACCOUNT.token}`]);
    expect(await page.evaluate(() => "ff-native-session-v1" in window.__native.secure)).toBe(false);
  });

  test("signing out still signs out here when the server cannot be reached", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT, api: { logoutFails: true } });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.locator("#communitySignOut").click();
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    expect(await page.evaluate(() => "ff-native-session-v1" in window.__native.secure)).toBe(false);
  });

  test("a token the server rejects drops the app back to signed out, keeping the points on the device", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT, api: { me: "rejected" } });
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toBeVisible();
    await expect(page.locator("#inspectorType")).not.toContainText("Signed in as");
    await expect(page.locator(".community-contributions")).toBeVisible();
    expect(await page.evaluate(() => "ff-native-session-v1" in window.__native.secure)).toBe(false);
  });

  test("signing in and out from Settings by keyboard keeps the focus on the account control and says who is signed in", async ({ page }) => {
    await open(page, "/settings");
    await page.locator("#settingsSignIn").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#settingsAccountBody")).toContainText("Signing in…");
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#settingsSignOut")).toBeFocused();
    await expect(page.locator("#settingsAccountStatus")).toHaveText("Signed in as Sam Walker");
    await page.keyboard.press("Enter");
    await expect(page.locator("#settingsSignIn")).toBeFocused();
    await expect(page.locator("#settingsAccountStatus")).toHaveText("Signed out");
  });

  test("Settings signs in and out the same way, with no merge", async ({ page }) => {
    await open(page, "/settings");
    await page.locator("#settingsSignIn").click();
    await expect(page.locator("#settingsAccountBody")).toContainText("Signing in…");
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#settingsAccountBody")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#settingsMerge")).toHaveCount(0);
    await page.locator("#settingsSignOut").click();
    await expect(page.locator("#settingsSignIn")).toBeVisible();
  });

  test("signing in from Settings with an account outside the beta says so, from an answer asked for with that sign-in", async ({ page }) => {
    const asked = [];
    await page.route("**/api/features**", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      asked.push(route.request().headers().authorization || "");
      return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ community: false }) });
    });
    await open(page, "/settings");
    const body = page.locator("#settingsAccountBody");
    await page.locator("#settingsSignIn").click();
    await expect(body).toContainText("Signing in…");
    await expect(body).not.toContainText("This account is not in the beta.");
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(body).toContainText("This account is not in the beta. If you joined with a different one, sign out and sign in with that one.");
    expect(asked.at(-1)).toBe(`Bearer ${ACCOUNT.token}`);
    await page.locator("#settingsSignOut").click();
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await expect(body).not.toContainText("This account is not in the beta.");
  });

  test("the signed-in app's community overlay request carries the bearer token", async ({ page }) => {
    const seen = await open(page, "/community", { stored: ACCOUNT });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.evaluate(() => fetch("/api/community/overlay?me=x"));
    expect(seen.overlayAuth.length).toBeGreaterThanOrEqual(1);
    expect(seen.overlayAuth.every((value) => value === `Bearer ${ACCOUNT.token}`)).toBe(true);
  });

  test("once the link is back and the code is being traded, Signing in stays but Cancel is gone; then signed in shows at once", async ({ page }) => {
    const seen = await open(page, "/community", { api: { holdToken: true } });
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#communityAccount [data-action='native-signin-cancel']")).toBeVisible();
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#nativeSigninButton")).toHaveText("Signing in…");
    await expect(page.locator("#communityAccount [data-action='native-signin-cancel']")).toHaveCount(0);
    seen.releaseToken();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityAccount #nativeSigninButton")).toHaveCount(0);
  });

  for (const [label, me] of [["unreachable", "unreachable"], ["answering 503", "outage"]]) {
    test(`a remembered sign-in stays signed in, and keeps its token, when /me is ${label}`, async ({ page }) => {
      await open(page, "/community", { stored: ACCOUNT, api: { me } });
      await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
      await expect(page.locator("#communitySignOut")).toBeVisible();
      expect(await page.evaluate(() => "ff-native-session-v1" in window.__native.secure)).toBe(true);
    });
  }

  test("a rejected stored sign-in says once that it ended, and the next attempt clears the line", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT, api: { me: "rejected" } });
    const note = page.locator("#communityAccount .community-account-note");
    await expect(note).toHaveText("Your sign-in ended. Sign in again to keep your coins with you.");
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(note).toHaveCount(0);
  });
});

test.describe("deleting your account from the native app", () => {
  test("the signed-in app sends its token, then is signed out", async ({ page }) => {
    await open(page, "/settings", { stored: ACCOUNT });
    const sent = [];
    await page.route("**/api/auth/delete-account", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      sent.push(route.request().headers().authorization || "");
      return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ deleted: true }) });
    });
    await page.locator("#settingsAccount").getByRole("button", { name: "Delete account" }).click();
    await page.getByRole("button", { name: "Yes, delete it" }).click();
    await expect(page.locator("#settingsAccount")).toContainText("Your account has been deleted and you have been signed out.");
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    expect(sent).toEqual([`Bearer ${ACCOUNT.token}`]);
    await expect.poll(() => page.evaluate(() => "ff-native-session-v1" in window.__native.secure)).toBe(false);
  });
});

test.describe("signing in from the iOS app through the system sign-in sheet", () => {
  test("tapping sign in opens the system sheet, not the browser, and its callback signs the person in", async ({ page }) => {
    const seen = await open(page, "/community", { authSession: true });
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#nativeSigninButton")).toHaveText("Signing in…");
    expect(await opened(page)).toHaveLength(0);
    const [sheet] = await page.evaluate(() => window.__native.sheets);
    expect(sheet.callbackScheme).toBe("eppingforestfinds");
    expect(new URL(sheet.url).pathname).toBe("/api/auth/login");
    await page.evaluate((state) => window.__sheetDone(`eppingforestfinds://auth?code=CODE1&state=${state}`), await sheetState(page));
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communitySignOut")).toBeVisible();
    expect(seen.exchanged).toHaveLength(1);
    expect(seen.exchanged[0].code).toBe("CODE1");
    expect(seen.meAuth.at(-1)).toBe(`Bearer ${ACCOUNT.token}`);
    expect(await page.evaluate(() => JSON.parse(window.__native.secure["ff-native-session-v1"]).token)).toBe(ACCOUNT.token);
  });

  test("a sheet left open for five minutes is dismissed and says sign-in didn't work; one finished in time never does", async ({ page }) => {
    await open(page, "/community", { authSession: true });
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    await page.evaluate(() => window.__fiveMinutesPass());
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("Sign-in didn’t work. Please try again.");
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toHaveText("Try again");
    expect(await page.evaluate(() => window.__native.sheetCancels)).toBeGreaterThan(0);
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await page.evaluate((state) => window.__sheetDone(`eppingforestfinds://auth?code=CODE2&state=${state}`), await sheetState(page));
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await page.evaluate(() => window.__fiveMinutesPass());
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communityAccount .community-account-note")).toHaveCount(0);
  });

  test("cancelling the system sheet puts the button back with no error", async ({ page }) => {
    await open(page, "/community", { authSession: true });
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    await page.evaluate(() => window.__sheetFail("cancelled"));
    await expect(page.locator("#communityAccount [data-action='native-signin']")).toHaveText("Sign in to take your coins with you");
    await expect(page.locator("#communityAccount .community-account-note")).toHaveCount(0);
  });

  test("a sheet callback with the wrong state, or any other sheet error, says sign-in didn't work and Try again starts anew", async ({ page }) => {
    const seen = await open(page, "/community", { authSession: true });
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await page.evaluate(() => window.__sheetDone("eppingforestfinds://auth?code=ONE&state=not-the-state-not-the-state"));
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("Sign-in didn’t work. Please try again.");
    expect(seen.exchanged).toHaveLength(0);
    await page.locator("#communityAccount [data-action='native-signin']").click();
    await expect.poll(() => page.evaluate(() => window.__native.sheets.length)).toBe(2);
    await expect(page.locator("#communityAccount .community-account-note")).toHaveCount(0);
    await page.evaluate(() => window.__sheetFail("failed"));
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("Sign-in didn’t work. Please try again.");
  });
});

test.describe("native sign-in screens", () => {
  async function settled(page) {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }
  const startSignIn = (page, selector) => page.locator(selector).click();
  const failNow = async (page) => page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?error=failed&state=${state}`), await stateOf(page));
  const COMMUNITY_BUTTON = "#communityAccount [data-action='native-signin']";

  test("snapshot: native community signed out", async ({ page }) => {
    await open(page, "/community");
    await expect(page.locator(COMMUNITY_BUTTON)).toBeVisible();
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-signed-out.png", { fullPage: false });
  });

  test("snapshot: native community signing in", async ({ page }) => {
    await open(page, "/community");
    await startSignIn(page, COMMUNITY_BUTTON);
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    await expect(page.locator("#communityAccount [data-action='native-signin-cancel']")).toBeVisible();
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-signing-in.png", { fullPage: false });
  });

  test("snapshot: native community signing in, trading the code", async ({ page }) => {
    const seen = await open(page, "/community", { api: { holdToken: true } });
    await startSignIn(page, COMMUNITY_BUTTON);
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#nativeSigninButton")).toHaveText("Signing in…");
    await expect(page.locator("#nativeSigninButton")).toBeDisabled();
    await expect(page.locator("#communityAccount [data-action='native-signin-cancel']")).toHaveCount(0);
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-signing-in-exchanging.png", { fullPage: false });
    seen.releaseToken();
  });

  test("snapshot: native community sign-in failed", async ({ page }) => {
    await open(page, "/community");
    await startSignIn(page, COMMUNITY_BUTTON);
    await failNow(page);
    await expect(page.locator("#communityAccount .community-account-note")).toBeVisible();
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-sign-in-failed.png", { fullPage: false });
  });

  test("snapshot: native community sign-in offline", async ({ page }) => {
    await open(page, "/community");
    await goOffline(page);
    await startSignIn(page, COMMUNITY_BUTTON);
    await expect(page.locator("#communityAccount .community-account-note")).toHaveText("You're offline. Sign in when you're back online.");
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-sign-in-offline.png", { fullPage: false });
  });

  test("snapshot: native community sign-in ended", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT, api: { me: "rejected" } });
    await expect(page.locator("#communityAccount .community-account-note")).toContainText("Your sign-in ended");
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-sign-in-ended.png", { fullPage: false });
  });

  test("snapshot: native community signed in", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communitySignOut")).toBeVisible();
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-signed-in.png", { fullPage: false });
  });

  // The new controls reuse the web's classes and theme variables, so dark needs no CSS of its own; these shots hold that.
  test("snapshot: native community signed in dark", async ({ page }) => {
    await open(page, "/community", { stored: ACCOUNT, dark: true });
    await expect(page.locator("#inspectorType")).toContainText("Signed in as Sam Walker");
    await expect(page.locator("#communitySignOut")).toBeVisible();
    await settled(page);
    await expect(page).toHaveScreenshot("native-community-signed-in-dark.png", { fullPage: false });
  });

  test("snapshot: native settings signed out", async ({ page }) => {
    await open(page, "/settings");
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-signed-out.png");
  });

  test("snapshot: native settings signing in", async ({ page }) => {
    await open(page, "/settings");
    await startSignIn(page, "#settingsSignIn");
    await expect(page.locator("#settingsAccountBody [data-action='native-signin-cancel']")).toBeVisible();
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-signing-in.png");
  });

  test("snapshot: native settings signing in, trading the code", async ({ page }) => {
    const seen = await open(page, "/settings", { api: { holdToken: true } });
    await startSignIn(page, "#settingsSignIn");
    await page.evaluate((state) => window.__deepLink(`eppingforestfinds://auth?code=ONE&state=${state}`), await stateOf(page));
    await expect(page.locator("#settingsSignIn")).toHaveText("Signing in…");
    await expect(page.locator("#settingsSignIn")).toBeDisabled();
    await expect(page.locator("#settingsAccountBody [data-action='native-signin-cancel']")).toHaveCount(0);
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-signing-in-exchanging.png");
    seen.releaseToken();
  });

  test("snapshot: native settings sign-in failed", async ({ page }) => {
    await open(page, "/settings");
    await startSignIn(page, "#settingsSignIn");
    await failNow(page);
    await expect(page.locator("#settingsAccountBody .report-note")).toHaveText("Sign-in didn’t work. Please try again.");
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-sign-in-failed.png");
  });

  test("snapshot: native settings sign-in offline", async ({ page }) => {
    await open(page, "/settings");
    await goOffline(page);
    await startSignIn(page, "#settingsSignIn");
    await expect(page.locator("#settingsAccountBody .report-note")).toHaveText("You're offline. Sign in when you're back online.");
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-sign-in-offline.png");
  });

  test("snapshot: native settings signed in", async ({ page }) => {
    await open(page, "/settings", { stored: ACCOUNT });
    await expect(page.locator("#settingsAccountBody")).toContainText("Signed in as Sam Walker");
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-signed-in.png");
  });

  test("snapshot: native settings signed in dark", async ({ page }) => {
    await open(page, "/settings", { stored: ACCOUNT, dark: true });
    await expect(page.locator("#settingsAccountBody")).toContainText("Signed in as Sam Walker");
    await settled(page);
    await expect(page.locator("#settingsAccount")).toHaveScreenshot("native-settings-signed-in-dark.png");
  });
});
