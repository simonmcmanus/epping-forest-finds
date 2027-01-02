// Epping Forest Finds — Tilt: the tilt camera's state and geometry, and the 3D projection that places points on the tilted ground plane.
//
// A classic script loaded before js/app.js (see app.html). It runs no code at load time: it declares functions, what they
// keep between calls, and the key of the "3D view" switch. Every other value these functions read is declared in app.js or
// an earlier script, and they are first called once boot() has begun. The one exception is map3dPreferenceOn(), which
// js/places-map.js asks while the scripts are still loading: it may read nothing of a later script.

// 3D perspective (tiltActive()) is available on every screen — nearby overview,
// selected navigation, and the filter/settings/feedback screens all allow full tilt,
// with no exceptions, including when returning to the nearby overview.
function tiltAllowedForCurrentScreen() {
  return true;
}

// Auto is the default: 3D is available for the forest and town overviews. Preserve the existing
// explicit preferences: "0" was someone turning 3D view on, and "1" was someone turning it off.
// This is read during script loading, before app.js declares its state.
const MAP_3D_OFF_KEY = "ff-3d-off-v1";
let _map3dPreference = null;
function map3dPreferenceMode() {
  if (_map3dPreference === null) {
    // Storage failure is Auto, not an explicit choice; retry on the next read.
    try {
      const value = localStorage.getItem(MAP_3D_OFF_KEY);
      _map3dPreference = value === "0" ? "always" : value === "1" ? "off" : "auto";
    } catch { return "auto"; }
  }
  return _map3dPreference;
}

// Phone-driven 2D perspective, the 3D overviews and optional navigation are available in Auto.
// The full textured renderer uses Always for individual places and automatic 3D directions.
function map3dPreferenceOn() { return map3dPreferenceMode() !== "off"; }
function map3dPreferenceAlways() { return map3dPreferenceMode() === "always"; }

function setMap3dPreferenceMode(mode) {
  if (!["auto", "always", "off"].includes(mode)) return;
  if (map3dPreferenceOn() !== (mode !== "off") && typeof trackFeature === "function") trackFeature("3d", mode !== "off" ? "on" : "off");
  _map3dPreference = mode;
  try {
    if (mode === "auto") localStorage.removeItem(MAP_3D_OFF_KEY);
    else localStorage.setItem(MAP_3D_OFF_KEY, mode === "always" ? "0" : "1");
  } catch {}
  state.tiltBetaTarget = mode !== "off" ? state.tiltBetaSensor : 0;
  // Reduced motion: the map is laid flat (or back) at once, with no pitch ease.
  if (prefersReducedMotion()) {
    state.tiltBetaSmoothed = tiltBetaTargetNow();
    state.tiltBetaVelocity = 0;
  }
  startCompassSmoothing();
  requestDraw();
}

function setMap3dPreference(on) { setMap3dPreferenceMode(on ? "always" : "off"); }

let tiltFlatFitting = false;

// While a frame is painting (draw(), or an overlay-only drawOverlay()), tiltActive() is worked out once and reused for every projected vertex
// (a tilted frame projects tens of thousands). Its inputs change between frames, so the value is never kept
// past the frame (endTiltFrame), and a tilt-flat fit still bypasses it.
let _tiltActiveFrame;

// Returns whether this call opened the frame: only the opener ends it, so a repaint inside draw() keeps the answer.
function beginTiltFrame() {
  if (_tiltActiveFrame !== undefined) return false;
  _tiltActiveFrame = tiltActive();
  return true;
}

function endTiltFrame() {
  _tiltActiveFrame = undefined;
}

function tiltActive() {
  if (_tiltActiveFrame !== undefined && !tiltFlatFitting) return _tiltActiveFrame;
  // Pitch is an independent motion axis. A browser may provide beta while its compass is
  // still waiting for iOS permission or magnetometer calibration, and the map can safely stay
  // north-up while still responding to the phone being lifted. Once a heading is available the
  // same path becomes the full heading-up radar view.
  // The walks pages and the forest-wide towns map are always flat (and, with reduced motion, a walk): the pitch eases down to it, so the map is drawn tilted until it has
  // (no snap on opening), but a fit solved meanwhile (fitToPoints) is for the flat map.
  if (tiltFlatFitting) return false;
  // A radius-off survey (category landing, Nearby All) and a town's page are flat too, and ease down to it the same way;
  // with reduced motion they are flat at once.
  if (prefersReducedMotion() && (radiusOffSurvey()
    || (typeof townFrameScope === "function" && townFrameScope() && !selectedCompassTarget()))) return false;
  return Boolean(hasRealLocation()) && state.tiltBetaSmoothed > TILT_BETA_THRESHOLD;
}

// Solves a fit for the pitch the map is heading for while it is still well short of it: coming back from a flat screen
// (a town, a walk) with the phone raised, a fit for the pitch drawn now lands far too wide and the camera then chases it.
const TILT_LANDING_FIT_GAP_DEG = 5;

function tiltLandingFitDue() {
  return !prefersReducedMotion() && Math.abs(tiltBetaTargetNow() - drawnTiltBeta()) > TILT_LANDING_FIT_GAP_DEG;
}

let _drawnTilt = null; // the pitch on screen while a fit is being solved for the landing one

// Solves something as it will be at another pitch: the one the phone is held at, unless told which.
function atLandingTilt(solve, beta = tiltBetaTargetNow()) {
  const outer = _drawnTilt;
  const was = { beta: state.tiltBetaSmoothed, bounce: state.tiltLimitBounceSeconds, frame: _tiltActiveFrame };
  if (!outer) _drawnTilt = was;
  state.tiltBetaSmoothed = beta;
  state.tiltLimitBounceSeconds = null;
  _tiltActiveFrame = undefined;
  _tiltProjectionCache = undefined;
  try { return solve(); } finally {
    _drawnTilt = outer;
    state.tiltBetaSmoothed = was.beta;
    state.tiltLimitBounceSeconds = was.bounce;
    _tiltActiveFrame = was.frame;
    _tiltProjectionCache = undefined;
  }
}

function drawnTiltBeta() {
  return _drawnTilt ? _drawnTilt.beta : state.tiltBetaSmoothed;
}

