// Abuse protection for the public report endpoint (report-missing-data.js). Every report that reaches
// GitHub can create an issue with the server's token, and the device id and request id come from the
// caller, so nothing the caller sends can be trusted to identify them. Three hourly caps are kept in
// one small store document: per client IP (set by Netlify, not by the caller), per device id, and a
// global one that bounds the whole site however many addresses and ids an attacker invents.
// The document resets each hour and holds at most a couple of entries per accepted report, so it
// stays small. Counts are read-modify-write and not atomic, so a burst can overshoot a little; the
// caps are a brake, not an exact meter. If the store cannot be reached the check fails closed (the caller
// answers 503 and the app's outbox sends the report again), because letting reports through unmetered would
// leave the GitHub token open to abuse. Usage tracking, which holds no such token, opts out with `failOpen`.
const { createHash, createHmac } = require("crypto");
const { mapLimit } = require("./map-limit");
const { putIfNew } = require("./community-store");

const DEFAULT_LIMITS = { perIp: 20, perDevice: 10, global: 300 };
const HOUR_MS = 60 * 60 * 1000;
const KEY = "report-rate";
const UNAVAILABLE_RETRY_SECONDS = 30;
// The community-report endpoint (tree checks and new trees) is much chattier than issue creation, so it
// has its own document and larger caps. Per IP is well above per device because mobile networks put
// many customers behind one address, and a volunteer group on one Wi-Fi shares one too; the site-wide
// cap is sized for a busy launch weekend rather than a quiet alpha.
const COMMUNITY_LIMITS = { perIp: 300, perDevice: 120, global: 10000 };

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function configuredLimits(env = process.env) {
  return {
    perIp: positiveInt(env.REPORT_LIMIT_PER_IP, DEFAULT_LIMITS.perIp),
    perDevice: positiveInt(env.REPORT_LIMIT_PER_DEVICE, DEFAULT_LIMITS.perDevice),
    global: positiveInt(env.REPORT_LIMIT_GLOBAL, DEFAULT_LIMITS.global),
  };
}

function configuredCommunityLimits(env = process.env) {
  return {
    perIp: positiveInt(env.COMMUNITY_LIMIT_PER_IP, COMMUNITY_LIMITS.perIp),
    perDevice: positiveInt(env.COMMUNITY_LIMIT_PER_DEVICE, COMMUNITY_LIMITS.perDevice),
    global: positiveInt(env.COMMUNITY_LIMIT_GLOBAL, COMMUNITY_LIMITS.global),
  };
}

// Daily caps on accepted community reports (community-report.js). A device id is free to mint, so the same
// day is also counted per linked account (its devices share one allowance, as one account is one voice) and
// per client IP (well above per device: a Wi-Fi or mobile network shares one address).
const COMMUNITY_DAILY_LIMITS = { perDevice: 200, perAccount: 200, perIp: 1000 };

function configuredCommunityDailyLimits(env = process.env) {
  return {
    perDevice: positiveInt(env.COMMUNITY_DAILY_LIMIT_PER_DEVICE, COMMUNITY_DAILY_LIMITS.perDevice),
    perAccount: positiveInt(env.COMMUNITY_DAILY_LIMIT_PER_ACCOUNT, COMMUNITY_DAILY_LIMITS.perAccount),
    perIp: positiveInt(env.COMMUNITY_DAILY_LIMIT_PER_IP, COMMUNITY_DAILY_LIMITS.perIp),
  };
}

