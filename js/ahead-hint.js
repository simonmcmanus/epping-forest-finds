// Epping Forest Finds — What the ahead view (js/nearby-ahead.js) leaves out: the small pill beside the blue dot that says
// something close is behind or beside the reader (#aheadHint), and the line at the top of the Nearby list that says the
// filters are hiding something a lot closer.
//
// keepAsideFind, asideDirection, asideWorthSaying and hiddenWorthSaying are pure; the rest reads the app's state.
// A classic script loaded after js/nearby-ahead.js and before js/app.js.

const ASIDE_HELD_RATIO = 1.15; // how much nearer another find must be to take over a pill already up
const ASIDE_SHOWN_RATIO = 1.1; // a pill already up stays until its find is this much past the farthest one ahead
const ASIDE_BEHIND_DEG = 135; // from here round is "behind you"; less is "to your left" or "to your right"
const ASIDE_WORD_HOLD_DEG = 12; // how far past that line the phone must turn before the words change
const ASIDE_FRONT_DEG = 60; // a held find this far round has come into view: let go of it
const ASIDE_HIDE_DELAY_MS = 500; // a turn passes through choices with nothing aside: the pill outlasts a short gap
const ASIDE_NAME_MAX = 18; // a longer name reads "Something"
const ASIDE_ANNOUNCE_GAP_MS = 30000;
const ASIDE_EDGE_PX = 12; // --space-3, from the edges of the visible map
const ASIDE_DOT_GAP_PX = 6;
const ASIDE_MAX_WIDTH_PX = 220;
const ASIDE_HEIGHT_PX = 44; // --tap-target
const ASIDE_COVER_SLACK = 100; // square pixels of a pin's edge the pill may sit on
const ASIDE_SPOT_CHECK_MS = 300;

const HIDDEN_NEAR_RATIO = 0.5; // the hidden find is under half as far as the nearest one listed...
const HIDDEN_NEAR_METRES = 30; // ...and at least this much nearer
const HIDDEN_HELD_RATIO = 0.6;
const HIDDEN_HELD_METRES = 24;
const NUDGE_TOUCH_MS = 300; // the list holds still this long after a finger leaves it, so a tap lands where it was aimed

// The find the pill is about: the one already named, unless it is no longer aside or another is clearly nearer.
// held/nearest: { item, metres, offAxis } (offAxis: degrees from where the phone points, either way), or null.
function keepAsideFind(held, nearest) {
  if (!held || held.offAxis < ASIDE_FRONT_DEG) return nearest;
  if (!nearest || nearest.item === held.item) return nearest || null;
  return held.metres > nearest.metres * ASIDE_HELD_RATIO ? nearest : held;
}

// "behind", "left" or "right" for a bearing relative to the phone, keeping the word in use near a boundary.
function asideDirection(relative, was) {
  const angle = ((relative % 360) + 540) % 360 - 180;
  const line = ASIDE_BEHIND_DEG + (was === "behind" ? -ASIDE_WORD_HOLD_DEG : was ? ASIDE_WORD_HOLD_DEG : 0);
  if (Math.abs(angle) >= line) return "behind";
  return angle < 0 ? "left" : "right";
}

// Something aside is worth saying when it is nearer than the farthest find ahead, or nothing is ahead.
function asideWorthSaying(metres, aheadMetres, shown) {
  if (!Number.isFinite(metres)) return false;
  if (!aheadMetres.length) return true;
  return metres < Math.max(...aheadMetres) * (shown ? ASIDE_SHOWN_RATIO : 1);
}

// The filters are hiding something a lot closer than anything they let through (listedMetres null: they let nothing through).
function hiddenWorthSaying(hiddenMetres, listedMetres, shown) {
  if (!Number.isFinite(hiddenMetres)) return false;
  if (!Number.isFinite(listedMetres)) return true;
  return hiddenMetres < listedMetres * (shown ? HIDDEN_HELD_RATIO : HIDDEN_NEAR_RATIO)
    && listedMetres - hiddenMetres >= (shown ? HIDDEN_HELD_METRES : HIDDEN_NEAR_METRES);
}

// --- The pill beside the dot ----------------------------------------------------------------------------------------

// Where the pill can sit on the visible map, best first: beside the dot, else in a top corner (never at once with Recentre).
const ASIDE_SPOTS = ["left", "right", "top-left", "top-right"];

