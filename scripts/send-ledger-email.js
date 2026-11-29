#!/usr/bin/env node
/**
 * Announces a newly published Epping Forest Ledger edition to the EmailOctopus mailing list.
 *
 * Run by .github/workflows/ledger-email.yml after an edition file is ADDED to main. Usage:
 *   node scripts/send-ledger-email.js reports/epping-forest-ledger-2026-11-28.html [...]
 *   node scripts/send-ledger-email.js --edition=2026-11-28
 *   node scripts/send-ledger-email.js --name-status-file=added.txt   (raw `git diff --name-status`; only A lines count)
 *
 * Sends only when LEDGER_EMAIL_ENABLED is exactly "true"; otherwise it is a dry run that calls nothing.
 * Never logs the API key or any subscriber address. See spec/spec-weekly-report.md "Ledger email".
 */

"use strict";

const SITE_BASE_DEFAULT = "https://www.eppingforestfinds.uk";
const API_BASE = "https://api.emailoctopus.com";
const EDITION_FILE = /^reports\/epping-forest-ledger-(\d{4}-\d{2}-\d{2})\.html$/;

// UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
const UNSUBSCRIBE_TAG = "{{UnsubscribeURL}}";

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

/** NEEDS OWNER REVIEW: the subject and body copy. */
function buildEmail(date, base) {
  const url = editionUrl(date, base);
  const label = formatDate(date);
  return {
    name: `Epping Forest Ledger ${date}`,
    subject: `Epping Forest Ledger: ${label}`,
    text:
      `The Epping Forest Ledger for ${label} is out. It covers local news for forest visitors: ` +
      `road and access changes, events, local finds and grazing.\n\nRead it here: ${url}\n\n` +
      `Unsubscribe: ${UNSUBSCRIBE_TAG}\n`,
    html:
      `<p>The Epping Forest Ledger for ${label} is out. It covers local news for forest visitors: ` +
      `road and access changes, events, local finds and grazing.</p>` +
      `<p><a href="${url}">Read the Ledger</a></p>` +
      `<p><a href="${UNSUBSCRIBE_TAG}">Unsubscribe</a></p>`,
  };
}

function apiHeaders(key) {
  return { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
}

async function failure(what, res) {
  // Status only: the response body can echo subscriber details, so it is never read into the message.
  return new Error(`EmailOctopus ${what} failed with HTTP ${res.status}`);
}

/**
 * Campaigns named exactly as buildEmail names this edition (never a partial match), each with its `status`.
 * UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
 * (endpoint path, response shape `data[].name` and `data[].status`, and `paging.next.url` pagination).
 * A pagination link is followed only when it resolves to the API origin, so the key is never sent elsewhere.
 */
async function listCampaigns(date, { fetch, key }) {
  let url = `${API_BASE}/campaigns?limit=100`; // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
  const matches = [];
  for (let page = 0; url && page < 50; page += 1) {
    const res = await fetch(url, { method: "GET", headers: apiHeaders(key) });
    if (!res.ok) throw await failure("campaign lookup", res);
    const body = await res.json();
    for (const campaign of (body && body.data) || []) {
      if (campaign && typeof campaign.name === "string" && campaign.name === buildEmail(date, SITE_BASE_DEFAULT).name) {
        matches.push({ id: campaign.id, name: campaign.name, status: campaign.status }); // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
      }
    }
    const next = body && body.paging && body.paging.next && body.paging.next.url; // UNVERIFIED: see above
    url = next ? followableUrl(next) : null;
  }
  return matches;
}

/** Resolves a pagination link against the API base and refuses any other origin (the message omits the link). */
function followableUrl(next) {
  let resolved;
  try {
    resolved = new URL(String(next), API_BASE);
  } catch {
    throw new Error("EmailOctopus returned an unusable pagination link; refusing to follow it");
  }
  if (resolved.origin !== new URL(API_BASE).origin) {
    throw new Error("EmailOctopus returned a pagination link to another host; refusing to send credentials there");
  }
  return resolved.toString();
}

/**
 * Creates a draft campaign for the list and returns its id.
 * UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
 * (create path and field names `name`/`subject`/`content`/`list_ids`; the sender identity is assumed to
 * come from the list's default settings).
 */
async function createCampaign(email, { fetch, key, listId }) {
  const created = await fetch(`${API_BASE}/campaigns`, { // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
    method: "POST",
    headers: apiHeaders(key),
    body: JSON.stringify({
      name: email.name, // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
      subject: email.subject, // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
      list_ids: [listId], // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
      content: { html: email.html, plain_text: email.text }, // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
    }),
  });
  if (!created.ok) throw await failure("campaign creation", created);
  const campaign = await created.json();
  const id = campaign && campaign.id;
  if (!id) throw new Error("EmailOctopus campaign creation returned no campaign id");
  return id;
}

/** Sends an existing campaign. UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED (send step). */
async function sendCampaign(id, { fetch, key }) {
  const sent = await fetch(`${API_BASE}/campaigns/${encodeURIComponent(id)}`, { // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
    method: "PUT",
    headers: apiHeaders(key),
    body: JSON.stringify({ status: "SENDING" }), // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
  });
  if (!sent.ok) throw await failure("campaign send", sent);
}

async function createAndSendCampaign(email, deps) {
  await sendCampaign(await createCampaign(email, deps), deps);
}

/** A match is a resumable draft only when its status says so; anything else (or unknown) counts as already sent. */
function isDraft(campaign) {
  return String(campaign.status || "").toUpperCase() === "DRAFT"; // UNVERIFIED: check against https://emailoctopus.com/api-documentation before enabling LEDGER_EMAIL_ENABLED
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
      throw new Error(`Edition ${date} never went live at ${url} (last status ${status}); nothing was sent`);
    }
    log(`edition ${date} not live yet (HTTP ${status}); waiting`);
    await sleep(intervalMs);
  }
}

