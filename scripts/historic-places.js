// The Node importer's copy of scripts/historic_places.py (see there); keep them in step.
const fs = require('node:fs');
const path = require('node:path');
const { townForPoint } = require('../js/towns.js');

const HISTORIC_CATEGORIES = new Set([
  'historic', 'memorial', 'monument', 'archaeological_site', 'ruins', 'castle',
  'boundary_stone', 'roman_road', 'plaque', 'milestone', 'tomb',
]);
const SIGHT_CATEGORIES = new Set(['attraction', 'museum', 'viewpoint']);

// { category, label } for the tags the plain tag order gets wrong, or null to leave the place out.
function landmarkCategory(category, tags) {
  const historic = tags.historic;
  if (tags.amenity === 'fountain' || category === 'fountain') {
    if (tags.fountain === 'splash_pad') return null;
    if (HISTORIC_CATEGORIES.has(historic)) return { category: historic };
    if (tags.drinking_water === 'yes' && !historic) return { category: 'drinking_water' };
    return { category: 'historic', label: 'Fountain' };
  }
  if (category === 'artwork' && HISTORIC_CATEGORIES.has(historic)) return { category: historic };
  return { category };
}

function isHistoric({ category, historic, heritage }) {
  return HISTORIC_CATEGORIES.has(category)
    || (SIGHT_CATEGORIES.has(category) && HISTORIC_CATEGORIES.has(historic))
    || Boolean(heritage && category === historic);
}

function loadTowns(dataDir) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'towns.json'), 'utf8')).towns;
}

module.exports = { landmarkCategory, isHistoric, loadTowns, inATown: (towns, lon, lat) => Boolean(townForPoint(towns, lon, lat)) };
