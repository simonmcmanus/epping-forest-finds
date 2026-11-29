/**
 * Ledger email (scripts/send-ledger-email.js): which editions get announced, when nothing is sent, and what a
 * send to the mailing list looks like. EmailOctopus and the live site are replaced by an injected fetch.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const ledger = require("../scripts/send-ledger-email.js");

const KEY = "key-SECRET-123";
const LIST = "list-abc-123";
const ADDRESS = "walker@example.com";

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body || {}),
  };
}

/** A fake network: the site serves editions, EmailOctopus holds campaigns. Records every call. */
function fakeNetwork({ siteStatus = 200, existing = [], apiStatus = 200 } = {}) {
  const calls = { site: [], api: [] };
  async function fetchImpl(url, options = {}) {
    const u = String(url);
    if (u.startsWith("https://site.test/")) {
      calls.site.push(u);
      return response(typeof siteStatus === "function" ? siteStatus(calls.site.length) : siteStatus, {});
    }
    calls.api.push({ url: u, method: options.method || "GET", body: options.body, headers: options.headers });
    if (apiStatus !== 200) return response(apiStatus, { error: `rejected ${ADDRESS}` });
    if ((options.method || "GET") === "GET") return response(200, { data: existing });
    return response(200, { id: "camp-1" });
  }
  return { fetchImpl, calls };
}

function baseOptions(network, extra = {}) {
  const logs = [];
  return {
    logs,
    options: {
      env: {
        EMAILOCTOPUS_API_KEY: KEY,
        EMAILOCTOPUS_LIST_ID: LIST,
        LEDGER_EMAIL_ENABLED: "true",
        LEDGER_SITE_BASE: "https://site.test",
        LEDGER_WAIT_TIMEOUT_MS: "90000",
        LEDGER_WAIT_INTERVAL_MS: "30000",
      },
      fetch: network.fetchImpl,
      sleep: async () => {},
      now: (() => {
        let t = 0;
        return () => (t += 0);
      })(),
      log: (m) => logs.push(String(m)),
      ...extra,
    },
  };
}

test("only well-formed edition file names are treated as editions", () => {
  const names = [
    "reports/epping-forest-ledger-2026-11-28.html",
    "reports/epping-forest-ledger-draft.html",
    "reports/epping-forest-ledger-2026-11-28.md",
    "reports/epping-forest-ledger-2026-13-45.html",
    "reports/index.html",
    "other/epping-forest-ledger-2026-11-21.html",
  ];
  assert.deepStrictEqual(ledger.editionDatesFromFiles(names), ["2026-11-28"]);
});

test("only editions added in the push are selected, not modified or deleted ones", () => {
  const status = [
    "A\treports/epping-forest-ledger-2026-11-28.html",
    "M\treports/epping-forest-ledger-2026-11-21.html",
    "D\treports/epping-forest-ledger-2026-11-14.html",
    "A\treports/index.html",
  ].join("\n");
  assert.deepStrictEqual(ledger.addedEditionDates(status), ["2026-11-28"]);
});

test("the subject names the edition date in UK style", () => {
  const email = ledger.buildEmail("2026-11-28", "https://site.test");
  assert.strictEqual(email.subject, "Epping Forest Ledger: 28 November 2026");
  assert.ok(email.html.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(email.text.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
});

test("a dry run reports the editions and makes no EmailOctopus or site calls", async () => {
  const network = fakeNetwork();
  const { options, logs } = baseOptions(network);
  options.env.LEDGER_EMAIL_ENABLED = "false";
  const result = await ledger.run(["2026-11-28"], options);
  assert.strictEqual(network.calls.api.length, 0);
  assert.strictEqual(network.calls.site.length, 0);
  assert.deepStrictEqual(result.sent, []);
  assert.ok(logs.some((l) => l.includes("2026-11-28") && /dry/i.test(l)));
});

test("a live send creates one campaign for the list with the edition link and an unsubscribe tag", async () => {
  const network = fakeNetwork();
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  const writes = network.calls.api.filter((c) => c.method !== "GET");
  const creates = writes.filter((c) => c.method === "POST");
  assert.strictEqual(creates.length, 1);
  const all = writes.map((c) => c.url + (c.body || "")).join("\n");
  assert.ok(all.includes(LIST), "campaign is addressed to the configured list");
  assert.ok(all.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(all.includes(ledger.UNSUBSCRIBE_TAG), "every message carries the unsubscribe tag");
  assert.ok(all.includes("2026-11-28"), "campaign name carries the date for deduping");
  for (const c of network.calls.api) {
    assert.strictEqual(c.headers.Authorization, `Bearer ${KEY}`);
  }
});

test("an edition that already has a campaign is skipped and nothing is sent twice", async () => {
  const network = fakeNetwork({ existing: [{ id: "old", name: "Epping Forest Ledger 2026-11-28" }] });
  const { options, logs } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, []);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(network.calls.api.filter((c) => c.method !== "GET").length, 0);
  assert.ok(logs.some((l) => /already/i.test(l)));
});

test("the edition page is polled until it is live, then sent", async () => {
  const network = fakeNetwork({ siteStatus: (n) => (n < 3 ? 404 : 200) });
  const sleeps = [];
  const { options } = baseOptions(network, { sleep: async (ms) => sleeps.push(ms) });
  const result = await ledger.run(["2026-11-28"], options);
  assert.strictEqual(network.calls.site.length, 3);
  assert.deepStrictEqual(sleeps, [30000, 30000]);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
});

test("a page that never goes live fails the run and sends nothing", async () => {
  const network = fakeNetwork({ siteStatus: 404 });
  let clock = 0;
  const { options } = baseOptions(network, {
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  });
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /never went live|not live/i);
  assert.ok(network.calls.site.length >= 2);
  assert.strictEqual(network.calls.api.length, 0);
});

test("an EmailOctopus error fails the run with the status and leaks neither the key nor an address", async () => {
  const network = fakeNetwork({ apiStatus: 401 });
  const { options, logs } = baseOptions(network);
  let message = "";
  await assert.rejects(
    () => ledger.run(["2026-11-28"], options),
    (error) => {
      message = error.message;
      return /401/.test(message);
    }
  );
  const everything = [message, ...logs].join("\n");
  assert.ok(!everything.includes(KEY));
  assert.ok(!everything.includes(ADDRESS));
});

test("a failed send is not reported as sent when creating the campaign is refused", async () => {
  const calls = [];
  async function fetchImpl(url, options = {}) {
    const u = String(url);
    calls.push(options.method || "GET");
    if (u.startsWith("https://site.test/")) return response(200, {});
    if ((options.method || "GET") === "GET") return response(200, { data: [] });
    return response(500, {});
  }
  const { options } = baseOptions({ fetchImpl });
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /500/);
});
