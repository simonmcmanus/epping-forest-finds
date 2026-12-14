'use strict';
// The map's reach for build scripts: the forest outline grown by the same margin the app uses (MAP_REACH_MARGIN_METRES and
// MAP_REACH_CELL_METRES in js/app.js, buildMapReachShape; test/forest-finds.test.js checks the two agree on the shipped
// places and on a grid of points). A place beyond it is not on the map, so it gets no landing page and no sitemap entry.

const fs = require('node:fs');
const path = require('node:path');

const MAP_REACH_MARGIN_METRES = 3500;
const MAP_REACH_CELL_METRES = 250;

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
  const lines = [];
  const collect = (coordinates) => {
    if (!Array.isArray(coordinates) || typeof coordinates[0] === 'number') return;
    if (Array.isArray(coordinates[0]) && typeof coordinates[0][0] === 'number') {
      const line = [];
      for (const [lon, lat] of coordinates) {
        const y = mercatorY(lat);
        if (!Number.isFinite(lon) || !Number.isFinite(y)) continue;
        line.push({ x: lon, y });
        box.minX = Math.min(box.minX, lon); box.maxX = Math.max(box.maxX, lon);
        box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
      }
      lines.push(line);
      return;
    }
    for (const part of coordinates) collect(part);
  };
  for (const feature of outline.features || []) collect(feature.geometry && feature.geometry.coordinates);
  if (!Number.isFinite(box.minX)) throw new Error(`map reach: ${file} has no coordinates`);
  const middleY = (box.minY + box.maxY) / 2;
  const middleLat = (2 * Math.atan(Math.exp(-middleY * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI;
  const cell = MAP_REACH_CELL_METRES / (111320 * Math.cos(middleLat * Math.PI / 180));
  const radius = Math.round(MAP_REACH_MARGIN_METRES / MAP_REACH_CELL_METRES);
  const originX = box.minX - (radius + 1) * cell;
  const originY = box.minY - (radius + 1) * cell;
  const width = Math.ceil((box.maxX - box.minX) / cell) + 2 * radius + 3;
  const height = Math.ceil((box.maxY - box.minY) / cell) + 2 * radius + 3;
  const marked = new Uint8Array(width * height);
  const mark = (x, y) => { marked[Math.floor((y - originY) / cell) * width + Math.floor((x - originX) / cell)] = 1; };
  for (const line of lines) {
    if (line.length === 1) mark(line[0].x, line[0].y);
    for (let i = 1; i < line.length; i += 1) {
      const from = line[i - 1];
      const to = line[i];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / (cell / 2)));
      for (let step = 0; step <= steps; step += 1) mark(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps);
    }
  }
  const half = [];
  for (let dy = -radius; dy <= radius; dy += 1) half.push(Math.floor(Math.sqrt(radius * radius - dy * dy)));
  const stride = width + 1;
  const diff = new Int32Array(stride * height);
  for (let cy = 0; cy < height; cy += 1) {
    for (let cx = 0; cx < width; cx += 1) {
      if (!marked[cy * width + cx]) continue;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const row = cy + dy;
        if (row < 0 || row >= height) continue;
        diff[row * stride + Math.max(0, cx - half[dy + radius])] += 1;
        diff[row * stride + Math.min(width, cx + half[dy + radius] + 1)] -= 1;
      }
    }
  }
  const mask = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    let open = 0;
    for (let cx = 0; cx < width; cx += 1) {
      open += diff[row * stride + cx];
      if (open > 0) mask[row * width + cx] = 1;
    }
  }
  return (longitude, latitude) => {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return true;
    const column = Math.floor((longitude - originX) / cell);
    const row = Math.floor((mercatorY(latitude) - originY) / cell);
    if (column < 0 || row < 0 || column >= width || row >= height) return false;
    return mask[row * width + column] === 1;
  };
}

module.exports = { loadMapReach, MAP_REACH_MARGIN_METRES, MAP_REACH_CELL_METRES };
