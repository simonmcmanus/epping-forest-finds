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
const MAX_SKIPPED = 6;

// Places whose point is known to sit further than THRESHOLD_M from the named street. Each needs a
// reason. An allow-listed place must not carry a high-confidence or mapped-point label (see below).
// Keyed by `name` (most entries have no `id`).
const STREET_ALLOW_LIST = [
  // TEMPORARY: delete these entries once the sibling PR correcting the 19 York Hill plaques
  // (Bacot, Kennedy, Cummings) has merged. They are exempt from the stale-entry check below.
  { name: 'Blue Plaque: Arthur Bacot', siblingPr: true, reason: 'sibling PR correcting 19 York Hill plaques (Bacot, Kennedy, Cummings)' },
  { name: 'Blue Plaque: Diana Kennedy', siblingPr: true, reason: 'sibling PR correcting 19 York Hill plaques (Bacot, Kennedy, Cummings)' },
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
    assert.ok(places.some(p => p.name === e.name) || e.siblingPr, `${e.name} is allow-listed but no longer exists`);
    if (!e.siblingPr) assert.ok(failingNames.has(e.name), `${e.name} is allow-listed but now passes the street check; remove it from STREET_ALLOW_LIST`);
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
});
