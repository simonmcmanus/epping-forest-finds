// What is near you on the lock screen of the iPhone or Android app, when not on a walk (spec/spec-native.md "Nearby on the
// lock screen"): the sheet that asks, the switch in Settings and the trees, places and walks the native side chooses from
// while the phone is locked. Everything here does nothing unless Native.walkActivity exists and the phone supports the card,
// so the website is unchanged. Loaded after walk-lockscreen.js; wired by app.js (wireNearbyLockScreen).
//
// nearbyLockStart() and nearbyLockStop() are the only places the card is started and stopped.
// A picked place (spec-native.md "A picked place on the lock screen") takes the card over while it is selected
// (destinationLockSync), and the same list is handed over without a card while a walk is followed.

const NEARBY_LOCK_KEY = "ff-nearby-lockscreen-v1";
// The native side ends the card after this long too (ForestNearbyController.swift).
const NEARBY_LOCK_MAX_MS = 3 * 60 * 60 * 1000;
const NEARBY_LOCK_SHEET_ID = "nearbyLockSheet";
// How much the native side is handed: enough to walk a few kilometres with the app locked.
const NEARBY_LOCK_TREES = 300;
// Dense forest holds more than that within a few hundred metres, so there the closest are all kept (the one being stood
// at must be among them) and the rest are thinned as the tree alerts' targets are (js/tree-alerts.js): the list then
// still reaches as far as a locked walk goes.
const NEARBY_LOCK_NEAREST_TREES = 100;
const NEARBY_LOCK_PLACES_PER_FILTER = 15;
const NEARBY_LOCK_WALKS = 10;
const NEARBY_LOCK_STATION_FILTERS = new Set(["underground", "national_rail"]);
const NEARBY_LOCK_REACH_METRES = 5000;
const NEARBY_LOCK_REFRESH_MS = 5000;
// The card's "No … within 30 min": each filter's noun (js/categories.js) unless that reads badly in the line. Named while
// they are few and the line is short, else "Nothing in your filters".
const NEARBY_LOCK_NOUNS = { pubs: "pubs", ponds_streams: "ponds or streams" };
const NEARBY_LOCK_EMPTY_NAMES = 3;
const NEARBY_LOCK_EMPTY_CHARACTERS = 44;
const NEARBY_LOCK_EMPTY_ICONS = 4;

let nearbyLockSupported = false;
let nearbyLockProblem = ""; // why the last "turn on" did not take
let nearbyLockSentKey = "";
let nearbyLockTimer = 0;
let nearbyLockQueue = Promise.resolve();
let nearbyLockTakeQueue = Promise.resolve();
// Card checks that got no answer ("<device id>|<tree target>" -> record), so a repeat in the app is not a second report.
const nearbyLockUnanswered = new Map();
// The native side forgets one after this long too (ForestVerify.swift).
const NEARBY_LOCK_UNANSWERED_MS = 24 * 60 * 60 * 1000;
const DESTINATION_LOCK_SHEET_ID = "destinationLockSheet";
// What the phone was last told about a picked place ("" for none, null for nothing yet, so it is said again), and when that
// place was picked.
let destinationLockSent = null;
let destinationLockSince = null;
// Not before boot has drawn the screen: the selection an address names may not be back yet.
let destinationLockReady = false;

// { choice: "on" | "off" | null, since: the running session's start, or null }. No position is ever stored.
function nearbyLockStored() {
  try {
    const value = JSON.parse(localStorage.getItem(NEARBY_LOCK_KEY) || "null");
    return {
      choice: value && (value.choice === "on" || value.choice === "off") ? value.choice : null,
      since: value && Number.isFinite(value.since) ? value.since : null,
    };
  } catch {
    return { choice: null, since: null };
  }
}

function nearbyLockStore(changes) {
  try { localStorage.setItem(NEARBY_LOCK_KEY, JSON.stringify({ ...nearbyLockStored(), ...changes })); } catch {}
}

function nearbyLockAvailable() {
  return nearbyLockSupported && Boolean(walkLockPlugin());
}

function nearbyLockOn() {
  const { since } = nearbyLockStored();
  return since !== null && Date.now() - since < NEARBY_LOCK_MAX_MS;
}

function nearbyLockWalkFollowed() {
  const { following } = walkLockStored();
  return Boolean(following && Date.now() - following.since < WALK_LOCK_MAX_MS);
}

