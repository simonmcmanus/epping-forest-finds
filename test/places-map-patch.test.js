// The arithmetic of the ground close to that is painted on as the 3D map is moved (places-map/src/patch.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");

let extension, wrapped, GUARD;
test.before(async () => ({ extension, wrapped, GUARD } = await engine("patch.js")));

// A long run of views of every size that fits, near and far, moving and at rest, each from the window the last left.
function* views() {
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const size = [800, 700];
  let was = [0, 0, 740, 640];
  for (let i = 0; i < 4000; i += 1) {
    const [w, h] = [200 + next(601), 200 + next(501)];
    const [x, y] = [was[0] + next(500) - 250, was[1] + next(500) - 250];
    const want = [x, y, x + w, y + h];
    const how = i % 3 ? { dir: [next(3) - 1, next(3) - 1], lead: i % 3 === 1, slab: 1 + next(300) } : {};
    const found = extension(was, want, size, how);
    yield { was, want, size, how, found };
    if (found) was = found.steps.at(-1)?.window || found.keep;
  }
}
const holds = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
const after = ({ keep, steps }) => steps.at(-1)?.window || keep;
const area = ([a, b, c, d]) => (c - a) * (d - b);
const overlap = (p, q) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));

test("the ground painted on to always holds what was asked for, and no more than the texture", () => {
  let tried = 0;
  for (const { want, size, found } of views()) {
    if (!found) continue;
    tried += 1;
    const window = after(found);
    assert.ok(holds(window, want), `${window} holds ${want}`);
    assert.ok(window[2] - window[0] <= size[0] && window[3] - window[1] <= size[1]);
  }
  assert.ok(tried > 1000);
});

test("asked again for the same view there is nothing left to paint, so a finger held still paints nothing", () => {
  for (const { want, size, how, found } of views()) {
    if (!found) continue;
    assert.deepEqual(extension(after(found), want, size, how)?.steps, [], `${after(found)} for ${want} ${JSON.stringify(how)}`);
  }
});

test("what is painted lies beside what is kept, fills the window with it, in slabs from the view outwards", () => {
  for (const { how, found } of views()) {
    if (!found) continue;
    const { keep, steps } = found;
    steps.forEach(({ rect }, i) => {
      assert.equal(overlap(rect, keep), 0);
      for (const other of steps.slice(i + 1)) assert.equal(overlap(rect, other.rect), 0);
      if (how.slab) assert.ok(Math.min(rect[2] - rect[0], rect[3] - rect[1]) <= how.slab);
    });
    assert.equal(area(keep) + steps.reduce((sum, { rect }) => sum + area(rect), 0), area(after(found)));
    // Each step's window is all painted: what is kept and the steps so far fill it.
    let painted = area(keep);
    for (const { rect, window } of steps) {
      painted += area(rect);
      assert.ok(holds(window, rect) && holds(window, keep));
      assert.equal(painted, area(window), `all of ${window} is painted`);
    }
  }
});

test("a move is painted ahead of, and no strip is given up behind it that the texture has room to keep", () => {
  const found = extension([0, 0, 1000, 500], [100, 0, 1040, 500], [1000, 500], { dir: [1, 0], lead: true });
  assert.deepEqual(after(found), [100, 0, 1100, 500]);
});

test("pixels that come round the end of the texture are put in the pieces they fall apart into", () => {
  const pieces = wrapped([90, 45, 130, 65], [0, 0], [100, 50]);
  assert.equal(pieces.reduce((sum, { size: [w, h] }) => sum + w * h, 0), 40 * 20);
  for (const { to, size } of pieces) assert.ok(to[0] >= 0 && to[0] + size[0] <= 100 && to[1] >= 0 && to[1] + size[1] <= 50);
  assert.ok(GUARD > 0);
});
