/* A walk worked out from its route: the parts of it that are on the land, how far along it everything is, which trees it
   comes by, and where its round marks go. Plain numbers, so node can run it. */
import { YAW } from '../constants.js';
import { box, clamp, distLine, smooth, xy } from '../util.js';

/* A walk's colour goes by its place in the list. None is one of the greens of the land or the red of its roofs, each is dark
   enough for a number to be read in it on a white pin, and the first three, which the page turns through by itself, are the
   furthest apart */
export const COLOURS = ['#c4133f', '#7a1fa8', '#1a4fd0', '#a8470a', '#0b6a8f', '#a3127a', '#4a3fc4', '#7d3c1f', '#b3261a'];

const gone = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/* The parts of a route, [lon, lat, gap] points, that are on the land: some walks go on far beyond it. The towns stand a little
   apart, and a walk from one to the next goes on over what is between them */
const BETWEEN = 4;
/* A place in the narrow gap between two towns, or a stone's throw off the edge of one, counts as on the land: Connaught Water
   lies in such a gap. A map unit is 111 m */
const GAP = 1;
const THROW = 0.15;
export function onLand(W, p) {
  if (W.townOf(p)) return true;
  /* one that is further off than the gap is wide has no say in it, and this is asked of every point of every walk at once */
  const by = W.towns.filter(({ box: [l, t, r, u] }) => p[0] > l - GAP && p[0] < r + GAP && p[1] > t - GAP && p[1] < u + GAP);
  const [a = 1e9, b = 1e9] = by.map((t) => distLine(...p, t.poly, true)).sort((m, n) => m - n);
  return a < THROW || a + b < GAP;
}
export function stretches(W, line) {
  const out = [];
  let run = [];
  let off = [];
  const end = () => {
    if (run.length > 1) out.push(run);
    run = [];
    off = [];
  };
  for (const [lon, lat, gap] of line) {
    const p = xy(lon, lat);
    if (gap) end();
    if (!onLand(W, p)) {
      if (run.length) off.push(p);
      continue;
    }
    if (off.length && gone(run.at(-1), off[0]) + gone(off[0], p) > BETWEEN) end();
    run.push(...off, p);
    off = [];
  }
  end();
  return out;
}

/* A route follows its real streets, so it is left as it is given: only its corners are rounded, from 8 m before each to 8 m
   after it. No two of its points are then further apart than a stride, so that what is beside it can be told from them */
const CORNER = 0.072;
const STRIDE = 0.2;
/* so much of a walk is near its badge */
const SETS_OUT = 2.4;
/* and two of its stops this near each other are one */
const SAME = 0.1;
export function rounded(p) {
  const out = [p[0]];
  const go = (q) => {
    const a = out.at(-1);
    const n = Math.ceil(gone(a, q) / STRIDE);
    for (let i = 1; i <= n; i++) out.push([a[0] + ((q[0] - a[0]) * i) / n, a[1] + ((q[1] - a[1]) * i) / n]);
  };
  for (let i = 1; i < p.length - 1; i++) {
    const b = p[i];
    const [from, to] = [p[i - 1], p[i + 1]].map((o) => {
      const k = Math.min(0.5, CORNER / gone(b, o));
      return [b[0] + (o[0] - b[0]) * k, b[1] + (o[1] - b[1]) * k];
    });
    for (const t of [0, 0.25, 0.5, 0.75, 1]) go([0, 1].map((k) => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * b[k] + t * t * to[k]));
  }
  go(p.at(-1));
  return out;
}

/* All that is drawn of a walk: its `runs` of [x, y, how far along it that is], how `long` it is in all, the `pins` of its stops
   as { at, d, n, name, pub, reads }, for how long there is something to read of it, the `calls` it makes at them on its way, [which pin, how far along], the `trees` by it that pay a coin, as { at, d, i, reads }, where it sets out, and to which side its
   badge leans there. Those of its stops that are off the land have no pin, and one that a walk comes back to has the one it has already.
   `hall` is the painted landmark that it sets out from, if there is one with no other stop near it. Null with no route on the land */
