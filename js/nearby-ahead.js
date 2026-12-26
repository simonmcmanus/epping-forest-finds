// Epping Forest Finds — The ahead view: which finds the Nearby map shows while the phone's compass is live and the phone is
// held up, and the state of that choice. The map sits as close as it can while showing up to five finds in front of the reader, with the blue dot
// low on the visible map. js/app.js turns the choice into a camera (alignHeadingUpNavigationViewport) and js/renderer.js
// draws its pins (buildNearbyIconLookup).
//
// chooseAheadFinds and what it calls are pure; the rest reads the app's state. A classic script loaded before js/app.js.

const AHEAD_MAX_FINDS = 5;
// Held up, the map comes to the front; held flat, it is the ordinary Nearby view. Two pitches (the phone's own, in degrees
// from flat) so a phone held near the line does not flip between them.
const AHEAD_ENTER_PITCH_DEG = 25; // above this the view is entered
const AHEAD_LEAVE_PITCH_DEG = 15; // below this it is left
// The first few finds are always kept; one after them is left out when reaching it would need the map this many
// times wider than the ones before it do (a straggler).
const AHEAD_ALWAYS_KEPT = 3;
const AHEAD_STRAGGLER_RATIO = 2.5;
// Nothing ahead inside the walking radius: the nearest find beyond it, and any that need barely more room.
const AHEAD_BEYOND_RATIO = 1.25;
const AHEAD_SECTOR_DEG = 75; // either side of where the phone points
// A find this close has no bearing worth trusting (GPS noise is as big as the distance), so it counts as ahead.
const AHEAD_CLOSE_METRES = 12;
const AHEAD_MIN_METRES = 40; // the least ground shown ahead of the dot
// Hysteresis for a find already on the map: how much further round or away it may be before it goes, and how much
// nearer a newcomer must be to take its place.
const AHEAD_HELD_SECTOR_DEG = 8;
const AHEAD_HELD_CLOSE_METRES = 4;
const AHEAD_HELD_RATIO = 1.15;
// A close find behind the reader: the ground it must have to spare above the bottom of the map to be chosen, and to stay.
// Choosing again before that is walked away (aheadChoiceStale) keeps its pointer on the map.
const AHEAD_BEHIND_ROOM_METRES = 1;
const AHEAD_HELD_BEHIND_ROOM_METRES = 0.5;
// What is left off the map and still worth a mention (asideWorthSaying), here and in the pill beside the dot (js/ahead-hint.js).
const ASIDE_NEAR_METRES = 20; // only something this close and out of view is said
const ASIDE_SHOWN_RATIO = 1.1; // a pill already up stays until its find is this much past ASIDE_NEAR_METRES
// When to choose again. Between two choices the finds and the scale are held.
const AHEAD_TURN_DEG = 10;
const AHEAD_MOVE_METRES = 4;
const AHEAD_TILT_STEP_DEG = 4;
const AHEAD_TILT_LIFT_DEG = 10; // the phone this far from the drawn pitch is being raised or lowered, not bobbing with each step
const AHEAD_RECT_STEP_PX = 4;
const AHEAD_TURN_MIN_MS = 120; // a phone still turning is answered at most this often

// How much of the straight-ahead reach a bearing off the axis has: |rx| <= -ry * tan(sector). Both sectors are under 90 degrees.
const AHEAD_SECTOR_TAN = Math.tan(AHEAD_SECTOR_DEG * Math.PI / 180);
const AHEAD_HELD_SECTOR_TAN = Math.tan((AHEAD_SECTOR_DEG + AHEAD_HELD_SECTOR_DEG) * Math.PI / 180);

