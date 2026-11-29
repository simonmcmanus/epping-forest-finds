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

/**
 * A fake network: the site serves editions, EmailOctopus holds campaigns. Records every call.
 * `pages` is a list of campaign arrays served as a paged listing; `failPut` makes the send step fail.
 */
function fakeNetwork({ siteStatus = 200, existing = [], pages = null, apiStatus = 200, failPut = null, nextUrls = null } = {}) {
  const calls = { site: [], api: [] };
  const listing = pages || [existing];
  let created = 0;
  async function fetchImpl(url, options = {}) {
    const u = String(url);
    if (u.startsWith("https://site.test/")) {
      calls.site.push(u);
      return response(typeof siteStatus === "function" ? siteStatus(calls.site.length) : siteStatus, {});
    }
    const method = options.method || "GET";
    calls.api.push({ url: u, method, body: options.body, headers: options.headers });
    if (!u.startsWith("https://api.emailoctopus.com/")) return response(200, { data: [] });
    if (apiStatus !== 200) return response(apiStatus, { error: `rejected ${ADDRESS}` });
    if (method === "GET") {
      const index = Number((/[?&]page=(\d+)/.exec(u) || [0, 0])[1]);
      const body = { data: listing[index] || [] };
      if (nextUrls) body.paging = { next: { url: nextUrls[index] || null } };
      else if (index + 1 < listing.length) body.paging = { next: { url: `/campaigns?limit=100&page=${index + 1}` } };
      return response(200, body);
    }
    if (method === "PUT" && failPut && failPut(calls.api.filter((c) => c.method === "PUT").length)) return response(500, {});
    if (method === "POST") {
      created += 1;
      return response(200, { id: `camp-${created}` });
    }
    return response(200, {});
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

test("the command line selects only added editions from a git name-status file", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-")), "status.txt");
  fs.writeFileSync(
    file,
    [
      "A\treports/epping-forest-ledger-2026-11-28.html",
      "M\treports/epping-forest-ledger-2026-11-21.html",
      "D\treports/epping-forest-ledger-2026-11-14.html",
    ].join("\n") + "\n"
  );
  const env = { ...process.env, LEDGER_EMAIL_ENABLED: "false" };
  const out = spawnSync(process.execPath, ["scripts/send-ledger-email.js", `--name-status-file=${file}`], { env, encoding: "utf8" });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes("2026-11-28"));
  assert.ok(!out.stdout.includes("2026-11-21"), "a modified edition is not announced");
  assert.ok(!out.stdout.includes("2026-11-14"), "a deleted edition is not announced");
});