// What the pill says now, and what is on the page, so a frame that changes nothing writes nothing.
const _aside = {
  parts: null, // the pill's own elements, once the page is wired (setupAheadHint)
  item: null, entry: null, find: null, source: null, choiceId: null, word: null, shown: false, hideTimer: null, spot: ASIDE_SPOTS[0], spotTimer: null, lastPose: null, judgedPose: null,
  moving: false, title: "", angle: null, text: "", place: "", width: 0, announced: null, announcedAt: -Infinity, turnTimer: null,
};

// How far round from where the phone points a map point is, -180 to 180. World units keep angles true.
function asideRelative(point, heading) {
  const { x, y } = state.userLocation.point;
  return shortestCompassDelta(heading, Math.atan2(point.x - x, y - point.y) * 180 / Math.PI);
}

// The find aside for the held choice. Worked out once per choice, not per frame.
function asideFindFor(choice, heading) {
  if (_aside.choiceId === choice.id) return _aside.find;
  _aside.choiceId = choice.id;
  const origin = state.userLocation.point;
  const seen = (find) => {
    // The entry's own coordinates, not the choice's offset from where the reader was then.
    const at = nearestFitPointForEntry(find.entry, origin);
    if (!at) return null;
    const metres = Math.hypot(at.x - origin.x, at.y - origin.y) * choice.metresPerUnit;
    return { entry: find.entry, item: find.entry.item, at, metres, offAxis: Math.abs(asideRelative(at, heading)) };
  };
  const nearest = choice.elsewhere ? seen(choice.elsewhere.point) : null;
  // A find chosen for the map, or one the filters no longer match, is not aside.
  const held = _aside.find && _aside.source === choice.source && !choice.finds.some((find) => find.point.item === _aside.find.item)
    ? seen(_aside.find) : null;
  const find = keepAsideFind(held, nearest);
  _aside.source = choice.source;
  _aside.find = find && asideWorthSaying(find.metres, choice.finds.map((ahead) => ahead.metres), _aside.shown) ? find : null;
  return _aside.find;
}

// Called for every drawn frame and every compass step (js/app.js). It reads no layout except when the words change.
function syncAheadHint() {
  syncFilterNudge();
  const button = _aside.parts && els.aheadHint;
  if (!button) return;
  // With the heading just lost (aheadGraceActive) nothing says which way the reader faces.
  if (!aheadViewActive() || !Number.isFinite(state.compassHeading)) { hideAheadHint(); return; }
  const choice = aheadChoice();
  const heading = chromeHeading();
  if (!choice || heading == null || !state.userLocation) return;
  const find = asideFindFor(choice, heading);
  if (!find) {
    if (_aside.shown && _aside.hideTimer == null) _aside.hideTimer = setTimeout(hideAheadHint, ASIDE_HIDE_DELAY_MS);
    if (!_aside.shown || !_aside.item) return;
  } else if (_aside.hideTimer != null) {
    clearTimeout(_aside.hideTimer);
    _aside.hideTimer = null;
  }
  if (find) paintAheadHint(find, asideRelative(find.at, heading));
  placeAheadHint(button);
  if (find && !_aside.shown) showAheadHint(button);
}

function paintAheadHint(find, relative) {
  const swapped = _aside.shown && _aside.item && _aside.item !== find.item;
  const { arrow, where } = _aside.parts;
  _aside.item = find.item;
  _aside.entry = find.entry;
  _aside.angle = unwrapAngle(_aside.angle, relative);
  if (swapped) {
    // Another find: the arrow swings to it. Its own turning needs no easing, since the heading is already smoothed.
    arrow.classList.add("is-swinging");
    clearTimeout(_aside.turnTimer);
    _aside.turnTimer = setTimeout(() => arrow.classList.remove("is-swinging"), 300);
  }
  arrow.style.transform = `rotate(${_aside.angle.toFixed(1)}deg)`;
  _aside.word = asideDirection(relative, _aside.word);
  const name = nearestEntryName(find.entry);
  const title = name && name.length <= ASIDE_NAME_MAX ? name : "Something";
  const distance = formatDistance(find.metres);
  const text = `${title} ${distance} ${_aside.word === "behind" ? "behind you" : `to your ${_aside.word}`}`;
  if (text === _aside.text) return;
  _aside.text = text;
  _aside.title = title;
  // The words a narrow map has no room for stay in the accessible name.
  const spare = (words) => `<span class="ahead-hint-spare">${words}</span>`;
  where.innerHTML = _aside.word === "behind"
    ? `${distance} behind${spare(" you")}` : `${distance} ${spare("to your ")}${_aside.word}`;
  _aside.width = 0; // measured again where it is placed
}

