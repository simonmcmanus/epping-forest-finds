/* The homepage's story over the same map: the camera goes where the page has been scrolled to, signs say what is there,
   one walk at a time is drawn on the land, and one tagged tree can be found. Only the homepage's bundle has this; the app's has
   quiet.js in its place (scripts/build-places-map.js). map.js, trains.js and index.js call it. */
import * as T from 'three';
import { cutouts, overLines } from '../cutouts.js';
import { CAR, SHARED, TAGGED } from '../constants.js';
import { METRE } from '../plan.js';
import { lonLat, clamp, distLine, lerp, smooth, xy } from '../util.js';
import KNOWN from 'places-map:fields';
import { MORE } from '../meadows.js';
import { shapeSheet, spread } from '../shaped.js';
import { SHAPE_SIZE, TREE } from '../stature.js';
import { grows } from './grows.js';
import { AMONG, COWS, ROUTE, SIGHTS, wayTo, madeHerd } from './hunt.js';
import { SIGNS, apart as roomy, clear, gather, lifts, signs, spaced } from './signs.js';
import { berth, kerbs, station } from './station.js';
import { LEANS, OVER_TREES, apart, overAll, stops } from './stops.js';
import { cheer } from './cheer.js';
import { nearby } from './near.js';
import { PUSHED, drop } from './drop.js';
import { OVER as MET, plate, veterans } from './veterans.js';
import { NEVER } from './walk-lines.js';
import { walkNames } from './walk-names.js';
import { walks } from './walks.js';
import { HOLD, LATER, NAME, wave } from './wave.js';

const BASE = '/assets/home/story/';
const SHAPES = '/assets/home/shapes/';
/* the longest that a pointer from a town's name may be, against how far the towns are apart on the screen (names.js) */
const FEW = 0.4;
/* the tagged oak's picture, on which a blank tag is painted */
const OAK = { w: 460, h: 597 };
/* its tag is this wide on the screen: [phone, wider], and no wider than this share of the tree's height */
const TAG = [60, 70];
const WIDEST = 0.42;

