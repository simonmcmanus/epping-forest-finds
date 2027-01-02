// Community verification (see spec/spec-community.md): people confirm or question a tree, and the
// result is an annotation on top of the City of London data -- never an edit to it.
// A report shows for its author at once (local, optimistic); everyone else sees it after the daily
// server update (/api/community/overlay). Reports travel through the offline outbox (js/outbox.js).
const COMMUNITY_DEVICE_KEY = "ff-community-device-v1";
const COMMUNITY_LOCAL_KEY = "ff-community-local-v1";
// Not under `ff-community-`: the sweep of a deleted id's records must not take it.
const COMMUNITY_SPARE_DEVICE_KEY = "ff-spare-device-v1";
const COMMUNITY_SCORE_KEY = "ff-community-score-v1";
const COMMUNITY_LOG_KEY = "ff-community-log-v1";
const COMMUNITY_ADVENTURE_PAID_KEY = "ff-community-adventure-paid-v1";
const COMMUNITY_COINS_PAID_KEY = "ff-community-stars-paid-v1";
const COMMUNITY_OLDER_PAID_KEY = "ff-community-older-paid-v1";
const COMMUNITY_REPORT_URL = "/api/community/report";
const COMMUNITY_OVERLAY_URL = "/api/community/overlay";
const COMMUNITY_ACCOUNT_KEY = "ff-community-account-v1";
const COMMUNITY_LINKED_KEY = "ff-community-linked-v1";
const COMMUNITY_ACCOUNT_DEVICES_KEY = "ff-community-account-devices-v1";
const COMMUNITY_OVERLAY_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

// Line icons in the same style as the main nav (24px grid, 2px round stroke, currentColor).
const COMMUNITY_ICONS = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2-2.3 3.4"/><path d="M12 17h.01"/>',
  swap: '<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>',
  cross: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  recentre: '<circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.2"/><path d="M12 1.5v3.6M12 18.9v3.6M1.5 12h3.6M18.9 12h3.6"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  upload: '<path d="M17.5 18a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.4 9.04 4.5 4.5 0 0 0 7 18"/><path d="M12 12v7m0-7-2.5 2.5M12 12l2.5 2.5"/>',
  sprout: '<path d="M12 21v-9"/><path d="M12 12C12 8 9 6 4 6c0 4 3 6 8 6Z"/><path d="M12 14c0-3 2.5-5 8-5 0 3.5-3 5-8 5Z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  pinOff: '<path d="M10 20s-5-4.6-5-8.5a5 5 0 0 1 10 0C15 15.4 10 20 10 20Z"/><circle cx="10" cy="11.5" r="1.6"/><circle cx="19" cy="19" r="2" stroke-dasharray="2 2"/>',
  arrowUp: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  leaf: '<path d="M5 19C5 10 10 5 20 4c0 10-5 15-14 15Z"/><path d="M5 19c2-5 5-8 9-10"/>',
  tree: '<path d="M12 21v-6"/><path d="M12 15a5.5 5.5 0 0 0 4-9.3A5 5 0 0 0 7.5 5 5 5 0 0 0 8 15Z"/>',
};

function communityIcon(name, className = "community-icon") {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${COMMUNITY_ICONS[name] || ""}</svg>`;
}

function communityWarningIcon(className = "community-icon") {
  return `<img class="${className} community-warning-icon" src="data/icons/community/warning-v1.png" width="28" height="28" alt="" aria-hidden="true">`;
}

// Shared reward vocabulary: the rank's level coin (a picture per rank, js/points-currency.js) and a gold "+N" points
// chip, the only gold on the check UI so that gold always means reward. `size` is its CSS size in pixels.
function communityLevelCoinHtml(rank, className = "community-level-coin", size = 72) {
  return pointsCurrencyFaceHtml("front", className, size, rank && rank.coin);
}

// The one points mark: a coin, decorative (aria-hidden), always beside the word "points" or a labelled "+N" chip.
function communityPointsCoinHtml() {
  return pointsCurrencyIconHtml("community-points-coin", 14);
}

// The coin with a one-time glint over it (css/inspector.css, "coin motion"): where the app wants the eye on the reward,
// the "+N" chip of a tree worth finding. A still coin under reduced motion.
function communityPointsCoinShimmerHtml() {
  return `<span class="community-points-coin-shimmer">${communityPointsCoinHtml()}${pointsCurrencyShimmerHtml("community-points-coin-glint", 14)}</span>`;
}

function communityPointsChipHtml(points, { upTo = false } = {}) {
  const n = Math.max(0, Math.floor(Number(points) || 0));
  return pointsCurrencyEarnHtml(n, { upTo, className: `community-points-chip${n ? "" : " is-zero"}`, coinHtml: communityPointsCoinHtml() });
}

// Replaces each earn amount ("2 coins", "up to 2 coins", "two coins") in an already-escaped sentence with the shared earn component ([coin] +2).
function communityCoinPointsHtml(escaped) {
  const words = { one: 1, two: 2, three: 3 };
  return String(escaped).replace(new RegExp(`(up to )?(\\d+|one|two|three) (?:${POINTS_CURRENCY.plural}|${POINTS_CURRENCY.singular})\\b`, "g"), (m, upTo, count) => communityEarnInlineHtml(words[count] || Number(count), { upTo: Boolean(upTo) }));
}

// An earn amount inside a sentence: the shared [coin] +N component at the sentence's own size.
// The sentence around it already carries the verb ("earn", "Worth", "You'll get"), so the accessible name is just the amount;
// `prefix: true` is for an amount standing alone in a list row, where the name keeps "earn".
function communityEarnInlineHtml(n, { upTo = false, prefix = false } = {}) {
  return pointsCurrencyEarnHtml(n, { upTo, prefix, className: "community-points-inline", coinHtml: communityPointsCoinHtml() });
}

// `needsPosition` reports use the reporter's own GPS as the corrected / new spot.
const COMMUNITY_TREE_CHOICES = [
  { status: "VERIFIED", label: "Verify", hint: "The tree and tag match", icon: "check" },
  { status: "VERIFIED_OFFSET", label: "Pin a bit off", hint: "Tree is here, within 30m (logs your position)", icon: "pinOff", needsPosition: true },
  { status: "NO_TAG_LIKELY_SAME", label: "No tag", hint: "Looks right", icon: "tag" },
  { status: "NO_TAG_UNSURE", label: "No tag", hint: "Looks wrong", icon: "help" },
  { status: "DIFFERENT_TREE", label: "Different tree", hint: "Not the one shown", icon: "swap" },
  { status: "NOT_HERE", label: "No tree", hint: "Nothing here", icon: "cross" },
];
// The "map is wrong" correction is its own visible action in the card (communityCorrectionHtml), not one of
// the choices folded under "Something not right?". It needs the reporter's own accurate position.
const COMMUNITY_MOVED_CHOICE = { status: "MOVED", label: "I'm standing next to this tree (log my position)", hint: "Use this if the map has it in the wrong place", icon: "locate", needsPosition: true };
const COMMUNITY_STATUS_TEXT = {
  VERIFIED: "Verified here",
  VERIFIED_OFFSET: "Verified here, pin a bit off",
  NO_TAG_LIKELY_SAME: "No tag found (looks right)",
  NO_TAG_UNSURE: "No tag found (doubtful)",
  DIFFERENT_TREE: "A different tree is here",
  NOT_HERE: "No tree found here",
  MOVED: "Listed spot looks wrong",
  MOVED_CONFIRMED: "I can see it at the reported spot",
  NEW_TREE: "Added from your location",
  FEEDBACK: "Feedback sent",
  OPEN_CONFIRMED: "Confirmed still right",
  CLOSED: "Reported closed",
  RENAMED: "Reported renamed",
  DETAILS_CHANGED: "Reported wrong details",
  WRONG_CATEGORY: "Reported wrong type",
  NEW_PLACE: "Reported a missing place",
};
const COMMUNITY_STATUS_ICON = {
  VERIFIED: "check",
  VERIFIED_OFFSET: "pinOff",
  NO_TAG_LIKELY_SAME: "tag",
  NO_TAG_UNSURE: "help",
  DIFFERENT_TREE: "swap",
  NOT_HERE: "cross",
  MOVED: "locate",
  MOVED_CONFIRMED: "check",
  NEW_TREE: "plus",
  FEEDBACK: "edit",
  OPEN_CONFIRMED: "check",
  CLOSED: "cross",
  RENAMED: "tag",
  DETAILS_CHANGED: "edit",
  WRONG_CATEGORY: "swap",
  NEW_PLACE: "plus",
};

// A verify: the tree is there, whether or not its pin is a little off.
function communityIsVerifyStatus(status) {
  return status === "VERIFIED" || status === "VERIFIED_OFFSET";
}

const COMMUNITY_RANKS = [
  { min: 0, name: "Seedling", coin: "seedling" },
  { min: 25, name: "Sapling", coin: "sapling" },
  { min: 60, name: "Woodward", coin: "woodward" },
  { min: 120, name: "Warden", coin: "warden" },
  { min: 250, name: "Verderer", coin: "verderer" },
  { min: 500, name: "Conservator", coin: "conservator" },
  { min: 1000, name: "Master of the Forest", coin: "master-of-the-forest" },
];
// The rank targets before they were raised (mirrors KEPT_RANK_MINS in netlify/functions/lib/community-points.js).
// Only used for a score this device stored before then: the server decides the kept rank for every newer one.
const COMMUNITY_KEPT_RANK_MINS = [0, 5, 20, 50, 100, 250, 500];

// The index of the rank a walker holds: by their coins, or the higher one kept from before the targets were raised.
function communityRankIndex(points, keptRank = 0) {
  let index = Math.min(COMMUNITY_RANKS.length - 1, Math.max(0, Math.floor(Number(keptRank) || 0)));
  COMMUNITY_RANKS.forEach((rank, i) => { if (points >= rank.min && i > index) index = i; });
  return index;
}
const COMMUNITY_OUTCOME_TEXT = {
  waiting: "Waiting to send",
  pending: "Awaiting a second opinion",
  confirmed: "Confirmed by others",
  review: "Being reviewed",
  sent: "Sent for review",
  checked: "Checked",
  validated: "Confirmed by the City of London",
  fixed: "Fixed",
  far: "Too far to count",
  failed: "Couldn't send",
  checking: "Waiting to be checked",
  counted: "Counted, no coins",
};
const COMMUNITY_OUTCOME_ICON = { waiting: "upload", pending: "clock", confirmed: "check", review: "alert", sent: "check", checked: "check", validated: "shield", fixed: "check", far: "alert", failed: "alert", checking: "clock", counted: "check" };

// Places (pubs, cafes, shops...): confirmations are a quiet check-in; any change is filed as a
// GitHub issue for a person to review -- never applied automatically.
const COMMUNITY_ISSUE_URL = "/.netlify/functions/report-missing-data";
const COMMUNITY_PLACE_CHOICES = [
  { status: "OPEN_CONFIRMED", label: "Confirm", hint: "Still here and correct", icon: "check" },
  { status: "CLOSED", label: "Closed", hint: "No longer open", icon: "cross", notePlaceholder: "Anything we should know? (optional)" },
  { status: "MOVED", label: "Moved", hint: "Different location", icon: "locate", notePlaceholder: "Where is it now? (optional)" },
  { status: "RENAMED", label: "Name changed", hint: "It has a new name", icon: "tag", noteRequired: true, notePlaceholder: "What is it called now?" },
  { status: "DETAILS_CHANGED", label: "Wrong details", hint: "Hours, phone, website…", icon: "edit", noteRequired: true, notePlaceholder: "What should it say? (hours, website, phone…)" },
  { status: "WRONG_CATEGORY", label: "Wrong type", hint: "Different kind of place", icon: "swap", notePlaceholder: "What type of place is it? (optional)" },
];

let communityOverlay = { generatedAt: 0, entries: {} };

function communityRandomId(length = 24) {
  const bytes = new Uint8Array(length);
  (window.crypto || crypto).getRandomValues(bytes);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

// Where this browser cannot keep an id (private window, blocked storage) a fresh one on every call would
// split one session across many identities, so the first one is kept for the life of the page.
let communityVolatileDeviceId = null;

// The id this browser made for itself the first time. Reports made before anyone signs in belong to it.
function communityPrimaryDeviceId() {
  try {
    const existing = localStorage.getItem(COMMUNITY_DEVICE_KEY);
    if (existing) return existing;
  } catch {}
  if (communityVolatileDeviceId) return communityVolatileDeviceId;
  const id = communityRandomId();
  let kept = false;
  try {
    localStorage.setItem(COMMUNITY_DEVICE_KEY, id);
    kept = localStorage.getItem(COMMUNITY_DEVICE_KEY) === id;
  } catch {}
  if (!kept) communityVolatileDeviceId = id;
  return id;
}

// One browser can be used by more than one person. Each signed-in account gets the device id it linked on
// this browser ({account hash: device id}); an account that finds the browser's own id already linked to
// someone else is given a new one (see communityRefreshAccountOnce), so two accounts never share a device
// id, a local history or a score.
// Mappings that could not be saved (blocked or full storage) are kept for the life of the page, and the account
// card says that this browser will not remember them.
let communityAccountDevicesMemory = {};
let communityAccountDevicesUnsaved = false;

function communityAccountDevices() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(COMMUNITY_ACCOUNT_DEVICES_KEY)) || {}; } catch {}
  return { ...saved, ...communityAccountDevicesMemory };
}

function communitySaveAccountDevice(account, deviceId) {
  const devices = communityAccountDevices();
  devices[account] = deviceId;
  let kept = false;
  try {
    localStorage.setItem(COMMUNITY_ACCOUNT_DEVICES_KEY, JSON.stringify(devices));
    kept = (JSON.parse(localStorage.getItem(COMMUNITY_ACCOUNT_DEVICES_KEY)) || {})[account] === deviceId;
  } catch {}
  if (!kept) {
    communityAccountDevicesMemory[account] = deviceId;
    communityAccountDevicesUnsaved = true;
  }
  communityMarksInvalidate();
}

// The id this browser uses when no account has its own: the first one it made, or the spare it took when a deletion
// left that one to another account (communityForgetDevices).
// Held in the page only when it could not be stored: a stored spare that another tab removes (a restored code) is gone.
let communitySpareDeviceMemory = "";

function communityBrowserDeviceId() {
  try {
    const spare = localStorage.getItem(COMMUNITY_SPARE_DEVICE_KEY);
    if (spare) return spare;
  } catch {}
  return communitySpareDeviceMemory || communityPrimaryDeviceId();
}

// The id reports and score requests use right now: the signed-in account's own device id on this browser,
// otherwise the browser's own.
function communityDeviceId() {
  const primary = communityBrowserDeviceId();
  const account = communityReadAccount();
  if (account && account.signedIn && account.account) {
    const own = communityAccountDevices()[account.account];
    if (own) return own;
  }
  return primary;
}

// --- Feature gate: Community is shown only to beta members (signed-in accounts that redeemed a beta link) ---
// The answer is kept on the device so the app works offline; until the first answer arrives it is off.
const COMMUNITY_FEATURES_KEY = "ff-features-v1";
let communityFeaturesMemory;

// Answers saved before the empty list stopped meaning "everyone" carry `at` but no `v: 2`; they are treated as
// never answered, so Community stays off until the server answers again. (Entries without `at` are seeds.)
function communityFeatureEntry(entry) {
  if (!entry || (entry.at && entry.v !== 2)) return null;
  return entry;
}

function communityFeatureCache() {
  if (communityFeaturesMemory !== undefined) return communityFeatureEntry(communityFeaturesMemory);
  try { return communityFeatureEntry(JSON.parse(localStorage.getItem(COMMUNITY_FEATURES_KEY))); } catch { return null; }
}

function communityEnabled() {
  const cache = communityFeatureCache();
  return Boolean(cache && cache.community);
}

function communityFeaturesKnown() {
  return Boolean(communityFeatureCache());
}

let communityFeaturesInflight = null;
let communityFeaturesJoined = false;

// One feature request. True when it needs no retry (answered, or offline so the cached answer stands).
async function communityFetchFeatures() {
  try {
    if (!navigator.onLine) return true;
    const response = await fetch("/api/features", { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!response.ok) return false;
    const data = await response.json();
    // The server could not check membership: a sure answer already on the device stands, at its own age.
    const kept = communityFeatureCache();
    if (data && data.unsure && kept && !kept.unsure) return true;
    communityFeaturesMemory = { community: Boolean(data && data.community), at: Date.now(), v: 2 };
    // With no sure answer to keep, the "no" keeps Community off but is not one to tell the person.
    if (data && data.unsure) communityFeaturesMemory.unsure = true;
    try { localStorage.setItem(COMMUNITY_FEATURES_KEY, JSON.stringify(communityFeaturesMemory)); } catch {}
    if (typeof applyFeatureGates === "function") applyFeatureGates();
    if (typeof widgetStateChanged === "function") widgetStateChanged();
    communitySyncOpenDetailCheck();
    communityRefreshStatusSlots();
    // A first location fix may have arrived while the feature response was in flight. Re-run
    // the location invitation now that the gate is known instead of relying on a timing-sensitive
    // retry from the location pipeline.
    if (typeof adventureMaybeShow === "function") window.setTimeout(adventureMaybeShow, 0);
    return true;
  } catch { return false; }
}

// A caller that joins a request already in flight asked for a fresh answer, so if that request fails it gets
// one follow-up request instead of the stale failure. A request nobody joined does not retry by itself.
function communityRefreshFeatures() {
  if (communityFeaturesInflight) {
    communityFeaturesJoined = true;
    return communityFeaturesInflight;
  }
  communityFeaturesJoined = false;
  communityFeaturesInflight = (async () => {
    if (!(await communityFetchFeatures()) && communityFeaturesJoined) await communityFetchFeatures();
    return communityEnabled();
  })().finally(() => { communityFeaturesInflight = null; });
  return communityFeaturesInflight;
}

// A first visit with no stored answer keeps asking until it gets one: a slow or dropped first request (it times out after
// 6 s) must not leave the Walks tab on "Finding walks…" for good. Retries back off, and the browser coming back online asks at once.
let communityFeaturesRetryTimer = 0;
let communityFeaturesRetryCount = 0;
let communityFeaturesOnlineListening = false;
let communityFeaturesExhausted = false;
// True when a first visit's feature answer is not coming soon: the retries ran out, or the device is offline. A link that waits
// for the answer (js/router.js) stops waiting then.
function communityFeaturesGivenUp() {
  if (communityFeaturesKnown()) return false;
  return communityFeaturesExhausted || (typeof navigator !== "undefined" && navigator.onLine === false);
}
function communityEnsureFeatures() {
  window.clearTimeout(communityFeaturesRetryTimer);
  communityFeaturesRetryTimer = 0;
  if (typeof window !== "undefined" && !communityFeaturesOnlineListening && typeof window.addEventListener === "function") {
    communityFeaturesOnlineListening = true;
    window.addEventListener("online", () => { if (!communityFeaturesKnown()) communityEnsureFeatures(); });
  }
  return communityRefreshFeatures().then((enabled) => {
    if (communityFeaturesKnown()) { communityFeaturesExhausted = false; return enabled; }
    if (communityFeaturesRetryCount >= 6) {
      communityFeaturesExhausted = true;
      // The router was told to wait for this answer: tell it the wait is over.
      if (typeof applyFeatureGates === "function") applyFeatureGates();
      return enabled;
    }
    communityFeaturesRetryCount += 1;
    communityFeaturesRetryTimer = window.setTimeout(communityEnsureFeatures, Math.min(2000 * communityFeaturesRetryCount, 15000));
    return enabled;
  });
}

// Per-device storage: the primary device keeps the original keys, any other device id its own.
function communityScoped(key) {
  const id = communityDeviceId();
  return id === communityPrimaryDeviceId() ? key : `${key}:${id}`;
}

// False when the id only lives in this page (nothing was saved), so it is lost when the tab closes.
function communityDeviceIdIsDurable() {
  communityPrimaryDeviceId();
  return communityVolatileDeviceId === null;
}

function communityTreeTarget(tree) {
  const id = tree.recordNumber ?? tree.id;
  return id == null ? null : `tree:${id}`;
}

// Everything communityMapMarks() reads, and so everything that can change the Community screen's marks:
// the local report log (this device's scoped key), the device scope that picks that key (the browser's own
// id, the signed-in account and its account-to-device map, all in storage and in memory), and the register's
// trees and the loaded places (a mark with no position of its own takes it from them, and they arrive late). The version below
// is bumped by every in-tab writer of the first two (communityWriteLocal, communityRestore,
// communityRefreshAccountOnce, communitySaveAccountDevice; a page-only device id never changes which key is read) and by the "storage" event
// for another tab's writes; the lookup in js/renderer.js also compares the trees and places arrays and lengths. A new
// writer of any of these must call communityMarksInvalidate().
let communityMarksVersion = 0;
function communityMarksInvalidate() {
  communityMarksVersion += 1;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    const key = event && event.key;
    // key is null when another tab cleared storage.
    if (key != null && !String(key).startsWith(COMMUNITY_LOCAL_KEY) && !String(key).startsWith("ff-visit-log")
      && key !== COMMUNITY_DEVICE_KEY && key !== COMMUNITY_SPARE_DEVICE_KEY && key !== COMMUNITY_ACCOUNT_KEY && key !== COMMUNITY_ACCOUNT_DEVICES_KEY) return;
    communityMarksInvalidate();
    if (typeof communityMarksChanged === "function") communityMarksChanged();
  });
}

function communityReadLocal() {
  try { return JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_LOCAL_KEY))) || {}; } catch { return {}; }
}

function communityWriteLocal(map) {
  try { localStorage.setItem(communityScoped(COMMUNITY_LOCAL_KEY), JSON.stringify(map)); } catch {}
  communityMarksInvalidate();
  // A report written or removed changes which trees are still worth checking.
  communityHighValueChanged();
  if (typeof treeAlertsRefresh === "function") treeAlertsRefresh();
  if (typeof widgetStateChanged === "function") widgetStateChanged();
}

// Always numbers, whatever was stored: the score comes from the network.
function communityReadScore() {
  try {
    const raw = JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_SCORE_KEY)));
    if (!raw || typeof raw !== "object") return null;
    const points = Number(raw.points) || 0;
    // Stored before the targets were raised (no `keptRank` at all): its coins keep the rank they had reached.
    const keptRank = "keptRank" in raw ? Number(raw.keptRank) || 0
      : COMMUNITY_KEPT_RANK_MINS.reduce((index, min, i) => (points >= min ? i : index), 0);
    return { points, verified: Number(raw.verified) || 0, confirmed: Number(raw.confirmed) || 0, generatedAt: Number(raw.generatedAt) || 0, ...(keptRank ? { keptRank } : {}) };
  } catch { return null; }
}

// Points the user has earned on this device that the server's score does not include yet. Only what
// is certain at the moment of reporting is counted (a verify, a new tree); corrections and second
// opinions pay out only when others agree, so they wait for the server. A report stops counting
// once a score computed after it arrives, unless it is still in the outbox, because that score cannot
// have seen it. "After it" is after it was made or, for a report that waited offline, after it was sent
// (`sentAt`, stamped when the outbox delivers it): a snapshot rebuilt while it was still waiting cannot
// include it. Reports made from too far away or refused never count.
// Mirrors POINTS in netlify/functions/lib/community-points.js (a unit test keeps them equal).
const COMMUNITY_POINTS = {
  verify: 1, adventure: 10, verifyConfirmed: 1, firstCheck: 1, newTree: 1, newTreeSecondFinder: 3,
  correction: 2, register: 10, fix: 1, placeConfirmed: 3, movedConfirm: 10,
};

function communityPendingScore(local, generatedAt = 0, waitingIds = new Set(), overlay = communityOverlay) {
  const pending = { points: 0, verified: 0 };
  for (const [key, entry] of Object.entries(local || {})) {
    if (!entry || entry.counted || entry.far || entry.failed || entry.kind === "place" || entry.kind === "feedback") continue;
    // Once the server has accepted the report it gave its own time for it (`serverTs`): that, never the phone's clock,
    // says whether a snapshot already includes it. Until then (unsent, or an older record) the phone's times are used.
    const madeAt = Number(entry.serverTs) > 0 ? Number(entry.serverTs) : Math.max(Number(entry.ts) || 0, Number(entry.sentAt) || 0);
    if (!(madeAt > generatedAt || waitingIds.has(entry.id))) continue;
    if (communityIsVerifyStatus(entry.status)) {
      // Only the server knows whether an adventure check was an eligible report (+10) or a plain verify (+1),
      // so the provisional figure counts the verify point and never overstates.
      pending.points += COMMUNITY_POINTS.verify;
      // Another person had already verified the tree when this report was made (see communitySubmitReport),
      // so the server pays the confirmation point as well. Reports saved before this field existed count one.
      if (entry.others) pending.points += COMMUNITY_POINTS.verifyConfirmed;
      // Not the first-check coin: the overlay can be an hour old and two walkers can both see a tree unchecked, so
      // only the server knows who was first. The running total rises when it answers; it never has to fall.
      pending.verified += 1;
    } else if (entry.status === "NEW_TREE") {
      pending.points += COMMUNITY_POINTS.newTree;
    } else if (entry.status === "MOVED_CONFIRMED") {
      // Made at the reported spot (a far one was skipped above) while the tree was shown as moved with places still
      // paid. It stops counting if a newer overlay no longer shows the move, and a refused report is `failed`.
      // Also not once the overlay shows the paid places taken: a stale cache may have offered coins that are gone.
      if (communityMovedConfirmPays(entry, communityKeyTarget(key), overlay)) pending.points += COMMUNITY_POINTS.movedConfirm;
    }
  }
  return pending;
}

// --- Badges and streaks: derived on the device from the score and the local log, nothing stored ---
// Thresholds are the only configuration (documented in docs/community-points.md).
const COMMUNITY_BADGES = [
  { id: "first-check", art: true, name: "First check", icon: "check", metric: "verified", goal: 1, how: "Verify a tree from within 10m.", test: (m) => m.verified >= 1 },
  { id: "ten-checks", art: true, name: "Ten checks", icon: "shield", metric: "verified", goal: 10, how: "Verify ten trees.", test: (m) => m.verified >= 10 },
  { id: "fifty-checks", art: true, name: "Fifty checks", icon: "shield", metric: "verified", goal: 50, how: "Verify fifty trees.", test: (m) => m.verified >= 50 },
  { id: "second-opinion", art: true, name: "Second opinion", icon: "swap", metric: "confirmed", goal: 1, how: "Have a check of yours confirmed by someone else.", test: (m) => m.confirmed >= 1 },
  { id: "tree-finder", art: true, name: "Tree finder", icon: "plus", metric: "treesAdded", goal: 1, how: "Add a tree that is missing from the map.", test: (m) => m.treesAdded >= 1 },
  { id: "place-spotter", art: true, name: "Place spotter", icon: "locate", metric: "placesReported", goal: 1, how: "Report a change to a place, or a missing one.", test: (m) => m.placesReported >= 1 },
  { id: "week-streak", art: true, name: "Week streak", icon: "clock", metric: "bestStreak", goal: 7, how: "Check or report something seven days in a row.", test: (m) => m.bestStreak >= 7 },
];

function communityLocalDay(ts) {
  const d = new Date(ts);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

// Days in a row (local time) with at least one report on this device. The streak is still alive
// when the last report was yesterday, so it only breaks after a full day with nothing.
function communityStreaks(local, now = Date.now()) {
  const days = [...new Set(Object.values(local || {}).filter((e) => e && Number(e.ts) > 0 && !e.counted && e.kind !== "feedback").map((e) => communityLocalDay(e.ts)))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i += 1) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  const today = communityLocalDay(now);
  let current = 0;
  if (days.length && days[days.length - 1] >= today - 1) {
    current = 1;
    for (let i = days.length - 1; i > 0 && days[i - 1] === days[i] - 1; i -= 1) current += 1;
  }
  return { current, best };
}

// Calendar weeks (Monday to Sunday, device local time) in which this device made at least one report, by the same
// rule as the streaks (feedback and counted-only entries do not count). A gentle running total: it never falls.
function communityWeeksWalked(local) {
  // Day 0 (1 Jan 1970) was a Thursday, so shifting by three puts every Monday at the start of a week.
  const weeks = new Set(Object.values(local || {}).filter((e) => e && Number(e.ts) > 0 && !e.counted && e.kind !== "feedback").map((e) => Math.floor((communityLocalDay(e.ts) + 3) / 7)));
  return weeks.size;
}

function communityWeeksWalkedText(weeks) {
  const n = Math.max(0, Math.floor(Number(weeks) || 0));
  return n >= 1 ? `You've walked ${n} ${n === 1 ? "week" : "weeks"} in the Forest` : "";
}

// "Since you were last here" (Community hero): how many trees the shared overlay shows checked since this walker's previous
// visit to the Community screen, when they come back after at least a day. The overlay keeps only each tree's newest report
// time (`t`), so this counts trees with a new check, not every check. The walker's own checks are left out where this
// device's log has one made after that visit. Pure: no storage, no clock.
const COMMUNITY_LAST_VISIT_KEY = "ff-community-last-visit-v1";
const COMMUNITY_SINCE_MIN_AWAY_MS = 24 * 60 * 60 * 1000;

function communityTreesCheckedSince(previousVisit, now, entries, local) {
  const previous = Number(previousVisit);
  if (!(previous > 0) || !(now - previous >= COMMUNITY_SINCE_MIN_AWAY_MS)) return 0;
  let count = 0;
  for (const [target, entry] of Object.entries(entries || {})) {
    if (!entry || target.startsWith("new:") || !(Number(entry.t) > previous)) continue;
    const own = (local && local[target]) || (local && local[COMMUNITY_MOVED_CONFIRM_PREFIX + target]);
    if (own && Number(own.ts) > previous) continue;
    count += 1;
  }
  return count;
}

function communitySinceLastVisitText(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return n >= 1 ? `Since you were last here: ${n} ${n === 1 ? "tree" : "trees"} checked in the Forest.` : "";
}

// The previous visit is read once per account per app session, so the line stays while the screen is open and after it
// is opened again; noting the visit then moves the stored time on for the next session.
const communityPreviousVisits = new Map();
function communityPreviousVisit() {
  const scope = communityScoped(COMMUNITY_LAST_VISIT_KEY);
  if (!communityPreviousVisits.has(scope)) {
    let stored = 0;
    try { stored = Number(localStorage.getItem(scope)) || 0; } catch {}
    communityPreviousVisits.set(scope, stored);
  }
  return communityPreviousVisits.get(scope);
}

let communityVisitNotedScope = null;
function communityNoteVisit() {
  communityPreviousVisit();
  communityVisitNotedScope = communityScoped(COMMUNITY_LAST_VISIT_KEY);
  try { localStorage.setItem(communityVisitNotedScope, String(Date.now())); } catch {}
}

// The account changed (sign-in, sign-out, a switch) while the Community screen is open: the new account's visit counts
// from now too, so its line does not repeat next session. Run by every paint of the screen.
function communityNoteVisitIfScopeChanged() {
  if (communityVisitNotedScope !== null && communityScoped(COMMUNITY_LAST_VISIT_KEY) !== communityVisitNotedScope) communityNoteVisit();
}

// Brings only the hero's "since" line up to date (an overlay refresh): chips, an open badge detail and the
// log are not rewritten, so nothing a walker is using moves.
function communityPatchSinceLine() {
  const el = communityHeroEl("since");
  if (!el || !(state.selected && state.selected.type === "community")) return;
  // While the hero is still its loading skeleton (or whose account this is is not settled) the line waits for the real paint.
  const hero = el.closest("#communityContributions");
  const settling = !hero || hero.classList.contains("is-loading") || communityServerDataIsPending() || communityAccountSwitching;
  const text = settling ? "" : communitySinceLastVisitLine(communityReadLocal());
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !text;
}

function communitySinceLastVisitLine(local) {
  if (!communityEnabled() || !(communityOverlay.generatedAt > 0)) return "";
  return communitySinceLastVisitText(communityTreesCheckedSince(communityPreviousVisit(), Date.now(), communityOverlay.entries, local));
}

function communityBadges(score, local, now = Date.now()) {
  const entries = Object.values(local || {}).filter(Boolean);
  const streaks = communityStreaks(local, now);
  const metrics = {
    verified: Number(score && score.verified) || 0,
    confirmed: Number(score && score.confirmed) || 0,
    treesAdded: entries.filter((e) => e.status === "NEW_TREE" && !e.far && !e.failed).length,
    placesReported: entries.filter((e) => e.kind === "place" && e.status !== "OPEN_CONFIRMED" && !e.failed).length,
    bestStreak: streaks.best,
  };
  return { earned: COMMUNITY_BADGES.filter((b) => b.test(metrics)), locked: COMMUNITY_BADGES.filter((b) => !b.test(metrics)), streak: streaks.current, metrics };
}

// The last seven days (oldest first, today last), each marked when this device made a report that day.
function communityWeekDays(local, now = Date.now()) {
  const reported = new Set(Object.values(local || {}).filter((e) => e && Number(e.ts) > 0 && !e.counted && e.kind !== "feedback").map((e) => communityLocalDay(e.ts)));
  const today = communityLocalDay(now);
  return Array.from({ length: 7 }, (_, i) => {
    const day = today - 6 + i;
    return { day, done: reported.has(day), today: day === today, label: new Date(now - (6 - i) * 86400000).toLocaleDateString("en-GB", { weekday: "short" }) };
  });
}

// Streaks are built and tested but switched off for now. Badges show only as small earned icons in the hero.
const COMMUNITY_GAMIFICATION_ON = false;

// The badge artwork: transparent PNGs in data/icons/badges/<badge id>-<size>.png (the coin pictures' convention, see
// js/points-currency.js). A badge without `art` keeps its line icon.
const COMMUNITY_BADGE_ART = { folder: "data/icons/badges", sizes: [96, 192, 384] };

// The artwork file for a badge at the smallest stored size that is at least `px` pixels wide (the largest when none is).
function communityBadgeArtSrc(badge, px) {
  const sizes = COMMUNITY_BADGE_ART.sizes;
  const size = sizes.find((s) => s >= px) || sizes[sizes.length - 1];
  return `${COMMUNITY_BADGE_ART.folder}/${badge.id}-${size}.png`;
}

// One badge as a decorative picture (its name is carried by the words or button around it), shown `size` CSS pixels
// wide on a file with room for a sharp screen. A badge with no artwork gets its line icon instead.
function communityBadgeImageHtml(badge, size = 40, className = "") {
  if (!badge || !badge.art) return badge ? communityIcon(badge.icon) : "";
  const px = Math.max(1, Math.round(Number(size) || 40));
  const cls = className ? ` class="${className}"` : "";
  return `<img${cls} src="${communityBadgeArtSrc(badge, px * 2)}" alt="" aria-hidden="true" width="${px}" height="${px}" decoding="async" draggable="false" data-badge-art="${badge.id}">`;
}

// A picture that cannot load (not cached yet and offline, or blocked) is swapped for the badge's own line icon, so a badge
// is never blank. The chip gets its ringed look back; a card or close look shows the icon in the ringed circle.
function communityBadgeArtFailed(img) {
  const id = img && img.dataset && img.dataset.badgeArt;
  const badge = id && (COMMUNITY_BADGES.find((b) => b.id === id) || (typeof collectionBadge === "function" ? collectionBadge(id) : null));
  if (!badge) return;
  const chip = img.closest(".community-badge-chip");
  if (chip) { chip.classList.remove("has-art"); img.replaceWith(...communityBadgeIconNodes(badge)); return; }
  const wrap = img.closest(".community-badge-art") || img;
  const ring = document.createElement("span");
  ring.className = "badge-moment-badge";
  ring.innerHTML = communityIcon(badge.icon, "community-icon badge-moment-icon");
  wrap.replaceWith(ring);
}

function communityBadgeIconNodes(badge) {
  const holder = document.createElement("span");
  holder.innerHTML = communityIcon(badge.icon);
  return [...holder.childNodes];
}

// Image errors do not bubble, so one capturing listener watches every badge picture, whenever it is drawn.
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (img && img.tagName === "IMG" && img.dataset && img.dataset.badgeArt) communityBadgeArtFailed(img);
  }, true);
}

// The artwork with a one-off glint across it, for moments of delight only (the new-badge card and the close look):
// the picture stays still and a light band, clipped to the picture's own shape, sweeps over it (css/onboarding.css).
function communityBadgeSheenHtml(badge, size = 80, className = "") {
  if (!badge || !badge.art) return badge ? communityIcon(badge.icon) : "";
  const px = Math.max(1, Math.round(Number(size) || 80));
  const src = communityBadgeArtSrc(badge, px * 2);
  // A url() inside a custom property resolves against the stylesheet that uses it (css/), not the page, so the mask is
  // given as a full address.
  let maskSrc = src;
  try { if (typeof document !== "undefined" && document.baseURI) maskSrc = new URL(src, document.baseURI).href; } catch {}
  return `<div class="community-badge-art community-badge-art--sheen" style="--badge-mask:url('${maskSrc}')">${communityBadgeImageHtml(badge, px, className)}</div>`;
}

// Earned badges as picture-only chips beside the rank name; nothing at all when none are earned. Each opens the close look.
function communityBadgeChipsHtml(score, local) {
  // The seven check and streak badges, then the plaque collections earned (js/collections.js), in their own order.
  const collected = typeof collectionsEarned === "function" && typeof collectionBadge === "function" ? collectionsEarned().map((id) => collectionBadge(id)).filter(Boolean) : [];
  const earned = [...communityBadges(score, local).earned, ...collected];
  if (!earned.length) return "";
  return `<span class="community-badge-chips" role="group" aria-label="Badges earned">${earned.map((b) => `<button type="button" class="community-badge-chip${b.art ? " has-art" : ""}" data-action="community-badge" data-badge="${b.id}" aria-haspopup="dialog" aria-label="${escapeHtml(b.name)}" title="${escapeHtml(b.name)}">${communityBadgeImageHtml(b, 40)}</button>`).join("")}</span>`;
}

// Progress towards a badge as { have, goal }, capped at the goal.
function communityBadgeProgress(badge, metrics) {
  return { have: Math.min(badge.goal, Number(metrics && metrics[badge.metric]) || 0), goal: badge.goal };
}

function communityBadgeDetailHtml(badge, metrics) {
  // A plaque collection has no count to reach: it is only ever shown once earned.
  if (!badge.metric) return `<strong>${escapeHtml(badge.name)} · earned</strong><span>${escapeHtml(badge.how)}</span>`;
  const { have, goal } = communityBadgeProgress(badge, metrics);
  const earned = have >= goal;
  return `<strong>${escapeHtml(badge.name)}${earned ? " · earned" : ""}</strong><span>${escapeHtml(badge.how)}${earned ? "" : ` You're at ${have} of ${goal}.`}</span>`;
}

const COMMUNITY_BADGE_LOOK_ID = "badgeLookOverlay";

// Tapping an earned badge opens the close look: a modal card with the artwork large, the name and how it is earned.
// It reuses the onboarding overlay and card (as the new-badge moment does): labelled, focus held inside, Escape, the
// backdrop, the cross and Close all dismiss it, and focus goes back to the badge. It takes one history entry while open
// (same URL), so the device Back closes it and leaves the screen where it was; every other way of closing steps that entry back.
function communityOpenBadgeLook(button) {
  const badge = COMMUNITY_BADGES.find((b) => b.id === button.dataset.badge) || (typeof collectionBadge === "function" ? collectionBadge(button.dataset.badge) : null);
  if (!badge || document.getElementById(COMMUNITY_BADGE_LOOK_ID)) return;
  const local = communityReadLocal();
  const score = communityDisplayScore(communityReadScore(), local, new Set());
  const { overlay, card, close: cross } = uiModalCard({ id: COMMUNITY_BADGE_LOOK_ID, overlayClass: "badge-look-overlay", cardClass: "badge-look-card", labelledBy: "badgeLookTitle", describedBy: "badgeLookHow", closeLabel: "Close badge" });
  const art = uiEl("div", "badge-look-art");
  art.innerHTML = communityBadgeSheenHtml(badge, 320, "badge-look-image");
  const text = uiEl("p", "badge-look-text");
  text.innerHTML = communityBadgeDetailHtml(badge, communityBadges(score, local).metrics);
  text.firstElementChild.id = "badgeLookTitle";
  text.lastElementChild.id = "badgeLookHow";
  const close = uiEl("button", "button badge-look-close", { type: "button" });
  close.textContent = "Close";
  card.append(cross, art, text, close);
  overlay.append(card);
  // Escape, the backdrop, the Tab loop and focus kept inside (js/ui.js). dismiss() is declared below.
  const modal = uiModalBehaviour(overlay, { dismiss: () => dismiss(), home: () => close, stops: () => [cross, close], wrapStray: true });
  // The rest of the page is out of reach (for a screen reader and the keyboard) while the look is open.
  const madeInert = [];
  for (const el of document.body.children) {
    if (el === overlay || el.inert || /^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) continue;
    el.inert = true;
    madeInert.push(el);
  }
  // This open's own token marks its history entry. Only an entry carrying this exact token keeps the look open, so a stale
  // entry (reached by Forward, or kept across a reload) can never hold it up; a stale mark is dropped before pushing.
  const token = `look-${Date.now()}-${(communityOpenBadgeLook.opened = (communityOpenBadgeLook.opened || 0) + 1)}`;
  const mine = () => Boolean(history.state) && history.state.badgeLook === token;
  let pushed = false;
  try {
    if (history.state && history.state.badgeLook) { const { badgeLook, ...rest } = history.state; history.replaceState(rest, "", location.href); }
    history.pushState({ ...(history.state || {}), badgeLook: token }, "", location.href);
    pushed = true;
  } catch {}
  let open = true;
  let closing = false;
  // Nodes added to the page while the look is open (a toast, another overlay) are put out of reach too.
  let watcher = null;
  try {
    watcher = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || node === overlay || node.inert || /^(SCRIPT|STYLE|LINK)$/.test(node.tagName)) continue;
        node.inert = true;
        madeInert.push(node);
      }
    });
    watcher.observe(document.body, { childList: true });
  } catch { watcher = null; }
  function teardown() {
    if (!open) return;
    open = false;
    closing = true;
    if (watcher) watcher.disconnect();
    window.removeEventListener("popstate", onPop);
    modal.close();
    for (const el of madeInert) el.inert = false;
    // The chips may have been redrawn while it was open: go back to the same badge, wherever it is now.
    // If the row was rebuilt without it, the first remaining badge, else the rank line, so focus never falls to the page.
    let back = document.contains(button) ? button : document.querySelector(`[data-action="community-badge"][data-badge="${badge.id}"]`) || document.querySelector(".community-hero-badges .community-badge-chip");
    if (!back) {
      back = communityHeroEl("rank");
      if (back) back.setAttribute("tabindex", "-1");
    }
    if (back) back.focus();
    // A new-badge card that was waiting behind this one is found now.
    if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
  }
  // Back (or any traversal off this open's own entry) closes it; the route underneath is the same URL, so nothing else moves.
  function onPop() { if (!mine()) teardown(); }
  // Runs once however it is asked (a double tap, Escape then the cross, key repeat): one step back at most, so the walker's
  // own previous screen is never reached.
  function dismiss() {
    if (closing) return;
    closing = true;
    if (pushed && mine()) {
      history.back();
      // Where no popstate follows, it still closes.
      setTimeout(teardown, 600);
    } else teardown();
  }
  window.addEventListener("popstate", onPop);
  cross.addEventListener("click", dismiss);
  close.addEventListener("click", dismiss);
  // A pointer press on either button or the backdrop closes it: a double tap there must not reach the screen underneath.
  overlay.addEventListener("click", (event) => { if (event.target === overlay || event.target.closest("button")) uiSwallowSecondTap(event); });
  modal.open();
  close.focus();
}

function communityDisplayScore(score, local, waitingIds) {
  const base = score || { points: 0, verified: 0, confirmed: 0, generatedAt: 0 };
  const pending = communityPendingScore(local, base.generatedAt || 0, waitingIds);
  return { ...base, points: base.points + pending.points, verified: base.verified + pending.verified, pendingPoints: pending.points };
}

// The nav's points total and Community tab face (js/points-hud.js, loaded after this file) follow the score and
// the account. Called wherever either changes, so they never trail the screens that show the same facts.
function communityPointsHudSync() {
  if (typeof pointsHudSync === "function") pointsHudSync();
  if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
}

// Builds, saves locally (optimistic) and queues one report. Resolves the stored local record.
// `sourceEl` is the button that was pressed: when the report earns points, the "+N" chip flies from it to the
// nav's points total (js/points-hud.js). The celebration is fire-and-forget and never holds this up.
async function communitySubmitReport({ kind = "tree", target, status, targetLat, targetLon, newLat, newLon, note, tagNumber, accuracy, photo, adventure = false, sourceEl = null }) {
  await communityWhenDeviceDecided(); // never stamp or file a report under an undecided device id
  const pointsBefore = typeof pointsHudBegin === "function" ? pointsHudBegin() : null;
  const real = typeof hasRealLocation === "function" && hasRealLocation();
  // The iPhone lock screen card may already have sent this check without an answer: the same id, so it counts once.
  const sentFromCard = kind === "tree" && target && typeof nearbyLockUseReportId === "function" ? nearbyLockUseReportId(target, communityDeviceId(), status) : "";
  // A confirmation at a moved tree's reported spot is judged on where the walker truly is (the same fix whose
  // accuracy is sent), not on the You marker, which is still gliding toward it.
  // A pin-off report's position and reported spot must be one fix (the server checks), so it too takes the raw one.
  const here = real ? (kind === "tree" && (status === "MOVED_CONFIRMED" || status === "VERIFIED_OFFSET") ? communityFixLatLon() : state.userLocation) : null;
  // The server pays the adventure reward only within COMMUNITY_NEAR_METRES of the listed position (a pin-off check
  // may be made from further), so only such a check carries the flag and promises the reward.
  adventure = adventure && Boolean(here) && distanceMetres(here.latitude, here.longitude, Number(targetLat), Number(targetLon)) <= COMMUNITY_NEAR_METRES;
  const id = sentFromCard || communityRandomId();
  if (typeof trackFeature === "function") trackFeature("report", status === "NEW_TREE" ? "missing-from-nearby" : `${kind}-check`);
  const payload = {
    id,
    deviceId: communityDeviceId(),
    kind,
    target,
    status,
    targetLat,
    targetLon,
    lat: here ? Number(here.latitude.toFixed(6)) : undefined,
    lon: here ? Number(here.longitude.toFixed(6)) : undefined,
    newLat,
    newLon,
    note,
    tagNumber,
    accuracy,
    ...(adventure ? { adventure: true } : {}),
    ...(photo ? { photo } : {}),
  };
  const local = communityReadLocal();
  const movedConfirm = kind === "tree" && status === "MOVED_CONFIRMED" && Boolean(target);
  const key = movedConfirm ? communityMovedConfirmKey(target) : target || (tagNumber ? communityNewTreeKey(local, tagNumber) : `new:${payload.lat},${payload.lon}`);
  // A confirmation at a moved tree's reported spot is marked where the walker stood (the reported spot), not at the
  // listed position the payload carries as its target.
  const markAtFix = kind === "tree" && status === "MOVED_CONFIRMED" && payload.lat !== undefined;
  const markLat = markAtFix ? payload.lat : Number.isFinite(Number(targetLat)) ? Number(targetLat) : payload.lat;
  const markLon = markAtFix ? payload.lon : Number.isFinite(Number(targetLon)) ? Number(targetLon) : payload.lon;
  // Made from too far away (or with no position), it is still saved, but it will not score.
  // A MOVED correction is made from the true spot, so it is checked against the spot it claims, not the
  // listed one (server: isNear in community-consensus.js): it counts with an accurate fix.
  const far = kind === "tree" && (status === "MOVED_CONFIRMED"
    ? communityMovedVerifyState(communityMovedFixMetres(communityOverlay.entries && communityOverlay.entries[target], payload.lat, payload.lon), accuracy).state !== "near"
    : status === "MOVED"
    ? !(Number.isFinite(Number(accuracy)) && Number(accuracy) <= COMMUNITY_MAX_ACCURACY_METRES && payload.lat !== undefined && payload.lon !== undefined
        && Number.isFinite(Number(newLat)) && Number.isFinite(Number(newLon))
        && distanceMetres(payload.lat, payload.lon, Number(newLat), Number(newLon)) <= COMMUNITY_MOVED_REACH_METRES)
    : status !== "VERIFIED_OFFSET" && Number.isFinite(Number(targetLat)) && Number.isFinite(Number(targetLon)) && communityRange(Number(targetLat), Number(targetLon)).state !== "near");
  // A verify of a tree the shared overlay already shows as verified by someone else, or as disputed (someone confirmed it), pays the confirmation point
  // straight away on the server (a different person's near verify exists), so remember that for the optimistic
  // score. Not for a repeat report on a tree this device already reported (it earns nothing more).
  const priorEntry = communityOverlay.entries && communityOverlay.entries[target || key];
  const others = kind === "tree" && communityIsVerifyStatus(status) && !far && !local[key] && communityOverlay.generatedAt > 0
    && (communityIsConflicted(target) || (Boolean(priorEntry) && (priorEntry.s === "verified" || priorEntry.s === "confirmed")));
  // A confirmation at a reported spot whose paid places are taken is saved but promises no coins.
  const unpaid = kind === "tree" && status === "MOVED_CONFIRMED" && !communityMovedPaysCoins(priorEntry);
  const replaced = local[key];
  local[key] = { id, status, ts: Date.now(), lat: markLat, lon: markLon, ...(unpaid ? { unpaid: true } : {}), ...(others ? { others: true } : {}), ...(adventure ? { adventure: true } : {}), ...(far ? { far: true } : {}), ...(tagNumber ? { name: `Tree ${tagNumber}` } : {}) };
  communityWriteLocal(local);
  if (typeof collectionsNoteReport === "function") collectionsNoteReport(target, local[key], replaced);
  communityRefreshStatusSlots();
  // A verified checkpoint tree turns its walk coin from available to earned on the open walk screen.
  if (kind === "tree" && communityIsVerifyStatus(status) && !far && typeof walkCheckpointVerified === "function") walkCheckpointVerified(key);
  if (typeof pointsHudReported === "function") pointsHudReported({ before: pointsBefore, id, sourceEl });
  // The local record above is what the screen shows; queueing (an IndexedDB write) can be slow, so it
  // never holds the optimistic state back.
  outboxAdd({ id, url: COMMUNITY_REPORT_URL, payload })
    .then(() => { if (navigator.onLine) outboxFlush(); })
    .catch(() => {});
  if (typeof requestDraw === "function") requestDraw();
  return local[key];
}

// A verify the iPhone lock screen card sent and the server accepted (js/nearby-lockscreen.js): recorded here as the app's
// own verify is, under the device id it was sent with, and not queued, since the server has it. `lat`/`lon` are the
// tree's. True once it is on record.
function communityNoteLockScreenVerify({ id, target, deviceId, lat, lon, ts, serverTs, adventure }) {
  if (!id || !target || !deviceId) return false;
  const scope = deviceId === communityPrimaryDeviceId() ? COMMUNITY_LOCAL_KEY : `${COMMUNITY_LOCAL_KEY}:${deviceId}`;
  const read = () => { try { return JSON.parse(localStorage.getItem(scope)) || {}; } catch { return {}; } };
  const local = read();
  const prior = local[target];
  // Already recorded, or the reader has said something newer about this tree since.
  if (prior && !prior.failed && (prior.id === id || Number(prior.ts) >= ts)) return true;
  const mine = deviceId === communityDeviceId();
  const shared = mine && communityOverlay.entries && communityOverlay.entries[target];
  const others = mine && !prior && communityOverlay.generatedAt > 0 && (communityIsConflicted(target) || Boolean(shared && (shared.s === "verified" || shared.s === "confirmed")));
  local[target] = { id, status: "VERIFIED", ts, lat, lon, sentAt: serverTs || Date.now(), ...(serverTs ? { serverTs } : {}), ...(others ? { others: true } : {}), ...(adventure ? { adventure: true } : {}) };
  if (mine) {
    communityWriteLocal(local);
    if (typeof collectionsNoteReport === "function") collectionsNoteReport(target, local[target], prior);
    if (typeof walkCheckpointVerified === "function") walkCheckpointVerified(target);
    communityRefreshSections();
    communityRefreshStatusSlots();
    communityPointsHudSync();
    communityRefreshScore();
  } else {
    // Sent before the account on this browser changed: it belongs to that account's history.
    try { localStorage.setItem(scope, JSON.stringify(local)); } catch {}
    communityMarksInvalidate();
  }
  return Boolean(read()[target] && read()[target].id === id);
}

// The server holds the card's report but could not add it to this device's list: the same id sent again does that. It
// carries no position, as the server keeps the report it has.
async function communityResendLockScreenVerify({ id, target, deviceId, lat, lon, adventure }) {
  const payload = { id, deviceId, kind: "tree", target, status: "VERIFIED", targetLat: lat, targetLon: lon, ...(adventure ? { adventure: true } : {}) };
  await outboxAdd({ id, url: COMMUNITY_REPORT_URL, payload });
  if (navigator.onLine) outboxFlush();
}

// A place report is also posted to the community ledger (the admin map's Reports layer reads it; nothing
// is shown to other walkers). It travels beside the GitHub issue as its own outbox item: the same report
// id (so the server de-duplicates a retry) under an outbox id the log never matches, so a ledger refusal
// can never mark the visible report "Couldn't send". `place` is { target, lat, lon } for a listed place;
// without a target it is a missing place (NEW_PLACE, positioned at the reporter's fix). MOVED needs the new
// position and the form has none, so it stays an issue only.
// A confirmation is shown to no other walker, so it is sent only for a signed-in person (for their other devices) and
// never with the walker's position. It goes by what this device knows of the sign-in, so an unreachable
// /api/auth/me does not lose it, and is dropped if the account changed while it was being queued.
async function communityQueuePlaceLedgerReport({ id, status, target, lat, lon }) {
  if (status === "MOVED") return;
  const confirmation = status === "OPEN_CONFIRMED";
  const scope = communityRequestScope();
  if (confirmation && !(await communityStoredSignedIn())) return;
  await communityWhenDeviceDecided();
  if (confirmation && (communityRequestScope() !== scope || communityScopeForeign)) return;
  const here = !confirmation && typeof hasRealLocation === "function" && hasRealLocation() ? communityFixLatLon() : null;
  const fixLat = here ? Number(here.latitude.toFixed(6)) : undefined;
  const fixLon = here ? Number(here.longitude.toFixed(6)) : undefined;
  const isNew = status === "NEW_PLACE";
  const payload = {
    id,
    deviceId: communityDeviceId(),
    kind: "place",
    status,
    ...(isNew ? { lat, lon } : { target, targetLat: lat, targetLon: lon, lat: fixLat, lon: fixLon }),
  };
  outboxAdd({ id: `${id}-ledger`, url: COMMUNITY_REPORT_URL, payload })
    .then(() => { if (navigator.onLine) outboxFlush(); })
    .catch(() => {});
}

// --- "Help check this tree" on a tree's detail screen ---

function communityBadgeHtml(entry) {
  if (!entry) return "";
  // A moved tree's block (communityMovedBlockHtml) says this and more, beside the facts rather than inside the card.
  if (communityIsMovedEntry(entry)) return "";
  if (entry.s === "questioned") {
    return `<div class="community-badge community-badge-questioned">${communityIcon("alert")}
        <p><strong>Questioned by the community</strong><span>${escapeHtml(COMMUNITY_STATUS_TEXT[entry.st] || "Needs checking")} (${escapeHtml(entry.n)} people). The official record is unchanged.</span></p></div>`;
  }
  return "";
}

// --- A tree others say has moved: the reported spot, shown beside the official record, never instead of it ---
// Everything a walker reads about it is here, so the wording is easy to change.
const COMMUNITY_MOVED_COPY = {
  confirmed: (n) => `Moved, confirmed by ${n} people`,
  confirmedWhere: (metres, direction) => `The map shows it where they found it, about ${formatDistance(metres)} ${direction} of the listed position.`,
  listedPosition: (lat, lon) => `Listed position: ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
  record: (number) => `Register record ${number}. The official record is unchanged.`,
  openListed: "Open the listed position in Maps",
  title: "Questioned by the community",
  explain: "People say this tree is at a different place from where the register has it.",
  unchanged: "The official record is unchanged.",
  verify: "Verify the new location",
  seeSpot: "See the reported spot",
  openMaps: "Open in Maps",
  reportedHere: "Reported here",
  listedSpot: "Listed spot",
  reportedSpot: "Reported spot",
  atSpot: "You're at the reported spot. You can verify it now.",
  noLocation: "Turn on location, then walk to the reported spot to verify it.",
  waitingLocation: "Waiting for your location. Step into the open and wait a moment.",
  poorAccuracy: (accuracy) => `GPS is only accurate to ${Math.round(accuracy)}m. Step into the open and wait a moment.`,
  walk: (metres) => `Walk to the reported spot to verify it${typeof tooFarToWalk === "function" && tooFarToWalk() ? "" : `, ${formatDistance(metres)} away`}.`,
  spotAway: (metres) => `Reported spot${typeof tooFarToWalk === "function" && tooFarToWalk() ? "" : `, ${formatDistance(metres)} away`}`,
  atSpotNoCoins: "At the reported spot",
  coinsTaken: "The first places for coins are taken. Your check still helps.",
  offer: () => `Someone reported this tree here, not where the register has it. Verify it's here to earn ${communityPointsPhrase(COMMUNITY_POINTS.movedConfirm)}.`,
};

// Only the first confirmations at a reported spot earn the coins (the server's `movedConfirmPaidMax` in
// netlify/functions/lib/community-points.js); the overlay's `mv` counts every counted confirmation, so once it reaches
// this the prize is gone and nothing here promises it.
const MOVED_CONFIRM_PAID_MAX = 2;

// A tree the shared overlay shows as moved: questioned for MOVED, with the reported spot (lat/lon) and the register
// position (tlat/tlon). Without a usable reported spot there is nothing to show, so it is an ordinary questioned tree.
function communityIsMovedEntry(entry) {
  return Boolean(entry) && entry.s === "questioned" && entry.st === "MOVED" && Number.isFinite(entry.lat) && Number.isFinite(entry.lon);
}

// Are there coins left to earn at this reported spot? (see MOVED_CONFIRM_PAID_MAX)
function communityMovedPaysCoins(entry) {
  return communityIsMovedEntry(entry) && !((Number(entry.mv) || 0) >= MOVED_CONFIRM_PAID_MAX);
}

// Does this device's own report on the tree rule out confirming it at the reported spot? Only a claim of its own (the
// server never counts the author of an agreeing MOVED claim) or an earlier confirmation; any other report, a verify
// at the listed spot included, sits in a different slot on the server and does not block it.
function communityMovedBlockedBy(mine) {
  return Boolean(mine) && (mine.status === "MOVED" || mine.status === "MOVED_CONFIRMED");
}

// A confirmation at a reported spot has its own slot in the device's record ("moved-confirm:<target>"), beside the
// report on the tree itself, because the server keeps and scores both a verify at the listed spot and a confirmation
// at the reported one: neither may overwrite the other.
const COMMUNITY_MOVED_CONFIRM_PREFIX = "moved-confirm:";
function communityMovedConfirmKey(target) { return `${COMMUNITY_MOVED_CONFIRM_PREFIX}${target}`; }
// The tree or place a record key is about (a confirmation's key wraps the tree's).
function communityKeyTarget(key) {
  const text = String(key || "");
  return text.startsWith(COMMUNITY_MOVED_CONFIRM_PREFIX) ? text.slice(COMMUNITY_MOVED_CONFIRM_PREFIX.length) : text;
}
// This device's own report that stops it confirming the tree at the reported spot (its MOVED claim or an earlier
// confirmation), or null. A verify at the listed spot is not one.
function communityMovedMine(local, target) {
  const own = local && local[target];
  if (communityMovedBlockedBy(own)) return own;
  return (local && local[communityMovedConfirmKey(target)]) || null;
}

// Does a confirmation this device made still promise coins? Not once it was made with the places taken, nor when the
// shared overlay (which can arrive later, from a stale cache) shows the places gone or the move no longer reported.
function communityMovedConfirmPays(entry, target, overlay = communityOverlay) {
  if (!entry || entry.unpaid) return false;
  if (!target || !(overlay && overlay.generatedAt > 0 && overlay.entries)) return true;
  const shown = overlay.entries[target];
  // A confirmed move still counts confirmations at its spot.
  return communityMovedPaysCoins(shown && shown.s === "moved" ? { ...shown, s: "questioned" } : shown);
}

// The tree for a register record number, from the same record map the Community screen's marks use.
function communityTreeForRecord(record) {
  communityRecordCoords(record);
  return communityTreeByRecord.get(String(record)) || null;
}

// The precomputed list the map and the Nearby list read: one row per moved tree, rebuilt when the overlay is applied,
// a report is written or the register's trees change, never per frame.
let communityMovedCache = null;

function communityMovedReports() {
  const trees = typeof state !== "undefined" ? state.trees : null;
  const count = trees ? trees.length : 0;
  const cache = communityMovedCache;
  if (cache && cache.trees === trees && cache.count === count) return cache.list;
  const list = [];
  for (const [target, entry] of Object.entries((communityOverlay && communityOverlay.entries) || {})) {
    if (!target.startsWith("tree:") || !communityIsMovedEntry(entry)) continue;
    const tree = communityTreeForRecord(target.slice(5));
    const tlat = Number.isFinite(entry.tlat) ? entry.tlat : tree ? Number(tree.latitude) : NaN;
    const tlon = Number.isFinite(entry.tlon) ? entry.tlon : tree ? Number(tree.longitude) : NaN;
    if (!(Number.isFinite(tlat) && Number.isFinite(tlon))) continue;
    list.push({
      target, tree, entry, tlat, tlon, lat: entry.lat, lon: entry.lon,
      n: Number(entry.n) || 0, mv: Number(entry.mv) || 0,
      metres: distanceMetres(tlat, tlon, entry.lat, entry.lon),
      point: projectLonLat(entry.lon, entry.lat), listedPoint: projectLonLat(tlon, tlat),
    });
  }
  communityMovedCache = { trees, count, list };
  return list;
}

// Community on, remembered with the high-value answers (reading the gate parses storage), for the draw loop.
function communityEnabledMemo() {
  const memo = communityHighValueMemo;
  if (memo.enabled === null) memo.enabled = communityEnabled();
  return memo.enabled;
}

function communityMovedInvalidate() {
  communityMovedCache = null;
}

// The moved trees this walker could still verify at the reported spot: this device has no report on the tree (its own
// MOVED claim or any other report means it cannot, or has already), Community is on and the overlay has loaded.
function communityMovedOffers() {
  if (!communityEnabled() || !(communityOverlay.generatedAt > 0)) return [];
  const memo = communityHighValueMemo;
  if (memo.local === null) memo.local = communityReadLocal();
  return communityMovedReports().filter((moved) => moved.tree && !communityMovedMine(memo.local, moved.target));
}

// The offered trees the walker stands within COMMUNITY_NEAR_METRES of (and where coins remain): the rows whose "Reported
// here" cue turns on or off as the walker steps in or out. Checked on every fix, cheaply: the offered list is short.
let communityMovedNearSeen = "";
function communityCheckMovedNear() {
  let stamp = "";
  for (const moved of communityMovedOffers()) if (communityHighValueKindForTarget(moved.target, moved.tree) === "moved") stamp += `${moved.target},`;
  if (stamp === communityMovedNearSeen) return;
  communityMovedNearSeen = stamp;
  communityRefreshStatusSlots();
  // The row's label and chip change with it ("Reported here" within 10 m, "Reported spot, N m away" beyond).
  if (typeof isOverviewScreenActive === "function" && isOverviewScreenActive() && typeof selectOverview === "function") {
    if (typeof invalidateOverviewListKey === "function") invalidateOverviewListKey();
    selectOverview();
  }
}

// The words on a Nearby row listed at the reported spot: "Reported here" once the walker is within reach to verify it
// (the same decision as the gold cue), otherwise the plain distance to the spot, with no prize.
function communityReportedLabel(entry) {
  if (!entry || !entry.reportedHere) return "";
  const target = communityTreeTarget(entry.item);
  if (communityRowKind(target, entry.item, true) === "moved") return COMMUNITY_MOVED_COPY.reportedHere;
  // Standing on the spot with no coins left: say where they are, not how far away the spot is.
  return Number.isFinite(entry.metres) && entry.metres <= COMMUNITY_NEAR_METRES ? COMMUNITY_MOVED_COPY.atSpotNoCoins : COMMUNITY_MOVED_COPY.spotAway(entry.metres);
}

// Which trees are on offer, as one string: the Nearby list's cache key and its re-render check. Memoised with the
// high-value answers, so it is forgotten with them.
function communityMovedOfferStamp() {
  const memo = communityHighValueMemo;
  if (memo.movedStamp === null) memo.movedStamp = communityMovedOffers().map((moved) => moved.target).join(",");
  return memo.movedStamp;
}

// The Nearby list's entries with an offered moved tree listed where people say it is: its distance is measured to the
// reported spot, and it is added to the list when only that spot is inside the walking radius. A tree whose listed
// spot is the nearer one keeps its plain row. Returns the same array when nothing changes; never edits it.
function communityReportedHereEntries(entries, latitude, longitude, maxMetres) {
  const offers = communityMovedOffers();
  if (!offers.length) return entries;
  let out = null;
  for (const moved of offers) {
    const metres = distanceMetres(latitude, longitude, moved.lat, moved.lon);
    if (!(metres <= maxMetres)) continue;
    const list = out || entries;
    const index = list.findIndex((entry) => entry.type === "tree" && entry.item === moved.tree);
    if (index >= 0 && !(metres < list[index].metres)) continue;
    out = out || entries.slice();
    const reportedHere = { latitude: moved.lat, longitude: moved.lon };
    if (index >= 0) {
      const { outOfRadius, outOfRadiusFilterKey, ...rest } = out[index];
      out[index] = { ...rest, metres, reportedHere };
    } else {
      out.push({ kind: "tree", type: "tree", item: moved.tree, metres, reportedHere });
    }
  }
  return out ? out.sort((a, b) => a.metres - b.metres) : entries;
}

// Metres from a fix to the reported spot, or NaN when either is unknown.
function communityMovedFixMetres(entry, lat, lon) {
  if (!communityIsMovedEntry(entry) || !Number.isFinite(lat) || !Number.isFinite(lon)) return NaN;
  return distanceMetres(lat, lon, entry.lat, entry.lon);
}

// Can the walker verify the new location from here? The server's own rule: a fix within COMMUNITY_NEAR_METRES of the
// reported spot, accurate to COMMUNITY_MAX_ACCURACY_METRES. "none" without a position, "far" outside the zone, "poor"
// inside it with a fix too coarse to stand on the spot, "near" when it will count.
function communityMovedVerifyState(metres, accuracy) {
  if (!Number.isFinite(metres)) return { state: "none", metres: NaN };
  if (metres > COMMUNITY_NEAR_METRES) return { state: "far", metres };
  return { state: Number(accuracy) <= COMMUNITY_MAX_ACCURACY_METRES ? "near" : "poor", metres };
}

function communityMovedGuideText(verify, accuracy) {
  if (verify.state === "near") return COMMUNITY_MOVED_COPY.atSpot;
  if (verify.state === "far") return COMMUNITY_MOVED_COPY.walk(verify.metres);
  if (verify.state === "poor") return Number.isFinite(accuracy) ? COMMUNITY_MOVED_COPY.poorAccuracy(accuracy) : COMMUNITY_MOVED_COPY.waitingLocation;
  return COMMUNITY_MOVED_COPY.noLocation;
}

// The compass word for the way from the listed spot to the reported one.
function communityMovedDirection(tlat, tlon, lat, lon) {
  const names = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return names[Math.round(bearingDegrees(tlat, tlon, lat, lon) / 45) % 8];
}

// Where the two spots go in the figure: north is up, one scale for both axes, the pair centred and scaled to fill
// the box inside its padding (room for the labels and the north arrow). Pure.
function communityMovedFigureLayout(tlat, tlon, lat, lon, { width = 300, height = 140, padX = 64, padY = 44 } = {}) {
  const north = (lat - tlat) * 110540;
  const east = (lon - tlon) * 111320 * Math.cos(((lat + tlat) / 2) * Math.PI / 180);
  const fitX = Math.abs(east) > 0 ? (width - padX * 2) / Math.abs(east) : Infinity;
  const fitY = Math.abs(north) > 0 ? (height - padY * 2) / Math.abs(north) : Infinity;
  const scale = Math.min(fitX, fitY);
  const k = Number.isFinite(scale) ? scale : 0;
  const round = (n) => Math.round(n * 10) / 10;
  return {
    width, height,
    listed: { x: round(width / 2 - (east / 2) * k), y: round(height / 2 + (north / 2) * k) },
    reported: { x: round(width / 2 + (east / 2) * k), y: round(height / 2 - (north / 2) * k) },
    metres: Math.hypot(east, north),
    direction: communityMovedDirection(tlat, tlon, lat, lon),
  };
}

// The picture of the two spots: the listed one (an outline), the reported one (gold, solid), a dashed line between
// them and the distance on it. It carries its own name and description, so the text beside it never has to repeat it.
function communityMovedFigureHtml(moved) {
  const layout = communityMovedFigureLayout(moved.tlat, moved.tlon, moved.lat, moved.lon);
  const { listed, reported, width, height } = layout;
  const id = `communityMovedFig-${String(moved.target).replace(/[^a-z0-9]/gi, "")}`;
  const distance = formatDistance(layout.metres);
  const title = "Where people say this tree is";
  const desc = `The register lists the tree at the listed spot. People report it ${distance} to the ${layout.direction}, at the reported spot. North is up.`;
  const clampX = (x) => Math.min(width - 38, Math.max(38, x));
  const labelY = (self, other) => (self.y < other.y || (self.y === other.y && self === reported) ? self.y - 13 : self.y + 21);
  const mid = { x: (listed.x + reported.x) / 2, y: (listed.y + reported.y) / 2 };
  const steep = Math.abs(reported.y - listed.y) > Math.abs(reported.x - listed.x);
  const lengthLabel = steep ? `<text class="community-moved-fig-length" x="${mid.x + 9}" y="${mid.y + 4}" text-anchor="start">${escapeHtml(distance)}</text>`
    : `<text class="community-moved-fig-length" x="${mid.x}" y="${mid.y - 7}" text-anchor="middle">${escapeHtml(distance)}</text>`;
  return `<svg class="community-moved-fig" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${id}-t ${id}-d" focusable="false">
      <title id="${id}-t">${escapeHtml(title)}</title><desc id="${id}-d">${escapeHtml(desc)}</desc>
      <line class="community-moved-fig-line" x1="${listed.x}" y1="${listed.y}" x2="${reported.x}" y2="${reported.y}"/>
      <circle class="community-moved-fig-listed" cx="${listed.x}" cy="${listed.y}" r="7"/>
      <circle class="community-moved-fig-reported" cx="${reported.x}" cy="${reported.y}" r="8"/>
      ${lengthLabel}
      <text class="community-moved-fig-label" x="${clampX(listed.x)}" y="${labelY(listed, reported)}" text-anchor="middle">${escapeHtml(COMMUNITY_MOVED_COPY.listedSpot)}</text>
      <text class="community-moved-fig-label is-reported" x="${clampX(reported.x)}" y="${labelY(reported, listed)}" text-anchor="middle">${escapeHtml(COMMUNITY_MOVED_COPY.reportedSpot)}</text>
      <g class="community-moved-fig-north" transform="translate(${width - 16} 4)"><path d="M0 26V12M-4 17 0 12 4 17"/><text x="0" y="9" text-anchor="middle">N</text></g>
    </svg>`;
}

// The "+10 coins" chip: the points figure and the currency word, from the one currency constant.
function communityMovedChipHtml() {
  return pointsCurrencyEarnHtml(COMMUNITY_POINTS.movedConfirm, { className: "community-points-chip community-moved-chip", coinHtml: communityPointsCoinHtml() });
}

function communityMovedVerifyNow(moved) {
  const fix = communityCurrentFix();
  const here = fix.reason === "none" ? null : communityFixLatLon();
  const metres = here ? distanceMetres(here.latitude, here.longitude, moved.lat, moved.lon) : NaN;
  return { verify: communityMovedVerifyState(metres, fix.accuracy), fix };
}

// The walker's part: nothing for someone who has already reported on the tree (its author, or a confirmation of their
// own), a compact "You reported" line for a confirmation, otherwise the primary action with its guidance.
function communityMovedActionHtml(moved) {
  const mine = communityMovedMine(communityReadLocal(), moved.target);
  if (mine) {
    if (mine.status !== "MOVED_CONFIRMED") return "";
    return `<p class="community-moved-reported">${communityIcon("check")}<span>You reported: ${escapeHtml(COMMUNITY_STATUS_TEXT.MOVED_CONFIRMED)}</span></p>`;
  }
  if (!communityEnabled()) return "";
  const { verify, fix } = communityMovedVerifyNow(moved);
  return `<div class="community-moved-verify" data-moved-verify data-target="${escapeHtml(moved.target)}">
      <button type="button" class="community-verify community-moved-verify-btn" data-action="community-moved-verify"${verify.state === "near" ? "" : ' aria-disabled="true"'}>${communityIcon("check", "community-icon community-verify-icon")}<span class="community-verify-copy"><strong>${escapeHtml(COMMUNITY_MOVED_COPY.verify)}</strong></span>${communityMovedPaysCoins(moved.entry) ? communityMovedChipHtml() : ""}</button>
      <p class="community-moved-guide" data-moved-guide data-moved-state="${verify.state}" data-moved-metres="${Number.isFinite(verify.metres) ? Math.round(verify.metres) : ""}" aria-live="polite">${escapeHtml(communityMovedGuideText(verify, fix.accuracy))}</p>
    </div>`;
}

// What the block shows apart from the walker's live distance: a change here rebuilds it, a new fix only patches the
// guidance (communityUpdateMovedBlocks), so a press in progress is never replaced.
function communityMovedSignature(moved) {
  const mine = communityMovedMine(communityReadLocal(), moved.target);
  return [moved.n, moved.mv, moved.lat, moved.lon, moved.tlat, moved.tlon, mine ? mine.status : "", communityEnabled()].join("|");
}

// This tree's confirmed move, or null.
function communityConfirmedMove(target) {
  const entry = communityOverlay.entries && communityOverlay.entries[target];
  return entry && entry.s === "moved" && communityEnabled() ? entry : null;
}

// The detail view of a tree drawn at its new position: who confirmed it, and the register's number and position.
function communityConfirmedMoveHtml(target, move) {
  const record = target.slice(5);
  const tree = communityTreeForRecord(record);
  const listed = tree && tree.listed;
  const tlat = Number.isFinite(move.tlat) ? move.tlat : listed ? listed.latitude : NaN;
  const tlon = Number.isFinite(move.tlon) ? move.tlon : listed ? listed.longitude : NaN;
  const known = Number.isFinite(tlat) && Number.isFinite(tlon);
  const title = COMMUNITY_MOVED_COPY.confirmed(move.n);
  return `<section class="community-badge community-badge-questioned community-moved-confirmed" aria-label="${escapeHtml(title)}">
      ${communityIcon("locate")}
      <div class="community-moved-body">
        <p><strong>${escapeHtml(title)}</strong>${known ? `<span>${escapeHtml(COMMUNITY_MOVED_COPY.confirmedWhere(distanceMetres(tlat, tlon, move.lat, move.lon), communityMovedDirection(tlat, tlon, move.lat, move.lon)))}</span><span>${escapeHtml(COMMUNITY_MOVED_COPY.listedPosition(tlat, tlon))}</span>` : ""}<span>${escapeHtml(COMMUNITY_MOVED_COPY.record(record))}</span></p>
        ${known ? `<div class="community-moved-links">${externalLinkHtml(`https://maps.google.com/?q=${tlat.toFixed(6)},${tlon.toFixed(6)}`, COMMUNITY_MOVED_COPY.openListed, { className: "community-link community-moved-maps" })}</div>` : ""}
      </div>
    </section>`;
}

function communityMovedSlotSignature(target) {
  const move = communityConfirmedMove(target);
  if (move) return ["confirmed", move.n, move.lat, move.lon, move.tlat, move.tlon].join("|");
  const moved = communityMovedReports().find((m) => m.target === target);
  return moved && communityEnabled() ? communityMovedSignature(moved) : "";
}

function communityMovedBlockHtml(target) {
  const move = communityConfirmedMove(target);
  if (move) return communityConfirmedMoveHtml(target, move);
  const moved = communityMovedReports().find((m) => m.target === target);
  if (!moved || !communityEnabled()) return "";
  const people = `${moved.n} ${moved.n === 1 ? "person has" : "people have"} reported it`;
  const confirmed = moved.mv > 0 ? ` ${moved.mv} ${moved.mv === 1 ? "person has" : "people have"} confirmed it at the reported spot.` : "";
  const mapsUrl = `https://maps.google.com/?q=${moved.lat.toFixed(6)},${moved.lon.toFixed(6)}`;
  const direction = communityMovedDirection(moved.tlat, moved.tlon, moved.lat, moved.lon);
  return `<section class="community-badge community-badge-questioned community-moved" aria-label="${escapeHtml(COMMUNITY_MOVED_COPY.title)}">
      ${communityIcon("alert")}
      <div class="community-moved-body">
        <p><strong>${escapeHtml(COMMUNITY_MOVED_COPY.title)}</strong><span>${escapeHtml(COMMUNITY_MOVED_COPY.explain)} The reported spot is about ${escapeHtml(formatDistance(communityMovedFigureLayout(moved.tlat, moved.tlon, moved.lat, moved.lon).metres))} to the ${direction}. ${escapeHtml(people)}.${escapeHtml(confirmed)} ${escapeHtml(COMMUNITY_MOVED_COPY.unchanged)}</span></p>
        ${communityMovedPaysCoins(moved.entry) ? "" : `<p class="community-moved-taken">${escapeHtml(COMMUNITY_MOVED_COPY.coinsTaken)}</p>`}
        <figure class="community-moved-figure">${communityMovedFigureHtml(moved)}</figure>
        <div class="community-moved-links">
          <button type="button" class="community-link community-moved-see" data-action="community-see-moved" data-target="${escapeHtml(moved.target)}">${escapeHtml(COMMUNITY_MOVED_COPY.seeSpot)}</button>
          ${externalLinkHtml(mapsUrl, COMMUNITY_MOVED_COPY.openMaps, { className: "community-link community-moved-maps" })}
        </div>
        ${communityMovedActionHtml(moved)}
      </div>
    </section>`;
}

function communityMovedSlotHtml(target) {
  const signature = communityMovedSlotSignature(target);
  return `<div class="community-moved-slot" data-moved-target="${escapeHtml(target)}" data-moved-signature="${escapeHtml(signature)}">${communityMovedBlockHtml(target)}</div>`;
}

// Redraws the blocks whose content changed (the overlay, a report) and follows the walker's fix in the rest.
function communityRefreshMovedBlocks() {
  communityLiveAll(".community-moved-slot").forEach((slot) => {
    const target = slot.dataset.movedTarget;
    const signature = communityMovedSlotSignature(target);
    if ((slot.dataset.movedSignature || "") === signature) return;
    slot.dataset.movedSignature = signature;
    slot.innerHTML = communityMovedBlockHtml(target);
  });
  communityUpdateMovedBlocks();
}

// Every fix: the guidance follows the walker, and the action stays inert until a tap would count.
function communityUpdateMovedBlocks() {
  communityLiveAll("[data-moved-verify]").forEach((wrap) => {
    const moved = communityMovedReports().find((m) => m.target === wrap.dataset.target);
    if (!moved) return;
    const { verify, fix } = communityMovedVerifyNow(moved);
    const guide = wrap.querySelector("[data-moved-guide]");
    const text = communityMovedGuideText(verify, fix.accuracy);
    // The guide is a polite live region, so it is rewritten when what it says changes in a way worth hearing: the
    // state, or the distance by 10 m or more, not on every fix.
    if (guide) {
      const last = Number(guide.dataset.movedMetres);
      const moved10 = !Number.isFinite(verify.metres) || !Number.isFinite(last) || Math.abs(verify.metres - last) >= 10;
      if (guide.dataset.movedState !== verify.state || (moved10 && guide.textContent !== text)) {
        guide.textContent = text;
        guide.dataset.movedMetres = Number.isFinite(verify.metres) ? String(Math.round(verify.metres)) : "";
      }
      guide.dataset.movedState = verify.state;
    }
    const button = wrap.querySelector("[data-action='community-moved-verify']");
    if (button) {
      if (verify.state === "near") button.removeAttribute("aria-disabled"); else button.setAttribute("aria-disabled", "true");
    }
  });
}

function communityHandleMovedVerify(button, event) {
  const wrap = button.closest("[data-moved-verify]");
  return communityOnce(`moved:${wrap && wrap.dataset.target}`, () => communityHandleMovedVerifyNow(button, event));
}

async function communityHandleMovedVerifyNow(button, event) {
  const wrap = button.closest("[data-moved-verify]");
  const moved = wrap && communityMovedReports().find((m) => m.target === wrap.dataset.target);
  if (!moved) return;
  const { verify, fix } = communityMovedVerifyNow(moved);
  // Not close enough yet: nothing is sent, and the guide beside the action already says why (it is the live region).
  if (verify.state !== "near") return;
  const keyboard = wrap.contains(document.activeElement) && Boolean(event) && event.detail === 0;
  appHaptic("verify");
  await communitySubmitReport({ kind: "tree", target: moved.target, status: "MOVED_CONFIRMED", targetLat: moved.tlat, targetLon: moved.tlon, accuracy: fix.accuracy, sourceEl: button });
  communityRefreshStatusSlots();
  if (communityTreeDetailIsOpen(moved.target)) communityReturnToNearbyWithReward(moved.target, true, keyboard);
}

// Frames the listed and the reported spot together in the part of the map the sheet leaves visible.
function communitySeeMovedSpot(button) {
  const moved = communityMovedReports().find((m) => m.target === button.dataset.target);
  if (!moved || typeof fitToPoints !== "function") return;
  fitToPoints([moved.listedPoint, moved.point], false, { focusVisibleArea: true, assumeInspectorOpen: true, padding: 60, animate: !prefersReducedMotion() });
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    const verify = target.closest("[data-action='community-moved-verify']");
    if (verify) { communityHandleMovedVerify(verify, event); return; }
    const see = target.closest("[data-action='community-see-moved']");
    if (see) communitySeeMovedSpot(see);
  });
}

// The verified marker for a tree sits in its top row, beside the walking-distance pill. Its detail
// opens in flow under that row when tapped (never over the page). Both are rendered into slots that
// communityRefreshStatusSlots() fills once the overlay arrives.
function communityVerifiedEntry(target) {
  const entry = target && communityOverlay.entries[target];
  const shared = entry && (entry.s === "verified" || entry.s === "confirmed") ? entry : null;
  const mine = target && communityReadLocal()[target];
  // A local report remains visible until the matching community status exists. The snapshot can
  // be newer than the report without containing it yet (for example, one report is not consensus).
  // A questioned/mixed server result still wins, so one local check cannot hide disagreement.
  // A recognised questioned entry is rendered by communityProblemEntry() first. For any other
  // stale or unfamiliar entry, keep the reporter's own optimistic confirmation visible.
  if (entry && !shared && entry.s === "questioned") return null;
  if (!mine || !communityIsVerifyStatus(mine.status)) return shared;
  if (!shared) return { s: "verified", n: 1, optimistic: true };
  const pending = mine.ts > (communityOverlay.generatedAt || 0);
  return pending ? { ...shared, n: shared.n + 1, optimistic: true } : shared;
}

function communityProblemEntry(target) {
  const entry = target && communityOverlay.entries[target];
  const shared = entry && entry.s === "questioned" ? entry : null;
  const mine = target && communityReadLocal()[target];
  // Keep the reporter's own problem visible even after a newer snapshot that has not reached
  // consensus. If the server has a shared result, use its count and status.
  // A recognised verified entry is rendered by communityVerifiedEntry() after this check. For
  // any other stale or unfamiliar entry, keep the reporter's own optimistic problem visible.
  if (entry && !shared && (entry.s === "verified" || entry.s === "confirmed")) return null;
  // On a moved tree the walker's own problem report still shows, except the "moved" claim the move already answers.
  if (entry && entry.s === "moved" && mine && mine.status === "MOVED" && !(mine.ts > (communityOverlay.generatedAt || 0))) return null;
  if (!shared && mine && mine.status && !communityIsVerifyStatus(mine.status)) {
    return { s: "questioned", st: mine.status, n: 1, optimistic: true };
  }
  return shared;
}

function communityVerifiedChipHtml(target) {
  const problem = communityProblemEntry(target);
  if (problem) {
    const label = problem.optimistic
      ? "You reported a problem with this tree"
      : `Problem reported by ${problem.n} ${problem.n === 1 ? "person" : "people"}`;
    return `<button type="button" class="community-verified-chip community-status-problem-chip" aria-expanded="false" aria-controls="communityVerifiedDetail" aria-label="${escapeHtml(label)}">${communityWarningIcon()}<strong>${escapeHtml(problem.n)}</strong></button>`;
  }
  const entry = communityVerifiedEntry(target);
  if (!entry) return "";
  const label = entry.optimistic
    ? "You verified this tree"
    : `Verified by ${entry.n} ${entry.n === 1 ? "person" : "people"}`;
  return `<button type="button" class="community-verified-chip" aria-expanded="false" aria-controls="communityVerifiedDetail" aria-label="${escapeHtml(label)}">${communityIcon("shield")}<strong>${escapeHtml(entry.n)}</strong></button>`;
}

function communityVerifiedDetailHtml(target) {
  const problem = communityProblemEntry(target);
  if (problem) {
    if (problem.optimistic) return `<p class="community-verified-detail" id="communityVerifiedDetail">Your problem report is saved. Other people will see it once the server has processed it.</p>`;
    const status = COMMUNITY_STATUS_TEXT[problem.st] || "a possible problem";
    return `<p class="community-verified-detail" id="communityVerifiedDetail">${escapeHtml(problem.n)} ${problem.n === 1 ? "person has" : "people have"} reported ${escapeHtml(status.toLowerCase())}. The official record is unchanged.</p>`;
  }
  const entry = communityVerifiedEntry(target);
  if (!entry) return "";
  if (entry.optimistic) return `<p class="community-verified-detail" id="communityVerifiedDetail">Your check is saved. It will count for the community once the server has processed it.</p>`;
  return `<p class="community-verified-detail" id="communityVerifiedDetail">${escapeHtml(entry.n)} ${entry.n === 1 ? "person has" : "people have"} confirmed this tree is where the map says it is. Community checks never change the official record.</p>`;
}

function communityVerifiedSlotsHtml(tree) {
  const target = communityTreeTarget(tree);
  if (!target || !communityEnabled()) return { chip: "", detail: "", pointer: "", moved: "" };
  const hasCard = tree.latitude != null && tree.longitude != null;
  return {
    moved: communityMovedSlotHtml(target),
    chip: `<span class="community-verified-slot" data-verified-target="${escapeHtml(target)}">${communityVerifiedChipHtml(target)}</span>`,
    detail: `<div class="community-verified-detail-slot" data-verified-target="${escapeHtml(target)}">${communityVerifiedDetailHtml(target)}</div>`,
    pointer: hasCard ? communityPointerSlotHtml(target, "tree", communityInitialTier(target, Number(tree.latitude), Number(tree.longitude), "tree")) : "",
  };
}

// The user's own report on a Nearby list row: a small non-interactive clue (the row is already a
// button). The user's own report (solid) and other people's overlay state (outlined) both show.
// Trees use the tree target; places use the place target. Other row kinds have no report to show.
function communityNearestTarget(type, item) {
  if (!item) return null;
  if (type === "tree") return communityTreeTarget(item);
  if (type === "landmark") return `place:${placeHashKey(item)}`;
  return null;
}

function communityNearestClueInnerHtml(target, localReports, place, reportedHere = false) {
  if (!target || !communityEnabled()) return "";
  const mine = (localReports || communityReadLocal())[target];
  let html = "";
  if (mine && mine.status) {
    const positive = communityStatusIsPositive(mine.status);
    const text = positive ? "Verified by you" : "Problem reported by you";
    html += `<span class="nearest-community-clue${positive ? "" : " nearest-community-clue-problem"}">${communityIcon(positive ? "shield" : "alert")}<span class="nearest-community-text">${text}</span></span>`;
  }
  // Other people's state from the shared overlay: a muted outlined clue, visibly unlike the solid own one.
  const entry = communityOverlay.entries[target];
  const n = entry && Number(entry.n);
  if (n > 0) {
    const positive = entry.s === "verified" || entry.s === "confirmed";
    if (positive || entry.s === "questioned") {
      const text = `${positive ? "Verified" : "Problem reported"} by ${n} ${n === 1 ? "person" : "people"}`;
      html += `<span class="nearest-community-clue nearest-community-others${positive ? "" : " nearest-community-clue-problem"}">${communityIcon(positive ? "shield" : "alert")}<span class="nearest-community-count" aria-hidden="true">${n}</span><span class="nearest-community-text">${text}</span></span>`;
    }
  }
  // A tree that could still earn this walker something carries its gold edge's meaning in words too.
  const highValue = target.startsWith("tree:") ? communityRowKind(target, place || null, reportedHere) : "";
  // The leading full stop keeps the row's spoken name sensible after "Verified by 1 person".
  if (highValue) html += `<span class="nearest-community-text nearest-community-highvalue">. ${communityCoinPointsHtml(COMMUNITY_HIGH_VALUE_TEXT[highValue])}</span>`;
  // The offer at the reported spot shows its prize in the row itself, as the gold chip the check card uses.
  if (highValue === "moved") html += communityMovedChipHtml();
  return html;
}

function communityNearestClueSlotHtml(type, item, reportedHere = false) {
  const target = communityNearestTarget(type, item);
  // Emitted even before the feature gate is known: the inner html stays empty (and the slot hidden)
  // until community is on, and communityRefreshFeatures() fills it when the gate answers.
  if (!target) return "";
  // The tree's position travels with the slot, so a later refresh judges "unchecked" by the same walking radius.
  const lat = Number(item.latitude);
  const lon = Number(item.longitude);
  const where = Number.isFinite(lat) && Number.isFinite(lon) ? ` data-community-clue-lat="${lat}" data-community-clue-lon="${lon}"` : "";
  const here = reportedHere ? ' data-community-clue-reported="1"' : "";
  return `<span class="nearest-community-slot" data-community-clue-target="${escapeHtml(target)}"${where}${here}>${communityNearestClueInnerHtml(target, undefined, item, reportedHere)}</span>`;
}

// A row for something the user has checked keeps a quiet ring (the class is rendered with the row and kept in
// step by communityRefreshStatusSlots), so checked items stay marked on later visits: green (is-verified) for
// their own verify or confirm, amber (is-reported) for their own problem report. The two are mutually exclusive
// because the own status is a single value. Only the user's own report marks a row: other people's overlay state
// shows in the clue alone. A tree row that could still earn this walker something gets a faint gold edge instead
// (is-high-value); a row with the walker's own report, verified or reported, is never high value.
function communityNearestRowStateClass(type, item, reportedHere = false) {
  const target = communityNearestTarget(type, item);
  const rowState = communityNearestRowState(target);
  if (rowState) return ` is-${rowState}`;
  if (type !== "tree") return "";
  const kind = communityRowKind(target, item, reportedHere);
  return kind === "moved" ? " is-high-value is-moved-offer" : kind ? " is-high-value" : "";
}

// The cue a Nearby row carries. A moved tree's cue belongs to the row listed at the reported spot (`reportedHere`, the
// same decision as its "Reported here" label, arrow and distance); a row at the listed spot, which is the nearer one,
// is an ordinary row.
function communityRowKind(target, place, reportedHere) {
  const kind = communityHighValueKindForTarget(target, place);
  return kind === "moved" && !reportedHere ? "" : kind;
}

// --- High-value trees: a quiet cue on the map and in the Nearby list ---
// A tree is high value for this walker when checking it could still earn them something: nobody has
// checked it yet, or one other person has and it needs a second. Own repeat reports earn nothing
// (docs/community-points.md), so a tree this device has already reported on is not high value, and an
// overlay that has not arrived says nothing about any tree, so absence of data never reads as "unchecked".
// Returns "unchecked", "second", "moved" or "" (not high value). Pure: every input is passed in.
const COMMUNITY_HIGH_VALUE_TEXT = { unchecked: "Not checked yet", second: "Needs a second check", moved: `${COMMUNITY_MOVED_COPY.reportedHere}. ${COMMUNITY_MOVED_COPY.offer()}` };

// `inReach` is the position rule for a pin or row: false means the tree is outside the walker's walking radius (or
// they have no real location), where "unchecked" is not drawn; "second" is drawn wherever the tree is visible.
// Left undefined (the check card, which is only open for the tree in hand) it does not apply.
function communityHighValueKind({ enabled, target, loaded, entry, reported, inReach, conflicted }) {
  if (!enabled || !target || !loaded || reported || conflicted) return "";
  // A tree people say is somewhere else pays the most: a walker standing at the reported spot can confirm it (+10),
  // while places last (MOVED_CONFIRM_PAID_MAX). The cue only exists within COMMUNITY_NEAR_METRES of that spot, so the
  // caller judges `inReach` against the reported spot and that distance, not the register's position or the radius.
  if (communityIsMovedEntry(entry)) return inReach === false || !communityMovedPaysCoins(entry) ? "" : "moved";
  if (entry == null) return inReach === false ? "" : "unchecked";
  return entry.s === "verified" ? "second" : "";
}

// Near reports disagree about this tree (one confirms it, another questions it). The overlay holds no result for it,
// only its name, so it must not read as unchecked.
function communityIsConflicted(target) {
  return Boolean(communityOverlay.conflicts && communityOverlay.conflicts.has(target));
}

// What a verify of this tree pays on the server right now, for the points on its card: "second" when another person
// has already verified it (verified once or confirmed: the verify point plus the confirmation point), otherwise "".
// Unlike the high-value cue this does not stop at one verifier: confirmed trees pay but are not scarce, so they
// carry the points and not the glow.
function communityPayoutKind(target) {
  if (!target || !(communityOverlay.generatedAt > 0)) return "";
  // The server lists the trees where what a verify pays differs from what the entry alone suggests (a tree others
  // have questioned still pays the confirmation or first-check coin), so the card promises what is paid.
  const listed = communityOverlay.payouts;
  if (listed && Object.prototype.hasOwnProperty.call(listed, target)) return listed[target] === "second" || listed[target] === "first" ? listed[target] : "";
  const entry = communityOverlay.entries && communityOverlay.entries[target];
  if (!entry) return "first"; // nobody has checked it: the verify point plus the first-check coin
  return entry.s === "verified" || entry.s === "confirmed" ? "second" : "";
}

// The map asks this for up to 60 pins every frame and reading this device's reports parses storage, so the
// answers are kept (by tree, then once for the device's reports, the gate and the adventure tree) until something
// they depend on changes: communityHighValueChanged() below, called when the overlay is applied, a report is written
// or removed, the gate or the signed-in account changes, or the first-location adventure starts or ends. The
// "unchecked" answer also depends on where the walker is and how far they would walk, so the per-tree answers are
// dropped when the walking radius changes or the real fix moves more than COMMUNITY_REACH_HYSTERESIS_METRES from
// where they were last worked out. A lookup on a hit allocates nothing.
const COMMUNITY_REACH_HYSTERESIS_METRES = 15;

function communityHighValueFreshMemo() {
  return { enabled: null, local: null, adventure: null, newUser: null, movedStamp: null, kinds: new WeakMap(), openKinds: new WeakMap(), confirmed: new WeakMap(), openConfirmed: new WeakMap(), hasFix: false, lat: 0, lon: 0, radius: -1 };
}
let communityHighValueMemo = communityHighValueFreshMemo();

// Brings the memo's idea of the walker in step with state: a real fix and the walking radius (metres) right now.
function communityHighValueSyncReach(memo) {
  const fix = typeof hasRealLocation === "function" && hasRealLocation() ? state.userLocation : null;
  const radius = fix && typeof walkingDistanceToMetres === "function" ? walkingDistanceToMetres(state.walkingDistanceMinutes) : -1;
  if (radius === memo.radius && Boolean(fix) === memo.hasFix
    && (!fix || distanceMetres(memo.lat, memo.lon, fix.latitude, fix.longitude) <= COMMUNITY_REACH_HYSTERESIS_METRES)) return;
  memo.kinds = new WeakMap();
  memo.radius = radius;
  memo.hasFix = Boolean(fix);
  if (fix) { memo.lat = fix.latitude; memo.lon = fix.longitude; }
}

// Is this tree within the walking radius of the walker's real position? Never without a real fix.
function communityHighValueInReach(memo, place) {
  if (!memo.hasFix || !place) return false;
  const lat = Number(place.latitude);
  const lon = Number(place.longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && distanceMetres(memo.lat, memo.lon, lat, lon) <= memo.radius;
}

// What a tree's check card shows: nothing for a tree this device has reported on; otherwise the tree's high-value
// kind. The first-location adventure tree gets the gold ring and glow too, but never the high-value sentence, coins
// lead or points chip (its +10 is the only points figure there): see communityCardSentenceKind.
function communityCardHighValue(target, adventure, local) {
  if ((local || communityReadLocal())[target]) return "";
  const kind = communityHighValueKindForTarget(target);
  // The check card is for the listed spot; a moved tree's +10 is the reported-spot action beside the facts instead.
  return kind === "moved" ? "" : kind;
}

// The high-value kind that drives the card's sentence, coins lead and range note: none on the adventure tree.
function communityCardSentenceKind(adventure, highValue) {
  return adventure ? "" : highValue;
}

// With no `place` the answer ignores position (the card). With one (a register tree, or anything with a latitude
// and longitude) it is the pin and row answer: no cue on the first-location adventure tree's Nearby row or unselected
// pin (its open card and selected pin are gold, decided elsewhere), and "unchecked" only within the walking radius.
function communityHighValueKindForTarget(target, place, openCard = false) {
  const memo = communityHighValueMemo;
  if (memo.enabled === null) memo.enabled = communityEnabled();
  if (!memo.enabled || !target) return "";
  if (memo.local === null) memo.local = communityReadLocal();
  let inReach;
  const entries = communityOverlay.entries;
  const entry = entries ? entries[target] : undefined;
  const moved = communityIsMovedEntry(entry);
  if (place !== undefined) {
    if (memo.adventure === null) {
      const active = typeof treeAdventureActiveTarget === "function" ? treeAdventureActiveTarget() : null;
      memo.adventure = active && active.target ? active.target : "";
    }
    if (memo.adventure === target && !openCard) return "";
    // The tree whose card is open is judged like its card, wherever it is: its pin and its gold card agree.
    if (moved) {
      // Judged from the walker's fix to the reported spot, every time (not remembered with the walking-radius answers):
      // the 10 m line is finer than the memo's 15 m hysteresis.
      const fix = typeof hasRealLocation === "function" && hasRealLocation() ? communityFixLatLon() : null;
      inReach = Boolean(fix) && distanceMetres(fix.latitude, fix.longitude, entry.lat, entry.lon) <= COMMUNITY_NEAR_METRES;
    } else if (!openCard) {
      communityHighValueSyncReach(memo);
      inReach = communityHighValueInReach(memo, place);
    }
  }
  const kind = communityHighValueKind({
    enabled: true,
    target,
    loaded: communityOverlay.generatedAt > 0,
    entry,
    reported: moved ? Boolean(communityMovedMine(memo.local, target)) : Boolean(memo.local[target]),
    inReach,
    conflicted: communityIsConflicted(target),
  });
  // A brand-new walker (no points, no reports on this device) would see "Not checked yet" on every row and pin: the cue
  // is held back there until they have taken part. The tree's own card (no place, or the open card) still explains it.
  if (kind === "unchecked" && place !== undefined && !openCard) {
    if (memo.newUser === null) {
      const score = communityReadScore();
      memo.newUser = Object.keys(memo.local).length === 0 && !(score && score.points > 0);
    }
    if (memo.newUser) return "";
  }
  return kind;
}

// "unchecked", "second", "moved" or "" for a register tree, by identity.
function communityTreeKind(tree) {
  if (!tree) return "";
  // Notice a moved walker or a changed radius first: it replaces the per-tree answers.
  communityHighValueSyncReach(communityHighValueMemo);
  const kinds = communityHighValueMemo.kinds;
  const shared = communityOverlay.entries && communityOverlay.entries[communityTreeTarget(tree)];
  // A moved tree's answer follows the walker's distance to the reported spot, so it is never remembered.
  if (communityIsMovedEntry(shared)) return communityHighValueKindForTarget(communityTreeTarget(tree), tree);
  let kind = kinds.get(tree);
  if (kind === undefined) {
    kind = communityHighValueKindForTarget(communityTreeTarget(tree), tree);
    kinds.set(tree, kind);
  }
  return kind;
}

// The cue on a register tree's own pin. A moved tree's gold marks the reported spot (communityMovedOffers), never
// the official pin, which stays as the register has it.
function communityTreeHighValue(tree) {
  const kind = communityTreeKind(tree);
  return kind === "moved" ? "" : kind;
}

// The same for the tree that is selected (its check card is open or the walker is heading to it): its pin keeps the
// cue the card carries, so position does not take it away, but the adventure tree is still plain. Memo hits only.
function communitySelectedTreeHighValue(tree) {
  if (!tree) return "";
  const kinds = communityHighValueMemo.openKinds;
  let kind = kinds.get(tree);
  if (kind === undefined) {
    kind = communityHighValueKindForTarget(communityTreeTarget(tree), tree, true);
    kinds.set(tree, kind);
  }
  return kind === "moved" ? "" : kind;
}

// The quiet opposite of the high-value cue: a register tree the community has confirmed (two or more agreeing
// verifies: overlay entry `s: "confirmed"`). Pure of position and of this device's reports. Never without Community on
// and a loaded overlay (absence of data says nothing), and never on the first-location adventure tree's unselected pin (`selected` lifts that, as for the gold cue).
// A confirmed entry is neither moved nor questioned and never carries a gold cue (those need an unchecked or verified-once
// entry), so `s === "confirmed"` alone keeps the two cues apart. Memoised by tree object like the kinds above (forgotten in communityHighValueChanged), so the draw loop reads no storage.
function communityTreeConfirmed(tree, selected = false) {
  if (!tree) return false;
  const memo = communityHighValueMemo;
  const cache = selected ? memo.openConfirmed : memo.confirmed;
  let confirmed = cache.get(tree);
  if (confirmed === undefined) {
    const target = communityTreeTarget(tree);
    const entry = communityOverlay.entries && target ? communityOverlay.entries[target] : undefined;
    confirmed = false;
    if (entry && entry.s === "confirmed" && communityOverlay.generatedAt > 0 && communityEnabled()) {
      if (!selected && memo.adventure === null) {
        const active = typeof treeAdventureActiveTarget === "function" ? treeAdventureActiveTarget() : null;
        memo.adventure = active && active.target ? active.target : "";
      }
      confirmed = selected || memo.adventure !== target;
    }
    cache.set(tree, confirmed);
  }
  return confirmed;
}

// Something the answer depends on changed: forget what was worked out and repaint the map, so a glow
// appears or goes without waiting for a pan.
function communityHighValueChanged() {
  communityHighValueMemo = communityHighValueFreshMemo();
  communityMovedInvalidate();
  if (typeof requestDraw === "function") requestDraw();
}

// Under a tree's visit stamp: one line while verifying it can still earn this walker a coin, which is while Community is on
// and this device has no report on the tree (the check card promises points on the same terms). A place earns nothing
// for verifying, so it never gets one. Kept in step by communityRefreshStatusSlots.
function communityCanEarnVerifyCoin(target, local) {
  return Boolean(target) && communityEnabled() && !(local || communityReadLocal())[target];
}
// What a verify of this tree pays right now, the figure its check card states (communityPointsText).
function communityVerifyEarnPoints(target) {
  const payout = communityPayoutKind(target);
  const adventure = typeof treeAdventureTargetIsActive === "function" && treeAdventureTargetIsActive(target);
  return adventure ? communityAdventurePoints(payout) : communityVerifyPoints(payout);
}
function communityVisitEarnInnerHtml(points) {
  return `Verify this to earn ${pointsCurrencyEarnHtml(points, { prefix: false })}`;
}
function communityVisitEarnHtml(tree) {
  const target = communityTreeTarget(tree);
  if (!target) return "";
  const points = communityVerifyEarnPoints(target);
  return `<span class="visit-stamp-note visit-stamp-earn" data-earn-target="${escapeHtml(target)}" data-earn-points="${points}"${communityCanEarnVerifyCoin(target) ? "" : " hidden"}>${communityVisitEarnInnerHtml(points)}</span>`;
}

// "verified", "reported" (any other status: the same split as the clue's positive and problem variants) or "".
function communityNearestRowState(target, localReports) {
  if (!target || !communityEnabled()) return "";
  const mine = (localReports || communityReadLocal())[target];
  if (!mine || !mine.status) return "";
  return communityStatusRowState(mine.status);
}

// The one status split behind the ring on a Nearby row and on a Your Finds tile: "verified" for a verify or a
// confirm, "reported" for any other status, "" for none.
function communityStatusRowState(status) {
  if (!status) return "";
  return communityStatusIsPositive(status) ? "verified" : "reported";
}

// A report that says "yes, this is right": a verify, a place confirmation, or a confirmation at a moved tree's reported spot.
function communityStatusIsPositive(status) {
  return communityIsVerifyStatus(status) || status === "OPEN_CONFIRMED" || status === "MOVED_CONFIRMED";
}

function communityRefreshStatusSlots() {
  communitySyncMovedPositions();
  // Whatever just changed (the overlay, a report, the gate, the account), the high-value answers are redone.
  communityHighValueChanged();
  const slotLocal = communityReadLocal();
  communityLiveAll(".visit-stamp-earn").forEach((line) => {
    line.hidden = !communityCanEarnVerifyCoin(line.dataset.earnTarget, slotLocal);
    // The amount follows the overlay and the adventure, like the card's.
    const points = String(communityVerifyEarnPoints(line.dataset.earnTarget));
    if (line.dataset.earnPoints !== points) {
      line.dataset.earnPoints = points;
      line.innerHTML = communityVisitEarnInnerHtml(Number(points));
    }
  });
  communityLiveAll(".nearest-community-slot").forEach((slot) => {
    const place = { latitude: slot.dataset.communityClueLat, longitude: slot.dataset.communityClueLon };
    const here = slot.dataset.communityClueReported === "1";
    const html = communityNearestClueInnerHtml(slot.dataset.communityClueTarget, slotLocal, place, here);
    if (slot.innerHTML !== html) slot.innerHTML = html;
    const row = slot.closest(".nearest-item");
    if (row) {
      const target = slot.dataset.communityClueTarget;
      const rowState = communityNearestRowState(target, slotLocal);
      row.classList.toggle("is-verified", rowState === "verified");
      row.classList.toggle("is-reported", rowState === "reported");
      const kind = !rowState && target.startsWith("tree:") ? communityRowKind(target, place, here) : "";
      row.classList.toggle("is-high-value", Boolean(kind));
      row.classList.toggle("is-moved-offer", kind === "moved");
    }
  });
  // A tree's check card carries the high-value border and sentence: redo it only if its state changed.
  const cardLocal = communityReadLocal();
  const staleCard = communityLiveAll(".community-check[data-community-target]").some((section) => section.dataset.kind !== "place"
    && !section.dataset.pending && ((section.dataset.hv || "") !== communityCardHighValue(section.dataset.communityTarget, section.dataset.adventure === "1", cardLocal)
      || (section.dataset.payout || "") !== communityPayoutKind(section.dataset.communityTarget)));
  if (staleCard) communityRefreshSections({ keepOpenForms: true });
  // A tree detail can be rendered before the optimistic report has been written (or while the
  // feature gate is finishing). Keep the header slot in sync with the place flow so a newly
  // reported tree never leaves its status stranded in the check card.
  communityLiveAll(".community-check:not(.community-check-place)[data-community-target]").forEach((section) => {
    const target = section.dataset.communityTarget;
    if (!communityVerifiedChipHtml(target)) return;
    const detailHost = section.closest(".tree-detail") || section.parentElement;
    const topActions = detailHost && detailHost.querySelector(".detail-top-row .detail-top-actions");
    if (!topActions) return;
    let chipSlot = [...topActions.querySelectorAll(".community-verified-slot")]
      .find((slot) => slot.dataset.verifiedTarget === target);
    if (!chipSlot) {
      chipSlot = document.createElement("span");
      chipSlot.className = "community-verified-slot";
      chipSlot.dataset.verifiedTarget = target;
      const pointerSlot = topActions.querySelector(".community-pointer-slot");
      topActions.insertBefore(chipSlot, pointerSlot ? pointerSlot.nextSibling : topActions.firstChild);
    }
    let detailSlot = [...detailHost.querySelectorAll(".community-verified-detail-slot")]
      .find((slot) => slot.dataset.verifiedTarget === target);
    if (!detailSlot) {
      detailSlot = document.createElement("div");
      detailSlot.className = "community-verified-detail-slot";
      detailSlot.dataset.verifiedTarget = target;
      const usualSlot = detailHost.querySelector(".community-slot-usual");
      detailHost.insertBefore(detailSlot, usualSlot && usualSlot.parentElement === detailHost ? usualSlot : null);
    }
  });
  communityLiveAll(".community-verified-slot").forEach((slot) => {
    slot.innerHTML = communityVerifiedChipHtml(slot.dataset.verifiedTarget);
  });
  communityLiveAll(".community-verified-detail-slot").forEach((slot) => {
    slot.innerHTML = communityVerifiedDetailHtml(slot.dataset.verifiedTarget);
  });
  communityRefreshMovedBlocks();
  communityRefreshMovedOffers();
}

// The trees on offer at a reported spot are listed in the Nearby list where people say they are, so when that set
// changes (the overlay arrives, a report is written) a list that is on screen is drawn again.
let communityMovedStampSeen = "";
function communityRefreshMovedOffers() {
  const stamp = communityMovedOfferStamp();
  if (stamp === communityMovedStampSeen) return;
  communityMovedStampSeen = stamp;
  if (typeof isOverviewScreenActive === "function" && isOverviewScreenActive() && typeof selectOverview === "function") selectOverview();
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    const chip = event.target && event.target.closest ? event.target.closest(".community-verified-chip") : null;
    if (!chip) return;
    const detail = chip.closest(".detail-top-row").parentElement.querySelector(".community-verified-detail-slot .community-verified-detail, .community-place-status-detail-slot .community-verified-detail");
    if (!detail) return;
    const open = chip.getAttribute("aria-expanded") !== "true";
    chip.setAttribute("aria-expanded", String(open));
    detail.classList.toggle("is-open", open);
  });
}

function communityChoiceHtml(choice, chosen) {
  const attrs = `data-action="community-report" data-status="${choice.status}"${choice.needsPosition ? ' data-needs-position="1"' : ""}`;
  const copy = `<span class="community-verify-copy"><strong>${escapeHtml(choice.label)}</strong>${choice.hint ? `<small>${escapeHtml(choice.hint)}</small>` : ""}</span>`;
  if (choice.status === "VERIFIED") {
    return `<button class="community-verify${chosen ? " is-chosen" : ""}" type="button" ${attrs}>${communityIcon(choice.icon, "community-icon community-verify-icon")}${copy}</button>`;
  }
  return `<button class="community-chip${chosen ? " is-chosen" : ""}" type="button" ${attrs}><span class="community-chip-icon">${communityIcon(choice.icon)}</span><span class="community-chip-label"><strong>${escapeHtml(choice.label)}</strong>${choice.hint ? `<small>${escapeHtml(choice.hint)}</small>` : ""}</span></button>`;
}

// "Something not right?" is a disclosure: the alternatives stay folded until asked for (or while changing an
// earlier answer), so the one-tap verify is the whole card at rest.
function communityMoreHtml(choicesHtml, open, leadHtml = "") {
  return `<button type="button" class="community-or community-more" data-action="community-more" aria-expanded="${open}"><span>Something not right?</span>${communityIcon("chevron")}</button>
      <div class="community-choices"${open ? "" : " hidden"}>${leadHtml}${choicesHtml}</div>`;
}

function communityToggleMore(button) {
  const section = button.closest(".community-check");
  const choices = button.nextElementSibling;
  if (!section || !choices) return;
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  choices.hidden = !open;
  if (open) section.dataset.more = "1"; else delete section.dataset.more;
  communitySchedulePresentation();
}

// How far the reader is from a tree, for the "you need to be close to earn points" note. A check only
// earns points when it is made within COMMUNITY_NEAR_METRES (the server's NEAR_METRES) of the tree, but
// reporting from anywhere is allowed.
const COMMUNITY_NEAR_METRES = 10;
const COMMUNITY_MOVED_REACH_METRES = 30; // the server's MOVED_TO_REPORTED_METRES: the fix must be this close to the claimed spot
const COMMUNITY_OFFSET_TOO_FAR = `You're more than ${COMMUNITY_MOVED_REACH_METRES}m from the pin. Use “I'm standing next to this tree” instead.`;

function communityRange(lat, lon) {
  if (!(typeof hasRealLocation === "function" && hasRealLocation()) || !Number.isFinite(lat) || !Number.isFinite(lon)) return { state: "none" };
  const here = communityFixLatLon();
  const metres = distanceMetres(here.latitude, here.longitude, lat, lon);
  return { state: metres <= COMMUNITY_NEAR_METRES ? "near" : "far", metres };
}

// Where the reader is for distance purposes. The You marker eases toward each fix (js/location-smoothing.js),
// so while it is still gliding the fix itself is the truer position and the card should not trail it.
function communityFixLatLon() {
  const raw = state.rawUserLocation;
  return state.locationGlide && raw && Number.isFinite(raw.latitude) && Number.isFinite(raw.longitude) ? raw : state.userLocation;
}

// The points a check earns, given where it was made (server rules: community-points.js). A verify
// earns 1 now and 1 more when someone else confirms; a "this is wrong" report earns 2 only if others
// agree; nothing counts from outside the zone.
function communityPointsPhrase(n) {
  return pointsCurrencyPhrase(n);
}

// What a verify earns right away. A tree one other person has already verified pays the confirmation point at
// once (the server pays it whenever a different person's near verify exists), so it is verify plus verifyConfirmed.
// A tree nobody has checked ("first") pays the verify point plus the first-check coin.
function communityVerifyPoints(payout = "") {
  return COMMUNITY_POINTS.verify + (payout === "second" ? COMMUNITY_POINTS.verifyConfirmed : 0) + (payout === "first" || payout === "unchecked" ? COMMUNITY_POINTS.firstCheck : 0);
}

// The most a check on a high-value tree could earn: the verify point plus the confirmation point.
// A tree nobody has checked adds the first-check coin.
function communityMaxVerifyPoints(highValue = "") {
  return COMMUNITY_POINTS.verify + COMMUNITY_POINTS.verifyConfirmed + (highValue === "unchecked" ? COMMUNITY_POINTS.firstCheck : 0);
}

// What the first-location adventure's verify pays: its own reward, plus the first-check coin on a tree nobody has checked.
function communityAdventurePoints(payout = "") {
  return COMMUNITY_POINTS.adventure + (payout === "first" || payout === "unchecked" ? COMMUNITY_POINTS.firstCheck : 0);
}

// Small point counts in words for the card's plain sentences ("one point", "two points"); larger ones stay digits.
function communityPointsWords(n) {
  const words = { 1: "one", 2: "two", 3: "three" };
  return `${words[n] || n} ${pointsCurrencyWord(n)}`;
}

// The plain sentences on a tree's check card, built from the overlay state ("unchecked", "second" = verified once,
// "confirmed") and the walker's tier. Within range ("near") the walking instruction is dropped; otherwise (far,
// approaching) it states the 10 m rule. The numbers come from COMMUNITY_POINTS and agree with the range note and chip.
function communityHighValueNote(highValue, tier = "", html = false) {
  const text = communityHighValueNoteText(highValue);
  return html ? communityCoinPointsHtml(escapeHtml(text)) : text;
}

function communityHighValueNoteText(highValue) {
  // One short line for every tier: where the walker stands is said by the range line, so this only says what verifying is worth.
  if (highValue === "unchecked") {
    const [more] = communityPointsWords(COMMUNITY_POINTS.verifyConfirmed).split(" ");
    return `Be the first to check this tree: earn ${communityPointsWords(communityVerifyPoints("first"))}. ${more[0].toUpperCase()}${more.slice(1)} more once another person confirms.`;
  }
  if (highValue === "second") return `Checked by one person. Earn ${communityPointsWords(communityVerifyPoints("second"))}.`;
  if (highValue === "review") return COMMUNITY_OUTCOME_TEXT.review;
  if (highValue === "confirmed") return `Already verified. You can still earn ${communityPointsWords(communityVerifyPoints("second"))}.`;
  return "";
}

// Which sentence a tree's card carries: the high-value kind, "confirmed" for a confirmed tree (it pays but does
// not glow), or "review" for one whose reports disagree. Never on the adventure tree or a tree this device has reported on.
function communityCardNoteKind(target, adventure, local, highValue) {
  if (adventure || (local && local[target])) return "";
  if (highValue) return highValue;
  if (communityIsConflicted(target)) return "review";
  // Whatever pays the first-check coin says so, even beyond the walking radius or with the gold cue off.
  if (communityPayoutKind(target) === "first") return "unchecked";
  const entry = communityOverlay.generatedAt > 0 && communityOverlay.entries && communityOverlay.entries[target];
  return entry && entry.s === "confirmed" ? "confirmed" : "";
}

// `payout` is what communityPayoutKind says the verify earns; it defaults to the high-value kind, which agrees with it
// except for a tree others have already confirmed (it pays two but carries no cue).
function communityPointsText(status, rangeState, adventure = false, highValue = "", payout = highValue) {
  const paysAdventure = adventure && (!status || communityIsVerifyStatus(status));
  const paysVerify = !status || communityIsVerifyStatus(status);
  if (rangeState !== "near") {
    // Out of range a check earns nothing yet, which reads as a put-down; say what arriving is worth instead.
    const worth = paysAdventure ? communityPointsPhrase(communityAdventurePoints(payout))
      : paysVerify ? communityPointsPhrase(communityVerifyPoints(payout))
      : `up to ${communityPointsPhrase(COMMUNITY_POINTS.correction)}`;
    return `Worth ${worth} when you're within ${COMMUNITY_NEAR_METRES}m`;
  }
  if (paysAdventure) return `You'll get ${communityPointsPhrase(communityAdventurePoints(payout))} from this adventure`;
  if (paysVerify) return `You'll get ${communityPointsPhrase(communityVerifyPoints(payout))} from this check`;
  return `You'll get up to ${communityPointsPhrase(COMMUNITY_POINTS.correction)} from this check`;
}

// The "+N" chip that goes with communityPointsText: what the check earns right now.
function communityPointsChipFor(status, rangeState, highValue = "", payout = highValue) {
  if (rangeState !== "near") return communityPointsChipHtml(0);
  return !status || communityIsVerifyStatus(status) ? communityPointsChipHtml(communityVerifyPoints(payout)) : communityPointsChipHtml(COMMUNITY_POINTS.correction, { upTo: true });
}

// On a high-value tree the card's own sentence carries the points, so a near verify's note only says where the
// walker is; everything else (far, a problem report, the adventure) keeps its points line.
function communityRangeNoteText(status, rangeState, adventure, highValue, payout = highValue) {
  if (highValue && !adventure && (!status || communityIsVerifyStatus(status))) {
    if (rangeState === "near") return `You're within ${COMMUNITY_NEAR_METRES}m of this tree`;
    if (rangeState === "far") return ""; // the distance and the walking instruction carry it (communityDistanceHtml)
    if (rangeState === "none") return `Turn on location. Walk within ${COMMUNITY_NEAR_METRES}m to earn ${POINTS_CURRENCY.plural}.`;
  }
  return communityPointsText(status, rangeState, adventure, highValue, payout);
}

// A MOVED correction counts from wherever the walker stands (their accurate fix is the evidence), so it
// is never "outside the zone".
function communityRangeFor(lat, lon, status) {
  if (status === "MOVED") return { state: "near" };
  const range = communityRange(lat, lon);
  return status === "VERIFIED_OFFSET" && range.metres <= COMMUNITY_MOVED_REACH_METRES ? { ...range, state: "near" } : range;
}

// True while the selected tree's arrival line (js/arrival.js) is on screen and the walker is within range.
function communityArrivalLineShowing(rangeState) {
  return rangeState === "near" && typeof arrivalLineShowingForTree === "function" && arrivalLineShowingForTree();
}

// A pin-off check from beyond the near zone verifies the tree but earns no adventure reward (server rule).
function communityAdventurePays(adventure, lat, lon, status) {
  return adventure && !(status === "VERIFIED_OFFSET" && communityRange(lat, lon).state !== "near");
}

function communityRangeNoteHtml(lat, lon, status, adventureTree = false, highValue = "", payout = highValue) {
  const adventure = communityAdventurePays(adventureTree, lat, lon, status);
  const range = communityRangeFor(lat, lon, status);
  const arrived = communityArrivalLineShowing(range.state);
  const key = `${range.state}|${status || ""}|${highValue}|${payout}|${arrived ? "arrived" : ""}${adventureTree && !adventure ? "|beyond" : ""}`;
  // The arrival line already says "You've arrived": the card does not repeat "you're within 10m" under it.
  const text = arrived && highValue && !adventure && (!status || communityIsVerifyStatus(status)) && range.state === "near" ? "" : communityRangeNoteText(status, range.state, adventure, highValue, payout);
  // Outside the zone the note also carries the live distance. It is shown while approaching (the card
  // header says it already when the card is quiet) and patched in place on every fix.
  const showsDistance = range.state === "far" || (range.state === "near" && !highValue && !arrived && Number.isFinite(range.metres));
  // A high-value far note has no sentence of its own: the distance and the walking line (with the locate icon) are all it holds,
  // and the quiet row says the same while the card is far, so it is hidden then (css/inspector.css).
  const walkOnly = range.state === "far" && !text;
  const distance = showsDistance ? `<span class="community-range-distance" data-community-distance="tree"${walkOnly ? ' data-lines-icon="1"' : ""} data-lines-text="${escapeHtml(communityDistanceText(range.metres, "tree"))}">${communityLinesHtml(communityDistanceText(range.metres, "tree"), walkOnly)}</span>` : "";
  if (!text && !distance && !walkOnly) return `<div class="community-range community-range-${range.state}" data-range-key="${key}" hidden></div>`;
  if (walkOnly) return `<div class="community-range community-range-far community-range-walk" data-range-key="${key}"><div>${distance}</div></div>`;
  return `<div class="community-range community-range-${range.state}" data-range-key="${key}">${communityIcon(range.state === "near" ? "check" : "locate")}<div><strong>${communityCoinPointsHtml(escapeHtml(text))}</strong>${distance}</div></div>`;
}

// Called with each GPS fix so the note follows the reader as they walk up to the tree. The note is only
// rebuilt when what it says changes (inside or outside the zone, or the points); the distance inside it
// is patched in place by communityPatchDistance.
function communityUpdateRangeNotes() {
  const local = communityReadLocal();
  communityLiveAll(".community-check[data-community-target]").forEach((section) => {
    const note = section.querySelector(".community-range");
    if (!note || section.dataset.kind === "place") return;
    const chosen = section.querySelector(".is-chosen");
    const lat = Number(section.dataset.lat);
    const lon = Number(section.dataset.lon);
    const status = chosen ? chosen.dataset.status : null;
    const highValue = communityCardSentenceKind(section.dataset.adventure === "1", communityCardHighValue(section.dataset.communityTarget, section.dataset.adventure === "1", local));
    const payout = communityPayoutKind(section.dataset.communityTarget);
    const rangeState = communityRangeFor(lat, lon, status).state;
    const beyond = section.dataset.adventure === "1" && !communityAdventurePays(true, lat, lon, status);
    const key = `${rangeState}|${status || ""}|${highValue}|${payout}|${communityArrivalLineShowing(rangeState) ? "arrived" : ""}${beyond ? "|beyond" : ""}`;
    if (note.dataset.rangeKey !== key) note.outerHTML = communityRangeNoteHtml(lat, lon, status, section.dataset.adventure === "1", highValue, payout);
  });
}

// "You reported: ..." as one quiet line; the thank-you and points detail opens on demand.
function communityMineHtml(title, status, adventure = false) {
  const confirmed = communityStatusIsPositive(status);
  const icon = COMMUNITY_STATUS_ICON[status] || (confirmed ? "check" : "alert");
  const reviewNote = !confirmed && (status === "CLOSED" || status === "MOVED" || status === "RENAMED" || status === "DETAILS_CHANGED" || status === "WRONG_CATEGORY")
    ? "A person will review this"
    : "";
  const placeConfirmedNote = status === "OPEN_CONFIRMED" ? "You have verified this location" : "";
  return `<div class="community-mine community-mine-compact community-local-status${confirmed ? " community-local-status-confirmed" : " community-local-status-problem"}${status === "OPEN_CONFIRMED" ? " community-place-confirmed-marker" : ""}">
      <div class="community-place-status-summary"><span class="community-mine-icon">${communityIcon(icon)}</span><span class="community-place-status-copy"><strong>${placeConfirmedNote || "Your report"}</strong><small>You reported: ${escapeHtml(title)}</small>${adventure && confirmed ? `<small>Adventure complete · +${communityPointsPhrase(COMMUNITY_POINTS.adventure)}</small>` : ""}${reviewNote ? `<small>${reviewNote}</small>` : ""}</span></div>
      <button class="community-link" type="button" data-action="community-change">Change</button>
    </div>`;
}

// What the correction action says under its label: its own line while there is a good fix, otherwise what to
// do about the fix. The action stays visible either way; it only submits with a good fix.
function communityCorrectionHint() {
  const fix = communityCurrentFix();
  if (fix.ok) return COMMUNITY_MOVED_CHOICE.hint;
  if (fix.reason === "none") return "Turn on location, then stand next to the tree";
  if (fix.reason === "poor") return `Waiting for a more accurate GPS fix (now ${Math.round(fix.accuracy)}m)`;
  return "Waiting for a more accurate GPS fix";
}

// Available from any distance: the walker's own accurate position is the evidence, not closeness to the listed spot.
function communityCorrectionHtml(chosen) {
  const choice = COMMUNITY_MOVED_CHOICE;
  const ready = communityCurrentFix().ok;
  return `<p class="community-correct-lead">The tree isn't where the map says?</p><button class="community-chip community-correct${chosen ? " is-chosen" : ""}" type="button" data-action="community-report" data-status="${choice.status}" data-needs-position="1" data-community-correct${ready ? "" : ' aria-disabled="true"'}><span class="community-chip-icon">${communityIcon(choice.icon)}</span><span class="community-chip-label"><strong>${escapeHtml(choice.label)}</strong><small data-community-correct-hint>${escapeHtml(communityCorrectionHint())}</small></span></button>`;
}

// Follows each fix so the action's line and state always match what a tap would do.
function communityUpdateCorrections() {
  if (typeof nearbyMissingUpdateLocation === "function") nearbyMissingUpdateLocation();
  const ready = communityCurrentFix().ok;
  const hint = communityCorrectionHint();
  communityLiveAll("[data-community-correct]").forEach((button) => {
    if (ready) button.removeAttribute("aria-disabled"); else button.setAttribute("aria-disabled", "true");
    const line = button.querySelector("[data-community-correct-hint]");
    if (line && line.textContent !== hint) line.textContent = hint;
  });
}

// No tree choice carries a note, so anything else (a wrong species, say) is described in the page's own
// problem form, which is otherwise hidden while the check card is there (css/inspector.css).
function communityDescribeLinkHtml() {
  return `<button class="community-link community-describe" type="button" data-action="community-describe">Something else wrong? Describe it</button>`;
}

function communityDescribeProblem(button) {
  const wrapper = button.closest(".tree-detail")?.querySelector(":scope > .report-issue");
  if (!wrapper) return;
  const toggle = wrapper.querySelector("[data-action='report-issue']");
  if (toggle) {
    wrapper.dataset.fromCheck = "1";
    toggleLocationIssueForm(toggle);
  } else {
    wrapper.querySelector(".report-textarea")?.focus();
  }
  wrapper.scrollIntoView({ block: "nearest" });
}

function communitySectionInnerHtml(target, editing, lat, lon, more = false, adventure = false, tier = "") {
  const local = communityReadLocal()[target];
  const remote = communityOverlay.entries[target];
  const adventureCheck = adventure || Boolean(local && local.adventure);
  if (local && !editing) {
    return `${communityBadgeHtml(remote)}${communityMineHtml(COMMUNITY_STATUS_TEXT[local.status] || local.status, local.status, Boolean(local.adventure))}${communityDescribeLinkHtml()}`;
  }
  const [primary, ...others] = COMMUNITY_TREE_CHOICES;
  const chosen = local ? local.status : null;
  const highValue = communityCardHighValue(target, adventureCheck, local ? { [target]: local } : {});
  // The plain verification sentence sits under the Verify action it explains.
  const noteKind = communityCardNoteKind(target, adventureCheck, local ? { [target]: local } : {}, highValue);
  const sentenceKind = communityCardSentenceKind(adventureCheck, highValue);
  const note = noteKind ? `<p class="community-high-value-note community-verify-note">${communityHighValueNote(noteKind, tier, true)}</p>` : "";
  return `${communityBadgeHtml(remote)}
      ${communityChoiceHtml(primary, chosen === primary.status)}
      ${note}
      ${communityMoreHtml(`${others.map((c) => communityChoiceHtml(c, chosen === c.status)).join("")}${communityDescribeLinkHtml()}`, Boolean(local) || more, communityCorrectionHtml(chosen === COMMUNITY_MOVED_CHOICE.status))}
      ${communityRangeNoteHtml(lat, lon, chosen, adventureCheck, sentenceKind, communityPayoutKind(target))}
      <p class="report-note community-status" aria-live="polite"></p>`;
}

// --- The check card by proximity ---
// A walker far from a tree or place sees a quiet one-line disclosure; approaching, the full card; at the
// location (tree 10 m, place 40 m) the card is promoted to the top of the detail. Exactly one of the two
// slots holds the card, and the other always holds a pointer to it while the check is unanswered: a chip
// in the top row when the card is lower down, a placeholder row in the usual slot when it is at the top.

const COMMUNITY_APPROACH_METRES = 150;        // inside this the quiet row opens out into the full card
const COMMUNITY_APPROACH_EXIT_METRES = 180;   // ...and it only goes quiet again beyond this
const COMMUNITY_PLACE_NEAR_METRES = 40;       // places are buildings, and GPS is poor beside them
const COMMUNITY_NEAR_EXIT_MARGIN_METRES = 8;  // once at the location, stay there until this much further out
const COMMUNITY_CARD_MOTION_MS = 280;
const COMMUNITY_CARD_EASE = "cubic-bezier(0.22, 0.8, 0.24, 1)";
const COMMUNITY_CARD_IDLE_MS = 8000;           // focus left on Verify by a tap stops blocking a move after this long untouched
const COMMUNITY_CARD_PRESS_HOLD_MAX_MS = 30000;   // a press with no release seen stops freezing the card after this
const COMMUNITY_CARD_PRESS_QUIET_MS = 1500;   // a press on the card or its pointers freezes its position this long
const COMMUNITY_HINT_GAP_MS = 30000;          // the verify cue replays at most this often
const COMMUNITY_NUDGE_PULSE_MS = 2600;

function communityNearMetres(kind) {
  return kind === "place" ? COMMUNITY_PLACE_NEAR_METRES : COMMUNITY_NEAR_METRES;
}

// The tier of an unanswered check, with no DOM: "far", "approaching" or "near". `previous` is the tier
// last computed for this card (hysteresis, so GPS jitter at an edge cannot flap it); `metres` is the
// distance, or nothing when there is no real location. `accurate` is whether the fix is good enough to
// stand at a tree (the nudge's rule): without it a card is never promoted to near, but one already near
// stays near (only distance past the exit margin demotes it).
function communityProximityTier(previous, metres, kind = "tree", accurate = true) {
  if (!Number.isFinite(metres)) return "far";
  const near = communityNearMetres(kind);
  if (metres <= near) return accurate || previous === "near" ? "near" : "approaching";
  if (previous === "near" && metres <= near + COMMUNITY_NEAR_EXIT_MARGIN_METRES) return "near";
  const awake = previous === "near" || previous === "approaching";
  return metres <= (awake ? COMMUNITY_APPROACH_EXIT_METRES : COMMUNITY_APPROACH_METRES) ? "approaching" : "far";
}

function communityMetresTo(lat, lon) {
  const range = communityRange(lat, lon);
  return range.state === "none" ? null : range.metres;
}

// The tier a card opens in (no history yet); "" when the check is already answered.
function communityInitialTier(target, lat, lon, kind) {
  if (communityReadLocal()[target]) return "";
  return communityProximityTier("far", communityMetresTo(lat, lon), kind, communityCurrentFix().ok);
}

// A tree's distance says why it matters: a check has to be made within COMMUNITY_NEAR_METRES to count. Lines are
// separated by "\n": a far tree gives the distance, then the walking instruction, each on its own line.
// Too far to walk (tooFarToWalk, js/nav.js) none of these lines gives a figure.
function communityDistanceText(metres, kind = "place", checkpoint = false) {
  if (!Number.isFinite(metres)) return "";
  if (typeof tooFarToWalk === "function" && tooFarToWalk()) {
    if (kind !== "tree") return WALK_TOO_FAR_LABEL;
    return `${WALK_TOO_FAR_LABEL}\nWalk within ${COMMUNITY_NEAR_METRES}m to verify`;
  }
  if (kind !== "tree") return `${formatDistance(metres)} away`;
  // On a walk checkpoint the Verify box says what the walker does: tick it within range, then press Verify for the coins.
  if (checkpoint) return metres <= COMMUNITY_NEAR_METRES ? `Within ${COMMUNITY_NEAR_METRES}m. Press Verify for the coins.` : `${formatDistance(metres)} away\nWalk within ${COMMUNITY_NEAR_METRES}m to tick it, then press Verify for the coins`;
  return metres <= COMMUNITY_NEAR_METRES ? `Within ${COMMUNITY_NEAR_METRES}m. You can verify it now.` : `${formatDistance(metres)} away\nWalk within ${COMMUNITY_NEAR_METRES}m to verify`;
}

// The supporting line of the far row. Verifying works from anywhere; only a tree's point needs closeness.
function communityQuietSub(metres, kind = "tree", highValue = "") {
  if (kind === "place") {
    if (typeof tooFarToWalk === "function" && tooFarToWalk()) return "Confirm it when you visit";
    return Number.isFinite(metres) ? `${formatDistance(metres)} away \u00b7 confirm it when you visit` : "Turn on location to see how far it is";
  }
  return Number.isFinite(metres) ? communityDistanceText(metres, "tree") : `Turn on location to earn ${POINTS_CURRENCY.plural}`;
}

// Text lines as unbroken block lines; the walking line (the second of two) can lead with the locate icon.
function communityLinesHtml(text, icon = false) {
  if (!text) return "";
  const lines = String(text).split("\n");
  if (lines.length === 1) return escapeHtml(lines[0]); // one sentence wraps as it needs to; only the two-line distance is held unbroken
  return lines.map((line, i) => (i === 1
    ? `<span class="community-sub-line community-sub-walk">${icon ? communityIcon("locate") : ""}${escapeHtml(line)}</span>`
    : `<span class="community-sub-line">${escapeHtml(line)}</span>`)).join("");
}

// Patch an element's lines in place, rebuilding only when the text changed.
function communitySetLines(el, text) {
  if (!el || el.dataset.linesText === text) return;
  el.dataset.linesText = text;
  el.innerHTML = communityLinesHtml(text, el.dataset.linesIcon === "1");
}

// The small chip in the top row that leads to the card while it is lower down.
function communityPointerSlotHtml(target, kind, tier) {
  const shown = tier === "far" || tier === "approaching";
  const label = `Check this ${kind === "place" ? "place" : "tree"}: go to the check`;
  return `<span class="community-pointer-slot${shown ? " is-shown" : ""}" data-pointer-for="${escapeHtml(target)}"><span class="community-pointer-inner"><button type="button" class="community-check-pointer" data-action="community-goto-check" aria-label="${escapeHtml(label)}">${communityIcon("shield")}<span class="community-check-pointer-label">Check</span></button></span></span>`;
}

// The row left in the usual slot while the card is promoted: the far row's call to action, pointing up to the card.
function communityPlaceholderHtml(target, tier, kind = "tree", adventure = false) {
  const noun = kind === "place" ? "place" : "tree";
  return `<div class="community-placeholder${tier === "near" ? " is-shown" : ""}" data-placeholder-for="${escapeHtml(target)}"><div class="community-placeholder-inner"><button type="button" class="community-row-btn community-placeholder-btn" data-action="community-goto-check"><span class="community-head-icon">${communityIcon("shield")}</span><span class="community-quiet-copy"><strong class="community-quiet-title">${adventure ? "A tree worth finding" : `Help check this ${noun}`}</strong><small>You're at the ${noun}</small></span>${communityIcon("chevron", "community-icon community-quiet-chevron")}</button></div></div>`;
}

// The folded row shows only the most a check could earn, as the gold points chip; the sentence waits for the open card.
// It leads the sub-row so it can float to the right of the first line of the distance reason (css/inspector.css).
function communityHighValueMaxChipHtml(highValue) {
  if (!highValue) return "";
  const chip = pointsCurrencyEarnHtml(communityMaxVerifyPoints(highValue), { upTo: highValue === "unchecked", className: "community-points-chip", coinHtml: communityPointsCoinShimmerHtml() });
  return `<span class="community-high-value-lead">${chip}</span>`;
}

// Put the chip in, or take it out, and keep the folded row's supporting line in step with the card.
function communitySyncHighValueLead(section, highValue, noteKind = highValue) {
  const quiet = section.querySelector(".community-quiet-subrow");
  if (quiet) {
    const old = quiet.querySelector(".community-high-value-lead");
    if (old) old.remove();
    if (highValue) quiet.insertAdjacentHTML("afterbegin", communityHighValueMaxChipHtml(highValue));
  }
  const quietSub = section.querySelector("[data-community-sub]");
  if (quietSub) communitySetLines(quietSub, communityQuietSub(communityMetresTo(Number(section.dataset.lat), Number(section.dataset.lon)), "tree", highValue));
}

function communityCardHtml({ kind, target, lat, lon, tier, reported, sectionClass = "", attrs = "", title, sub, body, highValue = "", ageHtml = "" }) {
  const foldId = `communityFold-${String(target).replace(/[^a-z0-9]/gi, "")}`;
  const quietSub = communityQuietSub(communityMetresTo(Number(lat), Number(lon)), kind, highValue);
  const tierAttrs = tier ? ` data-tier="${tier}" data-tier-raw="${tier}"` : "";
  return `<section class="community-check${sectionClass}${reported ? " community-check-reported" : ""}"${attrs} data-community-target="${escapeHtml(target)}" data-lat="${escapeHtml(lat)}" data-lon="${escapeHtml(lon)}"${tierAttrs}>
      <button type="button" class="community-row-btn community-quiet-toggle" data-action="community-fold" aria-expanded="false" aria-controls="${foldId}">
        <span class="community-head-icon">${communityIcon("shield")}</span>
        <span class="community-quiet-copy"><strong class="community-quiet-title">${escapeHtml(title)}</strong>${ageHtml}<span class="community-quiet-subrow">${communityHighValueMaxChipHtml(highValue)}<small data-community-sub data-lines-text="${escapeHtml(quietSub)}" data-lines-icon="1">${communityLinesHtml(quietSub, true)}</small></span></span>
        ${communityIcon("chevron", "community-icon community-quiet-chevron")}
      </button>
      <div class="community-head${reported ? " community-head-reported" : ""}">
        <span class="community-head-icon">${communityIcon("shield")}</span>
        <div><span class="community-here-cue">You're at the ${kind === "place" ? "place" : "tree"}</span><h3 class="community-title">${escapeHtml(title)}</h3>${ageHtml}<p class="community-sub">${escapeHtml(sub)}</p></div>
      </div>
      <div class="community-fold" id="${foldId}"><div class="community-fold-inner"><div class="community-body">${body}</div></div></div>
    </section>`;
}

// What a detail screen renders for one check: the card, its tier and where it goes. null when there is none.
function communityCardParts(kind, item) {
  if (!communityEnabled() || !item) return null;
  if (kind === "place") {
    if (!item.name || item.latitude == null || item.longitude == null) return null;
    const target = `place:${placeHashKey(item)}`;
    const tier = communityInitialTier(target, Number(item.latitude), Number(item.longitude), "place");
    const reported = Boolean(communityReadLocal()[target]);
    const category = item.categoryLabel || "Local place";
    return { target, tier, kind, html: communityCardHtml({
      kind, target, lat: item.latitude, lon: item.longitude, tier, reported,
      sectionClass: " community-check-place",
      attrs: ` data-kind="place" data-name="${escapeHtml(item.name)}" data-category="${escapeHtml(category)}" data-path="${escapeHtml(placePagePath(item) || "")}"`,
      title: "Help check this place", sub: "Is this listing still right?",
      body: communityPlaceInnerHtml({ dataset: { communityTarget: target, lat: String(item.latitude), lon: String(item.longitude) } }),
    }) };
  }
  const target = communityTreeTarget(item);
  if (!target || item.latitude == null || item.longitude == null) return null;
  const tier = communityInitialTier(target, Number(item.latitude), Number(item.longitude), "tree");
  const reported = Boolean(communityReadLocal()[target]);
  const adventure = typeof treeAdventureTargetIsActive === "function" && treeAdventureTargetIsActive(target);
  const highValue = communityCardHighValue(target, adventure, reported ? { [target]: true } : {});
  return { target, tier, kind, adventure, html: communityCardHtml({
    kind, target, lat: item.latitude, lon: item.longitude, tier, reported,
    highValue: communityCardSentenceKind(adventure, highValue),
    sectionClass: highValue ? " community-check-high-value" : "",
    attrs: ` data-adventure="${adventure ? "1" : "0"}" data-hv="${highValue}" data-note="${communityCardNoteKind(target, adventure, reported ? { [target]: true } : {}, highValue)}" data-payout="${communityPayoutKind(target)}"`,
    // The first-location adventure's card reads like its Nearby cue ("A tree worth finding", the age), without the tap pill or coins lead.
    title: adventure ? "A tree worth finding" : "Help check this tree", sub: "Is it where the map says it is?",
    ageHtml: adventure ? communityAdventureAgeHtml(item) : "",
    body: communitySectionInnerHtml(target, false, Number(item.latitude), Number(item.longitude), false, adventure, tier),
  }) };
}

// The slot directly under the detail's top row, which holds the card once the walker is at the location.
function communityTopSlotHtml(item, kind = "tree") {
  const parts = communityCardParts(kind, item);
  if (!parts) return "";
  return `<div class="community-slot community-slot-top" data-community-slot="top">${parts.tier === "near" ? parts.html : ""}</div>`;
}

// The usual slot (above Nearest): the card, or a placeholder pointing to it when it is at the top.
function communityUsualSlotHtml(item, kind = "tree") {
  const parts = communityCardParts(kind, item);
  if (!parts) return "";
  return `<div class="community-slot community-slot-usual" data-community-slot="usual">${communityPlaceholderHtml(parts.target, parts.tier, kind, Boolean(parts.adventure))}${parts.tier === "near" ? "" : parts.html}</div>`;
}

// A detail drawn before the feature gate answered has no check block (the slots render as nothing while community
// is off). When the gate changes under it, the blocks are added or removed in place rather than waiting for the next
// visit, so the page always offers exactly one of the check card and "Noticed a problem" (css/inspector.css).
function communitySyncOpenDetailCheck() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  const selected = typeof state !== "undefined" ? state.selected : null;
  if (!selected || !selected.item || (selected.type !== "tree" && selected.type !== "landmark")) return;
  const tree = selected.type === "tree";
  const article = communityLive(`#inspectorBody .${tree ? "tree" : "place"}-detail`);
  if (!article) return;
  if (!communityEnabled()) {
    article.querySelectorAll(".community-slot, .community-pointer-slot, .community-verified-slot, .community-verified-detail-slot, .community-place-status-chip-slot, .community-place-status-detail-slot, .community-place-status-slot")
      .forEach((node) => node.remove());
    return;
  }
  if (article.querySelector(".community-slot")) return;
  const item = selected.item;
  if (!tree && isEventCategory(item)) return;
  const usual = tree ? communitySectionHtml(item) : communityPlaceSectionHtml(item);
  if (!usual) return;
  const top = tree ? communityTopSlotHtml(item) : communityPlaceTopSlotHtml(item);
  const row = article.querySelector(".detail-top-row");
  if (top && row) row.insertAdjacentHTML("afterend", top);
  let lower = usual;
  if (!tree) {
    const status = communityPlaceStatusSlotsHtml(item);
    const actions = row && row.querySelector(".detail-top-actions");
    if (actions) actions.insertAdjacentHTML("afterbegin", `${status.pointer}${status.chip}`);
    lower = `${status.detail}${communityPlaceConfirmationHtml(item)}${usual}`;
  }
  const nearby = article.querySelector("[data-live-nearby]");
  if (nearby) nearby.insertAdjacentHTML("beforebegin", lower);
  else article.insertAdjacentHTML("beforeend", lower);
}

// The block on a tree's detail screen (js/inspector.js showTreeDetails).
function communitySectionHtml(tree) {
  return communityUsualSlotHtml(tree, "tree");
}

// The same check on a veteran-tree checkpoint of a walk page: exactly one card, the tree page's own (communityCardParts), so the
// Verify button, its copy and its points are the tree page's own.
// `stop` is a walk's tree stop: its check-in is the reader's own "I'm here", so it keeps the tree page's wording.
function communityTreeCheckHtml(tree, { stop = false } = {}) {
  const parts = tree ? communityCardParts("tree", tree) : null;
  if (!parts) return "";
  if (stop) return `<div class="community-slot walk-stop-verify" data-community-slot="checkpoint">${parts.html}</div>`;
  // No placeholder pointer: it scrolls to a .tree-detail card, which a walk page does not have, so it would do nothing.
  // The walker's journey on this checkpoint, one line above the button: walk to the tree, then press Verify; within range, Verify is still to press; verified, nothing.
  // The walker's guidance is the Verify box's own distance line (communityDistanceText, checkpoint copy), not a paragraph above it.
  // The copy the tree card renders in its range line, swapped for the checkpoint wording (same distance, same lines).
  const html = parts.html
    .split(`Walk within ${COMMUNITY_NEAR_METRES}m to verify`).join(`Walk within ${COMMUNITY_NEAR_METRES}m to tick it, then press Verify for the coins`)
    .split(`Within ${COMMUNITY_NEAR_METRES}m. You can verify it now.`).join(`Within ${COMMUNITY_NEAR_METRES}m. Press Verify for the coins.`);
  return `<div class="community-slot walk-checkpoint-verify" data-community-slot="checkpoint">${html}</div>`;
}

// The panel slide clones the outgoing screen as an inert ghost (.inspector-screen-ghost). Nothing here ever
// reads or changes it: every document-wide scan goes through these.
function communityLiveAll(selector) {
  return [...document.querySelectorAll(selector)].filter((node) => !node.closest(".inspector-screen-ghost"));
}

function communityLive(selector) {
  return communityLiveAll(selector)[0] || null;
}

function communitySlideActive() {
  return document.querySelectorAll(".inspector-screen-ghost").length > 0;
}

// (A pointer merely resting on the card does not defer the refresh: that starved it, and a verify made on another
// device then never cleared the cue while the mouse sat over the open card.)
// A background refresh (the overlay arriving, a high-value change) never rebuilds a card someone is using: an
// open form, a held press (the pressed button would be replaced between mousedown and mouseup, so the click is
// lost), keyboard focus or opened choices. It is retried until the card is idle.
let communityRefreshRetry = null;

function communityRetryRefreshSections() {
  if (communityRefreshRetry) return;
  communityRefreshRetry = setTimeout(() => { communityRefreshRetry = null; communityRefreshSections({ keepOpenForms: true }); }, 500);
}

function communityRefreshSections({ keepOpenForms = false } = {}) {
  let deferred = false;
  const allLocal = communityReadLocal();
  communityLiveAll(".community-check").forEach((section) => {
    // A background refresh (the overlay arriving) must not rebuild a note form someone is filling in:
    // that would wipe their words and any message such as "Please add a few words".
    if (keepOpenForms && section.dataset.pending) return;
    if (keepOpenForms && (communityCardBusy(section) || section.querySelector(":active"))) { deferred = true; return; }
    const body = section.querySelector(".community-body");
    if (!body) return;
    const target = section.dataset.communityTarget;
    const editing = section.dataset.editing === "1";
    const reported = Boolean(allLocal[target]) && !editing;
    body.innerHTML = section.dataset.kind === "place"
      ? communityPlaceInnerHtml(section)
      : communitySectionInnerHtml(target, editing, Number(section.dataset.lat), Number(section.dataset.lon), section.dataset.more === "1", section.dataset.adventure === "1", section.dataset.tier || "");
    section.classList.toggle("community-check-reported", reported);
    if (section.dataset.kind !== "place") {
      const highValue = communityCardHighValue(target, section.dataset.adventure === "1", allLocal);
      section.classList.toggle("community-check-high-value", Boolean(highValue));
      section.dataset.payout = communityPayoutKind(target);
      const noteKind = communityCardNoteKind(target, section.dataset.adventure === "1", allLocal, highValue);
      const leadKind = communityCardSentenceKind(section.dataset.adventure === "1", highValue);
      if ((section.dataset.hv || "") !== highValue || (section.dataset.note || "") !== noteKind) {
        section.dataset.hv = highValue;
        section.dataset.note = noteKind;
        communitySyncHighValueLead(section, leadKind, noteKind);
      }
    }
    section.querySelector(".community-head")?.classList.toggle("community-head-reported", reported);
  });
  if (deferred) communityRetryRefreshSections();
  communityUpdatePresentation();
}

function communityReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Never move or fold the card while it is being used. A change waits and is applied once it is idle.
// Focus on the card or on one of its pointers counts as use while it is real: keyboard focus, a field being
// typed in, or a pointer interaction within the last COMMUNITY_CARD_IDLE_MS. Focus a tap merely left on a
// button does not hold the card in place for ever.
function communityCardBusy(section, answered = false) {
  if (section.dataset.pending) return true;
  if (!answered && section.dataset.more === "1") return true;
  const now = Date.now();
  if (now - Number(section.dataset.pressAt || 0) < COMMUNITY_CARD_PRESS_QUIET_MS) return true;
  // A press still held (pointerdown seen, no pointerup yet) freezes the card however long it lasts; a release that
  // was never seen cannot freeze it for ever.
  if (section.dataset.pressing && now - Number(section.dataset.pressing) < COMMUNITY_CARD_PRESS_HOLD_MAX_MS) return true;
  const active = document.activeElement;
  if (!active || active === document.body) return false;
  const article = section.closest(".tree-detail, .place-detail");
  const pointer = active.closest && active.closest("[data-action='community-goto-check']");
  if (!section.contains(active) && !(pointer && article && article.contains(pointer))) return false;
  if (active.matches && active.matches("input, textarea, select")) return true;
  let keyboard = false;
  try { keyboard = Boolean(active.matches && active.matches(":focus-visible")); } catch {}
  return keyboard || now - Number(section.dataset.touchAt || 0) < COMMUNITY_CARD_IDLE_MS;
}

// When a busy card is waiting: how long until a timed freeze (a press, or focus a tap left behind) ends, or
// -1 when only an event (focus leaving, the alternatives folding) can end it.
function communityBusyRetryDelay(section) {
  const now = Date.now();
  // Held: the release wakes this up again (see the pointerup listener).
  if (section.dataset.pressing && now - Number(section.dataset.pressing) < COMMUNITY_CARD_PRESS_HOLD_MAX_MS) return -1;
  const press = COMMUNITY_CARD_PRESS_QUIET_MS - (now - Number(section.dataset.pressAt || 0));
  if (press > 0) return press + 50;
  const active = document.activeElement;
  if (active && active !== document.body && section.contains(active) && !(active.matches && active.matches("input, textarea, select"))) {
    const idle = COMMUNITY_CARD_IDLE_MS - (now - Number(section.dataset.touchAt || 0));
    if (idle > 0) return idle + 50;
  }
  return -1;
}

let communityPresentationTimer = null;
// The slide wait is capped: a ghost that never goes away must not stop the card from presenting.
const COMMUNITY_SLIDE_WAIT_MAX_MS = 600;
let communitySlideWaitSince = 0;
function communitySlideWaiting() {
  if (!communitySlideActive()) { communitySlideWaitSince = 0; return false; }
  if (!communitySlideWaitSince) communitySlideWaitSince = Date.now();
  if (Date.now() - communitySlideWaitSince > COMMUNITY_SLIDE_WAIT_MAX_MS) { communitySlideWaitSince = 0; return false; }
  return true;
}

// Re-run the presentation soon (a press window ended, focus left the card, the alternatives were folded).
function communitySchedulePresentation(delay = 0) {
  clearTimeout(communityPresentationTimer);
  communityPresentationTimer = setTimeout(communityUpdatePresentation, delay);
}

// Called with every GPS fix and after the card's own content changes. It does nothing when neither the tier
// nor the rounded distance changed, so a fix costs no layout.
function communityUpdatePresentation(local = communityReadLocal()) {
  if (typeof document === "undefined" || !document.querySelectorAll || !communityEnabled()) return;
  communityEnsureAnnouncer();
  // The incoming screen is still sliding in: presenting now would write scrollTop that the slide then resets.
  // Wait for the slide to end, then present once, so the move is one continuous motion with the right end state.
  if (communitySlideWaiting()) { communitySchedulePresentation(60); return; }
  const accurate = communityCurrentFix().ok;
  communityLiveAll(".community-check[data-community-target]").forEach((section) => communityPresentSection(section, local, accurate));
  communityUpdateCorrections();
  communityUpdateMovedBlocks();
  communityWatchPointerRows();
  communityHintSync();
}

// The Check chip shows its label only while the top row still fits on one line; otherwise it is icon-only
// (same accessible name). Decided by probing the row with the chip fully open and its label showing, without
// transitions, so the answer does not depend on where the chip's own open/close animation is. It runs when the
// row is first seen, when its content changes (the distance pill, the verified chip) and when the width changes,
// not on a GPS fix that leaves the row unchanged.
function communityFitPointerRow(row) {
  const slot = row.querySelector(".community-pointer-slot");
  const pill = row.querySelector('[data-live-field="distance"]');
  const actions = row.querySelector(".detail-top-actions");
  if (!slot || !pill || !actions) return;
  const previous = slot.style.transition;
  slot.style.transition = "none";
  row.classList.remove("community-pointer-compact");
  row.classList.add("community-fit-probe");
  const empty = pill.getBoundingClientRect().height === 0;
  const wraps = !empty && actions.getBoundingClientRect().top >= pill.getBoundingClientRect().bottom - 0.5;
  row.classList.remove("community-fit-probe");
  row.classList.toggle("community-pointer-compact", wraps);
  row.getBoundingClientRect(); // settle the end state with transitions off, so nothing animates from the probe
  slot.style.transition = previous;
}

function communityWatchPointerRows() {
  communityLiveAll(".detail-top-row").forEach((row) => {
    if (row.dataset.pointerFit || !row.querySelector(".community-pointer-slot")) return;
    row.dataset.pointerFit = "1";
    communityFitPointerRow(row);
    if (typeof MutationObserver === "function") {
      // Synchronously (a microtask, before the next paint): a frame painted between the row changing and the refit would show the
      // walking chip wrapped under the controls for a beat, then snapping back.
      new MutationObserver(() => { if (row.isConnected) communityFitPointerRow(row); })
        .observe(row, { childList: true, characterData: true, subtree: true });
    }
  });
}

// A place or tree page's top row is fitted the moment the page is drawn, not whenever the next GPS fix runs the presentation.
if (typeof document !== "undefined" && typeof MutationObserver === "function") {
  const communityObserveInspectorRows = () => {
    const body = document.getElementById("inspectorBody");
    if (!body) return false;
    new MutationObserver(() => { if (communityEnabled()) communityWatchPointerRows(); }).observe(body, { childList: true, subtree: true });
    return true;
  };
  if (!communityObserveInspectorRows()) document.addEventListener("DOMContentLoaded", communityObserveInspectorRows, { once: true });
}

if (typeof window !== "undefined" && window.addEventListener) {
  let communityFitFrame = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(communityFitFrame);
    communityFitFrame = requestAnimationFrame(() => communityLiveAll(".detail-top-row[data-pointer-fit]").forEach(communityFitPointerRow));
  });
}

function communityPatchDistance(section, metres) {
  section.querySelectorAll("[data-community-distance]").forEach((el) => {
    communitySetLines(el, communityDistanceText(metres, el.dataset.communityDistance === "tree" ? "tree" : "place", Boolean(el.closest(".walk-checkpoint-verify"))));
  });
  communitySetLines(section.querySelector("[data-community-sub]"), communityQuietSub(metres, section.dataset.kind === "place" ? "place" : "tree", section.dataset.hv || ""));
}

function communityPresentSection(section, local = communityReadLocal(), accurate = communityCurrentFix().ok) {
  const target = section.dataset.communityTarget;
  const kind = section.dataset.kind === "place" ? "place" : "tree";
  const answered = Boolean(local[target]);
  const metres = communityMetresTo(Number(section.dataset.lat), Number(section.dataset.lon));
  communityPatchDistance(section, metres);
  let want = "";
  if (answered) delete section.dataset.tierRaw;
  else {
    want = communityProximityTier(section.dataset.tierRaw || "far", metres, kind, accurate);
    section.dataset.tierRaw = want;
  }
  const have = section.dataset.tier || "";
  if (want === "near") communityDismissNudgeFor(target); // the card itself is the prompt now
  if (want === have) {
    if (want === "near") communityAnnounceArrival(section, kind);
    return;
  }
  // Answering only removes the tier and the pointers: the summary stays where it is, so it is never held.
  if (!answered && communityCardBusy(section, answered)) {
    // Frozen while in use. Focus and the alternatives wake this up again; presses and idle focus are timed.
    const retry = communityBusyRetryDelay(section);
    if (retry >= 0) communitySchedulePresentation(retry);
    return;
  }
  communityApplyTier(section, want);
  if (want === "near") communityAnnounceArrival(section, kind);
}

// The Nearby cue about this target is redundant once its check card is promoted to the top.
function communityDismissNudgeFor(target) {
  if (typeof nearbyCue !== "undefined" && nearbyCue && nearbyCue.kind === "nudge" && nearbyCue.target === target) communityNudgeDismiss();
}

function communityAnnounceArrival(section, kind) {
  if (section.dataset.announced) return;
  section.dataset.announced = "1";
  communityAnnounce(kind === "place" ? "You're at this place. You can confirm it now." : "You're at this tree. You can verify it now.");
}

let communityAnnounceTimer = null;

// A screen reader keeps reading a message for a while, and a second live region written in the meantime can cut
// it off. So a message says when it should have been read; the nav's points announcement (js/points-hud.js)
// waits for that instead of writing over it.
let communityAnnounceBusyUntil = 0;
const communityNowMs = () => (typeof performance !== "undefined" && performance && typeof performance.now === "function" ? performance.now() : Date.now());

function communityAnnounceReadMs(text) {
  return Math.min(6000, 1200 + 65 * String(text).length);
}

function communitySpeechWaitMs() {
  return Math.max(0, communityAnnounceBusyUntil - communityNowMs());
}

function communityEnsureAnnouncer() {
  let el = document.getElementById("communityAnnounce");
  if (!el && document.body) {
    el = document.createElement("div");
    el.id = "communityAnnounce";
    el.className = "community-announce";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  return el;
}

// The region already exists (empty) before the first message, and the text goes in on a later tick, so a
// screen reader that attached to the region late still reads it.
function communityAnnounce(text) {
  const el = communityEnsureAnnouncer();
  if (!el) return;
  communityAnnounceBusyUntil = communityNowMs() + 60 + communityAnnounceReadMs(text);
  clearTimeout(communityAnnounceTimer);
  el.textContent = "";
  communityAnnounceTimer = setTimeout(() => {
    el.textContent = text;
    communityAnnounceTimer = setTimeout(() => { el.textContent = ""; }, 8000);
  }, 60);
}

// Created empty at load, long before the first message.
if (typeof document !== "undefined" && typeof document.getElementById === "function" && typeof document.createElement === "function") {
  if (document.body) communityEnsureAnnouncer();
  else if (document.addEventListener) document.addEventListener("DOMContentLoaded", communityEnsureAnnouncer);
}

function communityCardSlot(article, name) {
  return article.querySelector(`[data-community-slot="${name}"]`);
}

// Elements whose position changes when the card moves slots: the detail's own blocks, but not the slots
// (they are empty or hold the card, which is animated itself).
function communityFlipTargets(article, section) {
  const out = [];
  const add = (el) => {
    if (el === section || el.classList.contains("community-slot") || el.querySelector(".community-slot")) return;
    out.push(el);
  };
  [...article.children].forEach(add);
  const facts = article.querySelector(":scope > .tree-facts");
  if (facts) [...facts.children].forEach(add);
  return out;
}

function communityScrollAnchor(targets, first, view, article, scroller) {
  // A reader at the very top has nothing to keep in place: the top row stays put and the card arrives under it.
  if (!view || !scroller || scroller.scrollTop <= 0) return null;
  const visible = targets.filter((el) => {
    const r = first.get(el);
    return r && r.height > 0 && r.bottom > view.top && r.top < view.bottom;
  });
  const usual = communityCardSlot(article, "usual");
  const after = visible.find((el) => usual && (usual.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
  return after || visible[0] || null;
}

function communitySyncPointers(article, section, want) {
  const target = section.dataset.communityTarget;
  const own = (el) => el.dataset.pointerFor === target || el.dataset.placeholderFor === target;
  if (!article) return;
  const active = document.activeElement;
  const held = active && active.closest && active.closest(".community-pointer-slot, .community-placeholder");
  article.querySelectorAll(".community-pointer-slot").forEach((el) => { if (own(el)) el.classList.toggle("is-shown", want === "far" || want === "approaching"); });
  article.querySelectorAll(".community-placeholder").forEach((el) => { if (own(el)) el.classList.toggle("is-shown", want === "near"); });
  // A pointer being hidden never takes keyboard focus with it: it goes to the card's own button (or the
  // other pointer) instead.
  if (held && own(held) && !held.classList.contains("is-shown")) {
    const verify = want ? section.querySelector(".community-verify") : null;
    const other = article.querySelector(".community-pointer-slot.is-shown button, .community-placeholder.is-shown button");
    const to = (verify && verify.offsetParent !== null && verify) || other || section.querySelector(".community-change, [data-action='community-change']");
    if (to) to.focus({ preventScroll: true });
  }
}

function communityApplyTier(section, want) {
  communityHintSettle();
  const have = section.dataset.tier || "";
  const article = section.closest(".tree-detail, .place-detail");
  const toTop = want === "near";
  const slot = section.parentElement && section.parentElement.dataset.communitySlot;
  const destination = article && communityCardSlot(article, toTop ? "top" : "usual");
  // An answered card (want "") stays in whichever slot it is in until the detail is next rendered.
  const needsMove = Boolean(want) && Boolean(destination) && slot !== (toTop ? "top" : "usual");
  const unfolded = section.dataset.unfolded === "1";
  const opening = have === "far" && want !== "far" && !unfolded;
  const apply = () => {
    if (want) section.dataset.tier = want; else delete section.dataset.tier;
    const hvNote = (section.dataset.note || section.dataset.hv) && section.querySelector(".community-verify-note");
    if (hvNote) hvNote.innerHTML = communityHighValueNote(section.dataset.note || section.dataset.hv, want || "", true);
    if (needsMove) {
      // Moving a node drops focus from inside it; put it back where it was.
      const held = document.activeElement;
      const keep = held && held !== document.body && section.contains(held) ? held : null;
      destination.appendChild(section);
      if (keep && document.activeElement !== keep) keep.focus({ preventScroll: true });
    }
    communitySyncPointers(article, section, want);
  };
  const scroller = article && article.closest(".inspector-scroll");
  const view = scroller ? scroller.getBoundingClientRect() : null;
  if (!article || !section.isConnected || communityReducedMotion()) {
    communityRunInstant(article, apply);
    return;
  }
  const fadeIn = () => {
    if (!section.animate) return;
    // Without a slot move the fold's own CSS transition fades the content; the FLIP runs with transitions off, so it needs this.
    if (opening && needsMove) section.querySelector(".community-fold-inner")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: COMMUNITY_CARD_MOTION_MS, easing: COMMUNITY_CARD_EASE });
    if (needsMove && toTop) {
      article.querySelectorAll(".community-placeholder.is-shown .community-placeholder-btn").forEach((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: COMMUNITY_CARD_MOTION_MS, easing: COMMUNITY_CARD_EASE }));
    }
  };
  if (needsMove) {
    communityFlip(article, section, scroller, view, apply);
    fadeIn();
    return;
  }
  // No slot change: the fold and pointers animate in CSS. A card entirely above the reader's position
  // changes at once instead, with the scroll position compensated, so what they are reading stays put.
  const placeholder = want ? null : article.querySelector(`.community-placeholder.is-shown[data-placeholder-for="${CSS.escape(section.dataset.communityTarget)}"]`);
  const before = (placeholder || section).getBoundingClientRect();
  if (view && before.bottom <= view.top) {
    const targets = communityFlipTargets(article, section);
    const first = new Map(targets.map((el) => [el, el.getBoundingClientRect()]));
    const anchor = communityScrollAnchor(targets, first, view, article, scroller);
    communityRunInstant(article, () => {
      apply();
      if (anchor) {
        const dy = anchor.getBoundingClientRect().top - first.get(anchor).top;
        if (Math.abs(dy) > 0.5) scroller.scrollTop += dy;
      }
    });
    return;
  }
  apply();
  fadeIn();
}

// Apply a change with every community transition switched off for this one frame, then restore them.
function communityRunInstant(article, change) {
  if (!article) { change(); return; }
  article.classList.add("community-instant");
  try {
    change();
    void article.offsetHeight;
  } finally {
    article.classList.remove("community-instant");
  }
}

// FLIP: measure, move the node, then play the difference back as a transform over COMMUNITY_CARD_MOTION_MS.
function communityFlip(article, section, scroller, view, apply) {
  const targets = communityFlipTargets(article, section);
  const first = new Map();
  targets.concat(section).forEach((el) => first.set(el, el.getBoundingClientRect()));
  const anchor = communityScrollAnchor(targets, first, view, article, scroller);
  const plays = [];
  article.classList.add("community-instant");
  try {
    apply();
    if (scroller && anchor) {
      const dy = anchor.getBoundingClientRect().top - first.get(anchor).top;
      if (Math.abs(dy) > 0.5) scroller.scrollTop += dy;
    }
    targets.concat(section).forEach((el) => {
      const a = first.get(el);
      const b = el.getBoundingClientRect();
      if (!a || (!a.width && !a.height) || (!b.width && !b.height)) return;
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      if (view && ((a.bottom < view.top - 80 && b.bottom < view.top - 80) || (a.top > view.bottom + 80 && b.top > view.bottom + 80))) return;
      plays.push([el, dx, dy]);
    });
    void article.offsetHeight;
  } finally {
    article.classList.remove("community-instant");
  }
  plays.forEach(([el, dx, dy]) => {
    if (el.animate) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: COMMUNITY_CARD_MOTION_MS, easing: COMMUNITY_CARD_EASE });
  });
}

// --- Quiet row: fold / unfold, and the pointers back to the card ---

function communityToggleFold(button) {
  const section = button.closest(".community-check");
  if (!section) return;
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  if (open) section.dataset.unfolded = "1"; else delete section.dataset.unfolded;
}

function communityUnfold(section) {
  section.dataset.unfolded = "1";
  const toggle = section.querySelector(".community-quiet-toggle");
  if (toggle) toggle.setAttribute("aria-expanded", "true");
}

function communityHighlight(section) {
  // Never alongside the nudge's pulse or the ring on Verify: the highlight takes over.
  section.classList.remove("community-nudge-pulse");
  section.querySelectorAll(".community-verify-hint").forEach((el) => el.classList.remove("community-verify-hint"));
  section.classList.remove("community-highlight");
  void section.offsetWidth;
  section.classList.add("community-highlight");
  const clear = () => section.classList.remove("community-highlight");
  section.addEventListener("animationend", clear, { once: true });
  setTimeout(clear, 1800);
}

// Focus a button that may have only just been unfolded: the fold is `visibility: hidden` until its style has
// been applied, which a forced style flush does; if the browser still refuses, try again on the next frames.
function communityFocusWhenReady(button, tries = 6) {
  if (!button) return;
  void button.offsetHeight;
  button.focus({ preventScroll: true });
  if (document.activeElement === button || tries <= 0 || typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => communityFocusWhenReady(button, tries - 1));
}

// The pointer chip and the placeholder: bring the card into view, open it if it is the quiet row, put
// focus on Verify/Confirm and highlight it briefly.
function communityGotoCheck(trigger, waited = 0) {
  // Not while the screen is still sliding in: the slide resets the scroll position at its end (waits at most ~600 ms).
  if (communitySlideActive() && waited < COMMUNITY_SLIDE_WAIT_MAX_MS) {
    setTimeout(() => { if (trigger.isConnected) communityGotoCheck(trigger, waited + 60); }, 60);
    return;
  }
  const article = trigger.closest(".tree-detail, .place-detail");
  const section = article && article.querySelector(".community-check");
  if (!section) return;
  section.dataset.pressAt = String(Date.now());
  section.dataset.touchAt = section.dataset.pressAt;
  if (section.dataset.tier === "far") communityUnfold(section);
  const scroller = section.closest(".inspector-scroll");
  if (scroller) {
    const view = scroller.getBoundingClientRect();
    const box = section.getBoundingClientRect();
    const top = Math.max(0, scroller.scrollTop + (box.top - view.top) - 12);
    scroller.scrollTo({ top, behavior: communityReducedMotion() ? "auto" : "smooth" });
  }
  communityFocusWhenReady(section.querySelector(".community-verify"));
  communityHighlight(section);
}

// --- The cue on Verify/Confirm when the walker is at the location and the button is on screen ---
// A soft ring pulse, about two cycles, then rest. It replays at most every COMMUNITY_HINT_GAP_MS and when the
// button comes back into view after being hidden; never while the card is in use, never once answered, and
// never alongside the nudge's pulse on the card (they share one quiet window).

const communityHint = { observer: null, section: null, button: null, visible: false, want: false, lastAt: 0, quietUntil: 0, notBefore: 0, settleTimer: null };

// While the card is mid-move its on-screen position is the animation's, not its real one. Wait it out, then
// look again (observing afresh makes the observer report the settled geometry).
function communityHintSettle() {
  communityHint.visible = false;
  communityHint.notBefore = Date.now() + COMMUNITY_CARD_MOTION_MS + 80;
  clearTimeout(communityHint.settleTimer);
  communityHint.settleTimer = setTimeout(() => {
    const { observer, button } = communityHint;
    if (!observer || !button || !button.isConnected) return;
    observer.unobserve(button);
    observer.observe(button);
  }, COMMUNITY_CARD_MOTION_MS + 100);
}

// The card's own FLIP move is a Web Animation that can start late on a busy device, so the clock alone does
// not say it is over. While one is still running the button's reported position is the animation's, not its real one.
function communityHintMoving(section) {
  if (!section || typeof section.getAnimations !== "function") return false;
  return section.getAnimations().some((a) => !a.animationName && !a.transitionProperty && a.playState !== "finished" && a.playState !== "idle");
}

function communityHintPlaying() {
  return Boolean(communityHint.button && communityHint.button.classList.contains("community-verify-hint"));
}

function communityHintSync() {
  if (typeof IntersectionObserver === "undefined") return;
  const section = communityLive('.community-check[data-tier="near"]');
  const button = section ? section.querySelector(".community-verify") : null;
  if (button !== communityHint.button) {
    if (communityHint.observer) communityHint.observer.disconnect();
    communityHint.button = button;
    communityHint.visible = false;
    if (section !== communityHint.section) communityHint.want = Boolean(section);
    communityHint.section = section;
    if (button) {
      if (!communityHint.observer) {
        communityHint.observer = new IntersectionObserver((entries) => {
          if (Date.now() < communityHint.notBefore) return;
          const entry = entries[entries.length - 1];
          const visible = entry.isIntersecting && entry.intersectionRatio >= 0.6;
          if (visible && !communityHint.visible) communityHint.want = true;
          communityHint.visible = visible;
          communityHintMaybePlay();
        }, { threshold: [0, 0.6, 1] });
      }
      communityHint.observer.observe(button);
    }
  }
  communityHintMaybePlay();
}

function communityHintMaybePlay() {
  const { button } = communityHint;
  if (!communityHint.want || !communityHint.visible || !button || !button.isConnected || Date.now() < communityHint.notBefore) return;
  const section = button.closest(".community-check");
  if (!section || section.dataset.tier !== "near") return;
  if (communityReducedMotion()) { communityHint.want = false; return; }
  if (communityCardBusy(section)) return;
  if (communityHintMoving(section)) {
    // Look again, from the settled geometry, once the move has finished.
    communityHint.visible = false;
    Promise.allSettled(section.getAnimations().map((a) => a.finished)).then(() => {
      const { observer, button: current } = communityHint;
      if (!observer || current !== button || !button.isConnected) return;
      observer.unobserve(button);
      observer.observe(button);
    });
    return;
  }
  if (section.classList.contains("community-highlight")) { communitySchedulePresentation(400); return; }
  const now = Date.now();
  if (now < communityHint.quietUntil || section.classList.contains("community-nudge-pulse")) {
    communitySchedulePresentation(Math.max(200, communityHint.quietUntil - now + 50));
    return;
  }
  communityHint.want = false;
  if (communityHint.lastAt && now - communityHint.lastAt < COMMUNITY_HINT_GAP_MS) return;
  communityHint.lastAt = now;
  button.dataset.hintPlays = String(Number(button.dataset.hintPlays || 0) + 1);
  button.classList.add("community-verify-hint");
  const rest = () => button.classList.remove("community-verify-hint");
  button.addEventListener("animationend", rest, { once: true });
  setTimeout(rest, 3600);
}

let communityPress = null; // the press in progress on a check card: { section, from }
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", (event) => {
    const el = event.target;
    if (!el || !el.closest) return;
    const fold = el.closest("[data-action='community-fold']");
    if (fold) { communityToggleFold(fold); return; }
    const go = el.closest("[data-action='community-goto-check']");
    if (go) communityGotoCheck(go);
  });
  // A press on the card or one of its pointers freezes the card where it is for a moment.
  document.addEventListener("pointerdown", (event) => {
    const el = event.target;
    if (!el || !el.closest) return;
    const pointer = el.closest("[data-action='community-goto-check']");
    const section = pointer
      ? (pointer.closest(".tree-detail, .place-detail") || document).querySelector(".community-check")
      : el.closest(".community-check");
    if (section) {
      section.dataset.pressAt = String(Date.now());
      section.dataset.touchAt = section.dataset.pressAt;
      section.dataset.pressing = section.dataset.pressAt;
      communityPress = { section, from: el };
    }
  }, true);
  // The release ends the hold and starts the quiet window afresh; a promotion that fell due meanwhile waits for it.
  const endPress = (event) => {
    const press = communityPress;
    if (!press) return;
    communityPress = null;
    const { section, from } = press;
    delete section.dataset.pressing;
    section.dataset.pressAt = String(Date.now());
    section.dataset.touchAt = section.dataset.pressAt;
    communitySchedulePresentation(COMMUNITY_CARD_PRESS_QUIET_MS + 50);
  };
  document.addEventListener("pointerup", endPress, true);
  document.addEventListener("pointercancel", endPress, true);
  // Keyboard use of the card or a pointer is the same kind of interaction as a press.
  document.addEventListener("keydown", (event) => {
    const el = event.target;
    if (!el || !el.closest) return;
    const pointer = el.closest("[data-action='community-goto-check']");
    const section = pointer
      ? (pointer.closest(".tree-detail, .place-detail") || document).querySelector(".community-check")
      : el.closest(".community-check");
    if (section) { section.dataset.pressAt = String(Date.now()); section.dataset.touchAt = section.dataset.pressAt; }
  }, true);
  document.addEventListener("focusout", (event) => {
    if (event.target && event.target.closest && event.target.closest(".community-check, [data-action='community-goto-check']")) communitySchedulePresentation();
  }, true);
}

// After an answer: focus follows to the summary's Change button when it was inside the card, and the
// saved message is announced once (the summary itself is not a live region).
function communityAnswered(section, hadFocus) {
  const entry = communityReadLocal()[section.dataset.communityTarget];
  if (hadFocus) {
    const change = section.querySelector("[data-action='community-change']");
    if (change) change.focus({ preventScroll: true });
  }
  if (entry) communityAnnounce(`Saved. You reported: ${COMMUNITY_STATUS_TEXT[entry.status] || entry.status}. Thanks for checking.`);
}

// Whether this tree check was made on that tree's own detail screen, which is the one a check leaves.
function communityTreeDetailIsOpen(target) {
  const sel = typeof state !== "undefined" ? state.selected : null;
  return Boolean(sel && sel.type === "tree" && sel.item && communityTreeTarget(sel.item) === target);
}

// What the visible thank-you says: the same text as the announcement.
function communityThanksText(target, positive) {
  if (!positive) return "Thanks, reported.";
  const mine = communityReadLocal()[target];
  // A confirmed place reads the same online or off: nothing is said about sending it.
  if (mine && mine.kind === "place") return "Confirmed. Thanks, that's one more checked.";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "Saved on this device. It will send when you're back online.";
  if (mine && mine.far) return `Verified. No ${POINTS_CURRENCY.plural} from this distance.`;
  return "Verified. Thanks, that's one more checked.";
}

let communityThanksTimer = null;

// One line above the Nearby list, empty (and so hidden) when there is nothing to say.
function communityShowThanks(text) {
  const list = document.querySelector("#inspectorBody .nearest-list");
  if (!list || !list.parentNode) return;
  let el = document.getElementById("communityThanks");
  if (!el || !el.isConnected) {
    el = document.createElement("p");
    el.id = "communityThanks";
    el.className = "community-status community-thanks";
    el.setAttribute("aria-hidden", "true"); // announced once by communityAnnounce
  }
  list.parentNode.insertBefore(el, list);
  el.textContent = text;
  clearTimeout(communityThanksTimer);
  communityThanksTimer = setTimeout(() => { el.textContent = ""; el.remove(); }, 7000);
}

// Whether this place check was made on that place's own detail screen.
function communityPlaceDetailIsOpen(target) {
  const sel = typeof state !== "undefined" ? state.selected : null;
  return Boolean(sel && sel.type === "landmark" && sel.item && communityNearestTarget("landmark", sel.item) === target);
}

// After a tree check the user goes back to Nearby by the ordinary return (same slide), and the row for the
// tree just checked plays its reward once that slide has finished. The announcement is made at once.
function communityReturnToNearbyWithReward(target, positive, keyboard = false) {
  const text = communityThanksText(target, positive);
  communityAnnounce(text);
  if (typeof goToInitialView !== "function") return;
  goToInitialView();
  const slide = typeof _transitionAnimation !== "undefined" ? _transitionAnimation : null;
  const play = () => communityPlayRowReward(target, positive, text, keyboard);
  // A slide cut short by a live refresh of the Nearby list still ends on Nearby, so the reward plays then too; one
  // cancelled by leaving Nearby (Back, another tree, Filters) finds its screen gone and communityPlayRowReward skips it.
  if (slide && slide.finished) slide.finished.then(play, play);
  else requestAnimationFrame(play);
}

function communityPlayRowReward(target, positive, text, keyboard = false) {
  // Only if Nearby is what is on screen now (not a selection, Filters or Search opened meanwhile).
  if (typeof state !== "undefined" && (state.selected || state.filterScreenOpen || state.searchScreenOpen)) return;
  if (text) communityShowThanks(text);
  const slot = communityLiveAll(".nearest-community-slot").find((el) => el.dataset.communityClueTarget === target);
  const row = slot && slot.closest(".nearest-item");
  if (keyboard) {
    // The screen the keyboard user was on is gone: land on the row, or failing that the panel heading (`#inspectorTitle`).
    const heading = document.getElementById("inspectorTitle");
    if (row) row.focus({ preventScroll: true });
    else if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus({ preventScroll: true }); }
  }
  if (!row) return;
  // Bring the row into view so the reward is never played unseen.
  row.scrollIntoView({ block: "nearest", behavior: "auto" });
  const cls = positive ? "is-just-verified" : "is-just-reported";
  row.classList.remove("is-just-verified", "is-just-reported");
  void row.offsetWidth; // restart this row's sequence from the top
  row.classList.add(cls);
  communityRewardWatch(target, cls);
  // No reward animation (reduced motion): the static border is shown briefly, then the class is cleared.
  setTimeout(() => {
    if (row.isConnected && !communityRewardPlaying(row)) row.classList.remove(cls);
  }, 1200);
}

// Only the reward's own animations count: anything else moving on the row must not keep the class.
function communityRewardPlaying(row) {
  return row.getAnimations({ subtree: true }).some((a) => /^nearest-(row-pulse|wash|badge)/.test(a.animationName || ""));
}

// The Nearby list can be rebuilt while a reward is playing (a GPS or heading reorder, hydration after the slide).
// The rebuilt row for the same tree or place gets the reward class back for the rest of the window, so the
// celebration is not lost. It ends with the window, or earlier when the row's own animation ends.
const COMMUNITY_REWARD_WINDOW_MS = 2400;
let communityRewardActive = null; // { target, cls, until, observer, timer }
function communityRewardStop() {
  if (!communityRewardActive) return;
  communityRewardActive.observer.disconnect();
  clearTimeout(communityRewardActive.timer);
  communityRewardActive = null;
}
// The window is over: a row still wearing the reward with no reward animation (reduced motion's static border) rests.
function communityRewardExpire() {
  const active = communityRewardActive;
  communityRewardStop();
  if (!active) return;
  const slot = communityLiveAll(".nearest-community-slot").find((el) => el.dataset.communityClueTarget === active.target);
  const row = slot && slot.closest(".nearest-item");
  if (row && !communityRewardPlaying(row)) row.classList.remove(active.cls);
}
function communityRewardWatch(target, cls) {
  communityRewardStop();
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
  const reapply = () => {
    const active = communityRewardActive;
    if (!active) return;
    if (Date.now() >= active.until) { communityRewardExpire(); return; }
    if ((typeof state !== "undefined" && (state.selected || state.filterScreenOpen || state.searchScreenOpen))) { communityRewardStop(); return; }
    const slot = communityLiveAll(".nearest-community-slot").find((el) => el.dataset.communityClueTarget === active.target);
    const row = slot && slot.closest(".nearest-item");
    if (!row || row.classList.contains(active.cls)) return;
    row.classList.add(active.cls);
  };
  const observer = new MutationObserver(reapply);
  observer.observe(document.body, { childList: true, subtree: true });
  const window_ = communityReducedMotion() ? 1200 : COMMUNITY_REWARD_WINDOW_MS;
  communityRewardActive = { target, cls, until: Date.now() + window_, observer, timer: setTimeout(communityRewardExpire, window_) };
}

if (typeof document !== "undefined" && document.addEventListener) {
  // The row's wash is the longest part of the sequence; when it ends or is cancelled the celebration is over.
  // Not when it was cancelled only to start again: a list refresh moves the row, which restarts its animations.
  const endReward = (event) => {
    const row = event.target;
    if (!row || !row.classList || !/^nearest-wash/.test(event.animationName)) return;
    if (event.type === "animationcancel" && communityRewardPlaying(row)) return;
    row.classList.remove("is-just-verified", "is-just-reported");
    communityRewardStop(); // the celebration played out: a later rebuild must not start it again
  };
  document.addEventListener("animationend", endReward);
  document.addEventListener("animationcancel", endReward);
}

// `event` is the click itself: detail 0 is a keyboard or assistive-technology activation, 1 or more a pointer click.
// One answer per target and action at a time: filing waits on the device id (up to seconds during an account
// switch), and repeated taps meanwhile must not file duplicate reports.
const communityInFlight = new Set();
async function communityOnce(key, run) {
  if (communityInFlight.has(key)) return;
  communityInFlight.add(key);
  try { return await run(); } finally { communityInFlight.delete(key); }
}

function communityHandleChoice(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  return communityOnce(`tree:${section.dataset.communityTarget}:${button.dataset.status}`, () => communityHandleChoiceNow(button, event));
}

async function communityHandleChoiceNow(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  const hadFocus = section.contains(document.activeElement);
  const keyboard = hadFocus && Boolean(event) && event.detail === 0;
  const statusEl = section.querySelector(".community-status");
  const status = button.dataset.status;
  const target = section.dataset.communityTarget;
  const targetLat = Number(section.dataset.lat);
  const targetLon = Number(section.dataset.lon);
  let newLat;
  let newLon;
  let accuracy;
  if (button.dataset.needsPosition) {
    const fix = communityCurrentFix();
    if (!fix.ok) {
      communityShowRefusal(statusEl, communityCorrectionHint());
      return;
    }
    const here = communityFixLatLon();
    // A pin that is only a little off: further than this it is the "I'm standing next to this tree" correction.
    if (status === "VERIFIED_OFFSET" && distanceMetres(here.latitude, here.longitude, targetLat, targetLon) > COMMUNITY_MOVED_REACH_METRES) {
      communityShowRefusal(statusEl, COMMUNITY_OFFSET_TOO_FAR);
      return;
    }
    newLat = Number(here.latitude.toFixed(6));
    newLon = Number(here.longitude.toFixed(6));
    accuracy = fix.accuracy;
  }
  // Felt at the tap itself, ahead of the save.
  if (communityIsVerifyStatus(status)) appHaptic("verify");
  await communitySubmitReport({ kind: "tree", target, status, targetLat, targetLon, newLat, newLon, accuracy, adventure: section.dataset.adventure === "1" && communityIsVerifyStatus(status), sourceEl: button });
  delete section.dataset.editing;
  communityRefreshSections();
  communityRefreshStatusSlots();
  // The first-location adventure keeps its own +10 card on this screen, so that check stays put.
  if (section.dataset.adventure !== "1" && communityTreeDetailIsOpen(target)) {
    communityReturnToNearbyWithReward(target, communityIsVerifyStatus(status), keyboard);
    return;
  }
  communityAnswered(section, hadFocus);
}

// Why a tap sent nothing, scrolled into view: on a small phone the line sits below the choice that was tapped.
function communityShowRefusal(statusEl, text) {
  if (!statusEl) return;
  statusEl.textContent = text;
  if (typeof statusEl.scrollIntoView === "function") statusEl.scrollIntoView({ block: "nearest" });
}

function communityHandleChange(button) {
  const section = button.closest(".community-check");
  if (!section) return;
  section.dataset.editing = "1";
  const hadFocus = section.contains(document.activeElement);
  communityRefreshSections();
  if (hadFocus) communityFocusWhenReady(section.querySelector(".is-chosen") || section.querySelector(".community-verify"));
}

let communityOverlayInflight = null;
let communityOverlayRefreshBound = false;

// A confirmed move arrives as a questioned entry flagged `moved` (so older apps still show it); here it is its own
// state, "moved", so nothing treats the tree as questioned.
function communityOverlayEntries(entries) {
  const out = {};
  for (const [target, entry] of Object.entries(entries)) {
    out[target] = entry && entry.moved === true && entry.s === "questioned" && Number.isFinite(entry.lat) && Number.isFinite(entry.lon)
      ? { ...entry, s: "moved" } : entry;
  }
  return out;
}

// The trees with a confirmed move are drawn where people found them: their position is replaced everywhere the app
// reads one (map, Nearby, search, routes), with the register's kept on `listed`. A moved tree is a new object in a new
// array, so everything cached by array identity is rebuilt. Returns the same array when nothing changes.
function communityTreesAtMovedPositions(trees, entries, enabled) {
  let changed = false;
  const next = trees.map((tree) => {
    const entry = enabled ? entries[communityTreeTarget(tree)] : null;
    const move = entry && entry.s === "moved" ? entry : null;
    if (!move && !tree.listed) return tree;
    const at = move ? { latitude: move.lat, longitude: move.lon } : tree.listed;
    const people = move ? move.n : 0;
    if (move && tree.latitude === at.latitude && tree.longitude === at.longitude && tree.movedPeople === people) return tree;
    changed = true;
    const { listed, movedPeople, ...rest } = tree;
    const moved = { ...rest, latitude: at.latitude, longitude: at.longitude, point: move ? projectLonLat(at.longitude, at.latitude) : at.point };
    if (move) Object.assign(moved, { listed: listed || { latitude: tree.latitude, longitude: tree.longitude, point: tree.point }, movedPeople: people });
    return moved;
  });
  return changed ? next : trees;
}

// The moved trees on the map, with their label, for the draw pass (no allocation per frame).
let communityConfirmedMoves = [];

// Walk checkpoints beside a moved tree move with it, so the walk's pin and tick agree with the tree's check card.
// Returns the same data when nothing changes.
function communityCheckpointsAtMovedPositions(data, trees) {
  if (!data || !Array.isArray(data.checkpoints) || !Array.isArray(trees)) return data;
  const moved = new Map(trees.filter((tree) => tree.listed).map((tree) => [String(tree.recordNumber), tree]));
  let changed = false;
  const checkpoints = data.checkpoints.map((cp) => {
    const tree = cp.feature && cp.feature.type === "veteran-tree" ? moved.get(String(cp.feature.recordNumber)) : null;
    if (!tree && !cp.listed) return cp;
    const at = tree ? { lat: tree.latitude, lon: tree.longitude } : cp.listed;
    if (tree && cp.lat === at.lat && cp.lon === at.lon) return cp;
    changed = true;
    const { listed, ...rest } = cp;
    return tree ? { ...rest, ...at, listed: listed || { lat: cp.lat, lon: cp.lon } } : { ...rest, ...at };
  });
  return changed ? { ...data, checkpoints } : data;
}

function communitySyncCheckpoints() {
  if (typeof walkCheckpointsData === "undefined") return;
  const next = communityCheckpointsAtMovedPositions(walkCheckpointsData, state.trees);
  if (next === walkCheckpointsData) return;
  walkCheckpointsData = next;
  if (typeof walkScreen === "function" && walkScreen()) renderWalkScreen({ inPlace: true });
}

// Brings state.trees in step with the overlay (and the gate). Cheap when no tree has moved.
function communitySyncMovedPositions() {
  if (typeof state === "undefined" || !Array.isArray(state.trees)) return;
  const entries = (communityOverlay && communityOverlay.entries) || {};
  if (!communityConfirmedMoves.length && !Object.values(entries).some((e) => e && e.s === "moved")) return;
  const before = state.trees;
  const after = communityTreesAtMovedPositions(before, entries, communityEnabled());
  if (after === before && communityConfirmedMoves.every((m) => after.includes(m.tree))) return;
  state.trees = after;
  communityConfirmedMoves = after.filter((tree) => tree.listed)
    .map((tree) => ({ tree, listedPoint: tree.listed.point, point: tree.point, label: COMMUNITY_MOVED_COPY.confirmed(tree.movedPeople) }));
  communityMovedInvalidate();
  communitySyncCheckpoints();
  // The adventure's reward is measured from the register, so it is not offered (or kept on offer) for a moved tree.
  if (after !== before && typeof treeAdventureActiveTarget === "function") {
    const active = treeAdventureActiveTarget();
    if (active && communityConfirmedMove(active.target)) treeAdventureDismiss();
  }
  if (after === before) return;
  // An open tree that moved is drawn again, so its distance, Maps link and check use the new position.
  const open = state.selected && state.selected.type === "tree" ? state.selected.item : null;
  const index = open ? before.indexOf(open) : -1;
  if (index >= 0 && after[index] !== open) {
    state.selected.item = after[index];
    if (typeof showTreeDetails === "function") showTreeDetails(after[index], typeof distanceFromUser === "function" ? distanceFromUser(after[index]) : null);
  }
  if (typeof scheduleInteractiveDataChange === "function") scheduleInteractiveDataChange();
  if (typeof requestDraw === "function") requestDraw();
}

function communityApplyOverlay(data) {
  if (!data || typeof data.entries !== "object") return;
  communityOverlay = { generatedAt: data.generatedAt || 0, entries: communityOverlayEntries(data.entries), payouts: data.payouts && typeof data.payouts === "object" ? data.payouts : {}, conflicts: new Set(Array.isArray(data.conflicts) ? data.conflicts : []) };
  communityMarksInvalidate(); // the Community screen's "Reported here" marks come from the overlay
  communityHighValueChanged(); // the cards below read the high-value answers
  communityRefreshSections({ keepOpenForms: true });
  communityRefreshStatusSlots();
  // The Community hero's "since you were last here" line reads the overlay (an unchanged paint writes nothing).
  communityPatchSinceLine();
  if (typeof requestDraw === "function") requestDraw();
}

function communityLoadOverlay() {
  if (communityOverlayInflight) return communityOverlayInflight;
  communityOverlayInflight = (async () => {
    try {
      const response = await fetch(COMMUNITY_OVERLAY_URL);
      if (!response.ok) return;
      const data = await response.json();
      communityApplyOverlay(data);
    } catch {}
  })().finally(() => { communityOverlayInflight = null; });
  return communityOverlayInflight;
}

// A shared #addedtree=<tag> link can only be resolved once the overlay is here, so boot waits for it
// (bounded: a slow or missing overlay must never hold up the map).
async function communityEnsureOverlay(timeoutMs = 4000) {
  if (communityOverlay.generatedAt) return;
  await Promise.race([communityLoadOverlay(), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

function setupCommunityOverlayRefresh() {
  if (communityOverlayRefreshBound) return;
  communityOverlayRefreshBound = true;
  const canRefresh = () => document.visibilityState !== "hidden" && navigator.onLine;
  const refreshWhenVisible = () => {
    if (!canRefresh()) return;
    communityLoadOverlay();
    communitySyncAccount();
  };
  document.addEventListener("visibilitychange", refreshWhenVisible);
  window.addEventListener("online", refreshWhenVisible);
  // The timer refreshes the public overlay only: an app left open does not keep asking for the account's reports.
  setInterval(() => { if (canRefresh()) communityLoadOverlay(); }, COMMUNITY_OVERLAY_REFRESH_INTERVAL_MS);
}

// What a signed-in person reported on their other devices: pulled at boot, on returning to the app or coming back
// online, and after signing in from the app. At most once every five minutes per account and device (reloads and
// relaunches count, so the time is kept in storage) and never two at once. Nothing is asked for anyone who is not
// signed in.
const COMMUNITY_SYNC_MIN_GAP_MS = 5 * 60 * 1000;
// How long a sync waits for the report list. The request itself is left running, so a late answer is still merged.
const COMMUNITY_SYNC_WAIT_MS = 6000;
const COMMUNITY_PULLED_AT_KEY = "ff-community-pulled-at-v1"; // when the report list last answered
const communityPulledAt = new Map(); // request scope -> the same, for a browser that cannot store it
const communityPulling = new Map(); // request scope -> when the list request still out was made
let communitySyncInflight = null;

// Another tab has since deleted the account, signed out or switched: what this page remembers no longer stands.
// The app has one page and asks its token instead. Unreadable storage says nothing either way.
function communityAccountLeftElsewhere() {
  const known = communityReadAccount();
  if (Native.auth || !known?.signedIn) return false;
  try {
    const stored = JSON.parse(localStorage.getItem(COMMUNITY_ACCOUNT_KEY));
    return !stored?.signedIn || stored.account !== known.account;
  } catch { return false; }
}

// Signed in as far as this device knows (the app's token, or the account this browser remembers): asks no server.
async function communityStoredSignedIn() {
  if (communityNativeWithoutSignin()) return false;
  if (typeof Native !== "undefined" && Native.auth) {
    await Native.auth.ready;
    return Boolean(Native.auth.token());
  }
  return Boolean(communityReadAccount()?.signedIn) && !communityAccountLeftElsewhere();
}

async function communitySignedIn() {
  if (!(await communityStoredSignedIn())) return false;
  if (!(await communityWhenIdentityKnown())) return false;
  return Boolean(communityReadAccount()?.signedIn) && !communityScopeForeign;
}

function communityNotePull(scope) {
  communityPulledAt.set(scope, Date.now());
  try { localStorage.setItem(communityScoped(COMMUNITY_PULLED_AT_KEY), String(Date.now())); } catch {}
}

function communityPulledRecently(scope) {
  let stored = 0;
  try { stored = Number(localStorage.getItem(communityScoped(COMMUNITY_PULLED_AT_KEY))) || 0; } catch {}
  const age = Date.now() - Math.max(stored, communityPulledAt.get(scope) || 0);
  return age >= 0 && age < COMMUNITY_SYNC_MIN_GAP_MS; // a time in the future (the clock was put back) does not count
}

// The account left this browser or was deleted: the next sign-in asks straight away.
function communityForgetPulls() {
  communityPulledAt.clear();
  communityPulling.clear();
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(COMMUNITY_PULLED_AT_KEY)) localStorage.removeItem(key);
    }
  } catch {}
}

// Resolves true when it pulled. `force` (a sign-in just completed) skips the five-minute limit.
function communitySyncAccount({ force = false } = {}) {
  if (communitySyncInflight) return force ? communitySyncInflight.then(() => communitySyncAccount({ force })) : communitySyncInflight;
  communitySyncInflight = (async () => {
    if (!navigator.onLine || !(await communitySignedIn())) return false;
    const scope = communityRequestScope();
    if (!force && (communityPulledRecently(scope) || Date.now() - (communityPulling.get(scope) || 0) < COMMUNITY_SYNC_WAIT_MS)) return false;
    let timer;
    const waited = new Promise((resolve) => { timer = setTimeout(resolve, COMMUNITY_SYNC_WAIT_MS); });
    const list = communityRefreshLog();
    // The score is asked for again only when the list brought something new (even one that answers late), or for a
    // sign-in; otherwise at most once an hour.
    const score = force ? communityRefreshScore(true) : list.then((pulled) => communityRefreshScore(Boolean(pulled?.changed)));
    const [pulled] = await Promise.all([Promise.race([list, waited]), Promise.race([score, waited])]);
    clearTimeout(timer);
    if (!pulled) communityPulling.delete(scope); // given up: the next return to the app may ask again
    return Boolean(pulled);
  })().catch(() => false).finally(() => { communitySyncInflight = null; });
  return communitySyncInflight;
}

// The score is kept on the device; opening the app only re-asks the server if it is over an hour
// old. Sending a report, opening the Community screen and a report list that brought something new always
// refresh it (force).
const COMMUNITY_SCORE_AT_KEY = "ff-community-score-at-v1";
const COMMUNITY_SCORE_MAX_AGE_MS = 60 * 60 * 1000;

async function communityRefreshScore(force = true) {
  if (!navigator.onLine) return;
  if (!(await communityWhenIdentityKnown())) return;
  let atKey = "";
  // A score that was wanted now and never came is not fresh: the next look asks again.
  const missed = () => { if (force && atKey) try { localStorage.removeItem(atKey); } catch {} };
  try {
    if (!force) {
      const at = Number(localStorage.getItem(communityScoped(COMMUNITY_SCORE_AT_KEY))) || 0;
      if (Date.now() - at < COMMUNITY_SCORE_MAX_AGE_MS) return;
    }
    atKey = communityScoped(COMMUNITY_SCORE_AT_KEY);
    localStorage.setItem(atKey, String(Date.now()));
    const scope = communityRequestScope();
    const response = await fetch(`${COMMUNITY_OVERLAY_URL}?me=${encodeURIComponent(communityDeviceId())}`, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return missed();
    const score = await response.json();
    if (communityRequestScope() !== scope) { // the account changed while it was in flight: not this scope's answer
      localStorage.removeItem(atKey); // and that scope was never refreshed, so it is not fresh
      return;
    }
    const previous = communityReadScore();
    // Always stored with `keptRank`, so it is never mistaken for a score stored before the targets were raised.
    localStorage.setItem(communityScoped(COMMUNITY_SCORE_KEY), JSON.stringify({ ...score, keptRank: Number(score.keptRank) || 0 }));
    if (typeof badgeMomentScoreSynced === "function") badgeMomentScoreSynced(previous);
    communityHighValueChanged();
    communityPointsHudSync();
  } catch { missed(); }
}

// Put a refused report back on the outbox and try it again.
async function communityRetry(button) {
  const local = communityReadLocal();
  const key = Object.keys(local).find((k) => local[k].id === button.dataset.id);
  if (!key || !local[key].retry) return;
  const item = local[key].retry;
  delete local[key].failed;
  delete local[key].retry;
  communityWriteLocal(local);
  communityPointsHudSync();
  communityLogFocusToken = communityCaptureLogFocus() || communityLogFocusToken;
  await outboxAdd(item);
  communityOpenContributions();
  if (navigator.onLine) outboxFlush();
}

// --- Recovery code: the device id is the whole identity, so show it and let it be restored ---
const COMMUNITY_RECOVERY_RE = /^[A-Za-z0-9_-]{8,64}$/;

function communityRecoveryCode() {
  return communityDeviceId().replace(/(.{4})(?=.)/g, "$1-");
}

// Accepts the code as shown (grouped with dashes, any case or spacing) or as a raw id. Device ids
// are always 24 lowercase letters and digits (communityRandomId), so anything else is not a code.
function communityParseRecoveryCode(input) {
  const compact = String(input || "").replace(/[\s-]+/g, "").toLowerCase();
  return /^[a-z0-9]{24}$/.test(compact) ? compact : null;
}

function communityRecoveryHtml() {
  return `<details class="community-recover">
      <summary>${communityIcon("shield")}<span>Or back up with a code instead</span></summary>
      ${communityDeviceIdIsDurable() ? "" : `<p class="community-log-error">This browser can't save your Community code, so your ${POINTS_CURRENCY.plural} are lost when you close this page. Sign in or copy the code below to keep them.</p>`}
      <p class="community-recover-text">Your ${POINTS_CURRENCY.plural} belong to a code kept on this device. Save it somewhere safe and you can get them back on a new phone or after clearing your browser. Anyone with the code can act as you, so keep it private.</p>
      <div class="community-recover-code"><code id="communityRecoveryCode">${escapeHtml(communityRecoveryCode())}</code><button type="button" class="community-chip" data-action="community-copy-code">Copy</button></div>
      <label class="community-recover-label" for="communityRestoreInput">Restore from a code</label>
      <div class="community-recover-row"><input id="communityRestoreInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="xxxx-xxxx-xxxx-xxxx-xxxx-xxxx"><button type="button" class="community-chip" data-action="community-restore">Restore</button></div>
      <p class="community-recover-status" id="communityRecoveryStatus" role="status"></p>
    </details>`;
}

// Adopt the reports the server holds for the restored id, so the log shows them again.
async function communityAdoptServerReports(deviceId) {
  // The reports are written into whichever scope is current when the answer arrives, so that scope must be the one
  // the Restore was started in and must be decided: a sign-in switch in between would put them in the wrong place.
  await communityWhenDeviceDecided();
  const scope = communityRequestScope();
  const response = await fetch(`${COMMUNITY_OVERLAY_URL}?me=${encodeURIComponent(deviceId)}&list=1`, { signal: AbortSignal.timeout(6000) });
  // A refusal or an unreadable answer is a failure, never "no reports": the caller must not switch identity on it.
  if (!response.ok) throw new Error(`Restore HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.reports)) throw new Error("Restore answer unreadable");
  const local = {};
  for (const r of data.reports) {
    // The same slot rule as the log merge, so a confirmation never takes the place of a verify of the same tree.
    const key = r.target && r.status === "MOVED_CONFIRMED" ? communityMovedConfirmKey(r.target) : r.target || (r.tagNumber ? communityNewTreeKey({ ...communityReadLocal(), ...local }, r.tagNumber) : null);
    if (!key || local[key]) continue;
    local[key] = { id: r.id, status: r.status, ts: r.ts, lat: r.lat, lon: r.lon, counted: true, ...(r.kind === "place" ? { kind: "place" } : {}), ...(r.tagNumber ? { name: `Tree ${r.tagNumber}` } : {}) };
  }
  await communityWhenDeviceDecided();
  if (communityRequestScope() !== scope) return null; // the scope changed while the reports were being fetched
  const adopt = () => communityWriteLocal({ ...local, ...communityReadLocal() });
  if (typeof badgeMomentSyncLog === "function") badgeMomentSyncLog(adopt);
  else adopt();
  communityRefreshStatusSlots();
  return Object.keys(local).length;
}

async function communityRestore() {
  const status = document.getElementById("communityRecoveryStatus");
  const say = (text, failed = true) => {
    if (!status) return;
    status.classList.toggle("is-error", failed);
    status.textContent = text;
  };
  const code = communityParseRecoveryCode((document.getElementById("communityRestoreInput") || {}).value);
  if (!code) return say("That doesn't look like a recovery code. It has 24 letters and numbers.");
  if (!navigator.onLine) return say("Connect to the internet to restore your progress.");
  try {
    const adopted = await communityAdoptServerReports(code);
    if (adopted === null) return say("Your sign-in changed while restoring. Please try again.");
    // A code nothing was ever reported under is most likely mistyped: switching to it would leave the coins behind.
    if (!adopted) return say("No reports found for that code. Check it and try again. Nothing on this device has changed.");
    localStorage.setItem(COMMUNITY_DEVICE_KEY, code);
    localStorage.removeItem(COMMUNITY_SPARE_DEVICE_KEY);
    communitySpareDeviceMemory = "";
    communityMarksInvalidate();
    localStorage.removeItem(COMMUNITY_SCORE_KEY);
    localStorage.removeItem(COMMUNITY_LOG_KEY);
    localStorage.removeItem(COMMUNITY_ADVENTURE_PAID_KEY);
    localStorage.removeItem(COMMUNITY_COINS_PAID_KEY);
    localStorage.removeItem(COMMUNITY_OLDER_PAID_KEY);
    communityPointsHudSync(); // a different identity: the nav total follows it
    const message = `Restored. ${adopted} ${adopted === 1 ? "report" : "reports"} found.`;
    say(message, false);
    // The account card holds this section and is redrawn for the new id, so say it again once it is back
    // (open, with the new code) or the confirmation would vanish the moment it appeared.
    await communityOpenContributions();
    const details = document.querySelector(".community-recover");
    if (details) details.open = true;
    const after = document.getElementById("communityRecoveryStatus");
    if (after) {
      after.classList.remove("is-error");
      after.textContent = message;
    }
  } catch {
    say("Couldn't restore right now. Please try again.");
  }
}

async function communityCopyCode() {
  const status = document.getElementById("communityRecoveryStatus");
  try {
    await navigator.clipboard.writeText(communityRecoveryCode());
    status?.classList.remove("is-error");
    if (status) status.textContent = "Copied.";
  } catch {
    status?.classList.remove("is-error");
    if (status) status.textContent = "Select the code and copy it.";
  }
}

// --- Nudges: when you are standing next to an unchecked tree (a cue on the Nearby list's top row) ---
const COMMUNITY_NUDGE_OFF_KEY = "ff-community-nudges-off-v1";
const COMMUNITY_NUDGE_SEEN_KEY = "ff-community-nudge-seen-v1";
const COMMUNITY_NUDGE_METRES = 10;          // same as the server's NEAR_METRES (community-points.js): closer than this counts as a check
const COMMUNITY_NUDGE_TREE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const COMMUNITY_NUDGE_GLOBAL_GAP_MS = 10 * 60 * 1000; // at most one prompt in this time
let communityNudgeLastAt = 0;


function communityNudgesOn() {
  try { return localStorage.getItem(COMMUNITY_NUDGE_OFF_KEY) !== "1"; } catch { return true; }
}

function communityNudgeSeen() {
  try { return JSON.parse(localStorage.getItem(COMMUNITY_NUDGE_SEEN_KEY)) || {}; } catch { return {}; }
}

function communityNudgeDismiss() {
  // Only the tree cue: an event cue is not this nudge's to remove (it clears itself, see js/inspector.js).
  if (typeof nearbyCueClear === "function") nearbyCueClear("nudge");
}

// The decision, with no DOM: what should happen for this GPS fix? Returns "cue" (point at the tree's row
// when Nearby is on screen), "pulse" (draw the eye on the tree's own page) or "none".
function communityNudgeDecision({ on, fixOk, isDefault, nearest, target, alreadyReported, seenAt, now, onThisTree, lastCueAt }) {
  if (!on || !fixOk || isDefault) return "none";
  if (!nearest || !(nearest.metres <= COMMUNITY_NUDGE_METRES) || !target || alreadyReported) return "none";
  if (seenAt && now - seenAt < COMMUNITY_NUDGE_TREE_COOLDOWN_MS) return "none";
  if (onThisTree) return "pulse";
  if (now - lastCueAt < COMMUNITY_NUDGE_GLOBAL_GAP_MS) return "none";
  return "cue";
}

const communityPulseTimers = new WeakMap();

// The card's pulse, once, however many fixes ask for it: a later request restarts the pulse and its single
// timer, so an earlier request's timer can never cut the newer pulse short. The ring on Verify is stopped and
// held back for the pulse's duration.
function communityNudgePulse(section, now) {
  clearTimeout(communityPulseTimers.get(section));
  if (communityHint.button && section.contains(communityHint.button)) communityHint.button.classList.remove("community-verify-hint");
  section.classList.remove("community-nudge-pulse");
  void section.offsetWidth;
  section.classList.add("community-nudge-pulse");
  communityHint.quietUntil = now + COMMUNITY_NUDGE_PULSE_MS;
  communityPulseTimers.set(section, setTimeout(() => section.classList.remove("community-nudge-pulse"), COMMUNITY_NUDGE_PULSE_MS));
}

// Called with every fresh GPS fix. Quiet unless the fix is real and accurate, the tree is close,
// and this device has not already checked it or been nudged about it today.
let communityNudgeSlideRetry = null;

function communityNudgeCheck(now = Date.now(), slideWaited = 0) {
  if (!communityEnabled()) return;
  const local = communityReadLocal(); // once per fix: the cards and the nudge share it
  communityUpdatePresentation(local);
  communityUpdateRangeNotes();
  communityCheckMovedNear();
  // The first-location adventure is the more useful invitation at this moment. Keeping the
  // proximity nudge off the screen prevents two competing tree prompts from stacking together.
  if (typeof nearbyCue !== "undefined" && nearbyCue && nearbyCue.kind === "adventure") return;
  const nearest = state.nearestTree;
  const tree = nearest && nearest.tree;
  const target = tree ? communityTreeTarget(tree) : null;
  const seen = communityNudgeSeen();
  const onThisTree = Boolean(tree && state.selected && state.selected.type === "tree" && state.selected.item === tree);
  const decision = communityNudgeDecision({
    on: communityNudgesOn(),
    fixOk: communityCurrentFix().ok,
    isDefault: Boolean(state.userLocation && state.userLocation.isDefault),
    nearest, target,
    alreadyReported: Boolean(target && local[target]),
    seenAt: target ? seen[target] : 0,
    now, onThisTree,
    lastCueAt: communityNudgeLastAt,
  });
  if (decision === "none") return;
  if (decision === "pulse") {
    communityNudgeDismiss(); // a card from the overview is moot once you are on the tree itself
    if (communitySlideActive()) {
      // The screen is still sliding in and the card is not settled: look again once it has (at most about 600 ms),
      // rather than dropping the pulse for good. Not marked as seen until it is shown.
      if (slideWaited < COMMUNITY_SLIDE_WAIT_MAX_MS) {
        clearTimeout(communityNudgeSlideRetry);
        communityNudgeSlideRetry = setTimeout(() => communityNudgeCheck(Date.now(), slideWaited + 60), 60);
      }
      return;
    }
    const section = communityLive(".community-check");
    if (!section || section.dataset.communityTarget !== target) return;
    // One cue at a time: the nudge pulse takes the slot. A ring already playing on Verify yields, and a ring
    // that is due waits out the pulse's quiet window. Only a highlight (the user just pressed a pointer) is left alone.
    if (!section.classList.contains("community-highlight")) communityNudgePulse(section, now);
    seen[target] = now;
    try { localStorage.setItem(COMMUNITY_NUDGE_SEEN_KEY, JSON.stringify(seen)); } catch {}
    return;
  }
  // Only counted as seen (and the quiet timers started) once the row was really drawn with the cue; off the
  // Nearby list, or with the tree not the top row, nothing happens and the next fix tries again.
  communityNudgeShow(tree, () => {
    communityNudgeLastAt = now;
    seen[target] = now;
    try { localStorage.setItem(COMMUNITY_NUDGE_SEEN_KEY, JSON.stringify(seen)); } catch {}
  });
}

function communityAdventureCueFacts(tree) {
  const age = tree && typeof estimateTreeAgeFromGirth === "function" ? estimateTreeAgeFromGirth(tree) : null;
  const match = typeof age === "string" ? age.match(/(\d+)\s*years/) : null;
  const years = match && Number(match[1]) > 0 ? Number(match[1]) : null;
  return { years };
}

// What the action line adds when Community is on: the adventure bonus. Nothing to promise with Community off.
function communityAdventureCuePoints() {
  return typeof communityEnabled === "function" && communityEnabled() ? `earn ${communityPointsPhrase(COMMUNITY_POINTS.adventure)}` : "";
}

// The cue's card: the title, the tree's age as the headline fact (omitted without a girth) and the tap invitation
// with the coins note (Community only). Every value is escaped; the plain-text twin is communityAdventureCueText.
function communityAdventureAgeHtml(tree) {
  const { years } = communityAdventureCueFacts(tree);
  return years ? `<span class="nearest-cue-age">About <strong>${escapeHtml(String(years))}</strong> years old</span>` : "";
}

function communityAdventureCueHtml(tree) {
  const points = communityAdventureCuePoints();
  return `<span class="nearest-cue-title">A tree worth finding</span>`
    + communityAdventureAgeHtml(tree)
    + `<span class="nearest-cue-action"><span class="nearest-cue-tap">Tap to find out more<span class="nearest-cue-chevron" aria-hidden="true"></span></span>`
    + (points ? `<span class="nearest-cue-note">${communityCoinPointsHtml(escapeHtml(points))}</span>` : "")
    + `</span>`;
}

// The first-location adventure's invitation, as the cue on the nearest veteran tree's Nearby row. An adventure check
// pays COMMUNITY_POINTS.adventure, so that is the figure; with Community off there are no points to promise.
function communityAdventureCueText(tree) {
  const { years } = communityAdventureCueFacts(tree);
  const points = communityAdventureCuePoints();
  return `A tree worth finding${years ? ` · about ${years} years old` : ""} · tap to find out more${points ? ` · ${points}` : ""}`;
}

// The cue on the Nearby list's top row: "You're really close, earn N points now". N is what a verify of this
// tree pays right now (communityVerifyPoints: the verify point, plus the confirmation point when someone else has
// already verified it), never a hard-coded figure.
function communityNudgeCueText(tree) {
  const target = communityTreeTarget(tree);
  return `You're really close, earn ${communityPointsPhrase(communityVerifyPoints(communityPayoutKind(target)))} now`;
}

// Points at the tree's own row in the Nearby list. Quiet by design: no overlay, only the list's top row (when the
// tree is the top item) with a light accent and one line. Returns whether the cue was actually drawn.
function communityNudgeShow(tree, onShown) {
  return nearbyCueRequest({
    kind: "nudge", type: "tree", key: treeHashKey(tree), topOnly: true,
    target: communityTreeTarget(tree), text: communityNudgeCueText(tree), html: communityCoinPointsHtml(escapeHtml(communityNudgeCueText(tree))), onShown,
  });
}

if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("change", (event) => {
    const box = event.target && event.target.id === "communityNudgeToggle" ? event.target : null;
    if (!box) return;
    try { localStorage.setItem(COMMUNITY_NUDGE_OFF_KEY, box.checked ? "0" : "1"); } catch {}
    if (!box.checked) communityNudgeDismiss();
    if (typeof treeAlertsSwitchChanged === "function") treeAlertsSwitchChanged(box.checked);
  });
}

if (typeof window !== "undefined" && window.addEventListener) {
  // Another tab of this app changed this device's reports, the gate or the signed-in account: the
  // high-value answers kept here are stale, so redo them (a null key means the whole storage was cleared).
  window.addEventListener("storage", (event) => {
    const key = event.key;
    // "ff-tree-adventure-active-v1" below must match TREE_ADVENTURE_ACTIVE_KEY in js/adventure.js (loaded after this file).
    if (key !== null && !key.startsWith(COMMUNITY_LOCAL_KEY) && key !== COMMUNITY_FEATURES_KEY
      && key !== COMMUNITY_ACCOUNT_KEY && !key.startsWith(COMMUNITY_ACCOUNT_DEVICES_KEY) && key !== "ff-tree-adventure-active-v1") return;
    communityRefreshStatusSlots();
  });
  if (typeof navigator !== "undefined" && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "COMMUNITY_UPDATED") communityApplyOverlay(event.data.data);
    });
  }
  // Fetched after first paint so it never competes with the map's own data.
  window.addEventListener("load", () => setTimeout(() => {
    setupCommunityOverlayRefresh();
    communityLoadOverlay();
    communitySyncAccount().then((synced) => synced || communityRefreshScore(false));
  }, 1000));
  // The log shows "Waiting to send" while a report is queued, so redraw it whenever the queue changes
  // (a send finishing included); otherwise it keeps saying so until the screen is reopened.
  window.addEventListener("outbox:change", () => {
    if (document.getElementById("communityContributions") && typeof communityRenderContributions === "function") communityRenderContributions();
  });
  window.addEventListener("outbox:device-deleted", (event) => { communityForgetDeletedDevice(event.detail.deviceId); });
  window.addEventListener("outbox:confirm-hold", () => { communityRefreshAccount().catch(() => {}); });
  window.addEventListener("outbox:sent", (event) => {
    const detail = event.detail;
    if (!detail || !detail.item) return;
    if (detail.item.url === COMMUNITY_REPORT_URL) communityRefreshScore();
    // Every queued report type (tree report, place check, feedback) is in the log under its own id.
    const local = communityReadLocal();
    const key = Object.keys(local).find((k) => local[k].id === detail.item.id);
    if (!key) return;
    // A report the server says it holds counts as received, even when the outbox gave up resending it.
    if (detail.ok || detail.saved) {
      if (detail.response && detail.response.issueUrl) local[key].issueUrl = detail.response.issueUrl;
      local[key].sentAt = Date.now(); // the next score can only include it if it was built after this
      // The server's time for the report: compared with the snapshot's (also server) time instead of the phone's.
      // `storedAt` is taken after the report was stored; an older server (or a repeat) only gives `ts`.
      const answer = detail.saved || detail.response;
      const serverStamp = answer && (Number(answer.storedAt) > 0 ? Number(answer.storedAt) : Number(answer.ts));
      if (serverStamp > 0) local[key].serverTs = serverStamp;
      delete local[key].failed;
      delete local[key].retry;
      communityWriteLocal(local);
    } else {
      // The server refused it (not just offline): say so instead of claiming it was sent, and keep
      // the payload so "Send again" can queue it once more.
      local[key].failed = String((detail.response && detail.response.error) || "The server refused the report.").slice(0, 200);
      local[key].retry = { id: detail.item.id, url: detail.item.url, payload: detail.item.payload };
      communityWriteLocal(local);
      communityPointsHudSync(); // a refused report stops counting towards the total
    }
  });
}

// The short summary at the top of the Community screen, linking on to the full explainer page
// (community/index.html, a static public page).
const COMMUNITY_EXPLAINER_URL = "/contribute";

// --- Missing trees and places: the rules behind the one "Something missing" form (js/report.js) ---
// A new tree needs its tag number (what identifies it) and a close, accurate GPS fix (where it is); a new
// place filed by a walker standing at it needs the same fix.
const COMMUNITY_MAX_ACCURACY_METRES = 30;

// The fix the new tree would be recorded at, and whether it is good enough.
function communityCurrentFix() {
  const real = typeof hasRealLocation === "function" && hasRealLocation();
  if (!real) return { ok: false, reason: "none" };
  // The latest fix's own accuracy: the You marker (userLocation) is still gliding toward it and reports the one before.
  const latest = state.locationGlide && state.rawUserLocation ? state.rawUserLocation : state.userLocation;
  const accuracy = Number(latest.accuracy);
  if (!Number.isFinite(accuracy)) return { ok: false, reason: "unknown" };
  if (accuracy > COMMUNITY_MAX_ACCURACY_METRES) return { ok: false, reason: "poor", accuracy };
  return { ok: true, accuracy };
}

// The tag rules for a new tree.
const COMMUNITY_TAG_UNUSABLE_TEXT = "That isn't a usable tag number. Look for the number printed on the tag.";
function communityTagUnusable(tag) {
  return normalizeTreeNumber(tag) === "0" || !normalizeTreeNumber(tag);
}
function communityKnownTreesForTag(tag) {
  const key = normalizeTreeNumber(tag);
  if (!key || key === "0") return [];
  return (state.trees || []).filter((tree) => tree.tagNumber != null && normalizeTreeNumber(tree.tagNumber) === key);
}
// A single known record can be named. A shared tag must never silently pick a species or record.
function communityKnownTreeForTag(tag) {
  const matches = communityKnownTreesForTag(tag);
  return matches.length === 1 ? matches[0] : undefined;
}
// The device's record key for a new tree: the one it already holds for that tag, however many zeros were typed.
function communityNewTreeKey(local, tag) {
  // A device can hold both spellings, so the record under this exact one comes first.
  if (Object.prototype.hasOwnProperty.call(local, `new:${tag}`)) return `new:${tag}`;
  const wanted = normalizeTreeNumber(tag);
  const held = Object.keys(local).find((key) => key.startsWith("new:") && !key.includes(",") && normalizeTreeNumber(key.slice(4)) === wanted);
  return held || `new:${tag}`;
}
function communityTagKnownText(tag, known) {
  const matches = Array.isArray(known) ? known : [known];
  if (matches.length > 1) return `Tag ${tag} appears on ${matches.length} tree records. Compare the matching locations in Search before checking a tree.`;
  return `Tag ${tag} is already on the map (${treeDisplayName(matches[0])}). Open that tree and check it instead.`;
}

// Shown wherever a report is about to become a public GitHub issue (feedback, place changes, new places).
// Keep the wording in step with "Where reports go" in terms.html (#community-reports).
function communityPublicNoticeHtml({ position = true } = {}) {
  return `<p class="report-note community-public-notice">When you send this it is published on a <strong>public GitHub page</strong>: what you write, any photo,${position ? " a map position," : ""} the app version, this page's address and your browser details. Your name and Community ID are never included, so please keep personal details out of your note. ${externalLinkHtml("/terms.html#community-reports", "Privacy & Terms")}</p>`;
}

// --- A missing place reported by a walker standing at it: filed as a place-check issue for review ---
const COMMUNITY_NEW_PLACE_TYPES = ["Pub", "Café", "Restaurant", "Shop", "Toilets", "Car park", "Visitor attraction", "Other"];

// Files a new place at the walker's own fix (`here`): the place-check NEW_PLACE issue, the ledger report and
// the walker's own record (Your Finds). Queued through the outbox, so it works offline.
async function communityFileNewPlace({ name, category, note, photo, here }) {
  const lat = Number(here.latitude.toFixed(6));
  const lon = Number(here.longitude.toFixed(6));
  const key = `new:${lat.toFixed(5)},${lon.toFixed(5)}`;
  await communityWhenDeviceDecided();
  const id = communityRandomId();
  const local = communityReadLocal();
  local[key] = { id, status: "NEW_PLACE", ts: Date.now(), kind: "place", name, lat, lon };
  communityWriteLocal(local);
  outboxAdd({ id, url: COMMUNITY_ISSUE_URL, payload: {
    reportType: "place-check",
    placeCheck: { status: "NEW_PLACE", key, name, category },
    details: note,
    location: { latitude: lat, longitude: lon },
    locationContext: { type: category, name },
    deviceId: communityDeviceId(),
    appVersion: (typeof state !== "undefined" && state.swVersion) || (typeof APP_VERSION !== "undefined" ? APP_VERSION : "unknown"),
    userAgent: navigator.userAgent,
    pageUrl: window.location.href,
    requestId: id,
    ...(photo ? { photo } : {}),
  } }).then(() => { if (navigator.onLine) outboxFlush(); }).catch(() => {});
  communityQueuePlaceLedgerReport({ id, status: "NEW_PLACE", lat, lon });
  if (typeof requestDraw === "function") requestDraw();
}

// --- "Help check this place" on a place's detail screen (js/inspector.js showLandmarkDetails) ---

function communityPlaceChoiceHtml(choice) {
  const attrs = `data-action="community-place-choose" data-status="${choice.status}"`;
  const copy = `<span class="community-verify-copy"><strong>${escapeHtml(choice.label)}</strong>${choice.hint ? `<small>${escapeHtml(choice.hint)}</small>` : ""}</span>`;
  if (choice.status === "OPEN_CONFIRMED") {
    return `<button class="community-verify" type="button" ${attrs}>${communityIcon(choice.icon, "community-icon community-verify-icon")}${copy}</button>`;
  }
  return `<button class="community-chip" type="button" ${attrs}><span class="community-chip-icon">${communityIcon(choice.icon)}</span><span class="community-chip-label"><strong>${escapeHtml(choice.label)}</strong>${choice.hint ? `<small>${escapeHtml(choice.hint)}</small>` : ""}</span></button>`;
}

function communityPlaceInnerHtml(section) {
  const target = section.dataset.communityTarget;
  const pending = COMMUNITY_PLACE_CHOICES.find((c) => c.status === section.dataset.pending);
  if (pending) {
    return `<div class="community-note">
        <p class="community-note-title">${communityIcon(pending.icon)}<span>${escapeHtml(pending.label)}</span></p>
        <textarea class="report-textarea community-note-input" rows="3" maxlength="400" aria-label="${escapeHtml(pending.label)}: add a note" placeholder="${escapeHtml(pending.notePlaceholder || "")}"></textarea>
        ${reportPhotoFieldHtml(`communityPlacePhoto-${section.dataset.communityTarget.replace(/[^a-z0-9]/gi, "")}`, "A photo helps us check. It is published with the review, like your note.")}
        ${communityPublicNoticeHtml()}
        <p class="report-note community-status" aria-live="polite"></p>
        <div class="community-note-actions">
          <button class="community-link" type="button" data-action="community-cancel-note">Cancel</button>
          <button class="button community-send" type="button" data-action="community-send-place">Send report</button>
        </div>
      </div>`;
  }
  const local = communityReadLocal()[target];
  if (local && section.dataset.editing !== "1") {
    return communityMineHtml(COMMUNITY_STATUS_TEXT[local.status] || local.status, local.status);
  }
  const [primary, ...others] = COMMUNITY_PLACE_CHOICES;
  return `${communityPlaceChoiceHtml(primary)}
      ${communityMoreHtml(others.map(communityPlaceChoiceHtml).join(""), section.dataset.editing === "1" || section.dataset.more === "1")}
      <p class="community-distance-line" data-community-distance="place">${escapeHtml(communityDistanceText(communityMetresTo(Number(section.dataset.lat), Number(section.dataset.lon))))}</p>
      <p class="report-note community-status" aria-live="polite"></p>`;
}

// --- Community reports on a place: the open and closed GitHub issues people have filed about it ---

const COMMUNITY_REPO = "simonmcmanus/epping-forest-finds";
const communityPlaceIssueCache = new Map();

function communityPlaceIssuesUrl(placeKey) {
  return `https://github.com/${COMMUNITY_REPO}/issues?q=${encodeURIComponent(`is:issue label:place-check "place-key:${placeKey}"`)}`;
}

function communityPlaceIssueStatusHtml(key, found) {
  const count = `${found.total} ${found.total === 1 ? "report" : "reports"}`;
  const openText = found.open ? `${found.open} open` : "none open";
  const titles = (found.items || []).map((item) => item.title).filter(Boolean).slice(0, 3);
  const reportsHtml = titles.length
    ? `<ul>${titles.map((title) => `<li>${escapeHtml(title)}</li>`).join("")}</ul>`
    : `<p>The community has raised ${escapeHtml(count)} about this place.</p>`;
  return `<details class="community-place-status community-place-issues">
      <summary class="community-place-status-summary">${communityIcon("alert")}<span class="community-place-status-copy"><strong>Community reports</strong><small>${escapeHtml(`${count} · ${openText}`)}</small></span>${communityIcon("chevron")}</summary>
      <div class="community-place-status-detail">${reportsHtml}${externalLinkHtml(communityPlaceIssuesUrl(key), "View reports", { className: "community-link" })}</div>
    </details>`;
}

function communityPlaceStatusHtml(target) {
  const found = communityPlaceIssueCache.get(target);
  if (found && found.total) return communityPlaceIssueStatusHtml(target, found);
  return "";
}

function communityPlaceStatusChipHtml(target) {
  const found = communityPlaceIssueCache.get(target);
  if (found && found.total) {
    return `<button type="button" class="community-verified-chip community-status-problem-chip" aria-expanded="false" aria-controls="communityPlaceStatusDetail" aria-label="Community reports about this location">${communityWarningIcon()}<strong>${escapeHtml(found.total)}</strong></button>`;
  }
  const local = target && communityReadLocal()[target];
  if (!local) return "";
  const confirmed = local.status === "OPEN_CONFIRMED";
  const label = confirmed ? "You verified this location" : "You reported a problem with this location";
  return `<button type="button" class="community-verified-chip${confirmed ? "" : " community-status-problem-chip"}" aria-expanded="false" aria-controls="communityPlaceStatusDetail" aria-label="${escapeHtml(label)}">${confirmed ? communityIcon("shield") : communityWarningIcon()}<strong>1</strong></button>`;
}

function communityPlaceStatusDetailHtml(target) {
  const found = communityPlaceIssueCache.get(target);
  if (found && found.total) {
    return `<p class="community-verified-detail" id="communityPlaceStatusDetail">${escapeHtml(found.total)} ${found.total === 1 ? "person has" : "people have"} reported a problem with this location. The official record is unchanged.</p>`;
  }
  const local = target && communityReadLocal()[target];
  if (!local) return "";
  const title = COMMUNITY_STATUS_TEXT[local.status] || local.status;
  // A report pulled from the server was made elsewhere, so nothing is claimed about this device.
  const saved = local.remote ? "" : " Your report is saved on this device.";
  // A confirmation's status text ("Confirmed still right") does not follow "You reported", so it has its own sentence.
  const said = local.status === "OPEN_CONFIRMED" ? "You confirmed this is still right" : `You reported ${title.toLowerCase()}`;
  return `<p class="community-verified-detail" id="communityPlaceStatusDetail">${escapeHtml(said)}.${saved}</p>`;
}

function communityPlaceStatusSlotsHtml(place) {
  if (!communityEnabled() || !place || place.latitude == null || place.longitude == null) return { chip: "", detail: "", pointer: "" };
  const target = `place:${placeHashKey(place)}`;
  return {
    pointer: place.name ? communityPointerSlotHtml(target, "place", communityInitialTier(target, Number(place.latitude), Number(place.longitude), "place")) : "",
    chip: `<span class="community-place-status-chip-slot" data-place-key="${escapeHtml(target)}">${communityPlaceStatusChipHtml(target)}</span>`,
    detail: `<div class="community-place-status-detail-slot" data-place-key="${escapeHtml(target)}">${communityPlaceStatusDetailHtml(target)}</div>`,
  };
}

// Public repo, so the search needs no token. Any failure leaves the line hidden: it is extra
// information, never something the place page should wait on or report as an error.
async function loadCommunityPlaceIssues(place) {
  const key = `place:${placeHashKey(place)}`;
  const host = document.querySelector(`.community-place-status-slot[data-place-key="${CSS.escape(key)}"]`);
  if (!host) return;
  let found = communityPlaceIssueCache.get(key);
  if (!found) {
    try {
      const query = `repo:${COMMUNITY_REPO} is:issue label:place-check in:body "place-key:${key}"`;
      const response = await fetch(`https://api.github.com/search/issues?q=${encodeURIComponent(query)}&per_page=30`, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!response.ok) return;
      const data = await response.json();
      const items = Array.isArray(data.items) ? data.items : [];
      found = { total: data.total_count || 0, open: items.filter((item) => item.state === "open").length, items };
      communityPlaceIssueCache.set(key, found);
    } catch {
      return;
    }
  }
  host.innerHTML = communityPlaceStatusHtml(key);
  communityRefreshPlaceConfirmation(key);
}

function communityPlaceSectionHtml(place) {
  return communityUsualSlotHtml(place, "place");
}

function communityPlaceTopSlotHtml(place) {
  return communityTopSlotHtml(place, "place");
}

function communityPlaceConfirmationHtml(place) {
  if (!communityEnabled() || !place || place.latitude == null || place.longitude == null) return "";
  const target = `place:${placeHashKey(place)}`;
  return `<div class="community-place-status-slot" data-place-key="${escapeHtml(target)}">${communityPlaceStatusHtml(target)}</div>`;
}

function communityRefreshPlaceConfirmation(target) {
  communityLiveAll(".community-place-status-slot").forEach((slot) => {
    if (slot.dataset.placeKey === target) slot.innerHTML = communityPlaceStatusHtml(target);
  });
  communityLiveAll(".community-place-status-chip-slot").forEach((slot) => {
    if (slot.dataset.placeKey === target) slot.innerHTML = communityPlaceStatusChipHtml(target);
  });
  communityLiveAll(".community-place-status-detail-slot").forEach((slot) => {
    if (slot.dataset.placeKey === target) slot.innerHTML = communityPlaceStatusDetailHtml(target);
  });
}

async function communitySubmitPlace(section, status, note, photo = null) {
  await communityWhenDeviceDecided();
  const target = section.dataset.communityTarget;
  const lat = Number(section.dataset.lat);
  const lon = Number(section.dataset.lon);
  const name = section.dataset.name || "";
  const category = section.dataset.category || "";
  const id = communityRandomId();
  const local = communityReadLocal();
  // The place's own page (/find/<slug>/ or /plaques/<slug>/) is what the log links to; kept with the report so it survives a reload.
  const pagePath = section.dataset.path || "";
  if (typeof trackFeature === "function") trackFeature("report", "place-check");
  local[target] = { id, status, ts: Date.now(), kind: "place", name, lat, lon, ...(pagePath ? { path: pagePath } : {}) };
  communityWriteLocal(local);
  // A place check scores nothing, so no points celebration looks for a badge: a plaque collection completed by it does.
  if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
  // Confirming a place scores nothing and is not actionable: it hides the check card for that place and, for a
  // signed-in person only, is kept on the server for their other devices. Only a report that something is wrong
  // is filed (as an issue, for a person to review) and can score, once it is confirmed.
  if (status === "OPEN_CONFIRMED") communityQueuePlaceLedgerReport({ id, status, target, lat, lon }).catch(() => {});
  else {
    outboxAdd({ id, url: COMMUNITY_ISSUE_URL, payload: {
      reportType: "place-check",
      placeCheck: { status, key: target, name, category },
      details: note || "",
      location: { latitude: Number(lat.toFixed(6)), longitude: Number(lon.toFixed(6)) },
      locationContext: { type: category, name },
      deviceId: communityDeviceId(),
      appVersion: (typeof state !== "undefined" && state.swVersion) || (typeof APP_VERSION !== "undefined" ? APP_VERSION : "unknown"),
      userAgent: navigator.userAgent,
      pageUrl: window.location.href,
      requestId: id,
      ...(photo ? { photo } : {}),
    } }).then(() => { if (navigator.onLine) outboxFlush(); }).catch(() => {});
    communityQueuePlaceLedgerReport({ id, status, target, lat, lon });
  }
  if (typeof requestDraw === "function") requestDraw();
}

function communityHandlePlaceChoice(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  return communityOnce(`place:${section.dataset.communityTarget}:${button.dataset.status}`, () => communityHandlePlaceChoiceNow(button, event));
}

async function communityHandlePlaceChoiceNow(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  const status = button.dataset.status;
  const hadFocus = section.contains(document.activeElement);
  const keyboard = hadFocus && Boolean(event) && event.detail === 0;
  if (status === "OPEN_CONFIRMED") {
    await communitySubmitPlace(section, status, "");
    // Confirming again from Change is idempotent: replace the local record, then leave edit mode
    // so the form closes back to the compact confirmed state rather than staying open.
    delete section.dataset.pending;
    delete section.dataset.editing;
    communityRefreshSections();
    communityRefreshPlaceConfirmation(section.dataset.communityTarget);
    communityRefreshStatusSlots();
    if (communityPlaceDetailIsOpen(section.dataset.communityTarget)) {
      communityReturnToNearbyWithReward(section.dataset.communityTarget, true, keyboard);
      return;
    }
    communityAnswered(section, hadFocus);
    return;
  } else {
    section.dataset.pending = status;
  }
  communityRefreshSections();
  const input = section.querySelector(".community-note-input");
  if (input) input.focus();
}

function communitySendPlace(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  return communityOnce(`place:${section.dataset.communityTarget}:${section.dataset.pending}`, () => communitySendPlaceNow(button, event));
}

async function communitySendPlaceNow(button, event) {
  const section = button.closest(".community-check");
  if (!section) return;
  const choice = COMMUNITY_PLACE_CHOICES.find((c) => c.status === section.dataset.pending);
  if (!choice) return;
  const input = section.querySelector(".community-note-input");
  const note = input ? input.value.trim() : "";
  const statusEl = section.querySelector(".community-status");
  const hadFocus = section.contains(document.activeElement);
  const keyboard = hadFocus && Boolean(event) && event.detail === 0;
  if (choice.noteRequired && !note) {
    if (statusEl) statusEl.textContent = "Please add a few words so we can check it.";
    return;
  }
  let photo = null;
  try {
    photo = await prepareReportPhoto(section.querySelector(".report-photo-input")?.files?.[0]);
  } catch (error) {
    if (statusEl) statusEl.textContent = error.message || "Could not prepare that photo.";
    return;
  }
  await communitySubmitPlace(section, choice.status, note, photo);
  delete section.dataset.pending;
  delete section.dataset.editing;
  communityRefreshSections();
  communityRefreshPlaceConfirmation(section.dataset.communityTarget);
  communityRefreshStatusSlots();
  if (communityPlaceDetailIsOpen(section.dataset.communityTarget)) {
    communityReturnToNearbyWithReward(section.dataset.communityTarget, false, keyboard);
    return;
  }
  communityAnswered(section, hadFocus);
}

function communityCancelNote(button) {
  const section = button.closest(".community-check");
  if (!section) return;
  delete section.dataset.pending;
  communityRefreshSections();
}

// Feedback and bug reports are part of the log too: they earn a point once they are fixed.
function communityNoteFeedback(payload) {
  if (!payload || !payload.requestId || payload.reportType === "place-check") return;
  const local = communityReadLocal();
  const text = String(payload.details || "").trim().replace(/\s+/g, " ");
  local[`feedback:${payload.requestId}`] = { id: payload.requestId, status: "FEEDBACK", ts: Date.now(), kind: "feedback", name: text.length > 42 ? `${text.slice(0, 41)}…` : text || "Feedback" };
  communityWriteLocal(local);
}

function communityForgetFeedback(payload) {
  const local = communityReadLocal();
  if (!local[`feedback:${payload.requestId}`]) return;
  delete local[`feedback:${payload.requestId}`];
  communityWriteLocal(local);
}

// --- Highlights on the map: everything the user has marked, drawn while the Community screen is open ---
// (grouped by the map's one marker pass, js/renderer.js). Green: verified or confirmed. Amber: reported as wrong, closed,
// moved or changed. Blue: a tree the user added.
const COMMUNITY_MARK_STYLE = {
  verified: { color: "#2f8a4f", halo: "rgba(47, 138, 79, 0.25)", label: "Verified" },
  questioned: { color: "#d68a0c", halo: "rgba(214, 138, 12, 0.28)", label: "Reported wrong" },
  added: { color: "#2b6cb0", halo: "rgba(43, 108, 176, 0.25)", label: "Added by you" },
  moved: { color: "#b7791f", halo: "rgba(240, 184, 58, 0.34)", label: COMMUNITY_MOVED_COPY.reportedHere },
  // A place or veteran tree in the visit history (js/visit-log.js). Its colour is a token (css/base.css), read where it is drawn.
  visited: { token: "--tree-fill", color: "var(--tree-fill)", label: "Visited" },
};
let communityTreeByRecord = null;
let communityTreeByRecordTrees = null;
let communityTreeByRecordCount = -1;

// Keyed on the same two values the Community lookup (js/renderer.js) compares: the trees array and its length.
function communityRecordCoords(record) {
  const trees = (typeof state !== "undefined" && state.trees) || null;
  const count = trees ? trees.length : 0;
  if (!communityTreeByRecord || communityTreeByRecordTrees !== trees || communityTreeByRecordCount !== count) {
    communityTreeByRecord = new Map();
    communityTreeByRecordTrees = trees;
    communityTreeByRecordCount = count;
    for (const tree of trees || []) {
      const rn = tree.recordNumber ?? tree.id;
      if (rn != null) communityTreeByRecord.set(String(rn), tree);
    }
  }
  const tree = communityTreeByRecord.get(String(record));
  return tree ? { lat: tree.latitude, lon: tree.longitude } : null;
}

function communityMarkKind(entry) {
  if (entry.status === "NEW_TREE") return "added";
  return communityStatusIsPositive(entry.status) ? "verified" : "questioned";
}

// The shared verdict on the tree whose page is open (from the overlay, so everyone's reports show), drawn
// on its own pin. Questioned and verified only: a tree with no community entry gets no mark.
function communitySelectedTreeMarks() {
  const item = state.selected && state.selected.item;
  if (!item || item.latitude == null || item.longitude == null) return [];
  const key = communityTreeTarget(item);
  const entry = key && communityOverlay.entries[key];
  if (!entry || !["verified", "confirmed", "questioned"].includes(entry.s)) return [];
  return [{ lat: Number(item.latitude), lon: Number(item.longitude), kind: entry.s === "questioned" ? "questioned" : "verified", key }];
}

let communityVisitTreeByKey = null;
let communityVisitTreeSource = null;
let communityVisitTreeCount = -1;
function communityVisitTree(key) {
  const trees = (typeof state !== "undefined" && state.trees) || [];
  if (!communityVisitTreeByKey || communityVisitTreeSource !== trees || communityVisitTreeCount !== trees.length) {
    communityVisitTreeByKey = new Map(trees.map((tree) => [treeHashKey(tree), tree]));
    communityVisitTreeSource = trees;
    communityVisitTreeCount = trees.length;
  }
  return communityVisitTreeByKey.get(key) || null;
}

// A "Visited" mark for every place, veteran tree and pond in the visit history (none while the history is off), but not for one
// that has a mark of the reader's own already (`marked`): one pin for each. Shown only: a visit earns nothing.
function communityVisitMarks(marked) {
  if (typeof readVisitLog !== "function" || !visitLogEnabled()) return [];
  const marks = [];
  for (const key of Object.keys(readVisitLog())) {
    let target = null;
    let item = null;
    if (key.startsWith("tree:")) {
      item = communityVisitTree(key.slice("tree:".length));
      target = item && communityTreeTarget(item);
    } else {
      item = typeof findPlaceByHashKey === "function" && findPlaceByHashKey(key);
      if (item) target = `place:${placeHashKey(item)}`;
      else {
        item = typeof findWaterByHashKey === "function" && findWaterByHashKey(key);
        if (item) target = `water:${key}`;
      }
    }
    if (!target || marked.has(target) || (item.aliasIds || []).some((id) => marked.has(`place:id:${id}`))) continue;
    const lat = Number(item.latitude);
    const lon = Number(item.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon)) marks.push({ lat, lon, kind: "visited", status: "VISITED", key: `visit:${target}` });
  }
  return marks;
}

// [{ lat, lon, kind, status, key }] for every report this device has made that has a position, and, unless
// `ownOnly`, a "Reported here" mark at the reported spot of every moved tree in the shared overlay (the official pin
// is not one of them: it stays where the register has it).
function communityMapMarks({ ownOnly = false } = {}) {
  const marks = [];
  for (const [key, entry] of Object.entries(communityReadLocal())) {
    let lat = Number(entry.lat);
    let lon = Number(entry.lon);
    if (!(Number.isFinite(lat) && Number.isFinite(lon)) && communityKeyTarget(key).startsWith("tree:")) {
      const found = communityRecordCoords(communityKeyTarget(key).slice(5));
      if (found) { lat = Number(found.lat); lon = Number(found.lon); }
    }
    // A place report from another device carries no position of the place (a confirmation carries none at all).
    if (key.startsWith("place:id:") && (entry.remote || !(Number.isFinite(lat) && Number.isFinite(lon))) && typeof findPlaceByHashKey === "function") {
      const place = findPlaceByHashKey(key.slice("place:".length));
      if (place) { lat = Number(place.latitude); lon = Number(place.longitude); }
    }
    if (!(Number.isFinite(lat) && Number.isFinite(lon))) continue;
    marks.push({ lat, lon, kind: communityMarkKind(entry), status: entry.status, key });
  }
  marks.push(...communityVisitMarks(new Set(marks.map((mark) => communityKeyTarget(mark.key)))));
  if (!ownOnly) {
    for (const moved of communityMovedReports()) marks.push({ lat: moved.lat, lon: moved.lon, kind: "moved", status: "MOVED", key: `moved:${moved.target}` });
  }
  return marks;
}

// Trees other walkers have added (not in the City of London register yet), from the shared overlay.
// These remain available for shared links and detail routes; map highlights are limited to the
// Community screen so they do not sit over the ordinary map's labels and pins.
function communityOverlayNewTreeMarks() {
  const marks = [];
  for (const [key, entry] of Object.entries(communityOverlay.entries || {})) {
    if (!key.startsWith("new:tree:") || !entry || (entry.s !== "new" && entry.s !== "new-confirmed")) continue;
    const lat = Number(entry.lat);
    const lon = Number(entry.lon);
    if (!(Number.isFinite(lat) && Number.isFinite(lon))) continue;
    marks.push({ lat, lon, kind: "added", status: entry.st || "NEW_TREE", key, tag: entry.tag || "", n: Number(entry.n) || 0, confirmed: entry.s === "new-confirmed" });
  }
  return marks;
}

// A walker-added tree as a selectable item (same fields as a register tree where it matters:
// latitude/longitude/point), for the map tap, the #addedtree=<tag> route and its detail screen.
function communityAddedTreeItem(mark) {
  return {
    tag: mark.tag,
    name: `Tree ${mark.tag}`,
    latitude: mark.lat,
    longitude: mark.lon,
    point: projectLonLat(mark.lon, mark.lat),
    people: mark.n,
    confirmed: mark.confirmed,
  };
}

function communityFindAddedTree(tag) {
  // Published tags are lowercase letters and digits only, so compare both sides in that form.
  const wanted = normalizeTreeNumber(tag || "");
  const mark = wanted && communityOverlayNewTreeMarks().find((m) => m.tag && normalizeTreeNumber(m.tag) === wanted);
  return mark ? communityAddedTreeItem(mark) : null;
}

// The location a single community map mark stands for, as a selection ({ type, item }) the inspector can open,
// or null when the mark has nothing to open (a coordinate-only place, an untagged added tree, or a record no longer in the data).
function communityMarkLocation(mark) {
  // A "Reported here" mark opens the tree it stands for, like that tree's own mark; a "Visited" one what was visited.
  const key = communityKeyTarget(String((mark && mark.key) || "").replace(/^(moved|visit):/, ""));
  if (key.startsWith("water:")) {
    const water = findWaterByHashKey(key.slice("water:".length));
    return water ? { type: "water", item: water } : null;
  }
  if (key.startsWith("tree:")) {
    const tree = findTreeByHashKey(`r${key.slice(5)}`);
    return tree ? { type: "tree", item: tree } : null;
  }
  if (key.startsWith("place:id:")) {
    const place = findPlaceByHashKey(key.slice("place:".length));
    return place ? { type: "landmark", item: place } : null;
  }
  if (key.startsWith("new:")) {
    let tag = key.replace(/^new:(tree:)?/, "");
    if (/^-?\d+\.\d+,-?\d+\.\d+$/.test(tag)) tag = "";
    if (!tag) return null;
    const item = communityFindAddedTree(tag)
      || communityAddedTreeItem({ lat: mark.latitude, lon: mark.longitude, tag, n: 0, confirmed: false });
    return { type: "addedtree", item };
  }
  return null;
}

function showAddedTreeDetails(item) {
  setInspectorSelectionChrome({ emoji: appIconHtml("tree", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = item.name;
  els.inspectorType.textContent = "Added by walkers";
  const distance = typeof distanceFromUser === "function" ? distanceFromUser(item) : null;
  const pill = distance != null ? `<span data-live-field="distance">${walkInfoExpandableHtml(distance)}</span>` : "";
  const topRow = `<div class="detail-top-row">${pill}${openInMapsHtml(item.latitude, item.longitude, item.name)}</div>`;
  const seen = item.confirmed ? `Found by ${item.people} people` : "Found by 1 person";
  const rows = [["Tag number", item.tag], ["Status", item.confirmed ? "Confirmed by a second walker" : "Waiting for a second walker"], ["Seen", seen], ["Official register", "Not on the City of London register yet"]];
  const cta = `<div class="community-new-tree community-added-tree-cta">
      <span class="community-new-icon">${communityIcon("plus")}</span>
      <div class="community-new-text">
        <p class="community-new-title">Found this tree too?</p>
        <p class="report-note">Stand next to it and add it from where you are. A second sighting confirms it.</p>
      </div>
      <button class="button button-ghost button-small community-add" type="button" data-action="community-confirm-added" data-tag="${escapeHtml(item.tag)}">${communityIcon("plus")}<span>I found it</span></button>
    </div>`;
  const nearbyHtml = nearbySectionsHtml({ latitude: item.latitude, longitude: item.longitude, name: item.name || "this tree", subfilterKey: "trees" });
  transitionInspectorBody(`<article class="place-detail place-detail--added-tree">${topRow}${detailsHtml(rows)}${cta}${nearbyHtml}</article>`, routeScreenDirection());
}

// "I found it too": the missing form on Tree, with the tag filled in.
function communityConfirmAddedTree(tag, button) {
  openNearbyMissingForm(button, { origin: "added-tree", kind: "tree", tag });
}

// World points the Community screen's camera should keep in view: marks within reach of the walking
// radius, the same limit the Nearby camera applies to far-off matches, so one mark across the country
// cannot shrink the map to a speck.
function communityFitPoints() {
  const origin = typeof nearbyOrigin === "function" ? nearbyOrigin() : null;
  const ratio = typeof NEARBY_OUT_OF_RADIUS_FIT_MAX_RATIO === "number" ? NEARBY_OUT_OF_RADIUS_FIT_MAX_RATIO : 12;
  const reach = typeof walkingDistanceToMetres === "function" ? walkingDistanceToMetres(state.walkingDistanceMinutes) * ratio : Infinity;
  return communityMapMarks()
    .filter((mark) => !origin || distanceMetres(origin.latitude, origin.longitude, mark.lat, mark.lon) <= reach)
    .map((mark) => projectLonLat(mark.lon, mark.lat));
}

function communityLegendHtml(marks) {
  const kinds = ["verified", "questioned", "added", "visited", "moved"].filter((kind) => marks.some((m) => m.kind === kind));
  if (!kinds.length) return "";
  return `<p class="community-legend" aria-label="Highlighted on the map">On the map: ${kinds.map((kind) => `<span class="community-legend-item"><span class="community-dot" style="background:${COMMUNITY_MARK_STYLE[kind].color}"></span>${COMMUNITY_MARK_STYLE[kind].label}</span>`).join("")}</p>`;
}

// --- "Your contributions": rank, score and a log of the user's own reports (Settings screen) ---

function communityRank(points, keptRank = 0) {
  const index = communityRankIndex(points, keptRank);
  const current = COMMUNITY_RANKS[index];
  return { name: current.name, coin: current.coin, min: current.min, next: COMMUNITY_RANKS[index + 1] || null };
}

function communityReadLog() {
  try { return JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_LOG_KEY))) || {}; } catch { return {}; }
}

// Ids of this device's reports for which the server has paid the +10 adventure reward (from the list it sends).
function communityReadAdventurePaid() {
  try { return new Set(JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_ADVENTURE_PAID_KEY))) || []); } catch { return new Set(); }
}

// What the server paid beyond the base point, per report: `{ first, confirmed, superseded }` sets of report ids, or null until a
// list from a server that says so has been stored (an older snapshot, or nothing fetched yet).
function communityReadCoinsPaid() {
  try {
    const stored = JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_COINS_PAID_KEY)));
    return stored && Array.isArray(stored.first) && Array.isArray(stored.confirmed) ? { first: new Set(stored.first), confirmed: new Set(stored.confirmed), superseded: new Set(stored.superseded || []) } : null;
  } catch { return null; }
}

// Reports the server paid that are no longer the newest on their tree (the device changed its mind afterwards). The
// device keeps one record per tree, so these come only from the server's list. Each is its own Your Finds row, so the
// rows add up to the score. A report the device now holds as its record for the tree is not repeated here.
function communityOlderPaidRows(local = communityReadLocal()) {
  let stored = [];
  try { stored = JSON.parse(localStorage.getItem(communityScoped(COMMUNITY_OLDER_PAID_KEY))) || []; } catch { stored = []; }
  if (!Array.isArray(stored)) return [];
  const held = new Set(Object.values(local).map((entry) => entry && entry.id));
  return stored
    .filter((item) => item && typeof item.key === "string" && typeof item.id === "string" && !held.has(item.id))
    .map((item) => ({ key: item.key, entry: { id: item.id, status: item.status, ts: item.ts, ...(Number.isFinite(item.lat) && Number.isFinite(item.lon) ? { lat: item.lat, lon: item.lon } : {}), counted: true, remote: true } }));
}

// False until the first list has been stored: an empty paid set before that means "not fetched", not "none paid".
function communityAdventurePaidKnown() {
  try { return localStorage.getItem(communityScoped(COMMUNITY_ADVENTURE_PAID_KEY)) !== null; } catch { return false; }
}

function communityTargetLabel(key, entry) {
  key = communityKeyTarget(key);
  if (key.startsWith("feedback:")) return { text: (entry && entry.name) || "Feedback", href: null };
  if (key.startsWith("place:")) {
    // "place:id:<osm or manual id>" selects the place on the map (the same route as #place=id:...).
    // Coordinate-only keys have no id to select by, so they stay plain text.
    // A place with its own page (/find/<slug>/ or /plaques/<slug>/) links there, the same as the rest of the app; older
    // entries keep their /find/ slug, and any other falls back to the map selection.
    const placeId = key.startsWith("place:id:") ? key.slice("place:".length) : null;
    const href = entry && entry.path ? entry.path : entry && entry.slug ? `/find/${entry.slug}/` : placeId ? `/nearby#place=${placeId}` : null;
    // A report pulled from another device carries no name: it is read from the map.
    const place = !(entry && entry.name) && placeId && typeof findPlaceByHashKey === "function" ? findPlaceByHashKey(placeId) : null;
    return { text: (entry && entry.name) || (place && place.name) || "Place", href, issueUrl: entry && entry.issueUrl };
  }
  if (key.startsWith("tree:") && typeof findTreeByHashKey === "function") {
    const tree = findTreeByHashKey(`r${key.slice(5)}`);
    if (tree) return { text: treeDisplayName(tree), href: `/nearby#tree=r${key.slice(5)}` };
    return { text: `Tree #${key.slice(5)}`, href: null };
  }
  return { text: (entry && entry.name) || "New tree", href: null };
}

// The find's own category icon for a "Your Finds" row: a tree shows its species icon (or the plain tree),
// a place found on the map shows its category icon. Anything else (feedback, unknown places) shows none.
function communityCategoryIconHtml(key) {
  key = communityKeyTarget(key);
  let html = "";
  if (key.startsWith("tree:")) {
    const tree = typeof findTreeByHashKey === "function" ? findTreeByHashKey(`r${key.slice(5)}`) : null;
    if (tree && typeof treeSpeciesIconHtml === "function") html = treeSpeciesIconHtml(tree.commonName, tree.latinName, "app-icon community-log-cat-icon");
    if (!html && typeof appIconHtml === "function") html = appIconHtml("tree", "app-icon community-log-cat-icon");
  } else if (key.startsWith("place:id:") && typeof findPlaceByHashKey === "function" && typeof landmarkEmoji === "function") {
    const place = findPlaceByHashKey(key.slice("place:".length));
    if (place) {
      const icon = landmarkEmoji(place);
      html = icon.startsWith("<img") ? icon.replace('class="app-icon', 'class="app-icon community-log-cat-icon') : escapeHtml(icon);
    }
  }
  return html;
}

// The whole screen is drawn once, as a skeleton with every element in place and empty values that shimmer
// while `is-loading`. The functions below only write text, attributes and classes into it, so nothing
// moves when the data arrives.
function communityContributionsHtml() {
  return `<section class="community-contributions">
      <h3 class="community-sr">Your contributions</h3>
      <div id="communityContributions" class="community-hero is-loading" aria-busy="true">
        <div data-hero="volatile"></div>
        <p class="settings-description" data-hero="note" role="status" hidden></p>
        <div class="community-rank-card">
          <span class="community-rank-icon" data-hero="medal">${communityLevelCoinHtml(COMMUNITY_RANKS[0])}</span>
          <div class="community-rank-text">
            <p class="community-rank"><strong data-hero="rank"></strong></p>
            <p class="community-rank-points" data-hero="rank-points"></p>
          </div>
          <div class="community-points-big" aria-hidden="true"><div class="community-points-big-row">${pointsCurrencySimpleIconHtml("community-points-big-coin", 36)}<strong data-hero="points"></strong></div><span data-hero="points-label"></span></div>
        </div>
        <p class="community-weeks" data-hero="weeks" hidden></p>
        <p class="community-weeks" data-hero="since" hidden></p>
        <div class="community-walks" data-hero="walks" hidden></div>
        <div class="community-badges community-hero-badges" data-hero="badges" hidden>
          <div data-hero="chips"></div>
        </div>
        <div class="community-progress" role="progressbar" aria-label="Progress to the next rank" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-hero="bar"><span style="width:0%"></span></div>
        <div class="community-stats">
          <div>${communityIcon("shield")}<strong data-hero="verified"></strong><span>Verified</span></div>
          <div>${communityIcon("swap")}<strong data-hero="confirmed"></strong><span>Confirmed by others</span></div>
          <div>${communityIcon("edit")}<strong data-hero="reports"></strong><span>Your Finds</span></div>
        </div>
      </div>
    </section>`;
}

function communityLogSectionHtml() {
  return `<section class="settings-section community-reports">
      <h3 class="settings-section-title">Your Finds<span id="communityReportsCount"></span></h3>
      <div id="communityLog" class="is-loading" aria-busy="true">
        <div data-log="legend"></div>
        <div data-log="filters"></div>
        <div data-log="body"><div class="community-skel-rows" aria-hidden="true"><span></span><span></span></div></div>
      </div>
    </section>`;
}

// What a walker can do right now. The first row goes to the map, where a tree's own page has the check.
// Once someone has three finds they know how to check trees, so the row steps aside and the intro line stays.
const COMMUNITY_CHECK_ROW_FINDS_LIMIT = 3;
function communityCheckRowHidden(findCount) {
  return findCount >= COMMUNITY_CHECK_ROW_FINDS_LIMIT;
}

// Hides or shows the row for the current scope's finds. The paint and every reset of the hosts call it, so a
// previous scope's state never lingers after a sign-out or identity change.
function communitySyncCheckRow(findCount = Object.keys(communityReadLocal()).length) {
  const checkRow = document.querySelector(".community-action-row");
  if (checkRow) checkRow.hidden = communityCheckRowHidden(findCount);
}

function communityActionsHtml() {
  const located = typeof hasRealLocation === "function" && hasRealLocation();
  return `<section class="community-actions">
      <div class="community-action-card">
        <a class="community-action-row" href="/nearby/trees"${communityCheckRowHidden(Object.keys(communityReadLocal()).length) ? " hidden" : ""}>
          <span class="community-action-icon">${communityIcon("locate")}</span>
          <span class="community-action-text"><strong>Check trees near you</strong><span>${located ? `Walk up to a tree and tap Verify to earn ${communityEarnInlineHtml(COMMUNITY_POINTS.verify)}` : `Turn on location to earn ${POINTS_CURRENCY.plural} for checks`}</span></span>
          ${communityIcon("chevron")}
        </a>
        <a class="community-intro" href="${COMMUNITY_EXPLAINER_URL}" target="_blank" rel="noopener"><span>Help keep the map right: check, add and fix data to earn ${POINTS_CURRENCY.plural}.</span> <u>How it works</u></a>
      </div>
    </section>`;
}

// Everything the screen shows from the user's own history is cleared whenever the hero goes back to its
// loading skeleton (or shows a note), so a previous person's rows never show beside "Loading".
// "Your walks" on the Community page: each walk started on this device, with the stops reached out of all of them, or Done.
// Nothing until a walk is started; none without the walks beta (loadedWalks is null then).
function communityWalksProgressHtml() {
  try {
    const walks = typeof loadedWalks === "function" ? loadedWalks() : null;
    if (!walks || typeof progressFor !== "function") return "";
    const rows = walks.map((walk) => ({ walk, progress: typeof walkJourneyProgress === "function" ? walkJourneyProgress(walk, progressFor(walk.id, walk.stops.length)) : progressFor(walk.id, walk.stops.length) })).filter(({ progress }) => progress.status !== "not-started");
    if (!rows.length) return "";
    const done = rows.filter(({ progress }) => progress.status === "complete").length;
    const items = rows.map(({ walk, progress }) => {
      const text = walkProgressSummaryMarkup(progress, escapeHtml);
      const icon = typeof appIconHtml === "function" ? appIconHtml(walk.icon) : "";
      const ring = typeof walkProgressMarkup === "function" ? walkProgressMarkup(progress, escapeHtml) : "";
      return `<li data-walk-progress="${escapeHtml(walk.id)}"><a class="place-walk-row community-walk-row" href="/walks/${encodeURIComponent(walk.id)}">${icon}` +
        `<span class="place-walk-text"><span class="place-walk-title">${escapeHtml(walk.title)}</span><span class="place-walk-meta">${text}</span></span>${ring}</a></li>`;
    }).join("");
    return `<div class="community-walks-heading"><h3 id="communityWalksHeading" class="detail-section-heading">Your walks</h3><span class="walks-count">${rows.length} started \u00b7 ${done} done</span></div>` +
      `<ul class="community-walks-list" aria-labelledby="communityWalksHeading">${items}</ul>`;
  } catch { return ""; }
}

function communityHeroEl(name) {
  return document.querySelector(`#communityContributions [data-hero="${name}"]`);
}

function communityResetHosts(note = "") {
  // Whatever was painted is replaced by the skeleton or a note, so the next paint must write it even if it would match.
  communityPainted = { host: null, signature: "" };
  communitySyncCheckRow();
  const hero = document.getElementById("communityContributions");
  if (hero) {
    hero.classList.add("is-loading");
    hero.classList.toggle("has-note", Boolean(note));
    hero.setAttribute("aria-busy", note ? "false" : "true");
    for (const name of ["rank", "rank-points", "points", "points-label", "verified", "confirmed", "reports", "chips"]) {
      const el = communityHeroEl(name);
      if (el) el.textContent = "";
    }
    const noteEl = communityHeroEl("note");
    if (noteEl) { noteEl.textContent = note; noteEl.hidden = !note; }
    const volatile = communityHeroEl("volatile");
    if (volatile) volatile.innerHTML = "";
    const badgesEl = communityHeroEl("badges");
    if (badgesEl) badgesEl.hidden = true;
  }
  const log = document.getElementById("communityLog");
  if (log) {
    // With a note (identity check failed) nothing is loading: no shimmering rows beside the note.
    log.classList.toggle("is-loading", !note);
    log.setAttribute("aria-busy", note ? "false" : "true");
    communityLogFocusToken = communityCaptureLogFocus() || communityLogFocusToken;
    // With a note no list follows to consume the token, so drop it rather than restore focus later.
    if (note) communityLogFocusToken = null;
    log.querySelector('[data-log="legend"]').innerHTML = "";
    log.querySelector('[data-log="filters"]').innerHTML = "";
    log.querySelector('[data-log="body"]').innerHTML = note ? "" : `<div class="community-skel-rows" aria-hidden="true"><span></span><span></span></div>`;
  }
  const badgesHost = document.getElementById("communityBadgesHost");
  if (badgesHost) badgesHost.innerHTML = "";
}

// Keyboard focus across a redraw of the Your Finds log. Capture which control has focus (by action plus its
// filter, find key or report id) before the log is rebuilt, then put focus back on its twin afterwards. When the
// control is gone (a sent report loses its "Send again") focus goes to the "Your Finds" heading, which stays put.
// Only focus that was inside the log is restored, and only if nothing else has taken it since.
let communityLogFocusToken = null;

function communityCaptureLogFocus() {
  const logHost = document.getElementById("communityLog");
  const held = document.activeElement;
  if (!logHost || !held || !held.closest || !logHost.contains(held)) return null;
  const control = held.closest("[data-action], .community-issue-link");
  if (!control) return { action: null };
  const isLink = control.classList.contains("community-issue-link");
  return {
    action: control.dataset.action || null,
    filter: control.dataset.filter || null,
    key: control.dataset.key || null,
    id: control.dataset.id || null,
    link: isLink,
    href: isLink ? control.getAttribute("href") : null,
  };
}

function communityRestoreLogFocus(token) {
  const logHost = document.getElementById("communityLog");
  if (!logHost || !token) return;
  const active = document.activeElement;
  if (active && active !== document.body && !logHost.contains(active)) return;
  let target = null;
  if (token.link) target = [...logHost.querySelectorAll(".community-issue-link")].find((el) => el.getAttribute("href") === token.href);
  else if (token.action) {
    target = [...logHost.querySelectorAll(`[data-action="${token.action}"]`)].find((el) =>
      (!token.filter || el.dataset.filter === token.filter) && (!token.key || el.dataset.key === token.key) && (!token.id || el.dataset.id === token.id));
  }
  if (!target) {
    const count = document.getElementById("communityReportsCount");
    target = count && count.closest("h3");
    if (target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  }
  if (target) target.focus({ preventScroll: true });
}

let communityLogFilter = "all";
const COMMUNITY_ATTENTION_OUTCOMES = ["failed", "waiting", "review"];
// "Completed" rather than "Confirmed": it holds every finished outcome (confirmed by others, City-validated, fixed, checked in).
const COMMUNITY_DONE_OUTCOMES = ["confirmed", "validated", "fixed", "checked", "counted"];

function communityRelativeDay(ts, now = Date.now()) {
  const days = communityLocalDay(now) - communityLocalDay(ts);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// What one Your Finds row earned, worked out from the local record and its outcome with the same rules as the
// server (COMMUNITY_POINTS). `earned` lines add up to `total`; `later` lines are points that can still arrive and
// are never counted. A rule the device cannot know is listed in `unknown`, never guessed.
const COMMUNITY_REGISTER_STATUSES = ["NEW_TREE", "NOT_HERE", "MOVED", "VERIFIED_OFFSET"];
const COMMUNITY_CORRECTION_NAMES = { NOT_HERE: "not here", MOVED: "moved", DIFFERENT_TREE: "different tree", NO_TAG_UNSURE: "no tag", NO_TAG_LIKELY_SAME: "no tag" };
// `known` is false when no outcome has come from the server for this find (outcome is then only a default).
// `final` marks a find that can never earn (the panel says "+0 points", not "so far"); `atLeast` marks a total that
// may already include bonuses the device cannot see (`maybe`), and `total` is null when nothing can be said.
function communityFindPoints(entry, outcome, known = true, adventurePaid = false, key = "", coinsPaid = null) {
  const P = COMMUNITY_POINTS;
  const earned = [];
  const later = [];
  const unknown = [];
  const maybe = [];
  let none = "";
  let final = false;
  let atLeast = false;
  const kind = entry.kind === "feedback" || entry.kind === "place" ? entry.kind : "tree";
  // The server's own record of the first-check and confirmation coins for this report, when it has answered with one
  // (null: it has not, and the outcome is read the older way). Its answer is the row's total.
  const serverSaid = Boolean(coinsPaid && known);
  const firstPaid = serverSaid && coinsPaid.first.has(entry.id);
  const confirmPaid = serverSaid && coinsPaid.confirmed.has(entry.id);
  // Another device on the same account reported on this tree later; only that report scores (the first-check coin apart).
  const superseded = serverSaid && coinsPaid.superseded.has(entry.id);
  const firstLine = ["First to check this tree", P.firstCheck];
  if (outcome === "waiting") {
    none = `Still waiting to send. ${POINTS_CURRENCY.plural[0].toUpperCase()}${POINTS_CURRENCY.plural.slice(1)} are counted once it is sent.`;
  } else if (entry.failed || outcome === "failed") {
    none = "This could not be sent, so it has earned nothing yet.";
    final = true;
  } else if (kind === "feedback") {
    if (outcome === "fixed") earned.push(["Your feedback was fixed", P.fix]);
    else { none = `Feedback earns ${communityPointsPhrase(P.fix)} once it is fixed.`; later.push(["Feedback fixed", P.fix]); }
  } else if (kind === "place") {
    if (entry.status === "OPEN_CONFIRMED") { none = `Confirming a place earns no ${POINTS_CURRENCY.plural}.`; final = true; }
    else if (outcome === "confirmed") earned.push(["A person confirmed your place report", P.placeConfirmed]);
    else { none = `A place report earns ${POINTS_CURRENCY.plural} only once it is confirmed.`; later.push(["Place report confirmed", P.placeConfirmed]); }
  } else if (entry.far || outcome === "far") {
    // The first-check coin can still sit on this row (an earlier near check on the tree, since replaced by this far one).
    none = firstPaid
      ? `Made outside the ${COMMUNITY_NEAR_METRES}m check zone, so this report earned nothing itself. The ${POINTS_CURRENCY.singular} below is from your earlier check.`
      : `Made outside the ${COMMUNITY_NEAR_METRES}m check zone, so it earns ${communityPointsPhrase(0)}.`;
    final = true;
  } else if (superseded && kind === "tree") {
    // A register reward is paid per device and report, so it can still reach this older report (outcome "validated").
    none = outcome === "validated"
      ? `A later report on this tree from your account counts instead, so this check itself adds no ${POINTS_CURRENCY.plural}.`
      : `A later report on this tree from your account counts instead, so this one adds no ${POINTS_CURRENCY.plural} of its own.`;
    final = true;
  } else if (entry.remote && !known) {
    unknown.push(`${POINTS_CURRENCY.plural[0].toUpperCase()}${POINTS_CURRENCY.plural.slice(1)} for this find`, "Confirmed by others");
  } else if (entry.status === "MOVED_CONFIRMED") {
    const coins = POINTS_CURRENCY.plural;
    if (outcome === "counted") {
      none = `Counted. The first places for ${coins} were already taken, so no ${coins}.`;
      final = true;
    } else if (outcome !== "confirmed" && !communityMovedConfirmPays(entry, communityKeyTarget(key) || null)) {
      none = `The first places for ${coins} are already taken, so this earns no ${coins}. Your check still helps.`;
      final = true;
    } else if (outcome === "confirmed") earned.push(["Confirmed a moved tree at its reported spot", P.movedConfirm]);
    else { none = `Confirming at the reported spot earns ${communityPointsPhrase(P.movedConfirm)} once it is checked.`; later.push(["Confirmed at the reported spot", P.movedConfirm]); }
  } else if (communityIsVerifyStatus(entry.status) && entry.adventure && !known && !adventurePaid) {
    // The server pays +10 for an eligible adventure check and +1 otherwise, and has not listed this report yet: the
    // device cannot tell which, so no number is shown until it answers.
    unknown.push(`${POINTS_CURRENCY.plural[0].toUpperCase()}${POINTS_CURRENCY.plural.slice(1)} for this find`);
  } else if (communityIsVerifyStatus(entry.status)) {
    // The adventure flag is only the device's claim: +10 is shown once the server has paid it, the verify point until then.
    const paid = Boolean(entry.adventure && adventurePaid);
    // A pin-off check can be made from further out than an ordinary verify.
    const verified = entry.status === "VERIFIED_OFFSET"
      ? `Verified a tree within ${COMMUNITY_MOVED_REACH_METRES}m of its pin`
      : `Verified a tree you stood next to within ${COMMUNITY_NEAR_METRES}m`;
    earned.push([paid ? "First nearby-tree adventure" : verified, paid ? P.adventure : P.verify]);
    if (firstPaid) earned.push(firstLine);
    if (serverSaid ? confirmPaid : outcome === "confirmed" || outcome === "validated") earned.push(["Another person confirmed the same tree", P.verifyConfirmed]);
    else later.push(["Another person confirms the same tree", P.verifyConfirmed]);
  } else if (entry.status === "NEW_TREE") {
    earned.push(["Added a missing tree", P.newTree]);
    if (serverSaid ? confirmPaid : outcome === "confirmed") earned.push(["A second person found the same tree", P.newTreeSecondFinder]);
    else if (serverSaid && outcome === "validated") { /* the server paid what it paid; nothing may be hiding in the total */ }
    else if (outcome === "validated") maybe.push(["A second person found the same tree", P.newTreeSecondFinder]);
    else later.push(["A second person finds the same tree", P.newTreeSecondFinder]);
  } else if (outcome === "confirmed") {
    earned.push(["Others agreed with your report", P.correction]);
  } else if (outcome === "validated") {
    maybe.push(["Others agreed with your report", P.correction]);
  } else {
    const name = COMMUNITY_CORRECTION_NAMES[entry.status] || "this kind of";
    none = `A "${name}" report earns ${communityPointsPhrase(P.correction)} once another walker agrees.`;
    later.push(["Another walker agrees with your report", P.correction]);
  }
  // The first-check coin belongs to the person's first verify of a tree, and stays with them if they later changed their
  // mind, so it can sit on a row whose latest report is a problem report (or a far one); it is already there on a verify row.
  if (firstPaid && kind === "tree" && !unknown.length && !earned.includes(firstLine)) earned.push(firstLine);
  if (kind === "tree" && !entry.far && COMMUNITY_REGISTER_STATUSES.includes(entry.status) && !unknown.length) {
    if (outcome === "validated") { earned.push(["The City of London register agrees", P.register]); atLeast = maybe.length > 0; }
    else later.push(["The City of London register agrees", P.register, true]);
  }
  const total = unknown.length ? null : earned.reduce((sum, [, n]) => sum + n, 0);
  return { total, earned, later, unknown, maybe, none, final, atLeast };
}

function communityFindPointsHtml(points, id, open) {
  const total = points.total;
  const word = pointsCurrencyWord(total);
  const heading = total === null ? `${POINTS_CURRENCY.plural[0].toUpperCase()}${POINTS_CURRENCY.plural.slice(1)} not known yet`
    : points.final ? `+${total} ${word}`
    : points.atLeast ? `At least +${total} ${word} earned`
    : `+${total} ${word} earned so far`;
  const list = points.earned.length
    ? `<ul class="community-find-reasons">${points.earned.map(([text, n]) => `<li><span>${escapeHtml(text)}</span> <strong>+${n}</strong></li>`).join("")}</ul>`
    : "";
  const none = points.none ? `<p class="community-find-none">${communityCoinPointsHtml(escapeHtml(points.none))}</p>` : "";
  const unknown = points.unknown.map((text) => `<p class="community-find-none">${escapeHtml(text)}: not known yet</p>`).join("");
  const maybe = points.maybe.length
    ? `<p class="community-find-later-title">May already be counted in your total</p><ul class="community-find-reasons is-later">${points.maybe.map(([text, n]) => `<li><span>${escapeHtml(text)}</span> <strong>+${n}</strong></li>`).join("")}</ul>`
    : "";
  const later = points.later.length
    ? `<p class="community-find-later-title">Can still arrive later</p><ul class="community-find-reasons is-later">${points.later.map(([text, n, upTo]) => `<li><span>${escapeHtml(text)}</span> <strong>${communityEarnInlineHtml(n, { upTo, prefix: true })}</strong></li>`).join("")}</ul>`
    : "";
  return `<div class="community-find-points" id="${escapeHtml(id)}"${open ? "" : " hidden"}><p class="community-find-total${total === 0 ? " is-zero" : ""}">${pointsCurrencyIconHtml("community-find-total-coin", 16)}<strong>${escapeHtml(heading)}</strong></p>${list}${none}${unknown}${maybe}${later}</div>`;
}

function communityFindChipHtml(points) {
  return points.total === null ? `<span class="community-points-chip is-zero">${communityPointsCoinHtml()}?</span>` : communityPointsChipHtml(points.total);
}

// A row key made safe for an id and a data attribute. Distinct keys must stay distinct, so a short hash of the
// original key is appended to the sanitised text.
function communityFindKey(key) {
  const text = String(key);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.replace(/[^A-Za-z0-9_-]/g, "_")}-${hash.toString(36)}`;
}

let communityOpenFinds = new Set();
function communityToggleFind(button) {
  const panel = document.getElementById(button.getAttribute("aria-controls"));
  if (!panel) return;
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  panel.hidden = !open;
  const id = button.dataset.key;
  if (open) communityOpenFinds.add(id); else communityOpenFinds.delete(id);
}

// Counts the signed-in opens whose account score and report list are still being fetched: the hero and log stay
// on their skeleton rather than draw local-only totals or "No reports yet" as if they were the account's. A count,
// not a flag, so that when opens overlap the first to finish does not clear the skeleton the second still needs.
let communityServerDataPending = 0;
function communityServerDataIsPending() { return communityServerDataPending > 0; }

// Counts the opens that drew from this device's own cache while /api/auth/me is still being asked (stale-while-
// revalidate). Only the remembered account's own scope is read, and the screen is redrawn the moment the answer
// says it was someone else's (see the `switched` path in communityRefreshAccountOnce).
let communityCachedPaints = 0;

// Whether this device already holds something worth drawing for the remembered scope: a cached score, outcomes
// or reports. An empty device (anonymous or not) has nothing to show early, so it keeps the skeleton until known.
function communityHasCachedView() {
  return Boolean(communityReadScore()) || Object.keys(communityReadLocal()).length > 0 || Object.keys(communityReadLog()).length > 0;
}

// The outbox ids last read. The screen is painted from these at once; the IndexedDB read that confirms them runs behind it.
let communityOutboxIds = new Set();
// Latest render wins: a read that finishes after a newer render has started is dropped, so an older view never replaces a newer one.
let communityRenderSeq = 0;
// What the screen last showed, and the host it was drawn into. A paint that would draw the same thing is skipped, so a
// refresh that changes nothing does not rebuild a find's toggle under a reader's finger or focus.
let communityPainted = { host: null, signature: "" };

async function communityRenderContributions() {
  const host = document.getElementById("communityContributions");
  if (!host) return;
  if (communityServerDataIsPending()) return;
  // Not drawn from storage until we know whose it is (see communityOpenContributions), whoever asks.
  // While /api/auth/me has answered but the device link is not decided, whose scope is in use is not known: nothing is drawn.
  if (communityAccountSwitching) return;
  if (!communityIdentitySettled && navigator.onLine && !communityIdentityFailed && !communityCachedPaints) return;
  const remembered = communityReadAccount();
  if (communityIdentityFailed && remembered && remembered.signedIn) {
    communityShowIdentityFailed();
    return;
  }
  const seq = ++communityRenderSeq;
  // Paint now with the outbox ids last read, so a cached view is on screen with the panel's slide, not after an IndexedDB read.
  communityPaintContributions(communityOutboxIds);
  const waitingIds = new Set((await outboxList()).map((item) => item.id));
  communityOutboxIds = waitingIds;
  if (seq !== communityRenderSeq) return;
  communityPaintContributions(waitingIds);
}

function communityPaintContributions(waitingIds) {
  const host = document.getElementById("communityContributions");
  if (!host) return;
  const local = communityReadLocal();
  const score = communityDisplayScore(communityReadScore(), local, waitingIds);
  const rank = communityRank(score.points, score.keptRank);
  const outcomes = communityReadLog();
  const adventurePaid = communityReadAdventurePaid();
  const coinsPaid = communityReadCoinsPaid();
  const span = rank.next ? rank.next.min - rank.min : 1;
  // A kept rank can sit above the coins so far: the bar stays empty until they pass its own target.
  const progress = rank.next ? Math.min(100, Math.max(0, Math.round(((score.points - rank.min) / span) * 100))) : 100;
  const toNext = rank.next ? `${pointsCurrencyPhrase(rank.next.min - score.points)} to ${escapeHtml(rank.next.name)}` : "Top rank";
  const olderRows = communityOlderPaidRows(local).map(({ key, entry }) => ({ key, entry, rowKey: `${key}#${entry.id}` }));
  const entries = [...Object.entries(local).map(([key, entry]) => ({ key, entry })), ...olderRows].map(({ key, entry, rowKey = key }) => {
    // An outcome this app does not know (a newer server) is treated as no answer yet, never printed.
    const answer = Object.prototype.hasOwnProperty.call(COMMUNITY_OUTCOME_TEXT, outcomes[entry.id]) ? outcomes[entry.id] : "";
    const outcome = waitingIds.has(entry.id) ? "waiting"
      : entry.failed ? "failed"
      : entry.kind === "feedback" ? (outcomes[entry.id] === "fixed" ? "fixed" : "sent")
      : entry.kind === "place" && entry.status === "OPEN_CONFIRMED" ? "checked"
      : entry.kind === "place" ? (outcomes[entry.id] === "confirmed" ? "confirmed" : "sent")
      : (answer || (entry.far ? "far" : "pending"));
    // A confirmation at a reported spot is not waiting for a second opinion: the server checks it against the move.
    return { key, rowKey, entry, outcome: entry.status === "MOVED_CONFIRMED" && outcome === "pending" ? "checking" : outcome };
  }).sort((a, b) => (COMMUNITY_ATTENTION_OUTCOMES.includes(b.outcome) - COMMUNITY_ATTENTION_OUTCOMES.includes(a.outcome)) || b.entry.ts - a.entry.ts);
  const attention = entries.filter((e) => COMMUNITY_ATTENTION_OUTCOMES.includes(e.outcome)).length;
  const filter = ["attention", "done"].includes(communityLogFilter) ? communityLogFilter : "all";
  const shown = entries.filter((e) => filter === "all" || (filter === "attention" ? COMMUNITY_ATTENTION_OUTCOMES : COMMUNITY_DONE_OUTCOMES).includes(e.outcome));
  const rows = shown.map(({ key, rowKey, entry, outcome }) => {
    const label = communityTargetLabel(key, entry);
    const catIcon = communityCategoryIconHtml(key);
    const name = label.href ? `<a href="${escapeHtml(label.href)}">${escapeHtml(label.text)}</a>` : escapeHtml(label.text);
    // Feedback is not a check of a tree or place, so it carries no ring.
    const ringState = entry.kind === "feedback" ? "" : communityStatusRowState(entry.status);
    const known = outcomes[entry.id] !== undefined;
    const findPoints = communityFindPoints(entry, outcome, known, adventurePaid.has(entry.id), key, coinsPaid);
    const safeKey = communityFindKey(rowKey);
    const panelId = `community-find-${safeKey}`;
    const isOpen = communityOpenFinds.has(safeKey);
    const pointsName = findPoints.total === null ? `? ${POINTS_CURRENCY.plural} not known` : `${findPoints.atLeast ? "at least " : ""}+${findPoints.total} ${pointsCurrencyWord(findPoints.total)}`;
    const pointsHtml = `<button type="button" class="community-find-toggle" data-action="community-find-toggle" data-key="${escapeHtml(safeKey)}" aria-expanded="${isOpen}" aria-controls="${escapeHtml(panelId)}" aria-label="${escapeHtml(`${pointsName}, ${label.text}: why?`)}">${communityFindChipHtml(findPoints)}${communityIcon("chevron")}</button>${communityFindPointsHtml(findPoints, panelId, isOpen)}`;
    return `<li class="community-log-item${ringState ? ` is-${ringState}` : ""}">
        <span class="community-log-icon">${catIcon ? `<span class="community-log-cat" aria-hidden="true">${catIcon}</span>${communityIcon(COMMUNITY_STATUS_ICON[entry.status] || "check", "community-icon community-log-badge")}` : communityIcon(COMMUNITY_STATUS_ICON[entry.status] || "check")}</span>
        <span class="community-log-main"><span class="community-log-name">${name}</span><span class="community-log-status">${escapeHtml(COMMUNITY_STATUS_TEXT[entry.status] || entry.status)}${entry.ts ? ` · ${escapeHtml(communityRelativeDay(entry.ts))}` : ""}</span></span>
        <span class="community-pill community-outcome-${outcome}">${communityIcon(COMMUNITY_OUTCOME_ICON[outcome])}${escapeHtml(COMMUNITY_OUTCOME_TEXT[outcome])}</span>${label.issueUrl && /^https:\/\/github\.com\//.test(label.issueUrl) ? `<a class="community-issue-link" href="${escapeHtml(label.issueUrl)}" target="_blank" rel="noopener">View on GitHub</a>` : ""}${entry.failed ? `<span class="community-log-error"><span>${escapeHtml(entry.failed)}</span> <button type="button" class="community-link" data-action="community-retry" data-id="${escapeHtml(entry.id)}">Send again</button></span>` : ""}${pointsHtml}
      </li>`;
  }).join("");
  const volatileNote = waitingIds.size && typeof outboxIsDurable === "function" && !outboxIsDurable();
  const filters = entries.length >= 3
    ? `<div class="community-filter" role="group" aria-label="Filter your reports">${[["all", "All"], ["attention", `Needs attention${attention ? ` (${attention})` : ""}`], ["done", "Completed"]].map(([id, text]) => `<button type="button" class="community-filter-btn${filter === id ? " is-active" : ""}" data-action="community-log-filter" data-filter="${id}" aria-pressed="${filter === id}">${text}</button>`).join("")}</div>`
    : "";
  const empty = uiEmptyStateHtml({ className: "community-empty", title: "No reports yet", hintHtml: `Open a tree or a place and tap “Help check”. You get ${communityEarnInlineHtml(COMMUNITY_POINTS.verify)} for each tree you check, and another when someone else agrees.` });
  const bodyHtml = rows ? `<ul class="community-log">${rows}</ul>` : entries.length ? `<p class="empty community-empty community-empty-filter">${filter === "attention" ? "Nothing needs attention. Reports that fail to send or wait for review show here." : "No completed reports yet. They appear once others agree or a report is fixed."}</p>` : empty;
  const legendHtml = communityLegendHtml(communityMapMarks());
  const medalHtml = communityLevelCoinHtml(rank);
  const chipsHtml = communityBadgeChipsHtml(score, local);
  const weeksText = communityWeeksWalkedText(communityWeeksWalked(local));
  communityNoteVisitIfScopeChanged();
  const sinceText = communitySinceLastVisitLine(local);
  const walksHtml = communityWalksProgressHtml();
  // Everything this paint would write. Identical to what is on screen (and nothing is still loading): nothing is written.
  communityPatchSinceLine(); // the line is kept out of the signature: it follows the overlay on its own
  const signature = JSON.stringify([score.points, score.verified, score.confirmed, rank.name, progress, toNext, filters, legendHtml, bodyHtml, medalHtml, chipsHtml, weeksText, walksHtml, volatileNote, entries.length, attention, host.id]);
  if (communityPainted.host === host && communityPainted.signature === signature && !host.classList.contains("is-loading")) return;
  communityPainted = { host, signature };
  const setHero = (name, value) => { const el = communityHeroEl(name); if (el) el.textContent = value; };
  const currencyWord = pointsCurrencyWord(score.points);
  setHero("note", "");
  const noteEl = communityHeroEl("note");
  if (noteEl) noteEl.hidden = true;
  const volatileEl = communityHeroEl("volatile");
  if (volatileEl) volatileEl.innerHTML = volatileNote ? `<p class="community-log-error">This browser can't save waiting reports. Keep the app open until they are sent.</p>` : "";
  const medalEl = communityHeroEl("medal");
  if (medalEl) medalEl.innerHTML = medalHtml;
  setHero("rank", rank.name);
  const weeksEl = communityHeroEl("weeks");
  if (weeksEl) { weeksEl.textContent = weeksText; weeksEl.hidden = !weeksText; }
  const sinceEl = communityHeroEl("since");
  if (sinceEl) { sinceEl.textContent = sinceText; sinceEl.hidden = !sinceText; }
  const walksEl = communityHeroEl("walks");
  if (walksEl) { walksEl.innerHTML = walksHtml; walksEl.hidden = !walksHtml; }
  const chipsEl = communityHeroEl("chips");
  if (chipsEl) {
    chipsEl.innerHTML = chipsHtml;
    const badgesEl = communityHeroEl("badges");
    if (badgesEl) {
      badgesEl.hidden = !chipsEl.innerHTML;
    }
  }
  host.classList.remove("is-loading", "has-note");
  host.setAttribute("aria-busy", "false");
  setHero("rank-points", `${score.points} ${currencyWord} · ${rank.next ? `${pointsCurrencyPhrase(rank.next.min - score.points)} to ${rank.next.name}` : "Top rank"}`);
  setHero("points", String(score.points));
  const bigScore = host.querySelector(".community-points-big");
  if (bigScore) bigScore.classList.toggle("is-zero", !(score.points > 0));
  setHero("points-label", currencyWord);
  setHero("verified", String(score.verified));
  setHero("confirmed", String(score.confirmed));
  setHero("reports", String(entries.length));
  communitySyncCheckRow(entries.length);
  const bar = communityHeroEl("bar");
  if (bar) {
    bar.setAttribute("aria-valuenow", String(progress));
    bar.setAttribute("aria-valuetext", `${rank.name}, ${progress}% of the way to ${rank.next ? rank.next.name : "the top rank"}`);
    bar.firstElementChild.style.width = `${progress}%`;
  }
  const badgesHost = document.getElementById("communityBadgesHost");
  if (badgesHost) badgesHost.innerHTML = "";
  const countHost = document.getElementById("communityReportsCount");
  if (countHost) countHost.textContent = entries.length ? ` (${entries.length})` : "";
  const logHost = document.getElementById("communityLog");
  if (logHost) {
    // The list is rebuilt below; a keyboard user keeps their place.
    const focusToken = communityCaptureLogFocus() || communityLogFocusToken;
    communityLogFocusToken = null;
    logHost.classList.remove("is-loading");
    logHost.setAttribute("aria-busy", "false");
    logHost.querySelector('[data-log="legend"]').innerHTML = legendHtml;
    logHost.querySelector('[data-log="filters"]').innerHTML = filters;
    logHost.querySelector('[data-log="body"]').innerHTML = rows ? `<ul class="community-log">${rows}</ul>` : entries.length ? `<p class="empty community-empty community-empty-filter">${filter === "attention" ? "Nothing needs attention. Reports that fail to send or wait for review show here." : "No completed reports yet. They appear once others agree or a report is fixed."}</p>` : empty;
    communityRestoreLogFocus(focusToken);
  }
}

// Reports the server holds for this person (this device and, when signed in, every device on the account)
// are shown in the log too. Only well-formed fields are kept; a report still waiting to send, one that failed,
// or one on this device that is as new or newer always wins over the server's copy.
const COMMUNITY_REMOTE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function communityMergeRemoteReports(local, remote, waitingIds = new Set()) {
  const merged = { ...local };
  let changed = false;
  for (const r of Array.isArray(remote) ? remote : []) {
    if (!r || typeof r !== "object" || !COMMUNITY_REMOTE_ID_RE.test(String(r.id || ""))) continue;
    if (!Object.prototype.hasOwnProperty.call(COMMUNITY_STATUS_TEXT, r.status)) continue;
    const kind = r.kind === "place" || r.kind === "feedback" ? r.kind : "tree";
    const target = typeof r.target === "string" && /^(tree|place):\S{1,120}$/.test(r.target) ? r.target : null;
    const tag = typeof r.tagNumber === "string" || typeof r.tagNumber === "number" ? String(r.tagNumber).trim().slice(0, 20) : "";
    const key = target && r.status === "MOVED_CONFIRMED" ? communityMovedConfirmKey(target) : target || (kind === "feedback" ? `feedback:${r.id}` : tag ? communityNewTreeKey(merged, tag) : null);
    const ts = Number(r.ts);
    if (!key || !Number.isFinite(ts)) continue;
    const existing = merged[key];
    if (existing && (existing.id === r.id || waitingIds.has(existing.id) || existing.failed || Number(existing.ts) >= ts)) continue;
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    merged[key] = {
      id: r.id,
      status: r.status,
      ts,
      ...(Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {}),
      ...(kind === "place" ? { kind: "place" } : kind === "feedback" ? { kind: "feedback", name: "Feedback" } : {}),
      ...(tag && !target ? { name: `Tree ${tag}` } : {}),
      counted: true,
      remote: true,
    };
    changed = true;
  }
  return { local: merged, changed };
}

// Keeps the register-paid reports that another, newer report on the same tree has replaced as the device's record.
function communityStoreOlderPaid(local, remote) {
  const held = new Set(Object.values(local).map((entry) => entry && entry.id));
  const older = [];
  for (const r of Array.isArray(remote) ? remote : []) {
    if (!r || held.has(r.id) || !COMMUNITY_REMOTE_ID_RE.test(String(r.id || ""))) continue;
    if (r.kind === "place" || r.kind === "feedback") continue;
    // A report the server paid a coin for (the first check, a confirmation or the adventure reward) keeps its row even
    // when another device on the account has since made a newer report on the same tree, so the rows add up to the total.
    const paidCoin = r.firstPaid === true || r.confirmPaid === true || r.adventurePaid === true;
    if (!(paidCoin ? Object.prototype.hasOwnProperty.call(COMMUNITY_STATUS_TEXT, r.status) : r.outcome === "validated" && COMMUNITY_REGISTER_STATUSES.includes(r.status))) continue;
    const target = typeof r.target === "string" && /^tree:\S{1,74}$/.test(r.target) ? r.target : null;
    const tag = typeof r.tagNumber === "string" || typeof r.tagNumber === "number" ? String(r.tagNumber).trim().slice(0, 20) : "";
    const key = target || (!r.target && tag ? communityNewTreeKey(local, tag) : null);
    const ts = Number(r.ts);
    // Only when a newer report holds the tree's record; otherwise the record itself is this report.
    if (!key || !Number.isFinite(ts) || !local[key]) continue;
    older.push({ key, id: r.id, status: r.status, ts, ...(Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)) ? { lat: Number(r.lat), lon: Number(r.lon) } : {}) });
  }
  const key = communityScoped(COMMUNITY_OLDER_PAID_KEY);
  try {
    const next = JSON.stringify(older);
    const changed = (localStorage.getItem(key) ?? "[]") !== next;
    localStorage.setItem(key, next);
    return changed;
  } catch { return false; }
}

// Entries that came from the server rather than from this device. Dropped when the signed-in account
// changes, so one person's history is never shown to the next person to use the same browser.
function communityClearRemoteEntries() {
  if (typeof communityLeaderboardClear === "function") communityLeaderboardClear();
  const local = communityReadLocal();
  let changed = false;
  for (const [key, entry] of Object.entries(local)) {
    if (entry && entry.remote) { delete local[key]; changed = true; }
  }
  if (changed) communityWriteLocal(local);
  try { localStorage.removeItem(communityScoped(COMMUNITY_LOG_KEY)); localStorage.removeItem(communityScoped(COMMUNITY_ADVENTURE_PAID_KEY)); localStorage.removeItem(communityScoped(COMMUNITY_COINS_PAID_KEY)); localStorage.removeItem(communityScoped(COMMUNITY_OLDER_PAID_KEY)); } catch {}
  // The cached score belongs to the account that just left; the next visitor must not see it.
  try {
    localStorage.removeItem(communityScoped(COMMUNITY_SCORE_KEY));
    localStorage.removeItem(communityScoped(COMMUNITY_SCORE_AT_KEY));
  } catch {}
  communityForgetPulls();
}

async function communityRefreshLog() {
  if (!navigator.onLine) return;
  if (!(await communityWhenIdentityKnown())) return;
  const scope = communityRequestScope();
  try {
    communityPulling.set(scope, Date.now()); // the Community screen's pull counts for communitySyncAccount too
    const data = await fetch(`${COMMUNITY_OVERLAY_URL}?me=${encodeURIComponent(communityDeviceId())}&list=1`)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!data) return;
    // The account changed while it was in flight, here or in another tab: not this scope's answer.
    if (communityRequestScope() !== scope || communityAccountLeftElsewhere()) return;
    const outcomes = {};
    const paid = [];
    const firstPaid = [];
    const confirmPaid = [];
    const superseded = [];
    // Only a server that sends both flags on every report is taken as saying what it paid.
    let coinsKnown = Array.isArray(data.reports);
    for (const report of data.reports || []) {
      outcomes[report.id] = report.outcome;
      if (report.adventurePaid === true) paid.push(report.id);
      if (typeof report.firstPaid !== "boolean" || typeof report.confirmPaid !== "boolean" || typeof report.superseded !== "boolean") coinsKnown = false;
      if (report.superseded === true) superseded.push(report.id);
      if (report.firstPaid === true) firstPaid.push(report.id);
      if (report.confirmPaid === true) confirmPaid.push(report.id);
    }
    const kept = () => [COMMUNITY_LOG_KEY, COMMUNITY_ADVENTURE_PAID_KEY, COMMUNITY_COINS_PAID_KEY]
      .map((key) => localStorage.getItem(communityScoped(key))).join("\n");
    const before = kept();
    if (coinsKnown) localStorage.setItem(communityScoped(COMMUNITY_COINS_PAID_KEY), JSON.stringify({ first: firstPaid, confirmed: confirmPaid, superseded }));
    else localStorage.removeItem(communityScoped(COMMUNITY_COINS_PAID_KEY));
    localStorage.setItem(communityScoped(COMMUNITY_LOG_KEY), JSON.stringify(outcomes));
    localStorage.setItem(communityScoped(COMMUNITY_ADVENTURE_PAID_KEY), JSON.stringify(paid));
    const waiting = new Set((await outboxList()).map((item) => item.id));
    if (communityRequestScope() !== scope) return;
    const merged = communityMergeRemoteReports(communityReadLocal(), data.reports, waiting);
    const olderChanged = communityStoreOlderPaid(merged.local, data.reports);
    if (merged.changed || olderChanged) {
      if (merged.changed && typeof badgeMomentSyncLog === "function") badgeMomentSyncLog(() => communityWriteLocal(merged.local));
      else if (merged.changed) communityWriteLocal(merged.local);
      communityRefreshSections({ keepOpenForms: true }); // an open tree or place shows it where it is
      communityRefreshStatusSlots();
      communityLiveAll(".community-place-status-chip-slot").forEach((slot) => communityRefreshPlaceConfirmation(slot.dataset.placeKey));
      communityPointsHudSync();
      communityMarksChanged();
      if (typeof requestDraw === "function") requestDraw();
      // A list that answers after the screen has drawn (past the skeleton bound) still updates the hero and log.
      if (state.selected && state.selected.type === "community" && !communityServerDataIsPending()) communityRenderContributions();
    }
    communityNotePull(scope);
    return { changed: merged.changed || olderChanged || kept() !== before };
  } catch {} finally {
    communityPulling.delete(scope);
  }
}

// Marks arrived after the screen opened (another device's history): draw them, and for someone away from the
// forest, whose camera frames only their own marks, frame the new ones.
// The fit is coalesced to one per animation frame, so a burst of writes from another tab parses storage and
// restarts the camera once, on the latest marks.
// Pending is tied to the visit (state.selected), so a frame that never fires for a closed screen cannot block the next visit.
let communityFitPending = null;
function communityMarksChanged() {
  if (!(state.selected && state.selected.type === "community")) return;
  if (typeof communityFramesOwnMarksOnly === "function" && communityFramesOwnMarksOnly() && typeof fitCommunityOwnMarks === "function") {
    const visit = state.selected;
    const fit = () => {
      if (communityFitPending === visit) communityFitPending = null;
      if (state.selected && state.selected.type === "community" && communityFramesOwnMarksOnly()) fitCommunityOwnMarks({ animate: true });
    };
    if (typeof requestAnimationFrame !== "function") fit();
    else if (communityFitPending !== visit) { communityFitPending = visit; requestAnimationFrame(fit); }
  }
  if (typeof requestDraw === "function") requestDraw();
}

// --- Sign-in: optional. Points work anonymously; an account lets them follow the person across devices ---
function communityAccountHtml() {
  return `<section class="community-account" id="communityAccount" aria-live="polite">
      <p class="community-account-line is-loading" data-account="line"><span class="community-skel-text" aria-hidden="true"></span></p>
      <div data-account="note"></div>
      <div data-account="offline" role="status"></div>
      <div data-account="recover" hidden>${communityRecoveryHtml()}</div>
    </section>`;
}

// Who is signed in, as last told by /api/auth/me. Kept in memory as well as in storage: where storage is
// blocked the page must still know which account it is acting for, or it would file reports under the wrong id.
let communityAccountMemory;

function communityReadAccount() {
  if (communityAccountMemory !== undefined) return communityAccountMemory;
  try { return JSON.parse(localStorage.getItem(COMMUNITY_ACCOUNT_KEY)) || null; } catch { return null; }
}

// Sign-in inside the native app (js/native.js Native.auth, spec/spec-native.md): the system browser and a token
// instead of a cookie. Where the shell has no such support the app keeps the signed-out-only behaviour.
const communityNativeWithoutSignin = () => Native.isNative && !Native.auth;

const COMMUNITY_SIGNIN_LABEL = `Sign in to take your ${POINTS_CURRENCY.plural} with you`;
const COMMUNITY_NATIVE_SIGNIN_FAILED = "Sign-in didn’t work. Please try again.";
const COMMUNITY_NATIVE_SIGNIN_ENDED = `Your sign-in ended. Sign in again to keep your ${POINTS_CURRENCY.plural} with you.`;
const COMMUNITY_NATIVE_SIGNIN_OFFLINE = "You're offline. Sign in when you're back online.";

// The sign-in control in its current state: the button, "Signing in…" with a way out while the browser is open,
// and "Try again" after a failure (the sentence itself is communityNativeSigninNote).
function communityNativeSigninButtonHtml(className, label) {
  const auth = Native.auth;
  if (auth.status === "inProgress") {
    // Once the link is back and the code is being traded there is nothing left to cancel.
    const cancel = auth.exchanging ? "" : `<button class="community-link community-signin-cancel" type="button" data-action="native-signin-cancel">Cancel</button>`;
    return `<button class="${className}" type="button" id="nativeSigninButton" disabled>Signing in…</button>${cancel}`;
  }
  return `<button class="${className}" type="button" id="nativeSigninButton" data-action="native-signin">${auth.status === "failed" ? "Try again" : label}</button>`;
}

function communityNativeSigninNote() {
  const auth = Native.auth;
  if (!auth) return "";
  if (auth.status !== "failed") return auth.status === "signedOut" && auth.endedNotice ? COMMUNITY_NATIVE_SIGNIN_ENDED : "";
  return auth.failure === "offline" ? COMMUNITY_NATIVE_SIGNIN_OFFLINE : COMMUNITY_NATIVE_SIGNIN_FAILED;
}

// The account (or the sign-in controls) changed under a screen that is already drawn. A token gained or lost
// re-asks who is signed in, once any request already in flight has finished; progress alone only redraws the control.
function communityNativeAuthChanged(event) {
  if (event.session) {
    // Signed in is shown from the token's own account at once, not after /api/auth/me and the device link have answered.
    const known = Native.auth.account;
    if (known) {
      communityApplyHeader(known);
      const line = document.querySelector('#communityAccount [data-account="line"]');
      if (line) { line.hidden = true; line.innerHTML = ""; }
    }
    const refresh = () => {
      if (typeof communityScreenOpen === "function" && communityScreenOpen()) return communityOpenContributions();
      return communityRefreshAccount().then(() => { communitySyncAccount({ force: true }); });
    };
    Promise.resolve(communityAccountInflight).catch(() => {}).then(refresh).catch(() => {}).then(() => {
      if (typeof settingsRepaintAccount === "function") settingsRepaintAccount();
      if (Native.auth.account && typeof settingsRecheckBeta === "function") return settingsRecheckBeta();
    });
    return;
  }
  const account = communityReadAccount();
  if (document.getElementById("communityAccount") && !(account && account.signedIn)) communityRenderAccount(account);
  if (typeof settingsRepaintAccount === "function") settingsRepaintAccount();
}
// Load-time wiring is guarded: tests load this file with no Native global, and the web has Native.auth null.
if (typeof Native !== "undefined" && Native.auth) Native.auth.onChange(communityNativeAuthChanged);
// The sign-in, cancel and sign-out controls live in the title panel as well as the screen body, so one document
// listener serves them all (the screen's own click handler only covers the body).
if (typeof Native !== "undefined" && Native.auth && typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    const hit = (selector) => event.target && event.target.closest && event.target.closest(selector);
    if (hit("[data-action='native-signin']")) { event.preventDefault(); Native.auth.start(); }
    else if (hit("[data-action='native-signin-cancel']")) { event.preventDefault(); Native.auth.cancel(); }
    else if (hit("[data-action='native-signout'], #communitySignOut")) { event.preventDefault(); Native.auth.signOut(); }
  });
}

// On the web Sign in and Sign out leave the app, which offline would end on a browser error page (the same
// rule as Settings, setupSettingsAccountRow). Sign out sits in the title panel, so this listens on the document.
function communitySetOfflineNote(text) {
  const note = document.querySelector('#communityAccount [data-account="offline"]');
  if (!note) return;
  note.innerHTML = text ? `<p class="community-account-note">${escapeHtml(text)}</p>` : "";
  if (text) note.scrollIntoView({ block: "nearest" });
}
if (typeof Native !== "undefined" && !Native.isNative && typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("click", (event) => {
    const link = !navigator.onLine && event.target && event.target.closest
      && event.target.closest("#communitySignOut, #communityAccount a[href^='/api/auth/login']");
    if (!link) return;
    event.preventDefault();
    communitySetOfflineNote(link.id === "communitySignOut"
      ? "You're offline. Signing out needs an internet connection."
      : "You're offline. Signing in needs an internet connection.");
  });
  window.addEventListener("online", () => communitySetOfflineNote(""));
}

const COMMUNITY_SIGNIN_DISMISSED_KEY = "ff-community-signin-dismissed-v1";

function communityDismissSignin() {
  try { localStorage.setItem(COMMUNITY_SIGNIN_DISMISSED_KEY, "1"); } catch {}
  communityRenderAccount(communityReadAccount());
}

// The one rule for a provider picture, shared by the account card and the nav tab (js/points-hud.js): an https
// address of at most 300 characters, otherwise "".
function communityAvatarUrl(account) {
  const url = account && typeof account.picture === "string" ? account.picture : "";
  return /^https:\/\//i.test(url) && url.length <= 300 ? url : "";
}

// The signed-in person's provider picture as a small round icon, or "" when there is none. Only an https address
// is used (the server checks too), the image is loaded from the provider's host without sending a referrer, and
// if it fails to load it removes itself so the text beside it stays.
function accountAvatarHtml(account) {
  const url = communityAvatarUrl(account);
  if (!url) return "";
  return `<img class="account-avatar" src="${escapeHtml(url)}" alt="" width="36" height="36" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`;
}

const COMMUNITY_HEADER_SUBTITLE = `Checks, ${POINTS_CURRENCY.plural} and new trees`;

// The Community title panel follows the account: signed in, the provider picture takes the tree's place, the
// subtitle names the person and Sign out sits in the top-right corner; otherwise (signed out, still loading,
// identity check failed) it is the tree and the plain subtitle. Only while the Community screen is the open one.
let communityHeaderIcon = null;
function communityApplyHeader(account) {
  if (typeof communityScreenOpen !== "function" || !communityScreenOpen()) return;
  if (typeof els === "undefined" || !els.inspectorType || !els.inspectorTitleEmoji) return;
  const signedIn = Boolean(account && account.signedIn);
  const url = signedIn ? communityAvatarUrl(account) : "";
  const iconHtml = url
    ? `<img class="account-avatar title-avatar" src="${escapeHtml(url)}" alt="" width="40" height="40" loading="lazy" referrerpolicy="no-referrer" onerror="communityTitleAvatarFailed(this)">`
    : headerUiIconHtml("community");
  // Redrawn only when it differs: replacing an identical icon detaches the node the screen (and a tap on it) holds.
  if (!(communityHeaderIcon && communityHeaderIcon.html === iconHtml && communityHeaderIcon.node.parentNode === els.inspectorTitleEmoji)) {
    els.inspectorTitleEmoji.innerHTML = iconHtml;
    communityHeaderIcon = { html: iconHtml, node: els.inspectorTitleEmoji.firstElementChild };
  }
  if (signedIn) els.inspectorType.innerHTML = `Signed in as <strong>${escapeHtml(account.name)}</strong>`;
  else els.inspectorType.textContent = COMMUNITY_HEADER_SUBTITLE;
  const signOut = document.getElementById("communitySignOut");
  if (signOut) signOut.hidden = !signedIn;
}

// A picture that cannot load gives the slot back to the community icon.
function communityTitleAvatarFailed(image) {
  if (image.parentNode) image.parentNode.innerHTML = headerUiIconHtml("community");
}

// The account (hash) that was given a new device id here because the browser's own belonged to someone else. Its
// note outlives the check that found that out: kept for the life of the page, until the account changes.
const COMMUNITY_FRESH_START_NOTE = "Someone else's account already uses this browser's earlier reports, so you're starting fresh here.";
let communityFreshStartAccount = "";

function communityFreshStartNote(account) {
  return account && account.signedIn && account.account === communityFreshStartAccount ? COMMUNITY_FRESH_START_NOTE : "";
}

// Writes into the account section drawn once by communityAccountHtml: the sentence, any note, and whether the
// backup disclosure applies (signed out only). `null` puts it back to its loading state.
function communityRenderAccount(account, note = "") {
  communityPointsHudSync(); // wherever the account is applied, the nav face and total follow it (the card may not be open)
  communityApplyHeader(account);
  const host = document.getElementById("communityAccount");
  if (!host) return;
  const line = host.querySelector('[data-account="line"]');
  const noteEl = host.querySelector('[data-account="note"]');
  const recover = host.querySelector('[data-account="recover"]');
  if (!note && Native.auth && !(account && account.signedIn)) note = communityNativeSigninNote();
  if (!note) note = communityFreshStartNote(account);
  noteEl.innerHTML = note ? `<p class="community-account-note" role="status">${escapeHtml(note)}</p>` : "";
  line.classList.remove("is-loading");
  line.classList.remove("is-identity-failed");
  line.classList.toggle("community-account-quiet", !(account && account.signedIn));
  // The app's sign-in controls (or none, without the plugins): see settingsAccountHtml (js/settings.js).
  // Signed in, the sentence and Sign out live in the title panel (communityApplyHeader), so the line is empty.
  line.hidden = Boolean(account && account.signedIn);
  line.innerHTML = account && account.signedIn
    ? ""
    : (Native.auth ? communityNativeSigninButtonHtml("button community-signin-button", COMMUNITY_SIGNIN_LABEL)
      : Native.isNative ? "" : `<a class="button community-signin-button" href="/api/auth/login?return=/community">${COMMUNITY_SIGNIN_LABEL}</a>`);
  recover.hidden = Boolean(account && account.signedIn);
  // The section is built once, so the code is written again: a restore or an account change can alter which one is in use.
  const codeEl = recover.querySelector("#communityRecoveryCode");
  if (codeEl) codeEl.textContent = communityRecoveryCode();
}

// Identity unknown while a signed-in account is remembered: no history is shown, but the account section
// offers a way forward (re-run the check, or sign in again; the app has its own sign-in button).
const COMMUNITY_IDENTITY_FAILED_NOTE = "Couldn't check your sign-in just now.";

function communityShowIdentityFailed() {
  communityResetHosts(COMMUNITY_IDENTITY_FAILED_NOTE);
  // A background redraw of a line that already shows this state leaves it alone, so keyboard focus stays on its control.
  const drawn = document.querySelector('#communityAccount [data-account="line"]');
  const shown = Boolean(drawn && !drawn.hidden && drawn.classList.contains("is-identity-failed"));
  communityResetAccount(shown);
  const host = document.getElementById("communityAccount");
  if (!host || shown) return;
  const line = host.querySelector('[data-account="line"]');
  line.hidden = false;
  line.classList.remove("is-loading");
  line.classList.add("community-account-quiet", "is-identity-failed");
  line.innerHTML = `<button class="community-link" type="button" data-action="community-identity-retry">Try again</button>${Native.auth ? `<button class="community-link" type="button" data-action="native-signin">Sign in</button>` : Native.isNative ? "" : `<a class="community-link" href="/api/auth/login?return=/community">Sign in</a>`}`;
}

async function communityIdentityRetry() {
  // A retry shows loading consistently: a background render must not redraw the failed buttons mid-flight.
  communityIdentityFailed = false;
  await communityOpenContributions();
  const again = document.querySelector('#communityAccount [data-action="community-identity-retry"]');
  if (again) again.focus();
}

function communityResetAccount(keepLine = false) {
  communityApplyHeader(null);
  const host = document.getElementById("communityAccount");
  if (!host) return;
  const line = host.querySelector('[data-account="line"]');
  if (!keepLine) {
    line.hidden = false;
    line.classList.add("is-loading");
    line.classList.remove("community-account-quiet", "is-identity-failed");
    line.innerHTML = `<span class="community-skel-text" aria-hidden="true"></span>`;
  }
  host.querySelector('[data-account="note"]').innerHTML = "";
  communitySetOfflineNote("");
  host.querySelector('[data-account="recover"]').hidden = true;
}

// Learn who is signed in, and link this device to that account once. A 409 is shown, not retried.
// One refresh at a time: the Community screen can be opened twice in quick succession, and two refreshes
// would both see "not linked yet" and post the link twice.
let communityAccountInflight = null;
// True from the moment /api/auth/me has answered and the account is stored until the refresh is over (the device
// may still be linking, which can change whose scope it is). Not while /me has simply not answered yet.
let communityAccountSwitching = false;
// True once /api/auth/me has actually ANSWERED on this page; false again whenever an attempt fails (a refused or
// unreadable answer, a thrown request, a timeout). Not touched by "offline" (nothing to ask) nor by Try again. The
// nav, which shows the remembered account's face and total on every screen, trusts only this, not
// communityIdentitySettled (which an offline pass also sets) or communityIdentityFailed (which Try again clears).
let communityIdentityConfirmed = false;
// True when a DIFFERENT account just signed in on this browser and its device link did not succeed: with no device of
// its own the page keeps acting as the browser's own device, which belongs to the previous account. The nav then stays
// closed (online or offline) rather than show the new account's face with that scope. A same-account refused link
// does not set it (that scope is the account's own as far as the Community screen shows). It is per page: a reload,
// or another tab that has already stored the new account, does not see the switch.
let communityScopeForeign = false;

// Resolves as soon as the current refresh has stored /api/auth/me's answer (before the device link finishes), or
// when the refresh ends without one. For screens that only read the account; anything that sends a request
// for a device still waits for communityRefreshAccount / communityWhenIdentityKnown.
let communityAccountAnswered = Promise.resolve("ok");
let communityAccountAnsweredResolve = null;

function communityRefreshAccount() {
  if (communityAccountInflight) return communityAccountInflight;
  communityAccountAnswered = new Promise((resolve) => { communityAccountAnsweredResolve = resolve; });
  communityAccountInflight = communityRefreshAccountOnce().then((result) => {
    communityIdentityFailed = result === "failed";
    if (!communityIdentityFailed) communityIdentitySettled = true;
    return result;
  }).finally(() => {
    communityAccountInflight = null;
    communityAccountSwitching = false;
    if (communityAccountAnsweredResolve) communityAccountAnsweredResolve(communityIdentityFailed ? "failed" : "ok");
    // Answered or failed: the nav follows now that the flags say which (it holds still from the answer until here).
    communityPointsHudSync();
  });
  return communityAccountInflight;
}

// While /api/auth/me has not answered on this page (or the last attempt failed) the remembered account's face and total
// may be a previous person's: the nav fails closed like the Community screen, with no face and no total for a
// remembered signed-in account until it is confirmed. Offline there is nothing to ask and the last known account
// stands; the native app has no account; a browser with no one signed in has no one to show. A device link that
// fails after the answer does not hold the nav: the Community screen shows the same scope (and says so in a note).
function communityHudIdentityHeld() {
  if (communityNativeWithoutSignin()) return false;
  const known = communityReadAccount();
  if (!known || !known.signedIn) return false;
  if (communityScopeForeign) return true;
  return navigator.onLine && !communityIdentityConfirmed;
}

// The account is being switched (the answer is in, the device is not linked yet), so whose face and total
// belong together is not decided: the nav keeps what it shows until it is. This is not true while /api/auth/me is
// merely waiting for its answer: then nothing is in doubt that communityHudIdentityHeld does not already cover.
function communityHudAccountPending() {
  return communityAccountSwitching;
}

// Until /api/auth/me has answered once on this page, the stored account may be a previous person's, so
// nothing that names a device on the network goes out yet: a request must never carry the last account's id
// while someone else is signing in. A failed answer does not count as one: while a signed-in account is
// remembered and the check keeps failing, those requests stay unsent (an anonymous browser has no one to leak).
let communityIdentitySettled = false;
let communityIdentityFailed = false;
// Whose scope a request was made for: the account plus the device id communityScoped sees. A response is written
// only if this is still the same when it arrives.
function communityRequestScope() {
  const account = communityReadAccount();
  return `${account && account.signedIn ? account.account : ""}|${communityDeviceId()}`;
}
// Also while a later refresh is in flight or its device link is undecided (communityAccountSwitching): the device id
// is then still the previous account's. Never called from inside the refresh itself, and the refresh is bounded by
// its own 6 s timeouts, so this cannot wait for ever.
async function communityWhenIdentityKnown() {
  if (!communityIdentitySettled || communityAccountInflight || communityAccountSwitching) await communityRefreshAccount();
  const known = communityReadAccount();
  return !(communityIdentityFailed && known && known.signedIn);
}

// For a report the user has just made. While a sign-in answer is in but the device link is undecided (or an
// identity refresh is still running), the device id is the previous account's: a report stamped now would be filed
// under the wrong person and written into the wrong scope. The report waits for the refresh to end (it is bounded by
// its own 6 s timeouts, and never throws), then reads the decided id. Nothing is waited for in the ordinary case.
async function communityWhenDeviceDecided() {
  while (communityAccountInflight || communityAccountSwitching) {
    if (!communityAccountInflight) break; // switching with no refresh running cannot happen; never spin
    await communityAccountInflight.catch(() => {});
  }
}

async function communityPostLink(deviceId) {
  const response = await fetch("/api/auth/link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId }),
    signal: AbortSignal.timeout(6000),
  }).catch((error) => {
    // No answer in time is a failed link, the same as a refusal. Any other failure still throws to the caller.
    if (error && (error.name === "TimeoutError" || error.name === "AbortError")) return null;
    throw error;
  });
  if (!response) return { ok: false, status: 0, error: "" };
  const body = response.ok ? {} : await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, error: body.error || "", deviceDeleted: response.status === 410 && Boolean(body.deviceDeleted) };
}

const COMMUNITY_NATIVE_ACCOUNT_NOTE = `Your ${POINTS_CURRENCY.plural} stay on this device. Signing in isn't available in the app yet.`;

// --- Deleting the account (Settings > Your account; spec-community.md "Data deletion") ---
const COMMUNITY_DELETE_URL = "/api/auth/delete-account";
// A request that ran out of time answers "not finished"; the same request carries on where it stopped.
const COMMUNITY_DELETE_ATTEMPTS = 3;

// How often this page has been told the account was deleted (communityRefreshAccountOnce).
let communityDeletionsSeen = 0;

// The hash the server names a deleted device id by (lib/deleted-devices.js), or "" where the browser cannot hash.
async function communityDeviceHash(id) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ff-device:${id}`));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  } catch { return ""; }
}

// Everything this browser holds under deleted device ids is forgotten, so nothing of it is sent again or shown:
// their reports, score, history and queued uploads, and the ids themselves (a new one is made when next needed).
async function communityForgetDevices(gone) {
  await outboxPurge((item) => Boolean(item.payload) && gone.has(item.payload.deviceId));
  const devices = communityAccountDevices();
  for (const [key, id] of Object.entries(devices)) {
    if (gone.has(id)) { delete devices[key]; delete communityAccountDevicesMemory[key]; }
  }
  try {
    const primary = communityPrimaryDeviceId();
    // Whether a scoped key (communityScoped) belongs to a deleted id.
    const isGone = (key) => { const colon = key.indexOf(":"); return gone.has(colon < 0 ? primary : key.slice(colon + 1)); };
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("ff-community-") || [COMMUNITY_NUDGE_OFF_KEY, COMMUNITY_ACCOUNT_DEVICES_KEY, COMMUNITY_ACCOUNT_KEY, COMMUNITY_LINKED_KEY].includes(key)) continue;
      if (isGone(key)) localStorage.removeItem(key);
    }
    if (typeof badgeMomentForget === "function") badgeMomentForget(isGone);
    if (typeof collectionsForgetPending === "function") collectionsForgetPending(isGone);
    if (gone.has(String(localStorage.getItem(COMMUNITY_LINKED_KEY)).split("|")[0])) localStorage.removeItem(COMMUNITY_LINKED_KEY);
    localStorage.setItem(COMMUNITY_ACCOUNT_DEVICES_KEY, JSON.stringify(devices));
  } catch {}
  if (gone.has(communityVolatileDeviceId)) communityVolatileDeviceId = null;
  if (gone.has(communitySpareDeviceMemory)) communitySpareDeviceMemory = "";
  try { if (gone.has(localStorage.getItem(COMMUNITY_SPARE_DEVICE_KEY))) localStorage.removeItem(COMMUNITY_SPARE_DEVICE_KEY); } catch {}
  // Someone else's account holds the id this browser would fall back to: nothing more is sent under it.
  if (Object.values(communityAccountDevices()).includes(communityBrowserDeviceId())) {
    const spare = communityRandomId();
    let kept = false;
    try {
      localStorage.setItem(COMMUNITY_SPARE_DEVICE_KEY, spare);
      kept = localStorage.getItem(COMMUNITY_SPARE_DEVICE_KEY) === spare;
    } catch {}
    communitySpareDeviceMemory = kept ? "" : spare;
  }
  communityPreviousVisits.clear();
  communityOutboxIds = new Set();
  communityMarksInvalidate();
  communityHighValueChanged();
  communityPointsHudSync();
}

// The server refused this id as deleted. Only an id this browser still uses needs forgetting.
async function communityForgetDeletedDevice(deviceId) {
  if (![communityPrimaryDeviceId(), communityBrowserDeviceId(), ...Object.values(communityAccountDevices())].includes(deviceId)) return;
  await communityForgetDevices(new Set([deviceId]));
  communityRefreshStatusSlots();
  // Signed in: the account may be what was deleted. Not awaited (the account check itself calls this), but a report
  // sent next waits for it (communityWhenDeviceDecided).
  const account = communityReadAccount();
  if (account && account.signedIn) communityRefreshAccount().catch(() => {});
}

// The account is gone. `answer` names the sign-ins (`accounts`, merged ones included) and device-id hashes (`devices`)
// that went. Another account's records on a shared browser are left alone, as are preferences and what was never tied
// to an account (walk progress, visit history).
async function communityForgetDeletedAccount(account, answer = {}) {
  const accounts = new Set(answer.accounts && answer.accounts.length ? answer.accounts : [account]);
  const hashes = new Set(answer.devices || []);
  const devices = communityAccountDevices();
  const primary = communityPrimaryDeviceId();
  const others = new Set(Object.entries(devices).filter(([key]) => !accounts.has(key)).map(([, id]) => id));
  const gone = new Set([...accounts].map((key) => devices[key]).filter(Boolean));
  // An account with no device record here acts as the browser's own id. Where the server names the devices that went
  // (none included) and this browser can hash, only those names say whether that id goes.
  const named = Array.isArray(answer.devices) && Boolean(await communityDeviceHash(primary));
  if (!named && account && accounts.has(account) && !devices[account] && !others.has(primary)) gone.add(primary);
  for (const id of new Set([primary, communityBrowserDeviceId(), ...Object.values(devices)])) {
    if (hashes.has(await communityDeviceHash(id))) gone.add(id);
  }
  // The server named the devices that went, so the browser's first id stays unless it is one of them.
  const primaryHash = hashes.size ? await communityDeviceHash(primary) : "";
  if (primaryHash && !hashes.has(primaryHash)) gone.delete(primary);
  for (const key of accounts) { delete devices[key]; delete communityAccountDevicesMemory[key]; }
  if (accounts.has(communityFreshStartAccount)) communityFreshStartAccount = "";
  try { localStorage.setItem(COMMUNITY_ACCOUNT_DEVICES_KEY, JSON.stringify(devices)); } catch {}
  await communityForgetDevices(gone);
  communityForgetPulls();
  communityAccountMemory = { signedIn: false };
  // The testers' board and the chosen name held in the page were that account's.
  if (typeof communityLeaderboardClear === "function") communityLeaderboardClear();
  communityFeaturesMemory = { community: false, at: Date.now(), v: 2 };
  try {
    for (const key of [COMMUNITY_ACCOUNT_KEY, COMMUNITY_LINKED_KEY, "ff-beta-name-v1", "ff-beta-welcome-v1"]) localStorage.removeItem(key);
    localStorage.setItem(COMMUNITY_FEATURES_KEY, JSON.stringify(communityFeaturesMemory));
  } catch {}
  if (typeof applyFeatureGates === "function") applyFeatureGates();
  communityPointsHudSync();
}

// Whether the server is known to count this device as the account's, linking it now if need be.
async function communityDeviceLinked(account) {
  const deviceId = communityDeviceId();
  try {
    if (localStorage.getItem(COMMUNITY_LINKED_KEY) === `${deviceId}|${account}`) return true;
  } catch {}
  return (await communityPostLink(deviceId).catch(() => ({ ok: false }))).ok;
}

// "deleted", "failed" (try again) or "signedOut" (the sign-in had already ended).
async function communityDeleteAccount() {
  const seen = communityDeletionsSeen;
  // Not waited for: the token is forgotten at once, and the server has already revoked it.
  const deleted = () => { if (Native.auth) Native.auth.signOut(); return "deleted"; };
  await communityRefreshAccount().catch(() => {});
  // An earlier attempt whose answer was lost had worked.
  if (communityDeletionsSeen !== seen) return deleted();
  const known = Native.auth ? Native.auth.account : communityReadAccount();
  if (!known || !known.signedIn) return "signedOut";
  // Its reports go with the account only once it is linked; wiping it otherwise would leave them on the server.
  if (!(await communityDeviceLinked(known.account))) return "failed";
  await outboxHold();
  let outcome = "unknown";
  let status = 0;
  try {
    for (let attempt = 0; attempt < COMMUNITY_DELETE_ATTEMPTS; attempt += 1) {
      outcome = "unknown";
      const response = await fetch(COMMUNITY_DELETE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "delete" }),
        signal: AbortSignal.timeout(30000),
      });
      status = response.status;
      if (!response.ok) break;
      const body = await response.json();
      if (body && body.deleted === true) {
        await communityForgetDeletedAccount(known.account, body);
        outcome = "deleted";
        break;
      }
      outcome = "unfinished";
    }
  } catch {
    outcome = "unknown";
  }
  if (outcome !== "unknown") {
    outboxRelease();
    return outcome === "deleted" ? deleted() : "failed";
  }
  // No usable answer: the account check says which it was, and the queue waits for it.
  outboxAwaitConfirm();
  await communityRefreshAccount().catch(() => {});
  if (communityDeletionsSeen !== seen) return deleted();
  return status === 401 ? "signedOut" : "failed";
}

// Resolves "ok" once /api/auth/me has answered (and the device is linked), "offline" when there is no network
// (the last known account stands), or "failed" when the network is there but who is signed in could not be found out.
async function communityRefreshAccountOnce() {
  // The app has no sign-in (its cookie redirect cannot come back into the shell, and /api/auth/* is not
  // open to it), so there is no one to ask about: it is always this device, anonymously.
  if (communityNativeWithoutSignin()) {
    communityAccountMemory = { signedIn: false };
    communityMarksInvalidate();
    communityRenderAccount(communityAccountMemory, COMMUNITY_NATIVE_ACCOUNT_NOTE);
    outboxConfirmHold();
    return "ok";
  }
  // The app with no token has no one to ask about: signed out, with no request (and none while offline).
  if (Native.auth) await Native.auth.ready;
  const nobody = Boolean(Native.auth) && !Native.auth.token();
  // No answer to be had (offline, a server error): the sign-in itself stands, so the account the token names is shown.
  const rememberNativeAccount = () => {
    const named = Native.auth && Native.auth.account;
    const current = communityReadAccount();
    if (!named || (current && current.signedIn && current.account === named.account)) return;
    communityAccountMemory = named;
    try { localStorage.setItem(COMMUNITY_ACCOUNT_KEY, JSON.stringify(named)); } catch {}
    communityMarksInvalidate();
  };
  if (!navigator.onLine && !nobody) { rememberNativeAccount(); return "offline"; }
  let answered = false;
  try {
    let account = { signedIn: false };
    if (!nobody) {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal: AbortSignal.timeout(6000) });
      // A token the server refused was dropped by the fetch wrapper: that is an answer (signed out), not a failure.
      const droppedToken = Boolean(Native.auth) && !Native.auth.token();
      if (!response.ok && !droppedToken) {
        communityIdentityConfirmed = false;
        if (Native.auth) { rememberNativeAccount(); return "offline"; }
        return "failed";
      }
      if (response.ok) account = await response.json();
    }
    let previous = communityReadAccount();
    // The account has been deleted (from another device, or by a request whose answer was lost): what this browser
    // holds for it goes. Anything of it already being sent is refused by the server.
    if (account.accountDeleted) {
      const gone = previous && previous.signedIn ? previous.account : (account.accounts || [])[0];
      if (gone) await communityForgetDeletedAccount(gone, account);
      communityDeletionsSeen += 1;
      account = { signedIn: false };
      previous = null;
    }
    // Whether a deletion whose outcome was unknown happened is now settled: the queue can go.
    outboxConfirmHold();
    // Signed out, or a different account on this browser: nothing of the last account's server history or
    // link stays behind. Cleared while the stored account still names the previous one, so it is that
    // account's own device scope that is cleaned.
    const switched = previous && previous.signedIn && (!account.signedIn || (previous.account && previous.account !== account.account));
    if (switched) {
      communityClearRemoteEntries();
      // A view drawn from the cache was the previous account's: it goes now, not once the device link is done.
      if (communityCachedPaints > 0) communityResetHosts();
    }
    communityAccountMemory = account;
    try { localStorage.setItem(COMMUNITY_ACCOUNT_KEY, JSON.stringify(account)); } catch {}
    communityMarksInvalidate();
    communityAccountSwitching = true; // the answer is in: whose device this is may change until the link is done
    communityIdentityConfirmed = true;
    answered = true;
    if (communityAccountAnsweredResolve) communityAccountAnsweredResolve("ok");
    if (switched || !account.signedIn) localStorage.removeItem(COMMUNITY_LINKED_KEY);

    let note = "";
    if (!account.signedIn) communityScopeForeign = false;
    if (!account.signedIn || account.account !== communityFreshStartAccount) communityFreshStartAccount = "";
    if (account.signedIn && account.account) {
      const devices = communityAccountDevices();
      // A different account takes over this browser: until its own device is linked, the scope in use is the previous account's.
      // An account that already has a device record here acts as its own device, so it never raises the flag.
      const takesOver = Boolean(switched && previous.account && previous.account !== account.account && !devices[account.account]);
      if (takesOver) communityScopeForeign = true;
      let deviceId = devices[account.account] || communityBrowserDeviceId();
      if (localStorage.getItem(COMMUNITY_LINKED_KEY) !== `${deviceId}|${account.account}`) {
        let linked = await communityPostLink(deviceId);
        if (linked.deviceDeleted) {
          await communityForgetDeletedDevice(deviceId);
          deviceId = communityAccountDevices()[account.account] || communityBrowserDeviceId();
          linked = await communityPostLink(deviceId);
        }
        if (!linked.ok && linked.status === 409 && !devices[account.account]) {
          // This browser's own id already belongs to another account. Rather than show that account's
          // history and score to this one (or file this one's reports under it), this account gets a new
          // device id of its own on this browser, with its own local history.
          deviceId = communityRandomId();
          linked = await communityPostLink(deviceId);
          if (linked.ok) communityFreshStartAccount = account.account;
        }
        if (linked.ok) {
          communitySaveAccountDevice(account.account, deviceId);
          communityScopeForeign = false;
          try { localStorage.setItem(COMMUNITY_LINKED_KEY, `${deviceId}|${account.account}`); } catch {}
        } else {
          note = linked.error || "Couldn't link this device right now.";
        }
      }
      if (communityAccountDevices()[account.account]) communityScopeForeign = false;
      // A failed link's own note comes first; this one is back at the next check that has none.
      if (!note) note = communityFreshStartNote(account);
      if (communityAccountDevicesUnsaved && communityAccountDevices()[account.account]) {
        note = `${note ? `${note} ` : ""}This browser can't save your sign-in here, so history made on it won't be remembered after you close this page. Your account's other devices are not affected.`;
      }
    }
    // Who is signed in decides whose device history the rows and pins read.
    communityRefreshStatusSlots();
    communityRenderAccount(account, note);
    return "ok";
  } catch {
    // A failure before the answer closes the nav; one after it (the device link throwing) does not take the answer back.
    if (!answered) communityIdentityConfirmed = false;
    if (!answered && Native.auth && Native.auth.token()) { rememberNativeAccount(); return "offline"; }
    return "failed";
  }
}

// Who is signed in decides which device's history and score belong on this screen, so nothing is drawn from
// storage until that is known: otherwise a second person on a shared browser could see the first person's
// rows for a moment. Offline there is nothing to ask and the last known account stands. If the network is there
// but the answer is not, a signed-in browser shows no history at all; an anonymous one carries on as normal.
async function communityOpenContributions() {
  const remembered = communityReadAccount();
  const scopeOf = (account) => `${account && account.signedIn ? account.account : ""}|${communityDeviceId()}`;
  const paintedScope = scopeOf(remembered);
  // Stale-while-revalidate: with something cached the screen is drawn from it straight away and the checks below run
  // behind it. Otherwise (or offline, which only ever draws from the device) it starts from the skeleton.
  // Never while an identity answer is being settled (communityAccountSwitching): the scope in storage is then undecided.
  const fromCache = navigator.onLine && !communityNativeWithoutSignin() && !communityAccountSwitching && communityHasCachedView();
  if (!navigator.onLine) communityRenderAccount(remembered);
  else if (fromCache) {
    // Nothing that names a remembered signed-in account (face, name, avatar request) until /api/auth/me confirms it:
    // its account section and header stay neutral. Only the hero and log draw from the cache.
    if (remembered && remembered.signedIn) communityResetAccount();
    else communityRenderAccount(remembered);
    communityCachedPaints += 1;
  } else {
    // A screen that is already drawn (reopened, or the account changed in another tab) still shows the last
    // account until this answers: put it back to a neutral state first.
    communityResetAccount();
    communityResetHosts();
  }
  let identity;
  try {
    if (fromCache) await communityRenderContributions();
    identity = await communityRefreshAccount();
  } finally {
    if (fromCache) communityCachedPaints -= 1;
  }
  const known = communityReadAccount();
  // Went offline before the check started: nothing to ask, the last known account stands (as in the offline branch above).
  if (identity === "offline") communityRenderAccount(known);
  if (identity === "failed" && known && known.signedIn) {
    communityShowIdentityFailed();
    if (typeof communityLeaderboardHide === "function") communityLeaderboardHide();
    return;
  }
  if (typeof communityLeaderboardLoad === "function") communityLeaderboardLoad();
  // A signed-in account's totals and reports live on the server: keep the skeleton until that has been tried
  // (answered, failed or timed out), unless the cached view is already on screen. Anonymous and offline browsers
  // draw from the device straight away.
  // If the answer put someone else's scope in charge, what was drawn from the cache is dropped first.
  if (fromCache && scopeOf(known) !== paintedScope) communityResetHosts();
  const stillShown = fromCache && !(document.getElementById("communityContributions") || document.createElement("div")).classList.contains("is-loading");
  const waitForServer = navigator.onLine && !!(known && known.signedIn) && !stillShown;
  if (!waitForServer && !stillShown) await communityRenderContributions();
  if (waitForServer) communityServerDataPending += 1;
  try {
    // The skeleton waits at most 6 s; the requests are not cancelled, so a late answer is still merged and drawn.
    let bound;
    const bounded = new Promise((resolve) => { bound = setTimeout(resolve, 6000); });
    await Promise.race([Promise.all([communityRefreshScore(), communityRefreshLog()]), bounded]);
    clearTimeout(bound);
  } finally {
    if (waitForServer) communityServerDataPending -= 1;
  }
  await communityRenderContributions();
}