// The finds to show, tightest first.
//   points: [{ item, x, y, ... }] in world units (x east, y south). With nothing ahead in the walking radius this is every
//           match in the forest, so the loop makes nothing and does no trigonometry for a point it passes over.
//   view:   { from: { x, y } the reader (default 0,0), rotationDeg: map rotation (minus the heading), metresPerUnit,
//             fit(rx, ry): the largest map scale at which a rotated offset (ry negative is ahead) is still on screen,
//             belowUnits: how far behind the reader the map still shows at its tightest,
//             held: Set of points' `item`s on the map now, keep, straggler, minScale }
// Returns { finds, scale, elsewhere, roomMetres }: scale is what the finds need (never tighter than AHEAD_MIN_METRES of ground
// ahead), null with none; elsewhere is what to say is off the map: the nearest point that is not ahead, whatever was chosen. Only
// when that one is too far off to be worth saying (asideWorthSaying), or there is none, can it be one that is ahead and lost
// its place to five others though nearer than the farthest of them (it stands too far to the side);
// roomMetres is how far the reader can move before a close find behind them reaches the bottom of the map.
function chooseAheadFinds(points, view) {
  const radians = view.rotationDeg * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const from = view.from || { x: 0, y: 0 };
  const held = view.held || new Set();
  const keep = view.keep || AHEAD_ALWAYS_KEPT;
  const straggler = view.straggler || AHEAD_STRAGGLER_RATIO;
  const tightest = view.fit(0, -AHEAD_MIN_METRES / view.metresPerUnit);
  const best = []; // at most AHEAD_MAX_FINDS, best first
  const nearestAhead = []; // the nearest finds ahead, one more than can be chosen, so at least one of them is not
  let elsewhere = null;
  let elsewhereMetres = Infinity;
  const reach = aheadReach(view.fit) * view.metresPerUnit * AHEAD_HELD_RATIO;
  let enoughMetres = Infinity; // farther than this, no find ahead can take a place
  for (const point of points) {
    const dx = point.x - from.x;
    const dy = point.y - from.y;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    const metres = Math.sqrt(rx * rx + ry * ry) * view.metresPerUnit;
    if (!Number.isFinite(metres)) continue;
    const side = Math.abs(rx);
    let inSector = side <= -ry * AHEAD_SECTOR_TAN;
    const nearby = metres <= AHEAD_CLOSE_METRES + AHEAD_HELD_CLOSE_METRES;
    const isHeld = held.size > 0 && (nearby || side <= -ry * AHEAD_HELD_SECTOR_TAN) && held.has(point.item);
    if (isHeld && !inSector) inSector = side <= -ry * AHEAD_HELD_SECTOR_TAN;
    // A close find behind the reader only counts while the map shows the ground it stands on, with a little to spare.
    const room = (view.belowUnits - ry) * view.metresPerUnit;
    const close = nearby && metres <= AHEAD_CLOSE_METRES + (isHeld ? AHEAD_HELD_CLOSE_METRES : 0)
      && (ry <= 0 || room >= (isHeld ? AHEAD_HELD_BEHIND_ROOM_METRES : AHEAD_BEHIND_ROOM_METRES));
    if (!inSector && !close) {
      if (metres < elsewhereMetres) {
        elsewhere = point;
        elsewhereMetres = metres;
      }
      continue;
    }
    if (metres > enoughMetres && !isHeld) continue;
    const scale = inSector ? view.fit(rx, ry) : view.fit(0, -metres / view.metresPerUnit);
    if (!(scale > 0) || (view.minScale > 0 && scale < view.minScale)) continue;
    if (nearestAhead.length <= AHEAD_MAX_FINDS || metres < nearestAhead[AHEAD_MAX_FINDS].metres) keepNearest(nearestAhead, point, metres);
    const rank = scale * (isHeld ? AHEAD_HELD_RATIO : 1);
    if (best.length === AHEAD_MAX_FINDS && rank <= best[best.length - 1].rank) continue;
    const twin = best.findIndex((find) => find.point.item === point.item);
    if (twin >= 0) {
      if (best[twin].rank >= rank) continue;
      best.splice(twin, 1);
    }
    let at = best.length;
    while (at > 0 && best[at - 1].rank < rank) at -= 1;
    best.splice(at, 0, { point, metres, rank, scale: Math.min(scale, tightest), isHeld, room: ry > 0 ? room : Infinity });
    if (best.length > AHEAD_MAX_FINDS) best.pop();
    if (best.length === AHEAD_MAX_FINDS) enoughMetres = reach / best[AHEAD_MAX_FINDS - 1].rank;
  }
  const finds = [];
  let scale = null;
  let roomMetres = Infinity;
  let farthest = 0;
  for (const find of best) {
    const limit = straggler * (find.isHeld ? AHEAD_HELD_RATIO : 1);
    if (finds.length >= keep && find.scale * limit < scale) break;
    finds.push(find);
    roomMetres = Math.min(roomMetres, find.room);
    farthest = Math.max(farthest, find.metres);
    scale = scale == null ? find.scale : Math.min(scale, find.scale);
  }
  const passedOver = nearestAhead.find((near) => !finds.some((find) => find.point.item === near.point.item));
  if (passedOver && passedOver.metres < farthest && !asideWorthSaying(elsewhereMetres, false)) {
    elsewhere = passedOver.point;
    elsewhereMetres = passedOver.metres;
  }
  return { finds, scale, elsewhere: elsewhere && { point: elsewhere, metres: elsewhereMetres }, roomMetres };
}

// Something out of view is worth saying only when it is really close.
function asideWorthSaying(metres, shown) {
  return Number.isFinite(metres) && metres <= ASIDE_NEAR_METRES * (shown ? ASIDE_SHOWN_RATIO : 1);
}

// The most scale any bearing ahead allows a find one unit away. A find twice as far allows half of it, so this bounds what
// a find can need by its distance alone. Read a degree at a time, with 5% over for a peak between two readings.
function aheadReach(fit) {
  let most = 0;
  for (let deg = -AHEAD_SECTOR_DEG; deg <= AHEAD_SECTOR_DEG; deg += 1) {
    const radians = deg * Math.PI / 180;
    most = Math.max(most, fit(Math.sin(radians), -Math.cos(radians)));
  }
  return most * 1.05;
}

