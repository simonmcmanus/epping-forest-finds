/* The towns' outlines, smoothed as one network, not one by one: two towns that share a border have the very same line there, point for point,
   and where three meet they meet in one point. The app's own borders do not quite fit each other, so the land is first laid out in small squares:
   each belongs to the first town that holds it, and a gap between two towns goes to the nearest. */
const CELL = 0.1;
/* a gap between towns is filled in where it is no wider than twice this */
const GAP = 1.4;
const STEP = 0.7;
const TIMES = 9;

/* `rings`: the outline of each town in map units, closed or not */
export function borders(rings) {
  const all = rings.flat();
  const [west, north] = [0, 1].map((k) => Math.min(...all.map((p) => p[k])) - GAP * 2);
  const across = Math.ceil((Math.max(...all.map((p) => p[0])) + GAP * 2 - west) / CELL);
  const down = Math.ceil((Math.max(...all.map((p) => p[1])) + GAP * 2 - north) / CELL);
  const whose = new Uint8Array(across * down);
  rings.forEach((ring, t) => {
    for (let j = 0; j < down; j++) {
      const y = north + (j + 0.5) * CELL;
      const cuts = [];
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        if (a[1] > y !== b[1] > y) cuts.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2)
        for (let i = Math.ceil((cuts[c] - west) / CELL - 0.5); west + (i + 0.5) * CELL < cuts[c + 1]; i++) whose[j * across + i] ||= t + 1;
    }
  });
  fill(whose, across, down);
  tidy(whose, across, down);
  return smooth(outlines(whose, across, down, rings.length)).map((ring) => ring.map(([x, y]) => [west + x * CELL, north + y * CELL]));
}

/* how far each square is from the nearest one that `is`, in squares and nearly right, and `of` which town that is */
function reach(whose, across, down, is) {
  const [far, of] = [new Float32Array(whose.length).fill(1e6), new Uint8Array(whose.length)];
  for (let i = 0; i < whose.length; i++) if (is(whose[i])) (far[i] = 0), (of[i] = whose[i]);
  const look = (i, k, by) => {
    if (far[k] + by < far[i]) (far[i] = far[k] + by), (of[i] = of[k]);
  };
  for (let j = 1; j < down - 1; j++)
    for (let i = j * across + 1; i < (j + 1) * across - 1; i++) look(i, i - 1, 1), look(i, i - across, 1), look(i, i - across - 1, Math.SQRT2), look(i, i - across + 1, Math.SQRT2);
  for (let j = down - 2; j > 0; j--)
    for (let i = (j + 1) * across - 2; i > j * across; i--) look(i, i + 1, 1), look(i, i + across, 1), look(i, i + across + 1, Math.SQRT2), look(i, i + across - 1, Math.SQRT2);
  return { far, of };
}
/* The land grows by GAP and shrinks again by as much: what is still land then, and was not before, was a gap or a hole */
function fill(whose, across, down) {
  const wide = GAP / CELL;
  const { far, of } = reach(whose, across, down, (t) => t > 0);
  const grown = whose.map((_, i) => (far[i] < wide ? 1 : 0));
  const back = reach(grown, across, down, (t) => !t).far;
  for (let i = 0; i < whose.length; i++) if (!whose[i] && back[i] > wide) whose[i] = of[i];
}
/* only the largest piece of each town is its land: what is cut off from it goes to a town beside it, or is not land */
function tidy(whose, across, down) {
  const piece = new Int32Array(whose.length);
  const sizes = [0];
  const best = new Map();
  for (let s = 0; s < whose.length; s++) {
    if (piece[s]) continue;
    const id = sizes.length;
    const todo = [s];
    piece[s] = id;
    let n = 0;
    while (todo.length) {
      const i = todo.pop();
      n++;
      for (const k of [i % across ? i - 1 : -1, (i + 1) % across ? i + 1 : -1, i - across, i + across])
        if (k >= 0 && k < whose.length && !piece[k] && whose[k] === whose[s]) (piece[k] = id), todo.push(k);
    }
    sizes.push(n);
    if (n > (sizes[best.get(whose[s])] || 0)) best.set(whose[s], id);
  }
  const main = whose.map((t, i) => (best.get(t) === piece[i] ? 1 : 0));
  const known = whose.map((t, i) => (main[i] ? t + 1 : 0));
  const { of } = reach(known, across, down, (t) => t > 0);
  for (let i = 0; i < whose.length; i++) if (!main[i]) whose[i] = of[i] - 1;
}
/* Round each town along the sides of its squares, with the town on the right. Where it could go on two ways its own squares only touch at a corner,
   and it keeps to the one it is at */
