/* The stations' platforms as 3D shapes (scripts/build-platforms.js): each stands along its line at its station, its front to the
   track, on both sides of it. They are part of the railway, not places: nothing is picked
   there. A town's are drawn while it is raised, in place of the plain platform they stand on, and given back once it is not. */
import * as T from 'three';
import SHEETS from '../data/platforms.json';
import SHAPES from 'places-map:shapes';
import SPOTS from '../data/spots.json';
import { CAR, YAW } from './constants.js';
import { LOCALS, MARKS } from './monuments.js';
import { xy } from './util.js';

/* how wide a line is drawn with a town in view (stature.js `line`), and so how long a platform is there: it narrows in proportion
   from nearer, and along the line too */
export const SHOWN = 0.45;
/* a station further than this from every stop has no drawn line by it: its line is in a tunnel */
const BY = 4;
/* From close to, a platform does not narrow and lower as far as its line does, or it is too small to be made out beside its station:
   its length and the width of its deck stay at `BIG` of the shape's, its height at `TALL`, and only its front draws in with the line,
   to as near the rails as ever. `CLOSE`: the line at its narrowest (stature.js `line`) */
export const BIG = 0.13;
export const TALL = 0.1;
const CLOSE = 0.058;
/* how much further than the station's nearest stop another may be, and still be its own */
const OWN = 0.6;
/* how far from the middle of a line its trains reach, and how near to it the front of a platform's shape comes
   (scripts/lib/platform-shape.js), both with the line at its full width */
export const TRAINS = CAR.lane + (CAR.W * CAR.K) / 2;
export const NEAR = 1.28;
/* how far out the middle of its deck is, and its back */
const DECK = 1.65;
const FAR = 2.03;

export const sheet = (id) => `platforms/${id}`;

/* where each platform stands: `at`, the middle of the line there, `[tx, ty]` the way along it that is rightwards as seen from the
   track, `[nx, ny]` out from the line to the platform's side, `s` how far along the line `r` that is, and `half` how much of the line
   it takes either way. Each station has one on the side away from the camera, where it hides no train, and one across the line from
   it (`near`), which may. `spots`: where the stations' buildings stand (spots.json), by which each is moved */
export function sites(W, spots = SPOTS) {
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
        if (moved < BY) fits.push({ r, s, town: run.t, cost: far + moved });
      }
    }
    fits.sort((p, q) => p.cost - q.cost);
    /* beside the first of its lines where no other line's trains run into it, where there is one */
    const placed = fits.map((fit) => beside(W, fit, half));
    /* or else as little along from the first of them as has it clear */
    const along = fits.length
      ? Array.from({ length: 24 }, (_, i) => fits[0].s + ((i % 2 ? -(i + 1) : i + 2) / 2) * 0.5)
          .filter((s) => fits[0].r.runs.some((run) => run.t === fits[0].town && s - half >= Math.max(run.a, fits[0].r.under) && s + half <= run.b))
          .map((s) => beside(W, { ...fits[0], s }, half))
      : [];
    const best = [...placed, ...along].find((p) => p.clear) || placed[0];
    if (!best) return [];
    const far = clear(W, best, half, spots[id], SHAPES[id], SHAPES[id]?.heading);
    /* and across the line from it, unless another line's trains run there. Where it is moved past the end of the station's building
       that is past it for both */
    const other = beside(W, { ...best.fit, s: far.s }, half, true);
    return [{ id, half, shape, ...far }, ...(other.clear ? [{ id, half, shape, near: true, ...other.site }] : [])];
  });
}

/* `site`, moved along its line to the station's own building (scripts/settle-places-map.js): abreast of it where that stands on
   the platform's side of the line, and so behind the platform; to one end of it where it stands on the camera's side, as it would
   cover a platform behind it */
function clear(W, { fit, site }, half, spot, shape, heading) {
  if (!spot || !shape) return site;
  const [x, y] = [spot[0] - site.on[0], spot[1] - site.on[1]];
  const along = x * site.t[0] + y * site.t[1];
  const before = x * site.n[0] + y * site.n[1] < 0;
  /* how far the building reaches to either side of its spot, along the line, at the size its spot is its middle at (spots.json) */
  const turn = (heading * Math.PI) / 180;
  const [fx, fy] = [Math.sin(turn), Math.cos(turn)];
  const across = ((Math.abs(site.t[0] * fx + site.t[1] * fy) * shape.deep + Math.abs(site.t[0] * fy - site.t[1] * fx) * shape.wide) / 2) * (spot[6] || 1);
  const gap = before ? (half / SHOWN) * BIG + across : 0;
  const [a, b] = [W.where(fit.r, fit.s - half), W.where(fit.r, fit.s + half)];
  const way = Math.sign((b[0] - a[0]) * site.t[0] + (b[1] - a[1]) * site.t[1]);
  /* the end of it that is towards the camera, as a building covers what is behind it, or the other where the drawn line ends first */
  const near = site.t[0] * Math.sin(YAW) + site.t[1] * Math.cos(YAW) < 0 ? -gap : gap;
  /* the stretch of the line that is drawn there, as far as a platform can lie on it */
  const run = fit.r.runs.find((run) => run.t === fit.town && fit.s >= run.a && fit.s <= run.b);
  const [from, to] = [Math.max(run.a, fit.r.under) + half, run.b - half];
  const [moved] = [near, -near]
    .map((end) => fit.s + way * (along + end))
    /* behind its building, as near to abreast of it as the drawn line lets it; at one end of it, only where that is clear of it */
    .map((s) => (before ? s : Math.max(from, Math.min(to, s))))
    .filter((s) => s >= from && s <= to)
    .map((s) => beside(W, { ...fit, s }, half))
    /* never into another line's trains */
    .filter((place) => place.clear);
  return moved ? moved.site : site;
}

