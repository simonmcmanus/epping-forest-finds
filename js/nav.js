// Walking-radius is a continuous minutes value (both the Settings slider and the Nearby
// view's pinch gesture set it directly -- neither snaps to a fixed stop anymore).

// The floor's fallback when there is nothing real to measure against -- not a limit on how far
// in the user can go. A highlighted location closer than a minute's walk lowers the floor all
// the way to WALKING_RADIUS_TIGHT_MIN_MINUTES, so the ring (and the camera fitted to it) keeps
// closing in on it; the map used to stop a minute out however close the thing being walked to
// was, which on a phone meant standing next to a tree looking at a 200 m-wide circle.
const WALKING_RADIUS_MIN_MINUTES = 1;
const WALKING_RADIUS_MAX_MINUTES = 60;

// The tightest radius any origin can reach: ~21 m at the shared 5 km/h assumption. Close enough
// to stand over a single find, far enough that the ring is still a circle with map around it
// rather than a camera buried in one pin.
const WALKING_RADIUS_TIGHT_MIN_MINUTES = 0.25;

// The grid radius values snap to. Half a minute reads as stepless across most of the 1-30 min
// range, but below a minute it is a third of everything left, so sub-minute radii step by a
// quarter minute (15 seconds) instead.
const WALKING_RADIUS_STEP_MINUTES = 0.5;
const WALKING_RADIUS_FINE_STEP_MINUTES = 0.25;

// How far past the single nearest real item (see walkingRadiusFloorMinutes) the floor sits,
// so that item settles clearly inside the drawn ring instead of sitting right on its edge.
const WALKING_RADIUS_FLOOR_BUFFER = 1.15;

// The walking-radius floor, in minutes, below which the Nearby view would show nothing --
// derived from whichever real item (tree/cow/path/landmark, respecting active filters; same
// priority nearestFallbackEntriesForActiveFilter (index.html) uses for the "nothing in radius"
// list fallback) sits closest to origin. Falls back to WALKING_RADIUS_MIN_MINUTES when there's
// no origin yet, or nothing to measure against (e.g. an empty dataset).
//
// A real nearest item is what licenses going below that fallback: the floor tracks it down to
// WALKING_RADIUS_TIGHT_MIN_MINUTES, so a find seconds away can be zoomed right in on, while an
// origin with nothing to measure still can't be squeezed below a minute of empty ground.
function walkingRadiusFloorMinutes(origin) {
  if (!origin) return WALKING_RADIUS_MIN_MINUTES;
  const nearest = nearestFallbackEntriesForActiveFilter(origin.latitude, origin.longitude)[0];
  if (!nearest) return WALKING_RADIUS_MIN_MINUTES;
  const floorMinutes = metresToWalkingMinutes(nearest.metres * WALKING_RADIUS_FLOOR_BUFFER);
  return clamp(floorMinutes, WALKING_RADIUS_TIGHT_MIN_MINUTES, WALKING_RADIUS_MAX_MINUTES);
}

// Inverse of walkingDistanceToMetres (index.html) -- kept in sync with its 5 km/h assumption.
function metresToWalkingMinutes(metres) {
  return metres * 60 / 5000;
}

// The step a given radius snaps to (see the constants above).
function walkingMinutesStep(minutes) {
  return minutes < 1 ? WALKING_RADIUS_FINE_STEP_MINUTES : WALKING_RADIUS_STEP_MINUTES;
}

// Rounds a continuous walking-radius value onto that grid: fine enough to feel stepless while
// dragging the Settings slider (a native `<input type="range">`, which needs a `step`), coarse
// enough to avoid floating-point noise in the overview cache key (see
// overviewItemsForActiveFilter, index.html).
function roundWalkingMinutes(minutes) {
  const step = walkingMinutesStep(minutes);
  return Math.round(minutes / step) * step;
}

// Same grid, rounded up. Used wherever a value has to stay at or above a floor after snapping --
// the Settings slider's min attribute, and the automatic grow-back below -- since rounding to
// nearest could otherwise land just under the floor it was derived from. The epsilon keeps a
// value already exactly on the grid from being pushed up a whole step by binary rounding noise.
function ceilWalkingMinutes(minutes) {
  const step = walkingMinutesStep(minutes);
  return Math.ceil(minutes / step - 1e-9) * step;
}

// True while the town's centre stands in for the reader: no real location shared yet, or too far from the forest to walk it.
function townCentreStandInInForce() {
  return !hasRealLocation() || isFarFromForest();
}

// The effective centre for everything the Nearby view shows (walking-radius circle, nearest-
// item list, overview camera fit): state.nearbyAnchor when the user has tapped outside the
// radius to browse another spot, otherwise the real GPS fix. Deliberately NOT used by the
// "You" dot, the compass, or real navigation-to-a-selection -- those always reflect where the
// user actually is.
function nearbyOrigin() {
  if (state.nearbyAnchor) return state.nearbyAnchor;
  // A town category measures from the town centre until the reader shares a real location (and always when
  // they are far from the forest): the same stand-in idea as High Beach, with the town as the centre.
  const townScope = typeof townFrameScope === "function" ? townFrameScope() : null;
  if (townScope && townCentreStandInInForce()) return townStandIn(townScope.town);
  return isFarFromForest() ? highBeachStandIn() : state.userLocation;
}

// Beyond this from the forest boundary (15 minutes on foot) a visitor is "far": the map and Nearby
// show the forest from High Beach, and nothing tries to walk them to a place.
const FAR_FROM_FOREST_METRES = 1250;

// The furthest any part of the forest land outline is from the High Beach stand-in (its south-western
// end, about 12.75 km away). A real fix beyond this plus FAR_FROM_FOREST_METRES is far even before the
// outline has loaded (isFarFromForestFix, js/app.js). Data invariant guarded by a unit test.
const FOREST_OUTLINE_REACH_FROM_HIGH_BEACH_METRES = 13000;

// True when a real, shared fix sits well outside the forest. state.farFromForest is kept current by
// updateFarFromForest (js/app.js) on every fix and when the forest outline lands.
function isFarFromForest() {
  return Boolean(state.farFromForest) && hasRealLocation();
}

// A real reader too far to walk to anything here: far from the forest, or off the map. No walking time or distance is shown to them.
function tooFarToWalk() {
  return hasRealLocation() && (isFarFromForest() || (Boolean(state.bounds) && visitorOffMap()));
}

// Nearby is what lies within a walk of the reader, so for one far from the forest it has nothing to show: no list, no pins, no
// framing of High Beach. A spot they chose on the map, a town, the Places map, the walks pages and the /nearby/<category>/
// landings (public pages, reached from search engines) are about places, and stay.
function nearbyTooFar() {
  return isFarFromForest() && !state.nearbyAnchor && !state.clusterExpanded && !state.townChoosing && !walksPageShowing() && !townCategoryContext() && !isNearbyCategoryLandingPath();
}

// How far past the map's edge a fix must be before a visitor who was on the map counts as having left it, so a
// stationary fix wandering across the edge does not flip directions (and a camera recentre) every second.
// Coming back needs only to be inside the edge.
const ON_MAP_LEAVE_MARGIN_METRES = 60;

// The fix the gate is judged from: the latest one the device delivered. Between fixes the smoothing glide
// eases state.userLocation towards it, and the gate must not change mid-glide without a recentre.
function gateFixPoint() {
  const raw = state.rawUserLocation;
  if (state.locationGlide && raw && raw.point) return raw.point;
  return state.userLocation && state.userLocation.point;
}

// The one on-map judgement for a point, used by every path that sets state.userInMapArea. A visitor who was
// guided (state.guidingSeen) stays on the map until the point is ON_MAP_LEAVE_MARGIN_METRES past its edge.
function pointOnMap(point) {
  if (!point) return false;
  if (pointInsideBounds(point, state.bounds)) return true;
  if (state.guidingSeen !== true || !state.bounds) return false;
  const metresPerDegree = 111320 * Math.cos(unprojectPoint(point).latitude * Math.PI / 180);
  return pointInsideBounds(point, state.bounds, ON_MAP_LEAVE_MARGIN_METRES / metresPerDegree);
}

// True when a real fix lies on the map. Judged from the fix and state.bounds directly, so it is current
// whatever last moved either (a fix, the bounds landing after the fix); state.userInMapArea is the same value
// cached for the renderer and set by every fix path (updateFarFromForest, js/app.js, is the one that recentres).
function visitorOnMap() {
  return hasRealLocation() && pointOnMap(gateFixPoint());
}

// True when a real fix lies outside the map. Off the map a picked place is only focused.
function visitorOffMap() {
  return hasRealLocation() && !visitorOnMap();
}

// Whether the app may give directions (route line, compass arrow, walk chip, keep-awake): needs a
// real fix that is on the map. Off the map a picked place is only focused: no route, no compass
// turn, no High Beach framing. (The far-from-the-forest notice is a separate, distance-based flag.)
function canGuideToPlaces() {
  return visitorOnMap();
}

// DEFAULT_LOCATION as a location object, for Nearby while the visitor is far from the forest.
// Rebuilt only if the projection changes the point, so identity stays stable between calls.
let _highBeachStandIn = null;
function highBeachStandIn() {
  const point = projectLonLat(DEFAULT_LOCATION.longitude, DEFAULT_LOCATION.latitude);
  if (!_highBeachStandIn || _highBeachStandIn.point.x !== point.x || _highBeachStandIn.point.y !== point.y) {
    _highBeachStandIn = { latitude: DEFAULT_LOCATION.latitude, longitude: DEFAULT_LOCATION.longitude, accuracy: null, point, isDefault: true };
  }
  return _highBeachStandIn;
}

// A town's centre as a location object, for a town category before the reader has a real fix. Rebuilt only if the
// town or the projection changes the point, so identity stays stable between calls.
let _townStandIn = null;
function townStandIn(town) {
  const point = projectLonLat(town.centre.lon, town.centre.lat);
  if (!_townStandIn || _townStandIn.slug !== town.slug || _townStandIn.point.x !== point.x || _townStandIn.point.y !== point.y) {
    _townStandIn = { latitude: town.centre.lat, longitude: town.centre.lon, accuracy: null, point, isDefault: true, slug: town.slug };
  }
  return _townStandIn;
}

// A real GPS fix never holds perfectly still -- even standing on one spot, especially under
// forest canopy, consecutive fixes wander by a few metres. overviewItemsForActiveFilter caches
// on the origin's raw coordinates and re-sorts its candidate lists whenever they change, so every
// such wobble re-scanned and regrouped the map -- visible as pins jumping while the phone sat still. This holds
// the origin used for that candidate selection fixed until the live fix has moved further than a
// real, deliberate distance away from it, so imperceptible GPS noise no longer reaches the
// pin/list selection at all.
let _stableNearbyOrigin = null;
const STABLE_NEARBY_ORIGIN_HYSTERESIS_METRES = 15;

function stableNearbyOrigin() {
  const origin = nearbyOrigin();
  if (!origin) {
    _stableNearbyOrigin = null;
    return null;
  }
  if (origin === _stableNearbyOrigin) return _stableNearbyOrigin;
  if (!_stableNearbyOrigin
      || distanceMetres(_stableNearbyOrigin.latitude, _stableNearbyOrigin.longitude, origin.latitude, origin.longitude) > STABLE_NEARBY_ORIGIN_HYSTERESIS_METRES) {
    _stableNearbyOrigin = origin;
  }
  return _stableNearbyOrigin;
}

// Search, Filter, Settings, and Report screens all show the map in the background and must
// present the same fixed "zoomed out to show all highlighted locations" view (see
// nearbyCameraFitPoints/ensureOverviewTargetsVisible in index.html and
// buildNearbyIconLookup in renderer.js).
function secondaryScreenActive() {
  return Boolean(
    (state.filterScreenOpen && !mapSetupModalActive())
    || state.searchScreenOpen
    || state.selected?.type === "settings"
    || state.selected?.type === "report"
    || state.selected?.type === "community"
  );
}

// state.selected is truthy for the Settings/Report pseudo-selections (type "settings"/
// "report") as well as for a real tree/landmark/etc selection, but overview-only rendering
// (the walking-radius ring, the browse-anchor marker and its cone, the off-ring user pointer)
// should stay visible for the pseudo-selections exactly as it does for plain overview/Filters
// -- only a real selection should hide it. Shared by every such renderer.js draw so they can't
// drift out of sync with each other again (they did: the old ambient route lines used to check
// `state.selected` directly and hid themselves on Settings/Report).
function hasRealSelection() {
  return Boolean(state.selected && !["settings", "report", "community"].includes(state.selected.type));
}

function refreshSettingsVersionDisplay() {
  // The background data sync (syncData in sw.js) caches newer map data without disturbing the
  // running session, so the only thing left to tell the user is that a reload will show it.
  const dataNote = document.getElementById("dataUpdateNote");
  if (dataNote) dataNote.hidden = !state.dataUpdateAvailable;

  const el = document.getElementById("appVersionDisplay");
  if (el && state.swVersion) el.textContent = state.swVersion;
  renderAppUpdateStatus();
  renderOfflineSaveStatus();
}

// The Settings "Updates" line: what the app knows about a newer release right now, so nobody has to
// guess from a badge. Every place that learns something about a replacement worker sets it.
//   idle        nothing checked yet this session
//   checking    registration.update() is asking for a newer sw.js
//   current     that check found nothing newer
//   downloading a newer release is installing, or its waiting worker is fetching its map data
//   ready       fully downloaded; one restart away
//   failed      the check or the download did not complete
// Offline overrides idle/current/failed/checking in what is shown, since no check can run.
function setAppUpdateStatus(status) {
  state.appUpdateStatus = status;
  if (status === "current") state.appUpdateCheckedAt = Date.now();
  renderAppUpdateStatus();
  if (status === "downloading" || status === "ready") {
    newerAppCacheVersion().then((version) => {
      if (!version || state.appUpdateVersion === version) return;
      state.appUpdateVersion = version;
      renderAppUpdateStatus();
    });
  }
}

// A release's install opens its own forest-finds-app-vN cache first thing, so the incoming version can
// be read from Cache Storage while it downloads. Compared with the version this page is running.
async function newerAppCacheVersion() {
  const number = (value) => {
    const match = /v(\d+)$/.exec(String(value || ""));
    return match ? Number(match[1]) : null;
  };
  const current = number(typeof APP_CACHE_VERSION === "string" ? APP_CACHE_VERSION : "");
  if (current === null || typeof caches === "undefined") return null;
  try {
    let newest = null;
    for (const key of await caches.keys()) {
      if (!/^forest-finds-(?:dev-)?app-/.test(key)) continue;
      const n = number(key);
      if (n !== null && n > current && (newest === null || n > newest)) newest = n;
    }
    return newest === null ? null : `v${newest}`;
  } catch {
    return null;
  }
}

function appUpdateStatusView() {
  const status = state.appUpdateStatus || "idle";
  const version = state.appUpdateVersion;
  const offline = !navigator.onLine && ["idle", "current", "failed", "checking"].includes(status);
  if (offline) {
    return { status: "offline", text: "You're offline. Updates are checked when you're back online.", label: "Check for updates", disabled: true };
  }
  switch (status) {
    case "checking":
      return { status, text: "Checking for updates…", label: "Checking…", disabled: true };
    case "current": {
      const time = new Date(state.appUpdateCheckedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      return { status, text: "You have the latest version.", checkedAt: `Checked at ${time}.`, label: "Check for updates", disabled: false };
    }
    case "downloading":
      return { status, text: `Downloading ${version ? `update ${version}` : "an update"}… You can keep using the app while it finishes.`, label: "Downloading…", disabled: true };
    case "ready":
      return { status, text: `${version ? `Update ${version}` : "An update"} has downloaded. Restart to start using it.`, label: "Restart now", disabled: false };
    case "failed":
      return { status, text: "Couldn't finish checking for updates. Your current app still works offline.", label: "Try again", disabled: false };
    default:
      return { status: "idle", text: "Updates are checked automatically while the app is open.", label: "Check for updates", disabled: false };
  }
}

// The update row's button is quiet until there is something to restart into, when it is the screen's primary action.
function appUpdateButtonClass(status) {
  return `button ${status === "ready" ? "" : "button-ghost "}button-small settings-btn`;
}

function appUpdateStatusHtml() {
  // No service worker (a native shell, an old browser) means no web update flow to report.
  if (serviceWorkerDisabled || !("serviceWorker" in navigator)) return "";
  const view = appUpdateStatusView();
  const checkedAt = view.checkedAt ? ` <span id="appUpdateCheckedAt">${escapeHtml(view.checkedAt)}</span>` : "";
  return `<div id="appUpdateStatus" class="settings-update" data-status="${view.status}">
        <p id="appUpdateStatusText" class="settings-description" role="status" aria-live="polite">${escapeHtml(view.text)}${checkedAt}</p>
        <button id="appUpdateButton" class="${appUpdateButtonClass(view.status)}" type="button"${view.disabled ? " disabled" : ""}>${view.label}</button>
      </div>`;
}

function renderAppUpdateStatus() {
  const container = document.getElementById("appUpdateStatus");
  if (!container) return;
  const view = appUpdateStatusView();
  container.dataset.status = view.status;
  const action = document.getElementById("appUpdateButton");
  if (action) action.className = appUpdateButtonClass(view.status);
  const text = document.getElementById("appUpdateStatusText");
  if (text) {
    text.textContent = view.text;
    if (view.checkedAt) {
      const checkedAt = document.createElement("span");
      checkedAt.id = "appUpdateCheckedAt";
      checkedAt.textContent = view.checkedAt;
      text.append(" ", checkedAt);
    }
  }
  const button = document.getElementById("appUpdateButton");
  if (button) {
    button.textContent = view.label;
    button.disabled = view.disabled;
    if (!button.dataset.bound) {
      button.dataset.bound = "1";
      button.addEventListener("click", () => {
        if (state.appUpdateStatus === "ready") applySwUpdate();
        else requestAppUpdateCheck({ force: true });
      });
    }
  }
}

// The red dot on the Settings tab is purely visual, so while it shows the tab also carries a
// description ("Update available") for screen readers. The tab keeps "Settings" as its name.
function flagSettingsUpdate() {
  const toggle = els.settingsToggle;
  if (!toggle) return;
  toggle.classList.add("has-update");
  let hint = document.getElementById("settingsUpdateHint");
  if (!hint) {
    hint = document.createElement("span");
    hint.id = "settingsUpdateHint";
    hint.hidden = true;
    hint.textContent = "Update available";
    toggle.appendChild(hint);
  }
  toggle.setAttribute("aria-describedby", "settingsUpdateHint");
}

function _markSwUpdateAvailable(waiting) {
  if (waiting) state.swWaiting = waiting;
  state.swUpdateAvailable = true;
  flagSettingsUpdate();
  setAppUpdateStatus("ready");
  refreshSettingsVersionDisplay();
  showUpdateBanner();
}

// One "update ready" prompt for everything that needs a reload: a downloaded app worker (which
// already carries its own data shell) and/or newer map data. It is only ever shown once the
// download has finished, so a single tap restarts into the complete new version. Community
// findings are applied to the open map live (COMMUNITY_UPDATED) and never need this.
function showUpdateBanner() {
  // The wording names what the restart brings: a new app version, or (data only) new map data.
  // An app update already carries its own data, so it wins once both are known.
  const [title, detail] = state.swUpdateAvailable
    ? ["Update ready", "Restart to load the latest version. It only takes a moment."]
    : ["New map data", "Restart to see the latest trees, paths and places."];
  const existing = document.getElementById("updateBanner");
  if (existing) {
    existing.querySelector(".update-banner-text strong").textContent = title;
    existing.querySelector(".update-banner-text span").textContent = detail;
    fillUpdateBannerVersions();
    return;
  }
  const banner = updateBannerEl(title, detail);
  banner.inert = true;
  document.body.appendChild(banner);
  fillUpdateBannerVersions();
  banner.querySelector("button").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    banner.dataset.restoreFocus = String(banner.contains(document.activeElement));
    button.disabled = true;
    button.textContent = "Restarting…";
    banner.inert = true;
    banner.classList.remove("is-visible");
    banner.classList.add("is-exiting");
    // Give the dismissal transition time to be seen before activation reloads the page, unless
    // the person has asked for motion to be reduced.
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!reducedMotion) await new Promise((resolve) => setTimeout(resolve, 220));
    banner.classList.add("is-dismissed");
    const started = (state.swWaiting || state.swUpdateAvailable) ? await applySwUpdate() : (location.reload(), true);
    if (!started) {
      button.disabled = false;
      button.textContent = "Restart";
      banner.classList.remove("is-exiting", "is-dismissed");
      requestAnimationFrame(() => {
        banner.inert = false;
        banner.classList.add("is-visible");
        if (banner.dataset.restoreFocus === "true") button.focus();
        delete banner.dataset.restoreFocus;
      });
    }
  });
  requestAnimationFrame(() => {
    banner.inert = false;
    banner.classList.add("is-visible");
  });
}

// The old and new release names, small and out of the way under the banner's detail line. The new
// name comes from the app cache the waiting worker has already filled; nothing is shown unless the
// two differ.
async function fillUpdateBannerVersions() {
  const line = document.getElementById("updateBannerVersions");
  if (!line) return;
  const current = typeof APP_CACHE_VERSION === "string" ? APP_CACHE_VERSION : "";
  let next = "";
  try {
    const keys = await caches.keys();
    const versionOf = (key) => (key.startsWith("forest-finds-app-") || key.startsWith("forest-finds-dev-app-")
      ? key.replace("forest-finds-", "").replace("app-", "")
      : "");
    next = keys.map(versionOf).find((version) => version && version !== current) || "";
  } catch {
    next = "";
  }
  line.textContent = current && next ? `${current} → ${next}` : "";
}

function resetUpdateBannerButton() {
  const button = document.getElementById("updateBannerButton");
  if (!button) return;
  const banner = document.getElementById("updateBanner");
  if (banner) {
    const restoreFocus = banner.dataset.restoreFocus === "true";
    delete banner.dataset.restoreFocus;
    banner.classList.remove("is-exiting", "is-dismissed");
    requestAnimationFrame(() => {
      banner.inert = false;
      banner.classList.add("is-visible");
      if (restoreFocus) banner.querySelector("button")?.focus();
    });
  }
  button.disabled = false;
  button.textContent = "Restart";
}

// Before announcing a waiting worker, let it finish its own data sync so the one restart brings
// the app and the map data together instead of a second "reload for new data" prompt after it.
// A failed or timed-out sync still announces the update: the worker's shell is complete either way.
const preparedWorkers = new WeakSet();

async function prepareWaitingUpdate(waiting) {
  // The same worker can be reported by registration, updatefound and a manual check at once.
  if (preparedWorkers.has(waiting)) return;
  preparedWorkers.add(waiting);
  // Recorded up front: the worker's own sync broadcasts DATA_UPDATED, which must not show the
  // banner (or send a tap down the plain-reload path) until this worker is ready to activate.
  state.swWaiting = waiting;
  // Browsers only compare sw.js bytes, so a worker of the release already running can be installed
  // and wait. That is not an update: activate it quietly and never announce it.
  if (await isSameReleaseWorker(waiting)) {
    activateSameReleaseSilently(waiting);
    return;
  }
  setAppUpdateStatus("downloading");
  await requestDataRefresh({ target: waiting, force: false });
  _markSwUpdateAvailable(waiting);
}

// Asks a worker which app release it carries. Resolves null when it cannot say (an older worker
// that ignores the question, a failed post, or no reply within the timeout).
function askWorkerVersion(worker, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const requestId = `version-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const container = navigator.serviceWorker;
    let timer;
    const finish = (version) => {
      clearTimeout(timer);
      try { container.removeEventListener?.("message", onMessage); } catch {}
      resolve(version);
    };
    const onMessage = (event) => {
      if (event.data?.type !== "VERSION" || event.data.requestId !== requestId) return;
      finish(typeof event.data.version === "string" ? event.data.version : null);
    };
    try {
      container.addEventListener("message", onMessage);
      timer = setTimeout(() => finish(null), timeoutMs);
      worker.postMessage({ type: "VERSION", requestId });
    } catch {
      finish(null);
    }
  });
}

async function isSameReleaseWorker(worker) {
  if (typeof APP_CACHE_VERSION !== "string" || !APP_CACHE_VERSION) return false;
  return (await askWorkerVersion(worker)) === APP_CACHE_VERSION;
}

// Tells a waiting worker to take over. It does so once the one in charge has nothing left to do, so the 3D map's save stops.
function tellToTakeOver(worker) {
  if (typeof offline3dHold === "function") offline3dHold();
  worker.postMessage({ type: "SKIP_WAITING" });
}

// The resulting controllerchange is the same release taking over, not news: the handler in
// setupPwa consumes this marker and shows nothing and reloads nothing.
let sameReleaseActivationTimer = null;

function clearSameReleaseActivation() {
  clearTimeout(sameReleaseActivationTimer);
  sameReleaseActivationTimer = null;
  state.swSameReleaseActivation = false;
}

function activateSameReleaseSilently(waiting) {
  if (state.swWaiting === waiting) state.swWaiting = null;
  clearSameReleaseActivation();
  state.swSameReleaseActivation = true;
  sameReleaseActivationTimer = setTimeout(clearSameReleaseActivation, 15000);
  try {
    tellToTakeOver(waiting);
  } catch {
    clearSameReleaseActivation();
  }
  if (["checking", "downloading"].includes(state.appUpdateStatus)) setAppUpdateStatus("current");
}

// A newer worker that is already installing: show it downloading, then hand it to
// prepareWaitingUpdate once installed. Only for an update -- a first install (no controller yet)
// is the app becoming available offline, not a new version.
const followedWorkers = new WeakSet();

function followInstallingWorker(installing) {
  if (!installing || !navigator.serviceWorker.controller || followedWorkers.has(installing)) return;
  followedWorkers.add(installing);
  setAppUpdateStatus("downloading");
  const onStateChange = () => {
    if (installing.state === "installed") {
      installing.removeEventListener("statechange", onStateChange);
      prepareWaitingUpdate(installing);
    } else if (installing.state === "redundant") {
      installing.removeEventListener("statechange", onStateChange);
      if (state.appUpdateStatus === "downloading") setAppUpdateStatus("failed");
    }
  };
  installing.addEventListener("statechange", onStateChange);
  onStateChange();
}

// The worker the registration is holding back, whether or not this page was told about it. A
// reload can find a replacement still waiting that no event on this page ever reported.
async function waitingWorkerOnRegistration() {
  if (serviceWorkerDisabled || !("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.waiting || null;
  } catch {
    return null;
  }
}

async function applySwUpdate() {
  // Restart must activate a waiting worker when one exists. Without this, a page that never
  // tracked the worker reloaded into the same release, found it still waiting, and showed the
  // banner again: the restart loop.
  if (!state.swWaiting) {
    const waiting = await waitingWorkerOnRegistration();
    if (waiting) state.swWaiting = waiting;
  }

  // The new release already controls this page (another tab restarted into it, or the browser
  // activated it) and nothing is waiting: it has its complete shell, so a plain reload is all that
  // is left.
  if (!state.swWaiting && state.swActivatedElsewhere) {
    location.reload();
    return true;
  }

  if (state.swWaiting) {
    const previousController = navigator.serviceWorker && navigator.serviceWorker.controller;
    state.swPendingReload = true;
    try {
      tellToTakeOver(state.swWaiting);
    } catch {
      state.swWaiting = null;
      state.swPendingReload = false;
      setAppUpdateStatus("failed");
      return;
    }
    // controllerchange normally reloads the page. Keep a long safety net for browsers that do
    // not deliver controllerchange after a worker has already finished installing; this path is
    // only reachable after the complete replacement worker was downloaded.
    setTimeout(() => {
      // A reload while the old worker is still controlling the page just serves the old shell
      // again, after which the same waiting worker shows this banner again. Only use the safety
      // net when the replacement is actually in control; otherwise leave the page usable and
      // let the person retry activation.
      const currentController = navigator.serviceWorker && navigator.serviceWorker.controller;
      if (currentController && currentController !== previousController) {
        location.reload();
        return;
      }
      state.swWaiting = null;
      state.swPendingReload = false;
      setAppUpdateStatus("failed");
      resetUpdateBannerButton();
      setRefreshStatus("The update could not be activated. Your current app is still safe.", { error: true });
    }, 10000);
    return true;
  }

  // The update marker can arrive through controllerchange without carrying the waiting
  // registration on some browsers. Never turn that marker into an unconditional reload:
  // downloadAppUpdate() must first produce a fully installed worker, otherwise an offline
  // refresh could strand the current page without a replacement shell.
  const waiting = await downloadAppUpdate();
  if (!waiting) {
    setRefreshStatus("No complete app update is ready. Your current offline app is still safe.", { error: true });
    return false;
  }
  return activateDownloadedAppUpdate(waiting);
}

// The three Settings refresh buttons, keyed by the part of the offline release they check.
// Refreshes keep the current cache until the replacement has been downloaded successfully.
const REFRESH_SCOPES = {
  data: { buttonId: "refreshDataButton" },
  app: { buttonId: "refreshAppButton" },
  all: { buttonId: "refreshAllButton" },
};

// The worker throttles actual network work to six hours, so this inexpensive foreground check
// can run often enough to retry a dropped connection and to notice a connection returning while
// the app is still open. It never runs while the document is hidden.
const BACKGROUND_DATA_SYNC_CHECK_INTERVAL_MS = 15 * 60 * 1000;
let backgroundDataSyncListenersBound = false;

function refreshScopeButtons() {
  return Object.keys(REFRESH_SCOPES)
    .map((scope) => document.getElementById(REFRESH_SCOPES[scope].buttonId))
    .filter(Boolean);
}

// Keeps the Settings refresh buttons (and their shared offline note) in sync with
// connectivity, both on first render and whenever the browser's online/offline
// events fire while Settings happens to be open.
function updateRefreshButtonsOnlineState() {
  const buttons = refreshScopeButtons();
  if (buttons.length === 0) return; // Settings screen isn't currently open
  const note = document.getElementById("refreshOfflineNote");
  const online = navigator.onLine;
  buttons.forEach((button) => {
    button.disabled = !online;
  });
  if (note) note.hidden = online;
  renderAppUpdateStatus();
}

function setRefreshStatus(message, { error = false } = {}) {
  const status = document.getElementById("refreshStatus");
  if (!status) return;
  status.textContent = message || "";
  status.hidden = !message;
  status.classList.toggle("error", Boolean(error));
}

function waitForInstallingWorker(registration, installing) {
  return new Promise((resolve) => {
    let timer = setTimeout(() => {
      installing.removeEventListener("statechange", onStateChange);
      resolve(null);
    }, 30000);

    function onStateChange() {
      if (installing.state === "installed") {
        clearTimeout(timer);
        installing.removeEventListener("statechange", onStateChange);
        resolve(registration.waiting || installing);
      } else if (installing.state === "redundant") {
        clearTimeout(timer);
        installing.removeEventListener("statechange", onStateChange);
        resolve(null);
      }
    }

    installing.addEventListener("statechange", onStateChange);
    onStateChange();
  });
}

// Checks for an app update without touching the current cache. A refresh is allowed to activate
// an app worker only after registration.update() has produced a fully installed waiting worker;
// an offline/failed check simply leaves the current app in place.
async function downloadAppUpdate() {
  if (serviceWorkerDisabled || !("serviceWorker" in navigator)) return null;
  let registration;
  try {
    // `ready` never resolves for a first install whose worker is still waiting. Refreshing an
    // old troubleshooting URL must not hang boot in that state, so inspect the registration
    // directly and treat an absent one as "no downloaded update".
    registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return null;
    if (!registration.waiting) await registration.update();
  } catch {
    return null;
  }

  if (registration.waiting) return registration.waiting;
  if (registration.installing) return waitForInstallingWorker(registration, registration.installing);
  return null;
}

function activateDownloadedAppUpdate(waiting) {
  if (!waiting) return false;
  state.swWaiting = waiting;
  state.swPendingReload = true;
  try {
    tellToTakeOver(waiting);
    return true;
  } catch {
    state.swWaiting = null;
    state.swPendingReload = false;
    return false;
  }
}

function requestDataRefresh({ target = null, force = true } = {}) {
  if (serviceWorkerDisabled || !("serviceWorker" in navigator)) return Promise.resolve(false);
  const controller = target || navigator.serviceWorker.controller;
  if (!controller) return Promise.resolve(false);

  const requestId = `refresh-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    // A complete repair includes the large road/building files and every tree chunk. Give a
    // healthy but mobile connection enough time, while still returning control if it disappears.
    let timer;
    const finish = (ok) => {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("message", onMessage);
      resolve(ok);
    };
    const onMessage = (event) => {
      if (event.data?.type !== "DATA_SYNC_COMPLETE" || event.data.requestId !== requestId) return;
      finish(event.data.ok === true);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    timer = setTimeout(() => finish(false), 120000);
    try {
      controller.postMessage({ type: "SYNC_DATA", force, requestId, badgeSizes: deviceBadgeSizes() });
    } catch {
      finish(false);
    }
  });
}

// Unregisters the service worker and deletes the app cache (plus the data cache for "Refresh both"),
// so the reload that follows fetches a fresh shell from the network.
async function clearCachedApp(includeData) {
  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  }
  if ("caches" in window) {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => /^forest-finds-(dev-)?app-/.test(name) || (includeData && name.startsWith("forest-finds-")))
      .map((name) => caches.delete(name)));
  }
}

// "Refresh data" downloads into the existing cache, then reloads. "Refresh app" and "Refresh both"
// clear the cached app (and, for both, the data after a complete data download) and then reload,
// so the page always restarts on a fresh copy.
async function refreshCachedState(scope) {
  if (!navigator.onLine) {
    updateRefreshButtonsOnlineState();
    return false;
  }

  const active = REFRESH_SCOPES[scope] && document.getElementById(REFRESH_SCOPES[scope].buttonId);
  refreshScopeButtons().forEach((button) => {
    button.disabled = true;
  });
  if (active) active.textContent = "Refreshing…";
  setRefreshStatus("");

  try {
    if (scope === "data" || scope === "all") {
      const dataReady = await requestDataRefresh();
      if (!dataReady) {
        setRefreshStatus("The latest data could not be downloaded. Your current offline map is still safe.", { error: true });
        return false;
      }
      if (scope === "data") {
        location.reload();
        return true;
      }
    }

    setRefreshStatus("Clearing the cache and restarting…");
    await clearCachedApp(scope === "all");
    location.reload();
    return true;
  } catch (error) {
    console.error(error);
    setRefreshStatus("Refresh failed; your current offline map is still safe.", { error: true });
    return false;
  } finally {
    refreshScopeButtons().forEach((button) => {
      button.disabled = false;
    });
    if (active && active.isConnected) active.textContent = scope === "data" ? "Refresh data" : scope === "app" ? "Refresh app" : "Refresh both";
    updateRefreshButtonsOnlineState();
  }
}

