/* The stations' platforms as 3D shapes (scripts/build-platforms.js): each stands along its line at its station, its front to the
   track, on both sides of it. A platform bends as its line does there, at whatever width that is drawn. They are part of the railway, not places: nothing is picked
   there. A town's are drawn while it is raised, in place of the plain platform they stand on, and given back once it is not. */
import * as T from 'three';
import SHEETS from '../data/platforms.json';
import SHAPES from 'places-map:shapes';
import SPOTS from '../data/spots.json';
import { CAR, YAW } from './constants.js';
import { LOCALS, MARKS } from './monuments.js';
import { xy } from './util.js';
import { THEYDON_PLATFORM_CENTRE } from './station-footbridges.js';
import STATION_SITES from '../data/station-sites.json' with { type: 'json' };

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
export const CLOSE = 0.058;
/* how much further than the station's nearest stop another may be, and still be its own */
const OWN = 0.6;
/* how far from the middle of a line its trains reach, and how near to it the front of a platform's shape comes
   (scripts/lib/platform-shape.js), both with the line at its full width */
export const TRAINS = CAR.lane + (CAR.W * CAR.K) / 2;
export const NEAR = 1.28;
/* and its coping, which overhangs that: the gap to the rails is measured to it */
export const LIP = 1.22;
/* how far out the middle of its deck is, and its back */
const DECK = 1.65;
const FAR = 2.03;

export const sheet = (id) => `platforms/${id}`;

/* where each platform stands: `at` (and `on`), the middle of the line there, `[tx, ty]` the way along it that is rightwards as seen
   from the track, `[nx, ny]` out from the line to the platform's side, `s` how far along the line `r` that is, `way` 1 where `t` is the
   way the line's distances grow and -1 where it is against it, and `half` how much of the line it takes either way. Each station has one on the side away from the camera, where it hides no train, and one across the line from
   it (`near`), which may. `spots`: where the stations' buildings stand (spots.json), by which each is moved */
export function sites(W, spots = SPOTS) {
  if (spots !== SPOTS) return placements(W, spots);
  if (!placed.has(W)) placed.set(W, placements(W, spots));
  /* each caller's own copy of each: rails.js hangs what it draws on them */
  return placed.get(W).map((p) => ({ ...p }));
}
/* a world's placements, worked out once: it takes seconds on a slow phone, and both the yards (sidings.js) and the railway want them */
const placed = new WeakMap();
function placements(W, spots) {
  return Object.entries(SHEETS).flatMap(([id, shape]) => {
    const station = [...LOCALS, ...MARKS].find((m) => m.id === id);
    if (!station) return [];
    const real = xy(station.x, station.y);
    const surveyedSite = STATION_SITES[id]?.platformCentre ? STATION_SITES[id] : null;
    /* Platform location and deck length are separate from the entrance building.
       Source lengths are physical, never expanded along track with a zoom. */
    const dims = surveyedSite && {
      alongScale: surveyedSite.platformLengthMetres / (111.2 * shape.long),
      acrossScale: surveyedSite.platformWidthMetres / (111.2 * (FAR - LIP)),
    };
    const half = (shape.long * (dims?.alongScale || SHOWN)) / 2;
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
    // The measured platform may cross a town border whose entrance is in
    // another town. Lay only the source-platform span actually on each
    // mapped railway run; never slide the whole structure along a cliff.
    if (surveyedSite) {
      const routes=[...new Set(stops.filter(q=>q.far<BY && q.far<=nearest+OWN).map(q=>q.r))];
      return surveyedPlatforms(W,id,shape,routes,half,xy(...surveyedSite.platformCentre),dims);
    }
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
    if (surveyedSite) {
      const point = xy(...surveyedSite.platformCentre);
      for (const fit of fits) fit.cost = Math.hypot(...W.where(fit.r, fit.s).map((v, i) => v - point[i]));
    }
    fits.sort((p, q) => p.cost - q.cost);
    /* beside the first of its lines where no other line's trains run into it, where there is one */
    const placed = fits.map((fit) => beside(W, fit, half, false, dims));
    /* or else as little along from the first of them as has it clear */
    const along = fits.length
      ? Array.from({ length: 24 }, (_, i) => fits[0].s + ((i % 2 ? -(i + 1) : i + 2) / 2) * 0.5)
          .filter((s) => fits[0].r.runs.some((run) => run.t === fits[0].town && s - half >= Math.max(run.a, fits[0].r.under) && s + half <= run.b))
          .map((s) => beside(W, { ...fits[0], s }, half, false, dims))
      : [];
    const best = [...placed, ...along].find((p) => p.clear) || placed[0];
    if (!best) return [];
    // At Theydon Bois the known platform bridge must land on the actual
    // platforms. The usual camera-avoidance move had pushed both painted
    // platforms over a hundred metres south towards Abridge Road.
    // Anchor only this surveyed pair to the existing line, retaining
    // normal width, length, rail clearance, and the station's own building.
    const point = surveyedSite?.platformCentre || (id === 'station-theydon-bois' ? THEYDON_PLATFORM_CENTRE : null);
    const anchored = point ? surveyed(W, best.fit, half, xy(...point), dims) : null;
    const far = anchored || (surveyedSite ? best.site : clear(W, best, half, spots[id], SHAPES[id], SHAPES[id]?.heading));
    /* and across the line from it, unless another line's trains run there. Where it is moved past the end of the station's building
       that is past it for both */
    const other = beside(W, { ...best.fit, s: far.s }, half, true, dims);
    return [{ id, half, shape, ...far }, ...(other.clear ? [{ id, half, shape, near: true, ...other.site }] : [])];
  });
}

