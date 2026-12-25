// Epping Forest Finds — the new-badge and rank-up moment: a small celebration card the first time a badge is earned or
// a rank is reached (see spec/spec-community.md, "New badge and rank-up moments"). Loaded after community.js and
// points-hud.js, whose score, badge, rank and confetti helpers it reads. Presentation only: it never touches a score,
// a badge rule or a report, and every entry point swallows its own failures.
//
// What has been celebrated is a per-account record on this device (ff-community-celebrated-v1, through
// communityScoped). Nothing is sent anywhere. A device with no record yet is seeded silently with whatever is already
// earned. Only what an action on this device earns is celebrated: whatever a server sync brings over (another device's
// reports and score) is recorded silently as it lands.
const BADGE_MOMENT_KEY = "ff-community-celebrated-v1";
const BADGE_MOMENT_ID = "badgeMomentOverlay";
const BADGE_MOMENT_DELAY_MS = 700;
const BADGE_MOMENT_RETRY_MS = 400;
const BADGE_MOMENT_MAX_RETRIES = 25;
const BADGE_MOMENT_PIECES = 36; // confetti pieces in the burst (the points HUD's piece cap still applies)
const BADGE_MOMENT_CONFETTI_DELAY_MS = 140; // lets the card land first

// --- Pure helpers (no DOM, no storage) ---

// Decides what to celebrate. `record` is what was celebrated before ({ badges, rank } or null when there is none yet),
// `earnedIds` the badges earned now, `rank` the index of the current rank. Returns the record to keep, the badges to
// celebrate (in the order earned) and the rank reached when it is higher than any celebrated before (else null).
// No record: seeds silently. A badge that stops being earned stays recorded, and the rank kept is the highest ever
// celebrated, so a total that falls and climbs again celebrates nothing twice. `scoreKnown` says whether a server score
// has been stored yet. A record seeded while none was (`noScore`: a report was made before any score loaded, as on a
// restored or newly signed-in account) takes the first score that arrives silently, once, because that score holds
// history the device could not see; badges and ranks celebrated before it are kept. That silent step absorbs only what
// the server's score alone implies (`serverSide`: { earned, rank } computed without this device's own unsent or
// not-yet-counted reports), so a badge or rank the walker's own report earned just before the score landed is still
// celebrated by the ordinary rule. Without `serverSide` it absorbs everything earned.
function badgeMomentStep(record, earnedIds, rank, scoreKnown = true, serverSide = null) {
  const earned = [...new Set((Array.isArray(earnedIds) ? earnedIds : []).filter((id) => typeof id === "string" && id))];
  const rankNow = Math.max(0, Math.floor(Number(rank) || 0));
  if (!record || typeof record !== "object") return { record: scoreKnown ? { badges: earned, rank: rankNow } : { badges: earned, rank: rankNow, noScore: true }, newBadges: [], rankUp: null, seeded: true };
  const known = new Set((Array.isArray(record.badges) ? record.badges : []).filter((id) => typeof id === "string"));
  const celebratedRank = Math.max(0, Math.floor(Number(record.rank) || 0));
  if (record.noScore && scoreKnown) {
    const side = serverSide && typeof serverSide === "object";
    const absorbed = side ? (Array.isArray(serverSide.earned) ? serverSide.earned : []).filter((id) => typeof id === "string" && earned.includes(id)) : earned;
    const absorbedRank = side ? Math.min(rankNow, Math.max(0, Math.floor(Number(serverSide.rank) || 0))) : rankNow;
    const base = { badges: [...new Set([...known, ...absorbed])], rank: Math.max(celebratedRank, absorbedRank) };
    const newOwn = earned.filter((id) => !base.badges.includes(id));
    if (!newOwn.length && rankNow <= base.rank) return { record: base, newBadges: [], rankUp: null, seeded: true };
    return { record: { ...base, badges: [...base.badges] }, newBadges: newOwn, rankUp: rankNow > base.rank ? rankNow : null, seeded: false };
  }
  const newBadges = earned.filter((id) => !known.has(id));
  return {
    record: { badges: [...known, ...newBadges], rank: Math.max(celebratedRank, rankNow), ...(record.noScore ? { noScore: true } : {}) },
    newBadges,
    rankUp: rankNow > celebratedRank ? rankNow : null,
    seeded: false,
  };
}

