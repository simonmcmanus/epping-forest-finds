/**
 * Native sign-in (server half): PKCE-style code handoff over eppingforestfinds://auth, then a bearer token.
 * See spec/spec-native.md "Native sign-in (server)".
 */
"use strict";

const test = require("node:test");
const holdClockMidHour = require("./helpers/hold-clock");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const auth = require("../netlify/functions/lib/auth-session.js");
const account = require("../netlify/functions/lib/community-account.js");
const login = require("../netlify/functions/auth-login.js");
const callback = require("../netlify/functions/auth-callback.js");
const meHandler = require("../netlify/functions/auth-me.js");
const linkHandler = require("../netlify/functions/auth-link.js");
const nativeToken = require("../netlify/functions/auth-native-token.js");
const nativeLogout = require("../netlify/functions/auth-native-logout.js");
const overlay = require("../netlify/functions/community-overlay.js");

const ROOT = path.join(__dirname, "..");
const KEY = "k".repeat(40);
const ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "client-id-1", AUTH0_CLIENT_SECRET: "client-secret-1", AUTH_SECRET: KEY };
const HOST = { host: "example.test", "x-forwarded-proto": "https" };
const DEVICE = "phone-device-1_padpadpadpadpadpadpadpad";

const VERIFIER = "v".repeat(43);
const challengeOf = (verifier) => crypto.createHash("sha256").update(verifier).digest("base64url");
const CHALLENGE = challengeOf(VERIFIER);
const NSTATE = "n".repeat(22);

