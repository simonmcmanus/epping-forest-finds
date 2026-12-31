/* The ground of one town as it is: gardens, parks, pitches, woods, car parks and every street. `ppu` is how many pixels of
   the page a map unit takes in the view it is for: from far off streets are drawn wider than they are, so that their pattern
   can be read. The same hand paints it from its own file and from the little that the whole forest has of it (sketch.js). */
import { box, chaikin, cnv, grown, rnd, trace } from './util.js';
import { PICTURE, closeTree, closeness, drawn, houseGap, rowGap, rowSize, rows, treeGap, treeSize, wide } from './stature.js';
import { SLOPE } from './constants.js';
import { rivers } from './rivers.js';
import { SPORT, marks, paintMarks, sportOf } from './pitches.js';
import { groveScales } from './groves.js';

/* the kinds of area and of way, by number: AREAS and WAYS in scripts/build-places-towns.js */
const FILL = ['#cdd28b', '#b9d07d', '#a6cf69', '#b9d284', '#97b364', '#ced68c', '#a8925f', '#a5c479', '#c6d194', '#a3cb66', '#4f7a3d', '#cfc8b4', '#8cc452', '#d9bd86', '#b5ad6c', '#a9d25c', '#8fb596'];
const FARM = ['#d4d792', '#c2ce83', '#d9d79a', '#b6c878', '#cdd189'];
const [FARMLAND, GRASS, PARK, , , , ALLOTMENTS, CHURCHYARD, SCHOOL, GOLF, WOOD, PARKING, PITCH] = Array(13).keys();
/* these go under the forest, and all the others over it */
const UNDER = [FARMLAND, GRASS, PARK, SCHOOL, GOLF];
const ROAD = ['#f2d79c', '#fffaf0', '#fdf5e4', '#fbf3e0', '#f1e8d2', '#dfd6bd'];
const EDGE = ['#a5824a', '#a89668', '#a89668', '#aa9a70', '#a9a077', '#b3aa86'];
const SAND = '#dfcb97';
/* small streets among the roofs of a town seen from far off, thin and pale, and a main road where nobody lives beside it */
const FAINT = ['', '', '', '', '#f1e8cd', '#e2dab2'];
const QUIET = ['#f1e6c8', '#e2d3a6'];
const STREAM = '#5fa6bd';

