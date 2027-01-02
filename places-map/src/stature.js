/* How big things are drawn. From far off a church stands as tall as a hill, so that it can be seen; the nearer the camera
   comes the closer everything is to its real size, so a town looks like the town. It all follows from one number: how
   many pixels a map unit (about 111 m) takes on the screen, `ppu`, against what it is with the whole forest in view, `far`,
   and with one town in view, `town`. */
import { S } from './settings.js';
import { clamp, lerp, smooth } from './util.js';
import { METRE } from './plan.js';
import STATION_SITES from '../data/station-sites.json' with { type: 'json' };

/* all of its size with the forest in view, `at` of it with a town, and less from nearer still: `by` 1 would keep it as large
   on the screen as it is, and 0 as large on the land */
function share(ppu, far, town, at, by, least, whole = 1) {
  if (ppu >= town) return Math.max(least, at * Math.pow(town / ppu, by));
  return whole * Math.pow(at / whole, Math.max(0, Math.log(ppu / far)) / Math.log(Math.max(1.5, town / far)));
}
/* The full-forest landmark silhouette can be smaller without changing its raised-town or real footprint.
   Ease back to the ordinary size before town framing, with a continuous change through the zoom. */
export function overviewSize(m, usual, ppu, far, town) {
  const scale = m.overviewScale ?? 1;
  if (scale === 1 || ppu >= town) return usual;
  return usual * lerp(scale, 1, smooth(0, 1, Math.log(Math.max(1, ppu / far)) / Math.log(Math.max(1.5, town / far))));
}
/* a landmark goes on growing on the screen as it is come nearer to, only much more slowly than the land does */
/* `life`: how much larger than the others one is from near that has less room than it needs with all of the forest or its town in view */
/* `small`: how much of that size one keeps with its town in view (monuments.js) */
export const landmark = (ppu, far, town, life = 1, small = 1) => share(ppu, far, town, 0.34, 0.66, 0.03) * (1 + (life - 1) * smooth(1.4, 3, ppu / town)) * (1 + (small - 1) * smooth(far, town, ppu));
/* From a town at rest inwards, where a street or a place is what is looked at, a building comes down evenly with the zoom to its real
   size among the houses, so that it is not in the way. `wide`: how wide it is drawn at size 1, and `kind`: what it is. It is never narrower than `LEAST` pixels, or its painting is mush. NEAR times nearer than a town it has all come down */
const TRUE_WIDE = { tower: 0.32, memorial: 0.045, fountain: 0.04, church: 0.32, hall: 0.4, station: 0.45, statue: 0.04, obelisk: 0.06 };
const [NEAR, LEAST] = [8, 44];
export function among(ppu, far, town, wide, kind, life = 1, small = 1) {
  const usual = landmark(ppu, far, town, life, small);
  if (ppu <= town) return usual;
  const rest = landmark(town, far, town, life, small);
  const even = rest * Math.pow(Math.min(1, (TRUE_WIDE[kind] || 0.25) / wide / rest), smooth(0, 1, Math.log(ppu / town) / Math.log(NEAR)));
  return Math.min(usual, Math.max(even, LEAST / (wide * ppu)));
}
/* How tall a main pub, church, station or drinking fountain is, and how wide one of the usual shape: the King's Oak's, most churches' and Loughton Station's */
export const MAIN = { tower: { high: 2.15, wide: 2.15 }, memorial: { high: 2.4, wide: 1.2 }, fountain: { high: 2.5, wide: 1.2 }, pub: { high: 7, wide: 7 * 1.25 }, church: { high: 10.4, wide: 10.4 * 0.77 }, station: { high: 4.4, wide: 4.4 * 1.36 } };
/* the pubs and churches that only a raised town has are this much of that, or the town is cluttered (locals.js) */
export const EXTRA = 0.7;
/* A town's station is as tall as one of its pubs, however small its own painting, but for a shape more than twice as wide as it
   is tall, which is as much lower (by the square root of the excess) */
export const stationHigh = (wide) => MAIN.pub.high * EXTRA * Math.min(1, Math.sqrt(2 / wide));
/* with its town in view a building is drawn this much larger than its size (map.js) */
export const TOWN_POP = 1.12;
/* A station that has come up goes again only when seen from so many times further off than where it came, so that a pinch
   that hovers there does not swap it for its pin to and fro. `from`: the pixels to a map unit at which it comes */
const STATION_HOLD = 1.08;
export const stationNear = (shown, ppu, from) => ppu >= (shown ? from / STATION_HOLD : from);
/* In a raised town every painted building is drawn `FULL` times its size (the size a pointed one used to grow to), and
   from close to it does not come down among the houses. data/places-map/buildings.json scales that with `sizes`: `zoomedOut`
   with its town in view, `closeUp` from `CLOSE` times nearer on, and `pointed` on top of either while it is pointed at */