/**
 * @param {string[]} dates edition dates to announce
 * @param {{env?:object, fetch?:Function, sleep?:Function, now?:Function, log?:Function}} deps
 * @returns {Promise<{sent:string[], skipped:string[]}>}
 */
async function run(dates, deps = {}) {
  const env = deps.env || process.env;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const log = deps.log || ((m) => console.log(m));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const result = { sent: [], skipped: [] };

  if (!dates.length) {
    log("no newly added Ledger editions; nothing to do");
    return result;
  }

  if (env.LEDGER_EMAIL_ENABLED !== "true") {
    for (const date of dates) {
      log(`dry run: would email edition ${date} (${editionUrl(date, SITE_BASE_DEFAULT)}); LEDGER_EMAIL_ENABLED is not "true"`);
    }
    return result;
  }

  const key = env.EMAILOCTOPUS_API_KEY || "";
  const listId = env.EMAILOCTOPUS_LIST_ID || "";
  if (!key || !listId) {
    throw new Error(
      `EmailOctopus configuration unavailable (apiKey=${key ? "present" : "missing"}, listId=${listId ? "present" : "missing"})`
    );
  }

  const base = (env.LEDGER_SITE_BASE || SITE_BASE_DEFAULT).replace(/\/+$/, "");
  const timeoutMs = Number(env.LEDGER_WAIT_TIMEOUT_MS) || 10 * 60 * 1000;
  const intervalMs = Number(env.LEDGER_WAIT_INTERVAL_MS) || 30 * 1000;

  const failed = [];
  for (const date of dates) {
    try {
      await waitUntilLive(date, { fetch: fetchImpl, sleep, now, base, timeoutMs, intervalMs, log });
      const existing = await listCampaigns(date, { fetch: fetchImpl, key });
      if (existing.some((c) => !isDraft(c))) {
        log(`edition ${date} already has a campaign; skipping`);
        result.skipped.push(date);
        continue;
      }
      const draft = existing.find((c) => c.id);
      if (draft) {
        log(`edition ${date} has an unsent draft campaign; sending it`);
        await sendCampaign(draft.id, { fetch: fetchImpl, key });
      } else {
        await createAndSendCampaign(buildEmail(date, base), { fetch: fetchImpl, key, listId });
      }
      log(`edition ${date} sent to the mailing list`);
      result.sent.push(date);
    } catch (error) {
      log(`edition ${date} failed: ${error.message}`);
      failed.push(`${date} (${error.message})`);
    }
  }
  if (failed.length) throw new Error(`Ledger email failed for edition(s): ${failed.join(", ")}`);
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
    console.error(`send-ledger-email: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  UNSUBSCRIBE_TAG,
  editionDatesFromFiles,
  addedEditionDates,
  buildEmail,
  listCampaigns,
  createCampaign,
  sendCampaign,
  createAndSendCampaign,
  waitUntilLive,
  run,
};
