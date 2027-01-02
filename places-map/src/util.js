/* Small helpers for the drawing and the sums shared by the whole 3D map. */
import * as T from 'three';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  v = clamp((v - a) / (b - a), 0, 1);
  return v * v * (3 - 2 * v);
};
/* a move's way from 0 to 1: it sets off at once and comes to rest softly */
export const ease = (u) => 1 - Math.pow(1 - u, 3) * (1 + 3 * u * 0.55);
export const rnd = (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
export const KX = Math.cos((51.65 * Math.PI) / 180),
  xy = (lon, lat) => [(lon - 0.035) * KX * 1000, (51.64 - lat) * 1000];
export const lonLat = (x, y) => [x / (KX * 1000) + 0.035, 51.64 - y / 1000];
export function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = p[i],
      [d, e] = p[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c;
  }
  return c;
}
const near2 = (x, y, a, b) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    u = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y);
};
export const distLine = (x, y, p, close) => {
  let d = 1e9;
  for (let i = close ? 0 : 1; i < p.length; i++) d = Math.min(d, near2(x, y, p[(i || p.length) - 1], p[i]));
  return d;
};
/* `p`, or where it is off the outline `poly` or less than `by` inside it, the nearest place that far in */
export function inland(p, poly, by) {
  if (inPoly(...p, poly) && distLine(...p, poly, true) >= by) return p;
  let [best, least] = [p, 1e9];
  for (let ring = 1; ring <= 80 && least === 1e9; ring++)
    for (let i = 0; i < 64; i++) {
      const turn = (i / 64) * 2 * Math.PI;
      const q = [p[0] + (Math.cos(turn) * ring * by) / 4, p[1] + (Math.sin(turn) * ring * by) / 4];
      const d = distLine(...q, poly, true);
      if (d < least && inPoly(...q, poly) && d >= by) [best, least] = [q, d];
    }
  return best;
}
export const box = (p) =>
  p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]);
/* Which squares of a grid `wide` across are marked, among those round `lines` (each a list of [x, y]) and `pad` squares past them.
   Planting a town marks and asks about hundreds of thousands, which as entries of a Set held up the page */
