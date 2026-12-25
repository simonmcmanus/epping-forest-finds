/* Where the camera goes for each stop of the page's story. A `look` says what one stop sees:
   { rail, between: [station, station] }  along a line, behind the train that is followed
   { towns: [slug] } or { box: [west, south, east, north] } or {}  those towns, that ground or all of it, fitted
   { path: [[lon, lat]], yaw: [from, to], far }  on a way over the land
   { tagged: true, near }  the tagged tree
   { herd: true }  the herd with the most collars
   { from: look, into: look }  from one to the other as the stop is read
   each with `yaw`, `pitch`, `dist` and `share` where it wants its own. A place on the way between two stops is
   `mix`: [[look, how far through it, insets], [look, …], how far from the first to the second]. */
import { TAGGED, YAW } from '../constants.js';
import { clamp, lerp, smooth, xy } from '../util.js';

export const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];

export function stops({ W, size, phone, tilt, fit, within, everything, arrived }) {
  const at = xy(TAGGED.lon, TAGGED.lat);
  /* what the tagged tree is, among the large trees that stand for a wood and among its real ones */
  const oakTall = () => lerp(TAGGED.H, TAGGED.near, smooth(0, 1, arrived() || 0));
  const sights = (o) => {
    if (o.towns)
      return W.towns
        .filter((t) => o.towns.includes(t.slug))
        .flatMap((t) => [...t.poly.filter((_, i) => i % 6 === 0).map((p) => [p[0], 0, p[1]]), ...W.marks.filter((m) => m.town === t).map((m) => [m.stand[0], 2, m.stand[1]])]);
    if (o.box)
      return [[0, 1], [2, 1], [2, 3], [0, 3]].map(([a, b]) => {
        const p = xy(o.box[a], o.box[b]);
        return [p[0], 0, p[1]];
      });
    return everything();
  };
  /* the stations on a line, in the order they are along it */
  const stations = (r) =>
    W.stations
      .map((s) => ({ n: s.n, d: r.cum[r.p.reduce((b, q, i) => (Math.hypot(q[0] - s.p[0], q[1] - s.p[1]) < Math.hypot(r.p[b][0] - s.p[0], r.p[b][1] - s.p[1]) ? i : b), 0)], p: s.p }))
      .filter((s) => {
        const q = W.where(r, s.d);
        return Math.hypot(q[0] - s.p[0], q[1] - s.p[1]) < 1.5;
      })
      .sort((a, b) => a.d - b.d);
  const framings = new Map();
  /* the herd with the most collars, and with no collars the one with the most cows nearest the tagged tree */
  const herd = () =>
    W.herds
      .filter((h) => !h.going)
      .sort((a, b) => b.serials.length - a.serials.length || b.life.cows.length - a.life.cows.length || Math.hypot(a.c[0] - at[0], a.c[1] - at[1]) - Math.hypot(b.c[0] - at[0], b.c[1] - at[1]))[0];

  /* one stop's view, `k` of the way through it. `ride` is told of the train to follow */
  function view(o, k, insets, ride) {
    const eye = (x, z, more) => ({ x, z, dist: o.dist, yaw: o.yaw ?? YAW, pitch: o.pitch, free: 1, ...more });
    if (o.rail) {
      const r = W.routes.find((v) => v.n === o.rail);
      const all = stations(r);
      const [a, b] = o.between.map((n) => all.find((s) => s.n === n).d);
      const d = lerp(a, b, k);
      const way = Math.sign(b - a);
      const [p, q, s] = [W.where(r, d), W.where(r, d + way * 14), W.where(r, d - way * 6)];
      const l = Math.hypot(q[0] - s[0], q[1] - s[1]) || 1;
      ride?.({ r, d, way, next: (way > 0 ? all : [...all].reverse()).find((v) => (v.d - d) * way > -0.8)?.n });
      return eye(p[0], p[1], { yaw: Math.atan2(-(q[0] - s[0]) / l, -(q[1] - s[1]) / l) * 0.75 + (o.yaw || 0) });
    }
    if (o.into) {
      const [a, b] = [view(o.from, 0, insets), view(o.into, 0, insets)];
      const e = smooth(0.1, 0.7, k);
      return { ...a, ...Object.fromEntries(PARTS.map((p) => [p, lerp(a[p], b[p], e)])), dist: a.dist * Math.pow(b.dist / a.dist, e) };
    }
    if (o.path) {
      const pts = o.path.map((v) => xy(...v));
      const f = k * (pts.length - 1);
      const i = clamp(Math.floor(f), 0, pts.length - 2);
      return eye(lerp(pts[i][0], pts[i + 1][0], f - i), lerp(pts[i][1], pts[i + 1][1], f - i), { dist: lerp(o.far || o.dist, o.dist, smooth(0, 1, k)), yaw: lerp(o.yaw[0], o.yaw[1], k) });
    }
    if (o.tagged) {
      const e = smooth(0.05, 0.7, k);
      const H = oakTall();
      /* the ground behind the trunk that is in line with what we want in the middle */
      const back = (H * lerp(0.48, 0.42, e)) / Math.tan(o.pitch);
      return eye(at[0] - Math.sin(o.yaw) * back, at[1] - Math.cos(o.yaw) * back, { dist: o.dist * Math.pow((H * o.near * (phone() ? 1 : 0.82) + back * Math.cos(o.pitch)) / o.dist, e) });
    }
    if (o.herd) {
      const h = herd();
      return eye(...(h ? h.q || h.c : at), { yaw: lerp(o.yaw - 0.12, o.yaw + 0.12, k) });
    }
    const { w, h } = size();
    const key = JSON.stringify([o, insets, w, h]);
    if (!framings.has(key)) {
      if (framings.size > 60) framings.clear();
      framings.set(key, within(insets, () => fit(sights(o), o.yaw ?? YAW, o.pitch ?? tilt(), o.share ?? (phone() ? [0.98, 0.97] : [0.94, 0.95]))));
    }
    return framings.get(key);
  }

  /* Sets `to` to the view at `mix`. Gives the train that is to be there, and how much of the way in it is to the train,
     the cows and the tag, which are drawn larger there */
  function aim(to, [a, b, t]) {
    let first = null;
    let second = null;
    const u = view(...a, (r) => (first = r));
    const v = t > 0 ? view(...b, (r) => (second = r)) : u;
    for (const k of PARTS) to[k] = lerp(u[k], v[k], t);
    to.dist = u.dist * Math.pow(v.dist / u.dist, t);
    /* a long way between two close views is made higher up */
    const gap = Math.hypot(u.x - v.x, u.z - v.z) / Math.max(u.dist, v.dist);
    to.dist *= 1 + Math.sin(Math.PI * t) * Math.min(1.1, Math.max(0, gap - 0.35) * 0.8);
    const share = (k) => (a[0][k] ? 1 - t : 0) + (b[0][k] ? t : 0);
    return {
      /* the train that is followed is in place before we reach it, and runs on once we leave it */
      riding: t > 0.25 ? second : first,
      part: { rail: share('rail'), herd: share('herd'), tag: a[0].tagged ? smooth(0.25, 0.45, a[1]) * (1 - smooth(0, 0.35, t)) : 0 },
    };
  }
  return { aim, at, oakTall };
}
