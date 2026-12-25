/* The forest's longhorns: where they are, and how they potter about. */
import FIELDS from '../data/grazing-areas.json';
import { clamp } from './util.js';
/* A herd is a group of real collars on or just beside the map (15 units is about 1.6 km). With no collar there, the
   known grazing areas are used, as scenery only. */
export function herds(seen, { xy, towns, townOf, distLine }) {
  const place = (c, n, real) => {
    let town = townOf(c);
    if (!town) {
      let b = 1e9;
      for (const t of towns) {
        const d = distLine(...c, t.poly, true);
        if (d < b) {
          b = d;
          town = t;
        }
      }
      if (b > 15) return null;
    }
    return { c, n, town, serials: real || [] };
  };
  const group = [];
  for (const cow of seen) {
    const p = xy(cow.lon, cow.lat),
      g = group.find((g) => Math.hypot(g.c[0] - p[0], g.c[1] - p[1]) < 6);
    if (g) {
      g.n++;
      g.serials.push(cow.serial);
      g.c = [g.c[0] + (p[0] - g.c[0]) / g.n, g.c[1] + (p[1] - g.c[1]) / g.n];
    } else group.push({ c: p, n: 1, serials: [cow.serial] });
  }
  let out = group.map((g) => place(g.c, g.n, g.serials)).filter(Boolean);
  if (!out.length)
    out = FIELDS.map((r) => {
      const p = r.map((q) => xy(...q));
      return place([p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length], 6);
    }).filter(Boolean);
  return out.map((h) => ({ ...h, R: clamp(1.7 + Math.sqrt(h.n) * 0.55, 2.4, 4.2) }));
}
/* what would make the herds stand somewhere else: used to tell whether the map has to be laid out again */
export const herdKey = (list) =>
  list
    .map((h) => [h.town.slug, h.serials.length ? 'real' : 'field', Math.min(9, h.n), Math.round(h.c[0] / 3), Math.round(h.c[1] / 3)].join())
    .sort()
    .join('|');
/* one herd's daily business: the first `shown` of a herd of up to `max`. ok(x,y) says whether a cow may stand there */
export function herdLife(h, rnd, max, shown) {
  const cows = [];
  const free = (x, y, me) => h.ok(x, y) && !cows.some((o) => o !== me && Math.hypot(o.x - x, (o.y - y) * 1.4) < 2);
  const clear = (c, x, y) => [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].every((u) => h.ok(c.x + (x - c.x) * u, c.y + (y - c.y) * u));
  const pick = (me, far) => {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * 7,
        r = Math.sqrt(Math.random()) * far,
        x = h.q[0] + Math.cos(a) * r,
        y = h.q[1] + Math.sin(a) * r * 0.8;
      if (free(x, y, me) && (!me || clear(me, x, y))) return [x, y];
    }
    return null;
  };
  for (let i = 0; i < Math.min(shown, h.n); i++) {
    const a = i * 2.4,
      r = Math.sqrt((i + 0.4) / Math.min(max, h.n)) * h.R * 0.9;
    let x = h.q[0] + Math.cos(a) * r,
      y = h.q[1] + Math.sin(a) * r * 0.8;
    if (!free(x, y, null)) {
      const p = pick(null, h.R);
      if (!p) continue;
      [x, y] = p;
    }
    cows.push({
      x,
      y,
      q: [x, y],
      to: null,
      do: 'graze',
      left: 1 + rnd(i, h.n) * 7,
      ph: rnd(i, 2) * 8,
      face: rnd(i, 5) > 0.5 ? 1 : -1,
      k: 0.86 + rnd(i, 7) * 0.26,
      tone: 0.9 + rnd(i, 3) * 0.16,
      frame: 9,
      serial: h.serials[i] ?? null,
    });
  }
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
        const dx = c.x - from[0],
          dy = c.y - from[1],
          l = Math.hypot(dx, dy) || 1;
        for (let i = 0; i < 8; i++) {
          const a = (Math.random() - 0.5) * i * 0.5,
            ca = Math.cos(a),
            sa = Math.sin(a),
            d = 1.4 + Math.random() * 1.6,
            x = c.x + ((dx * ca - dy * sa) / l) * d,
            y = c.y + ((dx * sa + dy * ca) / l) * d;
          if (h.ok(x, y) && clear(c, x, y)) {
            c.to = [x, y];
            c.do = 'run';
            break;
          }
        }
      }
    },
    step(dt, yaw) {
      for (const c of cows) {
        if (c.to) {
          const dx = c.to[0] - c.x,
            dy = c.to[1] - c.y,
            l = Math.hypot(dx, dy),
            v = (c.do === 'run' ? 2.6 : 0.42) * c.k,
            s = v * dt;
          if (l <= s || l < 0.03) {
            [c.x, c.y] = c.to;
            c.to = null;
            c.do = c.do === 'run' ? 'look' : 'graze';
            c.left = c.do === 'look' ? 1 + Math.random() * 1.5 : 2 + Math.random() * 7;
          } else {
            c.x += (dx / l) * s;
            c.y += (dy / l) * s;
            c.ph += s * (c.do === 'run' ? 5.5 : 9);
            const side = (dx / l) * Math.cos(yaw) - (dy / l) * Math.sin(yaw);
            if (Math.abs(side) > 0.12) c.face = side > 0 ? 1 : -1;
            c.frame = Math.floor(c.ph) % 8;
          }
          c.q[0] = c.x;
          c.q[1] = c.y;
        } else {
          c.left -= dt;
          c.ph += dt * 1.6;
          c.frame = c.do === 'look' ? 8 : [9, 10, 9, 11, 9, 10, 10, 9][Math.floor(c.ph) % 8];
          if (c.left <= 0) {
            if (c.do === 'graze' && Math.random() < 0.3) {
              c.do = 'look';
              c.left = 0.8 + Math.random() * 1.6;
            } else {
              const p = pick(c, h.R);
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
    },
  };
}
