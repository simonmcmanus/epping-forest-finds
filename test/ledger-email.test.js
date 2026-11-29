/**
 * Ledger announcement (scripts/announce-ledger-edition.js): which editions are announced and what the GitHub
 * issue looks like. The live site and the gh CLI are replaced by injected fakes.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const ledger = require("../scripts/announce-ledger-edition.js");

const titleFor = (d) => `Send Epping Forest Ledger ${d} to the mailing list`;

function response(status) {
  return { ok: status >= 200 && status < 300, status };
}

/** Fake site + fake gh. `issues` are existing issues (any state); `failCreate(n)` fails the nth create. */
function fakeWorld({ siteStatus = 200, issues = [], failCreate = () => false } = {}) {
  const calls = { site: [], gh: [], urls: [] };
  const created = [];
  let createAttempts = 0;
  async function fetchImpl(url) {
    calls.urls.push(String(url));
    calls.site.push(String(url));
    return response(typeof siteStatus === "function" ? siteStatus(String(url), calls.site.length) : siteStatus);
  }
  async function gh(args) {
    calls.gh.push(args);
    calls.urls.push(args.join(" "));
    if (args[0] === "issue" && args[1] === "list") {
      return JSON.stringify([...issues, ...created].map((i) => ({ title: i.title, state: i.state || "OPEN" })));
    }
    if (args[0] === "issue" && args[1] === "create") {
      if (failCreate((createAttempts += 1))) throw new Error("gh exited with status 1");
      const get = (flag) => args[args.indexOf(flag) + 1];
      created.push({ title: get("--title"), body: get("--body") });
      return "https://github.com/x/y/issues/1\n";
    }
    throw new Error(`unexpected gh call ${args.join(" ")}`);
  }
  return { fetchImpl, gh, calls, created };
}

function opts(world, extra = {}) {
  const logs = [];
  return {
    logs,
    options: {
      env: { LEDGER_SITE_BASE: "https://site.test", LEDGER_WAIT_TIMEOUT_MS: "90000", LEDGER_WAIT_INTERVAL_MS: "30000" },
      fetch: world.fetchImpl,
      gh: world.gh,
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
  const env = { ...process.env, LEDGER_SITE_BASE: "http://127.0.0.1:9", LEDGER_WAIT_TIMEOUT_MS: "1", LEDGER_WAIT_INTERVAL_MS: "1" };
  const out = spawnSync(process.execPath, ["scripts/announce-ledger-edition.js", `--name-status-file=${file}`], { env, encoding: "utf8" });
  // The unreachable site makes the added edition fail, which names it; the others are never attempted.
  const output = out.stdout + out.stderr;
  assert.notStrictEqual(out.status, 0);
  assert.ok(output.includes("2026-11-28"));
  assert.ok(!output.includes("2026-11-21"), "a modified edition is not announced");
  assert.ok(!output.includes("2026-11-14"), "a deleted edition is not announced");
});

test("a live edition creates exactly one issue with the exact title and the edition link", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(result.announced, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 1);
  assert.strictEqual(world.created[0].title, titleFor("2026-11-28"));
  assert.ok(world.created[0].body.includes("https://site.test/reports/epping-forest-ledger-2026-11-28.html"));
  assert.ok(world.created[0].body.includes("Epping Forest Ledger: 28 November 2026"), "suggested subject");
  assert.ok(/unsubscribe/i.test(world.created[0].body));
});

test("an edition that never goes live creates no issue and the run fails naming only it and the reason", async () => {
  const world = fakeWorld({ siteStatus: 404 });
  let clock = 0;
  const { options } = opts(world, { sleep: async (ms) => (clock += ms), now: () => clock });
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(message.includes("2026-11-28") && /never went live/i.test(message));
  assert.strictEqual(world.created.length, 0);
  assert.strictEqual(world.calls.gh.length, 0, "gh is never called for an edition that is not live");
  assert.strictEqual(world.calls.site.length, 4);
});

