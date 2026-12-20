#!/usr/bin/env node
/**
 * Sends a newly published Epping Forest Ledger edition to the Brevo mailing list.
 *
 * Run by .github/workflows/ledger-email.yml after an edition file is ADDED to main. Usage:
 *   node scripts/ledger-brevo-send.js reports/epping-forest-ledger-2026-11-28.html [...]
 *   node scripts/ledger-brevo-send.js --edition=2026-11-28   (a blank --edition= means the latest edition in reports/)
 *   node scripts/ledger-brevo-send.js --name-status-file=added.txt   (raw `git diff --name-status`; only A lines count)
 *
 * Sends only when LEDGER_EMAIL_ENABLED is exactly "true"; otherwise it logs a dry run and makes no call.
 * Needs BREVO_API_KEY, BREVO_LIST_ID, BREVO_SENDER_EMAIL and BREVO_SENDER_NAME. Errors carry the HTTP
 * status only: never the key, an address or Brevo's response text.
 * See spec/spec-weekly-report.md "Ledger email".
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { buildEmailBody } = require("./ledger-email-body.js");

const REPO_ROOT = path.join(__dirname, "..");
const SITE_BASE_DEFAULT = "https://www.eppingforestfinds.uk";
const API_BASE = "https://api.brevo.com/v3";
const EDITION_FILE = /^reports\/epping-forest-ledger-(\d{4}-\d{2}-\d{2})\.html$/;
const PAGE_SIZE = 50;
const MAX_PAGES = 400;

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

const editionUrl = (date, base) => `${base}/reports/epping-forest-ledger-${date}.html`;
const editionPath = (date) => `reports/epping-forest-ledger-${date}.html`;
const mapPath = (date) => `reports/epping-forest-ledger-${date}-map.png`;
const mapUrlFor = (date, base) => `${base}/${mapPath(date)}`;
const campaignName = (date) => `Epping Forest Ledger ${date}`;

/**
 * NEEDS OWNER REVIEW: the subject and intro copy.
 * UNVERIFIED: the unsubscribe tag. {{ unsubscribe }} is Brevo's merge tag as commonly documented in its
 * help centre, but the API reference pages do not name it. Check a test send shows a working link.
 */
function buildCampaign(date, base, env, extra = {}) {
  const url = editionUrl(date, base);
  const label = formatDate(date);
  let htmlContent = extra.editionHtml
    ? buildEmailBody(extra.editionHtml, { pageUrl: url, label, base, mapUrl: extra.mapUrl || null })
    : null;
  if (!htmlContent) {
    // The edition could not be read or is not recognisable: send the short intro and link.
    htmlContent =
      `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;line-height:1.5">` +
      `<p>The Epping Forest Ledger for ${label} is out. It covers local news for forest visitors: road and access changes, events, local finds and grazing.</p>` +
      `<p><a href="${url}">Read the Ledger for ${label}</a></p>` +
      `<p style="font-size:12px;color:#555">You receive this because you signed up to Epping Forest Finds updates. ` +
      `<a href="{{ unsubscribe }}">Unsubscribe</a></p>` +
      `</body></html>`;
  }
  return {
    name: campaignName(date),
    subject: `Epping Forest Ledger: ${label}`,
    sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME },
    htmlContent,
    recipients: { listIds: [Number(env.BREVO_LIST_ID)] },
  };
}

