// Walks in the app: the pure rules and markup builders for the Walks chip's list (spec/spec-data-rendering.md "Walks").
// A classic script like js/towns.js, loaded before js/app.js and `require`d by the unit tests. The walks themselves are
// data/walks.json (loaded by js/loader.js into the registry below); progress is js/walk-progress.js. A walk and a quest are
// one thing: this is the list of them, and the next stage's walk detail, stop panel, share and completion build on it.
// No DOM, no network, no app state: distance and pace come in as arguments.

// The walks the app has loaded (data/walks.json), or null until the file arrives (or when it could not be read).
// `tapped`: the reader tapped a walk whose data was not in, so how the read goes is said wherever they have scrolled to.
const walksRegistry = { walks: null, settled: false, trailsMissing: false, retrying: false, tapped: false };

/** True while a walk could still be on its way: neither file is in, or the trail walks' file is not. */
function walksIncomplete() {
  return !walksRegistry.walks || walksRegistry.trailsMissing;
}

// `settled` is true once a first attempt has come back (with the file or without it), so the list can say "not available"
// instead of "finding walks" for ever when the file is unreadable offline.
function validLonLat(lon, lat) {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// A walk the list can draw: an id, title and town; a start; two or more well-formed stops; and, when it has one, a route of
// at least two [lon, lat] pairs. Anything else is dropped here rather than letting a render throw on it.
function isUsableWalk(walk) {
  if (!walk || typeof walk.id !== "string" || typeof walk.title !== "string" || typeof walk.town !== "string") return false;
  if (!walk.start || typeof walk.start.name !== "string" || !walk.start.name.trim() || !validLonLat(walk.start.lon, walk.start.lat)) return false;
  if (!Array.isArray(walk.stops) || walk.stops.length < (walk.routeKind ? 1 : 2)) return false; // a trail walk (official route or start marker) has its start as its one stop
  if (!walk.stops.every((stop) => stop && typeof stop.name === "string" && validLonLat(stop.lon, stop.lat))) return false;
  if (walk.route != null && !(Array.isArray(walk.route) && walk.route.length >= 2
    && walk.route.every((point) => Array.isArray(point) && validLonLat(point[0], point[1])))) return false;
  if (walk.routeGaps != null) {
    const n = Array.isArray(walk.route) ? walk.route.length : 0;
    if (!Array.isArray(walk.routeGaps) || !walk.routeGaps.every((gap, i, all) => Number.isInteger(gap) && gap >= 1 && gap < n && (i === 0 || gap > all[i - 1]))) return false;
  }
  return true;
}

function setLoadedWalks(doc) {
  walksRegistry.settled = true;
  walksRegistry.retrying = false;
  walksRegistry.trailsMissing = Boolean(doc && doc.trailsMissing);
  const list = doc && Array.isArray(doc.walks) ? doc.walks.filter(isUsableWalk) : null;
  walksRegistry.walks = list && list.length ? list : null;
}

// Walks are a beta feature: every walks surface (the chip, start pins, the Walks tab and page, "On these walks" rows, the walk
// screen) reads walks through loadedWalks(), which is null for anyone without the beta (Community on). Outside the app (the
// unit tests load this file alone) there is no gate.
function walksEnabled() {
  return typeof communityEnabled === "function" ? communityEnabled() : true;
}

function loadedWalks() {
  return walksEnabled() ? walksRegistry.walks : null;
}

function loadedWalkById(id) {
  const walks = loadedWalks();
  return walks ? walks.find((walk) => walk.id === id) || null : null;
}

/**
 * The "On the <walk>" row on a place that is a stop of a walk: icon, title, "Stop N of M · X.X km · about N min", and the
 * stop's own label ("tradition, location approximate") whenever it has one. The whole tile is one link to the walk (/walks/<id>), named by its words; a chevron marks it as a link.
 */
/** A count with its unit ("100 stops", "3 of 10 stops") as one element that never wraps between the number and the word. */
function walkCountMarkup(text, escape) {
  return `<span class="walk-card-count">${escape(text)}</span>`;
}

/** "3 of 10 stops" (or "All 10 stops" and Done) for "Your walks" on the Community page, count and unit kept together. */
function walkProgressSummaryMarkup(progress, escape) {
  const complete = progress.status === "complete";
  return complete ? `${walkCountMarkup(`All ${progress.total} stops`, escape)} \u00b7 Done` : walkCountMarkup(`${progress.count} of ${progress.total} stops`, escape);
}

/** A summary line ("5 stops · 1.2 km") with its leading count and unit kept together. */
function walkSummaryMarkup(summary, escape) {
  return escape(summary).replace(/^(\d+ stops?)/, '<span class="walk-card-count">$1</span>');
}

function walkStopRowMarkup(walk, stopIndex, summaryAfterStops, iconHtml, escape, journey = null) {
  const label = walkStopLabel(walk.stops[stopIndex]);
  return `<a class="place-walk-row" href="/walks/${encodeURIComponent(walk.id)}" data-walk-id="${escape(walk.id)}" data-walk-open="list">${iconHtml || ""}` +
    `<span class="place-walk-text"><span class="place-walk-title">On the ${escape(walk.title)}</span>` +
    `<span class="place-walk-meta">${walkCountMarkup(`Stop ${walkJourneyStopNumber(journey, stopIndex)} of ${journey && journey.length ? journey.length : walk.stops.length}`, escape)}</span><span class="place-walk-meta">${escape(summaryAfterStops)}</span>` +
    `${label ? `<span class="place-walk-label">${escape(label)}</span>` : ""}</span>` +
    `<span class="place-walk-chev" aria-hidden="true">›</span></a>`;
}

/** The walks that start in a town, in file order (a walk's `town` is the town its first stop is in). */
function walksStartingInTown(walks, townSlug) {
  return (walks || []).filter((walk) => walk.town === townSlug);
}

/** The walks that pass through a town: every walk whose `towns` names it (else, with no list, its starting town). */
function walksForTown(walks, townSlug) {
  return (walks || []).filter((walk) => (Array.isArray(walk.towns) && walk.towns.length ? walk.towns : [walk.town]).includes(townSlug));
}

/**
 * The /walks page's groups: [{ town, walks }] for each town (in the towns' own order) with at least one walk through it, a walk
 * appearing under every town it passes. A walk naming a town the file does not know sits under its starting town's group, or
 * is dropped from grouping only when that is unknown too.
 */
function walksGroupedByTown(walks, towns) {
  return (towns || [])
    .map((town) => ({ town, walks: walksForTown(walks, town.slug) }))
    .filter((group) => group.walks.length);
}

/**
 * Walks nearest start first, as [{ walk, metres }] (ties by title). `origin` is { latitude, longitude }: the reader's real
 * position when location is on, otherwise the town centre (or the forest default) the rest of Nearby measures from.
 * With `townSlug` only the walks starting in that town are listed.
 */
function walksByStartDistance(walks, origin, distanceMetres, townSlug) {
  const pool = townSlug ? walksForTown(walks, townSlug) : walks || [];
  return pool
    .map((walk) => ({ walk, metres: origin ? distanceMetres(origin.latitude, origin.longitude, walk.start.lat, walk.start.lon) : Infinity }))
    .sort((a, b) => (a.metres - b.metres) || a.walk.title.localeCompare(b.walk.title));
}

/** The /walks list's section: its heading (screen readers only) over `inner`. Shared with the generated page. */
function walksSectionMarkup(heading, inner, escape) {
  return `<section class="nearby-walks" aria-labelledby="nearbyWalksHeading"><div class="nearby-walks-head"><h3 id="nearbyWalksHeading" class="sr-only">${escape(heading)}</h3></div>${inner}</section>`;
}

/**
 * The /walks page's town headings, each over `listHtml(walks, before)` (`before` is how many walks the groups above hold), or ""
 * when no walk falls under a town. Shared with the generated page.
 */
function walksTownGroupsMarkup(walks, towns, escape, listHtml) {
  let before = 0;
  return walksGroupedByTown(walks, towns).map(({ town, walks: all }) => {
    const inTown = all.filter((walk) => !isStartOnlyWalk(walk));
    if (!inTown.length) return "";
    const html = `<section class="walks-town-group" data-walks-town="${escape(town.slug)}" aria-label="${escape(`Walks in ${town.name}`)}"><h3 class="detail-section-heading">${escape(town.name)}</h3>` +
      `${listHtml(inTown, before)}</section>`;
    before += inTown.length;
    return html;
  }).join("");
}

// One colour per walk: a fixed palette handed out by the walk's place in the walks file (routes only), so a walk is the same colour on
// its card and on the map. Light is for the light theme, dark a lifted tone for the dark map.
const WALK_COLOURS = [
  { light: "#1f5f8b", dark: "#6fb4e6" }, { light: "#b4452a", dark: "#ff8a6b" }, { light: "#6a3d9a", dark: "#b99be0" },
  { light: "#1f7a4d", dark: "#5fcf8f" }, { light: "#a8641a", dark: "#e0a15a" }, { light: "#b0306b", dark: "#ff7fb2" },
  { light: "#0f7a82", dark: "#4fd0d8" }, { light: "#7a6a00", dark: "#d6c248" }, { light: "#4a4fb0", dark: "#8f94f0" },
  { light: "#8a3b3b", dark: "#e08a8a" },
];
/** { light, dark } for a walk: the palette entry at its index among the walks that have a route (stable file order). */
function walkColourFor(walk, walks) {
  const source = walks || (typeof loadedWalks === "function" ? loadedWalks() : null) || [];
  // One id -> palette index map per walks array (it is asked per walk, per card and per map frame).
  let entry = _walkColourIndex.get(source);
  if (!entry || entry.length !== source.length) {
    const ids = new Map();
    let index = 0;
    for (const item of source) if (!isStartOnlyWalk(item) && !ids.has(item.id)) ids.set(item.id, index++);
    entry = { length: source.length, ids };
    _walkColourIndex.set(source, entry);
  }
  const index = entry.ids.get(walk.id) || 0;
  return WALK_COLOURS[index % WALK_COLOURS.length];
}
const _walkColourIndex = new WeakMap();

/** The label a stop must carry wherever its text is shown: a tradition or approximate stop is never plain fact. */
function walkStopLabel(stop) {
  return (stop && stop.locationNote) || "";
}

function walkRoutePoints(walk) {
  return walk.route && walk.route.length >= 2 ? walk.route : walk.stops.map((stop) => [stop.lon, stop.lat]);
}

/**
 * The runs of the walk's route that are drawn, each a list of [lon, lat]. A leg with no walkable route is a gap (walk.routeGaps
 * lists the route indexes that start a new run), so nothing is drawn across it; a walk with no route at all has no run and shows
 * its stops only. Never a straight line between stops.
 */
const _walkRoutePiecesMemo = new WeakMap();
function walkRoutePieces(walk) {
  if (!walk || typeof walk !== "object") return walkRoutePiecesUncached(walk);
  const route = walk.route;
  const gaps = walk.routeGaps;
  const hit = _walkRoutePiecesMemo.get(walk);
  if (hit && hit.route === route && hit.gaps === gaps && hit.routeLength === (route ? route.length : 0)) return hit.pieces;
  const pieces = walkRoutePiecesUncached(walk);
  _walkRoutePiecesMemo.set(walk, { route, gaps, routeLength: route ? route.length : 0, pieces });
  return pieces;
}
function walkRoutePiecesUncached(walk) {
  const route = walk && Array.isArray(walk.route) ? walk.route : [];
  const gaps = walk && Array.isArray(walk.routeGaps) ? walk.routeGaps : [];
  const pieces = [];
  let start = 0;
  for (const gap of [...gaps, route.length]) {
    if (gap > start) pieces.push(route.slice(start, gap));
    start = gap;
  }
  return pieces.filter((piece) => piece.length >= 2);
}

/**
 * A walk as the iPhone shell's other faces see it (the Apple Watch, spec/spec-native.md "Apple Watch"): plain data with no
 * DOM, and the one builder of it. `journey` (walkJourneyItems) puts the tree checkpoints among the stops in route order;
 * without one the stops are followed by `checkpoints` (a trail walk).
 */
function walkSnapshotOf(walk, progress, { journey = null, checkpoints = [], reachedIds = [], coins = { earned: 0, total: 0 }, now = Date.now() } = {}) {
  const entries = journey || walk.stops.map((stop, stopIndex) => ({ kind: "stop", stopIndex })).concat(checkpoints.map((cp) => ({ kind: "checkpoint", cp })));
  const storyOf = typeof walkStopArrivalStory === "function" ? walkStopArrivalStory : require("./arrival-story.js").walkStopArrivalStory;
  const items = entries.map((entry) => {
    if (entry.kind === "stop") {
      const stop = walk.stops[entry.stopIndex];
      const story = storyOf(stop);
      return { kind: "stop", stopIndex: entry.stopIndex, name: stop.name, lat: stop.lat, lon: stop.lon, reached: progress.reached.includes(entry.stopIndex), ...(story ? { story } : {}) };
    }
    return { kind: "checkpoint", name: checkpointTitleText(entry.cp), lat: entry.cp.lat, lon: entry.cp.lon, reached: reachedIds.includes(`${walk.id}#${entry.cp.order}`) };
  });
  return { v: 1, walkId: walk.id, title: walk.title, coins: { earned: coins.earned, total: coins.total, ...(coins.brought ? { brought: coins.brought } : {}) }, items, completedAt: progress.completedAt || null, updatedAt: now };
}

// --- The journey: a curated walk's stops and its tree checkpoints as ONE numbered list ----------------------------------------
// Walkers see one run of stops along the way (1..N). The real stops (data/walks.json) and the tree checkpoints
// (data/walk-checkpoints.json) are merged by where each stands along the route line.

function walkMetresBetween(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far along the route (metres from its start) each stop stands: the stop's nearest point on the route line. Stops are in walking
 * order, so each is projected onto the route from the previous stop's point onward (an out-and-back or looping route cannot send a
 * later stop back to an earlier leg). Returns [] when the walk has no usable route.
 */
const walkStopAlongCache = new WeakMap();
function walkStopAlongMetres(walk) {
  if (!walk || typeof walk !== "object") return walkStopAlongCompute(walk);
  const hit = walkStopAlongCache.get(walk);
  if (hit && hit.route === walk.route && hit.stops === walk.stops && hit.routeLength === (walk.route || []).length && hit.stopCount === (walk.stops || []).length) return hit.result;
  const result = walkStopAlongCompute(walk);
  walkStopAlongCache.set(walk, { route: walk.route, stops: walk.stops, routeLength: (walk.route || []).length, stopCount: (walk.stops || []).length, result });
  return result;
}
function walkStopAlongCompute(walk) {
  const route = walk && Array.isArray(walk.route) ? walk.route : [];
  if (route.length < 2 || !Array.isArray(walk.stops)) return [];
  const along = [0];
  for (let i = 1; i < route.length; i += 1) along.push(along[i - 1] + walkMetresBetween(route[i - 1], route[i]));
  let previous = 0;
  return walk.stops.map((stop) => {
    const lat0 = Number(stop.lat);
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const px = Number(stop.lon) * kx;
    const py = lat0 * 111320;
    let best = null;
    for (let i = 1; i < route.length; i += 1) {
      if (along[i] < previous - 0.5) continue;
      const ax = route[i - 1][0] * kx;
      const ay = route[i - 1][1] * 111320;
      const dx = route[i][0] * kx - ax;
      const dy = route[i][1] * 111320 - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (!best || d < best.d - 1e-9) best = { d, along: along[i - 1] + t * (along[i] - along[i - 1]) };
    }
    previous = Math.max(previous, best ? best.along : previous);
    return previous;
  });
}

/**
 * The one list of a curated walk: [{ kind: "stop", number, stopIndex, alongM } | { kind: "checkpoint", number, cp, alongM }], every real
 * stop and every checkpoint in order of position along the route, numbered 1..N. Ties keep the stop before the tree. A trail walk
 * (routeKind) has no stops of its own and keeps its checkpoints-only list, so it gets none; neither does a walk with no
 * checkpoints or no route (its stops are then numbered as they are).
 */
function walkJourneyItems(walk, checkpoints) {
  if (!walk || !Array.isArray(walk.stops)) return [];
  const alongs = walkStopAlongMetres(walk);
  const stops = walk.stops.map((stop, stopIndex) => ({ kind: "stop", stopIndex, alongM: alongs[stopIndex] }));
  const trees = walk.routeKind || !Array.isArray(checkpoints) ? [] : checkpoints.map((cp) => ({ kind: "checkpoint", cp, alongM: Number.isFinite(cp.alongM) ? cp.alongM : Infinity }));
  if (!alongs.length) return stops.concat(trees).map((item, index) => ({ ...item, number: index + 1 }));
  return stops.concat(trees)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.alongM - b.item.alongM || (a.item.kind === b.item.kind ? a.index - b.index : a.item.kind === "stop" ? -1 : 1))
    .map(({ item }, index) => ({ ...item, number: index + 1 }));
}

