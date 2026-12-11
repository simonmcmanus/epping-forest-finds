"use strict";

// Admin map "Trees in the wrong place" view: the pure parts (rows, order, fit, tap hit test) behind it.
const test = require("node:test");
const assert = require("node:assert/strict");
const tools = require("../js/admin-tools.js");

const ROW = { target: "tree:a", tag: "A1", tlat: 51.66, tlon: 0.04, lat: 51.661, lon: 0.04, n: 2, mv: 1, t: 1000, d: 111 };

test("rows without both positions or an id are dropped, counts are whole numbers and a missing distance is worked out", () => {
  const rows = tools.normaliseMovedRows([
    ROW,
    { ...ROW, target: "" },
    { ...ROW, target: "tree:b", lat: null },
    { ...ROW, target: "tree:c", tlon: "x" },
    { ...ROW, target: "tree:d", lat: 120 },
    { ...ROW, target: "tree:e", n: -3, mv: "2.9", d: undefined },
    null,
  ]);
  assert.deepEqual(rows.map((r) => r.target), ["tree:a", "tree:e"]);
  assert.equal(rows[1].n, 0);
  assert.equal(rows[1].mv, 2);
  assert.ok(rows[1].d > 100 && rows[1].d < 125, `distance ${rows[1].d}`);
  assert.deepEqual(tools.normaliseMovedRows("nope"), []);
});

test("normalising caps the list at 2000 rows", () => {
  const many = Array.from({ length: 2100 }, (_, i) => ({ ...ROW, target: `tree:${i}` }));
  assert.equal(tools.normaliseMovedRows(many).length, 2000);
});

test("ordering is furthest first or newest first, never changes the input and is stable on ties", () => {
  const rows = tools.normaliseMovedRows([
    { ...ROW, target: "b", d: 50, t: 3 }, { ...ROW, target: "a", d: 50, t: 1 }, { ...ROW, target: "c", d: 400, t: 2 },
  ]);
  assert.deepEqual(tools.orderMoved(rows, "distance").map((r) => r.target), ["c", "a", "b"]);
  assert.deepEqual(tools.orderMoved(rows, "recent").map((r) => r.target), ["b", "c", "a"]);
  assert.deepEqual(rows.map((r) => r.target), ["b", "a", "c"]);
});

test("the box covers both ends of every row, and is null for none", () => {
  assert.equal(tools.movedWorldBox([]), null);
  const rows = tools.normaliseMovedRows([ROW, { ...ROW, target: "z", tlon: -0.1, lon: 0.2 }]);
  const box = tools.movedWorldBox(rows);
  assert.equal(box.minX, -0.1);
  assert.equal(box.maxX, 0.2);
  assert.ok(box.minY < box.maxY);
});

test("fitting puts the box in the middle of the canvas inside the zoom limits", () => {
  const base = { scale: 1000, tx: 20, ty: 30 };
  const size = { width: 800, height: 600 };
  const box = { minX: 0.0, maxX: 0.1, minY: -51.7, maxY: -51.69 };
  const v = tools.viewportForBox(box, size, base, { min: 0.85, max: 14 });
  assert.ok(v.zoom >= 0.85 && v.zoom <= 14);
  const screen = (wx, wy) => ({ x: (wx * base.scale + base.tx) * v.zoom + 400 * (1 - v.zoom) + v.panX, y: (wy * base.scale + base.ty) * v.zoom + 300 * (1 - v.zoom) + v.panY });
  const mid = screen(0.05, -51.695);
  assert.ok(Math.abs(mid.x - 400) < 0.001 && Math.abs(mid.y - 300) < 0.001);
  const a = screen(box.minX, box.minY); const b = screen(box.maxX, box.maxY);
  for (const p of [a, b]) assert.ok(p.x > 0 && p.x < 800 && p.y > 0 && p.y < 600);
  // one point only: no division by zero, zoom stops at the limit
  const one = tools.viewportForBox({ minX: 0, maxX: 0, minY: -51.7, maxY: -51.7 }, size, base, { min: 0.85, max: 14 });
  assert.equal(one.zoom, 14);
});

test("a tap hits the nearest line or either end within reach, and nothing further away", () => {
  const rows = tools.normaliseMovedRows([
    { ...ROW, target: "near", tlat: 51.66, tlon: 0.0, lat: 51.66, lon: 0.01 },
    { ...ROW, target: "far", tlat: 51.7, tlon: 0.0, lat: 51.7, lon: 0.01 },
  ]);
  const fit = { scale: 10000, tx: 0, ty: 0 };
  const a = { x: rows[0].wax * fit.scale, y: rows[0].way * fit.scale };
  const b = { x: rows[0].wbx * fit.scale, y: rows[0].wby * fit.scale };
  assert.equal(tools.nearestMovedAt(rows, fit, (a.x + b.x) / 2, a.y + 5, 14).target, "near");
  assert.equal(tools.nearestMovedAt(rows, fit, b.x + 8, b.y, 14).target, "near");
  assert.equal(tools.nearestMovedAt(rows, fit, (a.x + b.x) / 2, a.y + 40, 14), null);
  assert.equal(tools.nearestMovedAt([], fit, 0, 0, 14), null);
});