export function squares(lines, wide, pad = 3) {
  const [x0, y0, x1, y1] = lines.reduce(([a, b, c, d], p) => {
    const [e, f, g, h] = box(p);
    return [Math.min(a, e), Math.min(b, f), Math.max(c, g), Math.max(d, h)];
  }, [1e9, 1e9, -1e9, -1e9]);
  const [left, top] = [Math.floor(x0 / wide) - pad, Math.floor(y0 / wide) - pad];
  const across = Math.max(0, Math.floor(x1 / wide) + pad - left + 1), down = Math.max(0, Math.floor(y1 / wide) + pad - top + 1);
  const marked = new Uint8Array(across * down);
  const at = (x, y) => {
    const i = Math.floor(x / wide) - left, j = Math.floor(y / wide) - top;
    return i >= 0 && j >= 0 && i < across && j < down ? j * across + i : -1;
  };
  return {
    mark(x, y) {
      const k = at(x, y);
      if (k >= 0) marked[k] = 1;
    },
    has: (x, y) => marked[at(x, y)] === 1,
  };
}
/* inPoly for a ring that is asked about thousands of places in one frame: its sides are kept by how far down they are, so only the few level with a place are gone through */
const ROWS = 64;
export function insideOf(p) {
  const [, top, , foot] = box(p);
  const row = (y) => Math.floor(((y - top) / (foot - top)) * ROWS);
  const rows = Array.from({ length: ROWS + 1 }, () => []);
  p.forEach(([a, b], i) => {
    const [d, e] = p.at(i - 1);
    for (let k = row(Math.min(b, e)); k <= row(Math.max(b, e)); k++) rows[k].push([a, b, d, e]);
  });
  return (x, y) => {
    let c = false;
    for (const [a, b, d, e] of rows[row(y)] || []) if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c;
    return c;
  };
}
export function chaikin(p, close, times) {
  for (let n = 0; n < times; n++) {
    const o = close ? [] : [p[0]];
    for (let i = 0; i < p.length - (close ? 0 : 1); i++) {
      const a = p[i],
        b = p[(i + 1) % p.length];
      o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    if (!close) o.push(p[p.length - 1]);
    p = o;
  }
  return p;
}
/* walk the outline at even steps and average it, which takes the staircase out of the parish boundary */
export function even(p, step, close) {
  const q = close ? [...p, p[0]] : p,
    out = [];
  let left = 0;
  for (let i = 1; i < q.length; i++) {
    const a = q[i - 1],
      b = q[i],
      l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let d = left;
    for (; d < l; d += step) out.push([a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l]);
    left = d - l;
  }
  if (!close) out.push(q[q.length - 1]);
  return out;
}
export function relax(p, times, close) {
  for (let n = 0; n < times; n++)
    p = p.map((v, i) => {
      if (!close && (i === 0 || i === p.length - 1)) return v;
      const a = p[(i - 1 + p.length) % p.length],
        b = p[(i + 1) % p.length];
      return [(a[0] + v[0] * 2 + b[0]) / 4, (a[1] + v[1] * 2 + b[1]) / 4];
    });
  return p;
}
export const cnv = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
export const trace = (g, p) => {
  p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
};
/* a closed outline a little larger all round */
export const grown = (p, by) => {
  const way = Math.sign(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0));
  return p.map(([x, y], i) => {
    const [a, b] = [p[(i + p.length - 1) % p.length], p[(i + 1) % p.length]];
    const l = way * Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [x + ((b[1] - a[1]) / l) * by, y - ((b[0] - a[0]) / l) * by];
  });
};
/* blur without filters (Safari has none on canvas): shrink, then stretch back smoothly */
export function soft(src, f) {
  let c = src;
  const steps = [];
  while (f > 1) {
    const n = cnv(Math.max(2, c.width >> 1), Math.max(2, c.height >> 1)),
      g = n.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, n.width, n.height);
    c = n;
    steps.push(c);
    f /= 2;
  }
  return c;
}
/* Soft random blotches that tile. Called with turn() it gives the page the main thread back between rows */
export async function noise(size, cell, seed, lo, hi, turn) {
  const n = Math.round(size / cell),
    c = cnv(size, size),
    g = c.getContext('2d'),
    d = g.createImageData(size, size),
    sum = new Float32Array(size * size);
  let a = 0.5,
    f = n;
  for (let o = 0; o < 4; o++) {
    /* the random corners once, not once a pixel */
    const grid = new Float32Array(f * f);
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) grid[j * f + i] = rnd(i + seed + o * 17, j + seed * 3);
    const ease = new Float32Array(size),
      at = new Uint16Array(size);
    for (let x = 0; x < size; x++) {
      const X = (x / size) * f;
      at[x] = Math.floor(X);
      const u = X - at[x];
      ease[x] = u * u * (3 - 2 * u);
    }
    for (let y = 0; y < size; y++) {
      if (y % 64 === 63) await turn();
      const top = at[y] * f,
        low = ((at[y] + 1) % f) * f,
        t = ease[y];
      for (let x = 0; x < size; x++) {
        const i = at[x],
          k = (i + 1) % f,
          s = ease[x];
        sum[y * size + x] += a * lerp(lerp(grid[top + i], grid[top + k], s), lerp(grid[low + i], grid[low + k], s), t);
      }
    }
    a /= 2;
    f *= 2;
    await turn();
  }
  for (let i = 0; i < sum.length; i++) {
    d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = lerp(lo, hi, sum[i] / 0.94);
    d.data[i * 4 + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  return c;
}

export const texture = (c, r) => {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = r;
  return t;
};
export const shift = (p, d) =>
  p.map((q, i) => {
    const a = p[Math.max(0, i - 1)],
      b = p[Math.min(p.length - 1, i + 1)],
      l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [q[0] - ((b[1] - a[1]) / l) * d, q[1] + ((b[0] - a[0]) / l) * d];
  });
/* Yes to the first that asks, by a clock of `now`, and then no more often than every `ms` */
export const atMost = (ms) => {
  let last = -Infinity;
  return (now) => {
    if (Math.abs(now - last) < ms) return false;
    last = now;
    return true;
  };
};

/* is a point inside the outline round these points of the screen (their convex hull)? */
export function inHull(x, y, points) {
  const by = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const q of list) {
      while (out.length > 1 && turn(out.at(-2), out.at(-1), q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return inPoly(x, y, [...half(by), ...half(by.reverse())]);
}
/* points close enough along a line for it to bend down and up, as the railway's strips are drawn (rails.js) */
export function fine(p) {
  return p.flatMap((b, i) => {
    if (!i) return [b];
    const a = p[i - 1],
      n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.6));
    return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n]);
  });
}
