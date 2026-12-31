/**
 * Sign-up endpoint (netlify/functions/subscribe.js): what it accepts, what it refuses, and what it sends
 * upstream. The closed alpha gate has its own suite, test/alpha-gate.test.js.
 */

"use strict";

const test = require("node:test");
const holdClockMidHour = require("./helpers/hold-clock");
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

test("the consent wording is recorded so it survives later copy changes, and is what the form shows", () => {
  assert.match(subscribe.BETA_CONSENT_WORDING, /^We’ll email you about the beta\. Unsubscribe from any email\.$/);
  assert.strictEqual(subscribe.CONSENT_WORDING, "I’d also like to receive weekly ledger updates about the forest. We’ll email you about the beta. Unsubscribe from any email.");
  for (const wording of [subscribe.BETA_CONSENT_WORDING, subscribe.CONSENT_WORDING]) {
    assert.doesNotMatch(wording, /waitlist|launch news|early tester|when they launch/i);
  }
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../index.html"), "utf8");
  assert.ok(html.includes(`<p class="form-small" id="signupConsent">${subscribe.BETA_CONSENT_WORDING}</p>`));
  // The Ledger record is what the person saw when they agreed: the box label, then the consent line.
  const label = /<label for="ledger">([^<]*)<\/label>/.exec(html)[1];
  assert.strictEqual(subscribe.CONSENT_WORDING, `${label}. ${subscribe.BETA_CONSENT_WORDING}`);
});

