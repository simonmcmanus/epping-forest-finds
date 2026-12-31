/* The forest's trees give way as it is come nearer to, so that its paths, streams and ponds can be seen: on the app's map only, never the
   homepage's. It is the shader that does it (cutouts.js), from one uniform that all the trees share, so it follows the hand with nothing
   rewritten tree by tree. `thin`: how much of that is so (0 none, 1 all), the first of its four numbers, the only one that is used. A tree's `wild`: 1 one of a wood, which goes, TOWN one of a street, a garden or the open land, which is only a
   little smaller, 0 a recorded tree, which is a place and stays. */
import { clamp, lerp, smooth } from './util.js';

export const TOWN = 0.5;
/* a tree of a town is this much smaller when those of the woods are gone */
const LESS = 0.3;
/* nothing changes until the view is this many times nearer than the town at rest, and all of them are gone this many times nearer */
export const FROM = 1.5;
export const GONE_BY = 3.4;
/* how much of them has made way for a view `times` nearer than the town at rest */
export const nearness = (times) => smooth(Math.log(FROM), Math.log(GONE_BY), Math.log(Math.max(times, 1e-6)));

/* where a tree at [x, z] is in that: 0 as it was, 1 gone. They are taken in no order, each on its own */
function gone(x, z, [much]) {
  if (much <= 0) return 0;
  const later = fract(Math.sin(x * 12.9 + z * 78.2) * 43758.5);
  return clamp(much * 1.6 - 0.6 * later, 0, 1);
}
const fract = (v) => v - Math.floor(v);
/* how tall a tree is drawn against its own height, the same sum as the shader's */
export function thinned(x, z, wild, thin) {
  if (wild === 0) return 1;
  if (wild < 0.75) return 1 - LESS * thin[0];
  const q = gone(x, z, thin);
  return lerp(1, 0.3, smooth(0, 0.65, q)) * (1 - smooth(0.7, 1, q));
}

const G = (n) => n.toFixed(4);
/* `q`: how far this tree has gone. `tg`: what its size is times. `fl`: how much of the colour of the canopy it has */
export const GLSL = `uniform vec4 thin;attribute float wild;varying float fl;
float thinq(vec2 p){if(thin.x<=0.||wild<.75)return 0.;float l=fract(sin(p.x*12.9+p.y*78.2)*43758.5);return clamp(thin.x*1.6-.6*l,0.,1.);}
float thinsize(float q){if(wild<=0.)return 1.;if(wild<.75)return 1.-${G(LESS)}*thin.x;return mix(1.,.3,smoothstep(0.,.65,q))*(1.-smoothstep(.7,1.,q));}`;
/* what a tree that is going takes of the canopy's one colour */
export const CANOPY = 'vec3(.19,.34,.17)';

/* Whether what the app says of the way is different enough to be drawn for: a sensor's and a fix's small wanderings are not. In map
   units (111 m), radians of `lean` share and degrees of heading */
const STIR = { you: 0.025, heading: 4, lean: 0.05 };
export function worthDrawing(was, now, xy) {
  if (!was || !now) return !was !== !now;
  const moved = !was.you !== !now.you || (!!now.you && Math.hypot(...((a, b) => [a[0] - b[0], a[1] - b[1]])(xy(...now.you), xy(...was.you))) > STIR.you);
  const turned = (a, b, least, round) => (a === null) !== (b === null) || (a !== null && Math.abs(round ? ((a - b + 540) % 360) - 180 : a - b) > least);
  return moved || !!was.wide !== !!now.wide || turned(was.heading, now.heading, STIR.heading, true) || turned(was.lean, now.lean, STIR.lean)
    || was.way.length !== now.way.length || String(was.way.at(-1)) !== String(now.way.at(-1));
}
