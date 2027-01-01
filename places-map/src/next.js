/* On to the next town, from a town raised by itself: its neighbour's name, as it is over the whole forest (names.js), with a chevron that
   points the way, and is a button. On a wide map every neighbour is offered as before. On a phone only an edge the reader has panned
   towards is offered, if it can be placed clear of the app's pins and controls. */

/* how far a marker keeps from the land and from whatever else is there, in pixels */
const GAP = 6;
/* the chevron beside the name, and what a finger needs */
const ARROW = 24;
const FINGER = 44;
/* the places that are looked at, this far apart, on a narrow clear part and on a wide one, and the cells that the land is counted in */
const STEP = 8;
const WIDE_STEP = 16;
const CELL = 8;
/* what a place costs besides its distance from where the button would be, in pixels of that distance */
const OPPOSITE = 500;
const ON_LAND = 300;
const OVER_LAND = 80;
const INLAND = 1.5;
const MIDDLE = 1500;
const MARKED = 5000;
/* how far a press on one goes before it is the map that is held */
const SLOP = 8;
/* one keeps its place until another is this much better; nearer than HOLD it is the same place, and it slides */
const SWAP = 60;
const HOLD = 40;
/* how much nearer than the town's own view they go, and how far back they come */
export const NEXT_GONE = 2.6;
export const NEXT_BACK = 2.3;
/* and with the app's pins on the town, among which they are not to stand */
export const NEXT_GONE_PINS = 1.25;
export const NEXT_BACK_PINS = 1.15;
/* what it costs one whose edge is out of view to stand anywhere but at the rim */
const OFF_RIM = 1200;
/* how far past a town's edge the way to its neighbour is aimed at */
const REACH = 60;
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

/* The edge a reader is exploring, in world coordinates rather than compass-dependent screen directions. Check actual shared
   border points (or the line's exit), not the neighbouring town's distant centre. Progress must be along the way and reasonably
   near that edge. Keep one existing choice longer than a new one, and require a clearly better new choice before switching. */
export function edgeNeighbour(neighbours, home, centre, pixels, held = null) {
  const dx = centre[0] - home[0], dz = centre[1] - home[1];
  const choices = [];
  for (const n of neighbours) {
    const staying = n.town === held;
    if (pixels < (staying ? 20 : 32)) continue;
    let best = Infinity;
    for (const p of n.along.length ? [n.at, ...n.along] : [n.at]) {
      const x = p[0] - home[0], z = p[1] - home[1];
      const distance = Math.hypot(x, z);
      if (distance < 0.01) continue;
      const progress = (dx * x + dz * z) / (distance * distance);
      const left = Math.hypot(p[0] - centre[0], p[1] - centre[1]) / distance;
      if (progress < (staying ? 0.42 : 0.58) || left > (staying ? 0.72 : 0.58)) continue;
      best = Math.min(best, left);
    }
    if (best < Infinity) choices.push({ town: n.town, score: best });
  }
  choices.sort((a, b) => a.score - b.score || a.town - b.town);
  const old = choices.find((q) => q.town === held);
  const best = choices[0];
  return old && best.score + 0.12 >= old.score ? old.town : best?.town ?? null;
}

/* Where the buttons go. `land(box, rings)` once for a view: `box` is the clear part of the map { x, y, w, h } and each of `rings` a shape of
   the land on the screen, [x, y, x, y ...]. Then `seat(q, hard, placed, covered)` for each, in turn: q = { w, h, e: the point of the screen
   where the way to its neighbour leaves the town, u: the way on from there, there: whether it stands, at q.x, q.y }. `hard`: boxes
   [x, y, w, h] that it is never over, and with a fifth number, what it costs to be over one. `placed`: those that have theirs. `covered(x, y)`:
   one of the app's pins is there. It sets q.x, q.y and q.out (its edge is out of view), and says whether there was any room. Nothing is made
   for a view after the first of its size */