test("the endpoint still requires affirmative consent from the signup action", async () => {
  for (const consent of [undefined, false, "true"]) {
    const result = await subscribe.handler({
      httpMethod: "POST",
      body: JSON.stringify({ email: "walker@example.com", consent })
    });
    assert.strictEqual(result.statusCode, 400);
    assert.strictEqual(JSON.parse(result.body).error, "Please use the ‘Join the waiting list’ button to sign up.");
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
  BREVO_BETA_LIST_ID: "9",
};
function loadSubscribeWithUpstream(overrides = {}) {
  const saved = {};
  const env = { ...BREVO_ENV, ...overrides };
  for (const k of Object.keys(env)) {
    saved[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
  delete require.cache[require.resolve("../netlify/functions/subscribe.js")];
  try {
    return require("../netlify/functions/subscribe.js");
  } finally {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

/** Fake Brevo. `answer` is a status, a {status, body} object, "network" to throw, or an array of those, one per
 * call (the last repeats). Captures all output. */
async function withBrevo(answer, run) {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const originalInfo = console.info;
  const calls = [];
  const output = [];
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method, headers: options.headers, body: JSON.parse(options.body) });
    const next = Array.isArray(answer) ? answer[Math.min(calls.length, answer.length) - 1] : answer;
    if (next === "network") throw new Error("connect ECONNREFUSED");
    const { status, body } = typeof next === "number" ? { status: next, body: { code: "x", message: "secret upstream detail" } } : next;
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

const signUp = (sub, email, extra = {}) => sub.handler({ httpMethod: "POST", body: JSON.stringify({ email, consent: true, ...extra }) }, {});
const ticked = (sub, email) => signUp(sub, email, { ledger: true });
const EMAIL = "walker@example.com";
const UNAVAILABLE = { error: "Sign-up is temporarily unavailable. Please try again later." };

test("Sign-up makes one create-contact call with the beta list and its consent record, and never overwrites a contact", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await signUp(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.brevo.com/v3/contacts");
    assert.equal(calls[0].headers["api-key"], "test-key-SECRET");
    assert.equal(calls[0].body.email, EMAIL);
    assert.deepEqual(calls[0].body.listIds, [9]);
    assert.equal(calls[0].body.updateEnabled, false);
    assert.equal(calls[0].body.templateId, undefined);
    assert.equal(calls[0].body.attributes.BETA_CONSENT_WORDING, sub.BETA_CONSENT_WORDING);
    assert.ok(!Number.isNaN(Date.parse(calls[0].body.attributes.BETA_CONSENT_AT)));
    assert.deepEqual(Object.keys(calls[0].body.attributes).sort(), ["BETA_CONSENT_AT", "BETA_CONSENT_WORDING"], "no Ledger consent is recorded");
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

const EXISTING = { status: 400, body: { code: "duplicate_parameter", message: "Contact already exist" } };

const ADD_URL = "https://api.brevo.com/v3/contacts/lists/9/contacts/add";
const LEDGER_ADD_URL = "https://api.brevo.com/v3/contacts/lists/7/contacts/add";

test("Sign-up puts an existing contact on our list and records the consent given now", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const added of [{ status: 201, body: {} }, { status: 204, body: {} }]) {
    await withBrevo([EXISTING, added, 204], async (calls) => {
      const result = await signUp(sub, `  ${EMAIL} `);
      assert.equal(result.statusCode, 200, JSON.stringify(added));
      assert.deepEqual(JSON.parse(result.body), { ok: true });
      assert.equal(calls.length, 3);
      assert.equal(calls[1].url, ADD_URL);
      assert.equal(calls[1].headers["api-key"], "test-key-SECRET");
      assert.deepEqual(calls[1].body, { emails: [EMAIL] });
      assert.equal(calls[2].method, "PUT");
      assert.equal(calls[2].url, "https://api.brevo.com/v3/contacts/walker%40example.com");
      assert.equal(calls[2].headers["api-key"], "test-key-SECRET");
      assert.deepEqual(Object.keys(calls[2].body), ["attributes"]);
      assert.equal(calls[2].body.attributes.BETA_CONSENT_WORDING, sub.BETA_CONSENT_WORDING);
      assert.ok(!Number.isNaN(Date.parse(calls[2].body.attributes.BETA_CONSENT_AT)));
      assert.equal(calls[2].body.attributes.CONSENT_WORDING, undefined, "an existing Ledger record is not replaced");
    });
  }
});

test("Sign-up leaves the record of a contact already on our list as it was", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo([EXISTING, { status: 400, body: { code: "invalid_parameter", message: "Contact already in list" } }], async (calls) => {
    const result = await signUp(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(calls.length, 2);
  });
});

test("Sign-up still succeeds when only recording an added contact's consent fails, logging no personal data", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const recorded of [400, 401, 429, 500, "network"]) {
    await withBrevo([EXISTING, { status: 201, body: {} }, recorded], async (calls, output) => {
      const result = await signUp(sub, EMAIL);
      assert.equal(result.statusCode, 200, String(recorded));
      assert.deepEqual(JSON.parse(result.body), { ok: true });
      assert.equal(calls.length, 3);
      const everything = output.join("\n");
      assert.match(everything, /consent record/);
      if (recorded !== "network") assert.ok(everything.includes(String(recorded)));
      for (const secret of ["test-key-SECRET", EMAIL, "walker%40", "api.brevo.com", "secret upstream detail", "ECONNREFUSED"]) {
        assert.ok(!everything.includes(secret), secret);
      }
    });
  }
});

test("Sign-up still succeeds when recording an added contact's consent hangs", { timeout: 2000 }, async () => {
  const sub = loadSubscribeWithUpstream();
  const originalTimeout = AbortSignal.timeout;
  const limits = [];
  // Expire the time limit at once, so the test does not wait for it.
  AbortSignal.timeout = (ms) => { limits.push(ms); const c = new AbortController(); setImmediate(() => c.abort()); return c.signal; };
  try {
    await withBrevo([EXISTING, { status: 201, body: {} }, 204], async (calls, output) => {
      const answer = global.fetch;
      global.fetch = (url, options) => options.method !== "PUT" ? answer(url, options) : new Promise((resolve, reject) => {
        if (options.signal) options.signal.addEventListener("abort", () => reject(options.signal.reason));
      });
      const result = await signUp(sub, EMAIL);
      assert.equal(result.statusCode, 200);
      assert.deepEqual(JSON.parse(result.body), { ok: true });
      assert.deepEqual(limits, [3000]);
      const everything = output.join("\n");
      assert.match(everything, /consent record request failed/);
      assert.ok(!everything.includes(EMAIL));
    });
  } finally {
    AbortSignal.timeout = originalTimeout;
  }
});

test("Sign-up says 'temporarily unavailable' when an existing contact cannot be added to the list", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const added of [401, 404, 429, 500, "network"]) {
    await withBrevo([EXISTING, added], async (calls, output) => {
      const result = await signUp(sub, EMAIL);
      assert.equal(result.statusCode, 502, String(added));
      assert.deepEqual(JSON.parse(result.body), UNAVAILABLE);
      const everything = output.join("\n") + result.body;
      for (const secret of ["test-key-SECRET", EMAIL, "secret upstream detail", "ECONNREFUSED", "Contact already exist"]) {
        assert.ok(!everything.includes(secret), secret);
      }
    });
  }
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

test("Sign-up with the Ledger box ticked puts a new address on both lists and records both consents", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await ticked(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.listIds, [9, 7]);
    assert.equal(calls[0].body.attributes.BETA_CONSENT_WORDING, sub.BETA_CONSENT_WORDING);
    assert.equal(calls[0].body.attributes.CONSENT_WORDING, sub.CONSENT_WORDING);
    assert.ok(!Number.isNaN(Date.parse(calls[0].body.attributes.CONSENT_AT)));
  });
});

