/* Where the camera goes for each stop of the page's story. A `look` says what one stop sees:
   { rail, between: [station, station], back }  along a line, behind the train that is followed, or with it coming the other way (`back`)
   { ride: [look, look], rail, between, back, aboard }  the same from one look to another: out of the first, along the line and into the second.
     `aboard`: behind the train from the start
   { mark: id, scale }  that landmark, so many pixels to a map unit: its foot in the middle of the foot of what is clear, and grown to fill the height of that
   { towns: [slug] } or { box: [west, south, east, north] } or {}  those towns, that ground or all of it, fitted
   { app: slug }  that town as the app's own map begins with it, or with "" all of the forest as it does
   { path: [[lon, lat]], yaw: [from, to], dist: [phone, wider] }  on a way over the land, at one pace
   { tagged: true, tall }  the tagged tree, come nearer to until it takes that share of the clear height
   { herd: true }  the herd with the most collars
   { walk: i }  that walk on the land, with its badge and pins, fitted, but no nearer than shows what is round it
   each with `yaw`, `pitch`, `dist` and `share` where it wants its own, and `train`: [line, station] where one waits. A place on the way between two stops is
   `mix`: [[look, how far through it, insets], [look, …], how far from the first to the second]. */
import { TAGGED, YAW } from '../constants.js';
import { FULL, view as lying } from '../field.js';
import { PAINTED, TREE, treeSize } from '../stature.js';
import { clamp, lerp, smooth, xy } from '../util.js';
import { badgeOver } from './walk-lines.js';
import { PIN, SIGN } from './walks.js';

export const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];
/* is all of the forest seen in this look? */
const PLACES = ['rail', 'ride', 'mark', 'towns', 'box', 'app', 'path', 'tagged', 'herd', 'walk'];
export const overAll = (look) => !PLACES.some((key) => key in look);

/* A herd is seen from near here, so its cows stand about over all of its field that is in view: no further than this from
   the middle of it, across and up the view. Those that are there from far off, where they are large, keep to where there is
   room for that. Each is as far from the others as can be, as the view has it: there is more room up it than across. No more
   of them come than can stand a cow's length apart */
const WINDOW = [2.4, 3];
const LITTLE = 0.3;
const LENGTH = 0.9;
export function apart(h) {
  const f = h.field;
  const mid = lying(...h.q);
  const least = 1 + LITTLE * h.size * (FULL - 1);
  const cell = (x, y) => Math.floor((y - f.y) / f.cell) * f.w + Math.floor((x - f.x) / f.cell);
  const place = (k) => [f.x + ((k % f.w) + 0.5) * f.cell, f.y + (Math.floor(k / f.w) + 0.5) * f.cell];
  /* all of the open ground they can walk to from where they stand */
  const open = new Set([cell(...h.q)]);
  for (const k of open)
    for (const [n, side] of [[k - 1, k % f.w > 0], [k + 1, k % f.w < f.w - 1], [k - f.w, true], [k + f.w, true]]) {
      if (!side || !(f.room[n] >= least)) continue;
      const v = lying(...place(n));
      if (Math.abs(v[0] - mid[0]) < WINDOW[0] && Math.abs(v[1] - mid[1]) < WINDOW[1]) open.add(n);
    }
  const spots = [];
  const furthest = (from) => {
    const gap = (at) => {
      const v = lying(...at);
      return Math.min(...spots.map((o) => Math.hypot(o.v[0] - v[0], (o.v[1] - v[1]) * 2)));
    };
    return from.map((at) => ({ at, v: lying(...at), gap: spots.length ? gap(at) : -Math.hypot(at[0] - h.q[0], at[1] - h.q[1]) })).reduce((a, b) => (b.gap > a.gap ? b : a));
  };
  const reach = [...open].map(place);
  for (const { share } of h.spots) {
    const spot = furthest(share < 1 ? reach : h.reach);
    if (share < 1 && spot.gap < LENGTH) break;
    spots.push({ ...spot, share });
  }
  return Object.assign(h, { spots, reach, ok: (x, y) => open.has(cell(x, y)), sight: reach.filter((_, i) => i % 3 === 0).map((q) => lying(...q)) });
}
/* Where to look at a herd from: the way that has the most land in view, not far from the way the stop asks for. Where the
   land ends close in front of it we look over it, so that it stands low in the picture with its fields behind it */
