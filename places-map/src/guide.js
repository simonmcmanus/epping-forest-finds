/* Where the camera is to be while a place is open in the raised town and the reader is given directions: "You", all of the way and the
   place in the clear part of the screen, turned as the reader is, and calm while they turn and walk. Only sums, no three.js: lengths are in
   map units, angles in radians, times in seconds, and pixels are the page's, counted from the middle of the clear part. What it is told is
   where everything lies from the reader (or from the place, when they are not on this land), which stays in the middle across. Over the whole
   forest (`wide`) it is the way itself that is in the middle, and not one end of it: that would make the land half as large. */
import { lerp } from './util.js';

/* how far the reader can turn to either side before anything but the heading changes: a phone in the hand is never still */
const SWAY = (32 * Math.PI) / 180;
const SWAYS = [-1, -0.5, 0, 0.5, 1].map((k) => k * SWAY);
const ROUND = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8);
/* The view keeps its distance and the reader's height on the screen until it could be this much nearer (turning, and with north where it
   was), or they this share of the clear height higher or lower: the 2D map's own (js/app.js, HEADING_UP_SCALE_HOLD_RATIO and _ANCHOR_) */
const HOLD = [0.13, 0.35];
const DRIFT = 0.12;
/* how quickly it then goes there, nearer and further off */
const RATE = [4, 8];
/* a panel that is being pulled takes the view along with it for this long, wherever that puts the way */
const PULL = 0.7;
/* a reader who gets this far from where they were is walking, and is for this long after */
const STEP = 0.09;
const WALKS = 15;

const turnOf = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;

/* The corners of what lies round all of these [x, z]: what is inside is in view when they are */
export function outline(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 4) return p;
  const side = (list) => {
    const out = [];
    for (const c of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(c);
    }
    return out.slice(0, -1);
  };
  return [...side(p), ...side(p.reverse())];
}

/* Those of these [right, back, up] that lie on the outside among the ones as high as they are: a view that holds them holds the rest, and is
   as near and as well in the middle (`fit` and `holds` go by nothing but what lies furthest to a side) */
export function outer(points) {
  const levels = new Map();
  for (const q of points) (levels.get(q[2]) || levels.set(q[2], []).get(q[2])).push(q);
  return [...levels.values()].flatMap(outline);
}

/* these [x, z, up] as someone sees them who looks along `yaw` and up to so much to its sides: [to the right, towards the reader, up] */
export function turned(points, yaw, sways = [0]) {
  const out = [];
  for (const by of sways) {
    const [s, c] = [Math.sin(yaw + by), Math.cos(yaw + by)];
    for (const [x, z, up = 0] of points) out.push([x * c - z * s, x * s + z * c, up]);
  }
  return out;
}

/* what is in the middle of the view, from where everything is counted, when that is seen `x`, `y` pixels from the middle */
export function middleOf({ far, x, y }, f, pitch) {
  const [s, c] = [Math.sin(pitch), Math.cos(pitch)];
  const back = (-y * far) / (f * s + y * c);
  return [(-x * (far + back * c)) / f, back];
}

/* How near all of these [right, back, up] can be seen from with the clear part of the screen round them, and where on it that puts 0, 0.
   `lens`: { f, room: { w, t, b }, pitch(far), near, far }, the room being the pixels from the middle to the sides, the top and the
   bottom. `mid`: 0, 0 stays in the middle across. What there is lies half way between the top and the bottom, as on the 2D map */
