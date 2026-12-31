/* Signs over the land: a small card with an icon and how many places are there. */
import * as T from 'three';
import { over } from './walk-lines.js';

const pictures = new Map();
/* The picture, or null if it does not come. That is not kept, so the next one who wants it asks for it again: ask as something comes up, and never in every frame */
export const picture = (src) => {
  if (!pictures.has(src)) {
    const img = new Image();
    img.src = src;
    const failed = () => {
      pictures.delete(src);
      return null;
    };
    pictures.set(src, img.decode().then(() => img, failed));
  }
  return pictures.get(src);
};
const gone = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/* one takes in another, and stands in the middle of all that it counts */
function join(a, b) {
  a.x += ((b.x - a.x) * b.n) / (a.n + b.n);
  a.y += ((b.y - a.y) * b.n) / (a.n + b.n);
  a.n += b.n;
  for (const k in b.by) a.by[k] = (a.by[k] || 0) + b.by[k];
}
const toNearest = (all, s) => join(all.reduce((a, b) => (gone(b, s) < gone(a, s) ? b : a)), s);
const busiest = (a, b) => b.n - a.n;
/* places, [x, y, how many, icon], near each other stand as one, the busiest first. What would be more than `most` signs is counted on those nearest to it */
export function gather(points, R, most) {
  const out = [];
  for (const [x, y, n, icon] of [...points].sort((a, b) => b[2] - a[2])) {
    const one = { x, y, n, by: { [icon]: n } };
    const c = out.find((o) => gone(o, one) < R);
    if (c) join(c, one);
    else out.push(one);
  }
  /* they drift as they grow, so any that now touch are put together */
  for (let i = 0; i < out.length; i++)
    for (let j = out.length - 1; j > i; j--) if (gone(out[i], out[j]) <= R * 0.85) join(out[i], ...out.splice(j, 1));
  out.sort(busiest);
  while (out.length > most) toNearest(out, out.pop());
  return out;
}

/* one that writes them all: each of its own would take longer than all the rest of laying the signs out */
const digits = new Intl.NumberFormat('en-GB');
const short = (n) => (n > 9999 ? `${Math.round(n / 1000)}k` : digits.format(n));
/* How tall a sign's picture is, in its own pixels, and on the screen: [phone, wider]. Its card is in that from here to there over the end of its pointer, which is so wide to each side, and is
   as wide as its icon and its writing, no character of which is wider than this */
const TALL = 108;
export const SIGNS = [40, 46];
const CARD = [89, 21];
const POINTER = 14;
const [ICON, LETTER] = [92, 25];
/* and where the end of its pointer is in the height of its picture */
const FOOT = 0.12;
/* A card of its own words is lifted by this many pixels to be clear of the one below it, `under` pixels further down */
export const lifts = (under, s) => (under < 0 ? 0 : Math.max(0, (CARD[0] - 9) * s - under));
/* what is left between two of them on the screen */
const GAP = 2;
/* the card of a sign for so many, and its pointer, on the screen: `s` pixels to one of its own, and the end of its pointer at (x, y) */
const shape = (n, s, x, y) => {
  const half = ((ICON + LETTER * short(n).length) / 2) * s;
  return [[x - half, y - CARD[0] * s, x + half, y - CARD[1] * s], [x - POINTER * s, y - CARD[1] * s, x + POINTER * s, y]];
};
/* one of the two lies over what the other says */
const covers = ([a, p], [b, q], gap) => over(a, b, gap) || over(a, q, gap) || over(p, b, gap);
/* do they all lie clear of one another in this view? `on`: where a place is on the screen */
export const clear = (list, on, tall) => {
  const all = list.map((o) => shape(o.n, tall / TALL, ...on(o.x, o.y)));
  return all.every((a, i) => all.slice(0, i).every((b) => !covers(a, b, 0)));
};
/* The same signs, of one or more kinds as `gather` has them, where none lies over what another says once they are read. The busiest of the first kind choose first. One that would lie over
   another steps aside, no further than it is tall, and one with no room so near is counted on the nearest of its kind. `under`: the place on the land that a point of the screen shows, or
   null, and `room`: the clear part of the screen */
