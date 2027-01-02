// Epping Forest Finds — URL routing: the screen routes, the hash and history entries, and the query-string arrivals that set filters, search and radius.
//
// A classic script loaded before js/app.js (see app.html). It holds function declarations only,
// so it runs no code at load time; every value these functions read is declared in app.js or an
// earlier script, and they are first called once boot() has begun.

// --- Last open place (cold relaunch) ----------------------------------------------------
// The installed app always launches on its manifest start_url, /nearby, so a reader who closed it on
// a place would come back to the Nearby list. The open place's hash key is kept in localStorage and
// reopened when the app launches on bare /nearby. Only that key is stored. Every access is guarded:
// storage can be blocked or full, and the app must still run.
function readLastPlaceKey() {
  try {
    const value = localStorage.getItem(LAST_PLACE_KEY);
    return value && value.length < 300 ? value : null;
  } catch {
    return null;
  }
}

function rememberLastPlace(key) {
  if (key) keepLastPlaceKey = false;
  else if (keepLastPlaceKey) return;
  try {
    if (key) localStorage.setItem(LAST_PLACE_KEY, key);
    else localStorage.removeItem(LAST_PLACE_KEY);
  } catch {
    // Storage unavailable: the place simply is not restored next launch.
  }
}

// The place files are back after a failed download: the kept place opens again, at its own address, if the reader is
// still on the Nearby it fell back to. Anywhere else they stay put, and the next move to Nearby forgets it as usual.
function reopenKeptPlace() {
  if (!keepLastPlaceKey) return;
  keepLastPlaceKey = false;
  if (readerLeftLaunchScreen || state.selected || state.filterScreenOpen || state.searchScreenOpen || currentScreenRoute()) return;
  if (!restoreLastPlaceUrl()) return;
  applyRouteFromUrl();
  if (state.selected?.type === "landmark") replaceHashInPlace(currentScreenRoute());
}

// Keeps the stored place in step with a route the reader has just moved to (the URL write that every
// user navigation makes, and popstate/link arrivals). A place is remembered; Nearby (with or without a
// browse anchor) forgets it; any other screen or selection leaves what was stored alone.
function trackLastPlaceForRoute(value) {
  const params = new URLSearchParams(value);
  if (params.has("place")) rememberLastPlace(params.get("place"));
  else if (!value || params.has(NEARBY_ANCHOR_PARAM)) rememberLastPlace(null);
}

// At launch on bare /nearby (no hash, no query: no filters, search, anchor or link), rewrites the
// address to the stored place's link so the ordinary deep-link machinery opens it, or drops the
// stored value when the data turns out not to know it (see applyRouteToScreen). Not before first-run
// setup is done: a first visit still gets its onboarding rather than a place.
function restoreLastPlaceUrl() {
  const { pathname, search, hash } = window.location;
  if (pathname !== NEARBY_PATH || search || hash || !hasCompletedOnboarding()) return false;
  const key = readLastPlaceKey();
  if (!key) return false;
  history.replaceState(history.state, "", `${NEARBY_PATH}#${routeParam("place", key)}`);
  return true;
}

// Boot ends with the URL still the launch URL: nothing writes it while booting, so it can disagree
// with the screen, and so can the stored place. This puts both on the screen the reader ended boot on:
// a restored place moves from #place=<key> to its own URL (/find/<slug>/ where it has one); a place
// the reader moved to meanwhile is the one remembered and addressed; a place link the reader left
// (Nearby, or a tree, cow...) stops naming the place, and Nearby forgets it, or the next reload or
// launch would reopen it. Only ever replaces the entry.
function settleLaunchUrlAfterBoot(restoredPlace) {
  if (!state.dataLoaded || state.filterScreenOpen || state.searchScreenOpen) return;
  const route = currentScreenRoute();
  const launchRoute = routeValueFromLocation();
  const launchNamedPlace = new URLSearchParams(launchRoute).has("place");
  if (state.selected) {
    const placeKey = new URLSearchParams(route).get("place");
    if (placeKey && state.selected.type === "landmark") rememberLastPlace(placeKey);
    const placeMoved = state.selected.type === "landmark" && (restoredPlace || readerLeftLaunchScreen);
    if (placeMoved || readerLeftLaunchScreen || (launchNamedPlace && route && !sameRouteValue(route, launchRoute))) replaceHashInPlace(route);
    return;
  }
  if (!launchNamedPlace && !readerLeftLaunchScreen) return;
  trackLastPlaceForRoute(route);
  if (launchNamedPlace || readerLeftLaunchScreen) replaceHashInPlace(route);
}

function routerBootFinished() {
  routerBooting = false;
  if (typeof trackViewSoon === "function") trackViewSoon();
}

// Normalises the landing entry so navDepth() has something to count from. history.state
// survives a reload, so an entry pushed before the reload keeps the depth it had.
//
// A fresh load reached by a link from another page of this site (a /nearby/<slug>/ page opened
// from a sibling page, say) has no state of its own, but the browser's back button does return
// to that page -- so the arrow must offer it too. Only a same-origin referrer in a tab that has
// history counts: a link opened in a new tab, or one from elsewhere, has nothing to go back to.
function initRouter() {
  if (navDepthOf(history.state) !== null) return;
  const cameFromThisSite = Boolean(document.referrer)
    && new URL(document.referrer).origin === window.location.origin
    && history.length > 1;
  writeHistoryEntry(
    "replaceState",
    { [NAV_DEPTH_KEY]: cameFromThisSite ? 1 : 0, [NEARBY_ANCHOR_KEY]: nearbyAnchorSnapshot() },
    `${window.location.pathname}${window.location.search}${window.location.hash}`
  );
}

// Every history write that can carry the nearby-anchor snapshot goes through here. Browsers throw
// when an entry is past their state size limit or writes are rate limited; a throw must never
// escape into the tap or Back handler that made the move. A failed write is retried once as the
// plain anchor (no `cluster`), the cheapest entry that still describes the view; if that fails
// too the write is dropped and the app state, which is what the screen shows, stays correct.
// `url` is omitted for a write that keeps the entry's current URL.
// The history depth the app last drew, so a traversal can tell Back (shallower) from the browser's Forward (deeper).
let lastNavDepth = null;
function popstateDirection() {
  const depth = navDepth();
  const forward = lastNavDepth !== null && depth > lastNavDepth;
  lastNavDepth = depth;
  return forward ? "forward" : "back";
}

function writeHistoryEntry(method, entry, url) {
  if (typeof trackViewSoon === "function") trackViewSoon();
  const write = (value) => {
    if (url === undefined) history[method](value, "");
    else history[method](value, "", url);
  };
  try {
    write(entry);
    lastNavDepth = navDepth();
    return true;
  } catch {
    const anchor = entry && entry[NEARBY_ANCHOR_KEY];
    if (!anchor || !anchor.cluster) return false;
    const { cluster, ...plainAnchor } = anchor;
    try {
      write({ ...entry, [NEARBY_ANCHOR_KEY]: plainAnchor });
      lastNavDepth = navDepth();
      return true;
    } catch {
      return false;
    }
  }
}

function navDepthOf(entry) {
  const depth = entry && entry[NAV_DEPTH_KEY];
  return Number.isFinite(depth) ? depth : null;
}

function navDepth() {
  return navDepthOf(history.state) ?? 0;
}

// True when there is a screen of this app's own behind the current one. False after a deep
// link or a fresh load, where going back would leave the site entirely.
function canGoBackInApp() {
  return navDepth() > 0;
}

// The inspector's back arrow. It retraces the trail rather than always jumping to Nearby, so
// it and the device back button agree; the Nearby nav button is still the one-tap way home.
function navigateBack() {
  if (canGoBackInApp()) {
    history.back();
    return;
  }
  // A walk opened from a link or a new tab has nothing of the app's own behind it: Back goes up to the Walks list the walk
  // belongs to, never to Nearby (which, away from the forest, reads "No nearby places found").
  if (typeof walkScreen === "function" && walkScreen() && typeof openWalksPage === "function" && walksEnabled()) {
    openWalksPage();
    return;
  }
  goToInitialView();
}

// "tree=r17338" -> "tree". Lets "report" and "report=<text>" be recognised as one screen.
// The canonical route for whatever is on screen right now -- unchanged by the four screens
// having real paths now (ROUTE_PATHS): this still speaks the same bare vocabulary
// ("filters"/"search"/"settings"/"report"/"tree=<key>"/"near=<lat>,<lon>"/"") it always has.
// Serialising that to the real URL, and reading it back, is
// urlPartsForRouteValue/routeValueFromLocation below -- everything in between (this function,
// applyRouteToScreen, SELECTION_ROUTES) never needs to know paths exist at all.
function currentScreenRoute() {
  if (state.searchScreenOpen) return ROUTE_SEARCH;
  if (state.filterScreenOpen) return ROUTE_FILTERS;
  const selection = state.selected;
  if (!selection || !selection.type) {
    // A browse anchor is the plain Nearby screen's own lens, not a selection -- see
    // NEARBY_ANCHOR_PARAM above.
    return state.nearbyAnchor ? nearbyAnchorRouteValue(state.nearbyAnchor) : "";
  }
  if (selection.type === "settings") return ROUTE_SETTINGS;
  if (selection.type === "report") return ROUTE_REPORT;
  if (selection.type === "community") return ROUTE_COMMUNITY;
  // A walk is a screen with no map item of its own: its address is /walks/<id>, whichever view of it is open.
  // A stop, a tree checkpoint or the finish card adds to that value (stop=<n>, 1-based, checkpoint=<order>, or complete=1), which the address writes as #stop-<n> / #checkpoint-<order> / #complete.
  if (selection.type === "walk") {
    if (!selection.walkId) return "";
    const params = new URLSearchParams();
    params.set("walk", selection.walkId);
    if (selection.complete) params.set("complete", "1");
    else if (Number.isInteger(selection.stopIndex)) params.set("stop", String(selection.stopIndex + 1));
    else if (Number.isInteger(selection.checkpoint)) params.set("checkpoint", String(selection.checkpoint));
    return params.toString();
  }
  if (!selection.item) return "";
  const route = SELECTION_ROUTES.find((entry) => entry.type === selection.type);
  if (!route) return "";
  const key = route.toKey(selection.item);
  return key ? routeParam(route.param, key) : "";
}

function urlMatchesCurrentScreen(raw) {
  // An expanded cluster is a group of pins at one spot on the map, not something a link can
  // re-derive, so it has no URL of its own and never counts as matching one. That is what
  // makes any route arriving from the URL apply -- and so closes the group on back.
  // The exception is landing on a history entry that was itself written for this exact group
  // (Back/Forward restoring it, restoreNearbyAnchorFromHistory): that is the same screen.
  if (state.clusterExpanded && !historyEntryDescribesExpandedCluster()) return false;
  const current = currentScreenRoute();
  // The forest-wide places view (/places/) and Nearby are both the overview screen (route ""): the address says which one is showing.
  if (raw === "" && current === "" && typeof onTownsPage === "function" && onTownsPage() !== Boolean(state.townChoosing)) return false;
  if (raw === current) return true;
  // #report=<text> is the Report screen carrying a pre-fill, not a different screen.
  return current === ROUTE_REPORT && routeName(raw) === ROUTE_REPORT;
}

