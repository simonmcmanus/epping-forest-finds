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

/* `base` holds them at the size they are mostly seen, and `base`close/ large, for when they are seen from close to */
export function pictures({ R, base, aniso, turn }) {
  const held = new Map();
  const away = decodesAway();
  async function fetched(url) {
    if (!away) return new T.ImageLoader().loadAsync(url);
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`A picture for the 3D map did not load: ${url}`);
    return createImageBitmap(await answer.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }
  function get(id) {
    if (!held.has(id)) {
      const texture = new T.Texture();
      texture.flipY = false;
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = aniso;
      held.set(id, { texture, ready: false, asked: null, large: null });
    }
    return held.get(id);
  }
  function load(id) {
    const p = get(id);
    p.asked ||= (async () => {
      const image = await fetched(`${base}${id}.webp`);
      await turn(true);
      p.texture.image = image;
      p.texture.needsUpdate = true;
      R.initTexture(p.texture);
      image.close?.();
      p.ready = true;
    })().catch((error) => {
      p.asked = null;
      throw error;
    });
    return p.asked;
  }
  /* Another size of it in place of the one there is, all in one step: it is never without a picture. `is`: still wanted */
  async function swap(p, url, is) {
    const image = await fetched(url);
    await turn(true);
    if (is()) {
      p.texture.dispose();
      p.texture.image = image;
      p.texture.needsUpdate = true;
      R.initTexture(p.texture);
    }
    image.close?.();
  }
  return {
    /* one by itself, decoded away from the main thread where that can be done */
    alone: (name) => fetched(`${base}${name}.webp`),
    /* Large, from now on: true once it has just become so. Without signal it stays as it is */
    async larger(id) {
      const p = get(id);
      if (!p.ready || p.large) return false;
      const mine = (p.large = {});
      try {
        await swap(p, `${base}close/${id}.webp`, () => p.large === mine);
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
      swap(p, `${base}${id}.webp`, () => !p.large).catch(() => {});
    },
    texture: (id) => get(id).texture,
    ready: (id) => !!held.get(id)?.ready,
    load: (ids) => Promise.all(ids.map(load)),
    dispose() {
      for (const { texture } of held.values()) texture.dispose();
    },
  };
}