// Reads something as it is drawn now, even from inside a fit being solved for the landing pitch.
function atDrawnTilt(read) {
  const drawn = _drawnTilt;
  if (!drawn) return read();
  const landing = { beta: state.tiltBetaSmoothed, bounce: state.tiltLimitBounceSeconds, frame: _tiltActiveFrame };
  const show = (tilt) => {
    state.tiltBetaSmoothed = tilt.beta;
    state.tiltLimitBounceSeconds = tilt.bounce;
    _tiltActiveFrame = tilt.frame;
    _tiltProjectionCache = undefined;
  };
  show(drawn);
  try { return read(); } finally { show(landing); }
}

// Developer tuning (`?tilt=ease:0.25,rate:3.2,cap:70,beta:66,blend:14`, read once at boot into state.tiltTuning; see
// TILT_TUNING_LIMITS). Each getter is the shipped constant unless the switch named that value, so the default
// behaviour is exactly the constants'.
function tiltTuningFromSearch(search) {
  const tuning = {};
  const param = new URLSearchParams(search || "").get("tilt");
  if (!param) return tuning;
  for (const pair of param.split(",")) {
    const [key, raw] = pair.split(":");
    const limits = Object.prototype.hasOwnProperty.call(TILT_TUNING_LIMITS, key) ? TILT_TUNING_LIMITS[key] : null;
    if (!limits || raw == null || !/^-?\d+(\.\d+)?$/.test(raw.trim())) continue;
    tuning[key] = Math.min(limits[1], Math.max(limits[0], Number(raw)));
  }
  return tuning;
}

function tiltTuned(key, fallback) {
  const value = state.tiltTuning && state.tiltTuning[key];
  return Number.isFinite(value) ? value : fallback;
}

// The camera angle the gentle tilt reaches at its cap.
function tiltGentleRotateXMax() {
  return tiltTuned("cap", TILT_GENTLE_ROTATEX_MAX);
}

function tiltBetaMaxDeg() {
  return state.map3dEnabled ? TILT_BETA_MAX : tiltTuned("beta", TILT_GENTLE_BETA_MAX);
}

// The phone pitch (0-1 across the active range) mapped to a 0-1 share of the cap, as one S-curve.
// It eases in from flat (a quadratic with zero slope at the threshold, up to TILT_EASE_IN_END),
// runs linearly, then from TILT_LIMIT_EASE_START a cubic meets the linear part with the same
// slope and arrives at the cap with zero slope: the plane starts gently out of 2D and decelerates
// into its limit rather than being clamped flat at it. Continuous, 0 at 0, 1 at 1, monotonic.
function tiltEaseIntoLimit(t, easeIn = true) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const a = easeIn ? tiltTuned("ease", TILT_EASE_IN_END) : 0;
  const c = TILT_LIMIT_EASE_START;
  const k = 1 / (1 - a / 2); // normalises the curve to reach exactly 1 at t = 1
  if (a > 0 && t <= a) return k * t * t / (2 * a);
  if (t <= c) return k * (t - a / 2);
  const s = (t - c) / (1 - c);
  const eased = s + s * s - s * s * s; // slope 1 at s=0, slope 0 at s=1
  const atKnee = k * (c - a / 2);
  return atKnee + (1 - atKnee) * eased;
}

// The bounce after the phone reaches its limit: a damped sine that starts moving on past the cap,
// dips a touch back under it and settles. Zero when no bounce is running.
function tiltLimitBounceDeg() {
  const elapsed = state.tiltLimitBounceSeconds;
  if (elapsed == null) return 0;
  return TILT_LIMIT_BOUNCE_DEG
    * Math.exp(-TILT_LIMIT_BOUNCE_RATE * elapsed)
    * Math.sin(TILT_LIMIT_BOUNCE_OMEGA * elapsed);
}

// Called once per smoothing frame with beta before and after that frame's easing step. The
// bounce starts only when the smoothed pitch crosses the limit from below, and runs to its end
// even if the phone is lowered meanwhile, so the plane never jumps mid-bounce.
function tiltAdvanceLimitBounce(previousBeta, nextBeta, dt) {
  if (state.tiltLimitBounceSeconds != null) {
    state.tiltLimitBounceSeconds += dt;
    if (state.tiltLimitBounceSeconds >= TILT_LIMIT_BOUNCE_SECONDS) state.tiltLimitBounceSeconds = null;
  } else if (previousBeta < tiltBetaMaxDeg() && nextBeta >= tiltBetaMaxDeg()) {
    state.tiltLimitBounceSeconds = 0;
  }
}

// One step of the phone-pitch filter: a critically damped spring (the exact closed-form solution, so the
// result is the same at any frame rate) on the smoothed pitch, with the speed it is moving at kept in
// state.tiltBetaVelocity. The tilt therefore eases its speed in from rest and out into the target, not only its
// angle. It never carries past the target (a target that stops short ends the move there, with no speed left)
// and stays within 0-90 degrees, so the limit bounce (tiltAdvanceLimitBounce) is the only overshoot there is.
function tiltBetaSpringStep(position, velocity, target, dt, omega) {
  const e0 = position - target;
  // A critically damped spring overshoots when it is already moving towards the target faster than omega * gap
  // (a target that stops short of a moving pitch, or a reversal that lands just ahead of it). Rather than cutting
  // the speed to zero, stiffen the spring for this step to omega' = speed / gap: the same exact solution, with the
  // speed carried over (no cliff) and decaying so the position runs up to the target without crossing it.
  let w = omega;
  if (e0 !== 0 && velocity * e0 < 0 && Math.abs(velocity) > omega * Math.abs(e0)) w = Math.abs(velocity) / Math.abs(e0);
  const k = velocity + w * e0;
  const decay = Math.exp(-w * dt);
  let nextPosition = target + (e0 + k * dt) * decay;
  let nextVelocity = (velocity - w * k * dt) * decay;
  if (e0 * (nextPosition - target) < 0) { // only possible through rounding
    nextPosition = target;
    nextVelocity = 0;
  }
  if (nextPosition < 0 || nextPosition > 90) {
    nextPosition = nextPosition < 0 ? 0 : 90;
    nextVelocity = 0;
  }
  return { position: nextPosition, velocity: nextVelocity };
}

