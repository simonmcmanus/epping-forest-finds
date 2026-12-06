/**
 * Sign-up endpoint (netlify/functions/subscribe.js): what it accepts, what it refuses, and what it sends
 * upstream. The closed alpha gate has its own suite, test/alpha-gate.test.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const subscribe = require("../netlify/functions/subscribe.js");

test("an address with a name, an at-sign and a dotted domain is accepted", () => {
  assert.strictEqual(subscribe.isPlausibleEmail("walker@example.co.uk"), true);
  assert.strictEqual(subscribe.isPlausibleEmail("  spaced@example.com  "), true);
});

test("obvious rubbish is rejected before a network call is made", () => {
  for (const value of ["", "nope", "no@domain", "two@@at.com", "has space@example.com", null, 42]) {
    assert.strictEqual(
      subscribe.isPlausibleEmail(value),
      false,
      `${JSON.stringify(value)} should not be treated as an email address`
    );
  }
});

test("a filled honeypot field marks the submission automated", () => {
  assert.strictEqual(subscribe.looksAutomated({ website: "http://spam.example" }), true);
});

test("a fast submission is not rejected because browser autofill can be immediate", () => {
  assert.strictEqual(subscribe.looksAutomated({ renderedAt: Date.now() }), false);
});

test("a silently accepted honeypot submission is visible in privacy-safe function logs", async () => {
  const messages = [];
  const originalInfo = console.info;
  console.info = (message) => messages.push(message);

  try {
    const result = await subscribe.handler(
      {
        httpMethod: "POST",
        body: JSON.stringify({
          email: "walker@example.com",
          consent: true,
          website: "filled-by-autofill",
        }),
      },
      { awsRequestId: "test-request" }
    );

    assert.strictEqual(result.statusCode, 200);
    assert.ok(messages.some((message) => message.includes("[test-request]")));
    assert.ok(messages.some((message) => message.includes("honeypot")));
    assert.ok(messages.every((message) => !message.includes("walker@example.com")));
  } finally {
    console.info = originalInfo;
  }
});

test("the consent wording is recorded so it survives later copy changes", () => {
  assert.match(subscribe.CONSENT_WORDING, /access to the community features and weekly Epping Forest Ledger updates\./);
  assert.doesNotMatch(subscribe.CONSENT_WORDING, /launch news|early tester|when they launch/i);
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../index.html"), "utf8");
  assert.ok(html.includes(`<p class="signup-intro" id="signupConsent">${subscribe.CONSENT_WORDING}</p>`));
});

test("the endpoint still requires affirmative consent from the signup action", async () => {
  for (const consent of [undefined, false, "true"]) {
    const result = await subscribe.handler({
      httpMethod: "POST",
      body: JSON.stringify({ email: "walker@example.com", consent })
    });
    assert.strictEqual(result.statusCode, 400);
    assert.strictEqual(JSON.parse(result.body).error, "Please use the ‘Email me updates’ button to sign up.");
  }
});

test("a request body that is JSON but not an object is refused with a 400, not an error", async () => {
  for (const body of ["null", "42", "\"walker@example.com\""]) {
    const result = await subscribe.handler({ httpMethod: "POST", body }, {});
    assert.strictEqual(result.statusCode, 400, `body ${body} should be refused`);
  }
});

// Configuration is read when the module loads, so each suite that needs it loads a fresh copy.
const BREVO_ENV = {
  BREVO_API_KEY: "test-key-SECRET",
  BREVO_LIST_ID: "7",
};
function loadSubscribeWithUpstream() {
  const saved = {};
  for (const k of Object.keys(BREVO_ENV)) { saved[k] = process.env[k]; process.env[k] = BREVO_ENV[k]; }
  delete require.cache[require.resolve("../netlify/functions/subscribe.js")];
  try {
    return require("../netlify/functions/subscribe.js");
  } finally {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

/** Fake Brevo. `answer` is a status, a {status, body} object, or "network" to throw. Captures all output. */
async function withBrevo(answer, run) {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const originalInfo = console.info;
  const calls = [];
  const output = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    if (answer === "network") throw new Error("connect ECONNREFUSED");
    const { status, body } = typeof answer === "number" ? { status: answer, body: { code: "x", message: "secret upstream detail" } } : answer;
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  console.error = (m) => output.push(String(m));
  console.info = (m) => output.push(String(m));
  try {
    return await run(calls, output);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
    console.info = originalInfo;
  }
}

const signUp = (sub, email) => sub.handler({ httpMethod: "POST", body: JSON.stringify({ email, consent: true }) }, {});
const EMAIL = "walker@example.com";
const UNAVAILABLE = { error: "Sign-up is temporarily unavailable. Please try again later." };

test("Sign-up makes one create-contact call with the list and consent record, and never overwrites a contact", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await signUp(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.brevo.com/v3/contacts");
    assert.equal(calls[0].headers["api-key"], "test-key-SECRET");
    assert.equal(calls[0].body.email, EMAIL);
    assert.deepEqual(calls[0].body.listIds, [7]);
    assert.equal(calls[0].body.updateEnabled, false);
    assert.equal(calls[0].body.templateId, undefined);
    assert.equal(calls[0].body.attributes.CONSENT_WORDING, sub.CONSENT_WORDING);
    assert.ok(!Number.isNaN(Date.parse(calls[0].body.attributes.CONSENT_AT)));
  });
});

