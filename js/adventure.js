// First-location adventure: offer one nearby veteran tree when Community is available. The
// challenge is intentionally local-first so the suggestion still works around the forest with a
// weak connection; the eventual tree check carries the adventure flag to the Community ledger.

const TREE_ADVENTURE_SEEN_KEY = "ff-tree-adventure-seen-v1";
const TREE_ADVENTURE_ACTIVE_KEY = "ff-tree-adventure-active-v1";
let treeAdventureRetryTimer = null;
let treeAdventureTargetItem = null;
let treeAdventureOverlayAttempted = false;
let treeAdventureOverlayWait = null;
let treeAdventureFeatureAttempts = 0;
const TREE_ADVENTURE_FEATURE_ATTEMPTS = 6;

// Map highlight for the tree the open notice names. It lives exactly as long as the notice is
// open; the pulse loop redraws only the overlay canvas (where drawAdventureHighlight paints) and
// is cancelled the moment the cue goes, so nothing keeps running.
const TREE_ADVENTURE_PULSE_MS = 1500;
let treeAdventureHighlightOn = false;
let treeAdventurePulseFrame = null;
let treeAdventurePulseStart = 0;
let treeAdventureLastDraw = 0;
// The pulse is slow, so redraw the overlay at about 30 fps; the rAF loop itself keeps running.
const TREE_ADVENTURE_PULSE_FRAME_MS = 33;
const treeAdventureHighlightStyle = { item: null, phase: 0, fill: "#e4cc85", ring: "#806100", halo: "rgba(240, 184, 58, 0.5)" };

function treeAdventureCssColour(name, fallback) {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch { return fallback; }
}

function treeAdventureHighlight() {
  if (!treeAdventureHighlightOn || !treeAdventureTargetItem) return null;
  treeAdventureHighlightStyle.item = treeAdventureTargetItem;
  return treeAdventureHighlightStyle;
}

function treeAdventurePulseTick(now) {
  treeAdventurePulseFrame = null;
  if (!treeAdventureHighlightOn) return;
  if (now - treeAdventureLastDraw >= TREE_ADVENTURE_PULSE_FRAME_MS) {
    treeAdventureLastDraw = now;
    treeAdventureHighlightStyle.phase = ((now - treeAdventurePulseStart) % TREE_ADVENTURE_PULSE_MS) / TREE_ADVENTURE_PULSE_MS;
    // While a tilt change is still catching up, the main draw repaints the overlay together with
    // the map; painting it here would put the pins at the new tilt over a map at the old one.
    const mapInSync = typeof tiltRotateXDeg !== "function" || Math.abs(tiltRotateXDeg() - state.renderedTiltRotateXDeg) <= 0.05;
    if (mapInSync && typeof drawOverlay === "function") drawOverlay();
  }
  treeAdventurePulseFrame = requestAnimationFrame(treeAdventurePulseTick);
}

function treeAdventureHighlightStop() {
  treeAdventureHighlightOn = false;
  if (treeAdventurePulseFrame != null) cancelAnimationFrame(treeAdventurePulseFrame);
  treeAdventurePulseFrame = null;
  treeAdventureHighlightStyle.item = null;
  if (typeof requestDraw === "function") requestDraw();
}

function treeAdventureHighlightStart() {
  treeAdventureHighlightStyle.fill = treeAdventureCssColour("--cta", "#e4cc85");
  treeAdventureHighlightStyle.ring = treeAdventureCssColour("--gold-ink", "#806100");
  treeAdventureHighlightStyle.halo = treeAdventureCssColour("--gold-tint", "rgba(240, 184, 58, 0.5)");
  treeAdventureHighlightStyle.phase = 0;
  treeAdventureHighlightOn = true;
  if (treeAdventurePulseFrame != null) cancelAnimationFrame(treeAdventurePulseFrame);
  treeAdventurePulseFrame = null;
  if (typeof requestDraw === "function") requestDraw();
  if (typeof prefersReducedMotion === "function" && prefersReducedMotion()) return;
  treeAdventurePulseStart = performance.now();
  treeAdventureLastDraw = 0;
  treeAdventurePulseFrame = requestAnimationFrame(treeAdventurePulseTick);
}

