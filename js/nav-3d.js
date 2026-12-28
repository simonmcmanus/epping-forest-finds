// 3D navigation, a beta switch in Settings (spec/spec-data-rendering.md "3D navigation (beta)"). Maps are flat, a place's page
// included; while the reader has navigation on, the 3D Places map (js/places-map.js) shows them the way to what is open instead. This
// file is the switch, the one flag and what the pointer button (js/nav.js) is for it. Loaded after places-map.js, before app.js.
const NAV_3D_KEY = "ff-3d-nav-v1";
// How far from every town's land the walker may be before the map goes flat, and how near they must be again for 3D to return.
const NAV_3D_LEAVE_METRES = 700;
const NAV_3D_BACK_METRES = 550;
// `key`: what is navigated to, "" while navigation is off. In memory only: a reload is flat. `walkerAway`: the walker is beyond the
// area the 3D map can show. `failed`: the notice that 3D could not be had is up, for this key.
const nav3d = { key: "", walkerAway: false, failed: "" };
let _nav3dPreference = null;

function nav3dPreferenceOn() {
  if (_nav3dPreference === null) {
    try { _nav3dPreference = localStorage.getItem(NAV_3D_KEY) === "1"; } catch { return false; }
  }
  return _nav3dPreference;
}

function setNav3dPreference(on) {
  _nav3dPreference = Boolean(on);
  try { localStorage.setItem(NAV_3D_KEY, on ? "1" : "0"); } catch {}
  if (!on) nav3dStop();
}

// Beta members, and anyone on a deploy preview or a local server. Both have the flag the dev tools go by (scripts/strip-dev-tools.js),
// but only on the app's own two pages: a preview's generated pages (/find/, /places/) are known by its host name.
const NAV_3D_PREVIEW_HOST = /^deploy-preview-\d+--[a-z0-9-]+\.netlify\.app$/;
function nav3dAllowed() {
  return (typeof communityEnabled === "function" && communityEnabled()) || window.__FF_DEV_TOOLS_ALLOWED__ === true
    || NAV_3D_PREVIEW_HOST.test(window.location.hostname);
}
function nav3dEnabled() { return nav3dPreferenceOn() && nav3dAllowed() && placesMapShows(); }

// Under 3D view in Settings. Hidden with 3D view off.
function nav3dSettingHtml() {
  if (!nav3dAllowed() || !placesMapSupported()) return "";
  return `<div id="settingsNav3dRow"${map3dPreferenceOn() ? "" : " hidden"}><label class="settings-switch"><span><strong>3D navigation <span class="community-pill">Beta</span></strong><span class="settings-description">A 3D button on the map when you're heading somewhere. Starting a walk turns it on.</span></span><input type="checkbox" id="settingsNav3dToggle"${nav3dPreferenceOn() ? " checked" : ""}></label>${typeof offline3dSettingHtml === "function" ? offline3dSettingHtml() : ""}</div>`;
}

// The name the flag is kept under: a walk is one for all of its stops. "" for anything that cannot be navigated to in 3D.
function nav3dKeyOf(selected = state.selected) {
  if (!selected) return "";
  if (selected.type === "walk") return `walk:${selected.walkId}`;
  if (!selected.item || !PLACES_MAP_VISITS.has(selected.type)) return "";
  const route = SELECTION_ROUTES.find(({ type }) => type === selected.type);
  return `${selected.type}:${route.toKey(selected.item)}`;
}

// A reached stop's target, made once: the same object, and so the same way, from one frame to the next.
const nav3dStopTargets = new WeakMap();
function nav3dReachedTarget(stop) {
  if (!nav3dStopTargets.has(stop)) nav3dStopTargets.set(stop, walkStopNavTarget(stop));
  return nav3dStopTargets.get(stop);
}
// The destination's town and the walker's way from any town are asked for in every frame, and worked out once for each position.
const nav3dThere = { towns: null, lon: NaN, lat: NaN, town: null };
const nav3dWalker = { towns: null, lon: NaN, lat: NaN, metres: 0 };
function nav3dTownOf(towns, lon, lat) {
  const at = nav3dThere;
  if (at.towns !== towns || at.lon !== lon || at.lat !== lat) {
    at.towns = towns; at.lon = lon; at.lat = lat;
    at.town = townForPoint(towns, lon, lat);
  }
  return at.town;
}

