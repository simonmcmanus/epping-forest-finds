// Locked-phone tree and plaque alerts, iPhone app only (spec/spec-native.md "Tree alerts"). This file decides
// when a session runs and which trees and plaques it watches; native/ios/App/App/ForestAlertsPlugin.swift follows the phone in
// the background and posts the alerts. Everything here is inert unless Native.treeAlerts exists.
// Loaded after settings.js, before app.js.

const TREE_ALERTS_KEY = "ff-tree-alerts-v1";
const TREE_ALERTS_SESSION_SECONDS = 3 * 60 * 60;
const TREE_ALERTS_START_METRES = 2000;
// Dense forest holds thousands of trees within a few hundred metres, so the watched set is thinned to a few
// per grid cell: enough to meet one along any path, and it reaches as far as a locked walk goes.
const TREE_ALERTS_MAX_TARGETS = 3000;
const TREE_ALERTS_CELL_METRES = 75;
const TREE_ALERTS_PER_CELL = 2;
const TREE_ALERTS_GRID_LATITUDE = 51.66; // the forest's own, for the width of a cell
const TREE_ALERTS_WALK_MINUTES = 5;
const TREE_ALERTS_WALK_MIN_METRES = 60;
const TREE_ALERTS_BESIDE_METRES = 15;
const TREE_ALERTS_RESYNC_METRES = 250;
const TREE_ALERTS_FIX_MAX_AGE_MS = 2 * 60 * 1000;

let treeAlertsStatus = null; // the plugin's last answer about permissions
let treeAlertsRunning = false;
let treeAlertsRenewing = false; // locking the phone now would restart the session's hours
let treeAlertsGoodAt = 0; // when the last good fix on screen arrived
let treeAlertsStaleTimer = 0;
let treeAlertsDirty = true; // targets or deadline need sending again
let treeAlertsSentFrom = null; // where the last targets were measured from
let treeAlertsSentFilters = "";
let treeAlertsChain = Promise.resolve();
let treeAlertsPendingTarget = ""; // a tapped tree or plaque still waiting for its data

// A place's key ("id:…", "ll:…") carries a colon; a tree's never does.
const TREE_ALERTS_PLACE_KEY = /^(id|ll):/;

// A tree as the cards and widget name it, for its alerts: "Beech, tag 9931".
function treeAlertName(tree, tag) {
  return `${(tree.commonName || "Veteran tree").replace(/^Common /, "")}, tag ${tag}`;
}

// The trees a session watches: a usable tag, not already reported by this device, within reach, nearest first,
// and no more than a couple from any one patch of ground. The grid is fixed to the map, not to the walker.
function treeAlertTargets(trees, { origin, reported = {}, distance, tagOf, targetOf, keyOf, storyOf = () => "", limit = TREE_ALERTS_MAX_TARGETS }) {
  const found = [];
  for (const tree of trees) {
    const tag = tagOf(tree);
    const target = targetOf(tree);
    const id = keyOf(tree);
    if (!tag || /^no\s*tag/i.test(tag) || !id || !target || reported[target]) continue;
    const metres = distance(origin.latitude, origin.longitude, tree.latitude, tree.longitude);
    if (metres <= TREE_ALERTS_START_METRES) found.push({ id, tag, name: treeAlertName(tree, tag), lat: tree.latitude, lon: tree.longitude, metres, tree });
  }
  found.sort((a, b) => a.metres - b.metres);
  return thinByGridCell(found, { limit, position: ({ lat, lon }) => ({ latitude: lat, longitude: lon }) })
    .map(({ tree, ...target }) => ({ ...target, story: storyOf(tree) }));
}

// At most a couple of trees from any one patch of ground, keeping the given order (nearest first), up to `limit`.
// `keep` marks one that is never left out. Also used for the lock screen's nearby list (js/nearby-lockscreen.js).
function thinByGridCell(items, { limit, position, keep = () => false }) {
  const latCell = TREE_ALERTS_CELL_METRES / 111320;
  const lonCell = latCell / Math.cos((TREE_ALERTS_GRID_LATITUDE * Math.PI) / 180);
  const taken = new Map();
  const picked = [];
  let held = items.filter(keep).length;
  for (const item of items) {
    const kept = keep(item);
    if (picked.length + (kept ? 0 : held) >= limit && !kept) continue;
    const { latitude, longitude } = position(item);
    const cell = `${Math.floor(latitude / latCell)},${Math.floor(longitude / lonCell)}`;
    const count = taken.get(cell) || 0;
    if (count >= TREE_ALERTS_PER_CELL && !kept) continue;
    taken.set(cell, count + 1);
    picked.push(item);
    if (kept) held -= 1;
  }
  return picked;
}