const TURNS = [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3, 0.4, -0.4, 0.5, -0.5, 0.6, -0.6];
export function overHerd(W, h, wanted) {
  const at = h.spots.reduce((s, { at: p }) => [s[0] + p[0] / h.spots.length, s[1] + p[1] / h.spots.length], [0, 0]);
  /* `far` beyond it as seen from there, and `side` to the right */
  const land = (yaw, far, side) => !!W.townOf([at[0] - Math.sin(yaw) * far + Math.cos(yaw) * side, at[1] - Math.cos(yaw) * far - Math.sin(yaw) * side]);
  const seen = (yaw) => {
    let n = 0;
    for (let far = -6; far <= 12; far++) for (let side = -4; side <= 4; side++) n += land(yaw, far, side) ? 1 : 0;
    return n / 171 - Math.abs(yaw - wanted) * 0.15;
  };
  const yaw = TURNS.map((v) => wanted + v).reduce((a, b) => (seen(b) > seen(a) + 1e-6 ? b : a));
  let front = 0;
  while (front < 7 && land(yaw, -front - 0.5, 0)) front += 0.5;
  const over = (7 - front) * 0.55;
  return { x: at[0] - Math.sin(yaw) * over, z: at[1] - Math.cos(yaw) * over, yaw };
}

/* how much of the height that is clear a landmark takes */
const FILLS = 0.94;
/* a ride leaves its first look over this much of the way, and comes to its second over this much */
const LEAVES = [0, 0.32];
const COMES = [0.56, 1];

/* round each pin of a walk there is so much more room to its sides on a phone, in pixels, or its name would have to lie under its neighbours */
const NAMES = 52;
/* a walk is seen from no nearer than has this much of the land across the clear part of the screen: 1.05 km */
const ROUND = 9.45;

