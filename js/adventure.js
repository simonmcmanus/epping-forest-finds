// First-location adventure: offer one nearby veteran tree when Community is available. The
// challenge is intentionally local-first so the suggestion still works around the forest with a
// weak connection; the eventual tree check carries the adventure flag to the Community ledger.

const TREE_ADVENTURE_SEEN_KEY = "ff-tree-adventure-seen-v1";
const TREE_ADVENTURE_ACTIVE_KEY = "ff-tree-adventure-active-v1";
const TREE_ADVENTURE_REWARD = 10;
let treeAdventureRetryTimer = null;
let treeAdventureTargetItem = null;
let treeAdventureArrowAngle = null;
let treeAdventureOverlayAttempted = false;
let treeAdventureOverlayWait = null;
let treeAdventureFeatureAttempts = 0;
const TREE_ADVENTURE_FEATURE_ATTEMPTS = 6;

// Map highlight for the tree the open notice names. It lives exactly as long as the notice is
// open; the pulse loop redraws only the overlay canvas (where drawAdventureHighlight paints) and
// is cancelled the moment the notice closes, so nothing keeps running behind a hidden card.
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

function treeAdventureAge(tree) {
  if (typeof estimateTreeAgeFromGirth !== "function") return null;
  const estimated = estimateTreeAgeFromGirth(tree);
  const match = estimated && String(estimated).match(/~(\d+) years/);
  return match ? match[1] : null;
}

function treeAdventureWalkMetres(tree, straightLineMetres) {
  if (typeof selectedRouteMetres === "function") {
    const routed = selectedRouteMetres(tree);
    if (Number.isFinite(routed)) return routed;
  }
  return straightLineMetres;
}

function treeAdventureWalkLabel(metres) {
  if (!Number.isFinite(metres)) return "A short walk";
  const minutes = Math.max(1, Math.round(metres / (5000 / 60)));
  return `${minutes} min walk`;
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
  const tagged = candidates.filter(({ tree }) => treeAdventureTag(tree));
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

function treeAdventureDismiss() {
  const banner = els.adventureBanner;
  if (!banner) return;
  treeAdventureHighlightStop();
  banner.classList.add("fading-out");
  window.setTimeout(() => {
    // A newer notice may have opened during the fade; leave its target and card alone.
    if (treeAdventureHighlightOn) return;
    banner.hidden = true;
    banner.classList.remove("fading-out");
    treeAdventureTargetItem = null;
    treeAdventureArrowAngle = null;
  }, prefersReducedMotion() ? 0 : 320);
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

// Keep the invitation's small arrow on the same projected ground plane as the map and the
// selected-location compass arrow. This makes it useful in 3D/heading-up mode instead of being
// a decorative, north-up glyph that disagrees with the direction the map is showing.
function updateTreeAdventureDirection() {
  const arrow = els.adventureDirection;
  const banner = els.adventureBanner;
  if (!arrow || !banner || banner.hidden || !treeAdventureTargetItem || !state.userLocation
      || state.userLocation.isDefault || typeof bearingDegrees !== "function"
      || typeof directionArrowTransform !== "function") {
    if (arrow) arrow.hidden = true;
    treeAdventureArrowAngle = null;
    return;
  }
  const target = communityTreeTarget(treeAdventureTargetItem);
  if (!target) {
    arrow.hidden = true;
    treeAdventureArrowAngle = null;
    return;
  }
  const bearing = bearingDegrees(
    state.userLocation.latitude,
    state.userLocation.longitude,
    target.latitude,
    target.longitude,
  );
  const relative = Number.isFinite(state.compassHeading)
    ? shortestCompassDelta(state.compassHeading, bearing)
    : bearing;
  const projected = typeof directionArrowAngleForWorldPoint === "function"
    ? directionArrowAngleForWorldPoint(target.point, relative, treeAdventureArrowAngle)
    : relative;
  const unwrapped = unwrapAngle(treeAdventureArrowAngle, projected);
  const tilted = typeof tiltActive === "function" && tiltActive();
  treeAdventureArrowAngle = tilted
    ? smoothDirectionArrowAngle(treeAdventureArrowAngle, unwrapped)
    : unwrapped;
  arrow.hidden = false;
  arrow.classList.toggle("adventure-direction--tilted", tilted);
  arrow.style.transform = directionArrowTransform(treeAdventureArrowAngle);
  arrow.setAttribute("aria-label", "Direction to the suggested tree");
}

function treeAdventureShow(tree, straightLineMetres) {
  const banner = els.adventureBanner;
  if (!banner || !tree || !hasRealLocation() || state.userLocation.isDefault) return false;
  if (typeof communityNudgeDismiss === "function") communityNudgeDismiss();
  treeAdventureTargetItem = tree;
  treeAdventureArrowAngle = null;
  const walkMetres = treeAdventureWalkMetres(tree, straightLineMetres);
  const species = tree.commonName || "veteran tree";
  const age = treeAdventureAge(tree);
  const tag = treeAdventureTag(tree);
  const target = communityTreeTarget(tree);
  if (!target) return false;

  els.adventureTitle.textContent = "Find the nearest veteran tree";
  els.adventureMessage.textContent = `Take a ${treeAdventureWalkLabel(walkMetres)} to this ${species}.`;
  if (els.adventureTag) {
    els.adventureTag.hidden = !tag;
    els.adventureTag.innerHTML = tag
      ? `<span>Look for this tag on the tree</span><strong>${escapeHtml(tag)}</strong>`
      : "";
  }
  const showPoints = typeof communityEnabled === "function" && communityEnabled();
  els.adventureMeta.innerHTML = `${age ? `<span class="adventure-age"><small>Estimated age</small><strong>${escapeHtml(age)} years</strong></span>` : ""}${showPoints ? `<span class="adventure-reward">+${TREE_ADVENTURE_REWARD} points when verified</span>` : ""}`;
  treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, shownAt: Date.now() });
  banner.hidden = false;
  banner.classList.remove("fading-out");
  updateTreeAdventureDirection();
  treeAdventureHighlightStart();

  const start = () => {
    treeAdventureDismiss();
    treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, startedAt: Date.now() });
    if (typeof focusOverviewItem === "function") focusOverviewItem("tree", treeHashKey(tree));
  };
  const dismiss = () => {
    treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, status: "dismissed", dismissedAt: Date.now() });
    treeAdventureDismiss();
  };
  els.adventureStart.onclick = start;
  els.adventureDismiss.onclick = dismiss;
  return true;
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
  return Boolean(active && active.target === target);
}
