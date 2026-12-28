/* The stations' platforms as 3D shapes (scripts/build-platforms.js): each stands along its line at its station, its front to the
   track, on the side away from the camera, so that it hides no train. They are part of the railway, not places: nothing is picked
   there. A town's are drawn while it is raised, in place of the plain platform they stand on, and given back once it is not. */
import * as T from 'three';
import SHEETS from '../data/platforms.json';
import SPOTS from '../data/spots.json';
import { CAR, YAW } from './constants.js';
import { LOCALS, MARKS } from './monuments.js';
import { xy } from './util.js';

/* how wide a line is drawn with a town in view (stature.js `line`), and so how long a platform is there: it narrows in proportion
   from nearer, and along the line too */
export const SHOWN = 0.45;
/* a station further than this from every stop has no drawn line by it: its line is in a tunnel */
const BY = 4;
/* the line at its narrowest, from close up, when the station's own building is there (spots.json), and how much room that needs */
const CLOSE = 0.058;
const ROOM = 0.25;
/* how much further than the station's nearest stop another may be, and still be its own */
const OWN = 0.6;
/* how far from the middle of a line its trains reach, and how near to it the front of a platform's shape comes
   (scripts/lib/platform-shape.js), both with the line at its full width */
export const TRAINS = CAR.lane + (CAR.W * CAR.K) / 2;
const NEAR = 1.28;
/* and how far out the middle of its deck is */
const DECK = 1.65;
const FAR = 2.03;

export const sheet = (id) => `platforms/${id}`;

/* where each platform stands: `at`, the middle of the line there, `[tx, ty]` the way along it that is rightwards as seen from the
   track, `[nx, ny]` out from the line to the platform's side, `s` how far along the line `r` that is, and `half` how much of the line
   it takes either way. Each station has two: one on the side away from the camera (`near` false), where no train is hidden, and one
   on the camera's side (`near` true), so the platforms stand on both sides of the track; that one may hide trains */
export function sites(W) {
  return Object.entries(SHEETS).flatMap(([id, shape]) => {
    const station = [...LOCALS, ...MARKS].find((m) => m.id === id);
    if (!station) return [];
    const real = xy(station.x, station.y);
    const half = (shape.long * SHOWN) / 2;
    /* all of it beside line that is drawn with the station's own town raised: the rest is hidden then, so a platform there would
       stand in the air. Where the stop is out of that stretch, or the line ends at the station, the platform is moved along into
       it, if that is not too far */
    const stops = W.routes.flatMap((r) =>
      r.stops
        .filter((stop) => stop >= r.under)
        .map((stop) => ({
          r,
          stop,
          far: Math.hypot(W.where(r, stop)[0] - real[0], W.where(r, stop)[1] - real[1]),
        })),
    );
    /* only a stop that is the station's: not one of another line that passes by */
    const nearest = Math.min(BY, ...stops.map((q) => q.far));
    const fits = [];
    for (const { r, stop, far } of stops) {
      if (far >= BY || far > nearest + OWN) continue;
      for (const run of r.runs) {
        const [from, to] = [Math.max(run.a, r.under) + half, run.b - half];
        if (run.t?.slug !== station.t || to < from) continue;
        const s = Math.max(from, Math.min(to, stop));
        const moved = Math.abs(s - stop);
        if (moved < BY) fits.push({ r, s, town: run.t, cost: far + moved, from, to });
      }
    }
    fits.sort((p, q) => p.cost - q.cost);
    /* beside the first of its lines where no other line's trains run into it, where there is one */
    /* on the side away from the camera, first where it is, then slid along its line in steps of its half-length, as far as its run goes */
    const placed = fits.flatMap(({ from, to, ...fit }) =>
      [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2].map((k) => beside(W, { ...fit, s: Math.max(from, Math.min(to, fit.s + k * half)) }, half)),
    );
    const best = placed.find((p) => p.clear) || placed[0];
    if (!best) return [];
    /* and the other side of the same line, from the same place along it */
    const other = beside(W, { ...best.fit }, half, true).site;
    return [
      { id, half, shape, ...clear(W, best, half, SPOTS[id]) },
      { id, half, shape, near: true, ...other },
    ];
  });
}

/* `site`, moved along its line where the station's own building would stand in it: that is on the platform's side, and as near as
   the platform comes from close up */