// Where the 3D map would take the reader now: { item, slug, id }, or null where that is nowhere on a town's land. On a walk it is the
// open stop: the one being walked to, or, while navigation is on, the one just reached.
function nav3dDestination() {
  const { selected } = state;
  const key = nav3dKeyOf(selected);
  if (!key || !loadedTowns()) return null;
  let { item } = selected;
  let id = `${selected.type === "landmark" ? "" : `${selected.type}:`}${key.slice(selected.type.length + 1)}`;
  if (selected.type === "walk") {
    const { stopIndex, walkId } = selected;
    if (!Number.isInteger(stopIndex) || selected.complete) return null;
    item = selectedCompassTarget();
    const walk = !item && nav3d.key === key ? loadedWalkById(walkId) : null;
    if (walk && walk.stops[stopIndex] && walkProgressOf(walk).reached.includes(stopIndex)) item = nav3dReachedTarget(walk.stops[stopIndex]);
    id = `walkstop:${walkId}:${stopIndex}`;
  }
  if (!item || !Number.isFinite(item.longitude) || !Number.isFinite(item.latitude)) return null;
  const town = nav3dTownOf(loadedTowns(), item.longitude, item.latitude);
  return town ? { item, slug: town.slug, id } : null;
}

// Whether the walker is where the 3D map can show them: on or near a town's land, with some way between leaving and coming back.
// Not before the towns are in: 3D comes when they are.
function nav3dWalkerIn() {
  const towns = loadedTowns();
  if (!towns || !state.userLocation) return false;
  const { longitude, latitude } = state.userLocation;
  const at = nav3dWalker;
  if (at.towns !== towns || at.lon !== longitude || at.lat !== latitude) {
    at.towns = towns; at.lon = longitude; at.lat = latitude;
    at.metres = townForPoint(towns, longitude, latitude) ? 0 : Math.min(...towns.map((town) => placesMapToBorder(town, latitude, longitude)));
  }
  nav3d.walkerAway = at.metres > (nav3d.walkerAway ? NAV_3D_BACK_METRES : NAV_3D_LEAVE_METRES);
  return !nav3d.walkerAway;
}

// Navigation is on, for what is open.
function nav3dOn() { return Boolean(nav3d.key) && nav3d.key === nav3dKeyOf() && nav3dEnabled(); }

// Whether the way there can be shown in 3D as things stand: the reader is given directions, from somewhere the 3D map has.
function nav3dReachable() { return canGuideToPlaces() && nav3dWalkerIn(); }

// Whether navigation has the 3D map take what is open (placesMapNavigates, js/places-map.js).
function nav3dFor(picked = state.selected) { return picked === state.selected && nav3dOn() && nav3dReachable(); }

function nav3dStart() {
  const key = nav3dKeyOf();
  if (!key || !nav3dEnabled()) return;
  Object.assign(nav3d, { key, walkerAway: false });
  nav3dSayNothing();
  // A fetch of the engine that failed before is made again.
  const s = placesMap3d;
  if (s.again) Object.assign(s, { script: null, again: false });
  Object.assign(s, { noScript: false, lost: null });
  // Following: a map turned or moved by hand is the reader's again.
  dropUserHeading();
  endFreePan();
  clearManualCameraOverride();
  nav3dChanged();
}

function nav3dStop() {
  if (!nav3d.key) return;
  Object.assign(nav3d, { key: "", walkerAway: false });
  nav3dChanged();
}

function nav3dChanged() {
  requestDraw();
  placesMapSchedule();
  syncLocationButton();
  nav3dTell();
}

// Whether the 3D map that navigation asks for cannot be had: then the alert is all that is said of it (nav3dSay).
function nav3dNotHad() {
  const s = placesMap3d;
  return Boolean(s.failed || s.lost?.startsWith("place:") || placesMapNoEngine());
}

