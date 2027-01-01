// Data normalization and transformation layer.
// Converts raw GeoJSON/API data into the app's internal format.
// Depends on: js/categories.js (loaded first), projectLonLat/unprojectPoint (main script, called at runtime only).

// --- Shared walking/location rules ---

const DEFAULT_WALKING_DISTANCE_MINUTES = 5;
const LANDING_PAGE_WALKING_DISTANCE_MINUTES = 30;
const DEFAULT_LOCATION = { latitude: 51.667591, longitude: 0.037454 };
const DEFAULT_LOCATION_WALKING_DISTANCE_MINUTES = DEFAULT_WALKING_DISTANCE_MINUTES;
const EARTH_RADIUS_METRES = 6371008.8;

function toRadians(value) {
  return value * Math.PI / 180;
}

function bearingDegrees(lat1, lon1, lat2, lon2) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const lambda1 = toRadians(lon1);
  const lambda2 = toRadians(lon2);
  const y = Math.sin(lambda2 - lambda1) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(lambda2 - lambda1);
  const brng = Math.atan2(y, x) * 180 / Math.PI;
  return (brng + 360) % 360;
}

function distanceMetres(lat1, lon1, lat2, lon2) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const dPhi = toRadians(lat2 - lat1);
  const dLambda = toRadians(lon2 - lon1);
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// A coordinate that is missing or blank is null, never 0: Number(null) and Number("") are both 0, which
// would place the item at null island (0,0).
function finiteCoordinate(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatDistance(metres) {
  if (!Number.isFinite(metres)) return "Not recorded";
  // Decide on the rounded figure, so 999.6 m reads as 1 km rather than "1000 m".
  if (Math.round(metres) < 1000) return `${Math.round(metres)}m`;
  const km = metres / 1000;
  const decimals = km < 10 ? 1 : 0;
  const kmStr = km.toFixed(decimals).replace(/\.0$/, "");
  return `${kmStr}km`;
}

function walkingDistanceToMetres(minutes) {
  return minutes * (5000 / 60);
}

function formatWalkingRadius(minutes) {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  return `${Math.round(minutes)} min`;
}

// --- Tree identity and display helpers ---

// The identity of a tree, used for the #tree= deep link, for the Nearby list's own
// de-duplication (overviewDedupeKey/uniqueSortedOverviewEntries) and for resolving a tapped
// list row back to a tree (findTreeByHashKey). recordNumber first, and only recordNumber:
// it is the one field the Veteran Tree Register guarantees unique (verified: 24,906 records,
// 24,906 distinct recordNumbers). `id` -- which this used to prefer -- is "0" on the 6,504
// untagged trees, so every one of them hashed to the same key. That collapsed all of them to
// a single row in the Nearby list (hiding every untagged tree closer than the one that
// survived the de-dupe), and made tapping that row open whichever "0" tree happened to sit
// first in the dataset -- a tree nowhere near the user. Reported as "Tree 0 is listed as the
// closest tree when it is nowhere nearby".
//
// The key is prefixed so it cannot be confused with the old id/tag-based one: record numbers and
// tag numbers are separate numbering spaces that overlap (11383 is both a real tag and a real,
// different, record), so an unprefixed key would make every link ambiguous about which scheme it
// was written in. With the prefix, findTreeByHashKey can tell them apart and links shared before
// this change still open the tree they always did.
const TREE_RECORD_KEY_PREFIX = "r";

function treeHashKey(tree) {
  if (!tree) return "";
  const recordNumber = tree.recordNumber;
  if (recordNumber !== null && recordNumber !== undefined && recordNumber !== "") {
    return TREE_RECORD_KEY_PREFIX + normalizeTreeNumber(recordNumber);
  }
  // No record number at all. Never true of the real register, but a future source (or a test
  // fixture) may lack one, and returning a blank key would silently drop the tree from every
  // de-duplicated list. Fall back to the position, which is what actually tells two trees
  // apart -- kept alphanumeric, and with the sign spelled out, so normalizeTreeNumber (which
  // strips "-" and ".") cannot merge a coordinate with its mirror image.
  if (Number.isFinite(tree.latitude) && Number.isFinite(tree.longitude)) {
    const axis = (value) => (value < 0 ? "n" : "p") + Math.round(Math.abs(value) * 1e6);
    return `ll${axis(tree.latitude)}${axis(tree.longitude)}`;
  }
  return normalizeTreeNumber(tree.id ?? tree.tagNumber ?? "");
}

// --- Saved-thing identity ---
// A place's key in links (#place=) and the visit history; a veteran tree's visit-history key. Here, not js/app.js, so the
// iPhone widget's data build (native/scripts/build-widget-data.js) writes exactly the keys the app records.
function placeHashKey(place) {
  if (place.id !== null && place.id !== undefined && place.id !== "") {
    return `id:${String(place.id)}`;
  }
  return `ll:${Number(place.latitude).toFixed(6)},${Number(place.longitude).toFixed(6)}`;
}

// Veteran trees share the store under a "tree:" namespace so a tree key can never be mistaken for a place key.
function treeVisitKey(tree) {
  const key = treeHashKey(tree);
  return key ? `tree:${key}` : "";
}

// The 6,504 untagged records in the Veteran Tree Register carry tagNumber "0" rather than
// null, so a plain `commonName || tagNumber || recordNumber` chain rendered them as a tree
// called "0" wherever the species was also unrecorded. "0" is a placeholder, not a tag.
function treeTagLabel(tree) {
  const tag = tree && (tree.tagNumber ?? tree.nationalDatabaseTagNumber);
  if (tag === null || tag === undefined) return null;
  const text = String(tag).trim();
  if (!text || Number(text) === 0) return null;
  return text;
}

// A tree can be verified only when it carries a real tag: not null, empty, "0" or the register's "No Tag" text.
function treeIsTagged(tree) {
  const tag = treeTagLabel(tree);
  return Boolean(tag) && !/^no\s*tag/i.test(tag);
}

function treeDisplayName(tree) {
  if (!tree) return "Unknown tree";
  return tree.commonName || treeTagLabel(tree) || "Veteran tree";
}

// The comparison form of a tree number. Physical tags are printed with leading zeros ("04404") that the register
// does not store ("4404"), so those are dropped. For matching only: what is stored and shown stays as it was given.
// The server's copy is normalizeTag (netlify/functions/lib/community-consensus.js).
function normalizeTreeNumber(value) {
  return stripLeadingZeros(String(value).trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
}

// Zeros in front of a digit, at the start of each word; a lone "0" stays.
function stripLeadingZeros(text) {
  return text.replace(/\b0+(?=[0-9])/g, "");
}

// --- Geometry helpers ---

// --- Path utilities ---

function pathLabelAnchor(path) {
  let bestSegment = null;
  let bestLength = 0;

  for (const segment of path.segments) {
    let length = 0;
    for (let i = 1; i < segment.length; i += 1) {
      const prev = segment[i - 1];
      const next = segment[i];
      length += Math.hypot(next.x - prev.x, next.y - prev.y);
    }
    if (length > bestLength) {
      bestLength = length;
      bestSegment = segment;
    }
  }

  if (!bestSegment || bestSegment.length < 2 || bestLength <= 0.001) return null;

  const halfway = bestLength / 2;
  let walked = 0;
  for (let i = 1; i < bestSegment.length; i += 1) {
    const prev = bestSegment[i - 1];
    const next = bestSegment[i];
    const length = Math.hypot(next.x - prev.x, next.y - prev.y);
    if (walked + length >= halfway) {
      const ratio = (halfway - walked) / Math.max(0.000001, length);
      return {
        x: prev.x + (next.x - prev.x) * ratio,
        y: prev.y + (next.y - prev.y) * ratio,
      };
    }
    walked += length;
  }

  return bestSegment[Math.floor(bestSegment.length / 2)] || null;
}

function pathHashKey(path) {
  if (!path) return "";
  if (path.key) return path.key;
  return [
    path.name || path.ref || path.pathType || "path",
    path.bbox ? path.bbox.minX.toFixed(2) : "0",
    path.bbox ? path.bbox.minY.toFixed(2) : "0",
    path.bbox ? path.bbox.maxX.toFixed(2) : "0",
    path.bbox ? path.bbox.maxY.toFixed(2) : "0",
  ].join(":");
}

// Roads and railways are tap-only selections, but every screen the app can be on needs a URL
// for the router (see "Router" in js/app.js) -- without one, tapping a street rewrote the
// address bar to the Nearby screen's URL while a street was on screen. Roads carry no id, so
// they are keyed exactly the way paths are: what they are called plus where they are.
function roadHashKey(road) {
  if (!road) return "";
  if (road.key) return road.key;
  return [
    road.name || road.ref || road.roadType || "road",
    road.bbox ? road.bbox.minX.toFixed(2) : "0",
    road.bbox ? road.bbox.minY.toFixed(2) : "0",
    road.bbox ? road.bbox.maxX.toFixed(2) : "0",
    road.bbox ? road.bbox.maxY.toFixed(2) : "0",
  ].join(":");
}

// Railways are raw environment features, which do carry an OSM id ("way/30804").
function railwayHashKey(railway) {
  return (railway && railway.properties && railway.properties.id) || "";
}

// Environment labels (named ponds, reserves, commons and localities) are raw GeoJSON
// features rather than point records. Give every labelled feature one stable point so the
// canvas label can open a detail view and the detail view can offer nearby results.
function environmentFeatureAnchor(feature) {
  const geometry = feature && feature.geometry;
  if (!geometry) return null;
  let coordinates = null;
  if (geometry.type === "Point") {
    coordinates = geometry.coordinates;
  } else if (geometry.type === "LineString" && Array.isArray(geometry.coordinates) && geometry.coordinates.length) {
    coordinates = geometry.coordinates[Math.floor(geometry.coordinates.length / 2)];
  } else if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates?.[0]) && geometry.coordinates[0].length) {
    const ring = geometry.coordinates[0];
    coordinates = [
      ring.reduce((sum, point) => sum + Number(point[0]), 0) / ring.length,
      ring.reduce((sum, point) => sum + Number(point[1]), 0) / ring.length,
    ];
  }
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const longitude = Number(coordinates[0]);
  const latitude = Number(coordinates[1]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { point: projectLonLat(longitude, latitude), latitude, longitude };
}

function environmentHashKey(feature) {
  const properties = feature && feature.properties;
  return (properties && properties.id) || (feature && feature.id) || "";
}

function isWaymarkedTrail(path) {
  return Boolean(path) && path.pathType === "waymarked_trail";
}

// --- Path and road feature transforms ---
// projectLonLat and unprojectPoint are defined in the main script and available at call time.

function toPathFeature(feature) {
  if (!feature || !feature.geometry) return null;

  const tags = feature.properties || {};
  const name = tags.name || tags.ref || null;
  const highway = tags.highway || null;
  const designation = String(tags.designation || "").toLowerCase();
  const horse = tags.horse || null;
  const foot = tags.foot || null;
  const access = tags.access || null;

  const pathType = highway === "bridleway"
    || designation.includes("bridleway")
    || horse === "designated"
    ? "bridleway"
    : (designation.includes("byway") || highway === "byway")
      ? "byway"
      : (access === "permissive" || foot === "permissive" || horse === "permissive")
        ? "permissive"
        : (tags.osmcSymbol || tags.trailVisibility)
          ? "waymarked_trail"
          : "trail";

  const segments = lineSegmentsFromGeometry(feature.geometry)
    .map((segment) => segment
      .map(([longitude, latitude]) => projectLonLat(Number(longitude), Number(latitude)))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
    .filter((segment) => segment.length >= 2);

  if (!segments.length) return null;

  const bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let totalLength = 0;

  for (const segment of segments) {
    for (let i = 0; i < segment.length; i += 1) {
      const point = segment[i];
      bbox.minX = Math.min(bbox.minX, point.x);
      bbox.minY = Math.min(bbox.minY, point.y);
      bbox.maxX = Math.max(bbox.maxX, point.x);
      bbox.maxY = Math.max(bbox.maxY, point.y);
      if (i > 0) {
        const prev = segment[i - 1];
        totalLength += Math.hypot(point.x - prev.x, point.y - prev.y);
      }
    }
  }

  const path = {
    name,
    ref: tags.ref || null,
    key: tags.id || feature.id || null,
    pathType,
    highway,
    foot,
    horse,
    access,
    bridge: tags.bridge || null,
    embankment: tags.embankment || null,
    segments,
    bbox,
    totalLength,
  };
  const anchor = pathLabelAnchor(path);
  if (anchor) {
    const lonLat = unprojectPoint(anchor);
    path.point = anchor;
    path.latitude = lonLat.latitude;
    path.longitude = lonLat.longitude;
  }
  path.key = pathHashKey(path);
  return path;
}

function toRoadFeature(feature) {
  if (!feature || !feature.geometry) return null;

  const tags = feature.properties || {};
  const name = tags.name || tags.ref || null;
  const highway = tags.highway || null;
  const service = tags.service || null;
  const ref = tags.ref || null;

  const roadType = highway === "motorway" || highway === "motorway_link"
    ? "motorway"
    : highway === "trunk" || highway === "trunk_link"
      ? "trunk"
      : highway === "primary" || highway === "primary_link"
        ? "primary"
        : highway === "secondary" || highway === "secondary_link"
          ? "secondary"
          : highway === "tertiary" || highway === "tertiary_link"
            ? "tertiary"
            : highway === "residential"
              ? "residential"
              : highway === "service" && service === "alley"
                ? "alley"
                : highway === "service"
                  ? "service"
                  : "unclassified";

  const segments = lineSegmentsFromGeometry(feature.geometry)
    .map((segment) => segment
      .map(([longitude, latitude]) => projectLonLat(Number(longitude), Number(latitude)))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
    .filter((segment) => segment.length >= 2);

  if (!segments.length) return null;

  const bbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const segment of segments) {
    for (const point of segment) {
      bbox.minX = Math.min(bbox.minX, point.x);
      bbox.minY = Math.min(bbox.minY, point.y);
      bbox.maxX = Math.max(bbox.maxX, point.x);
      bbox.maxY = Math.max(bbox.maxY, point.y);
    }
  }

  return { name, ref, roadType, highway, service, bridge: tags.bridge || null, embankment: tags.embankment || null, segments, bbox };
}

// --- Water feature extraction ---

// A point of a water area for its pin (`rings`: the outline, then the islands): the average of the outline where that is in the water
// and off every island, else the middle of the widest-margined stretch of water on a few lines across it.
function waterPin(rings) {
  const average = [0, 1].map((axis) => rings[0].reduce((s, c) => s + c[axis], 0) / rings[0].length);
  const edges = rings.flatMap((ring) => ring.slice(1).map((b, i) => [ring[i], b]));
  const crossingsAt = (y) => edges.filter(([a, b]) => (a[1] > y) !== (b[1] > y))
    .map(([a, b]) => a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])).sort((a, b) => a - b);
  if (crossingsAt(average[1]).filter((x) => x > average[0]).length % 2) return average;
  const narrow = Math.cos((average[1] * Math.PI) / 180); // a degree of longitude, in degrees of latitude
  const margin = ([x, y]) => edges.reduce((least, [a, b]) => {
    const [dx, dy, px, py] = [(b[0] - a[0]) * narrow, b[1] - a[1], (x - a[0]) * narrow, y - a[1]];
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    return Math.min(least, Math.hypot(px - t * dx, py - t * dy));
  }, Infinity);
  const lats = rings[0].map((c) => c[1]);
  const [low, high] = [Math.min(...lats), Math.max(...lats)];
  let best = average;
  let widest = 0;
  for (let i = 1; i < 24; i += 1) {
    const y = low + ((high - low) * i) / 24;
    const xs = crossingsAt(y);
    for (let k = 1; k < xs.length; k += 2) {
      const point = [(xs[k - 1] + xs[k]) / 2, y];
      const room = margin(point);
      if (room > widest) [best, widest] = [point, room];
    }
  }
  return best;
}