export function fit(points, { f, room, pitch, near, far }, mid) {
  const at = (d) => {
    const p = pitch(d);
    const [s, c] = [Math.sin(p), Math.cos(p)];
    const k = f / (2 * room.w * c);
    let [lo, hi, l, r] = [-1e9, 1e9, -1e9, -1e9];
    for (const [a, b, up] of points) {
      const t = Math.max(1, room.t - up);
      hi = Math.min(hi, b + (t * d) / Math.max(1, f * s - t * c));
      lo = Math.max(lo, b - (room.b * d) / (f * s + room.b * c));
      l = Math.max(l, b / 2 + (mid ? Math.abs(a) : a) * k);
      r = Math.max(r, b / 2 + (mid ? Math.abs(a) : -a) * k);
    }
    const tall = lo <= hi;
    if (!tall) lo = hi;
    /* as far below the top as above the bottom */
    for (let i = 0; hi - lo > 1e-3 && i < 14; i++) {
      const m = (lo + hi) / 2;
      let [top, foot] = [1e9, -1e9];
      for (const [, b, up] of points) {
        const y = (f * (b - m) * s) / (d - (b - m) * c);
        top = Math.min(top, y - up);
        foot = Math.max(foot, y);
      }
      if (top + room.t < room.b - foot) hi = m;
      else lo = m;
    }
    const back = (lo + hi) / 2;
    return { d, s, c, back, fits: tall && back >= l + r - d / c };
  };
  let v = at(near);
  if (!v.fits) {
    let [a, b] = [near, far];
    v = at(far);
    for (let i = 0; v.fits && i < 12; i++) {
      const m = at(Math.sqrt(a * b));
      if (m.fits) [b, v] = [m.d, m];
      else a = m.d;
    }
  }
  const { d, s, c, back } = v;
  let right = 0;
  if (!mid) {
    let [a, b] = [Math.min(...points.map((q) => q[0])), Math.max(...points.map((q) => q[0]))];
    for (let i = 0; b - a > 1e-4 && i < 16; i++) {
      const m = (a + b) / 2;
      const xs = points.map((q) => (q[0] - m) / (d - (q[1] - back) * c));
      if (Math.min(...xs) + Math.max(...xs) > 0) a = m;
      else b = m;
    }
    right = (a + b) / 2;
  }
  const deep = d + back * c;
  return { far: d, x: (-f * right) / deep, y: (-f * back * s) / deep };
}

/* is all of it in the clear part, or no more than `slack` pixels over its edge, as it is seen now? */
export function holds(points, { f, room, pitch }, now, slack = 0) {
  const p = pitch(now.far);
  const [s, c] = [Math.sin(p), Math.cos(p)];
  const [right, back] = middleOf(now, f, p);
  return points.every(([a, b, up]) => {
    const deep = now.far - (b - back) * c;
    if (deep <= 0) return false;
    const [x, y] = [(f * (a - right)) / deep, (f * (b - back) * s) / deep];
    return Math.abs(x) <= room.w + slack && y <= room.b + slack && y - up >= -room.t - slack;
  });
}

const PARTS = ['far', 'x', 'y'];
const mix = (a, b, k) => ({ far: a.far * Math.pow(b.far / a.far, k), x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) });

