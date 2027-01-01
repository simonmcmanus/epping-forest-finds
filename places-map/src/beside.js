/* A building beside the railway. It is drawn larger than life, more so from afar, so on its true spot it would reach over the
   rails and the trains would run into it. It stands as far off its line as its size needs, seen from here, and no further.
   One that stands `along` its line (monuments.js) also has its foot along the rails, as a real front would, and turns with the
   land instead of facing the camera. */
import { CAR } from './constants.js';
import { lerp, smooth } from './util.js';

/* A flat painting must not be seen from its edge: it is never turned further than this from facing the camera. Where the line runs
   straight away from us it comes round to face us again within so much of a turn, and goes over to its other side */
const MOST = (26 * Math.PI) / 180;
const ROUND = (24 * Math.PI) / 180;
/* how far from the middle of the line a platform reaches (streets.js), and how far along it from the station, for the line's width */
const PLATFORM = [2.7, 3];
/* how much of the land in front of or behind a carriage it hides, for its height */
const HIDES = 0.8;
/* no part of a line further off than this can be in a building's way, and further off than the second it is no matter on which side of it that is */
const REACH = [14, 5];
/* a foot is looked at in so many places */
const STEPS = 8;
/* a building that grows may move this many times as far as half its width grows */
const GIVE = 1.6;

/* the lines round a place, each as so many short pieces. `side`: which side of it the place is on, `off` straight away from it on that
   side, and `heading` which way it runs there */