// Plain forest Nearby: not a town, a category page, the Places or Walks lists, and not the list standing in while a link's
// own screen (a walk, a tree, a place) waits for its data.
function nearbyLockScreenShowing() {
  return isOverviewScreenActive() && !state.townChoosing && !state.walksPage && !state.overviewFiltersEphemeral && overviewScreenKey() === "nearby"
    && !nearbyLockLinkStillToOpen();
}

// The address still names another screen: nothing is selected yet, so the one it names has not opened.
function nearbyLockLinkStillToOpen() {
  if (walkIdFromPath(window.location.pathname) || (findLandingSlug() && findLandingSelectionPending)) return true;
  const route = routeValueFromLocation();
  return Boolean(route) && !new URLSearchParams(route).has(NEARBY_ANCHOR_PARAM);
}

// Under a lock screen problem, which is put right in the phone's Settings. Also used by the walk's row.
function lockSettingsButtonHtml(problem) {
  const label = Native.platform === "android" ? "Open Settings" : "Open iPhone Settings";
  return `<button class="button button-ghost button-small settings-btn" type="button" data-lock-settings${problem ? "" : " hidden"}>${label}</button>`;
}

const NEARBY_LOCK_ROW_ID = "settingsNearbyLockRow"; // its place in Settings (js/settings.js)
const NEARBY_LOCK_DESCRIPTION = "Also shows the way to a place you pick. Location stays on for up to 3 hours";

// A yes to walks alone lets a picked place use location, until Nearby is answered.
function nearbyLockByWalk() {
  return nearbyLockStored().choice === null && walkLockStored().choice === "on";
}

// Off while a picked place the walks answer covers is refused: nothing is on the lock screen.
function nearbyLockSwitchOn() {
  return nearbyLockOn() || (nearbyLockByWalk() && !nearbyLockProblem);
}

/** The Settings switch, once there is something to turn off or the question has been answered; "" on the website. */
function nearbyLockRowHtml() {
  if (!nearbyLockAvailable() || nearbyLockWalkFollowed() || (nearbyLockStored().choice === null && !nearbyLockByWalk())) return "";
  return `<label class="settings-switch nearby-lock-setting"><span><strong>Nearby on your lock screen</strong>` +
    `<span class="settings-description" aria-live="polite">${escapeHtml(nearbyLockDescription())}</span></span>` +
    `<input type="checkbox" id="settingsNearbyLockToggle"${nearbyLockSwitchOn() ? " checked" : ""}></label>` +
    lockSettingsButtonHtml(nearbyLockShownProblem());
}

function nearbyLockShownProblem() {
  return nearbyLockOn() ? "" : nearbyLockProblem;
}

function nearbyLockDescription() {
  return nearbyLockShownProblem() || NEARBY_LOCK_DESCRIPTION;
}

// An open Settings follows what happened: the switch already there is updated, not replaced, so it keeps focus.
function nearbyLockRedraw() {
  const place = document.getElementById(NEARBY_LOCK_ROW_ID);
  if (!place) return;
  const html = nearbyLockRowHtml();
  const input = html && place.querySelector("input");
  if (input) {
    input.checked = nearbyLockSwitchOn();
    const description = place.querySelector(".settings-description");
    // Unchanged words are left alone, so a retry is not announced again.
    if (description.textContent !== nearbyLockDescription()) description.textContent = nearbyLockDescription();
    place.querySelector("[data-lock-settings]").hidden = !nearbyLockShownProblem();
  } else {
    place.innerHTML = html;
  }
  place.hidden = !html;
}

/** After Nearby is drawn: a changed filter or position goes to the card at once, and the question is asked if it is due. */
function nearbyLockAfterRender() {
  nearbyLockSync();
  nearbyLockMaybeAsk();
  destinationLockSync();
}

