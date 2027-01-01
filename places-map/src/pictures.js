/* The paintings of the trees, the cows and each building, fetched when first needed and put on the graphics card one a frame. */
import * as T from 'three';
import { GONE } from './pace.js';

/* Safari before 17 and Firefox before 98 cannot be told to leave a picture's transparency alone */
function decodesAway() {
  const { userAgent } = navigator;
  const safari = /^((?!chrome|android).)*safari/i.test(userAgent) && Number(userAgent.match(/Version\/(\d+)\./)?.[1] || 17);
  const firefox = Number(userAgent.match(/Firefox\/(\d+)\./)?.[1] || 0);
  return typeof createImageBitmap === 'function' && !(safari && safari < 17) && !(firefox && firefox < 98);
}

const AT_ONCE = 6;
/* A request can hang for ever on a weak signal. A picture is given up once none has come for this long, and then it is as one
   that failed. The first are about 1.6 MB together, so a slow 3G still brings one well within it */
const STALL_MS = 60000;

/* `base` holds them at the size they are mostly seen, and `base`close/ large, for when they are seen from close to.
   `ahead(url)`: the file of one that the app has asked for already, on its way or here, so that none is asked for twice.
   `own(id)`: where the page has one of its own size of it, and the one in `base` is then the large one, or null.
   `also(id)`: what else one waits for, or nothing: asked for with it, and it is not ready, or has failed, as that is */
