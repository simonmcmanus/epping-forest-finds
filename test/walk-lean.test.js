// A walk's map leaning back with the phone: the whole route is fitted into the map as the lean draws it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = { window: {}, state: {}, clamp: (v, a, b) => Math.min(b, Math.max(a, v)), TILT_BEHIND_MAX_SCALE: 2.5, TILT_BEHIND_KNEE_RATIO: 0.6 };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/tilt.js"), "utf8"), context);

const rect = { x: 20, y: 40, width: 350, height: 420 };
const routes = {
  "a long route north to south": [[0, 0], [30, 500], [-20, 1000]],
  "a wide route east to west": [[0, 0], [600, 40], [1200, -30]],
  "a loop": [[0, 0], [300, 0], [300, 300], [0, 300]],
};

for (const [name, route] of Object.entries(routes)) {
  for (const tilt of [20, 45, 70]) {
    test(`${name} is all in view, and fills the map, leaned ${tilt} degrees`, () => {
      const points = route.map(([x, y]) => ({ x, y }));
      const lean = { sin: Math.sin((tilt * Math.PI) / 180), cos: Math.cos((tilt * Math.PI) / 180), perspectivePx: 700, dpr: 2, pivot: { x: 195, y: 250 } };
      const view = context.tiltFitFlatPoints(points, rect, lean);
      const drawn = points.map((point) => {
        const dx = (point.x * view.scale + view.tx - lean.pivot.x) / lean.dpr;
        const dy = (point.y * view.scale + view.ty - lean.pivot.y) / lean.dpr;
        const s = context.tiltDepthScale(dy, lean.sin, lean.perspectivePx);
        return { x: lean.pivot.x + dx * s * lean.dpr, y: lean.pivot.y + dy * lean.cos * s * lean.dpr };
      });
      const xs = drawn.map((p) => p.x);
      const ys = drawn.map((p) => p.y);
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      assert.ok(left >= rect.x - 1 && right <= rect.x + rect.width + 1, `across: ${left}..${right}`);
      assert.ok(top >= rect.y - 1 && bottom <= rect.y + rect.height + 1, `down: ${top}..${bottom}`);
      assert.ok(Math.max((right - left) / rect.width, (bottom - top) / rect.height) > 0.98, "fills one way");
    });
  }
}
