// The nav's signed-in face and points total, and the celebration when points are earned (see
// spec/spec-community.md, "Nav avatar and points total"). Loaded after community.js, whose score and
// account helpers it reads. It is presentation only: nothing here may ever get in the way of saving or
// sending a report, so every entry point is fire-and-forget and swallows its own failures.
const POINTS_HUD_ID = "navPoints";
const POINTS_HUD_LAYER_ID = "pointsHudLayer";
// "Leaf pop" (every earn): the coin springs up from the button, hovers with its "+N", then arcs into the total.
const POINTS_HUD_POP_MS = 750;
const POINTS_HUD_HOVER_MS = 430;
const POINTS_HUD_FLIGHT_MS = 520;
const POINTS_HUD_BURST_AT_MS = 560; // the leaves, ring, shine and chip arrive as the coin reaches the top of its spring
const POINTS_HUD_RISE_PX = 170;
const POINTS_HUD_COIN_PX = 92;
const POINTS_HUD_LEAVES = 11;
// "Treasure" (a big earn): a veil, a large coin that drops and bounces, rays, then small coins stream into the total.
const POINTS_HUD_DROP_MS = 850;
const POINTS_HUD_STREAM_AT_MS = 1950;
const POINTS_HUD_TREASURE_PX = 168;
const POINTS_HUD_TREASURE_LEAVES = 17;
const POINTS_HUD_STREAM_COINS = 8;
const POINTS_HUD_STREAM_PX = 46;
const POINTS_HUD_STREAM_STAGGER_MS = 90;
const POINTS_HUD_COUNT_MS = 450;
const POINTS_HUD_COUNT_BIG_MS = 700;
const POINTS_HUD_BUMP_MS = 520;
const POINTS_HUD_RING_MS = 650;
const POINTS_HUD_PULSE_MS = 360;
const POINTS_HUD_HIGHLIGHT_MS = 1200;
const POINTS_HUD_COIN_SHIMMER_MS = 980;
const POINTS_HUD_COIN_POP_MS = 520;
const POINTS_HUD_COIN_FLIP_MS = 900;
const POINTS_HUD_SPARKS = 8;
const POINTS_HUD_SPARK_MS = 760;
const POINTS_HUD_ANNOUNCE_DELAY_MS = 60;
const POINTS_HUD_ANNOUNCE_GAP_MS = 600;
const POINTS_HUD_ANNOUNCE_CLEAR_MS = 8000;
const POINTS_HUD_ANNOUNCER_ID = "pointsHudAnnounce";
const POINTS_HUD_TEXT_ID = "navPointsText";
// A check worth this much or more (the first-location adventure) gets the treasure celebration.
const POINTS_HUD_BIG_DELTA = 10;
const POINTS_HUD_MAX_PIECES = 80;
const POINTS_HUD_TONES = ["gold", "green", "cream", "leaf", "gold", "green", "leaf"];
const POINTS_HUD_LEAF_TONES = ["green", "gold", "leaf"];
const POINTS_HUD_EDGE_MARGIN = 12;

// --- Pure helpers (no DOM, no storage) ---

// 1234 -> "1,234". Whatever arrives, a whole number of at least zero.
function pointsHudFormat(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// What a screen reader says for the total: "1 coin", "12 coins", "1,234 coins" (the name comes from js/points-currency.js).
function pointsHudLabel(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return pointsCurrencyPhrase(n, pointsHudFormat(n));
}

function pointsHudAnnouncement(points, total) {
  const n = Math.max(0, Math.floor(Number(points) || 0));
  return `+${n} ${pointsCurrencyWord(n)}. You have ${pointsHudLabel(total)}.`;
}

// What a check earned: how far the total rose, never below zero (a re-check of a counted tree, a check from
// too far away and a change that lowers the total all earn nothing). An unknown total earns nothing.
function pointsHudDelta(before, after) {
  const a = Number(before);
  const b = Number(after);
  if (before === null || after === null || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.floor(b - a));
}

// The face for the Community tab: the signed-in person's provider picture, or "" for the standard icon (signed
// out, no picture, an unusable address, or the app in a native shell, which has no sign-in).
function pointsHudAvatarUrl(account, native = false) {
  if (native || !account || !account.signedIn) return "";
  return communityAvatarUrl(account);
}

// The count-up is a small model so it can be reasoned about (and tested) without a clock or a screen:
// { from, to, final, start, duration }. `to` never falls below where the number already is, so the digits only
// ever climb while it runs; `final` is where it settles once it is done.
function pointsHudCountStart(from, to, now, duration) {
  const start = Math.max(0, Math.floor(Number(from) || 0));
  const end = Math.max(start, Math.floor(Number(to) || 0));
  return { from: start, to: end, final: end, start: now, duration };
}

function pointsHudCountValue(model, now) {
  if (!model) return 0;
  const t = model.duration > 0 ? Math.min(1, Math.max(0, (now - model.start) / model.duration)) : 1;
  if (t >= 1) return model.final;
  const eased = 1 - Math.pow(1 - t, 3);
  return Math.min(model.to, Math.max(model.from, Math.round(model.from + (model.to - model.from) * eased)));
}

// A newer total arrived while counting: carry on from the number on screen towards it. A lower total waits
// until the count is done (the digits do not run backwards mid-count) and is then shown as the final value.
function pointsHudCountRetarget(model, now, final) {
  const current = pointsHudCountValue(model, now);
  const target = Math.max(0, Math.floor(Number(final) || 0));
  const remaining = Math.max(120, model.duration - (now - model.start));
  return { from: current, to: Math.max(current, target), final: target, start: now, duration: remaining };
}

// A transform that centres a node on a point of the viewport, with anything further applied after.
function pointsHudAt(point, extra = "") {
  return `translate(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px) translate(-50%, -50%)${extra ? ` ${extra}` : ""}`;
}

// Where the leaf pop's coin hovers: straight above the button, held far enough inside the screen for the coin and
// the chip under it.
function pointsHudHoverPoint(from, viewport) {
  const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
  const half = POINTS_HUD_COIN_PX / 2 + POINTS_HUD_EDGE_MARGIN;
  return {
    x: clamp(from.x, half, viewport.width - half),
    y: clamp(from.y - POINTS_HUD_RISE_PX, half + 18, viewport.height - half - 48),
  };
}

// A point `t` (0..1) along the arc from `a` to `b`, bowing up and in from the screen's right edge.
function pointsHudArcPoint(a, b, t) {
  const c = { x: (a.x + b.x) / 2 - 80, y: Math.max(POINTS_HUD_EDGE_MARGIN, Math.min(a.y, b.y) - 40) };
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
}

const pointsHudCoinPose = (point, scale, turn) => pointsHudAt(point, `perspective(600px) scale(${scale.toFixed(3)}) rotateY(${Math.round(turn)}deg)`);

// The leaf pop's coin, one animation from the button to the total: it springs up spinning, settles and hovers, then
// flies an arc and shrinks into the pill. Its end is the moment the coin lands.
function pointsHudPopKeyframes(from, hover, to) {
  const duration = POINTS_HUD_POP_MS + POINTS_HUD_HOVER_MS + POINTS_HUD_FLIGHT_MS;
  const spring = "cubic-bezier(0.2, 0.8, 0.3, 1)";
  // No opacity in any coin keyframe: in Chromium it flattens the coin's 3D (see .points-hud-coin).
  const frame = (ms, point, scale, turn, easing = "linear") => ({ offset: ms / duration, easing, transform: pointsHudCoinPose(point, scale, turn) });
  const keyframes = [
    frame(0, from, 0.2, 0, spring),
    frame(90, { x: from.x + (hover.x - from.x) * 0.3, y: from.y + (hover.y - from.y) * 0.3 }, 0.55, 150, spring),
    frame(POINTS_HUD_BURST_AT_MS, { x: hover.x, y: hover.y - 18 }, 1.12, 540, "ease-in-out"),
    frame(POINTS_HUD_POP_MS - 100, { x: hover.x, y: hover.y + 6 }, 0.97, 720, "ease-in-out"),
    frame(POINTS_HUD_POP_MS, hover, 1, 720),
    frame(POINTS_HUD_POP_MS + POINTS_HUD_HOVER_MS, hover, 1, 720),
  ];
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const eased = (t + t * t) / 2;
    keyframes.push(frame(POINTS_HUD_POP_MS + POINTS_HUD_HOVER_MS + POINTS_HUD_FLIGHT_MS * t, pointsHudArcPoint(hover, to, eased), 1 - 0.76 * eased, 720 + 360 * t));
  }
  keyframes[keyframes.length - 1].offset = 1;
  return { keyframes, duration };
}

