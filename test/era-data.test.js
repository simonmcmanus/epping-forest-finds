// A data invariant across files: every place's era is one of three shapes, and a place on both sources agrees with itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', file), 'utf8'));
const folklore = read('epping_forest_folklore_locations.json').locations;
const historic = read('local-landmarks-historic.geojson').features.map((f) => f.properties);
const THIS_YEAR = new Date().getFullYear();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function eraProblems(era) {
  if (!era || typeof era !== 'object') return ['no era block'];
  const bad = [];
  if (!DATE.test(era.verifiedOn || '') || Number.isNaN(Date.parse(era.verifiedOn))) bad.push('verifiedOn must be YYYY-MM-DD');
  const sourced = () => {
    if (typeof era.basis !== 'string' || !era.basis.trim()) bad.push('basis missing');
    if (!/^https:\/\/\S+$/.test(era.source || '')) bad.push('source must be an https URL');
    else {
      let host = '';
      try { host = new URL(era.source).hostname; } catch { bad.push('source is not a valid URL'); }
      if (host && !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(host)) bad.push('source host is not a plausible host');
      if (/(^|\.)wikipedia\./i.test(host) && !/\.wikipedia\.org$/i.test(host)) bad.push('Wikipedia hosts end .wikipedia.org');
    }
  };
  if (era.ancient === true) {
    sourced();
    if (era.year != null) bad.push('ancient has no year');
  } else if (era.year === null) {
    if (typeof era.reason !== 'string' || !era.reason.trim()) bad.push('reason missing');
  } else if (Number.isInteger(era.year) && era.year >= 1 && era.year <= THIS_YEAR) {
    sourced();
  } else bad.push(`year ${era.year} is not 1..${THIS_YEAR}`);
  return bad;
}

const eras = [
  ...folklore.filter((l) => l.plaque).map((l) => [`plaque ${l.name}`, l.plaque.era]),
  ...folklore.filter((l) => !l.plaque && l.era).map((l) => [`history ${l.name}`, l.era]),
  ...historic.map((p) => [`historic ${p.id}`, p.era]),
];

test('every plaque and OSM historic feature carries a well-formed era (sourced year, ancient, or no reliable year with a reason)', () => {
  assert.ok(eras.length > 100);
  const failures = eras.map(([name, era]) => [name, eraProblems(era)]).filter(([, bad]) => bad.length);
  assert.deepEqual(failures, []);
});

test('the era check rejects an impossible year and a missing source', () => {
  assert.notDeepEqual(eraProblems({ year: 3000, basis: 'b', source: 'https://x.org', verifiedOn: '2026-01-01' }), []);
  assert.notDeepEqual(eraProblems({ year: 1900, basis: 'b', verifiedOn: '2026-01-01' }), []);
  assert.notDeepEqual(eraProblems({ year: 1900, basis: 'b', source: 'http://x.org', verifiedOn: '2026-01-01' }), []);
  assert.notDeepEqual(eraProblems({ year: null, verifiedOn: '2026-01-01' }), []);
  assert.deepEqual(eraProblems({ year: null, reason: 'r', verifiedOn: '2026-01-01' }), []);
});

test('the era check rejects a Wikipedia source on the wrong host or a malformed host', () => {
  const base = { year: 1900, basis: 'b', verifiedOn: '2026-01-01' };
  assert.notDeepEqual(eraProblems({ ...base, source: 'https://en.wikipedia.com/wiki/X' }), []);
  assert.notDeepEqual(eraProblems({ ...base, source: 'https://localhost/x' }), []);
  assert.deepEqual(eraProblems({ ...base, source: 'https://en.wikipedia.org/wiki/X' }), []);
});

test('the data keeps its sourced years (a mass-null regression fails)', () => {
  const plaqueYears = folklore.filter((l) => l.plaque && l.plaque.era && l.plaque.era.year).length;
  const osmYears = historic.filter((p) => p.era && p.era.year).length;
  assert.ok(plaqueYears >= 10, `plaque years: ${plaqueYears}`);
  assert.ok(osmYears >= 10, `OSM years: ${osmYears}`);
});

test('a place on both the curated and OSM sources has the same era on each', () => {
  const byId = new Map(historic.map((p) => [p.id, p]));
  let pairs = 0;
  for (const loc of folklore) {
    const osm = byId.get(loc.osm_id);
    if (!osm) continue;
    pairs += 1;
    assert.deepEqual((loc.plaque && loc.plaque.era) || loc.era, osm.era, loc.name);
  }
  for (const osm of historic) {
    for (const alias of osm.aliasIds || []) {
      const loc = folklore.find((l) => l.id === alias);
      if (!loc) continue;
      pairs += 1;
      assert.deepEqual((loc.plaque && loc.plaque.era) || loc.era, osm.era, loc.name);
    }
  }
  assert.ok(pairs > 0, "the linked pairs are being compared");
});

test('a linked place keeps its era when its OSM and curated records merge, in either order', () => {
  const ctx = vm.createContext({ projectLonLat: (x, y) => ({ x, y }) });
  for (const file of ['categories', 'normalize']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file + '.js'), 'utf8'), ctx);
  const era = { year: 1933, basis: 'b', source: 'https://example.org', verifiedOn: '2026-01-01' };
  const [curated] = ctx.normalizeFolkloreLocations({ locations: [{ id: 'folklore-1', osm_id: 'node/1', name: 'Blue Plaque: A Writer', category: ['blue plaque'], coordinates: { latitude: 51.6, longitude: 0.05 }, plaque: { era } }] });
  assert.deepEqual(curated.era, era);
  const osm = { id: 'node/1', name: 'A Writer', category: 'memorial', latitude: 51.6, longitude: 0.05, point: { x: 1, y: 2 }, categoryTags: [], era };
  for (const records of [[curated, osm], [osm, curated]]) assert.deepEqual(ctx.reconcileLinkedLandmarks(records)[0].era, era);
});

test('All Saints church and the Churchill statue still read as what the map calls them once their history is linked', () => {
  const ctx = vm.createContext({ projectLonLat: (x, y) => ({ x, y }) });
  for (const file of ['categories', 'normalize']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file + '.js'), 'utf8'), ctx);
  const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', name), 'utf8'));
  const boot = read('boot-places.json').places;
  const folklore = ctx.normalizeFolkloreLocations(read('epping_forest_folklore_locations.json'));
  for (const [id, category, categoryLabel] of [['way/240484337', 'place_of_worship', 'Place Of Worship'], ['node/3590858249', 'memorial', 'Memorial']]) {
    const curated = folklore.find((place) => place.linkedOsmId === id);
    const osm = { id, name: curated.name, category, categoryLabel, categoryTags: [category], latitude: 51.6, longitude: 0.02 };
    const [merged] = ctx.reconcileLinkedLandmarks([osm, curated]);
    assert.deepEqual([merged.category, merged.categoryLabel], [category, categoryLabel], id);
    assert.equal(merged.folkloreSummary, curated.folkloreSummary, id);
    const booted = boot.find((place) => place.id === id);
    assert.deepEqual([booted.category, booted.categoryLabel], [category, categoryLabel], `${id} in the boot places`);
  }
});