// The cards to show, in order: each new badge, then the rank-up last.
function badgeMomentList(step) {
  const moments = (step.newBadges || []).map((id) => ({ kind: "badge", id }));
  if (step.rankUp !== null && step.rankUp !== undefined) moments.push({ kind: "rank", index: step.rankUp });
  return moments;
}

const badgeMomentArticle = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");

// What the card says and shares for one moment, or null when it names something this app does not know.
function badgeMomentContent(moment, points) {
  if (moment && moment.kind === "badge") {
    const badge = COMMUNITY_BADGES.find((b) => b.id === moment.id) || (typeof collectionBadge === "function" ? collectionBadge(moment.id) : null);
    if (!badge) return null;
    return {
      kind: "badge",
      eyebrow: "New badge",
      title: badge.name,
      body: badge.how,
      // The artwork is the medal (no ring behind it); a badge without artwork keeps its icon in the ringed circle.
      visualHtml: badge.art ? communityBadgeSheenHtml(badge, 80, "badge-moment-art") : `<span class="badge-moment-badge">${communityIcon(badge.icon, "community-icon badge-moment-icon")}</span>`,
    };
  }
  if (moment && moment.kind === "patch") {
    // A smaller moment than a badge: no share, no confetti, a gentle tap (js/collections.js).
    return {
      kind: "patch",
      eyebrow: "Patch cleared",
      title: "Patch cleared",
      body: "You've checked every tree around you.",
      quiet: true,
      visualHtml: `<span class="badge-moment-badge">${communityIcon("check", "community-icon badge-moment-icon")}</span>`,
    };
  }
  if (moment && moment.kind === "rank") {
    const rank = COMMUNITY_RANKS[moment.index];
    if (!rank) return null;
    const next = COMMUNITY_RANKS[moment.index + 1] || null;
    const n = next ? Math.max(1, next.min - Math.max(0, Math.floor(Number(points) || 0))) : 0;
    return {
      kind: "rank",
      eyebrow: "New rank",
      title: `You're now ${badgeMomentArticle(rank.name)} ${rank.name}`,
      body: next ? `${n} more ${pointsCurrencyWord(n)} to reach ${next.name}.` : "This is the top rank.",
      visualHtml: `<span class="badge-moment-coin">${communityLevelCoinHtml(rank, "badge-moment-coin-img", 160)}${pointsCurrencyShimmerHtml("badge-moment-coin-sheen", 160, rank.coin)}</span>`,
    };
  }
  return null;
}

function badgeMomentRankIndex(points, keptRank = 0) {
  return communityRankIndex(points, keptRank);
}

// --- Storage ---

function badgeMomentRead() {
  try {
    const raw = JSON.parse(localStorage.getItem(communityScoped(BADGE_MOMENT_KEY)));
    return raw && typeof raw === "object" && Array.isArray(raw.badges) ? raw : null;
  } catch { return null; }
}

function badgeMomentWrite(record) {
  try { localStorage.setItem(communityScoped(BADGE_MOMENT_KEY), JSON.stringify(record)); } catch {}
}

// --- History brought over from elsewhere ---

// A report made on this device; every other log entry came from the server.
const badgeMomentOwn = (entry) => Boolean(entry) && !entry.counted && !entry.remote;

// Badges the log earns without any report made here (another device's reports, a restore).
function badgeMomentBroughtByLog(local) {
  const brought = Object.fromEntries(Object.entries(local || {}).filter(([, entry]) => entry && !badgeMomentOwn(entry)));
  const ids = communityBadges(null, brought).earned.map((b) => b.id);
  if (typeof collectionsLoaded !== "function") return ids;
  const { ready, sets } = collectionsLoaded();
  return ready ? [...ids, ...collectionsComplete(collectionProgress(sets, brought))] : ids;
}

