/**
 * Automatic Ledger send (scripts/ledger-brevo-send.js): which editions are sent, and what is sent to Brevo.
 * The live site, Brevo, the clock and sleep are replaced by injected fakes.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const ledger = require("../scripts/ledger-brevo-send.js");

const nameFor = (d) => `Epping Forest Ledger ${d}`;
const KEY = "brevo-key-SECRET";

/** Fake site and Brevo. `campaigns` are existing campaigns; `failCreate(n)` fails the nth create. */
function fakeWorld({ siteStatus = 200, campaigns = [], failCreate = () => false, failList = false, failSend = () => false } = {}) {
  let sendAttempts = 0;
  const calls = { site: [], brevo: [] };
  const created = [];
  const sent = [];
  let createAttempts = 0;
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body || {}) });
  async function fetchImpl(url, options = {}) {
    url = String(url);
    if (!url.startsWith("https://api.brevo.com/v3")) {
      calls.site.push(url);
      return json(typeof siteStatus === "function" ? siteStatus(url, calls.site.length) : siteStatus);
    }
    const path = url.slice("https://api.brevo.com/v3".length);
    const method = options.method || "GET";
    calls.brevo.push({ method, path, headers: options.headers, body: options.body ? JSON.parse(options.body) : undefined });
    if (options.headers["api-key"] !== KEY) return json(401, { code: "unauthorized" });
    const u = new URL(url);
    if (method === "GET" && u.pathname === "/v3/emailCampaigns") {
      for (const key of u.searchParams.keys()) {
        if (key !== "limit" && key !== "offset") throw new Error(`unexpected campaign list parameter ${key}`);
      }
      if (failList) return json(500, { message: "boom secret-body" });
      const limit = Number(u.searchParams.get("limit") || 50);
      const offset = Number(u.searchParams.get("offset") || 0);
      const all = [...campaigns, ...created.map((c) => ({ id: c.id, name: c.name, status: sent.includes(c.id) ? "sent" : "draft" }))];
      return json(200, { campaigns: all.slice(offset, offset + limit), count: all.length });
    }
    if (method === "POST" && u.pathname === "/v3/emailCampaigns") {
      if (failCreate((createAttempts += 1))) return json(500, { message: "boom secret-body" });
      const body = JSON.parse(options.body);
      created.push({ ...body, id: 1000 + created.length });
      return json(201, { id: 1000 + created.length - 1 });
    }
    const m = /^\/v3\/emailCampaigns\/(\d+)\/sendNow$/.exec(u.pathname);
    if (method === "POST" && m) {
      if (failSend((sendAttempts += 1))) return json(500, { message: "boom secret-body" });
      sent.push(Number(m[1]));
      return json(204, null);
    }
    throw new Error(`unexpected Brevo call ${method} ${path}`);
  }
  return { fetchImpl, calls, created, sent };
}

const ENABLED = { LEDGER_EMAIL_ENABLED: "true", BREVO_API_KEY: KEY, BREVO_LIST_ID: "7", BREVO_SENDER_EMAIL: "ledger@example.test", BREVO_SENDER_NAME: "Epping Forest Finds" };

function opts(world, env = {}, extra = {}) {
  const logs = [];
  return {
    logs,
    options: {
      env: { ...ENABLED, LEDGER_SITE_BASE: "https://site.test", LEDGER_WAIT_TIMEOUT_MS: "90000", LEDGER_WAIT_INTERVAL_MS: "30000", ...env },
      fetch: world.fetchImpl,
      sleep: async () => {},
      now: () => 0,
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
  assert.deepStrictEqual(ledger.addedEditionDates("M\treports/epping-forest-ledger-2026-11-28.html\n"), []);
  assert.deepStrictEqual(ledger.addedEditionDates("D\treports/epping-forest-ledger-2026-11-28.html\n"), []);
});

test("the command line selects only added editions from a git name-status file", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-")), "status.txt");
  fs.writeFileSync(
    file,
    ["A\treports/epping-forest-ledger-2026-11-28.html", "M\treports/epping-forest-ledger-2026-11-21.html", "D\treports/epping-forest-ledger-2026-11-14.html"].join("\n") + "\n"
  );
  const env = { ...process.env, LEDGER_EMAIL_ENABLED: "false", LEDGER_SITE_BASE: "http://127.0.0.1:9" };
  const out = spawnSync(process.execPath, ["scripts/ledger-brevo-send.js", `--name-status-file=${file}`], { env, encoding: "utf8" });
  const output = out.stdout + out.stderr;
  assert.strictEqual(out.status, 0, output);
  assert.ok(output.includes("2026-11-28"));
  assert.ok(!output.includes("2026-11-21"), "a modified edition is not sent");
  assert.ok(!output.includes("2026-11-14"), "a deleted edition is not sent");
});