// The plaques a session watches: within reach and with something to tell, nearest first. Unlike trees they
// are few, so none is thinned out.
function treeAlertPlaqueTargets(plaques, { origin, distance, keyOf, titleOf, storyOf, limit = TREE_ALERTS_MAX_TARGETS }) {
  const found = [];
  for (const place of plaques) {
    const metres = distance(origin.latitude, origin.longitude, place.latitude, place.longitude);
    if (!(metres <= TREE_ALERTS_START_METRES)) continue;
    const story = storyOf(place);
    if (story) found.push({ id: keyOf(place), kind: "plaque", title: titleOf(place), story, lat: place.latitude, lon: place.longitude, metres });
  }
  return found.sort((a, b) => a.metres - b.metres).slice(0, limit);
}

// One session's targets, nearest first. Plaques take their places in the cap first, so thousands of trees
// cannot crowd them out. `trees` is empty when the filters show none.
function treeAlertSessionTargets(trees, plaques, treeOptions, plaqueOptions) {
  const plaqueTargets = treeAlertPlaqueTargets(plaques, plaqueOptions);
  const treeTargets = treeAlertTargets(trees, { ...treeOptions, limit: TREE_ALERTS_MAX_TARGETS - plaqueTargets.length });
  return [...plaqueTargets, ...treeTargets].sort((a, b) => a.metres - b.metres);
}

// What stops alerts working, from the plugin's status: "notifications", "location" or "". A permission not
// yet asked for is not a problem.
function treeAlertsProblem(status) {
  if (!status) return "";
  if (status.notifications === "denied") return "notifications";
  if (status.location === "denied" || (status.location === "granted" && status.precise === false)) return "location";
  return "";
}

// A permission iOS has not been asked for yet: nothing is wrong, but no alert can happen until a tap asks.
function treeAlertsNeedsAsk(status) {
  return status?.notifications === "prompt" || status?.location === "prompt";
}

// The filters the session follows: a temporary view (/walks, a category page) is not the person's choice.
function treeAlertsFilters() {
  return state.overviewFiltersEphemeral ? loadStoredOverviewFilters() : pointFilterKeysForNearestFallback();
}

// The plaques those filters show on the map.
function treeAlertsPlaques(filters) {
  return state.landmarks.filter((place) => isPlaqueCategory(place) && filters.some((key) => matchesPlaceFilter(place, key)));
}

function treeAlertsTreeStory(tree) {
  const named = (tree.namedTreeMatches || [])
    .map((match) => state.namedTreeStoriesByName.get(normalizeStoryName(match.historicalNamedTreeEnrichmentName || match.name || "")))
    .find((story) => story?.historicalSignificance?.length);
  return treeArrivalStory(tree, named);
}

function treeAlertsSupported() {
  return Boolean(typeof Native !== "undefined" && Native.treeAlerts && communityEnabled());
}

function treeAlertsOptedIn() {
  try { return localStorage.getItem(TREE_ALERTS_KEY) === "1"; } catch { return false; }
}

function treeAlertsSetOptedIn(on) {
  if (treeAlertsOptedIn() !== Boolean(on) && typeof trackFeature === "function") trackFeature("tree-alerts", on ? "on" : "off");
  try {
    if (on) localStorage.setItem(TREE_ALERTS_KEY, "1");
    else localStorage.removeItem(TREE_ALERTS_KEY);
  } catch {}
}

function treeAlertsWanted() {
  return treeAlertsSupported() && communityNudgesOn() && treeAlertsOptedIn();
}

// --- Settings: the one "Tree check reminders" switch (js/settings.js) ---

function treeAlertsCoinHtml() {
  return pointsCurrencyIconHtml("inline-icon", 16);
}

function treeAlertsWalkHtml() {
  return appIconHtml("walking-large", "app-icon walk-icon inline-icon");
}

// Plaques are only promised while the filters show them. The chip itself answers before any place has loaded.
function treeAlertsPlaqueSentence() {
  const filters = treeAlertsFilters();
  const shown = filters.includes("plaques") || filters.includes("blue_plaques") || treeAlertsPlaques(filters).length > 0;
  return shown ? " It also tells you about plaques you pass." : "";
}

