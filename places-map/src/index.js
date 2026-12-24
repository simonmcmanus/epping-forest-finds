/* The 3D Places map. The app calls PlacesMap3d.create(host) and gets back a map that opens on the whole forest, moves
   into the app's own map when a town is chosen, and stands over it as clear glass from then on. The app side is
   js/places-map.js; spec/spec-data-rendering.md says how the two fit together. */
import * as T from 'three';
import { MARKS } from './monuments.js';
import { herdsNow, start } from './map.js';
import { buildWorld } from './world.js';
import { font } from './names.js';

/* the pictures, all in data/places-map/ */
export const PICTURES = ['trees', 'cows', ...MARKS.map((m) => m.id)].map((id) => `${id}.webp`);

/* the towns that have land, without starting anything */
export const landed = () => buildWorld([]).towns.map((t) => t.slug);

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
  if (!canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' }))
    throw new Error('WebGL 2 is not available');
  const loader = new T.TextureLoader();
  const tex = {};
  const free = () => {
    for (const t of Object.values(tex)) t.dispose();
  };
  const [pictures] = await Promise.all([
    Promise.allSettled(
      PICTURES.map(async (file) => {
        tex[file.slice(0, -5)] = await loader.loadAsync(host.assetBase + file);
      }),
    ),
    document.fonts?.load(font(20)).catch(() => {}),
  ]);
  const missing = pictures.findIndex((p) => p.status === 'rejected');
  if (missing >= 0) {
    free();
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context')?.loseContext();
    throw new Error(`A picture for the 3D map did not load: ${PICTURES[missing]}`);
  }

  const R = new T.WebGLRenderer({ canvas, context: canvas.getContext('webgl2'), antialias: true, alpha: true });
  R.setClearColor(0, 0);
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFShadowMap;
  for (const t of Object.values(tex)) {
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = Math.min(8, R.capabilities.getMaxAnisotropy());
  }

  const box = { w: 0, h: 0, dpr: 1 };
  function measure() {
    const r = host.stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!r.width || !r.height || (r.width === box.w && r.height === box.h && dpr === box.dpr)) return false;
    Object.assign(box, { w: r.width, h: r.height, dpr });
    R.setPixelRatio(dpr);
    R.setSize(box.w, box.h, false);
    over.width = box.w * dpr;
    over.height = box.h * dpr;
    return true;
  }
  host.stage.append(canvas, over);
  if (!measure()) Object.assign(box, { w: 390, h: 700 });

  const make = () => start({ host, R, canvas, over, tex, size: () => box });
  let map;

  /* ---------- frames: none at all while nothing is showing ---------- */
  let frame = 0;
  let last = 0;
  let odd = false;
  let paused = false;
  let dead = false;
  function tick(t) {
    frame = 0;
    if (dead || paused) return;
    odd = !odd;
    if (map.idle && odd) {
      frame = requestAnimationFrame(tick);
      return;
    }
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    let more;
    try {
      more = map.step(dt);
    } catch (error) {
      fail(error);
      return;
    }
    if (more) frame = requestAnimationFrame(tick);
    else {
      last = 0;
      canvas.style.opacity = over.style.opacity = 0;
      canvas.style.visibility = over.style.visibility = 'hidden';
    }
  }
  function run() {
    if (dead || paused || !map.visible) return;
    canvas.style.visibility = over.style.visibility = '';
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function fail(error) {
    if (dead) return;
    host.onError(error);
  }
  const lost = (e) => {
    e.preventDefault();
    fail(new Error('The 3D map lost its graphics context'));
  };
  canvas.addEventListener('webglcontextlost', lost);
  /* the opening's first picture is drawn at once, so the change from the app's map is never seen */
  const now = () => {
    canvas.style.visibility = over.style.visibility = '';
    map.step(0);
    run();
  };

  function destroy() {
    dead = true;
    cancelAnimationFrame(frame);
    canvas.removeEventListener('webglcontextlost', lost);
    map?.destroy();
    free();
    R.dispose();
    if (!R.getContext().isContextLost()) R.forceContextLoss();
    canvas.remove();
    over.remove();
  }

  /* the herds have moved since the map was laid out: lay it out again round them */
  function relay() {
    if (herdsNow(host, buildWorld([])) === map.layout) return;
    map.destroy();
    map = make();
  }

  try {
    map = make();
  } catch (error) {
    destroy();
    throw error;
  }

  return {
    open(options) {
      measure();
      relay();
      const done = map.open(options);
      now();
      return done;
    },
    enter(where) {
      const done = map.enter(where);
      run();
      return done;
    },
    leave() {
      const done = map.leave();
      now();
      return done;
    },
    companion(slug) {
      measure();
      if (slug && !map.visible) relay();
      map.companion(slug);
      run();
    },
    /* the monuments that stand on a town, so the app can leave out their own pins */
    monuments: (slug) => MARKS.filter((m) => m.t === slug).map(({ id, link }) => ({ id, link })),
    hit: (x, y) => map.hit(x, y),
    hover: (x, y) => map.hover(x, y),
    mapDrawn: () => map.painted(),
    resize() {
      if (!measure()) return map.resized();
      map.resized();
      if (map.visible) now();
    },
    pause() {
      paused = true;
      last = 0;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    resume() {
      paused = false;
      run();
    },
    destroy,
    get covering() {
      return !dead && map.covering;
    },
    get slugs() {
      return map.slugs;
    },
    /* where each monument is drawn now, for tests */
    spots: () => map.markSpots(),
    trees: () => map.treeSpots(),
  };
}