/* Independently measured platforms are not shifted down the railway just
   because the entrance or a second exaggerated railway obscures them. A
   track junction may make a platform unsafe at wide map scales: defer
   that side until the railway has narrowed, rather than move it 170m. */
function alongAt(W,r,point) {
  let best={distance:Infinity,s:0};
  for(let i=1;i<r.p.length;i++){
    if(r.cum[i]<=r.under)continue;
    const [a,b]=[r.p[i-1],r.p[i]], dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
    const s=r.cum[i-1]+(r.cum[i]-r.cum[i-1])*t, p=W.where(r,s);
    const distance=Math.hypot(p[0]-point[0],p[1]-point[1]);
    if(distance<best.distance)best={distance,s};
  }
  return best;
}
function surveyedPlatforms(W, id, shape, routes, half, point, dims) {
  const options=[];
  for(const r of routes){
    const {distance,s}=alongAt(W,r,point);
    if(distance>0.65)continue; // no speculative alternative railway
    const own=[];
    for(const run of r.runs){
      if(!run.t)continue; // flat context is not raised by a town; no floating deck
      const from=Math.max(run.a,r.under,s-half),to=Math.min(run.b,s+half);
      if(to-from<0.14)continue;
      const visibleHalf=(to-from)/2, amid=(from+to)/2;
      const clipped=visibleHalf<half-0.002;
      const partial=dims;
      for(const near of [false,true]){
        const candidate=beside(W,{r,s:amid,town:run.t},visibleHalf,near,partial,false).site;
        // In a multi-track throat, preserve the source longitudinal
        // position and move an outer side by the minimum track clearance.
        for(let shift=0;shift<=0.136;shift+=0.009){
          candidate.sideShift=shift;
          const maxSlim=platformClearance(W,candidate,visibleHalf);
          if(!maxSlim)continue;
          const limits=[(from-s)*candidate.way/dims.alongScale,(to-s)*candidate.way/dims.alongScale].sort((a,b)=>a-b);
          const piece=clipped?clipSheet(shape,...limits):shape;
          own.push({id,half:visibleHalf,shape:piece,...candidate,maxSlim,...(near&&{near:true}),
            sourceAlong:s,sourceHalf:half,clipped});
          break;
        }
      }
    }
    if(own.length)options.push({distance,own});
  }
  options.sort((a,b)=>Math.abs(a.distance-b.distance)<0.045?b.own.length-a.own.length:a.distance-b.distance);
  return options[0]?.own || [];
}
/* Clip original platform roof/deck quads and their UVs at a mapped town
   edge. Do not squash an entire canopy into a short boundary segment. */
