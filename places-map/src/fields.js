/* The fields of the pastures that are known, worked out when the bundle is built (scripts/build-places-map.js) from all that
   the towns' own files have, so that no cow stands on a house, a stream or a small wood that is only there from near. */
import PASTURES from '../data/grazing-areas.json';
import { unpack } from './detail.js';
import { fieldOf } from './field.js';
import { box, xy } from './util.js';
import { buildWorld } from './world.js';

const letters = (bytes) => btoa(String.fromCharCode(...bytes));
const cut = (v) => Math.round(v * 1000) / 1000;

/* `file(slug)` is a town's own file */
export function fields(file) {
  const W = buildWorld();
  const plans = new Map();
  const plan = (t) => {
    if (!plans.has(t)) plans.set(t, unpack(Uint8Array.from(file(t.slug)).buffer));
    return plans.get(t);
  };
  return PASTURES.flatMap((ring) => {
    const p = ring.map((q) => xy(...q));
    const f = fieldOf(p, W, plan);
    if (!f) return [];
    const { town, x, y, cell, w, h, room, at } = f;
    return [{ box: box(p).map(cut), town, x: cut(x), y: cut(y), cell, w, h, room: letters(room), at: at && at.map(cut) }];
  });
}