test("the edition page is polled until it is live, then announced", async () => {
  const world = fakeWorld({ siteStatus: (u, n) => (n < 3 ? 404 : 200) });
  const sleeps = [];
  const { options } = opts(world, { sleep: async (ms) => sleeps.push(ms) });
  await ledger.run(["2026-11-28"], options);
  assert.deepStrictEqual(sleeps, [30000, 30000]);
  assert.strictEqual(world.created.length, 1);
});

test("running again for the same edition finds the issue and creates no second one", async () => {
  const world = fakeWorld();
  const { options, logs } = opts(world);
  await ledger.run(["2026-11-28"], options);
  const second = await ledger.run(["2026-11-28"], options);
  assert.strictEqual(world.created.length, 1);
  assert.deepStrictEqual(second.skipped, ["2026-11-28"]);
  assert.ok(logs.some((l) => /already/i.test(l) && l.includes("2026-11-28")));
});

test("a closed existing issue with the same title also counts", async () => {
  const world = fakeWorld({ issues: [{ title: titleFor("2026-11-28"), state: "CLOSED" }] });
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-28"], options);
  assert.strictEqual(world.created.length, 0);
  assert.deepStrictEqual(result.skipped, ["2026-11-28"]);
  const list = world.calls.gh.find((a) => a[1] === "list");
  assert.strictEqual(list[list.indexOf("--state") + 1], "all");
});

test("an issue that only resembles the title does not block the announcement", async () => {
  const world = fakeWorld({ issues: [{ title: `${titleFor("2026-11-28")} (copy)` }, { title: titleFor("2026-11-21") }] });
  const { options } = opts(world);
  await ledger.run(["2026-11-28"], options);
  assert.strictEqual(world.created.length, 1);
});

test("two added editions in one push create two issues", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run(["2026-11-21", "2026-11-28"], options);
  assert.deepStrictEqual(result.announced, ["2026-11-21", "2026-11-28"]);
  assert.deepStrictEqual(world.created.map((i) => i.title), [titleFor("2026-11-21"), titleFor("2026-11-28")]);
});

test("one failing edition does not stop the other and the run fails naming only the failed one", async () => {
  const world = fakeWorld({ failCreate: (n) => n === 1 });
  const { options } = opts(world);
  let message = "";
  await assert.rejects(() => ledger.run(["2026-11-21", "2026-11-28"], options), (e) => ((message = e.message), true));
  assert.ok(message.includes("2026-11-21"));
  assert.ok(!message.includes("2026-11-28"));
  assert.deepStrictEqual(world.created.map((i) => i.title), [titleFor("2026-11-28")]);
});

test("a first edition that is not live does not stop the second from being announced", async () => {
  const world = fakeWorld({ siteStatus: (u) => (u.includes("2026-11-21") ? 404 : 200) });
  let clock = 0;
  const { options } = opts(world, { sleep: async (ms) => (clock += ms), now: () => clock });
  await assert.rejects(() => ledger.run(["2026-11-21", "2026-11-28"], options), /2026-11-21/);
  assert.deepStrictEqual(world.created.map((i) => i.title), [titleFor("2026-11-28")]);
});

test("no request is ever made to emailoctopus.com", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  await ledger.run(["2026-11-21", "2026-11-28"], options);
  assert.ok(world.calls.urls.length > 0);
  assert.ok(!world.calls.urls.some((u) => /emailoctopus\.com/i.test(u)));
  assert.ok(!world.created.some((i) => /emailoctopus\.com/i.test(i.body)), "the issue does not point at the API");
});

test("with no editions nothing is called", async () => {
  const world = fakeWorld();
  const { options } = opts(world);
  const result = await ledger.run([], options);
  assert.deepStrictEqual(result.announced, []);
  assert.strictEqual(world.calls.urls.length, 0);
});