// Marks as already celebrated what a sync added: everything in `after` that was not earned `before` it. What this
// device had earned already stays due its card. With no record yet there is nothing to do (the first look seeds it).
function badgeMomentAbsorb(before, after) {
  const record = badgeMomentRead();
  if (!record) return;
  const badges = [...new Set([...record.badges, ...after.earned.filter((id) => !before.earned.includes(id))])];
  const rank = after.rank > before.rank ? Math.max(Number(record.rank) || 0, after.rank) : Number(record.rank) || 0;
  if (badges.length !== record.badges.length || rank !== (Number(record.rank) || 0)) badgeMomentWrite({ ...record, badges, rank });
}

// Wraps a write of synced log entries.
function badgeMomentSyncLog(write) {
  let before = null;
  try { before = badgeMomentCurrent(); } catch {}
  write();
  try { if (before) badgeMomentAbsorb(before, badgeMomentCurrent()); } catch {}
}

// The most one report made here can add to the score at the next snapshot (verify, first check, confirmation; adventure
// only on the report that carries it; a new tree found by two, or a moved tree confirmed at its spot, pay more).
function badgeMomentReportMax(entry) {
  if (entry.status === "NEW_TREE") return COMMUNITY_POINTS.newTree + COMMUNITY_POINTS.newTreeSecondFinder;
  if (entry.status === "MOVED_CONFIRMED") return COMMUNITY_POINTS.movedConfirm;
  return COMMUNITY_POINTS.verify + COMMUNITY_POINTS.firstCheck + COMMUNITY_POINTS.verifyConfirmed + (entry.adventure ? COMMUNITY_POINTS.adventure : 0);
}

// True when the rise from `previous` to `next` can be this device's own doing: `next` is the first snapshot to include
// a report made here, and it rose by no more than such reports can pay (the server's first-check coin, say).
function badgeMomentOwnRise(previous, next, local) {
  if (!previous || !next) return false;
  const own = Object.values(local || {}).filter((entry) => {
    if (!badgeMomentOwn(entry) || entry.far || entry.failed) return false;
    const madeAt = Number(entry.serverTs) > 0 ? Number(entry.serverTs) : Math.max(Number(entry.ts) || 0, Number(entry.sentAt) || 0);
    return madeAt > previous.generatedAt && madeAt <= next.generatedAt;
  });
  return own.length > 0
    && next.points - previous.points <= own.reduce((sum, entry) => sum + badgeMomentReportMax(entry), 0)
    && next.verified - previous.verified <= own.filter((entry) => communityIsVerifyStatus(entry.status)).length
    && next.confirmed - previous.confirmed <= own.length;
}

// Called when a new server score has replaced `previous`: unless the rise is this device's own, what the server's score
// alone implies is history, recorded silently.
function badgeMomentScoreSynced(previous) {
  try {
    const next = communityReadScore();
    const local = communityReadLocal();
    if (!next || badgeMomentOwnRise(previous, next, local)) return;
    // Before: what the old score and this device's own reports showed.
    const waiting = typeof pointsHudState !== "undefined" && pointsHudState.waiting ? pointsHudState.waiting : new Set();
    const shown = communityDisplayScore(previous, local, waiting);
    badgeMomentAbsorb(
      { earned: communityBadges(shown, local).earned.map((b) => b.id), rank: badgeMomentRankIndex(shown.points, shown.keptRank) },
      { earned: communityBadges(next, {}).earned.map((b) => b.id), rank: badgeMomentRankIndex(next.points, next.keptRank) },
    );
  } catch {}
}