test("Sign-up leaves the Ledger list alone unless the box is ticked", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const ledger of [undefined, false, "true", "yes"]) {
    await withBrevo([EXISTING, { status: 201, body: {} }, 204], async (calls) => {
      await signUp(sub, EMAIL, { ledger });
      assert.ok(calls.every((call) => call.url !== LEDGER_ADD_URL), String(ledger));
      assert.equal(calls.length, 3);
    });
  }
});

test("Sign-up with the Ledger box ticked adds an existing contact to both lists, with each list's consent", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo([EXISTING, { status: 201, body: {} }, 204, { status: 201, body: {} }, 204], async (calls) => {
    const result = await ticked(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(calls.map((call) => call.url).filter((url) => url.endsWith("/add")), [ADD_URL, LEDGER_ADD_URL]);
    assert.equal(calls[2].body.attributes.BETA_CONSENT_WORDING, sub.BETA_CONSENT_WORDING);
    assert.equal(calls[4].body.attributes.CONSENT_WORDING, sub.CONSENT_WORDING);
  });
});

test("Sign-up answers neutrally when a ticked address is already on both lists, and changes no record", async () => {
  const sub = loadSubscribeWithUpstream();
  const already = { status: 400, body: { code: "invalid_parameter", message: "Contact already in list" } };
  await withBrevo([EXISTING, already, already], async (calls) => {
    const result = await ticked(sub, EMAIL);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(calls.length, 3);
  });
});

test("Sign-up says 'temporarily unavailable' when a ticked existing contact cannot be added to the Ledger list", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo([EXISTING, { status: 201, body: {} }, 204, 500], async () => {
    const result = await ticked(sub, EMAIL);
    assert.equal(result.statusCode, 502);
    assert.deepEqual(JSON.parse(result.body), UNAVAILABLE);
  });
});

test("Sign-up is unavailable, with no call to Brevo, when a list it needs is not configured", async () => {
  const cases = [
    [{ BREVO_BETA_LIST_ID: undefined }, {}],
    [{ BREVO_BETA_LIST_ID: "beta" }, {}],
    [{ BREVO_LIST_ID: undefined }, { ledger: true }],
  ];
  for (const [env, extra] of cases) {
    const sub = loadSubscribeWithUpstream(env);
    await withBrevo(201, async (calls) => {
      const result = await signUp(sub, EMAIL, extra);
      assert.equal(result.statusCode, 500, JSON.stringify(env));
      assert.deepEqual(JSON.parse(result.body), UNAVAILABLE);
      assert.equal(calls.length, 0);
    });
  }
});

test("Sign-up without JavaScript and the Ledger box ticked joins both lists and says the Ledger is coming", async () => {
  const sub = loadSubscribeWithUpstream();
  for (const ledger of ["yes", "on"]) {
    await withBrevo(201, async (calls) => {
      const result = await postForm(sub, { email: EMAIL, consent: "yes", website: "", ledger });
      assertReadablePage(result, 200, "You’re signed up", "You’re on the list, and you’ll get the weekly Epping Forest Ledger too.");
      assert.deepEqual(calls[0].body.listIds, [9, 7]);
    });
  }
});

// The homepage form before (or without) JavaScript: the browser posts it itself and shows whatever comes back.
const postForm = (sub, fields, extra = {}) => sub.handler({
  httpMethod: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
  body: new URLSearchParams(fields).toString(),
  ...extra,
}, {});

function assertReadablePage(result, status, heading, text) {
  assert.equal(result.statusCode, status);
  assert.equal(result.headers["Content-Type"], "text/html; charset=utf-8");
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.match(result.body, /^<!doctype html>/);
  assert.ok(result.body.includes(`<h1>${heading}</h1>`), heading);
  assert.ok(result.body.includes(text), text);
  assert.match(result.body, /<a [^>]*href="\/(#signup)?"[^>]*>Back to the homepage<\/a>/);
  assert.ok(!result.body.includes(EMAIL), "the address is not echoed");
}