// The treasure's small coins: they leave a circle around the big coin one after another and stream into the total.
// Positions are coin centres in viewport pixels; the delays run from the start of the celebration.
function pointsHudStreamPlan(from, to) {
  const coins = [];
  for (let i = 0; i < POINTS_HUD_STREAM_COINS; i += 1) {
    const angle = (i / POINTS_HUD_STREAM_COINS) * Math.PI * 2;
    const start = { x: from.x + Math.cos(angle) * 80, y: from.y + Math.sin(angle) * 80 };
    const keyframes = [];
    const steps = 8;
    for (let k = 0; k <= steps; k += 1) {
      const t = k / steps;
      const eased = (t + t * t) / 2;
      keyframes.push({ offset: t, visibility: "visible", transform: pointsHudCoinPose(pointsHudArcPoint(start, to, eased), 1 - 0.5 * eased, 360 * t) });
    }
    // Unseen until its turn: the backwards fill would otherwise show it waiting.
    keyframes[0].visibility = "hidden";
    keyframes.splice(1, 0, { offset: 0.04, visibility: "visible", transform: keyframes[0].transform });
    coins.push({ delay: POINTS_HUD_STREAM_AT_MS + i * POINTS_HUD_STREAM_STAGGER_MS, duration: POINTS_HUD_FLIGHT_MS, keyframes });
  }
  return coins;
}

// The fan of leaves: where each flies, fully determined by its index (no randomness), so an earn always looks the same.
function pointsHudLeafPlan(count, reach) {
  const leaves = [];
  for (let i = 0; i < count; i += 1) {
    const angle = -Math.PI / 2 + (i / Math.max(1, count - 1) - 0.5) * 2.6;
    const distance = reach * (0.7 + ((i * 37) % 10) / 20);
    leaves.push({
      index: i,
      tone: POINTS_HUD_LEAF_TONES[i % POINTS_HUD_LEAF_TONES.length],
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance,
      spin: (angle * 180) / Math.PI,
      drift: i % 2 ? 16 : -16,
    });
  }
  return leaves;
}

const pointsHudFrac = (x) => x - Math.floor(x);
const pointsHudRound = (x, places = 1) => Math.round(x * 10 ** places) / 10 ** places;

// How far a piece can travel from (ax, ay) along `angle` before it would leave the screen. It is measured where
// the piece is seen: its end point, and the point 80% of the way along, which `lift` has raised on the way up.
function pointsHudRoomAlong(angle, ax, ay, width, height, lift) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const m = POINTS_HUD_EDGE_MARGIN;
  let room = Infinity;
  const limit = (space, rate) => { if (rate > 1e-6) room = Math.min(room, space / rate); };
  limit(width - m - ax, cos);
  limit(ax - m, -cos);
  limit(height - m - ay, sin);
  limit(ay - m, -sin);
  limit(height - m - ay + lift, 0.8 * sin);
  limit(ay - m - lift, -0.8 * sin);
  return Math.max(0, room);
}

// The ring that pulses behind the total grows to 1.9x, but never past the screen's edge: a pill near the top of the
// screen (desktop) gets a flatter ring instead of one cut off by the viewport.
function pointsHudRingScale(rect, viewport) {
  const fit = (centre, size, max) => (size > 0 ? Math.min(1.9, Math.max(1, (2 * (Math.min(centre, max - centre) - 2)) / size)) : 1);
  return {
    x: pointsHudRound(fit(rect.left + rect.width / 2, rect.width, viewport.width), 2),
    y: pointsHudRound(fit(rect.top + rect.height / 2, rect.height, viewport.height), 2),
  };
}

function pointsHudPieceKeyframes(piece) {
  const at = (x, y, rotate, scale) => `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotate}deg) scale(${scale})`;
  return [
    { offset: 0, opacity: 1, transform: at(0, 0, 0, 0.4), easing: "cubic-bezier(0.1, 0.8, 0.3, 1)" },
    { offset: 0.38, opacity: 1, transform: at(pointsHudRound(piece.dx * 0.8), pointsHudRound(piece.dy * 0.8 - piece.lift), Math.round(piece.spin * 0.45), 1), easing: "cubic-bezier(0.45, 0, 0.9, 0.7)" },
    { offset: 1, opacity: 0, transform: at(piece.dx, pointsHudRound(piece.dy + piece.fall), piece.spin, 0.85) },
  ];
}

// --- State: the one number the pill shows, and everything animating it ---
const pointsHudState = {
  shown: null, // what the pill says now; null until first painted (so it never counts up from zero at boot)
  serverPoints: null, // the server score last seen on this scope
  paidIds: null, // the adventure-paid report ids last seen on this scope: a new one is a reward the server just confirmed
  paidNew: false, // a newly paid adventure id has been seen and its score rise has not arrived yet
  total: 0, // the latest real total (server score plus what this device has earned and not yet been told about)
  owed: 0, // points whose chip is still in the air: counted in `total` but held back from the number until it lands
  scope: "", // whose total this is (the device id for the signed-in account, or this browser's own)
  waiting: new Set(), // report ids still in the outbox: the server score cannot include them yet
  waitingSeq: 0,
  anim: null, // the count-up model while counting
  raf: 0,
  releaseCount: null,
  holds: new Set(), // each running part of a celebration; data-celebrating stays while any is held
  runs: new Set(), // running Web Animations (coins, chip, bump, ring, leaves, sparks)
  pieces: 0,
  highlightTimer: 0,
  highlightReleases: [], // every highlight's hold, released together when the highlight clears
  announceTimer: 0,
  announceQueue: [], // earn announcements waiting their turn
  announceIdle: false, // the last message is only being left in place; a new one cuts the wait short
  countNode: null, // the number's node while it counts (no lookups per frame)
  avatarUrl: "",
  avatarFailed: "",
  avatarWaitingForLoad: false,
  wired: false,
};

const pointsHudNow = () => (typeof performance !== "undefined" && performance && typeof performance.now === "function" ? performance.now() : Date.now());

