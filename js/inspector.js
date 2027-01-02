// "Stop F northbound" already reads as a direction; a destination name ("Walthamstow
// Central") needs "towards" in front of it. Bare compass points are not a direction the
// stop is served in, so the transport lookup drops them before they reach here.
const HAS_DIRECTIONAL_WORDING_REGEX = /bound|towards|via/i;

// The sheet is never resized by the walk. A stop or checkpoint keeps the sheet at its resting height (50% on a phone, or the
// height the reader dragged it to): the class only marks the compact card, and never sets a height.
function setWalkStopClass(on) {
  els.inspector.classList.toggle("is-walk-stop", Boolean(on));
}

// --- Hit detection & map click ---

// A long press on empty Nearby ground moves the browse spot there (focusNearbyOnMapPoint, js/nav.js). Returns false, and
// does nothing, on any other screen or where the press is on something a tap would open.
function setBrowseSpotFromPress(screen) {
  if (!isOverviewScreenActive() || nearbyTooFar() || state.townChoosing || townMapShowing() || communityScreenOpen()) return false;
  if (typeof walkScreen === "function" && walkScreen()) return false;
  // Nor is a marker still painted while a camera move holds the old set (as for a tap, handleMapClick).
  if (tapLandsOnFrozenPaintedMarker(screen) || findClusterHit(screen) || userLocationHit(screen)) return false;
  if (typeof walkStartAtScreenPoint === "function" && walkStartAtScreenPoint(screen)) return false;
  const world = screenToWorld(screen.x, screen.y);
  const pinTypes = ["tree", "town-tree", "addedtree", "cow", "landmark", "water"];
  if (pinTypes.includes(findHit(screen, world).type) || pinTypes.includes(findMapLabelHit(screen)?.type)) return false;
  return focusNearbyOnMapPoint(unprojectPoint(world), world);
}

// The live position is drawn on the overlay, but map input still arrives on the main canvas. Keep
// a compact touch target around the puck so a deliberate tap can reveal its optional label without
// stealing taps from pins that sit farther out on the map.
function userLocationHit(screen) {
  if (!state.userLocation || state.userLocation.isDefault || !state.userInMapArea) return false;
  const toScreen = typeof tiltActive === "function" && tiltActive()
    ? worldToScreenForOverlayTilted
    : typeof nearbyHeadingUpActive === "function" && nearbyHeadingUpActive()
      ? worldToScreenForOverlay
      : worldToScreen;
  const point = toScreen(state.userLocation.point);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  const hitRadius = 22 * pixelRatio();
  return Math.hypot(screen.x - point.x, screen.y - point.y) <= hitRadius;
}

function handleMapClick(event) {
  const screen = canvasPoint(event);
  // Choosing a town: a tap inside a town's area chooses it; a tap elsewhere does nothing.
  if (state.townChoosing) {
    const picked = townAtScreenPoint(screen);
    if (picked) chooseTown(picked.slug);
    return;
  }

  // On a walk, a tap on one of its numbered pins opens that stop (its route, its pin highlighted), never the place beside it.
  if (typeof walkScreen === "function" && walkScreen() && typeof walkStopAtScreenPoint === "function") {
    const pinHit = typeof walkJourneyPinAtScreenPoint === "function" ? walkJourneyPinAtScreenPoint(screen) : null;
    if (pinHit && pinHit.kind === "checkpoint") { walkOpenCheckpoint(pinHit.cp.order); return; }
    const stopHit = pinHit ? pinHit.stopIndex : walkStopAtScreenPoint(screen);
    if (stopHit >= 0) { walkSelectStop(stopHit); return; }
  }

  // A marker still visibly fading out under a programmatic move is not open ground: swallow the tap
  // rather than let it relocate the Nearby view out from under the move already in flight.
  if (tapLandsOnFrozenPaintedMarker(screen)) return;
  // Community: a tap that began while the marks were hidden for a camera glide or zoom gesture does nothing,
  // rather than moving the Nearby view or selecting a road under the zoom the previous tap started.
  if (communityScreenOpen() && tapStartedWhileMarkersPaused()) return;

  const userLabelWasVisible = state.userLabelVisible;
  state.userLabelVisible = false;

  // Tapping a multi-item group marker -- one category or several alike --
  // behaves like tapping open ground on that spot: the group becomes the Nearby browse anchor,
  // sized to cover it, and the Nearby list updates to show what's inside. See
  // focusNearbyOnClusterGroup (js/nav.js).
  //
  // Checked regardless of state.selected: a cluster badge can sit in front of (and partly
  // over) an already-selected item's pin, e.g. after selecting one tree and then tapping a
  // nearby mega cluster to browse the rest. Gating this on "nothing selected" used to send that
  // tap straight to findHit below, which then matched the selected item's own pin sitting behind
  // the badge instead of expanding the cluster the tap visibly landed on.
  const cluster = findClusterHit(screen);
  // The Community screen keeps its place: a group of marks is zoomed in on, never browsed as a Nearby group.
  if (cluster && communityScreenOpen()) {
    zoomToCommunityCluster(cluster);
    return;
  }
  if (cluster && state.searchScreenOpen && !pinDrawnOverCluster(screen, cluster)) {
    searchMapTakenByReader();
    if (pinsNeverPart(cluster)) pinSpreadOwn(cluster);
    else zoomToCommunityCluster(cluster);
    appHaptic("select");
    return;
  }
  if (cluster && !pinDrawnOverCluster(screen, cluster)) {
    let capturedOrigin = null;
    if (state.selected) {
      // The origin is read as drawn before the selection clears (the basis flips with it); the cluster focus
      // slides from there with its one Nearby slide -- see clearSelectionForNearbyIfSelected (js/nav.js).
      capturedOrigin = clearSelectionForNearbyIfSelected();
      syncHashFromSelection();
    }
    if (focusNearbyOnClusterGroup(cluster, { capturedOrigin })) {
      requestDraw();
      return;
    }
  }

  const world = screenToWorld(screen.x, screen.y);
  const geometryHit = findHit(screen, world);
  const foregroundPinTypes = ["tree", "town-tree", "addedtree", "cow", "landmark", SEARCH_MARKER_TYPE];
  // The Walks filter's walking lines (drawn only on the overview): a tap on one opens that walk. A pin under the finger wins
  // (a place on the line opens as a place, and a group above was already handled); roads and paths under the line do not.
  if (!foregroundPinTypes.includes(geometryHit.type) && !(state.searchScreenOpen && searchUsesOwnPins())) {
    const walkLine = typeof walkStartAtScreenPoint === "function" ? walkStartAtScreenPoint(screen) : null;
    if (walkLine) { openWalk(walkLine.id); return; }
  }
  // The puck is painted before pins. A pin that overlaps the puck therefore owns the tap; only
  // an otherwise open tap on the puck toggles its optional label.
  if (userLocationHit(screen) && !foregroundPinTypes.includes(geometryHit.type)) {
    state.userLabelVisible = !userLabelWasVisible;
    requestDraw();
    return;
  }
  const lonLat = unprojectPoint(world);
  // Pins and drawn lines are the primary targets. A label's generous touch padding is only a
  // fallback for the text itself, so tapping a tree/pin that happens to sit beside a label keeps
  // selecting the visible pin rather than the label's feature.
  const hit = geometryHit.type !== "none"
    ? geometryHit
    : findMapLabelHit(screen) || geometryHit;

  // Only something with a place of its own opens: a pin, a waymarked trail, or a label. A tap on anything else (ground, a
  // road, a railway) does nothing at all, as on other maps: the browse spot is set by a long press (setBrowseSpotFromPress).
  const isPinHit = ["tree", "town-tree", "addedtree", "cow", "landmark", SEARCH_MARKER_TYPE].includes(hit.type);
  // The Walks chip's route lines (Nearby only): a tap on a line opens that walk, but a pin under the finger always wins.
  const walkOnLine = !isPinHit && !(state.searchScreenOpen && searchUsesOwnPins()) && typeof walkStartAtScreenPoint === "function" ? walkStartAtScreenPoint(screen) : null;
  if (walkOnLine) { openWalk(walkOnLine.id); return; }
  const fromLabel = geometryHit.type === "none" && hit.type !== "none";
  if (!isPinHit && !["water", "environment", "path"].includes(hit.type) && !fromLabel) {
    // It leaves a failed boot's error for Nearby, so the reader is not held on it.
    if (els.inspectorBody.querySelector("[data-boot-reload]")) focusNearbyOnMapPoint(lonLat, world);
    // And it folds a spread group, which leaves the group as a drag does: nothing moves, and the list and anchor bar stop speaking of it.
    else if (pinSpreadShown()) {
      exitClusterExpansion({ forgetInHistory: true });
      // The camera is the reader's, as after a wheel step: the radius given back does not refit it on the next fix.
      markMapMovedAway();
      if (mapTakesGesturesAsFreePan()) {
        beginFreePan();
        schedulePanSettle();
      }
      selectOverview(false);
      updateNearbyAnchorBar();
      requestDraw();
    }
    return "ground";
  }
  openMapHit(hit);
}

// What a tap on a pin or a line of the map does: its place opens.
function openMapHit(hit) {
  // A visible Search result pin and its result row must open through the same route.
  // This also covers a member of a spread group and restores the Search camera on Back.
  if (state.searchScreenOpen) {
    if (hit.type === SEARCH_MARKER_TYPE) {
      const result = hit.item.result;
      if (state.searchHighlightResults.some(r => r.type === result.type && r.key === result.key)) {
        appHaptic("select");
        openSearchResult(result.type, result.key);
      }
      return;
    }
    const result = state.searchHighlightResults.find((r) => r.type === hit.type && r.item === hit.item);
    if (result) {
      appHaptic("select");
      openSearchResult(result.type, result.key);
      return;
    }
    // The ordinary base-map labels and lines are still context, not hidden Search results.
    // Tapping one cannot silently replace the query with an unrelated place.
    if (searchUsesOwnPins()) return;
  }
  state.clusterZoomed = false;
  appHaptic("select");
  // The group this pick belongs to: the one just expanded, or the one the current selection came
  // from (a list pick from its place panel). A place outside it ends the group context.
  const pickGroup = state.clusterExpanded || selectionClusterGroup();
  exitClusterExpansion();
  state.selectionCluster = clusterGroupHasItem(pickGroup, hit.item) ? pickGroup : null;
  // A real selection replaces the Nearby view entirely, so any custom browse point -- and its
  // map dot (drawNearbyAnchorMarker, js/renderer.js) -- goes back to the user's own location
  // rather than lingering for whenever Nearby is next shown.
  springInspectorBack({ reframe: false });
  // Before state.selected changes below -- see startCameraOriginTransition (js/app.js).
  startCameraOriginTransition(hit);
  state.nearbyAnchor = null;
  if (hit.type === "tree") {
    state.selected = { type: "tree", item: hit.item };
    syncHashFromSelection();
    showPicked((item) => showTreeDetails(item, distanceFromUser(item), "Tree record"));
  } else if (hit.type === "addedtree") {
    state.selected = { type: "addedtree", item: hit.item };
    syncHashFromSelection();
    showPicked((item) => showAddedTreeDetails(item));
  } else if (hit.type === "town-tree") {
    state.selected = { type: "town-tree", item: hit.item };
    syncHashFromSelection();
    showPicked((item) => showTownTreeDetails(item, distanceFromUser(item)));
  } else if (hit.type === "cow") {
    state.selected = { type: "cow", item: hit.item };
    syncHashFromSelection();
    showPicked((item) => showCowDetails(item, distanceFromUser(item)));
  } else if (hit.type === "landmark") {
    state.selected = { type: "landmark", item: hit.item };
    syncHashFromSelection();
    showPicked((item) => showLandmarkDetails(item, distanceFromUser(item)));
  } else if (hit.type === "water") {
    state.selected = { type: "water", item: hit.item };
    syncHashFromSelection();
    showWaterDetails(hit.item, distanceFromUser(hit.item));
    startCompassNavigation();
    zoomToSelection();
  } else if (hit.type === "environment") {
    state.selected = { type: "environment", item: hit.item };
    syncHashFromSelection();
    showEnvironmentDetails(hit.item);
    startCompassNavigation();
    zoomToSelection();
  } else if (hit.type === "road") {
    state.selected = { type: "road", item: hit.item };
    syncHashFromSelection();
    const distance = distanceFromUserToRoad(hit.item);
    showRoadDetails(hit.item, distance);
    startCompassNavigation();
    zoomToSelection();
  } else if (hit.type === "path") {
    state.selected = { type: "path", item: hit.item };
    syncHashFromSelection();
    const distance = distanceFromUserToPath(hit.item);
    showPathDetails(hit.item, distance);
    startCompassNavigation();
    zoomToSelection();
  } else if (hit.type === "railway") {
    state.selected = { type: "railway", item: hit.item };
    syncHashFromSelection();
    showRailwayDetails(hit.item);
    updateCompassOverlay();
  } else {
    return;
  }
  if (hit.type && hit.item && typeof trackClick === "function") {
    trackSelectionClick(hit.type, hit.item, "map");
  }
  requestDraw();
}

function trackSelectionClick(itemType, item, source) {
  if (typeof trackGaItemSelected === "function") trackGaItemSelected(itemType, item, source);
  if (typeof trackClick !== "function") return;
  const uLat = state.userLocation?.latitude ?? null;
  const uLng = state.userLocation?.longitude ?? null;
  trackClick(itemType, item, uLat, uLng, source);
}

// handleMapClick asks for the same marker layout twice: once to give a group face priority, then
// again to keep group members out of ordinary pin hit-testing. Reuse that synchronous layout while
// the camera and data cannot change between the two calls.
let _hitTestMarkerCache = null;
function mapMarkersForHit(toScreen, tilted) {
  if (_hitTestMarkerCache && _hitTestMarkerCache.toScreen === toScreen
      && _hitTestMarkerCache.tilted === tilted) return _hitTestMarkerCache.markers;
  const markers = buildActiveMapMarkers(toScreen, tilted);
  _hitTestMarkerCache = { toScreen, tilted, markers };
  return markers;
}

// The projection the pins are drawn through now, and whether each is drawn at its own scale (js/renderer.js): the flat map's, a
// turned or tilted one's, or that of the raised town of the 3D Places map.
function pinProjection() {
  if (typeof placesMapPinned === "function" && placesMapPinned()) return { toScreen: placesMapToScreen, tilted: true, raised: true };
  if (tiltActive()) return { toScreen: worldToScreenForOverlayTilted, tilted: true };
  return nearbyHeadingUpActive() ? { toScreen: worldToScreenForOverlay, tilted: true } : { toScreen: worldToScreen, tilted: false };
}

// The nearest lone pin of those painted that a tap reaches, a place before a cow, a cow before a tree, and those before water, as below.
const CROWD_PIN_ORDER = { landmark: 0, cow: 1, tree: 2, "town-tree": 2, water: 3 };
function crowdPinHit(markers, distanceTo, reach) {
  let best = null;
  for (const { items, itemType, screenPt } of markers) {
    if (items.length !== 1 || !(itemType in CROWD_PIN_ORDER)) continue;
    const distance = distanceTo(screenPt, items[0]);
    if (!(distance < reach(items[0]))) continue;
    const before = best ? CROWD_PIN_ORDER[itemType] - CROWD_PIN_ORDER[best.type] : -1;
    if (before < 0 || (before === 0 && distance < best.distance)) best = { type: itemType, item: items[0], distance };
  }
  return best || { type: "none" };
}

function findHit(screen, world) {
  const dpr = pixelRatio();
  const mapScale = mapEmojiScale();
  const { toScreen, tilted, raised } = pinProjection();
  // Compact pin head: half-width R*1.2, half-height R; centre R*1.3 above the tip.
  // Unselected pins drive overview taps; use MAP_ICON_SCALE_UNSELECTED for accurate centering.
  const pinScaleFor = item => tilted ? mapMarkerPinScale(item, true) : mapScale;
  const pinDistance = (point, item) => {
    const iconSize = MAP_PNG_ICON_SIZE * dpr * pinScaleFor(item) * MAP_ICON_SCALE_UNSELECTED;
    const pinYOffset = iconSize * 0.416; // R * 1.3 = head centre above tip
    // The pin's own pointer counts as the pin: a tap anywhere from the head's centre down to the tip is
    // dead centre vertically, so tapping exactly on the anchor point never lands one float rounding
    // outside the (strict) hit radius.
    const belowHead = screen.y - (point.y - pinYOffset);
    const dy = belowHead >= 0 && belowHead <= pinYOffset + 0.5 ? 0 : Math.abs(belowHead);
    return Math.max(Math.abs(point.x - screen.x), dy);
  };

  // Only pins that are actually on screen are tappable: hit testing asks the renderer's own
  // "is this drawn?" predicate rather than sweeping the raw datasets. Tapping something
  // invisible could otherwise select it -- and with tens of thousands of trees in the register
  // against the ~60 the map draws, that was frequent enough to defeat the rule that a tap on
  // open ground moves the Nearby browse origin (handleMapClick). It covers all three cases the
  // renderer already distinguishes: outside the nearby set, hidden by an expanded group, and
  // hidden because a location is selected (where only the selected pin itself is drawn -- so
  // that one stays tappable, and tapping anywhere else near it is open ground).
  const iconLookup = activeIconLookup();
  // Of the thousands of places on a raised town only the few that are painted as pins of their own are looked at.
  if (raised && crowdedLookup(iconLookup)) {
    const markers = mapMarkersForHit(toScreen, tilted);
    _hitTestMarkerCache = null;
    return crowdPinHit(markers, pinDistance, (item) => mapMarkerPinHitRadius(dpr, pinScaleFor(item)));
  }
  const markerByItem = new Map();
  for (const marker of mapMarkersForHit(toScreen, tilted)) {
    for (const item of marker.items) markerByItem.set(item, marker);
  }
  _hitTestMarkerCache = null;
  const selectedItem = hasRealSelection() ? state.selected.item : null;
  // Community screen: a lone community mark opens the location it stands for, like a Nearby pin tap.
  if (communityScreenOpen() && typeof communityMarkLocation === "function") {
    let bestMark = null;
    for (const mark of iconLookup[COMMUNITY_MARKER_TYPE] || []) {
      const marker = markerByItem.get(mark);
      if (!marker || marker.items.length !== 1) continue;
      const distance = pinDistance(toScreen(mark.point), mark);
      if (distance >= mapMarkerPinHitRadius(dpr, pinScaleFor(mark))) continue;
      if (bestMark && distance >= bestMark.distance) continue;
      const location = communityMarkLocation(mark);
      if (location) bestMark = { ...location, distance };
    }
    if (bestMark) return bestMark;
  }
  // A Search-only route/area start is a real painted pin, not the unhighlighted line
  // underneath it. Grouped starts are handled by findClusterHit as usual.
  if (state.searchScreenOpen) {
    let best = null;
    for (const item of iconLookup[SEARCH_MARKER_TYPE] || []) {
      const marker = markerByItem.get(item);
      if (!marker || marker.items.length !== 1) continue;
      const distance = pinDistance(toScreen(item.point), item);
      if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(item)) && (!best || distance < best.distance)) best = { type: SEARCH_MARKER_TYPE, item, distance };
    }
    if (best) return best;
  }
  function isTappablePin(type, item) {
    const marker = markerByItem.get(item);
    if (item === selectedItem) return true;
    return shouldDrawMapIcon(type, item, iconLookup) && marker && marker.items.length === 1;
  }

  let bestPlace = null;
  for (const place of state.landmarks) {
    if (!isTappablePin("landmark", place)) continue;
    const opacity = markerOpacityFor("landmark", place);
    if (opacity < 0.5) continue;
    const point = toScreen(place.point);
    const distance = pinDistance(point, place);
    if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(place)) && (!bestPlace || distance < bestPlace.distance)) {
      bestPlace = { type: "landmark", item: place, distance };
    }
  }
  if (bestPlace) return bestPlace;

  let bestCow = null;
  for (const cow of state.cows) {
    if (!isTappablePin("cow", cow)) continue;
    const opacity = markerOpacityFor("cow", cow);
    if (opacity < 0.5) continue;
    const point = toScreen(cow.point);
    const distance = pinDistance(point, cow);
    if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(cow)) && (!bestCow || distance < bestCow.distance)) {
      bestCow = { type: "cow", item: cow, distance };
    }
  }
  if (bestCow) return bestCow;

  let bestTree = null;
  for (const tree of state.trees) {
    if (!isTappablePin("tree", tree)) continue;
    const point = toScreen(tree.point);
    if (!isNearCanvas(point, 20 * dpr)) continue;
    const distance = pinDistance(point, tree);
    if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(tree)) && (!bestTree || distance < bestTree.distance)) {
      bestTree = { type: "tree", item: tree, distance };
    }
  }
  for (const tree of state.townTrees) {
    if (!isTappablePin("town-tree", tree)) continue;
    const point = toScreen(tree.point);
    if (!isNearCanvas(point, 20 * dpr)) continue;
    const distance = pinDistance(point, tree);
    if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(tree)) && (!bestTree || distance < bestTree.distance)) {
      bestTree = { type: "town-tree", item: tree, distance };
    }
  }
  if (bestTree) return bestTree;

  let bestWater = null;
  for (const water of state.waterFeatures) {
    if (!isTappablePin("water", water)) continue;
    const point = toScreen(water.point);
    const distance = pinDistance(point, water);
    if (distance < mapMarkerPinHitRadius(dpr, pinScaleFor(water)) && (!bestWater || distance < bestWater.distance)) {
      bestWater = { type: "water", item: water, distance };
    }
  }
  if (bestWater) return bestWater;
  // The streets and paths of the raised 3D town are its own: only the pins on it are the app's.
  if (raised) return { type: "none" };

  let bestPath = null;
  const pathClickRadius = 12 * dpr;
  for (const path of state.paths) {
    // Not gated on isTappablePin: a waymarked trail is hit-tested along its whole drawn line,
    // and that line is terrain -- drawn whatever the nearby set, group, or selection happens to
    // be, exactly like a street. Only its pin comes and goes.
    if (!isWaymarkedTrail(path)) continue;
    if (path.bbox) {
      const margin = pathClickRadius * 2;
      const worldMargin = margin / state.viewport.scale;
      if (world.x < path.bbox.minX - worldMargin || world.x > path.bbox.maxX + worldMargin) continue;
      if (world.y < path.bbox.minY - worldMargin || world.y > path.bbox.maxY + worldMargin) continue;
    }

    for (const segment of path.segments) {
      for (let i = 1; i < segment.length; i += 1) {
        const p1 = worldToScreen(segment[i - 1]);
        const p2 = worldToScreen(segment[i]);
        const dist = distanceToSegment(screen.x, screen.y, p1.x, p1.y, p2.x, p2.y);
        if (dist < pathClickRadius && (!bestPath || dist < bestPath.distance)) {
          bestPath = { type: "path", item: path, distance: dist };
        }
      }
    }
  }
  if (bestPath) return bestPath;

  let bestRoad = null;
  const roadClickRadius = 12 * dpr;
  for (const road of state.roads) {
    if (road.bbox) {
      const margin = roadClickRadius * 2;
      const worldMargin = margin / state.viewport.scale;
      if (world.x < road.bbox.minX - worldMargin || world.x > road.bbox.maxX + worldMargin) continue;
      if (world.y < road.bbox.minY - worldMargin || world.y > road.bbox.maxY + worldMargin) continue;
    }

    for (const segment of road.segments) {
      for (let i = 1; i < segment.length; i++) {
        const p1 = worldToScreen(segment[i - 1]);
        const p2 = worldToScreen(segment[i]);
        const dist = distanceToSegment(screen.x, screen.y, p1.x, p1.y, p2.x, p2.y);
        if (dist < roadClickRadius && (!bestRoad || dist < bestRoad.distance)) {
          bestRoad = { type: "road", item: road, distance: dist };
        }
      }
    }
  }
  if (bestRoad) return bestRoad;

  let bestRailway = null;
  const railwayClickRadius = 15 * dpr;
  for (const envFeature of state.environmentFeatures) {
    const props = envFeature.properties || {};
    if (props.featureType !== "railway") continue;
    if (!envFeature.geometry || envFeature.geometry.type !== "LineString") continue;

    const coords = envFeature.geometry.coordinates || [];
    for (let i = 1; i < coords.length; i++) {
      const p1World = projectLonLat(coords[i - 1][0], coords[i - 1][1]);
      const p2World = projectLonLat(coords[i][0], coords[i][1]);
      const p1 = worldToScreen(p1World);
      const p2 = worldToScreen(p2World);
      const dist = distanceToSegment(screen.x, screen.y, p1.x, p1.y, p2.x, p2.y);
      if (dist < railwayClickRadius && (!bestRailway || dist < bestRailway.distance)) {
        bestRailway = { type: "railway", item: envFeature, distance: dist };
      }
    }
  }
  if (bestRailway) return bestRailway;

  // Background polygons (forest, nature designations, water bodies) are deliberately not
  // hit-tested: a tap inside one is a tap on open ground, which relocates the Nearby browse
  // origin instead of selecting the polygon (see handleMapClick).
  return { type: "none" };
}

// The lone pin under the tap that is painted over `cluster`'s face, or null. Markers paint in ascending
// screen Y (drawMapMarkers), so a pin whose anchor is lower on screen than the badge's anchor is drawn
// after it, on top: what the reader sees is that pin, so the tap opens it. A pin painted before the badge
// (higher on screen) is under the badge's face and the badge keeps the tap, as does a badge face away from
// every pin. Ties keep the badge, matching the stable paint order.
function pinDrawnOverCluster(screen, cluster) {
  const hit = findHit(screen, screenToWorld(screen.x, screen.y));
  if (!hit || hit.type === "none" || (!MARKER_TYPES.includes(hit.type) && hit.type !== SEARCH_MARKER_TYPE) || !hit.item || !hit.item.point) return null;
  return pinProjection().toScreen(hit.item.point).y > cluster.screenPt.y ? hit : null;
}

// The group marker under the tap, or null (a lone pin, or open ground). Built by the same pass
// the renderer draws from (buildMapMarkers, js/renderer.js), so a drawn group is a tappable group;
// a group beats any lone pin under it (this runs before findHit), and where two group faces overlap
// the marker lower on screen is the one drawn on top, so it wins the tap.
function findClusterHit(screen) {
  const dpr = pixelRatio();
  const isTilted = tiltActive();
  const { toScreen, tilted } = pinProjection();
  let hit = null;
  for (const marker of mapMarkersForHit(toScreen, tilted)) {
    if (marker.items.length < 2) continue;
    const scale = isTilted ? Math.max(0.65, tiltPinScale(marker.worldPt)) : 1;
    if (!clusterBadgeContains(screen, marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr, scale)) continue;
    if (!hit || marker.screenPt.y > hit.screenPt.y) hit = marker;
  }
  if (hit) _hitTestMarkerCache = null;
  return hit;
}

// --- Detail views ---

