'use strict';
// Offline helpers that check a place's coordinates against the street named in its address.
// Used by test/place-address-coordinates.test.js and by the plaque geocoding scripts.
// No network access: roads come from data/local-roads.geojson, buildings from
// data/local-environment-buildings.geojson.

const STREET_SUFFIX = /\b(road|street|hill|lane|way|avenue|close|drive|path|hoppett|crescent|rise|walk|grove|uplands|gardens|place|row|green|court|square|terrace|view|park|mews|alley|broadway|end|approach)$/;
const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
const DEFAULT_THRESHOLD_M = 50;
const DEFAULT_BUILDING_THRESHOLD_M = 25;

function normaliseStreetName(name) {
  return String(name || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function toRad(d) { return d * Math.PI / 180; }

function haversineMetres(lat1, lon1, lat2, lon2) {
  const R = 6371008.8;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Local flat projection (metres) around a reference latitude; fine at street scale.
function project(lat, lon, refLat) {
  const R = 6371008.8;
  return { x: toRad(lon) * Math.cos(toRad(refLat)) * R, y: toRad(lat) * R };
}

function pointToSegmentMetres(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Distance in metres from a point to a polyline given as GeoJSON [lon, lat] pairs.
function distanceToPolylineMetres(lat, lon, coords) {
  if (!coords || !coords.length) return Infinity;
  const p = project(lat, lon, lat);
  const pts = coords.map(c => project(c[1], c[0], lat));
  if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, pointToSegmentMetres(p, pts[i - 1], pts[i]));
  return best;
}

function pointInRing(lat, lon, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Distance in metres to a polygon footprint (0 when inside). Uses the outer ring only.
function distanceToPolygonMetres(lat, lon, polygonCoords) {
  const ring = polygonCoords && polygonCoords[0];
  if (!ring || !ring.length) return Infinity;
  if (pointInRing(lat, lon, ring)) return 0;
  return distanceToPolylineMetres(lat, lon, ring);
}

function buildRoadIndex(geojson) {
  const byName = new Map();
  for (const f of (geojson && geojson.features) || []) {
    const name = f.properties && f.properties.name;
    if (!name || !f.geometry) continue;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates]
      : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    if (!lines.length) continue;
    const key = normaliseStreetName(name);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(...lines);
  }
  return { byName };
}

// Nearest distance to any segment sharing the street's normalised name; null if unknown.
function distanceToStreetMetres(index, street, lat, lon) {
  const lines = index.byName.get(normaliseStreetName(street));
  if (!lines) return null;
  let best = Infinity;
  for (const line of lines) best = Math.min(best, distanceToPolylineMetres(lat, lon, line));
  return best;
}

function buildingFootprints(geojson) {
  const out = [];
  for (const f of (geojson && geojson.features) || []) {
    if (!f.geometry) continue;
    if (f.geometry.type === 'Polygon') out.push(f.geometry.coordinates);
    else if (f.geometry.type === 'MultiPolygon') for (const p of f.geometry.coordinates) out.push(p);
  }
  return out;
}

function distanceToNearestBuildingMetres(footprints, lat, lon) {
  // Cheap bounding prefilter (about 200 m) before exact geometry.
  const dLat = 0.002, dLon = 0.0032;
  let best = Infinity;
  for (const poly of footprints) {
    const ring = poly[0];
    if (!ring || !ring.length) continue;
    const c = ring[0];
    if (Math.abs(c[1] - lat) > dLat || Math.abs(c[0] - lon) > dLon) continue;
    best = Math.min(best, distanceToPolygonMetres(lat, lon, poly));
    if (best === 0) break;
  }
  return best;
}

// Candidate street names named by an address, most specific first. Each candidate is the
// trailing run of words of a comma part, with any leading house number removed, so
// "Entrance to Nafferton Rise" yields "entrance to nafferton rise", "to nafferton rise",
// "nafferton rise". Callers pick the first that exists in their roads data.
function streetCandidatesFromAddress(address) {
  if (!address) return [];
  const parts = String(address).split(',').map(s => s.replace(POSTCODE, '').trim()).filter(Boolean);
  const out = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    // "311 High Road / formerly 2 Traps Hill": the current address is the first alternative.
    let part = parts[i].split(/\s\/\s/)[0].trim();
    const unnumbered = part.replace(/^\d+[a-z]?(\s*[-–/]\s*\d+[a-z]?)?\s+/i, '');
    const norm = normaliseStreetName(unnumbered);
    if (!norm) continue;
    if (!STREET_SUFFIX.test(norm)) {
      // A part led by a house number names a street even without a street word ("28 Bushwood").
      if (unnumbered !== part && !out.includes(norm)) out.push(norm);
      continue;
    }
    const words = norm.split(' ');
    for (let k = 0; k < words.length - 1; k++) {
      const cand = words.slice(k).join(' ');
      if (STREET_SUFFIX.test(cand) && !out.includes(cand)) out.push(cand);
    }
  }
  return out;
}

function houseNumberFromAddress(address) {
  const m = String(address || '').match(/(?:^|,\s*)(\d+[a-z]?)(?:\s*[-–/]\s*\d+[a-z]?)?\s+[A-Za-z]/);
  return m ? m[1] : null;
}

// The district words an address carries ("Leytonstone" in "High Road, Leytonstone E11").
function localitiesFromAddress(address) {
  return String(address || '').split(',')
    .map(part => normaliseStreetName(part.replace(POSTCODE, '').trim().replace(/\b[A-Z]{1,2}\d[A-Z\d]?$/i, '')))
    .filter(part => part && !/\d/.test(part) && !STREET_SUFFIX.test(part));
}

// Find the street an address names in the roads data. { street, distanceM } or null.
// The roads data names some streets with their district ("High Road Leytonstone"), which is tried
// before the bare name so that a same-named street elsewhere is not measured instead.
function streetDistanceForAddress(index, address, lat, lon) {
  const localities = localitiesFromAddress(address);
  for (const cand of streetCandidatesFromAddress(address)) {
    for (const street of [...localities.map(locality => `${cand} ${locality}`), cand]) {
      const d = distanceToStreetMetres(index, street, lat, lon);
      if (d !== null) return { street, distanceM: d };
    }
  }
  return null;
}

function coordsOf(place) {
  const c = place && place.coordinates;
  if (!c) return null;
  const lat = c.latitude ?? c.lat;
  const lon = c.longitude ?? c.lng ?? c.lon;
  return typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : null;
}

const PRECISE_PRECISIONS = new Set(['mapped_plaque_point', 'gps_precise', 'geocoded_address']);

// True when a place's labels claim its point is exact: a precise `location_precision`, or a
// `confidence` that starts "high" without qualifying the coordinate as approximate/low.
function claimsPreciseCoordinates(place) {
  if (PRECISE_PRECISIONS.has(place.location_precision)) return true;
  const conf = String(place.confidence || '').toLowerCase();
  return /^high/.test(conf) && !/approximate|centroid|\blow\b/.test(conf);
}

// Pure decision for geocoder candidates. Never picks "the best of a bad lot": a candidate is
// accepted only when it is within thresholdM of the street the address names and, if footprints
// are supplied, within buildingThresholdM of a building. All passing candidates must agree
// (within thresholdM of each other), otherwise the entry goes to review and stays unchanged.
//   input:  { address, candidates: [{ lat, lon, source }], roadIndex, footprints?, thresholdM?, buildingThresholdM? }
//   output: { status: 'accept'|'review', chosen, candidates: [{..., streetDistanceM, buildingDistanceM, passes, reasons}], reasons }
function decideGeocodeCandidate(input) {
  const thresholdM = input.thresholdM ?? DEFAULT_THRESHOLD_M;
  const buildingM = input.buildingThresholdM ?? DEFAULT_BUILDING_THRESHOLD_M;
  const reasons = [];
  const evaluated = (input.candidates || []).map(c => {
    const r = [];
    const street = streetDistanceForAddress(input.roadIndex, input.address, c.lat, c.lon);
    let streetDistanceM = null;
    if (!street) r.push('street named in the address was not found in the roads data');
    else {
      streetDistanceM = Math.round(street.distanceM);
      if (street.distanceM > thresholdM) r.push(`${streetDistanceM} m from ${street.street}, over the ${thresholdM} m limit`);
    }
    let buildingDistanceM = null;
    if (input.footprints) {
      const b = distanceToNearestBuildingMetres(input.footprints, c.lat, c.lon);
      buildingDistanceM = Number.isFinite(b) ? Math.round(b) : null;
      if (buildingDistanceM === null || buildingDistanceM > buildingM) r.push(`not within ${buildingM} m of a building footprint`);
    }
    return { ...c, street: street ? street.street : null, streetDistanceM, buildingDistanceM, passes: r.length === 0, reasons: r };
  });
  if (!evaluated.length) reasons.push('no candidates returned');
  const passing = evaluated.filter(c => c.passes);
  if (evaluated.length && !passing.length) reasons.push('no candidate agrees with the named street');
  let chosen = null;
  if (passing.length) {
    const spread = Math.max(...passing.map(a => Math.max(...passing.map(b => haversineMetres(a.lat, a.lon, b.lat, b.lon)))));
    if (spread > thresholdM) reasons.push(`passing candidates disagree by ${Math.round(spread)} m`);
    else chosen = passing[0];
  }
  return { status: chosen ? 'accept' : 'review', chosen, candidates: evaluated, reasons };
}

const REVIEW_LIST_PATH = require('path').join(__dirname, '..', '..', 'out', 'geocode-review.json');

// Loads roads and building footprints from the committed GeoJSON (offline).
function loadGeoContext() {
  const fs = require('fs');
  const dir = require('path').join(__dirname, '..', '..', 'data');
  const read = f => JSON.parse(fs.readFileSync(require('path').join(dir, f), 'utf8'));
  return {
    roadIndex: buildRoadIndex(read('local-roads.geojson')),
    footprints: buildingFootprints(read('local-environment-buildings.geojson')),
  };
}

// Writes the geocoder's review list (gitignored out/ path) so a person can pick or reject
// candidates. Entries are left unchanged in the dataset.
function writeReviewList(entries, file) {
  const fs = require('fs');
  const target = file || REVIEW_LIST_PATH;
  fs.mkdirSync(require('path').dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ generated: 'by scripts/geocode_plaques*.js', count: entries.length, entries }, null, 2) + '\n');
  return target;
}

// One review-list record for a place the decision refused to move.
function reviewRecord(place, decision) {
  const c = geoCoordsSafe(place);
  return { name: place.name, address: place.address, currentCoordinates: c, reasons: decision.reasons, candidates: decision.candidates };
}
function geoCoordsSafe(place) { return coordsOf(place); }

module.exports = {
  REVIEW_LIST_PATH,
  loadGeoContext,
  writeReviewList,
  reviewRecord,
  DEFAULT_THRESHOLD_M,
  normaliseStreetName,
  haversineMetres,
  distanceToPolylineMetres,
  distanceToPolygonMetres,
  buildRoadIndex,
  distanceToStreetMetres,
  buildingFootprints,
  distanceToNearestBuildingMetres,
  streetCandidatesFromAddress,
  houseNumberFromAddress,
  streetDistanceForAddress,
  coordsOf,
  claimsPreciseCoordinates,
  PRECISE_PRECISIONS,
  decideGeocodeCandidate,
};