// Beside the dot, in a bottom corner of the visible map: what is ahead fans out above it, so a pin's head is there only when a
// find is far round to that side, and then the pill takes the next spot that is clear.
function placeAheadHint(button) {
  const dpr = pixelRatio();
  const rect = bestVisibleCanvasRect();
  const room = Math.min(ASIDE_MAX_WIDTH_PX, Math.floor(rect.width / dpr / 2 - AHEAD_DOT_HALO_PX - ASIDE_DOT_GAP_PX - ASIDE_EDGE_PX));
  const fit = `${room}px`;
  if (button.style.maxWidth !== fit) { button.style.maxWidth = fit; _aside.width = 0; }
  if (!_aside.width) {
    const { name, where } = _aside.parts;
    const cut = (node) => node.scrollWidth > node.clientWidth;
    name.textContent = _aside.title;
    button.classList.remove("is-short");
    if (cut(name) || cut(where)) button.classList.add("is-short");
    if (cut(name)) name.textContent = "Something";
    _aside.width = button.offsetWidth;
  }
  chooseAsideSpot(button, rect, dpr);
  if (_aside.moving) return;
  const box = asideBox(_aside.spot, rect, dpr);
  const down = `${Math.round(box.top)}px`;
  const place = `translate(${Math.round(box.left)}px, ${_aside.spot.startsWith("top") ? `calc(${down} + var(--safe-top))` : down})`;
  if (place === _aside.place) return;
  _aside.place = place;
  button.style.transform = place;
}

function asideBox(spot, rect, dpr) {
  const left = spot.endsWith("left") ? rect.x / dpr + ASIDE_EDGE_PX : (rect.x + rect.width) / dpr - ASIDE_EDGE_PX - _aside.width;
  const top = spot.startsWith("top") ? rect.y / dpr + ASIDE_EDGE_PX : (rect.y + rect.height) / dpr - ASIDE_EDGE_PX - ASIDE_HEIGHT_PX;
  return { left, right: left + _aside.width, top, bottom: top + ASIDE_HEIGHT_PX };
}

// Moves only off a pin's head, or back beside the dot once there is room; judged once each time the map comes to rest.
function chooseAsideSpot(button, rect, dpr) {
  if (_aside.moving || _aside.spotTimer != null) return;
  const choice = aheadChoice();
  if (!choice) return;
  const pose = { id: choice.id, scale: state.viewport.scale, heading: chromeHeading(), tilt: tiltRotateXDeg(), width: rect.width, height: rect.height };
  if (samePose(pose, _aside.judgedPose)) return;
  const rested = samePose(pose, _aside.lastPose) && !state.aheadTransition && !state.headingUpScaleEasing;
  _aside.lastPose = pose;
  if (!rested) {
    // The last frame of a move may be the last frame drawn, so the look back is on a timer.
    _aside.spotTimer = setTimeout(() => { _aside.spotTimer = null; syncAheadHint(); }, ASIDE_SPOT_CHECK_MS);
    return;
  }
  _aside.judgedPose = pose;
  const covered = ASIDE_SPOTS.map((spot) => asidePinsCovered(choice, asideBox(spot, rect, dpr), dpr));
  const here = covered[ASIDE_SPOTS.indexOf(_aside.spot)];
  const least = Math.min(...covered);
  const best = ASIDE_SPOTS[covered.indexOf(least)];
  const homeward = _aside.spot.startsWith("top") && !best.startsWith("top");
  if (best !== _aside.spot && (homeward || (here > ASIDE_COVER_SLACK && least < here / 2))) moveAheadHint(button, best);
}

// The same map to the eye: a compass or a hand that wavers does not count.
function samePose(a, b) {
  return Boolean(a && b) && a.id === b.id && a.width === b.width && a.height === b.height && Math.abs(a.scale / b.scale - 1) < 0.02
    && Math.abs(a.tilt - b.tilt) < 4 && Math.abs(shortestCompassDelta(a.heading, b.heading)) < 4;
}

