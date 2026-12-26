/* London, painted, small and further off than the forest, where the Central line leaves the land for it. It is eight cut-out pictures on one
   sheet, drawn flat on any 2D canvas: `skyline(base, ready).paint(g, x, y, width, …)` puts it with the middle of its foot at (x, y), so that
   another page can use it too. Pointed at or tapped, it bursts: each picture springs up and out
   and back. It can also come out of a point of the map and go back into it, and be left out altogether. After the owner's composing guide (assets/towns/landmarks/london-landmarks-composition.md): back to front,
   St Paul's in the middle, the Shard behind, Tower Bridge and low bushes in front, each moving from its foot */
import { MARK, STANDS } from './opening.js';
import { clamp } from './util.js';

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
/* the burst, in ms: each picture leaves this long after the one before it, is held out this long, and has settled this long after it is let
   go. A new one may begin this long after the last. They are the springs of the monuments (opening.js) */
const EACH = 30;
const HELD = 320;
const SETTLES = 1100;
const BURSTS = LAYERS.length * EACH + HELD + SETTLES;
const AGAIN = 750;
/* out of a point, or back into it: how long one is on its way */
const FLIES = LAYERS.length * EACH + SETTLES;
/* how long it takes to sink away, or to come back */
const SINKS = 350;
/* by night it is as dim as the land's own buildings. Only its colours are multiplied: it stays solid */
const NIGHT = 'rgb(188,192,208)';