function treeAdventureRead(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

function treeAdventureWrite(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  // The adventure tree is the one tree with no high-value cue on its pin or row (js/community.js).
  if (key === TREE_ADVENTURE_ACTIVE_KEY && typeof communityRefreshStatusSlots === "function") communityRefreshStatusSlots();
}

function treeAdventureSeen() {
  try { return localStorage.getItem(TREE_ADVENTURE_SEEN_KEY) === "1"; } catch { return false; }
}

function treeAdventureTag(tree) {
  if (typeof treeTagLabel === "function") return treeTagLabel(tree);
  if (!tree || tree.tagNumber == null) return null;
  const tag = String(tree.tagNumber).trim();
  return tag && tag !== "0" ? tag : null;
}

function treeAdventureCommunityEntry(target) {
  if (!target || typeof communityOverlay === "undefined") return null;
  return communityOverlay.entries && communityOverlay.entries[target] || null;
}

function treeAdventureAlreadyVerified(tree) {
  const target = communityTreeTarget(tree);
  const remote = treeAdventureCommunityEntry(target);
  if (remote && (remote.s === "verified" || remote.s === "confirmed")) return true;
  if (typeof communityReadLocal !== "function") return false;
  const local = communityReadLocal()[target];
  return Boolean(local && (local.status === "VERIFIED" || local.status === "VERIFIED_OFFSET"));
}

function treeAdventureAlreadyReported(tree) {
  if (typeof communityReadLocal !== "function") return false;
  const target = communityTreeTarget(tree);
  return Boolean(target && communityReadLocal()[target]);
}

function treeAdventureTarget() {
  if (!state || !state.userLocation || typeof communityTreeTarget !== "function") return null;
  const candidates = typeof nearestTreesTo === "function"
    ? nearestTreesTo(state.userLocation.latitude, state.userLocation.longitude, 50)
    : (state.nearestTree ? [state.nearestTree] : []);
  // Not a tree drawn at a confirmed new position: the server pays the adventure reward only beside the register's.
  const tagged = candidates.filter(({ tree }) => treeAdventureTag(tree) && !tree.listed);
  // Coverage is more useful than repeatedly confirming a tree the community already knows. Keep
  // the nearest-first ordering within each group so the adventure remains genuinely local, and
  // avoid a tree this device has already reported because its detail screen will show the saved
  // report instead of offering the verify action again.
  const unverified = tagged.filter(({ tree }) => !treeAdventureAlreadyVerified(tree));
  const fresh = unverified.filter(({ tree }) => !treeAdventureAlreadyReported(tree));
  const nearest = fresh[0] || unverified[0] || tagged[0] || null;
  if (!nearest || !nearest.tree) return null;
  const target = communityTreeTarget(nearest.tree);
  return target ? { ...nearest, target } : null;
}

function treeAdventureActiveTarget() {
  const active = treeAdventureRead(TREE_ADVENTURE_ACTIVE_KEY);
  return active && active.status !== "complete" ? active : null;
}

function treeAdventureRetry(delay = 800) {
  if (treeAdventureRetryTimer) return;
  treeAdventureRetryTimer = window.setTimeout(() => {
    treeAdventureRetryTimer = null;
    adventureMaybeShow();
  }, delay);
}

function treeAdventureWaitForCommunityOverlay() {
  if (treeAdventureOverlayWait) return true;
  if (treeAdventureOverlayAttempted || typeof communityOverlay === "undefined"
      || communityOverlay.generatedAt || typeof communityLoadOverlay !== "function") return false;
  treeAdventureOverlayAttempted = true;
  const timeout = new Promise((resolve) => window.setTimeout(resolve, 1200));
  treeAdventureOverlayWait = Promise.race([communityLoadOverlay(), timeout])
    .catch(() => {})
    .finally(() => {
      treeAdventureOverlayWait = null;
      adventureMaybeShow();
    });
  return true;
}

// The invitation is a cue on the Nearby list row of the nearest veteran tree (the list's top row), not an
// overlay: see nearbyCueRequest (js/inspector.js). It teaches the list by pointing at the row, and tapping the
// row is the walk: it opens the tree as Start walk did. The cue going without a tap is "Not now". The map
// highlight for the tree lives exactly as long as the cue. Returns whether the cue was drawn.
function treeAdventureShow(tree, straightLineMetres) {
  if (!tree || !hasRealLocation() || state.userLocation.isDefault) return false;
  const target = communityTreeTarget(tree);
  if (!target || typeof nearbyCueRequest !== "function") return false;
  if (typeof communityNudgeDismiss === "function") communityNudgeDismiss();
  return nearbyCueRequest({
    kind: "adventure", type: "tree", key: treeHashKey(tree), topOnly: false, target,
    text: communityAdventureCueText(tree), html: communityAdventureCueHtml(tree),
    onShown: () => {
      // The invitation is one-shot: seen as soon as it is drawn (a cue asked for during the boot hold is drawn
      // later, after treeAdventureShow has returned false), so no later trigger offers it a second time.
      try { localStorage.setItem(TREE_ADVENTURE_SEEN_KEY, "1"); } catch {}
      treeAdventureTargetItem = tree;
      treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, shownAt: Date.now() });
      treeAdventureHighlightStart();
    },
    onOpen: () => treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, startedAt: Date.now() }),
    onClear: (opened) => {
      treeAdventureHighlightStop();
      treeAdventureTargetItem = null;
      if (!opened) treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, status: "dismissed", dismissedAt: Date.now() });
    },
  });
}