/** The journey of a curated walk that has checkpoints, else null (a trail walk, or no checkpoint data yet: the walk shows its stops alone). */
function walkJourneyOf(walk, checkpoints) {
  if (!walk || walk.routeKind || !Array.isArray(checkpoints) || !checkpoints.length) return null;
  return walkJourneyItems(walk, checkpoints);
}

/** The merged number (1..N) of a real stop in a journey, or stopIndex + 1 without one. */
function walkJourneyStopNumber(journey, stopIndex) {
  const item = journey ? journey.find((entry) => entry.kind === "stop" && entry.stopIndex === stopIndex) : null;
  return item ? item.number : stopIndex + 1;
}

/**
 * The progress bars of a stop or checkpoint panel over the journey: one bar per item (a stop opens its stop, a tree its checkpoint),
 * "Stop N of M" for each, and how many are reached. `current` is the index of the open item.
 */
function walkJourneySegments(walk, journey, progress, reachedIds, current, escapeFn) {
  const doneOf = (item) => (item.kind === "stop" ? progress.reached.includes(item.stopIndex) : reachedIds.includes(`${walk.id}#${item.cp.order}`));
  const nameOf = (item) => (item.kind === "stop" ? walk.stops[item.stopIndex].name : checkpointTitleText(item.cp));
  return {
    groupLabel: `Stops: ${journey.filter(doneOf).length} of ${journey.length} reached`,
    current,
    stepArrows: { prevDisabled: current <= 0, nextDisabled: current >= journey.length - 1 },
    items: journey.map((item) => ({
      attr: item.kind === "stop" ? `data-walk-segment="${item.stopIndex}"` : `data-walk-checkpoint="${item.cp.order}"`,
      reached: doneOf(item),
      label: `Stop ${item.number} of ${journey.length}: ${nameOf(item)}${doneOf(item) ? ", reached" : ""}`,
    })),
  };
}

/** A start marker with no route: the walk is only a point on the map (data/walks-trails.json routeKind "start-only"). */
function isStartOnlyWalk(walk) {
  return Boolean(walk) && walk.routeKind === "start-only";
}

function walkLengthKm(walk, distanceMetres) {
  if (Number.isFinite(walk.km) && walk.km > 0) return walk.km;
  // Only the drawn runs count: a leg with no walkable route is not a length, and a walk with none has no length.
  let metres = 0;
  for (const points of walkRoutePieces(walk)) {
    for (let i = 1; i < points.length; i += 1) metres += distanceMetres(points[i - 1][1], points[i - 1][0], points[i][1], points[i][0]);
  }
  return metres / 1000;
}

/** "about 45 min", "about 1 hr", "about 1 hr 10 min" (the same wording as the town page). */
function walkTimeText(km, metresPerMinute) {
  const minutes = km > 0 ? Math.max(1, Math.round((km * 1000) / metresPerMinute)) : 0;
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `about ${hours} hr${rest ? ` ${rest} min` : ""}`;
}

/** "about 30 minutes" from a source's "Approximately 30 minutes"; "" when the data gives none. */
function walkSourceDuration(walk) {
  const text = walk && typeof walk.durationText === "string" ? walk.durationText.trim() : "";
  return text ? text.replace(/^approximately\s+/i, "about ") : "";
}

/**
 * "X.X km · about N min" for a walk's length and time, never "0.0 km": a trail walk's own figures win (its km, else the distance
 * and duration the source states in words), a walk with neither says nothing rather than guess from one start marker.
 */
function walkLengthTimeText(walk, distanceMetres, metresPerMinute) {
  if (walk.routeKind) {
    const km = Number.isFinite(walk.km) && walk.km > 0 ? walk.km : 0;
    const length = km ? `${km.toFixed(1)} km` : (typeof walk.distanceText === "string" ? walk.distanceText.trim() : "");
    const time = walkSourceDuration(walk) || (km ? walkTimeText(km, metresPerMinute) : "");
    return [length, time].filter(Boolean).join(" \u00b7 ");
  }
  const km = walkLengthKm(walk, distanceMetres);
  if (!(km > 0)) return "";
  return `${km.toFixed(1)} km \u00b7 ${walkTimeText(km, metresPerMinute)}`;
}

/** "5 stops · 1.2 km · about 14 min" (a trail walk, which is its start and a source's figures: "6.4 km · about 1 hr 20 min"). */
function walkSummaryText(walk, distanceMetres, metresPerMinute, stopCount = walk.stops.length) {
  const lengthTime = walkLengthTimeText(walk, distanceMetres, metresPerMinute);
  if (walk.routeKind) return lengthTime || "Length not stated";
  const count = stopCount;
  return [`${count} ${count === 1 ? "stop" : "stops"}`, lengthTime].filter(Boolean).join(" \u00b7 ");
}

