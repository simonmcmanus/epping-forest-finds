/* Where the camera goes for each stop of the page's story. A `look` says what one stop sees:
   { rail, between: [station, station], back }  along a line, behind the train that is followed, or with it coming the other way (`back`)
   { rail, between, london }  the same, but it begins further back over the south end of the land, where the painted London stands in front of the line and the train comes
     out from behind it. `london`: how far through this the train is half out, where it is for a reader who wants no movement
   { ride: [look, look], rail, between, back, aboard }  the same from one look to another: out of the first, along the line and into the second.
     `aboard`: behind the train from the start, whichever of the two that is at
   { mark: id, scale }  that landmark, so many pixels to a map unit: its foot in the middle of the foot of what is clear, and grown to fill the height of that
   { towns: [slug] } or { box: [west, south, east, north] } or {}  those towns, that ground or all of it, fitted
   { app: slug }  that town as the app's own map begins with it, or with "" all of the forest as it does
   { veterans: true, lit }  all of the walk round the trees that the page introduces, from above, with every one of them. `lit`: the one that the card tells of, which has its tag up, or -1
   { found: 'all' or 'one', train }  the station where that train waits with the tagged trees round it (`host.finds`), each under a sign, or only the one that has been looked up
   { tagged: true, tall }  that tree, from where it takes that share of the clear height, with its tag up. With `train` one waits for the reader meanwhile
   { herd: true }  the nearest herd
   { herd: true, along: u }  the walk to it, from 0, where the search ended, to 1, at the herd with the tagged tree beside it. With `yaw` and `pitch` where it wants others for the end
   { herd: true, hunt: { pitch, share, out, known, picked, all } }  the herds are searched for (hunt.js): from over all of the forest, as the look `out` has it, to all of the way to the
     nearest, fitted. `known`: they have been found, each with its sign, and `picked`: the nearest is the one. `all`: there is no movement, and it stays over all of the forest
   { walk: i }  that walk on the land, with its pin, fitted, but no nearer than shows what is round it. One that has `stops` is fitted closely with all of them, each building among those as large
     as it is drawn there, and is gone to straight from the walk before it. Its `yaw` is [from, to]: it is seen from where between those it comes nearest
   { box, trace: k }  that ground with the walk to its landmarks (`sights.json`), which has come to the first of them at 1 and to the second at 2. A { mark } has it too
   each with `yaw`, `pitch`, `dist` and `share` where it wants its own, and `train`: [line, station] where one waits. A place on the way between two stops is
   `mix`: [[look, how far through it, insets], [look, …], how far from the first to the second]. */
import { TAGGED, YAW } from '../constants.js';
import { S } from '../settings.js';
import { measured, shapeSheet, spread } from '../shaped.js';
import { FULL, view as lying } from '../field.js';
import { held } from '../frontage.js';
import { PAINTED, TREE, treeSize } from '../stature.js';
import { clamp, lerp, smooth, xy } from '../util.js';
import { toLondon } from '../ends.js';
import { HALF, HIGH } from '../london.js';
import { AMONG, searched } from './hunt.js';
import { LEAST, placesOf } from './veterans.js';
import { TAKES } from './stop-pins.js';
import { SIGNS } from './signs.js';

export const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];
/* is all of the forest seen in this look? */
const PLACES = ['rail', 'ride', 'mark', 'towns', 'box', 'app', 'veterans', 'tagged', 'found', 'herd', 'walk'];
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

/* how tall the live trees are drawn from near, in map units, until a town has its own */
const FAR_OFF = 0.66;
/* The walk to the herd: the side and the tilt that it is seen from at its end, which are the tagged tree's, so that the move to that is a short one, how much of the clear part the herd and
   the tree take there, and the search that it goes on from, as the page has that */
const WALK = { yaw: -0.45, pitch: 0.4, tall: 0.55, room: 0.2, began: -0.25, search: { pitch: 0.75, share: [0.62, 0.56] } };
/* how much of the height that is clear a landmark takes */
const FILLS = 0.94;
/* a ride leaves its first look over this much of the way, and comes to its second over this much */
const LEAVES = [0, 0.32];
const COMES = [0.56, 1];
/* The followed train stops so much further up the line than the station's own place, in map units: else its last carriage would stand half behind the viaduct that it has just come
   under. North along the line is less of its way */
const PAST_ARCHES = { 'main Leytonstone': 2.3 };
/* A landmark that is told of grows between these shares of the camera's way to it: the camera is a little behind that, so it is as large as it gets before the camera is there. And where the
   followed train comes to a station with some, between these shares of the train's way */
const RISES = [0.05, 0.55];
const NEARS = [0.55, 0.85];