// Asks the active service worker to revalidate the cached map data out of band (syncData in
// sw.js). Called only while the map is visible and interactive, so freshness passes never compete
// with the render — the load itself is served entirely from cache, and any genuinely changed file
// lands quietly afterwards. The worker throttles this internally, so foreground checks are cheap.
// Safari clears a website's storage after seven days without a visit unless it was added to the Home
// Screen, which loses the offline map and the device id that holds a person's community points. A
// persisted origin is exempt. Chrome and Safari decide silently; Firefox asks with a permission prompt
// on first load, which is not worth showing for this, so it is skipped there.
function requestPersistentStorage() {
  const storage = navigator.storage;
  if (!storage || typeof storage.persist !== "function" || typeof storage.persisted !== "function") return;
  if (/Firefox\//.test(navigator.userAgent || "")) return;
  storage.persisted()
    .then((persisted) => (persisted ? null : storage.persist()))
    .catch(() => {});
}

// Waits for this page's own map downloads to reach the data cache first (mapDataHandOverSettled,
// js/loader.js): on a first visit the worker takes control mid-load, and its controllerchange would
// otherwise start a sync that downloads again every file the page is still fetching.
function requestBackgroundDataSync(options) {
  if (serviceWorkerDisabled || !("serviceWorker" in navigator)) return Promise.resolve();
  if (!navigator.onLine) { requestOfflineSaveStatus(); return Promise.resolve(); }
  const controller = navigator.serviceWorker.controller;
  if (!controller) return Promise.resolve(); // First load — nothing cached yet to refresh
  const settled = typeof mapDataHandOverSettled === "function" ? mapDataHandOverSettled() : Promise.resolve();
  return settled.then(() => {
    try {
      controller.postMessage({ type: "SYNC_DATA", force: Boolean(options && options.force), badgeSizes: deviceBadgeSizes() });
    } catch {}
    startOfflineSavePolling();
  });
}

// "Saved for offline": the worker counts what its own caches hold against what this device needs (SAVE_STATUS in
// sw.js), so the answer never depends on what this page happened to load. The badge sizes this screen can select
// are the only thing the page contributes. A walk or town badge is drawn from 18 up to 88 CSS px wide
// (badgeImageAttributes, js/categories.js), and the browser picks the smallest generated size that covers the
// drawn width at this screen's density. The display widths are read from badgeImageAttributes itself, so this list
// cannot drift from what the screens render.
const BADGE_DISPLAY_CLASSES = ["walk-card-app-icon", "walk-title-icon", "walk-panel-icon", "walk-next-icon", "walk-share-icon", "title-icon", "walk-place-shield-icon", "town-link-badge", ""];
function badgeDisplayWidths() {
  const widths = new Set();
  for (const className of BADGE_DISPLAY_CLASSES) {
    for (const src of ["/data/icons/walk-badges/probe.png", "/data/icons/town-probe-badge.png"]) {
      const px = /^(\d+)px$/.exec(badgeImageAttributes(src, className).sizes);
      if (px) widths.add(Number(px[1]));
    }
  }
  return [...widths];
}

function deviceBadgeSizes(density) {
  const sizes = typeof RESPONSIVE_BADGE_SIZES !== "undefined" ? RESPONSIVE_BADGE_SIZES : [96, 192, 384];
  const dpr = density || window.devicePixelRatio || 1;
  const picked = new Set(badgeDisplayWidths().map((width) => sizes.find((size) => size >= width * dpr) || sizes[sizes.length - 1]));
  return sizes.filter((size) => picked.has(size));
}

const OFFLINE_SAVED_TOAST_KEY = "ff-offline-saved-toast-v1";
const OFFLINE_SAVE_POLL_MS = 2500;
let offlineSavePollTimer = null;

function offlineSaveView() {
  const save = state.offlineSave;
  if (!save || Native.isNative) return null;
  if (save.complete) return { status: "complete", text: "Saved for offline" };
  if (!navigator.onLine) return { status: "offline", text: "Not saved for offline yet: connect to finish" };
  const percent = save.total > 0 ? Math.min(99, Math.floor((save.cached / save.total) * 100)) : 0;
  return { status: "saving", text: `Saving for offline… ${percent}%` };
}

function offlineSaveStatusHtml() {
  const view = offlineSaveView();
  return `<p id="offlineSaveStatus" class="settings-description" role="status" aria-live="polite" data-status="${view ? view.status : ""}"${view ? "" : " hidden"}>${view ? escapeHtml(view.text) : ""}</p>`;
}

function renderOfflineSaveStatus() {
  const row = document.getElementById("offlineSaveStatus");
  if (!row) return;
  const view = offlineSaveView();
  row.hidden = !view;
  row.dataset.status = view ? view.status : "";
  if (view && row.textContent !== view.text) row.textContent = view.text;
}

// The worker's answer (on request, and when a sync it was asked for finishes).
function setOfflineSaveStatus(data) {
  if (!data || !Number.isFinite(data.total)) return;
  const was = state.offlineSave?.complete;
  state.offlineSave = { cached: data.cached, total: data.total, complete: data.complete === true };
  renderOfflineSaveStatus();
  // The 3D map's base set waits for this.
  if (state.offlineSave.complete && !was && typeof offline3dSoon === "function") offline3dSoon();
  if (state.offlineSave.complete) {
    stopOfflineSavePolling();
    showOfflineSavedToastOnce();
  } else if (data.syncFinished === true) {
    // The sync ended and something still cannot be saved: no point asking again until the next sync.
    offlineSaveSyncGaveUp = true;
    stopOfflineSavePolling();
  }
}

function requestOfflineSaveStatus() {
  if (serviceWorkerDisabled || !("serviceWorker" in navigator) || Native.isNative) return;
  const controller = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (!controller) return;
  try { controller.postMessage({ type: "SAVE_STATUS", badgeSizes: deviceBadgeSizes() }); } catch {}
}

// Asks again every few seconds so Settings can show the percentage moving, but only while that is useful: the
// Settings row is on screen, the page is visible and online, the save is unfinished, and the worker has not said
// its sync finished with files it could not save (the last percentage then stays, and the next sync restarts this).
let offlineSaveSyncGaveUp = false;

function offlineSavePollingWanted() {
  if (state.offlineSave && state.offlineSave.complete) return false;
  if (offlineSaveSyncGaveUp || navigator.onLine === false) return false;
  if (document.visibilityState === "hidden") return false;
  const row = document.getElementById("offlineSaveStatus");
  return Boolean(row && row.isConnected);
}

function scheduleOfflineSavePoll() {
  if (offlineSavePollTimer || !offlineSavePollingWanted()) return;
  const tick = () => {
    offlineSavePollTimer = null;
    if (!offlineSavePollingWanted()) return;
    requestOfflineSaveStatus();
    scheduleOfflineSavePoll();
  };
  offlineSavePollTimer = setTimeout(tick, OFFLINE_SAVE_POLL_MS);
  if (offlineSavePollTimer && offlineSavePollTimer.unref) offlineSavePollTimer.unref();
}

// A sync was just asked for: learn where the save stands, and follow it while Settings is showing it.
function startOfflineSavePolling() {
  offlineSaveSyncGaveUp = false;
  requestOfflineSaveStatus();
  scheduleOfflineSavePoll();
}

// Settings opened, the page came back to the foreground, or the network returned: follow the save again.
function resumeOfflineSavePolling() {
  if (!offlineSavePollingWanted()) return;
  requestOfflineSaveStatus();
  scheduleOfflineSavePoll();
}

function stopOfflineSavePolling() {
  clearTimeout(offlineSavePollTimer);
  offlineSavePollTimer = null;
}

// The first time everything is saved on this device: one calm, non-blocking line in the update banner's card
// (a polite status, no action needed beyond closing it). Never again after that, in any later session.
function showOfflineSavedToastOnce() {
  if (Native.isNative || document.getElementById("offlineSavedBanner")) return;
  try {
    if (localStorage.getItem(OFFLINE_SAVED_TOAST_KEY)) return;
    localStorage.setItem(OFFLINE_SAVED_TOAST_KEY, "1");
  } catch { return; }
  const banner = offlineSavedBannerEl();
  document.body.appendChild(banner);
  // Never takes focus and never blocks: it fades out by itself, and the X closes it sooner.
  let autoCloseTimer = null;
  const close = () => {
    clearTimeout(autoCloseTimer);
    banner.classList.remove("is-visible");
    banner.classList.add("is-exiting");
    setTimeout(() => banner.remove(), 260);
  };
  banner.querySelector("button").addEventListener("click", close);
  autoCloseTimer = setTimeout(close, 8000);
  requestAnimationFrame(() => banner.classList.add("is-visible"));
}

// Browsers only look for a new sw.js on navigation (and at most daily), which an installed app that
// is resumed rather than reopened rarely does. Ask explicitly, throttled, whenever the app is
// visible; the check is one conditional request for sw.js and its two version files.
const APP_UPDATE_CHECK_MIN_INTERVAL_MS = 10 * 60 * 1000;
let swRegistration = null;
let lastAppUpdateCheckAt = 0;
let serviceWorkerDisabled = false;
// The pending registration of the worker, once setupPwa has asked for one. The loader waits on it before handing a first
// visit's downloads to the data cache: until it settles the browser knows of no registration to hand them to.
let serviceWorkerRegistering = null;

function isLocalDevelopmentHost() {
  // Browser tests explicitly opt back in so their service-worker scenarios can run against the
  // local server. Ordinary loopback development stays worker-free.
  return !window.__ENABLE_LOCAL_SERVICE_WORKER__
    && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(window.location.hostname);
}

async function disableLocalServiceWorker() {
  serviceWorkerDisabled = true;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch (error) {
    console.error("Could not unregister the local service worker", error);
  }
}

// force: the Settings "Check for updates" button, which skips the throttle.
async function requestAppUpdateCheck({ force = false } = {}) {
  if (serviceWorkerDisabled || state.swUpdateAvailable || !navigator.onLine || !("serviceWorker" in navigator)) return;
  // No controller yet means the first install is still making the app available offline: there
  // is no running release to update, and its installing worker is not "an update downloading".
  if (!navigator.serviceWorker.controller) return;
  if (["checking", "downloading"].includes(state.appUpdateStatus)) return;
  if (!force && Date.now() - lastAppUpdateCheckAt < APP_UPDATE_CHECK_MIN_INTERVAL_MS) return;
  let registration = swRegistration;
  if (!registration) {
    try { registration = await navigator.serviceWorker.getRegistration(); } catch {}
  }
  if (!registration) {
    if (force) setAppUpdateStatus("failed");
    return;
  }
  lastAppUpdateCheckAt = Date.now();
  setAppUpdateStatus("checking");
  try {
    await registration.update();
  } catch {
    setAppUpdateStatus("failed");
    return;
  }
  if (registration.installing) followInstallingWorker(registration.installing);
  else if (registration.waiting && navigator.serviceWorker.controller) prepareWaitingUpdate(registration.waiting);
  else if (state.appUpdateStatus === "checking") setAppUpdateStatus("current");
}

function setupBackgroundDataSync() {
  if (serviceWorkerDisabled) return;
  if (backgroundDataSyncListenersBound) return;
  backgroundDataSyncListenersBound = true;
  const syncWhenVisible = () => {
    if (document.visibilityState === "hidden") return;
    requestBackgroundDataSync();
    requestAppUpdateCheck();
  };
  document.addEventListener("visibilitychange", syncWhenVisible);
  window.addEventListener("online", syncWhenVisible);
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("controllerchange", syncWhenVisible);
  setInterval(syncWhenVisible, BACKGROUND_DATA_SYNC_CHECK_INTERVAL_MS);
  syncWhenVisible();
}

// The background sync found newer map data and has already cached it; it only becomes visible
// on the next load, so flag it the same way a pending app update is flagged.
function _markDataUpdateAvailable() {
  state.dataUpdateAvailable = true;
  flagSettingsUpdate();
  refreshSettingsVersionDisplay();
  if (!state.swWaiting || state.swUpdateAvailable) showUpdateBanner();
}

// Reads the app/data cache versions out of caches.keys() for the About screen and for bug
// reports (appVersion in index.html).
//
// The local dev server rewrites APP_CACHE_NAME to "forest-finds-dev-app-vN" (injectDevFlag in
// server.js) so local/tunnelled builds are identifiable. Matching only the production spelling
// meant appVer came back "" on every dev build, and the paired "app: X, data: Y" label then
// collapsed to the bare data version -- which reads as a wrong, stale app version (e.g. a lone
// "v3") rather than as a missing one. Match both spellings, and keep the "dev-" marker in the
// label so it stays obvious which build is being looked at.
function cacheVersionLabel(keys) {
  const nameFor = (kind) => (keys || []).find((key) => (
    key.startsWith(`forest-finds-${kind}-`) || key.startsWith(`forest-finds-dev-${kind}-`)
  )) || "";
  const versionFor = (kind) => {
    const name = nameFor(kind);
    return name ? name.replace("forest-finds-", "").replace(`${kind}-`, "") : "";
  };
  const appVer = versionFor("app");
  const dataVer = versionFor("data");
  return {
    appVer,
    dataVer,
    versionString: appVer && dataVer
      ? `app: ${appVer}, data: ${dataVer}`
      : appVer || dataVer || "",
  };
}

// The 3D map's files of a first visit are asked for before there is a worker to keep them. When it takes over they are asked
// for again, and it keeps them; the browser's own cache answers. One still on its way then is asked for when it has ended.
// The function returned is called at the takeover.
function placesFilesToKeep() {
  if (typeof PerformanceObserver !== "function") return () => {};
  const asked = new Set();
  let taken = 0;
  const keep = (url) => fetch(url).catch(() => {});
  const note = (entries) => {
    for (const { name, startTime } of entries) {
      if (!/\/(js\/places-map-3d\.js|data\/places-map\/)/.test(name) || asked.has(name) || (taken && startTime >= taken)) continue;
      asked.add(name);
      if (taken) keep(name);
    }
  };
  const observer = new PerformanceObserver((list) => note(list.getEntries()));
  observer.observe({ type: "resource", buffered: true });
  return () => {
    note(observer.takeRecords());
    taken = performance.now();
    asked.forEach(keep);
  };
}

// 3D view turned off: the copy of the engine goes, so that a release does not renew it (keepOptionalCode, sw.js).
async function forgetKeptPlacesEngine() {
  if (!("caches" in window)) return;
  for (const name of await caches.keys()) {
    if (/^forest-finds-(dev-)?app-/.test(name)) await (await caches.open(name)).delete("./js/places-map-3d.js", { ignoreSearch: true });
  }
}

function setupPwa() {
  // Inside the native shell the app and its data are bundled files: a cache-first worker in front
  // of them would be a second, stale copy with an update prompt that has nothing to wait on.
  // App updates come from the store there (spec-native.md "Versioning and the update story").
  const canUseServiceWorker = "serviceWorker" in navigator && !Native.isNative;
  if (canUseServiceWorker && isLocalDevelopmentHost()) {
    // A worker registered by an earlier local run can still serve the old app shell before this
    // code executes. Remove it as soon as the app loads; the next refresh then comes directly
    // from the dev server and sees edits immediately.
    disableLocalServiceWorker();
  }
  if (canUseServiceWorker && !isLocalDevelopmentHost()) {
    let _firstChange = !navigator.serviceWorker.controller;
    const keepPlacesFiles = _firstChange ? placesFilesToKeep() : null;

    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "DATA_UPDATED") _markDataUpdateAvailable();
      if (event.data?.type === "SAVE_STATUS") setOfflineSaveStatus(event.data);
    });

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (_firstChange) { _firstChange = false; keepPlacesFiles(); return; }
      if (state.swPendingReload) { location.reload(); return; }
      // Our own quiet activation is expected; consume the marker. A controller that reports a
      // different release is still news (another tab can activate one inside the window).
      const expected = state.swSameReleaseActivation;
      clearSameReleaseActivation();
      askWorkerVersion(navigator.serviceWorker.controller).then((version) => {
        if (version === APP_CACHE_VERSION || (expected && version === null)) return;
        state.swActivatedElsewhere = true;
        _markSwUpdateAvailable(null);
      });
    });

    serviceWorkerRegistering = navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
    serviceWorkerRegistering
      .then((reg) => {
        swRegistration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          prepareWaitingUpdate(reg.waiting);
        } else if (reg.installing) {
          followInstallingWorker(reg.installing);
        }
        reg.addEventListener("updatefound", () => followInstallingWorker(reg.installing));
        requestAppUpdateCheck();
      })
      .catch(console.error);

    navigator.serviceWorker.ready
      .then(() => caches.keys())
      .then(keys => {
        const { appVer, dataVer, versionString } = cacheVersionLabel(keys);
        state.swVersion = versionString;
        state.appCacheVersion = appVer;
        state.dataCacheVersion = dataVer;
        refreshSettingsVersionDisplay();
      })
      .catch(() => {});

    requestPersistentStorage();
  }

  // Inside the app shell the version is the store build's plus the data release it is showing,
  // since the two move independently there (spec-native.md "Versioning"). Bug reports carry it too.
  if (Native.isNative) {
    Native.appInfo().then((info) => {
      const dataVersion = Native.data && Native.data.activeVersion;
      const appVersion = info ? `${info.version} (${info.build})` : "";
      state.swVersion = [appVersion, dataVersion ? `data ${dataVersion}` : ""].filter(Boolean).join(" · ");
      refreshSettingsVersionDisplay();
    });
  }

  if (els.installButton) {
    els.installButton.hidden = true;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    showInstallButton(true);
  });

  window.addEventListener("appinstalled", () => {
    state.installPrompt = null;
    showInstallButton(false);
  });

  if (els.installButton) els.installButton.addEventListener("click", async () => {
    if (!state.installPrompt) return;
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    showInstallButton(false);
  });
}

// The Install button is offered only while the browser has a deferred install prompt to open.
function showInstallButton(visible) {
  if (!els.installButton) return;
  els.installButton.hidden = !visible;
  syncInspectorToolsVisibility();
}

function setupUiZoomLock() {
  // The map zooms itself, so the browser must not zoom the page under a pinch there. Everywhere else it may,
  // so small text can be enlarged. Safari's gesture events below are left blocked everywhere.
  const onMap = (node) => node === els.canvas || node === els.overlayCanvas;

  window.addEventListener("wheel", (event) => {
    if (event.ctrlKey && onMap(event.target)) event.preventDefault();
  }, { passive: false });

  document.addEventListener("gesturestart", (event) => event.preventDefault(), { passive: false });
  document.addEventListener("gesturechange", (event) => event.preventDefault(), { passive: false });
  document.addEventListener("gestureend", (event) => event.preventDefault(), { passive: false });

  document.addEventListener("touchmove", (event) => {
    if (event.touches.length > 1 && Array.from(event.touches).some((touch) => onMap(touch.target))) event.preventDefault();
  }, { passive: false });
}

function setupInteractions() {
  setupCompassListeners();
  setupVisibilityRecovery();
  if (typeof treeAlertsBoot === "function") treeAlertsBoot();
  setupResizeHandler();
  setupReportKeyboardAvoidance();
  setupNavHighlightPressFeedback();
  setupInspectorHandlers();
  setupInspectorDragResize();
  setupFilterPanelHandlers();
  setupSearchAndNavHandlers();
  setupRailPressGuards();
  setupRailScrollClose();
  setupMapCanvasHandlers();
}

// The tapped tab's icon springs up and back (css/inspector.css .nav-pulse). The class is released by the lift's own
// transitionend (plus a short hold, as in the approved prototype), not by a fixed timer from the tap: a slow frame or
// the screen switch cannot make it release mid-spring, and the pressed or active state never cuts it short. A timer is
// only the fallback for a lift that never runs. Not under reduced motion.
const NAV_PULSE_HOLD_MS = 40;
const NAV_PULSE_FALLBACK_MS = 3000;
function navPulseTab(tab) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  clearTimeout(tab._navPulseTimer);
  if (tab._navPulseEnd) tab.removeEventListener("transitionend", tab._navPulseEnd);
  const release = () => {
    clearTimeout(tab._navPulseTimer);
    tab._navPulseTimer = 0;
    tab.removeEventListener("transitionend", tab._navPulseEnd);
    tab._navPulseEnd = null;
    tab.classList.remove("nav-pulse");
  };
  tab._navPulseEnd = (event) => {
    if (event.propertyName !== "transform") return;
    tab.removeEventListener("transitionend", tab._navPulseEnd);
    clearTimeout(tab._navPulseTimer);
    tab._navPulseTimer = setTimeout(release, NAV_PULSE_HOLD_MS);
  };
  tab.addEventListener("transitionend", tab._navPulseEnd);
  tab.classList.add("nav-pulse");
  tab._navPulseTimer = setTimeout(release, NAV_PULSE_FALLBACK_MS);
}

function setupNavHighlightPressFeedback() {
  const nav = document.querySelector(".inspector-actions");
  if (!nav) return;
  const tabs = [els.nearbyToggle, els.exploreToggle, els.searchToggle, els.reportToggle, els.settingsToggle].filter(Boolean);
  tabs.forEach((tab) => {
    tab.addEventListener("pointerdown", (event) => {
      tab._navPointerType = event.pointerType;
      // Only the primary button pulses (touch and pen report 0); a right-click does not.
      if (event.button === 0) { tab._navPulsedByPointer = true; navPulseTab(tab); }
      if (!tab.classList.contains("screen-active")) previewNavScreenActive(tab);
    });
    // A keyboard or assistive-technology activation has no pointerdown; the pulse still plays once.
    // A pointer press already pulsed on pointerdown, however long it was held, so its click does not pulse again.
    tab.addEventListener("click", () => {
      if (tab._navPulsedByPointer) { tab._navPulsedByPointer = false; return; }
      // A click straight after a pointer gesture whose flag was already cleared (late click) must not restart a running pulse.
      if (tab.classList.contains("nav-pulse")) return;
      navPulseTab(tab);
    });
    // The tabs are real links, but a long press must not open the browser's link preview or context menu.
    // Only a touch or pen long press is cancelled; a mouse right-click and the keyboard menu keep
    // "Open in new tab" and "Copy link".
    tab.addEventListener("contextmenu", (event) => {
      if (tab._navPointerType === "touch" || tab._navPointerType === "pen") event.preventDefault();
    });
    // Cleared after the click and any contextmenu of this gesture have run, so a later keyboard use is unaffected.
    const endPointerGesture = () => setTimeout(() => { tab._navPointerType = ""; tab._navPulsedByPointer = false; }, 0);
    tab.addEventListener("pointerup", endPointerGesture);
    // A mouse press released elsewhere never reaches this tab's pointerup; leaving the tab ends the gesture too.
    tab.addEventListener("pointerleave", endPointerGesture);
    tab.addEventListener("lostpointercapture", endPointerGesture);
    tab.addEventListener("pointercancel", () => {
      endPointerGesture();
      tab.classList.remove("nav-pressing");
      nav._navHighlightPreviewTarget = null;
      const active = nav.querySelector(":scope > .screen-active");
      if (active) navHighlightPosition(active);
    });
  });
  document.addEventListener("pointerup", (event) => {
    const preview = nav._navHighlightPreviewTarget;
    if (!preview) return;
    const releasedInsidePreview = event.target === preview
      || (typeof preview.contains === "function" && preview.contains(event.target));
    // A normal pointerup on a tab is followed by click, which commits the preview. Keep it until
    // that click has run so asynchronous route handling cannot briefly snap the highlight back to
    // the old tab. A release outside the tab has no click to commit, so clear it immediately.
    if (!releasedInsidePreview) {
      preview.classList.remove("nav-pressing");
      nav._navHighlightPreviewTarget = null;
      const active = nav.querySelector(":scope > .screen-active");
      if (active) navHighlightPosition(active);
    }
  });
  document.addEventListener("pointercancel", () => {
    const preview = nav._navHighlightPreviewTarget;
    if (!preview) return;
    preview.classList.remove("nav-pressing");
    nav._navHighlightPreviewTarget = null;
    const active = nav.querySelector(":scope > .screen-active");
    if (active) navHighlightPosition(active);
  });
  const active = nav.querySelector(":scope > .screen-active");
  if (active) navHighlightPosition(active);
}

// iOS Safari doesn't shrink the layout viewport when the on-screen keyboard opens, so the
// `position: absolute; bottom: 10px` mobile inspector sheet (see css/map-ui.css) stays pinned
// behind the keyboard instead of moving with it. VisualViewport reports the actually-visible
// area, so we use it to shift the sheet above the keyboard. Scoped to the screens with a text
// input that can summon a keyboard: the Report screen and the Search screen (Settings uses a
// <select>, Filter has no text input).
//
// Report keeps its fixed-height sheet. Search temporarily compacts its sheet into the visible
// viewport, reserving a map strip and leaving the reader's saved height untouched.
let searchKeyboardCommitted = false;
const REPORT_KEYBOARD_INSET_MIN_PX = 40; // ignore sub-keyboard-sized viewport jitter (e.g. browser chrome show/hide)

function setupReportKeyboardAvoidance() {
  if (!window.visualViewport) return;
  window.visualViewport.addEventListener("resize", handleReportViewportChange);
  window.visualViewport.addEventListener("scroll", handleReportViewportChange);
  // iOS Safari can close the keyboard without a final visualViewport event (or fire it before the
  // layout settles), leaving the sheet raised and the map canvas at its keyboard-open height. When a
  // text field loses focus, re-read the viewport once the keyboard has had time to animate away.
  document.addEventListener("focusout", (event) => {
    if (!event.target?.matches?.("#mapSearchInput, #mapTagInput, #reportDetails")) return;
    if (!els.inspector?.classList.contains("keyboard-avoiding")) return;
    retryReportViewportAfterEditing();
  });
}

// Done may arrive after the focusout retries have already run (a slow pointer-up or a busy main thread).
// Read again after that explicit action, but never let an old retry disturb a newly focused text editor.
function retryReportViewportAfterEditing() {
  if (!els.inspector?.classList.contains("keyboard-avoiding")) return;
  [0, 350].forEach((delay) => setTimeout(() => requestAnimationFrame(() => {
    if (document.activeElement?.matches?.("#mapSearchInput, #mapTagInput, #reportDetails")) return;
    handleReportViewportChange();
  }), delay));
}

function handleReportViewportChange() {
  if (!els.inspector) return;
  if (!(state.selected?.type === "report" || state.selected?.type === "community") && !state.searchScreenOpen) {
    clearReportKeyboardInset();
    return;
  }
  const viewport = window.visualViewport;
  const inset = Math.max(0, window.innerHeight - (viewport.height + viewport.offsetTop));
  const searchEditing = state.searchScreenOpen && isBottomSheetLayout()
    && (["mapSearchInput", "mapTagInput"].includes(document.activeElement?.id) || els.inspector.classList.contains("search-keyboard-editing"))
    && (viewport.scale === undefined || Math.abs(viewport.scale - 1) < 0.01)
    && window.innerHeight - viewport.height >= REPORT_KEYBOARD_INSET_MIN_PX;
  if (searchEditing) {
    const wasEditing = els.inspector.classList.contains("search-keyboard-editing");
    els.inspector.style.setProperty("--search-visual-height", `${viewport.height}px`);
    els.inspector.style.setProperty("--keyboard-inset", `${inset}px`);
    els.inspector.classList.add("keyboard-avoiding", "search-keyboard-editing");
    els.inspectorActions?.classList.add("search-keyboard-obscured");
    if (!wasEditing) {
      const scroll = els.inspector.querySelector(".inspector-scroll");
      if (scroll) scroll.scrollTop = 0;
    }
    _overlapRectCache = undefined;
    forgetPanVisibleRect();
    scheduleSearchKeyboardFit();
    requestDraw();
    return;
  }
  if (els.inspector.classList.contains("search-keyboard-editing")) clearReportKeyboardInset();
  // A short visual viewport from zooming or chrome alone is not a Search keyboard.
  if (state.searchScreenOpen) { clearReportKeyboardInset(); return; }
  if (inset < REPORT_KEYBOARD_INSET_MIN_PX) {
    clearReportKeyboardInset();
    return;
  }
  els.inspector.style.setProperty("--keyboard-inset", `${inset}px`);
  els.inspector.classList.add("keyboard-avoiding");
  const detailsInput = document.getElementById("reportDetails");
  if (detailsInput && document.activeElement === detailsInput) {
    detailsInput.scrollIntoView({ block: "nearest" });
  }
}

function clearReportKeyboardInset() {
  if (!els.inspector || !els.inspector.classList.contains("keyboard-avoiding")) return;
  const wasSearchEditing = els.inspector.classList.contains("search-keyboard-editing");
  // The last visual-viewport event can jump straight from a partly closed
  // keyboard to the full window. Settle the final numeric editing height
  // while transitions are still disabled, then remove the editing class:
  // otherwise the ordinary 420ms height transition briefly overshoots the
  // resting top before sliding back up.
  const visual = window.visualViewport;
  if (wasSearchEditing && visual && window.innerHeight - visual.height < REPORT_KEYBOARD_INSET_MIN_PX
      && (visual.scale === undefined || Math.abs(visual.scale - 1) < 0.01)) {
    els.inspector.style.setProperty("--search-visual-height", `${window.innerHeight}px`);
    els.inspector.style.setProperty("--keyboard-inset", "0px");
    els.inspector.getBoundingClientRect();
  }
  const hadDoneFocus = document.activeElement?.id === "mapSearchDone"
    || (searchKeyboardCommitted && document.activeElement === document.body);
  searchKeyboardCommitted = false;
  els.inspector.classList.remove("keyboard-avoiding", "search-keyboard-editing");
  els.inspector.style.removeProperty("--keyboard-inset");
  els.inspector.style.removeProperty("--search-visual-height");
  els.inspectorActions?.classList.remove("search-keyboard-obscured");
  if (wasSearchEditing && state.searchScreenOpen) {
    syncSearchTagLookup({ collapse: true });
    if (hadDoneFocus) {
      els.inspectorTitle.tabIndex = -1;
      els.inspectorTitle.focus({ preventScroll: true });
    }
    scheduleSearchKeyboardFit();
  }
  // The stage may have been measured while the keyboard was up and no window resize follows on iOS,
  // so re-measure the canvas now that the sheet is back in place. Only the size and a redraw: a
  // refit here would override the framing of a place the user just opened from the search results.
  requestAnimationFrame(() => {
    resizeCanvas();
    requestDraw();
  });
}

// The width at the last resize: a touch screen's keyboard and browser toolbars change the height alone.
let lastStageWidth = window.innerWidth;

function setupResizeHandler() {
  window.addEventListener("resize", refreshStageLayout);
}

function refreshStageLayout() {
  const widthChanged = window.innerWidth !== lastStageWidth;
  lastStageWidth = window.innerWidth;
  const activeNavTab = document.querySelector(".inspector-actions > .screen-active");
  if (activeNavTab) navHighlightPosition(activeNavTab);
  resizeCanvas();
  if (state.bounds) {
    // A resize or rotation part-way through a camera move does not cut it, and one under the reader's finger waits for
    // it to lift: the map is fitted to its new room afterwards.
    if (state.viewportAnimationTo != null || state.dragging || state.activePointers.size) refitStageOnceLanded(widthChanged);
    else refitStageCamera(widthChanged);
  }
  requestDraw();
}

let stageRefitFrame = null;
let stageRefitWidthChanged = false;

function refitStageOnceLanded(widthChanged) {
  stageRefitWidthChanged = stageRefitWidthChanged || widthChanged;
  if (stageRefitFrame != null) return;
  const retry = () => {
    if (selectionCameraTransitionActive() || state.dragging || state.activePointers.size) {
      stageRefitFrame = requestAnimationFrame(retry);
      return;
    }
    stageRefitFrame = null;
    const rotated = stageRefitWidthChanged;
    stageRefitWidthChanged = false;
    refitStageCamera(rotated);
    requestDraw();
  };
  stageRefitFrame = requestAnimationFrame(retry);
}

// The camera's answer to a stage of a new size: one eased move, made at once with reduced motion. A still map is eased
// too, because its screen may be about to move (a town still loading), and fitting it outright would be that move cut
// short. A panned map is never eased: an animated fit is the camera going back, which would end the pan.
function refitStageCamera(widthChanged) {
  const eased = !prefersReducedMotion() && !state.freePan;
  // A window resize frames the towns map again, so it is no longer where the reader put it.
  if (state.townChoosing) state.townsCameraMoved = false;
  if (walkScreen() && !(state.selected && state.selected.navTarget)) {
    // A walk's frame is the whole route in the room the sheet leaves, so a resize (rotation, window) refits it,
    // unless the reader has moved the map: it stays where they put it.
    if (!walkMapExplored()) frameWalk(loadedWalkById(state.selected.walkId), null, { animate: eased, deliberate: false });
  } else if (state.searchScreenOpen && state.searchHighlightResults.length && !state.freePan
    && (widthChanged || !window.matchMedia?.("(pointer: coarse)").matches)) {
    // The matches are framed again. A touch screen's keyboard changes the height alone and never moves the map.
    fitCameraToSearchHighlights();
  } else if (typeof headingUpActive === "function" && headingUpActive()) {
    // A resize changes the room the fit solves against, so it refits outright: the compass
    // follow's hold band would keep the old scale.
    // A secondary screen holds the camera, so there it keeps the plain (guarded) call.
    alignHeadingUpNavigationViewport(secondaryScreenActive() || state.freePan ? {} : { force: true, animate: eased });
  } else if (state.userLocation && selectedCompassTarget()) {
    ensureUserAndSelectionVisible({ animate: eased, durationMs: 360 });
  } else if (state.userLocation && (isOverviewScreenActive() || secondaryScreenActive())) {
    // Settings and Feedback refit to the ring too: without force a secondary screen holds the camera,
    // which left the ring off centre in the resized map. A panned map stays where it was left. On a touch screen
    // only a new width (rotation, split view) refits them, so the on-screen keyboard never moves the map.
    const keyboardOrToolbar = !widthChanged && window.matchMedia?.("(pointer: coarse)").matches;
    const refitRing = ringAloneScreenOpen() && !state.freePan && !keyboardOrToolbar;
    // An animated fit moves a secondary screen's held camera, so it is asked for only where a forced one is.
    ensureOverviewTargetsVisible({ animate: eased && (refitRing || !secondaryScreenActive()), force: refitRing });
    // A town map framed again is home: it follows the panel, and its back pill goes.
    if (townMapShowing()) state.townCameraMovedFor = null;
  } else {
    // With no fix this frames the whole extent, so a survey moved by hand is no longer where the reader put it.
    state.surveyCameraMovedFor = null;
    fitToBounds(false, eased ? { animate: true } : {});
    // Likewise a place with no fix, which this reframed: the next panel resize frames it.
    if (selectedCompassTarget() && !state.userLocation) {
      state.homeMovedFor = null;
      clearManualCameraOverride();
    }
  }
  syncWalkBackButton();
}