// A few dated events in the Forest's story, for the one quiet line beside a tree's estimated age. Generic app
// copy, not a place fact. Listed oldest first.
const TREE_HISTORY_EVENTS = [
  { year: 1215, text: "Magna Carta was sealed in 1215" },
  { year: 1543, text: "Henry VIII's hunting lodge at Chingford was built in 1543" },
  { year: 1588, text: "the Spanish Armada sailed in 1588" },
  { year: 1666, text: "London burned in the Great Fire of 1666" },
  { year: 1805, text: "the Battle of Trafalgar was fought in 1805" },
  { year: 1837, text: "Queen Victoria came to the throne in 1837" },
  { year: 1878, text: "the Epping Forest Act saved the Forest for the public in 1878" },
  { year: 1882, text: "Queen Victoria declared the Forest open to the public in 1882", monarch: "Queen Victoria", sameMonarchText: "she declared the Forest open to the public in 1882" },
];
// Who reigned from each year (inclusive), oldest first. Generic app copy. `phrase` completes "Probably took root ...".
// `icon` is the registry name of the illustration for that reign's history card.
const TREE_HISTORY_REIGNS = [
  [1042, "Edward the Confessor", null, "monarch-edward-the-confessor"], [1066, "William I", null, "monarch-william-i"], [1087, "William II", null, "monarch-william-ii"], [1100, "Henry I", null, "monarch-henry-i"], [1135, "Stephen", null, "monarch-stephen"],
  [1154, "Henry II", null, "monarch-henry-ii"], [1189, "Richard I", null, "monarch-richard-i"], [1199, "King John", null, "monarch-king-john"], [1216, "Henry III", null, "monarch-henry-iii"],
  [1272, "Edward I", null, "monarch-edward-i"], [1307, "Edward II", null, "monarch-edward-ii"], [1327, "Edward III", null, "monarch-edward-iii"], [1377, "Richard II", null, "monarch-richard-ii"],
  [1399, "Henry IV", null, "monarch-henry-iv"], [1413, "Henry V", null, "monarch-henry-v"], [1422, "Henry VI", null, "monarch-henry-vi"], [1461, "Edward IV", null, "monarch-edward-iv"],
  [1483, "Richard III", null, "monarch-richard-iii"], [1485, "Henry VII", null, "monarch-henry-vii"], [1509, "Henry VIII", null, "monarch-henry-viii"], [1547, "Edward VI", null, "monarch-edward-vi"],
  [1553, "Mary I", null, "monarch-mary-i"], [1558, "Elizabeth I", null, "monarch-elizabeth-i"], [1603, "James I", null, "monarch-james-i"], [1625, "Charles I", null, "monarch-charles-i"],
  [1649, null, "during the Commonwealth, when England had no monarch", "monarch-oliver-cromwell"], [1660, "Charles II", null, "monarch-charles-ii"], [1685, "James II", null, "monarch-james-ii"], [1689, "William III and Mary II", "in the reign of William III and Mary II", "monarch-william-iii-mary-ii"],
  [1702, "Queen Anne", null, "monarch-anne"], [1714, "George I", null, "monarch-george-i"], [1727, "George II", null, "monarch-george-ii"], [1760, "George III", null, "monarch-george-iii"],
  [1820, "George IV", null, "monarch-george-iv"], [1830, "William IV", null, "monarch-william-iv"], [1837, "Queen Victoria", null, "monarch-queen-victoria"], [1901, "Edward VII", null, "monarch-edward-vii"],
  [1910, "George V", null, "monarch-george-v"], [1936, "George VI", null, "monarch-george-vi"], [1952, "Elizabeth II", null, "monarch-elizabeth-ii"], [2022, "Charles III", null, "monarch-charles-iii"],
].reduce((rows, [year, monarch, phrase, icon]) => {
  rows.push({ year, monarch, phrase: phrase || `in ${monarch}'s reign`, icon });
  return rows;
}, []);
const TREE_HISTORY_EVENT_ONLY_ICON = "history";

// The reign a year falls in: { phrase, icon } (phrase reads "in Queen Victoria's reign"), or null before the table
// starts in 1042. The one table behind a tree's history card and a place's era badge.
function reignForYear(year) {
  if (year == null || !Number.isFinite(Number(year))) return null;
  const reign = TREE_HISTORY_REIGNS.filter((r) => r.year <= Number(year)).pop();
  return reign ? { phrase: reign.phrase, icon: reign.icon, monarch: reign.monarch } : null;
}
const TREE_HISTORY_MARGIN_YEARS = 5; // an event this close to the estimated start is too uncertain to claim

// The first year out of an estimate such as "~250 years (c.1775)", or null.
function treeHistoryStartYear(ageText) {
  const match = String(ageText == null ? "" : ageText).match(/\(c\.(-?\d+)\)/);
  return match ? Number(match[1]) : null;
}

// One sentence for a tree's estimated first year: who reigned then ("Probably took root in Queen Victoria's reign")
// and the nearest event at least TREE_HISTORY_MARGIN_YEARS after it (", and was already growing when ...").
// Before the reign table starts it is the event alone ("Probably already growing when ..."). Returns the sentence and
// the icon registry name for that same reign, or null when there is no estimate or nothing to say, so the picture
// and the sentence can never disagree.
function treeHistory(startYear) {
  if (startYear == null || !Number.isFinite(Number(startYear))) return null;
  const year = Number(startYear);
  const event = TREE_HISTORY_EVENTS.find((e) => e.year >= year + TREE_HISTORY_MARGIN_YEARS);
  const reign = reignForYear(year);
  if (!reign) return event ? { line: `Probably already growing when ${event.text}.`, icon: TREE_HISTORY_EVENT_ONLY_ICON } : null;
  const eventText = event && event.monarch && event.monarch === reign.monarch ? event.sameMonarchText : event && event.text;
  return { line: `Probably took root ${reign.phrase}${eventText ? `, and was already growing when ${eventText}` : ""}.`, icon: reign.icon };
}

function treeHistoryLine(startYear) {
  const history = treeHistory(startYear);
  return history ? history.line : "";
}

// The history card's picture: a monarch's portrait sits in a badge (the wrapper draws the disc and ring, the image is masked to it).
function treeHistoryPictureHtml(icon) {
  if (!String(icon).startsWith("monarch-")) return appIconHtml(icon, "tree-history-icon");
  return `<span class="tree-history-badge"><span class="tree-history-disc"></span><span class="tree-history-shine"></span><span class="tree-history-ring"></span><span class="tree-history-clip">${appIconHtml(icon, "tree-history-icon tree-history-portrait")}</span></span>`;
}

// The story card a tree and a place share: rows of term over value on top, then the history sentence and its picture. `rowsHtml`
// is the <dl>'s content, `history` { line, icon } or null.
function storyCardHtml(rowsHtml, history, extraClass = "") {
  const historyHtml = history
    ? `<div class="tree-history"><p>${escapeHtml(history.line)}</p>${treeHistoryPictureHtml(history.icon)}</div>` : "";
  return `<div class="tree-measurement-story${extraClass}"><div class="tree-measurements"><dl>${rowsHtml}</dl></div>${historyHtml}</div>`;
}

// What a place's sourced era says: { year, line, icon } or null. Only a sourced year (or ancient: true) shows anything;
// an era with no reliable year, or none at all, shows nothing (never a guess). The year is when the connection began.
function placeEraHistory(place) {
  const era = place && place.era;
  if (!era || typeof era !== "object") return null;
  if (era.ancient === true) return { year: "Before 1066", line: "Ancient site.", icon: TREE_HISTORY_EVENT_ONLY_ICON };
  const year = Number(era.year);
  if (era.year == null || !Number.isInteger(year) || year < 1) return null;
  const reign = year < 1066 ? null : reignForYear(year); // before 1066 a place shows the history scroll
  const line = reign ? `${reign.phrase.charAt(0).toUpperCase()}${reign.phrase.slice(1)}.` : "Before the Norman Conquest.";
  return { year: String(year), line, icon: reign ? reign.icon : TREE_HISTORY_EVENT_ONLY_ICON };
}

function placeEraHtml(place) {
  const history = placeEraHistory(place);
  return history ? storyCardHtml(`<div class="row"><dt>From</dt><dd>${escapeHtml(history.year)}</dd></div>`, history, " place-era") : "";
}

// The recorded form read for people: the register spells it "Veteran Pollard", "Veteran_Pollard", "Veteran _ Multistem_pollard"
// and "V_ Multistem_pollard", so underscores read as spaces, the Veteran prefix goes (the subtitle already says "Veteran tree")
// and the first letter is capitalised. Empty when nothing is left.
function treeFormLabel(treeForm) {
  const text = String(treeForm || "").replace(/_/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:veteran|v)\b\s*/i, "").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
}

// The age and girth card with the monarch history badge, from rows of [label, value]. The row labelled "Estimated age" carries the
// "(c.YYYY)" year the history sentence rests on. Shared by veteran trees and town trees (js/town-trees.js).
// How an age is worked out, shown from a question-mark button beside "Estimated age" on every tree that has one. Each button opens its own
// native modal dialog (the top layer, so no clipping), which closes with its Close button or Escape and returns focus to the button.
// The first paragraph depends on what the record holds: a town tree has a trunk size (its card labels the girth an estimate), a
// veteran record holds the girth itself.
const TOWN_TREE_GIRTH_INFO = "Girth is the distance around the trunk. The record gives a trunk size, which we treat as the width across it, and the girth is worked out from that width. The source does not say how the trunk was measured.";
const VETERAN_TREE_GIRTH_INFO = "Girth is the distance around the trunk, as recorded in the veteran tree register.";
const TREE_AGE_INFO_PARAGRAPHS = [
  "Age is that girth divided by a typical yearly growth rate for the species, so it is an estimate, not a count of rings.",
  "Where the record says when the girth was measured, the years since then are added, because the tree keeps growing. Without a measurement date, the age is labelled “at today’s girth”.",
];
let treeAgeInfoCount = 0;

function treeAgeInfoButtonHtml(girthInfo) {
  const id = `tree-age-info-${++treeAgeInfoCount}`;
  const paragraphs = [girthInfo, ...TREE_AGE_INFO_PARAGRAPHS].map((text) => `<p>${escapeHtml(text)}</p>`).join("");
  return `<button type="button" class="tree-age-info-button" aria-label="How we work out age and girth" aria-haspopup="dialog" aria-controls="${id}" data-tree-age-info><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.2"/></svg></button>`
    + `<dialog class="tree-age-info" id="${id}" aria-labelledby="${id}-title"><div class="tree-age-info-grab" aria-hidden="true"></div><div class="tree-age-info-inner"><div class="tree-age-info-head"><span class="tree-age-info-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.2"/></svg></span><h3 class="tree-age-info-title" id="${id}-title">How we work out age and girth</h3></div>${paragraphs}<form method="dialog"><button class="button button-ghost tree-age-info-close">Close</button></form></div></dialog>`;
}

