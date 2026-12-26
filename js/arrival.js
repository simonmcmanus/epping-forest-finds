// The arrival moment: a short "You've arrived" line once the walker's real fix is within reach of the
// tree or place they selected. This file holds the rules (pure, no DOM) and the one-shot celebration
// drawn on the overlay canvas; js/app.js feeds it each fix and js/inspector.js holds the line's slot.

const ARRIVAL_TREE_METRES = typeof COMMUNITY_NEAR_METRES === "number" ? COMMUNITY_NEAR_METRES : 10;      // the same reach as verifying a tree
const ARRIVAL_PLACE_METRES = typeof VISIT_PLACE_NEAR_METRES === "number" ? VISIT_PLACE_NEAR_METRES : 15; // where a place counts as visited
const ARRIVAL_LEAVE_FACTOR = 1.5; // hysteresis: the line stays until the walker is this much further out than the radius

function arrivalRadiusMetres(kind) {
  return kind === "place" ? ARRIVAL_PLACE_METRES : ARRIVAL_TREE_METRES;
}

// One step of the state machine. `previous` is the state this selection last had (null for a fresh selection),
// `metres` the straight-line distance to it (non-finite when there is no real fix). Returns
//   here   whether the line shows
//   how    "already" (the walker was there when it was selected) or "crossed" (walked in from outside)
//   fire   true on the one step where the celebration and haptic play: the first crossing in, once per selection
//          (`canCelebrate` false, a coarse fix, holds it for the first accurate fix while still in range)
//   known  whether a fix has been seen for this selection
function arrivalStep(previous, metres, kind = "tree", canCelebrate = true) {
  const radius = arrivalRadiusMetres(kind);
  if (!Number.isFinite(metres)) return previous ? { ...previous, fire: false } : { here: false, how: null, fire: false, known: false, celebrated: false };
  const was = previous || { here: false, how: null, known: false, celebrated: false };
  if (!was.known) {
    return metres <= radius
      ? { here: true, how: "already", fire: false, known: true, celebrated: true }
      : { here: false, how: null, fire: false, known: true, celebrated: false };
  }
  if (was.here) {
    // A crossing on a coarse fix keeps its celebration: the first accurate fix still within range plays it once.
    if (metres <= radius * ARRIVAL_LEAVE_FACTOR) {
      return was.how === "crossed" && !was.celebrated && canCelebrate
        ? { ...was, fire: true, celebrated: true }
        : { ...was, fire: false };
    }
    return { here: false, how: null, fire: false, known: true, celebrated: was.celebrated };
  }
  if (metres <= radius) {
    return { here: true, how: "crossed", fire: !was.celebrated && canCelebrate, known: true, celebrated: was.celebrated || canCelebrate };
  }
  return { ...was, fire: false };
}

function arrivalLineText(step) {
  if (!step || !step.here) return "";
  return step.how === "already" ? "You're here" : "You've arrived";
}

// Only trees and places arrive; not cows, streets, trails, water or map features.
function arrivalKindFor(selected) {
  if (!selected || !selected.item) return "";
  if (selected.type === "tree") return "tree";
  if (selected.type === "landmark") return typeof isEventCategory === "function" && isEventCategory(selected.item) ? "" : "place";
  return "";
}

// --- The celebration: the pin hops, a ripple spreads from where it lands and a few leaves come off it ---
// Canvas only (the overlay), so nothing is added to the page and nothing lingers. All sizes are CSS px.
const ARRIVAL_PULSE_MS = 900;
const ARRIVAL_STAMP_DELAY_MS = 450; // the visit stamp (js/visit-log.js) lands after the hop, not on top of it
const ARRIVAL_HOP_PX = 14;
const ARRIVAL_BOUNCE_PX = 5;
const ARRIVAL_LEAF_START = 0.2; // the leaves come off near the top of the hop
const ARRIVAL_LEAF_HEAD_PX = 26; // how far above the pin's tip they start
const ARRIVAL_LEAF_TOKENS = ["--verified-green", "--gold-ink", "--forest-deep", "--c-reward"];
// Fixed rather than random, so every arrival looks the same: [angle from straight up (radians), distance, size, spin].
const ARRIVAL_LEAVES = [[-1.35, 52, 12, 2.4], [-0.85, 66, 14, -1.8], [-0.35, 56, 11, 3.1], [0.1, 72, 13, -2.6], [0.55, 60, 12, 2], [1.0, 68, 14, -3], [1.4, 50, 11, 1.6]];
const arrivalPulse = { item: null, startedAt: 0, frame: null, lastDraw: 0 };

