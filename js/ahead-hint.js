// Epping Forest Finds — What the ahead view (js/nearby-ahead.js) leaves out: the small pill beside the blue dot that says
// something close is behind or beside the reader (#aheadHint), and the line near the top of the Nearby list that says the
// filters are hiding something a lot closer.
//
// keepAsideFind, asideDirection and hiddenWorthSaying are pure; the rest reads the app's state.
// A classic script loaded after js/nearby-ahead.js and before js/app.js.

const ASIDE_HELD_RATIO = 1.15; // how much nearer another find must be to take over a pill already up
const ASIDE_BEHIND_DEG = 135; // from here round is "behind you"; less is "to your left" or "to your right"
const ASIDE_AHEAD_DEG = 30; // within this is "ahead": a find that lost its place on the map to five others
const ASIDE_WORD_HOLD_DEG = 12; // how far past a line the phone must turn before the words change
const ASIDE_FRONT_DEG = 75; // within this is what the map faces (AHEAD_SECTOR_DEG): anything outside it is said first
const ASIDE_HIDE_DELAY_MS = 500; // a turn passes through choices with nothing aside: the pill outlasts a short gap
const ASIDE_NAME_MAX = 18; // a longer name gives way to the kind of place
const ASIDE_ANNOUNCE_GAP_MS = 10000; // between any two announcements
const ASIDE_REPEAT_GAP_MS = 30000; // before the same find is announced again
const ASIDE_EDGE_PX = 12; // --space-3, from the edges of the visible map
const ASIDE_DOT_GAP_PX = 6;
const ASIDE_MAX_WIDTH_PX = 220;
const ASIDE_COVER_SLACK = 100; // square pixels of a pin's edge the pill may sit on
const ASIDE_SPOT_CHECK_MS = 300;

const HIDDEN_NEAR_RATIO = 0.5; // the hidden find is under half as far as the nearest one listed...
const HIDDEN_NEAR_METRES = 30; // ...and at least this much nearer
const HIDDEN_HELD_RATIO = 0.6;
const HIDDEN_HELD_METRES = 24;
const NUDGE_TOUCH_MS = 300; // the list holds still this long after a finger leaves it, so a tap lands where it was aimed

// The find the pill is about: the one already named, unless it is no longer aside or another is clearly nearer.
// held/nearest: { key, metres, offAxis } (offAxis: degrees from where the phone points, either way), or null.
// Either may be in front: a find that lost its place on the map to five others. One behind or beside always comes before it.
function keepAsideFind(held, nearest) {
  if (!held || !nearest || nearest.key === held.key) return nearest || null;
  const heldInFront = held.offAxis < ASIDE_FRONT_DEG;
  if (heldInFront !== nearest.offAxis < ASIDE_FRONT_DEG) return heldInFront ? nearest : held;
  return held.metres > nearest.metres * ASIDE_HELD_RATIO ? nearest : held;
}

// "ahead", "behind", "left" or "right" for a bearing relative to the phone, keeping the word in use near a boundary.
function asideDirection(relative, was) {
  const angle = ((relative % 360) + 540) % 360 - 180;
  const hold = (word) => (was === word ? ASIDE_WORD_HOLD_DEG : was ? -ASIDE_WORD_HOLD_DEG : 0);
  if (Math.abs(angle) >= ASIDE_BEHIND_DEG - hold("behind")) return "behind";
  if (Math.abs(angle) <= ASIDE_AHEAD_DEG + hold("ahead")) return "ahead";
  return angle < 0 ? "left" : "right";
}

// The filters are hiding something a lot closer than anything they let through (listedMetres null: they let nothing through).
function hiddenWorthSaying(hiddenMetres, listedMetres, shown) {
  if (!Number.isFinite(hiddenMetres)) return false;
  if (!Number.isFinite(listedMetres)) return true;
  return hiddenMetres < listedMetres * (shown ? HIDDEN_HELD_RATIO : HIDDEN_NEAR_RATIO)
    && listedMetres - hiddenMetres >= (shown ? HIDDEN_HELD_METRES : HIDDEN_NEAR_METRES);
}

