'use strict';
// Issue #1182: a place's coordinates must agree with the street its address names.
// Offline and deterministic: uses data/local-roads.geojson only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const geo = require('../scripts/lib/place-geo.js');

const ROOT = path.join(__dirname, '..');
const places = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'epping_forest_folklore_locations.json'), 'utf8')).locations;
const roadIndex = geo.buildRoadIndex(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'local-roads.geojson'), 'utf8')));

const THRESHOLD_M = 50;
// Entries whose street is not in the roads data are skipped, not passed. This caps how many may be
// skipped so a new unchecked entry has to be looked at (raise it only with a reason).
// Nine: four older entries, plus five Leyton and Walthamstow plaques where there is no mapped road to
// measure (two bridge or viaduct sites, a street west of the roads query, a court and a park).
const MAX_SKIPPED = 9;

// Places whose point is known to sit further than THRESHOLD_M from the named street. Each needs a
// reason. An allow-listed place must not carry a high-confidence or mapped-point label (see below).
// Keyed by `name` (most entries have no `id`).
const STREET_ALLOW_LIST = [
  { name: 'Blue Plaque: Charles Frederick Clark', reason: 'unverified placeholder coordinate awaiting a source (#1183)' },
  { name: 'Blue Plaque: Epping Charter Market', reason: 'unverified placeholder coordinate awaiting a source (#1183)' },
  { name: 'Blue Plaque: Sir William Addison', reason: 'unverified placeholder coordinate awaiting a source (#1183)' },
  { name: 'Blue Plaque: Ernest Wythes', reason: 'unverified placeholder coordinate awaiting a source (#1183)' },
  { name: 'Blue Plaque: Percy Thompson', reason: 'unverified placeholder coordinate awaiting a source (#1183)' },
  { name: 'Blue Plaque: The Cock Tavern', reason: 'Walthamstow High Street is pedestrianised, so the roads data has only other High Streets' },
  { name: "Blue Plaque: Manze's Pie and Mash Shop", reason: 'Walthamstow High Street is pedestrianised, so the roads data has only other High Streets' },
  { name: 'Blue Plaque: Madge Gill', reason: 'Walthamstow High Street is pedestrianised, so the roads data has only other High Streets' },
  { name: 'Blue Plaque: Essex Cricket Pavilion', reason: 'the old pavilion stands well back from High Road Leyton, behind the frontage' },
  { name: 'Blue Plaque: West Ham Union Workhouse', reason: 'the former workhouse stands back from the estate road named in its address' },
];

const allowed = new Map(STREET_ALLOW_LIST.map(e => [e.name, e]));

function checkAddressedPlaces() {
  const failing = [];
  const skipped = [];
  let checked = 0;
  for (const place of places) {
    if (!place.address) continue;
    const c = geo.coordsOf(place);
    if (!c) continue;
    const hit = geo.streetDistanceForAddress(roadIndex, place.address, c.lat, c.lon);
    if (!hit) { skipped.push(place.name); continue; }
    checked++;
    if (hit.distanceM > THRESHOLD_M) failing.push({ name: place.name, street: hit.street, distanceM: Math.round(hit.distanceM), address: place.address });
  }
  return { failing, skipped, checked };
}

test('every addressed place sits within 50 m of the street its address names, or is allow-listed with a reason', () => {
  const { failing } = checkAddressedPlaces();
  const unexplained = failing.filter(f => !allowed.has(f.name));
  assert.deepEqual(unexplained.map(f => `${f.name}: ${f.distanceM} m from ${f.street} (${f.address})`), [],
    `These places are more than ${THRESHOLD_M} m from the street in their address. Correct the coordinates, or add the place to STREET_ALLOW_LIST with a reason.`);
});

test('allow-list entries have a reason and still need it', () => {
  const { failing } = checkAddressedPlaces();
  const failingNames = new Set(failing.map(f => f.name));
  for (const e of STREET_ALLOW_LIST) {
    assert.ok(e.reason && e.reason.length > 10, `${e.name} needs a reason`);
    assert.ok(places.some(p => p.name === e.name), `${e.name} is allow-listed but no longer exists`);
    assert.ok(failingNames.has(e.name), `${e.name} is allow-listed but now passes the street check; remove it from STREET_ALLOW_LIST`);
  }
});