function treeCheckDescriptionHtml() {
  if (!treeAlertsSupported()) return "A gentle nudge to check trees you’re standing next to.";
  const live = treeAlertsWanted() && !treeAlertsProblem(treeAlertsStatus) && !treeAlertsNeedsAsk(treeAlertsStatus);
  return `A nudge to verify trees near you, and earn a coin ${treeAlertsCoinHtml()}.${live
    ? ` Alerts your locked phone when one is a ${TREE_ALERTS_WALK_MINUTES} min walk ${treeAlertsWalkHtml()} away, and again beside it.${treeAlertsPlaqueSentence()}` : ""}`;
}

const TREE_ALERTS_PROBLEM_TEXT = {
  notifications: "Notifications are off for Epping Forest Finds. Turn them on in iPhone Settings.",
  location: "Alerts need Precise Location. Turn it on in iPhone Settings.",
};

const TREE_ALERTS_OFF_BUTTON = `<button class="button button-ghost button-small settings-btn" type="button" data-tree-alerts="off">Turn off locked-phone alerts</button>`;

function treeAlertsRowHtml() {
  if (!treeAlertsSupported() || !communityNudgesOn()) return "";
  const problem = treeAlertsOptedIn() ? treeAlertsProblem(treeAlertsStatus) : "";
  if (problem) {
    return `<p class="report-note" role="status">${TREE_ALERTS_PROBLEM_TEXT[problem]}</p>
      <button class="button button-ghost button-small settings-btn" type="button" data-tree-alerts="settings">Open iPhone Settings</button>
      ${TREE_ALERTS_OFF_BUTTON}`;
  }
  if (treeAlertsOptedIn() && !treeAlertsNeedsAsk(treeAlertsStatus)) return TREE_ALERTS_OFF_BUTTON;
  return `<button class="button button-ghost button-small settings-btn" type="button" data-tree-alerts="ask">Also alert me when my phone is locked</button>`;
}

// Redraws the Reminders section of an open Settings screen. Unchanged markup is left alone, so focus stays.
function treeAlertsRenderSettings() {
  const row = document.getElementById("treeAlertsRow");
  if (!row) return;
  const description = row.parentElement.querySelector(".community-nudge-setting .settings-description");
  const set = (element, html) => {
    if (!element || element.dataset.html === html) return;
    element.dataset.html = html;
    element.innerHTML = html;
  };
  set(description, treeCheckDescriptionHtml());
  set(row, treeAlertsRowHtml());
}

// Asks the phone what is allowed (Settings opening, and coming back to the app from iPhone Settings).
async function treeAlertsReadStatus() {
  if (typeof Native === "undefined" || !Native.treeAlerts) return;
  treeAlertsStatus = await Native.treeAlerts.status();
  treeAlertsRenderSettings();
}

// The app's own ask, before iOS shows its notification dialog.
function treeAlertsShowAsk() {
  showLocationInviteBanner("", {
    ask: "tree-alerts",
    title: "Tree check reminders",
    messageHtml: `For up to 3 hours after you open the app in the forest, your iPhone follows where you are, even when locked, to spot trees a ${TREE_ALERTS_WALK_MINUTES} min walk ${treeAlertsWalkHtml()} away. Verify the tree to earn a coin ${treeAlertsCoinHtml()}.${treeAlertsPlaqueSentence()} This uses more battery. It stays on your iPhone.`,
    acceptLabel: "Turn on alerts",
    recordsChoice: false,
    onAccept: async () => {
      if (!treeAlertsSupported() || !communityNudgesOn()) return;
      treeAlertsSetOptedIn(true);
      treeAlertsStatus = await Native.treeAlerts.requestPermission();
      treeAlertsRenderSettings();
      // The location invite's own request, so iOS's location dialog follows this tap too.
      if (treeAlertsStatus.notifications === "granted" && treeAlertsStatus.location === "prompt") {
        rememberLocationChoice("granted");
        locateUser({ initial: false, preserveSelection: true });
      }
      treeAlertsRefresh();
    },
  });
}

function treeAlertsCloseAsk() {
  const banner = document.getElementById("locationInviteBanner");
  if (!banner || banner.hidden || banner.dataset.ask !== "tree-alerts") return;
  if (locationInviteTeardown) locationInviteTeardown();
  hideNoticeCard(banner);
}

// Locked-phone alerts off: the background session stops and the opt-in is forgotten.
function treeAlertsOptOut() {
  treeAlertsSetOptedIn(false);
  treeAlertsCloseAsk();
  treeAlertsStop();
  // Again once any update already on its way has landed, so that it cannot leave a session running.
  treeAlertsSync();
}

// The row's own control: the reminder switch stays on. Focus moves to the button that turns them back on.
function treeAlertsTurnOff() {
  treeAlertsOptOut();
  treeAlertsRenderSettings();
  document.querySelector('#treeAlertsRow [data-tree-alerts="ask"]')?.focus({ preventScroll: true });
}

