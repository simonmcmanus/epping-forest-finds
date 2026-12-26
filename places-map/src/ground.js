/* Painting the ground: one large picture laid over all the towns, and the cut edge of the land. */
import WATER from '../data/water.json';
import { PAD, GW, GH } from './constants.js';
import { rnd, box, chaikin, cnv, trace, soft, noise } from './util.js';
import { town as streets } from './streets.js';
/* what every painting of it uses, made once */
export const brushes = async (W, turn) => ({
  forest: await woodland(W, turn),
  drifts: await noise(256, 42, 5, 20, 235, turn),
  speckle: await noise(256, 8, 9, 40, 215, turn),
});
/* The ground is painted and handed to the graphics card a strip at a time, so no one step is long. `area` is the part of
   it to paint, west, north, east and south, and `scale` pixels to a map unit; `put(canvas, top)` takes each strip, and
   turn() lets the page have the main thread back. `ppu` is how many
   pixels of the page a map unit has in the view that it is for: streets.js paints each town by it, from its own file where that
   has come. `apart`: how far apart its houses and trees are, where that does not follow from `ppu`. `only`: the one town that it is for, and nothing of what is round it is painted.
   `rim`: roads and water go over into the turf where the land ends, for a town that is raised by itself */
export async function ground(W, { area, scale, brush, turn, ppu, slim = 1, only, deepest = 260, apart, rim }, put) {
  const width = Math.round((area[2] - area[0]) * scale);
  const height = Math.round((area[3] - area[1]) * scale);
  const deep = Math.ceil(Math.min(height, deepest));
  for (let top = 0; top < height; top += deep) {
    const c = cnv(width, Math.min(deep, height - top));
    await strip(W, { c, top, area, height, brush, turn, scale, ppu, slim, only, apart, rim });
    await turn(true);
    put(c, top, width, height);
    /* hand its memory back now, not whenever the browser next tidies up */
    c.width = c.height = 0;
    await turn();
  }
}
/* From this many pixels to a map unit on, the ground has blades of grass on it, and in the woods fallen leaves: two tiles that repeat, painted
   when they are first wanted, whose blades and leaves stay the size they have at `AT` */
const CLOSE = 250;
const AT = 1300;
const TILE = 512;
const BLADES = ['rgba(150,188,96,.5)', 'rgba(116,158,74,.55)', 'rgba(48,82,40,.5)', 'rgba(38,66,36,.45)', 'rgba(172,200,112,.35)'];
const LEAVES = ['rgba(150,112,58,.8)', 'rgba(122,88,48,.8)', 'rgba(176,140,74,.7)', 'rgba(92,70,42,.75)', 'rgba(160,96,52,.65)'];
async function strewn(turn) {
  const tile = async (many, one) => {
    const c = cnv(TILE, TILE);
    const g = c.getContext('2d');
    g.lineCap = 'round';
    for (let i = 0; i < many; i++) {
      const [x, y] = [rnd(i, 1.7) * TILE, rnd(i, 5.3) * TILE];
      /* what goes over an edge comes in again at the one across */
      for (const a of x < 16 ? [0, TILE] : x > TILE - 16 ? [0, -TILE] : [0]) for (const b of y < 16 ? [0, TILE] : y > TILE - 16 ? [0, -TILE] : [0]) one(g, i, x + a, y + b);
      if (i % 400 === 399) await turn();
    }
    return c;
  };
  const grass = await tile(5200, (g, i, x, y) => {
    const [l, a] = [4 + rnd(i, 2) * 7, (rnd(i, 3) - 0.5) * 1.7];
    g.strokeStyle = BLADES[i % BLADES.length];
    g.lineWidth = 0.9 + rnd(i, 4) * 0.9;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.sin(a) * l * 0.3, y - l * 0.6, x + Math.sin(a) * l, y - Math.cos(a) * l);
    g.stroke();
  });
  const leaves = await tile(1500, (g, i, x, y) => {
    g.fillStyle = LEAVES[i % LEAVES.length];
    g.beginPath();
    g.ellipse(x, y, 1.6 + rnd(i, 2) * 2.2, 0.9 + rnd(i, 3) * 1.1, rnd(i, 4) * 3.2, 0, 7);
    g.fill();
  });
  return [grass, leaves];
}
/* lays a tile over what is to be painted, `area`: once, and once more larger and out of step, so that it is not seen to repeat */
function tiled(g, tile, [a, b, c, d]) {
  for (const [k, by] of [[1, 0], [1.37, 0.61]]) {
    g.save();
    g.translate(PAD[0] + by, PAD[1] + by * 0.7);
    g.scale(k / AT, k / AT);
    g.fillStyle = g.createPattern(tile, 'repeat');
    g.fillRect(((a - PAD[0] - by) * AT) / k, ((b - PAD[1] - by * 0.7) * AT) / k, ((c - a) * AT) / k, ((d - b) * AT) / k);
    g.restore();
  }
}
/* A shore: what is left of the water's edge by the page's own pixels from near, and all that it has in map units from far off. The least that it
   has, in map units, and in pixels */
