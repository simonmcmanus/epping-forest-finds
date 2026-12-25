/* The paintings of the trees, the cows and each building, fetched when first needed and put on the graphics card one a frame. */
import * as T from 'three';

/* Safari before 17 and Firefox before 98 cannot be told to leave a picture's transparency alone */
function decodesAway() {
  const { userAgent } = navigator;
  const safari = /^((?!chrome|android).)*safari/i.test(userAgent) && Number(userAgent.match(/Version\/(\d+)\./)?.[1] || 17);
  const firefox = Number(userAgent.match(/Firefox\/(\d+)\./)?.[1] || 0);
  return typeof createImageBitmap === 'function' && !(safari && safari < 17) && !(firefox && firefox < 98);
}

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
      held.set(id, { texture, ready: false, asked: null });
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
  return {
    texture: (id) => get(id).texture,
    ready: (id) => !!held.get(id)?.ready,
    load: (ids) => Promise.all(ids.map(load)),
    dispose() {
      for (const { texture } of held.values()) texture.dispose();
    },
  };
}
