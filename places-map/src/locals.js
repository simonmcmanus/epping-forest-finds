/* Where the pubs and churches that only a raised town has (monuments.js) stand on it. Worked out when the bundle is built (layout.js),
   after everything else, so that nothing else moves for them. Each is as near its real place as it can be at the size it has there with
   its town in view, clear of the other buildings, the railway, the water and the edge of the town's land. Each is EXTRA of a main one
   its kind (stature.js). This says which have room and how tall they are: where each then stands, on its real place, is
   places-map/data/spots.json (scripts/settle-places-map.js), and this spot is for one that has none there yet. No part of its foot, where it is drawn (which is off the railway, beside.js),
   is off its town's land: one that would hang over the edge is moved in to the nearest free spot, and keeps its first one where there is none. */
import { STOOD } from './monuments.js';
import { free, grown, lines, sides } from './beside.js';
import { S } from './settings.js';
import PAINTED from 'places-map:pictures';
import SHAPES from 'places-map:shapes';
import { ASHORE, EXTRA, FULL, MAIN, SHAPE_SIZE, TOWN_POP, stationHigh } from './stature.js';
import { YAW } from './constants.js';
import { distLine, inland, inPoly, xy } from './util.js';

/* how much of the lowest main one of its kind in its town one may be at most: some are lower than a main one usually is */
const UNDER = 0.9;
/* how much of that it is drawn with its town in view (`landmark`, stature.js, and TOWN_POP, map.js) */
const RAISED = 0.34 * TOWN_POP * FULL;
/* how much of one may be behind or before another: little, or they are lost among each other */
const OVER = 0.19;
/* how far from its real place one is looked for, in map units (about 111 m), and then how far where there is no room so near: closer
   to the railway and the edge of the land (`room`, of what is otherwise kept clear of them) rather than left out */
const TRIES = [[2, 1], [3, 0.3], [6, 0.3]];
/* each a little smaller where there is no room at its size */
const SMALLER = [1, 0.92, 0.84];
/* and smaller still only where it would otherwise be left out */
const LAST = [0.76, 0.7];
/* how much of a railway and its trains is kept clear of, as they are with a town in view (stature.js) */
const RAIL = 0.45;
/* and how much of it and a landmark of note may be: less still */
const NOTE = 0.15;
/* how much of its width a railway has, and its trains, with a town in view (stature.js `line`, `train`) */
const SHOWN = 0.45;
/* how far in from the edge of its town's land the whole of its foot stays */
const EDGE = 0.08;
/* and so many places along each side of it are looked at */
const ALONG = 24;

