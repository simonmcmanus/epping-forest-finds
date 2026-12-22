// A walk coin reads as earned only once the walker verified that checkpoint's tree (the one thing the server pays for),
// never merely for standing at the checkpoint. See spec/spec.md (Walks, checkpoints).
const test = require("node:test");
const assert = require("node:assert/strict");
const walks = require("../js/walks.js");

const esc = (s) => String(s);
const coin = '<img class="walk-coin-img" src="/coin.png" alt="">';
const visible = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const walk = { id: "w", title: "W", name: "W", stops: [{ name: "A" }], difficulty: "Easy" };
const tree = (order, recordNumber) => ({ walk: "w", order, feature: { type: "veteran-tree", recordNumber } });
const bend = { walk: "w", order: 9, feature: { type: "corner" } };
const list = [tree(1, 11), tree(2, 22), tree(3, 33), bend];
const verified = (n) => ({ [`tree:${n}`]: { id: "r", status: "VERIFIED", ts: 1 } });

test("a verified tree makes its checkpoint's coin earned; an unverified or far or failed report does not", () => {
  assert.deepEqual(walks.checkpointEarnedIds(list, {}), []);
  assert.deepEqual(walks.checkpointEarnedIds(list, verified(22)), ["w#2"]);
  assert.deepEqual(walks.checkpointEarnedIds(list, { "tree:11": { status: "VERIFIED", far: true }, "tree:22": { status: "VERIFIED", failed: true }, "tree:33": { status: "MOVED" } }), []);
  assert.equal(walks.checkpointCoinsEarned(list, walks.checkpointEarnedIds(list, verified(22)), "w"), 1);
});

test("reaching every checkpoint without verifying a tree shows no coin earned on the walk page, the tile or the progress line", () => {
  const earnedIds = walks.checkpointEarnedIds(list, {});
  const earned = walks.checkpointCoinsEarned(list, earnedIds, "w");
  const total = walks.walkCheckpointCoinTotal(list);
  assert.equal(total, 3);
  assert.equal(earned, 0);
  const page = visible(walks.walkDetailMarkup({ walk, progress: { status: "in-progress", reached: [] }, summary: "s", startLine: "", coinIconHtml: coin, checkpointCoinTotal: total, checkpointCoinsEarned: earned, stats: [] }, esc));
  assert.match(page, /\+3/);
  assert.doesNotMatch(page, /of 3|earned/i);
  const card = visible(walks.walkCardMarkup(walk, { status: "in-progress", reached: [] }, "s", esc, { coinTotal: total, coinsEarned: earned, coinIconHtml: coin }));
  assert.doesNotMatch(card, /earned/i);
  assert.equal(walks.walksScoreMarkup([walk], () => ({ status: "in-progress" }), esc, () => earned).includes("0 coins"), true);
});

test("one verified tree among three reads 1 of 3 everywhere", () => {
  const earnedIds = walks.checkpointEarnedIds(list, verified(33));
  const earned = walks.checkpointCoinsEarned(list, earnedIds, "w");
  assert.equal(earned, 1);
  const card = visible(walks.walkCardMarkup(walk, { status: "in-progress", reached: [] }, "s", esc, { coinTotal: 3, coinsEarned: earned, coinIconHtml: coin }));
  assert.match(card, /1 of 3/);
  assert.match(card, /1 coin earned/);
});

test("a reached checkpoint whose tree is unverified keeps an available coin; verifying it ticks the coin", () => {
  const t = list[0];
  const reachedIds = ["w#1"];
  const rows = (earnedIds) => walks.walkCheckpointsMarkup(walk, [t], reachedIds, esc, coin, { earnedIds });
  const before = rows([]);
  assert.match(before, /is-reached/, "still marked reached");
  assert.match(before, /aria-label="Coin pending"/);
  assert.match(visible(before), /\+1/);
  assert.doesNotMatch(before, /Coin earned/);
  const after = rows(["w#1"]);
  assert.match(after, /aria-label="Coin earned"/);
  const panel = (earnedIds) => walks.walkCheckpointPanelMarkup(walk, t, true, esc, coin, { checkpoints: [t], reachedIds, earnedIds });
  assert.match(panel([]), /Coin pending/);
  assert.match(panel(["w#1"]), /Coin earned/);
});