test("Sign-up answers an address Brevo already holds exactly like a new one, revealing no membership", async () => {
  const sub = loadSubscribeWithUpstream();
  let fresh;
  await withBrevo(201, async () => { fresh = await signUp(sub, EMAIL); });
  await withBrevo({ status: 400, body: { code: "duplicate_parameter", message: "Contact already exist" } }, async () => {
    const result = await signUp(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.equal(result.body, fresh.body);
  });
});

test("Sign-up tells the visitor to check an address Brevo rejects as invalid", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo({ status: 400, body: { code: "invalid_parameter", message: "bad" } }, async () => {
    const result = await signUp(sub, "name@domain.c");
    assert.equal(result.statusCode, 400);
    assert.deepEqual(JSON.parse(result.body), { error: "We could not add that address. Please check it and try again." });
  });
});

test("Sign-up stays 'temporarily unavailable' for other refusals, server faults and network failure", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const answer of [{ status: 400, body: { code: "unauthorized" } }, 401, 403, 404, 429, 500, 503, "network"]) {
    await withBrevo(answer, async () => {
      const result = await signUp(sub, EMAIL);
      assert.equal(result.statusCode, 502, JSON.stringify(answer));
      assert.deepEqual(JSON.parse(result.body), UNAVAILABLE);
    });
  }
});

test("Sign-up output never contains the key, the address or Brevo's response text", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const answer of [201, 500, 401, "network", { status: 400, body: { code: "duplicate_parameter", message: "secret upstream detail" } }]) {
    await withBrevo(answer, async (calls, output) => {
      const result = await signUp(sub, EMAIL);
      const everything = output.join("\n") + result.body;
      assert.ok(!everything.includes("test-key-SECRET"));
      assert.ok(!everything.includes(EMAIL));
      assert.ok(!everything.includes("secret upstream detail"));
      assert.ok(!everything.includes("ECONNREFUSED"));
    });
  }
});

test("Sign-up silently accepts a honeypot submission without calling Brevo", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await sub.handler({ httpMethod: "POST", body: JSON.stringify({ email: EMAIL, consent: true, website: "x" }) }, {});
    assert.equal(result.statusCode, 200);
    assert.equal(calls.length, 0);
  });
});

test("Sign-up without consent is refused and Brevo is not called", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await sub.handler({ httpMethod: "POST", body: JSON.stringify({ email: EMAIL }) }, {});
    assert.equal(result.statusCode, 400);
    assert.equal(calls.length, 0);
  });
});

test("Sign-up reports unavailable when Brevo is not configured", async () => {
  delete require.cache[require.resolve("../netlify/functions/subscribe.js")];
  const sub = require("../netlify/functions/subscribe.js");
  await withBrevo(201, async (calls) => {
    const result = await signUp(sub, EMAIL);
    assert.equal(result.statusCode, 500);
    assert.deepEqual(JSON.parse(result.body), UNAVAILABLE);
    assert.equal(calls.length, 0);
  });
});

// Runs a valid sign-up against a freshly loaded function with Brevo configured and mocked, and returns the
// consent wording that was stored with the contact.
async function recordedConsentFor(extra) {
  const modulePath = require.resolve("../netlify/functions/subscribe.js");
  const saved = { key: process.env.BREVO_API_KEY, list: process.env.BREVO_LIST_ID, fetch: global.fetch };
  const sent = [];
  process.env.BREVO_API_KEY = "test-key";
  process.env.BREVO_LIST_ID = "7";
  global.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, status: 201, json: async () => ({}) };
  };
  delete require.cache[modulePath];
  try {
    const configured = require(modulePath);
    const result = await configured.handler({
      httpMethod: "POST",
      body: JSON.stringify({ email: "walker@example.com", consent: true, ...extra })
    });
    assert.strictEqual(result.statusCode, 200);
    assert.strictEqual(sent.length, 1);
    return sent[0].attributes.CONSENT_WORDING;
  } finally {
    global.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = saved.key;
    if (saved.list === undefined) delete process.env.BREVO_LIST_ID; else process.env.BREVO_LIST_ID = saved.list;
    delete require.cache[modulePath];
  }
}

test("a sign-up from the beta page records the beta consent wording", async () => {
  const wording = await recordedConsentFor({ source: "beta" });
  assert.strictEqual(
    wording,
    "By ticking “Email me about events and new businesses around Epping Forest”, you agree to receive emails from Epping Forest Finds about local events, new businesses and road and access notices in the weekly Epping Forest Ledger."
  );
  assert.strictEqual(wording, subscribe.BETA_CONSENT_WORDING);
  assert.notStrictEqual(wording, subscribe.CONSENT_WORDING);
});

test("a homepage sign-up, with or without an unknown source, still records the homepage consent wording", async () => {
  assert.strictEqual(await recordedConsentFor({}), subscribe.CONSENT_WORDING);
  assert.strictEqual(await recordedConsentFor({ source: "homepage" }), subscribe.CONSENT_WORDING);
  assert.strictEqual(await recordedConsentFor({ source: "Beta" }), subscribe.CONSENT_WORDING);
  assert.strictEqual(await recordedConsentFor({ source: { x: 1 } }), subscribe.CONSENT_WORDING);
});