const channels = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mixed = (a, b, k) => { const [p, q] = [channels(a), channels(b)]; return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * k)).join()})`; };

/* Where people live or work beside a road: is there anything this near to a place on it but a house or two? */
const BESIDE = 0.55;
export function lived(plan, reach = BESIDE) {
  const kept = (plan.lived ||= new Map());
  if (kept.has(reach)) return kept.get(reach);
  if (plan.built) {
    const { x, y, cell, across, down, at } = plan.built;
    const by = (a, b) => {
      const [i, j, r] = [Math.floor((a - x) / cell), Math.floor((b - y) / cell), Math.round(reach / cell)];
      let many = 0;
      for (let v = Math.max(0, j - r); v <= Math.min(down - 1, j + r); v++) for (let u = Math.max(0, i - r); u <= Math.min(across - 1, i + r); u++) many += at(v * across + u);
      return many > 2;
    };
    kept.set(reach, by);
    return by;
  }
  const { x, y, n } = plan.homes;
  const grid = new Map();
  const key = (a, b) => Math.floor(a / reach) * 4096 + Math.floor(b / reach);
  const add = (a, b) => {
    const k = key(a, b);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(a, b);
  };
  for (let i = 0; i < n; i++) add(x[i], y[i]);
  for (const o of plan.shapes) for (const q of o.p) add(q[0], q[1]);
  const by = (a, b) => {
    let many = 0;
    for (let i = -1; i < 2; i++)
      for (let j = -1; j < 2; j++) {
        const near = grid.get(key(a + i * reach, b + j * reach)) || [];
        for (let h = 0; h < near.length; h += 2) if (Math.hypot(near[h] - a, near[h + 1] - b) < reach && ++many > 3) return true;
      }
    return false;
  };
  kept.set(reach, by);
  return by;
}
/* the stretches of the main roads with next to nobody beside them: just out of the town, and then well away from it */
function quiet(plan) {
  if (plan.quiet) return plan.quiet;
  const [by, near] = [lived(plan), lived(plan, BESIDE * 3)];
  const out = [[], []];
  for (const v of plan.ways) {
    if (v.kind < 1 || v.kind > 3) continue;
    let [run, how] = [[], -1];
    const done = () => { if (run.length > 1) out[how].push({ kind: v.kind, p: run, box: box(run) }); run = []; };
    for (let i = 1; i < v.p.length; i++) {
      const [a, b] = [v.p[i - 1], v.p[i]];
      const parts = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.3));
      for (let k = 0; k < parts; k++) {
        const [p, q] = [k / parts, (k + 1) / parts].map((f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        const [x, y] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const is = by(x, y) ? -1 : near(x, y) ? 0 : 1;
        if (is !== how) done();
        how = is;
        if (is >= 0) run.length ? run.push(q) : run.push(p, q);
      }
    }
    done();
  }
  return (plan.quiet = out);
}

/* half as long as a platform is, in map units */
const PLATFORM = 0.62;

/* the light, as ground.js has it: how far a shadow runs for each unit of height */
const AWAY = [SLOPE[0], SLOPE[1]];

/* where there are houses and gardens, from far off: the little grid of them, soft at its edges */
function settled({ across, down, at }, colour) {
  const c = cnv(across, down);
  const g = c.getContext('2d');
  g.fillStyle = colour;
  for (let j = 0; j < down; j++)
    for (let i = 0; i < across; i++) {
      let n = i;
      while (n < across && at(j * across + n)) n++;
      if (n > i) g.fillRect(i, j, n - i, 1);
      i = n;
    }
  return c;
}

/* A path from close to is worn: its edge goes in and out a little, and it has no corners. It is laid as dabs along the way, `wide` across, those of
   them that `here` says are to be seen */
function worn(g, p, wide, here) {
  const way = chaikin(p, false, 2);
  const step = wide * 0.3;
  let left = 0;
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1], way[i]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    const [u, v] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    for (; left < l; left += step) {
      const [x, y] = [a[0] + u * left, a[1] + v * left];
      if (!here(x, y)) continue;
      const [off, r] = [(rnd(x * 97, y * 89) - 0.5) * wide * 0.36, wide * (0.33 + 0.2 * rnd(y * 83, x * 101))];
      g.moveTo(x - v * off + r, y + u * off);
      g.ellipse(x - v * off, y + u * off, r, r * 0.86, 0, 0, 7);
    }
    left -= l;
  }
}
/* `g` is in map units already. `strew(woods)` lays what is on the ground from close to, and then the paths are worn into it. `on(a, b)`: is anything between these heights on this strip? `sides`: its west and east */
export async function town(g, W, t, plan, { on, sides, ppu, px, slim, turn, apart: spaced, bare = 0, low, strew, water }) {
  const { homes: h, trees: w, shapes, ways, areas } = plan;
  const groves = groveScales(plan, W.inWater);
  const seen = (b, pad = 0) => on(b[1] - pad, b[3] + pad) && b[2] > sides[0] - pad && b[0] < sides[1] + pad;
  const ring = (p) => {
    g.beginPath();
    trace(g, p);
  };
  g.save();
  g.beginPath();
  /* a little over its border, which the town beside it then paints up to: no line is left between them */
  trace(g, grown(t.poly, 0.2));
  g.clip();
  g.lineJoin = g.lineCap = 'round';
  g.fillStyle = '#c3d089';
  g.fillRect(t.box[0] - 1, t.box[1] - 1, t.box[2] - t.box[0] + 2, t.box[3] - t.box[1] + 2);

  /* ---------- the land ---------- */
  /* edges are no wider from far off than with the town in view, as its streets are not */
  const fine = Math.max(PICTURE, ppu);
  /* what can be seen in the view that it is for */
  const shown = Math.min(px, ppu * Math.min(2, globalThis.devicePixelRatio || 1));
  /* lines across an area, `step` apart, each `thick`: mown grass, a ploughed field, rows of beans */
  const striped = (b, an, step, thick, colour, stones) => {
    if (step * Math.min(px, shown * 1.5) < 2.4) return;
    const [cx, cy, r] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.hypot(b[2] - b[0], b[3] - b[1]) / 2];
    g.save();
    g.clip();
    g.translate(cx, cy);
    g.rotate(an);
    if (stones) {
      /* short of each other, as the stones in a churchyard are */
      g.lineCap = 'butt';
      g.lineWidth = thick;
      g.setLineDash(stones);
      g.strokeStyle = colour;
      g.beginPath();
      for (let v = -r; v < r; v += step) g.moveTo(-r, v), g.lineTo(r, v);
      g.stroke();
      g.setLineDash([]);
    } else {
      g.fillStyle = colour;
      for (let v = -r; v < r; v += step) g.fillRect(-r, v, r * 2, thick);
    }
    g.restore();
  };
  const lying = (p) => {
    /* the way its longest side runs */
    let [best, an] = [0, 0];
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > best) [best, an] = [l, Math.atan2(b[1] - a[1], b[0] - a[0])];
    });
    return an;
  };
  const paint = (o) => {
    if (!seen(o.box, 0.1)) return;
    const k = rnd(o.p[0][0], o.p[0][1]);
    ring(o.p);
    g.fillStyle = o.kind === FARMLAND ? FARM[Math.floor(k * 5)] : FILL[o.kind >= SPORT ? PITCH : o.kind];
    g.fill();
    if (o.kind === FARMLAND) striped(o.box, lying(o.p), 0.12, 0.045, 'rgba(120,132,58,.16)');
    else if (o.kind === PARK || o.kind === GOLF) striped(o.box, lying(o.p) + 0.5, 0.18, 0.09, 'rgba(226,246,158,.34)');
    else if (o.kind === ALLOTMENTS) {
      striped(o.box, lying(o.p), 0.05, 0.024, '#7ea04a');
      striped(o.box, lying(o.p) + Math.PI / 2, 0.19, 0.022, '#cdbb8c');
    } else if (o.kind === CHURCHYARD) {
      striped(o.box, lying(o.p) + 0.004, 0.052, 0.012, 'rgba(70,96,52,.45)', [0.02, 0.022]);
      /* the first lines were the path that was clipped to: the ground's ring is drawn again for the second */
      ring(o.p);
      striped(o.box, lying(o.p), 0.052, 0.009, 'rgba(240,238,226,.9)', [0.016, 0.026]);
    }
    else if (o.kind === PARKING) striped(o.box, lying(o.p) + Math.PI / 2, 0.026, 0.0035, 'rgba(255,255,255,.85)');
    if (o.kind === PITCH || o.kind >= SPORT) {
      /* one whose sport is known has its real markings, and any other the plain line round it */
      const sport = sportOf(o.kind);
      const found = sport && marks(o.kind, o.p, areas.some((b) => b !== o && sportOf(b.kind) === sport && b.box[0] >= o.box[0] && b.box[2] <= o.box[2] && b.box[1] >= o.box[1] && b.box[3] <= o.box[3]));
      striped(o.box, lying(o.p) + Math.PI / 2, 0.12, 0.06, 'rgba(206,240,140,.5)');
      if (found) {
        g.save();
        ring(o.p);
        g.clip();
        paintMarks(g, found, fine);
        g.restore();
      } else {
        ring(o.p);
        g.strokeStyle = 'rgba(255,255,255,.9)';
        g.lineWidth = Math.max(0.008, 0.7 / fine);
        g.stroke();
      }
    } else if (o.kind === PARK || o.kind === SCHOOL || o.kind === FARMLAND || o.kind === ALLOTMENTS) {
      ring(o.p);
      g.strokeStyle = 'rgba(92,122,58,.5)';
      g.lineWidth = Math.max(0.02, 0.6 / fine);
      g.stroke();
    }
  };
  /* 1 when the whole town is in view, and its small streets, gardens and shadows are to be quieter; 0 from near */
  const gap = spaced?.homes || houseGap(shown, ppu);
  const calm = rows(gap);
  /* every garden, in greens of its own; from far off they are all one soft green, for the pale streets to show against */
  const greens = ['#ccd79a', '#bdd083', '#d5d9a8', '#b4c97b'].map((c) => [mixed(c, '#ccd094', calm * 0.88), []]);
  for (let i = 0; i < h.n && !plan.built; i++) if (on(h.y[i] - 0.4, h.y[i] + 0.4) && h.x[i] > sides[0] - 0.4 && h.x[i] < sides[1] + 0.4) greens[Math.floor(rnd(h.y[i], h.x[i]) * 4)][1].push(i);
  for (const o of areas)
    if (UNDER.includes(o.kind)) {
      paint(o);
      await turn();
    }
  await turn();
  if (plan.built) {
    const { x, y, cell, across, down } = plan.built;
    const c = settled(plan.built, '#ccd094');
    g.imageSmoothingEnabled = true;
    g.drawImage(c, x, y, across * cell, down * cell);
    c.width = c.height = 0;
  }
  for (const [colour, list] of greens) {
    g.fillStyle = colour;
    g.beginPath();
    for (const i of list) {
      const [c, s] = [Math.cos(h.from[i]), Math.sin(h.from[i])];
      const wide2 = Math.min(0.5, Math.max(h.long[i], 0.1)) / 2 + 0.02;
      const [a, b] = [-Math.min(h.off[i], 0.16), 0.24];
      const [x, y] = [h.x[i], h.y[i]];
      g.moveTo(x + c * a - s * wide2, y + s * a + c * wide2);
      g.lineTo(x + c * b - s * wide2, y + s * b + c * wide2);
      g.lineTo(x + c * b + s * wide2, y + s * b - c * wide2);
      g.lineTo(x + c * a + s * wide2, y + s * a - c * wide2);
      g.closePath();
    }
    g.fill();
    await turn();
  }
  await turn();
  /* the forest, a little ragged at its edge, and lighter there */
  const woods = [...W.forest, ...areas.filter((o) => o.kind === WOOD && seen(o.box, 0.2)).map((o) => o.p)];
  g.strokeStyle = 'rgba(112,146,72,.75)';
  g.lineWidth = 0.13;
  g.fillStyle = FILL[WOOD];
  for (const r of woods) {
    ring(r);
    g.stroke();
  }
  for (const r of woods) {
    ring(r);
    g.fill();
  }
  if (strew) await strew(woods);
  /* Woodland canopy is painted low beneath every path and pond, instead of rising up in dense stands. */
  {
    g.fillStyle = `rgba(52,92,44,${low && bare ? 0.28 + 0.22 * bare : 0.28})`;
    g.beginPath();
    for (let i = 0; i < w.n; i++) {
      if (!w.wood[i] || w.own?.[i] || !on(w.y[i] - 1, w.y[i] + 1) || w.x[i] < sides[0] - 1 || w.x[i] > sides[1] + 1) continue;
      const r = w.gap[i] * (0.34 + 0.14 * rnd(w.x[i], w.y[i]));
      g.moveTo(w.x[i] + r, w.y[i]);
      g.ellipse(w.x[i], w.y[i], r, r * 0.85, 0, 0, 7);
    }
    g.fill();
    await turn();
  }
  for (const o of areas)
    if (!UNDER.includes(o.kind) && o.kind !== WOOD) {
      paint(o);
      await turn();
    }
  await turn();

  /* ---------- the ways ---------- */
  const draw = async (kinds, colour, extra) => {
    for (const k of kinds) {
      g.beginPath();
      for (const v of ways) if (v.kind === k && seen(v.box, 0.3)) v.p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      g.strokeStyle = Array.isArray(colour) ? colour[k] : colour;
      g.lineWidth = wide(k, ppu) + extra;
      g.stroke();
      await turn();
    }
  };
  await draw([7], '#cfdcae', 0.03);
  await draw([7], STREAM, 0);
  rivers(g, W.rivers, on, ppu);
  /* the lakes and ponds (ponds.js), here, under the paths and roads */
  water?.();
  g.lineJoin = g.lineCap = 'round';
  g.globalAlpha = 0.75;
  if (!strew) await draw([6], SAND, 0);
  else
    for (const [colour, more] of [['rgba(136,128,78,.6)', 1.7], [SAND, 1]]) {
      const thick = wide(6, ppu) * more;
      g.fillStyle = colour;
      g.beginPath();
      for (const v of ways) if (v.kind === 6 && seen(v.box, 0.1)) worn(g, v.p, thick, (x, y) => x > sides[0] - thick && x < sides[1] + thick && on(y - thick, y + thick));
      g.fill();
      await turn();
    }
  g.globalAlpha = 1;
  /* on the painting of all the land a main road has a stronger edge, to be one unbroken line from as far off as that */
  const rim = Math.max(0.018, (spaced ? 1.9 : 1.1) / fine);
  const tone = ROAD.map((c, k) => (FAINT[k] ? mixed(c, FAINT[k], calm) : c));
  g.globalAlpha = 1 - calm;
  if (calm < 1) await draw([5], EDGE, rim * 0.5);
  /* the edge of a small street, half as strong with the whole town in view */
  g.globalAlpha = 1 - calm * 0.5;
  await draw([4], EDGE, Math.max(0.018, 1.1 / fine) * (1 - calm * 0.3));
  g.globalAlpha = 1;
  /* with the trees of the woods gone, a path is a little wider and has a dark edge, to be seen at a glance on their green */
  if (bare) await draw([5], `rgba(34,58,26,${0.55 * bare})`, 0.042 * bare);
  await draw([5], tone, 0.018 * bare);
  await draw([4], tone, 0);
  await draw([3, 2, 1, 0], spaced ? '#8f7f50' : EDGE, rim);
  await draw([3, 2, 1, 0], ROAD, 0);
  /* through the forest and the fields a main road is no brighter than the ground: at night it is not lit there */
  for (const [k, list] of quiet(plan).entries()) {
    g.strokeStyle = QUIET[k];
    for (const v of list) {
      if (!seen(v.box, 0.3)) continue;
      g.lineWidth = wide(v.kind, ppu);
      g.beginPath();
      v.p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      g.stroke();
    }
  }
  await turn();
  /* a line down the middle, once there is room for one */
  if (wide(1, ppu) * px > 11) {
    g.setLineDash([0.036, 0.036]);
    g.lineCap = 'butt';
    g.strokeStyle = 'rgba(150,136,104,.75)';
    g.lineWidth = 0.006;
    g.beginPath();
    for (const v of ways) if (v.kind > 0 && v.kind < 4 && seen(v.box, 0.3)) v.p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
    g.stroke();
    g.setLineDash([]);
  }

  /* ---------- the station: a platform down each side of the line, with its white edge ---------- */
  g.lineCap = 'butt';
  if (slim) for (const r of W.routes)
    for (const at of r.stops) {
      const c = W.where(r, at);
      if (at < r.under || W.townOf(c) !== t || !on(c[1] - 2, c[1] + 2)) continue;
      const half = Math.max(PLATFORM, 2.4 * slim);
      for (const side of [-1, 1])
        for (const [off, thick, colour] of [
          [2.24, 0.98, 'rgba(60,62,44,.5)'],
          [2.18, 0.86, '#cfc7b6'],
          [1.8, 0.12, '#fffdf4'],
        ]) {
          g.beginPath();
          for (let k = -6; k <= 6; k++) {
            const [a, b] = [W.where(r, at + (half * k) / 6 - 0.03), W.where(r, at + (half * k) / 6 + 0.03)];
            const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            g.lineTo((a[0] + b[0]) / 2 - ((b[1] - a[1]) / l) * side * off * slim, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / l) * side * off * slim);
          }
          g.strokeStyle = colour;
          g.lineWidth = thick * slim;
          g.stroke();
        }
    }

  /* ---------- what falls on it: the shadows of the houses and the trees as they are drawn from this far off ---------- */
  const out = [0, 0, 0, 0];
  /* a few hundred at a time. Of a small piece of the ground most hold nothing: there is then nothing to fill, and it goes on without
     handing the page back for each, though for every tenth of them, so that no step is long */
  let many = 0;
  let idle = 0;
  const some = async () => {
    if (!many && ++idle < 10) return;
    g.fill();
    await turn();
    g.beginPath();
    many = idle = 0;
  };
  g.fillStyle = `rgba(38,46,30,${0.4 - 0.2 * calm})`;
  g.beginPath();
  for (let i = 0; i < h.n && h.gap[i] >= gap; i++) {
    if (i % 400 === 399) await some();
    if (!on(h.y[i] - 1, h.y[i] + 1) || h.x[i] < sides[0] - 1 || h.x[i] > sides[1] + 1) continue;
    drawn(h.long[i], h.short[i], h.from[i] - h.an[i], h.off[i], h.road[i], gap, ppu, out);
    const tall = 0.055 * out[3];
    const [c, s, l, d] = [Math.cos(h.an[i]), Math.sin(h.an[i]), out[0] / 2, out[1] / 2];
    const [x, y] = [h.x[i] + Math.cos(h.from[i]) * out[2] + AWAY[0] * tall * 0.8, h.y[i] + Math.sin(h.from[i]) * out[2] + AWAY[1] * tall * 0.8];
    many++;
    g.moveTo(x + l * c - d * s, y + l * s + d * c);
    g.lineTo(x - l * c - d * s, y - l * s + d * c);
    g.lineTo(x - l * c + d * s, y - l * s - d * c);
    g.lineTo(x + l * c + d * s, y + l * s - d * c);
    g.closePath();
  }
  for (const o of shapes) {
    if (!seen(o.box, 0.2)) continue;
    trace(g, o.p.map(([x, y]) => [x + AWAY[0] * 0.1, y + AWAY[1] * 0.1]));
  }
  g.fill();
  await turn();
  const apart = spaced?.trees || treeGap(shown, ppu);
  const lined = rowGap(spaced?.roads || ppu);
  /* from close to it is soft at its edge: three of them, one in the other */
  /* none under a tree of a wood that has given way (wayside.js): `bare` of them have */
  const cast = (i) => !(bare && w.wood?.[i] && !w.own?.[i] && rnd(w.y[i], w.x[i]) < bare);
  for (const [large, dark] of strew ? [[1.3, 0.1], [1, 0.12], [0.66, 0.14]] : [[1, 0.3 - 0.08 * calm]]) {
    g.fillStyle = `rgba(22,40,20,${dark})`;
    g.beginPath();
    for (let i = 0; i < w.n; i++) {
      if (i % 400 === 399) await some();
      /* where it is first: most of a town is outside a small piece of the ground */
      if (!on(w.y[i] - 1, w.y[i] + 1) || w.x[i] < sides[0] - 1 || w.x[i] > sides[1] + 1) continue;
      const [gap, size] = w.row[i] ? [lined, rowSize(lined)] : closeTree(spaced ? 0 : closeness(ppu), apart, treeSize(apart), w.own?.[i]);
      if (w.gap[i] < gap || !cast(i) || !groves[i]) continue;
      /* none for a tree that a herd has had cleared away */
      if (t.keeps && !t.keeps(w.x[i], w.y[i], size)) continue;
      /* `shade`: how large it is against the others, 0 for one that has made way (story/) */
      const wide1 = size * 0.27 * large * groves[i] * (t.shade ? t.shade(w.x[i], w.y[i]) : 1);
      if (!wide1) continue;
      const [x, y] = [w.x[i] + wide1 * 0.42, w.y[i]];
      many++;
      g.moveTo(x + wide1, y);
      g.ellipse(x, y, wide1, wide1 * 0.5, 0.1, 0, 7);
    }
    if (strew) g.fill();
  }
  /* and under the single trees of the open land that stand live on the painting of all of it (woods.js) */
  if (spaced && t.sketch) {
    const { x: xs, y: ys, wood, tall } = t.sketch.trees;
    for (let i = 0; i < xs.length; i++) {
      if (wood[i] || !on(ys[i] - 1, ys[i] + 1) || xs[i] < sides[0] - 1 || xs[i] > sides[1] + 1) continue;
      const wide = tall[i] * spaced.crowns * 0.2;
      g.moveTo(xs[i] + wide * 1.42, ys[i]);
      g.ellipse(xs[i] + wide * 0.42, ys[i], wide, wide * 0.5, 0.1, 0, 7);
    }
  }
  if (!strew) g.fill();
  g.restore();
  await turn();
}