test("dry run makes no site or Brevo call unless LEDGER_EMAIL_ENABLED is exactly 'true'", async () => {
  for (const value of [undefined, "", "false", "TRUE", "1", "yes"]) {
    const world = fakeWorld();
    const env = { LEDGER_EMAIL_ENABLED: value };
    if (value === undefined) delete ENABLED.LEDGER_EMAIL_ENABLED;
    const { options, logs } = opts(world, env);
    if (value === undefined) delete options.env.LEDGER_EMAIL_ENABLED;
    ENABLED.LEDGER_EMAIL_ENABLED = "true";
    const result = await ledger.run(["2026-11-28"], options);
    assert.strictEqual(world.calls.brevo.length, 0, `value ${value}`);
    assert.strictEqual(world.calls.site.length, 0, `value ${value}`);
    assert.deepStrictEqual(result.sent, []);
    assert.ok(logs.some((l) => /dry run/i.test(l) && l.includes("2026-11-28")));
  }
});

test("a live edition creates one campaign with the exact name, list and link, then sends it once", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 1);
  const c = world.created[0];
  assert.strictEqual(c.name, nameFor("2026-11-28"));
  assert.strictEqual(c.subject, "Epping Forest Ledger: 28 November 2026");
  assert.deepStrictEqual(c.recipients, { listIds: [7] });
  assert.deepStrictEqual(c.sender, { email: "ledger@example.test", name: "Epping Forest Finds" });
  assert.ok(c.htmlContent.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(c.htmlContent.includes("{{ unsubscribe }}"), "the Brevo unsubscribe merge tag is present");
  assert.strictEqual(c.htmlContent.split("{{ unsubscribe }}").length - 1, 1, "the tag appears exactly once");
  assert.deepStrictEqual(world.sent, [1000]);
  const order = world.calls.brevo.filter((x) => x.method === "POST").map((x) => x.path);
  assert.deepStrictEqual(order, ["/emailCampaigns", "/emailCampaigns/1000/sendNow"]);
});

test("an existing campaign with the exact name that is sent or sending means no create and no send", async () => {
  for (const status of ["sent", "in_process", "in_review", "suspended", "cancelling", "cancelled", "queued", "archive"]) {
    const world = fakeWorld({ campaigns: [{ name: nameFor("2026-11-28"), status }] });
    const { options, logs } = opts(world);
    const result = await ledger.run(["2026-11-28"], options);
    assert.deepStrictEqual(result.skipped, ["2026-11-28"], status);
    assert.strictEqual(world.created.length, 0, status);
    assert.strictEqual(world.sent.length, 0, status);
    assert.ok(logs.some((l) => /already/i.test(l)));
  }
});

test("running twice sends once", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  await ledger.run(["2026-11-28"], options);
  const second = await ledger.run(["2026-11-28"], options);
  assert.strictEqual(world.sent.length, 1);
  assert.deepStrictEqual(second.skipped, ["2026-11-28"]);
});

test("the existing-campaign check reads every page of campaigns", async () => {
  const many = Array.from({ length: 120 }, (_, n) => ({ name: `Other ${n}`, status: "sent" }));
  const world = fakeWorld({ campaigns: [...many, { name: nameFor("2026-11-28"), status: "sent" }] });
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 0);
});

test("campaigns with other names, including near matches, do not block the send", async () => {
  const world = fakeWorld({ campaigns: [{ name: `${nameFor("2026-11-28")} (copy)`, status: "draft" }, { name: nameFor("2026-11-21"), status: "sent" }, { name: "Hand made note", status: "draft" }] });
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.strictEqual(world.sent.length, 1);
});