// How far the pin is off the ground at `t` (0 to 1): one hop, then a small bounce.
function arrivalPinLift(t) {
  if (t > 0 && t < 0.45) return ARRIVAL_HOP_PX * Math.sin(Math.PI * t / 0.45);
  if (t > 0.45 && t < 0.7) return ARRIVAL_BOUNCE_PX * Math.sin(Math.PI * (t - 0.45) / 0.25);
  return 0;
}

// The leaves at `t`, relative to the pin's head (y negative is up). Empty before the burst and once it has ended.
function arrivalLeaves(t) {
  if (!(t > ARRIVAL_LEAF_START && t < 1)) return [];
  const p = (t - ARRIVAL_LEAF_START) / (1 - ARRIVAL_LEAF_START);
  const out = 1 - Math.pow(1 - p, 3);
  return ARRIVAL_LEAVES.map(([angle, distance, size, spin]) => ({
    x: Math.sin(angle) * distance * out,
    y: -Math.cos(angle) * distance * out - 4 * out + 12 * p * p, // rises, then starts to fall
    rotation: angle + spin * out,
    size,
    alpha: Math.min(1, (1 - p) * 2),
  }));
}

function arrivalProgress(now) {
  return Math.min(1, Math.max(0, (now - arrivalPulse.startedAt) / ARRIVAL_PULSE_MS));
}

function arrivalPulseActive(now = performance.now()) {
  return Boolean(arrivalPulse.item) && now - arrivalPulse.startedAt < ARRIVAL_PULSE_MS;
}

// The lift of `item`'s pin right now (0 unless it is the one being celebrated).
function arrivalPinLiftFor(item, now = performance.now()) {
  return arrivalPulseActive(now) && arrivalPulse.item === item ? arrivalPinLift(arrivalProgress(now)) : 0;
}

// How long the visit stamp for `item` should still wait for its pin.
function arrivalStampDelayMs(item, now = performance.now()) {
  if (!arrivalPulseActive(now) || arrivalPulse.item !== item) return 0;
  return Math.max(0, Math.round(ARRIVAL_STAMP_DELAY_MS - (now - arrivalPulse.startedAt)));
}