/* a platform beside the line `r` at `s`: see `sites`. `near`: on the camera's side of it */
function beside(W, { r, s, town }, half, near = false) {
  const [a, b, c] = [W.where(r, s - half), W.where(r, s), W.where(r, s + half)];
  const long = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
  let [nx, ny] = [-(c[1] - a[1]) / long, (c[0] - a[0]) / long];
  /* away from the camera: up the picture */
  if (nx * Math.sin(YAW) + ny * Math.cos(YAW) > 0 !== near) [nx, ny] = [-nx, -ny];
  /* out by as much as the line bends towards its side, so that it is nowhere on the rails. It narrows about `on`, a point of the
     line itself, so that from near it is still beside them */
  let out = 0.01;
  /* on the inner side of a bend the line reaches the platform's ends from further along than its own length */
  const reach = near ? 10 : 8;
  for (let k = -reach; k <= reach; k++) {
    const [x, y] = W.where(r, s + (half * k) / 8);
    out = Math.max(out, (x - b[0]) * nx + (y - b[1]) * ny);
  }
  const at = [b[0] + nx * out, b[1] + ny * out];
  /* as long as it stays from close to, it is straight where the line still bends: its front is eased out by as much more as that takes */
  let bend = 0;
  for (let k = -8; k <= 8; k++) {
    const [x, y] = W.where(r, s + ((half / SHOWN) * BIG * k) / 8);
    bend = Math.max(bend, (x - b[0]) * nx + (y - b[1]) * ny);
  }
  const more = Math.max(0, bend + 0.01 - (out * CLOSE) / SHOWN);
  const site = { r, s, at, on: b, t: [-ny, nx], n: [nx, ny], ease: [nx * more, ny * more], town };
  return { clear: free(W, site, half), fit: { r, s, town }, site };
}

/* whether no line's trains run into a platform at `site`, front or back, at any width its line is drawn: from close to it stays
   long while the lines draw in, so a neighbouring line that passes clear of it with its town in view may not then */
function free(W, site, half) {
  return [SHOWN, 0.2, BIG, 0.09, CLOSE].every((slim) =>
    Array.from({ length: 33 }, (_, k) => (half / SHOWN) * (k / 16 - 1)).every((x) =>
      [NEAR, FAR].every((d) => {
        const p = drawn(site, x, d, slim);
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

/* from the point of its line a platform narrows about, to the middle of its front, with the line at its full width */
const front = ({ at, on, n }) => [0, 1].map((k) => (at[k] - on[k]) / SHOWN + n[k] * NEAR);
/* how far its front is eased out, 0 to 1 (`ease`), and how large it is drawn, with the line `slim` of its full width. The shader
   (rails.js) does the same */
export const eased = (slim) => Math.max(0, Math.min(1, (BIG - slim) / (BIG - CLOSE)));
/* where the point `x` along it and `d` out from the line, in its shape's own measures, is drawn on the land */
export function drawn(site, x, d, slim) {
  const [big, ease, f] = [Math.max(slim, BIG), eased(slim), front(site)];
  return [0, 1].map((k) => site.on[k] + f[k] * slim + site.ease[k] * ease + (site.t[k] * x + site.n[k] * (d - NEAR)) * big);
}

/* the two ends of the middle of its deck as it is drawn */
export function ends(site, slim) {
  return [-0.5, 0.5].map((end) => drawn(site, end * site.shape.long, DECK, slim));
}

/* one platform's faces as a mesh's geometry. `up`: how high the line is there (rails.js): it goes up and down with it */
export function geometry(site, up) {
  const { shape, at, on, t, n, ease } = site;
  const about = [...front(site), ...ease];
  const fronts = [];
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
      fronts.push(...about);
    }
    index.push(first, first + 2, first + 1, first, first + 3, first + 2);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
  g.setAttribute('mid', new T.Float32BufferAttribute(mid, 3));
  g.setAttribute('front', new T.Float32BufferAttribute(fronts, 4));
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