function normalisedStopName(text) {
  return String(text || "").toLowerCase().replace(/^blue plaque:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Whether a stop's name and a place's normalised name share a word of four letters or more ("Crown" in "The Crown" and
// "Crown Inn"): the renamed-duplicate case. A nameless place or an unrelated neighbour on the same spot shares none.
function sharesDistinctiveWord(stopName, normalisedPlaceName) {
  const words = new Set(normalisedPlaceName.split(" ").filter((word) => word.length >= 4));
  return normalisedStopName(stopName).split(" ").some((word) => word.length >= 4 && words.has(word));
}

/**
 * The walks a place is a stop of: [{ walk, stopIndex }] in file order. A place is a stop when it is within `toleranceMetres`
 * of the stop and shares its name (the stop's own or the data name it was built from), or when it sits on the very same
 * spot (3 m) and shares a distinctive word with it, so a renamed duplicate still matches but an unrelated neighbour does not.
 */
function walksForPlace(walks, place, placeName, distanceMetres, toleranceMetres = 30) {
  const found = [];
  const name = normalisedStopName(placeName);
  if (!place || !Number.isFinite(Number(place.latitude)) || !Number.isFinite(Number(place.longitude))) return found;
  for (const walk of walks || []) {
    walk.stops.forEach((stop, stopIndex) => {
      const metres = distanceMetres(Number(place.latitude), Number(place.longitude), stop.lat, stop.lon);
      if (!(metres <= toleranceMetres)) return;
      const sameName = [stop.name, stop.dataName].some((candidate) => candidate && normalisedStopName(candidate) === name);
      const sameSpot = metres <= 3 && name && [stop.name, stop.dataName].some((candidate) => sharesDistinctiveWord(candidate, name));
      if (sameName || sameSpot) found.push({ walk, stopIndex });
    });
  }
  return found;
}

// --- Markup ---------------------------------------------------------------------------------------------------

const WALK_THUMB_SIZE = 96;

/** A small square SVG of the walk's route (no map tiles: the thumbnail works offline), a ring on the start. */
function walkThumbnailSvg(walk) {
  const points = walkRoutePoints(walk);
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const pad = 14;
  const inner = WALK_THUMB_SIZE - pad * 2;
  const lonScale = Math.cos(((south + north) / 2) * Math.PI / 180);
  const spanX = Math.max((east - west) * lonScale, 1e-9);
  const spanY = Math.max(north - south, 1e-9);
  const scale = inner / Math.max(spanX, spanY);
  const offsetX = (WALK_THUMB_SIZE - spanX * scale) / 2;
  const offsetY = (WALK_THUMB_SIZE - spanY * scale) / 2;
  const project = ([lon, lat]) => [offsetX + (lon - west) * lonScale * scale, offsetY + (north - lat) * scale];
  const path = walkRoutePieces(walk).map((piece) => piece.map((point, index) => {
    const [x, y] = project(point);
    return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join("")).join("");
  const [startX, startY] = project(points[0]);
  return `<svg class="walk-thumb-svg" viewBox="0 0 ${WALK_THUMB_SIZE} ${WALK_THUMB_SIZE}" aria-hidden="true" focusable="false">` +
    `<rect width="${WALK_THUMB_SIZE}" height="${WALK_THUMB_SIZE}" rx="10" class="walk-thumb-bg"/>` +
    `${path ? `<path d="${path}" class="walk-thumb-route" fill="none"/>` : ""}` +
    `<circle cx="${startX.toFixed(1)}" cy="${startY.toFixed(1)}" r="4.5" class="walk-thumb-start"/></svg>`;
}

const WALK_RING_RADIUS = 18;

/** The progress ring "1/4"; complete is a full ring with "Done". Nothing before the walk is started (a card shows progress only once there is some). */
function walkProgressMarkup(progress, escape) {
  if (!progress || progress.status === "not-started") return "";
  const total = progress.total || progress.count;
  const complete = progress.status === "complete";
  const fraction = complete ? 1 : total ? Math.min(progress.count / total, 1) : 0;
  const circumference = 2 * Math.PI * WALK_RING_RADIUS;
  const label = complete ? "Done" : `${progress.count}/${total}`;
  const spoken = complete ? "Completed" : `${progress.count} of ${total} stops reached`;
  return `<span class="walk-progress walk-progress-ring${complete ? " is-complete" : ""}" role="img" aria-label="${escape(spoken)}">` +
    `<svg viewBox="0 0 44 44" aria-hidden="true" focusable="false"><circle class="walk-ring-track" cx="22" cy="22" r="${WALK_RING_RADIUS}" fill="none"/>` +
    `<circle class="walk-ring-fill" cx="22" cy="22" r="${WALK_RING_RADIUS}" fill="none" stroke-dasharray="${(circumference * fraction).toFixed(2)} ${circumference.toFixed(2)}" transform="rotate(-90 22 22)"/></svg>` +
    `<span class="walk-progress-text">${escape(label)}</span></span>`;
}

const WALK_PREVIEW_W = 320;
const WALK_PREVIEW_H = 150;
const WALK_PREVIEW_MIN_STEP = 0.8;
const WALK_PREVIEW_MARGIN = 24;
const WALK_ROAD_WIDTH = { motorway: 4, trunk: 4, primary: 3.4, secondary: 3, tertiary: 2.6, residential: 2, service: 1.4, alley: 1.1, unclassified: 1.8 };

/**
 * The large map preview on a walk card: the route over the forest, water, road and path shapes from our own data (no tiles,
 * so it works offline). `backdrop` is { forest: [ring], water: [ring], waterLines: [line], roads: [{ type, line }], paths: [line] }
 * with every point a [x, y] in the same planar world `project` ([lon, lat] -> [x, y]) gives the route; without it the card
 * shows the route alone. The frame is the route's box with a margin, widened to the preview's shape.
 */
function walkMapPreviewSvg(walk, backdrop, project) {
  const lonLat = walkRoutePoints(walk);
  const toWorld = typeof project === "function" ? project : ([lon, lat]) => [lon * Math.cos((lat * Math.PI) / 180), lat];
  const pts = lonLat.map(toWorld);
  const pieces = walkRoutePieces(walk).map((piece) => piece.map(toWorld));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  let minX = Math.min(...xs); let maxX = Math.max(...xs); let minY = Math.min(...ys); let maxY = Math.max(...ys);
  const spanX = Math.max(maxX - minX, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const aspect = WALK_PREVIEW_W / WALK_PREVIEW_H;
  let width = spanX * 1.3;
  let height = spanY * 1.3;
  if (width / height < aspect) width = height * aspect; else height = width / aspect;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  minX = cx - width / 2; maxX = cx + width / 2; minY = cy - height / 2; maxY = cy + height / 2;
  const scale = WALK_PREVIEW_W / width;
  const at = (p) => `${((p[0] - minX) * scale).toFixed(1)} ${((maxY - p[1]) * scale).toFixed(1)}`;
  const overlaps = (list) => {
    const known = list.bbox;
    if (known) return known.maxX >= minX && known.minX <= maxX && known.maxY >= minY && known.minY <= maxY;
    let lo = Infinity; let hi = -Infinity; let left = Infinity; let right = -Infinity;
    for (const p of list) { if (p[0] < left) left = p[0]; if (p[0] > right) right = p[0]; if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
    return right >= minX && left <= maxX && hi >= minY && lo <= maxY;
  };
  // A preview is 320 px wide: a point less than WALK_PREVIEW_MIN_STEP px from the last one kept draws nothing a reader can see, so the
  // backdrop's thousands of map points collapse to the few that shape each line (the last point is always kept, so a line still ends where it did).
  const pathOf = (list, close, decimals = 0) => {
    let d = ""; let kx = NaN; let ky = NaN; let heldSide = 0; let held = null;
    for (let i = 0; i < list.length; i++) {
      const x = (list[i][0] - minX) * scale; const y = (maxY - list[i][1]) * scale;
      const last = i === list.length - 1;
      // A run of points all well beyond the same edge of the card is outside the picture whatever it does: only the run's ends are kept.
      const side = (x < -WALK_PREVIEW_MARGIN ? 1 : x > WALK_PREVIEW_W + WALK_PREVIEW_MARGIN ? 2 : 0) | (y < -WALK_PREVIEW_MARGIN ? 4 : y > WALK_PREVIEW_H + WALK_PREVIEW_MARGIN ? 8 : 0);
      if (side && side === heldSide && !last) { held = [x, y]; continue; }
      if (held && held !== null) { d += `L${held[0].toFixed(decimals)} ${held[1].toFixed(decimals)}`; kx = held[0]; ky = held[1]; held = null; }
      heldSide = side;
      if (i && !last && Math.abs(x - kx) < WALK_PREVIEW_MIN_STEP && Math.abs(y - ky) < WALK_PREVIEW_MIN_STEP) continue;
      d += `${i ? "L" : "M"}${x.toFixed(decimals)} ${y.toFixed(decimals)}`; kx = x; ky = y;
    }
    return d + (close ? "Z" : "");
  };
  const limit = (list, max) => (list.length > max ? list.slice(0, max) : list);
  const b = backdrop || {};
  let back = "";
  // One <path> per kind of backdrop (roads: per width), not one per feature: a walks list of 55 cards used to put ~20,000 path
  // elements in the page, which is what made opening it slow. Same fills and strokes, so the card looks the same.
  const merged = (cls, list, close, attrs = "") => (list.length ? `<path class="${cls}"${attrs} d="${list.map((line) => pathOf(line, close)).join("")}"${close ? "" : ' fill="none"'}/>` : "");
  back += merged("walk-map-forest", limit((b.forest || []).filter(overlaps), 40), true);
  back += merged("walk-map-water", limit((b.water || []).filter(overlaps), 40), true);
  back += merged("walk-map-stream", limit((b.waterLines || []).filter(overlaps), 40), false);
  back += merged("walk-map-path", limit((b.paths || []).filter(overlaps), 120), false);
  const roadsByWidth = new Map();
  for (const road of limit((b.roads || []).filter((r) => overlaps(r.line)), 160)) {
    const width = WALK_ROAD_WIDTH[road.type] || 1.8;
    if (!roadsByWidth.has(width)) roadsByWidth.set(width, []);
    roadsByWidth.get(width).push(road.line);
  }
  for (const [width, lines] of roadsByWidth) back += merged("walk-map-road", lines, false, ` stroke-width="${width}"`);
  const routeD = pieces.map((piece) => pathOf(piece, false, 1)).join("");
  const [startX, startY] = at(pts[0]).split(" ");
  const [endX, endY] = at(pts[pts.length - 1]).split(" ");
  return `<svg class="walk-map-svg" viewBox="0 0 ${WALK_PREVIEW_W} ${WALK_PREVIEW_H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">` +
    `<rect width="${WALK_PREVIEW_W}" height="${WALK_PREVIEW_H}" class="walk-map-ground"/><g class="walk-map-back">${back}</g>` +
    `${pieces.length ? `<path d="${routeD}" class="walk-map-route-casing" fill="none"/><path d="${routeD}" class="walk-map-route" fill="none"/>` : ""}` +
    `<circle cx="${endX}" cy="${endY}" r="4" class="walk-map-end"/><circle cx="${startX}" cy="${startY}" r="4" class="walk-map-start"/></svg>`;
}

// What a card's entrance (css .walk-list > li.is-waiting / .is-entering) adds to its map, and takes off again.
let walkEntranceMasks = 0;

// The route is revealed through a mask (its own strokes are non-scaling, so dashes on them would measure in screen pixels), and a
// dot rides the head of the draw. Each drawn piece of the route is its own path, with its share of the whole drawn length, so both
// run start to end piece by piece and the dot jumps a gap (css walk-route-draw / walk-walker).
function prepareWalkRoute(card) {
  const lines = card.querySelectorAll(".walk-map-route-casing, .walk-map-route");
  if (!lines.length) return;
  const svg = lines[0].ownerSVGElement;
  const make = (tag, attrs) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    return el;
  };
  const id = `walk-draw-${++walkEntranceMasks}`;
  const box = svg.viewBox.baseVal;
  const pieces = lines[0].getAttribute("d").split("M").filter(Boolean).map((piece) => {
    const points = piece.split("L").map((pair) => pair.trim().split(" ").map(Number));
    const length = points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
    return { d: `M${piece}`, length };
  }).filter((piece) => piece.length > 0);
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  // One path per piece, all of one class.
  const along = (attrs) => {
    let from = 0;
    return pieces.map(({ d, length }) => {
      const path = make("path", { d, pathLength: length / total, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", ...attrs });
      path.style.setProperty("--walk-from", from / total);
      from += length;
      return path;
    });
  };
  const mask = make("mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: box.width, height: box.height });
  mask.append(...along({ class: "walk-map-draw", stroke: "white", "stroke-width": 14 }));
  const walker = make("g", { class: "walk-walker" });
  walker.append(...["walk-walker-halo", "walk-walker-rim", "walk-walker-core"].flatMap((name) => along({ class: name })));
  svg.append(mask, walker);
  for (const line of lines) line.setAttribute("mask", `url(#${id})`);
}

function unholdWalkCard(card) {
  card.classList.remove("is-waiting", "is-entering");
  card.querySelectorAll(".walk-map-svg mask, .walk-walker").forEach((el) => el.remove());
  card.querySelectorAll("[mask]").forEach((line) => line.removeAttribute("mask"));
}

/**
 * One walk card, full width: a large map preview with the walk's icon sitting on it, then the title, "N stops · X.X km · about
 * N min", its difficulty and coin chips, and the progress. A button, so the whole card is the target. `summary` is
 * walkSummaryText, `progress` is progressFor; `extra` is { iconHtml, backdrop, project, checkpointCoins, coinHtml }; the coin chip shows only when checkpointCoins > 0.
 */
/** A decorative registry icon (spec-icons.md "Drawing an icon") at a fixed rendered size. */
function walkIconImg(name, className, size) {
  const src = typeof iconPath === "function" && iconPath(name) ? iconPath(name) : `data/icons/${name}.png`;
  return `<img class="${className}" src="${src}" width="${size}" height="${size}" alt="" aria-hidden="true">`;
}

/** The registry mountain icon in front of a difficulty chip (class .walk-difficulty-icon). */
function walkDifficultyIconSvg() {
  return walkIconImg("difficulty-mountain", "walk-difficulty-icon", 20);
}

/**
 * The places a walk goes through. On the walk page (`heading: true` with a `tile` builder) a list of standard place tiles; in the stop and checkpoint panels ONE tidy row of big town shields, each a link to that town's page (named "<Town> town page") with
 * the town's name small beneath it. It ends the walk page (with a small "Places" heading, `heading: true`) and is pinned at the very
 * bottom of every stop and checkpoint panel (no heading). A town with no shield is a name-only link; a place with no page is a plain,
 * non-link item.
 */
function walkPlacesMarkup(towns, escape, { heading = false, tile = null } = {}) {
  if (!Array.isArray(towns) || !towns.length) return "";
  if (heading && typeof tile === "function") {
    // The walk page: the standard place tile (`tile(town)`, the shared town row) in the same list as Neighbouring places.
    return `<section class="walk-places" aria-labelledby="walk-places-heading"><h3 class="detail-section-heading" id="walk-places-heading">Places</h3><ul class="nearest-list related-cards">` +
      towns.map((town) => `<li>${tile(town)}</li>`).join("") + `</ul></section>`;
  }
  const headingId = heading ? "walk-places-heading" : "walk-places-heading-panel";
  return `<section class="walk-places${heading ? "" : " walk-places--panel"}" aria-labelledby="${headingId}"><h3 class="detail-section-heading" id="${headingId}">Places</h3><ul class="walk-places-row">` +
    towns.map((town) => {
      const tag = town.href ? "a" : "div";
      return `<li><${tag} class="walk-place-item${town.href ? "" : " walk-place-static"}"${town.href ? ` href="${escape(town.href)}" aria-label="${escape(town.name)} town page"` : ""}>` +
        `${town.iconHtml ? `<span class="walk-place-shield" aria-hidden="true">${town.iconHtml}</span>` : ""}` +
        `<span class="walk-place-name">${escape(town.name)}</span></${tag}></li>`;
    }).join("") + `</ul></section>`;
}

/** One walk's two piles of coins in words: "3 coins earned · 5 more to earn", or "" when none is earned yet (the chip shows the total). */
function walkCardCoinLine(earned, total) {
  const got = Math.max(0, Math.min(Number(earned) || 0, total));
  if (got === 0) return ""; // the coin +N chip already says what can be earned; no sentence
  if (got >= total) return `All ${walkCoinsPhrase(total)} earned`;
  return `${walkCoinsPhrase(got)} earned \u00b7 ${total - got} more to earn`;
}

function walkCardMarkup(walk, progress, summary, escape, extra = {}) {
  // A list tile names no places: its chips are the difficulty and the coin total (the walk page shows the town shields).
  // The difficulty and the coin total are the walk page's chips (.walk-chip: icon, then label).
  const chipBadge = (html) => `<span class="walk-chip-icon" aria-hidden="true">${html}</span>`;
  const coinTotal = Number(extra.coinTotal) || 0;
  const chips = (walk.difficulty ? `<span class="walk-chip walk-chip--ready walk-card-difficulty">${chipBadge(walkDifficultyIconSvg())}<span class="walk-chip-values">${escape(walk.difficulty)}</span></span>` : "") +
    (extra.coinIconHtml ? walkCoinChipHtml({ total: coinTotal, earned: extra.coinsEarned, coinIconHtml: extra.coinIconHtml, className: "walk-card-coin-total" }) : "");
  const coinLine = coinTotal > 0 && walkCardCoinLine(extra.coinsEarned, coinTotal) ? `<span class="walk-card-meta walk-card-coin-line">${escape(walkCardCoinLine(extra.coinsEarned, coinTotal))}</span>` : "";
  // The generated /walks page prints no coins: it holds the chip row's place, so the app's own card is no taller.
  const chipRow = chips ? `<span class="walk-card-chips">${chips}</span>`
    : extra.reserveChips ? `<span class="walk-card-chips is-reserved" aria-hidden="true"><span class="walk-chip walk-chip--ready"><span class="walk-chip-values">&nbsp;</span></span></span>` : "";
  const ring = walkProgressMarkup(progress, escape);
  const colour = extra.colour ? ` style="--walk-colour:${escape(extra.colour.light)};--walk-colour-dark:${escape(extra.colour.dark)}"` : "";
  const indexAttr = Number.isInteger(extra.index) ? ` style="--walk-index:${extra.index}"` : "";
  return `<li${indexAttr}><button class="walk-card" type="button" data-walk-id="${escape(walk.id)}"${colour}>` +
    `<span class="walk-card-map">${walkMapPreviewSvg(walk, extra.backdrop, extra.project)}` +
    `${ring ? `<span class="walk-card-progress">${ring}</span>` : ""}` +
    `${extra.iconHtml ? `<span class="walk-card-icon" aria-hidden="true">${extra.iconHtml}</span>` : ""}</span>` +
    `<span class="walk-card-foot">` +
    `<span class="walk-card-body"><span class="walk-card-title">${escape(walk.title)}</span>` +
    `<span class="walk-card-meta">${walkSummaryMarkup(summary, escape)}</span>${coinLine}${chipRow}</span></span></button></li>`;
}

// The overview rebuilds its walk cards on every render and every GPS fix, and each card's route preview is an SVG built from
// hundreds of backdrop points. A card is rebuilt only when what it shows changes: one remembered card per walk, valid for the same
// walk object, progress, summary, town names, icon and `extra.backdropKey` (the map data behind its preview). `extra.backdrop`
// may be a function so a hit never even gathers the backdrop.
const walkCardMemo = new Map();
function walkCardMarkupMemoised(walk, progress, summary, escape, extra = {}) {
  const key = [
    extra.backdropKey == null ? "" : extra.backdropKey,
    progress ? `${progress.status}/${progress.count}/${progress.total}/${(progress.reached || []).join(",")}` : "",
    summary,
    extra.iconHtml || "",
    extra.coinTotal || 0,
    extra.coinsEarned || 0,
    extra.coinIconHtml || "",
    extra.colour ? extra.colour.light : "",
  ].join("\u0002");
  const hit = walkCardMemo.get(walk.id);
  if (hit && hit.walk === walk && hit.escape === escape && hit.key === key) return hit.markup;
  const backdrop = typeof extra.backdrop === "function" ? extra.backdrop() : extra.backdrop;
  const markup = walkCardMarkup(walk, progress, summary, escape, { ...extra, backdrop });
  walkCardMemo.set(walk.id, { walk, escape, key, markup });
  return markup;
}

// --- Walks as quests (the walk screen, the stop panel, completion, the score view, sharing) -------------------------------
// Every walk is a quest: it earns coins (the walk's own `coins` in data/walks.json, which publicWalk() strips from every public
// page) and a progress ring. Coins here are kept on this device with the progress; they are shown in the app only.

/** "10 coins", "1 coin": the points currency's own wording when js/points-currency.js is loaded, else the plain word. */
function walkCoinsPhrase(n) {
  return typeof pointsCurrencyPhrase === "function" ? pointsCurrencyPhrase(n) : `${n} ${Number(n) === 1 ? "coin" : "coins"}`;
}

/** The first stop not yet reached after `fromIndex`, wrapping to the start; null when every stop is reached. */
function walkNextStopIndex(walk, progress, fromIndex = -1) {
  const total = walk.stops.length;
  for (let step = 1; step <= total; step += 1) {
    const index = (((fromIndex + step) % total) + total) % total;
    if (!progress.reached.includes(index)) return index;
  }
  return null;
}

/** The next walk to offer once this one is done: an unfinished walk in the same town after it (wrapping), else any unfinished walk, else null. */
function nextWalkAfter(walks, walk, progressOf) {
  // A start-only or trail walk has no quest to carry on with (no stops to check in at), so it is never offered as the next one.
  const others = (walks || []).filter((candidate) => candidate.id !== walk.id && !candidate.routeKind && progressOf(candidate).status !== "complete");
  const here = others.filter((candidate) => candidate.town === walk.town);
  const position = (walks || []).findIndex((candidate) => candidate.id === walk.id);
  const after = here.find((candidate) => (walks || []).indexOf(candidate) > position);
  return after || here[0] || others[0] || null;
}

/** "Walk · History · Loughton". */
function walkKickerText(walk, townName) {
  const tag = walk.tag ? walk.tag.charAt(0).toUpperCase() + walk.tag.slice(1) : "";
  return ["Walk", tag, townName].filter(Boolean).join(" · ");
}

/** The "\u2039 Walks" back pill in a walk's header (the same pill a town page uses): a plain link to the Walks list, opened in place by js/nav.js. */
function walksCrumbMarkup(escape) {
  return `<div class="town-crumb town-crumb-quiet" data-crumb-stacked><a class="town-crumb-link" href="/walks" aria-label="Back to Walks"><span aria-hidden="true">\u2039 ${escape("Walks")}</span></a></div>`;
}

function walkLabelMarkup(stop, escape) {
  const label = walkStopLabel(stop);
  return label ? `<span class="walk-stop-label">${escape(label)}</span>` : "";
}

/** What a walk can still earn, in the one earn format (the coin, then "+N": pointsCurrencyEarnHtml). `coinIconHtml` is the walk's own coin picture. */
function walkEarnHtml(n, coinIconHtml = "", options = {}) {
  if (typeof pointsCurrencyEarnHtml === "function") return pointsCurrencyEarnHtml(n, { ...options, coinHtml: coinIconHtml ? `<span class="walk-coin-icon" aria-hidden="true">${coinIconHtml}</span>` : "" });
  return `<span class="points-earn" role="img" aria-label="earn ${n} ${Number(n) === 1 ? "coin" : "coins"}">${coinIconHtml ? `<span class="walk-coin-icon" aria-hidden="true">${coinIconHtml}</span>` : ""}+${n}</span>`;
}

/**
 * The one coin chip (design system "Coin chip"): the coin, then "+N" for what a walk or checkpoint can earn, or "E of N" once some is earned.
 * Looks the same everywhere; `total` is what it is worth, `earned` what the walker already has. Nothing when total is 0.
 * `className` only adds a hook for the caller's tests and layout, never styling.
 */
function walkCoinChipHtml({ total = 0, earned = 0, coinIconHtml = "", className = "", tag = "span" } = {}) {
  const n = Math.max(0, Math.floor(Number(total) || 0));
  if (n === 0) return "";
  const got = Math.max(0, Math.min(Math.floor(Number(earned) || 0), n));
  const text = got > 0 ? `${got} of ${n}` : `+${n}`;
  return `<${tag} class="walk-chip walk-chip--ready walk-coin-chip${className ? ` ${className}` : ""}"><span class="walk-chip-values">${walkCoinStateMarkup(got >= n ? "earned" : "pending", coinIconHtml)}<span class="walk-coin-total-text">${text}</span></span></${tag}>`;
}

function walkCoinIconMarkup(coinIconHtml) {
  return coinIconHtml ? `<span class="walk-coin-icon" aria-hidden="true">${coinIconHtml}</span>` : `<span class="walk-coin-icon walk-coin-dot" aria-hidden="true"></span>`;
}

// The waymark picture, held decoded in memory once a stop badge has been drawn: a screen that draws its badges again (Back from a stop)
// then finds it ready the moment its <img> is inserted, instead of re-fetching or re-decoding it on a slow device.
const WALK_STOP_BADGE_SRC = "data/icons/walk-stops/round-waymark.png";
let walkStopBadgeKeep = null;
function keepWalkStopBadgeLoaded() {
  if (walkStopBadgeKeep || typeof Image !== "function") return;
  walkStopBadgeKeep = new Image();
  walkStopBadgeKeep.decoding = "sync";
  walkStopBadgeKeep.src = WALK_STOP_BADGE_SRC;
}

/** A compact weathered round waymark. The plaque is image-led; the number stays live text so every stop can be generated. */
function walkStopBadgeMarkup(stopNumber, reached, escape, className, loading = "lazy", justReached = false) {
  keepWalkStopBadgeLoaded();
  const number = String(stopNumber);
  const stopIndex = Math.max(1, Number.parseInt(number, 10) || 1) - 1;
  const tilt = (stopIndex % 7) + 1;
  const groundVariants = [
    "--walk-ground-size: 96%; --walk-ground-position: 8%; --walk-ground-offset: -1%; --walk-ground-rotation: -1deg",
    "--walk-ground-size: 104%; --walk-ground-position: 100%; --walk-ground-offset: 1%; --walk-ground-rotation: .7deg",
    "--walk-ground-size: 98%; --walk-ground-position: 50%; --walk-ground-offset: 0%; --walk-ground-rotation: 0deg",
    "--walk-ground-size: 94%; --walk-ground-position: 76%; --walk-ground-offset: 1%; --walk-ground-rotation: -1.2deg",
  ];
  const ground = groundVariants[stopIndex % groundVariants.length];
  const classes = [
    className,
    number.length > 1 ? "is-double-digit" : "",
    reached ? "is-reached" : "",
    justReached ? "is-just-reached" : "",
    `walk-stop-tilt-${tilt}`,
  ].filter(Boolean).join(" ");
  const label = reached ? "Stop " + number + ", reached" : "Stop " + number;
  const rewardBurst = justReached
    ? '<span class="walk-stop-reward-burst" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>'
    : "";
  return `<span class="${classes}" style="${ground}" role="img" aria-label="${escape(label)}">` +
    `<img src="${WALK_STOP_BADGE_SRC}" alt="" width="256" height="256" loading="${loading}" decoding="sync">` +
    `<span class="walk-stop-number" aria-hidden="true">${escape(number)}</span>` +
    `<span class="walk-stop-ground" aria-hidden="true"></span>` +
    (reached ? '<span class="walk-stop-check" aria-hidden="true">✓</span>' : "") + rewardBurst + "</span>";
}

/**
 * What a trail walk (an official route or a start marker, data/walks-trails.json) shows in the body of its screen: its terrain,
 * highlights and any route note. "" when it has none, or for a walk with stops of its own. The start and the status are not repeated
 * here (the start is the first stop; the credit says "Start marker only"); the credit and links are trailCreditMarkup, last in the panel.
 */
function trailWalkBodyMarkup(walk, escape) {
  if (!walk.routeKind) return "";
  const inner = `${walk.terrain ? `<p class="walk-trail-terrain">${escape(walk.terrain)}</p>` : ""}` +
    `${walk.routeNote ? `<p class="walk-trail-route-note">${escape(walk.routeNote)}</p>` : ""}`;
  return inner ? `<div class="walk-trail">${inner}</div>` : "";
}

/**
 * The licence credit (for example "Route from OpenStreetMap, ODbL ... \u00a9 OpenStreetMap contributors") and the shared Sources block
 * for a trail walk: required attribution, so it always sits at the very bottom of the walk's panel. "" for a walk with no `attribution`; a curated walk with one shows the same note.
 */
function trailCreditMarkup(walk, escape) {
  if (!walk.routeKind) {
    // A curated walk with an `attribution` object shows the same quiet source note, and its links when it has them.
    const own = walk.attribution && typeof walk.attribution === "object" ? walk.attribution : null;
    if (!own || !own.text) return "";
    const ownLinks = Array.isArray(own.sourceLinks) ? own.sourceLinks.filter((href) => /^https:\/\//.test(href)) : [];
    const buildOwn = typeof sourcesSectionHtml === "function" ? sourcesSectionHtml : require("./shared.js").sourcesSectionHtml;
    const ownRows = ownLinks.map((href, index) => ({ url: href, title: index ? "More about the walk" : "Walk source" }));
    return `<div class="walk-trail-credit"><p class="source-note">${escape(own.text)}</p>${ownRows.length ? buildOwn(ownRows, { heading: "Sources", kind: "sources", level: 3 }) : ""}</div>`;
  }
  const links = walk.attribution && Array.isArray(walk.attribution.sourceLinks) ? walk.attribution.sourceLinks.filter((href) => /^https:\/\//.test(href)) : [];
  const assets = Array.isArray(walk.sourceAssets) ? walk.sourceAssets.filter((asset) => asset && /^https:\/\//.test(asset.url) && asset.label) : [];
  const build = typeof sourcesSectionHtml === "function" ? sourcesSectionHtml : require("./shared.js").sourcesSectionHtml;
  const rows = links.map((href, index) => ({ url: href, title: index ? "More about the route" : "Route source" })).concat(assets.map((asset) => ({ url: asset.url, title: asset.label })));
  const sourcesMarkup = build(rows, { heading: "Sources", kind: "sources", level: 3 });
  const assetNote = assets.length ? `<p class="source-note">Link only; owned by the publisher</p>` : "";
  const credit = walk.attribution && walk.attribution.text ? `<p class="source-note">${escape(walk.attribution.text)}</p>` : "";
  return `<div class="walk-trail-credit">${credit}${sourcesMarkup}${assetNote}</div>`;
}

/** A trail walk's body and its credit together (the credit is placed last by walkDetailMarkup). */
function trailWalkMarkup(walk, escape) {
  return trailWalkBodyMarkup(walk, escape) + trailCreditMarkup(walk, escape);
}

/** The registry icon for a walk figure (stops, distance or time), a PNG from data/icons. */
function walkStatIconSvg(label) {
  const name = /^Stops?$/.test(label) ? "walk-stat-stops" : label === "Distance" ? "walk-stat-distance" : "walk-stat-time";
  return walkIconImg(name, "walk-stat-icon", 22);
}

/**
 * The three figures at the top of a walk's screen, [{ label, value }]: Stops, Distance, Time. A trail walk shows only the figures
 * its source gives (no stop count of its own); a walk with none shows no tiles.
 */
function walkStatTiles(walk, distanceMetres, metresPerMinute, stopCount = walk.stops.length) {
  const tiles = [];
  if (!walk.routeKind) tiles.push({ label: stopCount === 1 ? "Stop" : "Stops", value: String(stopCount) });
  const [length, time] = walkLengthTimeText(walk, distanceMetres, metresPerMinute).split(" \u00b7 ");
  if (length) tiles.push({ label: "Distance", value: length.replace(/ km$/, " km") });
  if (time) tiles.push({ label: "Time", value: time.replace(/^about /, "") });
  return tiles;
}

/**
 * The walk's own screen (below the header): "N stops · X km", the one gold coins badge, the walk's note, how to get to the start,
 * the stops (each a button that opens the stop panel), and Start / Continue (or, once done, Start again). Coins appear once.
 */
function walkDetailMarkup({ walk, progress, summary, startLine, coinIconHtml, checkpointCoinTotal = 0, checkpointCoinsEarned: coinsEarned = 0, stats, shareIconHtml = "", startIconHtml = "", checkpointsHtml = "", filterChipsHtml = "", partOfHtml = "", nearbyHtml = "", otherWalksHtml = "", justReachedStopIndex = null, journey = null, recordingHtml = "", lockRowHtml = "", earnedIds = [] }, escape) {
  const complete = progress.status === "complete";
  // The one coin figure: the veteran-tree checkpoints that pay a coin (walkCheckpointCoinTotal), the same number the walk's tile shows.
  let badge = "";
  // The difficulty and the coin figure are the place page's square-cornered stat chip (.walk-chip), side by side in one row.
  const hasStats = Array.isArray(stats) && stats.length;
  const difficultyTag = hasStats ? "li" : "span";
  const difficultyChip = walk.difficulty ? `<${difficultyTag} class="walk-chip walk-chip--ready walk-difficulty-chip">${walkDifficultyIconSvg()}<span class="walk-chip-values">${escape(walk.difficulty)}</span></${difficultyTag}>` : "";
  // With the figures row the coin chip is its last tile (one row of chips); without it the chip keeps the difficulty row.
  const coinChipOptions = { total: checkpointCoinTotal, earned: coinsEarned, coinIconHtml, className: "walk-coins-badge" };
  const statsCoinTile = hasStats ? walkCoinChipHtml({ ...coinChipOptions, tag: "li" }) : "";
  badge = hasStats ? "" : walkCoinChipHtml(coinChipOptions);
  const stopRow = (index, number, position) => {
    const stop = walk.stops[index];
    const reached = progress.reached.includes(index);
    const justReached = justReachedStopIndex === index;
    return `<li class="walk-stop-item" style="--walk-index:${position}"><button class="nearest-item walk-stop-row${reached ? " is-reached" : ""}${justReached ? " is-just-reached" : ""}" type="button" data-walk-stop="${index}">` +
      `${walkStopBadgeMarkup(number, reached, escape, "walk-stop-num", "eager", justReached)}` +
      `<span class="walk-stop-text nearest-content"><span class="walk-stop-name nearest-name">${escape(stop.name)}</span>` +
      `${stop.fact ? `<span class="walk-stop-fact nearest-meta">${escape(walkStopDescription(stop))}</span>` : stop.address ? `<span class="walk-stop-fact nearest-meta">${escape(stop.address)}</span>` : ""}` +
      `${walkLabelMarkup(stop, escape)}${walkTreeStopCoinMarkup(walk, index, earnedIds, coinIconHtml)}${reached ? `<span class="walk-stop-done">Reached</span>` : ""}</span></button></li>`;
  };
  // A curated walk with tree checkpoints is one list: stops and trees in order along the route, numbered 1..N (walkJourneyItems).
  const stops = journey && journey.items.length
    ? journey.items.map((item, position) => (item.kind === "stop"
      ? stopRow(item.stopIndex, item.number, position)
      : walkCheckpointRowMarkup(walk, item.cp, item.number, journey.reachedIds || [], escape, coinIconHtml, { justReachedIds: journey.justReachedIds || [], earnedIds: journey.earnedIds || [], position }))).join("")
    : walk.stops.map((stop, index) => stopRow(index, index + 1, index)).join("");
  const trail = walk.routeKind ? trailWalkBodyMarkup(walk, escape) || " " : "";
  // A trail walk's credit sits ahead of the other walks; a curated walk's source note closes the page, so its place tiles stay directly above the other walks.
  const credit = trailCreditMarkup(walk, escape);
  const primary = complete
    ? `<button class="button walk-btn walk-btn-primary" type="button" data-walk-restart><span class="walk-btn-icon-slot" aria-hidden="true">\u21bb</span><span>Start again</span></button>`
    : `<button class="button walk-btn walk-btn-primary" type="button" data-walk-start><span class="walk-btn-icon-slot" aria-hidden="true">${startIconHtml || walkIconImg("walk-start-large", "walk-start-icon", 32)}</span><span>${progress.count ? "Continue the walk" : "Start the walk"}</span></button>`;
  // The figures sit as tiles (the caller's `stats`; the plain summary line without them), and every chip (difficulty, coins) follows them, with Start
  // directly below the chips (a little more space above it).
  const figures = Array.isArray(stats) && stats.length
    ? `<ul class="walk-stats${walk.difficulty ? " walk-stats--tight" : ""}" aria-label="Walk figures">${stats.map((tile) => `<li class="walk-stat walk-chip walk-chip--ready" data-walk-stat="${escape(tile.label.toLowerCase())}">${walkStatIconSvg(tile.label)}<span class="walk-stat-text">${/^Stops?$/.test(tile.label) ? `<strong>${escape(tile.value)}</strong> ${escape(tile.label.toLowerCase())}` : `<span class="sr-only">${escape(tile.label)}: </span><strong>${escape(tile.value)}</strong>`}</span></li>`).join("")}${hasStats ? difficultyChip : ""}${statsCoinTile}</ul>`
    : `<p class="walk-detail-summary">${walkSummaryMarkup(summary, escape)}</p>`;
  return `<article class="walk-detail">${filterChipsHtml || ""}${figures}` +
    `${!hasStats && (difficultyChip || badge) ? `<div class="detail-top-row walk-detail-chips">${difficultyChip}${badge}</div>` : ""}<div class="walk-actions walk-detail-actions">${primary}</div>${recordingHtml}${lockRowHtml}` +
    // The coin sentence is added here, not stored in the note: public walk pages print the note and never mention coins.
    `${walk.note ? `<p class="walk-detail-note">${escape(walk.note)}${walk.stops.some((stop) => stop.tree) ? " Verify a tree to earn its walk coin." : ""}</p>` : ""}` +
    // "Getting to the start" (walkStartCardMarkup) is hidden for now; the data and builder stay so it can return.
    `${trail ? `${checkpointsHtml || ""}${trail.trim()}` : `${walkStopsSectionMarkup(`<ul class="nearest-list related-cards walk-stops">${stops}</ul>`)}${journey && journey.items.length ? "" : checkpointsHtml || ""}`}${nearbyHtml || ""}${partOfHtml || ""}${walk.routeKind ? credit : ""}${otherWalksHtml || ""}${walk.routeKind ? "" : credit}</article>`;
}

// The "Did you know" line of a checkpoint's panel: only real content, never filler. A veteran tree gives its Latin name and its
// recorded girth (never an invented age). A bend, the start, the end or a far point has nothing to add, so it returns "" and the
// panel shows no fact box at all.
function checkpointFactText(cp) {
  const feature = (cp && cp.feature) || {};
  if (feature.type !== "veteran-tree") return "";
  const parts = [];
  if (feature.name && feature.latin) parts.push(`${feature.latin}.`);
  const girth = Number(feature.girthMetres);
  if (Number.isFinite(girth) && girth > 0) parts.push(`This tree has a girth of ${girth} m.`);
  return parts.join(" ");
}

// The one line under a checkpoint's name in the list: a veteran tree's Latin name, nothing for a bend or landmark.
function checkpointSublineText(cp) {
  const feature = (cp && cp.feature) || {};
  return feature.type === "veteran-tree" && feature.name && feature.latin ? String(feature.latin) : "";
}

function checkpointTitleText(cp) {
  const feature = cp.feature || {};
  if (feature.name) return feature.name;
  if (feature.type === "veteran-tree") return "Veteran tree";
  if (feature.type === "corner") return `Checkpoint ${cp.order}`;
  return "Landmark";
}

/**
 * A tree stop (stop.tree, a register record number) as the coin rules see it: a veteran-tree checkpoint with the order "stop-<index>",
 * so its coin is earned, counted and totalled exactly like any other checkpoint's. null for any other stop.
 */
function walkTreeStopCheckpoint(walk, stopIndex) {
  const stop = walk && walk.stops && walk.stops[stopIndex];
  if (!stop || !stop.tree) return null;
  return { walk: walk.id, order: `stop-${stopIndex}`, lat: stop.lat, lon: stop.lon, feature: { type: "veteran-tree", recordNumber: stop.tree } };
}

/** Everything on a walk that can pay a coin: its checkpoints (`checkpoints`) and its tree stops. */
function walkCoinCheckpoints(walk, checkpoints) {
  const trees = ((walk && walk.stops) || []).map((stop, index) => walkTreeStopCheckpoint(walk, index)).filter(Boolean);
  return (checkpoints || []).concat(trees);
}

// The coin beside a tree stop: "+1" until its tree is verified, then the earned coin; "" for any other stop.
function walkTreeStopCoinMarkup(walk, stopIndex, earnedIds, coinIconHtml) {
  const cp = walkTreeStopCheckpoint(walk, stopIndex);
  if (!cp) return "";
  return earnedIds.includes(`${walk.id}#${cp.order}`)
    ? walkCoinStateMarkup("earned", coinIconHtml)
    : walkCoinChipHtml({ total: 1, coinIconHtml, className: "walk-checkpoint-reward walk-coin-chip--bare" });
}

// A checkpoint's own panel, opened by a tap on its row: its number and name, then the same yellow "Did you know" box a stop shows.
// A checkpoint earns its coin only when it is a veteran tree with a register record (the one a walker can verify).
function checkpointEarnsCoin(cp) {
  return !!(cp && cp.feature && cp.feature.type === "veteran-tree" && cp.feature.recordNumber);
}

/**
 * A checkpoint's coin is paid by the server for verifying its tree, not for standing at the checkpoint (the register tree can be
 * further than the 10 m tick). So it counts as earned only when this device's community log holds a near, unfailed VERIFIED report
 * for tree:<recordNumber>. `local` is that log (communityReadLocal()); returns the ids ("walk#order") of the checkpoints it covers.
 */
function checkpointEarnedIds(checkpoints, local) {
  if (!Array.isArray(checkpoints) || !local || typeof local !== "object") return [];
  return checkpoints.filter((cp) => {
    if (!checkpointEarnsCoin(cp)) return false;
    const entry = local[`tree:${cp.feature.recordNumber}`];
    return !!entry && (entry.status === "VERIFIED" || entry.status === "VERIFIED_OFFSET") && !entry.far && !entry.failed;
  }).map((cp) => `${cp.walk}#${cp.order}`);
}

// The coins a walker has earned from checkpoints on this walk: one per coin checkpoint whose tree they verified (`earnedIds`, see checkpointEarnedIds).
function checkpointCoinsEarned(checkpoints, earnedIds, walkId) {
  if (!Array.isArray(checkpoints)) return 0;
  return checkpoints.filter((cp) => checkpointEarnsCoin(cp) && (earnedIds || []).includes(walkId + "#" + cp.order)).length;
}

/** How many coins a walk's checkpoints can pay in all (the most checkpointCoinsEarned can count): the tile and the stage page both show this one number. */
function walkCheckpointCoinTotal(checkpoints) {
  return Array.isArray(checkpoints) ? checkpoints.filter(checkpointEarnsCoin).length : 0;
}

/**
 * The one coin convention: a coin with a tick is earned, a coin alone is still to earn (pending), no coin means the checkpoint cannot earn one.
 * `state` is "earned" | "pending" | "none". The label is for screen readers; the coin and tick are decorative.
 */
function walkCoinStateMarkup(state, coinIconHtml = "") {
  if (state !== "earned" && state !== "pending") return "";
  const tick = state === "earned" ? '<svg class="walk-coin-tick" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 6.4 5 8.9l4.5-5.3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : "";
  return `<span class="walk-coin-state is-${state}" role="img" aria-label="${state === "earned" ? "Coin earned" : "Coin pending"}">${walkCoinIconMarkup(coinIconHtml)}${tick}</span>`;
}

/** The coin state of one checkpoint: "none" when it cannot earn a coin, else "earned" once its tree is verified, otherwise "pending" (reaching it alone pays nothing). */
function checkpointCoinState(cp, earned) {
  return !checkpointEarnsCoin(cp) ? "none" : earned ? "earned" : "pending";
}

// The marker beside a reached checkpoint: a coin for a tree that earns one, otherwise the plain Reached word.
function checkpointReachedMarkup(cp, escape, coinIconHtml = "") {
  return checkpointEarnsCoin(cp) ? walkCoinStateMarkup("earned", coinIconHtml) : '<span class="walk-stop-done">Reached</span>';
}

// A checkpoint's panel is the stop panel's layout (walkPanelMarkup): the progress bars across the top (one per checkpoint, each
// tappable), the numbered badge and title with the town shield at the right, "All checkpoints" on a line of its own (a curated walk instead has "All stops" in the step-arrow row), then a fact box only when there is a real fact.
function walkCheckpointPanelMarkup(walk, cp, reached, escape, coinIconHtml = "", { checkpoints = [], reachedIds = [], earnedIds = [], placesHtml = "", justReachedIds = [], treeDetailsHtml = "", verifyHtml = "", journey = null, progress = null, recordingHtml = "" } = {}) {
  const coinState = checkpointCoinState(cp, earnedIds.includes(`${walk.id}#${cp.order}`));
  const list = checkpoints.length ? checkpoints : [cp];
  const isReached = (item) => reachedIds.includes(`${walk.id}#${item.order}`) || (item.order === cp.order && reached);
  const reachedCount = list.filter(isReached).length;
  // On a curated walk the panel is one step of the journey (all stops and trees, numbered 1..N) and walks through it like a stop's panel.
  const merged = journey && journey.length ? journey.findIndex((item) => item.kind === "checkpoint" && item.cp.order === cp.order) : -1;
  const mergedNumber = merged >= 0 ? journey[merged].number : null;
  const trailIndex = Math.max(0, list.findIndex((item) => item.order === cp.order));
  const segments = merged >= 0
    ? { ...walkJourneySegments(walk, journey, progress || { reached: [] }, reachedIds.concat(reached ? [`${walk.id}#${cp.order}`] : []), merged), currentReached: reached }
    : {
      groupLabel: `Checkpoints: ${reachedCount} of ${list.length} reached`,
      current: trailIndex,
      currentReached: reached,
      stepArrows: { noun: "checkpoint", prevDisabled: trailIndex <= 0, nextDisabled: trailIndex >= list.length - 1 },
      items: list.map((item, index) => ({
        attr: `data-walk-checkpoint="${item.order}"`,
        reached: isReached(item),
        label: `Checkpoint ${index + 1} of ${list.length}: ${checkpointTitleText(item)}${isReached(item) ? ", reached" : ""}`,
      })),
    };
  return walkPanelMarkup({
    cls: "walk-checkpoint-panel",
    segments,
    badge: walkStopBadgeMarkup(mergedNumber || cp.order, reached, escape, "walk-stop-num walk-stop-badge", "eager", justReachedIds.includes(`${walk.id}#${cp.order}`)),
    title: checkpointTitleText(cp),
    sub: merged >= 0 ? `Stop ${mergedNumber} of ${journey.length}` : `Checkpoint ${cp.order}`,
    // The one coin convention (walkCoinStateMarkup): a coin with a tick once earned, a plain coin while pending, nothing for a bend.
    headExtra: coinState === "pending" ? walkCoinChipHtml({ total: 1, coinIconHtml, className: "walk-checkpoint-reward" }) : walkCoinStateMarkup(coinState, coinIconHtml),
    back: merged >= 0 ? { attr: "data-walk-checkpoint-back", label: "All stops", inRow: true } : { attr: "data-walk-checkpoint-back", label: "All checkpoints", ownLine: true },
    // A tree with its register record shows the tree page's facts (girth included), so the girth fact box would only repeat them.
    body: `${recordingHtml}${verifyHtml || ""}${treeDetailsHtml || walkFactMarkup("walkCheckpointFactLabel", checkpointFactText(cp), escape)}${placesHtml || ""}`,
  }, escape);
}

// The shared shell of a stop panel and a checkpoint panel, so a trail walk and a story walk look and behave the same.
function walkSegmentsMarkup({ items, current, currentReached, groupLabel, stepArrows, lead = "" }, escape) {
  const bars = items.map((item, index) => `<button class="walk-segment${item.reached ? " is-reached" : ""}${index === current ? " is-here" : ""}" type="button" ${item.attr} aria-label="${escape(item.label)}"${index === current ? ' aria-current="step"' : ""}><span class="walk-segment-bar" aria-hidden="true"></span></button>`).join("");
  const marker = `<span class="walk-segments-marker${currentReached ? " is-reached" : ""}" data-index="${current}" style="--n:${items.length};--i:${current}" aria-hidden="true"></span>`;
  const strip = `<div class="walk-segments" role="group" aria-label="${escape(groupLabel)}">${bars}${marker}</div>`;
  if (!stepArrows) return strip;
  const stepArrow = (direction, label, disabled) => `<button class="walk-step-arrow" type="button" data-walk-step="${direction}" aria-label="${escape(label)}"${disabled ? " disabled" : ""}><span aria-hidden="true">${direction < 0 ? "\u2039" : "\u203a"}</span></button>`;
  const noun = stepArrows.noun || "stop";
  return `<div class="walk-segments-row">${lead}${stepArrow(-1, `Previous ${noun}`, stepArrows.prevDisabled)}${strip}${stepArrow(1, `Next ${noun}`, stepArrows.nextDisabled)}</div>`;
}

function walkFactMarkup(labelId, text, escape) {
  if (!text) return "";
  return `<p class="walk-fact" role="group" tabindex="0" aria-labelledby="${labelId}"><span class="walk-fact-text"><span class="walk-fact-label" id="${labelId}">Did you know</span>${escape(text)}</span>${walkIconImg("did-you-know", "walk-fact-icon", 40)}</p>`;
}

// `back.inRow` puts the back button at the left of the progress row (a stop, which has step arrows); otherwise it sits at the end of the
// title row, or on a line of its own with `back.ownLine`.
function walkPanelMarkup({ cls = "", segments, badge, title, sub, headExtra = "", back, between = "", body = "" }, escape) {
  const chevron = typeof communityIcon === "function" ? communityIcon("chevronLeft", "community-icon walk-end-back") : "";
  const backBtn = `<button class="walk-end${back.ownLine ? " walk-end-own-line" : ""}" type="button" ${back.attr}>${chevron} ${escape(back.label)}</button>`;
  const inRow = !!back.inRow;
  return `<article class="walk-stop-panel${cls ? " " + cls : ""}">${walkSegmentsMarkup(inRow ? { ...segments, lead: backBtn } : segments, escape)}<div class="walk-stop-body">` +
    `<div class="walk-stop-head">${badge}<div class="walk-stop-heading"><h2 class="walk-stop-title">${escape(title)}</h2>` +
    `<p class="walk-stop-sub">${escape(sub)}</p>${headExtra}</div>${back.ownLine || inRow ? "" : backBtn}</div>${back.ownLine && !inRow ? backBtn : ""}${between}${body}</div></article>`;
}

/** One checkpoint's row, the same as a stop's: its numbered badge, its name, the coin state, and a tap that opens its panel. `number` is its place in the list. */
function walkCheckpointRowMarkup(walk, cp, number, reachedIds, escape, coinIconHtml = "", { justReachedIds = [], earnedIds = [], position = null } = {}) {
  const reached = reachedIds.includes(`${walk.id}#${cp.order}`);
  const justReached = justReachedIds.includes(`${walk.id}#${cp.order}`);
  const coinState = checkpointCoinState(cp, earnedIds.includes(`${walk.id}#${cp.order}`));
  return `<li class="walk-stop-item"${position === null ? "" : ` style="--walk-index:${position}"`}><button class="nearest-item walk-stop-row${reached ? " is-reached" : ""}${justReached ? " is-just-reached" : ""}" type="button" data-walk-checkpoint="${cp.order}">` +
    `${walkStopBadgeMarkup(number, reached, escape, "walk-stop-num", "eager", justReached)}` +
    `<span class="walk-stop-text nearest-content"><span class="walk-stop-name nearest-name">${escape(checkpointTitleText(cp))}</span>` +
    `${checkpointSublineText(cp) ? `<span class="walk-stop-fact nearest-meta">${escape(checkpointSublineText(cp))}</span>` : ""}` +
    `${coinState === "pending" ? walkCoinChipHtml({ total: 1, coinIconHtml, className: "walk-checkpoint-reward walk-coin-chip--bare" }) : walkCoinStateMarkup(coinState, coinIconHtml)}${reached && !checkpointEarnsCoin(cp) ? checkpointReachedMarkup(cp, escape, coinIconHtml) : ""}</span></button></li>`;
}

/**
 * The checkpoints of a trail walk: an ordered list, each marked Reached once the walker has come within 10 m of it. Nothing to
 * press: the app ticks them as the walker passes. `checkpoints` is [{ order, feature }] for this walk; `reachedIds` lists the
 * ids ("walk#order") already ticked. Empty when the walk has none.
 */
function walkCheckpointsMarkup(walk, checkpoints, reachedIds, escape, coinIconHtml = "", { justReachedIds = [], earnedIds = [] } = {}) {
  if (!Array.isArray(checkpoints) || !checkpoints.length) return "";
  const items = checkpoints.map((cp) => walkCheckpointRowMarkup(walk, cp, cp.order, reachedIds, escape, coinIconHtml, { justReachedIds, earnedIds })).join("");
  return `<section class="walk-checkpoints" aria-labelledby="walk-checkpoints-heading"><h3 class="detail-section-heading" id="walk-checkpoints-heading">Checkpoints</h3>` +
    `<ol class="nearest-list related-cards walk-stops">${items}</ol></section>`;
}

/** The "Stops along the way" heading (same style as Nearest and Related on a place page) over a list of stop rows. */
function walkStopsSectionMarkup(listHtml) {
  return `<section class="walk-stops-section" aria-labelledby="walk-stops-heading"><h3 class="detail-section-heading" id="walk-stops-heading">Stops along the way</h3>${listHtml}</section>`;
}

/**
 * "Getting to the start": where the walk begins and how far it is when the reader's location is known. No control of its own:
 * the single "Start the walk" button takes you to the first stop and starts directions.
 */
function walkStartCardMarkup(walk, startLine, escape) {
  const start = walk.start || walk.stops[0];
  return `<section class="walk-start-card" aria-labelledby="walkStartHeading"><h3 id="walkStartHeading" class="detail-section-heading walk-start-heading">Getting to the start</h3>` +
    `<p class="walk-start-name">${escape(start.name)}</p>` +
    `${startLine ? `<p class="walk-start-line">${escape(startLine.replace(start.name + " \u00b7 ", ""))}</p>` : ""}</section>`;
}

/** The banner over the map when a stop is marked reached. Reaching a stop pays no coins (only verified checkpoints do), so `coins` is always empty. */
function walkReachedBannerText() {
  return { text: "Stop reached", coins: "" };
}

/** How close the reader must be to a stop to check in, in metres. */
const WALK_STOP_RANGE_METRES = 75;

/** Once in range the reader stays in it out to this far: GPS noise around the 75 m line must not flip the control back and forth. */
const WALK_STOP_LEAVE_METRES = 90;

/** Whether `metres` is in check-in range: 75 m to get in, and (once `wasInRange`) 90 m before it is lost again. */
function walkStopInRange(metres, wasInRange = false) {
  return Number.isFinite(metres) && metres <= (wasInRange ? WALK_STOP_LEAVE_METRES : WALK_STOP_RANGE_METRES);
}

/** A fix older than this is not where the reader is now (a stale position must not check them in). */
const WALK_FIX_MAX_AGE_MS = 2 * 60 * 1000;

/**
 * Whether a location fix can be trusted to check someone in: the same rule as the arrival celebration (js/arrival.js) -- an
 * unreported accuracy is trusted -- but the bar is the check-in range itself (75 m), and the fix must be recent.
 */
function walkFixTrusted(fix, now = Date.now()) {
  if (!fix) return false;
  if (Number.isFinite(fix.accuracy) && fix.accuracy > WALK_STOP_RANGE_METRES) return false;
  if (Number.isFinite(fix.receivedAt) && now - fix.receivedAt > WALK_FIX_MAX_AGE_MS) return false;
  return true;
}

/** Why a fix cannot check anyone in: "inaccurate", "stale", or null when it can (walkFixTrusted is the yes/no of this). */
function walkFixIssue(fix, now = Date.now()) {
  if (!fix) return "stale";
  if (Number.isFinite(fix.accuracy) && fix.accuracy > WALK_STOP_RANGE_METRES) return "inaccurate";
  if (Number.isFinite(fix.receivedAt) && now - fix.receivedAt > WALK_FIX_MAX_AGE_MS) return "stale";
  return null;
}

/** Whether a fix is good enough to tick a walk checkpoint (the same rule as checking in at a stop). */
function walkCheckpointFixUsable(fix, now = Date.now()) {
  return walkFixIssue(fix, now) === null;
}

/** Milliseconds to wait before refetching walk checkpoints after `failures` failures in a row: 10 s doubling to 5 min; 0 with none. */
function walkCheckpointRetryDelay(failures) {
  if (!(failures > 0)) return 0;
  return Math.min(300000, 10000 * 2 ** (failures - 1));
}

/** Which check-in control a stop shows: "here" (I'm here), "waiting" (in range, fix not trusted), "away" or "nolocation". */
function walkReachZoneState(metres, fixTrusted = true, wasInRange = false) {
  if (!Number.isFinite(metres)) return "nolocation";
  if (!walkStopInRange(metres, wasInRange)) return "away";
  return fixTrusted === true ? "here" : "waiting";
}

/**
 * The check-in control at a stop that is not yet reached: "I'm here" only when `metres` (the reader's straight-line distance to
 * the stop; null with no real location) is within range, otherwise what is stopping it, in words. `fixTrusted` is true, or false /
 * "inaccurate" / "stale" (the reason, which picks what to do about it). None of the text is a live region: the one announcer is
 * #walkLive, told only when the state changes.
 */
function walkReachZoneMarkup(stop, metres, escape, fixTrusted = true, wasInRange = false) {
  const name = escape(stop.name);
  const state = walkReachZoneState(metres, fixTrusted, wasInRange);
  if (state === "waiting") {
    const text = fixTrusted === "stale" ? "Waiting for a clearer location fix. Your last fix is out of date: it updates when your phone reports a new one." : "Waiting for a clearer location fix. Move into the open for a clearer fix.";
    return `<span class="walk-here walk-away" data-walk-here data-walk-zone="waiting">${text}</span>`;
  }
  if (state === "here") {
    return `<span class="walk-here" data-walk-here data-walk-zone="here"><button class="button walk-btn walk-btn-primary" type="button" data-walk-reach aria-label="I'm here: mark ${name} as reached">I'm here</button></span>`;
  }
  if (state === "nolocation") {
    return `<span class="walk-here" data-walk-here data-walk-zone="nolocation"><button class="button walk-btn walk-btn-primary" type="button" data-walk-share-location>Use my location to check in</button></span>`;
  }
  // Out of range: the travel chip beside the badge already says how far, so there is no guidance line (the control stays so it can swap to I'm here).
  return `<span class="walk-here walk-away" data-walk-here data-walk-zone="away"></span>`;
}

/** What #walkLive says when the check-in state changes (not on every distance change); "" for no announcement. */
function walkReachZoneAnnouncement(state, stopName) {
  if (state === "here") return `You're at ${stopName}. You can check in.`;
  if (state === "waiting") return "Waiting for a clearer location fix.";
  if (state === "away") return `Out of range of ${stopName}.`;
  return "";
}

/**
 * Walking directions from where the reader is to a stop, as a link the phone's maps app takes over (no origin: the maps app
 * starts from the device's own position). Apple Maps on Apple devices, Google Maps everywhere else.
 */
function walkDirectionsUrl(stop, apple = false) {
  const point = `${stop.lat},${stop.lon}`;
  return apple
    ? `https://maps.apple.com/?daddr=${point}&dirflg=w`
    : `https://www.google.com/maps/dir/?api=1&destination=${point}&travelmode=walking`;
}

/**
 * The walking distance and time to a stop, or "" with no fix: the place screen's walking chip (walkInfoHtml, js/inspector.js), the
 * same classes and order ("1.2 km · 14 min", then the walking icon), so a stop reads the same as a place. The browser's own
 * formatDistance and appIconHtml draw it; without them (the unit tests) a plain twin does.
 */
function walkStopTravelMarkup(metres, escape) {
  if (metres == null || !Number.isFinite(metres)) return "";
  const distance = typeof formatDistance === "function" ? formatDistance(metres) : metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
  const minutes = metres / (5000 / 60);
  const time = minutes < 1 ? "< 1 min" : minutes < 60 ? `${Math.round(minutes)} min` : `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}min`;
  const icon = typeof appIconHtml === "function" ? appIconHtml("walking-large", "app-icon walk-icon") : "";
  // Off the map, the place screen's "Too far to walk" chip (walkTooFarHtml, js/inspector.js) stands in for hours of walking.
  const tooFar = typeof visitorOffMap === "function" && visitorOffMap();
  const values = tooFar ? "Too far to walk" : `${escape(distance)} \u00b7 ${escape(time)}`;
  return `<span class="walk-chip walk-chip--ready walk-travel${tooFar ? " walk-chip--no-route" : ""}"><span class="walk-chip-values">${values}</span> ${icon}</span>`;
}

/** What else a stop's data says: its address, then its source links (https only), each only when the data has it. */
function walkStopExtraMarkup(stop, escape) {
  const address = stop && typeof stop.address === "string" && stop.address.trim() ? `<p class="walk-stop-address walk-stop-info" role="group" aria-label="Address">${typeof appIconHtml === "function" ? appIconHtml("pin", "app-icon walk-stop-info-icon") : ""}<span class="walk-stop-info-text">${escape(stop.address.trim())}</span></p>` : "";
  const links = stop && Array.isArray(stop.sourceLinks) ? stop.sourceLinks.filter((href) => typeof href === "string" && /^https:\/\//.test(href)) : [];
  const build = typeof sourcesSectionHtml === "function" ? sourcesSectionHtml : require("./shared.js").sourcesSectionHtml;
  return address + (links.length ? build(links, { heading: "Sources", kind: "sources", level: 3 }) : "");
}

// What a stop is described with: its fact, and for a tree stop the tree's estimated age (js/walk-screen.js, once the register loads).
function walkStopDescription(stop) {
  const age = typeof walkStopAgeText === "function" ? walkStopAgeText(stop) : "";
  return [stop.fact, age].filter(Boolean).join(" ");
}

/**
 * The compact panel at a stop (as tall as its content on a phone): the stop's numbered badge, its
 * name, progress segments, the reach / next action, and its fact. The map navigates to the stop on its own.
 */
function walkStopPanelMarkup({ walk, progress, stopIndex, distanceMetres = null, fixTrusted = true, placesHtml = "", justReached = false, journey = null, reachedCheckpointIds = [], recordingHtml = "", earnedIds = [], coinIconHtml = "", verifyHtml = "", treeLinkHtml = "", treeStoryHtml = "" }, escape) {
  const stop = walk.stops[stopIndex];
  const reached = progress.reached.includes(stopIndex);
  const nextIndex = walkNextStopIndex(walk, progress, stopIndex);
  let action;
  if (!reached) action = walkReachZoneMarkup(stop, distanceMetres, escape, fixTrusted);
  else if (nextIndex != null) action = `<button class="button walk-btn walk-btn-primary" type="button" data-walk-next>Next: ${escape(walk.stops[nextIndex].name)}</button>`;
  else action = `<button class="button walk-btn walk-btn-primary" type="button" data-walk-finish>Finish the walk</button>`;
  // The progress bars come first and stay put when the reader moves between stops: only the body under them (the title and the content) slides.
  // Each bar is a button: tapping one opens that stop (the start and the end are the first and last bars, previous and next sit either side).
  // With tree checkpoints (a curated walk) the bars, numbers and "Stop N of M" run over the one journey list.
  const here = journey && journey.length ? journey.findIndex((item) => item.kind === "stop" && item.stopIndex === stopIndex) : -1;
  const number = here >= 0 ? journey[here].number : stopIndex + 1;
  const total = here >= 0 ? journey.length : walk.stops.length;
  return walkPanelMarkup({
    segments: here >= 0 ? { ...walkJourneySegments(walk, journey, progress, reachedCheckpointIds, here), currentReached: reached } : {
      groupLabel: `Stops: ${progress.count} of ${walk.stops.length} reached`,
      current: stopIndex,
      currentReached: reached,
      // Back and forth arrows either side of the bars step to the previous and next stop (the ends are disabled).
      stepArrows: { prevDisabled: stopIndex <= 0, nextDisabled: stopIndex >= walk.stops.length - 1 },
      items: walk.stops.map((other, index) => ({
        attr: `data-walk-segment="${index}"`,
        reached: progress.reached.includes(index),
        label: `Stop ${index + 1} of ${walk.stops.length}: ${other.name}${progress.reached.includes(index) ? ", reached" : ""}`,
      })),
    },
    badge: walkStopBadgeMarkup(number, reached, escape, "walk-stop-num walk-stop-badge", "eager", justReached),
    title: stop.name,
    sub: `Stop ${number} of ${total}`,
    back: { attr: "data-walk-end", label: "All stops", inRow: true },
    // The app navigates to the stop by itself (the route is drawn once the reader has a location), so the panel carries only the
    // check-in or the Next / Finish button.
    // The distance chip sits beside the stop badge, under "Stop N of M" (the place screen's walking chip).
    headExtra: `${walkTreeStopCoinMarkup(walk, stopIndex, earnedIds, coinIconHtml)}${reached ? "" : walkStopTravelMarkup(distanceMetres, escape)}`,
    body: `${recordingHtml}<div class="walk-nav-row">${action}` +
      `</div>` +
      // A tree stop, after its fact: the tree page's monarch box, the same check card the tree's page has (where verifying pays the coin), then the way to that page.
      `${walkFactMarkup("walkStopFactLabel", walkStopDescription(stop), escape)}${treeStoryHtml}${verifyHtml}${treeLinkHtml}${walkLabelMarkup(stop, escape)}${walkStopExtraMarkup(stop, escape)}${placesHtml || ""}`,
  }, escape);
}

/** The walk-complete screen: the verified-tree checkpoint coins (if any), what comes next, Share and Next walk. */
function walkCompleteMarkup({ walk, progress, summary, next, nextProgress, nextIconHtml, iconHtml, checkpointCoins = 0, recorded = null, recordingHtml = "" }, escape) {
  // The only coins a walk gives are the checkpoint trees verified along the way.
  const checkpointTile = checkpointCoins > 0 ? `<div class="walk-complete-tile"><strong>+${checkpointCoins}</strong><span>checkpoint coins</span></div>` : "";
  const tiles = checkpointTile ? `<div class="walk-complete-tiles">${checkpointTile}</div>` : "";
  const nextRemaining = next ? Math.max(0, next.stops.length - ((nextProgress && nextProgress.count) || 0)) : 0;
  const nextCard = next
    ? `<button class="walk-card walk-complete-next" type="button" data-walk-open-next="${escape(next.id)}">${nextIconHtml || ""}` +
      `<span class="walk-card-body"><span class="walk-card-title">${escape(next.title)}</span><span class="walk-card-meta">${walkCountMarkup(`${nextRemaining} ${nextRemaining === 1 ? "stop" : "stops"}`, escape)} to go</span></span>` +
      `${walkProgressMarkup(nextProgress, escape)}</button>`
    : "";
  const primary = next
    ? `<button class="button walk-btn walk-btn-primary" type="button" data-walk-open-next="${escape(next.id)}">Next walk</button>`
    : `<button class="button walk-btn walk-btn-primary" type="button" data-walk-all>All walks</button>`;
  const actions = `<div class="walk-actions"><button class="button button-ghost walk-btn" type="button" data-walk-share>Share</button>${primary}</div>`;
  // A recorded walk (js/walk-recording.js): no icon, so its buttons stay in view; its Save / Don't save come before the next walk.
  if (recorded) {
    return `<article class="walk-complete"><h3 class="walk-complete-title">Walk recorded</h3><p class="walk-complete-sub">${escape(walk.title)}</p>${recorded.html}` +
      `${recorded.actionsHtml ? `<div class="walk-actions">${recorded.actionsHtml}</div>${nextCard}` : `${nextCard}${actions}`}</article>`;
  }
  return `<article class="walk-complete">${iconHtml ? `<div class="walk-complete-icon">${iconHtml}</div>` : ""}` +
    `<h3 class="walk-complete-title">Walk complete</h3><p class="walk-complete-sub">${escape(walk.title)} · ${escape(summary)}</p>` +
    `${recordingHtml}${tiles}${nextCard}${actions}</article>`;
}

/** "Walk progress": coins earned and walks done, shown above the walks list once any walk is started (never before). */
function walksScoreMarkup(walks, progressOf, escape, checkpointCoinsOf = () => 0) {
  let coins = 0;
  let started = 0;
  let done = 0;
  // Only verified-tree checkpoint coins score; walking the route itself earns none.
  for (const walk of walks || []) coins += checkpointCoinsOf(walk) || 0;
  walks = (walks || []).filter((walk) => !isStartOnlyWalk(walk));
  for (const walk of walks) {
    const progress = progressOf(walk);
    if (progress.status === "not-started") continue;
    started += 1;
    if (progress.status === "complete") done += 1;
  }
  if (!started && !coins) return "";
  return `<section class="walk-score" aria-labelledby="walkScoreHeading"><h3 id="walkScoreHeading">Walk progress</h3>` +
    `<p class="walk-score-line"><strong>${escape(walkCoinsPhrase(coins))}</strong> earned · ${done} of ${(walks || []).length} done</p>` +
    `<p class="walk-score-note">Coins show in the app only.</p></section>`;
}

/** The app address a shared walk opens on: the walk's own page, /walks/<id>. */
function walkSharePath(walk) {
  return `/walks/${encodeURIComponent(walk.id)}`;
}

/** The words that go with a shared link: the stop's fact (and its tradition label), or the walk's name. No coins. */
function walkShareText(walk, stopIndex, journey = null) {
  const stop = Number.isInteger(stopIndex) ? walk.stops[stopIndex] : null;
  if (!stop) return `Take the ${walk.title} walk in Epping Forest Finds.`;
  const label = walkStopLabel(stop);
  return `${stop.fact || stop.name}${label ? ` (${label})` : ""} Stop ${walkJourneyStopNumber(journey, stopIndex)} of ${journey && journey.length ? journey.length : walk.stops.length}, ${walk.title}. Epping Forest Finds.`;
}

/** The card the share sheet previews: the route, the stop's fact (or the walk), and where it is from. */
function walkShareCardMarkup({ walk, stopIndex, townName, iconHtml, summary, journey = null }, escape) {
  const stop = Number.isInteger(stopIndex) ? walk.stops[stopIndex] : null;
  const kicker = stop ? `Stop ${walkJourneyStopNumber(journey, stopIndex)} of ${journey && journey.length ? journey.length : walk.stops.length} · ${walk.title}` : `Walk · ${walk.title}`;
  const headline = stop ? stop.fact || stop.name : summary || walk.title;
  return `<div class="walk-share-card"><div class="walk-share-route">${walkThumbnailSvg(walk)}</div>` +
    `<div class="walk-share-body"><p class="walk-share-kicker">${escape(kicker)}</p><p class="walk-share-fact">${escape(headline)}</p>` +
    `${stop ? walkLabelMarkup(stop, escape) : ""}` +
    `<p class="walk-share-by">${iconHtml || ""}<span>${escape(townName)} · Epping Forest Finds</span></p></div></div>`;
}

// The couldn't-load notice with a Retry button when online; the offline wording only when the device is offline. Both sit on the
// same .town-notice surface the towns pages use for their own errors. `kept` names what is still on screen with it: "list" (the
// walk cards, with no walk data) or "trails" (only the trail walks' data is missing, so it speaks of the one walk tapped).
// `partial` is a list that may be short of some walks (a town's Walks tab without the trail file).
// The notice is not a live region itself (one inserted with its words is often not read out): announceWalksStatus (js/app.js)
// says it, and data-walks-status marks it for that and for the focus (holdWalksListPlace).
// `pinned` keeps a notice in sight wherever the reader has scrolled to in the list (they tapped a card part-way down). It keeps
// its own room in the list, so scrolling to the top uncovers everything; holdWalksListPlace (js/app.js) keeps the cards still.
function walksNoticeHtml(body, pinned) {
  const notice = `<div class="town-notice" data-walks-status tabindex="-1">${body}</div>`;
  return pinned ? `<div class="walks-pinned">${notice}</div>` : notice;
}

function walksUnavailableHtml({ pinned = false, kept = "", partial = false } = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const offline = kept === "trails" ? "This walk opens when you're back online."
      : kept !== "list" ? "" : partial ? "Some walks may be missing until you're back online." : "Walk details load when you're back online.";
    return walksNoticeHtml(`<p>${offline ? `You're offline. ${offline}` : "Walks aren't available offline. They come back when you're online."}</p>`, pinned);
  }
  return walksNoticeHtml(`<p>${kept === "trails" ? "That walk" : partial ? "Some walks" : "Walks"} couldn't be loaded.</p><button class="button button-ghost button-small walks-retry" type="button" data-walks-retry>Retry</button>`, pinned);
}

// The status line over /walks' kept list while Retry looks again (the list stays, so there are no loading cards to say it).
function walksFindingHtml({ pinned = false } = {}) {
  return walksNoticeHtml("<p>Finding walks\u2026</p>", pinned);
}

// Two card-shaped placeholders (the walk card's map and foot) while walks.json is on its way; a faint trail draws itself over each map
// block. `heading` holds the place of the /walks page's first town heading. The one status line is for assistive technology
// (said by announceWalksStatus, js/app.js).
function walksSkeletonHtml({ heading = false } = {}) {
  const trail = `<svg class="walk-skel-trail" viewBox="0 0 ${WALK_PREVIEW_W} ${WALK_PREVIEW_H}" aria-hidden="true" focusable="false"><path d="M36 112C78 118 92 62 134 66S178 118 218 96S244 34 284 40" pathLength="1" fill="none"/></svg>`;
  const card = `<li><div class="walk-skel-card"><span class="walk-skel-map nearby-skel-line skel">${trail}</span><span class="walk-skel-foot"><span class="walk-skel-icon nearby-skel-line skel"></span><span class="walk-skel-lines"><span class="nearby-skel-line skel" style="width:64%"></span><span class="nearby-skel-line nearby-skel-line--short skel"></span></span></span></div></li>`;
  return `<div class="walks-skeleton" data-walks-status tabindex="-1"><span class="sr-only">Finding walks\u2026</span>${heading ? '<h3 class="detail-section-heading" aria-hidden="true"><span class="walk-skel-heading nearby-skel-line skel"></span></h3>' : ""}<ul class="walk-list" aria-hidden="true">${card}${card}</ul></div>`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
  walkCoinStateMarkup,
  walkCoinChipHtml,
    walkJourneyItems,
    walkJourneyOf,
    walkStopAlongMetres,
    walkJourneyStopNumber,
    walkCheckpointRowMarkup,
  checkpointCoinState,
  checkpointEarnedIds,
    walksRegistry,
    walkStopBadgeMarkup,
    setLoadedWalks,
    loadedWalks,
    loadedWalkById,
    walksStartingInTown,
    walksForTown,
    walksGroupedByTown,
    walksSectionMarkup,
    walksTownGroupsMarkup,
    walksByStartDistance,
    walkStopLabel,
    walkRoutePoints,
    walkRoutePieces,
    walkLengthKm,
    walkTimeText,
    walkSummaryText,
    walkLengthTimeText,
    trailWalkMarkup,
    trailWalkBodyMarkup,
    trailCreditMarkup,
    walksForPlace,
    walkThumbnailSvg,
    walkProgressMarkup,
    walkCardMarkup,
    prepareWalkRoute,
    unholdWalkCard,
    walkPlacesMarkup,
    walksCrumbMarkup,
    walkCardMarkupMemoised,
    walkColourFor,
    WALK_COLOURS,
    walkStopBadgeMarkup,
    isStartOnlyWalk,
    walkMapPreviewSvg,
    walkStopRowMarkup,
    walkCountMarkup,
    walkProgressSummaryMarkup,
    walkNextStopIndex,
    walkSnapshotOf,
    nextWalkAfter,
    walkKickerText,
    walkDetailMarkup,
    walkCheckpointsMarkup,
    walkCheckpointPanelMarkup,
    checkpointCoinsEarned,
    checkpointEarnedIds,
    walkTreeStopCheckpoint,
    walkCoinCheckpoints,
    checkpointTitleText,
    checkpointEarnsCoin,
    walkCheckpointCoinTotal,
    checkpointFactText,
    walkStatTiles,
    walkStopPanelMarkup,
    walkReachZoneMarkup,
    walkFixTrusted,
    walkFixIssue,
    walkCheckpointFixUsable,
    walkCheckpointRetryDelay,
    walkReachZoneState,
    walkReachZoneAnnouncement,
    walkDirectionsUrl,
    WALK_STOP_RANGE_METRES,
    WALK_STOP_LEAVE_METRES,
    walkStopInRange,
    walkReachedBannerText,
    walkCompleteMarkup,
    walksScoreMarkup,
    walkSharePath,
    walkShareText,
    walkShareCardMarkup,
  };
}