test('the number of addressed places skipped because their street is not in the roads data stays bounded', () => {
  const { skipped, checked } = checkAddressedPlaces();
  console.log(`street check: ${checked} checked, ${skipped.length} skipped (${skipped.join('; ')})`);
  assert.ok(checked >= 45, `only ${checked} places were checked against a street`);
  assert.ok(skipped.length <= MAX_SKIPPED, `${skipped.length} addressed places have no matching street in the roads data (limit ${MAX_SKIPPED}): ${skipped.join('; ')}`);
});

test('street parsing finds the named street in typical plaque addresses', () => {
  const first = a => geo.streetCandidatesFromAddress(a)[0];
  assert.equal(first('Swiss Cottage, 40 Baldwins Hill, Loughton IG10 1SF'), 'baldwins hill');
  assert.equal(first('47/49 Baldwins Hill, Loughton IG10 1SF'), 'baldwins hill');
  assert.equal(first('311 High Road, Loughton IG10 1AH / formerly 2 Traps Hill'), 'high road');
  assert.equal(first('Epping Water Tower, High Street, Epping'), 'high street');
  assert.equal(first('Staples Road Junior School, Staples Road, Loughton IG10 1HR'), 'staples road');
  assert.equal(first('Epping'), undefined);
  assert.equal(first('1-6 Church End, Walthamstow E17'), 'church end');
  assert.equal(first('28 Bushwood, Leytonstone'), 'bushwood');
});

test('a street the roads data names with its district is measured, not a same-named street elsewhere', () => {
  const road = (name, lat) => ({ geometry: { type: 'LineString', coordinates: [[0.0, lat], [0.002, lat]] }, properties: { name } });
  const index = geo.buildRoadIndex({ features: [road('High Road', 51.66), road('High Road Leytonstone', 51.56)] });
  const hit = geo.streetDistanceForAddress(index, '742 High Road, Leytonstone E11', 51.5601, 0.001);
  assert.equal(hit.street, 'high road leytonstone');
  assert.ok(hit.distanceM < 50);
  assert.equal(geo.streetDistanceForAddress(index, '1 High Road, Loughton', 51.6601, 0.001).street, 'high road');
});

// ---- Labels depend on the check (issue #1182, scope item 2) ----

function labelViolations(list, index, allowList) {
  const out = [];
  for (const place of list) {
    if (!place.address || !geo.claimsPreciseCoordinates(place)) continue;
    const entry = allowList.find(e => e.name === place.name);
    if (entry) { out.push(`${place.name}: allow-listed (${entry.reason}) but still labelled precise`); continue; }
    const c = geo.coordsOf(place);
    const hit = c && geo.streetDistanceForAddress(index, place.address, c.lat, c.lon);
    if (hit && hit.distanceM > THRESHOLD_M) out.push(`${place.name}: labelled precise but ${Math.round(hit.distanceM)} m from ${hit.street}`);
  }
  return out;
}

test('a place labelled mapped_plaque_point, gps_precise, geocoded_address or high confidence must pass the street check', () => {
  assert.deepEqual(labelViolations(places, roadIndex, STREET_ALLOW_LIST), [],
    'Labels claiming precise coordinates (location_precision mapped_plaque_point/gps_precise/geocoded_address, or confidence starting "high" without "approximate") are only allowed on places within 50 m of their named street. Downgrade the label (for example "approximate for coordinate") or correct the point; allow-listed places must not carry precise labels.');
});