test("the edition page is polled until it is live, then sent", async () => {
  const world = fakeWorld({ siteStatus: (u, n) => (n < 3 ? 404 : 200) });
  const sleeps = [];
  const { options } = opts(world, {}, { sleep: async (ms) => sleeps.push(ms) });
  await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(sleeps, [30000, 30000]);
  assert.strictEqual(world.sent.length, 1);
});

test("an edition that never goes live creates no campaign and the failure names it", async () => {
  const world = fakeWorld({ siteStatus: 404 });
  let clock = 0;
  const { options } = opts(world, {}, { sleep: async (ms) => (clock += ms), now: () => clock });
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(message.includes("2026-11-28") && /never went live/i.test(message));
  assert.strictEqual(world.calls.brevo.length, 0);
});

test("two added editions are both sent", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-21", "2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-21", "2026-11-28"]);
  assert.deepStrictEqual(world.created.map((c) => c.name), [nameFor("2026-11-21"), nameFor("2026-11-28")]);
  assert.strictEqual(world.sent.length, 2);
});

test("one failing edition does not stop the other and the run fails naming only the failed one", async () => {
  const world = fakeWorld({ failCreate: (n) => n === 1 });
  const { options } = opts(world);
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-21", "2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(message.includes("2026-11-21"));
  assert.ok(!message.includes("2026-11-28"));
  assert.deepStrictEqual(world.created.map((c) => c.name), [nameFor("2026-11-28")]);
  assert.strictEqual(world.sent.length, 1);
});

test("a campaign list failure sends nothing, because a duplicate cannot be ruled out", async () => {
  const world = fakeWorld({ failList: true });
  const { options } = opts(world);
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /2026-11-28/);
  assert.strictEqual(world.created.length, 0);
  assert.strictEqual(world.sent.length, 0);
});

test("output and errors never contain the API key or Brevo's response text", async () => {
  const world = fakeWorld({ failCreate: () => true });
  const { options, logs } = opts(world);
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-28"], options), (e) => ((message = e.message), true));
  const everything = logs.join("\n") + message;
  assert.ok(!everything.includes(KEY));
  assert.ok(!everything.includes("secret-body"));
  assert.ok(/500/.test(everything), "the status code is reported");
});

test("a live send without Brevo configuration fails and calls nothing", async () => {
  const world = fakeWorld();
  const { options } = opts(world, { BREVO_LIST_ID: "" });
  await assert.rejects(() => ledger.run(["2026-11-28"], options), /BREVO_LIST_ID/);
  assert.strictEqual(world.calls.brevo.length, 0);
});

test("with no editions nothing is called", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run([], options);
  assert.deepStrictEqual(result.sent, []);
  assert.strictEqual(world.calls.brevo.length + world.calls.site.length, 0);
});

test("the campaign list is requested with only limit and offset, so no status filter hides drafts", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  await ledger.run(["2026-11-28"], options);
  const lists = world.calls.brevo.filter((x) => x.method === "GET");
  assert.ok(lists.length > 0);
  for (const l of lists) {
    const keys = [...new URL(`https://x${l.path}`).searchParams.keys()].sort();
    assert.deepStrictEqual(keys, ["limit", "offset"]);
  }
});

test("a draft with the exact name is sent by its id on the next run, without a second campaign", async () => {
  const world = fakeWorld({ failSend: (n) => n === 1 });
  const first = opts(world);
  await assert.rejects(() => ledger.run(["2026-11-28"], first.options), /2026-11-28/);
  assert.strictEqual(world.created.length, 1);
  assert.strictEqual(world.sent.length, 0);
  const second = opts(world);
  const result = await ledger.run(["2026-11-28"], second.options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 1, "no new campaign");
  assert.deepStrictEqual(world.sent, [1000], "the same campaign id is sent");
});

test("a pre-existing draft with the exact name is sent, not skipped", async () => {
  const world = fakeWorld({ campaigns: [{ id: 55, name: nameFor("2026-11-28"), status: "draft" }] });
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 0);
  assert.deepStrictEqual(world.sent, [55]);
});

test("a rename line in the name-status output never selects an edition", () => {
  const status = "R100\treports/epping-forest-ledger-2026-11-21.html\treports/epping-forest-ledger-2026-11-28.html\n";
  assert.deepStrictEqual(ledger.addedEditionDates(status), []);
});

