/* The markings of the real pitches: each kind of sport in its real sizes, laid on its own outline along its own length.
   `marks` only says what to paint, in map units, and `paintMarks` paints it as chalk by hand. */
import { inPoly, rnd } from './util.js';

/* the kinds of area from 32 on, two to a sport: the second of each has a hard surface. As scripts/build-places-towns.js has them */
export const SPORT = 32;
export const SPORTS = ['cricket', 'football', 'rugby', 'tennis', 'basketball', 'netball', 'multi', 'bowls', 'hockey', 'athletics'];
export const sportOf = (kind) => (kind >= SPORT ? SPORTS[(kind - SPORT) >> 1] : null);
const M = 1 / 111.2;

/* the smallest rectangle round an outline: its middle, its long and short directions and half of each length */
function rectangle(ring) {
  let best;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!l) return;
    let u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    let v = [-u[1], u[0]];
    const of = (d) => ring.map((r) => r[0] * d[0] + r[1] * d[1]);
    const [s, t] = [of(u), of(v)];
    let a = (Math.max(...s) - Math.min(...s)) / 2, b = (Math.max(...t) - Math.min(...t)) / 2;
    if (best && a * b >= best.a * best.b) return;
    const [m, n] = [(Math.max(...s) + Math.min(...s)) / 2, (Math.max(...t) + Math.min(...t)) / 2];
    const c = [u[0] * m + v[0] * n, u[1] * m + v[1] * n];
    if (b > a) [a, b, u, v] = [b, a, v, u];
    best = { c, u, v, a, b };
  });
  return best;
}
const at = ({ c, u, v }, s, t) => [c[0] + u[0] * s + v[0] * t, c[1] + u[1] * s + v[1] * t];
const box4 = (f, s, t, a, b) => [at(f, s - a, t - b), at(f, s + a, t - b), at(f, s + a, t + b), at(f, s - a, t + b)];
const arc = (f, s, t, r, from, to, n = 24) => Array.from({ length: n + 1 }, (_, i) => {
  const an = from + ((to - from) * i) / n;
  return at(f, s + Math.cos(an) * r, t + Math.sin(an) * r);
});
/* how much of the rectangle lies on the outline: all four sides are tried */
const fits = (f, ring, a, b) => {
  const c = box4(f, 0, 0, a, b);
  return c.every((p, i) => Array.from({ length: 12 }, (_, k) => k / 12).every((k) => inPoly(p[0] + (c[(i + 1) % 4][0] - p[0]) * k, p[1] + (c[(i + 1) % 4][1] - p[1]) * k, ring)));
};
/* from the middle towards `d`, how far it is to the outline */
function reach(c, d, ring) {
  let near = Infinity;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [ex, ey, px, py] = [q[0] - p[0], q[1] - p[1], p[0] - c[0], p[1] - c[1]];
    const det = ex * d[1] - ey * d[0];
    if (!det) return;
    const t = (ex * py - ey * px) / det, k = (d[0] * py - d[1] * px) / det;
    if (t > 0 && k >= 0 && k <= 1) near = Math.min(near, t);
  });
  return near;
}

/* What is painted on a pitch of this kind with this outline: lines, and washes of another colour. `inner` is another of
   the same sport that lies inside it: a cricket ground whose square is mapped by itself has no square of its own */
