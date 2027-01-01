/* The forest's longhorns: which of them belong together, and how they potter about. */
import FIELDS from '../data/grazing-areas.json';
import { MORE, ROAM, close } from './meadows.js';
import { view } from './field.js';
import { MARK } from './opening.js';
import { box, clamp, distLine, inPoly, lerp, smooth, xy } from './util.js';

/* a collar this near to a pasture is in it: 300 m */
const BESIDE = 2.7;
/* most cows that are drawn of a herd, and as many as stand on a pasture as scenery */
const MOST = 12;
const SCENE = 6;

/* the outlines of the pastures the app knows of (GeoJSON), in map units */
function rings(pastures) {
  const all = (pastures || []).flatMap(({ geometry: g } = {}) => (g?.type === 'Polygon' ? [g.coordinates[0]] : g?.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0]) : []));
  return (all.length ? all : FIELDS).filter((r) => r?.length > 3).map((r) => r.map((q) => xy(...q)));
}
/* on their way about they may come this much nearer to each other than they were put, and in a fright */
const [WALKING, RUNNING] = [0.85, 0.6];
/* A herd is the collars in one pasture: a collar that is in none is not shown. With no collar at all the pastures have cows as
   scenery only, which open nothing */
export function herds(seen, pastures) {
  const list = rings(pastures).map((ring) => ({ ring, cows: [], serials: [] }));
  for (const cow of seen) {
    const p = xy(cow.lon, cow.lat);
    const off = ({ ring }) => (inPoly(...p, ring) ? 0 : distLine(...p, ring, true));
    const [d, h] = list.reduce((best, o) => (off(o) < best[0] ? [off(o), o] : best), [BESIDE, null]);
    if (!h || d >= BESIDE) continue;
    h.cows.push(p);
    h.serials.push(cow.serial);
  }
  return list
    .filter((h) => h.cows.length || !seen.length)
    .map((h) => {
      const b = box(h.ring);
      const c = h.cows.length ? [0, 1].map((k) => h.cows.reduce((s, q) => s + q[k], 0) / h.cows.length) : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      /* `collars`: where each of `serials` was reported, however few of them are drawn */
      return { ...h, c, collars: h.cows, cows: h.cows.slice(0, MOST), n: Math.min(MOST, h.cows.length || SCENE) };
    });
}
/* what would make the herds stand somewhere else: used to tell whether the map has to be laid out again */
export const herdKey = (list) =>
  list
    .map((h) => [h.serials.length ? 'real' : 'field', h.n, ...box(h.ring).map((v) => v.toFixed(1)), Math.round(h.c[0] * 2), Math.round(h.c[1] * 2)].join())
    .sort()
    .join('|');
/* Once all of a herd is there it draws in round its middle as each cow is drawn smaller still, so that from near they stand
   closer together. `size` is how large they are drawn against from far off */
const drawnIn = (size) => clamp(size / MORE.at(-1), 0.3, 1);

/* A cow that comes onto the map springs up from her feet, with the bounce of the map's buildings, this long after the one before her, and is at rest
   after so many seconds. One whose room has gone sinks back this fast */
const APART = 0.11;
const SPRUNG = 1.2;
const SINKS = 0.25;
/* a herd that the camera has come to rest with at the edge of the screen comes up all the same, after so long */
const LINGERS = 1.5;
/* with no time going by for this many frames, as while the reader has stopped it all, none springs up: they are simply there */
const STANDS = 3;

