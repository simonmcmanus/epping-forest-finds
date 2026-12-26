"use strict";

// Coins you can earn are always the coin icon followed by "+N" (one shared component, js/points-currency.js). The words
// ("earn 3 coins") live only in the accessible name and in plain-text places. See spec/ and /design-system/#coins-to-earn.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const noop = () => {};

function loadCurrency() {
  const context = { console, Math, Number, String, document: { addEventListener: noop } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "js/points-currency.js"), "utf8"), context);
  return context;
}

function visibleText(html) {
  return html.replace(/<img[^>]*>/g, "[coin]").replace(/<[^>]+>/g, "");
}

test("an earn amount shows the coin then +N and says what it is to a screen reader", () => {
  const c = loadCurrency();
  const html = c.pointsCurrencyEarnHtml(3);
  assert.equal(visibleText(html), "[coin]+3");
  assert.match(html, /role="img" aria-label="earn 3 coins"/);
  assert.match(html, /<img[^>]*aria-hidden="true"/, "the coin picture is decorative");
  assert.ok(html.indexOf("<img") < html.indexOf("+3"), "the coin comes before the amount");
});

test("one coin reads as singular and a range says up to only in the accessible name", () => {
  const c = loadCurrency();
  assert.match(c.pointsCurrencyEarnHtml(1), /aria-label="earn 1 coin"/);
  const up = c.pointsCurrencyEarnHtml(2, { upTo: true });
  assert.match(up, /aria-label="earn up to 2 coins"/);
  assert.equal(visibleText(up), "[coin]+2", "no up to word on screen");
  assert.equal(c.pointsCurrencyEarnLabel(10), "earn 10 coins");
  assert.equal(c.pointsCurrencyEarnLabel(1, { upTo: true }), "earn up to 1 coin");
});

test("sizes, extra classes and a caller's own coin are applied", () => {
  const c = loadCurrency();
  assert.match(c.pointsCurrencyEarnHtml(3, { size: "lg" }), /class="points-earn points-earn--lg"/);
  assert.match(c.pointsCurrencyEarnHtml(3, { size: "nonsense" }), /points-earn--sm/);
  const custom = c.pointsCurrencyEarnHtml(3, { className: "x", coinHtml: "<i></i>" });
  assert.match(custom, /class="points-earn points-earn--sm x"/);
  assert.equal(visibleText(custom), "+3");
  assert.match(c.pointsCurrencyEarnHtml(-4), /\+0/, "never negative");
});

test("an amount inside a sentence that already says earn is named without a second earn", () => {
  const c = loadCurrency();
  assert.equal(c.pointsCurrencyEarnLabel(2, { prefix: false }), "2 coins");
  assert.equal(c.pointsCurrencyEarnLabel(1, { prefix: false }), "1 coin");
  assert.equal(c.pointsCurrencyEarnLabel(2, { upTo: true, prefix: false }), "up to 2 coins");
  assert.match(c.pointsCurrencyEarnHtml(2, { prefix: false }), /aria-label="2 coins"/);
  assert.match(c.pointsCurrencyEarnHtml(2, { upTo: true, prefix: false }), /aria-label="up to 2 coins"/);
  assert.doesNotMatch(c.pointsCurrencyEarnHtml(2, { prefix: false }), /aria-label="[^"]*earn/);
  assert.equal(visibleText(c.pointsCurrencyEarnHtml(2, { prefix: false })), "[coin]+2", "the picture is unchanged");
});

