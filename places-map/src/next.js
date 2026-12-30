/* On to the next town, from a town raised by itself: its neighbour's name, as it is over the whole forest (names.js), stands just off the
   land on the side that the neighbour is on, with a chevron that points the way, and is a button. One stands for a neighbour only while
   the edge of the land that faces it is in view, and only where it covers no land, building, pin, "You" or control. */

/* how far a marker keeps from the land and from whatever else is there, in pixels */
const GAP = 6;
/* the chevron beside the name, and what a finger needs */
const ARROW = 24;
const FINGER = 44;
/* how far from its edge one is looked for, and in what steps */
const REACH = 240;
const PACE = 12;
/* two towns share a border where this many points of their outlines are the very same */
const SHARED = 3;

const key = (p) => `${p[0]},${p[1]}`;

/* For each of `towns` ({ poly: [[x, z]], c }), those next to it: { town (its index), line: whether it is the next station on a line, at: the
   point of this town's outline on the way there, along: the points of the border that they share }. Next to it is a town that shares a stretch of border, or has the next of `stations`
   ({ town: index or null, dist: how far along each line it stops on }) on a line */
export function neighbours(towns, stations) {
  const at = new Map();
  towns.forEach((t, i) => t.poly.forEach((p) => at.set(key(p), [...(at.get(key(p)) || []), i])));
  const borders = towns.map(() => new Map());
  towns.forEach((t, i) => t.poly.forEach((p) => {
    for (const k of new Set(at.get(key(p)))) if (k !== i) borders[i].set(k, [...(borders[i].get(k) || []), p]);
  }));
  const lines = towns.map(() => new Set());
  const names = new Set(stations.flatMap((s) => Object.keys(s.dist)));
  for (const name of names) {
    const along = stations.filter((s) => name in s.dist && s.town !== null).sort((a, b) => a.dist[name] - b.dist[name]);
    for (let n = 1; n < along.length; n++) {
      const [a, b] = [along[n - 1].town, along[n].town];
      if (a !== b) lines[a].add(b), lines[b].add(a);
    }
  }
  const nearest = (poly, [x, z]) => poly.reduce((best, p) => (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(best[0] - x, best[1] - z) ? p : best));
  return towns.map((t, i) => {
    const found = [];
    towns.forEach((o, k) => {
      const shared = borders[i].get(k) || [];
      if (k === i || (shared.length < SHARED && !lines[i].has(k))) return;
      const along = shared.length >= SHARED ? shared.filter((_, v) => v % 3 === 0) : [];
      let exit;
      if (shared.length >= SHARED) {
        const mean = [0, 1].map((v) => shared.reduce((s, p) => s + p[v], 0) / shared.length);
        exit = nearest(shared, mean);
      } else exit = nearest(t.poly, o.c);
      found.push({ town: k, line: lines[i].has(k), at: exit, along });
    });
    return found;
  });
}