export function marks(kind, ring, inner = false) {
  const sport = sportOf(kind);
  const hard = (kind - SPORT) & 1;
  const whole = sport && ring.length > 2 && rectangle(ring);
  if (!whole) return null;
  const out = { sport, size: whole.a, fills: [], lines: [] };
  const line = (p, as = 'chalk', wide = 0.5) => out.lines.push({ p, as, wide: wide * M });
  const fill = (p, as) => out.fills.push({ p, as });
  if (sport === 'cricket') return cricket(whole, ring, inner, out, line, fill);
  /* the rectangle that lies wholly on the outline, a metre inside it */
  let k = 1;
  while (k > 0.55 && !fits(whole, ring, whole.a * k, whole.b * k)) k -= 0.02;
  if (k <= 0.55) return null;
  const f = { ...whole };
  const [a, b] = [whole.a * k - M, whole.b * k - M];
  if (a < 4 * M || b < 3 * M) return null;
  const rect = (s, t, x, y, as) => line([...box4(f, s, t, x, y), at(f, s - x, t - y)], as);
  const across = (s, y, as, x = 0) => line([at(f, s + x, -y), at(f, s - x, y)], as);
  if (hard && ['tennis', 'basketball', 'netball', 'multi'].includes(sport)) fill(box4(f, 0, 0, a, b), sport === 'tennis' ? 'blue' : 'clay');
  if (sport === 'football') {
    /* never larger than a full pitch, and a small one has everything smaller */
    const [x, y] = [Math.min(a - 2.2 * M, 52.5 * M), Math.min(b, 34 * M)];
    const s = Math.min(1, x / (50 * M), y / (32 * M));
    const m = M * s;
    rect(0, 0, x, y);
    across(0, y);
    line(arc(f, 0, 0, 9.15 * m, 0, Math.PI * 2, 36));
    line(arc(f, 0, 0, 0.3 * M, 0, Math.PI * 2, 6), 'chalk', 0.8);
    for (const e of [-1, 1]) {
      for (const [deep, half] of [[16.5, 20.15], [5.5, 9.15]]) line([at(f, e * x, -half * m), at(f, e * (x - deep * m), -half * m), at(f, e * (x - deep * m), half * m), at(f, e * x, half * m)]);
      line(arc(f, e * (x - 11 * m), 0, 9.15 * m, (e > 0 ? Math.PI : 0) - 0.93, (e > 0 ? Math.PI : 0) + 0.93, 12));
      line(arc(f, e * (x - 11 * m), 0, 0.2 * M, 0, Math.PI * 2, 6), 'chalk', 0.8);
      /* the goal: a white frame behind the line, with its shadow */
      const goal = [at(f, e * x, -3.66 * m), at(f, e * (x + 2 * M), -3.66 * m), at(f, e * (x + 2 * M), 3.66 * m), at(f, e * x, 3.66 * m)];
      line(goal.map(([p, q]) => [p + 0.5 * M, q + 0.5 * M]), 'shade', 0.9);
      line(goal, 'post', 0.8);
    }
  } else if (sport === 'rugby') {
    const [x, y] = [Math.min(a, 60 * M), Math.min(b, 35 * M)];
    const s = Math.min(1, x / (58 * M));
    const dead = x - 9 * M * s;
    rect(0, 0, x, y);
    for (const e of [-1, 0, 1]) across(e * dead, y);
    for (const e of [-1, 1]) {
      across(e * (dead - 22 * M * s), y);
      line([at(f, e * (dead + 2 * M), -2.8 * M), at(f, e * dead, -2.8 * M), at(f, e * dead, 2.8 * M), at(f, e * (dead + 2 * M), 2.8 * M)], 'post', 0.8);
    }
  } else if (sport === 'hockey') {
    const [x, y] = [Math.min(a, 45.7 * M), Math.min(b, 27.5 * M)];
    const s = Math.min(1, x / (45.7 * M), y / (27.5 * M));
    rect(0, 0, x, y);
    for (const e of [-0.5, 0, 0.5]) across(e * x, y);
    for (const e of [-1, 1]) line(arc(f, e * x, 0, 14.6 * M * s, e > 0 ? Math.PI / 2 : -Math.PI / 2, e > 0 ? Math.PI * 1.5 : Math.PI / 2));
  } else if (sport === 'bowls') {
    rect(0, 0, a, b, 'ditch');
    rect(0, 0, a - 1.2 * M, b - 1.2 * M, 'pale');
  } else if (sport === 'athletics') {
    const r = Math.min(b, a * 0.75) - 5 * M;
    if (r < 12 * M) return null;
    const x = a - r - 5 * M;
    const ring2 = (q) => [...arc(f, x, 0, q, -Math.PI / 2, Math.PI / 2), ...arc(f, -x, 0, q, Math.PI / 2, Math.PI * 1.5), at(f, x, -q)];
    line(ring2(r), 'track', 9);
    for (const q of [-4.4, 0, 4.4]) line(ring2(r + q * M));
  } else if (sport === 'multi') {
    rect(0, 0, a, b);
    across(0, b);
    line(arc(f, 0, 0, Math.min(3 * M, b / 3), 0, Math.PI * 2));
  } else {
    /* courts: as many side by side as there is room for, along the length or across it */
    const [l, w, L, W] = { tennis: [23.77, 10.97, 29, 14.5], basketball: [28, 15, 29, 16], netball: [30.5, 15.25, 31, 16.5] }[sport].map((v) => v * M);
    const [along, side] = [[Math.floor((2 * a) / L), Math.floor((2 * b) / W)], [Math.floor((2 * b) / L), Math.floor((2 * a) / W)]];
    const turned = side[0] * side[1] > along[0] * along[1];
    const g = turned ? { ...f, u: f.v, v: f.u } : f;
    const [p, q] = turned ? [b, a] : [a, b];
    let [m, n] = turned ? side : along;
    let s = 1;
    if (!m || !n) [m, n, s] = [1, 1, Math.min(1, (2 * p) / l, (2 * q) / w) * 0.96];
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) court(sport, { ...g, c: at(g, ((i + 0.5) / m - 0.5) * 2 * p, ((j + 0.5) / n - 0.5) * 2 * q) }, (l * s) / 2, (w * s) / 2, s * M, line);
  }
  return out;
}
function court(sport, f, x, y, m, line) {
  const flat = (s, t) => line([at(f, s, -t), at(f, s, t)]);
  const round = (s, r, from, to) => line(arc(f, s, 0, r, from, to, 16));
  line([...box4(f, 0, 0, x, y), at(f, -x, -y)]);
  if (sport === 'tennis') {
    const single = y * 0.75;
    for (const t of [-single, single]) line([at(f, -x, t), at(f, x, t)]);
    for (const s of [-6.4 * m, 6.4 * m]) flat(s, single);
    line([at(f, -6.4 * m, 0), at(f, 6.4 * m, 0)]);
    line([at(f, 0.5 * m, -y - 0.6 * m), at(f, 0.5 * m, y + 0.6 * m)], 'shade', 0.8);
    line([at(f, 0, -y - 0.6 * m), at(f, 0, y + 0.6 * m)], 'post', 0.7);
    return;
  }
  if (sport === 'netball') {
    for (const s of [-x / 3, x / 3]) flat(s, y);
    round(0, 0.6 * m, 0, Math.PI * 2);
  } else {
    flat(0, y);
    round(0, 1.8 * m, 0, Math.PI * 2);
  }
  for (const e of [-1, 1]) {
    const [from, to] = e > 0 ? [Math.PI / 2, Math.PI * 1.5] : [-Math.PI / 2, Math.PI / 2];
    if (sport === 'netball') round(e * x, 4.9 * m, from, to);
    else {
      line([at(f, e * x, -2.45 * m), at(f, e * (x - 5.8 * m), -2.45 * m), at(f, e * (x - 5.8 * m), 2.45 * m), at(f, e * x, 2.45 * m)]);
      round(e * (x - 5.8 * m), 1.8 * m, from, to);
      round(e * (x - 1.6 * m), 6.6 * m, from, to);
    }
  }
}
/* A ground has a rope round it, a ring within it and the close-cut square with the strips in its middle. The strips run
   north and south where nothing says otherwise; a small outline is the square itself, and they run along its length */