/** Asks once, the first time Nearby is showing around a real position with nothing else in the way. */
function nearbyLockMaybeAsk() {
  if (!nearbyLockAvailable() || nearbyLockStored().choice !== null || !nearbyLockScreenShowing()) return;
  if (!state.dataLoaded || !hasRealLocation() || !hasCompletedOnboarding() || nearbyLockWalkFollowed()) return;
  if (document.visibilityState !== "visible") return;
  // badgeMomentCovering() leaves out the badge or rank card itself.
  if (badgeMomentCovering() || document.getElementById(BADGE_MOMENT_ID)) return;
  openLockScreenSheet({
    id: NEARBY_LOCK_SHEET_ID,
    title: "Show what is near you on your lock screen?",
    body: "See the closest things that match your filters, and get asked to verify a tree when you are within 10 m.",
    // Android's card has no Verify of its own that sends a position (spec-native.md "Lock screen on Android").
    small: lockScreenPrivacyText(
      "Location stays on for up to 3 hours. The card sends it only when you verify a tree.",
      "Location stays on for up to 3 hours. The card doesn't send it.",
    ),
  }, (accepted) => {
    if (accepted) nearbyLockStart();
    else nearbyLockStore({ choice: "off" });
    nearbyLockRedraw();
  });
}

// The trees this person has already verified, as far as this device knows.
function nearbyLockVerified() {
  if (typeof communityReadLocal !== "function") return new Set();
  return new Set(Object.entries(communityReadLocal()).filter(([, entry]) => entry && communityIsVerifyStatus(entry.status) && !entry.failed).map(([target]) => target));
}

// The coins a verify of this tree pays now, by the check card's own rule (js/community.js); 0 for a tree this device has
// already reported on, where a repeat earns nothing.
function nearbyLockCoins(target, local, adventure) {
  if (local[target] && !local[target].failed) return 0;
  const payout = communityPayoutKind(target);
  if (target !== adventure) return communityVerifyPoints(payout);
  return COMMUNITY_POINTS.adventure + (payout === "first" ? COMMUNITY_POINTS.firstCheck : 0);
}

// The first-location adventure's tree, which pays the adventure reward.
function nearbyLockAdventureTarget() {
  const active = typeof treeAdventureActiveTarget === "function" ? treeAdventureActiveTarget() : null;
  return (active && active.target) || "";
}

// A place as the card names it: a plaque without its prefix, a station saying so.
function nearbyLockPlaceName(name, filter) {
  if (NEARBY_LOCK_STATION_FILTERS.has(filter) && !/station$/i.test(name)) return `${name} station`;
  return name.replace(/^Blue Plaque: /, "");
}

// The nearest places, water and cows of each filter that is on, once each, nearest first. `path` is where the app shows it.
function nearbyLockPlaces(here, filters) {
  const found = new Map();
  for (const filter of filters) {
    const entries = inRadiusEntriesForFilterKey(filter, here.latitude, here.longitude, NEARBY_LOCK_REACH_METRES);
    for (const { type, item, metres } of entries.slice(0, NEARBY_LOCK_PLACES_PER_FILTER)) {
      // A cow is where the app last saw it (it refreshes every five minutes while open); nothing is fetched for the card.
      if (type === "cow") {
        const path = `/nearby#${routeParam("cow", cowKey(item))}`;
        found.set(path, { metres, place: { kind: filter, path, lat: item.latitude, lon: item.longitude, name: "Cow", icon: filterKindIconSlug(filter) } });
        continue;
      }
      const water = type === "water";
      const path = `/nearby#${routeParam(water ? "water" : "place", water ? waterHashKey(item) : placeHashKey(item))}`;
      if (found.has(path)) continue;
      // An event carries its end, so the locked phone can drop it; one that ended since the map loaded is left out.
      const times = !water && isEventCategory(item) ? eventTimeWindow(item) : null;
      if (times && times.ends < Date.now()) continue;
      // The filter the app names it under, when that one is on.
      const label = water ? filter : placeLabelFilterKey(item);
      const kind = filters.includes(label) ? label : filter;
      found.set(path, {
        metres,
        place: {
          kind, path, lat: item.latitude, lon: item.longitude,
          name: nearbyLockPlaceName(water ? item.name : placeTitle(item), kind),
          icon: (!water && placeIconSlug(item)) || filterKindIconSlug(kind),
          ...(NEARBY_LOCK_STATION_FILTERS.has(kind) ? { station: true } : {}),
          ...(times ? { ends: times.ends } : {}),
        },
      });
    }
  }
  return [...found.values()].sort((a, b) => a.metres - b.metres).map(({ place }) => place);
}