// Adds to a nearest-first list of at most AHEAD_MAX_FINDS + 1 places, each once.
function keepNearest(list, point, metres) {
  const twin = list.findIndex((near) => near.point.item === point.item);
  if (twin >= 0) {
    if (list[twin].metres <= metres) return;
    list.splice(twin, 1);
  }
  let at = list.length;
  while (at > 0 && list[at - 1].metres > metres) at -= 1;
  list.splice(at, 0, { point, metres });
  if (list.length > AHEAD_MAX_FINDS + 1) list.pop();
}

// The scale to hold from here. The one already held stays while the new finds need only a little less room than it gives
// (hold), so the map does not creep in; it goes as soon as it is too tight for them. The map is drawn a little inside the
// held scale (buffer), which is the only room there is to be too tight in.
function aheadHeldScale(scale, heldScale, hold, buffer) {
  if (!(heldScale > 0)) return scale;
  return heldScale * (1 - buffer) <= scale && scale <= heldScale * (1 + hold) ? heldScale : scale;
}

// Whether the phone counts as held up, given whether it did a reading ago. No pitch reading is flat.
function aheadHeldUp(wasUp, pitchDeg) {
  return wasUp ? pitchDeg >= AHEAD_LEAVE_PITCH_DEG : pitchDeg > AHEAD_ENTER_PITCH_DEG;
}

// Whether a held choice no longer describes where the phone is. was/now: { source, heading, x, y, metresPerUnit, width,
// height, at }, was.beta the pitch it was made for, now.phoneBeta and now.drawnBeta the phone's and the map's (a choice for
// any pitch the map still has to pass through is good); turning is true while heading readings are still arriving.
function aheadChoiceStale(was, now, turning) {
  if (!was || was.source !== now.source) return true;
  if (Math.abs(was.width - now.width) > now.rectStep || Math.abs(was.height - now.height) > now.rectStep) return true;
  // While the phone turns, its turn and its pitch are answered together, at most every AHEAD_TURN_MIN_MS.
  const tooSoon = turning && now.at - was.at < AHEAD_TURN_MIN_MS;
  if (!tooSoon && was.beta < Math.min(now.phoneBeta, now.drawnBeta) - AHEAD_TILT_STEP_DEG) return true;
  if (!tooSoon && was.beta > Math.max(now.phoneBeta, now.drawnBeta) + AHEAD_TILT_STEP_DEG) return true;
  const moved = Math.hypot(was.x - now.x, was.y - now.y) * now.metresPerUnit;
  if (moved > Math.min(AHEAD_MOVE_METRES, was.roomMetres ?? Infinity)) return true;
  const turned = Math.abs(((now.heading - was.heading) % 360 + 540) % 360 - 180);
  return turned >= AHEAD_TURN_DEG && !tooSoon;
}

// --- The app's side ------------------------------------------------------------------------------------------------

// Called for each pitch reading (onDeviceOrientation, js/app.js). The phone's pitch, not the drawn one: it is eased, and
// held flat while the 3D view switch is off. A change is drawn even when the map has no pitch to ease (that switch).
function noteAheadPitch(pitchDeg) {
  const up = aheadHeldUp(state.aheadHeldUp, pitchDeg);
  if (up === state.aheadHeldUp) return;
  state.aheadHeldUp = up;
  requestDraw();
}

// The plain Nearby map of a reader in the forest with a live compass and the phone held up. A free pan suspends the view (aheadViewActive)
// but does not end it: Recentre comes back here.
function aheadViewWanted() {
  return Boolean(
    state.dataLoaded
    && state.aheadHeldUp
    && state.userHeading == null && hasRealLocation() && !visitorOffMap() && !isFarFromForest()
    && (nearbyHeadingUpActive() || aheadGraceActive())
    && !state.selected && !state.nearbyAnchor && !state.clusterExpanded && !state.clusterZoomed
    && !secondaryScreenActive() && !walkingRadiusOff()
  );
}

// How long the framing waits for a heading that was dropped (a stale sensor, a better compass source taking over) before the
// map eases out to the ring. The map itself turns north-up at once, as everywhere else.
const AHEAD_HEADING_GRACE_MS = 4000;
let _aheadGraceTimer = null;

function aheadGraceActive() {
  return Boolean(state.aheadGrace && state.aheadView && !Number.isFinite(state.compassHeading)
    && nearbyNavigationAnchorActive() && performance.now() < state.aheadGrace.until);
}

// Called as the heading is dropped, while it is still known (dropCompassHeading).
function beginAheadGrace() {
  if (!Number.isFinite(state.compassHeading)) return;
  state.aheadGrace = aheadViewWanted() && state.aheadView
    ? { heading: state.compassHeading, until: performance.now() + AHEAD_HEADING_GRACE_MS } : null;
  clearTimeout(_aheadGraceTimer);
  if (state.aheadGrace) _aheadGraceTimer = setTimeout(endAheadGrace, AHEAD_HEADING_GRACE_MS);
}

// Nothing else need be drawing by then: the next draw takes the map out to the ring (syncAheadView).
function endAheadGrace() {
  if (aheadGraceActive()) { _aheadGraceTimer = setTimeout(endAheadGrace, state.aheadGrace.until - performance.now() + 1); return; }
  state.aheadGrace = null;
  if (aheadViewOutOfStep()) requestDraw();
}

