/**
 * Community sign-in (netlify/functions/lib/auth-session.js and lib/community-account.js).
 *
 * The provider does the login; these tests cover what we own: the signed cookie, the same-site
 * return path, the display name that never shows an email address, and how several anonymous
 * devices add up under one account.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const auth = require("../netlify/functions/lib/auth-session.js");
const account = require("../netlify/functions/lib/community-account.js");

const KEY = "k".repeat(40);

function memoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
    has: (key) => data.has(key),
  };
}

test("a signed token verifies with the same key and is rejected with another", () => {
  const token = auth.sign({ sub: "auth0|1", exp: Date.now() + 1000 }, KEY);
  assert.strictEqual(auth.verify(token, KEY).sub, "auth0|1");
  assert.strictEqual(auth.verify(token, "x".repeat(40)), null);
});

test("a tampered token is rejected, even with the signature kept", () => {
  const token = auth.sign({ sub: "auth0|1", exp: Date.now() + 1000 }, KEY);
  const [, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "auth0|2", exp: Date.now() + 1000 })).toString("base64url");
  assert.strictEqual(auth.verify(`${forged}.${mac}`, KEY), null);
});

test("an expired token is rejected", () => {
  const token = auth.sign({ sub: "auth0|1", exp: 1000 }, KEY);
  assert.strictEqual(auth.verify(token, KEY, 2000), null);
});

test("garbage and missing tokens are rejected without throwing", () => {
  for (const token of [undefined, "", "nodot", ".", "a.b", 42]) assert.strictEqual(auth.verify(token, KEY), null);
  assert.strictEqual(auth.verify(auth.sign({ sub: "x", exp: Date.now() + 1000 }, KEY), undefined), null);
});

test("sign-in only returns to a same-site path", () => {
  assert.strictEqual(auth.safeReturnPath("/community"), "/community");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "community", "", undefined]) {
    assert.strictEqual(auth.safeReturnPath(bad), "/community", `refused ${bad}`);
  }
});

test("a session is read from the cookie header only when the config is set", () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { AUTH0_DOMAIN: "a.example", AUTH0_CLIENT_ID: "id", AUTH0_CLIENT_SECRET: "s", AUTH_SECRET: KEY });
    const token = auth.sign({ sub: "auth0|9", name: "Sam", exp: Date.now() + 1000 }, KEY);
    const event = { headers: { Cookie: `other=1; ff_session=${encodeURIComponent(token)}` } };
    assert.strictEqual(auth.sessionFrom(event).name, "Sam");
    assert.strictEqual(auth.sessionFrom({ headers: {} }), null);
    delete process.env.AUTH0_DOMAIN;
    assert.strictEqual(auth.sessionFrom(event), null, "unconfigured deploys are anonymous, not errors");
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("an email address is never shown as the display name", () => {
  assert.strictEqual(auth.displayName({ name: "Sam Walker" }), "Sam Walker");
  assert.strictEqual(auth.displayName({ name: "sam@example.com", nickname: "sam" }), "sam");
  assert.strictEqual(auth.displayName({ name: "sam@example.com" }), "Walker");
  assert.strictEqual(auth.displayName({}), "Walker");
});

test("the account key hides the provider id and is stable", () => {
  const key = account.accountKey("google-oauth2|12345");
  assert.strictEqual(key, account.accountKey("google-oauth2|12345"));
  assert.ok(!key.includes("google"));
  assert.notStrictEqual(key, account.accountKey("google-oauth2|12346"));
});

test("linking a device is idempotent and a device belongs to one account only", async () => {
  const store = memoryStore();
  assert.deepStrictEqual(await account.linkDevice(store, "a", "device-one-1"), { ok: true });
  assert.deepStrictEqual(await account.linkDevice(store, "a", "device-one-1"), { ok: true });
  assert.deepStrictEqual(await store.list("accountdevices/a/"), ["accountdevices/a/device-one-1"]);
  const other = await account.linkDevice(store, "b", "device-one-1");
  assert.strictEqual(other.ok, false);
  assert.strictEqual(other.status, 409);
});

test("an account stops taking devices at its cap", async () => {
  const store = memoryStore();
  for (let i = 0; i < account.MAX_DEVICES_PER_ACCOUNT; i++) await account.linkDevice(store, "a", `device-${i}-xxxx`);
  const refused = await account.linkDevice(store, "a", "device-extra-xxxx");
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.status, 409);
});

test("a request reads all of an account's devices only when it names one of them", async () => {
  const store = memoryStore();
  await account.linkDevice(store, account.accountKey("auth0|1"), "phone-device-1");
  await account.linkDevice(store, account.accountKey("auth0|1"), "laptop-device-1");
  const session = { sub: "auth0|1" };
  assert.deepStrictEqual((await account.devicesForRequest(store, "phone-device-1", session)).sort(), ["laptop-device-1", "phone-device-1"]);
  assert.deepStrictEqual(await account.devicesForRequest(store, "stranger-device-1", session), ["stranger-device-1"]);
  assert.deepStrictEqual(await account.devicesForRequest(store, "phone-device-1", null), ["phone-device-1"]);
});

test("scores from several devices add up, keeping the newest snapshot time", () => {
  const merged = account.mergeScores([
    { points: 5, reports: 2, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 100 },
    { points: 3, reports: 1, verified: 0, confirmed: 2, validated: 1, fixed: 0, generatedAt: 200 },
  ]);
  assert.strictEqual(merged.points, 8);
  assert.strictEqual(merged.reports, 3);
  assert.strictEqual(merged.confirmed, 2);
  assert.strictEqual(merged.generatedAt, 200);
});

// --- Linking ownership, and one account as one voice ---
const consensus = require("../netlify/functions/lib/community-consensus.js");
const links = require("../netlify/functions/lib/community-links.js");
const rateLimit = require("../netlify/functions/lib/report-rate-limit.js");

// A store whose every call yields, so concurrent callers really interleave. `delays` can hold a call back.
function slowStore({ failPut } = {}) {
  const data = new Map();
  const tick = (n = 1) => new Promise((resolve) => setTimeout(resolve, n));
  return {
    data,
    async get(key) { await tick(); return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) {
      await tick();
      if (failPut && failPut(key)) throw new Error("store down");
      data.set(key, JSON.parse(JSON.stringify(value)));
    },
    async list(prefix) { await tick(); return [...data.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

test("two accounts linking the same device at once end with exactly one owner, and the other can never read it", async () => {
  for (const [delayA, delayB] of [[0, 0], [0, 3], [3, 0], [1, 2], [2, 1]]) {
    const store = slowStore();
    const A = account.accountKey("auth0|a");
    const B = account.accountKey("auth0|b");
    const later = (ms, fn) => new Promise((resolve) => setTimeout(resolve, ms)).then(fn);
    await Promise.all([
      later(delayA, () => account.linkDevice(store, A, "contested-device")),
      later(delayB, () => account.linkDevice(store, B, "contested-device")),
    ]);
    const owner = (await store.get("devicelink/contested-device")).account;
    assert.ok(owner === A || owner === B, "one authoritative owner");
    const ownerSub = owner === A ? "auth0|a" : "auth0|b";
    const otherSub = owner === A ? "auth0|b" : "auth0|a";
    // Both accounts may hold a marker (a link that lost the race can still write one), but only the owner's
    // account reads the device as part of its set; the other gets nothing from it.
    assert.deepStrictEqual(await account.devicesForRequest(store, "contested-device", { sub: ownerSub }), ["contested-device"]);
    assert.deepStrictEqual(await account.devicesForRequest(store, "contested-device", { sub: otherSub }), [], "the account that lost the race gets none of that device");
    await store.put(`accountdevices/${account.accountKey(otherSub)}/phantom-device-1`, {});
    const otherSet = await account.devicesForRequest(store, "contested-device", { sub: otherSub });
    assert.ok(!otherSet.includes("phantom-device-1") || otherSet.length === 1, "a marker without the owner record is never trusted");
    const ownerSet = await account.devicesForRequest(store, "contested-device", { sub: ownerSub });
    assert.ok(ownerSet.includes("contested-device"));
  }
});

test("a stray marker is not trusted: a device owned by someone else is not returned", async () => {
  const store = slowStore();
  const A = account.accountKey("auth0|a");
  await store.put(`accountdevices/${A}/phone-device-1`, {});
  await store.put(`accountdevices/${A}/stolen-device-1`, {});
  await store.put("devicelink/phone-device-1", { account: A });
  await store.put("devicelink/stolen-device-1", { account: "someone-else" });
  assert.deepStrictEqual(await account.devicesForRequest(store, "phone-device-1", { sub: "auth0|a" }), ["phone-device-1"]);
  assert.deepStrictEqual(await account.devicesForRequest(store, "stolen-device-1", { sub: "auth0|a" }), ["phone-device-1"], "someone else's device is never returned; the account sees only its own");
});

test("a signed-in account never reads a device that belongs to another account, and an anonymous caller still reads the device alone", async () => {
  const store = slowStore();
  const A = account.accountKey("auth0|a");
  const B = account.accountKey("auth0|b");
  await account.linkDevice(store, A, "shared-browser-1");
  await account.linkDevice(store, B, "bobs-phone-0001");
  assert.strictEqual((await account.linkDevice(store, B, "shared-browser-1")).status, 409, "B cannot take A's device");
  assert.deepStrictEqual(await account.devicesForRequest(store, "shared-browser-1", { sub: "auth0|b" }), ["bobs-phone-0001"], "B asking about A's device gets only B's own devices");
  assert.deepStrictEqual(await account.devicesForRequest(store, "shared-browser-1", { sub: "auth0|a" }), ["shared-browser-1"], "A still reads it");
  assert.deepStrictEqual(await account.devicesForRequest(store, "shared-browser-1", null), ["shared-browser-1"], "no session: the device alone, as before");
  const nobody = account.accountKey("auth0|c");
  assert.deepStrictEqual(await account.devicesForRequest(store, "shared-browser-1", { sub: "auth0|c" }), [], "an account with no devices of its own gets nothing from someone else's");
  assert.ok(nobody);
  assert.deepStrictEqual(await account.devicesForRequest(store, "unowned-device-1", { sub: "auth0|c" }), ["unowned-device-1"], "an unowned device is read alone until it is linked");
});

test("a failure between the two writes leaves the device owned but not a member, and linking again finishes the job", async () => {
  let fail = true;
  const store = slowStore({ failPut: (key) => fail && key.startsWith("accountdevices/") });
  const A = account.accountKey("auth0|a");
  await assert.rejects(account.linkDevice(store, A, "half-linked-1"), /store down/);
  assert.deepStrictEqual(await store.get("devicelink/half-linked-1"), { account: A }, "the owner record was written first");
  assert.deepStrictEqual(await store.list(`accountdevices/${A}/`), []);
  assert.strictEqual((await account.linkDevice(store, account.accountKey("auth0|b"), "half-linked-1")).status, 409, "nobody else can take it meanwhile");
  fail = false;
  assert.deepStrictEqual(await account.linkDevice(store, A, "half-linked-1"), { ok: true });
  assert.deepStrictEqual(await store.list(`accountdevices/${A}/`), [`accountdevices/${A}/half-linked-1`]);
});

test("concurrent links of different devices to one account all stick: there is no shared list to overwrite", async () => {
  const store = slowStore();
  const A = account.accountKey("auth0|a");
  const devices = ["device-aaaa-1", "device-bbbb-2", "device-cccc-3", "device-dddd-4", "device-eeee-5"];
  await Promise.all(devices.map((d) => account.linkDevice(store, A, d)));
  assert.strictEqual((await store.list(`accountdevices/${A}/`)).length, devices.length);
  assert.deepStrictEqual((await account.devicesForRequest(store, "device-cccc-3", { sub: "auth0|a" })).sort(), [...devices].sort());
});

test("owners are read from the owner records, with nothing stored for unlinked devices", async () => {
  const store = slowStore();
  await store.put("devicelink/phone-device-1", { account: "acct-1" });
  await store.put("accountdevices/acct-1/phone-device-1", {});
  const owners = await links.loadDeviceOwners(store);
  assert.strictEqual(owners["phone-device-1"], "acct-1");
  assert.strictEqual(owners["laptop-device-1"], undefined);
  assert.deepStrictEqual(await links.loadDeviceOwners({ list() { throw new Error("down"); }, get() {} }), Object.create(null), "a failing store means no merging, not a failing rebuild");
});

function treeReport(id, deviceId, status = "VERIFIED", extra = {}) {
  return { id, deviceId, kind: "tree", target: "tree:42", status, targetLat: 51.64, targetLon: 0.01, lat: 51.64, lon: 0.01, ts: 1, ...extra };
}

test("devices linked to one account are one voice: they cannot confirm each other's checks", () => {
  const reports = [treeReport("report-0001", "phone-device-1"), treeReport("report-0002", "laptop-device-1")];
  const alone = consensus.computeCommunityState(reports);
  assert.strictEqual(alone.overlay["tree:42"].s, "confirmed", "anonymous devices are separate voices");
  const owners = { "phone-device-1": "acct-1", "laptop-device-1": "acct-1" };
  const linked = consensus.computeCommunityState(reports, [], owners);
  assert.strictEqual(linked.overlay["tree:42"].s, "verified", "one account is one voice");
  assert.strictEqual(linked.overlay["tree:42"].n, 1);
  const bonus = Object.values(linked.scores).reduce((sum, score) => sum + score.confirmed, 0);
  assert.strictEqual(bonus, 0, "no confirmed-by-others bonus between one person's own devices");
  const third = consensus.computeCommunityState([...reports, treeReport("report-0003", "stranger-device-1")], [], owners);
  assert.strictEqual(third.overlay["tree:42"].s, "confirmed", "a different person still confirms it");
});

test("several linked devices cannot make a tree 'questioned' on their own", () => {
  const reports = ["phone-device-1", "laptop-device-1", "tablet-device-1"].map((d, i) => treeReport(`report-q${i}-xx`, d, "NOT_HERE"));
  const owners = { "phone-device-1": "acct-1", "laptop-device-1": "acct-1", "tablet-device-1": "acct-1" };
  assert.strictEqual(consensus.computeCommunityState(reports).overlay["tree:42"].s, "questioned");
  assert.strictEqual(consensus.computeCommunityState(reports, [], owners).overlay["tree:42"], undefined, "one voice is not two agreeing people");
  const withOther = consensus.computeCommunityState([...reports, treeReport("report-q9-xx", "stranger-device-1", "NOT_HERE")], [], owners);
  assert.strictEqual(withOther.overlay["tree:42"].s, "questioned");
});

test("a signed-in account's linked devices share one reporting allowance", async () => {
  const store = memoryStore();
  const limits = { perIp: 100, perDevice: 2, global: 100 };
  const send = (deviceId) => rateLimit.checkRateLimit(store, { ip: "", deviceId, account: "acct-1", limits });
  assert.strictEqual((await send("phone-device-1")).ok, true);
  assert.strictEqual((await send("laptop-device-1")).ok, true);
  assert.strictEqual((await send("tablet-device-1")).ok, false, "a third device on the same account gets nothing extra");
});

// --- The OAuth handlers themselves (auth-login, auth-callback, auth-logout, auth-link, auth-me) ---
const login = require("../netlify/functions/auth-login.js");
const callback = require("../netlify/functions/auth-callback.js");
const logout = require("../netlify/functions/auth-logout.js");
const linkHandler = require("../netlify/functions/auth-link.js");
const meHandler = require("../netlify/functions/auth-me.js");
const nameHandler = require("../netlify/functions/auth-name.js");
const usernames = require("../netlify/functions/lib/community-username.js");

// The handlers that now keep a display name never touch disk in these tests: each one reads and writes this
// store unless a test hands in its own.
const ambientStore = memoryStore();
for (const handler of [callback, meHandler, nameHandler]) handler.setStore(ambientStore);

const AUTH_ENV = { AUTH0_DOMAIN: "tenant.example.auth0.test", AUTH0_CLIENT_ID: "client-id-1", AUTH0_CLIENT_SECRET: "client-secret-1", AUTH_SECRET: KEY };

async function withAuthEnv(run, { env = AUTH_ENV, fetchImpl } = {}) {
  const saved = {};
  for (const name of Object.keys(AUTH_ENV)) saved[name] = process.env[name];
  const originalFetch = global.fetch;
  const calls = [];
  for (const name of Object.keys(AUTH_ENV)) delete process.env[name];
  Object.assign(process.env, env);
  if (fetchImpl) global.fetch = async (url, options = {}) => { calls.push({ url: String(url), options }); return fetchImpl(String(url), options); };
  try {
    return await run(calls);
  } finally {
    global.fetch = originalFetch;
    for (const name of Object.keys(AUTH_ENV)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  }
}

const HOST = { host: "example.test", "x-forwarded-proto": "https" };
const cookiesOf = (result) => (result.multiValueHeaders && result.multiValueHeaders["Set-Cookie"]) || [];
const cookieNamed = (result, name) => cookiesOf(result).find((c) => c.startsWith(`${name}=`));
const cookieValue = (cookie) => decodeURIComponent(cookie.split(";")[0].slice(cookie.indexOf("=") + 1));

// Runs a login and returns what the browser would hold: the state value and the signed state cookie.
async function startLogin(returnTo = "/community") {
  const result = await login.handler({ queryStringParameters: { return: returnTo }, headers: HOST });
  const location = new URL(result.headers.Location);
  const stateCookie = cookieNamed(result, "ff_auth_state");
  return { result, location, state: location.searchParams.get("state"), stateCookie };
}
const callbackEvent = (query, cookie) => ({ queryStringParameters: query, headers: { ...HOST, ...(cookie ? { cookie } : {}) } });
const providerOk = (user = { sub: "auth0|abc123", name: "Sam Walker" }) => (url) => {
  if (url.endsWith("/oauth/token")) return { ok: true, status: 200, json: async () => ({ access_token: "tok-1" }) };
  if (url.endsWith("/userinfo")) return { ok: true, status: 200, json: async () => user };
  throw new Error(`unexpected ${url}`);
};
const failed = (result) => result.headers.Location === "/community?signin=failed";

test("login without configuration answers 503 and starts nothing", async () => {
  await withAuthEnv(async () => {
    const result = await login.handler({ queryStringParameters: {}, headers: HOST });
    assert.strictEqual(result.statusCode, 503);
    assert.strictEqual(cookiesOf(result).length, 0);
  }, { env: {} });
  await withAuthEnv(async () => {
    const result = await login.handler({ queryStringParameters: {}, headers: HOST });
    assert.strictEqual(result.statusCode, 503, "a secret under 32 characters counts as not configured");
  }, { env: { ...AUTH_ENV, AUTH_SECRET: "short" } });
});

test("login redirects to the provider with a fresh state that is also in a signed, short-lived, HttpOnly cookie", async () => {
  await withAuthEnv(async () => {
    const first = await startLogin("/community");
    assert.strictEqual(first.result.statusCode, 302);
    assert.strictEqual(first.location.origin, "https://tenant.example.auth0.test");
    assert.strictEqual(first.location.pathname, "/authorize");
    assert.strictEqual(first.location.searchParams.get("response_type"), "code");
    assert.strictEqual(first.location.searchParams.get("client_id"), "client-id-1");
    assert.strictEqual(first.location.searchParams.get("redirect_uri"), "https://example.test/api/auth/callback");
    assert.strictEqual(first.location.searchParams.get("scope"), "openid profile");
    assert.ok(first.state && first.state.length >= 16);
    const attributes = first.stateCookie.split(";").map((p) => p.trim());
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=600"]) assert.ok(attributes.includes(attribute), `state cookie has ${attribute}`);
    const payload = auth.verify(cookieValue(first.stateCookie), KEY);
    assert.strictEqual(payload.state, first.state);
    assert.strictEqual(payload.ret, "/community");
    const second = await startLogin();
    assert.notStrictEqual(second.state, first.state, "every sign-in gets its own state");
  });
});

test("login remembers only a same-site return path", async () => {
  await withAuthEnv(async () => {
    const own = await startLogin("/community#top");
    assert.strictEqual(auth.verify(cookieValue(own.stateCookie), KEY).ret, "/community#top");
    for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example"]) {
      const attempt = await startLogin(bad);
      assert.strictEqual(auth.verify(cookieValue(attempt.stateCookie), KEY).ret, "/community", `${bad} falls back to /community`);
    }
  });
});

test("sign-in never returns to a path carrying a control character, even after a leading slash", async () => {
  await withAuthEnv(async () => {
    for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\x00community", "/community\x0a", "/\x7fcommunity"]) {
      const attempt = await startLogin(bad);
      assert.strictEqual(auth.verify(cookieValue(attempt.stateCookie), KEY).ret, "/community", `${JSON.stringify(bad)} falls back to /community`);
      assert.strictEqual(auth.safeReturnPath(bad), "/community", `${JSON.stringify(bad)} is not a safe return path`);
    }
  });
});

test("callback: a good sign-in exchanges the code, sets a signed session cookie and returns to where it started", async () => {
  await withAuthEnv(async (calls) => {
    const { state, stateCookie } = await startLogin("/community");
    const result = await callback.handler(callbackEvent({ code: "code-1", state }, `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`));
    assert.strictEqual(result.statusCode, 302);
    assert.strictEqual(result.headers.Location, "/community");
    const [tokenCall, profileCall] = calls;
    assert.strictEqual(tokenCall.url, "https://tenant.example.auth0.test/oauth/token");
    assert.strictEqual(tokenCall.options.method, "POST");
    assert.deepStrictEqual(JSON.parse(tokenCall.options.body), {
      grant_type: "authorization_code", client_id: "client-id-1", client_secret: "client-secret-1", code: "code-1", redirect_uri: "https://example.test/api/auth/callback",
    });
    assert.strictEqual(profileCall.url, "https://tenant.example.auth0.test/userinfo");
    assert.strictEqual(profileCall.options.headers.Authorization, "Bearer tok-1");
    const session = cookieNamed(result, "ff_session");
    const attributes = session.split(";").map((p) => p.trim());
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", `Max-Age=${auth.SESSION_MS / 1000}`]) assert.ok(attributes.includes(attribute), `session cookie has ${attribute}`);
    const payload = auth.verify(cookieValue(session), KEY);
    assert.strictEqual(payload.sub, "auth0|abc123");
    assert.strictEqual(payload.name, "Sam Walker");
    assert.ok(payload.exp > Date.now() && payload.exp <= Date.now() + auth.SESSION_MS + 1000);
    assert.deepStrictEqual(Object.keys(payload).sort(), ["exp", "name", "provided", "sub"], "nothing else, such as an email address, is kept in the cookie");
    assert.ok(cookieNamed(result, "ff_auth_state").includes("Max-Age=0"), "the one-time state cookie is cleared");
  }, { fetchImpl: providerOk() });
});

test("callback: an email address from the provider never becomes the display name", async () => {
  await withAuthEnv(async () => {
    const { state, stateCookie } = await startLogin();
    const result = await callback.handler(callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`));
    assert.strictEqual(auth.verify(cookieValue(cookieNamed(result, "ff_session")), KEY).name, "Walker");
  }, { fetchImpl: providerOk({ sub: "auth0|e", name: "sam@example.com", email: "sam@example.com" }) });
});

async function signInWith(profile) {
  let result;
  // A store of its own, so one sign-in's saved name never decides what the next one shows.
  await withNameStore(memoryStore(), async () => {
    const { state, stateCookie } = await startLogin();
    const cb = await callback.handler(callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`));
    const cookie = `ff_session=${encodeURIComponent(cookieValue(cookieNamed(cb, "ff_session")))}`;
    result = JSON.parse((await meHandler.handler({ headers: { cookie } })).body);
  }, { fetchImpl: providerOk({ sub: "auth0|p", name: "Sam Walker", email: "sam@example.com", ...profile }) });
  return result;
}

test("sign-in keeps the provider's https profile picture and /api/auth/me returns it", async () => {
  const me = await signInWith({ picture: "https://lh3.example.test/a/photo=s96" });
  assert.strictEqual(me.signedIn, true);
  assert.strictEqual(me.picture, "https://lh3.example.test/a/photo=s96");
  assert.strictEqual(JSON.stringify(me).includes("sam@example.com"), false, "no email address is returned");
});

test("sign-in drops a profile picture that is not a short https URL, and me then has no picture key", async () => {
  const bad = ["http://img.example.test/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "https://img.example.test/" + "a".repeat(300), "", 42, undefined];
  for (const picture of bad) {
    const me = await signInWith({ picture });
    assert.strictEqual(me.signedIn, true, `signed in with picture ${String(picture).slice(0, 20)}`);
    assert.strictEqual("picture" in me, false, `dropped ${String(picture).slice(0, 20)}`);
  }
  const edge = "https://img.example.test/" + "a".repeat(300 - "https://img.example.test/".length);
  assert.strictEqual(edge.length, 300);
  assert.strictEqual((await signInWith({ picture: edge })).picture, edge, "exactly 300 characters is kept");
});

test("an email-like name is still never used when a picture is present", async () => {
  const me = await signInWith({ name: "sam@example.com", nickname: "sam@example.com", picture: "https://img.example.test/a.png" });
  assert.strictEqual(me.name, "Walker");
  assert.strictEqual(me.picture, "https://img.example.test/a.png");
});

test("callback refuses a missing code, a missing or mismatched state, an expired or forged state cookie, without calling the provider", async () => {
  await withAuthEnv(async (calls) => {
    const { state, stateCookie } = await startLogin("/community");
    const goodCookie = `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`;
    const cases = {
      "no code": callbackEvent({ state }, goodCookie),
      "no state cookie": callbackEvent({ code: "c", state }, undefined),
      "no state in the query": callbackEvent({ code: "c" }, goodCookie),
      "state mismatch": callbackEvent({ code: "c", state: "not-the-state" }, goodCookie),
      "an expired state cookie": callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(auth.sign({ state, ret: "/community", exp: Date.now() - 1000 }, KEY))}`),
      "a state cookie signed with another key": callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(auth.sign({ state, ret: "/community", exp: Date.now() + 60000 }, "z".repeat(40)))}`),
      "a garbled state cookie": callbackEvent({ code: "c", state }, "ff_auth_state=not-a-token"),
      "a session cookie offered as the state": callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(auth.sign({ sub: "auth0|1", exp: Date.now() + 60000 }, KEY))}`),
    };
    for (const [name, event] of Object.entries(cases)) {
      const result = await callback.handler(event);
      assert.ok(failed(result), `${name}: sends the user back with signin=failed`);
      assert.strictEqual(cookieNamed(result, "ff_session"), undefined, `${name}: no session is issued`);
      assert.ok(cookieNamed(result, "ff_auth_state").includes("Max-Age=0"), `${name}: the state cookie is cleared`);
    }
    assert.strictEqual(calls.length, 0, "none of these reached the provider");
  }, { fetchImpl: providerOk() });
});

test("callback: a state cookie cannot be replayed for a different state, and the return path comes only from the signed cookie", async () => {
  await withAuthEnv(async () => {
    const mine = await startLogin("/community");
    const other = await startLogin("/community");
    const result = await callback.handler(callbackEvent({ code: "c", state: other.state }, `ff_auth_state=${encodeURIComponent(cookieValue(mine.stateCookie))}`));
    assert.ok(failed(result), "state from one sign-in against the cookie of another is refused");
    const ok = await callback.handler(callbackEvent({ code: "c", state: mine.state, return: "https://evil.example/" }, `ff_auth_state=${encodeURIComponent(cookieValue(mine.stateCookie))}`));
    assert.strictEqual(ok.headers.Location, "/community", "a return parameter on the callback is ignored");
  }, { fetchImpl: providerOk() });
});

test("callback: provider failures send the user back with signin=failed and issue no session", async () => {
  const run = async (fetchImpl) => withAuthEnv(async () => {
    const { state, stateCookie } = await startLogin();
    return callback.handler(callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`));
  }, { fetchImpl });
  const cases = {
    "the token exchange is refused": (url) => (url.endsWith("/oauth/token") ? { ok: false, status: 403, json: async () => ({}) } : providerOk()(url)),
    "the token response is not JSON": (url) => (url.endsWith("/oauth/token") ? { ok: true, status: 200, json: async () => { throw new Error("bad json"); } } : providerOk()(url)),
    "the profile request fails": (url) => (url.endsWith("/userinfo") ? { ok: false, status: 401, json: async () => ({}) } : providerOk()(url)),
    "the profile has no subject": (url) => (url.endsWith("/userinfo") ? { ok: true, status: 200, json: async () => ({ name: "Nobody" }) } : providerOk()(url)),
    "the network fails": () => { throw new Error("offline"); },
  };
  for (const [name, fetchImpl] of Object.entries(cases)) {
    const result = await run(fetchImpl);
    assert.ok(failed(result), name);
    assert.strictEqual(cookieNamed(result, "ff_session"), undefined, `${name}: no session`);
    assert.ok(cookieNamed(result, "ff_auth_state").includes("Max-Age=0"), `${name}: state cleared`);
  }
});

test("callback without configuration answers 503", async () => {
  await withAuthEnv(async () => {
    assert.strictEqual((await callback.handler(callbackEvent({ code: "c", state: "s" }))).statusCode, 503);
  }, { env: {} });
});

test("logout without sign-in configured clears the cookie and only returns to a same-site path", async () => {
  await withAuthEnv(async () => {
    const result = await logout.handler({ queryStringParameters: { return: "/community" }, headers: HOST });
    assert.strictEqual(result.statusCode, 302);
    assert.strictEqual(result.headers.Location, "/community");
    const cleared = cookieNamed(result, "ff_session");
    assert.ok(cleared.includes("Max-Age=0") && cleared.includes("HttpOnly") && cleared.includes("Secure"));
    assert.strictEqual((await logout.handler({ queryStringParameters: { return: "https://evil.example" }, headers: HOST })).headers.Location, "/community");
  }, { env: {} });
});

test("logout with sign-in configured also ends the provider session, so the next sign-in asks who you are", async () => {
  await withAuthEnv(async () => {
    const result = await logout.handler({ queryStringParameters: { return: "/community" }, headers: HOST });
    assert.strictEqual(result.statusCode, 302);
    assert.strictEqual(result.headers["Cache-Control"], "no-store");
    const cleared = cookieNamed(result, "ff_session");
    assert.ok(cleared.includes("Max-Age=0") && cleared.includes("HttpOnly") && cleared.includes("Secure"));
    const location = new URL(result.headers.Location);
    assert.strictEqual(`${location.origin}${location.pathname}`, "https://tenant.example.auth0.test/v2/logout");
    assert.strictEqual(location.searchParams.get("client_id"), "client-id-1");
    assert.strictEqual(location.searchParams.get("returnTo"), "https://example.test/community");
    assert.strictEqual(location.searchParams.get("federated"), null, "an upstream sign-in such as Google is left alone");
    // An off-site return value cannot turn the sign-out into an open redirect.
    const evil = await logout.handler({ queryStringParameters: { return: "https://evil.example" }, headers: HOST });
    assert.strictEqual(new URL(evil.headers.Location).searchParams.get("returnTo"), "https://example.test/community");
  });
});

test("me reports who is signed in and never an error for a visitor; link refuses anyone who is not", async () => {
  await withAuthEnv(async () => {
    const token = auth.sign({ sub: "auth0|9", name: "Sam", exp: Date.now() + 60000 }, KEY);
    const signedIn = await meHandler.handler({ headers: { cookie: `ff_session=${encodeURIComponent(token)}` } });
    assert.deepStrictEqual(JSON.parse(signedIn.body), { signedIn: true, name: "Sam", defaultName: "Sam", custom: false, account: account.accountKey("auth0|9") });
    assert.strictEqual(signedIn.body.includes("auth0|9"), false, "the provider id is not sent to the page");
    const anonymous = await meHandler.handler({ headers: {} });
    assert.strictEqual(anonymous.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(anonymous.body), { signedIn: false });
    const expired = auth.sign({ sub: "auth0|9", name: "Sam", exp: Date.now() - 1000 }, KEY);
    assert.deepStrictEqual(JSON.parse((await meHandler.handler({ headers: { cookie: `ff_session=${encodeURIComponent(expired)}` } })).body), { signedIn: false });
    assert.strictEqual((await linkHandler.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ deviceId: "phone-device-1" }) })).statusCode, 401);
    assert.strictEqual((await linkHandler.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
    const cookie = `ff_session=${encodeURIComponent(token)}`;
    assert.strictEqual((await linkHandler.handler({ httpMethod: "POST", headers: { cookie }, body: JSON.stringify({ deviceId: "x" }) })).statusCode, 400);
    assert.strictEqual((await linkHandler.handler({ httpMethod: "POST", headers: { cookie }, body: "{not json" })).statusCode, 400);
    assert.strictEqual((await linkHandler.handler({ httpMethod: "POST", headers: { cookie }, body: "null" })).statusCode, 400, "a body of null is not a device");
  });
});
test("cookies are Secure over https and not over plain http on localhost, where a Secure cookie could never come back", async () => {
  await withAuthEnv(async () => {
    const local = { host: "localhost:8888" };
    const attributesOf = (cookie) => cookie.split(";").map((p) => p.trim());
    // Over https (a deploy): Secure on every cookie.
    const https = await startLogin();
    assert.ok(attributesOf(https.stateCookie).includes("Secure"));
    // Over http on localhost: no Secure, but still HttpOnly and SameSite=Lax.
    const started = await login.handler({ queryStringParameters: {}, headers: local });
    const stateCookie = cookieNamed(started, "ff_auth_state");
    const stateAttrs = attributesOf(stateCookie);
    assert.ok(!stateAttrs.includes("Secure"), "the state cookie is not Secure over http");
    assert.ok(stateAttrs.includes("HttpOnly") && stateAttrs.includes("SameSite=Lax"));
    assert.strictEqual(new URL(started.headers.Location).searchParams.get("redirect_uri"), "http://localhost:8888/api/auth/callback");
    const state = new URL(started.headers.Location).searchParams.get("state");
    const done = await callback.handler({ queryStringParameters: { code: "c", state }, headers: { ...local, cookie: `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}` } });
    assert.strictEqual(done.headers.Location, "/community");
    const sessionAttrs = attributesOf(cookieNamed(done, "ff_session"));
    assert.ok(!sessionAttrs.includes("Secure") && sessionAttrs.includes("HttpOnly"), "the session cookie works over http on localhost");
    assert.ok(!attributesOf(cookieNamed(done, "ff_auth_state")).includes("Secure"));
    const out = await logout.handler({ queryStringParameters: {}, headers: local });
    assert.ok(!attributesOf(cookieNamed(out, "ff_session")).includes("Secure"));
    // A deployed host behind a proxy that says it is https stays Secure, and so does an unknown host with no hint.
    const proxied = await logout.handler({ queryStringParameters: {}, headers: { host: "preview.example.test", "x-forwarded-proto": "https" } });
    assert.ok(attributesOf(cookieNamed(proxied, "ff_session")).includes("Secure"));
    const bare = await logout.handler({ queryStringParameters: {}, headers: { host: "preview.example.test" } });
    assert.ok(attributesOf(cookieNamed(bare, "ff_session")).includes("Secure"), "https is assumed for a real host");
  }, { fetchImpl: providerOk() });
});


// The early-access list names a person by one Tester ID. Signing in on a second device must not lose it.
test("a person named by one device keeps early access on their other device once both are linked to the account", async () => {
  const gate = require("../netlify/functions/lib/feature-gate.js");
  const store = memoryStore();
  const session = { sub: "auth0|sam" };
  await account.linkDevice(store, account.accountKey(session.sub), "phone-device-aaaa1");
  await account.linkDevice(store, account.accountKey(session.sub), "laptop-device-bbbb2");
  // The admin added what the phone's Settings showed: the phone device's Tester ID.
  const list = gate.normalizeList({ community: [{ id: gate.testerHash("phone-device-aaaa1"), note: "Sam" }] });

  // On the laptop, signed in: its own hash is not on the list, but its account's other device is.
  const laptopIds = await gate.vouchedIds(store, gate.testerHash("laptop-device-bbbb2"), session);
  assert.strictEqual(gate.enabledFor(list, laptopIds).community, true);
  // Signed out, the laptop alone is still not on the list.
  const signedOut = await gate.vouchedIds(store, gate.testerHash("laptop-device-bbbb2"), null);
  assert.strictEqual(gate.enabledFor(list, signedOut).community, false);
});

test("early access does not leak to a different account, or to a device linked to one", async () => {
  const gate = require("../netlify/functions/lib/feature-gate.js");
  const store = memoryStore();
  await account.linkDevice(store, account.accountKey("auth0|sam"), "phone-device-aaaa1");
  await account.linkDevice(store, account.accountKey("auth0|alex"), "other-device-cccc3");
  const list = gate.normalizeList({ community: [{ id: gate.testerHash("phone-device-aaaa1"), note: "Sam" }] });
  const alexIds = await gate.vouchedIds(store, gate.testerHash("other-device-cccc3"), { sub: "auth0|alex" });
  assert.strictEqual(gate.enabledFor(list, alexIds).community, false);
});

test("a person is also let in when the admin names their account's Tester ID", async () => {
  const gate = require("../netlify/functions/lib/feature-gate.js");
  const store = memoryStore();
  const session = { sub: "auth0|sam" };
  const list = gate.normalizeList({ community: [{ id: gate.testerHash(account.accountKey(session.sub)), note: "Sam" }] });
  const ids = await gate.vouchedIds(store, gate.testerHash("brand-new-device-1"), session);
  assert.strictEqual(gate.enabledFor(list, ids).community, true);
});

// --- Merging two sign-ins ---
const sessionCookieFor = (sub) => `ff_session=${auth.sign({ sub, name: "Sam", exp: Date.now() + 60000 }, KEY)}`;

test("merging moves the old sign-in's devices into the account and both logins then see all of them", async () => {
  const store = memoryStore();
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  await account.linkDevice(store, a, "device-of-a-0001");
  await account.linkDevice(store, b, "device-of-b-0001");
  await account.linkDevice(store, b, "device-of-b-0002");
  // B is the account the person is signed in as; A is the second sign-in being brought in.
  assert.deepStrictEqual(await account.mergeAccounts(store, a, b), { ok: true, same: false, moved: 1 });
  const together = ["device-of-a-0001", "device-of-b-0001", "device-of-b-0002"];
  assert.deepStrictEqual((await account.devicesForRequest(store, "device-of-b-0001", { sub: "auth0|b" })).sort(), together);
  // The merged-away login still signs in, as the same account, and sees the same devices (so the same points).
  assert.strictEqual(await account.accountOf(store, { sub: "auth0|a" }), b);
  assert.deepStrictEqual((await account.devicesForRequest(store, "device-of-a-0001", { sub: "auth0|a" })).sort(), together);
  assert.strictEqual(store.has(`accountdevices/${a}/device-of-a-0001`), false, "the old marker is gone");
  // Linking a device for the merged-away login lands on the surviving account, not a 409.
  assert.deepStrictEqual(await account.linkDevice(store, await account.accountOf(store, { sub: "auth0|a" }), "device-of-a-0002"), { ok: true });
  assert.ok((await account.devicesOfAccount(store, { sub: "auth0|b" })).includes("device-of-a-0002"));
});

test("merging an account into itself, or twice, changes nothing", async () => {
  const store = memoryStore();
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  await account.linkDevice(store, a, "device-of-a-0001");
  assert.deepStrictEqual(await account.mergeAccounts(store, a, a), { ok: true, same: true, moved: 0 });
  await account.mergeAccounts(store, a, b);
  assert.deepStrictEqual(await account.mergeAccounts(store, a, b), { ok: true, same: true, moved: 0 });
});

test("a merge that would put more devices in one account than it can hold is refused and moves nothing", async () => {
  const store = memoryStore();
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  for (let i = 0; i < 12; i++) await account.linkDevice(store, a, `a-device-${i}-xxxx`);
  for (let i = 0; i < 12; i++) await account.linkDevice(store, b, `b-device-${i}-xxxx`);
  const result = await account.mergeAccounts(store, a, b);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.status, 409);
  assert.strictEqual((await store.get("devicelink/a-device-0-xxxx")).account, a);
  assert.strictEqual(await account.canonicalAccount(store, a), a, "no alias was written");
});

test("a merge another login starts only when signed in, and the account is sealed into the state cookie", async () => {
  await withAuthEnv(async () => {
    const store = memoryStore();
    login.setStore(store);
    try {
      const signedOut = await login.handler({ queryStringParameters: { return: "/settings", merge: "1" }, headers: HOST });
      assert.strictEqual(auth.verify(cookieValue(cookieNamed(signedOut, "ff_auth_state")), KEY).merge, undefined, "no session, no merge");
      const signedIn = await login.handler({ queryStringParameters: { return: "/settings", merge: "1" }, headers: { ...HOST, cookie: sessionCookieFor("auth0|b") } });
      assert.strictEqual(auth.verify(cookieValue(cookieNamed(signedIn, "ff_auth_state")), KEY).merge, account.accountKey("auth0|b"));
      const plain = await login.handler({ queryStringParameters: { return: "/settings" }, headers: { ...HOST, cookie: sessionCookieFor("auth0|b") } });
      assert.strictEqual(auth.verify(cookieValue(cookieNamed(plain, "ff_auth_state")), KEY).merge, undefined, "an ordinary sign-in never merges");
    } finally { login.setStore(null); }
  });
});

test("the callback merges the second login into the signed-in account and leaves the session as it was", async () => {
  const store = memoryStore();
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  await account.linkDevice(store, a, "device-of-a-0001");
  await account.linkDevice(store, b, "device-of-b-0001");
  await withAuthEnv(async () => {
    login.setStore(store);
    callback.setStore(store);
    try {
      const started = await login.handler({ queryStringParameters: { return: "/settings", merge: "1" }, headers: { ...HOST, cookie: sessionCookieFor("auth0|b") } });
      const state = new URL(started.headers.Location).searchParams.get("state");
      const stateCookie = cookieNamed(started, "ff_auth_state");
      const cookie = `${stateCookie.split(";")[0]}; ${sessionCookieFor("auth0|b")}`;
      const result = await callback.handler(callbackEvent({ code: "c", state }, cookie));
      assert.strictEqual(result.headers.Location, "/settings");
      assert.ok(cookieNamed(result, "ff_merge_result").startsWith("ff_merge_result=merged;"));
      assert.strictEqual(cookieNamed(result, "ff_session"), undefined, "the session is not replaced by the second login");
      assert.strictEqual(await account.canonicalAccount(store, a), b);
      assert.strictEqual((await store.get("devicelink/device-of-a-0001")).account, b);
    } finally { login.setStore(null); callback.setStore(ambientStore); }
  }, { fetchImpl: providerOk({ sub: "auth0|a", name: "Sam" }) });
});

test("the callback refuses to merge when the person is no longer signed in as the account the merge began from", async () => {
  const store = memoryStore();
  const a = account.accountKey("auth0|a");
  await account.linkDevice(store, a, "device-of-a-0001");
  await withAuthEnv(async () => {
    login.setStore(store);
    callback.setStore(store);
    try {
      const started = await login.handler({ queryStringParameters: { return: "/settings", merge: "1" }, headers: { ...HOST, cookie: sessionCookieFor("auth0|b") } });
      const state = new URL(started.headers.Location).searchParams.get("state");
      const stateCookie = cookieNamed(started, "ff_auth_state").split(";")[0];
      // Signed out by the time the provider sends them back, then signed in as someone else entirely.
      for (const cookie of [stateCookie, `${stateCookie}; ${sessionCookieFor("auth0|someone-else")}`]) {
        const result = await callback.handler(callbackEvent({ code: "c", state }, cookie));
        assert.ok(cookieNamed(result, "ff_merge_result").startsWith("ff_merge_result=failed;"));
        assert.strictEqual(await account.canonicalAccount(store, a), a, "nothing was merged");
        assert.strictEqual((await store.get("devicelink/device-of-a-0001")).account, a);
      }
    } finally { login.setStore(null); callback.setStore(ambientStore); }
  }, { fetchImpl: providerOk({ sub: "auth0|a", name: "Sam" }) });
});

// --- A display name for each signed-in account ---
// The provider's name is the default; the person can choose another in the Community screen. Both live against the
// canonical account key (so merged logins share one name) and neither is ever an email address.

// What the callback seals for a login whose provider gave a name (`provided`), as a browser would send it back.
const signedInCookie = (sub, session = {}) => `ff_session=${encodeURIComponent(auth.sign({ sub, name: "Sam Walker", provided: true, exp: Date.now() + 60000, ...session }, KEY))}`;

// Runs `run` with the auth environment set and `store` behind the sign-in, me and name handlers.
async function withNameStore(store, run, options) {
  for (const handler of [callback, meHandler, nameHandler]) handler.setStore(store);
  try {
    return await withAuthEnv(run, options);
  } finally {
    for (const handler of [callback, meHandler, nameHandler]) handler.setStore(ambientStore);
  }
}

// A store that fails the calls `rules` name, to prove a storage outage never breaks what must keep working.
const flaky = (store, { get = () => false, put = () => false, del = () => false } = {}) => ({
  ...store,
  async get(key) { if (get(key)) throw new Error("store down"); return store.get(key); },
  async put(key, value) { if (put(key)) throw new Error("store down"); return store.put(key, value); },
  async delete(key) { if (del(key)) throw new Error("store down"); return store.delete(key); },
});

// A store that remembers every write, to check what was and was not stored.
function countingStore(store) {
  const puts = [];
  return { ...store, puts, async put(key, value) { puts.push(key); return store.put(key, value); } };
}

const callMe = async (cookie) => JSON.parse((await meHandler.handler({ headers: cookie ? { cookie } : {} })).body);
const postName = (cookie, body) => nameHandler.handler({ httpMethod: "POST", headers: cookie ? { cookie } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });

// Signs in through the real login and callback handlers; returns the sealed session and the cookie to send back.
async function signInAs() {
  const { state, stateCookie } = await startLogin();
  const result = await callback.handler(callbackEvent({ code: "c", state }, `ff_auth_state=${encodeURIComponent(cookieValue(stateCookie))}`));
  const sealed = cookieNamed(result, "ff_session");
  return { result, session: sealed ? auth.verify(cookieValue(sealed), KEY) : null, cookie: sealed ? `ff_session=${encodeURIComponent(cookieValue(sealed))}` : "" };
}

test("the provider's name is tidied, capped at 40 characters, never an email, and empty when it gave none", () => {
  assert.strictEqual(auth.providerName({ name: "  Zoë   Walker " }), "Zoë Walker");
  assert.strictEqual(auth.providerName({ name: "sam@example.com", nickname: "sam" }), "sam", "an email is skipped for the nickname");
  assert.strictEqual(auth.providerName({ name: "sam@example.com" }), "", "no usable name is empty, not the Walker fallback");
  assert.strictEqual(auth.providerName({ name: "   ", nickname: 7 }), "");
  assert.strictEqual(auth.providerName({}), "");
  assert.strictEqual(auth.providerName({ name: "Walker" }), "Walker", "a person who really is called Walker is still a provided name");
  assert.strictEqual(auth.displayName({ name: "sam@example.com" }), "Walker", "the cookie still falls back to Walker");
  const long = auth.providerName({ name: "😀".repeat(50) });
  assert.strictEqual([...long].length, 40, "40 characters, so a pair of code units is never cut in half");
  assert.strictEqual(auth.providerName({ name: "Sam\u202Eevil\u0000" }), "Samevil", "characters we cannot show are dropped, so the default can always be saved back as a chosen name");
});

test("a chosen name is tidied and checked: one space between words, 1 to 40 characters, no @ and nothing we cannot show", () => {
  const clean = usernames.cleanUsername;
  assert.deepStrictEqual(clean("  Sunny \t"), { ok: true, name: "Sunny" });
  assert.deepStrictEqual(clean("Sunny    Sam  Walker"), { ok: true, name: "Sunny Sam Walker" }, "runs of spaces collapse to one");
  assert.deepStrictEqual(clean("Zoë"), { ok: true, name: "Zoë" }, "a letter and its accent become one character");
  for (const empty of [null, "", "   ", "\n\t "]) assert.deepStrictEqual(clean(empty), { ok: true, name: "" }, `${JSON.stringify(empty)} clears the chosen name`);
  for (const name of ["Zoë", "李雷", "O'Brien-Smith", "Jean‑Luc", "Mary-Jane O’Neil", "x"]) assert.strictEqual(clean(name).ok, true, name);
  assert.strictEqual(clean("a".repeat(40)).ok, true);
  assert.strictEqual(clean("a".repeat(41)).error, usernames.USERNAME_ERRORS.tooLong);
  assert.strictEqual(clean("𠮷".repeat(40)).ok, true, "40 characters outside the basic plane still count as 40");
  assert.strictEqual(clean("𠮷".repeat(41)).error, usernames.USERNAME_ERRORS.tooLong);
  for (const bad of ["sam@example.com", "@sam", "sam＠example", "sam﹫example"]) assert.strictEqual(clean(bad).error, usernames.USERNAME_ERRORS.at, bad);
  // Control, format (including bidi overrides and zero-width characters) and line or paragraph separators.
  for (const bad of ["Sam\u0000", "Sa\tm", "Sa\nm", "Sa\u202Em", "Sa\u200Bm", "Sa\u2028m", "Sa\u2029m", "Sa\uFEFFm", "Sa\u007fm"]) {
    assert.strictEqual(clean(bad).error, usernames.USERNAME_ERRORS.chars, JSON.stringify(bad));
  }
  for (const notText of [undefined, 42, true, {}, ["Sam"]]) assert.strictEqual(clean(notText).error, usernames.USERNAME_ERRORS.unreadable, JSON.stringify(notText));
  assert.strictEqual(new Set(Object.values(usernames.USERNAME_ERRORS)).size, 4, "each failure has its own message");
  for (const message of Object.values(usernames.USERNAME_ERRORS)) assert.ok(message.endsWith("."), message);
});

test("signing in keeps the provider's name as the account's default, and the session says the name was really the provider's", async () => {
  const store = memoryStore();
  await withNameStore(store, async () => {
    const { result, session, cookie } = await signInAs();
    assert.strictEqual(result.headers.Location, "/community");
    assert.strictEqual(session.name, "Sam Walker");
    assert.strictEqual(session.provided, true);
    const key = account.accountKey("auth0|abc123");
    const kept = await store.get(`accountdefault/${key}`);
    assert.strictEqual(kept.name, "Sam Walker");
    assert.ok(kept.at > 0 && kept.at <= Date.now());
    assert.deepStrictEqual(await store.list("accountdefault/"), [`accountdefault/${key}`], "one record, under the hashed account key");
    assert.strictEqual(await store.get(`accountname/${key}`), null, "signing in never creates a chosen name");
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Sam Walker", defaultName: "Sam Walker", custom: false, account: key });
  }, { fetchImpl: providerOk() });
});

test("a provider that gave only an email address stores no default, so no Walker name is ever kept for a person", async () => {
  const store = memoryStore();
  await withNameStore(store, async () => {
    const { session, cookie } = await signInAs();
    assert.strictEqual(session.name, "Walker", "the cookie still shows Walker");
    assert.strictEqual("provided" in session, false);
    assert.deepStrictEqual(await store.list("accountdefault/"), []);
    const me = await callMe(cookie);
    assert.strictEqual(me.name, "Walker");
    assert.strictEqual(me.custom, false);
    assert.deepStrictEqual(await store.list("accountdefault/"), [], "me does not backfill a Walker default either");
  }, { fetchImpl: providerOk({ sub: "auth0|e", name: "sam@example.com", email: "sam@example.com" }) });
});

test("a person whose real name is Walker still has it kept as their default", async () => {
  const store = memoryStore();
  await withNameStore(store, async () => {
    const { session } = await signInAs();
    assert.strictEqual(session.provided, true);
    assert.strictEqual((await store.get(`accountdefault/${account.accountKey("auth0|w")}`)).name, "Walker");
  }, { fetchImpl: providerOk({ sub: "auth0|w", name: "Walker" }) });
});

test("a storage failure while keeping the default never stops the sign-in", async () => {
  const down = flaky(memoryStore(), { get: () => true, put: () => true });
  await withNameStore(down, async () => {
    const { result, session } = await signInAs();
    assert.strictEqual(result.headers.Location, "/community", "still lands back on the Community screen");
    assert.strictEqual(session.sub, "auth0|abc123");
    assert.strictEqual(session.name, "Sam Walker");
  }, { fetchImpl: providerOk() });
});

test("a merged-away login keeps its provider name as the default of the account it was merged into", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const store = memoryStore({ [`accountalias/${a}`]: { to: b } });
  await withNameStore(store, async () => {
    await signInAs();
    assert.strictEqual((await store.get(`accountdefault/${b}`)).name, "Ana");
    assert.strictEqual(await store.get(`accountdefault/${a}`), null);
  }, { fetchImpl: providerOk({ sub: "auth0|a", name: "Ana" }) });
});

test("a merge sign-in does not store the second login's provider name", async () => {
  const store = memoryStore();
  const b = account.accountKey("auth0|b");
  await account.linkDevice(store, b, "device-of-b-0001");
  await withNameStore(store, async () => {
    login.setStore(store);
    try {
      const started = await login.handler({ queryStringParameters: { return: "/settings", merge: "1" }, headers: { ...HOST, cookie: sessionCookieFor("auth0|b") } });
      const state = new URL(started.headers.Location).searchParams.get("state");
      const cookie = `${cookieNamed(started, "ff_auth_state").split(";")[0]}; ${sessionCookieFor("auth0|b")}`;
      await callback.handler(callbackEvent({ code: "c", state }, cookie));
      assert.deepStrictEqual(await store.list("accountdefault/"), []);
    } finally { login.setStore(null); }
  }, { fetchImpl: providerOk({ sub: "auth0|a", name: "Ana" }) });
});

test("me gives the name to show, the provider default and whether the person chose one", async () => {
  const key = account.accountKey("auth0|9");
  const cookie = signedInCookie("auth0|9", { name: "Session Sam" });
  const store = memoryStore({ [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 }, [`accountname/${key}`]: { name: "Sunny", at: 2 } });
  await withNameStore(store, async () => {
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Sunny", defaultName: "Provider Sam", custom: true, account: key });
    await store.delete(`accountname/${key}`);
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Provider Sam", defaultName: "Provider Sam", custom: false, account: key }, "without a chosen name the stored default shows");
    await store.delete(`accountdefault/${key}`);
    assert.deepStrictEqual(await callMe(signedInCookie("auth0|9", { name: "Session Sam", provided: undefined })), { signedIn: true, name: "Session Sam", defaultName: "Session Sam", custom: false, account: key }, "with neither, the name in the session shows");
    assert.deepStrictEqual(JSON.parse((await meHandler.handler({ headers: {} })).body), { signedIn: false }, "a visitor is still just signed out");
  });
});

test("me cannot tell who is signed in when the store cannot be read, so it answers a retryable 503", async () => {
  const key = account.accountKey("auth0|9");
  const base = memoryStore({ [`accountname/${key}`]: { name: "Sunny", at: 2 } });
  await withNameStore(flaky(base, { get: () => true }), async () => {
    const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|9", { name: "Session Sam" }) } });
    assert.strictEqual(res.statusCode, 503);
    assert.deepStrictEqual(JSON.parse(res.body), { error: "Couldn't check who is signed in just now. Try again." });
    assert.strictEqual(res.headers["Cache-Control"], "no-store");
    assert.match(res.headers["Content-Type"], /^application\/json/);
  });
});

test("me still answers with the session's own name when only the names cannot be read, and the account is the merged one", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const merged = flaky(memoryStore({ [`accountalias/${a}`]: { to: b }, [`accountname/${b}`]: { name: "Sunny", at: 2 } }), { get: (k) => k.startsWith("accountname/") || k.startsWith("accountdefault/") });
  await withNameStore(merged, async () => {
    const me = await callMe(signedInCookie("auth0|a", { name: "Session Ana" }));
    assert.deepStrictEqual(me, { signedIn: true, name: "Session Ana", defaultName: "Session Ana", custom: false, account: b, namesUnavailable: true });
  });
});

test("me keeps a provider name for people whose default was never stored, once and only when the provider really gave one", async () => {
  const key = account.accountKey("auth0|9");
  const store = countingStore(memoryStore());
  await withNameStore(store, async () => {
    await callMe(signedInCookie("auth0|9", { name: "Provider Sam" }));
    assert.strictEqual((await store.get(`accountdefault/${key}`)).name, "Provider Sam");
    assert.deepStrictEqual(store.puts, [`accountdefault/${key}`]);
    await callMe(signedInCookie("auth0|9", { name: "Another Login Name" }));
    assert.strictEqual((await store.get(`accountdefault/${key}`)).name, "Provider Sam", "an existing default is left alone");
    assert.strictEqual(store.puts.length, 1, "and not rewritten");
    // The Walker fallback is not a provider name: a session without the flag stores nothing.
    const other = account.accountKey("auth0|10");
    await callMe(signedInCookie("auth0|10", { name: "Walker", provided: undefined }));
    assert.strictEqual(await store.get(`accountdefault/${other}`), null);
  });
});

// Sessions made before the display name existed carry no `provided` flag. One with a real name is treated as provided,
// so people already signed in get a default stored without signing in again; the "Walker" stand-in never is.
test("me keeps the name of a session made before the display name existed, so nobody has to sign in again", async () => {
  const key = account.accountKey("auth0|legacy");
  const store = memoryStore();
  await withNameStore(store, async () => {
    const me = await callMe(signedInCookie("auth0|legacy", { name: "Legacy Lee", provided: undefined }));
    assert.deepStrictEqual(me, { signedIn: true, name: "Legacy Lee", defaultName: "Legacy Lee", custom: false, account: key });
    assert.strictEqual((await store.get(`accountdefault/${key}`)).name, "Legacy Lee");
  });
});

test("me does not keep \"Walker\", an empty name, or the name of a session that says it was not the provider's", async () => {
  const store = memoryStore();
  await withNameStore(store, async () => {
    const cases = [
      ["legacy session named Walker", { name: "Walker", provided: undefined }],
      ["legacy session with no name", { name: "", provided: undefined }],
      ["legacy session with a blank name", { name: "   ", provided: undefined }],
      ["session marked as not provided", { name: "Not A Provider Name", provided: false }],
      ["session marked as not provided, named Walker", { name: "Walker", provided: false }],
    ];
    for (const [label, session] of cases) {
      const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|nobackfill", session) } });
      assert.strictEqual(res.statusCode, 200, label);
      assert.deepStrictEqual(await store.list("accountdefault/"), [], label);
    }
  });
});

test("me does not overwrite a stored default, whether the session is legacy or says it was provided", async () => {
  const key = account.accountKey("auth0|9");
  const store = countingStore(memoryStore({ [`accountdefault/${key}`]: { name: "Stored Sam", at: 1 } }));
  await withNameStore(store, async () => {
    for (const session of [{ name: "Legacy Lee", provided: undefined }, { name: "Provided Pat", provided: true }]) {
      const me = await callMe(signedInCookie("auth0|9", session));
      assert.strictEqual(me.defaultName, "Stored Sam");
      assert.strictEqual(me.name, "Stored Sam");
    }
    assert.deepStrictEqual(store.puts, [], "nothing was written");
    assert.strictEqual((await store.get(`accountdefault/${key}`)).at, 1);
  });
});

test("me keeps a legacy session's name tidied, so the default can always be saved back as a chosen name", async () => {
  const key = account.accountKey("auth0|odd");
  const store = memoryStore();
  await withNameStore(store, async () => {
    await callMe(signedInCookie("auth0|odd", { name: "Sam\u202E  Odd\u200B", provided: undefined }));
    assert.strictEqual((await store.get(`accountdefault/${key}`)).name, "Sam Odd");
    const other = account.accountKey("auth0|onlyodd");
    await callMe(signedInCookie("auth0|onlyodd", { name: "\u200B\u202E", provided: undefined }));
    assert.strictEqual(await store.get(`accountdefault/${other}`), null, "a name with nothing left to show is not kept");
  });
});

test("me still answers when keeping a legacy session's name fails", async () => {
  const key = account.accountKey("auth0|legacy");
  await withNameStore(flaky(memoryStore(), { put: () => true }), async () => {
    const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|legacy", { name: "Legacy Lee", provided: undefined }) } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { signedIn: true, name: "Legacy Lee", defaultName: "Legacy Lee", custom: false, account: key });
  });
});

test("me does not fail when keeping the provider name fails, and still shows a name the person chose", async () => {
  const key = account.accountKey("auth0|9");
  await withNameStore(flaky(memoryStore(), { put: () => true }), async () => {
    const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|9", { name: "Provider Sam" }) } });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { signedIn: true, name: "Provider Sam", defaultName: "Provider Sam", custom: false, account: key });
  });
  const chose = flaky(memoryStore({ [`accountname/${key}`]: { name: "Sunny", at: 1 } }), { put: () => true });
  await withNameStore(chose, async () => {
    assert.deepStrictEqual(await callMe(signedInCookie("auth0|9", { name: "Provider Sam" })), { signedIn: true, name: "Sunny", defaultName: "Provider Sam", custom: true, account: key });
  });
});

test("naming: only signed-in POSTs are accepted, and the answers are never cached", async () => {
  await withNameStore(memoryStore(), async () => {
    const wrongMethod = await nameHandler.handler({ httpMethod: "GET", headers: { cookie: signedInCookie("auth0|9") } });
    assert.strictEqual(wrongMethod.statusCode, 405);
    assert.deepStrictEqual(JSON.parse(wrongMethod.body), { error: "POST only" });
    const anonymous = await postName(null, { name: "Sunny" });
    assert.strictEqual(anonymous.statusCode, 401);
    assert.deepStrictEqual(JSON.parse(anonymous.body), { error: "Sign in first." });
    const expired = await postName(`ff_session=${auth.sign({ sub: "auth0|9", name: "Sam", exp: Date.now() - 1000 }, KEY)}`, { name: "Sunny" });
    assert.strictEqual(expired.statusCode, 401);
    const ok = await postName(signedInCookie("auth0|9"), { name: "Sunny" });
    for (const response of [wrongMethod, anonymous, ok]) {
      assert.strictEqual(response.headers["Cache-Control"], "no-store");
      assert.match(response.headers["Content-Type"], /^application\/json/);
    }
  });
});

test("naming: a name that cannot be used is refused with a reason, and nothing is stored", async () => {
  const store = memoryStore();
  await withNameStore(store, async () => {
    const cookie = signedInCookie("auth0|9");
    const refused = async (body, message) => {
      const res = await postName(cookie, body);
      assert.strictEqual(res.statusCode, 400, JSON.stringify(body));
      assert.deepStrictEqual(JSON.parse(res.body), { error: message }, JSON.stringify(body));
    };
    await refused({ name: "a".repeat(41) }, "Use 40 characters or fewer.");
    await refused({ name: "sam@example.com" }, "Names can't contain @, so email addresses stay private.");
    await refused({ name: "Sam\u202Eevil" }, "That name has characters we can't show.");
    await refused({ name: "Sam\u200BWalker" }, "That name has characters we can't show.");
    await refused("{not json", "We couldn't read that name. Try again.");
    await refused("null", "We couldn't read that name. Try again.");
    await refused({}, "We couldn't read that name. Try again.");
    await refused({ name: 42 }, "We couldn't read that name. Try again.");
    assert.deepStrictEqual(await store.list("accountname/"), []);
  });
});

test("naming: a chosen name is tidied, kept against the account, and shown by me in place of the default", async () => {
  const key = account.accountKey("auth0|9");
  const store = memoryStore({ [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 } });
  await withNameStore(store, async () => {
    const cookie = signedInCookie("auth0|9");
    const res = await postName(cookie, { name: "  Zoë   Sunny " });
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true, name: "Zoë Sunny", defaultName: "Provider Sam", custom: true });
    assert.deepStrictEqual(await store.list("accountname/"), [`accountname/${key}`], "one record under the hashed account key");
    const kept = await store.get(`accountname/${key}`);
    assert.strictEqual(kept.name, "Zoë Sunny");
    assert.ok(kept.at > 0);
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Zoë Sunny", defaultName: "Provider Sam", custom: true, account: key });
    assert.strictEqual((await store.get(`accountdefault/${key}`)).name, "Provider Sam", "choosing a name leaves the provider's default alone");
    const again = await postName(cookie, { name: "Sam" });
    assert.strictEqual(JSON.parse(again.body).name, "Sam", "a second choice replaces the first");
  });
});

test("naming: 40 characters are fine, 41 are not, and letters from any language are accepted", async () => {
  await withNameStore(memoryStore(), async () => {
    const cookie = signedInCookie("auth0|9");
    for (const name of ["a".repeat(40), "李".repeat(40), "𠮷".repeat(40), "Zoë", "李雷", "O'Brien-Smith"]) {
      const res = await postName(cookie, { name });
      assert.strictEqual(res.statusCode, 200, name);
      assert.strictEqual(JSON.parse(res.body).name, name);
    }
    for (const name of ["a".repeat(41), "𠮷".repeat(41)]) assert.strictEqual((await postName(cookie, { name })).statusCode, 400);
  });
});

test("naming: clearing the name, with null or only spaces, goes back to the provider's default", async () => {
  const key = account.accountKey("auth0|9");
  const store = memoryStore({ [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 } });
  await withNameStore(store, async () => {
    const cookie = signedInCookie("auth0|9");
    for (const cleared of [null, "", "   "]) {
      await postName(cookie, { name: "Sunny" });
      assert.strictEqual((await callMe(cookie)).name, "Sunny");
      const res = await postName(cookie, { name: cleared });
      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(JSON.parse(res.body), { ok: true, name: "Provider Sam", defaultName: "Provider Sam", custom: false });
      assert.strictEqual(await store.get(`accountname/${key}`), null, "the chosen name is removed");
      assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Provider Sam", defaultName: "Provider Sam", custom: false, account: key });
    }
    assert.ok(await store.get(`accountdefault/${key}`), "the default stays");
  });
});

test("naming: with no stored default the answer falls back to the name in the session", async () => {
  await withNameStore(memoryStore(), async () => {
    const cookie = signedInCookie("auth0|9", { name: "Session Sam", provided: undefined });
    assert.deepStrictEqual(JSON.parse((await postName(cookie, { name: null })).body), { ok: true, name: "Session Sam", defaultName: "Session Sam", custom: false });
  });
});

test("naming: a merged-away login reads and writes the account it was merged into", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const store = memoryStore({ [`accountalias/${a}`]: { to: b }, [`accountname/${b}`]: { name: "Sunny", at: 1 } });
  await withNameStore(store, async () => {
    assert.strictEqual((await callMe(signedInCookie("auth0|a"))).name, "Sunny", "the old login sees the survivor's name");
    const res = await postName(signedInCookie("auth0|a"), { name: "Moonlit" });
    assert.strictEqual(JSON.parse(res.body).name, "Moonlit");
    assert.strictEqual((await store.get(`accountname/${b}`)).name, "Moonlit");
    assert.strictEqual(await store.get(`accountname/${a}`), null, "nothing is written under the merged-away key");
    assert.strictEqual((await callMe(signedInCookie("auth0|b"))).name, "Moonlit", "and the survivor sees it too");
  });
});

test("naming: two accounts keep their own names", async () => {
  await withNameStore(memoryStore(), async () => {
    await postName(signedInCookie("auth0|1"), { name: "One" });
    await postName(signedInCookie("auth0|2"), { name: "Two" });
    assert.strictEqual((await callMe(signedInCookie("auth0|1"))).name, "One");
    assert.strictEqual((await callMe(signedInCookie("auth0|2"))).name, "Two");
  });
});

test("naming: a storage failure is reported as one the person can retry, and changes nothing", async () => {
  const key = account.accountKey("auth0|9");
  const base = memoryStore({ [`accountname/${key}`]: { name: "Sunny", at: 1 } });
  const cookie = signedInCookie("auth0|9");
  for (const [label, store] of [["write", flaky(base, { put: () => true })], ["clear", flaky(base, { del: () => true })], ["account lookup", flaky(base, { get: () => true })]]) {
    await withNameStore(store, async () => {
      const res = await postName(cookie, { name: label === "clear" ? null : "Moonlit" });
      assert.strictEqual(res.statusCode, 503, label);
      assert.deepStrictEqual(JSON.parse(res.body), { error: "Couldn't save your name just now. Try again." }, label);
      assert.strictEqual(res.headers["Cache-Control"], "no-store");
    });
    assert.strictEqual((await base.get(`accountname/${key}`)).name, "Sunny", `${label}: the earlier name is still there`);
  }
});

test("naming: a default that cannot be read means nothing is saved and the answer is a retryable 503", async () => {
  const key = account.accountKey("auth0|9");
  const base = memoryStore();
  await withNameStore(flaky(base, { get: (k) => k.startsWith("accountdefault/") }), async () => {
    const res = await postName(signedInCookie("auth0|9", { name: "Session Sam" }), { name: "Sunny" });
    assert.strictEqual(res.statusCode, 503);
    assert.strictEqual(await base.get(`accountname/${key}`), null, "the name was not saved, so the 503 is true");
  });
});

// Shipped-config invariant: a route added to one place and not the other works on Netlify but not locally, or the reverse.
test("every /api/auth route reaches the same existing function on Netlify and on the local dev server", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  const toml = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const pairs = (text, pattern) => Object.fromEntries([...text.matchAll(pattern)].map((m) => [m[1], m[2]]));
  const netlify = pairs(toml, /from = "(\/api\/auth\/[a-z]+)"\s+to = "\/\.netlify\/functions\/([a-z-]+)"/g);
  const local = pairs(server, /"(\/api\/auth\/[a-z]+)": "([a-z-]+)"/g);
  assert.strictEqual(netlify["/api/auth/name"], "auth-name", "the display-name route is declared in netlify.toml");
  assert.deepStrictEqual(local, netlify);
  for (const fn of Object.values(netlify)) assert.ok(fs.existsSync(path.join(root, "netlify", "functions", `${fn}.js`)), `${fn} exists`);
});

// --- Display names and merging two sign-ins ---
// A merge moves no name: the account that survives keeps its own, and the one merged away is deleted with it, so nothing
// is left keyed by an account that nothing reads and that data deletion could never reach.
const mergedNames = (a, b) => ({
  [`accountname/${a}`]: { name: "Chosen A", at: 1 }, [`accountdefault/${a}`]: { name: "Provider A", at: 1 },
  [`accountname/${b}`]: { name: "Chosen B", at: 1 }, [`accountdefault/${b}`]: { name: "Provider B", at: 1 },
});

test("merging removes the merged-away sign-in's display names, keeps the surviving account's, and the old login then shows the survivor's", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const store = memoryStore(mergedNames(a, b));
  await account.linkDevice(store, a, "device-of-a-0001");
  await account.linkDevice(store, b, "device-of-b-0001");
  assert.deepStrictEqual(await account.mergeAccounts(store, a, b), { ok: true, same: false, moved: 1 });
  assert.deepStrictEqual(await store.list("accountname/"), [`accountname/${b}`], "the merged-away chosen name is gone");
  assert.deepStrictEqual(await store.list("accountdefault/"), [`accountdefault/${b}`], "and so is its provider name");
  assert.strictEqual((await store.get(`accountname/${b}`)).name, "Chosen B", "the survivor's names are unchanged");
  assert.strictEqual((await store.get(`accountdefault/${b}`)).name, "Provider B");
  await withNameStore(store, async () => {
    assert.deepStrictEqual(await callMe(signedInCookie("auth0|a")), { signedIn: true, name: "Chosen B", defaultName: "Provider B", custom: true, account: b });
  });
});

test("merging an account into itself, or a second time, keeps its display names", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const store = memoryStore(mergedNames(a, b));
  assert.deepStrictEqual(await account.mergeAccounts(store, a, a), { ok: true, same: true, moved: 0 });
  assert.strictEqual(store.has(`accountname/${a}`), true, "merged with itself, nothing is removed");
  await account.mergeAccounts(store, a, b);
  assert.deepStrictEqual(await account.mergeAccounts(store, a, b), { ok: true, same: true, moved: 0 });
  assert.strictEqual((await store.get(`accountname/${b}`)).name, "Chosen B", "a repeat of a merge does not touch the survivor");
});

test("a merge that is refused for being too big removes no display names", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const store = memoryStore(mergedNames(a, b));
  for (let i = 0; i < 12; i++) await account.linkDevice(store, a, `a-device-${i}-xxxx`);
  for (let i = 0; i < 12; i++) await account.linkDevice(store, b, `b-device-${i}-xxxx`);
  assert.strictEqual((await account.mergeAccounts(store, a, b)).ok, false);
  assert.strictEqual(store.has(`accountname/${a}`) && store.has(`accountdefault/${a}`), true);
});

test("a display name that cannot be removed in a merge does not fail or undo it, and the merge reports and logs what was left", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = memoryStore(mergedNames(a, b));
  await account.linkDevice(base, a, "device-of-a-0001");
  const store = flaky(base, { del: (key) => key === `accountname/${a}` });
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let result;
  try { result = await account.mergeAccounts(store, a, b); } finally { console.warn = warn; }
  assert.strictEqual(result.ok, true, "the merge still happened");
  assert.strictEqual(result.moved, 1);
  assert.deepStrictEqual(result.namesNotRemoved, [`accountname/${a}`], "and says which record is left behind");
  assert.strictEqual(await account.canonicalAccount(base, a), b, "the alias stands");
  assert.strictEqual((await base.get("devicelink/device-of-a-0001")).account, b, "the device moved");
  assert.strictEqual(base.has(`accountdefault/${a}`), false, "the other record was still removed");
  assert.strictEqual(warnings.length, 1);
  assert.ok(warnings[0].includes(`accountname/${a}`), "the log names the record to remove by hand");
  assert.strictEqual("namesNotRemoved" in (await account.mergeAccounts(base, account.accountKey("auth0|c"), b)), false, "a clean merge carries no such field");
});

// --- Names read strictly ---
// The real store's `get` turns a storage error into "nothing there" (`getStrict` is the one that throws). Every double
// below has that shape, because one whose `get` throws proves nothing about production.
const productionShape = (store, failing) => ({
  ...store,
  async get(key) { return failing(key) ? null : store.get(key); },
  async getStrict(key) { if (failing(key)) throw new Error("read failed"); return store.get(key); },
});

test("naming: a read that fails while finding the account is a retryable 503, and never writes the name under the wrong account", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = countingStore(memoryStore({ [`accountalias/${a}`]: { to: b }, [`accountname/${b}`]: { name: "Chosen B", at: 1 } }));
  await withNameStore(productionShape(base, (key) => key === `accountalias/${a}`), async () => {
    for (const body of [{ name: "Moonlit" }, { name: null }]) {
      const res = await postName(signedInCookie("auth0|a"), body);
      assert.strictEqual(res.statusCode, 503, JSON.stringify(body));
      assert.deepStrictEqual(JSON.parse(res.body), { error: "Couldn't save your name just now. Try again." });
    }
    assert.deepStrictEqual(base.puts, [], "nothing was written");
    assert.strictEqual(base.has(`accountname/${a}`), false, "not under the merged-away login's own key");
    assert.strictEqual((await base.get(`accountname/${b}`)).name, "Chosen B", "and the survivor's name is untouched");
  });
});

test("naming: a read that fails on the provider's default is a retryable 503 that saves nothing, not a 200 with a wrong default", async () => {
  const key = account.accountKey("auth0|9");
  const base = countingStore(memoryStore({ [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 } }));
  await withNameStore(productionShape(base, (k) => k.startsWith("accountdefault/")), async () => {
    const res = await postName(signedInCookie("auth0|9", { name: "Session Sam" }), { name: "Sunny" });
    assert.strictEqual(res.statusCode, 503);
    assert.deepStrictEqual(JSON.parse(res.body), { error: "Couldn't save your name just now. Try again." });
    assert.deepStrictEqual(base.puts, [], "so a 503 always means the name was not saved");
  });
});

test("naming: with every read working the strict path saves the name as before", async () => {
  const key = account.accountKey("auth0|9");
  const base = memoryStore({ [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 } });
  await withNameStore(productionShape(base, () => false), async () => {
    const res = await postName(signedInCookie("auth0|9"), { name: "Sunny" });
    assert.deepStrictEqual(JSON.parse(res.body), { ok: true, name: "Sunny", defaultName: "Provider Sam", custom: true });
    assert.strictEqual((await base.get(`accountname/${key}`)).name, "Sunny");
  });
});

test("me says the names are unavailable, rather than showing the wrong ones, when a read of them fails", async () => {
  const key = account.accountKey("auth0|9");
  const base = memoryStore({ [`accountname/${key}`]: { name: "Sunny", at: 1 }, [`accountdefault/${key}`]: { name: "Provider Sam", at: 1 } });
  const picture = "https://img.example.test/a.png";
  for (const failing of [(k) => k.startsWith("accountname/"), (k) => k.startsWith("accountdefault/")]) {
    await withNameStore(productionShape(base, failing), async () => {
      const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|9", { name: "Session Sam", picture }) } });
      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(JSON.parse(res.body), { signedIn: true, name: "Session Sam", defaultName: "Session Sam", custom: false, account: key, picture, namesUnavailable: true });
    });
  }
  await withNameStore(productionShape(base, () => false), async () => {
    const me = await callMe(signedInCookie("auth0|9", { name: "Session Sam" }));
    assert.deepStrictEqual(me, { signedIn: true, name: "Sunny", defaultName: "Provider Sam", custom: true, account: key }, "the flag is absent when the names were read");
  });
});

test("me never overwrites a stored default when it cannot read it, and still answers", async () => {
  const key = account.accountKey("auth0|9");
  const base = countingStore(memoryStore({ [`accountdefault/${key}`]: { name: "Stored Sam", at: 1 } }));
  await withNameStore(productionShape(base, (k) => k.startsWith("accountdefault/")), async () => {
    for (const session of [{ name: "Provided Pat", provided: true }, { name: "Legacy Lee", provided: undefined }]) {
      const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|9", session) } });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(JSON.parse(res.body).namesUnavailable, true);
    }
    assert.deepStrictEqual(base.puts, [], "no backfill was attempted");
    assert.strictEqual((await base.get(`accountdefault/${key}`)).name, "Stored Sam");
  });
});

test("me does not guess the account, or backfill a name onto it, when a read that finds the account fails (a 503)", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = countingStore(memoryStore({ [`accountalias/${a}`]: { to: b }, [`accountname/${b}`]: { name: "Chosen B", at: 1 } }));
  await withNameStore(productionShape(base, (key) => key === `accountalias/${a}`), async () => {
    const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|a", { name: "Session Ana" }) } });
    assert.strictEqual(res.statusCode, 503, "not a 200 with the login's own account, which the page would take for a different account");
    assert.deepStrictEqual(JSON.parse(res.body), { error: "Couldn't check who is signed in just now. Try again." });
    assert.strictEqual(res.headers["Cache-Control"], "no-store");
    assert.deepStrictEqual(base.puts, [], "no default was written under the merged-away login's own key");
  });
  // A visitor who is not signed in never reaches the store, so the same outage is not an error for them.
  await withNameStore(productionShape(base, () => true), async () => {
    assert.deepStrictEqual(JSON.parse((await meHandler.handler({ headers: {} })).body), { signedIn: false });
  });
});

test("signing in does not keep the default under the wrong account when a read that finds the account fails", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = memoryStore({ [`accountalias/${a}`]: { to: b } });
  await withNameStore(productionShape(base, (key) => key === `accountalias/${a}`), async () => {
    const { result, session } = await signInAs();
    assert.strictEqual(result.headers.Location, "/community", "the sign-in itself stands");
    assert.strictEqual(session.sub, "auth0|a");
    assert.deepStrictEqual(await base.list("accountdefault/"), [], "nothing was stored under either key; me keeps it on a later visit");
  }, { fetchImpl: providerOk({ sub: "auth0|a", name: "Ana" }) });
});

// --- Joiners in names ---
// Persian and Indic spellings need the zero-width non-joiner and emoji sequences the zero-width joiner. They are the only
// format characters a name may hold; every other (bidi controls, zero-width space, word joiner, byte order mark) is refused.
const PERSIAN = "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645"; // "mi-khaham", spelt with a ZWNJ
const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}"; // man, woman, girl, boy joined: 7 code points

test("a name may hold a zero-width non-joiner or joiner, so Persian, Indic and emoji-sequence names are accepted", async () => {
  assert.deepStrictEqual(usernames.cleanUsername(PERSIAN), { ok: true, name: PERSIAN }, "the non-joiner is kept");
  assert.deepStrictEqual(usernames.cleanUsername(FAMILY), { ok: true, name: FAMILY });
  assert.strictEqual(usernames.cleanUsername(FAMILY.repeat(5)).ok, true, "35 code points");
  assert.strictEqual(usernames.cleanUsername(FAMILY.repeat(6)).error, usernames.USERNAME_ERRORS.tooLong, "42 code points count joiners too");
  assert.strictEqual(usernames.cleanUsername("\u0915\u094D\u200D\u0937").ok, true, "a Devanagari conjunct with a joiner");
  await withNameStore(memoryStore(), async () => {
    for (const name of [PERSIAN, FAMILY]) {
      const res = await postName(signedInCookie("auth0|9"), { name });
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(JSON.parse(res.body).name, name);
    }
  });
});

test("every other format character is still refused, and so is a name with nothing but joiners in it", () => {
  const refused = ["\u202E", "\u202A", "\u2066", "\u200E", "\u200F", "\u061C", "\u200B", "\u2060", "\uFEFF", "\u00AD", "\u2028", "\u0000"];
  for (const character of refused) {
    assert.strictEqual(usernames.cleanUsername(`Sa${character}m`).error, usernames.USERNAME_ERRORS.chars, JSON.stringify(character));
    assert.strictEqual(usernames.cleanUsername(`${PERSIAN}${character}${PERSIAN}`).error, usernames.USERNAME_ERRORS.chars, `${JSON.stringify(character)} beside a name with a joiner`);
  }
  for (const nothing of ["\u200C", "\u200D", "\u200D\u200C\u200D", " \u200D "]) assert.strictEqual(usernames.cleanUsername(nothing).error, usernames.USERNAME_ERRORS.chars, JSON.stringify(nothing));
});

test("the provider's name keeps joiners too, drops other format characters, and is empty when only joiners are left", () => {
  assert.strictEqual(auth.providerName({ name: PERSIAN }), PERSIAN);
  assert.strictEqual(auth.providerName({ name: FAMILY }), FAMILY);
  assert.strictEqual(auth.providerName({ name: "Sa\u200Bm\u202E" }), "Sam");
  assert.strictEqual(auth.providerName({ name: "\u200D\u200C", nickname: "sam" }), "sam", "joiners alone are not a name, so the nickname is used");
  assert.strictEqual(auth.providerName({ name: "\u200D" }), "");
  assert.strictEqual(usernames.cleanUsername(auth.providerName({ name: `${PERSIAN}\u200B\u202E` })).ok, true, "a kept provider name can always be saved back as a chosen name");
});

// --- Round 2: joiner-only cut, a merge finished on retry, and me refusing when it cannot find the account ---
const ZWJ = String.fromCharCode(0x200D);
const ZWNJ = String.fromCharCode(0x200C);

test("a provider name whose first 40 characters are only joiners keeps nothing invisible", () => {
  for (const joiners of [ZWJ.repeat(45), ZWNJ.repeat(40), (ZWJ + ZWNJ).repeat(30)]) {
    const raw = `${joiners}Sam`;
    assert.strictEqual(auth.providerName({ name: raw }), "", "the cut leaves no showable character, so there is no name");
    assert.strictEqual(auth.providerName({ name: raw, nickname: "sam" }), "sam", "and the nickname is used instead");
  }
  const kept = auth.providerName({ name: `Sam${ZWJ.repeat(50)}` });
  assert.strictEqual(kept.startsWith("Sam"), true);
  assert.strictEqual([...kept].length, 40);
  for (const raw of [`${ZWJ.repeat(39)}S${ZWJ}`, `${ZWNJ.repeat(45)}Sam`, `Sam${ZWJ.repeat(50)}`, `${ZWJ.repeat(40)} ${ZWNJ}`]) {
    const name = auth.providerName({ name: raw });
    assert.strictEqual(name === "" || usernames.cleanUsername(name).ok, true, `whatever is kept can be saved back as a chosen name: ${[...raw].length} code points`);
  }
});

test("a merge that failed after the alias was written is finished by sending it again, and the retry removes the names", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = memoryStore(mergedNames(a, b));
  await account.linkDevice(base, a, "device-of-a-0001");
  let failed = false;
  const failsOnce = { ...base, async delete(key) { if (!failed && key === `accountdevices/${a}/device-of-a-0001`) { failed = true; throw new Error("store down"); } return base.delete(key); } };
  await assert.rejects(account.mergeAccounts(failsOnce, a, b), /store down/);
  assert.strictEqual(await account.canonicalAccount(base, a), b, "the alias was already written");
  assert.strictEqual(base.has(`accountname/${a}`), true, "the first attempt stopped before the names were removed");
  assert.deepStrictEqual(await account.mergeAccounts(failsOnce, a, b), { ok: true, same: true, moved: 0 });
  assert.strictEqual(base.has(`accountname/${a}`) || base.has(`accountdefault/${a}`), false, "the retry removed both names");
  assert.strictEqual((await base.get(`accountname/${b}`)).name, "Chosen B", "the survivor's names are untouched");
  assert.strictEqual((await base.get(`accountdefault/${b}`)).name, "Provider B");
});

test("a retried merge whose name cannot be removed still succeeds, returns namesNotRemoved and logs it once", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const base = memoryStore(mergedNames(a, b));
  await base.put(`accountalias/${a}`, { to: b, at: 1 });
  const store = flaky(base, { del: (key) => key === `accountdefault/${a}` });
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let result;
  try { result = await account.mergeAccounts(store, a, b); } finally { console.warn = warn; }
  assert.deepStrictEqual(result, { ok: true, same: true, moved: 0, namesNotRemoved: [`accountdefault/${a}`] });
  assert.strictEqual(base.has(`accountname/${a}`), false, "the other record was still removed");
  assert.strictEqual(warnings.length, 1);
  assert.ok(warnings[0].includes(`accountdefault/${a}`));
});

test("a merge of an account into itself, or of one that is not an alias, removes no names", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const c = account.accountKey("auth0|c");
  const store = memoryStore({ ...mergedNames(a, b), [`accountname/${c}`]: { name: "Chosen C", at: 1 } });
  assert.deepStrictEqual(await account.mergeAccounts(store, a, a), { ok: true, same: true, moved: 0 });
  assert.deepStrictEqual(await account.mergeAccounts(store, b, b), { ok: true, same: true, moved: 0 });
  // c is merged into b, so a retry through c is the alias case; a and b are strangers and keep theirs.
  await account.mergeAccounts(store, c, b);
  assert.deepStrictEqual(await account.mergeAccounts(store, c, b), { ok: true, same: true, moved: 0 });
  for (const key of [`accountname/${a}`, `accountdefault/${a}`, `accountname/${b}`, `accountdefault/${b}`]) assert.strictEqual(store.has(key), true, key);
  assert.strictEqual(store.has(`accountname/${c}`), false, "only the alias's own names were swept");
});

test("a retried merge through a chain of aliases sweeps only the key it was given, never the survivor's", async () => {
  const a = account.accountKey("auth0|a");
  const b = account.accountKey("auth0|b");
  const c = account.accountKey("auth0|c");
  // a was merged into b earlier and b into c; both aliases exist, and a retry arrives for a into c.
  const store = memoryStore({ ...mergedNames(a, b), [`accountname/${c}`]: { name: "Chosen C", at: 1 }, [`accountalias/${a}`]: { to: b }, [`accountalias/${b}`]: { to: c } });
  assert.deepStrictEqual(await account.mergeAccounts(store, a, c), { ok: true, same: true, moved: 0 });
  assert.strictEqual(store.has(`accountname/${a}`), false, "the key it was given is swept");
  assert.strictEqual((await store.get(`accountname/${c}`)).name, "Chosen C", "the survivor's names are untouched");
});

// --- Round 3: the fullwidth and small @ apply to the provider's name too ---
const FULLWIDTH_AT = String.fromCharCode(0xFF20);
const SMALL_AT = String.fromCharCode(0xFE6B);

test("a provider name containing a fullwidth or small @ is not usable, so it falls through like an email address", () => {
  for (const at of ["@", FULLWIDTH_AT, SMALL_AT]) {
    assert.strictEqual(auth.providerName({ name: `sam${at}example.com` }), "", `a name with ${JSON.stringify(at)} is no name`);
    assert.strictEqual(auth.providerName({ name: `sam${at}example.com`, nickname: "sam" }), "sam", "the nickname is used instead");
    assert.strictEqual(auth.providerName({ name: "Sam", nickname: `sam${at}example.com` }), "Sam", "and an email-like nickname is never used");
    assert.strictEqual(auth.providerName({ name: `a${at}b`, nickname: `c${at}d` }), "", "neither is kept");
    assert.strictEqual(auth.displayName({ name: `sam${at}example.com` }), "Walker", "the cookie falls back to Walker");
  }
});

test("signing in with an email-like provider name using a fullwidth @ keeps no default and sets no provided flag", async () => {
  for (const at of [FULLWIDTH_AT, SMALL_AT]) {
    const store = memoryStore();
    await withNameStore(store, async () => {
      const { session } = await signInAs();
      assert.strictEqual(session.name, "Walker");
      assert.strictEqual("provided" in session, false);
      assert.deepStrictEqual(await store.list("accountdefault/"), []);
    }, { fetchImpl: providerOk({ sub: "auth0|e", name: `sam${at}example.com` }) });
  }
});

test("me keeps no default for an older session whose name holds a fullwidth or small @", async () => {
  for (const at of [FULLWIDTH_AT, SMALL_AT]) {
    const store = memoryStore();
    await withNameStore(store, async () => {
      for (const session of [{ name: `sam${at}example`, provided: undefined }, { name: `sam${at}example`, provided: true }]) {
        const res = await meHandler.handler({ headers: { cookie: signedInCookie("auth0|odd", session) } });
        assert.strictEqual(res.statusCode, 200);
        assert.deepStrictEqual(await store.list("accountdefault/"), [], "nothing is stored under the account");
      }
    });
  }
});

// --- Signing in again keeps a chosen name and refreshes the provider's default ---
test("signing in again leaves the chosen name untouched and refreshes the provider default to the latest name", async () => {
  const key = account.accountKey("auth0|abc123");
  const store = memoryStore({ [`accountname/${key}`]: { name: "Sunny", at: 111 }, [`accountdefault/${key}`]: { name: "Old Provider Name", at: 222 } });
  await withNameStore(store, async () => {
    const { result, session, cookie } = await signInAs();
    assert.strictEqual(result.headers.Location, "/community");
    assert.strictEqual(session.name, "New Provider Name");
    assert.deepStrictEqual(await store.get(`accountname/${key}`), { name: "Sunny", at: 111 }, "the chosen name and its time are exactly as they were");
    const refreshed = await store.get(`accountdefault/${key}`);
    assert.strictEqual(refreshed.name, "New Provider Name", "the default is the latest provider name");
    assert.ok(refreshed.at > 222 && refreshed.at <= Date.now(), "and was written now");
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Sunny", defaultName: "New Provider Name", custom: true, account: key });
    assert.deepStrictEqual((await store.list("accountname/")).concat(await store.list("accountdefault/")).sort(), [`accountdefault/${key}`, `accountname/${key}`], "no other record was created");
  }, { fetchImpl: providerOk({ sub: "auth0|abc123", name: "New Provider Name" }) });
});

test("a merged-away login signing in again leaves the surviving account's chosen name alone and refreshes its default", async () => {
  const a = account.accountKey("auth0|abc123");
  const b = account.accountKey("auth0|b");
  const store = memoryStore({ [`accountalias/${a}`]: { to: b }, [`accountname/${b}`]: { name: "Sunny", at: 111 }, [`accountdefault/${b}`]: { name: "Old Provider Name", at: 222 } });
  await withNameStore(store, async () => {
    const { session, cookie } = await signInAs();
    assert.strictEqual(session.sub, "auth0|abc123");
    assert.deepStrictEqual(await store.get(`accountname/${b}`), { name: "Sunny", at: 111 }, "the survivor's chosen name is untouched");
    assert.strictEqual((await store.get(`accountdefault/${b}`)).name, "Merged Login Name", "the survivor's default is refreshed");
    assert.strictEqual(await store.get(`accountname/${a}`), null, "nothing is written under the merged-away login's own key");
    assert.strictEqual(await store.get(`accountdefault/${a}`), null);
    assert.deepStrictEqual(await callMe(cookie), { signedIn: true, name: "Sunny", defaultName: "Merged Login Name", custom: true, account: b });
  }, { fetchImpl: providerOk({ sub: "auth0|abc123", name: "Merged Login Name" }) });
});