// --- The pill beside the dot ----------------------------------------------------------------------------------------

// The find's words: its name when short, else the kind of place as its own panel or the counts call it ("Pub", "Church", "Tree").
function asideKindName({ kind, item }) {
  const noun = filterMeta(kind)?.nouns?.[0] || "";
  const names = [item.categoryLabel, noun && noun[0].toUpperCase() + noun.slice(1)];
  // "Yes" is a raw map tag (building=yes), not a kind.
  return names.find((name) => name && name !== "Yes" && name.length <= ASIDE_NAME_MAX) || "Something";
}

function asideWhereHtml(distance, word) {
  // The words a narrow map has no room for stay in the accessible name.
  const spare = (words) => `<span class="ahead-hint-spare">${words}</span>`;
  if (word === "ahead") return `${distance} ahead`;
  return word === "behind" ? `${distance} behind${spare(" you")}` : `${distance} to ${spare("your ")}${word}`;
}

// Where the pill can sit on the visible map, best first: beside the dot, else in a top corner (clear of the floating buttons).
const ASIDE_SPOTS = ["left", "right", "top-left", "top-right"];
const ASIDE_WIDE_SPOTS = ASIDE_SPOTS.slice(2); // words too large to fit beside the dot

// What the pill says now, and what is on the page, so a frame that changes nothing writes nothing.
const _aside = {
  parts: null, // the pill's own elements, once the page is wired (setupAheadHint)
  key: null, entry: null, find: null, source: null, choiceId: null, word: null, shown: false, hideTimer: null, spot: ASIDE_SPOTS[0], spotTimer: null, lastPose: null, judgedPose: null,
  moving: false, title: "", kind: "", angle: null, text: "", place: "", width: 0, height: 0, room: "", wide: false, wideHeight: 0, tight: false,
  announced: null, announcedAt: -Infinity, announceTimer: null, turnTimer: null,
  buttonsKey: "", buttonBoxes: [],
};

// How far round from where the phone points a map point is, -180 to 180. World units keep angles true.
function asideRelative(point, heading) {
  const { x, y } = state.userLocation.point;
  return shortestCompassDelta(heading, Math.atan2(point.x - x, y - point.y) * 180 / Math.PI);
}

// The same place across a refresh: the herd arrives as new objects every few minutes.
function asideKey(entry) {
  return `${entry.type}:${nearestEntryKey(entry)}`;
}

// A cow with no serial number is keyed by where it stands, so one that has wandered between two reports of the herd has
// a new key: it is the same animal when the report that named it is gone and this one now stands nearest there.
function asideSameCow(was, entry) {
  return Boolean(was) && was.type === "cow" && entry.type === "cow" && !cowHasSerial(was.item)
    && !state.cows.includes(was.item) && cowNearPosition(state.cows, was.item.latitude, was.item.longitude) === entry.item;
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
    return { entry: find.entry, key: asideKey(find.entry), at, metres, offAxis: Math.abs(asideRelative(at, heading)) };
  };
  const nearest = choice.elsewhere ? seen(choice.elsewhere.point) : null;
  const worthSaying = (find) => (find && asideWorthSaying(find.metres, _aside.shown) ? find : null);
  // A find chosen for the map, or one the filters no longer match, is not aside.
  const held = _aside.find && _aside.source === choice.source && !choice.finds.some((find) => asideKey(find.point.entry) === _aside.find.key)
    ? worthSaying(seen(_aside.find)) : null;
  _aside.source = choice.source;
  _aside.find = worthSaying(keepAsideFind(held, nearest));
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
    if (!_aside.shown || !_aside.key) return;
  } else if (_aside.hideTimer != null) {
    clearTimeout(_aside.hideTimer);
    _aside.hideTimer = null;
  }
  if (find) paintAheadHint(find, asideRelative(find.at, heading));
  placeAheadHint(button);
  if (find && !_aside.shown) showAheadHint(button);
}