async function waitUntilLive(date, { fetch, sleep, now, base, timeoutMs, intervalMs, log, url = editionUrl(date, base) }) {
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

function brevo(fetchImpl, env) {
  return async function call(method, path, body) {
    let res;
    try {
      res = await fetchImpl(`${API_BASE}${path}`, {
        method,
        headers: { "api-key": env.BREVO_API_KEY, Accept: "application/json", "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(`Brevo ${method} ${path.split("?")[0]} failed (network error)`);
    }
    if (!res.ok) throw new Error(`Brevo ${method} ${path.split("?")[0]} failed (HTTP ${res.status})`);
    if (res.status === 204) return null;
    try {
      return await res.json();
    } catch {
      return null;
    }
  };
}

/**
 * Every campaign named exactly `name` (any status), across all pages.
 * UNVERIFIED: the campaign list has no name or list filter, so every page is read and compared here, and
 * an unfiltered request is assumed to return every status (the reference only restricts the date range
 * filters). Confirm against a live account that drafts and sent campaigns both appear.
 */
async function findCampaigns(name, call) {
  const matches = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const out = await call("GET", `/emailCampaigns?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`);
    const campaigns = (out && out.campaigns) || [];
    matches.push(...campaigns.filter((c) => c && c.name === name));
    if (campaigns.length < PAGE_SIZE) return matches;
  }
  throw new Error("too many campaigns to check for an existing send");
}

/**
 * @param {string[]} dates edition dates to send
 * @returns {Promise<{sent:string[], skipped:string[], dryRun:string[]}>}
 */
async function run(dates, deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const log = deps.log || ((m) => console.log(m));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const readFile = deps.readFile || ((file) => fs.readFileSync(file, "utf8"));
  const exists = deps.exists || ((file) => fs.existsSync(file));
  const result = { sent: [], skipped: [], dryRun: [] };
  dates = [...new Set(dates)];

  if (!dates.length) {
    log("no newly added Ledger editions; nothing to do");
    return result;
  }

  if (env.LEDGER_EMAIL_ENABLED !== "true") {
    for (const date of dates) log(`dry run: would send Ledger edition ${date} (LEDGER_EMAIL_ENABLED is not "true")`);
    result.dryRun.push(...dates);
    return result;
  }

  const missing = ["BREVO_API_KEY", "BREVO_LIST_ID", "BREVO_SENDER_EMAIL", "BREVO_SENDER_NAME"].filter((k) => !env[k]);
  if (missing.length || !Number.isInteger(Number(env.BREVO_LIST_ID))) {
    throw new Error(`Brevo configuration missing or invalid: ${missing.length ? missing.join(", ") : "BREVO_LIST_ID"}`);
  }

  const base = (env.LEDGER_SITE_BASE || SITE_BASE_DEFAULT).replace(/\/+$/, "");
  // The site deploy can lag the merge by 20+ minutes (2026-12-12 and 2026-12-19 both timed out at 10).
  // The job's own limit is 120 minutes, so an hour leaves room for the sends that follow.
  const timeoutMs = Number(env.LEDGER_WAIT_TIMEOUT_MS) || 60 * 60 * 1000;
  const intervalMs = Number(env.LEDGER_WAIT_INTERVAL_MS) || 30 * 1000;
  const call = brevo(fetchImpl, env);

  const failed = [];
  for (const date of dates) {
    try {
      await waitUntilLive(date, { fetch: fetchImpl, sleep, now, base, timeoutMs, intervalMs, log });
      // The email body is built from the committed edition page. The map image is used only when the
      // edition has a map PNG beside it (editions before it was introduced have none); it must be live too.
      const extra = { editionHtml: null, mapUrl: null };
      try {
        extra.editionHtml = readFile(path.join(REPO_ROOT, editionPath(date)));
      } catch {
        log(`edition ${date} file not readable; sending the short email`);
      }
      if (extra.editionHtml && exists(path.join(REPO_ROOT, mapPath(date)))) {
        try {
          await waitUntilLive(date, { fetch: fetchImpl, sleep, now, base, timeoutMs, intervalMs, log, url: mapUrlFor(date, base) });
          extra.mapUrl = mapUrlFor(date, base);
        } catch (error) {
          log(`edition ${date} map image never went live; map omitted from the email (${error.message})`);
        }
      }
      const matches = await findCampaigns(campaignName(date), call);
      // A draft left by an earlier run whose send failed is sent as it is. If any campaign with the
      // name is not a draft (sent, in_process, queued...), the edition has gone out, so it is skipped
      // even when a draft is listed first.
      const existing = matches.find((c) => c.status === "draft");
      if (matches.some((c) => c.status !== "draft")) {
        log(`edition ${date} already has a campaign; skipping`);
        result.skipped.push(date);
        continue;
      }
      let id;
      if (existing) {
        id = existing.id;
        if (id === undefined) throw new Error("Brevo did not return the draft campaign id");
        log(`edition ${date} has an unsent draft campaign; sending it`);
      } else {
        const created = await call("POST", "/emailCampaigns", buildCampaign(date, base, env, extra));
        if (!created || created.id === undefined) throw new Error("Brevo did not return a campaign id");
        id = created.id;
      }
      await call("POST", `/emailCampaigns/${encodeURIComponent(id)}/sendNow`);
      log(`edition ${date} sent as campaign ${id}`);
      result.sent.push(date);
    } catch (error) {
      log(`edition ${date} failed: ${error.message}`);
      failed.push(`${date} (${error.message})`);
    }
  }
  if (failed.length) throw new Error(`Ledger send failed for edition(s): ${failed.join(", ")}`);
  return result;
}

/** Newest valid edition date among the file names in reports/ (bare names or reports/-prefixed paths). */
function latestEditionDate(names) {
  const dates = editionDatesFromFiles(names.map((n) => (String(n).startsWith("reports/") ? n : `reports/${n}`)));
  if (!dates.length) throw new Error("No Ledger editions found in reports/ to send");
  return dates.sort()[dates.length - 1];
}

async function main(argv, deps = {}) {
  const log = (deps.runOptions && deps.runOptions.log) || ((m) => console.log(m));
  const listReports = deps.listReports || (() => require("node:fs").readdirSync("reports"));
  const dates = [];
  const files = [];
  for (const arg of argv) {
    const m = /^--edition=(.*)$/.exec(arg);
    const f = /^--name-status-file=(.+)$/.exec(arg);
    if (f) {
      for (const d of addedEditionDates(fs.readFileSync(f[1], "utf8"))) if (!dates.includes(d)) dates.push(d);
    } else if (m) {
      const value = m[1].trim();
      if (value === "") {
        const latest = latestEditionDate(listReports());
        log(`no edition given; using the latest edition in reports/: ${latest}`);
        if (!dates.includes(latest)) dates.push(latest);
        continue;
      }
      if (!isRealDate(value)) throw new Error(`Invalid edition date "${value}"; expected YYYY-MM-DD`);
      dates.push(value);
    } else {
      files.push(arg);
    }
  }
  for (const d of editionDatesFromFiles(files)) if (!dates.includes(d)) dates.push(d);
  return run(dates, deps.runOptions);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`ledger-brevo-send: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { editionDatesFromFiles, addedEditionDates, buildCampaign, campaignName, findCampaigns, waitUntilLive, run, main, latestEditionDate };
