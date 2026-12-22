"use strict";
/**
 * Counts what is on the map inside a rectangle, from the baked grid in assets/home/place-grid.json
 * (scripts/build-home-place-grid.js writes it). Works in Node (require) and in the browser
 * (classic <script defer src="assets/home/place-grid-count.js">, which sets window.PlaceGridCount).
 *
 * A grid cell wholly inside the bounds counts in full. A cell the bounds only partly cover counts
 * its places times the fraction of the cell's area that is covered, so a count is exact for any
 * bounds that follow cell edges and otherwise approximate to within one cell (about 111 m).
 * Bounds that take in the whole grid also add the places that have no coordinates (grid.unplaced),
 * so the forest-wide figure equals the homepage inventory exactly.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PlaceGridCount = api;
})(typeof self !== "undefined" ? self : this, function () {
  // cells[key] is a flat [cellIndexDelta, count, cellIndexDelta, count, ...]: each index is the
  // distance from the previous cell's index (the first from 0), so runs of nearby cells stay short.
  function countInBounds(grid, bounds) {
    const byKey = {};
    const sums = grid.keys.map(() => 0);
    const south = Math.max(bounds.south, grid.bounds.south);
    const north = Math.min(bounds.north, grid.bounds.north + grid.cellLat);
    const west = Math.max(bounds.west, grid.bounds.west);
    const east = Math.min(bounds.east, grid.bounds.west + grid.cols * grid.cellLon);
    if (south < north && west < east) {
      grid.keys.forEach((key, k) => {
        const list = grid.cells[key] || [];
        let index = 0;
        for (let i = 0; i < list.length; i += 2) {
          index += list[i];
          const row = Math.floor(index / grid.cols);
          const col = index - row * grid.cols;
          const cellSouth = grid.bounds.south + row * grid.cellLat;
          const cellWest = grid.bounds.west + col * grid.cellLon;
          const rowOverlap = Math.min(north, cellSouth + grid.cellLat) - Math.max(south, cellSouth);
          if (rowOverlap <= 0) continue;
          const colOverlap = Math.min(east, cellWest + grid.cellLon) - Math.max(west, cellWest);
          if (colOverlap <= 0) continue;
          sums[k] += list[i + 1] * Math.min(1, rowOverlap / grid.cellLat) * Math.min(1, colOverlap / grid.cellLon);
        }
      });
    }
    const coversAll = bounds.south <= grid.bounds.south && bounds.west <= grid.bounds.west
      && bounds.north >= grid.bounds.north && bounds.east >= grid.bounds.east;
    let total = 0;
    const byGroup = {};
    grid.keys.forEach((key, k) => {
      const count = Math.round(sums[k]) + (coversAll ? (grid.unplaced[key] || 0) : 0);
      byKey[key] = count;
      total += count;
      byGroup[grid.groups[key]] = (byGroup[grid.groups[key]] || 0) + count;
    });
    return { total, byKey, byGroup };
  }

  return { countInBounds };
});
