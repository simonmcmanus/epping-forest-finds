/* Small helpers for the drawing and the sums shared by the whole 3D map. */
import * as T from 'three';
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => {
  v = clamp((v - a) / (b - a), 0, 1);
  return v * v * (3 - 2 * v);
};
export const rnd = (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
export const KX = Math.cos((51.65 * Math.PI) / 180),
  xy = (lon, lat) => [(lon - 0.035) * KX * 1000, (51.64 - lat) * 1000];
export function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = p[i],
      [d, e] = p[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) c = !c;
  }
  return c;
}
export const near2 = (x, y, a, b) => {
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
export const box = (p) =>
  p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]);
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
export function noise(size, cell, seed, lo, hi) {
  const n = Math.round(size / cell),
    c = cnv(size, size),
    g = c.getContext('2d'),
    d = g.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let v = 0,
        a = 0.5,
        f = n;
      for (let o = 0; o < 4; o++) {
        const X = (x / size) * f,
          Y = (y / size) * f,
          ix = Math.floor(X),
          iy = Math.floor(Y),
          u = X - ix,
          w = Y - iy,
          s = u * u * (3 - 2 * u),
          t = w * w * (3 - 2 * w),
          q = (i, j) => rnd((i % f) + seed + o * 17, (j % f) + seed * 3);
        v += a * lerp(lerp(q(ix, iy), q(ix + 1, iy), s), lerp(q(ix, iy + 1), q(ix + 1, iy + 1), s), t);
        a /= 2;
        f *= 2;
      }
      const i = (y * size + x) * 4,
        k = lerp(lo, hi, v / 0.94);
      d.data[i] = d.data[i + 1] = d.data[i + 2] = k;
      d.data[i + 3] = 255;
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