// One register tree as the card reads it, with what a verify of it pays now.
function nearbyLockTreeEntry(tree, { coins, local, adventure }) {
  const target = communityTreeTarget(tree);
  const pays = coins ? nearbyLockCoins(target, local, adventure) : 0;
  // Told when standing at it.
  const story = treeAlertsTreeStory(tree);
  // Until the shared checks have loaded, what a verify pays is a guess: the card then draws a coin with no number.
  const unsure = pays && !(communityOverlay.generatedAt > 0);
  return { key: treeHashKey(tree), target, name: tree.commonName || "Veteran tree", tag: treeTagLabel(tree), lat: tree.latitude, lon: tree.longitude,
    ...(pays ? { coins: pays } : {}), ...(unsure ? { unsure: true } : {}), ...(pays && target === adventure ? { adventure: true } : {}),
    ...(story ? { story } : {}) };
}

// The walks that start nearest, for someone who sees walks. A start with no stops after it is not offered, as on the widget.
function nearbyLockWalks(here) {
  return walksByStartDistance(loadedWalks().filter((walk) => walk.stops.length > 1), here, distanceMetres)
    .filter(({ metres }) => metres <= NEARBY_LOCK_REACH_METRES)
    .slice(0, NEARBY_LOCK_WALKS)
    .map(({ walk }) => ({
      name: /walk|trail|stroll|crawl/i.test(walk.title) ? walk.title : `${walk.title} walk`,
      lat: walk.start.lat, lon: walk.start.lon, path: `/walks/${encodeURIComponent(walk.id)}`,
    }));
}

// What the list depends on. A position to three places (about 100 m) is enough to choose again.
function nearbyLockInputs() {
  const here = hasRealLocation() ? state.userLocation : null;
  const filters = loadStoredOverviewFilters();
  return {
    here,
    treesOn: filters.includes("trees"),
    placeFilters: filters.filter((key) => key !== "trees" && !WALK_FILTER_KEYS.has(key)),
    walksMember: widgetMember(),
    coins: typeof communityEnabled === "function" && communityEnabled(),
    withinMetres: Math.round(walkingDistanceToMetres(state.walkingDistanceMinutes)),
    verified: nearbyLockVerified(),
  };
}

// Where the card's Verify button sends a check, and as whom: what an in-app verify sends (js/community.js). Null, so no
// button, unless the reader can earn coins and whose device this is has been settled.
function nearbyLockVerifyContext(coins) {
  if (!coins || communityHudIdentityHeld() || communityHudAccountPending() || !communityDeviceIdIsDurable()) return null;
  return { url: `${Native.apiBase}${COMMUNITY_REPORT_URL}`, deviceId: communityDeviceId() };
}

/**
 * The id to send a report under when the card already sent this check and got no answer, or "". Any report on the tree
 * uses the card's check up: what is said after it is a new report.
 */
function nearbyLockUseReportId(target, deviceId, status) {
  const key = `${deviceId}|${target}`;
  const record = nearbyLockUnanswered.get(key);
  if (!record) return "";
  nearbyLockUnanswered.delete(key);
  nearbyLockForget([record.id]);
  const prior = communityReadLocal()[target];
  const answeredSince = Boolean(prior && !prior.failed && Number(prior.ts) >= record.ts);
  return status === "VERIFIED" && !answeredSince && Date.now() - record.ts < NEARBY_LOCK_UNANSWERED_MS ? record.id : "";
}

// The app has no more use for these: the phone need not keep them.
function nearbyLockForget(ids) {
  const plugin = walkLockPlugin();
  if (plugin) Promise.resolve(plugin.ackNearbyVerified({ ids })).catch(() => {});
}

/**
 * Reads what the card's button did while the app was not looking. A check the server accepted is recorded as the app's
 * own would be (and sent again if the server could not list it for this device); one with no answer only keeps its id.
 */
function nearbyLockTakeVerified() {
  const plugin = walkLockPlugin();
  if (!plugin || typeof communityNoteLockScreenVerify !== "function") return nearbyLockTakeQueue;
  nearbyLockTakeQueue = nearbyLockTakeQueue.then(async () => {
    const { records = [] } = (await plugin.getNearbyVerified()) || {};
    const done = [];
    nearbyLockUnanswered.clear();
    for (const record of records) {
      if (!record.confirmed) {
        if (Date.now() - record.ts < NEARBY_LOCK_UNANSWERED_MS) nearbyLockUnanswered.set(`${record.deviceId}|${record.target}`, record);
      } else if (communityNoteLockScreenVerify(record)) {
        if (record.unlisted) await communityResendLockScreenVerify(record);
        done.push(record.id);
      }
    }
    if (done.length) await plugin.ackNearbyVerified({ ids: done });
  }).catch(() => {});
  return nearbyLockTakeQueue;
}