// The place page's "Use my location". It answers the location card too, if that is still asking.
function walkFromMyLocation() {
  const banner = els.consentBanner;
  if (banner && !banner.hidden && banner.dataset.question === "location") {
    tearDownConsentCard();
    hideNoticeCard(banner);
  }
  rememberLocationChoice("granted");
  // From a place that is looked at in 3D this is setting off for it, too, once there is somewhere to set off from: not
  // on a refusal, not from too far to walk, and not if the reader has gone elsewhere meanwhile.
  const item = state.selected?.item;
  locateUser({ initial: false, preserveSelection: true, onFix: () => {
    if (!item || state.selected?.item !== item || tooFarToWalk()) return;
    // If a real location tap was waiting for permission, now it can carry out that same intent.
    // Direct links and restores keep the ordinary manual walking-chip behavior.
    if (tappedPlaceWaitingForFix === state.selected) {
      prepareTappedPlaceNavigation();
      startWalking();
    } else if (typeof TREE_SELECTIONS !== "undefined" && TREE_SELECTIONS.has(state.selected.type)) startWalking();
    else if (typeof placesMapSetOff === "function") placesMapSetOff();
  } });
}

// A deliberate location tap sets off in the same history entry and before the panel/camera render.
// Existing map/list/search handlers already frame the route and ask for compass access from the gesture;
// do not start a second transition or ask for location just because someone opened a place.
let tappedPlaceWaitingForFix = null;
function prepareTappedPlaceNavigation() {
  tappedPlaceWaitingForFix = null;
  // Siri/Shortcuts and external nearest links reuse the selection handlers but already set off on
  // the flat map. They must not inherit the UI tap's automatic 3D choice.
  if (typeof placesMap3d === "object" && placesMap3d.settingOff) return false;
  if (typeof PLACES_MAP_VISITS === "undefined" || !PLACES_MAP_VISITS.has(state.selected?.type) || !selectedCompassTarget()) return false;
  if (!canGuideToPlaces() || tooFarToWalk()) {
    if (!hasRealLocation()) tappedPlaceWaitingForFix = state.selected;
    return false;
  }
  // On a new tap this is the selection's own entry, not an extra "Start walking" entry. A direct link or
  // Back/Forward never enters this helper, and a restored entry never restarts 3D by itself.
  if (!history.state?.ffTapDirections) writeHistoryEntry("replaceState", { ...history.state, ffWalk: true, ffTapDirections: true });
  if (map3dPreferenceAlways() && typeof nav3dEnabled === "function" && nav3dEnabled() && nav3dDestination() && nav3dReachable()) nav3dStart({ automatic: true });
  else if (typeof nav3dStop === "function") nav3dStop();
  return true;
}

// The walking chip on a directly-shared static 3D place still sets off explicitly, and the
// existing manual 3D navigation button offers an independent per-trip choice.
function startWalking() {
  if (!selectedCompassTarget()) return;
  if (typeof placesMapSetOff === "function") placesMapSetOff();
  springInspectorBack({ reframe: false });
  startCompassNavigation({ fromGesture: true });
  holdSelectionMapUntilCameraSettles();
  frameSelection();
  if (typeof placesMapSchedule === "function") placesMapSchedule();
  updateSelectedDetailFields(); // a "No walking route" chip is no longer a button once on the flat map
  requestDraw();
}

// The sheet has taken a new height: what the screen frames (the walk, the selected place and its route, a town or
// category, the search matches, the walking ring) is framed again in the map now visible, as one move. A map the reader
// has moved by hand stays exactly where it is. A screen that frames nothing of its own keeps its zoom, and what was in the
// middle of the visible map (`fromRect`) stays in the middle.
function reframeForSheet(fromRect, { animate, durationMs }) {
  const move = { animate, durationMs };
  const explored = walkMapExplored();
  if (walkScreen() && !state.selected.navTarget) {
    if (!explored) frameWalk(loadedWalkById(state.selected.walkId), null, { animate, deliberate: false });
    return;
  }
  const scope = townFrameScope();
  const moved = state.freePan || manualCameraOverrideActive()
    || (!state.selected && scope && scope.town && state.townCameraMovedFor === scope.town.slug)
    || (radiusOffSurvey() && surveyCameraMovedByReader())
    || (state.homeMovedFor && state.homeMovedFor === state.selected)
    || (state.townChoosing && state.townsCameraMoved);
  if (moved) {
    // A map the reader has moved stays where they put it. A moved town map holds only while the town is what is shown.
    return;
  } else if (state.searchScreenOpen && state.searchHighlightResults.length) {
    fitCameraToSearchHighlights();
  } else if (state.selected && selectedCompassTarget()) {
    if (selectedNavigationHeadingUpActive()) {
      // The map is turned to the phone: the move is to that framing in one go, not a north-up centring the compass
      // follow would then correct. Longer: this can change the zoom a lot with the sheet's height.
      alignHeadingUpNavigationViewport({ animate, durationMs: Math.max(durationMs, HEADING_UP_NAV_ANIMATION_MS), force: true, assumeInspectorOpen: true });
    } else {
      ensureUserAndSelectionVisible({ ...move, force: true, assumeInspectorOpen: true });
    }
  } else if ((state.userLocation || scope || walksPageSurvey() || state.townChoosing) && (isOverviewScreenActive() || secondaryScreenActive())) {
    // Settings and Report hold the camera against anything unforced.
    ensureOverviewTargetsVisible({ ...move, force: secondaryScreenActive() });
  } else {
    keepMapCentred(fromRect, move);
  }
}

// Moves the map, at its zoom, by as much as the middle of the visible map has moved.
function keepMapCentred(fromRect, { animate, durationMs }) {
  if (!fromRect) return;
  const to = bestVisibleCanvasRect({ assumeInspectorOpen: !els.inspector.classList.contains("minimized") });
  const target = {
    scale: state.viewport.scale,
    tx: state.viewport.tx + (to.x + to.width / 2) - (fromRect.x + fromRect.width / 2),
    ty: state.viewport.ty + (to.y + to.height / 2) - (fromRect.y + fromRect.height / 2),
  };
  if (animate) moveCamera(target, durationMs);
  else Object.assign(state.viewport, target);
}

// A sheet that has eased to a new height on its own (the walk stop's taller sheet, or back from it): a walk is framed
// again, and at a stop the route is brought back into view if the new height crowds it.
function reframeAfterSheetSettled() {
  if (!walkScreen() || walkMapExplored()) return;
  if (!state.selected.navTarget) frameWalk(loadedWalkById(state.selected.walkId), null, { animate: !prefersReducedMotion(), deliberate: false });
  else if (!state.freePan && !selectedNavigationHeadingUpActive()) {
    ensureUserAndSelectionVisible({ animate: !prefersReducedMotion(), assumeInspectorOpen: true });
  }
}

function setupInspectorHandlers() {
  if (els.closeInspector) {
    els.closeInspector.addEventListener("click", () => {
      setInspectorMinimized(!els.inspector.classList.contains("minimized"));
    });
  }

  // Retraces the trail rather than always jumping to Nearby, so the header arrow, the
  // browser back button and the phone's back gesture all do the same thing (see the Router
  // section in js/app.js). With nothing of this app's own behind the current screen -- a
  // deep link opened in a fresh tab -- it still returns to Nearby rather than leaving.
  els.inspectorBack.addEventListener("click", () => {
    // A town's own tabs, its walks and their stops are history entries: the arrow pops them like the browser
    // button. Only with nothing of the app's own behind it does it leave the town for the whole forest.
    if (els.inspectorBack.dataset.leaveTown && !canGoBackInApp()) {
      navigateInApp("/places/", "back");
      return;
    }
    // On a phone the open category panel would cover the list the reader is coming back to, so the arrival closes it.
    if (isBottomSheetLayout() && canGoBackInApp()) state.railCloseCardOnArrival = true;
    navigateBack();
  });

  els.inspectorTitleEmoji.addEventListener("click", (event) => {
    const internalLink = event.target.closest("a[href^='/']");
    if (!internalLink || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateInApp(internalLink.getAttribute("href"), "forward", { selectionTap: true });
  });

  // Whether the panel was already minimised when this tap began. A tap on a place in a list selects it
  // and minimises the panel on purpose (focusOverviewItem) so the map can frame it; that happens in a
  // handler lower down, before the bubble handler below runs, so reading the class there cannot tell
  // "the tap that just closed the panel" from "a tap on a panel that was already closed". Recorded in
  // the capture phase, before anything has run.
  els.inspector.addEventListener("click", (event) => {
    event.inspectorWasMinimizedAtStart = els.inspector.classList.contains("minimized");
  }, true);

  els.inspector.addEventListener("click", (event) => {
    // Only a tap that started on a minimised panel opens it. The tap that selects a place and so
    // minimises the panel must not also reopen it: that re-centred the camera at the old scale and
    // cut across the selection zoom, which read as a jolt when switching between places.
    if (!event.inspectorWasMinimizedAtStart) return;
    if (!els.inspector.classList.contains("minimized")) return;
    if (els.closeInspector && event.target === els.closeInspector) return;
    setInspectorMinimized(false);
  });

  if (els.compassCalibrationBannerDismiss) {
    els.compassCalibrationBannerDismiss.addEventListener("click", () => {
      if (typeof dismissCompassCalibrationPrompt === "function") dismissCompassCalibrationPrompt();
    });
  }
}

let sheetShakeEndHandler = null;

function shakeInspectorSheet() {
  const inspector = els.inspector;
  // One listener at a time: a repeat tap replaces the earlier shake's listener instead of stacking another.
  if (sheetShakeEndHandler) inspector.removeEventListener("animationend", sheetShakeEndHandler);
  inspector.classList.remove("sheet-shake");
  void inspector.offsetWidth;
  inspector.classList.add("sheet-shake");
  // animationend bubbles, so only the sheet's own shake may end it. A child animation finishing in the
  // same frame as the tap must not remove the class before the shake has started.
  sheetShakeEndHandler = (event) => {
    if (event.target !== inspector || event.animationName !== "sheet-shake") return;
    inspector.classList.remove("sheet-shake");
    inspector.removeEventListener("animationend", sheetShakeEndHandler);
    sheetShakeEndHandler = null;
  };
  inspector.addEventListener("animationend", sheetShakeEndHandler);
}

// The Explore tab. On a phone it always ends with the panel folded to its title and section tabs, whatever it was before;
// a panel beside the map never folds. A section tab, the breadcrumb and Back are not Explore.
function exploreTap() {
  const folds = isBottomSheetLayout();
  // Explore has one destination, with or without the 3D renderer.
  exploreForest({ folds });
  if (!folds) return;
  foldPanel();
  // Nearby was framed for an open sheet on the way here.
  if (!state.townChoosing) refitNearbyRingView({ open: false });
}

// The Explore tab: the forest, from every screen. On the forest it stays, with the map back to all of it
// and the list as a re-tap leaves it.
function exploreForest({ folds = false } = {}) {
  // All of it, not the part of it that Back from a place would return to.
  placesMap3d.aside = "";
  if (!townsPageMapShowing()) {
    navigateInApp("/places/");
    return;
  }
  // Search, Settings and the like over the forest have no address of their own, so there is nowhere to navigate to.
  if (!isOverviewScreenActive()) goToInitialView(true, { closeCard: true });
  if (folds) foldPanel();
  placesMap3d.map?.home({ whole: true });
  nearbyRetap({ folds });
}

// Folds a phone's sheet to its title and section tabs, and opens it again.
function foldPanel() {
  if (typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet()) { placesMapSetSheet({ minimized: true, height: null }); return; }
  const scroller = els.inspector.querySelector(".inspector-scroll");
  if (scroller && isBottomSheetLayout()) scroller.scrollTop = 0;
  setInspectorMinimized(true);
  state.panelFolded = isBottomSheetLayout();
}
function unfoldPanel() {
  if (typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet()) placesMapSetSheet({ minimized: false, height: null });
  else setInspectorMinimized(false, { reframe: false });
}

// To Nearby: the permanent primary Nearby destination, and the forest panel's own Nearby tab.
function goToNearby({ folds = false } = {}) {
  // Search or Settings opened over Explore may have their own URL while the forest picker is still
  // underneath. Leave that picker as well as the screen, so the route opens the real Nearby list.
  if (onTownsPage() || state.townChoosing) {
    if (window.location.pathname !== NEARBY_PATH || window.location.hash || window.location.search) {
      navigateInApp(NEARBY_PATH);
      return;
    }
    dismissTownPicker({ refit: false, render: false, keepUrl: true });
  }
  // Nearby is always /nearby: from a town (its page or a category of it) the button leaves the town, never returns to it.
  if (leaveTownForNearby({ folds })) return;
  // While Nearby is the screen, a tap is a refit that keeps what the reader set up, on any plain
  // Nearby URL. Only a real category landing page (its own URL) and a press from another screen
  // take the full return, which restores the saved filters and clears the view state.
  // A tree or cow opened on top of a Nearby URL (a #tree= / #cow= launch) is not Nearby itself: the
  // tap leaves it, so it takes the full return rather than the refit.
  // The /walks page is not plain Nearby: the tap takes the full return to the Nearby list.
  if (els.nearbyToggle.classList.contains("screen-active") && !state.selected && !state.walksPage) {
    if (!isNearbyCategoryLandingPath()) {
      nearbyRetap({ folds });
      return;
    }
    // A landing re-tap on the open sheet still takes the full return, but without the slide.
    if (!els.inspector.classList.contains("minimized")) {
      if (!folds) shakeInspectorSheet();
      goToInitialView(true, { enterAnimated: false, closeCard: true, folds });
      return;
    }
  }
  if (typeof trackGaScreenView === "function") trackGaScreenView("Nearby");
  goToInitialView(true, { closeCard: true, folds });
}

// The Nearby button on a town: forget the town and take the full return to /nearby. Returns whether it did.
function leaveTownForNearby({ folds = false } = {}) {
  if (!state.townSlug && !townCategoryRoute(window.location.pathname) && !townWalksRoute(window.location.pathname)) return false;
  if (typeof trackGaScreenView === "function") trackGaScreenView("Nearby");
  state.townSlug = null;
  state.townTab = "about";
  state.townArrivalPending = false;
  state.townNotFound = false;
  _townContext = null;
  _serverRenderedTownPage = null;
  // The address first (a new entry, so Back returns to the town): the town context is read from the path.
  if (window.location.pathname !== NEARBY_PATH) {
    writeHistoryEntry("pushState", { [NAV_DEPTH_KEY]: navDepth() + 1, [NEARBY_ANCHOR_KEY]: nearbyAnchorSnapshot() }, NEARBY_PATH);
  }
  goToInitialView(true, { closeCard: true, folds });
  return true;
}

function setupFilterPanelHandlers() {
  // The one slide between the Nearby | Places | Walks tabs, for every panel that has the strip (js/section-tabs.js).
  if (typeof installSectionTabSlide === "function") installSectionTabSlide(els.inspectorBody);
  if (els.nearbyToggle) {
    els.nearbyToggle.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      goToNearby();
    });
  }
  if (els.exploreToggle) {
    els.exploreToggle.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      exploreTap();
    });
  }

  if (els.reportToggle) {
    els.reportToggle.addEventListener("click", (event) => {
      event.preventDefault();
      // The tab is lit on its Feedback sub-page too, but tapping it there goes back up to Community.
      const here = communityEnabled() ? "community" : "report";
      if (state.selected?.type === here && !els.inspector.classList.contains("minimized")) {
        shakeInspectorSheet();
        return;
      }
      openCommunityOrFeedback();
    });
  }

  if (els.settingsToggle) {
    els.settingsToggle.addEventListener("click", (event) => {
      event.preventDefault();
      if (els.settingsToggle.classList.contains("screen-active") && !els.inspector.classList.contains("minimized")) {
        shakeInspectorSheet();
        return;
      }
      openSettings();
    });
  }

  // Select dropdown is part of the overview UI; listener attached in selectOverview()
  document.addEventListener("change", (event) => {
    if (event.target.id === "nearestItemsSelect") {
      state.walkingDistanceMinutes = parseInt(event.target.value, 10);
      syncLiveQueryStringForScreen();
      selectOverview();
      if (state.userLocation) {
        const { latitude, longitude } = state.userLocation;
        const maxMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
        const nearestTrees = nearbyTreesWithinDistance(latitude, longitude, maxMetres);
        state.nearestTree = nearestTrees.length > 0 ? nearestTrees[0] : null;
        ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
        requestDraw();
      }
    }
  }, true);

}

// Arrow-key navigation through whichever `.nearest-list` is currently rendered -- the Nearby
// list (`[data-overview-type]` rows) and the Search results list (`[data-search-type]` rows)
// share the same `.nearest-item` button markup, so one handler covers both; only one of the two
// is ever on screen at a time. Enter needs no extra handling here: a focused `<button>` already
// activates on Enter natively, which the existing delegated click handler picks up.
function handleNearestListArrowKey(event) {
  const items = Array.from(els.inspectorBody.querySelectorAll(".nearest-item"));
  if (!items.length) return;
  const currentItem = event.target.closest(".nearest-item");
  const searchInput = event.target.closest("#mapSearchInput");
  if (!currentItem && !searchInput) return; // arrow keys elsewhere in the inspector are untouched

  if (event.key === "ArrowDown") {
    const nextIndex = currentItem ? items.indexOf(currentItem) + 1 : 0;
    if (nextIndex < items.length) {
      event.preventDefault();
      items[nextIndex].focus();
      items[nextIndex].scrollIntoView({ block: "nearest" });
    }
    return;
  }

  // ArrowUp
  if (!currentItem) return; // already at the top (the search field) -- nowhere further up to go
  const index = items.indexOf(currentItem);
  event.preventDefault();
  if (index === 0) {
    // Back up into the field itself when there is one (Search); the plain Nearby list has none,
    // so the first row simply stays put.
    const input = document.getElementById("mapSearchInput");
    if (input) input.focus();
  } else {
    items[index - 1].focus();
    items[index - 1].scrollIntoView({ block: "nearest" });
  }
}

// A press on anything in the rail must not start a text selection or the phone's own long-press menu. The CSS
// covers the browsers that honour it; cancelling these two events covers the rest.
function setupRailPressGuards() {
  const railControlSelector = ".filter-rail button";
  // A held list row keeps the list still (overviewListIsHeld, js/inspector.js).
  for (const type of ["pointerdown", "pointerup", "pointercancel"]) window.addEventListener(type, noteOverviewListPress, { capture: true, passive: true });
  // Hovering a walk card (mouse) fades the other walks' lines on the map so that walk stands out; leaving the card restores them.
  els.inspectorBody.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse" || typeof setWalkFocus !== "function") return;
    const card = event.target.closest && event.target.closest(".walk-card[data-walk-id]");
    setWalkFocus(card ? card.dataset.walkId : null);
  });
  els.inspectorBody.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && typeof setWalkFocus === "function") setWalkFocus(null);
  });
  els.inspectorBody.addEventListener("contextmenu", (event) => {
    if (event.target.closest?.(railControlSelector)) event.preventDefault();
  });
  els.inspectorBody.addEventListener("selectstart", (event) => {
    if (event.target.closest?.(railControlSelector)) event.preventDefault();
  });
}

// The reader scrolling the list down on purpose closes the open card, so it does not sit over the rows being
// read. Only the reader's own scrolling counts: a scroll event is read as theirs when a wheel, touch, scrollbar
// drag or scroll key has just happened (RAIL_SCROLL_INTENT_MS). The browser scrolling a focused chip into view,
// scroll anchoring and late layout shifts have no such input, so they never close the card. Hysteresis: it takes
// a run of downward scrolling past the threshold, and scroll events right after a card moved (the layout
// settling, railScrollFreezeUntil in js/inspector.js) or focus moved inside the rail are ignored. Focus that was
// inside the card goes to its icon.
const railScroll = { lastTop: 0, run: 0, intentUntil: 0, holdUntil: 0, focusFreezeUntil: 0, lastScrollAt: 0 };
const RAIL_SCROLL_CLOSE_RUN_PX = 12;
const RAIL_SCROLL_CLOSE_MIN_TOP_PX = 40;
const RAIL_PULL_WHEEL_PX = 4;
const RAIL_PULL_TOUCH_PX = 28;
const RAIL_SCROLL_INTENT_MS = 600;
// A touch or scrollbar press holds intent while it lasts, but never longer than this without a fresh touchmove: an end
// event aimed at a node a redraw replaced never arrives, and a stuck hold would read every later scroll as the reader's.
const RAIL_SCROLL_HOLD_MAX_MS = 3000;
const RAIL_FOCUS_FREEZE_MS = 400;
// The reader's own scroll input is under way: a finger, wheel, scrollbar or scroll key on the list just now.
function readerIsScrollingList(now = performance.now()) {
  return now < railScroll.holdUntil || now < railScroll.intentUntil;
}
const RAIL_SCROLL_KEYS = new Set(["PageDown", "PageUp", " ", "Spacebar", "ArrowDown", "ArrowUp", "End", "Home"]);

function setupRailScrollClose() {
  const scroller = els.inspector && els.inspector.querySelector(".inspector-scroll");
  if (!scroller) return;
  railScroll.lastTop = scroller.scrollTop;
  const markIntent = () => { railScroll.intentUntil = performance.now() + RAIL_SCROLL_INTENT_MS; };
  const hold = () => { railScroll.holdUntil = performance.now() + RAIL_SCROLL_HOLD_MAX_MS; markIntent(); };
  const release = () => { railScroll.holdUntil = 0; markIntent(); };
  const onScroller = (event) => event.target instanceof Node && scroller.contains(event.target);

  scroller.addEventListener("wheel", markIntent, { passive: true });
  // Touch state follows the fingers still down, read from the event itself rather than counted, and is heard on
  // the document so an end that bubbles from a node since replaced still lands when it does arrive.
  const touch = (event) => {
    if (event.touches.length > 0) { if (event.type === "touchstart" ? onScroller(event) : performance.now() < railScroll.holdUntil) hold(); }
    else if (railScroll.holdUntil > 0) release();
  };
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    document.addEventListener(type, touch, { passive: true, capture: true });
  }
  // A press on the scroller itself (not on something inside it) is the scrollbar being dragged or clicked.
  scroller.addEventListener("pointerdown", (event) => {
    if (event.target !== scroller || event.pointerType === "touch") return;
    hold();
    const done = () => {
      window.removeEventListener("pointerup", done, true);
      window.removeEventListener("pointercancel", done, true);
      release();
    };
    window.addEventListener("pointerup", done, true);
    window.addEventListener("pointercancel", done, true);
  }, { passive: true });
  // Scroll keys scroll the list only when focus is not on the card or the rail, or in something being typed in.
  document.addEventListener("keydown", (event) => {
    if (!RAIL_SCROLL_KEYS.has(event.key)) return;
    const target = event.target;
    if (target?.closest?.(".filter-rail, .rail-peek, input, textarea, select, [contenteditable]")) return;
    markIntent();
  }, { passive: true });
  // Focus moving inside the rail makes the browser scroll the chip into view: that is not the reader scrolling.
  els.inspectorBody.addEventListener("focusin", (event) => {
    if (!event.target.closest?.(".filter-rail, .rail-peek")) return;
    railScroll.focusFreezeUntil = performance.now() + RAIL_FOCUS_FREEZE_MS;
    railScroll.intentUntil = 0;
    railScroll.holdUntil = 0;
    // A focused chip is scrolled clear of the fade at the row's end (the browser stops at the edge itself).
    const chip = event.target.closest?.(".rail-chip");
    const row = chip && chip.closest(".rail-peek-chips");
    if (row) {
      const fade = 28;
      const over = chip.getBoundingClientRect().right - (row.getBoundingClientRect().right - fade);
      if (over > 0) row.scrollLeft += over;
    }
  }, { passive: true });

  // Pulling down while the list is already at the top (a downward wheel turn or a finger drag) unfolds a rail that scrolling folded. A rail
  // the reader folded with its button stays as they left it.
  const pullOpens = () => {
    if (!state.railFoldedByScroll || !railIsCollapsed() || scroller.scrollTop > 0 || !railNavElement()) return;
    unfoldRailOnScroll();
  };
  scroller.addEventListener("wheel", (event) => { if (event.deltaY < -RAIL_PULL_WHEEL_PX) pullOpens(); }, { passive: true });
  let pullFrom = null;
  scroller.addEventListener("touchstart", (event) => { pullFrom = event.touches.length === 1 && scroller.scrollTop <= 0 ? event.touches[0].clientY : null; }, { passive: true });
  scroller.addEventListener("touchmove", (event) => {
    if (pullFrom === null || event.touches.length !== 1) return;
    if (scroller.scrollTop > 0) { pullFrom = null; return; }
    if (event.touches[0].clientY - pullFrom > RAIL_PULL_TOUCH_PX) { pullFrom = null; pullOpens(); }
  }, { passive: true });
  for (const type of ["touchend", "touchcancel"]) scroller.addEventListener(type, () => { pullFrom = null; }, { passive: true });

  scroller.addEventListener("scroll", () => {
    const top = scroller.scrollTop;
    railScroll.lastScrollAt = performance.now();
    const delta = top - railScroll.lastTop;
    railScroll.lastTop = top;
    const now = performance.now();
    const readerIsScrolling = readerIsScrollingList(now);
    if (typeof nearbyCueListScrolled === "function") nearbyCueListScrolled(top, readerIsScrolling);
    if (!readerIsScrolling || now < railScrollFreezeUntil || now < railScroll.focusFreezeUntil || !railNavElement()) {
      railScroll.run = 0;
      return;
    }
    if (delta !== 0 && Math.sign(delta) !== Math.sign(railScroll.run)) railScroll.run = 0;
    railScroll.run += delta;
    if (railIsCollapsed()) return;
    if (railScroll.run > RAIL_SCROLL_CLOSE_RUN_PX && top > RAIL_SCROLL_CLOSE_MIN_TOP_PX) {
      railScroll.run = 0;
      foldRailOnScroll();
      railScroll.lastTop = scroller.scrollTop;
    }
  }, { passive: true });
}

function setupSearchAndNavHandlers() {
  if (els.searchToggle) {
    els.searchToggle.addEventListener("click", (event) => {
      event.preventDefault();
      if (els.searchToggle.classList.contains("screen-active") && !els.inspector.classList.contains("minimized")) {
        shakeInspectorSheet();
        return;
      }
      openSearchScreen();
    });
  }

  // The field and the results list are both inside #inspectorBody, which is replaced whole on
  // every screen change -- so both are bound by delegation rather than to the elements
  // themselves. Typing only re-renders the results (renderSearchResults, js/app.js).
  els.inspectorBody.addEventListener("input", (event) => {
    const input = event.target.closest("#mapSearchInput");
    if (!input) return;
    setSearchQuery(input.value);
  });

  // Tab moves focus through the scrollable Nearby/Search results list using the browser's own
  // default order -- no keydown handler of ours runs for it -- so without this the focused row
  // can land outside the visible scroll area with nothing on screen to show it moved at all.
  // A light haptic tick on picking a find from the list.
  els.inspectorBody.addEventListener("click", (event) => {
    if (event.target.closest(".nearest-item")) appHaptic("select");
  });

  els.inspectorBody.addEventListener("submit", (event) => {
    const form = event.target.closest("#mapTagLookup");
    if (!form) return;
    event.preventDefault();
    submitSearchTag(form.querySelector("#mapTagInput"));
  });

  els.inspectorBody.addEventListener("focusin", (event) => {
    const editor = event.target.closest("#mapSearchInput, #mapTagInput");
    const screen = editor?.closest(".search-screen");
    if (screen) screen.dataset.searchEditor = editor.id === "mapTagInput" ? "tag" : "general";
    const item = event.target.closest(".nearest-item");
    if (item) item.scrollIntoView({ block: "nearest" });
  });

  els.inspectorBody.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target.closest?.("#mapTagInput")) {
      event.preventDefault();
      event.target.value = "";
      if (els.inspector.classList.contains("search-keyboard-editing")) finishSearchEditing();
      return;
    }
    // Escape inside the rail closes the open card and puts focus back on its icon.
    if (event.key === "Escape" && event.target.closest?.(".filter-rail") && nearbyRailGroup()) {
      event.preventDefault();
      closeRailPeek();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      handleNearestListArrowKey(event);
      return;
    }
    if (event.key !== "Enter") return;
    const input = event.target.closest("#mapSearchInput");
    if (!input) return;
    if (event.isComposing) return;
    event.preventDefault();
    // The phone's Search key shows the matches on the map, not an implicit destination.
    // Desktop Enter retains its first-result shortcut, as do explicit row activations.
    const phone = els.inspector.classList.contains("search-keyboard-editing")
      || (isBottomSheetLayout() && window.matchMedia?.("(pointer: coarse)").matches);
    finishSearchEditing();
    const first = els.inspectorBody.querySelector("[data-search-type][data-search-key]");
    if (searchTagSelectionNeedsChoice()) {
      first?.focus();
      return;
    }
    if (phone) return;
    if (first) openSearchResult(first.dataset.searchType, first.dataset.searchKey);
  });

  // Back, forward, the device back gesture, and a fragment edited by hand all land here: the
  // URL is the app's navigation state, so whatever it now says is what gets shown. A
  // traversal fires popstate (plus hashchange when the fragment differs) and a hand-edited
  // fragment fires hashchange alone; applyRouteFromUrl no-ops when the app is already on the
  // screen the URL names, so being called twice for one change costs nothing.
  window.addEventListener("popstate", () => {
    if (settleSetupHistoryReturn()) return;
    const direction = popstateDirection();
    const returnFromSearch = state.searchScreenOpen && direction === "back" ? history.state?.ffSearchOriginView : null;
    const slideSeq = screenSlideSeq();
    restoreNearbyAnchorFromHistory(direction);
    applyRouteFromUrl(direction);
    if (returnFromSearch && !state.searchScreenOpen) restoreSearchOriginView(returnFromSearch);
    if (typeof placesMapWalked === "function") placesMapWalked();
    // A step that slid to another screen has just drawn it; drawing /walks again would cancel that slide.
    if (screenSlideSeq() === slideSeq && typeof redrawRestoredWalksList === "function") redrawRestoredWalksList();
  });
  window.addEventListener("hashchange", () => {
    applyRouteFromUrl();
  });

  if (els.nearbyAnchorBar) {
    els.nearbyAnchorBar.addEventListener("click", (event) => {
      if (event.target.closest("[data-action='reset-nearby-anchor']")) resetNearbyAnchor();
    });
  }

  // The town breadcrumb sits in the panel header, outside #inspectorBody: its link to the town is an in-app move too.
  document.addEventListener("click", (event) => {
    const crumb = event.target.closest && event.target.closest(".inspector-title-section .town-crumb-link");
    if (!crumb || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateInApp(crumb.getAttribute("href"), "forward", { selectionTap: true });
  });

  els.inspectorBody.addEventListener("click", (event) => {
    if (event.target.closest("#mapSearchDone")) {
      finishSearchEditing();
      return;
    }
    const searchClear = event.target.closest("#mapSearchClear");
    if (searchClear) {
      const input = document.getElementById("mapSearchInput");
      if (input) { input.value = ""; input.focus(); }
      setSearchQuery("");
      return;
    }
    if (event.target.closest("[data-search-species-clear]")) {
      setSearchSpecies("");
      const field = document.getElementById("mapSearchInput");
      if (field) field.focus();
      return;
    }
    const searchTab = event.target.closest("[data-search-tab]");
    if (searchTab) {
      setSearchResultsTab(searchTab.dataset.searchTab);
      return;
    }
    const searchExample = event.target.closest("[data-search-example]");
    if (searchExample) {
      const input = document.getElementById("mapSearchInput");
      if (input) {
        input.value = searchExample.dataset.searchExample;
        // Leave the field unfocused so a tapped chip does not raise the phone keyboard.
        if (document.activeElement === input) input.blur();
      }
      document.getElementById("mapTagInput")?.blur();
      setSearchQuery(searchExample.dataset.searchExample);
      syncSearchTagLookup({ collapse: true });
      return;
    }
    const searchResult = event.target.closest("[data-search-type][data-search-key]");
    if (searchResult) {
      // iOS leaves focus in the field when a button is tapped, which keeps the keyboard up over
      // the opened place; release it first, as Enter does.
      const searchInput = document.getElementById("mapSearchInput");
      if (searchInput && document.activeElement === searchInput) searchInput.blur();
      openSearchResult(searchResult.dataset.searchType, searchResult.dataset.searchKey);
      return;
    }
    if (event.target.closest("[data-action='walk-from-my-location']")) { walkFromMyLocation(); return; }
    if (event.target.closest("[data-action='start-walking']")) { startWalking(); return; }
    if (event.target.closest("[data-action='locating-retry']")) { retryNearbyLocation(); return; }
    if (event.target.closest("[data-action='locating-skip']")) { continueWithoutLocation(); return; }
    const shareBtn = event.target.closest("[data-action='share-location']");
    if (shareBtn) { shareCurrentLocation(); return; }
    const walkRadiusBtn = event.target.closest("[data-action='walk-radius']");
    if (walkRadiusBtn) {
      const lat = Number(walkRadiusBtn.dataset.lat);
      const lon = Number(walkRadiusBtn.dataset.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        focusNearbyWithinWalkMinutes(lat, lon, state.walkingDistanceMinutes, walkRadiusBtn.dataset.name || null);
      }
      return;
    }
    const moreToggle = event.target.closest("[data-action='community-more']");
    if (moreToggle) { communityToggleMore(moreToggle); return; }
    const findToggle = event.target.closest("[data-action='community-find-toggle']");
    if (findToggle) { communityToggleFind(findToggle); return; }
    const badgeTile = event.target.closest("[data-action='community-badge']");
    if (badgeTile) { communityOpenBadgeLook(badgeTile); return; }
    const logFilter = event.target.closest("[data-action='community-log-filter']");
    if (logFilter) { communityLogFilter = logFilter.dataset.filter; communityRenderContributions(); return; }
    const signinDismiss = event.target.closest("[data-action='community-signin-dismiss']");
    if (signinDismiss) { communityDismissSignin(); return; }
    const identityRetry = event.target.closest("[data-action='community-identity-retry']");
    if (identityRetry) { communityIdentityRetry(); return; }
    const retryButton = event.target.closest("[data-action='community-retry']");
    if (retryButton) { event.preventDefault(); communityRetry(retryButton); return; }
    const recoveryAction = event.target.closest("[data-action='community-copy-code'], [data-action='community-restore']");
    if (recoveryAction) {
      event.preventDefault();
      if (recoveryAction.dataset.action === "community-restore") communityRestore(); else communityCopyCode();
      return;
    }
    const confirmAdded = event.target.closest("[data-action='community-confirm-added']");
    if (confirmAdded) { communityConfirmAddedTree(confirmAdded.dataset.tag, confirmAdded); return; }
    const describe = event.target.closest("[data-action='community-describe']");
    if (describe) { communityDescribeProblem(describe); return; }
    const placeChoice = event.target.closest("[data-action='community-place-choose']");
    if (placeChoice) { communityHandlePlaceChoice(placeChoice, event); return; }
    const placeSend = event.target.closest("[data-action='community-send-place']");
    if (placeSend) { communitySendPlace(placeSend, event); return; }
    const placeCancel = event.target.closest("[data-action='community-cancel-note']");
    if (placeCancel) { communityCancelNote(placeCancel); return; }
    const communityChange = event.target.closest("[data-action='community-change']");
    if (communityChange) { communityHandleChange(communityChange); return; }
    const communityChoice = event.target.closest("[data-action='community-report']");
    if (communityChoice) { communityHandleChoice(communityChoice, event); return; }
    const reportIssueToggle = event.target.closest("[data-action='report-issue']");
    if (reportIssueToggle) { toggleLocationIssueForm(reportIssueToggle); return; }
    const cancelIssueBtn = event.target.closest("[data-action='cancel-location-issue']");
    if (cancelIssueBtn) { cancelLocationIssueForm(cancelIssueBtn.closest(".report-issue")); return; }
    const submitIssueBtn = event.target.closest("[data-action='submit-location-issue']");
    if (submitIssueBtn) { submitLocationIssueReport(submitIssueBtn.closest(".report-issue")); return; }
    const nearbyMissingToggle = event.target.closest("[data-action='nearby-missing']");
    if (nearbyMissingToggle) { openNearbyMissingForm(nearbyMissingToggle); return; }
    const resetAnchorBtn = event.target.closest("[data-action='reset-nearby-anchor']");
    if (resetAnchorBtn) { resetNearbyAnchor(); return; }
    // Server-rendered Nearby pills are anchors. Only the hydrated button rail is live; leave static
    // anchors to the ordinary internal-link handler below, including modified clicks that should open
    // the link in a new tab.
    // The town picker's openers are handled by the document listener in js/app.js (the header's sit outside this body).
    if (event.target.closest("[data-town-picker-open]")) return;
    // A walk's own screen: its stops, Start, the panel at a stop, Share and the complete card (handleWalkScreenClick, js/walk-screen.js).
    if (typeof handleWalkScreenClick === "function" && walkScreen() && handleWalkScreenClick(event)) return;
    // "On the <walk>" on a place and a walk card in the list both open that walk's screen.
    const walkRow = event.target.closest("[data-walk-open]");
    if (walkRow) { if (walkRow.tagName === "A") { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); } openWalk(walkRow.dataset.walkId); return; }
    const walkCard = event.target.closest(".walk-card[data-walk-id]");
    if (walkCard) { openWalk(walkCard.dataset.walkId); return; }
    if (event.target.closest("[data-nearby-more]")) { loadMoreTownListRows(); return; }
    if (event.target.closest("[data-nearby-show-everything]")) { showEverythingFromNearbyList(); return; }
    const widen = event.target.closest("[data-nearby-widen-radius]");
    if (widen) { widenSearchRadiusFromNearbyList(Number(widen.dataset.nearbyWidenRadius)); return; }
    const railControl = event.target.closest(".filter-rail button");
    if (railControl) {
      const { railKey, railSub, railAct } = railControl.dataset;
      if (railSub) toggleRailSubfilter(railSub);
      else if (railAct === "fold") toggleRailCollapsed();
      // detail is 0 for a keyboard activation (Enter or Space) and for a script, 1+ for a pointer or touch.
      else if (railKey) toggleRailPeek(railKey, { viaKeyboard: event.detail === 0 });
      return;
    }
    // A town's Trees tile (About tab) opens that town's Nearby list with only the Trees chip on.
    const chipLink = event.target.closest("a[data-town-chip]");
    if (chipLink && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      openTownChip(chipLink.getAttribute("href"), chipLink.dataset.townChip);
      return;
    }
    // Any plain in-app link rendered into the inspector (nearbySectionsHtml's category/
    // group chips and nearest-tree/cow cards) -- an
    // external link (Open in Maps, a website row, OSM attribution) always opens target="_blank"
    // and is left to the browser untouched; so is a modified click (open in new tab/window),
    // same as any ordinary link.
    // API routes (sign-in, sign-out) are server redirects, not app screens: leave them to the browser.
    const internalLink = event.target.closest("a[href^='/']:not([href^='/api/']):not([data-full-nav]):not([data-forest-town]):not([data-forest-nearby]):not([data-explore-forest])");
    if (internalLink && internalLink.target !== "_blank"
      && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (internalLink.matches(".town-tab") && typeof placesMapTabHome === "function") placesMapTabHome();
      navigateInApp(internalLink.getAttribute("href"), "forward", { selectionTap: true });
      return;
    }
    const button = event.target.closest("[data-overview-type][data-overview-key]");
    if (!button) return;
    focusOverviewItem(button.dataset.overviewType, button.dataset.overviewKey);
  });
}