// The pitch the filter heads for: the phone's (state.tiltBetaTarget), or flat on a screen whose map is always flat (tiltFlatScreenActive, js/app.js).
function tiltBetaTargetNow() {
  // Covered flat frames do not get drawn during a route's 3D descent. Do not
  // spend the phone-tilt animation invisibly and then jump on its first frame.
  if (typeof placesMap3d === "object" && placesMap3d.routePitchHeld && placesMap3d.mode === "falling") return 0;
  return typeof tiltFlatScreenActive === "function" && tiltFlatScreenActive() ? 0 : state.tiltBetaTarget;
}

function tiltBetaSpringOmega() {
  return tiltTuned("rate", TILT_BETA_SMOOTHING_RATE) * TILT_BETA_SPRING_OMEGA_PER_RATE;
}

// Advances state.tiltBetaSmoothed one frame towards state.tiltBetaTarget and runs the limit bounce off it.
// Returns the pitch before the step.
function tiltAdvanceBeta(dt) {
  const previousBeta = state.tiltBetaSmoothed;
  const step = tiltBetaSpringStep(previousBeta, state.tiltBetaVelocity, tiltBetaTargetNow(), dt, tiltBetaSpringOmega());
  state.tiltBetaSmoothed = step.position;
  state.tiltBetaVelocity = step.velocity;
  tiltAdvanceLimitBounce(previousBeta, step.position, dt);
  return previousBeta;
}

// True while the pitch filter still has work: short of its target, or still moving. This one pair of bounds starts,
// continues and rests the loop (the compass loop, and draw() waking it), so nothing can restart a loop that has
// just rested.
function tiltBetaInMotion() {
  return Math.abs(tiltBetaTargetNow() - state.tiltBetaSmoothed) >= TILT_BETA_REST_GAP_DEG
    || Math.abs(state.tiltBetaVelocity) >= TILT_BETA_REST_SPEED_DEG;
}

// The loop has decided the pitch is at rest: close the (under 0.1 degree, so under about 0.15 degrees of rotateX)
// residual gap and drop the speed, so every restart check is false afterwards. Returns whether the pitch moved.
function tiltBetaRest() {
  const moved = state.tiltBetaSmoothed !== tiltBetaTargetNow();
  state.tiltBetaSmoothed = tiltBetaTargetNow();
  state.tiltBetaVelocity = 0;
  return moved;
}

// The pitch is where it is heading at once, for a map that is about to be uncovered with it (js/places-map.js).
function tiltBetaLand() {
  tiltBetaRest();
  _tiltProjectionCache = undefined;
}

// The 0-1 share of the tilt the nearby fit's zoom-in follows. It tracks the phone pitch without the
// ease-in out of flat that the camera angle has (but keeps the ease into the cap): the tilted fit is a
// little wider than the level frame at the same zoom, so the zoom-in has to start building as soon as the
// level frame is handed over or the map zooms out a touch just past the threshold before zooming in.
function tiltFitZoomFraction() {
  if (!tiltActive()) return 0;
  const betaMax = tiltBetaMaxDeg();
  const t = Math.min(1, (state.tiltBetaSmoothed - TILT_BETA_THRESHOLD) / (betaMax - TILT_BETA_THRESHOLD));
  return (state.map3dEnabled ? TILT_ROTATEX_MAX : tiltGentleRotateXMax()) * tiltEaseIntoLimit(t, false) / TILT_ROTATEX_MAX;
}

// How far a phone pitched at `beta` degrees is lifted, on the camera's curve: 0 flat (up to the threshold) to 1 at the angle
// the tilt reaches its cap. The 2D tilt goes by it, and so does the 3D Places map (js/places-map-sway.js).
function tiltLiftShare(beta) {
  return tiltEaseIntoLimit(Math.min(1, (beta - TILT_BETA_THRESHOLD) / (tiltBetaMaxDeg() - TILT_BETA_THRESHOLD)));
}

function tiltRotateXDeg() {
  if (!tiltActive()) return 0;
  return (state.map3dEnabled ? TILT_ROTATEX_MAX : tiltGentleRotateXMax()) * tiltLiftShare(state.tiltBetaSmoothed)
    + tiltLimitBounceDeg();
}

// True when the tilt angle the main canvas was last drawn at no longer matches the current
// one. The compass smoothing loop only repaints the main canvas when the viewport or the
// heading moved, so pitching the phone up or down without turning it used to redraw the
// overlay alone: pins, the radar cone and the "You" dot were re-projected at the new tilt
// over terrain still drawn at the old one. Overlay items far from the pivot sit near the
// horizon, where a fraction of a degree of rotateX moves them tens of pixels -- so the "You"
// marker slid up and down the screen while the map under it stood still, reading as a
// marker detached from the map rather than a camera moving. Callers use this to pick a full
// redraw over an overlay-only one, keeping both canvases on the same camera every frame.
function tiltRenderStale() {
  const rendered = Number.isFinite(state.renderedTiltRotateXDeg) ? state.renderedTiltRotateXDeg : 0;
  return Math.abs(tiltRotateXDeg() - rendered) > TILT_RENDER_STALE_DEG;
}

// Follow the rendered angle so gentle tilt only moves the anchor a little.
function tiltAnchorFraction() {
  return tiltRotateXDeg() / TILT_ROTATEX_MAX;
}