export function guide() {
  let now = null;
  let goal = null;
  let speed = { far: 0, x: 0, y: 0 };
  /* The heading that the view was framed for. `round`: the reader has turned away from it where they stand, so it holds everything whichever
     way they turn, and no more of it changes until they walk on */
  let faces = 0;
  let round = false;
  let stood = null;
  let walks = 0;
  let pull = 0;
  let known = '';
  /* what the last fit was worked out from: { by, all, best }. A reader who turns on the spot changes none of it */
  let fitted = null;
  function framed(points, yaw, live, wide, lens) {
    const { f, pitch, near, far, room } = lens;
    const by = [live, wide, round, live ? faces : yaw, f, near, far, pitch(near), pitch(far), room.w, room.t, room.b];
    for (const q of points) by.push(q[0], q[1], q[2]);
    if (fitted && fitted.by.length === by.length && by.every((v, i) => v === fitted.by[i])) return fitted;
    const all = outer(turned(points, live ? faces : yaw, live ? (round ? ROUND : SWAYS) : [0]));
    fitted = { by, all, best: fit(all, lens, live && !wide) };
    return fitted;
  }
  const still = () => (speed = { far: 0, x: 0, y: 0 });
  const forget = () => {
    now = goal = stood = null;
    still();
    round = false;
    walks = pull = 0;
    known = '';
  };
  return {
    forget,
    /* it is where it is going at once: the camera is on its way there itself */
    land: () => {
      now = goal && { ...goal };
      still();
    },
    /* how it stands now: { far, x, y }, the camera's way to the land and where 0, 0 is on the screen. `points`: [x, z, up] of everything
       from there, `at` where that is, `live`: `yaw` is the reader's own heading, `wide`: over the whole forest, and `calm` no movement but that */
    step(dt, { points, at, yaw, live, wide = false, lens, calm }) {
      if (!goal) faces = yaw;
      if (!stood || Math.hypot(at[0] - stood[0], at[1] - stood[1]) > STEP) {
        if (stood) walks = WALKS;
        stood = at;
      } else walks = Math.max(0, walks - dt);
      if (live && (round ? walks > 0 : Math.abs(turnOf(yaw - faces)) > SWAY)) {
        faces = yaw;
        /* a way across the forest is framed anew for every such turn: seen whichever way they turn, the land would be small */
        round = !wide && !(walks > 0);
      }
      const size = `${live}${lens.key}`;
      const { all, best } = framed(points, yaw, live, wide, lens);
      const moved = known && known !== size;
      if (moved) pull = PULL;
      if (!goal || known !== size || !holds(all, lens, goal, 1) || goal.far > best.far * (1 + HOLD[live ? 0 : 1]) || Math.abs(goal.y - best.y) > (lens.room.t + lens.room.b) * DRIFT * (live ? 1 : 2)) goal = best;
      known = size;
      if (!now || calm) {
        now = { ...goal };
        still();
        return now;
      }
      const rate = RATE[goal.far > now.far * 1.001 || pull ? 1 : 0];
      pull = Math.max(0, pull - dt);
      const step = Math.min(0.05, dt);
      const left = { far: Math.log(now.far / goal.far), x: now.x - goal.x, y: now.y - goal.y };
      if (Math.abs(left.far) < 4e-4 && Math.hypot(left.x, left.y) < 0.15) {
        now = { ...goal };
        still();
        return now;
      }
      for (const k of PARTS) {
        const v = speed[k] + rate * left[k];
        const less = Math.exp(-rate * step);
        speed[k] = (speed[k] - rate * v * step) * less;
        left[k] = (left[k] + v * step) * less;
      }
      now = { far: goal.far * Math.exp(left.far), x: goal.x + left.x, y: goal.y + left.y };
      /* nothing leaves the clear part while it is on its way: then it goes as much further at once as that takes */
      const here = turned(points, yaw);
      if (!pull && !holds(here, lens, now, 6)) {
        let [a, b] = [0, 1];
        for (let i = 0; i < 8; i++) {
          const m = (a + b) / 2;
          if (holds(here, lens, mix(now, goal, m), 6)) b = m;
          else a = m;
        }
        now = mix(now, goal, b);
      }
      return now;
    },
    get state() {
      return { round, walking: walks > 0, faces, goal };
    },
  };
}

/* Whether what the app says of the way now is to be seen as something else than what it said before: with no movement wanted the map rests until then */
export function changed(was, now) {
  if (!was || !now) return !was !== !now;
  const other = (a, b, least) => (a === null) !== (b === null) || Math.abs(a - b) > least;
  return was.way !== now.way || !!was.wide !== !!now.wide || String(was.you) !== String(now.you) || other(was.heading, now.heading, 0.05) || other(was.lean, now.lean, 0.002);
}

/* degrees the reader is turned by, clockwise from north, as the camera's own turn nearest to the one it has */
export const headed = (heading, yaw) => yaw + turnOf((-heading * Math.PI) / 180 - yaw);
