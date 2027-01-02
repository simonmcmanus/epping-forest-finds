// Map search: finding places, trees, cows and routes by name, and drawing the search results. Moved here from
// app.js unchanged. Loaded before app.js, which boots the app.

// --- Map search -----------------------------------------------------------------------
//
// One search box over everything the map draws: trees (by species or tag), places (shops,
// pubs, cafés, stations, car parks, plaques...), roads, waymarked trails, water features,
// railway lines and the live cows. Results are rendered with the Nearby view's own
// .nearest-item markup and open the same detail screens a map tap does, so finding a place
// by name and finding it by walking past it end up in exactly the same place.

const SEARCH_RESULT_LIMIT = 30;
// Every listed match has a map representation. Normal map clustering keeps broad searches readable.
const SEARCH_HIGHLIGHT_LIMIT = SEARCH_RESULT_LIMIT;
const SEARCH_MIN_QUERY_LENGTH = 2;
// Pause after the last results recompute before the camera fits the highlighted matches.
const SEARCH_CAMERA_FIT_DEBOUNCE_MS = 200;
const SEARCH_CAMERA_FIT_MS = 420;
const SEARCH_CAMERA_RETURN_MS = 420;
let searchCameraFitTimer = null;
let searchCameraMoved = false;
let searchCameraFitKey = ""; // the current set of geographic matches
let searchCameraAppliedKey = ""; // the set the camera has been asked to frame
let searchQueryRetarget = false;
let searchOrigin3dView = null;

// Only small, plain camera values belong in history. Never store engine objects or feature data.
function searchMapViewSnapshot() {
  const viewport = state.viewport;
  const raised = typeof placesMap3d === "object" ? placesMap3d : null;
  return {
    viewport: { scale: viewport.scale, tx: viewport.tx, ty: viewport.ty },
    width: state.canvasLogicalWidth, height: state.canvasLogicalHeight,
    fitScale: state.fitScale,
    moved: Boolean(state.freePan || (state.searchScreenOpen && searchCameraMoved)),
    townMoved: state.townCameraMovedFor, surveyMoved: state.surveyCameraMovedFor,
    forestMoved: Boolean(state.townsCameraMoved),
    mode: raised?.mode || "hidden",
    camera: raised?.map?.snapshotCamera?.() || null,
    url: window.location.pathname + window.location.search + window.location.hash,
  };
}

function rememberSearchOriginView() {
  if (routerBooting || state.searchScreenOpen || !history.state) return;
  searchOrigin3dView = null;
  writeHistoryEntry("replaceState", { ...history.state, ffSearchOriginView: searchMapViewSnapshot() });
}

function rememberSearchResultsView() {
  if (routerBooting || !history.state || !state.searchScreenOpen || window.location.pathname !== ROUTE_PATHS[ROUTE_SEARCH]) return;
  writeHistoryEntry("replaceState", { ...history.state, ffSearchResultsView: searchMapViewSnapshot() });
}

function restoreSearchFlatViewport(saved) {
  const v = saved?.viewport;
  if (!v || ![v.scale, v.tx, v.ty].every(Number.isFinite) || v.scale <= 0 ||
      saved.width !== state.canvasLogicalWidth || saved.height !== state.canvasLogicalHeight) return false;
  if (Number.isFinite(saved.fitScale) && saved.fitScale > 0) state.fitScale = saved.fitScale;
  // Back retraces the exact saved camera, but never teleports from a selected place's
  // close zoom. A tap or gesture that cancels this ordinary tween also cancels its
  // completion; it must not resume a previous route's manual-pan state afterwards.
  const url = window.location.pathname + window.location.search + window.location.hash;
  const complete = () => {
    if (url !== window.location.pathname + window.location.search + window.location.hash) return;
    if (saved.moved && freePanEligible()) beginFreePan();
    requestDraw();
  };
  stopViewportAnimation();
  if (!routerBooting && state.dataLoaded && !prefersReducedMotion()) {
    moveCamera(v, SEARCH_CAMERA_RETURN_MS, complete, { deliberate: true, fixedDuration: true });
  } else {
    Object.assign(state.viewport, v);
    complete();
  }
  return true;
}

function restoreSearchOriginView(saved) {
  if (saved.url !== window.location.pathname + window.location.search + window.location.hash) return;
  restoreSearchFlatViewport(saved);
  state.townCameraMovedFor = saved.townMoved;
  state.surveyCameraMovedFor = saved.surveyMoved;
  state.townsCameraMoved = saved.forestMoved;
  searchOrigin3dView = saved.camera && /^forest$|^town:|^place:/.test(saved.mode) ? saved : null;
  if (searchOrigin3dView) placesMapSchedule();
}

// Called only once the returning renderer is ready. A later navigation cancels the pending restoration.
function restoreSearchOrigin3dCamera() {
  const saved = searchOrigin3dView;
  if (!saved) return;
  if (saved.url !== window.location.pathname + window.location.search + window.location.hash || state.searchScreenOpen) {
    searchOrigin3dView = null;
    return;
  }
  const s = placesMap3d;
  if (s.mode !== saved.mode || !s.map || s.map.lens?.moving) return;
  if (!s.map.restoreCamera) { searchOrigin3dView = null; return; }
  if (s.map.restoreCamera(saved.camera)) searchOrigin3dView = null;
}

// Start an empty Search from the geography the 3D camera was actually looking at,
// not the stale flat canvas last used underneath it. A query then frames its own matches.
function showSearchOriginOnFlat(camera) {
  if (!camera?.centre || !Number.isFinite(camera.groundScale)) return;
  const [lon, lat] = camera.centre;
  if (![lon, lat].every(Number.isFinite) || camera.groundScale <= 0) return;
  const centre = projectLonLat(lon, lat);
  const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  const scale = camera.groundScale * pixelRatio();
  stopViewportAnimation();
  Object.assign(state.viewport, {
    scale, tx: rect.x + rect.width / 2 - centre.x * scale,
    ty: rect.y + rect.height / 2 - centre.y * scale,
  });
}

// Search owns its map for the whole visit. An empty or one-letter prompt draws
// no result pins; briefly showing hundreds of unrelated Nearby pins while a new
// query is typed makes the map look like it has switched to another screen.
function searchUsesOwnPins() {
  return state.searchScreenOpen;
}

function searchMapTakenByReader() {
  searchCameraMoved = true;
  clearTimeout(searchCameraFitTimer);
  searchCameraFitTimer = null;
}


// Match quality, best first. Distance breaks ties, so "Forest Road" two streets away beats
// "Forest Road" on the far side of the forest, but never beats an exact-name match.
const SEARCH_RANK_EXACT = 0;
const SEARCH_RANK_PREFIX = 1;
const SEARCH_RANK_WORD = 2;
const SEARCH_RANK_SUBSTRING = 3;
const SEARCH_RANK_TOKENS = 4;

// Punctuation, accents and case are all noise in a name a user is half-remembering: "St
// Mary's" has to be findable as "st marys", "Cafe" has to find "Café", and a tree tag has
// to answer to "EF 1234" or "ef-1234". Apostrophes are dropped rather than turned into a
// space, so "marys" stays one word; everything else becomes a word break.
const NORMALIZE_SEARCH_CACHE = new Map();
const NORMALIZE_SEARCH_CACHE_MAX = 20000;

function normalizeSearchText(value) {
  if (value === null || value === undefined) return "";
  const isString = typeof value === "string";
  if (isString) {
    const hit = NORMALIZE_SEARCH_CACHE.get(value);
    if (hit !== undefined) return hit;
  }
  const result = String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (isString) {
    if (NORMALIZE_SEARCH_CACHE.size >= NORMALIZE_SEARCH_CACHE_MAX) NORMALIZE_SEARCH_CACHE.clear();
    NORMALIZE_SEARCH_CACHE.set(value, result);
  }
  return result;
}

function searchQueryTokens(needle) {
  return needle ? needle.split(" ").filter(Boolean) : [];
}

// How well one normalized field answers the whole query, or null for "it doesn't".
function searchFieldRank(field, needle) {
  if (!field || !needle) return null;
  if (field === needle) return SEARCH_RANK_EXACT;
  if (field.startsWith(needle)) return SEARCH_RANK_PREFIX;
  if (field.includes(` ${needle}`)) return SEARCH_RANK_WORD;
  if (field.includes(needle)) return SEARCH_RANK_SUBSTRING;
  return null;
}

