#!/usr/bin/env node
/**
 * Announces a newly published Epping Forest Ledger edition by opening one GitHub issue per edition.
 * The owner then sends the email from the EmailOctopus dashboard (its public API cannot create or send
 * campaigns). No EmailOctopus call is made here.
 *
 * Run by .github/workflows/ledger-email.yml after an edition file is ADDED to main. Usage:
 *   node scripts/announce-ledger-edition.js reports/epping-forest-ledger-2026-11-28.html [...]
 *   node scripts/announce-ledger-edition.js --edition=2026-11-28
 *   node scripts/announce-ledger-edition.js --name-status-file=added.txt   (raw `git diff --name-status`; only A lines count)
 *
 * Needs the gh CLI and GH_TOKEN. See spec/spec-weekly-report.md "Ledger email".
 */

"use strict";

const SITE_BASE_DEFAULT = "https://www.eppingforestfinds.uk";
const EDITION_FILE = /^reports\/epping-forest-ledger-(\d{4}-\d{2}-\d{2})\.html$/;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function isRealDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === date;
}

/** Edition dates for file names that strictly match reports/epping-forest-ledger-YYYY-MM-DD.html. */
function editionDatesFromFiles(names) {
  const dates = [];
  for (const raw of names) {
    const m = EDITION_FILE.exec(String(raw).trim());
    if (m && isRealDate(m[1]) && !dates.includes(m[1])) dates.push(m[1]);
  }
  return dates;
}

/** Edition dates from `git diff --name-status` lines, keeping only added (A) files. */
function addedEditionDates(nameStatus) {
  const added = [];
  for (const line of String(nameStatus).split("\n")) {
    const parts = line.split("\t");
    if (parts.length >= 2 && parts[0].trim() === "A") added.push(parts[1]);
  }
  return editionDatesFromFiles(added);
}

function formatDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function editionUrl(date, base) {
  return `${base}/reports/epping-forest-ledger-${date}.html`;
}

function issueTitle(date) {
  return `Send Epping Forest Ledger ${date} to the mailing list`;
}

/** NEEDS OWNER REVIEW: the suggested subject and intro copy. */
function buildIssue(date, base) {
  const url = editionUrl(date, base);
  const label = formatDate(date);
  const subject = `Epping Forest Ledger: ${label}`;
  return {
    title: issueTitle(date),
    body:
      `The Epping Forest Ledger for ${label} is live: ${url}\n\n` +
      `**Suggested subject:** ${subject}\n\n` +
      `**Suggested intro:** The Epping Forest Ledger for ${label} is out. It covers local news for forest ` +
      `visitors: road and access changes, events, local finds and grazing. Read it here: ${url}\n\n` +
      `**To do:** in the EmailOctopus dashboard, create a campaign to the mailing list with this subject and ` +
      `intro, keep EmailOctopus's own unsubscribe footer, and send it. Then close this issue.\n`,
  };
}

async function waitUntilLive(date, { fetch, sleep, now, base, timeoutMs, intervalMs, log }) {
  const url = editionUrl(date, base);
  const start = now();
  for (;;) {
    let status = 0;
    try {
      status = (await fetch(url, { method: "GET" })).status;
    } catch {
      status = 0;
    }
    if (status === 200) return;
    if (now() - start + intervalMs > timeoutMs) {
      throw new Error(`edition never went live at ${url} (last status ${status})`);
    }
    log(`edition ${date} not live yet (HTTP ${status}); waiting`);
    await sleep(intervalMs);
  }
}

function defaultGh(args) {
  const { spawnSync } = require("node:child_process");
  const out = spawnSync("gh", args, { encoding: "utf8" });
  if (out.status !== 0) {
    let text = String(out.stderr || "").trim();
    const token = process.env.GH_TOKEN;
    if (token) text = text.split(token).join("[redacted]");
    const cause = text.slice(0, 300);
    throw new Error(`gh issue ${args[1]} failed (status ${out.status})${cause ? `: ${cause}` : ""}`);
  }
  return out.stdout;
}

/** True when an issue (open or closed) already has exactly this title. */
async function issueExists(title, gh) {
  const out = await gh(["issue", "list", "--state", "all", "--search", `"${title}" in:title`, "--json", "title,state", "--limit", "100"]);
  let issues;
  try {
    issues = JSON.parse(out || "[]");
  } catch {
    throw new Error("could not read the existing issues");
  }
  return issues.some((i) => i && i.title === title);
}

/**
 * @param {string[]} dates edition dates to announce
 * @param {{env?:object, fetch?:Function, gh?:Function, sleep?:Function, now?:Function, log?:Function}} deps
 * @returns {Promise<{announced:string[], skipped:string[]}>}
 */
async function run(dates, deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const gh = deps.gh || defaultGh;
  const log = deps.log || ((m) => console.log(m));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const result = { announced: [], skipped: [] };

  if (!dates.length) {
    log("no newly added Ledger editions; nothing to do");
    return result;
  }

  const base = (env.LEDGER_SITE_BASE || SITE_BASE_DEFAULT).replace(/\/+$/, "");
  const timeoutMs = Number(env.LEDGER_WAIT_TIMEOUT_MS) || 10 * 60 * 1000;
  const intervalMs = Number(env.LEDGER_WAIT_INTERVAL_MS) || 30 * 1000;

  const failed = [];
  for (const date of dates) {
    try {
      await waitUntilLive(date, { fetch: fetchImpl, sleep, now, base, timeoutMs, intervalMs, log });
      const issue = buildIssue(date, base);
      if (await issueExists(issue.title, gh)) {
        log(`edition ${date} already has an announcement issue; skipping`);
        result.skipped.push(date);
        continue;
      }
      await gh(["issue", "create", "--title", issue.title, "--body", issue.body]);
      log(`edition ${date} announced with a new issue`);
      result.announced.push(date);
    } catch (error) {
      log(`edition ${date} failed: ${error.message}`);
      failed.push(`${date} (${error.message})`);
    }
  }
  if (failed.length) throw new Error(`Ledger announcement failed for edition(s): ${failed.join(", ")}`);
  return result;
}

async function main(argv) {
  const dates = [];
  const files = [];
  for (const arg of argv) {
    const m = /^--edition=(.*)$/.exec(arg);
    const f = /^--name-status-file=(.+)$/.exec(arg);
    if (f) {
      for (const d of addedEditionDates(require("node:fs").readFileSync(f[1], "utf8"))) if (!dates.includes(d)) dates.push(d);
    } else if (m) {
      if (!isRealDate(m[1])) throw new Error(`Invalid edition date "${m[1]}"; expected YYYY-MM-DD`);
      dates.push(m[1]);
    } else {
      files.push(arg);
    }
  }
  for (const d of editionDatesFromFiles(files)) if (!dates.includes(d)) dates.push(d);
  await run(dates);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`announce-ledger-edition: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { editionDatesFromFiles, addedEditionDates, buildIssue, issueTitle, waitUntilLive, run, defaultGh };