function clipSheet(shape,lo,hi) {
  const center=(lo+hi)/2, faces=[];
  for(const [tone,...values] of shape.faces){
    const at=i=>values.slice(i*5,i*5+5), a=at(0),b=at(1),c=at(2),d=at(3);
    const x0=a[0],x1=b[0],dx=x1-x0;
    if(Math.abs(dx)<1e-8){
      if(x0>=lo-1e-7&&x0<=hi+1e-7)
        faces.push([tone,...[a,b,c,d].flatMap(q=>[q[0]-center,...q.slice(1)])]);
      continue;
    }
    const k0=(lo-x0)/dx,k1=(hi-x0)/dx,from=Math.max(0,Math.min(k0,k1)),to=Math.min(1,Math.max(k0,k1));
    if(to-from<1e-7)continue;
    const point=(p,q,k)=>p.map((v,j)=>v+(q[j]-v)*k-(j===0?center:0));
    faces.push([tone,...[point(a,b,from),point(a,b,to),point(d,c,to),point(d,c,from)].flat()]);
  }
  return {...shape,long:hi-lo,faces};
}
function platformClearance(W,site,half) {
  let highest=0;
  for(const slim of [CLOSE,.075,.09,.11,.13,.16,.2,.27,.35,SHOWN]){
    if(!freeAt(W,site,half,slim))break;
    highest=slim;
  }
  return highest;
}
/* Nearest point on the same mapped route to an independently surveyed
   platform centre. Keep the full platform inside its original drawn run and
   never replace the normal fit unless the result also clears both rails. */