function paintAheadHint(find, relative) {
  const swapped = _aside.shown && _aside.key && _aside.key !== find.key && !asideSameCow(_aside.entry, find.entry);
  const { arrow, where } = _aside.parts;
  _aside.key = find.key;
  _aside.entry = find.entry;
  _aside.angle = unwrapAngle(_aside.angle, relative);
  if (swapped) {
    // Another find: the arrow swings to it. Its own turning needs no easing, since the heading is already smoothed.
    arrow.classList.add("is-swinging");
    clearTimeout(_aside.turnTimer);
    _aside.turnTimer = setTimeout(() => arrow.classList.remove("is-swinging"), motionToken("--motion-slow", 280));
  }
  arrow.style.transform = `rotate(${_aside.angle.toFixed(1)}deg)`;
  _aside.word = asideDirection(relative, _aside.word);
  const name = nearestEntryName(find.entry);
  const kind = asideKindName(find.entry);
  const title = name && name.length <= ASIDE_NAME_MAX ? name : kind;
  const distance = formatDistance(find.metres);
  const { word } = _aside;
  const text = `${title} ${distance} ${word === "behind" ? "behind you" : word === "ahead" ? "ahead" : `to your ${word}`}`;
  const changed = text !== _aside.text;
  _aside.text = text;
  if (swapped) announceAheadHint();
  if (!changed) return;
  _aside.title = title;
  _aside.kind = kind;
  where.innerHTML = asideWhereHtml(distance, word);
  _aside.width = 0; // measured again where it is placed
}

