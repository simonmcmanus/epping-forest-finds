// The display name of a signed-in Community account. Two separate records, both keyed by the canonical account
// key (`accountOf`, so merged logins share one name):
//   `accountname/<account>`    = { name, at }  the name the person chose; written only by POST /api/auth/name.
//   `accountdefault/<account>` = { name, at }  the name the sign-in provider gave; written only at sign-in (and by
//                                              the backfill in /api/auth/me when it is missing).
// They are never one shared record, so neither write is a read-modify-write that could lose the other. The name to
// show is the chosen one, else the provider's, else the name in the session. Names are personal data: they are
// served only to their owner (/api/auth/me) and on the admin leaderboard.
const { mapLimit } = require("./map-limit");

const USERNAME_MAX = 40;
const nameKey = (account) => `accountname/${account}`;
const defaultKey = (account) => `accountdefault/${account}`;

const USERNAME_ERRORS = {
  tooLong: `Use ${USERNAME_MAX} characters or fewer.`,
  at: "Names can't contain @, so email addresses stay private.",
  chars: "That name has characters we can't show.",
  unreadable: "We couldn't read that name. Try again.",
};

// Control, format (zero-width space, word joiner, byte order mark and bidi-override characters among them) and line
// or paragraph separators. The zero-width non-joiner and joiner (U+200C, U+200D) are format characters too but are
// allowed: Persian and Indic spellings need the first and emoji sequences the second.
const UNSHOWABLE = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
// What is left of a name once the joiners, which show nothing alone, are taken out.
const hasContent = (text) => text.replace(/[\u200C\u200D]/g, "").trim() !== "";
// "@" and its fullwidth and small forms, so an email address cannot be written around the rule.
const AT_SIGN = /[@\uFF20\uFE6B]/;

// True for a text holding any form of "@": the same email-privacy rule for typed names and the provider's.
const hasAtSign = (text) => AT_SIGN.test(text);

const countCharacters = (text) => [...text].length;
const cutCharacters = (text, max) => [...text].slice(0, max).join("");

// A name the person typed: { ok: true, name } (name "" means "clear my chosen name") or { ok: false, error }.
// Only null clears; a missing or non-text value is a malformed request, not a request to clear.
function cleanUsername(raw) {
  if (raw === null) return { ok: true, name: "" };
  if (typeof raw !== "string") return { ok: false, error: USERNAME_ERRORS.unreadable };
  const trimmed = raw.normalize("NFC").trim();
  if (hasAtSign(trimmed)) return { ok: false, error: USERNAME_ERRORS.at };
  if (UNSHOWABLE.test(trimmed) || (trimmed && !hasContent(trimmed))) return { ok: false, error: USERNAME_ERRORS.chars };
  const name = trimmed.replace(/\s+/g, " ");
  if (countCharacters(name) > USERNAME_MAX) return { ok: false, error: USERNAME_ERRORS.tooLong };
  return { ok: true, name };
}

// The provider's own name, made safe to keep: unlike a typed name it is trimmed down rather than refused, so
// the default can always be saved back unchanged as a chosen name.
function tidyProviderName(raw) {
  const tidy = raw.normalize("NFC").replace(/\s+/g, " ").replace(new RegExp(UNSHOWABLE, "gu"), "").replace(/\s+/g, " ").trim();
  // The content check is on the cut name: forty joiners followed by text would otherwise be kept as an invisible
  // default that `cleanUsername` refuses.
  const cut = cutCharacters(tidy, USERNAME_MAX).trim();
  return hasContent(cut) ? cut : "";
}

// A view of the store whose reads throw on a storage error. The real adapter's `get` turns one into "nothing there",
// which on the name paths would pick the wrong account (an alias read that fails looks like "not merged") or look like
// a missing default (and be overwritten). Only those paths read through it; a store without `getStrict` (a test
// double) is used as it is.
const strictReads = (store) => (store.getStrict ? { ...store, get: (key) => store.getStrict(key) } : store);

const storedName = (record) => (record && typeof record.name === "string" && record.name.trim() ? record.name : "");

// The three fields /api/auth/me and /api/auth/name return: what to show, the provider's default, and whether the
// person chose a name.
function describeNames(session, { chosen = "", given = "" } = {}) {
  return { name: chosen || given || session.name, defaultName: given || session.name, custom: Boolean(chosen) };
}

// Throws when the store cannot be read; callers decide how to fall back.
async function readAccountNames(store, account) {
  const [chosen, given] = await Promise.all([store.get(nameKey(account)), store.get(defaultKey(account))]);
  return { chosen: storedName(chosen), given: storedName(given) };
}

const readProviderName = async (store, account) => storedName(await store.get(defaultKey(account)));
const saveChosenName = (store, account, name) => store.put(nameKey(account), { name, at: Date.now() });
const clearChosenName = (store, account) => store.delete(nameKey(account));
const saveProviderName = (store, account, name) => store.put(defaultKey(account), { name, at: Date.now() });

// Names for the leaderboard rows: Map account -> { chosen, given }. A read that fails is an absent name, so the
// board falls through to its next source and is never failed by a name.
async function loadNamesFor(store, accounts) {
  const safeGet = async (key) => { try { return storedName(await store.get(key)); } catch { return ""; } };
  const found = new Map();
  await mapLimit(accounts, 25, async (account) => {
    found.set(account, { chosen: await safeGet(nameKey(account)), given: await safeGet(defaultKey(account)) });
  });
  return found;
}

module.exports = {
  USERNAME_MAX,
  USERNAME_ERRORS,
  nameKey,
  defaultKey,
  strictReads,
  cleanUsername,
  hasAtSign,
  tidyProviderName,
  describeNames,
  readAccountNames,
  readProviderName,
  saveChosenName,
  clearChosenName,
  saveProviderName,
  loadNamesFor,
};