// What is earned now, as the Community screen computes it (the server's score plus what this device has earned and
// the score does not include yet).
function badgeMomentCurrent() {
  const local = communityReadLocal();
  const waiting = typeof pointsHudState !== "undefined" && pointsHudState.waiting ? pointsHudState.waiting : new Set();
  const score = communityDisplayScore(communityReadScore(), local, waiting);
  return {
    earned: [...communityBadges(score, local).earned.map((b) => b.id), ...(typeof collectionsEarned === "function" ? collectionsEarned() : [])],
    rank: badgeMomentRankIndex(score.points, score.keptRank),
    points: score.points,
    serverSide: badgeMomentServerSide(local),
  };
}

// What the stored server score alone implies: no optimistic points and no report this device made after that score was
// computed or that is still waiting to be counted. Null when no score is stored.
// Accepted limit: a first score computed after the walker's own report absorbs that report's badge or rank without a card (a silent miss beats celebrating old history).
function badgeMomentServerSide(local) {
  const stored = communityReadScore();
  if (!stored) return null;
  const waiting = typeof pointsHudState !== "undefined" && pointsHudState.waiting ? pointsHudState.waiting : new Set();
  const counted = {};
  for (const [key, entry] of Object.entries(local || {})) {
    if (entry && (Number(entry.serverTs) > 0 ? Number(entry.serverTs) : Math.max(Number(entry.ts) || 0, Number(entry.sentAt) || 0)) <= (stored.generatedAt || 0) && !waiting.has(entry.id)) counted[key] = entry;
  }
  return { earned: communityBadges(stored, counted).earned.map((b) => b.id), rank: badgeMomentRankIndex(stored.points, stored.keptRank) };
}

// Nothing is drawn, recorded or seeded for someone whose Community is off or whose account is not settled.
function badgeMomentAllowed() {
  try {
    if (!communityEnabled() || communityAccountSwitching) return false;
    if (typeof communityHudIdentityHeld === "function" && communityHudIdentityHeld()) return false;
    return true;
  } catch { return false; }
}

// Called just before a report is saved: a device with no record yet takes one now, so a first check that earns a first
// badge is a new thing and not history.
function badgeMomentSeed() {
  try {
    if (!badgeMomentAllowed()) return;
    if (typeof collectionsSeed === "function") collectionsSeed();
    if (badgeMomentRead()) return;
    const now = badgeMomentCurrent();
    badgeMomentWrite(badgeMomentStep(null, now.earned, now.rank, communityReadScore() !== null).record);
  } catch {}
}

// Records one moment as celebrated at the moment its own card is shown, so a reload part-way through a queue still
// shows the cards that were not reached.
function badgeMomentMark(moment) {
  const record = badgeMomentRead() || { badges: [], rank: 0 };
  if (moment.kind === "badge" && !record.badges.includes(moment.id)) record.badges.push(moment.id);
  if (moment.kind === "rank") record.rank = Math.max(Number(record.rank) || 0, moment.index);
  if (moment.kind === "patch") collectionsPatchCelebrated(moment);
  else badgeMomentWrite(record);
  // Guard 2: where storage refuses the write, a card still shows only once per page load.
  badgeMomentState.shown.add(badgeMomentKeyOf(moment));
}

// Per account: the same moment for another account of this page load is a different one.
const badgeMomentKeyOf = (moment) => `${communityScoped(BADGE_MOMENT_KEY)}|${moment.kind === "rank" ? `rank:${moment.index}` : moment.kind === "patch" ? `patch:${moment.tree}` : `badge:${moment.id}`}`;

// The records of deleted ids are gone, so what this page load holds for them goes too: a moment earned again by a fresh
// id is celebrated again. `isGone(scope)` says whether a scoped storage key belongs to one of them.
function badgeMomentForget(isGone) {
  for (const key of badgeMomentState.shown) if (isGone(key.split("|")[0])) badgeMomentState.shown.delete(key);
}