test("the subject names the edition date in UK style", () => {
  const email = ledger.buildEmail("2026-11-28", "https://site.test");
  assert.strictEqual(email.subject, "Epping Forest Ledger: 28 November 2026");
  assert.ok(email.html.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(email.text.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
});

test("only the exact value true sends: anything else is a dry run with no calls at all", async () => {
  for (const value of [undefined, "false", "TRUE", "1", "", "yes"]) {
    const network = fakeNetwork();
    const { options } = baseOptions(network);
    if (value === undefined) delete options.env.LEDGER_EMAIL_ENABLED;
    else options.env.LEDGER_EMAIL_ENABLED = value;
    const result = await ledger.run(["2026-11-28"], options);
    assert.strictEqual(network.calls.api.length, 0, `EmailOctopus called for ${JSON.stringify(value)}`);
    assert.strictEqual(network.calls.site.length, 0, `site called for ${JSON.stringify(value)}`);
    assert.deepStrictEqual(result.sent, []);
  }
});

test("a dry run logs the edition", async () => {
  const network = fakeNetwork();
  const { options, logs } = baseOptions(network);
  options.env.LEDGER_EMAIL_ENABLED = "false";
  await ledger.run(["2026-11-28"], options);
  assert.ok(logs.some((l) => l.includes("2026-11-28") && /dry/i.test(l)));
});

test("a live send creates the campaign for the list with the unsubscribe tag, then sends that campaign", async () => {
  const network = fakeNetwork();
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  const writes = network.calls.api.filter((c) => c.method !== "GET");
  assert.deepStrictEqual(writes.map((c) => c.method), ["POST", "PUT"]);
  const create = JSON.parse(writes[0].body);
  assert.deepStrictEqual(create.list_ids, [LIST]);
  assert.ok(create.content.html.includes(ledger.UNSUBSCRIBE_TAG));
  assert.ok(create.content.plain_text.includes(ledger.UNSUBSCRIBE_TAG));
  assert.ok(create.content.html.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(create.name.includes("2026-11-28"), "campaign name carries the date for deduping");
  assert.strictEqual(writes[1].url, "https://api.emailoctopus.com/campaigns/camp-1");
  assert.strictEqual(JSON.parse(writes[1].body).status, "SENDING");
  for (const c of network.calls.api) {
    assert.strictEqual(c.headers.Authorization, `Bearer ${KEY}`);
  }
});

test("an edition whose campaign is already sent or sending is skipped and nothing is sent twice", async () => {
  for (const status of ["SENT", "SENDING"]) {
    const network = fakeNetwork({ existing: [{ id: "old", name: "Epping Forest Ledger 2026-11-28", status }] });
    const { options, logs } = baseOptions(network);
    const result = await ledger.run(["2026-11-28"], options);
    assert.deepStrictEqual(result.sent, []);
    assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
    assert.strictEqual(network.calls.api.filter((c) => c.method !== "GET").length, 0);
    assert.ok(logs.some((l) => /already/i.test(l)));
  }
});

test("a matching campaign on page 2 of the listing is found and the edition is skipped", async () => {
  const network = fakeNetwork({
    pages: [[{ id: "a", name: "Something else", status: "SENT" }], [{ id: "b", name: "Epping Forest Ledger 2026-11-28", status: "SENT" }]],
  });
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(network.calls.api.filter((c) => c.method === "GET").length, 2);
  assert.strictEqual(network.calls.api.filter((c) => c.method !== "GET").length, 0);
});

test("a pagination link to another host never receives the API key", async () => {
  const requests = [];
  async function fetchImpl(url, options = {}) {
    const u = String(url);
    requests.push({ url: u, headers: options.headers || {} });
    if (u.startsWith("https://site.test/")) return response(200, {});
    return response(200, { data: [], paging: { next: { url: "https://evil.example/steal?token=abc" } } });
  }
  const { options } = baseOptions({ fetchImpl });
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(!requests.some((r) => r.url.startsWith("https://evil.example")), "no request reached the foreign host");
  assert.ok(!message.includes("evil.example") && !message.includes("token=abc") && !message.includes(KEY));
});

test("a relative pagination link on the API host is followed", async () => {
  const network = fakeNetwork({ pages: [[], [{ id: "b", name: "Epping Forest Ledger 2026-11-28", status: "SENT" }]] });
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
});

test("a send that failed after the draft was created is retried on the next run without a second campaign", async () => {
  const drafts = [];
  const network = fakeNetwork({ failPut: (n) => n === 1 });
  const base = network.fetchImpl;
  // The campaign list reflects the draft created by the first run.
  network.fetchImpl = async (url, options = {}) => {
    if ((options.method || "GET") === "GET" && String(url).startsWith("https://api.emailoctopus.com/")) {
      return response(200, { data: drafts });
    }
    const res = await base(url, options);
    if (options.method === "POST") drafts.push({ id: "camp-1", name: JSON.parse(options.body).name, status: "DRAFT" });
    return res;
  };
  const { options } = baseOptions(network);
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /2026-11-28/);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  const posts = network.calls.api.filter((c) => c.method === "POST");
  const puts = network.calls.api.filter((c) => c.method === "PUT");
  assert.strictEqual(posts.length, 1, "no new campaign on the retry");
  assert.strictEqual(puts.length, 2);
  assert.strictEqual(puts[1].url, "https://api.emailoctopus.com/campaigns/camp-1");
  assert.strictEqual(JSON.parse(puts[1].body).status, "SENDING");
});

test("one failed edition does not stop the others and the run still fails naming it", async () => {
  const network = fakeNetwork({ failPut: (n) => n === 1 });
  const { options } = baseOptions(network);
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-21", "2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(message.includes("2026-11-21"));
  assert.ok(!message.includes("2026-11-28"), "only the failed edition is named");
  assert.ok(!message.includes(KEY) && !message.includes(ADDRESS));
  const puts = network.calls.api.filter((c) => c.method === "PUT");
  assert.strictEqual(puts.length, 2, "the second edition was still sent");
  const posts = network.calls.api.filter((c) => c.method === "POST").map((c) => JSON.parse(c.body).name);
  assert.deepStrictEqual(posts, ["Epping Forest Ledger 2026-11-21", "Epping Forest Ledger 2026-11-28"]);
});

test("a push with two added editions announces both", async () => {
  const network = fakeNetwork();
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-21", "2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-21", "2026-11-28"]);
  assert.strictEqual(network.calls.api.filter((c) => c.method === "POST").length, 2);
  assert.strictEqual(network.calls.api.filter((c) => c.method === "PUT").length, 2);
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

test("a page that never goes live fails with its last status, stops at the timeout and sends nothing", async () => {
  const network = fakeNetwork({ siteStatus: 404 });
  let clock = 0;
  const { options } = baseOptions(network, {
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  });
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /never went live[\s\S]*404/i);
  // timeout 90s, interval 30s: polls at 0, 30, 60 and 90 seconds, then gives up.
  assert.strictEqual(network.calls.site.length, 4);
  assert.strictEqual(clock, 90000);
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
  async function fetchImpl(url, options = {}) {
    const u = String(url);
    if (u.startsWith("https://site.test/")) return response(200, {});
    if ((options.method || "GET") === "GET") return response(200, { data: [] });
    return response(500, {});
  }
  const { options } = baseOptions({ fetchImpl });
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /500/);
});

test("a hand-made draft that only mentions the edition date neither blocks nor is sent: our own exact campaign is created and sent", async () => {
  for (const status of ["DRAFT", "SENT"]) {
    const network = fakeNetwork({ existing: [{ id: "hand-made", name: "Test 2026-11-28", status }] });
    const { options } = baseOptions(network);
    const result = await ledger.run(["2026-11-28"], options);
    assert.deepStrictEqual(result.sent, ["2026-11-28"], `status ${status}`);
    const writes = network.calls.api.filter((c) => c.method !== "GET");
    assert.deepStrictEqual(writes.map((c) => c.method), ["POST", "PUT"]);
    assert.strictEqual(JSON.parse(writes[0].body).name, "Epping Forest Ledger 2026-11-28");
    assert.ok(!writes.some((c) => c.url.includes("hand-made")), "the hand-made campaign is never sent");
  }
});

test("a campaign with the exact name and no status is treated as already sent: nothing is created or sent", async () => {
  const network = fakeNetwork({ existing: [{ id: "odd", name: "Epping Forest Ledger 2026-11-28" }] });
  const { options } = baseOptions(network);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, []);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(network.calls.api.filter((c) => c.method !== "GET").length, 0);
});
