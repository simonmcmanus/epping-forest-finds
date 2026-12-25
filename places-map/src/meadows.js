/* Where the herds stand: on the open ground of their own pasture (field.js), as near as can be to where their collars are,
   and as large as there is room for from far off. The trees that would stand in front of them go. */
import * as T from 'three';
import KNOWN from 'places-map:fields';
import { FULL, fieldOf, view } from './field.js';
import { box, clamp } from './util.js';

/* how large the cows of a herd may be, against all of their size: the largest there is room for */
const SIZES = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
/* the most cows a herd has from far off, and the fewest if it has as many */
const FEW = 5;
const LEAST = 3;
/* where there is room for it they stand this much further apart */
const LOOSE = 1.3;
/* how far from its own place a cow wanders, in map units */
export const ROAM = 1.2;
/* Two cows of all their size stand this far apart in the view: across, and down. Seen from far off each is then a cow by itself, and those
   that come between from nearer may stand closer to them (`NEARER`) */
const ACROSS = 3.1;
const DOWN = 1.75;
const NEARER = 0.8;
export const close = (a, b, size) => Math.hypot((a[0] - b[0]) / ACROSS, (a[1] - b[1]) / DOWN) < size;
/* more of them come as they are drawn smaller: at these shares of their size from far off */
export const MORE = [0.8, 0.65, 0.5, 0.36];
/* the grid the ground and the trees are told by, in map units: how large the trees are from far off and from near */
const TEXEL = 0.2;
const TREES = [3.1, 0.4];