// Fields are ranked individually rather than as one blob so a tree's tag can match exactly
// ("1234" is the whole of that field) without its species name diluting it. A multi-word
// query that no single field answers falls back to "every word appears somewhere", which is
// what makes "oak 1234" find tree 1234 and "epping station" find the station.
let _treeQuery = { raw: null, needle: "", tokens: [] };
function searchEntryRank(entry, needle, tokens) {
  // A tree answers to its tag as printed on it, leading zeros and all.
  if (entry.type === "tree") {
    // Once per query, not once per tree: there are tens of thousands of trees in a full scan.
    if (needle !== _treeQuery.raw) {
      _treeQuery = { raw: needle, needle: stripLeadingZeros(needle), tokens: tokens.map(stripLeadingZeros) };
    }
    needle = _treeQuery.needle;
    tokens = _treeQuery.tokens;
  }
  let best = null;
  for (const field of entry.fields) {
    const rank = searchFieldRank(field, needle);
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  if (best !== null) return best;
  if (tokens.length < 2) return null;
  for (const token of tokens) {
    if (!entry.blob.includes(token)) return null;
  }
  return SEARCH_RANK_TOKENS;
}

// The searchable index is built once and kept, because normalising ~40k names on every
// keystroke is not something a phone should be asked to do. Anything with no name to match
// is left out entirely, which drops most of the 27k road ways and keeps the index to the
// named features a person could actually be looking for. Cows are deliberately absent: their
// positions refresh on a timer, so they are scanned live in searchMapFeatures instead.
let _searchIndex = null;
// One segment per source array, in the order the index lists them: { array, length, entries }. A segment is kept
// while its array is the same one and has not shrunk, grown arrays index only their new tail, and a replaced array
// rebuilds that segment alone. A dataset landing therefore never re-indexes the ones that did not change (Search open
// while the map loads used to rebuild every source, ~7,000 landmarks each with their ~35 filter labels, per arrival).
let _searchIndexSegments = null;
// The entries that the last single-word query matched, so the next query that extends it scans only those (searchMapFeatures).
let _searchNarrow = null;

// The index follows a source array being replaced or having grown -- which is what a chunked load, a data refresh and a
// test fixture all look like. Both the array identity and its length are compared, so neither swapping an array for a
// different one of the same size nor pushing into the one already indexed can leave a stale index behind. Arrays only
// ever grow at their end (a load pushes, a refresh replaces), so a grown one needs just its new items indexed.
function searchIndexSources() {
  return [
    state.trees,
    state.landmarks,
    state.paths,
    state.roads,
    state.waterFeatures,
    state.environmentFeatures,
  ];
}

function searchIndexEntry(type, item, rawFields) {
  const fields = [];
  for (const raw of rawFields) {
    const field = normalizeSearchText(raw);
    if (field && !fields.includes(field)) fields.push(field);
  }
  if (!fields.length) return null;
  return { type, item, fields, blob: fields.join(" ") };
}

// Search is also a way to browse the map, so index the human-readable taxonomy as well as
// names. The source values cover OSM's precise classifications (such as `amenity=cafe`),
// while the filter metadata supplies the broader category and its subcategory labels.
// Deliberately exclude contact details and URLs: neither helps someone find a place on the map.
function searchLandmarkFields(place) {
  const fields = [
    place.name,
    place.transportStopName,
    place.category,
    place.categoryLabel,
    ...(place.categoryTags || []),
    place.amenity,
    place.shop,
    place.tourism,
    place.historic,
    place.railway,
    place.highway,
    place.barrier,
    place.entrance,
    place.heritage,
    place.address,
    place.folkloreCategory,
    place.folkloreCategory === "history" ? "folklore" : null,
    ...(place.folkloreTopics || []),
    place.type,
    place.area,
    place.description,
  ];

  for (const filterKey of PLACE_FILTER_KEYS) {
    if (!matchesPlaceFilter(place, filterKey)) continue;
    const meta = filterMeta(filterKey);
    if (meta) fields.push(meta.label, meta.title, meta.groupLabel);
  }
  return fields;
}

// The index entries for items [from, array.length) of one source, in the order the source lists them. The sources are
// the ones searchIndexSources() returns, by position.
function searchSourceEntries(sourceIndex, array, from) {
  const entries = [];
  const push = (type, item, rawFields) => {
    const entry = searchIndexEntry(type, item, rawFields);
    if (entry) entries.push(entry);
  };
  for (let i = from; i < array.length; i += 1) {
    const item = array[i];
    switch (sourceIndex) {
      case 0:
        push("tree", item, ["tree", "trees", item.commonName, item.latinName, item.tagNumber, item.nationalDatabaseTagNumber, item.recordNumber]);
        break;
      case 1:
        push("landmark", item, searchLandmarkFields(item));
        break;
      case 2:
        push("path", item, [item.name, item.ref, item.pathType, item.highway, item.foot, item.horse, item.access]);
        break;
      case 3:
        push("road", item, [item.name, item.ref, item.roadType, item.highway, item.service]);
        break;
      case 4:
        push("water", item, [item.name, item.featureType, item.waterway]);
        break;
      default: {
        const props = item && item.properties;
        if (!props || props.featureType !== "railway") break;
        push("railway", item, [props.name, props.ref, props.railway, props.service]);
      }
    }
  }
  return entries;
}

function ensureSearchIndex() {
  const sources = searchIndexSources();
  const previous = _searchIndexSegments;
  let changed = !_searchIndex || !previous;
  const segments = sources.map((array, index) => {
    const kept = previous && previous[index];
    if (kept && kept.array === array && kept.length === array.length) return kept;
    changed = true;
    if (kept && kept.array === array && kept.length < array.length) {
      return { array, length: array.length, entries: kept.entries.concat(searchSourceEntries(index, array, kept.length)) };
    }
    return { array, length: array.length, entries: searchSourceEntries(index, array, 0) };
  });
  if (!changed) return _searchIndex;
  _searchIndexSegments = segments;
  _searchIndex = [].concat(...segments.map((segment) => segment.entries));
  return _searchIndex;
}

// Roads carry segments but no single coordinate (js/normalize.js): they are drawn as lines
// and were only ever selected by tapping one. Search has to sort them by distance and frame
// them on the map, so the same halfway-along-the-longest-segment anchor paths already use is
// derived here, once per road, the first time that road turns up in a result.
function ensureRoadAnchor(road) {
  if (!road || road.point) return road && road.point ? road.point : null;
  if (!Array.isArray(road.segments)) return null;
  const anchor = pathLabelAnchor(road);
  if (!anchor) return null;
  const lonLat = unprojectPoint(anchor);
  road.point = anchor;
  road.latitude = lonLat.latitude;
  road.longitude = lonLat.longitude;
  return anchor;
}

const searchDerivedAnchors = new WeakMap();
function searchLineAnchor(segments) {
  // The label helper deliberately rejects tiny lines, but a search result still has a
  // real geographic position. If no label-sized line exists, use an actual vertex.
  return pathLabelAnchor({ segments }) || segments.flat().find(point => Number.isFinite(point?.x) && Number.isFinite(point?.y)) || null;
}

function searchResultPoint(type, item) {
  if (!item) return null;
  const anchor = type === "town" ? item.centre : type === "walk" ? item.start : null;
  if (anchor && Number.isFinite(anchor.lat) && Number.isFinite(anchor.lon)) return projectLonLat(anchor.lon, anchor.lat);
  if (type === "road") ensureRoadAnchor(item);
  if (item.point) return item.point;
  if (Number.isFinite(item.latitude) && Number.isFinite(item.longitude)) {
    return projectLonLat(item.longitude, item.latitude);
  }
  const props = item.properties;
  if (props && Number.isFinite(props.latitude) && Number.isFinite(props.longitude)) {
    return projectLonLat(props.longitude, props.latitude);
  }
  if ((type === "road" || type === "path") && Array.isArray(item.segments)) {
    if (!searchDerivedAnchors.has(item)) searchDerivedAnchors.set(item, searchLineAnchor(item.segments));
    return searchDerivedAnchors.get(item);
  }
  if (type === "railway" && item.geometry) {
    if (!searchDerivedAnchors.has(item)) {
      const geometry = projectedEnvironmentGeometry(item.geometry);
      const segments = geometry.segments.map(flat => {
        const points = [];
        for (let i = 0; i < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
        return points;
      });
      searchDerivedAnchors.set(item, geometry.point || searchLineAnchor(segments));
    }
    return searchDerivedAnchors.get(item);
  }
  return null;
}

// Use the original dataset position for ranking; derived display anchors do not change
// the established search ordering.
function searchDataLatLon(type, item) {
  if (type === "road") ensureRoadAnchor(item);
  if (item && Number.isFinite(item.latitude) && Number.isFinite(item.longitude)) {
    return { latitude: item.latitude, longitude: item.longitude };
  }
  const props = item && item.properties;
  if (props && Number.isFinite(props.latitude) && Number.isFinite(props.longitude)) {
    return { latitude: props.latitude, longitude: props.longitude };
  }
  return null;
}

function searchResultLatLon(type, item) {
  const position = searchDataLatLon(type, item);
  if (position) return position;
  const point = searchResultPoint(type, item);
  return point ? unprojectPoint(point) : null;
}

// A physical number can be shared by different register records. A numeric query (including a
// printed leading zero or #) is also an exact tag intent, even if it has only one digit.
function searchPhysicalTagKey(value) {
  // Reject everything except a positive numeric tag, then drop its printed leading zeros.
  // This renderer is also used in the sandboxed design-system stage without normalize.js.
  return /^0*([1-9][0-9]*)$/.exec(normalizeSearchText(value))?.[1] || "";
}

function searchTagKeyOf(tree) {
  return searchPhysicalTagKey(tree?.tagNumber);
}

// Never rank a tag by the manually chosen browse point, a town centre or the default High Beach
// dot. While You is gliding, the most recently accepted real fix is the position the phone measured.
function searchTagOrigin() {
  const fix = state.locationGlide && state.rawUserLocation ? state.rawUserLocation : state.userLocation;
  if (!fix || fix.isDefault || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)
      || Math.abs(fix.latitude) > 90 || Math.abs(fix.longitude) > 180) return null;
  return fix;
}

function searchTagDistance(tree, origin = searchTagOrigin()) {
  const position = searchResultLatLon("tree", tree);
  if (!origin || !position) return null;
  return placeDistanceMetres(origin.latitude, origin.longitude, position);
}

function compareTagMatches(a, b) {
  // Null/unknown distance is last; an exact tie has a stable *record* key, never a guessed tree.
  const distance = (match) => Number.isFinite(match.metres) ? match.metres : Infinity;
  return (distance(a) - distance(b) || 0) || a.key.localeCompare(b.key, "en", { numeric: true });
}

function searchQueryIsLongEnough(needle) {
  return needle.length >= SEARCH_MIN_QUERY_LENGTH || Boolean(searchPhysicalTagKey(needle));
}

// Too far to walk there is no distance to rank by: matches of a rank go by name.
function searchResultDistance(type, item) {
  const origin = tooFarToWalk() ? null : nearbyOrigin();
  if (!origin) return null;
  const position = item.waterRings ? item : searchDataLatLon(type, item);
  if (!position) return null;
  return placeDistanceMetres(origin.latitude, origin.longitude, position);
}

function searchResultKey(type, item) {
  switch (type) {
    case "tree": return treeHashKey(item);
    case "landmark": return placeHashKey(item);
    case "cow": return cowKey(item);
    case "path": return pathHashKey(item);
    case "road": return roadHashKey(item);
    case "water": return waterHashKey(item);
    case "railway": return railwayHashKey(item);
    case "town": return item.slug;
    case "walk": return String(item.id);
    default: return "";
  }
}

function searchResultName(type, item) {
  switch (type) {
    case "tree": return treeDisplayName(item);
    case "landmark": return placeTitle(item);
    case "cow": return cowName(item);
    case "path": return displayValue(item.name || item.ref || "Waymarked trail");
    case "road": return displayValue(item.name || item.ref || "Unnamed road");
    case "water": return displayValue(item.name);
    case "railway": return displayValue((item.properties && (item.properties.name || item.properties.ref)) || "Railway");
    case "town": return item.name;
    case "walk": return item.title;
    default: return "";
  }
}

function searchResultTypeLabel(type, item) {
  switch (type) {
    case "tree": return "Tree";
    case "landmark":
      if (isEventCategory(item)) return formatEventWhen(item) || "Event";
      return filterMeta(placeLabelFilterKey(item))?.label || item.categoryLabel || "Place";
    case "cow": return "Cow";
    case "path": return filterMeta("waymarked_trails")?.label || "Trail";
    case "road": return roadTypeLabel(item);
    case "water": return item.featureType === "hydrology_area" ? "Pond / lake" : "Stream / waterway";
    case "railway": return "Railway";
    case "town": return "Place";
    case "walk": return "Walk";
    default: return "";
  }
}

function searchResultIconHtml(type, item) {
  switch (type) {
    case "tree": return treeSpeciesIconHtml(item.commonName, item.latinName) || appIconHtml("tree");
    case "landmark": return landmarkEmoji(item);
    case "cow": return appIconHtml("cow");
    case "path": return appIconHtml("waymarked");
    case "road": return roadIconHtml();
    case "water": return appIconHtml("ponds");
    case "railway": return appIconHtml("railway");
    default: return appIconHtml("pin");
  }
}

// Lines share a name across many OSM ways -- "Epping New Road" is dozens of them -- so one
// road is one result, the nearest piece of it. Points are not collapsed that hard: two cafés
// with the same name really are two cafés, and eight bus stops called "Forest Road" really
// are eight stops -- but listing all eight buries the street itself below the fold, so a
// repeated name is allowed a few rows and no more.
const SEARCH_LINE_TYPES = new Set(["road", "path", "water", "railway"]);
const SEARCH_SAME_NAME_LIMIT = 3;

// Breaks a tie that rank and distance leave open -- which is every tie at all when there is
// no location fix. Without it the order fell out of the order the datasets happen to load in.
const SEARCH_TYPE_ORDER = ["landmark", "tree", "road", "path", "water", "railway", "cow"];

function searchTypeOrder(type) {
  const index = SEARCH_TYPE_ORDER.indexOf(type);
  return index === -1 ? SEARCH_TYPE_ORDER.length : index;
}

// How long a search on screen holds the main thread before it gives the page a turn, and how many entries it reads
// between looks at the clock.
const SEARCH_SLICE_MS = 24;
const SEARCH_SLICE_ENTRIES = 2000;

function searchMapFeatures(query) {
  const steps = searchMapFeatureSteps(query);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

// The same search in pieces (renderSearchResults): it pauses every SEARCH_SLICE_ENTRIES entries and before the sort.
function* searchMapFeatureSteps(query) {
  const needle = normalizeSearchText(query);
  if (!searchQueryIsLongEnough(needle)) return [];
  const tokens = searchQueryTokens(needle);
  const tag = searchPhysicalTagKey(needle);
  const exactOnly = tag.length === 1;
  const tagOrigin = tag ? searchTagOrigin() : null;

  const matches = [];
  const consider = (type, item, rank) => {
    if (rank === null) return;
    const key = searchResultKey(type, item);
    if (!key) return;
    const tagMatch = Boolean(tag && type === "tree" && searchTagKeyOf(item) === tag);
    matches.push({ type, item, key, rank, ...(tagMatch ? { tagMatch: true } : {}),
      metres: tagMatch ? searchTagDistance(item, tagOrigin) : searchResultDistance(type, item) });
  };

  // Typing one more letter only narrows the last query, so a single word scans just the entries that matched the one before
  // (every field that holds the longer word holds the shorter one, and a tree's leading zeros are not in play). Otherwise the whole index.
  let read = 0;
  if (exactOnly) {
    // A real one-digit tag (e.g. #9) must work, but starting to type a number must not return
    // every road, record or place with that digit. Scan only the tree register and never narrow
    // a later multi-digit query using these intentionally exact-only hits.
    _searchNarrow = null;
    for (const tree of state.trees || []) {
      if (++read % SEARCH_SLICE_ENTRIES === 0) yield;
      if (searchTagKeyOf(tree) === tag) consider("tree", tree, SEARCH_RANK_EXACT);
    }
  } else {
    const index = ensureSearchIndex();
    const prior = _searchNarrow;
    const narrows = Boolean(prior) && prior.index === index && !needle.includes(" ") && !prior.needle.includes(" ")
      && !needle.startsWith("0") && needle.startsWith(prior.needle);
    const hits = [];
    for (const entry of narrows ? prior.entries : index) {
      read += 1;
      if (read % SEARCH_SLICE_ENTRIES === 0) yield;
      const rank = searchEntryRank(entry, needle, tokens);
      if (rank === null) continue;
      hits.push(entry);
      consider(entry.type, entry.item, rank);
    }
    _searchNarrow = !needle.includes(" ") && !needle.startsWith("0") ? { index, needle, entries: hits } : null;
    for (const cow of state.cows || []) {
      const entry = searchIndexEntry("cow", cow, ["cow", cowName(cow), cow.serialNo]);
      if (entry) consider("cow", cow, searchEntryRank(entry, needle, tokens));
    }
  }

  yield;

  // Exact physical-tag matches come first, before any other exact register number or name,
  // and all copies of that tag are ordered against the real GPS fix (including a far-from-forest fix).
  // General matches retain their usual rank/distance/name ordering.
  const tagged = Boolean(tag && matches.some((match) => match.tagMatch));
  const tagOrder = (a, b) => (Number(Boolean(b.tagMatch)) - Number(Boolean(a.tagMatch)))
    || (a.tagMatch && b.tagMatch ? compareTagMatches(a, b) : 0);

  // Unknown distance (no location fix, or a feature with no coordinate) sorts last within
  // its rank rather than jumping to the front as NaN comparisons would.
  const distance = (entry) => (Number.isFinite(entry.metres) ? entry.metres : Number.POSITIVE_INFINITY);
  // Far from the forest the ties are broken by name. Each name and the collator are made once here, not on every comparison: with
  // thousands of matches for a common word, that comparison was what froze the phone (about 0.3 s a keystroke on a desktop).
  const byName = tooFarToWalk();
  if (byName) {
    const collator = new Intl.Collator("en", { numeric: true });
    for (const match of matches) match.name = searchResultName(match.type, match.item);
    matches.sort((a, b) => (
      (tagged && tagOrder(a, b))
      || (a.rank - b.rank)
      || collator.compare(a.name, b.name)
      || (searchTypeOrder(a.type) - searchTypeOrder(b.type))
    ));
  } else {
    matches.sort((a, b) => (
      (tagged && tagOrder(a, b))
      || (a.rank - b.rank)
      || (distance(a) - distance(b) || 0)
      || (searchTypeOrder(a.type) - searchTypeOrder(b.type))
    ));
  }

  const results = [];
  const seenCounts = new Map();
  const tagRecords = new Set();
  for (const match of matches) {
    // Do not apply the general same-name cap to a real tag: a single number can be on
    // more than one English oak, each with its own record and place on the map.
    if (match.tagMatch) {
      if (!tagRecords.has(match.key)) {
        tagRecords.add(match.key);
        results.push(match);
      }
      continue;
    }
    // Once a physical number is found, the reader is identifying that tag, not asking for
    // unrelated records whose register number happens to match (including untagged trees).
    // If there is no physical match the ordinary search and its limits still apply.
    if (tagged || results.length >= SEARCH_RESULT_LIMIT) break;
    const name = normalizeSearchText(match.name ?? searchResultName(match.type, match.item));
    if (name) {
      const nameKey = `${match.type}|${name}`;
      const shown = seenCounts.get(nameKey) || 0;
      if (shown >= (SEARCH_LINE_TYPES.has(match.type) ? 1 : SEARCH_SAME_NAME_LIMIT)) continue;
      seenCounts.set(nameKey, shown + 1);
    }
    results.push(match);
  }
  if (tagRecords.size > 1) {
    for (const match of results) if (match.tagMatch) match.sharedTag = true;
  }
  return results;
}

// Draws the listed spatial matches on the map (buildSearchIconLookup, js/renderer.js)
// and then fits them (and the user's own position), so typing a query shows where each match sits,
// including ones that started off screen. Called on every results recompute -- searchResultsHtml,
// on open and on each debounced keystroke (renderSearchResults) -- so the highlight tracks the query
// live. The highlight is immediate; the camera fit waits SEARCH_CAMERA_FIT_DEBOUNCE_MS past the last
// recompute so the map does not chase every keystroke. An empty result set (cleared or too-short
// query) cancels any pending fit and leaves the camera where it is.
function updateSearchHighlight(results, { refit = true } = {}) {
  // The place list is bounded by SEARCH_RESULT_LIMIT; town rows and the Walks tab are
  // separate lists with their own finite inventory. Keep all the actual listed entries.
  state.searchHighlightResults = results;
  searchVisibilityKey = "";
  requestDraw();
  // A GPS-only reordering of exact tags must not move the reader’s map.
  if (!refit) return;
  // A spelling/whitespace edit or rerank can leave exactly the same map matches.
  // Compare the set of positions, not the query string or row order, so the camera
  // doesn't repeatedly refit the same view (or take away a manual pan).
  const key = JSON.stringify(results.map(r => JSON.stringify([r.type, r.key, searchResultLatLon(r.type, r.item)])).sort());
  const changed = key !== searchCameraFitKey;
  searchCameraFitKey = key;
  if (searchQueryRetarget && results.length) {
    searchQueryRetarget = false;
    if (changed && results.length) {
      searchCameraMoved = false;
      if (state.freePan) endFreePan();
    }
  }
  if (!results.length) {
    if (changed && !searchCameraMoved && state.viewportAnimationTo != null) stopViewportAnimation();
    clearTimeout(searchCameraFitTimer);
    searchCameraFitTimer = null;
    searchCameraAppliedKey = "";
    return;
  }
  if (searchCameraMoved || (!changed && searchCameraFitTimer != null) || key === searchCameraAppliedKey) return;
  // A new set should not keep sailing toward the old query while its new rows are visible.
  if (changed && state.viewportAnimationTo != null) stopViewportAnimation();
  clearTimeout(searchCameraFitTimer);
  searchCameraFitTimer = setTimeout(() => {
    searchCameraFitTimer = null;
    fitCameraToSearchHighlights();
  }, SEARCH_CAMERA_FIT_DEBOUNCE_MS);
}

// One settled fit for a keyboard opening/closing, not a camera move for each viewport event.
function scheduleSearchKeyboardFit() {
  if (!state.searchScreenOpen || searchCameraMoved) return;
  clearTimeout(searchCameraFitTimer);
  searchCameraFitTimer = setTimeout(() => {
    searchCameraFitTimer = null;
    fitCameraToSearchHighlights();
  }, SEARCH_CAMERA_FIT_DEBOUNCE_MS);
}

function finishSearchEditing() {
  if (els.inspector?.classList.contains("search-keyboard-editing")) searchKeyboardCommitted = true;
  document.getElementById("mapSearchInput")?.blur();
  document.getElementById("mapTagInput")?.blur();
  finishPendingSearch();
  syncSearchTagLookup({ collapse: true });
  retryReportViewportAfterEditing();
}

function fitCameraToSearchHighlights() {
  // Search may have closed, or the user may have picked a result (which frames it itself), in the
  // meantime.
  if (!state.searchScreenOpen || searchCameraMoved) return;
  const points = state.searchHighlightResults
    .map((result) => searchResultPoint(result.type, result.item))
    .filter(Boolean);
  if (!points.length) return;
  // Landscape may have only room for the editor. Wait for Done rather than fit into a sliver.
  if (els.inspector?.classList.contains("search-keyboard-editing")
    && bestVisibleCanvasRect({ assumeInspectorOpen: true }).height < 80 * pixelRatio()) return;
  // Keep the origin the walk chips measure from (nearbyOrigin()) in view too, so "nearest first"
  // stays legible against where you are.
  const origin = tooFarToWalk() ? null : state.searchHighlightResults.some((match) => match.tagMatch) ? searchTagOrigin() : nearbyOrigin();
  if (origin?.point) points.push(origin.point);
  // Same options as openSearchResult: fit into the area the open inspector leaves clear.
  searchCameraAppliedKey = searchCameraFitKey;
  fitToPoints(points, false, { animate: !prefersReducedMotion(), durationMs: SEARCH_CAMERA_FIT_MS,
    fixedDuration: true, focusVisibleArea: true, assumeInspectorOpen: true, skipIfScaleUnchanged: true });
}

// True when a search match lies outside the visible map area right now (the camera fit lands after a short pause).
function searchResultOffMap(result, rect = bestVisibleCanvasRect({ assumeInspectorOpen: true })) {
  const point = searchResultPoint(result.type, result.item);
  if (!point) return false;
  const screen = worldToScreen(point);
  return screen.x < rect.x || screen.x > rect.x + rect.width
    || screen.y < rect.y || screen.y > rect.y + rect.height;
}

// Search's row hint follows the same settled camera as the pins, not the frame before the
// debounced fit. Update only a text span, never replace a row, its focus or its scroll position.
let searchVisibilityKey = "";
function syncSearchResultVisibility() {
  if (!state.searchScreenOpen || state.viewportAnimationTo != null || state.dragging || state.activePointers?.size || markerGroupingPaused()) return;
  const rect = bestVisibleCanvasRect();
  const v = state.viewport;
  const key = [v.scale, v.tx, v.ty, rect.x, rect.y, rect.width, rect.height].join(",");
  if (key === searchVisibilityKey) return;
  searchVisibilityKey = key;
  const rows = document.getElementById("mapSearchResults")?.querySelectorAll("[data-search-off-map]") || [];
  const entries = new Map(state.searchHighlightResults.map(result => [`${result.type}:${result.key}`, result]));
  for (const hint of rows) {
    const row = hint.closest("[data-search-type][data-search-key], [data-search-town]");
    const result = row && entries.get(row.dataset.searchTown ? `town:${row.dataset.searchTown}` : `${row.dataset.searchType}:${row.dataset.searchKey}`);
    if (!result) continue;
    const next = searchResultOffMap(result, rect) ? "Off the map · " : "";
    if (hint.textContent !== next) hint.textContent = next;
  }
}

function searchOffMapHintHtml(result, rect) {
  if (!searchResultPoint(result.type, result.item)) return "Location unavailable · ";
  // Physical tags describe register records, not the current transient viewport.
  if (result.tagMatch) return "";
  return `<span data-search-off-map>${searchResultOffMap(result, rect) ? "Off the map · " : ""}</span>`;
}

// Tappable starting points for the empty Search screen; each label is a query the index matches.
const SEARCH_EXAMPLES = [
  { label: "Oak", icon: "tree" },
  { label: "Pub", icon: "beer" },
  { label: "Café", icon: "cafe" },
  { label: "Cow", icon: "cow" },
  { label: "Forest Road", icon: "road" },
];

function searchExamplesHtml() {
  const items = SEARCH_EXAMPLES.map((example) => `<li><button class="search-example" type="button" data-search-example="${escapeHtml(example.label)}"><span class="search-example-icon" aria-hidden="true">${appIconHtml(example.icon)}</span><span>${escapeHtml(example.label)}</span></button></li>`).join("");
  return `<ul class="search-examples" aria-label="Example searches">${items}</ul>`;
}

function searchResultItemsHtml(results) {
  const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  return results.map((result) => {
    const position = searchResultLatLon(result.type, result.item);
    const walkInfo = result.tagMatch
      ? Number.isFinite(result.metres) ? `<span class="nearest-walk"><span class="nearest-walk-values">≈ ${escapeHtml(formatDistance(result.metres))} from you</span></span>` : ""
      : nearestWalkInfoHtml(result.metres);
    const typeLabel = searchResultTypeLabel(result.type, result.item);
    const treeTag = result.type === "tree" ? treeTagLabel(result.item) : null;
    const treeTagChip = treeTag ? ` · #${escapeHtml(treeTag)}` : "";
    const recordChip = result.sharedTag && result.item.recordNumber != null ? ` · Record ${escapeHtml(result.item.recordNumber)}` : "";
    return `<li>${nearestTileHtml({
      attrs: `data-search-type="${escapeHtml(result.type)}" data-search-key="${escapeHtml(result.key)}"`,
      iconHtml: searchResultIconHtml(result.type, result.item),
      name: searchResultName(result.type, result.item),
      metaParts: [searchOffMapHintHtml(result, rect) + [walkInfo, `${escapeHtml(typeLabel)}${treeTagChip}${recordChip}`].filter(Boolean).join(" · ")],
      arrow: { lat: position ? position.latitude : "", lon: position ? position.longitude : "", hidden: isFarFromForest() },
    })}</li>`;
  }).join("");
}

// The Search screen's species lens (?species=<guide key>): every tree of that species, nearest first, with no same-name cap (the
// generic search keeps a few rows per name, which would collapse thousands of beeches into three). Capped only by the list length.
function searchSpeciesResults(key) {
  return treeGuideSpeciesTrees(key)
    .map((item) => ({ type: "tree", item, key: searchResultKey("tree", item), metres: searchResultDistance("tree", item) }))
    .filter((entry) => entry.key)
    .sort((a, b) => (Number.isFinite(a.metres) ? a.metres : Infinity) - (Number.isFinite(b.metres) ? b.metres : Infinity)
      || (tooFarToWalk() ? searchResultName(a.type, a.item).localeCompare(searchResultName(b.type, b.item), "en", { numeric: true }) : 0))
}

function searchSpeciesName(guide) {
  return guide.name.replace(/^(Common|English) /, "").replace(/ Tree$/, "");
}

function searchSpeciesHtml(key) {
  const guide = treeGuideByKey(key);
  const loading = treesOrPlacesLoading();
  const loadingHtml = loading ? `<p class="empty">Still loading trees, results may be incomplete</p>` : "";
  // A failed tree download is not "none found" (mapDataNoticeHtml, js/loader.js).
  const failed = mapDataMissingFor(["trees"]);
  const noticeHtml = failed ? mapDataNoticeHtml() : "";
  const all = searchSpeciesResults(key);
  const results = all.slice(0, SEARCH_RESULT_LIMIT);
  updateSearchHighlight(results);
  const name = searchSpeciesName(guide);
  const heading = `<div class="nearby-heading search-species-heading"><strong>${escapeHtml(name)} trees${tooFarToWalk() ? "" : " near you"}</strong><button type="button" class="search-species-clear" data-search-species-clear>Search everything</button></div>`;
  if (!results.length) return `${noticeHtml}${loadingHtml}${heading}${loading || failed ? "" : `<p class="empty">No ${escapeHtml(name.toLowerCase())} trees found.</p>`}`;
  const count = all.length > results.length ? `${tooFarToWalk() ? "First" : "Closest"} ${results.length} of ${all.length.toLocaleString("en-GB")}` : `${results.length} tree${results.length === 1 ? "" : "s"}`;
  return `${noticeHtml}${loadingHtml}${heading}<p class="search-species-count">${count}</p>${walkFarNoteHtml()}<ul class="nearest-list">${searchResultItemsHtml(results)}</ul>`;
}

function setSearchSpecies(key) {
  const next = key && treeGuideByKey(key) ? key : "";
  if (state.searchSpecies === next) return;
  state.searchSpecies = next;
  searchCameraMoved = false;
  searchCameraFitKey = "";
  searchCameraAppliedKey = "";
  if (state.freePan) endFreePan();
  if (next) state.searchQuery = "";
  syncLiveQueryStringForScreen();
  renderSearchResults();
  const input = document.getElementById("mapSearchInput");
  if (input && next) input.value = "";
}

// The last displayed tag group, for a GPS update while Search is open. No full index scan is
// needed just to re-rank the same register records; clear it when the screen/query changes.
let _displayedTagSearch = null;

// `found`: the matches, where the caller has already searched for them.
function searchResultsHtml(query, found, { refit = true } = {}) {
  _displayedTagSearch = null;
  if (state.searchSpecies && treeGuideByKey(state.searchSpecies)) return searchSpeciesHtml(state.searchSpecies);
  // Trees or places still arriving: a miss now may match once they land, so the screen says so
  // rather than reporting "nothing matches" (the results re-run when that data arrives).
  // Roads and trails arrive after the places too, so a road or trail name can miss for the same reason.
  const loading = treesOrPlacesLoading() || pathsOrRoadsLoading();
  const loadingHtml = loading ? `<p class="empty">${treesOrPlacesLoading() ? "Still loading trees" : "Still loading paths and roads"}, results may be incomplete</p>` : "";
  // A failed tree or place download is said, with Retry, and a miss is then not reported as "No matches".
  const failed = mapDataMissingFor();
  const noticeHtml = mapDataNoticeHtml();
  const needle = normalizeSearchText(query);
  if (!needle) {
    updateSearchHighlight([]);
    return `${noticeHtml}${loadingHtml}<div class="empty"><p>Search for a tree tag or species, a shop, pub or café, a road, a trail, or anywhere else on the map.</p>${searchExamplesHtml()}</div>`;
  }
  if (!searchQueryIsLongEnough(needle)) {
    updateSearchHighlight([]);
    return `${noticeHtml}${loadingHtml}<p class="empty">Keep typing — search needs at least ${SEARCH_MIN_QUERY_LENGTH} characters.</p>`;
  }

  // Walks have their own tab, so the places and trees list is not pushed down by walk cards (which are costly to draw).
  const walks = searchWalkHits(needle);
  const tabsHtml = searchTabsHtml(walks.length);
  if (searchResultsTab === "walks") {
    updateSearchHighlight(walks.map(item => ({ type: "walk", item, key: item.id })));
    const list = walks.length ? `<ul class="walk-list search-walks">${walks.map((walk) => walkCardTileHtml(walk)).join("")}</ul>` : `<p class="empty">No walks match “${escapeHtml(query.trim())}”.</p>`;
    return `${noticeHtml}${loadingHtml}${tabsHtml}${list}`;
  }

  const results = found || searchMapFeatures(query);
  const tagMatches = results.filter((match) => match.tagMatch);
  if (tagMatches.length) _displayedTagSearch = { query, results, origin: searchTagOrigin() };
  const tagNote = tagMatches.length > 1
    ? `<p class="search-species-count">${tagMatches.length} tree records share this tag. ${searchTagOrigin()
      ? "Closest to your GPS estimate first (straight-line distances)." : "Share your location to order them nearest first."}</p>`
    : "";
  const towns = tagMatches.length || searchPhysicalTagKey(needle).length === 1 ? [] : searchTownHits(needle);
  updateSearchHighlight([...towns.map(item => ({ type: "town", item, key: item.slug })), ...results], { refit });
  const townsHtml = searchTownsHtml(towns);
  if (!results.length && townsHtml) return `${noticeHtml}${loadingHtml}${tabsHtml}<div class="nearby-heading"><strong>Places</strong></div>${townsHtml}`;
  if (!results.length && walks.length) return `${noticeHtml}${loadingHtml}${tabsHtml}<p class="empty">No places or trees match “${escapeHtml(query.trim())}”. Walks do.</p>`;
  if (!results.length) {
    if (loading || failed) return `${noticeHtml}${loadingHtml}`;
    return uiEmptyStateHtml({ title: "No matches", hintHtml: `Nothing on the map matches “${escapeHtml(query.trim())}”.`, actionsClass: "search-browse-towns", actionsHtml: '<a href="/places/" data-explore-forest data-browse-towns>Browse by town</a>' });
  }

  const itemsHtml = searchResultItemsHtml(results);

  const countLabel = !tagMatches.length && results.length >= SEARCH_RESULT_LIMIT
    ? `${tooFarToWalk() ? "First" : "Closest"} ${SEARCH_RESULT_LIMIT} matches`
    : `${results.length} match${results.length === 1 ? "" : "es"}`;
  return `${noticeHtml}${loadingHtml}${tabsHtml}${townsHtml}<div class="nearby-heading"><strong>${escapeHtml(countLabel)}</strong></div>${tagNote}${walkFarNoteHtml()}<ul class="nearest-list">${itemsHtml}</ul>`;
}

// Which of the search results is showing: the places and trees (the default) or the walks whose titles match.
let searchResultsTab = "places";
function setSearchResultsTab(tab) {
  if (tab !== "places" && tab !== "walks") return;
  if (searchResultsTab === tab) return;
  searchResultsTab = tab;
  searchCameraMoved = false;
  searchCameraFitKey = "";
  searchCameraAppliedKey = "";
  if (state.freePan) endFreePan();
  renderSearchResults(() => {
    const chosen = document.querySelector(`#mapSearchResults [data-search-tab="${tab}"]`);
    // Not from under a reader who has gone back to typing while the results were being found.
    if (chosen && document.activeElement?.id !== "mapSearchInput") chosen.focus();
  });
}
// The two tabs above the results, in the shared strip's look (css/inspector.css .town-tab). Walks shows how many match.
function searchTabsHtml(walkCount) {
  const tab = (key, label, count) => {
    const on = searchResultsTab === key;
    return `<button type="button" class="town-tab${on ? " is-on" : ""}" data-search-tab="${key}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(label)}${count ? ` <span class="search-tab-count">${count}</span>` : ""}</button>`;
  };
  return `<nav class="town-tabs search-tabs" aria-label="Search results">${tab("places", "Places and trees", 0)}${tab("walks", "Walks", walkCount)}</nav>`;
}

// Towns whose name contains the query (partial match), each a link to its town page with the sign-post icon and a "Town"
// label. An in-app link (the router opens the town sheet; no page load), and Back returns to Search at its own address. Nothing
// until data/towns.json has arrived (the results re-run then: applyTowns, js/loader.js).
function searchTownHits(needle) {
  const towns = typeof loadedTowns === "function" ? loadedTowns() : null;
  return (towns || []).filter((town) => normalizeSearchText(town.name).includes(needle));
}
function searchTownsHtml(hits) {
  if (!hits.length) return "";
  const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
  return `<ul class="nearest-list search-towns">${hits.map((town) =>
    `<li class="nearest-item search-town"><a class="town-link" href="${escapeHtml(townPagePathFor(town.slug))}" data-search-town="${escapeHtml(town.slug)}">` +
    `${town.signpost ? `<span class="town-link-icon" aria-hidden="true">${appIconHtml(townButtonIconName(town.signpost), "app-icon town-link-badge")}</span>` : ""}` +
    `<span class="nearest-name">${escapeHtml(town.name)}</span><span class="search-town-label">${searchOffMapHintHtml({ type: "town", item: town }, rect)}Place</span></a></li>`).join("")}</ul>`;
}

// Walks whose title contains the query (case- and punctuation-insensitive), each the standard walk tile the walks list shows
// (walkCardTileHtml, js/app.js); tapping it opens the walk like any walk card (js/nav.js). Nothing until walks.json has arrived.
// The walks whose titles contain the query. Only the titles are read here: a walk's card is drawn when its tab is showing.
function searchWalkHits(needle) {
  const walks = typeof loadedWalks === "function" ? loadedWalks() : null;
  if (!walks) return [];
  return walks.filter((walk) => normalizeSearchText(walk.title).includes(needle));
}

// The "Something missing from here?" control sits in its own container after the results, outside the
// polite live region, so it is not re-announced on each keystroke. Shown for any query long enough to
// search (matches, no matches, or still loading), hidden for the empty and "keep typing" prompts.
function searchMissingVisible(query) {
  return searchQueryIsLongEnough(normalizeSearchText(query));
}

function searchMissingHtml(query) {
  return searchMissingVisible(query) ? nearbyMissingToggleHtml() : "";
}

// The Search panel's title icon: a restrained monochrome UI glyph, matching Back and the forest sign.
function searchIconHtml(className = "app-icon title-icon title-icon-sm") {
  return headerUiIconHtml("search", className);
}

// The same pressed aluminium artwork as the Find nav icon, without its lens at this larger scale.
function searchTagPlateHtml() {
  return `<svg class="search-tag-plate" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><defs><linearGradient id="find-tag-metal" x1=".04" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="#dbe5e4"/><stop offset=".48" stop-color="#adbdbc"/><stop offset="1" stop-color="#d9dfdb"/></linearGradient></defs><g transform="translate(12 12) rotate(-9) scale(.94) translate(-12 -12)"><path d="M1.7 5.3h2.1c.95 0 1.15 1.08 2.15 1.08S7.2 5.3 8.15 5.3h1.7c.95 0 1.18 1.08 2.15 1.08s1.2-1.08 2.15-1.08h1.7c.95 0 1.2 1.08 2.15 1.08s1.2-1.08 2.15-1.08h2.15v13.4h-2.15c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08h-1.7c-.95 0-1.2-1.08-2.15-1.08s-1.2 1.08-2.15 1.08H1.7Z" fill="url(#find-tag-metal)" stroke="#687b77" stroke-width=".85"/><path d="M2.6 6.8v10.4M3.2 6.5h.8M19.8 18.1h1.7" stroke="#f5f8f1" stroke-width=".55"/><circle cx="4.2" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M3.8 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><circle cx="19.8" cy="12.2" r="1.13" fill="#a49176" stroke="#6d6e64" stroke-width=".32"/><path d="M19.4 11.8l.8-.2" stroke="#e2ceb0" stroke-width=".45"/><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#e6efeb" stroke-width=".85" transform="translate(.17 .22)"/><path d="M6.4 10.1 8 8.8v6.1M10.1 10.2c0-1.9 3.35-1.9 3.35 0 0 1.1-2.15 2.9-3.35 4.7h3.4M15.1 8.8h3.1l-1.65 2.35c2.3-.2 2.35 3.75-.05 3.75-.65 0-1.2-.2-1.6-.6" stroke="#465b56" stroke-width=".75"/></g></svg>`;
}

function searchTagLookupHtml(hidden) {
  return `<form id="mapTagLookup" class="search-tag-card"${hidden ? " hidden" : ""}>
    <div class="search-tag-heading">${searchTagPlateHtml()}<div><label for="mapTagInput">Find a tree by its tag</label><p id="mapTagHint">Enter the number stamped on the plate.</p></div></div>
    <div class="search-tag-entry"><input id="mapTagInput" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="search" pattern="[0-9]*[1-9][0-9]*" required placeholder="e.g. 15597" aria-label="Tree tag number" aria-describedby="mapTagHint"><button id="mapTagFind" type="submit">Find</button></div>
  </form>`;
}

// Keep the actual editor node stable while results are changing. In the keyboard layout CSS
// temporarily compacts the active form; with a desktop field still focused don't move it from
// under the reader while they type. The tag card returns with the empty query.
function syncSearchTagLookup({ collapse = false } = {}) {
  const card = document.getElementById("mapTagLookup");
  if (!card) return;
  const empty = !state.searchSpecies && !normalizeSearchText(state.searchQuery);
  const keep = !collapse && !state.searchSpecies && !card.hidden && document.activeElement?.id === "mapSearchInput";
  card.hidden = !(empty || keep);
  const label = document.getElementById("mapSearchOtherLabel");
  if (label) label.hidden = card.hidden;
  const tag = document.getElementById("mapTagInput");
  if (card.hidden && tag) tag.value = "";
}

function submitSearchTag(input) {
  const value = String(input?.value || "").trim();
  if (!searchPhysicalTagKey(value) || !/^[0-9]+$/.test(value)) return;
  const general = document.getElementById("mapSearchInput");
  if (general) general.value = value;
  const screen = input.closest(".search-screen");
  if (screen) screen.dataset.searchEditor = "general";
  searchResultsTab = "places";
  setSearchQuery(value);
  // Like the phone's Search key: show all hits, never choose a physical tree implicitly.
  finishSearchEditing();
  syncSearchTagLookup({ collapse: true });
}

function searchScreenHtml() {
  const hasQuery = Boolean(state.searchSpecies || normalizeSearchText(state.searchQuery));
  return `<div class="search-screen" data-search-editor="general">
    ${searchTagLookupHtml(hasQuery)}
    <label id="mapSearchOtherLabel" class="search-other-label" for="mapSearchInput"${hasQuery ? " hidden" : ""}>Or search anything else</label>
    <div class="search-entry"><div class="search-field">
      <svg class="search-field-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
      <input id="mapSearchInput" class="search-number" type="search" inputmode="search" autocomplete="off"
        autocapitalize="off" spellcheck="false" enterkeyhint="search"
        placeholder="Pubs, cafés, walks, tree species…" aria-label="Search the map"
        value="${escapeHtml(state.searchQuery)}">
      <button id="mapSearchClear" class="search-clear" type="button" aria-label="Clear search"${state.searchQuery ? "" : " hidden"}>✕</button>
    </div><button id="mapSearchDone" type="button" class="search-done">Done</button></div>
    <div id="mapSearchResults" class="search-results" role="region" aria-label="Search results">${searchResultsHtml(state.searchQuery)}</div>
    <div id="mapSearchMissing" class="search-missing">${searchMissingHtml(state.searchQuery)}</div>
  </div>`;
}

// Re-renders only #mapSearchResults, never the field above it: replacing the whole body on
// every keystroke would take the focus and the caret with it.
// A search of a great many entries is made in pieces, with the results already shown left up until it lands; a later
// call drops it. `then` runs once the results are on screen, from the call that replaces this one if it is dropped.
// `whole` searches in one go, for a caller that needs the results now.
let _searchSliceTimer = null;
let _searchThen = null;
function renderSearchResults(then, { whole = false } = {}) {
  clearTimeout(_searchSliceTimer);
  _searchSliceTimer = null;
  if (then) _searchThen = then;
  if (!state.searchScreenOpen || !document.getElementById("mapSearchResults")) {
    _searchThen = null;
    return;
  }
  const query = state.searchQuery;
  const scans = searchResultsTab !== "walks" && !state.searchSpecies && searchQueryIsLongEnough(normalizeSearchText(query));
  if (!scans || whole) {
    paintSearchResults(query);
    return;
  }
  const steps = searchMapFeatureSteps(query);
  const slice = () => {
    _searchSliceTimer = null;
    if (!state.searchScreenOpen) { _searchThen = null; return; }
    const since = performance.now();
    let step = steps.next();
    while (!step.done && performance.now() - since < SEARCH_SLICE_MS) step = steps.next();
    if (!step.done) _searchSliceTimer = setTimeout(slice, 0);
    else if (state.searchQuery === query) paintSearchResults(query, step.value);
  };
  slice();
}

// Puts the typed query's results on screen now, where its frame or its pieces are still to come (Enter in the field).
function finishPendingSearch() {
  if (_searchRenderFrame == null && _searchSliceTimer == null) return;
  if (_searchRenderFrame != null) cancelAnimationFrame(_searchRenderFrame);
  _searchRenderFrame = null;
  renderSearchResults(null, { whole: true });
}

function paintSearchResults(query, found, { refit = true, announce = true, preserveFocus = false } = {}) {
  const container = document.getElementById("mapSearchResults");
  if (!container) return;
  const focused = preserveFocus && document.activeElement?.closest?.("[data-search-type][data-search-key]");
  const focusKey = focused && container.contains?.(focused) ? focused.dataset.searchKey : null;
  container.innerHTML = searchResultsHtml(query, found, { refit });
  if (focusKey) {
    const row = [...container.querySelectorAll("[data-search-type][data-search-key]")]
      .find((element) => element.dataset.searchKey === focusKey && element.dataset.searchType === focused.dataset.searchType);
    row?.focus({ preventScroll: true });
  }
  // Only rebuilt when it appears or disappears, so the button persists (and keeps focus) while typing.
  const missing = document.getElementById("mapSearchMissing");
  if (missing) {
    const shown = !!missing.querySelector("[data-action='nearby-missing']");
    if (shown !== searchMissingVisible(state.searchQuery)) missing.innerHTML = searchMissingHtml(state.searchQuery);
  }
  const clearButton = document.getElementById("mapSearchClear");
  if (clearButton) clearButton.hidden = !state.searchQuery;
  syncSearchTagLookup();
  updateOverviewDirectionArrows();
  // Say the outcome once typing pauses, rather than re-reading the list on every keystroke.
  const summary = container.querySelector(".nearby-heading strong, .empty-state-hint, p.empty") || container.querySelector(".town-notice p");
  if (announce) announceInspectorStatus(summary ? summary.textContent.trim() : "", 700);
  const then = _searchThen;
  _searchThen = null;
  if (then) then();
}

// Enter normally opens the first Search result. A repeated physical tag needs a deliberate
// choice, and an incomplete register may yet supply another record with this very number.
function searchTagSelectionNeedsChoice() {
  const shown = _displayedTagSearch;
  if (!shown || shown.query !== state.searchQuery) return false;
  const count = shown.results.filter((match) => match.tagMatch).length;
  return count > 1 || (count > 0 && treesOrPlacesLoading());
}

// The location watch may deliver the first real fix after the user has typed a tag, or the
// reader may walk between results. Re-rank just the exact tag group, keeping other matches,
// input focus and the camera intact. Small GPS wander does not rebuild the list.
function refreshExactTagSearchOnFix() {
  const shown = _displayedTagSearch;
  if (!shown || !state.searchScreenOpen || shown.query !== state.searchQuery || searchResultsTab === "walks"
      || state.searchSpecies || _searchSliceTimer != null || _searchRenderFrame != null) return;
  const origin = searchTagOrigin();
  if (!origin && !shown.origin) return;
  if (origin && shown.origin && distanceMetres(origin.latitude, origin.longitude, shown.origin.latitude, shown.origin.longitude) < 5) return;
  const tags = shown.results.filter((match) => match.tagMatch)
    .map((match) => ({ ...match, metres: searchTagDistance(match.item, origin) })).sort(compareTagMatches);
  const other = shown.results.filter((match) => !match.tagMatch);
  paintSearchResults(shown.query, [...tags, ...other], { refit: false, announce: false, preserveFocus: true });
}

// `keepTab`: the address has brought the reader here, as Back does, so the results keep the tab they were on.
function openSearchScreen({ keepTab = false } = {}) {
  const arrived = keepTab && history.state?.ffSearchResultsView;
  const fromHistory = Boolean(arrived && arrived.url === window.location.pathname + window.location.search + window.location.hash
    && arrived.width === state.canvasLogicalWidth && arrived.height === state.canvasLogicalHeight);
  const ownOrigin = !keepTab && !state.searchScreenOpen && !routerBooting && routeApplyDepth === 0;
  if (ownOrigin) rememberSearchOriginView();
  const originCamera = !keepTab && !state.searchScreenOpen && typeof placesMap3d === "object"
    && placesMap3d.mode !== "hidden" ? placesMap3d.map?.snapshotCamera?.() : null;
  if (state.freePan) endFreePan();
  searchCameraMoved = fromHistory;
  searchCameraFitKey = "";
  searchCameraAppliedKey = "";
  searchQueryRetarget = false;
  clearTimeout(searchCameraFitTimer);
  searchCameraFitTimer = null;
  // A forest picker blocks the flat marker layer and its URL write. Close only the picker;
  // the preceding history entry still owns the original forest and its camera.
  if (state.townChoosing) dismissTownPicker({ refit: false, render: false, keepUrl: true });
  // A previous Search screen's queued work (including a tab's deferred focus) must not act on this one.
  clearTimeout(_searchSliceTimer);
  _searchSliceTimer = null;
  if (_searchRenderFrame != null) cancelAnimationFrame(_searchRenderFrame);
  _searchRenderFrame = null;
  _searchThen = null;
  if (typeof dismissOnboarding === "function") dismissOnboarding();
  if (typeof trackGaScreenView === "function") trackGaScreenView("Search");
  // See the matching comment in openFiltersScreen.
  exitClusterExpansion();
  state.filterScreenOpen = false;
  // Eases the camera origin and abandons a pending selection handoff (clearSelectionForNearby, js/nav.js).
  // Only a real selection eases (and drops free pan etc.); with nothing selected the plain clear stays.
  if (state.selected) clearSelectionForNearby();
  else clearSelectionClusterRecord();
  // Building the index here rather than on the first keystroke keeps the hitch off the
  // moment the user is typing into the field.
  ensureSearchIndex();
  if (!keepTab) searchResultsTab = "places";
  setInspectorSelectionChrome({ emoji: searchIconHtml(), showBack: ownOrigin || canGoBackInApp(), preserveNavHighlight: true });
  state.searchScreenOpen = true;
  if (els.nearbyToggle) els.nearbyToggle.hidden = false;
  setNavScreenActive(els.searchToggle);
  els.inspectorTools.hidden = true;
  els.inspectorTitle.textContent = "Find";
  els.inspectorType.textContent = "Find anything on the map";
  // Not auto-focused: opening the screen from the nav bar should show the field and the map
  // behind it, not summon the keyboard immediately. The field is focused when the user taps it.
  transitionInspectorBody(searchScreenHtml(), routeScreenDirection(), updateOverviewDirectionArrows);
  // A sheet the reader had dragged smaller springs back to its default, taller footprint here. The camera
  // is not otherwise touched by opening Search, so it is refitted to the clear area above the settled sheet
  // (assumeInspectorOpen); otherwise the reader's own location ends up underneath it.
  const sheetWasResized = state.inspectorHeightPercent !== null;
  springInspectorBack();
  if (originCamera) showSearchOriginOnFlat(originCamera);
  else if (!fromHistory && sheetWasResized && state.userLocation) {
    ensureOverviewTargetsVisible({ animate: true, force: true, ringOnly: true, durationMs: OVERVIEW_REFIT_ANIMATION_MS });
  }
  syncHashFromSelection();
  if (fromHistory && !restoreSearchFlatViewport(arrived)) searchCameraMoved = false;
  if (typeof placesMapSchedule === "function") placesMapSchedule();
  requestDraw();
}

// One render per frame: scanning the index is fast but not free, and a fast typist would
// otherwise pay for several scans whose results are replaced before they are ever read.
let _searchRenderFrame = null;

function setSearchQuery(value) {
  const next = String(value ?? "");
  if (next && state.searchSpecies) state.searchSpecies = ""; // typing leaves the one-species list
  if (state.searchQuery === next) return;
  if (!searchCameraMoved && state.viewportAnimationTo != null) {
    stopViewportAnimation();
    searchCameraAppliedKey = "";
  }
  state.searchQuery = next;
  searchQueryRetarget = true;
  syncLiveQueryStringForScreen();
  // A new query always supersedes the fit pending for the old one, and the next render arms a fresh fit for it
  // (updateSearchHighlight) if it has matches, so retyping inside the debounce still gives exactly one fit, for the
  // final query. Cancelling here, not only in that render, matters on a slow phone: its frame can land after the
  // timer, which would then fly to the old query's matches although the field is already cleared, whitespace or
  // under SEARCH_MIN_QUERY_LENGTH.
  clearTimeout(searchCameraFitTimer);
  searchCameraFitTimer = null;
  if (_searchRenderFrame != null) cancelAnimationFrame(_searchRenderFrame);
  _searchRenderFrame = requestAnimationFrame(() => {
    _searchRenderFrame = null;
    renderSearchResults();
  });
}

// A search result opens exactly the screen a deep link or a map tap would, through the same
// SELECTION_ROUTES table -- which is also what lets roads and railway lines, neither of which
// the Nearby list can offer, be navigated to from here.
function openSearchResult(type, key) {
  document.getElementById("mapSearchInput")?.blur?.();
  document.getElementById("mapTagInput")?.blur?.();
  if (type === "town" || type === "walk") {
    const path = type === "town" ? townPagePathFor(key) : walkPagePathFor(key);
    navigateInApp(path);
    return;
  }
  const route = SELECTION_ROUTES.find((entry) => entry.type === type);
  if (!route) return;
  const item = route.find(key);
  if (!item) {
    setStatus("That result is no longer on the map.");
    return;
  }
  // A real short road may have been too small for a map label. Its Search marker is
  // still a usable destination, exactly on that line, when the reader explicitly opens it.
  if (type === "road" && !item.point) {
    const point = searchResultPoint(type, item);
    if (point) { item.point = point; Object.assign(item, unprojectPoint(point)); }
  }
  rememberSearchResultsView();
  state.clusterZoomed = false;
  exitClusterExpansion();
  state.searchScreenOpen = false;
  if (els.inspector.classList.contains("search-keyboard-editing")) clearReportKeyboardInset();
  // Defensive compatibility for an older open picker: the result has its own address; Back is Search.
  if (typeof townsPageMapShowing === "function" && townsPageMapShowing()) dismissTownPicker({ refit: false, render: false, keepUrl: true });
  // A real selection replaces the Nearby view entirely, so any custom browse point -- and its
  // map dot (drawNearbyAnchorMarker, js/renderer.js) -- goes back to the user's own location
  // rather than lingering for whenever Nearby is next shown.
  // Before state.selected changes below -- see startCameraOriginTransition.
  state.selectionCluster = null;
  startCameraOriginTransition();
  state.nearbyAnchor = null;
  // The panel returns to its expanded default, and the one camera move below is aimed at that settled
  // footprint (no re-centre on the old selection first).
  springInspectorBack({ reframe: false });
  state.selected = { type, item };
  // Update the URL before rendering, so the selected place and browser history stay in sync.
  syncHashFromSelection();
  prepareTappedPlaceNavigation();
  route.show(item);
  startCompassNavigation();
  if (state.userLocation) {
    zoomToSelection();
  } else {
    const point = searchResultPoint(type, item);
    if (point) fitToPoints([point], false, { animate: true, focusVisibleArea: true, deliberate: true, assumeInspectorOpen: true });
  }
  trackSelectionClick(type, item, "search");
  requestDraw();
}