// What the card says when nothing is within reach: the pictures of the filters that are on and a line naming them.
// Undefined with no filter to name.
function nearbyLockEmpty({ here, treesOn, placeFilters, withinMetres, verified }) {
  const on = FILTER_SUBFILTERS.map((subfilter) => subfilter.key)
    .filter((key) => (key === "trees" ? treesOn : placeFilters.includes(key)));
  // Never "no cows" before the app has had any positions.
  const known = on.filter((key) => key !== "cows" || state.cowLastUpdatedAt != null);
  if (!on.length) return undefined;
  if (!known.length) return { icons: [FILTER_SUBFILTERS_BY_KEY.get("cows").icon], text: "No cow positions yet" };
  // Trees this person has verified are left off the card, so they are not "no trees".
  const verifiedNear = treesOn && here && verified.size && state.trees.some((tree) => treeIsTagged(tree) &&
    verified.has(communityTreeTarget(tree)) && distanceMetres(here.latitude, here.longitude, tree.latitude, tree.longitude) <= withinMetres);
  const nouns = known.map((key) => (key === "trees" && verifiedNear ? "unverified trees" : NEARBY_LOCK_NOUNS[key] || FILTER_SUBFILTERS_BY_KEY.get(key).nouns[1]));
  const within = `within ${formatWalkingRadius(withinMetres / walkingDistanceToMetres(1))}`;
  const named = `No ${nouns.length > 1 ? `${nouns.slice(0, -1).join(", ")} or ${nouns[nouns.length - 1]}` : nouns[0]} ${within}`;
  const short = nouns.length === 1 || (nouns.length <= NEARBY_LOCK_EMPTY_NAMES && named.length <= NEARBY_LOCK_EMPTY_CHARACTERS);
  return {
    icons: known.slice(0, NEARBY_LOCK_EMPTY_ICONS).map((key) => FILTER_SUBFILTERS_BY_KEY.get(key).icon),
    text: short ? named : `Nothing in your filters ${within}`,
  };
}

// Nothing the card lists is within reach of `here`, by the native side's rule (ForestNearbyController.swift finds): the
// walking radius, stations further. False while either half is not known.
function nearbyLockNothingInReach({ trees, places, withinMetres }, here) {
  if (!here || !trees || !places) return false;
  return !trees.concat(places).some((find) => distanceMetres(here.latitude, here.longitude, find.lat, find.lon) <=
    (find.station ? Math.max(NEARBY_LOCK_REACH_METRES, withinMetres) : withinMetres));
}

/**
 * { v, coins, withinMetres, trees, places, walks, empty }. A tree's coins are what a verify of it pays, left out when that is
 * nothing or this person cannot earn coins. A list that is null is not known yet (no position, or nothing loaded), so the
 * native side keeps what it has; [] is nothing to show (filtered off, or no walks for this person).
 */
function nearbyLockList(inputs = nearbyLockInputs()) {
  const { here, treesOn, placeFilters, walksMember, coins, withinMetres, verified } = inputs;
  const list = { v: 2, coins, withinMetres, trees: null, places: null, walks: null };
  const verify = nearbyLockVerifyContext(coins);
  if (verify) list.verify = verify;
  if (!treesOn) list.trees = [];
  else if (here && state.trees.length) {
    const local = coins ? communityReadLocal() : {};
    const adventure = coins ? nearbyLockAdventureTarget() : "";
    list.trees = state.trees
      .filter((tree) => treeIsTagged(tree) && !verified.has(communityTreeTarget(tree)))
      .map((tree) => ({ tree, metres: distanceMetres(here.latitude, here.longitude, tree.latitude, tree.longitude) }))
      .filter(({ metres }) => metres <= NEARBY_LOCK_REACH_METRES)
      .sort((a, b) => a.metres - b.metres);
    // All of them where they fit.
    list.trees = (list.trees.length <= NEARBY_LOCK_TREES ? list.trees : list.trees.slice(0, NEARBY_LOCK_NEAREST_TREES)
      .concat(thinByGridCell(list.trees.slice(NEARBY_LOCK_NEAREST_TREES), {
        limit: NEARBY_LOCK_TREES - NEARBY_LOCK_NEAREST_TREES,
        position: ({ tree }) => tree,
        keep: ({ tree }) => communityTreeTarget(tree) === adventure,
      }))).map(({ tree }) => nearbyLockTreeEntry(tree, { coins, local, adventure }));
  }
  if (!placeFilters.length) list.places = [];
  else if (here && state.landmarks.length) list.places = nearbyLockPlaces(here, placeFilters);
  if (!walksMember) list.walks = [];
  else if (here && loadedWalks()) list.walks = nearbyLockWalks(here);
  const empty = nearbyLockNothingInReach(list, here) && nearbyLockEmpty(inputs);
  if (empty) list.empty = empty;
  return list;
}