/* One herd's daily business. `h` has its place (meadows.js): `spots` for its cows, and ok(x, y), whether one may stand there */
export function herdLife(h, rnd) {
  const v = (x, y) => view(x, y);
  const pace = 0.45 + 0.55 * h.size;
  const cows = h.spots.map(({ at: [x, y], share }, i) => ({
    x,
    y,
    /* where she is drawn, and where she comes back to */
    q: [x, y],
    home: [x, y],
    /* she is there from this size down */
    share,
    to: null,
    do: 'graze',
    left: 1 + rnd(i, h.n) * 7,
    ph: rnd(i, 2) * 8,
    face: rnd(i, 5) > 0.5 ? 1 : -1,
    k: 0.86 + rnd(i, 7) * 0.2,
    tone: 0.9 + rnd(i, 3) * 0.16,
    frame: 9,
    serial: h.serials[i] ?? null,
    /* when she came and when she went, by the herd's own clock, or null */
    came: null,
    went: null,
  }));
  let clock = 0;
  let last = -APART;
  let still = STANDS;
  /* it has come into view, or since when it has been at the edge of that */
  let seen = true;
  let since = null;
  const free = (x, y, me, nearer) => !cows.some((o) => o !== me && [[o.x, o.y], ...(o.to ? [o.to] : [])].some((q) => close(v(...q), v(x, y), h.size * Math.min(o.share, me.share) * nearer)));
  /* all of the way there is open ground */
  const clear = (c, x, y) => {
    const n = Math.ceil(Math.hypot(x - c.x, y - c.y) / 0.05);
    for (let i = 1; i <= n; i++) if (!h.ok(c.x + ((x - c.x) * i) / n, c.y + ((y - c.y) * i) / n)) return false;
    return true;
  };
  const pick = (me) => {
    for (let i = 0; i < 40; i++) {
      const [x, y] = h.reach[Math.floor(Math.random() * h.reach.length)];
      if (Math.hypot(x - me.home[0], y - me.home[1]) < ROAM && Math.hypot(x - me.x, y - me.y) > 0.15 && free(x, y, me, WALKING) && clear(me, x, y)) return [x, y];
    }
    return null;
  };
  return {
    cows,
    startle(from, run) {
      for (const c of cows) {
        if (!run) {
          if (c.do !== 'run') {
            c.do = 'look';
            c.left = 0.7 + Math.random() * 0.9;
            c.to = null;
          }
          continue;
        }
        /* away from it, as far as their own field goes */
        const [dx, dy] = [c.q[0] - from[0], c.q[1] - from[1]];
        const l = Math.hypot(dx, dy) || 1;
        c.to = null;
        let best = 0.2;
        for (let i = 0; i < 60; i++) {
          const [x, y] = h.reach[Math.floor(Math.random() * h.reach.length)];
          const [u, w] = [x - c.x, y - c.y];
          const away = (u * dx + w * dy) / l - Math.abs(u * dy - w * dx) / l / 3;
          if (away > best && away < 2.8 && free(x, y, c, RUNNING) && clear(c, x, y)) [best, c.to] = [away, [x, y]];
        }
        c.do = c.to ? 'run' : 'look';
        c.left = 0.6 + Math.random();
      }
    },
    /* `size`: how large they are drawn now, against from far off */
    step(dt, yaw, size = 1) {
      clock += dt;
      still = dt ? 0 : still + 1;
      for (const c of cows) {
        if (c.to) {
          const dx = c.to[0] - c.x,
            dy = c.to[1] - c.y,
            l = Math.hypot(dx, dy),
            s = (c.do === 'run' ? 2.6 : 0.42) * c.k * pace * dt;
          if (l <= s || l < 0.03) {
            [c.x, c.y] = c.to;
            c.to = null;
            c.do = c.do === 'run' ? 'look' : 'graze';
            c.left = c.do === 'look' ? 1 + Math.random() * 1.5 : 2 + Math.random() * 7;
          } else {
            c.x += (dx / l) * s;
            c.y += (dy / l) * s;
            c.ph += (s / pace) * (c.do === 'run' ? 5.5 : 9);
            const side = (dx / l) * Math.cos(yaw) - (dy / l) * Math.sin(yaw);
            if (Math.abs(side) > 0.12) c.face = side > 0 ? 1 : -1;
            c.frame = Math.floor(c.ph) % 8;
          }
        } else {
          c.left -= dt;
          c.ph += dt * 1.6;
          c.frame = c.do === 'look' ? 8 : [9, 10, 9, 11, 9, 10, 10, 9][Math.floor(c.ph) % 8];
          if (c.left <= 0) {
            if (c.do === 'graze' && Math.random() < 0.3) {
              c.do = 'look';
              c.left = 0.8 + Math.random() * 1.6;
            } else {
              const p = pick(c);
              if (p) {
                c.to = p;
                c.do = 'walk';
              } else {
                c.do = 'graze';
                c.left = 2;
              }
            }
          }
        }
      }
      place(size);
    },
    /* the herd where it stands, with nothing moving */
    draw(size) {
      still = STANDS;
      place(size);
    },
    /* whether the herd is in view, or null at the edge of that (`sighted`, opening.js). Out of sight it goes, and comes up anew the next time */
    sight(is) {
      since = is === null ? (since ?? clock) : null;
      seen = is ?? (seen || clock - since > LINGERS);
      if (seen) return;
      for (const c of cows) c.came = c.went = null;
      last = clock - APART;
    },
    /* How much of a cow is there at this size: the first of them always, and more as they are drawn smaller. Once she has come she stays while the camera moves a little */
    there(c, size) {
      const room = c.share >= 1 ? 1 : 1 - smooth(c.share - 0.02, c.share + 0.05, size);
      if (still >= STANDS) {
        [c.came, c.went] = [room > 0.5 ? clock - SPRUNG : null, null];
        return room;
      }
      if (!seen) return 0;
      if (c.came === null && room > 0.9) c.came = last = Math.max(clock, last + APART);
      else if (c.came !== null && room < 0.1) [c.went, c.came] = [c.came < clock ? clock : null, null];
      if (c.came === null) return c.went === null ? 0 : 1 - smooth(0, SINKS, clock - c.went);
      return clock - c.came >= SPRUNG ? 1 : MARK.at(clock - c.came);
    },
  };
  function place(size) {
    const k = drawnIn(size);
    for (const c of cows) for (const i of [0, 1]) c.q[i] = lerp(h.q[i], i ? c.y : c.x, k);
  }
}
