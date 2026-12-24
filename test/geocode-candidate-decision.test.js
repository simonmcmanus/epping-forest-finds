'use strict';
// Issue #1182: a geocoder candidate is accepted only when it agrees with the named street (and a
// building footprint); otherwise the place goes to a review list and is left unchanged. Offline.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeTempDir } = require('./helpers/make-temp-dir');
const geo = require('../scripts/lib/place-geo.js');

// Test Road runs east-west at lat 51.65 (about 0.0014 degrees of longitude per 100 m... 0.001 = ~69 m).
const roadIndex = geo.buildRoadIndex({ features: [
  { geometry: { type: 'LineString', coordinates: [[0.05, 51.65], [0.053, 51.65]] }, properties: { name: 'Test Road' } },
  { geometry: { type: 'LineString', coordinates: [[0.06, 51.66], [0.063, 51.66]] }, properties: { name: 'Other Street' } },
] });
const footprints = geo.buildingFootprints({ features: [
  { geometry: { type: 'Polygon', coordinates: [[[0.0510, 51.65004], [0.0511, 51.65004], [0.0511, 51.65012], [0.0510, 51.65012], [0.0510, 51.65004]]] }, properties: {} },
] });
const address = '19 Test Road, Loughton IG10 1RL';

test('a candidate on the named street and beside a building is accepted', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, footprints, candidates: [{ lat: 51.65008, lon: 0.05105, source: 'nominatim' }] });
  assert.equal(d.status, 'accept');
  assert.equal(d.chosen.source, 'nominatim');
  assert.ok(d.chosen.streetDistanceM <= 10);
  assert.equal(d.chosen.buildingDistanceM, 0);
});

test('a lone candidate on a different street is sent to review, never taken as the best available', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, footprints, candidates: [{ lat: 51.66, lon: 0.0615, source: 'nominatim' }] });
  assert.equal(d.status, 'review');
  assert.equal(d.chosen, null);
  assert.match(d.reasons.join(' '), /no candidate agrees with the named street/);
  assert.match(d.candidates[0].reasons.join(' '), /m from test road, over the 50 m limit/);
});

test('a postcode-centroid style candidate 120 m from the street is refused even when nothing else was found', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, candidates: [{ lat: 51.6511, lon: 0.0515, source: 'postcode_centroid' }] });
  assert.equal(d.status, 'review');
  assert.ok(d.candidates[0].streetDistanceM > 100);
});

test('when several candidates are returned only the one agreeing with the street can be accepted', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, candidates: [
    { lat: 51.6511, lon: 0.0515, source: 'postcode_centroid' },
    { lat: 51.65008, lon: 0.05105, source: 'nominatim' },
  ] });
  assert.equal(d.status, 'accept');
  assert.equal(d.chosen.source, 'nominatim');
  assert.equal(d.candidates.length, 2);
});

test('agreeing candidates that are far apart are sent to review as ambiguous', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, candidates: [
    { lat: 51.65, lon: 0.0502, source: 'a' }, { lat: 51.65, lon: 0.0528, source: 'b' },
  ] });
  assert.equal(d.status, 'review');
  assert.match(d.reasons.join(' '), /disagree by \d+ m/);
});

test('a candidate on the street but far from any building is refused when footprints are known', () => {
  const d = geo.decideGeocodeCandidate({ address, roadIndex, footprints, candidates: [{ lat: 51.65, lon: 0.0525, source: 'nominatim' }] });
  assert.equal(d.status, 'review');
  assert.match(d.candidates[0].reasons.join(' '), /building footprint/);
});

test('an address whose street is unknown, or no candidates at all, goes to review', () => {
  assert.equal(geo.decideGeocodeCandidate({ address: '1 Nowhere Lane, Epping', roadIndex, candidates: [{ lat: 51.65, lon: 0.05, source: 'x' }] }).status, 'review');
  const none = geo.decideGeocodeCandidate({ address, roadIndex, candidates: [] });
  assert.equal(none.status, 'review');
  assert.match(none.reasons.join(' '), /no candidates/);
});

test('the review list records the place, its unchanged coordinates, candidates, distances and reasons', () => {
  const place = { name: 'Blue Plaque: Test', address, coordinates: { latitude: 51.6, longitude: 0.0 } };
  const d = geo.decideGeocodeCandidate({ address, roadIndex, candidates: [{ lat: 51.66, lon: 0.0615, source: 'nominatim' }] });
  const file = path.join(makeTempDir('geocode-review-'), 'review.json');
  geo.writeReviewList([geo.reviewRecord(place, d)], file);
  const written = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(written.count, 1);
  assert.equal(written.entries[0].name, place.name);
  assert.deepEqual(written.entries[0].currentCoordinates, { lat: 51.6, lon: 0.0 });
  assert.equal(written.entries[0].candidates[0].source, 'nominatim');
  assert.ok(written.entries[0].reasons.length > 0);
  assert.deepEqual(place.coordinates, { latitude: 51.6, longitude: 0.0 });
});
