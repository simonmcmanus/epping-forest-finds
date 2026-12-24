/* Where everything stands: buildings first, then the herds' clearings, the trees, and the houses. */
import GRID from '../data/tree-kinds.json';
import HOMES from '../data/houses.json';
import { PAD, YAW, KINDS } from './constants.js';
import { rnd, lerp, inPoly, distLine, box } from './util.js';
export const cellOf = (k) => {
  const i = KINDS.indexOf(k);
  return [(i % 4) / 4, i < 4 ? 0.5 : 0, 1 / 4, 0.5];
};
export const tree = (k, x, y, h, o = {}) => ({
  x,
  y,
  h: (h * 680) / 664,
  w: (h * 512) / 664,
  cell: cellOf(k),
  flip: rnd(x, y) > 0.5,
  tone: 0.86 + rnd(y, x) * 0.22,
  z0: -h * 0.018,
  ...o,
});

/* ---------- planting ---------- */
export function plan(W) {
  const co = Math.cos(YAW),
    si = Math.sin(YAW);
  const view = (x, y) => [x * co - y * si, x * si + y * co],
    unview = (X, Y) => [X * co + Y * si, -X * si + Y * co];
  const line = [];
  for (const r of W.routes) for (let i = 0; i < r.p.length; i += 2) line.push(view(...r.p[i]));
  const st = W.stations.map((s) => view(...s.p)),
    wet = W.ponds
      .flatMap((v) => [v.q, ...v.o.filter((_, i) => i % 3 === 0).map((p) => [lerp(v.q[0], p[0], 0.6), lerp(v.q[1], p[1], 0.6)])])
      .map((p) => view(...p)),
    grass = W.greens
      .flatMap((v) => v.rings.flat())
      .filter((_, i) => i % 2 === 0)
      .map((p) => view(...p));
  const placed = [];
  for (const m of W.marks) {
    m.H = m.k === 'statue' ? 6.4 : m.k === 'obelisk' ? 8.2 : m.k === 'church' ? 10.4 : m.k === 'pub' ? 7 : 9;
    const slim = m.k === 'obelisk' || m.k === 'statue',
      w = m.H * (slim ? 0.3 : m.k === 'pub' ? 0.64 : 0.46),
      up = m.H * 1.02;
    const [X0, Y0] = view(...m.p);
    let ok = null;
    for (const z of [1, 0.88, 0.76, 0.66]) {
      if (ok) break;
      const w = z * m.H * (slim ? 0.3 : m.k === 'pub' ? 0.64 : 0.46),
        up = z * m.H * 1.02;
      for (let r = 0; r < (m.near || 34) && !ok; r += 0.6)
        for (let i = 0; i < (r ? 28 : 1); i++) {
          const X = X0 + Math.cos(i * 0.2244) * r,
            Y = Y0 + Math.sin(i * 0.2244) * r,
            [x, y] = unview(X, Y);
          if (W.townOf([x, y]) !== m.town || distLine(x, y, m.town.poly, true) < 2.2) continue;
          if (line.some((v) => v[0] > X - w - 2.2 && v[0] < X + w + 2.2 && v[1] > Y - up - 1 && v[1] < Y + 3.4)) continue;
          if (st.some((v) => v[0] > X - w - 3 && v[0] < X + w + 3 && v[1] > Y - up - 2 && v[1] < Y + 4)) continue;
          if (
            [-0.7, 0, 0.7].some((d) => {
              const c = unview(X + w * d, Y - 0.6);
              return W.water.some((r) => inPoly(...c, r));
            })
          )
            continue;
          if (
            m.k === 'pub' &&
            ([-w, w].some((d) => {
              const c = unview(X + d, Y);
              return W.townOf(c) !== m.town || distLine(...c, m.town.poly, true) < 1.2;
            }) ||
              placed.some((o) => Math.abs(o.X - X) < (o.w + w) * 1.1 && (Y < o.Y ? o.Y - Y < o.up * 1.3 : Y - o.Y < up * 1.4)))
          )
            continue;
          if (m.k !== 'statue' && grass.some((v) => v[0] > X - w - 0.2 && v[0] < X + w + 0.2 && v[1] > Y - up * 1.12 && v[1] < Y + 1.2))
            continue;
          if (placed.some((o) => o.lone && Math.abs(o.X - X) < (o.w + w) * 1.05 && (Y > o.Y ? Y - o.Y < up * 1.36 : o.Y - Y < o.up * 1.05)))
            continue;
          if (placed.some((o) => Math.abs(o.X - X) < (o.w + w) * 0.98 && Math.abs(o.Y - Y) < up * 0.82)) continue;
          ok = { X, Y, w, up };
          break;
        }
      if (ok) m.H *= z;
    }
    if (!ok) {
      console.warn('no room', m.id);
      const [X, Y] = [X0, Y0];
      ok = { X, Y, w, up };
    }
    ok.lone = m.k === 'statue';
    placed.push(ok);
    m.q = unview(ok.X, ok.Y);
    m.v = ok;
  }
  /* rough forest test on a fine grid, with thin slivers filled out */
  const inForest = (x, y, pad) =>
    W.forest.some((r) => {
      const b = r.b || (r.b = box(r));
      return x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad && (inPoly(x, y, r) || distLine(x, y, r, true) < pad);
    });
  const inWater = (x, y, pad) =>
    W.water.some((r) => {
      const b = r.b || (r.b = box(r));
      return x > b[0] - pad && x < b[2] + pad && y > b[1] - pad && y < b[3] + pad && (inPoly(x, y, r) || distLine(x, y, r, true) < pad);
    });
  /* each herd gets a clearing as near as possible to where it really is, clear of buildings, rails and water */
  for (const h of W.herds) {
    const free = (x, y) => {
      const [X, Y] = view(x, y);
      return (
        W.townOf([x, y]) === h.town &&
        distLine(x, y, h.town.poly, true) > 0.9 &&
        !inWater(x, y, 0.35) &&
        !W.onGreen(x, y, 0.3) &&
        !line.some((v) => Math.hypot(v[0] - X, v[1] - Y) < 1.9) &&
        !placed.some((o) => Math.abs(o.X - X) < o.w + 0.7 && Y > o.Y - o.up * 1.02 && Y < o.Y + 1.1)
      );
    };
    h.ok = free;
    for (const z of [1, 0.8, 0.62, 0.45]) {
      if (h.q) break;
      const R = h.R * z;
      for (let r = 0; r < 26 && !h.q; r += 0.7)
        for (let i = 0; i < (r ? 24 : 1); i++) {
          const x = h.c[0] + Math.cos(i * 0.2618) * r,
            y = h.c[1] + Math.sin(i * 0.2618) * r;
          if (!free(x, y)) continue;
          let all = true;
          for (let k = 0; k < 12 && all; k++)
            all = free(x + Math.cos(k * 0.5236) * R * (k % 2 ? 1 : 0.6), y + Math.sin(k * 0.5236) * R * 0.8 * (k % 2 ? 1 : 0.6));
          if (all) {
            h.q = [x, y];
            h.R = R;
            h.v = view(x, y);
            break;
          }
        }
    }
  }
  W.herds = W.herds.filter((h) => h.q);
  const meadow = (X, Y, h) =>
    W.herds.some((m) => {
      const dx = Math.abs(X - m.v[0]),
        dy = Y - m.v[1],
        R = m.R + 0.5;
      return dx < R + h * 0.26 && dy > -R * 0.8 && dy < R * 0.8 + h * 0.8;
    });
  const patch = (X, Y) => 0.5 + 0.5 * Math.sin(X * 0.43 + Y * 0.61) * Math.cos(Y * 0.37 - X * 0.19);
  const hides = (X, Y, h) => {
    if (meadow(X, Y, h)) return true;
    for (const o of placed) {
      const dx = Math.abs(X - o.X),
        dy = Y - o.Y;
      if (dy > -0.4 && dy < h * 1.15 + 1.2 && dx < o.w * 0.86 + h * 0.16) return true;
    }
    /* trunks stay off the rails; crowns may lean over them, in patches so the line still reads */
    let over = false;
    for (const v of line) {
      const dx = Math.abs(v[0] - X),
        dy = Y - v[1];
      if (Math.hypot(dx, dy) < 1.3) return true;
      if (dx < h * 0.3 + 0.5 && dy > 0 && dy < h * 0.9) over = true;
    }
    if (over && patch(X, Y) < 0.38) return true;
    if (grass.some((v) => Math.abs(v[0] - X) < h * 0.3 && Y - v[1] > -0.3 && Y - v[1] < h * 0.62)) return true;
    if (wet.some((v) => Math.abs(v[0] - X) < h * 0.27 && Y - v[1] > -0.3 && Y - v[1] < h * 0.6)) return true;
    return st.some((v) => Math.abs(v[0] - X) < h * 0.36 + 1.6 && Y - v[1] > -2 && Y - v[1] < h + 2);
  };
  const trees = [],
    houses = [];
  /* the kind of tree comes from the app's own records nearest this spot: widen the search until a dozen are found */
  const near = (x, y) => {
    const cx = Math.floor(x / 2),
      cy = Math.floor(y / 2),
      sum = Array(7).fill(0);
    for (let r = 0; r < 9; r++) {
      for (let i = -r; i <= r; i++)
        for (let j = -r; j <= r; j++)
          if (Math.max(Math.abs(i), Math.abs(j)) === r) GRID.cells[`${cx + i},${cy + j}`]?.forEach((v, k) => (sum[k] += v));
      if (sum.reduce((a, b) => a + b) >= 12) break;
    }
    return sum;
  };
  const kindAt = (x, y, k) => {
    const c = near(x, y),
      n = c.reduce((a, b) => a + b);
    let u = k * n;
    for (let i = 0; i < 7; i++) if ((u -= c[i]) < 0) return KINDS[i];
    return 'oak';
  };
  let n = 0;
  const S = 2.05;
  for (let y = PAD[1]; y < PAD[3]; y += S * 0.8, n++)
    for (let x = PAD[0] + ((n % 2) * S) / 2; x < PAD[2]; x += S) {
      const a = x + (rnd(x, y) - 0.5) * 1.3,
        b = y + (rnd(y, x) - 0.5) * 1.1,
        t = W.townOf([a, b]);
      if (!t) continue;
      const wood = inForest(a, b, 0.75),
        k = rnd(a, b);
      if (!wood && k > 0.045) continue;
      if (inWater(a, b, 0.6) || W.onGreen(a, b, 0.35) || distLine(a, b, t.poly, true) < 0.7) continue;
      const h = (wood ? 4.1 : 3.1) * (0.78 + rnd(b, a) * 0.5);
      const [X, Y] = view(a, b);
      if (hides(X, Y, h)) continue;
      trees.push(tree(kindAt(a, b, rnd(a * 3, b)), a, b, h, { t, wood }));
    }
  /* lineside trees: clumps down both sides of every track, a gap at each station */
  for (const r of W.routes)
    for (let d = 0.8, i = 0; d < r.len - 0.5; d += 0.95, i++)
      for (const sd of [-1, 1]) {
        const a = W.where(r, d - 0.3),
          b = W.where(r, d + 0.3),
          l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
          p = W.where(r, d),
          k = rnd(d * 7, sd + r.len);
        if (k > 0.8) continue;
        const o = sd * (1.4 + rnd(sd + d, 3) * rnd(d, 5) * 2),
          x = p[0] + ((b[1] - a[1]) / l) * o,
          y = p[1] - ((b[0] - a[0]) / l) * o,
          t = W.townOf([x, y]);
        if (!t || distLine(x, y, t.poly, true) < 0.7 || inWater(x, y, 0.6) || W.onGreen(x, y, 0.35)) continue;
        const h = 2.7 + rnd(d, sd * 3) * 1.7,
          [X, Y] = view(x, y);
        if (trees.some((q) => Math.hypot(q.x - x, q.y - y) < 0.85) || hides(X, Y, h)) continue;
        trees.push(tree(kindAt(x, y, rnd(d * 3, sd)), x, y, h, { t, side: true }));
      }
  /* each building stands in its own clump: tall trees behind, smaller ones at its shoulders, bushes along its foot */
  const bare = placed[W.marks.findIndex((m) => m.k === 'statue')];
  for (const m of W.marks) {
    if (m.k === 'statue') continue;
    const o = m.v,
      q = (dx, dy, h, k, ex) => {
        const [x, y] = unview(o.X + dx, o.Y + dy);
        if (
          W.onGreen(x, y, 0.3) ||
          (Math.abs(o.X + dx - bare.X) < bare.w + h * 0.3 && o.Y + dy > bare.Y - 0.3 && o.Y + dy < bare.Y + h) ||
          grass.some((v) => Math.abs(v[0] - o.X - dx) < h * 0.26 && o.Y + dy - v[1] > 0 && o.Y + dy - v[1] < h * 0.5)
        )
          return;
        if (W.townOf([x, y]) !== m.town || distLine(x, y, m.town.poly, true) < 0.5) return;
        const [X, Y] = [o.X + dx, o.Y + dy];
        if (meadow(X, Y, h)) return;
        if (line.some((v) => Math.abs(v[0] - X) < h * 0.32 + 1.7 && Y - v[1] > -1.5 && Y - v[1] < h * 0.95 + 1)) return;
        trees.push(tree(k, x, y, h, { t: m.town, ...ex }));
      };
    const sd = m.id.length + m.x * 1e4,
      kinds = [...Array(7)].map((_, i) => kindAt(...m.q, (i + rnd(sd, i)) / 7)).sort((a, b) => rnd(a.length, sd) - rnd(b.length, sd));
    for (let i = 0; i < 7; i++) {
      const u = (i / 6) * 2 - 1;
      q(
        u * o.w * 1.25 + (rnd(sd, i) - 0.5),
        -1.3 - rnd(i, sd) * 2.2,
        m.H * (0.62 + rnd(i + 9, sd) * 0.2) * (m.k === 'obelisk' ? 0.72 : 1),
        kinds[i % kinds.length],
      );
    }
    for (const u of [-1, 1])
      for (let i = 0; i < 3; i++)
        q(
          u * (o.w * (1.02 + i * 0.2) + rnd(i, sd) * 0.5),
          -0.6 + i * 1.1,
          m.H * (0.46 - i * 0.07),
          kinds[(i + (u > 0 ? 1 : 2)) % kinds.length],
        );
    for (let i = 0; i < 9; i++) {
      const u = (i / 8) * 2 - 1;
      if (Math.abs(u) < 0.2 && m.k !== 'obelisk') continue;
      const h = 2.1 + rnd(i, sd + 2) * 0.9;
      q(u * o.w * 0.98, 0.35 + rnd(sd, i + 3) * 0.35, h, kinds.find((k) => k === 'oak' || k === 'beech' || k === 'lime') || 'oak', {
        bush: true,
        z0: -h * 0.43,
      });
    }
  }
  /* houses stand where the app's map has real buildings and streets, thinned to a sample, each facing its road */
  for (const [x, y, an] of HOMES) {
    const t = W.townOf([x, y]);
    if (!t) continue;
    const [X, Y] = view(x, y);
    if (distLine(x, y, t.poly, true) < 1.1) continue;
    if (inForest(x, y, 0.35) || meadow(X, Y, 1.4)) continue;
    if (inWater(x, y, 0.8) || W.onGreen(x, y, 0.7)) continue;
    if (line.some((p) => Math.hypot(p[0] - X, p[1] - Y) < 1.75) || st.some((p) => Math.hypot(p[0] - X, p[1] - Y) < 2)) continue;
    if (trees.some((q) => q.side && Math.hypot(q.x - x, q.y - y) < 0.7)) continue;
    if (placed.some((o) => Math.abs(o.X - X) < o.w * 1.1 + 0.5 && Y - o.Y < 1.2 && Y - o.Y > -o.up * 0.8)) continue;
    houses.push({ x, y, t, an: -an, k: rnd(x * 7, y * 3) });
  }
  for (let i = trees.length - 1; i >= 0; i--) {
    const t = trees[i];
    if (
      !t.bush &&
      !t.side &&
      !inForest(t.x, t.y, 0.75) &&
      houses.some((h) => Math.hypot(h.x - t.x, h.y - t.y) < 1.2) &&
      !placed.some((o) => {
        const v = view(t.x, t.y);
        return Math.hypot(o.X - v[0], o.Y - v[1]) < 11;
      })
    )
      trees.splice(i, 1);
  }
  return { trees, houses };
}