/* is this collar in one of the pastures that are shown, or beside it? In map units */
const ASIDE = 2.7;
const grazes = ({ lon, lat }) => {
  const [x, y] = xy(lon, lat);
  return KNOWN.some(({ box: [l, t, r, b] }) => x > l - ASIDE && x < r + ASIDE && y > t - ASIDE && y < b + ASIDE);
};
/* What the page hands over, made whole: it has no 2D map, and the insets can be asked for at a stop we are not at */
export function hosted(host) {
  let clear = null;
  /* where "you" are while the story shows the way to the cows or to Woodford's landmarks */
  let stands = null;
  return {
    viewport: () => ({ scale: 1, tx: 0, ty: 0 }),
    onTown: () => {},
    onOpen: () => {},
    /* the 3D shapes are seen from further off than in the app: half as large (scripts/build_home_shapes.py) */
    pictured: (id) => (/^(shaped|platforms)\//.test(id) ? `${SHAPES}${id}.webp` : null),
    ...host,
    you: () => stands || host.you?.() || null,
    stand(at) {
      stands = at;
    },
    /* with no collar near a pasture that this land has, the pastures have cows of their own, as with no answer at all */
    cows() {
      const seen = host.cows?.() || [];
      return seen.some(grazes) ? seen : [];
    },
    mapCanvas: host.mapCanvas || Object.assign(document.createElement('canvas'), { width: 0, height: 0 }),
    insets: () => clear || host.insets(),
    within(insets, what) {
      const was = clear;
      clear = insets;
      try {
        return what();
      } finally {
        clear = was;
      }
    },
  };
}

/* what the page can ask of the story, on top of the map's own */
export const storyApi = (tale, touched, drive) => ({
  look(o) {
    const next = tale.look(o);
    touched();
    return next;
  },
  light(...a) {
    tale.light(...a);
    touched();
  },
  walks(list) {
    tale.walks(list);
    touched();
  },
  stroll(id, how) {
    tale.stroll(id, how);
    touched();
  },
  /* the ways to the pastures, [{ from, line: [[lon, lat]], metres }], and the herds that there are then, the nearest first: { from, start, at, metres, seen, cows }, with where the
     way to it begins and ends on the map, [lon, lat], how far it is to walk and whether a collar has been reported there (hunt.js). All but the last are null for one that has no way */
  ways(list) {
    tale.ways(list);
    touched();
  },
  /* the walk round the veteran trees: { line: [[lon, lat]], colour } */
  veterans(walk) {
    tale.veterans(walk);
    touched();
  },
  /* the walk to Woodford's landmarks, one part of it after the other: { legs: [{ line: [[lon, lat]] }] } */
  sights(walk) {
    tale.sights(walk);
    touched();
  },
  herds: () => tale.herds(),
  far: (at) => tale.far(at),
  tag: () => tale.tag(),
  met: (i) => tale.met(i),
  stops: () => tale.stops(),
  signed: () => tale.signed(),
  /* a tree has been checked: the veteran tree of this number, or the tagged one for 'tag' */
  cheer(which) {
    tale.cheer(which);
    touched();
  },
  point(slug) {
    tale.point(slug);
    touched();
  },
  streets: (slugs) => tale.streets(slugs),
  /* What really runs at Leytonstone station while it is started: the buses on the map, and for the page's board { rows: [{ kind: 'tube' | 'bus', line, to, seconds }], at }
     or null with nothing true to show (station.js) */
  station: (how) => station({ ...how, drive }),
});

/* One train goes where the page has been scrolled to, and waits where it is told to. Another on its line that is no further ahead of it than this
   and going its way turns back, so that it never comes up against one. While it waits none comes to stand with it: they turn back before they are
   in view, and one that is as near as `BESIDE` already goes on out of there without a stop, or back if it came up behind */
const AHEAD = 45;
const BESIDE = 20;
/* in seconds */
const FADES = 0.3;
/* a train that reaches into the picture may have its middle outside it, by this share of half of that */
const NEARLY_IN = 1.2;
/* every look at all of the forest is from further off than this, in map units, and none at a train */
const FAR = 240;
/* A level bridge, on a road with no room to rise, would cut down through the followed train, which is drawn large: here there is none (bridges.js) */
export const LEVEL_BRIDGES = false;
/* The followed train has its whole journey to itself, as its card says that it alone is made up: no other is in the picture on any line, nor one left in a
   yard, from the first stop that it is at to the last */
export const alone = ({ mix }) => mix.slice(0, 2).some(([look]) => [...(look.ride || []), look].some((o) => o.between || o.train));
/* the real buses are those of this station, and come up only there */
const BUSES = 'Leytonstone';
const atBuses = ({ mix }) => mix.slice(0, 2).some(([look]) => [...(look.ride || []), look].some((o) => o.between?.includes(BUSES) || o.train?.includes(BUSES)));
export function leader(fleet) {
  let led = null;
  let only = false;
  let sees = () => false;
  return {
    /* the camera is so far off that a train is only a mark on the land: one that is to go fades, and one that is to come again fades in, neither waiting to be out of the picture first */
    far: false,
    /* No train but the led one is to be in the picture, or with `on` false they may all be again. One that is in it drives on out of it with no stop, and only out of it is
       one put away or brought back. `at once`: with no movement wanted there is no way out to drive */
    alone(on, seen, atOnce) {
      [only, sees] = [on, seen];
      if (atOnce) for (const o of fleet) o.here = (o.away = on && o !== led?.f) ? 0 : 1;
    },
    has: (f) => f === led?.f,
    /* how far along its line the led one is going */
    to: () => led.d,
    /* `halted`: the others stand still, so one that is in the picture cannot leave it and fades there */
    drive(dt, halted = false) {
      const fades = halted || this.far;
      for (const o of fleet) {
        const ours = o === led?.f;
        o.through = only && !ours;
        if (!!o.away !== (only && !ours) && (ours || fades || !o.cars?.some(sees))) o.away = only && !ours;
        if (o.away) {
          o.here = fades ? clamp((o.here ?? 1) - dt / FADES, 0, 1) : 0;
          continue;
        }
        if (o.here < 1) o.here = clamp(o.here + dt / FADES, 0, 1);
      }
      if (!led) return;
      const { f } = led;
      f.d += (led.d - f.d) * (1 - Math.exp(-7 * dt));
      /* turned round, it goes over to the other track as it draws away */
      f.lane += clamp(f.dir - f.lane, -dt * 1.6, dt * 1.6);
      for (const o of fleet) {
        const more = o.r.n === f.r.n ? 0 : f.r.k === 'central' && o.r.k === 'central' && f.r.len - f.d < SHARED ? f.r.len - o.r.len : null;
        if (o === f || more === null) continue;
        const d = o.d + more;
        const far = (d - f.d) * f.dir;
        if (Math.abs(far) > AHEAD) continue;
        const same = o.dir === f.dir;
        const comes = (d - led.d) * o.dir < 0;
        if (led.waits ? comes && (same || Math.abs(far) > BESIDE) : same && far > 0) Object.assign(o, { dir: -o.dir, v: 0, dwell: 0 });
        else if (led.waits && Math.abs(far) < BESIDE) Object.assign(o, { through: true, dwell: 0 });
      }
    },
    /* `o`: the line, how far along it and which way, if it is to go, or null to let it run on. `still`: with no movement wanted */
    hold(o, still) {
      const f = o && fleet.find((v) => v.r.n === o.r.n);
      if (led && led.f !== f) Object.assign(led.f, { v: 0, dwell: 0.6 });
      led = f ? { f, d: o.d, waits: !o.way } : null;
      if (!f) return;
      if (o.way) f.dir = o.way;
      if (still) Object.assign(f, { away: false, here: 1 });
      if (still || Math.abs(f.d - o.d) > 25) Object.assign(f, { d: o.d, lane: f.dir });
    },
  };
}

/* A glade is kept clear in front of the tagged tree, as wide as the view that comes to it from `yaw`, for as long as the reader is there: 1 for a tree
   that stays, 0.5 for one in that glade and 0 for the one whose place the tagged tree has. `near`: among the real trees, otherwise among
   the larger ones that are there before those */
const [ox, oy] = xy(TAGGED.lon, TAGGED.lat);
export function room(x, y, near, yaw, met = null) {
  /* and one round each of the veteran trees, which are seen from above and drawn larger than life for that, longer in front of it: `met` has their places, and the side that they are seen from.
     Some stand in the glade of another, and none but themselves in their own place */
  let glade = 1;
  if (met) for (const [mx, my] of met.places) {
    const k = MET * (near ? TREE : 0.9);
    const [dx, dy] = [(x - mx) / k, (y - my) / k];
    if (Math.abs(dx) > 7 || Math.abs(dy) > 7) continue;
    if (Math.hypot(dx, dy) < 0.3) return 0;
    const [s, c] = [Math.sin(met.yaw), Math.cos(met.yaw)];
    const [ahead, side] = [dx * s + dy * c, dx * c - dy * s];
    if (((ahead - 1.2) / 3.9) ** 2 + (side / 2.7) ** 2 < 1) glade = 0.5;
  }
  if (glade < 1) return glade;
  const k = TAGGED.over * (near ? TREE : 0.66);
  const [dx, dy] = [(x - ox) / k, (y - oy) / k];
  /* most of a town's trees are nowhere near it, and this is asked of all of them at once */
  if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return 1;
  const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  if (Math.hypot(dx, dy) < 0.3) return 0;
  const [ahead, side] = [dx * s + dy * c, dx * c - dy * s];
  return ahead > -0.35 && ahead < 6 && Math.abs(side) < 0.72 + 0.62 * Math.max(0, ahead) ? 0.5 : 1;
}
/* with nothing falling onto the land (drop.js) */
const STILL = { hit: { value: new T.Vector4(0, 0, 99, 0) }, span: { value: 1 } };
/* Teaches a town's trees (cutouts.js) to make way: for the tagged oak (`room`, by how much of its `glade` there is), and for the walk that
   is there, shrinking to a little over a third as its head has come by them (`path`, how far along it that is, against `trod`). They are pushed by what falls onto the land (`hit` and `span`, drop.js) */
export function dress(mesh, near, trod, glade = { value: 0 }, yaw = 0, met = null, { hit, span } = STILL) {
  const { geometry, material } = mesh;
  const at = geometry.attributes.at;
  geometry.setAttribute('room', new T.InstancedBufferAttribute(Float32Array.from({ length: at.count }, (_, i) => room(at.getX(i), at.getZ(i), near, yaw, met)), 1));
  geometry.setAttribute('path', new T.InstancedBufferAttribute(new Float32Array(at.count).fill(NEVER), 1));
  Object.assign(material.uniforms, { trod, glade, hit, span });
  material.vertexShader = material.vertexShader
    .replace('void main(){', `attribute float path,room;uniform vec2 trod;uniform float glade;${PUSHED.uniforms}\n      void main(){`)
    .replace('float gr=grow*', 'float gr=clamp(room*2.-glade,0.,1.)*(1.-.62*trod.y*smoothstep(0.,1.5,trod.x-path))*grow*')
    .replace('vec3 p=a+', `${PUSHED.glsl}vec3 p=a+hp+`);
  material.needsUpdate = true;
  mesh.userData.story = { near, yaw, turned: met?.yaw, by: null, open: false };
}
/* the reader comes to these trees from another side than was thought */
function turnGlade({ geometry, userData: { story: s } }, yaw, met) {
  const { at, room: own } = geometry.attributes;
  for (let i = 0; i < at.count; i++) own.array[i] = room(at.getX(i), at.getZ(i), s.near, yaw, met);
  own.needsUpdate = true;
  s.yaw = yaw;
  s.turned = met.yaw;
}
/* No tree of a town whose `box` is further than this from the tagged tree, or from the veteran trees, is in a glade of theirs (`room`), whichever side they are seen from */
const GLADE = 8 * TAGGED.over * Math.max(TREE, 0.66);
const hasGlade = ([l, t, r, b], places) => places.some(([x, y]) => x > l - GLADE && x < r + GLADE && y > t - GLADE && y < b + GLADE);
/* Those trees that are in the way of the walk that `by` belongs to. A town's own trees are smaller than those that stand for a wood */
export function makeWay(mesh, by) {
  const { story: s } = mesh.userData;
  const { at, path } = mesh.geometry.attributes;
  if (s.open) path.array.fill(NEVER);
  const were = s.open;
  s.open = false;
  for (let i = 0; i < at.count; i++) {
    const d = by.at(at.getX(i), at.getZ(i), s.near ? 0.42 : 1);
    if (d === NEVER) continue;
    path.array[i] = d;
    s.open = true;
  }
  s.by = by;
  if (were || s.open) path.needsUpdate = true;
}

/* Places so near each other share a sign, in map units, and there are no more signs of a kind than this: [phone, wider]. Trees are everywhere and ponds are few, so each
   has signs of its own, and a pond's steps aside for a tree's. There is a little history in many places, so a sign of it stands for more of the land */
const GATHERED = { wild: [[23, 9], [16, 15]], history: [[21, 18], [17, 30]], other: [[17, 18], [12, 30]] };
const KINDS = { wild: [(p) => !p[3].includes('pond'), (p) => p[3].includes('pond')] };
/* so high over the land they stand */
const UP = 5;
/* and over a herd, at so many times the height of its cows. The next herd's comes up so many seconds after it */
const OVER_COWS = 1.4;
const NEXT = 0.3;

/* how large the train that is followed is, and how long one that waits is on the screen, in pixels: [phone, wider]. The tracks are as wide as
   their trains, or those that go the other way would come through them */
const RUNS = 0.56;
const WAITS = [92, 150];
/* and a bus beside it is so much larger than it is beside other trains */
const BUS = 1.8;
/* the camera is nearly there when it has this share of how far off it is to be still to go */
const COMES = 0.15;
/* One that the line on the land comes to is drawn after that, which passes behind it, and so among what can be seen through */
const OVER = 25;

export function story({ W, groups, scene, host, canvas, cam, to, size, phone, calm, fit, everything, whole, night, changed, aim, tilt, dive, point, hop, covers, ready, up, detail, reframe, larger, framed, tallest, london, art, using, youSpot }) {
  const base = host.storyBase || BASE;
  const home = W.townOf([ox, oy]);
  /* Where things will be on the screen once the camera has come to the view that `where` gives, [look, how far through it, insets]: `on(x, y)` for a place on the land, so `high` over
     it, `under` for the way back, null off the land, and the clear `room` there. The same one for as long as none of that changes, and null with no view. Every frame asks for
     it, so the view itself is only looked at again once the page has moved or the screen has another size */
  function lens(high, where) {
    let eye = null;
    let rest = null;
    let last = {};
    const v = new T.Vector3();
    const found = (at, w, h) => {
      if (!at) return null;
      const { left = 0, top = 0, right = 0, bottom = 0 } = at[2] || {};
      const key = JSON.stringify([w, h, at]);
      if (rest?.key === key) return rest;
      eye ||= cam.clone();
      eye.fov = cam.fov;
      host.within(at[2], () => aim(eye, view.view(...at)));
      const on = (x, y) => {
        v.set(x, high, y).project(eye);
        return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
      };
      const under = (x, y) => {
        const { x: ex, y: ey, z: ez } = eye.position;
        v.set((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(eye).sub(eye.position);
        const land = [ex + (v.x * (high - ey)) / v.y, ez + (v.z * (high - ey)) / v.y];
        return W.townOf(land) ? land : null;
      };
      return (rest = { key, on, under, room: [left + 8, top + 8, w - right - 8, h - bottom - 8] });
    };
    return (id) => {
      const { w, h } = size();
      if (last.looking !== looking || last.id !== id || last.w !== w || last.h !== h) last = { looking, id, w, h, view: found(where(id), w, h) };
      return last.view;
    };
  }
  /* the top of a building as it is drawn right now */
  const roof = (m) => (m.mesh?.visible ? [m.q[0], Math.max(0, m.pop) * m.H * m.size * (m.solid?.on ? (m.solid.shape.size ?? SHAPE_SIZE) : 1), m.q[1]] : null);
  const strolls = walks({ W, scene, night, cam, size, phone, roof });
  const signed = walkNames({ scene, night, cam, size, phone, badges: `${BASE}walk-badges.webp` });
  /* The way to each herd, once the page has handed over the ways: worked out only once, until the herds have been laid out again. The one that is gone to is laid on the land.
     Until the ways have come, or if they never do, the herds are told of all the same, with no distance: the camera goes to the forest's own then too, so it has to be the first of them */
  let ways = null;
  let found = new WeakMap();
  let laid = null;
  function wayOf(h) {
    if (!found.has(h)) {
      const way = ways && wayTo(ways, h);
      found.set(h, { way, told: { from: way?.from ?? null, start: way?.line[0] ?? null, at: way?.line.at(-1) ?? null, metres: way?.metres ?? null, seen: !!h.made || h.serials.length > 0, cows: h.made ? h.spots.map(({ at }, i) => ({ serial: `made-${i}`, metres: way?.metres ?? null, at: lonLat(...at) })) : way?.cows ?? [] } });
    }
    return found.get(h);
  }
  function hunt(h) {
    const way = wayOf(h)?.way;
    if (!way) return null;
    if (laid?.h !== h) {
      strolls.lay(COWS, { line: way.line, colour: ROUTE[0], dusky: ROUTE[1] });
      laid = { h, start: { lon: way.line[0][0], lat: way.line[0][1] } };
    }
    const route = strolls.route(COWS);
    return route ? { id: COWS, route } : null;
  }
  /* How far along the walk to Woodford's landmarks its line is, once the page has handed that over: at 1 it has come to the first of them, at 2 to the second */
  let sights = null;
  function traced(k) {
    const route = sights && strolls.route(SIGHTS);
    if (!route) return null;
    if (!sights.ends) {
      const way = route.runs.flat();
      sights.ends = [0, ...sights.legs.map(({ line }) => {
        const [x, y] = xy(...line.at(-1));
        return way.reduce((a, b) => (Math.hypot(b[0] - x, b[1] - y) < Math.hypot(a[0] - x, a[1] - y) ? b : a))[2];
      })];
    }
    const { ends } = sights;
    const n = Math.min(Math.floor(k), ends.length - 2);
    return { id: SIGHTS, head: lerp(ends[n], ends[n + 1], k - n) };
  }
  const far = (h) => wayOf(h)?.told.metres ?? Infinity;
  /* how large the train is drawn */
  let large = RUNS;
  const view = stops({ W, size, phone, tilt, fit, cam, insets: () => host.insets(), within: host.within, everything, whole, walk: strolls.route, veterans: host.veterans, finds: host.finds?.places, hunt, traced, far, shaped: (m, yaw) => (shapeSheet(m) && shapes.has(shapeSheet(m)) ? spread(m, yaw) : null), tall: tallest, arrived: (town) => town?.arrive, calm });
  const trod = { value: strolls.trod };
  /* the app's 3D shapes at the stops (near.js), and the lines on the ground that none of them may hide */
  const shapes = nearby({
    W, art, aim, within: host.within, rests: view.rests, size, phone, calm, cam, to, tall: tallest, framed, covers, changed, using, told: host.told,
    ways: () => strolls.route(SIGHTS)?.runs || [],
    /* a reader may have come to a poor connection, or to saving data, since the page asked for the forest */
    spare: () => { const { saveData, effectiveType = '4g' } = globalThis.navigator?.connection || {}; return !saveData && effectiveType === '4g'; },
  });
  /* how much of the glade in front of the tagged tree there is, and the side that it is seen from */
  const glade = { value: 0 };
  let facing = 0;
  /* and the veteran trees, with the side that those are seen from, and which of them is told of */
  const others = veterans({ W, groups, list: host.veterans, art, night, cam, size, phone, calm, changed });
  const met = { places: others.places, yaw: 0 };
  const glades = [];
  /* on the ground those that made way for it have no shadow, and the tagged tree has a larger one */
  const inGlade = [[ox, oy], ...others.places];
  for (const t of W.towns) t.shade = (x, y) => (!glade.value || inGlade.every(([a, b]) => Math.abs(x - a) > 3 || Math.abs(y - b) > 3) ? 1 : [1.7, 0, 1][room(x, y, true, facing, met) * 2]);
  let looking = null;
  /* the picture of the landmark that is shown, large */
  let finest = null;
  let fleet = null;
  let lead = null;
  const beside = kerbs(W.routes.map((r) => r.up));
  /* and clear of the train that waits. So large as they are here, two that pass one another need more than their whole width between them: each keeps so many halves of it to the left */
  const LEFT = 1.4;
  const kerb = (at, on, slim, half, long) => {
    const road = berth(beside(at, on, slim, (1 + LEFT) * half), waits(slim), half, long);
    return [road[0] + on[1] * LEFT * half, road[1] - on[0] * LEFT * half];
  };
  /* where it stands, how it lies and how the camera looks at it, or null while none does */
  const waits = (slim) => {
    if (!riding || riding.way || !(part.stand > 0)) return null;
    const [p, q] = [-0.35, 0.35].map((by) => W.where(riding.r, riding.d + by));
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const { elements: e } = cam.matrixWorld;
    const back = Math.hypot(e[8], e[10]) || 1;
    return {
      at: W.where(riding.r, riding.d), line: [(q[0] - p[0]) / l, (q[1] - p[1]) / l], half: 1.5 * CAR.S * large, bed: slim, tall: CAR.H * CAR.K * large,
      eye: [e[8] / back, e[10] / back], slant: back / Math.max(0.3, e[9]), there: part.stand,
    };
  };
  /* The buses come up once the camera is nearly there, and not while it is on its way over the land. Those that are there stay as it leaves */
  let nearly = false;
  const arrived = () => {
    const { x, z, yaw, pitch, dist } = to;
    const flat = Math.cos(pitch) * dist;
    return part.stand > 0.95 && Math.hypot(cam.position.x - x - Math.sin(yaw) * flat, cam.position.y - Math.sin(pitch) * dist, cam.position.z - z - Math.cos(yaw) * flat) < COMES * dist;
  };
  /* is this carriage in the picture? One just outside it counts, as it reaches further than its middle */
  const spot = new T.Vector3();
  const seen = ({ x, z }) => {
    spot.set(x, 0, z).project(cam);
    return Math.abs(spot.x) < NEARLY_IN && Math.abs(spot.y) < NEARLY_IN && Math.abs(spot.z) < 1;
  };
  let riding = null;
  /* the landmark that is shown, and how tall it is to be */
  let star = null;
  /* those that are only to be recognised, each with how many pixels tall */
  let raised = [];
  /* the way to the cows that the camera goes along, and how far along that its line is */
  let trail = null;
  /* what the search for the cows has come to: { known, picked, near }, or null away from it */
  let search = null;
  /* the view that the tagged tree's stop ends in, or that of all the veteran trees, and the insets there, from when the camera sets off for it until it leaves */
  let ahead = null;
  /* how tall the tagged tree was when the view was last worked out: it comes down to size as its town's streets arrive */
  let aimedAt = 0;
  let restKey = '';
  let dead = false;
  let now = 0;
  /* how much of the way in it is to the train, the cows and the tag */
  const nowhere = { rail: 0, stand: 0, herd: 0, tag: 0, glade: 0, met: null };
  let part = nowhere;
  /* how large a train is that is this long on the screen from here */
  const waiting = () => (WAITS[phone() ? 0 : 1] * 2 * Math.tan((cam.fov * Math.PI) / 360) * to.dist) / (size().h * 3 * CAR.S);
  const loose = () => !looking || !!host.free?.();

  /* ---------- the forest comes up over a still picture of itself, exactly as it is there and as still. Once it covers that, `done` is
     told, and a soft wave wakes it (wave.js). `t` is how long that has been on, in seconds. `until`: whether "You" may still come down on it, which is to set that wave off:
     it is waited for (`held`, for how long), but not for long. One that lands on a forest that is awake sets off a small wave of its own (`later`) ---------- */
  let waking = null;
  let later = null;
  /* the forest is up, and waits for it */
  const waitsForYou = () => !!waking?.until && waking.held > 0;
  /* "You" falls onto the map the first time that it is seen there */
  const falls = drop({ W, cam, size, host, calm, night, waking: () => !!waking && !waitsForYou(), soon: () => waitsForYou(), lands });
  function lands(at) {
    if (waking?.until) Object.assign(waking, { calls: wave(W, at), until: null });
    else if (!waking && host.stirs?.()) later = { t: 0, calls: wave(W, at) };
  }
  /* the part of a wave that comes in the next `dt` seconds. True while there is more */
  function runs(one, dt, strong = 1) {
    const { towns, marks, trees, hop: jump, kick, length } = one.calls;
    const was = one.t;
    one.t += dt;
    const comes = ({ at }) => at >= was && at < one.t;
    for (const { t, from } of towns.filter(comes)) hop(t, trees * strong, jump[phone() ? 0 : 1] * strong, marks ? 0 : kick, from);
    for (const { m } of marks?.filter(comes) || []) m.speed += kick * strong * m.bounce;
    return one.t <= length;
  }
  function awake(dt) {
    if (!waking || !covers()) return;
    if (waking.done) {
      waking.done(true);
      waking.done = null;
      /* nothing of the opening waits for its painting, which is larger than that of all the cows */
      plant();
      others.plant();
    }
    if (!waking.on || calm()) return void (waking = null);
    if (waking.until) {
      waking.held += dt;
      if (waking.until() && !host.stopped?.() && (falls.falling || waking.held < HOLD)) return;
      /* with the movement stopped, or the reader on the way on, while it was waited for or before that, as the forest came in, nothing shakes, and all the names are there */
      if (host.stopped?.() || host.stirs?.() === false) return void (waking = null);
      waking.until = null;
    }
    if (!runs(waking, dt)) waking = null;
  }

  /* ---------- the tagged oak, and its tag, which beats while the tree is being read ---------- */
  let oak = null;
  const joy = cheer();
  let beat = null;
  const loader = new T.TextureLoader();
  const load = (name) => loader.loadAsync(`${base}${name}`).then((t) => Object.assign(t, { colorSpace: T.SRGBColorSpace }));
  async function plantOak() {
    const painting = await load('oak.webp');
    if (dead) return painting.dispose();
    Object.assign(painting, { flipY: false, anisotropy: 4 });
    oak = cutouts(painting, [{ x: ox, y: oy, h: 1, w: OAK.w / OAK.h, z0: 0 }], { night });
    overLines(oak);
    /* the outline of a tag, and the tag with its number, which comes up over the blank one */
    const [ring, tag] = [plate(), plate(TAGGED.number)].map((face, i) => {
      const map = Object.assign(new T.CanvasTexture(face), { colorSpace: T.SRGBColorSpace });
      const s = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false }));
      s.renderOrder = 60 + i;
      s.visible = false;
      return s;
    });
    groups[home.i].add(oak, ring, tag);
    beat = { ring, tag, on: 0, at: null, w: 1 };
    changed();
  }
  /* The forest does without it if a picture of it does not come, and asks again when the reader next comes to it */
  let planted = null;
  const plant = () => {
    planted ||= plantOak().catch(() => {
      planted = null;
    });
  };
  /* Where in the mix of two stops the tagged tree, London and the veteran trees are: each time the page comes nearer to them, what is still missing is asked for */
  let comes = [-1, -1, -1];
  /* the camera is aimed by how tall the tagged tree is: at its own stop, and at the end of the walk to the herd beside it */
  let byTree = false;
  function fetchFor(o) {
    /* the oak is asked for as the train sets out for the station that it is near */
    const there = (v, key) => key in v || !!v.ride?.some((stop) => key in stop);
    const at = [['tagged', 'found'], ['london'], ['veterans']].map((keys) => (o ? o.mix.slice(0, 2).findIndex(([v]) => keys.some((key) => there(v, key))) : -1));
    [plant, london.load, others.plant].forEach((ask, i) => at[i] >= 0 && at[i] !== comes[i] && ask());
    comes = at;
    byTree = !!o && o.mix.slice(0, 2).some(([v]) => ['tagged', 'found', 'along'].some((key) => there(v, key)));
  }
  /* ---------- London, which the train comes out from behind where its line comes onto the land. It comes up as the camera is on its way there, goes down once the
     train is clear of it, and wherever else the camera goes ---------- */
  let visited = null;
  let place = null;
  function visits() {
    const at = (london.here && visited?.on && visited.at) || null;
    if (at === place) return;
    place = at;
    london.stand(at);
  }

  /* how tall most of the trees round it are drawn just now: larger than life from far off, and life-size from near */
  const woods = (town) => [town.fine, town.far].map((o) => o?.trees).find((o) => o?.visible)?.material.uniforms;
  function round(town = home) {
    const u = woods(town);
    return u ? u.grow.value * lerp(u.bulk.value, Math.max(u.bulk.value, u.giant.value.x), u.giant.value.y) : 0;
  }
  /* true while the tag is coming or going. The beat itself goes at the map's own pace at rest */
  function pulse(dt) {
    if (!oak) return false;
    const H = TAGGED.over * round();
    const there = dive.on || !H ? 0 : 1;
    const { at: place, more } = oak.geometry.attributes;
    place.setXYZW(0, ox, -0.017 * H, oy, H * there);
    more.setX(0, ((H * OAK.w) / OAK.h) * there);
    place.needsUpdate = more.needsUpdate = true;
    oak.visible = there > 0;
    const shakes = joy.step(dt, oak, ox, oy, H * there, calm());
    const goal = looking ? part.tag * there : 0;
    beat.on = calm() ? goal : lerp(beat.on, goal, 1 - Math.exp(-6 * dt));
    if (Math.abs(beat.on - goal) < 0.01) beat.on = goal;
    const { ring, tag, on } = beat;
    ring.visible = tag.visible = on > 0;
    if (!on) return shakes || beat.on !== goal;
    /* where the painted tag is on the painted tree, which leans back to face us */
    const wide = (H * OAK.w) / OAK.h;
    const e = cam.matrixWorld.elements;
    const pixel = (2 * Math.hypot(e[12] - ox, e[13], e[14] - oy) * Math.tan((cam.fov * Math.PI) / 360)) / size().h;
    beat.w = Math.min(TAG[phone() ? 0 : 1] * pixel, WIDEST * H);
    const lean = 0.55;
    const along = new T.Vector3(e[4] * lean, 1 - lean + e[5] * lean, e[6] * lean).normalize();
    beat.at = new T.Vector3(ox, -0.017 * H, oy).addScaledVector(along, H * 0.1993).addScaledVector(new T.Vector3(e[0], e[1], e[2]), -0.0348 * wide);
    const f = calm() ? 0.5 : (now / 1.7) % 1;
    const swell = calm() ? 0.6 : f < 0.5 ? Math.sin(f * 2 * Math.PI) ** 2 : 0;
    const set = (s, k) => {
      s.position.copy(beat.at);
      s.scale.set(beat.w * k, (beat.w * k * s.material.map.image.height) / s.material.map.image.width, 1);
      s.material.color.setScalar(1 - 0.3 * night.value);
    };
    set(tag, 1 + on * (0.1 + 0.45 * swell));
    tag.material.opacity = Math.min(1, on * 3) * joy.tag();
    set(ring, 1.3 + f * 2.4);
    ring.material.opacity = calm() ? 0 : on * (1 - f) ** 1.5 * 0.9 * joy.tag();
    return shakes || beat.on !== goal;
  }

  /* ---------- signs that say what is where. They stand where none lies over another in the view that they are read in, `read`: that of the stop which the
     page is at or on its way to, if all of the forest is seen there. The opening has none, and says no more of its view than what share the forest has ---------- */
  let lit = null;
  let flags = [];
  let list = null;
  let asked = 0;
  let dusk = 0;
  let read = null;
  const reading = lens(UP, readAt);
  function readAt() {
    const [a, b, t] = looking?.mix || [];
    const all = [a, b].filter((at) => at && overAll(at[0]) && Object.keys(at[0]).join() !== 'share').map(([look, , insets]) => [look, 0, insets]);
    return t < LEANS ? all[0] : all.at(-1);
  }
  const tall = () => SIGNS[phone() ? 0 : 1];
  function lay() {
    const [key, points] = lit;
    const [R, most] = (GATHERED[key] || GATHERED.other)[phone() ? 0 : 1];
    const inland = points.map(([lon, lat, n, icon]) => [...xy(lon, lat), n, icon]).filter(([x, y]) => W.townOf([x, y]));
    list = spaced((KINDS[key] || [() => true]).map((is) => gather(inland.filter(is), R, most)), read, tall());
  }
  function away() {
    asked++;
    for (const f of flags) f.going = true;
    changed();
  }
  async function raise() {
    away();
    const mine = asked;
    dusk = night.value > 0.5 ? 1 : 0;
    const f = await signs(list, (s) => groups[W.townOf([s.x, s.y])?.i] || scene, UP, dusk);
    if (dead || mine !== asked) return f.drop();
    flags.push({ ...f, age: 0, on: 1 });
    changed();
  }
  function flagging(dt, there) {
    const seen = (lit && fleet && reading()) || read;
    const anew = seen !== read && !(list && clear(list, seen.on, tall()));
    read = seen;
    if (anew) lay();
    if (anew || (list && (night.value > 0.5 ? 1 : 0) !== dusk)) raise().catch(host.onError);
    let busy = false;
    /* one of a card's own pixels on the screen */
    const px = (tall() / 108 / size().h) * 2 * Math.tan((cam.fov * Math.PI) / 360);
    for (const f of flags) {
      f.age += calm() ? 9 : dt;
      if (f.going) f.on = calm() ? 0 : Math.max(0, f.on - dt / 0.22);
      busy = f.step(f.age, f.on * there, px) || (f.going && f.on > 0) || busy;
      if (!f.on) f.drop();
    }
    flags = flags.filter((f) => f.on);
    return busy;
  }

  /* ---------- the herds that the search has found, each under a sign with how far it is to walk, in the page's words (`host.herdSign`), and so not before the ways have come. They come up one after another, the nearest
     first, and that one turns to the colours of the other time of day once it has been picked. The others go as the camera comes in to that one ---------- */
  let marks = [];
  const foot = new T.Vector3();
  function marking(dt, there) {
    const dark = night.value > 0.5 ? 1 : 0;
    const wanted = !search?.known || !fleet || !ways ? [] : view.herds()
      /* the made-up herd's sign speaks for the pasture of its own town too, which lies under it from here */
      .filter((h, i, all) => !i || !all[0].made || h.town !== all[0].town)
      .map((h, i) => ({ h, i, look: search.picked && !i ? 1 - dark : dark, ...host.herdSign?.(wayOf(h).told.metres) }));
    const same = (a, b) => a.h === b.h && a.look === b.look && a.text === b.text;
    for (const m of marks) if (!m.going && !wanted.some((o) => same(o, m))) m.going = true;
    for (const o of wanted) {
      if (marks.some((m) => !m.going && same(o, m))) continue;
      const mine = { ...o, age: marks.some((m) => m.h === o.h) ? 0 : -o.i * NEXT, on: 1, going: false, cards: null };
      marks.push(mine);
      signs([{ x: o.h.q[0], y: o.h.q[1], text: o.text, icon: o.icon }], () => groups[o.h.town.i], 0, o.look).then((cards) => {
        if (dead || !marks.includes(mine)) return cards.drop();
        mine.cards = cards;
        changed();
      }).catch(host.onError);
    }
    if (!marks.length) return false;
    let busy = false;
    const s = tall() / 108;
    const px = (s / size().h) * 2 * Math.tan((cam.fov * Math.PI) / 360);
    const edge = size().w - (host.insets()?.right || 0) - 8;
    /* those that are up already, and so do not move for this one, with how far down the screen each is */
    const stand = [];
    /* what a card is never over: "You", and the cards before it */
    const you = youSpot?.()?.bubble;
    const taken = you ? [[you[0], you[1], you[0] + you[2], you[1] + you[3]]] : [];
    for (const m of marks.sort((a, b) => a.i - b.i)) {
      if (m.going) m.on = calm() ? 0 : Math.max(0, m.on - dt / 0.22);
      if (m.cards) {
        m.age += calm() ? 9 : dt;
        busy = m.cards.step(m.age, m.on * there * (m.i ? 1 - smooth(0, 0.12, search?.near || 0) : 1), px) || busy;
        const high = OVER_COWS * m.h.H * (m.h.scale || 0);
        groups[m.h.town.i].localToWorld(foot.set(m.h.q[0], high, m.h.q[1])).project(cam);
        const [x, y] = [((foot.x + 1) / 2) * size().w, ((1 - foot.y) / 2) * size().h];
        const lift = Math.max(0, ...stand.filter((o) => o.h !== m.h).map((o) => lifts(o.y - y, s)));
        const box = m.cards.over(high, s, edge - x, lift)?.map((v, i) => v + (i % 2 ? y - lift : x));
        /* and higher still until it lies over none of those */
        let up = 0;
        for (let hit; box && (hit = taken.find((o) => box[0] < o[2] && o[0] < box[2] && box[1] - up < o[3] && o[1] < box[3] - up)); ) up = box[3] - hit[1] + 2;
        if (up) m.cards.over(high, s, edge - x, lift + up);
        m.box = box ? [box[0], box[1] - up, box[2], box[3] - up] : null;
        if (m.box && !m.going) taken.push(m.box);
        stand.push({ h: m.h, y: y - lift - up });
      }
      busy ||= m.going && m.on > 0;
      if (!m.on) m.cards?.drop();
    }
    marks = marks.filter((m) => m.on);
    return busy;
  }

  /* ---------- the tagged trees round Loughton: they light up together, each under a sign. The one that has been looked up, the first of them, turns to the colours of the other time of day, as the
     nearest herd does, and the others go. It goes too as the camera comes to the tree ---------- */
  const finds = (host.finds?.places || []).map(([lon, lat]) => xy(lon, lat));
  /* as they are seen once the camera is there */
  const spots = lens(OVER_TREES, () => looking?.mix.slice(0, 2).find(([o]) => o.found));
  let spotted = null;
  let lots = [];
  function finding(dt, there) {
    const dark = night.value > 0.5 ? 1 : 0;
    const wanted = !spotted?.share || !fleet ? [] : spotted.one ? [{ first: true, look: 1 - dark }] : [{ first: true, look: dark }, { first: false, look: dark }];
    const same = (a, b) => a.first === b.first && a.look === b.look;
    for (const l of lots) if (!wanted.some((o) => same(o, l))) l.going = true;
    for (const o of wanted) {
      if (lots.some((l) => !l.going && same(o, l))) continue;
      const mine = { ...o, age: 0, on: 1, going: false, cards: null };
      lots.push(mine);
      const seen = spots();
      const list = (o.first ? finds.slice(0, 1) : (seen ? roomy(finds, seen.on, tall()) : finds).slice(1)).map(([x, y]) => ({ x, y, text: '', icon: host.finds.icon }));
      signs(list, (s) => groups[W.townOf([s.x, s.y])?.i] || scene, OVER_TREES, o.look).then((cards) => {
        if (dead || !lots.includes(mine)) return cards.drop();
        mine.cards = cards;
        changed();
      }).catch(host.onError);
    }
    let busy = false;
    const px = (tall() / 108 / size().h) * 2 * Math.tan((cam.fov * Math.PI) / 360);
    for (const l of lots) {
      if (l.going) l.on = calm() ? 0 : Math.max(0, l.on - dt / 0.22);
      if (l.cards) {
        l.age += calm() ? 9 : dt;
        busy = l.cards.step(l.age, l.on * there * (spotted?.share ?? 0), px) || busy;
      }
      busy ||= l.going && l.on > 0;
      if (!l.on) l.cards?.drop();
    }
    lots = lots.filter((l) => l.on);
    return busy;
  }

  /* ---------- the parts of the forest by the line (`spots` of a look, [{ at: [lon, lat], text }]), each under a sign while the train goes past ---------- */
  let passed = [];
  function spotting(dt, there) {
    const [a, b, t] = looking?.mix || [];
    const wanted = fleet && a ? (t < 0.5 ? a : b)[0].spots : null;
    const dark = night.value > 0.5 ? 1 : 0;
    for (const p of passed) if (p.spots !== wanted || p.dark !== dark) p.going = true;
    if (wanted && !passed.some((p) => !p.going)) {
      const mine = { spots: wanted, dark, age: 0, on: 1, going: false, cards: null };
      passed.push(mine);
      const list = wanted.map(({ at, text }) => {
        const [x, y] = xy(...at);
        return { x, y, text };
      });
      const on = (s) => groups[W.townOf([s.x, s.y])?.i] || scene;
      [mine.first] = list;
      mine.stands = on(mine.first);
      signs(list, on, OVER_TREES, dark).then((cards) => {
        if (dead || !passed.includes(mine)) return cards.drop();
        mine.cards = cards;
        changed();
      }).catch(host.onError);
    }
    let busy = false;
    const scale = tall() / 108;
    const px = (scale / size().h) * 2 * Math.tan((cam.fov * Math.PI) / 360);
    for (const p of passed) {
      if (p.going) p.on = calm() ? 0 : Math.max(0, p.on - dt / 0.22);
      if (p.cards) {
        p.age += calm() ? 9 : dt;
        busy = p.cards.step(p.age, p.on * there, px) || busy;
        p.stands.localToWorld(foot.set(p.first.x, OVER_TREES, p.first.y)).project(cam);
        const x = ((foot.x + 1) / 2) * size().w;
        /* mostly to the left of what it points at, which leaves the page's arrows in the top corner clear */
        p.cards.over(OVER_TREES, scale, [x - 8, size().w - x - 8], 0, 0.85);
      }
      busy ||= p.going && p.on > 0;
      if (!p.on) p.cards?.drop();
    }
    passed = passed.filter((p) => p.on);
    return busy;
  }

  /* Every tree that has come into the scene since the last frame, and those along a walk that has just been picked: one lot of them a frame, as
     there is time enough before its line begins. Where its line is there `at once` no other frame may follow, so all of them are done */
  function trees(atOnce) {
    let { by } = strolls;
    for (const t of W.towns) {
      for (const [mesh, near] of [[t.trees, false], [t.far?.trees, false], [t.fine?.trees, true]]) {
        if (!mesh) continue;
        if (!mesh.userData.story) dress(mesh, near, trod, glade, facing, met, falls);
        const { story: s } = mesh.userData;
        /* there are thousands of trees, and only those of the towns with a glade in them know its side */
        const [its, theirs] = (glades[t.i] ??= [[[ox, oy]], others.places].map((places) => hasGlade(t.box, places)));
        if ((its && s.yaw !== facing) || (theirs && s.turned !== met.yaw)) turnGlade(mesh, facing, met);
        if (!by || s.by === by) continue;
        if (!s.open && !by.meets(t.box)) s.by = by;
        else {
          makeWay(mesh, by);
          if (!atOnce) by = null;
        }
      }
    }
  }

  const objects = () => [oak, beat?.ring, beat?.tag, ...others.objects(), ...strolls.objects(), ...signed.objects(), ...[...flags, ...[...marks, ...lots, ...passed].flatMap((m) => m.cards || [])].flatMap((f) => f.objects())].filter(Boolean);

  return {
    get on() {
      return !!looking;
    },
    /* resolves when the forest covers the picture that it came up over. `on`: it wakes up then, or as "You" lands on it, for as long as `until` says that it may */
    wake(on, until = null) {
      waking?.done?.(false);
      return new Promise((done) => {
        waking = { t: 0, on: on && !calm(), done, until, held: 0, calls: wave(W) };
      });
    },
    get waking() {
      return !!waking;
    },
    /* nothing moves yet, and no name is up */
    get asleep() {
      return !!waking?.on && !waking.t && !waking.held;
    },
    /* the signs of the herds, and where each is on the screen. The cows are not there while they are searched for, and come up as the answer */
    get signs() {
      return marks.flatMap(({ text, box, going }) => (box && !going ? { text, box } : []));
    },
    get sought() {
      return !!search && !search.known;
    },
    /* how far a town's name has come out: all of it, but while the forest wakes up only once its town has hopped, with a little spring */
    called: (t) => (waking?.on ? NAME.at(waking.t - waking.calls.towns.find((c) => c.t === t).at - waking.calls.name) : 1),
    /* how much of the towns' names is wanted */
    get names() {
      return looking && !dive.on ? (looking.names ?? 1) : 1;
    },
    /* London is up on the names' own canvas, with none of the names */
    get alone() {
      return !!place || london.lively;
    },
    get ahead() {
      return ahead;
    },
    /* the picture of something that stands now, by itself or in place of its painting: what the rule has for this stop */
    holds: shapes.has,
    gives: shapes.gives,
    near: () => void (!dive.on && shapes.step()),
    /* the scene is there to put things in */
    ready(kit) {
      fleet = kit.fleet;
      lead = fleet.lead;
      /* the shadows are on the ground, and the line is over them */
      fleet.meshes?.filter((m) => !m.renderOrder).forEach(overLines);
      if (looking) lead?.alone(alone(looking), seen, calm());
    },
    /* the page has moved: `o` is { mix, names, next, shows } or null for the plain map. `next`: [look, 0, insets] of the stop that comes after this one, where `mix` has not got it.
       `shows`: the landmark that is shown next. Gives the station the followed train comes to */
    look(o) {
      looking = o;
      lead?.alone(!!o && alone(o), seen, calm());
      fetchFor(o);
      /* over the map a finger scrolls the page and two of them zoom it, as anywhere else on it */
      canvas.style.touchAction = loose() ? 'none' : 'manipulation';
      if (!o) {
        part = nowhere;
        glade.value = 0;
        riding = star = ahead = trail = search = visited = spotted = null;
        raised = [];
        host.stand?.(null);
        falls.turn('reader');
        lead?.hold(null);
        shapes.leave();
      } else {
        shapes.turn(o.mix, o.next);
        /* a look where "You" is `placed` has no fall onto the map: it is simply there */
        if (o.mix.slice(0, 2).some(([v]) => v?.placed)) falls.turn('reader', true);
      }
      if (!reframe()) return null;
      return riding?.next || null;
    },
    /* the view the map rests at is worked out clear of the page's `rest` insets, once for each size of them */
    rested(work) {
      const { w, h } = size();
      const insets = host.rest?.() || null;
      const key = `${w},${h},${JSON.stringify(insets)}`;
      if (key === restKey) return false;
      host.within(insets, work);
      restKey = key;
      return true;
    },
    unrest() {
      restKey = '';
    },
    aim(to) {
      aimedAt = view.stood();
      const seen = view.aim(to, looking.mix);
      part = seen.part;
      glade.value = part.glade;
      const turned = (key) => looking.mix.slice(0, 2).find(([o]) => o[key])?.[0].yaw;
      facing = turned('tagged') ?? facing;
      met.yaw = turned('veterans') ?? met.yaw;
      riding = seen.riding;
      const [a, b, t] = looking.mix;
      const [stop, , insets] = t < LEANS ? a : b;
      ahead = stop.tagged || stop.veterans ? { view: view.last(stop, insets), insets } : null;
      /* seen from so near it needs its large painting, which is asked for while the page is at what comes before it */
      const shown = seen.star?.m || (looking.shows && W.marks.find((m) => m.id === looking.shows));
      const sheet = shown && shapeSheet(shown);
      const fine = shown && !shapes.waits(shown) && (sheet && shapes.has(sheet) ? sheet : shown.id);
      if (fine && fine !== finest) larger(fine);
      finest = fine;
      star = seen.star;
      ({ raised, trail, search, london: visited, finds: spotted } = seen);
      /* "You" sets out from the station for the cows and for Woodford's landmarks */
      const stand = trail?.id === COWS ? laid.start : trail?.id === SIGHTS ? sights.start : null;
      host.stand?.(stand);
      falls.turn(stand === null ? 'reader' : trail?.id === COWS ? COWS : null, trail?.head > 0);
      lead?.hold(riding, calm());
    },
    drop: falls,
    /* a town's name with no place that is clean and near enough for this is left out */
    few: FEW,
    /* except the largest of the towns at the forest's far end, which nobody is to miss */
    first: ['epping'],
    /* the trees of a town make way from the first frame, and need no other shader for it later */
    dress: (mesh) => dress(mesh, false, trod, glade, facing, met, falls),
    apart: (h) => apart(h),
    /* the herd that is the homepage's own, beside the tagged tree (hunt.js) */
    own: () => madeHerd(W),
    /* and how large its cows are while they are what has been found, against all of their size: `px` is what that takes on the screen */
    found: (px) => (part.herd * (phone() ? 22 : 34)) / px,
    /* a herd that the story has come to see is large enough to be looked at: `real` is its share of its full size, `px`
       what the whole of that takes on the screen. It does not draw in as it is come near to, and all of its cows are there */
    cows: (real, px) => (part.herd ? lerp(real, Math.max(0.2, (phone() ? 64 : 84) / px), part.herd) : real),
    loose: (real) => Math.max(real, MORE.at(-1)),
    many: (real) => real * (1 - part.herd),
    /* and so is the train, on a track that is narrow enough to be drawn as it is from near (rails.js) */
    rails: (slim) => lerp(lerp(slim, Math.max(slim, waiting()), part.stand), RUNS, part.rail),
    /* how much of the way in the camera is to a train that waits or is followed */
    get trained() {
      return Math.max(part.stand, part.rail);
    },
    train: (big) => (large = lerp(lerp(big, Math.max(big, waiting()), part.stand), RUNS, part.rail)),
    /* the buses are what is looked at beside a waiting train, and are to be known as London's on a phone */
    bus: (big) => lerp(big, big * BUS, part.stand),
    kerb,
    calls: (sees) => {
      nearly = !!looking && atBuses(looking) && (nearly || arrived());
      return nearly ? sees : () => false;
    },
    /* How large landmark `m` is to be, which is `goal` for one that is not shown. From when it begins to grow until it is itself again it stays
       on the ground, and nothing stands in front of it (`shown`). `ppu`: how many pixels a map unit is now */
    star(m, goal, dt, ppu) {
      /* one whose shape is on its way neither comes up nor grows as its painting, which would then change before the reader's eyes */
      if (!!looking && !m.grows?.on && shapes.waits(m)) return m.pop > 0.003 ? goal : 0;
      const on = !!looking && star?.m === m && star;
      const seen = !!looking && raised.find((o) => o.m === m);
      if (on || seen) m.grows ||= grows();
      m.grows?.step(seen && { share: seen.share, tall: seen.px / ppu }, on, calm() ? Infinity : dt);
      const shown = !!m.grows?.on || (!!m.shown && Math.abs(m.pop - 1) > 0.03);
      if (shown !== !!m.shown) m.mesh.material.depthFunc = shown ? T.AlwaysDepth : T.LessEqualDepth;
      m.shown = shown;
      /* its shape stands before all else as well, and is as tall as its painting would be */
      const front = m.solid?.mesh.material.uniforms.front;
      if (front) front.value = shown ? 1 : 0;
      const shape = m.solid?.on ? (m.solid.shape.size ?? SHAPE_SIZE) : 1;
      const over = shown && !!(on || seen)?.over;
      if (over !== !!m.first) Object.assign(m.mesh, { renderOrder: over ? OVER : 4 }).material.transparent = over;
      /* (`over` is another matter: on which side of a railway it is, map.js) */
      if (m.solid) Object.assign(m.solid.mesh, { renderOrder: over ? OVER : 4 }).material.transparent = over;
      m.first = over;
      return m.grows?.on ? m.grows.size(goal, m.H * m.size * shape) : goal;
    },
    /* on the homepage a drag or a wheel is the page's own: only a tap, and a mouse's pointing, are for the map */
    guard(listeners, tap) {
      let from = null;
      const wrap = (name, page) => {
        const own = listeners[name];
        listeners[name] = (e) => (loose() ? own(e) : page?.(e, own));
      };
      wrap('pointerdown', (e) => {
        from = [e.offsetX, e.offsetY];
      });
      wrap('pointerup', (e) => {
        const still = from && Math.hypot(e.offsetX - from[0], e.offsetY - from[1]) < 8;
        from = null;
        if (still) tap(e.offsetX, e.offsetY);
      });
      wrap('pointercancel', () => {
        from = null;
      });
      wrap('pointermove', (e, own) => (host.still?.() ? listeners.pointerleave(e) : own(e)));
      for (const name of ['wheel', 'contextmenu', 'gesturestart', 'gesturechange', 'gestureend']) wrap(name);
    },
    light(key, points) {
      lit = key && [key, points];
      list = read = null;
      away();
    },
    /* `list`: [{ line: [[lon, lat, gap]], stops }], or { name, at, cell } for one that only has its name on the map (walk-names.js). None is drawn before it is picked: one at a time, or -1 for none, and
       then `how.names` has the names of those there */
    walks(list) {
      strolls.take(list);
      signed.take(list);
      if (looking) reframe();
    },
    stroll(id, how = {}) {
      strolls.pick(id, how);
      signed.call(how.names, how);
    },
    ways(list) {
      ways = list;
      found = new WeakMap();
      laid = null;
      if (looking) reframe();
    },
    sights({ legs }) {
      const line = legs.flatMap((leg, i) => (i ? leg.line.slice(1) : leg.line));
      sights = { legs, start: { lon: line[0][0], lat: line[0][1] } };
      strolls.lay(SIGHTS, { line, turns: legs.slice(0, -1).map((leg) => leg.line.at(-1)), colour: ROUTE[0], dusky: ROUTE[1] });
      if (looking) reframe();
    },
    veterans({ line, colour }) {
      strolls.lay(AMONG, { line, colour });
      if (looking) reframe();
    },
    /* each is the same one for as long as neither the herds nor the ways change */
    herds: () => view.herds().map((h) => wayOf(h).told),
    /* how far { lon, lat } is from this land, in metres, and 0 on it or so near that "You" stands there (`standHere`, map.js) */
    far({ lon, lat }) {
      const p = xy(lon, lat);
      const off = W.townOf(p) ? 0 : Math.min(...W.towns.map(({ poly }) => distLine(...p, poly, true)));
      return off < 6 ? 0 : off / METRE;
    },
    cheer(which) {
      if (which !== 'tag') others.cheer(which);
      else if (!calm()) joy.start();
    },
    /* tree `i` of the veteran trees: where its foot and its top are on the stage, and whether it is the one that is told of. Or null */
    met(i) {
      const t = others.one(i);
      if (!t) return null;
      const { w, h } = size();
      const [foot, top] = [0, t.mesh.geometry.attributes.at.getW(0)].map((y) => {
        const q = new T.Vector3(t.x, y, t.y).project(cam);
        return [((q.x + 1) / 2) * w, ((1 - q.y) / 2) * h];
      });
      return { foot, top, lit: t.on > 0.5 };
    },
    /* the stops of the walk that is on the land, those that are up: { n, at: the point of its pin on the stage, there: how much of it } */
    stops() {
      const { w, h } = size();
      return strolls.stops.map(({ n, at, there }) => {
        const q = at.clone().project(cam);
        return { n, at: [((q.x + 1) / 2) * w, ((1 - q.y) / 2) * h], there };
      });
    },
    /* the names over walks that are up: those of the stops of the one that is drawn, and of walks themselves. { name, box: [left, top, right, foot] on the stage } */
    signed: () => [...strolls.names, ...signed.names],
    /* where the tag and the foot of its tree are on the stage, and how wide the tag is there */
    tag() {
      if (!beat?.at || !beat.tag.visible) return null;
      const { w, h } = size();
      const on = (v) => {
        const q = v.clone().project(cam);
        return [((q.x + 1) / 2) * w, ((1 - q.y) / 2) * h];
      };
      const e = cam.matrixWorld.elements;
      const mid = on(beat.at);
      return { at: mid, face: beat.tag.material.map.image, foot: on(new T.Vector3(ox, 0, oy)), wide: Math.abs(on(beat.at.clone().addScaledVector(new T.Vector3(e[0], e[1], e[2]), beat.w))[0] - mid[0]) };
    },
    point(slug) {
      point(slug);
    },
    /* the streets of the towns that the page comes to next, while nothing is moving */
    async streets(slugs) {
      for (const slug of slugs) if (ready() && !up() && !dead) await detail(slug).catch(() => {});
    },
    /* true while something of its own is on its way. `there`: how much of it there is to be, `dist`: how far off the camera is, `halted`: nothing goes on by itself */
    step(dt, there, dist, halted = false) {
      if (!halted) now += dt;
      awake(dt);
      if (later && !runs(later, dt, LATER)) later = null;
      visits();
      if (byTree && view.stood() !== aimedAt) {
        reframe();
        changed();
      }
      if (lead) lead.far = dist > FAR;
      const tagged = pulse(dt);
      const told = others.step(dt, round, (town) => woods(town)?.giant.value.y || 0, part.met?.on, part.met?.share || 0, dive.on ? 0 : 1, halted);
      const flagged = [flagging(dt, there), marking(dt, there), finding(dt, there), spotting(dt, there)].some(Boolean);
      const walked = strolls.step(dt, there, dist, calm(), halted, trail);
      const called = signed.step(dt, there, halted || calm());
      trees(halted || calm());
      return tagged || told || flagged || walked || called || !!waking || !!later;
    },
    /* what only this draws goes back to the graphics card, and is sent again when it is next drawn */
    release() {
      for (const o of objects()) {
        const m = o.material;
        for (const v of [m.map, m.uniforms?.map?.value]) v?.dispose();
        m.dispose();
        if (o.isMesh) o.geometry.dispose();
      }
    },
    dispose() {
      dead = true;
      this.release();
      strolls.dispose();
      signed.dispose();
      for (const f of [...flags, ...[...marks, ...lots].flatMap((m) => m.cards || [])]) f.drop();
      flags = [];
      marks = [];
      for (const o of [oak, beat?.ring, beat?.tag, ...others.objects()]) o?.removeFromParent();
      oak = beat = null;
    },
  };
}
