/* Painting the ground: one large picture laid over all the towns, and the cut edge of the land. */
import ROADS from '../data/roads.json';
import WATER from '../data/water.json';
import { PAD, GW, GH } from './constants.js';
import { rnd, box, cnv, trace, soft, noise } from './util.js';
import { town as streets } from './streets.js';
import { rivers } from './rivers.js';
/* what every painting of it uses, made once */
export const brushes = async (W, turn) => ({
  forest: await woodland(W, turn),
  drifts: await noise(256, 42, 5, 20, 235, turn),
  speckle: await noise(256, 8, 9, 40, 215, turn),
});
/* The ground is painted and handed to the graphics card a strip at a time, so no one step is long. `area` is the part of
   it to paint, west, north, east and south, and `scale` pixels to a map unit; `put(canvas, top)` takes each strip, and
   turn() lets the page have the main thread back. `ppu` is given for one that is to be seen from near, and is how many
   pixels of the page a map unit has there: towns whose streets have been fetched then get them (streets.js). `only`: the
   one such town that it is for, and nothing of what is round it is painted */
export async function ground(W, { area, scale, brush, turn, ppu = 0, giant = 1, slim = 1, only, deepest = 260 }, put) {
  const width = Math.round((area[2] - area[0]) * scale);
  const height = Math.round((area[3] - area[1]) * scale);
  const deep = Math.ceil(Math.min(height, deepest));
  for (let top = 0; top < height; top += deep) {
    const c = cnv(width, Math.min(deep, height - top));
    await strip(W, { c, top, area, height, brush, turn, scale, ppu, giant, slim, only });
    await turn(true);
    put(c, top, width, height);
    /* hand its memory back now, not whenever the browser next tidies up */
    c.width = c.height = 0;
    await turn();
  }
}
/* the forest floor, soft at its edge: one small picture for all the strips */
async function woodland(W, turn) {
  const c = cnv(Math.round(GW * 5.5), Math.round(GH * 5.5));
  const f = c.getContext('2d');
  lie(f, PAD, c.width, c.height, 0);
  f.fillStyle = f.strokeStyle = '#2f5a2c';
  f.lineJoin = 'round';
  f.lineWidth = 1.3;
  for (const r of W.forest) {
    f.beginPath();
    trace(f, r);
    f.fill();
    f.stroke();
    await turn();
  }
  return [soft(c, 4), soft(c, 2)];
}
/* map units on a sheet of this size that covers `area`, from `top` pixels down it */
function lie(q, area, width, height, top) {
  const [x, y] = [width / (area[2] - area[0]), height / (area[3] - area[1])];
  q.setTransform(x, 0, 0, y, -area[0] * x, -area[1] * y - top);
}

const TINT = ['#b9cb7c', '#aec573', '#b4c777', '#bccd80', '#adc271', '#b7c97a', '#b0c474', '#bdce83', '#b3c678'];
const FIELDS = ['#cbd38a', '#a3bd68', '#c9cc86', '#97b562', '#d6d197', '#b6cb7d'];

