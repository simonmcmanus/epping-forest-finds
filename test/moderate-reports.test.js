"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs, resolveTarget, makeBatchId, planBatch, confirmationPhrase } = require("../scripts/moderate-reports");
const { loadVoidedIds } = require("../netlify/functions/lib/community-moderation");

const SCRIPT = path.join(__dirname, "..", "scripts", "moderate-reports.js");
function runScript(args, input, env = {}) {
  const clean = { ...process.env };
  delete clean.CONTEXT; delete clean.NETLIFY_SITE_ID; delete clean.NETLIFY_AUTH_TOKEN;
  return spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: "utf8", env: { ...clean, ...env } });
}
function dirStore(dir) {
  const file = (key) => path.join(dir, key.replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
  return {
    async get(key) { try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch { return null; } },
    async list(prefix) {
      const p = prefix.replace(/[^A-Za-z0-9._-]/g, "_");
      return fs.readdirSync(dir).filter((n) => n.startsWith(p)).map((n) => n.replace(/\.json$/, ""));
    },
  };
}

test("the moderation script reads one action and the report ids, comma-separated or not", () => {
  const opts = parseArgs(["--void", "report-aaaa0001,report-bbbb0002", "report-aaaa0001", "report-cccc0003", "--note", "spam"]);
  assert.equal(opts.action, "void");
  assert.deepEqual(opts.ids, ["report-aaaa0001", "report-bbbb0002", "report-cccc0003"]);
  assert.equal(opts.note, "spam");
  assert.throws(() => parseArgs(["--void", "--unvoid", "report-aaaa0001"]), /one of --void or --unvoid/);
  assert.throws(() => parseArgs(["--void", "--wipe"]), /Unknown option/);
});

test("the moderation script refuses bad or reserved report ids before touching any store", () => {
  const at = Date.UTC(2026, 10, 30, 12);
  assert.throws(() => planBatch(parseArgs(["report-aaaa0001"]), at, "abcd"), /--void or --unvoid/);
  assert.throws(() => planBatch(parseArgs(["--void"]), at, "abcd"), /report id/);
  assert.throws(() => planBatch(parseArgs(["--void", "__proto__"]), at, "abcd"), /report id/);
  assert.throws(() => planBatch(parseArgs(["--void", "short"]), at, "abcd"), /report id/);
  const batch = planBatch(parseArgs(["--unvoid", "report-aaaa0001"]), at, "abcd1234");
  assert.deepEqual(batch, { batchId: makeBatchId(at, "abcd1234"), action: "unvoid", reportIds: ["report-aaaa0001"], at });
});

test("moderation batch ids sort in the order they were written", () => {
  const ids = [Date.UTC(2026, 10, 30, 12), Date.UTC(2026, 10, 30, 12, 0, 1), Date.UTC(2027, 0, 1)].map((at) => makeBatchId(at, "ffff0000"));
  assert.deepEqual([...ids].sort(), ids);
  assert.match(ids[0], /^[A-Za-z0-9_-]{8,64}$/);
});

test("the moderation script targets the local store by default and never resolves a branch to production", () => {
  assert.equal(resolveTarget({}, { BRANCH: "dev" }).kind, "local");
  assert.deepEqual(resolveTarget({ production: true }), { kind: "blobs", production: true, community: "community" });
  assert.equal(resolveTarget({ branch: "feature/x" }).community, "community-feature-x");
  assert.throws(() => resolveTarget({ production: true, branch: "x" }), /cannot be combined/);
  assert.equal(confirmationPhrase("void", 1), "VOID 1 REPORT");
  assert.equal(confirmationPhrase("unvoid", 3), "UNVOID 3 REPORTS");
});

test("the moderation script writes nothing when the typed phrase is wrong", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ff-moderate-"));
  const out = runScript(["--void", "report-aaaa0001", "--data-dir", dir], "void\n");
  const left = fs.readdirSync(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.notEqual(out.status, 0);
  assert.deepEqual(left, []);
});

test("the moderation script voids and then unvoids a report in a local store", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ff-moderate-"));
  try {
    fs.writeFileSync(path.join(dir, "reports_report-aaaa0001.json"), JSON.stringify({ id: "report-aaaa0001" }));
    const voided = runScript(["--void", "report-aaaa0001", "--data-dir", dir], "VOID 1 REPORT\n");
    assert.equal(voided.status, 0, voided.stderr);
    assert.deepEqual([...(await loadVoidedIds(dirStore(dir)))], ["report-aaaa0001"]);
    await new Promise((resolve) => setTimeout(resolve, 5)); // a later batch time
    const restored = runScript(["--unvoid", "report-aaaa0001", "--data-dir", dir], "UNVOID 1 REPORT\n");
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal((await loadVoidedIds(dirStore(dir))).size, 0);
    assert.ok(fs.existsSync(path.join(dir, "reports_report-aaaa0001.json")), "the report itself is untouched");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the moderation script refuses production without a terminal, before asking anything", () => {
  const out = runScript(["--void", "report-aaaa0001", "--production"], "VOID 1 REPORT\n", { NETLIFY_SITE_ID: "x", NETLIFY_AUTH_TOKEN: "y" });
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /interactive terminal/);
  assert.doesNotMatch(out.stdout, /Type VOID/);
});