// The vertical anchor fraction the heading-up pivot sits at within the visible map
// rect, ramping from the flat anchor to the max-tilt anchor as tiltAnchorFraction()
// goes 0 -> 1. Shared by navigationFocusPoint/nearbyHeadingUpFocusY (where the pivot
// is actually placed on screen) and tiltAvailableAheadCssPx (which needs the same
// value to size the tilt perspective distance -- see tiltPerspectivePx()).
//
// For selected navigation only, this fixed ahead-favouring anchor is then mirrored
// around the screen's vertical centre (0.5) based on where the destination actually
// is (selectedNavigationTargetBearingOffsetRadians()) -- dead ahead leaves it
// untouched (matching the previous fixed-anchor behaviour exactly), dead behind
// flips it to `1 - anchor` (as much room below the user as the old anchor gave
// above), and a target to the side lands near the centre -- but only in proportion to
// how long the user-to-averaged-target-point vector is (the same vector the bearing is taken from; for a straight line to a destination that is half the distance to it): within a few metres the bearing is GPS noise, so the
// mirroring fades in linearly up to HEADING_UP_MIRROR_FULL_DISTANCE_METRES. The result is also floored at HEADING_UP_MIRRORED_ANCHOR_FLOOR (the flat anchor mirrored), so tilt never lifts the user toward the horizon (for the routed-line balanced position the floor is ramped in with the tilt rotation, normalised by the largest tilt offered, so it is exactly absent at the tilt threshold). Without this, a
// destination behind the user got squeezed into the small margin below a pivot
// fixed near the bottom of the screen, forcing a needlessly wide zoom-out instead of
// making use of the screen space that's actually available in the destination's own
// direction. Nearby mode has no single destination to adapt toward (items are
// scattered in every direction by design), so its anchor stays exactly as before.
// Pre-mirror ramped anchor: the plain ahead-favouring anchor before any bearing-based
// mirroring is applied (see headingUpAnchorFraction below). Always >= 0.5 by
// construction (HEADING_UP_ANCHOR_* constants). Factored out so tiltAvailableAheadCssPx
// can use it as a safety floor -- see that function's comment for why.
// useFinalBrowseState: true when the caller is computing the *destination* of a camera move
// it is about to hand to moveCamera (alignHeadingUpNavigationViewport's animate:true
// path) rather than this frame's instantaneous value. The progress blend below exists for
// per-frame tracking -- sampled once at the instant a browse-origin transition starts (when
// nearbyOriginTransitionEasedProgress() is still ~0), it reports almost exactly the *from*
// end, not the slide's actual destination. moveCamera then eased smoothly toward that
// wrong, stale target, and the next un-animated per-frame call (prepareCanvasForDraw, or a
// live compass tick once the tween's own selectionCameraTransitionActive() guard lifts)
// snapped straight to the real one the instant the tween finished -- the camera "zooms past
// the real framing and then snaps back to it" field report. Skipping the blend here means the
// tween itself eases to the correct destination, so there is nothing left to correct.
function tiltRampedAnchor(isSelected, useFinalBrowseState = false) {
  // The forward ramp exists to give the screen to what is ahead of *you* as the phone
  // tilts up: it pushes the pivot toward the bottom edge so the ground you are walking
  // into fills the view. Browsing a spot away from yourself has no "ahead" -- the pivot is
  // a place on the map being looked at, and its whole nearest area has to fit on screen
  // (see tiltHidesWhatIsBehind). Pinned at the untilted
  // centre for that case, so the ring gets equal room above and below the pivot and can be
  // framed at a useful size rather than squeezed into the sliver below a bottom anchor.
  const t = tiltAnchorFraction();
  if (isSelected) {
    return HEADING_UP_ANCHOR_SELECTED + (HEADING_UP_ANCHOR_SELECTED_TILT - HEADING_UP_ANCHOR_SELECTED) * t;
  }
  // Crossing between the two nearby pivots -- the forward ramp above and the centred browse
  // pivot -- is eased along with the origin slide, or entering (and leaving) a browsed spot
  // in 3D would jerk the whole view up or down the screen on a single frame. Hopping between
  // two browsed spots stays put: both ends are the centred pivot.
  // The anchor keeps its normal-pan value through a free pan (the cull below is what free pan turns off):
  // the camera distance is derived from it, and the horizon must not move when a drag begins.
  // The ahead view holds the dot low at every tilt, and eases there and back on its own clock (js/nearby-ahead.js).
  const to = state.aheadView ? aheadAnchorFraction() : nearbyPivotAnchorFraction(!tiltCullsBehindByAnchor());
  if (useFinalBrowseState) return to;
  if (state.aheadTransition) {
    const from = state.aheadTransition.fromAnchor;
    return from + (to - from) * aheadTransitionProgress();
  }
  const progress = nearbyOriginTransitionEasedProgress();
  if (progress == null) return to;
  const slide = state.nearbyOriginTransition;
  const from = slide.fromPivot != null ? slide.fromPivot : nearbyPivotAnchorFraction(slide.fromBrowsing);
  return from + (to - from) * progress;
}

// Space (CSS px) available on the *larger* side of the tilt pivot within the
// currently visible map area -- normally the "ahead" band the tilted ground plane
// has to fill before its horizon, but see the note on the mirrored-anchor case
// below. Feeds tiltPerspectivePx() so the perspective camera distance scales with
// the actual screen instead of leaving a fixed-size "sky" gap that grows on taller
// viewports (see tiltPerspectivePx() for why that matters).
//
// Deliberately uses max(anchor, 1 - anchor), not the raw anchor: for selected
// navigation, headingUpAnchorFraction() mirrors the anchor toward the top of the
// screen when the destination is behind the user, so most of the *reach* that needs
// covering is now on the far side of the pivot from where this "ahead" name
// originally meant. Feeding the raw (now small) mirrored anchor in here would shrink
// tiltPerspectivePx() right along with it -- reintroducing, via bearing this time
// instead of tilt angle, the exact singularity-margin regression documented above
// (P collapses, so a destination/pins now rendered on the far, larger side of the
// pivot blow up or disappear near the perspective-divide singularity). Using
// whichever side is actually larger keeps the camera distance sized for the bigger
// reach regardless of which side of the pivot that is, so mirroring the on-screen
// anchor position never on its own shrinks the safety margin. In the normal
// (dead-ahead or nearby) case the anchor is already >= 0.5, so this is a no-op.
// useFinalBrowseState: see cameraOriginPoint's comment. headingUpFitTiltCamera (the one
// animate:true-fit caller, via maxScaleForHeadingUpPoints) passes it through so the camera
// distance the fit solves against already matches the browse-origin slide's destination; the
// renderer's own tiltProjection() call leaves it at the default, live-tracking value, since
// what it draws each frame has to match that frame's own (still-blending) anchor, not where
// the anchor will eventually land.
function tiltAvailableAheadCssPx(useFinalBrowseState = false, targetBasis = false) {
  // The selected and Nearby bases are blended by the eased weight (selectedBasisWeight), so the camera distance never steps.
  const weight = selectedBasisWeight(useFinalBrowseState || targetBasis);
  if (weight > 0 && weight < 1) {
    const selected = tiltAvailableAheadCssPxFor(true, useFinalBrowseState);
    const unselected = tiltAvailableAheadCssPxFor(false, useFinalBrowseState);
    return unselected + (selected - unselected) * weight;
  }
  return tiltAvailableAheadCssPxFor(weight >= 1, useFinalBrowseState);
}

