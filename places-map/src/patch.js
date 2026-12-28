/* The arithmetic of a finer painting of the ground that is kept while the view pans (map.js, "seen from close to"). Its pixels are a grid
   that is fixed to the land at its scale, and the texture that holds them repeats: the pixel (i, j) of the grid is the texel (i, j) less the
   texture's origin, modulo its size. So a move paints only the pixels that are newly wanted, where those left behind were. A window is
   [west, north, east, south] in pixels of that grid, and no wider or taller than the texture, so no two of its pixels share a texel. */
import { PAD } from './constants.js';

/* so many pixels along the edge of what is painted are not shown: the card reads that far round a point as it makes the ground
   smaller, and past the edge there is what was left behind */
export const GUARD = 8;
/* how much of what is wanted is let go behind a move, to have it ahead */
const BEHIND = 0.05;

/* the pixels that show all of `rect` (west, north, east and south in map units), with the guard round them */
export const windowOf = ([a, b, c, d], scale) => [
  Math.floor((a - PAD[0]) * scale) - GUARD,
  Math.floor((b - PAD[1]) * scale) - GUARD,
  Math.ceil((c - PAD[0]) * scale) + GUARD,
  Math.ceil((d - PAD[1]) * scale) + GUARD,
];
/* and the land that pixels are */
export const landOf = ([a, b, c, d], scale) => [PAD[0] + a / scale, PAD[1] + b / scale, PAD[0] + c / scale, PAD[1] + d / scale];
/* what of a window may be shown */
export const shownOf = ([a, b, c, d], scale) => landOf([a + GUARD, b + GUARD, c - GUARD, d - GUARD], scale);

/* One way along: the painted pixels [a, b) are to take in [from, to), and the texture is `size` long. Where they do not, ahead of a
   move there is all the room that is left, and at rest it is shared between the two sides */
function along(a, b, from, to, size, moving) {
  /* at rest it is also put back in the middle once one side has next to nothing to spare */
  if (from >= a && to <= b && (moving || Math.min(from - a, b - to) >= (from - a + (b - to)) / 4)) return [a, b];
  /* what is behind keeps a little of what was wanted round the view */
  const spare = Math.round((to - from) * BEHIND);
  const start = !moving ? Math.round((from + to - size) / 2) : to > b ? from + spare : to - spare - size;
  return [start, start + size];
}

/* How to get from the painted window `was` to one that takes in `want`, on a texture of `W` by `H`: `keep`, the pixels of both, and
   `steps`, each a rectangle to paint and the window that is painted once it has been. Null where there is so little of the old one
   left that it is as well to begin again, or where `want` is larger than the texture */
export function extension(was, want, [W, H], moving) {
  if (want[2] - want[0] > W || want[3] - want[1] > H) return null;
  const [x0, x1] = along(was[0], was[2], want[0], want[2], W, moving);
  const [y0, y1] = along(was[1], was[3], want[1], want[3], H, moving);
  const keep = [Math.max(was[0], x0), Math.max(was[1], y0), Math.min(was[2], x1), Math.min(was[3], y1)];
  const [across, down] = [keep[2] - keep[0], keep[3] - keep[1]];
  if (across <= 2 * GUARD || down <= 2 * GUARD || across * down < 0.3 * (x1 - x0) * (y1 - y0)) return null;
  /* the columns over the rows that are kept, and then the rows from side to side; the larger way first */
  const columns = [[x0, keep[1], keep[0], keep[3]], [keep[2], keep[1], x1, keep[3]]];
  const rows = [[x0, y0, x1, keep[1]], [x0, keep[3], x1, y1]];
  const tall = (x1 - x0 - across) * down > (y1 - y0 - down) * across;
  if (!tall) {
    /* rows first: they are then only as wide as what is kept, and the columns run all the way down */
    rows.forEach((r) => ([r[0], r[2]] = [keep[0], keep[2]]));
    columns.forEach((r) => ([r[1], r[3]] = [y0, y1]));
  }
  const steps = [];
  let now = keep;
  for (const rect of tall ? [...columns, ...rows] : [...rows, ...columns]) {
    if (rect[2] <= rect[0] || rect[3] <= rect[1]) continue;
    now = [Math.min(now[0], rect[0]), Math.min(now[1], rect[1]), Math.max(now[2], rect[2]), Math.max(now[3], rect[3])];
    steps.push({ rect, window: now });
  }
  return { keep, steps };
}

/* Where on the texture the pixels `rect` go: in one piece, or in up to four where they come round its end. Each is { from, to, size },
   `from` within the rectangle and `to` on the texture, from its top left corner */
export function wrapped(rect, origin, [W, H]) {
  const mod = (v, n) => ((v % n) + n) % n;
  const cut = (from, to, start, n) => {
    const at = mod(from - start, n);
    const first = Math.min(to - from, n - at);
    return first < to - from ? [[0, at, first], [first, 0, to - from - first]] : [[0, at, first]];
  };
  return cut(rect[0], rect[2], origin[0], W).flatMap(([x, u, w]) => cut(rect[1], rect[3], origin[1], H).map(([y, v, h]) => ({ from: [x, y], to: [u, v], size: [w, h] })));
}
