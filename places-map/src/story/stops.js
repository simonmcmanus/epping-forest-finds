/* Where the camera goes for each stop of the page's story. A `look` says what one stop sees:
   { rail, between: [station, station], back }  along a line, behind the train that is followed, or with it coming the other way (`back`)
   { rail, between, london }  the same, but it begins further back over the south end of the land, where the painted London stands in front of the line and the train comes
     out from behind it. `london`: how far through this the train is half out, where it is for a reader who wants no movement
   { ride: [look, look], rail, between, back, aboard }  the same from one look to another: out of the first, along the line and into the second.
     `aboard`: behind the train from the start, whichever of the two that is at
   { mark: id, scale }  that landmark, so many pixels to a map unit: its foot in the middle of the foot of what is clear, and grown to fill the height of that
   { towns: [slug] } or { box: [west, south, east, north] } or {}  those towns, that ground or all of it, fitted
   { app: slug }  that town as the app's own map begins with it, or with "" all of the forest as it does
   { veterans: [share], round, on, yaw: [from, to], tall: [phone, wider], lift, whole }  low over the woods along the walk round the trees that the page introduces, with its line as far as that,
     `round` of all of the way. It is at rest at each of these shares of that, at a tree, from where that takes `tall` of the clear height. `on`: the tree that has its tag up, or -1. `lift`: how much of the way up
     it is from there to all of the walk, seen as `whole` has it: { yaw, pitch, share }
   { tagged: true, tall }  the tagged tree, from where it takes that share of the clear height. It has its tag up from when its number has been typed in. With `train` one waits for the reader meanwhile
   { herd: true }  the nearest herd
   { herd: true, hunt: { pitch, share, out, known, picked, all } }  the herds are searched for (hunt.js): from over all of the forest, as the look `out` has it, to all of the way to the
     nearest, fitted. `known`: they have been found, each with its sign, and `picked`: the nearest is the one. `all`: there is no movement, and it stays over all of the forest
   { walk: i }  that walk on the land, with its pins, fitted, but no nearer than shows what is round it
   { box, trace: k }  that ground with the walk to its landmarks (`sights.json`), which has come to the first of them at 1 and to the second at 2. A { mark } has it too
   each with `yaw`, `pitch`, `dist` and `share` where it wants its own, and `train`: [line, station] where one waits, or [line, station, next, how far from the first to the second] for one
   that goes on meanwhile. A place on the way between two stops is
   `mix`: [[look, how far through it, insets], [look, …], how far from the first to the second]. */
import { TAGGED, YAW } from '../constants.js';
import { S } from '../settings.js';
import { FULL, view as lying } from '../field.js';
import { PAINTED, TREE, treeSize } from '../stature.js';
import { clamp, lerp, smooth, xy } from '../util.js';
import { toLondon } from '../ends.js';
import { HALF, HIGH } from '../london.js';
import { searched } from './hunt.js';
import { OVER, circuit as roundBy, placesOf } from './veterans.js';
import { BEER, CROWD, HALL, PIN, YOU } from './walks.js';

export const PARTS = ['x', 'z', 'yaw', 'pitch', 'free'];
/* is all of the forest seen in this look? */
const PLACES = ['rail', 'ride', 'mark', 'towns', 'box', 'app', 'veterans', 'tagged', 'herd', 'walk'];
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

/* Round each pin of a walk there is so much more room to its sides, in pixels, where less than `SNUG` is clear across: its name would lie on its neighbours
   or on a landmark else */
const NAMES = 52;
const SNUG = 500;
/* a walk is seen from no nearer than has this much of the land across the clear part of the screen: 1.05 km */
const ROUND = 9.45;
/* All of the way to it from the station stays in the picture with the walk where that is seen from no more than so much further off for it */
const WITH = 1.35;
/* Where a train waits on a small screen, the landmarks of that ground are as tall as this, and those that are lower in life a little lower, but none takes more than
   this share of the height that is clear */
const KNOWN = 84;
const MOST = 0.36;
const SMALL = 500;
/* what the station takes there with its train, in pixels */
const STATION = [44, 96];