function tiltAvailableAheadCssPxFor(isSelected, useFinalBrowseState) {
  const focusRect = bestVisibleCanvasRect();
  const anchor = headingUpAnchorFraction(isSelected, useFinalBrowseState);
  // max(anchor, 1 - anchor) alone still dips as low as 0.5 for a destination
  // directly to a side (offset ~= +-pi/2, where headingUpAnchorFraction's
  // cos(offset) mirroring passes through the screen's exact 50% centre) -- lower
  // than the historically-safe floor (tiltRampedAnchor(), always >= 0.5 by
  // construction, e.g. 0.62-0.88 for selected navigation) that this calculation
  // always used before bearing-based mirroring existed. That dip shrank the camera
  // distance (and so the singularity-margin safety net) for any destination whose
  // bearing passes near perpendicular to the current heading -- an ordinary,
  // frequent case during real walking navigation, not just the dead-behind extreme
  // already covered by max(anchor, 1 - anchor). Including tiltRampedAnchor() as a
  // third floor restores that pre-mirroring safety margin across the whole bearing
  // range: at the dead-ahead/dead-behind extremes max(anchor, 1-anchor) already
  // equals tiltRampedAnchor() exactly (so this is a no-op there), and it now also
  // holds at every bearing in between.
  const reach = Math.max(anchor, 1 - anchor, tiltRampedAnchor(isSelected, useFinalBrowseState));
  return Math.max(1, (focusRect.height * reach) / pixelRatio());
}

// TILT_PERSPECTIVE_PX used to be a fixed CSS-px camera distance. A rotateX-tilted
// ground plane's horizon sits at (perspective / tan(rotateX)) CSS px above the
// pivot -- a fixed distance, independent of screen size -- so a flat constant left
// the "sky" gap above the horizon covering a bigger or smaller fraction of the
// screen depending on device height, rather than a consistent fraction of it (a
// taller visible map area got proportionally *more* empty sky, not less). This
// derives the camera distance from the space actually available above the pivot
// instead, so the horizon lands at roughly the same fraction of the visible map
// (TILT_HORIZON_GROUND_RATIO) on any device -- calibrated at TILT_ROTATEX_MAX, not
// at whatever the *current* tilt angle happens to be. That distinction matters: an
// earlier version scaled the camera distance by tan(the live tiltRotateXDeg()), which
// shrinks sharply at low/mid tilt angles -- collapsing the safe "behind the user"
// distance before the perspective-divide singularity (scale = P/(P-dz), where dz
// grows with distance behind the pivot) from ~900-1500 CSS px down to as little as
// ~450 CSS px at an ordinary mid-range tilt. That regression made pins, the radar,
// and road/path lines behind the user intermittently disappear or fly off to wild
// coordinates during everyday (non-max) tilt -- see [[nearby-view-zoom]] project
// memory / the 2026-09-03 tilt-perspective incident. Using the fixed reference angle
// instead keeps that safety margin roughly constant (and no smaller than before)
// across the whole active-tilt range, while still fixing the original device-height
// bug at max tilt, where the ground-fraction target actually applies exactly.
// Used identically by the CSS canvas transform
// (updateHeadingUpCanvasRotationTransform) and by the overlay's manual perspective
// projection (worldToScreenForOverlayTilted, projectCanvasPoint) -- all three must
// agree or pins drift away from the tilted terrain beneath them.
function tiltPerspectivePx(useFinalBrowseState = false, targetBasis = false) {
  if (tiltRotateXDeg() <= 0) return TILT_PERSPECTIVE_MIN_PX;
  const desired = tiltAvailableAheadCssPx(useFinalBrowseState, targetBasis) * TILT_HORIZON_GROUND_RATIO * TILT_HORIZON_REFERENCE_TAN;
  return clamp(desired, TILT_PERSPECTIVE_MIN_PX, TILT_PERSPECTIVE_MAX_PX);
}

// In full 3D (tilt active), map/landmark/cow/path pins and road/path lines behind the
// user's heading are not drawn at all — full 3D is a "look ahead" view, and anything
// behind is meant to be revealed by physically turning around rather than staying
// visible in a squashed/ballooned state at the bottom of the tilted view. Returns false
// (nothing hidden) whenever tilt is not active, so this only changes rendering in 3D mode.
// Whether 3D should hide what is behind the camera at all. The cull models a first-person
// view: you are standing at the pivot facing forward, and content behind you is revealed by
// physically turning around rather than by keeping a squashed copy of it on screen. Browsing
// a spot away from yourself is not first-person -- the pivot is a place on the map being
// looked at, and its whole nearest area is deliberately framed on screen (see
// maxNearbyHeadingUpScale) -- so culling half of it would leave the framed circle empty of
// roads, paths and full-size pins. Shared by the cull, the pin collapse and the camera fit
// so the three cannot disagree about which half of the view exists.
function tiltCullsBehindByAnchor() {
  return Boolean(state.map3dEnabled) && !state.nearbyAnchor;
}

// A free-panned map is not first-person: the perspective pivot is a fixed point on screen rather than
// the user, so nothing is "behind the user" and the ground behind them must stay visible while panning.
function tiltHidesWhatIsBehind() {
  return !state.freePan && tiltCullsBehindByAnchor();
}

// How much the cull of the ground behind the user is applied, 0 (everything shown, as on a free-panned map)
// to 1 (the first-person cull). It eases between the two over TILT_CULL_EASE_MS instead of flipping with
// state.freePan, so the labels behind the user fade in as a pan begins and out as the recentre lands rather
// than popping. Frame time counts at most ~30fps per step. The cull only scales the opacity of the labels
// behind the user, nothing moves, so reduced motion keeps a shorter linear fade (TILT_CULL_EASE_REDUCED_MS)
// rather than a one-frame pop; the spatial changes of a pan ending (pivot release, horizon) stay instant.
const TILT_CULL_EASE_MS = 250;
const TILT_CULL_EASE_REDUCED_MS = 150;
let _tiltCullStrength = null;
let _tiltCullAt = null;
function tiltBehindCullStrength() {
  const target = tiltHidesWhatIsBehind() ? 1 : 0;
  const now = performance.now();
  if (_tiltCullStrength == null) {
    _tiltCullStrength = target;
  } else if (_tiltCullStrength !== target) {
    const step = Math.min(Math.max(now - (_tiltCullAt == null ? now : _tiltCullAt), 0), 34) / (prefersReducedMotion() ? TILT_CULL_EASE_REDUCED_MS : TILT_CULL_EASE_MS);
    _tiltCullStrength = target > _tiltCullStrength ? Math.min(target, _tiltCullStrength + step) : Math.max(target, _tiltCullStrength - step);
    requestDraw();
  }
  _tiltCullAt = now;
  return _tiltCullStrength;
}