const HALL = 0.3;
const ALONE = 2.5;
/* what the page says at each of its trees (story.js) */
const WINS = 'Check trees along the way and earn a coin for each.';
/* a tree that is further from what there is of the walk than this is by a part of it that is not on the land */
const BY = 0.4;
/* How many seconds it takes to read all of these */
const WORD = 0.28;
const LEAST = 3;
const reading = (...words) => Math.max(LEAST, WORD * words.join(' ').split(/\s+/).length);
export function laid(W, { line, at, stops = [], trees = [] }) {
  let long = 0;
  const runs = stretches(W, line).map((run) => rounded(run).map((p, i, all) => [...p, (long += i ? gone(all[i - 1], p) : 0)]));
  if (!runs.length) return null;
  const way = runs.flat();
  const pins = [];
  const calls = [];
  stops.forEach(([lon, lat, name, { pub = false, tells } = {}], i) => {
    const p = xy(lon, lat);
    if (!onLand(W, p)) return;
    /* a walk may come by a stop again on its way back, and they are in the order they are walked */
    const from = calls.at(-1)?.[1] || 0;
    const known = pins.findIndex((o) => gone(o.at, p) < SAME);
    /* where two parts of the way are as near to it, as at the end of a round, it is the last of them for a stop that is come back to */
    const q = way.filter((v) => v[2] >= from).reduce((a, b) => (gone(b, p) < gone(a, p) + (known < 0 ? 0 : 1e-3) ? b : a));
    calls.push([known < 0 ? pins.length : known, q[2]]);
    if (known < 0) pins.push({ at: p, d: q[2], n: i + 1, name, pub, reads: tells ? reading(name, tells) : 0 });
  });
  /* they are in the order they are walked too */
  const coins = [];
  trees.forEach(([lon, lat, kind, tag], i) => {
    const p = xy(lon, lat);
    const from = coins.at(-1)?.d || 0;
    const q = way.filter((v) => v[2] >= from).reduce((a, b) => (gone(b, p) < gone(a, p) ? b : a));
    if (gone(q, p) < BY) coins.push({ at: p, d: q[2], i, reads: reading(kind, 'tag', tag, WINS) });
  });
  const start = at && onLand(W, xy(...at)) ? xy(...at) : null;
  /* the badge stands over the way that a walk sets out on, if that is away from us: it leans to the other side */
  let lean = 0;
  if (start)
    for (const [x, y, d] of way) {
      const [dx, dy] = [x - start[0], y - start[1]];
      if (d < SETS_OUT && dx * Math.sin(YAW) + dy * Math.cos(YAW) < 0) lean -= dx * Math.cos(YAW) - dy * Math.sin(YAW);
    }
  const [first, ...others] = pins;
  const hall = (first?.n === 1 && others.every(({ at: p }) => gone(p, first.at) > ALONE) && W.marks.find((m) => gone(m.p, first.at) < HALL)) || null;
  return { runs, long, pins, calls, trees: coins, start, hall, lean: Math.sign(lean) };
}

/* How a walk goes along: easily from one stop to the next, so that it slows down at each, and with time at every one to read its name.
   `at(age)` is how far it has come after so many seconds, `when(d)` how many it takes to come so far, `calls` when it comes to each of its stops, `trees` when to each of those that
   pay a coin, and `ends` when it is all there. `reads`: a reader has the page beside it, which shows each stop and each such tree as it comes to them, so it goes on from there
   only once that can have been read, but it waits at no more than `most` of the trees, and goes by the others. `marks` are all of these in the order that it comes to them, as how far along they are */