test("a sent campaign with the exact name blocks the edition even when a draft with that name is listed first", async () => {
  const world = fakeWorld({ campaigns: [{ id: 1, name: nameFor("2026-11-28"), status: "draft" }, { id: 2, name: nameFor("2026-11-28"), status: "sent" }] });
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(world.sent.length, 0);
  assert.strictEqual(world.created.length, 0);
  assert.ok(!world.calls.brevo.some((c) => c.path.endsWith("/sendNow")));
});

test("with only draft campaigns of that name, the first draft is sent once", async () => {
  const world = fakeWorld({ campaigns: [{ id: 1, name: nameFor("2026-11-28"), status: "draft" }, { id: 2, name: nameFor("2026-11-28"), status: "draft" }] });
  const { options } = opts(world);
  await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(world.sent, [1]);
  assert.strictEqual(world.created.length, 0);
});

test("an edition listed twice, by file or by name-status line, is sent once", async () => {
  const f = "reports/epping-forest-ledger-2026-11-28.html";
  assert.deepStrictEqual(ledger.editionDatesFromFiles([f, f]), ["2026-11-28"]);
  assert.deepStrictEqual(ledger.addedEditionDates(`A\t${f}\nA\t${f}\n`), ["2026-11-28"]);
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28", "2026-11-28"], options);
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.deepStrictEqual(result.skipped, []);
  assert.strictEqual(world.calls.brevo.filter((c) => c.method === "POST" && c.path === "/emailCampaigns").length, 1);
  assert.strictEqual(world.sent.length, 1);
});

test("a blank manual edition sends the latest valid edition in reports/", async () => {
  const world = fakeWorld();
  const { options, logs } = opts(world);
  const listReports = () => [
    "epping-forest-ledger-2026-11-21.html",
    "epping-forest-ledger-2026-11-28.html",
    "epping-forest-ledger-2026-13-40.html",
    "epping-forest-ledger-2026-12-05.html.bak",
    "epping-forest-ledger-2026-12-05-draft.html",
    "notes.html",
  ];
  await ledger.main(["--edition="], { listReports, runOptions: options });
  assert.deepStrictEqual(world.created.map((c) => c.name), [nameFor("2026-11-28")]);
  assert.ok(logs.some((l) => l.includes("2026-11-28") && /latest/i.test(l)));
});

test("a blank manual edition still dedupes like any other", async () => {
  const world = fakeWorld({ campaigns: [{ id: 1, name: nameFor("2026-11-28"), status: "sent" }] });
  const { options } = opts(world);
  const result = await ledger.main(["--edition="], { listReports: () => ["epping-forest-ledger-2026-11-28.html"], runOptions: options });
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 0);
});

test("a blank manual edition with sending disabled makes no Brevo call and logs the dry run", async () => {
  const world = fakeWorld();
  const { options, logs } = opts(world);
  delete options.env.LEDGER_EMAIL_ENABLED;
  const result = await ledger.main(["--edition="], { listReports: () => ["epping-forest-ledger-2026-11-21.html", "epping-forest-ledger-2026-11-28.html"], runOptions: options });
  assert.deepStrictEqual(result.sent, []);
  assert.strictEqual(world.calls.brevo.length, 0);
  assert.ok(logs.some((l) => /dry run/i.test(l) && l.includes("2026-11-28")));
});

test("a whitespace-only manual edition counts as blank and picks the latest edition", async () => {
  const world = fakeWorld({ campaigns: [{ id: 1, name: nameFor("2026-11-28"), status: "sent" }] });
  const { options } = opts(world);
  const result = await ledger.main(["--edition= "], { listReports: () => ["epping-forest-ledger-2026-11-21.html", "epping-forest-ledger-2026-11-28.html"], runOptions: options });
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
});

test("a malformed non-blank manual edition still errors", async () => {
  await assert.rejects(
    ledger.main(["--edition=2026-13-40"], { listReports: () => ["epping-forest-ledger-2026-11-28.html"] }),
    /Invalid edition date/,
  );
  await assert.rejects(ledger.main(["--edition=latest"], { listReports: () => [] }), /Invalid edition date/);
});

test("a blank manual edition with no editions in reports/ fails with a clear error", async () => {
  await assert.rejects(
    ledger.main(["--edition="], { listReports: () => ["notes.html", "epping-forest-ledger-2026-02-30.html"] }),
    /No Ledger editions found in reports\//,
  );
});