// The switch itself: off stops everything.
function treeAlertsSwitchChanged(on) {
  if (typeof Native === "undefined" || !Native.treeAlerts) return;
  if (!on) treeAlertsOptOut();
  treeAlertsRenderSettings();
}

// --- The session ---

function treeAlertsStop() {
  treeAlertsRunning = false;
  treeAlertsRenewing = false;
  treeAlertsDirty = true;
  return Native.treeAlerts.stop();
}

// A fix real, precise and recent enough to measure targets from, or null.
function treeAlertsFix() {
  if (!communityCurrentFix().ok) return null;
  const fix = state.rawUserLocation || state.userLocation;
  return fix && Date.now() - fix.receivedAt <= TREE_ALERTS_FIX_MAX_AGE_MS ? fix : null;
}

// Remembers a good fix, and looks again once it is too old to count if no other has arrived.
function treeAlertsNoteGoodFix(fix) {
  treeAlertsGoodAt = fix.receivedAt;
  clearTimeout(treeAlertsStaleTimer);
  treeAlertsStaleTimer = setTimeout(treeAlertsOnFix, fix.receivedAt + TREE_ALERTS_FIX_MAX_AGE_MS + 1000 - Date.now());
}

async function treeAlertsSyncNow() {
  if (!treeAlertsWanted()) {
    if (treeAlertsRunning) await treeAlertsStop();
    treeAlertsRenderSettings();
    return;
  }
  // A session can only be started, or moved on, while the app is on screen.
  if (document.visibilityState === "hidden") return;
  treeAlertsStatus = await Native.treeAlerts.status();
  treeAlertsRenderSettings();
  if (!treeAlertsWanted() || document.visibilityState === "hidden") return;
  if (treeAlertsProblem(treeAlertsStatus) || treeAlertsStatus.notifications !== "granted") {
    if (treeAlertsRunning) await treeAlertsStop();
    // Only the switch, or a trip to iPhone Settings and back, changes this: no retry on every fix.
    treeAlertsDirty = false;
    treeAlertsSentFrom = null;
    return;
  }
  if (treeAlertsStatus.location === "prompt") {
    if (treeAlertsRunning) await treeAlertsStop();
    treeAlertsDirty = true; // a fix may mean it has been allowed since
    treeAlertsSentFrom = null;
    return;
  }
  const filters = treeAlertsFilters();
  const wantsTrees = filters.includes("trees");
  const plaques = treeAlertsPlaques(filters);
  if (!wantsTrees && !plaques.length) {
    // Ends the session whatever the fix is like, and one left from before the app was last closed.
    await treeAlertsStop();
    treeAlertsDirty = false;
    treeAlertsSentFilters = filters.join();
    return;
  }
  // With a poor or old fix a running session is only trimmed or stopped, measured from where it last was and
  // keeping its deadline: the phone may be home again, so nothing starts or runs longer.
  const fix = treeAlertsFix();
  if (fix) treeAlertsNoteGoodFix(fix);
  const origin = fix || (treeAlertsRunning ? treeAlertsSentFrom : null);
  if (!origin || (wantsTrees && !state.trees.length)) return; // still dirty: the next fix tries again
  const targets = treeAlertSessionTargets(wantsTrees ? state.trees : [], plaques, {
    origin,
    reported: communityReadLocal(),
    distance: distanceMetres,
    tagOf: treeTagLabel,
    targetOf: communityTreeTarget,
    keyOf: treeHashKey,
    storyOf: treeAlertsTreeStory,
  }, {
    origin,
    distance: distanceMetres,
    keyOf: placeHashKey,
    titleOf: placeDetailTitle,
    storyOf: plaqueArrivalStory,
  });
  treeAlertsDirty = !fix; // the next good fix renews the session
  treeAlertsSentFrom = { latitude: origin.latitude, longitude: origin.longitude };
  treeAlertsSentFilters = filters.join();
  if (!targets.length) {
    // Also ends a session left from before the app was last closed.
    await treeAlertsStop();
    treeAlertsDirty = !fix;
    return;
  }
  treeAlertsRunning = await Native.treeAlerts.start({
    targets: targets.map(({ metres, ...target }) => target),
    sessionSeconds: TREE_ALERTS_SESSION_SECONDS,
    keepDeadline: !fix,
    goodFixSecondsAgo: Math.max(0, (Date.now() - treeAlertsGoodAt) / 1000),
    walkMetresPerMinute: walkingDistanceToMetres(1),
    walkMinutes: TREE_ALERTS_WALK_MINUTES,
    walkMinMetres: TREE_ALERTS_WALK_MIN_METRES,
    besideMetres: TREE_ALERTS_BESIDE_METRES,
  });
  treeAlertsRenewing = treeAlertsRunning && Boolean(fix);
}

