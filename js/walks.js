// Walks in the app: the pure rules and markup builders for the Walks chip's list (spec/spec-data-rendering.md "Walks").
// A classic script like js/towns.js, loaded before js/app.js and `require`d by the unit tests. The walks themselves are
// data/walks.json (loaded by js/loader.js into the registry below); progress is js/walk-progress.js. A walk and a quest are
// one thing: this is the list of them, and the next stage's walk detail, stop panel, share and completion build on it.
// No DOM, no network, no app state: distance and pace come in as arguments.

// The walks the app has loaded (data/walks.json), or null until the file arrives (or when it could not be read).
const walksRegistry = { walks: null, settled: false };

// `settled` is true once a first attempt has come back (with the file or without it), so the list can say "not available"
// instead of "finding walks" for ever when the file is unreadable offline.
function validLonLat(lon, lat) {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// A walk the list can draw: an id, title and town; a start; two or more well-formed stops; and, when it has one, a route of
// at least two [lon, lat] pairs. Anything else is dropped here rather than letting a render throw on it.
function isUsableWalk(walk) {
  if (!walk || typeof walk.id !== "string" || typeof walk.title !== "string" || typeof walk.town !== "string") return false;
  if (!walk.start || !validLonLat(walk.start.lon, walk.start.lat)) return false;
  if (!Array.isArray(walk.stops) || walk.stops.length < 2) return false;
  if (!walk.stops.every((stop) => stop && typeof stop.name === "string" && validLonLat(stop.lon, stop.lat))) return false;
  if (walk.route != null && !(Array.isArray(walk.route) && walk.route.length >= 2
    && walk.route.every((point) => Array.isArray(point) && validLonLat(point[0], point[1])))) return false;
  return true;
}

function setLoadedWalks(doc) {
  walksRegistry.settled = true;
  const list = doc && Array.isArray(doc.walks) ? doc.walks.filter(isUsableWalk) : null;
  walksRegistry.walks = list && list.length ? list : null;
}

function loadedWalks() {
  return walksRegistry.walks;
}

function loadedWalkById(id) {
  return walksRegistry.walks ? walksRegistry.walks.find((walk) => walk.id === id) || null : null;
}

/**
 * The "On the <walk>" row on a place that is a stop of a walk: icon, title, "Stop N of M · X.X km · about N min", and the
 * stop's own label ("tradition, location approximate") whenever it has one. A button ("See this walk", with a chevron) that opens the walk's card.
 */
function walkStopRowMarkup(walk, stopIndex, summaryAfterStops, iconHtml, escape) {
  const label = walkStopLabel(walk.stops[stopIndex]);
  return `<button class="place-walk-row" type="button" data-walk-id="${escape(walk.id)}" data-walk-open="list">${iconHtml || ""}` +
    `<span class="place-walk-text"><span class="place-walk-title">On the ${escape(walk.title)}</span>` +
    `<span class="place-walk-meta">Stop ${stopIndex + 1} of ${walk.stops.length} · ${escape(summaryAfterStops)}</span>` +
    `${label ? `<span class="place-walk-label">${escape(label)}</span>` : ""}</span>` +
    `<span class="place-walk-action">See this walk <span class="place-walk-chev" aria-hidden="true">›</span></span></button>`;
}

/** The walks that start in a town, in file order (a walk's `town` is the town its first stop is in). */
function walksStartingInTown(walks, townSlug) {
  return (walks || []).filter((walk) => walk.town === townSlug);
}

/**
 * Walks nearest start first, as [{ walk, metres }] (ties by title). `origin` is { latitude, longitude }: the reader's real
 * position when location is on, otherwise the town centre (or the forest default) the rest of Nearby measures from.
 * With `townSlug` only the walks starting in that town are listed.
 */
function walksByStartDistance(walks, origin, distanceMetres, townSlug) {
  const pool = townSlug ? walksStartingInTown(walks, townSlug) : walks || [];
  return pool
    .map((walk) => ({ walk, metres: origin ? distanceMetres(origin.latitude, origin.longitude, walk.start.lat, walk.start.lon) : Infinity }))
    .sort((a, b) => (a.metres - b.metres) || a.walk.title.localeCompare(b.walk.title));
}

/** The label a stop must carry wherever its text is shown: a tradition or approximate stop is never plain fact. */
function walkStopLabel(stop) {
  return (stop && stop.locationNote) || "";
}

function walkRoutePoints(walk) {
  return walk.route && walk.route.length >= 2 ? walk.route : walk.stops.map((stop) => [stop.lon, stop.lat]);
}

function walkLengthKm(walk, distanceMetres) {
  if (Number.isFinite(walk.km) && walk.km > 0) return walk.km;
  const points = walkRoutePoints(walk);
  let metres = 0;
  for (let i = 1; i < points.length; i += 1) metres += distanceMetres(points[i - 1][1], points[i - 1][0], points[i][1], points[i][0]);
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

/** "5 stops · 1.2 km · about 14 min". */
function walkSummaryText(walk, distanceMetres, metresPerMinute) {
  const km = walkLengthKm(walk, distanceMetres);
  const count = walk.stops.length;
  return [`${count} ${count === 1 ? "stop" : "stops"}`, `${km.toFixed(1)} km`, walkTimeText(km, metresPerMinute)].join(" · ");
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
  const path = points.map((point, index) => {
    const [x, y] = project(point);
    return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join("");
  const [startX, startY] = project(points[0]);
  return `<svg class="walk-thumb-svg" viewBox="0 0 ${WALK_THUMB_SIZE} ${WALK_THUMB_SIZE}" aria-hidden="true" focusable="false">` +
    `<rect width="${WALK_THUMB_SIZE}" height="${WALK_THUMB_SIZE}" rx="10" class="walk-thumb-bg"/>` +
    `<path d="${path}" class="walk-thumb-route" fill="none"/>` +
    `<circle cx="${startX.toFixed(1)}" cy="${startY.toFixed(1)}" r="4.5" class="walk-thumb-start"/></svg>`;
}

const WALK_RING_RADIUS = 18;

/** The progress ring "1/4", or the "Not started" pill; complete is a full ring with "Done". */
function walkProgressMarkup(progress, escape) {
  if (!progress || progress.status === "not-started") return `<span class="walk-progress walk-progress-none">Not started</span>`;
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

/**
 * One walk card: route thumbnail, title, "N stops · X.X km · about N min" and the progress. A button, so the whole card is
 * the target. `summary` is walkSummaryText, `progress` is progressFor. No coins (the next stage's detail screen shows those).
 */
function walkCardMarkup(walk, progress, summary, escape) {
  return `<li><button class="walk-card" type="button" data-walk-id="${escape(walk.id)}">` +
    `<span class="walk-thumb">${walkThumbnailSvg(walk)}</span>` +
    `<span class="walk-card-body"><span class="walk-card-title">${escape(walk.title)}</span>` +
    `<span class="walk-card-meta">${escape(summary)}</span></span>` +
    `${walkProgressMarkup(progress, escape)}</button></li>`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    walksRegistry,
    setLoadedWalks,
    loadedWalks,
    loadedWalkById,
    walksStartingInTown,
    walksByStartDistance,
    walkStopLabel,
    walkRoutePoints,
    walkLengthKm,
    walkTimeText,
    walkSummaryText,
    walksForPlace,
    walkThumbnailSvg,
    walkProgressMarkup,
    walkCardMarkup,
    walkStopRowMarkup,
  };
}