test("Sign-up without JavaScript adds the address and answers with a readable confirmation page", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await postForm(sub, { email: EMAIL, consent: "yes", website: "" });
    assertReadablePage(result, 200, "You’re signed up", "You’re on the list. We’ll be in touch soon.");
    assert.ok(!result.body.includes("Ledger"));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.listIds, [9]);
    assert.equal(calls[0].body.email, EMAIL);
    assert.equal(calls[0].body.attributes.BETA_CONSENT_WORDING, sub.BETA_CONSENT_WORDING);
  });
});

test("Sign-up without JavaScript reads a base64-encoded body", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const body = Buffer.from(new URLSearchParams({ email: EMAIL, consent: "yes" }).toString()).toString("base64");
    const result = await postForm(sub, {}, { body, isBase64Encoded: true });
    assert.equal(result.statusCode, 200);
    assert.equal(calls[0].body.email, EMAIL);
  });
});

test("Sign-up without JavaScript explains each refusal on a readable page", async () => {
  const sub = loadSubscribeWithUpstream();
  const cases = [
    [{ email: "nope", consent: "yes" }, 201, 400, "Please enter a valid email address."],
    [{ email: EMAIL }, 201, 400, "Please use the ‘Join the waiting list’ button to sign up."],
    [{ email: EMAIL, consent: "yes" }, { status: 400, body: { code: "invalid_parameter" } }, 400, "We could not add that address. Please check it and try again."],
    [{ email: EMAIL, consent: "yes" }, 500, 502, "Sign-up is temporarily unavailable. Please try again later."],
  ];
  for (const [fields, answer, status, message] of cases) {
    await withBrevo(answer, async () => {
      assertReadablePage(await postForm(sub, fields), status, "Join the beta waiting list", message);
    });
  }
});

test("Sign-up without JavaScript silently accepts a honeypot submission", async () => {
  const sub = loadSubscribeWithUpstream();
  await withBrevo(201, async (calls) => {
    const result = await postForm(sub, { email: EMAIL, consent: "yes", website: "x" });
    assertReadablePage(result, 200, "You’re signed up", "You’re on the list.");
    assert.equal(calls.length, 0);
  });
});