// Turns navigation off where what it was for has gone (placesMapSync asks before anything else).
function nav3dSync() {
  const key = nav3dKeyOf();
  // Settings, Search and the like are opened over it and closed again: the same place or walk is there afterwards.
  const behind = secondaryScreenActive() || state.searchScreenOpen;
  if (nav3d.failed && key !== nav3d.failed && !behind) nav3dSayNothing();
  if (nav3d.key) nav3dCheck(key, behind);
  nav3dTell();
}

function nav3dCheck(key, behind) {
  const s = placesMap3d;
  const over = state.selected?.type === "walk" && state.selected.complete;
  // The 3D map could not be had: the flat one stays, and says so once, on the screen that the way was for.
  if (nav3dNotHad()) {
    if (behind || (key === nav3d.key && !over && !nav3dDestination())) return;
    const failed = nav3d.key;
    s.lost = null;
    nav3dSaid("flat", "");
    nav3dStop();
    if (key === failed && !over) nav3dSay(failed, !s.failed);
    return;
  }
  if (!nav3dPreferenceOn() || !placesMapShows()) { nav3dStop(); return; }
  if (!behind && (key !== nav3d.key || over)) nav3dStop();
}

// What a screen reader is told of the 3D map, in the polite status the ahead view's hint uses, each change once: a wait only when
// it is a real one.
const NAV_3D_WAIT_SAY_MS = 700;
let nav3dTold = "flat";
let nav3dTellTimer = 0;
function nav3dSaid(told, words) {
  clearTimeout(nav3dTellTimer);
  nav3dTellTimer = 0;
  if (nav3dTold === told) return;
  nav3dTold = told;
  if (words && els.aheadHintStatus) els.aheadHintStatus.textContent = words;
}
function nav3dTell() {
  if (secondaryScreenActive() || state.searchScreenOpen) return;
  const s = placesMap3d;
  if (nav3d.key && s.navKey === nav3d.key && s.mode.startsWith("place:")) nav3dSaid("showing", "3D map showing");
  else if (nav3dButtonState() === "nav-wait") {
    if (nav3dTold === "flat" && !nav3dTellTimer) nav3dTellTimer = setTimeout(() => {
      nav3dTellTimer = 0;
      // The moment that the 3D map takes to go, before it comes again, is no wait to tell of.
      if (nav3dButtonState() === "nav-wait" && !placesMapGoingOff()) nav3dSaid("loading", "Loading the 3D map");
    }, NAV_3D_WAIT_SAY_MS);
  } else nav3dSaid("flat", nav3d.failed || (nav3d.key && nav3dNotHad()) ? "" : "Flat map");
}

// On the 3D town the camera turns with the reader, so the pointer button's side is chosen (`choose`) once they are facing one way
// for a moment, not in every frame: when navigation starts, when the panel changes what is in view, and at rest.
const NAV_3D_REST_MS = 600;
const NAV_3D_TURNED_DEGREES = 8;
let nav3dFaced = 0;
let nav3dFacedAt = 0;
let nav3dRestTimer = 0;
function nav3dAtRest(choose) {
  const heading = Number.isFinite(state.compassHeading) ? state.compassHeading : 0;
  if (Math.abs(shortestCompassDelta(nav3dFaced, heading)) > NAV_3D_TURNED_DEGREES) {
    nav3dFaced = heading;
    nav3dFacedAt = performance.now();
  }
  if (nav3dRestTimer) return;
  const wait = (ms) => {
    nav3dRestTimer = setTimeout(() => {
      const left = NAV_3D_REST_MS - (performance.now() - nav3dFacedAt);
      if (left > 0) { wait(left); return; }
      nav3dRestTimer = 0;
      choose();
    }, ms);
  };
  wait(NAV_3D_REST_MS);
}