const LEG = 1.1;
const ROUTE = 2.2;
const SHORT = 0.1;
/* a stop with nothing told of it has its name to be read */
const GLANCE = 1.8;
export function paced({ long, calls, pins, trees = [] }, reads = false, most = Infinity) {
  const legs = [];
  let [d, t, wait] = [0, 0, 0];
  const go = (to) => {
    t = Math.max(t, wait);
    const secs = LEG + (ROUTE * (to - d)) / long;
    legs.push({ d, to, t, secs });
    [d, t] = [to, t + secs];
  };
  /* where nothing is read the line goes by the trees as it goes */
  const halts = [...calls.map(([k, to], i) => ({ to, i, stay: pins[k].reads || GLANCE })), ...(reads ? trees.slice(0, most).map(({ d: to, reads: stay }, i) => ({ to, i, tree: true, stay })) : [])].sort((a, b) => a.to - b.to);
  const [times, won] = [[], []];
  halts.forEach(({ to, i, tree, stay }, n) => {
    if (n || to > SHORT) go(to);
    /* it all but stands by then */
    const comes = Math.max(0, t - 0.15);
    if (reads && stay) wait = comes + stay;
    (tree ? won : times)[i] = comes;
  });
  if (long - d > SHORT) go(long);
  else if (legs.length) legs.at(-1).to = long;
  const at = (age) => {
    const leg = legs.findLast((o) => age >= o.t) || legs[0];
    return leg.d + (leg.to - leg.d) * smooth(leg.t, leg.t + leg.secs, age);
  };
  const when = (d) => {
    let [a, b] = [0, t];
    for (let i = 0; i < 24; i++) [a, b] = at((a + b) / 2) < d ? [(a + b) / 2, b] : [a, (a + b) / 2];
    return b;
  };
  const marks = [...halts.map(({ to }) => to), ...(reads ? trees.slice(most).map(({ d: by }) => by) : [])].sort((a, b) => a - b);
  return { calls: times, trees: trees.map(({ d: by }, i) => won[i] ?? when(by)), ends: t, at, when, marks };
}
/* Where the middle of the badge is from where it sets out, on the screen: on the ground there, or over the pin of the first stop. A landmark that it sets
   out from stands there itself, so the pin is at its feet (`footed`) and the badge beside that */
export function badgeOver({ pins, lean, hall }, sign, pin) {
  if (pins[0]?.n !== 1) return [0, -sign / 2];
  if (hall) return [((lean || -1) * (sign + pin + 6)) / 2, (sign - pin) / 2];
  const far = (sign + pin) / 2 + 3;
  return lean ? [lean * far * 0.7, -far * 0.714] : [0, -far];
}
export const footed = ({ hall }, on, pin) => (hall ? [[on[0][0], on[0][1] + pin / 2 + 1], ...on.slice(1)] : on);

/* Does a tree this far from a path stand on it, or between it and us? `size`: how large it is, 1 for those that stand for a wood */
const [ws, wc] = [Math.sin(-0.45), Math.cos(-0.45)];
const inTheWay = (dx, dy, size) => {
  const ahead = (dx * ws + dy * wc) / size;
  return ahead > -0.7 && ahead < 2.3 && Math.abs(dx * wc - dy * ws) < 1.1 * size;
};
/* What a walk comes by. `meets`: is any of it near this piece of the land? `at`: how far along it is when it comes by a tree of this size
   at (x, y), or never. Thousands of trees ask at once, so each square of the ground has the points in it and round it, in the order of the way: the first that a tree
   is in the way of is the one */
export const NEVER = 1e6;
const SQUARE = 2.6;
export function passing({ runs }) {
  const way = runs.flat();
  const [l, t, r, b] = box(way);
  const squares = new Map();
  const key = (x, y) => Math.floor(x / SQUARE) * 1e4 + Math.floor(y / SQUARE);
  for (const p of way)
    for (const over of [-1e4, 0, 1e4])
      for (const up of [-1, 0, 1]) {
        const k = key(p[0], p[1]) + over + up;
        if (squares.has(k)) squares.get(k).push(p);
        else squares.set(k, [p]);
      }
  const meets = (o) => o[0] < r + SQUARE && o[2] > l - SQUARE && o[1] < b + SQUARE && o[3] > t - SQUARE;
  return {
    meets,
    at(x, y, size) {
      const near = squares.get(key(x, y));
      if (near) for (const p of near) if (inTheWay(x - p[0], y - p[1], size)) return p[2];
      return NEVER;
    },
  };
}