function treeAlertsSync() {
  if (typeof Native === "undefined" || !Native.treeAlerts) return Promise.resolve();
  treeAlertsChain = treeAlertsChain.then(treeAlertsSyncNow).catch((error) => console.error(error));
  return treeAlertsChain;
}

// Something a session depends on has changed (foreground, filters, a report, the trees arriving).
function treeAlertsRefresh() {
  if (typeof Native === "undefined" || !Native.treeAlerts) return;
  treeAlertsDirty = true;
  setTimeout(treeAlertsSync, 0);
}

// Called with every fresh fix, and when the last good one grows old.
function treeAlertsOnFix() {
  if (typeof Native === "undefined" || !Native.treeAlerts || !treeAlertsWanted()) return;
  const fix = treeAlertsFix();
  if (!fix) {
    // Tell the phone once, so that locking it now adds no time to the session.
    if (treeAlertsRunning && treeAlertsRenewing) {
      treeAlertsRenewing = false;
      treeAlertsSync();
    }
    return;
  }
  treeAlertsNoteGoodFix(fix);
  const from = treeAlertsSentFrom;
  const moved = from && distanceMetres(from.latitude, from.longitude, fix.latitude, fix.longitude) >= TREE_ALERTS_RESYNC_METRES;
  const refiltered = from && treeAlertsSentFilters !== treeAlertsFilters().join();
  if (treeAlertsDirty || moved || refiltered) treeAlertsSync();
}

// --- A tapped alert opens its tree (where the Verify button is) or its plaque ---

// `placesLoaded` is set once a whole set of places is in: a plaque still unknown then is not coming.
function treeAlertsOpenPending({ placesLoaded = false } = {}) {
  const id = treeAlertsPendingTarget;
  if (!id) return;
  const isPlace = TREE_ALERTS_PLACE_KEY.test(id);
  if (!isPlace && !state.trees.length) return;
  const found = isPlace ? findPlaceByHashKey(id) : findTreeByHashKey(id);
  if (isPlace && !found && !placesLoaded) return;
  if (found && treeAlertsClearOverlays()) return;
  treeAlertsPendingTarget = "";
  if (!found) return;
  // An alert that launched the app lands on bare Nearby first: the first-load entrance must not play over the page.
  if (typeof entranceFinish === "function") entranceFinish();
  applyRoute(routeParam(isPlace ? "place" : "tree", id), false);
  syncHashFromSelection();
}

// Closes what would sit on top of the opened page, each the way its own Close does. True while the badge
// look is still closing: it steps its history entry back, so the page opens once that has landed.
function treeAlertsClearOverlays() {
  cancelNearbyMissingForm(document.querySelector(".nearby-missing-overlay > .nearby-missing"), { returnFocus: false });
  closeWalkShare();
  const badgeClose = document.querySelector(".badge-look-overlay .badge-look-close");
  if (!badgeClose) return false;
  window.addEventListener("popstate", treeAlertsOpenPending, { once: true });
  badgeClose.click();
  return Boolean(document.querySelector(".badge-look-overlay"));
}

function treeAlertsOpenTarget(id) {
  treeAlertsPendingTarget = String(id || "");
  treeAlertsOpenPending();
}

function treeAlertsTreesLoaded() {
  treeAlertsOpenPending();
  treeAlertsRefresh();
}

function treeAlertsPlacesLoaded() {
  treeAlertsOpenPending({ placesLoaded: true });
  treeAlertsRefresh();
}

function treeAlertsResume() {
  treeAlertsRefresh();
  // Coming back from iPhone Settings: the row says what is true now.
  treeAlertsReadStatus();
}

function treeAlertsBoot() {
  if (typeof Native === "undefined" || !Native.treeAlerts) return;
  Native.treeAlerts.onOpenTree(treeAlertsOpenTarget);
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-tree-alerts]");
    if (!button) return;
    if (button.dataset.treeAlerts === "ask") treeAlertsShowAsk();
    else if (button.dataset.treeAlerts === "off") treeAlertsTurnOff();
    else Native.treeAlerts.openSettings();
  });
  treeAlertsRefresh();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { treeAlertTargets, treeAlertPlaqueTargets, treeAlertSessionTargets, treeAlertsProblem };
}
