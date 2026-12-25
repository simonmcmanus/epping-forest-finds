const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = vm.createContext({ projectLonLat: (x, y) => ({ x, y }) });
for (const file of ['categories', 'normalize']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file + '.js'), 'utf8'), ctx);

test('OSM plaque subtypes decide the pin and Plaques filter ahead of memorial', () => {
  for (const [tags, expected] of [
    [{ memorial: 'blue_plaque' }, 'blue-plaques'],
    [{ memorial: 'plaque', colour: 'blue' }, 'blue-plaques'],
    [{ 'memorial:type': 'plaque' }, 'plaques'],
    [{ memorial: 'plaque', colour: 'bronze' }, 'plaques'],
    [{ memorial: 'statue', colour: 'blue' }, 'landmark-memorial'],
  ]) {
    const place = { category: 'memorial', historic: 'memorial', ...tags };
    place.categoryTags = ctx.buildOsmCategoryTags(place);
    assert.equal(ctx.placeIconSlug(place), expected);
    assert.equal(ctx.matchesPlaceFilter(place, 'plaques'), expected !== 'landmark-memorial');
  }
});

test('explicitly linked plaques combine OSM location with curated history in either arrival order', () => {
  const folklore = ctx.normalizeFolkloreLocations({ locations: [{
    id: 'folklore-42', osm_id: 'node/42', name: 'Blue Plaque: A Writer', category: ['blue plaque'],
    coordinates: { latitude: 51.649, longitude: 0.0495 }, story: 'A writer lived here.',
  }] });
  folklore[0].findSlug = 'blue-plaque-a-writer';
  const osm = { findSlug: null, id: 'node/42', name: 'A Writer', category: 'memorial', latitude: 51.6487, longitude: 0.0522, point: { x: 1, y: 2 }, categoryTags: ['memorial'] };
  for (const records of [[...folklore, osm], [osm, ...folklore]]) {
    const merged = ctx.reconcileLinkedLandmarks(records);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, 'node/42');
    assert.equal(merged[0].findSlug, 'blue-plaque-a-writer');
    assert.equal(merged[0].latitude, 51.6487);
    assert.equal(merged[0].longitude, 0.0522);
    assert.equal(merged[0].folkloreSummary, 'A writer lived here.');
    assert.equal(merged[0].categoryLabel, 'Blue plaque');
    assert.equal(ctx.placeIconSlug(merged[0]), 'blue-plaques');
    assert.ok(merged[0].aliasIds.includes('folklore-42'));
    assert.equal(ctx.reconcileLinkedLandmarks([...merged, { id: 'node/99', name: 'A Writer' }]).length, 2);
  }
});

test('a plaque linked to an unnamed OSM point keeps its curated name', () => {
  const curated = ctx.normalizeFolkloreLocations({ locations: [{
    id: 'folklore-9', osm_id: 'node/9', name: 'Blue Plaque: A Director', category: ['blue plaque'],
    coordinates: { latitude: 51.56, longitude: 0.0074 },
  }] });
  const [merged] = ctx.reconcileLinkedLandmarks([...curated, { id: 'node/9', name: null, category: 'plaque', latitude: 51.56, longitude: 0.0074 }]);
  assert.equal(merged.name, 'Blue Plaque: A Director');
});

test('plaque confidence provenance is not copied into the client landmark model', () => {
  const curated = ctx.normalizeFolkloreLocations({ locations: [{
    id: 'folklore-confidence', osm_id: 'node/confidence', name: 'Blue Plaque: A Writer',
    category: ['blue plaque'], confidence: 'high for plaque/address, house-level for coordinate',
    coordinates: { latitude: 51.649, longitude: 0.0495 },
  }] });
  assert.equal(Object.prototype.hasOwnProperty.call(curated[0], 'confidence'), false);
  const merged = ctx.reconcileLinkedLandmarks([{ ...curated[0] }, {
    id: 'node/confidence', category: 'memorial', memorial: 'blue_plaque',
    confidence: 'high for plaque/address, house-level for coordinate', latitude: 51.649,
    longitude: 0.0495, point: { x: 1, y: 2 },
  }]);
  assert.equal(Object.prototype.hasOwnProperty.call(merged[0], 'confidence'), false);
});

const { auditPlaques, loadData } = require('../scripts/audit-plaques');
test('the plaque audit flags an unlinked classification conflict without merging it', () => {
  const result = auditPlaques({
    features: [{ properties: { id: 'node/1', name: 'A Writer', category: 'memorial' }, geometry: { coordinates: [0.05, 51.65] } }],
    locations: [{ name: 'Blue Plaque: A Writer', category: ['blue plaque'], coordinates: { longitude: 0.05, latitude: 51.65, accuracy: 'street/area approximate' } }],
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].osmId, 'node/1');
  assert.equal(result.summary.uncertainCoordinates, 1);
  assert.equal(result.summary.linkedPlaques, 0);
});
test('the plaque audit rejects an overwritten correction and a broken source link', () => {
  const result = auditPlaques({
    features: [{ properties: { id: 'node/1', category: 'memorial', categoryLabel: 'Memorial' }, geometry: { coordinates: [0.05, 51.65] } }],
    locations: [{ id: 'folklore-1', osm_id: 'node/99', name: 'Blue Plaque: A Writer', category: ['blue plaque'] }],
    corrections: { 'node/1': { properties: { memorial: 'blue_plaque' }, source: 'https://example.org', verifiedOn: '2026-10-31' } },
  });
  assert.ok(result.errors.some(e => e.includes('saved correction not applied')));
  assert.ok(result.errors.some(e => e.includes('linked OSM record missing')));
});
test('shipped plaque corrections and explicit source links agree', () => {
  assert.deepEqual(auditPlaques(loadData()).errors, []);
});

