// The place being navigated to, told to the Apple Watch or Wear OS watch (spec/spec-native.md "Apple Watch", "Wear OS").
// Does nothing unless Native.watch exists, so the website is unchanged. app.js calls watchDestinationSync() on every fix and selection change.
// Only the place's name, position and icon are sent; the reader's position never is.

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

// The stop being navigated to on a walk screen, unless it is the one the Watch already points to by itself: the next stop of
// the walk it follows (walkNextStop on the Watch). Read, never made: selectedCompassTarget would make a walk's target.
function watchWalkStopTarget(screen) {
  const target = screen.navTarget;
  const walk = target && loadedWalkById(screen.walkId);
  if (!walk || !Number.isInteger(screen.stopIndex)) return null;
  const progress = walkProgressOf(walk);
  if (progress.reached.includes(screen.stopIndex)) return null;
  const followed = !walk.routeKind && Native.watch.walkId === walk.id && Date.now() - Native.watch.activeAt <= WATCH_STALE_MS;
  const last = progress.reached.length ? Math.max(...progress.reached) : -1;
  return followed && screen.stopIndex === walkNextStopIndex(walk, progress, last) ? null : target;
}

/** Sends the destination the compass arrow points at, or that there is none; Native.watch drops a repeat. */
function watchDestinationSync() {
  if (typeof Native === "undefined" || !Native.watch) return;
  const selected = state.selected;
  const onWalk = Boolean(selected) && selected.type === "walk";
  const target = !selected ? null : onWalk ? watchWalkStopTarget(selected) : selectedCompassTarget();
  if (!target || !hasRealLocation() || !canGuideToPlaces() || !Number.isFinite(target.latitude) || !Number.isFinite(target.longitude)) {
    Native.watch.destination(null);
    return;
  }
  // Picked when first sent: the Watch drops a destination 3 hours after this. A walk screen outlasts its stops' targets.
  const type = onWalk ? "walkstop" : selected.type;
  const picked = onWalk ? target : selected;
  if (!picked.watchAt) picked.watchAt = Date.now();
  // Runs with every compass frame, so the icon is worked out once per thing.
  if (selected.watchIconOf !== target) {
    selected.watchIconOf = target;
    selected.watchIcon = watchIconKey(type, target);
  }
  const round = (degrees) => Math.round(degrees * 1e6) / 1e6;
  Native.watch.destination({
    name: watchDestinationName(type, target),
    latitude: round(target.latitude),
    longitude: round(target.longitude),
    icon: selected.watchIcon,
    at: picked.watchAt,
  });
}