// True when the stored record (re-read now, so another tab's celebration counts) already holds this moment.
function badgeMomentRecorded(moment) {
  // Guard 4: the stored patch records, re-read at show time.
  if (moment.kind === "patch") return collectionPatchesRead().includes(String(moment.tree));
  const record = badgeMomentRead();
  if (!record) return false;
  if (moment.kind === "rank") return (Number(record.rank) || 0) >= moment.index;
  return record.badges.includes(moment.id);
}

// --- When it may show ---

function badgeMomentCovering() {
  if (typeof betaWelcomeBlocksCards === "function" && betaWelcomeBlocksCards()) return true;
  if (typeof betaOnboardingPending !== "undefined" && betaOnboardingPending) return true;
  const others = document.querySelectorAll('[role="dialog"][aria-modal="true"]:not([hidden]), .onboarding-overlay:not([hidden])');
  return [...others].some((el) => el.id !== BADGE_MOMENT_ID);
}

const badgeMomentState = { timer: 0, retries: 0, queue: [], open: null, wired: false, shown: new Set() };

// Looks again shortly (a report or a refreshed score just changed what is earned). Many calls make one look.
function badgeMomentSchedule(delay = BADGE_MOMENT_DELAY_MS) {
  const state = badgeMomentState;
  if (state.timer || typeof setTimeout !== "function") return;
  state.timer = setTimeout(() => { state.timer = 0; badgeMomentCheck(); }, delay);
}

// Works out what is new and shows it when nothing else is in the way. When it cannot show now, the record is left
// as it was, so the same moments are found again at the next opportunity.
function badgeMomentCheck() {
  const state = badgeMomentState;
  let retrying = false;
  try {
    if (state.open || !badgeMomentAllowed()) return;
    if (typeof collectionsSeed === "function") collectionsSeed();
    let known = badgeMomentRead();
    // A collection brought over can only be seen once the plaque data has loaded.
    if (known) {
      const brought = badgeMomentBroughtByLog(communityReadLocal()).filter((id) => !known.badges.includes(id));
      if (brought.length) { known = { ...known, badges: [...known.badges, ...brought] }; badgeMomentWrite(known); }
    }
    // Until a score has arrived, "earned already" cannot be told from "earned just now": wait (a first check seeds
    // earlier, in badgeMomentSeed).
    if (!known && communityReadScore() === null) return;
    const now = badgeMomentCurrent();
    const step = badgeMomentStep(known, now.earned, now.rank, communityReadScore() !== null, now.serverSide);
    // A cleared patch waits behind any badge or rank card.
    const patches = typeof collectionsPendingPatches === "function" ? collectionsPendingPatches() : [];
    const moments = [...badgeMomentList(step), ...patches].filter((m) => !state.shown.has(badgeMomentKeyOf(m)));
    if (!moments.length) {
      if (!known || JSON.stringify(step.record) !== JSON.stringify(known)) badgeMomentWrite(step.record);
      return;
    }
    if (typeof document === "undefined" || !document.body || document.visibilityState === "hidden" || badgeMomentCovering()) return;
    // The points celebration (the "+N" chip flying to the total) finishes first.
    const hud = typeof pointsHudState !== "undefined" ? pointsHudState : null;
    if (hud && (hud.holds.size || hud.owed > 0) && state.retries < BADGE_MOMENT_MAX_RETRIES) {
      state.retries += 1;
      retrying = true;
      badgeMomentSchedule(BADGE_MOMENT_RETRY_MS);
      return;
    }
    state.queue = moments.map((m) => ({ ...m, points: now.points }));
    badgeMomentOpenNext(document.activeElement);
  } catch (error) { console.error(error); } finally {
    // Every way out but "look again shortly" ends the wait for the points celebration.
    if (!retrying) state.retries = 0;
  }
}

// --- The card ---

