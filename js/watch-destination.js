// The place being navigated to (spec/spec-native.md "Apple Watch", "Wear OS", "A picked place on the lock screen",
// "Lock screen on Android"): told to the Apple Watch or Wear OS watch, the lock screen and the widget. Sends nothing outside
// the app shells, so the website is unchanged. app.js calls watchDestinationSync() on every fix and selection change. Only
// the place is sent; the reader's position never is.

// The name of the app's picture for a selection, which the Watch holds as "Place-<key>" in its asset catalog
// (test/watch-destination.test.js fails on a key with no picture there).
function watchIconKey(type, item) {
  switch (type) {
    case "tree": {
      const src = treeSpeciesIconPath(item.commonName, item.latinName);
      return (src && Object.keys(ICON_PATHS).find((key) => ICON_PATHS[key] === src)) || "tree";
    }
    case "town-tree": return townTreeIconSlug(item.commonName, item.latinName);
    case "landmark": return placeIconSlug(item) || "pin";
    case "cow": return "cow";
    case "water": return "ponds";
    case "path": return "waymarked";
    case "road": return "road";
    case "walkstop": return "walking-large";
    case "environment": return item.properties && item.properties.railway ? "railway" : "pin";
    default: return "pin";
  }
}

function watchDestinationName(type, item) {
  switch (type) {
    case "tree": return treeDisplayName(item);
    case "town-tree": return townTreeName(item);
    case "cow": return `Cow ${item.serialNo}`;
    case "path": return item.name || item.ref || "Waymarked trail";
    case "environment": return (item.properties && item.properties.name) || "Map feature";
    case "landmark": return placeTitle(item).replace(/^blue plaque:\s*/i, "");
    default: return item.name;
  }
}

// The walk followed on the Watch, or on the iPhone's lock screen: its next stop is already pointed to there.
function watchFollowsWalk(walk) {
  return Boolean(Native.watch) && !walk.routeKind && Native.watch.walkId === walk.id && Date.now() - Native.watch.activeAt <= WATCH_STALE_MS;
}

function lockFollowsWalk(walk) {
  return typeof walkLockFollowing === "function" && walkLockFollowing(walk);
}

// The one walk the widget shows as under way, followed or not, so its next stop is the walk itself there: the walk
// sent to it (widgetActiveWalk, js/widget-state.js), for a member, started under 24 hours ago (AroundYou.walkLifetime,
// GuideMode on Android). A trail walk is never one.
const WALK_UNDER_WAY_MS = 24 * 60 * 60 * 1000;
function walkUnderWay(walk) {
  if (walk.routeKind || typeof widgetActiveWalk !== "function" || !widgetMember()) return false;
  const active = widgetActiveWalk();
  return Boolean(active) && active.id === walk.id && Date.now() - active.startedAt <= WALK_UNDER_WAY_MS;
}

// The stop being navigated to on a walk screen, unless it is the next stop of a walk that `follows` says is followed
// (walkNextStop on the Watch). Read, never made: selectedCompassTarget would make a walk's target.
function guideWalkStopTarget(screen, follows) {
  const target = screen.navTarget;
  const walk = target && loadedWalkById(screen.walkId);
  if (!walk || !Number.isInteger(screen.stopIndex)) return null;
  const progress = walkProgressOf(walk);
  if (progress.reached.includes(screen.stopIndex)) return null;
  const last = progress.reached.length ? Math.max(...progress.reached) : -1;
  return follows(walk) && screen.stopIndex === walkNextStopIndex(walk, progress, last) ? null : target;
}

// The picture for a destination, by its name in the widget's data (icons/<icon>.png).
function guideIconSlug(type, item) {
  switch (type) {
    case "tree":
    case "town-tree": return filterKindIconSlug("trees");
    case "landmark": return placeIconSlug(item) || filterKindIconSlug(placeLabelFilterKey(item));
    case "cow": return filterKindIconSlug("cows");
    case "water": return filterKindIconSlug("ponds_streams");
    case "walkstop": return "walk-start";
    default: return "walking-large";
  }
}