function nearbyLockKeyOf({ here, treesOn, placeFilters, walksMember, coins, withinMetres, verified }) {
  // What a tree pays moves with the shared overlay, this device's reports and the adventure.
  const pays = coins && [communityOverlay.generatedAt, Object.entries(communityReadLocal()).filter(([, entry]) => entry && !entry.failed).map(([target]) => target).sort(), nearbyLockAdventureTarget()];
  // Cows move: each refresh the app makes is a new list while they are on.
  const loaded = [state.trees.length, state.landmarks.length, state.waterFeatures.length, (walksMember && loadedWalks() || []).length,
    placeFilters.includes("cows") && state.cowLastUpdatedAt];
  return JSON.stringify([here && here.latitude.toFixed(3), here && here.longitude.toFixed(3), loaded, treesOn, placeFilters, walksMember, coins, withinMetres, [...verified].sort(), pays, nearbyLockVerifyContext(coins)]);
}

// Who the list is for: the nearby card, or (without a card) a followed walk or a picked place. Null for nobody.
function nearbyLockListFor() {
  if (nearbyLockOn()) return { method: "updateNearby", session: nearbyLockStored().since };
  if (nearbyLockWalkFollowed()) return { method: "shareNearby", session: walkLockStored().following.since };
  return destinationLockSince === null ? null : { method: "shareNearby", session: destinationLockSince };
}

/** Hands the native side a new list when something it depends on changed. Cheap to call often. */
function nearbyLockSync() {
  if (!nearbyLockAvailable() || document.visibilityState === "hidden") return;
  const wanted = nearbyLockListFor();
  if (!wanted) return;
  const inputs = nearbyLockInputs();
  const key = `${wanted.method}|${wanted.session}|${nearbyLockKeyOf(inputs)}`;
  if (key === nearbyLockSentKey) return;
  nearbyLockSentKey = key;
  Promise.resolve(walkLockPlugin()[wanted.method]({ list: nearbyLockList(inputs), session: wanted.session })).catch(() => { nearbyLockSentKey = ""; });
}

function nearbyLockWatch() {
  if (!nearbyLockTimer) nearbyLockTimer = setInterval(() => {
    nearbyLockTakeVerified();
    // Past its three hours: the merge lets it go.
    if (nearbyLockStored().since !== null && !nearbyLockOn()) nearbyLockMerge(); else nearbyLockSync();
    destinationLockSync();
  }, NEARBY_LOCK_REFRESH_MS);
}

function nearbyLockUnwatch() {
  clearInterval(nearbyLockTimer);
  nearbyLockTimer = 0;
  nearbyLockSentKey = "";
}

// Starts (or, after a relaunch, restarts) the native side for one session.
function nearbyLockRun(since) {
  nearbyLockQueue = nearbyLockQueue.then(async () => {
    // Turned off before its turn came.
    if (nearbyLockStored().since !== since) return;
    const inputs = nearbyLockInputs();
    nearbyLockSentKey = `updateNearby|${since}|${nearbyLockKeyOf(inputs)}`;
    await walkLockPlugin().startNearby({ list: nearbyLockList(inputs), session: since });
    nearbyLockWatch();
  }).catch(async (error) => {
    if (nearbyLockStored().since !== since) return;
    await nearbyLockStop();
    nearbyLockProblem = WALK_LOCK_PROBLEMS[walkLockReason(error)];
    nearbyLockRedraw();
  });
  return nearbyLockQueue;
}

function nearbyLockStart() {
  if (!nearbyLockAvailable() || nearbyLockWalkFollowed()) return nearbyLockQueue;
  const since = Date.now();
  nearbyLockProblem = "";
  nearbyLockStore({ choice: "on", since });
  return nearbyLockRun(since);
}