// The ahead view is what the map is showing (state.aheadView is set by syncAheadView, js/app.js).
function aheadViewActive() {
  return Boolean(state.aheadView && !state.freePan && aheadViewWanted());
}

// The dot's place down the visible map: low, so nearly all of the map is what is ahead, with the dot's whole halo at
// least AHEAD_DOT_CLEARANCE_PX clear of the sheet on the shortest map.
const AHEAD_ANCHOR = 0.88;
const AHEAD_DOT_CLEARANCE_PX = 12;
const AHEAD_DOT_HALO_PX = 21; // the halo drawUser paints at close zoom (js/renderer.js)

function aheadAnchorFraction(focusRect = bestVisibleCanvasRect()) {
  if (!(focusRect.height > 0)) return AHEAD_ANCHOR;
  return Math.max(0.5, Math.min(AHEAD_ANCHOR, 1 - (AHEAD_DOT_CLEARANCE_PX + AHEAD_DOT_HALO_PX) * pixelRatio() / focusRect.height));
}

function aheadFocusPoint(focusRect) {
  return { x: focusRect.x + focusRect.width / 2, y: focusRect.y + focusRect.height * aheadAnchorFraction(focusRect) };
}

// Entering and leaving the view: the zoom, the dot's place and the 3D camera distance all ease from what is drawn to what
// the new framing asks for, on one clock (aheadTransitionProgress). The clock waits for a camera move already in flight.
const AHEAD_VIEW_EASE_MS = 1100; // as long as the longest turn of the map to a new heading (HEADING_UP_ENTRY_ANIMATION_MS)

function aheadViewOutOfStep() {
  return !state.freePan && aheadViewWanted() !== Boolean(state.aheadView);
}

// The ease may move the camera itself: a selected place, a town, a walk, a forest-wide map and every panel have their own
// camera, and there only the 3D camera distance is left to ease here.
function aheadCameraFree() {
  return !hasRealSelection() && nearbyNavigationAnchorActive() && !secondaryScreenActive();
}

// Brings the view in line with the app's state; called before every draw and before every Nearby fit.
function syncAheadView() {
  if (!aheadViewOutOfStep()) return;
  const wanted = !state.aheadView;
  const pose = aheadPoseDrawn();
  // Read before any slide away from the reader: the slide's own start point is the old pivot, not the low dot.
  const anchor = state.aheadView && !state.aheadTransition ? aheadAnchorFraction() : drawnNearbyAnchor();
  state.aheadView = wanted;
  dropAheadChoice();
  state.headingUpScaleEasing = false;
  state.aheadRefitDue = true;
  _tiltProjectionCache = undefined;
  // Behind a panel the camera stays where it is, and the panel's own closing refits it.
  const cameraElsewhere = !aheadCameraFree();
  if (cameraElsewhere) state.aheadRefitDue = false;
  // A camera move in flight takes the map somewhere else first: where the ease starts from, and whether the reader is on the
  // map at all, is read when that has landed (startAheadTransition).
  const inFlight = state.viewportAnimationTo != null;
  state.aheadTransition = (!pose && !inFlight) || prefersReducedMotion() || document.visibilityState === "hidden" ? null : {
    ...pose, fromAnchor: anchor, inFlight,
    // A move to or from a browsed spot runs on that slide's clock, so the map makes one move.
    withSlide: nearbyOriginTransitionActive(), startedAt: null, durationMs: AHEAD_VIEW_EASE_MS, anchorOnly: false,
  };
  if (state.aheadTransition && cameraElsewhere) {
    state.aheadTransition = { fromAnchor: anchor, anchorOnly: true, withSlide: false, startedAt: performance.now(), durationMs: AHEAD_VIEW_EASE_MS };
  }
  // A selection fades its own outgoing pins (drawSelectionExitMarkers).
  if (state.aheadTransition && !hasRealSelection()) beginAheadPinSwap();
}

// The zoom and the reader's place on the canvas as they stand, for an ease to start from. Null when the map is not showing the
// reader's part of the forest: there is nothing to ease from, and the framing lands outright.
function aheadPoseDrawn() {
  const origin = cameraOriginPoint();
  const at = origin ? rawWorldToScreen(origin) : null;
  const { width, height } = visibleCanvasRect();
  const shown = at && at.x > -width && at.x < 2 * width && at.y > -height && at.y < 2 * height;
  return shown ? { fromScale: state.viewport.scale, fromFocus: { x: at.x, y: at.y } } : null;
}

// The anchor behind the 3D camera distance on screen, even while a fit is being solved for the pitch the map will land at.
function drawnNearbyAnchor() {
  return atDrawnTilt(() => tiltRampedAnchor(false));
}