// Metres from a point to the nearest point of a pond or lake's shore (`water.waterRings`: its outline, then its islands), 0 in
// the water. The last answer is kept on the water, as lists ask again for the same position. Allocates nothing.
function waterDistanceMetres(latitude, longitude, water) {
  if (latitude === water.measuredLat && longitude === water.measuredLon) return water.measuredMetres;
  const north = toRadians(1) * EARTH_RADIUS_METRES;
  const east = north * Math.cos(toRadians(latitude));
  let inside = false;
  let least = Infinity;
  for (const ring of water.waterRings) {
    for (let i = 1; i < ring.length; i += 1) {
      const ax = (ring[i - 1][0] - longitude) * east;
      const ay = (ring[i - 1][1] - latitude) * north;
      const bx = (ring[i][0] - longitude) * east;
      const by = (ring[i][1] - latitude) * north;
      if ((ay > 0) !== (by > 0) && ax - (ay * (bx - ax)) / (by - ay) > 0) inside = !inside;
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      least = Math.min(least, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  water.measuredLat = latitude;
  water.measuredLon = longitude;
  water.measuredMetres = inside ? 0 : least;
  return water.measuredMetres;
}

// How far a place is, for everything a reader is told and for arrival and visits: a pond or a lake to its shore, else its point.
function placeDistanceMetres(latitude, longitude, item) {
  return item.waterRings ? waterDistanceMetres(latitude, longitude, item) : distanceMetres(latitude, longitude, item.latitude, item.longitude);
}

// False when a pond or lake is certainly not within the box (scanBoundingBox): the box of its outline does not touch it.
function waterInScanBox(box, water) {
  if (!water.waterRings) return pointInScanBox(box, water.latitude, water.longitude);
  if (!box) return true;
  const [minLon, minLat, maxLon, maxLat] = water.waterBox;
  return maxLat >= box.minLat && minLat <= box.maxLat && maxLon >= box.minLon && minLon <= box.maxLon;
}

// Outlines of one name this near are one lake; further apart they are lakes of their own.
const WATER_SAME_LAKE_METRES = 100;

// One item a name, so a river mapped in many pieces is one, but lakes of one name that lie apart are items of their own.
// Outlines of one relation ("relation/1", "relation/1/1") or near each other are one item, which holds them all.
function extractWaterFeatures(features) {
  const byName = new Map();
  const relationOf = (id) => (/^relation\/\d+/.exec(id || "") || [id])[0];
  const boxOf = (rings) => {
    const points = rings.flat();
    const lons = points.map((c) => c[0]);
    const lats = points.map((c) => c[1]);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  };
  for (const feature of features) {
    const p = feature.properties;
    if (!p || !p.name) continue;
    if (p.featureType !== "hydrology_area" && p.featureType !== "hydrology_line") continue;
    const geom = feature.geometry;
    if (!geom) continue;
    const rings = geom.type === "Polygon" && geom.coordinates[0] && geom.coordinates[0].length ? geom.coordinates : null;
    const line = geom.type === "LineString" && geom.coordinates.length ? geom.coordinates : null;
    if (!rings && !line) continue;
    const named = byName.get(p.name) || [];
    byName.set(p.name, named);
    const lakes = named.filter((water) => water.waterRings);
    if (named.length && (!rings || !lakes.length)) continue;
    const box = rings && boxOf(rings);
    // Outlines are measured only where the boxes round them are near: 0.002 of a degree is more than WATER_SAME_LAKE_METRES either way.
    const near = ([west, south, east, north]) => box[0] <= east + 0.002 && box[2] >= west - 0.002 && box[1] <= north + 0.002 && box[3] >= south - 0.002;
    const lake = rings && lakes.find((water) => relationOf(water.id) === relationOf(p.id)
      || near(water.waterBox) && rings[0].some(([lon, lat]) => waterDistanceMetres(lat, lon, { waterRings: water.waterRings }) <= WATER_SAME_LAKE_METRES));
    if (lake) {
      lake.waterRings = [...lake.waterRings, ...rings];
      lake.waterBox = boxOf(lake.waterRings);
      continue;
    }
    const [lng, lat] = rings ? waterPin(rings) : line[Math.floor(line.length / 2)];
    named.push({
      id: p.id,
      name: p.name,
      featureType: p.featureType,
      waterway: p.waterway || null,
      latitude: lat,
      longitude: lng,
      point: projectLonLat(lng, lat),
      ...(rings ? { waterRings: rings, waterBox: box } : {}),
    });
  }
  return [...byName.values()].flat();
}

function waterHashKey(water) {
  return water.id || water.name;
}

// --- Folklore normalization ---
// Depends on classifyFolkloreCategory, classifyFolkloreTopics, buildFolkloreCategoryTags from categories.js

// URLs to `{ url, title }`, titled from the dataset's `link_titles` map (scripts/fetch-link-titles.js),
// skipping blanks and repeats.
function folkloreLinks(urls, titleFor) {
  const seen = new Set();
  const links = [];
  for (const value of urls) {
    const url = typeof value === "string" ? value.trim() : "";
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({ url, title: titleFor(url) });
  }
  return links;
}

function normalizeFolkloreLocations(data) {
  const input = Array.isArray(data && data.locations) ? data.locations : [];
  const linkTitles = data && data.link_titles && typeof data.link_titles === "object" ? data.link_titles : {};
  const titleFor = (url) => (typeof linkTitles[url] === "string" && linkTitles[url].trim() ? linkTitles[url] : null);
  return input
    .filter((item) => !isGenericFolkloreLocation(item))
    .map((item, index) => {
      const coords = parseFolkloreCoordinates(item && item.coordinates);
      if (!coords) return null;
      const sourceLinks = folkloreLinks(Array.isArray(item.source_links) ? item.source_links : (Array.isArray(item.sources) ? item.sources : []), titleFor);
      // The same page is never listed twice on one place: a URL already under Sources is dropped here.
      const seenUrls = new Set(sourceLinks.map((link) => link.url));
      const externalLinks = folkloreLinks((Array.isArray(item.external_links) ? item.external_links : []).map((link) => link && link.url), titleFor)
        .filter((link) => !seenUrls.has(link.url));
      const folkloreCategory = classifyFolkloreCategory(item);
      const folkloreTopics = classifyFolkloreTopics(item);
      const summary = item.folklore_summary || item.story_summary || item.story || "";
      return {
        id: item.id || `folklore-${index + 1}`,
        linkedOsmId: /^(node|way|relation)\/\d+$/.test(item.osm_id || "") ? item.osm_id : null,
        name: item.name || "Folklore location",
        category: folkloreCategory,
        categoryTags: buildFolkloreCategoryTags(item),
        folkloreCategory,
        folkloreTopics,
        categoryLabel: folkloreCategory === "legend" ? "Folklore" : folkloreCategory === "plaque" ? "Plaque" : "History",
        type: item.type || null,
        area: item.area || item.location_description || null,
        ...(folkloreCategory === "plaque" ? {} : { confidence: item.confidence || null }),
        address: item.address || null,
        // A plaque in the dataset: what the plaque collections are built from (js/collections.js).
        ...(item.plaque ? { folklorePlaque: true, plaqueDetails: {
          subject: item.plaque.subject || null,
          scheme: item.plaque.scheme_or_authority || null,
          inscription: item.plaque.inscription_or_summary || null,
        } } : {}),
        // The linked OSM place keeps its own category and label (reconcileLinkedLandmarks).
        ...(item.keeps_category ? { keepsCategory: true } : {}),
        // When the connection began, with its source (data/**): a plaque's sits in the plaque block, a history entry's at the top.
        ...((item.era || (item.plaque && item.plaque.era)) ? { era: item.era || item.plaque.era } : {}),
        latitude: coords.latitude,
        longitude: coords.longitude,
        point: projectLonLat(coords.longitude, coords.latitude),
        folkloreSummary: summary,
        sourceLinks,
        externalLinks,
        source: "Folklore dataset",
        dataSource: "folklore",
      };
    })
    .filter(Boolean);
}

// Only reviewed ID links combine sources. A building and a plaque on its wall,
// or two different plaques on one house, must remain separate map objects.
function reconcileLinkedLandmarks(places) {
  const byId = new Map(places.map((place) => [place.id, place]));
  const links = new Map(places.filter((place) => place.linkedOsmId).map((place) => [place.linkedOsmId, place]));
  const seen = new Set();
  return places.flatMap((place) => {
    const id = place.linkedOsmId || place.id;
    const curated = links.get(id);
    if (!curated) return [place];
    if (seen.has(id)) return [];
    seen.add(id);
    const osm = byId.get(id);
    const merged = { ...curated, ...(osm || {}), id, linkedOsmId: id, name: osm?.name || curated.name };
    if (isPlaqueCategory(curated)) delete merged.confidence;
    const kept = curated.keepsCategory && osm ? osm : curated;
    return [{
      ...merged,
      aliasIds: Array.from(new Set([curated.id, ...(curated.aliasIds || [])])).filter((alias) => alias !== id),
      category: kept.category,
      categoryLabel: isBluePlaqueCategory(curated) ? "Blue plaque" : kept.categoryLabel,
      categoryTags: Array.from(new Set([...(merged.categoryTags || []), ...(curated.categoryTags || [])])),
      findSlug: osm?.findSlug || curated.findSlug || null,
      ...(curated.plaqueSlug ? { plaqueSlug: curated.plaqueSlug } : {}),
      verifiedAt: osm?.verifiedAt || curated.verifiedAt || null,
      era: curated.era || osm?.era || null,
      folkloreTopics: curated.folkloreTopics,
      folkloreSummary: curated.folkloreSummary,
      sourceLinks: curated.sourceLinks,
      externalLinks: curated.externalLinks,
      address: merged.address || curated.address,
      source: "OpenStreetMap + Folklore dataset",
    }];
  });
}

function isGenericFolkloreLocation(item) {
  const blob = [
    item && item.type,
    item && item.name,
    Array.isArray(item && item.category) ? item.category.join(" ") : item && item.category,
    item && item.location_description,
    item && item.notes,
  ].filter(Boolean).join(" ").toLowerCase();
  const precision = String(item && item.location_precision || "").toLowerCase();
  return blob.includes("generic location")
    || precision.startsWith("general_")
    || blob.includes("general location credit");
}

function parseFolkloreCoordinates(coordinates) {
  if (!coordinates || typeof coordinates !== "object") return null;
  const latitude = finiteCoordinate(coordinates.lat ?? coordinates.latitude);
  const longitude = finiteCoordinate(coordinates.lng ?? coordinates.lon ?? coordinates.longitude);
  if (latitude == null || longitude == null) return null;
  return { latitude, longitude };
}

// --- Event normalization ---
// Events are time-bound landmarks: merged into state.landmarks (js/loader.js) exactly like
// folklore locations, so they get clustering, search, filtering and routing for free.
// scripts/prune_past_events.js keeps data/events.json itself from accumulating expired rows
// (the actual fix for shipping dead data to every client); isEventPast() below is the second
// line of defence -- a past event is dropped here too, before it ever enters state.landmarks,
// so a stale cached copy of the file can't put one on the map either. Keep
// EVENT_DEFAULT_DURATION_MS in sync with scripts/prune_past_events.js.
//
// isEventTooFarAhead() is a separate, one-directional cap: the map only shows an event once
// it's within a week of starting, even if the source data already carries it months out (the
// weekly ledger report is expected to grow its own longer-range view of upcoming events
// independently -- this cap is an app/map display decision only, not a data-retention one, so
// it belongs here rather than in the pruning script or any report generator).

const EVENT_DEFAULT_DURATION_MS = 24 * 60 * 60 * 1000; // assumed run time for an event with no endsAt
const EVENT_SHOW_AHEAD_MS = 7 * 24 * 60 * 60 * 1000; // don't show an event until it's within a week out

function eventTimeWindow(event) {
  const starts = event && event.startsAt ? new Date(event.startsAt).getTime() : NaN;
  if (!Number.isFinite(starts)) return null;
  const endsRaw = event && event.endsAt ? new Date(event.endsAt).getTime() : NaN;
  const ends = Number.isFinite(endsRaw) ? endsRaw : starts + EVENT_DEFAULT_DURATION_MS;
  return { starts, ends };
}

function isEventPast(event, nowMs = Date.now()) {
  const window = eventTimeWindow(event);
  return !window || window.ends < nowMs; // malformed (no parseable startsAt) can't be shown either
}

// An event already live (however long ago it started) is never "too far ahead" -- this only
// holds back something that hasn't started yet, until it's within a week of starting.
function isEventTooFarAhead(event, nowMs = Date.now()) {
  const window = eventTimeWindow(event);
  return Boolean(window) && window.starts > nowMs + EVENT_SHOW_AHEAD_MS;
}

function isEventLive(event, nowMs = Date.now()) {
  const window = eventTimeWindow(event);
  return Boolean(window) && window.starts <= nowMs && nowMs <= window.ends;
}

function normalizeEventLocations(data, nowMs = Date.now()) {
  const input = Array.isArray(data && data.events) ? data.events : [];
  return input
    .map((item, index) => {
      const latitude = finiteCoordinate(item && (item.lat ?? item.latitude));
      const longitude = finiteCoordinate(item && (item.lon ?? item.lng ?? item.longitude));
      if (latitude == null || longitude == null) return null;
      return {
        id: (item && item.id) || `event-${index + 1}`,
        name: (item && item.name) || "Forest event",
        description: (item && item.description) || null,
        startsAt: (item && item.startsAt) || null,
        endsAt: (item && item.endsAt) || null,
        sourceUrl: (item && item.sourceUrl) || null,
        category: "event",
        categoryTags: ["event"],
        categoryLabel: "Event",
        latitude,
        longitude,
        point: projectLonLat(longitude, latitude),
        dataSource: "event",
      };
    })
    .filter(Boolean)
    .filter((event) => !isEventPast(event, nowMs) && !isEventTooFarAhead(event, nowMs));
}
