// Tells the iPhone app's home/lock screen widget what the reader has chosen and done (spec/spec-native.md "iPhone widgets").
// Only there is anything to tell: with no Native.widget every call returns at once. Nothing leaves the device.
// The stores call widgetStateChanged() when they write (js/filter-state.js, js/visit-log.js, js/walk-progress.js; js/community.js
// for the beta answer and the reports log); backgrounding the app sends once more, for anything written another way. An unchanged state is not re-sent.

let widgetSentState = null;
let widgetPublishQueued = false;

function widgetActiveWalk() {
  let active = null;
  let startedAt = 0;
  // Ended from its lock screen card (js/walk-lockscreen.js), and no stop reached since.
  const ended = typeof walkLockStored === "function" ? walkLockStored().ended : null;
  for (const [id, entry] of Object.entries(readWalkProgress())) {
    if (entry.completedAt || !entry.reached.length || entry.startedAt < startedAt) continue;
    if (ended && ended.walkId === id && entry.reached.length <= ended.reached) continue;
    startedAt = entry.startedAt;
    active = { id, reached: entry.reached, startedAt };
  }
  return active;
}

// The trees whose check card already shows this reader's answer rather than a Verify button (js/community.js keys them
// "tree:<record number>"), so no coin is on offer. Written as the widget's item keys.
function widgetVerifiedTrees() {
  if (typeof communityReadLocal !== "function" || !communityEnabled()) return [];
  return Object.keys(communityReadLocal()).flatMap((key) => (/^tree:\d+$/.test(key) ? [`tree:r${key.slice(5)}`] : [])).sort();
}

// Membership is the account's: signed out in the app, the last /api/features answer on the device no longer counts.
function widgetMember() {
  return walksEnabled() && !(Native.auth && !Native.auth.token());
}

// The place the app is navigating to (js/watch-destination.js guideDestination), in the widget's words.
function widgetDestination() {
  const place = typeof guideDestination === "function" ? guideDestination() : null;
  return place ? { name: place.name, lat: place.latitude, lon: place.longitude, icon: place.icon, path: place.path, at: place.at } : null;
}

function widgetState() {
  const member = widgetMember();
  const visits = {};
  if (visitLogEnabled()) {
    for (const [key, entry] of Object.entries(readVisitLog())) visits[key] = { count: entry.count, lastAt: entry.lastAt };
  }
  return {
    filters: loadStoredOverviewFilters().filter((key) => !WALK_FILTER_KEYS.has(key)),
    walksMember: member,
    visits,
    activeWalk: member ? widgetActiveWalk() : null,
    verifiedTrees: member ? widgetVerifiedTrees() : [],
    destination: widgetDestination(),
  };
}

function publishWidgetState() {
  widgetPublishQueued = false;
  if (!Native.widget) return;
  const state = widgetState();
  const text = JSON.stringify(state);
  if (text === widgetSentState) return;
  widgetSentState = text;
  Native.widget.setState({ schema: 1, updatedAt: Date.now(), ...state }).then((sent) => {
    if (!sent && widgetSentState === text) widgetSentState = null;
  });
}

// Several writes in one action make one call.
function widgetStateChanged() {
  if (!Native.widget || widgetPublishQueued) return;
  widgetPublishQueued = true;
  setTimeout(publishWidgetState, 0);
}

if (Native.widget) {
  // Straight away on leaving the app: a queued timer may never run once iOS suspends the page.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") publishWidgetState(); });
  if (Native.auth) Native.auth.onChange(widgetStateChanged);
  // The first send waits for js/app.js, which declares the filter storage key, and for the stored sign-in to be read.
  const first = () => (Native.auth ? Native.auth.ready.then(widgetStateChanged) : widgetStateChanged());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", first, { once: true });
  else first();
}