// The first frame the ease has the camera to itself: it starts from what is on the map now, not from where a camera move
// that has landed since stood when the view changed.
function startAheadTransition() {
  const transition = state.aheadTransition;
  if (!transition || transition.anchorOnly || transition.startedAt != null) return;
  // A browse slide that ran under another camera move has had its clock used up: the ease takes its own.
  if (transition.withSlide && (transition.inFlight || !nearbyOriginTransitionActive())) {
    transition.fromAnchor = drawnNearbyAnchor();
    transition.withSlide = false;
  }
  if (!transition.withSlide) {
    const pose = aheadPoseDrawn();
    if (!pose) {
      state.aheadTransition = null;
      state.aheadRefitDue = true;
      return;
    }
    Object.assign(transition, pose);
  }
  transition.startedAt = performance.now();
}

// Recentre while the dot is still gliding to a fix (walking back on, above all). A camera tween aims where the dot was as
// it set off, so the map would land behind it and then jump: the view's own ease makes the move instead, and follows it.
// False when there is no such glide or nothing to ease from, and the usual tween makes the move.
function easeBackToAheadView() {
  if (!state.locationGlide || !aheadViewActive() || prefersReducedMotion()) return false;
  const pose = aheadPoseDrawn();
  if (!pose) return false;
  state.aheadTransition = {
    ...pose, fromAnchor: drawnNearbyAnchor(), inFlight: false, withSlide: false, startedAt: null,
    durationMs: AHEAD_VIEW_EASE_MS, anchorOnly: false,
  };
  requestDraw();
  return true;
}

// An animated refit is waiting for the camera move just landed (deferAnimatedNearbyRefit): it makes the change of view, as
// one move.
function aheadChangeLeftToQueuedRefit() {
  return pendingNearbyRefitOptions != null
    && (state.aheadRefitDue || Boolean(state.aheadTransition && !state.aheadTransition.anchorOnly));
}

// The zoom for the held choice, eased and never snapped. The hold band is in the choice's own scale (makeAheadChoice), so
// the camera always goes all the way there and a forced fit finds it already in place.
function resolveAheadTargetScale(maxScale, previousScale, { force = false, animate = false } = {}) {
  // A strip of map too short for its own margins (the sheet pulled right up) fits nothing: the zoom stays as it is. A scale
  // below zero would turn the next ease into NaN, and no frame could be drawn after that.
  if (!(maxScale > 0)) {
    state.headingUpScaleEasing = false;
    return previousScale;
  }
  if (!force && (animate || prefersReducedMotion()) && previousScale > 0) {
    // One move (or, with reduced motion, one step) rather than a glide.
    return maxScale * (1 - HEADING_UP_SCALE_BUFFER_RATIO);
  }
  if (!force) state.headingUpScaleEasing = true;
  return resolveHeadingUpTargetScale(maxScale, previousScale, force, performance.now(), { glide: true });
}

// 0 to 1, eased; null when no change of view is running.
function aheadTransitionProgress(now = performance.now()) {
  const transition = state.aheadTransition;
  if (!transition) return null;
  if (transition.withSlide) {
    const slide = nearbyOriginTransitionEasedProgress();
    return slide == null ? 1 : slide;
  }
  if (transition.startedAt == null) return 0;
  const progress = (now - transition.startedAt) / transition.durationMs;
  return progress >= 1 ? 1 : headingUpEntryEase(Math.max(0, progress));
}

// The zoom and the dot's place part-way through a change of view, on their way to `target` ({ scale, x, y }). The framing can
// change on the way: the reader turns and the finds are chosen again, or the map tilts up. Each new zoom then has an ease of
// its own, from rest, on top of what is already moving, so neither the zoom nor its speed steps, and a
// change that comes late in the first ease still has its full time. The zoom is added up as a logarithm (zoomAlongTween).
// The dot's place in the ahead view only changes with the visible map, so it moves with the sheet at once: an ease of its
// own would leave the dot behind a sheet being raised.
function easedAheadFraming(transition, target, fromScale) {
  const now = performance.now();
  const to = { zoom: Math.log(target.scale), x: target.x, y: target.y };
  const from = transition.to || { zoom: fromScale > 0 ? Math.log(fromScale) : to.zoom, ...transition.fromFocus };
  const by = { zoom: to.zoom - from.zoom, x: to.x - from.x, y: to.y - from.y };
  if (!transition.to) {
    transition.first = by;
    transition.changes = [];
  } else if (!state.aheadView) {
    // Going out to the ring, whose own framing never steps: it follows the pitch and a browse slide continuously, so the one
    // ease simply heads for where it is now.
    const { first } = transition;
    transition.first = { zoom: first.zoom + by.zoom, x: first.x + by.x, y: first.y + by.y };
  } else if (by.zoom) {
    transition.changes.push({ zoom: by.zoom, startedAt: now });
  }
  transition.to = to;
  transition.changes = transition.changes.filter((change) => now - change.startedAt < AHEAD_VIEW_EASE_MS);
  const progress = aheadTransitionProgress(now);
  transition.landed = progress >= 1 && !transition.changes.length;
  const { first } = transition;
  let zoomLeft = first.zoom * (1 - progress);
  for (const change of transition.changes) zoomLeft += change.zoom * (1 - headingUpEntryEase((now - change.startedAt) / AHEAD_VIEW_EASE_MS));
  return { scale: target.scale * Math.exp(-zoomLeft), x: to.x - first.x * (1 - progress), y: to.y - first.y * (1 - progress) };
}