function badgeMomentReducedMotion() {
  try { return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { return false; }
}

// A fountain of confetti from the middle of the card, fully determined by its index (no randomness, so a snapshot is
// stable). Pieces travel past the card's edges so they show around it, held inside the screen; they reuse the points
// HUD's piece look and keyframes.
function badgeMomentConfettiPlan(viewport, count = BADGE_MOMENT_PIECES) {
  const width = Math.max(1, Number(viewport && viewport.width) || 1);
  const height = Math.max(1, Number(viewport && viewport.height) || 1);
  const ax = width / 2;
  const ay = height / 2;
  const pieces = [];
  for (let i = 0; i < count; i += 1) {
    const a = pointsHudFrac(i * 0.6180339887498949 + 0.15);
    const b = pointsHudFrac(i * 0.7548776662466927 + 0.35);
    const c = pointsHudFrac(i * 0.5698402909980532 + 0.65);
    const angle = a * Math.PI * 2;
    const arc = Math.round(30 + a * 30);
    const room = Math.max(40, pointsHudRoomAlong(angle, ax, ay, width, height, arc));
    const distance = Math.min(250 + b * 260, room);
    const lift = Math.max(0, Math.min(arc, Math.floor(ay + 0.8 * Math.sin(angle) * distance - POINTS_HUD_EDGE_MARGIN)));
    const shape = i % 3 === 2 ? "dot" : "rect";
    const size = 6 + c * 6;
    pieces.push({
      index: i,
      shape,
      tone: POINTS_HUD_TONES[i % POINTS_HUD_TONES.length],
      width: pointsHudRound(size),
      height: pointsHudRound(shape === "dot" ? size * 0.8 : size * 0.5),
      dx: pointsHudRound(Math.cos(angle) * distance),
      dy: pointsHudRound(Math.sin(angle) * distance),
      spin: Math.round((c - 0.5) * 1440),
      lift,
      fall: Math.round(40 + b * 60),
      delay: BADGE_MOMENT_CONFETTI_DELAY_MS + Math.round(pointsHudFrac(i * 0.41) * 200),
      duration: Math.round(1300 + c * 500),
    });
  }
  return pieces;
}

// The confetti behind the card: one Web Animation per piece and no per-frame loop, within the points HUD's piece cap.
// Reduced motion draws none.
function badgeMomentBurst(overlay) {
  if (badgeMomentReducedMotion() || typeof pointsHudPieceKeyframes !== "function" || typeof pointsHudFrac !== "function") return () => {};
  const hud = pointsHudState;
  const viewport = pointsHudViewport();
  const anchor = { x: viewport.width / 2, y: viewport.height / 2 };
  const plan = badgeMomentConfettiPlan(viewport).slice(0, Math.max(0, POINTS_HUD_MAX_PIECES - hud.pieces));
  if (!plan.length) return () => {};
  const layer = uiEl("div", "badge-moment-confetti", { "aria-hidden": "true" });
  layer.style.left = `${anchor.x}px`;
  layer.style.top = `${anchor.y}px`;
  const live = new Set();
  const finish = (node) => {
    if (!live.delete(node)) return;
    hud.pieces = Math.max(0, hud.pieces - 1);
    node.remove();
    if (!live.size) layer.remove();
  };
  for (const piece of plan) {
    const node = confettiPieceEl(piece);
    layer.appendChild(node);
    live.add(node);
    hud.pieces += 1;
    try {
      const animation = node.animate(pointsHudPieceKeyframes(piece), { duration: piece.duration, delay: piece.delay, easing: "linear", fill: "both" });
      animation.onfinish = () => finish(node);
      animation.oncancel = () => finish(node);
    } catch { finish(node); }
  }
  if (!live.size) return () => {};
  overlay.insertBefore(layer, overlay.firstChild);
  return () => { for (const node of [...live]) finish(node); layer.remove(); };
}

function badgeMomentFocusTarget(opener) {
  const usable = opener && opener !== document.body && typeof opener.focus === "function" && document.contains(opener);
  return usable ? opener : document.querySelector('.inspector-actions [aria-current="page"]') || document.getElementById("nearbyToggle");
}

// Shows the next queued moment; with none left, hands focus back to where it was.
function badgeMomentOpenNext(opener) {
  const state = badgeMomentState;
  const moment = state.queue.shift();
  if (!moment) return;
  const content = badgeMomentContent(moment, moment.points);
  if (!content || badgeMomentRecorded(moment)) { badgeMomentOpenNext(opener); return; }
  badgeMomentMark(moment);
  const { overlay, card, close } = uiModalCard({ id: BADGE_MOMENT_ID, overlayClass: "badge-moment-overlay", cardClass: "badge-moment-card", labelledBy: "badgeMomentTitle", describedBy: "badgeMomentBody" });
  overlay.dataset.moment = content.kind;
  const eyebrow = uiEl("p", "badge-moment-eyebrow");
  eyebrow.textContent = content.eyebrow;
  const visual = uiEl("div", "badge-moment-visual");
  visual.innerHTML = content.visualHtml;
  const title = uiEl("h2", "badge-moment-title", { id: "badgeMomentTitle" });
  title.textContent = content.title;
  const body = uiEl("p", "badge-moment-body", { id: "badgeMomentBody" });
  body.textContent = content.body;
  const actions = uiEl("div", "badge-moment-actions");
  const keep = uiEl("button", "button", { id: "badgeMomentKeep", type: "button" });
  keep.textContent = "Keep exploring";
  actions.append(keep);
  // The words scroll inside the card; the close button and the actions stay put, so neither is ever clipped.
  const scroll = uiEl("div", "badge-moment-scroll");
  scroll.append(eyebrow, visual, title, body);
  card.append(close, scroll, actions);
  overlay.append(card);
  const stopBurst = content.quiet ? () => {} : badgeMomentBurst(overlay);
  // Where the words overflow, the scroller is a tab stop (Safari does not make a scroller focusable on its own), so a
  // keyboard can scroll it; where they fit it is not.
  const fitScroll = () => {
    const overflowing = scroll.scrollHeight > scroll.clientHeight + 1;
    if (overflowing === scroll.hasAttribute("tabindex")) return;
    if (overflowing) { scroll.setAttribute("tabindex", "0"); scroll.setAttribute("role", "group"); scroll.setAttribute("aria-labelledby", "badgeMomentTitle"); }
    else { scroll.removeAttribute("tabindex"); scroll.removeAttribute("role"); scroll.removeAttribute("aria-labelledby"); }
  };
  let resizeObserver = null;
  try {
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(fitScroll);
      resizeObserver.observe(scroll);
      for (const child of scroll.children) resizeObserver.observe(child);
    }
  } catch { resizeObserver = null; }

  const modal = uiModalBehaviour(overlay, { dismiss: () => dismiss(), home: () => keep });
  const teardown = () => {
    window.removeEventListener("resize", fitScroll);
    if (resizeObserver) resizeObserver.disconnect();
    stopBurst();
    modal.close();
    state.open = null;
  };
  const dismiss = () => {
    teardown();
    if (state.queue.length) { badgeMomentOpenNext(opener); return; }
    const target = badgeMomentFocusTarget(opener);
    if (target && typeof target.focus === "function") target.focus();
    // A moment that arrived while this one was up (or could not show) is found at the next look.
    badgeMomentSchedule();
  };
  close.addEventListener("click", dismiss);
  keep.addEventListener("click", dismiss);
  // A double tap that closes this card must not reach the next one, or the screen underneath.
  overlay.addEventListener("click", (event) => { if (event.target === overlay || event.target.closest("button")) uiSwallowSecondTap(event); });
  state.open = overlay;
  modal.open();
  window.addEventListener("resize", fitScroll);
  fitScroll();
  keep.focus();
  // A light tap where the device has haptics (js/haptics.js loads before this file everywhere).
  try { appHaptic("reward"); } catch {}
}

// Called once at boot: looks once the page has settled, and again whenever the app comes back to the foreground.
function badgeMomentInit() {
  const state = badgeMomentState;
  if (state.wired || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  state.wired = true;
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") badgeMomentSchedule(); });
  badgeMomentSchedule();
}
