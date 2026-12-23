const test = require("node:test");
const assert = require("node:assert/strict");
const walks = require("../js/walks.js");

const esc = (s) => String(s).replace(/[&<>"]/g, "");
const coin = '<img class="walk-coin-img" src="/coin.png" alt="">';
const visible = (html) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const chipOf = (html) => html.match(/<span class="walk-chip[^"]*walk-coin-chip[^"]*">[^]*?walk-coin-total-text">[^<]*<\/span><\/span><\/span>/)[0];
const norm = (chip) => chip.replace(/ walk-(card-coin-total|coins-badge|checkpoint-reward)/, "");

test("the coin chip reads the same on a walk card and the walk page for the same total and earned", () => {
  const walk = { id: "w", name: "W", title: "W", stops: [{ name: "A" }], difficulty: "Easy" };
  const prog = { status: "in-progress", reached: [] };
  for (const earned of [0, 2, 5]) {
    const card = walks.walkCardMarkup(walk, prog, "s", esc, { coinTotal: 5, coinsEarned: earned, coinIconHtml: coin });
    const page = walks.walkDetailMarkup({ walk, progress: prog, summary: "s", startLine: "", coinIconHtml: coin, checkpointCoinTotal: 5, checkpointCoinsEarned: earned, stats: [] }, esc);
    assert.equal(norm(chipOf(card)), norm(chipOf(page)), `same chip for earned ${earned}`);
  }
  assert.equal(visible(chipOf(walks.walkCoinChipHtml({ total: 5, coinIconHtml: coin }))), "+5");
  assert.equal(visible(chipOf(walks.walkCoinChipHtml({ total: 5, earned: 2, coinIconHtml: coin }))), "2 of 5");
});

test("a tree checkpoint worth one coin shows +1 with the coin, the same chip as a walk total of one", () => {
  const checkpoint = walks.walkCoinChipHtml({ total: 1, coinIconHtml: coin, className: "walk-checkpoint-reward" });
  assert.equal(visible(checkpoint), "+1");
  assert.match(checkpoint, /coin\.png/);
  assert.equal(norm(checkpoint), norm(walks.walkCoinChipHtml({ total: 1, coinIconHtml: coin })));
});

test("no coin chip when the total is zero", () => {
  assert.equal(walks.walkCoinChipHtml({ total: 0, coinIconHtml: coin }), "");
});

test("with the figures row the coin chip is its last tile and the walk has no separate chips row for it", () => {
  const walk = { id: "w", name: "W", title: "W", stops: [{ name: "A" }], difficulty: "" };
  const prog = { status: "in-progress", reached: [] };
  const stats = [{ label: "Stops", value: "5" }, { label: "Distance", value: "1.2 km" }, { label: "Time", value: "20 min" }];
  const page = walks.walkDetailMarkup({ walk, progress: prog, summary: "s", startLine: "", coinIconHtml: coin, checkpointCoinTotal: 2, checkpointCoinsEarned: 1, stats }, esc);
  const row = page.match(/<ul class="walk-stats"[^]*?<\/ul>/)[0];
  assert.equal((row.match(/<li /g) || []).length, 4);
  assert.match(row, /<li class="walk-chip[^"]*walk-coins-badge[^"]*">[^]*1 of 2[^]*<\/li><\/ul>$/);
  assert.doesNotMatch(page, /walk-detail-chips/);
});

test("a pending checkpoint row shows its coin chip bare, while the earned coin and the panel header chip are unchanged", () => {
  const esc = (v) => String(v);
  const walk = { id: "w" };
  const cp = { order: 4, name: "Old oak", feature: { type: "veteran-tree", recordNumber: 12 } };
  const row = walks.walkCheckpointRowMarkup(walk, cp, 4, [], esc, coin);
  assert.match(row, /class="walk-chip[^"]*walk-checkpoint-reward walk-coin-chip--bare[^"]*"/);
  assert.equal(visible(row.match(/<span class="walk-chip[^]*?<\/span><\/span><\/span>/)[0]), "+1");
  assert.doesNotMatch(walks.walkCoinChipHtml({ total: 1, coinIconHtml: coin }), /coin-chip--bare/);
});