function nearbyLockStop() {
  nearbyLockStore({ since: null });
  // A followed walk or a picked place may still want the list kept up to date.
  if (nearbyLockListFor()) nearbyLockSentKey = ""; else nearbyLockUnwatch();
  const plugin = walkLockPlugin();
  return plugin ? Promise.resolve(plugin.stopNearby()).catch(() => {}) : Promise.resolve();
}

/** The walk was ended from its card: this one comes back, only if it was turned on. */
function nearbyLockResume() {
  if (nearbyLockStored().choice !== "on") return;
  // The walk's card was tapped, so the phone supports these, whether or not this module has heard yet.
  nearbyLockSupported = true;
  nearbyLockTakeStop().then((stopped) => {
    if (stopped || nearbyLockStored().choice !== "on") return;
    nearbyLockStart();
    nearbyLockRedraw();
  });
}

/**
 * Android's "Stop" button acts in the phone, with or without the app running, and the phone remembers it until the card is
 * turned on again. Taken here as the iPhone card's "Stop". Queued, so a start still on its way is heard first.
 */
function nearbyLockTakeStop() {
  nearbyLockQueue = nearbyLockQueue.then(async () => {
    if (nearbyLockStored().choice !== "on") return false;
    const native = await walkLockPlugin().getNearbyState();
    if (!native || !native.stopped || nearbyLockStored().choice !== "on") return false;
    nearbyLockEnd();
    return true;
  }).catch(() => false);
  return nearbyLockQueue;
}

/** "Stop" on the card: off, as the Settings switch turns it off. */
function nearbyLockEnd() {
  // The card was tapped, so the phone supports these, whether or not this module has heard yet.
  nearbyLockSupported = true;
  nearbyLockSet(false);
}

/** A walk took the lock screen. */
function nearbyLockReplaced() {
  nearbyLockProblem = "";
  if (nearbyLockStored().since !== null) nearbyLockStop();
}

/** The Settings switch. */
function nearbyLockSet(on) {
  if (!nearbyLockAvailable()) return;
  if (on) {
    nearbyLockStart();
  } else {
    nearbyLockStore({ choice: "off" });
    nearbyLockStop();
  }
  nearbyLockRedraw();
  destinationLockSync();
}

// Matches what the app believes with what the phone did while it was away: ended (3 hours, swiped away) or stopped by closing.
function nearbyLockMerge() {
  if (!nearbyLockAvailable()) return nearbyLockQueue;
  nearbyLockTakeStop();
  if (nearbyLockStored().since === null) return nearbyLockQueue;
  nearbyLockQueue = nearbyLockQueue.then(async () => {
    const { since } = nearbyLockStored();
    if (since === null) return;
    const native = nearbyLockOn() ? await walkLockPlugin().getNearbyState() : null;
    if (nearbyLockStored().since !== since) return;
    if (!native || !native.active || native.session !== since) {
      await nearbyLockStop();
      nearbyLockRedraw();
    } else if (!native.running) {
      nearbyLockRun(since);
    } else {
      nearbyLockWatch();
      nearbyLockSync();
    }
  }).catch(() => {});
  return nearbyLockQueue;
}

// --- A picked place (spec/spec-native.md "A picked place on the lock screen") -------------------------------------------

// The destination that belongs on the lock screen. A walk's own card shows its walk: a stop counts only for a trail walk
// (never followed on the lock screen) or another stop of the walk that is followed.
function destinationLockTarget() {
  const destination = guideDestination();
  if (!destination || destination.type !== "walkstop") return destination;
  const walk = loadedWalkById(state.selected.walkId);
  return walk && (walk.routeKind || walkLockFollowing(walk)) ? destination : null;
}

// The nearby answer decides; a yes to walks covers it until that is given.
function destinationLockAllowed() {
  return nearbyLockStored().choice === "on" || nearbyLockByWalk();
}