// How much of the pins on the map (five at most) is under that box, in square CSS pixels.
function asidePinsCovered(choice, box, dpr) {
  const toScreen = tiltActive() ? worldToScreenForOverlayTilted : headingUpActive() ? worldToScreenForOverlay : worldToScreen;
  const size = markerCollisionTop(dpr, 1) / dpr - MARKER_COLLISION_GAP_CSS_PX;
  let covered = 0;
  for (const { point } of choice.finds) {
    if (!point.item.point) continue;
    const at = toScreen(point.item.point);
    const x = at.x / dpr;
    const y = at.y / dpr;
    const across = Math.min(x + size / 2, box.right) - Math.max(x - size / 2, box.left);
    const down = Math.min(y, box.bottom) - Math.max(y - size, box.top);
    if (across > 0 && down > 0) covered += across * down;
  }
  return covered;
}

// Out in one place, in again in the other.
function moveAheadHint(button, spot) {
  if (!_aside.shown || prefersReducedMotion()) { _aside.spot = spot; return; }
  _aside.moving = true;
  button.classList.remove("is-shown");
  setTimeout(() => {
    _aside.spot = spot;
    _aside.moving = false;
    if (!_aside.shown) return;
    placeAheadHint(button);
    button.classList.add("is-shown");
  }, 200);
}

function showAheadHint(button) {
  _aside.shown = true;
  if (!_aside.moving) button.classList.add("is-shown");
  // Said once as it appears, never again for each new distance or direction.
  const now = performance.now();
  if (_aside.announced === _aside.item && now - _aside.announcedAt < ASIDE_ANNOUNCE_GAP_MS) return;
  _aside.announced = _aside.item;
  _aside.announcedAt = now;
  if (els.aheadHintStatus) els.aheadHintStatus.textContent = _aside.text;
}

function hideAheadHint() {
  clearTimeout(_aside.hideTimer);
  _aside.hideTimer = null;
  if (!_aside.shown) return;
  _aside.shown = false;
  _aside.find = null;
  _aside.choiceId = null;
  _aside.angle = null;
  _aside.word = null;
  const button = els.aheadHint;
  const hadFocus = document.activeElement === button;
  button.classList.remove("is-shown");
  if (els.aheadHintStatus) els.aheadHintStatus.textContent = "";
  // A keyboard reader keeps a place on the page: the heading of what the pill opened, else the map (as Recentre does).
  if (!hadFocus) return;
  const heading = state.selected ? els.inspectorTitle : null;
  if (heading) heading.tabIndex = -1;
  (heading || els.canvas).focus({ preventScroll: true });
}

// The same way in as the find's own row in the list.
function openAheadHintFind() {
  if (!_aside.shown || !_aside.entry) return;
  const { entry } = _aside;
  focusOverviewItem(entry.type, nearestEntryKey(entry));
}

function setupAheadHint() {
  const button = els.aheadHint;
  const arrow = button && button.querySelector(".ahead-hint-arrow");
  if (arrow) {
    _aside.parts = { arrow, name: button.querySelector(".ahead-hint-name"), where: button.querySelector(".ahead-hint-where") };
    button.addEventListener("click", openAheadHintFind);
  }
  const list = els.inspectorBody;
  if (!list) return;
  list.addEventListener("pointerdown", () => { _nudge.touchedUntil = Infinity; }, { passive: true });
  const release = () => {
    if (_nudge.touchedUntil !== Infinity) return;
    _nudge.touchedUntil = performance.now() + NUDGE_TOUCH_MS;
    setTimeout(syncFilterNudge, NUDGE_TOUCH_MS + 20);
  };
  window.addEventListener("pointerup", release, { passive: true });
  window.addEventListener("pointercancel", release, { passive: true });
}

// --- The line about the filters ---------------------------------------------------------------------------------------

// touchedUntil: a finger is on the list. asked: the text a refresh was last asked for. drawn: what the list shows.
const _nudge = { source: null, x: 0, y: 0, hidden: null, metres: null, touchedUntil: 0, asked: null, drawn: "" };