export function spaced(kinds, { on, under, room }, tall) {
  const s = tall / TALL;
  const at = (o, x, y) => ({ ...o, x, y, shape: shape(o.n, s, x, y) });
  /* over the land's top there is only the edge of the screen */
  const inside = ([[l, t, r], [, , , b]]) => t >= GAP && l >= room[0] && r <= room[2] && b <= room[3];
  function aside(o, put) {
    const own = at(o, ...on(o.x, o.y));
    const [[l, t, r, b]] = own.shape;
    const near = put.filter(({ shape: [q] }) => over(q, [l, t, r, b], tall * 1.3));
    /* the places right beside each of those, over it and under it, and right under the edge of the screen */
    const [xs, ys] = [[own.x], [own.y, GAP + own.y - t]];
    for (const { x, y, shape: [q] } of near)
      for (const k of [-1, 1]) {
        xs.push(x + k * ((q[2] - q[0] + r - l) / 2 + GAP + 0.01));
        for (const d of [b - t, own.y - t]) ys.push(y + k * (d + GAP + 0.01));
      }
    const free = (v) => near.every((o) => !covers(v.shape, o.shape, GAP));
    if (t >= GAP && free(own)) return { ...own, land: [o.x, o.y] };
    const spots = xs.flatMap((x) => ys.map((y) => [Math.hypot(x - own.x, y - own.y), x, y])).filter(([far]) => far <= tall);
    for (const [, x, y] of spots.sort((a, b) => a[0] - b[0])) {
      const v = at(o, x, y);
      const land = inside(v.shape) && free(v) && under(x, y);
      if (land) return { ...v, land };
    }
    return null;
  }
  for (;;) {
    const put = [];
    const out = [];
    for (const kind of kinds)
      for (const o of kind.sort(busiest)) {
        const v = aside(o, put);
        if (v) put.push(v);
        else out.push([kind, o]);
      }
    /* the last of its kind has nothing to be counted on, and is left out */
    let fewer = false;
    for (const [kind, o] of out)
      if (kind.length > 1) {
        toNearest(kind, ...kind.splice(kind.indexOf(o), 1));
        fewer = true;
      }
    if (!fewer) return put.map(({ land: [x, y], n, by }) => ({ x, y, n, icon: Object.keys(by).sort((a, b) => by[b] - by[a])[0] }));
  }
}

/* Those of these places, first come first served, whose signs with an icon alone lie clear of one another in this view (`on`, as above) */
export function apart(places, on, tall) {
  const s = tall / TALL;
  const half = (ICON - 16) / 2;
  const put = [];
  return places.filter((at) => {
    const [x, y] = on(...at);
    const box = [x - half * s, y - CARD[0] * s, x + half * s, y - CARD[1] * s];
    return put.every((other) => !over(box, other, GAP)) && put.push(box);
  });
}

