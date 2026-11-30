#!/usr/bin/env node
"use strict";
// Owner-run moderation of community reports (spec/spec-community.md, "Beta trust"). Not an HTTP endpoint:
// nothing deployed can call it. Writes ONE moderation batch (`moderation/<batchId>`) that voids or unvoids the
// given report ids in ONE explicitly chosen store. Reports themselves are never edited or deleted; the next
// rebuild (hourly, or "Rebuild snapshot now" on the admin dashboard) recomputes the overlay and scores.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readline = require("readline");
const { communityStoreName, communityLocalDir, branchName } = require("../netlify/functions/lib/community-store");
const { writeModerationBatch, validateBatch, MAX_REPORTS_PER_BATCH } = require("../netlify/functions/lib/community-moderation");

const USAGE = `Usage: node scripts/moderate-reports.js (--void | --unvoid) <report id> [<report id> ...] [options]

Writes one moderation batch that voids (or unvoids) the given community reports. Voided reports stay
stored but stop counting towards the overlay, scores and admin figures from the next rebuild.

Targets (default is the local store the running app uses):
  (no flags)          data/tracking/community/<BRANCH>  (BRANCH env var, default "dev")
  --branch <name>     the deploy-preview store for that branch (community-<name>);
                      needs NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN in the environment
  --production        the PRODUCTION store "community"; needs an interactive terminal

Other options:
  --note <text>       why (kept with the batch, at most 500 characters)
  --data-dir <dir>    local target only: use this directory instead (used by tests)
  --help              show this text

Report ids may also be given comma-separated. At most ${MAX_REPORTS_PER_BATCH} per batch.
Every run prints the store and the batch, then requires you to type the phrase it shows.
`;

function parseArgs(argv) {
  const opts = { action: null, ids: [], note: undefined, branch: null, production: false, dataDir: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--void" || arg === "--unvoid") {
      const action = arg.slice(2);
      if (opts.action && opts.action !== action) throw new Error("Choose one of --void or --unvoid");
      opts.action = action;
    } else if (arg === "--production") opts.production = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--branch" || arg === "--data-dir" || arg === "--note") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      if (arg === "--branch") opts.branch = value; else if (arg === "--data-dir") opts.dataDir = value; else opts.note = value;
    } else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else opts.ids.push(...arg.split(",").map((id) => id.trim()).filter(Boolean));
  }
  opts.ids = [...new Set(opts.ids)];
  return opts;
}

// Pure: decide which store to write. Never reads credential values, only reports whether they exist.
function resolveTarget(opts, env = process.env) {
  if (opts.production && (opts.branch || opts.dataDir)) throw new Error("--production cannot be combined with --branch or --data-dir");
  if (opts.production) return { kind: "blobs", production: true, community: "community" };
  if (opts.branch) {
    if (opts.dataDir) throw new Error("--data-dir only applies to a local target");
    const scoped = { CONTEXT: "deploy-preview", BRANCH: opts.branch };
    const community = communityStoreName(scoped);
    if (community === "community") throw new Error("Refusing: that resolves to the production store. Use --production.");
    return { kind: "blobs", production: false, community, branch: branchName(scoped) };
  }
  const dir = opts.dataDir ? path.resolve(opts.dataDir) : communityLocalDir(env);
  return { kind: "local", production: false, dir };
}

// Pure: a batch id that sorts by time (ties between batches are broken by id), plus a random suffix.
function makeBatchId(at, random = crypto.randomBytes(4).toString("hex")) {
  return `${new Date(at).toISOString().replace(/[^0-9]/g, "").slice(0, 17)}-${random}`;
}

const confirmationPhrase = (action, count) => `${action.toUpperCase()} ${count} REPORT${count === 1 ? "" : "S"}`;

// Pure: the batch this run would write, or an error before anything is opened or asked.
function planBatch(opts, at, random) {
  if (!opts.action) throw new Error("Choose --void or --unvoid");
  const batch = { batchId: makeBatchId(at, random), action: opts.action, reportIds: opts.ids, at, ...(opts.note ? { note: opts.note } : {}) };
  const problem = validateBatch(batch);
  if (problem) throw new Error(problem);
  return batch;
}

function localStore(dir) {
  const file = (key) => path.join(dir, key.replace(/[^A-Za-z0-9._-]/g, "_") + ".json");
  return {
    async get(key) { try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch { return null; } },
    async getStrict(key) {
      try { return JSON.parse(fs.readFileSync(file(key), "utf8")); } catch (error) {
        if (error && error.code === "ENOENT") return null;
        throw error;
      }
    },
    async put(key, value) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(key), JSON.stringify(value)); },
  };
}

function blobStore(target, env) {
  const siteID = env.NETLIFY_SITE_ID;
  const token = env.NETLIFY_AUTH_TOKEN;
  if (!siteID || !token) throw new Error("Set NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN to reach Netlify Blobs.");
  const { getStore } = require("@netlify/blobs");
  const community = getStore({ name: target.community, siteID, token });
  return {
    async get(key) { return community.get(key, { type: "json" }).catch(() => null); },
    async getStrict(key) { return community.get(key, { type: "json" }); },
    async put(key, value) { await community.setJSON(key, value); },
  };
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    let answered = false;
    rl.question(question, (answer) => { answered = true; rl.close(); resolve(answer); });
    rl.on("close", () => { if (!answered) resolve(""); });
  });
}

async function main(argv, env = process.env) {
  const opts = parseArgs(argv);
  if (opts.help) { console.log(USAGE); return 0; }
  const batch = planBatch(opts, Date.now());
  const target = resolveTarget(opts, env);
  if (target.production && !(process.stdin.isTTY && process.stdout.isTTY)) {
    throw new Error("Refusing to moderate production without an interactive terminal.");
  }
  const store = target.kind === "blobs" ? blobStore(target, env) : localStore(target.dir); // fails early without credentials

  const missing = [];
  for (const id of batch.reportIds) if (!(await store.get(`reports/${id}`))) missing.push(id);
  if (target.kind === "local") console.log(`Store: LOCAL directory ${target.dir}`);
  else console.log(`Store: ${target.production ? "PRODUCTION " : ""}Netlify Blobs "${target.community}"`);
  console.log(`Batch ${batch.batchId}: ${batch.action} ${batch.reportIds.length} report(s)`);
  if (missing.length) console.log(`Not found in this store (recorded anyway): ${missing.join(", ")}`);
  const phrase = confirmationPhrase(batch.action, batch.reportIds.length);
  const answer = (await ask(`Type ${phrase} to continue: `)).trim();
  if (answer !== phrase) throw new Error("Confirmation phrase did not match. Nothing was written.");

  const record = await writeModerationBatch(store, batch);
  console.log(JSON.stringify(record));
  console.log("Written. The next rebuild (hourly, or Rebuild snapshot now on the admin dashboard) applies it.");
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(`\nmoderate-reports failed: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { parseArgs, resolveTarget, makeBatchId, planBatch, confirmationPhrase };