// A town's Nearby list with one chip on (its Trees tile, and the trees of its 3D picture).
function openTownChip(href, chip) {
  townChipToOpen = chip;
  navigateInApp(href);
  // Turned on along the way: the address is written once the move is over, as a move does not write one.
  // The raised town goes for its pins at once, not after another frame of what was there (js/places-map.js).
  if (typeof placesMapSchedule === "function") placesMapSchedule();
  if (!townChipToOpen) { syncLiveQueryStringForScreen(); syncHashFromSelection(); return; }
  townChipToOpen = null;
  setOverviewFilters([chip], { persist: false });
}

// Re-reads state.nearestTree (the loading/status "nearest tree" readout) from whatever the
// Nearby view's current origin is -- the browse anchor when one is set, otherwise the GPS fix.
// Shared by refreshNearbyRadiusView and focusNearbyOnMapPoint's exit-a-selection path, which
// re-frames via goToInitialView rather than through refreshNearbyRadiusView.
function refreshNearestTreeForNearbyOrigin() {
  const origin = nearbyOrigin();
  if (!origin) return;
  const maxMetres = walkingDistanceToMetres(state.walkingDistanceMinutes);
  const nearestTrees = nearbyTreesWithinDistance(origin.latitude, origin.longitude, maxMetres);
  state.nearestTree = nearestTrees.length > 0 ? nearestTrees[0] : null;
}

// Re-derives the Nearby list/radius/camera fit after state.walkingDistanceMinutes or
// state.nearbyAnchor changes. Mirrors the settings-screen walking-radius change handler
// (bindSettingsHandlers in index.html) so a radius change and a browse-point move stay consistent
// with the existing Settings flow. options.animate (default true) is set to false while a
// change is still live (mid-slider-drag) so every intermediate value jumps the
// camera straight to its fit instead of queuing an animation per tick; the drag's own end
// handler calls this again with the default animate:true for one smooth settling motion.
function refreshNearbyRadiusView(options = {}) {
  const animate = options.animate !== false;
  refreshNearestTreeForNearbyOrigin();
  // selectOverview() replaces the inspector body with the Nearby list and forces its title/nav
  // state regardless of what's currently shown -- correct while the pinch gesture is live (it's
  // gated on isOverviewScreenActive() before it can even start), but calling it while the
  // Settings/Filter/Report screen is open would blow that screen's own content away every time
  // its walking-radius slider fires "input". ensureOverviewTargetsVisible below already knows
  // how to frame the ring correctly for those screens (see secondaryScreenActive()) without it.
  if (!secondaryScreenActive()) selectOverview();
  updateNearbyAnchorBar();
  // A caller that also just started a nearby-origin slide (focusNearbyOnClusterGroup) passes
  // its own duration so the two tweens land on the same frame -- see nearbyRevealInProgress's
  // concurrent-viewport-animation check, which otherwise has a gap to fall through if this one
  // finishes first.
  ensureOverviewTargetsVisible({
    animate,
    durationMs: options.durationMs || OVERVIEW_REFIT_ANIMATION_MS,
    force: true,
    ringOnly: Boolean(options.ringOnly),
    stagePanThenZoom: Boolean(options.stagePanThenZoom),
  });
  requestDraw();
}

function applyWalkingRadiusChange(minutes, options = {}) {
  if (state.walkingDistanceMinutes === minutes) return;
  state.walkingDistanceMinutes = minutes;
  state.nearbyFilterChangeOrigin = null;
  syncLiveQueryStringForScreen();
  // Resizing the ring is the user taking the camera back: whatever out-of-radius match a
  // just-added filter had the fit reaching for (outOfRadiusFitPoints, js/app.js), the ring they
  // are now dragging is the thing they want framed. Same reasoning drops an expanded cluster:
  // deliberately asking for a different-sized ring (the Settings slider) is
  // the user choosing to see more or less ground than the tapped group's own extent, which an
  // exact-membership view can no longer promise once that choice is made. The one caller that
  // could reach here while a cluster is expanded (the automatic grow-back,
  // ensureWalkingRadiusCoversNearest) already refuses to run in that case, so this never fires
  // mid-expansion on its own.
  exitClusterExpansion({ restoreRadius: false, forgetInHistory: true });
  state.outOfRadiusRevealFilters = [];
  refreshNearbyRadiusView(options);
}

// Is the walking-radius ring empty -- nothing of the active kinds actually inside it? Reads the
// memoized in-radius scan every draw already runs (overviewItemsForActiveFilter, index.html)
// rather than measuring again: state.overviewOutsideRadiusFallback is set by that same scan
// precisely when it had to reach past the radius to find anything at all.
function nearbyRadiusIsEmpty() {
  // "Show all distances" deliberately ignores the radius, so there is no empty ring to fix.
  if (walkingRadiusOff()) return false;
  const entries = overviewItemsForActiveFilter();
  return state.overviewOutsideRadiusFallback || entries.length === 0;
}

// Grows the walking radius back to whatever still has something in it, as the user walks. Zoomed
// right in on one find (now that the floor lets the ring close to ~21 m), walking away from it
// leaves a ring with nothing inside and a map zoomed into empty ground -- so a fix that empties
// the ring lifts it to the current floor, i.e. just past the nearest remaining highlighted
// location, and the camera fitted to the ring zooms out with it.
//
// Grow-only, and only as far as the floor: a deliberately wide radius is never pulled in, and
// the radius the user chose is never overridden while it still has something to show.
//
// Returns the radius to grow to, or null for "leave it alone" -- split out from the applying
// wrapper below so a caller mid-way through its own state change can fold the new radius into
// one refresh instead of triggering a second one.
function walkingRadiusGrowBackMinutes() {
  if (!state.dataLoaded || zoomGestureLive() || nearbyTooFar()) return null;
  // Trees keep arriving after dataLoaded. Until they land the ring can look empty only because the
  // nearest chunk is missing, and growing it then would leave it wider for good.
  if (treesLoading()) return null;
  // A real selection or an expanded cluster is its own view: refreshNearbyRadiusView would
  // replace it with the Nearby list. The radius is re-checked on the next fix after it closes.
  if (hasRealSelection() || state.clusterExpanded || state.clusterZoomed) return null;
  // Mid-slide to a browsed spot the camera is easing between two framings of the ring
  // (maxNearbyHeadingUpScale, index.html); resizing the ring underneath that is the one thing
  // that slide is built to avoid. The next fix picks it up once the slide has landed.
  if (nearbyOriginTransitionActive()) return null;
  const origin = nearbyOrigin();
  if (!origin) return null;
  // Changing filters can make the current ring empty without the reader having moved. Do not
  // reinterpret that as permission to widen the radius to the nearest out-of-radius fallback:
  // on Nearby the map remains focused on the radius the reader chose, even when the list names
  // a distant match. Once the origin has genuinely moved, normal empty-ring recovery resumes.
  if (state.nearbyFilterChangeOrigin) {
    const movedMetres = distanceMetres(
      state.nearbyFilterChangeOrigin.latitude,
      state.nearbyFilterChangeOrigin.longitude,
      origin.latitude,
      origin.longitude,
    );
    if (movedMetres <= STABLE_NEARBY_ORIGIN_HYSTERESIS_METRES) return null;
    state.nearbyFilterChangeOrigin = null;
  }
  if (!nearbyRadiusIsEmpty()) return null;
  const floor = ceilWalkingMinutes(walkingRadiusFloorMinutes(origin));
  return floor > state.walkingDistanceMinutes ? floor : null;
}

// The "outside your search area" state's button (outsideSearchAreaHtml, js/app.js): widens the walking radius to the one
// that reaches the closest match. The Settings slider and the URL follow, like any other change of radius.
function widenSearchRadiusFromNearbyList(minutes) {
  if (!Number.isFinite(minutes) || minutes <= state.walkingDistanceMinutes) return;
  applyWalkingRadiusChange(minutes, { animate: true });
  syncSettingsWalkSlider({ userChange: true });
}

// Applies the above. Called from the watchPosition handler (ensureLocationWatch, index.html) on
// every fix; reports whether it actually grew the radius.
function ensureWalkingRadiusCoversNearest() {
  const minutes = walkingRadiusGrowBackMinutes();
  if (minutes == null) return false;
  applyWalkingRadiusChange(minutes, { animate: true });
  syncSettingsWalkSlider();
  return true;
}

// Re-states the Settings slider from state after something *other* than the slider changed the
// radius -- a list's widen button, or the automatic
// grow-back above. The form is built once when the screen opens (settingsFormHtml, index.html),
// so without this its thumb, its floor and its label drift away from the ring drawn behind it.
// Deliberately not called from refreshNearbyRadiusView: a live slider drag goes through there on
// every "input", and writing the value back mid-drag would tug the thumb under the finger.
// The floor note ("this is as close as it gets") answers the person's own act of shrinking the
// radius, so only the gesture-end callers pass { userChange: true } to reveal it; every automatic
// path may hide it but never shows it, and it is never showing on arrival.
function syncSettingsWalkSlider({ userChange = false } = {}) {
  const range = document.getElementById("settingsWalkMins");
  if (!range) return;
  const minutes = state.walkingDistanceMinutes;
  // Same origin settingsFormHtml derives the rendered floor from.
  const floorMinutes = ceilWalkingMinutes(walkingRadiusFloorMinutes(state.userLocation));
  range.min = String(floorMinutes);
  range.step = String(floorMinutes < 1 ? WALKING_RADIUS_FINE_STEP_MINUTES : WALKING_RADIUS_STEP_MINUTES);
  range.value = String(minutes);
  const valueLabel = document.getElementById("settingsWalkMinsValue");
  if (valueLabel) valueLabel.textContent = formatWalkingRadius(minutes);
  const floorNote = document.getElementById("settingsWalkMinsFloorNote");
  if (floorNote) floorNote.hidden = minutes > floorMinutes || !(userChange || !floorNote.hidden);
}

// Moves the Nearby view's browse anchor to an arbitrary map point (see nearbyOrigin above),
// leaving the real GPS fix (state.userLocation) untouched. The move is animated by sliding the
// *origin* rather than the camera (startNearbyOriginTransition, index.html), which keeps the
// walking-radius circle still on screen and moves the map behind it -- so the camera itself is
// re-derived per frame from the interpolated origin and must not also be animated here.
// originFrom: where the origin was drawn when the caller just cleared a selection (clearSelectionForNearbyIfSelected),
// so the one slide starts from there rather than from the browse origin.
function setNearbyAnchor(latitude, longitude, point, label = null, { originFrom = null } = {}) {
  endFreePan();
  startNearbyOriginTransition(originFrom || nearbyRenderOriginPoint());
  state.nearbyAnchor = { latitude, longitude, point, label };
  // Same reasoning as applyWalkingRadiusChange: moving the browse point is the user choosing
  // what the camera should be looking at.
  state.outOfRadiusRevealFilters = [];
  refreshNearbyRadiusView({ animate: false });
  pushNearbyAnchorHistory();
}

// A selected place's own "Everything within 15 min walk" button (nearbyWithinWalkHtml,
// js/inspector.js) -- folds setNearbyAnchor's anchor move and applyWalkingRadiusChange's radius
// change into one state update and one refresh/history push, the same way
// focusNearbyOnClusterGroup folds an anchor move and a radius change together for a cluster tap,
// rather than calling each of those two functions in turn and refreshing twice.
function focusNearbyWithinWalkMinutes(latitude, longitude, minutes, label = null) {
  // Before the selection clears: the camera origin eases from where it was drawn (clearSelectionForNearby).
  const drawnFrom = clearSelectionForNearbyIfSelected();
  springInspectorBack();
  startNearbyOriginTransition(drawnFrom || nearbyRenderOriginPoint());
  state.nearbyAnchor = { latitude, longitude, point: projectLonLat(longitude, latitude), label };
  state.walkingDistanceMinutes = minutes;
  state.outOfRadiusRevealFilters = [];
  // "Everything" here is a view: every category on screen, with the reader's saved set left as it was. A view
  // with no location fix would list every place in every category, and there is no origin to sort them from,
  // so without a location it keeps the saved set instead: the Nearby list then asks for a location.
  if (state.userLocation) {
    setOverviewFilters(everythingFilterKeys(), { persist: false, render: false });
  } else {
    setOverviewFilters(loadStoredOverviewFilters(), { persist: false, render: false });
    state.overviewFiltersEphemeral = false;
  }
  exitClusterExpansion({ restoreRadius: false });
  refreshNearbyRadiusView({ animate: false });
  pushNearbyAnchorHistory();
}

// "near=<lat>,<lon>" arriving fresh -- a shared link opened cold, or a hashchange with no
// matching history traversal (applyRouteToScreen, js/app.js). The anchor counterpart to
// showRoutedSelection there: moves the Nearby browse point via the very setNearbyAnchor a map
// tap uses, so the link reproduces exactly the view tapping that spot gave whoever shared it.
// Clears any real selection first, same as showRoutedSelection clears the anchor for the
// reverse case.
function applyNearbyAnchorFromRoute(anchor) {
  // Same ease as the equivalent tap: the origin slides from where it was drawn (clearSelectionForNearby).
  const drawnFrom = clearSelectionForNearbyIfSelected();
  springInspectorBack();
  setNearbyAnchor(anchor.latitude, anchor.longitude, projectLonLat(anchor.longitude, anchor.latitude), anchor.label || null, { originFrom: drawnFrom });
}

// The counterpart to pushNearbyAnchorHistory (js/app.js), run on every popstate before the URL
// itself is re-applied: puts state.nearbyAnchor back to whatever it was on the history entry
// just landed on, so moving between clusters undoes on the browser back button and the
// inspector's own back arrow exactly like a selection does, instead of leaving the ring wherever
// the last cluster tap left it.
//
// Wrapped in routeApplyDepth (js/app.js) for the same reason applyRoute() is: refreshNearbyRadiusView
// below re-renders the Nearby list via selectOverview(), which unconditionally calls
// syncHashFromSelection() -- harmless once applyRouteFromUrl has already cleared a stale
// state.selected, but this runs *before* that, while state.selected can still be whatever real
// selection the popstate is navigating away from. Without the guard, that premature
// syncHashFromSelection() read the still-live selection, saw it didn't match the URL the browser
// had just reverted to, and pushed a *new* history entry restoring it -- so the back button landed
// on a screen showing the Nearby list (selectOverview had already rendered it) while the address
// bar and state.selected silently snapped back to the selection back was meant to leave, and the
// next back press had an extra entry to undo before the browser history matched what was on
// screen. Reported as the back button only updating the map (the anchor/camera) and not the
// inspector panel.
function restoreNearbyAnchorFromHistory(direction = null) {
  const entry = history.state;
  const snapshot = entry ? entry[NEARBY_ANCHOR_KEY] : null;
  const current = state.nearbyAnchor;
  // A group that can no longer be rebuilt from loaded data (a member gone) is just the plain
  // anchor, i.e. what this entry meant before groups were recorded.
  const cluster = snapshot && snapshot.cluster ? clusterFromHistorySnapshot(snapshot.cluster) : null;
  const sameAnchor = current && snapshot
    ? current.latitude === snapshot.latitude && current.longitude === snapshot.longitude
    : !current && !snapshot;
  const unchanged = sameAnchor && (cluster
    ? clusterSnapshotsMatch(snapshot.cluster, clusterHistorySnapshot(state.clusterExpanded))
    : true);
  if (unchanged) return;
  // This draws the screen being returned to before the route is applied, so it has to know which way it is going:
  // without it, leaving a place for the spot being browsed swaps the panel with no slide.
  const outerDirection = routeNavDirection;
  routeNavDirection = direction;
  routeApplyDepth += 1;
  try {
    stopViewportAnimation();
    state.clusterZoomed = false;
    // A restored group replaces whatever screen the entry being left was: a selection (Back
    // from a place) or Filters/Search (their entries carry no group, because opening them leaves
    // it). Done before the anchor moves, as goToInitialView does, so the camera pivot is
    // captured on the old basis; that capture owns the slide, so no second origin slide starts.
    const leavingScreen = Boolean(cluster) && (state.selected || state.filterScreenOpen || state.searchScreenOpen);
    if (leavingScreen) {
      clearSelectionForNearby();
      if (mapSetupModalActive()) dismissOnboarding();
      state.filterScreenOpen = false;
      state.searchScreenOpen = false;
      springInspectorBack();
    } else {
      startNearbyOriginTransition(nearbyRenderOriginPoint());
    }
    state.nearbyAnchor = snapshot
      ? { latitude: snapshot.latitude, longitude: snapshot.longitude, point: projectLonLat(snapshot.longitude, snapshot.latitude) }
      : null;
    state.outOfRadiusRevealFilters = [];
    // Back to the town's own list from a group the raised town came nearer for: the whole town again, by the panel's
    // button or the device's.
    if (!cluster && state.clusterExpanded && placesMapGroup()) placesMap3d.map.home();
    if (cluster) {
      // Back/Forward onto an entry written while a group was expanded: expand it again with the
      // radius it had and the real radius it will give back on exit. The entry's URL is just
      // the anchor, which this already is, so urlMatchesCurrentScreen (js/router.js) treats the
      // route as applied -- the screen was cleared above, the one change left to make.
      state.selectionCluster = null;
      state.clusterExpanded = cluster;
      // What the way back says and does, also after a reload.
      state.clusterInner = Boolean(snapshot.cluster.inner);
      state.clusterTown = snapshot.cluster.town ? loadedTownBySlug(snapshot.cluster.town) || null : null;
      // The stored radii are clamped into the range a radius can take; a pre-radius that is not a number
      // is treated as absent, leaving whatever the app already holds.
      state.walkingDistanceMinutes = clampedWalkingRadius(snapshot.cluster.radius);
      state.preClusterWalkingDistanceMinutes = clampedWalkingRadius(snapshot.cluster.preRadius)
        ?? state.preClusterWalkingDistanceMinutes;
      syncSettingsWalkSlider();
      updateCompassOverlay();
    }
    updateNearbyAnchorBar();
    // If a cluster is still expanded here, urlMatchesCurrentScreen (js/app.js) is about to force
    // applyRouteFromUrl's caller to run applyRouteToScreen right after this returns -- which drops
    // the expanded group and restores the radius it grew (exitClusterExpansion) before its own
    // refit runs. A camera tween started here, against the still-expanded group's radius, would
    // ease toward a target sized for the group; by the time the *correct* tween (that later refit)
    // tries to start, one is already in flight and alignHeadingUpNavigationViewport refuses to
    // override it (selectionCameraTransitionActive) -- so the wrong tween is the only one that
    // ever runs, and the camera settles at the wrong zoom. Reported as the back button "zooming
    // in and out a bit" rather than one steady zoom. Snapping instead of easing here is invisible
    // (nothing has painted yet), and leaves nothing in flight for the correction to compete with,
    // so only the one, right ease -- the later refit's -- is ever seen.
    // A restored group is the opposite case: nothing refits afterwards, so this is the one ease.
    const clusterAboutToExit = !cluster && Boolean(state.clusterExpanded);
    refreshNearbyRadiusView({ animate: !clusterAboutToExit, durationMs: NEARBY_ORIGIN_TRANSITION_MS });
  } finally {
    routeApplyDepth -= 1;
    routeNavDirection = outerDirection;
  }
}

// Tapping a grouped set of pins -- a same-category cluster or a cross-category "mega" badge
// (buildMapMarkers, js/renderer.js) alike -- moves the Nearby browse anchor to the group's
// centre and grows the walking radius just far enough to keep every member inside the ring, the
// same way a tap on open ground does (focusNearbyOnMapPoint). The Nearby list then reads "what's
// in this group" on its own, with no separate cluster-list screen to learn -- one interaction
// covers both kinds of group, which is the point: fewer states for the user to hold in mind.
//
// The real state change (anchor, radius, list) lands immediately, same as every other way of
// moving the Nearby view (setNearbyAnchor, restoreNearbyAnchorFromHistory); only the camera
// eases, in one direct move from wherever it already is to the group's own framing -- the same
// refreshNearbyRadiusView({ animate: true }) path a browser-back cluster undo already takes.
// An earlier version zoomed out first to show both the current and destination framing, then
// panned across, then zoomed in -- three separate tweens stitched together to narrate a long
// jump (a mega badge across the ring from an earlier browse anchor, say). In practice that read
// as the view yanking away before coming back, worse than the plain cut it was trying to avoid:
// a single ease already shows the ring and the terrain moving together, which is its own
// explanation for where the view went.
//
// Shared by focusNearbyOnClusterGroup (below) and the mega badge's own
// count display (drawMapMarkers, js/renderer.js), so the two can never disagree: the centre
// and walking radius a tap on this group will actually land on, computed once.
function clusterFocusTarget(items) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const item of items) {
    minX = Math.min(minX, item.point.x);
    maxX = Math.max(maxX, item.point.x);
    minY = Math.min(minY, item.point.y);
    maxY = Math.max(maxY, item.point.y);
  }
  const centerPoint = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const center = unprojectPoint(centerPoint);

  let maxMetres = 0;
  for (const item of items) {
    maxMetres = Math.max(maxMetres, distanceMetres(center.latitude, center.longitude, item.latitude, item.longitude));
  }
  // Same buffer walkingRadiusFloorMinutes uses to settle its nearest item clearly inside the
  // ring rather than right on its edge -- here it keeps the group's farthest member off the
  // rim too.
  // ceilWalkingMinutes, not roundWalkingMinutes: rounding to the nearest grid point can round
  // down, shrinking the ring back inside the group it was just sized to cover.
  const rawMinutes = metresToWalkingMinutes(maxMetres * WALKING_RADIUS_FLOOR_BUFFER);
  const floorMinutes = walkingRadiusFloorMinutes(center);
  const targetMinutes = ceilWalkingMinutes(clamp(rawMinutes, floorMinutes, WALKING_RADIUS_MAX_MINUTES));
  return { centerPoint, center, targetMinutes };
}

// Clears state.clusterExpanded, restoring the walking radius it grew to cover the group's own
// members (see state.preClusterWalkingDistanceMinutes) -- called from every place that leaves
// the exact-membership view (back/forward, dismissing the anchor bar, a fresh selection, the
// user taking the camera over by hand). A no-op when no cluster is expanded, so every caller
// can call it unconditionally instead of guarding first.
//
// restoreRadius: false for applyWalkingRadiusChange, the one caller where state.walkingDistanceMinutes
// has *already* been set to a new value the user just chose deliberately (the Settings slider,
// a pinch/wheel gesture) -- that choice must win, not be overwritten by the stashed one.
//
// forgetInHistory: true for the callers that leave the group while staying on the same history
// entry (dragging, wheel-zooming, resizing the ring, a Nearby re-tap): the entry's snapshot is
// rewritten without the group, so a later Back/Forward onto it shows the plain view the reader
// was last on instead of re-expanding a group they had left. Callers that navigate to a *new*
// entry (picking a place, opening a screen) must not: the entry being left keeps its group.
function exitClusterExpansion({ restoreRadius = true, forgetInHistory = false } = {}) {
  if (!state.clusterExpanded) return;
  pinSpreadHide();
  state.clusterExpanded = null;
  const previousRadius = state.preClusterWalkingDistanceMinutes;
  state.preClusterWalkingDistanceMinutes = null;
  if (restoreRadius && previousRadius != null) {
    state.walkingDistanceMinutes = previousRadius;
  }
  if (forgetInHistory) refreshHistoryEntryAnchorSnapshot();
}

function focusNearbyOnClusterGroup(cluster, { capturedOrigin = null } = {}) {
  const items = (cluster.items || []).filter(item => item && item.point
    && Number.isFinite(item.latitude) && Number.isFinite(item.longitude));
  if (!items.length) return false;
  // The group that is open already, and that no zoom parts, is spread again where it is: not opened a second time inside itself.
  const open = state.clusterExpanded;
  if (open && isOverviewScreenActive() && open.items.length === items.length && items.every((item) => open.items.includes(item)) && pinSpreadHeld(open)) {
    pinSpreadHide();
    return true;
  }

  const { centerPoint, center, targetMinutes } = clusterFocusTarget(items);

  // The cluster focus below makes the one camera move, so the expand does not re-centre first.
  springInspectorBack({ reframe: false });
  // Read before the tween is stopped: a wide-shot first leg paces the origin slide, so once its
  // tween is cleared the old slide reads as finished and the origin and the 3D pivot would snap to
  // the old group's final state instead of continuing from what is on screen.
  const drawnOrigin = nearbyRenderOriginPointNow();
  const drawnPivot = tiltRampedAnchor(false);
  stopViewportAnimation();
  state.clusterZoomed = false;
  // Stashed only on the way *into* the exact-membership view, not on every nested drill-down
  // into a sub-cluster -- otherwise leaving a two-level drill-down would only undo the inner
  // tap's own radius change, not the original one from before either tap.
  // A group opened from inside another goes back to that one, not to the town.
  state.clusterInner = Boolean(state.clusterExpanded);
  if (!state.clusterExpanded) {
    state.preClusterWalkingDistanceMinutes = state.walkingDistanceMinutes;
    // The town the group was opened from, if any: the way back names it.
    state.clusterTown = typeof townFrameScope === "function" ? townFrameScope()?.town || null : null;
  }
  // Expanding a cluster always surfaces the Nearby list with its members, even when the tap
  // landed on the map behind a secondary screen (Filter/Settings/Report/Search) -- unlike a tap
  // on open ground, which deliberately leaves those screens open (see handleMapClick's own
  // comment: "Neither ever dismisses the screen itself"), a cluster tap has one specific thing
  // to show right now, the group it just expanded, and that has nowhere to go but the Nearby
  // list. Mirrors the real-selection branch of focusNearbyOnMapPoint, which closes the same
  // screens for the same reason. Clearing these before refreshNearbyRadiusView runs below is
  // what lets its own `if (!secondaryScreenActive()) selectOverview()` actually fire.
  state.filterScreenOpen = false;
  state.searchScreenOpen = false;
  if (state.selected && ["settings", "report", "community"].includes(state.selected.type)) {
    capturedOrigin = clearSelectionForNearbyIfSelected() || capturedOrigin;
  }
  // Same slide restoreNearbyAnchorFromHistory/setNearbyAnchor use for any other anchor move --
  // started from wherever the ring is currently drawn so it continues smoothly even if this
  // lands mid an earlier slide, rather than cutting straight to the new centre. The tapped group
  // grows into the ring, and like every programmatic move the old set is held and the fresh set
  // replaces it once the last leg lands (markerGroupingPaused).
  // A selection cleared just before (by the caller or the branch above) slides from where the origin was drawn
  // then, which is not what is read now: the clear dropped any in-flight Nearby slide.
  startNearbyOriginTransition(capturedOrigin || drawnOrigin, capturedOrigin ? capturedOrigin.pivot : drawnPivot);
  state.nearbyAnchor = { latitude: center.latitude, longitude: center.longitude, point: centerPoint };
  state.walkingDistanceMinutes = targetMinutes;
  state.outOfRadiusRevealFilters = [];
  // Narrows the map and the Nearby list to exactly this group's own members (see
  // buildNearbyIconLookup, js/renderer.js, and expandedClusterOverviewEntries, js/app.js) --
  // not a fresh within-radius scan from the new anchor. A scan can't promise the count the
  // badge just showed: the radius above routinely reaches past the group's own farthest member
  // into whatever else is standing nearby in a dense patch of forest (its own floor and grid
  // rounding alone can double it), and a fresh scan from the new anchor regroups differently. Reading the group's
  // own items directly is the only way the list and the badge that opened it can agree. Items
  // may still re-cluster into smaller badges at the new zoom -- that's the recursive
  // drill-down findClusterHit's own comments already describe -- but the *underlying* item
  // count never grows or shrinks on the way in.
  state.clusterExpanded = cluster;
  syncSettingsWalkSlider();
  // Pan-then-zoom to the group's own framing, rather than easing position and scale at once:
  // the tapped group is already on screen (that's how it got tapped), so sliding it to the
  // middle of today's view before zooming in on it reads as "the camera found the group, then
  // moved in on it" instead of a single rushed zoom that happens to also be panning. See
  // alignHeadingUpNavigationViewport's stagePanThenZoom branch (js/app.js). Not the old
  // zoom-out/pan/zoom-in tour (three tweens, abandoned for reading as a yank away and back) --
  // this is two. In 3D tilt a group outside the tilted view, or too far to pan to, is not "already
  // on screen": the first leg then pans out only as far as needed to show the old and new places
  // together (capped, STAGED_WIDE_FRAMING_MIN_SCALE_RATIO), and the second zooms in on the group. refreshNearbyRadiusView handles the nearest-tree rescan, the Nearby list, the
  // anchor bar, and ensureOverviewTargetsVisible's own camera fit. Matches the nearby-origin
  // slide's own duration (started above, via startNearbyOriginTransition -- always
  // NEARBY_ORIGIN_TRANSITION_MS) so the camera's fly-to-cluster tween and the ring/pin reveal
  // land on the same frame -- see nearbyRevealInProgress.
  refreshNearbyRadiusView({ animate: true, durationMs: NEARBY_ORIGIN_TRANSITION_MS, stagePanThenZoom: true });
  pushNearbyAnchorHistory();
  return true;
}