/* what lies across the towns: the forest floor, the main roads and the greens */
async function country(W, g, { area, width, height, top, tall, forest, on, turn, ppu }) {
  g.globalAlpha = 0.8;
  g.drawImage(forest[0], PAD[0], PAD[1], GW, GH);
  g.globalAlpha = 0.55;
  g.drawImage(forest[1], PAD[0], PAD[1], GW, GH);
  g.globalAlpha = 1;
  rivers(g, W.rivers, on, ppu);
  /* main roads, faint: drawn whole on their own sheet first so joins and twin carriageways never show darker */
  const rm = cnv(width, tall),
    rg = rm.getContext('2d');
  lie(rg, area, width, height, top);
  rg.lineCap = rg.lineJoin = 'round';
  for (const [extra, col] of [
    [0.2, '#8d9468'],
    [0, '#efe6cb'],
  ])
    ROADS.forEach((set, k) => {
      rg.strokeStyle = col;
      rg.lineWidth = [0.3, 0.42, 0.66][k] + extra;
      rg.beginPath();
      for (const p of set) {
        if (!p.some((q) => on(q[1] - 1, q[1] + 1)) && !on(Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1])))) continue;
        p.forEach((q, i) => (i ? rg.lineTo(...q) : rg.moveTo(...q)));
      }
      rg.stroke();
    });
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 0.5;
  g.drawImage(rm, 0, 0);
  g.restore();
  rm.width = rm.height = 0;
  await turn();
  /* village greens: mown stripes, a daisy edge and a pale path round them */
  for (const v of W.greens)
    for (const r of v.rings) {
      const b = box(r);
      if (!on(b[1] - 1, b[3] + 1)) continue;
      g.lineJoin = 'round';
      for (const [wd, c] of [
        [1.5, 'rgba(176,201,110,.55)'],
        [0.62, '#e9dfb8'],
        [0.3, '#c9d98a'],
      ]) {
        g.beginPath();
        trace(g, r);
        g.strokeStyle = c;
        g.lineWidth = wd;
        g.stroke();
      }
      g.save();
      g.beginPath();
      trace(g, r);
      g.fillStyle = '#a9d25c';
      g.fill();
      g.clip();
      g.fillStyle = 'rgba(214,240,140,.6)';
      g.translate(b[0], b[1]);
      g.rotate(-0.75);
      for (let i = -20; i < 30; i += 2) g.fillRect(-20, i * 0.42, 60, 0.42);
      g.restore();
    }
}
async function strip(W, { c, top, area, height, brush, turn, scale, ppu, giant, slim, only }) {
  const { forest, drifts, speckle } = brush;
  const { width } = c;
  const g = c.getContext('2d');
  lie(g, area, width, height, top);
  const tall = area[3] - area[1];
  const y0 = area[1] + (top / height) * tall;
  const y1 = area[1] + ((top + c.height) / height) * tall;
  /* is anything between these heights on this strip? */
  const on = (a, b) => b > y0 && a < y1;
  const towns = (only ? [only] : W.towns).filter((t) => on(t.box[1] - 1, t.box[3] + 1) && t.box[2] > area[0] && t.box[0] < area[2]);
  g.fillStyle = '#b4c777';
  g.fillRect(PAD[0], y0 - 1, GW, y1 - y0 + 2);
  for (const t of towns) {
    g.fillStyle = g.strokeStyle = TINT[t.i % TINT.length];
    g.lineWidth = 1;
    g.beginPath();
    trace(g, t.poly);
    g.fill();
    g.stroke();
  }
  const near = ppu ? towns.filter((t) => t.plan) : [];
  const far = towns.filter((t) => !near.includes(t));
  /* a quilt of fields, each a slightly different green or straw, with a hedge line between them */
  for (const t of far) {
    const an = rnd(t.i, 3) * 1.2 - 0.6,
      ca = Math.cos(an),
      sa = Math.sin(an);
    g.save();
    g.beginPath();
    trace(g, t.poly);
    g.clip();
    for (let i = -9; i < 9; i++)
      for (let j = -9; j < 9; j++) {
        const k = rnd(i + t.i * 20, j);
        if (k < 0.3) continue;
        const jx = (a, b) => {
          const u = (a + rnd(a + t.i, b) * 0.55) * 6.4,
            v = (b + rnd(b, a + t.i) * 0.55) * 5.2;
          return [t.c[0] + u * ca - v * sa, t.c[1] + u * sa + v * ca];
        };
        const field = [jx(i, j), jx(i + 1, j), jx(i + 1, j + 1), jx(i, j + 1)];
        const ys = field.map((q) => q[1]);
        if (!on(Math.min(...ys) - 0.2, Math.max(...ys) + 0.2)) continue;
        g.beginPath();
        trace(g, field);
        g.globalAlpha = 0.55;
        g.fillStyle = FIELDS[Math.floor(k * 997) % 6];
        g.fill();
        g.globalAlpha = 0.5;
        g.strokeStyle = '#6f9249';
        g.lineWidth = 0.16;
        g.stroke();
        if (k > 0.72) {
          g.save();
          g.clip();
          g.globalAlpha = 0.16;
          g.strokeStyle = '#5d7d35';
          g.lineWidth = 0.14;
          const o = field[0];
          g.beginPath();
          for (let n = -24; n < 24; n++) {
            g.moveTo(o[0] + n * 0.55 * ca - 14 * sa * -1, o[1] + n * 0.55 * sa - 14 * ca);
            g.lineTo(o[0] + n * 0.55 * ca - 14 * sa, o[1] + n * 0.55 * sa + 14 * ca);
          }
          g.stroke();
          g.restore();
        }
      }
    g.restore();
    await turn();
  }
  g.globalAlpha = 1;
  /* built-up ground under the houses */
  for (const t of far)
    for (const h of t.homes) {
      if (!on(h.y - 2, h.y + 2)) continue;
      const q = g.createRadialGradient(h.x, h.y, 0, h.x, h.y, 2);
      q.addColorStop(0, 'rgba(222,214,184,.75)');
      q.addColorStop(1, 'rgba(222,214,184,0)');
      g.fillStyle = q;
      g.fillRect(h.x - 2, h.y - 2, 4, 4);
    }
  await turn();
  g.imageSmoothingQuality = 'high';
  if (!only) await country(W, g, { area, width, height, top, tall: c.height, forest, on, turn, ppu });
  for (const t of near) await streets(g, W, t, { on, sides: [area[0], area[2]], ppu, px: scale, slim, turn });
  /* ponds */
  g.lineJoin = 'round';
  for (const v of WATER) {
    const b = box(v.o);
    if (!on(b[1] - 1, b[3] + 1)) continue;
    const k = Math.min(1, v.r / 1.3);
    g.beginPath();
    trace(g, v.o);
    g.strokeStyle = '#8a9a55';
    g.lineWidth = 0.3 + 0.6 * k;
    g.stroke();
    g.strokeStyle = '#dbe3bd';
    g.lineWidth = 0.14 + 0.3 * k;
    g.stroke();
    g.fillStyle = '#4f9ab4';
    g.fill();
    g.save();
    g.clip();
    const q = g.createLinearGradient(b[0], b[1], b[2], b[3]);
    q.addColorStop(0, 'rgba(24,84,116,.55)');
    q.addColorStop(0.6, 'rgba(130,200,218,.4)');
    q.addColorStop(1, 'rgba(220,243,246,.6)');
    g.fillStyle = q;
    g.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    for (const i of v.h) {
      g.beginPath();
      trace(g, i);
      g.strokeStyle = '#dbe3bd';
      g.lineWidth = 0.12;
      g.stroke();
      g.fillStyle = '#7fa648';
      g.fill();
    }
    g.restore();
  }
  await turn();
  /* shadows of every tree and building, falling away from the sun */
  const shade = (x, y, r, a) => {
    if (!on(y - r, y + r * 1.2)) return;
    g.save();
    g.translate(x + r * 0.42, y + r * 0.06);
    g.rotate(0.12);
    g.scale(1, 0.5);
    const q = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    q.addColorStop(0, `rgba(18,38,20,${a})`);
    q.addColorStop(0.55, `rgba(18,38,20,${a * 0.62})`);
    q.addColorStop(1, 'rgba(18,38,20,0)');
    g.fillStyle = q;
    g.fillRect(-r, -r, r * 2, r * 2);
    g.restore();
  };
  /* a giant next door throws none over a town that is seen as it is */
  g.save();
  g.beginPath();
  g.rect(-500, -500, 1000, 1000);
  for (const t of near) trace(g, t.poly);
  g.clip('evenodd');
  for (const t of far) {
    for (const q of t.wood) if (!q.bush) shade(q.x, q.y, q.h * 0.5, 0.5);
    await turn();
  }
  for (const m of W.marks) {
    if (near.includes(m.town)) continue;
    shade(m.stand[0], m.stand[1] - m.H * 0.05, m.H * 0.62, 0.62);
    shade(...m.stand, m.H * 0.4, 0.5);
  }
  g.restore();
  for (const m of W.marks) if (near.includes(m.town)) shade(m.p[0], m.p[1] - m.H * giant * 0.04, m.H * giant * 0.6, 0.6);
  /* a worn, lighter lip round each town */
  for (const t of towns) {
    g.save();
    g.beginPath();
    trace(g, t.poly);
    g.clip();
    for (const [wd, a] of [
      [2.6, 0.1],
      [1.5, 0.16],
      [0.7, 0.34],
    ]) {
      g.strokeStyle = `rgba(236,238,190,${a})`;
      g.lineWidth = wd;
      g.stroke();
    }
    g.restore();
  }
  await turn();
  /* grain: large drifts of light and dark, then fine speckle, which keeps the size it has at 22 pixels a unit */
  g.globalCompositeOperation = 'soft-light';
  g.globalAlpha = 0.75;
  g.drawImage(drifts, PAD[0], PAD[1], GW, GH);
  g.globalAlpha = 0.6;
  g.save();
  g.translate(PAD[0], PAD[1]);
  const fine = Math.max(22, scale * 0.7);
  g.scale(1 / fine, 1 / fine);
  g.fillStyle = g.createPattern(speckle, 'repeat');
  g.fillRect(0, 0, GW * fine, GH * fine);
  g.restore();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  await turn();
  /* tufts and wild flowers: as large as a house, so not where there are houses to compare them with */
  if (near.length) return;
  for (let i = 0; i < 9000; i++) {
    const y = PAD[1] + rnd(i, 2) * GH;
    if (!on(y - 0.3, y + 0.3)) continue;
    const x = PAD[0] + rnd(i, 1) * GW,
      k = rnd(i, 3);
    if (x < area[0] - 0.3 || x > area[2] + 0.3) continue;
    g.fillStyle =
      k < 0.5 ? 'rgba(70,105,42,.35)' : k < 0.9 ? 'rgba(226,232,160,.4)' : k < 0.95 ? 'rgba(255,252,235,.85)' : 'rgba(240,205,90,.8)';
    const s = k < 0.9 ? 0.1 + rnd(i, 4) * 0.13 : 0.07;
    g.beginPath();
    g.ellipse(x, y, s, s * (k < 0.9 ? 0.45 : 1), 0, 0, 7);
    g.fill();
  }
}
/* the cut edge of the land: turf, topsoil, clay with pebbles */
export function cliffPaint() {
  const c = cnv(1024, 256),
    g = c.getContext('2d');
  const q = g.createLinearGradient(0, 0, 0, 256);
  [
    [0, '#8fae58'],
    [0.07, '#6d8f42'],
    [0.1, '#5a4227'],
    [0.24, '#6f4f2f'],
    [0.27, '#94703f'],
    [0.55, '#a98250'],
    [0.8, '#8d6a41'],
    [1, '#5f4730'],
  ].forEach((s) => q.addColorStop(...s));
  g.fillStyle = q;
  g.fillRect(0, 0, 1024, 256);
  for (let k = 0; k < 5; k++) {
    const y = 70 + k * 40;
    g.strokeStyle = k % 2 ? 'rgba(255,232,185,.28)' : 'rgba(60,35,15,.28)';
    g.lineWidth = 5 + k * 2;
    g.beginPath();
    for (let x = 0; x <= 1024; x += 8)
      g.lineTo(x, y + Math.sin((x / 1024) * Math.PI * 2 * (2 + k)) * 6 + Math.sin((x / 1024) * Math.PI * 2 * (7 + k)) * 3);
    g.stroke();
  }
  for (let i = 0; i < 420; i++) {
    const x = rnd(i, 7) * 1024,
      y = 70 + rnd(i, 8) * 180,
      s = 2 + rnd(i, 9) * 7;
    g.fillStyle = 'rgba(50,30,14,.35)';
    g.beginPath();
    g.ellipse(x + 1, y + 2, s, s * 0.7, 0, 0, 7);
    g.fill();
    g.fillStyle = ['#c7a878', '#8a6a45', '#d6bd92', '#7a6a58'][i % 4];
    g.beginPath();
    g.ellipse(x, y, s * 0.9, s * 0.6, 0, 0, 7);
    g.fill();
  }
  for (let i = 0; i < 260; i++) {
    const x = rnd(i, 1) * 1024,
      l = 10 + rnd(i, 2) * 26;
    g.strokeStyle = ['#7fa04c', '#5f8238', '#94b45c'][i % 3];
    g.lineWidth = 2.4;
    g.beginPath();
    g.moveTo(x, 8);
    g.quadraticCurveTo(x + rnd(i, 3) * 8 - 4, 12 + l * 0.5, x + rnd(i, 5) * 12 - 6, 14 + l);
    g.stroke();
  }
  return c;
}