function memoryStore({ failing = false } = {}) {
  const data = new Map();
  const guard = () => { if (failing) throw new Error("store down"); };
  return {
    async get(key) { guard(); return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async getStrict(key) { guard(); return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { guard(); data.set(key, JSON.parse(JSON.stringify(value))); },
    async putIfNew(key, value) { guard(); if (data.has(key)) return false; data.set(key, JSON.parse(JSON.stringify(value))); return true; },
    async list(prefix) { const keys = [...data.keys()].filter((k) => k.startsWith(prefix)); this.pulled += keys.length; return keys; },
    async delete(key) { data.delete(key); },
    // Paginated listing like @netlify/blobs: pulled counts the keys handed out so far.
    pulled: 0,
    async *pages(prefix, size = 1000) {
      const keys = [...data.keys()].filter((k) => k.startsWith(prefix));
      for (let i = 0; i < keys.length; i += size) { const page = keys.slice(i, i + size); this.pulled += page.length; yield page; }
    },
    has: (key) => data.has(key),
  };
}

async function withEnv(run, { fetchImpl, store = memoryStore() } = {}) {
  const saved = {};
  for (const name of Object.keys(ENV)) { saved[name] = process.env[name]; process.env[name] = ENV[name]; }
  const originalFetch = global.fetch;
  if (fetchImpl) global.fetch = async (url, options) => fetchImpl(String(url), options);
  for (const m of [login, callback, nativeToken, nativeLogout, meHandler, linkHandler, overlay]) if (m.setStore) m.setStore(store);
  try { return await run(store); } finally {
    global.fetch = originalFetch;
    for (const m of [login, callback, nativeToken, nativeLogout, meHandler, linkHandler, overlay]) if (m.setStore) m.setStore(null);
    for (const name of Object.keys(ENV)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

const providerOk = (user = { sub: "auth0|native1", name: "Sam Walker", picture: "https://img.example/p.png" }) => (url) => {
  if (url.endsWith("/oauth/token")) return { ok: true, status: 200, json: async () => ({ access_token: "tok-1" }) };
  if (url.endsWith("/userinfo")) return { ok: true, status: 200, json: async () => user };
  throw new Error(`unexpected ${url}`);
};
const providerDown = () => ({ ok: false, status: 500, json: async () => ({}) });

const cookiesOf = (r) => (r.multiValueHeaders && r.multiValueHeaders["Set-Cookie"]) || [];
const cookieNamed = (r, name) => cookiesOf(r).find((c) => c.startsWith(`${name}=`));
const nativeQuery = (extra = {}) => ({ native: "1", challenge: CHALLENGE, nstate: NSTATE, ...extra });

async function startNative(extra) {
  const result = await login.handler({ queryStringParameters: nativeQuery(extra), headers: HOST });
  const state = result.headers.Location ? new URL(result.headers.Location).searchParams.get("state") : null;
  return { result, state, cookie: result.statusCode === 302 ? cookieNamed(result, "ff_auth_state").split(";")[0] : null };
}

async function finishNative(fetchImpl = providerOk()) {
  const started = await startNative();
  return callback.handler({ queryStringParameters: { code: "c", state: started.state }, headers: { ...HOST, cookie: started.cookie } });
}

const codeOf = (result) => new URL(result.headers.Location).searchParams.get("code");
const exchange = (body, headers = {}) => nativeToken.handler({ httpMethod: "POST", headers: { ...HOST, ...headers }, body: JSON.stringify(body) });
const bearer = (token) => ({ authorization: `Bearer ${token}` });

async function signedInToken() {
  const result = await finishNative();
  const res = await exchange({ code: codeOf(result), verifier: VERIFIER });
  return JSON.parse(res.body);
}

// --- login -------------------------------------------------------------------------------------

test("native login with a valid challenge and state goes to the provider with the normal https callback", async () => {
  await withEnv(async () => {
    const { result } = await startNative();
    assert.strictEqual(result.statusCode, 302);
    const loc = new URL(result.headers.Location);
    assert.strictEqual(loc.host, "tenant.example.auth0.test");
    assert.strictEqual(loc.searchParams.get("redirect_uri"), "https://example.test/api/auth/callback");
  });
});

test("signing in from the app always shows the sign-in screen again; web sign-in is left as it was", async () => {
  await withEnv(async () => {
    const { result } = await startNative();
    assert.strictEqual(new URL(result.headers.Location).searchParams.get("prompt"), "login");
    const web = await login.handler({ queryStringParameters: { return: "/community" }, headers: HOST });
    assert.strictEqual(new URL(web.headers.Location).searchParams.has("prompt"), false);
  });
});

test("native login refuses a malformed challenge or state with a 400", async () => {
  await withEnv(async () => {
    const bad = [
      { challenge: "short" }, { challenge: `${CHALLENGE}x` }, { challenge: `${CHALLENGE.slice(1)}+` }, { challenge: undefined },
      { nstate: "a".repeat(15) }, { nstate: "a".repeat(65) }, { nstate: "ok_ok_ok_ok_ok_ok&x=1" }, { nstate: "ok_ok_ok_ok_ok_ok#frag" }, { nstate: undefined },
    ];
    for (const extra of bad) {
      const r = await login.handler({ queryStringParameters: { ...nativeQuery(), ...extra }, headers: HOST });
      assert.strictEqual(r.statusCode, 400, JSON.stringify(extra));
      assert.strictEqual(cookieNamed(r, "ff_auth_state"), undefined);
    }
  });
});

test("native login never combines with admin or merge and ignores any return address", async () => {
  await withEnv(async () => {
    for (const extra of [{ admin: "1" }, { merge: "1" }]) {
      assert.strictEqual((await login.handler({ queryStringParameters: nativeQuery(extra), headers: HOST })).statusCode, 400);
    }
    const started = await startNative({ return: "https://evil.example" });
    const sealed = auth.verify(started.cookie.split("=").slice(1).join("="), KEY);
    assert.strictEqual(sealed.native, true);
    assert.strictEqual(sealed.admin, undefined);
    assert.strictEqual(sealed.merge, undefined);
  });
});

// --- callback ----------------------------------------------------------------------------------

test("native callback hands a one-time code to the app scheme with the app's state and sets no cookie", async () => {
  await withEnv(async () => {
    const result = await finishNative();
    assert.strictEqual(result.statusCode, 302);
    const loc = new URL(result.headers.Location);
    assert.strictEqual(`${loc.protocol}//${loc.host}${loc.pathname}`, "eppingforestfinds://auth");
    assert.strictEqual(loc.searchParams.get("state"), NSTATE);
    assert.ok(loc.searchParams.get("code").length > 20);
    assert.strictEqual(result.headers["Cache-Control"], "no-store");
    assert.strictEqual(cookieNamed(result, "ff_session"), undefined, "no web session for a native sign-in");
  }, { fetchImpl: providerOk() });
});

test("native callback reports a provider failure to the app scheme with the app's state", async () => {
  await withEnv(async () => {
    const result = await finishNative();
    assert.strictEqual(result.headers.Location, `eppingforestfinds://auth?error=failed&state=${NSTATE}`);
    assert.strictEqual(cookieNamed(result, "ff_session"), undefined);
  }, { fetchImpl: providerDown });
});

test("native callback with a wrong provider state or a missing state cookie never redirects to the app scheme", async () => {
  await withEnv(async () => {
    const started = await startNative();
    const wrong = await callback.handler({ queryStringParameters: { code: "c", state: "forged" }, headers: { ...HOST, cookie: started.cookie } });
    const none = await callback.handler({ queryStringParameters: { code: "c", state: started.state }, headers: HOST });
    for (const r of [wrong, none]) assert.ok(!String(r.headers.Location).startsWith("eppingforestfinds:"), r.headers.Location);
  }, { fetchImpl: providerOk() });
});

// --- token exchange ----------------------------------------------------------------------------

test("the app exchanges the code and its verifier for a bearer token and account", async () => {
  await withEnv(async () => {
    const result = await finishNative();
    const res = await exchange({ code: codeOf(result), verifier: VERIFIER });
    assert.strictEqual(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.name, "Sam Walker");
    assert.strictEqual(body.picture, "https://img.example/p.png");
    assert.strictEqual(body.account, account.accountKey("auth0|native1"));
    assert.ok(body.expiresAt > Date.now() + 29 * 24 * 3600 * 1000);
    assert.ok(typeof body.token === "string" && !res.body.includes("auth0|native1"));
  }, { fetchImpl: providerOk() });
});

test("a code works once; replaying it fails", async () => {
  await withEnv(async () => {
    const code = codeOf(await finishNative());
    assert.strictEqual((await exchange({ code, verifier: VERIFIER })).statusCode, 200);
    const again = await exchange({ code, verifier: VERIFIER });
    assert.strictEqual(again.statusCode, 400);
    assert.deepStrictEqual(JSON.parse(again.body), { error: "invalid_request" });
  }, { fetchImpl: providerOk() });
});

test("every bad exchange is the same generic 400", async () => {
  await withEnv(async () => {
    const code = codeOf(await finishNative());
    const payload = auth.verify(code, KEY);
    const expired = auth.sign({ ...payload, exp: Date.now() - 1 }, KEY);
    const tampered = `${Buffer.from(JSON.stringify({ ...payload, sub: "auth0|someone-else" })).toString("base64url")}.${code.split(".")[1]}`;
    const wrongKind = auth.sign({ ...payload, kind: "native" }, KEY);
    const cases = [
      { code, verifier: "w".repeat(43) }, // wrong verifier
      { code, verifier: "short" }, { code, verifier: "v".repeat(129) }, { code, verifier: "v".repeat(42) + "!" },
      { code: expired, verifier: VERIFIER }, { code: tampered, verifier: VERIFIER }, { code: wrongKind, verifier: VERIFIER },
      { code: "garbage", verifier: VERIFIER }, { code: undefined, verifier: VERIFIER }, { code, verifier: undefined }, {},
    ];
    const seen = new Set();
    for (const c of cases) {
      const r = await exchange(c);
      assert.strictEqual(r.statusCode, 400, JSON.stringify(c));
      seen.add(r.body);
    }
    assert.strictEqual(seen.size, 1, "no oracle: all failures look identical");
    assert.strictEqual((await nativeToken.handler({ httpMethod: "POST", headers: HOST, body: "{not json" })).statusCode, 400);
    // A wrong verifier does not burn the code for the real app.
    assert.strictEqual((await exchange({ code, verifier: VERIFIER })).statusCode, 200);
  }, { fetchImpl: providerOk() });
});

test("the exchange fails closed when the store is unavailable", async () => {
  await withEnv(async () => {
    const code = codeOf(await finishNative());
    const down = memoryStore({ failing: true });
    nativeToken.setStore(down);
    assert.strictEqual((await exchange({ code, verifier: VERIFIER })).statusCode, 400);
  }, { fetchImpl: providerOk() });
});

test("native-token only answers POST", async () => {
  await withEnv(async () => {
    assert.strictEqual((await nativeToken.handler({ httpMethod: "GET", headers: HOST })).statusCode, 405);
  });
});

// --- bearer sessions ---------------------------------------------------------------------------

test("me and link accept the bearer token, and the cookie wins when both are sent", async () => {
  await withEnv(async () => {
    const { token } = await signedInToken();
    const me = JSON.parse((await meHandler.handler({ headers: bearer(token) })).body);
    assert.deepStrictEqual(me, { signedIn: true, name: "Sam Walker", picture: "https://img.example/p.png", account: account.accountKey("auth0|native1") });
    const link = await linkHandler.handler({ httpMethod: "POST", headers: bearer(token), body: JSON.stringify({ deviceId: DEVICE }) });
    assert.strictEqual(link.statusCode, 200);
    const cookieToken = auth.sign({ sub: "auth0|web", name: "Web", exp: Date.now() + 60000 }, KEY);
    const both = JSON.parse((await meHandler.handler({ headers: { cookie: `ff_session=${encodeURIComponent(cookieToken)}`, ...bearer(token) } })).body);
    assert.strictEqual(both.name, "Web");
  }, { fetchImpl: providerOk() });
});

test("the community overlay accepts the bearer token before and after sign-out", async () => {
  await withEnv(async (store) => {
    const { token } = await signedInToken();
    await linkHandler.handler({ httpMethod: "POST", headers: bearer(token), body: JSON.stringify({ deviceId: DEVICE }) });
    const other = "tablet-device-1_padpadpadpadpadpadpadpad";
    const ask = () => overlay.handler({ httpMethod: "GET", queryStringParameters: { me: other, list: "1" }, headers: bearer(token) });
    assert.deepStrictEqual(await account.devicesOfAccount(store, { sub: "auth0|native1" }), [DEVICE]);
    assert.strictEqual((await ask()).statusCode, 200);
    await nativeLogout.handler({ httpMethod: "POST", headers: bearer(token) });
    assert.strictEqual((await ask()).statusCode, 200);
  }, { fetchImpl: providerOk() });
});

test("kinds never cross: codes, state cookies and native tokens are not accepted where they do not belong", async () => {
  await withEnv(async () => {
    const live = Date.now() + 60000;
    const code = auth.sign({ kind: "native-code", sub: "auth0|x", name: "X", challenge: CHALLENGE, jti: "j", exp: live }, KEY);
    const native = auth.sign({ kind: "native", sub: "auth0|x", name: "X", jti: "j2", exp: live }, KEY);
    const stateCookie = auth.sign({ state: "s", ret: "/", sub: "auth0|x", exp: live }, KEY);
    const legacy = auth.sign({ sub: "auth0|x", name: "X", exp: live }, KEY);
    const asCookie = (t) => ({ cookie: `ff_session=${encodeURIComponent(t)}` });
    assert.strictEqual(auth.sessionFrom({ headers: asCookie(code) }), null);
    assert.strictEqual(auth.sessionFrom({ headers: asCookie(native) }), null, "a bearer token is not a cookie session");
    assert.strictEqual(auth.sessionFrom({ headers: asCookie(legacy) }).sub, "auth0|x", "existing cookie sessions still work");
    for (const t of [code, stateCookie, legacy, "junk"]) assert.strictEqual(auth.sessionFrom({ headers: bearer(t) }), null, "bearer must be kind native");
    assert.strictEqual(auth.sessionFrom({ headers: bearer(native) }).sub, "auth0|x");
    assert.strictEqual(auth.sessionFrom({ headers: { Authorization: `bearer ${native}` } }).sub, "auth0|x");
    assert.strictEqual(auth.sessionFrom({ headers: { authorization: `Basic ${native}` } }), null);
  });
});

test("an admin cookie is not a bearer token", async () => {
  await withEnv(async () => {
    const adminAuth = require("../netlify/functions/lib/admin-auth.js");
    const cookie = adminAuth.adminCookie({ sub: "auth0|admin", name: "A" }, true).split(";")[0];
    const value = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
    assert.strictEqual(auth.sessionFrom({ headers: bearer(value) }), null);
    assert.strictEqual(auth.sessionFrom({ headers: { cookie } }), null);
  });
});

// --- logout / revocation -----------------------------------------------------------------------

test("native logout revokes the token, so it reads as signed out everywhere", async () => {
  await withEnv(async () => {
    const { token } = await signedInToken();
    assert.strictEqual(JSON.parse((await meHandler.handler({ headers: bearer(token) })).body).signedIn, true);
    const out = await nativeLogout.handler({ httpMethod: "POST", headers: bearer(token) });
    assert.strictEqual(out.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(out.body), { ok: true });
    assert.deepStrictEqual(JSON.parse((await meHandler.handler({ headers: bearer(token) })).body), { signedIn: false });
    const link = await linkHandler.handler({ httpMethod: "POST", headers: bearer(token), body: JSON.stringify({ deviceId: DEVICE }) });
    assert.strictEqual(link.statusCode, 401);
    assert.strictEqual((await nativeLogout.handler({ httpMethod: "POST", headers: {} })).statusCode, 401);
  }, { fetchImpl: providerOk() });
});

test("when the revocation list cannot be read, /me says it cannot tell (503) rather than signed out, and link stays closed", async () => {
  await withEnv(async () => {
    const { token } = await signedInToken();
    const down = memoryStore({ failing: true });
    meHandler.setStore(down);
    linkHandler.setStore(down);
    const me = await meHandler.handler({ headers: bearer(token) });
    assert.strictEqual(me.statusCode, 503);
    assert.ok(JSON.parse(me.body).error);
    assert.strictEqual(JSON.parse(me.body).signedIn, undefined);
    assert.strictEqual((await linkHandler.handler({ httpMethod: "POST", headers: bearer(token), body: JSON.stringify({ deviceId: DEVICE }) })).statusCode, 401);
    // An anonymous visitor never touches the store, so a down store does not make it a 503.
    assert.deepStrictEqual(JSON.parse((await meHandler.handler({ headers: {} })).body), { signedIn: false });
  }, { fetchImpl: providerOk() });
});

// --- CORS --------------------------------------------------------------------------------------

async function loadEdge() {
  const source = fs.readFileSync(path.join(ROOT, "netlify", "edge-functions", "native-cors.js"), "utf8");
  return import(`data:text/javascript,${encodeURIComponent(source)}`);
}
const ctx = () => ({ next: async () => new Response("ok") });
const preflight = (handler, pathname, origin = "https://localhost") => handler(new Request(`https://www.eppingforestfinds.uk${pathname}`, {
  method: "OPTIONS",
  headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type, authorization, x-admin-key" },
}), ctx());

const NATIVE_AUTH_PATHS = ["/api/auth/native-token", "/api/auth/native-logout", "/api/auth/me", "/api/auth/link", "/api/auth/delete-account"];

const SESSION_READING_PATHS = ["/api/community/overlay", "/api/features", "/api/beta/redeem", "/api/track", "/api/community/leaderboard", "/api/community/name"];

test("a native preflight may send Authorization on the native auth paths and the endpoints that read the session, and nowhere else", async () => {
  const { default: handler } = await loadEdge();
  for (const p of NATIVE_AUTH_PATHS) {
    for (const origin of ["capacitor://localhost", "https://localhost"]) {
      const r = await preflight(handler, p, origin);
      assert.strictEqual(r.status, 204, p);
      assert.strictEqual(r.headers.get("access-control-allow-headers"), "Content-Type, Authorization", p);
      assert.strictEqual(r.headers.get("access-control-allow-origin"), origin);
      assert.strictEqual(r.headers.get("access-control-allow-credentials"), null);
    }
  }
  for (const p of SESSION_READING_PATHS) {
    const r = await preflight(handler, p);
    assert.strictEqual(r.headers.get("access-control-allow-headers"), "Content-Type, Authorization", p);
    assert.strictEqual(r.headers.get("access-control-allow-credentials"), null);
  }
  for (const p of ["/api/community/report", "/api/cows", "/.netlify/functions/report-missing-data"]) {
    assert.strictEqual((await preflight(handler, p)).headers.get("access-control-allow-headers"), "Content-Type", `${p} never gets Authorization`);
  }
});

test("login, callback, logout and admin routes are never opened to the native origins", async () => {
  const { default: handler } = await loadEdge();
  for (const p of ["/api/auth/login", "/api/auth/callback", "/api/auth/logout", "/api/auth/other", "/api/auth/me/../login"]) {
    const r = await preflight(handler, p);
    assert.strictEqual(r.headers.get("access-control-allow-origin"), null, p);
    assert.strictEqual(r.status, 200, `${p} passes through to the function`);
  }
  // netlify.toml is Netlify's own routing config and cannot be executed here, so what it opens is checked as text.
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  const blocks = toml.split("[[edge_functions]]").slice(1).filter((b) => /function = "native-cors"/.test(b));
  const wildcard = blocks.find((b) => /path = "\/api\/\*"/.test(b));
  assert.ok(/"\/api\/auth\/\*"/.test(wildcard) && /"\/api\/admin\/\*"/.test(wildcard), "the /api/* grant still excludes auth and admin");
  const openedAuth = blocks.map((b) => (b.match(/path = "([^"]+)"/) || [])[1]).filter((p) => p.startsWith("/api/auth/"));
  assert.deepStrictEqual(openedAuth.sort(), [...NATIVE_AUTH_PATHS].sort());
});

test("the new native auth endpoints are routed", () => {
  const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
  for (const name of ["native-token", "native-logout"]) {
    assert.ok(toml.includes(`from = "/api/auth/${name}"\n  to = "/.netlify/functions/auth-${name}"`), name);
  }
});

// --- open redirects ----------------------------------------------------------------------------

test("no user-supplied value can steer the app redirect", async () => {
  await withEnv(async () => {
    const started = await startNative({ return: "//evil.example" });
    const r = await callback.handler({ queryStringParameters: { code: "c", state: started.state }, headers: { ...HOST, cookie: started.cookie } });
    const loc = new URL(r.headers.Location);
    assert.strictEqual(loc.protocol, "eppingforestfinds:");
    assert.strictEqual(loc.host, "auth");
    assert.deepStrictEqual([...loc.searchParams.keys()].sort(), ["code", "state"]);
    assert.ok(!r.headers.Location.includes("evil"));
  }, { fetchImpl: providerOk() });
});

// --- rate limit and pruning --------------------------------------------------------------------

const IP = { "x-nf-client-connection-ip": "203.0.113.7" };

test("native-token answers 429 with Retry-After once one network has used its hourly exchanges, and a real exchange still works under the limit", async (t) => {
  holdClockMidHour(t);
  await withEnv(async () => {
    const result = await finishNative();
    const ok = await exchange({ code: codeOf(result), verifier: VERIFIER }, IP);
    assert.strictEqual(ok.statusCode, 200, "a legitimate exchange is never blocked");
    assert.ok(JSON.parse(ok.body).token);
    let last;
    for (let i = 0; i < 40; i++) {
      last = await exchange({ code: "junk", verifier: VERIFIER }, IP);
      if (last.statusCode === 429) break;
      assert.strictEqual(last.statusCode, 400);
    }
    assert.strictEqual(last.statusCode, 429);
    assert.ok(Number(last.headers["Retry-After"]) >= 1 && Number(last.headers["Retry-After"]) <= 3600);
    assert.doesNotMatch(last.body, /junk|token/);
    const other = await exchange({ code: "junk", verifier: VERIFIER }, { "x-nf-client-connection-ip": "198.51.100.9" });
    assert.strictEqual(other.statusCode, 400, "another network is unaffected");
  }, { fetchImpl: providerOk() });
});

test("native-token still exchanges when the rate-limit store cannot be reached (the code store fails closed on its own)", async () => {
  await withEnv(async () => {
    const result = await finishNative();
    const store = memoryStore();
    const flaky = { ...store, get: async () => { throw new Error("down"); } };
    nativeToken.setStore(flaky);
    const res = await exchange({ code: codeOf(result), verifier: VERIFIER }, IP);
    assert.strictEqual(res.statusCode, 200);
  }, { fetchImpl: providerOk() });
});

test("the scheduled prune deletes expired native code and revocation records and keeps unexpired and unrelated ones", async () => {
  const prune = require("../netlify/functions/auth-native-prune-scheduled.js");
  const store = memoryStore();
  const now = 1_700_000_000_000;
  await store.put("native-code-used/old", { exp: now - 1 });
  await store.put("native-code-used/live", { exp: now + 60_000 });
  await store.put("native-revoked/old", { exp: now - 5000 });
  await store.put("native-revoked/live", { exp: now + 86_400_000 });
  await store.put("native-revoked/odd", { nothing: true });
  await store.put("native-revoked/null", null);
  await store.put("report-rate", { hour: 1 });
  const summary = await prune.pruneNativeRecords(store, now);
  assert.strictEqual(summary.deleted, 2);
  assert.ok(!store.has("native-code-used/old") && !store.has("native-revoked/old"));
  assert.ok(store.has("native-code-used/live") && store.has("native-revoked/live"));
  assert.ok(store.has("native-revoked/odd") && store.has("native-revoked/null"), "malformed records are left alone, never guessed at");
  assert.ok(store.has("report-rate"));
});

test("the scheduled prune survives a failing delete or read and still removes the rest", async () => {
  const prune = require("../netlify/functions/auth-native-prune-scheduled.js");
  const store = memoryStore();
  const now = 1_700_000_000_000;
  await store.put("native-code-used/a", { exp: now - 1 });
  await store.put("native-code-used/b", { exp: now - 1 });
  const realDelete = store.delete;
  store.delete = async (key) => { if (key.endsWith("/a")) throw new Error("boom"); return realDelete(key); };
  const realGet = store.get;
  store.get = async (key) => { if (key.endsWith("/c")) throw new Error("boom"); return realGet(key); };
  await store.put("native-code-used/c", { exp: now - 1 });
  const summary = await prune.pruneNativeRecords(store, now);
  assert.strictEqual(summary.deleted, 1);
  assert.ok(store.has("native-code-used/a") && store.has("native-code-used/c") && !store.has("native-code-used/b"));
});

test("the scheduled prune still reaches expired records of one prefix behind more than 2000 unexpired ones of the other", async () => {
  const prune = require("../netlify/functions/auth-native-prune-scheduled.js");
  const store = memoryStore();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 2100; i += 1) await store.put(`native-code-used/live${i}`, { exp: now + 60_000 });
  await store.put("native-revoked/old", { exp: now - 1 });
  const summary = await prune.pruneNativeRecords(store, now);
  assert.strictEqual(summary.deleted, 1);
  assert.ok(!store.has("native-revoked/old"));
});

test("the scheduled prune deletes at most 2000 expired records per run", async () => {
  const prune = require("../netlify/functions/auth-native-prune-scheduled.js");
  const store = memoryStore();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 2300; i += 1) await store.put(`native-revoked/old${i}`, { exp: now - 1 });
  const summary = await prune.pruneNativeRecords(store, now);
  assert.strictEqual(summary.deleted, 2000);
});

test("the scheduled prune stops listing and reading once it has looked at 20000 keys", async () => {
  const prune = require("../netlify/functions/auth-native-prune-scheduled.js");
  const store = memoryStore();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 12000; i += 1) await store.put(`native-code-used/live${i}`, { exp: now + 60_000 });
  for (let i = 0; i < 12000; i += 1) await store.put(`native-revoked/live${i}`, { exp: now + 60_000 });
  let reads = 0;
  const realGet = store.get;
  store.get = async (key) => { reads += 1; return realGet(key); };
  const summary = await prune.pruneNativeRecords(store, now);
  assert.deepStrictEqual(summary, { scanned: 20000, deleted: 0 });
  assert.strictEqual(reads, 20000);
  assert.ok(store.pulled <= 20000 + 2000, `listing pulled ${store.pulled} keys, expected to stop near the 20000 scan cap`);
});