// Beside the dot, in a bottom corner of the visible map: what is ahead fans out above it, so a pin's head is there only when a
// find is far round to that side, and then the pill takes the next spot that is clear.
function placeAheadHint(button) {
  const dpr = pixelRatio();
  const rect = bestVisibleCanvasRect();
  const beside = Math.min(ASIDE_MAX_WIDTH_PX, Math.floor(rect.width / dpr / 2 - AHEAD_DOT_HALO_PX - ASIDE_DOT_GAP_PX - ASIDE_EDGE_PX));
  // A wide pill stops short of the pointer and north buttons' column.
  const buttons = asideButtonBoxes();
  const column = buttons.length ? Math.max(...buttons.map((box) => box.right - box.left)) + ASIDE_EDGE_PX : 0;
  const across = Math.floor(rect.width / dpr - 2 * ASIDE_EDGE_PX - column);
  const above = Math.floor(rect.height * aheadAnchorFraction(rect) / dpr - AHEAD_DOT_HALO_PX - ASIDE_DOT_GAP_PX - ASIDE_EDGE_PX);
  const room = `${beside} ${across}`;
  // The height counts only for a wide pill, and only as it crosses the pill's own: a sheet being dragged changes it every frame.
  if (!_aside.width || room !== _aside.room || (_aside.wideHeight > above) !== _aside.tight) {
    _aside.room = room;
    measureAheadHint(button, beside, across, above);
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

// Fits the words beside the dot: as they are, then shortened, then the kind of place for a name still cut. Words that are cut even
// so (large text) get the width of the map in a top corner instead, on as many lines as they need, shortened
// only when that would reach the dot.
function measureAheadHint(button, beside, across, above) {
  const { name, where } = _aside.parts;
  const cut = (node) => node.scrollWidth > node.clientWidth;
  button.classList.remove("is-short", "is-wide");
  button.style.maxWidth = `${beside}px`;
  name.textContent = _aside.title;
  if (cut(name) || cut(where)) button.classList.add("is-short");
  for (const shorter of [_aside.kind, "Something"]) if (cut(name)) name.textContent = shorter;
  const wide = cut(name) || cut(where);
  if (wide) {
    button.classList.remove("is-short");
    button.classList.add("is-wide");
    button.style.maxWidth = `${across}px`;
    name.textContent = _aside.title;
  }
  _aside.wideHeight = wide ? button.offsetHeight : 0;
  _aside.tight = _aside.wideHeight > above;
  if (_aside.tight) {
    // Still clear of the dot below it on a short map.
    button.classList.add("is-short");
    name.textContent = _aside.kind;
  }
  _aside.width = button.offsetWidth;
  _aside.height = button.offsetHeight;
  if (wide === _aside.wide) return;
  _aside.wide = wide;
  _aside.judgedPose = null;
  if (wide && !ASIDE_WIDE_SPOTS.includes(_aside.spot)) moveAheadHint(button, ASIDE_WIDE_SPOTS[0]);
}

function asideBox(spot, rect, dpr) {
  const left = spot.endsWith("left") ? rect.x / dpr + ASIDE_EDGE_PX : (rect.x + rect.width) / dpr - ASIDE_EDGE_PX - _aside.width;
  const top = spot.startsWith("top") ? rect.y / dpr + ASIDE_EDGE_PX : (rect.y + rect.height) / dpr - ASIDE_EDGE_PX - _aside.height;
  return { left, right: left + _aside.width, top, bottom: top + _aside.height };
}

// The floating buttons on the map stage (the pointer and north buttons): each takes its own taps. Asked on every frame, so
// their layout is read only when the map's size changes, or which of them show, or the pointer button's side or shape.
function asideButtonBoxes() {
  const buttons = [els.recentreMapButton, els.northButton].filter((button) => button && !button.hidden);
  const key = [state.canvasLogicalWidth, state.canvasLogicalHeight, ...buttons.map((button) => `${button.id} ${button.className}`)].join("|");
  if (key !== _aside.buttonsKey) {
    _aside.buttonsKey = key;
    _aside.buttonBoxes = buttons.map(({ offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight }) =>
      ({ left, right: left + offsetWidth, top, bottom: top + offsetHeight }));
  }
  return _aside.buttonBoxes;
}

// Moves only off a pin's head, a button or the robin, or back beside the dot once there is room; judged once each time the map comes to rest.
function chooseAsideSpot(button, rect, dpr) {
  if (_aside.moving || _aside.spotTimer != null) return;
  const choice = aheadChoice();
  if (!choice) return;
  const buttons = asideButtonBoxes();
  const pose = { id: choice.id, buttons: buttons.map((box) => `${box.left},${box.top}`).join(" "), scale: state.viewport.scale, heading: chromeHeading(), tilt: tiltRotateXDeg(), width: rect.width, height: rect.height };
  if (samePose(pose, _aside.judgedPose)) return;
  const rested = samePose(pose, _aside.lastPose) && !state.aheadTransition && !state.headingUpScaleEasing;
  _aside.lastPose = pose;
  if (!rested) {
    // The last frame of a move may be the last frame drawn, so the look back is on a timer.
    _aside.spotTimer = setTimeout(() => { _aside.spotTimer = null; syncAheadHint(); }, ASIDE_SPOT_CHECK_MS);
    return;
  }
  _aside.judgedPose = pose;
  const spots = _aside.wide ? ASIDE_WIDE_SPOTS : ASIDE_SPOTS;
  const robin = asideRobinBox();
  // A spot over the robin or a button counts as wholly covered: the pill would take its taps.
  const obstacles = robin ? [...buttons, robin] : buttons;
  const covered = spots.map((spot) => {
    const box = asideBox(spot, rect, dpr);
    // A top spot is drawn below the safe area, where the buttons already stand.
    const drawn = spot.startsWith("top") ? { ...box, top: box.top + aheadSafeTopPx(), bottom: box.bottom + aheadSafeTopPx() } : box;
    return obstacles.some((other) => boxesOverlap(drawn, other)) ? Infinity : asidePinsCovered(choice, box, dpr);
  });
  const here = covered[spots.indexOf(_aside.spot)];
  const least = Math.min(...covered);
  const best = spots[covered.indexOf(least)];
  const homeward = _aside.spot.startsWith("top") && !best.startsWith("top");
  if (best !== _aside.spot && (homeward || (here > ASIDE_COVER_SLACK && least < here / 2))) moveAheadHint(button, best);
}

// The Christmas robin's box on the map stage (js/christmas-robin.js), or null when it is not there to be covered.
function asideRobinBox() {
  const robin = document.querySelector(".map-stage > .christmas-robin:not(.is-blocked)");
  // One still to arrive is hidden while a dialog is up, and is back without the map moving.
  if (!robin || (!robin.classList.contains("is-arriving") && getComputedStyle(robin).visibility === "hidden")) return null;
  const { offsetLeft: left, offsetTop: top, offsetWidth, offsetHeight } = robin;
  return { left, right: left + offsetWidth, top, bottom: top + offsetHeight };
}

function boxesOverlap(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

// The same map to the eye: a compass or a hand that wavers does not count.
function samePose(a, b) {
  return Boolean(a && b) && a.id === b.id && a.buttons === b.buttons && a.width === b.width && a.height === b.height && Math.abs(a.scale / b.scale - 1) < 0.02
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
  }, motionToken("--motion-base", 200));
}

function showAheadHint(button) {
  _aside.shown = true;
  if (!_aside.moving) button.classList.add("is-shown");
  announceAheadHint();
}

// Said as the pill appears and when it turns to another find, never for a new distance or direction, and never sooner than
// ASIDE_ANNOUNCE_GAP_MS after the last time: until then it waits, and says what the pill reads by then.
function announceAheadHint() {
  if (!_aside.shown || _aside.announceTimer != null) return;
  const since = performance.now() - _aside.announcedAt;
  if (_aside.announced === _aside.key && since < ASIDE_REPEAT_GAP_MS) return;
  if (since < ASIDE_ANNOUNCE_GAP_MS) {
    _aside.announceTimer = setTimeout(() => { _aside.announceTimer = null; announceAheadHint(); }, ASIDE_ANNOUNCE_GAP_MS - since);
    return;
  }
  _aside.announced = _aside.key;
  _aside.announcedAt = performance.now();
  if (els.aheadHintStatus) els.aheadHintStatus.textContent = _aside.text;
}

function hideAheadHint() {
  clearTimeout(_aside.hideTimer);
  _aside.hideTimer = null;
  if (!_aside.shown) return;
  _aside.shown = false;
  clearTimeout(_aside.announceTimer);
  _aside.announceTimer = null;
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

// touchedUntil: a finger is on the list. asked: the text a refresh was last asked for. drawn: what the list shows. told: what was announced.
const _nudge = { source: null, x: 0, y: 0, hidden: null, metres: null, touchedUntil: 0, asked: null, drawn: "", told: "" };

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
  return metres == null || tooFarToWalk() ? "" : `Your filters are hiding something ${formatDistance(Math.max(1, metres))} away.`;
}

// The row for near the top of the Nearby list, or "". While a finger is on the list it stays as drawn.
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

// Called once a new list is on the page: the line is said as it arrives, not again as its distance changes.
function announceFilterNudge() {
  const shown = Boolean(els.inspectorBody && els.inspectorBody.querySelector(".nearest-hidden-near"));
  if (shown === Boolean(_nudge.told)) return;
  if (shown) announceLoadingStatus(_nudge.drawn, ".nearest-hidden-near");
  else clearLoadingStatus(_nudge.told); // not left to be read once it is untrue, and said again if the line comes back
  _nudge.told = shown ? _nudge.drawn : "";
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
    if (line && !prefersReducedMotion() && line.animate) line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: motionToken("--motion-base", 200), easing: motionToken("--ease-out", "ease-out") });
    return row && row.isConnected ? down(row) - was : 0;
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { keepAsideFind, asideDirection, hiddenWorthSaying };