// The opacity a label behind the user is drawn at: 1 ahead, and 1 - the cull's strength behind.
function behindTiltAlpha(worldPoint) {
  if (!tiltActive() || !state.userLocation || !worldPoint) return 1;
  const strength = tiltBehindCullStrength();
  if (strength <= 0 || tiltRotatedHeadingOffset(worldPoint) <= 0) return 1;
  return 1 - strength;
}

function isBehindTiltHeading(worldPoint) {
  if (!tiltActive() || !state.userLocation || !worldPoint) return false;
  if (!tiltHidesWhatIsBehind()) return false;
  return tiltRotatedHeadingOffset(worldPoint) > 0;
}

// Signed distance (world units) of a point from the ahead/behind boundary used by
// isBehindTiltHeading: negative is ahead, positive is behind, zero is the boundary itself.
function tiltRotatedHeadingOffset(worldPoint) {
  // While the map eases into heading-up the pins are drawn at the eased heading, so the ahead/behind
  // cull follows that drawn heading rather than the live one the map has not yet turned to.
  const easing = state.headingUpEntryAnim != null && Number.isFinite(state.renderedNavigationHeading);
  const rotation = easing ? -normalizeDegrees(state.renderedNavigationHeading) : currentNavigationMapRotationDegrees();
  const radians = toRadians(rotation);
  // Measured from the camera pivot, not the GPS fix: "behind" here means behind the point
  // the perspective divide is solved around (cameraOriginPoint), which is what actually
  // determines whether the projection compresses a point toward the horizon or blows it up.
  const origin = cameraOriginPoint() || state.userLocation.point;
  const dx = worldPoint.x - origin.x;
  const dy = worldPoint.y - origin.y;
  return dx * Math.sin(radians) + dy * Math.cos(radians);
}

// Continuous companion to isBehindTiltHeading for pins: rather than a hard cutoff, this
// shrinks smoothly toward TILT_PIN_COLLAPSE_MIN_SCALE across a band straddling the same
// boundary, so turning the heading reads as pins growing/shrinking from their own point
// instead of popping in and out. The band is sized in screen px via viewport.scale so it
// covers a consistent visual width regardless of zoom level.
//
// Gated on headingUpRendered() (the live heading, or the map still easing back to north-up) rather than
// tiltActive(), and blended in by tiltInfluence()
// (0 at TILT_BETA_THRESHOLD, 1 at TILT_BETA_MAX, along the same eased pitch curve (tiltEaseIntoLimit) as the camera
// angle, normalised by TILT_BETA_MAX rather than by a tuned or gentle limit, so `?tilt=beta` does not retune it;
// full 3D only: it returns 0 unless map3dEnabled, so it is inert in the shipped gentle tilt) rather than switched on at the tiltActive()
// threshold itself: this keeps pins close to full size as tilt begins and only collapses
// them toward minimum size near max tilt, instead of hitting minimum collapse the instant
// tilt engages and sitting there for nearly the whole active-tilt range. Because the ramp's
// lower bound is exactly TILT_BETA_THRESHOLD (where tiltActive() itself flips), influence
// is already 0 right as tilt deactivates, so leaving 3D still eases smoothly with no jump.
// The collapse's relax factor while the heading exit eases, remembered so a heading that returns mid-ease can
// blend back up from where the exit left it (TILT_INFLUENCE_RETURN_MS) instead of stepping to full strength.
const TILT_INFLUENCE_RETURN_MS = 400;
let _tiltExitFactor = null;
let _tiltReturnBlend = null;

function tiltInfluence() {
  if (!state.map3dEnabled || !headingUpRendered()) {
    _tiltExitFactor = null;
    _tiltReturnBlend = null;
    return 0;
  }
  // The same eased pitch curve the camera angle follows (tiltEaseIntoLimit), so pins do not start shrinking
  // while the view is still almost level; 0 at the threshold and 1 at the cap, as the linear ramp was.
  const ramp = tiltEaseIntoLimit(clamp((state.tiltBetaSmoothed - TILT_BETA_THRESHOLD) / (TILT_BETA_MAX - TILT_BETA_THRESHOLD), 0, 1));
  const now = performance.now();
  // While the map eases back to north-up after the heading was lost, the collapse relaxes in step with that
  // ease (1 - e) instead of switching off in the single frame the ease lands, which would pop every pin behind
  // the user to full size while the phone is still raised.
  if (headingUpEasingOut()) {
    const anim = state.headingUpEntryAnim;
    const progress = clamp((now - anim.startTime) / anim.duration, 0, 1);
    _tiltExitFactor = 1 - headingUpEntryEase(progress);
    _tiltReturnBlend = null;
    return ramp * _tiltExitFactor;
  }
  // The heading came back mid-ease: carry on from the factor the exit had reached up to full strength.
  if (_tiltExitFactor != null) {
    if (_tiltExitFactor < 1) _tiltReturnBlend = { from: _tiltExitFactor, startTime: now };
    _tiltExitFactor = null;
  }
  if (_tiltReturnBlend) {
    const t = clamp((now - _tiltReturnBlend.startTime) / TILT_INFLUENCE_RETURN_MS, 0, 1);
    const factor = _tiltReturnBlend.from + (1 - _tiltReturnBlend.from) * headingUpEntryEase(t);
    if (t >= 1) _tiltReturnBlend = null;
    return ramp * factor;
  }
  return ramp;
}

function tiltPinScale(worldPoint) {
  const influence = tiltInfluence();
  if (influence <= 0 || !state.userLocation || !worldPoint) return 1;
  if (!tiltHidesWhatIsBehind()) return 1;
  const bandWorld = TILT_PIN_COLLAPSE_BAND_PX / state.viewport.scale;
  const raw = clamp(0.5 - tiltRotatedHeadingOffset(worldPoint) / bandWorld, 0, 1);
  const eased = raw * raw * (3 - 2 * raw);
  const collapsedScale = TILT_PIN_COLLAPSE_MIN_SCALE + (1 - TILT_PIN_COLLAPSE_MIN_SCALE) * eased;
  return influence >= 1 ? collapsedScale : 1 + (collapsedScale - 1) * influence;
}