/* Round marks that would lie over each other on the screen step aside from one another, no further than they have to. `at`: where the
   middle of each is to be, `near`: how close two of them may be. The walk's badge is `over` the first of them and goes with it,
   and the others come no closer to its middle than `clear` */
export function parted(at, near, over = [0, 0], clear = 0) {
  const p = at.map((q) => [...q]);
  /* `a` goes this share of what is wanting, and `b` the rest */
  const push = (a, b, least, share) => {
    const l = gone(a, b);
    if (l >= least) return;
    const [x, y] = l > 0.01 ? [(a[0] - b[0]) / l, (a[1] - b[1]) / l] : [1, 0];
    const [mine, yours] = [(least - l) * share, (least - l) * (1 - share)];
    [a[0], a[1], b[0], b[1]] = [a[0] + x * mine, a[1] + y * mine, b[0] - x * yours, b[1] - y * yours];
  };
  for (let n = 0; n < 40; n++)
    for (let i = 1; i < p.length; i++) {
      push(p[i], [p[0][0] + over[0], p[0][1] + over[1]], clear, 1);
      for (let j = 0; j < i; j++) push(p[i], p[j], near, 0.5);
    }
  return p;
}

/* Where the beer of each pin that is a pub's goes: straight over it, or to one side of that where another pin, the badge, another beer or a name is in the way. `on`: the
   middles of the pins on the screen, `signs`: other round marks there, [x, y, size], `names`: boxes, and `large`: how much larger a
   pin is while it is the newest. How far from its pin, or null for one that is no pub */
const POURS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.1, -2.1, 2.6, -2.6];
export function poured(on, pubs, pin, beer, signs = [], names = [], large = 1) {
  const others = [...on.map((p) => [...p, pin]), ...signs];
  const far = (pin + beer) / 2 - 7;
  return on.map((p, i) => {
    if (!pubs[i]) return null;
    const free = ([dx, dy]) => {
      const [x, y] = [p[0] + dx, p[1] + dy];
      return Math.min(
        ...others.map((o, n) => (n === i ? Infinity : gone(o, [x, y]) - (o[2] + beer) / 2)),
        ...[1, large].flatMap((k) => names.map(([l, t, r, b]) => {
          const [u, v] = [p[0] + dx * k, p[1] + dy * k];
          return Math.hypot(u - clamp(u, l, r), v - clamp(v, t, b)) - beer / 2 + 3;
        })),
      );
    };
    const all = [far, far + 6, far - 5].flatMap((d) => POURS.map((a) => [Math.sin(a) * d, -Math.cos(a) * d]));
    const best = all.find((o) => free(o) >= 0) || all.reduce((a, b) => (free(b) > free(a) ? b : a));
    others.push([p[0] + best[0], p[1] + best[1], beer]);
    return best;
  });
}

/* Where the coin of each tree that pays one goes, [wide, high]: over the place on the way where that is, or beside it where a pin, the badge, a beer, another coin
   or a name is in the way, and never over the edge of the clear part of the screen. `at`: those places, `rounds`: round marks, [x, y, size], `names`: those that can give way,
   `boxes`: what else there is, and `room`. How far its middle is from its place */