function clientIp(event) {
  const headers = Object.fromEntries(Object.entries((event && event.headers) || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return String(headers["x-nf-client-connection-ip"] || String(headers["x-forwarded-for"] || "").split(",")[0] || "").trim();
}

const hashed = (value) => createHash("sha256").update(String(value)).digest("hex").slice(0, 16);

// Daily-cap keys must not be reversible to an IP or account id, so they are an HMAC under a server secret
// (the hourly limiter's keys are untouched). The same fallback style as the reporter ref.
const dailySecret = () => process.env.COMMUNITY_REF_SECRET || process.env.AUTH_SECRET || "forest-finds";
const dailyKeyHash = (value, secret = dailySecret()) => createHmac("sha256", secret).update(String(value)).digest("hex").slice(0, 24);

// Takes one of `limit` slots for this value in this clock hour and resolves its key, or null when none is left. Each
// slot is its own create-only key: the create is atomic and a new key is readable at once, so the cap holds for
// requests sent together. The key ends in the day, so pruneDailyCaps removes it. `prefix` is "ips" or "accounts",
// `name` keeps one user's slots apart from another's, and `skip` holds keys already known to be taken.
const slotPrefix = (prefix, name, value, now) => `${prefix}/${name}-${dailyKeyHash(value)}-${new Date(now).toISOString().slice(11, 13)}-`;
async function claimSlot(store, { prefix, name, value, limit, now = Date.now(), skip }) {
  const start = slotPrefix(prefix, name, value, now);
  const day = new Date(now).toISOString().slice(0, 10);
  for (let n = 0; n < limit; n += 1) {
    const key = `${start}${n}-${day}`;
    if (skip && skip.has(n)) continue;
    if (await putIfNew(store, key, { at: now })) return key;
  }
  return null;
}

// The slot numbers already listed as taken, so a full hour is refused after one listing. Only a shortcut: a listing
// that is behind just means more creates are tried.
async function takenSlots(store, { prefix, name, value, now = Date.now() }) {
  const keys = await store.list(slotPrefix(prefix, name, value, now));
  return new Set(keys.map((key) => Number((/-(\d+)-\d{4}-\d{2}-\d{2}$/.exec(key) || [])[1])));
}

// Deletes ips/ and accounts/ daily counters whose trailing -YYYY-MM-DD day is older than yesterday (UTC).
// Best effort: at most PRUNE_MAX_PER_RUN deletions per run (the next hourly run takes the rest; keys older than
// yesterday are only ever deleted), PRUNE_CONCURRENCY at a time, and a failed delete is skipped, never thrown.
const PRUNE_MAX_PER_RUN = 2000;
const PRUNE_CONCURRENCY = 8;
async function pruneDailyCaps(store, now = Date.now()) {
  const oldest = new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const stale = [];
  for (const prefix of ["ips/", "accounts/"]) {
    for (const key of await store.list(prefix)) {
      const m = /-(\d{4}-\d{2}-\d{2})$/.exec(key);
      if (m && m[1] < oldest) stale.push(key);
    }
  }
  const results = await mapLimit(stale.slice(0, PRUNE_MAX_PER_RUN), PRUNE_CONCURRENCY, async (key) => {
    try { await store.delete(key); return 1; } catch { return 0; }
  });
  return results.reduce((a, b) => a + b, 0);
}

// Resolves { ok: true } and counts the report, or { ok: false, retryAfter } (seconds) when a cap is hit, or
// { ok: false, unavailable: true, retryAfter } when the store cannot be reached (unless `failOpen`).
async function checkRateLimit(store, { ip = "", deviceId = "", account = "", now = Date.now(), limits = configuredLimits(), key = KEY, failOpen = false } = {}) {
  try {
    const hour = Math.floor(now / HOUR_MS);
    let doc = await store.get(key);
    if (!doc || doc.hour !== hour || typeof doc.counts !== "object" || !doc.counts) doc = { hour, counts: {} };
    const scopes = [["g", limits.global]];
    if (ip) scopes.push([`i:${hashed(ip)}`, limits.perIp]);
    if (deviceId) scopes.push([`d:${deviceId}`, limits.perDevice]);
    // A signed-in account's linked devices share one allowance, so linking more devices adds no capacity.
    if (account) scopes.push([`a:${account}`, limits.perDevice]);
    if (scopes.some(([key, max]) => (doc.counts[key] || 0) >= max)) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil(((hour + 1) * HOUR_MS - now) / 1000)) };
    }
    for (const [key] of scopes) doc.counts[key] = (doc.counts[key] || 0) + 1;
    await store.put(key, doc);
    return { ok: true };
  } catch {
    if (failOpen) return { ok: true, skipped: true };
    return { ok: false, unavailable: true, retryAfter: UNAVAILABLE_RETRY_SECONDS };
  }
}

module.exports = { claimSlot, takenSlots, dailyKeyHash, pruneDailyCaps, configuredCommunityDailyLimits, COMMUNITY_DAILY_LIMITS, checkRateLimit, configuredLimits, configuredCommunityLimits, clientIp, DEFAULT_LIMITS, COMMUNITY_LIMITS };
