/**
 * The beta invite page's "Do you want to sign up for the beta as well?" box: ticked, the sign-in's verified email
 * address joins the Brevo beta waiting list (netlify/functions/auth-login.js and auth-callback.js).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const login = require("../netlify/functions/auth-login.js");
const callback = require("../netlify/functions/auth-callback.js");
const { BETA_CONSENT_WORDING } = require("../netlify/functions/subscribe.js");

const ENV = {
  AUTH0_DOMAIN: "tenant.example.auth0.test",
  AUTH0_CLIENT_ID: "client-id-1",
  AUTH0_CLIENT_SECRET: "client-secret-1",
  AUTH_SECRET: "k".repeat(40),
  BREVO_API_KEY: "test-key-SECRET",
  BREVO_BETA_LIST_ID: "9",
  BREVO_LIST_ID: "7",
};
const HOST = { host: "example.test", "x-forwarded-proto": "https" };
const EMAIL = "walker@example.com";
const USER = { sub: "auth0|abc", name: "Sam Walker", email: EMAIL, email_verified: true };

// Signs in as the invite page does, with a stand-in for Auth0 and Brevo. Returns what reached Brevo and the logs.
async function signIn({ query = {}, headers = {}, user = USER, env = {}, brevo } = {}) {
  const saved = { ...process.env };
  const originalFetch = global.fetch;
  const originals = { info: console.info, error: console.error };
  const logs = [];
  const sent = [];
  console.info = (message) => logs.push(String(message));
  console.error = (message) => logs.push(String(message));
  Object.assign(process.env, ENV, env);
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name];
  global.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/oauth/token")) return { ok: true, status: 200, json: async () => ({ access_token: "tok" }) };
    if (String(url).endsWith("/userinfo")) return { ok: true, status: 200, json: async () => user };
    sent.push({ url: String(url), method: options.method, headers: options.headers, body: JSON.parse(options.body) });
    return brevo ? brevo(String(url)) : { ok: true, status: 201, json: async () => ({}) };
  };
  try {
    const started = await login.handler({ queryStringParameters: { return: "/beta/a234e", ...query }, headers: { ...HOST, ...headers } });
    const provider = new URL(started.headers.Location);
    const cookie = started.multiValueHeaders["Set-Cookie"][0].split(";")[0];
    const finished = await callback.handler({
      queryStringParameters: { code: "c", state: provider.searchParams.get("state") },
      headers: { ...HOST, cookie },
    });
    return { sent, logs, finished, scope: provider.searchParams.get("scope") };
  } finally {
    global.fetch = originalFetch;
    Object.assign(console, originals);
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  }
}

const joined = (result) =>
  result.finished.statusCode === 302 &&
  result.finished.headers.Location === "/beta/a234e" &&
  result.finished.multiValueHeaders["Set-Cookie"].some((c) => c.startsWith("ff_session="));

test("ticked, the verified sign-in address joins the beta waiting list with the beta consent", async () => {
  const result = await signIn({ query: { beta: "1" }, headers: { "sec-fetch-site": "same-origin" } });
  assert.strictEqual(result.scope, "openid profile email");
  assert.strictEqual(result.sent.length, 1);
  const [{ url, body, headers }] = result.sent;
  assert.strictEqual(url, "https://api.brevo.com/v3/contacts");
  assert.strictEqual(headers["api-key"], "test-key-SECRET");
  assert.strictEqual(body.email, EMAIL);
  assert.deepStrictEqual(body.listIds, [9]);
  assert.strictEqual(body.updateEnabled, false);
  assert.strictEqual(body.attributes.BETA_CONSENT_WORDING, BETA_CONSENT_WORDING);
  assert.ok(Date.parse(body.attributes.BETA_CONSENT_AT));
  assert.strictEqual(body.attributes.CONSENT_WORDING, undefined);
  assert.ok(joined(result));
});

test("an address Brevo already has is added to the beta list and its consent recorded", async () => {
  const result = await signIn({
    query: { beta: "1" },
    brevo: (url) => url.endsWith("/v3/contacts")
      ? { ok: false, status: 400, json: async () => ({ code: "duplicate_parameter" }) }
      : { ok: true, status: 204, json: async () => ({}) },
  });
  assert.deepStrictEqual(result.sent.map((c) => [c.method, c.url.replace("https://api.brevo.com/v3", "")]), [
    ["POST", "/contacts"],
    ["POST", "/contacts/lists/9/contacts/add"],
    ["PUT", `/contacts/${encodeURIComponent(EMAIL)}`],
  ]);
  assert.strictEqual(result.sent[2].body.attributes.BETA_CONSENT_WORDING, BETA_CONSENT_WORDING);
});

test("unticked, no email address is asked for and Brevo is not called", async () => {
  const result = await signIn();
  assert.strictEqual(result.scope, "openid profile");
  assert.deepStrictEqual(result.sent, []);
  assert.ok(joined(result));
});

test("a link from another site cannot sign anyone up", async () => {
  for (const site of ["cross-site", "same-site", "none"]) {
    const result = await signIn({ query: { beta: "1" }, headers: { "sec-fetch-site": site } });
    assert.deepStrictEqual(result.sent, [], site);
    assert.strictEqual(result.scope, "openid profile", site);
  }
});

test("only the beta invite page's sign-in can join the list", async () => {
  const result = await signIn({ query: { beta: "1", return: "/community" } });
  assert.deepStrictEqual(result.sent, []);
  assert.strictEqual(result.scope, "openid profile");
});

test("admin, merge and app sign-ins never ask for the email address, whatever the link says", async () => {
  const native = { native: "1", challenge: "c".repeat(43), nstate: "n".repeat(16) };
  for (const extra of [{ admin: "1" }, { merge: "1" }, native]) {
    const saved = { ...process.env };
    Object.assign(process.env, ENV);
    try {
      const started = await login.handler({ queryStringParameters: { return: "/beta/a234e", beta: "1", ...extra }, headers: { ...HOST, "sec-fetch-site": "same-origin" } });
      assert.strictEqual(new URL(started.headers.Location).searchParams.get("scope"), "openid profile", Object.keys(extra)[0]);
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  }
});

test("without the beta list configured, nothing is sent and the sign-in still completes", async () => {
  for (const env of [{ BREVO_BETA_LIST_ID: undefined }, { BREVO_API_KEY: undefined }]) {
    const result = await signIn({ query: { beta: "1" }, env });
    assert.deepStrictEqual(result.sent, []);
    assert.ok(joined(result));
  }
});

test("without a verified email nothing is sent, and the log never holds the address", async () => {
  for (const user of [{ ...USER, email_verified: false }, { ...USER, email_verified: undefined }, { sub: "auth0|abc", name: "Sam" }]) {
    const result = await signIn({ query: { beta: "1" }, user });
    assert.deepStrictEqual(result.sent, []);
    assert.ok(joined(result));
    assert.ok(result.logs.some((line) => line.includes("no verified email")));
    assert.ok(result.logs.every((line) => !line.includes(EMAIL)));
  }
});

test("Brevo failing or unreachable never blocks the join, and only the status is logged", async () => {
  for (const [brevo, expected] of [
    [() => ({ ok: false, status: 503, json: async () => ({ message: `no ${EMAIL}` }) }), /503/],
    [() => { throw new Error(`could not post ${EMAIL}`); }, /failed/],
  ]) {
    const result = await signIn({ query: { beta: "1" }, brevo });
    assert.ok(joined(result));
    assert.ok(result.logs.some((line) => expected.test(line)));
    assert.ok(result.logs.every((line) => !line.includes(EMAIL) && !line.includes("SECRET")));
  }
});