const FONT = '700 40px "Roboto Slab", serif';
/* the card and its writing, by day and by night */
export const LOOK = [['#fffdf7', '#1b3a2a'], ['#22312b', '#f1f4e8']];
/* `loose`: without its pointer, which is then a card of its own (`tip`), so that it may lie to either side of that */
function card(img, text, night, loose = false, cell = null) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = FONT;
  const w = Math.ceil(g.measureText(text).width) + (img ? ICON - (text ? 0 : 16) : 44);
  Object.assign(c, { width: w + 16, height: TALL });
  g.shadowColor = 'rgba(20,30,15,.45)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 3;
  g.fillStyle = LOOK[night][0];
  g.beginPath();
  g.roundRect(8, 6, w, 68, 22);
  if (!loose) point(g, 8 + w / 2);
  g.fill();
  g.shadowColor = 'transparent';
  if (img && cell === null) g.drawImage(img, 18, 12, 56, 56);
  /* one of a row of square pictures */
  else if (img) g.drawImage(img, cell * img.height, 0, img.height, img.height, 16, 10, 60, 60);
  g.fillStyle = LOOK[night][1];
  g.font = FONT;
  g.textBaseline = 'middle';
  g.fillText(text, 8 + (img ? 72 : 22), 42);
  return painted(c);
}
function point(g, x) {
  g.moveTo(x - POINTER, 72);
  g.lineTo(x, 94);
  g.lineTo(x + POINTER, 72);
}
function tip(night) {
  const c = Object.assign(document.createElement('canvas'), { width: 2 * POINTER, height: TALL });
  const g = c.getContext('2d');
  g.fillStyle = LOOK[night][0];
  g.beginPath();
  point(g, POINTER);
  g.fill();
  return painted(c);
}
function painted(c) {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return { t, w: c.width, h: c.height };
}
/* A loose card lies to the right of what it points at, but no further than `room` pixels from there, which it moves aside for: where in its width its pointer is. `s` as in `shape` */
const CORNER = 8 + 22 + POINTER;
export const leans = (w, s, room) => Math.min(1 - CORNER / w, Math.max(CORNER / w, 1 - room / (w * s)));
/* The same for one with room to both sides, [left, right], which lies as near to `like` as there is room for: 0 is all of it to the right, 0.5 the middle */
const between = (w, s, [left, right], like) => Math.min(1 - CORNER / w, left / (w * s), Math.max(CORNER / w, 1 - right / (w * s), like));
/* Cards that keep their size on the screen, for `n` places each or with a `text` of their own; `tall` is how high each stands, `parent` what it stands on. They come up one after another, and each is painted
   as it does, or all of them would be in one frame. Each takes `pop` seconds to come up */
export async function signs(list, parent, tall, night, pop = 0.42) {
  await document.fonts?.load(FONT).catch(() => {});
  const images = await Promise.all(list.map((s) => (s.icon ? picture(s.icon) : null)));
  const made = list.map((s, i) => ({ s, i, late: i * 0.028, o: null }));
  function paint(it) {
    const { s, i } = it;
    const { o, w, h } = put(s, i, card(images[i], s.text ?? short(s.n), night, 'text' in s, s.cell));
    if ('text' in s) it.tip = put(s, i - 0.5, tip(night));
    return Object.assign(it, { o, w, h });
  }
  function put(s, i, { t, w, h }) {
    const o = new T.Sprite(new T.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false }));
    o.center.set(0.5, FOOT);
    o.renderOrder = 30 + (list.length - i);
    o.position.set(s.x, tall, s.y);
    parent(s).add(o);
    return { o, w, h };
  }
  const objects = () => made.flatMap(({ o, tip: t }) => (t ? [o, t.o] : o || []));
  return {
    /* `px`: what one of the card's own pixels takes. True while they are still coming */
    step(age, on, px) {
      for (const it of made) {
        const q = Math.min(1, Math.max(0, (age - it.late) / pop)) - 1;
        const k = on * (1 + 2.7 * q * q * q + 1.7 * q * q) * px;
        if (!it.o && !(k > 0)) continue;
        const { o, w, h } = it.o ? it : paint(it);
        o.visible = k > 0;
        o.scale.set(w * k, h * k, 1);
        if (!it.tip) continue;
        it.tip.o.visible = o.visible;
        it.tip.o.scale.set(it.tip.w * k, h * k, 1);
      }
      return age < made.length * 0.028 + pop + 0.08;
    },
    /* stands a card of its own words so high over its place, with `room` pixels to the right of that, or to both sides (`between`), and lifts it by `lift` more. `s`: how large one of its own pixels is on the screen. Gives its box there, from
       the end of its pointer, or null while it is not there */
    over(high, s, room, lift, like = 0.5) {
      let box = null;
      for (const { o, w, tip: t } of made) {
        if (!t) continue;
        o.position.y = t.o.position.y = high;
        o.center.set(Array.isArray(room) ? between(w, s, room, like) : leans(w, s, room), FOOT - lift / (TALL * s));
        t.o.center.y = o.center.y;
        if (o.visible) box = [(8 - o.center.x * w) * s, -CARD[0] * s, ((1 - o.center.x) * w - 8) * s, -CARD[1] * s];
      }
      return box;
    },
    objects,
    drop() {
      for (const o of objects()) {
        o.removeFromParent();
        o.material.map.dispose();
        o.material.dispose();
      }
    },
  };
}
