/* London, painted, small and further off than the forest, where the Central line leaves the land for it. It is eight cut-out pictures on one
   sheet, drawn flat on any 2D canvas: `skyline(base, ready).paint(g, x, y, width, …)` puts it with the middle of its foot at (x, y), so that
   another page can use it too. Pointed at or tapped, it pulses: each picture grows a little
   from its foot, spreads from the middle and springs back. A page can leave it out, and have it stand somewhere else for a while. After the owner's composing guide (assets/towns/landmarks/london-landmarks-composition.md): back to front,
   St Paul's in the middle, the Shard behind, Tower Bridge and low bushes in front, each moving from its foot */
import { MARK, STANDS } from './opening.js';
import { clamp, smooth } from './util.js';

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
export const WIDTHS = { phone: [80, 72, 64], wide: [112, 96, 84, 76] };
/* beside the whole forest only this share of its height shows, from its top: it pokes up from the bottom edge, to say which way it is */
export const POKES = 0.5;
/* in the opening each comes up this long after the one behind it, and the first at this, in seconds of the opening */
const FIRST = 0.8;
const APART = 0.07;
/* the burst, in ms: each picture leaves this long after the one before it, is held out this long, and has settled this long after it is let
   go. A new one may begin this long after the last. It is the spring of the monuments (opening.js), this much quicker */
const EACH = 30;
const HELD = 150;
const SETTLES = 350;
const QUICK = 2;
const BURSTS = LAYERS.length * EACH + HELD + SETTLES;
const AGAIN = 750;
/* how much it grows, how far it goes from the middle (in widths, for each width from it) and how far it turns (in degrees, for each width
   from the middle), for each step of the spring, which goes to 1.3 at its furthest */
const GROWS = 0.07;
const SPREADS = 0.12;
const LEANS = 5.5;
/* where it is asked for it comes up from its foot, the back pictures first, and goes down into it again, those last: so long the one and the other take, in ms, and
   this share of that each picture is on its way */
const COMES = 700;
const GOES = 500;
const OWN = 0.6;
/* by night it is as dim as the land's own buildings. Only its colours are multiplied: it stays solid */
const NIGHT = 'rgb(188,192,208)';

/* `without`: it is left out, but for where it is asked to stand */
export function skyline(base, ready = () => {}, without = false) {
  let image = null;
  let asked = false;
  let night = null;
  let starts = [];
  /* a place of its own, where it is asked for: { base, width, dist } as names.js finds them beside the land, whether it is to be there, and how much of it
     was up at that time, 0 to 1 */
  let seat = null;
  let wanted = false;
  let was = 0;
  let since = 0;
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
  /* how far up it is in the place of its own: all of it, by one clock, so that it can turn round on its way */
  const level = (now) => clamp(was + (wanted ? (now - since) / COMES : (since - now) / GOES), 0, 1);
  /* It comes up at `at`: [x, z] of its foot on the ground as `base`, and how wide it is on the screen from so far off (`width`, `dist`). With another place it
     is there from then on, and with none it goes down. With no movement wanted it is there, or gone, at once */
  function stand(at, now = performance.now(), calm = false) {
    was = calm ? Number(!!at) : level(now);
    since = now;
    wanted = !!at;
    seat = at || seat;
  }
  /* Each picture pulses outwards, and back. With no movement wanted there is none of it, nor where it has been asked to stand */
  function burst({ now = performance.now(), calm = false } = {}) {
    if (calm || seat || without || (starts.length && now - starts[starts.length - 1] < AGAIN)) return false;
    /* what is left of the one before goes on under it, so nothing jumps */
    starts = [...starts.filter((at) => now - at < BURSTS), now];
    return true;
  }
  /* it is only there to be touched where it stands by itself */
  const over = (px, py) => !!box && !seat && px >= box[0] && px <= box[0] + box[2] && py >= box[1] && py <= box[1] + box[3];
  /* how far out picture `i` is by now: 0 at rest, past 1 and back. It goes past its place coming home by less than it went out, or they
     would land in a heap */
  const out = (i, now) => {
    const far = starts.reduce((sum, at) => {
      const t = now - at - i * EACH;
      return t > 0 && t < HELD + SETTLES ? sum + MARK.at((t / 1000) * QUICK) - MARK.at(((t - HELD) / 1000) * QUICK) : sum;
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
    stand,
    burst,
    over,
    /* it is moving: it wants another frame */
    lively: (now = performance.now()) =>
      (starts.length > 0 && now - starts[starts.length - 1] < BURSTS) || (!!seat && level(now) !== Number(wanted)),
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
    paint(g, x, y, width, { dark, alpha = 1, grown = null, now = performance.now(), shows = 1 }) {
      const up = seat ? level(now) : 1;
      if (seat && !wanted && !up) seat = null;
      box = !up || (without && !seat) ? null : [x - HALF * width, y - HIGH * width, 2 * HALF * width, shows * HIGH * width];
      if (!image) return load();
      if (!box) return;
      const sheet = sheetFor(dark);
      g.save();
      g.globalAlpha = alpha;
      g.imageSmoothingQuality = 'high';
      LAYERS.forEach(([name, cx, foot, high, lean = 0], i) => {
        const own = (i / (LAYERS.length - 1)) * (1 - OWN);
        let size = seat ? smooth(own, own + OWN, up) : grown === null ? 1 : STANDS.at(grown - FIRST - i * APART);
        if (size <= 0.01) return;
        const [left, w, h] = SHEET[name];
        const tall = high * width;
        const wide = (tall * w) / h;
        let px = x + (cx - 0.5) * width;
        let py = y - foot * width;
        let turn = lean;
        /* the bushes and the low bridge stir less than the buildings */
        const v = out(i, now) * (name.startsWith('bush') || name === 'tower-bridge' ? 0.4 : 1);
        px += v * (cx - 0.5) * SPREADS * width;
        turn += v * (cx - 0.5) * LEANS;
        /* the low ones would lie there flat as they go */
        const across = seat ? Math.sqrt(size) : Math.min(1, 0.4 + size * 0.6);
        const grows = 1 + GROWS * v;
        /* its foot is cut flat: it goes down by what turning and growing would lift one end of it, so what is in front always covers it */
        const lift = (by, deg) => by * Math.sin((deg * Math.PI) / 180);
        if (v) py += Math.abs(lift(across * grows, turn) - lift(across, lean)) * (wide / 2);
        g.save();
        g.translate(px, py);
        g.rotate((turn * Math.PI) / 180);
        g.scale(across * grows, size * grows);
        g.drawImage(sheet, left, 0, w, h, -wide / 2, -tall, wide, tall);
        g.restore();
      });
      g.restore();
    },
  };
}