/* The train from London. As its stop begins it is still behind the buildings, which stand in front of where its line comes onto the land (`LONDON`), and it rolls out from
   behind them and up the line, from the first to the second of these places along it (`ROLLS`), measured from its first station on the land: from so far back that the camera,
   which comes to rest a second and a half after its stop has begun, is there before anything is seen of it. From `CLEAR` of the way through the stop all of it is out, and
   they go down. By `SETS` they are gone, and it goes on for the forest with the camera, which is behind it by `CATCHES`. As the camera comes to it, it is `IN` further
   back, past the edge of the land, where there is nothing of a train */
const FROM = 'Leyton';
const ROLLS = [12.6, -1.2];
const CLEAR = 0.39;
const SETS = 0.43;
const CATCHES = 0.84;
const IN = 20;
/* London is this wide, in map units, and all of it is seen from no nearer than this. The middle of its foot is so far from where the line leaves the land, in its own widths: to the
   right and down. St Paul's, which is solid all over, stands across the line */
const LONDON = 5.6;
const NEAREST = 30;
const BEFORE = [-0.11, 0.23];
/* this is what the train takes once it is out, in map units: across, and up the screen */
const TRAIN = [3.4, 3.4];
/* it comes up from this much of the way to it, so that it stands there before the camera does */
const COMES_UP = 0.25;

/* the page leans over to its next stop by less than this much of the way (LEAN, assets/home/story.js), and is on its way there from then on */
export const LEANS = 0.12;

/* a walk is seen from no nearer than has this much of the land across the clear part of the screen: 1.05 km */
const ROUND = 9.45;
/* All of the way to it from the station stays in the picture with the walk where that is seen from no more than so much further off for it */

/* Where a train waits on a small screen, the landmarks of that ground are as tall as this, and those that are lower in life a little lower, but none takes more than
   this share of the height that is clear */
const KNOWN = 84;
const MOST = 0.36;
const SMALL = 500;
/* The buildings that a walk stops at are as tall as this where it is seen by itself, [phone, wider], those that are lower in life a little lower, none is wider than this, and none takes more than
   this share of the height that is clear */
const CALLED_AT = [44, 64];
const ACROSS = [56, 84];
const MODEST = 0.16;
/* With less than this of the screen's height for the walk they stay as they are, and its pins have the room */
const LOW = 150;
/* Its ways to look are tried so far apart, and one that is so much further off is as good if it is a unit of turning nearer to the map's usual one */
const TRIES = 0.2;
const TURNED = 0.12;
/* A way to look that has a building of the walk end on, and so narrower than this on the screen, is only taken where every other is that much further off */
const NARROW = 28;
const END_ON = 0.25;
/* the sign of a tagged tree stands so high over its foot, in map units */
export const OVER_TREES = 1.2;
/* what the station takes there with its train, in pixels, and at Loughton, where the trees round it are what there is to see, it has this share of that */
const STATION = [44, 96];
const BESIDE = 0.4;

