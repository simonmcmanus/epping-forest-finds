/* Who runs on the railway. On the homepage's map the trains may be the real ones, but the story needs one of its own: the train that is followed to
   Woodford, waits there and rides on to Loughton. So the fleet (trains.js) is told when the story takes its trains over, `fleet.scripted(true)`, and when
   it gives them back, `fleet.scripted(false)`: once each time, and while the camera is far off or sees no railway. A fleet without that method is left alone */
import * as T from 'three';

const NEEDS = ['rail', 'train', 'ride'];
/* From further off than this, in map units, a train is only a mark on the land. Every look at all of the forest is, on any screen (270 and more), and none
   at a train (158 at the most) */
const FAR = 240;
/* a train on a line that runs just outside the picture may still reach into it, by this share of half of that */
const EDGE = 1.15;

/* `rides(look)`: does this look have a train of its own beside those? */
export function cast({ W, cam, rides = () => false }) {
  let fleet = null;
  let wanted = false;
  let on = false;
  let line = null;
  const spot = new T.Vector3();
  const tell = (v) => {
    if (!fleet || on === v) return;
    on = v;
    fleet.scripted?.(v);
  };
  const seen = ([x, y]) => {
    spot.set(x, 0, y).project(cam);
    return Math.abs(spot.x) < EDGE && Math.abs(spot.y) < EDGE && Math.abs(spot.z) < 1;
  };
  const away = (dist) => {
    if (dist > FAR) return true;
    line ||= W.routes.flatMap((r) => Array.from({ length: Math.ceil(r.len) + 1 }, (_, d) => W.where(r, d)));
    return !line.some(seen);
  };
  return {
    /* the trains are there, or with null they are gone for good */
    ready(trains) {
      fleet = trains;
      if (wanted) tell(true);
    },
    /* The page has moved to `o`. The story has its trains as soon as one of its looks is in the mix, so while the camera is still where it came from */
    scripted(o) {
      wanted = !!o?.mix.slice(0, 2).some(([look]) => NEEDS.some((key) => key in look) || rides(look));
      if (wanted) tell(true);
    },
    /* It gives them back once none is, and the camera, which comes after the page and is `dist` off, has left them */
    given(dist) {
      if (on && !wanted && away(dist)) tell(false);
    },
  };
}