// ------------------------------------------------------------------------------
// Tilt projection
//
// The ground plane is rotated by tiltRotateXDeg() about a horizontal axis through the
// user's position (the pivot) and viewed from tiltPerspectivePx() away. For a point
// dy CSS px from the pivot down the screen's vertical axis:
//
//   z     = dy * sin(T)     (+z is towards the camera)
//   scale = P / (P - z)
//
// Ahead of the pivot (dy < 0) z is negative, so scale falls smoothly towards 0 and the
// projected y converges on a *finite* horizon at -P/tan(T). That finite limit is the
// whole reason this is done in JS rather than as a CSS perspective()/rotateX() on the
// finished bitmap: a rotated bitmap runs out of pixels somewhere short of the horizon,
// leaving a band at the top of the screen with no map in it that grows with tilt angle
// and cannot be closed by any amount of overscan. Projecting per point instead lets the
// ground be drawn all the way to the horizon.
//
// Behind the pivot (dy > 0) z grows towards P, where the perspective divide is singular and
// past which points sit behind the camera (scale flips negative and coordinates mirror to
// nonsense). Rather than clamp at a near plane -- which stacked every far-behind point onto
// one row and flung it ~50x sideways -- tiltDepthScale eases the depth onto a ceiling so the
// magnification stays bounded (TILT_BEHIND_MAX_SCALE) and order down the screen is kept.
function tiltProjectOffsets(dxCss, dyCss, tiltDeg, perspectivePx) {
  const rad = toRadians(tiltDeg);
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const scale = tiltDepthScale(dyCss, sin, perspectivePx);
  return { dx: dxCss * scale, dy: dyCss * cos * scale, scale };
}

// The perspective scale for a point dyCss px from the pivot (positive is behind it). Ahead of
// the pivot and up to a modest distance behind it this is exactly P / (P - dy * sin). Further
// behind, the camera depth z = dy * sin is eased onto a ceiling (TILT_BEHIND_MAX_SCALE) with a
// tanh shoulder that joins the true curve smoothly, so the scale rises monotonically and never
// exceeds the ceiling. One rule for every caller: things behind the camera keep their order down
// the screen and a bounded sideways spread, instead of being clamped onto one near-plane row
// and magnified ~50x sideways (which flung them to the screen edges).
function tiltDepthScale(dyCss, sin, perspectivePx) {
  const z = dyCss * sin;
  if (!(z > 0)) return perspectivePx / (perspectivePx - z);
  const zMax = perspectivePx * (1 - 1 / TILT_BEHIND_MAX_SCALE);
  const zKnee = zMax * TILT_BEHIND_KNEE_RATIO;
  const eased = z <= zKnee ? z : zKnee + (zMax - zKnee) * Math.tanh((z - zKnee) / (zMax - zKnee));
  return perspectivePx / (perspectivePx - eased);
}

