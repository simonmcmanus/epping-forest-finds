"use strict";
// The lock screen card's Verify button (spec/spec-native.md "Verify on the card"): native/ios/App/App/ForestVerify.swift,
// compiled with swiftc and run through native/test-verify/main.swift, its report then given to the real server function.
// Set SWIFTC to a compiler that is not on PATH.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SWIFTC = process.env.SWIFTC || "swiftc";
const missing = !process.env.SWIFTC && spawnSync(SWIFTC, ["--version"]).error;
// CI (GitHub's Ubuntu runners ship Swift) must run these: there a missing compiler fails instead of skipping.
const skip = missing && !process.env.CI ? "no Swift compiler: set SWIFTC or put swiftc on PATH" : false;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24, 12, 0);
const record = { id: "abcdefghij0123456789abcd", key: "r5750", target: "tree:5750", deviceId: "device0123456789abcdefgh", lat: 51.665, lon: 0.045, adventure: false, ts: NOW, confirmed: false };
const near = { metres: 4, accuracy: 8, age: 2 };
const tries = [near, { ...near, metres: 10 }, { ...near, metres: 10.5 }, { ...near, accuracy: 21 }, { ...near, age: 21 }, {}];
const answer = (status, body) => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
const answers = [
  answer(200, { ok: true, ts: 5, storedAt: 7 }),
  answer(200, { ok: true, duplicate: true, ts: 5 }),
  answer(503, { saved: true, ts: 5 }),
  answer(200, "<html>Sign in to the Wi-Fi</html>"),
  answer(400, { error: "bad target" }),
  answer(429, { error: "Too many reports today" }),
  answer(500, ""),
  answer(408, ""),
];
const other = (target, extra) => ({ ...record, id: `${target}-id0000`, target, ...extra });
const ledger = {
  now: NOW,
  adding: { ...record, confirmed: true },
  records: [record, other("tree:1", { ts: NOW - 2 * DAY }), other("tree:2", { ts: NOW - 2 * DAY, confirmed: true }), other("tree:3")],
};

let out;
if (!skip) {
  test.before(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forest-verify-"));
    const driver = path.join(dir, "driver");
    const sources = [path.join(ROOT, "native", "ios", "App", "App", "ForestVerify.swift"), path.join(ROOT, "native", "test-verify", "main.swift")];
    execFileSync(SWIFTC, ["-swift-version", "5", "-o", driver, ...sources], { stdio: ["ignore", "pipe", "pipe"] });
    out = JSON.parse(execFileSync(driver, { input: JSON.stringify({ tries, answers, record: { ...record, adventure: true }, lat: 51.66500049, lon: 0.04500051, ledger }) }));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const check = (name, body) => test(name, { skip }, body);

check("it sends only within 10 m on an accurate, fresh fix", () => {
  assert.deepEqual(out.problems.map((problem) => !problem), [true, true, false, false, false, false]);
  assert.match(out.problems[2], /within 10 m/);
  assert.match(out.problems[3], /accurate location/);
});

check("only the server's own answer counts as verified", () => {
  assert.deepEqual(out.answers.map((a) => a.kind), ["confirmed", "confirmed", "saved", "unknown", "refused", "limited", "unknown", "unknown"]);
  assert.deepEqual(out.answers.slice(0, 3).map((a) => a.serverTs), [7, 5, 5]);
  for (const failed of out.answers.slice(3)) assert.match(failed.message, /Open the app|Try again/);
});

check("the report is one the server accepts and counts as a near verify", async () => {
  const report = JSON.parse(out.body);
  assert.deepEqual(report, { id: record.id, deviceId: record.deviceId, kind: "tree", target: record.target, status: "VERIFIED", targetLat: 51.665, targetLon: 0.045, lat: 51.665, lon: 0.045001, adventure: true });
  const { validateReport } = require("../netlify/functions/lib/community-consensus.js");
  assert.equal(validateReport({ ...report, ts: NOW }), null);
});

check("an unanswered check is forgotten after a day, a confirmed one kept for the app", () => {
  assert.deepEqual(out.current.map((r) => r.target), ["tree:5750", "tree:2", "tree:3"]);
});

check("a report saved but not listed stays flagged for the app to send again", () => {
  assert.deepEqual(out.unlisted, [false, true, true, true, false]);
});

check("a second try sends the same report, and only unanswered checks go stale", () => {
  assert.deepEqual(out.kept.map((r) => [r.target, r.confirmed]), [["tree:2", true], ["tree:3", false], ["tree:5750", true]]);
  assert.equal(out.kept.at(-1).id, record.id);
  assert.match(out.ids[0], /^[a-z0-9]{24}$/);
  assert.notEqual(out.ids[0], out.ids[1]);
});