/* The train to a walk that sets out from a station: the camera is near enough to that to have so much of its line before it in view, but no nearer than shows this much of the land across the
   clear part. Lower than over a walk, and turned towards having the line across the screen, by this much at most. Its name stands over the station and takes so much, in pixels: [wide, high] */
export const STRETCH = 7;
const PLATFORM = { round: 11, pitch: 0.62, turns: 0.75 };
export const NAMED = [230, 112];

export function stops({ W, size, phone, tilt, fit, cam, insets: room, within, everything, whole, walk, way = () => null, train = () => null, lead = () => 1, veterans = [], hunt = () => null, circuit = () => null, traced = () => null, far = () => Infinity, arrived, calm = () => false }) {
  const at = xy(TAGGED.lon, TAGGED.lat);
  /* how tall a tree that is met is from near: those round it are larger until its town's own have come */
  let ends = false;
  const grown = (town) => lerp(treeSize(PAINTED[phone() ? 0 : 1].trees), TREE, smooth(0, 1, ends ? 1 : arrived(town) || 0));
  const home = W.townOf(at);
  const oakTall = () => TAGGED.over * grown(home);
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
  /* all of the veteran trees are in one town */
  const theirs = W.townOf(met[0] || at);
  const metTall = () => OVER * grown(theirs);
  /* The herds, the nearest first (`far`). Before it is known how far they are, one that stands where its collars are comes before one whose pasture is off this land, then the
     one with the most collars, and with no collars the one with the most cows and the largest field. Every frame asks for them, so they are only sorted again once others are there */
  let grazing = null;
  let sorted = [];
  function herds() {
    const there = W.herds;
    if (!grazing || grazing.length !== there.length || grazing.some(([h, going, off], i) => h !== there[i] || going !== !!h.going || off !== far(h))) {
      grazing = there.map((h) => [h, !!h.going, far(h)]);
      sorted = there.filter((h) => !h.going).sort((a, b) => far(a) - far(b) || !!a.field?.at - !!b.field?.at || b.serials.length - a.serials.length || b.spots.length - a.spots.length || b.reach.length - a.reach.length);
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
  const painted = (yaw, pitch, unit) => (at, px) => {
    const l = Math.hypot(0.55 * Math.cos(pitch) + 0.45, 0.55 * Math.sin(pitch));
    const [up, back] = [(0.55 * Math.cos(pitch) + 0.45) / l, (0.55 * Math.sin(pitch)) / l];
    return [0, px * unit].flatMap((tall) => [-0.4, 0.4].map((side) => {
      const right = side * px * unit;
      return [at[0] + Math.cos(yaw) * right - Math.sin(yaw) * back * tall, up * tall, at[1] - Math.sin(yaw) * right - Math.cos(yaw) * back * tall];
    }));
  };

  /* the landmarks that are drawn larger in this look, to be recognised, each with how many pixels tall, and if the walk's line is behind it */
  function raised(o, insets) {
    const hall = 'walk' in o && walk(o.walk)?.hall;
    if (hall) return [{ m: hall, px: HALL[phone() ? 1 : 0], over: true }];
    const { w, h } = size();
    if (!o.box || !o.train || Math.min(w, h) >= SMALL) return [];
    const { top = 0, bottom = 0 } = insets || {};
    const most = Math.min(KNOWN, (h - top - bottom) * MOST);
    const [[l, foot], [r, head]] = [xy(o.box[0], o.box[1]), xy(o.box[2], o.box[3])];
    const marks = W.marks.filter(({ p }) => p[0] > l && p[0] < r && p[1] > head && p[1] < foot);
    return marks.map((m) => ({ m, px: most * Math.sqrt(m.H / Math.max(...marks.map((v) => v.H))), over: 'trace' in o }));
  }
  /* the station where a train waits, with those */
  function halt(o, marks, yaw, pitch, share) {
    const { p } = line(o.train[0]).all.find((s) => s.n === o.train[1]);
    let v = { dist: 100 };
    for (let i = 0; i < 5; i++) {
      const [mark, tall] = [marker, painted].map((make) => make(yaw, pitch, v.dist * pixel()));
      v = fit([...mark(p, STATION[0], [0, 0], STATION[1]), ...marks.flatMap(({ m, px }) => [m.p, m.stand].flatMap((at) => tall(at, px)))], yaw, pitch, share);
    }
    return v;
  }

  /* A walk with its pins, which keep their size on the screen: how much of the land they take is known once it is
     known how far off it is seen from */
  function round(o, from, yaw, pitch, share) {
    const { pins, start, hall } = o;
    const runs = [...o.runs, ...(from?.runs || [])];
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = room() || {};
    const px = pixel();
    const least = ROUND / Math.min(w - left - right, h - top - bottom) / px;
    /* the outermost points of its way are enough to go by */
    const way = Array.from({ length: 24 }, (_, i) => {
      const [c, s] = [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)];
      const [x, y] = runs.flat().reduce((a, b) => (b[0] * c + b[1] * s > a[0] * c + a[1] * s ? b : a));
      return [x, 0, y];
    });
    const pin = PIN[phone() ? 1 : 0];
    const [beer, tall] = [BEER[phone() ? 1 : 0], HALL[phone() ? 1 : 0]];
    let v = { dist: least };
    for (let i = 0; i < 4; i++) {
      const mark = marker(yaw, pitch, v.dist * px);
      const names = phone() || w - left - right < SNUG ? NAMES : 0;
      const crowd = pins.some((p) => p.pub) ? CROWD : 0;
      v = fit([
        ...way,
        ...pins.flatMap(({ at, pub, mark: own }) => mark(at, pin + names, [0, (pub ? -beer / 2 : 0) + (own ? pin / 2 : 0)], pin + (pub ? beer : 0) + crowd)),
        ...(hall ? painted(yaw, pitch, v.dist * px)(start, tall) : []),
        ...(from ? mark(from.runs[0][0], YOU[0], [0, -YOU[1] / 2], YOU[1]) : []),
      ], yaw, pitch, share);
      v.dist = Math.max(v.dist, least);
    }
    return v;
  }
  /* where the train to a walk stands: its line, how far along that, and which way it comes in. At the end of a line all of it, `long` in map units, is on the rails */
  function platform({ line: n, station, from }, long = 0) {
    const { r, all } = line(n);
    const [d, before] = [station, from].map((name) => all.find((s) => s.n === name).d);
    return { r, d: clamp(d, long / 2, r.len - long / 2), way: Math.sign(d - before) };
  }
  function arriving(o, yaw, pitch, share) {
    const { r, d, way: goes } = platform(o);
    const track = Array.from({ length: 8 }, (_, i) => W.where(r, d - (goes * STRETCH * i) / 7));
    const [[x, y], [fx, fy]] = [track[0], track.at(-1)];
    const across = Math.atan2(fy - y, x - fx);
    const turn = Math.atan(Math.tan(across - yaw));
    const facing = yaw + clamp(turn, -PLATFORM.turns, PLATFORM.turns);
    const { w, h } = size();
    const { left = 0, right = 0, top = 0, bottom = 0 } = room() || {};
    const least = PLATFORM.round / Math.min(w - left - right, 1.4 * (h - top - bottom)) / pixel();
    let v = { dist: least };
    for (let i = 0; i < 4; i++) {
      v = fit([...track.map(([a, b]) => [a, 0, b]), ...marker(facing, PLATFORM.pitch, v.dist * pixel())(track[0], NAMED[0], [0, -NAMED[1] / 2], NAMED[1])], facing, PLATFORM.pitch, share);
      v.dist = Math.max(v.dist, least);
    }
    return { ...v, stand: 1 };
  }
  /* The walk, with all of the way to it from the station where that costs little, and first only that way (`leads`) */
  function reached(o, from, comes, ...how) {
    const by = round(o, null, ...how);
    if (comes) return { ...by, leads: arriving(comes, ...how) };
    if (!from) return by;
    const both = round(o, from, ...how);
    return { ...(both.dist <= by.dist * WITH ? both : by), leads: round({ ...o, runs: [], pins: o.pins.slice(0, 1) }, from, ...how) };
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
  function view(o, k, insets, ride, settles = true) {
    if ('trace' in o) {
      const { trace, ...rest } = o;
      const seen = view(rest, k, insets, ride, settles);
      /* its line goes on behind the landmark that it has come to */
      return { ...seen, ...(seen.star ? { star: { ...seen.star, over: true } } : {}), trail: traced(trace) };
    }
    const eye = (x, z, more) => ({ x, z, dist: o.dist, yaw: o.yaw ?? YAW, pitch: o.pitch, free: 1, stand: o.train ? 1 : 0, ...more });
    if (o.train) {
      const { r, all } = line(o.train[0]);
      const [, here, next = here, far = 0] = o.train;
      const [from, to] = [here, next].map((n) => all.find((s) => s.n === n).d);
      ride?.({ r, d: lerp(from, to, far), ...(far > 0 && far < 1 ? { way: Math.sign(to - from) } : {}) });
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
    /* with none of them on the page the woods round the tagged tree are there to be seen */
    if (o.veterans) return meets(o, insets, eye);
    if (o.tagged) {
      const { back, dist } = facing(oakTall(), o.tall, o.pitch, insets);
      return eye(at[0] - Math.sin(o.yaw) * back, at[1] - Math.cos(o.yaw) * back, { dist });
    }
    if (o.herd) {
      const h = herd();
      if (o.hunt) return hunted(o, k, insets, h, h && hunt(h));
      if (!h) return eye(...at);
      const from = (h.from ||= overHerd(W, h, o.yaw));
      return eye(from.x, from.z, { yaw: from.yaw + lerp(-0.12, 0.12, k), near: 1 });
    }
    const walked = 'walk' in o && walk(o.walk);
    /* with none of it on the land, all of the forest */
    if ('walk' in o && !walked) return view({}, k, insets);
    const { w, h } = size();
    const marks = raised(o, insets);
    const key = JSON.stringify([o, insets, w, h]);
    if (!framings.has(key)) {
      if (framings.size > 60) framings.clear();
      const found = within(insets, () => ('app' in o ? () => (o.app ? lowered(whole(o.app)) : whole('')) : walked ? reached.bind(null, walked, way(o.walk), train(o.walk)) : marks.length ? halt.bind(null, o, marks) : fit.bind(null, sights(o)))(o.yaw ?? YAW, o.pitch ?? tilt(), o.share ?? (phone() ? [0.98, 0.97] : [0.94, 0.95])));
      framings.set(key, { ...found, stand: o.train ? 1 : 0 });
    }
    const found = framings.get(key);
    /* the camera has the way to a walk in view first, and names are laid where they are to be read, at the walk itself (`settles`) */
    return found.leads && !settles ? between({ stand: found.stand, ...found.leads }, found, lead(o.walk)) : found;
  }

  /* Round the walk by the veteran trees, with its line: where the camera comes to one, that has its middle in the middle of what is clear. `lift`: how much of the way up from there it is to where
     all of the walk is in view with its trees */
  function meets(o, insets, eye) {
    /* as with the tagged tree they are larger until the town's own trees have come, and so they are seen from further off until then */
    const { back, dist } = facing(metTall(), o.tall[phone() ? 0 : 1], o.pitch, insets);
    const { way, id } = circuit() || { way: alone() };
    const k = o.round ?? 0;
    const { at: [x, z], rise, head } = way.at(k, o.veterans, dist);
    const yaw = lerp(...o.yaw, k);
    const trail = id === undefined ? null : { id, head };
    const near = eye(x - Math.sin(yaw) * back, z - Math.cos(yaw) * back, { yaw, dist: dist * rise });
    if (!o.lift) return { ...near, trail };
    const { w, h } = size();
    const key = JSON.stringify([insets, w, h, o.whole]);
    way.whole ||= new Map();
    if (!way.whole.has(key)) {
      if (way.whole.size > 20) way.whole.clear();
      const { yaw: turn, pitch, share } = o.whole;
      way.whole.set(key, { ...within(insets, () => fit([...way.line.map(([a, b]) => [a, 0, b]), ...met.map(([a, b]) => [a, 1.5 * metTall(), b])], turn, pitch, share)) });
    }
    return { ...between(near, way.whole.get(key), o.lift), trail };
  }
  /* until the page has the walk's line the camera goes by the trees alone */
  let bare = null;
  const alone = () => (bare ||= roundBy(null, met.length ? met : [at]));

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

  /* the view that a stop ends in, once the streets there have come as well. Among the veteran trees it is that of the next one that it rests at, or of all of the walk after them */
  function last(look, insets) {
    ends = true;
    try {
      const next = look.veterans?.find((share) => share >= (look.round ?? 0) - 1e-6);
      return view(look.veterans ? { ...look, round: next ?? 1, lift: next === undefined ? 1 : 0 } : look, 1, insets);
    } finally {
      ends = false;
    }
  }

  /* Sets `to` to the view at `mix`. Gives the train that is to be there, how much of the way in it is to the train,
     the cows and the tag, which are drawn larger there, and the landmark that is to be shown, which waits until we are nearly there */
  function aim(to, [a, b, t]) {
    let first = null;
    let second = null;
    const u = view(...a, (r) => (first = r), false);
    const v = t > 0 ? view(...b, (r) => (second = r), false) : u;
    const { rail, stand, near, ...way } = between(u, v, t);
    Object.assign(to, way);
    /* From the station that is right beside the tagged tree the camera goes straight over to that: it comes in as it goes there, so that the tree comes to its place on the
       screen without a way round */
    if (b[0].tagged && (a[0].box || 'walk' in a[0]) && u.dist > v.dist) {
      const s = (way.dist - v.dist) / (u.dist - v.dist);
      Object.assign(to, { x: lerp(v.x, u.x, s), z: lerp(v.z, u.z, s) });
    }
    /* it is still past the edge of the land as the camera comes to it */
    if (b[0].london && t > 0 && second) second.d -= second.way * IN * (1 - t);
    /* a long way between two close views is made higher up. From one walk to another it is as long as it is on the narrow side of a phone */
    const { w, h } = size();
    const narrow = 'walk' in a[0] && 'walk' in b[0] ? Math.min(1, w / h) : 1;
    const gap = Math.hypot(u.x - v.x, u.z - v.z) / (Math.max(u.dist, v.dist) * narrow);
    to.dist *= 1 + Math.sin(Math.PI * t) * Math.min(1.1, Math.max(0, gap - 0.35) * 0.8);
    const share = (k) => (a[0][k] ? 1 - t : 0) + (b[0][k] ? t : 0);
    const [here, there] = [t < 0.5 ? a : b, t < LEANS ? u : v];
    return {
      raised: raised(here[0], here[2]),
      /* the way to the cows is there from when the camera sets off for that until it is well on its way to something else, and that to Woodford's landmarks until the train is to leave */
      trail: there.trail || (t < 0.6 && !b[0].ride && u.trail) || null,
      /* and so is what the search has found: { known, picked }, and how much of the way in to the nearest the camera is (`near`) */
      search: there.search || (t < 0.6 && u.search) || null,
      /* the train that is followed is in place before we reach it, and runs on once we leave it. One that rides is where the ride has it from the start */
      riding: (t && b[0].ride) || t > (b[0].london ? 0.5 : 0.25) ? second : first,
      /* the place of London, and whether it is there, from when the camera is well on its way to it until it leaves */
      london: (t < LEANS ? u.london : t > COMES_UP && v.london) || null,
      star: (t > 0.85 ? v.star : t < 0.15 && u.star) || null,
      part: { rail, stand, herd: near, glade: Math.max(share('tagged'), share('veterans')), met: here[0].veterans ? { on: here[0].on ?? -1, share: smooth(0.5, 1, t < 0.5 ? 1 - t : t) } : null, tag: a[0].tagged ? smooth(0.36, 0.44, a[1]) * (1 - smooth(0, 0.35, t)) : 0 },
    };
  }
  return { aim, at, platform, herd, herds, last, oakTall, metTall, view };
}
