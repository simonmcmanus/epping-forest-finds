// Use the app's classification rules when generating its offline data.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { osmPlaqueProperties } = vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../js/categories.js'), 'utf8') + '\n;({ osmPlaqueProperties });'
);
function loadCorrections(dataDir) {
  const file = path.join(dataDir, 'landmark-corrections.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).corrections : {};
}
// OSM objects that duplicate another place already on the map, listed by id with the id (or folklore
// id) they were merged into. A refresh from Overpass drops them so a merge is not undone.
function loadMergedDuplicates(dataDir) {
  const file = path.join(dataDir, 'landmark-corrections.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).mergedDuplicates || {} : {};
}
// OSM ids a refresh must not add: merged duplicates, and objects reviewed and left out (not identifiable, private).
function loadLeftOut(dataDir) {
  const file = path.join(dataDir, 'landmark-corrections.json');
  const excluded = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).excluded || {} : {};
  return new Set([...Object.keys(loadMergedDuplicates(dataDir)), ...Object.keys(excluded)]);
}
// OSM ids reviewed and kept however far they are from the forest land or a town.
function loadIncluded(dataDir) {
  const file = path.join(dataDir, 'landmark-corrections.json');
  return new Set(Object.keys(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).included || {} : {}));
}
const splitFeatures = (dataDir) => fs.readdirSync(dataDir).filter((n) => /^local-landmarks-.*\.geojson$/.test(n)).sort()
  .flatMap((name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')).features || []);
// Places added by hand to the split files.
const loadManualFeatures = (dataDir) => splitFeatures(dataDir).filter((feature) => feature.properties?.osmType === 'manual');
// The researched `era` of each place already on the map, by id. OSM has none, so a refresh carries it over.
function loadEras(dataDir) {
  const eras = new Map();
  for (const { properties } of splitFeatures(dataDir)) {
    if (properties?.era) eras.set(properties.id, properties.era);
  }
  return eras;
}
function correctedProperties(properties, tags, corrections) {
  const result = { ...properties };
  for (const key of ['memorial', 'memorial:type', 'colour']) if (tags[key] != null) result[key] = tags[key];
  Object.assign(result, corrections[properties.id]?.properties || {});
  return { ...result, ...osmPlaqueProperties(result) };
}
const MAX_OVERRIDE_METRES = 2000;
// An override must be a finite [lon, lat] in range and within 2 km of the OSM point it replaces;
// anything else (strings, NaN, a swapped pair, a wrong object) keeps the OSM position.
function correctedCoordinates(id, coordinates, corrections) {
  const override = corrections[id]?.coordinates;
  if (!Array.isArray(override) || override.length !== 2 || !override.every(v => typeof v === 'number' && Number.isFinite(v))) return coordinates;
  const [lon, lat] = override;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return coordinates;
  const dx = (lon - coordinates[0]) * 111320 * Math.cos(coordinates[1] * Math.PI / 180);
  const dy = (lat - coordinates[1]) * 110574;
  return Math.hypot(dx, dy) <= MAX_OVERRIDE_METRES ? [lon, lat] : coordinates;
}
module.exports = { loadCorrections, loadMergedDuplicates, loadLeftOut, loadIncluded, loadEras, loadManualFeatures, correctedProperties, correctedCoordinates };