export function lines({ routes }, [x, y]) {
  const out = [];
  for (const r of routes) {
    const pieces = [];
    let last = null;
    for (let i = 1; i < r.p.length; i++) {
      const [a, b] = [r.p[i - 1], r.p[i]];
      if (Math.min(Math.hypot(a[0] - x, a[1] - y), Math.hypot(b[0] - x, b[1] - y)) > REACH[0]) {
        if (last) last.ends = true;
        last = null;
        continue;
      }
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      /* `starts` and `ends`: the first and the last of a stretch */
      if (r.cum[i] <= r.under) continue;
      pieces.push({ starts: !last, ends: i === r.p.length - 1, x: a[0], y: a[1], u: (b[0] - a[0]) / long, v: (b[1] - a[1]) / long, long, stop: Math.min(...r.stops.map((s) => Math.abs(s - r.cum[i]))) });
      last = pieces[pieces.length - 1];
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
  let best = 1e18;
  let piece = null;
  let along = 0;
  /* asked thousands of times a frame, so without a list or a root for each piece */
  for (const p of line.pieces) {
    const at = (x - p.x) * p.u + (y - p.y) * p.v;
    const on = at < 0 ? 0 : at > p.long ? p.long : at;
    const dx = x - p.x - p.u * on;
    const dy = y - p.y - p.v * on;
    const d = dx * dx + dy * dy;
    if (d < best) {
      best = d;
      piece = p;
      along = at;
    }
  }
  const past = (piece.starts && along < 0) || (piece.ends && along > piece.long);
  /* past the end of it there are no two sides */
  const across = past ? 0 : (y - piece.y) * piece.u - (x - piece.x) * piece.v;
  return { away: Math.sqrt(best) * Math.sign(across * line.side || 1), piece };
}
/* how far a building's foot is turned from facing the camera, whose own turn is `yaw`, to lie along a line with this heading */
export function turned(heading, yaw) {
  const a = heading - yaw;
  const f = a - Math.PI * Math.round(a / Math.PI);
  return Math.sign(f) * Math.min(Math.abs(f), MOST * smooth(0, ROUND, Math.PI / 2 - Math.abs(f)));
}
/* how much of the land beside a line its trains take, and they or a platform at most */
const trains = (slim, big) => CAR.lane * slim + (CAR.W / 2 + CAR.H * HIDES) * CAR.K * big;
const most = (slim, big) => Math.max(trains(slim, big), PLATFORM[0] * slim);
/* What is free between a building's foot and a line, over what the trains and the platforms there take: less than nothing if they run
   into it. `foot`: which way it lies, `half` how long half of it is, `slim` and `big` how wide the line is and how large its trains (stature.js) */
export function free(line, [x, y], foot, half, slim, big) {
  const train = trains(slim, big);
  let least = 1e9;
  for (let i = 0; i <= STEPS; i++) {
    const at = half * ((2 * i) / STEPS - 1);
    const { away, piece } = nearest(line, x + foot[0] * at, y + foot[1] * at);
    least = Math.min(least, (away < -REACH[1] ? -away : away) - (piece.stop < PLATFORM[1] * slim ? Math.max(train, PLATFORM[0] * slim) : train));
  }
  return least;
}
/* The lines round a building as they are from its real place (`near`), and from the one it is planned on with all of the forest in view
   (`far`), which can be on the other side of one. `over` is whether a place is still on that other side */
export function sides(W, p, stand) {
  const near = lines(W, p);
  const between = near.filter((l) => nearest(l, ...stand).away < 0);
  const far = near.map((l) => (between.includes(l) ? { ...l, side: -l.side, off: l.off.map((v) => -v) } : l));
  return { near, far, over: (at) => between.some((l) => nearest(l, ...at).away < 0) };
}
/* where it stands clear of every line round it: straight away from each, by as little as it takes */
export function clear(all, [x, y], foot, half, slim, big) {
  /* most of them are nowhere near one: then one look at its middle does for all of its foot */
  const wide = half + most(slim, big);
  for (let i = 0; i < 16; i++) {
    let [short, off] = [0.002, null];
    for (const line of all) {
      if (nearest(line, x, y).away > wide) continue;
      const by = -free(line, [x, y], foot, half, slim, big);
      if (by > short) [short, off] = [by, line.off];
    }
    if (!off) break;
    x += off[0] * short;
    y += off[1] * short;
  }
  return [x, y];
}
/* A building that grows from `half` wide to `most` times that, `by` times it now, goes in a straight line from where it stands at
   rest (`rest`) to where the largest stands clear. So it never jumps, and never changes sides. Where that would take it further than
   its own growth asks, or over to the other side of a line, it is planned for less, or stays and reaches over the line */
export function grown(all, at, foot, half, by, most, slim, big) {
  const rest = clear(all, at, foot, half, slim, big);
  if (by <= 1) return { rest, q: by < 1 ? clear(all, at, foot, half * by, slim, big) : rest };
  let far = rest;
  for (let k = 4; k > 0; k--) {
    const size = 1 + ((most - 1) * k) / 4;
    const q = clear(all, rest, foot, half * size, slim, big);
    if (Math.hypot(q[0] - rest[0], q[1] - rest[1]) > GIVE * half * (size - 1)) continue;
    if (all.some((l) => away(l, ...rest) >= 0 !== away(l, ...q) >= 0)) continue;
    far = q;
    break;
  }
  const t = Math.min(1, (by - 1) / (most - 1));
  return { rest, q: [lerp(rest[0], far[0], t), lerp(rest[1], far[1], t)] };
}
/* how far one that is `half` as wide as this stands from `at` to be clear of the lines round it, from whichever side the forest is mostly seen */
export function pushed(all, at, half, slim, big) {
  return Math.max(...[-0.6, 0, 0.6].map((yaw) => {
    const [x, y] = clear(all, at, [Math.cos(yaw), -Math.sin(yaw)], half, slim, big);
    return Math.hypot(x - at[0], y - at[1]);
  }));
}
/* What a building takes of the land as it stands now, in map units, for what is to stand behind it: the middle of its foot,
   half its width, its height, and straight away from the line it lies along */
export function footing(m) {
  const size = m.size * Math.max(m.pop, 0);
  return { at: m.q, half: (m.W * size) / 2, high: m.H * size, away: m.rails.near.find((l) => l.n === m.along)?.off ?? null };
}
/* how far a place is from a line, less than nothing on the other side of it from the building's real place */
export const away = (line, x, y) => nearest(line, x, y).away;
/* How far a station that keeps its side by its line (`hold`, scripts/settle-places-map.js) has to stand further off from it where the line is drawn wider than
   for that: straight away from the nearest one, as [x, y]. `slim`: how wide it is drawn */
export function wider(all, [x, y], { by, at }, slim) {
  let [least, line] = [REACH[0], null];
  for (const l of all) {
    const { away } = nearest(l, x, y);
    if (away >= 0 && away < least) [least, line] = [away, l];
  }
  if (!line) return [0, 0];
  const { off } = line;
  const short = Math.max(0, PLATFORM[0] * slim - (least - Math.abs(by[0] * off[0] + by[1] * off[1]) * at));
  return off.map((v) => v * short);
}