// The website path that opens a destination.
function guidePath(type, selected) {
  if (type === "walkstop") return `/walks/${encodeURIComponent(selected.walkId)}`;
  const route = typeof SELECTION_ROUTES !== "undefined" && SELECTION_ROUTES.find((entry) => entry.type === type);
  const key = route && route.toKey(selected.item);
  return key ? `/nearby#${routeParam(route.param, key)}` : "/nearby";
}

// The selection being navigated to as { type, item, at }, or null. `at` is when it was picked.
function guideSelection(follows) {
  const selected = state.selected;
  const onWalk = Boolean(selected) && selected.type === "walk";
  const target = !selected ? null : onWalk ? guideWalkStopTarget(selected, follows) : selectedCompassTarget();
  if (!target || !hasRealLocation() || !canGuideToPlaces() || !Number.isFinite(target.latitude) || !Number.isFinite(target.longitude)) return null;
  // Picked when first seen: the Watch drops a destination 3 hours after this. A walk screen outlasts its stops' targets.
  const picked = onWalk ? target : selected;
  if (!picked.watchAt) picked.watchAt = Date.now();
  return { selected, type: onWalk ? "walkstop" : selected.type, item: target, at: picked.watchAt };
}

const guideRound = (degrees) => Math.round(degrees * 1e6) / 1e6;

// The widget's rule for a walk whose next stop is the walk itself there. Android's watch link is there with or without a
// watch, so a walk sent to it is not taken as followed.
function widgetFollowsWalk(walk) {
  return (Native.platform !== "android" && watchFollowsWalk(walk)) || lockFollowsWalk(walk) || walkUnderWay(walk);
}

/**
 * The place being navigated to, or null: { type, name, latitude, longitude, icon, path, at }. Never the next stop of a walk
 * that `follows` says is shown as the walk: by default the widget's rule; the lock screen passes lockFollowsWalk. `icon`
 * names a picture in the widget's data and `path` opens the place. Needs no Watch; the reader's position is never in it.
 */
function guideDestination(follows = widgetFollowsWalk) {
  if (typeof state === "undefined") return null;
  const found = guideSelection(follows);
  if (!found) return null;
  const { selected, type, item, at } = found;
  // Runs with every compass frame, so the picture and path are worked out once per thing.
  if (selected.guideOf !== item) {
    selected.guideOf = item;
    selected.guide = { icon: guideIconSlug(type, item), path: guidePath(type, selected) };
  }
  return { type, name: watchDestinationName(type, item), latitude: guideRound(item.latitude), longitude: guideRound(item.longitude), ...selected.guide, at };
}

let guideSeen = "";

// The widget and the lock screen are told only when the destination is another one (or gone).
function guideDestinationNote() {
  const destinations = [guideDestination(), guideDestination(lockFollowsWalk)];
  const key = destinations.some(Boolean) ? JSON.stringify(destinations) : "";
  if (key === guideSeen) return;
  guideSeen = key;
  if (typeof widgetStateChanged === "function") widgetStateChanged();
  if (typeof destinationLockSync === "function") destinationLockSync();
}

/** Sends the destination the compass arrow points at, or that there is none; Native.watch drops a repeat. */
function watchDestinationSync() {
  if (typeof Native === "undefined" || !(Native.watch || Native.walkActivity || Native.widget)) return;
  guideDestinationNote();
  if (!Native.watch) return;
  const found = guideSelection(watchFollowsWalk);
  if (!found) {
    Native.watch.destination(null);
    return;
  }
  const { selected, type, item, at } = found;
  // Runs with every compass frame, so the icon is worked out once per thing.
  if (selected.watchIconOf !== item) {
    selected.watchIconOf = item;
    selected.watchIcon = watchIconKey(type, item);
  }
  Native.watch.destination({
    name: watchDestinationName(type, item),
    latitude: guideRound(item.latitude),
    longitude: guideRound(item.longitude),
    icon: selected.watchIcon,
    at,
  });
}
