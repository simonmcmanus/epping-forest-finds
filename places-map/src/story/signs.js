/* Signs over the land: a small card with an icon and how many places are there. */
import * as T from 'three';

const pictures = new Map();
const picture = (src) => {
  if (!pictures.has(src)) {
    const img = new Image();
    img.src = src;
    pictures.set(src, img.decode().then(() => img, () => null));
  }
  return pictures.get(src);
};
/* places, [x, y, how many, icon], near each other stand as one, the busiest first */
export function gather(points, R, most) {
  const out = [];
  for (const [x, y, n, icon] of [...points].sort((a, b) => b[2] - a[2])) {
    let c = out.find((o) => Math.hypot(o.x - x, o.y - y) < R);
    if (!c) out.push((c = { x, y, n: 0, by: {} }));
    c.x += ((x - c.x) * n) / (c.n + n);
    c.y += ((y - c.y) * n) / (c.n + n);
    c.n += n;
    c.by[icon] = (c.by[icon] || 0) + n;
  }
  /* they drift as they grow, so any that now touch are put together */
  for (let i = 0; i < out.length; i++)
    for (let j = out.length - 1; j > i; j--) {
      const [a, b] = [out[i], out[j]];
      if (Math.hypot(a.x - b.x, a.y - b.y) > R * 0.85) continue;
      a.x += ((b.x - a.x) * b.n) / (a.n + b.n);
      a.y += ((b.y - a.y) * b.n) / (a.n + b.n);
      a.n += b.n;
      for (const k in b.by) a.by[k] = (a.by[k] || 0) + b.by[k];
      out.splice(j, 1);
    }
  return out
    .sort((a, b) => b.n - a.n)
    .slice(0, most)
    .map((c) => ({ ...c, icon: Object.keys(c.by).sort((a, b) => c.by[b] - c.by[a])[0] }));
}

const short = (n) => (n > 9999 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-GB'));
const FONT = '700 40px "Roboto Slab", serif';
/* the card and its writing, by day and by night */
export const LOOK = [['#fffdf7', '#1b3a2a'], ['#22312b', '#f1f4e8']];
function card(img, text, night) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = FONT;
  const w = Math.ceil(g.measureText(text).width) + (img ? 92 : 44);
  Object.assign(c, { width: w + 16, height: 108 });
  g.shadowColor = 'rgba(20,30,15,.45)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 3;
  g.fillStyle = LOOK[night][0];
  g.beginPath();
  g.roundRect(8, 6, w, 68, 22);
  g.moveTo(8 + w / 2 - 14, 72);
  g.lineTo(8 + w / 2, 94);
  g.lineTo(8 + w / 2 + 14, 72);
  g.fill();
  g.shadowColor = 'transparent';
  if (img) g.drawImage(img, 18, 12, 56, 56);
  g.fillStyle = LOOK[night][1];
  g.font = FONT;
  g.textBaseline = 'middle';
  g.fillText(text, 8 + (img ? 72 : 22), 42);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return { t, w: c.width, h: c.height };
}
/* cards that keep their size on the screen; `tall` is how high each stands, `parent` what it stands on */
export async function signs(list, parent, tall, night) {
  await document.fonts?.load(FONT).catch(() => {});
  const images = await Promise.all(list.map((s) => (s.icon ? picture(s.icon) : null)));
  const made = list.map((s, i) => {
    const { t, w, h } = card(images[i], short(s.n), night);
    const o = new T.Sprite(new T.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false }));
    o.center.set(0.5, 0.12);
    o.renderOrder = 30 + (list.length - i);
    o.position.set(s.x, tall, s.y);
    o.visible = false;
    parent(s).add(o);
    return { o, w, h, late: i * 0.028 };
  });
  return {
    /* `px`: what one of the card's own pixels takes. True while they are still coming */
    step(age, on, px) {
      for (const { o, w, h, late } of made) {
        const q = Math.min(1, Math.max(0, (age - late) / 0.42)) - 1;
        const k = on * (1 + 2.7 * q * q * q + 1.7 * q * q) * px;
        o.visible = k > 0;
        o.scale.set(w * k, h * k, 1);
      }
      return age < made.length * 0.028 + 0.5;
    },
    objects: () => made.map(({ o }) => o),
    drop() {
      for (const { o } of made) {
        o.removeFromParent();
        o.material.map.dispose();
        o.material.dispose();
      }
    },
  };
}