export function skyline(base, ready = () => {}, screenOf = null) {
  let image = null;
  let asked = false;
  let night = null;
  let starts = [];
  /* out of a point of the map or back into it: { at, from, back } */
  let flight = null;
  /* a place of its own, where it is asked for: { base, width, dist } as names.js finds them beside the land */
  let seat = null;
  /* whether it is wanted, and since when */
  let wanted = true;
  let since = -SINKS;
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
  /* the sheet as it is by day; by night a dimmer one, made once */
  function sheetFor(dark) {
    if (!dark) return image;
    if (!night) {
      night = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const x = night.getContext('2d');
      x.drawImage(image, 0, 0);
      x.globalCompositeOperation = 'multiply';
      x.fillStyle = NIGHT;
      x.fillRect(0, 0, night.width, night.height);
      /* and nothing where there was nothing */
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(image, 0, 0);
    }
    return night;
  }
  /* how much of it is there, 0 to 1 */
  const level = (now) => {
    const t = clamp((now - since) / SINKS, 0, 1);
    return wanted ? t : 1 - t;
  };
  const show = (on, now = performance.now(), calm = false) => {
    const was = level(now);
    wanted = !!on;
    /* what is on its way goes on while it sinks */
    if (wanted) flight = seat = null;
    since = calm ? -SINKS : now - SINKS * (wanted ? was : 1 - was);
  };
  /* Each picture springs up and out, and back. With `from`, [lon, lat], they come out of that point of the map to their places, or with
     `back` go from their places into it, and stay away. `from` may be a function that gives the point as it is by now, for one that moves. `at` is a
     place of its own for all of it: { base: [x, z], width, dist }, its foot on the ground and how wide it is on the screen from so far off. With no
     movement wanted there is no burst: they are there, or gone */
  function burst({ from = null, back = false, at = null, now = performance.now(), calm = false } = {}) {
    if (from) {
      show(true, now, true);
      starts = [];
      seat = at;
      flight = { at: calm ? now - FLIES : now, from, back };
      return true;
    }
    if (calm || !wanted || (flight && (flight.back || now - flight.at < FLIES)) || (starts.length && now - starts[starts.length - 1] < AGAIN)) return false;
    /* what is left of the one before goes on under it, so nothing jumps */
    starts = [...starts.filter((at) => now - at < BURSTS), now];
    return true;
  }
  const over = (px, py) => !!box && px >= box[0] && px <= box[0] + box[2] && py >= box[1] && py <= box[1] + box[3];
  /* how far out picture `i` is by now: 0 at rest, past 1 and back. It goes past its place coming home by less than it went out, or they
     would land in a heap */
  const out = (i, now) => {
    const far = starts.reduce((sum, at) => {
      const t = now - at - i * EACH;
      return t > 0 && t < HELD + SETTLES ? sum + MARK.at(t / 1000) - MARK.at((t - HELD) / 1000) : sum;
    }, 0);
    return far < 0 ? far * 0.45 : far;
  };
  return {
    load,
    /* its picture is there */
    get here() {
      return !!image;
    },
    get seat() {
      return seat;
    },
    /* the screen has changed under it: from now on its own place is this one */
    move: (at) => (seat = at),
    show,
    burst,
    over,
    /* it is moving: it wants another frame */
    lively: (now = performance.now()) =>
      (starts.length > 0 && now - starts[starts.length - 1] < BURSTS) || (!!flight && now - flight.at < FLIES) || now - since < SINKS,
    /* the pointer is here: coming over it, it bursts */
    point(px, py, now, calm) {
      const on = over(px, py);
      if (on && !this.on) burst({ now, calm });
      this.on = on;
      return on;
    },
    /* nothing of it is on the screen */
    gone: () => (box = null),
    /* where it is, for tests */
    get box() {
      return image && box;
    },
    /* `grown`: how far along the opening is, in seconds, or null once it is over and with no movement wanted */
    paint(g, x, y, width, { dark, alpha = 1, grown = null, now = performance.now() }) {
      const here = level(now);
      /* all of it has gone into its point */
      const gone = flight?.back && now - flight.at >= FLIES;
      box = here < 1 || gone ? null : [x - HALF * width, y - HIGH * width, 2 * HALF * width, HIGH * width];
      if (!image) return load();
      if (!here || gone) return;
      const sheet = sheetFor(dark);
      const from = flight && now - flight.at < FLIES ? screenOf?.(typeof flight.from === 'function' ? flight.from() : flight.from) : null;
      g.save();
      g.globalAlpha = alpha * here;
      g.imageSmoothingQuality = 'high';
      LAYERS.forEach(([name, cx, foot, high, lean = 0], i) => {
        let size = grown === null ? 1 : STANDS.at(grown - FIRST - i * APART);
        if (size <= 0.01) return;
        const [left, w, h] = SHEET[name];
        const tall = high * width;
        const wide = (tall * w) / h;
        let px = x + (cx - 0.5) * width;
        /* sinking, it goes down as it fades */
        let py = y - foot * width + (1 - here) * 0.3 * width;
        let turn = lean;
        if (from) {
          /* going back is coming out, run the other way, the front ones first */
          const t = now - flight.at;
          const u = flight.back ? FLIES - t - i * EACH : t - i * EACH;
          const p = u < SETTLES ? MARK.at(u / 1000) : 1;
          if (p <= 0.02) return;
          const q = Math.min(1, p);
          px = from[0] + (px - from[0]) * p;
          py = from[1] + (py - from[1]) * p - Math.sin(q * Math.PI) * (0.2 + high) * 0.6 * width;
          size *= 0.15 + 0.85 * p;
          turn += (1 - q) * (cx - 0.5) * 40;
        }
        /* the bushes and the low bridge only stir, the buildings leap */
        const v = out(i, now) * (name.startsWith('bush') || name === 'tower-bridge' ? 0.4 : 1);
        px += v * (cx - 0.5) * width;
        py -= v * high * 0.55 * width;
        turn += v * (cx - 0.5) * 24;
        size *= 1 + 0.28 * v;
        g.save();
        g.translate(px, py);
        g.rotate((turn * Math.PI) / 180);
        g.scale(Math.min(1, 0.4 + size * 0.6) * (1 + 0.28 * Math.max(0, v)), size);
        g.drawImage(sheet, left, 0, w, h, -wide / 2, -tall, wide, tall);
        g.restore();
      });
      g.restore();
    },
  };
}