// value -> the real URL it lives at. The four screens each have their own path and (bar
// Report's prefill, below) no hash of their own; everything else -- Nearby itself, or a
// selection -- stays on NEARBY_PATH, with the value (if any) carried as the hash fragment,
// exactly as it was universally before paths existed.
function urlPartsForRouteValue(value) {
  const name = routeName(value);
  const path = ROUTE_PATHS[name];
  if (path) {
    // report=<text> (a prefill) is the one screen value that still carries a hash alongside
    // its own path -- everywhere else, reaching a screen's path is the whole story.
    const hash = name === ROUTE_REPORT && value !== name ? `#${value}` : "";
    return { pathname: path, hash };
  }
  // A selected place that has its own crawlable /find/<slug>/ page (findSlug, attached at load
  // time from data/business-slugs.json -- the food/locations groups only) gets that real page as
  // its address-bar URL instead of #place=<hashKey> on /nearby -- the same URL a search result
  // would land on, so copying the address bar, sharing it, or search-engine indexing are all one
  // and the same link. Anything else selectable (a tree, a cow, a bus stop, a historic site) has
  // no such page and keeps the existing hash-on-/nearby form unchanged.
  if (name === "walk") {
    const walkId = new URLSearchParams(value).get("walk");
    if (walkId) {
      const params = new URLSearchParams(value);
      const stop = Number.parseInt(params.get("stop"), 10);
      const checkpoint = Number.parseInt(params.get("checkpoint"), 10);
      const hash = params.get("complete") ? "#complete" : Number.isInteger(stop) && stop > 0 ? `#stop-${stop}` : Number.isInteger(checkpoint) && checkpoint > 0 ? `#checkpoint-${checkpoint}` : "";
      return { pathname: walkPagePathFor(walkId), hash };
    }
  }
  if (name === "place") {
    const item = findPlaceByHashKey(new URLSearchParams(value).get("place"));
    const pagePath = item && placePagePath(item);
    if (pagePath) return { pathname: pagePath, hash: "" };
  }
  // Nearby itself with a town on the sheet is the town sheet's own address; a selection (a place, a tree) stays on /nearby.
  return { pathname: value ? NEARBY_PATH : nearbyOverviewPath(), hash: value ? `#${value}` : "" };
}

// Where the Nearby overview lives: /places/<slug>/walks/ while a town is on the sheet (a known town, once the towns
// have arrived or while its arrival is pending), else /nearby.
function nearbyOverviewPath() {
  // The forest-wide places list (the town picker, js/app.js) is /places/.
  if (state.townChoosing) return "/places/";
  if (!state.townSlug) return state.walksPage && railSelection().length === 1 && railSelection()[0] === WALKS_FILTER_KEY ? WALKS_PAGE_PATH : NEARBY_PATH;
  // The town page's three tabs each have their own address (About is the town's own).
  return townTabPathFor(state.townSlug, state.townTab);
}