function pointsHudReducedMotion() {
  try { return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { return false; }
}

// The total as every other screen computes it: the server's score plus what this device has earned that the
// score does not include yet (communityDisplayScore). `waiting` is the set of reports still in the outbox.
function pointsHudTotal(waiting = pointsHudState.waiting) {
  const score = communityDisplayScore(communityReadScore(), communityReadLocal(), waiting);
  return Math.max(0, Math.floor(Number(score.points) || 0));
}

// The pill's coin shows the level of the number the pill shows (the total less coins still in flight, so the coin
// changes as the chip lands, not before; js/points-currency.js). When the level changes only the picture is swapped,
// so a glint or flip layer in the slot is left alone.
function pointsHudSyncCoin(parts) {
  const img = parts && parts.root.querySelector(".nav-points-coin-slot img.nav-points-coin");
  if (!img) return;
  const coin = pointsCurrencyLevelCoin(pointsHudHeldTarget());
  if (coin === (img.dataset.coin || "")) return;
  const next = document.createElement("span");
  next.innerHTML = pointsCurrencyIconHtml("nav-points-coin", 14, coin);
  const fresh = next.firstElementChild;
  if (fresh) img.replaceWith(fresh);
}

function pointsHudHeldTarget() {
  return Math.max(0, pointsHudState.total - pointsHudState.owed);
}

function pointsHudParts() {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return null;
  const root = document.getElementById(POINTS_HUD_ID);
  if (!root || typeof root.querySelector !== "function") return null;
  const num = root.querySelector(".nav-points-num");
  const text = root.querySelector(".nav-points-text");
  if (!num || !text) return null;
  return {
    root,
    num,
    text,
    body: root.querySelector(".nav-points-body") || root,
    burst: root.querySelector(".nav-points-burst"),
    ring: root.querySelector(".nav-points-ring"),
  };
}

function pointsHudLayer() {
  let layer = document.getElementById(POINTS_HUD_LAYER_ID);
  if (!layer && document.body) {
    layer = document.createElement("div");
    layer.id = POINTS_HUD_LAYER_ID;
    layer.className = "points-hud-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }
  return layer;
}

function pointsHudDetach(node) {
  if (!node) return;
  if (typeof node.remove === "function") node.remove();
  else if (node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(node);
}

// While a celebration runs the nav card drops its backdrop blur (`.is-celebrating`, css/inspector.css): the card is
// almost opaque, and the sparks and ring are children of it, which a blur would otherwise re-composite every frame.
function pointsHudSetCelebrating(parts, on) {
  if (on) parts.root.dataset.celebrating = "1";
  else delete parts.root.dataset.celebrating;
  const nav = typeof parts.root.closest === "function" ? parts.root.closest(".inspector-actions") : null;
  if (nav) nav.classList.toggle("is-celebrating", on);
}

// data-celebrating on the pill says a celebration is running: set by the first part to start, removed when the
// last part is done (or everything is cancelled).
function pointsHudHold() {
  const token = {};
  pointsHudState.holds.add(token);
  const parts = pointsHudParts();
  if (parts) pointsHudSetCelebrating(parts, true);
  return () => {
    if (!pointsHudState.holds.delete(token) || pointsHudState.holds.size) return;
    const current = pointsHudParts();
    if (current) pointsHudSetCelebrating(current, false);
  };
}

// Starts a Web Animation on a node this module just added; if the browser refuses, the node does not stay behind.
function pointsHudAnimate(node, keyframes, options) {
  try {
    return node.animate(keyframes, options);
  } catch (error) {
    pointsHudDetach(node);
    throw error;
  }
}

// Runs one Web Animation to its end. `done` runs when it finishes (not when it is cancelled); the node it
// animated is removed either way, and the hold is released after `done` so a following part can take over
// without the celebration flickering off in between.
function pointsHudRun(animation, { node = null, release = null, done = null } = {}) {
  const run = { animation, ended: false };
  run.end = (completed) => {
    if (run.ended) return;
    run.ended = true;
    pointsHudState.runs.delete(run);
    pointsHudDetach(node);
    try { if (completed && done) done(); } catch { pointsHudAbort(); }
    if (release) release();
  };
  animation.onfinish = () => run.end(true);
  animation.oncancel = () => run.end(false);
  pointsHudState.runs.add(run);
  return run;
}

// What is on screen, with no animation: the number, its accessible text, and the settled total for readers of
// the DOM. While counting only the number's text changes (see pointsHudTick), so a screen reader hears the
// settled total once.
function pointsHudPaint(value) {
  pointsHudState.shown = value;
  const parts = pointsHudParts();
  if (!parts) return;
  parts.num.textContent = pointsHudFormat(value);
  parts.text.textContent = pointsHudLabel(value);
  parts.root.title = `${pointsHudLabel(value)} earned from checking trees and places`;
  parts.root.dataset.total = String(value);
  // Six digits and up (with their commas) would run off a 320px screen at the full size, so the pill steps down.
  if (value >= 100000) parts.root.dataset.long = "";
  else delete parts.root.dataset.long;
  pointsHudSetZero(parts, value === 0);
}

// Gold always means reward: the total rests in the muted zero look (the Community screen's) and turns gold
// with the first point.
function pointsHudSetZero(parts, zero) {
  if (zero) parts.body.classList.add("is-zero");
  else parts.body.classList.remove("is-zero");
}

function pointsHudStopCount() {
  const state = pointsHudState;
  if (state.raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(state.raf);
  state.raf = 0;
  state.anim = null;
  state.countNode = null;
  if (state.releaseCount) { const release = state.releaseCount; state.releaseCount = null; release(); }
}

function pointsHudTick() {
  const state = pointsHudState;
  state.raf = 0;
  const anim = state.anim;
  if (!anim) return;
  const now = pointsHudNow();
  if (now - anim.start >= anim.duration) {
    state.anim = null;
    state.countNode = null;
    pointsHudPaint(anim.final);
    if (anim.final > anim.from) pointsHudPulse(pointsHudParts());
    if (state.releaseCount) { const release = state.releaseCount; state.releaseCount = null; release(); }
    return;
  }
  // Only a changed number is written (most frames of an ease-out repeat the last one).
  const value = pointsHudCountValue(anim, now);
  if (value !== state.shown) {
    state.shown = value;
    if (state.countNode) state.countNode.textContent = pointsHudFormat(value);
  }
  state.raf = requestAnimationFrame(pointsHudTick);
}

// Count the number up to `target` (or on from where it is, towards a newer target).
function pointsHudCountTo(target, big) {
  const state = pointsHudState;
  if (state.anim) {
    state.anim = pointsHudCountRetarget(state.anim, pointsHudNow(), target);
    return;
  }
  if (state.shown === null || target <= state.shown) { pointsHudPaint(target); return; }
  const parts = pointsHudParts();
  if (!parts) { pointsHudPaint(target); return; }
  pointsHudSetZero(parts, false); // the first point turns the total gold as it lands
  state.countNode = parts.num;
  state.anim = pointsHudCountStart(state.shown, target, pointsHudNow(), big ? POINTS_HUD_COUNT_BIG_MS : POINTS_HUD_COUNT_MS);
  state.releaseCount = pointsHudHold();
  state.raf = requestAnimationFrame(pointsHudTick);
}

// Stops everything the celebration started and leaves no node, timer or frame request behind.
function pointsHudCancelAll() {
  const state = pointsHudState;
  pointsHudStopCount();
  clearTimeout(state.highlightTimer);
  clearTimeout(state.announceTimer);
  state.highlightTimer = 0;
  state.announceTimer = 0;
  state.highlightReleases = [];
  state.announceQueue = [];
  state.announceIdle = false;
  for (const run of [...state.runs]) {
    run.end(false);
    try { run.animation.cancel(); } catch {}
  }
  state.runs.clear();
  state.holds.clear();
  state.pieces = 0;
  state.owed = 0;
  const parts = pointsHudParts();
  if (parts) {
    pointsHudSetCelebrating(parts, false);
    parts.root.classList.remove("is-reward");
  }
  // An earn announced for a total that is no longer the one shown must not linger in the live region.
  const announcer = typeof document !== "undefined" && typeof document.getElementById === "function" ? document.getElementById(POINTS_HUD_ANNOUNCER_ID) : null;
  if (announcer) announcer.textContent = "";
}

// Something went wrong mid-celebration: drop it and show the true number.
function pointsHudAbort() {
  try { pointsHudCancelAll(); pointsHudSync(); } catch {}
}

// --- Syncing the pill and the face with what is stored ---

// The nav fails closed on identity, like the Community screen (communityHudIdentityHeld, js/community.js): while the
// remembered account is a signed-in one that /api/auth/me has not confirmed, no face and no total are shown, and
// the face is not even requested.
const pointsHudIdentityHeld = () => typeof communityHudIdentityHeld === "function" && communityHudIdentityHeld();
// True only while an account switch is under way: /api/auth/me has answered and the device is not yet linked. It is
// not true while the answer is merely awaited; for that, the fail-closed rule above is what keeps a remembered
// signed-in account out of view, and a browser with nobody remembered shows its total at once.
const pointsHudAccountPending = () => typeof communityHudAccountPending === "function" && communityHudAccountPending();

// Re-read the total and who it belongs to, and show it quietly (no chip, no confetti; the one exception is a server
// score rise that comes with a newly paid adventure reward, which gets the treasure celebration): a score refresh, a sign-in
// or out, a report from another tab. A running celebration is respected: points whose chip is still in the air
// stay out of the number, and a count-up carries on towards the newest total. While the account is being
// switched (answered, device not yet linked) nothing changes, so one person's face is never shown with another's
// total; the sync that follows the switch shows both.
function pointsHudSync() {
  try {
    const state = pointsHudState;
    if (pointsHudAccountPending()) return;
    const held = pointsHudIdentityHeld();
    pointsHudSyncAvatar();
    const parts = pointsHudParts();
    if (!parts) return;
    if (!communityEnabled() || held) {
      pointsHudCancelAll();
      state.shown = null;
      state.scope = "";
      pointsHudSetShown(parts, false);
      return;
    }
    const scope = communityDeviceId();
    const total = pointsHudTotal();
    // Another account's (or device's) total: never carry the old number or its animation over.
    if (scope !== state.scope) {
      pointsHudCancelAll();
      state.scope = scope;
      state.shown = null;
      state.serverPoints = null;
      state.paidIds = null;
      state.paidNew = false;
    }
    // The treasure celebration is for an adventure reward the server has just paid: a new id in the paid list together with a
    // rise of the server score by a big reward's worth. Any other refresh (several small rewards, another tab)
    // updates quietly. What this device adds on its own is never more than the provisional figure.
    const server = communityReadScore();
    const serverPoints = server ? server.points : null;
    const serverRise = state.serverPoints !== null && serverPoints !== null ? serverPoints - state.serverPoints : 0;
    state.serverPoints = serverPoints;
    // The first list stored on a scope is the baseline (history), never a new reward; until one exists there is none.
    if (typeof communityAdventurePaidKnown === "function" && communityAdventurePaidKnown()) {
      const paid = communityReadAdventurePaid();
      // Only a reward for a report made on this device: one brought over from another device updates quietly.
      const own = new Set(Object.values(communityReadLocal()).filter((entry) => entry && !entry.counted && !entry.remote).map((entry) => entry.id));
      if (state.paidIds && [...paid].some((id) => !state.paidIds.has(id) && own.has(id))) state.paidNew = true;
      state.paidIds = paid;
    }
    if (serverRise >= POINTS_HUD_BIG_DELTA && state.paidNew && state.shown !== null && total > state.total) {
      state.paidNew = false;
      pointsHudCelebrate({ points: serverRise });
      return;
    }
    if (serverRise >= POINTS_HUD_BIG_DELTA) state.paidNew = false;
    state.total = total;
    pointsHudSyncCoin(parts);
    // A new person's "0 coins" says nothing yet: the pill appears with the first coin (or while one is on its way).
    pointsHudSetShown(parts, total > 0 || state.owed > 0 || Boolean(state.anim));
    // While a chip is in the air the number only ever waits or climbs: a lower total (the server counting
    // differently) is shown once the chip has landed, not as a dip in the middle of the flight.
    const target = state.owed > 0 ? Math.max(pointsHudHeldTarget(), state.shown || 0) : pointsHudHeldTarget();
    if (state.anim) {
      if (target !== state.anim.final) state.anim = pointsHudCountRetarget(state.anim, pointsHudNow(), target);
    } else if (state.shown !== target || parts.num.textContent !== pointsHudFormat(target) || parts.text.textContent !== pointsHudLabel(target)) {
      // Also when only what is drawn is behind (a celebration cut short after the digits arrived but before the
      // accessible total was written), not just when the number differs.
      pointsHudPaint(target);
    }
  } catch {}
}

// Shows or hides the pill, and keeps the Community tab's accessible description in step: while the pill is shown the
// tab is described by its total, so a screen reader reads it with the tab; hidden (Community off, so the tab is
// Feedback, or the nav held neutral) the tab carries no points.
function pointsHudSetShown(parts, shown) {
  parts.root.hidden = !shown;
  if (!parts.text.id) parts.text.id = POINTS_HUD_TEXT_ID;
  const tab = typeof document !== "undefined" && typeof document.getElementById === "function" ? document.getElementById("reportToggle") : null;
  if (!tab || typeof tab.setAttribute !== "function") return;
  if (shown) tab.setAttribute("aria-describedby", parts.text.id);
  else if (typeof tab.removeAttribute === "function") tab.removeAttribute("aria-describedby");
}

// The Community tab shows the signed-in person's face when Community is on and the cached (or fresh) account
// has a usable picture; otherwise the standard icon. The picture is an <img> beside the icon: the icon stays
// where applyFeatureGates draws it, and CSS swaps which of the two is visible (.has-avatar on the tab), only
// once the picture has actually loaded and again for good if it fails. The image is not created until the page
// has finished loading, so a picture host that hangs can never hold up the window's load event (which starts the
// score refresh), and not at all while the account is unconfirmed.
function pointsHudSyncAvatar() {
  try {
    const state = pointsHudState;
    const tab = document.getElementById("reportToggle");
    const content = tab && typeof tab.querySelector === "function" ? tab.querySelector(".nav-content") : null;
    if (!content) return;
    const url = communityEnabled() && !pointsHudIdentityHeld() ? pointsHudAvatarUrl(communityReadAccount(), typeof Native !== "undefined" && Native.isNative && !Native.auth) : "";
    let img = content.querySelector(".nav-avatar");
    if (!url || url === state.avatarFailed) {
      state.avatarUrl = "";
      tab.classList.remove("has-avatar");
      pointsHudDetach(img);
      return;
    }
    if (img && state.avatarUrl === url) return;
    if (document.readyState !== "complete") {
      if (!state.avatarWaitingForLoad && typeof window !== "undefined" && typeof window.addEventListener === "function") {
        state.avatarWaitingForLoad = true;
        window.addEventListener("load", () => { state.avatarWaitingForLoad = false; pointsHudSync(); }, { once: true });
      }
      return;
    }
    state.avatarUrl = url;
    tab.classList.remove("has-avatar");
    if (!img) {
      img = document.createElement("img");
      img.className = "nav-icon nav-avatar";
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      content.insertBefore(img, content.firstChild);
    }
    img.onload = () => { if (state.avatarUrl === url) tab.classList.add("has-avatar"); };
    img.onerror = () => {
      if (state.avatarUrl !== url) return;
      state.avatarFailed = url;
      state.avatarUrl = "";
      tab.classList.remove("has-avatar");
      pointsHudDetach(img);
    };
    img.src = url;
    if (img.complete && img.naturalWidth > 0) tab.classList.add("has-avatar");
  } catch {}
}

// The report ids still in the outbox (the server's score cannot include them yet).
function pointsHudSetWaiting(ids) {
  pointsHudState.waitingSeq += 1;
  pointsHudState.waiting = new Set(ids);
  pointsHudSync();
}

// Read from the outbox itself, once at boot; afterwards the outbox says which ids it holds with every change.
async function pointsHudRefreshWaiting() {
  if (typeof outboxList !== "function") return;
  const seq = ++pointsHudState.waitingSeq;
  try {
    const ids = (await outboxList()).map((item) => item.id);
    if (seq !== pointsHudState.waitingSeq) return;
    pointsHudSetWaiting(ids);
  } catch {}
}

function pointsHudOnOutboxChange(event) {
  const ids = event && event.detail && event.detail.ids;
  if (Array.isArray(ids)) { pointsHudSetWaiting(ids); return Promise.resolve(); }
  return pointsHudRefreshWaiting();
}

// A report the outbox has just delivered is no longer waiting: it counts through `sentAt` (stamped by the Community
// handler of the same event) until a score built after it arrives. Waiting for the queue's next change event to say so
// would leave a window in which a refreshed score that already includes it is added to it a second time.
function pointsHudOnOutboxSent(event) {
  const item = event && event.detail && event.detail.item;
  if (item && item.id && pointsHudState.waiting.delete(item.id)) pointsHudSync();
}

// A remembered signed-in account the server has not confirmed yet: ask (the same one /api/auth/me request the score
// refresh would make a moment later, shared by communityRefreshAccount), and the nav follows the answer.
function pointsHudResolveIdentity() {
  if (pointsHudIdentityHeld() && typeof communityRefreshAccount === "function") communityRefreshAccount();
}

// Called once at boot, after the feature gates have been applied (js/app.js): paints from what is stored (neutral
// while a remembered signed-in account is unconfirmed), then keeps the pill and the face in step with the network
// and other tabs.
function pointsHudInit() {
  if (pointsHudState.wired || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  pointsHudState.wired = true;
  const coinSlot = document.querySelector && document.querySelector(`#${POINTS_HUD_ID} .nav-points-coin-slot`);
  if (coinSlot) coinSlot.innerHTML = pointsCurrencyIconHtml("nav-points-coin", 14);
  pointsHudAnnouncer();
  pointsHudSync();
  pointsHudResolveIdentity();
  pointsHudRefreshWaiting();
  // A tap on the pill is a tap on the Community tab (its keyboard and screen reader path), so the app's own navigation runs.
  const pill = document.getElementById(POINTS_HUD_ID);
  if (pill && typeof pill.addEventListener === "function") pill.addEventListener("click", () => { const tab = document.getElementById("reportToggle"); if (tab) tab.click(); });
  // A picture that failed (offline, blocked) is tried again once the network is back, and an account that could
  // not be confirmed offline is confirmed now.
  window.addEventListener("online", () => { pointsHudState.avatarFailed = ""; pointsHudSync(); pointsHudResolveIdentity(); });
  window.addEventListener("outbox:change", pointsHudOnOutboxChange);
  window.addEventListener("outbox:sent", pointsHudOnOutboxSent);
  // Going offline ends the wait for an answer nobody can give: the last known account stands (unless a different account just signed in and could not be linked, which keeps the nav closed).
  window.addEventListener("offline", () => pointsHudSync());
  window.addEventListener("storage", (event) => {
    if (!event || !event.key || /^ff-(community|features)/.test(event.key)) pointsHudSync();
  });
}

// --- Earning points ---

// Before a report is saved: bring the pill up to date and note the total, so what the report earns is the
// difference. null when Community is off (nothing is shown, nothing to celebrate).
function pointsHudBegin() {
  try {
    if (!communityEnabled() || pointsHudIdentityHeld() || pointsHudAccountPending()) return null;
    pointsHudSync();
    if (typeof badgeMomentSeed === "function") badgeMomentSeed();
    return pointsHudTotal();
  } catch { return null; }
}

// After a report is saved on the device: if the total went up, celebrate exactly that much (a re-check of a
// counted tree, a check from too far away, a place confirmation or a change that lowers the total earn nothing).
// The report is in the outbox from here on, so it counts even if the server's last score is newer than the phone's clock.
function pointsHudReported({ before, id, sourceEl = null } = {}) {
  try {
    if (before === null || before === undefined) return;
    if (id) pointsHudState.waiting.add(id);
    const points = pointsHudDelta(before, pointsHudTotal());
    if (points > 0) pointsHudCelebrate({ points, sourceEl });
    else pointsHudSync();
    // A badge or a rank may have come with this report (also one that earns no coins, such as a place report).
    if (typeof badgeMomentSchedule === "function") badgeMomentSchedule();
  } catch {}
}

function pointsHudSourcePoint(sourceEl, width, height) {
  try {
    const rect = sourceEl && typeof sourceEl.getBoundingClientRect === "function" ? sourceEl.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  } catch {}
  return { x: width / 2, y: height / 2 };
}

function pointsHudViewport() {
  const doc = typeof document !== "undefined" && document.documentElement ? document.documentElement : null;
  return {
    width: (typeof window !== "undefined" && window.innerWidth) || (doc && doc.clientWidth) || 360,
    height: (typeof window !== "undefined" && window.innerHeight) || (doc && doc.clientHeight) || 640,
  };
}

// A coin springs from the button (a big earn: a treasure drop and a stream of coins), and when it lands the total
// squashes, a ring pulses behind it and the number counts up. `points` is what was earned; the number shown is
// always the real total (the coin carries the points the number is waiting for). Reduced motion: no coin, chip or
// bump; the number updates at once and the pill is highlighted briefly.
function pointsHudCelebrate({ points, sourceEl = null } = {}) {
  const n = Math.floor(Number(points));
  if (!(n > 0)) return false;
  try {
    const state = pointsHudState;
    const parts = pointsHudParts();
    if (!parts || !communityEnabled() || pointsHudIdentityHeld() || pointsHudAccountPending()) { pointsHudSync(); return false; }
    const total = pointsHudTotal();
    const scope = communityDeviceId();
    if (state.shown === null || scope !== state.scope) {
      pointsHudCancelAll();
      state.scope = scope;
      state.total = Math.max(0, total - n);
      pointsHudPaint(state.total);
    }
    pointsHudSetShown(parts, true);
    // Only what the total actually grew by can be carried by the chip: a trigger that earned nothing real
    // flies and bursts, but never moves the number.
    const add = Math.min(n, Math.max(0, total - state.total));
    state.total = total;
    state.owed += add;
    const big = n >= POINTS_HUD_BIG_DELTA;
    const release = pointsHudHold();
    if (pointsHudReducedMotion() || typeof parts.body.animate !== "function") {
      state.owed = Math.max(0, state.owed - add);
      pointsHudStopCount();
      pointsHudPaint(pointsHudHeldTarget());
      pointsHudSyncCoin(parts);
      pointsHudHighlight(parts, release);
      pointsHudAnnounce(n);
      // The tick is not motion, so it plays here too, once, only when coins landed.
      if (add > 0 && typeof appHaptic === "function") appHaptic("reward");
      return true;
    }
    pointsHudFly(parts, { n, add, big, sourceEl, release });
    return true;
  } catch {
    pointsHudAbort();
    return false;
  }
}

// The earn is announced in a polite live region of its own (#pointsHudAnnounce, the same visually hidden style as
// the Community announcer), so it never replaces the "Verified. Thanks…" message another region has just made.
// Like that one, the region exists (empty) before its first message and the text goes in on a later tick.
function pointsHudAnnouncer() {
  let el = document.getElementById(POINTS_HUD_ANNOUNCER_ID);
  if (!el && document.body) {
    el = document.createElement("div");
    el.id = POINTS_HUD_ANNOUNCER_ID;
    el.className = "community-announce";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  return el;
}

// Earn announcements are queued and spoken one at a time. Each waits until the Community region's message (the
// "Verified. Thanks…" one, written a moment after the earn) has had time to be read, so a screen reader that keeps
// only the latest write still reads both, and the total in it is the total as of that earn (a second chip still in
// the air is not in it yet).
function pointsHudAnnounce(points) {
  const state = pointsHudState;
  const el = pointsHudAnnouncer();
  if (!el) return;
  state.announceQueue.push(pointsHudAnnouncement(points, pointsHudHeldTarget()));
  if (state.announceIdle) { // the last message is only being left in place: make room for this one
    clearTimeout(state.announceTimer);
    state.announceTimer = 0;
    state.announceIdle = false;
    el.textContent = "";
  }
  pointsHudPumpAnnouncements();
}

function pointsHudPumpAnnouncements() {
  const state = pointsHudState;
  if (state.announceTimer || !state.announceQueue.length) return;
  state.announceTimer = setTimeout(pointsHudSpeakNext, POINTS_HUD_ANNOUNCE_DELAY_MS);
}

function pointsHudSpeakNext() {
  const state = pointsHudState;
  state.announceTimer = 0;
  if (!state.announceQueue.length) return;
  const wait = typeof communitySpeechWaitMs === "function" ? communitySpeechWaitMs() : 0;
  if (wait > 0) {
    state.announceTimer = setTimeout(pointsHudSpeakNext, wait + POINTS_HUD_ANNOUNCE_GAP_MS);
    return;
  }
  const el = pointsHudAnnouncer();
  const text = state.announceQueue.shift();
  if (el) el.textContent = text;
  const readMs = typeof communityAnnounceReadMs === "function" ? communityAnnounceReadMs(text) : 3000;
  state.announceTimer = setTimeout(() => {
    state.announceTimer = 0;
    if (state.announceQueue.length) {
      if (el) el.textContent = "";
      pointsHudPumpAnnouncements();
      return;
    }
    state.announceIdle = true;
    state.announceTimer = setTimeout(() => {
      state.announceTimer = 0;
      state.announceIdle = false;
      if (el) el.textContent = "";
    }, Math.max(0, POINTS_HUD_ANNOUNCE_CLEAR_MS - readMs));
  }, readMs);
}

// Reduced motion: a static highlight that clears itself, the same pattern as the Nearby row's reward.
// A second earn restarts the highlight; every earn's hold is released when it finally clears.
function pointsHudHighlight(parts, release) {
  const state = pointsHudState;
  parts.root.classList.add("is-reward");
  if (release) state.highlightReleases.push(release);
  clearTimeout(state.highlightTimer);
  state.highlightTimer = setTimeout(() => {
    state.highlightTimer = 0;
    const current = pointsHudParts();
    if (current) current.root.classList.remove("is-reward");
    const releases = state.highlightReleases;
    state.highlightReleases = [];
    releases.forEach((done) => done());
  }, POINTS_HUD_HIGHLIGHT_MS);
}

function pointsHudFly(parts, { n, add, big, sourceEl, release }) {
  const layer = pointsHudLayer();
  const viewport = pointsHudViewport();
  const rect = parts.body.getBoundingClientRect();
  if (!layer || !(rect.width > 0)) {
    pointsHudLand({ n, add, big });
    release();
    return;
  }
  const to = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const landed = () => pointsHudLand({ n, add, big });
  // The veil never goes over an open dialog (onboarding, setup, a notice, a badge's close look or card): the big
  // earn then pops like any other. badgeMomentCovering() leaves out the badge card itself, so that is asked too.
  const covering = (typeof badgeMomentState !== "undefined" && Boolean(badgeMomentState.open))
    || (typeof badgeMomentCovering === "function" && badgeMomentCovering());
  if (big && !covering) pointsHudTreasure(layer, { n, viewport, to, landed });
  else pointsHudLeafPop(layer, { n, to, viewport, from: pointsHudSourcePoint(sourceEl, viewport.width, viewport.height), landed });
  release();
}

// One node of the celebration: added to the layer, animated, holding data-celebrating until it is done or cancelled,
// and removed either way. `done` runs only when it finishes.
function pointsHudNode(layer, className, keyframes, options, { html = "", done = null, after = null, setup = null } = {}) {
  const node = document.createElement("span");
  node.className = className;
  node.setAttribute("aria-hidden", "true");
  if (html) node.innerHTML = html;
  if (setup) setup(node);
  layer.appendChild(node);
  const animation = pointsHudAnimate(node, keyframes, { fill: "both", easing: "linear", ...options });
  const hold = pointsHudHold();
  pointsHudRun(animation, { node, done, release: () => { if (after) after(); hold(); } });
  return node;
}

// The big coin of either celebration, in the walker's level art, shining once `shineAt` ms in.
function pointsHudHero(layer, className, keyframes, duration, px, shineAt, done = null) {
  const glint = `animation-delay:${shineAt}ms;animation-duration:${POINTS_HUD_COIN_SHIMMER_MS}ms`;
  return pointsHudNode(layer, `points-hud-coin ${className}`, keyframes, { duration }, { html: pointsCurrencyFlightIconHtml("points-hud-flight-coin", px, glint), done });
}

function pointsHudChip(layer, n, { className, text, keyframes, duration, delay, coin = true }) {
  pointsHudNode(layer, `community-points-chip points-hud-chip${className}`, keyframes, { duration, delay }, {
    html: `${text}${coin ? pointsCurrencyIconHtml("community-points-chip-coin", 16) : ""}`,
    setup: (node) => { node.dataset.pointsChip = String(n); },
  });
}

function pointsHudRipple(layer, point, delay, scale) {
  pointsHudNode(layer, "points-hud-ripple", [
    { offset: 0, opacity: 0, transform: pointsHudAt(point, "scale(0.4)") },
    { offset: 0.1, opacity: 0.95, transform: pointsHudAt(point, "scale(0.8)") },
    { offset: 1, opacity: 0, transform: pointsHudAt(point, `scale(${scale})`) },
  ], { duration: 700, delay, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
}

// The leaves count against the same cap as the badge confetti and the sparks.
function pointsHudLeaves(layer, point, { count, reach, delay }) {
  const state = pointsHudState;
  for (const leaf of pointsHudLeafPlan(count, reach).slice(0, Math.max(0, POINTS_HUD_MAX_PIECES - state.pieces))) {
    const mid = { x: point.x + leaf.dx, y: point.y + leaf.dy };
    state.pieces += 1;
    pointsHudNode(layer, "points-hud-leaf", [
      { offset: 0, opacity: 0, transform: pointsHudAt(point, "rotate(0deg) scale(0.4)") },
      { offset: 0.05, opacity: 1, transform: pointsHudAt(point, "rotate(0deg) scale(0.6)") },
      { offset: 0.45, opacity: 1, transform: pointsHudAt(mid, `rotate(${Math.round(leaf.spin)}deg) scale(1.1)`) },
      { offset: 1, opacity: 0, transform: pointsHudAt({ x: mid.x + leaf.drift, y: mid.y + 70 }, `rotate(${Math.round(leaf.spin * 2.4)}deg)`) },
    ], { duration: 1100, delay, easing: "cubic-bezier(0.2, 0.6, 0.4, 1)" }, {
      setup: (node) => { node.dataset.tone = leaf.tone; },
      after: () => { state.pieces = Math.max(0, state.pieces - 1); },
    });
  }
}

function pointsHudLeafPop(layer, { n, from, to, viewport, landed }) {
  const hover = pointsHudHoverPoint(from, viewport);
  const under = (dy) => ({ x: hover.x, y: hover.y + dy });
  const { keyframes, duration } = pointsHudPopKeyframes(from, hover, to);
  pointsHudHero(layer, "points-hud-hero", keyframes, duration, POINTS_HUD_COIN_PX, POINTS_HUD_BURST_AT_MS + 80, landed);
  pointsHudRipple(layer, hover, POINTS_HUD_BURST_AT_MS, 4.75);
  pointsHudLeaves(layer, hover, { count: POINTS_HUD_LEAVES, reach: 90, delay: POINTS_HUD_BURST_AT_MS });
  // The chip fades as the coin leaves it.
  const stay = POINTS_HUD_POP_MS + POINTS_HUD_HOVER_MS - POINTS_HUD_BURST_AT_MS;
  const fade = stay + POINTS_HUD_FLIGHT_MS / 2;
  pointsHudChip(layer, n, {
    className: "",
    text: `+${n}`,
    delay: POINTS_HUD_BURST_AT_MS,
    duration: fade,
    keyframes: [
      { offset: 0, opacity: 0, transform: pointsHudAt(under(54), "scale(0.6)") },
      { offset: 0.2, opacity: 1, transform: pointsHudAt(under(70), "scale(1.1)") },
      { offset: 0.3, opacity: 1, transform: pointsHudAt(under(68), "scale(1)") },
      { offset: stay / fade, opacity: 1, transform: pointsHudAt(under(68), "scale(1)") },
      { offset: 1, opacity: 0, transform: pointsHudAt(under(54), "scale(1)") },
    ],
  });
}

function pointsHudTreasure(layer, { n, viewport, to, landed }) {
  const stage = { x: viewport.width / 2, y: viewport.height * 0.4 };
  const at = (dy, extra = "") => pointsHudAt({ x: stage.x, y: stage.y + dy }, extra);
  const veil = POINTS_HUD_STREAM_AT_MS + 900;
  pointsHudNode(layer, "points-hud-veil", [
    { offset: 0, opacity: 0 },
    { offset: 260 / veil, opacity: 1 },
    { offset: (POINTS_HUD_STREAM_AT_MS + 200) / veil, opacity: 1 },
    { offset: 1, opacity: 0 },
  ], { duration: veil });
  pointsHudNode(layer, "points-hud-rays", [
    { offset: 0, opacity: 0, transform: at(0, "scale(0.3) rotate(0deg)") },
    { offset: 0.2, opacity: 0.8, transform: at(0, "scale(1) rotate(20deg)") },
    { offset: 0.75, opacity: 0.8, transform: at(0, "scale(1.06) rotate(72deg)") },
    { offset: 1, opacity: 0, transform: at(0, "scale(1.1) rotate(100deg)") },
  ], { duration: 2100, delay: 420 });
  // The big coin drops in, bounces, waits, then breaks up into the stream.
  const duration = POINTS_HUD_STREAM_AT_MS + 420;
  const coin = (ms, dy, scale, turn) => ({
    offset: ms / duration, easing: "ease-in-out",
    transform: at(dy, `perspective(900px) scale(${scale}) rotateY(${turn}deg)`),
  });
  pointsHudHero(layer, "points-hud-hero points-hud-hero--treasure", [
    coin(0, -stage.y - POINTS_HUD_TREASURE_PX, "1, 1", 0),
    coin(POINTS_HUD_DROP_MS * 0.5, 8, "1.16, 0.84", 360),
    coin(POINTS_HUD_DROP_MS * 0.68, -42, "0.94, 1.06", 540),
    coin(POINTS_HUD_DROP_MS * 0.86, 3, "1.05, 0.95", 720),
    coin(POINTS_HUD_DROP_MS, 0, "1, 1", 720),
    coin(POINTS_HUD_STREAM_AT_MS, 0, "1, 1", 720),
    coin(duration, 0, "0, 0", 720),
  ], duration, POINTS_HUD_TREASURE_PX, POINTS_HUD_DROP_MS + 60);
  pointsHudRipple(layer, stage, POINTS_HUD_DROP_MS, 7.5);
  pointsHudRipple(layer, stage, POINTS_HUD_DROP_MS + 160, 6.25);
  pointsHudLeaves(layer, stage, { count: POINTS_HUD_TREASURE_LEAVES, reach: 150, delay: POINTS_HUD_DROP_MS });
  const label = POINTS_HUD_STREAM_AT_MS + 300 - POINTS_HUD_DROP_MS;
  pointsHudChip(layer, n, {
    className: " points-hud-chip--treasure",
    text: `+${pointsCurrencyPhrase(n)}`,
    coin: false, // the words say it
    delay: POINTS_HUD_DROP_MS,
    duration: label,
    keyframes: [
      { offset: 0, opacity: 0, transform: at(100, "scale(0.4)") },
      { offset: 260 / label, opacity: 1, transform: at(128, "scale(1.12)") },
      { offset: 380 / label, opacity: 1, transform: at(128, "scale(1)") },
      { offset: 1 - 300 / label, opacity: 1, transform: at(128, "scale(1)") },
      { offset: 1, opacity: 0, transform: at(128, "scale(1)") },
    ],
  });
  // The first small coin to arrive is the landing: the number then climbs while the rest stream in.
  pointsHudStreamPlan(stage, to).forEach((plan, i) => {
    pointsHudNode(layer, "points-hud-coin points-hud-stream", plan.keyframes, { duration: plan.duration, delay: plan.delay }, {
      html: pointsCurrencyFlightIconHtml("points-hud-flight-coin", POINTS_HUD_STREAM_PX, `animation-delay:${plan.delay}ms;animation-duration:${plan.duration}ms`),
      done: i === 0 ? landed : null,
    });
  });
}

// The score text swells and glows for a moment. It is called when the chip lands and again when the count-up
// settles on the final value, so the number pulses on impact and as it arrives.
function pointsHudPulse(parts) {
  if (!parts || !parts.num || typeof parts.num.animate !== "function") return;
  const animation = parts.num.animate(
    [
      { transform: "scale(1)", textShadow: "0 0 0 rgba(224, 168, 32, 0)" },
      { transform: "scale(1.45)", textShadow: "0 0 8px rgba(224, 168, 32, 0.95)", offset: 0.4 },
      { transform: "scale(1)", textShadow: "0 0 0 rgba(224, 168, 32, 0)" },
    ],
    { duration: POINTS_HUD_PULSE_MS, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" },
  );
  pointsHudRun(animation, { release: pointsHudHold() });
}

// The coin has arrived: the points it carried now count in the number.
function pointsHudLand({ n, add, big }) {
  const state = pointsHudState;
  state.owed = Math.max(0, state.owed - add);
  const parts = pointsHudParts();
  if (!parts || parts.root.hidden) { pointsHudSync(); return; }
  if (typeof appHaptic === "function") appHaptic("reward");
  pointsHudSyncCoin(parts);
  pointsHudBump(parts);
  pointsHudPulse(parts);
  pointsHudRing(parts);
  pointsHudCoinMotion(parts, big);
  pointsHudCountTo(pointsHudHeldTarget(), big);
  pointsHudAnnounce(n);
}

function pointsHudBump(parts) {
  if (typeof parts.body.animate !== "function") return;
  const animation = parts.body.animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.28, 0.82)" }, { transform: "scale(0.92, 1.12)" }, { transform: "scale(1.06, 0.96)" }, { transform: "scale(1)" }],
    { duration: POINTS_HUD_BUMP_MS, easing: "ease-out" },
  );
  pointsHudRun(animation, { release: pointsHudHold() });
}

function pointsHudRing(parts) {
  if (!parts.ring || typeof parts.ring.animate !== "function") return;
  const scale = pointsHudRingScale(parts.body.getBoundingClientRect(), pointsHudViewport());
  const animation = parts.ring.animate(
    [{ opacity: 0.75, transform: "scale(1, 1)" }, { opacity: 0, transform: `scale(${scale.x}, ${scale.y})` }],
    { duration: POINTS_HUD_RING_MS, easing: "ease-out" },
  );
  pointsHudRun(animation, { release: pointsHudHold() });
}

// The coin motion (the pill's coin; see spec/spec-community.md, "Coin motion"): when a coin lands the pill's coin pops
// and the baked shimmer frame cross-fades over it; the big adventure reward also flips it over to its reverse and scatters
// a few gold sparks. Each extra layer is a node added for the moment and removed when it ends (the sparks count against
// the same piece cap as the leaves and the badge confetti); the number, the count-up and the announcement carry the meaning, never this.
function pointsHudSparkPlan(count = POINTS_HUD_SPARKS) {
  const sparks = [];
  for (let i = 0; i < count; i += 1) {
    const angle = ((i + 0.5) / count) * Math.PI * 2;
    const distance = 20 + (i % 2) * 8;
    sparks.push({ index: i, dx: pointsHudRound(Math.cos(angle) * distance), dy: pointsHudRound(Math.sin(angle) * distance), spin: (i % 2 ? 1 : -1) * (90 + i * 20), size: 3 + (i % 3), delay: (i % 4) * 30 });
  }
  return sparks;
}

// The slot keeps its backface-hiding class until the last overlapping flip has finished.
function pointsHudCoinFlipEnd(slot) {
  const left = Math.max(0, (Number(slot.dataset.flips) || 0) - 1);
  slot.dataset.flips = String(left);
  if (left === 0) slot.classList.remove("is-flipping");
}

function pointsHudCoinMotion(parts, big) {
  const slot = parts.root.querySelector(".nav-points-coin-slot");
  if (!slot || typeof slot.animate !== "function" || typeof document.createElement !== "function") return;
  // Each extra layer is a span around the face image (so the span is what moves and what is removed).
  const layer = (face, className) => {
    const node = document.createElement("span");
    node.className = className;
    node.innerHTML = face("", 14);
    slot.appendChild(node);
    return node;
  };
  const glint = layer(pointsCurrencyShimmerHtml, "nav-points-coin-glint");
  const fade = pointsHudAnimate(glint, [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 0.32, offset: 0.42 }, { opacity: 0.82, offset: 0.62 }, { opacity: 0, offset: 0.82 }, { opacity: 0, offset: 1 }], { duration: POINTS_HUD_COIN_SHIMMER_MS, easing: "linear", fill: "both" });
  pointsHudRun(fade, { node: glint, release: pointsHudHold() });
  if (big) {
    const back = layer(pointsCurrencyBackHtml, "nav-points-coin-back");
    slot.dataset.flips = String((Number(slot.dataset.flips) || 0) + 1);
    slot.classList.add("is-flipping");
    let flip;
    try {
      flip = slot.animate([
        { transform: "perspective(120px) rotateY(0deg) rotateZ(-4deg) scale(0.92)" },
        { transform: "perspective(120px) rotateY(180deg) rotateZ(2deg) scale(1.3)", offset: 0.42 },
        { transform: "perspective(120px) rotateY(360deg) rotateZ(0deg) scale(1)" },
      ], { duration: POINTS_HUD_COIN_FLIP_MS, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)" });
    } catch (error) {
      pointsHudCoinFlipEnd(slot);
      pointsHudDetach(back);
      throw error;
    }
    const held = pointsHudHold();
    pointsHudRun(flip, { node: back, release: () => { pointsHudCoinFlipEnd(slot); held(); } });
    pointsHudSparks(parts, slot);
  } else {
    const pop = slot.animate([
      { transform: "translateY(2px) scale(0.6) rotate(-8deg)" },
      { transform: "translateY(-1px) scale(1.35) rotate(3deg)", offset: 0.48 },
      { transform: "scale(0.98) rotate(-1deg)", offset: 0.76 },
      { transform: "none" },
    ], { duration: POINTS_HUD_COIN_POP_MS, easing: "cubic-bezier(0.18, 0.9, 0.28, 1.22)" });
    pointsHudRun(pop, { release: pointsHudHold() });
  }
}

// The scatter: a few gold sparks fly out of the coin (only for the big reward), in the pill's own burst container.
function pointsHudSparks(parts, slot) {
  const state = pointsHudState;
  if (!parts.burst) return;
  const rect = typeof slot.getBoundingClientRect === "function" ? slot.getBoundingClientRect() : null;
  const body = parts.body.getBoundingClientRect();
  const ox = rect && rect.width > 0 ? rect.left + rect.width / 2 - (body.left + body.width / 2) : 0;
  const plan = pointsHudSparkPlan().slice(0, Math.max(0, POINTS_HUD_MAX_PIECES - state.pieces));
  for (const spark of plan) {
    const node = document.createElement("i");
    node.className = "nav-points-spark";
    node.style.width = `${spark.size}px`;
    node.style.height = `${spark.size}px`;
    parts.burst.appendChild(node);
    state.pieces += 1;
    const at = (x, y, rotate, scale) => `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotate}deg) scale(${scale})`;
    const animation = pointsHudAnimate(node, [
      { opacity: 0, transform: at(pointsHudRound(ox), 0, 0, 0.2) },
      { opacity: 1, offset: 0.14, transform: at(pointsHudRound(ox + spark.dx * 0.15), pointsHudRound(spark.dy * 0.15), spark.spin * 0.15, 0.6) },
      { opacity: 0, transform: at(pointsHudRound(ox + spark.dx), spark.dy, spark.spin, 1) },
    ], { duration: POINTS_HUD_SPARK_MS, delay: spark.delay, easing: "cubic-bezier(0.12, 0.72, 0.32, 1)", fill: "both" });
    const hold = pointsHudHold();
    pointsHudRun(animation, { node, release: () => { state.pieces = Math.max(0, state.pieces - 1); hold(); } });
  }
}
