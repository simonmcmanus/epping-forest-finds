/* The 3D Places map. The app calls PlacesMap3d.create(host), then prepare() for the screen it wants, and gets a map that
   opens on the whole forest, goes in on the town that is chosen until it stands by itself, falls from there into the
   app's own map, and can stand over that as clear glass. The app side is js/places-map.js; spec/spec-data-rendering.md says how the two fit together. */
import * as T from 'three';
import LAYOUT from 'places-map:layout';
import { MARKS } from './monuments.js';
import { start } from './map.js';
import { font } from './names.js';
import { pacer, GONE } from './pace.js';
import { pictures } from './pictures.js';
import { keeper } from './quality.js';
import { PAINTED } from './stature.js';

/* the pictures, all in data/places-map/ */
export const PICTURES = ['close/fronts.webp', 'bushes.webp', 'london.webp', ...PAINTED.map((p) => `ground/${p.name}.webp`), ...['trees', 'cows', ...MARKS.map((m) => m.id)].flatMap((id) => [`${id}.webp`, `close/${id}.webp`])];

/* the towns that have land, without starting anything */
export const landed = () => LAYOUT.towns.map((t) => t.slug);

/* how finely to draw, from best to plainest: the most pixels to a CSS pixel, and at the end no shadows drawn while
   something moves. A phone that cannot keep up steps down one, between moves, and stays there while the page is open */
/* How long it is off the screen before its canvases and its large pictures go, in ms */
const SLIM = 15000;
const FINE = [{ dpr: 2 }, { dpr: 1.5 }, { dpr: 1.25 }, { dpr: 1.25, plain: true }];
let fine = 0;

const screen = (cls) => {
  const c = document.createElement('canvas');
  c.className = cls;
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;touch-action:none;pointer-events:none';
  return c;
};