document.addEventListener("click", (event) => {
  const button = event.target && event.target.closest ? event.target.closest("[data-tree-age-info]") : null;
  if (!button) return;
  // The hook carries no id, so a redraw in place finds the same button again and keeps focus on it; its dialog is the next node.
  const dialog = button.nextElementSibling;
  if (dialog && typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
});

function treeMeasurementStoryHtml(rows) {
  const measurementRows = rows.filter(([, value]) => value != null && value !== "");
  if (!measurementRows.length) return "";
  const girthInfo = measurementRows.some(([name]) => name === "Girth (estimate)") ? TOWN_TREE_GIRTH_INFO : VETERAN_TREE_GIRTH_INFO;
  const rowsHtml = measurementRows.map(([name, value]) => {
    const age = name === "Estimated age" && String(value).match(/^(.*?)( at today’s girth)? (\(c\.-?\d+\))$/);
    const shown = age
      ? `<span class="tree-age-value"><span class="tree-age-number">${escapeHtml(age[1].replace(/ years$/, ""))}</span><span class="tree-measurement-unit"> years${age[2] ? " at today’s girth" : ""}</span></span> <small>${escapeHtml(age[3])}</small>`
      : escapeHtml(displayValue(value));
    const trigger = name === "Estimated age" ? treeAgeInfoButtonHtml(girthInfo) : "";
    return `<div class="row"><dt>${escapeHtml(name)}${trigger}</dt><dd>${shown}</dd></div>`;
  }).join("");
  const ageRow = measurementRows.find(([name]) => name === "Estimated age");
  const history = ageRow ? treeHistory(treeHistoryStartYear(ageRow[1])) : null;
  return storyCardHtml(rowsHtml, history);
}

// The recorded facts under that card (who maintains the tree, sizes, preservation order), in the comments' row style.
function treeRecordRowsHtml(rows) {
  const present = rows.filter(([, value]) => value != null && value !== "");
  return present.length ? `<div class="tree-comments">${detailsHtml(present)}</div>` : "";
}

// Who maintains the veteran register's trees.
const VETERAN_TREE_MAINTAINER = "City of London Corporation";

// The tree's own facts, built once for the tree page (showTreeDetails) and a veteran-tree checkpoint's panel (walkCheckpointTreeHtml,
// js/app.js), so a tree reads the same wherever it is opened. `summary` is the tag number and status; `story` the age and girth card with
// the monarch history badge, then the register's comments; `technical` the Technical data disclosure.
function treeDetailParts(tree) {
  const estimatedAge = estimateTreeAgeFromGirth(tree);
  const primaryRows = [
    ["Estimated age", estimatedAge],
    ["Girth", Number(tree.girthMetres) > 0 ? `${tree.girthMetres}m` : null],
  ];
  const tag = treeTagLabel(tree);
  const tagHtml = `<div class="row tree-tag${tag == null ? " tree-tag--missing" : ""}"><dt>Tag number</dt><dd>${tag == null ? "No tag recorded" : treeTagPlateHtml(tag, { treeKey: treeHashKey(tree) })}</dd></div>`;
  const status = String(tree.status || "").trim().toLowerCase();
  const statusIcon = status === "alive" ? appIconHtml("tree", "tree-status-icon")
    : status === "dead" ? appIconHtml("tree-dead", "tree-status-icon") : "";
  const statusHtml = tree.status != null && tree.status !== ""
    ? `<div class="row tree-status"><dt>Status</dt><dd><span>${escapeHtml(displayValue(tree.status))}</span>${statusIcon}</dd></div>` : "";
  const commentsHtml = tree.comments
    ? `<div class="tree-comments">${detailsHtml([["Comments", tree.comments]])}</div>` : "";
  const measurementStoryHtml = treeMeasurementStoryHtml(primaryRows);
  const maintainerHtml = treeRecordRowsHtml([["Maintained by", VETERAN_TREE_MAINTAINER]]);
  const technicalRows = [
    ["Latin name", tree.latinName],
    ["National tag", tree.nationalDatabaseTagNumber],
    ["GPS date", tree.dateGpsd],
    ["Compartment", tree.compartmentNumber],
    ["Easting", tree.location.britishNationalGrid.easting],
    ["Northing", tree.location.britishNationalGrid.northing],
    ["Record number", tree.recordNumber],
  ].filter(([, value]) => value != null && value !== "");
  return {
    summaryHtml: `<dl class="tree-summary">${tagHtml}${statusHtml}</dl>`,
    storyHtml: `${measurementStoryHtml}${maintainerHtml}${commentsHtml}`,
    maintainerHtml,
    commentsHtml,
    measurementStoryHtml,
    technicalHtml: technicalRows.length
      ? `<details class="technical-details"><summary>Technical data</summary>${detailsHtml(technicalRows)}</details>`
      : "",
  };
}

// A tree's facts for a checkpoint's panel: the tree page's tag number, status, age, girth, monarch history badge, comments, named-tree
// story and Technical data. The distance, arrival and community slots need the inspector's live state, so they stay on the tree page.
function treeCheckpointDetailsHtml(tree) {
  // No recorded girth (null, empty or 0): no girth line, and the age that rests on it goes too.
  const girth = Number(tree.girthMetres);
  const parts = treeDetailParts(tree.girthMetres != null && tree.girthMetres !== "" && girth > 0 ? tree : { ...tree, girthMetres: null });
  return `<div class="tree-embedded"><section class="tree-facts" aria-label="Tree facts">${parts.summaryHtml}${parts.commentsHtml}${parts.measurementStoryHtml}${parts.maintainerHtml}</section>${namedTreeDetailsHtml(tree)}${parts.technicalHtml}${namedTreeSourcesHtml(tree)}</div>`;
}

function showTreeDetails(tree, distance, label) {
  // The same tree drawn again (its pin tapped twice) is a redraw, not a navigation: nothing slides.
  const treeKey = `tree:${treeHashKey(tree)}`;
  const redrawOfShownTree = _lastPlaceDrawnKey === treeKey;
  setInspectorSelectionChrome({ emoji: treeSpeciesIconHtml(tree.commonName, tree.latinName, "app-icon title-icon") || appIconHtml("tree", "app-icon title-icon"), showBack: true, keepSlide: redrawOfShownTree });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = treeDisplayName(tree);
  const form = treeFormLabel(tree.treeForm);
  els.inspectorType.textContent = form ? `Veteran tree · ${form} form` : "Veteran tree";
  const parts = treeDetailParts(tree);
  const arrivedPill = arrivedPillHtml();
  const distancePill = arrivedPill || distance != null ? `<span data-live-field="distance">${arrivedPill || walkInfoRouteHtml(distance)}</span>` : "";
  const mapsLink = openInMapsHtml(tree.latitude, tree.longitude, tree.commonName || "Veteran tree");
  const verified = communityVerifiedSlotsHtml(tree);
  const topRow = `<div class="detail-top-row">${distancePill}<span class="detail-top-actions">${verified.pointer}${verified.chip}${mapsLink}${shareLocationHtml()}</span></div>`;
  const namedTreeHtml = namedTreeDetailsHtml(tree);
  const nearbySectionHtml = nearbySectionsSoonHtml({ latitude: tree.latitude, longitude: tree.longitude, name: tree.commonName || null, subfilterKey: "trees" });
  const issueHtml = reportIssueHtml({ type: "Veteran tree", name: treeDisplayName(tree), latitude: tree.latitude, longitude: tree.longitude });
  const namedTreeSources = namedTreeSourcesHtml(tree);
  // Read the tree first; community checks follow the record and stay in the same host as
  // the live verification slots so saved-report updates can still find the header actions.
  const treeVisitEntry = visitLogEnabled() ? readVisitLog()[treeVisitKey(tree)] : null;
  const treeVisitStamp = treeVisitEntry ? visitStampHtml(treeVisitEntry.count, treeVisitEntry.firstAt, { extraHtml: visitEarnLineHtml({ type: "tree", item: tree }) }) : "";
  const visitLogHtml = `<div class="visit-stamp-slot" data-live-field="visit-log" data-visit-count="${treeVisitStamp ? treeVisitEntry.count : 0}"${treeVisitStamp ? "" : " hidden"}>${treeVisitStamp}</div><span class="sr-only" role="status" data-visit-announce></span>`;
  const factsHtml = `<section class="tree-facts" aria-label="Tree facts">${parts.summaryHtml}${topRow}${arrivalSlotHtml()}${verified.detail}${verified.moved}${communityTopSlotHtml(tree)}${parts.storyHtml}</section>`;
  transitionInspectorBody(`<article class="tree-detail">${factsHtml}${placePartOfHtml(tree)}${namedTreeHtml}${communitySectionHtml(tree)}${visitLogHtml}${typeof treePhotosHtml === "function" ? treePhotosHtml(tree) : ""}${typeof treeGuideHtml === "function" ? treeGuideHtml(tree) : ""}<div data-live-nearby>${nearbySectionHtml}</div>${issueHtml}${parts.technicalHtml}${namedTreeSources}</article>`, redrawOfShownTree ? null : routeScreenDirection());
  _lastPlaceDrawnKey = treeKey;
}

function placeDetailTitle(place) {
  const rawName = place && place.name ? String(place.name) : "Local place";
  return rawName.replace(/^blue plaque:\s*/i, "").trim() || rawName;
}

function hasBluePlaqueTitle(place) {
  return /^blue plaque:\s*/i.test(String(place && place.name || ""));
}

// How sure the dataset is of a specific story. Only a legend is a claim whose certainty matters; history,
// film/TV and plain place entries and plaques say nothing. Only a plain level (low, medium, high or a pair
// such as medium-high) shows; a qualified value ("high for X, low for Y") shows nothing, as any one word
// of it would mislead without its qualifiers.
function legendConfidenceText(place) {
  if (!place || place.folkloreCategory !== "legend" || !place.confidence) return null;
  const value = String(place.confidence).trim().toLowerCase();
  if (!/^(low|medium|high)([- ](low|medium|high))?$/.test(value)) return null;
  if (LOW_CONFIDENCE_LEVELS.has(value)) return "Low confidence";
  return `Confidence: ${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

// A low-confidence legend is labelled and the label is explained in plain words. Confidence in the dataset is
// confidence in the link between the story and this spot, not a verdict on whether the story is true.
const LOW_CONFIDENCE_LEVELS = new Set(["low", "low-medium", "low medium", "medium-low", "medium low"]);
const LOW_CONFIDENCE_EXPLANATION = "The story is told about this area, but we are not sure it belongs to this exact spot, so the location is approximate.";
function legendConfidenceExplanation(place) {
  return legendConfidenceText(place) === "Low confidence" ? LOW_CONFIDENCE_EXPLANATION : null;
}

// A History record that is a contested claim or a told tradition must not read as settled fact. The
// dataset has no explicit field, so it is read from the record: a type that calls it a contested claim is
// "Disputed", a name that calls it a tradition is "Tradition". Any other history record shows nothing.
function historyClaimLabel(place) {
  if (!place || place.folkloreCategory !== "history") return null;
  if (/\b(contested|disputed|claim)\b/i.test(String(place.type || ""))) return "Disputed";
  if (/\btradition\b/i.test(String(place.name || ""))) return "Tradition";
  return null;
}

function showLandmarkDetails(place, distance) {
  // Titles use the well-fitted outline, not the Everything card’s natural figure.
  const emoji = COMPACT_WALKING_ICONS.has(placeIconSlug(place))
    ? appIconHtml("walking-large", "app-icon title-icon")
    : landmarkEmoji(place);
  // A redraw of the place already on screen (fresh data arriving) is no navigation: it neither slides nor cuts a slide short.
  const placeKey = placeHashKey(place);
  const redrawOfShownPlace = _lastPlaceDrawnKey === placeKey;
  setInspectorSelectionChrome({ emoji, showBack: true, keepSlide: redrawOfShownPlace });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = placeDetailTitle(place);
  const isEvent = isEventCategory(place);
  const isBluePlaque = isBluePlaqueCategory(place) || hasBluePlaqueTitle(place);
  els.inspectorType.textContent = isEvent
    ? (eventStatusLabel(place) || place.categoryLabel || "Event")
    : (isBluePlaque ? "Blue plaque" : (place.categoryLabel || "Local place"));
  const description = place.folkloreSummary || place.description || place.summary || null;
  const rows = isEvent
    ? [
        ["When", formatEventWhen(place)],
        ["More info", place.sourceUrl],
      ]
    : [
        ["Address", place.address],
        ["Type", place.type],
        ["Location", place.area],
        ["Confidence", legendConfidenceText(place) || historyClaimLabel(place)],
        ["Opening hours", place.openingHours],
        ["Website", place.website],
        ["Phone", place.phone],
      ];
  // The walking pill starts in its loading form and resolves into the ready chip once its figure is
  // worked out (updateSelectedDetailFields, js/app.js), so it always has a slot that does not move the
  // actions beside it. The resolve waits a short minimum so the loading form reads as loading.
  // Too far to walk, there is no figure to wait for: the crossed-out walker stands in the slot at once.
  // With no location at all the slot offers to share it (walkAskHtml).
  const guiding = canGuideToPlaces() && !tooFarToWalk();
  const farChip = tooFarToWalk() ? walkTooFarHtml() : "";
  const distancePill = `<span data-live-field="distance">${!hasRealLocation() ? walkAskHtml() : guiding ? arrivedPillHtml() || walkChipPendingHtml() : farChip}</span>`;
  if (guiding) {
    setTimeout(() => {
      if (state.selected?.type === "landmark"
        && placeHashKey(state.selected.item) === placeHashKey(place)) updateSelectedDetailFields();
    }, WALK_CHIP_MIN_LOADING_MS);
  }
  const mapsLink = place.latitude != null ? openInMapsHtml(place.latitude, place.longitude, place.name) : "";
  const shareBtn = shareLocationHtml();
  const communityPlaceStatus = isEvent ? { chip: "", detail: "", pointer: "" } : communityPlaceStatusSlotsHtml(place);
  const actionsHtml = `<span class="detail-top-actions">${communityPlaceStatus.pointer}${communityPlaceStatus.chip}${mapsLink}${shareBtn}</span>`;
  const topRow = `<div class="detail-top-row">${distancePill}${actionsHtml}</div>${isEvent ? "" : arrivalSlotHtml()}`;
  const communityPlaceMarker = isEvent ? "" : communityPlaceConfirmationHtml(place);
  const communityPlaceSection = isEvent ? "" : communityPlaceSectionHtml(place);
  const communityPlaceTopSlot = isEvent ? "" : communityPlaceTopSlotHtml(place);
  const descriptionHtml = description
    ? `${detailNoteHtml(description, escapeHtml)}`
    : "";
  const visitEntry = isEvent || !visitLogEnabled() ? null : readVisitLog()[placeHashKey(place)];
  const visitStamp = visitEntry ? visitStampHtml(visitEntry.count, visitEntry.firstAt) : "";
  const visitSlotHtml = isEvent ? "" : `<div class="visit-stamp-slot" data-live-field="visit-log" data-visit-count="${visitStamp ? visitEntry.count : 0}"${visitStamp ? "" : " hidden"}>${visitStamp}</div><span class="sr-only" role="status" data-visit-announce></span>`;
  // A station's stamp stands in its card's heading (js/station-card.js), so the page has the one stamp.
  const isStation = !isEvent && isTrainCategory(place);
  const visitLogHtml = isStation
    ? StationCard.cardHtml(placeTitle(place), { stampHtml: visitSlotHtml, mapHref: stationTransportHref(place), offline: !navigator.onLine })
    : visitSlotHtml;
  const confidenceExplanation = isEvent ? null : legendConfidenceExplanation(place);
  const confidenceNoteHtml = confidenceExplanation ? detailNoteHtml(confidenceExplanation, escapeHtml) : "";
  const ledgerHtml = ledgerMentionHtml(place);
  // One "Sources" section closes the page. A folklore place's own Sources block takes the royal-fact sources too (deduped by URL), so there is never a second heading.
  const royalItems = isEvent || typeof royalSourceItems !== "function" ? [] : royalSourceItems(place);
  const folkloreSourcesHtml = isFolklorePlace(place) ? folkloreSourceSectionsHtml(place, royalItems) : "";
  const royalSourcesHtml = !isFolklorePlace(place) && royalItems.length ? royalSourcesMarkup(place) : "";
  const issueHtml = place.latitude != null ? reportIssueHtml({ type: place.categoryLabel || "Local place", name: place.name || "Local place", latitude: place.latitude, longitude: place.longitude }) : "";
  // Every location with coordinates gets the same Nearest and Related sections (nearbySectionsHtml),
  // keyed to whichever category the place belongs to for its Related links.
  const relatedLinksHtml = nearbySectionsSoonHtml({ latitude: place.latitude, longitude: place.longitude, name: place.name, subfilterKey: placeLabelFilterKey(place), pagePath: placePagePath(place) });
  // The check form belongs to the same top-of-detail stack as the community status, so a
  // submission can visibly transition into that status instead of leaving a second summary at
  // the bottom of the location details.
  // The place's description and own details (address, website, phone, hours) come straight under
  // the action row, so the useful place context is read before the community check card asks
  // anything of the visitor.
  // When the place's connection began, with that reign's portrait: context about the place, so it follows the description.
  const eraHtml = isEvent ? "" : placeEraHtml(place);
  // Place screen: "Located in" (the town row) and, for a stop of a walk, "On the <walk>" (no Save button: Directions is the action).
  const townPartOf = isEvent ? "" : placePartOfHtml(place);
  const royalFactHtml = isEvent || typeof royalFactMarkup !== "function" ? "" : royalFactMarkup(place, escapeHtml, appIconHtml);
  const walkRowsHtml = isEvent ? "" : placeWalkRowsHtml(place);
  // The "Walks" heading is styled like Nearest and Related and sits directly above the walk rows, ahead of Nearest.
  const townWalkRows = walkRowsHtml ? `<h3 class="detail-section-heading">Walks</h3>${walkRowsHtml}` : "";
  const landmarkHtml = `<article class="place-detail place-detail--${isEvent ? "event" : "landmark"}">${topRow}${descriptionHtml}${eraHtml}${visitLogHtml}${communityPlaceTopSlot}${detailsHtml(rows, { labels: isEvent })}${confidenceNoteHtml}${communityPlaceStatus.detail}${communityPlaceMarker}${communityPlaceSection}${isFolklorePlace(place) ? folkloreNote(place, { includeSummary: false, includeSources: false }) : ""}${royalFactHtml}${townPartOf}${townWalkRows}<div data-live-nearby>${relatedLinksHtml}</div>${issueHtml}${ledgerHtml}${folkloreSourcesHtml}${royalSourcesHtml}</article>`;
  // A /find/ landing's place replaces its server-rendered panel in place: no slide-in from the side. Only the first place
  // drawn is that landing: every place opened later has a /find/ address too, and slides in like any other.
  const landingPlace = _openedOnFindLanding && Boolean(findLandingSlug()) && !_placeScreenDrawn;
  _placeScreenDrawn = true;
  transitionInspectorBody(landmarkHtml, landingPlace || redrawOfShownPlace ? null : routeScreenDirection());
  _lastPlaceDrawnKey = placeKey;
  if (navigator.onLine && !isEvent && place.latitude != null) loadCommunityPlaceIssues(place);
  if (isStation) loadStationBoard(place);
  else if (navigator.onLine && isBusCategory(place)) loadTransportDepartures(place);
}

// The coin line under the visit stamp (js/community.js): a tree only, as verifying a place earns nothing.
function visitEarnLineHtml(selected) {
  return selected && selected.type === "tree" && typeof communityVisitEarnHtml === "function" ? communityVisitEarnHtml(selected.item) : "";
}

// The passport stamp on a place's screen (js/visit-log.js, "Visit stamp" in /design-system/). Hidden with no visits or with tracking
// off. Opening a place only shows it; a visit recorded while the place is open plays the arrival (the count rolls up, a
// "Welcome back" line stays). Returns true when that arrival gives the light haptic itself, as the stamp lands.
function refreshVisitLogLine() {
  const field = els.inspectorBody && els.inspectorBody.querySelector('[data-live-field="visit-log"]');
  const visitKey = field ? visitKeyForSelected(state.selected) : "";
  if (!visitKey) return false;
  const entry = visitLogEnabled() ? readVisitLog()[visitKey] : null;
  const count = entry ? entry.count : 0;
  const shown = field.hidden ? 0 : Number(field.dataset.visitCount) || 0;
  if (count === shown) return false;
  const arrival = count > shown;
  field.innerHTML = visitStampHtml(count, entry && entry.firstAt, { from: arrival ? shown : null, arrival, extraHtml: visitEarnLineHtml(state.selected) });
  field.dataset.visitCount = String(count);
  field.hidden = !count;
  // One announcement, from a live region that is never replaced: its text is set after the frame it was in, so screen readers see a change.
  const announce = els.inspectorBody.querySelector("[data-visit-announce]");
  if (announce) {
    announce.textContent = "";
    if (arrival) requestAnimationFrame(() => { if (announce.isConnected) announce.textContent = visitWelcomeText(count); });
  }
  if (!arrival) return false;
  // The haptic lands with the stamp (58% through the slam animation). With nothing animating (reduced motion) the caller ticks
  // at once: a tick is not motion (js/haptics.js).
  const ring = field.querySelector(".visit-stamp-ring");
  const style = ring && getComputedStyle(ring);
  if (!style || style.animationName === "none") return false;
  const duration = parseFloat(style.animationDuration) * (/ms$/.test(style.animationDuration) ? 1 : 1000);
  if (!(duration > 0)) return false;
  // The visit is recorded whether or not the screen is still open when the stamp would land, so the tick still plays.
  setTimeout(() => { if (typeof appHaptic === "function") appHaptic("select"); }, duration * 0.58);
  return true;
}

function ledgerMentionHtml(place) {
  const rawUrl = place && (place.ledgerUrl || place.ledger_url);
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";

  const origin = window.location.origin || `https://${window.location.hostname || "www.eppingforestfinds.uk"}`;
  let url;
  try {
    url = new URL(rawUrl, origin);
  } catch (_) {
    return "";
  }
  // Ledger provenance is deliberately limited to this site's dated editions;
  // map data must not turn an arbitrary property into a navigation link.
  if (url.origin !== origin || !/^\/reports\/epping-forest-ledger-\d{4}-\d{2}-\d{2}\.html$/.test(url.pathname)) return "";
  const href = `${url.pathname}${url.search}${url.hash}`;
  return `<p class="source-note ledger-mention"><a href="${escapeHtml(href)}">Featured in the Epping Forest Ledger</a></p>`;
}

// The one warm line a cow's card opens with (above its facts).
const COW_WARM_LINE = "The Forest's longhorns are grazing here.";

function showCowDetails(cow, distance) {
  setInspectorSelectionChrome({ emoji: appIconHtml("cow", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = cowName(cow);
  els.inspectorType.textContent = "Grazing cow";
  const serial = String(cow.serialNo ?? "").trim();
  const rows = [
    ["Collar serial number", serial ? `Collar serial number: ${serial}` : "Collar serial number not provided"],
    ["Type", cow.type],
    ["Direction", directionTextFor(cow)],
    ["Position last checked", cowPositionLastChecked(), "cow-updated"],
    ["Source", "Nofence open data"],
  ];
  const distancePill = distance != null ? `<span data-live-field="distance">${walkInfoRouteHtml(distance)}</span>` : "";
  const mapsLink = openInMapsHtml(cow.latitude, cow.longitude, cowName(cow));
  const topRow = `<div class="detail-top-row">${distancePill}${mapsLink}</div>`;
  const warmLineHtml = `<p class="details-description cow-warm-line">${escapeHtml(COW_WARM_LINE)}</p>`;
  const nameNoteHtml = detailNoteHtml("Names are given out at random and may change, so this name might not stay with this cow.");
  const nearbySectionHtml = nearbySectionsHtml({ latitude: cow.latitude, longitude: cow.longitude, name: cowName(cow), subfilterKey: "cows" });
  // Same panel as a place: the values sit in the white details block without field names, and the
  // nearby lists sit in the live slot, so the gaps between panels follow .place-detail's rhythm.
  transitionInspectorBody(`<article class="place-detail place-detail--cow">${topRow}${warmLineHtml}${nameNoteHtml}${detailsHtml(rows, { labels: false })}<div data-live-nearby>${nearbySectionHtml}</div></article>`, routeScreenDirection());

  if (state.cowDetailTimerId != null) clearInterval(state.cowDetailTimerId);
  state.cowDetailTimerId = setInterval(() => {
    if (!state.selected || state.selected.type !== "cow") {
      clearInterval(state.cowDetailTimerId);
      state.cowDetailTimerId = null;
      return;
    }
    updateCowTimeAgoField();
  }, 30000);
}

function showPathDetails(path, distance) {
  setInspectorSelectionChrome({ emoji: appIconHtml("waymarked", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = path.name || path.ref || "Waymarked trail";
  els.inspectorType.textContent = "Waymarked trail";
  const rows = [
    ["Name", path.name],
    ["Reference", path.ref],
    ["Type", path.pathType === "waymarked_trail" ? "Waymarked trail" : displayValue(path.pathType)],
    ["Highway tag", path.highway],
    ["Access", path.access],
    ["Foot", path.foot],
    ["Horse", path.horse],
    ["Approx length", path.totalLength ? formatDistance(path.totalLength) : null],
  ];
  const distancePill = distance != null ? `<span data-live-field="distance">${walkInfoRouteHtml(distance)}</span>` : "";
  const topRow = distancePill ? `<div class="detail-top-row">${distancePill}</div>` : "";
  const nearbyHtml = nearbySectionsHtml({ latitude: path.latitude, longitude: path.longitude, name: path.name || path.ref || "this trail" });
  transitionInspectorBody(`<article class="place-detail place-detail--path">${topRow}${detailsHtml(rows)}${nearbyHtml}</article>`, routeScreenDirection());
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return Math.hypot(px - x1, py - y1);
  }

  let t = ((px - x1) * dx + (py - y1) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));

  const nearestX = x1 + t * dx;
  const nearestY = y1 + t * dy;

  return Math.hypot(px - nearestX, py - nearestY);
}

// Shared with the search results list (js/app.js), so a street reads the same in a result
// row as it does on its own screen.
function roadIconHtml(className = "app-icon") {
  return appIconHtml("road", className);
}

function roadTypeLabel(road) {
  const roadType = road && road.roadType;
  return roadType === "motorway" ? "Motorway"
    : roadType === "trunk" ? "Trunk Road"
    : roadType === "primary" ? "Primary Road"
    : roadType === "secondary" ? "Secondary Road"
    : roadType === "tertiary" ? "Tertiary Road"
    : roadType === "residential" ? "Residential Road"
    : roadType === "service" ? "Service Road"
    : "Road";
}

function showRoadDetails(road, distance) {
  setInspectorSelectionChrome({ emoji: roadIconHtml("app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;

  const typeLabel = roadTypeLabel(road);
  const displayName = road.name || road.ref || "Unnamed road";
  els.inspectorTitle.textContent = displayName;
  els.inspectorType.textContent = typeLabel;

  const rows = [
    ["Road type", typeLabel],
    ["Name", road.name],
    ["Reference", road.ref],
    ["Highway tag", road.highway],
  ].filter(([key, value]) => value != null && value !== "");

  // Same live distance chip the other navigable selections show, so a selected street reads as
  // somewhere you are being guided to rather than a bare records list.
  const distancePill = distance != null ? `<span data-live-field="distance">${walkInfoRouteHtml(distance)}</span>` : "";
  const topRow = distancePill ? `<div class="detail-top-row">${distancePill}</div>` : "";
  if (typeof ensureRoadAnchor === "function") ensureRoadAnchor(road);
  const nearbyHtml = nearbySectionsHtml({ latitude: road.latitude, longitude: road.longitude, name: displayName });
  transitionInspectorBody(`<article class="place-detail place-detail--road">${topRow}${detailsHtml(rows)}${nearbyHtml}</article>`, routeScreenDirection());
}

function showRailwayDetails(railway) {
  const props = railway.properties || {};
  const railwayType = props.railway;

  setInspectorSelectionChrome({ emoji: appIconHtml("railway", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;

  const railwayTypeLabel = railwayType === "rail" ? "Railway Line"
    : railwayType === "subway" ? "Underground/Subway Line"
    : railwayType === "light_rail" ? "Light Rail"
    : railwayType === "tram" ? "Tram Line"
    : "Rail Track";

  const displayName = props.name || "Unnamed railway line";
  els.inspectorTitle.textContent = displayName;
  els.inspectorType.textContent = railwayTypeLabel;

  const primaryRows = [
    ["Type", railwayTypeLabel],
    ["Name", props.name],
    ["Operator", props.operator],
    ["Service", props.service],
  ].filter(([, value]) => value != null && value !== "");

  const technicalRows = [
    ["Gauge", props.gauge ? `${props.gauge}mm` : null],
    ["Electrified", props.electrified === "yes" ? "Yes" : props.electrified === "no" ? "No" : props.electrified],
    ["Voltage", props.voltage ? `${props.voltage} V` : null],
    ["Frequency", props.frequency ? `${props.frequency} Hz` : null],
    ["Usage", props.usage],
  ].filter(([, value]) => value != null && value !== "");

  const technicalHtml = technicalRows.length
    ? `<details class="technical-details"><summary>Technical data</summary>${detailsHtml(technicalRows)}</details>`
    : "";
  const anchor = typeof environmentFeatureAnchor === "function" ? environmentFeatureAnchor(railway) : null;
  if (anchor) Object.assign(railway, anchor);
  const distancePill = railway.latitude != null && typeof distanceFromUser === "function"
    ? `<span data-live-field="distance">${walkInfoRouteHtml(distanceFromUser(railway))}</span>` : "";
  const topRow = distancePill ? `<div class="detail-top-row">${distancePill}</div>` : "";
  const nearbyHtml = nearbySectionsHtml({ latitude: railway.latitude, longitude: railway.longitude, name: displayName });
  transitionInspectorBody(`<article class="place-detail place-detail--railway">${topRow}${detailsHtml(primaryRows)}${technicalHtml}${nearbyHtml}</article>`, routeScreenDirection());
}

function showWaterDetails(water, distance) {
  const isArea = water.featureType === "hydrology_area";
  const typeLabel = isArea
    ? "Pond / lake"
    : (water.waterway ? water.waterway.charAt(0).toUpperCase() + water.waterway.slice(1) : "Stream / waterway");
  setInspectorSelectionChrome({ emoji: appIconHtml("ponds", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = water.name;
  els.inspectorType.textContent = typeLabel;
  const rows = [
    ["Type", typeLabel],
    ["Source", water.id ? `OpenStreetMap ${water.id}` : "OpenStreetMap"],
  ];
  const distancePill = distance != null ? `<span data-live-field="distance">${arrivedPillHtml() || walkInfoRouteHtml(distance)}</span>` : "";
  const topRow = distancePill ? `<div class="detail-top-row">${distancePill}</div>` : "";
  const nearbyHtml = nearbySectionsHtml({ latitude: water.latitude, longitude: water.longitude, name: water.name, subfilterKey: "ponds_streams" });
  // A pond or lake is arrived at and visited like a place: the same arrival line and passport stamp.
  const visit = water.waterRings && visitLogEnabled() ? readVisitLog()[waterHashKey(water)] : null;
  const stamp = visit ? visitStampHtml(visit.count, visit.firstAt) : "";
  const visitHtml = water.waterRings ? `${arrivalSlotHtml()}<div class="visit-stamp-slot" data-live-field="visit-log" data-visit-count="${stamp ? visit.count : 0}"${stamp ? "" : " hidden"}>${stamp}</div><span class="sr-only" role="status" data-visit-announce></span>` : "";
  transitionInspectorBody(`<article class="place-detail place-detail--water">${topRow}${visitHtml}${detailsHtml(rows)}${nearbyHtml}</article>`, routeScreenDirection());
}

function showEnvironmentDetails(feature) {
  const properties = feature && feature.properties ? feature.properties : {};
  const anchor = typeof environmentFeatureAnchor === "function" ? environmentFeatureAnchor(feature) : null;
  if (anchor) Object.assign(feature, anchor);
  const typeLabel = properties.featureType === "nature_designation"
    ? "Nature designation"
    : properties.featureType === "open_land"
      ? "Open land"
      : properties.featureType === "named_locality"
        ? "Named place"
        : "Map feature";
  const name = properties.name || "Map feature";
  setInspectorSelectionChrome({ emoji: appIconHtml("pin", "app-icon title-icon"), showBack: true });
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = name;
  els.inspectorType.textContent = typeLabel;
  const rows = [
    ["Type", typeLabel],
    ["Source", properties.id ? `OpenStreetMap ${properties.id}` : "OpenStreetMap"],
  ];
  const distance = anchor && typeof distanceFromUser === "function" ? distanceFromUser(feature) : null;
  const distancePill = distance != null ? `<span data-live-field="distance">${walkInfoRouteHtml(distance)}</span>` : "";
  const topRow = distancePill ? `<div class="detail-top-row">${distancePill}</div>` : "";
  const nearbyHtml = nearbySectionsHtml({ latitude: feature.latitude, longitude: feature.longitude, name });
  transitionInspectorBody(`<article class="place-detail place-detail--environment">${topRow}${detailsHtml(rows)}${nearbyHtml}</article>`, routeScreenDirection());
}

// --- Overview screen ---

let _overviewListKey;
// The rail markup that _overviewListKey was taken with, so a card or fold change re-keys by swapping just that
// part (repaintRail) instead of rebuilding the whole list to compute it again.
let _overviewKeyRailHtml = "";

function invalidateOverviewListKey() {
  _overviewListKey = undefined;
}
// True while a /nearby/<slug>/ landing's own server-rendered list (generate-find-pages.js) is the
// one on screen. Set by boot() and cleared by the first reveal that finishes (revealMapCenteredOnUser),
// or by showNearbyLocatingState() once the reader asks for their location.
let _serverRenderedNearbyList = false;
// True on bare /nearby's generated index (scripts/generate-find-pages.js, renderNearbyIndexPage),
// whose list is built for the default filters from the no-fix High Beach origin only.
let _staticNearbyIndex = false;
// True on a /nearby/<slug>/ landing whose generated page carries only a blurb and no list rows (a category
// with nothing within the High Beach walk, e.g. plaques). Nothing there is worth keeping, so boot holds a
// skeleton and the live survey list replaces it as soon as the data is in.
let _landingStaticListEmpty = false;
// Until the data is in, such a landing's blurb is all there is and stays valid (a failed boot, an unanswered bound).

// The static index is only a valid stand-in for the default filter set (DEFAULT_FILTERS, js/app.js).
function staticNearbyIndexFiltersAreDefault() {
  const current = sanitizeOverviewFilters(state.overviewFilters);
  return current.length === DEFAULT_FILTERS.length && DEFAULT_FILTERS.every((key) => current.includes(key));
}

// Whether the server-rendered list may stay on screen: no real location fix yet, and for bare
// /nearby the filters still match the ones it was built for. Anything else rebuilds the live list.
// A town hub or walks page (data-server-rendered-town) keeps its content until the town sheet can render for real: the towns,
// the places and the walks have each arrived or failed. A real location fix does not end it by itself.
let _serverRenderedTownPage = null;
let _serverTownAbout = null;

// A served town page's About stays as it was served until the app has every count of it: fewer would show in between.
function servedTownAboutStands() {
  if (!_serverTownAbout?.isConnected || state.townSlug !== _serverRenderedTownPage || typeof loadStepStatus === "undefined") return false;
  if (townPlacesPending() || loadStepStatus.get("trees") === "loading") return true;
  return TOWN_TREE_SLUGS.includes(state.townSlug) && townTreeIndexStatus() === "loading";
}
// The generated page's walk cards (see boot in js/app.js): they stand in for the walks panel until walks.json arrives.
let _serverWalkCardsHtml = "";
function townSheetReadyToRender() {
  const townsKnown = Boolean(loadedTowns()) || townsRegistry.failed;
  const placesKnown = typeof townPlacesPending === "function" ? !townPlacesPending() : true;
  // Without the walks beta no walks are ever fetched, so there is nothing to wait for: the live sheet takes over once the places are in.
  return townsKnown && placesKnown && (!walksEnabled() || walksRegistry.settled || Boolean(loadedWalks()));
}
// True on /places/'s generated towns list (js/app.js boot): it stays until the forest places panel can replace it.
let _serverRenderedTownsIndex = false;
function serverRenderedNearbyListStillValid() {
  // The forest places view and the walks page replace the landing's static Nearby list (a Places or Walks tab tapped on /nearby).
  if (state.townChoosing || state.walksPage) return false;
  // A group opened on the map lists its own places.
  if (state.clusterExpanded) return false;
  // /places/'s towns list holds until the towns map opens (openTownPicker sets townChoosing, above) or a town is chosen
  // from it (chooseTown renders before the address moves on, so the address alone still says /places/).
  if (_serverRenderedTownsIndex) return onTownsPage() && !state.townSlug;
  if (_serverRenderedNearbyList && _serverRenderedTownPage) return !townSheetReadyToRender();
  if (!_serverRenderedNearbyList || hasRealLocation() || (_landingStaticListEmpty && state.dataLoaded)) return false;
  return !_staticNearbyIndex || staticNearbyIndexFiltersAreDefault();
}

// Starts the inline "Finding your location..." line while a reader's own location request is pending (locateUser,
// js/app.js). The list underneath never goes away: the caller has already put the default (High Beach) list in place,
// and this only arms the line and the 8 s "still looking" step. The caller redraws the list so the line appears above it.
function showNearbyLocatingState() {
  endNearbyHold();
  _serverRenderedNearbyList = false;
  _overviewListKey = undefined;
  _nearbyLocatingLineOn = true;
  armNearbyLocatingSlow(NEARBY_LOCATING_SLOW_MS);
}

// Takes the line away (the request answered, was refused, abandoned or skipped). The caller redraws the list.
function clearNearbyLocatingLine() {
  clearTimeout(_nearbyLocatingSlowTimer);
  _nearbyLocatingLineOn = false;
  _nearbyLocatingSlow = false;
  clearLoadingStatus("Finding your location\u2026");
  clearLoadingStatus("Still looking for your location\u2026");
}

// --- Nearby settling hold ---
// A plain app boot of Nearby used to repaint the list several times while it settled: the High Beach
// stand-in, then the real fix, then the tree chunks moving the nearest rows. Instead boot holds the list
// (beginNearbySkeleton) and selectOverview() draws nothing new until releaseNearbySkeleton() says position
// and data have settled, so the real list lands once at release (a reader's own input during the static hold applies at
// once and may add one render). Two modes: "skeleton" (app.html boot) paints a calm
// shimmering placeholder from first paint; "static" (bare /nearby's generated index) keeps its server-rendered
// list on screen, dimmed and aria-busy, and only suppresses rebuilds. Landings never hold.
// The hold ends in one place (endNearbyHold): release, a reader's own locate tap, a boot error, or the bound.
const NEARBY_SKELETON_MAX_MS = 8000;
let _nearbySkeletonHold = false;
let _nearbyHoldMode = "skeleton";
let _nearbySkeletonTimer = null;
let _landingBlurbSnapshot = null;

// Says a loading line through the persistent #inspectorStatus. The heading announcer (announceInspectorStatus, js/nav.js) rewrites it
// 250 ms after each screen change, so this lands just after that and only while the loading line it names is still on screen
// (`stillShown` is a selector). The list is rewritten wholesale, so a live region inside it is not reliably read out.
// Pending announcements are keyed by their text, so clearing one loading line never cancels another's.
const _loadingStatusTimers = new Map();
const LOADING_STATUS_DELAY_MS = 400;
let _loadingStatusSaid = null;
// Every line said since it was last cleared, so one that stays on screen is said once however often it is redrawn (a line
// that left with its screen is said again when the reader comes back to it).
const _loadingStatusSpoken = new Set();
function announceLoadingStatusOnce(text, stillShown) {
  if (!_loadingStatusSpoken.has(text) || !els.inspectorBody?.querySelector(stillShown)) announceLoadingStatus(text, stillShown);
}
function announceLoadingStatus(text, stillShown) {
  const el = document.getElementById("inspectorStatus");
  if (!el) return;
  clearTimeout(_loadingStatusTimers.get(text));
  _loadingStatusTimers.set(text, setTimeout(() => {
    _loadingStatusTimers.delete(text);
    if (els.inspectorBody && els.inspectorBody.querySelector(stillShown)) {
      _loadingStatusSaid = { text, stillShown };
      _loadingStatusSpoken.add(text);
      if (el.textContent !== text) el.textContent = text;
    }
  }, LOADING_STATUS_DELAY_MS));
}
// Whether the status still holds a loading line whose line is on screen.
function loadingStatusShowing() {
  const said = _loadingStatusSaid;
  return Boolean(said && document.getElementById("inspectorStatus")?.textContent === said.text
    && els.inspectorBody?.querySelector(said.stillShown));
}
function clearLoadingStatus(text) {
  const el = document.getElementById("inspectorStatus");
  clearTimeout(_loadingStatusTimers.get(text));
  _loadingStatusTimers.delete(text);
  _loadingStatusSpoken.delete(text);
  if (el && el.textContent === text) el.textContent = "";
}
function nearbySkeletonHtml() {
  // A remembered fold paints its slim bar from the first frame, so the real rail does not shift the list.
  const folded = typeof railIsCollapsed === "function" && railIsCollapsed();
  // The shared tab strip sits above the real rail, so it is drawn for real (outside the hidden placeholder) and the swap moves nothing.
  let tabs = "";
  try { tabs = typeof townTabsHtml === "function" ? townTabsHtml() : ""; } catch { tabs = ""; }
  // The shapes are decoration; the one status line is what a screen reader gets.
  announceLoadingStatus("Loading places\u2026", ".nearby-skeleton");
  return `${tabs}${uiNearbySkeletonHtml({ folded })}`;
}

function nearbySkeletonShowing() {
  return Boolean(els.inspectorBody && els.inspectorBody.querySelector(".nearby-skeleton"));
}

function nearbySkeletonHolding() {
  return _nearbySkeletonHold;
}

// A status line with the spinner, shown in place of a list that is not there yet (a town's places still loading). Not used for
// the location wait: that never replaces a list (nearbyLocatingLineHtml).
function nearbyLoadingHtml(text) {
  return `<div class="nearby-locating" role="status" aria-live="polite" tabindex="-1"><span class="nearby-locating-spinner" aria-hidden="true"></span><p>${escapeHtml(text)}</p></div>`;
}

// The wait for a location answer is a line above the list, never a replacement for it. For the first 8 s
// (NEARBY_LOCATING_SLOW_MS) it reads "Finding your location..."; after that it says it is still looking, with a hint and
// two buttons (the "way out"). The buttons are wired by delegation in js/nav.js (data-action) to js/app.js. The words
// are also said through the persistent #inspectorStatus (announceLoadingStatus): a live region created with the list is
// not reliably read out, and a button press must not re-announce them.
const NEARBY_LOCATING_SLOW_MS = 8000;
let _nearbyLocatingLineOn = false;
let _nearbyLocatingSlow = false;
let _nearbyLocatingSlowTimer = null;

function nearbyLocatingLineShowing() {
  if (!_nearbyLocatingLineOn) return false;
  if (typeof locationRequestPending === "undefined" || !locationRequestPending || hasRealLocation()) return false;
  return true;
}

function nearbyLocatingLineHtml() {
  if (!nearbyLocatingLineShowing()) {
    clearLoadingStatus("Finding your location\u2026");
    clearLoadingStatus("Still looking for your location\u2026");
    return "";
  }
  if (!_nearbyLocatingSlow) {
    clearLoadingStatus("Still looking for your location\u2026");
    announceLoadingStatus("Finding your location\u2026", ".nearby-locating-inline");
    return `<p class="nearby-locating-inline" role="status" tabindex="-1">Finding your location\u2026</p>`;
  }
  clearLoadingStatus("Finding your location\u2026");
  announceLoadingStatus("Still looking for your location\u2026", ".nearby-locating-inline");
  return `<div class="nearby-locating-inline nearby-locating-inline--slow" tabindex="-1"><p>Still looking for your location\u2026</p><p class="nearby-locating-hint">Check that location is allowed for this site and switched on for your device. Or continue to see places near High Beach.</p><div class="nearby-locating-actions"><button class="button" type="button" data-action="locating-retry">Try again</button><button class="button button-ghost" type="button" data-action="locating-skip">Continue without location</button></div></div>`;
}

// Starts the wait over (delayMs from now), or, with 0, makes the line slow at once (the boot hold has already waited).
function armNearbyLocatingSlow(delayMs) {
  clearTimeout(_nearbyLocatingSlowTimer);
  _nearbyLocatingSlow = delayMs <= 0;
  if (_nearbyLocatingSlow) return;
  _nearbyLocatingSlowTimer = setTimeout(() => {
    // Only while the request is still unanswered.
    if (!nearbyLocatingLineShowing()) return;
    _nearbyLocatingSlow = true;
    if (isOverviewScreenActive()) selectOverview();
  }, delayMs);
}

// Draws the hold's placeholder. A screen entry (back arrow, Nearby tab) slides it in like any list;
// a refresh in place does not.
// aria-busy needs the value "true" (an empty attribute reads as false).
function setNearbyBusy(busy) {
  if (busy) els.inspectorBody.setAttribute("aria-busy", "true");
  else els.inspectorBody.removeAttribute("aria-busy");
}

function paintNearbyHold(animate = false) {
  const body = els.inspectorBody;
  if (_nearbyHoldMode === "static") {
    // No visual treatment: the static list is the valid default list, and a dim would flash at boot.
    setNearbyBusy(true);
    return;
  }
  // A category landing keeps its own type line: "Finding places near you…" would flash over it.
  // Nor does a town sheet: its header is the sign, the name and the town's tagline, and "Finding places near you…" would replace the tagline.
  // The tagline stays put through the hold (clearing it makes the name jump), and is filled in when the hold arrives first.
  // (The towns may not have loaded yet, so the address names the town as well as the context.)
  // A town category page (pubs in Loughton) is not the town sheet: its "N pubs in the parish" line stays.
  const holdScope = typeof townCategoryScope === "function" ? townCategoryScope() : null;
  const onCategoryPage = Boolean(holdScope && !holdScope.def.synthetic);
  const townSheetHeader = !onCategoryPage && els.inspectorType.classList.contains("town-sheet-line") || Boolean(state.townSlug) || /^\/places\/[^/]+\/(?:nearby\/|walks\/)?$/.test(location.pathname) || (typeof townSheetContext === "function" && Boolean(townSheetContext()));
  if (townSheetHeader && !_landingBlurbSnapshot) {
    els.inspectorType.classList.add("town-sheet-line");
    if (!els.inspectorType.querySelector(".town-sheet-tagline")) {
      const holdTown = typeof townSheetContext === "function" ? townSheetContext() : null;
      if (holdTown) els.inspectorType.innerHTML = townSheetLineHtml(holdTown);
      else els.inspectorType.textContent = "";
    }
  }
  else if (!_landingBlurbSnapshot) {
    const forestHold = forestTopLevelHeader();
    els.inspectorType.classList.toggle("forest-sheet-line", forestHold);
    if (forestHold) els.inspectorType.innerHTML = forestSheetLineMarkup(escapeHtml);
    else els.inspectorType.textContent = "Finding places near you…";
  }
  if (nearbySkeletonShowing()) {
    setNearbyBusy(true);
    return;
  }
  _overviewListKey = undefined;
  const html = nearbySkeletonHtml();
  if (animate) transitionInspectorBody(html, animate === "forward" ? "forward" : "back", null, {});
  else body.innerHTML = html;
  // After the swap: a body replaced by another screen drops the busy mark (transitionInspectorBody).
  setNearbyBusy(true);
}

// Starts the hold. "skeleton" also paints at once, over the placeholder app.html ships. The bound means a
// stalled request can never leave it up: the timer lets the list render whatever it has.
function beginNearbySkeleton(mode = "skeleton") {
  _nearbySkeletonHold = true;
  _nearbyHoldMode = mode;
  clearTimeout(_nearbySkeletonTimer);
  _nearbySkeletonTimer = setTimeout(() => releaseNearbySkeleton({ timedOut: true }), NEARBY_SKELETON_MAX_MS);
  els.inspector.classList.add("nearby-overview");
  if (mode === "skeleton") {
    // A blurb-only category landing keeps its heading and type line (no Plaques -> Nearby -> Plaques flash) and
    // remembers its server-rendered blurb so a failed boot or an unanswered bound can put it back.
    _landingBlurbSnapshot = _landingStaticListEmpty
      ? { body: els.inspectorBody.innerHTML, title: els.inspectorTitle.textContent, type: els.inspectorType.textContent }
      : null;
    if (!_landingBlurbSnapshot) els.inspectorTitle.textContent = "Nearby";
    paintNearbyHold();
  } else {
    els.inspectorBody.setAttribute("aria-busy", "true");
  }
}

// Ends the hold without drawing anything: every way out goes through here. A cue asked for during the hold is still
// pending (nearbyCueRequest); it is dropped unless the caller is about to render it (release), so it can never
// draw later with stale text. Nothing is lost: "shown"/"seen" bookkeeping only runs when a cue is drawn.
// Puts a blurb-only landing's server-rendered content back over a skeleton that no data will replace.
function restoreLandingBlurb() {
  const snap = _landingBlurbSnapshot;
  _landingBlurbSnapshot = null;
  if (!snap || !nearbySkeletonShowing()) return;
  els.inspectorBody.innerHTML = snap.body;
  els.inspectorTitle.textContent = snap.title;
  els.inspectorType.textContent = snap.type;
  _overviewListKey = undefined;
  if (typeof swapStaticChipsForRail === "function") swapStaticChipsForRail();
}

function endNearbyHold(keepPendingCue = false) {
  if (!keepPendingCue && nearbyCue && !nearbyCue.shown) nearbyCue = null;
  clearTimeout(_nearbySkeletonTimer);
  _nearbySkeletonHold = false;
  els.inspectorBody?.removeAttribute("aria-busy");
}

// A reader's own change to what the list shows (a rendered filter change, a radius change). It ends the hold
// only where the reader is looking at a live list on Nearby that would otherwise ignore them: bare /nearby's static
// list. A skeleton has no list to resize, so it keeps holding and the one real render uses the new filters or radius;
// input on another screen (a place, Settings) is not about Nearby's list and leaves the hold alone.
function endNearbyHoldForInput() {
  if (!_nearbySkeletonHold || _nearbyHoldMode !== "static" || !_serverRenderedNearbyList) return;
  if (!isOverviewScreenActive()) return;
  endNearbyHold();
  // The static list was built for the default radius and filters: the render that follows the input must rebuild
  // the live list (one render at the new radius), not keep the static one because no real fix has arrived.
  _serverRenderedNearbyList = false;
}

function releaseNearbySkeleton({ timedOut = false } = {}) {
  if (!_nearbySkeletonHold) return;
  // A pressed or scrolling list is not redrawn under the reader, so the whole release waits: the cue and the queued data
  // refresh stay as they are until the one render can happen.
  if (isOverviewScreenActive() && overviewListIsBusy()) {
    clearTimeout(_nearbySkeletonTimer);
    _nearbySkeletonTimer = setTimeout(() => releaseNearbySkeleton({ timedOut }), OVERVIEW_SCROLL_REST_MS);
    return;
  }
  // Bound reached while the first fix is still on its way: the skeleton gives way to the default (High Beach) list, with the
  // "still looking" line above it and its way out. The list is never blanked for the wait; the fix (or the refusal) redraws
  // it. Boot's own location bound ends nothing more here: the hold is over.
  const stillLocating = timedOut && state.dataLoaded && typeof locationRequestPending !== "undefined" && locationRequestPending && !hasRealLocation();
  if (stillLocating) {
    if (!state.userLocation && typeof applyDefaultLocation === "function") applyDefaultLocation();
    _nearbyLocatingLineOn = true;
    // The request has been waiting since boot: the way out is offered as soon as the line shows.
    armNearbyLocatingSlow(0);
  }
  endNearbyHold(true);
  // No data by the bound: show the landing's blurb again rather than a skeleton that never resolves. Data that
  // arrives later still draws the live list (selectOverview).
  if (!state.dataLoaded) restoreLandingBlurb();
  else _landingBlurbSnapshot = null;
  // If a gesture or an open Filters/Search screen makes selectOverview return early, the next call
  // (the gesture's final refresh, closing the screen, a dataset arriving) draws the list: the hold is over.
  if (state.dataLoaded && isOverviewScreenActive()) {
    selectOverview();
    // A dataset arrival queued its own refresh of this same data: the release has just drawn it.
    if (typeof cancelOverviewRefreshAfterData === "function") cancelOverviewRefreshAfterData();
  }
  // The one render has had its chance to draw a cue asked for during the hold: reveal its row in the same
  // frame, or drop it (the row was not there any more) so it cannot appear later.
  if (nearbyCue && nearbyCue.shown) nearbyCueRevealRow();
  else if (nearbyCue) nearbyCue = null;
}

// The server-rendered /nearby/<slug>/ page keeps its anchor chips for crawlers and no-JS visitors.
// Once JS is running they become the live filter rail, so the first tap already works in place.
function swapStaticChipsForRail() {
  const nav = els.inspectorBody && els.inspectorBody.querySelector("nav.nearby-category-nav");
  // A town's own rail says Everything, and the app can only say so once it knows the town (settleTownArrival).
  if (!nav || state.townArrivalPending || typeof filterRailHtml !== "function") return;
  nav.outerHTML = filterRailHtml();
  railAfterInsert();
}

// A failed boot with nothing server-rendered to keep writes its error into the panel. Later arrivals
// (walker data, a location fix) ask Nearby to render, but the routed screen never opened, so they must not
// replace the error. It stays until the reader navigates (goToInitialView, a Nearby re-tap) or another
// screen takes the panel over.
let _bootFailureShown = false;
function markBootFailureShown() {
  _bootFailureShown = true;
}
function bootFailureStillShowing() {
  if (_bootFailureShown && els.inspectorBody && els.inspectorBody.querySelector("[data-boot-failed]")) return true;
  _bootFailureShown = false;
  return false;
}

// Which list-like screen the body shows: the Places list, one town (or one of its category pages), or plain Nearby.
let _overviewScreenKey = null;
// Set when another screen (a walk, a place, search...) replaced the list: coming back to the same list key is still a screen change.
let _overviewScreenLeft = false;
function overviewScreenKey() {
  if (state.townChoosing) return "forest";
  const context = typeof townCategoryContext === "function" ? townCategoryContext() : null;
  if (!context) return "nearby";
  return `${context.town.slug}:${typeof townSheetContext === "function" && townSheetContext() ? "town" : "category"}`;
}

const OVERVIEW_SCROLL_REST_MS = 200;
let _overviewRefreshTimer = null;
// True while a reader's own Show more activation redraws the list: it is a deliberate act, so the scroll-rest hold below must not delay it.
let overviewRefreshNow = false;
function overviewListIsScrolling() {
  return typeof railScroll === "object" && railScroll.lastScrollAt > 0 && performance.now() - railScroll.lastScrollAt < OVERVIEW_SCROLL_REST_MS;
}
// A press on a list row is a tap in progress. Rebuilding the list moves the row, which drops its pressed look and loses the
// tap, so a refresh waits for the release as it does for a scroll. Only the pointer that pressed the row can end the press.
// A touch gives the row :active only after a moment (a quick tap, only at the release), so a young press holds without it;
// after that :active is needed, which bounds the hold when a release never arrives.
const OVERVIEW_PRESS_GRACE_MS = 500;
let _overviewListPress = null; // { id, at }
function noteOverviewListPress(event) {
  // The skeleton's placeholder rows open nothing, so a finger on one holds nothing back.
  if (event.type === "pointerdown" && event.isPrimary && event.target.closest?.(".nearest-list:not(.nearby-skel-list)")) {
    _overviewListPress = { id: event.pointerId, at: performance.now() };
  } else if (_overviewListPress?.id === event.pointerId) _overviewListPress = null;
}
function overviewListIsHeld() {
  if (!_overviewListPress) return false;
  return performance.now() - _overviewListPress.at < OVERVIEW_PRESS_GRACE_MS || Boolean(els.inspectorBody?.querySelector?.(".nearest-list :active"));
}
function overviewListIsBusy() {
  return overviewListIsScrolling() || overviewListIsHeld();
}
function deferOverviewRefreshUntilListRests() {
  if (_overviewRefreshTimer != null) return;
  const wait = () => {
    _overviewRefreshTimer = null;
    if (overviewListIsBusy()) { _overviewRefreshTimer = setTimeout(wait, OVERVIEW_SCROLL_REST_MS); return; }
    if (isOverviewScreenActive()) selectOverview();
  };
  _overviewRefreshTimer = setTimeout(wait, OVERVIEW_SCROLL_REST_MS);
}

// `animate` is false (a refresh in place), true (a screen entry that reads as going back: the list returns) or "forward"
// (opening a town from the Places list: the same slide as opening a place).
function selectOverview(animate = false) {
  if (bootFailureStillShowing()) return;
  if ((state.filterScreenOpen && !mapSetupModalActive()) || state.searchScreenOpen) {
    if (_nearbySkeletonHold) railPatchPending = false;
    return;
  }
  // Following a link or retracing history swaps the town, the Places list or Nearby for another screen without anyone
  // asking selectOverview to animate: the way the reader is moving (router.js routeNavDirection) says how it slides.
  const screenKey = overviewScreenKey();
  const screenChanged = _overviewScreenKey !== null && (screenKey !== _overviewScreenKey || _overviewScreenLeft);
  _overviewScreenKey = screenKey;
  _overviewScreenLeft = false;
  if (routeNavDirection && routeApplyDepth > 0 && (animate || screenChanged)) animate = routeNavDirection;
  const preserveScroll = !animate && els.inspector.classList.contains("nearby-overview");
  // A refresh in place (a GPS fix, a heading or data update) rebuilds and patches the whole list. While the reader's finger or
  // fling is moving the list that work lands inside the scroll and reads as rows loading as they scroll, so it waits for the list to
  // come to rest, and for a held row to be let go (one refresh, however many were asked for). A tap does not scroll, so a filter
  // or radius tap is never delayed.
  if (preserveScroll && overviewListIsBusy() && !overviewRefreshNow) {
    deferOverviewRefreshUntilListRests();
    return;
  }
  els.inspector.classList.add("nearby-overview");
  // Before the early returns below, which keep a server-rendered list: the Christmas robin sits on this list too.
  markForestWide();
  if (typeof updateDocumentTitle === "function") updateDocumentTitle();
  if (findLandingAwaitingPlace()) return;
  // Bare /nearby's static list stays as drawn while the hold is on; the one rebuild happens on release.
  // Only while that list is still what is on screen: after a place or another screen replaced it, coming back
  // paints the skeleton instead (screen-entry slide, and the one real render still comes on release).
  if (nearbySkeletonHolding() && _nearbyHoldMode === "static") {
    if (_serverRenderedNearbyList) {
      paintNearbyHold();
      swapStaticChipsForRail();
      // A rail tap that changed nothing leaves nothing to patch; do not let the flag leak to a later render.
      railPatchPending = false;
      return;
    }
    _nearbyHoldMode = "skeleton";
  }
  // A landing's server-rendered list already shows the High Beach default it would otherwise
  // rebuild here (default location, no real fix yet), so keep it. Every early caller -- boot's own
  // reveal, the tree chunks arriving after data has loaded -- would otherwise clear it and repaint
  // the same list, which read as a flicker. Once a real fix lands, the list is rebuilt for real.
  if (serverRenderedNearbyListStillValid()) {
    swapStaticChipsForRail();
    watchTownCrumbFit(); // the kept page's own back chip still gets its title measured
    // The kept list has no pill of its own: a town's Walks button still belongs in the header.
    if (typeof townCategoryContext === "function" && townCategoryContext()) {
      els.inspectorBack.disabled = false;
      els.inspectorBack.setAttribute("aria-label", townBackLabel());
      els.inspectorBack.dataset.leaveTown = "true";
    }
    railPatchPending = false;
    return;
  }
  _serverRenderedNearbyList = false;
  // The reorder animation is for a live update to the list already on screen (GPS/heading
  // moving an item, a filter changing which ones show) -- captured positions only mean
  // something when compared against the same screen's own previous layout. animate=true means
  // this is a screen-entry transition (goToInitialView, returning from Settings/Report/Filters),
  // where the slide itself is the transition; capturing positions here would instead measure
  // wherever the items sat in the screen being left -- lower on Filters, which also renders
  // this list, pushed down by its chip groups -- and animate every item sliding up into place
  // on top of the slide, reading as the list refreshing rather than just the screen changing.
  const previousNearestPositions = animate ? null : captureNearestItemPositions();
  // A browse anchor (tap-to-relocate, or an expanded cluster) means the Nearby view is no
  // longer centred on the real GPS fix -- showing the back arrow here, same as every other
  // screen, gives that moved view a visible, working way back (navigateBack() retraces the
  // anchor push from pushNearbyAnchorHistory, same as the browser's own back button).
  // The arrow is live whenever the browser back button has an app screen to return to, not only
  // when a browse anchor was moved: a /nearby/<slug>/ link tapped from another landing is a
  // Nearby-to-Nearby step with no anchor of its own, and it still has to be undoable here.
  // The forest-wide towns view is the Epping Forest panel, not a town sheet and not the places list.
  const forestView = Boolean(state.townChoosing);
  const townSheet = forestView ? null : townSheetContext();
  // A town category page ("Pubs in Loughton") is headed by that town's own signpost, not the forest's noticeboard.
  const headerScope = forestView || townSheet ? null : townCategoryScope();
  const headerTown = headerScope && !headerScope.def.synthetic ? headerScope.town : null;
  const headerIcon = headerTown
    ? appIconHtml(townButtonIconName(headerTown.signpost) || headerTown.icon || "nearby", "app-icon title-icon title-sign")
    : appIconHtml("epping-forest-sign", "app-icon title-icon title-sign");
  setInspectorSelectionChrome({ emoji: townSheet ? townSheetIconHtml(townSheet) : headerIcon, titleLink: townSheet ? null : NEARBY_PATH, showBack: Boolean(state.nearbyAnchor) || canGoBackInApp(), captureSnapshot: animate, keepSlide: preserveScroll, preserveNavHighlight: true, preserveHeaderAction: true });
  els.inspector.classList.add("nearby-overview");
  setNavScreenActive(forestView || townSheet || headerScope || state.walksPage || onTownsPage() ? els.exploreToggle : els.nearbyToggle);
  els.inspectorTools.hidden = false;
  // The overview keeps the tools row in the shared shell, but it is normally empty because the
  // install prompt is hidden. Collapse that empty row so the Nearby heading starts immediately
  // below the sheet chrome instead of leaving a blank band above it.
  syncInspectorToolsVisibility();
  const categoryLabel = forestView ? null : nearbyCategoryLabel();
  const townScope = forestView ? null : townCategoryScope();
  const townPending = forestView ? false : townCategoryPending();
  // A synthetic scope (a town under filters of the reader's own) keeps the town sheet's header: no breadcrumb, no category title.
  const categoryScope = townScope && !townScope.def.synthetic ? townScope : null;
  // Places, Nearby and Walks across the whole forest share one header treatment: the forest chooser, the
  // homepage and the other top-level tabs all use the product name (FOREST_TOP_LEVEL_TITLE) with the forest tagline under it, so
  // moving between the tabs changes only the content (the Nearby summary line moves into the content, js/app.js overviewSummaryHtml).
  const forestWideTopLevel = !forestView && forestTopLevelHeader();
  if (townSheet && !categoryScope) els.inspectorTitle.innerHTML = townSheetTitleHtml(townSheet);
  else if (forestView || forestWideTopLevel) els.inspectorTitle.textContent = FOREST_TOP_LEVEL_TITLE;
  else els.inspectorTitle.textContent = categoryScope ? townCategoryTitleText(categoryScope) : townPending ? townCategoryLoadingTitle() : categoryLabel || FOREST_TOP_LEVEL_TITLE;
  // The town breadcrumb belongs to the header, above the heading. While the town is still unknown the generated
  // page's own crumb (if it is on screen) stays; anywhere the town scope is not in force there is none.
  // On a town the back button leaves the town for the whole forest and says so.
  if (townSheet || townScope) {
    els.inspectorBack.disabled = false;
    els.inspectorBack.setAttribute("aria-label", townBackLabel());
    els.inspectorBack.dataset.leaveTown = "true";
  }
  syncTownCrumb(categoryScope ? townCrumbHtml(categoryScope) : townSheet ? forestCrumbMarkup() : townPending ? null : "");
  if (nearbySkeletonHolding()) {
    paintNearbyHold(animate);
    railPatchPending = false;
    return;
  }
  // The town About tab is text to read: no "Something missing" control and no gap under its last block.
  const townAboutOpen = typeof townPageTab === "function" && townPageTab() === "about";
  const listHtml = forestView ? forestPanelHtml() : overviewNearestListHtml();
  nearbyCueSettle();
  if (typeof nearbyLockAfterRender === "function") setTimeout(nearbyLockAfterRender, 0);
  // After the list (never above it): the line must not push the first results down a small screen.
  const sunsetHtml = nearbyTooFar() ? "" : nearbySunsetLineHtml();
  // While a location request is pending, one line above the list says so (and, after 8 s, offers a way out). The list itself stays.
  const locatingHtml = forestView ? "" : nearbyLocatingLineHtml();
  const nearestSummary = `${locatingHtml}${listHtml}${sunsetHtml}${townAboutOpen ? "" : nearbyMissingToggleHtml()}`;
  els.inspectorType.classList.toggle("town-sheet-line", Boolean(townSheet && !categoryScope));
  els.inspectorType.classList.toggle("forest-sheet-line", Boolean(!(townSheet && !categoryScope) && (forestView || forestWideTopLevel)));
  // The town sheet's header is the sign, the name and the town's one-line tagline; the reader's distance from the town is not shown.
  if (townSheet && !categoryScope) els.inspectorType.innerHTML = townSheetLineHtml(townSheet);
  else if (forestView || forestWideTopLevel) els.inspectorType.innerHTML = forestSheetLineMarkup(escapeHtml);
  else els.inspectorType.textContent = overviewHeadingText();
  // The town entrance class dropping once it has played is not content: the About pictures keep their nodes.
  const keyed = (locatingHtml + listHtml + sunsetHtml).replace(/ town-enter| data-enter="[^"]*"/g, "");
  const listKey = overviewListKeyOf(window.TownTrains ? window.TownTrains.withoutBlock(keyed) : keyed);

  // The town About tab and the forest panel have no list: the same markup again keeps its nodes, so their pictures are not re-created
  // (and re-decoded) on every GPS fix.
  if (!animate && listKey === _overviewListKey && els.inspectorBody?.querySelector(".nearest-list.overview-list, .town-about, [data-forest-panel], .nearby-walks")) return;

  if (townAboutOpen && !animate && servedTownAboutStands()) return;

  _overviewListKey = listKey;
  _overviewKeyRailHtml = lastOverviewRailHtml;
  const patchInPlace = railPatchPending && !animate;
  railPatchPending = false;
  const restoreListFocus = animate ? null : holdNearbyListFocus();
  const holdNudge = preserveScroll ? holdListPlaceForNudge() : null;
  const holdCue = preserveScroll ? nearbyCueHold() : null;
  const keepPlace = holdNudge || holdCue ? () => {
    const nudged = holdNudge ? holdNudge() : 0;
    return nudged + (holdCue ? holdCue.shift(nudged) : 0);
  } : null;
  if (patchInPlace && patchOverviewBody(nearestSummary)) {
    _serverRenderedNearbyList = false;
    if (typeof updateDocumentTitle === "function") updateDocumentTitle();
    updateOverviewDirectionArrows();
    hydrateOverviewBusStopDirections();
    armTownListMore();
    if (forestView) syncTownHoverRows();
  } else {
    transitionInspectorBody(nearestSummary, animate === "forward" ? "forward" : animate ? "back" : null, () => {
      if (forestView) syncTownHoverRows();
      updateOverviewDirectionArrows();
      hydrateOverviewBusStopDirections();
      armTownListMore();
      animateNearestItemReorder(previousNearestPositions);
    }, { preserveScroll, keepPlace });
    holdCue?.settle();
  }
  restoreListFocus?.();
  announceFilterNudge();
  // A category landing path is already the user's navigation target.  Nearby is re-rendered
  // by location/radius updates after boot, but those incidental renders must not canonicalise
  // /nearby/<slug>/ to /nearby?radius=30 and lose the category lens from the address bar.
  // goToInitialView() still calls syncHashFromSelection() after this function when the reader
  // explicitly navigates back to ordinary Nearby.
  if (!filterKeysFromFindPath(window.location.pathname).length) syncHashFromSelection();
}

// A refresh in place takes the list's rows out of the page and puts the same nodes back, which drops keyboard focus to
// the page. Call before the swap; the returned function gives the focus back (without scrolling) if the node survived.
// The footer's "Something missing from here?" control is rebuilt each time, so its focus goes to the new one. A Show everything
// button that went (the line about the filters and the count at the foot stand in for each other) passes it to the other one, else
// to the first row, else to the category rail, and brings it into view: it is not where the reader was.
function holdNearbyListFocus() {
  const held = document.activeElement;
  const footer = "#inspectorBody [data-action='nearby-missing']";
  const inFooter = Boolean(held && held.matches?.(footer));
  if (!inFooter && !held?.closest?.("#inspectorBody .nearest-list")) return null;
  const focusVisible = held.matches(":focus-visible");
  const wasShowEverything = held.matches("[data-nearby-show-everything]");
  return () => {
    if (document.activeElement !== document.body) return;
    const focused = inFooter ? document.querySelector(footer) : held;
    const target = focused?.isConnected ? focused : wasShowEverything ? showEverythingFocusFallback() : null;
    if (!target) return;
    // The list's own focusin handler brings a focused row fully into view (js/nav.js); giving focus back is not the reader moving.
    const scroller = els.inspector && els.inspector.querySelector(".inspector-scroll");
    const at = scroller ? scroller.scrollTop : 0;
    target.focus({ preventScroll: true, focusVisible });
    if (target !== focused) target.scrollIntoView({ block: "nearest" });
    else if (scroller) scroller.scrollTop = at;
  };
}

function showEverythingFocusFallback() {
  const find = (selector) => els.inspectorBody.querySelector(selector);
  return find("[data-nearby-show-everything]") || find(".nearest-list > li:not(.nearest-more):not([aria-hidden]) :is(button, a)") || find(".filter-rail button");
}

// One quiet line at the foot of the Nearby list in the last two hours of light (js/sunset.js), or "".
function nearbySunsetLineHtml(now = new Date()) {
  const text = sunsetLineText(now);
  return text ? `<p class="source-note nearby-sunset">${escapeHtml(text)}</p>` : "";
}

// The list's identity for "did anything change".
function overviewListKeyOf(listHtml) {
  return listHtml;
}

// The town category's "‹ <Town>" breadcrumb is the first thing in the panel header (above the heading), not part of the
// list body. `html` "" removes it, null leaves whatever is there, and the same markup again keeps the node (the
// generated page's own crumb survives the handoff untouched).
// A short title sits centred against the badge with the chip in the corner beside it ("inline"); a title long enough to run
// under the chip drops below the chip's row ("stacked", the CSS default). Measured, not guessed: the title's real lines
// against the chip's box, again whenever the title text, the width or the fonts change.
let crumbFitWatching = false;
function fitTownCrumb() {
  fitCrumbPill(els.inspectorTitleSection);
}
function watchTownCrumbFit() {
  const section = els.inspectorTitleSection;
  if (crumbFitWatching || !section || typeof MutationObserver !== "function") return;
  crumbFitWatching = true;
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fitTownCrumb(); });
  };
  new MutationObserver(queue).observe(section, { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", queue);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
  queue();
}
function syncTownCrumb(html) {
  const section = els.inspectorTitleSection;
  if (html === null || !section || typeof section.querySelector !== "function") return;
  watchTownCrumbFit();
  const current = section.querySelector(":scope > .town-crumb");
  if (!html) {
    if (current) current.remove();
    return;
  }
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const next = holder.firstElementChild;
  if (!next) return;
  if (!current) section.insertBefore(next, section.firstChild);
  else if (current.outerHTML !== next.outerHTML) current.replaceWith(next);
}

// A filter-rail change alters which places show, not which screen the reader is on, so the panel
// does not slide. The rail node is kept and patched (patchRail), and the list is merged by place: rows that
// stay keep their node and slide to their new position, new rows step in one after another, rows that go
// fade out from where they were. `motion: false` (a GPS or heading refresh, or reduced motion) keeps the rail
// node too, so an open card and the focus inside it survive, but swaps the list without animating. Returns
// false (caller rebuilds the body the ordinary way) when the old body has no live rail to keep (e.g. the
// first render over a skeleton), when that rail is nested in a wrapper rather than a direct child of the body,
// or when the new markup's rail is not top level, since there is then no node to keep and patch.
function patchOverviewBody(html, keep = null, { motion = true } = {}) {
  const body = els.inspectorBody;
  const oldRail = body && body.querySelector(".filter-rail:not(.nearby-category-nav)");
  // Only a rail that is a direct child of the body can be kept while its siblings are swapped; a rail nested in another screen's
  // wrapper (the walk page's article) would have its whole wrapper removed with the siblings.
  if (!oldRail || oldRail.parentNode !== body || typeof oldRail.querySelector !== "function" || !oldRail.querySelector(".rail-peek-wrap")) return false;
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const newRail = tpl.content.querySelector(".filter-rail");
  if (!newRail || newRail.parentNode !== tpl.content) return false;
  const listMotion = motion && !prefersReducedMotion();
  // Rows swapped under the reader can clamp or anchor the scroll offset; that is not a scroll gesture.
  railScrollFreezeUntil = performance.now() + RAIL_SETTLE_MS;

  const scroll = els.inspector && els.inspector.querySelector(".inspector-scroll");
  const scrollTop = scroll ? scroll.scrollTop : 0;
  // The excluded-results line is kept like a row, so a data refresh rewords it in place instead of replacing it.
  const keyOf = (li) => li.classList.contains("nearest-hidden-near") ? "hidden-near" : li.classList.contains("nearest-excluded") ? "excluded" : nearestItemDomKey(li.querySelector("[data-overview-type][data-overview-key]"));
  const oldItems = new Map();
  // Kept in every mode: rows that stay keep their node (and icon <img>) even when nothing animates.
  body.querySelectorAll('.nearest-list > li:not([aria-hidden="true"])').forEach((li) => {
    const key = keyOf(li);
    if (!key) return;
    if (!listMotion) { oldItems.set(key, { el: li }); return; }
    const rect = li.getBoundingClientRect();
    // left is from the list's edge: card rows sit 4px outside it (negative margin), the excluded line does not.
    oldItems.set(key, { el: li, top: rect.top, left: rect.left - li.parentElement.getBoundingClientRect().left, width: li.offsetWidth });
  });

  patchRail(oldRail, newRail, { animate: motion });

  // Everything around the rail (a note above it, the results heading, notices, list) is replaced; the rows are carried
  // across by place below so they are not rebuilt. What the new markup puts before its rail goes before the kept rail,
  // never after it.
  // The thank-you line after a check (communityShowThanks) is not in the new markup and has its own timer: it stays with the
  // list it sits above, and goes with it when the new markup has no list.
  const thanks = tpl.content.querySelector(".nearest-list") ? body.querySelector("#communityThanks") : null;
  Array.from(body.children).forEach((node) => { if (node !== oldRail && node !== keep && node !== thanks) node.remove(); });
  let beforeRail = true;
  Array.from(tpl.content.childNodes).forEach((node) => {
    if (node === newRail) { beforeRail = false; return; }
    body.insertBefore(node, beforeRail ? oldRail : keep);
  });
  if (thanks) body.querySelector(".nearest-list").before(thanks);
  // A card or fold move still running carries the new nodes along from where it has got to.
  const running = _railMotion.get(oldRail);
  if (running) running.rehome();
  if (!listMotion) {
    const plain = body.querySelector(".nearest-list");
    if (plain) mergeNearestList(plain, oldItems, keyOf, { animate: false });
    if (scroll) scroll.scrollTop = scrollTop;
    return true;
  }

  const list = body.querySelector(".nearest-list");
  if (!list) {
    Array.from(body.children).filter((node) => node !== oldRail && node !== keep)
      .forEach((node) => node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out", fill: "backwards" }));
    return true;
  }
  mergeNearestList(list, oldItems, keyOf);
  return true;
}

// ---- Nearby rail motion --------------------------------------------------------------------------------
// The card slides in from just above its rest (no scale) and the rows below glide with it. Layout is never animated: the
// card's space is claimed at once and what the reader sees is clipped back to it (the rail's clip-path) while everything
// after the rail rides a translateY by the same amount, with the same duration and easing, so the whole sheet moves as one
// piece. Only transform, opacity and clip-path run per frame.
// The clip stops at the rail's own top edge: the rail is not sticky and paints nothing above itself.
const RAIL_CLIP_TOP = "0px";
const RAIL_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
// Closing and folding use one soft deceleration (it leaves briskly and settles slowly, with no hard stop on a sub-pixel tail).
// Opening uses the same decelerating curve as a switch (the sheet, card and list never overshoot). The card, the list and the rule share one
// curve and one duration per move. The chips unroll in from the left, staggered, and the group icons pop (peak 1.1) as
// independent decorative animations that the move never waits for. No card is ever scaled (scaling squashes its text): it slides and the rail's clip cuts it.
const RAIL_CLOSE_EASE = "cubic-bezier(0.4, 0.3, 0.2, 1)";
const RAIL_OPEN_EASE = RAIL_EASE;
const RAIL_OPEN_MS = 240;
const RAIL_CLOSE_MS = 180;
const RAIL_SWITCH_MS = 220;
const RAIL_FOLD_MS = 260;
const RAIL_FADE_MS = 140;
// The group icons pop out as the rail unfolds: a small spring (the only overshoot in the rail; the card, clip, list and followers never overshoot),
// each icon a step after the one on its left, the delay capped so the last one is not left waiting.
const RAIL_POP_PEAK_AT = 0.6;
const RAIL_POP_MS = 300;
const RAIL_POP_STAGGER_MS = 28;
const RAIL_POP_MAX_STEPS = 4;
// A group's chips unroll in from the left like a strip scrolling into view, one a step after the one before (index capped).
const RAIL_CHIP_FROM = -28;
const RAIL_CHIP_MS = 260;
const RAIL_CHIP_STAGGER_MS = 24;
const RAIL_CHIP_MAX_STEPS = 6;
// The count badge's appear, disappear and digit swap: quick, so they never lag the tap.
const RAIL_BADGE_MS = 130;
// A closing card's contents fade linearly over this share of the move (never snapping to 0), while the clip carries on.
const RAIL_CLOSE_FADE = 0.55;
const RAIL_SETTLE_MS = 300;
// Scroll events until this time are the layout settling after a card move, not the reader (nav.js).
let railScrollFreezeUntil = 0;
// One in-flight card move per rail: { anims, hold, meta, finish }.
const _railMotion = new WeakMap();
let _railResizeObserver = null;
// The chip row the shared observer watches besides the strip (it is disconnected wherever the strip is re-observed).
let _railObservedRow = null;

// While a rail move runs the layout is already final and a translate hides the difference, so the browser also
// moving the scroll offset to keep an anchor still would count it twice: the scroller opts out of scroll
// anchoring (css/inspector.css, .is-rail-moving) for exactly the length of the move. Returns the release.
// Counted per scroller: a rebuilt rail can start a move while the old one still runs, and only the last release
// may lift the opt-out (and drops the browser's stale anchor first, see below).
const _anchoringHolds = new WeakMap();
function suspendScrollAnchoring(nav) {
  const scroller = nav.closest(".inspector-scroll");
  if (!scroller) return () => {};
  _anchoringHolds.set(scroller, (_anchoringHolds.get(scroller) || 0) + 1);
  scroller.classList.add("is-rail-moving");
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (_anchoringHolds.get(scroller) || 1) - 1;
    _anchoringHolds.set(scroller, left);
    if (left === 0) {
      // The browser keeps the anchor it picked before the move through the opt-out, so lifting it would measure the
      // card's layout change against that stale anchor and scroll the list back by the card's height, a frame after
      // the move ends. A scroll that is not the reader's drops the anchor: out and back within the task, nothing paints.
      // The write cancels a fling that is live at this instant (the move ends 250-400ms after a tap, so that is rare;
      // tracked in issue #1216). Nothing to drop on a sheet that cannot scroll.
      if (scroller.scrollHeight > scroller.clientHeight) {
        const at = scroller.scrollTop;
        scroller.scrollTop = at > 0 ? at - 1 : at + 1;
        scroller.scrollTop = at;
      }
      scroller.classList.remove("is-rail-moving");
    }
  };
}

function railFollowers(nav) {
  const followers = [];
  for (let node = nav.nextElementSibling; node; node = node.nextElementSibling) followers.push(node);
  return followers;
}

// Starts the follower translation (everything after the rail) and returns a function that gives
// any follower added since the same animation at the same point in its run. A save or a GPS refresh replaces the
// nodes after the rail while a move is running (patchOverviewBody); without this the new nodes would sit at
// their final place and the list would step.
function followRailMove(nav, frames, timing, anims, railAnim) {
  const followed = new Set();
  let started = false;
  const apply = () => {
    for (const el of railFollowers(nav)) {
      if (followed.has(el)) continue;
      const anim = el.animate(frames, timing);
      // A follower that arrives mid-run joins at the rail's own point in the run (the rail's animation is the one
      // clock that is never replaced).
      // Sharing its start time (not copying its current time) keeps them in step through the frame the copy lands in.
      if (started) {
        if (railAnim.startTime != null) anim.startTime = railAnim.startTime;
        else {
          // The rail's own start is still pending (the redraw landed before its first frame). Copying its current time
          // would start this copy a frame after the rail for the whole move, so hold it at the rail's point and share
          // the rail's start time the moment the rail has one.
          anim.pause();
          anim.currentTime = railAnim.currentTime || 0;
          railAnim.ready.then(() => { if (anim.playState !== "idle" && railAnim.startTime != null) anim.startTime = railAnim.startTime; }, () => {});
        }
      }
      followed.add(el);
      anims.push(anim);
    }
    started = true;
  };
  apply();
  return apply;
}

function railIndex(nav, key) {
  return Array.from(nav.querySelectorAll(".rail-ico")).findIndex((icon) => icon.dataset.railKey === key);
}

// The open icon's centre-bottom as the indicator's translate, or null with no open icon. Pure layout reads.
function railIndicatorSpot(nav) {
  const ind = nav.querySelector(".rail-ind");
  const open = nav.querySelector(".rail-ico.is-open");
  if (!ind || !open) return null;
  return {
    x: open.offsetLeft + open.offsetWidth / 2 - ind.offsetWidth / 2,
    y: open.offsetTop + open.offsetHeight - ind.offsetHeight - 1,
  };
}

// The edge fade says "the row scrolls this way": it shows only while the chip row overflows and is not at its end.
// The row's extent comes from the chips' layout offsets, not scrollWidth: a chip's entrance transform (translateX,
// up to ~400ms) would otherwise make a row that overflows by a few pixels read as fitting. One class write, no layout
// change. Trade-off: this is the first line of placeRailIndicator, so its reads can follow the caller's writes (one
// extra layout per patch); threading the result through the callers' read phases would couple every call site to it.
function syncRailFade(nav) {
  const card = nav.querySelector(".rail-peek");
  const chips = card && card.querySelector(".rail-peek-chips:not(.is-leaving)");
  if (!chips) return;
  if (!nav._railFadeBound) {
    nav._railFadeBound = true;
    nav.addEventListener("scroll", (event) => {
      if (event.target.classList && event.target.classList.contains("rail-peek-chips")) syncRailFade(nav);
    }, { capture: true, passive: true });
  }
  // A rebuilt row is observed again (one observer, so observing the same row twice is a no-op).
  if (_railResizeObserver && _railObservedRow !== chips) {
    if (_railObservedRow) _railResizeObserver.unobserve(_railObservedRow);
    _railResizeObserver.observe(chips);
    _railObservedRow = chips;
  }
  let more = false;
  const first = chips.firstElementChild;
  const last = chips.lastElementChild;
  if (!card.hidden && first && last) {
    const style = getComputedStyle(chips);
    const extent = last.offsetLeft - first.offsetLeft + last.offsetWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    more = extent - chips.clientWidth > 1 && chips.scrollLeft + chips.clientWidth < extent - 2; // offsets are rounded: a row scrolled to its end can read up to ~1.5px short
  }
  card.classList.toggle("has-more-chips", more);
}

// Puts the open-icon indicator under the open icon. It slides between icons; reappearing after a close it
// starts in place and fades in.
// `spot` is a railIndicatorSpot already read in a caller's batched read phase (the strip does not move with the card).
function placeRailIndicator(nav, { slide = false, from: seen = null, spot = null } = {}) {
  syncRailFade(nav);
  const ind = nav.querySelector(".rail-ind");
  if (!ind) return;
  const open = nav.querySelector(".rail-ico.is-open");
  if (!open) {
    ind.classList.remove("is-shown");
    return;
  }
  // Every read first, then the writes: one layout, however the indicator moves.
  const { x, y } = spot || railIndicatorSpot(nav);
  const next = `translate(${x}px, ${y}px)`;
  const wasShown = ind.classList.contains("is-shown");
  // `seen` is where the reader last saw it, read before a card move in flight was finished (finishing places the
  // indicator at the new icon at once, which would otherwise read as "already there" and never slide).
  const from = slide && wasShown ? (seen || getComputedStyle(ind).transform) : null;
  const placed = from && from !== "none" ? new DOMMatrixReadOnly(from) : null;
  ind.style.transform = next;
  ind.classList.add("is-shown");
  if (placed && (Math.abs(placed.m41 - x) > 0.5 || Math.abs(placed.m42 - y) > 0.5)) {
    // fill backwards: a frame that samples it a hair before its start time still shows the origin, not the end.
    ind.animate([{ transform: from }, { transform: next }], { duration: RAIL_SWITCH_MS, easing: RAIL_EASE, fill: "backwards" });
  }
}

// Called wherever a rail has just been inserted (first render, a rebuilt body, the static swap): the
// indicator needs layout to find its icon, and again whenever the strip is resized or re-wrapped.
function railAfterInsert() {
  const nav = els.inspectorBody && els.inspectorBody.querySelector(".filter-rail:not(.nearby-category-nav)");
  if (!nav || typeof nav.querySelector !== "function") return;
  if (typeof ResizeObserver === "function") {
    if (!_railResizeObserver) {
      _railResizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const owner = entry.target.closest(".filter-rail");
          if (owner && !_railMotion.has(owner)) placeRailIndicator(owner);
        }
      });
    }
    _railResizeObserver.disconnect();
    const strip = nav.querySelector(".rail-strip");
    if (strip) _railResizeObserver.observe(strip);
    _railObservedRow = null; // disconnected above: placeRailIndicator (syncRailFade) observes the live chip row
  }
  placeRailIndicator(nav);
}

// One count badge changes: the old digit slides out as the new one slides in.
function syncRailBadge(icon, next, motion) {
  const disc = icon.querySelector(".rail-ico-disc");
  const oldBadge = disc.querySelector(".rail-ico-n");
  const newBadge = next.querySelector(".rail-ico-n");
  if (!oldBadge && !newBadge) return;
  if (!oldBadge) {
    const badge = newBadge.cloneNode(true);
    disc.appendChild(badge);
    if (motion) badge.animate([{ opacity: 0, transform: "scale(0.4)" }, { opacity: 1, transform: "none" }], { duration: RAIL_BADGE_MS, easing: RAIL_EASE, fill: "backwards" });
    return;
  }
  if (!newBadge) {
    if (motion) {
      const ghost = oldBadge.cloneNode(true);
      disc.appendChild(ghost);
      ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.4)" }], { duration: RAIL_BADGE_MS, easing: RAIL_EASE })
        .finished.then(() => ghost.remove(), () => ghost.remove());
    }
    oldBadge.remove();
    return;
  }
  const value = oldBadge.querySelector(".rail-n-val");
  const text = newBadge.textContent;
  if (value.textContent === text) return;
  if (motion) {
    const ghost = value.cloneNode(true);
    ghost.classList.add("is-ghost");
    oldBadge.appendChild(ghost);
    ghost.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-70%)", opacity: 0 }], { duration: RAIL_BADGE_MS, easing: RAIL_EASE })
      .finished.then(() => ghost.remove(), () => ghost.remove());
    value.animate([{ transform: "translateY(70%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: RAIL_BADGE_MS, easing: RAIL_EASE, fill: "backwards" });
  }
  value.textContent = text;
}

function setTextIfChanged(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

function copyAttributes(target, source, names) {
  for (const name of names) {
    const value = source.getAttribute(name);
    if (value === null) target.removeAttribute(name);
    else if (target.getAttribute(name) !== value) target.setAttribute(name, value);
  }
}

// The card's live parts for the same open group: the chip states, edited in place so the
// nodes (and any focus on them) stay.
function syncRailPeekContents(card, next) {
  const nextChips = new Map(Array.from(next.querySelectorAll(".rail-chip"), (chip) => [chip.dataset.railSub, chip]));
  card.querySelectorAll(".rail-chip").forEach((chip) => {
    const fresh = nextChips.get(chip.dataset.railSub);
    if (!fresh) return;
    chip.className = fresh.className;
    copyAttributes(chip, fresh, ["aria-pressed"]);
  });
}

// The card as `next` describes it (a different group, or shown/hidden), no animation.
function applyRailPeekState(card, next) {
  card.hidden = next.hidden;
  card.dataset.railPeek = next.dataset.railPeek;
  card.querySelector(".rail-peek-title").innerHTML = next.querySelector(".rail-peek-title").innerHTML;
  const chips = card.querySelector(".rail-peek-chips");
  chips.innerHTML = next.querySelector(".rail-peek-chips").innerHTML;
  chips.scrollLeft = 0; // a different group's row starts from its first chip
  syncRailPeekContents(card, next);
}

function paintOf(el) {
  const style = getComputedStyle(el);
  return { opacity: style.opacity, transform: style.transform === "none" ? "none" : style.transform };
}

// Moves the card from its current state to the one `fresh` describes. Interrupting a move in flight
// starts from where the reader sees it; a repeat of the state already on its way leaves the move running.
function syncRailPeek(nav, fresh, { animate, read = null }) {
  const wrap = nav.querySelector(".rail-peek-wrap");
  const card = wrap.querySelector(".rail-peek");
  const next = fresh.querySelector(".rail-peek");
  const fromKey = card.dataset.railPeek;
  const toKey = next.dataset.railPeek;
  if (fromKey === toKey) {
    if (toKey) syncRailPeekContents(card, next);
    return;
  }
  const reduced = prefersReducedMotion();
  // The card changing the layout under the list can shift the scroll offset; that is not the reader scrolling.
  railScrollFreezeUntil = performance.now() + RAIL_SETTLE_MS;
  const live = _railMotion.get(nav);
  // A fold in flight has no card to carry: the card move starts from the settled layout.
  const liveCard = live && live.kind !== "fold" ? live : null;
  let from = 0;
  let carry = null;
  let carryHidden = 0;
  if (animate && !reduced) {
    if (liveCard) {
      from = liveCard.extentNow();
      carry = paintOf(card);
    } else {
      from = wrap.offsetHeight;
      // An unfold in flight (a wrapped strip, a landing's card) still hides part of the layout below the rail:
      // carry that into the card move so the list goes on from where the reader sees it instead of snapping.
      if (live) carryHidden = Math.max(0, live.hold - live.extentNow());
    }
  }
  if (live) live.finish();
  // The outgoing chips' place in the card, read before anything is written (the clone is laid over it below).
  let chipsAt = null;
  if (animate && !reduced && fromKey && toKey) {
    const old = card.querySelector(".rail-peek-chips");
    chipsAt = { top: old.offsetTop - card.offsetTop - card.clientTop, left: old.offsetLeft - card.offsetLeft - card.clientLeft, width: old.offsetWidth };
  }
  if (!animate || reduced) {
    applyRailPeekState(card, next);
    if (animate && toKey) card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: RAIL_FADE_MS, easing: "ease-out", fill: "backwards" });
    return;
  }

  const releaseAnchoring = suspendScrollAnchoring(nav);
  const opening = !fromKey;
  const closing = !toKey;
  const switching = !opening && !closing;
  const dir = switching ? Math.sign(railIndex(nav, toKey) - railIndex(nav, fromKey)) || 1 : 0;
  const anims = [];
  let leaving = null;
  if (switching) {
    leaving = card.querySelector(".rail-peek-chips").cloneNode(true);
    leaving.classList.add("is-leaving");
    leaving.setAttribute("aria-hidden", "true");
    leaving.inert = true;
  }

  // Structure first (no frame is painted in between), then one layout read.
  if (closing) {
    card.dataset.railPeek = "";
    card.inert = true;
  } else {
    applyRailPeekState(card, next);
    card.inert = false;
    if (leaving) {
      card.classList.add("is-moving");
      leaving.style.cssText = `position:absolute;top:${chipsAt.top}px;left:${chipsAt.left}px;width:${chipsAt.width}px;`;
      card.appendChild(leaving);
    }
  }
  // One read phase for everything the move needs, then the writes that depend on it.
  const natural = wrap.offsetHeight;
  if (read) read.spot = railIndicatorSpot(nav);
  const target = closing ? 0 : natural;
  const hold = Math.max(natural, from);
  if (hold > natural) wrap.style.minHeight = `${hold}px`;
  const duration = opening ? RAIL_OPEN_MS : closing ? RAIL_CLOSE_MS : RAIL_SWITCH_MS;
  const timing = { duration, easing: opening ? RAIL_OPEN_EASE : closing ? RAIL_CLOSE_EASE : RAIL_EASE, fill: "both" };

  const x0 = hold - from + carryHidden;
  const x1 = hold - target;
  let rehome = null;
  if (x0 !== 0 || x1 !== 0) {
    const railAnim = nav.animate([{ clipPath: `inset(${RAIL_CLIP_TOP} 0 ${x0}px 0)` }, { clipPath: `inset(${RAIL_CLIP_TOP} 0 ${x1}px 0)` }], timing);
    anims.push(railAnim);
    rehome = followRailMove(nav, [{ transform: `translateY(${-x0}px)` }, { transform: `translateY(${-x1}px)` }], timing, anims, railAnim);
    anims.push(nav.animate([{ transform: `translateY(${-x0}px)` }, { transform: `translateY(${-x1}px)` }], { ...timing, pseudoElement: "::after" }));
  }
  if (opening || closing) {
    const hidden = { opacity: 0, transform: "translateY(-8px)" };
    const shown = carry || { opacity: 1, transform: "none" };
    if (closing) {
      // The slide shares the move's curve; the fade is its own linear run over the first part of the same duration.
      anims.push(card.animate([{ transform: shown.transform }, { transform: hidden.transform }], timing));
      anims.push(card.animate([{ opacity: shown.opacity }, { opacity: 0, offset: RAIL_CLOSE_FADE }, { opacity: 0 }], { ...timing, easing: "linear" }));
    } else {
      anims.push(card.animate([carry || hidden, { opacity: 1, transform: "none" }], timing));
      // The row unrolls from the left: each chip eases in a step after the one before it.
      card.querySelectorAll(".rail-peek-chips:not(.is-leaving) .rail-chip").forEach((chip, index) => {
        // Decorative: on its own element, transform and opacity only, never in `anims`, so the move ends on its own schedule.
        chip.animate([{ transform: `translateX(${RAIL_CHIP_FROM}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: RAIL_CHIP_MS, delay: Math.min(index, RAIL_CHIP_MAX_STEPS) * RAIL_CHIP_STAGGER_MS, easing: RAIL_EASE, fill: "backwards" });
      });
    }
  }
  if (switching) {
    anims.push(leaving.animate([{ transform: "none", opacity: 1 }, { transform: `translateX(${-dir * 26}px)`, opacity: 0 }], timing));
    anims.push(card.querySelector(".rail-peek-chips:not(.is-leaving)").animate([{ transform: `translateX(${dir * 26}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], timing));
    anims.push(card.querySelector(".rail-peek-title").animate([{ transform: `translateX(${dir * 14}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], timing));
  }
  railScrollFreezeUntil = performance.now() + duration + 200;

  let done = false;
  const record = {
    kind: "peek",
    hold,
    rehome() { if (!done && rehome) rehome(); },
    // The card area's extent right now: the held layout less what the follower translation is hiding.
    extentNow() {
      const follower = railFollowers(nav)[0];
      if (!follower) return target;
      const transform = getComputedStyle(follower).transform;
      return hold + (transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42);
    },
    finish() {
      if (done) return;
      done = true;
      anims.forEach((anim) => anim.cancel());
      if (leaving) leaving.remove();
      wrap.style.minHeight = "";
      card.classList.remove("is-moving");
      if (closing) {
        card.hidden = true;
        card.inert = false;
        card.querySelector(".rail-peek-title").innerHTML = "";
        card.querySelector(".rail-peek-chips").innerHTML = "";
      }
      if (_railMotion.get(nav) === record) _railMotion.delete(nav);
      // A resize or rotation during the move left the indicator where the old layout had the icon.
      placeRailIndicator(nav);
      // Last: the layout writes above have all landed while the scroller still opts out of anchoring.
      releaseAnchoring();
    },
  };
  _railMotion.set(nav, record);
  Promise.all(anims.map((anim) => anim.finished)).then(() => record.finish(), () => {});
}

// Brings the rail node already on screen to what `fresh` describes without replacing it.
function patchRail(nav, fresh, { animate = true } = {}) {
  // A GPS or heading refresh brings the same rail again: nothing to patch and nothing to measure.
  const signature = fresh.outerHTML;
  if (nav._railSignature === signature) return;
  const motion = animate && !prefersReducedMotion();
  const wasOpen = nav.querySelector(".rail-ico.is-open");
  const indicator = nav.querySelector(".rail-ind");
  const indicatorSeen = motion && wasOpen && indicator && indicator.classList.contains("is-shown") ? getComputedStyle(indicator).transform : null;
  const folding = nav.classList.contains("is-collapsed") !== fresh.classList.contains("is-collapsed");
  fresh.querySelectorAll(".rail-ico").forEach((next) => {
    const icon = nav.querySelector(`.rail-ico[data-rail-key="${next.dataset.railKey}"]`);
    if (!icon) return;
    icon.className = next.className;
    copyAttributes(icon, next, ["aria-pressed", "aria-expanded", "aria-label"]);
    syncRailBadge(icon, next, motion);
  });
  const read = {};
  if (folding) syncRailFold(nav, fresh, { animate });
  // A folded rail has no card, and its strip is not laid out, so there is nothing to move or place.
  else if (!fresh.classList.contains("is-collapsed")) syncRailPeek(nav, fresh, { animate, read });
  placeRailIndicator(nav, { slide: motion && Boolean(wasOpen) && !folding, from: indicatorSeen, spot: read.spot });
  // The slim bar's summary follows the selection (a save from Map setup while folded changes it).
  const fold = nav.querySelector(".rail-fold");
  const nextFold = fresh.querySelector(".rail-fold");
  copyAttributes(fold, nextFold, ["aria-expanded", "aria-label", "title"]);
  setTextIfChanged(fold.querySelector(".rail-fold-hint"), nextFold.querySelector(".rail-fold-hint").textContent);
  const summary = fold.querySelector(".rail-summary");
  const nextSummary = nextFold.querySelector(".rail-summary");
  if (summary.innerHTML !== nextSummary.innerHTML) summary.innerHTML = nextSummary.innerHTML;
  // The live count lives on the nav, outside the (possibly hidden) card, and is edited in place.
  setTextIfChanged(nav.querySelector(".rail-peek-count"), fresh.querySelector(".rail-peek-count").textContent);
  nav._railSignature = signature;
}

// Folds the rail to its slim bar or unfolds it, as one move with everything below: the layout is final at
// once and what the reader sees is clipped back to the animated extent (the rail's clip-path) while the
// list rides a translateY by the same amount -- the same technique as the card, so nothing animates layout
// and the rail never jumps in height. The icon row is one row either way (the bar and the strip share
// it), so only an open card (and a wrapped strip) leaves or joins the layout: the card fades as it goes, the
// icons fade out as a copy laid over the bar and, when unfolding, pop in (peak 1.1) as independent decorative animations
// that the move never waits for. The bar's summary arrives after the space has mostly moved. Reduced motion swaps at once
// and only fades the unfolded icons in.
function syncRailFold(nav, fresh, { animate }) {
  const folding = fresh.classList.contains("is-collapsed");
  const strip = nav.querySelector(".rail-strip");
  const icons = nav.querySelector(".rail-icons");
  const fold = nav.querySelector(".rail-fold");
  const wrap = nav.querySelector(".rail-peek-wrap");
  const card = nav.querySelector(".rail-peek");
  const next = fresh.querySelector(".rail-peek");
  const reduced = prefersReducedMotion();
  railScrollFreezeUntil = performance.now() + RAIL_SETTLE_MS;
  const live = _railMotion.get(nav);
  const motion = animate && !reduced;
  // The extent the reader sees right now: the held layout less what the follower translation hides.
  let from = 0;
  let ghost = null;
  if (motion) {
    const follower = railFollowers(nav)[0];
    const transform = follower ? getComputedStyle(follower).transform : "none";
    from = nav.offsetHeight + (transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42);
    if (folding) {
      // The icons leave as a copy over the bar (the strip itself is about to hide them).
      ghost = document.createElement("div");
      ghost.className = "rail-ghost";
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      icons.querySelectorAll(".rail-ico").forEach((icon) => {
        const copy = icon.cloneNode(true);
        copy.removeAttribute("aria-controls");
        ghost.appendChild(copy);
      });
    }
  }
  if (live) live.finish();
  const releaseAnchoring = motion ? suspendScrollAnchoring(nav) : () => {};

  // Structure first (no frame is painted in between), then one layout read. Folding keeps the open card laid
  // out until the move ends; unfolding applies the card the fresh rail describes.
  nav.classList.toggle("is-collapsed", folding);
  if (!folding || !motion) applyRailPeekState(card, next);
  if (!folding) card.inert = false;
  if (!motion) {
    if (!folding && animate) icons.querySelectorAll(".rail-ico").forEach((icon) => icon.animate([{ opacity: 0 }, { opacity: 1 }], { duration: RAIL_FADE_MS, easing: "ease-out", fill: "backwards" }));
    return;
  }

  const natural = nav.offsetHeight;
  const hold = Math.max(natural, from);
  if (hold > natural) nav.style.minHeight = `${hold}px`;
  if (folding) {
    wrap.style.display = "block";
    strip.appendChild(ghost);
  }
  const timing = { duration: RAIL_FOLD_MS, easing: RAIL_CLOSE_EASE, fill: "both" };
  const x0 = hold - from;
  const x1 = hold - natural;
  const anims = [];
  let rehome = null;
  if (x0 !== 0 || x1 !== 0) {
    const railAnim = nav.animate([{ clipPath: `inset(${RAIL_CLIP_TOP} 0 ${x0}px 0)` }, { clipPath: `inset(${RAIL_CLIP_TOP} 0 ${x1}px 0)` }], timing);
    anims.push(railAnim);
    rehome = followRailMove(nav, [{ transform: `translateY(${-x0}px)` }, { transform: `translateY(${-x1}px)` }], timing, anims, railAnim);
    anims.push(nav.animate([{ transform: `translateY(${-x0}px)` }, { transform: `translateY(${-x1}px)` }], { ...timing, pseudoElement: "::after" }));
  }
  const shown = { opacity: 1, transform: "none" };
  const hidden = { opacity: 0, transform: "translateY(-8px)" };
  if (folding) {
    anims.push(wrap.animate([{ transform: shown.transform }, { transform: hidden.transform }], timing));
    anims.push(wrap.animate([{ opacity: 1 }, { opacity: 0, offset: RAIL_CLOSE_FADE }, { opacity: 0 }], { ...timing, easing: "linear" }));
  } else {
    anims.push(wrap.animate([hidden, shown], timing));
  }
  if (folding) {
    anims.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: RAIL_FADE_MS, easing: "ease-out", fill: "both" }));
    const summary = fold.querySelector(".rail-summary");
    if (summary) anims.push(summary.animate([{ opacity: 0 }, { opacity: 1 }], { duration: RAIL_FADE_MS, delay: RAIL_FOLD_MS / 3, easing: "ease-out", fill: "backwards" }));
  } else {
    icons.querySelectorAll(".rail-ico-disc").forEach((disc, index) => {
      // Decorative, like the chips: never in `anims`, so the fold's record ends at RAIL_FOLD_MS and the pop finishes on its own.
      disc.animate([
        { transform: "scale(0.6)", opacity: 0, easing: RAIL_EASE },
        { transform: "scale(1.1)", opacity: 1, offset: RAIL_POP_PEAK_AT, easing: "ease-in-out" },
        { transform: "scale(1)", opacity: 1 },
      ], { duration: RAIL_POP_MS, delay: RAIL_FOLD_MS / 3 + Math.min(index, RAIL_POP_MAX_STEPS) * RAIL_POP_STAGGER_MS, fill: "backwards" });
    });
  }
  railScrollFreezeUntil = performance.now() + RAIL_FOLD_MS + 200;

  let done = false;
  const record = {
    kind: "fold",
    hold,
    rehome() { if (!done && rehome) rehome(); },
    extentNow() {
      const follower = railFollowers(nav)[0];
      const transform = follower ? getComputedStyle(follower).transform : "none";
      return hold + (transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42);
    },
    finish() {
      if (done) return;
      done = true;
      anims.forEach((anim) => anim.cancel());
      if (ghost) ghost.remove();
      wrap.style.display = "";
      nav.style.minHeight = "";
      if (folding) applyRailPeekState(card, next);
      if (_railMotion.get(nav) === record) _railMotion.delete(nav);
      placeRailIndicator(nav);
      releaseAnchoring();
    },
  };
  _railMotion.set(nav, record);
  Promise.all(anims.map((anim) => anim.finished)).then(() => record.finish(), () => {});
}

// Brings `node` to what `next` describes in place, so unchanged children (the row's icon <img>) keep their
// element and never repaint blank while they re-decode.
function morphNode(node, next) {
  if (node.nodeType !== 1 || next.nodeType !== 1) return;
  // A row's reorder glide (animateNearestItemReorder) lives in its inline style; a patch landing mid-glide must not wipe it.
  const gliding = node._nearestReorderTransitionToken ? "style" : "";
  Array.from(node.attributes).forEach((a) => { if (a.name !== gliding && !next.hasAttribute(a.name)) node.removeAttribute(a.name); });
  Array.from(next.attributes).forEach((a) => { if (a.name !== gliding && node.getAttribute(a.name) !== a.value) node.setAttribute(a.name, a.value); });
  morphChildren(node, next);
}

function morphChildren(node, next) {
  const olds = Array.from(node.childNodes);
  const news = Array.from(next.childNodes);
  news.forEach((child, i) => {
    const old = olds[i];
    if (!old) node.appendChild(child);
    else if (old.nodeType === 3 && child.nodeType === 3) { if (old.nodeValue !== child.nodeValue) old.nodeValue = child.nodeValue; }
    else if (old.nodeType === 1 && child.nodeType === 1 && old.tagName === child.tagName) morphNode(old, child);
    else old.replaceWith(child);
  });
  olds.slice(news.length).forEach((old) => old.remove());
}

// How far past the screen edge a list row still gets its move/enter/leave animation.
const NEARBY_MOTION_MARGIN = 200;
function mergeNearestList(list, oldItems, keyOf, { animate = true } = {}) {
  const rows = Array.from(list.children);
  const nextKeys = new Set(rows.map(keyOf));
  if (!animate) {
    rows.forEach((li) => {
      const kept = oldItems.get(keyOf(li));
      if (!kept) return;
      morphNode(kept.el, li);
      li.replaceWith(kept.el);
    });
    return;
  }
  list.style.position = "relative";

  // Swap the surviving nodes in first, then read every position in one go, and only then write animations: a read between
  // two animate() calls forces a fresh layout each time, which cost ~900ms on a 380-row list at phone speed.
  let entered = 0;
  const settled = rows.map((li) => {
    const kept = oldItems.get(keyOf(li));
    if (kept) {
      morphNode(kept.el, li);
      li.replaceWith(kept.el);
      return { el: kept.el, was: kept.top };
    }
    return { el: li, was: null };
  });
  const listTop = list.getBoundingClientRect().top;
  settled.forEach((row) => { row.top = row.el.getBoundingClientRect().top; });

  // Only rows near the screen are animated. Rows far below the fold cannot be seen moving, and one animation per row
  // (two for an entering one) on a list of hundreds is what made a filter tap slow.
  const reach = (window.innerHeight || 800) + NEARBY_MOTION_MARGIN;
  const nearScreen = (top) => top > -NEARBY_MOTION_MARGIN && top < reach;

  // Leaving rows fade out as detached copies at their old spot, so the survivors can already slide
  // into their final layout without waiting for the fade.
  oldItems.forEach(({ el, top, left, width }, key) => {
    if (nextKeys.has(key) || !nearScreen(top)) return;
    const ghost = el.cloneNode(true);
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.cssText = `position:absolute;left:${left}px;top:${top - listTop}px;width:${width}px;margin:0;pointer-events:none;`;
    list.appendChild(ghost);
    ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.94)" }], { duration: 170, easing: "ease-in" }).finished
      .then(() => ghost.remove(), () => ghost.remove());
  });

  settled.forEach(({ el, was, top }) => {
    if (was == null) {
      if (!nearScreen(top)) return;
      const delay = Math.min(entered++, 9) * 32;
      el.animate([{ opacity: 0, transform: "translateY(18px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 360, delay, easing: "cubic-bezier(0.34, 1.3, 0.64, 1)", fill: "backwards" });
      // The list item is only the layout wrapper and has square corners. Put the fading ring on
      // the rounded card inside it so the new-entry highlight follows the card's shape.
      const card = el.querySelector(".nearest-item") || el;
      card.animate([{ boxShadow: "0 0 0 3px rgba(47, 107, 60, 0.4)" }, { boxShadow: "0 0 0 0 rgba(47, 107, 60, 0)" }], { duration: 900, delay, easing: "ease-out" });
      return;
    }
    const dy = was - top;
    if (Math.abs(dy) > 0.5 && (nearScreen(top) || nearScreen(was))) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "backwards" });
  });
}

function nearestItemDomKey(node) {
  if (!node) return "";
  const type = node.dataset.overviewType || "";
  const key = node.dataset.overviewKey || "";
  if (!type || !key) return "";
  return `${type}:${key}`;
}

function captureNearestItemPositions() {
  if (!els.inspectorBody) return new Map();
  const positions = new Map();
  const items = els.inspectorBody.querySelectorAll(".nearest-item[data-overview-type][data-overview-key]");
  for (const item of items) {
    const key = nearestItemDomKey(item);
    if (!key) continue;
    const rect = item.getBoundingClientRect();
    positions.set(key, { top: rect.top, left: rect.left });
  }
  return positions;
}

function animateNearestItemReorder(previousPositions) {
  if (!els.inspectorBody || !(previousPositions instanceof Map) || previousPositions.size === 0) return;
  const items = els.inspectorBody.querySelectorAll(".nearest-item[data-overview-type][data-overview-key]");
  if (!items.length) return;

  for (const item of items) {
    item.style.transition = "none";
    item.style.transform = "";
    item.style.opacity = "";
  }

  // Where they all are is read before any of them is moved: read in between, the page is laid out again for every row.
  const tops = Array.from(items, (item) => item.getBoundingClientRect().top);
  for (const [i, item] of Array.from(items).entries()) {
    const key = nearestItemDomKey(item);
    if (!key) continue;
    const previous = previousPositions.get(key);

    if (previous) {
      const deltaY = previous.top - tops[i];
      if (Math.abs(deltaY) > 0.5) {
        item.style.transform = `translateY(${deltaY}px)`;
      }
      continue;
    }

    item.style.opacity = "0.74";
    item.style.transform = "translateY(4px)";
  }

  requestAnimationFrame(() => {
    for (const item of items) {
      item.style.transition = "transform 150ms ease-out, opacity 150ms ease-out";
      item.style.transform = "";
      item.style.opacity = "";
      const transitionToken = {};
      item._nearestReorderTransitionToken = transitionToken;
      setTimeout(() => {
        if (item._nearestReorderTransitionToken !== transitionToken) return;
        item.style.transition = "";
        item._nearestReorderTransitionToken = null;
      }, 180);
    }
  });
}

// The forest's own Nearby list or Places, not a town page or the Walks page (css/map-ui.css, the Christmas robin).
function markForestWide() {
  const scope = townCategoryScope();
  const town = !state.townChoosing && (state.townSlug || _serverRenderedTownPage || onTownsPage() || (scope && !scope.def.synthetic));
  els.inspector.classList.toggle("is-forest-wide", !town && !walksPageShowing());
}

function isOverviewScreenActive() {
  return !state.selected && (!state.filterScreenOpen || mapSetupModalActive()) && !state.searchScreenOpen;
}

// --- Nearby cue: a quiet in-list pointer at one row ---
// Replaces the old full-width "You're next to a tree" and "event on now" overlays. The cue teaches how the
// Nearby list works (the row to tap is in the list, with its own points) instead of interrupting the screen:
// the row keeps its normal layout and gains a light accent edge and one line of text. It exists only while the
// Nearby list is on screen and fades with the first of: tapping a row, leaving the cue's own timer.
const NEARBY_CUE_MS = 15000;
// How long a cue eases out before its markup goes (matches the CSS leave animation, 220 ms, plus a little slack).
const NEARBY_CUE_LEAVE_MS = 260;
let nearbyCue = null; // { kind, type, key, text, topOnly, target, onShown, onOpen, onClear, shown }
let nearbyCueTimer = null;

// Asks for a cue on the row (type, key). Returns true only once that row was actually drawn with it: the
// Nearby list is on screen, the row is in the list and, for topOnly, is its first row. `onShown` runs then, so
// "seen" and "alerted" bookkeeping only counts cues the user could see.
function nearbyCueRequest(cue) {
  if (!isOverviewScreenActive()) return false;
  if (nearbyCue && nearbyCue.shown) return false; // one cue at a time: the next fix asks again once it has gone
  // A fix that cannot draw the cue (the row is not in the list, or not first) must not rebuild the list for nothing.
  if (!nearbyCueRowIsListed(cue)) return false;
  nearbyCueClear();
  nearbyCue = { ...cue, shown: false };
  // While boot holds the list nothing is drawn, so the cue stays pending: the one render on release draws the row
  // with it (and "shown"/"alerted" bookkeeping runs then). Asking again later would find the moment gone.
  if (nearbySkeletonHolding()) return false;
  selectOverview();
  const shown = Boolean(nearbyCue && nearbyCue.shown);
  if (!shown) nearbyCue = null;
  else nearbyCueRevealRow();
  return shown;
}

// A cue below the fold is no use: bring its row into view, but never move a list the reader has scrolled.
// Runs right after the render that drew the cue (the immediate path above, or the release of the boot hold).
function nearbyCueRevealRow() {
  if (!els.inspectorBody || typeof els.inspectorBody.querySelector !== "function") return;
  const scroller = els.inspector && typeof els.inspector.querySelector === "function" ? els.inspector.querySelector(".inspector-scroll") : null;
  if (scroller && scroller.scrollTop > 0) return;
  const row = els.inspectorBody.querySelector(".nearest-item.is-cue");
  if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest", behavior: "auto" });
  // Where the reveal left the list: while it is still there, later renders keep the row in view (nearbyCueHold).
  if (scroller && nearbyCue) nearbyCue.restingTop = scroller.scrollTop;
}

// Focus on a row or control of the list: the reader is on it, so a refresh leaves the list where it is.
function nearbyListHasFocus() {
  return Boolean(els.inspectorBody && document.activeElement && els.inspectorBody.contains(document.activeElement));
}

// The reader's own scroll off the resting position (or the keyboard focus moving down the list) ends the hold for good, even
// if they come back to it. Any other scroll is the browser holding the rows still while those above settle to their real
// height (scroll anchoring), so the resting position goes with it.
function nearbyCueListScrolled(top, byReader) {
  const cue = nearbyCue;
  if (!cue || cue.restingTop === undefined || Math.abs(top - cue.restingTop) <= 1) return;
  cue.restingTop = byReader || nearbyListHasFocus() ? undefined : top;
}

// Late data (cattle positions, say) adds rows above a revealed cue and would push it out of view. Called before a
// refresh in place rebuilds the list: null unless the cued row is on screen in a list the reader has neither scrolled nor
// focused since the reveal. Otherwise `shift(moved)` is how far to scroll, after `moved` px of other adjustment, to have the
// cued row in view again, and `settle()` records where the list came to rest.
function nearbyCueHold() {
  const cue = nearbyCue;
  const scroller = els.inspector && typeof els.inspector.querySelector === "function" ? els.inspector.querySelector(".inspector-scroll") : null;
  if (!cue || !cue.shown || !scroller || cue.restingTop === undefined) return null;
  if (nearbyListHasFocus()) {
    cue.restingTop = undefined;
    return null;
  }
  const from = scroller.scrollTop;
  // A scroll whose event has not been heard yet.
  if (Math.abs(from - cue.restingTop) > 1 && readerIsScrollingList()) return null;
  // Layout positions, not getBoundingClientRect: the rows may be mid-way through their reorder animation.
  const down = (node) => { let y = 0; for (let at = node; at; at = at.offsetParent) y += at.offsetTop; return y; };
  const cuedRow = () => {
    const row = els.inspectorBody.querySelector(".nearest-item.is-cue");
    if (!row) return null;
    const top = down(row) - down(scroller);
    return { top, bottom: top + row.offsetHeight };
  };
  // Off screen before the refresh: something other than the late rows moved it, so it is not brought back.
  const was = cuedRow();
  if (!was || was.bottom <= from || was.top >= from + scroller.clientHeight) return null;
  return {
    shift(moved) {
      const top = from + moved;
      const row = cuedRow();
      if (!row) return 0;
      const below = row.bottom - top - scroller.clientHeight;
      return below > 0 ? Math.min(below, row.top - top) : Math.min(0, row.top - top);
    },
    settle() { cue.restingTop = scroller.scrollTop; },
  };
}

// Whether the cue's row is in the list as it would be drawn now (from the data, so a list not yet rebuilt for this
// fix still answers truly): the first in-radius row for a topOnly cue, any displayed row otherwise.
function nearbyCueRowIsListed(cue) {
  if (cue.type !== "tree" && cue.type !== "landmark") return true;
  const entries = headsUpSortedEntries(overviewItemsForActiveFilter()).slice(0, state.nearestItemsCount).filter((entry) => !entry.outOfRadius);
  const keyOf = (entry) => entry.type === "tree" ? treeHashKey(entry.item) : entry.type === "landmark" ? placeHashKey(entry.item) : null;
  return (cue.topOnly ? entries.slice(0, 1) : entries).some((entry) => entry.type === cue.type && keyOf(entry) === cue.key);
}

// Clears the cue (the tree-nudge toggle must not remove an event cue, so it names its own kind).
// `onlyKind` ("nudge", "event" or "adventure") clears just that kind of cue.
function nearbyCueClear(onlyKind) {
  if (onlyKind && nearbyCue && nearbyCue.kind !== onlyKind) return;
  clearTimeout(nearbyCueTimer);
  const gone = nearbyCue;
  nearbyCue = null;
  if (gone && gone.shown && typeof gone.onClear === "function") gone.onClear(Boolean(gone.opened));
  const body = typeof els !== "undefined" && els.inspectorBody;
  if (!body || typeof body.querySelectorAll !== "function") return;
  const instant = typeof prefersReducedMotion === "function" && prefersReducedMotion();
  body.querySelectorAll(".nearest-item.is-cue").forEach((row) => {
    if (row.classList.contains("is-cue-leaving")) return;
    const cueEl = typeof row.querySelector === "function" ? row.querySelector(".nearest-cue") : null;
    if (instant || typeof row.addEventListener !== "function") {
      row.classList.remove("is-cue", "is-cue-in");
      if (cueEl) cueEl.remove();
      return;
    }
    // Ease out, then drop the markup: on the row's own leave animation, or a timer if that never fires.
    // A list rebuild that replaces the row first makes the finish a harmless no-op.
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      row.removeEventListener("animationend", onEnd);
      row.classList.remove("is-cue", "is-cue-in", "is-cue-leaving");
      if (cueEl) cueEl.remove();
    };
    const onEnd = (event) => { if (event.target === row && event.animationName === "nearest-cue-leave") finish(); };
    row.classList.remove("is-cue-in");
    row.classList.add("is-cue-leaving");
    row.addEventListener("animationend", onEnd);
    setTimeout(finish, NEARBY_CUE_LEAVE_MS);
  });
}

// Called once per list build: a cue that was on screen but whose row is no longer drawn with it (the tree stopped
// being the top row, the event left the list) is over, so it must not keep blocking the next cue.
function nearbyCueSettle() {
  if (!nearbyCue || !nearbyCue.shown) return;
  if (nearbyCue.emitted) { nearbyCue.emitted = false; return; }
  nearbyCueClear();
}

// The reader opened the cued row: the cue's own "start" runs, then the cue is over.
function nearbyCueOpened(type, key) {
  const cue = nearbyCue;
  if (cue && cue.shown && cue.type === type && cue.key === key) {
    cue.opened = true;
    if (typeof cue.onOpen === "function") cue.onOpen();
  }
  nearbyCueClear();
}

// Called while the list's rows are built (renderNearestItemsHtml): the class and line for this row, if it is the one.
function nearbyCueForRow(type, key, isTop) {
  const cue = nearbyCue;
  if (!cue || cue.type !== type || cue.key !== key || (cue.topOnly && !isTop) || !isOverviewScreenActive()) return null;
  cue.emitted = true;
  // Only the first draw eases in; a later rebuild of the list redraws the settled state without replaying it.
  const entering = !cue.shown;
  if (!cue.shown) {
    cue.shown = true;
    nearbyCueTimer = setTimeout(nearbyCueClear, NEARBY_CUE_MS);
    if (typeof cue.onShown === "function") cue.onShown();
  }
  return { cls: entering ? " is-cue is-cue-in" : " is-cue", html: `<span class="nearest-cue"><span class="nearest-cue-body">${cue.html || escapeHtml(cue.text)}</span></span>` };
}

// --- Screen transition ---

let _transitionSnapshot = null;
// Whether the page itself was opened on a /find/<slug>/ or /plaques/<slug>/ address (a shared link, a search result): its server-rendered panel is on screen.
const _openedOnFindLanding = /^\/(?:find\/(?!events\/?$)|plaques\/)[a-z0-9-]+\/?$/.test(window.location.pathname);
let _placeScreenDrawn = false;
// The place or tree the panel shows right now; any other screen drawn clears it (transitionInspectorBody).
let _lastPlaceDrawnKey = null;
// The header title when the snapshot was taken: the title sits in the panel header, outside the screen markup, so the ghost does not carry it.
let _transitionSnapshotTitle = "";
let _transitionAnimation = null;
// Counts the whole-screen slides started, so a caller can tell whether its own pass started one (router.js applyRouteFromUrlNow).
let _screenSlideSeq = 0;

// True while the whole-screen slide runs: the map keeps its detail while it stays zoomed in (js/renderer.js overviewDetailTarget).
function screenSlideRunning() {
  return Boolean(_transitionAnimation);
}

function screenSlideSeq() {
  return _screenSlideSeq;
}

// The slide ended or was cancelled: redraw so the map's detail fades back in (nothing else would ask for a frame).
function endScreenSlide() {
  _transitionAnimation = null;
  if (typeof requestDraw === "function") requestDraw();
}

function _cleanupTransition() {
  const scroll = els.inspector && els.inspector.querySelector(".inspector-scroll");
  const screen = scroll && scroll.querySelector(".inspector-screen");
  const ghost  = scroll && scroll.querySelector(".inspector-screen-ghost");
  if (ghost)  ghost.remove();
  // Only the outgoing screen animation is owned by this transition. Cancelling every animation
  // on the screen also cancels child animations (walk chips, icons, etc.) that entered with the
  // replacement markup, cutting their reveal off when the parent slide finishes.
  if (screen) { screen.style.willChange = ""; const body = screen.querySelector(".walk-stop-body"); if (body) body.style.willChange = ""; const inspectorBody = screen.querySelector(".inspector-body"); if (inspectorBody) inspectorBody.style.willChange = ""; }
  if (scroll) { scroll.style.overflow = ""; scroll.style.height = ""; }
}

function resetInspectorScrollPosition(scroll = els.inspector && els.inspector.querySelector(".inspector-scroll")) {
  if (scroll) scroll.scrollTop = 0;
}

function applyScreenTransition(direction, onDone) {
  const scroll    = els.inspector && els.inspector.querySelector(".inspector-scroll");
  const screen    = scroll && scroll.querySelector(".inspector-screen");
  const snapshot  = _transitionSnapshot;
  _transitionSnapshot = null;

  // Every newly-entered screen starts at its own top, including reduced-motion and
  // no-snapshot paths where there is no animation to perform.
  resetInspectorScrollPosition(scroll);
  // A switch between the shared tabs of one place moves only the content under the strip (js/section-tabs.js), never the whole panel.
  const tabSwitch = Boolean(snapshot && screen && typeof isSectionTabSwitch === "function" && isSectionTabSwitch(snapshot, screen, { before: _transitionSnapshotTitle, after: els.inspectorTitle ? els.inspectorTitle.textContent : "" }));
  if (!direction || !snapshot || !screen || !scroll || tabSwitch || prefersReducedMotion()) {
    if (onDone) onDone();
    resetInspectorScrollPosition(scroll);
    return;
  }

  // Build ghost (outgoing overlay) from pre-captured snapshot
  const ghost = snapshot;
  ghost.classList.add("inspector-screen-ghost");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  // Moving between walk stops keeps the progress bars where they are: only the title and content under them slide.
  const progress = ".walk-stop-panel .walk-segments-row, .walk-stop-panel > .walk-segments";
  // Moving between the views of one walk (the walk, a stop, a tree, the finish card) keeps the header the same way: only the body slides.
  const walkView = ".walk-detail, .walk-stop-panel, .walk-complete";
  const sameWalkView = Boolean(screen.querySelector(walkView) && ghost.querySelector(walkView)
    && _transitionSnapshotTitle && _transitionSnapshotTitle === (els.inspectorTitle ? els.inspectorTitle.textContent : ""));
  const slideBody = sameWalkView && !(screen.querySelector(progress) && ghost.querySelector(progress));
  const slideTarget = screen.querySelector(progress) && ghost.querySelector(progress)
    ? screen.querySelector(".walk-stop-body") : (slideBody ? screen.querySelector(".inspector-body") : null);
  ghost.style.cssText = slideTarget
    ? "position:absolute;top:0;left:0;right:0;pointer-events:none;z-index:1;"
    : "position:absolute;top:0;left:0;right:0;pointer-events:none;z-index:1;background:var(--panel);backdrop-filter:blur(12px);";
  // The header (title, kicker, icon, back) and the progress row stay as they are too: neither is drawn on the outgoing copy, so
  // nothing of them ghosts or drifts while the body slides (the copy keeps their space so the body stays where it was).
  if (slideTarget) {
    // Only when both ends have the bars (the stop body slides); if one end lacks them the whole body slides and the bars go with it.
    const ghostProgress = ghost.querySelector(progress);
    if (ghostProgress && !slideBody) ghostProgress.style.visibility = "hidden";
    ghost.querySelectorAll(".inspector-title-section").forEach((node) => { node.style.visibility = "hidden"; });
    // The outgoing copy's body wrapper has the panel fill: left on, it paints over the kept bars, which then vanish until the slide ends.
    if (!slideBody) ghost.querySelectorAll(".inspector-body").forEach((node) => { node.style.background = "transparent"; });
  }

  // Lock height so the panel doesn't jump as content height changes
  scroll.style.height = scroll.offsetHeight + "px";
  scroll.style.overflow = "hidden";
  scroll.appendChild(ghost);

  const dur    = motionToken("--motion-slow", 280);
  const ease   = motionToken("--ease-in-out", "cubic-bezier(0.4, 0, 0.2, 1)");
  const outX   = direction === "forward" ? "-62%" : "62%";
  const inX    = direction === "forward" ?  "62%" : "-62%";

  const incoming = slideTarget || screen;
  incoming.style.willChange = "transform, opacity";

  const ghostSlide = slideTarget ? (slideBody ? ghost.querySelector(".inspector-body") : ghost.querySelector(".walk-stop-body")) : ghost;
  ghostSlide.animate([
    { transform: "translateX(0)",   opacity: 1 },
    { transform: `translateX(${outX})`, opacity: 0 },
  ], { duration: dur, easing: ease });

  // The new screen also rises a little as it fades in (the shared --space-2 step), so it settles into place rather than sliding flat.
  // A walk stop's body keeps to the sideways move: its progress bars stay put and its content is already moving under them.
  const rise = slideTarget ? "0px" : motionToken("--space-2", "8px");
  const inAnim = incoming.animate([
    { transform: `translate(${inX}, ${rise})`, opacity: 0 },
    { transform: "translate(0, 0)",            opacity: 1 },
  ], { duration: dur, easing: ease, fill: "backwards" });

  _transitionAnimation = inAnim;
  _screenSlideSeq += 1;

  // The progress bar stays put; the highlighted section slides along it from the old stop to the new one.
  if (slideTarget) {
    const marker = screen.querySelector(".walk-segments-marker");
    const oldMarker = ghost.querySelector(".walk-segments-marker");
    if (marker && oldMarker) {
      const step = marker.offsetWidth + 4;
      const from = (Number(oldMarker.dataset.index) - Number(marker.dataset.index)) * step;
      if (from) marker.animate([{ transform: `translateX(${from}px)` }, { transform: "translateX(0)" }], { duration: dur, easing: ease });
    }
  }

  inAnim.finished.then(() => {
    if (_transitionAnimation === inAnim) endScreenSlide();
    _cleanupTransition();
    if (onDone) onDone();
    resetInspectorScrollPosition(scroll);
  }).catch(() => { /* cancelled by next transition */ });
}

// Rows of the Nearby list, kept (detached) when the body is replaced by another screen. Going to a place and back, or to
// another tab and back, rebuilds the list from markup; the stashed row nodes (and their already-decoded icon <img>) are put
// back in place of the freshly built ones, so the icons do not repaint blank. The latest list on screen wins.
let _stashedOverviewRows = new Map();

function overviewRowKey(li) {
  return nearestItemDomKey(li.querySelector("[data-overview-type][data-overview-key]"));
}

function stashOverviewRows() {
  const list = els.inspectorBody && els.inspectorBody.querySelector(".nearest-list.overview-list");
  if (!list || !list.children) return;
  const rows = new Map();
  Array.from(list.children).forEach((li) => {
    if (li.getAttribute("aria-hidden") === "true") return;
    const key = overviewRowKey(li);
    if (key) rows.set(key, { el: li });
  });
  _stashedOverviewRows = rows;
}

function restoreStashedOverviewRows() {
  const list = els.inspectorBody && els.inspectorBody.querySelector(".nearest-list.overview-list");
  if (!list || !list.children || !_stashedOverviewRows.size) return;
  mergeNearestList(list, _stashedOverviewRows, overviewRowKey, { animate: false });
}

function transitionInspectorBody(newHtml, direction, onDone, { preserveScroll = false, keepPlace = null } = {}) {
  _lastPlaceDrawnKey = null;
  const scroll = els.inspector && els.inspector.querySelector(".inspector-scroll");
  let scrollTop = scroll ? scroll.scrollTop : 0;
  // Before onDone, which measures where the rows are to animate them from where they were.
  const settleScroll = () => {
    if (!keepPlace) return;
    scrollTop += keepPlace();
    if (scroll) scroll.scrollTop = scrollTop;
  };
  // GPS/heading refreshes update the current list in place: the live rail node is kept (patched, not
  // rebuilt) so an open card and the focus inside it survive. Only screen entry starts at the top.
  if (preserveScroll && patchOverviewBody(newHtml, null, { motion: false })) {
    _serverRenderedNearbyList = false;
    els.inspectorBody.removeAttribute("aria-busy");
    if (typeof updateDocumentTitle === "function") updateDocumentTitle();
    _transitionSnapshot = null;
    _pendingSnapshotScreen = null;
    settleScroll();
    if (onDone) onDone();
    if (scroll) scroll.scrollTop = scrollTop;
    return;
  }
  // Replacing the initial Nearby content invalidates its server-rendered stand-in.
  _serverRenderedNearbyList = false;
  railScrollFreezeUntil = performance.now() + RAIL_SETTLE_MS;
  stashOverviewRows();
  if (!preserveScroll) materializeScreenSnapshot(newHtml);
  else _pendingSnapshotScreen = null;
  els.inspectorBody.innerHTML = newHtml;
  restoreStashedOverviewRows();
  railAfterInsert();
  // A new screen in the body is not the held list: it is not "busy" (paintNearbyHold sets it again for its own).
  els.inspectorBody.removeAttribute("aria-busy");
  if (typeof updateDocumentTitle === "function") updateDocumentTitle();
  if (preserveScroll) {
    // Restore after hydration/reordering too, since replacing rows can clamp the offset.
    _transitionSnapshot = null;
    settleScroll();
    if (onDone) onDone();
    if (scroll) scroll.scrollTop = scrollTop;
  } else {
    // Entering another screen ends any zoom gesture still holding the pins hidden: its end event
    // may now never reach the map.
    if (typeof endAllZoomGestures === "function") endAllZoomGestures();
    applyScreenTransition(direction, onDone);
  }
}

let _inspectorMotionImage = null;
let _inspectorMotionCanvas = null;

// The location title opts into the same artwork renderer as the map pin. Keep
// its original image in place as the static/reduced-motion fallback.
function drawInspectorIconMotion(motion) {
  const image = _inspectorMotionImage;
  if (!image || !image.isConnected) return false;
  const slug = _iconMotionSlugByPath.get(image.getAttribute("src"));
  if (!motion || !image.complete || !image.naturalWidth || !IconMotion.has(slug)) {
    image.style.display = "";
    if (_inspectorMotionCanvas) _inspectorMotionCanvas.style.display = "none";
    return false;
  }
  if (!_inspectorMotionCanvas) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    canvas.className = image.className;
    canvas.setAttribute("aria-hidden", "true");
    image.after(canvas);
    _inspectorMotionCanvas = canvas;
  }
  const canvas = _inspectorMotionCanvas;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 256, 256);
  IconMotion.draw(ctx, image, slug, 0, 0, 256, motion.elapsed);
  image.style.display = "none";
  canvas.style.display = "";
  return true;
}

// The town arrow pops the app's own history when there is any behind it (its tabs, walks and stops), so it says plain
// "Back"; only with nothing behind it does it leave the town for the whole forest, and then it says so.
function townBackLabel() {
  return canGoBackInApp() ? "Back" : "Back to Epping Forest";
}

// Cancels any in-flight slide and clones the outgoing screen as the ghost for the next transition. Called before the DOM changes.
function captureScreenSnapshot() {
  if (typeof placesMapSettle === "function") placesMapSettle();
  if (_transitionAnimation) {
    _transitionAnimation.cancel();
    endScreenSlide();
    _cleanupTransition();
  }
  const scroll = els.inspector && els.inspector.querySelector(".inspector-scroll");
  const screen = scroll && scroll.querySelector(".inspector-screen");
  _transitionSnapshot = null;
  _transitionSnapshotTitle = els.inspectorTitle ? els.inspectorTitle.textContent : "";
  // The clone is taken when the body is about to be replaced (materializeScreenSnapshot): a swap between two tabs of one place
  // never shows the ghost, so it never pays for copying every card's inline SVG.
  _pendingSnapshotScreen = screen || null;
}

let _pendingSnapshotScreen = null;
function materializeScreenSnapshot(newHtml) {
  const screen = _pendingSnapshotScreen;
  _pendingSnapshotScreen = null;
  if (!screen) return;
  const title = els.inspectorTitle ? els.inspectorTitle.textContent : "";
  const sameTabbedPlace = screen.querySelector(".town-tabs") && String(newHtml).includes("town-tabs")
    && String(_transitionSnapshotTitle || "").trim() === String(title || "").trim();
  if (sameTabbedPlace) return;
  // Web Animations are not cloned: settle a running "How to identify" move first so the ghost shows the card's end state.
  if (typeof treeGuideSettle === "function") treeGuideSettle(screen);
  if (typeof settleWalkEntrances === "function") settleWalkEntrances(screen);
  _transitionSnapshot = screen.cloneNode(true);
  // The outgoing screen is cloned wholesale, ids and all -- and #inspectorTitle,
  // #inspectorBody and friends live inside it. Leaving those on the ghost put duplicate ids
  // in the live DOM for the 310ms of the slide, so any getElementById/#id lookup running
  // during a transition could answer with the frozen outgoing copy instead of the real
  // element. The ghost is aria-hidden and pointer-events:none; nothing needs to address it.
  if (_transitionSnapshot) {
    _transitionSnapshot.removeAttribute("id");
    _transitionSnapshot.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  }
}

// The walk whose header is on screen (js/walk-screen.js renderWalkScreen). Any other screen's chrome replaces it, so this is cleared here.
let walkChromeId = null;

function setInspectorSelectionChrome({ emoji, titleLink = null, showBack, captureSnapshot = true, keepSlide = false, preserveNavHighlight = false, preserveHeaderAction = false }) {
  // Any screen that is not the Nearby list ends a Nearby cue (Search, Settings, Report, a selected place).
  if (nearbyCue && !isOverviewScreenActive()) nearbyCueClear();
  walkChromeId = null;
  // The Nearby list taking the panel again (selectOverview, the one caller with preserveHeaderAction) is not leaving it.
  if (!preserveHeaderAction) _overviewScreenLeft = true;
  // Cancel any in-flight transition and capture a fresh snapshot before DOM changes. keepSlide: the screen already
  // shown is being refreshed in place (a location fix, fresh data), so a slide still bringing it in runs on.
  if (keepSlide) {
    _transitionSnapshot = null;
    _pendingSnapshotScreen = null;
  } else if (captureSnapshot) captureScreenSnapshot();
  else {
    if (_transitionAnimation) {
      _transitionAnimation.cancel();
      endScreenSlide();
      _cleanupTransition();
    }
    _transitionSnapshot = null;
    _pendingSnapshotScreen = null;
  }

  // Every other panel comes through here without preserveHeaderAction (selectOverview is the one caller with it).
  if (!preserveHeaderAction && els.inspector.classList.contains("nearby-overview") && typeof foldRailOnLeavingNearby === "function") foldRailOnLeavingNearby();
  els.inspector.classList.remove("nearby-overview");
  // The compact panel at a walk stop is the walk screen's own (renderWalkScreen sets it again); any other screen is the full sheet.
  setWalkStopClass(false);
  if (!(state.selected && state.selected.type === "walk") && typeof clearWalkBanner === "function") clearWalkBanner();
  // Leaving a walk lets the screen sleep again.
  if (typeof syncScreenAwake === "function") syncScreenAwake();
  // The town breadcrumb above the heading belongs to Nearby alone.
  if (!preserveHeaderAction) syncTownCrumb("");

  // Apply chrome updates
  // Back lives in the nav bar and keeps its cell, so showing it never moves the title or the tabs. With no earlier
  // screen it is disabled, which also draws it invisible (see .nav-back:disabled).
  els.inspectorBack.disabled = !showBack;
  els.inspectorBack.setAttribute("aria-label", "Back");
  els.inspectorBack.removeAttribute("data-leave-town");
  // Only the Community screen shows Sign out in the title panel (communityApplyHeader turns it on).
  const signOut = document.getElementById("communitySignOut");
  if (signOut) signOut.hidden = true;
  els.inspectorTitleEmoji.hidden = !emoji;
  els.inspectorTitleEmoji.setAttribute("aria-hidden", titleLink ? "false" : "true");
  if (emoji && emoji.includes("<")) {
    const html = titleLink
      ? `<a class="inspector-title-link" href="${escapeHtml(titleLink)}" aria-label="Nearby">${emoji}</a>`
      : emoji;
    // The same icon again (a filter change re-renders Nearby) keeps its node, so the image does not repaint blank.
    const next = document.createElement("div");
    next.innerHTML = html;
    morphChildren(els.inspectorTitleEmoji, next);
  } else {
    els.inspectorTitleEmoji.textContent = emoji || "";
  }
  _inspectorMotionImage = showBack ? els.inspectorTitleEmoji.querySelector("img") : null;
  _inspectorMotionCanvas = null;
  setNavScreenActive(null, { preserveHighlight: preserveNavHighlight });
  // Every screen entry point routes through here, so this is where Search stands down;
  // openSearchScreen sets the flag again straight after its own call.
  state.searchScreenOpen = false;
  if (state.searchHighlightResults.length) state.searchHighlightResults = [];
  if (els.searchToggle) els.searchToggle.classList.remove("screen-active");
  if (showBack) {
    state.filterScreenOpen = false;
  }
  if (els.reportToggle) els.reportToggle.classList.remove("active");
  if (els.settingsToggle) els.settingsToggle.classList.remove("active");
  // Every screen change routes through here, so this is the one place the browse-anchor bar
  // needs re-evaluating as the user moves between Nearby, Filters, Settings, Report and a
  // selection (js/nav.js).
  updateNearbyAnchorBar();
}

function markerOpacityFor(kind, item) {
  if (kind === "tree" || kind === "town-tree") return 1;
  // Search results are their own set (buildSearchIconLookup, js/renderer.js), shown full
  // strength regardless of which category filters happen to be active -- a search should never
  // come back dimmed just because Map setup was last left on a different category.
  if (state.searchScreenOpen) return 1;
  const locationSelected = state.selected && ["tree", "town-tree", "landmark", "cow", "path", "water"].includes(state.selected.type);
  if (locationSelected) {
    if (state.selected.type === kind && state.selected.item === item) return 1;
    // The other members of the group the place was picked from are not drawn at all.
    const pickGroup = selectionClusterGroup();
    if (pickGroup && clusterGroupHasItem(pickGroup, item)) return 0;
    // Other places stay fully drawn beside a selection (SELECTION_SIBLING_OPACITY is 1); a place the filter
    // does not match is not drawn at all.
    return SELECTION_SIBLING_OPACITY * filterMarkerOpacityFor(kind, item);
  }
  return filterMarkerOpacityFor(kind, item);
}

function filterMarkerOpacityFor(kind, item) {
  if (!state.overviewFilters.length) {
    return 1;
  }

  // A place the filter does not match is not drawn (0); cows are not hidden by it. At rest a pin is fully drawn or not drawn, never half faded.
  if (kind === "cow") return 1;

  const activePlaceFilters = getActivePlaceFilterKeys();
  if (!activePlaceFilters.length) return 0;
  if (activePlaceFilters.some((filterKey) => matchesPlaceFilter(item, filterKey))) return 1;
  return 0;
}

// --- Focus from overview ---

function focusOverviewItem(type, key) {
  if (!state.userLocation) {
    setStatus("Use my location first.");
    return;
  }
  nearbyCueOpened(type, key);
  state.clusterZoomed = false;
  // The Nearby list only offers members of the expanded group, so a list pick is always one of them.
  const pickGroup = state.clusterExpanded;
  exitClusterExpansion();
  state.selectionCluster = pickGroup;
  // A real selection replaces the Nearby view entirely, so any custom browse point -- and its
  // map dot (drawNearbyAnchorMarker, js/renderer.js) -- goes back to the user's own location
  // rather than lingering for whenever Nearby is next shown.
  // Before state.selected changes below -- see startCameraOriginTransition (js/app.js).
  startCameraOriginTransition();
  state.nearbyAnchor = null;

  if (type === "tree") {
    const tree = findTreeByHashKey(key);
    if (!tree) return;
    const metres = distanceFromUser(tree);
    // The item exists: the panel returns to its expanded default, and the one camera move below (zoomToSelection)
    // is aimed at that settled footprint. reframe: false so the expand does not re-centre the old selection first.
    springInspectorBack({ reframe: false });
    state.selected = { type: "tree", item: tree };
    syncHashFromSelection();
    showPicked((item) => showTreeDetails(item, metres, "Nearest tree"));
    trackSelectionClick("tree", tree, "overview");
    requestDraw();
    return;
  }

  if (type === "town-tree") {
    const tree = findTownTree(key);
    if (!tree) return;
    springInspectorBack({ reframe: false });
    state.selected = { type: "town-tree", item: tree };
    syncHashFromSelection();
    showPicked((item) => showTownTreeDetails(item, distanceFromUser(item)));
    requestDraw();
    return;
  }

  if (type === "landmark") {
    const place = findPlaceByHashKey(key);
    if (!place) return;
    const metres = distanceFromUser(place);
    springInspectorBack({ reframe: false });
    state.selected = { type: "landmark", item: place };
    syncHashFromSelection();
    showPicked((item) => showLandmarkDetails(item, metres));
    trackSelectionClick("landmark", place, "overview");
    requestDraw();
    return;
  }

  if (type === "cow") {
    const cow = findCowByKey(key);
    if (!cow) return;
    const metres = distanceFromUser(cow);
    springInspectorBack({ reframe: false });
    state.selected = { type: "cow", item: cow };
    syncHashFromSelection();
    showPicked((item) => showCowDetails(item, metres));
    trackSelectionClick("cow", cow, "overview");
    requestDraw();
    return;
  }

  if (type === "path") {
    const path = findPathByHashKey(key);
    if (!path) return;
    const metres = distanceFromUserToPath(path);
    springInspectorBack({ reframe: false });
    state.selected = { type: "path", item: path };
    syncHashFromSelection();
    showPathDetails(path, metres);
    startCompassNavigation();
    zoomToSelection();
    trackSelectionClick("path", path, "overview");
    requestDraw();
    return;
  }

  if (type === "water") {
    const water = findWaterByHashKey(key);
    if (!water) return;
    const metres = distanceFromUser(water);
    springInspectorBack({ reframe: false });
    state.selected = { type: "water", item: water };
    syncHashFromSelection();
    showWaterDetails(water, metres);
    startCompassNavigation();
    zoomToSelection();
    trackSelectionClick("water", water, "overview");
    requestDraw();
  }
}

// Keeps the map in its selection state (the selected item's pins and route, not the Nearby pins and
// walking ring) from the moment a selection starts until its camera move has landed. Every
// selection entry point must call this: the renderer hides Nearby content while a selection is
// up and this flag is off, so a path that skips it blanks the map for the whole camera move.
// Waits on any pending inspector transition, the camera tween and the origin slide.
function holdSelectionMapUntilCameraSettles() {
  const transitionToken = {};
  state.selectionTransition.mapHeld = true;
  // Replacing the token abandons any delayed camera start of an earlier selection (its timer
  // returns on the token check), so the "camera not started" flag it set must not outlive it.
  // A caller that does start its own delayed camera sets the flag again after this call.
  state.selectionTransition.viewportPending = false;
  state.selectionTransition.startedAt = performance.now();
  state.selectionMapTransitionToken = transitionToken;
  const settleMapTransition = () => {
    if (state.selectionMapTransitionToken !== transitionToken) return;
    // cameraOriginTransition is only cleared lazily, when cameraOriginPoint() is next read. Nothing
    // reads it after a deep link or a camera-free frame, so judge the slide by its own end time
    // rather than by whether the field is still set, or the map stays in selection state forever.
    const origin = state.cameraOriginTransition;
    const originSliding = Boolean(origin) && performance.now() - origin.startedAt < origin.durationMs;
    if (origin && !originSliding) state.cameraOriginTransition = null;
    if (state.selectionTransition.viewportPending
        || state.viewportAnimationTo != null
        || originSliding) {
      requestAnimationFrame(settleMapTransition);
      return;
    }
    state.selectionTransition.mapHeld = false;
    state.selectionTransition.startedAt = null;
    state.selectionTransition.outgoingIconLookup = null;
    state.selectionMapTransitionToken = null;
    requestDraw();
  };
  requestAnimationFrame(settleMapTransition);
}

function frameSelection() {
  if (typeof animateToHeadingUpNavigationViewport === "function" && selectedNavigationHeadingUpActive()) {
    animateToHeadingUpNavigationViewport(500, { deliberate: true, assumeInspectorOpen: true });
  } else {
    ensureUserAndSelectionVisible({ animate: true, force: true, durationMs: HEADING_UP_NAV_ANIMATION_MS, deliberate: true, assumeInspectorOpen: true });
  }
}

// Draws the page of what has just been picked from the map or a list, and moves the camera to it.
function showPicked(show) {
  prepareTappedPlaceNavigation();
  if (typeof openOnRaisedTown === "function" && openOnRaisedTown((item) => { show(item); updateCompassOverlay(); }, () => frameSelection())) return;
  show(state.selected.item);
  startCompassNavigation();
  zoomToSelection();
}

function zoomToSelection() {
  holdSelectionMapUntilCameraSettles();
  const startCamera = () => {
    state.selectionTransition.viewportPending = false;
    // The origin slide starts with the camera, not with the tap: it was held at its starting point while
    // this camera move waited (see cameraOriginPoint), and the move below reads that starting pose.
    if (state.cameraOriginTransition) {
      state.cameraOriginTransition.startedAt = performance.now();
      state.cameraOriginTransition.held = true;
    }
    frameSelection();
  };
  const doZoom = () => {
    const delay = typeof selectionOutgoingRevealDurationMs === "function"
      ? selectionOutgoingRevealDurationMs()
      : 0;
    if (!delay) {
      startCamera();
      return;
    }
    const transitionToken = state.selectionMapTransitionToken;
    // The camera has not started yet, so the selection hold must not release in the meantime:
    // with the origin slide already over and nothing animating, settleMapTransition would clear
    // the token and the guard below would then drop this zoom for good.
    state.selectionTransition.viewportPending = true;
    setTimeout(() => {
      if (state.selectionMapTransitionToken !== transitionToken) return;
      startCamera();
    }, delay);
  };

  // The camera is aimed at the sheet's settled footprint (assumeInspectorOpen), so it starts now,
  // together with the sheet's own expansion, and nothing corrects it when that transition ends.
  doZoom();
}

// --- HTML helpers ---

function walkTimeStr(distance) {
  const minutes = distance / (5000 / 60);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `~${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `~${hours}h ${mins}min` : `~${hours}h`;
}

function walkInfoHtml(distance) {
  if (distance == null || !Number.isFinite(distance)) return "";
  if (tooFarToWalk()) return walkTooFarHtml();
  const walkTime = walkTimeStr(distance).replace(/~/g, "");
  const inside = `<span class="walk-chip-values">${formatDistance(distance)} · ${walkTime}</span> ${appIconHtml("walking-large", "app-icon walk-icon")}`;
  // Where there is somewhere to set off to, the figure is the button that does (startWalking, js/nav.js).
  if (!selectedCompassTarget()) return `<span class="walk-chip walk-chip--ready">${inside}</span>`;
  const said = walkTime.replace(/< 1 min/, "under a minute").replace(/(\d+)h/, (_, n) => `${n} ${n === "1" ? "hour" : "hours"}`).replace(/(\d+) ?min/, (_, n) => `${n} ${n === "1" ? "minute" : "minutes"}`);
  // A tapped place is already being walked to. The figure is still a convenient recentre action,
  // without telling the reader to start a second time. Direct static/shared links retain Start walking.
  const action = typeof history === "object" && history.state?.ffTapDirections ? "Recentre directions" : "Start walking there";
  return `<button class="walk-chip walk-chip--ready walk-chip-btn walk-chip-go" type="button" data-action="start-walking" aria-label="${action}, ${said}">${inside}</button>`;
}

// Nearby, Search and place-neighbour rows carry walking distance as passive metadata, not as the
// selected-place detail chip: it sits under the name with no container or action styling.
// Too far to walk, rows carry no walking figure at all: the list says it once, above (walkFarNoteHtml).
function nearestWalkInfoHtml(distance) {
  if (distance == null || !Number.isFinite(distance) || tooFarToWalk()) return "";
  const walkTime = walkTimeStr(distance).replace(/~/g, "");
  return `<span class="nearest-walk"><span class="nearest-walk-values">${formatDistance(distance)} · ${walkTime}</span> ${appIconHtml("walking-large", "app-icon walk-icon")}</span>`;
}

// The loading form of the walking pill: a spinner beside the walker, shown until the walking figure
// is worked out. It expands into the ready chip (walkInfoHtml) once there is a figure to show.
const WALK_CHIP_MIN_LOADING_MS = 450;
function walkChipPendingHtml() {
  return `<span class="walk-chip walk-chip--pending" role="status" aria-label="Working out walking time"><span class="walk-chip-spinner" aria-hidden="true"></span>${appIconHtml("walking-large", "app-icon walk-icon")}</span>`;
}

// No shared location yet: the figure's slot asks for it, one tap from the place to its directions.
function walkAskHtml() {
  if (typeof locationRequestPending !== "undefined" && locationRequestPending) return walkChipPendingHtml();
  return `<button class="walk-chip walk-chip-btn" type="button" data-action="walk-from-my-location">${appIconHtml("walking-large", "app-icon walk-icon")} <span>Use my location</span></button>`;
}

// The route is asked for before the paths and roads (or the graph built from them) are in: any figure would be the
// crow-flies line dressed as a walk. Say what is happening until the graph is ready (ensureRoutingGraph, js/loader.js),
// and, where no route is found, until the graph has both of them: "No walking route" is not yet known.
const WALK_ROUTE_PENDING_TEXT = "Working out the walking route\u2026";
function walkRoutePendingNow(target) {
  if (!target || !target.point || !canGuideToPlaces() || !hasRealLocation() || tooFarToWalk()) return false;
  if (!state.routingGraphReady) return true;
  return Boolean(state.routingGraph) && routingGraphIncomplete() && selectedRouteIsFallback(target);
}
function walkRoutePendingHtml() {
  return `<span class="walk-chip walk-chip--pending walk-chip--route-pending" role="status"><span class="walk-chip-spinner" aria-hidden="true"></span><span class="walk-chip-values">${escapeHtml(WALK_ROUTE_PENDING_TEXT)}</span></span>`;
}
// The detail panels' walking figure: the route chip while the graph is still being made, else the usual chip.
function walkInfoRouteHtml(distance) {
  return walkRoutePendingNow(typeof selectedCompassTarget === "function" ? selectedCompassTarget() : null)
    ? walkRoutePendingHtml()
    : walkInfoExpandableHtml(distance);
}

// The pill's form while the arrival line is showing (js/arrival.js): the walker is there, so no number that could
// disagree with the line (the pill's figure follows the walking route, the line the straight distance).
function walkHereHtml() {
  return `<span class="walk-chip walk-chip--ready walk-chip--here" role="img" aria-label="You are here"><span class="walk-chip-values">Here</span> ${appIconHtml("walking-large", "app-icon walk-icon")}</span>`;
}

// "Here" when the selected item's arrival line is showing, so a card painted again (same pin tapped, route re-shown)
// starts consistent with the line instead of waiting for the next fix. Empty otherwise.
function arrivedPillHtml() {
  return typeof arrivalPillShowsHere === "function" && arrivalPillShowsHere() ? walkHereHtml() : "";
}

function walkInfoExpandableHtml(distance) {
  if (tooFarToWalk()) return walkTooFarHtml();
  return walkInfoHtml(distance);
}

// Shown in place of the walking figure when the reader is too far to walk there: a few words and the crossed-out walker, no figure.
const WALK_TOO_FAR_LABEL = "Too far away to walk";
function walkTooFarHtml() {
  return `<span class="walk-chip walk-chip--ready walk-chip--far" role="img" aria-label="${WALK_TOO_FAR_LABEL}"><span class="walk-chip-values">Too far to walk</span> ${appIconHtml("walking-far", "app-icon walk-icon")}</span>`;
}

// The one line over a list of places for a reader too far to walk to any of them, in place of a figure on every row.
function walkFarNoteHtml() {
  return tooFarToWalk() ? `<p class="source-note walk-far-note">${appIconHtml("walking-far", "app-icon walk-icon")} ${WALK_TOO_FAR_LABEL}</p>` : "";
}

// Shown in place of the walking figure once the routing graph is ready and no walkable route reaches
// the place (it sits off the mapped paths, or the only way in crosses buildings). No distance or time
// is given: a straight-line figure would describe a walk nobody can take.
// Under the 3D look at the place it is a button: the chip is the only way on to the flat map there (startWalking, js/nav.js).
function walkNoRouteHtml() {
  const inside = `<span class="walk-chip-values">No walking route</span> ${appIconHtml("walking-large", "app-icon walk-icon")}`;
  if (typeof placesMapLooking !== "function" || !placesMapLooking()) return `<span class="walk-chip walk-chip--ready walk-chip--no-route">${inside}</span>`;
  return `<button class="walk-chip walk-chip--ready walk-chip-btn walk-chip-go walk-chip--no-route" type="button" data-action="start-walking" aria-label="No walking route. Show on the flat map">${inside}</button>`;
}

function detailTypeLabel(distance) {
  if (distance == null || !Number.isFinite(distance)) return "";
  return `🚶 ${walkTimeStr(distance)} · ${formatDistance(distance)}`;
}

// Icon-only actions for the inspector's top row. These use the same blue two-tone PNG family as
// the walk UI. Decorative inside the control: the accessible name is the aria-label on the
// control itself, and the title gives sighted pointer users the same words.
const SHARE_ICON_SVG = '<img class="detail-map-icon-glyph" src="data/icons/walk-share.png" width="18" height="18" alt="" aria-hidden="true">';
const MAP_PIN_ICON_SVG = '<img class="detail-map-icon-glyph" src="data/icons/walk-open-in-maps.png" width="18" height="18" alt="" aria-hidden="true">';

function openInMapsHtml(lat, lon, name) {
  if (lat == null || lon == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return "";
  const url = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}`;
  return `<a class="detail-map-link detail-map-link--icon" href="${escapeHtml(url)}" target="_blank" rel="noreferrer" aria-label="Open in Maps" title="Open in Maps">${MAP_PIN_ICON_SVG}</a>`;
}

function shareLocationHtml() {
  if (!Native.canShare()) return "";
  return `<button class="detail-map-link detail-map-link--icon" type="button" data-action="share-location" aria-label="Share link" title="Share link">${SHARE_ICON_SVG}</button>`;
}

// One tap to browse everything within a fixed 15-minute walk of exactly this spot -- reuses the
// same anchor-move (setNearbyAnchor) and radius-change (applyWalkingRadiusChange) mechanisms a
// map tap on open ground and the Settings walking-radius slider already use, combined into one
// state update by focusNearbyWithinWalkMinutes (js/nav.js), wired through the same delegated
// click handler as Share link/Open in Maps (data-action, js/nav.js). Shares the Nearby list's own
// .nearest-item card shape (see nearbySectionsHtml below) rather than the unrelated
// .detail-map-link pill an earlier version used -- it lives under a "Nearby" heading alongside
// whatever else is nearby, not as a disconnected top-row action. A <button>, not an <a>: it drives
// a live state change (moving the browse anchor and resizing the radius), not a navigation, so the
// .nearest-item styling (written for a <button> in the Nearby list itself) needs no anchor-tag
// override the way nearbySectionsHtml's own cards do.
function nearbyWithinWalkHtml(lat, lon, name = null) {
  if (lat == null || lon == null) return "";
  const minutes = formatWalkingRadius(state.walkingDistanceMinutes);
  const nameAttr = name ? ` data-name="${escapeHtml(name)}"` : "";
  // The count covers every category, the same set the card browses -- "342 locations within 30 min
  // walk of The Foresters" -- so the number matches what the Nearby list shows once it is opened.
  const { within } = countNearbyEntries(everythingFilterKeys(), Number(lat), Number(lon));
  if (within === 0) return "";
  // With a location the plain count is the whole line. With no location fix the view is not shown
  // (focusNearbyWithinWalkMinutes asks for a location), so the copy says so.
  const where = `${formatCount(within)} ${within === 1 ? "location" : "locations"} within ${minutes} walk of ${name || "this spot"}`;
  const copy = state.userLocation
    ? where
    : `${where}. Use your location to list them`;
  return `<li>${nearestTileHtml({
    attrs: `data-action="walk-radius" data-lat="${Number(lat)}" data-lon="${Number(lon)}"${nameAttr}`,
    classes: "nearest-item--everything",
    iconHtml: appIconHtml("walking-detail"),
    name: "Everything",
    metaParts: [escapeHtml(copy)],
  })}</li>`;
}


// Two headed sections -- "Nearby" (live walk-time cards to the nearest tree and, when any are
// currently loaded, the cows) and "Related" (this place's own subfilter/group) -- both using the
// same .nearest-item card the Nearby list itself uses, rather than mixing that card style with
// the unrelated .detail-map-link pill the way an earlier version of this did: one visual
// language, not two. Food/locations places only (findSlug) -- the same scope the static
// /find/<slug>/ page's own "Nearby" and town content already covers before JS boots; this is
// that content's live continuation once the business is actually selected on screen, using the
// app's own real nearest-neighbour distance (nearestTreeTo/nearestCowTo, js/app.js) rather than a
// second approximation of "how far" the static page had no way to compute at build time -- no
// external source to credit for it, so neither section names one.
// The categories a place's Nearby section shows a nearest-match card for: the reader's own active
// filters, capped so a long selection doesn't bury the section, or the defaults (trees and cows)
// when nothing is set -- the same fallback a first visit and an SEO landing page get.
const NEARBY_SECTION_DEFAULT_KEYS = ["trees", "cows"];
const NEARBY_SECTION_MAX_CARDS = 6;
function nearbyCardFilterKeys() {
  const active = (state.overviewFilters || []).filter((key) => ALL_OVERVIEW_FILTER_KEYS.has(key));
  const keys = active.length ? active : NEARBY_SECTION_DEFAULT_KEYS;
  return keys.slice(0, NEARBY_SECTION_MAX_CARDS);
}

// Counts the entries in the given categories that sit within the reader's walking radius of a
// point. An entry matching more than one of the categories (a pub that is also a food place, say)
// is counted once. Reads the same nearest-entry helpers the Nearby list itself uses
// (nearestOverviewEntriesForFilter, js/app.js), so the numbers agree with what the list would show
// if the reader browsed from this spot.
function countNearbyEntries(filterKeys, latitude, longitude) {
  const limit = walkingDistanceToMetres(state.walkingDistanceMinutes);
  // Only what is within the radius is looked at. Every place and tree of the forest was sorted by its distance for each
  // category before, which held a slow phone up for a third of a second as a place opened.
  const box = scanBoundingBox(latitude, longitude, limit);
  const near = (item) => pointInScanBox(box, item.latitude, item.longitude)
    && distanceMetres(latitude, longitude, item.latitude, item.longitude) <= limit;
  const within = new Set();
  let places = null;
  for (const key of filterKeys) {
    if (key === "trees" || key === "cows") {
      for (const item of state[key]) if (near(item)) within.add(item);
    } else if (key === "waymarked_trails" || key === "ponds_streams") {
      for (const { item, metres } of nearestOverviewEntriesForFilter(key, latitude, longitude, Infinity)) if (metres <= limit) within.add(item);
    } else {
      places ||= state.landmarks.filter(near);
      for (const place of places) if (!within.has(place) && matchesPlaceFilter(place, key)) within.add(place);
    }
  }
  return { within: within.size };
}

// One plain sentence for a category: "43 trees within 30 min walk of The Foresters." The words are
// the category's own `nouns` (js/categories.js).
function formatCount(count) {
  return count.toLocaleString("en-GB");
}

function nearbyCountCopy(category, { within, beyond = 0 }, placeName) {
  const radius = formatWalkingRadius(state.walkingDistanceMinutes);
  const where = `within ${radius} walk of ${placeName}`;
  const [one, many] = category.nouns;
  let sentence;
  if (within === 0) {
    sentence = beyond === 0 ? `No ${many} nearby.` : `No ${many} ${where}.`;
  } else {
    sentence = `${formatCount(within)} ${within === 1 ? one : many} ${where}.`;
  }
  return sentence;
}

// The Places close by, Nearest and Related sections for any selected point with coordinates -- a /find/ business,
// a tree, a cow, or a landmark with no page of its own. `subfilterKey` names the category the point
// belongs to (its own subfilter, e.g. "trees" for a veteran tree), which decides the headed
// "Related" section; without one there is no Related section, only Nearest. Every location gets the
// same Nearest cards (the reader's own filters, or the defaults), so a tree is no longer a dead end
// offering only "Everything".
// The places within 1 km (straight line) of a /find/ business, as links to their own pages, so the
// live panel lists the same neighbours the static page does (generate-business-pages.js). Only
// places with their own page (a /find/ business or a /plaques/ plaque) qualify, and the place itself is left out.
const NEARBY_PLACES_RADIUS_METRES = 1000;
const NEARBY_PLACES_MAX = 6;
function nearbyPlacesSectionHtml(latitude, longitude, pagePath) {
  const places = state.landmarks
    .filter((place) => placePagePath(place) && placePagePath(place) !== pagePath && place.latitude != null && place.longitude != null)
    .map((place) => ({ place, metres: distanceMetres(latitude, longitude, place.latitude, place.longitude) }))
    .filter(({ metres }) => metres <= NEARBY_PLACES_RADIUS_METRES)
    .sort((a, b) => a.metres - b.metres)
    .slice(0, NEARBY_PLACES_MAX);
  if (!places.length) return "";
  // Real entries, drawn by the same tile as the Nearby rows (nearestEntryTileHtml, js/app.js): icon, community state, walk chip from this
  // place, category, direction arrow. An anchor, so a neighbour opens in place with no location fix, as it always did.
  const cards = places
    .map(({ place, metres }) => {
      const entry = { type: "landmark", kind: placeLabelFilterKey(place), item: place, metres };
      return `<li>${nearestEntryTileHtml(entry, { href: placePagePath(place), cues: false })}</li>`;
    })
    .join("");
  return `<h3 class="detail-section-heading">Places close by</h3>${walkFarNoteHtml()}<ul class="nearest-list related-cards">${cards}</ul>`;
}

// The same for a page with a slot for them (data-live-nearby): while the camera of the raised town is on its way to the place they
// are left for the piece of work after the panel's own (openOnRaisedTown, js/router.js), which fills the slot.
function nearbySectionsSoonHtml(options) {
  return typeof placesMap3d === "object" && placesMap3d.rest ? "" : nearbySectionsHtml(options);
}

function nearbySectionsHtml({ latitude, longitude, name = null, subfilterKey = null, pagePath = null }) {
  if (latitude == null || longitude == null) return "";
  const placeName = name || "this spot";

  // One shared card shape for both sections -- icon, name and a plain sentence of counts -- plain
  // <a> elements carrying the Nearby list's own .nearest-item class rather than the
  // <button data-overview-type> it's usually paired with, which is safe (every handler keyed to
  // that class also requires the data-overview-type attribute in its own selector, per js/nav.js)
  // and gets the same hover lift and arrow-key list navigation for free.
  const cardHtml = (href, icon, cardName, copy) => `<li>${nearestTileHtml({
    tag: "a", href, classes: "nearby-link", iconHtml: appIconHtml(icon), name: cardName, metaParts: copy ? [escapeHtml(copy)] : [],
  })}</li>`;

  // Links carry this point's own position as the target page's existing "near=<lat>,<lon>" anchor
  // route (nearbyAnchorRouteValue, js/app.js), plus its name so the target can say whose
  // neighbourhood it is showing. Otherwise landing there re-anchors to the reader's own GPS fix,
  // which strands the reader's actual reason for coming here (how far from *this place*).
  const anchorHash = nearbyAnchorRouteValue({ latitude, longitude, label: name });
  // The reader's own walking radius travels with each category link as ?radius=. Without it the
  // category page's arrival applies the 30-minute /nearby/<slug> landing default (applyRadiusFromQuery,
  // js/router.js), so a 5-minute reader would land on a wider ring than the counts on this card describe.
  const radiusQuery = `?radius=${state.walkingDistanceMinutes}`;
  // One card per category the reader has chosen (state.overviewFilters, or the defaults when none
  // are set or on an SEO page), each saying how many sit within the walking radius of this point.
  const nearestCardKeys = nearbyCardFilterKeys();
  const nearestCardKeySet = new Set(nearestCardKeys);
  const nearestCardsHtml = nearestCardKeys
    .map((key) => {
      const sub = FILTER_SUBFILTERS_BY_KEY.get(key);
      // Cow positions arrive asynchronously; until they are loaded "no cows nearby" would be a lie,
      // so the card waits for them rather than reporting a count of zero.
      if (!sub || (key === "cows" && !state.cows.length)) return "";
      const counts = countNearbyEntries([key], latitude, longitude);
      if (counts.within === 0) return "";
      return cardHtml(`/nearby/${key.replace(/_/g, "-")}/${radiusQuery}#${anchorHash}`, sub.icon, sub.label, nearbyCountCopy(sub, counts, placeName));
    })
    .join("");
  // The "Everything" card (nearbyWithinWalkHtml) joins the same list when at least one location
  // sits within the walking radius.
  const walkCardHtml = nearbyWithinWalkHtml(latitude, longitude, name);
  const nearestCards = nearestCardsHtml + walkCardHtml;
  const nearestSectionHtml =
    nearestCards ?
      `<h3 class="detail-section-heading">Nearest</h3><ul class="nearest-list related-cards">${nearestCards}</ul>` : "";

  const subfilter = subfilterKey ? FILTER_SUBFILTERS_BY_KEY.get(subfilterKey) : null;
  const group = subfilter ? FILTER_GROUPS_BY_KEY.get(subfilter.groupKey) : null;
  const relatedCards = [];
  if (subfilter && group) {
    const subfilterCounts = countNearbyEntries([subfilter.key], latitude, longitude);
    if (subfilterCounts.within > 0 && !nearestCardKeySet.has(subfilter.key)) {
      relatedCards.push(cardHtml(
        `/nearby/${subfilter.key.replace(/_/g, "-")}/${radiusQuery}#${anchorHash}`,
        subfilter.icon,
        subfilter.label,
        nearbyCountCopy(subfilter, subfilterCounts, placeName)
      ));
    }
    const groupCounts = countNearbyEntries(group.subfilters.map((s) => s.key), latitude, longitude);
    if (groupCounts.within > 0 && !nearestCardKeySet.has(subfilter.groupKey)) {
      relatedCards.push(cardHtml(
        `/nearby/${subfilter.groupKey.replace(/_/g, "-")}/${radiusQuery}#${anchorHash}`,
        group.icon,
        group.label,
        nearbyCountCopy(group, groupCounts, placeName)
      ));
    }
  }
  const relatedSectionHtml = relatedCards.length
    ? `<h3 class="detail-section-heading">Related</h3><ul class="nearest-list related-cards">${relatedCards.join("")}</ul>`
    : "";

  const placesHtml = pagePath ? nearbyPlacesSectionHtml(latitude, longitude, pagePath) : "";
  return placesHtml + nearestSectionHtml + relatedSectionHtml;
}

// A link to this place's own crawlable /find/<slug>/ page, when it has one (findSlug is set at
// load time, js/loader.js, from data/business-slugs.json -- the same index that page itself was
// built from). Only food/locations places get one; everything else (trees, transport, history)
// has no individual page, so this is absent there. Also absent when the page on screen already
// IS that place's own /find/ page (landing there selects it automatically -- see
// applySelectionFromHash's own routeValueFromLocation resolution, js/app.js): a link to the
// current page would be a dead end, not a useful action.
// A "Noticed a problem with this location?" link on point-feature detail screens (trees,
// landmarks) that expands into an inline report form in place, rather than navigating to the
// full Report screen. Submission mechanics mirror that screen (js/app.js), but the location
// sent is the item's own coordinates, not the reporter's GPS fix -- this is for flagging the
// dataset entry itself as wrong (e.g. a landmark plotted in the wrong spot), which only makes
// sense for a curated, fixed-position record. Live-tracked items (cows) and line/area
// features without a single point (paths, roads, railways, water) don't get this link.
function reportIssueHtml(context) {
  if (!context || context.latitude == null || context.longitude == null) return "";
  const lat = Number(context.latitude);
  const lon = Number(context.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return "";
  return `<div class="report-issue" data-report-type="${escapeHtml(context.type || "")}" data-report-name="${escapeHtml(context.name || "")}" data-report-lat="${lat}" data-report-lon="${lon}">
      <button class="report-issue-toggle" type="button" data-action="report-issue">Noticed a problem with this location?</button>
    </div>`;
}

// Shares the address of what is on screen: the native share sheet in the app, the browser's own on
// the web, and the clipboard where neither exists. Always the website address (Native.websiteUrl),
// so a link shared from inside the app opens for anyone it is sent to.
async function shareCurrentLocation() {
  const outcome = await Native.share({ title: document.title, url: Native.websiteUrl() });
  if (outcome !== "copied") return;
  const btn = els.inspectorBody && els.inspectorBody.querySelector("[data-action='share-location']");
  if (btn) {
    const original = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => { if (btn.isConnected) btn.textContent = original; }, 1600);
  }
}

// `labels: false` drops each field name, for a table whose values say what they are on their own
// (a place's address and website, js/inspector.js showLandmarkDetails).
function detailsHtml(rows, { labels = true } = {}) {
  const visibleRows = rows.filter(([, value]) => value !== null && value !== undefined && value !== "");
  return `<dl>${visibleRows.map(([label, value, liveKey]) => {
    const shown = displayValue(value);
    const liveAttr = liveKey ? ` data-live-field="${escapeHtml(liveKey)}"` : "";
    const icon = detailFieldIconHtml(label);
    let ddContent;
    if (typeof value === "string" && (value.startsWith("http://") || value.startsWith("https://"))) {
      ddContent = externalLinkHtml(value, linkLabel(value));
    } else if (label === "Phone" && typeof value === "string" && value.trim()) {
      // A tel: link is the one piece of contact detail worth a direct tap on a phone --
      // the static /find/<slug>/ page already does this (scripts/generate-business-pages.js);
      // this brings the live detail view to the same place rather than leaving it as inert text.
      ddContent = `<a href="tel:${escapeHtml(value)}">${escapeHtml(shown)}</a>`;
    } else {
      ddContent = escapeHtml(shown);
    }
    if (!labels) return `<div class="row row--value-only${icon ? " row--with-icon" : ""}">${icon}<dd${liveAttr}>${ddContent}</dd></div>`;
    return `<div class="row${icon ? " row--with-icon" : ""}">${icon}<dt>${escapeHtml(label)}</dt><dd${liveAttr}>${ddContent}</dd></div>`;
  }).join("")}</dl>`;
}

function namedTreeDetailsHtml(tree) {
  const matches = Array.isArray(tree.namedTreeMatches) ? tree.namedTreeMatches : [];
  if (!matches.length) return "";

  const sections = matches.map((match) => {
    const storyName = match.historicalNamedTreeEnrichmentName || match.name;
    const story = storyName ? state.namedTreeStoriesByName.get(normalizeStoryName(storyName)) : null;
    const folklore = Array.isArray(story && story.historicalSignificance)
      ? story.historicalSignificance
      : [];
    const aliases = Array.isArray(story && story.alternateNames)
      ? story.alternateNames
      : [];

    const detailRows = [
      ["Named tree", match.name || storyName],
      ["Match status", match.matchStatus],
      ["Confidence", match.confidence],
      ["Distance to source", match.distanceFromSourceCoordinateMetres == null ? null : formatDistance(match.distanceFromSourceCoordinateMetres)],
      ["Matched by", Array.isArray(match.matchedBy) ? match.matchedBy.join(", ") : match.matchedBy],
      ["Verification", story && story.verificationStatus],
      ["Also known as", aliases.length ? aliases.join(", ") : null],
    ];

    const folkloreHtml = folklore.length
      ? `<p class="source-note"><strong>Folklore & history</strong></p><ul class="story-list">${folklore.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
      : "";

    return `<section class="named-tree">${detailsHtml(detailRows)}${folkloreHtml}</section>`;
  });

  return `<h3 class="detail-section-heading">Named tree &amp; folklore</h3>${sections.join("")}`;
}

function namedTreeSourcesHtml(tree) {
  const matches = Array.isArray(tree.namedTreeMatches) ? tree.namedTreeMatches : [];
  return matches.map((match) => {
    const storyName = match.historicalNamedTreeEnrichmentName || match.name;
    const story = storyName ? state.namedTreeStoriesByName.get(normalizeStoryName(storyName)) : null;
    const sources = Array.isArray(story && story.sources) ? story.sources : [];
    return sourcesSectionHtml(sources.map((source) => ({
      url: source && source.url,
      title: (source && source.title) || "Source",
    })));
  }).join("");
}

function buildNamedTreeStoryIndex(historicalNamedTreeEnrichment) {
  const index = new Map();
  if (!historicalNamedTreeEnrichment) return index;
  const stories = Array.isArray(historicalNamedTreeEnrichment.namedTreeStories)
    ? historicalNamedTreeEnrichment.namedTreeStories
    : [];
  for (const story of stories) {
    if (!story || !story.name) continue;
    index.set(normalizeStoryName(story.name), story);
  }
  return index;
}

// Joins the hand-curated named-tree registry (data/named-trees.json) onto loaded trees by recordNumber.
// Sets `namedTreeMatches` on each matching tree (an existing match with the same name is kept) and returns
// the story index merged over `baseIndex`. A missing or malformed registry leaves trees untouched.
function applyNamedTreeRegistry(trees, registry, baseIndex = new Map()) {
  const index = new Map(baseIndex);
  const entries = Array.isArray(registry && registry.namedTrees) ? registry.namedTrees : [];
  const byRecord = new Map();
  for (const entry of entries) {
    if (!entry || !entry.name || entry.recordNumber == null) continue;
    index.set(normalizeStoryName(entry.name), {
      name: entry.name,
      alternateNames: entry.alternateNames,
      verificationStatus: entry.verificationStatus,
      historicalSignificance: entry.historicalSignificance,
      sources: entry.sources,
    });
    byRecord.set(String(entry.recordNumber), {
      name: entry.name,
      matchStatus: entry.matchStatus,
      matchedBy: entry.matchedBy,
      confidence: entry.confidence,
    });
  }
  if (!byRecord.size) return index;
  for (const tree of trees) {
    const match = byRecord.get(String(tree.recordNumber));
    if (!match) continue;
    const existing = Array.isArray(tree.namedTreeMatches) ? tree.namedTreeMatches : [];
    const same = (m) => normalizeStoryName(m.historicalNamedTreeEnrichmentName || m.name || "") === normalizeStoryName(match.name);
    tree.namedTreeMatches = existing.some(same) ? existing : [...existing, match];
  }
  return index;
}

function normalizeStoryName(value) {
  return String(value).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function placeTitle(place) {
  const busCacheKey = isBusCategory(place) && typeof transportCacheKey === "function"
    ? transportCacheKey(place, "bus")
    : null;
  const cachedTransport = busCacheKey && state.transportLookupCache
    ? state.transportLookupCache.get(busCacheKey)
    : null;
  const baseName = cachedTransport?.stopName || place.transportStopName || place.name || place.categoryLabel || "Local place";
  const rawDirection = cachedTransport?.stopDirection || place.stopDirection;
  if (!isBusCategory(place) || !rawDirection) return baseName;
  const direction = String(rawDirection).replace(/\s+/g, " ").trim();
  if (!direction) return baseName;
  const directionLabel = HAS_DIRECTIONAL_WORDING_REGEX.test(direction)
    ? direction
    : `towards ${direction}`;
  if (baseName.toLowerCase().includes(directionLabel.toLowerCase())) return baseName;
  return `${baseName} — ${directionLabel}`;
}

function folkloreNote(place, options = {}) {
  const includeSummary = options.includeSummary !== false;
  const summary = includeSummary && place.folkloreSummary ? `<p class="source-note">${escapeHtml(place.folkloreSummary)}</p>` : "";
  return `${summary}${options.includeSources === false ? "" : folkloreSourceSectionsHtml(place)}`;
}

function folkloreSourceSectionsHtml(place, extraSources = []) {
  const linkList = (heading, links, kind) => sourcesSectionHtml((Array.isArray(links) ? links : []).map((link) => {
    const entry = typeof link === "string" ? { url: link, title: null } : link || {};
    return { url: entry.url, title: linkLabel(String(entry.url || ""), entry.title) };
  }).filter((entry) => /^https?:\/\//i.test(String(entry.url || ""))), { heading, kind });
  const seen = new Set((Array.isArray(place.sourceLinks) ? place.sourceLinks : []).map((link) => String(typeof link === "string" ? link : link && link.url)));
  const extras = extraSources.filter((item) => !seen.has(String(item.url)));
  const sourceList = linkList("Sources", [...(Array.isArray(place.sourceLinks) ? place.sourceLinks : []), ...extras], "sources");
  const externalList = linkList("External links", place.externalLinks, "links");

  return `${sourceList}${externalList}`;
}

function isFolklorePlace(place) {
  if (!place || typeof place !== "object") return false;
  return place.dataSource === "folklore" || String(place.source || "").toLowerCase().includes("folklore");
}