// The anchor bar's button. From a group opened on a town it goes back one step: to the group it was opened from, or to the
// list and the town the first group was opened from.
function resetNearbyAnchor() {
  if (state.clusterExpanded && state.clusterTown && canGoBackInApp()) {
    navigateBack();
    return;
  }
  // On a town this way back frames it whole again, so the map is no longer where the reader moved it.
  if (townFrameScope()) state.townCameraMovedFor = null;
  clearNearbyAnchor();
}

function clearNearbyAnchor({ slide = true } = {}) {
  if (!state.nearbyAnchor) return;
  if (slide) startNearbyOriginTransition(nearbyRenderOriginPoint());
  // With no slide the ground stays where it is drawn: a turned map rotates about the origin, which is about to move.
  const held = !slide && state.userLocation ? state.userLocation.point : null;
  const heldAt = held && worldToScreenFlat(held);
  state.nearbyAnchor = null;
  if (held) {
    const moved = worldToScreenFlat(held);
    state.viewport.tx += heldAt.x - moved.x;
    state.viewport.ty += heldAt.y - moved.y;
  }
  state.outOfRadiusRevealFilters = [];
  // Dismissing the anchor bar is as much an exit from an expanded cluster as tapping open
  // ground is (focusNearbyOnMapPoint) -- left set, the list/map stayed narrowed to a group with
  // no relation to wherever GPS-based browsing resumes.
  exitClusterExpansion();
  refreshNearbyRadiusView({ animate: !slide && !prefersReducedMotion(), durationMs: slide ? undefined : ANCHORED_DRAG_RETURN_MS });
  pushNearbyAnchorHistory();
}

// Hides the bar with the entry animation played backwards (css/inspector.css): the card fades
// out first, then the space collapses, and only when that finishes is `hidden` set. Falls back to
// hiding at once when animation is unavailable or reduced motion is requested.
function hideNearbyAnchorBar(bar) {
  if (bar.classList && bar.classList.contains("is-leaving")) return;
  const animates = bar.classList && typeof bar.getAnimations === "function"
    && !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (!animates) {
    bar.hidden = true;
    return;
  }
  const finish = () => {
    cancelNearbyAnchorBarExit(bar);
    bar.hidden = true;
  };
  bar.classList.add("is-leaving");
  bar._leaveHandler = (event) => {
    if (event.animationName === "nearby-anchor-space-out") finish();
  };
  bar.addEventListener("animationend", bar._leaveHandler);
  bar._leaveTimer = setTimeout(finish, 1200);
}

function cancelNearbyAnchorBarExit(bar) {
  if (bar._leaveHandler) bar.removeEventListener("animationend", bar._leaveHandler);
  clearTimeout(bar._leaveTimer);
  bar._leaveHandler = null;
  bar._leaveTimer = null;
  if (bar.classList) bar.classList.remove("is-leaving");
}

// The one-off notice after ?nuke=true could not refresh the app (nuke.html leaves "nuke-refresh-failed"
// in sessionStorage). It is read once and removed, so a reload never repeats it; it goes after a few
// seconds, on a tap or on Escape.
function showRefreshNotice() {
  const notice = els.refreshNotice;
  let failed = false;
  try {
    failed = sessionStorage.getItem("nuke-refresh-failed") === "1";
    sessionStorage.removeItem("nuke-refresh-failed");
  } catch {}
  if (!notice || !failed) return;
  const onKey = (event) => { if (event.key === "Escape") dismiss(); };
  const dismiss = () => {
    clearTimeout(notice._dismissTimer);
    document.removeEventListener("keydown", onKey);
    hideNearbyAnchorBar(notice);
  };
  notice.addEventListener("click", dismiss, { once: true });
  document.addEventListener("keydown", onKey);
  notice.hidden = false;
  notice._dismissTimer = setTimeout(dismiss, 6000);
}

// Shows/hides #nearbyAnchorBar, the way back from a browsed spot. It lives in the inspector
// chrome rather than inside the Nearby list's own HTML because Filters, Settings and Report all
// keep drawing the walking-radius circle around the browse anchor behind them (see
// secondaryScreenActive) -- while the notice was part of the list, opening any of those three
// left the user browsing a spot with nothing on screen offering to undo it. Hidden only for a
// real selection, which replaces that whole map view anyway (hasRealSelection).
function updateNearbyAnchorBar() {
  const bar = els.nearbyAnchorBar;
  if (!bar) return;
  const show = !!(state.nearbyAnchor && !hasRealSelection());
  if (show) {
    cancelNearbyAnchorBarExit(bar);
    bar.hidden = false;
  } else if (!bar.hidden) {
    hideNearbyAnchorBar(bar);
  }
  // Far from the forest the walking radius is centred on High Beach whatever the visitor's real fix
  // says, so "Use my location" would only put them back on the same view. Keep the wording, drop the button.
  // Without a real fix the chip can only return to the High Beach stand-in, so it says so rather than
  // offering "Use my location", which it never asks for.
  const resetButton = bar.querySelector('[data-action="reset-nearby-anchor"]');
  if (resetButton) {
    // On a town the way back is to the town (the frame is the town, not the reader), wherever the reader is.
    const townFrame = state.clusterExpanded && state.clusterTown ? { town: state.clusterTown } : typeof townFrameScope === "function" ? townFrameScope() : null;
    resetButton.hidden = !townFrame && isFarFromForest();
    const resetLabel = resetButton.querySelector(".nearby-anchor-reset-label");
    if (resetLabel) resetLabel.textContent = townFrame ? (state.clusterExpanded && state.clusterInner ? "Back" : `Back to ${townFrame.town.name}`) : hasRealLocation() ? "Use my location" : "Back to High Beach";
  }
  // A group that opens or closes takes the map's own "back" pill with it, or brings it.
  if (typeof syncWalkBackButton === "function") syncWalkBackButton();
  // Mid-exit the card keeps its old wording; the generic fallback would flash in as it fades out.
  if (bar.classList && bar.classList.contains("is-leaving")) return;
  // Names the spot when the browse point came from a place (its own inspector's walk card or a
  // related link), so the reader sees whose neighbourhood they are looking at; a bare map tap
  // keeps the generic wording.
  const text = bar.querySelector(".nearby-anchor-bar-text");
  if (text) {
    const label = state.nearbyAnchor && state.nearbyAnchor.label;
    const group = state.clusterExpanded;
    text.textContent = group && group.items.length > 1 && pinSpreadHeld(group) ? `${group.items.length} places at this spot`
      : label ? `Showing places near ${label}` : "Showing places near your chosen spot";
  }
}

// Called from handleMapClick (js/inspector.js) whenever a map tap should move the Nearby view
// rather than select something: a tap on open ground anywhere, or a tap outside the nearest
// area (above) that is not on a location pin -- pins there select instead. The tapped spot becomes the
// Nearby view's browse origin -- the walking
// radius is redrawn around it and the nearby list re-reads from it, without touching the real
// GPS fix. An open-ground tap relocates at any distance, including inside the current radius.
//
// A tap made while a selection or an expanded group is open also leaves that view: the anchor
// is set *before* goToInitialView() so its single re-fit already frames the tapped spot,
// rather than fitting the old origin and then animating a second time.
function focusNearbyOnMapPoint(lonLat, worldPoint) {
  // A deliberate map tap that refocuses Nearby leaves a failed-boot error, like a Nearby re-tap does.
  _bootFailureShown = false;
  endFreePan();
  // Defensive reset: state.clusterZoomed should already be false by the time any tap lands
  // (focusNearbyOnClusterGroup clears it itself, synchronously, before its own camera ease
  // starts), but clearing it here too means a plain open-ground tap can never be silently
  // blocked by a stale flag left over from some earlier interaction.
  state.clusterZoomed = false;
  stopViewportAnimation();
  if (!state.userLocation) {
    // No GPS fix yet, so there is no Nearby view to move. On the Nearby screen itself, keep the
    // long-standing reset-to-the-whole-forest behaviour rather than anchoring a radius nothing
    // can populate -- but that reset is also what closes an open screen, and a map tap must
    // never dismiss Filter/Settings/Report, so from those a tap with no fix simply does nothing.
    if (!secondaryScreenActive()) goToInitialView();
    return false;
  }
  // hasRealSelection(), not state.selected: the Settings/Report pseudo-selections are also
  // truthy, and taking this branch from them dismissed the very screen the tap must never
  // dismiss. They behave like plain Nearby here -- move the anchor, leave the screen open.
  if (hasRealSelection() || state.clusterExpanded) {
    // Keep the selected-location path visually consistent with an ordinary Nearby anchor move.
    // Without this, the anchor snapped to the new point while the camera refit started from the
    // old origin, producing a brief jump when leaving a selected location.
    startNearbyOriginTransition(nearbyRenderOriginPoint());
    state.nearbyAnchor = { latitude: lonLat.latitude, longitude: lonLat.longitude, point: worldPoint };
    refreshNearestTreeForNearbyOrigin();
    goToInitialView();
    updateNearbyAnchorBar();
  } else {
    springInspectorBack({ reframe: false });
    setNearbyAnchor(lonLat.latitude, lonLat.longitude, worldPoint);
  }
  return true;
}

// --- Zoom gesture --------------------------------------------------------------------------
//
// One notion of "a zoom gesture is live" for every continuous zoom input: the two-finger
// or Safari pinch and
// the map-scale wheel zoom. While any is live the item pins on screen stay painted
// and nothing item-related is calculated (see buildActiveMapMarkers, js/renderer.js); when the last one
// ends the fresh set replaces them. Each input names itself, so overlapping inputs (a wheel
// glide still settling as fingers land) keep the gesture live until all of them have ended.
const _zoomGestureSources = new Set();
function zoomGestureLive() {
  return _zoomGestureSources.size > 0;
}

// --- Marker grouping pause ----------------------------------------------------------------------
//
// A zoom gesture is one reason item pins and clusters stop being rebuilt; a
// programmatic transition is the other. While a camera tween that changes the scale (or sweeps a
// deliberate zoom-out arc) or a browse-origin slide is in flight, the scale and/or the item set
// changes frame to frame, so rebuilding each frame would visibly merge, split and re-form groups.
// The two share one state, markerGroupingPaused(): the set that was on screen is frozen and stays
// painted, nothing is built or tappable, and the fresh set replaces it when the last reason ends. A programmatic pan with no scale change never pauses (it never regroups);
// a user's free pan (below) does, so the pins for what the map settles on are scanned once.
//
// Each reason names itself so overlapping ones count: "camera" (moveCamera, js/app.js) and
// "originSlide" (startNearbyOriginTransition, js/app.js), "pan" (a free-panned map being dragged
// or settling, panPauseHeld), plus the gesture sources above. A compound
// transition (a cluster tap's slide with its staged pan then zoom, Back/forward mid-flight) holds the
// pause across all of its legs: one freeze at the start, one swap after the last leg lands.
const _markerPauseSources = new Set();

function markerGroupingPaused() {
  // Self-healing: a transition that has gone is dropped before the answer is given, so nothing that
  // asks (a tap's hit test, the paint) can see a pause that nothing is holding open any more.
  if (_markerPauseSources.size) reconcileMarkerPauses();
  // On the raised 3D town the pins go by its own camera, not by the 2D one that moves out of sight behind it.
  if (typeof placesMapPinned === "function" && placesMapPinned()) return false;
  return _zoomGestureSources.size > 0 || _markerPauseSources.size > 0;
}

// True while a programmatic transition (not a live zoom gesture) is what pauses grouping.
function programmaticMarkerPauseActive() {
  return _zoomGestureSources.size === 0 && markerGroupingPaused();
}

function beginMarkerPause(source) {
  if (_markerPauseSources.has(source)) return;
  _markerPauseSources.add(source);
}

function endMarkerPause(source) {
  if (!_markerPauseSources.delete(source) || markerGroupingPaused()) return;
  revealMapPinsAfterZoom();
}

// A pause whose transition has gone (a tween replaced or cancelled by a path that never reached
// endMarkerPause, a slide dropped by a selection) must not leave the pins hidden: checked once per
// frame, before anything is painted. The selection transition owns the markers while it holds the
// map, so a pause that was begun before it takes over ends here too.
let _reconcilingMarkerPauses = false;
function reconcileMarkerPauses() {
  if (!_markerPauseSources.size || _reconcilingMarkerPauses) return;
  _reconcilingMarkerPauses = true;
  try {
    reconcileMarkerPausesNow();
  } finally {
    _reconcilingMarkerPauses = false;
  }
}

function reconcileMarkerPausesNow() {
  const selectionOwns = state.selectionTransition.mapHeld && hasRealSelection();
  if (_markerPauseSources.has("camera") && (state.viewportAnimationTo == null || selectionOwns)) endMarkerPause("camera");
  // The slide's pause outlasts the slide itself while a camera tween it overlaps is still flying:
  // the slide object is dropped as soon as a tween runs (prepareCanvasForDraw), so the slide is judged
  // by its own end time (nearbyOriginSlideHoldsPause, js/app.js), not by whether the object survives.
  if (_markerPauseSources.has("originSlide") && (!nearbyOriginSlideHoldsPause() || selectionOwns)) endMarkerPause("originSlide");
  // A pan pause whose drag and settle timer are both gone (or whose free pan has ended) would leave the pins hidden.
  if (_markerPauseSources.has("pan") && (!panPauseHeld() || selectionOwns)) endMarkerPause("pan");
  if (_markerPauseSources.has("ahead") && (!aheadPinSwapHolds() || selectionOwns)) endMarkerPause("ahead");
}

function beginZoomGesture(source) {
  if (_zoomGestureSources.has(source)) return;
  const wasLive = zoomGestureLive();
  _zoomGestureSources.add(source);
  if (wasLive) return;
  // The sheet's footprint is read afresh now and then held for the gesture (dropFrameOverlapRect, js/app.js).
  _overlapRectCache = undefined;
  _gestureSettledOverlapRect = undefined;
}

function endZoomGesture(source) {
  if (!_zoomGestureSources.delete(source) || zoomGestureLive()) return;
  _gestureSettledOverlapRect = undefined;
  if (!markerGroupingPaused()) revealMapPinsAfterZoom();
}

// Set when endAllZoomGestures ends a gesture of two resting fingers that are still down (see endMapPointer).
let _restingPinchEndedEarly = false;

// Ends every zoom input still holding the gesture open, the way its own end event would. The safety
// net for a gesture whose end never arrives (the tab hidden or blurred mid-pinch, pointers lost with
// no pointerup/pointercancel/lostpointercapture, a Safari gesturestart with no gestureend, the
// screen changing under it): without it the pins would stay hidden and the list stale for good.
function endAllZoomGestures({ dropPointers = false } = {}) {
  const heldPause = state.freePan && (_markerPauseSources.has("pan") || state.dragging);
  if (dropPointers) {
    state.pinchHandover = null;
    _restingPinchEndedEarly = false;
    // Lost fingers go whatever is (or is not) live below: left behind they would make the next single-finger press
    // count as multi-touch, and the map would not drag.
    state.activePointers.clear();
    state.dragging = false;
    state.anchoredDragHold = false;
    state.multiTouchOccurred = false;
    els.canvas.classList.remove("dragging");
  }
  // Fingers still down that had only rested: the one left after a lift has still not asked to pan.
  if (state.freePanPinch?.waiting && state.activePointers.size >= 2) _restingPinchEndedEarly = true;
  // A free-pan pinch whose end never arrives (its pointers are dropped below) lets the pins back.
  endFreePanPinch();
  // A drag whose end never arrives must not keep the pan pause open: the map settles where it is.
  // The pointers go whether or not a pan pause is open: a selected place's pinch holds no pause, and pointers the
  // page will never hear lifted would keep settlePan waiting for them for ever.
  if (heldPause) schedulePanSettle();
  if (!zoomGestureLive()) return;
  cancelZoomChase();
  // Whatever source is left (a custom one) must not keep the pins hidden.
  for (const source of Array.from(_zoomGestureSources)) endZoomGesture(source);
}

function currentPinchDistance() {
  const points = Array.from(state.activePointers.values());
  if (points.length < 2) return null;
  return Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
}

// -- Wheel and trackpad zoom ------------------------------------------------------------------------------
//
// One wheel notch (~100px of deltaY) takes a 1.22x step. A trackpad pinch arrives as ctrl+wheel with much smaller deltas
// (a whole pinch is often under 100px in total), so it is scaled up.
const WHEEL_ZOOM_RATE_PER_PIXEL = Math.log(1.22) / 100;
const TRACKPAD_PINCH_RATE_MULTIPLIER = 4;

// deltaY is in whichever unit deltaMode names -- pixels on every trackpad and most wheels, but
// Firefox reports a mouse wheel in lines, and page mode exists. Normalised to pixels so one
// notch means the same step everywhere.
const WHEEL_LINE_HEIGHT_PX = 16;
const WHEEL_PAGE_HEIGHT_PX = 100;

function normalizeWheelPixels(event) {
  const delta = Number(event.deltaY);
  if (!Number.isFinite(delta)) return 0;
  if (event.deltaMode === 1) return delta * WHEEL_LINE_HEIGHT_PX;
  if (event.deltaMode === 2) return delta * WHEEL_PAGE_HEIGHT_PX;
  return delta;
}

// The screen's row of the gesture table (MAP_GESTURE_RULES, js/map-gestures.js), from the facts of the screen on show.
// Every screen zooms the map with a pinch or wheel; the row only says whether a gesture takes the camera as a free pan.
function mapGesturePolicyNow() {
  const navigated = Boolean(state.selected && selectedCompassTarget());
  return mapGesturePolicy({
    townMap: townMapShowing(),
    community: communityScreenOpen(),
    walk: Boolean(walkScreen()) && !navigated,
    selected: Boolean(state.selected) && !secondaryScreenActive() && !state.searchScreenOpen,
    survey: radiusOffSurvey(),
    ahead: Boolean(state.aheadView || aheadViewWanted()),
  });
}

// -- Zooming a free-panned map about where the user is looking --------------------------------------
//
// While the map is panned away, a pinch (two fingers, Safari's trackpad gesture) zooms the camera
// about the middle of the fingers instead of resizing the walking radius around the user, and the
// middle moving pans. The radius, the list and the free pan itself are left alone; the pins stay
// hidden for it and one rescan runs when it settles. Wheel steps do the same through zoomAt.
const FREE_PAN_GESTURE_IDLE_MS = 1500;
// Safari's gesture events give a scale and no finger distance: read as fingers this far apart (CSS px).
const GESTURE_PINCH_SPAN_PX = 200;
let _freePanGestureWatchdog = null;

function freePanZoomFocus(point) {
  let world = screenToWorld(point.x, point.y);
  let at = point;
  // Tilt can put the point on the horizon, where the unprojection has no ground: use the view centre.
  if (!world || !Number.isFinite(world.x) || !Number.isFinite(world.y)) {
    at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
    world = screenToWorld(at.x, at.y);
  }
  return { world, at };
}

function startFreePanPinch(kind, point, distance) {
  if (state.freePanPinch) {
    // A repeated gesturestart on a Safari-owned pinch: its cumulative scale restarts at 1, so measure from here.
    // It is the same pinch, so the pan-limit allowance recorded when it began stands (the view has only been held
    // within it since); a fresh one would be taken from a view the limit already shaped.
    if (kind === "gesture" && state.freePanPinch.kind === "gesture") {
      state.freePanPinch.from = point;
      const focus = freePanZoomFocus(point);
      const live = state.freePanPinch;
      live.baseScale = state.viewport.scale;
      live.baseDistance = distance;
      live.ratioBase = 1;
      live.world = focus.world;
      live.offset = { x: focus.at.x - point.x, y: focus.at.y - point.y };
    }
    return;
  }
  // Fingers that only rest on the map (a hand holding the phone up) must not stop it following the reader: where the
  // gesture would start a free pan, which holds the map's heading still, it waits for them to move (freePanPinchMoved).
  // An open group holds the camera too: they must move before they leave it.
  const waiting = !state.freePan && (Boolean(state.clusterExpanded) || (freePanEligible() && !townMapShowing()));
  state.freePanPinch = {
    kind,
    waiting,
    baseDistance: distance,
    baseAngle: kind === "pointers" ? pinchAngle() : null,
    twistSlop: null,
    baseHeading: null,
    span: kind === "pointers" ? distance : GESTURE_PINCH_SPAN_PX,
    from: point,
    mid0: point,
    zooming: false,
    slid: false,
    // The screen it began on: leaving it ends the pinch even where no free pan exists to end it (reconcileFreePan).
    screen: freePanScreenKey(),
  };
  if (!waiting) takeCameraForPinch();
}

// The pinch takes the camera, from the view on screen now and the fingers' middle (pinch.from), so the ground under them
// then stays under them.
function takeCameraForPinch() {
  const pinch = state.freePanPinch;
  const point = pinch.from;
  pinch.waiting = false;
  // As zoomMapStep does: an open group would else frame itself again at the next heading or fix.
  state.clusterZoomed = false;
  exitClusterExpansion({ forgetInHistory: true });
  // Community for someone far from the forest has no anchored camera to leave, so no free pan (and no
  // recentre button) to begin: the pinch just zooms the map where it is.
  if (freePanEligible() && !townMapShowing()) beginFreePan();
  markMapMovedAway();
  stopViewportAnimation();
  cancelZoomChase();
  beginPanLimitGesture();
  const focus = freePanZoomFocus(point);
  pinch.baseScale = state.viewport.scale;
  if (pinch.gestureBaseScale != null) {
    pinch.gestureBaseScale = pinch.baseScale;
    // Safari's scale runs from its gesturestart, so it has the same slop to take off.
    pinch.gestureRatioBase = pinch.ratioBase || 1;
  }
  pinch.world = focus.world;
  // How far the fingers' middle sits from the point the zoom is anchored on (non-zero only on the fallback).
  pinch.offset = { x: focus.at.x - point.x, y: focus.at.y - point.y };
  beginZoomGesture("freePanPinch");
  // The pin pause above already hides the pins; nothing in the radius or list changes.
}

// Whether two fingers have really pinched or moved together, by the same slop that tells a drag from a tap.
function freePanPinchMoved(pinch, ratio, point) {
  const moved = Math.hypot(point.x - pinch.from.x, point.y - pinch.from.y) / pixelRatio();
  return moved > TOUCH_TAP_SLOP_PX || Math.abs(ratio - 1) * pinch.span > TOUCH_TAP_SLOP_PX;
}

// The slop a waiting pinch crossed told it from a resting hand, so it is not then zoomed or panned in one step: only
// what is past it applies, to the spread and to the fingers' middle alike, as with a finger drag.
function spendPinchSlop(pinch, ratio, point) {
  const grown = (ratio - 1) * pinch.span;
  const pinched = Math.abs(grown) > TOUCH_TAP_SLOP_PX;
  pinch.ratioBase = pinched ? 1 + (Math.sign(grown) * TOUCH_TAP_SLOP_PX) / pinch.span : ratio;
  const dx = point.x - pinch.from.x;
  const dy = point.y - pinch.from.y;
  const carried = Math.hypot(dx, dy);
  const reach = TOUCH_TAP_SLOP_PX * pixelRatio();
  if (carried <= reach) pinch.from = point;
  else pinch.from = { x: pinch.from.x + (dx / carried) * reach, y: pinch.from.y + (dy / carried) * reach };
}

function applyFreePanPinch(ratio, point, twisted = 0) {
  const pinch = state.freePanPinch;
  if (!pinch || !(ratio > 0) || !Number.isFinite(ratio)) return;
  const turn = pinchTurn(pinch, twisted);
  if (pinch.waiting) {
    if (!turn && !freePanPinchMoved(pinch, ratio, point)) return;
    spendPinchSlop(pinch, ratio, point);
    takeCameraForPinch();
  }
  const scale = clamp(pinch.baseScale * (ratio / (pinch.ratioBase || 1)), freePanScaleFloor(pinch.baseScale), freePanScaleCeiling(pinch.baseScale));
  if (turn) {
    stopNorthEase();
    if (pinch.baseHeading == null) pinch.baseHeading = mapHeadingNow();
    setUserHeading(pinch.baseHeading - turn);
  }
  const to = viewportTranslationFor(pinch.world, { x: point.x + pinch.offset.x, y: point.y + pinch.offset.y }, scale);
  state.viewport.scale = scale;
  state.viewport.tx = to.tx;
  state.viewport.ty = to.ty;
  clampViewportToPanBounds();
  requestDraw();
}

function currentPinchMidpoint() {
  const points = Array.from(state.activePointers.values());
  if (points.length < 2) return null;
  return canvasPoint({ clientX: (points[0].x + points[1].x) / 2, clientY: (points[0].y + points[1].y) / 2 });
}

function updateFreePanPinch() {
  const pinch = state.freePanPinch;
  const distance = currentPinchDistance();
  const mid = currentPinchMidpoint();
  if (!pinch || pinch.kind !== "pointers" || distance == null || !mid || !pinch.baseDistance) return;
  if (twoFingerSlideHeld(pinch, distance, mid)) return;
  const twisted = pinch.baseAngle == null ? 0 : shortestCompassDelta(pinch.baseAngle, pinchAngle());
  applyFreePanPinch(distance / pinch.baseDistance, mid, twisted);
}

// The pinch is the first two fingers down. When one of them lifts with a third still on the map, it is measured afresh
// from the new pair: against the old pair's spread, fingers that have not moved would read as a zoom.
function rebaseFreePanPinch() {
  const pinch = state.freePanPinch;
  const distance = currentPinchDistance();
  const mid = currentPinchMidpoint();
  if (!pinch || pinch.kind !== "pointers" || !distance || !mid) return;
  pinch.baseDistance = distance;
  pinch.span = distance;
  pinch.from = mid;
  pinch.baseAngle = pinchAngle();
  pinch.twistSlop = null;
  pinch.baseHeading = null;
  if (pinch.waiting) return;
  // A pinch already zooming carries on from the view it has reached, about the new pair's middle.
  const focus = freePanZoomFocus(mid);
  pinch.world = focus.world;
  pinch.offset = { x: focus.at.x - mid.x, y: focus.at.y - mid.y };
  pinch.ratioBase = pinch.baseScale / state.viewport.scale;
}

function endFreePanPinch({ settle = true } = {}) {
  clearTimeout(_freePanGestureWatchdog);
  _freePanGestureWatchdog = null;
  if (!state.freePanPinch) return;
  state.freePanPinch = null;
  if (settle && state.freePan) schedulePanSettle();
  endZoomGesture("freePanPinch");
}

function armFreePanGestureWatchdog() {
  clearTimeout(_freePanGestureWatchdog);
  _freePanGestureWatchdog = setTimeout(endFreePanPinch, FREE_PAN_GESTURE_IDLE_MS);
}

// Pointer capture throws (NotFoundError) for a pointer the browser has already finished with --
// which happens routinely on touch when a gesture is interrupted (an incoming call, the app
// backgrounding, the browser claiming the gesture for its own edge swipe). An uncaught throw
// mid-handler used to abort the rest of pointerup, leaving state.dragging true and the lifted
// finger still in state.activePointers forever: the map then ignored every subsequent gesture
// until the page was reloaded.
function capturePointerSafely(element, pointerId) {
  try { element.setPointerCapture(pointerId); } catch {}
}

function releasePointerSafely(element, pointerId) {
  try {
    if (element.hasPointerCapture && !element.hasPointerCapture(pointerId)) return;
    element.releasePointerCapture(pointerId);
  } catch {}
}

// Begins (or resumes) a single-finger pan from wherever the given pointer currently is.
// Shared by pointerdown and the pointerup/pointercancel path that drops a multi-touch gesture
// back to one finger: without the latter, lifting one of two fingers left state.dragging false
// while a finger was still on the glass, so the map went completely dead to that finger --
// the user had to lift off entirely and start again.
// After two fingers, the leftover finger drifts a little as the other lifts. It may not start a
// pan (and so hide the ring) until it has travelled this far (CSS px).
const PINCH_HANDOVER_SLOP_PX = 40;

function beginMapDrag(clientX, clientY) {
  // The viewport has to be still before dragStart snapshots it -- otherwise the drag and a
  // running animation both write state.viewport.tx/ty and fight each other. pointerdown already
  // stops animations; the multi-touch handover does not, and the pinch it just ended queues an
  // animated settle of its own (the pan settle).
  stopViewportAnimation();
  state.dragging = true;
  // A pointer that has already travelled (the handover from a two-finger gesture) holds the
  // anchored camera from the start; a fresh press holds it only once it crosses the drag
  // threshold (see pointermove), so a press that never becomes a drag leaves refits untouched.
  state.anchoredDragHold = Boolean(state.moved) && navigationAnchorActive();
  state.dragApplied = null;
  beginPanLimitGesture();
  state.dragStart = {
    x: clientX,
    y: clientY,
    tx: state.viewport.tx,
    ty: state.viewport.ty,
  };
  els.canvas.classList.add("dragging");
}

// The mobile sheet and its nav bar float a few pixels in from the screen edges, so thin strips
// of map show around them. A thumb aimed at the panel's edge that lands just off it was opening
// whatever happened to be drawn there. Taps within this margin of either panel are dropped; drags
// and pinches that start there still move the map. Touch and pen only -- a mouse lands where it
// is pointed.
const PANEL_EDGE_TAP_MARGIN_PX = 16;

// ?debugtap=1 (kept for the session): a readout of the last map press, to see why a tap did or did not open a place on a real
// phone. Nothing is created, and nothing runs per press, unless the flag is on.
const tapDebug = (() => {
  if (typeof window === "undefined" || !window.location || !window.document || !window.document.body) return null;
  const flagged = /[?&]debugtap=1\b/.test(window.location.search);
  let on = flagged;
  try {
    if (flagged) window.sessionStorage.setItem("ff-debugtap", "1");
    on = flagged || window.sessionStorage.getItem("ff-debugtap") === "1";
  } catch (e) { /* storage blocked: the URL flag alone */ }
  if (!on) return null;
  // TEMPORARY diagnostic for taps on a real phone; to be removed once the tap issue is closed.
  let box = null;
  let from = null;
  const show = (lines) => {
    if (!box) {
      box = document.createElement("pre");
      box.id = "tapDebug";
      box.style.cssText = "position:fixed;top:var(--space-2);left:var(--space-2);z-index:9999;margin:0;padding:var(--space-2);pointer-events:none;"
        + "font:inherit;font-size:smaller;line-height:1.3;color:var(--surface);background:var(--ink);border-radius:var(--stat-chip-radius);white-space:pre-wrap;max-width:80vw";
      document.body.appendChild(box);
    }
    box.textContent = lines.join("\n");
  };
  const swVersion = () => { try { return state.swVersion || "-"; } catch (e) { return "-"; } };
  const build = () => `build ${typeof APP_CACHE_VERSION === "string" ? APP_CACHE_VERSION : "?"} sw ${swVersion()} page ${document.lastModified}`;
  show([build(), "press the map"]);
  return {
    press(event) { from = { x: event.clientX, y: event.clientY }; },
    record(event, { wasClick, besidePanel }) {
      const dx = from ? event.clientX - from.x : 0;
      const dy = from ? event.clientY - from.y : 0;
      let hit = "none";
      if (state.townChoosing && typeof townLabelHitRects !== "undefined" && townLabelHitRects) {
        const p = canvasPoint(event);
        const label = townLabelAt(townLabelHitRects, p.x, p.y, 44 * pixelRatio());
        if (label) hit = `label ${label.slug}`;
        else if (typeof townAtScreenPoint === "function") { const t = townAtScreenPoint(p); if (t) hit = `area ${t.slug}`; }
      }
      show([build(), `pointer ${event.pointerType}  moved ${Math.hypot(dx, dy).toFixed(1)}px (dx ${dx.toFixed(1)} dy ${dy.toFixed(1)})`,
        `counted as tap: ${wasClick}  beside panel rejected: ${besidePanel}`, `hit: ${hit}  townChoosing: ${Boolean(state.townChoosing)}`]);
    },
  };
})();

function tapIsOnTownLabel(event) {
  if (!state.townChoosing || typeof townLabelHitRects === "undefined" || !townLabelHitRects) return false;
  const screen = canvasPoint(event);
  return Boolean(townLabelAt(townLabelHitRects, screen.x, screen.y, 44 * pixelRatio()));
}

function isTouchTapBesidePanel(event) {
  if (event.pointerType === "mouse") return false;
  // A town label on the places map is a target in its own right: it wins over the strip beside the sheet.
  if (tapIsOnTownLabel(event)) return false;
  const m = PANEL_EDGE_TAP_MARGIN_PX;
  return [els.inspector, els.inspectorActions].some((el) => {
    if (!el || el.hidden) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    return event.clientX >= r.left - m && event.clientX <= r.right + m
      && event.clientY >= r.top - m && event.clientY <= r.bottom + m;
  });
}