export function seats() {
  let box = null;
  let cols = 0;
  let rows = 0;
  let land = new Uint8Array(0);
  let sum = new Uint32Array(0);
  let crosses = new Float32Array(64);
  function paint(ring) {
    for (let row = 0; row < rows; row++) {
      const y = box.y + (row + 0.5) * CELL;
      let n = 0;
      for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
        const [ay, by] = [ring[k + 1], ring[i + 1]];
        if (ay > y === by > y || n === crosses.length) continue;
        const x = ring[k] + ((y - ay) / (by - ay)) * (ring[i] - ring[k]);
        let at = n++;
        for (; at > 0 && crosses[at - 1] > x; at--) crosses[at] = crosses[at - 1];
        crosses[at] = x;
      }
      for (let i = 0; i + 1 < n; i += 2) {
        const from = Math.max(0, Math.floor((crosses[i] - box.x) / CELL));
        const to = Math.min(cols, Math.ceil((crosses[i + 1] - box.x) / CELL));
        if (to > from) land.fill(1, row * cols + from, row * cols + to);
      }
    }
  }
  /* how much of a box is land, 0 to 1 */
  function share(l, t, r, b) {
    const x0 = Math.max(0, Math.floor((l - box.x) / CELL));
    const y0 = Math.max(0, Math.floor((t - box.y) / CELL));
    const x1 = Math.min(cols, Math.ceil((r - box.x) / CELL));
    const y1 = Math.min(rows, Math.ceil((b - box.y) / CELL));
    if (x1 <= x0 || y1 <= y0) return 0;
    const w = cols + 1;
    return (sum[y1 * w + x1] - sum[y0 * w + x1] - sum[y1 * w + x0] + sum[y0 * w + x0]) / ((x1 - x0) * (y1 - y0));
  }
  return {
    land(clearBox, rings) {
      box = clearBox;
      cols = Math.ceil(box.w / CELL);
      rows = Math.ceil(box.h / CELL);
      if (land.length < cols * rows) land = new Uint8Array(cols * rows);
      if (sum.length < (cols + 1) * (rows + 1)) sum = new Uint32Array((cols + 1) * (rows + 1));
      land.fill(0);
      for (const ring of rings) paint(ring);
      sum.fill(0, 0, cols + 1);
      for (let y = 0; y < rows; y++) {
        let run = 0;
        sum[(y + 1) * (cols + 1)] = 0;
        for (let x = 0; x < cols; x++) {
          run += land[y * cols + x];
          sum[(y + 1) * (cols + 1) + x + 1] = sum[y * (cols + 1) + x + 1] + run;
        }
      }
    },
    seat(q, hard, placed, covered, strict = false) {
      const { w, h } = q;
      if (strict && (w > box.w || h > box.h)) return false;
      /* where its middle may be */
      const left = box.x + w / 2;
      const top = box.y + h / 2;
      const right = Math.max(left, box.x + box.w - w / 2);
      const bottom = Math.max(top, box.y + box.h - h / 2);
      const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
      const [ex, ey] = q.e;
      const [ux, uy] = q.u;
      q.out = !(ex >= box.x && ex <= box.x + box.w && ey >= box.y && ey <= box.y + box.h);
      const tx = q.out ? ex + ux * REACH - mx : ex - mx + ux * REACH;
      const ty = q.out ? ey + uy * REACH - my : ey - my + uy * REACH;
      const long = Math.hypot(tx, ty) || 1;
      let ix;
      let iy;
      if (q.out) {
        /* where the way there leaves the rim */
        const t = Math.min(1, tx ? (tx > 0 ? right - mx : left - mx) / tx : 1, ty ? (ty > 0 ? bottom - my : top - my) / ty : 1);
        ix = mx + tx * t;
        iy = my + ty * t;
      } else {
        const d = (Math.abs(ux) * w + Math.abs(uy) * h) / 2 + GAP;
        ix = ex + ux * d;
        iy = ey + uy * d;
      }
      ix = Math.min(right, Math.max(left, ix));
      iy = Math.min(bottom, Math.max(top, iy));
      const held = q.there;
      const [px, py] = [q.x + w / 2, q.y + h / 2];
      let best = Infinity;
      let bx = 0;
      let by = 0;
      const weigh = (x, y) => {
        const l = x - w / 2;
        const t = y - h / 2;
        const [r, b] = [l + w, t + h];
        let cost = Math.hypot(x - ix, y - iy);
        if (held && Math.hypot(x - px, y - py) > HOLD) cost += SWAP;
        if (cost >= best) return;
        for (const p of placed) if (l < p.x + p.w + GAP && p.x < r + GAP && t < p.y + p.h + GAP && p.y < b + GAP) return;
        for (const o of hard) {
          if (l < o[0] + o[2] + GAP && o[0] < r + GAP && t < o[1] + o[3] + GAP && o[1] < b + GAP) {
            if (strict || !o[4]) return;
            /* what stands on the land is of less account to one that is held at the rim */
            cost += q.out && o[4] < MARKED ? o[4] / 4 : o[4];
          }
        }
        const away = Math.hypot(x - mx, y - my) || 1;
        const side = ((x - mx) * tx + (y - my) * ty) / (away * long);
        /* A mobile hint belongs on the side it points to, otherwise it is better omitted. */
        if (strict && side < 0) return;
        cost += (1 - side) * OPPOSITE;
        const on = share(l - GAP, t - GAP, r + GAP, b + GAP);
        const depth = Math.min(x - left, right - x, y - top, bottom - y);
        if (q.out) cost += on * OVER_LAND + (depth > 0.5 ? OFF_RIM + depth * INLAND : 0);
        else if (on) cost += ON_LAND * (1 + on);
        if (Math.abs(x - mx) < box.w / 6 && Math.abs(y - my) < box.h / 6) {
          if (strict && box.h >= h * 2 && box.w >= w * 2) return;
          cost += MIDDLE;
        }
        if (cost >= best) return;
        pins: for (let i = 0; i <= 2; i++) {
          for (let k = 0; k <= 2; k++) {
            if (covered(l + (w * i) / 2, t + (h * k) / 2)) {
              if (strict) return;
              cost += MARKED;
              break pins;
            }
          }
        }
        if (cost >= best) return;
        best = cost;
        bx = x;
        by = y;
      };
      weigh(ix, iy);
      if (held) weigh(Math.min(right, Math.max(left, px)), Math.min(bottom, Math.max(top, py)));
      const step = box.w > 600 ? WIDE_STEP : STEP;
      /* the four rims, and in from them */
      for (let y = top; ; y = Math.min(bottom, y + step)) {
        for (let x = left; ; x = Math.min(right, x + step)) {
          weigh(x, y);
          if (x >= right) break;
        }
        if (y >= bottom) break;
      }
      if (best === Infinity) return false;
      q.x = bx - w / 2;
      q.y = by - h / 2;
      return true;
    },
  };
}

