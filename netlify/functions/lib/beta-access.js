// Beta access: an admin makes a short code, one signed-in person redeems it, and that account then has every
// gated feature. Kept in the community store:
//   beta-code/<code> = { note, greeting?, createdAt, claimedBy?, claimedAt?, erasedAt? }
//                                                  (erasedAt: account deletion removed the tester's name)
//   beta-claim/<code> = { account, at, spent? }   (who holds the code; created once, re-pointed only by a merge,
//                                                  which marks it spent: nothing is ever granted from it again)
//   beta-revoked/<code> = { at }   (its own record, so a claim writing the code record can never erase a revoke)
//   beta-user/<account key> = { code, at }   (its existence is the access)
//   beta-name/<account key> = { name, at }   (the leaderboard name a tester chose; removed with their account data)
//   accounts/beta-try-<hash>-<hour>-<n>-<day>, ips/beta-try-… = { at }   (one hourly try; see takeTry)
// Codes revoked before beta-revoked existed carry revokedAt on the code record; that still counts as revoked.
// Beta membership is what shows Community (features.js).
// The deployed store is eventually consistent: a new key is readable at once, an update to an existing key can take
// up to 60 seconds. So a claim is its own new key, never something read back from the updated code record.
const crypto = require("crypto");
const { putIfNew, readStrict, readLatest } = require("./community-store");
const { claimSlot } = require("./report-rate-limit");

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no i, l, o, 0, 1: easy to read aloud
// New codes are ten characters; five-character codes already handed out stay valid.
const CODE_LENGTH = 10;
const CODE_RE = /^(?:[abcdefghjkmnpqrstuvwxyz2-9]{5}){1,2}$/;
const CODE_PREFIX = "beta-code/";
const USER_PREFIX = "beta-user/";
const REVOKED_PREFIX = "beta-revoked/";
const CLAIM_PREFIX = "beta-claim/";
const NOTE_MAX = 80;
const GREETING_MAX = 30;
// Letters and marks of any script, spaces, apostrophes (' ’), hyphens (- ‐ ‑) and full stops, with at least one
// letter; a full stop directly before two or more letters reads as a web address. beta.html and js/beta-notices.js
// repeat this rule.
const GREETING_RE = /^[\p{L}\p{M} '’.\-\u2010\u2011]+$/u;
const WEB_ADDRESS_RE = /\.\p{L}\p{M}*\p{L}/u;
// Characters that draw nothing (Hangul fillers, the grapheme joiner, variation selectors) pass as letters or marks:
// they could make a blank name, or hide a web address from the rule above.
const INVISIBLE_RE = /\p{Default_Ignorable_Code_Point}/u;
// What the admin's private note becomes when the person it names has their account data deleted.
const ERASED_NOTE = "Deleted account";
// The holder of a code whose account was deleted. Not an account key (those are hex), so nothing is ever granted to it.
const DELETED_HOLDER = "deleted";

// The name an invite greets its tester by: tidied, "" when blank, or null when it is not a plain name. The note is
// private to the admin, so this is the only text about a tester that may reach them.
function cleanGreeting(value) {
  if (value == null) return "";
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (!name) return "";
  return [...name].length <= GREETING_MAX && GREETING_RE.test(name) && /\p{L}/u.test(name) && !WEB_ADDRESS_RE.test(name) && !INVISIBLE_RE.test(name) ? name : null;
}

// Lowercase input is accepted; anything that is not a valid code comes back as null.
function normalizeCode(value) {
  const code = String(value == null ? "" : value).trim().toLowerCase();
  return CODE_RE.test(code) ? code : null;
}

function generateCode() {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

// How many unrecognised codes each account and each address may send in one clock hour. There is no site-wide cap.
const TRY_LIMITS = { account: 10, ip: 30 };

// Reserves a try for this account and address before the code is looked up. Each try is its own create-only key: the
// create is atomic and a new key is readable at once, so the cap holds for requests sent together. Resolves a function
// that gives the try back (for anything but an unrecognised code), or null when either has none left this hour.
// Throws when the store cannot be written. The keys end in the day, so the daily counter tidy-up removes them.
async function takeTry(store, { account, ip }, now = Date.now()) {
  const taken = [];
  const giveBack = () => Promise.all(taken.map((key) => store.delete(key).catch(() => {})));
  const take = async (prefix, value, limit) => {
    const key = await claimSlot(store, { prefix, name: "beta-try", value, limit, now });
    if (key) taken.push(key);
    return Boolean(key);
  };
  try {
    if ((await take("accounts", account, TRY_LIMITS.account)) && (!ip || (await take("ips", ip, TRY_LIMITS.ip)))) return giveBack;
  } catch (error) {
    await giveBack();
    throw error;
  }
  await giveBack();
  return null;
}

// When was this code revoked (ms), or 0 if it was not. Reads the revoke record, then the old in-record field.
async function revokedAtOf(store, code, record, read = readStrict) {
  const revoked = await read(store, `${REVOKED_PREFIX}${code}`);
  if (revoked) return Number(revoked.at) || 1;
  return (record && record.revokedAt) || 0;
}

// The claim on the code, as written: { account, spent? }, account null if unclaimed. The claim record decides; codes
// claimed before it existed only have claimedBy.
async function claimOf(store, code, record, read = readStrict) {
  const claim = await read(store, `${CLAIM_PREFIX}${code}`);
  return claim || { account: (record && record.claimedBy) || null };
}

// The account that holds the code now, or null. A claimant that has since been merged is followed to the surviving
// account, so a merge the claim does not show yet (a slow read, or a dropped code) still resolves.
async function holderOf(store, code, record, options) {
  // A claim that reads as missing may only be a remembered miss, so it is asked for again from the latest.
  const claimant = (await claimOf(store, code, record)).account || (await claimOf(store, code, record, readLatest)).account;
  if (!claimant) return null;
  const { canonicalAccount } = require("./community-account");
  return canonicalAccount(store, claimant, options);
}

const WITHDRAWN = { ok: false, status: 410, error: "That beta link has been withdrawn." };

// A note saying who the code is for is required: a blank one returns null and nothing is written.
async function createCode(store, note, greeting) {
  const text = String(note || "").trim().slice(0, NOTE_MAX).trim();
  if (!text) return null;
  const name = cleanGreeting(greeting);
  const record = { note: text, ...(name ? { greeting: name } : {}), createdAt: Date.now() };
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = generateCode();
    if (await store.getStrict(`${CODE_PREFIX}${code}`)) continue;
    await store.put(`${CODE_PREFIX}${code}`, record);
    return { code, ...record, status: "open" };
  }
  throw new Error("Could not find a free beta code");
}

// Newest first. Never carries an account value.
async function listCodes(store) {
  const out = [];
  for (const key of await store.list(CODE_PREFIX)) {
    // The local store flattens "/" in keys, so read the code from the end of the key.
    const code = normalizeCode(String(key).slice(CODE_PREFIX.length));
    const record = code && (await store.getStrict(`${CODE_PREFIX}${code}`));
    if (!record) continue;
    const revokedAt = await revokedAtOf(store, code, record);
    const claim = await store.getStrict(`${CLAIM_PREFIX}${code}`);
    const claimedAt = (claim && claim.at) || record.claimedAt;
    const item = { code, note: record.note || "", createdAt: record.createdAt || 0,
      status: revokedAt ? "revoked" : claim || record.claimedBy ? "claimed" : "open" };
    if (record.greeting) item.greeting = record.greeting;
    if (claimedAt) item.claimedAt = claimedAt;
    if (revokedAt) item.revokedAt = revokedAt;
    out.push(item);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

// Keeps the record and withdraws the code. The revoke is its own record, which a claim never writes, so it cannot be
// lost to a claim in flight. Whoever had claimed it loses access.
async function revokeCode(store, value) {
  const code = normalizeCode(value);
  const first = code && (await store.getStrict(`${CODE_PREFIX}${code}`));
  if (!first) return { ok: false, status: 404 };
  if (!(await store.getStrict(`${REVOKED_PREFIX}${code}`))) await store.put(`${REVOKED_PREFIX}${code}`, { at: Date.now() });
  // Read the claimant after the revoke is in place: a claim that lands later sees the revoke and backs out.
  const holder = await holderOf(store, code, first);
  if (holder) {
    // Only the grant for this code: the account may since have redeemed another code, which stays valid.
    const grant = await store.getStrict(`${USER_PREFIX}${holder}`);
    if (grant && grant.code === code) await store.delete(`${USER_PREFIX}${holder}`);
  }
  return { ok: true };
}

const INVALID = "That beta link isn't valid.";

// The first account to redeem a code claims it, by creating beta-claim/<code>. The create is atomic, so of two
// accounts racing exactly one gets it. Only a successful answer carries the greeting.
async function redeem(store, session, value) {
  const code = normalizeCode(value);
  if (!code) return { ok: false, status: 400, error: INVALID };
  const { accountOf } = require("./community-account");
  const account = await accountOf(store, session, { strict: true });
  const record = await store.getStrict(`${CODE_PREFIX}${code}`);
  if (!record) return { ok: false, status: 404, error: INVALID };
  if (await revokedAtOf(store, code, record)) return WITHDRAWN;
  const used = { ok: false, status: 409, error: "That beta link has already been used." };
  // A used code is used for everyone, including the account that claimed it; access is left as it is.
  // Anyone who already holds a valid grant (through this code or another) is told so (member: true), so the page
  // can send them on. Grants and writes nothing. The revoke check above stays first, so a revoked code is never member.
  // A grant may be retried only by the recorded key itself, and never from a claim a merge has re-pointed.
  const canRetry = (held) => held.account === account && !held.spent;
  const held = await claimOf(store, code, record);
  if (held.account) {
    // Throws when it cannot be read, so a member is asked to try again rather than told the link is used.
    if (await holdsGrant(store, account, { strict: true })) return { ...used, member: true };
    // The claimant whose grant never finished writing (a store error after the claim) retries the same link. A code a
    // merge dropped must stay used.
    return canRetry(held) ? grant(store, account, code, record) : used;
  }
  const claim = { account, at: Date.now() };
  if (!(await putIfNew(store, `${CLAIM_PREFIX}${code}`, claim))) {
    // Both keys were read as missing above, so they are re-read from the latest.
    if (await revokedAtOf(store, code, record, readLatest)) return WITHDRAWN;
    // Lost the race, unless the claim is this account's own (a second tap, or a write retried by the store client).
    return canRetry(await claimOf(store, code, record, readLatest)) ? grant(store, account, code, record) : used;
  }
  // For the admin list and leaderboard names. Access never depends on reading this back.
  await store.put(`${CODE_PREFIX}${code}`, { ...record, claimedBy: account, claimedAt: claim.at });
  if (await revokedAtOf(store, code, record, readLatest)) return WITHDRAWN;
  return grant(store, account, code, record);
}

// Writes the grant, then checks for a revoke that landed meanwhile and takes the access back.
async function grant(store, account, code, record) {
  await store.put(`${USER_PREFIX}${account}`, { code, at: Date.now() });
  const after = await store.getStrict(`${CODE_PREFIX}${code}`);
  if (!after || (await revokedAtOf(store, code, after, readLatest))) {
    await store.delete(`${USER_PREFIX}${account}`);
    return WITHDRAWN;
  }
  return { ok: true, ...(record.greeting ? { greeting: record.greeting } : {}) };
}

// Does this account hold a live grant? Throws when the store cannot be read.
async function holdsGrant(store, account, options) {
  const member = await store.getStrict(`${USER_PREFIX}${account}`);
  if (!member) return false;
  // The code is the authority: a revoked code, or one held by someone else, ends access even if clean-up never ran.
  const record = await store.getStrict(`${CODE_PREFIX}${member.code}`);
  return Boolean(record && (await holderOf(store, member.code, record, options)) === account && !(await revokedAtOf(store, member.code, record)));
}

// Does this signed-in account have beta access? A store that cannot be read never grants. With `{ strict: true }` it
// throws instead, for callers (features.js) that must tell "not a member" from "cannot tell".
async function betaMember(store, session, { strict = false } = {}) {
  if (!session || !session.sub) return false;
  try {
    const { accountOf } = require("./community-account");
    return await holdsGrant(store, await accountOf(store, session, { strict }), { strict });
  } catch (error) {
    if (strict) throw error;
    return false;
  }
}

const testerNameKey = (account) => `beta-name/${account}`;

// A merge takes the chosen name to the surviving account, whose own name wins. Safe to repeat.
async function moveTesterName(store, from, into) {
  if (!from || from === into) return;
  const chosen = await readLatest(store, testerNameKey(from));
  if (!chosen) return;
  if (!(await readLatest(store, testerNameKey(into)))) await store.put(testerNameKey(into), chosen);
  await store.delete(testerNameKey(from));
}

// Removes these accounts' chosen names, and takes the tester's name off every code held by one of these accounts, revoked and merge-dropped codes included: the
// greeting goes and the private note, which names the same person, is replaced. The claim and the grant are left as
// they are, so a used code stays used. Reads are strict and it is safe to repeat. Returns how many codes it changed.
// With `release` (the person deleted their account) the code also forgets who held it: the claim is re-pointed to
// nobody and marked spent, so the code stays used and no account hash is left on it.
async function eraseBetaNames(store, accounts, { release = false } = {}) {
  for (const account of accounts) await store.delete(testerNameKey(account));
  let erased = 0;
  for (const key of await store.list(CODE_PREFIX)) {
    const code = normalizeCode(String(key).slice(CODE_PREFIX.length));
    const record = code && (await store.getStrict(`${CODE_PREFIX}${code}`));
    if (!record || (record.erasedAt && !record.greeting && !release)) continue;
    const claim = await claimOf(store, code, record);
    // A release that stopped part-way has re-pointed the claim to nobody and left the account on the code.
    const halfReleased = release && claim.account === DELETED_HOLDER && accounts.has(record.claimedBy);
    if (!accounts.has(claim.account) && !halfReleased) continue;
    const { greeting, ...rest } = record;
    const next = { ...rest, note: ERASED_NOTE, erasedAt: Date.now() };
    // Each step leaves the record findable by a retry: the claim is re-pointed before the claimant is dropped.
    await store.put(`${CODE_PREFIX}${code}`, next);
    if (release) {
      await store.put(`${CLAIM_PREFIX}${code}`, { account: DELETED_HOLDER, at: claim.at || record.claimedAt || Date.now(), spent: true });
      const { claimedBy, ...unclaimed } = next;
      await store.put(`${CODE_PREFIX}${code}`, unclaimed);
    }
    erased += 1;
  }
  return erased;
}

// account key -> the note on the beta code that account claimed, for the admin leaderboard. Revoked codes still
// name their claimant. A claim by a since-merged sign-in is followed to the account it became. When one account
// holds several codes the oldest claim wins, then the lower code, so the name never depends on listing order.
async function loadBetaNotes(store) {
  const { canonicalAccount } = require("./community-account");
  const claims = [];
  for (const key of await store.list(CODE_PREFIX)) {
    const code = normalizeCode(String(key).slice(CODE_PREFIX.length));
    const record = code && (await store.get(`${CODE_PREFIX}${code}`));
    // An erased note names nobody: the account, if it returns, shows as its Community ID.
    if (!record || record.erasedAt || !String(record.note || "").trim()) continue;
    const claim = await store.get(`${CLAIM_PREFIX}${code}`);
    const claimant = claim ? claim.account : record.claimedBy;
    if (!claimant) continue;
    const at = Number((claim && claim.at) || record.claimedAt) || 0;
    claims.push({ code, at, note: String(record.note).trim(), account: await canonicalAccount(store, claimant) });
  }
  claims.sort((x, y) => x.at - y.at || (x.code < y.code ? -1 : x.code > y.code ? 1 : 0));
  const notes = new Map();
  for (const c of claims) if (!notes.has(c.account)) notes.set(c.account, c.note);
  return notes;
}

module.exports = { takeTry, cleanGreeting, eraseBetaNames, loadBetaNotes, ALPHABET, CODE_RE, normalizeCode, generateCode, createCode, listCodes, revokeCode, redeem, betaMember, holdsGrant, holderOf, revokedAtOf, testerNameKey, moveTesterName };