export function stops({ W, size, phone, tilt, fit, cam, insets: room, within, everything, whole, walk, arrived }) {
  const at = xy(TAGGED.lon, TAGGED.lat);
  /* how tall the tagged tree is from near: the trees round it are larger until its town's own have come */
  let ends = false;
  const oakTall = () => TAGGED.over * lerp(treeSize(PAINTED[phone() ? 0 : 1].trees), TREE, smooth(0, 1, ends ? 1 : arrived() || 0));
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
  const lines = new Map();
  function line(n) {
    if (!lines.has(n)) {
      const r = W.routes.find((v) => v.n === n);
      lines.set(n, { r, all: stations(r) });
    }
    return lines.get(n);
  }
  const framings = new Map();
  /* the herd with the most collars, and with no collars the one with the most cows and the largest field */
  const herd = () => W.herds.filter((h) => !h.going).sort((a, b) => b.serials.length - a.serials.length || b.spots.length - a.spots.length || b.reach.length - a.reach.length)[0];

  /* A walk with its pins and its badge, which keep their size on the screen: how much of the land they take is known once it is
     known how far off it is seen from */
  function round(o, yaw, pitch, share) {
    const { runs, pins, start } = o;
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = room() || {};
    const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / h;
    const least = ROUND / Math.min(w - left - right, h - top - bottom) / px;
    /* the outermost points of its way are enough to go by */
    const way = Array.from({ length: 24 }, (_, i) => {
      const [c, s] = [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)];
      const [x, y] = runs.flat().reduce((a, b) => (b[0] * c + b[1] * s > a[0] * c + a[1] * s ? b : a));
      return [x, 0, y];
    });
    const pin = PIN[phone() ? 1 : 0];
    const over = badgeOver(o, SIGN, pin);
    let v = { dist: least };
    for (let i = 0; i < 4; i++) {
      const unit = v.dist * px;
      /* the corners of a mark this large, whose middle is so many pixels to the right of a place and below it */
      const mark = (at, wide, [x, y] = [0, 0], high = wide) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
        const [right, up] = [(x + (a * wide) / 2) * unit, (((b * high) / 2 - y) * unit) / Math.sin(pitch)];
        return [at[0] + Math.cos(yaw) * right - Math.sin(yaw) * up, 0, at[1] - Math.sin(yaw) * right - Math.cos(yaw) * up];
      });
      v = fit([...way, ...pins.flatMap(({ at }) => mark(at, pin + (phone() ? NAMES : 0), [0, 0], pin)), ...(start ? mark(start, SIGN, over) : [])], yaw, pitch, share);
      v.dist = Math.max(v.dist, least);
    }
    return v;
  }

  /* A landmark is seen from where its foot is in the middle of the foot of the clear part, and is nearly as tall there (`tall`, in map units) as that is high.
     It leans back towards us as all the paintings do (`crown`, map.js) */
  function show(o, insets, eye) {
    const m = W.marks.find((v) => v.id === o.mark);
    const { h } = size();
    const { top = 0, bottom = 0 } = insets || {};
    const high = Math.max(80, h - top - bottom - 16);
    const f = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const [sin, cos] = [Math.sin(o.pitch), Math.cos(o.pitch)];
    const dist = f / o.scale;
    const back = ((high / 2) * dist) / (f * sin + (high / 2) * cos);
    const [up, near] = [0.55 + 0.45 * cos, 0.45 * sin].map((v) => v / Math.hypot(0.55 + 0.45 * cos, 0.45 * sin));
    const tall = (FILLS * high * (dist - back * cos)) / (f * up + (FILLS - 0.5) * high * near);
    return eye(m.p[0] - Math.sin(o.yaw) * back, m.p[1] - Math.cos(o.yaw) * back, { dist, star: { m, tall } });
  }

  /* `t` of the way from one view to another. `rail` and `stand`: how much of the way in it is to a train that is followed, and to one that waits */
  const between = (u, v, t) => ({
    ...Object.fromEntries([...PARTS, 'rail', 'stand'].map((p) => [p, lerp(u[p] || 0, v[p] || 0, t)])),
    dist: u.dist * Math.pow(v.dist / u.dist, t),
  });

  /* one stop's view, `k` of the way through it. `ride` is told of the train to follow */
  function view(o, k, insets, ride) {
    const eye = (x, z, more) => ({ x, z, dist: o.dist, yaw: o.yaw ?? YAW, pitch: o.pitch, free: 1, stand: o.train ? 1 : 0, ...more });
    if (o.train) {
      const { r, all } = line(o.train[0]);
      ride?.({ r, d: all.find((s) => s.n === o.train[1]).d });
    }
    if (o.ride) {
      const { ride: [from, into], ...rail } = o;
      return between(between(view(from, 0, insets), view(rail, k, insets, ride), o.aboard ? 1 : smooth(...LEAVES, k)), view(into, 0, insets), smooth(...COMES, k));
    }
    if (o.mark) return show(o, insets, eye);
    if (o.rail) {
      const { r, all } = line(o.rail);
      const [a, b] = o.between.map((n) => all.find((s) => s.n === n).d);
      const d = lerp(a, b, k);
      const way = Math.sign(b - a);
      const [p, q, s] = [W.where(r, d), W.where(r, d + way * 14), W.where(r, d - way * 6)];
      const l = Math.hypot(q[0] - s[0], q[1] - s[1]) || 1;
      const goes = o.back ? -way : way;
      ride?.({ r, d, way: goes, next: (goes > 0 ? all : [...all].reverse()).find((v) => (v.d - d) * goes > -0.8)?.n });
      return eye(p[0], p[1], { rail: 1, yaw: Array.isArray(o.yaw) ? lerp(o.yaw[0], o.yaw[1], k) : Math.atan2(-(q[0] - s[0]) / l, -(q[1] - s[1]) / l) * 0.75 + (o.yaw || 0) });
    }
    if (o.path) {
      const pts = o.path.map((v) => xy(...v));
      const f = k * (pts.length - 1);
      const i = clamp(Math.floor(f), 0, pts.length - 2);
      return eye(lerp(pts[i][0], pts[i + 1][0], f - i), lerp(pts[i][1], pts[i + 1][1], f - i), { dist: o.dist[phone() ? 0 : 1], yaw: lerp(o.yaw[0], o.yaw[1], k) });
    }
    if (o.tagged) {
      const e = smooth(0.05, 0.7, k);
      const H = oakTall();
      /* the ground behind the trunk that is in line with what we want in the middle */
      const back = (H * 0.44) / Math.tan(o.pitch);
      const { top = 0, bottom = 0 } = insets || {};
      const { h } = size();
      const near = (H * h) / (2 * Math.tan((cam.fov * Math.PI) / 360) * (h - top - bottom) * o.tall) + back * Math.cos(o.pitch);
      return eye(at[0] - Math.sin(o.yaw) * back, at[1] - Math.cos(o.yaw) * back, { dist: o.dist * Math.pow(near / o.dist, e) });
    }
    if (o.herd) {
      const h = herd();
      if (!h) return eye(...at);
      const from = (h.from ||= overHerd(W, h, o.yaw));
      return eye(from.x, from.z, { yaw: from.yaw + lerp(-0.12, 0.12, k) });
    }
    const walked = 'walk' in o && walk(o.walk);
    /* with none of it on the land, all of the forest */
    if ('walk' in o && !walked) return view({}, k, insets);
    const { w, h } = size();
    const key = JSON.stringify([o, insets, w, h]);
    if (!framings.has(key)) {
      if (framings.size > 60) framings.clear();
      const found = within(insets, () => ('app' in o ? () => whole(o.app) : walked ? round.bind(null, walked) : fit.bind(null, sights(o)))(o.yaw ?? YAW, o.pitch ?? tilt(), o.share ?? (phone() ? [0.98, 0.97] : [0.94, 0.95])));
      framings.set(key, { ...found, stand: o.train ? 1 : 0 });
    }
    return framings.get(key);
  }

  /* the view that a stop ends in, once the streets there have come as well */
  function last(look, insets) {
    ends = true;
    try {
      return view(look, 1, insets);
    } finally {
      ends = false;
    }
  }

  /* Sets `to` to the view at `mix`. Gives the train that is to be there, how much of the way in it is to the train,
     the cows and the tag, which are drawn larger there, and the landmark that is to be shown, which waits until we are nearly there */
  function aim(to, [a, b, t]) {
    let first = null;
    let second = null;
    const u = view(...a, (r) => (first = r));
    const v = t > 0 ? view(...b, (r) => (second = r)) : u;
    const { rail, stand, ...way } = between(u, v, t);
    Object.assign(to, way);
    /* a long way between two close views is made higher up. From one walk to another it is as long as it is on the narrow side of a phone */
    const { w, h } = size();
    const narrow = 'walk' in a[0] && 'walk' in b[0] ? Math.min(1, w / h) : 1;
    const gap = Math.hypot(u.x - v.x, u.z - v.z) / (Math.max(u.dist, v.dist) * narrow);
    to.dist *= 1 + Math.sin(Math.PI * t) * Math.min(1.1, Math.max(0, gap - 0.35) * 0.8);
    const share = (k) => (a[0][k] ? 1 - t : 0) + (b[0][k] ? t : 0);
    return {
      /* the train that is followed is in place before we reach it, and runs on once we leave it. One that rides is where the ride has it from the start */
      riding: (t && b[0].ride) || t > 0.25 ? second : first,
      star: (t > 0.85 ? v.star : t < 0.15 && u.star) || null,
      part: { rail, stand, herd: share('herd'), glade: share('tagged'), tag: a[0].tagged ? smooth(0.25, 0.45, a[1]) * (1 - smooth(0, 0.35, t)) : 0 },
    };
  }
  return { aim, at, last, oakTall, view };
}