const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function meadows(W) {
  const known = KNOWN.map((f) => ({ ...f, room: bytes(f.room) }));
  const fields = new Map();
  /* the field of a pasture, worked out once */
  function fieldFor(ring) {
    const b = box(ring);
    const key = b.map((v) => v.toFixed(1)).join();
    if (!fields.has(key)) fields.set(key, known.find((f) => f.box.every((v, i) => Math.abs(v - b[i]) < 0.1)) || fieldOf(ring, W, (t) => t.sketch));
    return fields.get(key);
  }

  const far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  /* puts cows on these places, each as near as can be to where it should be and clear of the others. How many it could */
  function put(cows, places, targets, size, share) {
    let i = 0;
    for (; i < targets.length; i++) {
      let near = null;
      let d = 1e9;
      for (const q of places) {
        /* as the view has it, or a herd would stand in a column: there is more room up it than across */
        const e = Math.hypot((q.v[0] - view(...targets[i])[0]) / ACROSS, (q.v[1] - view(...targets[i])[1]) / DOWN);
        if (e < d && !cows.some((o) => close(o.v, q.v, size * Math.min(share, o.share) * (share < 1 ? NEARER : 1)))) [near, d] = [q, e];
      }
      if (!near) break;
      cows.push({ ...near, share });
    }
    return i;
  }
  /* The first cows of a herd of this size, round the place nearest to `c` that has room for them: `at` is what they stand round, and
     all that each can come to is in sight of it in a straight line, so that drawing them in towards it leaves them on open ground */
  function stood(f, size, c, targets) {
    const room = 1 + size * (FULL - 1);
    const free = (x, y) => {
      const [i, j] = [Math.floor((x - f.x) / f.cell), Math.floor((y - f.y) / f.cell)];
      return i >= 0 && j >= 0 && i < f.w && j < f.h && f.room[j * f.w + i] >= room;
    };
    const cells = [];
    for (let k = 0; k < f.room.length; k++) {
      if (f.room[k] < room) continue;
      const at = [f.x + ((k % f.w) + 0.5) * f.cell, f.y + (Math.floor(k / f.w) + 0.5) * f.cell];
      cells.push({ at, v: view(...at), d: far(at, c) });
    }
    cells.sort((p, q) => p.d - q.d);
    const straight = (p, q) => {
      const n = Math.ceil(far(p, q) / 0.06);
      for (let i = 1; i < n; i++) if (!free(p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n)) return false;
      return true;
    };
    const least = Math.min(targets.length, LEAST);
    let best = null;
    const tried = [];
    for (const { at, d } of cells) {
      if (tried.length > 7 || (best && best.few >= least)) break;
      if (tried.some((q) => far(q, at) < 0.6)) continue;
      tried.push(at);
      const reach = cells.filter((q) => far(q.at, at) < 2.6 && straight(at, q.at));
      for (const loose of [LOOSE, 1]) {
        const cows = [];
        const few = put(cows, reach, targets.slice(0, FEW), size * loose, 1);
        /* large, but not so large that a herd is only a few in a row, and as near to their collars as that allows */
        const score = Math.pow(size, 0.8) * (0.3 + 0.7 * Math.min(1, few / least)) * (1 + 0.15 * Math.max(0, few - least)) * (loose > 1 && few >= least ? 1.15 : 1) - d * 0.1;
        if (few && (!best || score > best.score)) best = { at, cows, reach, few, score, size };
      }
    }
    return best;
  }

  /* finds the herd its place, or null when its pasture is too far off the land */
  function clearing(h) {
    const f = fieldFor(h.ring);
    if (!f) return null;
    const c = f.at || h.c;
    /* with no collars, or on a field that only stands for theirs, they stand anyhow round the middle of it */
    const targets = h.cows.length && !f.at ? h.cows : Array.from({ length: h.n }, (_, i) => [c[0] + Math.cos((i + 1) * 2.4) * Math.sqrt(i + 1) * 0.9, c[1] + Math.sin((i + 1) * 2.4) * Math.sqrt(i + 1) * 0.6]);
    let best = null;
    for (const size of SIZES) {
      if (best && best.size > size && best.score > size * 1.6) break;
      const s = stood(f, size, c, targets);
      if (s && (!best || s.score > best.score)) best = s;
    }
    if (!best) return null;
    const { at, cows, reach: places, few, size } = best;
    for (const share of MORE) put(cows, places, targets.slice(cows.length), size, share);
    const reach = places.map((q) => q.at);
    const cell = (x, y) => Math.floor((y - f.y) / f.cell) * f.w + Math.floor((x - f.x) / f.cell);
    const open = new Set(reach.map((q) => cell(...q)));
    return Object.assign(h, {
      town: W.towns.find((t) => t.slug === f.town),
      field: f,
      q: at,
      size,
      few,
      spots: cows,
      reach,
      ok: (x, y) => x > f.x && x < f.x + f.w * f.cell && open.has(cell(x, y)),
      /* where they can be, as it lies in the view */
      sight: reach.filter((_, i) => i % 3 === 0).map((q) => view(...q)),
    });
  }

  /* would a tree of this height at a place stand in front of one of these herds? */
  const hides = (m, X, Y, high) => m.sight.some(([a, b]) => Math.abs(a - X) < high * 0.38 + 0.2 && b < Y + 0.35 && b > Y - high * 0.95);
  const stands = (list, x, y, high) => {
    const [X, Y] = view(x, y);
    return !list.some((m) => Math.abs(x - m.q[0]) < 7 && Math.abs(y - m.q[1]) < 7 && hides(m, X, Y, high));
  };

  /* What the ground and the trees of a town are told of its herds: red is their pasture, green where no tree stands from far
     off, when each is as large as a wood, and blue where none does from near */
  function chart(list) {
    const b = [1e9, 1e9, -1e9, -1e9];
    for (const { field: f } of list) [b[0], b[1], b[2], b[3]] = [Math.min(b[0], f.x - 3), Math.min(b[1], f.y - 2), Math.max(b[2], f.x + f.w * f.cell + 3), Math.max(b[3], f.y + f.h * f.cell + 4)];
    const [w, h] = [Math.ceil((b[2] - b[0]) / TEXEL), Math.ceil((b[3] - b[1]) / TEXEL)];
    const data = new Uint8Array(w * h * 4);
    for (const m of list) {
      const f = m.field;
      for (let j = 1; j < h - 1; j++)
        for (let i = 1; i < w - 1; i++) {
          const [x, y, k] = [b[0] + (i + 0.5) * TEXEL, b[1] + (j + 0.5) * TEXEL, (j * w + i) * 4];
          if (x < f.x - 3 || y < f.y - 2 || x > f.x + f.w * f.cell + 3 || y > f.y + f.h * f.cell + 4) continue;
          const [u, v] = [clamp(Math.floor((x - f.x) / f.cell), -1, f.w), clamp(Math.floor((y - f.y) / f.cell), -1, f.h)];
          if (u >= 0 && v >= 0 && u < f.w && v < f.h && f.room[v * f.w + u]) data[k] = 255;
          const [X, Y] = view(x, y);
          TREES.forEach((high, n) => hides(m, X, Y, high) && (data[k + 1 + n] = 255));
        }
    }
    const map = new T.DataTexture(data, w, h);
    Object.assign(map, { minFilter: T.LinearFilter, magFilter: T.LinearFilter, needsUpdate: true });
    return { map, box: [b[0], b[1], 1 / (w * TEXEL), 1 / (h * TEXEL)] };
  }
  return { clearing, stands, chart };
}