export function spread(W) {
  const within = (poly, x, y) => inPoly(x, y, poly) && distLine(x, y, poly, true) >= EDGE;
  const [co, si] = [Math.cos(YAW), Math.sin(YAW)];
  const view = ([x, y]) => [x * co - y * si, x * si + y * co];
  /* what it takes of the picture: left, top, right, bottom */
  const box = (at, high, wide) => {
    const [X, Y] = view(at);
    return [X - wide / 2, Y - high, X + wide / 2, Y];
  };
  const area = (a) => (a[2] - a[0]) * (a[3] - a[1]);
  const over = (a, b) => (Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))) / Math.min(area(a), area(b));
  const notable = W.marks.map((m) => {
    const high = m.H * RAISED * (m.small ?? 1);
    const [w, h] = PAINTED[m.id];
    return box(m.p, high, (high * w) / h);
  });
  /* the outlines of its foot about [0, 0], `high` as drawn: its painting, which faces the camera, and its 3D shape where it has one (shaped.js),
     in case that is what stands there */
  const feet = (m, high, wide) => {
    const sides = (across, deep, c, s) =>
      Array.from({ length: ALONG + 1 }, (_, i) => i / ALONG - 0.5).flatMap((k) =>
        [[k * across, -deep / 2], [k * across, deep / 2], [-across / 2, k * deep], [across / 2, k * deep]].map(([a, b]) => [a * c + b * s, b * c - a * s]),
      );
    const painted = sides(wide, 0, co, si);
    const shape = SHAPES[m.id];
    if (!shape) return painted;
    const [turn, size] = [(shape.heading * Math.PI) / 180, high * SHAPE_SIZE];
    return painted.concat(sides(shape.wide * size, shape.deep * size, Math.cos(turn), Math.sin(turn)));
  };
  const hangs = (town, at, foot) => foot.some(([a, b]) => !within(town.poly, at[0] + a, at[1] + b));
  /* where one that stands at `at` is drawn with its town in view: off the railway, as the map puts it (map.js `stood`) */
  const drawn = (beside, at, wide) => grown(beside.over(at) ? beside.far : beside.near, at, [co, -si], wide / TOWN_POP / 2, TOWN_POP, S.hoverOne, SHOWN, SHOWN).q;
  const taken = [];
  /* those of them that are of a building with a 3D shape */
  const shaped = new Set();
  /* each pond with the box round it, so that one too far off is passed over at once: this is asked very often */
  const ponds = W.water.map((r) => [r, Math.min(...r.map((q) => q[0])), Math.min(...r.map((q) => q[1])), Math.max(...r.map((q) => q[0])), Math.max(...r.map((q) => q[1]))]);
  const wet = ([x, y]) => ponds.some(([r, x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inPoly(x, y, r));
  /* where one stands and how tall, as near its real place as there is room, or null. `inside`: with no part of its foot off the land */
  const place = (m, inside) => {
    const town = W.towns.find((t) => t.slug === m.t);
    const real = xy(m.x, m.y);
    const [w, h] = PAINTED[m.pic];
    /* a long low one is lower, or it would take the room of two */
    const mains = W.marks.filter((o) => o.t === m.t && o.k === m.k);
    /* from close it keeps to the width of the usual main one, so beside a wide one it has to take less of the screen still */
    const close = mains.map((o) => (UNDER * MAIN[m.k].wide) / Math.sqrt((PAINTED[o.id][0] / PAINTED[o.id][1]) * (w / h)));
    const full = Math.min(Math.min(EXTRA * MAIN[m.k].high, UNDER * Math.min(...mains.map((o) => o.H))) / Math.sqrt(Math.max(1, w / h)), ...close);
    const rails = lines(W, real);
    const near = inland(real, town.poly, ASHORE);
    let best = null;
    const beside = (at) => sides(W, near, at);
    const tries = (sizes, crowded) => TRIES.flatMap((q) => sizes.map((size) => [...q, size, crowded]));
    /* where the others leave no room at all, it may be behind or before those with a 3D shape, and one with a shape behind any:
       those stand on their real places whatever is here */
    for (const [far, room, size, crowded] of [...tries(SMALLER), ...tries(LAST), ...tries(SMALLER, true)]) {
      const high = full * size * RAISED;
      const wide = (high * w) / h;
      const foot = inside && feet(m, high, wide);
      for (let ring = 0; ring <= far / 0.25 && !(best && best.cost <= ring * 0.25); ring++)
        for (let i = 0; i < (ring ? 32 : 1); i++) {
          const turn = (i / 32) * 2 * Math.PI;
          const at = [real[0] + Math.cos(turn) * ring * 0.25, real[1] + Math.sin(turn) * ring * 0.25];
          if (W.townOf(at)?.slug !== m.t || distLine(...at, town.poly, true) < room * (0.2 + wide / 6)) continue;
                    if ([-0.5, 0, 0.5].some((k) => wet([at[0] + co * wide * k, at[1] - si * wide * k])) || W.onGreen(...at, 0.2)) continue;
          if (rails.some((line) => free(line, at, [co, -si], wide * room / 2, RAIL * room, RAIL * room) < 0)) continue;
          const mine = box(at, high, wide);
          if (notable.some((other) => over(mine, other) > NOTE)) continue;
          const most = Math.max(0, ...taken.map((other) => over(mine, other)));
          const kept = crowded ? (SHAPES[m.id] ? [] : taken.filter((other) => !shaped.has(other))) : null;
          if (kept ? kept.some((other) => over(mine, other) > OVER) : most > OVER) continue;
          const cost = ring * 0.25 + most;
          if (best && cost >= best.cost) continue;
          /* asked last, as it takes longest */
          if (inside && hangs(town, drawn(beside(at), at, wide), foot)) continue;
          best = { cost, at, size, mine };
        }
      if (best) break;
    }
    if (!best) return null;
    const high = full * best.size * RAISED;
    const wide = (high * w) / h;
    return { ...best, H: full * best.size, hangs: hangs(town, drawn(beside(best.at), best.at, wide), feet(m, high, wide)) };
  };
  const found = STOOD.map((m) => {
    /* a fountain is small and stands on its real place (fountains.js): no room is looked for, and it takes none from the others */
    if (m.fountain || m.k === "memorial" || m.k === "tower") return [m, { at: xy(m.x, m.y), H: m.high }];
    const best = place(m);
    if (best) taken.push(best.mine);
    if (best && SHAPES[m.id]) shaped.add(best.mine);
    return [m, best];
  });
  /* Then those that hang over the edge are placed again, round all the others, which stay as they are */
  for (const one of found.filter(([, best]) => best?.hangs)) {
    const over = one[1];
    taken.splice(taken.indexOf(over.mine), 1);
    /* one with no spot clear of the edge stays at the spot found first, rather than off the map: scripts/settle-places-map.js then
       stands it as far on the land as it can */
    one[1] = place(one[0], true) || over;
    taken.push(one[1].mine);
    if (SHAPES[one[0].id]) shaped.add(one[1].mine);
  }
  /* with no room anywhere near, one is left off the map, and keeps its pin */
  /* a station's height goes by its shape (stature.js `stationHigh`) */
  return Object.fromEntries(found.map(([m, best]) => [m.id, best && [best.at[0], best.at[1], m.k === 'station' ? stationHigh(SHAPES[m.id]?.wide || 2) : best.H]]));
}