function surveyedPosition(W, fit, half, point) {
  const r=fit.r;
  const run=r.runs.find(q=>q.t===fit.town && fit.s>=q.a && fit.s<=q.b);
  if(!run)return null;
  const lo=Math.max(run.a,r.under)+half, hi=run.b-half;
  if(lo>hi)return null;
  let best={d:Infinity,s:fit.s};
  for(let i=1;i<r.p.length;i++){
    const [a,b]=[r.p[i-1],r.p[i]],dx=b[0]-a[0],dy=b[1]-a[1];
    const long=r.cum[i]-r.cum[i-1]||1;
    const k=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
    const s=Math.max(lo,Math.min(hi,r.cum[i-1]+k*long)), p=W.where(r,s);
    const d=Math.hypot(point[0]-p[0],point[1]-p[1]);
    if(d<best.d)best={d,s};
  }
  return best.s;
}
function surveyed(W, fit, half, point, dims) {
  const s=surveyedPosition(W,fit,half,point); if(s===null)return null;
  const wanted={...fit,s};
  const first=beside(W,wanted,half,false,dims), second=beside(W,wanted,half,true,dims);
  return first.clear&&second.clear?first.site:null;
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
function beside(W, { r, s, town }, half, near = false, dims = null, check = true) {
  const [a, b, c] = [W.where(r, s - half), W.where(r, s), W.where(r, s + half)];
  const long = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
  let [nx, ny] = [-(c[1] - a[1]) / long, (c[0] - a[0]) / long];
  /* away from the camera: up the picture */
  if (nx * Math.sin(YAW) + ny * Math.cos(YAW) > 0 !== near) [nx, ny] = [-nx, -ny];
  const [before, after] = [W.where(r, s - 0.35), W.where(r, s + 0.35)];
  const way = Math.sign((after[1] - before[1]) * -nx + (after[0] - before[0]) * ny) || 1;
  const site = { W, r, s, at: b, on: b, t: [-ny, nx], n: [nx, ny], way, town, ...(dims || {}) };
  return { clear: check ? free(W, site, half) : true, fit: { r, s, town }, site };
}

/* whether no line's trains run into a platform at `site`, front or back, at any width its line is drawn: from close to it stays
   long while the lines draw in, so a neighbouring line that passes clear of it with its town in view may not then */
function free(W, site, half) {
  return [SHOWN, 0.2, BIG, 0.09, CLOSE].every((slim) => freeAt(W,site,half,slim));
}
export function freeAt(W,site,half,slim) {
  return Array.from({ length: 33 }, (_, k) => (half / (site.alongScale || SHOWN)) * (k / 16 - 1)).every((x) =>
    [site.alongScale ? LIP : NEAR, FAR].every((d) => {
      const p = drawn(site, x, d, slim);
      return W.routes.every((route) => keeps(route, p, TRAINS * slim));
    }),
  );
}

/* `off(route, point) >= gap`, without measuring the stretches of the line that are too far off to matter: each `STRETCH` of its
   segments lies within a box, and it is asked segment by segment only where that box comes within `gap` of the point */
const STRETCH = 16;
const boxed = new WeakMap();
function boxes(line) {
  if (!boxed.has(line)) {
    const made = [];
    for (let from = 1; from < line.length; from += STRETCH) {
      const to = Math.min(line.length, from + STRETCH);
      const points = line.slice(from - 1, to);
      const xs = points.map((q) => q[0]),
        ys = points.map((q) => q[1]);
      made.push({ from, to, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
    }
    boxed.set(line, made);
  }
  return boxed.get(line);
}
export function keeps(route, [x, y], gap) {
  /* the margin is for rounding */
  const reach = gap + 1e-6;
  for (const { from, to, x0, x1, y0, y1 } of boxes(route.p)) {
    if (x0 - x > reach || x - x1 > reach || y0 - y > reach || y - y1 > reach) continue;
    for (let i = from; i < to; i++) if (!(toSegment(route.p[i - 1], route.p[i], x, y) >= gap)) return false;
  }
  return true;
}

/* how far `[x, y]` is from the middle of a line */
export function off(route, [x, y]) {
  let least = Infinity;
  for (let i = 1; i < route.p.length; i++) least = Math.min(least, toSegment(route.p[i - 1], route.p[i], x, y));
  return least;
}
/* how far `x, y` is from the segment from `a` to `b` */
function toSegment(a, b, x, y) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - dx * k, y - a[1] - dy * k);
}

/* Where the point `x` along it and `d` out from the line, in its shape's own measures, is drawn on the land, with the line `slim` of
   its full width: so far out from where the line runs, as far along it, that it keeps one gap to the rails all along a bend. Written
   into `out`, which is given back */
export function drawn(site, x, d, slim, out = [0, 0]) {
  const { W, r, way } = site;
  const big = Math.max(slim, BIG);
  const along = site.s + way * x * (site.alongScale || big);
  const [a, p, b] = [W.where(r, along - 0.35), W.where(r, along), W.where(r, along + 0.35)];
  const l = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * way;
  /* out from the line to the platform's side */
  let nx = -(b[1] - a[1]) / l,
    ny = (b[0] - a[0]) / l;
  if (nx * site.n[0] + ny * site.n[1] < 0) [nx, ny] = [-nx, -ny];
  const across = site.acrossScale ? site.acrossScale * (1 + Math.max(0, Math.min(1, (slim - CLOSE) / (SHOWN - CLOSE)))) : big;
  const far = LIP * slim + (d - LIP) * across + (site.sideShift || 0);
  out[0] = p[0] + nx * far;
  out[1] = p[1] + ny * far;
  return out;
}

/* the two ends of the middle of its deck as it is drawn */
export function ends(site, slim) {
  return [-0.5, 0.5].map((end) => drawn(site, end * site.shape.long, DECK, slim));
}

/* the length that a face is cut into along the line, in its shape's measures, so that it can bend */
const PIECE = 0.75;

/* one platform's faces as a mesh's geometry, each cut into pieces along the line: `bend` lays them along it. `up`: how high the line is
   there (rails.js): it goes up and down with it */
export function geometry(site, up) {
  const { shape, on } = site;
  const position = [],
    uv = [],
    colour = [],
    mid = [],
    index = [],
    spots = [];
  for (const [tone, ...corners] of shape.faces) {
    /* four corners of [x, y, d, u, v]: from the first to the second along the line, and from the fourth to the third */
    const at = (i) => corners.slice(i * 5, i * 5 + 5);
    const [a, b, c, e] = [at(0), at(1), at(2), at(3)];
    const pieces = Math.max(1, Math.ceil(Math.abs(b[0] - a[0]) / PIECE));
    const first = position.length / 3;
    for (let k = 0; k <= pieces; k++)
      for (const [from, to] of [
        [a, b],
        [e, c],
      ]) {
        const [x, y, d, u, v] = from.map((q, i) => q + ((to[i] - q) * k) / pieces);
        spots.push(x, d);
        position.push(0, y, 0);
        uv.push(u, v);
        colour.push(tone, tone, tone);
        mid.push(on[0], on[1], up);
      }
    for (let k = 0; k < pieces; k++) {
      const i = first + k * 2;
      index.push(i, i + 3, i + 2, i, i + 1, i + 3);
    }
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
  g.userData.spots = new Float32Array(spots);
  return g;
}

/* lays the pieces along the line as it is drawn, `slim` of its full width */
const laid = [0, 0];
export function bend(g, site, slim) {
  const { position } = g.attributes;
  const { spots } = g.userData;
  for (let i = 0; i < position.count; i++) {
    drawn(site, spots[i * 2], spots[i * 2 + 1], slim, laid);
    position.setX(i, laid[0]);
    position.setZ(i, laid[1]);
  }
  position.needsUpdate = true;
  return g;
}