export async function create(host) {
  const canvas = screen('places-map-3d-scene');
  const over = screen('places-map-3d-names');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' });
  if (!context) throw new Error('WebGL 2 is not available');
  const R = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  R.setClearColor(0, 0);
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFShadowMap;
  R.shadowMap.autoUpdate = false;

  let dead = false;
  let map = null;
  const turn = pacer({ busy: () => !!host.busy?.() || (!!map?.moving && !map.landed), along: () => !!map?.opening, haste: () => !!host.waiting?.() && !map?.visible, gone: () => dead });
  const art = pictures({ R, base: host.assetBase, aniso: Math.min(8, R.capabilities.getMaxAnisotropy()), turn, ahead: host.ahead });

  /* `dpr` is how finely the scene is drawn, `sharp` the names over it, which always have all the display has.
     True when the scene's canvas has changed: it is empty then, so it has to be drawn before the page is next shown */
  const box = { w: 0, h: 0, dpr: 1, sharp: 1, plain: false };
  let slender = false;
  function measure() {
    const r = host.stage.getBoundingClientRect();
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    const dpr = Math.min(FINE[fine].dpr, sharp);
    if (!r.width || !r.height) return false;
    const resized = slender || r.width !== box.w || r.height !== box.h || sharp !== box.sharp;
    slender = false;
    if (!resized && dpr === box.dpr) return false;
    Object.assign(box, { w: r.width, h: r.height, dpr, sharp });
    R.setPixelRatio(dpr);
    R.setSize(box.w, box.h, false);
    /* a canvas is wiped by being given a size, even its own */
    if (resized) {
      over.width = box.w * sharp;
      over.height = box.h * sharp;
    }
    return true;
  }
  host.stage.append(canvas, over);
  if (!measure()) Object.assign(box, { w: 390, h: 700 });

  /* ---------- frames: only as many as what is showing needs, and none at all when nothing changes ---------- */
  let frame = 0;
  let timer = 0;
  let last = 0;
  /* the next frame is asked for by the one before it */
  let chained = false;
  const quality = keeper();
  box.plain = !!FINE[fine].plain;

  /* nothing was on its way anywhere when the last frame was drawn */
  let rested = true;
  function draw(at) {
    /* the forest's time never goes back, so none of it is counted twice */
    const t = Math.max(last, at);
    /* frames are far apart at rest, and a move does not begin with all of that time at once */
    const dt = Math.min(rested && map.moving ? 0.034 : 0.12, last ? (t - last) / 1000 : 0);
    last = t;
    let more;
    try {
      more = map.step(dt);
    } catch (error) {
      fail(error);
      return false;
    }
    rested = !map.moving;
    if (!more) {
      last = 0;
      canvas.style.visibility = over.style.visibility = 'hidden';
      clearTimeout(slimming);
      slimming = setTimeout(slim, SLIM);
    }
    return more;
  }
  /* Off the screen it draws nothing, and keeps what takes long to make: the land, the trees and the small pictures. The
     canvases themselves, the shadows and the large paintings go */
  let slimming = 0;
  function slim() {
    clearTimeout(slimming);
    if (dead || slender || map.visible) return;
    map.release();
    slender = true;
    R.setSize(1, 1, false);
    over.width = over.height = 1;
  }
  function tick(t) {
    frame = 0;
    const follows = chained;
    chained = false;
    if (dead) return;
    const gap = map.gap();
    const found = fine < FINE.length - 1 ? quality(t, gap === 0, follows) : '';
    if (found === 'empty') return next(0);
    /* never during a move: the change of size would be a stutter of its own */
    if (found === 'slow') {
      fine++;
      box.plain = !!FINE[fine].plain;
      measure();
    } else if (gap === null) {
      last = 0;
      return;
    } else if (last && (t <= last || t - last < gap - 4)) {
      /* too soon, or it began before a picture that was drawn at once since then (`now`), and has nothing newer to show: a frame carries the time at which it began */
      return next(gap - (t - last));
    }
    if (draw(t)) next(map.gap() ?? 0);
  }
  const next = (wait) => {
    again(wait);
    chained = !timer;
  };
  function again(wait) {
    if (frame || timer) return;
    /* a long wait is slept through, not counted out in frames */
    if (wait > 50) {
      timer = setTimeout(() => {
        timer = 0;
        frame ||= requestAnimationFrame(tick);
      }, wait - 20);
    } else frame = requestAnimationFrame(tick);
  }
  function rest() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = last = 0;
  }
  function run() {
    if (dead || !map.visible) return;
    canvas.style.visibility = over.style.visibility = '';
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    again(0);
  }
  function fail(error) {
    if (dead || error === GONE) return;
    host.onError(error);
  }
  const lost = (e) => {
    e.preventDefault();
    fail(Object.assign(new Error('The 3D map lost its graphics context'), { lost: true }));
  };
  canvas.addEventListener('webglcontextlost', lost);
  /* drawn at once, in the same frame as whatever changed: a first picture, or the app's own map moving under this one */
  const now = () => {
    if (dead || !map.visible) return;
    canvas.style.visibility = over.style.visibility = '';
    draw(performance.now());
    run();
  };
  /* something was touched or has changed: carry on from a rest */
  const touched = () => {
    map.touch();
    run();
  };

  /* the reader is here: a touch or a key anywhere on the page, or the page is back from the background */
  const back = () => {
    if (dead || !map || document.visibilityState === 'hidden') return;
    touched();
  };
  const signs = [
    [window, 'pointerdown'],
    [window, 'keydown'],
    [document, 'visibilitychange'],
  ];
  for (const [on, type] of signs) on.addEventListener(type, back, { capture: true, passive: true });

  function destroy() {
    dead = true;
    turn.close();
    for (const [on, type] of signs) on.removeEventListener(type, back, { capture: true });
    clearTimeout(slimming);
    rest();
    canvas.removeEventListener('webglcontextlost', lost);
    map?.destroy();
    art.dispose();
    R.dispose();
    if (!R.getContext().isContextLost()) R.forceContextLoss();
    canvas.remove();
    over.remove();
  }

  try {
    await document.fonts?.load(font(20)).catch(() => {});
    await turn();
    map = start({ host, R, canvas, over, art, size: () => box, turn, wake: (soon) => map && (soon ? now() : run()) });
  } catch (error) {
    destroy();
    throw error;
  }

  const making = new Map();
  const has = (screen) => !dead && map.has(screen);
  /* a move, or a picture, that begins in the frame it is asked for */
  const at = (what) => (options) => {
    measure();
    map.touch();
    const done = map[what](options);
    now();
    return done;
  };
  return {
    /* Can this screen be shown now? "opening", as much of the forest as open({ animate: true }) begins on;
       "forest", all of it; or "town:<slug>", that town raised by itself */
    has,
    /* make what it needs, in short pieces while nothing is moving. Resolves true when it is there */
    prepare(screen) {
      if (has(screen)) return Promise.resolve(true);
      if (!making.has(screen)) {
        making.set(
          screen,
          map.make(screen).then(
            () => {
              making.delete(screen);
              return true;
            },
            (error) => {
              making.delete(screen);
              if (error === GONE) return false;
              throw error;
            },
          ),
        );
      }
      return making.get(screen);
    },
    /* each resolves true when its move is over, and false when another took its place */
    open: at('open'),
    enter: at('enter'),
    drop: at('drop'),
    leave: at('leave'),
    /* down to one place in the raised town, { lon, lat, links }, or along the ground from the last one. `enter` that town again goes back to
       where the reader was before */
    visit: at('visit'),
    /* back to all of the forest, or of the raised town, from wherever the reader has gone in it, or to the place that has been gone down to */
    home: at('home'),
    /* a trial: the picture goes with the phone's tilt, as `follow` says (js/places-map-sway.js) */
    sway(follow) {
      map.sway(follow);
      run();
    },
    /* resolves once it has faded off the screen */
    hide(options) {
      const done = map.hide(options);
      run();
      return done;
    },
    /* the monuments that stand on a town, so the app can leave out their own pins */
    monuments: (slug) => MARKS.filter((m) => m.t === slug).map(({ id, link }) => ({ id, link })),
    /* where a [lon, lat] is on the screen now, [x, y] in the page's pixels, on the land as high as it stands. The app draws its
       pins there, after each `host.onMoved()` */
    place: (lon, lat) => map.place(lon, lat),
    /* where the top of a real cow is on the screen: by serial number, or with none the one whose page is open (`visit` with `cow`) */
    cow: (serial) => map.cow(serial),
    /* where "You" is on it: { foot, bubble }, for what the app draws over that */
    you: () => map.you(),
    /* the same for thousands of places at once: where they are on the land, and that on the screen; and how the town is seen now */
    flat: (places) => map.flat(places),
    spread: (at, out) => map.spread(at, out),
    get lens() {
      return map.lens;
    },
    /* the same for the view that a move of the app's own is going to end in, with how many ms are `left` of it; null when there is none */
    get ahead() {
      return dead ? null : map.ahead;
    },
    /* how much of the app's map has come up through the paint on the way into it, 0 to 1: its pins come after that */
    get melted() {
      return dead ? 1 : map.melted;
    },
    /* a finger or a wheel is on the app's map before the way into it is over: it is there at once */
    land() {
      map.land();
      touched();
    },
    /* come nearer to these [lon, lat] of the raised town; false when it is as near as it goes */
    nearer(places) {
      const goes = map.nearer(places);
      if (goes) touched();
      return goes;
    },
    /* its buildings with these links hop */
    hop(links) {
      map.hop(links);
      touched();
    },
    /* the real Central line trains, [{ id, station, seconds, east }] (js/tfl-live-trains.js) */
    live(list) {
      map.live(list);
      touched();
    },
    /* the real buses, [{ id, line, stop, seconds, way }] (js/tfl-live-buses.js) */
    buses(list) {
      map.buses(list);
      touched();
    },
    hit: (x, y) => map.hit(x, y),
    /* the town whose row in the app's list the mouse or the keyboard is on rises as it does under the mouse, until null */
    point(slug) {
      map.point(slug);
      touched();
    },
    /* the app has painted its map */
    mapDrawn() {
      if (map.painted()) now();
    },
    /* the app has drawn something, whether or not its map could be seen */
    fresh() {
      if (map.fresh()) run();
    },
    resize() {
      const { w, h } = box;
      /* off the screen its canvases stay at one pixel: they are measured by the move that shows them again */
      if (!slender || map.visible) measure();
      map.touch();
      map.resized(w !== box.w || h !== box.h);
      now();
    },
    slim,
    destroy,
    get covering() {
      return !dead && map.covering;
    },
    get over() {
      return !dead && map.over;
    },
    get slugs() {
      return map.slugs;
    },
    /* where each monument is drawn now, and how a move is going, for tests */
    spots: () => map.markSpots(),
    woods: (slug) => map.woodSpots(slug),
    lies: (places) => map.lies(places),
    /* from now on without its trains and cows, for that picture */
    plain: () => map.plain(),
    springs: (slugs) => map.springs(slugs),
    get state() {
      return { ...map.state, fine, frames: R.info.render.frame };
    },
  };
}
