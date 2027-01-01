/* The shapes the map is made of, in map units: towns, lines, stations, woods, water and greens. Worked out once, when the
   bundle is built (layout.js), because none of it changes while the map is running. */
import TOWNS from 'places-map:towns';
import D from '../data/woods-and-rails.json';
import STATION_SITES from '../data/station-sites.json' with { type: 'json' };
import WATER from '../data/water.json';
import RIVERS from '../data/rivers.json';
import { MARKS, GREENS } from './monuments.js';
import { banksOf } from './rivers.js';
import { borders } from './borders.js';
import { PAST, SHORT } from './constants.js';
import { clamp, xy, inPoly, distLine, box, chaikin, even, relax } from './util.js';
/* A line along a border can dip over it and back. A neighbour's stretch shorter than `SHORT`, between two of one town's, has its ends so close that each
   hides the other stretch (ends.js), so it stays with the town round it. The shortest goes first: what is left between two is then measured as joined.
   `runs`: a line's stretches, town by town, joined where they are and given back */
export function mend(runs) {
  const long = (i) => runs[i].b - runs[i].a;
  for (;;) {
    let least = 0;
    for (let i = 1; i + 1 < runs.length; i++) {
      const [a, s, b] = runs.slice(i - 1, i + 2);
      if (s.t && a.t && a.t === b.t && long(i) < SHORT && (!least || long(i) < long(least))) least = i;
    }
    if (!least) return runs;
    const [a, s, b] = runs.slice(least - 1, least + 2);
    runs.splice(least - 1, 3, { t: a.t, a: a.a, b: b.b, p: [...a.p, ...s.p.slice(1), ...b.p.slice(1)] });
  }
}
function localTrack(points, anchor) {
  let nearest = { d: Infinity, i: 1, t: 0, q: points[0] };
  for (let i = 1; i < points.length; i++) {
    const [a,b] = [points[i-1],points[i]], dx=b[0]-a[0],dy=b[1]-a[1];
    const t=clamp(((anchor[0]-a[0])*dx+(anchor[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
    const q=[a[0]+dx*t,a[1]+dy*t], d=Math.hypot(anchor[0]-q[0],anchor[1]-q[1]);
    if(d<nearest.d) nearest={d,i,t,q};
  }
  const offset=anchor.map((v,k)=>v-nearest.q[k]);
  if(nearest.d>0.75 || nearest.d<0.002) return points; // never a speculative route move
  const out=[...points.slice(0,nearest.i),nearest.q,...points.slice(nearest.i)];
  const along=[0]; for(let i=1;i<out.length;i++)along.push(along[i-1]+Math.hypot(out[i][0]-out[i-1][0],out[i][1]-out[i-1][1]));
  const mid=along[nearest.i];
  return out.map((q,i)=>{
    const t=clamp(Math.abs(along[i]-mid)/2.6,0,1), k=1-t*t*(3-2*t);
    return q.map((v,j)=>v+offset[j]*k);
  }).filter((q,i,a)=>i===0||Math.hypot(q[0]-a[i-1][0],q[1]-a[i-1][1])>0.001);
}
export function shapes() {
  const outlines = borders(TOWNS.map((t) => t.border.map((p) => xy(...p))));
  const towns = TOWNS.map((t, i) => {
    const poly = outlines[i];
    return { ...t, i, poly, box: box(poly), c: xy(t.centre.lon, t.centre.lat) };
  });
  const townOf = (p) =>
    towns.find((t) => p[0] >= t.box[0] && p[0] <= t.box[2] && p[1] >= t.box[1] && p[1] <= t.box[3] && inPoly(...p, t.poly));
  const raw = Object.fromEntries(D.routes.map((r) => [r.n, r.p]));
  {
    const q = raw.wanstead;
    let k = 14,
      b = 1e9;
    for (let i = 14; i < q.length; i++) {
      const d = Math.hypot(q[i][0] - 0.00864, q[i][1] - 51.5688);
      if (d < b) {
        b = d;
        k = i;
      }
    }
    raw.wanstead = [q[0], ...q.slice(k)];
  }
  /* on from Leytonstone through Leyton to Stratford, following the real line, then off towards Mile End */
  const south = [
    [0.0036, 51.56263],
    [-0.00546, 51.55659],
    [-0.00661, 51.55577],
    [-0.0074, 51.552],
    [-0.0053, 51.5475],
    [-0.0033, 51.5417],
    [-0.0062, 51.5385],
    [-0.0125, 51.5345],
  ];
  /* the Overground's own tracks through Walthamstow and Leyton (scripts/build-places-land.js) */
  const lines = Object.fromEntries(D.lines.map((r) => [r.n, r.p]));
  /* `startOpen`: a train can go out at that end too, over the edge of the land. `high`: from here to
     here it runs on arches, over the streets and over the Central line. `on`: where it runs on to from its start, past what is known
     of it. `mouth`: where it goes into its tunnel. From there back to its start it is under the ground: `under` is how far along that is,
     and `up` is what of it is over the ground. Its trains run there all the same, unseen. OpenStreetMap has the Central line's tunnel from
     51.5710, 0.0111, where it still lies on the main line; the mouth is a little further on, where the two are apart on this map */
  const defs = [
    { n: 'main', k: 'central', p: [STATION_SITES['station-epping'].terminalTrack.centre, ...raw.main, ...south], trains: 2 },
    { n: 'wanstead', k: 'central', p: [...[...raw.wanstead].reverse(), ...south], trains: 1, startOpen: 1, on: [0.0663, 51.5765], mouth: [0.0157, 51.57205] },
    { n: 'roding', k: 'central', p: [...raw.roding, STATION_SITES['station-roding-valley'].terminalTrack.centre], trains: 0 },
    { n: 'chingford', k: 'over', p: [STATION_SITES['station-chingford'].terminalTrack.centre, ...[...raw.chingford].reverse(), ...lines.chingford.slice(1)], trains: 1 },
    { n: 'barking', k: 'over', p: lines.barking, trains: 1, startOpen: 1, high: [[-0.0115, 51.5725], [0.0095, 51.5622]] },
  ];
  const routes = defs.map((r) => {
    let p = relax(
      even(
        chaikin(
          r.p.map((q) => xy(...q)),
          false,
          2,
        ),
        0.6,
        false,
      ),
      12,
      false,
    );
    // Keep the surveyed station corridors on their actual railway. The
    // source is the centre of the mapped passenger tracks, not a station pin.
    // Correct only the local lateral deviation of the smoothed line, fading it
    // to zero on its existing approaches instead of shifting the whole route.
    for (const { railAnchor } of Object.values(STATION_SITES)) if (railAnchor?.route === r.n) {
      p = localTrack(p, xy(...railAnchor.centre));
    }
    if (r.on) {
      const from = xy(...r.on);
      const n = Math.ceil(Math.hypot(from[0] - p[0][0], from[1] - p[0][1]) / 0.6);
      p = [...Array.from({ length: n }, (_, i) => [0, 1].map((k) => from[k] + ((p[0][k] - from[k]) * i) / n)), ...p];
    }
    const cum = [0];
    const spur = Math.round(PAST / 0.6);
    if (r.trains) {
      let k = p.length - 1;
      while (k > 0 && !townOf(p[k])) k--;
      p = p.slice(0, k + 1 + spur);
    }
    if (r.startOpen) p = p.slice(Math.max(0, p.findIndex((q) => townOf(q)) - spur));
    for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    /* how far along it is the nearest to a place */
    const by = (place) => {
      const [x, y] = xy(...place);
      const d = p.map((q) => Math.hypot(q[0] - x, q[1] - y));
      return cum[d.indexOf(Math.min(...d))];
    };
    const under = r.mouth ? by(r.mouth) : 0;
    const up = under ? p.filter((_, i) => cum[i] >= under) : p;
    return { ...r, p, cum, len: cum[cum.length - 1], stops: [], high: r.high?.map(by), under, up };
  });
  const where = (r, d) => {
    d = clamp(d, 0, r.len);
    let lo = 1,
      hi = r.p.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      r.cum[m] < d ? (lo = m + 1) : (hi = m);
    }
    const a = r.p[lo - 1],
      b = r.p[lo],
      u = (d - r.cum[lo - 1]) / (r.cum[lo] - r.cum[lo - 1] || 1);
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  };
  const list = [
    ...D.stations.map((s) => ({ n: s.n, p: xy(s.x, s.y), central: s.central })),
    { n: 'Leyton', p: xy(-0.0054, 51.5566), central: true },
    /* the Victoria line under it is not on the map, but its sign is the one the station is known by */
    { n: 'Walthamstow Central', p: xy(-0.01985, 51.58294), line: 'chingford', tube: true, for: 'walthamstow' },
    { n: 'St James Street', p: xy(-0.03292, 51.58087), line: 'chingford' },
    { n: 'Blackhorse Road', p: xy(-0.04112, 51.58656), line: 'barking' },
    { n: 'Walthamstow Queen’s Road', p: xy(-0.02385, 51.58151), line: 'barking' },
    { n: 'Leyton Midland Road', p: xy(-0.00805, 51.56973), line: 'barking' },
    { n: 'Leytonstone High Road', p: xy(0.00839, 51.56329), line: 'barking' },
  ].filter((s) => townOf(s.p) || towns.some((t) => distLine(...s.p, t.poly, true) < 1.5));
  for (const s of list) {
    let on = null,
      best = 5;
    for (const r of routes) {
      if (s.line ? s.line !== r.n : s.central !== (r.k === 'central') || r.n === 'barking') continue;
      let b = 1e9,
        at = 0,
        q = null;
      r.p.forEach((v, i) => {
        const d = Math.hypot(v[0] - s.p[0], v[1] - s.p[1]);
        if (d < b) {
          b = d;
          at = r.cum[i];
          q = v;
        }
      });
      if (b < 5) {
        r.stops.push(at);
        (s.dist ||= {})[r.n] = at;
        if (b < best) {
          best = b;
          on = q;
        }
      }
    }
    if (on) s.p = on;
    s.town = townOf(s.p) || null;
  }
  for (const t of towns) t.station = list.find((s) => s.for === t.slug || s.n === t.name);
  for (const r of routes) {
    r.stops.sort((a, b) => a - b);
    r.spans = {};
    r.runs = [];
    /* which stretch of line belongs to which town, so it rises with the land */
    let cur = null;
    for (let i = 0; i < r.p.length; i++) {
      const t = townOf(r.p[i]) || null;
      if (!cur || cur.t !== t) {
        if (cur) {
          cur.p.push(r.p[i]);
          cur.b = r.cum[i];
        }
        cur = { t, p: [r.p[i]], a: r.cum[i], b: r.cum[i] };
        r.runs.push(cur);
      } else {
        cur.p.push(r.p[i]);
        cur.b = r.cum[i];
      }
    }
    mend(r.runs);
    for (const s of r.runs) if (s.t) (r.spans[s.t.slug] = r.spans[s.t.slug] || []).push([s.a, s.b]);
  }
  const marks = MARKS.map((m, i) => ({
    ...m,
    p: xy(m.x, m.y),
    town: towns.find((t) => t.slug === m.t),
    order: MARKS.slice(0, i).filter((o) => o.t === m.t).length,
  }));
  const greens = GREENS.map((v) => ({
    rings: v.rings.map((r) =>
      relax(
        even(
          r.map((p) => xy(...p)),
          0.35,
          true,
        ),
        3,
        true,
      ),
    ),
  }));
  const onGreen = (x, y, pad) => greens.find((v) => v.rings.some((r) => inPoly(x, y, r) || distLine(x, y, r, true) < pad));
  return {
    towns,
    townOf,
    routes,
    stations: list,
    marks,
    greens,
    onGreen,
    where,
    /* the forest itself, and the woods that are not part of it */
    forest: [...D.forest, ...D.woods].map((r) => r.map((p) => xy(...p))),
    water: [...WATER.map((v) => v.o), ...RIVERS.map(banksOf)],
    ponds: WATER.filter((v) => v.n)
      .map((v) => {
        const b = box(v.o);
        return { o: v.o, q: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] };
      })
      .filter((v) => townOf(v.q)),
  };
}
