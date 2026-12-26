/**
 * Automatic Ledger send (scripts/ledger-brevo-send.js): which editions are sent, and what is sent to Brevo.
 * The live site, Brevo, the clock and sleep are replaced by injected fakes.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const ledger = require("../scripts/ledger-brevo-send.js");
const { makeTempDir } = require("./helpers/make-temp-dir");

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
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const file = path.join(makeTempDir("ledger-"), "status.txt");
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

// ---- Email body: the whole edition is in the email ----
const fsx = require("node:fs");
const pathx = require("node:path");
const EDITION = "2026-11-28";
const editionHtml = fsx.readFileSync(pathx.join(__dirname, "..", "reports", `epping-forest-ledger-${EDITION}.html`), "utf8");
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
const textOf = (html) => decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const headlines = () => [
  ...[...editionHtml.matchAll(/<h2 class="section-title">([\s\S]*?)<\/h2>/g)].map((m) => decode(m[1].replace(/<[^>]*>/g, ""))),
  ...[...editionHtml.matchAll(/<div class="card (?:warning|event|critical|good|grazing)">[\s\S]*?<h3>([\s\S]*?)<\/h3>/g)].map((m) => decode(m[1].replace(/<[^>]*>/g, ""))),
];
const campaign = (extra) => ledger.buildCampaign(EDITION, "https://site.test", { ...ENABLED, BREVO_LIST_ID: "7" }, extra);

test("the email carries every section and card headline, the Read online link and the unsubscribe link", () => {
  const html = campaign({ editionHtml, mapUrl: `https://site.test/reports/epping-forest-ledger-${EDITION}-map.png` }).htmlContent;
  const text = textOf(html);
  const wanted = headlines().filter((h) => !/^A little closer|^Take the forest/.test(h));
  assert.ok(wanted.length > 8);
  for (const h of wanted) assert.ok(text.includes(h), `missing headline: ${h}`);
  assert.ok(text.includes("Read online"));
  assert.ok(html.includes(`href="https://site.test/reports/epping-forest-ledger-${EDITION}.html"`));
  assert.strictEqual(html.split("{{ unsubscribe }}").length - 1, 1);
  assert.ok(text.includes("Read the full Ledger"));
  assert.ok(text.includes("Epping Christmas Market"), "grazing/event cards are present");
  assert.ok(text.includes("Where the cattle are grazing"));
});

test("the email is email-safe: no style block, svg, data: URIs, scripts or CSS variables, and images have alt text", () => {
  const html = campaign({ editionHtml, mapUrl: "https://site.test/m.png" }).htmlContent;
  assert.ok(!/<style|<svg|<script|data:|var\(--|<link/i.test(html));
  const imgs = html.match(/<img\b[^>]*>/g) || [];
  assert.ok(imgs.length >= 1);
  for (const img of imgs) {
    assert.ok(/ alt="[^"]+"/.test(img), img);
    assert.ok(/ src="https:\/\//.test(img), img);
  }
  for (const href of html.match(/href="[^"]*"/g)) assert.ok(/^href="(https:\/\/|\{\{ unsubscribe \}\})/.test(href), href);
});

test("town links in the edition reach the email as absolute links, and addresses still read as before", () => {
  const html = campaign({ editionHtml, mapUrl: null }).htmlContent;
  assert.match(html, /<a href="https:\/\/site\.test\/places\/loughton\/" style="color:#1d4a2f;">Loughton<\/a>/);
  const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map((m) => decode(m[1].replace(/<[^>]*>/g, "")));
  assert.ok(paragraphs.includes("Staples Road Primary School, Loughton, IG10 1HR"), "the linked address reads exactly as before");
});

test("the map is an absolute-URL image placed in the email when the edition has one, and omitted otherwise", () => {
  const withMap = campaign({ editionHtml, mapUrl: `https://site.test/reports/epping-forest-ledger-${EDITION}-map.png` }).htmlContent;
  assert.ok(withMap.includes(`src="https://site.test/reports/epping-forest-ledger-${EDITION}-map.png"`));
  const without = campaign({ editionHtml, mapUrl: null }).htmlContent;
  assert.ok(!/<img\b/.test(without));
  assert.ok(without.includes("Read online"));
});

test("the real 2026-11-28 edition fits well under the size cap", () => {
  const body = require("../scripts/ledger-email-body.js");
  const html = campaign({ editionHtml, mapUrl: "https://site.test/m.png" }).htmlContent;
  assert.ok(Buffer.byteLength(html) < body.EMAIL_SIZE_CAP, `${Buffer.byteLength(html)} bytes`);
  assert.ok(body.EMAIL_SIZE_CAP <= 90000);
});

test("each item is a headline and a one-to-two sentence summary linked to the edition, not its full text", () => {
  const html = campaign({ editionHtml, mapUrl: null }).htmlContent;
  const text = textOf(html);
  // The long Thames Water card keeps its headline and first sentence but not its later detail.
  assert.ok(text.includes("High Beech, Loughton water mains replacement"));
  assert.ok(text.includes("A roughly 19km, three-year mains replacement across more than 60 roads in Loughton."));
  assert.ok(!text.includes("England's Lane and Staples Road are scheduled"), "later detail stays on the edition page");
  assert.ok(html.includes('href="https://site.test/reports/epping-forest-ledger-2026-11-28.html#road"'));
  assert.ok(html.includes('href="https://site.test/reports/epping-forest-ledger-2026-11-28.html#event"'));
  assert.ok(text.includes("Read the full Ledger"));
  assert.ok(html.split("Read the full Ledger").length - 1 >= 2, "the full-Ledger link is at the top and the bottom");
  assert.ok(text.includes("1311") && text.includes("Places to eat, drink & shop"), "the stat strip is kept");
});

test("an edition with very many items stays under the cap and keeps every headline", () => {
  const body = require("../scripts/ledger-email-body.js");
  const long = "This is a long sentence about works near the forest that goes on. Second sentence here. Third sentence is dropped. ".repeat(3);
  const cards = Array.from({ length: 100 }, (_, n) =>
    `<div class="card warning"><div class="card-head"><h3>Headline number ${n}</h3></div><p class="addr">Loughton</p><p>${long}</p><p class="src">Source: <a href="https://example.org/${n}">Org ${n}</a></p></div>`).join("");
  const big = `<h1 class="title">Test</h1><section id="road"><h2 class="section-title">Road things</h2><div class="cards">${cards}</div></section>`;
  const out = body.buildEmailBody(big, { pageUrl: "https://site.test/p.html", label: "x", base: "https://site.test", mapUrl: null });
  assert.ok(Buffer.byteLength(out) <= body.EMAIL_SIZE_CAP, `${Buffer.byteLength(out)}`);
  const text = textOf(out);
  for (let n = 0; n < 100; n += 1) assert.ok(text.includes(`Headline number ${n}`));
  const small = body.buildEmailBody(
    `<h1 class="title">T</h1><section id="road"><h2 class="section-title">Road</h2><div class="cards">${cards.split('<div class="card ').slice(1, 4).map((c) => '<div class="card ' + c).join("")}</div></section>`,
    { pageUrl: "https://site.test/p.html", label: "x", base: "https://site.test", mapUrl: null });
  assert.ok(textOf(small).includes("Second sentence here."));
  assert.ok(!textOf(small).includes("Third sentence"), "leads are at most two sentences");
});

test("a live send posts the concise body, adds the hosted map when the edition has one, and waits for it", async () => {
  const world = fakeWorld({ siteStatus: (u, n) => (u.endsWith("-map.png") && n < 4 ? 404 : 200) });
  const { options } = opts(world, {}, { readFile: () => editionHtml, exists: () => true });
  await ledger.run([EDITION], options);
  const c = world.created[0];
  assert.ok(c.htmlContent.includes(`https://site.test/reports/epping-forest-ledger-${EDITION}-map.png`));
  assert.ok(!textOf(c.htmlContent).includes("Sources used in this report"));
  assert.ok(world.calls.site.some((u) => u.endsWith("-map.png")), "the map image is polled before sending");
});

test("an edition without a map image is sent with the concise body and no image", async () => {
  const world = fakeWorld();
  const { options } = opts(world, {}, { readFile: () => editionHtml, exists: () => false });
  await ledger.run([EDITION], options);
  const c = world.created[0];
  assert.ok(!/<img\b/.test(c.htmlContent));
  assert.ok(textOf(c.htmlContent).includes("Where the cattle are grazing"));
  assert.ok(!world.calls.site.some((u) => u.endsWith("-map.png")));
});

test("an unreadable edition file falls back to the short email with the link", async () => {
  const world = fakeWorld();
  const { options } = opts(world, {}, { readFile: () => { throw new Error("ENOENT"); }, exists: () => false });
  await ledger.run([EDITION], options);
  const c = world.created[0];
  assert.ok(c.htmlContent.includes("Read the Ledger for 28 November 2026"));
  assert.ok(c.htmlContent.includes("{{ unsubscribe }}"));
});

test("every published edition produces an email well under the cap with its headlines", () => {
  const dir = pathx.join(__dirname, "..", "reports");
  for (const f of fsx.readdirSync(dir).filter((n) => /^epping-forest-ledger-\d{4}-\d{2}-\d{2}\.html$/.test(n))) {
    const html = fsx.readFileSync(pathx.join(dir, f), "utf8");
    const out = ledger.buildCampaign(f.slice(22, 32), "https://site.test", { ...ENABLED, BREVO_LIST_ID: "7" }, { editionHtml: html, mapUrl: null }).htmlContent;
    assert.ok(Buffer.byteLength(out) < 60000, f);
    assert.ok(out.includes("{{ unsubscribe }}"), f);
    for (const m of html.matchAll(/<section id="(?:road|event)"[\s\S]*?<h2 class="section-title">([\s\S]*?)<\/h2>/g)) {
      assert.ok(textOf(out).includes(decode(m[1].replace(/<[^>]*>/g, ""))), `${f}: ${m[1]}`);
    }
  }
});

// ---- Repair round ----
const mini = (cardInner, extra = "") =>
  `<h1 class="title">T</h1><section id="road"><h2 class="section-title">Road</h2><div class="cards"><div class="card warning"><div class="card-head"><h3>Head one</h3></div>${cardInner}</div></div></section>${extra}`;
const clock = () => { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; } }; };
const ctx = { pageUrl: "https://site.test/p.html", label: "x", base: "https://site.test", mapUrl: null };

test("a map image that never goes live is omitted and the edition is still sent", async () => {
  const world = fakeWorld({ siteStatus: (u) => (u.endsWith("-map.png") ? 404 : 200) });
  const { options, logs } = opts(world, {}, { readFile: () => editionHtml, exists: () => true, ...clock() });
  const result = await ledger.run([EDITION], options);
  assert.deepStrictEqual(result.sent, [EDITION]);
  assert.strictEqual(world.created.length, 1);
  assert.ok(!/<img\b/.test(world.created[0].htmlContent));
  assert.ok(logs.some((l) => /map/i.test(l) && /omitted/i.test(l)));
});

test("an edition page that never goes live still fails the edition", async () => {
  const world = fakeWorld({ siteStatus: 404 });
  const { options } = opts(world, {}, { readFile: () => editionHtml, exists: () => true, ...clock() });
  await assert.rejects(() => ledger.run([EDITION], options), /never went live/);
  assert.strictEqual(world.created.length, 0);
});

test("an edition too large even for headlines is cut down to fit the cap, keeping unsubscribe and the full-Ledger link", () => {
  const body = require("../scripts/ledger-email-body.js");
  const secs = ["road", "event"].map((id) => {
    const cards = Array.from({ length: 700 }, (_, n) => `<div class="card warning"><div class="card-head"><h3>${id} headline ${n}</h3></div><p>Body.</p></div>`).join("");
    return `<section id="${id}"><h2 class="section-title">Section ${id}</h2><div class="cards">${cards}</div></section>`;
  }).join("");
  const sources = `<footer class="sources"><h4>Sources</h4><ul>${Array.from({ length: 300 }, (_, n) => `<li><a href="https://e.org/${n}">S ${n}</a></li>`).join("")}</ul></footer>`;
  const out = body.buildEmailBody(`<h1 class="title">T</h1>${secs}${sources}`, ctx);
  assert.ok(Buffer.byteLength(out) <= body.EMAIL_SIZE_CAP, `${Buffer.byteLength(out)}`);
  assert.ok(out.includes("{{ unsubscribe }}"));
  assert.ok(out.includes("Read the full Ledger"));
  assert.ok(textOf(out).includes("Section road") && textOf(out).includes("Section event"));
});

test("a lead does not split after St., Rd., Mr. and similar abbreviations", () => {
  const out = textOf(require("../scripts/ledger-email-body.js").buildEmailBody(mini("<p>Closure on St. Mary Rd. near Epping. Second sentence. Third one.</p>"), ctx));
  assert.ok(out.includes("Closure on St. Mary Rd. near Epping. Second sentence."));
  assert.ok(!out.includes("Third one"));
  const out2 = textOf(require("../scripts/ledger-email-body.js").buildEmailBody(mini("<p>Ask Mr. Smith at No. 5 Ave. Road today. Next. After.</p>"), ctx));
  assert.ok(out2.includes("Ask Mr. Smith at No. 5 Ave. Road today. Next."));
});

test("the email has no Sources list, no Take the forest section and no numbered list under the map", () => {
  const html = campaign({ editionHtml, mapUrl: "https://site.test/m.png" }).htmlContent;
  const text = textOf(html);
  assert.ok(!text.includes("Sources used in this report"));
  assert.ok(!/Take the forest|Get early access updates/i.test(text));
  assert.ok(!text.includes("High Beech, Loughton water mains replacement Loughton"), "no map place list");
  // The map is followed directly by the first section, not by a list of its pins.
  const afterMap = html.slice(html.indexOf('src="https://site.test/m.png"'));
  assert.ok(afterMap.indexOf("</a>") < afterMap.indexOf("<h2") || !afterMap.includes("<h2"));
  assert.ok(!/<table[^>]*margin-top:10px/.test(afterMap.slice(0, afterMap.indexOf("<h2"))));
  for (const h of headlines().filter((x) => !/^A little closer|^Take the forest/.test(x))) assert.ok(text.includes(h), `missing headline: ${h}`);
  assert.ok(html.includes("Read the full Ledger"));
});

test("source links in the page never reach the email, whatever their scheme", () => {
  const sources = `<footer class="sources"><ul><li><a href="javascript:alert(1)">Bad JS</a></li><li><a href="data:text/html,x">Bad data</a></li><li><a href="http://plain.example/x">Plain http</a></li><li><a href="https://ok.example/x">Good</a></li></ul></footer>`;
  const out = require("../scripts/ledger-email-body.js").buildEmailBody(mini("<p>A.</p>", sources), ctx);
  assert.ok(!/javascript:|data:|http:\/\//i.test(out));
  const text = textOf(out);
  assert.ok(!text.includes("Bad JS") && !text.includes("Good") && !out.includes("ok.example"));
});

test("template tags in edition text never reach Brevo, but the unsubscribe tag stays", () => {
  const out = require("../scripts/ledger-email-body.js").buildEmailBody(
    mini('<p>Hello {{ contact.EMAIL }} there {% if x %}shown{% endif %}. Next.</p>', `<footer class="sources"><ul><li><a href="https://e.org/{{ contact.EMAIL }}">Src {{ contact.FIRSTNAME }}</a></li></ul></footer>`), ctx);
  assert.ok(!/contact\.|\{%|%\}/.test(out));
  assert.ok(textOf(out).includes("Hello"));
  assert.strictEqual(out.split("{{").length - 1, 1);
  assert.ok(out.includes("{{ unsubscribe }}"));
});

// ---- Repair round 2 ----
test("template delimiters split by tags in edition text never become live Brevo tags", () => {
  const b = require("../scripts/ledger-email-body.js");
  for (const inner of ["a {<b></b>{ contact.EMAIL }<i></i>} b.", "{<em>{ contact.EMAIL }</em>} b.", "x {%<b></b> if y %<b></b>} b.", "{<strong>{ contact.EMAIL }</strong>} b."]) {
    const out = b.buildEmailBody(mini(`<p>${inner}</p>`, `<footer class="sources"><ul><li><a href="https://e.org/x">S {<b></b>{ contact.EMAIL }}</a></li></ul></footer>`), ctx);
    assert.strictEqual(out.split("{{").length - 1, 1, inner);
    assert.ok(out.includes("{{ unsubscribe }}"), inner);
    assert.ok(!/\{%|%\}|contact\.EMAIL \}/.test(out.replace(/<[^>]*>/g, "")), inner);
  }
  const ok = textOf(b.buildEmailBody(mini("<p>Single {braces} and 100% off today. Next.</p>"), ctx));
  assert.ok(ok.includes("Single {braces} and 100% off today."), "ordinary braces and percent survive");
});

function hugeEdition() {
  const secs = ["road", "event"].map((id) => {
    const cards = Array.from({ length: 700 }, (_, n) => `<div class="card warning"><div class="card-head"><h3>${id} headline ${n}</h3></div><p>Body.</p></div>`).join("");
    const grp = id === "event" ? '<h3 class="event-subgroup-title">Coming up group</h3>' : "";
    return `<section id="${id}"><h2 class="section-title">Section ${id}</h2><p class="section-sub">Sub ${id}</p><div class="cards">${grp}${cards}</div></section>`;
  }).join("");
  const map = `<section id="map"><h2 class="section-title">Map</h2><p class="section-sub">m</p><div class="find-mini"><span class="badge warning" style="x">1</span><div class="txt"><strong>Pin</strong><span>Here</span></div></div></section>`;
  const sources = `<footer class="sources"><ul>${Array.from({ length: 300 }, (_, n) => `<li><a href="https://e.org/${n}">S ${n}</a></li>`).join("")}</ul></footer>`;
  return `<h1 class="title">T</h1>${map}${secs}${sources}`;
}

test("a huge edition with a map keeps the image, both buttons, event group headings, and the largest card count that fits", () => {
  const b = require("../scripts/ledger-email-body.js");
  const ctxMap = { ...ctx, mapUrl: "https://site.test/m.png" };
  const result = b.reduceToFit(b.parseEdition(hugeEdition()), ctxMap);
  assert.ok(Buffer.byteLength(result.html) <= b.EMAIL_SIZE_CAP);
  assert.ok(result.html.includes('src="https://site.test/m.png"'));
  assert.ok(result.html.split("Read the full Ledger").length - 1 >= 2);
  assert.ok(textOf(result.html).includes("Coming up group"), "subgroup headings survive truncation");
  assert.ok(Number.isInteger(result.maxCards) && result.maxCards > 0);
  const parsed = b.parseEdition(hugeEdition());
  assert.ok(Buffer.byteLength(b.render(parsed, ctxMap, { ...result.options, maxCards: result.maxCards + 1 })) > b.EMAIL_SIZE_CAP, "N+1 would not fit");
  // Earlier reductions all ran first and none fitted.
  assert.ok(result.tried.length >= 4);
  for (const step of result.tried) assert.ok(Buffer.byteLength(b.render(parsed, ctxMap, step)) > b.EMAIL_SIZE_CAP);
  assert.ok(result.tried[0] && Object.keys(result.tried[0]).length === 0, "the full concise format is tried first");
});

test("when even zero cards is too large the section sub text is dropped as a final guard", () => {
  const b = require("../scripts/ledger-email-body.js");
  const secs = Array.from({ length: 400 }, (_, n) => `<section id="road"><h2 class="section-title">Sec ${n}</h2><p class="section-sub">${"sub text ".repeat(30)}</p><div class="cards"></div></section>`).join("");
  const out = b.buildEmailBody(`<h1 class="title">T</h1>${secs}`, ctx);
  assert.ok(Buffer.byteLength(out) <= b.EMAIL_SIZE_CAP || !out.includes("sub text"), "sub text is dropped in the last resort");
  assert.ok(!out.includes("sub text"));
  assert.ok(out.includes("{{ unsubscribe }}"));
});

// ---- Repair round 3 ----
test("a literal placeholder-like sequence in edition text cannot hijack the unsubscribe substitution", () => {
  const b = require("../scripts/ledger-email-body.js");
  const evil = "\u0000UNSUBSCRIBE\u0000";
  const tampered = editionHtml
    .replace("<h3>High Beech, Loughton water mains replacement</h3>", `<h3>High Beech${evil}</h3>`)
    .replace('<div class="lbl">Local finds</div>', `<div class="lbl">Local finds${evil}</div>`);
  assert.notStrictEqual(tampered, editionHtml);
  const out = b.buildEmailBody(tampered, { pageUrl: "https://site.test/p.html", label: "x", base: "https://site.test", mapUrl: null });
  assert.strictEqual(out.split("{{ unsubscribe }}").length - 1, 1);
  assert.ok(/<a href="\{\{ unsubscribe \}\}"[^>]*>Unsubscribe<\/a>/.test(out), "the real footer link carries the tag");
  assert.ok(!out.includes("\u0000"));
  assert.ok(textOf(out).includes("High Beech"));
});

test("if the unsubscribe placeholder is not present exactly once, no email body is built", () => {
  const b = require("../scripts/ledger-email-body.js");
  assert.strictEqual(b.buildEmailBody(editionHtml, { pageUrl: "https://site.test/p.html", label: "\u0000UNSUBSCRIBE\u0000", base: "https://site.test", mapUrl: null }), null);
});

test("with no cards kept, event subgroup headings are dropped too", () => {
  const b = require("../scripts/ledger-email-body.js");
  const parsed = b.parseEdition(hugeEdition());
  const html = b.render(parsed, ctx, { maxCards: 0 });
  assert.ok(!textOf(html).includes("Coming up group"));
  assert.ok(textOf(b.render(parsed, ctx, { maxCards: 2 })).includes("Coming up group"));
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

test("events come first among the item sections, above shops and road closures, with grazing last", () => {
  const html = campaign({ editionHtml, mapUrl: "https://site.test/m.png" }).htmlContent;
  const at = (title) => {
    const i = html.indexOf(`>${title}</`);
    assert.ok(i >= 0, `missing section: ${title}`);
    return i;
  };
  const events = at("Events in the forest");
  const shops = at("Shops, cafés, restaurants &amp; pubs");
  const road = at("Road closures &amp; access");
  const cattle = at("Where the cattle are grazing");
  assert.ok(events < shops, "events above shops");
  assert.ok(events < road, "events above road closures");
  assert.ok(Math.max(shops, road) < cattle, "grazing stays last");
});

test("a current edition (events first) is emailed events before businesses, road and grazing, with chips numbered from 1 at the first event", () => {
  const b = require("../scripts/ledger-email-body.js");
  const card = (kind, n, title) => `<div class="card ${kind}"><div class="card-head"><h3><span class="pin-chip ${kind}">${n}</span>${title}</h3></div><p>Body.</p></div>`;
  const sec = (id, title, cards) => `<section id="${id}"><h2 class="section-title">${title}</h2><div class="cards">${cards}</div></section>`;
  const page = `<h1 class="title">T</h1><section id="map"><h2 class="section-title">Map</h2><p class="section-sub">m</p></section>` +
    sec("event", "Events", card("event", 1, "Fair one") + card("event", 2, "Fair two")) +
    sec("businesses", "Shops", card("good", 3, "Cafe three")) +
    sec("road", "Roads", card("warning", 4, "Closure four")) +
    sec("grazing", "Cattle", card("grazing", 5, "Herd five"));
  const out = b.buildEmailBody(page, { ...ctx, mapUrl: "https://site.test/m.png" });
  const pos = ["Events", "Shops", "Roads", "Cattle"].map((t) => out.indexOf(`>${t}</`));
  assert.ok(pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1])), `section order ${pos}`);
  const chips = [...out.matchAll(/min-width:20px[^>]*>(\d+)<\/span>([^<]*)/g)].map((m) => [m[1], m[2]]);
  assert.deepStrictEqual(chips.map((c) => c[0]), ["1", "2", "3", "4", "5"]);
  assert.strictEqual(chips[0][1], "");
  assert.ok(out.indexOf("Fair one") < out.indexOf("Cafe three"));
});

test("an edition that takes longer than ten minutes to go live is still sent, not failed", async () => {
  // The site deploy can lag the merge by well over ten minutes; the run must keep waiting for it.
  const world = fakeWorld({ siteStatus: (url, call) => (call < 60 ? 404 : 200) });
  let clock = 0;
  const result = await ledger.run(["2026-11-28"], {
    env: { ...ENABLED, LEDGER_SITE_BASE: "https://site.test" },
    fetch: world.fetchImpl,
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    log: () => {},
  });
  assert.deepStrictEqual(result.sent, ["2026-11-28"]);
  assert.strictEqual(world.created.length, 1);
});

test("the email heading is the edition's date alone, not the publication name repeated", () => {
  const page = `<h1 class="title"><span class="ledger-name">Epping Forest Ledger</span><span class="visually-hidden">, </span>Saturday, 19 December 2026</h1>` +
    `<section id="road"><h2 class="section-title">Road</h2><div class="cards"></div></section>`;
  const body = require("../scripts/ledger-email-body.js");
  assert.equal(body.parseEdition(page).heading, "Saturday, 19 December 2026");
});

test("a grouped closures card emails every closure's first sentence with its date", () => {
  const items = [
    "Christmas Day, 25 December, no service on any line. Services resume on Boxing Day.",
    "Sunday 3 January, no service between A and B. Replacement buses operate.",
    "Central line: planned engineering works. Dates: 9 Jan 2027.",
    "Reduced service on Sundays. Use buses. Dates: 16 Jan 2027.",
  ].map((t) => `<li>${t}</li>`).join("");
  const html = require("../scripts/ledger-email-body.js").buildEmailBody(mini(`<ul class="closures">${items}</ul>`), ctx);
  const out = textOf(html);
  for (const expected of [
    "Christmas Day, 25 December, no service on any line.",
    "Sunday 3 January, no service between A and B.",
    "Central line: planned engineering works. Dates: 9 Jan 2027.",
    "Reduced service on Sundays. Dates: 16 Jan 2027.",
  ]) assert.ok(out.includes(expected), expected);
  assert.ok(!out.includes("Services resume"), "only each closure's lead is sent");
  assert.ok(!out.includes("Replacement buses"));
});

test("every emailed closure carries a date, even when its first sentence names none", () => {
  const items = [
    "No service between A and B. Buses replace trains. This is on Sunday 3 January. Check before travelling.",
    "Step-free access is unavailable. Dates: 9 Jan 2027. Check before travelling.",
  ].map((t) => `<li>${t}</li>`).join("");
  const out = textOf(require("../scripts/ledger-email-body.js").buildEmailBody(mini(`<ul class="closures">${items}</ul>`), ctx));
  assert.ok(out.includes("No service between A and B. Buses replace trains. This is on Sunday 3 January."), out);
  assert.ok(out.includes("Step-free access is unavailable. Dates: 9 Jan 2027."), out);
  assert.ok(!out.includes("Check before travelling"), "nothing past the date is sent");
});