const SHORE = [[0.03, 14], [0.012, 6]];
const shore = (wide, i, ppu) => Math.min(wide, Math.max(SHORE[i][0], SHORE[i][1] / ppu));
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

/* the forest floor, which shows between the towns */
async function country(W, g, { forest, turn }) {
  g.globalAlpha = 0.8;
  g.drawImage(forest[0], PAD[0], PAD[1], GW, GH);
  g.globalAlpha = 0.55;
  g.drawImage(forest[1], PAD[0], PAD[1], GW, GH);
  g.globalAlpha = 1;
  await turn();
}
/* the turf along the edge of the land that is raised by itself: how wide each stroke of it is, and how thick the paint */
const TURF = [[1, 0.12], [0.8, 0.16], [0.62, 0.22], [0.46, 0.3], [0.32, 0.42], [0.18, 0.6]];
async function strip(W, { c, top, area, height, brush, turn, scale, ppu, slim, only, apart, rim }) {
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
  g.imageSmoothingQuality = 'high';
  if (!only) await country(W, g, { forest, on, turn });
  const close = scale > CLOSE;
  if (close) brush.strewn ||= await strewn(turn);
  /* grass over all of the open land, and leaves among it in the woods, under every path and street */
  const strew = close && (async (woods) => {
    const here = [area[0], y0, area[2], y1];
    tiled(g, brush.strewn[0], here);
    g.save();
    g.beginPath();
    for (const r of woods) trace(g, r);
    g.clip();
    tiled(g, brush.strewn[1], here);
    g.restore();
    await turn();
  });
  for (const t of towns) await streets(g, W, t, t.plan || t.sketch, { on, sides: [area[0], area[2]], ppu, px: scale, slim, turn, apart, strew });
  /* ponds */
  g.lineJoin = 'round';
  for (const v of WATER) {
    const b = box(v.o);
    if (!on(b[1] - 1, b[3] + 1)) continue;
    const k = Math.min(1, v.r / 1.3);
    /* from close to the few corners that the map's data has are no pond's */
    const round = (o) => (close ? chaikin(o.slice(0, -1), true, 3) : o);
    g.beginPath();
    trace(g, round(v.o));
    g.strokeStyle = '#8a9a55';
    g.lineWidth = shore(0.3 + 0.6 * k, 0, ppu);
    g.stroke();
    g.strokeStyle = '#dbe3bd';
    g.lineWidth = shore(0.14 + 0.3 * k, 1, ppu);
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
    /* it is deeper away from its shore */
    if (close)
      for (const wide of [0.05, 0.028, 0.012]) {
        g.strokeStyle = 'rgba(190,226,214,.2)';
        g.lineWidth = wide;
        g.stroke();
      }
    for (const i of v.h) {
      g.beginPath();
      trace(g, round(i));
      g.strokeStyle = '#dbe3bd';
      g.lineWidth = shore(0.12, 1, ppu);
      g.stroke();
      g.fillStyle = '#7fa648';
      g.fill();
    }
    g.restore();
  }
  await turn();
  /* a worn, lighter lip along the edge of the land, and all round a town that is by itself. Two towns side by side have none between them */
  for (const t of towns) {
    g.save();
    g.beginPath();
    trace(g, t.poly);
    g.clip();
    if (!only && !rim) {
      g.beginPath();
      t.beside.forEach((i, k) => i < 0 && (g.moveTo(...t.poly[k]), g.lineTo(...t.poly[(k + 1) % t.poly.length])));
    }
    if (rim)
      for (const [wd, a] of TURF) {
        g.globalAlpha = a;
        g.strokeStyle = TINT[t.i % TINT.length];
        g.lineWidth = wd;
        g.stroke();
      }
    g.globalAlpha = 1;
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
  /* not on the painting of all of it (`apart`): there it would only make the file larger */
  g.globalAlpha = apart ? 0 : 0.6;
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