// A camera tween is taking the zoom and the dot the rest of the way: only the 3D camera distance still eases, inside it.
function handAheadTransitionToTween(durationMs) {
  if (!state.aheadTransition) return;
  const fromAnchor = drawnNearbyAnchor();
  // A move to or from a browsed spot has its own clock, and the camera is solved for where that one lands.
  state.aheadTransition = { fromAnchor, anchorOnly: true, withSlide: nearbyOriginTransitionActive(), startedAt: performance.now(), durationMs };
}

// A drag part-way through the ease takes the camera: the 3D camera distance waits where it is drawn, so the horizon
// stays put under the finger, and eases the rest of the way once the pan ends.
function holdAheadTransitionForPan() {
  if (!state.aheadTransition) return;
  state.aheadTransition = { fromAnchor: tiltRampedAnchor(false), anchorOnly: true, withSlide: false, startedAt: null, durationMs: AHEAD_VIEW_EASE_MS };
}

// Drives the camera from the draw loop while the view is changing or its zoom is still easing, so neither depends on
// compass readings arriving. Called once per frame by prepareCanvasForDraw.
function advanceAheadView() {
  // Another screen opened, or the location went, part-way: its camera is not this ease's to move or to wait for.
  if (!aheadCameraFree()) {
    if (state.aheadTransition && !state.aheadTransition.anchorOnly) handAheadTransitionToTween(AHEAD_VIEW_EASE_MS);
    state.aheadRefitDue = false;
  }
  const transition = state.aheadTransition;
  if (transition && transition.anchorOnly && !state.freePan) {
    if (transition.startedAt == null) transition.startedAt = performance.now();
    if (aheadTransitionProgress() >= 1) state.aheadTransition = null;
    requestDraw();
  }
  if (!(state.aheadView || state.aheadTransition || state.aheadRefitDue) || state.freePan || state.nearbyOriginTransition) return;
  if (!nearbyNavigationAnchorActive() || secondaryScreenActive() || state.anchoredDragHold || selectionCameraTransitionActive()) return;
  if (aheadChangeLeftToQueuedRefit()) return;
  startAheadTransition();
  const transitionNow = state.aheadTransition;
  const moving = transitionNow && !transitionNow.anchorOnly;
  if (moving) transitionNow.landed = null;
  const choice = state.aheadView ? aheadChoice() : null;
  if (!moving && !state.aheadRefitDue && !state.headingUpScaleEasing && (!choice || choice.id === state.aheadAlignedId)) return;
  if (!moving && !state.aheadRefitDue && !state.aheadView) return;
  alignHeadingUpNavigationViewport(state.aheadRefitDue ? { force: true, animate: false } : {});
  if (moving && state.aheadTransition === transitionNow) {
    if (transitionNow.landed) state.aheadTransition = null; // the camera stands exactly on the framing
    else if (transitionNow.landed == null && aheadTransitionProgress() >= 1) {
      // The fit was held off (Search is open): the framing lands when it next may.
      state.aheadTransition = null;
      state.aheadRefitDue = true;
    }
  }
  if (state.aheadTransition || state.headingUpScaleEasing) requestDraw();
}

let _aheadChoice = null;
let _aheadChoiceId = 0;

function dropAheadChoice() {
  _aheadChoice = null;
}

// What the view shows: { id, finds, scale, elsewhere, beyond, lookup, ... }. Held until aheadChoiceStale says otherwise, so
// calling this on every frame costs a few comparisons.
function aheadChoice(focusRect = bestVisibleCanvasRect()) {
  const point = state.userLocation && state.userLocation.point;
  // Where the phone points, not the eased heading the map is still turning to: a turn is answered by one choice.
  const live = Number.isFinite(state.compassHeadingTarget) ? state.compassHeadingTarget : state.compassHeading;
  const heading = Number.isFinite(live) ? live : aheadGraceActive() ? state.aheadGrace.heading : NaN;
  if (!point || !Number.isFinite(heading)) return _aheadChoice;
  const now = {
    source: overviewItemsForActiveFilter(), heading, x: point.x, y: point.y,
    metresPerUnit: metresPerWorldUnit(state.userLocation.latitude),
    phoneBeta: tiltBetaTargetNow(), drawnBeta: drawnTiltBeta(),
    width: focusRect.width, height: focusRect.height, rectStep: AHEAD_RECT_STEP_PX * pixelRatio(),
    at: performance.now(),
  };
  if (!aheadChoiceStale(_aheadChoice, now, headingUpCompassSensorActive(now.at))) return _aheadChoice;
  // Likewise the pitch a phone being raised has reached, so the map easing up to it adds no choices. A phone that only bobs as
  // its reader walks is answered by the drawn pitch, which hardly moves with it.
  now.beta = Math.abs(now.phoneBeta - now.drawnBeta) > AHEAD_TILT_LIFT_DEG ? now.phoneBeta : now.drawnBeta;
  _aheadChoice = atLandingTilt(() => makeAheadChoice(now, focusRect, _aheadChoice), now.beta);
  return _aheadChoice;
}