// Dragging the anchored map is only there to show it is not broken: on release it eases back to
// the framing it is anchored on, the one alignHeadingUpNavigationViewport solves. Search and the
// secondary screens hold the camera wherever the user left it, so they are not pulled back.
const ANCHORED_DRAG_RETURN_MS = 400;

// recentre: the recentre button's return, which frames the ring behind a Search/Settings/Community panel too;
// a plain drag release there leaves the camera where the finger put it.
function returnAnchoredMapAfterDrag({ recentre = false } = {}) {
  if (!recentre && (state.searchScreenOpen || secondaryScreenActive())) return;
  // Reduced motion: the camera lands in one frame, with no ease to wait for.
  const animate = !prefersReducedMotion();
  alignHeadingUpNavigationViewport({
    animate,
    force: true,
    releaseDrag: true,
    recentre,
    durationMs: ANCHORED_DRAG_RETURN_MS,
  });
  if (!animate) requestDraw();
}

// --- Free pan -------------------------------------------------------------------------------------
//
// Dragging the Nearby map (the overview screen with a fix, nothing selected), or a selected place with anchored
// navigation, pans it freely and it
// stays where the finger left it, north-up and heading-up alike. While it is free-panned
// (state.freePan) the passive camera follow stands down (alignHeadingUpNavigationViewport,
// the resize refit), the map keeps the heading it was explored at, and
// the recentre button is shown. A deliberate move (a refit with force/animate, a selection, a
// screen, a tap that relocates) ends it. The pins are paused while the map is dragged and for
// PAN_SETTLE_MS after it stops, then scanned once around what is on screen (panReachFromViewport).
const PAN_SETTLE_MS = 250;
// The most the pan-reach scan covers on a flat view (about the whole forest and its surroundings), and what it
// covers when a corner of the view has no ground under it (a steep tilt looking at the sky). A free-panned map
// cannot be zoomed out past the point where the farthest corner of a flat canvas is beyond this
// (freePanScaleFloor, js/app.js), so a settled flat view is scanned in full. The floor ignores the tilt, so a
// tilted map zooms out as far as a flat one; a tilted view's scan is not capped here but reaches the farthest
// drawn ground, the row where the ground fades out towards the horizon (panReachTopRow), so nothing on screen
// looks falsely empty.
const PAN_REACH_MAX_METRES = 12000;
const PAN_REACH_FALLBACK_METRES = PAN_REACH_MAX_METRES;
let _panSettleTimer = null;
// The tilt (beta, degrees) the settled pan reach was scanned at, so a later tilt change can tell it is stale.
let _panReachTiltBeta = 0;
// The tilt must move this far from the scanned one before the reach is rescanned (sensor jitter does not).
const PAN_REACH_RESCAN_TILT_DEG = 1;
// Whether the current free pan holds the pins for a rescan (not on a selected place, where nothing is scanned).
let _freePanHoldsPins = false;

// The Nearby map, and the Search, Filter, Settings and Community screens that keep it behind them
// (secondaryScreenActive): a drag there is the same free pan, so the held 3D pivot and the
// pan reach behave identically on every one of them. So is a drag on a selected place (the location screen)
// while anchored selected navigation is on (a fix, a compass target and a heading): the map stays where it
// was left instead of easing back to the anchor.
function freePanEligible() {
  if (state.clusterExpanded) return false;
  // A selected place with a fix pans freely with or without a compass heading, as the Nearby pan needs only a
  // fix, and the pan outlives a heading lost mid-pan (a stale sensor, a recalibration).
  if (selectedCompassTarget()) {
    return Boolean(state.userLocation && !secondaryScreenActive() && !state.searchScreenOpen);
  }
  // A selected place (no compass target) is free to roam too: the map stays where the reader put it, and the shared
  // Recentre button brings it back. Walks and towns keep their own framing.
  if (state.selected && state.userLocation && !secondaryScreenActive() && !walkScreen() && !townMapShowing()) return true;
  return Boolean((isOverviewScreenActive() || secondaryScreenActive()) && nearbyNavigationAnchorActive());
}

// Which screen a free pan began on: opening or leaving a screen, or choosing another place, is a deliberate
// move that ends it. A selected place is keyed on the selection itself (as manualCameraOverrideFor is), so
// another place of the same type is another screen.
function freePanScreenKey() {
  if (state.searchScreenOpen) return "search";
  if (state.filterScreenOpen && !mapSetupModalActive()) return "filter";
  if (selectedCompassTarget()) return state.selected;
  return state.selected ? state.selected.type : "nearby";
}

// Held while a free-panned map is being dragged or settling, and while the camera eases home after
// the recentre button (free pan has ended by then, but its pause waits for the landing).
function panPauseHeld() {
  return (state.freePan && state.dragging) || _panSettleTimer != null || state.freePanPinch != null;
}

function clearPanSettleTimer() {
  if (_panSettleTimer != null) clearTimeout(_panSettleTimer);
  _panSettleTimer = null;
}

// "Back to route" only where a route to the place is drawn (selectedRouteTarget, js/renderer.js: none far from the forest,
// none before the walking graph is ready, none on a reached pond); otherwise the plain "Recentre map" icon.
function recentreShowsRoute() {
  return Boolean(selectedRouteTarget());
}

function beginFreePan() {
  if (state.searchScreenOpen) searchMapTakenByReader();
  // A recentre's ring and pin return still waiting on its landing: this pan cancels that timer below.
  const returnPending = !state.freePan && _panSettleTimer != null;
  if (!state.freePan) {
    // Hold the perspective pivot where it is drawn now, so the vanishing point stays put as the ground slides.
    _tiltProjectionCache = undefined;
    const cam = tiltActive() ? tiltProjection() : null;
    state.freePanPivot = cam ? { x: cam.originX, y: cam.originY } : null;
    state.freePanPivotRelease = null;
    _tiltProjectionCache = undefined;
    // The cull behind the reader starts its fade from in force, even when nothing was drawn back there to ask about it.
    if (tiltActive()) tiltBehindCullStrength();
    holdAheadTransitionForPan();
    state.freePan = true;
    state.freePanScreen = freePanScreenKey();
    state.freePanHeading = headingUpActive()
      ? normalizeDegrees(Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading : state.compassHeading)
      : 0;
    state.headingUpEntryAnim = null;
    syncLocationButton();
    _freePanHoldsPins = !selectedCompassTarget();
  }
  // The user has taken the camera: a refit queued behind an earlier move must not fire later and pull it home.
  pendingNearbyRefitOptions = null;
  // Every drag of a free pan hides the pins again and cancels the settle of the one before it.
  clearPanSettleTimer();
  // A selected place's pan does not pause pins, so it settles what a recentre just left pending.
  if (returnPending && selectedCompassTarget()) {
    endMarkerPause("pan");
  }
  // The pins wait for a rescan only where there is one. Behind a panel, and on a selected place, the screen
  // owns the marks and nothing is scanned (panReachActive), so they stay and travel with the map.
  if (!secondaryScreenActive() && !selectedCompassTarget()) beginMarkerPause("pan");
}

// The pointer button is always on the walking map once there is a position, as in Google Maps: pressed while the map is
// following the reader (a tap frames them again), not pressed once they have panned, zoomed or turned it away (a tap goes
// back to their position and compass heading). A raised town or a framed walk can show the actual reader independently
// of the area/route way-back pill, and without a fix the same control explicitly asks for location.
function mapControlSurfaceActive() {
  return Boolean(els.mapStage?.classList.contains("map-revealed")) && (!secondaryScreenActive() || communityScreenOpen())
    && !state.searchScreenOpen && !mapSetupModalActive();
}

function locationButtonState() {
  if (!els.mapStage?.classList.contains("map-revealed") || mapSetupModalActive()) return null;
  const raised = typeof placesMapCovering === "function" && placesMapCovering();
  const obscured = state.clusterExpanded || (secondaryScreenActive() && !communityScreenOpen()) || state.searchScreenOpen;
  // Raised scenes have their own framing, but the GPS action is independent of their way-back pill.
  if (raised && !obscured) {
    if (!hasRealLocation()) return "locate";
    return typeof placesMapGuides === "function" && placesMapGuides() && !placesMap3d.away ? "following" : "show";
  }
  // A pan behind a secondary panel retains its existing way back and keyboard focus behavior.
  if (state.freePan || (state.userHeading != null && freePanEligible())) return "away";
  if (!state.userLocation || !hasRealLocation()) {
    return !obscured ? "locate" : null;
  }
  if (state.farFromForest || obscured || state.townChoosing || communityScreenOpen() || (walksPageShowing() && !walkScreen())) return null;
  if (browsingAwayFromReader()) return "away";
  if (freePanEligible()) return "following";
  return walkScreen() || (townMapShowing() && !state.selected) ? "show" : null;
}

// Nearby looking around a long-pressed spot while the reader has a position of their own to return to (not the High
// Beach stand-in, and not from far outside the forest): the map is not following them.
function browsingAwayFromReader() {
  return Boolean(state.nearbyAnchor && hasRealLocation() && !state.farFromForest && !state.selected);
}

// The accessible name follows the GPS action; ordinary use is always the round crosshair.
function setRecentreMapButtonLabel(text, name = text || "Recentre map") {
  const button = els.recentreMapButton;
  // Called every frame: only touch the page when the state changes.
  if (button.title !== name) {
    button.setAttribute("aria-label", name);
    button.title = name;
  }
  const label = button.querySelector(".recentre-map-label");
  if (label && label.textContent !== text && text) label.textContent = text;
  if (button.classList.contains("is-route") === Boolean(text)) return;
  button.classList.toggle("is-route", Boolean(text));
  if (label) label.hidden = !text;
}

// The wait while 3D is made ready: the spinner of the walking time chip, in place of the icon.
function setRecentreMapButtonBusy(busy) {
  const button = els.recentreMapButton;
  if ((button.getAttribute("aria-busy") === "true") === busy) return;
  if (busy) {
    button.setAttribute("aria-busy", "true");
    button.insertAdjacentHTML("afterbegin", '<span class="walk-chip-spinner" aria-hidden="true"></span>');
  } else {
    button.removeAttribute("aria-busy");
    button.querySelector(".walk-chip-spinner")?.remove();
  }
}

// Whether the walk to the selected place (the walker, the route and the destination's pin) is drawn under `box`, a
// rectangle of the map in CSS px.
function floatingRouteGeometry() {
  const target = selectedCompassTarget();
  const dpr = pixelRatio();
  // On the 3D town the way is where its camera has it.
  const on3d = typeof placesMapGuides === "function" && placesMapGuides();
  const project = (point) => {
    const at = on3d ? placesMapToScreen(point) : worldToScreen(point);
    return { x: at.x / dpr, y: at.y / dpr };
  };
  // Same rounded pin envelope as drawMapPinShape; retain the former conservative minimum for other destination art.
  const radius = typeof selectedIconScale === "function" ? MAP_PNG_ICON_SIZE * mapEmojiScale() * MAP_ICON_SCALE * selectedIconScale() * 0.32 : 0;
  return { route: selectedRoutePoints(target).map(project), walker: project(state.userLocation.point),
    tip: project(target.point), halfWidth: Math.max(20, radius * 1.2), pinHeight: Math.max(50, radius * 2.3) };
}

function routeDrawnUnder(box, { route, walker, tip, halfWidth, pinHeight } = floatingRouteGeometry()) {
  const inside = (p) => p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom;
  const crossed = route.some((from, i) => {
    const to = route[i + 1] || from;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8));
    for (let step = 0; step <= Math.min(steps, 200); step += 1) {
      const t = step / Math.min(steps, 200);
      if (inside({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })) return true;
    }
    return false;
  });
  if (crossed || inside(walker)) return true;
  return tip.x + halfWidth > box.left && tip.x - halfWidth < box.right && tip.y > box.top && tip.y - pinHeight < box.bottom;
}

// Following a route, the whole walk fills the map, so the GPS, north and zoom controls on a phone share whichever top
// edge is clear of it, with the renderer switch on the opposite edge. Desktop keeps its one corner beside the side panel.
// The choice reads the page's layout and the whole route, so it is not made in every frame: at most every
// LOCATION_SIDE_EVERY_MS, with one more after the last frame that asked, and on the 3D town once it is at rest.
const LOCATION_SIDE_EVERY_MS = 250;
let _locationSideAt = -Infinity;
let _locationSideTimer = 0;
function chooseShownLocationButtonSide() {
  _locationSideTimer = 0;
  _locationSideAt = performance.now();
  const button = els.recentreMapButton;
  if (!button.hidden) chooseLocationButtonSide(button);
}

function keepLocationButtonOffRoute() {
  if (typeof placesMapGuides === "function" && placesMapGuides()) return nav3dAtRest(chooseShownLocationButtonSide);
  if (_locationSideTimer) return;
  const wait = _locationSideAt + LOCATION_SIDE_EVERY_MS - performance.now();
  if (wait > 0) _locationSideTimer = setTimeout(chooseShownLocationButtonSide, wait);
  else chooseShownLocationButtonSide();
}

function chooseLocationButtonSide(button) {
  const zoom = document.getElementById("mapZoomControls");
  const following = Boolean(state.selected && !state.freePan && selectedCompassTarget() && canGuideToPlaces());
  if (!following || button.offsetTop > els.mapStage.clientHeight / 2) {
    button.classList.remove("is-other-side");
    zoom?.classList.remove("is-route-opposite", "is-route-toolbar");
    return;
  }
  const stage = els.mapStage.getBoundingClientRect();
  const gps = button.getBoundingClientRect();
  const leftNow = button.classList.contains("is-other-side");
  const placementNow = zoom?.classList.contains("is-route-toolbar") ? "toolbar"
    : zoom?.classList.contains("is-route-opposite") ? "opposite" : "stack";
  const edge = Math.min(gps.left - stage.left, stage.right - gps.right);
  const top = gps.top - stage.top;
  const gap = parseFloat(getComputedStyle(zoom || button).gap) || 8;
  const boxAt = (left, y, width, height) => ({ left: left - 4, right: left + width + 4, top: y - 4, bottom: y + height + 4 });
  const mirror = (box) => ({ ...box, left: stage.width - box.right, right: stage.width - box.left });
  // The GPS and compass stay together; the renderer button is opposite. The zoom stack can use the same edge, the
  // other edge, or the clear space between the top buttons when a route crosses both sides of a short phone map.
  const base = [button, els.northButton, document.getElementById("mapModeButton")].filter(Boolean)
    .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    .map((r) => boxAt(r.left - stage.left, r.top - stage.top, r.width, r.height));
  const sizes = [...(zoom?.querySelectorAll("button") || [])].map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const zoomBoxes = (left, placement) => {
    if (placement === "toolbar") {
      let x = (stage.width - sizes.reduce((n, r) => n + r.width, 0) - Math.max(0, sizes.length - 1) * gap) / 2;
      return sizes.map((r) => { const box = boxAt(x, top, r.width, r.height); x += r.width + gap; return box; });
    }
    let y = top + 2 * (gps.height + gap);
    return sizes.map((r) => {
      const x = (placement === "opposite" ? !left : left) ? edge : stage.width - edge - r.width;
      const box = boxAt(x, y, r.width, r.height);
      y += r.height + gap;
      return box;
    });
  };
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const geometry = floatingRouteGeometry();
  const score = (left, placement) => {
    const fixed = left === leftNow ? base : base.map(mirror);
    const zoomed = zoomBoxes(left, placement);
    if (zoomed.some((box) => fixed.some((other) => overlaps(box, other)))) return Infinity;
    return [...fixed, ...zoomed].filter((box) => routeDrawnUnder(box, geometry)).length;
  };
  // Stay where the controls are whenever that arrangement is clear. Prefer a vertical stack on a change; the compact
  // horizontal pair is only a fallback where neither edge can house it without covering the route.
  let best = { left: leftNow, placement: placementNow, score: score(leftNow, placementNow) };
  for (const placement of ["stack", "opposite", "toolbar"]) for (const left of [leftNow, !leftNow]) {
    if (best.score === 0) break;
    const clear = score(left, placement);
    if (clear < best.score) best = { left, placement, score: clear };
  }
  button.classList.toggle("is-other-side", best.left);
  zoom?.classList.toggle("is-route-opposite", best.placement === "opposite");
  zoom?.classList.toggle("is-route-toolbar", best.placement === "toolbar");
}

function mapModeState() {
  if (!mapControlSurfaceActive() || typeof placesMapShows !== "function" || !placesMapShows()) return null;
  const route = typeof nav3dButtonState === "function" && nav3dButtonState();
  if (route === "nav-wait") return "loading";
  if (route === "nav-stop") return "stop";
  if (placesMapManuallyFlat() && !nav3dOn()) return "3d";
  if (route || placesMapCovering()) return "flat";
  if (nav3dOffered()) return "3d";
  return null;
}
function syncMapModeButton() {
  const button = document.getElementById("mapModeButton");
  if (!button) return;
  const mode = mapModeState();
  const title = mode === "loading" ? "Loading 3D, tap to cancel" : mode === "stop" ? "Stop 3D navigation" : mode === "flat" ? "Back to the flat map" : nav3dOffered() ? "Navigate in 3D" : "Show 3D map";
  const label = mode === "flat" || mode === "stop" ? "2D" : "3D";
  if (button.title !== title) {
    button.title = title;
    button.setAttribute("aria-label", title);
    button.textContent = label;
    if (mode === "loading") button.insertAdjacentHTML("afterbegin", '<span class="walk-chip-spinner" aria-hidden="true"></span>');
  }
  if (button.hidden === Boolean(mode)) {
    const hadFocus = !mode && document.activeElement === button;
    button.hidden = !mode;
    if (hadFocus) handOnMapButtonFocus();
  }
  const busy = button.getAttribute("aria-busy") === "true";
  if (mode === "loading" && !busy) button.setAttribute("aria-busy", "true");
  else if (mode !== "loading" && busy) button.removeAttribute("aria-busy");
}
function toggleMapMode() {
  const mode = mapModeState();
  if (mode === "flat" || mode === "loading" || mode === "stop") {
    placesMap3d.manualFlatAt = placesMapAddress();
    nav3dStop();
  } else if (mode === "3d") {
    placesMap3d.manualFlatAt = null;
    if (nav3dOffered()) nav3dStart();
  } else return;
  placesMapSchedule();
  requestDraw();
  syncMapModeButton();
}

// Called whenever the map is moved and every frame (reconcileFreePan).
function syncLocationButton() {
  const button = els.recentreMapButton;
  const zoom = document.getElementById("mapZoomControls");
  if (zoom) {
    // The gesture policy's "takes" describes free-pan strategy, not whether a map supports zoom.
    const hide = !mapControlSurfaceActive();
    if (zoom.hidden !== hide) {
      const hadFocus = hide && document.activeElement?.closest?.("#mapZoomControls") === zoom;
      zoom.hidden = hide;
      if (hadFocus) handOnMapButtonFocus();
    }
  }
  if (!button) return;
  syncMapModeButton();
  const shown = locationButtonState();
  if (shown) {
    setRecentreMapButtonLabel("", shown === "locate" ? "Use GPS to show my location" : shown === "show" || (typeof placesMapCovering === "function" && placesMapCovering()) ? "Show my location" : "Recentre map");
    const pressed = String(shown === "following");
    if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    setRecentreMapButtonBusy(false);
    if (button.hidden) button.hidden = false;
    keepLocationButtonOffRoute();
    return;
  }
  if (button.hidden) return;
  // A keyboard user who just used the button must not lose their place to <body>.
  const hadFocus = document.activeElement === button;
  button.hidden = true;
  setRecentreMapButtonLabel("");
  setRecentreMapButtonBusy(false);
  if (hadFocus) handOnMapButtonFocus();
}

function handOnMapButtonFocus() {
  // Behind a Search, Settings or Community panel the canvas is not where the user is working: hand focus to the
  // panel's heading (focusable by script only), so Tab continues into the panel and Escape still closes it.
  const heading = secondaryScreenActive() ? document.getElementById("inspectorTitle") : null;
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  } else if (els.canvas) els.canvas.focus({ preventScroll: true });
}

// A walk or a town's map centred on the reader, at walking zoom or closer; its "Back to ..." pill then leads home.
function showMyLocation() {
  stopViewportAnimation();
  const focusRect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  markMapMovedAway();
  centerViewportOnPointsKeepScale([state.userLocation.point], {
    focusVisibleArea: true,
    assumeInspectorOpen: true,
    scale: Math.max(state.viewport.scale, maxScaleForRadiusVisible(focusRect)),
    animate: !prefersReducedMotion(),
    durationMs: ANCHORED_DRAG_RETURN_MS,
  });
  syncLocationButton();
  requestDraw();
}

function schedulePanSettle() {
  clearPanSettleTimer();
  _panSettleTimer = setTimeout(settlePan, PAN_SETTLE_MS);
}

// The map has stopped: scan around what is on screen once and reveal the pins for it.
function settlePan() {
  _panSettleTimer = null;
  if (!state.freePan) {
    // The camera is still easing home from the recentre button: reveal once it has landed.
    // (or a refit deferred behind an earlier move has yet to run)
    if (state.viewportAnimationTo != null || pendingNearbyRefitOptions != null) schedulePanSettle();
    else {
      endMarkerPause("pan");
    }
    return;
  }
  // Still being moved (a finger down, a camera tween, a wheel glide): wait for it.
  if (state.dragging || state.activePointers.size || state.freePanPinch || state.viewportAnimationTo != null || state.zoomChase) {
    schedulePanSettle();
    return;
  }
  const reach = panReachFromViewport();
  // The tilt the scan was made at rides along so the pins' cache key tells a tilted scan from a flat one.
  state.panReach = reach && { ...reach, tilt: tiltActive() ? Math.round(state.tiltBetaSmoothed) : 0 };
  state.panReachRectKey = panVisibleRectKey();
  _panReachTiltBeta = state.tiltBetaSmoothed;
  // Scan here, in this timer task, so the draw that reveals the pins only reads the result.
  if (panReachActive()) panReachScanEntries(state.panReach);
  endMarkerPause("pan");
  requestDraw();
}

// The visible map changed after a pan settled (the sheet raised, lowered or minimised, the panel closed): the scan
// covered only the old visible map, so the strip it revealed has no pins until the same debounced settle scans
// again. Called when the sheet or nav bar resizes.
function rescanPanReachForVisibleRect() {
  if (!state.freePan || !state.panReach || state.panReachRectKey == null) return;
  if (panVisibleRectKey() === state.panReachRectKey) return;
  if (_panSettleTimer == null) schedulePanSettle();
}

// The tilt changed after a pan settled: the ground drawn towards the horizon is no longer what was scanned, so
// scan again once it has stopped moving (the same debounced settle, never inside a draw). Called as the tilt
// eases (previousBeta is last tick's tilt); a change under PAN_REACH_RESCAN_TILT_DEG (sensor jitter) is left
// alone. While the tilt is still moving each tick re-arms the debounce; once it is held the loop may keep
// ticking (a live sensor), so the settle is armed once and its pending timer is never pushed back.
function rescanPanReachForTilt(previousBeta) {
  if (!state.freePan || !state.panReach) return;
  if (Math.abs(state.tiltBetaSmoothed - _panReachTiltBeta) < PAN_REACH_RESCAN_TILT_DEG) return;
  if (Math.abs(state.tiltBetaSmoothed - previousBeta) > 0.01 || _panSettleTimer == null) schedulePanSettle();
}

// The canvas row that still shows ground at the top of the view. Flat, that is the top edge. Tilted, the
// ground runs on towards the horizon and is drawn out to the far clip (tiltFarClipCssPx), beyond which the
// distance fade has erased it, so the farthest drawn ground is that row, or the top edge if the clip lies off
// the top of the canvas.
function panReachTopRow() {
  if (typeof tiltActive !== "function" || !tiltActive()) return 0;
  const cam = tiltProjection();
  const clip = tiltFarClipCssPx();
  if (!cam || !Number.isFinite(clip)) return 0;
  const far = tiltProjectScreenPoint({ x: cam.originX, y: cam.originY - clip * cam.dpr });
  return Number.isFinite(far.y) ? clamp(far.y, 0, state.canvasLogicalHeight) : 0;
}

// How far the scan must reach, in metres, from the middle of the visible map to cover all the ground drawn on
// it: out to the farthest corner of the area that shows ground (panReachTopRow), uncapped. A corner with no
// ground under it (a steep tilt looking at the sky) is skipped; metres is null only when no corner has ground
// (or the canvas has no size). What the scan of a tilted view covers
// (panReachFromViewport); a flat view's scan is held to PAN_REACH_MAX_METRES by the zoom-out floor instead.
function panReachScanMetres(toWorld = screenToWorld) {
  const width = state.canvasLogicalWidth;
  const height = state.canvasLogicalHeight;
  if (!(width > 0 && height > 0)) return null;
  // From the middle of the visible map (above the sheet and nav bar, or beside the panel) out to its corners: ground the
  // sheet hides is not scanned, and the zoom-out floor keeps the visible corners inside the cap.
  const rect = panVisibleRect();
  const centre = unprojectPoint(toWorld(rect.x + rect.width / 2, rect.y + rect.height / 2));
  if (!Number.isFinite(centre.latitude) || !Number.isFinite(centre.longitude)) return null;
  const top = Math.max(rect.y, panReachTopRow());
  const bottom = rect.y + rect.height;
  let metres = 0;
  for (const [x, y] of [[rect.x, top], [rect.x + rect.width, top], [rect.x + rect.width, bottom], [rect.x, bottom]]) {
    const corner = unprojectPoint(toWorld(x, y));
    const away = distanceMetres(centre.latitude, centre.longitude, corner.latitude, corner.longitude);
    if (Number.isFinite(away)) metres = Math.max(metres, away);
  }
  return { centre, metres: metres > 0 ? metres : null };
}

// The ground the pins of a settled free pan cover: centred on the middle of the canvas, out to the
// farthest drawn ground. Flat, that is capped at PAN_REACH_MAX_METRES (the zoom-out floor keeps the canvas
// corners inside it); tilted, it is the full distance towards the horizon, uncapped, because the floor lets a
// tilted map zoom out as far as a flat one. With no ground under any corner it is PAN_REACH_FALLBACK_METRES.
// Rounded so a tiny nudge keeps the same scan.
function panReachFromViewport(toWorld = screenToWorld) {
  const scan = panReachScanMetres(toWorld);
  if (!scan) return null;
  const { centre } = scan;
  const metres = scan.metres == null ? PAN_REACH_FALLBACK_METRES : scan.metres;
  const cap = scan.metres != null && tiltActive() ? Infinity : PAN_REACH_MAX_METRES;
  return {
    latitude: Math.round(centre.latitude * 1e5) / 1e5,
    longitude: Math.round(centre.longitude * 1e5) / 1e5,
    metres: Math.min(Math.max(Math.ceil(metres / 10) * 10, 10), cap),
  };
}

// Ends free pan. With fade (the recentre button, goToInitialView) the pins that were drawn out there
// fade away and the ring's own set returns once the camera has landed; otherwise the set simply
// changes. The held heading always eases to the live one (headingUpEntryAnim, over durationMs, none
// under reduced motion) while the camera fit that follows is solved against the live heading, so
// the landing framing is the final one and the rotation never steps.
function endFreePan({ fade = false, durationMs = ANCHORED_DRAG_RETURN_MS } = {}) {
  if (!state.freePan) return;
  const heldHeading = state.freePanHeading;
  const heldPivot = state.freePanPivot;
  state.freePan = false;
  state.freePanPivot = null;
  state.freePanPivotRelease = heldPivot && !prefersReducedMotion() && durationMs > 0
    ? { from: heldPivot, startedAt: performance.now(), durationMs }
    : null;
  _tiltProjectionCache = undefined;
  endFreePanPinch({ settle: false });
  state.panReach = null;
  state.panReachRectKey = null;
  state.freePanHeading = null;
  syncLocationButton();
  clearPanSettleTimer();
  const reduced = prefersReducedMotion();
  if (!reduced && headingUpActive() && Number.isFinite(heldHeading) && Number.isFinite(state.compassHeading)
      && Math.abs(shortestCompassDelta(heldHeading, state.compassHeading)) > 0.5) {
    state.headingUpEntryAnim = {
      from: heldHeading,
      to: normalizeDegrees(state.compassHeading),
      delta: shortestCompassDelta(heldHeading, state.compassHeading),
      startTime: performance.now(),
      duration: durationMs,
    };
  }
  const holdsPins = _freePanHoldsPins;
  _freePanHoldsPins = false;
  if (fade && !reduced && holdsPins) {
    // Held until the camera lands (settlePan waits out the tween), whether or not a pan pause was already open.
    beginMarkerPause("pan");
    _panSettleTimer = setTimeout(settlePan, ANCHORED_DRAG_RETURN_MS);
  } else {
    // Nothing is flying home: the pins are simply back.
    endMarkerPause("pan");
  }
  requestDraw();
}

// Called every frame (prepareCanvasForDraw): a free pan whose screen or selection has gone ends.
function reconcileFreePan() {
  syncWalkBackButton();
  // A screen opened over a hand-turned map frames itself north-up; compass heading stays off.
  if (state.userHeading != null && state.userHeadingScreen !== freePanScreenKey()) {
    state.userHeadingScreen = freePanScreenKey();
    easeUserHeadingNorth(false);
  }
  // A pinch with no free pan behind it (Community far from the forest) is ended by nothing else when its screen
  // changes, and would go on writing the viewport against the new screen's refit.
  if (state.freePanPinch && state.freePanPinch.screen !== freePanScreenKey()) endFreePanPinch({ settle: false });
  if (state.freePan && (!freePanEligible() || state.freePanScreen !== freePanScreenKey())) {
    // Arriving on a screen that draws the ring (Settings, Filters, Search, Report) from a panned or zoomed
    // camera: the pan ending alone left the zoomed ground with no user, ring or recentre button on it, so the
    // screen's own framing is eased to in one move, as leaving Community for Nearby does.
    const refit = state.freePanScreen !== freePanScreenKey() && freePanEligible()
      && secondaryScreenActive() && !communityScreenOpen() && !state.townChoosing;
    // The fade holds the pan-reach pins and the ring until the camera has landed, not the first frame of the move.
    endFreePan({ fade: refit });
    // Report included: opening Report from an un-panned Nearby does not move the camera, so the ring's framing is the
    // closest a panned map can land to that. The survey reach would zoom out to the nearest match of every filter.
    if (refit) ensureOverviewTargetsVisible({ animate: !prefersReducedMotion(), force: true, ringOnly: true, durationMs: ANCHORED_DRAG_RETURN_MS });
  }
  syncLocationButton();
}

function recentreMap() {
  // A drag still in progress owns the camera: the button is ignored until it lets go.
  if (state.dragging || state.activePointers.size) return;
  const turned = state.userHeading;
  const shown = locationButtonState();
  if (shown === "locate") {
    if (locationRequestPending) return;
    // A place deliberately tapped before permission was granted may finish that same intent.
    // Direct links and ordinary map recentering still do not start a route.
    if (tappedPlaceWaitingForFix && tappedPlaceWaitingForFix === state.selected) return walkFromMyLocation();
    // This is a deliberate permission action, not a tap on a place or a new route.
    rememberLocationChoice("granted");
    return locateUser({ initial: false, preserveSelection: true, onFix: () => requestAnimationFrame(() => recentreMap()) });
  }
  if (!shown) return;
  if (typeof placesMapCovering === "function" && placesMapCovering() && placesMap3d.map) {
    const { longitude, latitude } = state.userLocation;
    if (placesMapGuides()) return void placesMap3d.map.home();
    if (Number.isFinite(longitude) && Number.isFinite(latitude) && placesMap3d.map.centreOn(longitude, latitude)) return;
    // The reader is outside the town's raised land: the same panel remains open over a flat map.
    placesMap3d.manualFlatAt = placesMapAddress();
    nav3dStop();
    placesMapSchedule();
    return showMyLocation();
  }
  if (shown === "show") return showMyLocation();
  stopNorthEase();
  state.userHeading = null;
  const panned = Boolean(state.freePan);
  if (state.freePan) {
    if (turned != null) state.freePanHeading = turned;
    endFreePan({ fade: true });
  } else syncLocationButton();
  if (turned != null) leaveUserHeading(turned);
  if (state.searchScreenOpen && state.searchHighlightResults.length) {
    searchCameraMoved = false;
    fitCameraToSearchHighlights();
    return;
  }
  // Back to the reader means leaving the spot being browsed too, and that is the whole move: a camera tween started
  // beside the origin slide would throw the map past the reader for a frame. A slide starts from the spot's own
  // framing, so a view panned away from it eases from where it is instead.
  if (browsingAwayFromReader()) {
    clearNearbyAnchor({ slide: !panned });
    return;
  }
  if (navigationAnchorActive()) {
    if (!easeBackToAheadView()) returnAnchoredMapAfterDrag({ recentre: true });
  }
  // Nearby with no anchored framing (a survey of one category): its own fit is the way back.
  else if (!state.selected) ensureOverviewTargetsVisible({ animate: !prefersReducedMotion(), force: true, deliberate: true });
  // A selected place whose heading was lost mid-pan has no anchored framing: the plain selection fit is the way back.
  else ensureUserAndSelectionVisible({
    animate: !prefersReducedMotion(),
    force: true,
    durationMs: ANCHORED_DRAG_RETURN_MS,
    deliberate: true,
  });
}

// The rows of the gesture table that take every map gesture (wheel, trackpad pinch, two fingers) as free pan without a
// drag first, so zooming never refits the map back and the way back (Recentre) is offered: a selected place and Community,
// while the camera is anchored on the reader.
function mapTakesGesturesAsFreePan() {
  return Boolean(mapGesturePolicyNow().takes && freePanEligible());
}

function selectedPlaceTakesGestures() {
  return Boolean(state.selected && mapTakesGesturesAsFreePan());
}

function communityTakesGestures() {
  return Boolean(communityScreenOpen() && mapTakesGesturesAsFreePan());
}