test('the label rule rejects a precisely-labelled point far from its street and an allow-listed place that keeps the label', () => {
  const index = geo.buildRoadIndex({ features: [{ geometry: { type: 'LineString', coordinates: [[0.05, 51.65], [0.052, 51.65]] }, properties: { name: 'Test Road' } }] });
  const far = { name: 'Far', address: '1 Test Road, Loughton', coordinates: { latitude: 51.6509, longitude: 0.051 }, location_precision: 'mapped_plaque_point', confidence: 'high for plaque/address' };
  const near = { ...far, name: 'Near', coordinates: { latitude: 51.65001, longitude: 0.051 } };
  const honest = { ...far, name: 'Honest', location_precision: 'public_address_known_coordinates_approximate', confidence: 'high for plaque/address, approximate for coordinate' };
  assert.equal(labelViolations([far, near, honest], index, []).length, 1);
  assert.match(labelViolations([far], index, [])[0], /Far: labelled precise but \d+ m from test road/);
  assert.match(labelViolations([far], index, [{ name: 'Far', reason: 'documented exception' }])[0], /allow-listed .* still labelled precise/);
});

test('addressed places whose coordinates are described as approximate or a postcode centroid are not labelled precise', () => {
  const bad = places.filter(p => {
    if (!p.address) return false;
    const text = `${p.coordinates && p.coordinates.accuracy} ${p.coordinates && p.coordinates.source}`;
    return /approximate|postcode.?centroid/i.test(text) && geo.claimsPreciseCoordinates(p);
  }).map(p => p.name);
  assert.deepEqual(bad, [], 'These places say their coordinates are approximate or a postcode centroid, yet are labelled precise.');
});

// ---- Stacked points (issue #1182, scope item 4) ----

const STACK_DISTANCE_M = 3;
// Places on the same building legitimately share a point when they share an address (for example
// two plaques at 91 Staples Road). Anything else needs an entry here: { names: [nameA, nameB], reason }.
const STACK_ALLOW_LIST = [
  { names: ['Blue Plaque: Sir William Addison', 'Blue Plaque: Ernest Wythes'], reason: 'identical placeholder coordinates awaiting a source (#1183)' },
];

test('stack allow-list entries have a reason', () => {
  for (const e of STACK_ALLOW_LIST) {
    assert.ok(e.reason && e.reason.length > 10, `${e.names.join(' / ')} needs a reason`);
  }
});

function stackedPairs(list) {
  const norm = a => geo.normaliseStreetName(a);
  const claimants = list.filter(p => geo.coordsOf(p) && (geo.PRECISE_PRECISIONS.has(p.location_precision) || (p.address && geo.streetCandidatesFromAddress(p.address).length)));
  const out = [];
  for (let i = 0; i < claimants.length; i++) {
    for (let j = i + 1; j < claimants.length; j++) {
      const a = claimants[i], b = claimants[j], ca = geo.coordsOf(a), cb = geo.coordsOf(b);
      const d = geo.haversineMetres(ca.lat, ca.lon, cb.lat, cb.lon);
      if (d > STACK_DISTANCE_M) continue;
      if (a.address && b.address && norm(a.address) === norm(b.address)) continue;
      if ((a.aliases || []).includes(b.name) || (b.aliases || []).includes(a.name)) continue;
      if (STACK_ALLOW_LIST.some(e => (e.names[0] === a.name && e.names[1] === b.name) || (e.names[0] === b.name && e.names[1] === a.name))) continue;
      out.push(`${a.name} and ${b.name}: ${d.toFixed(1)} m apart${d === 0 ? ' (identical coordinates, likely a shared placeholder or postcode centroid)' : ''}`);
    }
  }
  return out;
}

test('places with an address or a precise label are not stacked on one point unless they share an address', () => {
  assert.deepEqual(stackedPairs(places), [],
    `These places with different addresses sit within ${STACK_DISTANCE_M} m of each other. Give each its own point, or add the pair to STACK_ALLOW_LIST with a reason.`);
});

test('the stacked-point rule flags different addresses on one point and accepts two plaques at one address', () => {
  const mk = (name, address, lat = 51.65, lon = 0.05) => ({ name, address, coordinates: { latitude: lat, longitude: lon }, location_precision: 'gps_precise' });
  assert.equal(stackedPairs([mk('A', '1 High Road, Epping'), mk('B', '3 High Road, Epping')]).length, 1);
  assert.equal(stackedPairs([mk('A', '1 High Road, Epping'), mk('B', '1 High Road, Epping')]).length, 0);
  assert.equal(stackedPairs([mk('A', '1 High Road, Epping'), mk('B', '3 High Road, Epping', 51.651)]).length, 0);
});