export function stops({ W, size, phone, tilt, fit, cam, insets: room, within, everything, whole, walk, veterans = [], finds = [], hunt = () => null, traced = () => null, far = () => Infinity, shaped = () => null, tall: standing = () => 0, arrived, calm = () => false }) {
  const at = xy(TAGGED.lon, TAGGED.lat);
  /* how tall the tagged tree is: those round it are larger until its town's own have come */
  let ends = false;
  const grown = (town) => lerp(treeSize(PAINTED[phone() ? 0 : 1].trees), TREE, smooth(0, 1, ends ? 1 : arrived(town) || 0));
  const home = W.townOf(at);
  const oakTall = () => TAGGED.over * grown(home);
  /* as it is drawn from near: until the town's own trees have come it is that much lower than `oakTall` has it. Where the reader has walked to it the camera is aimed by this, so
     that all of its crown is in the picture, and no closer */
  const stood = () => TAGGED.over * lerp(FAR_OFF, TREE, smooth(0, 1, ends ? 1 : arrived(home) || 0));
  /* from how far off a tree that is `H` tall takes `share` of the clear height, and how far behind its trunk the ground is that is then in the middle of that */
  function facing(H, share, pitch, insets) {
    const back = (H * 0.44) / Math.tan(pitch);
    const { top = 0, bottom = 0 } = insets || {};
    const { h } = size();
    return { back, dist: (H * h) / (2 * Math.tan((cam.fov * Math.PI) / 360) * (h - top - bottom) * share) + back * Math.cos(pitch) };
  }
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
      .map((s) => ({ ...s, d: s.d - (PAST_ARCHES[`${r.n} ${s.n}`] || 0) }))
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
  const met = placesOf(veterans);
  /* The herds, the nearest first (`far`). Before it is known how far they are, one that stands where its collars are comes before one whose pasture is off this land, then the
     one with the most collars, and with no collars the one with the most cows and the largest field. Every frame asks for them, so they are only sorted again once others are there */
  let grazing = null;
  let sorted = [];
  function herds() {
    const there = W.herds;
    if (!grazing || grazing.length !== there.length || grazing.some(([h, going, off], i) => h !== there[i] || going !== !!h.going || off !== far(h))) {
      grazing = there.map((h) => [h, !!h.going, far(h)]);
      sorted = there.filter((h) => !h.going).sort((a, b) => !!b.made - !!a.made || far(a) - far(b) || !!a.field?.at - !!b.field?.at || b.serials.length - a.serials.length || b.spots.length - a.spots.length || b.reach.length - a.reach.length);
    }
    return sorted;
  }
  const herd = () => herds()[0];

  /* a pixel of the screen from as far off as 1, and the corners of a mark that is so many of them large, whose middle is so many to the right of a place and below it */
  const pixel = () => (2 * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
  const marker = (yaw, pitch, unit) => (at, wide, [x, y] = [0, 0], high = wide) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const [right, up] = [(x + (a * wide) / 2) * unit, (((b * high) / 2 - y) * unit) / Math.sin(pitch)];
    return [at[0] + Math.cos(yaw) * right - Math.sin(yaw) * up, 0, at[1] - Math.sin(yaw) * right - Math.cos(yaw) * up];
  });

  /* and those of a landmark that is so many pixels tall, which leans back towards us as all of them do (`crown`, map.js) */
  const painted = (yaw, pitch, unit) => (at, px, over = 0) => {
    const l = Math.hypot(0.55 * Math.cos(pitch) + 0.45, 0.55 * Math.sin(pitch));
    const [up, back] = [(0.55 * Math.cos(pitch) + 0.45) / l, (0.55 * Math.sin(pitch)) / l];
    return [0, px * unit + over].flatMap((tall) => [-0.4, 0.4].map((side) => {
      const right = side * px * unit;
      return [at[0] + Math.cos(yaw) * right - Math.sin(yaw) * back * tall, up * tall, at[1] - Math.sin(yaw) * right - Math.cos(yaw) * back * tall];
    }));
  };

  /* the landmarks that are drawn larger in this look, to be recognised, each with how many pixels tall, and if the walk's line is behind it */
  function raised(o, insets) {
    const { w, h } = size();
    const called = 'walk' in o && !o.train ? (walk(o.walk)?.stops || []).flatMap(({ m }) => m || []) : [];
    if (called.length) {
      const { top: over = 0, bottom: under = 0 } = insets || {};
      if (h - over - under < LOW) return [];
      const by = phone() ? 0 : 1;
      const px = Math.min(CALLED_AT[by], (h - over - under) * MODEST);
      return called.map((m) => {
        const wide = shapeSheet(m) ? measured(m).wide : m.W / m.H;
        return { m, wide, px: Math.min(px * Math.sqrt(m.H / Math.max(...called.map((v) => v.H))), ACROSS[by] / wide), over: true };
      });
    }
    if (!o.box || !o.train || Math.min(w, h) >= SMALL) return [];
    const { top = 0, bottom = 0 } = insets || {};
    const most = Math.min(KNOWN, (h - top - bottom) * MOST);
    const [[l, foot], [r, head]] = [xy(o.box[0], o.box[1]), xy(o.box[2], o.box[3])];
    const marks = W.marks.filter(({ p }) => p[0] > l && p[0] < r && p[1] > head && p[1] < foot);
    return marks.map((m) => ({ m, px: most * Math.sqrt(m.H / Math.max(...marks.map((v) => v.H))), over: 'trace' in o }));
  }
  /* those of two looks with `t` of the way from one to the other gone, or of a ride, each with how much of its growth it has (`share`) */
  function growing([a, b, t]) {
    const of = ([o, k, insets], share) => {
      const [look, by] = o.ride ? [o.ride[1], smooth(...NEARS, k)] : [o, 1];
      return by * share > 0 ? raised(look, insets).map((v) => ({ ...v, share: by * share })) : [];
    };
    const all = [...of(a, t < 0.5 ? 1 : 0), ...of(b, smooth(...RISES, t))];
    return all.filter((v) => all.every((w) => w.m !== v.m || w === v || w.share < v.share || (w.share === v.share && all.indexOf(w) > all.indexOf(v))));
  }
  /* and the one that is shown */
  function shown(u, v, t) {
    const own = t < 0.15 && u.star;
    const share = u.star?.m === v.star?.m ? 1 : smooth(...RISES, t);
    if (v.star && share > 0 && !(own && u.star.m !== v.star.m)) return { ...v.star, share };
    return own ? { ...own, share: 1 } : null;
  }
  /* the tagged trees in the same way, each as tall as its sign is over it, with a little room */
  const found = finds.map((at) => ({ p: xy(...at), stand: xy(...at) }));
  const signed = () => found.map((m) => ({ m, px: SIGNS[phone() ? 0 : 1] + 10, up: OVER_TREES }));
  /* the station where a train waits, with those */
  function halt(o, marks, yaw, pitch, share) {
    const { p } = line(o.train[0]).all.find((s) => s.n === o.train[1]);
    let v = { dist: 100 };
    for (let i = 0; i < 5; i++) {
      const [mark, tall] = [marker, painted].map((make) => make(yaw, pitch, v.dist * pixel()));
      v = fit([...mark(p, STATION[0], [0, 0], STATION[1] * (o.found ? BESIDE : 1)), ...marks.flatMap(({ m, px, up }) => [m.p, m.stand].flatMap((at) => tall(at, px, up)))], yaw, pitch, share);
    }
    return v;
  }

  /* A walk with its stops, which keep their size on the screen, as the buildings among those do (`marks`, `raised`): how much of the land that takes is known once it is
     known how far off it is seen from */
  function round({ runs, stops: calls = [] }, marks, yaw, pitch, share) {
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = room() || {};
    const px = pixel();
    const least = calls.length ? 0 : ROUND / Math.min(w - left - right, h - top - bottom) / px;
    /* the outermost points of its way are enough to go by */
    const way = Array.from({ length: 24 }, (_, i) => {
      const [c, s] = [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)];
      const [x, y] = runs.flat().reduce((a, b) => (b[0] * c + b[1] * s > a[0] * c + a[1] * s ? b : a));
      return [x, 0, y];
    });
    let v = { dist: least || 60 };
    let narrow = Infinity;
    for (let i = 0; i < 4; i++) {
      const mark = marker(yaw, pitch, v.dist * px);
      narrow = Infinity;
      const called = calls.flatMap(({ at, m }) => {
        const { px: raisedTo = 0, wide = 1 } = marks.find((o) => o.m === m) || {};
        const unit = v.dist * px;
        /* from near it may be larger by itself */
        const tall = m && raisedTo ? Math.max(raisedTo, (standing(m, 1 / unit) * (m.scale || 1) * (shapeSheet(m) ? measured(m).size : 1)) / unit) : 0;
        /* a station is beside its line, and the further off that the larger it is (`growing`, map.js) */
        const off = m?.k === 'station' && m.hold ? held(m.hold, tall * unit, 1 / unit) : [0, 0];
        const foot = m && m.p.map((n, k) => n + off[k]);
        /* seen from above it stands less high, and its own ground reaches towards us and away */
        const { across, near } = m && shapeSheet(m) ? spread(m, yaw) : { across: wide, near: 0 };
        const [up, deep] = [tall * Math.cos(pitch), near * tall * Math.sin(pitch)];
        if (tall) narrow = Math.min(narrow, across * tall);
        return [...mark(foot || at, TAKES[0], [0, -up - TAKES[1] / 2], TAKES[1]), ...(tall ? mark(foot, across * tall, [0, -up / 2], up + deep) : [])];
      });
      v = fit([...way, ...called], yaw, pitch, share);
      v.dist = Math.max(v.dist, least);
    }
    return { ...v, narrow };
  }

  /* the same from where it comes nearest, as it lies across the clear part or up it */
  function nearest(route, marks, [from, to], pitch, share) {
    const n = Math.round((to - from) / TRIES);
    const found = Array.from({ length: n + 1 }, (_, i) => round(route, marks, lerp(from, to, i / n), pitch, share));
    const far1 = (v) => v.dist * (1 + TURNED * Math.abs(v.yaw - YAW)) * (v.narrow < NARROW ? 1 + END_ON : 1);
    const { narrow, ...best } = found.reduce((a, b) => (far1(b) < far1(a) ? b : a));
    return best;
  }

  /* A landmark is seen from where its foot is in the middle of the foot of the clear part, and is nearly as tall there (`tall`, in map units) as that is high.
     It leans back towards us as all the paintings do (`crown`, map.js) */
  function show(o, insets, eye) {
    const m = W.marks.find((v) => v.id === o.mark);
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = insets || {};
    const high = Math.max(80, h - top - bottom - 16);
    const f = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const [sin, cos] = [Math.sin(o.pitch), Math.cos(o.pitch)];
    const dist = f / o.scale;
    const behind = (px) => (px * dist) / (f * sin + px * cos);
    /* its 3D shape stands on the land on all of its own ground: that and its whole height fit, with its near side at the foot of what is clear */
    const shape = shaped(m, o.yaw);
    if (shape) {
      const front = behind(high / 2);
      const [across, near] = [shape.across / 2, shape.near / 2];
      /* so large all of its corners are in there */
      const fits = (tall) => [-near, near].every((side) => [0, shape.high].every((up) => {
        const [by, y] = [front + (side - near) * tall, up * tall];
        const px = f / (dist - by * cos - y * sin);
        return (y * cos - by * sin) * px <= (FILLS - 0.5) * high && across * tall * px <= (FILLS * (w - left - right)) / 2;
      }));
      let [tall, over] = [0, dist];
      for (let i = 0; i < 24; i++) {
        const half = (tall + over) / 2;
        if (fits(half)) tall = half;
        else over = half;
      }
      const back = front - near * tall;
      return eye(m.p[0] - Math.sin(o.yaw) * back, m.p[1] - Math.cos(o.yaw) * back, { dist, star: { m, tall } });
    }
    const back = behind(high / 2);
    const [up, near] = [0.55 + 0.45 * cos, 0.45 * sin].map((v) => v / Math.hypot(0.55 + 0.45 * cos, 0.45 * sin));
    const tall = (FILLS * high * (dist - back * cos)) / (f * up + (FILLS - 0.5) * high * near);
    return eye(m.p[0] - Math.sin(o.yaw) * back, m.p[1] - Math.cos(o.yaw) * back, { dist, star: { m, tall } });
  }

  /* The south end of the land, with London across the line there and room above it for the train that has come out, all of it clear. Gives London's place as well (`at`, london.js) */
  const arrivals = new Map();
  function arrival(o, insets) {
    const { w, h } = size();
    const key = JSON.stringify([insets, w, h, o.pitch]);
    if (arrivals.has(key)) return arrivals.get(key);
    if (arrivals.size > 20) arrivals.clear();
    const { r, all } = line(o.rail);
    const [end] = toLondon(W);
    const out = W.where(r, all.find((s) => s.n === FROM).d + ROLLS[1]);
    const place = marker(YAW, o.pitch, 1);
    const [a, b] = place(end, 0, BEFORE.map((share) => share * LONDON));
    const base = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
    const wanted = [...place(out, ...[TRAIN[0], undefined, TRAIN[1]]), ...place(base, 2 * HALF * LONDON, [0, (-HIGH * LONDON) / 2], HIGH * LONDON)];
    const v = within(insets, () => fit(wanted, YAW, o.pitch, [0.96, 0.94]));
    const dist = Math.max(v.dist, NEAREST);
    const found = { ...v, dist, rail: 1, london: { base, width: LONDON / pixel() / dist, dist } };
    arrivals.set(key, found);
    return found;
  }

  /* `t` of the way from one view to another. `rail` and `stand`: how much of the way in it is to a train that is followed, and to one that waits. `near`: and to a herd */
  const between = (u, v, t) => ({
    ...Object.fromEntries([...PARTS, 'rail', 'stand', 'near'].map((p) => [p, lerp(u[p] || 0, v[p] || 0, t)])),
    dist: u.dist * Math.pow(v.dist / u.dist, t),
  });

  /* where the train from London is, `s` of the way through its stop: evenly out from behind it, and from there on without a jerk to its last station, `b` */
  function rolls(a, b, s) {
    const way = Math.sign(a - b);
    const [from, out] = ROLLS.map((far) => a + way * far);
    const pace = (out - from) / CLEAR;
    if (s <= SETS) return from + pace * s;
    const [u, long, begins] = [(s - SETS) / (1 - SETS), 1 - SETS, from + pace * SETS];
    return lerp(begins, b, u * u * (3 - 2 * u)) + pace * long * u * (1 - u) ** 2;
  }

  /* one stop's view, `k` of the way through it. `ride` is told of the train to follow */
  function view(o, k, insets, ride) {
    if ('trace' in o) {
      const { trace, ...rest } = o;
      const seen = view(rest, k, insets, ride);
      /* its line goes on behind the landmark that it has come to */
      return { ...seen, ...(seen.star ? { star: { ...seen.star, over: true } } : {}), trail: traced(trace) };
    }
    const eye = (x, z, more) => ({ x, z, dist: o.dist, yaw: o.yaw ?? YAW, pitch: o.pitch, free: 1, stand: o.train ? 1 : 0, ...more });
    if (o.train) {
      const { r, all } = line(o.train[0]);
      ride?.({ r, d: all.find((s) => s.n === o.train[1]).d });
    }
    if (o.ride) {
      const { ride: [from, into], ...rail } = o;
      return between(between(view(from, 0, insets), view(rail, k, insets, ride), o.aboard && !o.back ? 1 : smooth(...LEAVES, k)), view(into, 0, insets), o.aboard && o.back ? 0 : smooth(...COMES, k));
    }
    if (o.mark) return show(o, insets, eye);
    if (o.london) {
      const s = calm() ? o.london : k;
      const { r, all } = line(o.rail);
      const [a, b] = [FROM, o.between[1]].map((n) => all.find((v) => v.n === n).d);
      const d = rolls(a, b, s);
      const { london: _, ...rail } = o;
      const by = view({ ...rail, at: d, past: FROM }, k, insets, ride);
      const { london, ...from } = arrival(o, insets);
      return { ...between(from, by, smooth(SETS, CATCHES, s)), london: { at: london, on: s < CLEAR } };
    }
    if (o.rail) {
      const { r, all } = line(o.rail);
      const [a, b] = o.between.map((n) => all.find((s) => s.n === n).d);
      const d = o.at ?? lerp(a, b, k);
      const way = Math.sign(b - a);
      const [p, q, s] = [W.where(r, d), W.where(r, d + way * 14), W.where(r, d - way * 6)];
      const l = Math.hypot(q[0] - s[0], q[1] - s[1]) || 1;
      const goes = o.back ? -way : way;
      ride?.({ r, d, way: goes, next: (goes > 0 ? all : [...all].reverse()).find((v) => v.n !== o.past && (v.d - d) * goes > -0.8)?.n });
      return eye(p[0], p[1], { rail: 1, yaw: Array.isArray(o.yaw) ? lerp(o.yaw[0], o.yaw[1], k) : Math.atan2(-(q[0] - s[0]) / l, -(q[1] - s[1]) / l) * 0.75 + (o.yaw || 0) });
    }
    if (o.tagged) {
      const { back, dist } = facing(herd()?.made ? stood() : oakTall(), o.tall, o.pitch, insets);
      return eye(at[0] - Math.sin(o.yaw) * back, at[1] - Math.cos(o.yaw) * back, { dist });
    }
    if (o.herd) {
      const h = herd();
      if (o.hunt) return hunted(o, k, insets, h, h && hunt(h));
      if (!h) return eye(...at);
      if (o.along !== undefined) {
        const found = hunt(h);
        /* before the way has come, or where it never does, it is there already */
        return found ? walked_to(o, insets, h, found) : beside(o, insets, h);
      }
      const from = (h.from ||= overHerd(W, h, o.yaw));
      return eye(from.x, from.z, { yaw: from.yaw + lerp(-0.12, 0.12, k), near: 1 });
    }
    const walked = 'walk' in o && walk(o.walk);
    /* with none of it on the land, all of the forest */
    if ('walk' in o && !walked) return view({}, k, insets);
    const { w, h } = size();
    const marks = o.found ? signed() : raised(o, insets);
    const key = JSON.stringify([{ ...o, lit: undefined, found: !!o.found },!!o.veterans && !!walk(AMONG), insets, w, h]);
    if (!framings.has(key)) {
      if (framings.size > 60) framings.clear();
      const found = within(insets, () => ('app' in o ? () => (o.app ? lowered(whole(o.app)) : whole('')) : walked ? (Array.isArray(o.yaw) ? nearest : round).bind(null, walked, marks) : o.veterans ? meets : marks.length ? halt.bind(null, o, marks) : fit.bind(null, sights(o)))(o.yaw ?? YAW, o.pitch ?? tilt(), o.share ?? (phone() ? [0.98, 0.97] : [0.94, 0.95])));
      framings.set(key, { ...found, stand: o.train ? 1 : 0 });
    }
    return framings.get(key);
  }

  /* All of the walk by the veteran trees with every one of them at its height, however far that is from: by the trees alone until the page has its line, and with none of
     them on the page the woods round the tagged tree are there to be seen */
  function meets(yaw, pitch, share) {
    const ground = [...(walk(AMONG)?.runs.flat() || []), ...(met.length ? met : [at])].map(([x, y]) => [x, 0, y]);
    const { dist } = fit(ground, yaw, pitch, share);
    const tall = LEAST[phone() ? 0 : 1] * dist * pixel();
    return fit([...ground, ...met.map(([x, y]) => [x, tall, y])], yaw, pitch, share);
  }

  /* The end of the walk to the nearest herd, `h`: with that and the tagged tree beside it in view, aimed behind their feet, as at the tree, so that they stand in the middle of the clear part and not above
     it, and from far enough off that all of them are within its sides */
  function beside(o, insets, h) {
    const yaw = o.yaw ?? WALK.yaw,
      pitch = o.pitch ?? WALK.pitch;
    const { back, dist } = facing(stood(), WALK.tall, pitch, insets);
    const [right, ahead] = [[Math.cos(yaw), -Math.sin(yaw)], [Math.sin(yaw), Math.cos(yaw)]];
    const across = [...h.spots.map((s) => s.at), at].map(([x, y]) => [x * right[0] + y * right[1], x * ahead[0] + y * ahead[1]]);
    const [side, deep] = [0, 1].map((k) => (Math.min(...across.map((p) => p[k])) + Math.max(...across.map((p) => p[k]))) / 2);
    const half = Math.max(...across.map((p) => Math.abs(p[0] - side))) + WALK.room;
    const { w, h: high } = size();
    const wide = w - (insets?.left || 0) - (insets?.right || 0);
    return {
      x: side * right[0] + (deep - back) * ahead[0],
      z: side * right[1] + (deep - back) * ahead[1],
      dist: Math.max(dist, (half * high) / (Math.tan((cam.fov * Math.PI) / 360) * wide)),
      yaw, pitch, free: 1, stand: 0, near: 1,
    };
  }

  /* The walk to it, `along` of the way from 0 to 1. It begins as the search ended, with all of the way in view, comes in to where the way sets out and
     goes along it, and ends with the herd and the tagged tree beside it in view */
  function walked_to(o, insets, h, found) {
    const u = clamp(o.along, 0, 1);
    const end = beside(o, insets, h);
    const began = hunted({ yaw: WALK.began, hunt: { ...WALK.search, known: true, picked: true } }, 1, insets, h, found);
    const line = found.route.runs.flat();
    let left = found.route.long * smooth(0, 1, u);
    let i = 1;
    for (; i < line.length - 1; i++) {
      const step = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      if (step >= left) break;
      left -= step;
    }
    const step = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]) || 1;
    const on = [0, 1].map((k) => lerp(line[i - 1][k], line[i][k], clamp(left / step, 0, 1)));
    const [leaves, comes, turns] = [smooth(0, 0.3, u), smooth(0.7, 1, u), smooth(0, 0.5, u)];
    return {
      x: lerp(lerp(began.x, on[0], leaves), end.x, comes),
      z: lerp(lerp(began.z, on[1], leaves), end.z, comes),
      /* it comes in quickly at first, by equal shares of how far off it is */
      dist: began.dist * (end.dist / began.dist) ** smooth(0, 1, u),
      yaw: lerp(began.yaw, end.yaw, turns),
      pitch: lerp(began.pitch ?? WALK.search.pitch, end.pitch, turns),
      free: 1,
      stand: 0,
      near: 1,
      search: { known: true, picked: true, near: 1 },
      trail: { id: found.id, head: found.route.long },
    };
  }

  /* The herds are searched for from over all of the forest. The way to the nearest, `h`, is drawn, and the camera comes in with it until it has all of that and the herd in view. With
     no movement wanted, or no way to any, it stays where it is */
  function hunted(o, k, insets, h, found) {
    const { out = {}, known, picked, all, pitch, share } = o.hunt;
    const still = calm() || all;
    const from = view(out, 0, insets);
    const search = { known: !!known || still, picked: !!found && (!!picked || still), near: 0 };
    if (!found) return { ...from, near: 0, search };
    const { id, route } = found;
    const { head, near, seen } = searched(k, route.long);
    if (still) return { ...from, near: seen, search, trail: { id, head: route.long } };
    const { w, h: high } = size();
    const { yaw } = (h.from ||= overHerd(W, h, o.yaw));
    const key = JSON.stringify([insets, w, high, yaw, pitch, share]);
    route.whole ||= new Map();
    if (!route.whole.has(key)) {
      if (route.whole.size > 20) route.whole.clear();
      const ends = [...route.runs.flat().filter((_, i) => i % 4 === 0), route.runs.at(-1).at(-1), ...h.spots.map((s) => s.at)].map(([x, y]) => [x, 0, y]);
      route.whole.set(key, { ...within(insets, () => fit(ends, yaw, pitch, share)) });
    }
    return { ...between(from, route.whole.get(key), near), near: seen, search: { ...search, near }, trail: { id, head } };
  }

  /* In the app a town stands raised by itself, and here it lies in the forest: the eye is that much lower, so that the town is in the same place on the screen */
  function lowered(v) {
    const out = S.lift / Math.tan(v.pitch);
    return { ...v, x: v.x + Math.sin(v.yaw) * out, z: v.z + Math.cos(v.yaw) * out, dist: v.dist - S.lift / Math.sin(v.pitch) };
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

  /* The views that a look comes to rest at, and some of those that it goes through on the way, each with the look it is of and its insets: what is near there is known before the camera
     comes (near.js). As they are once the towns' own trees have come */
  function rests(o, insets) {
    if (o.ride) return [...rests(o.ride[0], insets), ...[0.3, 0.5, 0.7].map((k) => ({ look: o, insets, ...view(o, k, insets) })), ...rests(o.ride[1], insets)];
    ends = true;
    try {
      const at = (look, k) => ({ look, insets, ...view(look, k, insets), raised: raised(look, insets) });
      if (o.rail) return [0.05, 0.5, 0.75, 1].map((k) => at(o, k));
      if (o.hunt) return [at({ ...o, hunt: { ...o.hunt, known: true, picked: true } }, 0), at({ ...o, hunt: { ...o.hunt, known: true, picked: true } }, 1)];
      return [at(o, 1)];
    } finally {
      ends = false;
    }
  }

  /* Sets `to` to the view at `mix`. Gives the train that is to be there, how much of the way in it is to the train,
     the cows and the tag, which are drawn larger there, and the landmarks that are to be shown, each with how much larger it is by now */
  function aim(to, [a, b, t]) {
    let first = null;
    let second = null;
    const u = view(...a, (r) => (first = r), false);
    const v = t > 0 ? view(...b, (r) => (second = r), false) : u;
    const { rail, stand, near, ...way } = between(u, v, t);
    Object.assign(to, way);
    /* From over the station and the trees round it the camera goes straight over to the tagged one: it comes in as it goes there, so that the tree comes to its place on the
       screen without a way round */
    if (b[0].tagged && a[0].found && u.dist > v.dist) {
      const s = (way.dist - v.dist) / (u.dist - v.dist);
      Object.assign(to, { x: lerp(v.x, u.x, s), z: lerp(v.z, u.z, s) });
    }
    /* it is still past the edge of the land as the camera comes to it */
    if (b[0].london && t > 0 && second) second.d -= second.way * IN * (1 - t);
    /* a long way between two close views is made higher up. From one walk to the next it goes straight there */
    const walks = [a, b].every(([o]) => ('walk' in o && !o.train) || o.veterans);
    const gap = walks ? 0 : Math.hypot(u.x - v.x, u.z - v.z) / Math.max(u.dist, v.dist);
    to.dist *= 1 + Math.sin(Math.PI * t) * Math.min(1.1, Math.max(0, gap - 0.35) * 0.8);
    const share = (k) => (a[0][k] ? 1 - t : 0) + (b[0][k] ? t : 0);
    const [here, there] = [t < 0.5 ? a : b, t < LEANS ? u : v];
    return {
      raised: growing([a, b, t]),
      /* the way to the cows is there from when the camera sets off for that until it is well on its way to something else, and that to Woodford's landmarks until the train is to leave */
      trail: there.trail || (t < 0.6 && !b[0].ride && u.trail) || null,
      /* and so is what the search has found: { known, picked }, and how much of the way in to the nearest the camera is (`near`) */
      search: there.search || (t < 0.6 && u.search) || null,
      /* the train that is followed is in place before we reach it, and runs on once we leave it. One that rides is where the ride has it from the start */
      riding: (t && b[0].ride) || t > (b[0].london ? 0.5 : 0.25) ? second : first,
      /* the place of London, and whether it is there, from when the camera is well on its way to it until it leaves */
      london: (t < LEANS ? u.london : t > COMES_UP && v.london) || null,
      star: shown(u, v, t),
      part: { rail, stand, herd: near, glade: Math.max(share('tagged'), share('veterans'), (a[0].along === undefined ? 0 : 1 - t) + (b[0].along === undefined ? 0 : t)), met: here[0].veterans ? { on: here[0].lit ?? -1, share: smooth(0.5, 1, t < 0.5 ? 1 - t : t) } : null, tag: a[0].tagged ? 1 - smooth(0, 0.35, t) : b[0].tagged ? smooth(0.6, 0.9, t) : 0 },
      /* the signs of the tagged trees come up once the camera is nearly there, and go as it leaves. `one`: only that which has been looked up */
      finds: a[0].found ? { one: a[0].found === 'one', share: 1 - smooth(0.2, 0.55, t) } : b[0].found && t > 0.8 ? { one: b[0].found === 'one', share: 1 } : null,
    };
  }
  return { aim, at, herd, herds, last, rests, oakTall, stood, view };
}