export const FULL = S.townOne;
const CLOSE = 3;
export const SIZES = { zoomedOut: 0.85, closeUp: 1.15, pointed: 1.25 };
export const fullSize = (m, ppu, town) => {
  const { zoomedOut, closeUp } = m.sizes || SIZES;
  return (m.raise || 1) * FULL * lerp(zoomedOut, closeUp, smooth(0, 1, Math.log(Math.max(1, ppu / town)) / Math.log(CLOSE)));
};
/* how far in from the edge of its town's land a pub or church is from near, where its real place is at the edge or just past it */
export const ASHORE = 0.12;
/* how tall the front of a pub's 3D shape stands, against its painting's height (shaped.js) */
export const SHAPE_SIZE = 0.82;
/* A shape with a measured real width can be a much larger landmark from a distance, but should not keep shrinking
   below its actual footprint when the view is at street level. The 60–200 CSS pixels per map unit stretch spans
   browsing a neighbourhood to looking closely at the building, independently of phone or desktop size.
   At rest the raised town gives every building TOWN_POP; a pointed building may still briefly grow on its spring.
   Keep it at least 2.25 times life-size until the close transition begins, so a large landmark does not disappear
   amongst the houses midway through the zoom. Other buildings retain their existing sizing. */
export function measuredSize(m, usual, ppu, scale = m.scale ?? 1) {
  const shape = !m.flat && m.outline?.shape;
  if (!shape || !m.realWidthMetres || !shape.wide || !m.H) return usual;
  const real = (m.realWidthMetres * METRE) / (m.H * scale * TOWN_POP * shape.wide * (shape.size ?? SHAPE_SIZE));
  if (m.fixedRealWidth) return real; // a tightly grouped surveyed station must not swallow its bridge
  /* A long measured low-rise hall or parade can prefer a small distant map footprint,
     restoring physical width only when close, rather than enforcing the distant floor. */
  if (m.latePhysicalWidth) return lerp(usual, real, smooth(60, 200, ppu));
  const near = smooth(60, 200, ppu);
  // Keep the residential estate’s actual relative footprints.
  if (m.k === 'tower') return real * lerp(1.25, 1, smooth(8.5, 36, ppu));
  return lerp(Math.max(usual, real * lerp(2.25, 1, near)), real, near);
}

/* A surveyed building that must never be enlarged. Cap the final rendered size, after the
   overview/story, hover and opening spring have chosen theirs. The surveyed geometry is in
   the bundle, so even the first frame before buildings.json arrives obeys the same limit.
   While its atlas is late, the painting must fit the same physical width and height. */
export function physicalSize(m, usual, pop, give, shaped) {
  if (!m.lifeSize || !(pop > 0)) return usual;
  const site = STATION_SITES[m.id];
  if (!site) return usual;
  const shape = m.outline?.shape;
  const bound = shaped && shape
    ? Math.min(site.widthMetres / shape.wide, site.depthMetres / shape.deep, site.illustrativeHeightMetres / shape.high) / (m.H * (shape.size ?? SHAPE_SIZE))
    : Math.min(site.widthMetres / m.W, site.illustrativeHeightMetres / m.H);
  return Math.min(usual, bound * METRE / (pop * (1 + Math.abs(give))));
}

/* The six towers should read as an estate skyline even when the town is
   framed on a small phone. Only vertical model height is exaggerated; the
   source footprint and the road-side hold remain measured dimensions. */
export const towerHeight = (m, ppu) => m.k === 'tower' ? lerp(3, 1, smooth(24, 60, ppu)) : 1;

/* How large a building `m` is drawn, against its own size. One of those extras goes as a main one of its kind does, whatever
   its own shape, so it is as much smaller than that at every distance */
export const sized = (m, ppu, far, town) => among(ppu, far, town, m.local ? MAIN[m.k].wide : m.W, m.k, m.life, m.small);
/* with one town in view cows and trains are still large enough to be noticed, and from nearer they soon come down */
export const cow = (ppu, far, town) => share(ppu, far, town, 0.76, 1.02, 0.05);
/* The railway, down to its real width. With the forest in view it has only so much of the width that it is made with (`rails`, PAINTED) that it
   is no wider than a main road, and it widens a little until one town is in view */
export const line = (ppu, far, town, rails) => share(ppu, far, town, 0.45, 1.1, 0.058, rails);
/* its trains are larger for it there, to be seen */
export const train = (ppu, far, town) => share(ppu, far, town, 0.45, 1.1, 0.058, 0.43);
/* and it is drawn as a map would: all of it with the forest in view, and nothing with one town */
export const mapped = (ppu, far, town) => 1 - smooth(0, 1, Math.log(Math.max(1, ppu / far)) / Math.log(Math.max(1.5, town / far)));
/* how far the rest of a town's houses and trees have come up between the first */
export const fineness = (ppu, far) => smooth(1.4, 2.7, ppu / far);
/* the few large trees that stand for a wood, until its own come up */
export const crowns = (ppu, far) => Math.max(0.55, Math.pow(Math.max(1, ppu / far), -0.6));

/* From further off than this, in pixels to a map unit, streets are only smaller, as all the rest is: the ground is then one
   picture at every distance */
export const PICTURE = 6.5;

