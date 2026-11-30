/**
 * The beta page's optional Ledger tick: the shared mailing-list request, the login hand-off that asks for
 * the email scope only then, and the callback that subscribes a verified address without ever keeping it.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const auth = require("../netlify/functions/lib/auth-session.js");
const { createContact } = require("../netlify/functions/lib/mailing-list.js");
const login = require("../netlify/functions/auth-login.js");
const callback = require("../netlify/functions/auth-callback.js");

const SECRET = "s".repeat(40);
const EMAIL = "walker@example.com";

function withEnv(run) {
  const keys = ["AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH_SECRET", "EMAILOCTOPUS_API_KEY", "EMAILOCTOPUS_LIST_ID"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { AUTH0_DOMAIN: "tenant.example", AUTH0_CLIENT_ID: "cid", AUTH0_CLIENT_SECRET: "csecret", AUTH_SECRET: SECRET, EMAILOCTOPUS_API_KEY: "key", EMAILOCTOPUS_LIST_ID: "list-1" });
  const restore = () => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } };
  return Promise.resolve().then(run).finally(restore);
}

const stateFrom = (res) => {
  const cookie = res.multiValueHeaders["Set-Cookie"][0];
  return auth.verify(decodeURIComponent(cookie.split(";")[0].split("=").slice(1).join("=")), SECRET);
};

const loginEvent = (query) => ({ queryStringParameters: query, headers: { host: "example.test", "x-forwarded-proto": "https" } });

test("the shared mailing-list request is a pending contact carrying exactly the tags its caller states", async () => {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => { calls.push({ url: String(url), options, body: JSON.parse(options.body) }); return new Response("{}", { status: 200 }); };
  try {
    await createContact({ email: EMAIL, consentWording: "words", tags: ["alpha-waitlist", "ledger-updates"], apiKey: "k", listId: "l 1" });
    await createContact({ email: EMAIL, consentWording: "words", tags: ["ledger-updates"], apiKey: "k", listId: "l 1" });
  } finally { global.fetch = original; }
  assert.equal(calls[0].url, "https://api.emailoctopus.com/lists/l%201/contacts");
  assert.equal(calls[0].options.headers.Authorization, "Bearer k");
  assert.deepEqual(calls[0].body, { email_address: EMAIL, fields: { ConsentWording: "words" }, tags: ["alpha-waitlist", "ledger-updates"], status: "pending" });
  assert.deepEqual(calls[1].body.tags, ["ledger-updates"]);
});

test("sign-in from a beta link with the Ledger tick asks for the email scope and remembers the tick", () => withEnv(async () => {
  const res = await login.handler(loginEvent({ return: "/beta/a234e", ledger: "1" }));
  assert.match(new URL(res.headers.Location).searchParams.get("scope"), /^openid profile email$/);
  assert.equal(stateFrom(res).ledger, true);
}));

test("the Ledger tick is ignored unless the return path is a beta link, and the scope stays as before", () => withEnv(async () => {
  for (const query of [{ return: "/community", ledger: "1" }, { ledger: "1" }, { return: "/beta/a234e" }, { return: "/beta/a234e", ledger: "true" }, { admin: "1", ledger: "1" }]) {
    const res = await login.handler(loginEvent(query));
    assert.equal(new URL(res.headers.Location).searchParams.get("scope"), "openid profile", JSON.stringify(query));
    assert.equal(stateFrom(res).ledger, undefined, JSON.stringify(query));
  }
}));

// Runs the callback with a mocked provider and EmailOctopus; returns the response, the list calls and the log text.
async function signInWith({ ledger, user, listFetch }) {
  return withEnv(async () => {
    const state = "st4te";
    const cookie = auth.stateCookie({ state, ret: "/beta/a234e", ...(ledger === undefined ? {} : { ledger }) }, SECRET).split(";")[0];
    const original = { fetch: global.fetch, info: console.info, error: console.error };
    const listCalls = [];
    const logs = [];
    global.fetch = async (url, options = {}) => {
      const u = String(url);
      if (u.endsWith("/oauth/token")) return new Response(JSON.stringify({ access_token: "at" }), { status: 200 });
      if (u.endsWith("/userinfo")) return new Response(JSON.stringify(user), { status: 200 });
      listCalls.push({ url: u, body: JSON.parse(options.body), signal: options.signal });
      return listFetch ? listFetch(options.signal) : new Response("{}", { status: 200 });
    };
    console.info = (m) => logs.push(String(m));
    console.error = (m) => logs.push(String(m));
    try {
      const res = await callback.handler({ queryStringParameters: { code: "c", state }, headers: { cookie, host: "example.test", "x-forwarded-proto": "https" } });
      return { res, listCalls, logs };
    } finally { Object.assign(console, { info: original.info, error: original.error }); global.fetch = original.fetch; }
  });
}

const verifiedUser = { sub: "auth0|1", name: "Sam", email: EMAIL, email_verified: true };

function assertSignedInWithoutEmail(res, logs) {
  assert.equal(res.headers.Location, "/beta/a234e");
  const cookies = res.multiValueHeaders["Set-Cookie"].join("\n");
  assert.match(cookies, /ff_session=/);
  assert.ok(!cookies.includes(EMAIL) && !cookies.includes(encodeURIComponent(EMAIL)));
  const session = auth.verify(decodeURIComponent(res.multiValueHeaders["Set-Cookie"].find((c) => c.startsWith("ff_session=")).split(";")[0].slice("ff_session=".length)), SECRET);
  assert.ok(!JSON.stringify(session).includes("@"), "no email in the session");
  assert.ok(!logs.join("\n").includes(EMAIL), "no email in logs");
  assert.ok(!res.headers.Location.includes("@"));
}

test("a ticked Ledger with a verified email subscribes that address once, with the sign-in wording, and signs in", async () => {
  const { res, listCalls, logs } = await signInWith({ ledger: true, user: verifiedUser });
  assert.equal(listCalls.length, 1);
  assert.equal(listCalls[0].body.email_address, EMAIL);
  assert.deepEqual(listCalls[0].body.tags, ["ledger-updates"]);
  assert.equal(listCalls[0].body.status, "pending");
  assert.equal(listCalls[0].body.fields.ConsentWording, callback.LEDGER_SIGNIN_WORDING);
  assert.match(callback.LEDGER_SIGNIN_WORDING, /^I signed in to the Epping Forest Finds beta and asked for the weekly Epping Forest Ledger by email, to the address I signed in with\.$/);
  assertSignedInWithoutEmail(res, logs);
});

test("nothing is subscribed when the email is unverified, missing, or the Ledger was not ticked", async () => {
  const cases = [
    { ledger: true, user: { ...verifiedUser, email_verified: false } },
    { ledger: true, user: { ...verifiedUser, email_verified: "true" } },
    { ledger: true, user: { sub: "auth0|1", name: "Sam" } },
    { ledger: true, user: { ...verifiedUser, email: 42 } },
    { ledger: undefined, user: verifiedUser },
    { ledger: false, user: verifiedUser },
  ];
  for (const c of cases) {
    const { res, listCalls, logs } = await signInWith(c);
    assert.equal(listCalls.length, 0, JSON.stringify(c));
    assertSignedInWithoutEmail(res, logs);
  }
});

test("sign-in still completes when the mailing list fails or refuses", async () => {
  for (const listFetch of [
    () => { throw new Error("boom " + EMAIL); },
    () => new Response("no", { status: 500 }),
    () => new Response("exists", { status: 409 }),
  ]) {
    const { res, listCalls, logs } = await signInWith({ ledger: true, user: verifiedUser, listFetch });
    assert.equal(listCalls.length, 1);
    assertSignedInWithoutEmail(res, logs);
  }
});

test("sign-in still completes when the mailing list never answers, because the call is aborted", async () => {
  // The list call only ever ends when its AbortSignal fires; nothing else resolves it.
  // AbortSignal.timeout's timer does not keep the process alive, so hold it open while we wait.
  let aborted = false;
  const keepAlive = setTimeout(() => {}, 10000);
  const { res, listCalls, logs } = await signInWith({
    ledger: true,
    user: verifiedUser,
    listFetch: (signal) => new Promise((_, reject) => {
      if (!signal) return; // no bound at all: hangs forever, the test times out
      signal.addEventListener("abort", () => { aborted = true; reject(signal.reason); });
    }),
  });
  clearTimeout(keepAlive);
  assert.equal(listCalls.length, 1);
  assert.equal(aborted, true, "the list call was aborted");
  assertSignedInWithoutEmail(res, logs);
});

test("a merge sign-in never asks for the email scope nor remembers the Ledger tick", () => withEnv(async () => {
  const blobs = new Map();
  login.setStore({
    get: async (k) => blobs.get(k) ?? null,
    put: async (k, v) => { blobs.set(k, v); },
    set: async (k, v) => { blobs.set(k, v); },
    delete: async (k) => { blobs.delete(k); },
  });
  try {
    const session = auth.sign({ sub: "auth0|b", name: "Sam", exp: Date.now() + 60000 }, SECRET);
    const event = { ...loginEvent({ return: "/beta/a234e", merge: "1", ledger: "1" }) };
    event.headers = { ...event.headers, cookie: `ff_session=${session}` };
    const res = await login.handler(event);
    assert.ok(stateFrom(res).merge, "the merge is in progress");
    assert.equal(new URL(res.headers.Location).searchParams.get("scope"), "openid profile");
    assert.equal(stateFrom(res).ledger, undefined);
  } finally { login.setStore(null); }
}));