// --- The ratchet: no new way to write an earn amount -------------------------------------------------------------------
// Plain-text builders (the sentences in js/community.js) and the helper itself are the only places that may spell an amount
// in words. The count is an INVENTORY of those sentences, not a licence: each listed sentence must reach HTML only through
// communityCoinPointsHtml / communityEarnInlineHtml (or stay in a text-only place). Counts may only go down.
const ALLOWED = {
  "js/points-currency.js": Infinity,
  "js/community.js": 14, // inventory of the plain-text sentence builders; HTML callers run them through communityCoinPointsHtml
  "js/tree-alerts.js": 2, // the tree alerts Settings line and ask card: fixed sentences that end in the coin picture
  "design-system/design-system.js": 1, // the rule, written out
  "contribute/index.html": 2, // the marketing page's own static table (independent surface: coin picture then "+1", no app code)
};
const PATTERNS = [
  /\bto earn\b[^"'`\n]{0,6}\$\{[^}]*(Phrase|Words)/,
  /\bearns? (?:a |an |up to |\d+|\$\{[^}]*(?:Phrase|Words))/i,
  /\d+ coins? to earn/,
  /\+\d+ coins?\b/,
  /\$\{[^}]*walkCoinsPhrase\([^)]*\)\}\s*to earn/,
  /\bto earn \$?\{?\w*\}? ?coins?/,
  /\bget (?:up to )?\$\{[^}]*Phrase/,
  /\bWorth \$\{/,
];

// The one exception: the owner's own wording for the line under a visit stamp, which names no amount to format (a tree
// may pay more than one; the check card says how many). Only this exact sentence is let through.
const OWNER_SENTENCE = /Verify this to earn a (?:coin|\$\{POINTS_CURRENCY\.singular\})\./g;

function sourceFiles() {
  const out = [];
  const walk = (dir, exts) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) { if (!["node_modules", "data", "assets", "test"].includes(entry.name)) walk(rel, exts); }
      else if (exts.some((e) => entry.name.endsWith(e))) out.push(rel);
    }
  };
  walk("js", [".js"]);
  walk("scripts", [".js"]);
  walk("design-system", [".js", ".html"]);
  for (const f of ["app.html", "index.html", "contribute/index.html", "terms.html", "beta.html"]) if (fs.existsSync(path.join(root, f))) out.push(f);
  return out;
}

test("no source spells an earn amount in words outside the shared helper and the plain-text sentence builders", () => {
  const found = {};
  for (const file of sourceFiles()) {
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const checked = line.replace(OWNER_SENTENCE, "");
      if (PATTERNS.some((re) => re.test(checked))) { found[file] = (found[file] || 0) + 1; if (process.env.EARN_DEBUG) console.log(file, line.trim().slice(0, 120)); }
    });
  }
  for (const [file, count] of Object.entries(found)) {
    const allowed = ALLOWED[file] || 0;
    assert.ok(count <= allowed, `${file} spells an earn amount in words ${count} time(s) (allowed ${allowed}): use pointsCurrencyEarnHtml / pointsCurrencyEarnLabel`);
  }
});

test("the walk tile and detail show the earn amount in the shared format", () => {
  const src = fs.readFileSync(path.join(root, "js/walks.js"), "utf8");
  const context = { console, Math, Number, String, document: { addEventListener: noop } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "js/points-currency.js"), "utf8"), context);
  vm.runInContext(src, context);
  const esc = (s) => String(s).replace(/[&<>"]/g, "");
  const walk = { id: "w", name: "W", stops: [{ name: "A" }], difficulty: "Easy" };
  const tile = context.walkCardMarkup(walk, { status: "not-started", reached: [] }, "", esc, { coinTotal: 3, coinIconHtml: "<img>" });
  assert.match(tile, /walk-coin-state is-pending/);
  assert.match(visibleText(tile), /\+3/);
  assert.doesNotMatch(visibleText(tile), /to earn/);
  const detail = context.walkDetailMarkup({ walk, progress: { status: "in-progress", reached: [] }, summary: "", startLine: "", coinIconHtml: "<img>", checkpointCoinTotal: 3, checkpointCoinsEarned: 0, stats: [] }, esc);
  assert.match(detail, /walk-coin-state is-pending/);
  assert.match(visibleText(detail), /\+3/);
  assert.doesNotMatch(visibleText(detail), /to earn/);
});

