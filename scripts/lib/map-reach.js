'use strict';
// The map's reach for build scripts: the forest outline's bounds grown by the same margin the app uses
// (MAP_REACH_MARGIN_METRES in js/app.js; test/forest-finds.test.js checks the two agree on the shipped places).
// A place beyond it is not on the map, so it gets no landing page and no sitemap entry either.

const fs = require('node:fs');
const path = require('node:path');

const MAP_REACH_MARGIN_METRES = 5000;

function mercatorY(latitude) {
  const clamped = Math.min(85, Math.max(-85, latitude));
  return -Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI / 180) / 2)) * 180 / Math.PI;
}

function walk(value, visit) {
  if (!Array.isArray(value)) return;
  if (typeof value[0] === 'number' && typeof value[1] === 'number') { visit(value); return; }
  for (const item of value) walk(item, visit);
}

// Returns (longitude, latitude) => boolean. Throws when the outline cannot be read: a build that quietly judged
// nothing would publish pages for places that are off the map.
function loadMapReach(root = path.join(__dirname, '..', '..')) {
  const file = path.join(root, 'data', 'epping-forest-land.geojson');
  let outline;
  try {
    outline = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`map reach needs the forest outline at ${file}: ${error.message}`);
  }
  const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const feature of outline.features || []) {
    walk(feature.geometry && feature.geometry.coordinates, ([lon, lat]) => {
      const y = mercatorY(lat);
      box.minX = Math.min(box.minX, lon); box.maxX = Math.max(box.maxX, lon);
      box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
    });
  }
  if (!Number.isFinite(box.minX)) throw new Error(`map reach: ${file} has no coordinates`);
  const middleY = (box.minY + box.maxY) / 2;
  const middleLat = (2 * Math.atan(Math.exp(-middleY * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI;
  const by = MAP_REACH_MARGIN_METRES / (111320 * Math.cos(middleLat * Math.PI / 180));
  return (longitude, latitude) => {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return true;
    const y = mercatorY(latitude);
    return longitude >= box.minX - by && longitude <= box.maxX + by && y >= box.minY - by && y <= box.maxY + by;
  };
}

module.exports = { loadMapReach, MAP_REACH_MARGIN_METRES };