function clear(W, { fit, site }, half, spot) {
  if (!spot) return site;
  const [x, y] = [spot[0] - site.on[0], spot[1] - site.on[1]];
  const along = x * site.t[0] + y * site.t[1];
  const out = x * site.n[0] + y * site.n[1];
  const gap = (half / SHOWN) * CLOSE + ROOM;
  if (out <= 0 || out > 2 * ROOM || Math.abs(along) >= gap) return site;
  const [a, b] = [W.where(fit.r, fit.s - half), W.where(fit.r, fit.s + half)];
  const way = Math.sign((b[0] - a[0]) * site.t[0] + (b[1] - a[1]) * site.t[1]);
  return beside(W, { ...fit, s: fit.s + way * (along - (along < 0 ? -gap : gap)) }, half).site;
}

/* a platform beside the line `r` at `s`: see `sites`. `near`: on the camera's side of the line, not away from it */
function beside(W, { r, s, town }, half, near = false) {
  const [a, b, c] = [W.where(r, s - half), W.where(r, s), W.where(r, s + half)];
  const long = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
  let [nx, ny] = [-(c[1] - a[1]) / long, (c[0] - a[0]) / long];
  /* away from the camera: up the picture */
  if (near ? nx * Math.sin(YAW) + ny * Math.cos(YAW) < 0 : nx * Math.sin(YAW) + ny * Math.cos(YAW) > 0) [nx, ny] = [-nx, -ny];
  /* out by as much as the line bends towards its side, so that it is nowhere on the rails. It narrows about `on`, a point of the
     line itself, so that from near it is still beside them */
  let out = 0;
  for (let k = -8; k <= 8; k++) {
    const [x, y] = W.where(r, s + (half * k) / 8);
    out = Math.max(out, (x - b[0]) * nx + (y - b[1]) * ny);
  }
  const at = [b[0] + nx * out, b[1] + ny * out];
  const clear = free(W, { at, on: b, t: [-ny, nx], n: [nx, ny] }, half);
  return { clear, fit: { r, s, town }, site: { r, s, at, on: b, t: [-ny, nx], n: [nx, ny], town } };
}

/* whether no line's trains run into a platform at `site`, front or back, at every width its line is drawn: from close to it stays long
   while the lines draw in, so a neighbouring line that passes clear of it with its town in view may not then */
function free(W, site, half) {
  return [SHOWN, 0.2, 0.09, CLOSE].every((slim) =>
    Array.from({ length: 33 }, (_, k) => (half / SHOWN) * (k / 16 - 1)).every((x) =>
      [NEAR, FAR].every((d) => {
        const p = [site.on[0] + slim * ((site.at[0] - site.on[0]) / SHOWN + site.t[0] * x + site.n[0] * d), site.on[1] + slim * ((site.at[1] - site.on[1]) / SHOWN + site.t[1] * x + site.n[1] * d)];
        return W.routes.every((route) => off(route, p) >= TRAINS * slim);
      }),
    ),
  );
}

/* how far `[x, y]` is from the middle of a line */
export function off(route, [x, y]) {
  let least = Infinity;
  for (let i = 1; i < route.p.length; i++) {
    const [a, b] = [route.p[i - 1], route.p[i]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    least = Math.min(least, Math.hypot(x - a[0] - dx * k, y - a[1] - dy * k));
  }
  return least;
}

/* the two ends of the middle of its deck as it is drawn, with the line `slim` of its full width */
export function ends({ shape, at, on, t, n }, slim) {
  return [-0.5, 0.5].map((end) => [0, 1].map((k) => on[k] + slim * ((at[k] - on[k]) / SHOWN + t[k] * end * shape.long + n[k] * DECK)));
}

/* one platform's faces as a mesh's geometry. `up`: how high the line is there (rails.js): it goes up and down with it */
export function geometry({ shape, at, on, t, n }, up) {
  /* the shader draws it SHOWN of this about `on`, with a town in view: its middle is then at `at` */
  const [mx, my] = [on[0] + (at[0] - on[0]) / SHOWN, on[1] + (at[1] - on[1]) / SHOWN];
  const position = [],
    uv = [],
    colour = [],
    mid = [],
    index = [];
  for (const [tone, ...corners] of shape.faces) {
    const first = position.length / 3;
    for (let i = 0; i < corners.length; i += 5) {
      const [x, y, d, u, v] = corners.slice(i, i + 5);
      position.push(mx + t[0] * x + n[0] * d, y, my + t[1] * x + n[1] * d);
      uv.push(u, v);
      colour.push(tone, tone, tone);
      mid.push(on[0], on[1], up);
    }
    index.push(first, first + 2, first + 1, first, first + 3, first + 2);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
  g.setAttribute('mid', new T.Float32BufferAttribute(mid, 3));
  /* lit as the ground is, whichever way a face is turned: its own tone shades it */
  g.setAttribute(
    'normal',
    new T.Float32BufferAttribute(
      position.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setIndex(index);
  return g;
}