// The status bar and notch cover the top of the map by this much, in CSS px (--safe-top, css/base.css). Measured once
// per canvas size (resizeCanvas, js/app.js), since reading it is a layout.
let _aheadSafeTop = null;
function forgetAheadSafeTop() {
  _aheadSafeTop = null;
}

function aheadSafeTopPx() {
  if (_aheadSafeTop == null && typeof document.body?.appendChild === "function") {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;height:var(--safe-top)";
    document.body.appendChild(probe);
    _aheadSafeTop = probe.getBoundingClientRect().height;
    probe.remove();
  }
  return _aheadSafeTop || 0;
}

function aheadFitFrame(heading, focusRect) {
  const covered = Math.max(0, aheadSafeTopPx() * pixelRatio() - focusRect.y);
  return headingUpFitFrame(aheadFocusPoint(focusRect), focusRect, {
    projectTilt: true, useFinalBrowseState: true, rotationDegrees: -normalizeDegrees(heading),
    topRoomPx: covered + Math.min(markerCollisionTop(pixelRatio(), 1), Math.max(0, focusRect.height - covered) / 4),
  });
}

// The held scale, or less while the map has yet to tilt to the pitch the finds were chosen for: a flatter map shows less of
// what is ahead, so the zoom comes in no faster than the finds stay on it. The limit lets go over a second
// AHEAD_TILT_STEP_DEG of pitch, so the zoom does not step where it ends, and small wavers of the phone never move it.
function aheadScaleAtPitch(choice, focusRect) {
  const limited = Math.min(1, Math.abs(state.tiltBetaSmoothed - choice.beta) / AHEAD_TILT_STEP_DEG - 1);
  if (!(limited > 0)) return choice.scale;
  const frame = aheadFitFrame(choice.heading, focusRect);
  let scale = choice.scale;
  for (const { point } of choice.finds) {
    const dx = point.x - choice.x;
    const dy = point.y - choice.y;
    const ry = dx * frame.sin + dy * frame.cos;
    if (ry < 0) scale = Math.min(scale, headingUpOffsetMaxScale(frame, dx * frame.cos - dy * frame.sin, ry));
  }
  return zoomAlongTween(choice.scale, scale, limited);
}

function makeAheadChoice(now, focusRect, previous) {
  const frame = aheadFitFrame(now.heading, focusRect);
  const tightest = headingUpOffsetMaxScale(frame, 0, -AHEAD_MIN_METRES / now.metresPerUnit);
  const belowPx = focusRect.y + focusRect.height - frame.focus.y;
  const view = {
    from: { x: now.x, y: now.y },
    rotationDeg: -normalizeDegrees(now.heading),
    metresPerUnit: now.metresPerUnit,
    fit: (rx, ry) => headingUpOffsetMaxScale(frame, rx, ry),
    belowUnits: belowPx / (tightest * (frame.tiltCos + belowPx * frame.k)),
    held: new Set(previous ? previous.finds.map((find) => find.point.item) : []),
  };
  let choice = chooseAheadFinds(aheadMapPoints(now.source.filter((entry) => !entry.outOfRadius), view.from), view);
  let beyond = false;
  if (!choice.finds.length) {
    // The map never needs to be wider than the whole forest to reach something.
    const reach = chooseAheadFinds(aheadBeyondPoints(view.from), {
      ...view, keep: 1, straggler: AHEAD_BEYOND_RATIO, minScale: state.baseFitScale > 0 ? state.baseFitScale : 0,
    });
    beyond = reach.finds.length > 0;
    choice = { finds: reach.finds, scale: reach.scale, elsewhere: choice.elsewhere || reach.elsewhere, roomMetres: reach.roomMetres };
  }
  let scale = choice.scale;
  if (scale == null) {
    // Nothing ahead anywhere: a close view, about as wide as the way to the nearest find behind.
    const radius = walkingDistanceToMetres(state.walkingDistanceMinutes);
    const metres = choice.elsewhere ? Math.max(AHEAD_MIN_METRES, Math.min(choice.elsewhere.metres, radius)) : AHEAD_MIN_METRES;
    scale = headingUpOffsetMaxScale(frame, 0, -metres / now.metresPerUnit);
  }
  scale = aheadHeldScale(scale, previous && previous.scale, HEADING_UP_SCALE_HOLD_RATIO, HEADING_UP_SCALE_BUFFER_RATIO);
  const same = previous && previous.finds.length === choice.finds.length
    && choice.finds.every((find) => view.held.has(find.point.item));
  const lookup = same ? previous.lookup : aheadLookup(choice.finds, beyond);
  if (previous && !same && typeof beginAheadPinTransition === "function") beginAheadPinTransition(previous.lookup, lookup);
  _aheadChoiceId += 1;
  return { ...now, id: _aheadChoiceId, finds: choice.finds, scale, elsewhere: choice.elsewhere, roomMetres: choice.roomMetres, beyond, lookup };
}