// Inverse of the forward projection's vertical axis: the flat dy (CSS px) whose projected row is
// yRel (CSS px from the pivot). Closed form ahead of the pivot; behind it the eased scale has no
// closed form, so it bisects on the monotone forward map (scale >= 1 there, so dy <= yRel / cos).
function tiltUnprojectDy(yRel, sin, cos, perspectivePx) {
  if (yRel <= 0) return yRel * perspectivePx / (cos * perspectivePx + yRel * sin);
  let lo = 0;
  let hi = yRel / cos;
  for (let i = 0; i < 48; i += 1) {
    const mid = (lo + hi) / 2;
    const row = mid * cos * tiltDepthScale(mid, sin, perspectivePx);
    if (row < yRel) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Where the perspective pivot sits on screen (canvas px). Normally it is the camera origin's own screen
// point, so it travels with the map. A real camera's vanishing point does not: while the map is free
// panned the pivot is held at the screen point it had when the drag began (state.freePanPivot), so the
// horizon and the perspective scale stay put while the ground slides beneath them. When free pan ends
// the held pivot eases onto the camera origin's screen point (state.freePanPivotRelease) so the
// projection never steps; the origin's point is the moving target, which keeps it continuous.
// A walk's camera is held on the walk, not on the reader, who may be far off the map: its lean pivots on the middle of the
// visible map. Going onto or off that pivot eases there as a free pan's release does.
let _pivotWasFixed = false;
let _pivotDrawn = null;
function tiltFixedPivot(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

// Whether the lean is drawn about a walk's fixed pivot, or easing off it: a camera move then cannot take the reader for the
// point the perspective leaves where it is.
function tiltPivotOffReader() {
  return tiltActive() && (_pivotWasFixed || Boolean(state.freePanPivotRelease && state.freePanPivotRelease.offReader));
}

// The lean's geometry about that pivot, for fitting a view (tiltFitFlatPoints).
function tiltFixedLean(rect) {
  const rad = toRadians(tiltRotateXDeg());
  return { sin: Math.sin(rad), cos: Math.cos(rad), perspectivePx: tiltPerspectivePx(), dpr: pixelRatio(), pivot: tiltFixedPivot(rect) };
}

// The zoom and pan (canvas px: drawn flat at point * scale + t, then leaned) that show all of `points` (world) as large as they
// go in `room`, centred in it.
function tiltFitFlatPoints(points, room, lean) {
  const { sin, cos, perspectivePx, dpr, pivot } = lean;
  const draw = (scale, tx, ty) => {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const point of points) {
      const dy = (point.y * scale + ty - pivot.y) / dpr;
      const s = tiltDepthScale(dy, sin, perspectivePx);
      const x = pivot.x + (point.x * scale + tx - pivot.x) * s;
      const y = pivot.y + dy * cos * s * dpr;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { left, right, top, bottom };
  };
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
  // Both centres rise with the pan, so halving finds them. Depth first: it sets each point's width.
  const solve = (centre, offCentre) => {
    let low = centre - 1e6, high = centre + 1e6;
    for (let i = 0; i < 40; i += 1) {
      const mid = (low + high) / 2;
      if (offCentre(mid) > 0) high = mid; else low = mid;
    }
    return (low + high) / 2;
  };
  const centred = (scale) => {
    const ty = solve(pivot.y - midY * scale, (value) => { const box = draw(scale, 0, value); return box.top + box.bottom - 2 * room.y - room.height; });
    const tx = solve(pivot.x - midX * scale, (value) => { const box = draw(scale, value, ty); return box.left + box.right - 2 * room.x - room.width; });
    const box = draw(scale, tx, ty);
    return { scale, tx, ty, fits: box.right - box.left <= room.width && box.bottom - box.top <= room.height };
  };
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1e-4);
  let small = Math.log(Math.min(room.width, room.height) / span / 100);
  let large = Math.log((Math.max(room.width, room.height) / span) * 100);
  for (let i = 0; i < 30; i += 1) {
    const mid = (small + large) / 2;
    if (centred(Math.exp(mid)).fits) small = mid; else large = mid;
  }
  const { scale, tx, ty } = centred(Math.exp(small));
  return { scale, tx, ty };
}

function tiltPivotScreenPoint(worldPivot) {
  const fixed = cameraHeldOffReader();
  if (fixed !== _pivotWasFixed) {
    _pivotWasFixed = fixed;
    if (_pivotDrawn && !prefersReducedMotion()) state.freePanPivotRelease = { from: _pivotDrawn, startedAt: performance.now(), durationMs: DEFAULT_VIEWPORT_ANIMATION_MS, offReader: true };
  }
  _pivotDrawn = tiltPivotTarget(fixed ? tiltFixedPivot(bestVisibleCanvasRect()) : worldPivot);
  return _pivotDrawn;
}

function tiltPivotTarget(worldPivot) {
  if (state.freePan) {
    if (!state.freePanPivot) state.freePanPivot = { x: worldPivot.x, y: worldPivot.y };
    return state.freePanPivot;
  }
  const release = state.freePanPivotRelease;
  if (!release) return worldPivot;
  // Progress counts frames' time, a slow frame at most ~30fps long: a starved page (or a long task) must not
  // carry the pivot, and with it the horizon, most of the way across in one rendered frame.
  const now = performance.now();
  // A release whose ease was never drawn (3D was off, the page hidden) is not carried to a later time.
  if (now - release.startedAt > release.durationMs * 4 + 1000) {
    state.freePanPivotRelease = null;
    return worldPivot;
  }
  release.elapsed = (release.elapsed || 0) + Math.min(Math.max(now - (release.lastAt == null ? release.startedAt : release.lastAt), 0), 34);
  release.lastAt = now;
  const progress = clamp(release.elapsed / release.durationMs, 0, 1);
  if (!(progress < 1)) {
    state.freePanPivotRelease = null;
    return worldPivot;
  }
  const eased = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;
  requestDraw();
  return {
    x: release.from.x + (worldPivot.x - release.from.x) * eased,
    y: release.from.y + (worldPivot.y - release.from.y) * eased,
  };
}

// Per-frame snapshot of everything the tilt projection needs. This must be cached:
// tiltPerspectivePx() reaches bestVisibleCanvasRect() and the navigation target points,
// and pixelRatio() reads a DOM dataset attribute — all far too expensive to repeat for
// every one of the hundreds of thousands of points a single draw projects. Invalidated
// wherever _overlapRectCache is (declaration above).
function tiltProjection() {
  // The projection is per frame, but a wheel step or a drag can move the viewport (and with it the camera
  // origin's screen point) before the next frame: a cache built for another viewport is not reused.
  const vp = state.viewport;
  if (_tiltProjectionCache !== undefined
    && (_tiltProjectionCache === null
      || (_tiltProjectionCache.vpScale === vp.scale && _tiltProjectionCache.vpTx === vp.tx && _tiltProjectionCache.vpTy === vp.ty))) {
    return _tiltProjectionCache;
  }
  const tiltDeg = tiltRotateXDeg();
  if (tiltDeg <= 0 || !state.userLocation) {
    // Nothing draws the pivot while flat, so a release left over from a pan must not wait for 3D to return.
    state.freePanPivotRelease = null;
    _tiltProjectionCache = null;
    return _tiltProjectionCache;
  }
  const rad = toRadians(tiltDeg);
  const sin = Math.sin(rad);
  const perspectivePx = tiltPerspectivePx();
  const originWorld = cameraOriginPoint();
  if (!originWorld) {
    _tiltProjectionCache = null;
    return _tiltProjectionCache;
  }
  const origin = tiltPivotScreenPoint(rawWorldToScreen(originWorld));
  _tiltProjectionCache = {
    sin,
    cos: Math.cos(rad),
    perspectivePx,
    originX: origin.x,
    originY: origin.y,
    dpr: pixelRatio(),
    vpScale: vp.scale,
    vpTx: vp.tx,
    vpTy: vp.ty,
  };
  return _tiltProjectionCache;
}

// Projects an already-flat (raw + heading-rotated) canvas-pixel position through the
// active tilt. Shared by the main canvas (worldToScreen), the flat overlay
// (worldToScreenForOverlayTilted) and raw canvas positions (projectCanvasPoint) so all
// three agree by construction rather than by three copies of the same arithmetic.
function tiltProjectScreenPoint(flat) {
  const cam = tiltProjection();
  if (!cam) return { x: flat.x, y: flat.y, scale: 1 };
  const dxCss = (flat.x - cam.originX) / cam.dpr;
  const dyCss = (flat.y - cam.originY) / cam.dpr;
  const scale = tiltDepthScale(dyCss, cam.sin, cam.perspectivePx);
  return {
    x: cam.originX + dxCss * scale * cam.dpr,
    y: cam.originY + dyCss * cam.cos * scale * cam.dpr,
    scale,
  };
}

// Canvas-pixel y of the horizon: the row the ground plane converges on infinitely far
// ahead. Returns null when not tilted (a flat map has no horizon on screen).
function tiltHorizonCanvasY() {
  const cam = tiltProjection();
  if (!cam) return null;
  return cam.originY - (cam.perspectivePx * (cam.cos / cam.sin)) * cam.dpr;
}

// How far ahead of the pivot (CSS px, flat/untilted) is still worth drawing: past this
// the perspective scale has fallen below TILT_FAR_FADE_RATIO, where the distance fade
// has already erased the ground completely. Bounds the geometry the draw loop walks so
// "draw to the horizon" doesn't mean "walk every road in the dataset".
function tiltFarClipCssPx() {
  const cam = tiltProjection();
  if (!cam || cam.sin <= 0) return Infinity;
  return (cam.perspectivePx * (1 / TILT_FAR_FADE_RATIO - 1)) / cam.sin;
}