// Community far from the forest zooms in place (no free pan): a free pan the screen has just lost eligibility for is
// ended first, so the zoom never starts under a pan that reconcileFreePan would end next frame.
function endIneligibleFreePan() {
  if (state.freePan && !freePanEligible()) endFreePan();
}

// -- Rotating the map by hand ---------------------------------------------------------------------------------
//
// state.userHeading is the bearing at the top of the screen once the reader has chosen it (a two-finger twist, a
// ctrl or right drag, or the north button). While set, the compass does not turn the map; the pointer button
// (recentreMap) clears it. It survives screen changes as north-up (a new screen frames itself north-up).
let _northEase = null;

function mapHeadingNow() {
  return normalizeDegrees(-navigationMapRotationDegrees());
}

function stopNorthEase() {
  if (_northEase != null) cancelAnimationFrame(_northEase);
  _northEase = null;
}

// The point a hand-turned map rotates about when there is no position to rotate about.
function mapRotationPivot() {
  return cameraOriginPoint() || state.userHeadingPivot;
}

function setUserHeading(degrees) {
  if (state.userHeading == null) {
    state.userHeadingPivot = screenToWorld(state.canvasLogicalWidth / 2, state.canvasLogicalHeight / 2);
    if (state.compassCalibrationPromptVisible && els.compassCalibrationBanner) {
      state.compassCalibrationPromptVisible = false;
      els.compassCalibrationBanner.hidden = true;
    }
  }
  state.userHeading = normalizeDegrees(degrees);
  state.userHeadingScreen = freePanScreenKey();
  state.renderedNavigationHeading = state.userHeading;
  state.headingUpEntryAnim = null;
  clearHeadingUpCanvasTransform();
  requestDraw();
}

// Turns to `degrees` keeping the ground under the canvas point `at` where it is.
function turnMapAbout(degrees, at) {
  const { world } = freePanZoomFocus(at);
  const drawnAt = worldToScreen(world);
  setUserHeading(degrees);
  Object.assign(state.viewport, viewportTranslationFor(world, drawnAt, state.viewport.scale));
}

// Eases the hand-held heading to north-up. A panned map turns about the middle of the view (`aboutView`); a
// following one about the reader, who stays put.
function easeUserHeadingNorth(aboutView) {
  stopNorthEase();
  const from = mapHeadingNow();
  const delta = shortestCompassDelta(from, 0);
  const duration = prefersReducedMotion() ? 0 : ANCHORED_DRAG_RETURN_MS;
  const startedAt = performance.now();
  const step = () => {
    const progress = duration ? Math.min(1, (performance.now() - startedAt) / duration) : 1;
    const heading = from + delta * headingUpEntryEase(progress);
    if (aboutView && state.freePan) turnMapAbout(heading, { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 });
    else setUserHeading(heading);
    _northEase = progress < 1 ? requestAnimationFrame(step) : null;
  };
  step();
}

// A flat screen's framing is solved north-up, so a heading held by hand eases round with a move asked for there.
function easeHeldHeadingForFit() {
  if (state.userHeading != null && Math.abs(shortestCompassDelta(mapHeadingNow(), 0)) > 0.5) easeUserHeadingNorth(false);
}

// Face north in the same framing, or restore live phone-heading orientation where the current view can follow it.
function faceNorth() {
  if (typeof placesMapCovering === "function" && placesMapCovering()) {
    placesMap3d.map?.faceNorth?.();
    syncNorthButton();
    return;
  }
  if (headingUpAvailable() && state.userHeading != null && Math.abs(shortestCompassDelta(mapHeadingNow(), 0)) <= 0.5) {
    dropUserHeading();
  } else easeUserHeadingNorth(true);
  syncLocationButton();
}

// The N needle describes map azimuth. Show it when the map is rotated or can genuinely follow phone heading, even at 0°.
function syncNorthButton() {
  const button = els.northButton;
  if (!button) return;
  const raised = typeof placesMapCovering === "function" && placesMapCovering();
  const map = raised ? placesMap3d.map : null;
  const rotation = raised ? map?.bearing : headingUpActive() && state.headingUpEntryAnim == null
    ? currentNavigationMapRotationDegrees() : navigationMapRotationDegrees();
  const available = raised ? Boolean(map?.canFollowHeading) : headingUpAvailable();
  const locked = raised ? Boolean(map?.northLocked) : state.userHeading != null && Math.abs(shortestCompassDelta(0, state.userHeading)) <= 0.5;
  const off = mapControlSurfaceActive() && Number.isFinite(rotation) && (Math.abs(shortestCompassDelta(0, normalizeDegrees(rotation))) > 0.5 || available);
  const name = available && locked ? "Follow phone heading" : "Face north";
  if (button.title !== name) {
    button.title = name;
    button.setAttribute("aria-label", name);
  }
  if (button.hidden === off) {
    const hadFocus = !off && document.activeElement === button;
    button.hidden = !off;
    if (hadFocus) handOnMapButtonFocus();
  }
  if (off && button.firstElementChild) button.firstElementChild.style.transform = `rotate(${rotation}deg)`;
}

// The way-back pill's share of the pointer button's job: compass heading (or north-up) comes back with the framing,
// turning straight from the hand-held heading to it.
function dropUserHeading() {
  const turned = state.userHeading;
  if (turned == null) return;
  stopNorthEase();
  state.userHeading = null;
  leaveUserHeading(turned);
}

// The hand-chosen heading has been dropped: turn from it to the compass, or to north with none. (endFreePan already
// does the compass turn for a panned map.)
function leaveUserHeading(from) {
  if (headingUpActive()) {
    if (state.headingUpEntryAnim == null && !prefersReducedMotion()) {
      state.renderedNavigationHeading = from;
      beginHeadingUpEntry(from, normalizeDegrees(state.compassHeading));
    }
  } else if (!prefersReducedMotion() && Math.abs(shortestCompassDelta(from, 0)) > 0.5) {
    beginHeadingUpExit(from, false);
  } else state.renderedNavigationHeading = null;
  requestDraw();
}

function pinchAngle() {
  const [a, b] = Array.from(state.activePointers.values());
  return b ? Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI : null;
}

// How far (clockwise degrees) the fingers have turned the map this pinch: 0 until past the slop.
function pinchTurn(pinch, twisted) {
  if (!Number.isFinite(twisted)) return 0;
  if (pinch.twistSlop == null) {
    if (Math.abs(twisted) <= MAP_TWIST_SLOP_DEG) return 0;
    pinch.twistSlop = Math.sign(twisted) * MAP_TWIST_SLOP_DEG;
  }
  return twisted - pinch.twistSlop;
}

// The crosshair comes from the shared icon registry (communityIcon, js/community.js); app.html holds no SVG.
function renderRecentreMapIcon() {
  const button = els.recentreMapButton;
  if (!button || button.querySelector("svg")) return;
  button.insertAdjacentHTML("afterbegin", communityIcon("recentre", "recentre-map-icon"));
}

function mapKeyboardAction(key) {
  if (state.dragging || state.activePointers.size || !mapControlSurfaceActive()) return false;
  if (typeof placesMapCovering === "function" && placesMapCovering()) return Boolean(placesMap3d.map?.keyboard?.(key));
  const rect = panVisibleRect();
  const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  stopViewportAnimation();
  endIneligibleFreePan();
  if (key === "+" || key === "-") {
    zoomMapStep(key === "+" ? 1.25 : 1 / 1.25, centre);
  } else {
    const dx = key === "ArrowLeft" ? 64 : key === "ArrowRight" ? -64 : 0;
    const dy = key === "ArrowUp" ? 64 : key === "ArrowDown" ? -64 : 0;
    if (!dx && !dy) return false;
    markMapMovedAway();
    state.clusterZoomed = false;
    exitClusterExpansion({ forgetInHistory: true });
    if (state.freePan || mapTakesGesturesAsFreePan()) {
      beginFreePan();
      schedulePanSettle();
    }
    if (shouldAutoRepositionSelection()) markManualCameraOverride();
    state.viewport.tx += dx * pixelRatio();
    state.viewport.ty += dy * pixelRatio();
    clampViewportToPanBounds();
  }
  requestDraw();
  return true;
}

function setupMapCanvasHandlers() {
  renderRecentreMapIcon();
  els.mapStage?.addEventListener("keydown", (event) => {
    if (event.target !== els.mapStage && event.target !== els.canvas) return;
    const key = event.key === "=" ? "+" : event.key;
    if (!["+", "-", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
    if (mapKeyboardAction(key)) event.preventDefault();
  });
  document.getElementById("mapZoomIn")?.addEventListener("click", () => mapKeyboardAction("+"));
  document.getElementById("mapZoomOut")?.addEventListener("click", () => mapKeyboardAction("-"));
  document.getElementById("mapModeButton")?.addEventListener("click", toggleMapMode);
  if (els.recentreMapButton) els.recentreMapButton.addEventListener("click", recentreMap);
  if (els.northButton) els.northButton.addEventListener("click", faceNorth);
  setupAheadHint();
  if (els.walkBackButton) {
    els.walkBackButton.insertAdjacentHTML("afterbegin", communityIcon("recentre", "recentre-map-icon"));
    els.walkBackButton.addEventListener("click", walkBackToRoute);
  }
  // A finger whose release was lost is let go by the next primary press of its kind, wherever that lands: Recentre, the
  // sheet and the tab bar all wait on it. In the capture phase, so it goes before anything reads the pointers.
  document.addEventListener("pointerdown", (event) => {
    if (event.isPrimary) endStaleMapPointers(event.pointerType);
  }, { capture: true });
  // Desktop: ctrl-drag or right-drag turns the map, sideways movement setting the heading.
  let turnDrag = null;
  const startsTurnDrag = (event) => event.pointerType === "mouse" && (event.button === 2 || (event.button === 0 && event.ctrlKey));
  els.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  els.canvas.addEventListener("pointermove", (event) => {
    if (!turnDrag || event.pointerId !== turnDrag.id) return;
    const dx = event.clientX - turnDrag.x;
    if (!turnDrag.turning) {
      if (Math.abs(dx) <= TOUCH_TAP_SLOP_PX) return;
      turnDrag.turning = true;
      stopNorthEase();
      stopViewportAnimation();
      cancelZoomChase();
      if (freePanEligible() && !townMapShowing()) beginFreePan();
      markMapMovedAway();
    }
    const rect = panVisibleRect();
    turnMapAbout(turnDrag.heading - dx * 0.5, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) els.canvas.addEventListener(type, (event) => {
    if (!turnDrag || event.pointerId !== turnDrag.id) return;
    turnDrag = null;
    if (state.freePan) schedulePanSettle();
  });
  // A finger or button on the map stops the north button's turn where it has got to.
  els.canvas.addEventListener("pointerdown", stopNorthEase);
  els.canvas.addEventListener("pointerdown", (event) => {
    if (startsTurnDrag(event)) {
      turnDrag = { id: event.pointerId, x: event.clientX, heading: mapHeadingNow(), turning: false };
      capturePointerSafely(els.canvas, event.pointerId);
      return;
    }
    if (tapDebug) tapDebug.press(event);
    // A map that has stopped painting after a dropped frame starts again under this finger.
    checkForWedgedAnimationFrames();
    // A press ends a glide (below), and with it the marker pause: note it first, so the tap that follows can tell
    // it landed while the marks were hidden (see tapStartedWhileMarkersPaused).
    _pressStartedWhilePaused = markerGroupingPaused();
    stopViewportAnimation();
    // A new press on a free-panned map holds the pins hidden until it lets go and settles again.
    if (state.freePan) clearPanSettleTimer();
    capturePointerSafely(els.canvas, event.pointerId);
    state.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, type: event.pointerType });

    const lastTap = state.lastGroundTap;
    state.lastGroundTap = null;
    state.tapZoom = null;
    if (state.activePointers.size === 1 && lastTap && performance.now() - lastTap.at <= DOUBLE_TAP_MS
        && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= DOUBLE_TAP_SLOP_PX) {
      state.tapZoom = { id: event.pointerId, y: event.clientY, point: canvasPoint(event), dragging: false };
      state.moved = false;
      return;
    }

    if (state.activePointers.size >= 2) {
      // Two fingers put down and lifted without moving are a tap (zoom out); a third finger is not.
      state.twoFingerTap = state.activePointers.size === 2 && !state.moved
        ? { at: performance.now(), point: currentPinchMidpoint() } : null;
      // A second (or third+) touch point arrived -- stop any single-finger drag in progress
      // and start a pinch.
      // Either way the gesture is now multi-touch and must never end up firing handleMapClick
      // (see the pointerup handler): that holds even where the pinch itself does nothing
      // -- a two-finger gesture over a selected location used to release as a tap on the map
      // and drop the selection.
      state.multiTouchOccurred = true;
      if (state.tapZoom?.dragging) endFreePanPinch();
      state.tapZoom = null;
      state.dragging = false;
      state.anchoredDragHold = false;
      state.pinchHandover = null;
      els.canvas.classList.remove("dragging");
      endIneligibleFreePan();
      // The pinch zooms (and a twist turns) the map about the fingers.
      if (state.activePointers.size === 2) {
        startFreePanPinch("pointers", currentPinchMidpoint(), currentPinchDistance());
      }
      return;
    }

    state.moved = false;
    beginMapDrag(event.clientX, event.clientY);
  });

  els.canvas.addEventListener("pointermove", (event) => {
    const held = state.activePointers.get(event.pointerId);
    if (!held) return;
    state.activePointers.set(event.pointerId, { ...held, x: event.clientX, y: event.clientY });
    if (state.twoFingerTap && Math.hypot(event.clientX - held.x0, event.clientY - held.y0) > TOUCH_TAP_SLOP_PX) state.twoFingerTap = null;

    if (state.tapZoom?.id === event.pointerId && state.activePointers.size === 1) {
      updateTapZoom(event);
      return;
    }

    if (state.freePanPinch) {
      updateFreePanPinch();
      return;
    }

    if (state.pinchHandover) {
      const origin = state.pinchHandover;
      if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) <= PINCH_HANDOVER_SLOP_PX) return;
      state.pinchHandover = null;
      beginMapDrag(event.clientX, event.clientY);
    }

    if (!state.dragging) return;
    // Compute the drag distance up front so state.moved (which pointerup uses to tell a
    // drag from a tap) and the cluster-detail-clearing rule ("drags the map" per spec)
    // apply the same way regardless of which branch below handles the actual viewport
    // change. Previously these two early-return branches skipped both, so a drag gesture
    // performed while heading-up or auto-repositioning was active still looked like a
    // stationary tap on pointerup and fired handleMapClick -- selecting whatever was under
    // the release point (or resetting to Nearby) instead of just panning/re-fitting.
    let dx = event.clientX - state.dragStart.x;
    let dy = event.clientY - state.dragStart.y;
    // A press stays a tap (and the map stays put) until it wanders past the slop for its pointer type; a finger drifts
    // several pixels during an ordinary tap. Once past it the drag follows the finger from the press point, as before.
    if (!state.moved && pressIsTap(event.pointerType, dx, dy)) return;
    // A finger's first drag frame would otherwise jump by the slop it already travelled: rebase the drag to the point where
    // the finger's path crossed the slop circle (press point + unit direction * slop) and the viewport as it stands (nothing
    // was panned while the press was still a tap). The map then pans by the distance beyond the slop at once, losing none.
    const rebaseTouchDrag = !state.moved && event.pointerType !== "mouse";
    if (rebaseTouchDrag) {
      const len = Math.hypot(dx, dy) || 1;
      state.dragStart = {
        x: state.dragStart.x + (dx / len) * TOUCH_TAP_SLOP_PX,
        y: state.dragStart.y + (dy / len) * TOUCH_TAP_SLOP_PX,
        tx: state.viewport.tx,
        ty: state.viewport.ty,
      };
      dx = event.clientX - state.dragStart.x;
      dy = event.clientY - state.dragStart.y;
    }
    if (!state.moved || Math.abs(dx) + Math.abs(dy) > 4) {
      if (!state.moved && !state.anchoredDragHold && navigationAnchorActive()) {
        // The press has become a drag on the anchored map: from here the finger owns the camera
        // until release. Any refit that ran during the first few pixels is taken as the starting
        // point (less the pan already applied from this press), so the map neither jumps back to
        // where the press began nor loses the distance the finger has travelled.
        stopViewportAnimation();
        state.anchoredDragHold = true;
        // The view the refit left is where this drag begins, so the limit is judged from there.
        beginPanLimitGesture();
        if (!rebaseTouchDrag) {
          const applied = state.dragApplied || { dx: 0, dy: 0 };
          state.dragStart = {
            x: state.dragStart.x,
            y: state.dragStart.y,
            tx: state.viewport.tx - applied.dx,
            ty: state.viewport.ty - applied.dy,
          };
        }
      }
      state.moved = true;
      markMapMovedAway();
      state.clusterZoomed = false;
      exitClusterExpansion({ forgetInHistory: true });
      dx = event.clientX - state.dragStart.x;
      dy = event.clientY - state.dragStart.y;
    }
    if (state.moved && (state.anchoredDragHold || selectedCompassTarget()) && freePanEligible() && (!state.freePan || !_markerPauseSources.has("pan"))) beginFreePan();
    // An anchored drag (state.anchoredDragHold) pans below like any other and is eased home on
    // release; only a drag that began before the anchor existed keeps the pinned behaviour.
    if (!state.anchoredDragHold && typeof headingUpActive === "function" && headingUpActive()) {
      alignHeadingUpNavigationViewport();
      requestDraw();
      return;
    }
    // A selection's auto-reposition is a correction, not a lock (unlike heading-up above, which
    // genuinely pins the camera to a fitted target). Take the camera over and pan normally.
    // Re-running the fit on every pointermove instead -- as this used to -- meant a selected
    // location with the inspector open could not be panned at all: the fit was already
    // satisfied so most moves did nothing, and the rest restarted a 300ms animation every few
    // milliseconds, which crawled and then snapped back. It read as the map going dead.
    if (shouldAutoRepositionSelection()) markManualCameraOverride();
    // The viewport translation is in canvas device pixels; the pointer moved in CSS pixels.
    // Scale so the map follows the finger one-to-one on high-density screens.
    const ratio = pixelRatio();
    state.viewport.tx = state.dragStart.tx + dx * ratio;
    state.viewport.ty = state.dragStart.ty + dy * ratio;
    clampViewportToPanBounds();
    state.dragApplied = { dx: state.viewport.tx - state.dragStart.tx, dy: state.viewport.ty - state.dragStart.ty };
    requestDraw();
  });

  // Shared tail of pointerup/pointercancel. Whichever fingers are left on the glass decide what
  // happens next -- a gesture is only really over once state.activePointers is empty.
  let _restingPinch = false;
  function endMapPointer(event) {
    const place = Array.from(state.activePointers.keys()).indexOf(event.pointerId);
    state.activePointers.delete(event.pointerId);
    releasePointerSafely(els.canvas, event.pointerId);
    // A double-tap-drag zoom ends with its finger, however that finger is lost.
    if (state.tapZoom?.id === event.pointerId) {
      if (state.tapZoom.dragging) endFreePanPinch();
      state.tapZoom = null;
    }
    const pinchNeverMoved = Boolean(state.freePanPinch && state.freePanPinch.waiting) || _restingPinchEndedEarly;
    if (state.activePointers.size === 0) _restingPinchEndedEarly = false;
    if (state.activePointers.size >= 2 && (place === 0 || place === 1)) rebaseFreePanPinch();
    if (state.activePointers.size < 2) {
      // Only the pinch the pointers started: a Safari gesture pinch ends on its own gestureend (or its
      // watchdog), so a pointercancel when the browser claims the touch cannot freeze it mid-gesture.
      const pinch = state.freePanPinch;
      if (pinch && pinch.kind === "pointers") {
        if (pinch.gestureBaseScale != null) {
          // Safari's gesture is still reporting these fingers (iOS: pointers first, then gesturestart, then
          // pointercancel as the browser takes the touches): hand the pinch to it. Its gestureend, or the idle
          // watchdog, ends it.
          pinch.kind = "gesture";
          pinch.baseScale = pinch.gestureBaseScale;
          pinch.ratioBase = pinch.gestureRatioBase || 1;
          armFreePanGestureWatchdog();
        } else endFreePanPinch();
      }
    }
    if (state.activePointers.size === 0) state.pinchHandover = null;
    // Two fingers that only rested on the map stopped whatever move was under way: once they are off, carry it on.
    if (pinchNeverMoved) _restingPinch = true;
    if (_restingPinch && state.activePointers.size === 0) {
      _restingPinch = false;
      if (!state.freePan && navigationAnchorActive()) returnAnchoredMapAfterDrag();
    }

    if (state.activePointers.size === 1) {
      // Dropped from a multi-touch gesture back to one finger. That finger is still down and
      // still moving, so hand the pan back to it from where it is now (a fresh dragStart, so
      // the map does not jump by however far the two-finger gesture travelled). state.moved
      // stays as it is: this gesture already counts as a drag, never a tap.
      const [remaining] = Array.from(state.activePointers.values());
      state.moved = true;
      if (pinchNeverMoved || (state.freePanPinch && state.freePanPinch.kind === "gesture")) {
        // Two fingers that only rested on the map have not asked to pan, and a pinch
        // Safari's gesture still owns keeps zooming: the leftover finger must not pan (a drag started now would be stale by
        // the time the gesture ends) until it clearly moves.
        state.pinchHandover = { x: remaining.x, y: remaining.y };
        return;
      }
      beginMapDrag(remaining.x, remaining.y);
      return;
    }

    state.dragging = false;
    els.canvas.classList.remove("dragging");
    const wasHeld = state.anchoredDragHold;
    state.anchoredDragHold = false;
    if (state.freePan) {
      // The map stays where it was left; the pins come back once it has settled.
      if (_markerPauseSources.has("pan") || (wasHeld && state.moved)) schedulePanSettle();
    } else if (wasHeld && state.moved) {
      returnAnchoredMapAfterDrag();
    }
  }

  // A primary pointer goes down only when no other pointer of its type is down, so any still held is one whose
  // pointerup/pointercancel/lostpointercapture never arrived (an iOS system gesture can swallow all three). Left in
  // place it would make every later finger a second finger: a pinch that never pans or taps. Each is ended the way
  // its own release would end it. Other types (a mouse held while a finger touches) are left alone.
  function endStaleMapPointers(pointerType) {
    const stale = Array.from(state.activePointers).filter(([, pointer]) => pointer.type === pointerType);
    if (!stale.length) return;
    // Safari's gesture over these fingers is over too: the pinch ends with them rather than being handed to it.
    if (state.freePanPinch) delete state.freePanPinch.gestureBaseScale;
    for (const [pointerId] of stale) endMapPointer({ pointerId });
    if (state.activePointers.size === 0) state.multiTouchOccurred = false;
    state.longPressed = false;
  }

  els.canvas.addEventListener("pointerup", (event) => {
    if (!state.activePointers.has(event.pointerId)) return;
    // A multi-touch gesture ending (either finger lifting first, one at a time) must never
    // register as a tap -- state.moved only tracks single-finger drag distance, so it stays
    // false throughout one and would otherwise fire handleMapClick once the last finger lifts.
    // multiTouchOccurred stays true across both pointerup events for the gesture, clearing
    // only once every finger is off the glass. Read before endMapPointer, which mutates both.
    const wasClick = !state.moved
      && !state.multiTouchOccurred
      && state.activePointers.size === 1
      && state.activePointers.has(event.pointerId);
    const tapZoom = state.tapZoom?.id === event.pointerId ? state.tapZoom : null;
    endMapPointer(event);
    if (state.activePointers.size === 0) state.multiTouchOccurred = false;
    const afterLongPress = state.longPressed;
    state.longPressed = false;
    if (tapZoom) {
      if (!tapZoom.dragging && wasClick) zoomMapStep(TAP_ZOOM_STEP, tapZoom.point);
      return;
    }
    const twoTap = state.twoFingerTap;
    if (twoTap && state.activePointers.size === 0) {
      state.twoFingerTap = null;
      if (performance.now() - twoTap.at <= DOUBLE_TAP_MS) zoomMapStep(1 / TAP_ZOOM_STEP, twoTap.point);
    }
    const besidePanel = wasClick && !afterLongPress && isTouchTapBesidePanel(event);
    if (tapDebug) tapDebug.record(event, { wasClick, besidePanel });
    if (!wasClick || afterLongPress || besidePanel) return;
    if (withAheadTap(canvasPoint(event), () => handleMapClick(event)) === "ground") {
      state.lastGroundTap = { at: performance.now(), x: event.clientX, y: event.clientY };
    }
  });

  els.canvas.addEventListener("pointercancel", (event) => {
    state.twoFingerTap = null;
    endMapPointer(event);
    if (state.activePointers.size === 0) state.multiTouchOccurred = false;
  });

  // The browser can take a captured pointer away without ever sending pointerup or
  // pointercancel (a system gesture claiming the touch, the tab being backgrounded mid-drag).
  // Without this the gesture state was never torn down and the map stayed stuck in a drag it
  // would never receive another move for.
  els.canvas.addEventListener("lostpointercapture", (event) => {
    if (!state.activePointers.has(event.pointerId)) return;
    endMapPointer(event);
    if (state.activePointers.size === 0) state.multiTouchOccurred = false;
  });

  const onMapWheel = (event) => {
    event.preventDefault();
    // An anchored drag in progress owns the camera until release; zooming under it would resize
    // the ring and list with the refit blocked, and nothing would put the camera right afterwards.
    if (state.anchoredDragHold) return;
    // Scaled by the delta, so a mouse notch is the familiar 1.22x step and
    // a trackpad's small deltas are small steps. Clamped so a page-mode scroll cannot leap.
    const pixels = clamp(normalizeWheelPixels(event), -300, 300);
    if (!pixels) return;
    const rate = WHEEL_ZOOM_RATE_PER_PIXEL * (event.ctrlKey ? TRACKPAD_PINCH_RATE_MULTIPLIER : 1);
    zoomMapStep(Math.exp(-pixels * rate), canvasPoint(event));
  };
  els.canvas.addEventListener("wheel", onMapWheel, { passive: false });

  // Safari's trackpad pinch and rotation. setupUiZoomLock already stops these from zooming the page itself; here they
  // zoom and turn the map. Safari alone fires them, so on every other browser these never run.
  els.canvas.addEventListener("gesturestart", (event) => {
    if (!state.anchoredDragHold) {
      endIneligibleFreePan();
      event.preventDefault();
      startFreePanPinch("gesture", canvasPoint(event), 1);
      // iOS fires these for the same two fingers that already started a "pointers" pinch: that pinch keeps
      // the zoom (fingers still moving), and the idle watchdog only ever guards a pinch these events own.
      const live = state.freePanPinch;
      if (live && live.kind === "gesture") armFreePanGestureWatchdog();
      // Remember where the camera was when Safari's gesture began (every gesturestart refreshes it): its `scale` is relative to that, and if the
      // browser then claims the touches (pointercancel) the gesture takes the pinch over from here.
      else if (live) {
        live.gestureBaseScale = state.viewport.scale;
        live.gestureRatioBase = 1;
      }
    }
  }, { passive: false });

  els.canvas.addEventListener("gesturechange", (event) => {
    if (state.freePanPinch && state.freePanPinch.kind === "gesture") {
      event.preventDefault();
      const scale = Number(event.scale);
      if (Number.isFinite(scale) && scale > 0) applyFreePanPinch(scale, canvasPoint(event), Number(event.rotation));
      armFreePanGestureWatchdog();
      return;
    }
    // A pointer pinch owns the zoom: keep Safari from page-zooming, change nothing else.
    if (state.freePanPinch) event.preventDefault();
  }, { passive: false });

  els.canvas.addEventListener("gestureend", (event) => {
    if (state.freePanPinch && state.freePanPinch.kind === "gesture") {
      event.preventDefault();
      endFreePanPinch();
      // Two fingers are still down (they pressed during the gesture, or it began before them): the pointers take
      // the pinch over, so the zoom does not wait for them to lift and press again.
      if (state.activePointers.size === 2) {
        startFreePanPinch("pointers", currentPinchMidpoint(), currentPinchDistance());
      }
      return;
    }
    if (state.freePanPinch) {
      event.preventDefault();
      // Safari is done with these fingers: the pointer lift ends the pinch normally (no handover to a finished gesture).
      delete state.freePanPinch.gestureBaseScale;
    }
  }, { passive: false });

  // A gesture whose end event never comes must not leave the pins hidden: losing the page mid-pinch
  // ends every live zoom input (and drops the pointers the page will never hear lifted).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") endAllZoomGestures({ dropPointers: true });
  });
  window.addEventListener("blur", () => endAllZoomGestures({ dropPointers: true }));
  window.addEventListener("pagehide", () => endAllZoomGestures({ dropPointers: true }));

  setupMapHoverHandlers();
  if (typeof setupTownHoverRows === "function") setupTownHoverRows();
}

// Desktop-only: a mouse can rest on a spot without pressing, which is a hover, not a drag --
// something touch has no equivalent of, so this is entirely separate from the drag/pinch
// handling above. Drives the cursor only (pointer over anything tappable, so a click reads as a
// distinct action from a drag before the click even lands -- the OS-level affordance for "this
// is clickable" that canvas content gets none of for free).
// True when the press behind the tap being handled began while marker grouping was paused (a camera glide or a
// zoom gesture): the marks were hidden, so the Community screen does not treat the tap as open ground.
let _pressStartedWhilePaused = false;
function tapStartedWhileMarkersPaused() {
  return _pressStartedWhilePaused;
}

function setupMapHoverHandlers() {
  let pendingScreen = null;
  let scheduled = false;

  els.canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    if (state.dragging) return;
    // findClusterHit rebuilds every cluster from scratch (see its own comment), and the browser
    // can fire mousemove far faster than that is worth paying for. Coalesced to at most once per
    // animation frame -- only the latest position by the time the frame runs actually matters.
    pendingScreen = canvasPoint(event);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (pendingScreen) updateMapHoverState(pendingScreen);
    });
  });

  els.canvas.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    pendingScreen = null;
    els.canvas.style.cursor = "";
    setTownHover(null);
    setWalkFocus(null);
  });

  // A press held still on a walk's line (touch) fades the other walks, the long-press twin of the mouse hover; held on
  // empty Nearby ground (touch or mouse) it moves the browse spot there. The tap that would follow opens nothing.
  let pressTimer = null;
  let pressFrom = null;
  let runPress = null;
  const endPress = () => {
    clearTimeout(pressTimer);
    pressTimer = null;
    pressFrom = null;
    setWalkFocus(null);
  };
  els.canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && (event.button !== 0 || event.ctrlKey)) return;
    endPress();
    state.longPressed = false;
    // A second tap starting a double-tap zoom is not a press.
    if (state.tapZoom) return;
    // A thumb that just missed the panel is not a long press either, as for a tap (isTouchTapBesidePanel).
    if (isTouchTapBesidePanel(event)) return;
    const screen = canvasPoint(event);
    const touch = event.pointerType !== "mouse";
    pressFrom = { x: event.clientX, y: event.clientY, id: event.pointerId, at: event.timeStamp };
    runPress = (released) => {
      clearTimeout(pressTimer);
      pressTimer = null;
      if (state.activePointers.size !== 1 || state.moved || state.multiTouchOccurred) return;
      const walk = touch && typeof walkStartAtScreenPoint === "function" ? walkStartAtScreenPoint(screen) : null;
      if (walk) {
        state.longPressed = true;
        // A lifted finger is holding nothing to fade the other walks for.
        if (!released) setWalkFocus(walk.id);
        return;
      }
      if (!setBrowseSpotFromPress(screen)) return;
      state.longPressed = true;
      // The finger (still down) must not drag the camera back off the spot's own move.
      state.dragging = false;
      appHaptic("select");
    };
    pressTimer = setTimeout(runPress, LONG_PRESS_MS, false);
  });
  // A busy page can deliver the release before the overdue timer: the press was still held long enough, so it
  // runs now, in the capture phase so the tap handler sees state.longPressed.
  els.canvas.addEventListener("pointerup", (event) => {
    if (pressTimer !== null && event.pointerId === pressFrom.id && event.timeStamp - pressFrom.at >= LONG_PRESS_MS) runPress(true);
  }, { capture: true });
  els.canvas.addEventListener("pointermove", (event) => {
    if (!pressFrom) return;
    if (Math.hypot(event.clientX - pressFrom.x, event.clientY - pressFrom.y) > LONG_PRESS_SLOP) endPress();
  });
  for (const type of ["pointerup", "pointercancel"]) els.canvas.addEventListener(type, endPress);
  els.canvas.addEventListener("contextmenu", (event) => { if (state.longPressed) event.preventDefault(); });
}

const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP = 10;

// -- Tap zooms --------------------------------------------------------------------------------------------
//
// Double tap zooms in one step about the point, a two-finger tap zooms out one step, and a second tap held and dragged
// zooms continuously (down zooms in). All three take the camera exactly as a pinch does. A single tap acts at once: a
// second tap only counts as a double tap when the first was on empty map and so did nothing.
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP_PX = 30;
const TAP_ZOOM_STEP = 2;
// Dragging this many CSS px after the second tap doubles (or halves) the zoom.
const TAP_DRAG_ZOOM_PX = 120;

function zoomMapStep(factor, point) {
  state.clusterZoomed = false;
  exitClusterExpansion({ forgetInHistory: true });
  markMapMovedAway();
  if (state.freePan || mapTakesGesturesAsFreePan()) {
    // A panned map zooms where asked; the pins wait for it and are scanned once it stops.
    beginFreePan();
    // The settle is armed before the zoom starts: zooming asks markerGroupingPaused(), which drops a pan pause
    // nothing is holding (no drag, no settle timer), and the pins would come back on the old scan.
    schedulePanSettle();
  }
  zoomAt(factor, point);
}

function updateTapZoom(event) {
  const zoom = state.tapZoom;
  const dy = event.clientY - zoom.y;
  if (!zoom.dragging) {
    if (Math.abs(dy) <= TOUCH_TAP_SLOP_PX) return;
    zoom.dragging = true;
    zoom.from = event.clientY;
    stopViewportAnimation();
    endIneligibleFreePan();
    startFreePanPinch("tap", zoom.point, 1);
    if (state.freePanPinch?.waiting) takeCameraForPinch();
  }
  applyFreePanPinch(Math.pow(TAP_ZOOM_STEP, (event.clientY - zoom.from) / TAP_DRAG_ZOOM_PX), zoom.point);
}

