// The arrival moment: a short "You've arrived" line once the walker's real fix is within reach of the
// tree or place they selected. This file holds the rules (pure, no DOM) and the one-shot settle pulse
// drawn on the overlay canvas; js/app.js feeds it each fix and js/inspector.js holds the line's slot.

const ARRIVAL_TREE_METRES = typeof COMMUNITY_NEAR_METRES === "number" ? COMMUNITY_NEAR_METRES : 10;      // the same reach as verifying a tree
const ARRIVAL_PLACE_METRES = typeof COMMUNITY_PLACE_NEAR_METRES === "number" ? COMMUNITY_PLACE_NEAR_METRES : 40;
const ARRIVAL_LEAVE_FACTOR = 1.5; // hysteresis: the line stays until the walker is this much further out than the radius

function arrivalRadiusMetres(kind) {
  return kind === "place" ? ARRIVAL_PLACE_METRES : ARRIVAL_TREE_METRES;
}

// One step of the state machine. `previous` is the state this selection last had (null for a fresh selection),
// `metres` the straight-line distance to it (non-finite when there is no real fix). Returns
//   here   whether the line shows
//   how    "already" (the walker was there when it was selected) or "crossed" (walked in from outside)
//   fire   true on the one step where the settle pulse and haptic play: the first crossing in, once per selection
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

// --- The settle pulse: one ring that closes in on the selected pin, then stops ---
const ARRIVAL_PULSE_MS = 700;
const arrivalPulse = { item: null, startedAt: 0, frame: null, lastDraw: 0 };

function arrivalPulseActive(now = performance.now()) {
  return Boolean(arrivalPulse.item) && now - arrivalPulse.startedAt < ARRIVAL_PULSE_MS;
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
  // About 30 fps is plenty for a 0.7 s ring, and only the overlay canvas is redrawn.
  if (now - arrivalPulse.lastDraw >= 33) {
    arrivalPulse.lastDraw = now;
    if (typeof drawOverlay === "function") drawOverlay();
  }
  arrivalPulse.frame = requestAnimationFrame(arrivalPulseTick);
}

// Starts the pulse for `item` (the selected tree or place). Skipped entirely under reduced motion.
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

// Painted by the overlay's selected-pin pass: a gold ring that closes in on the pin and fades.
function drawArrivalPulse(ctx, point, item) {
  if (!arrivalPulseActive() || arrivalPulse.item !== item) return;
  const t = Math.min(1, (performance.now() - arrivalPulse.startedAt) / ARRIVAL_PULSE_MS);
  const ease = 1 - Math.pow(1 - t, 3);
  const dpr = typeof pixelRatio === "function" ? pixelRatio() : 1;
  let colour = "#806100";
  try { colour = getComputedStyle(document.documentElement).getPropertyValue("--gold-ink").trim() || colour; } catch { /* keep the default */ }
  ctx.save();
  ctx.globalAlpha = 0.75 * (1 - t);
  ctx.strokeStyle = colour;
  ctx.lineWidth = (3 - 1.5 * ease) * dpr;
  ctx.beginPath();
  ctx.arc(point.x, point.y, (40 - 24 * ease) * dpr, 0, Math.PI * 2);
  ctx.stroke();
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