// The 3D map is about to go from in front of what it was showing the way to: the flat map is put where it would be by now,
// following, before it is seen, for the panel as it is.
function nav3dSettleFlat() {
  const screen = walkScreen();
  if (selectedCompassTarget()) {
    if (selectedNavigationHeadingUpActive()) {
      state.headingUpEntryAnim = null;
      state.renderedNavigationHeading = normalizeDegrees(state.compassHeading);
      alignHeadingUpNavigationViewport({ force: true });
      updateHeadingUpCanvasRotationTransform();
    } else ensureUserAndSelectionVisible({ force: true, animate: false });
  } else if (screen) frameWalk(loadedWalkById(screen.walkId), screen.stopIndex, { animate: false, assumeInspectorOpen: false });
}

// What the pointer button is for while navigation is on, or null where it is as it always is (locationButtonState, js/nav.js).
function nav3dButtonState() {
  if (!nav3dOn() || secondaryScreenActive() || state.searchScreenOpen || state.townChoosing) return null;
  const screen = placesMapPlace();
  // Where 3D cannot be shown, with the walker out of range or the destination off the towns' land, navigation can still be
  // turned off. Without a real fix on the map, or before the towns are in, the button is the usual one.
  if (!screen) {
    const { selected } = state;
    const heading = selected.type !== "walk" || (Number.isInteger(selected.stopIndex) && !selected.complete);
    return heading && !state.freePan && loadedTowns() && canGuideToPlaces() && !(nav3dDestination() && nav3dWalkerIn()) ? "nav-stop" : null;
  }
  const s = placesMap3d;
  if (s.map && s.mode.startsWith("place:")) return s.mode === screen && s.away ? "nav-back" : "nav-flat";
  // On its way, over a flat map that stays usable: a reader who has moved it gets the way back first.
  return state.freePan ? null : "nav-wait";
}

// Whether a map that is following the reader offers 3D.
function nav3dOffered() {
  // Not over a place that is only looked at: the walking chip sets off first.
  return !nav3dOn() && nav3dEnabled() && Boolean(state.selected && selectedCompassTarget() && nav3dDestination()) && nav3dReachable()
    && (walkScreen() || !placesMapPlace());
}

// The stop being walked to, on the 3D town, where the 2D map has its walk's pins (drawRaisedTownPins, js/renderer.js).
function nav3dDrawStop(ctx) {
  const screen = walkScreen();
  const walk = screen && loadedWalkById(screen.walkId);
  const stop = walk && walk.stops[screen.stopIndex];
  if (!stop || !placesMap3d.mode.startsWith("place:")) return;
  const dpr = pixelRatio();
  const done = walkProgressOf(walk).reached.includes(screen.stopIndex);
  const item = curatedWalkJourneyPins(walk)?.items.find((entry) => entry.kind === "stop" && entry.stopIndex === screen.stopIndex);
  drawWalkPin(ctx, placesMapToScreen(projectLonLat(stop.lon, stop.lat)), 17 * dpr, done, dpr, 16 * dpr, done ? "✓" : String(item ? item.number : screen.stopIndex + 1));
}

function nav3dSayNothing() {
  nav3d.failed = "";
  document.getElementById("nav3dNotice")?.remove();
}

function nav3dSay(key, again) {
  nav3dSayNothing();
  nav3d.failed = key;
  const notice = uiEl("div", "beta-notice-toast", { id: "nav3dNotice", role: "alert" });
  const text = uiEl("p", "beta-notice-toast-text");
  text.textContent = `The 3D map didn't load, so the map is staying flat.${again ? " Tap 3D to try again." : ""}`;
  const actions = uiEl("div", "beta-notice-toast-actions");
  const dismiss = uiEl("button", "onboarding-skip-btn", { type: "button" });
  dismiss.textContent = "Dismiss";
  dismiss.addEventListener("click", () => {
    const focused = document.activeElement === dismiss;
    nav3dSayNothing();
    if (focused) (els.recentreMapButton.hidden ? els.canvas : els.recentreMapButton).focus({ preventScroll: true });
  });
  actions.append(dismiss);
  notice.append(text, actions);
  document.body.append(notice);
}