const RISES = [1, 1.5, 2.1, 2.8, 3.1];
const ROUND = 16;
export function strewn(at, [w, h], { rounds = [], boxes = [], names = [], room }) {
  const taken = [...boxes];
  const lies = (own, b) => (over(own, b, 1) ? 40 + 8 * Math.min(own[2] - b[0], b[2] - own[0], own[3] - b[1], b[3] - own[1]) : 0);
  const [px, py] = [w / 2 + 6, h / 2 + 7];
  const ways = Array.from({ length: ROUND }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil(i / 2) * ((2 * Math.PI) / ROUND));
  return at.map(([x, y]) => {
    let [best, least] = [null, Infinity];
    for (const [k, rise] of RISES.entries())
      for (const [n, a] of ways.entries()) {
        const [dx, dy] = [Math.sin(a) * px * rise, -Math.cos(a) * py * rise];
        const [mx, my] = [x + dx, y + dy];
        const own = [mx - w / 2, my - h / 2, mx + w / 2, my + h / 2];
        const out = Math.max(0, room[0] - own[0]) + Math.max(0, room[1] - own[1]) + Math.max(0, own[2] - room[2]) + Math.max(0, own[3] - room[3]);
        const cost = k * 4 + n / 4 + out * 200
          + rounds.reduce((sum, p) => sum + 40 * Math.max(0, p[2] / 2 + 1 - Math.hypot(p[0] - clamp(p[0], own[0], own[2]), p[1] - clamp(p[1], own[1], own[3]))), 0)
          + taken.reduce((sum, b) => sum + 4 * lies(own, b), 0) + names.reduce((sum, b) => sum + 2 * lies(own, b), 0);
        if (cost < least) [best, least] = [[dx, dy, own], cost];
      }
    taken.push(best[2]);
    return best.slice(0, 2);
  });
}

/* ---------- names: each lies behind its pin, which is at one end of it, as a station's is on a town's name ---------- */
/* a name over so many lines, each as short as can be */
export function broken(name, lines, wide) {
  const words = name.split(' ');
  if (lines === 1 || words.length < 2) return [name];
  let best = null;
  const least = (all) => Math.max(...all.map(wide));
  for (let i = 1; i < words.length; i++) {
    const all = [words.slice(0, i).join(' '), ...broken(words.slice(i).join(' '), lines - 1, wide)];
    if (!best || least(all) < least(best)) best = all;
  }
  return best;
}
/* two boxes, [left, top, right, bottom], that are nearer to each other than this */
export const over = (a, b, gap = 0) => a[0] < b[2] + gap && a[2] > b[0] - gap && a[1] < b[3] + gap && a[3] > b[1] - gap;
/* a name and a round mark that is so large */
export const under = ([l, t, r, b], [x, y], half) => Math.hypot(x - clamp(x, l, r), y - clamp(y, t, b)) < half;
/* The places a name can have by its mark, `size` across: beyond it to the right or the left, and over or under it, more to one side or the other. `sizes`: how much room its words
   take over one line, two and three. As { box: [left, top, right, bottom], lines, words: the middle of them, side } */
const PAD = 9;
/* so far from its mark its words begin: the newest pin is larger, and does not reach them */
const BESIDE = 8;
/* and in a crowd a name may lie this far under its mark or over it */
const LOOSE = 18;
function places([x, y], size, sizes, [l, , r]) {
  const out = [];
  sizes.forEach(([w, h], i) => {
    /* the near end is behind the mark, and it may lean a little up or down from there */
    const [end, far] = [size > 40 ? 14 : 4, size / 2 + BESIDE + w + PAD];
    out.push(
      ...[0, -1, 1, -2, 2].flatMap((lean) => {
        const [top, foot] = [y - h / 2 + (lean * h) / 8, y + h / 2 + (lean * h) / 8];
        return [
          { side: Math.abs(lean) / 5, box: [x - end, top, x + far, foot], words: x + size / 2 + BESIDE + w / 2 },
          { side: Math.abs(lean) / 5, box: [x - far, top, x + end, foot], words: x - size / 2 - BESIDE - w / 2 },
        ];
      }),
      ...[-1, 1].flatMap((down) => (size > 40 ? [2] : [2, LOOSE]).flatMap((off) => [0, -0.5, 0.5, -1, 1].map((aside) => {
        const mid = clamp(x + aside * (w / 2 + PAD - size / 2), l + w / 2 + PAD, r - w / 2 - PAD);
        const top = down < 0 ? y - size / 2 - off - h : y + size / 2 + off;
        return { side: 1 + Math.abs(aside) / 4 + (off > 2 ? 4 : 0), box: [mid - w / 2 - PAD, top, mid + w / 2 + PAD, top + h], words: mid };
      }))),
    );
    for (const o of out) o.lines ??= i + 1;
  });
  return out;
}
/* Where the walk's own name goes, and that of each of its stops, once for all of the walk so that none ever changes sides, and which of them there
   are after each call. The newest always has its place, and any that it would lie over is only a number from then on, until the walk is
   over: then all that there is room for are there. `pins` and `badge`: their middles on the screen, `pin` and `sign`: how large they are, `way`: places along the line there, `room`: the clear
   part of the screen, `calls`: the pins in the order they are come to, `names` and `title`: how much room each takes over one line, two and three.
   `rounds`: other round marks, [x, y, size], `blocks`: what else is to be seen, [left, top, right, bottom], and
   `spots`: places that the walk's own name leaves clear */