// Every find inside the radius that the filters leave out, scanned once per list (the source is a new array whenever the
// filters, the data, the radius or the list's own origin change).
function findsHiddenByFilters(source) {
  const active = new Set(state.overviewFilters);
  const keys = getActivePointFilterKeys(new Set(everythingFilterKeys())).filter((key) => !active.has(key));
  const origin = stableNearbyOrigin();
  if (!keys.length || !origin) return [];
  const listed = new Set(source.map((entry) => entry.item));
  const reach = walkingDistanceToMetres(state.walkingDistanceMinutes);
  // Street trees are left out of this as they are of the count at the foot of the list.
  return keys.flatMap((key) => inRadiusEntriesForFilterKey(key, origin.latitude, origin.longitude, reach, { townTrees: false }))
    .filter((entry) => !listed.has(entry.item));
}

// How far the hidden find is from where the reader stands now, or null with nothing to say.
function hiddenFindMetres() {
  if (!state.overviewFilters.length || !aheadViewWanted()) { _nudge.source = null; _nudge.metres = null; return null; }
  const source = overviewItemsForActiveFilter();
  const { point, latitude } = state.userLocation;
  const perUnit = metresPerWorldUnit(latitude);
  if (_nudge.source !== source) _nudge.hidden = findsHiddenByFilters(source);
  else if (Math.hypot(point.x - _nudge.x, point.y - _nudge.y) * perUnit <= AHEAD_MOVE_METRES) return _nudge.metres;
  const here = { x: point.x, y: point.y };
  const nearest = (entries) => aheadPoints(entries, here).reduce((least, at) => Math.min(least, Math.hypot(at.x, at.y) * perUnit), Infinity);
  const hidden = nearest(_nudge.hidden);
  const listed = nearest(source.filter((entry) => !entry.outOfRadius));
  Object.assign(_nudge, { source, x: point.x, y: point.y, metres: hiddenWorthSaying(hidden, listed, _nudge.metres != null) ? hidden : null });
  return _nudge.metres;
}

function filterNudgeText() {
  const metres = hiddenFindMetres();
  return metres == null ? "" : `Your filters are hiding something ${formatDistance(Math.max(1, metres))} away.`;
}

// The row for the top of the Nearby list, or "". While a finger is on the list it stays as drawn.
function filterNudgeRowHtml() {
  if (performance.now() >= _nudge.touchedUntil) _nudge.drawn = filterNudgeText();
  _nudge.asked = _nudge.drawn;
  if (!_nudge.drawn) return "";
  return `<li class="nearest-more nearest-excluded nearest-hidden-near"><p class="source-note">${_nudge.drawn}</p>${showEverythingButtonHtml()}</li>`;
}

// Asks the list for one refresh when the line should come, go or read differently. selectOverview holds it while the list scrolls.
function syncFilterNudge() {
  if (performance.now() < _nudge.touchedUntil || !state.dataLoaded || !isOverviewScreenActive()) return;
  const text = filterNudgeText();
  if (text === _nudge.asked) return;
  _nudge.asked = text;
  setTimeout(() => { if (isOverviewScreenActive()) selectOverview(); }, 0);
}

// Taken before the list is refreshed in place. The returned function runs once the new rows are in: it fades a new line in, and
// returns how far the line's coming or going moved the rows the reader has scrolled to, for the scroll offset to take up.
function holdListPlaceForNudge() {
  const scroller = els.inspector && els.inspector.querySelector(".inspector-scroll");
  if (!scroller || !els.inspectorBody) return null;
  const nudge = () => els.inspectorBody.querySelector(".nearest-hidden-near");
  const down = (node) => { let y = 0; for (let at = node; at; at = at.offsetParent) y += at.offsetTop; return y; };
  const had = Boolean(nudge());
  let row = null;
  if (scroller.scrollTop > 0) {
    const rows = Array.from(els.inspectorBody.querySelectorAll(".nearest-list > li:not(.nearest-more):not([aria-hidden])"));
    const top = rows.length ? scroller.getBoundingClientRect().top : 0;
    row = rows.find((li) => li.getBoundingClientRect().bottom > top) || null;
    // The first row is still whole: the reader is at the top of the list and sees the line arrive or leave.
    if (row && row === rows[0] && row.getBoundingClientRect().top >= top) row = null;
  }
  const was = row ? down(row) : 0;
  return () => {
    const line = nudge();
    if (Boolean(line) === had) return 0;
    if (line && !prefersReducedMotion() && line.animate) line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    return row && row.isConnected ? down(row) - was : 0;
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { keepAsideFind, asideDirection, asideWorthSaying, hiddenWorthSaying };