// True while two fingers' only movement is sliding up or down together: that is not a pan (on other maps it tilts, and
// this map is tilted by the phone), so it is ignored until the fingers spread or twist.
function twoFingerSlideHeld(pinch, distance, mid) {
  if (pinch.zooming) return false;
  const spread = Math.abs(distance - pinch.baseDistance);
  const twist = pinch.baseAngle == null ? 0 : Math.abs(shortestCompassDelta(pinch.baseAngle, pinchAngle()));
  if (spread > 2 * TOUCH_TAP_SLOP_PX || twist > MAP_TWIST_SLOP_DEG) {
    pinch.zooming = true;
    // Measure from here, so what was ignored is not applied in one jump.
    if (pinch.slid) rebaseFreePanPinch();
    return false;
  }
  const dx = (mid.x - pinch.mid0.x) / pixelRatio();
  const dy = (mid.y - pinch.mid0.y) / pixelRatio();
  if (Math.abs(dy) <= 2 * Math.abs(dx)) return false;
  if (Math.abs(dy) > TOUCH_TAP_SLOP_PX) pinch.slid = true;
  return true;
}

function updateMapHoverState(screen) {
  // Choosing a place: the town under a mouse pointer is highlighted (fine pointers only; setTownHover ignores the rest).
  if (state.townChoosing) {
    const town = townAtScreenPoint(screen);
    setTownHover(town ? town.slug : null);
    els.canvas.style.cursor = town ? "pointer" : "";
    return;
  }
  const cluster = findClusterHit(screen);
  const world = screenToWorld(screen.x, screen.y);
  const hit = cluster ? { type: cluster.itemType } : findHit(screen, world);
  els.canvas.style.cursor = (cluster || hit.type !== "none") ? "pointer" : "";
  // The walking lines (the Walks pages only): hovering one fades the others so it stands out; a pin or group under the pointer wins.
  const pinUnder = Boolean(cluster) || ["tree", "town-tree", "addedtree", "cow", "landmark"].includes(hit.type);
  const walk = !pinUnder && typeof walkStartAtScreenPoint === "function" ? walkStartAtScreenPoint(screen) : null;
  if (walk) els.canvas.style.cursor = "pointer";
  setWalkFocus(walk ? walk.id : null);
}

// The sheet's real height as a percentage of the map area it sits in, so the handle's aria-valuenow is
// true before anyone drags it (the default footprint is set in CSS, not by setInspectorHeight).
function syncInspectorDragHandleValue() {
  const handle = els.inspectorDragHandle;
  if (!handle || !els.inspector) return;
  if (!els.inspector.getBoundingClientRect().height || !inspectorHeightBasis()) return;
  if (els.inspector.classList.contains("minimized")) return;
  const percent = Math.max(INSPECTOR_MIN_PERCENT, Math.min(85, Math.round(inspectorHeightNow())));
  handle.setAttribute("aria-valuenow", String(percent));
}
// At its peek the sheet's handle is the button that opens it; open, it is the separator that resizes it.
function syncInspectorDragHandleRole({ valueLater = false } = {}) {
  const handle = els.inspectorDragHandle;
  if (!handle) return;
  const minimized = els.inspector.classList.contains("minimized");
  els.inspectorFold?.setAttribute("aria-expanded", String(!minimized));
  handle.setAttribute("role", minimized ? "button" : "separator");
  handle.setAttribute("aria-label", !minimized ? "Drag to resize panel" : typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet() ? "Show the list of places" : "Show the panel");
  if (minimized) {
    handle.setAttribute("aria-expanded", "false");
    for (const name of ["aria-orientation", "aria-valuemin", "aria-valuemax", "aria-valuenow"]) handle.removeAttribute(name);
    return;
  }
  handle.removeAttribute("aria-expanded");
  handle.setAttribute("aria-orientation", "horizontal");
  handle.setAttribute("aria-valuemin", String(INSPECTOR_MIN_PERCENT));
  handle.setAttribute("aria-valuemax", "85");
  if (valueLater) requestAnimationFrame(syncInspectorDragHandleValue);
  else syncInspectorDragHandleValue();
}
// The fixed bottom sheet is sized against the viewport, not the resizing map stage; its offsetParent
// is null. Use that same height for reading its percentage, ARIA, and the existing drag delta.
function inspectorHeightBasis() {
  return isBottomSheetLayout() ? window.innerHeight : els.inspector.offsetParent?.getBoundingClientRect().height || 0;
}
// The sheet's drawn height as a share of its available area, at its peek too.
function inspectorHeightNow() {
  return (els.inspector.getBoundingClientRect().height / (inspectorHeightBasis() || 1)) * 100;
}
// The smallest height the sheet is dragged to; below which of them Places' sheet goes down to its peek when it is let go; and
// how far a finger pulls that peek before it comes up, in pixels.
const INSPECTOR_MIN_PERCENT = 20;
const INSPECTOR_PEEK_PERCENT = 25;
const INSPECTOR_PULL_PX = 6;
// The height the reader chose, or null for the default.
function setInspectorHeightPercent(percent) {
  if (percent === null) { restoreInspectorDefaultHeight(); return; }
  state.inspectorHeightPercent = percent;
  forgetPanVisibleRect();
  els.inspector.style.setProperty("--inspector-height", `${percent}%`);
  els.inspectorDragHandle.setAttribute("aria-valuenow", String(Math.round(percent)));
}

function isBottomSheetLayout() {
  return window.innerWidth <= 760
    || window.matchMedia("(orientation: landscape) and (pointer: coarse) and (max-height: 500px)").matches;
}

// The town sheet keeps one height on all its tabs (Nearby, About, Walks): the sheet's ordinary footprint, or the height the reader dragged it to.
// Choosing a filter no longer grows it, so a tab never differs in height from the one beside it.

function setupInspectorDragResize() {
  const dragHandle = els.inspectorDragHandle;
  if (!dragHandle) return;
  syncInspectorDragHandleValue();
  // The sheet and nav bar bound the visible map the pan-reach scan covers: when either resizes the scan is retaken.
  if (typeof ResizeObserver === "function") {
    const watch = new ResizeObserver(() => { forgetPanVisibleRect(); rescanPanReachForVisibleRect(); refitFramesIfOff(); });
    watch.observe(els.inspector);
    if (els.inspectorActions) watch.observe(els.inspectorActions);
  }
  // The default height eases in (and out again after a spring-back), so read it once it has settled.
  els.inspector.addEventListener("transitionend", (event) => {
    if (event.target === els.inspector && event.propertyName === "height") {
      syncInspectorDragHandleValue();
      refitFramesIfOff();
      reframeAfterSheetSettled();
    }
  });

  function setInspectorHeight(percent) {
    if (!isBottomSheetLayout()) return;
    // Places' sheet follows the finger all the way down, to its peek.
    setInspectorHeightPercent(Math.max(peeks() && state.inspectorDragging ? 0 : INSPECTOR_MIN_PERCENT, Math.min(85, percent)));
  }
  const minimized = () => els.inspector.classList.contains("minimized");
  // On Places on a phone the sheet can go right down to its peek, and come up from there under the finger or the arrow keys.
  const peeks = () => typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet();

  // The visible map as it was when this resize began: a screen that frames nothing keeps what was in its middle.
  let framedRect = null;
  let pulled = false;
  const rememberFramedRect = () => {
    forgetPanVisibleRect();
    framedRect = panVisibleRect();
  };

  function recenterMap(options = {}) {
    stopViewportAnimation();
    reframeForSheet(framedRect, {
      animate: Boolean(options.animate) && !prefersReducedMotion(),
      durationMs: options.durationMs || 220,
    });
    // A fit made at once (reduced motion) writes the camera without a tween to draw it.
    requestDraw();
  }

  // The map is re-fitted once, on release, rather than on every pointer move: re-fitting the
  // camera per frame while the sheet is still following the finger made the map behind jump.
  function finishResize(event, { animate = true, refit = true } = {}) {
    if (!state.inspectorDragging) return;
    state.inspectorDragging = false;
    els.inspector.classList.remove("is-dragging");
    dragHandle.classList.remove("dragging");
    if (event && event.pointerId != null) releasePointerSafely(dragHandle, event.pointerId);
    // Whichever way the drag ended, a sheet left this low goes down to its peek; the map is then fitted round that.
    if (peeks() && !minimized() && state.inspectorHeightPercent < INSPECTOR_PEEK_PERCENT) lowerToPeek();
    if (refit) recenterMap({ animate, durationMs: 240 });
  }

  // A press on the map stops any camera move before its first frame, so when such a press is what lets go of the sheet,
  // the refit waits for it to lift. A tap is answered first, against the map as it is on screen, and the map is framed for
  // the new height only if the tap started no selection, browse spot or camera move of its own. A drag or pinch keeps the
  // camera it has taken.
  function refitOnceMapPressLifts() {
    const tapOutcome = () => [state.selected, state.nearbyAnchor, state.viewportAnimationTo,
      state.viewport.scale, state.viewport.tx, state.viewport.ty];
    const lifted = (event) => {
      document.removeEventListener("pointerup", lifted, true);
      document.removeEventListener("pointercancel", lifted, true);
      // Read before the canvas resets them for the next gesture.
      if (state.moved || state.multiTouchOccurred) return;
      // This is the capture phase, before the canvas handles the lift; the listener added here runs after it.
      const before = tapOutcome();
      document.addEventListener(event.type, () => {
        if (tapOutcome().every((value, i) => value === before[i])) recenterMap({ animate: true, durationMs: 240 });
      }, { once: true });
    };
    document.addEventListener("pointerup", lifted, true);
    document.addEventListener("pointercancel", lifted, true);
  }

  // A blur with the page still on screen (a call banner, Control Centre) is seen, so the fit eases.
  let blurRefit = null;
  const finishResizeBlurred = () => {
    if (!state.inspectorDragging) return;
    finishResize(null);
    blurRefit = state.viewportAnimationTo;
  };

  // The page is going away: a sheet still held is fitted at once, and so is the ease a blur began just before, as a move
  // still in flight then is dropped on return.
  const finishResizeUnseen = () => {
    finishResize(null, { animate: false });
    if (!blurRefit || state.viewportAnimationTo !== blurRefit) return;
    stopViewportAnimation();
    Object.assign(state.viewport, { scale: blurRefit.scale, tx: blurRefit.tx, ty: blurRefit.ty });
    requestDraw();
  };

  dragHandle.addEventListener("pointerdown", (event) => {
    if (!isBottomSheetLayout()) return;
    event.preventDefault();
    capturePointerSafely(dragHandle, event.pointerId);
    rememberFramedRect();
    pulled = false;
    state.inspectorDragging = true;
    els.inspector.classList.add("is-dragging");
    state.inspectorDragStart = {
      y: event.clientY,
      heightPercent: minimized() ? inspectorHeightNow() : state.inspectorHeightPercent || 50,
      pointerType: event.pointerType,
    };
    dragHandle.classList.add("dragging");
  });

  dragHandle.addEventListener("pointermove", (event) => {
    if (!state.inspectorDragging) return;
    const deltaY = state.inspectorDragStart.y - event.clientY;
    const deltaPercent = (deltaY / window.innerHeight) * 100;
    // A tap on the peek is the sheet's own click, which opens it; only a pull brings it up under the finger.
    pulled = pulled || Math.abs(deltaY) >= INSPECTOR_PULL_PX;
    if (minimized()) {
      if (deltaY < INSPECTOR_PULL_PX) return;
      setInspectorMinimized(false, { reframe: false });
    }
    setInspectorHeight(state.inspectorDragStart.heightPercent + deltaPercent);
  });

  const lowerToPeek = () => placesMapSetSheet({ minimized: true, height: null });
  // A mouse ends its pull with a click, which would open the peek it has just been pulled down to.
  dragHandle.addEventListener("click", (event) => { if (pulled) event.stopPropagation(); });

  dragHandle.addEventListener("pointerup", finishResize);
  dragHandle.addEventListener("pointercancel", finishResize);
  // The release can be lost (an iOS system gesture swallows it), and a sheet left held stops the map following the
  // compass. Losing the pointer or the page ends the drag, and so does the next primary press of the same kind.
  dragHandle.addEventListener("lostpointercapture", finishResize);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") finishResizeUnseen();
  });
  window.addEventListener("blur", finishResizeBlurred);
  window.addEventListener("pagehide", finishResizeUnseen);
  document.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || !state.inspectorDragging || event.pointerType !== state.inspectorDragStart.pointerType) return;
    const onMap = event.target === els.canvas;
    finishResize(null, { refit: !onMap });
    if (onMap) refitOnceMapPressLifts();
  }, { capture: true });

  // The panel's fold button (phones only, css/inspector.css). It is hidden until it can do something.
  const fold = els.inspectorFold;
  if (fold) {
    fold.hidden = false;
    fold.addEventListener("click", (event) => {
      // The panel's own tap handler opens a folded panel: this button does that itself.
      event.stopPropagation();
      rememberFramedRect();
      if (minimized()) unfoldPanel(); else foldPanel();
      recenterMap({ animate: true, durationMs: 240 });
    });
  }

  dragHandle.addEventListener("keydown", (event) => {
    // Beside the map the panel has no height to set, and no handle.
    if (!isBottomSheetLayout()) return;
    const current = state.inspectorHeightPercent || 50;
    const next = event.key === "ArrowUp" ? current + 5
      : event.key === "ArrowDown" ? current - 5
      : event.key === "Home" ? 20
      : event.key === "End" ? 85
      : null;
    const opens = minimized() && (event.key === "Enter" || event.key === " " || event.key === "ArrowUp" || event.key === "End");
    if (next == null && !opens) return;
    event.preventDefault();
    rememberFramedRect();
    if (minimized()) {
      if (!opens) return;
      setInspectorMinimized(false, { reframe: false });
      if (event.key === "End") setInspectorHeight(85);
    } else if (peeks() && next <= INSPECTOR_MIN_PERCENT && current <= INSPECTOR_MIN_PERCENT) lowerToPeek();
    else setInspectorHeight(next);
    recenterMap({ animate: true, durationMs: 180 });
  });

  window.addEventListener("resize", () => {
    // Widened from a phone's layout: a sheet that was folded is a full panel beside the map.
    if (!isBottomSheetLayout() && els.inspector.classList.contains("minimized")) setInspectorMinimized(false, { reframe: false });
    if (!isBottomSheetLayout() && state.inspectorHeightPercent !== null) {
      els.inspector.style.removeProperty("--inspector-height");
      state.inspectorHeightPercent = null;
      forgetPanVisibleRect();
    }
    syncInspectorDragHandleValue();
  });
}

// Puts a sheet the reader has dragged smaller (or larger) back at its default footprint. The height
// transition starts here; every camera move that follows is aimed at the settled footprint
// (assumeInspectorOpen, js/app.js), so it does not need to wait for the transition to end.
function restoreInspectorDefaultHeight() {
  if (state.inspectorHeightPercent === null) return;
  els.inspector.style.removeProperty("--inspector-height");
  state.inspectorHeightPercent = null;
  forgetPanVisibleRect();
  syncInspectorDragHandleValue();
}

// A screen change or a place selection returns the sheet to its expanded default: not minimised, and
// not left at a height the reader dragged it to. With { reframe: false } the caller makes its own single
// camera move (a selection's zoomToSelection), so the expand does not also re-centre the old selection.
function springInspectorBack(options = {}) {
  // Places on a phone keeps the sheet as its reader has it (js/places-map.js).
  if (typeof placesMapKeepsSheet === "function" && placesMapKeepsSheet()) return;
  restoreInspectorDefaultHeight();
  setInspectorMinimized(false, options);
}

// The one place that folds the panel, and only a phone's sheet folds: a panel beside the map is always full, whoever asks.
function setInspectorMinimized(wanted, options = {}) {
  const minimized = wanted && isBottomSheetLayout();
  const reframe = options.reframe !== false;
  const wasMinimized = els.inspector.classList.contains("minimized");
  els.inspector.classList.toggle("minimized", minimized);
  if (!minimized) state.panelFolded = false;
  syncInspectorDragHandleRole(options);
  forgetPanVisibleRect();
  // The footprint read for this frame is of the sheet as it was: a refit made now measures it again.
  if (minimized !== wasMinimized) dropFrameOverlapRect();
  if (wasMinimized && !minimized && reframe) {
    // Expanding the inspector is the app's one sanctioned re-frame for an existing selection
    // ("Expand from minimized: recenter once", spec-data-rendering.md), so it takes the camera
    // back from any manual pan the user made while the panel was collapsed.
    clearManualCameraOverride();
  }
  if (wasMinimized && !minimized && reframe && state.userLocation && selectedCompassTarget()) {
    if (typeof selectedNavigationHeadingUpActive === "function" && selectedNavigationHeadingUpActive()) {
      // Heading-up navigation has its own scale-fit machinery (alignHeadingUpNavigationViewport),
      // which measures the *actual* current inspector footprint via bestVisibleCanvasRect() --
      // unlike the plain centerViewportOnPointsKeepScale path below, it also honours map
      // rotation and the tilt-aware anchor. Re-centering at the old scale, as that path does,
      // would leave the fit computed against the smaller minimized-inspector footprint the
      // moment the inspector expands to its full (larger) size -- especially likely now that a
      // destination behind the user can occupy most of the screen below the anchor (see
      // headingUpAnchorFraction) -- so the destination could end up rendered behind the
      // newly-expanded inspector. Force a real rescale against the now-larger footprint instead
      // of just recentering at whatever scale was already in effect.
      if (typeof alignHeadingUpNavigationViewport === "function") {
        // assumeInspectorOpen: the class was toggled on the line above, but the inspector's
        // max-height transition has not run yet, so measuring it now reports the minimized
        // size -- the exact thing this branch exists to avoid.
        alignHeadingUpNavigationViewport({
          animate: true,
          durationMs: DEFAULT_VIEWPORT_ANIMATION_MS,
          force: true,
          assumeInspectorOpen: true,
          deliberate: true,
        });
      }
    } else {
      centerViewportOnPointsKeepScale(
        [state.userLocation.point, selectedCompassTarget().point],
        { animate: true, durationMs: DEFAULT_VIEWPORT_ANIMATION_MS, focusVisibleArea: true, assumeInspectorOpen: true, deliberate: true }
      );
    }
  } else if (!wasMinimized && minimized) {
    requestDraw();
  }
  if (typeof updateCompassOverlay === "function") updateCompassOverlay();
}

// The camera half of returning to Nearby: an animated refit to the Nearby ring fit, or the whole
// data bounds when there is no location yet. It changes nothing else, so the Nearby button's own
// re-tap can use it without the rest of goToInitialView()'s resets.
function refitNearbyRingView({ open = true } = {}) {
  if (state.userLocation) {
    ensureOverviewTargetsVisible({ animate: true, durationMs: HEADING_UP_NAV_ANIMATION_MS, force: true, deliberate: true, assumeInspectorOpen: open });
  } else {
    fitToBounds(false, { animate: true, durationMs: HEADING_UP_NAV_ANIMATION_MS, deliberate: true, assumeInspectorOpen: open });
  }
}

// A walk link still waiting for its walk holds /walks/<id> over a Nearby re-tap. selectOverview() writes nothing when
// the list is unchanged, so the address is written here (the click has already dropped the link: js/router.js).
function leaveWalkLinkAddress() {
  if (walkIdFromPath(window.location.pathname)) syncHashFromSelection();
}

// A Nearby tap while Nearby is the screen, on a plain Nearby URL. Reopens the sheet if it was minimised:
// the rail level, the picks and an expanded cluster are kept, and the refit runs once the sheet has opened
// (the height transition, as goToInitialView does). On the open sheet it shakes in place, collapses the rail
// to its top level and leaves an expanded cluster, so the reader's own walking radius comes back. The picks
// and the browse anchor are kept either way; the compass heading is kept too.
function nearbyRetap({ folds = false } = {}) {
  _bootFailureShown = false;
  // Nearby was already the screen, so goToInitialView never ran: while boot still waits on data, this tap is
  // still the reader declining the launch place that data is about to open.
  if (routerBooting && routeApplyDepth === 0) readerLeftLaunchScreen = true;
  if (!folds && els.inspector.classList.contains("minimized")) {
    // On Places the tap brings the list of places up from its peek.
    if (typeof placesMapHoldsSheet === "function" && placesMapHoldsSheet()) placesMapSetSheet({ minimized: false, height: null });
    else springInspectorBack();
    selectOverview(false);
    leaveWalkLinkAddress();
    // One camera move, aimed at the settled footprint from the start: it runs with the sheet's own
    // expansion rather than after it.
    refitNearbyRingView();
    return;
  }
  // A sheet that is about to fold does not shake.
  if (!folds) shakeInspectorSheet();
  resetRailVisit();
  exitClusterExpansion({ forgetInHistory: true });
  state.clusterZoomed = false;
  railPatchPending = true;
  selectOverview(false);
  // selectOverview returns early when the list is unchanged, so the flag is cleared here regardless.
  railPatchPending = false;
  leaveWalkLinkAddress();
  if (folds) settleNearbySheet({ folds });
  else refitNearbyRingView();
}

// The end of a move to Nearby: the sheet goes to its default height, open or (the Explore tab on a phone) folded, and
// the camera moves once, aimed from the start at where the sheet will settle rather than refitted when it gets there.
function settleNearbySheet({ folds }) {
  if (folds) {
    restoreInspectorDefaultHeight();
    foldPanel();
  } else springInspectorBack();
  refitNearbyRingView({ open: !folds });
}

// Leaves whatever is selected for the Nearby view: captures the camera pivot before the basis
// flips (startCameraOriginTransition, js/app.js), abandons the selection handoff immediately so
// its stale camera-settle callback (zoomToSelection's pending timer) cannot start a second move
// or keep suppressing the pins until the old move ends, clears the selection and any manual
// camera override. Shared by goToInitialView and the history restore of an expanded group
// (restoreNearbyAnchorFromHistory) so the two can never disagree about what "leaving a
// selection" resets.
// Clears a real selection for a Nearby move and returns the point the camera origin was drawn at, for the
// caller's one Nearby origin slide to start from (null when nothing was selected: the plain clear only, no
// free-pan end, no manual-override clear, no in-flight slide dropped, and the caller slides from the render
// origin as it always did). The camera-origin capture that clearSelectionForNearby makes is handed over to
// that Nearby slide rather than left running beside it: two nested eases of the same move would bend its curve,
// and only the Nearby slide carries the zoom ease (fromScale) and the pin fade pause.
function clearSelectionForNearbyIfSelected() {
  if (!state.selected) {
    clearSelectionClusterRecord();
    return null;
  }
  // The 3D pivot is read with the origin, before the clear drops any in-flight Nearby slide.
  const pivot = tiltRampedAnchor(false);
  clearSelectionForNearby();
  const captured = state.cameraOriginTransition;
  state.cameraOriginTransition = null;
  const origin = captured ? { x: captured.fromX, y: captured.fromY } : (nearbyRenderOriginPoint() || null);
  return origin ? { ...origin, pivot } : null;
}

function clearSelectionForNearby() {
  // Before state.selected changes below -- see startCameraOriginTransition (js/app.js).
  startCameraOriginTransition();
  state.selectionMapTransitionToken = null;
  state.selectionTransition.mapHeld = false;
  state.selectionTransition.startedAt = null;
  state.selectionTransition.outgoingIconLookup = null;
  state.selectionTransition.viewportPending = false;
  state.selected = null;
  state.selectionCluster = null;
  clearManualCameraOverride();
}

// `render: false` leaves drawing the list to the caller (chooseTown draws the town itself, so the place it leaves slides out once).
function goToInitialView(updateHash = true, { enterAnimated = true, closeCard = false, render = true, folds = false } = {}) {
  // Leaving a /find/<slug>/ detail view is explicit Nearby navigation. Clear the launch-only
  // protection before selectOverview() runs so the old landing panel cannot survive one tap.
  findLandingSelectionPending = false;
  _bootFailureShown = false;
  endFreePan({ fade: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
  // A tap on Nearby (or the back arrow, or a browse tap) while boot is still running ends the launch
  // screen for good: boot's own re-selects of it must not undo this.
  if (routerBooting && routeApplyDepth === 0) readerLeftLaunchScreen = true;
  // If compass hasn't fired in >5 s, clear the heading so the map goes north-up
  // rather than showing a frozen direction when the user returns to the overview.
  // New orientation events will re-enable heading-up naturally.
  if (Number.isFinite(state.compassHeading)) {
    const compassAge = state.compassLastEventAt == null
      ? Infinity
      : (performance.now() - state.compassLastEventAt);
    if (compassAge > 5000) {
      dropCompassHeading();
      if (typeof resetCompassCalibration === "function") resetCompassCalibration();
    }
  }

  clearSelectionForNearby();
  state.clusterZoomed = false;
  exitClusterExpansion();
  state.filterScreenOpen = false;
  state.searchScreenOpen = false;
  // Returning to Nearby through the main navigation or an ordinary route should read the rail
  // level from the destination path again. A rail tap itself never calls this function, so its
  // group/subcategory level remains stable while the query string is rewritten.
  resetRailVisit({ closeCard });
  // A /nearby/<slug> page's single category is that page's own lens, not a preference the reader
  // chose -- the Nearby nav button is "take me to the real Nearby", so it puts their actual
  // filters back rather than carrying that category over (see setOverviewFilters' persist:false
  // comment, js/app.js). Except when this goToInitialView() call is itself how the reader is
  // *arriving* at a different /nearby/<slug> page (a SPA link click or a popstate, routed through
  // applyRouteFromUrl -> applyRoute, both of which hold routeApplyDepth open across this call --
  // see their own comments) and the URL already names that page's own category: that arrival's
  // route value is also "", same as the plain Nearby screen's, so without this check the filters
  // applyShowFilterFromQuery() just set moments ago in the very same pass would be restored right
  // back over them before the reader ever saw the new page's own category. A direct call (the
  // Nearby nav button, the Report form's Cancel, the inspector back arrow with no history to
  // retrace) never runs inside that depth, so this never suppresses a genuine "leave" there.
  const arrivingAtLandingPage = routeApplyDepth > 0 && nearbyAddressNamesLens();
  // Likewise Back from a walk (or a place) onto the town sheet's own address (or the all-walks page): the Walks chip is that view's default, not a leftover.
  const arrivingAtTownSheet = routeApplyDepth > 0 && ((Boolean(state.townSlug) && Boolean(townWalksRoute(window.location.pathname))) || (state.walksPage && window.location.pathname === WALKS_PAGE_PATH));
  // The Nearby button leaves the /walks page: the panel is Nearby again (a retraced entry on /walks keeps it).
  if (state.walksPage && !arrivingAtTownSheet) state.walksPage = false;
  // The filters go back quietly (render:false): this function renders the list once itself just below and refits the camera once
  // after it, so rendering inside setOverviewFilters as well built the list twice and started a second camera fit.
  let restoredFilters = false;
  if (state.overviewFiltersEphemeral && !arrivingAtLandingPage && !arrivingAtTownSheet) {
    setOverviewFilters(loadStoredOverviewFilters(), { persist: false, view: false, render: false, pinTransition: false });
    restoredFilters = true;
  }
  // The Nearby button always shows the real list. A landing's server-rendered list is kept only
  // while the reader is still on that landing (selectOverview's own check), so clear it here.
  _serverRenderedNearbyList = false;
  if (render) {
    selectOverview(enterAnimated);
    if (restoredFilters && typeof announceNearbyResultStatus === "function") announceNearbyResultStatus();
  }
  // The address is about to be rewritten to plain /nearby, which names no card. Pin the card this render derived from the
  // landing's path now, or any later render of the list (a late data refresh) would derive from /nearby and close it.
  if (render && !closeCard && nearbyRailGroup()) pinRailGroup();
  settleNearbySheet({ folds });
  updateCompassOverlay();
  // syncHashFromSelection(), not a bare "": state.selected is cleared above but state.nearbyAnchor
  // is deliberately left alone (the Nearby nav button re-centres the current browse anchor rather
  // than resetting it -- see selectOverview's own comment on showing its back arrow), so the URL
  // this writes must still be able to come out "near=<lat>,<lon>" rather than wrongly forcing it
  // to the real-location "" every time.
  if (updateHash) syncHashFromSelection();
  requestDraw();
}

// A default High Beach location is useful for rendering nearby results, but is not a real GPS
// fix: the location gate must still ask for permission in that case.
function hasRealLocation() {
  return Boolean(state.userLocation) && !state.userLocation.isDefault;
}

function syncInspectorToolsVisibility() {
  if (!els.inspectorTools || els.inspectorTools.hidden) return;
  const hasContent = els.installButton
    && !els.installButton.hidden
    && (typeof getComputedStyle !== "function" || getComputedStyle(els.installButton).display !== "none");
  els.inspectorTools.classList.toggle("tools-empty", !hasContent);
}

function hideWithFade(el, onDone) {
  if (!el || el.hidden) { if (onDone) onDone(); return; }
  if (el.classList.contains("fading-out")) return;
  el.classList.add("fading-out");
  let done = false;
  const finish = () => {
    // Showing the element again removes the class, which calls off this pending hide.
    if (done || !el.classList.contains("fading-out")) return;
    done = true;
    el.hidden = true;
    el.classList.remove("fading-out");
    if (onDone) onDone();
  };
  el.addEventListener("transitionend", finish, { once: true });
  setTimeout(finish, 420);
}

// Focus trap + Escape-to-close for the app's modal overlays (WCAG 2.1.2 No Keyboard Trap,
// 2.4.3 Focus Order, 2.4.7 Focus Visible). Moves focus into the container, cycles Tab/Shift+Tab
// between its focusable elements instead of letting focus escape to the map behind it, and
// restores focus to whatever triggered the modal once `deactivate()` runs. `onEscape` is called
// on Escape but is not required — a modal with no dismiss action simply ignores it.
function activateModalFocus(container, { onEscape } = {}) {
  if (!container) return () => {};
  const previouslyFocused = document.activeElement;
  const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focusable = () => Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter((el) => el.offsetParent !== null);

  const first = focusable()[0];
  if (first) first.focus();

  function onKeydown(e) {
    if (e.key === "Escape") {
      if (onEscape) { e.preventDefault(); onEscape(); }
      return;
    }
    if (e.key !== "Tab") return;
    const items = focusable();
    if (!items.length) return;
    const firstEl = items[0];
    const lastEl = items[items.length - 1];
    if (e.shiftKey && document.activeElement === firstEl) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && document.activeElement === lastEl) {
      e.preventDefault();
      firstEl.focus();
    }
  }
  container.addEventListener("keydown", onKeydown);

  return function deactivateModalFocus() {
    container.removeEventListener("keydown", onKeydown);
    if (previouslyFocused && typeof previouslyFocused.focus === "function" && document.contains(previouslyFocused)) {
      previouslyFocused.focus();
    }
  };
}
if (typeof globalThis !== "undefined") globalThis.activateModalFocus = activateModalFocus;

// The inspector is rewritten wholesale on every screen change and keystroke, so it is not a live
// region itself. This visually hidden status carries a short message instead (the new screen's
// heading, a result count), debounced so a burst of changes is announced once.
let _inspectorStatusTimer = null;
function announceInspectorStatus(text, delay = 250, skip = null) {
  const el = document.getElementById("inspectorStatus");
  if (!el) return;
  clearTimeout(_inspectorStatusTimer);
  // Unchanged text is not rewritten: a re-render that keeps the same title would be read out again.
  _inspectorStatusTimer = setTimeout(() => { if (!(skip && skip()) && el.textContent !== (text || "")) el.textContent = text || ""; }, delay);
}

// After a filter change: say how many Nearby results the new filters give, or the empty-state text. Read from the
// rendered list once it has settled (a skeleton hold can defer it), and only on a filter change, so GPS refreshes
// of an unchanged list stay silent (announceInspectorStatus also drops text identical to the last message).
let _nearbyResultStatusTimer = null;
function announceNearbyResultStatus(delay = 700) {
  clearTimeout(_nearbyResultStatusTimer);
  _nearbyResultStatusTimer = setTimeout(() => {
    const body = document.getElementById("inspectorBody");
    if (!body) return;
    const empty = body.querySelector(".nearby-category-results p.empty, :scope > p.empty");
    const heading = body.querySelector("#nearbyResultsHeading");
    const section = body.querySelector(".nearby-category-results[aria-label]");
    const label = heading ? heading.textContent.trim() : section ? section.getAttribute("aria-label") : "Nearby";
    if (empty) { announceInspectorStatus(`${label}: ${empty.textContent.trim()}`, 0); return; }
    const count = body.querySelectorAll(".nearest-list .nearest-item").length;
    if (!count) return;
    announceInspectorStatus(`${label}: ${count} ${count === 1 ? "result" : "results"}`, 0);
  }, delay);
}
if (typeof globalThis !== "undefined") globalThis.announceNearbyResultStatus = announceNearbyResultStatus;

// A load error replaces the whole inspector body with a single message; read it out once.
function watchInspectorBodyForError() {
  const body = document.getElementById("inspectorBody");
  if (!body || typeof MutationObserver === "undefined") return;
  new MutationObserver(() => {
    const only = body.children.length === 1 ? body.firstElementChild : null;
    if (only && only.matches("p.empty") && /could not|couldn't/i.test(only.textContent)) {
      announceInspectorStatus(only.textContent.trim(), 250);
    }
  }).observe(body, { childList: true });
}

function watchInspectorHeadingForStatus() {
  const title = document.getElementById("inspectorTitle");
  if (!title || typeof MutationObserver === "undefined") return;
  // A re-render writes the same heading again (the one in app.html included); that must not talk over a loading line.
  let spoken = title.textContent.trim();
  new MutationObserver(() => {
    const next = title.textContent.trim();
    announceInspectorStatus(next, 250, () => {
      // Under the panel for a bus or a stop (js/transit.js) the screen is out of sight, and the status is the panel's.
      if (window.Transit?.isOpen()) return true;
      if (next === spoken && loadingStatusShowing()) return true;
      spoken = next;
      return false;
    });
  }).observe(title, { childList: true, characterData: true, subtree: true });
  watchInspectorBodyForError();
}