const within = (a, x, y) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h;

/* `into(ring, i, x, y, z)` puts a point of the land on the screen in ring[i], ring[i + 1]; `height(town)` is how high it stands; `tops`, how
   far what grows on it stands over it, and `depth` how deep its cut edge goes. `taken()` is what else is on the screen: [x, y, w, h] each.
   `covered(x, y)`: one of the app's pins is there. `tag(town, side, hot)`: its name as painted, { canvas, w, h, edge } */
export function nextMarkers({ stage, towns, stations, into, height, tops, depth, area, taken, covered, tag, shown, go, grab, wheel }) {
  const near = neighbours(towns, stations.map((s) => ({ town: s.town ? s.town.i : null, dist: s.dist || {} })));
  const root = document.createElement('div');
  root.className = 'places-next';
  stage.append(root);
  let from = null;
  let tags = [];
  let edgeChoice = null;
  const rings = [];
  const point = new Float32Array(4);
  const finder = seats();
  const clear = () => {
    for (const q of tags) q.el.remove();
    tags = [];
    edgeChoice = null;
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
      /* a finger or the mouse that moves from one has the map, as anywhere on it, and so has one that joins a hand already on it */
      let start = null;
      el.addEventListener('pointerdown', (e) => {
        start = [e.clientX, e.clientY];
        if (grab(e, ...start, false)) start = null;
        /* a finger's moves stay with what it went down on; the mouse's are kept here, or one from near the edge is gone before it has moved */
        else if (e.pointerType === 'mouse') el.setPointerCapture(e.pointerId);
      });
      const letGo = () => (start = null);
      el.addEventListener('pointerup', letGo);
      el.addEventListener('pointercancel', letGo);
      el.addEventListener('pointermove', (e) => {
        if (!start || !e.buttons || Math.hypot(e.clientX - start[0], e.clientY - start[1]) < SLOP) return;
        grab(e, ...start, true);
        start = null;
      });
      el.addEventListener('wheel', wheel, { passive: false });
      /* a click with no press of a pointer is the keyboard's */
      el.addEventListener('click', (event) => go(t, event.detail === 0));
      root.append(el);
      return { n, t, el, arrow, there: false, looked: false, side: 0, art: '', w: 0, h: 0, x: 0, y: 0, out: false, e: [0, 0], u: [0, 0], rank: 0 };
    });
  }
  /* its name, with the station's sign on the side that the land is and the chevron on the other */
  function paint(q, side, dark, compact = false) {
    const art = `${side},${dark},${compact}`;
    if (art === q.art) return;
    q.art = art;
    q.side = side;
    q.compact = compact;
    q.el.classList.toggle('is-compact', compact);
    for (const old of q.el.querySelectorAll('canvas, .places-next-compact')) old.remove();
    if (compact) {
      /* Narrow map: a compact real text name, in at most two words per line, without a station emblem.
         Keep the 44px button; only the visual name is smaller, so it fits a clear edge without covering places. */
      const name = document.createElement('span');
      name.className = 'places-next-compact';
      name.classList.toggle('is-single', !q.t.name.includes(' '));
      name.setAttribute('aria-hidden', 'true');
      name.textContent = q.t.name;
      name.style.left = `${side > 0 ? 0 : ARROW}px`;
      q.el.append(name);
      q.w = Math.ceil(name.getBoundingClientRect().width) + ARROW;
      q.h = FINGER;
    } else for (const hot of [false, true]) {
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
  function show(q, on) {
    if (q.there !== on) q.el.classList.toggle('is-there', on);
    q.there = on;
    /* its file is fetched when the reader can see that way */
    if (on && !q.out && !q.looked) {
      q.looked = true;
      shown(q.t);
    }
  }
  return {
    clear,
    /* none of them is wanted just now: they go softly */
    hide() {
      edgeChoice = null;
      for (const q of tags) show(q, false);
    },
    /* `town` stands raised by itself and is at rest or in the reader's hand */
    update(town, dark, steady, edge = null) {
      if (town !== from) {
        clear();
        make(town);
      }
      if (edge) {
        edgeChoice = edgeNeighbour(near[town.i], edge.home, edge.centre, edge.pixels, edgeChoice);
        for (const q of tags) if (q.n.town !== edgeChoice) show(q, false);
        if (edgeChoice === null) return;
      } else edgeChoice = null;
      const active = edge ? tags.filter((q) => q.n.town === edgeChoice) : tags;
      const a = area();
      project(town);
      finder.land(a, rings);
      const hard = taken();
      const high = height(town);
      const [mx, my] = [a.x + a.w / 2, a.y + a.h / 2];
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
      for (const q of active) {
        const [x, z] = exit(q);
        const long = Math.hypot(q.t.c[0] - town.c[0], q.t.c[1] - town.c[1]) || 1;
        into(point, 0, x, high, z);
        into(point, 2, x + ((q.t.c[0] - town.c[0]) / long) * 2, high, z + ((q.t.c[1] - town.c[1]) / long) * 2);
        const far = Math.hypot(point[2] - point[0], point[3] - point[1]) || 1;
        q.e[0] = point[0];
        q.e[1] = point[1];
        q.u[0] = (point[2] - point[0]) / far;
        q.u[1] = (point[3] - point[1]) / far;
        /* those on a line have their places first, then the nearest; one that stands there keeps its turn */
        q.rank = Math.hypot(q.e[0] - mx, q.e[1] - my) - (q.n.line ? 1e5 : 0) - (q.there ? 40 : 0);
        if (!q.art || q.compact !== !!edge) paint(q, q.u[0] < -0.05 ? -1 : 1, dark, !!edge);
      }
      active.sort((p, q) => p.rank - q.rank);
      const placed = [];
      for (const q of active) {
        /* The existing wide-screen layout stays put under a hand. On a phone a pin always gets the space and tap. */
        const on = (!edge && steady && q.there) || finder.seat(q, hard, placed, covered, !!edge);
        if (on) {
          placed.push(q);
          /* out of view the arrow points from the button to the way there */
          const dx = q.out ? q.e[0] + q.u[0] * REACH - q.x - q.w / 2 : q.u[0];
          const dy = q.out ? q.e[1] + q.u[1] * REACH - q.y - q.h / 2 : q.u[1];
          const way = dx / (Math.hypot(dx, dy) || 1);
          paint(q, way < -0.2 ? -1 : way > 0.2 ? 1 : q.side, dark, !!edge);
          q.el.style.transform = `translate(${Math.round(q.x)}px, ${Math.round(q.y)}px)`;
          q.arrow.style.transform = `rotate(${Math.round((Math.atan2(dy, dx) * 180) / Math.PI)}deg)`;
        }
        show(q, on);
      }
    },
  };
}