function arrivalPulseStop() {
  if (arrivalPulse.frame != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(arrivalPulse.frame);
  arrivalPulse.frame = null;
  arrivalPulse.item = null;
  if (typeof requestDraw === "function") requestDraw();
}

function arrivalPulseTick(now) {
  arrivalPulse.frame = null;
  if (!arrivalPulseActive(now)) { arrivalPulseStop(); return; }
  // About 30 fps is plenty, and only the overlay canvas is redrawn.
  if (now - arrivalPulse.lastDraw >= 33) {
    arrivalPulse.lastDraw = now;
    if (typeof drawOverlay === "function") drawOverlay();
  }
  arrivalPulse.frame = requestAnimationFrame(arrivalPulseTick);
}

// Starts the celebration for `item` (the selected tree or place). Skipped entirely under reduced motion.
function arrivalPulseStart(item) {
  if (!item || (typeof prefersReducedMotion === "function" && prefersReducedMotion())) return false;
  if (typeof requestAnimationFrame !== "function") return false;
  if (arrivalPulse.frame != null) cancelAnimationFrame(arrivalPulse.frame);
  arrivalPulse.item = item;
  arrivalPulse.startedAt = performance.now();
  arrivalPulse.lastDraw = 0;
  arrivalPulse.frame = requestAnimationFrame(arrivalPulseTick);
  return true;
}

// Painted by the overlay's selected-pin pass, after the pin: `point` is where the pin's tip rests on the ground.
function drawArrivalPulse(ctx, point, item) {
  if (!arrivalPulseActive() || arrivalPulse.item !== item) return;
  const t = arrivalProgress(performance.now());
  const dpr = typeof pixelRatio === "function" ? pixelRatio() : 1;
  let styles = null;
  try { styles = getComputedStyle(document.documentElement); } catch { /* no styles, nothing to colour with */ }
  if (!styles) return;
  const colours = ARRIVAL_LEAF_TOKENS.map((token) => styles.getPropertyValue(token).trim());
  ctx.save();
  // Two rings spread from the spot, the second a beat behind.
  ctx.strokeStyle = colours[1];
  for (const delay of [0, 0.18]) {
    const p = (t - delay) / (1 - delay);
    if (p <= 0 || p >= 1) continue;
    const ease = 1 - Math.pow(1 - p, 3);
    ctx.globalAlpha = 0.75 * (1 - p);
    ctx.lineWidth = (3 - 1.5 * ease) * dpr;
    ctx.beginPath();
    ctx.arc(point.x, point.y, (10 + 34 * ease) * dpr, 0, Math.PI * 2);
    ctx.stroke();
  }
  arrivalLeaves(t).forEach((leaf, index) => {
    const half = (leaf.size / 2) * dpr;
    ctx.save();
    ctx.globalAlpha = leaf.alpha;
    ctx.translate(point.x + leaf.x * dpr, point.y + (leaf.y - ARRIVAL_LEAF_HEAD_PX) * dpr);
    ctx.rotate(leaf.rotation);
    ctx.fillStyle = colours[index % colours.length];
    ctx.beginPath();
    ctx.moveTo(0, -half);
    ctx.quadraticCurveTo(half, 0, 0, half);
    ctx.quadraticCurveTo(-half, 0, 0, -half);
    ctx.fill();
    ctx.restore();
  });
  ctx.restore();
}

// --- The line in the detail ---
// The current arrival step for the selected tree or place (state.arrival is kept by syncArrival, js/app.js).
function arrivalCurrentStep() {
  const arrival = state.arrival;
  return arrival && state.selected && arrival.item === state.selected.item ? arrival.step : null;
}

// Whether the arrival line is showing for the selected tree, so the check card does not say "you're near" again.
function arrivalLineShowingForTree() {
  const step = arrivalCurrentStep();
  return Boolean(step && step.here) && Boolean(state.selected) && state.selected.type === "tree";
}

// Whether the distance pill shows its "Here" form (the walker is at the selected tree or place). The pill and the
// visible line share this one condition, so exactly one of them says it: the line is not painted under "Here".
function arrivalPillShowsHere() {
  return typeof canGuideToPlaces === "function" && canGuideToPlaces() && Boolean(arrivalLineText(arrivalCurrentStep()));
}

// `pillPresent` is false only when the open card has no distance pill to say it (a tree opened with no distance
// yet, then arrived at): the line then stays as the one visible sign, so exactly one of the two shows.
function arrivalLineInnerHtml(pillPresent = true) {
  if (pillPresent && arrivalPillShowsHere()) return "";
  const text = arrivalLineText(arrivalCurrentStep());
  return text ? `${typeof communityIcon === "function" ? communityIcon("check", "community-icon arrival-line-icon") : ""}<span>${escapeHtml(text)}</span>` : "";
}

// The visible line is plain (not a live region): it is always rendered, empty until arrival, so a re-render of the
// same selection restores its text without a second announcement. What a screen reader hears is the separate
// visually hidden announcer below, written once per arrival.
function arrivalSlotHtml() {
  return `<p class="arrival-line" data-live-field="arrival">${arrivalLineInnerHtml()}</p>`;
}

const ARRIVAL_ANNOUNCER_ID = "arrivalAnnounce";
// The persistent polite live region (same visually hidden style as the Community and points announcers). It exists
// empty from the first sync, so it is in the accessibility tree before its text arrives.
function arrivalAnnouncer() {
  if (typeof document === "undefined" || typeof document.getElementById !== "function") return null;
  let el = document.getElementById(ARRIVAL_ANNOUNCER_ID);
  if (!el && document.body && typeof document.createElement === "function") {
    el = document.createElement("div");
    el.id = ARRIVAL_ANNOUNCER_ID;
    el.className = "community-announce";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  return el;
}

function arrivalAnnounce(text) {
  const el = arrivalAnnouncer();
  if (el) el.textContent = text || "";
}

// The one-shot celebration (pulse and haptic) needs a fix that can be trusted to the walker's spot: a reported
// accuracy of 25 m or better. An unreported accuracy is trusted, as before.
const ARRIVAL_CELEBRATE_MAX_ACCURACY_METRES = 25;
function arrivalFixAccurateEnough(accuracy) {
  return !Number.isFinite(accuracy) || accuracy <= ARRIVAL_CELEBRATE_MAX_ACCURACY_METRES;
}