function outlines(whose, across, down, count) {
  const at = (x, y) => (x < 0 || y < 0 || x >= across || y >= down ? 0 : whose[y * across + x]);
  const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  /* the squares to the right and to the left of a step from a corner */
  const RIGHT = [[0, 0], [-1, 0], [-1, -1], [0, -1]];
  const LEFT = [[0, -1], [0, 0], [-1, 0], [-1, -1]];
  return Array.from({ length: count }, (_, n) => {
    const t = n + 1;
    const goes = (x, y, w) => at(x + RIGHT[w][0], y + RIGHT[w][1]) === t && at(x + LEFT[w][0], y + LEFT[w][1]) !== t;
    const s = whose.indexOf(t);
    const start = [s % across, Math.floor(s / across)];
    const ring = [];
    let [x, y, w] = [...start, 0];
    do {
      const meet = new Set([at(x, y), at(x - 1, y), at(x, y - 1), at(x - 1, y - 1)]).size > 2;
      ring.push({ x, y, meet, beside: at(x + LEFT[w][0], y + LEFT[w][1]) });
      x += WAYS[w][0];
      y += WAYS[w][1];
      w = [(w + 1) % 4, w, (w + 3) % 4].find((v) => goes(x, y, v));
    } while (x !== start[0] || y !== start[1]);
    return ring;
  });
}
/* Each stretch between two places where three meet is there once, at even steps, and all of it is averaged together, which takes the staircase out
   of the parish boundary. A place on the outer edge of the land moves along that edge only, so the edge is as smooth there as elsewhere */
function smooth(rings) {
  const stretches = new Map();
  const nodes = new Map();
  const node = ({ x, y }) => {
    const key = `${x},${y}`;
    if (!nodes.has(key)) nodes.set(key, { p: [x, y], arms: [] });
    return nodes.get(key);
  };
  const steps = (p, closed) => {
    const n = Math.max(closed ? 3 : 1, Math.round(((p.length - 1) * CELL) / STEP));
    return Array.from({ length: n + 1 }, (_, i) => {
      const at = (i / n) * (p.length - 1);
      const k = Math.min(p.length - 2, Math.floor(at));
      return [0, 1].map((v) => p[k][v] + (p[k + 1][v] - p[k][v]) * (at - k));
    });
  };
  const towns = rings.map((ring) => {
    const first = ring.findIndex((q) => q.meet);
    if (first < 0) {
      const s = { p: steps([...ring, ring[0]].map((q) => [q.x, q.y]), true), closed: true };
      stretches.set(s, s);
      return [[s, false]];
    }
    const turned = [...ring.slice(first), ...ring.slice(0, first), ring[first]];
    const own = [];
    for (let a = 0; a < turned.length - 1; ) {
      let b = a + 1;
      while (!turned[b].meet) b++;
      const p = turned.slice(a, b + 1).map((q) => [q.x, q.y]);
      const back = p[0][0] - p.at(-1)[0] || p[0][1] - p.at(-1)[1] || p[1][0] - p.at(-2)[0] || p[1][1] - p.at(-2)[1];
      if (back > 0) p.reverse();
      const key = `${p[0]};${p[1]};${p.at(-1)};${p.at(-2)}`;
      if (!stretches.has(key)) {
        const s = { p: steps(p), ends: [turned[a], turned[b]].map(node), outer: !turned[a].beside };
        if (back > 0) s.ends.reverse();
        s.ends[0].arms.push([s, 1]);
        s.ends[1].arms.push([s, -2]);
        stretches.set(key, s);
      }
      own.push([stretches.get(key), back > 0]);
      a = b;
    }
    return own;
  });
  const mean = (a, v, b) => [0, 1].map((k) => (a[k] + v[k] * 2 + b[k]) / 4);
  for (let n = 0; n < TIMES; n++) {
    for (const v of nodes.values()) {
      const edge = v.arms.filter(([s]) => s.outer);
      const by = (edge.length === 2 ? edge : v.arms).map(([s, i]) => s.p.at(i));
      v.next = [0, 1].map((k) => (v.p[k] + by.reduce((sum, p) => sum + p[k], 0) / by.length) / 2);
    }
    for (const s of stretches.values()) {
      const last = s.p.length - 1;
      s.p = s.p.map((v, i) => (i && i < last ? mean(s.p[i - 1], v, s.p[i + 1]) : s.closed ? mean(s.p[last - 1], v, s.p[1]) : s.ends[i ? 1 : 0].next));
    }
    for (const v of nodes.values()) v.p = v.next;
  }
  return towns.map((own) => own.flatMap(([s, back]) => (back ? [...s.p].reverse() : s.p).slice(0, -1)));
}