export function signed({ pins, badge, pin, sign, way, room, calls, names, title, rounds = [], blocks = [], spots = [] }) {
  const dots = way.map((p) => [...p, ...p]);
  const cost = (o, own) => {
    const [l, t, r, b] = o.box;
    const out = Math.max(0, room[0] - l) + Math.max(0, room[1] - t) + Math.max(0, r - room[2]) + Math.max(0, b - room[3]);
    return (out ? 1e5 + out * 100 : 0) + [0, 6, 40][o.lines - 1] + o.side * 14
      + pins.reduce((n, p, i) => n + (i !== own && under(o.box, p, pin / 2 - 2) ? 3000 : 0), 0)
      + rounds.reduce((n, p) => n + (under(o.box, p, p[2] / 2 - 2) ? 3000 : 0), 0) + blocks.reduce((n, b) => n + (over(o.box, b) ? 3000 : 0), 0)
      + dots.reduce((n, p) => n + (over(o.box, p, 2) ? 1.5 : 0), 0);
  };
  const mine = names.map((sizes, i) => places(pins[i], pin, sizes, room).map((o) => ({ ...o, cost: cost(o, i) + (badge && under(o.box, badge, sign / 2 - 3) ? 3000 : 0) })));
  const heads = badge ? places(badge, sign, title, room).map((o) => ({ ...o, cost: cost(o, -1) + spots.filter((p) => under(o.box, p, 24)).length * 300 })) : [null];
  /* the last of them choose first, as the first give way to them, and then each once more, now that it is known where the others are */
  const order = [...new Set([...calls].reverse())];
  /* all of them together cost no less than this, so a place for the walk's own name with which that is no better than the best so far is passed over */
  const least = order.reduce((n, i) => n + Math.min(...mine[i].map((o) => o.cost)), 0);
  let best = null;
  for (const head of heads) {
    let sum = head?.cost || 0;
    if (best && sum + least >= best.sum) continue;
    const chosen = [];
    const price = (o, own) => o.cost + (head && over(o.box, head.box, 2) ? 1e4 : 0) + chosen.reduce((n, c, i) => n + (i !== own && over(o.box, c.box, 2) ? 60 : 0), 0);
    for (const i of [...order, ...order, ...order]) {
      let [found, lowest] = [null, Infinity];
      for (const o of mine[i]) {
        const now = o.cost < lowest ? price(o, i) : lowest;
        if (now < lowest) [found, lowest] = [o, now];
      }
      chosen[i] = found;
    }
    for (const i of order) sum += price(chosen[i], i);
    if (!best || sum < best.sum) best = { sum, title: head, names: chosen };
  }
  const free = (i, all) => all.every((j) => j === i || !over(best.names[i].box, best.names[j].box, 2));
  const after = [];
  for (const i of calls) after.push([...(after.at(-1) || []).filter((j) => j !== i && free(j, [i])), i]);
  const whole = [...(after.at(-1) || [])];
  for (const i of [...calls].reverse()) if (!whole.includes(i) && free(i, whole)) whole.push(i);
  return { ...best, after, whole };
}