test('a linked plaque remains usable when either source is unavailable', () => {
  const curated = ctx.normalizeFolkloreLocations({ locations: [{ id: 'folklore-7', osm_id: 'node/7', name: 'Blue Plaque: A Writer', category: ['blue plaque'], coordinates: { latitude: 51.65, longitude: 0.05 } }] });
  const fallback = ctx.reconcileLinkedLandmarks(curated);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].id, 'node/7');
  assert.equal(fallback[0].latitude, 51.65);
  assert.ok(fallback[0].aliasIds.includes('folklore-7'));
  const osm = { id: 'node/7', category: 'memorial', memorial: 'blue_plaque', latitude: 51.65, longitude: 0.05 };
  const osmOnly = ctx.reconcileLinkedLandmarks([osm]);
  assert.equal(osmOnly.length, 1);
  assert.equal(ctx.placeIconSlug(osmOnly[0]), 'blue-plaques');
  assert.equal(ctx.reconcileLinkedLandmarks([{ id: 'node/1', name: 'A Writer' }, { id: 'folklore-1', name: 'A Writer' }]).length, 2);
});

test('the audit accepts an explicitly linked ordinary plaque with matching classification', () => {
  const result = auditPlaques({
    features: [{ properties: { id: 'node/3', aliasIds: ['folklore-3'], category: 'plaque', memorial: 'plaque' }, geometry: { coordinates: [0.05, 51.65] } }],
    locations: [{ id: 'folklore-3', osm_id: 'node/3', name: 'Plaque: A Writer', category: ['plaque'], coordinates: { latitude: 51.65, longitude: 0.05 } }],
  });
  assert.deepEqual(result.errors, []);
});

test('reviewed OSM data retains curated aliases when the curated download is unavailable', () => {
  const data = loadData();
  for (const curated of data.locations.filter(p => p.osm_id)) {
    const feature = data.features.find(f => f.properties.id === curated.osm_id);
    const available = ctx.reconcileLinkedLandmarks([feature.properties]);
    assert.ok(available[0].aliasIds?.includes(curated.id), curated.name);
  }
});

function insideRing({ latitude, longitude }, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > latitude) !== (yj > latitude) && longitude < (xj - xi) * (latitude - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function yorkHillFootprint() {
  // Independent of the plaques under test: the owner-confirmed house centre.
  const houseCentre = { latitude: 51.651385, longitude: 0.057725 };
  const buildings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'local-environment-buildings.geojson'), 'utf8'));
  const hits = buildings.features.filter(f => f.geometry.type === 'Polygon' && insideRing(houseCentre, f.geometry.coordinates[0]));
  assert.equal(hits.length, 1, 'exactly one building contains the owner-confirmed house centre');
  return hits[0].geometry.coordinates[0];
}

test('the 19 York Hill plaques sit at the house, apart from each other, with each linked to a curated entry', () => {
  const data = loadData();
  const metres = (a, b) => Math.hypot((a.longitude - b.longitude) * 69300, (a.latitude - b.latitude) * 111200);
  const pub = { latitude: 51.6512355, longitude: 0.0578517 };
  const points = ['Arthur Bacot', 'Diana Kennedy', 'Edward Manley Cummings', 'Christopher Cutchey'].map(name => {
    const feature = data.features.find(f => f.properties.name === name);
    const curated = data.locations.find(l => l.name === 'Blue Plaque: ' + name);
    assert.ok(curated, name + ' has a curated entry');
    assert.equal(feature.properties.categoryLabel, 'Blue plaque');
    assert.ok(feature.properties.aliasIds.includes(curated.id), name);
    const [longitude, latitude] = feature.geometry.coordinates;
    assert.equal(curated.coordinates.latitude, latitude, name + ' curated and mapped points agree');
    assert.equal(curated.coordinates.longitude, longitude, name + ' curated and mapped points agree');
    assert.ok(metres({ latitude, longitude }, pub) < 25, name + ' is next to the pub, not on Forest Way');
    return { latitude, longitude };
  });
  assert.equal(points.length, 4);
  const footprint = yorkHillFootprint();
  for (const p of points) assert.ok(insideRing(p, footprint), 'every plaque lies inside the 19 York Hill building');
  assert.equal(insideRing({ latitude: 51.6513584, longitude: 0.0576176 }, footprint), false, 'the earlier Cutchey point was outside the building');
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) assert.ok(metres(points[i], points[j]) >= 3, 'pins do not overlap');
});