// The hourly limit for one network. A memory store stands in for the community store.
function limitStore() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null; },
    async put(key, value) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async putIfNew(key, value) {
      if (data.has(key)) return false;
      data.set(key, JSON.parse(JSON.stringify(value)));
      return true;
    },
    async list(prefix) { return [...data.keys()].filter((key) => key.startsWith(prefix)); },
    async delete(key) { data.delete(key); },
  };
}
const from = (ip, form = false) => ({
  httpMethod: "POST",
  headers: { "x-nf-client-connection-ip": ip, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
  body: form ? new URLSearchParams({ email: EMAIL, consent: "yes" }).toString() : JSON.stringify({ email: EMAIL, consent: true }),
});
const TOO_MANY = "Too many tries. Try again in an hour.";

test("Sign-up refuses the twenty-first try in an hour from one network, on both the script and no-script paths", async (t) => {
  holdClockMidHour(t);
  const sub = loadSubscribeWithUpstream();
  const store = limitStore();
  sub.setStore(store);
  await withBrevo(201, async (calls, output) => {
    for (let i = 0; i < 20; i += 1) assert.equal((await sub.handler(from("203.0.113.5"), {})).statusCode, 200, `try ${i + 1}`);
    const over = await sub.handler(from("203.0.113.5"), {});
    assert.equal(over.statusCode, 429);
    assert.deepEqual(JSON.parse(over.body), { error: TOO_MANY });
    assertReadablePage(await sub.handler(from("203.0.113.5", true), {}), 429, "Join the beta waiting list", TOO_MANY);
    assert.equal(calls.length, 20);
    assert.equal((await sub.handler(from("198.51.100.7"), {})).statusCode, 200, "another network is unaffected");
    const kept = JSON.stringify([...store.data]) + output.join("\n");
    assert.ok(!kept.includes("203.0.113.5"), "the address is not stored or logged");
    assert.ok(!kept.includes(EMAIL));
  });
});

test("Sign-up refused for a mistake does not use up the network's hourly allowance", async () => {
  const sub = loadSubscribeWithUpstream();
  const store = limitStore();
  sub.setStore(store);
  await withBrevo(201, async () => {
    await sub.handler({ httpMethod: "POST", headers: from("203.0.113.5").headers, body: JSON.stringify({ email: "nope", consent: true }) }, {});
    await sub.handler({ httpMethod: "POST", headers: from("203.0.113.5").headers, body: JSON.stringify({ email: EMAIL }) }, {});
  });
  assert.equal(store.data.size, 0);
});

test("Sign-up still goes through when the limit's store cannot be opened, read, written or does not answer", async () => {
  const down = async () => { throw new Error("store down"); };
  const stores = {
    unconfigured: { get get() { throw new Error("not configured"); } },
    unreadable: { get: down, put: down },
    unwritable: { get: async () => null, put: down },
    hanging: { get: () => new Promise(() => {}), put: down },
    unlistable: { ...limitStore(), list: down },
    uncreatable: { ...limitStore(), putIfNew: down },
    hangingCreate: { ...limitStore(), putIfNew: () => new Promise(() => {}) },
  };
  for (const [name, store] of Object.entries(stores)) {
    const sub = loadSubscribeWithUpstream();
    sub.setStore(store);
    await withBrevo(201, async (calls) => {
      const result = await sub.handler(from("203.0.113.5"), {});
      assert.equal(result.statusCode, 200, name);
      assert.equal(calls.length, 1, name);
    });
  }
});

test("Sign-up holds the hourly limit when one network sends many tries at once", async (t) => {
  holdClockMidHour(t);
  const sub = loadSubscribeWithUpstream();
  sub.setStore(limitStore());
  await withBrevo(201, async (calls) => {
    const results = await Promise.all(Array.from({ length: 50 }, () => sub.handler(from("203.0.113.5"), {})));
    assert.equal(results.filter((r) => r.statusCode === 200).length, 20);
    assert.equal(results.filter((r) => r.statusCode === 429).length, 30);
    assert.equal(calls.length, 20);
  });
});

test("Sign-up refuses the over-limit tries of a burst when the store is too slow to try every slot in time", async (t) => {
  holdClockMidHour(t);
  const sub = loadSubscribeWithUpstream();
  const store = limitStore();
  const create = store.putIfNew;
  store.putIfNew = async (key, value) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return create(key, value);
  };
  sub.setStore(store);
  await withBrevo(201, async (calls) => {
    const results = await Promise.all(Array.from({ length: 50 }, () => sub.handler(from("203.0.113.5"), {})));
    const accepted = results.filter((r) => r.statusCode === 200).length;
    assert.ok(accepted > 0 && accepted <= 20, `accepted ${accepted}`);
    assert.equal(results.filter((r) => r.statusCode === 429).length, 50 - accepted);
    assert.equal(calls.length, accepted);
    // Long enough for every abandoned attempt to have finished, had it carried on.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.ok(store.data.size <= accepted + 1, `refused tries took ${store.data.size - accepted} of the hour's slots`);
  });
});

test("Sign-up's record of a network is keyed under a server secret and removed by the daily tidy-up", async () => {
  const { dailyKeyHash, pruneDailyCaps } = require("../netlify/functions/lib/report-rate-limit");
  const sub = loadSubscribeWithUpstream();
  const store = limitStore();
  sub.setStore(store);
  await withBrevo(201, async () => { await sub.handler(from("203.0.113.5"), {}); });
  const keys = [...store.data.keys()];
  assert.equal(keys.length, 1);
  assert.ok(keys[0].includes(dailyKeyHash("203.0.113.5")), keys[0]);
  const DAY = 24 * 60 * 60 * 1000;
  assert.equal(await pruneDailyCaps(store, Date.now()), 0, "today's record stays");
  assert.equal(await pruneDailyCaps(store, Date.now() + 2 * DAY), 1);
  assert.equal(store.data.size, 0);
});

test("the no-JavaScript result page's tab title matches what its heading says, signed up or refused", async () => {
  const sub = loadSubscribeWithUpstream();
  const post = (form) => sub.handler({ httpMethod: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() }, {});
  const shown = (page) => ({ title: page.match(/<title>(.*?)<\/title>/)[1], heading: page.match(/<h1>(.*?)<\/h1>/)[1] });
  await withBrevo(201, async () => {
    const signedUp = await post({ email: EMAIL, consent: "yes" });
    assert.equal(signedUp.statusCode, 200);
    assert.deepEqual(shown(signedUp.body), { title: "You’re signed up | Epping Forest Finds", heading: "You’re signed up" });
    const refused = await post({ email: "not an address", consent: "yes" });
    assert.equal(refused.statusCode, 400);
    assert.deepEqual(shown(refused.body), { title: "Sign-up | Epping Forest Finds", heading: "Join the beta waiting list" });
  });
});