// Entries as points on the map; of a path, the place on it nearest the reader (`from`).
function aheadMapPoints(entries, from) {
  const points = [];
  for (const entry of entries) {
    const at = nearestFitPointForEntry(entry, from);
    if (at) points.push({ item: entry.item, entry, x: at.x, y: at.y });
  }
  return points;
}

// The same as offsets from where the reader is now, for measuring how far off they are (js/ahead-hint.js).
function aheadPoints(entries, now) {
  return aheadMapPoints(entries, now).map((point) => ({ ...point, x: point.x - now.x, y: point.y - now.y }));
}

// Every match of the filters at any distance. It does not depend on where the reader stands, so it is scanned once per
// filter set and data (the in-radius scan is a new array whenever either changes, or the reader has moved on), and only
// the few paths, whose nearest place moves with the reader, are measured again for each choice.
let _aheadBeyondCache = null;
function aheadBeyondPoints(from) {
  const cows = !state.overviewFilters.length || state.overviewFilters.includes("cows") ? state.cows : null;
  const filters = state.overviewFilters.join(",");
  let cache = _aheadBeyondCache;
  // The herd is reported afresh every few minutes, which is nothing to a list without cows.
  const current = cache && cache.filters === filters && cache.cows === cows && cache.trees === state.trees
    && cache.townTrees === state.townTrees && cache.landmarks === state.landmarks && cache.paths === state.paths
    && cache.waterFeatures === state.waterFeatures;
  if (!current) {
    const { latitude, longitude } = state.userLocation;
    const entries = state.overviewFilters.length
      ? getActivePointFilterKeys().flatMap((filter) => nearestOverviewEntriesForFilter(filter, latitude, longitude, Infinity, { townTrees: false }))
      : overviewItemsUnlimited(latitude, longitude, Infinity);
    const drawnAsLine = (entry) => Boolean(entry.item && entry.item.segments);
    cache = _aheadBeyondCache = {
      filters, cows, trees: state.trees, townTrees: state.townTrees, landmarks: state.landmarks, paths: state.paths,
      waterFeatures: state.waterFeatures, points: aheadMapPoints(entries.filter((entry) => !drawnAsLine(entry)), from),
      lines: entries.filter(drawnAsLine),
    };
  }
  return cache.lines.length ? cache.points.concat(aheadMapPoints(cache.lines, from)) : cache.points;
}

// The chosen finds in the shape the marker pass draws from (buildFullNearbyIconLookup, js/renderer.js).
function aheadLookup(finds, beyond) {
  // ahead: the marker pass draws these as pins of their own (aheadPinGroups) rather than as clusters.
  const lookup = { ahead: true, tree: new Set(), "town-tree": new Set(), landmark: new Set(), cow: new Set(), path: new Set(), water: new Set(), outOfRadius: new Set() };
  for (const { point } of finds) {
    const { entry, item } = point;
    if (!lookup[entry.type] || !item.point) continue;
    lookup[entry.type].add(item);
    if (beyond) lookup.outOfRadius.add(item);
  }
  return lookup;
}

// --- Pins -------------------------------------------------------------------------------------------------------------

// The finds are drawn a little smaller than the ring's pins and may partly cover each other, the one lower on the screen in
// front, because finds a few metres apart are separate places to walk to. Two become one marker only when their pointers
// stand on practically the same spot.
const AHEAD_PIN_SCALE = 0.72;
const AHEAD_PIN_SCALE_MS = 320;
const AHEAD_SAME_SPOT_PX = 16; // CSS px between two pointer tips
const AHEAD_SAME_SPOT_SPLIT_PX = 20; // how far apart a pair already drawn as one must get to part again

// tips: [{ item, x, y }] pointer tips in CSS px; held: Map of a marker's own item -> its items in the last build. Returns arrays of
// indices into tips, the first being the one the marker stands on. Measured from that one, so a row of finds is never
// chained into one marker, and any two markers' tips are at least AHEAD_SAME_SPOT_PX apart.
function aheadPinGroups(tips, held = new Map()) {
  const order = tips.map((_, index) => index);
  // The item a marker stood on keeps it, so a turn of the map does not hand the marker to and fro.
  order.sort((a, b) => Number(held.has(tips[b].item)) - Number(held.has(tips[a].item)) || a - b);
  const groups = [];
  for (const index of order) {
    const tip = tips[index];
    const home = groups.find(([first]) => {
      const members = held.get(tips[first].item);
      const reach = members && members.includes(tip.item) ? AHEAD_SAME_SPOT_SPLIT_PX : AHEAD_SAME_SPOT_PX;
      return Math.hypot(tip.x - tips[first].x, tip.y - tips[first].y) < reach;
    });
    if (home) home.push(index);
    else groups.push([index]);
  }
  return groups;
}

if (typeof module !== "undefined" && module.exports) module.exports = { chooseAheadFinds, asideWorthSaying, aheadHeldScale, aheadHeldUp, aheadChoiceStale, aheadPinGroups };