// The live, shareable description of exactly what's showing, as the query string for
// whichever of Nearby's own paths (NEARBY_PATH itself, or its /filter and /search sub-paths)
// window.location.pathname names. "radius" (walking minutes) travels on all three, since it
// describes the Nearby view underneath every one of them, not a particular screen; "show" (the
// active filter set, comma-joined) is /filter's own, and "q" (the typed text) is /search's --
// built by hand rather than with URLSearchParams so a multi-value "show" keeps its plain commas
// instead of being percent-encoded. Every other path never carries any of this.
function searchStringForPath(pathname) {
  const onTownSheet = Boolean(townWalksRoute(pathname));
  const onNearbyFamily = pathname === NEARBY_PATH
    || pathname === WALKS_PAGE_PATH
    || onTownSheet
    || pathname === ROUTE_PATHS[ROUTE_FILTERS]
    || pathname === ROUTE_PATHS[ROUTE_SEARCH];
  const parts = [];
  // While a cluster tap has borrowed the radius to cover the group (focusNearbyOnClusterGroup),
  // state.walkingDistanceMinutes is that borrowed value, not the reader's real one -- the same
  // reasoning exitClusterExpansion already restores on the way out. Reading past it to
  // preClusterWalkingDistanceMinutes here keeps that borrowed ring out of the address bar, so a
  // history entry written while a group is expanded never bakes it in as if it were chosen.
  const realRadius = state.clusterExpanded && state.preClusterWalkingDistanceMinutes != null
    ? state.preClusterWalkingDistanceMinutes
    : state.walkingDistanceMinutes;
  if (onNearbyFamily && realRadius !== DEFAULT_WALKING_DISTANCE_MINUTES) {
    parts.push(`radius=${realRadius}`);
  }
  // A town's default view is the Walks chip alone: the address names the town, not the chip, so it carries no ?show=.
  const townWalksView = Boolean(state.townSlug) && state.overviewFilters.length === 1 && state.overviewFilters[0] === "walks";
  // A shared /nearby?show= link is an ephemeral landing lens just like /nearby/<slug>.
  // Keep its query visible while that lens is active; otherwise the first selectOverview() during
  // a cold/nuke refresh rewrites the URL to bare /nearby before the caller can verify the refresh.
  // Every category on is the show-everything override, written as the "All nearby" link's own
  // ?filters=false rather than a list of every key.
  if (pathname === NEARBY_PATH && state.overviewFiltersEphemeral && railSelection().length === 0) {
    parts.push("filters=false");
  } else if ((pathname === ROUTE_PATHS[ROUTE_FILTERS]
    || (pathname === NEARBY_PATH && state.overviewFiltersEphemeral && !townWalksView)
    || (onTownSheet && !townWalksView && railSelection().length > 0)) && state.overviewFilters.length) {
    parts.push(`show=${state.overviewFilters.join(",")}`);
  }
  if (pathname === ROUTE_PATHS[ROUTE_SEARCH] && state.searchSpecies) {
    parts.push(`species=${encodeURIComponent(state.searchSpecies)}`);
  } else if (pathname === ROUTE_PATHS[ROUTE_SEARCH] && state.searchQuery) {
    parts.push(`q=${encodeURIComponent(state.searchQuery)}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

// A place's own crawlable page: /plaques/<slug>/ for a plaque (plaqueSlug), /find/<slug>/ for a food or
// locations place (findSlug), or null when it has none. Attached at load time (js/loader.js).
function placePagePath(place) {
  if (place && place.plaqueSlug) return `/plaques/${place.plaqueSlug}/`;
  if (place && place.findSlug) return `/find/${place.findSlug}/`;
  return null;
}

// The place page a path names: { section: "find" | "plaques", slug }, or null ("events" is not a place).
function placePageFromPath(pathname) {
  const match = /^\/(find|plaques)\/([a-z0-9-]+)\/?$/.exec(pathname);
  return match && !(match[1] === "find" && match[2] === "events") ? { section: match[1], slug: match[2] } : null;
}

// The place whose own page is /<section>/<slug>/.
function findPlaceByPageSlug(section, slug) {
  const probe = String(slug).trim().toLowerCase();
  const field = section === "plaques" ? "plaqueSlug" : "findSlug";
  return state.landmarks.find((place) => place[field] && place[field].toLowerCase() === probe) || null;
}

// The business whose own page is /find/<slug>/ (the reverse lookup the e2e specs and older callers use).
function findPlaceByFindSlug(slug) {
  return findPlaceByPageSlug("find", slug);
}

// The slug a /find/<slug>/ or /plaques/<slug>/ landing names, or null for any other path.
function findLandingSlug() {
  const page = placePageFromPath(window.location.pathname);
  return page ? page.slug : null;
}

// True while a /find/<slug>/ landing has not yet shown its place: the place is selected only once it
// is in the loaded landmarks, and the boot reveal and cow data both reach selectOverview() before
// that. Until then the Nearby list must not paint over the server-rendered panel. Once the data has
// loaded without the place, the landing has nothing to wait for and falls back to the Nearby list.
function findLandingAwaitingPlace() {
  const page = placePageFromPath(window.location.pathname);
  const slug = page && page.slug;
  // A /find/ or /plaques/ landing is protected only while its initial route is pending. Once that detail view
  // has been shown, a tap on Nearby is an explicit request to render the overview even though the
  // address bar may still be /find/<slug>/ until goToInitialView() writes the new route. Without
  // the lifecycle flag, the first tap refit the map but left old details in the inspector; the
  // second tap finally rendered Nearby.
  return Boolean(slug) && findLandingSelectionPending && !state.selected
    && (!state.dataLoaded || Boolean(findPlaceByPageSlug(page.section, slug)));
}

// Whether data arriving now should still (re)apply the launch URL's screen. A /find/<slug>/ landing is
// applied only while its initial selection is pending: the Nearby button ends that, and boot does not
// rewrite the URL, so the address alone would keep reopening a place the reader has already left. Any
// launch URL stops being applied once the reader has left it during boot (readerLeftLaunchScreen).
function launchRouteStillToApply() {
  if (readerLeftLaunchScreen) return false;
  return findLandingSlug() ? findLandingSelectionPending : Boolean(routeValueFromLocation());
}

// The reverse of urlPartsForRouteValue: reconstructs the bare route value currentScreenRoute()
// and applyRouteToScreen() already speak, from the real URL on screen right now.
function routeValueFromLocation() {
  const pathname = window.location.pathname;
  const screenName = Object.keys(ROUTE_PATHS).find((name) => ROUTE_PATHS[name] === pathname);
  if (screenName) {
    const hash = window.location.hash.replace(/^#/, "").trim();
    return screenName === ROUTE_REPORT && hash ? hash : screenName;
  }
  // The reverse of urlPartsForRouteValue's own /find/<slug>/ case above: a popstate landing back
  // on one of these (reached only via that pushState -- a hard page load of the real static file
  // never runs this, since boot() hasn't happened yet) re-selects the same place through the
  // ordinary "landmark" SELECTION_ROUTES entry, exactly as if #place=<hashKey> had named it.
  // "events" is the one /find/ path that isn't a place (scripts/generate-business-pages.js's own
  // RESERVED_SLUGS) and never reaches findPlaceByPageSlug.
  const placePage = placePageFromPath(pathname);
  if (placePage) {
    const item = findPlaceByPageSlug(placePage.section, placePage.slug);
    if (item) return routeParam("place", placeHashKey(item));
  }
  // /walks/<id> is a walk's own page (the old #walk=<id> hash form below still reads, see migrateLegacyWalkHash).
  const walkId = walkIdFromPath(pathname);
  if (walkId) {
    const params = new URLSearchParams();
    params.set("walk", walkId);
    const hash = window.location.hash.replace(/^#/, "").trim();
    const stop = /^stop-(\d+)$/.exec(hash);
    if (stop && Number(stop[1]) > 0) params.set("stop", stop[1]);
    else if (hash === "complete") params.set("complete", "1");
    else {
      const checkpoint = /^checkpoint-(\d+)$/.exec(hash);
      if (checkpoint && Number(checkpoint[1]) > 0) params.set("checkpoint", checkpoint[1]);
    }
    return params.toString();
  }
  return window.location.hash.replace(/^#/, "").trim();
}

// Two route values name the same screen when their parameters match, however each is percent-encoded
// (the hash the URL carries is raw, currentScreenRoute() encodes) and whichever key form names the item
// (a link made before a key changed resolves to the item whose current key is written back).
function sameRouteValue(a, b) {
  a = launchScreenAlias(a);
  b = launchScreenAlias(b);
  if (new URLSearchParams(a).toString() === new URLSearchParams(b).toString()) return true;
  return canonicalRouteValue(a) === canonicalRouteValue(b);
}

// Boot opens some launch screens as a different route value than the URL names: /feedback#report=<text>
// is the Feedback screen (currentScreenRoute() says "report"), and /community with the Community gate
// off is that same Feedback screen. Those are still the launch screen, not a departure from it.
function launchScreenAlias(value) {
  const text = String(value || "");
  if (text.startsWith("report=")) return ROUTE_REPORT;
  if (text === ROUTE_COMMUNITY && !communityEnabled()) return ROUTE_REPORT;
  return text;
}

function canonicalRouteValue(value) {
  const params = new URLSearchParams(value);
  for (const route of SELECTION_ROUTES) {
    if (!params.has(route.param)) continue;
    const item = route.find(params.get(route.param));
    const key = item ? route.toKey(item) : null;
    return key ? routeParam(route.param, key) : String(value);
  }
  return String(value);
}

// The walk a launch link named before its file had arrived: it still counts as opened from a link when it does.
let launchWalkLinkId = "";

// The walk link the reader has left for Nearby before its walk arrived: it no longer holds the address, or opens.
let leftWalkLinkPath = "";

function walkLinkPending() {
  const walkId = walkIdFromPath(window.location.pathname);
  if (!walkId || window.location.pathname === leftWalkLinkPath || typeof walkScreen !== "function" || walkScreen()) return false;
  return typeof loadedWalkById === "function" && !loadedWalkById(walkId) && walksEnabled() && !walksRegistry.settled;
}

// The address of a #towntree= link still waiting for its file (applyRouteToScreen): an incidental render of Nearby (late
// data, a card, a location fix) must not write /nearby over it. The reader's own Nearby or Back tap drops it.
let heldTownTreeLink = "";
// Applied when its file arrives even if the reader left the launch screen during boot: the link may have come after that.
function townTreeLinkHeld() {
  return Boolean(heldTownTreeLink) && window.location.hash === heldTownTreeLink;
}
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("click", (event) => {
    if (!event.target.closest?.("#nearbyToggle, #exploreToggle, #inspectorBack, [data-forest-nearby]")) return;
    // A walk link still waiting (to hear whether walks are on, or for the walks) is dropped by a reader who goes back to Nearby.
    const { pathname } = window.location;
    if (walkIdFromPath(pathname)) {
      if (!communityFeaturesKnown() || (routerBooting && !loadedWalks())) readerLeftLaunchScreen = true;
      if (!loadedWalks()) leftWalkLinkPath = pathname;
    }
    if (!heldTownTreeLink) return;
    if (window.location.hash === heldTownTreeLink) replaceHashInPlace("");
    heldTownTreeLink = "";
  }, true);
}

function syncHashFromSelection(options) {
  setHashFromSelection(currentScreenRoute(), options);
}

// Writes `value` into the URL as a new history entry. `force` pushes even when the URL is
// unchanged, for the cluster group screen, which has no URL of its own but is still a screen
// the back button has to be able to leave.
function setHashFromSelection(value, { force = false } = {}) {
  if (routeApplyDepth > 0 || routerBooting) {
    // A screen the reader picks while booting (a pin tapped, a browse move) is a departure from the
    // launch URL, which boot leaves unwritten. Boot's own incidental syncs write the launch route or none.
    if (routerBooting && routeApplyDepth === 0 && value && !sameRouteValue(value, routeValueFromLocation())) {
      readerLeftLaunchScreen = true;
    }
    return;
  }
  // The /places/ map is a view of its own address: a render under it must not push /nearby over the entry Back should leave from.
  if (typeof townsPageMapShowing === "function" && townsPageMapShowing()) return;
  // A walk's address whose walk has not arrived yet (the walks file is still loading) names the screen the reader is about to
  // get: an incidental render of Nearby meanwhile (a cow refresh, a location fix) must not push /nearby over it, or the walk is
  // lost and Back from it lands on an empty Nearby.
  if (!force && walkLinkPending()) return;
  // The same while a first visit's link still waits to hear whether walks are on at all (scheduleWalkLinkFallback bounds that wait).
  if (!force && !value && !communityFeaturesKnown() && walkIdFromPath(window.location.pathname) && launchRouteStillToApply()) return;
  const { pathname, hash } = urlPartsForRouteValue(value);
  // Once the walks download has given up, the Walks page stands in for a /walks/<id> link (applyRouteToScreen) under the walk's
  // own address: its redraws must not write /walks, or the retry has no walk left to open.
  if (!force && !value && pathname === WALKS_PAGE_PATH && walkIdFromPath(window.location.pathname) && !loadedWalks()) return;
  if (!force && !value && heldTownTreeLink && window.location.hash === heldTownTreeLink && window.location.pathname === pathname) return;
  const nextUrl = `${pathname}${searchStringForPath(pathname)}${hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (!force && currentUrl === nextUrl) return;
  // Only a real route change touches the stored place: a re-render of the screen already showing must
  // not clobber what another tab stored.
  trackLastPlaceForRoute(value);
  if (window.location.pathname === ROUTE_PATHS[ROUTE_SEARCH] && pathname !== ROUTE_PATHS[ROUTE_SEARCH]) rememberSearchResultsView();
  // The same path and fragment is the same screen: a different query (its radius, the chips that are on) only describes it,
  // so it fills the entry in and Back leaves the screen on the first press. A forced push (a group with no address of its
  // own) always adds its entry.
  if (!force && window.location.pathname === pathname && window.location.hash === hash) {
    writeHistoryEntry("replaceState", history.state, nextUrl);
    return;
  }
  writeHistoryEntry(
    "pushState",
    { [NAV_DEPTH_KEY]: navDepth() + 1, [NEARBY_ANCHOR_KEY]: nearbyAnchorSnapshot() },
    nextUrl
  );
}

// Rewrites the address bar to the screen now showing, in place (no history entry), also while the router is still
// booting. For a screen the app left by itself (a place that turned out to be off the map), so Back does not
// return to it.
function replaceUrlWithCurrentScreenRoute() {
  const { pathname, hash } = urlPartsForRouteValue(currentScreenRoute());
  const nextUrl = `${pathname}${searchStringForPath(pathname)}${hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentUrl === nextUrl) return;
  writeHistoryEntry("replaceState", history.state, nextUrl);
}

// Called after every Nearby browse move (a cluster tap, a tap on open ground, or clearing the
// anchor) to record it in history -- named for that purpose rather than left as a bare
// syncHashFromSelection() call so each call site still reads as "record this anchor move".
// Safe to call even when selectOverview()'s own trailing syncHashFromSelection() (via
// refreshNearbyRadiusView) already pushed the very same URL moments earlier: now that
// currentScreenRoute() carries state.nearbyAnchor itself (nearbyAnchorRouteValue), a second call
// here is just setHashFromSelection's own "URL unchanged" no-op rather than a duplicate entry --
// unlike before this existed, when the anchor had no hash of its own and every move needed a
// forced push to get a back-button step at all.
function pushNearbyAnchorHistory() {
  syncHashFromSelection();
  // A group the current entry does not describe needs an entry of its own, even when its URL is
  // identical (a sub-group with the same centre as its parent, or a group centred exactly on a
  // plain browse anchor): replacing the snapshot instead would make Back skip the parent level
  // or overwrite a plain entry. Not during a route/boot replay, which never writes history.
  if (routeApplyDepth > 0 || routerBooting || !state.clusterExpanded) return;
  if (clusterHistorySnapshot(state.clusterExpanded) && !historyEntryDescribesExpandedCluster()) {
    setHashFromSelection(currentScreenRoute(), { force: true });
  }
}

// Rewrites the current entry's anchor snapshot to match state without adding an entry. For a
// reader who has just left an expanded group while staying on the same entry (see
// exitClusterExpansion's forgetInHistory): the entry must stop describing the group.
function refreshHistoryEntryAnchorSnapshot() {
  if (routeApplyDepth > 0 || routerBooting || !history.state) return;
  writeHistoryEntry("replaceState", { ...history.state, [NEARBY_ANCHOR_KEY]: nearbyAnchorSnapshot() });
}

// Corrects the current entry's URL without adding one, keeping the entry's depth.
function replaceHashInPlace(value) {
  const { pathname, hash } = urlPartsForRouteValue(value);
  const url = `${pathname}${searchStringForPath(pathname)}${hash}`;
  // Back to Nearby is nowhere that was set off for (a #towntree= link from outside that was dropped).
  const { ffWalk, ffTapDirections, ...entry } = history.state || {};
  writeHistoryEntry("replaceState", value ? history.state : entry, url);
}

// While the compatibility /nearby/filter route is open, every change to state.overviewFilters
// corrects its query string in place -- replaces rather than pushes, or every staged choice would
// add its own back-button step. Arriving at the route already gets the right query string for free
// (setHashFromSelection/replaceHashInPlace above both run searchStringForPath on push); this is
// only for a change that happens without a screen transition alongside it.
// Shared by setOverviewFilters (while on /filter) and setSearchQuery (while on /search) --
// searchStringForPath already returns "" for a path with nothing live to carry, so this is a
// no-op on every other screen without needing to ask which one called it.
function syncLiveQueryStringForScreen() {
  if (routeApplyDepth > 0 || routerBooting) return;
  const search = searchStringForPath(window.location.pathname);
  if (window.location.search === search) return;
  const url = `${window.location.pathname}${search}${window.location.hash}`;
  writeHistoryEntry("replaceState", history.state, url);
}

// The back/forward buttons, the device back gesture, and a hash the user edited by hand.
// Both events reach here: pushState fires neither, a traversal fires popstate (and hashchange
// too, when the fragment differs), and a hand-edited fragment fires hashchange alone.
// Re-applying a route the app is already on is the same as doing nothing, so the shared
// entry point simply checks first.
// The way the reader is moving while a route is applied: "forward" into a page they opened (a link tapped), "back" along
// history (the browser button, the device gesture, the header arrow). Screens that swap during the apply read it
// (selectOverview) so a town, a place and a list all slide the one way. Null for a route nobody navigated to (boot).
let routeNavDirection = null;

// The slide direction for a screen drawn outside selectOverview: Back while retracing history, otherwise forward.
function routeScreenDirection() {
  return routeNavDirection === "back" && routeApplyDepth > 0 ? "back" : "forward";
}

function applyRouteFromUrl(direction = null) {
  if (typeof trackViewSoon === "function") trackViewSoon();
  const outer = routeNavDirection;
  routeNavDirection = direction;
  try { return applyRouteFromUrlNow(); } finally { routeNavDirection = outer; }
}

// The slide count when this route pass began: a slide already running from an earlier move is not this pass's own.
let routePassSlideSeq = null;

function applyRouteFromUrlNow() {
  // A ?show= on whichever path was just navigated to (back/forward, or a hand-typed URL) is
  // applied before the route itself, the same way boot() applies it once up front -- so e.g.
  // routing to /nearby?show=pubs,cafes or /filter?show=pubs lands with the right filters on.
  // Guarded the same way applyRoute() guards its own screen change: the compatibility route's
  // staged filters are applied before the modal opens, so the current Nearby view remains the
  // source of truth while the route is being resolved.
  const outerSlideSeq = routePassSlideSeq;
  routePassSlideSeq = typeof screenSlideSeq === "function" ? screenSlideSeq() : null;
  try {
    routeApplyDepth += 1;
    let raw;
    filterRefitDeferred = false;
    try {
      // A real route change should derive the rail level from its new path. A rail tap uses
      // replaceState only, so it never comes through here and can retain its displayed level.
      resetRailVisit();
      routeDefersFilterRefit = true;
      try {
        applyShowFilterFromQuery();
      } finally {
        routeDefersFilterRefit = false;
      }
      applySearchQueryFromQuery();
      applyRadiusFromQuery();
      raw = routeValueFromLocation();
      if (urlMatchesCurrentScreen(raw)) {
        // Only the filters changed: no route will move the camera, so frame them now.
        if (filterRefitDeferred) {
          filterRefitDeferred = false;
          ensureOverviewTargetsVisible({ animate: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS, deliberate: true });
        }
        return true;
      }
    } finally {
      routeApplyDepth -= 1;
    }
    filterRefitDeferred = false;
    return applyRoute(raw, false);
  } finally {
    routePassSlideSeq = outerSlideSeq;
    state.railCloseCardOnArrival = false;
  }
}

// A click on a plain <a href="/..."> generated into the inspector (nearbySectionsHtml's
// category/group chips and nearest-tree/cow cards) used to fall straight
// through to the browser's own navigation -- a full page reload that re-downloads and re-boots
// the whole app shell for content already sitting in memory, rather than the instant SPA
// transition every other in-app move (a map tap, a search result, a Nearby-list item) already
// gets. This is the click-handler counterpart to setHashFromSelection: push the target URL as a
// new history entry in the same shape, then run it through applyRouteFromUrl -- the same entry
// point the back/forward buttons and a hand-edited hash already use -- so an intercepted link
// behaves exactly like landing on that URL any other way.
// UI callers opt in to the one-shot tap intent; links restored from history, boot, and external
// integrations deliberately use the same route without starting a new 3D navigation session.
let routeSelectionTap = false;
function navigateInApp(href, direction = "forward", { selectionTap = false } = {}) {
  // Every href this reaches is already a root-relative internal path (every generator above
  // builds one, never a full URL), so this is plain string splitting -- same approach
  // searchStringForPath/urlPartsForRouteValue already use -- rather than the URL class.
  const raw = String(href || "");
  const hashIndex = raw.indexOf("#");
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : "";
  const beforeHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const searchIndex = beforeHash.indexOf("?");
  const search = searchIndex >= 0 ? beforeHash.slice(searchIndex) : "";
  const pathname = searchIndex >= 0 ? beforeHash.slice(0, searchIndex) : beforeHash;
  const targetUrl = `${pathname}${search}${hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (targetUrl === currentUrl) return;
  if (window.location.pathname === ROUTE_PATHS[ROUTE_SEARCH]) rememberSearchResultsView();
  if (pathname === ROUTE_PATHS[ROUTE_SEARCH] && window.location.pathname !== pathname) rememberSearchOriginView();
  writeHistoryEntry(
    "pushState",
    { [NAV_DEPTH_KEY]: navDepth() + 1, [NEARBY_ANCHOR_KEY]: nearbyAnchorSnapshot() },
    targetUrl
  );
  // Moving to another Nearby view (a town's sibling category) leaves the page's own server-rendered list behind.
  _serverRenderedNearbyList = false;
  const previousTap = routeSelectionTap;
  routeSelectionTap = selectionTap;
  try { applyRouteFromUrl(direction); } finally { routeSelectionTap = previousTap; }
  // Following a link is arriving somewhere new: the panel starts at its top, even when the new view is patched into the one
  // that was open (a town's About into its Pubs page keeps the Nearby rail and would otherwise stay part-way down).
  // Back/forward go through the popstate path instead, which restores where the reader was.
  // A page that is a frame away (openOnRaisedTown) does it when it comes, not to the list that is there until then.
  if (!(typeof placesMapTurns === "function" && placesMapTurns())) resetInspectorScrollPosition();
}

// Applies the route named in the URL at load time. Unlike applyRouteFromUrl this leaves an
// empty hash alone: at boot the Nearby screen has already been built behind the loading
// overlay, and there is nothing to navigate away from.
function applySelectionFromHash(announceMissing = true) {
  const raw = routeValueFromLocation();
  if (!raw) return false;
  return applyRoute(raw, announceMissing);
}

// An old shared link, /nearby#walk=<id>, becomes the walk's own address, /walks/<id>, in place (no extra history entry).
// A renamed walk's old address is rewritten to its current one the same way.
function migrateLegacyWalkHash() {
  const { pathname, search, hash } = window.location;
  const pathId = walkIdFromPath(pathname);
  const walkId = pathId || new URLSearchParams(hash.replace(/^#/, "")).get("walk");
  if (!walkId) return;
  const address = pathId ? walkPagePathFor(pathId) + search + hash : walkPagePathFor(walkIdFromPath(walkPagePathFor(walkId)));
  if (pathId && address === pathname.replace(/\/$/, "") + search + hash) return;
  try { window.history.replaceState(window.history.state, "", address); } catch {}
}

// --- Opening a screen from outside ------------------------------------------------------
// The one entry for links from Siri, Shortcuts and Spotlight (eppingforestfinds://open/<website path>, js/native.js) and any
// later source. Any other app can open that scheme, so only the app's own screens are accepted, anything else is Nearby, and
// nothing happens beyond navigating except the two one-shot flags: /walks/<id>?start=1 and ?nearest=1 (on Nearby, a
// category page, a species or search query, and the walks list). A search for "nearest X" is that flag too.
const OPEN_PATH_PATTERN = /^\/(nearby(\/[a-z0-9-]+)?|walks(\/[A-Za-z0-9_%-]+)?|places(\/[a-z0-9-]+){0,2}|find\/[a-z0-9-]+|plaques\/[a-z0-9-]+|settings|feedback|community)\/?$/;
const OPEN_QUERY_KEYS = ["filters", "from", "q", "radius", "show", "species"];
const OPEN_POLL_MS = 150;
// How long a flag (or a link waiting for its data) is kept before it is dropped.
const OPEN_WAIT_MS = 20000;

function openPathTarget(raw) {
  const fallback = { url: NEARBY_PATH, pathname: NEARBY_PATH, search: "", hash: "", start: false, nearest: false };
  if (typeof raw !== "string" || raw.length > 2048 || !raw.startsWith("/") || /[\\\s]/.test(raw)) return fallback;
  let url;
  let base;
  try { base = new URL(window.location.href); url = new URL(raw, base); } catch { return fallback; }
  // Not .origin: it is "null" for the iOS shell's capacitor://localhost, which would refuse every link.
  if (url.protocol !== base.protocol || url.host !== base.host || !OPEN_PATH_PATTERN.test(url.pathname)) return fallback;
  const pathname = url.pathname;
  const kept = new URLSearchParams();
  for (const key of OPEN_QUERY_KEYS) if (url.searchParams.has(key)) kept.set(key, url.searchParams.get(key));
  const searching = pathname === ROUTE_PATHS[ROUTE_SEARCH];
  let nearest = url.searchParams.get("nearest") === "1";
  const said = searching && /^\s*(?:the\s+)?(?:nearest|closest)\s+(.+)$/i.exec(kept.get("q") || "");
  if (said) {
    const listed = nativeNearestPathFor(said[1]);
    if (listed) return openPathTarget(listed);
    kept.set("q", said[1].trim());
    nearest = true;
  }
  const search = kept.toString() ? `?${kept.toString().replace(/%2C/g, ",")}` : "";
  // A link must not pre-fill the Feedback form (#report=<text>, applyRouteToScreen).
  const parts = url.hash.split("&").map((part) => part.replace(/^#+/, "")).filter((part) => part && !new URLSearchParams(part).has(ROUTE_REPORT));
  const hash = parts.length ? `#${parts.join("&")}` : "";
  return {
    url: `${pathname}${search}${hash}`,
    pathname,
    search,
    hash,
    start: url.searchParams.get("start") === "1" && Boolean(walkIdFromPath(pathname)),
    nearest: nearest && (pathname === NEARBY_PATH || pathname === WALKS_PAGE_PATH
      || (searching ? kept.has("species") || kept.has("q") : pathname.startsWith(`${NEARBY_PATH}/`) && filterKeysFromFindPath(pathname).length > 0)),
  };
}

// The one wait in hand. A newer link, or the reader doing anything at all, ends it: a flag never fires later.
let cancelOpenWait = null;
function waitToOpen(step, onTimeout) {
  if (cancelOpenWait) cancelOpenWait();
  const deadline = performance.now() + OPEN_WAIT_MS;
  const events = ["pointerdown", "keydown", "wheel", "popstate"];
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    events.forEach((type) => window.removeEventListener(type, stop, true));
    if (cancelOpenWait === stop) cancelOpenWait = null;
  };
  events.forEach((type) => window.addEventListener(type, stop, true));
  cancelOpenWait = stop;
  const tick = () => {
    const late = performance.now() > deadline;
    if (step()) return stop();
    if (late) { stop(); if (onTimeout) onTimeout(); return; }
    timer = setTimeout(tick, OPEN_POLL_MS);
  };
  tick();
}

// A place's own page, or a link to a tree, place or other map item, names something only the loaded data knows. Trees and
// others arrive after boot. A town tree is left to its route, which fetches the cell and holds the link itself.
function openTargetReady(target) {
  const page = placePageFromPath(target.pathname);
  if (page) return Boolean(findPlaceByPageSlug(page.section, page.slug));
  const params = new URLSearchParams(target.hash.replace(/^#/, ""));
  const route = SELECTION_ROUTES.find((entry) => params.has(entry.param));
  return route && route.type !== "town-tree" ? Boolean(route.find(params.get(route.param))) : true;
}

function handleOpenPath(raw) {
  const target = openPathTarget(raw);
  if (cancelOpenWait) cancelOpenWait();
  const go = () => {
    openToWalkTo(target);
    if (target.start) startWalkWhenOpen(walkIdFromPath(target.pathname));
    else if (target.nearest) openNearestWhenListed(target);
  };
  if (openTargetReady(target)) return go();
  // Data that never arrives: the route's own "not found" handling answers.
  waitToOpen(() => {
    if (!openTargetReady(target)) return false;
    go();
    return true;
  }, go);
}

// A place opened from outside the app (Siri's "Head to a place", Spotlight, the lock screen) is somewhere to be taken to:
// the flat map with the route, never the 3D look at it (js/places-map.js).
function openToWalkTo(target) { openSettingOff(() => goToOpenTarget(target)); }
// Runs `open`, which may select a place for a link from outside: that history entry has set off. So has the entry of a
// #towntree= link still waiting for its cell, so the tree is on the flat map whenever it arrives, and no other screen is.
function openSettingOff(open) {
  if (typeof placesMap3d !== "object") { open(); return; }
  placesMap3d.settingOff = true;
  try {
    open();
    if (placesMapOpensPlace() || townTreeLinkHeld()) writeHistoryEntry("replaceState", { ...history.state, ffWalk: true });
  } finally { placesMap3d.settingOff = false; }
}
function placesMapOpensPlace() { return Boolean(state.selected) && PLACES_MAP_VISITS.has(state.selected.type); }

function goToOpenTarget(target) {
  // Nearby from a town is the Nearby button: it leaves the town.
  if (target.url === NEARBY_PATH && leaveTownForNearby()) return;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const searchWasOpen = state.searchScreenOpen;
  if (current === target.url) applyRouteFromUrl("forward");
  else navigateInApp(target.url);
  // Search already open is not redrawn by the route: show what the link asked for.
  if (searchWasOpen && state.searchScreenOpen && target.search) {
    const input = document.getElementById("mapSearchInput");
    if (input) input.value = state.searchQuery;
    renderSearchResults();
  }
}

// Presses the walk's own "Start the walk" / "Continue the walk" once its screen is up (it may first wait for the walks file
// or the beta answer). Walks off, or a walk that is not known, moves the address away and nothing is pressed.
// A link is not consent to use location: unless it is already allowed, the stop the button would go to is opened without
// asking, and that screen's own "Use my location to check in" is the ask.
async function startWalkWhenOpen(walkId) {
  // Holds the slot while the permission is read, so a tap meanwhile still cancels.
  waitToOpen(() => false);
  const mine = cancelOpenWait;
  const permission = await Native.locationPermissionState();
  if (cancelOpenWait !== mine) return;
  waitToOpen(() => {
    if (walkIdFromPath(window.location.pathname) !== walkId) return true;
    const screen = walkScreen();
    if (!screen || screen.walkId !== walkId) return false;
    const detail = els.inspectorBody && els.inspectorBody.querySelector(".walk-detail");
    if (!detail) return false;
    const button = els.inspectorBody.querySelector("[data-walk-start]");
    if (!button) return true; // a finished walk has no Start button: it just stays open
    const choice = storedLocationChoice();
    if (hasRealLocation() || (choice !== "declined" && bootMayRequestLocation(permission, choice))) button.click();
    else walkNextStop();
    return true;
  });
}

// Selects the nearest of what the link lists, once there is a real location and the data is in: on Nearby the first row, as
// tapping it does; on a category page, species or search query or the walks list, as below. With location off the app's own
// message or ask is shown instead, and nothing is selected later.
async function openNearestWhenListed(target) {
  // Holds the slot while the permission is read, so a tap meanwhile still cancels.
  waitToOpen(() => false);
  const mine = cancelOpenWait;
  if (!hasRealLocation()) {
    const permission = await Native.locationPermissionState();
    if (cancelOpenWait !== mine) return;
    if (permission === "denied") {
      mine();
      // Boot may already have the app's "location is off" card up; only one is shown.
      const invite = els.locationInviteBanner;
      if (!invite || invite.hidden) explainRefusedLocationRequest({ denied: true });
      return;
    }
    if (permission !== "granted" && storedLocationChoice() !== "granted") {
      mine();
      // Not answered yet: the first-visit card already on screen is the ask; otherwise offer the app's own.
      if (!els.consentBanner || els.consentBanner.hidden) offerLocationInvite();
      return;
    }
    ensureLocationWatch();
  }
  if (target.pathname !== NEARBY_PATH) {
    const step = nearestOfTargetStep(target);
    // Data still missing when the wait ends: the nearest of what did arrive.
    waitToOpen(step, () => step(true));
    return;
  }
  let lastKey = null;
  waitToOpen(() => {
    if (window.location.pathname !== NEARBY_PATH || state.selected || state.searchScreenOpen || state.filterScreenOpen) return true;
    if (!hasRealLocation() || !state.dataLoaded || _nearbySkeletonHold || locationRequestPending || overviewRefreshPending() || nearbyTreesStillLoading()) return false;
    const row = els.inspectorBody && els.inspectorBody.querySelector(".nearest-list.overview-list [data-overview-type][data-overview-key]");
    if (!row) return false;
    // Two looks alike: a list still being re-sorted by the fix is not tapped.
    const key = `${row.dataset.overviewType}:${row.dataset.overviewKey}`;
    if (key !== lastKey) { lastKey = key; return false; }
    openSettingOff(() => row.click());
    return true;
  });
}

// One wait step for a nearest link other than plain Nearby's. It goes by distance alone (not the list's facing-first order),
// at any distance, so the walking radius never hides the nearest one. True ends the wait. `late` stops waiting for data.
function nearestOfTargetStep(target) {
  const params = new URLSearchParams(target.search);
  const searching = target.pathname === ROUTE_PATHS[ROUTE_SEARCH];
  const species = searching ? params.get("species") : null;
  const keys = searching ? [] : filterKeysFromFindPath(target.pathname);
  return (late = false) => {
    if (window.location.pathname !== target.pathname || state.selected || state.filterScreenOpen) return true;
    if (searching && !state.searchScreenOpen) return true;
    if (!hasRealLocation() || locationRequestPending) return false;
    if (target.pathname === WALKS_PAGE_PATH) {
      const { latitude, longitude } = state.userLocation;
      const away = (walk) => distanceMetres(latitude, longitude, walk.start.lat, walk.start.lon);
      const [walk] = [...(loadedWalks() || [])].sort((a, b) => away(a) - away(b));
      if (walk) navigateInApp(walkPagePathFor(walk.id));
      return Boolean(walk);
    }
    const waiting = !state.dataLoaded || overviewRefreshPending() || (searching
      ? treesOrPlacesLoading() || treesLoading() || (!species && (pathsOrRoadsLoading() || loadStepStatus.get("environment") === "loading"))
      : loadStepStatus.get("places") === "loading"
        || (keys.includes("trees") && treesLoading())
        || (keys.includes("ponds_streams") && loadStepStatus.get("environment") === "loading")
        || (keys.includes("cows") && !state.cows.length));
    if (waiting && !late) return false;
    if (searching) {
      const [result] = species ? searchSpeciesResults(species) : searchMapFeatures(state.searchQuery);
      if (result) openSettingOff(() => openSearchResult(result.type, result.key, { picked: false }));
      return true;
    }
    const { latitude, longitude } = nearbyOrigin();
    const [entry] = keys
      .flatMap((key) => nearestOverviewEntriesForFilter(key, latitude, longitude, 1))
      .sort((a, b) => a.metres - b.metres);
    if (entry) openSettingOff(() => focusOverviewItem(entry.type, nearestEntryKey(entry)));
    return true;
  };
}

// Puts the app on the screen `raw` names. Nothing in here writes the URL -- the URL is where
// `raw` came from.
function applyRoute(raw, announceMissing = false) {
  migrateLegacyWalkHash();
  routeApplyDepth += 1;
  try {
    return applyRouteToScreen(raw, announceMissing);
  } finally {
    routeApplyDepth -= 1;
  }
}

function applyRouteToScreen(raw, announceMissing) {
  const value = String(raw || "").replace(/^#/, "").trim();

  // The setup route owns the modal. A browser Back/Forward traversal to any other route must
  // dismiss it before that destination renders, otherwise the old dialog can remain over a new
  // screen while its filter state still claims the compatibility route is active.
  if (value !== ROUTE_FILTERS && mapSetupModalActive()) {
    dismissOnboarding();
  }

  // Whatever the route turns out to be, arriving at one is navigating away from an expanded
  // map group -- the one screen with no URL of its own (see urlMatchesCurrentScreen).
  state.clusterZoomed = false;
  exitClusterExpansion();

  if (!value) {
    // Back, a link or Forward arriving at Nearby is the reader leaving the place. (Boot never gets
    // here: applySelectionFromHash returns early on an empty route.)
    if (!routerBooting) rememberLastPlace(null);
    const leavingWalk = typeof walkScreen === "function" ? walkScreen() : null;
    // /places/ is the towns map: open it when the address names it, close it when the address names anything else.
    if (typeof syncTownsPageWithAddress === "function") syncTownsPageWithAddress();
    // The filter pass above already drew the list and started its slide for this Back: drawing it again would cancel that slide
    // (one render, one continuous move). Ephemeral filters (outside the walks list, where they are the view's own) still need goToInitialView's restore and render.
    const walksList = state.walksPage || (Boolean(state.townSlug) && Boolean(townWalksRoute(window.location.pathname)));
    const placesMapOpen = typeof townsPageMapShowing === "function" && townsPageMapShowing();
    const slideStarted = (!state.overviewFiltersEphemeral || nearbyAddressNamesLens() || walksList || placesMapOpen) && typeof screenSlideRunning === "function" && screenSlideRunning()
      && (routePassSlideSeq === null || screenSlideSeq() !== routePassSlideSeq);
    goToInitialView(false, { render: !slideStarted });
    if (leavingWalk) focusAfterWalk(leavingWalk.walkId);
    return true;
  }
  if (value === ROUTE_FILTERS) {
    openFiltersScreen();
    return true;
  }
  if (value === ROUTE_SEARCH) {
    openSearchScreen({ keepTab: true });
    return true;
  }
  if (value === ROUTE_SETTINGS) {
    openSettings();
    return true;
  }
  if (value === ROUTE_COMMUNITY) {
    openCommunityOrFeedback();
    return true;
  }

  const params = new URLSearchParams(value);

  // #report opens the report-a-problem form. The weekly reports link here so a reader who
  // spots a mistake lands straight on the form, and #report=<text> pre-fills it with which
  // report they were reading.
  if (params.has(ROUTE_REPORT)) {
    openReportModal();
    const prefill = params.get(ROUTE_REPORT);
    const detailsInput = document.getElementById("reportDetails");
    if (prefill && detailsInput && !detailsInput.value) {
      detailsInput.value = `${prefill}: `;
    }
    return true;
  }

  // `/walks/<id>` (or the old `#walk=<id>`): a walk's screen. While the walks file is still arriving the link waits (the arrival re-applies the launch route);
  // once it has settled, a walk it does not know falls through to "not found" below.
  if (params.has("walk")) {
    // Arriving at a walk again (Back, a link) makes it a waiting link once more.
    leftWalkLinkPath = "";
    if (loadedWalkById(params.get("walk"))) {
      const stop = Number.parseInt(params.get("stop"), 10) - 1;
      const checkpoint = Number.parseInt(params.get("checkpoint"), 10);
      const view = { stopIndex: Number.isInteger(stop) ? stop : null, complete: params.get("complete") === "1", checkpoint: Number.isInteger(checkpoint) ? checkpoint : null };
      const open = typeof walkScreen === "function" ? walkScreen() : null;
      // Back or Forward between the stops of the walk already open is a move inside it, not a fresh open.
      if (open && open.walkId === params.get("walk")) setWalkView(view);
      else openWalk(params.get("walk"), { ...view, source: routerBooting || launchWalkLinkId === params.get("walk") ? "link" : undefined });
      launchWalkLinkId = "";
      return true;
    }
    if (routerBooting) launchWalkLinkId = params.get("walk");
    // A first visit does not know yet whether the beta is on: the link waits for the answer (applyFeatureGates re-applies it).
    if (!communityFeaturesKnown()) {
      scheduleWalkLinkFallback(params.get("walk"));
      return true;
    }
    if (walksEnabled() && !walksRegistry.settled) return true;
    // Walks are on but could not be loaded (offline, a failed fetch): the shared link keeps its address and the walks page shows the
    // couldn't-load notice with Retry; a successful retry re-applies this route and opens the walk.
    if (walksEnabled() && !loadedWalks()) {
      openWalksPage({ keepUrl: true });
      return true;
    }
  }

  for (const route of SELECTION_ROUTES) {
    if (!params.has(route.param)) continue;
    const item = route.find(params.get(route.param));
    if (item) {
      heldTownTreeLink = "";
      showRoutedSelection(route, item);
      // An old shared /nearby#place=<key> link to a plaque moves to the plaque's own page in place (no extra history
      // entry), so the link in the address bar is the canonical one. Businesses keep their launch URL.
      if (route.type === "landmark" && item.plaqueSlug && window.location.pathname === NEARBY_PATH) replaceHashInPlace(value);
      return true;
    }
    // A stored place the data no longer knows must not be tried again on every launch -- unless a place
    // file failed to load, when the place is only missing for now.
    if (route.type === "landmark" && readLastPlaceKey() === params.get(route.param)) {
      if (placeDataIncomplete) keepLastPlaceKey = true;
      else rememberLastPlace(null);
    }
    break;
  }

  // "near=<lat>,<lon>" -- a shared or hand-edited browse-anchor link, not a selection (see
  // NEARBY_ANCHOR_PARAM). A popstate normally never reaches this: restoreNearbyAnchorFromHistory
  // (js/nav.js) already applied the target entry's anchor before applyRouteFromUrl ran, so
  // urlMatchesCurrentScreen short-circuits above. This is what actually resolves it for a fresh
  // load and for a hashchange with no matching history traversal (a hand-edited fragment, or a
  // future in-page link straight to a "near=" hash).
  if (params.has(NEARBY_ANCHOR_PARAM)) {
    const anchor = parseNearbyAnchorParam(params.get(NEARBY_ANCHOR_PARAM));
    if (anchor) {
      applyNearbyAnchorFromRoute({ ...anchor, label: params.get(NEARBY_ANCHOR_LABEL_PARAM) || null });
      return true;
    }
  }

  // A town tree whose cell is still on its way, or could not be fetched, is not a stale link: the address is kept, and the
  // data's arrival (or a retry) applies it again.
  if (params.has("towntree") && townTreeLinkPending(params.get("towntree"))) {
    if (state.selected || state.filterScreenOpen || state.searchScreenOpen) goToInitialView(false);
    else if (state.dataLoaded) selectOverview();
    heldTownTreeLink = window.location.hash;
    return true;
  }

  if (announceMissing) setStatus(params.has("walk") ? "That walk isn't available right now." : "Linked location was not found in this dataset.");
  // The URL names something this dataset has no answer for (a stale share link, an item
  // dropped by a data update). Leaving it in the address bar would leave the app on a screen
  // its URL does not describe -- and so make the next back press unpredictable -- so fall
  // back to Nearby and correct the entry in place rather than pushing another one.
  goToInitialView(false);
  replaceHashInPlace("");
  return false;
}

// How long a shared /walks/<id> link waits for the feature answer (/api/features) before giving up. The request has its own 6 s
// bound and the retries after it take longer still, so offline or with the endpoint failing the answer may never come.
const WALK_LINK_FEATURES_WAIT_MS = 8000;
let walkLinkFallbackTimer = 0;
function scheduleWalkLinkFallback(walkId) {
  if (walkLinkFallbackTimer) return;
  walkLinkFallbackTimer = window.setTimeout(() => {
    walkLinkFallbackTimer = 0;
    // The answer came in (applyFeatureGates re-applied the link), or the reader has gone elsewhere: nothing to do.
    if (communityFeaturesKnown() || state.selected || !launchRouteStillToApply()) return;
    if (new URLSearchParams(routeValueFromLocation()).get("walk") !== walkId) return;
    // Still no answer: the reader must not be left on a blank wait. Nearby, with the address saying so (replaced, so Back is unchanged).
    goToInitialView(false);
    replaceHashInPlace("");
  }, WALK_LINK_FEATURES_WAIT_MS);
}

function showRoutedSelection(route, item) {
  findLandingSelectionPending = false;
  if (route.type === "landmark") rememberLastPlace(route.toKey(item));
  // A real selection replaces the Nearby view entirely, so any custom browse point -- and its
  // map dot (drawNearbyAnchorMarker, js/renderer.js) -- goes back to the user's own location
  // rather than lingering for whenever Nearby is next shown.
  // Capture the currently drawn browse pivot before clearing it; otherwise entering a linked
  // selection from an anchored Nearby view makes the 3D/heading-up camera jump to the GPS fix
  // before the selection's own camera animation can take over.
  state.selectionCluster = null;
  startCameraOriginTransition({ type: route.type, item });
  state.nearbyAnchor = null;
  const fromSettings = state.selected?.type === "settings";
  state.selected = { type: route.type, item };
  const changedMode = typeof consumeSettingsDirectionsChange === "function" && consumeSettingsDirectionsChange(fromSettings, routeNavDirection);
  if (routeSelectionTap || changedMode) prepareTappedPlaceNavigation();
  const panel = (item) => {
    route.show(item);
    // The direction arrow for the new selection: it spins while a first fix is still out.
    updateCompassOverlay();
  };
  const camera = (item) => {
    if (state.userLocation) {
      // The same choice zoomToSelection makes: while heading-up navigation is on, the camera frames the
      // place the way the heading-up follow will keep it. The flat fit used here before landed about
      // twice as far in, so the next compass or GPS update pulled the camera back out after the move.
      if (selectedNavigationHeadingUpActive()) {
        animateToHeadingUpNavigationViewport(HEADING_UP_NAV_ANIMATION_MS, { assumeInspectorOpen: true, deliberate: true });
      } else {
        ensureUserAndSelectionVisible({ animate: true, force: true, assumeInspectorOpen: true, deliberate: true });
      }
    } else if (item.point) {
      // A deep-linked selection can arrive before a location fix exists. The inspector has already
      // been opened above, so the first fit must use the map area that remains visible beside/above
      // that panel; fitting against the full canvas leaves the destination underneath it until a
      // later resize or camera correction happens.
      fitToPoints([item.point], false, { animate: true, focusVisibleArea: true, assumeInspectorOpen: true, deliberate: true });
    }
  };
  // On a raised town of the 3D Places map its camera goes first (js/places-map.js).
  if (openOnRaisedTown(panel, camera)) return;
  panel(item);
  // Deep-linked selections behave like a map-tap selection: the inspector opens expanded
  // immediately on both mobile and desktop (spec.md "Inspector modes"). Force it open (not
  // just skip minimizing) so arriving at a new linked location while the inspector was
  // already minimized doesn't stay collapsed.
  springInspectorBack({ reframe: false });
  startCompassNavigation();
  camera(item);
  // Hold the selection's map state until this camera move lands, as zoomToSelection does. Without it
  // the renderer hid the Nearby pins and ring for the whole move, so a #tree= link blanked the map.
  holdSelectionMapUntilCameraSettles();
  requestDraw();
}

// What the reader has just picked, where it stands on the raised town of the 3D Places map: that map's camera starts for it at once, and
// the panel and the 2D map underneath follow a frame later, with the way it came (`panel` slides in by that). False anywhere else.
function openOnRaisedTown(panel, camera) {
  if (typeof placesMapGoes !== "function") return false;
  const direction = routeNavDirection;
  const applying = routeApplyDepth;
  const asRouted = (run) => (item) => {
    const outer = [routeNavDirection, routeApplyDepth];
    [routeNavDirection, routeApplyDepth] = [direction, applying];
    try { run(item); } finally { [routeNavDirection, routeApplyDepth] = outer; }
  };
  if (!placesMapGoes(asRouted(panel), asRouted((item) => { camera(item); requestDraw(); }), () => refreshSelectedDetailForNearbyData())) return false;
  // In the tap itself: a phone may have to ask for its compass.
  startCompassNavigation();
  return true;
}

// --- Router ---------------------------------------------------------------------------
//
// Every screen the app can be on has a URL, and the URL is what puts it there. A screen
// change pushes a history entry, so the browser's back button, the phone's back gesture and
// the inspector's own back arrow all retrace the same trail -- Nearby -> Filters -> a tree
// comes back out a step at a time. Until this existed the app wrote the hash with
// replaceState only, so back left the site from wherever the user had got to, Settings and
// Report had no URL at all, and selecting anything that was not a tree or a place (a cow, a
// street, a trail) quietly rewrote the address bar to the Nearby screen's URL.
//
// One canonical string -- the hash payload, without the "#" -- names a screen:
//
//   ""                 Nearby (the app's home screen)
//   "filters"          Filters      "settings"  Settings      "report"  Feedback/Report
//   "tree=<key>"       a selected tree; likewise place, cow, path, water, road, railway
//
// currentScreenRoute() writes it from state, applyRoute() reads it back into state, and the
// two must agree: urlMatchesCurrentScreen() is what decides that an arriving URL is already
// on screen and needs no work.
//
// This file loads before app.js, so everything the router reads is in place by the time boot()
// runs: boot()'s first statement is initRouter().

// Each of the four screens above now has a real path of its own (netlify.toml, server.js --
// all rewrite these to app.html, same as /app used to). Nearby (no screen name, "" in the
// route vocabulary below) is the one with no entry here: it is NEARBY_PATH, the app's new
// place-agnostic entry point, replacing /app (now a bare redirect to it). Filter and Search
// nest under /nearby/ -- both only ever change what Nearby itself is showing (a filtered set,
// a typed query), never a destination of their own -- while Settings and Report stay top-level,
// general app screens with nothing to do with the Nearby view underneath them.
// How deep inside the app's own history the current entry sits, carried in history.state.
// 0 means "this is where the user arrived", so there is nothing behind it to go back to and
// the in-app back arrow must return to Nearby itself rather than leaving the site.
// Carries the Nearby browse anchor (state.nearbyAnchor) on every history entry, so moving
// between clusters -- which has no URL of its own, unlike a selection -- still retraces on the
// browser back button and the inspector's own back arrow. Every entry snapshots the anchor in
// effect *when that entry was created*, so landing back on it (in either direction) restores
// exactly that anchor. Absent (older entries, or the initial boot entry before this existed)
// reads as "no anchor" via nearbyAnchorSnapshot's own null default.
//
// While a map group is expanded (state.clusterExpanded) the snapshot also carries
// `cluster`, enough to rebuild that group from loaded data: the member keys per category (the
// same SELECTION_ROUTES keys a #place=/#tree= link uses), the radius in effect and the real
// radius it borrowed from. History never holds live item references.
function nearbyAnchorSnapshot() {
  const anchor = state.nearbyAnchor;
  if (!anchor) return null;
  const snapshot = { latitude: anchor.latitude, longitude: anchor.longitude };
  const cluster = clusterHistorySnapshot(state.clusterExpanded);
  if (cluster) snapshot.cluster = cluster;
  return snapshot;
}

// A group with more members than this is stored as the plain anchor, so one history entry never
// carries an unbounded key list (browsers cap entry size; see writeHistoryEntry).
const CLUSTER_HISTORY_MAX_MEMBERS = 200;

function clusterHistorySnapshot(group) {
  if (!group) return null;
  const keys = {};
  let members = 0;
  for (const [itemType, items] of Object.entries(clusterItemsByType(group))) {
    const route = SELECTION_ROUTES.find((entry) => entry.type === itemType);
    if (!route) return null;
    const list = [];
    for (const item of items) {
      members += 1;
      if (members > CLUSTER_HISTORY_MAX_MEMBERS) return null;
      const key = route.toKey(item);
      if (!key) return null;
      list.push(String(key));
    }
    if (list.length) keys[itemType] = list.sort();
  }
  if (!Object.keys(keys).length) return null;
  return {
    keys,
    radius: state.walkingDistanceMinutes,
    preRadius: state.preClusterWalkingDistanceMinutes,
    // For the way back (updateNearbyAnchorBar, js/nav.js).
    ...(state.clusterTown && { town: state.clusterTown.slug }),
    ...(state.clusterInner && { inner: true }),
  };
}

// The inverse of clusterHistorySnapshot: the live group object for a snapshot, or null when any
// member no longer exists in the loaded data (the caller then falls back to the plain anchor).
function clusterFromHistorySnapshot(snapshot) {
  if (!snapshot || !snapshot.keys || clampedWalkingRadius(snapshot.radius) === null) return null;
  const itemsByType = {};
  const items = [];
  for (const [itemType, keys] of Object.entries(snapshot.keys)) {
    const route = SELECTION_ROUTES.find((entry) => entry.type === itemType);
    if (!route || !Array.isArray(keys)) return null;
    for (const key of keys) {
      const item = route.find(key);
      if (!item) return null;
      (itemsByType[itemType] || (itemsByType[itemType] = [])).push(item);
      items.push(item);
    }
  }
  const types = Object.keys(itemsByType);
  if (!types.length) return null;
  return { items, itemsByType, itemType: types.length > 1 ? "_mega" : types[0] };
}

// Does the history entry the browser is on describe the group that is expanded right now? Used
// by urlMatchesCurrentScreen: an entry written (or restored) for this very group needs no
// route re-application, which would otherwise close it.
function historyEntryDescribesExpandedCluster() {
  const entry = history.state;
  const snapshot = entry ? entry[NEARBY_ANCHOR_KEY] : null;
  const live = clusterHistorySnapshot(state.clusterExpanded);
  return Boolean(live) && clusterSnapshotsMatch(snapshot && snapshot.cluster, live);
}

// A stored radius is untrusted (a stale or hand-edited entry): the restore clamps it into the
// range a radius can really take -- down to the tight floor (a find seconds away lowers the ring
// below a minute, and a group's framing radius can be that small), up to the slider's top -- so every comparison and write reads it the same way. Null when not a number.
function clampedWalkingRadius(value) {
  return typeof value === "number" && Number.isFinite(value)
    ? clamp(value, WALKING_RADIUS_TIGHT_MIN_MINUTES, WALKING_RADIUS_MAX_MINUTES)
    : null;
}

// Compared on the clamped radius: a damaged entry that was restored at its clamped radius still
// describes the group on screen, so it is not restored again on every later route pass.
function clusterSnapshotsMatch(a, b) {
  if (!a || !b) return !a && !b;
  return clampedWalkingRadius(a.radius) === b.radius && JSON.stringify(a.keys) === JSON.stringify(b.keys);
}

// A /nearby/<slug> category page IS the app (scripts/generate-find-pages.js templates it off
// this same app.html), so the path itself names the category to land already filtered to --
// slugFor() in that script turns an underscore into a hyphen, this is the reverse. ?show=
// stays as a fallback entry point for any older link still using the query-param form.
// /nearby/<slug> is either one subfilter's own page or a whole top-level group's page
// (collectPages in scripts/generate-find-pages.js generates both) -- this is the reverse of
// either: the filter keys to apply, one for a subfilter slug, every member key for a group
// slug (e.g. /nearby/food resolves to ["pubs", "restaurants", "cafes", "shops"]). "filter" and
// "search" never match a real category (RESERVED_SLUGS in that script keeps it that way), so
// this falls through to [] for /nearby/filter and /nearby/search exactly as it should --
// those two are screens in their own right, not categories.
function filterKeysFromFindPath(pathname) {
  // /places/<town>/<category>/ is the same kind of landing, scoped to one town (townCategoryContext, js/app.js).
  const townRoute = townCategoryRoute(pathname);
  if (townRoute) return townCategoryFilterKeys(townRoute.def, FILTER_GROUPS).filter((k) => ALL_OVERVIEW_FILTER_KEYS.has(k));
  const match = /^\/nearby\/([a-z0-9-]+)\/?$/.exec(String(pathname || ""));
  if (!match) return [];
  const key = match[1].replace(/-/g, "_");
  if (ALL_OVERVIEW_FILTER_KEYS.has(key)) return [key];
  const group = FILTER_GROUPS_BY_KEY.get(key);
  if (!group) return [];
  return group.subfilters.map((s) => s.key).filter((k) => ALL_OVERVIEW_FILTER_KEYS.has(k));
}

// The /nearby/<slug>/ page whose own category is exactly this filter set: one subfilter's page, or a whole
// group's (every subfilter the group has). "" for any other set (several groups, part of a group, everything).
// The reverse of filterKeysFromFindPath; the rail uses it to keep the address bar naming the set it shows.
function nearbyLandingPathForFilters(keys) {
  const wanted = Array.from(new Set(keys || []));
  if (!wanted.length) return "";
  const slugFor = (key) => `${NEARBY_PATH}/${String(key).replace(/_/g, "-")}/`;
  if (wanted.length === 1 && FILTER_SUBFILTERS_BY_KEY.has(wanted[0])) return slugFor(wanted[0]);
  const group = FILTER_GROUPS.find((candidate) => {
    const members = candidate.subfilters.map((subfilter) => subfilter.key);
    return members.length === wanted.length && members.every((key) => wanted.includes(key));
  });
  return group ? slugFor(group.key) : "";
}

// A rail pick on a category landing is that page's own lens: it stays a view (not saved) and the address bar
// follows it -- the page for the set when one exists, otherwise /nearby?show= (written by
// searchStringForPath as the filters change). One history entry per pick, so Back steps through the sets.
function pushRailLensUrl(nextKeys) {
  if (routeApplyDepth > 0 || routerBooting) return;
  const target = nearbyLandingPathForFilters(nextKeys) || NEARBY_PATH;
  const url = `${target}${window.location.hash}`;
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === url) return;
  writeHistoryEntry("pushState", history.state, url);
}

// ?show=pubs,cafes -- /filter's own live query string (searchStringForPath) writes exactly
// this comma-joined form, and this is its reverse: every key /filter or a shared link named,
// filtered to ones ALL_OVERVIEW_FILTER_KEYS actually recognises so a typo or a stale key drops
// silently rather than breaking the parse.
function filterKeysFromQuery(search) {
  const raw = new URLSearchParams(search).get("show");
  if (!raw) return [];
  return raw.split(",").map((key) => key.trim()).filter((key) => ALL_OVERVIEW_FILTER_KEYS.has(key));
}

// ?filters=false -- "All nearby" links (the Nearby category-navigation chip, and the walk-radius card
// in a place's inspector). Means "ignore my saved filters and show every category", so it is read
// here as its own override rather than a ?show= list: applyShowFilterFromQuery applies every key
// ephemerally (persist:false), and the reader's own filters come back on the next plain visit.
function showsEverythingFromQuery(search) {
  return new URLSearchParams(search).get("filters") === "false";
}

// True on a /nearby/<slug>/ category page (a subfilter's own, or a whole group's) -- the landing
// whose Nearby list generate-find-pages.js server-renders, and so the one that keeps it on screen
// until the reader's own location resolves (_serverRenderedNearbyList, js/inspector.js).
function isNearbyCategoryLandingPath() {
  return filterKeysFromFindPath(window.location.pathname).length > 0;
}

// History entries can name the reader's temporary Nearby lens in the path or in the
// query. Keep this separate from the server-rendered category landing-page predicate.
function nearbyAddressNamesLens() {
  const { pathname, search } = window.location;
  return filterKeysFromFindPath(pathname).length > 0
    || (pathname === NEARBY_PATH && (filterKeysFromQuery(search).length > 0 || showsEverythingFromQuery(search)));
}

// True when this load's own URL already names a landing-page pre-filter -- a /nearby/<slug>
// page's own path, a first-touch ?show= link, or a /find/<slug>/ business page's own path --
// read straight off the URL rather than off state.overviewFilters/overviewFiltersEphemeral
// (what activeFiltersShowFullListWithoutLocation() checks): boot() needs this answer before
// applyShowFilterFromQuery() has run, at the point where it decides whether this is a first visit
// at all. A reader arriving this way already has their own category -- or, for /find/, their
// own exact business -- picked for them; first-visit handling doesn't fit that arrival and is saved for a
// first visit to the plain Nearby screen.
// "events" is the one /find/ path that isn't a business of its own (same carve-out
// routeValueFromLocation's own placePageFromPath makes) and falls through to the ordinary first-run check.
function isLandingPageArrival() {
  const placePage = placePageFromPath(window.location.pathname);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const hasSelectionHash = SELECTION_ROUTES.some((route) => hashParams.has(route.param));
  return filterKeysFromFindPath(window.location.pathname).length > 0
    || filterKeysFromQuery(window.location.search).length > 0
    || hasSelectionHash
    || placePage != null
    // The Walks pages list walks, not what is near the reader: boot never holds them for a location answer (location only re-sorts later).
    || window.location.pathname === WALKS_PAGE_PATH
    || walkIdFromPath(window.location.pathname) != null;
}

// Boot never blocks the page: every launch (browser tab, installed PWA, native wrapper, and every
// /nearby/<slug> and /find/<slug> landing page) shows only the thin top progress bar from
// css/loading.css while data loads behind the interactive map and static content.
// The category filters a town tab opens with. The Walks and Nearby tabs share one filter set: categories picked on
// Walks carry over to Nearby (where they list), and Walks keeps the categories on the map. A walks-only set (or
// Everything) opens each tab as it always has: Walks lists walks alone, Nearby lists every place.
function townTabFilterSet(tab, current) {
  const points = (Array.isArray(current) ? current : []).filter((key) => !WALK_FILTER_KEYS.has(key));
  const everything = points.length === 0 || points.length >= everythingFilterKeys().length;
  if (tab === "walks") return everything ? [WALKS_FILTER_KEY] : [WALKS_FILTER_KEY, ...points];
  return everything ? everythingFilterKeys() : points;
}

// The chip that a town's tile turns on in the tab it opens (openTownChip, js/nav.js): the tab's list is drawn once, with that chip.
let townChipToOpen = null;

function applyShowFilterFromQuery({ render = true } = {}) {
  // /places/<slug>/walks/ names the town sheet's town. A town that is new to this entry is an arrival: its default view (the
  // Walks chip) is applied once the towns are known (settleTownArrival), unless the link names its own ?show=. Re-applying
  // the town already in force (a retraced entry on the same town) changes nothing. Plain Nearby and its map-setup screen
  // name no town, so arriving at one clears it; every other path (a place, Search, Settings) leaves the town in force
  // (the frame follows the screen: townSheetFrameTown, js/app.js).
  const pathname = window.location.pathname;
  const walksRoute = townWalksRoute(pathname);
  // /walks: every walk. Without the beta (once the feature answer is known) it is plain Nearby, and the address says so.
  state.walksPage = pathname === WALKS_PAGE_PATH && (walksEnabled() || !communityFeaturesKnown());
  if (pathname === WALKS_PAGE_PATH && !state.walksPage) {
    // The query is dropped: while the walks chip was the only filter, its removal had the address write "?filters=false", which is not
    // something the reader asked for (the reader's own filters come back below).
    try { window.history.replaceState(window.history.state, "", `${NEARBY_PATH}${window.location.hash}`); } catch {}
  }
  if (state.walksPage) {
    state.townSlug = null;
    state.townTab = "about";
    state.townArrivalPending = false;
    setOverviewFilters([WALKS_FILTER_KEY], { persist: false, render: false });
    if (render) selectOverview();
    return;
  }
  // Without the walks beta /places/<town>/walks/ is the town page: the address says so too (replaced, so Back is unchanged).
  if (walksRoute && walksRoute.tab === "about" && /\/walks\/?$/.test(pathname) && typeof townPagePathFor === "function") {
    try { window.history.replaceState(window.history.state, "", `${townPagePathFor(walksRoute.townSlug)}${window.location.search}${window.location.hash}`); } catch {}
  }
  if (walksRoute) {
    const tabChanged = walksRoute.tab !== state.townTab;
    state.townTab = walksRoute.tab;
    if (walksRoute.townSlug !== state.townSlug) {
      state.townSlug = walksRoute.townSlug;
      state.townCameraMovedFor = null;
      state.townArrivalPending = filterKeysFromQuery(window.location.search).length === 0 && !showsEverythingFromQuery(window.location.search);
    } else if (tabChanged && !state.townArrivalPending && loadedTowns()) {
      // Another tab of the town already on screen: the tab's own view (Walks lists walks alone, the others every place).
      setOverviewFilters(townTabFilterSet(walksRoute.tab, state.overviewFilters), { persist: false, render: false });
      const chip = townChipToOpen;
      townChipToOpen = null;
      if (chip) setOverviewFilters([chip], { persist: false, render });
      else if (render) selectOverview();
      return;
    }
    if (state.townArrivalPending && loadedTowns()) {
      settleTownArrival();
      if (state.townSlug) {
        if (render) selectOverview();
        return;
      }
    }
  } else if ((pathname === NEARBY_PATH || pathname === ROUTE_PATHS[ROUTE_FILTERS] || pathname.replace(/\/+$/, "") === "/places") && state.townSlug
    // A cow's page opened on a raised town keeps that town, as a place's does (js/places-map.js).
    && !(window.location.hash.startsWith("#cow=") && typeof placesMapOnTown === "function" && placesMapOnTown())) {
    state.townSlug = null;
    state.townTab = "about";
    state.townArrivalPending = false;
  } else if (townCategoryRoute(pathname)) {
    // A category page is the Nearby tab with one category chosen: no tab of its own is open, so a tab link always moves.
    state.townTab = null;
  }
  if (showsEverythingFromQuery(window.location.search)) {
    setOverviewFilters(everythingFilterKeys(), { persist: false, render, pinTransition: false });
    return;
  }
  const fromPath = filterKeysFromFindPath(window.location.pathname);
  if (fromPath.length) {
    setOverviewFilters(fromPath, { persist: false, render, pinTransition: false });
    return;
  }
  // /nearby/filter's own ?show= (searchStringForPath) is a live mirror of whatever is already
  // active, not an external pre-filter -- real only when it is how the reader first arrived
  // (routeApplyDepth is still 0: boot(), or a shared /nearby/filter?show= link read fresh).
  // Retracing a history entry on /nearby/filter itself (back/forward, routeApplyDepth > 0 inside
  // applyRouteFromUrl) reads the exact value this same reader's own earlier action wrote, so
  // reapplying it would wrongly flag already-active filters -- the ordinary 1-3 filter default
  // state included -- as a page's own ephemeral lens, handing them the no-location full-list/fit
  // treatment meant only for an actual single-category or group-page arrival (for the default
  // filters, that means trying to list and fit every tree in the forest). Nothing has changed on
  // this path, so there is nothing to (re)apply.
  if (window.location.pathname === ROUTE_PATHS[ROUTE_FILTERS] && routeApplyDepth > 0) return;
  const fromQuery = filterKeysFromQuery(window.location.search);
  if (fromQuery.length) {
    setOverviewFilters(fromQuery, { persist: false, render, pinTransition: false });
    return;
  }
  // Landing on the bare Nearby path with nothing selected (no hash -- a tree/cow/landmark
  // selection without its own /find/ page also lands on NEARBY_PATH, but always carries one,
  // see urlPartsForRouteValue) while still showing a /nearby/<slug> page's own ephemeral category
  // is the reader explicitly leaving that lens -- the "All nearby" category-navigation chip, or any
  // other link/back-nav straight to the plain Nearby screen -- so put their own filters back.
  // goToInitialView() (js/nav.js) already does this same restore for the *selection* half of
  // "leaving" (the Nearby nav button, the inspector back arrow), but can't cover this case: the
  // route value is "" both before and after ("nothing selected" either way), so
  // urlMatchesCurrentScreen() reads it as no change and applyRouteFromUrl() returns before
  // applyRoute()/goToInitialView() ever run.
  if (window.location.pathname === NEARBY_PATH && !window.location.hash && state.overviewFiltersEphemeral) {
    setOverviewFilters(loadStoredOverviewFilters(), { persist: false, view: false, render, pinTransition: false });
  }
}

// ?q=<text> -- /search's own live query string (searchStringForPath), reversed: whatever a
// shared link named, set directly rather than through setSearchQuery so a query arriving before
// the Search screen itself has opened (a fresh /search?q=... load, or back/forward onto it)
// needs no element on the page yet -- openSearchScreen's own render picks up state.searchQuery
// the same way it already does for a query restored within the same session (see its comment).
function applySearchQueryFromQuery() {
  const params = new URLSearchParams(window.location.search);
  // ?species=<guide key>: the Search screen showing every tree of one species (the guide card's "Find other ... trees").
  const species = params.get("species");
  if (window.location.pathname === ROUTE_PATHS[ROUTE_SEARCH]) {
    state.searchSpecies = species && typeof treeGuideByKey === "function" && treeGuideByKey(species) ? species : "";
    if (state.searchSpecies) { state.searchQuery = ""; return; }
  }
  const query = params.get("q");
  if (query) state.searchQuery = query;
}

// ?radius=<minutes> -- searchStringForPath's reverse, on any of Nearby's own paths (see its
// comment). Clamped to the slider's own bounds (js/nav.js) rather than trusted outright: a
// shared link is as editable as any URL, and the dynamic per-origin floor corrects a value
// that's merely too tight for the actual nearest match on the next fix, the same way the
// Settings slider already self-correct (see "radius widens itself back
// out as you walk" in spec.md).
function applyRadiusFromQuery() {
  // Number(null) is 0, not NaN -- read the raw param first so a missing ?radius= is left alone
  // instead of silently clamping every other navigation's radius down to the 1-minute floor.
  const param = new URLSearchParams(window.location.search).get("radius");
  if (param == null) {
    // A /nearby/<slug> landing page gets the wider default unless the link itself already named
    // a radius above -- the same "arrival sets the lens" treatment applyShowFilterFromQuery
    // already gives that page's filters, so it applies every time this path is landed on, boot
    // or popstate alike, consistently with how the filters themselves are re-applied there too.
    if (filterKeysFromFindPath(window.location.pathname).length) {
      state.walkingDistanceMinutes = LANDING_PAGE_WALKING_DISTANCE_MINUTES;
    }
    return;
  }
  const raw = Number(param);
  if (!Number.isFinite(raw)) return;
  const radius = clamp(raw, WALKING_RADIUS_MIN_MINUTES, WALKING_RADIUS_MAX_MINUTES);
  // While a group is expanded the live radius is the one it borrowed; the URL carries the real
  // one (searchStringForPath), so that is what it updates.
  if (state.clusterExpanded && state.preClusterWalkingDistanceMinutes != null) {
    state.preClusterWalkingDistanceMinutes = radius;
    return;
  }
  state.walkingDistanceMinutes = radius;
}