function treeAdventureDismiss() {
  if (typeof nearbyCueClear === "function") nearbyCueClear("adventure");
}

function adventureMaybeShow() {
  if (treeAdventureSeen() || !hasRealLocation() || state.userLocation.isDefault || isFarFromForest()) return;
  if (typeof communityFeaturesKnown === "function" && !communityFeaturesKnown()) {
    // The one lookup at boot can fail on a weak connection, and nothing else asks again. Ask
    // again here with a growing pause, a bounded number of times, rather than polling a cache
    // that nobody is going to fill. A successful answer re-runs this check itself.
    if (treeAdventureFeatureAttempts < TREE_ADVENTURE_FEATURE_ATTEMPTS) {
      treeAdventureFeatureAttempts += 1;
      if (typeof communityRefreshFeatures === "function") communityRefreshFeatures();
      treeAdventureRetry(1200 * treeAdventureFeatureAttempts);
    }
    return;
  }
  const overlay = document.getElementById("onboardingOverlay");
  if (overlay && (overlay._onboardingActive || !overlay.hidden)) {
    treeAdventureRetry();
    return;
  }
  if (els.consentBanner && !els.consentBanner.hidden) {
    treeAdventureRetry();
    return;
  }
  if (els.locationInviteBanner && !els.locationInviteBanner.hidden) {
    treeAdventureRetry();
    return;
  }
  if (treeAdventureWaitForCommunityOverlay()) return;
  const nearest = treeAdventureTarget();
  if (!nearest) {
    // Tree chunks can arrive after the first location fix. The loader retries when the chunks
    // finish, but keep this path resilient to a slow or partial data load too.
    if (!state.dataLoaded || !state.trees || !state.trees.length) treeAdventureRetry(1200);
    return;
  }
  if (treeAdventureShow(nearest.tree, nearest.metres)) {
    try { localStorage.setItem(TREE_ADVENTURE_SEEN_KEY, "1"); } catch {}
  }
}

function treeAdventureTargetIsActive(target) {
  const active = treeAdventureActiveTarget();
  return Boolean(active && active.target === target) && !(typeof communityConfirmedMove === "function" && communityConfirmedMove(target));
}