export function pictures({ R, base, aniso, turn, ahead = () => null, also = () => undefined, own = () => null, far = () => null }) {
  const held = new Map();
  const distantFirst = new Set();
  const usualOf = (id) => own(id) || `${base}${id}.webp`;
  const away = decodesAway();
  let came = 0;
  let promoting = 0;
  function fetched(url) {
    const from = performance.now();
    /* given up: its request is stopped, and a picture that comes all the same is let go */
    const stop = new AbortController();
    return new Promise((resolve, reject) => {
      let timer = 0;
      const look = () => {
        const left = Math.max(from, came) + STALL_MS - performance.now();
        if (left > 0) timer = setTimeout(look, left);
        else {
          stop.abort();
          reject(new Error(`A picture for the 3D map is too slow: ${url}`));
        }
      };
      look();
      read(url, stop.signal)
        .then((image) => {
          if (stop.signal.aborted) return image.close?.();
          came = performance.now();
          resolve(image);
        }, reject)
        .finally(() => clearTimeout(timer));
    });
  }
  async function read(url, signal) {
    let file = await ahead(url);
    if (!away) {
      const own = file && URL.createObjectURL(file);
      return new T.ImageLoader().loadAsync(own || url).finally(() => own && URL.revokeObjectURL(own));
    }
    if (!file) {
      const answer = await fetch(url, { signal });
      if (!answer.ok) throw new Error(`A picture for the 3D map did not load: ${url}`);
      file = await answer.blob();
    }
    return createImageBitmap(file, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }
  function get(id) {
    if (!held.has(id)) {
      const texture = new T.Texture();
      texture.flipY = false;
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = aniso;
      /* a fountain is modelled and has no file (fountains.js): there is nothing to wait for */
      const none = id.startsWith('fountain/');
      held.set(id, { texture, ready: none, asked: none ? Promise.resolve() : null, large: null, distant: false, normal: null, retryAt: 0 });
    }
    return held.get(id);
  }
  /* `waits`: what its way onto the graphics card waits for, as it is first asked for */
  function load(id, waits = () => turn(true), distant = false) {
    const p = get(id);
    p.asked ||= (async () => {
      const more = also(id);
      /* heard below, after the picture */
      more?.catch(() => {});
      const lower = far(id), usual = usualOf(id);
      let low = !!((distant || distantFirst.has(id)) && lower), image;
      try {
        image = await fetched(low ? lower : usual);
      } catch (error) {
        // The saved base may have only the far copy; an older cached app may
        // have only the usual one. Either is better than a missing landmark.
        if (!lower || error === GONE) throw error;
        low = !low;
        image = await fetched(low ? lower : usual);
      }
      await more?.catch((error) => {
        image.close?.();
        throw error;
      });
      await waits();
      /* given back while it was on its way (`drop`) */
      if (held.get(id) !== p) return image.close?.();
      p.texture.image = image;
      p.texture.needsUpdate = true;
      R.initTexture(p.texture);
      image.close?.();
      p.ready = true;
      p.distant = low;
    })().catch((error) => {
      p.failed = true;
      p.asked = null;
      throw error;
    });
    return p.asked;
  }
  /* Another size of it in place of the one there is, all in one step: it is never without a picture. `is`: still wanted */
  async function swap(id, p, url, is) {
    const image = await fetched(url);
    await turn(true);
    /* one that has been given back since (`drop`) is not put on the graphics card again */
    const kept = held.get(id) === p && is();
    if (kept) {
      p.texture.dispose();
      p.texture.image = image;
      p.texture.needsUpdate = true;
      R.initTexture(p.texture);
    }
    image.close?.();
    return kept;
  }
  return {
    /* one by itself, decoded away from the main thread where that can be done */
    alone: (name) => fetched(`${base}${name}.webp`),
    distant: (id) => !!held.get(id)?.distant,
    // Promote only while needed, atomically, with a bounded queue and a quiet
    // retry after failure. A slow or unavailable medium never erases the far one.
    async normal(id) {
      const p = held.get(id);
      if (!p?.ready || !p.distant || p.normal || p.large || promoting >= AT_ONCE || performance.now() < p.retryAt) return false;
      const mine = (p.normal = {});
      promoting++;
      try {
        const kept = await swap(id, p, usualOf(id), () => p.normal === mine && !p.large);
        if (kept) p.distant = false;
        return kept;
      } catch (error) {
        p.retryAt = performance.now() + 30000;
        if (error === GONE) throw error;
        return false;
      } finally {
        promoting--;
        if (p.normal === mine) p.normal = null;
      }
    },
    /* Large, from now on: true once it has just become so. Without signal it stays as it is */
    async larger(id) {
      const p = get(id);
      if (!p.ready || p.large || id.startsWith('fountain/')) return false;
      p.normal = null;
      const mine = (p.large = {});
      try {
        if (await swap(id, p, own(id) ? `${base}${id}.webp` : `${base}close/${id}.webp`, () => p.large === mine)) p.distant = false;
      } catch (error) {
        if (p.large === mine) p.large = null;
        if (error === GONE) throw error;
        return false;
      }
      return p.large === mine;
    },
    /* back to its usual size, to give the memory of the large one back */
    usual(id) {
      const p = held.get(id);
      if (!p?.large) return;
      p.large = null;
      swap(id, p, usualOf(id), () => !p.large).then((kept) => { if (kept) p.distant = false; }).catch(() => {});
    },
    /* one that is not going to be shown for now: all of it goes, and it is asked for again when it is wanted */
    drop(id) {
      const p = held.get(id);
      if (!p) return;
      p.large = null;
      p.normal = null;
      distantFirst.delete(id);
      p.texture.dispose();
      held.delete(id);
    },
    texture: (id) => get(id).texture,
    ready: (id) => !!held.get(id)?.ready,
    /* there, or it did not come */
    settled: (id) => !!(held.get(id)?.ready || held.get(id)?.failed),
    load: (ids) => Promise.all(ids.map((id) => load(id))),
    /* these do not wait for a move to be over: each goes onto the card, one a frame, though the map is moving */
    soon: (ids) => Promise.all(ids.map((id) => load(id, () => turn(true, () => true)))),
    /* these one after another, a few on their way at any time, so that the first come first */
    queue(ids, at = AT_ONCE, distant = false) {
      const rest = [...ids];
      if (distant) for (const id of ids) distantFirst.add(id);
      const next = () => rest.length && load(rest.shift(), undefined, distant).catch(() => {}).then(next);
      for (let i = 0; i < at; i++) next();
    },
    dispose() {
      for (const { texture } of held.values()) texture.dispose();
    },
  };
}
