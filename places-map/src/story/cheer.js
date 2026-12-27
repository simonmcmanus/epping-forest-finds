/* A tree that has been checked answers: it swings from side to side and stretches on a spring, both dying away. Its tag has become a coin by then (story.js of the homepage), so
   it is gone from the trunk, and is back once that has flown. The painting does it on its own graphics card uniforms (cutouts.js) */
import { smooth } from '../util.js';

/* how long it shakes for, and from when to when its tag comes back, in seconds */
const SHAKES = 1.6;
const BACK = [2.1, 2.5];
/* how far its top swings, as a share of its height, how often in a second, and how soon that is over. How much it stretches, and how much larger it is half way through: it is small
   on the screen, and is to be seen to do it */
const [SWING, OFTEN, DIES] = [0.17, 3, 2];
const STRETCH = 0.45;
const SWELLS = 0.4;

export function cheer() {
  let t = Infinity;
  return {
    start() {
      t = 0;
    },
    /* `mesh` is the tree's painting, which stands at [x, y] and is `H` tall. True while there is more to come */
    step(dt, mesh, x, y, H, still) {
      if (t === Infinity) return false;
      t = still ? Infinity : t + dt;
      const u = mesh.material.uniforms;
      const on = t < SHAKES;
      const fades = on ? Math.min(1, (SHAKES - t) * 4) : 0;
      u.sway.value = on ? SWING * H * Math.exp(-DIES * t) * fades : 0;
      /* what the shader makes the wind's own way of is `at.x * .35 + at.z * .2` further on */
      u.time.value = on ? (2 * Math.PI * OFTEN * t - x * 0.35 - y * 0.2) / 1.3 : 0;
      u.from.value.set(x, y);
      u.kick.value = on ? t : 99;
      u.amp.value = on ? STRETCH * fades : 0;
      u.pop.value = on ? 1 + SWELLS * Math.sin((Math.PI * t) / SHAKES) ** 0.6 : 1;
      if (t > BACK[1]) t = Infinity;
      return true;
    },
    /* how much of its tag there is */
    tag: () => (t === Infinity ? 1 : smooth(...BACK, t)),
  };
}