function cricket(f, ring, inner, out, line, fill) {
  const ground = f.a > 27 * M;
  const oval = (by, a, b) => Array.from({ length: 73 }, (_, i) => {
    const an = (i / 72) * Math.PI * 2;
    const p = at(f, Math.cos(an) * a, Math.sin(an) * b);
    const l = Math.hypot(p[0] - f.c[0], p[1] - f.c[1]);
    const d = [(p[0] - f.c[0]) / l, (p[1] - f.c[1]) / l];
    const r = Math.min(l, reach(f.c, d, ring) - by);
    return [f.c[0] + d[0] * r, f.c[1] + d[1] * r];
  });
  if (!inPoly(...f.c, ring)) return null;
  if (ground) {
    const rope = oval(2.5 * M, f.a - 2.5 * M, f.b - 2.5 * M);
    fill(rope, 'outfield');
    line(rope.map(([p, q]) => [p + 0.5 * M, q + 0.7 * M]), 'shade', 1);
    line(rope, 'chalk', 1.1);
    line(oval(3 * M, Math.min(f.a - 5 * M, 30 * M), Math.min(f.b - 5 * M, 27 * M)), 'dots', 0.7);
  }
  if (inner && ground) return out;
  const u = ground || f.a < f.b * 1.15 ? [0, 1] : f.u;
  const g = { c: f.c, u, v: [-u[1], u[0]] };
  const long = ground ? 1 : Math.min(1, f.a / (13 * M));
  const m = M * long;
  if (ground || f.a > 14 * M) {
    const s = box4(g, 0, 0, 13 * m, 12 * m);
    if (s.every((p) => inPoly(...p, ring))) fill(s, 'square');
  }
  const strip = box4(g, 0, 0, 11.3 * m, 1.6 * m);
  if (!strip.every((p) => inPoly(...p, ring))) return ground ? out : null;
  if (ground || f.a > 14 * M) for (const t of [-7.6, -3.8, 3.8, 7.6]) fill(box4(g, 0, t * m, 11 * m, 1.4 * m), 'worn');
  fill(strip, 'strip');
  out.strip = strip;
  for (const e of [-1, 1]) {
    line([at(g, e * 10.06 * m, -1.32 * m), at(g, e * 10.06 * m, 1.32 * m)], 'chalk', 0.45);
    line([at(g, e * 8.84 * m, -1.83 * m), at(g, e * 8.84 * m, 1.83 * m)], 'chalk', 0.45);
    for (const t of [-1.32, 1.32]) line([at(g, e * 8.84 * m, t * m), at(g, e * 11.2 * m, t * m)], 'chalk', 0.3);
    for (const t of [-0.3, 0, 0.3]) line([at(g, e * 10.06 * m, t * m), at(g, e * 10.55 * m, t * m)], 'stump', 0.22);
  }
  return out;
}