/* From far off all the land is one painting with the houses, trees and streets on it (painting.js), and the live town that is come nearer
   to begins just as it is there. One for a phone and one for a wider map. `scale`: its own pixels to a map unit. `homes` and `trees`: how
   far apart they are, and so how large. `roads`: the streets are as wide as with this many pixels of the page to a map unit. It is painted as
   seen from the camera's resting tilt. `crowns`: how tall the woods' live trees are that stand on it (woods.js), and `rails`: how much of
   its width the railway has there */
export const PAINTED = [
  { name: 'phone', scale: 14, pitch: S.tilt + 0.08, homes: 0.5, trees: 0.5, roads: 6, crowns: 2.4, rails: 0.21 },
  { name: 'wide', scale: 20, pitch: S.tilt, homes: 0.38, trees: 0.34, roads: 8.5, crowns: 2, rails: 0.17 },
];
/* The live trees of the woods are larger than life with all of the forest in view. As it is come nearer to they grow a little on the screen
   and draw in on the land, until the town's own trees are there, which are then as large */
export const giants = (ppu, far) => Math.pow(Math.max(1, ppu / far), -0.6);

/* Houses and trees stand for their neighbours until there is room for each: this far apart at least, in map units.
   `px`: pixels of the scene to a map unit, `ppu` pixels of the page. A plain screen has no fewer of them than a sharp one has
   with a town or more in view */
/* A town's file has its trees this far apart, and each is as tall as five houses. Between these many pixels to a map unit the rest of a wood
   comes up among them (thicket.js), and a tree draws in to two and a half houses: a mature oak or beech beside one of two storeys */
const FILED = 0.25;
const REAL = 0.128;
const DRAWING = [70, 300];
const between = (ppu) => FILED * Math.pow(REAL / FILED, smooth(0, 1, Math.log(Math.max(ppu, 1) / DRAWING[0]) / Math.log(DRAWING[1] / DRAWING[0])));
export const houseGap = (px, ppu) => clamp(6.6 / px, 0.043, clamp(3.3 / ppu, 0.5, 1));
export const treeGap = (px, ppu) => clamp(8.2 / px, between(ppu), clamp(4.1 / ppu, 0.7, 1.25));

/* The trees of a row along a road stand closer together than others do from near, and are as much smaller, so that it is a row at
   every distance. Every second one of them is there from however far off, and by itself until there are 50 pixels or so to a map unit:
   with a town at rest a few large trees are seen to be a row, where twice as many small ones are not */
export const rowGap = (ppu) => clamp(9 / ppu, 0.158, 0.318);

/* How wide each kind of way is drawn: what it is, or enough to be seen. In the order of WAYS (scripts/build-places-towns.js) */
export const WIDE = [0.27, 0.135, 0.115, 0.1, 0.075, 0.04, 0.018, 0.022];
export const SEEN = [4.2, 3.9, 3.35, 2.65, 1.05, 0.5, 0.4, 0.7];
export const wide = (kind, ppu) => Math.max(WIDE[kind], SEEN[kind] / Math.max(PICTURE, ppu));
/* half of what a house has to keep clear of: the street it stands on, by its kind */
export const kerb = (ppu, kind = 4) => wide(kind, ppu) / 2 + 0.012;
/* how large a tree is from far off and from near, for how far apart they are. As near as can be it is `TREE` */
export const treeSize = (apart) => Math.max(0.25, apart * (1.95 + 0.6 * smooth(0.7, 1.1, apart)));
export const TREE = treeSize(REAL);
/* A recorded tree (`own`, its size by what is recorded of it, 1 the largest) from close to, where the app has a pin for each tree: every
   one is there, at a size that lets a street of them be seen as trees along a street. `c`, 0 to 1: how much of that is so */
export const closeness = (ppu) => smooth(60, 140, ppu);
export const closeTree = (c, apart, bulk, own) => (own > 0 ? [lerp(apart, 0.03, c), lerp(bulk, 0.24 * own, c)] : [apart, bulk]);
/* those of a row are a quarter larger than that from far off, or a village's avenue is lost on a phone */
export const rowSize = (apart) => treeSize(apart) * (1 + 0.25 * smooth(0.2, 0.318, apart));
/* From far off, 1, the houses of a street are one row of warm roofs along it; from near, 0, each is by itself. By their gap */
export const rows = (gap) => smooth(0.1, 0.34, gap);
/* how long and how deep a house is at least, for its gap */
export const least = (gap) => [gap * (0.76 + 0.26 * rows(gap)), gap * (0.54 - 0.12 * rows(gap))];
/* how large a house is drawn: its length, its depth, how far it is moved back from the street, and what its height is times */
export function drawn(long, short, turned, off, road, gap, ppu, out) {
  const [len, deep] = least(gap);
  const l = Math.max(long, len);
  const s = Math.max(short, Math.min(deep, l));
  const half = (Math.abs(Math.cos(turned)) * l + Math.abs(Math.sin(turned)) * s) / 2;
  out[0] = l;
  out[1] = s;
  out[2] = Math.max(0, kerb(ppu, road) + half - off);
  out[3] = Math.max(1, (s / short) * 0.85);
  return out;
}
