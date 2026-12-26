/* London, painted, small and further off than the forest, where the Central line leaves the land for it. It is eight cut-out pictures on one
   sheet, drawn flat on any 2D canvas: `skyline(base, ready).paint(g, x, y, width, …)` puts it with the middle of its foot at (x, y), so that
   another page can use it too. After the owner's composing guide (assets/towns/landmarks/london-landmarks-composition.md): back to front,
   St Paul's in the middle, the Shard behind, Tower Bridge and low bushes in front, each moving from its foot */
import { STANDS } from './opening.js';

/* where each picture is on the sheet: [left, width, height] */
const SHEET = {
  'bush-woodland': [0, 161, 176],
  shard: [165, 136, 361],
  'st-pauls': [305, 174, 273],
  gherkin: [483, 110, 242],
  'big-ben': [597, 80, 299],
  'bush-round': [681, 128, 119],
  'tower-bridge': [813, 267, 167],
  'bush-cluster': [1084, 149, 75],
};
/* back to front: which, where its middle and its foot are (up from the group's foot) and how tall it is, in widths of the group, and how it
   leans, in degrees */
const LAYERS = [
  ['bush-woodland', 0.2, 0.1, 0.4],
  ['bush-woodland', 0.83, 0.1, 0.38],
  ['shard', 0.7, 0.08, 0.82],
  ['st-pauls', 0.47, 0.07, 0.62],
  ['gherkin', 0.82, 0.07, 0.55],
  ['big-ben', 0.19, 0.07, 0.68, -4],
  ['bush-round', 0.09, 0.03, 0.27],
  ['bush-round', 0.92, 0.03, 0.26],
  ['tower-bridge', 0.5, 0.035, 0.38],
  ['bush-cluster', 0.17, 0, 0.17],
  ['bush-cluster', 0.83, 0, 0.17],
];
/* what it takes up round the middle of its foot, in widths: half of it across, and how high */
export const HALF = 0.55;
export const HIGH = 0.92;
/* how wide it is, in pixels of the page, on a phone and on a wider screen: the first that has room, and none where the last has none */
export const WIDTHS = { phone: [104, 90, 76, 64], wide: [160, 136, 112, 90, 76] };
/* in the opening each comes up this long after the one behind it, and the first at this, in seconds of the opening */
const FIRST = 0.8;
const APART = 0.07;
/* how far one rocks when it is pointed at, the front ones the most, in degrees, and for how long, in ms */
const BOB = 2;
const BOBS = 900;
/* the air between it and the reader: the colour of the far country, by day and by night, and how much of it there is */
const AIR = ['rgba(222,232,214,.24)', 'rgba(52,66,82,.56)'];

export function skyline(base, ready = () => {}) {
  let image = null;
  let asked = false;
  const tinted = [];
  let from = -BOBS;
  let box = null;
  function load() {
    if (asked || typeof Image === 'undefined') return;
    asked = true;
    const at = new Image();
    at.onload = () => {
      image = at;
      ready();
    };
    /* it is left out, and asked for again the next time */
    at.onerror = () => (asked = false);
    at.src = `${base}london.webp`;
  }
  /* the sheet with the air in front of it, made once for each of day and night */
  function hazed(dark) {
    const i = dark ? 1 : 0;
    if (!tinted[i]) {
      const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const x = c.getContext('2d');
      x.drawImage(image, 0, 0);
      x.globalCompositeOperation = 'source-atop';
      x.fillStyle = AIR[i];
      x.fillRect(0, 0, c.width, c.height);
      tinted[i] = c;
    }
    return tinted[i];
  }
  return {
    load,
    /* it is rocking: it wants another frame */
    lively: (now) => now - from < BOBS,
    /* the pointer is here: over it, it rocks, once until the pointer has left and come back */
    point(px, py, now, calm) {
      const over = !!box && !calm && px >= box[0] && px <= box[0] + box[2] && py >= box[1] && py <= box[1] + box[3];
      if (over && !this.over) from = now;
      this.over = over;
      return over;
    },
    /* nothing of it is on the screen */
    gone: () => (box = null),
    /* where it is, for tests */
    get box() {
      return image && box;
    },
    /* `grown`: how far along the opening is, in seconds, or null once it is over and with no movement wanted */
    paint(g, x, y, width, { dark, alpha = 1, grown = null, now = 0 }) {
      box = [x - HALF * width, y - HIGH * width, 2 * HALF * width, HIGH * width];
      if (!image) return load();
      const sheet = hazed(dark);
      const t = (now - from) / BOBS;
      g.save();
      g.globalAlpha = alpha;
      g.imageSmoothingQuality = 'high';
      LAYERS.forEach(([name, cx, foot, high, lean = 0], i) => {
        const size = grown === null ? 1 : STANDS.at(grown - FIRST - i * APART);
        if (size <= 0.01) return;
        const [left, w, h] = SHEET[name];
        const tall = high * width;
        const wide = (tall * w) / h;
        const rock = t < 1 && t > 0 ? BOB * (0.5 + i / (2 * LAYERS.length - 2)) * Math.sin(t * Math.PI * 3 - i * 0.3) * (1 - t) : 0;
        g.save();
        g.translate(x + (cx - 0.5) * width, y - foot * width);
        g.rotate(((lean + rock) * Math.PI) / 180);
        g.scale(Math.min(1, 0.4 + size * 0.6), size);
        g.drawImage(sheet, left, 0, w, h, -wide / 2, -tall, wide, tall);
        g.restore();
      });
      g.restore();
    },
  };
}
