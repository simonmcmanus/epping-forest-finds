/* A building beside the railway. It is drawn larger than life, more so from afar, so on its true spot it would reach over the
   rails and the trains would run into it. It stands as far off its line as its size needs, seen from here, and no further.
   One that stands `along` its line (monuments.js) also has its foot along the rails, as a real front would, and turns with the
   land instead of facing the camera. */
import { CAR } from './constants.js';
import { clamp, smooth } from './util.js';

/* A flat painting must not be seen from its edge: it is never turned further than this from facing the camera. Where the line runs
   straight away from us it comes round to face us again within so much of a turn, and goes over to its other side */
const MOST = (40 * Math.PI) / 180;
const ROUND = (24 * Math.PI) / 180;
/* how far from the middle of the line a platform reaches (streets.js), and how far along it from the station, for the line's width */
const PLATFORM = [2.7, 3];
/* how much of the land in front of or behind a carriage it hides, for its height */
const HIDES = 0.8;
/* no part of a line further off than this can be in a building's way */
const REACH = 14;
/* a foot is looked at in so many places */
const STEPS = 8;

/* the lines round a place, each as so many short pieces. `side`: which side of it the place is on, `off` straight away from it on that
   side, and `heading` which way it runs there */
export function lines({ routes }, [x, y]) {
  const out = [];
  for (const r of routes) {
    const pieces = [];
    for (let i = 1; i < r.p.length; i++) {
      const [a, b] = [r.p[i - 1], r.p[i]];
      if (Math.min(Math.hypot(a[0] - x, a[1] - y), Math.hypot(b[0] - x, b[1] - y)) > REACH) continue;
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      pieces.push({ x: a[0], y: a[1], u: (b[0] - a[0]) / long, v: (b[1] - a[1]) / long, long, stop: Math.min(...r.stops.map((s) => Math.abs(s - r.cum[i]))) });
    }
    if (!pieces.length) continue;
    const line = { n: r.n, pieces, side: 1 };
    const { away, piece } = nearest(line, x, y);
    line.side = away < 0 ? -1 : 1;
    out.push({ ...line, off: [-piece.v * line.side, piece.u * line.side], heading: Math.atan2(-piece.v, piece.u) });
  }
  return out;
}
/* the piece of a line that is nearest to a point, and how far that is: less than nothing on the line's other side */
function nearest(line, x, y) {
  let [best, piece, past] = [1e9, null, false];
  line.pieces.forEach((p, i) => {
    const at = (x - p.x) * p.u + (y - p.y) * p.v;
    const on = clamp(at, 0, p.long);
    const d = Math.hypot(x - p.x - p.u * on, y - p.y - p.v * on);
    if (d < best) [best, piece, past] = [d, p, (!i && at < 0) || (i === line.pieces.length - 1 && at > p.long)];
  });
  /* past the end of it there are no two sides */
  const across = past ? 0 : (y - piece.y) * piece.u - (x - piece.x) * piece.v;
  return { away: best * Math.sign(across * line.side || 1), piece };
}
/* how far a building's foot is turned from facing the camera, whose own turn is `yaw`, to lie along a line with this heading */
export function turned(heading, yaw) {
  const a = heading - yaw;
  const f = a - Math.PI * Math.round(a / Math.PI);
  return Math.sign(f) * Math.min(Math.abs(f), MOST * smooth(0, ROUND, Math.PI / 2 - Math.abs(f)));
}
/* What is free between a building's foot and a line, over what the trains and the platforms there take: less than nothing if they run
   into it. `foot`: which way it lies, `half` how long half of it is, `slim` and `big` how wide the line is and how large its trains (stature.js) */
export function free(line, [x, y], foot, half, slim, big) {
  const train = CAR.lane * slim + (CAR.W / 2 + CAR.H * HIDES) * CAR.K * big;
  let least = 1e9;
  for (let i = 0; i <= STEPS; i++) {
    const at = half * ((2 * i) / STEPS - 1);
    const { away, piece } = nearest(line, x + foot[0] * at, y + foot[1] * at);
    least = Math.min(least, away - (piece.stop < PLATFORM[1] * slim ? Math.max(train, PLATFORM[0] * slim) : train));
  }
  return least;
}
/* where it stands clear of its line: straight away from that, by as little as it takes */
export function clear(line, [x, y], foot, half, slim, big) {
  for (let i = 0; i < 12; i++) {
    const short = -free(line, [x, y], foot, half, slim, big);
    if (short < 0.002) break;
    x += line.off[0] * short;
    y += line.off[1] * short;
  }
  return [x, y];
}