test("the walk header total shows the shared pending coin with +N (never N to earn), and the tick once all earned", () => {
  const src = fs.readFileSync(path.join(root, "js/walks.js"), "utf8");
  const context = { console, Math, Number, String, document: { addEventListener() {} } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "js/points-currency.js"), "utf8"), context);
  vm.runInContext(src, context);
  const esc = (s) => String(s).replace(/[&<>"]/g, "");
  const walk = { id: "w", name: "W", stops: [{ name: "A" }], difficulty: "Easy" };
  const base = { walk, progress: { status: "in-progress", reached: [] }, summary: "", startLine: "", coinIconHtml: "<img>", checkpointCoinTotal: 16, stats: [] };
  const pending = context.walkDetailMarkup({ ...base, checkpointCoinsEarned: 0 }, esc);
  const badge = pending.split("walk-coins-badge")[1].split("</section>")[0];
  assert.match(badge, /walk-coin-state is-pending/);
  assert.match(badge, /\+16/);
  assert.doesNotMatch(badge, /to earn/);
  const done = context.walkDetailMarkup({ ...base, checkpointCoinsEarned: 16 }, esc);
  assert.match(done.split("walk-coins-badge")[1], /walk-coin-state is-earned/);
});

test("a pending checkpoint shows its pulsing coin in a +1 chip, and an away stop panel drops the check-in guidance", () => {
  const src = fs.readFileSync(path.join(root, "js/walks.js"), "utf8");
  const context = { console, Math, Number, String, document: { addEventListener() {} } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "js/points-currency.js"), "utf8"), context);
  vm.runInContext(src, context);
  const esc = (s) => String(s).replace(/[&<>"]/g, "");
  const walk = { id: "w", name: "W", stops: [{ name: "A" }], difficulty: "Easy" };
  const cp = { order: 1, name: "Oak", feature: { type: "veteran-tree", recordNumber: 5 } };
  const panel = context.walkCheckpointPanelMarkup(walk, cp, false, esc, "<img>", { checkpoints: [cp] });
  const chip = panel.match(/<span class="walk-chip[^"]*walk-checkpoint-reward[^"]*">[^]*?walk-coin-total-text">\+1<\/span><\/span>/);
  assert.ok(chip, "the pending coin sits in a +1 reward chip");
  assert.match(chip[0], /walk-coin-state is-pending/);
  assert.match(visibleText(chip[0]).trim(), /\+1$/);
  const stop = context.walkReachZoneMarkup({ name: "A" }, 3700, esc, true);
  assert.doesNotMatch(stop, /to check in|get within/);
});

test("the walk tile and the stage page say how many of the walk's coins are earned and how many are left", () => {
  const src = fs.readFileSync(path.join(root, "js/walks.js"), "utf8");
  const context = { console, Math, Number, String, document: { addEventListener: noop } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "js/points-currency.js"), "utf8"), context);
  vm.runInContext(src, context);
  const esc = (s) => String(s).replace(/[&<>"]/g, "");
  const walk = { id: "w", name: "W", stops: [{ name: "A" }], difficulty: "Easy" };
  const progress = { status: "in-progress", reached: [] };
  const cases = [[3, "3 coins earned \u00b7 2 more to earn"], [5, "All 5 coins earned"], [4, "4 coins earned \u00b7 1 more to earn"]];
  for (const [earned, sentence] of cases) {
    const tile = context.walkCardMarkup(walk, progress, "", esc, { coinTotal: 5, coinsEarned: earned, coinIconHtml: "<img>" });
    assert.ok(visibleText(tile).includes(sentence), `tile with ${earned} earned says "${sentence}", got: ${visibleText(tile)}`);
    if (earned === 5) continue; // the earned badge already reads "5 coins earned"; the page shows the sentence only while coins remain
    const detail = context.walkDetailMarkup({ walk, progress, summary: "", startLine: "", coinIconHtml: "<img>", checkpointCoinTotal: 5, checkpointCoinsEarned: earned, stats: [] }, esc);
    assert.ok(visibleText(detail).includes(`${earned} of 5`), `stage page with ${earned} earned says "${earned} of 5" in the coin chip`);
  }
  const done = context.walkDetailMarkup({ walk, progress, summary: "", startLine: "", coinIconHtml: "<img>", checkpointCoinTotal: 5, checkpointCoinsEarned: 5, stats: [] }, esc);
  assert.match(visibleText(done), /5 of 5/);
  const one = context.walkCardMarkup(walk, progress, "", esc, { coinTotal: 1, coinsEarned: 0, coinIconHtml: "<img>" });
  assert.ok(!/could be earned/.test(visibleText(one)), "no sentence beside the coin chip when nothing is earned yet");
});
