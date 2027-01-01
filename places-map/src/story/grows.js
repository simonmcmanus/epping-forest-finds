/* How large a landmark is drawn that the page tells of: among the others where the train waits (`raised`), and as the one that is shown (`star`). It grows as the camera comes, by how far
   that has come (`share`, stops.js), and is as large as it gets a little before the camera is there. Whatever the page does meanwhile, it goes on from the size it has */
import { clamp, lerp } from '../util.js';

/* it is never quicker than this from its own size to its full one or back, in seconds */
const GROWS = 0.45;

const layer = () => ({ by: 0, tall: 0 });
/* `tall`: how tall it is to be, in map units, or 0 to go back */
function step(o, share, tall, dt) {
  if (tall) o.tall = tall;
  o.by = clamp(tall ? share : 0, o.by - dt / GROWS, o.by + dt / GROWS);
}

/* One landmark's. `size(goal, unit)`: what it is drawn at, in place of `goal`, with `unit` how tall it is at 1 */
export function grows() {
  const [raised, star] = [layer(), layer()];
  return {
    step(a, b, dt) {
      step(raised, a?.share, a?.tall, dt);
      step(star, b?.share, b?.tall, dt);
    },
    get on() {
      return raised.by > 0 || star.by > 0;
    },
    size: (goal, unit) => [raised, star].reduce((size, { by, tall }) => lerp(size, Math.max(goal, tall / unit), by), goal),
  };
}