// Asked once, of someone who has answered neither lock screen question. The answer is the nearby one: its Settings switch
// turns it off again, and a no is not asked twice.
function destinationLockAsk() {
  if (nearbyLockStored().choice !== null || walkLockStored().choice !== null) return;
  if (!hasCompletedOnboarding() || document.getElementById(WALK_LOCK_SHEET_ID) || document.getElementById(NEARBY_LOCK_SHEET_ID)) return;
  if (badgeMomentCovering() || document.getElementById(BADGE_MOMENT_ID)) return;
  openLockScreenSheet({
    id: DESTINATION_LOCK_SHEET_ID,
    title: "Show the way on your lock screen?",
    body: "See how far it is to the place you picked, and what is near you, while your phone is locked. After you leave the place it shows what is near you; turn this off in Settings.",
    small: lockScreenPrivacyText(
      "Location stays on for up to 3 hours. The card sends it only when you verify a tree.",
      "Location stays on for up to 3 hours. The card doesn't send it.",
    ),
  }, (accepted) => {
    if (accepted) nearbyLockStart();
    else nearbyLockStore({ choice: "off" });
    nearbyLockRedraw();
    destinationLockSync();
  });
}

// What the card draws for it. A tree has the app's tree picture, and a tagged one can be verified from the card.
function destinationLockPayload({ type, name, latitude, longitude, icon, path, at }) {
  const payload = { name, lat: latitude, lon: longitude, icon, path, since: at };
  if (type !== "tree" && type !== "town-tree") {
    if (type === "landmark") payload.name = nearbyLockPlaceName(name, placeLabelFilterKey(state.selected.item));
    return payload;
  }
  delete payload.icon;
  const tree = type === "tree" ? state.selected.item : null;
  if (!tree || !treeIsTagged(tree)) return payload;
  const coins = typeof communityEnabled === "function" && communityEnabled();
  payload.tree = nearbyLockTreeEntry(tree, { coins, local: coins ? communityReadLocal() : {}, adventure: coins ? nearbyLockAdventureTarget() : "" });
  payload.name = payload.tree.name;
  return payload;
}

/** Tells the phone which picked place the lock screen is for, or that there is none. */
function destinationLockSync() {
  if (!destinationLockReady || !nearbyLockAvailable() || document.visibilityState === "hidden") return;
  let destination = destinationLockTarget();
  if (destination && !destinationLockAllowed()) {
    destinationLockAsk();
    destination = null;
  }
  const payload = destination ? destinationLockPayload(destination) : null;
  // A walk starting or ending changes which card shows it, so it is said again.
  const key = payload ? JSON.stringify([payload, nearbyLockWalkFollowed()]) : "";
  if (key === destinationLockSent) return;
  destinationLockSent = key;
  destinationLockSince = payload ? payload.since : null;
  if (payload) nearbyLockWatch();
  nearbyLockQueue = nearbyLockQueue.then(async () => {
    const plugin = walkLockPlugin();
    if (!payload) { await plugin.clearDestination(); return; }
    await plugin.setDestination({ destination: payload, list: nearbyLockList() });
    nearbyLockProblem = "";
    nearbyLockRedraw();
  }).catch((error) => {
    // Not remembered, so the next look tries again.
    if (destinationLockSent !== key) return;
    destinationLockSent = null;
    if (!payload) return;
    nearbyLockProblem = WALK_LOCK_PROBLEMS[walkLockReason(error)];
    nearbyLockRedraw();
  });
}

// The card was tapped: the app opens at that tree, once the register has arrived.
function nearbyLockOpenTree(key, attempts = 240) {
  if (typeof routerBooting !== "undefined" && !routerBooting && findTreeByHashKey(key)) {
    window.location.hash = `tree=${key}`;
    return;
  }
  if (attempts > 0) setTimeout(() => nearbyLockOpenTree(key, attempts - 1), 250);
}

function wireNearbyLockScreen() {
  const plugin = walkLockPlugin();
  if (!plugin) return;
  Promise.resolve(plugin.isSupported()).then((answer) => {
    if (!answer || !answer.supported) return;
    nearbyLockSupported = true;
    // Not before boot has drawn the screen: a redraw then would replace it.
    const ready = (attempts) => {
      if (typeof routerBooting !== "undefined" && !routerBooting && state.dataLoaded) {
        nearbyLockTakeVerified().then(() => {
          nearbyLockRedraw();
          nearbyLockMerge();
          destinationLockReady = true;
          destinationLockSync();
        });
      } else if (attempts > 0) setTimeout(() => ready(attempts - 1), 250);
    };
    ready(240);
    plugin.onNearbyStopped(() => nearbyLockMerge());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") nearbyLockTakeVerified().then(nearbyLockMerge).then(nearbyLockRedraw).then(destinationLockSync);
    });
  }).catch(() => {});
}