const WASH = { outfield: 'rgba(120,176,62,.28)', square: 'rgba(204,220,132,.95)', worn: 'rgba(214,208,142,.7)', strip: '#e3d3a0', blue: '#7fa0ad', clay: '#c4896a' };
const PAINT = { chalk: '244,241,224', dots: '244,241,224', post: '252,250,240', shade: '38,56,32', stump: '110,76,40', ditch: '104,94,58', pale: '222,234,170', track: '190,122,92' };
const FIRM = { chalk: 0.86, dots: 0.6, post: 0.95, shade: 0.3, stump: 0.9, ditch: 0.6, pale: 0.6, track: 0.92 };

/* `fine` is how many pixels of the canvas a map unit has. A pitch that is only a few of them long has nothing on it, and
   comes in gently from there; a line thinner than a pixel is painted a pixel wide and fainter, so that it does not flicker */
export function paintMarks(g, found, fine) {
  const seen = Math.min(1, Math.max(0, (found.size * fine - 7) / 20));
  if (!seen) return;
  const path = (p) => {
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
  };
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const { p, as } of found.fills) {
    path(p);
    g.globalAlpha = seen;
    g.fillStyle = WASH[as];
    g.fill();
  }
  for (const { p, as, wide } of found.lines) {
    const fade = Math.min(1, 0.3 + (wide * fine) / 1.3);
    /* by hand: never quite straight, and the paint thicker here than there */
    const by = p.flatMap((q, i) => {
      if (!i) return [q];
      const was = p[i - 1];
      const n = Math.ceil(Math.hypot(q[0] - was[0], q[1] - was[1]) / (5 * M)) || 1;
      return Array.from({ length: n }, (_, k) => {
        const [x, y] = [was[0] + ((q[0] - was[0]) * (k + 1)) / n, was[1] + ((q[1] - was[1]) * (k + 1)) / n];
        return k < n - 1 ? [x + (rnd(x, y) - 0.5) * 0.3 * M, y + (rnd(y, x) - 0.5) * 0.3 * M] : [x, y];
      });
    });
    path(by);
    g.setLineDash(as === 'dots' ? [0.8 * M, 3 * M] : []);
    g.lineWidth = Math.max(wide, 1 / fine);
    g.globalAlpha = seen * fade;
    g.strokeStyle = `rgba(${PAINT[as]},${FIRM[as]})`;
    g.stroke();
  }
  g.restore();
}