/* whether the line from (ax, ay) to (bx, by) has any of itself in the box */
function cuts(ax, ay, bx, by, l, t, r, b) {
  let from = 0;
  let to = 1;
  for (let side = 0; side < 4; side++) {
    const p = side === 0 ? ax - bx : side === 1 ? bx - ax : side === 2 ? ay - by : by - ay;
    const q = side === 0 ? ax - l : side === 1 ? r - ax : side === 2 ? ay - t : b - ay;
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const u = q / p;
    if (p < 0) from = Math.max(from, u);
    else to = Math.min(to, u);
    if (from > to) return false;
  }
  return true;
}
/* whether a box is on any of a shape on the screen, `ring`: [x, y, x, y ...] */
function onShape(ring, l, t, r, b) {
  let inside = false;
  const x = (l + r) / 2;
  const y = (t + b) / 2;
  for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
    const [ax, ay, bx, by] = [ring[k], ring[k + 1], ring[i], ring[i + 1]];
    if (cuts(ax, ay, bx, by, l, t, r, b)) return true;
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

const within = (a, x, y) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h;

/* `into(ring, i, x, y, z)` puts a point of the land on the screen in ring[i], ring[i + 1]; `height(town)` is how high it stands; `tops`, how
   far what grows on it stands over it, and `depth` how deep its cut edge goes. `taken()` is what else is on the screen: [x, y, w, h] each.
   `covered(x, y)`: one of the app's pins is there. `tag(town, side, hot)`: its name as painted, { canvas, w, h, edge } */
export function nextMarkers({ stage, towns, stations, into, height, tops, depth, size, area, taken, covered, tag, wide, shown, go }) {
  const near = neighbours(towns, stations.map((s) => ({ town: s.town ? s.town.i : null, dist: s.dist || {} })));
  const root = document.createElement('div');
  root.className = 'places-next';
  stage.append(root);
  let from = null;
  let tags = [];
  const rings = [];
  const point = new Float32Array(4);
  let others = [];
  const clear = () => {
    for (const q of tags) q.el.remove();
    tags = [];
    from = null;
  };
  function make(town) {
    from = town;
    tags = near[town.i].map((n) => {
      const t = towns[n.town];
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'places-next-town';
      el.setAttribute('aria-label', `Go to ${t.name}`);
      el.dataset.town = t.slug;
      const arrow = document.createElement('span');
      arrow.className = 'places-next-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      el.append(arrow);
      /* a click with no press of a pointer is the keyboard's */
      el.addEventListener('click', (event) => go(t, event.detail === 0));
      root.append(el);
      return { n, t, el, arrow, there: false, looked: false, side: 0, art: '', w: 0, h: 0, x: 0, y: 0, e: [0, 0], u: [0, 0], rank: 0, box: [0, 0, 0, 0] };
    });
  }
  /* its name, with the station's sign on the side that the land is and the chevron on the other */
  function paint(q, side, dark) {
    const art = `${side},${dark}`;
    if (art === q.art) return;
    q.art = art;
    q.side = side;
    for (const old of q.el.querySelectorAll('canvas')) old.remove();
    for (const hot of [false, true]) {
      const is = tag(q.t, -side, hot);
      const c = is.canvas;
      c.className = `places-next-face${hot ? ' is-hot' : ''}`;
      c.setAttribute('aria-hidden', 'true');
      c.style.width = `${is.w + is.edge * 2}px`;
      c.style.height = `${is.h + is.edge * 2}px`;
      c.style.left = `${(side > 0 ? 0 : ARROW) - is.edge}px`;
      c.style.top = `${(Math.max(FINGER, is.h) - is.h) / 2 - is.edge}px`;
      q.el.append(c);
      q.w = is.w + ARROW;
      q.h = Math.max(FINGER, is.h);
    }
    q.el.style.width = `${q.w}px`;
    q.el.style.height = `${q.h}px`;
    q.arrow.style.left = `${side > 0 ? q.w - ARROW : 0}px`;
  }
  /* the land as it is seen: its top, the foot of its cut edge and the tops of what grows on it */
  function project(town) {
    const high = height(town);
    [0, -depth, tops].forEach((up, k) => {
      const n = town.poly.length * 2;
      if (rings[k]?.length !== n) rings[k] = new Float32Array(n);
      for (let i = 0; i < town.poly.length; i++) into(rings[k], i * 2, town.poly[i][0], high + up, town.poly[i][1]);
    });
  }
  function free(l, t, r, b, placed, offLand) {
    for (const o of others) if (l < o[0] + o[2] + GAP && o[0] < r + GAP && t < o[1] + o[3] + GAP && o[1] < b + GAP) return false;
    for (const q of placed) if (l < q.x + q.w + GAP && q.x < r + GAP && t < q.y + q.h + GAP && q.y < b + GAP) return false;
    if (offLand) for (const ring of rings) if (onShape(ring, l - GAP, t - GAP, r + GAP, b + GAP)) return false;
    for (let x = 0; x <= 2; x++) for (let y = 0; y <= 2; y++) if (covered(l + ((r - l) * x) / 2, t + ((b - t) * y) / 2)) return false;
    return true;
  }
  /* out from its edge the way it lies, a little to either side of that. `whole`: all of the town is in view. Else one that has no room off the
     land because that is past the clear part is held at its rim, though that is over the last of the land */
  function seat(q, a, placed, whole) {
    const [ux, uy] = q.u;
    const first = (Math.abs(ux) * q.w + Math.abs(uy) * q.h) / 2 + GAP;
    let past = false;
    for (let d = first; d < first + REACH; d += PACE) {
      for (let k = 0; k < 7; k++) {
        const aside = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (q.h + GAP);
        const at = [q.e[0] + ux * d - uy * aside - q.w / 2, q.e[1] + uy * d + ux * aside - q.h / 2];
        const x = Math.min(a.x + a.w - q.w, Math.max(a.x, at[0]));
        const y = Math.min(a.y + a.h - q.h, Math.max(a.y, at[1]));
        past ||= !aside && (x !== at[0] || y !== at[1]);
        if (!free(x, y, x + q.w, y + q.h, placed, true)) continue;
        q.x = x;
        q.y = y;
        return true;
      }
    }
    if (whole || !past) return false;
    for (let d = first; d < first + REACH; d += PACE) {
      const at = [q.e[0] + ux * d - q.w / 2, q.e[1] + uy * d - q.h / 2];
      const x = Math.min(a.x + a.w - q.w, Math.max(a.x, at[0]));
      const y = Math.min(a.y + a.h - q.h, Math.max(a.y, at[1]));
      if (x === at[0] && y === at[1]) continue;
      /* over the cut edge or the trees at the last of it, never with its middle on the land */
      if (onShape(rings[0], x + q.w / 2, y + q.h / 2, x + q.w / 2, y + q.h / 2) || !free(x, y, x + q.w, y + q.h, placed, false)) return false;
      q.x = x;
      q.y = y;
      return true;
    }
    return false;
  }
  function show(q, on) {
    if (q.there === on) return;
    q.there = on;
    q.el.classList.toggle('is-there', on);
    if (on && !q.looked) {
      q.looked = true;
      shown(q.t);
    }
  }
  return {
    clear,
    /* none of them is wanted just now: they go softly */
    hide() {
      for (const q of tags) show(q, false);
    },
    /* `town` stands raised by itself and is at rest or in the reader's hand */
    update(town, dark) {
      if (town !== from) {
        clear();
        make(town);
      }
      const a = area();
      project(town);
      others = taken();
      const high = height(town);
      const [mx, my] = [a.x + a.w / 2, a.y + a.h / 2];
      let whole = true;
      for (let i = 0; i < rings[0].length; i += 2) if (!within(a, rings[0][i], rings[0][i + 1])) whole = false;
      /* the way out of the town there: the middle of the shared border, or where that is out of view the point of it nearest the middle of the view */
      const exit = (q) => {
        into(point, 0, q.n.at[0], high, q.n.at[1]);
        if (within(a, point[0], point[1])) return q.n.at;
        let [best, near1] = [q.n.at, Infinity];
        for (const p of q.n.along) {
          into(point, 0, p[0], high, p[1]);
          const d = Math.hypot(point[0] - mx, point[1] - my);
          if (d < near1 && within(a, point[0], point[1])) [best, near1] = [p, d];
        }
        return best;
      };
      const list = tags.filter((q) => {
        const [x, z] = exit(q);
        const long = Math.hypot(q.t.c[0] - town.c[0], q.t.c[1] - town.c[1]) || 1;
        into(point, 0, x, high, z);
        into(point, 2, x + ((q.t.c[0] - town.c[0]) / long) * 2, high, z + ((q.t.c[1] - town.c[1]) / long) * 2);
        const far = Math.hypot(point[2] - point[0], point[3] - point[1]) || 1;
        q.e[0] = point[0];
        q.e[1] = point[1];
        q.u[0] = (point[2] - point[0]) / far;
        q.u[1] = (point[3] - point[1]) / far;
        /* those on a line come first, then the edge nearest the middle of the view; one that stands there keeps its place */
        q.rank = Math.hypot(q.e[0] - mx, q.e[1] - my) - (q.n.line ? 80 : 0) - (q.there ? 40 : 0);
        return within(a, q.e[0], q.e[1]);
      });
      list.sort((p, q) => p.rank - q.rank);
      const most = wide() ? 3 : 2;
      const placed = [];
      for (const q of list) {
        if (placed.length === most) break;
        paint(q, q.u[0] < -0.05 ? -1 : 1, dark);
        if (!seat(q, a, placed, whole)) continue;
        placed.push(q);
        q.el.style.transform = `translate(${Math.round(q.x)}px, ${Math.round(q.y)}px)`;
        q.arrow.style.transform = `rotate(${Math.round((Math.atan2(q.u[1], q.u[0]) * 180) / Math.PI)}deg)`;
      }
      for (const q of tags) show(q, placed.includes(q));
    },
  };
}
